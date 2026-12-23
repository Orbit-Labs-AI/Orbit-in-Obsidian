"use strict";

const { TFile } = require("obsidian");
const { safePath, ARCHIVE_FOLDER_SEGMENT, EXCLUDED_FOLDER_SEGMENT } = require("../../orbit-core/storage/vault-paths");
const { documentLifecycle, deletedDocument, awaitedPage, standingPage } = require("../../orbit-core/collab/notification-links");
const { place } = require("../../orbit-core/collab/store-layout");
const { isUuid } = require("../../orbit-core/runtime/ids");
const { provider } = require("./providers");

const STORAGE_KEY = "orbit-decisions-homes";
const HOMES_GIT_BATCH = 40;
const BLOCK_SECTIONS = new Set(["code", "list", "callout", "blockquote"]);
const isPrivate = p => p.split("/").some(part => EXCLUDED_FOLDER_SEGMENT.test(part) && !ARCHIVE_FOLDER_SEGMENT.test(part));
const mayCount = p => safePath(p, "md", { excluded: isPrivate });
const isObj = v => !!v && typeof v === "object" && !Array.isArray(v);
const msg = e => e?.message || "Error";
const stampOf = f => (Number.isFinite(f?.stat?.mtime) && Number.isFinite(f?.stat?.size) ? `${f.stat.mtime}:${f.stat.size}` : "");
const mayHold = c => Array.isArray(c?.sections) && c.sections.some(s => BLOCK_SECTIONS.has(s?.type));
const blockIds = s => (String(s ?? "").includes("orbit-decision") ? [...new Set(require("../../orbit-core/collab/decisions-tally").decisionBlocks(String(s)).map(b => b.id))] : []);

class DecisionHomes {
  constructor(plugin, onChange = () => {}) {
    Object.assign(this, {
      plugin, onChange, app: plugin.app, byPath: new Map(), stamps: new Map(), checked: new Map(),
      byId: null, moved: new Set(), disposed: false, scanned: false, scanning: null, backfill: null,
      backfillAgain: false, gitMissing: false, saveTimer: null,
    });
    this.load();
  }

  load() {
    let saved = null;
    try { saved = this.app.loadLocalStorage?.(STORAGE_KEY) ?? null; } catch {}
    if (!isObj(saved) || saved.schema !== 1) return;
    for (const [p, ids] of Object.entries(isObj(saved.paths) ? saved.paths : {})) {
      if (!mayCount(p) || !Array.isArray(ids)) continue;
      const kept = ids.filter(id => isUuid(id)).map(id => id.toLowerCase());
      if (kept.length) this.byPath.set(p, new Set(kept));
    }
    for (const p of Array.isArray(saved.checked) ? saved.checked : []) {
      if (mayCount(p)) this.checked.set(p, { deletion: saved.deletions?.[p] || "" });
    }
    if (!saved.visibleOnly) return;
    for (const [p, s] of Object.entries(isObj(saved.stamps) ? saved.stamps : {})) if (mayCount(p) && typeof s === "string" && s) this.stamps.set(p, s);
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
    const prev = this.byPath.get(path) || new Set(), next = new Set(ids), arrived = Boolean(stamp) && !this.stamps.has(path);
    const all = [...new Set([...prev, ...next])], differs = id => prev.has(id) !== next.has(id), changed = all.some(differs);
    for (const id of all) if (arrived || differs(id)) this.moved.add(id);
    if (changed) { if (next.size) this.byPath.set(path, next); else this.byPath.delete(path); this.byId = null; }
    let restamped = false;
    if (stamp !== undefined) {
      if (!stamp) restamped = this.stamps.delete(path);
      else if (this.stamps.get(path) !== stamp) { this.stamps.set(path, stamp); restamped = true; }
    }
    if (changed || restamped) this.save();
    return changed;
  }

  tell() {
    const ids = [...this.moved];
    this.moved.clear();
    if (ids.length && !this.disposed) this.onChange(ids);
  }

  indexable(f) { return f instanceof TFile && f.extension === "md" && mayCount(f.path); }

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
    if (!c) return false;
    const changed = mayHold(c) ? await this.readNote(file, stampOf(file)) : this.set(file.path, [], "");
    this.tell();
    return changed;
  }

  isRead(path) {
    const f = this.app.vault.getAbstractFileByPath(path), c = f && this.app.metadataCache.getFileCache(f);
    return Boolean(c) && (!mayHold(c) || this.stamps.get(path) === stampOf(f));
  }

  scan({ signal = null } = {}) {
    return (this.scanning ||= this.runScan(signal).then(c => {
      if (this.disposed || signal?.aborted) { this.scanning = null; return c; }
      const open = [...this.ids().keys()].filter(id => this.bound(id) === undefined);
      this.scanned = true;
      for (const id of open) if (this.bound(id)) this.moved.add(id);
      this.tell();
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
    for (const id of this.byPath.get(p) || []) this.moved.add(id);
    this.tell();
    return this.byPath.has(p);
  }

  rename(file, prev) {
    if (!mayCount(file?.path)) { this.remove(prev); return; }
    if (mayCount(prev)) {
      const ids = this.byPath.get(prev) || [], stamp = this.stamps.get(prev) || "";
      this.set(prev, [], "");
      this.set(file.path, ids, stamp);
    }
    this.tell();
    queueMicrotask(() => { if (!this.isRead(file.path)) void this.index(file); });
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
      this.tell();
      return learned;
    };
    return (this.backfill = run().finally(() => { this.backfill = null; }));
  }

  async lastText(git, { commit, path }) {
    const spec = `${commit}^:${path}`;
    return commit ? (await git.blobs([spec])).get(spec)?.text ?? null : null;
  }

  leaveOldPlaces(lc) {
    let left = false;
    for (const p of [...this.byPath.keys()]) {
      const at = standingPage(this.app, p, lc);
      if (at && at !== p && this.isRead(at)) left = this.set(p, []) || left;
    }
    return left;
  }

  endOf(p, lc) {
    const gone = deletedDocument(this.app, p, lc);
    return gone && { deletion: gone.commit || String(gone.at), commit: gone.commit, path: lc.status(gone.path)?.path || gone.path };
  }

  async backfillOnce() {
    const lc = this.disposed ? null : documentLifecycle(this.app);
    if (typeof lc?.deletedPaths !== "function") return false;
    let learned = this.leaveOldPlaces(lc), deleted = [];
    try { deleted = lc.deletedPaths() || []; } catch {}
    const pages = deleted.filter(mayCount);
    const unread = known => pages.filter(p => this.byPath.has(p) === known).map(p => [p, this.endOf(p, lc)])
      .filter(([p, end]) => end && this.checked.get(p)?.deletion !== end.deletion);
    learned = await this.readDeleted(unread(true), lc) || learned;
    const homeless = this.homelessDecisions();
    if (!homeless || homeless.length) learned = await this.readDeleted(unread(false).slice(0, HOMES_GIT_BATCH), lc) || learned;
    return learned;
  }

  async readDeleted(wanted, lc) {
    const root = this.app.vault.adapter?.getBasePath?.();
    if (!wanted.length || !root || this.gitMissing || this.disposed) return false;
    let git = null, learned = false, failures = 0;
    try {
      const { GitHistory, gitBinary } = require("../../orbit-core/node/git-history");
      git = new GitHistory({ root, gitPath: await gitBinary(this.app) });
      if (!await git.available()) { this.gitMissing = true; return false; }
      for (const [p, end] of wanted) {
        if (this.disposed) break;
        const { deletion } = end;
        let text;
        try { text = await this.lastText(git, end); }
        catch { failures++; this.checked.set(p, { deletion, failed: true }); continue; }
        if (this.disposed || this.endOf(p, lc)?.deletion !== deletion) continue;
        this.checked.set(p, { deletion });
        if (text !== null) learned = this.set(p, blockIds(text)) || learned;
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
    let newest = null, open = false;
    for (const p of paths) {
      if (standingPage(this.app, p, lc)) return null;
      const gone = deletedDocument(this.app, p, lc);
      open ||= !gone && (!this.scanned || awaitedPage(this.app, p, lc));
      if (gone && (!newest || gone.at > newest.at)) newest = gone;
    }
    return open ? undefined : newest;
  }

  dispose() {
    if (this.disposed) return;
    if (this.saveTimer !== null) { clearTimeout(this.saveTimer); this.saveTimer = null; this.flush(); }
    this.disposed = true;
  }
}

module.exports = { DecisionHomes, HOMES_GIT_BATCH };
