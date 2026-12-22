"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { loadLocal, createSandbox } = require("../../../orbit-collab-core/test/load.cjs");
const { describeApp, describeDocument, describeElement, describeHost, printsAs } = require("../../../orbit-testkit/print.mjs");

const SOURCE_DIR = path.resolve(__dirname, "../../src");
const RUNTIME_HOST = pathToFileURL(path.resolve(__dirname, "../../../orbit-core/test/helpers/runtime-host.mjs")).href;
const VAULT_ROOT = "/synthetic/identity-vault";

class Element {
  constructor(options = {}, doc = null) {
    this.children = [];
    this.dataset = {};
    this.attributes = {};
    this.handlers = {};
    this.className = options.cls || "";
    this.text = options.text || "";
    this.hidden = false;
    this.disabled = false;
    this.style = { setProperty() {} };
    this.ownerDocument = doc || printsAs({ createElement: () => new Element() }, describeDocument);
    const element = this;
    this.classList = {
      add(...names) { element.className = [...new Set(`${element.className} ${names.join(" ")}`.trim().split(/\s+/))].join(" "); },
      remove(...names) { element.className = element.className.split(/\s+/).filter(name => name && !names.includes(name)).join(" "); },
      contains(name) { return element.className.split(/\s+/).includes(name); },
      toggle(name, force) { const on = force === undefined ? !this.contains(name) : Boolean(force); if (on) this.add(name); else this.remove(name); return on; },
    };
  }
  appendChild(node) { this.children.push(node); return node; }
  addClass(...names) { this.classList.add(...names); }
  setAttribute(key, value) { this.attributes[key] = String(value); }
  getAttribute(key) { return Object.hasOwn(this.attributes, key) ? this.attributes[key] : null; }
  removeAttribute(key) { delete this.attributes[key]; }
  setText(text) { this.text = text; }
  empty() { this.children = []; this.text = ""; }
  replaceChildren(...nodes) { this.children = [...nodes]; this.text = ""; }
  remove() { this.removed = true; }
  focus() {}
  addEventListener(name, handler) { this.handlers[name] = handler; }
  removeEventListener(name) { delete this.handlers[name]; }
  querySelector() { return null; }
  querySelectorAll() { return []; }
  createEl(tag, options) { const element = new Element(options, this.ownerDocument); element.tag = tag; this.children.push(element); return element; }
  createDiv(options) { return this.createEl("div", options); }
  createSpan(options) { return this.createEl("span", options); }
}
printsAs(Element, describeElement);

class TFile {
  constructor(filePath, stat = { mtime: 1000, size: 10 }) {
    this.path = filePath;
    this.name = filePath.split("/").at(-1);
    this.extension = this.name.includes(".") ? this.name.split(".").at(-1) : "";
    this.stat = stat;
  }
}

class TFolder {
  constructor(folderPath, children = []) {
    this.path = folderPath;
    this.name = folderPath.split("/").at(-1);
    this.children = children;
  }
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}

function obsidianModule(state) {
  class Plugin {
    constructor() { this.cleanups = []; this.commands = new Map(); this.statusItems = []; }
    register(cleanup) { this.cleanups.push(cleanup); }
    registerEvent(ref) { this.cleanups.push(() => ref?.offref?.()); }
    registerDomEvent(element, name, handler) { element.addEventListener(name, handler); this.cleanups.push(() => element.removeEventListener(name, handler)); }
    registerInterval(id) { this.cleanups.push(() => clearInterval(id)); }
    registerMarkdownCodeBlockProcessor() {}
    registerMarkdownPostProcessor() {}
    registerEditorExtension() {}
    registerEditorSuggest() {}
    addCommand(command) { this.commands.set(command.id, command); }
    addStatusBarItem() { const element = new Element(); this.statusItems.push(element); return element; }
    addSettingTab(tab) { this.settingTab = tab; }
    async loadData() { if (state.loadDataGate) await state.loadDataGate; return { language: "en", ...state.settings }; }
    async saveData(data) { state.settingsWrites.push(data); }
    unload() { this.onunload(); for (const cleanup of this.cleanups.splice(0)) cleanup(); }
  }
  class Modal {
    constructor(app) { this.app = app; this.contentEl = new Element(); this.modalEl = new Element(); this.titleEl = new Element(); }
    open() { state.modals.push(this); this.onOpen(); }
    close() { this.onClose(); }
  }
  class PluginSettingTab { constructor(app) { this.app = app; this.containerEl = new Element(); } }
  class Notice {
    constructor(message, duration) { this.hidden = false; state.notices.push(message); if (duration === 0) state.lasting.push(this); }
    hide() { this.hidden = true; }
    setMessage() {}
  }
  return {
    Plugin, Modal, PluginSettingTab, Notice, TFile, TFolder,
    Setting: class { constructor() { this.settingEl = new Element(); this.controlEl = new Element(); this.infoEl = new Element(); this.descEl = new Element(); } setName() { return this; } setDesc() { return this; } setHeading() { return this; } addText() { return this; } addToggle() { return this; } addDropdown() { return this; } addSlider() { return this; } addTextArea() { return this; } },
    MarkdownView: class {}, EditorSuggest: class {}, FuzzySuggestModal: class {}, AbstractInputSuggest: class {},
    setIcon() {}, parseYaml: () => ({}), stringifyYaml: () => "",
  };
}

function fakeServices(state, { RealJournal }) {
  class Journal {
    constructor(config) {
      new RealJournal(config);
      this.config = config; this.records = new Map(); this.revisionValue = 0; state.journal = this;
    }
    async refresh(spec) {
      state.journalRefreshes.push(spec === undefined ? null : spec);
      if (state.journalHook) await state.journalHook(spec);
    }
    storeChanged(paths) {
      state.storeChanges.push(Array.isArray(paths) ? [...paths] : null);
      return !Array.isArray(paths) || paths.some(item => !state.heldPaths.has(item));
    }
    warming(keys) { state.warmings.push(keys); return state.warmingBatch || Promise.resolve(true); }
    list(kind) { return [...this.records.values()].filter(record => record.kind === kind); }
    get(kind, id) { return this.records.get(`${kind}/${id}`) || null; }
    errors() { return state.journalErrors; }
    revision() { return this.revisionValue; }
    notices() { return []; }
    capacity() { return { active: 0, limit: 50000, warning: "" }; }
    async dispose() {}
  }
  class WorkspaceService {
    constructor(plugin) {
      this.plugin = plugin; this.roster = []; this.records = new Map(); this.recordsRevision = 0; this.persistenceIssue = "";
      this.scope = { version: 1, rosterSource: "", watchedFolders: [""], excludedFolders: [] }; this.personalPaths = new Set();
      this.published = deferred(); state.workspace = this;
    }
    get size() { return this.records.size; }
    list() { return [...this.records.values()]; }
    get(id) { return this.records.get(id) || null; }
    has(id) { return this.records.has(id); }
    whenPublished() { return this.published.promise; }
    allowedSource(sourcePath) { state.calls.push(`workspace.allowedSource:${sourcePath}`); return false; }
    async loadScope() { state.calls.push("workspace.loadScope"); if (state.scopeFailure) throw new Error(state.scopeFailure); }
    async scan() { state.calls.push("workspace.scan"); }
    async syncDiscussionProjections() { state.calls.push("workspace.projections"); }
    forgetBaseline() { state.calls.push("workspace.forgetBaseline"); }
    schedule() {}
    quarantined() { return []; }
    dispose() {}
  }
  class IdentityExtension {
    constructor(plugin) { this.plugin = plugin; this.ready = false; this.memberFolders = {}; this.failed = new Set(); state.extension = this; }
    registerEditor() { state.calls.push("extension.registerEditor"); }
    async start() {
      state.calls.push("extension.start");
      if (this.plugin.settingsTrusted === false) throw new Error("Repair local exclusion settings and reload Identity before automatic collaboration starts.");
      await this.stage("journal", () => this.plugin.refresh({ identity: !this.plugin.identityAttempted }));
    }
    async resume() {
      state.calls.push("extension.resume");
      if (this.failed.has("journal")) await this.stage("journal", () => { if (this.plugin.journalError) throw new Error(this.plugin.journalError); });
    }
    async stage(name, work) {
      try { await work(); this.failed.delete(name); if (name === "journal") this.ready = true; }
      catch { this.failed.add(name); }
    }
    async join() {}
    foldersStale() { return false; }
    dispose() { if (state.extensionDisposeFailure) throw new Error(state.extensionDisposeFailure); }
    planText(text) { return text; }
    sectionOf() { return "human"; }
  }
  class ReminderService {
    constructor() { this.started = false; state.reminders = this; }
    async start() { state.calls.push("reminders.start"); if (state.remindersGate) await state.remindersGate; this.started = true; }
    list() { if (!this.started) throw Object.assign(new Error("Local reminders are not ready."), { notReady: true }); return []; }
    keepAlive() {}
    dispose() {}
    accountStore() { return state.accountStore || null; }
  }
  class PathMoves extends require("../../../orbit-collab-core/path-moves").PathMoves {
    constructor(options) { super({ ...options, index: null }); state.moves = this; }
    async start() { state.calls.push("moves.start"); }
  }
  class DocumentLifecycle {
    async start() { state.calls.push("lifecycle.start"); }
    retry() {}
    status(value) { return { state: "unknown", path: value }; }
    history() { return []; }
    deletedPaths() { return []; }
    layoutSwitched() {}
    dispose() {}
  }
  class ReviewService {
    list() { return []; }
  }
  return { Journal, WorkspaceService, IdentityExtension, ReminderService, PathMoves, DocumentLifecycle, ReviewService };
}

function memoryVault(state, files) {
  const handlers = new Map();
  const fileMap = new Map(Object.entries(files));
  const folders = new Set([""]);
  const addFolders = filePath => { const parts = filePath.split("/"); for (let index = 1; index < parts.length; index++) folders.add(parts.slice(0, index).join("/")); };
  for (const filePath of fileMap.keys()) addFolders(filePath);
  for (const folder of state.folders) { folders.add(folder); addFolders(`${folder}/x`); }
  const abstract = filePath => {
    if (fileMap.has(filePath)) return new TFile(filePath);
    if (!folders.has(filePath)) return null;
    const prefix = filePath ? `${filePath}/` : "";
    const children = [
      ...[...fileMap.keys()].filter(item => item.startsWith(prefix) && !item.slice(prefix.length).includes("/")).map(item => new TFile(item)),
      ...[...folders].filter(item => item && item.startsWith(prefix) && !item.slice(prefix.length).includes("/")).map(item => new TFolder(item)),
    ];
    return new TFolder(filePath, children);
  };
  return {
    files: fileMap,
    folders,
    handlers,
    configDir: ".obsidian",
    adapter: {
      getBasePath: () => VAULT_ROOT,
      async exists(filePath) { state.io.push(["exists", filePath]); return fileMap.has(filePath) || folders.has(filePath); },
      async read(filePath) { state.io.push(["read", filePath]); if (!fileMap.has(filePath)) throw new Error(`ENOENT ${filePath}`); return fileMap.get(filePath); },
      async write(filePath, text) { state.io.push(["write", filePath]); fileMap.set(filePath, String(text)); addFolders(filePath); },
      async mkdir(folder) { state.io.push(["mkdir", folder]); folders.add(folder); },
      async list(folder) {
        const prefix = folder ? `${folder}/` : "";
        return { files: [...fileMap.keys()].filter(item => item.startsWith(prefix) && !item.slice(prefix.length).includes("/")), folders: [...folders].filter(item => item && item.startsWith(prefix) && !item.slice(prefix.length).includes("/")) };
      },
      async stat(filePath) { return fileMap.has(filePath) ? { type: "file", size: fileMap.get(filePath).length, mtime: 1 } : folders.has(filePath) ? { type: "folder" } : null; },
    },
    async create(filePath, text) {
      if (fileMap.has(filePath)) throw new Error("File already exists.");
      fileMap.set(filePath, String(text));
      addFolders(filePath);
      return new TFile(filePath);
    },
    on(name, handler) {
      const ref = { name, handler, offref: () => handlers.get(name)?.delete(ref) };
      if (!handlers.has(name)) handlers.set(name, new Set());
      handlers.get(name).add(ref);
      return ref;
    },
    offref(ref) { ref?.offref?.(); },
    emit(name, ...args) { for (const ref of [...(handlers.get(name) || [])]) ref.handler(...args); },
    getAbstractFileByPath: abstract,
    getRoot: () => abstract(""),
    getMarkdownFiles: () => [...fileMap.keys()].filter(item => item.endsWith(".md")).map(item => new TFile(item)),
    getAllFolders: () => [...folders].filter(Boolean).map(item => new TFolder(item)),
  };
}

async function createIdentityHost(options = {}) {
  const runtime = await import(RUNTIME_HOST);
  const clock = runtime.createClock();
  const win = runtime.createWindow(clock);
  const windowHandlers = new Map();
  win.document.createDocumentFragment = () => new Element();
  win.setInterval = (callback, delayMs) => {
    const handle = { timer: null };
    const arm = () => { handle.timer = clock.setTimeout(() => { arm(); callback(); }, delayMs); };
    arm();
    return handle;
  };
  win.clearInterval = handle => clock.clearTimeout(handle?.timer);
  win.addEventListener = (name, handler) => { windowHandlers.set(name, handler); };
  win.removeEventListener = name => { windowHandlers.delete(name); };
  const workspace = runtime.createWorkspace(win);
  const state = {
    login: options.login === undefined ? "octocat" : options.login,
    stamp: options.stamp === undefined ? "stamp-1" : options.stamp,
    settings: options.settings || null,
    identityReads: 0, journalRefreshes: [], journalErrors: [], calls: [], io: [], notices: [], lasting: [], modals: [], settingsWrites: [],
    storeChanges: [], heldPaths: new Set(), warmings: [],
    folders: options.folders || [],
    storage: new Map(Object.entries(options.storage || {})),
  };
  const obsidian = obsidianModule(state);
  const { Journal: RealJournal } = loadLocal(path.resolve(SOURCE_DIR, "../../orbit-core/collab/journal.js"), obsidian);
  const services = fakeServices(state, { RealJournal });
  const vault = memoryVault(state, options.files || {});
  workspace.getLeavesOfType = () => [];
  workspace.getActiveFile = () => null;
  workspace.getLeaf = () => ({ async openFile() {} });
  const triggers = [];
  const trigger = workspace.trigger;
  workspace.trigger = (name, ...args) => { triggers.push({ name, args }); trigger(name, ...args); };
  const plugins = options.plugins || { enabledPlugins: new Set(), plugins: {}, manifests: {} };
  const app = {
    appId: "identity-test",
    workspace,
    vault,
    plugins,
    metadataCache: { on: () => ({}), offref() {}, getFileCache: () => null, isUserIgnored: () => false },
    loadLocalStorage: key => state.storage.has(key) ? JSON.parse(state.storage.get(key)) : null,
    saveLocalStorage: (key, value) => { if (value === null || value === undefined) state.storage.delete(key); else state.storage.set(key, JSON.stringify(value)); },
  };
  printsAs(app, describeApp);
  const i18n = loadLocal(path.resolve(SOURCE_DIR, "../../orbit-core/runtime/i18n.js"), obsidian);
  const journalModule = {
    Journal: services.Journal,
    async readIdentity(root) {
      state.identityReads += 1;
      if (state.identityHook) await state.identityHook(root);
      if (state.identityFailure) throw new Error(state.identityFailure);
      return state.login;
    },
  };
  const overrides = {
    "../../orbit-core/runtime/i18n": i18n,
    "../runtime/i18n": i18n,
    "../../orbit-collab-core/i18n": i18n,
    "../../orbit-core/collab/journal": journalModule,
    "../../orbit-collab-core/workspace": { WorkspaceService: services.WorkspaceService },
    "../../orbit-collab-core/identity-extension": { IdentityExtension: services.IdentityExtension },
    "../../orbit-collab-core/reminders": { ReminderService: services.ReminderService, LATE_CATEGORIES: [] },
    "../../orbit-collab-core/path-moves": { PathMoves: services.PathMoves },
    "../../orbit-collab-core/document-lifecycle": { DocumentLifecycle: services.DocumentLifecycle },
    "../../orbit-collab-core/review": { ReviewService: services.ReviewService },
    "../../orbit-core/node/git-config-stamp": { identityStamp: async () => { state.stampReads = (state.stampReads || 0) + 1; if (state.stampFailure) throw new Error(state.stampFailure); return state.stamp; } },
    "../../orbit-collab-core/git-history": { watchHead: ({ onChange }) => { state.headChanged = onChange; return () => { state.headChanged = null; }; }, useGitLogger() {}, GitHistory: class {}, gitBinary: async () => "git" },
  };
  const source = fs.readFileSync(path.join(SOURCE_DIR, "plugin.js"), "utf8");
  const module = { exports: {} };
  const factory = new Function("require", "module", "exports", "window", "document", source);
  const bundle = createSandbox(obsidian, { overrides, globals: { globalThis, setTimeout: win.setTimeout, clearTimeout: win.clearTimeout } });
  const resolve = name => {
    if (name === "obsidian") return obsidian;
    if (Object.hasOwn(overrides, name)) return overrides[name];
    if (name.startsWith("node:")) return require(name);
    if (name.startsWith("../../orbit-collab-core/") || name.startsWith("../../orbit-core/") || /^\.\/[a-z-]+$/.test(name)) {
      return bundle.require(path.resolve(SOURCE_DIR, `${name}.js`));
    }
    return require(name);
  };
  factory(resolve, module, module.exports, win, win.document);
  const PluginClass = module.exports;
  const make = () => {
    const plugin = new PluginClass();
    plugin.app = app;
    plugin.manifest = { id: "orbit-identity", version: "0.0.9" };
    app.plugins.plugins["orbit-identity"] = plugin;
    return plugin;
  };
  const plugin = make();
  const host = {
    clock, win, workspace, app, vault, state, plugin, triggers, windowHandlers, make, services, deferred,
    async settle(steps = 20) { for (let step = 0; step < steps; step++) await clock.advance(0); },
    async layout() { workspace.finishLayout(); await host.settle(); },
    count(name) { return triggers.filter(entry => entry.name === name).length; },
    resolveModule: resolve,
  };
  printsAs(host, describeHost);
  return host;
}

module.exports = { createIdentityHost, Element, TFile, TFolder, deferred, VAULT_ROOT };
