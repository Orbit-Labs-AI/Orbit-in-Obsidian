import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { describeApp, printsAs } from "../../orbit-testkit/print.mjs";

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
export const srcDir = path.resolve(here, "../src");
export const coreDir = path.resolve(here, "../../orbit-core/comments");
const { loadLocal } = require("../../orbit-collab-core/test/load.cjs");
const { documentFixture, Element, Component, host, cm, workspaceFixture } = require("../../orbit-collab-core/test/comment-dom.cjs");
if (!("nodeType" in Element.prototype)) Object.defineProperty(Element.prototype, "nodeType", { value: 1 });
export { documentFixture, Component, host, cm, workspaceFixture, loadLocal };

export const tick = () => new Promise(resolve => setImmediate(resolve));

export function liveEditorStub() {
  const editors = [];
  return {
    editors,
    module: {
      SUBMIT_SHORTCUT: "Mod+Enter",
      createLiveEditor(_app, parent, options) {
        const el = parent.ownerDocument.createElement("div");
        el.className = options.className || "";
        parent.appendChild(el);
        let value = options.value || "";
        const editor = {
          el, options,
          getValue: () => value,
          type(text) { value = text; options.onChange?.(text); },
          focus() { editor.focused = (editor.focused || 0) + 1; },
          destroy() { editor.destroyed = true; el.remove(); },
        };
        editors.push(editor);
        return editor;
      },
    },
  };
}

export const { ComposeDrafts } = loadLocal(path.join(coreDir, "drafts.js"), host);
export const keptTexts = plugin => [...plugin.composeDrafts.values()].map(draft => draft.text);

export function loadMargin(extraOverrides = {}) {
  const live = liveEditorStub();
  const margin = loadLocal(path.join(coreDir, "margin.js"), host, { overrides: { ...cm, "../ui/live-editor": live.module, ...extraOverrides } });
  return { margin, live };
}

export function topicOf(id, { line = 1, resolved = false, owner = "alice", kind = "range" } = {}) {
  return {
    kind: "document", id, resolved, source: { status: "attached", line },
    comments: [{ id, values: { owner, text: `Note ${id}` }, heads: ["h"], conflicts: {}, history: [{ at: "2026-11-20T10:00:00Z" }] }],
    record: { id, values: { owner, text: `Note ${id}`, anchor: { kind, path: "a.md" } }, history: [{ at: "2026-11-20T10:00:00Z" }] },
  };
}

export function railScene({ topics = [], settings = {}, width = 1400, contentRight = 800, clientWidth = null, posted = null, file = { path: "a.md" } } = {}) {
  const doc = documentFixture(), win = doc.defaultView;
  const { setTimeout: setTimer, clearTimeout: clearTimer } = globalThis;
  win.setTimeout = (fn, ms) => setTimer(fn, ms); win.clearTimeout = handle => clearTimer(handle);
  win.getComputedStyle = () => ({ paddingTop: "0px" });
  const state = { topics, path: "a.md", file, measures: 0 };
  const api = {
    getActor: () => "alice", getMembers: () => [{ id: "alice", label: "Alice" }], admins: () => [],
    comments: { query: () => state.topics, reactions: () => ({ like: 0, dislike: 0 }), canChangeRange: () => false, pendingUndo: () => null },
  };
  const plugin = {
    app: { workspace: workspaceFixture(doc), plugins: { plugins: {} } },
    settings: { marginAutoFold: false, marginWidth: 280, showResolved: false, ...settings },
    rails: new Set(), hasBoard: () => true, composeDrafts: new ComposeDrafts(), drafts: new Map(), coldThreads: () => 0, changesOf: () => null,
    provider: () => api, passageMarkdown: () => "passage",
    run: action => Promise.resolve().then(action),
    posts: [], unsent: [], commentUnsent: capture => { plugin.unsent.push(capture.draft.text); },
    postCapture: (capture, text) => { plugin.posts.push({ capture, text }); return posted ? posted(capture, text) : Promise.resolve({ id: "new-thread" }); },
    railChanged() {},
  };
  const root = doc.createElement("div"); root.style.removeProperty = key => { delete root.style.values[key]; };
  const scroller = doc.createElement("div"); root.appendChild(scroller); doc.body.appendChild(root);
  scroller.clientWidth = clientWidth ?? width; scroller.clientHeight = 700; scroller.scrollTop = 0; scroller.scrollLeft = 0;
  scroller.getBoundingClientRect = () => ({ left: 0, top: 0, right: width, bottom: 700, width, height: 700 });
  const content = { getBoundingClientRect: () => ({ left: 100, right: contentRight, top: 0, bottom: 600 }) };
  const adapter = {
    kind: "editor", scroller, root, path: () => state.path, source: () => ({ file: state.file }), content: () => content, extent: () => content, scale: () => [1, 1],
    ref: () => 40, draftRef: () => 40, setDraft() {}, anchors: items => new Map(items.map(item => [item.id, 40])),
    request() { state.measures++; }, provisional: (id, anchor) => { state.provisional = { id, anchor }; },
  };
  return { doc, win, plugin, api, state, scroller, root, adapter };
}

export function storageApp(doc, extra = {}) {
  const stored = new Map();
  const workspace = workspaceFixture(doc);
  workspace.onLayoutReady = callback => callback();
  workspace.getActiveViewOfType = () => null;
  workspace.trigger = (name, ...args) => { for (const fn of [...(workspace.events.listeners.get(name) || [])]) fn(...args); };
  const app = printsAs({
    stored,
    storageLimit: Infinity,
    document: doc,
    workspace,
    vault: { getConfig: () => "en", adapter: {}, getAbstractFileByPath: () => null, on: () => ({ off() {} }) },
    plugins: { plugins: {} },
    loadLocalStorage: key => (stored.has(key) ? JSON.parse(stored.get(key)) : null),
    saveLocalStorage(key, value) {
      if (!value) { stored.delete(key); return; }
      const text = JSON.stringify(value), others = [...stored].reduce((sum, [name, kept]) => sum + (name === key ? 0 : kept.length), 0);
      if (others + text.length <= app.storageLimit) stored.set(key, text);
    },
    ...extra,
  }, describeApp);
  return app;
}

export function identityStub({ actor = "alice", documents = [], query = () => [], extra = {} } = {}) {
  const calls = { query: 0, registered: 0 };
  const service = { version: 1, healthy: () => true, document: path => documents.find(doc => doc.path === path) || null, query: filters => { calls.query++; return query(filters); }, locationsVersion: 0, location: () => ({ status: "detached" }) };
  const api = {
    version: 1, comments: service, getActor: () => actor, getMembers: () => [], admins: () => [],
    registerCommentsProvider() { calls.registered++; return () => {}; },
    ...extra,
  };
  return { api, service, calls, setActor(next) { actor = next; } };
}

export function loadPlugin(overrides = {}) {
  return loadLocal(path.join(srcDir, "plugin.js"), host, { overrides: { ...cm, ...overrides } });
}

export async function bootPlugin(Plugin, app, { loadData = async () => null, saveData = async () => {} } = {}) {
  const plugin = new Plugin();
  plugin.app = app;
  plugin.manifest = { id: "orbit-comments", version: "0.0.0-test" };
  plugin.addCommand = () => {};
  plugin.registerEditorExtension = () => {};
  plugin.registerView = () => {};
  plugin.registerMarkdownPostProcessor = callback => { plugin.processor = callback; };
  plugin.addSettingTab = () => {};
  plugin.loadData = loadData;
  plugin.saveData = saveData;
  plugin.loaded = true;
  await plugin.onload();
  return plugin;
}
