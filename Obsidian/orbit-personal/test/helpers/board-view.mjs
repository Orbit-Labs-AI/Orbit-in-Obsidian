import { renderEnv } from "../../../orbit-core/test/helpers/render-dom.mjs";
import { memoryApp, recordPlugin } from "./memory-vault.mjs";
import { obsidianStub, requireWithObsidian } from "./obsidian.mjs";

const require = requireWithObsidian(import.meta.url);
const OrbitBoardPlugin = require("../../plugins/orbit-board/src/plugin.js");
const { WorkspaceService } = require("../../plugins/orbit-personal/src/workspace.js");
const { ChoiceService } = require("../../plugins/orbit-personal/src/choice-service.js");
const { VIEW_TYPE } = require("../../plugins/orbit-board/src/ui.js");

export const settle = async (turns = 6) => { for (let i = 0; i < turns; i++) await new Promise(resolve => setImmediate(resolve)); };

export function deferred() {
  let resolve, reject;
  const promise = new Promise((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}

function eventBus() {
  const handlers = new Map();
  return {
    on(name, handler) { const ref = { name, handler }; handlers.set(ref, ref); return ref; },
    offref(ref) { handlers.delete(ref); },
    trigger(name, ...args) { for (const ref of [...handlers.values()]) if (ref.name === name) ref.handler(...args); },
  };
}

function boardDom() {
  const env = renderEnv(), create = env.doc.createElement.bind(env.doc);
  const kept = {
    input: (_node, text) => text.replace(/[\r\n]/g, ""), textarea: (_node, text) => text.replace(/\r\n?/g, "\n"),
    select: (node, text) => (node.children.some(option => option.value === text) ? text : ""),
  };
  env.doc.createElement = tag => {
    const node = create(tag), keep = kept[tag];
    let value = "";
    if (keep) Object.defineProperty(node, "value", { configurable: true, get: () => value, set: next => { value = keep(node, String(next ?? "")); } });
    return node;
  };
  const proto = Object.getPrototypeOf(env.doc.createElement("div"));
  if (typeof proto.prepend !== "function") proto.prepend = function (child) { return this.insertBefore(child, this.firstChild ?? null); };
  return env;
}

export async function boardApp({ files = {} } = {}) {
  const env = boardDom(), app = memoryApp(), bus = eventBus(), leaves = [], storage = new Map(), opened = [];
  for (const [path, text] of Object.entries(files)) app.put(path, text);
  const vaultBus = eventBus();
  Object.assign(app.vault, { on: vaultBus.on, offref: vaultBus.offref, trigger: vaultBus.trigger, getName: () => "Vault" });
  Object.assign(app, { loadLocalStorage: key => storage.get(key) ?? null, saveLocalStorage: (key, value) => { storage.set(key, value); } });
  Object.assign(app.workspace, {
    on: bus.on, offref: bus.offref, trigger: bus.trigger,
    getLeavesOfType: type => leaves.filter(leaf => leaf.view?.getViewType?.() === type),
    getActiveViewOfType: () => null,
    getLeaf: () => ({ setViewState: async () => {}, openFile: async file => { opened.push(file.path); } }),
    revealLeaf: async () => {},
  });
  const record = recordPlugin(app), workspace = new WorkspaceService(record), choices = new ChoiceService(record);
  await workspace.start();
  await choices.start();
  const service = { ready: true };
  const api = {
    version: 1, workspace, choices,
    ready: () => service.ready, errors: () => [], refresh: async () => {}, settle: async () => {},
    preferences: () => ({ language: "en" }),
    get: (kind, id) => (kind === "task" ? workspace.get(id) : choices.get(id)),
    list: kind => (kind === "task" ? workspace.list() : choices.list()),
    request: async ({ operation, ...args }) => { if (operation === "scope.set") return workspace.configure(args); throw new Error(operation); },
  };
  app.plugins = { plugins: { "orbit-personal": { api } } };
  const plugin = new OrbitBoardPlugin(app, { id: "orbit-board", version: "0.0.0" });
  Object.assign(plugin, {
    registerView(_type, create) { this.createView = create; }, addRibbonIcon() {}, addCommand() {}, registerObsidianProtocolHandler() {},
    registerEvent(ref) { this.register(() => { app.workspace.offref(ref); app.vault.offref(ref); }); },
  });
  await plugin.onload();
  const notices = obsidianStub.notices;
  notices.length = 0;
  const views = [];
  async function openView(container = {}) {
    const containerEl = Object.assign(env.element("div", { parent: env.doc.body }), container), contentEl = env.element("div", { parent: containerEl });
    const leaf = { app, updateHeader() {}, view: null }, view = plugin.createView(leaf), owned = new Set();
    Object.assign(view, {
      containerEl, contentEl,
      addChild(child) { owned.add(child); child.load?.(); return child; },
      removeChild(child) { owned.delete(child); child.unload?.(); return child; },
    });
    leaf.view = view;
    leaves.push(leaf);
    views.push(view);
    await view.onOpen();
    return view;
  }
  async function closeView(view) {
    view.onClose();
    view.containerEl.remove();
    leaves.splice(leaves.findIndex(leaf => leaf.view === view), 1);
  }
  const draw = async () => { await settle(); plugin.notifySoon?.cancel?.(); for (const cb of [...plugin.subscribers]) cb(); await settle(); };
  const click = node => { node.dispatchEvent(env.event("click", { bubbles: true })); };
  const button = (root, label) => [...root.querySelectorAll("button")].find(node => node.textContent === label || node.getAttribute("aria-label") === label) || null;
  const field = (root, label) => {
    const box = [...root.querySelectorAll(".orbit-ui-field")].find(node => node.querySelector(".orbit-ui-field-label")?.textContent === label);
    return box ? box.children.find(node => !node.classList.contains("orbit-ui-field-label")) : null;
  };
  const type = (node, value) => { node.value = value; node.dispatchEvent(env.event("input", { bubbles: true })); };
  const toasts = () => { env.frame(); return [...env.doc.querySelectorAll(".orbit-ui-toast")]; };
  const dispose = () => {
    for (const view of views) if (view.contentEl.isConnected) view.onClose();
    plugin.onunload();
    workspace.dispose();
    choices.dispose();
  };
  return { env, app, api, service, plugin, workspace, choices, notices, opened, openView, closeView, draw, click, button, field, type, toasts, dispose, VIEW_TYPE };
}
