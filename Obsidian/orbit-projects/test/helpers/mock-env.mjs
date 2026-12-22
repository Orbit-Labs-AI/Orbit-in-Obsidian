import Module from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describeApp, describeDocument, describeElement, describeView, printsAs } from "../../../orbit-testkit/print.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
export const PLUGIN_ROOT = path.resolve(here, "../..");
export const CONFIG_DIR = ".obsidian";

class ClassList {
  constructor(el) { this.el = el; this.set = new Set(); }
  add(...names) { for (const name of names) if (name) for (const part of String(name).split(/\s+/)) if (part) this.set.add(part); }
  remove(...names) { for (const name of names) if (name) this.set.delete(name); }
  toggle(name, force) {
    const on = force === undefined ? !this.set.has(name) : Boolean(force);
    if (on) this.set.add(name); else this.set.delete(name);
    return on;
  }
  contains(name) { return this.set.has(name); }
  toString() { return [...this.set].join(" "); }
}

export class MockElement {
  constructor(tag = "div", ownerDocument = null) {
    this.nodeType = 1;
    this.tagName = String(tag).toUpperCase();
    this.ownerDocument = ownerDocument || new MockDocument();
    this.classList = new ClassList(this);
    this.attributes = new Map();
    this.dataset = {};
    this.style = {};
    this.children = [];
    this.parentNode = null;
    this.listeners = new Map();
    this._text = "";
    this.value = "";
    this.type = "";
    this.disabled = false;
    this.hidden = false;
    this.title = "";
    this.placeholder = "";
    this.autocomplete = "";
    this.tabIndex = 0;
  }
  get className() { return this.classList.toString(); }
  set className(val) { this.classList = new ClassList(this); this.classList.add(val); }
  get textContent() {
    if (!this.children.length) return this._text;
    return this._text + this.children.map(c => c.textContent).join("");
  }
  set textContent(val) { this.children = []; this._text = String(val ?? ""); }
  get childElementCount() { return this.children.length; }
  get isConnected() {
    let cur = this;
    while (cur) {
      if (cur === this.ownerDocument.body) return true;
      cur = cur.parentNode;
    }
    return false;
  }
  appendChild(child) {
    if (!child) return child;
    if (child.parentNode) {
      const idx = child.parentNode.children.indexOf(child);
      if (idx !== -1) child.parentNode.children.splice(idx, 1);
    }
    child.parentNode = this;
    child.ownerDocument = this.ownerDocument;
    this.children.push(child);
    return child;
  }
  replaceChildren(...nodes) {
    for (const c of this.children) c.parentNode = null;
    this.children = [];
    this._text = "";
    for (const n of nodes) if (n) this.appendChild(n);
  }
  remove() {
    if (!this.parentNode) return;
    const idx = this.parentNode.children.indexOf(this);
    if (idx !== -1) this.parentNode.children.splice(idx, 1);
    this.parentNode = null;
  }
  empty() { this.replaceChildren(); }
  createEl(tag, opts = {}) {
    const el = this.ownerDocument.createElement(tag);
    if (typeof opts === "string") el.className = opts;
    else {
      if (opts.cls) el.className = opts.cls;
      if (opts.text !== undefined) el.textContent = opts.text;
      if (opts.attr) for (const [k, v] of Object.entries(opts.attr)) el.setAttribute(k, v);
    }
    this.appendChild(el);
    return el;
  }
  createDiv(opts = {}) { return this.createEl("div", opts); }
  createSpan(opts = {}) { return this.createEl("span", opts); }
  setText(text) { this.textContent = text; }
  setAttribute(k, v) {
    this.attributes.set(k, String(v));
    if (k.startsWith("data-")) {
      const camel = k.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
      this.dataset[camel] = String(v);
    }
  }
  getAttribute(k) { return this.attributes.has(k) ? this.attributes.get(k) : null; }
  removeAttribute(k) {
    this.attributes.delete(k);
    if (k.startsWith("data-")) {
      const camel = k.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
      delete this.dataset[camel];
    }
  }
  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(fn);
  }
  removeEventListener(type, fn) {
    const list = this.listeners.get(type);
    if (!list) return;
    const i = list.indexOf(fn);
    if (i !== -1) list.splice(i, 1);
  }
  dispatchEvent(event) {
    const ev = typeof event === "string" ? { type: event, target: this, preventDefault() {}, stopPropagation() {} } : event;
    ev.target ||= this;
    ev.preventDefault ||= () => {};
    ev.stopPropagation ||= () => {};
    for (const fn of [...(this.listeners.get(ev.type) || [])]) fn(ev);
    return true;
  }
  click() { this.dispatchEvent({ type: "click", target: this, preventDefault() {}, stopPropagation() {} }); }
  focus() { this.ownerDocument.activeElement = this; }
  contains(node) {
    let cur = node;
    while (cur) { if (cur === this) return true; cur = cur.parentNode; }
    return false;
  }
  closest(selector) {
    let cur = this;
    while (cur && cur.nodeType === 1) {
      if (matchesSelector(cur, selector)) return cur;
      cur = cur.parentNode;
    }
    return null;
  }
  querySelectorAll(selector) {
    const out = [];
    const walk = node => {
      for (const child of node.children) {
        if (matchesSelector(child, selector)) out.push(child);
        walk(child);
      }
    };
    walk(this);
    return out;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
}
printsAs(MockElement, describeElement);

function matchesSelector(el, selector) {
  for (const part of String(selector).split(",")) {
    const s = part.trim().replace(/^:scope\s*>\s*/, "");
    if (!s) continue;
    let ok = true;
    const tagMatch = /^[a-z0-9-]+/i.exec(s);
    if (tagMatch && el.tagName.toLowerCase() !== tagMatch[0].toLowerCase()) ok = false;
    const clsMatches = [...s.matchAll(/\.([a-zA-Z0-9_-]+)/g)];
    for (const m of clsMatches) if (!el.classList.contains(m[1])) ok = false;
    const attrMatches = [...s.matchAll(/\[([^=\]]+)(?:="([^"]*)")?\]/g)];
    for (const m of attrMatches) {
      const val = el.getAttribute(m[1]) ?? (m[1].startsWith("data-") ? el.dataset[m[1].slice(5)] : null);
      if (val === null || val === undefined) ok = false;
      else if (m[2] !== undefined && String(val) !== m[2]) ok = false;
    }
    if (ok) return true;
  }
  return false;
}

export class MockDocument {
  constructor() {
    this.defaultView = {
      document: this,
      requestAnimationFrame: fn => setTimeout(fn, 0),
      cancelAnimationFrame: id => clearTimeout(id),
      addEventListener() {},
      removeEventListener() {},
      setTimeout,
      clearTimeout,
    };
    this.documentElement = { lang: "en" };
    this.activeElement = null;
    this.body = new MockElement("body", this);
  }
  createElement(tag) { return new MockElement(tag, this); }
}
printsAs(MockDocument, describeDocument);

let installed = false;
export const obsidianState = {
  language: "en",
  notices: [],
  openModals: [],
  requestUrlImpl: async () => ({ status: 500, headers: {}, text: "" }),
  setIcon() {},
  TFile: null,
  TFolder: null,
};

export function installObsidianMock() {
  if (installed) return obsidianState;
  installed = true;

  class TAbstractFile {
    constructor(filePath) {
      this.path = filePath;
      this.name = filePath.split("/").pop() || "";
    }
  }
  class TFile extends TAbstractFile {
    constructor(filePath) {
      super(filePath);
      const dot = this.name.lastIndexOf(".");
      this.extension = dot === -1 ? "" : this.name.slice(dot + 1);
      this.basename = dot === -1 ? this.name : this.name.slice(0, dot);
    }
  }
  class TFolder extends TAbstractFile {
    constructor(filePath) {
      super(filePath);
      this.children = [];
    }
  }
  class Vault {
    static recurseChildren(folder, fn) {
      if (!folder || !(folder instanceof TFolder)) return;
      for (const child of folder.children) {
        fn(child);
        if (child instanceof TFolder) Vault.recurseChildren(child, fn);
      }
    }
  }
  class Notice {
    constructor(message) { this.message = String(message); obsidianState.notices.push(this.message); }
  }
  class Plugin {
    constructor(app, manifest) { this.app = app; this.manifest = manifest || { id: "orbit-projects", dir: ".obsidian/plugins/orbit-projects", version: "0.0.1" }; }
    registerView() {}
    addCommand() {}
    registerEvent() {}
    registerDomEvent() {}
    register() {}
    registerInterval(id) { return id; }
    addRibbonIcon(icon, title, callback) {
      const el = new MockElement("div", this.app?._doc);
      el.setAttribute("aria-label", title);
      (this.app._ribbon ||= []).push({ id: `${this.manifest.id}:${title}`, icon, title, callback, el });
      return el;
    }
    addSettingTab(tab) { this._settingTab = tab; }
    async loadData() { return this.app._pluginData?.clone?.() ?? structuredClone(this.app._pluginData ?? null); }
    async saveData(data) { this.app._savedData.push(structuredClone(data)); this.app._pluginData = structuredClone(data); }
  }
  class PluginSettingTab {
    constructor(app, plugin) { this.app = app; this.plugin = plugin; this.containerEl = new MockElement("div", app?._doc); }
  }
  class Modal {
    constructor(app) {
      this.app = app;
      this.modalEl = new MockElement("div", app?._doc);
      this.titleEl = new MockElement("div", app?._doc);
      this.contentEl = new MockElement("div", app?._doc);
      this.modalEl.appendChild(this.titleEl);
      this.modalEl.appendChild(this.contentEl);
    }
    open() { obsidianState.openModals.push(this); this.onOpen?.(); }
    close() { this.onClose?.(); }
    onOpen() {}
    onClose() {}
  }
  class ItemView {
    constructor(leaf) {
      this.leaf = leaf;
      this.app = leaf?.app;
      const doc = leaf?.app?._doc || new MockDocument();
      this.containerEl = new MockElement("div", doc);
      this.contentEl = new MockElement("div", doc);
      this.containerEl.appendChild(this.contentEl);
      doc.body.appendChild(this.containerEl);
    }
    registerEvent() {}
    registerDomEvent() {}
    getState() { return {}; }
    async setState() {}
  }
  printsAs(ItemView, describeView);
  class Setting {
    constructor(parent) {
      this.settingEl = parent.createDiv("setting-item");
      this.nameEl = this.settingEl.createDiv("setting-item-name");
      this.descEl = this.settingEl.createDiv("setting-item-description");
      this.controlEl = this.settingEl.createDiv("setting-item-control");
    }
    setName(v) { this.nameEl.textContent = v; return this; }
    setDesc(v) { this.descEl.textContent = v; return this; }
    setHeading() { this.settingEl.classList.add("setting-item-heading"); return this; }
    setDisabled(v) { this.settingEl.dataset.disabled = String(Boolean(v)); return this; }
    addText(fn) {
      const inputEl = this.controlEl.createEl("input");
      inputEl.type = "text";
      const ctrl = {
        inputEl,
        setValue: v => { inputEl.value = String(v ?? ""); return ctrl; },
        getValue: () => inputEl.value,
        setPlaceholder: v => { inputEl.placeholder = String(v ?? ""); return ctrl; },
        setDisabled: v => { inputEl.disabled = Boolean(v); return ctrl; },
        onChange: cb => { inputEl.addEventListener("input", () => cb(inputEl.value)); return ctrl; },
      };
      fn(ctrl);
      return this;
    }
    addDropdown(fn) {
      const selectEl = this.controlEl.createEl("select");
      const ctrl = {
        selectEl,
        addOption: (value, text) => { const o = selectEl.createEl("option"); o.value = value; o.textContent = text; return ctrl; },
        setValue: v => { selectEl.value = String(v ?? ""); return ctrl; },
        onChange: cb => { selectEl.addEventListener("change", () => cb(selectEl.value)); return ctrl; },
      };
      fn(ctrl);
      return this;
    }
  }

  const mockObsidian = {
    Plugin, PluginSettingTab, Modal, ItemView, Setting, Notice, TFile, TFolder, Vault,
    getLanguage: () => obsidianState.language,
    setIcon: (...args) => obsidianState.setIcon(...args),
    requestUrl: opts => obsidianState.requestUrlImpl(opts),
    _TFile: TFile, _TFolder: TFolder,
  };

  const origLoad = Module._load;
  Module._load = function (request, parent, isMain) {
    if (request === "obsidian") return mockObsidian;
    return origLoad.call(this, request, parent, isMain);
  };
  obsidianState.TFile = TFile;
  obsidianState.TFolder = TFolder;
  return obsidianState;
}

export const OBSIDIAN_SECRET_ID = /^[a-z0-9-]+$/;
export const OBSIDIAN_SECRET_ID_MAX_LENGTH = 64;

export function obsidianSecretStorage(secrets = new Map(), { withDelete = true } = {}) {
  const valid = id => typeof id === "string" && OBSIDIAN_SECRET_ID.test(id) && id.length <= OBSIDIAN_SECRET_ID_MAX_LENGTH;
  const storage = {
    getSecret: id => (secrets.has(id) ? secrets.get(id) : null),
    setSecret: (id, val) => {
      if (!valid(id)) throw new Error("The secret ID is invalid.");
      secrets.set(id, String(val));
    },
    listSecrets: () => [...secrets.keys()],
  };
  if (withDelete) storage.deleteSecret = id => secrets.delete(id);
  return storage;
}

export function recordAdapterWrites(app) {
  const writes = [];
  const adapter = app.vault.adapter;
  for (const method of ["write", "append", "remove", "mkdir"]) {
    const original = adapter[method];
    if (typeof original !== "function") continue;
    adapter[method] = async (path, ...rest) => { writes.push({ method, path }); return original(path, ...rest); };
  }
  for (const method of ["create", "modify", "append", "createFolder"]) {
    const original = app.vault[method];
    if (typeof original !== "function") continue;
    app.vault[method] = async (target, ...rest) => { writes.push({ method: `vault.${method}`, path: typeof target === "string" ? target : target?.path }); return original(target, ...rest); };
  }
  return writes;
}

function makeListeners() {
  const map = new Map();
  return {
    on(name, fn) { if (!map.has(name)) map.set(name, []); map.get(name).push(fn); return { name, fn }; },
    trigger(name, ...args) { for (const fn of [...(map.get(name) || [])]) fn(...args); },
  };
}

export function createMockApp({
  files = {},
  fileStats = null,
  plugins = {},
  enabledPlugins = [],
  data = null,
  localStorage = {},
  basePath = "",
  frontmatterTransform = null,
} = {}) {
  const { TFile, TFolder } = installObsidianMock();
  const doc = new MockDocument();
  globalThis.window ??= doc.defaultView;

  const store = new Map(Object.entries(files));
  let storeVersion = 1;
  const origSet = store.set.bind(store);
  const origDelete = store.delete.bind(store);
  const origClear = store.clear.bind(store);
  store.set = (k, v) => { storeVersion++; return origSet(k, v); };
  store.delete = k => { storeVersion++; return origDelete(k); };
  store.clear = () => { storeVersion++; return origClear(); };

  const vaultEvents = makeListeners();
  const metaEvents = makeListeners();
  const wsEvents = makeListeners();
  const secrets = new Map();
  const configFiles = new Map();
  const isConfigPath = p => String(p).startsWith(`${CONFIG_DIR}/`);
  const filesOf = p => (isConfigPath(p) ? configFiles : store);
  const localStore = new Map(Object.entries(localStorage));

  let cachedTreeVersion = -1;
  let cachedTree = null;
  const fmCache = new Map();

  const buildTree = () => {
    if (cachedTree && cachedTreeVersion === storeVersion) return cachedTree;
    const folders = new Map([["", new TFolder("")]]);
    const ensureFolder = folderPath => {
      if (!folderPath) return folders.get("");
      if (folders.has(folderPath)) return folders.get(folderPath);
      const slash = folderPath.lastIndexOf("/");
      const parentPath = slash === -1 ? "" : folderPath.slice(0, slash);
      const parent = ensureFolder(parentPath);
      const folder = new TFolder(folderPath);
      folders.set(folderPath, folder);
      parent.children.push(folder);
      return folder;
    };
    const fileObjs = new Map();
    for (const p of store.keys()) {
      const slash = p.lastIndexOf("/");
      const dir = slash === -1 ? "" : p.slice(0, slash);
      const parent = ensureFolder(dir);
      const f = new TFile(p);
      if (fileStats && typeof fileStats.get === "function" && fileStats.has(p)) {
        f.stat = fileStats.get(p);
      }
      fileObjs.set(p, f);
      parent.children.push(f);
    }
    cachedTreeVersion = storeVersion;
    cachedTree = { folders, fileObjs };
    return cachedTree;
  };

  const app = {
    _doc: doc,
    _files: store,
    _pluginData: data ? structuredClone(data) : null,
    _savedData: [],
    _secrets: secrets,
    _localStorage: localStore,
    loadLocalStorage: key => (localStore.has(key) ? localStore.get(key) : null),
    saveLocalStorage: (key, val) => { if (val === undefined || val === null) localStore.delete(key); else localStore.set(key, structuredClone(val)); },
    _configFiles: configFiles,
    secretStorage: obsidianSecretStorage(secrets),
    plugins: {
      plugins,
      enabledPlugins: new Set(enabledPlugins),
    },
    vault: {
      config: { language: obsidianState.language },
      getConfig: k => (k === "language" ? obsidianState.language : undefined),
      getRoot: () => buildTree().folders.get(""),
      getAbstractFileByPath(p) {
        const { folders, fileObjs } = buildTree();
        return fileObjs.get(p) || folders.get(p) || null;
      },
      async read(file) { return store.get(typeof file === "string" ? file : file.path) ?? ""; },
      async cachedRead(file) { return store.get(typeof file === "string" ? file : file.path) ?? ""; },
      async process(file, fn) {
        const previous = await app.vault.read(file);
        const next = fn(previous);
        if (next !== previous) await app.vault.modify(file, next);
        return next;
      },
      async modify(file, content) {
        const p = typeof file === "string" ? file : file.path;
        store.set(p, content);
        vaultEvents.trigger("modify", app.vault.getAbstractFileByPath(p));
      },
      async create(p, content) {
        store.set(p, content);
        const f = app.vault.getAbstractFileByPath(p);
        vaultEvents.trigger("create", f);
        return f;
      },
      async createFolder() {},
      on: (name, fn) => vaultEvents.on(name, fn),
      trigger: (name, ...args) => vaultEvents.trigger(name, ...args),
      configDir: CONFIG_DIR,
      adapter: {
        getBasePath: () => basePath || undefined,
        exists: async p => filesOf(p).has(p) || (isConfigPath(p) && [...configFiles.keys()].some(key => key.startsWith(`${p}/`))),
        read: async p => {
          const files = filesOf(p);
          if (!files.has(p)) throw new Error("ENOENT");
          return files.get(p);
        },
        write: async (p, content) => { filesOf(p).set(p, content); },
        remove: async p => { filesOf(p).delete(p); },
        mkdir: async () => {},
        list: async folder => {
          const prefix = `${folder}/`;
          const files = [...filesOf(prefix).keys()].filter(key => key.startsWith(prefix) && !key.slice(prefix.length).includes("/"));
          return { files, folders: [] };
        },
      },
    },
    fileManager: {
      async processFrontMatter(file, fn) {
        const p = typeof file === "string" ? file : file.path;
        const raw = store.get(p) ?? "";
        const fmMatch = /^(?:\uFEFF)?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(raw);
        const fm = {};
        if (fmMatch) {
          for (const line of fmMatch[1].split(/\r?\n/)) {
            const m = /^([^:\s]+)\s*:\s*(.*)$/.exec(line);
            if (m) {
              const rawVal = m[2].trim();
              if (rawVal.startsWith("[") && rawVal.endsWith("]")) {
                fm[m[1]] = rawVal.slice(1, -1).split(",").map(s => s.trim().replace(/^['"]|['"]$/g, "")).filter(Boolean);
              } else {
                fm[m[1]] = rawVal.replace(/^['"]|['"]$/g, "");
              }
            }
          }
        }
        fn(fm);
        if (frontmatterTransform) frontmatterTransform(fm, p, raw);
        const yamlLines = [];
        for (const [k, v] of Object.entries(fm)) {
          if (v === undefined) continue;
          if (Array.isArray(v)) {
            yamlLines.push(`${k}:`);
            for (const item of v) yamlLines.push(`  - ${item}`);
          } else {
            yamlLines.push(`${k}: ${v}`);
          }
        }
        const body = fmMatch ? raw.slice(fmMatch[0].length) : raw;
        const next = `---\n${yamlLines.join("\n")}\n---\n${body}`;
        store.set(p, next);
        metaEvents.trigger("changed", app.vault.getAbstractFileByPath(p));
      },
    },
    metadataCache: {
      getFileCache(file) {
        const p = typeof file === "string" ? file : file?.path;
        const raw = store.get(p) ?? "";
        const prev = fmCache.get(p);
        if (prev && prev.raw === raw) return prev.cache;
        const fmMatch = /^(?:\uFEFF)?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(raw);
        let cache;
        if (!fmMatch) {
          cache = { frontmatter: {} };
        } else {
          const frontmatter = {};
          for (const line of fmMatch[1].split(/\r?\n/)) {
            const m = /^([^:\s]+)\s*:\s*(.*)$/.exec(line);
            if (m) frontmatter[m[1]] = m[2].replace(/^['"]|['"]$/g, "");
          }
          cache = { frontmatter };
        }
        fmCache.set(p, { raw, cache });
        return cache;
      },
      on: (name, fn) => metaEvents.on(name, fn),
      trigger: (name, ...args) => metaEvents.trigger(name, ...args),
    },
    workspace: {
      on: (name, fn) => wsEvents.on(name, fn),
      trigger: (name, ...args) => wsEvents.trigger(name, ...args),
      onLayoutReady: fn => fn(),
      getLeavesOfType: () => [],
      getRightLeaf: () => null,
      getLeaf: () => null,
      revealLeaf: async () => {},
      getActiveFile: () => null,
      requestSaveLayout() {},
    },
  };
  printsAs(app, describeApp);
  return app;
}
