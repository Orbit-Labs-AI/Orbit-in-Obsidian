import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { forAll } from "../../orbit-testkit/random.mjs";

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

describe("a name that more than one page had", () => {
  const P = "Notes/Budget.md", OLD = "Notes/Budget 2025.md", NEW = "Notes/Budget 2026.md";
  const read = async (t, history, { paths = [OLD, NEW], stepwise = false, index = null, app = appWith(paths) } = {}) => {
    const git = fakeGit(history);
    if (stepwise) git.moveHead(0);
    const moves = new PathMoves({ app, git, index });
    t.after(() => moves.dispose());
    await moves.start();
    for (let at = 1; stepwise && at < history.length; at += 1) { git.moveHead(at); await moves.refresh(); }
    return moves;
  };
  const inOneAndInSteps = (title, history, check, options = {}) => {
    for (const stepwise of [false, true]) it(`${title} (${stepwise ? "one commit at a time" : "read at once"})`, async t => check(await read(t, history(), { ...options, stepwise })));
  };

  inOneAndInSteps("is not taken for the page that left it once another page had it and is gone",
    () => [commit(1, [add(P, 1)]), commit(2, [rename(P, OLD, 1)]), commit(3, [add(P, 2)]), commit(4, [remove(P, 2)])],
    moves => assert.equal(moves.resolve(P), null));

  inOneAndInSteps("is not taken for the page that left it once a renamed page had it and is gone",
    () => [commit(1, [add(P, 1), add("Notes/Draft.md", 2)]), commit(2, [rename(P, OLD, 1)]), commit(3, [rename("Notes/Draft.md", P, 2)]), commit(4, [remove(P, 2)])],
    moves => assert.deepEqual([moves.resolve(P), moves.resolve("Notes/Draft.md")], [null, null]));

  inOneAndInSteps("leads to where its last page went",
    () => [commit(1, [add(P, 1)]), commit(2, [rename(P, OLD, 1)]), commit(3, [add(P, 2)]), commit(4, [rename(P, NEW, 2)])],
    moves => assert.deepEqual([moves.resolve(P), moves.history(NEW).map(m => m.from), moves.history(OLD).map(m => m.from)], [NEW, [P], [P]]));

  inOneAndInSteps("ends the way of a page that was deleted there, whatever a later page of that name did",
    () => [commit(1, [add("Notes/Idea.md", 1)]), commit(2, [rename("Notes/Idea.md", P, 1)]), commit(3, [remove(P, 1)]), commit(4, [add(P, 2)]), commit(5, [rename(P, NEW, 2)])],
    moves => assert.deepEqual([moves.resolve("Notes/Idea.md"), moves.resolve(P), moves.history(NEW).map(m => m.from)], [null, NEW, [P]]));

  inOneAndInSteps("gives a new page no history of an earlier page",
    () => [commit(1, [add("Notes/Idea.md", 1)]), commit(2, [rename("Notes/Idea.md", P, 1)]), commit(3, [remove(P, 1)]), commit(4, [add(P, 2)])],
    moves => assert.deepEqual([moves.history(P), moves.list().map(m => m.to)], [[], [P]]), { paths: [P] });

  inOneAndInSteps("keeps two pages apart that took turns at it in one commit",
    () => [commit(1, [add("Notes/Week.md", 1), add(P, 2)]), commit(2, [rename("Notes/Week.md", P, 1), rename(P, NEW, 2)]), commit(3, [remove(P, 1)])],
    moves => assert.deepEqual([moves.resolve("Notes/Week.md"), moves.resolve(P), moves.history(NEW).map(m => m.from)], [null, null, [P]]), { paths: [NEW] });

  inOneAndInSteps("still leads to a page that was deleted by mistake and put back with the same text",
    () => [commit(1, [add("Notes/Idea.md", 1)]), commit(2, [rename("Notes/Idea.md", P, 1)]), commit(3, [remove(P, 1)]), commit(4, [add(P, 1)]), commit(5, [rename(P, NEW, 1)])],
    moves => assert.deepEqual([moves.resolve("Notes/Idea.md"), moves.history(NEW).map(m => m.from)], [NEW, ["Notes/Idea.md", P]]));

  inOneAndInSteps("follows a page that was cut before the next page took the name and pasted after it",
    () => [commit(1, [add(P, 1)]), commit(2, [remove(P, 1)]), commit(3, [add(P, 2)]), commit(4, [add(OLD, 1)]), commit(5, [remove(P, 2)])],
    moves => assert.deepEqual([moves.resolve(P), moves.history(OLD).map(m => m.from)], [null, [P]]));

  inOneAndInSteps("on the way of a page does not stop it there once the page has gone on and another one has the name",
    () => [commit(1, [add("Notes/Idea.md", 1)]), commit(2, [rename("Notes/Idea.md", P, 1)]), commit(3, [rename(P, NEW, 1)]), commit(4, [add(P, 2)])],
    moves => assert.deepEqual([moves.resolve("Notes/Idea.md"), moves.resolve(P)], [NEW, P]), { paths: [NEW, P] });

  inOneAndInSteps("leads to the page that was written anew where the old one was deleted, as the name itself does",
    () => [commit(1, [add("Notes/Idea.md", 1)]), commit(2, [rename("Notes/Idea.md", P, 1)]), commit(3, [remove(P, 1)]), commit(4, [add(P, 2)])],
    moves => assert.deepEqual([moves.resolve("Notes/Idea.md"), moves.resolve(P)], [P, P]), { paths: [P] });

  inOneAndInSteps("follows a page that was moved away, moved back and moved on",
    () => [commit(1, [add(P, 1)]), commit(2, [rename(P, "Notes/Plan.md", 1)]), commit(3, [rename("Notes/Plan.md", "Work/Plan.md", 1)]), commit(4, [rename("Work/Plan.md", "Notes/Plan.md", 1)]), commit(5, [rename("Notes/Plan.md", NEW, 1)])],
    moves => assert.deepEqual([[P, "Notes/Plan.md", "Work/Plan.md"].map(p => moves.resolve(p)), moves.history(NEW).map(m => m.from)], [[NEW, NEW, NEW], [P, "Notes/Plan.md", "Work/Plan.md", "Notes/Plan.md"]]));

  it("is followed when a reference tells its time, to the page that had it then", async t => {
    const pages = [commit(1, [add(P, 1)]), commit(2, [rename(P, OLD, 1)]), commit(3, [add(P, 2)])], at = minute => ({ since: T0 + minute * 60000 });
    const gone = await read(t, [...pages, commit(4, [remove(P, 2)])]), moved = await read(t, [...pages, commit(4, [rename(P, NEW, 2)])]);
    assert.deepEqual([gone.resolve(P, at(1)), gone.resolve(P, at(3)), moved.resolve(P, at(1)), moved.resolve(P, at(3))], [OLD, null, OLD, NEW]);
  });

  it("keeps this answer when the index comes back from the device", async t => {
    const history = [commit(1, [add(P, 1)]), commit(2, [rename(P, OLD, 1)]), commit(3, [add(P, 2)]), commit(4, [remove(P, 2)])], index = memoryIndex();
    const first = await read(t, history, { index }), again = await read(t, history, { index });
    assert.deepEqual([again.resolve(P), again.list()], [null, first.list()]);
    assert.equal(index.writes, 1, "the second start reads the index instead of the history");
  });

  it("counts a page that was made and deleted before any commit", async t => {
    const app = appWith([OLD]), handlers = {};
    app.vault.on = (name, callback) => { handlers[name] = callback; return { name }; };
    const moves = await read(t, [commit(1, [add(P, 1)]), commit(2, [rename(P, OLD, 1)])], { app });
    assert.equal(moves.resolve(P), OLD, "while nobody took the name, it leads to its page");
    app.files.add(P);
    handlers.create({ path: P });
    app.files.delete(P);
    assert.equal(moves.resolve(P), null);
    assert.deepEqual(moves.list().map(m => m.to), [OLD], "a new page is no move");
  });

  it("keeps the order of this session's steps when a commit records the first of them", async t => {
    const app = appWith(["Notes/c.md"]), history = [commit(1, [add("Notes/a.md", 1), add(P, 2)])], git = fakeGit(history), moves = new PathMoves({ app, git, index: null });
    t.after(() => moves.dispose());
    await moves.start();
    moves.noteRename("Notes/a.md", "Notes/b.md");
    moves.noteRename("Notes/b.md", "Notes/c.md");
    moves.noteRename(P, OLD);
    moves.noteCreation(P);
    history.push(commit(2, [rename("Notes/a.md", "Notes/b.md", 1), rename(P, OLD, 2)], { at: Date.now() }));
    git.moveHead(1);
    await moves.refresh();
    app.files.add(OLD);
    assert.deepEqual([moves.resolve("Notes/a.md"), moves.resolve(P)], ["Notes/c.md", null]);
  });

  it("tells two pages apart that were made under it in one session", async t => {
    const app = appWith([]), moves = await read(t, [commit(1, [add("Notes/Idea.md", 1)]), commit(2, [rename("Notes/Idea.md", P, 1)])], { app });
    moves.noteRename(P, OLD);
    moves.noteCreation(P);
    moves.noteRename(P, NEW);
    moves.noteCreation(P);
    app.files.add(NEW);
    assert.deepEqual([moves.resolve("Notes/Idea.md"), moves.resolve(P)], [null, null], "neither the first page, which is gone, nor the last one leads to the second");
  });

  it("does not take the commit of a page that this session saw arrive for a new page", async t => {
    const app = appWith([NEW]), history = [commit(1, [add(P, 1)])], git = fakeGit(history), moves = new PathMoves({ app, git, index: null });
    t.after(() => moves.dispose());
    await moves.start();
    moves.noteRename(P, OLD);
    history.push(commit(2, [remove(P, 1), add(OLD, 7)]), commit(3, [rename(OLD, NEW, 7)]));
    git.moveHead(2);
    await moves.refresh();
    assert.equal(moves.resolve(P), NEW, "a page that was renamed and rewritten in one go");
  });

  it("still finds a page that was renamed and then moved with its folder", async t => {
    const app = appWith(["Work/Budget 2025.md"]), moves = await read(t, [commit(1, [add(P, 1)])], { app });
    moves.noteRename(P, OLD);
    moves.noteRename("Notes", "Work", true);
    assert.equal(moves.resolve(P), "Work/Budget 2025.md");
    app.files.add(P);
    moves.noteCreation(P);
    app.files.delete(P);
    assert.equal(moves.resolve(P), null, "a new page in a new folder of the old name");
  });
});

describe("pages under four names", () => {
  const NAMES = ["Notes/a.md", "Notes/b.md", "Work/a.md", "Work/c.md"];
  const page = (id, at) => ({ id, way: [at], text: id });

  function randomHistory(rng) {
    const history = [], here = new Map(), gone = new Map(), last = new Map(), pages = [];
    let cut = null;
    const enter = (p, name) => { here.set(name, p); last.set(name, p); };
    for (let n = 1; n <= 24; n += 1) {
      const changes = [], free = NAMES.filter(name => !here.has(name)), used = [...here.keys()], kind = rng.pick(["new", "new", "move", "move", "move", "swap", "delete", "cut", "paste", "putBack"]);
      if (kind === "new" && free.length) { const name = rng.pick(free), p = page(pages.length + 1, name); pages.push(p); enter(p, name); changes.push(add(name, p.text)); }
      else if (kind === "move" && used.length && free.length) { const from = rng.pick(used), to = rng.pick(free), p = here.get(from); here.delete(from); enter(p, to); p.way.push(to); changes.push(rename(from, to, p.text)); }
      else if (kind === "swap" && used.length > 1 && free.length) {
        const [first, second] = [used[0], used[1]], to = rng.pick(free), p = here.get(first), q = here.get(second);
        here.delete(first); enter(q, to); enter(p, second); p.way.push(second); q.way.push(to);
        changes.push(rename(first, second, p.text), rename(second, to, q.text));
      } else if (["delete", "cut"].includes(kind) && used.length) { const name = rng.pick(used), p = here.get(name); here.delete(name); gone.set(p.id, name); cut = kind === "cut" ? { p, name } : null; changes.push(remove(name, p.text)); }
      else if (kind === "paste" && cut && free.some(name => name !== cut.name)) { const to = rng.pick(free.filter(name => name !== cut.name)); enter(cut.p, to); cut.p.way.push(to); changes.push(add(to, cut.p.text)); cut = null; }
      else if (kind === "putBack" && cut && !here.has(cut.name)) { enter(cut.p, cut.name); changes.push(add(cut.name, cut.p.text)); cut = null; }
      history.push(commit(n, changes));
    }
    return { history, here, last };
  }

  it("are followed one by one through any history, read at once, in steps or across restarts", async () => {
    await forAll({
      name: "pages-under-four-names", trials: 150,
      gen: rng => ({ ...randomHistory(rng), stops: Array.from({ length: 24 }, () => rng.pick(["read on", "refresh", "restart"])) }),
      async check({ history, here, last, stops }) {
        const place = new Map([...here].map(([name, p]) => [p.id, name])), lastPlace = p => here.has(p?.way.at(-1)) ? p.way.at(-1) : null;
        const expected = NAMES.map(name => here.has(name) ? name : place.get(last.get(name)?.id) || lastPlace(last.get(name)));
        const ways = NAMES.map(name => here.has(name) ? here.get(name).way.slice(0, -1) : null), paths = [...here.keys()], events = [];
        const states = NAMES.map((name, i) => here.has(name) ? "live" : expected[i] ? "moved" : last.has(name) ? "deleted" : "unknown");
        for (const steps of [history.map(() => "read on"), stops]) {
          const git = fakeGit(history), index = memoryIndex();
          git.moveHead(0);
          let d = await started({ git, index, paths });
          const close = () => { d.lifecycle.dispose(); d.moves.uns = 1; d.moves.dispose(); };
          for (let at = 1; at < history.length; at += 1) {
            if (steps[at] === "read on" && at < history.length - 1) continue;
            git.moveHead(at);
            await d.moves.refresh();
            if (steps[at] === "restart") { d.moves.saveIndex(); close(); d = await started({ git, index, paths }); }
          }
          assert.deepEqual(NAMES.map(name => d.moves.resolve(name)), expected, "where the last page of each name is now");
          assert.deepEqual(NAMES.map(name => here.has(name) ? d.moves.history(name).map(m => m.from) : null), ways, "the names that each page had before");
          assert.deepEqual(NAMES.map(name => d.lifecycle.status(name).state), states, "what became of the last page of each name");
          events.push(d.lifecycle.evs.map(({ event, path, to, commit: by }) => [event, path, to, by]));
          close();
        }
        assert.deepEqual(events[1], events[0], "the lifecycle's facts do not depend on how the history was read");
      },
    });
  });
});

describe("what became of a page whose name was used again", () => {
  const P = "Notes/Budget.md", IDEA = "Notes/Idea.md", NEW = "Notes/Budget 2026.md";
  const told = async (t, history, paths, ask) => {
    const answers = [];
    for (const mode of ["read at once", "one commit at a time", "after a restart"]) {
      const git = fakeGit(history), index = memoryIndex(), last = history.length - 1;
      if (mode !== "read at once") git.moveHead(0);
      let d = await started({ git, index, paths });
      for (let at = 1; mode !== "read at once" && at <= last; at += 1) {
        git.moveHead(at);
        await d.moves.refresh();
        if (mode === "after a restart") { d.moves.uns = 1; d.moves.dispose(); d.lifecycle.dispose(); d = await started({ git, index, paths }); }
      }
      answers.push(ask(d.lifecycle));
      d.lifecycle.dispose(); d.moves.dispose();
    }
    assert.deepEqual(answers.slice(1), [answers[0], answers[0]], "every way of reading the history tells the same");
    return answers[0];
  };

  it("is its own deletion, not where the next page of that name went", async t => {
    const history = [commit(1, [add(IDEA, 1)]), commit(2, [rename(IDEA, P, 1)]), commit(3, [remove(P, 1)]), commit(4, [add(P, 2)]), commit(5, [rename(P, NEW, 2)])];
    const [idea, name, deleted] = await told(t, history, [NEW], lc => [...[IDEA, P].map(p => { const { state, path, commit: by } = lc.status(p); return [state, path, by]; }), lc.deletedPaths()]);
    assert.deepEqual([idea, name, deleted], [["deleted", P, sha(3)], ["moved", NEW, sha(5)], [IDEA]]);
  });

  it("is a move when the deletion was undone with the same text before the page moved on", async t => {
    const history = [commit(1, [add(IDEA, 1)]), commit(2, [rename(IDEA, P, 1)]), commit(3, [remove(P, 1)]), commit(4, [add(P, 1)]), commit(5, [rename(P, NEW, 1)])];
    assert.deepEqual(await told(t, history, [NEW], lc => [lc.status(IDEA).state, lc.status(IDEA).path]), ["moved", NEW]);
  });

  it("is not known yet while the page that came last is missing without a commit", async t => {
    const history = [commit(1, [add(P, 1), add(IDEA, 2)]), commit(2, [rename(P, NEW, 1)]), commit(3, [rename(IDEA, P, 2)])];
    assert.deepEqual(await told(t, history, [NEW], lc => [P, IDEA].map(p => lc.status(p).state)), ["unknown", "unknown"]);
  });
});

describe("a page that was cut and pasted in two commits", () => {
  const A = "Notes/a.md", B = "Work/a.md";
  const cut = () => [commit(1, [add(A, 1)]), commit(2, [remove(A, 1)]), commit(3, [add(B, 1)])];
  const watchAll = async (git, app, index = null) => {
    const moves = new PathMoves({ app, git, index }), lifecycle = new DocumentLifecycle({ app, moves, tracked: () => true });
    await moves.start();
    return { moves, lifecycle, close() { lifecycle.dispose(); moves.dispose(); } };
  };
  const told = ({ moves, lifecycle }) => ({
    resolve: moves.resolve(A), list: moves.list(), status: lifecycle.status(A), deleted: lifecycle.deletedPaths(), history: lifecycle.history(B), events: lifecycle.evs.map(({ seq: _seq, blob: _blob, ...e }) => e),
  });
  const atOnce = async history => { const d = await watchAll(fakeGit(history), appWith([B])), all = told(d); d.close(); return all; };

  it("is a moved page for the device that saw the two commits apart, as for the one that reads them together", async t => {
    const git = fakeGit(cut()), whole = await atOnce(cut());
    git.moveHead(1);
    const d = await watchAll(git, appWith([B]));
    t.after(() => d.close());
    assert.equal(d.lifecycle.status(A).state, "deleted", "in between, the page is gone");
    git.moveHead(2);
    await d.moves.refresh();
    assert.deepEqual(told(d), whole);
    assert.deepEqual([whole.resolve, whole.status.state, whole.deleted], [B, "moved", []]);
  });

  it("stays one move across a restart between the two commits", async t => {
    const git = fakeGit(cut()), index = memoryIndex(), whole = await atOnce(cut());
    git.moveHead(1);
    (await watchAll(git, appWith([]), index)).close();
    git.moveHead(2);
    const d = await watchAll(git, appWith([B]), index);
    t.after(() => d.close());
    assert.deepEqual(git.calls.changes, [[null, sha(2)], [sha(2), sha(3)]], "the second start reads the new commit only");
    assert.deepEqual(told(d), whole);
  });

  it("leaves a new page alone that took the old name in between", async t => {
    const history = [commit(1, [add(A, 1)]), commit(2, [remove(A, 1)]), commit(3, [add(A, 2)]), commit(4, [add(B, 1)])], whole = await atOnce(history);
    const git = fakeGit(history);
    git.moveHead(1);
    const d = await watchAll(git, appWith([B]));
    t.after(() => d.close());
    for (const at of [2, 3]) { git.moveHead(at); await d.moves.refresh(); }
    assert.deepEqual(told(d), whole);
    assert.deepEqual(d.lifecycle.history(A).map(e => e.event).filter(e => e === "deleted" || e === "restored"), []);
  });

  it("is a deleted page when more than an hour lies between, when somebody else pasted it, or when two pages had the text", async () => {
    const hour = 3600000, late = [commit(1, [add(A, 1)]), commit(2, [remove(A, 1)]), commit(3, [add(B, 1)], { at: T0 + 120000 + hour + 1 })];
    const other = [commit(1, [add(A, 1)]), commit(2, [remove(A, 1)]), commit(3, [add(B, 1)], { login: "bob" })];
    const twice = [commit(1, [add(A, 1)]), commit(2, [remove(A, 1)]), commit(3, [add(B, 1), add("Work/copy.md", 1)])];
    for (const history of [late, other, twice]) {
      const git = fakeGit(history), whole = await atOnce(history);
      git.moveHead(1);
      const d = await watchAll(git, appWith([B]));
      git.moveHead(2);
      await d.moves.refresh();
      assert.deepEqual([told(d), whole.status.state], [whole, "deleted"]);
      d.close();
    }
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
