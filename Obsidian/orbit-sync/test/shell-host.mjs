import { createRequire } from "node:module";
import { createListenerRegistry, createStubDocument } from "../../orbit-collab-core/test/helpers/stub-dom.mjs";
import { describeApp, printsAs } from "../../orbit-testkit/print.mjs";

const require = createRequire(import.meta.url);
const Module = require("node:module");
const originalLoad = Module._load;

export const doc = createStubDocument(createListenerRegistry());
export const notices = [];

const listenersOf = target => target.__listeners || (target.__listeners = new Map());
export const win = {
  setTimeout: (...args) => { const id = setTimeout(...args); id?.unref?.(); return id; },
  clearTimeout: id => clearTimeout(id),
  setInterval: (...args) => { const id = setInterval(...args); id?.unref?.(); return id; },
  clearInterval: id => clearInterval(id),
  addEventListener(name, listener) { const map = listenersOf(win); if (!map.has(name)) map.set(name, new Set()); map.get(name).add(listener); },
  removeEventListener(name, listener) { listenersOf(win).get(name)?.delete(listener); },
  dispatch(name) { for (const listener of [...(listenersOf(win).get(name) || [])]) listener({ type: name }); },
  invokeListeners() {},
  eventParent: () => null,
};
doc.defaultView = win;
globalThis.window = win;
globalThis.document = doc;

class Events {
  constructor() { this.handlers = new Map(); this.triggered = []; }
  on(name, handler) { if (!this.handlers.has(name)) this.handlers.set(name, new Set()); const ref = { name, handler }; this.handlers.get(name).add(ref); return ref; }
  offref(ref) { this.handlers.get(ref?.name)?.delete(ref); }
  trigger(name, ...args) { this.triggered.push({ name, args }); for (const ref of [...(this.handlers.get(name) || [])]) ref.handler(...args); }
}

const decorate = element => {
  element.setText = text => { element.textContent = text; };
  element.empty = () => element.replaceChildren();
  return element;
};

class Modal {
  constructor(app) {
    this.app = app;
    this.modalEl = decorate(doc.createElement("div"));
    this.modalEl.className = "modal";
    this.titleEl = decorate(doc.createElement("div"));
    this.contentEl = decorate(doc.createElement("div"));
    this.modalEl.append(this.titleEl, this.contentEl);
  }
  open() { doc.body.appendChild(this.modalEl); this.onOpen?.(); }
  close() { this.onClose?.(); this.modalEl.remove(); }
}

class Component {
  constructor(parent, tag) { this.el = doc.createElement(tag); parent.appendChild(this.el); this.handlers = []; }
  setValue(value) { this.value = value; return this; }
  getValue() { return this.value; }
  onChange(handler) { this.handlers.push(handler); return this; }
  change(value) { this.value = value; for (const handler of this.handlers) handler(value); }
  setDisabled(disabled) { this.disabled = disabled; return this; }
  setPlaceholder() { return this; }
  setLimits() { return this; }
  setDynamicTooltip() { return this; }
}

class Setting {
  constructor(container) {
    this.settingEl = doc.createElement("div");
    this.nameEl = doc.createElement("div");
    this.descEl = doc.createElement("div");
    this.controlEl = doc.createElement("div");
    this.settingEl.append(this.nameEl, this.descEl, this.controlEl);
    container.appendChild(this.settingEl);
    this.components = [];
    Setting.all.push(this);
  }
  setName(name) { this.nameEl.textContent = name; this.name = name; return this; }
  setDesc(desc) { this.descEl.textContent = desc; return this; }
  setHeading() { return this; }
  add(tag, field, build) { const component = new Component(this.controlEl, tag); component[field] = component.el; this.components.push(component); build(component); return this; }
  addToggle(build) { return this.add("div", "toggleEl", build); }
  addSlider(build) { return this.add("input", "sliderEl", build); }
  addText(build) { return this.add("input", "inputEl", build); }
}
Setting.all = [];

class PluginSettingTab {
  constructor(app, plugin) { this.app = app; this.plugin = plugin; this.containerEl = decorate(doc.createElement("div")); }
}

class Plugin {
  constructor(app, manifest) {
    this.app = app; this.manifest = manifest;
    this.commands = []; this.tabs = []; this.refs = []; this.intervals = []; this.domEvents = []; this.data = null; this.saves = [];
  }
  addStatusBarItem() { const element = doc.createElement("div"); doc.body.appendChild(element); return element; }
  addCommand(command) { this.commands.push(command); return command; }
  addSettingTab(tab) { this.tabs.push(tab); }
  registerEvent(ref) { this.refs.push(ref); }
  registerInterval(id) { this.intervals.push(id); return id; }
  registerDomEvent(target, name, handler, options) { target.addEventListener(name, handler, options); this.domEvents.push({ target, name, handler }); }
  register() {}
  async loadData() { return this.data ? JSON.parse(JSON.stringify(this.data)) : null; }
  async saveData(data) { this.data = JSON.parse(JSON.stringify(data)); this.saves.push(this.data); }
  unloadAll() {
    this.onunload?.();
    for (const id of this.intervals) clearInterval(id);
    for (const { target, name, handler } of this.domEvents) target.removeEventListener(name, handler);
    for (const ref of this.refs) ref?.events?.offref?.(ref);
  }
}

export const obsidian = {
  Plugin, PluginSettingTab, Setting, Modal, Notice: class Notice { constructor(message) { notices.push(String(message)); } },
  MarkdownView: class MarkdownView {}, Platform: { isDesktopApp: true, isWin: false },
  setIcon(element, name) { element.dataset.icon = name; },
  getLanguage: () => "en",
  normalizePath: value => String(value || ""),
  parseYaml: () => ({}),
};

Module._load = function load(request, parent, isMain) {
  if (request === "obsidian") return obsidian;
  return originalLoad.call(this, request, parent, isMain);
};

export const SyncPlugin = require("../src/plugin.js");
export const { changeBus } = require("../../orbit-core/runtime/change-bus");

export function makeApp({ layoutReady = true, files = new Map(), plugins = {} } = {}) {
  const workspace = new Events();
  workspace.layoutReady = layoutReady;
  workspace.onLayoutReady = callback => callback();
  workspace.getLayout = () => ({ left: { type: "split" }, right: { type: "split" }, main: { type: "split", children: [] } });
  workspace.getLeavesOfType = () => [];
  workspace.iterateAllLeaves = () => {};
  workspace.getActiveFile = () => null;
  workspace.getActiveViewOfType = () => null;
  workspace.containerEl = doc.body;
  const vault = new Events();
  vault.configDir = ".obsidian";
  vault.getAbstractFileByPath = () => null;
  vault.adapter = {
    exists: async path => files.has(path),
    read: async path => { if (!files.has(path)) throw Object.assign(new Error(`ENOENT ${path}`), { code: "ENOENT" }); return files.get(path); },
    write: async (path, text) => { files.set(path, text); },
    copy: async (from, to) => { files.set(to, files.get(from)); },
    list: async () => ({ files: [], folders: [] }),
  };
  const storage = new Map();
  return printsAs({
    workspace, vault, files,
    plugins: { plugins, enabledPlugins: new Set(Object.keys(plugins)), manifests: {} },
    loadLocalStorage: key => (storage.has(key) ? storage.get(key) : null),
    saveLocalStorage: (key, value) => { if (value) storage.set(key, value); else storage.delete(key); },
  }, describeApp);
}

export function makeEngine(overrides = {}) {
  const engine = {
    state: { state: "synced", message: "", detail: "", at: 1, ahead: 0, behind: 0, skipped: [], heldDeletes: null, heldAccess: [], heldTotal: 0, accessNotes: [], accessError: null, waitingMerge: [], crossed: [], paused: null, branch: "collab", upstream: "origin/collab", setAside: [] },
    stopped: false, running: null, syncs: [], wakes: [], reconnects: [], hooks: {},
    status() { return { ...this.state, running: Boolean(this.running) }; },
    set(patch) { Object.assign(this.state, patch); this.hooks.onStatus?.(this.status()); },
    sync(reason) { this.syncs.push(reason); return Promise.resolve(this.status()); },
    wake(reason) { this.wakes.push(reason); },
    reconnect(reason) { this.reconnects.push(reason); },
    touch() {}, markDirty() {}, stop() { this.stopped = true; }, retire() { this.stop(); return Promise.resolve(this.running); },
    ...overrides,
  };
  return engine;
}

export async function loadPlugin({ app = makeApp(), manifest = { id: "orbit-sync", dir: ".obsidian/plugins/orbit-sync", version: "test" }, boot = false } = {}) {
  const plugin = new SyncPlugin(app, manifest);
  if (!boot) plugin.boot = async () => {};
  await plugin.onload();
  await new Promise(resolve => setImmediate(resolve));
  return plugin;
}

export function withEngine(plugin, engine = makeEngine()) {
  plugin.engine = engine;
  engine.hooks.onStatus = status => { plugin.render(); plugin.claim?.(status); };
  plugin.claim = () => {};
  plugin.render();
  return engine;
}
