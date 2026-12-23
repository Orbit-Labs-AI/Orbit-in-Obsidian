"use strict";
const path = require("node:path");
const { loadLocal } = require("./load.cjs");
const { Journal: SharedJournal } = require("../../orbit-core/collab/journal");
const md = require("../markdown");
const { CommentsService } = require("../comments");

class TFile { constructor(filePath, raw) { this.path = filePath; this.extension = "md"; this.stat = { size: Buffer.byteLength(raw) }; } }
const parseYaml = text => { try { return JSON.parse(text); } catch { return require("../properties").parse(`---\n${text}\n---\n`).frontmatter; } };
const Journal = class extends SharedJournal { constructor(options) { super({ checkIgnore: async () => false, ...options }); } };
const { describeApp, printsAs } = require("../../orbit-testkit/print.mjs");
const { WorkspaceService } = loadLocal(path.join(__dirname, "../workspace.js"), { TFile, parseYaml, stringifyYaml: JSON.stringify });

function eventHub() {
  const listeners = new Map();
  return {
    listeners,
    on(name, callback) { if (!listeners.has(name)) listeners.set(name, new Set()); listeners.get(name).add(callback); return { name, callback }; },
    offref(ref) { listeners.get(ref?.name)?.delete(ref.callback); },
    trigger(name, ...args) { for (const callback of [...(listeners.get(name) || [])]) callback(...args); },
    count(name) { return listeners.get(name)?.size || 0; },
  };
}

function sharedVault(entries = { "Notes/a.md": "Before\nA selected passage\nAfter\n" }) {
  const files = new Map(), objects = new Map(), folders = new Set(), reads = [], writes = [], removes = [], failing = new Set();
  const vaultEvents = eventHub();
  const put = (filePath, raw) => { files.set(filePath, raw); if (!objects.has(filePath)) objects.set(filePath, new TFile(filePath, raw)); objects.get(filePath).stat.size = Buffer.byteLength(raw); };
  for (const [filePath, raw] of Object.entries(entries)) put(filePath, raw);
  const adapter = {
    exists: async filePath => files.has(filePath) || folders.has(filePath),
    mkdir: async filePath => { folders.add(filePath); },
    read: async filePath => { reads.push(filePath); if (failing.has(filePath)) throw new Error("Unreadable"); if (!files.has(filePath)) throw new Error("Missing source"); return files.get(filePath); },
    write: async (filePath, raw) => { writes.push(filePath); const created = !files.has(filePath); put(filePath, raw); vaultEvents.trigger(created ? "create" : "modify", objects.get(filePath)); },
    remove: async filePath => { removes.push(filePath); const file = objects.get(filePath); files.delete(filePath); objects.delete(filePath); if (file) vaultEvents.trigger("delete", file); },
    list: async folder => ({ files: [...files.keys()].filter(file => file.startsWith(`${folder}/`) && !file.slice(folder.length + 1).includes("/")), folders: [] }),
  };
  const externalRemove = filePath => { const file = objects.get(filePath); files.delete(filePath); objects.delete(filePath); if (file) vaultEvents.trigger("delete", file); };
  return { files, objects, folders, adapter, put, reads, writes, removes, failing, vaultEvents, externalRemove };
}

const liveDevices = new Set();
function disposeDevices() {
  for (const node of liveDevices) { node.plugin.commentsService?.dispose?.(); node.comments.dispose(); node.workspace.dispose?.(); }
  liveDevices.clear();
}

function device(vault, { actor: initialActor = "alice", visible = [], members = [] } = {}) {
  let actor = initialActor;
  const storage = new Map(), workspaceEvents = eventHub(), triggered = [];
  const leaves = () => visible.map(filePath => ({ view: { file: vault.objects.get(filePath), containerEl: { nodeType: 1, isConnected: true, isShown: () => true } } }));
  const app = {
    plugins: { plugins: {} },
    loadLocalStorage: key => (storage.has(key) ? storage.get(key) : null),
    saveLocalStorage: (key, value) => { if (value === null || value === undefined) storage.delete(key); else storage.set(key, value); },
    vault: {
      adapter: vault.adapter, configDir: ".obsidian",
      getAbstractFileByPath: filePath => vault.objects.get(filePath), getMarkdownFiles: () => [...vault.objects.values()].filter(file => file.path.endsWith(".md")),
      read: file => vault.adapter.read(file.path), cachedRead: file => vault.adapter.read(file.path), createFolder: vault.adapter.mkdir,
      create: async (filePath, raw) => { await vault.adapter.write(filePath, raw); return vault.objects.get(filePath); },
      process: async (file, callback) => vault.adapter.write(file.path, callback(vault.files.get(file.path))),
      on: (name, callback) => vault.vaultEvents.on(name, callback), offref: ref => vault.vaultEvents.offref(ref),
    },
    workspace: {
      on: (name, callback) => workspaceEvents.on(name, callback), offref: ref => workspaceEvents.offref(ref),
      trigger: (name, ...args) => { triggered.push(name); workspaceEvents.trigger(name, ...args); },
      getLeavesOfType: type => (type === "markdown" ? leaves() : []),
    },
  };
  printsAs(app, describeApp);
  const plugin = { app, settingsTrusted: true, settings: {}, getActor: () => actor, getMembers: () => members, withJournal: callback => callback(),
    registerEvent() {}, validateNotePath(filePath) { if (!md.safePath(filePath) || filePath.startsWith("Notes/Blocked/")) throw new Error("Excluded source"); } };
  const workspace = plugin.workspaceService = new WorkspaceService(plugin);
  const comments = plugin.commentsService = new CommentsService(plugin);
  const journal = plugin.journal = new Journal({ adapter: vault.adapter, actor: () => actor, externalTask: id => workspace.get(id), externalDocument: (values, id) => plugin.commentsService.journalSource(values, id) });
  plugin.mutate = (kind, id, patch, options) => kind === "comment" && (patch.documentId || journal.get(kind, id)?.values.documentId) ? plugin.commentsService.mutate(id, patch, options) : journal.mutate(kind, id, patch, options);
  plugin.api = { version: 1, comments, workspace, getActor: plugin.getActor, getMembers: () => members,
    get: (kind, id) => kind === "task" ? workspace.get(id) || journal.get(kind, id) : journal.get(kind, id),
    list: kind => kind === "task" ? workspace.list() : journal.list(kind), mutate: plugin.mutate };
  const node = { app, plugin, workspace, comments, journal, storage, triggered, workspaceEvents, as: login => { actor = login; }, setVisible: paths => { visible = paths; } };
  liveDevices.add(node);
  return node;
}

async function documentThread(node, vault, { filePath = "Notes/a.md", from = 7, to = 25, text = "Please review" } = {}) {
  await node.workspace.scan();
  const anchor = await node.comments.capture({ path: filePath, expectedHash: md.digest(vault.files.get(filePath)), from, to });
  return node.comments.add({ topicKind: "document", anchor, text, expectedSourceHash: anchor.documentHash, expectedTopicHeads: [] });
}

module.exports = { TFile, WorkspaceService, CommentsService, sharedVault, device, disposeDevices, documentThread, eventHub };
