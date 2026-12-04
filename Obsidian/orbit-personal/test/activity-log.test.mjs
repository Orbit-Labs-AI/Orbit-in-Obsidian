import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { requireWithObsidian } from "./helpers/obsidian.mjs";
import { countVisits } from "./helpers/work.mjs";

const require = requireWithObsidian(import.meta.url);
const OrbitNotifyPlugin = require("../plugins/orbit-notify/src/plugin.js");
const { ChangeLog } = require("../plugins/orbit-notify/src/change-log.js");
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
});
