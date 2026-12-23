import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, stat, unlink, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { gitEnvironment } from "../../orbit-testkit/quiet-git.cjs";
import { forAll } from "../../orbit-testkit/random.mjs";

const require = createRequire(import.meta.url);
const { PathMoves, MOVES_INDEX_SAVE_COMMITS } = require("../path-moves.js");
const { DocumentLifecycle } = require("../document-lifecycle.js");
const { GitHistory } = require("../../orbit-core/node/git-history.js");
const { changeBus } = require("../../orbit-core/runtime/change-bus.js");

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
    moves.watch({ ingest: ({ head }) => seen.push(head) });
    await moves.start();
    git.moveHead(3); await moves.refresh();
    git.moveHead(4); await moves.refresh();
    await moves.refresh();
    assert.equal(git.calls.available, 1);
    assert.equal(git.calls.changes.length, 3);
    assert.deepEqual(seen, [sha(3), sha(4), sha(5)]);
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
    assert.deepEqual(JSON.parse(index.saved).readers.lifecycle, [[blob(2), ""]]);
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
    assert.deepEqual(list.at(-1), { sha: null, login: null, email: "", at: list.at(-1).at, from: "Projects/a3.md", to: "Projects/a4.md" });
    assert.equal(moves.resolve("Notes/a.md"), "Projects/a4.md");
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

  it("follow the page that had the name first after the record, and no later page of that name", async () => {
    const moves = await indexed([commit(1, [rename(A, B, 1)]), commit(2, [add(A, 2)]), commit(3, [rename(A, C, 2)])]);
    assert.deepEqual([0, 2, 4].map(at => moves.trail(A, { since: minute(at) })), [[B], [C], [A]]);
    moves.dispose();
  });

  it("are only those where the page still is when the reader asks for these, and none once it was deleted, whoever has its names now", async () => {
    const steps = [commit(1, [add(A, 1)]), commit(2, [rename(A, B, 1)]), commit(3, [remove(B, 1)]), commit(4, [add(A, 2), add(B, 3)]), commit(5, [rename(A, C, 2)])], record = { since: minute(1), gone: "" };
    const at = async count => {
      const moves = await indexed(steps.slice(0, count)), places = [moves.trail(A, record), moves.trail(A, { ...record, here: true })];
      moves.dispose();
      return places;
    };
    assert.deepEqual([await at(1), await at(2), await at(3), await at(5)], [[[A], [A]], [[B], [B]], [[B], []], [[B], []]]);
    const back = await indexed([...steps.slice(0, 2), commit(3, [rename(B, A, 1)])]);
    assert.deepEqual(back.trail(A, { ...record, here: true }), [A]);
    assert.deepEqual(back.trail("Notes/Never seen.md", { ...record, here: true }), ["Notes/Never seen.md"], "a page that Git does not know yet");
    back.dispose();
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
    moves.noteRename("Notes", "Archive");
    moves.noteRename(C, "Archive/Plan 2028.md");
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

  it("end where the page was deleted, whatever its owner's next page of that name did", async () => {
    const moves = await indexed([commit(1, [add(A, 1)]), commit(3, [remove(A, 1)]), commit(4, [add(A, 2)]), commit(5, [rename(A, B, 2)])]);
    assert.deepEqual([{ since: minute(2) }, { since: minute(2), gone: "" }, { since: minute(4), gone: sha(3) }].map(record => moves.trail(A, record)), [[A], [A], [B]]);
    moves.dispose();
  });

  it("take a deletion and an identical new page from before the record for no rename of its page", async () => {
    const history = [commit(1, [remove(A, 1), add(B, 1)])], moves = await indexed(history);
    assert.equal(moves.list()[0].inferred, true);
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

  it("are, for a question about the commits alone, where Git has the page, whatever this session renamed since", async () => {
    const moves = await indexed([commit(1, [add(A, 1), add(B, 2)]), commit(2, [rename(B, C, 2)])]), inGit = path => moves.trail(path, { since: minute(1), gone: "", inGit: true }), AWAY = "Notes/away.md";
    moves.noteRename(A, AWAY);
    moves.noteRename(C, A);
    assert.deepEqual([A, B, C].map(inGit), [[A], [C], [C]]);
    assert.deepEqual(moves.trail(A, { since: minute(9), gone: "", inGit: true }), [A], "also for a record that is younger than the rename");
    assert.equal(moves.trail(A, { since: minute(1), gone: "" })[0], AWAY);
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

  it("are told from the last page that left the name, also when an earlier page has come back to it since", async () => {
    const moves = await indexed([commit(1, [add(A, 1)]), commit(2, [remove(A, 1)]), commit(3, [add(A, 2)]), commit(4, [rename(A, B, 2)]), commit(5, [add(A, 1)])]), { gone } = moves.leftFrom(A);
    assert.equal(gone, sha(4), "the rename of the other page, not the deletion before it");
    assert.deepEqual(moves.trail(A, { since: minute(6), gone }), [A]);
    moves.dispose();
  });

  it("tell a page that a commit brought from one that was only just put there", async () => {
    const git = fakeGit([commit(1, [add(A, 1)]), commit(2, [remove(A, 1)]), commit(3, [add(A, 2)])]), moves = new PathMoves({ app: appWith(), git, index: null });
    git.moveHead(0);
    assert.equal(moves.isCommitted(A), false, "nothing is known before the index has been read");
    await moves.start();
    assert.deepEqual([moves.isCommitted(A), moves.isCommitted(B)], [true, false]);
    git.moveHead(1);
    await moves.refresh();
    assert.equal(moves.isCommitted(A), false);
    moves.noteCreation(A);
    assert.equal(moves.isCommitted(A), false);
    git.moveHead(2);
    await moves.refresh();
    assert.equal(moves.isCommitted(A), true);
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

describe("what a member writes about a page while Git does not know yet how the page got its name", () => {
  const REPORT = "Notes/report.md", LAST = "Notes/report W50.md", OLDER = "Notes/report W49.md", NEXT = "Notes/report W51.md", DRAFT = "Notes/draft.md", SECOND = 1000, HOUR = 3600 * SECOND, DAY = 24 * HOUR;
  const PAGES = [add(REPORT, 1), add(DRAFT, 2)], aside = [REPORT, LAST], taken = [DRAFT, REPORT], movedAside = rename(REPORT, LAST, 1), drafted = rename(DRAFT, REPORT, 2), nextPage = add(REPORT, 3);

  async function desk(t, first = [PAGES], unlisted = []) {
    t.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 11, 14, 9) });
    const app = appWith(unlisted), history = [], git = fakeGit(history), indexes = [], index = memoryIndex();
    const commitAll = (steps, login = "alice") => {
      for (const changes of steps) history.push(commit(history.length + 1, changes, { login, at: Date.now() - Date.now() % SECOND }));
      for (const { status, oldPath, path } of steps.flat()) { app.files.delete(oldPath); if (status !== "D") app.files.add(path); }
      git.moveHead(history.length - 1);
    };
    const open = async saved => { const moves = new PathMoves({ app, git, index: saved, actor: () => "alice" }); indexes.push(moves); await moves.start(); return moves; };
    t.after(() => indexes.forEach(moves => moves.dispose()));
    commitAll(first);
    const running = await open(index);
    return {
      running,
      take(...steps) {
        for (const step of steps) {
          t.mock.timers.tick(SECOND);
          if (Array.isArray(step)) { app.files.delete(step[0]); app.files.add(step[1]); running.noteRename(...step); }
          else if (step.startsWith("-")) app.files.delete(step.slice(1));
          else { app.files.add(step); running.noteCreation(step); }
        }
      },
      write() { t.mock.timers.tick(SECOND); return { since: Date.now(), ...running.leftFrom(REPORT) }; },
      async commit(steps, { after = 2 * SECOND, by } = {}) { t.mock.timers.tick(after); commitAll(steps, by); await running.refresh(); running.saveIndex(); },
      async places(record) { return Promise.all([running, open(index), open(null)].map(async device => { const moves = await device; return [moves.trail(REPORT, record)[0], moves.trail(REPORT, { ...record, here: true }), moves.resolve(REPORT, record)]; })); },
    };
  }
  const everywhere = place => Array(3).fill([place, [place], place]);

  for (const [what, { first, unlisted, steps, more = [], commits }] of Object.entries({
    "a draft that took the name of a page renamed a moment ago": { steps: [aside, taken], commits: [[movedAside], [drafted]] },
    "a page written at the name of one renamed a moment ago": { steps: [aside, REPORT], commits: [[movedAside], [nextPage]] },
    "a page written at a name that is used anew every week": { first: [[add(REPORT, 4)], [rename(REPORT, OLDER, 4)], PAGES], steps: [aside, REPORT], commits: [[movedAside], [nextPage]] },
    "a page written when the names of the last two moved on by one": { first: [[...PAGES, add(LAST, 4)]], steps: [[LAST, OLDER], aside, REPORT], commits: [[rename(LAST, OLDER, 4)], [movedAside], [nextPage]] },
    "a draft that took the name of a page deleted a moment ago": { steps: ["-" + REPORT, taken], commits: [[remove(REPORT, 1)], [drafted]] },
    "a draft that took the name of a page which was renamed and then deleted": { steps: [aside, taken, "-" + LAST], commits: [[remove(REPORT, 1)], [drafted]] },
    "a draft whose name had two pages before within these seconds": { steps: [aside, REPORT, [REPORT, NEXT], taken], commits: [[movedAside], [drafted, add(NEXT, 3)]] },
    "a draft, when the page before it gets yet another name before the commit": { steps: [aside, taken], more: [[LAST, NEXT], [NEXT, OLDER]], commits: [[rename(REPORT, OLDER, 1)], [drafted]] },
    "a page, when the page before it takes a name that had to be left first": { first: [[...PAGES, add(OLDER, 4)]], steps: [aside, REPORT], more: [[OLDER, NEXT], [LAST, OLDER]], commits: [[rename(OLDER, NEXT, 4)], [rename(REPORT, OLDER, 1)], [nextPage]] },
    "a draft that took the name of a page which came with a merge, so that no commit shows its making": { first: [[add(DRAFT, 2)]], unlisted: [REPORT], steps: [aside, taken], commits: [[movedAside], [drafted]] },
    "a draft, when a commit that was under way ends first": { steps: [aside, taken], commits: [[add("Notes/other.md", 5)], [movedAside], [drafted]] },
  })) for (const [pause, after] of [["seconds", 2 * SECOND], ["an hour", HOUR], ["three days", 3 * DAY]]) it(`belongs to ${what}, when the commit comes after ${pause}`, async t => {
    const d = await desk(t, first, unlisted);
    d.take(...steps);
    const record = d.write();
    assert.deepEqual(d.running.trail(REPORT, record), [REPORT], "before the commit");
    d.take(...more);
    await d.commit(commits, { after });
    assert.deepEqual(await d.places(record), everywhere(REPORT), "on the running device, after a restart and on another device");
    await d.commit([[rename(REPORT, "Archive/report.md", 9)], [add(REPORT, 8)]], { after: 7 * DAY, by: "bob" });
    assert.deepEqual(await d.places(record), everywhere("Archive/report.md"), "and it goes with its page when that one is renamed a week later");
  });

  for (const [what, name] of [["another name", NEXT], ["the very name", LAST]]) {
    it(`goes with the page when its rename was taken back before the commit and it gets ${what} weeks later`, async t => {
      const d = await desk(t);
      d.take(aside, taken, [REPORT, DRAFT], [LAST, REPORT]);
      const record = d.write();
      await d.commit([[]]);
      await d.commit([[rename(REPORT, name, 1)], [nextPage]], { after: 21 * DAY });
      assert.deepEqual([record.ahead, await d.places(record)], [undefined, everywhere(name)]);
    });

    it(`goes with the new page when the page before it was thrown away before the commit and the new one gets ${what} weeks later`, async t => {
      const d = await desk(t);
      d.take(aside, REPORT);
      const record = d.write();
      d.take("-" + LAST);
      await d.commit([[]]);
      assert.deepEqual(await d.places(record), everywhere(REPORT), "Git shows the new page as a change of the one before it");
      await d.commit([[rename(REPORT, name, 3)], [add(REPORT, 7)]], { after: 21 * DAY });
      assert.deepEqual((await d.places(record)).slice(1), everywhere(name).slice(1));
    });
  }

  it("names the last commit that the device had read, the place of the page that had left, and its writer", async t => {
    const d = await desk(t);
    d.take(aside);
    assert.deepEqual(d.running.leftFrom(REPORT), { gone: "", reused: true }, "nobody has taken the name");
    d.take(taken);
    assert.deepEqual(d.running.leftFrom(REPORT), { gone: "", reused: true, ahead: { head: sha(1), to: LAST, by: "alice" } });
    d.take([LAST, NEXT]);
    assert.equal(d.running.leftFrom(REPORT).ahead.to, NEXT);
    await d.commit([[rename(REPORT, NEXT, 1)], [drafted]]);
    assert.deepEqual(d.running.leftFrom(REPORT), { gone: sha(2), reused: true }, "Git knows it now");
  });

  it("goes with the page that left when its record, written by an earlier build, does not say that the page had left", async t => {
    const d = await desk(t);
    d.take(aside, taken);
    const { ahead: _ahead, ...record } = d.write();
    await d.commit([[movedAside], [drafted]]);
    assert.deepEqual(await d.places(record), everywhere(LAST));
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

  inOneAndInSteps("leads to a page that was written anew where the old one was deleted, but the earlier names of the old one do not",
    () => [commit(1, [add("Notes/Idea.md", 1)]), commit(2, [rename("Notes/Idea.md", P, 1)]), commit(3, [remove(P, 1)]), commit(4, [add(P, 2)])],
    moves => assert.deepEqual([moves.resolve("Notes/Idea.md"), moves.resolve(P)], [null, P]), { paths: [P] });

  inOneAndInSteps("follows a page that was moved away, moved back and moved on",
    () => [commit(1, [add(P, 1)]), commit(2, [rename(P, "Notes/Plan.md", 1)]), commit(3, [rename("Notes/Plan.md", "Work/Plan.md", 1)]), commit(4, [rename("Work/Plan.md", "Notes/Plan.md", 1)]), commit(5, [rename("Notes/Plan.md", NEW, 1)])],
    moves => assert.deepEqual([[P, "Notes/Plan.md", "Work/Plan.md"].map(p => moves.resolve(p)), moves.history(NEW).map(m => m.from)], [[NEW, NEW, NEW], [P, "Notes/Plan.md", "Work/Plan.md", "Notes/Plan.md"]]));

  inOneAndInSteps("goes on with a page that is put back with its text at its own place, by whomever and however late, and not with a copy or with the page that had the name in between",
    () => [commit(1, [add(P, 1)]), commit(2, [remove(P, 1)]), commit(3, [add(P, 2)]), commit(4, [rename(P, OLD, 2)]), commit(5, [add(P, 1), add("Work/Copy.md", 1)], { login: "bob", at: T0 + 30 * 86400000 })],
    moves => assert.deepEqual([moves.resolve(P, at(1)), moves.resolve(P, at(3)), moves.history("Work/Copy.md"), moves.trail(P, at(1)), moves.trail(P, at(3))], [P, OLD, [], [P], [OLD]]), { paths: [P, OLD, "Work/Copy.md"] });

  inOneAndInSteps("goes on with each of two pages with the same text that were deleted together, when both are put back",
    () => [commit(1, [add(P, 1), add(OLD, 1)]), commit(2, [remove(P, 1), remove(OLD, 1)]), commit(3, [add(P, 2)]), commit(4, [rename(P, "Notes/Other.md", 2)]), commit(5, [add(P, 1), add(OLD, 1)]), commit(6, [rename(P, NEW, 1)])],
    moves => assert.deepEqual([moves.resolve(P, at(1)), moves.trail(P, at(1)), moves.resolve(OLD, at(1)), moves.resolve(P, at(3))], [NEW, [NEW], OLD, "Notes/Other.md"]), { paths: [NEW, OLD, "Notes/Other.md"] });

  for (const [then, more, place] of [["", [], P], [" and renamed", [commit(6, [rename(P, NEW, 2)])], NEW]]) inOneAndInSteps("goes on with the page that is written anew there" + then + ", also when the old page had been put back once before it was deleted for good",
    () => [commit(1, [add(P, 1)]), commit(2, [remove(P, 1)]), commit(3, [add(P, 1)]), commit(4, [remove(P, 1)]), commit(5, [add(P, 2)]), ...more],
    moves => assert.deepEqual([moves.resolve(P, at(1)), moves.resolve(P, at(3))], [place, place]), { paths: [place] });

  inOneAndInSteps("tells where its page stood at a later step, and nothing for a page that was gone by then or had not come yet",
    () => [commit(1, [add(P, 1)]), commit(2, [rename(P, OLD, 1)]), commit(3, [add(P, 2)]), commit(4, [rename(OLD, NEW, 1)]), commit(5, [remove(NEW, 1)])],
    moves => {
      const placesOf = record => [1, 2, 3, 4, 5].map(minute => moves.resolve(P, { ...record, at: at(minute + 0.5) }));
      assert.deepEqual([placesOf(at(1)), placesOf(at(3.5))], [[P, OLD, OLD, NEW, null], [null, null, P, P, P]]);
    }, { paths: [P] });

  it("is followed when a reference tells its time, to the page that had it then", async t => {
    const pages = [commit(1, [add(P, 1)]), commit(2, [rename(P, OLD, 1)]), commit(3, [add(P, 2)])];
    const gone = await read(t, [...pages, commit(4, [remove(P, 2)])]), moved = await read(t, [...pages, commit(4, [rename(P, NEW, 2)])]);
    assert.deepEqual([gone.resolve(P, at(1)), gone.resolve(P, at(3)), moved.resolve(P, at(1)), moved.resolve(P, at(3))], [OLD, null, OLD, NEW]);
  });

  const at = minute => ({ since: T0 + minute * 60000 });

  it("leads a dated reference to its own page although another page has the name now", async t => {
    const moves = await read(t, [commit(1, [add(P, 1)]), commit(2, [rename(P, OLD, 1)]), commit(3, [add(P, 2)])], { paths: [OLD, P] });
    assert.deepEqual([at(1), { ...at(4), gone: "" }, at(4), { ...at(1), gone: sha(2) }, {}].map(record => moves.resolve(P, record)), [OLD, OLD, P, P, P]);
    assert.deepEqual([at(1), at(4), {}].map(record => moves.whereabouts(P, record).state), ["moved", "here", "here"]);
  });

  it("leads a dated reference to the page that was written anew where its page was deleted, and on to where that one went", async t => {
    const anew = [commit(1, [add(P, 1)]), commit(2, [remove(P, 1)]), commit(3, [add(P, 2)])], next = [...anew, commit(4, [rename(P, NEW, 2)]), commit(5, [add(P, 3)])];
    const [here, gone, on] = [await read(t, anew, { paths: [P] }), await read(t, [...anew, commit(4, [remove(P, 2)])]), await read(t, next, { paths: [NEW, P] })];
    assert.deepEqual([here, gone, on].map(moves => [moves.resolve(P, at(1)), moves.whereabouts(P, at(1)).state]), [[P, "here"], [null, "gone"], [NEW, "moved"]]);
  });

  it("leads a dated reference to nothing when its page was renamed and then deleted, whatever has the first name now", async t => {
    const moves = await read(t, [commit(1, [add(P, 1)]), commit(2, [rename(P, OLD, 1)]), commit(3, [add(P, 2)]), commit(4, [remove(OLD, 1)])], { paths: [P] });
    assert.deepEqual([moves.resolve(P, at(1)), moves.whereabouts(P, at(1)).state], [null, "gone"]);
  });

  it("leads a reference that was written after the page had left, on a device that did not know it yet, to where the page went", async t => {
    const moves = await read(t, [commit(1, [add(P, 1)]), commit(2, [rename(P, OLD, 1)])]);
    assert.equal(moves.resolve(P, { since: T0 + 5 * 60000 }), OLD);
  });

  it("leads a reference to the next page of the name while Git has not seen that page yet", async t => {
    const never = await read(t, [commit(1, [add(OLD, 1)])], { paths: [P, OLD] }), left = await read(t, [commit(1, [add(P, 1)]), commit(2, [rename(P, OLD, 1)])], { paths: [P, OLD] });
    assert.equal(never.whereabouts(P, at(0)).state, "here");
    assert.deepEqual([at(3), { ...at(3), gone: sha(2) }, at(1)].map(record => left.whereabouts(P, record)).map(({ state, at: place }) => [state, place]), [["here", P], ["here", P], ["moved", OLD]]);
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

  const IDEA = "Notes/Idea.md";
  for (const [how, { commits, login = "alice" }] of Object.entries({
    "this member renames to it in a later commit": { commits: [[rename(IDEA, NEW, 1)], [rename(OLD, P, 2)]] },
    "this member renames to it before that commit": { commits: [[rename(OLD, P, 2), rename(IDEA, NEW, 1)]] },
    "a colleague renames to it": { commits: [[rename(IDEA, NEW, 1)], [rename(OLD, P, 2)]], login: "bob" },
  })) it(`belongs to the page that ${how}, not to one that only passed through it in this session`, async t => {
    const app = appWith([NEW, P]), history = [commit(1, [add(IDEA, 1), add(OLD, 2)])], git = fakeGit(history), moves = new PathMoves({ app, git, index: null });
    t.after(() => moves.dispose());
    await moves.start();
    moves.noteRename(IDEA, P);
    moves.noteRename(P, NEW);
    for (const changes of commits) {
      const isLast = changes === commits.at(-1);
      if (isLast && login === "alice") moves.noteRename(OLD, P);
      history.push(commit(history.length + 1, changes, { login: isLast ? login : "alice", at: Date.now() }));
      git.moveHead(history.length - 1);
      await moves.refresh();
    }
    const told = index => [[IDEA, OLD, P].map(name => index.resolve(name)), index.trail(OLD, { since: 0 }), index.trail(P, { since: Date.now() + 60000 }), index.history(P).map(({ from, to }) => [from, to])];
    assert.deepEqual(told(moves), [[NEW, P, P], [P], [P], [[OLD, P]]]);
    assert.deepEqual(told(moves), told(await read(t, history, { app })), "a device that starts now reads the same");
  });

  const TYPO = "Notes/Bugdet.md", PLAN = "Notes/Plan.md", back = [[P, TYPO], [TYPO, P]], byBob = changes => ({ changes, login: "bob" }), byAlice = changes => ({ changes, login: "alice" }), byUnknown = changes => ({ changes, login: null });
  for (const [what, { steps, paths }] of Object.entries({
    "a page that was renamed and named back before a commit, when a colleague renames it": { steps: [...back, byBob([rename(P, NEW, 1)])], paths: [NEW, IDEA] },
    "the same page when the colleague gives it the name that it had in between": { steps: [...back, byBob([rename(P, TYPO, 1)])], paths: [TYPO, IDEA] },
    "the same page when another page gets its name in that commit": { steps: [...back, byBob([rename(IDEA, P, 2), rename(P, NEW, 1)])], paths: [NEW, P] },
    "the same page when its name goes to another page later": { steps: [...back, byBob([rename(P, NEW, 1)]), byBob([rename(IDEA, P, 2)])], paths: [NEW, P] },
    "the same page when a colleague deletes it and somebody puts it back": { steps: [...back, byBob([remove(P, 1)]), byBob([add(P, 1)]), byBob([rename(P, NEW, 1)])], paths: [NEW, IDEA] },
    "the same page when a colleague deletes it": { steps: [...back, byBob([remove(P, 1)])], paths: [IDEA] },
    "the same page when the member names it back once more after the colleague's commit": { steps: [...back, byBob([rename(P, NEW, 1)]), [NEW, P], byAlice([rename(NEW, P, 1)])], paths: [P, IDEA] },
    "the same page when the member gives it the name in between after all and a colleague renames it then": { steps: [...back, [P, TYPO], byAlice([rename(P, TYPO, 1)]), byBob([rename(TYPO, NEW, 1)])], paths: [NEW, IDEA] },
    "the same page when the member's other computer renames it": { steps: [...back, byAlice([rename(P, NEW, 1)])], paths: [NEW, IDEA] },
    "the same page when the member's other computer gives it the name that it had in between": { steps: [...back, byAlice([rename(P, TYPO, 1)])], paths: [TYPO, IDEA] },
    "the same page when somebody without a GitHub address gives it that name": { steps: [...back, byUnknown([rename(P, TYPO, 1)])], paths: [TYPO, IDEA] },
    "a page that had two names in between when the member's other computer gives it the first of them": { steps: [[P, TYPO], [TYPO, PLAN], [PLAN, P], byAlice([rename(P, TYPO, 1)])], paths: [TYPO, IDEA] },
    "a page that gets the first of several names that another one had before one commit": { steps: [[IDEA, PLAN], [PLAN, TYPO], [TYPO, OLD], byAlice([rename(IDEA, OLD, 2)]), byBob([rename(P, PLAN, 1)])], paths: [OLD, PLAN] },
    "a page that was named back after the commit of its new name and before that commit was read": { steps: [[P, OLD], [OLD, P], byAlice([rename(P, OLD, 1)]), byAlice([rename(OLD, P, 1)])], paths: [P, IDEA] },
  })) it(`leads a running device to the same place as one that starts now: ${what}`, async t => {
    const app = appWith(paths), history = [commit(1, [add(P, 1), add(IDEA, 2)])], git = fakeGit(history), index = new PathMoves({ app, git, index: null, actor: () => "alice" }), start = Date.now();
    t.after(() => index.dispose());
    await index.start();
    for (const [turn, step] of steps.entries()) {
      if (Array.isArray(step)) { index.noteRename(...step); continue; }
      history.push(commit(history.length + 1, step.changes, { login: step.login, at: start + (turn + 1) * 60000 }));
      git.moveHead(history.length - 1);
      await index.refresh();
    }
    const told = moves => [[P, IDEA].map(name => [moves.resolve(name), moves.resolve(name, at(1)), moves.trail(name, { ...at(1), here: true })]), paths.map(name => moves.history(name).map(({ from, to }) => [from, to]))];
    assert.deepEqual(told(index), told(await read(t, history, { app })));
  });

  it("still leads to a page that was named back after the commit of its new name, while the next commit is not there yet", async t => {
    const app = appWith([P]), history = [commit(1, [add(P, 1)])], git = fakeGit(history), moves = new PathMoves({ app, git, index: null, actor: () => "alice" });
    t.after(() => moves.dispose());
    await moves.start();
    moves.noteRename(P, OLD);
    history.push(commit(2, [rename(P, OLD, 1)], { at: Date.now() }));
    moves.noteRename(OLD, P);
    git.moveHead(1);
    await moves.refresh();
    assert.deepEqual([moves.resolve(P, at(1)), moves.resolve(OLD), moves.trail(P, { ...at(1), here: true })], [P, P, [P]]);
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
    moves.noteRename("Notes", "Work");
    moves.noteRename(OLD, "Work/Budget 2025.md");
    assert.equal(moves.resolve(P), "Work/Budget 2025.md");
    app.files.add(P);
    moves.noteCreation(P);
    app.files.delete(P);
    assert.equal(moves.resolve(P), null, "a new page in a new folder of the old name");
  });

  it("is not moved with its folder when it had been deleted before, whatever is written in the new folder later", async t => {
    const other = "Notes/Plan.md", app = appWith(["Work/Plan.md"]), history = [commit(1, [add(P, 1), add(other, 2)]), commit(2, [remove(P, 1)])], git = fakeGit(history), moves = new PathMoves({ app, git, index: null });
    t.after(() => moves.dispose());
    await moves.start();
    moves.noteRename("Notes", "Work");
    moves.noteRename(other, "Work/Plan.md");
    app.files.add("Work/Budget.md");
    moves.noteCreation("Work/Budget.md");
    assert.deepEqual([moves.resolve(P), moves.resolve(other)], [null, "Work/Plan.md"]);
    history.push(commit(3, [rename(other, "Work/Plan.md", 2)]), commit(4, [add("Work/Budget.md", 3)]));
    git.moveHead(3);
    await moves.refresh();
    assert.deepEqual([moves.resolve(P), moves.resolve(other)], [null, "Work/Plan.md"]);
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
        const place = new Map([...here].map(([name, p]) => [p.id, name])), expected = NAMES.map(name => here.has(name) ? name : place.get(last.get(name)?.id) || null);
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
          events.push(NAMES.map(name => d.lifecycle.passages(name).map(({ event, path, to, commit: by }) => [event, path, to, by])));
          close();
        }
        assert.deepEqual(events[1], events[0], "the lifecycle's facts do not depend on how the history was read");
      },
    });
  });
});

function branchedGit(history, { head = history.at(-1).sha, newestSideFirst = false, trees = {} } = {}) {
  const known = new Map(history.map(c => [c.sha, c]));
  const reach = from => {
    const found = new Set(), next = from ? [from] : [];
    while (next.length) { const at = next.pop(); if (!found.has(at)) { found.add(at); next.push(...known.get(at).parents); } }
    return found;
  };
  const between = (base, to) => {
    const old = reach(base), done = new Set(), order = [];
    const visit = at => { if (old.has(at) || done.has(at)) return; done.add(at); const { parents } = known.get(at); for (const parent of newestSideFirst ? [...parents].reverse() : parents) visit(parent); order.push(known.get(at)); };
    visit(to);
    return order;
  };
  const git = {
    reads: 0, reach, moveHead(to) { head = to; },
    available: async () => true, head: async () => head, isAncestor: async (a, b) => reach(b).has(a), upstream: async () => null, dispose() {},
    blobs: async (list, { check = false } = {}) => new Map(list.map(item => [item, !check ? { text: "" } : trees[Number(item.slice(0, 40))]?.includes(item.slice(41)) ? { present: true } : { missing: true }])),
    changes: async (base, to) => { git.reads += 1; return between(base, to).filter(c => c.parents.length < 2 && c.changes.length); },
    graph: async (base, to) => new Map(between(base, to).reverse().map(c => [c.sha, c.parents])),
  };
  return git;
}
const on = (parents, item) => ({ ...item, parents: parents.map(sha) });

describe("a history that several members wrote at once", () => {
  const P = "Notes/Budget.md", OLD = "Notes/Budget 2025.md", NEW = "Notes/Budget 2026.md";
  const opened = async (t, git, paths, index = null) => { const d = await started({ git, index, paths }); t.after(() => { d.lifecycle.dispose(); d.moves.dispose(); }); return d; };
  const bobs = [on([1], commit(2, [add(P, 1)], { login: "bob" })), on([2], commit(3, [rename(P, OLD, 1)], { login: "bob" }))];
  const alices = [on([1], commit(4, [add(P, 2)])), on([4], commit(5, [remove(P, 2)]))];
  const base = on([], commit(1, [add("Readme.md", 9)]));

  for (const [who, parents] of [["Bob merges Alice", [3, 5]], ["Alice merges Bob", [5, 3]]]) it(`never takes one page for the other that had its name on another device (${who})`, async t => {
    const history = [base, ...bobs, ...alices, on(parents, commit(6, []))], answers = [];
    for (const before of [3, 5, null]) for (const newestSideFirst of [false, true]) {
      const git = branchedGit(history, { head: before ? sha(before) : sha(6), newestSideFirst }), { moves, lifecycle } = await opened(t, git, [OLD]);
      if (before) assert.deepEqual([moves.resolve(P), lifecycle.status(P).state], before === 3 ? [OLD, "moved"] : [null, "deleted"]);
      git.moveHead(sha(6));
      await moves.refresh();
      answers.push([moves.resolve(P), moves.resolve(P, { sure: true }), lifecycle.status(P).state, moves.history(OLD).map(m => m.from), moves.list().length]);
    }
    for (const answer of answers) assert.deepEqual(answer, [null, null, "unknown", [P], 1]);
  });

  it("leads a record to the page that its writer had there, and not to the page that another member wrote there at the same time and renamed", async t => {
    const [with_, after] = [7, 8].map(n => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`), brings = id => add(`Collaboration/log/events/2026-11/${id}.json`, 50);
    const history = [base, ...bobs, on([1], commit(5, [brings(after)])), on([5], commit(6, [])), on([6], commit(7, [add(P, 2), brings(with_)])), on([3, 7], commit(8, []))];
    for (const newestSideFirst of [false, true]) {
      const { moves } = await opened(t, branchedGit(history, { head: sha(8), newestSideFirst }), [P, OLD]);
      assert.deepEqual([with_, after].map(event => moves.resolve(P, { since: T0, event })), [P, P], "in one commit with its page, and before its page was committed");
    }
  });

  it("links a page that two members put back at the same time in the same way, whichever side is read first", async t => {
    const history = [on([], commit(1, [add(P, 1)])), on([1], commit(2, [remove(P, 1)])), on([2], commit(3, [add(P, 1)])), on([2], commit(4, [add(P, 1)], { login: "bob" })), on([4], commit(5, [remove(P, 1)], { login: "bob" })), on([5], commit(6, [add(P, 1)], { login: "bob" })), on([3, 6], commit(7, []))], links = [];
    for (const newestSideFirst of [false, true]) {
      const { moves } = await opened(t, branchedGit(history, { head: sha(7), newestSideFirst }), [P]);
      links.push(moves.pages.all.flatMap(({ came, left }) => left.map(({ by, to }) => [came, by, to.came].map(step => Number(step.sha)).join(" "))).sort());
    }
    assert.deepEqual(links, [["1 2 3", "1 2 4", "4 5 6"], ["1 2 3", "1 2 4", "4 5 6"]]);
  });

  it("leads a record to the page that its writer knew by that name, told by the commit that brought the record and not by a clock", async t => {
    const [offline, late, together] = [7, 8, 9].map(n => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`), minute = n => T0 + n * 60000, brings = id => add(`Collaboration/log/events/2026-11/${id}.json`, 50);
    const history = [
      on([], commit(1, [add(P, 1)])), on([1], commit(2, [rename(P, OLD, 1), brings(together)], { login: "bob" })), on([2], commit(3, [add(P, 2)], { login: "bob" })),
      on([1], commit(4, [brings(offline)])), on([3, 4], commit(5, [])), on([5], commit(6, [brings(late)])),
    ], index = memoryIndex();
    for (const start of ["first", "next"]) {
      const git = branchedGit(history, { head: sha(6) }), { moves } = await opened(t, git, [P, OLD], index), place = (event, at) => moves.resolve(P, { since: minute(at), event });
      assert.deepEqual([place(offline, 30), place(late, 0), place(together, 30)], [OLD, P, OLD], start);
      assert.deepEqual([place("", 30), place("", 0), place("another record", 30)], [P, OLD, P], "by the time while Git has not seen the record");
      assert.equal(git.reads, start === "first" ? 1 : 0, "the next start has it from the saved index");
    }
  });

  it("leads a path that was read in a commit to the page that had the name in that commit, whatever the clocks of the members say", async t => {
    const offline = { login: "bob", at: T0 - 36e5 };
    const history = [
      on([], commit(1, [add(P, 1)])), on([1], commit(2, [])), on([1], commit(3, [rename(P, OLD, 1)], offline)), on([3], commit(4, [add(P, 2)], offline)), on([2, 4], commit(5, [])),
      on([5], commit(6, [])), on([6], commit(7, [rename(P, NEW, 2)])),
    ], index = memoryIndex();
    for (const start of ["first", "next"]) {
      const git = branchedGit(history, { head: sha(6) }), { app, moves, lifecycle } = await opened(t, git, [P, OLD], index), read = (n, since = T0 + 12e4) => ({ since, commit: n && sha(n) });
      assert.deepEqual([1, 2, 3, 4, 5].map(n => moves.resolve(P, read(n))), [OLD, OLD, P, P, P], start);
      assert.deepEqual([moves.resolve(P, read(0)), moves.resolve(P, read(99, T0 - 72e5))], [P, OLD], "by the time where Git has no such commit");
      assert.deepEqual([moves.trail(P, read(2)), moves.trail(P, read(5))], [[OLD], [P]]);
      app.files.delete(OLD);
      assert.deepEqual([moves.resolve(P, read(2)), lifecycle.status(P, read(4)).state], [null, "live"]);
    }
    const { moves } = await opened(t, branchedGit(history), [OLD, NEW]);
    assert.deepEqual([2, 5].map(n => moves.resolve(P, { since: 0, commit: sha(n) })), [OLD, NEW]);
  });

  it("tells which names a page has had and in which commit it took one from a page that had moved away, in the same way on every device and after a restart", async t => {
    const history = [
      on([], commit(1, [add(P, 1)])), on([1], commit(2, [rename(P, OLD, 1)])), on([2], commit(3, [add(P, 2)])), on([2], commit(4, [add(P, 3)], { login: "bob" })), on([3, 4], commit(5, [])),
      on([5], commit(6, [remove(P, 2)])), on([6], commit(7, [add(P, 4)])), on([7], commit(8, [rename(P, NEW, 4)])), on([8], commit(9, [rename(OLD, P, 1)])),
    ];
    const names = (moves, path, n) => moves.names(path, n && { since: 0, commit: sha(n) }).map(({ path: name, took }) => [name, took && Number(took.sha)]);
    for (const newestSideFirst of [false, true]) {
      const index = memoryIndex();
      for (const start of ["first", "next"]) {
        const { moves } = await opened(t, branchedGit(history, { head: sha(9), newestSideFirst }), [P, NEW], index);
        assert.deepEqual([1, 3, 4, 5].map(n => names(moves, P, n)), [[[P, null]], [[P, 3]], [[P, 4]], [[P, 3]]], start);
        assert.deepEqual(names(moves, P, 7), [[P, 3]], "a page that was deleted and written anew goes on");
        assert.deepEqual(names(moves, NEW), [[NEW, null], [P, 3]], "under its next name it still knows the one that it took");
        assert.deepEqual(names(moves, P), [[P, null], [OLD, null], [P, null]], "a page that comes back to its own name takes it from nobody");
        assert.deepEqual(moves.names("Never seen.md"), [{ path: "Never seen.md", took: null }]);
        const passed = (path, n) => moves.names(path, n && { since: 0, commit: sha(n) }).map(({ path: name, next }) => [name, next && Number(next.sha)]);
        assert.deepEqual([passed(NEW), passed(P), passed(P, 1), passed(P, 3), passed(P, 4)], [[[NEW, null], [P, 9]], [[P, null], [OLD, null], [P, 3]], [[P, 3]], [[P, 9]], [[P, 7]]], "in which commit another page took the name after it");
      }
    }
  });

  it("tells what happened after a record from the order of the commits, and from the times only while Git has not seen the record", async t => {
    const id = "00000000-0000-4000-8000-000000000007", minute = n => T0 + n * 60000, step = n => ({ sha: n && sha(n), at: minute(n || 3) });
    const history = [on([], commit(1, [add(P, 1)])), on([1], commit(2, [add(`Collaboration/log/events/2026-11/${id}.json`, 50)])), on([1], commit(3, [rename(P, OLD, 1)], { login: "bob" })), on([2, 3], commit(4, [remove(OLD, 1)]))];
    const { moves } = await opened(t, branchedGit(history, { head: sha(4) }), [P]), isLater = record => [step(1), step(2), step(3), step(4), step(0)].map(one => moves.isLater(one, record));
    assert.deepEqual(isLater({ since: minute(90), event: id }), [false, true, true, true, false], "a clock an hour ahead, and a step that is in no commit");
    assert.deepEqual(isLater({ since: minute(90), gone: sha(3) }), [false, true, false, true, false]);
    assert.deepEqual(isLater({ since: minute(3), event: "not in Git" }), [false, false, true, true, true]);
    assert.equal(new PathMoves({ app: appWith([P]), git: fakeGit(history), index: null }).isLater(step(3), {}), null, "nothing is known before the history is read");
  });

  it("finds a page that two members renamed at once, but is sure of its place only when one copy is left", async t => {
    const history = [on([], commit(1, [add(P, 1)])), on([1], commit(2, [rename(P, OLD, 1)])), on([1], commit(3, [rename(P, NEW, 1)], { login: "bob" })), on([2, 3], commit(4, [])), on([4], commit(5, [remove(OLD, 1)]))];
    const git = branchedGit(history, { head: sha(4) }), { app, moves } = await opened(t, git, [OLD, NEW]);
    assert.ok([OLD, NEW].includes(moves.resolve(P)));
    assert.equal(moves.resolve(P, { sure: true }), null);
    app.files.delete(OLD);
    git.moveHead(sha(5));
    await moves.refresh();
    assert.deepEqual([moves.resolve(P), moves.resolve(P, { sure: true })], [NEW, NEW]);
  });

  const seen = (app, moves, path) => { app.files.add(path); moves.noteCreation(path); };
  const kept = [on([], commit(1, [add(P, 1)])), on([1], commit(2, [remove(P, 1)])), on([1], commit(3, [], { login: "bob" })), on([2, 3], commit(4, [])), on([4], commit(5, [])), on([5], commit(6, [remove(P, 7)], { login: "bob" }))];
  for (const [when, isEarly] of [["before", true], ["after", false]]) it(`counts a page that a merge kept, although this device had deleted it, as deleted once somebody deletes it for good; its file came ${when} the merge was read`, async t => {
    const git = branchedGit(kept, { head: sha(2), trees: { 1: [P], 3: [P], 4: [P], 5: [P] } }), { app, moves, lifecycle } = await opened(t, git, []);
    if (isEarly) seen(app, moves, P);
    git.moveHead(sha(4));
    await moves.refresh();
    if (!isEarly) seen(app, moves, P);
    await moves.refresh();
    assert.equal(lifecycle.status(P).state, "live");
    git.moveHead(sha(6));
    await moves.refresh();
    app.files.delete(P);
    const fresh = await opened(t, branchedGit(kept), []), told = ({ moves: index, lifecycle: life }) => near([life.status(P), life.history(P), index.resolve(P), index.trail(P, { since: 0, here: true })]);
    assert.equal(lifecycle.status(P).state, "deleted");
    assert.deepEqual(told({ moves, lifecycle }), told(fresh), "a device that starts now reads the same");
  });

  for (const [what, { history, trees, rename: step }] of Object.entries({
    "whose deletion is in Git": { history: [on([], commit(1, [add(P, 1)])), on([1], commit(2, [rename(P, OLD, 1)])), on([2], commit(3, []))], trees: { 1: [P], 2: [OLD], 3: [OLD] } },
    "whose new name is not in Git yet": { history: [on([], commit(1, [add(P, 1)])), on([1], commit(2, [])), on([2], commit(3, []))], trees: { 1: [P], 2: [P], 3: [P] }, rename: [P, OLD] },
  })) it(`keeps a new page that is not in Git yet apart from the page before it, ${what}`, async t => {
    const git = branchedGit(history, { head: sha(2), trees }), { app, moves } = await opened(t, git, [OLD]);
    if (step) moves.noteRename(...step);
    seen(app, moves, P);
    await moves.refresh();
    git.moveHead(sha(3));
    await moves.refresh();
    app.files.delete(P);
    assert.equal(moves.resolve(P), null, "the new page is gone, and the name does not lead to the page before it");
  });

  it("does not bring a page back that this session saw arrive and that was deleted since, when the whole history is read again", async t => {
    const history = [on([], commit(1, [add(P, 1)])), on([1], commit(2, [remove(P, 1)])), on([2], commit(3, [add(P, 2)])), on([3], commit(4, [remove(P, 2)])), on([4], commit(5, []))];
    const git = branchedGit(history, { head: sha(2), trees: { 1: [P], 3: [P] } }), { app, moves, lifecycle } = await opened(t, git, []);
    seen(app, moves, P);
    for (const n of [3, 4]) { git.moveHead(sha(n)); await moves.refresh(); }
    app.files.delete(P);
    git.isAncestor = async () => false;
    git.moveHead(sha(5));
    await moves.refresh();
    assert.equal(lifecycle.status(P).state, "deleted");
  });

  for (const [archive, later] of [[2, "the new name"], [3, "the archive"]]) it(`leads to the page that lives on when one member archived it while another renamed it, on every device; ${later} was read last`, async t => {
    const ARCHIVED = "Archive/2026-12-23-Budget/Notes/Budget.md", other = 5 - archive, file = [P, ARCHIVED, NEW];
    const history = [on([], commit(1, [add(P, 1)])), on([1], commit(archive, [rename(P, ARCHIVED, 1)])), on([1], commit(other, [rename(P, NEW, 1)], { login: "bob" })), on([2, 3], commit(4, []))].sort((a, b) => a.at - b.at);
    for (const from of [1, 2, 3, 4]) {
      const git = branchedGit(history, { head: sha(from) }), { moves, lifecycle } = await opened(t, git, file.slice(1));
      git.moveHead(sha(4));
      await moves.refresh();
      const { state, path: place } = lifecycle.status(P);
      assert.deepEqual([state, place, moves.resolve(P), moves.resolve(P, { sure: true })], ["moved", NEW, NEW, null]);
    }
  });

  it("counts a page that two members deleted at once as deleted", async t => {
    const history = [on([], commit(1, [add(P, 1)])), on([1], commit(2, [remove(P, 1)])), on([1], commit(3, [remove(P, 1)], { login: "bob" })), on([2, 3], commit(4, []))];
    const { lifecycle } = await opened(t, branchedGit(history), []);
    assert.deepEqual([lifecycle.status(P).state, lifecycle.deletedPaths()], ["deleted", [P]]);
  });

  it("does not pair a cut with a paste that the same member made on a device that did not know of it", async t => {
    const history = [on([], commit(1, [add(P, 1)])), on([1], commit(2, [remove(P, 1)])), on([1], commit(3, [add(NEW, 1)])), on([2, 3], commit(4, []))];
    for (const newestSideFirst of [false, true]) {
      const { moves } = await opened(t, branchedGit(history, { newestSideFirst }), [NEW]);
      assert.deepEqual([moves.resolve(P), moves.list()], [null, []]);
    }
  });

  for (const [who, own, theirs] of [["Bob merges Alice", "main", "alice"], ["Alice merges Bob", "alice", "main"]]) it(`tells the two pages apart in a real repository (${who})`, async t => {
    const root = await mkdtemp(path.join(os.tmpdir(), "orbit-two-branches-")), author = login => ({ GIT_AUTHOR_NAME: login, GIT_COMMITTER_NAME: login, GIT_AUTHOR_EMAIL: `1+${login}@users.noreply.github.com`, GIT_COMMITTER_EMAIL: `1+${login}@users.noreply.github.com` });
    t.after(() => rm(root, { recursive: true, force: true }));
    const git = (login, ...args) => execFileSync("git", args, { cwd: root, env: { ...gitEnvironment(), ...author(login) }, encoding: "utf8" });
    const save = async (login, file, text) => { if (text) await writeFile(path.join(root, file), text); git(login, "add", "-A"); git(login, "commit", "-qm", file); };
    git("bob", "init", "-q", "-b", "main");
    git("bob", "config", "maintenance.auto", "false");
    await save("bob", "Readme.md", "Start\n");
    git("bob", "branch", "alice");
    await save("bob", "Budget.md", "Last year's budget\n");
    git("bob", "mv", "Budget.md", "Budget 2025.md");
    await save("bob", "Budget 2025.md");
    git("alice", "switch", "-q", "alice");
    await save("alice", "Budget.md", "This year's budget\n");
    await unlink(path.join(root, "Budget.md"));
    await save("alice", "Budget.md");
    const read = async () => {
      const moves = new PathMoves({ app: appWith(["Budget 2025.md", "Readme.md"]), git: new GitHistory({ root, gitPath: "git" }), index: null });
      t.after(() => moves.dispose());
      await moves.start();
      return moves;
    };
    const online = await read();
    git("bob", "switch", "-q", own);
    git("bob", "merge", "-q", "--no-ff", "-m", "together", theirs);
    if (own === "main") { git("alice", "switch", "-q", "alice"); git("alice", "merge", "-q", "--ff-only", "main"); }
    await online.refresh();
    for (const moves of [online, await read()]) assert.deepEqual([moves.resolve("Budget.md"), moves.list().map(m => [m.from, m.to, m.login])], [null, [["Budget.md", "Budget 2025.md", "bob"]]]);
  });

  function randomBranches(rng) {
    const NAMES = ["Notes/a.md", "Notes/b.md", "Work/a.md", "Work/c.md"], history = [], trees = new Map(), tips = [], stays = [];
    const put = (n, parents, changes, tree) => { history.push(on(parents, commit(n, changes))); trees.set(n, tree); };
    const reach = new Map(), stay = (name, n, from = []) => { const made = { name, came: n, left: [], next: [] }; stays.push(made); for (const old of from) old.next.push(made); return made; };
    put(1, [], NAMES.slice(0, 2).map((name, i) => add(name, i + 1)), new Map(NAMES.slice(0, 2).map(name => [name, [stay(name, 1)]])));
    reach.set(1, new Set([1]));
    tips.push(1);
    for (let n = 2; n <= 26; n += 1) {
      const side = rng.pick(tips.map((_, i) => i)), kind = rng.pick(["new", "move", "move", "move", "move", "delete", "fork", "fork", "merge", "merge"]), tip = tips[side], tree = new Map(trees.get(tip)), free = NAMES.filter(name => !tree.has(name)), used = [...tree.keys()], changes = [];
      const others = tips.filter(other => other !== tip);
      let parents = [tip];
      const leave = name => { const here = tree.get(name); for (const old of here) old.left.push(n); tree.delete(name); return here; };
      if (kind === "merge" && others.length) {
        const other = rng.pick(others), theirs = trees.get(other), seen = [reach.get(tip), reach.get(other)];
        parents = rng.pick([[tip, other], [other, tip]]);
        for (const name of NAMES) {
          const [mine, its] = [tree.get(name) || [], theirs.get(name) || []], both = [...mine.filter(p => its.includes(p) || !seen[1].has(p.came)), ...its.filter(p => !mine.includes(p) && !seen[0].has(p.came))];
          if (both.length) tree.set(name, both); else tree.delete(name);
        }
        tips.splice(tips.indexOf(other), 1);
        tips[tips.indexOf(tip)] = n;
      } else {
        if (kind === "new" && free.length) { const name = rng.pick(free); tree.set(name, [stay(name, n)]); changes.push(add(name, 100 + n)); }
        else if (kind === "move" && used.length && free.length) { const from = rng.pick(used), to = rng.pick(free), old = leave(from); tree.set(to, [stay(to, n, old)]); changes.push(rename(from, to, 100 + n)); }
        else if (kind === "delete" && used.length) { const name = rng.pick(used); leave(name); changes.push(remove(name, 200 + n)); }
        if (kind === "fork" && tips.length < 3) tips.push(n); else tips[side] = n;
      }
      put(n, parents, changes, tree);
      reach.set(n, new Set([n, ...parents.flatMap(parent => [...reach.get(parent)])]));
    }
    return { NAMES, history, head: tips[0], reach, tree: trees.get(tips[0]), stays };
  }
  const near = value => JSON.parse(JSON.stringify(value));

  it("gives every device the same answers, whatever it read first and whichever side a merge names first", async () => {
    let twoPages = 0, found = 0;
    await forAll({
      name: "pages-of-several-members", trials: 200,
      gen: rng => ({ ...randomBranches(rng), stops: Array.from({ length: 4 }, () => rng.pick([...Array(26).keys()]) + 1), swap: rng.pick([true, false]) }),
      async check({ NAMES, history, head, reach, tree, stays, stops, swap }) {
        const past = reach.get(head), index = memoryIndex(), paths = [...tree.keys()];
        const lastAt = name => { const here = stays.filter(p => p.name === name && past.has(p.came)); return here.filter(p => !here.some(q => q !== p && p.left.some(n => past.has(n) && reach.get(q.came).has(n)))); };
        const placesOf = (p, seen = new Set()) => { if (seen.has(p)) return []; seen.add(p); return p.left.some(n => past.has(n)) ? p.next.filter(q => past.has(q.came)).flatMap(q => placesOf(q, seen)) : [p.name]; };
        const truth = NAMES.map(name => {
          if (tree.has(name)) return [name];
          const pages = lastAt(name).map(p => [...new Set(placesOf(p))]), places = [...new Set(pages.flat())];
          if (pages.length > 1 && places.length) twoPages += 1;
          return pages.length === 1 || (places.length === 1 && pages.every(list => list.length)) ? places : [];
        });
        const ask = ({ moves, lifecycle }) => near(NAMES.map(name => [moves.resolve(name), moves.resolve(name, { sure: true }), moves.history(name), lifecycle.status(name), lifecycle.history(name)]).concat([moves.list(), lifecycle.deletedPaths().sort()]));
        const fresh = await started({ git: branchedGit(history, { head: sha(head) }), index: null, paths }), answers = ask(fresh);
        NAMES.forEach((name, i) => {
          const [place, sure] = answers[i];
          assert.equal(sure, truth[i].length === 1 ? truth[i][0] : null, name);
          assert.ok(truth[i].length ? truth[i].includes(place) : place === null, name);
          if (sure && sure !== name) found += 1;
        });
        const git = branchedGit(history, { newestSideFirst: swap }), way = [...stops.filter(n => past.has(n)).sort((a, b) => a - b), head];
        git.moveHead(sha(way[0]));
        let d = await started({ git, index, paths });
        for (const [i, stop] of way.entries()) {
          git.moveHead(sha(stop));
          await d.moves.refresh();
          if (i % 2) { d.moves.saveIndex(); d.lifecycle.dispose(); d.moves.dispose(); d = await started({ git, index, paths }); }
        }
        assert.deepEqual(ask(d), answers);
        for (const { lifecycle, moves } of [fresh, d]) { lifecycle.dispose(); moves.dispose(); }
      },
    });
    assert.ok(twoPages > 3 && found > 50, `the histories hold both kinds of names (${twoPages}, ${found})`);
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

  it("is told by the time of a record that names it, although another page has the name now", async t => {
    const first = [commit(1, [add(P, 1), add(IDEA, 9)])], second = commit(3, [add(P, 2)]), at = minute => ({ since: T0 + minute * 60000 });
    const ask = lc => [at(1), at(4), undefined].map(record => { const { state, path, commit: by } = lc.status(P, record); return [state, path, by]; }), now = ["live", P, null];
    assert.deepEqual(await told(t, [...first, commit(2, [rename(P, NEW, 1)]), second], [NEW, P], ask), [["moved", NEW, sha(2)], now, now]);
    assert.deepEqual(await told(t, [...first, commit(2, [rename(P, "Archive/Budget.md", 1)]), second], ["Archive/Budget.md", P], ask), [["archived", "Archive/Budget.md", sha(2)], now, now]);
    assert.deepEqual(await told(t, [...first, commit(2, [rename(P, NEW, 1)]), second, commit(4, [remove(NEW, 1)])], [P], ask), [["deleted", NEW, sha(4)], now, now]);
    assert.deepEqual(await told(t, [...first, commit(2, [remove(P, 1)]), second], [P], ask), [now, now, now], "the page was written anew");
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
    resolve: moves.resolve(A), list: moves.list(), status: lifecycle.status(A), deleted: lifecycle.deletedPaths(), history: lifecycle.history(B), before: lifecycle.history(A),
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

describe("an answer about a page", () => {
  const P = "Notes/Budget.md", OLD = "Notes/Budget 2025.md", PLAN = "Notes/Plan.md", WORK = "Work/Plan.md", KEPT = "Notes/Kept.md", GONE = "Notes/Gone.md", ARCHIVED = "Archive/Notes/Kept.md";
  const turn = () => new Promise(resolve => setImmediate(resolve));
  async function device(t, news = [commit(3, [add(P, 3)]), commit(4, [remove(P, 3)])]) {
    const known = [commit(1, [add(P, 1), add(PLAN, 2), add(KEPT, 5), add(GONE, 6)]), commit(2, [rename(P, OLD, 1), rename(PLAN, WORK, 2), rename(KEPT, ARCHIVED, 5), remove(GONE, 6)])];
    const git = fakeGit([...known, ...news]), app = appWith([OLD, WORK, ARCHIVED]), handlers = new Map();
    app.workspace.on = (name, handler) => { handlers.set(name, handler); return {}; };
    git.moveHead(1);
    let told = 0;
    const moves = new PathMoves({ app, git, index: null, onChange: () => { told += 1; } }), lifecycle = new DocumentLifecycle({ app, moves, tracked: () => true }), { changes } = git;
    t.after(() => { lifecycle.dispose(); moves.dispose(); });
    await moves.start();
    const pull = { before: sha(2), target: sha(2 + news.length) };
    return {
      app, git, moves, pull,
      fire: (name, detail) => handlers.get(`orbit-sync:${name}`)(detail),
      toldNow() { const count = told; told = 0; return count; },
      places: () => [P, PLAN].map(path => moves.resolve(path)),
      states: () => [P, PLAN, KEPT, GONE].map(path => lifecycle.status(path).state),
      block() { const read = Promise.withResolvers(); git.changes = async (...range) => { await read.promise; return changes(...range); }; return read; },
      break() { git.changes = async () => { throw new Error("git log timed out"); }; },
      mend() { git.changes = changes; },
    };
  }

  it("that had a name at a certain time is not known while a pull that touches the name is unread, also when a file has the name", async t => {
    const w = await device(t), then = { since: T0 }, tell = () => [w.moves.resolve(P, then), w.moves.resolve(P), w.moves.isRead(P)];
    w.app.files.add(P);
    assert.deepEqual(tell(), [OLD, P, true]);
    const read = w.block();
    w.fire("pulling", w.pull);
    assert.deepEqual(tell(), [null, P, false]);
    read.resolve();
    await turn();
    w.git.moveHead(3);
    w.fire("pulled", { after: w.pull.target });
    await w.moves.current();
    assert.deepEqual(tell(), [OLD, P, true]);
  });

  it("is withheld from the moment a pull begins, and once its commits are read only for the pages that they touch", async t => {
    const d = await device(t), read = d.block();
    assert.deepEqual([d.places(), d.states()], [[OLD, WORK], ["moved", "moved", "archived", "deleted"]]);
    d.fire("pulling", d.pull);
    assert.deepEqual([d.places(), d.states()], [[null, null], ["unknown", "unknown", "archived", "deleted"]], "nothing is said to have moved; what is gone or archived stays so");
    read.resolve();
    await d.moves.refresh();
    assert.deepEqual([d.places(), d.states()], [[null, WORK], ["unknown", "moved", "archived", "deleted"]]);
    assert.equal(await d.moves.current(), false, "nobody stores an answer while the files land");
    d.git.moveHead(3);
    d.fire("pulled", { ...d.pull, after: d.pull.target });
    await d.moves.refresh();
    assert.deepEqual([d.places(), d.states(), await d.moves.current()], [[null, WORK], ["deleted", "moved", "archived", "deleted"], true]);
  });

  it("is withheld after a pull until its commits have been read, also when nobody told that it began", async t => {
    const d = await device(t), read = d.block();
    d.git.moveHead(3);
    d.fire("pulled", { ...d.pull, after: d.pull.target });
    assert.deepEqual(d.places(), [null, null]);
    d.toldNow();
    read.resolve();
    await d.moves.refresh();
    assert.deepEqual([d.places(), d.toldNow()], [[null, WORK], 1], "whoever asked meanwhile is told to ask again");
  });

  it("stands through a pull that brings records of the store and changes of pages alone", async t => {
    const record = add("collaboration/log/events/2026-12/00000000-0000-4000-8000-000000000001.json", 8);
    for (const news of [[commit(3, [])], [commit(3, [record])]]) {
      const d = await device(t, news);
      d.fire("pulling", d.pull);
      await d.moves.refresh();
      assert.deepEqual([d.places(), await d.moves.current()], [[OLD, WORK], true]);
      d.git.moveHead(2);
      d.fire("pulled", { ...d.pull, after: sha(3) });
      await d.moves.refresh();
      assert.deepEqual([d.places(), await d.moves.current()], [[OLD, WORK], true]);
    }
  });

  it("stands again at once after a pull that failed before it wrote a file", async t => {
    const d = await device(t);
    d.fire("pulling", d.pull);
    await d.moves.refresh();
    assert.deepEqual([d.places(), await d.moves.current()], [[null, WORK], false]);
    d.fire("pulled", { ...d.pull, after: d.pull.before, unfinished: false });
    await d.moves.refresh();
    assert.deepEqual([d.places(), d.states(), await d.moves.current()], [[OLD, WORK], ["moved", "moved", "archived", "deleted"], true]);
  });

  it("is withheld after a pull that failed, whose files may have landed, for the pages that its commits touch, until a pull ends well", async t => {
    const d = await device(t);
    for (let attempt = 0; attempt < 2; attempt++) {
      d.fire("pulling", d.pull);
      await d.moves.refresh();
      d.fire("pulled", { ...d.pull, after: d.pull.before, unfinished: true });
      await d.moves.refresh();
      assert.deepEqual([d.places(), d.states(), await d.moves.current()], [[null, WORK], ["unknown", "moved", "archived", "deleted"], false]);
      assert.deepEqual([P, PLAN].map(path => d.moves.isRead(path)), [false, true]);
    }
    d.fire("pulling", d.pull);
    d.git.moveHead(3);
    d.fire("pulled", { ...d.pull, after: d.pull.target });
    await d.moves.refresh();
    assert.deepEqual([d.places(), d.states(), await d.moves.current()], [[null, WORK], ["deleted", "moved", "archived", "deleted"], true]);
  });

  it("is withheld while Git does not answer, which the listeners are told, and comes back by itself", async t => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const d = await device(t);
    d.git.moveHead(3);
    d.break();
    d.toldNow();
    await d.moves.refresh();
    assert.deepEqual([d.places(), await d.moves.current(), d.toldNow()], [[null, null], false, 1]);
    d.mend();
    t.mock.timers.tick(2000);
    for (let i = 0; i < 20; i++) await turn();
    assert.deepEqual([d.places(), d.toldNow()], [[null, WORK], 1]);
  });

  it("comes by itself after a start on which Git failed once, and what this session saw move is known until then", async t => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    for (const [part, fault] of [["changes", async () => { throw new Error("git log timed out"); }], ["available", async () => false], ["head", async () => { throw new Error("git did not answer"); }]]) {
      const git = fakeGit([commit(1, [add(P, 1), add(PLAN, 2)]), commit(2, [rename(P, OLD, 1)])]), works = git[part];
      let told = 0;
      const moves = new PathMoves({ app: appWith([OLD, WORK]), git, index: null, onChange: () => { told += 1; } }), tell = async () => [moves.resolve(P), moves.resolve(PLAN), await moves.current()];
      t.after(() => moves.dispose());
      git[part] = fault;
      await moves.start();
      moves.noteRename(PLAN, WORK);
      assert.deepEqual([await tell(), told], [[null, WORK, false], 1], part);
      for (const wait of [2000, 10000]) {
        t.mock.timers.tick(wait);
        for (let i = 0; i < 20; i++) await turn();
        assert.deepEqual([await tell(), told], [[null, WORK, false], 1], part);
      }
      git[part] = works;
      t.mock.timers.tick(60000);
      for (let i = 0; i < 20; i++) await turn();
      assert.deepEqual([await tell(), told], [[OLD, WORK, true], 2], `${part}: whoever asked is told to ask again`);
    }
  });

  it("does not start Git again and again in a folder without a repository, and comes once the folder has one", async t => {
    const root = await mkdtemp(path.join(os.tmpdir(), "orbit-moves-none-")), git = Object.assign(fakeGit([commit(1, [add(P, 1)]), commit(2, [rename(P, OLD, 1)])]), { root });
    t.after(() => rm(root, { recursive: true, force: true }));
    t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: T0 });
    const moves = new PathMoves({ app: appWith([OLD]), git, index: null }), pass = async ms => { t.mock.timers.tick(ms); await stat(root); for (let i = 0; i < 40; i++) await turn(); };
    t.after(() => moves.dispose());
    await moves.start();
    for (const wait of [2000, 10000, 60000, 60000]) await pass(wait);
    assert.deepEqual([moves.resolve(P), git.calls.available], [null, 0]);
    await mkdir(path.join(root, ".git"));
    await pass(60000);
    while (moves.resolve(P) === null) await turn();
    assert.deepEqual([moves.resolve(P), git.calls.available], [OLD, 1]);
  });

  it("stands while the commit that this device just made is read, and is withheld while anybody else's is", async t => {
    for (const isOwn of [true, false]) {
      const d = await device(t, [commit(3, [add("Notes/New.md", 7)])]);
      if (isOwn) {
        changeBus(d.app).publish("git.head", { before: sha(2), after: sha(3), own: true });
        await new Promise(resolve => setTimeout(resolve, 150));
      }
      const read = d.block();
      d.git.moveHead(2);
      const reading = d.moves.refresh();
      for (let i = 0; i < 5; i++) await turn();
      assert.deepEqual(d.places(), isOwn ? [OLD, WORK] : [null, null]);
      read.resolve();
      await reading;
      assert.deepEqual(d.places(), [OLD, WORK]);
    }
  });

  it("is known before Git has been read only for a page that this session saw move", async t => {
    const app = appWith([OLD, WORK]), read = Promise.withResolvers(), git = fakeGit([commit(1, [add(P, 1), rename(PLAN, WORK, 2)])]), { changes } = git;
    git.changes = async (...range) => { await read.promise; return changes(...range); };
    const moves = new PathMoves({ app, git, index: null }), started = moves.start();
    t.after(() => moves.dispose());
    moves.noteRename(P, OLD);
    assert.deepEqual([P, PLAN, "Notes/Never.md"].map(path => moves.whereabouts(path).state), ["moved", "unread", "unread"]);
    read.resolve();
    await started;
    assert.deepEqual([P, PLAN, "Notes/Never.md"].map(path => moves.whereabouts(path).state), ["moved", "moved", "unseen"]);
  });

  it("does not wait for ever for the end of a pull that nobody tells", async t => {
    t.mock.timers.enable({ apis: ["Date"], now: T0 });
    const d = await device(t);
    d.fire("pulling", { before: sha(2), target: "" });
    await d.moves.refresh();
    assert.deepEqual([d.places(), await d.moves.current()], [[null, null], false]);
    t.mock.timers.tick(10 * 60000);
    assert.deepEqual([await d.moves.current(), d.places()], [true, [OLD, WORK]]);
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
