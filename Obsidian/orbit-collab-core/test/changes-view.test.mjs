import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

import { loadOrbitModule } from "../../orbit-core/test/helpers/kit-dom.mjs";
import { StubEventTarget, createListenerRegistry, createStubDocument } from "./helpers/stub-dom.mjs";

const require = createRequire(import.meta.url);
const NODE_MODULES = Object.fromEntries(["node:child_process", "node:fs", "node:path", "node:string_decoder", "node:crypto"].map(name => [name, require(name)]));
const MINUTE_MS = 60000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const sha = index => index.toString(16).padStart(40, "0");
const settle = async (turns = 12) => { for (let turn = 0; turn < turns; turn++) await new Promise(resolve => setImmediate(resolve)); };

function eventHub() {
  const handlers = new Map();
  return {
    on(name, fn) {
      const ref = { name, fn };
      if (!handlers.has(name)) handlers.set(name, new Set());
      handlers.get(name).add(ref);
      return ref;
    },
    offref(ref) { handlers.get(ref?.name)?.delete(ref); },
    trigger(name, ...args) { for (const ref of [...(handlers.get(name) || [])]) ref.fn(...args); },
    count(name) { return handlers.get(name)?.size || 0; },
  };
}

function fakeGit(history) {
  const calls = { noteLog: [], blobs: 0, diff: [], head: 0 };
  const git = {
    calls,
    disposed: false,
    headSha: history.head,
    async head() { calls.head++; return git.headSha; },
    async noteLog(path, limit) { calls.noteLog.push({ path, limit }); if (history.hold) await history.hold; return history.commits(path, limit); },
    async blobs(specs) {
      calls.blobs++;
      const found = new Map();
      for (const spec of specs) { const text = history.text(spec); found.set(spec, text === null ? { missing: true } : { text }); }
      return found;
    },
    async diff(base, head, paths = []) { calls.diff.push({ base, head, paths: [...paths] }); return history.diff ? history.diff(base, head, paths) : []; },
    async exists() { return true; },
    dispose() { git.disposed = true; },
  };
  return git;
}

function createWindow() {
  const registry = createListenerRegistry();
  const doc = createStubDocument(registry);
  const win = new StubEventTarget(registry);
  const timers = new Map(), frames = new Map();
  let now = 0, serial = 0;
  const observerClass = () => class {
    constructor(callback) { this.callback = callback; this.targets = new Set(); }
    observe(target) { this.targets.add(target); }
    unobserve(target) { this.targets.delete(target); }
    disconnect() { this.targets.clear(); }
  };
  Object.assign(win, {
    document: doc,
    setTimeout(callback, delay = 0) { const id = ++serial; timers.set(id, { callback, at: now + Math.max(0, Number(delay) || 0) }); return id; },
    clearTimeout(id) { timers.delete(id); },
    requestAnimationFrame(callback) { const id = ++serial; frames.set(id, callback); return id; },
    cancelAnimationFrame(id) { frames.delete(id); },
    getComputedStyle: element => element?.style ?? { getPropertyValue: () => "" },
    matchMedia: query => ({ media: String(query), matches: false, addEventListener() {}, removeEventListener() {} }),
    performance: { now: () => now, mark() {} },
    IntersectionObserver: observerClass(),
    ResizeObserver: observerClass(),
    innerWidth: 1200, innerHeight: 800,
  });
  doc.defaultView = win;
  const tick = ms => {
    const until = now + ms;
    for (;;) {
      const due = [...timers.entries()].filter(([, timer]) => timer.at <= until).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      timers.delete(due[0]); now = due[1].at; due[1].callback();
    }
    now = until;
  };
  return { win, doc, tick, pendingTimers: () => timers.size };
}

function harness({ files = [], moves = {}, actor = "bob", git = null } = {}) {
  const env = createWindow();
  const workspace = eventHub(), vault = eventHub(), fileSet = new Set(files), storage = new Map(), notices = [];
  let layoutSaves = 0;
  const leaves = [];
  const app = {
    workspace: Object.assign(workspace, {
      requestSaveLayout() { layoutSaves++; },
      onLayoutReady() {},
      getLeavesOfType: type => leaves.filter(leaf => leaf.getViewState().type === type),
      getLeaf: () => { const leaf = makeLeaf({ type: "empty", state: {} }); leaves.push(leaf); app.newLeaves++; return leaf; },
      revealLeaf: async () => {},
      detachLeavesOfType() {},
    }),
    vault: Object.assign(vault, {
      getAbstractFileByPath: path => (fileSet.has(path) ? { path } : null),
      adapter: { getBasePath: () => "/orbit-test-vault" },
      cachedRead: async () => "",
    }),
    loadLocalStorage: key => (storage.has(key) ? JSON.parse(storage.get(key)) : null),
    saveLocalStorage: (key, value) => { if (value === null || value === undefined) storage.delete(key); else storage.set(key, JSON.stringify(value)); },
    plugins: { plugins: {} },
    viewRegistry: { getViewCreatorByType: () => () => null, registerView() {}, unregisterView() {} },
    newLeaves: 0,
  };
  app.plugins.plugins["orbit-identity"] = { _loaded: true, api: { version: 1, getActor: () => actor, getMembers: () => [], moves: { resolve: path => moves[path] ?? (fileSet.has(path) ? path : null) } } };
  app.orbitChangesView = { version: 1, owners: [], active: { plugin: { manifest: { id: "orbit-identity" } } } };

  class Component {
    constructor() { this.cleanups = []; }
    register(fn) { this.cleanups.push(fn); }
    registerEvent(ref) { this.cleanups.push(() => (ref.name === "rename" ? vault : workspace).offref(ref)); }
  }
  class ItemView extends Component {
    constructor(leaf) {
      super();
      this.leaf = leaf; this.app = app;
      this.containerEl = env.doc.createElement("div");
      this.contentEl = env.doc.createElement("div");
      this.containerEl.appendChild(this.contentEl);
      env.doc.body.appendChild(this.containerEl);
    }
    async setState() {}
  }
  class Notice { constructor(text) { notices.push(text); } }
  const obsidian = { ItemView, Notice, parseYaml: () => ({}) };
  const { registerCapabilities } = loadOrbitModule("runtime/capabilities.js", { obsidian, modules: NODE_MODULES });
  const { peopleLanes } = loadOrbitModule("collab/changes-people.js", { obsidian, modules: NODE_MODULES });
  registerCapabilities(app, { mode: "collab", providerId: "orbit-identity", capabilities: { changes: { lanes: peopleLanes(app) } } });
  const viewModule = loadOrbitModule("collab/changes-view.js", { obsidian, modules: NODE_MODULES });
  const changes = loadOrbitModule("collab/changes.js", { obsidian, modules: NODE_MODULES });
  const ChangesView = viewModule.changesViewClass(changes);

  function makeLeaf(viewState, view = null) {
    const leaf = {
      app, view, saved: viewState, setCalls: [],
      getViewState: () => (leaf.view ? { type: "orbit-changes", state: leaf.view.getState() } : leaf.saved),
      async setViewState(next) { leaf.setCalls.push(next); leaf.saved = next; if (leaf.view) await leaf.view.setState(next.state, {}); },
      updateHeader() {},
    };
    return leaf;
  }

  async function open(state, { reader = git } = {}) {
    const leaf = makeLeaf({ type: "orbit-changes", state });
    leaves.push(leaf);
    const view = new ChangesView(leaf);
    leaf.view = view;
    await view.onOpen();
    if (reader) view.git = reader;
    await view.setState(state, {});
    await settle();
    return view;
  }

  return { env, app, workspace, vault, fileSet, storage, notices, leaves, makeLeaf, open, viewModule, changes, ChangesView, saves: () => layoutSaves };
}

function linearHistory({ path = "Plan.md", editors, start = Date.UTC(2026, 10, 1), gapMinutes = 60, slots = editors.length, head = null }) {
  const commits = [{ sha: sha(1), parents: [], at: start, login: "maint", message: "create", paths: [{ status: "A", path, oldPath: "" }] }];
  editors.forEach((editor, index) => {
    commits.push({ sha: sha(index + 2), parents: [sha(index + 1)], at: start + (index + 1) * gapMinutes * MINUTE_MS, login: editor, message: "edit", paths: [{ status: "M", path, oldPath: path }] });
  });
  const textAt = count => Array.from({ length: slots }, (_, slot) => [`keep ${slot + 1}`, slot < count ? `new ${slot + 1} by ${editors[slot]}` : `old ${slot + 1}`]).flat().join("\n") + "\n";
  return {
    head: head || commits.at(-1).sha,
    commits: () => commits,
    text(spec) {
      const [commit, file] = spec.split(":");
      if (file !== path) return null;
      const index = commits.findIndex(item => item.sha === commit);
      return index < 0 ? null : textAt(index);
    },
  };
}

describe("the changes view", () => {
  it("a late offline edit is new after a merge, even across a rename; an older commit in the same editing session stays seen", async t => {
    const history = linearHistory({ editors: ["alice", "alice"], gapMinutes: 1, head: sha(9) });
    const git = fakeGit(history), h = harness({ files: ["Plan.md"], git });
    const path = "Plan.md", old = "Old.md", at = Date.UTC(2026, 10, 2);
    history.commits()[2].paths = [{ status: "R", oldPath: old, path }];
    git.reachable = async (base, head) => {
      assert.equal(base, sha(2)); assert.equal(head, sha(9));
      return new Set([sha(3), sha(8)]);
    };
    h.changes.markSeen(h.app, "bob", old, at, sha(2));
    h.changes.flushSeen(h.app);
    const view = await h.open({ path, since: at, look: { actor: "bob", at } });
    t.after(async () => { await view.onClose(); h.changes.flushSeen(h.app); });
    assert.deepEqual(view.unseen.map(c => c.head), [sha(3)]);
    assert.deepEqual(view.nodesOf().map(c => c.head), [sha(3)]);
    assert.deepEqual(view.sinceSteps.map(c => c.head), [sha(3)]);
    assert.equal(view.sinceChange.base, sha(2));
    assert.equal(view.sinceChange.oldPath, old);
    assert.equal(view.sinceChange.head, sha(9));
    assert.equal(view.selection().since, true);
    await view.setState({ path, since: at }, {}); await settle();
    assert.equal(view.unseen.length, 0);
  });

  for (const switched of [false, true]) it("Edit history since then " + (switched ? "never marks a different account's history" : "marks only the revision it read, not a pull that landed during the read"), async t => {
    const { createGate } = await import("../../orbit-testkit/gate.mjs");
    const gate = createGate(), hold = gate.faults.hold("noteLog");
    const path = "Plan.md", git = fakeGit(linearHistory({ editors: ["alice"] })), h = harness({ files: [path], git });
    const view = await h.open({ path, since: 0, look: { actor: "bob", at: 0 } });
    t.after(async () => { hold.release(); await view.onClose(); h.changes.flushSeen(h.app); });
    const last = actor => h.changes.lastLook(h.app, actor, path).head;
    assert.equal(last("bob"), sha(2));
    const log = git.noteLog;
    let read;
    git.headSha = sha(3);
    git.noteLog = (p, limit, { rev }) => gate.perform({ op: "noteLog", path: p }, { whole: () => { read = rev; return log(p, limit); } });
    await h.changes.openChanges(h.app, path, { since: 42 });
    await hold.reached;
    const pending = last("bob");
    if (switched) h.app.plugins.plugins["orbit-identity"].api.getActor = () => "carol";
    git.headSha = sha(4);
    hold.release();
    await settle();
    h.changes.flushSeen(h.app);
    assert.equal(pending, sha(2));
    assert.equal(read, sha(3));
    assert.equal(view.since, 42);
    assert.equal(last("bob"), switched ? sha(2) : sha(3));
    assert.equal(last("carol"), undefined);
  });

  it("the net diff reads the merged page under its current name when the newest edit came from the old path", async t => {
    const history = linearHistory({ editors: ["alice", "carol"], head: sha(9) }), git = fakeGit(history);
    const [base, rename, offline] = history.commits(), path = "Plan.md", oldPath = "Old.md";
    base.paths[0].path = oldPath;
    rename.paths = [{ status: "R", oldPath, path }];
    offline.paths = [{ status: "M", path: oldPath, oldPath }];
    offline.parents = [base.sha];
    git.reachable = async () => new Set([offline.sha]);
    history.text = spec => spec === sha(9) + ":" + path ? "merged\n" : spec === rename.sha + ":" + path ? "before\n" : null;
    const h = harness({ files: [path], git });
    const look = { path, head: rename.sha, at: Date.UTC(2026, 10, 2), actor: "bob" };
    const view = await h.open({ path, since: look.at, look });
    t.after(async () => { await view.onClose(); h.changes.flushSeen(h.app); });
    assert.equal(view.sinceChange.path, path);
    assert.equal(view.model.diff.b[0], "merged");
    assert.equal(view.unseen[0].path, oldPath);
  });

  it("a tab restored after a restart is found again after its note moved: openChanges reuses it instead of opening a second tab", async () => {
    const h = harness({ files: ["Docs/Plan.md"], moves: { "Plan.md": "Docs/Plan.md" } });
    const restored = h.makeLeaf({ type: "orbit-changes", state: { path: "Plan.md", since: 5 } });
    h.leaves.push(restored);
    const leaf = await h.changes.openChanges(h.app, "Docs/Plan.md", { since: 7 });
    assert.equal(leaf, restored);
    assert.equal(h.app.newLeaves, 0);
    assert.deepEqual(restored.setCalls.at(-1).state, { path: "Docs/Plan.md", since: 7 });
  });

  it("a moved Changes tab reapplies selection and member filters only to the same history, including the member's last look", async t => {
    const history = linearHistory({ editors: ["alice", "carol"] });
    const reader = () => ({ ...fakeGit(history), reachable: async base => new Set(base === sha(1) ? [sha(2), sha(3)] : [sha(3)]) });
    const h = harness({ files: ["Plan.md"], git: reader() });
    const look = { actor: "bob", path: "Plan.md", at: Date.UTC(2026, 10, 2), head: sha(1) };
    const first = await h.open({ path: look.path, since: look.at, look });
    t.after(() => h.changes.flushSeen(h.app));
    first.setRange("all");
    const key = `${sha(1)}:${sha(2)}:Plan.md`;
    first.pick(key, false);
    first.filter.add("alice");
    const state = first.getState(), transient = first.getEphemeralState();
    assert.deepEqual(state, { path: look.path, since: look.at, look });
    await first.onClose();
    const leaf = h.makeLeaf({ type: "orbit-changes", state });
    const next = leaf.view = new h.ChangesView(leaf);
    let move;
    next.containerEl.onWindowMigrated = fn => { move = fn; return () => { move = null; }; };
    await next.onOpen();
    assert.equal(typeof move, "function");
    t.after(() => next.onClose());
    next.git = reader();
    await next.setState(state, {});
    next.setEphemeralState(transient);
    await settle();
    assert.equal(next.sinceChange?.base, sha(1));
    assert.deepEqual([next.range, next.selected, [...next.filter]], ["all", [key], ["alice"]]);
    await next.setState({ ...state, look: { ...look, head: sha(2) } }, {});
    await settle();
    next.setEphemeralState(transient);
    assert.equal(next.sinceChange?.base, sha(2));
    assert.deepEqual([next.range, next.selected], ["since", ["since"]]);
  });

  it("a change of the language opens the tab once more, because its toolbar and its history keep the words they were drawn with", async t => {
    const h = harness({ files: ["Plan.md"], git: fakeGit(linearHistory({ editors: ["alice"] })) }), view = await h.open({ path: "Plan.md" });
    t.after(() => view.onClose());
    let opened = 0;
    view.leaf.rebuildView = async () => { opened++; };
    h.workspace.trigger("orbit-language:changed", "en");
    await settle();
    assert.equal(opened, 1);
  });

  it("follows its note when the folder that holds it is renamed, and saves the layout", async () => {
    const history = linearHistory({ path: "Projects/Alpha/Plan.md", editors: ["alice"] });
    const h = harness({ files: ["Projects/Alpha/Plan.md"], git: fakeGit(history) });
    const view = await h.open({ path: "Projects/Alpha/Plan.md", since: 0 });
    const saves = h.saves();
    h.vault.trigger("rename", { path: "Projects/Beta", children: [] }, "Projects/Alpha");
    assert.equal(view.path, "Projects/Beta/Plan.md");
    assert.equal(h.saves(), saves + 1);
    h.vault.trigger("rename", { path: "Elsewhere/Other.md" }, "Projects/Other.md");
    assert.equal(view.path, "Projects/Beta/Plan.md");
    await view.onClose();
  });

  it("a restored tab whose note moved before Identity knew the move follows it once the moves arrive", async () => {
    const history = linearHistory({ path: "Docs/Plan.md", editors: ["alice"] });
    const git = fakeGit(history), moves = {};
    const h = harness({ files: ["Docs/Plan.md"], moves, git });
    const view = await h.open({ path: "Plan.md", since: 0 });
    assert.equal(view.path, "Plan.md");
    moves["Plan.md"] = "Docs/Plan.md";
    h.workspace.trigger("orbit-moves:changed");
    await settle();
    assert.equal(view.path, "Docs/Plan.md");
    assert.equal(git.calls.noteLog.at(-1).path, "Docs/Plan.md");
    assert.equal(view.getState().path, "Docs/Plan.md");
    await view.onClose();
  });

  it("the member filter keeps the owners of the newest changes when a selection holds more than 64 changes", async () => {
    const editors = Array.from({ length: 70 }, (_, index) => (index % 2 ? "carol" : "dave"));
    const history = linearHistory({ editors });
    const h = harness({ files: ["Plan.md"], git: fakeGit(history) });
    const view = await h.open({ path: "Plan.md", since: Date.now() });
    view.selected = view.all.filter(change => change.base).map(change => view.all.indexOf(change) >= 0 && `${change.base}:${change.head}:${change.path}`);
    await view.renderSelection();
    await settle();
    const hunks = view.model.diff.hunks;
    assert.equal(hunks.length, 70);
    assert.deepEqual(view.ownersOf(hunks.at(-1)), [editors.at(-1)]);
    assert.deepEqual(view.ownersOf(hunks[0]), [editors[0]]);
    await view.onClose();
  });

  it("the text cache is bounded by bytes, keeps the newest texts and is emptied when the view closes", async () => {
    const history = linearHistory({ editors: ["alice"] });
    const h = harness({ files: ["Plan.md"], git: fakeGit(history) });
    const view = await h.open({ path: "Plan.md", since: 0 });
    const { CHANGES_TEXT_CACHE_BYTES } = h.viewModule;
    const half = "x".repeat(CHANGES_TEXT_CACHE_BYTES / 8);
    view.keepText("a", { before: half, after: half });
    view.keepText("b", { before: half, after: half });
    view.keepText("c", { before: half, after: half });
    assert.ok(view.textCacheBytes <= CHANGES_TEXT_CACHE_BYTES);
    assert.deepEqual([...view.texts.keys()].slice(-2), ["b", "c"]);
    assert.equal(view.texts.has("a"), false);
    view.keepText("huge", { before: "y".repeat(CHANGES_TEXT_CACHE_BYTES), after: "" });
    assert.equal(view.texts.has("huge"), false);
    await view.onClose();
    assert.equal(view.texts.size, 0);
    assert.equal(view.textCacheBytes, 0);
  });

  it("changing the range back after an empty range selects a node again and keeps one row in the tab order", async () => {
    const old = Date.now() - 30 * DAY_MS;
    const history = linearHistory({ editors: ["alice", "carol"], start: old });
    const h = harness({ files: ["Plan.md"], git: fakeGit(history) });
    const view = await h.open({ path: "Plan.md", since: Date.now() });
    assert.equal(view.range, "all");
    view.setRange("week");
    assert.deepEqual(view.selected, []);
    view.setRange("all");
    await settle();
    assert.equal(view.selected.length, 1);
    const rows = [...view.rail.querySelectorAll(".orbit-changes-node-row")];
    assert.ok(rows.length > 0);
    assert.equal(rows.filter(row => row.tabIndex === 0).length, 1);
    assert.equal(view.pane.dataset.loadPhase, "ready");
    assert.ok(view.pane.querySelector(".orbit-changes-caption"));
    await view.onClose();
  });

  it("shows skeletons from the first frame, and keeps the diff on screen without dimming while the next selection loads", async () => {
    let release;
    const history = linearHistory({ editors: ["alice", "carol", "alice"] });
    history.hold = new Promise(resolve => { release = resolve; });
    const h = harness({ files: ["Plan.md"], git: fakeGit(history) });
    const view = await h.open({ path: "Plan.md", since: 0 });
    assert.equal(view.rail.dataset.loadPhase, "loading");
    assert.ok(view.rail.querySelector(".orbit-ui-skeleton"));
    assert.equal(view.pane.dataset.loadPhase, "loading");
    assert.ok(view.pane.querySelector(".orbit-ui-skeleton"));
    release(); history.hold = null;
    await settle();
    assert.equal(view.rail.dataset.loadPhase, "ready");
    assert.equal(view.pane.dataset.loadPhase, "ready");
    const caption = view.pane.querySelector(".orbit-changes-caption");
    assert.ok(caption);
    const other = [...view.rail.querySelectorAll(".orbit-changes-node-row")].find(row => !row.classList.contains("is-selected") && row.dataset.key !== "since");
    let releaseBlobs;
    const blobs = view.git.blobs;
    view.git.blobs = async specs => { await new Promise(resolve => { releaseBlobs = resolve; }); return blobs(specs); };
    view.texts.clear(); view.textCacheBytes = 0;
    view.pick(other.dataset.key);
    await settle(3);
    assert.equal(view.pane.dataset.loadPhase, "refreshing");
    await view.loadComments();
    assert.ok(caption.isConnected, "the first empty comment lookup keeps the displayed diff");
    assert.equal(view.pane.classList.contains("is-busy"), false);
    assert.equal(view.pane.querySelector(".orbit-ui-skeleton"), null);
    releaseBlobs();
    view.git.blobs = blobs;
    await settle();
    assert.equal(view.pane.dataset.loadPhase, "ready");
    const comments = [{ id: "c1", createdAt: view.selection().change.at, body: "Check this" }];
    h.app.plugins.plugins["orbit-identity"].api.comments = { pathThreads: async () => [{ id: "t1", comments }] };
    await view.loadComments();
    assert.ok(view.pane.querySelector(".orbit-changes-comment"));
    comments.length = 0;
    await view.loadComments();
    assert.ok(!view.pane.querySelector(".orbit-changes-comment"));
    await view.onClose();
  });

  it("the history rail explains the commit limit even when a long editing session fills just one row", async t => {
    const history = linearHistory({ editors: Array(300).fill("alice"), gapMinutes: 1, slots: 1 });
    const commits = history.commits();
    history.commits = (path, limit) => commits.slice(-limit);
    const h = harness({ files: ["Plan.md"], git: fakeGit(history) });
    const view = await h.open({ path: "Plan.md", since: 0 });
    t.after(() => view.onClose());
    assert.equal(view.historyLimit, 300);
    assert.equal(view.all.length, 1);
    const note = () => view.rail.querySelector(".orbit-changes-note");
    assert.match(note()?.textContent || "", /300/);
    view.setRange("all");
    assert.equal(view.rail.querySelectorAll(".orbit-changes-note").length, 1);
    commits.splice(0, 2);
    await view.read({ keep: true });
    assert.ok(!note());
  });

  it("a HEAD move that does not touch the note costs one diff limited to the note's names and no new history read", async () => {
    const history = linearHistory({ editors: ["alice", "carol"] });
    const git = fakeGit(history);
    const h = harness({ files: ["Plan.md"], git });
    const view = await h.open({ path: "Plan.md", since: 0 });
    const reads = git.calls.noteLog.length, first = view.head;
    git.headSha = sha(99);
    await view.headMoved();
    assert.equal(git.calls.diff.length, 1);
    assert.deepEqual(git.calls.diff[0], { base: first, head: sha(99), paths: ["Plan.md"] });
    assert.equal(git.calls.noteLog.length, reads);
    assert.equal(view.head, sha(99));
    history.diff = () => [{ status: "M", path: "Plan.md" }];
    git.headSha = sha(100);
    await view.headMoved();
    await settle();
    assert.equal(git.calls.noteLog.length, reads + 1);
    await view.onClose();
  });

  it("a git.head change that names other paths moves the view's head without any Git call, and one that names the note reads it again", async () => {
    const history = linearHistory({ editors: ["alice", "carol"] });
    const git = fakeGit(history);
    const h = harness({ files: ["Plan.md"], git });
    const view = await h.open({ path: "Plan.md", since: 0 });
    const reads = git.calls.noteLog.length, diffs = git.calls.diff.length, before = view.head;
    view.headChanged({ before, after: sha(77), added: ["Other.md"], modified: [], deleted: [], own: false });
    assert.equal(view.head, sha(77));
    assert.equal(git.calls.diff.length, diffs);
    assert.equal(git.calls.noteLog.length, reads);
    view.headChanged({ before: sha(77), after: sha(78), added: [], modified: ["Plan.md"], deleted: [], own: false });
    await settle();
    assert.equal(git.calls.noteLog.length, reads + 1);
    await view.onClose();
  });

  it("the highlight button turns busy through runBusy and is restored when the highlight ends", async () => {
    const history = linearHistory({ editors: ["alice"] });
    const h = harness({ files: [], git: fakeGit(history) });
    const view = await h.open({ path: "Plan.md", since: 0 });
    const button = view.highlightButton;
    const pending = view.highlight();
    assert.ok(button.classList.contains("is-pressed"));
    assert.equal(button.classList.contains("is-loading"), false);
    assert.equal(await pending, false);
    assert.equal(button.classList.contains("is-pressed"), false);
    assert.equal(button.hasAttribute("aria-busy"), false);
    assert.equal(h.notices.length, 1);
    await view.onClose();
  });

  it("a refresh that finds the same history leaves every rail row in place", async () => {
    const history = linearHistory({ editors: ["alice", "carol", "alice"] });
    const git = fakeGit(history);
    const h = harness({ files: ["Plan.md"], git });
    const view = await h.open({ path: "Plan.md", since: 0 });
    const rows = [...view.rail.querySelectorAll(".orbit-changes-node-row")];
    const cells = rows.map(row => row.firstChild);
    await view.read({ keep: true });
    await settle();
    const after = [...view.rail.querySelectorAll(".orbit-changes-node-row")];
    assert.deepEqual(after, rows);
    assert.deepEqual(after.map(row => row.firstChild), cells);
    await view.onClose();
  });

  it("closing the view ends its loads, its HEAD watch and its subscriptions", async () => {
    const history = linearHistory({ editors: ["alice"] });
    const git = fakeGit(history);
    const h = harness({ files: ["Plan.md"], git });
    const view = await h.open({ path: "Plan.md", since: 0 });
    await view.onClose();
    for (const fn of view.cleanups) fn();
    assert.equal(git.disposed, true);
    assert.equal(h.workspace.count("orbit-moves:changed"), 0);
    assert.equal(h.vault.count("rename"), 0);
    assert.equal(view.contentEl.childNodes.length, 0);
  });
});

describe("rules of the changes view", () => {
  it("openChanges looks the note's tab up before it registers the view, so a tab that the registration rebuilds gets no twin", async () => {
    const h = harness({ files: ["Plan.md"] });
    const restored = h.makeLeaf({ type: "orbit-changes", state: { path: "Plan.md", since: 1 } });
    h.leaves.push(restored);
    let rebuilding = false;
    const listed = h.app.workspace.getLeavesOfType;
    h.app.workspace.getLeavesOfType = type => (rebuilding ? [] : listed(type));
    delete h.app.orbitChangesView;
    h.app.viewRegistry = { getViewCreatorByType: () => null, registerView() { rebuilding = true; }, unregisterView() {} };
    const host = { app: h.app, _loaded: true, manifest: { id: "orbit-identity", version: "0.0.9" }, register() {} };
    h.app.plugins.plugins["orbit-identity"] = Object.assign(host, { api: h.app.plugins.plugins["orbit-identity"].api });
    const leaf = await h.changes.openChanges(h.app, "Plan.md");
    assert.equal(rebuilding, true);
    assert.equal(leaf, restored);
    assert.equal(h.app.newLeaves, 0);
  });

  it("the view has no own icon property: Obsidian's View keeps its tab icon under that name", () => {
    const h = harness();
    assert.equal(Object.hasOwn(h.ChangesView.prototype, "icon"), false);
  });

  it("a change from a caller that spans several commits, as a row of one member's consecutive edits does, selects all of them", async () => {
    const history = linearHistory({ editors: ["alice", "carol", "carol"] });
    const h = harness({ files: ["Plan.md"], git: fakeGit(history) });
    const caller = { path: "Plan.md", base: sha(1), head: sha(3), editor: "carol", at: new Date(Date.UTC(2026, 10, 1, 2)).toISOString() };
    const view = await h.open({ path: "Plan.md", since: 0, change: caller });
    assert.equal(view.range, "all");
    assert.deepEqual(view.selected, [`${sha(2)}:${sha(3)}:Plan.md`, `${sha(1)}:${sha(2)}:Plan.md`]);
    await view.onClose();
  });

  it("a row's span whose start is no commit of the note (merges came between) still selects every edit of the row, found by their heads", async () => {
    const history = linearHistory({ editors: ["alice", "carol", "carol"] });
    const h = harness({ files: ["Plan.md"], git: fakeGit(history) });
    const caller = { path: "Plan.md", base: "f".repeat(40), head: sha(3), heads: [sha(2), sha(3)], editor: "carol", at: new Date(Date.UTC(2026, 10, 1, 2)).toISOString() };
    const view = await h.open({ path: "Plan.md", since: 0, change: caller });
    assert.equal(view.range, "all");
    assert.deepEqual(view.selected, [`${sha(2)}:${sha(3)}:Plan.md`, `${sha(1)}:${sha(2)}:Plan.md`]);
    await view.onClose();
  });

  it("a row's span whose first edit sits on a merge still selects every change from its start to its end", async () => {
    const history = linearHistory({ editors: ["alice", "carol", "carol"] });
    history.commits()[2].parents = ["d".repeat(40)];
    const h = harness({ files: ["Plan.md"], git: fakeGit(history) });
    const caller = { path: "Plan.md", base: sha(2), head: sha(4), editor: "carol", at: new Date(Date.UTC(2026, 10, 1, 3)).toISOString() };
    const view = await h.open({ path: "Plan.md", since: 0, change: caller });
    assert.equal(view.range, "all");
    assert.deepEqual(view.selected, [`${sha(3)}:${sha(4)}:Plan.md`, `${"d".repeat(40)}:${sha(3)}:Plan.md`]);
    const fromMerge = { ...caller, base: "d".repeat(40) };
    await view.setState({ path: "Plan.md", since: 0, change: fromMerge }, {});
    await settle();
    assert.deepEqual(view.selected, [`${sha(3)}:${sha(4)}:Plan.md`, `${"d".repeat(40)}:${sha(3)}:Plan.md`], "a span that starts at the merge itself selects the same edits");
    await view.onClose();
  });

  it("a change from a caller is found by its newest commit and selected; one the history lacks is shown as it came", async () => {
    const history = linearHistory({ editors: ["alice", "carol", "alice"] });
    const h = harness({ files: ["Plan.md"], git: fakeGit(history) });
    const caller = { path: "Plan.md", base: "f".repeat(40), head: sha(3), editor: "carol", at: new Date(Date.UTC(2026, 10, 1, 2)).toISOString() };
    const view = await h.open({ path: "Plan.md", since: 0, change: caller });
    assert.equal(view.range, "all");
    assert.deepEqual(view.selected, [`${sha(2)}:${sha(3)}:Plan.md`]);
    const foreign = { path: "Plan.md", base: sha(1), head: "e".repeat(40), editor: "dave", at: new Date(Date.UTC(2026, 10, 1, 5)).toISOString() };
    await view.setState({ path: "Plan.md", since: 0, change: foreign }, {});
    await settle();
    assert.deepEqual(view.selected, [`${sha(1)}:${"e".repeat(40)}:Plan.md`]);
    assert.ok(view.all.some(change => change.extra && change.head === "e".repeat(40)));
    await view.onClose();
  });

  it("a narrow toolbar folds the layout switch first, then the content switch, then the range; the highlight never folds", async () => {
    const history = linearHistory({ editors: ["alice"] });
    const h = harness({ files: ["Plan.md"], git: fakeGit(history) });
    const view = await h.open({ path: "Plan.md", since: 0 });
    assert.deepEqual([view.layoutControl.el.dataset.fold, view.contentControl.el.dataset.fold, view.rangeControl.el.dataset.fold], ["1", "2", "3"]);
    assert.equal(view.highlightButton.dataset.fold, undefined);
    await view.onClose();
  });

  it("a change without a known editor takes part in the member filter under a stand-in", async () => {
    const history = linearHistory({ editors: ["alice", "carol"] });
    const commits = history.commits();
    commits[1].login = null;
    const h = harness({ files: ["Plan.md"], git: fakeGit(history) });
    const view = await h.open({ path: "Plan.md", since: 0 });
    const people = [...view.people.querySelectorAll("[data-login]")].map(node => node.dataset.login);
    assert.deepEqual([...people].sort(), ["\u0000unknown", "carol", "maint"]);
    assert.equal(view.people.hidden, false);
    await view.onClose();
  });
});

describe("the view's code loads with the first view", () => {
  it("changes.js loads without evaluating the view module or Obsidian's view classes", () => {
    const guarded = new Proxy({}, { get(_target, name) { throw new Error(`obsidian.${String(name)} read while changes.js loaded`); } });
    const changes = loadOrbitModule("collab/changes.js", { obsidian: guarded, modules: NODE_MODULES });
    assert.equal(typeof changes.registerChangesView, "function");
    assert.equal(typeof changes.listChanges, "function");
  });

  it("the registered factory builds the class only once and supplies the view type", () => {
    const h = harness();
    let create;
    delete h.app.orbitChangesView;
    h.app.viewRegistry = { registerView(_type, fn) { create = fn; } };
    assert.equal(h.changes.registerChangesView({ app: h.app, register() {} }), true);
    const first = create(h.makeLeaf({})), second = create(h.makeLeaf({}));
    assert.equal(first.getViewType(), "orbit-changes");
    assert.ok(first.constructor === second.constructor);
  });

  it("follows a renamed folder: renamedPath maps the note under it and leaves other paths alone", () => {
    const { renamedPath } = loadOrbitModule("collab/changes-view.js", { obsidian: { ItemView: class {}, Notice: class {}, parseYaml: () => ({}) }, modules: NODE_MODULES });
    assert.equal(renamedPath("A/Plan.md", "B/Plan.md", "A/Plan.md"), "B/Plan.md");
    assert.equal(renamedPath("A/x/Plan.md", "B", "A"), "B/x/Plan.md");
    assert.equal(renamedPath("AB/Plan.md", "C", "A"), "");
    assert.equal(renamedPath("", "B", "A"), "");
  });
});
