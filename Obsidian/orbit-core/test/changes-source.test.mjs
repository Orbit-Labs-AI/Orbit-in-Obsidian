import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

import { createEnvironment, loadOrbitModule } from "./helpers/kit-dom.mjs";

const require = createRequire(import.meta.url);
const settle = async (turns = 16) => { for (let turn = 0; turn < turns; turn++) await new Promise(resolve => setImmediate(resolve)); };
const NOTE = "Notes/Plan.md";

it("a version over the size limit on either side is not shown as an addition or deletion", async () => {
  const { readChange } = require("../collab/changes.js");
  const change = { base: "a".repeat(40), head: "b".repeat(40), path: NOTE };
  const read = (before, after) => readChange(null, change, { git: {
    async blobs([a, b]) { return new Map([[a, before], [b, after]]); },
  } });
  const small = { text: "a line\n" }, large = { tooLarge: true };
  await assert.rejects(read(small, large), /1 MiB/);
  await assert.rejects(read(large, small), /1 MiB/);
  assert.equal((await read(small, { missing: true })).after, null);
});

function hub() {
  const handlers = new Map();
  return {
    on(name, fn) { const ref = { name, fn }; if (!handlers.has(name)) handlers.set(name, new Set()); handlers.get(name).add(ref); return ref; },
    offref(ref) { handlers.get(ref?.name)?.delete(ref); },
    trigger(name, ...args) { for (const ref of [...(handlers.get(name) || [])]) ref.fn(...args); },
  };
}

function setup({ source = null, lanes = undefined } = {}) {
  const env = createEnvironment();
  env.win.IntersectionObserver ||= class { observe() {} unobserve() {} disconnect() {} };
  const processCalls = [];
  const childProcess = { execFile: (...args) => { processCalls.push(["execFile", args[0]]); throw new Error("no process in this test"); }, spawn: (...args) => { processCalls.push(["spawn", args[0]]); throw new Error("no process in this test"); } };
  const modules = { "node:child_process": childProcess, "node:fs": require("node:fs"), "node:path": require("node:path"), "node:string_decoder": require("node:string_decoder"), "node:crypto": require("node:crypto") };
  const storage = new Map(), workspace = hub(), vault = hub();
  const app = {
    workspace: Object.assign(workspace, { getLeavesOfType: () => [], requestSaveLayout() {}, onLayoutReady() {}, getLeaf() { return null; }, revealLeaf: async () => {} }),
    vault: Object.assign(vault, { getAbstractFileByPath: path => (path === NOTE ? { path } : null), adapter: { getBasePath: () => "/orbit-test-vault" }, cachedRead: async () => "" }),
    loadLocalStorage: key => (storage.has(key) ? storage.get(key) : null),
    saveLocalStorage: (key, value) => { storage.set(key, value); },
    plugins: { plugins: {} },
    viewRegistry: { getViewCreatorByType: () => null, registerView() {}, unregisterView() {} },
  };
  class Component {
    constructor() { this.cleanups = []; }
    register(fn) { this.cleanups.push(fn); }
    registerEvent(ref) { this.cleanups.push(() => (ref.name === "rename" || ref.name === "modify" ? vault : workspace).offref(ref)); }
  }
  class ItemView extends Component {
    constructor(leaf) { super(); this.leaf = leaf; this.app = app; this.containerEl = env.doc.createElement("div"); this.contentEl = env.doc.createElement("div"); this.containerEl.appendChild(this.contentEl); env.doc.body.appendChild(this.containerEl); }
    async setState() {}
  }
  const notices = [];
  const obsidian = { ItemView, Notice: class { constructor(text) { notices.push(text); } }, parseYaml: () => ({}) };
  const capabilities = loadOrbitModule("runtime/capabilities.js", { obsidian, modules });
  const capability = {};
  if (source) Object.assign(capability, source);
  if (lanes !== undefined) capability.lanes = lanes;
  if (Object.keys(capability).length) capabilities.registerCapabilities(app, { mode: "personal", providerId: "orbit-personal", capabilities: { changes: capability } });
  const { changesViewClass } = loadOrbitModule("collab/changes-view.js", { obsidian, modules });
  const ChangesView = changesViewClass(loadOrbitModule("collab/changes.js", { obsidian, modules }));
  async function open(path = NOTE) {
    const leaf = { app, view: null, getViewState: () => ({ type: "orbit-changes", state: { path } }), async setViewState() {}, updateHeader() {} };
    const view = new ChangesView(leaf);
    leaf.view = view;
    await view.onOpen();
    await view.setState({ path }, {});
    for (let round = 0; round < 4; round++) { await settle(); env.tick(500); }
    return view;
  }
  return { env, app, open, processCalls, notices, settle };
}

function stubSource(changes, texts, { state = null, notes = [] } = {}) {
  const calls = { history: [], texts: 0, read: 0, disposed: 0, opened: 0 };
  const session = {
    async history(path, { limit }) { calls.history.push({ path, limit }); return { changes, full: false, revision: "r1", state, notes }; },
    async texts(list) { calls.texts++; return new Map(list.map(change => [change, texts[change.head]]).filter(([, pair]) => pair)); },
    async read(change) { calls.read++; return { ...texts[change.head], oldPath: change.path }; },
    dispose() { calls.disposed++; },
  };
  return { calls, source: { open: async () => { calls.opened++; return session; }, valid: change => typeof change?.head === "string" && change.head.includes(":"), empty: (host, value) => { calls.empty = value; host.appendChild(host.ownerDocument.createElement("p")).className = "stub-empty"; }, failed: () => "The history could not be read." } };
}

const LANES = Object.freeze({
  title: () => "Sources",
  name: editor => ({ git: "Git", sync: "Obsidian Sync" })[editor] || editor,
  only: name => `Only ${name}`,
  render: (parent, editor) => { const node = parent.ownerDocument.createElement("span"); node.className = "stub-lane"; node.dataset.lane = editor; parent.appendChild(node); return node; },
  none: () => ({ icon: "filter", text: "No changes from the chosen sources here." }),
  hue: () => 120,
  author() {},
});

describe("the changes view with a history source of the edition", () => {
  it("reads the history, the texts and the lanes from the registered source and never starts Git", async () => {
    const changes = [
      { path: NOTE, oldPath: NOTE, base: "sync:2", head: "sync:3", editor: "sync", at: "2026-12-02T10:00:00.000Z", firstAt: "2026-12-02T10:00:00.000Z", commits: 1 },
      { path: NOTE, oldPath: "", base: "", head: "git:a", editor: "git", at: "2026-12-01T10:00:00.000Z", firstAt: "2026-12-01T10:00:00.000Z", commits: 1 },
    ];
    const texts = { "sync:3": { before: "one\n", after: "one\ntwo\n" }, "git:a": { before: "", after: "one\n" } };
    const stub = stubSource(changes, texts);
    const { open, processCalls } = setup({ source: stub.source, lanes: LANES });
    const view = await open();
    assert.equal(stub.calls.opened, 1);
    assert.deepEqual(stub.calls.history.map(call => call.path), [NOTE]);
    assert.ok(stub.calls.texts >= 1, "the facts of the rows come from the source");
    assert.deepEqual(processCalls, []);
    assert.equal(view.git, null);
    const rows = [...view.rail.querySelectorAll(".orbit-changes-node-row")].filter(row => row.dataset.key !== "since");
    assert.equal(rows.length, 2);
    assert.deepEqual(rows.map(row => row.dataset.editor), ["sync", "git"]);
    assert.ok(rows[0].textContent.includes("Obsidian Sync"));
    assert.equal(view.people.hidden, false);
    assert.equal(view.people.getAttribute("aria-label"), "Sources");
    assert.deepEqual([...view.people.querySelectorAll(".stub-lane")].map(node => node.dataset.lane).sort(), ["git", "sync"]);
    await view.onClose();
    assert.equal(stub.calls.disposed, 1);
  });

  it("paints the counts of a change that is also the only change since the last look into both rows", async () => {
    const changes = [{ path: NOTE, oldPath: NOTE, base: "git:a", head: "working:5", editor: "working", at: "2026-12-02T10:00:00.000Z", firstAt: "2026-12-02T10:00:00.000Z", commits: 0 }];
    const stub = stubSource(changes, { "working:5": { before: "one\n", after: "one\ntwo\n" } });
    const { open } = setup({ source: stub.source, lanes: LANES });
    const view = await open();
    const rows = [...view.rail.querySelectorAll(".orbit-changes-node-row")];
    assert.deepEqual(rows.map(row => row.dataset.key === "since" ? "since" : "change"), ["since", "change"]);
    for (const row of rows) assert.ok(row.querySelector(".orbit-changes-stats .is-added")?.textContent === "+1", `${row.dataset.key} shows its counts`);
    await view.onClose();
  });

  it("asks the source, never Git, for the versions that comments were written on", async () => {
    const changes = [{ path: NOTE, oldPath: NOTE, base: "", head: "git:a", editor: "git", at: "2026-12-01T10:00:00.000Z", firstAt: "2026-12-01T10:00:00.000Z", commits: 1 }];
    const stub = stubSource(changes, { "git:a": { before: "", after: "one\n" } });
    const asked = [];
    stub.source.threads = async () => [{ id: "t1", comments: [{ id: "c1", body: "Why?", createdAt: "2026-12-01T11:00:00.000Z", origin: { recorded: true, at: "2026-12-01T11:00:00.000Z", version: { hash: "h", blob: "b1" } } }] }];
    const open = stub.source.open;
    stub.source.open = async (...args) => { const session = await open(...args); session.versions = async ordered => { asked.push(ordered.length); return new Map([["b1", ordered[0]]]); }; return session; };
    const { open: openView, processCalls, env } = setup({ source: stub.source, lanes: LANES });
    const view = await openView();
    await new Promise(resolve => setTimeout(resolve, 250));
    for (let round = 0; round < 4; round++) { await settle(); env.tick(300); }
    assert.deepEqual(processCalls, []);
    assert.ok(asked.length >= 1);
    assert.equal([...view.versionComments.values()].flat().length, 1);
    await view.onClose();
  });

  it("shows the source's own empty state and its notes", async () => {
    const stub = stubSource([], {}, { state: { git: "no-repository" } });
    const { open } = setup({ source: stub.source, lanes: LANES });
    const view = await open();
    assert.deepEqual(stub.calls.empty, { git: "no-repository" });
    assert.ok(view.pane.querySelector(".stub-empty"));
    await view.onClose();
  });

  it("names editors as they are and offers no people filter without lanes", async () => {
    const changes = [
      { path: NOTE, oldPath: NOTE, base: "sync:1", head: "sync:2", editor: "sync", at: "2026-12-02T10:00:00.000Z", firstAt: "2026-12-02T10:00:00.000Z", commits: 1 },
      { path: NOTE, oldPath: NOTE, base: "", head: "git:b", editor: "git", at: "2026-12-01T10:00:00.000Z", firstAt: "2026-12-01T10:00:00.000Z", commits: 1 },
    ];
    const stub = stubSource(changes, { "sync:2": { before: "a\n", after: "b\n" }, "git:b": { before: "", after: "a\n" } });
    const { open } = setup({ source: stub.source });
    const view = await open();
    assert.equal(view.people.hidden, true);
    assert.ok([...view.rail.querySelectorAll(".orbit-changes-node-row")].find(row => row.dataset.key !== "since").textContent.includes("sync"));
    await view.onClose();
  });

  it("asks the source whether a change is valid and reads it through the source to highlight it", async () => {
    const { open, app } = setup({ source: stubSource([], {}).source, lanes: LANES });
    const view = await open();
    const changes = loadOrbitModule("collab/changes.js", { obsidian: { Notice: class {} }, modules: { "node:child_process": {}, "node:fs": require("node:fs"), "node:path": require("node:path"), "node:string_decoder": require("node:string_decoder"), "node:crypto": require("node:crypto") } });
    const reads = [];
    const read = async change => { reads.push(change.head); return { before: "a\n", after: "a\nb\n" }; };
    const change = { path: NOTE, oldPath: NOTE, base: "sync:1", head: "sync:2", editor: "sync", at: "2026-12-02T10:00:00.000Z" };
    assert.equal(await changes.revealChange(app, change, { path: NOTE, valid: () => false, read }), false);
    assert.deepEqual(reads, []);
    await changes.revealChange(app, change, { path: NOTE, valid: () => true, read });
    assert.deepEqual(reads, ["sync:2"]);
    await view.onClose();
  });
});
