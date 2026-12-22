"use strict";

const { TFile } = require("obsidian");
const { safePath } = require("../../orbit-core/storage/vault-paths");
const { documentLifecycle, deletedDocument, pageStands } = require("../../orbit-core/collab/notification-links");
const { place } = require("../../orbit-core/collab/store-layout");
const { isUuid } = require("../../orbit-core/runtime/ids");
const { provider } = require("./providers");

const STORAGE_KEY = "orbit-decisions-homes";
const HOMES_GIT_BATCH = 40;
const BLOCK_SECTIONS = new Set(["code", "list", "callout", "blockquote"]);
const isObj = v => !!v && typeof v === "object" && !Array.isArray(v);
const msg = e => e?.message || "Error";
const stampOf = f => (Number.isFinite(f?.stat?.mtime) && Number.isFinite(f?.stat?.size) ? `${f.stat.mtime}:${f.stat.size}` : "");
const mayHold = c => Array.isArray(c?.sections) && c.sections.some(s => BLOCK_SECTIONS.has(s?.type));
const blockIds = s => (String(s ?? "").includes("orbit-decision") ? [...new Set(require("../../orbit-core/collab/decisions-tally").decisionBlocks(String(s)).map(b => b.id))] : []);

class DecisionHomes {
  constructor(plugin) {
    Object.assign(this, {
      plugin, app: plugin.app, byPath: new Map(), stamps: new Map(), checked: new Map(),
      byId: null, disposed: false, scanned: false, scanning: null, backfill: null,
      backfillAgain: false, gitMissing: false, saveTimer: null,
    });
    this.load();
  }

  load() {
    let saved = null;
    try { saved = this.app.loadLocalStorage?.(STORAGE_KEY) ?? null; } catch {}
    if (!isObj(saved) || saved.schema !== 1) return;
    for (const [p, ids] of Object.entries(isObj(saved.paths) ? saved.paths : {})) {
      if (!safePath(p) || !Array.isArray(ids)) continue;
      const kept = ids.filter(id => isUuid(id)).map(id => id.toLowerCase());
      if (kept.length) this.byPath.set(p, new Set(kept));
    }
    for (const p of Array.isArray(saved.checked) ? saved.checked : []) {
      if (typeof p === "string" && safePath(p)) this.checked.set(p, { deletion: saved.deletions?.[p] || "" });
    }
    if (!saved.visibleOnly) return;
    for (const [p, s] of Object.entries(isObj(saved.stamps) ? saved.stamps : {})) if (safePath(p) && typeof s === "string" && s) this.stamps.set(p, s);
  }

  save() { if (!this.disposed && this.saveTimer === null) this.saveTimer = setTimeout(() => { this.saveTimer = null; this.flush(); }, 1000); }

  warn(ev, data) { this.plugin.logger?.warn?.(ev, data); }

  flush() {
    if (typeof this.app.saveLocalStorage !== "function") return;
    try {
      const checks = [...this.checked].filter(([, c]) => !c.failed).slice(-2000);
      this.app.saveLocalStorage(STORAGE_KEY, {
        schema: 1, visibleOnly: true,
        paths: Object.fromEntries([...this.byPath].filter(([, ids]) => ids.size).slice(-5000).map(([p, ids]) => [p, [...ids]])),
        checked: checks.map(([p]) => p),
        deletions: Object.fromEntries(checks.map(([p, c]) => [p, c.deletion])),
        stamps: Object.fromEntries([...this.stamps].slice(-5000)),
      });
    } catch (e) { this.warn("decisions.homes-save-failed", { paths: this.byPath.size, error: msg(e) }); }
  }

  set(path, ids, stamp) {
    const prev = this.byPath.get(path), next = new Set(ids);
    const changed = prev ? prev.size !== next.size || [...next].some(id => !prev.has(id)) : next.size > 0;
    if (changed) { if (next.size) this.byPath.set(path, next); else this.byPath.delete(path); this.byId = null; }
    let restamped = false;
    if (stamp !== undefined) {
      if (!stamp) restamped = this.stamps.delete(path);
      else if (this.stamps.get(path) !== stamp) { this.stamps.set(path, stamp); restamped = true; }
    }
    if (changed || restamped) this.save();
    return changed;
  }

  indexable(f) { return f instanceof TFile && f.extension === "md" && safePath(f.path); }

  async readNote(file, stamp) {
    try {
      const path = file.path, text = await this.app.vault.cachedRead(file);
      return !this.disposed && this.app.vault.getAbstractFileByPath(path) === file && stampOf(file) === stamp && this.set(path, blockIds(text), stamp);
    }
    catch (e) { this.warn("decisions.homes-read-failed", { error: msg(e) }); return false; }
  }

  async index(file) {
    if (this.disposed || !this.indexable(file)) return false;
    const c = this.app.metadataCache.getFileCache(file);
    return !c ? false : mayHold(c) ? this.readNote(file, stampOf(file)) : this.set(file.path, [], "");
  }

  scan({ signal = null } = {}) {
    return (this.scanning ||= this.runScan(signal).then(c => {
      if (!this.disposed && !signal?.aborted) this.scanned = true; else this.scanning = null;
      return c;
    }, e => { this.scanning = null; this.warn("decisions.homes-scan-failed", { error: msg(e) }); return false; }));
  }

  async runScan(signal) {
    const seen = new Set(), pending = [];
    let changed = false;
    for (const f of this.app.vault.getMarkdownFiles()) {
      if (this.disposed || signal?.aborted) return changed;
      if (!this.indexable(f)) continue;
      seen.add(f.path);
      const s = stampOf(f);
      if (s && this.stamps.get(f.path) === s) continue;
      const c = this.app.metadataCache.getFileCache(f);
      if (!c) continue;
      if (!mayHold(c)) changed = this.set(f.path, [], "") || changed; else pending.push([f, s]);
    }
    for (let i = 0; i < pending.length; i += 24) {
      if (this.disposed || signal?.aborted) return changed;
      changed = (await Promise.all(pending.slice(i, i + 24).map(([f, s]) => this.readNote(f, s)))).some(Boolean) || changed;
    }
    let gone = false;
    for (const p of [...this.stamps.keys()]) if (!seen.has(p)) gone = this.stamps.delete(p) || gone;
    if (gone) this.save();
    this.plugin.logger?.info?.("decisions.homes-scanned", { notes: seen.size, read: pending.length, placements: this.byPath.size });
    return changed;
  }

  remove(file) {
    const p = typeof file === "string" ? file : file?.path;
    if (!p) return false;
    const stamped = this.stamps.delete(p);
    if (this.checked.delete(p) || stamped) this.save();
    return this.byPath.has(p);
  }

  rename(file, prev) {
    const ids = this.byPath.get(prev), s = this.stamps.get(prev);
    if (!ids && s === undefined) return;
    this.byPath.delete(prev);
    this.stamps.delete(prev);
    if (file?.path && safePath(file.path)) {
      if (ids) this.byPath.set(file.path, ids);
      if (s !== undefined) this.stamps.set(file.path, s);
    }
    this.byId = null;
    this.save();
  }

  homelessDecisions() {
    const api = provider(this.app);
    if (!api) return null;
    const ids = new Set();
    try {
      for (const r of [...(api.list("decision") || []), ...(api.coldTopics?.({ kind: "decision" })?.topics || [])]) {
        if (typeof r?.id === "string") ids.add(r.id.toLowerCase());
      }
    } catch { return null; }
    const known = this.ids();
    let dir = "";
    try { dir = place("decisions"); } catch {}
    return [...ids].filter(id => !known.has(id) && !(dir && this.app.vault.getAbstractFileByPath(`${dir}/${id}.md`)));
  }

  fromGit() {
    if (this.backfill) { this.backfillAgain = true; return this.backfill; }
    const run = async () => {
      let learned = false;
      do { this.backfillAgain = false; learned = (await this.backfillOnce()) || learned; }
      while (this.backfillAgain && !this.disposed);
      return learned;
    };
    return (this.backfill = run().finally(() => { this.backfill = null; }));
  }

  async lastText(git, p) {
    const specs = (await git.fileLog(p, 3)).filter(c => c.path).map(c => `${c.sha}:${c.path}`);
    if (!specs.length) return "";
    const blobs = await git.blobs(specs);
    return specs.map(s => blobs.get(s)?.text).find(v => typeof v === "string") || "";
  }

  async backfillOnce() {
    const lc = !this.disposed && !this.gitMissing ? documentLifecycle(this.app) : null;
    if (typeof lc?.deletedPaths !== "function") return false;
    const homeless = this.homelessDecisions();
    if (Array.isArray(homeless) && !homeless.length) return false;
    let deleted = [];
    try { deleted = lc.deletedPaths() || []; } catch {}
    const deletionOf = p => {
      const gone = deletedDocument(this.app, p, lc);
      return gone && (gone.commit || String(gone.at));
    };
    const wanted = [];
    for (const p of deleted) {
      if (typeof p !== "string" || !/\.md$/i.test(p) || !safePath(p) || this.byPath.has(p)) continue;
      const deletion = deletionOf(p);
      if (deletion && this.checked.get(p)?.deletion !== deletion) wanted.push([p, deletion]);
      if (wanted.length === HOMES_GIT_BATCH) break;
    }
    const root = this.app.vault.adapter?.getBasePath?.();
    if (!wanted.length || !root) return false;
    let git = null, learned = false, failures = 0;
    try {
      const { GitHistory, gitBinary } = require("../../orbit-core/node/git-history");
      git = new GitHistory({ root, gitPath: await gitBinary(this.app) });
      if (!await git.available()) { this.gitMissing = true; return false; }
      for (const [p, deletion] of wanted) {
        if (this.disposed) break;
        let text;
        try { text = await this.lastText(git, p); }
        catch { failures++; this.checked.set(p, { deletion, failed: true }); continue; }
        if (this.disposed || deletionOf(p) !== deletion) continue;
        this.checked.set(p, { deletion });
        const ids = blockIds(text);
        if (ids.length && !this.byPath.has(p)) learned = this.set(p, ids) || learned;
      }
      this.save();
    } catch (e) { this.warn("decisions.homes-git-failed", { paths: wanted.length, error: msg(e) }); }
    finally { try { git?.dispose(); } catch {} }
    if (failures) this.warn("decisions.homes-git-reads-failed", { paths: wanted.length, failures });
    return learned;
  }

  ids() {
    if (this.byId) return this.byId;
    const map = new Map();
    for (const [p, ids] of this.byPath) for (const id of ids) (map.get(id) || map.set(id, []).get(id)).push(p);
    return (this.byId = map);
  }

  bound(id) {
    if (!isUuid(id)) return null;
    const lc = documentLifecycle(this.app), paths = lc && this.ids().get(id.toLowerCase());
    if (!paths?.length) return null;
    try { if (this.app.vault.getAbstractFileByPath(`${place("decisions")}/${id}.md`)) return null; } catch { return null; }
    let newest = null;
    for (const p of paths) {
      if (pageStands(this.app, p, lc)) return null;
      const gone = deletedDocument(this.app, p, lc);
      if (!gone && !this.scanned) return null;
      if (gone && (!newest || gone.at > newest.at)) newest = gone;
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
