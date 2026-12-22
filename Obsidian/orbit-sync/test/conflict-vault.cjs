"use strict";
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const Module = require("node:module");
const { scratchRepos, engineFor } = require("./engine-helpers.cjs");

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
  const files = new Map(), panes = [], trashed = [], full = p => path.join(folder, ...p.split("/"));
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
  const fileManager = { trashFile: async file => { trashed.push(file.path); fs.unlinkSync(full(file.path)); } };
  const open = (p, options) => { const pane = new Pane(vault, fileAt(p), options); panes.push(pane); return pane; };
  const app = { vault, fileManager, workspace: { getLeavesOfType: () => panes.map(view => ({ view })) }, plugins: { plugins: {}, enabledPlugins: new Set() } };
  return { app, text, put, open, trashed };
}

let merged = null;
async function mergedTeam() {
  const s = scratchRepos("orbit-conflicts-seed-");
  process.once("exit", s.cleanup);
  s.commitAs(s.maint, "before", side("base"));
  s.git(s.bob, "pull", "-q", "--ff-only");
  s.commitAs(s.maint, "theirs", side("theirs"));
  for (const [p, content] of Object.entries(side("ours"))) s.write(s.bob, p, content);
  await engineFor(s, s.bob).cycle("manual");
  return s;
}

async function createConflicts(t, { hooks = {}, identity = null } = {}) {
  const seed = await (merged ||= mergedTeam()), root = fs.mkdtempSync(path.join(os.tmpdir(), "orbit-conflicts-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.cpSync(seed.root, root, { recursive: true, preserveTimestamps: true });
  const [bob, maint, remote] = ["bob", "maint", "remote.git"].map(name => path.join(root, name));
  for (const clone of [bob, maint]) {
    const config = path.join(clone, ".git", "config");
    fs.writeFileSync(config, fs.readFileSync(config, "utf8").replace(seed.remote, remote));
  }
  const env = { ...seed.env, HOME: root, GIT_CONFIG_GLOBAL: path.join(root, "gitconfig") };
  const git = (cwd, ...args) => execFileSync("git", args, { cwd, env, encoding: "utf8", stdio: "pipe" });
  const vault = openVault(bob), engine = engineFor({ env }, bob, { hooks });
  const plugin = { app: vault.app, engine, conflictFolder: () => FOLDER, conflictFolders: () => [FOLDER] };
  if (identity) vault.app.plugins.plugins["orbit-identity"] = { api: identity };
  const store = new ConflictStore(plugin);
  await store.load();
  const records = new Map(store.list().map(record => [record.path, record]));
  return {
    ...vault, plugin, engine, store,
    record: p => records.get(p),
    choose: (p, choice) => store.resolve(records.get(p).id, choice),
    closed: p => !fs.existsSync(path.join(bob, `${FOLDER}/${records.get(p).id}.json`)),
    sync: async () => { engine.dirty = true; await engine.cycle("manual"); return engine.status().state; },
    shared: p => { try { return git(remote, "show", `collab:${p}`); } catch { return null; } },
    elsewhere(p, content) {
      git(maint, "pull", "-q", "--ff-only", "origin", "collab");
      fs.writeFileSync(path.join(maint, p), content);
      git(maint, "commit", "-q", "-a", "-m", "more");
      git(maint, "push", "-q", "origin", "collab");
    },
  };
}

module.exports = { FOLDER, VERSIONS, createConflicts, notices };
