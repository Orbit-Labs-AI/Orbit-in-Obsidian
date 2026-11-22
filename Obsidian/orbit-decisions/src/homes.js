"use strict";

const { TFile } = require("obsidian");
const { safePath } = require("../../orbit-core/storage/vault-paths");
const { documentLifecycle, deletedDocument } = require("../../orbit-core/collab/notification-links");
const { place } = require("../../orbit-core/collab/store-layout");
const { decisionBlocks, DECISION_ID } = require("./fences");
const { provider } = require("./providers");

const HOMES_STORAGE_KEY = "orbit-decisions-homes";
const HOMES_SCHEMA = 1;
const HOMES_MAX_PATHS = 5000;
const HOMES_MAX_STAMPS = 5000;
const HOMES_MAX_CHECKED = 2000;
const HOMES_GIT_BATCH = 40;
const HOMES_GIT_LOG_DEPTH = 3;
const HOMES_READ_BATCH = 24;
const HOMES_SAVE_DELAY_MS = 1000;
const BLOCK_HOLDING_SECTIONS = Object.freeze(["code", "list", "callout", "blockquote"]);
const DECISION_FENCE_WORD = "orbit-decision";

const blockIds = text => {
  const value = String(text ?? "");
  return value.includes(DECISION_FENCE_WORD) ? [...new Set(decisionBlocks(value).map(block => block.id))] : [];
};

const stampOf = file => {
  const stat = file?.stat;
  return stat && Number.isFinite(stat.mtime) && Number.isFinite(stat.size) ? `${stat.mtime}:${stat.size}` : "";
};

function mayHoldBlocks(cache) {
  const sections = cache?.sections;
  return !Array.isArray(sections) || sections.some(section => BLOCK_HOLDING_SECTIONS.includes(section?.type));
}

const sameIds = (before, next) => before.size === next.size && [...next].every(id => before.has(id));
const messageOf = error => error?.message || "Error";

function listedDecisionIds(api) {
  const ids = new Set();
  for (const record of api.list("decision") || []) if (typeof record?.id === "string") ids.add(record.id.toLowerCase());
  let cold = [];
  try { cold = api.coldTopics?.({ kind: "decision" })?.topics || []; } catch { cold = []; }
  for (const topic of cold) if (typeof topic?.id === "string") ids.add(topic.id.toLowerCase());
  return ids;
}

class DecisionHomes {
  constructor(plugin) {
    this.plugin = plugin;
    this.app = plugin.app;
    this.byPath = new Map();
    this.stamps = new Map();
    this.checked = new Set();
    this.byId = null;
    this.disposed = false;
    this.scanned = false;
    this.scanning = null;
    this.backfill = null;
    this.backfillAgain = false;
    this.gitMissing = false;
    this.saveTimer = null;
    this.load();
  }

  load() {
    let saved = null;
    try { saved = typeof this.app.loadLocalStorage === "function" ? this.app.loadLocalStorage(HOMES_STORAGE_KEY) : null; } catch { saved = null; }
    if (!saved || typeof saved !== "object" || saved.schema !== HOMES_SCHEMA) return;
    for (const [path, ids] of Object.entries(saved.paths || {})) {
      if (!safePath(path) || !Array.isArray(ids)) continue;
      const kept = ids.filter(id => typeof id === "string" && DECISION_ID.test(id)).map(id => id.toLowerCase());
      if (kept.length) this.byPath.set(path, new Set(kept));
    }
    for (const path of Array.isArray(saved.checked) ? saved.checked : []) if (typeof path === "string") this.checked.add(path);
    const stamps = saved.stamps && typeof saved.stamps === "object" && !Array.isArray(saved.stamps) ? saved.stamps : {};
    for (const [path, stamp] of Object.entries(stamps)) if (safePath(path) && typeof stamp === "string" && stamp) this.stamps.set(path, stamp);
  }

  record() {
    return {
      schema: HOMES_SCHEMA,
      paths: Object.fromEntries([...this.byPath].filter(([, ids]) => ids.size).slice(-HOMES_MAX_PATHS).map(([path, ids]) => [path, [...ids]])),
      checked: [...this.checked].slice(-HOMES_MAX_CHECKED),
      stamps: Object.fromEntries([...this.stamps].slice(-HOMES_MAX_STAMPS)),
    };
  }

  save() {
    if (this.disposed || this.saveTimer !== null) return;
    this.saveTimer = setTimeout(() => { this.saveTimer = null; this.flush(); }, HOMES_SAVE_DELAY_MS);
  }

  flush() {
    if (typeof this.app.saveLocalStorage !== "function") return;
    try { this.app.saveLocalStorage(HOMES_STORAGE_KEY, this.record()); }
    catch (error) { this.plugin.logger?.warn?.("decisions.homes-save-failed", { paths: this.byPath.size, error: messageOf(error) }); }
  }

  restamp(path, stamp) {
    if (!stamp) return this.stamps.delete(path);
    if (this.stamps.get(path) === stamp) return false;
    this.stamps.set(path, stamp);
    return true;
  }

  set(path, ids, stamp) {
    const before = this.byPath.get(path), next = new Set(ids);
    const changed = before ? !sameIds(before, next) : next.size > 0;
    if (changed) {
      if (next.size) this.byPath.set(path, next); else this.byPath.delete(path);
      this.byId = null;
    }
    const restamped = stamp === undefined ? false : this.restamp(path, stamp);
    if (changed || restamped) this.save();
    return changed;
  }

  indexable(file) {
    return file instanceof TFile && file.extension === "md" && safePath(file.path);
  }

  async readNote(file, stamp) {
    let text = "";
    try { text = await this.app.vault.cachedRead(file); }
    catch (error) {
      this.plugin.logger?.warn?.("decisions.homes-read-failed", { error: messageOf(error) });
      return false;
    }
    if (this.disposed) return false;
    return this.set(file.path, blockIds(text), stamp);
  }

  async index(file) {
    if (this.disposed || !this.indexable(file)) return false;
    const stamp = stampOf(file);
    if (!mayHoldBlocks(this.app.metadataCache.getFileCache(file))) return this.set(file.path, [], "");
    return this.readNote(file, stamp);
  }

  scan({ signal = null } = {}) {
    if (!this.scanning) {
      this.scanning = this.runScan(signal).then(changed => {
        if (!this.disposed && !signal?.aborted) this.scanned = true;
        else this.scanning = null;
        return changed;
      }, error => {
        this.scanning = null;
        this.plugin.logger?.warn?.("decisions.homes-scan-failed", { error: messageOf(error) });
        return false;
      });
    }
    return this.scanning;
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
      if (!mayHoldBlocks(this.app.metadataCache.getFileCache(file))) { changed = this.set(file.path, [], "") || changed; continue; }
      pending.push([file, stamp]);
    }
    for (let at = 0; at < pending.length; at += HOMES_READ_BATCH) {
      if (this.disposed || signal?.aborted) return changed;
      const results = await Promise.all(pending.slice(at, at + HOMES_READ_BATCH).map(([file, stamp]) => this.readNote(file, stamp)));
      changed = results.some(Boolean) || changed;
    }
    let forgotten = false;
    for (const path of [...this.stamps.keys()]) if (!seen.has(path)) forgotten = this.stamps.delete(path) || forgotten;
    if (forgotten) this.save();
    this.plugin.logger?.info?.("decisions.homes-scanned", { notes: seen.size, read: pending.length, placements: this.byPath.size });
    return changed;
  }

  rename(file, previous) {
    const ids = this.byPath.get(previous), stamp = this.stamps.get(previous);
    if (!ids && stamp === undefined) return;
    this.byPath.delete(previous);
    this.stamps.delete(previous);
    if (ids) this.byPath.set(file.path, ids);
    if (stamp !== undefined) this.stamps.set(file.path, stamp);
    this.byId = null;
    this.save();
  }

  homelessDecisions() {
    const api = provider(this.app);
    if (!api) return null;
    let listed;
    try { listed = listedDecisionIds(api); } catch { return null; }
    const known = this.ids();
    let folder = "";
    try { folder = place("decisions"); } catch { folder = ""; }
    return [...listed].filter(id => !known.has(id) && !(folder && this.app.vault.getAbstractFileByPath(`${folder}/${id}.md`)));
  }

  fromGit() {
    if (this.backfill) {
      this.backfillAgain = true;
      return this.backfill;
    }
    const run = async () => {
      let learned = false;
      do {
        this.backfillAgain = false;
        learned = (await this.backfillOnce()) || learned;
      } while (this.backfillAgain && !this.disposed);
      return learned;
    };
    this.backfill = run().finally(() => { this.backfill = null; });
    return this.backfill;
  }

  async backfillOnce() {
    if (this.disposed || this.gitMissing) return false;
    const lifecycle = documentLifecycle(this.app);
    if (!lifecycle || typeof lifecycle.deletedPaths !== "function") return false;
    const homeless = this.homelessDecisions();
    if (Array.isArray(homeless) && !homeless.length) return false;
    let deleted = [];
    try { deleted = lifecycle.deletedPaths() || []; } catch { deleted = []; }
    const wanted = deleted.filter(path => typeof path === "string" && /\.md$/i.test(path) && safePath(path) && !this.byPath.has(path) && !this.checked.has(path)).slice(0, HOMES_GIT_BATCH);
    const root = this.app.vault.adapter?.getBasePath?.();
    if (!wanted.length || !root) return false;
    let git = null, learned = false, failures = 0;
    try {
      const { GitHistory, gitBinary } = require("../../orbit-core/node/git-history");
      git = new GitHistory({ root, gitPath: await gitBinary(this.app) });
      if (!await git.available()) {
        this.gitMissing = true;
        return false;
      }
      for (const path of wanted) {
        if (this.disposed) break;
        const text = await this.lastText(git, path).catch(() => { failures += 1; return ""; });
        this.checked.add(path);
        const ids = blockIds(text);
        if (ids.length && !this.byPath.has(path)) learned = this.set(path, ids) || learned;
      }
      this.save();
    } catch (error) {
      this.plugin.logger?.warn?.("decisions.homes-git-failed", { paths: wanted.length, error: messageOf(error) });
    } finally {
      try { git?.dispose(); } catch { git = null; }
    }
    if (failures) this.plugin.logger?.warn?.("decisions.homes-git-reads-failed", { paths: wanted.length, failures });
    return learned;
  }

  async lastText(git, path) {
    const commits = await git.fileLog(path, HOMES_GIT_LOG_DEPTH);
    const specs = commits.filter(commit => commit.path).map(commit => `${commit.sha}:${commit.path}`);
    if (!specs.length) return "";
    const blobs = await git.blobs(specs);
    return specs.map(spec => blobs.get(spec)?.text).find(value => typeof value === "string") || "";
  }

  ids() {
    if (this.byId) return this.byId;
    const map = new Map();
    for (const [path, ids] of this.byPath) for (const id of ids) { if (!map.has(id)) map.set(id, []); map.get(id).push(path); }
    return (this.byId = map);
  }

  bound(id) {
    if (typeof id !== "string" || !DECISION_ID.test(id)) return null;
    const lifecycle = documentLifecycle(this.app);
    if (!lifecycle) return null;
    const paths = this.ids().get(id.toLowerCase());
    if (!paths?.length) return null;
    try { if (this.app.vault.getAbstractFileByPath(`${place("decisions")}/${id}.md`)) return null; } catch { return null; }
    let newest = null;
    for (const path of paths) {
      if (this.app.vault.getAbstractFileByPath(path)) return null;
      const gone = deletedDocument(this.app, path, lifecycle);
      if (!gone) return null;
      if (!newest || gone.at > newest.at) newest = gone;
    }
    return newest;
  }

  dispose() {
    if (this.disposed) return;
    if (this.saveTimer !== null) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
      this.flush();
    }
    this.disposed = true;
  }
}

module.exports = {
  DecisionHomes,
  mayHoldBlocks,
  stampOf,
  HOMES_STORAGE_KEY,
  HOMES_SCHEMA,
  HOMES_GIT_BATCH,
  HOMES_READ_BATCH,
  HOMES_SAVE_DELAY_MS,
  BLOCK_HOLDING_SECTIONS,
};
