import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { createHost, drainMicrotasks } from "./helpers/runtime-host.mjs";

const require = createRequire(import.meta.url);
const changes = require("../collab/changes.js");
const diffMod = require("../ui/diff.js");
const { GitHistory, useGitLogger } = require("../node/git-history.js");
const { STARTUP_GIT_SLOTS, STARTUP_IDLE_WAIT_MS, startupScheduler } = require("../runtime/startup.js");

const sha = index => index.toString(16).padStart(40, "0");
const quietApp = (extra = {}) => ({ workspace: { onLayoutReady() {} }, ...extra });

function heldGit(commitsFor) {
  const gate = { active: 0, peak: 0, calls: 0, waiting: [] };
  const git = {
    gate,
    head: async () => sha(1),
    async noteLog(notePath, limit) {
      gate.calls++; gate.active++; gate.peak = Math.max(gate.peak, gate.active);
      await new Promise(resolve => gate.waiting.push(resolve));
      gate.active--;
      return commitsFor(notePath, limit);
    },
    releaseAll() { for (const resolve of gate.waiting.splice(0)) resolve(); },
  };
  return git;
}

function storageApp(initial = null) {
  const values = new Map(initial ? [["orbit-changes-seen", JSON.stringify(initial)]] : []), writes = [];
  return {
    writes,
    write(value) { values.set("orbit-changes-seen", JSON.stringify(value)); },
    read() { return values.has("orbit-changes-seen") ? JSON.parse(values.get("orbit-changes-seen")) : null; },
    app: {
      loadLocalStorage: key => (values.has(key) ? JSON.parse(values.get(key)) : null),
      saveLocalStorage: (key, value) => { writes.push(key); values.set(key, JSON.stringify(value)); },
    },
  };
}

describe("collab changes shared utilities (V3-33b, V2-COMP-04, S6-03, PERF-06)", () => {
  it("exports stable VIEW_TYPE and maps line/word diffs cleanly without DOM", () => {
    assert.equal(changes.VIEW_TYPE, "orbit-changes");
    const oldLines = ["line 1", "line 2 old", "line 3"];
    const newLines = ["line 1", "line 2 new", "line 3", "line 4"];
    const diff = diffMod.lineDiff(oldLines, newLines);
    const model = changes.diffModel(diff);
    assert.ok(diff.hunks.length >= 1);
    assert.ok(model.segments.some(seg => seg.type === "block"));
    const merged = changes.netChange([
      { path: "a.md", oldPath: "a.md", base: "b1", head: "h1", editor: "alice", at: 1000 },
      { path: "b.md", oldPath: "a.md", base: "h1", head: "h2", editor: "bob", at: 2000 },
    ]);
    assert.equal(merged.base, "b1");
    assert.equal(merged.head, "h2");
    assert.equal(merged.path, "b.md");
    assert.equal(merged.oldPath, "a.md");

    const mapped = changes.lineMap(["a", "b", "c"], ["a", "x", "b", "c"]);
    assert.equal(mapped.get(0), 0);
    assert.equal(mapped.get(1), 2);
    assert.equal(mapped.get(2), 3);
  });

  it("without a startup scheduler on the app, changes.js starts none and reads at once", async () => {
    const app = quietApp();
    const git = { head: async () => sha(1), noteLog: async notePath => [{ sha: sha(1), parents: [], at: 1000, login: "alice", message: "edit", paths: [{ status: "M", path: notePath, oldPath: notePath }] }] };
    await changes.listChanges(app, "a.md", { git });
    assert.equal(Object.getOwnPropertySymbols(app).some(symbol => String(symbol).includes("orbit.startup")), false);
  });

  it("listChanges runs at most two reads of one Git reader at once", async () => {
    const git = heldGit(notePath => [{ sha: sha(1), parents: [], at: 1000, login: "alice", message: "edit", paths: [{ status: "M", path: notePath, oldPath: notePath }] }]);
    const app = quietApp();
    const reads = ["a.md", "b.md", "c.md", "d.md"].map(notePath => changes.listChanges(app, notePath, { git }));
    for (let round = 0; round < 6; round++) { await drainMicrotasks(); git.releaseAll(); }
    const results = await Promise.all(reads);
    assert.equal(results.length, 4);
    assert.equal(git.gate.calls, 4);
    assert.ok(git.gate.peak <= 2, `peak ${git.gate.peak}`);
  });

  it("before the startup scheduler is idle, reads of every reader share its Git slots; after idle each reader runs two", async () => {
    const host = createHost();
    startupScheduler(host.app);
    host.workspace.finishLayout();
    const commits = notePath => [{ sha: sha(1), parents: [], at: 1000, login: "alice", message: "edit", paths: [{ status: "M", path: notePath, oldPath: notePath }] }];
    const comments = heldGit(commits), view = heldGit(commits);
    let peak = 0;
    const active = () => comments.gate.active + view.gate.active;
    const first = [...["a.md", "b.md"].map(notePath => changes.listChanges(host.app, notePath, { git: comments })), ...["c.md", "d.md"].map(notePath => changes.listChanges(host.app, notePath, { git: view }))];
    await drainMicrotasks(6);
    peak = Math.max(peak, active());
    assert.equal(active(), STARTUP_GIT_SLOTS);
    comments.releaseAll(); view.releaseAll();
    await drainMicrotasks(6);
    peak = Math.max(peak, active());
    comments.releaseAll(); view.releaseAll();
    await Promise.all(first);
    assert.ok(peak <= STARTUP_GIT_SLOTS, `peak ${peak}`);
    await host.clock.advance(STARTUP_IDLE_WAIT_MS);
    const later = [...["a.md", "b.md"].map(notePath => changes.listChanges(host.app, notePath, { git: comments })), ...["c.md", "d.md"].map(notePath => changes.listChanges(host.app, notePath, { git: view }))];
    await drainMicrotasks(6);
    assert.equal(active(), 4);
    comments.releaseAll(); view.releaseAll();
    await Promise.all(later);
  });

  it("the note log has one cache: Comments' read and the view's first read of a note at one HEAD start one git log, and a new commit one more", async () => {
    const tmp = await mkdtemp(path.join(os.tmpdir(), "orbit-changes-ring-"));
    const git = (...args) => execFileSync("git", ["-C", tmp, "-c", "user.name=Alice", "-c", "user.email=1+alice@users.noreply.github.com", "-c", "commit.gpgsign=false", ...args], { encoding: "utf8" }).trim();
    const runs = new Map();
    useGitLogger({ perf: name => runs.set(name, (runs.get(name) || 0) + 1) });
    try {
      git("init", "-q", "-b", "main");
      for (const line of ["one", "two"]) { await writeFile(path.join(tmp, "Plan.md"), `${line}\n`); git("add", "Plan.md"); git("commit", "-q", "-m", line); }
      const app = quietApp();
      const commentsReader = new GitHistory({ root: tmp }), viewReader = new GitHistory({ root: tmp });
      const fromComments = await changes.listChanges(app, "Plan.md", { git: commentsReader });
      const fromView = await changes.readHistory(app, "Plan.md", { limit: changes.NOTE_CHANGES_LIMIT, git: viewReader });
      assert.equal(runs.get("git.log"), 1);
      assert.deepEqual(fromView.changes.map(change => change.head), fromComments.map(change => change.head));
      assert.equal(fromView.full, false);
      await writeFile(path.join(tmp, "Plan.md"), "three\n"); git("add", "Plan.md"); git("commit", "-q", "-m", "three");
      const after = await changes.readHistory(app, "Plan.md", { limit: changes.NOTE_CHANGES_LIMIT, git: viewReader });
      assert.equal(runs.get("git.log"), 2);
      assert.equal(after.changes[0].head, git("rev-parse", "HEAD"));
      commentsReader.dispose(); viewReader.dispose();
    } finally {
      useGitLogger(null);
      await rm(tmp, { recursive: true, force: true });
    }
  });

  it("a merged offline edit counts once against the history the member saw, not its author date", async t => {
    const tmp = await mkdtemp(path.join(os.tmpdir(), "orbit-changes-look-"));
    const git = (...args) => execFileSync("git", ["-C", tmp, "-c", "user.name=Bob", "-c", "user.email=1+bob@users.noreply.github.com", "-c", "commit.gpgsign=false", ...args], { encoding: "utf8" }).trim();
    const { app } = storageApp(), reader = new GitHistory({ root: tmp }), file = "Plan.md";
    t.after(async () => { reader.dispose(); changes.flushSeen(app); await rm(tmp, { recursive: true, force: true }); });
    git("init", "-q", "-b", "main");
    await writeFile(path.join(tmp, file), "base\n"); git("add", file); git("commit", "-q", "-m", "base");
    git("checkout", "-q", "-b", "offline");
    await writeFile(path.join(tmp, file), "base\nnew\n"); git("commit", "-qam", "offline");
    const offline = git("rev-parse", "HEAD");
    git("checkout", "-q", "main");
    const at = Date.now() + 60000;
    changes.markSeen(app, "alice", file, at, git("rev-parse", "HEAD")); changes.flushSeen(app);
    git("merge", "-q", "--no-ff", "-m", "sync", "offline");
    const read = () => changes.readHistory(app, file, { git: reader, look: changes.lastLook(app, "alice", file) });
    const first = await read(), fresh = first.changes.filter(c => changes.afterLook(c, at));
    assert.deepEqual(fresh.map(c => [c.head, c.editor]), [[offline, "bob"]]);
    assert.equal(changes.lastLook(app, "bob", file).head, undefined);
    changes.markSeen(app, "alice", file, at + 1, first.head);
    assert.ok((await read()).changes.every(c => !changes.afterLook(c, at)));
  });

  it("a pooled Git reader stays open while a read waits for a startup slot, however long the wait", async t => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const tmp = await mkdtemp(path.join(os.tmpdir(), "orbit-changes-pool-"));
    const git = (...args) => execFileSync("git", ["-C", tmp, "-c", "user.name=Alice", "-c", "user.email=1+alice@users.noreply.github.com", "-c", "commit.gpgsign=false", ...args], { encoding: "utf8" }).trim();
    try {
      git("init", "-q", "-b", "main");
      await writeFile(path.join(tmp, "Plan.md"), "one\n"); git("add", "Plan.md"); git("commit", "-q", "-m", "one");
      const host = createHost();
      host.app.vault.adapter.getBasePath = () => tmp;
      const scheduler = startupScheduler(host.app);
      host.workspace.finishLayout();
      assert.equal((await changes.readHistory(host.app, "Plan.md")).changes.length, 1);
      const held = await Promise.all([scheduler.gitSlot(), scheduler.gitSlot()]);
      let settled = null;
      const waiting = changes.readHistory(host.app, "Plan.md").then(value => { settled = { value }; }, error => { settled = { error }; });
      await drainMicrotasks(6);
      t.mock.timers.tick(10 * 60000);
      assert.equal(settled, null);
      for (const release of held) release();
      await waiting;
      assert.equal(settled.error, undefined, String(settled.error?.code || settled.error));
      assert.equal(settled.value.changes.length, 1);
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  });

  it("commits by authors without a GitHub noreply address count with editor \"\", and readHistory says when the log reached its limit", async () => {
    const commits = [
      { sha: sha(1), parents: [], at: 1000, login: null, message: "add", paths: [{ status: "A", path: "n.md", oldPath: "" }] },
      { sha: sha(2), parents: [sha(1)], at: 10 * 60 * 60000, login: "alice", message: "edit", paths: [{ status: "M", path: "n.md", oldPath: "n.md" }] },
    ];
    const git = { head: async () => sha(2), noteLog: async (_path, limit) => commits.slice(0, limit) };
    const all = await changes.readHistory(quietApp(), "n.md", { limit: 5, git });
    assert.equal(all.full, false);
    assert.deepEqual(all.changes.map(change => change.editor), ["alice", ""]);
    const cut = await changes.readHistory(quietApp(), "n.md", { limit: 2, git });
    assert.equal(cut.full, true);
  });
});

describe("seen marks: when the member last looked at a note's changes", () => {
  it("a history provider without a Git revision updates the time but preserves the last Git look", async t => {
    const { app } = storageApp(), path = "Notes/Plan.md";
    const { registerCapabilities } = require("../runtime/capabilities.js");
    const unregister = registerCapabilities(app, { providerId: "history", capabilities: { changes: { open() {} } } });
    t.after(() => { unregister(); changes.flushSeen(app); });
    app.workspace = { getLeavesOfType: () => [], getLeaf: () => ({ setViewState: async () => {} }) };
    app.viewRegistry = { getViewCreatorByType: () => () => null };
    changes.markSeen(app, "", path, 200, sha(3));
    await changes.openChanges(app, path, { since: 100 });
    changes.flushSeen(app);
    const look = changes.lastLook(app, "", path);
    assert.ok(look.at > 200);
    assert.equal(look.head, sha(3));
  });

  it("reads what another build or tool wrote to local storage, also after this device looked", t => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const store = storageApp({ since: 100, notes: { "bob\u0000Plan.md": 500 } });
    assert.equal(changes.lastSeen(store.app, "bob", "Plan.md"), 500);
    store.write({ since: 100, notes: { "bob\u0000Plan.md": 900 } });
    assert.equal(changes.lastSeen(store.app, "bob", "Plan.md"), 900);
    assert.equal(changes.lastSeen(store.app, "bob", "Other.md"), 100);
  });

  it("marks are written once per save window and merged with what another build wrote meanwhile", t => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const store = storageApp({ since: 100, notes: {} });
    changes.markSeen(store.app, "bob", "A.md", 1000);
    changes.markSeen(store.app, "bob", "B.md", 2000);
    changes.markSeen(store.app, "bob", "A.md", 3000);
    assert.equal(store.writes.length, 0);
    assert.equal(changes.lastSeen(store.app, "bob", "A.md"), 3000);
    store.write({ since: 100, notes: { "alice\u0000C.md": 700, "bob\u0000B.md": 2500 } });
    t.mock.timers.tick(changes.SEEN_SAVE_DELAY_MS);
    assert.equal(store.writes.length, 1);
    assert.deepEqual(store.read(), { since: 100, notes: { "bob\u0000A.md": 3000, "bob\u0000B.md": 2500, "alice\u0000C.md": 700 } });
  });

  it("a look recorded before Identity knew the account counts for that account", t => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const store = storageApp({ since: 100, notes: { "bob\u0000Plan.md": 400 } });
    changes.markSeen(store.app, "", "Plan.md", 800);
    assert.equal(changes.lastSeen(store.app, "bob", "Plan.md"), 800);
    t.mock.timers.tick(changes.SEEN_SAVE_DELAY_MS);
    assert.equal(changes.lastSeen(store.app, "bob", "Plan.md"), 800);
  });

  it("the first run counts every older change as seen and saves that moment once", t => {
    t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 50000 });
    const store = storageApp();
    assert.equal(changes.lastSeen(store.app, "bob", "Plan.md"), 50000);
    assert.equal(changes.lastSeen(store.app, "bob", "Other.md"), 50000);
    t.mock.timers.tick(changes.SEEN_SAVE_DELAY_MS);
    assert.equal(store.writes.length, 1);
    assert.deepEqual(store.read(), { since: 50000, notes: {} });
  });

  it("flushSeen writes the marks at once, as a plugin's unload does", t => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const store = storageApp({ since: 100, notes: {} });
    changes.markSeen(store.app, "bob", "A.md", 1000);
    changes.flushSeen(store.app);
    assert.equal(store.writes.length, 1);
    t.mock.timers.tick(changes.SEEN_SAVE_DELAY_MS);
    assert.equal(store.writes.length, 1);
  });
});
