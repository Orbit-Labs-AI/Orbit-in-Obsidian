import loader from "./loader.cjs";
import { createClock } from "./clock.mjs";
import { createMemoryDisk } from "./disk.mjs";
import { createDom } from "./dom.mjs";
import { createVault, normalizePath } from "./vault.mjs";
import { describeApp, describeHost, printsAs } from "./print.mjs";
import { createMetadataCache } from "./obsidian/metadata.mjs";
import { createFileManager } from "./obsidian/file-manager.mjs";
import { createWorkspace } from "./obsidian/workspace.mjs";
import { CANVAS, createCanvasView } from "./obsidian/canvas-view.mjs";
import { createFileExplorer } from "./obsidian/file-explorer.mjs";
import { createPlugins } from "./obsidian/plugins.mjs";
import { createDialogs } from "./obsidian/dialogs.mjs";
import { createKeymap } from "./obsidian/keymap.mjs";
import { extensionRegistrations } from "./obsidian/extensions.mjs";
import { parseYaml, stringifyYaml } from "./obsidian/yaml.mjs";
import { frontMatterInfo, splitLink } from "./obsidian/notes.mjs";
import * as controls from "./obsidian/controls.mjs";

const offline = () => { throw new Error("Supply an offline route or a test process for this operation"); };
const none = Object.freeze({ request: offline, get: offline, connect: offline, createConnection: offline });

export function createObsidian(options = {}) {
  const clock = options.clock ?? options.vault?.clock ?? options.dom?.clock ?? options.disk?.clock ?? options.network?.clock ?? createClock();
  const disk = options.disk ?? options.vault?.disk ?? createMemoryDisk(options.files, { clock });
  const vault = options.vault ?? createVault(disk, { clock });
  const dom = options.dom ?? createDom({ clock, platform: disk.platform });
  if (vault.clock !== clock || dom.clock !== clock || vault.disk !== disk) throw new Error("Use one clock and disk per test app");
  const metadataCache = options.metadataCache ?? createMetadataCache(vault, { delay: options.metadataDelay });
  const fileManager = createFileManager(vault, metadataCache, options);
  const { keymap, Scope, isModEvent, openScopes, dispose: releaseKeys } = createKeymap(dom);
  const appId = options.appId ?? "test";
  const storage = dom.window.localStorage;
  const app = printsAs({
    appId, vault, metadataCache, fileManager, keymap, scope: keymap.getRootScope(),
    loadLocalStorage(key) {
      const raw = storage.getItem(appId + "-" + key);
      try { return JSON.parse(raw); } catch { return raw; }
    },
    saveLocalStorage(key, value) {
      const id = appId + "-" + key;
      if (value) storage.setItem(id, JSON.stringify(value));
      else storage.removeItem(id);
    },
    internalPlugins: { plugins: {}, config: {}, getPluginById: () => null, getEnabledPluginById: () => null, getEnabledPlugins: () => [] },
    isMobile: false,
    async importAttachments(entries, folder) {
      const made = [];
      for (const { name, extension, data } of entries) {
        const bytes = await data;
        if (!bytes) continue;
        const source = workspace.getActiveFile();
        const path = folder ? vault.getAvailablePath(folder.getParentPrefix() + name, extension) : await vault.getAvailablePathForAttachments(name, extension, source);
        made.push(await vault.createBinary(path, bytes));
      }
      return made;
    },
  }, describeApp);
  const host = printsAs({
    app, clock, disk, vault, dom, notices: [], messages: [], menus: new Set(), modals: new Set(),
    postProcessors: new Set(), codeBlockProcessors: new Map(), protocols: new Map(), extensions: new Set(),
  }, describeHost);
  const dialogs = createDialogs(dom, host, { keymap, Scope });
  const workspace = createWorkspace(vault, { ...options, dom, app, notice: message => new dialogs.Notice(message) });
  if (options.canvas) {
    const CanvasView = createCanvasView(workspace.classes, vault.classes);
    app.viewRegistry.registerView(CANVAS, leaf => new CanvasView(leaf));
  }
  const plugins = createPlugins(host);
  const { Component } = vault.classes;
  class Suggest extends Component {
    constructor(app, inputEl) { super(); Object.assign(this, { app, inputEl }); }
    close() { this.suggestEl?.remove(); }
  }
  class MarkdownRenderChild extends Component {
    constructor(containerEl) { super(); this.containerEl = containerEl; }
  }
  const obsidian = {
    ...vault.classes, ...workspace.classes, ...dialogs, ...controls, Scope, Plugin: plugins.Plugin,
    MetadataCache: metadataCache.constructor, MarkdownRenderChild, EditorSuggest: Suggest, AbstractInputSuggest: Suggest,
    Platform: { isDesktop: true, isDesktopApp: true, isMobile: false, isMacOS: disk.platform === "darwin", isWin: disk.platform === "win32", isLinux: disk.platform === "linux" },
    Keymap: { isModEvent },
    parseYaml, stringifyYaml, normalizePath, getFrontMatterInfo: frontMatterInfo, parseLinktext: splitLink,
    editorInfoField: Symbol("editorInfo"), editorLivePreviewField: Symbol("editorLivePreview"),
    requestUrl: options.network?.requestUrl ?? offline,
    requireApiVersion: version => version.localeCompare(options.version ?? "1.15.1", "en", { numeric: true }) <= 0,
    getLanguage: () => dom.window.navigator.language,
    ...options.obsidian,
  };
  const explorer = options.fileExplorer ? createFileExplorer({ ...host, obsidian, workspace }) : null;
  const processInfo = { platform: disk.platform, env: {}, pid: process.pid, versions: { node: process.versions.node }, cwd: () => disk.base, nextTick: clock.queueMicrotask };
  const builtins = {
    ...disk.builtins(),
    os: { homedir: () => disk.base, tmpdir: () => disk.base, platform: () => disk.platform, hostname: () => appId, EOL: disk.platform === "win32" ? "\r\n" : "\n" },
    process: processInfo, child_process: { spawn: offline, execFile: offline, execFileSync: offline, exec: offline },
    net: none, tls: none, http: none, https: none, dns: { lookup: offline, promises: { lookup: offline } },
    ...options.network?.builtins, ...options.builtins,
  };
  const globals = loader.mergeGlobals(dom.globals(), { app, process: processInfo, fetch: options.network?.fetch ?? offline }, options.globals);
  const overrides = { ...extensionRegistrations(), ...options.overrides };
  const original = ["app", "fetch"].map(key => [key, Object.getOwnPropertyDescriptor(dom.window, key)]);
  Object.assign(dom.window, { app, fetch: globals.fetch });
  let disposed = false;
  return Object.assign(host, {
    obsidian, workspace, metadataCache, fileManager, openScopes, explorer,
    sandbox: () => loader.createSandbox(obsidian, { builtins, globals, overrides }),
    load: plugins.load, unload: plugins.unload,
    async start(entries = []) {
      await vault.setupConfig();
      for (const entry of entries) await plugins.load(entry);
      await vault.load();
      await metadataCache.initialize();
      await workspace.loadLayout();
      return host;
    },
    async dispose() {
      if (disposed) return;
      disposed = true;
      await plugins.dispose();
      for (const modal of host.modals) modal.close();
      for (const menu of host.menus) menu.hide();
      for (const notice of [...host.notices]) notice.hide();
      await workspace.dispose();
      explorer?.dispose();
      releaseKeys();
      await metadataCache.dispose();
      vault.adapter.unwatch();
      vault.requestSaveConfig.cancel();
      vault.reloadConfig.cancel();
      for (const [key, descriptor] of original) {
        if (descriptor) Object.defineProperty(dom.window, key, descriptor);
        else delete dom.window[key];
      }
      dom.assertNoErrors();
      if (!options.dom) dom.dispose();
      if (!options.vault && !options.disk) disk.dispose();
    },
  });
}
