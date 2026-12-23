"use strict";
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const { describeApp, printsAs } = require("../../orbit-testkit/print.mjs");
const { seededRepos, engineFor } = require("./engine-helpers.cjs");
const { storeRemovals } = require("../../orbit-core/collab/store-removals");

const notices = [];
const HOST = new Proxy({ Platform: {}, setIcon() {}, Modal: class Modal { constructor(app) { this.app = app; } }, Notice: class Notice { constructor(text) { notices.push(text); } } }, { get: (target, key) => (key in target ? target[key] : class {}) });
const load = Module._load;
Module._load = function hosted(request, parent, isMain) { return request === "obsidian" ? HOST : load.call(this, request, parent, isMain); };
const { ConflictStore } = require("../src/conflicts");

const FOLDER = "Agent/collaboration/conflicts";
const page = ({ status = "draft", day = "some day" } = {}) => `---\nupdated: 2026-01-09\nstatus: ${status}\n---\n\n# Page\n\nWe meet ${day}.\n\nend\n`;
const plan = budget => `{\n  "budget": ${budget},\n  "owner": "anna"\n}\n`;
const VERSIONS = {
  "notes/passage.md": { base: page(), theirs: page({ day: "on Friday" }), ours: page({ day: "on Monday" }) },
  "notes/property.md": { base: page(), theirs: page({ status: "approved" }), ours: page({ status: "review" }) },
  "notes/deleted.md": { base: "# Spec\n\nOld.\n", theirs: null, ours: "# Spec\n\nMine.\n" },
  "data/plan.json": { base: plan(50), theirs: plan(200), ours: plan(100) },
  "img/plan.png": { base: "\0first", theirs: "\0theirs", ours: "\0ours" },
};
const side = name => Object.fromEntries(Object.entries(VERSIONS).map(([p, versions]) => [p, versions[name]]));

class Pane {
  constructor(vault, file, { mode = "source", refuses = false } = {}) {
    Object.assign(this, { vault, file, mode, refuses, dirty: false, saving: false, savePromise: null });
    this.editor = {
      getValue: () => this.source,
      offsetToPos: offset => offset,
      replaceRange: (insert, from, to) => { if (!this.refuses) this.source = this.source.slice(0, from) + insert + this.source.slice(to); },
    };
    this.show(vault.text(file.path));
  }
  show(text) { Object.assign(this, { source: text, reading: text, lastSavedData: text }); }
  getMode() { return this.mode; }
  getViewData() { return this.mode === "source" ? this.source : this.reading; }
  type(text) { this.source += text; this.dirty = true; }
  async save() {
    this.dirty = false;
    if (this.getViewData() !== this.lastSavedData) this.vault.put(this.file.path, this.getViewData());
  }
}

function openVault(folder) {
  const files = new Map(), panes = [], trashed = [], local = new Map(), full = p => path.join(folder, ...p.split("/"));
  const isFile = p => { try { return fs.statSync(full(p)).isFile(); } catch { return false; } };
  const text = p => (isFile(p) ? fs.readFileSync(full(p), "utf8") : null);
  const put = (p, data) => {
    fs.mkdirSync(path.dirname(full(p)), { recursive: true });
    fs.writeFileSync(full(p), data);
    for (const pane of panes) if (pane.file.path === p) pane.show(text(p));
  };
  const fileAt = p => {
    if (!isFile(p)) return null;
    if (!files.has(p)) files.set(p, { path: p, name: p.split("/").pop(), extension: p.split(".").pop() });
    return files.get(p);
  };
  const vault = {
    text, put,
    getAbstractFileByPath: fileAt,
    process: async (file, change) => { const next = change(text(file.path)); put(file.path, next); return next; },
    delete: async file => { fs.unlinkSync(full(file.path)); },
    readBinary: async file => fs.readFileSync(full(file.path)),
    modifyBinary: async (file, data) => put(file.path, Buffer.from(data)),
    createBinary: async (p, data) => put(p, Buffer.from(data)),
    adapter: {
      exists: async p => fs.existsSync(full(p)),
      list: async p => ({ files: fs.readdirSync(full(p)).map(name => `${p}/${name}`), folders: [] }),
      read: async p => fs.readFileSync(full(p), "utf8"),
      stat: async p => { const { mtimeMs, size } = fs.statSync(full(p)); return { mtime: mtimeMs, size }; },
      remove: async p => { fs.unlinkSync(full(p)); },
    },
  };
  const move = (from, to) => { fs.mkdirSync(path.dirname(full(to)), { recursive: true }); fs.renameSync(full(from), full(to)); };
  const fileManager = { trashFile: async file => { trashed.push(file.path); fs.unlinkSync(full(file.path)); } };
  const open = (p, options) => { const pane = new Pane(vault, fileAt(p), options); panes.push(pane); return pane; };
  const app = printsAs({ vault, fileManager, workspace: { getLeavesOfType: () => panes.map(view => ({ view })) }, plugins: { plugins: {}, enabledPlugins: new Set() },
    loadLocalStorage: key => structuredClone(local.get(key) ?? null), saveLocalStorage: (key, value) => { if (value === null) local.delete(key); else local.set(key, structuredClone(value)); } }, describeApp);
  return { app, text, put, move, open, trashed };
}

async function mergeBoth(s) {
  s.commitAs(s.maint, "before", side("base"));
  s.git(s.bob, "pull", "-q", "--ff-only");
  s.commitAs(s.maint, "theirs", side("theirs"));
  for (const [p, content] of Object.entries(side("ours"))) s.write(s.bob, p, content);
  await engineFor(s, s.bob).cycle("manual");
}

async function createConflicts(t, { hooks = {}, identity = null } = {}) {
  const s = await seededRepos(t, "conflicts", mergeBoth), vault = openVault(s.bob), engine = engineFor(s, s.bob, { hooks: { removals: storeRemovals(vault.app), ...hooks } });
  const plugin = { app: vault.app, engine, conflictFolder: () => FOLDER, conflictFolders: () => [FOLDER] };
  if (identity) vault.app.plugins.plugins["orbit-identity"] = { api: identity };
  const store = new ConflictStore(plugin);
  await store.load();
  const records = new Map(store.list().map(record => [record.path, record]));
  return {
    ...vault, plugin, engine, store,
    record: p => records.get(p),
    choose: (p, choice) => store.resolve(records.get(p).id, choice),
    forge: async (p, fields) => { vault.put(`${FOLDER}/${records.get(p).id}.json`, JSON.stringify({ ...records.get(p), ...fields })); await store.load(); },
    closed: p => s.read(s.bob, `${FOLDER}/${records.get(p).id}.json`) === null,
    sync: async () => { engine.dirty = true; await engine.cycle("manual"); return engine.status().state; },
    shared: s.remoteText,
    elsewhere: (files, content) => s.commitAs(s.maint, "more", typeof files === "string" ? { [files]: content } : files),
  };
}

module.exports = { FOLDER, VERSIONS, createConflicts, notices };
