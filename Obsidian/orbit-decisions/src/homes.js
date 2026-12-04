"use strict";

const { TFile } = require("obsidian");
const { safePath } = require("../../orbit-core/storage/vault-paths");
const { documentLifecycle, deletedDocument } = require("../../orbit-core/collab/notification-links");
const { place } = require("../../orbit-core/collab/store-layout");
const { decisionBlocks, DECISION_ID } = require("./fences");
const { provider } = require("./providers");

const STORAGE_KEY = "orbit-decisions-homes";
const HOMES_GIT_BATCH = 40;
const BLOCK_SECTIONS = new Set(["code", "list", "callout", "blockquote"]);
const blockIds = text => { const s = String(text ?? ""); return s.includes("orbit-decision") ? [...new Set(decisionBlocks(s).map(b => b.id))] : []; };
const stampOf = f => (Number.isFinite(f?.stat?.mtime) && Number.isFinite(f?.stat?.size) ? `${f.stat.mtime}:${f.stat.size}` : "");
const mayHold = cache => Array.isArray(cache?.sections) && cache.sections.some(s => BLOCK_SECTIONS.has(s?.type));
const msg = e => e?.message || "Error";

class DecisionHomes {
  constructor(plugin) {
    Object.assign(this, {
      plugin, app: plugin.app, byPath: new Map(), stamps: new Map(), checked: new Set(),
      byId: null, disposed: false, scanned: false, scanning: null, backfill: null, backfillAgain: false, gitMissing: false, saveTimer: null,
    });
    this.load();
  }

  load() {
    let saved = null;
    try { saved = this.app.loadLocalStorage?.(STORAGE_KEY) ?? null; } catch {}
    if (!saved || typeof saved !== "object" || saved.schema !== 1) return;
    for (const [p, ids] of Object.entries(saved.paths || {})) {
      if (!safePath(p) || !Array.isArray(ids)) continue;
      const kept = ids.filter(id => typeof id === "string" && DECISION_ID.test(id)).map(id => id.toLowerCase());
      if (kept.length) this.byPath.set(p, new Set(kept));
    }
    for (const p of Array.isArray(saved.checked) ? saved.checked : []) if (typeof p === "string") this.checked.add(p);
    if (saved.stamps && typeof saved.stamps === "object" && !Array.isArray(saved.stamps)) {
      for (const [p, s] of Object.entries(saved.stamps)) if (safePath(p) && typeof s === "string" && s) this.stamps.set(p, s);
    }
  }

  save() {
    if (!this.disposed && this.saveTimer === null) this.saveTimer = setTimeout(() => { this.saveTimer = null; this.flush(); }, 1000);
  }

  flush() {
    if (typeof this.app.saveLocalStorage !== "function") return;
    try {
      this.app.saveLocalStorage(STORAGE_KEY, {
        schema: 1,
        paths: Object.fromEntries([...this.byPath].filter(([, ids]) => ids.size).slice(-5000).map(([p, ids]) => [p, [...ids]])),
        checked: [...this.checked].slice(-2000),
        stamps: Object.fromEntries([...this.stamps].slice(-5000)),
      });
    } catch (e) { this.plugin.logger?.warn?.("decisions.homes-save-failed", { paths: this.byPath.size, error: msg(e) }); }
  }

  set(path, ids, stamp) {
    const before = this.byPath.get(path), next = new Set(ids);
    const changed = before ? before.size !== next.size || [...next].some(id => !before.has(id)) : next.size > 0;
    if (changed) {
      if (next.size) this.byPath.set(path, next); else this.byPath.delete(path);
      this.byId = null;
    }
    let restamped = false;
    if (stamp !== undefined) {
      if (!stamp) restamped = this.stamps.delete(path);
      else if (this.stamps.get(path) !== stamp) { this.stamps.set(path, stamp); restamped = true; }
    }
    if (changed || restamped) this.save();
    return changed;
  }

  indexable(file) { return file instanceof TFile && file.extension === "md" && safePath(file.path); }

  async readNote(file, stamp) {
    try {
      const text = await this.app.vault.cachedRead(file);
      return !this.disposed && this.set(file.path, blockIds(text), stamp);
    } catch (e) { this.plugin.logger?.warn?.("decisions.homes-read-failed", { error: msg(e) }); return false; }
  }

  async index(file) {
    if (this.disposed || !this.indexable(file)) return false;
    const cache = this.app.metadataCache.getFileCache(file);
    return !cache ? false : mayHold(cache) ? this.readNote(file, stampOf(file)) : this.set(file.path, [], "");
  }

  scan({ signal = null } = {}) {
    return (this.scanning ||= this.runScan(signal).then(changed => {
      if (!this.disposed && !signal?.aborted) this.scanned = true;
      else this.scanning = null;
      return changed;
    }, e => { this.scanning = null; this.plugin.logger?.warn?.("decisions.homes-scan-failed", { error: msg(e) }); return false; }));
  }

  async runScan(signal) {
    const seen = new Set(), pending = [];
    let changed = false;
    for (const file of this.app.vault.getMarkdownFiles()) {
      if (this.disposed || signal?.aborted) return changed;
      if (!this.indexable(file)) continue;
      seen.add(file.path);
      const stamp = stampOf(file);
      if (stamp && this.stamps.get(file.path) === stamp) continue;
      const cache = this.app.metadataCache.getFileCache(file);
      if (!cache) continue;
      if (!mayHold(cache)) { changed = this.set(file.path, [], "") || changed; continue; }
      pending.push([file, stamp]);
    }
    for (let i = 0; i < pending.length; i += 24) {
      if (this.disposed || signal?.aborted) return changed;
      changed = (await Promise.all(pending.slice(i, i + 24).map(([f, s]) => this.readNote(f, s)))).some(Boolean) || changed;
    }
    let forgotten = false;
    for (const p of [...this.stamps.keys()]) if (!seen.has(p)) forgotten = this.stamps.delete(p) || forgotten;
    if (forgotten) this.save();
    this.plugin.logger?.info?.("decisions.homes-scanned", { notes: seen.size, read: pending.length, placements: this.byPath.size });
    return changed;
  }

  remove(file) {
    const path = typeof file === "string" ? file : file?.path;
    if (!path) return false;
    const had = this.byPath.delete(path), stamped = this.stamps.delete(path);
    if (had) this.byId = null;
    if (had || stamped) this.save();
    return had;
  }

  rename(file, previous) {
    const ids = this.byPath.get(previous), stamp = this.stamps.get(previous);
    if (!ids && stamp === undefined) return;
    this.byPath.delete(previous);
    this.stamps.delete(previous);
    if (file?.path && safePath(file.path)) {
      if (ids) this.byPath.set(file.path, ids);
      if (stamp !== undefined) this.stamps.set(file.path, stamp);
    }
    this.byId = null;
    this.save();
  }

  homelessDecisions() {
    const api = provider(this.app);
    if (!api) return null;
    const ids = new Set();
    try {
      for (const r of [...(api.list("decision") || []), ...(api.coldTopics?.({ kind: "decision" })?.topics || [])]) if (typeof r?.id === "string") ids.add(r.id.toLowerCase());
    } catch { return null; }
    const known = this.ids();
    let folder = "";
    try { folder = place("decisions"); } catch {}
    return [...ids].filter(id => !known.has(id) && !(folder && this.app.vault.getAbstractFileByPath(`${folder}/${id}.md`)));
  }

  fromGit() {
    if (this.backfill) { this.backfillAgain = true; return this.backfill; }
    const run = async () => {
      let learned = false;
      do { this.backfillAgain = false; learned = (await this.backfillOnce()) || learned; } while (this.backfillAgain && !this.disposed);
      return learned;
    };
    return (this.backfill = run().finally(() => { this.backfill = null; }));
  }

  async backfillOnce() {
    if (this.disposed || this.gitMissing) return false;
    const lifecycle = documentLifecycle(this.app), homeless = typeof lifecycle?.deletedPaths === "function" ? this.homelessDecisions() : [];
    if (typeof lifecycle?.deletedPaths !== "function" || (Array.isArray(homeless) && !homeless.length)) return false;
    let deleted = [];
    try { deleted = lifecycle.deletedPaths() || []; } catch {}
    const wanted = deleted.filter(p => typeof p === "string" && /\.md$/i.test(p) && safePath(p) && !this.byPath.has(p) && !this.checked.has(p)).slice(0, HOMES_GIT_BATCH);
    const root = this.app.vault.adapter?.getBasePath?.();
    if (!wanted.length || !root) return false;
    let git = null, learned = false, failures = 0;
    try {
      const { GitHistory, gitBinary } = require("../../orbit-core/node/git-history");
      git = new GitHistory({ root, gitPath: await gitBinary(this.app) });
      if (!await git.available()) { this.gitMissing = true; return false; }
      for (const p of wanted) {
        if (this.disposed) break;
        const text = await this.lastText(git, p).catch(() => { failures += 1; return ""; });
        this.checked.add(p);
        const ids = blockIds(text);
        if (ids.length && !this.byPath.has(p)) learned = this.set(p, ids) || learned;
      }
      this.save();
    } catch (e) { this.plugin.logger?.warn?.("decisions.homes-git-failed", { paths: wanted.length, error: msg(e) }); }
    finally { try { git?.dispose(); } catch {} }
    if (failures) this.plugin.logger?.warn?.("decisions.homes-git-reads-failed", { paths: wanted.length, failures });
    return learned;
  }

  async lastText(git, path) {
    const specs = (await git.fileLog(path, 3)).filter(c => c.path).map(c => `${c.sha}:${c.path}`);
    if (!specs.length) return "";
    const blobs = await git.blobs(specs);
    return specs.map(s => blobs.get(s)?.text).find(v => typeof v === "string") || "";
  }

  ids() {
    if (this.byId) return this.byId;
    const map = new Map();
    for (const [p, ids] of this.byPath) for (const id of ids) (map.get(id) || map.set(id, []).get(id)).push(p);
    return (this.byId = map);
  }

  bound(id) {
    if (typeof id !== "string" || !DECISION_ID.test(id)) return null;
    const lifecycle = documentLifecycle(this.app), paths = lifecycle && this.ids().get(id.toLowerCase());
    if (!paths?.length) return null;
    try { if (this.app.vault.getAbstractFileByPath(`${place("decisions")}/${id}.md`)) return null; } catch { return null; }
    let newest = null;
    for (const p of paths) {
      if (this.app.vault.getAbstractFileByPath(p)) return null;
      const gone = deletedDocument(this.app, p, lifecycle);
      if (!gone) return null;
      if (!newest || gone.at > newest.at) newest = gone;
    }
    return newest;
  }

  dispose() {
    if (this.disposed) return;
    if (this.saveTimer !== null) { clearTimeout(this.saveTimer); this.saveTimer = null; this.flush(); }
    this.disposed = true;
  }
}

module.exports = { DecisionHomes, HOMES_GIT_BATCH };
