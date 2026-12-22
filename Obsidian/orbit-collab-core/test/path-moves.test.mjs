import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { PathMoves, MOVES_INDEX_SAVE_COMMITS } = require("../path-moves.js");
const { DocumentLifecycle } = require("../document-lifecycle.js");
const { movesOf } = require("../../orbit-core/node/git-history.js");

const sha = n => n.toString(16).padStart(40, "0");
const blob = n => `b${n.toString(16).padStart(39, "0")}`;
const T0 = Date.parse("2026-11-01T00:00:00.000Z");
const commit = (n, changes, { login = "alice", at = T0 + n * 60000 } = {}) => ({ sha: sha(n), email: `${login}@users.noreply.github.com`, login, at, changes });
const rename = (from, to, n) => ({ status: "R", oldPath: from, path: to, oldBlob: blob(n), newBlob: blob(n) });
const add = (path, n) => ({ status: "A", oldPath: "", path, oldBlob: "", newBlob: blob(n) });
const remove = (path, n) => ({ status: "D", oldPath: path, path, oldBlob: blob(n), newBlob: "" });

function fakeGit(history) {
  const calls = { available: 0, isAncestor: 0, changes: [], upstream: 0, blobs: 0 };
  const state = { head: history.length - 1, upstream: null };
  const position = value => history.findIndex(item => item.sha === value);
  return {
    calls,
    history,
    moveHead(index) { state.head = index; },
    async available() { calls.available += 1; return true; },
    async head() { return history[state.head]?.sha || null; },
    async isAncestor(a, b) { calls.isAncestor += 1; const ia = position(a), ib = position(b); return ia >= 0 && ib >= 0 && ia <= ib; },
    async changes(base, head) { calls.changes.push([base, head]); return history.slice(base ? position(base) + 1 : 0, position(head) + 1); },
    async upstream() { calls.upstream += 1; return state.upstream; },
    async blobs(list) { calls.blobs += 1; return new Map(list.map(item => [item, { text: "" }])); },
    dispose() {},
  };
}

function memoryIndex() {
  return {
    saved: null,
    writes: 0,
    async read() { return this.saved ? { model: JSON.parse(this.saved), at: 1 } : null; },
    write(model) { this.writes += 1; this.saved = JSON.stringify(model); },
    async clear() { this.saved = null; },
    async dispose() {},
  };
}

function appWith(paths = []) {
  const files = new Set(paths);
  return {
    files,
    vault: {
      adapter: {},
      getAbstractFileByPath: path => files.has(path) ? { path } : null,
      on: (name, callback) => ({ name, callback }),
      offref() {},
    },
    workspace: { on: () => ({}), offref() {} },
  };
}

function baseHistory() {
  return [
    commit(1, [add("Notes/a.md", 1), add("Notes/b.md", 2), add("Old/c.md", 3)]),
    commit(2, [rename("Notes/a.md", "Notes/a2.md", 1)]),
    commit(3, [rename("Old", "Archive/Old", 3)]),
    commit(4, [rename("Notes/a2.md", "Projects/a3.md", 1)], { at: T0 - 86400000 }),
    commit(5, [remove("Notes/b.md", 2)]),
  ];
}

async function started({ git, index, paths = ["Projects/a3.md", "Archive/Old/c.md"] }) {
  const app = appWith(paths);
  const moves = new PathMoves({ app, git, index });
  const lifecycle = new DocumentLifecycle({ app, moves, tracked: () => true });
  await moves.start();
  await new Promise(resolve => setImmediate(resolve));
  return { app, moves, lifecycle };
}

const answers = ({ moves, lifecycle }) => ({
  resolve: ["Notes/a.md", "Notes/a2.md", "Old/c.md", "Notes/b.md"].map(path => moves.resolve(path)),
  history: moves.history("Projects/a3.md").map(({ from, to, sha: commitSha, login }) => [from, to, commitSha, login]),
  status: ["Notes/a.md", "Notes/b.md", "Old/c.md"].map(path => lifecycle.status(path).state),
  deleted: lifecycle.deletedPaths().sort(),
  lifecycleHistory: lifecycle.history("Projects/a3.md").map(entry => [entry.event, entry.path, entry.to || ""]),
});

describe("PathMoves", () => {
  it("reads only the commits after the saved head when a start finds the moves index", async () => {
    const git = fakeGit(baseHistory()), index = memoryIndex();
    git.moveHead(2);
    const first = await started({ git, index });
    assert.deepEqual(git.calls.changes, [[null, sha(3)]]);
    assert.ok(index.saved);
    first.moves.dispose(); first.lifecycle.dispose();
    git.moveHead(4);
    git.calls.changes.length = 0;
    const second = await started({ git, index });
    assert.deepEqual(git.calls.changes, [[sha(3), sha(5)]]);
    const fresh = await started({ git: fakeGit(baseHistory()), index: null });
    assert.deepEqual(answers(second), answers(fresh));
  });

  it("answers resolve and history from a restored index exactly as from a full read", async () => {
    const git = fakeGit(baseHistory()), index = memoryIndex();
    const first = await started({ git, index });
    const restored = await started({ git, index });
    assert.deepEqual(git.calls.changes, [[null, sha(5)]]);
    assert.deepEqual(answers(restored), answers(first));
    assert.deepEqual(restored.moves.list(), first.moves.list());
  });

  it("reads the whole history again when the saved head left it", async () => {
    const index = memoryIndex();
    await started({ git: fakeGit(baseHistory()), index });
    const rewritten = baseHistory().map(item => ({ ...item, sha: sha(item.sha === sha(1) ? 1 : Number.parseInt(item.sha, 16) + 100) }));
    const git = fakeGit(rewritten);
    const restarted = await started({ git, index });
    assert.deepEqual(git.calls.changes, [[null, rewritten.at(-1).sha]]);
    assert.equal(restarted.moves.resolve("Notes/a.md"), "Projects/a3.md");
  });

  it("reads the whole history again after the index was cleared to rebuild the caches", async () => {
    const index = memoryIndex();
    const first = await started({ git: fakeGit(baseHistory()), index });
    await first.moves.clearIndex();
    first.moves.dispose(); first.lifecycle.dispose();
    const git = fakeGit(baseHistory());
    await started({ git, index });
    assert.deepEqual(git.calls.changes, [[null, sha(5)]]);
  });

  it("ignores a damaged index and reads the whole history", async () => {
    const index = memoryIndex();
    index.saved = JSON.stringify({ head: sha(3), paths: ["Notes/a.md"], commits: [[sha(2), "alice", "", 1]], moves: [[0, 0, 9, 0]], readers: {} });
    const git = fakeGit(baseHistory());
    const restarted = await started({ git, index });
    assert.deepEqual(git.calls.changes, [[null, sha(5)]]);
    assert.equal(restarted.moves.resolve("Notes/a.md"), "Projects/a3.md");
  });

  it("checks that Git is available once per session and reads one log per head change for every reader", async () => {
    const git = fakeGit(baseHistory()), seen = [];
    git.moveHead(2);
    const app = appWith(["Projects/a3.md"]);
    const moves = new PathMoves({ app, git, index: null });
    moves.watch((commits, info) => seen.push([commits.length, info.moves.length, info.full]));
    await moves.start();
    git.moveHead(3); await moves.refresh();
    git.moveHead(4); await moves.refresh();
    await moves.refresh();
    assert.equal(git.calls.available, 1);
    assert.equal(git.calls.changes.length, 3);
    assert.deepEqual(seen, [[3, 2, true], [1, 1, false], [1, 0, false]]);
    moves.dispose();
  });

  it("saves the index after a full read and after many new commits, never after each commit", async () => {
    const history = baseHistory();
    for (let n = 6; n < 6 + MOVES_INDEX_SAVE_COMMITS + 2; n += 1) history.push(commit(n, []));
    const git = fakeGit(history), index = memoryIndex();
    git.moveHead(3);
    const { moves } = await started({ git, index });
    assert.equal(index.writes, 1);
    for (let at = 4; at < history.length; at += 1) { git.moveHead(at); await moves.refresh(); }
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(index.writes, 3);
    moves.dispose();
    assert.equal(index.writes, 4);
  });

  it("saves the index again once the lifecycle has read the document IDs of deleted pages", async () => {
    const git = fakeGit(baseHistory()), index = memoryIndex();
    await started({ git, index });
    assert.equal(git.calls.blobs, 1);
    assert.equal(index.writes, 2);
    assert.deepEqual(JSON.parse(index.saved).readers.lifecycle.blobs, [[blob(2), ""]]);
    const again = fakeGit(baseHistory());
    await started({ git: again, index });
    assert.equal(again.calls.blobs, 0);
  });

  it("orders moves by their sequence, never by the author's clock", async () => {
    const git = fakeGit(baseHistory());
    const { moves } = await started({ git, index: null });
    const history = moves.history("Projects/a3.md");
    assert.deepEqual(history.map(step => step.to), ["Notes/a2.md", "Projects/a3.md"]);
    assert.ok(history[1].at < history[0].at);
  });

  it("keeps this session's moves after the history when it reads the whole history again", async () => {
    const git = fakeGit(baseHistory());
    const app = appWith(["Projects/a4.md", "Archive/Old/c.md"]);
    const moves = new PathMoves({ app, git, index: null });
    await moves.start();
    moves.noteRename("Projects/a3.md", "Projects/a4.md");
    const rewritten = baseHistory().map(item => ({ ...item, sha: sha(Number.parseInt(item.sha, 16) + 100) }));
    git.history.splice(0, git.history.length, ...rewritten);
    await moves.refresh();
    assert.deepEqual(moves.list().map(move => move.to), ["Notes/a2.md", "Archive/Old", "Projects/a3.md", "Projects/a4.md"]);
    assert.equal(moves.resolve("Notes/a.md"), "Projects/a4.md");
    moves.dispose();
  });

  it("keeps the moves it has when a Git read fails, and reads again at the next head change", async () => {
    const git = fakeGit(baseHistory());
    git.moveHead(2);
    const { moves } = await started({ git, index: null });
    const before = moves.list();
    const changes = git.changes;
    git.changes = async () => { throw new Error("git log timed out"); };
    git.moveHead(4);
    await moves.refresh();
    assert.deepEqual(moves.list(), before);
    git.changes = changes;
    await moves.refresh();
    assert.equal(moves.resolve("Notes/a.md"), "Projects/a3.md");
    assert.equal(git.calls.available, 2);
  });

  it("does not count the rename of a temporary write as a document move", () => {
    const moves = new PathMoves({ app: appWith(), index: null });
    let changes = 0;
    moves.onChange = () => { changes += 1; };
    moves.noteRename("collaboration/log/history/2026-11/x.json.tmp", "collaboration/log/history/2026-11/x.json");
    moves.noteRename("Notes/x.md", "Notes/y.md");
    assert.deepEqual(moves.list().map(move => [move.from, move.to]), [["Notes/x.md", "Notes/y.md"]]);
    assert.equal(changes, 1);
  });

  it("keeps this session's renames after the moves read from a restored index", async () => {
    const index = memoryIndex();
    await started({ git: fakeGit(baseHistory()), index });
    const app = appWith(["Projects/a4.md", "Archive/Old/c.md"]);
    const moves = new PathMoves({ app, git: fakeGit(baseHistory()), index });
    moves.noteRename("Projects/a3.md", "Projects/a4.md");
    await moves.start();
    const list = moves.list();
    assert.deepEqual(list.at(-1), { sha: null, login: null, email: "", at: list.at(-1).at, from: "Projects/a3.md", to: "Projects/a4.md", folder: false });
    assert.equal(moves.resolve("Notes/a.md"), "Projects/a4.md");
  });

  it("indexes appended moves without rebuilding the index of earlier moves", async () => {
    const moves = new PathMoves({ app: appWith(), index: null });
    for (let n = 0; n < 50; n += 1) moves.noteRename(`Notes/${n}.md`, `Notes/${n + 1}.md`);
    moves.candidates("from", "Notes/0.md");
    const index = moves.pathIndex;
    moves.noteRename("Notes/50.md", "Notes/51.md");
    assert.deepEqual(moves.candidates("from", "Notes/50.md").map(move => move.to), ["Notes/51.md"]);
    assert.equal(moves.pathIndex, index);
    assert.equal(index.length, 51);
  });

  it("hands every reader the moves it found, so the lifecycle never derives them again", async () => {
    const history = [commit(1, [add("Notes/x.md", 1)]), commit(2, [remove("Notes/x.md", 1), add("Notes/y.md", 2)])];
    const app = appWith(["Notes/y.md"]);
    const delivered = [];
    const git = fakeGit(history);
    const lifecycle = new DocumentLifecycle({ app, moves: { watch: reader => { delivered.push(reader); return () => {}; } }, tracked: () => true });
    const inferred = [{ sha: sha(2), login: "alice", email: "", at: history[1].at, from: "Notes/x.md", to: "Notes/y.md", inferred: true }];
    assert.deepEqual(movesOf(history), []);
    delivered[0].ingest(history, { full: true, head: sha(2), git, moves: inferred });
    assert.deepEqual(lifecycle.history("Notes/y.md").map(entry => entry.event), ["created", "moved"]);
    lifecycle.dispose();
  });
});

describe("the places where the page may be that a record names by its path", () => {
  const A = "Notes/Plan.md", B = "Notes/Plan 2027.md", C = "Notes/Plan 2028.md";
  const minute = n => T0 + n * 60000;
  const indexed = async history => {
    const moves = new PathMoves({ app: appWith(), git: fakeGit(history), index: null });
    await moves.start();
    return moves;
  };

  it("start with the first rename after the record, also when later pages took the name and left it too", async () => {
    const moves = await indexed([commit(1, [rename(A, B, 1)]), commit(2, [add(A, 2)]), commit(3, [rename(A, C, 2)])]);
    assert.deepEqual([0, 2, 4].map(at => moves.trail(A, { since: minute(at) })), [[B, C], [C], [A]]);
    moves.dispose();
  });

  it("leave out the renames that the writer of the record knew, whatever the clocks say", async () => {
    const slow = { at: minute(1) - 5 * 60000 }, fast = { at: minute(1) + 5 * 60000 };
    for (const clock of [slow, fast]) for (const second of [B, C]) {
      const moves = await indexed([commit(1, [rename(A, B, 1)], clock), commit(2, [rename(A, second, 2)], slow)]), after = gone => moves.trail(A, { since: minute(2), gone });
      assert.deepEqual([after("")[0], after(sha(1)), after(sha(2))], [B, [second], [A]]);
      moves.dispose();
    }
  });

  it("go by the time alone when the record tells nothing or names a commit that this index does not know, and then as far back as asked", async () => {
    const moves = await indexed([commit(1, [rename(A, B, 1)]), commit(5, [rename(A, C, 2)])]), slack = 5 * 60000;
    for (const gone of [null, sha(99)]) {
      assert.deepEqual([3, 9].map(at => moves.trail(A, { since: minute(at), gone })), [[C], [A]]);
      assert.deepEqual([moves.trail(A, { since: minute(9), gone, slack }), moves.trail(A, { since: minute(9), gone: sha(5), slack })], [[C], [A]]);
    }
    moves.dispose();
  });

  it("end where a later rename or the rename of a folder took the page", async () => {
    const moves = await indexed([commit(1, [rename(A, B, 1)])]);
    moves.noteRename(B, C);
    moves.noteRename("Notes", "Archive", true);
    assert.equal(moves.trail(A, { since: minute(0) })[0], "Archive/Plan 2028.md");
    moves.dispose();
  });

  it("include a name that the page left only in this session, since that rename may be taken back, and never one that it left in Git", async () => {
    const moves = await indexed([commit(1, [rename(A, B, 1)])]);
    moves.noteRename(B, C);
    assert.deepEqual(moves.trail(A, { since: minute(0) }), [C, B]);
    moves.dispose();
  });

  it("come back to a page that was renamed back", async () => {
    const moves = await indexed([commit(1, [rename(A, B, 1)]), commit(2, [rename(B, A, 1)])]);
    assert.deepEqual(moves.trail(A, { since: minute(0), gone: "" }), [A]);
    moves.dispose();
  });

  it("take a deletion and an identical new page from before the record for no rename of its page", async () => {
    const history = [commit(1, [remove(A, 1), add(B, 1)])];
    assert.equal(movesOf(history)[0].inferred, true);
    const moves = await indexed(history);
    assert.deepEqual([moves.trail(A, { since: minute(2), gone: "" }), moves.trail(A, { since: minute(0), gone: "" })], [[A], [B]]);
    moves.dispose();
  });

  it("go by this device's own clock for a rename of the running session", async () => {
    const moves = await indexed([commit(1, [add(A, 1)])]);
    moves.noteRename(A, B);
    const [{ at }] = moves.departures(A);
    assert.deepEqual([moves.trail(A, { since: at, gone: "" }), moves.trail(A, { since: at - 1, gone: "" })], [[A], [B, A]]);
    moves.dispose();
  });

  it("are the name itself, and what a writer knows of a name is nothing, until the index has loaded", async () => {
    const moves = new PathMoves({ app: appWith(), git: fakeGit([commit(1, [rename(A, B, 1)])]), index: null });
    assert.deepEqual([moves.leftFrom(A), moves.trail(A)], [null, [A]]);
    await moves.start();
    assert.deepEqual([moves.leftFrom(A), moves.leftFrom(B)], [{ gone: sha(1), reused: true }, { gone: "", reused: false }]);
    moves.noteRename(B, C);
    assert.deepEqual(moves.leftFrom(B), { gone: "", reused: true });
    moves.dispose();
  });

  it("are up to date once every commit has been read, and the index says so when Git does not answer", async () => {
    const git = fakeGit([commit(1, [add(A, 1)]), commit(2, [rename(A, B, 1)])]);
    git.moveHead(0);
    const moves = new PathMoves({ app: appWith(), git, index: null });
    await moves.start();
    git.moveHead(1);
    assert.equal(await moves.current(), true);
    assert.equal(moves.leftFrom(A).gone, sha(2));
    const { head } = git;
    git.head = async () => { throw new Error("git did not answer"); };
    assert.equal(await moves.current(), false);
    git.head = head;
    assert.equal(await moves.current(), true);
    moves.dispose();
  });
});

describe("path moves across Unicode spellings and letter case", () => {
  const composed = "Notes/Caf\u{e9}.md", decomposed = "Notes/Cafe\u{301}.md";

  it("follows a Git move recorded in NFC for a reference stored in NFD, and answers with the vault's own spelling", async () => {
    const app = appWith(["Moved/Caf\u{e9}.md"]);
    const moves = new PathMoves({ app, git: fakeGit([commit(1, [add(composed, 1)]), commit(2, [rename(composed, "Moved/Caf\u{e9}.md", 1)])]), index: memoryIndex() });
    await moves.refresh();
    assert.equal(moves.resolve(decomposed), "Moved/Caf\u{e9}.md");
    assert.equal(moves.resolve(composed), "Moved/Caf\u{e9}.md");
    assert.deepEqual(moves.history("Moved/Cafe\u{301}.md".normalize("NFD")).map(step => step.from), [composed]);
    moves.dispose();
  });

  it("answers the path of the file the vault holds when the reference differs only in its Unicode form", () => {
    const app = appWith([decomposed]);
    const moves = new PathMoves({ app, index: memoryIndex() });
    assert.equal(moves.resolve(composed), decomposed);
    moves.dispose();
  });

  it("follows a rename that changes only the letter case, made in this session", () => {
    const app = appWith(["Notes/doc.md"]);
    const moves = new PathMoves({ app, index: memoryIndex() });
    moves.noteRename("Notes/Doc.md", "Notes/doc.md");
    assert.equal(moves.resolve("Notes/Doc.md"), "Notes/doc.md");
    moves.dispose();
  });

  it("says a page deleted on the shared branch is deleted whichever Unicode form a record kept", async () => {
    const app = appWith([]);
    const moves = new PathMoves({ app, git: fakeGit([commit(1, [add(composed, 1)]), commit(2, [remove(composed, 1)])]), index: memoryIndex() });
    const lifecycle = new DocumentLifecycle({ app, moves });
    await moves.refresh();
    assert.equal(lifecycle.status(decomposed).state, "deleted");
    assert.equal(lifecycle.status(composed).state, "deleted");
    lifecycle.dispose(); moves.dispose();
  });

  it("RC-8B: refresh() queries git.changes(base, head) without firstParent so merged second-parent renames are never skipped", async () => {
    const optsSeen = [];
    const baseGit = fakeGit([commit(1, [add("Notes/a.md", 1)]), commit(2, [rename("Notes/a.md", "Notes/b.md", 1)])]);
    const origChanges = baseGit.changes.bind(baseGit);
    baseGit.changes = async (b, h, opts) => { optsSeen.push(opts); return origChanges(b, h); };
    const moves = new PathMoves({ app: appWith(["Notes/b.md"]), git: baseGit, index: null });
    await moves.refresh();
    assert.equal(optsSeen.length, 1);
    assert.equal(optsSeen[0]?.firstParent, undefined);
    assert.equal(moves.resolve("Notes/a.md"), "Notes/b.md");
    moves.dispose();
  });
});
