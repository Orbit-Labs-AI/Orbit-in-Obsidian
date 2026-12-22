import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { compose } from "../../orbit-testkit/compose.mjs";
import { createGitLab } from "../../orbit-testkit/git.mjs";
import loader from "../../orbit-testkit/loader.cjs";

const SEEN_KEY = "orbit-changes-seen", NOTE = "Plan.md", GIT_IDLE_MS = 15000;
const sha = index => index.toString(16).padStart(40, "0");
const edit = path => [{ sha: sha(1), parents: [], at: 1000, login: "alice", message: "edit", paths: [{ status: "M", path, oldPath: path }] }];

async function device(t, { seen = null, lab = null } = {}) {
  const host = await compose(lab ? { git: lab, actor: "alice" } : {}), { app, clock, disk, obsidian } = host, { source } = host.sandbox();
  t.after(async () => { await host.dispose(); lab?.dispose(); });
  const save = app.saveLocalStorage, writes = [], put = value => save(SEEN_KEY, value);
  if (seen) put(seen);
  app.saveLocalStorage = (key, value) => { writes.push(key); save(key, value); };
  return { app, clock, disk, obsidian, source, changes: source("orbit-core/collab/changes.js"), writes, put, stored: () => app.loadLocalStorage(SEEN_KEY) };
}

async function repository(t, text = "one\n") {
  const lab = createGitLab(null, { files: { [NOTE]: text } }), found = await device(t, { lab }), { disk, source } = found;
  const git = (...args) => lab.git(disk.base, ...args).trim(), { GitHistory } = source("orbit-core/node/git-history.js");
  return {
    ...found, lab, git,
    reader: () => { const reader = new GitHistory({ root: disk.base }); t.after(() => reader.dispose()); return reader; },
    commit: next => { disk.outside.write(NOTE, next); git("add", NOTE); git("commit", "-q", "-m", next.trim()); return git("rev-parse", "HEAD"); },
    logs: () => disk.log.filter(entry => entry.op === "git log").length,
  };
}

function heldGit(commitsFor = edit) {
  const waiting = [], git = {
    active: 0, calls: 0,
    head: async () => sha(1),
    async noteLog(path, limit) {
      git.calls += 1;
      git.active += 1;
      await new Promise(resolve => waiting.push(resolve));
      git.active -= 1;
      return commitsFor(path, limit);
    },
    releaseAll() { for (const resolve of waiting.splice(0)) resolve(); },
  };
  return git;
}

describe("the changes of a note", () => {
  it("become blocks, one net change and a map of lines without a DOM", () => {
    const { source } = loader.createSandbox({}), changes = source("orbit-core/collab/changes.js"), { lineDiff } = source("orbit-core/ui/diff.js");
    assert.equal(changes.VIEW_TYPE, "orbit-changes");
    const diff = lineDiff(["line 1", "line 2 old", "line 3"], ["line 1", "line 2 new", "line 3", "line 4"]);
    assert.ok(diff.hunks.length >= 1);
    assert.ok(changes.diffModel(diff).segments.some(segment => segment.type === "block"));
    const merged = changes.netChange([
      { path: "a.md", oldPath: "a.md", base: "b1", head: "h1", editor: "alice", at: 1000 },
      { path: "b.md", oldPath: "a.md", base: "h1", head: "h2", editor: "bob", at: 2000 },
    ]);
    assert.deepEqual([merged.base, merged.head, merged.path, merged.oldPath], ["b1", "h2", "b.md", "a.md"]);
    const mapped = changes.lineMap(["a", "b", "c"], ["a", "x", "b", "c"]);
    assert.deepEqual([0, 1, 2].map(line => mapped.get(line)), [0, 2, 3]);
  });

  it("are read at once where no startup scheduler runs, and reading starts none", async t => {
    const { app, changes } = await device(t);
    await changes.listChanges(app, "a.md", { git: { head: async () => sha(1), noteLog: async path => edit(path) } });
    assert.equal(Object.getOwnPropertySymbols(app).some(symbol => String(symbol).includes("orbit.startup")), false);
  });

  it("take at most two reads of one Git reader at once", async t => {
    const { app, clock, changes } = await device(t), git = heldGit();
    const reads = ["a.md", "b.md", "c.md", "d.md"].map(path => changes.listChanges(app, path, { git }));
    for (const started of [2, 4]) {
      await clock.settle();
      assert.deepEqual([git.active, git.calls], [2, started]);
      git.releaseAll();
    }
    assert.equal((await Promise.all(reads)).length, 4);
  });

  it("share the startup scheduler's Git slots among all readers until it is idle; then each reader runs two", async t => {
    const { app, clock, source, changes } = await device(t), { STARTUP_GIT_SLOTS, STARTUP_IDLE_WAIT_MS, startupScheduler } = source("orbit-core/runtime/startup.js");
    startupScheduler(app);
    const comments = heldGit(), view = heldGit(), active = () => comments.active + view.active;
    const readFour = () => Promise.all([["a.md", comments], ["b.md", comments], ["c.md", view], ["d.md", view]].map(([path, git]) => changes.listChanges(app, path, { git })));
    const release = () => { comments.releaseAll(); view.releaseAll(); };
    const first = readFour();
    for (let round = 0; round < 2; round += 1) {
      await clock.settle();
      assert.equal(active(), STARTUP_GIT_SLOTS);
      release();
    }
    await first;
    await clock.advance(STARTUP_IDLE_WAIT_MS);
    const later = readFour();
    await clock.settle();
    assert.equal(active(), 4);
    release();
    await later;
  });

  it("the note log has one cache: Comments' read and the view's first read of a note at one HEAD start one git log, and a new commit one more", async t => {
    const { app, changes, reader, commit, logs } = await repository(t);
    commit("two\n");
    const comments = reader(), view = reader(), readView = () => changes.readHistory(app, NOTE, { limit: changes.NOTE_CHANGES_LIMIT, git: view });
    const fromComments = await changes.listChanges(app, NOTE, { git: comments }), fromView = await readView();
    assert.equal(logs(), 1);
    assert.deepEqual(fromView.changes.map(change => change.head), fromComments.map(change => change.head));
    assert.equal(fromView.full, false);
    const head = commit("three\n"), after = await readView();
    assert.equal(logs(), 2);
    assert.equal(after.changes[0].head, head);
  });

  it("a merged offline edit counts once against the history the member saw, not its author date", async t => {
    const { app, clock, changes, lab, git, reader } = await repository(t, "base\n"), at = clock.now() + 60000, history = reader();
    changes.markSeen(app, "alice", NOTE, at, git("rev-parse", "HEAD"));
    changes.flushSeen(app);
    const offline = lab.push("bob", { [NOTE]: "base\nnew\n" }, { at: at - 3600000 });
    git("fetch", "-q", "origin");
    git("merge", "-q", "--no-ff", "-m", "sync", offline);
    const read = () => changes.readHistory(app, NOTE, { git: history, look: changes.lastLook(app, "alice", NOTE) });
    const first = await read(), fresh = first.changes.filter(change => changes.afterLook(change, at));
    assert.deepEqual(fresh.map(change => [change.head, change.editor]), [[offline, "bob"]]);
    assert.equal(changes.lastLook(app, "bob", NOTE).head, undefined);
    changes.markSeen(app, "alice", NOTE, at + 1, first.head);
    assert.ok((await read()).changes.every(change => !changes.afterLook(change, at)));
    changes.flushSeen(app);
  });

  it("a pooled Git reader stays open while a read waits for a startup slot, however long the wait", async t => {
    const { app, clock, source, changes, commit } = await repository(t), { STARTUP_IDLE_DEADLINE_MS, startupScheduler } = source("orbit-core/runtime/startup.js");
    const scheduler = startupScheduler(app), slowTask = Promise.withResolvers(), read = () => changes.readHistory(app, NOTE);
    void scheduler.schedule(() => slowTask.promise, { priority: "background" });
    const held = await Promise.all([scheduler.gitSlot(), scheduler.gitSlot()]);
    held.pop()();
    assert.equal((await clock.until(read())).changes.length, 1);
    held.push(await scheduler.gitSlot());
    const longest = STARTUP_IDLE_DEADLINE_MS - 1000;
    assert.ok(longest > GIT_IDLE_MS, "the wait outlasts the pool's own patience");
    commit("two\n");
    let answered = false;
    const waiting = read().finally(() => { answered = true; });
    await clock.advance(longest);
    assert.equal(answered, false);
    for (const release of held) release();
    assert.equal((await clock.until(waiting)).changes.length, 2);
    slowTask.resolve();
    await clock.advance(STARTUP_IDLE_DEADLINE_MS);
    clock.assertIdle();
  });

  it("commits by authors without a GitHub noreply address count with editor \"\", and readHistory says when the log reached its limit", async t => {
    const { app, changes } = await device(t);
    const commits = [
      { sha: sha(1), parents: [], at: 1000, login: null, message: "add", paths: [{ status: "A", path: "n.md", oldPath: "" }] },
      { sha: sha(2), parents: [sha(1)], at: 10 * 60 * 60000, login: "alice", message: "edit", paths: [{ status: "M", path: "n.md", oldPath: "n.md" }] },
    ];
    const git = { head: async () => sha(2), noteLog: async (path, limit) => commits.slice(0, limit) };
    const all = await changes.readHistory(app, "n.md", { limit: 5, git });
    assert.deepEqual([all.full, all.changes.map(change => change.editor)], [false, ["alice", ""]]);
    assert.equal((await changes.readHistory(app, "n.md", { limit: 2, git })).full, true);
  });
});

describe("seen marks: when the member last looked at a note's changes", () => {
  it("a history provider without a Git revision updates the time but preserves the last Git look", async t => {
    const { app, clock, obsidian, source, changes } = await device(t), path = "Notes/Plan.md";
    const unregister = source("orbit-core/runtime/capabilities.js").registerCapabilities(app, { providerId: "history", capabilities: { changes: { open() {} } } });
    t.after(unregister);
    app.viewRegistry.registerView(changes.VIEW_TYPE, leaf => new obsidian.ItemView(leaf));
    changes.markSeen(app, "", path, 200, sha(3));
    await changes.openChanges(app, path, { since: 100 });
    changes.flushSeen(app);
    const { at, head } = changes.lastLook(app, "", path);
    assert.deepEqual([at, head], [clock.now(), sha(3)]);
  });

  it("reads what another build or tool wrote to local storage, also after this device looked", async t => {
    const { app, changes, put } = await device(t, { seen: { since: 100, notes: { "bob\u0000Plan.md": 500 } } });
    assert.equal(changes.lastSeen(app, "bob", NOTE), 500);
    put({ since: 100, notes: { "bob\u0000Plan.md": 900 } });
    assert.equal(changes.lastSeen(app, "bob", NOTE), 900);
    assert.equal(changes.lastSeen(app, "bob", "Other.md"), 100);
  });

  it("marks are written once per save window and merged with what another build wrote meanwhile", async t => {
    const { app, clock, changes, writes, put, stored } = await device(t, { seen: { since: 100, notes: {} } });
    for (const [path, at] of [["A.md", 1000], ["B.md", 2000], ["A.md", 3000]]) changes.markSeen(app, "bob", path, at);
    assert.equal(writes.length, 0);
    assert.equal(changes.lastSeen(app, "bob", "A.md"), 3000);
    put({ since: 100, notes: { "alice\u0000C.md": 700, "bob\u0000B.md": 2500 } });
    await clock.advance(changes.SEEN_SAVE_DELAY_MS);
    assert.equal(writes.length, 1);
    assert.deepEqual(stored(), { since: 100, notes: { "bob\u0000A.md": 3000, "bob\u0000B.md": 2500, "alice\u0000C.md": 700 } });
  });

  it("a look recorded before Identity knew the account counts for that account", async t => {
    const { app, clock, changes } = await device(t, { seen: { since: 100, notes: { "bob\u0000Plan.md": 400 } } });
    changes.markSeen(app, "", NOTE, 800);
    assert.equal(changes.lastSeen(app, "bob", NOTE), 800);
    await clock.advance(changes.SEEN_SAVE_DELAY_MS);
    assert.equal(changes.lastSeen(app, "bob", NOTE), 800);
  });

  it("the first run counts every older change as seen and saves that moment once", async t => {
    const { app, clock, changes, writes, stored } = await device(t), began = clock.now();
    assert.equal(changes.lastSeen(app, "bob", NOTE), began);
    clock.spend(500);
    assert.equal(changes.lastSeen(app, "bob", "Other.md"), began);
    await clock.advance(changes.SEEN_SAVE_DELAY_MS);
    assert.equal(writes.length, 1);
    assert.deepEqual(stored(), { since: began, notes: {} });
  });

  it("flushSeen writes the marks at once, as a plugin's unload does", async t => {
    const { app, clock, changes, writes } = await device(t, { seen: { since: 100, notes: {} } });
    changes.markSeen(app, "bob", "A.md", 1000);
    changes.flushSeen(app);
    assert.equal(writes.length, 1);
    await clock.advance(changes.SEEN_SAVE_DELAY_MS);
    assert.equal(writes.length, 1);
  });
});
