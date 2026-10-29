"use strict";

// Where each decision's block lives (Orbit Collab 0.1.0), so that a decision whose only pages were deleted can be
// archived by derivation while they stay deleted. The index maps each note to the decision IDs of its `orbit-decision`
// blocks. It follows renames and edits and keeps the entries of deleted notes: that is what it remembers. It is kept per
// device (`orbit-decisions-homes` in Obsidian's local storage, never in the vault or in Git), and a note deleted before
// this device indexed it is read once from its last version in Git (read-only commands). Nothing here writes shared
// records: every device derives the same answer from the vault, Git and Orbit Identity's document lifecycle.
const { TFile } = require("obsidian");
const { safePath, archivedPath } = require("../../orbit-collab-core/markdown");
const { documentLifecycle, deletedDocument } = require("../../orbit-collab-core/notifications");
const { place } = require("../../orbit-collab-core/store-layout");

const STORAGE = "orbit-decisions-homes", MAX_PATHS = 5000, MAX_CHECKED = 2000, GIT_BATCH = 40;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const FENCE = /^```orbit-decision[^\S\r\n]*\r?\n([\s\S]*?)\r?\n```/gm;

// The decision IDs of the blocks in a note's text.
function blockIds(text) {
  const ids = new Set();
  for (const match of String(text || "").matchAll(FENCE)) {
    try { const id = JSON.parse(match[1].trim())?.id; if (typeof id === "string" && UUID.test(id)) ids.add(id.toLowerCase()); } catch { /* Not a reference. */ }
  }
  return [...ids];
}

class DecisionHomes {
  constructor(plugin) {
    this.plugin = plugin; this.app = plugin.app; this.byPath = new Map(); this.checked = new Set(); this.byId = null; this.disposed = false;
    this.load();
  }
  load() {
    let saved = null;
    try { saved = typeof this.app.loadLocalStorage === "function" ? this.app.loadLocalStorage(STORAGE) : null; } catch { saved = null; }
    if (!saved || typeof saved !== "object" || saved.schema !== 1) return;
    for (const [path, ids] of Object.entries(saved.paths || {})) {
      if (!safePath(path) || !Array.isArray(ids)) continue;
      const kept = ids.filter(id => typeof id === "string" && UUID.test(id));
      if (kept.length) this.byPath.set(path, new Set(kept));
    }
    for (const path of Array.isArray(saved.checked) ? saved.checked : []) if (typeof path === "string") this.checked.add(path);
  }
  save() {
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      if (this.disposed || typeof this.app.saveLocalStorage !== "function") return;
      const paths = Object.fromEntries([...this.byPath].filter(([, ids]) => ids.size).slice(-MAX_PATHS).map(([path, ids]) => [path, [...ids]]));
      try { this.app.saveLocalStorage(STORAGE, { schema: 1, paths, checked: [...this.checked].slice(-MAX_CHECKED) }); } catch { /* The index is rebuilt next time. */ }
    }, 1000);
  }
  set(path, ids) {
    const before = this.byPath.get(path), next = new Set(ids);
    if (before && before.size === next.size && [...next].every(id => before.has(id))) return false;
    if (next.size) this.byPath.set(path, next); else this.byPath.delete(path);
    this.byId = null; this.save();
    return true;
  }
  // Every note with code blocks, once at layout ready; the metadata cache spares reading notes without any.
  async scan() {
    const seen = new Set();
    for (const file of this.app.vault.getMarkdownFiles()) {
      if (this.disposed) return;
      seen.add(file.path);
      await this.index(file);
    }
    // An entry of a note that exists now but was not seen (a hidden or excluded path) stays; one whose note exists and
    // holds no block any more was cleared by index().
    for (const path of [...this.byPath.keys()]) if (seen.has(path) && !this.byPath.get(path)?.size) this.byPath.delete(path);
    this.byId = null; this.save();
  }
  async index(file) {
    if (!(file instanceof TFile) || file.extension !== "md" || !safePath(file.path)) return false;
    const sections = this.app.metadataCache.getFileCache(file)?.sections;
    if (sections && !sections.some(section => section.type === "code")) return this.set(file.path, []);
    let text = "";
    try { text = await this.app.vault.cachedRead(file); } catch { return false; }
    return this.set(file.path, blockIds(text));
  }
  rename(file, previous) {
    const ids = this.byPath.get(previous);
    if (!ids) return;
    this.byPath.delete(previous); this.byPath.set(file.path, ids); this.byId = null; this.save();
  }
  // Notes deleted before this device indexed them: their last version in Git, read once per path (at most GIT_BATCH per
  // call). Resolves true when it learned a block placement.
  async fromGit() {
    const lifecycle = documentLifecycle(this.app);
    if (!lifecycle || typeof lifecycle.deletedPaths !== "function") return false;
    let deleted = [];
    try { deleted = lifecycle.deletedPaths() || []; } catch { deleted = []; }
    const wanted = deleted.filter(path => typeof path === "string" && /\.md$/i.test(path) && safePath(path) && !this.byPath.has(path) && !this.checked.has(path)).slice(0, GIT_BATCH);
    const root = this.app.vault.adapter?.getBasePath?.();
    if (!wanted.length || !root) return false;
    let git = null, learned = false;
    try {
      const { GitHistory, gitBinary } = require("../../orbit-collab-core/git-history");
      git = new GitHistory({ root, gitPath: await gitBinary(this.app) });
      if (!await git.available()) return false;
      for (const path of wanted) {
        if (this.disposed) break;
        let commits = [];
        try { commits = await git.fileLog(path, 3); } catch { commits = []; }
        const specs = commits.filter(commit => commit.path).map(commit => `${commit.sha}:${commit.path}`);
        let text = "";
        if (specs.length) {
          try { const blobs = await git.blobs(specs); text = specs.map(spec => blobs.get(spec)?.text).find(value => typeof value === "string") || ""; } catch { text = ""; }
        }
        this.checked.add(path);
        const ids = blockIds(text);
        if (ids.length && !this.byPath.has(path)) { this.set(path, ids); learned = true; }
      }
      this.save();
    } catch { /* Git is optional: the index only knows what this device saw. */ }
    finally { try { git?.dispose(); } catch { /* Closed. */ } }
    return learned;
  }
  ids() {
    if (this.byId) return this.byId;
    const map = new Map();
    for (const [path, ids] of this.byPath) for (const id of ids) { if (!map.has(id)) map.set(id, []); map.get(id).push(path); }
    return (this.byId = map);
  }
  // `{path, at, by, commit}` when every note that held the decision's block is deleted now and the decision has no other
  // home (no generated reference note, no block in a live note); the newest deletion names the page. Null otherwise,
  // also for a decision this device never saw placed, and while any of its notes is moved, archived or unknown.
  bound(id) {
    if (typeof id !== "string" || !UUID.test(id)) return null;
    const lifecycle = documentLifecycle(this.app);
    if (!lifecycle) return null;
    const paths = this.ids().get(id.toLowerCase());
    if (!paths?.length) return null;
    try { if (this.app.vault.getAbstractFileByPath(`${place("decisions")}/${id}.md`)) return null; } catch { return null; }
    let newest = null;
    for (const path of paths) {
      if (this.app.vault.getAbstractFileByPath(path)) { if (!archivedPath(path, this.app)) return null; continue; }
      const gone = deletedDocument(this.app, path, lifecycle);
      if (!gone) return null;
      if (!newest || gone.at > newest.at) newest = gone;
    }
    return newest;
  }
  dispose() { this.disposed = true; clearTimeout(this.saveTimer); }
}

module.exports = { DecisionHomes, blockIds };
