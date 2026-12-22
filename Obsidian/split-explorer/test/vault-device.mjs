import { createSandbox } from "../../orbit-testkit/loader.cjs";

import { createAdapter, isHidden, nameOf, normalizePath, parentOf } from "../../orbit-testkit/adapter.mjs";
import { createClock } from "../../orbit-testkit/clock.mjs";
import { createMemoryDisk } from "../../orbit-testkit/disk.mjs";
import { describeApp, printsAs } from "../../orbit-testkit/print.mjs";
import { createProgram } from "../../orbit-testkit/program.mjs";

const access = createSandbox({}).source("orbit-core/collab/access.js");

export const PLUGIN_ID = "orbit-split-explorer";
export const DATA_FILE = ".obsidian/plugins/orbit-split-explorer/data.json";
export const INDEX_LAG_MS = 5;
const PLUGIN_SOURCE = "split-explorer/src/plugin.js";
const CORE_SOURCE = "orbit-core/split-explorer/explorer-core.js";
const DISPLAYED = new Set(["md", "canvas", "base", "png", "pdf"]);
const LINK = /!?\[\[([^\]|#]*)(#[^\]|]*)?(?:\|[^\]]*)?\]\]|!?\[[^\]]*\]\((<[^>]*>|[^()\s]+)\)/g;
const WIKI = /^(!?\[\[)([^\]|]*)(\|[^\]]*)?(\]\])$/;
const EXTERNAL = /^[a-z][a-z0-9+.-]*:/i;

export function createBus(errors = []) {
  const listeners = new Map();
  return {
    on(name, listener) {
      const ref = { name, listener };
      if (!listeners.has(name)) listeners.set(name, []);
      listeners.get(name).push(ref);
      return ref;
    },
    offref(ref) {
      const list = listeners.get(ref?.name) ?? [];
      if (list.includes(ref)) list.splice(list.indexOf(ref), 1);
    },
    trigger(name, ...args) {
      for (const { listener } of [...(listeners.get(name) ?? [])]) {
        try {
          listener(...args);
        } catch (error) {
          errors.push(error);
        }
      }
    },
  };
}

class TAbstractFile {
  constructor(vault, path) {
    this.vault = vault;
    this.parent = null;
    this.setPath(path);
  }
  setPath(path) {
    this.path = path;
    this.name = path === "/" ? "" : nameOf(path);
  }
  getNewPathAfterRename(name) {
    const parent = parentOf(this.path);
    return parent ? parent + "/" + name : name;
  }
}

class TFile extends TAbstractFile {
  constructor(vault, path, stat) {
    super(vault, path);
    this.stat = stat;
    this.saving = 0;
  }
  setPath(path) {
    super.setPath(path);
    const dot = this.name.lastIndexOf(".");
    this.extension = dot > 0 ? this.name.slice(dot + 1).toLowerCase() : "";
    this.basename = dot > 0 ? this.name.slice(0, dot) : this.name;
  }
  getNewPathAfterRename(name) {
    return super.getNewPathAfterRename(this.extension ? name + "." + this.extension : name);
  }
}

class TFolder extends TAbstractFile {
  constructor(vault, path) {
    super(vault, path);
    this.children = [];
  }
  isRoot() {
    return this.path === "/";
  }
  getParentPrefix() {
    return this.isRoot() ? "" : this.path + "/";
  }
}

for (const kind of [TFile, TFolder]) printsAs(kind, item => kind.name + " " + item.path);

export function parseProperties(text) {
  const found = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text ?? "");
  if (!found) return { properties: null, body: text ?? "" };
  const properties = {};
  let key = null;
  for (const line of found[1].split(/\r?\n/)) {
    const item = /^\s+-\s+(.*)$/.exec(line);
    if (item && key) {
      if (!Array.isArray(properties[key])) properties[key] = [];
      properties[key].push(item[1]);
      continue;
    }
    const pair = /^([^:]+):\s*(.*)$/.exec(line);
    if (!pair) continue;
    key = pair[1].trim();
    properties[key] = pair[2] === "" ? null : pair[2];
  }
  return { properties, body: text.slice(found[0].length) };
}

function withProperties(properties, body) {
  const keys = Object.keys(properties);
  if (!keys.length) return body;
  const lines = keys.flatMap(key => {
    const value = properties[key];
    if (Array.isArray(value)) return [key + ":", ...value.map(item => "  - " + item)];
    return [value === null || value === undefined ? key + ":" : key + ": " + value];
  });
  return ["---", ...lines, "---", body].join("\n");
}

function createVault({ adapter, errors, config }) {
  const bus = createBus(errors);
  const items = new Map();
  const cached = new WeakMap();
  const root = new TFolder(null, "/");
  items.set("/", root);
  const folderAbove = path => items.get(parentOf(path) || "/") ?? null;
  const attach = item => {
    const parent = folderAbove(item.path);
    if (parent) parent.children.push(item);
    item.parent = parent;
    items.set(item.path, item);
  };
  const detach = item => {
    const siblings = item.parent?.children ?? [];
    if (siblings.includes(item)) siblings.splice(siblings.indexOf(item), 1);
    item.parent = null;
  };
  const follow = {
    "folder-created": path => { const item = new TFolder(vault, path); attach(item); bus.trigger("create", item); },
    "file-created": (path, _same, stat) => { const item = new TFile(vault, path, stat); attach(item); bus.trigger("create", item); },
    modified(path, _same, stat) {
      const item = items.get(path);
      if (!item) return;
      item.stat = stat;
      if (!item.saving) cached.delete(item);
      bus.trigger("modify", item);
    },
    renamed(to, from) {
      const item = items.get(from);
      if (!item) return;
      detach(item);
      items.delete(from);
      item.setPath(to);
      attach(item);
      bus.trigger("rename", item, from);
    },
    raw: path => bus.trigger("raw", path),
  };
  follow["file-removed"] = follow["folder-removed"] = path => {
    const item = items.get(path);
    if (!item) return;
    detach(item);
    items.delete(path);
    bus.trigger("delete", item);
  };
  const saving = async (item, work) => {
    item.saving += 1;
    try {
      return await work();
    } finally {
      item.saving -= 1;
    }
  };
  const vault = {
    ...bus,
    adapter,
    configDir: ".obsidian",
    getRoot: () => root,
    getAbstractFileByPath: path => items.get(path) ?? null,
    getAbstractFileByPathInsensitive: path => items.get(path) ?? [...items.values()].find(item => item.path.toLowerCase() === path.toLowerCase()) ?? null,
    getFileByPath: path => (items.get(path) instanceof TFile ? items.get(path) : null),
    getAllLoadedFiles: () => [...items.values()],
    getFiles: () => [...items.values()].filter(item => item instanceof TFile),
    getMarkdownFiles: () => vault.getFiles().filter(item => item.extension === "md"),
    getConfig: key => config[key],
    getAvailablePath(base, extension) {
      const named = count => base + (count ? " " + count : "") + (extension ? "." + extension : "");
      let count = 0;
      while (vault.getAbstractFileByPathInsensitive(named(count))) count += 1;
      return named(count);
    },
    async create(path, text) {
      const clean = normalizePath(path);
      if (await adapter.exists(clean)) throw new Error("File already exists.");
      await adapter.write(clean, text);
      return items.get(clean) ?? null;
    },
    async createFolder(path) {
      const clean = normalizePath(path);
      if (await adapter.exists(clean)) throw new Error("Folder already exists.");
      await adapter.mkdir(clean);
      return items.get(clean) ?? null;
    },
    async read(item) {
      const text = (await adapter.read(item.path)).replace(/^\uFEFF/, "");
      cached.set(item, text);
      return text;
    },
    cachedRead: async item => (cached.has(item) ? cached.get(item) : vault.read(item)),
    modify: (item, text) => saving(item, async () => { await adapter.write(item.path, text); cached.set(item, text); }),
    process: (item, change) => saving(item, async () => { const text = await adapter.process(item.path, change); cached.set(item, text); return text; }),
    rename: async (item, to) => { const clean = normalizePath(to); if (item.path !== clean) await adapter.rename(item.path, clean); },
    copy: async (item, to) => { await adapter.copy(item.path, normalizePath(to)); return items.get(normalizePath(to)) ?? null; },
    delete: (item, force = false) => (item instanceof TFolder ? adapter.rmdir(item.path, force) : adapter.remove(item.path)),
    open: () => adapter.watch((kind, path, other, stat) => follow[kind]?.(path, other, stat)),
  };
  return vault;
}

function createMetadataCache({ vault, disk, clock, errors, config }) {
  const bus = createBus(errors);
  const caches = new Map();
  const waiting = new Set();
  const cleaned = [];
  const parse = text => {
    const { properties } = parseProperties(text);
    const refs = [...text.matchAll(LINK)].flatMap(found => {
      const wiki = found[3] === undefined;
      const target = wiki ? found[1] + (found[2] ?? "") : found[3].replace(/^<|>$/g, "");
      if (!wiki && EXTERNAL.test(target)) return [];
      let link = target;
      if (!wiki) try { link = decodeURIComponent(target); } catch {}
      return [{ original: found[0], link, position: { start: { offset: found.index }, end: { offset: found.index + found[0].length } } }];
    });
    return {
      ...(properties ? { frontmatter: properties } : {}),
      links: refs.filter(ref => !ref.original.startsWith("!")),
      embeds: refs.filter(ref => ref.original.startsWith("!")),
    };
  };
  const work = () => {
    const batch = [...waiting];
    waiting.clear();
    for (const item of batch) {
      const text = vault.getAbstractFileByPath(item.path) === item ? disk.text(item.path) : null;
      if (text === null) continue;
      caches.set(item.path, parse(text));
      bus.trigger("changed", item, text, caches.get(item.path));
    }
    bus.trigger("resolved");
    for (const callback of cleaned.splice(0)) callback();
  };
  const later = item => {
    if (item.extension !== "md") return;
    if (!waiting.size) clock.setTimeout(work, INDEX_LAG_MS);
    waiting.add(item);
  };
  vault.on("create", later);
  vault.on("modify", later);
  vault.on("delete", item => caches.delete(item.path));
  vault.on("rename", (item, from) => {
    if (!caches.has(from)) return;
    caches.set(item.path, caches.get(from));
    caches.delete(from);
  });
  const cache = {
    ...bus,
    getFileCache: item => (item.extension === "md" ? caches.get(item.path) ?? null : {}),
    getLinkpathDest(link, source) {
      if (!link) return [vault.getFileByPath(source)].filter(Boolean);
      const wanted = link.toLowerCase();
      const files = vault.getFiles();
      const named = name => files.filter(item => item.name.toLowerCase() === nameOf(name));
      const exact = nameOf(wanted).includes(".") ? named(wanted) : [];
      const path = exact.length ? wanted : wanted + ".md";
      const candidates = exact.length ? exact : named(path);
      if (!path.includes("/") && candidates.length === 1) return candidates;
      let from = parentOf(source).toLowerCase();
      let sought = path.replace(/^\.\/(?=\.\.\/)/, "");
      if (/^\.\.?\//.test(sought)) {
        for (; sought.startsWith("../"); sought = sought.slice(3)) from = parentOf(from);
        from = from ? from + "/" : "";
        sought = from + sought.replace(/^\.\//, "");
      }
      sought = sought.replace(/^\//, "");
      const whole = candidates.find(item => item.path.toLowerCase() === sought);
      if (whole || wanted.startsWith("/")) return whole ? [whole] : [];
      const inside = item => item.path.toLowerCase().startsWith(from);
      const ending = candidates.filter(item => item.path.toLowerCase().endsWith(sought)).sort((left, right) => left.path.length - right.path.length);
      return [...ending.filter(inside), ...ending.filter(item => !inside(item))];
    },
    getFirstLinkpathDest: (link, source) => cache.getLinkpathDest(link, source)[0] ?? null,
    fileToLinktext(item, source, bare = true) {
      const full = item.extension === "md" && bare ? item.path.slice(0, -3) : item.path;
      if (config.newLinkFormat === "absolute") return full;
      if (config.newLinkFormat === "relative") {
        let up = "";
        let folder = parentOf(source);
        for (; folder && !full.startsWith(folder + "/"); folder = parentOf(folder)) up += "../";
        return up + (folder ? full.slice(folder.length + 1) : full);
      }
      const short = item.extension === "md" && bare ? item.basename : item.name;
      const found = cache.getLinkpathDest(short, source);
      return found.length === 1 && found[0] === item ? short : full;
    },
    iterateAllRefs(callback) {
      for (const [path, { links, embeds }] of caches) for (const ref of [...links, ...embeds]) callback(path, ref);
    },
    async updateInternalLinks(changes) {
      for (const [path, edits] of changes) {
        const item = vault.getFileByPath(path);
        if (item) await vault.process(item, text => [...edits].sort((left, right) => right.reference.position.start.offset - left.reference.position.start.offset)
          .reduce((out, { reference: { position }, change }) => out.slice(0, position.start.offset) + change + out.slice(position.end.offset), text));
      }
    },
    onCleanCache: callback => (waiting.size ? void cleaned.push(callback) : callback()),
    readAll: () => { for (const item of vault.getMarkdownFiles()) caches.set(item.path, parse(disk.text(item.path) ?? "")); },
  };
  return cache;
}

function changedLink(reference, link) {
  const wiki = WIKI.exec(reference.original);
  if (wiki) return wiki[1] + link + (wiki[3] ?? "") + wiki[4];
  return reference.original.replace(/\((?:<[^>]*>|[^()\s]+)\)$/, () => "(" + link.replace(/ /g, "%20") + ")");
}

function createFileManager({ vault, metadataCache, config }) {
  let running = null;
  let tail = Promise.resolve();
  const splitLink = link => ({ path: link.split("#")[0], subpath: link.includes("#") ? link.slice(link.indexOf("#")) : "" });
  const manager = {
    renameFile: (item, to) => manager.runAsyncLinkUpdate(() => vault.rename(item, to)),
    async runAsyncLinkUpdate(work) {
      if (running) {
        running.push(work);
        return;
      }
      const turn = tail.then(async () => {
        await new Promise(resolve => { metadataCache.onCleanCache(resolve); });
        const refs = [];
        metadataCache.iterateAllRefs((path, reference) => {
          const found = metadataCache.getLinkpathDest(splitLink(reference.link).path, path);
          if (found.length) refs.push({ source: vault.getFileByPath(path), reference, target: found[0], paths: found.map(item => item.path) });
        });
        try {
          running = [];
          await work(refs);
          while (running.length) await Promise.all(running.splice(0).map(more => more(refs)));
        } finally {
          running = null;
        }
        if (config.alwaysUpdateLinks) await metadataCache.updateInternalLinks(manager.linkChanges(refs));
      });
      tail = turn.catch(() => {});
      await turn;
    },
    linkChanges(refs) {
      const changes = new Map();
      for (const { source, reference, target, paths } of refs) {
        const { path, subpath } = splitLink(reference.link);
        const now = metadataCache.getLinkpathDest(path, source.path).map(item => item.path);
        if (now.length && now.join("\n") === paths.join("\n")) continue;
        const link = metadataCache.fileToLinktext(target, source.path, WIKI.test(reference.original)) + subpath;
        if (link === reference.link) continue;
        if (!changes.has(source.path)) changes.set(source.path, []);
        changes.get(source.path).push({ reference, change: changedLink(reference, link) });
      }
      return changes;
    },
    processFrontMatter: (item, change) => vault.process(item, text => {
      const { properties, body } = parseProperties(text);
      const next = properties ?? {};
      change(next);
      return withProperties(next, body);
    }),
    getNewFileParent: () => vault.getRoot(),
    async getOrCreateFolder(path) {
      if (!path || path === "/") return vault.getRoot();
      const item = vault.getAbstractFileByPathInsensitive(path);
      return item instanceof TFolder ? item : vault.createFolder(path);
    },
    async createNewFile(parent, name, extension = "md", text = "") {
      const prefix = (parent ?? vault.getRoot()).getParentPrefix();
      const bare = (name ?? "Untitled").trim().replace(new RegExp("\\." + extension + "$", "i"), "");
      const path = vault.getAvailablePath(prefix + normalizePath(bare), extension);
      const folder = await manager.getOrCreateFolder(parentOf(path));
      return vault.create(folder.getParentPrefix() + nameOf(path), text);
    },
    async createNewFolder(parent) {
      const path = vault.getAvailablePath((parent ?? vault.getRoot()).getParentPrefix() + "Untitled");
      await vault.createFolder(path);
      return vault.getAbstractFileByPath(path);
    },
  };
  return manager;
}

const TEXT_METHODS = new Set(["createDiv", "createSpan", "createEl"]);

export function createElement() {
  const listeners = new Map();
  const element = {
    children: [], dataset: {}, isConnected: true, textContent: "",
    addEventListener(type, listener) { listeners.set(type, listener); },
    append(...nodes) { for (const node of nodes) element.children.push(node); element.textContent = element.children.map(child => child.textContent).join(" "); },
    setText(text) { element.textContent = String(text); },
    click: () => listeners.get("click")?.({ stopPropagation() {}, preventDefault() {} }),
    querySelector: () => null,
    querySelectorAll: () => [],
  };
  const answer = new Proxy(element, {
    get(target, key) {
      if (key in target || typeof key === "symbol") return target[key];
      if (TEXT_METHODS.has(key)) return (first, options) => { const child = createElement(); child.textContent = (typeof first === "object" ? first : options)?.text ?? ""; target.children.push(child); return child; };
      return () => undefined;
    },
  });
  return printsAs(answer, () => "element");
}

function createObsidian({ clock, disk, storage, options }) {
  const errors = [];
  const notices = [];
  const config = { showUnsupportedFiles: false, alwaysUpdateLinks: true, newLinkFormat: "shortest", ...options.config };
  const adapter = createAdapter(disk, { clock });
  const vault = createVault({ adapter, errors, config });
  const metadataCache = createMetadataCache({ vault, disk, clock, errors, config });
  const fileManager = createFileManager({ vault, metadataCache, config });
  const shown = { modal: null, picker: null };

  class Notice {
    constructor(message) {
      this.message = typeof message === "string" ? message : message.children.map(child => child.textContent).join(" ");
      this.button = typeof message === "string" ? null : message.children.find(child => child.className) ?? null;
      notices.push(this);
    }
    hide() {}
  }
  class Component {
    constructor() {
      this.cleanups = [];
      this.commands = [];
    }
    register(cleanup) { this.cleanups.push(cleanup); }
    registerEvent(ref) { this.cleanups.push(() => { for (const source of [vault, metadataCache, app.workspace]) source.offref(ref); }); }
    registerDomEvent() {}
    registerView() {}
    addSettingTab() {}
    addCommand(command) { this.commands.push(command); return { ...command }; }
    unload() { this.onunload?.(); for (const cleanup of this.cleanups.splice(0).reverse()) cleanup(); }
  }
  class Plugin extends Component {
    constructor(owner, manifest) {
      super();
      this.app = owner;
      this.manifest = manifest;
    }
    async loadData() {
      try {
        return JSON.parse(await adapter.read(DATA_FILE));
      } catch (error) {
        return error.code === "ENOENT" ? null : undefined;
      }
    }
    async saveData(data) {
      try {
        await adapter.write(DATA_FILE, JSON.stringify(data, null, 2));
      } catch {}
    }
  }
  class Modal {
    constructor(owner) {
      this.app = owner;
      for (const name of ["contentEl", "titleEl", "modalEl"]) this[name] = createElement();
    }
    open() { shown.modal = this; this.onOpen?.(); }
    close() { this.onClose?.(); }
  }
  class FuzzySuggestModal extends Modal {
    open() { shown.picker = this; }
  }
  const debounce = (work, waitMs = 0, again = false) => {
    let timer = null;
    let last = [];
    const run = () => { timer = null; return work(...last); };
    const later = (...args) => {
      last = args;
      if (timer !== null && again) clock.clearTimeout(timer);
      if (timer === null || again) timer = clock.setTimeout(run, waitMs);
      return later;
    };
    later.cancel = () => { if (timer !== null) clock.clearTimeout(timer); timer = null; return later; };
    later.run = () => { if (timer === null) return undefined; clock.clearTimeout(timer); return run(); };
    return later;
  };
  const agentLeaf = { view: {}, parent: null, detach() {} };
  const leaves = { "split-explorer-agent": options.split === false ? [] : [agentLeaf], ...options.leaves };
  const installed = Object.fromEntries(Object.entries(options.plugins ?? {}).filter(([, plugin]) => plugin));
  const app = {
    vault,
    metadataCache,
    fileManager,
    viewRegistry: { on: () => ({}), isExtensionRegistered: extension => DISPLAYED.has(extension), getViewCreatorByType: () => null },
    workspace: {
      ...createBus(errors),
      activeLeaf: null,
      layoutReady: true,
      onLayoutReady: callback => callback(),
      getLeavesOfType: type => leaves[type] ?? [],
      getActiveFile: () => null,
      getMostRecentLeaf: () => null,
      requestSaveLayout() {},
    },
    plugins: { plugins: installed, enabledPlugins: new Set(options.enabledPlugins ?? Object.keys(installed)), manifests: {}, getPlugin: id => installed[id] ?? null },
    dragManager: {},
    loadLocalStorage: key => (storage.has(key) ? structuredClone(storage.get(key)) : null),
    saveLocalStorage: (key, value) => { if (value === null || value === undefined) storage.delete(key); else storage.set(key, structuredClone(value)); },
  };
  printsAs(app, describeApp);
  const exports = {
    TAbstractFile, TFile, TFolder, Notice, Component, Plugin, Modal, FuzzySuggestModal, debounce, normalizePath,
    PluginSettingTab: class { constructor(owner, plugin) { Object.assign(this, { app: owner, plugin, containerEl: createElement() }); } },
    Setting: class {}, SettingGroup: class {}, Menu: class {}, ItemView: class {}, AbstractInputSuggest: class {}, FileSystemAdapter: class {}, Keymap: {},
    Scope: class { register() {} },
    moment: { locale: () => "en" },
    setIcon() {},
    setTooltip() {},
  };
  return { app, exports, errors, notices, shown };
}

export function identityWith({ actor = null, admins = ["maint"], language = "en", rules = {}, enforce = false, protection, managed = true, loading = false, ...api } = {}) {
  const state = { actor, admins, rules, enforce, protection, managed, loading };
  let moves = null;
  const plugin = {
    settings: { language },
    getActor: () => state.actor,
    api: {
      version: 1,
      getActor: () => state.actor,
      preferences: () => ({ language }),
      admins: () => [...state.admins],
      journalRevision: () => "1",
      moves: { current: () => moves?.current() ?? Promise.resolve(true), history: path => moves?.history(path) ?? [] },
      access: {
        version: 1,
        can: (action, path, { to = null } = {}) => access.can(state, state.actor, action, path, { to }),
        effective: path => access.effective(state.rules, path),
        rules: () => structuredClone(state.rules),
      },
      ...api,
    },
  };
  return {
    state, plugin: printsAs(plugin, () => "Identity of " + (state.actor ?? "nobody")),
    setMoves(index) { moves?.dispose(); moves = index; },
  };
}

export function syncWith({ maintainers = ["maint"], managed = true, editable = true, local = ["author", "history"], policy = "shared", keys } = {}) {
  const state = { maintainers, managed, editable, local, policy, ...(keys ? { keys } : {}) };
  return { state, plugin: { api: { teamSettings: () => ({ ...state, maintainers: [...state.maintainers] }), status: () => ({ state: "synced" }) } } };
}

export const TEAM_FILES = Object.freeze({
  "Tools/obsidian/sync.json": JSON.stringify({ schema: 1, maintainers: ["maint"], plugins: {} }),
  "Tools/obsidian/protection.json": JSON.stringify({ schema: 1, paths: ["AGENTS.md", ".split-explorer", "Guides/", "Tools/"], allow: [] }),
  "Collaboration/store.json": "{}",
});
export const TEAM_PROTECTION = Object.freeze(JSON.parse(TEAM_FILES["Tools/obsidian/protection.json"]));

export async function createDevice({ files = {}, settings = null, deviceId = "aaaaaaaa", storage = {}, clock = createClock(), disk = null, platform = "darwin", identity = null, sync = null, onProgram = null, offsetMs = 0, ...options } = {}) {
  const kept = new Map(Object.entries({ "split-explorer-device": deviceId, "split-explorer-set-up": "1", ...storage }));
  const ownDisk = disk ?? createMemoryDisk({ ".obsidian/": null, ...files, ...(settings ? { [DATA_FILE]: JSON.stringify(settings) } : {}) }, { clock, platform });
  if (identity) identity.state.protection ??= JSON.parse(files["Tools/obsidian/protection.json"] ?? "null");
  let host = null;
  let plugin = null;
  const plugins = { "orbit-identity": identity?.plugin ?? null, "orbit-sync": sync?.plugin ?? null, ...options.plugins };
  const program = createProgram({
    clock,
    disk: ownDisk,
    offsetMs,
    obsidian: () => {
      host = createObsidian({ clock, disk: ownDisk, storage: kept, options: { ...options, plugins } });
      return host.exports;
    },
    globals: {
      document: printsAs({ body: null, addEventListener() {}, createElement, createDocumentFragment: createElement, createTextNode: text => ({ textContent: text }) }, () => "document"),
      ...options.globals,
      console: { ...console, error: (...args) => host.errors.length < 200 && device.logged.push(args.map(part => part?.message ?? String(part)).join(" ")), warn: (...args) => device.logged.push(args.map(part => part?.message ?? String(part)).join(" ")) },
    },
  });
  const open = async () => {
    const { app } = host;
    await app.vault.open();
    app.metadataCache.readAll();
    const Plugin = options.coreOnly ? program.source(CORE_SOURCE).SplitExplorerCorePlugin : program.source(PLUGIN_SOURCE);
    plugin = new Plugin(app, { id: PLUGIN_ID, version: "0.1.0" });
    app.plugins.plugins[PLUGIN_ID] = plugin;
    onProgram?.(device);
    await plugin.onload();
  };
  const device = {
    clock,
    disk: ownDisk,
    faults: ownDisk.faults,
    storage: kept,
    logged: [],
    get app() { return host.app; },
    get plugin() { return plugin; },
    get obsidian() { return host.exports; },
    get modal() { return host.shown.modal; },
    get picker() { return host.shown.picker; },
    notices: () => host.notices.map(notice => notice.message),
    forgetNotices: () => host.notices.splice(0).map(notice => notice.message),
    lastNotice: () => host.notices.at(-1) ?? null,
    source: path => program.source(path),
    item: path => host.app.vault.getAbstractFileByPath(path),
    items: (...paths) => paths.map(path => { const item = device.item(path); if (!item) throw new Error("Nothing is at " + path); return item; }),
    text: path => ownDisk.text(path),
    paths: () => ownDisk.paths().filter(path => !path.startsWith(".obsidian/") && !path.startsWith("Tools/obsidian/")),
    properties: path => parseProperties(ownDisk.text(path)).properties,
    on: work => clock.until(work),
    async settle() {
      for (let round = 0; round < 3; round += 1) {
        await clock.advance(400);
        await clock.until(Promise.all([plugin.vaultWrite, plugin.settingsWrite, plugin.historyWrite, plugin.moves.moveQueue].map(work => Promise.resolve(work).catch(() => {}))));
      }
      if (host.errors.length) throw host.errors[0];
    },
    async history() {
      await device.settle();
      return clock.until(plugin.loadHistory());
    },
    shared: () => ownDisk.paths().filter(path => !path.startsWith(".obsidian/") && !path.startsWith(".git/")),
    async pull(changes, { settle = true } = {}) {
      const { workspace } = host.app;
      const paths = Object.keys(changes);
      const announced = {
        added: paths.filter(path => changes[path] !== null && !ownDisk.exists(path)),
        modified: paths.filter(path => changes[path] !== null && ownDisk.exists(path)),
        deleted: paths.filter(path => changes[path] === null),
      };
      workspace.trigger("orbit-sync:pulling", announced);
      if (identity?.setMoves && announced.added.length && announced.deleted.length) {
        const { PathMoves } = program.source("orbit-collab-core/path-moves.js");
        const commit = { sha: "a".repeat(40), at: clock.now(), changes: [
          ...announced.deleted.map(oldPath => ({ status: "D", oldPath, oldBlob: device.text(oldPath) })),
          ...announced.added.map(path => ({ status: "A", path, newBlob: changes[path] })),
        ] };
        const git = { available: async () => true, head: async () => commit.sha, changes: async () => [commit] };
        const moves = new PathMoves({ app: host.app, index: null, git });
        identity.setMoves(moves);
        await moves.refresh();
      }
      for (const [path, text] of Object.entries(changes)) {
        if (text === null) ownDisk.outside.remove(path);
        else ownDisk.outside.write(path, text);
      }
      workspace.trigger("orbit-sync:pulled", announced);
      if (settle) await device.settle();
    },
    pullFrom(other, options) {
      const theirs = other.shared();
      const changes = Object.fromEntries(theirs.filter(path => device.text(path) !== other.text(path)).map(path => [path, other.text(path)]));
      for (const path of device.shared()) if (!theirs.includes(path)) changes[path] = null;
      return device.pull(changes, options);
    },
    async open() {
      await clock.until(open());
      await clock.advance(3000);
      await device.settle();
      return device;
    },
    async restart() {
      program.restart();
      return device.open();
    },
    dispose() {
      identity?.setMoves?.(null);
      program.end();
      host.app.vault.adapter.unwatch();
    },
  };
  printsAs(device, () => "device " + deviceId + (identity ? " of " + identity.state.actor : ""));
  return options.closed ? device : device.open();
}

export async function team(t, { identity = identityWith({ actor: "bob", enforce: true }), files, ...options } = {}) {
  const d = await createDevice({
    identity, ...options,
    files: { ...TEAM_FILES, "Work/a.md": "a", "Other/b.md": "b", "Guides/g.md": "g", ...files },
  });
  t.after(() => d.dispose());
  return { d, policy: d.plugin.suite, identity };
}

export function watchConfirm({ obsidian }) {
  let confirm = null;
  obsidian.Setting.prototype.addButton = function (build) {
    let primary = false;
    build({
      setButtonText() { return this; },
      setCta() { primary = true; return this; },
      onClick(run) { if (primary) confirm = run; return this; },
    });
    return this;
  };
  return () => {
    const last = confirm;
    confirm = null;
    return last;
  };
}

export { TFile, TFolder, isHidden };
