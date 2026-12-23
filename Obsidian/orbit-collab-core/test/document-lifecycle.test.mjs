import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { PathMoves } = require("../path-moves.js");
const { DocumentLifecycle, recordId } = require("../document-lifecycle.js");

const sha = n => n.toString(16).padStart(40, "0");
const blob = n => `b${n.toString(16).padStart(39, "0")}`;
const DOCUMENT_ID = "11111111-2222-4333-8444-555555555555";
const T0 = Date.parse("2026-11-01T00:00:00.000Z");
const commit = (n, changes) => ({ sha: sha(n), email: "alice@users.noreply.github.com", login: "alice", at: T0 + n * 60000, changes });
const add = (path, n) => ({ status: "A", oldPath: "", path, oldBlob: "", newBlob: blob(n) });
const remove = (path, n) => ({ status: "D", oldPath: path, path, oldBlob: blob(n), newBlob: "" });
const rename = (oldPath, path, n) => ({ status: "R", oldPath, path, oldBlob: blob(n), newBlob: blob(n) });
const settle = async () => { for (let round = 0; round < 6; round += 1) await new Promise(resolve => setImmediate(resolve)); };

function fakeGit(history, { texts = new Map() } = {}) {
  const calls = { isAncestor: [], blobs: 0, upstream: 0, reachable: 0 };
  const state = { head: history.length - 1, upstream: history.length - 1 };
  const position = value => history.findIndex(item => item.sha === value);
  return {
    calls,
    state,
    async available() { return true; },
    async head() { return history[state.head].sha; },
    async isAncestor(a, b) { calls.isAncestor.push([a, b]); const ia = position(a), ib = position(b); return ia >= 0 && ib >= 0 && ia <= ib; },
    async changes(base, head) { return history.slice(base ? position(base) + 1 : 0, position(head) + 1); },
    async upstream() { calls.upstream += 1; return state.upstream < 0 ? null : history[state.upstream].sha; },
    async blobs(list) { calls.blobs += 1; return new Map(list.map(item => [item, { text: texts.get(item) || "" }])); },
    async reachable(base, head) { calls.reachable += 1; return new Set(history.slice(base ? position(base) + 1 : 0, position(head) + 1).map(item => item.sha)); },
    dispose() {},
  };
}

function appWith(paths) {
  const files = new Set(paths), written = new Map(), vaultListeners = new Map(), workspaceListeners = new Map();
  const on = listeners => (name, callback) => { listeners.set(name, [...(listeners.get(name) || []), callback]); return { name, callback }; };
  return {
    files,
    written,
    emitVault(name, ...args) { for (const callback of vaultListeners.get(name) || []) callback(...args); },
    emitWorkspace(name, ...args) { for (const callback of workspaceListeners.get(name) || []) callback(...args); },
    vault: {
      adapter: {
        exists: async path => written.has(path),
        write: async (path, text) => { written.set(path, text); },
        list: async () => ({ files: [], folders: [] }),
      },
      getAbstractFileByPath: path => files.has(path) ? { path } : null,
      on: on(vaultListeners),
      offref() {},
    },
    workspace: { on: on(workspaceListeners), offref() {} },
  };
}

function deletedPages(count) {
  const history = [commit(1, Array.from({ length: count }, (_, n) => add(`Notes/page-${n}.md`, 10 + n)))];
  history.push(commit(2, Array.from({ length: count }, (_, n) => remove(`Notes/page-${n}.md`, 10 + n))));
  return history;
}

async function lifecycleOn(history, { paths = [], texts, documents = new Map(), canWrite = () => true } = {}) {
  const app = appWith(paths), git = fakeGit(history, { texts }), checked = [];
  const moves = new PathMoves({ app, git, index: null });
  const lifecycle = new DocumentLifecycle({ app, moves, documents: () => documents, canWrite, ensureFolder: async () => {},
    tracked: path => { checked.push(path); return true; } });
  await lifecycle.start();
  await moves.start();
  await settle();
  return { app, git, moves, lifecycle, checked, history };
}

async function commitAndRefresh(setup, n, changes = []) {
  setup.history.push(commit(n, changes));
  setup.git.state.head = setup.history.length - 1;
  setup.git.state.upstream = setup.history.length - 1;
  await setup.moves.refresh();
  await settle();
}

describe("DocumentLifecycle", () => {
  it("checks the shared scope of each deleted page once, not again at every head change", async () => {
    const setup = await lifecycleOn(deletedPages(40));
    assert.equal(setup.lifecycle.deletedPaths().length, 40);
    for (let n = 3; n < 8; n += 1) await commitAndRefresh(setup, n);
    assert.equal(setup.checked.length, 40);
    assert.equal(new Set(setup.checked).size, 40);
    setup.moves.dispose(); setup.lifecycle.dispose();
  });

  it("checks the scope again after a folder moves or the shared scope changes", async () => {
    const setup = await lifecycleOn(deletedPages(3));
    setup.lifecycle.deletedPaths();
    const before = setup.checked.length;
    setup.app.emitVault("rename", { path: "Archive/Notes", children: [] }, "Notes");
    setup.lifecycle.cache = null;
    setup.lifecycle.deletedPaths();
    assert.equal(setup.checked.length, before + 3);
    setup.app.emitWorkspace("orbit-reviews:changed");
    setup.lifecycle.cache = null;
    setup.lifecycle.deletedPaths();
    assert.equal(setup.checked.length, before + 6);
    setup.moves.dispose(); setup.lifecycle.dispose();
  });

  it("asks Git whether a commit is shared only for a page that waits for its record, never for the whole history", async () => {
    const setup = await lifecycleOn(deletedPages(25));
    for (let n = 3; n < 6; n += 1) await commitAndRefresh(setup, n);
    assert.deepEqual(setup.git.calls.isAncestor, [[sha(2), sha(3)], [sha(3), sha(4)], [sha(4), sha(5)]]);
    assert.equal(setup.git.calls.reachable, 0);
    setup.moves.dispose(); setup.lifecycle.dispose();
  });

  it("writes the moved record of a deleted page whose document lives on, once its commit is on the upstream branch", async () => {
    const texts = new Map([[blob(10), `---\norbit_document_id: ${DOCUMENT_ID}\n---\nText\n`]]);
    const documents = new Map([["Notes/renamed.md", { documentKey: DOCUMENT_ID }]]);
    const history = deletedPages(1);
    const app = appWith(["Notes/renamed.md"]), git = fakeGit(history, { texts });
    git.state.upstream = 0;
    const moves = new PathMoves({ app, git, index: null });
    const lifecycle = new DocumentLifecycle({ app, moves, documents: () => documents, canWrite: () => true, ensureFolder: async () => {}, tracked: () => true });
    await lifecycle.start();
    await moves.start();
    await settle();
    assert.equal(app.written.size, 0);
    assert.deepEqual(git.calls.isAncestor.filter(([a]) => a === sha(2)), [[sha(2), sha(1)]]);
    git.state.upstream = 1;
    history.push(commit(3, []));
    git.state.head = 2;
    await moves.refresh();
    await settle();
    const [[path, text]] = [...app.written];
    assert.match(path, new RegExp(`${recordId(sha(2), "moved", "Notes/page-0.md")}\\.json$`));
    assert.equal(JSON.parse(text).to, "Notes/renamed.md");
    git.calls.isAncestor.length = 0;
    history.push(commit(4, []));
    git.state.head = 3; git.state.upstream = 3;
    await moves.refresh();
    await settle();
    assert.deepEqual(git.calls.isAncestor.filter(([a]) => a === sha(2)), []);
    moves.dispose(); lifecycle.dispose();
  });

  it("writes no record for a deleted page whose document does not live on", async () => {
    const setup = await lifecycleOn(deletedPages(2));
    await commitAndRefresh(setup, 3);
    assert.equal(setup.app.written.size, 0);
    assert.equal(setup.lifecycle.status("Notes/page-0.md").state, "deleted");
    setup.moves.dispose(); setup.lifecycle.dispose();
  });

  it("lists the deletions at a path, without a page that was put back with its text within the hour, also after a restart", async () => {
    const history = [commit(1, [add("Notes/a.md", 1), add("Notes/b.md", 2)]), commit(2, [remove("Notes/a.md", 1), remove("Notes/b.md", 2)]), commit(30, [add("Notes/a.md", 1), add("Notes/b.md", 3)]), commit(40, [remove("Notes/a.md", 1)])];
    const app = appWith(["Notes/b.md"]), git = fakeGit(history), saved = { model: null }, index = { read: async () => saved, write: async model => { saved.model = structuredClone(model); } };
    const read = async () => {
      const moves = new PathMoves({ app, git, index }), lifecycle = new DocumentLifecycle({ app, moves });
      await moves.restoreIndex();
      await moves.refresh();
      await settle();
      const commits = (path, since) => lifecycle.deletionsAt(path, since).map(({ commit: made }) => history.findIndex(({ sha: id }) => id === made));
      assert.deepEqual([commits("Notes/a.md"), commits("Notes/b.md"), commits("Notes/b.md", history[2].at), commits("Notes/none.md")], [[3], [1], [], []]);
      moves.saveIndex();
      await settle();
      lifecycle.dispose();
      moves.dispose();
    };
    await read();
    assert.ok(saved.model);
    await read();
  });

  it("tells a record about a deleted page no place that another page has now, and whoever asks for the name alone still where the page ended", async () => {
    const history = [commit(1, [add("Notes/report.md", 1)]), commit(3, [rename("Notes/report.md", "Notes/last week.md", 1)]), commit(4, [remove("Notes/last week.md", 1)])];
    const setup = await lifecycleOn(history), written = { since: T0 + 2 * 60000 }, ended = path => ({ state: "deleted", path, commit: sha(4) });
    const asked = record => { const { state, path, commit: made } = setup.lifecycle.status("Notes/report.md", record); return { state, path, commit: made }; };
    assert.deepEqual([asked(written), asked()], [ended("Notes/last week.md"), ended("Notes/last week.md")]);
    setup.app.files.add("Notes/last week.md");
    await commitAndRefresh(setup, 5, [add("Notes/last week.md", 2)]);
    assert.deepEqual([asked(written), asked()], [ended(""), ended("Notes/last week.md")]);
    setup.moves.dispose(); setup.lifecycle.dispose();
  });

  it("never calls a page deleted that is merely missing here", async () => {
    const setup = await lifecycleOn([commit(1, [add("Notes/kept.md", 1)])]);
    assert.equal(setup.lifecycle.status("Notes/kept.md").state, "unknown");
    assert.deepEqual(setup.lifecycle.deletedPaths(), []);
    setup.moves.dispose(); setup.lifecycle.dispose();
  });

  it("tells a page that Git has and this vault lacks, also at a new name and while a pull lands, from one that Git never had or deleted", async () => {
    const setup = await lifecycleOn([commit(1, [add("Notes/kept.md", 1), add("Notes/gone.md", 2)]), commit(2, [remove("Notes/gone.md", 2)])], { paths: ["Notes/kept.md"] });
    const awaited = path => setup.lifecycle.status(path).awaited === true;
    assert.deepEqual(["Notes/kept.md", "Notes/gone.md", "Notes/copy.md"].map(awaited), [false, false, false]);
    setup.app.emitWorkspace("orbit-sync:pulling", { before: sha(2), target: sha(3) });
    setup.app.files.delete("Notes/kept.md");
    assert.equal(awaited("Notes/kept.md"), true, "while the pull lands");
    await commitAndRefresh(setup, 3, [rename("Notes/kept.md", "Notes/new.md", 1)]);
    assert.equal(awaited("Notes/kept.md"), true, "before the new name is here");
    setup.app.files.add("Notes/new.md");
    assert.deepEqual([setup.lifecycle.status("Notes/kept.md").state, awaited("Notes/kept.md")], ["moved", false]);
    setup.moves.dispose(); setup.lifecycle.dispose();
  });
});
