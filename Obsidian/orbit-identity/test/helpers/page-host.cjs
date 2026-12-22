"use strict";

const path = require("node:path");
const { createSandbox } = require("../../../orbit-collab-core/test/load.cjs");
const { describeApp, printsAs } = require("../../../orbit-testkit/print.mjs");

const ROOT = path.resolve(__dirname, "../../..");

class TFolder {
  constructor(folderPath, children = []) { Object.assign(this, { path: folderPath, name: folderPath.split("/").at(-1), children }); }
}
class TFile {
  constructor(filePath) {
    const name = filePath.split("/").at(-1);
    Object.assign(this, { path: filePath, name, basename: name.replace(/\.[^.]+$/, ""), extension: name.includes(".") ? name.split(".").at(-1) : "", stat: { mtime: 1, size: 1 } });
  }
  get parent() { return new TFolder(this.path.split("/").slice(0, -1).join("/")); }
}
class MarkdownView {}

function page(fields, body = "Text") {
  const lines = Object.entries({ added: "2026-12-01", updated: "2026-12-01", ...fields })
    .flatMap(([key, value]) => (Array.isArray(value) ? (value.length ? [`${key}:`, ...value.map(item => `  - ${item}`)] : [`${key}: []`]) : [`${key}: ${value}`]));
  return ["---", ...lines, "---", "", body, ""].join("\n");
}

function createPageHost({
  actor = "alice", admins = ["carol"], members = ["alice", "bob", "carol"], files = {}, access = null, protection = null, split = null, base = "/synthetic/none", obsidianExtra = {}, sandbox = {},
} = {}) {
  const notices = [];
  const obsidian = {
    TFile, TFolder, MarkdownView, Modal: class {}, EditorSuggest: class {}, FuzzySuggestModal: class {}, Setting: class {}, Plugin: class {},
    Notice: class { constructor(text) { notices.push(text); } }, setIcon() {}, parseYaml: () => ({}), stringifyYaml: () => "", ...obsidianExtra,
  };
  const box = createSandbox(obsidian, sandbox), load = file => box.require(path.join(ROOT, file));
  const properties = load("orbit-collab-core/properties.js"), state = { actor };
  const disk = new Map(Object.entries({
    "Tools/obsidian/sync.json": JSON.stringify({ maintainers: admins }), ...files,
    ...(access ? { "Tools/obsidian/access.json": JSON.stringify(access) } : {}), ...(protection ? { "Tools/obsidian/protection.json": JSON.stringify({ schema: 1, ...protection }) } : {}),
  }));
  const objects = new Map(), handlers = new Map(), writes = [], audits = [], issues = {};
  const fileAt = filePath => {
    if (!disk.has(filePath)) return null;
    if (!objects.has(filePath)) objects.set(filePath, new TFile(filePath));
    return objects.get(filePath);
  };
  const folderAt = folderPath => ([...disk.keys()].some(item => item.startsWith(folderPath ? `${folderPath}/` : "")) ? new TFolder(folderPath) : null);
  const on = (name, handler) => { handlers.set(name, [...(handlers.get(name) || []), handler]); return { name, handler }; };
  const emit = (name, ...args) => { for (const handler of handlers.get(name) || []) handler(...args); };
  const vault = {
    configDir: ".obsidian", on, offref() {},
    getAbstractFileByPath: item => fileAt(item) || folderAt(item),
    getMarkdownFiles: () => [...disk.keys()].filter(item => item.endsWith(".md")).map(fileAt),
    getRoot: () => new TFolder("", [...new Set([...disk.keys()].map(item => item.split("/")[0]))].map(name => new TFolder(name))),
    async read(file) { if (!disk.has(file.path)) throw new Error(`ENOENT ${file.path}`); return disk.get(file.path).replace(/^\uFEFF/, ""); },
    async process(file, change) {
      const before = disk.get(file.path), next = change(before);
      if (next !== before) { disk.set(file.path, next); writes.push(file.path); emit("modify", file); }
      return next;
    },
    async create(filePath, text) {
      if (disk.has(filePath)) throw new Error("File already exists.");
      disk.set(filePath, text);
      writes.push(filePath);
      emit("create", fileAt(filePath));
      return fileAt(filePath);
    },
    async delete(file) { disk.delete(file.path); objects.delete(file.path); emit("delete", file); },
    async rename(file, to) {
      const from = file.path, name = to.split("/").at(-1);
      disk.set(to, disk.get(from));
      disk.delete(from);
      objects.delete(from);
      Object.assign(file, { path: to, name, basename: name.replace(/\.[^.]+$/, "") });
      objects.set(to, file);
      emit("rename", file, from);
    },
    adapter: {
      getBasePath: () => base,
      exists: async item => disk.has(item) || Boolean(folderAt(item)),
      async read(item) { if (!disk.has(item)) throw new Error(`ENOENT ${item}`); return disk.get(item); },
      async write(item, text) { disk.set(item, text); writes.push(item); },
      async mkdir() {},
      stat: async item => (disk.has(item) ? { type: "file", size: disk.get(item).length, mtime: 1 } : null),
      list: async folder => {
        const names = [...disk.keys()].filter(item => item.startsWith(`${folder}/`)).map(item => item.slice(folder.length + 1));
        return { files: names.filter(name => !name.includes("/")).map(name => `${folder}/${name}`), folders: [...new Set(names.filter(name => name.includes("/")).map(name => `${folder}/${name.split("/")[0]}`))] };
      },
    },
  };
  const leaves = [];
  const app = {
    vault, plugins: { plugins: split ? { "orbit-split-explorer": split } : {}, enabledPlugins: new Set(split ? ["orbit-split-explorer"] : []) },
    metadataCache: {
      on: () => ({}), offref() {}, isUserIgnored: () => false,
      getFileCache(file) { const read = file && disk.has(file.path) ? properties.parse(disk.get(file.path)) : null; return read && !read.refused ? { frontmatter: read.frontmatter } : null; },
    },
    workspace: {
      on: (name, handler) => on(`workspace:${name}`, handler), offref() {}, trigger: (name, ...args) => emit(`workspace:${name}`, ...args),
      getLeavesOfType: type => (type === "markdown" ? leaves : []), getActiveFile: () => null, getActiveViewOfType: () => null, updateOptions() {},
    },
  };
  printsAs(app, describeApp);
  const { prototype: identity } = load("orbit-identity/src/plugin.js");
  const plugin = {
    app, manifest: { id: "orbit-identity", version: "0.0.9" }, disposed: false, layoutStarted: true, settingsTrusted: true, lifetime: new AbortController(),
    settings: { autoAttributeNewNotes: true, excludedFolders: [], language: "en" }, devices: new Map(), deviceId: () => "11111111-1111-4111-8111-111111111111",
    getActor: () => state.actor, admins: () => [...admins], isAdmin: login => admins.includes(login), getMembers: () => members.map(id => ({ id, label: id, joined: true })),
    memberTaskFile(login) { return identity.memberTaskFile.call(this, login); }, validateNotePath(...args) { return identity.validateNotePath.call(this, ...args); },
    assertActive() {}, registerEvent() {}, registerEditorSuggest() {}, registerMarkdownPostProcessor() {}, registerEditorExtension() {}, registerMarkdownCodeBlockProcessor() {}, changed() {},
    notifyError(error) { throw error; }, setIssue(key, error) { if (error) issues[key] = error.message; else delete issues[key]; },
    logger: { warn() {}, info() {}, error() {}, span: () => ({ end() {} }) }, journal: { errors: () => [], get: () => ({}), list: () => [], revision: () => 1 },
    workspaceService: {
      scope: { version: 1, watchedFolders: [""], excludedFolders: [] }, personalPaths: new Set(), documents: new Map(), schedule() {}, dispose() {},
      assertWrite() { if (!state.actor) throw new Error("Refresh your Git identity before writing collaboration data."); },
      async audit(entry) { audits.push(entry); return `audit-${audits.length}`; },
    },
  };
  plugin.api = { getMembers: plugin.getMembers, get: () => null };
  load("orbit-collab-core/permissions.js").configurePermissions({ isAdmin: plugin.isAdmin });
  load("orbit-core/runtime/i18n.js").configureI18n(() => "en");
  plugin.access = new (load("orbit-identity/src/access.js").AccessHost)(plugin);
  plugin.extension = new (load("orbit-collab-core/identity-extension.js").IdentityExtension)(plugin);
  plugin.extension.ready = true;
  const { dispatchRequest } = load("orbit-identity/src/request-router.js"), { requestError } = load("orbit-core/runtime/request-errors.js");
  const services = { commentsProvider() { throw new Error("Enable Orbit Comments to use comments."); }, liveComments: () => null, topicSpec: args => args };
  return {
    app, plugin, extension: plugin.extension, disk, writes, audits, issues, leaves, notices, state, emit, load, fileAt,
    properties: filePath => properties.parse(disk.get(filePath)).frontmatter,
    async request(operation, args = {}) {
      try { return await dispatchRequest(plugin, { operation, ...args }, services); } catch (error) { throw requestError(error); }
    },
  };
}

module.exports = { createPageHost, page, TFile, TFolder, MarkdownView };
