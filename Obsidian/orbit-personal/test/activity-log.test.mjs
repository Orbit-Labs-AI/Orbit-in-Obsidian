import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync, writeFileSync, mkdirSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { renderEnv } from "../../orbit-core/test/helpers/render-dom.mjs";
import { requireWithObsidian } from "./helpers/obsidian.mjs";
import { countVisits } from "./helpers/work.mjs";

const require = requireWithObsidian(import.meta.url);
const OrbitNotifyPlugin = require("../plugins/orbit-notify/src/plugin.js");
const { ChangeLog, ChangeStats, open: openChangeLog, LOCAL } = require("../plugins/orbit-notify/src/change-log.js");
const { ActivityView } = require("../plugins/orbit-notify/src/activity-view.js");
const { pageRows, attachmentRows, reviewRows } = require("../plugins/orbit-notify/src/activity-rows.js");

const MOVED_FILES = 2000;
const VISITS_PER_FILE_MAX = 30;
const folders = [];
after(() => { for (const folder of folders) rmSync(folder, { recursive: true, force: true }); });
const temporary = () => { const folder = mkdtempSync(path.join(os.tmpdir(), "orbit-personal-log-")); folders.push(folder); return folder; };

function vaultApp(root, files, counts = { listings: 0 }) {
  const list = () => { counts.listings++; return files.map(([filePath, mtime, size]) => ({ path: filePath, stat: { mtime, size } })); };
  return {
    counts,
    vault: { adapter: { getBasePath: () => root }, configDir: ".obsidian", getFiles: list, getMarkdownFiles: () => list().filter(file => file.path.endsWith(".md")), getRoot: () => ({ children: [] }), getAbstractFileByPath: () => null, on: () => ({}) },
    workspace: { onLayoutReady: callback => callback(), on: () => ({}), getLeavesOfType: () => [], iterateAllLeaves: () => {} },
    metadataCache: { on: () => ({}), resolved: true, getFileCache: () => null },
  };
}

describe("Notify's change log at start", () => {
  it("opens after the layout-ready callback has returned, so Obsidian's layout never waits for a pass over the vault", async () => {
    const root = temporary(), app = vaultApp(root, [["Notes/a.md", 1000, 10], ["Notes/b.md", 1000, 20]]);
    globalThis.window ??= globalThis;
    globalThis.document ??= null;
    const plugin = Object.create(OrbitNotifyPlugin.prototype), cleanups = [];
    Object.assign(plugin, {
      app, active: true, manifest: { id: "orbit-notify" }, logger: { warn() {} }, device: { activityOnStart: false },
      registerEvent() {}, registerDomEvent() {}, register: cleanup => cleanups.push(cleanup), schedule() {}, provider: () => null,
    });
    plugin.logStart = new Promise(resolve => { plugin.logStarted = resolve; });
    plugin.layoutReady();
    assert.equal(app.counts.listings, 0, "the callback listed no file");
    assert.equal(plugin.changeLog, undefined);
    await plugin.logStart;
    assert.ok(plugin.changeLog, "the change log opened afterwards");
    assert.ok(app.counts.listings >= 1);
    await plugin.changeStats?.start();
    for (const cleanup of cleanups.reverse()) cleanup();
  });

  it("pairs files moved while Obsidian was closed with work in proportion to the number of files", async () => {
    const root = temporary(), folder = path.join(root, "log");
    mkdirSync(folder, { recursive: true });
    const before = {}, now = [];
    for (let index = 0; index < MOVED_FILES; index++) {
      before[`Old/note-${index}.md`] = [1000 + index, 100 + index];
      now.push([`New/note-${index}.md`, 1000 + index, 100 + index]);
    }
    writeFileSync(path.join(folder, "snapshot.json"), JSON.stringify({ at: 1, excluded: ["Orbit"], files: before }));
    const log = new ChangeLog({ app: vaultApp(root, now), folder, root, clock: () => 1_700_000_000_000 });
    await log.load();
    const { visits } = countVisits(() => log.reconcile());
    const changes = log.entries.flatMap(entry => entry.changes);
    assert.equal(changes.filter(change => change[0] === "R").length, MOVED_FILES);
    assert.ok(visits <= VISITS_PER_FILE_MAX * MOVED_FILES, `${visits} visits for ${MOVED_FILES} moved files`);
    await log.dispose();
    const saved = JSON.parse(readFileSync(path.join(folder, "snapshot.json"), "utf8"));
    assert.equal(Object.keys(saved.files).length, MOVED_FILES);
  });

  it("uses only asynchronous filesystem I/O in change-log.js", () => {
    const src = readFileSync(new URL("../plugins/orbit-notify/src/change-log.js", import.meta.url), "utf8");
    assert.equal(/\b(?:readFileSync|writeFileSync|appendFileSync|statSync|mkdirSync|renameSync|unlinkSync|existsSync)\b/.test(src), false);
  });
});

describe("My activity's rows", () => {
  it("follow a folder rename of many pages with work in proportion to the number of changes", () => {
    const edits = [], renames = [];
    for (let index = 0; index < MOVED_FILES; index++) {
      edits.push(["M", `Old/note-${index}.md`]);
      renames.push(["R", `New/note-${index}.md`, `Old/note-${index}.md`]);
    }
    const entries = [{ id: "e1", at: 1000, source: "local", changes: edits }, { id: "e2", at: 2000, source: "outside", changes: renames }];
    const pages = countVisits(() => pageRows(entries));
    assert.equal(pages.result.length, MOVED_FILES * 2, "one row per page and source");
    assert.ok(pages.result.every(row => row.path.startsWith("New/") && row.start.startsWith("Old/")));
    assert.ok(pages.visits <= VISITS_PER_FILE_MAX * MOVED_FILES * 2, `${pages.visits} visits for ${MOVED_FILES * 2} changes`);
    const files = [{ id: "a1", at: 1000, source: "local", changes: Array.from({ length: MOVED_FILES }, (_, index) => ["A", `Old/file-${index}.png`]) },
      { id: "a2", at: 2000, source: "local", changes: Array.from({ length: MOVED_FILES }, (_, index) => ["R", `New/file-${index}.png`, `Old/file-${index}.png`]) }];
    const attachments = countVisits(() => attachmentRows(files, { exists: () => true }));
    assert.ok(attachments.result.every(row => row.path.startsWith("New/")));
    assert.ok(attachments.visits <= VISITS_PER_FILE_MAX * MOVED_FILES * 2, `${attachments.visits} visits for attachments`);
    const steps = [{ id: "v1", at: 1000, source: "local", changes: Array.from({ length: MOVED_FILES }, (_, index) => ["V", `Old/note-${index}.md`, "requested"]) }, entries[1]];
    const reviews = countVisits(() => reviewRows(steps));
    assert.ok(reviews.result.every(row => row.path.startsWith("New/")));
    assert.ok(reviews.visits <= VISITS_PER_FILE_MAX * MOVED_FILES * 2, `${reviews.visits} visits for review steps`);
  });

  it("registers ChangeLog cleanup synchronously in open() and aborts begin() without leaking listeners on early unload (P1-9)", async () => {
    const root = temporary();
    let registeredVaultEvents = 0;
    let layoutCb = null;
    const app = {
      vault: {
        adapter: { getBasePath: () => root },
        configDir: ".obsidian",
        getFiles: () => [["Notes/a.md", 1000, 10]].map(([p, mtime, size]) => ({ path: p, stat: { mtime, size } })),
        getMarkdownFiles: () => [],
        getAbstractFileByPath: () => null,
        on: () => { registeredVaultEvents++; return {}; },
      },
      workspace: {
        onLayoutReady: cb => { layoutCb = cb; },
        on: () => ({}),
        trigger() {},
        getLeavesOfType: () => [],
      },
      metadataCache: { on: () => ({}), getFileCache: () => null },
    };
    const cleanups = [];
    const plugin = Object.assign(Object.create(OrbitNotifyPlugin.prototype), {
      app,
      active: true,
      manifest: { id: "orbit-notify" },
      providers: new Map(),
      register: fn => cleanups.push(fn),
      registerEvent() {},
      provider: () => null,
    });

    const log = openChangeLog(plugin);
    plugin.changeLog = log;
    assert.equal(cleanups.length, 1, "open() must register dispose synchronously before layoutReady or async load");

    plugin.onunload();
    assert.equal(log.disposed, true);
    layoutCb();
    await log.ready;

    assert.equal(registeredVaultEvents, 0);
    assert.equal(Boolean(log.started), false);
    assert.equal(log.qt ?? null, null);
    assert.equal(existsSync(path.join(log.folder, "snapshot.json")), false);
  });

  it("ignores v1 days.json and normalizes partial/corrupt v2 day entries in ChangeStats.start() (P1-9)", async () => {
    const root = temporary(), folder = path.join(root, "v1-log"), statsDir = path.join(folder, "stats");
    mkdirSync(statsDir, { recursive: true });
    writeFileSync(path.join(statsDir, "days.json"), JSON.stringify({
      version: 1,
      days: { "2026-12-03": { local: "corrupt" } },
    }));
    const at = Date.parse("2026-12-03T10:00:00.000Z");
    const logV1 = new ChangeLog({ app: vaultApp(root, []), folder, clock: () => at });
    logV1.started = true;
    logV1.entries.push({ id: "e1", at, source: LOCAL, changes: [["T", "task-1", "created"]] });
    logV1.loaded = 1;
    logV1.ready = Promise.resolve();
    const statsV1 = new ChangeStats(logV1);
    await statsV1.start();
    assert.equal(statsV1.days.get("2026-12-03").tasks.created, 1);
    await statsV1.dispose();

    const folder2 = path.join(root, "v2-log"), statsDir2 = path.join(folder2, "stats");
    mkdirSync(statsDir2, { recursive: true });
    writeFileSync(path.join(statsDir2, "days.json"), JSON.stringify({
      version: 2,
      days: {
        "2026-12-03": { local: { changes: 2 } },
        "2026-12-04": "corrupt-entry",
        "2026-12-05": { local: "bad", hours: [1, 2], pages: { "Notes/a.md": "bad" }, tasks: null, reviews: [] },
      },
    }));
    const logV2 = new ChangeLog({ app: vaultApp(root, []), folder: folder2, clock: () => at });
    logV2.started = true;
    logV2.loaded = 0;
    logV2.ready = Promise.resolve();
    const statsV2 = new ChangeStats(logV2);
    await statsV2.start();
    assert.equal(statsV2.days.has("2026-12-04"), false);
    assert.doesNotThrow(() => {
      statsV2.count({
        id: "e2",
        at: Date.parse("2026-12-03T11:00:00.000Z"),
        source: LOCAL,
        changes: [["T", "t-1", "created"], ["V", "Notes/a.md", "approved"], ["M", "Notes/a.md"]],
      });
      statsV2.count({
        id: "e3",
        at: Date.parse("2026-12-05T11:00:00.000Z"),
        source: LOCAL,
        changes: [["T", "t-2", "completed"], ["M", "Notes/a.md"]],
      });
    });
    assert.equal(statsV2.days.get("2026-12-03").tasks.created, 1);
    assert.equal(statsV2.days.get("2026-12-03").reviews.approved, 1);
    assert.equal(statsV2.days.get("2026-12-05").tasks.completed, 1);
    await statsV2.dispose();
  });

  it("keeps ChangeLog timestamps strictly monotonic on clock rollback and flushes large batches without stack overflow (P2-7)", async () => {
    const root = temporary(), folder = path.join(root, "mono-log");
    let now = 5000;
    const log = new ChangeLog({ app: vaultApp(root, []), folder, clock: () => now });
    log.append(LOCAL, 5000, [["A", "Notes/1.md"]]);
    log.append(LOCAL, 5000, [["M", "Notes/1.md"]]);
    now = 4000;
    log.append(LOCAL, 4000, [["M", "Notes/2.md"]]);
    assert.equal(log.entries.length, 3);
    assert.ok(log.entries[0].at < log.entries[1].at, "same-ms append must advance timestamp");
    assert.ok(log.entries[1].at < log.entries[2].at, "clock rollback must still advance timestamp");

    const LARGE = 150000;
    for (let i = 0; i < LARGE; i++) {
      log.pend.push([LOCAL, ["M", `Notes/n-${i}.md`], 6000 + i]);
    }
    now = 9000 + LARGE;
    await log.flush();
    const last = log.entries.at(-1);
    assert.equal(last.changes.length, LARGE);
    assert.equal(last.at, 6000 + LARGE - 1, "a batch has the time of its last change");
    await log.dispose();
  });

  it("refreshes ActivityView feed automatically on orbit-notify:changed and cleans up on close (P2-7)", async () => {
    const env = renderEnv();
    const listeners = new Map();
    const rootSplit = {};
    const app = {
      workspace: {
        rootSplit,
        on: (name, fn) => {
          const list = listeners.get(name) ?? listeners.set(name, []).get(name);
          list.push(fn);
          return { name, fn };
        },
        trigger: (name, ...args) => {
          for (const fn of listeners.get(name) || []) fn(...args);
        },
      },
    };
    const leaf = { app, getRoot: () => rootSplit };
    let reads = 0;
    const state = { view: "feed", stats: { range: 7 }, grouping: "day", sources: [], hidden: ["moved"], folds: {} };
    const plugin = {
      active: true,
      activityState: () => state,
      saveActivityState: patch => Object.assign(state, patch),
      activityData: async () => {
        reads++;
        return {
          at: Date.now(),
          events: [{ id: `ev-${reads}`, type: "provided", source: "outside", title: `Provider item ${reads}`, category: "github", at: Date.now() }],
        };
      },
    };
    const view = new ActivityView(leaf, plugin);
    view.contentEl = env.doc.createElement("div");
    env.doc.body.appendChild(view.contentEl);
    view.contentEl.isShown = () => true;

    await view.onOpen();
    await new Promise(r => setTimeout(r, 20));
    assert.equal(reads, 1);

    app.workspace.trigger("orbit-notify:changed");
    app.workspace.trigger("orbit-notify:changed");
    await new Promise(r => setTimeout(r, 180));
    assert.equal(reads, 2, "debounced feed refresh must run once for burst of orbit-notify:changed events");

    await view.onClose();
    app.workspace.trigger("orbit-notify:changed");
    await new Promise(r => setTimeout(r, 180));
    assert.equal(reads, 2, "closed ActivityView must not refresh after onClose");
  });
});
