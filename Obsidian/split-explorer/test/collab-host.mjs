import { loadPlugin, vault } from "./load-plugin.mjs";
import { describeApp, printsAs } from "../../orbit-testkit/print.mjs";

export function memoryAdapter(initial = {}) {
  const files = new Map(Object.entries(initial));
  const folders = new Set();
  const calls = [];
  const note = (name, path) => calls.push([name, path]);
  const isFolder = path => folders.has(path) || [...files.keys()].some(key => key.startsWith(`${path}/`));
  const missing = path => Object.assign(new Error(`ENOENT: ${path}`), { code: "ENOENT" });
  const adapter = {
    files,
    folders,
    calls,
    count: name => calls.filter(([each]) => each === name).length,
    async exists(path) { note("exists", path); return files.has(path) || isFolder(path); },
    async read(path) { note("read", path); if (!files.has(path)) throw missing(path); return files.get(path); },
    async write(path, text) { note("write", path); files.set(path, text); },
    async append(path, text) { note("append", path); files.set(path, (files.get(path) ?? "") + text); },
    async remove(path) { note("remove", path); if (!files.delete(path)) throw missing(path); },
    async mkdir(path) { note("mkdir", path); folders.add(path); },
    async stat(path) { note("stat", path); return files.has(path) ? { type: "file", size: files.get(path).length } : null; },
    async list(path) {
      note("list", path);
      const prefix = path ? `${path}/` : "";
      const direct = key => key.startsWith(prefix) && !key.slice(prefix.length).includes("/");
      const sub = new Set();
      for (const key of [...files.keys(), ...folders]) {
        if (!key.startsWith(prefix)) continue;
        const rest = key.slice(prefix.length);
        if (rest.includes("/")) sub.add(`${prefix}${rest.split("/")[0]}`);
      }
      for (const folder of folders) if (direct(folder)) sub.add(folder);
      return { files: [...files.keys()].filter(direct), folders: [...sub] };
    },
    async rmdir(path) { note("rmdir", path); folders.delete(path); },
  };
  return adapter;
}

export function workspaceBus() {
  const listeners = new Map();
  return {
    listeners,
    on(name, callback) {
      if (!listeners.has(name)) listeners.set(name, new Set());
      listeners.get(name).add(callback);
      return { name, callback };
    },
    offref(ref) { listeners.get(ref?.name)?.delete(ref?.callback); },
    trigger(name, ...args) { for (const callback of [...(listeners.get(name) ?? [])]) callback(...args); },
    count: name => listeners.get(name)?.size ?? 0,
    getActiveFile: () => null,
    getLeavesOfType: () => [],
  };
}

export function identityFake({ actor = null, language = "zh-CN", admins = [], can = null, reviews = null } = {}) {
  const state = { actor, language, admins };
  const api = {
    version: 1,
    getActor: () => state.actor,
    preferences: () => ({ language: state.language }),
    admins: () => [...state.admins],
    isAdmin: login => state.admins.includes(login === undefined ? state.actor : login),
  };
  if (can) api.access = { version: 1, can, effective: () => null, rules: () => ({}) };
  if (reviews) api.reviews = reviews;
  return { state, plugin: { api, getActor: () => state.actor, settings: { language: state.language === "en" ? "en" : "zh" } } };
}

export function syncFake({ teamSettings = null } = {}) {
  return { api: { teamSettings: () => teamSettings, status: () => ({ state: "synced" }) } };
}

export function collabApp({ files = {}, tree = [], identity = null, sync = null, projects = null, storage = {} } = {}) {
  const adapter = memoryAdapter(files);
  const workspace = workspaceBus();
  const items = vault(tree);
  const installed = { "orbit-identity": identity?.plugin ?? null, "orbit-sync": sync, "orbit-projects": projects };
  const enabled = new Set(Object.entries(installed).filter(([, plugin]) => plugin).map(([id]) => id));
  const local = new Map(Object.entries(storage));
  const app = {
    vault: {
      adapter,
      getRoot: () => items.root,
      getAbstractFileByPath: path => items.get(path) ?? null,
      getMarkdownFiles: () => [],
      on: () => ({}),
    },
    workspace,
    metadataCache: { getFileCache: () => null },
    plugins: {
      enabledPlugins: enabled,
      plugins: installed,
      getPlugin: id => (enabled.has(id) ? installed[id] ?? null : null),
    },
    loadLocalStorage: key => (local.has(key) ? local.get(key) : null),
    saveLocalStorage: (key, value) => { if (value === null || value === undefined) local.delete(key); else local.set(key, value); },
    local,
  };
  printsAs(app, describeApp);
  return { app, adapter, workspace, items };
}

export function collabPlugin(options = {}, settings = {}) {
  const { SplitExplorerPlugin } = loadPlugin(["SplitExplorerPlugin"]);
  const host = collabApp(options);
  const plugin = new SplitExplorerPlugin();
  plugin.app = host.app;
  plugin.manifest = { id: "orbit-split-explorer", version: "0.0.7" };
  plugin.registered = [];
  plugin.registerEvent = ref => plugin.registered.push(ref);
  plugin.register = callback => plugin.registered.push(callback);
  plugin.settings = plugin.sanitize(settings);
  plugin.deviceId = "abcdef12";
  return { plugin, ...host };
}

export function renameHarness({ rules = [], hidden = [], identity = null } = {}) {
  const harness = collabPlugin({ tree: ["Specs/", "Specs/doc.md", "Other/", "Other/note.md"], identity }, { rules, hidden });
  const { plugin } = harness;
  const records = [];
  plugin.suite.configReady = true;
  plugin.historyExists = true;
  plugin.historyCache = [];
  plugin.vaultText = null;
  plugin.persistSettings = () => {};
  plugin.syncHidden = () => {};
  plugin.record = entry => records.push(entry);
  plugin.classifier = { forget: () => {}, setRules: () => {}, isDisplayable: () => true };
  plugin.watchSyncPulls();
  plugin.suite.attachEvents();
  return { ...harness, records };
}

export const flush = () => new Promise(resolve => setImmediate(resolve));
