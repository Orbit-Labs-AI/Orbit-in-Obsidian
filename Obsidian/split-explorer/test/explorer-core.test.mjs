import test from "node:test";
import assert from "node:assert/strict";
import { createSandbox } from "../../orbit-testkit/loader.cjs";

const FRAME_KEY = Symbol.for("orbit.frame.v1");
const STARTUP_KEY = Symbol.for("orbit.startup.v1");
const layout = { reads: 0 };
const frames = { reads: [], writes: [] };

globalThis.window = globalThis;
globalThis.document = { body: null };
globalThis[FRAME_KEY] = {
  read(fn) {
    const job = { fn, live: true };
    frames.reads.push(job);
    return () => { job.live = false; };
  },
  write(fn) {
    const job = { fn, live: true };
    frames.writes.push(job);
    return () => { job.live = false; };
  },
  task: async () => {},
  budget: () => 8,
};

function runFrame() {
  const reads = frames.reads.splice(0).filter((job) => job.live);
  const writes = frames.writes.splice(0).filter((job) => job.live);
  for (const job of reads) job.fn();
  for (const job of writes) job.fn();
  return reads.length + writes.length;
}

class TAbstractFile {}
class TFile extends TAbstractFile {}
class TFolder extends TAbstractFile {
  isRoot() { return this.path === "/"; }
}

function loadBundle({ locale = "en" } = {}) {
  const notices = [];
  class Notice {
    constructor(message) { notices.push(typeof message === "string" ? message : "[fragment]"); }
    hide() {}
  }
  class Plugin {
    constructor(app, manifest) {
      this.app = app;
      this.manifest = manifest;
      this.disposers = [];
      this.events = [];
      this.commands = [];
      this.viewTypes = [];
      this.settingTabs = 0;
      this.saved = [];
    }
    register(dispose) { this.disposers.push(dispose); }
    registerEvent(ref) { this.events.push(ref); }
    registerDomEvent(el, type, listener, options) {
      el.addEventListener?.(type, listener, options);
      this.disposers.push(() => el.removeEventListener?.(type, listener, options));
    }
    registerView(type) { this.viewTypes.push(type); }
    addCommand(command) {
      const added = { ...command, id: `orbit-split-explorer:${command.id}`, name: `Orbit Split View: ${command.name}` };
      this.commands.push(added);
      return added;
    }
    addSettingTab() { this.settingTabs += 1; }
    async loadData() { return typeof this.app.loadSettings === "function" ? this.app.loadSettings() : null; }
    async saveData(data) {
      this.saved.push(data);
      await this.app.vault.adapter.write(`${this.app.vault.configDir}/plugins/${this.manifest.id}/data.json`, JSON.stringify(data));
    }
  }
  const obsidian = {
    AbstractInputSuggest: class {},
    FileSystemAdapter: class {},
    FuzzySuggestModal: class {},
    ItemView: class {},
    Menu: class {},
    Modal: class {},
    Notice,
    Plugin,
    PluginSettingTab: class {
      constructor(app, plugin) { this.app = app; this.plugin = plugin; }
    },
    Setting: class {},
    SettingGroup: class {},
    TAbstractFile,
    TFile,
    TFolder,
    debounce: (fn) => {
      const wrapped = (...args) => fn(...args);
      wrapped.cancel = () => {};
      return wrapped;
    },
    moment: { locale: () => locale },
    normalizePath: (path) => path,
    setIcon: () => {},
    setTooltip: () => {},
  };
  const bag = createSandbox(obsidian).source("split-explorer/src/plugin.js").__exports;
  bag.SplitExplorerCorePlugin.bundleClassifier = bag.Classifier;
  return { ...bag, notices };
}

function matchesSimple(el, simple) {
  if (!simple.startsWith(".")) return false;
  return simple.split(".").filter(Boolean).every((name) => el.classList.has(name));
}

function queryAll(root, selector) {
  const found = [];
  for (const part of selector.split(",").map((each) => each.trim())) {
    const direct = part.startsWith(":scope >");
    const simple = direct ? part.slice(":scope >".length).trim() : part;
    const walk = (node) => {
      for (const child of node.children) {
        if (matchesSimple(child, simple) && !found.includes(child)) found.push(child);
        if (!direct) walk(child);
      }
    };
    walk(root);
  }
  return found;
}

function makeEl(cls = "") {
  const el = {
    classList: new Set(String(cls).split(/\s+/).filter(Boolean)),
    children: [],
    parentElement: null,
    dataset: {},
    attributes: {},
    listeners: new Map(),
    styleProps: new Map(),
    text: "",
    textWrites: 0,
    scrollLeft: 0,
    addClass(...names) { for (const name of names) this.classList.add(name); },
    removeClass(...names) { for (const name of names) this.classList.delete(name); },
    toggleClass(name, on) {
      if (on ?? !this.classList.has(name)) this.classList.add(name);
      else this.classList.delete(name);
    },
    hasClass(name) { return this.classList.has(name); },
    setAttribute(key, value) { this.attributes[key] = String(value); },
    getAttribute(key) { return this.attributes[key] ?? null; },
    addEventListener(type, listener) {
      if (!this.listeners.has(type)) this.listeners.set(type, new Set());
      this.listeners.get(type).add(listener);
    },
    removeEventListener(type, listener) { this.listeners.get(type)?.delete(listener); },
    listenerCount() {
      let count = 0;
      for (const set of this.listeners.values()) count += set.size;
      return count;
    },
    createDiv(options = {}) {
      const child = makeEl(options.cls ?? "");
      for (const [key, value] of Object.entries(options.attr ?? {})) child.setAttribute(key, value);
      if (options.text) child.text = options.text;
      return this.appendChild(child);
    },
    createSpan(options) { return this.createDiv(options); },
    createEl(tag, options) { return this.createDiv(options); },
    appendChild(child) {
      child.remove();
      child.parentElement = this;
      this.children.push(child);
      return child;
    },
    insertBefore(child, reference) {
      child.remove();
      child.parentElement = this;
      const at = reference ? this.children.indexOf(reference) : -1;
      if (at < 0) this.children.push(child);
      else this.children.splice(at, 0, child);
      return child;
    },
    remove() {
      if (!this.parentElement) return;
      const siblings = this.parentElement.children;
      siblings.splice(siblings.indexOf(this), 1);
      this.parentElement = null;
    },
    empty() { for (const child of [...this.children]) child.remove(); },
    setText(text) {
      this.text = text;
      this.textWrites += 1;
    },
    get firstChild() { return this.children[0] ?? null; },
    get isConnected() { return true; },
    querySelector(selector) { return queryAll(this, selector)[0] ?? null; },
    querySelectorAll(selector) { return queryAll(this, selector); },
    contains(node) {
      for (let at = node; at; at = at.parentElement) if (at === this) return true;
      return false;
    },
    getBoundingClientRect() {
      layout.reads += 1;
      return { top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0 };
    },
    get scrollWidth() {
      layout.reads += 1;
      return 0;
    },
    get clientWidth() {
      layout.reads += 1;
      return 0;
    },
    style: {
      setProperty(key, value) { el.styleProps.set(key, value); },
      removeProperty(key) { el.styleProps.delete(key); },
      getPropertyValue(key) { return el.styleProps.get(key) ?? ""; },
    },
    isShown() { return true; },
    scrollIntoView() {},
  };
  return el;
}

class ExplorerView {
  constructor(type) {
    this.type = type;
    this.containerEl = makeEl("workspace-leaf-content");
    this.navFileContainerEl = this.containerEl.createDiv({ cls: "nav-files-container" });
    this.tree = { setSearchFilter() {} };
    this.fileItems = {};
  }
  getSortedFolderItems() { return []; }
  onFileOpen() {}
  revealActiveFile() {}
  revealInFolder() {}
  afterCreate() {}
  requestSort() {}
  sort() {}
}

function vaultTree(paths) {
  const root = Object.assign(new TFolder(), { path: "/", name: "", children: [], parent: null });
  const items = new Map([["", root], ["/", root]]);
  const add = (path, folder) => {
    if (items.has(path)) return items.get(path);
    const slash = path.lastIndexOf("/");
    const parent = slash < 0 ? root : add(path.slice(0, slash), true);
    const name = path.slice(slash + 1);
    const item = folder
      ? Object.assign(new TFolder(), { path, name, children: [], parent })
      : Object.assign(new TFile(), { path, name, parent, basename: name.replace(/\.[^.]+$/, ""), extension: name.includes(".") ? name.split(".").pop() : "" });
    parent.children.push(item);
    items.set(path, item);
    return item;
  };
  for (const path of paths) add(path.replace(/\/$/, ""), path.endsWith("/"));
  const all = () => [...new Set(items.values())];
  return { root, get: (path) => items.get(path) ?? null, all };
}

function memoryAdapter(initial = {}) {
  const files = new Map(Object.entries(initial));
  const folders = new Set();
  const calls = { exists: 0, read: 0, write: 0, append: 0, stat: 0, list: 0 };
  const sizeOf = (path) => Buffer.byteLength(files.get(path) ?? "", "utf8");
  return {
    files,
    folders,
    calls,
    onAppend: null,
    async exists(path) {
      calls.exists += 1;
      return files.has(path) || folders.has(path) || [...files.keys()].some((name) => name.startsWith(`${path}/`));
    },
    async read(path) {
      calls.read += 1;
      if (!files.has(path)) throw Object.assign(new Error(`ENOENT: ${path}`), { code: "ENOENT" });
      return files.get(path);
    },
    async process(path, change) {
      const text = change(await this.read(path));
      await this.write(path, text);
      return text;
    },
    async write(path, text) {
      calls.write += 1;
      files.set(path, text);
    },
    async append(path, text) {
      calls.append += 1;
      files.set(path, (files.get(path) ?? "") + text);
      this.onAppend?.(path);
    },
    async stat(path) {
      calls.stat += 1;
      return files.has(path) ? { type: "file", size: sizeOf(path) } : null;
    },
    async list(path) {
      calls.list += 1;
      const prefix = `${path}/`;
      const inside = [...files.keys()].filter((name) => name.startsWith(prefix));
      return {
        files: inside.filter((name) => !name.slice(prefix.length).includes("/")),
        folders: [...new Set(inside.filter((name) => name.slice(prefix.length).includes("/")).map((name) => prefix + name.slice(prefix.length).split("/")[0]))],
      };
    },
    async mkdir(path) { folders.add(path); },
    async remove(path) { files.delete(path); },
  };
}

function fakeStartup() {
  const tasks = [];
  const scheduler = {
    tasks,
    schedule(task, options = {}) {
      let settle;
      const promise = new Promise((resolve, reject) => { settle = { resolve, reject }; });
      promise.catch(() => {});
      const entry = { task, options, settle, ran: false };
      tasks.push(entry);
      options.signal?.addEventListener?.("abort", () => {
        if (entry.ran) return;
        entry.ran = true;
        settle.reject(options.signal.reason);
      }, { once: true });
      return promise;
    },
    async run(priority) {
      for (const entry of tasks) {
        if (entry.ran || entry.options.priority !== priority) continue;
        entry.ran = true;
        try {
          entry.settle.resolve(await entry.task({ signal: null, missed: [] }));
        } catch (error) {
          entry.settle.reject(error);
        }
      }
    },
  };
  return scheduler;
}

function makeApp({ leaves = {}, calls = {}, storage = new Map(), tree = vaultTree(["Alpha/", "Beta/", "Gamma/"]), adapter = memoryAdapter(), settings = null, View = ExplorerView, split = null } = {}) {
  const listeners = new Map();
  const startup = fakeStartup();
  calls.created = calls.created ?? [];
  calls.saveLayout = calls.saveLayout ?? 0;
  calls.layoutReady = calls.layoutReady ?? 0;
  const workspace = {
    layoutReady: true,
    leftSplit: null,
    containerEl: null,
    getLeavesOfType: (type) => [...(leaves[type] ?? [])],
    on(name, fn) {
      if (!listeners.has(name)) listeners.set(name, []);
      listeners.get(name).push(fn);
      return { name, fn };
    },
    trigger(name, ...args) { for (const fn of listeners.get(name) ?? []) fn(...args); },
    onLayoutReady(fn) {
      calls.layoutReady += 1;
      fn();
    },
    getActiveFile: () => null,
    getMostRecentLeaf: () => null,
    setActiveLeaf() {},
    async revealLeaf() {},
    createLeafBySplit(source) {
      const group = { name: `new-${calls.created.length}`, parent: split, children: [], containerEl: makeEl("workspace-tabs") };
      split?.children.push(group);
      const leaf = {
        parent: group,
        view: null,
        detach() {},
        async setViewState({ type }) {
          const view = new View(type);
          view.leaf = leaf;
          leaf.view = view;
          (leaves[type] = leaves[type] ?? []).push(leaf);
        },
      };
      group.children.push(leaf);
      calls.created.push(source);
      return leaf;
    },
    requestSaveLayout() { calls.saveLayout += 1; },
  };
  const app = {
    workspace,
    startup,
    vault: {
      adapter,
      configDir: ".obsidian",
      getRoot: () => tree.root,
      getAbstractFileByPath: (path) => tree.get(path),
      getAllLoadedFiles: () => tree.all(),
      getMarkdownFiles: () => tree.all().filter((item) => item instanceof TFile && item.extension === "md"),
      getFiles: () => tree.all().filter((item) => item instanceof TFile),
      getConfig: () => false,
      on: () => ({}),
      trigger() {},
    },
    metadataCache: { getFileCache: () => ({ frontmatter: {} }), on: () => ({}) },
    viewRegistry: { isExtensionRegistered: () => true, getViewCreatorByType: () => null, on: () => ({}) },
    fileManager: {},
    plugins: { getPlugin: () => null, manifests: {} },
    loadLocalStorage: (key) => (storage.has(key) ? storage.get(key) : null),
    saveLocalStorage: (key, value) => {
      calls.storageWrites = [...(calls.storageWrites ?? []), key];
      if (value === null || value === undefined) storage.delete(key);
      else storage.set(key, value);
    },
    loadSettings: () => settings,
  };
  Object.defineProperty(app, STARTUP_KEY, { value: startup, configurable: true });
  return app;
}

function sidebarFixture({ middle = true, agent = true, storage = new Map(), settings = null, tree, adapter } = {}) {
  class View extends ExplorerView {}
  const calls = { setDimension: [], created: [], detached: 0 };
  const split = { children: [] };
  const groupOf = (name, dimension) => {
    const group = {
      name,
      dimension,
      parent: split,
      children: [],
      containerEl: makeEl("workspace-tabs"),
      setDimension(value) {
        calls.setDimension.push([name, value]);
        this.dimension = value;
      },
    };
    split.children.push(group);
    return group;
  };
  const leafIn = (group, view) => {
    const leaf = {
      parent: group,
      view,
      detach() {
        calls.detached += 1;
        group.children.splice(group.children.indexOf(leaf), 1);
      },
    };
    group.children.push(leaf);
    view.leaf = leaf;
    return leaf;
  };
  const groups = { upper: groupOf("upper", 19.78) };
  const views = { files: new View("file-explorer") };
  const leaves = { "file-explorer": [leafIn(groups.upper, views.files)], "split-explorer-middle": [], "split-explorer-agent": [] };
  if (middle) {
    groups.middle = groupOf("middle", 34.19);
    views.middle = new View("split-explorer-middle");
    leaves["split-explorer-middle"].push(leafIn(groups.middle, views.middle));
  }
  if (agent) {
    groups.agent = groupOf("agent", 46.04);
    views.agent = new View("split-explorer-agent");
    leaves["split-explorer-agent"].push(leafIn(groups.agent, views.agent));
  }
  const app = makeApp({ leaves, calls, storage, settings, View, split, tree, adapter });
  return { app, calls, split, groups, views, leaves, View, storage };
}

function corePlugin(Core, app, settings = {}) {
  const plugin = new Core(app, { id: "orbit-split-explorer", version: "test" });
  plugin.settings = plugin.sanitize({ layout: "panes", ...settings });
  plugin.savedSettings = plugin.sanitize(plugin.settings);
  plugin.classifier = typeof plugin.createClassifier === "function"
    ? plugin.createClassifier()
    : new Core.bundleClassifier({ readProperty: () => null, isDisplayable: (file) => !plugin.hidesExtension(file) });
  plugin.classifier.setRules(plugin.allRules());
  plugin.deviceId = "aaaaaa";
  if (!("repairPanes" in plugin)) plugin.repairPanes = () => {};
  if (plugin.agentViews && app.workspace.getLeavesOfType("split-explorer-agent")[0]?.view) {
    plugin.agentViews.add(app.workspace.getLeavesOfType("split-explorer-agent")[0].view);
  }
  if (app.workspace.getLeavesOfType("split-explorer-middle")[0]?.view) {
    plugin.middleViews.add(app.workspace.getLeavesOfType("split-explorer-middle")[0].view);
  }
  return plugin;
}

const dimensions = (fixture) => Object.fromEntries(Object.entries(fixture.groups).map(([name, group]) => [name, group.dimension]));

test("Split View never changes Obsidian's stored pane sizes: folding, unfolding, a divider drag, layout changes and turning the split back on", async () => {
  const { SplitExplorerCorePlugin } = loadBundle();
  const fixture = sidebarFixture();
  const plugin = corePlugin(SplitExplorerCorePlugin, fixture.app, { switcher: "Alpha\n\nBeta" });
  const before = dimensions(fixture);
  const agentEl = fixture.groups.agent.containerEl;
  const folds = [];
  plugin.agentFolded = true;
  plugin.updateSplit(true);
  plugin.updateSplit();
  folds.push(agentEl.hasClass("split-explorer-pane-folded"));
  plugin.setAgentFolded(false);
  folds.push(agentEl.hasClass("split-explorer-pane-folded"));
  plugin.setAgentFolded(true);
  folds.push(agentEl.hasClass("split-explorer-pane-folded"));
  plugin.updateSplit();
  await plugin.setSplitOff(true);
  assert.deepEqual(fixture.calls.setDimension, [], "the plugin never calls setDimension");
  assert.equal(fixture.calls.saveLayout, 0, "the plugin never asks Obsidian to save the layout");
  assert.deepEqual(dimensions(fixture), before);
  assert.equal(fixture.storage.has("split-explorer-agent-height"), false, "no height is stored for unfolding");
  assert.deepEqual(folds, [true, false, true], "folding is a class on the Agent group");

  const restored = sidebarFixture();
  const again = corePlugin(SplitExplorerCorePlugin, restored.app, { switcher: "Alpha\n\nBeta" });
  again.agentFolded = true;
  again.updateSplit(true);
  restored.groups.middle.setDimension(30.5);
  restored.groups.agent.setDimension(49.72);
  again.updateSplit();
  again.setAgentFolded(false);
  again.setAgentFolded(true);
  await again.setSplitOff(false);
  assert.deepEqual(restored.calls.setDimension, [["middle", 30.5], ["agent", 49.72]], "only the divider drag set sizes");
  assert.deepEqual(dimensions(restored), { upper: 19.78, middle: 30.5, agent: 49.72 });
  assert.equal(restored.calls.saveLayout, 0);
  assert.deepEqual(restored.calls.created, [], "turning the split on with its panes present creates none");
});

test("a synced settings change never creates, detaches or sizes a pane", async () => {
  const { SplitExplorerCorePlugin } = loadBundle();
  const fixture = sidebarFixture({ middle: false });
  const plugin = corePlugin(SplitExplorerCorePlugin, fixture.app, { switcher: "Alpha" });
  plugin.updateSplit(true);
  for (const change of [{ switcher: "Alpha\n\nBeta" }, { position: "above" }, { layout: "lists" }, { layout: "panes" }]) {
    fixture.app.loadSettings = () => ({ ...plugin.settings, ...change });
    await plugin.onExternalSettingsChange();
  }
  assert.equal(plugin.settings.switcher, "Alpha\n\nBeta");
  assert.deepEqual(fixture.calls.created, []);
  assert.equal(fixture.calls.detached, 0);
  assert.deepEqual(fixture.calls.setDimension, []);
  assert.equal(fixture.calls.saveLayout, 0);
});

test("with the middle pane closed, the upper pane lists every switcher folder, so nothing is hidden", () => {
  const { SplitExplorerCorePlugin } = loadBundle();
  const fixture = sidebarFixture({ middle: false });
  const plugin = corePlugin(SplitExplorerCorePlugin, fixture.app, { switcher: "Alpha\n\nBeta" });
  plugin.updateSplit(true);
  assert.deepEqual(plugin.paneFolders("upper").map(({ folder }) => folder.path), ["Alpha", "Beta", "Gamma"]);
  assert.deepEqual(plugin.paneFolders("middle"), []);
  const open = sidebarFixture();
  const split = corePlugin(SplitExplorerCorePlugin, open.app, { switcher: "Alpha\n\nBeta" });
  split.updateSplit(true);
  assert.deepEqual(split.paneFolders("upper").map(({ folder }) => folder.path), ["Alpha"]);
  assert.deepEqual(split.paneFolders("middle").map(({ folder }) => folder.path), ["Beta", "Gamma"]);
});

test("onload registers its views and commands, then reads settings, rules and the store in one batch, and starts through the startup scheduler", async () => {
  const { SplitExplorerCorePlugin } = loadBundle();
  const fixture = sidebarFixture({ storage: new Map([["split-explorer-device", "aaaaaa"]]) });
  const pending = [];
  const gate = () => new Promise((resolve) => pending.push(resolve));
  fixture.app.loadSettings = () => gate().then(() => ({ layout: "panes" }));
  const exists = fixture.app.vault.adapter.exists.bind(fixture.app.vault.adapter);
  fixture.app.vault.adapter.exists = (path) => gate().then(() => exists(path));
  const plugin = new SplitExplorerCorePlugin(fixture.app, { id: "orbit-split-explorer", version: "test" });
  const loading = plugin.onload();
  await Promise.resolve();
  assert.deepEqual(plugin.viewTypes, ["split-explorer-agent", "split-explorer-middle"]);
  assert.ok(plugin.commands.length >= 9, "every command is registered before the first read settles");
  assert.equal(pending.length, 2, "the settings and the rules file are read in the same batch");
  assert.equal(plugin.settingTabs, 0);
  for (const resolve of pending.splice(0)) resolve();
  await loading;
  assert.equal(plugin.settingTabs, 1);
  assert.equal(fixture.calls.layoutReady, 0, "no layout-ready callback of its own");
  assert.deepEqual(fixture.app.startup.tasks.map(({ options }) => [options.priority, options.label]), [["visible", "split-explorer:start"]]);
});

test("start creates no pane and sizes nothing; with the Agent pane missing the split stays off, so no Agent item is hidden", async () => {
  const { SplitExplorerCorePlugin } = loadBundle();
  const fixture = sidebarFixture({ agent: false, storage: new Map([["split-explorer-device", "aaaaaa"]]), settings: { layout: "panes", switcher: "Alpha\n\nBeta" } });
  const plugin = new SplitExplorerCorePlugin(fixture.app, { id: "orbit-split-explorer", version: "test" });
  await plugin.onload();
  await fixture.app.startup.run("visible");
  await fixture.app.startup.run("idle");
  assert.equal(plugin.splitActive, false);
  assert.equal(plugin.viewSection(fixture.views.files), null, "Files lists every item while the Agent pane is missing");
  assert.deepEqual(fixture.calls.created, []);
  assert.equal(fixture.calls.detached, 0);
  assert.deepEqual(fixture.calls.setDimension, []);
  assert.equal(fixture.calls.saveLayout, 0);
});

test("a new device opens the panes once, at idle, without sizing them", async () => {
  const { SplitExplorerCorePlugin } = loadBundle();
  const storage = new Map();
  const fixture = sidebarFixture({ middle: false, agent: false, storage, settings: { layout: "panes", switcher: "Alpha\n\nBeta" } });
  const plugin = new SplitExplorerCorePlugin(fixture.app, { id: "orbit-split-explorer", version: "test" });
  await plugin.onload();
  await fixture.app.startup.run("visible");
  assert.deepEqual(fixture.calls.created, [], "nothing is created while Obsidian starts");
  await fixture.app.startup.run("idle");
  assert.equal(fixture.calls.created.length, 2, "the middle and the Agent pane");
  assert.deepEqual(fixture.calls.setDimension, []);
  assert.equal(fixture.calls.saveLayout, 0);
  assert.equal(storage.get("split-explorer-set-up"), "1");
  assert.equal(plugin.splitActive, true);

  const restart = sidebarFixture({ middle: false, agent: false, storage, settings: { layout: "panes" } });
  const next = new SplitExplorerCorePlugin(restart.app, { id: "orbit-split-explorer", version: "test" });
  await next.onload();
  await restart.app.startup.run("visible");
  await restart.app.startup.run("idle");
  assert.deepEqual(restart.calls.created, [], "the device was set up once; later starts never create panes");
});

test("on a new device, the team's settings that arrive after its set-up, in its first session, open the panes they ask for once", async () => {
  const { SplitExplorerCorePlugin } = loadBundle();
  const fixture = sidebarFixture({ middle: false, agent: false });
  const plugin = new SplitExplorerCorePlugin(fixture.app, { id: "orbit-split-explorer", version: "test" });
  await plugin.onload();
  await fixture.app.startup.run("visible");
  await fixture.app.startup.run("idle");
  assert.equal(fixture.leaves["split-explorer-agent"].length, 1, "the set-up opens the Agent pane");
  assert.equal(fixture.leaves["split-explorer-middle"].length, 0, "the built-in settings list no folder for the middle pane");
  fixture.app.loadSettings = () => ({ layout: "panes", switcher: "Alpha\n\nBeta" });
  await plugin.onExternalSettingsChange();
  assert.equal(fixture.leaves["split-explorer-middle"].length, 1, "the team's switcher gives the middle pane its folders");
  assert.equal(fixture.calls.created.length, 2);
  fixture.leaves["split-explorer-middle"].length = 0;
  fixture.app.loadSettings = () => ({ layout: "panes", switcher: "Alpha\n\nBeta\n\nGamma" });
  await plugin.onExternalSettingsChange();
  assert.equal(fixture.calls.created.length, 2, "a later team change creates nothing");
  assert.deepEqual(fixture.calls.setDimension, []);
  assert.equal(fixture.calls.saveLayout, 0);
});

test("the team's settings open no pane on a device with settings of its own, after a restart, or once the member closed the Agent pane", async () => {
  const { SplitExplorerCorePlugin } = loadBundle();
  const own = sidebarFixture({ middle: false, agent: false, settings: { layout: "panes" } });
  const kept = new SplitExplorerCorePlugin(own.app, { id: "orbit-split-explorer", version: "test" });
  await kept.onload();
  await own.app.startup.run("visible");
  await own.app.startup.run("idle");
  own.app.loadSettings = () => ({ layout: "panes", switcher: "Alpha\n\nBeta" });
  await kept.onExternalSettingsChange();
  assert.equal(own.leaves["split-explorer-middle"].length, 0, "settings of its own: the set-up was the device's only pane creation");

  const storage = new Map();
  const first = sidebarFixture({ middle: false, agent: false, storage });
  const before = new SplitExplorerCorePlugin(first.app, { id: "orbit-split-explorer", version: "test" });
  await before.onload();
  await first.app.startup.run("visible");
  await first.app.startup.run("idle");
  const restart = sidebarFixture({ middle: false, agent: true, storage });
  const after = new SplitExplorerCorePlugin(restart.app, { id: "orbit-split-explorer", version: "test" });
  await after.onload();
  await restart.app.startup.run("visible");
  await restart.app.startup.run("idle");
  restart.app.loadSettings = () => ({ layout: "panes", switcher: "Alpha\n\nBeta" });
  await after.onExternalSettingsChange();
  assert.deepEqual(restart.calls.created, [], "a later session of the device creates no pane");

  const closed = sidebarFixture({ middle: false, agent: false });
  const member = new SplitExplorerCorePlugin(closed.app, { id: "orbit-split-explorer", version: "test" });
  await member.onload();
  await closed.app.startup.run("visible");
  await closed.app.startup.run("idle");
  closed.leaves["split-explorer-agent"].length = 0;
  closed.app.loadSettings = () => ({ layout: "panes", switcher: "Alpha\n\nBeta" });
  await member.onExternalSettingsChange();
  assert.equal(closed.leaves["split-explorer-middle"].length, 0, "the member turned the split off by closing the Agent pane");
  assert.equal(closed.calls.created.length, 1);
});

test("Files loaded after startup gets one sorting and creation hook even with the split off, and unload restores both", async t => {
  const { SplitExplorerCorePlugin } = loadBundle();
  const tree = vaultTree(["Work/2026-01-01 old.md", "Work/2026-02-01 new.md", "Work/cache.json"]);
  const storage = new Map([["split-explorer-device", "aaaaaa"], ["split-explorer-off", "1"]]);
  const { View, app, views, leaves } = sidebarFixture({ middle: false, agent: false, storage, tree, settings: { hiddenExtensions: ["json"] } });
  const leaf = leaves["file-explorer"][0];
  leaf.view = {};
  const sort = View.prototype.getSortedFolderItems = folder => folder.children.map(file => ({ file }));
  const create = View.prototype.createAbstractFile = () => "created";
  const plugin = new SplitExplorerCorePlugin(app, { id: "orbit-split-explorer", version: "test" });
  t.after(() => {
    plugin.onunload();
    for (const dispose of plugin.disposers.reverse()) dispose();
    assert.ok(View.prototype.getSortedFolderItems === sort);
    assert.ok(View.prototype.createAbstractFile === create);
  });
  await plugin.onload();
  await app.startup.run("visible");
  assert.equal(plugin.patched, false);
  leaf.view = views.files;
  app.workspace.trigger("layout-change");
  const wrapped = View.prototype.createAbstractFile;
  assert.ok(wrapped !== create);
  app.workspace.trigger("layout-change");
  assert.ok(View.prototype.createAbstractFile === wrapped);
  assert.deepEqual(views.files.getSortedFolderItems(tree.get("Work")).map(i => i.file.name), ["2026-02-01 new.md", "2026-01-01 old.md"]);
  plugin.createRefusal = () => "protected";
  assert.equal(await views.files.createAbstractFile("file", tree.get("Work")), undefined);
});

test("start patches the explorer first, keeps going when a phase throws, and leaves history, hidden items and set-up for idle", async () => {
  const { SplitExplorerCorePlugin } = loadBundle();
  const fixture = sidebarFixture({ storage: new Map([["split-explorer-device", "aaaaaa"]]), settings: { layout: "panes" } });
  const plugin = new SplitExplorerCorePlugin(fixture.app, { id: "orbit-split-explorer", version: "test" });
  await plugin.onload();
  const reports = [];
  plugin.suite = { report: (level, event) => reports.push([level, event]) };
  plugin.registerEvents = () => { throw new Error("events failed"); };
  const original = fixture.View.prototype.getSortedFolderItems;
  const errors = console.error;
  console.error = () => {};
  try {
    await fixture.app.startup.run("visible");
  } finally {
    console.error = errors;
  }
  assert.notEqual(fixture.View.prototype.getSortedFolderItems, original, "the explorer prototype is patched");
  assert.equal(plugin.splitActive, true, "the split is applied after the failed phase");
  assert.deepEqual(reports, [["error", "start.events"]]);
  const idle = fixture.app.startup.tasks.filter(({ options }) => options.priority === "idle").map(({ options }) => options.label);
  assert.deepEqual(idle.sort(), ["split-explorer:hidden", "split-explorer:history", "split-explorer:iconic", "split-explorer:set-up"]);
  assert.equal(fixture.app.vault.adapter.calls.list, 0, "no history listing before idle");
  for (const dispose of plugin.disposers.reverse()) dispose();
  assert.equal(fixture.View.prototype.getSortedFolderItems, original);
});

test("the history tidy that the suites wait for settles without an error when Split View unloads before Obsidian is idle", async () => {
  const { SplitExplorerCorePlugin } = loadBundle();
  const fixture = sidebarFixture({ storage: new Map([["split-explorer-device", "aaaaaa"]]), settings: { layout: "panes" } });
  const plugin = new SplitExplorerCorePlugin(fixture.app, { id: "orbit-split-explorer", version: "test" });
  await plugin.onload();
  await fixture.app.startup.run("visible");
  const tidying = plugin.tidying;
  for (const dispose of plugin.disposers.reverse()) dispose();
  assert.equal(await tidying, undefined);
  await fixture.app.startup.run("idle");
  assert.equal(fixture.app.vault.adapter.calls.list, 0, "nothing is tidied after unload");
});

test("an Iconic repaint that is still waiting is cancelled when its pane closes and when Split View unloads", () => {
  const { SplitExplorerCorePlugin } = loadBundle();
  const fixture = sidebarFixture();
  const plugin = corePlugin(SplitExplorerCorePlugin, fixture.app);
  const cancelled = [];
  const watch = (name) => ({ observer: { disconnect() {} }, repaint: Object.assign(() => {}, { cancel: () => cancelled.push(name) }) });
  plugin.iconicWatches.set({}, watch("closed pane"));
  plugin.pruneViews([]);
  assert.deepEqual(cancelled, ["closed pane"]);
  plugin.iconicWatches.set({}, watch("open pane"));
  plugin.onunload();
  assert.deepEqual(cancelled, ["closed pane", "open pane"]);
});

function historyLine(entry) {
  return `${JSON.stringify({ v: 1, device: "aaaaaa", ...entry })}\n`;
}

test("an entry recorded before the startup history load continues the clock and references the newest entry, so Undo last picks it", async () => {
  const { SplitExplorerCorePlugin } = loadBundle();
  const file = ".split-explorer-history/2026-11-aaaaaa.jsonl";
  const adapter = memoryAdapter({
    [file]: [
      historyLine({ id: "a", time: "2026-11-20T10:00:00.000Z", sequence: 0, clock: 1, type: "move", section: "agent", items: [], changes: [{ kind: "device", before: [], after: ["/A"] }] }),
      historyLine({ id: "b", time: "2026-11-20T10:01:00.000Z", sequence: 1, clock: 2, refs: ["a"], type: "move", section: "agent", items: [], changes: [{ kind: "device", before: ["/A"], after: ["/A", "/B"] }] }),
      historyLine({ id: "c", time: "2026-11-20T10:02:00.000Z", sequence: 2, clock: 3, refs: ["b"], type: "move", section: "agent", items: [], changes: [{ kind: "device", before: ["/A", "/B"], after: ["/A", "/B", "/C"] }] }),
    ].join(""),
  });
  const fixture = sidebarFixture({ adapter });
  const plugin = corePlugin(SplitExplorerCorePlugin, fixture.app, { history: true, rules: ["/A", "/B", "/C"] });
  const recorded = await plugin.record({ type: "move", section: "human", items: [], changes: [{ kind: "device", before: ["/A", "/B", "/C"], after: ["/A", "/B"] }] });
  assert.equal(recorded.clock, 4);
  assert.deepEqual(recorded.refs, ["c"]);
  const all = await plugin.loadHistory();
  assert.equal(all[0].id, recorded.id, "the new entry sorts first, which is the one Undo last takes");
});

test("the raw event of an own history append is recognized from the size known before the append", async () => {
  const { SplitExplorerCorePlugin } = loadBundle();
  const adapter = memoryAdapter();
  const fixture = sidebarFixture({ adapter });
  const plugin = corePlugin(SplitExplorerCorePlugin, fixture.app, { history: true });
  let reloads = 0;
  plugin.historyChanged = () => { reloads += 1; };
  const raw = [];
  adapter.onAppend = (path) => raw.push(plugin.onHistoryRaw(path));
  await plugin.record({ type: "snapshot", name: "First", state: {} });
  await plugin.record({ type: "snapshot", name: "Second", state: {} });
  await Promise.all(raw);
  assert.equal(reloads, 0, "own appends never drop the history cache");
  assert.equal(adapter.calls.stat, 2 + raw.length, "one stat before each append and one per raw event, none after the append");
  const [path] = [...adapter.files.keys()];
  adapter.files.set(path, `${adapter.files.get(path)}{"v":1,"id":"other","device":"aaaaaa"}\n`);
  await plugin.onHistoryRaw(path);
  assert.equal(reloads, 1, "a larger file than this device wrote is reloaded");
});

test("concurrent history loads share one read, and the start-up tidy prunes at most once a month", async () => {
  const { SplitExplorerCorePlugin } = loadBundle();
  const adapter = memoryAdapter({ ".split-explorer-history/2026-11-aaaaaa.jsonl": historyLine({ id: "a", time: "2026-11-20T10:00:00.000Z", clock: 1, type: "snapshot", state: {} }) });
  const fixture = sidebarFixture({ adapter });
  const plugin = corePlugin(SplitExplorerCorePlugin, fixture.app, { history: true });
  const [first, second, third] = await Promise.all([plugin.loadHistory(), plugin.loadHistory(), plugin.loadHistory()]);
  assert.equal(first, second);
  assert.equal(second, third);
  assert.equal(adapter.calls.list, 1);
  assert.equal(adapter.calls.read, 1);
  let prunes = 0;
  const prune = plugin.history.pruneHistory.bind(plugin.history);
  plugin.history.pruneHistory = (since) => { prunes += 1; return prune(since); };
  await plugin.tidyHistory();
  await plugin.tidyHistory();
  assert.equal(prunes, 1);
  assert.equal(plugin.historyExists, true);
});

test("old months of this device's history go in the way the edition removes shared files", async () => {
  const { SplitExplorerCorePlugin } = loadBundle(), old = ".split-explorer-history/2026-01-aaaaaa.jsonl", removed = [];
  const adapter = memoryAdapter({ [old]: historyLine({ id: "a", time: "2026-01-20T10:00:00.000Z", clock: 1, type: "snapshot", state: {} }) });
  const plugin = corePlugin(SplitExplorerCorePlugin, sidebarFixture({ adapter }).app, { history: true });
  plugin.suite = { ...plugin.suite, removeHistory: async path => { removed.push(path); } };
  await plugin.history.pruneHistory("2026-06");
  assert.deepEqual([removed, adapter.files.has(old)], [[old], true]);
  plugin.suite = null;
  await plugin.history.pruneHistory("2026-06");
  assert.equal(adapter.files.has(old), false, "without an edition the file itself goes");
});

function withClock(startMs) {
  const realNow = Date.now;
  const clock = { now: startMs, restore: () => { Date.now = realNow; } };
  Date.now = () => clock.now;
  return clock;
}

function renameTo(item, path) {
  item.path = path;
  item.name = path.split("/").pop();
  return item;
}

test("a local rename right after a sync cycle moves its rules and is recorded; only the pull in flight that names both paths is an echo", async () => {
  const { SplitExplorerCorePlugin } = loadBundle();
  const clock = withClock(Date.parse("2026-11-22T08:00:00.000Z"));
  try {
    const adapter = memoryAdapter({
      ".split-explorer": "/OldSpecs\n/Orig\n",
      ".split-explorer-history/2026-11-aaaaaa.jsonl": historyLine({ id: "s", time: "2026-11-20T10:00:00.000Z", clock: 1, type: "snapshot", state: {} }),
    });
    const tree = vaultTree(["Specs/", "Specs/doc.md", "Moved/", "Moved/x.md"]);
    const fixture = sidebarFixture({ adapter, tree });
    const plugin = corePlugin(SplitExplorerCorePlugin, fixture.app, { history: true, rules: ["/OldSpecs", "/Orig"] });
    plugin.vaultText = "/OldSpecs\n/Orig\n";
    plugin.watchSyncPulls();
    const { workspace } = fixture.app;
    workspace.trigger("orbit-sync:changed", { state: "syncing" });
    workspace.trigger("orbit-sync:changed", { state: "synced" });
    plugin.onRename(tree.get("Specs"), "OldSpecs");
    await plugin.vaultWrite;
    await plugin.historyWrite;
    assert.deepEqual(plugin.settings.rules, ["/Specs", "/Orig"]);
    assert.equal(adapter.files.get(".split-explorer"), "/Specs\n/Orig\n");

    workspace.trigger("orbit-sync:pulling", { before: "h1", target: "h2", added: ["Moved/x.md"], modified: [], deleted: ["Orig/x.md"] });
    plugin.onRename(tree.get("Moved"), "Orig");
    await plugin.historyWrite;
    assert.deepEqual(plugin.settings.rules, ["/Specs", "/Orig"], "the pulled rename is an echo");
    workspace.trigger("orbit-sync:pulled", { before: "h1", after: "h2", added: ["Moved/x.md"], modified: [], deleted: ["Orig/x.md"], changed: ["Moved/x.md"] });
    clock.now += 1;
    plugin.onRename(tree.get("Moved"), "Orig");
    await plugin.historyWrite;
    assert.deepEqual(plugin.settings.rules, ["/Specs", "/Orig"], "the watcher's late echo of the pull is still an echo");
    clock.now += 10 * 60e3;
    plugin.onRename(tree.get("Moved"), "Orig");
    await plugin.vaultWrite;
    await plugin.historyWrite;
    assert.deepEqual(plugin.settings.rules, ["/Specs", "/Moved"], "after the pull, the same rename is the member's own");
    const renames = (await plugin.loadHistory()).filter((entry) => entry.type === "rename").map((entry) => `${entry.from}>${entry.to}`);
    assert.deepEqual(renames, ["Orig>Moved", "OldSpecs>Specs"]);
  } finally {
    clock.restore();
  }
});

test("with Orbit in Obsidian Team's suite attached, a rename right after a sync cycle that pulled nothing still moves its rules", () => {
  const { SplitExplorerPlugin } = loadBundle();
  const tree = vaultTree(["Specs/", "Specs/doc.md"]);
  const fixture = sidebarFixture({ tree });
  const plugin = new SplitExplorerPlugin(fixture.app, { id: "orbit-split-explorer", version: "test" });
  plugin.suite.configReady = true;
  plugin.settings = plugin.sanitize({ layout: "panes", rules: ["/OldSpecs"], history: false });
  plugin.savedSettings = plugin.sanitize(plugin.settings);
  plugin.classifier = { forget() {}, setRules() {}, invalidate() {}, isDisplayable: () => true };
  plugin.vaultText = null;
  plugin.persistSettings = () => Promise.resolve(true);
  plugin.suite.attachEvents();
  if (typeof plugin.watchSyncPulls === "function") plugin.watchSyncPulls();
  fixture.app.workspace.trigger("orbit-sync:changed", { state: "syncing" });
  fixture.app.workspace.trigger("orbit-sync:changed", { state: "synced" });
  plugin.onRename(tree.get("Specs"), "OldSpecs");
  assert.deepEqual(plugin.settings.rules, ["/Specs"]);
});

test("renaming A to B, back to A and to B again within a minute keeps the rule on B and records each rename", async () => {
  const { SplitExplorerCorePlugin } = loadBundle();
  const adapter = memoryAdapter({ ".split-explorer-history/2026-11-aaaaaa.jsonl": historyLine({ id: "s", time: "2026-11-20T10:00:00.000Z", clock: 1, type: "snapshot", state: {} }) });
  const tree = vaultTree(["B/"]);
  const fixture = sidebarFixture({ adapter, tree });
  const plugin = corePlugin(SplitExplorerCorePlugin, fixture.app, { history: true, rules: ["/A"] });
  const folder = tree.get("B");
  plugin.onRename(folder, "A");
  plugin.onRename(renameTo(folder, "A"), "B");
  plugin.onRename(renameTo(folder, "B"), "A");
  await plugin.historyWrite;
  assert.deepEqual(plugin.settings.rules, ["/B"]);
  const renames = (await plugin.loadHistory()).filter((entry) => entry.type === "rename").map((entry) => `${entry.from}>${entry.to}`);
  assert.deepEqual(renames, ["A>B", "B>A", "A>B"]);
});

test("the Delete key refuses a top-level folder also while the split is off", () => {
  const { SplitExplorerCorePlugin } = loadBundle();
  const fixture = sidebarFixture();
  const plugin = corePlugin(SplitExplorerCorePlugin, fixture.app);
  const refused = [];
  let refusal = { kind: "top" };
  plugin.suite = { refusalOf: () => refusal, noticeRefusal: (reason) => refused.push(reason) };
  plugin.splitActive = false;
  const view = fixture.views.files;
  let deleted = 0;
  view.tree.handleDeleteSelectedItems = function () { deleted += 1; };
  view.tree.focusedItem = { file: fixture.app.vault.getAbstractFileByPath("Alpha") };
  plugin.watchEvents(view);
  view.tree.handleDeleteSelectedItems({ preventDefault() {} });
  assert.equal(deleted, 0);
  assert.deepEqual(refused, [{ kind: "top" }]);
  refusal = { kind: "access", who: "bob", enforced: true };
  view.tree.handleDeleteSelectedItems({ preventDefault() {} });
  assert.equal(deleted, 1, "other refusals apply while the split is on");
});

test("taking a pane's decorations down tears its special list down without closing it first", () => {
  const { SplitExplorerCorePlugin } = loadBundle();
  const fixture = sidebarFixture();
  const plugin = corePlugin(SplitExplorerCorePlugin, fixture.app);
  const calls = [];
  plugin.suite = {
    teardownSpecialList: () => { calls.push("teardown"); },
    closeSpecialList: () => { calls.push("close"); },
  };
  plugin.undecorate(fixture.views.files);
  assert.deepEqual(calls, ["teardown"]);
  plugin.suite = { closeSpecialList: () => { calls.push("close"); } };
  plugin.undecorate(fixture.views.files);
  assert.deepEqual(calls, ["teardown", "close"]);
});

test("a mode button that the suite paints shows that it is on, and stays enabled while its own list is open", () => {
  const { SplitExplorerCorePlugin } = loadBundle();
  const fixture = sidebarFixture();
  const plugin = corePlugin(SplitExplorerCorePlugin, fixture.app, { switcher: "Alpha\n\nBeta" });
  plugin.splitActive = true;
  let open = false;
  plugin.suite = {
    paintRowActions(view, right, action) {
      const button = action("mail", "To review", () => {}, "split-explorer-mode-button split-explorer-review-button");
      button.dataset.kind = "review";
    },
    isSpecialListOpen: () => open,
  };
  const view = fixture.views.files;
  plugin.paintRow(view);
  const row = plugin.rows.get(view);
  const review = row.querySelector(".split-explorer-review-button");
  const logs = row.querySelectorAll(".split-explorer-mode-button").find((el) => el.dataset.kind === "record");
  assert.equal(review.getAttribute("aria-pressed"), "false");
  assert.equal(review.getAttribute("aria-disabled"), "false");
  plugin.modes.upper = { review: true };
  open = true;
  plugin.paintRow(view);
  assert.equal(review.hasClass("is-active"), true);
  assert.equal(review.getAttribute("aria-pressed"), "true");
  assert.equal(review.getAttribute("aria-disabled"), "false");
  assert.equal(logs.getAttribute("aria-disabled"), "true");
  plugin.modes.upper = { review: false };
  open = false;
  plugin.paintRow(view);
  assert.equal(review.hasClass("is-active"), false);
  assert.equal(review.getAttribute("aria-pressed"), "false");
});

test("a layout change that moves nothing in the sidebar redraws nothing", () => {
  const { SplitExplorerCorePlugin } = loadBundle();
  const fixture = sidebarFixture();
  const plugin = corePlugin(SplitExplorerCorePlugin, fixture.app, { switcher: "Alpha\n\nBeta" });
  plugin.updateSplit(true);
  let decorations = 0;
  const decorate = plugin.decorate.bind(plugin);
  plugin.decorate = (view) => { decorations += 1; return decorate(view); };
  for (let index = 0; index < 20; index += 1) plugin.updateSplit();
  assert.equal(decorations, 0);
  fixture.groups.agent.children.push({ view: {} });
  plugin.updateSplit();
  assert.equal(decorations, 3, "a pane dragged into a shared tab group redraws the three panes once");
  plugin.updateSplit();
  assert.equal(decorations, 3);
});

test("painting a pane's row during a sort reads no layout; the switcher overflow is measured once in the next frame", () => {
  const { SplitExplorerCorePlugin } = loadBundle();
  const fixture = sidebarFixture();
  const plugin = corePlugin(SplitExplorerCorePlugin, fixture.app, { switcher: "Alpha\n\nBeta" });
  plugin.splitActive = true;
  runFrame();
  const view = fixture.views.files;
  const before = layout.reads;
  plugin.paintRow(view);
  plugin.paintRow(view);
  plugin.paintRow(view);
  assert.equal(layout.reads, before, "no layout read while Obsidian sorts");
  assert.equal(frames.reads.filter((job) => job.live).length, 1, "one measurement is queued");
  runFrame();
  assert.ok(layout.reads > before, "the frame measures the overflow");
  plugin.paintRow(view);
  plugin.removeRow(view);
  assert.equal(runFrame(), 0, "a removed row cancels its pending measurement");
});

test("hidden extensions are matched without building a key for every file", () => {
  const { SplitExplorerCorePlugin } = loadBundle();
  const fixture = sidebarFixture();
  const plugin = corePlugin(SplitExplorerCorePlugin, fixture.app);
  let joins = 0;
  const list = ["json", "PDF"];
  list.join = function (...args) {
    joins += 1;
    return Array.prototype.join.apply(this, args);
  };
  plugin.settings.hiddenExtensions = list;
  const file = Object.assign(new TFile(), { path: "a/data.pdf", name: "data.pdf", extension: "pdf" });
  const other = Object.assign(new TFile(), { path: "a/note.md", name: "note.md", extension: "md" });
  for (let index = 0; index < 1000; index += 1) {
    assert.equal(plugin.hidesExtension(file), true);
    assert.equal(plugin.hidesExtension(other), false);
  }
  assert.equal(joins, 0);
  plugin.settings.hiddenExtensions = ["md"];
  assert.equal(plugin.hidesExtension(other), true);
});

test("decorating a pane again adds no hooks, and a pane that closes releases its hooks", () => {
  const { SplitExplorerCorePlugin } = loadBundle();
  const fixture = sidebarFixture();
  const plugin = corePlugin(SplitExplorerCorePlugin, fixture.app, { switcher: "Alpha\n\nBeta" });
  const view = fixture.views.middle;
  const tree = view.tree;
  const setSearchFilter = tree.setSearchFilter;
  plugin.updateSplit(true);
  assert.notEqual(tree.setSearchFilter, setSearchFilter);
  plugin.decorate(view);
  const disposers = plugin.disposers.length;
  const listeners = view.containerEl.listenerCount();
  for (let index = 0; index < 100; index += 1) plugin.decorate(view);
  assert.equal(plugin.disposers.length, disposers);
  assert.equal(view.containerEl.listenerCount(), listeners);
  assert.notEqual(view.requestSort, fixture.View.prototype.requestSort);
  fixture.leaves["split-explorer-middle"].length = 0;
  fixture.groups.middle.children.length = 0;
  plugin.updateSplit();
  assert.equal(view.containerEl.listenerCount(), 0);
  assert.equal(view.requestSort, fixture.View.prototype.requestSort);
  assert.equal(tree.setSearchFilter, setSearchFilter);
  assert.equal(plugin.viewHooks.has(view), false);
});

test("a reveal that reaches a pane scoped to another of its top-level folders switches the pane to the item's folder and reveals the item there", async () => {
  const { SplitExplorerCorePlugin } = loadBundle();
  const tree = vaultTree(["Alpha/", "Alpha/a.md", "Beta/", "Beta/Inner/", "Beta/Inner/b.md", "Gamma/"]);
  const fixture = sidebarFixture({ middle: false, tree });
  const revealed = [];
  fixture.View.prototype.revealInFolder = function (file) { revealed.push([this.type, file.path]); };
  const plugin = corePlugin(SplitExplorerCorePlugin, fixture.app, { switcher: "" });
  plugin.patchExplorer(fixture.View.prototype);
  plugin.updateSplit(true);
  const view = fixture.views.files;
  plugin.setScope(view, "Alpha");
  assert.equal(plugin.scopeFolder(view)?.path, "Alpha");
  view.revealInFolder(tree.get("Beta/Inner/b.md"));
  for (let turn = 0; turn < 5; turn += 1) await Promise.resolve();
  assert.equal(plugin.scopeFolder(view)?.path, "Beta", "the pane now lists the item's top-level folder");
  assert.deepEqual(revealed, [["file-explorer", "Beta/Inner/b.md"]], "and Obsidian's reveal ran once, in that pane");
  view.revealInFolder(tree.get("Alpha/a.md"));
  for (let turn = 0; turn < 5; turn += 1) await Promise.resolve();
  assert.equal(plugin.scopeFolder(view)?.path, "Alpha");
  assert.deepEqual(revealed.at(-1), ["file-explorer", "Alpha/a.md"]);
});

test("a stale preview reports the stale-plan text, not a YAML error", async () => {
  const { SplitExplorerCorePlugin, getT, notices } = loadBundle();
  const tree = vaultTree(["a.md"]);
  const fixture = sidebarFixture({ tree });
  const frontmatter = { workspace: "agent" };
  fixture.app.fileManager.processFrontMatter = async (file, change) => change(frontmatter);
  const plugin = corePlugin(SplitExplorerCorePlugin, fixture.app);
  const errors = console.error;
  console.error = () => {};
  try {
    const saved = await plugin.writeProperty(tree.get("a.md"), null, { expected: { key: "workspace", value: "human" } });
    assert.equal(saved, false);
  } finally {
    console.error = errors;
  }
  assert.deepEqual(notices, [getT().stalePlan]);
  assert.deepEqual(frontmatter, { workspace: "agent" });
});

test("command names follow the language that the saved settings choose", async () => {
  const { SplitExplorerCorePlugin, getT, setLanguage } = loadBundle();
  setLanguage("zh");
  const chinese = getT().undoLast;
  const fixture = sidebarFixture({ storage: new Map([["split-explorer-device", "aaaaaa"]]), settings: { layout: "panes", language: "en" } });
  const plugin = new SplitExplorerCorePlugin(fixture.app, { id: "orbit-split-explorer", version: "test" });
  await plugin.onload();
  const undo = plugin.commands.find((command) => command.id.endsWith(":undo-last-change"));
  assert.equal(undo.name, `Orbit Split View: ${getT().undoLast}`);
  assert.notEqual(getT().undoLast, chinese);
});

test("a store probe that throws leaves Split View loaded, with the history in its legacy place", async () => {
  const { SplitExplorerCorePlugin } = loadBundle();
  const fixture = sidebarFixture({ storage: new Map([["split-explorer-device", "aaaaaa"]]), settings: { layout: "panes" } });
  const plugin = new SplitExplorerCorePlugin(fixture.app, { id: "orbit-split-explorer", version: "test" });
  const reports = [];
  plugin.suite = {
    findStore: async () => { throw new TypeError("errorInfo is not a function"); },
    report: (level, event) => reports.push([level, event]),
  };
  const errors = console.error;
  console.error = () => {};
  try {
    await plugin.onload();
  } finally {
    console.error = errors;
  }
  assert.equal(plugin.historyStore, null);
  assert.equal(plugin.settingTabs, 1);
  assert.deepEqual(reports, [["warn", "history.store"]]);
});

test("a suite that syncs Git itself gets no Obsidian Git refresh after a rule or history write", () => {
  const { SplitExplorerCorePlugin } = loadBundle();
  const fixture = sidebarFixture();
  let commits = 0;
  const refreshes = [];
  const autoCommitDebouncer = () => { commits += 1; };
  fixture.app.plugins.getPlugin = (id) => (id === "obsidian-git" ? { autoCommitDebouncer } : null);
  fixture.app.workspace.on("obsidian-git:refresh", () => refreshes.push("refresh"));
  const plugin = corePlugin(SplitExplorerCorePlugin, fixture.app);
  plugin.nudgeGit();
  assert.equal(commits, 1);
  assert.equal(refreshes.length, 1);
  plugin.suite = { syncsGit: () => true };
  plugin.nudgeGit();
  assert.equal(commits, 1);
  assert.equal(refreshes.length, 1);
});
