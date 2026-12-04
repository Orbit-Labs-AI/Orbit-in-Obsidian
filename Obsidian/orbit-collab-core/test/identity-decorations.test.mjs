import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { renderEnv } from "../../orbit-core/test/helpers/render-dom.mjs";

const require = createRequire(import.meta.url);
const collabDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { loadLocal } = require("./load.cjs");

const A = "Notes/a.md";
const B = "Notes/b.md";
const OTHER = "Notes/c.md";
const KEYS = ["Author", "Owner", "Reviewer"];
const pageText = (owner, reviewers = []) => [
  "---", "Author:", `  - ${owner}`, `Owner: ${owner}`,
  ...(reviewers.length ? ["Reviewer:", ...reviewers.map(login => `  - ${login}`)] : ["Reviewer: []"]),
  "---", "", "Body", "",
].join("\n");

function harness(t) {
  const env = renderEnv();
  const previous = globalThis.MutationObserver;
  globalThis.MutationObserver = env.win.MutationObserver;
  t.after(() => { globalThis.MutationObserver = previous; });
  t.mock.timers.enable({ apis: ["setTimeout"] });
  class MarkdownView {}
  const base = {
    MarkdownView,
    Modal: class { constructor(app) { this.app = app; } },
    EditorSuggest: class { constructor(app) { this.app = app; } },
    setIcon() {},
    moment: Object.assign(() => ({}), { locale: () => "en" }),
  };
  const obsidian = new Proxy(base, { get: (target, key) => (key in target ? target[key] : typeof key === "string" && /^[A-Z]/.test(key) ? class {} : undefined) });
  const { IdentityExtension } = loadLocal(path.join(collabDir, "identity-extension.js"), obsidian);
  const texts = new Map([[A, pageText("alice")], [B, pageText("alice")], [OTHER, pageText("alice")]]);
  const files = new Map([...texts.keys()].map(file => [file, { path: file, extension: "md", basename: path.basename(file, ".md") }]));
  const listeners = new Map();
  const on = (name, fn) => { listeners.set(name, [...(listeners.get(name) || []), fn]); return { name, fn }; };
  const fire = (name, ...args) => { for (const fn of listeners.get(name) || []) fn(...args); };
  const leaves = [];
  const state = { members: [{ id: "alice", label: "Alice" }, { id: "bob", label: "Bob" }], verdict: { ok: true } };
  const app = {
    workspace: { on, offref() {}, trigger: fire, getLeavesOfType: type => (type === "markdown" ? leaves : []), getActiveViewOfType: () => null },
    metadataCache: { on: (name, fn) => on(`metadata:${name}`, fn), offref() {}, getFileCache: () => null },
    vault: { on: () => ({}), offref() {}, getAbstractFileByPath: file => files.get(file) ?? null },
    plugins: { plugins: {}, enabledPlugins: new Set() },
  };
  const plugin = {
    app,
    api: { getMembers: () => state.members },
    getMembers: () => state.members,
    getActor: () => "alice",
    isAdmin: () => false,
    validateNotePath: file => file,
    access: { can: () => state.verdict },
    registerEvent() {},
    registerEditorSuggest() {},
    registerMarkdownPostProcessor() {},
    registerEditorExtension() {},
    notifyError(error) { throw error; },
    workspaceService: { dispose() {} },
  };
  const drawRows = view => {
    const container = view.containerEl.querySelector(".metadata-container");
    container.replaceChildren();
    for (const key of KEYS) {
      const row = env.element("div", { className: "metadata-property", parent: container, attributes: { "data-property-key": key.toLowerCase() } });
      env.element("div", { className: "metadata-property-key", parent: row });
      env.element("div", { className: "multi-select-container", parent: env.element("div", { className: "metadata-property-value", parent: row }) });
    }
  };
  const open = file => {
    const root = env.element("div", { className: "workspace-leaf-content", parent: env.doc.body });
    env.element("div", { className: "view-header-title-container", parent: env.element("div", { className: "view-header", parent: root }) });
    env.element("div", { className: "metadata-container", parent: root });
    const view = Object.assign(new MarkdownView(), { file: files.get(file), containerEl: root, getViewData: () => texts.get(file) });
    drawRows(view);
    leaves.push({ view });
    return view;
  };
  const views = [open(A), open(B)];
  const ext = new IdentityExtension(plugin);
  ext.registerEditor();
  t.after(() => ext.dispose());
  const flush = async () => { for (let step = 0; step < 4; step += 1) await Promise.resolve(); };
  const round = async () => { t.mock.timers.tick(100); await flush(); };
  const calls = [];
  const writes = [];
  const watcher = new env.win.MutationObserver(records => writes.push(...records));
  const watch = () => {
    const decorateView = ext.decorateView;
    ext.decorateView = function (view) { calls.push(view.file.path); return decorateView.call(this, view); };
    for (const view of views) watcher.observe(view.containerEl, { subtree: true, childList: true, attributes: true });
  };
  const takeWrites = view => {
    writes.push(...watcher.takeRecords());
    const taken = writes.filter(record => !view || view.containerEl.contains(record.target) || view.containerEl === record.target);
    for (const record of taken) writes.splice(writes.indexOf(record), 1);
    return taken.map(record => record.attributeName || record.type);
  };
  const control = (view, key) => view.containerEl.querySelector(`.metadata-property[data-property-key="${key}" i] .metadata-property-value > .orbit-author-control`);
  return { env, ext, views, texts, files, fire, state, drawRows, flush, round, calls, watch, takeWrites, control };
}

test("one page's change decorates that page once and leaves the other open pages untouched", async t => {
  const h = harness(t);
  await h.round();
  for (const view of h.views) for (const key of KEYS) assert.ok(h.control(view, key), `${view.file.path} has no ${key} control`);
  h.watch();
  h.texts.set(A, pageText("alice", ["bob"]));
  h.drawRows(h.views[0]);
  await h.flush();
  assert.equal(h.control(h.views[0], "Reviewer").querySelectorAll(".orbit-author-chip").length, 1);
  h.takeWrites(h.views[0]);
  h.fire("metadata:changed", h.files.get(A));
  h.fire("orbit-workspace:changed", { revision: 2 });
  await h.round();
  assert.deepEqual(h.calls, [A]);
  assert.deepEqual(h.takeWrites(h.views[0]), []);
  assert.deepEqual(h.takeWrites(h.views[1]), []);
});

test("events that do not change what the identity fields show decorate nothing and write nothing", async t => {
  const h = harness(t);
  await h.round();
  h.watch();
  h.fire("layout-change");
  h.fire("file-open", h.files.get(A));
  h.fire("metadata:changed", h.files.get(OTHER));
  h.fire("orbit-workspace:changed", { revision: 2 });
  h.fire("orbit-collab:changed", { keys: [], places: [] });
  await h.round();
  h.ext.decorate();
  await h.flush();
  assert.deepEqual(h.calls, []);
  assert.deepEqual(h.takeWrites(), []);
});

test("a decoration whose result equals what is drawn writes nothing to the DOM", async t => {
  const h = harness(t);
  await h.round();
  h.watch();
  for (const view of h.views) h.ext.decorateView(view);
  await h.flush();
  assert.equal(h.calls.length, 2);
  assert.deepEqual(h.takeWrites(), []);
});

test("a change of the access rules or of the roster draws every open page again", async t => {
  const h = harness(t);
  await h.round();
  assert.ok(h.control(h.views[0], "Author").querySelector(".orbit-author-remove"));
  h.watch();
  h.state.verdict = { ok: false, enforced: true, reason: "rule" };
  h.fire("orbit-access:changed");
  await h.round();
  assert.deepEqual([...h.calls].sort(), [A, B]);
  for (const view of h.views) assert.equal(view.containerEl.querySelectorAll(".orbit-author-remove").length, 0);
  h.calls.length = 0;
  h.state.members = [...h.state.members, { id: "carol", label: "Carol" }];
  h.fire("orbit-identity:changed");
  await h.round();
  assert.deepEqual([...h.calls].sort(), [A, B]);
});
