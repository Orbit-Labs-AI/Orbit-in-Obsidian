import { cleanPath, createAdapter, nameOf, normalizePath, parentOf } from "./adapter.mjs";
import { createClock } from "./clock.mjs";
import { createComponentClasses } from "./obsidian/components.mjs";
import { printsAs } from "./print.mjs";

export const CONFIG_FOLDER = ".obsidian";
export const TEXT_CACHE_LIMIT = 64 * 1024;
export const CONFIG_SAVE_MS = 1000;
export const CONFIG_RELOAD_MS = 500;
const MARK = "\ufeff";
const FORBIDDEN = { win32: "*\"\\/<>:|?", darwin: "\\/:", linux: "\\/:" };
const RESERVED = /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i;
const APPEARANCE = new Set(["theme", "accentColor", "cssTheme", "enabledCssSnippets", "translucency", "textFontFamily", "interfaceFontFamily", "monospaceFontFamily", "baseFontSize", "baseFontSizeAction", "showViewHeader", "showRibbon", "nativeMenus", "showInlineTitle", "floatingNavigation", "autoFullScreen"]);
export const VAULT_DEFAULTS = Object.freeze({
  alwaysUpdateLinks: false, spellcheck: true, readableLineLength: true, strictLineBreaks: false, propertiesInDocument: "visible", showInlineTitle: true, showViewHeader: true, showRibbon: true, useMarkdownLinks: false, showUnsupportedFiles: false, autoPairBrackets: true, autoPairMarkdown: true, smartIndentList: true,
  foldHeading: true, foldIndent: true, showLineNumber: false, showIndentGuide: true, useTab: true, tabSize: 4, rightToLeft: false, autoConvertHtml: true, vimMode: false, livePreview: true, nativeMenus: null, attachmentFolderPath: "/", newFileLocation: "root", newFileFolderPath: "/", newLinkFormat: "shortest", userIgnoreFilters: null,
  focusNewTab: true, defaultViewMode: "source", promptDelete: true, trashOption: "system", deleteUnlinkedAttachments: "ask", openBehavior: "", settingsPopoutWindow: true, hotkeys: {}, theme: "system", accentColor: "", cssTheme: "", enabledCssSnippets: [], translucency: false, textFontFamily: "", interfaceFontFamily: "", monospaceFontFamily: "", types: {},
});

const dotOf = name => { const at = name.lastIndexOf("."); return at <= 0 || at === name.length - 1 ? -1 : at; };
export const stemOf = name => (dotOf(name) < 0 ? name : name.slice(0, dotOf(name)));
export const extensionOf = name => (dotOf(name) < 0 ? "" : name.slice(dotOf(name) + 1).toLowerCase());
const withExtension = (path, extension) => (extension ? path + "." + extension : path);

export function createVaultClasses(clock) {
  const kit = createComponentClasses(clock);
  const texts = new WeakMap();

  class TAbstractFile {
    constructor(vault, path) {
      Object.assign(this, { parent: null, deleted: false, vault });
      this.setPath(path);
    }
    setPath(path) { Object.assign(this, { path, name: nameOf(path) }); }
    getNewPathAfterRename(name) {
      const plain = name.replace(/[\x00-\x1F]/g, " ").trim();
      if (!this.parent) return "";
      return this.parent.isRoot() ? plain : this.parent.path + "/" + plain;
    }
  }
  class TFile extends TAbstractFile {
    constructor(vault, path) {
      super(vault, path);
      Object.assign(this, { saving: 0, stat: null });
    }
    setPath(path) {
      super.setPath(path);
      Object.assign(this, { basename: stemOf(this.name), extension: extensionOf(this.name) });
    }
    getShortName() { return this.extension === "md" ? this.basename : this.name; }
    getNewPathAfterRename(name) { return super.getNewPathAfterRename(withExtension(name, this.extension)); }
    cache(text) {
      if (text === null || text === undefined || text.length > this.vault.cacheLimit) texts.delete(this);
      else texts.set(this, text);
    }
    toString() { return this.path; }
  }
  class TFolder extends TAbstractFile {
    constructor(vault, path) {
      super(vault, path);
      this.children = [];
    }
    isRoot() { return this.path === "/"; }
    getParentPrefix() { return this.isRoot() ? "" : this.path + "/"; }
    getFileCount() { return this.children.reduce((sum, child) => sum + (child instanceof TFolder ? child.getFileCount() : 1), 0); }
    getFolderCount() { return this.children.reduce((sum, child) => sum + (child instanceof TFolder ? 1 + child.getFolderCount() : 0), 0); }
  }
  class FileSystemAdapter {
    static readLocalFile() { throw new Error("The kit's adapter reads no file outside the vault"); }
    static mkdir() { throw new Error("The kit's adapter makes no folder outside the vault"); }
  }

  class Vault extends kit.Events {
    constructor(adapter, { disk, configDir = CONFIG_FOLDER } = {}) {
      super();
      Object.assign(this, { adapter, disk, configDir, fileMap: Object.create(null), config: {}, configTs: 0, cacheLimit: TEXT_CACHE_LIMIT });
      this.requestSaveConfig = kit.debounce(() => this.saveConfig(), CONFIG_SAVE_MS, true);
      this.reloadConfig = kit.debounce(() => this.#reloadConfig(), CONFIG_RELOAD_MS, true);
      this.onChange("folder-created", "/");
      this.root = this.fileMap["/"];
    }
    static recurseChildren(root, visit) {
      const open = [root];
      while (open.length) {
        const file = open.pop();
        if (!file) continue;
        visit(file);
        if (file instanceof TFolder) open.push(...file.children);
      }
    }
    getName() { return this.adapter.getName(); }
    async load() { await this.adapter.watch((...event) => this.onChange(...event)); }

    getConfigFile(name) { return this.configDir + "/" + name + ".json"; }
    getConfig(key) {
      const value = this.config[key] === undefined ? VAULT_DEFAULTS[key] : this.config[key];
      return value !== null && typeof value === "object" ? JSON.parse(JSON.stringify(value)) : value;
    }
    setConfig(key, value) {
      if (this.config[key] === value) return;
      if (value === undefined) delete this.config[key];
      else this.config[key] = value;
      this.requestSaveConfig();
      this.trigger("config-changed", key);
    }
    async setupConfig() {
      const isNew = !(await this.adapter.exists(this.configDir));
      if (isNew) await this.adapter.mkdir(this.configDir);
      this.configTs = clock.now();
      this.config = { ...(await this.readConfigJson("appearance")), ...(await this.readConfigJson("app")) };
      this.config.showRibbon ??= !isNew;
      this.requestSaveConfig();
    }
    async saveConfig() {
      if (!(await this.adapter.exists(this.configDir))) await this.adapter.mkdir(this.configDir);
      const split = wanted => Object.fromEntries(Object.entries(this.config).filter(([key]) => APPEARANCE.has(key) === wanted));
      await this.writeConfigJson("app", split(false));
      await this.writeConfigJson("appearance", split(true));
      this.configTs = clock.now();
    }
    async #reloadConfig() {
      const isNewer = async name => { try { return (await this.adapter.stat(this.getConfigFile(name))).mtime > this.configTs; } catch { return true; } };
      const newer = [await isNewer("app"), await isNewer("appearance")];
      if (!newer.includes(true)) return;
      this.configTs = clock.now();
      const app = await this.readConfigJson("app");
      const fresh = { ...(await this.readConfigJson("appearance")), ...app };
      for (const [key, value] of Object.entries(fresh)) {
        if (Object.hasOwn(this.config, key) && JSON.stringify(this.config[key]) === JSON.stringify(value)) continue;
        this.config[key] = value;
        this.trigger("config-changed", key);
      }
      for (const key of Object.keys(this.config)) {
        if (Object.hasOwn(fresh, key)) continue;
        delete this.config[key];
        this.trigger("config-changed", key);
      }
    }
    readConfigJson(name) { return this.readJson(this.getConfigFile(name)); }
    writeConfigJson(name, value, options) { return this.writeJson(this.getConfigFile(name), value, options); }
    deleteConfigJson(name) { return this.adapter.remove(normalizePath(this.getConfigFile(name))); }
    readPluginData(folder) { return this.readJson(folder + "/data.json"); }
    writePluginData(folder, value, options) { return this.writeJson(folder + "/data.json", value, options); }
    async readJson(path) {
      try {
        return JSON.parse(await this.adapter.read(normalizePath(path)));
      } catch (error) {
        return error.code === "ENOENT" ? null : undefined;
      }
    }
    async writeJson(path, value, options) { try { await this.adapter.write(normalizePath(path), JSON.stringify(value, undefined, 2), options); } catch { return; } }

    getAbstractFileByPath(path) { return Object.hasOwn(this.fileMap, path) ? this.fileMap[path] : null; }
    getFileByPath(path) { const file = this.getAbstractFileByPath(path); return file instanceof TFile ? file : null; }
    getFolderByPath(path) { const file = this.getAbstractFileByPath(path); return file instanceof TFolder ? file : null; }
    getAbstractFileByPathInsensitive(path) {
      const exact = this.getAbstractFileByPath(path);
      if (exact) return exact;
      const lower = path.toLowerCase();
      return Object.values(this.fileMap).find(file => file.path.toLowerCase() === lower) ?? null;
    }
    isEmpty() { return Object.keys(this.fileMap).length === 1; }
    getRoot() { return this.root; }
    getAllLoadedFiles() { return Object.values(this.fileMap); }
    getAllFolders(includeRoot = false) { return this.getAllLoadedFiles().filter(file => file instanceof TFolder && (includeRoot || !file.isRoot())); }
    getFiles() {
      const found = [];
      Vault.recurseChildren(this.root, file => { if (file instanceof TFile) found.push(file); });
      return found;
    }
    getMarkdownFiles() { return this.getFiles().filter(file => file.extension === "md"); }
    getAvailablePath(stem, extension) {
      let path = withExtension(stem, extension);
      for (let count = 1; this.getAbstractFileByPathInsensitive(path); count += 1) path = withExtension(stem + " " + count, extension);
      return path;
    }
    async getAvailablePathForAttachments(stem, extension, source) {
      const wanted = this.getConfig("attachmentFolderPath");
      const base = wanted === "." || wanted === "./" ? source?.parent.path ?? "" : wanted.startsWith("./") ? (source?.parent.getParentPrefix() ?? "") + wanted.slice(2) : wanted;
      const folderPath = normalizePath(base);
      const folder = this.getAbstractFileByPathInsensitive(folderPath) ?? (await this.createFolder(folderPath));
      return this.getAvailablePath((folder instanceof TFolder ? folder.getParentPrefix() : "") + normalizePath(stem).replace(/[#^[\]|]/g, " ").slice(0, 250), extension);
    }
    checkForDuplicate(file, name) { const other = this.fileMap[file.getNewPathAfterRename(name)]; return Boolean(other) && other !== file; }
    checkPath(path) {
      const { platform } = this.disk;
      if (platform === "win32" && /[. ]$/.test(path)) throw new Error("File names cannot end with a dot or a space.");
      if (platform === "win32" && RESERVED.test(stemOf(nameOf(path)))) throw new Error("File name is forbidden: " + stemOf(nameOf(path)));
      if (path.split("/").some(part => [...FORBIDDEN[platform]].some(char => part.includes(char)))) throw new Error("File name cannot contain any of the following characters: " + [...FORBIDDEN[platform]].join("\u00a0"));
    }

    onChange(kind, path, detail, stat) {
      const { fileMap } = this;
      const known = Object.hasOwn(fileMap, path) ? fileMap[path] : null;
      if (kind === "folder-created" || kind === "file-created") {
        const file = kind === "file-created" ? new TFile(this, path) : new TFolder(this, path);
        if (kind === "file-created") file.stat = stat;
        fileMap[path] = file;
        this.addChild(file);
        this.trigger("create", file);
      } else if (kind === "modified") {
        if (!known) return;
        if (known instanceof TFile) {
          known.stat = stat;
          if (!known.saving) known.cache(null);
        }
        this.trigger("modify", known);
      } else if (kind === "file-removed" || kind === "folder-removed") {
        if (!known) return;
        this.removeChild(known);
        delete fileMap[path];
        known.deleted = true;
        this.trigger("delete", known);
      } else if (kind === "renamed") {
        const file = fileMap[detail];
        if (!file) return;
        this.removeChild(file);
        file.setPath(path);
        this.addChild(file);
        fileMap[path] = file;
        delete fileMap[detail];
        this.trigger("rename", file, detail);
      } else if (kind === "raw") {
        this.trigger("raw", path);
        if (path === this.getConfigFile("app") || path === this.getConfigFile("appearance")) this.reloadConfig();
      } else if (kind === "closed") this.trigger("closed");
      else if (kind === "unreadable") this.trigger("unreadable", path);
    }
    getDirectParent(file) {
      if (file.path === "/") return null;
      const folder = parentOf(file.path);
      return folder ? this.getFolderByPath(folder) : this.fileMap["/"];
    }
    addChild(file) {
      const parent = this.getDirectParent(file);
      if (!parent || parent === file.parent) return;
      this.removeChild(file);
      parent.children.push(file);
      file.parent = parent;
    }
    removeChild(file) {
      const { parent } = file;
      if (!parent) return;
      const index = parent.children.indexOf(file);
      if (index >= 0) parent.children.splice(index, 1);
      file.parent = null;
    }

    exists(path, sensitive) { return this.adapter.exists(normalizePath(path), sensitive); }
    async #create(path, message, write) {
      const normal = normalizePath(path);
      this.checkPath(normal);
      if (await this.adapter.exists(normal)) throw new Error(message);
      await write(normal);
      return this.getAbstractFileByPath(normal);
    }
    async create(path, text, options) { const file = await this.#create(path, "File already exists.", normal => this.adapter.write(normal, text, options)); return file instanceof TFile ? file : null; }
    async createBinary(path, data, options) { const file = await this.#create(path, "File already exists.", normal => this.adapter.writeBinary(normal, data, options)); return file instanceof TFile ? file : null; }
    async createFolder(path) { const folder = await this.#create(path, "Folder already exists.", normal => this.adapter.mkdir(normal)); return folder instanceof TFolder ? folder : null; }
    async read(file) {
      const raw = await this.adapter.read(file.path);
      const text = raw.startsWith(MARK) ? raw.slice(1) : raw;
      file.cache(text);
      return text;
    }
    async cachedRead(file) { return texts.has(file) ? texts.get(file) : this.read(file); }
    async readBinary(file) {
      const data = await this.adapter.readBinary(file.path);
      if (file.extension === "md" && data.byteLength <= this.cacheLimit) file.cache(new TextDecoder().decode(data));
      return data;
    }
    readRaw(path) { return this.adapter.read(normalizePath(path)); }
    getResourcePath(file) { return this.adapter.getResourcePath(file.path); }
    async #save(file, options, write, immediate) {
      file.saving += 1;
      try {
        return await write({ ...options, immediate });
      } finally {
        file.saving -= 1;
      }
    }
    async modify(file, text, options) {
      await this.#save(file, options, async settings => {
        try {
          await this.adapter.write(file.path, text, settings);
        } catch (error) {
          file.cache(null);
          throw error;
        }
      }, () => file.cache(text));
    }
    async modifyBinary(file, data, options) { await this.#save(file, options, settings => this.adapter.writeBinary(file.path, data, settings), () => file.cache(null)); }
    async append(file, text, options) { await this.#save(file, options, settings => this.adapter.append(file.path, text, settings), () => file.cache(null)); }
    async appendBinary(file, data, options) { await this.#save(file, options, settings => this.adapter.appendBinary(file.path, data, settings), () => file.cache(null)); }
    process(file, change, options) {
      return this.#save(file, options, async settings => {
        const text = await this.adapter.process(file.path, change, settings);
        file.cache(text);
        return text;
      }, () => file.cache(null));
    }
    async delete(file, force = false) {
      if (!file || file === this.root) return;
      if (file instanceof TFile) await this.adapter.remove(file.path);
      else await this.adapter.rmdir(file.path, force);
    }
    async trash(file, system) {
      if (!file || file === this.root) return;
      if (!(system && (await this.adapter.trashSystem(file.path)))) await this.adapter.trashLocal(file.path);
    }
    async rename(file, path) {
      const normal = normalizePath(path);
      if (file.path === normal) return;
      this.checkPath(normal);
      await this.adapter.rename(file.path, normal);
    }
    async copy(file, path) {
      const normal = normalizePath(path);
      this.checkPath(normal);
      await this.adapter.copy(file.path, normal);
      return this.getAbstractFileByPath(normal);
    }
  }
  printsAs(Vault, vault => "vault of " + (Object.keys(vault.fileMap).length - 1) + " files and folders");
  printsAs(TAbstractFile, file => (file instanceof TFolder ? "folder " : "file ") + file.path + (file.deleted ? " (deleted)" : ""));
  return { ...kit, TAbstractFile, TFile, TFolder, FileSystemAdapter, Vault };
}

export function createVault(disk, { clock = disk.clock ?? createClock(), configDir = CONFIG_FOLDER, classes = createVaultClasses(clock), trash } = {}) {
  disk.gate?.attachClock(clock);
  const adapter = createAdapter(disk, { clock, trash });
  Object.setPrototypeOf(adapter, classes.FileSystemAdapter.prototype);
  const vault = new classes.Vault(adapter, { disk, configDir });
  Object.defineProperties(vault, { classes: { value: classes }, clock: { value: clock } });
  return vault;
}

export { cleanPath, normalizePath };
