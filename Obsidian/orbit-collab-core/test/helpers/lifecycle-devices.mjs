import { createHash } from "node:crypto";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

import { createGate } from "../../../orbit-testkit/gate.mjs";
import { describeApp, describeView, printsAs } from "../../../orbit-testkit/print.mjs";

const require = createRequire(import.meta.url);
const { createSandbox } = require("../load.cjs");

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const START = Date.parse("2026-12-20T08:00:00.000Z");
const LINK = /!?\[\[([^\]|#^\n]+)(?:[#^][^\]|\n]*)?(?:\|[^\]\n]*)?\]\]|!?\[[^\]\n]*\]\(([^)\s]+)\)/g;
const folderOf = file => (file.includes("/") ? file.slice(0, file.lastIndexOf("/")) : "");
const nameOf = file => file.slice(file.lastIndexOf("/") + 1);
const isShown = file => !file.split("/").some(part => part.startsWith("."));
const missing = file => Object.assign(new Error("ENOENT: no such file or directory, open '" + file + "'"), { code: "ENOENT" });
const bytesOf = text => Uint8Array.from(Buffer.from(text)).buffer;

function eventHub() {
  const listeners = new Map();
  return {
    on(name, callback) {
      if (!listeners.has(name)) listeners.set(name, new Set());
      const reference = { name, callback };
      listeners.get(name).add(reference);
      return reference;
    },
    offref(reference) { listeners.get(reference?.name)?.delete(reference); },
    trigger(name, ...values) { for (const { callback } of [...(listeners.get(name) || [])]) callback(...values); },
    clear() { listeners.clear(); },
  };
}

function createVault(files, { TFile, TFolder }) {
  const disk = new Map(), folders = new Set(), vaultEvents = eventHub(), cacheEvents = eventHub(), trashed = [], gate = createGate();
  const unread = new Set(), waiting = [];
  let clock = START, version = 0, linkCache = null, indexing = null;
  const isRead = () => !indexing && !unread.size;
  const answer = () => { while (waiting.length && isRead()) waiting.shift()(); };
  const touch = () => {
    version++;
    indexing ||= setTimeout(() => { indexing = null; answer(); }, 0);
  };
  const forgetLinks = (...pages) => { pages.forEach(page => unread.add(page)); version++; };
  const readLinks = () => { unread.clear(); version++; answer(); };
  const root = Object.assign(new TFolder(), { path: "", name: "", children: [], parent: null }), index = new Map([["", root]]);
  const isFolderOnDisk = file => file === "" || folders.has(file) || [...disk.keys()].some(known => known.startsWith(file + "/"));
  const folderAt = file => {
    if (index.has(file)) return index.get(file);
    const parent = folderAt(folderOf(file)), folder = Object.assign(new TFolder(), { path: file, name: nameOf(file), children: [], parent });
    parent.children.push(folder);
    index.set(file, folder);
    vaultEvents.trigger("create", folder);
    return folder;
  };
  const indexFile = file => {
    if (!isShown(file)) return;
    const entry = disk.get(file), known = index.get(file);
    touch();
    if (entry && !known) {
      const parent = folderAt(folderOf(file)), name = nameOf(file);
      const added = Object.assign(new TFile(), {
        path: file, name, basename: name.replace(/\.[^.]+$/, ""), extension: name.includes(".") ? name.split(".").at(-1) : "", parent,
        stat: { size: Buffer.byteLength(entry.text), mtime: entry.mtime, ctime: entry.mtime },
      });
      parent.children.push(added);
      index.set(file, added);
      vaultEvents.trigger("create", added);
      if (added.extension === "md") cacheEvents.trigger("changed", added, entry.text, {});
    } else if (entry && known) {
      const changed = known.stat.mtime !== entry.mtime;
      Object.assign(known.stat, { size: Buffer.byteLength(entry.text), mtime: entry.mtime });
      if (!changed) return;
      vaultEvents.trigger("modify", known);
      if (known.extension === "md") cacheEvents.trigger("changed", known, entry.text, {});
    } else if (known && !Array.isArray(known.children)) {
      index.delete(file);
      known.parent.children = known.parent.children.filter(child => child !== known);
      vaultEvents.trigger("delete", known);
    }
  };
  const put = (file, text, { indexed = true } = {}) => {
    for (let folder = folderOf(file); folder; folder = folderOf(folder)) folders.add(folder);
    disk.set(file, { text: String(text), mtime: clock += 1000 });
    if (indexed) indexFile(file);
  };
  const drop = (file, { indexed = true } = {}) => { disk.delete(file); if (indexed) indexFile(file); };
  const textAt = file => { if (!disk.has(file)) throw missing(file); return disk.get(file).text; };
  const reading = (op, file, whole) => gate.perform({ op, path: file }, { whole: async () => whole() });
  const writing = (op, file, whole, to) => gate.perform({ op, path: file, write: true, ...(to ? { to } : {}) }, { whole: async () => whole() });
  const adapter = {
    exists: async file => disk.has(file) || isFolderOnDisk(file),
    read: file => reading("read", file, () => textAt(file)),
    readBinary: file => reading("read", file, () => bytesOf(textAt(file))),
    write: (file, text) => writing("write", file, () => put(file, text)),
    append: (file, text) => writing("append", file, () => put(file, (disk.get(file)?.text || "") + text)),
    remove: file => writing("remove", file, () => { textAt(file); drop(file); }),
    rename: (from, to) => writing("rename", from, () => { const text = textAt(from); drop(from); put(to, text); }, to),
    mkdir: async file => { folders.add(file); if (isShown(file)) folderAt(file); },
    rmdir: async file => { folders.delete(file); },
    stat: async file => {
      const entry = disk.get(file);
      if (entry) return { type: "file", size: Buffer.byteLength(entry.text), mtime: entry.mtime, ctime: entry.mtime };
      return isFolderOnDisk(file) ? { type: "folder", size: 0, mtime: 0, ctime: 0 } : null;
    },
    list: async file => {
      if (!isFolderOnDisk(file)) throw missing(file);
      const prefix = file ? file.replace(/\/+$/, "") + "/" : "", found = { files: [], folders: new Set() };
      for (const known of [...disk.keys(), ...folders]) {
        if (!known.startsWith(prefix) || known === file) continue;
        const rest = known.slice(prefix.length);
        if (rest.includes("/") || folders.has(known)) found.folders.add(prefix + rest.split("/")[0]);
        else found.files.push(known);
      }
      return { files: found.files, folders: [...found.folders] };
    },
  };
  const below = file => [file, ...(file.children || []).flatMap(below)];
  const unindex = file => {
    file.parent.children = file.parent.children.filter(child => child !== file);
    for (const item of below(file)) index.delete(item.path);
    touch();
  };
  const isIn = (known, file) => known === file || known.startsWith(file + "/");
  const vault = {
    adapter, configDir: ".obsidian",
    getRoot: () => root,
    getAbstractFileByPath: file => (file === "/" ? root : index.get(file) || null),
    getFiles: () => [...index.values()].filter(file => file instanceof TFile),
    getMarkdownFiles: () => vault.getFiles().filter(file => file.extension === "md"),
    read: file => adapter.read(file.path),
    cachedRead: file => adapter.read(file.path),
    create: async (file, text) => { if (disk.has(file)) throw new Error("File already exists."); await adapter.write(file, text); return index.get(file); },
    createFolder: async file => { if (isFolderOnDisk(file)) throw new Error("Folder already exists."); folders.add(file); return folderAt(file); },
    modify: (file, text) => adapter.write(file.path, text),
    process: (file, change) => writing("process", file.path, () => { const next = change(textAt(file.path)); put(file.path, next); return next; }),
    delete: file => vault.trash(file, true),
    trash: file => writing("trash", file.path, () => {
      const from = file.path;
      for (const known of [...disk.keys()]) if (isIn(known, from)) { trashed.push({ path: known, text: disk.get(known).text }); disk.delete(known); }
      for (const known of [...folders]) if (isIn(known, from)) folders.delete(known);
      const gone = below(file).reverse();
      unindex(file);
      for (const item of gone) vaultEvents.trigger("delete", item);
    }),
    rename: (file, to) => writing("move", file.path, () => {
      if (disk.has(to) || isFolderOnDisk(to)) throw new Error("Destination file already exists!");
      if (!isFolderOnDisk(folderOf(to))) throw missing(to);
      const from = file.path, items = below(file), olds = items.map(item => item.path);
      for (const known of [...disk.keys()]) if (isIn(known, from)) { const entry = disk.get(known); disk.delete(known); disk.set(to + known.slice(from.length), entry); }
      for (const known of [...folders]) if (isIn(known, from)) { folders.delete(known); folders.add(to + known.slice(from.length)); }
      unindex(file);
      for (const item of items) { item.path = to + item.path.slice(from.length); item.name = nameOf(item.path); index.set(item.path, item); }
      file.parent = folderAt(folderOf(to));
      file.parent.children.push(file);
      items.forEach((item, at) => vaultEvents.trigger("rename", item, olds[at]));
    }, to),
    on: vaultEvents.on, offref: vaultEvents.offref,
  };
  const linked = (link, source) => {
    const target = link.replace(/\\$/, "").trim(), beside = path.posix.normalize(path.posix.join(folderOf(source), target));
    for (const candidate of [target, target + ".md", beside, beside + ".md"]) if (index.get(candidate) instanceof TFile) return index.get(candidate);
    if (target.includes("/")) return null;
    return vault.getFiles().filter(file => [target, target + ".md"].includes(file.name)).sort((left, right) => left.path.length - right.path.length)[0] || null;
  };
  const links = () => {
    if (linkCache?.version === version) return linkCache;
    linkCache = { version, resolved: {}, unresolved: {} };
    for (const file of vault.getMarkdownFiles()) if (!unread.has(file.path)) {
      const found = linkCache.resolved[file.path] = {}, open = linkCache.unresolved[file.path] = {};
      for (const match of (disk.get(file.path)?.text || "").matchAll(LINK)) {
        const link = match[1] ?? decodeURIComponent(match[2]), target = linked(link, file.path);
        if (target) found[target.path] = (found[target.path] || 0) + 1; else open[link] = (open[link] || 0) + 1;
      }
    }
    return linkCache;
  };
  const metadataCache = {
    get resolvedLinks() { return links().resolved; },
    get unresolvedLinks() { return links().unresolved; },
    getFirstLinkpathDest: (link, source) => linked(link, source || ""),
    isUserIgnored: () => false,
    isCacheClean: isRead,
    onCleanCache: work => { if (isRead()) work(); else waiting.push(work); },
    on: cacheEvents.on, offref: cacheEvents.offref, trigger: cacheEvents.trigger,
  };
  for (const [file, text] of Object.entries(files)) put(file, text);
  return {
    vault, metadataCache, disk, trashed, gate, put, drop, indexFile, forgetLinks, readLinks,
    textOf: file => disk.get(file)?.text ?? null,
    has: file => disk.has(file),
    paths: (prefix = "") => [...disk.keys()].filter(file => file.startsWith(prefix)).sort(),
    forgetListeners() { vaultEvents.clear(); cacheEvents.clear(); },
  };
}

export function createDevice({ login = "alice", device = login + "-1", admins = [], members = null, files = {}, access = null, protection = null, git = null, sync = null, storage = new Map(), pace = 1 } = {}) {
  class TAbstractFile {}
  class TFile extends TAbstractFile {}
  class TFolder extends TAbstractFile {}
  const notices = [], modals = [], events = eventHub(), triggered = [], leaves = [], prompts = [], issues = new Map();
  class Notice { constructor(message) { notices.push(String(message)); } hide() {} setMessage() {} }
  class Modal { constructor(app) { this.app = app; modals.push(this); } open() { this.onOpen?.(); } close() { this.onClose?.(); } }
  const place = createVault({
    ...files,
    "Collaboration/store.json": "{\"layout\":2}\n",
    ...(access ? { "Tools/obsidian/access.json": JSON.stringify(access) } : {}),
    ...(protection ? { "Tools/obsidian/protection.json": JSON.stringify(protection) } : {}),
  }, { TFile, TFolder });
  const { vault, metadataCache } = place;
  let actor = login, load = null;
  const app = {
    vault, metadataCache, appId: "lifecycle",
    workspace: {
      on: events.on, offref: events.offref, trigger: (name, ...values) => { triggered.push([name, ...values]); events.trigger(name, ...values); },
      getLeavesOfType: () => leaves, iterateAllLeaves: visit => leaves.forEach(visit), getActiveFile: () => null, getLeaf: () => ({ openFile: async () => {} }), updateOptions() {},
    },
    fileManager: {
      renameFile: (file, to) => vault.rename(file, to),
      trashFile: file => vault.trash(file, true),
      async promptForDeletion(file) { prompts.push(file.path); await this.trashFile(file); return true; },
    },
    plugins: { plugins: {}, enabledPlugins: new Set() },
    loadLocalStorage: key => (storage.has(key) ? structuredClone(storage.get(key)) : null),
    saveLocalStorage: (key, value) => { if (value === null || value === undefined) storage.delete(key); else storage.set(key, structuredClone(value)); },
  };
  printsAs(app, describeApp);
  const properties = text => load("orbit-core/collab/properties.js").parse(text).frontmatter;
  const parseYaml = text => { try { return JSON.parse(text); } catch { return properties("---\n" + text + "\n---\n"); } };
  metadataCache.getFileCache = file => { const text = place.textOf(file.path); return text === null || file.extension !== "md" ? null : { frontmatter: /^---\r?\n/.test(text) ? properties(text) : undefined }; };
  class Plugin {}
  class Component { load() {} unload() {} }
  const obsidian = { TAbstractFile, TFile, TFolder, Notice, Modal, parseYaml, stringifyYaml: value => JSON.stringify(value, null, 2), setIcon() {}, Plugin, Component, PluginSettingTab: Plugin, Setting: Plugin, MarkdownView: Plugin, EditorSuggest: Plugin, FuzzySuggestModal: Modal, AbstractInputSuggest: Plugin };
  const isAdmin = who => admins.includes(who ?? actor), roster = members || [...new Set([login, ...admins])].map(id => ({ id, label: id }));
  const team = () => ({ tieBreaker: "", decisionFormat: 2, decisionFormatBy: "", decisionFormatAt: "", changedBy: "", changedAt: "" });

  const self = {
    ...place, login, device, app, storage, notices, modals, prompts, leaves, triggered, issues,
    as(who) { actor = who; },
    file: name => vault.getAbstractFileByPath(name),
    load: file => load(file),
    boot() {
      const sandbox = createSandbox(obsidian, pace === 1 ? {} : { globals: { setTimeout: (run, ms, ...values) => setTimeout(run, ms / pace, ...values) } });
      load = file => sandbox.require(path.join(ROOT, file));
      const layouts = load("orbit-core/collab/store-layout.js");
      layouts.setStoreRoot("Collaboration");
      layouts.setLayout(2);
      load("orbit-core/collab/permissions.js").configurePermissions({ isAdmin });
      load("orbit-core/runtime/i18n.js").configureI18n(() => "en");
      const plugin = {
        app, manifest: { id: "orbit-identity", version: "0.1.0", dir: ".obsidian/plugins/orbit-identity" }, settings: { language: "en" }, settingsTrusted: true, disposed: false, storeMoving: false, logger: null,
        getActor: () => actor, deviceId: () => device, isAdmin, admins: () => [...admins], devices: new Map(), suiteBuild: () => "0.1.0+2026.12.22-dev.23",
        getMembers: () => roster, memberTaskFile: () => null, trackedPath: () => true,
        validateNotePath(file) { if (!load("orbit-core/collab/markdown.js").safePath(file)) throw new Error("Excluded source: " + file); return file; },
        registerEvent() {}, registerDomEvent() {}, register() {},
        setIssue: (key, error) => { if (error) issues.set(key, error.message); else issues.delete(key); },
        extension: { sectionOf: () => "human", locationOf: () => null, async ensureMemberFolders(who) { const folder = "团队/成员与分工/" + who + " (@" + who + ")"; await vault.adapter.mkdir(folder); return { memberFolder: folder, tasksPath: folder + "/任务与待办.md" }; } },
      };
      plugin.access = new (load("orbit-identity/src/access.js").AccessHost)(plugin);
      const workspace = plugin.workspaceService = new (load("orbit-collab-core/workspace.js").WorkspaceService)(plugin);
      const journal = plugin.journal = new (load("orbit-core/collab/journal.js").Journal)({
        adapter: vault.adapter, actor: () => actor, isAdmin, externalTask: id => workspace.get(id), externalDocument: () => ({ values: { permission: "team", owner: "" }, conflicts: {} }),
        checkIgnore: async () => false, team, onChange: data => app.workspace.trigger("orbit-collab:changed", data),
      });
      const moves = plugin.moves = new (load("orbit-collab-core/path-moves.js").PathMoves)({ app, actor: () => actor, index: null, git });
      vault.on("rename", (file, old) => moves.noteRename(old, file.path, Array.isArray(file.children)));
      self.documents = load("orbit-core/collab/document-store.js");
      self.closeDocuments = self.documents.openTaskStore(app, { owner: plugin, actor: () => actor, device: () => device, isAdmin, moves: () => moves });
      const lifecycle = plugin.lifecycle = new (load("orbit-collab-core/document-lifecycle.js").DocumentLifecycle)({ app, moves, documents: () => workspace.documents, canWrite: () => false, ensureFolder: folder => workspace.ensureFolder(folder) });
      const reviews = plugin.reviewService = new (load("orbit-collab-core/review.js").ReviewService)(plugin);
      plugin.api = {
        version: 1, workspace, moves, reviews, isAdmin, getMembers: () => roster, getActor: () => actor,
        get: (kind, id) => (kind === "task" && workspace.get(id)) || journal.get(kind, id),
        list: kind => (kind === "task" ? [...workspace.list(), ...journal.list(kind).filter(record => !workspace.has(record.id))] : journal.list(kind)),
        mutate: (kind, id, patch, options = {}) => (kind === "task" && workspace.get(id) ? workspace.updateTask(id, patch, options) : journal.mutate(kind, id, patch, { ...options, expectedHeads: options.expectedHeads ?? journal.get(kind, id)?.heads ?? [] })),
        purge: (kind, id, options) => journal.purge(kind, id, options), restore: receipt => journal.restore(receipt), archive: (kind, id, options) => journal.archive(kind, id, options), unarchive: (kind, id, options) => journal.unarchive(kind, id, options),
        hidden: (kind, id) => journal.hidden(kind, id), held: (kind, id) => (kind === undefined ? journal.held() : journal.heldRecord(kind, id)), isCold: (kind, id) => journal.isCold(kind, id), thaw: spec => journal.thaw(spec),
      };
      app.plugins.plugins = { "orbit-identity": { api: plugin.api }, ...(sync ? { "orbit-sync": { api: sync } } : {}) };
      Object.assign(self, { plugin, journal, workspace, moves, lifecycle, reviews, service: null });
      return self;
    },
    async start({ service = true, documents = true } = {}) {
      if (!self.plugin) self.boot();
      if (documents) await self.documents.taskStoreOf(app).whenReady();
      await self.plugin.access.load();
      await self.workspace.loadScope();
      await self.journal.refresh();
      await self.workspace.scan();
      if (git) await self.moves.refresh();
      self.service = self.plugin.references = new (load("orbit-collab-core/lifecycle-service.js").LifecycleService)(self.plugin);
      if (service) await self.service.start();
      return self;
    },
    async settle() {
      await self.journal.refresh();
      await self.workspace.scan();
      if (git) await self.moves.refresh();
      await self.service.load();
      await self.service.reconcile();
    },
    stop() {
      self.service?.dispose();
      self.lifecycle?.dispose();
      self.moves?.dispose();
      self.reviews?.dispose();
      self.workspace?.dispose?.();
      self.journal?.dispose?.();
      self.plugin?.access.dispose?.();
      void self.closeDocuments?.();
      if (self.plugin) self.plugin.disposed = true;
      self.plugin = null;
      place.forgetListeners();
      events.clear();
    },
    async restart(options) {
      self.stop();
      place.gate.restart();
      return self.start(options);
    },
    dispose() {
      self.stop();
      place.gate.end();
    },
    operations: () => self.service.operations().map(operation => operation.action + ":" + operation.state),
    shows: (kind, id) => { const record = self.journal.get(kind, id); return Boolean(record && !record.archived); },
  };
  return self.boot();
}

export async function startDevice(t, files, options = {}) {
  const device = createDevice({ files, ...options });
  t.after(() => device.dispose());
  return device.start();
}

export async function cutAt(device, { op, path: at, stage }, run) {
  const { gate } = device, ended = new Promise(resolve => gate.program.endings.add(() => resolve("cut")));
  gate.cutWith(entry => (entry.op === op && entry.path === at ? stage : null));
  const result = await Promise.race([ended, run().then(() => "done", error => error.message)]);
  gate.cutWith(null);
  if (result !== "cut") throw new Error("The program was to end " + stage + " " + op + " " + at + ", but the run went on: " + result);
}

export function openInEditor(device, file, text) {
  const note = device.file(file), lastSavedData = device.textOf(file);
  const view = {
    file: note, lastSavedData, dirty: text !== lastSavedData, getViewData: () => text,
    save: async () => { await device.vault.modify(note, text); Object.assign(view, { lastSavedData: text, dirty: false }); },
  };
  const editor = view.editor = { get text() { return text; }, set text(next) { text = next; view.dirty = true; }, getValue: () => text };
  device.leaves.push({ view: printsAs(view, describeView) });
  return editor;
}

export function whileWaitingForSync(device, change) {
  const { service } = device, hold = service.withSync.bind(service);
  service.withSync = (work, options) => hold(async () => { await change(); return work(); }, options);
}

export function connect(...devices) {
  const isOwn = file => /^\.(?:obsidian|trash)(?:\/|$)/.test(file);
  const textsOf = device => new Map([...device.disk].filter(([file]) => !isOwn(file)).map(([file, entry]) => [file, entry.text]));
  const shared = textsOf(devices[0]), seen = new Map(devices.map(device => [device, new Map(shared)]));
  const exchange = device => {
    const before = seen.get(device), mine = textsOf(device), changes = [], conflicts = [];
    for (const file of new Set([...before.keys(), ...shared.keys(), ...mine.keys()])) {
      const was = before.get(file), here = mine.get(file), there = shared.get(file);
      if (here === there) continue;
      if (here !== was && there !== was) conflicts.push(file);
      changes.push([file, here !== was && there !== was ? here ?? there : here !== was ? here : there]);
    }
    changes.sort(([, left], [, right]) => Number(left !== undefined) - Number(right !== undefined));
    for (const [file, text] of changes) {
      if (text === undefined) shared.delete(file); else shared.set(file, text);
      if (mine.get(file) === text) continue;
      if (text === undefined) device.drop(file); else device.put(file, text);
    }
    seen.set(device, new Map(shared));
    return conflicts;
  };
  return () => [...devices, ...devices].flatMap(exchange);
}

const MINUTE = 60000, blobOf = text => createHash("sha1").update(text).digest("hex");
export function createHistory() {
  const commits = [], after = sha => commits.findIndex(commit => commit.sha === sha) + 1;
  return {
    git: {
      available: async () => true, head: async () => commits.at(-1)?.sha ?? null, isAncestor: async () => true, upstream: async () => null, blobs: async () => new Map(), dispose() {},
      changes: async (from, to) => commits.slice(from ? after(from) : 0, after(to)),
    },
    commit(changes, { login = "alice", minute = 0 } = {}) {
      commits.push({
        sha: String(commits.length + 1).padStart(40, "0"), login, email: "", at: Math.floor(Date.now() / 1000) * 1000 + minute * MINUTE,
        changes: changes.map(([status, file, text, from = file]) => ({ status, path: file, oldPath: status === "A" ? "" : from, oldBlob: status === "A" ? "" : blobOf(text), newBlob: status === "D" ? "" : blobOf(text) })),
      });
    },
  };
}

const HASH = "0".repeat(64);
export const uuid = number => "00000000-0000-4000-8000-" + String(number).padStart(12, "0");
export const pageLink = target => ({ kind: "page", target, relation: "link" });
export const pageWithId = (number, text) => "---\norbit_document_id: " + uuid(number) + "\n---\n" + text;
export const taskAbout = page => ({ title: "Prepare it", description: "", status: "todo", assignee: "", priority: "none", labels: [], project: "", cycle: "", due: "", note: page, decisionId: "", blockedBy: [], rank: 0, archived: false, parentId: "", permission: "team", editors: [] });
export const decisionAbout = (page, values = {}) => ({ title: "Which one?", options: [{ id: "a", label: "A" }, { id: "b", label: "B" }], mode: "single", allowOther: false, eligible: [], quorum: 1, closesAt: "", status: "open", outcome: "", rationale: "", taskId: "", links: page ? [pageLink(page)] : [], ...values });
export const threadOn = (id, page, text = "Please check") => ({ taskId: "", text, deleted: false, decisionId: "", parentId: "", documentId: id, anchor: { kind: "document", path: page, documentKey: "", documentHash: HASH, textHash: HASH, from: 0, to: 0, quote: "", prefix: "", suffix: "" }, resolved: false });
