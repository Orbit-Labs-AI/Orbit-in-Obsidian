import { setIcon, setTooltip } from "./controls.mjs";
import { printsAs } from "../print.mjs";

export function createPlugins(host) {
  const { app, dom, vault } = host;
  const { Component } = vault.classes;
  const commands = Object.create(null);
  const enabledPlugins = new Set();
  const plugins = Object.create(null);
  const manifests = Object.create(null);
  const settings = [];
  const status = dom.document.body.createDiv("status-bar");
  const ribbon = dom.document.body.createDiv("workspace-ribbon");
  const bindings = new Map();
  app.workspace.leftRibbon = { containerEl: ribbon, items: [] };
  app.statusBar = { containerEl: status, registerStatusBarItem: () => status.createDiv("status-bar-item") };
  app.setting = {
    pluginTabs: settings,
    addSettingTab: tab => settings.push(tab),
    removeSettingTab(tab) {
      if (settings.includes(tab)) settings.splice(settings.indexOf(tab), 1);
      if (tab.containerEl.isConnected) tab.hide();
    },
    openTabById(id) {
      const tab = settings.find(item => item.id === id);
      if (!tab) return null;
      dom.activeWindow.document.body.appendChild(tab.containerEl);
      tab.display();
      return tab;
    },
  };
  app.commands = {
    commands,
    addCommand(command) { commands[command.id] = command; },
    removeCommand(id) { delete commands[id]; },
    findCommand: id => commands[id],
    listCommands: () => Object.values(commands),
    executeCommandById(id) {
      const command = commands[id];
      if (!command) return false;
      const view = app.workspace.activeEditor;
      if (command.callback) command.callback();
      else if (command.checkCallback) return Boolean(command.checkCallback(false));
      else if (!view) return false;
      else if (command.editorCheckCallback) return Boolean(command.editorCheckCallback(false, view.editor, view));
      else command.editorCallback(view.editor, view);
      return true;
    },
  };
  app.plugins = {
    plugins, manifests, enabledPlugins,
    getPlugin: id => plugins[id] ?? null,
    getPluginFolder: () => vault.configDir + "/plugins",
    disablePlugin: id => host.unload(id),
  };

  class Plugin extends Component {
    constructor(app, manifest) {
      super();
      Object.assign(this, { app, manifest, settingTab: null, _userDisabled: false });
      printsAs(this, () => "plugin " + manifest.id);
    }
    async load() {
      if (this._loaded) return;
      this._loaded = true;
      await this.onload();
      for (const child of [...this._children]) await child.load();
    }
    addCommand(command) {
      command.id = this.manifest.id + ":" + command.id;
      command.name = this.manifest.name + ": " + command.name;
      app.commands.addCommand(command);
      this.register(() => app.commands.removeCommand(command.id));
      return command;
    }
    removeCommand(id) { app.commands.removeCommand(this.manifest.id + ":" + id); }
    addRibbonIcon(icon, title, callback) {
      const el = ribbon.createDiv("side-dock-ribbon-action");
      setIcon(el, icon);
      setTooltip(el, title);
      const items = app.workspace.leftRibbon.items;
      const item = { id: this.manifest.id + ":" + title, title, icon, buttonEl: el };
      items.push(item);
      this.registerDomEvent(el, "click", callback);
      this.register(() => { el.remove(); items.splice(items.indexOf(item), 1); });
      return el;
    }
    addStatusBarItem() {
      const el = app.statusBar.registerStatusBarItem();
      el.addClass("plugin-" + this.manifest.id);
      this.register(() => el.remove());
      return el;
    }
    addSettingTab(tab) {
      this.settingTab = tab;
      app.setting.addSettingTab(tab);
      this.register(() => { app.setting.removeSettingTab(tab); this.settingTab = null; });
    }
    registerView(type, creator) {
      app.viewRegistry.registerView(type, creator);
      this.register(() => app.viewRegistry.unregisterView(type));
    }
    registerExtensions(names, type) {
      app.viewRegistry.registerExtensions(names, type);
      this.register(() => app.viewRegistry.unregisterExtensions(names));
    }
    #bind(registry, key, value) {
      registry.set(key, value);
      this.register(() => { if (registry.get(key) === value) registry.delete(key); });
      return value;
    }
    registerHoverLinkSource(id, info) { this.#bind(bindings, id, info); }
    registerMarkdownPostProcessor(fn) {
      host.postProcessors.add(fn);
      app.workspace.trigger("post-processor-change");
      this.register(() => { host.postProcessors.delete(fn); app.workspace.trigger("post-processor-change"); });
      return fn;
    }
    registerMarkdownCodeBlockProcessor(name, fn) { return this.#bind(host.codeBlockProcessors, name, fn); }
    registerEditorExtension(ext) { host.extensions.add(ext); this.register(() => host.extensions.delete(ext)); }
    registerEditorSuggest(item) { this.#bind(bindings, item, item); }
    registerObsidianProtocolHandler(action, fn) { this.#bind(host.protocols, action, fn); }
    loadData() { return vault.readPluginData(this.manifest.dir); }
    saveData(data) { return vault.writePluginData(this.manifest.dir, data); }
    async getModifiedTime() { return (await vault.adapter.stat(this.manifest.dir + "/data.json"))?.mtime ?? 0; }
  }

  const unload = async id => {
    const plugin = plugins[id];
    if (!plugin) return;
    plugin._userDisabled = true;
    try { plugin.unload(); } finally { delete plugins[id]; enabledPlugins.delete(id); }
    await app.workspace.idle();
  };
  async function load(input) {
    const sandbox = host.sandbox();
    const spec = typeof input === "string" ? { ...sandbox.source(input + "/manifest.json"), Plugin: sandbox.source(input + "/src/plugin.js") } : input;
    const { id, Plugin: Constructor, ...data } = spec;
    if (!id || plugins[id]) throw new Error("Missing or duplicate plugin ID: " + id);
    const manifest = manifests[id] = { id, name: id, version: "0.0.0", dir: app.plugins.getPluginFolder() + "/" + id, ...data };
    if (!await vault.adapter.exists(manifest.dir)) await vault.adapter.mkdir(manifest.dir);
    const plugin = plugins[id] = new Constructor(app, manifest);
    enabledPlugins.add(id);
    try {
      await plugin.load();
      return plugin;
    } catch (error) {
      await unload(id);
      throw error;
    }
  }
  async function dispose() {
    for (const id of [...enabledPlugins].reverse()) await unload(id);
    status.remove();
    ribbon.remove();
  }
  return { Plugin, load, unload, dispose };
}
