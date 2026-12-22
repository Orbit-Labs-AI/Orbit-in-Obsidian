"use strict";
const { createHash } = require("node:crypto");
const { newId } = require("../orbit-core/runtime/ids");
const { validLogin } = require("../orbit-core/runtime/login");
const { gitIgnores } = require("../orbit-core/node/git-ignores");
const { assertPhysicalPath } = require("./markdown");
const { place, recordAt, currentLayout, monthFolder, within } = require("./store-layout");
const { t } = require("../orbit-core/runtime/i18n");
const { ChangeRuns } = require("./history-runs");

const HISTORY_ROOT_OF = () => place("history"), PACK_ROOT_OF = () => place("historyPacks");
const baseName = file => file.slice(file.lastIndexOf("/") + 1);
let _vp = null;
const mtimeOf = info => (_vp ||= require("../orbit-core/storage/vault-paths")).statMtimeMs(info);
let _docAst = null;
const cmpTime = (a, b) => (_docAst ||= require("../orbit-core/markdown/doc-ast")).compareIsoTime(a, b);

const missing = e => e?.code === "ENOENT" || /^ENOENT\b/.test(e?.message);
async function listingAt(adapter, root) {
  try { return await adapter.list(root); }
  catch (e) { if (missing(e)) return null; throw e; }
}

async function historyFiles(adapter) {
  const listing = await listingAt(adapter, HISTORY_ROOT_OF());
  if (!listing) return null;
  const files = [...listing.files];
  if (currentLayout() === 2) {
    const months = listing.folders.filter(f => monthFolder(baseName(f)));
    const lists = await Promise.all(months.map(f => adapter.list(f)));
    for (const l of lists) files.push(...l.files);
  }
  return files;
}

const DAY_MS = 864e5, MIB = 1048576;
const PACK_LIMITS = Object.freeze({ minAge: 30 * DAY_MS, minFiles: 200, maxRecords: 5000, maxBytes: 8 * MIB });
const BODY_CACHE_BYTES = 16 * MIB, CACHE_SAVE_MS = 5000, LISTING_REUSE_MS = 600000;
const LOOSE = /^[0-9a-f-]{36}\.json$/, TEMPORARY = /^[0-9a-f-]{36}\.json\.tmp$/, RECORD_ID = /^[0-9a-f-]{36}$/;
const PACK_INDEX = /^([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\.index\.json$/;
const ITEM_FIELDS = ["id", "kind", "nativeKind", "assignees", "parentId"];
const VALUE_FIELDS = ["title", "description", "status", "assignee", "priority", "labels", "project", "cycle", "due", "note", "decisionId", "blockedBy", "archived", "owner", "permission", "editors"];
const SOURCE_FIELDS = ["path", "text", "checkbox", "checkStatus", "blockId", "managed", "documentTask", "structure"];
const MEMBER_META = /^<!-- orbit-task:\{[^\r\n]*\} -->(?:\r?\n)?/gm, MEMBER_LINE = /^[^\r\n]*<!-- orbit-meta -->\r?(?:\n|$)/gm;
const MEMBER_COMMENTS = /^<!-- orbit-comments:begin [0-9a-f-]{36} [0-9a-f]{64} -->\r?\n[\s\S]*?^<!-- orbit-comments:end [0-9a-f-]{36} -->(?:\r?\n)?/gm;
const TEXT_LIMIT = 240, TEXT_DIGEST = /^sha256:[0-9a-f]{64}$/;
const OBSERVATION_ACTIONS = new Set(["source-observation", "initial-index"]);
const REMOVAL_ACTIONS = Object.freeze({ "moved-to-archive": "archived", "source-deleted": "deleted" });

const recordedText = text => (typeof text === "string" && text.length > TEXT_LIMIT && !TEXT_DIGEST.test(text) ? `sha256:${createHash("sha256").update(text).digest("hex")}` : text);
const plain = v => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const clone = v => JSON.parse(JSON.stringify(v));
const ensure = (ok, msg) => { if (!ok) throw new Error(msg); };
const pick = (obj, keys) => { const r = {}; for (const k of keys) if (obj[k] !== undefined) r[k] = obj[k]; return r; };
const stable = v => {
  if (Array.isArray(v)) return `[${v.map(stable).join(",")}]`;
  if (!plain(v)) return JSON.stringify(v) ?? "null";
  return `{${Object.keys(v).filter(k => v[k] !== undefined).sort().map(k => `${JSON.stringify(k)}:${stable(v[k])}`).join(",")}}`;
};
const isoTime = v => { try { return typeof v === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(v) && new Date(v).toISOString() === v; } catch { return false; } };
const sameKeys = (v, keys) => plain(v) && Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k));
const inOrder = list => list.every((it, i) => !i || cmpTime(list[i - 1].at, it.at) < 0 || (list[i - 1].at === it.at && cmp(list[i - 1].id, it.id) < 0));
const tmpOf = p => `${p}.${process.pid}.${Math.random().toString(36).slice(2, 10)}.tmp`;

function observedItem(item) {
  if (!plain(item)) return null;
  const r = pick(item, ITEM_FIELDS);
  if (plain(item.values)) r.values = pick(item.values, VALUE_FIELDS);
  if (plain(item.source)) r.source = pick(item.source, SOURCE_FIELDS);
  if (item.source?.personal === true && typeof r.source.text === "string") r.source.text = r.source.text.replace(MEMBER_META, "").replace(MEMBER_LINE, "").replace(MEMBER_COMMENTS, "");
  if (typeof r.source?.text === "string") r.source.text = recordedText(r.source.text);
  return r;
}

function changedPair(before, after) {
  const left = { id: before?.id ?? after?.id }, right = { id: after?.id ?? before?.id };
  for (const k of ITEM_FIELDS) {
    if (k === "id" || stable(before?.[k]) === stable(after?.[k])) continue;
    if (before?.[k] !== undefined) left[k] = before[k];
    if (after?.[k] !== undefined) right[k] = after[k];
  }
  for (const [part, keys] of [["values", VALUE_FIELDS], ["source", SOURCE_FIELDS]]) {
    const a = plain(before?.[part]) ? before[part] : {}, b = plain(after?.[part]) ? after[part] : {}, l = {}, r = {};
    let any = false;
    for (const k of keys) {
      if (stable(a[k]) === stable(b[k])) continue;
      any = true;
      if (a[k] !== undefined) l[k] = a[k];
      if (b[k] !== undefined) r[k] = b[k];
    }
    if (any) { left[part] = l; right[part] = r; }
  }
  return [left, right];
}

function changeIn(record, id) {
  const [before, after] = [record.before, record.after].map(list => observedItem(Array.isArray(list) ? list.find(i => i?.id === id) : null));
  return stable(before && after ? changedPair(before, after) : [before, after]);
}

function involved(before, after, observer) {
  const sides = [before, after].filter(plain).map(i => ({
    assignees: Array.isArray(i.assignees) ? i.assignees : [],
    owner: typeof i.values?.owner === "string" ? i.values.owner : "",
    authors: Array.isArray(i.values?.authors) ? i.values.authors : [],
  }));
  if (sides.some(s => s.assignees.includes(observer) || s.owner === observer)) return true;
  if (sides.some(s => s.assignees.length || s.owner)) return false;
  if (sides.some(s => s.authors.includes(observer))) return true;
  return !sides.some(s => s.authors.length);
}

function entryOf(record) {
  const items = new Set();
  for (const list of [record.before, record.after]) if (Array.isArray(list)) for (const i of list) if (plain(i) && typeof i.id === "string") items.add(i.id);
  if (Array.isArray(record.ids)) for (const id of record.ids) if (typeof id === "string") items.add(id);
  return { id: record.id, at: record.at, action: record.action, items: [...items], taskId: typeof record.taskId === "string" ? record.taskId : "" };
}

function recordProblem(record, name) {
  if (!plain(record) || record.schema !== 1) return "not a schema 1 history record";
  if (typeof record.id !== "string" || !RECORD_ID.test(record.id) || (name !== undefined && record.id !== name)) return "its id does not match the file name";
  if (!validLogin(record.observedBy) || !isoTime(record.at) || typeof record.action !== "string" || !record.action || record.action.length > 200) return "invalid observer, time or action";
  return "";
}

function parsePackIndex(raw, file) {
  const m = PACK_INDEX.exec(baseName(file)), idx = JSON.parse(raw);
  ensure(m && sameKeys(idx, ["schema", "id", "observer", "at", "entries", "count", "bytes"]) && idx.schema === 1 && idx.id === m[1]
    && validLogin(idx.observer) && isoTime(idx.at), "invalid pack index header");
  ensure(Array.isArray(idx.entries) && idx.entries.length === idx.count && idx.count >= 1 && idx.count <= PACK_LIMITS.maxRecords
    && Number.isInteger(idx.bytes) && idx.bytes > 0 && idx.bytes <= PACK_LIMITS.maxBytes, "invalid pack count or size");
  for (const e of idx.entries) ensure(sameKeys(e, ["id", "at", "action", "items", "taskId"]) && RECORD_ID.test(e.id) && isoTime(e.at)
    && typeof e.action === "string" && e.action && Array.isArray(e.items) && e.items.every(i => typeof i === "string")
    && new Set(e.items).size === e.items.length && typeof e.taskId === "string", "invalid pack index entry");
  ensure(inOrder(idx.entries), "pack index entries are not sorted by time and ID");
  return { ...idx, file, body: `${PACK_ROOT_OF()}/${idx.id}.json` };
}

function parsePackBody(raw, pack) {
  const norm = String(raw ?? "").replace(/\r\n/g, "\n");
  ensure(Buffer.byteLength(norm) === pack.bytes && norm.indexOf("\n") === norm.length - 1, "pack body size or layout differs from its index");
  const body = JSON.parse(norm);
  ensure(sameKeys(body, ["schema", "id", "observer", "at", "records"]) && body.schema === 1 && body.id === pack.id && body.observer === pack.observer
    && body.at === pack.at && Array.isArray(body.records) && body.records.length === pack.count, "pack body header differs from its index");
  body.records.forEach((rec, i) => ensure(!recordProblem(rec) && rec.observedBy === pack.observer && stable(entryOf(rec)) === stable(pack.entries[i]),
    "a packed record differs from its index entry"));
  return body.records;
}

function packChunks(records, observer, limits, skipped) {
  const overhead = Buffer.byteLength(`${JSON.stringify({ schema: 1, id: newId(), observer, at: new Date(0).toISOString(), records: [] })}\n`);
  const chunks = []; let chunk = [], size = overhead;
  for (const r of records) {
    const bytes = Buffer.byteLength(JSON.stringify(r));
    if (overhead + bytes > limits.maxBytes) { skipped.push(r.id); continue; }
    if (chunk.length && (chunk.length >= limits.maxRecords || size + 1 + bytes > limits.maxBytes)) { chunks.push(chunk); chunk = []; size = overhead; }
    size += (chunk.length ? 1 : 0) + bytes; chunk.push(r);
  }
  if (chunk.length) chunks.push(chunk);
  return chunks;
}

const cachedEntry = v => Array.isArray(v) && v.length === 6 && RECORD_ID.test(v[0]) && isoTime(v[1]) && typeof v[2] === "string" && v[2]
  && Array.isArray(v[3]) && v[3].every(i => typeof i === "string") && typeof v[4] === "string" && validLogin(v[5]);

class HistoryStore {
  constructor(adapter, { cache = "", logger = null } = {}) {
    Object.assign(this, {
      adapter, loose: new Map(), packs: new Map(), bodies: new Map(), problems: new Map(),
      lock: Promise.resolve(), cacheLock: Promise.resolve(), cachePath: typeof cache === "string" ? cache : "",
      cached: null, cacheTimer: null, logger, listedAt: 0, stale: true, revision: 0,
      watchers: new Set(), justAdded: new Map(), itemIndex: null, indexDirty: true,
    });
  }
  subscribe(watcher) { this.watchers.add(watcher); return () => { this.watchers.delete(watcher); }; }
  changed() {
    this.revision++;
    this.indexDirty = true;
    for (const w of [...this.watchers]) try { w(); } catch (e) { this.logger?.warn?.("history.watcher-failed", { error: e?.message }); }
  }
  invalidate(filePath) {
    if (!filePath) { this.stale = true; this.changed(); return; }
    const raw = String(filePath), clean = raw.replace(/\.tmp$/, ""), recent = this.justAdded.get(clean);
    if (recent) {
      if (raw.endsWith(".tmp") && recent.tmp) { recent.tmp = false; if (!recent.own) this.justAdded.delete(clean); return; }
      if (!raw.endsWith(".tmp") && recent.own) { recent.own = false; if (!recent.tmp) this.justAdded.delete(clean); return; }
    }
    this.justAdded.delete(clean);
    this.loose.delete(clean);
    this.cached?.delete(clean);
    this.bodies.delete(clean);
    const pack = this.packs.get(clean);
    if (pack) this.bodies.delete(pack.body);
    this.packs.delete(clean);
    this.stale = true;
    this.changed();
  }
  added(file, record) {
    this.justAdded.set(file, { tmp: true, own: true });
    if (this.listedAt && !recordProblem(record, baseName(file).slice(0, -5))) {
      this.loose.set(file, { ...entryOf(record), observedBy: record.observedBy, file });
      this.saveCacheSoon();
    }
    this.changed();
  }
  async atomicWrite(target, body, { replace = false } = {}) {
    if (typeof this.adapter.rename !== "function") { await this.adapter.write(target, body); return; }
    const tmp = tmpOf(target);
    try {
      await this.adapter.write(tmp, body);
      if (replace && await this.adapter.exists(target)) await this.adapter.remove(target);
      await this.adapter.rename(tmp, target);
    } catch (err) { await this.adapter.remove?.(tmp).catch?.(() => {}); throw err; }
  }
  async loadCache() {
    if (this.cached) return this.cached;
    this.cached = new Map();
    if (!this.cachePath) return this.cached;
    try {
      if (!await this.adapter.exists(this.cachePath)) return this.cached;
      const val = JSON.parse(await this.adapter.read(this.cachePath));
      if (val?.schema === 1 && plain(val.entries)) for (const [f, e] of Object.entries(val.entries)) if (cachedEntry(e)) this.cached.set(f, e);
    } catch {}
    return this.cached;
  }
  saveCacheSoon() {
    if (!this.cachePath || this.cacheTimer) return;
    this.cacheTimer = setTimeout(() => { this.cacheTimer = null; void this.saveCache(); }, CACHE_SAVE_MS);
    this.cacheTimer?.unref?.();
  }
  saveCache() {
    if (!this.cachePath) return Promise.resolve();
    const run = this.cacheLock.then(async () => {
      const entries = {};
      for (const [f, e] of this.loose) if (e) entries[f] = [e.id, e.at, e.action, e.items, e.taskId, e.observedBy];
      try {
        const folder = this.cachePath.slice(0, this.cachePath.lastIndexOf("/"));
        if (folder && typeof this.adapter.mkdir === "function" && !await this.adapter.exists(folder)) await this.adapter.mkdir(folder);
        await this.atomicWrite(this.cachePath, `${JSON.stringify({ schema: 1, entries })}\n`, { replace: true });
      } catch (e) { this.logger?.warn?.("history.cache-write-failed", { error: e?.message }); }
    });
    this.cacheLock = run.catch(() => {});
    return run;
  }
  dispose() { if (this.cacheTimer) { clearTimeout(this.cacheTimer); this.cacheTimer = null; return this.saveCache(); } return this.cacheLock; }
  locked(op) { const run = this.lock.then(op); this.lock = run.catch(() => {}); return run; }
  read(p) { assertPhysicalPath(this.adapter.getBasePath?.(), p); return this.adapter.read(p); }
  async readLoose(file) { const r = await this.readLooseSized(file); return r ? r.record : r; }
  async stamp(file) {
    try {
      const s = await this.adapter.stat?.(file);
      return s ? `${s.size}:${mtimeOf(s)}` : "";
    } catch { return ""; }
  }
  async damaged(file, message) {
    this.problems.set(file, { message, stamp: await this.stamp(file) });
  }
  async readLooseSized(file) {
    let raw;
    try { raw = await this.read(file); } catch (e) { if (missing(e)) { this.stale = true; return undefined; } throw e; }
    let record = null; try { record = JSON.parse(raw); } catch {}
    const prob = recordProblem(record, baseName(file).slice(0, -5));
    if (prob) { await this.damaged(file, prob); return null; }
    this.problems.delete(file);
    return { record, bytes: Buffer.byteLength(raw), raw };
  }
  ensureItemIndex() {
    if (!this.indexDirty && this.itemIndex) return this.itemIndex;
    const idx = new Map();
    const put = (key, rec) => { if (!key) return; let list = idx.get(key); if (!list) idx.set(key, (list = [])); list.push(rec); };
    for (const e of this.loose.values()) {
      if (!e) continue;
      const item = { entry: e, location: { file: e.file } };
      if (e.taskId) put(e.taskId, item);
      for (const id of e.items) if (id !== e.taskId) put(id, item);
    }
    for (const pack of this.packs.values()) {
      if (!pack) continue;
      pack.entries.forEach((e, index) => {
        const item = { entry: e, location: { pack, index } };
        if (e.taskId) put(e.taskId, item);
        for (const id of e.items) if (id !== e.taskId) put(id, item);
      });
    }
    this.itemIndex = idx;
    this.indexDirty = false;
    return idx;
  }
  skipUnreadable(file, error) {
    if (!["EACCES", "EPERM", "EBUSY", "EIO"].includes(error?.code)) return false;
    const repeated = this.problems.get(file)?.retry;
    this.problems.set(file, { message: error.code, retry: true });
    return repeated;
  }
  async refresh({ reuse = false, keepBodies = null, skipUnreadable } = {}) {
    if (reuse && !this.stale && Date.now() - this.listedAt < LISTING_REUSE_MS) {
      for (const [file, problem] of this.problems) if (problem.retry || problem.stamp !== await this.stamp(file)) { this.stale = true; break; }
      if (!this.stale) return;
    }
    const revision = this.revision;
    this.stale = false;
    try {
      await this.readListing(keepBodies, skipUnreadable);
      this.listedAt = Date.now();
      if (revision !== this.revision) this.stale = true;
    } catch (e) {
      this.stale = this.indexDirty = true;
      throw e;
    }
  }
  async readListing(keepBodies, skipUnreadable) {
    const adapter = this.adapter, listed = await historyFiles(adapter);
    const hRoot = HISTORY_ROOT_OF(), pRoot = PACK_ROOT_OF();
    const files = (listed || []).filter(p => within(p, hRoot) && LOOSE.test(baseName(p)));
    const present = new Set(files), cache = await this.loadCache();
    for (const file of this.problems.keys()) {
      this.loose.delete(file);
      cache.delete(file);
      this.packs.delete(file);
      this.bodies.delete(file);
    }
    let fresh = files.filter(f => !this.loose.has(f)), changed = this.problems.size > 0;
    for (const f of this.loose.keys()) if (!present.has(f)) { this.loose.delete(f); changed = true; }
    let reused = 0;
    fresh = fresh.filter(f => {
      const e = cache.get(f);
      if (!e) return true;
      this.loose.set(f, { id: e[0], at: e[1], action: e[2], items: e[3], taskId: e[4], observedBy: e[5], file: f });
      reused++; changed = true;
      return false;
    });
    const span = fresh.length ? this.logger?.span?.("history.load") : null;
    for (let s = 0; s < fresh.length; s += 64) {
      const batch = fresh.slice(s, s + 64);
      const results = await Promise.allSettled(batch.map(f => this.readLooseSized(f)));
      const failed = results.find((r, i) => r.status === "rejected" && !skipUnreadable?.(batch[i], r.reason));
      if (failed) throw failed.reason;
      results.forEach(({ value }, i) => {
        if (value === undefined) return;
        const f = batch[i], r = value?.record;
        if (value) keepBodies?.set(f, value);
        this.loose.set(f, r ? { ...entryOf(r), observedBy: r.observedBy, file: f } : null);
        changed = true;
      });
    }
    span?.end({ read: fresh.length, reused, files: files.length });
    if (fresh.length || cache.size !== this.loose.size) {
      this.cached = new Map([...this.loose].filter(([, e]) => e).map(([f, e]) => [f, [e.id, e.at, e.action, e.items, e.taskId, e.observedBy]]));
      this.saveCacheSoon();
    }
    const indexes = (await listingAt(adapter, pRoot))?.files.filter(p => within(p, pRoot) && PACK_INDEX.test(baseName(p))) || [];
    const known = new Set(indexes);
    for (const f of this.packs.keys()) if (!known.has(f)) { this.packs.delete(f); changed = true; }
    for (const f of indexes) if (!this.packs.has(f)) {
      let raw, pack = null;
      try { raw = await this.read(f); }
      catch (e) {
        if (missing(e)) { this.stale = true; continue; }
        if (skipUnreadable?.(f, e)) continue;
        throw e;
      }
      try { pack = parsePackIndex(raw, f); this.problems.delete(f); }
      catch (e) { await this.damaged(f, e.message); }
      this.packs.set(f, pack); changed = true;
    }
    for (const file of this.problems.keys()) {
      if (!present.has(file) && !known.has(file) && !known.has(file.replace(/\.json$/, ".index.json"))) this.problems.delete(file);
    }
    if (changed) this.indexDirty = true;
  }
  async packRecords(pack) {
    const cached = this.bodies.get(pack.body);
    if (cached) { this.bodies.delete(pack.body); this.bodies.set(pack.body, cached); return cached.records; }
    let raw;
    try { raw = await this.read(pack.body); }
    catch (e) { if (!missing(e)) throw e; }
    let records = null;
    if (raw === undefined) await this.damaged(pack.body, "the pack body is missing");
    else try { records = parsePackBody(raw, pack); this.problems.delete(pack.body); } catch (e) { await this.damaged(pack.body, e.message); }
    this.bodies.set(pack.body, { records, bytes: records ? pack.bytes : 0 });
    let total = 0; for (const e of this.bodies.values()) total += e.bytes;
    for (const [p, e] of this.bodies) { if (total <= BODY_CACHE_BYTES || p === pack.body) break; this.bodies.delete(p); total -= e.bytes; }
    return records;
  }
  async copy(loc) { return loc.file ? (await this.readLoose(loc.file) || null) : ((await this.packRecords(loc.pack))?.[loc.index] || null); }
  query(id = "", limit = 50) {
    return this.locked(async () => {
      const skipUnreadable = this.skipUnreadable.bind(this);
      await this.refresh({ reuse: true, skipUnreadable });
      const records = await this.matching(id, limit);
      if (!this.stale) return records;
      await this.refresh({ skipUnreadable });
      return this.matching(id, limit);
    });
  }
  async matching(id, limit) {
    const groups = new Map();
    const add = (entry, loc) => { const g = groups.get(entry.id); if (g) g.locations.push(loc); else groups.set(entry.id, { entry, locations: [loc] }); };
    if (id) {
      for (const { entry, location } of this.ensureItemIndex().get(id) || []) add(entry, location);
    } else {
      for (const e of this.loose.values()) if (e) add(e, { file: e.file });
      for (const p of this.packs.values()) if (p) p.entries.forEach((e, index) => add(e, { pack: p, index }));
    }
    const ordered = [...groups.values()].sort((a, b) => cmpTime(b.entry.at, a.entry.at) || cmp(a.entry.id, b.entry.id)), out = [], skipped = new Set();
    for (const { entry, locations } of ordered) {
      if (out.length >= limit) break;
      const copies = [];
      for (const loc of locations) {
        const file = loc.file || loc.pack.body;
        if (skipped.has(file)) continue;
        try { const c = await this.copy(loc); if (c) copies.push(c); }
        catch (error) {
          if (!this.skipUnreadable(file, error)) throw error;
          skipped.add(file);
        }
      }
      if (!copies.length) continue;
      let copy = copies[0];
      if (copies.length > 1 && new Set(copies.map(stable)).size > 1) {
        const { compactedFrom } = require("./history-compact");
        copy = copies.reduce((s, n) => (JSON.stringify(n).length < JSON.stringify(s).length ? n : s));
        if (!copies.every(o => compactedFrom(copy, o))) throw new Error(`History record ${entry.id} has differing copies; keep both and review.`);
      }
      out.push(clone(copy));
    }
    return out;
  }
  repeated(changes, observer) {
    return this.locked(async () => {
      await this.refresh({ reuse: true });
      const found = await this.repeating(changes, observer);
      if (!this.stale) return found;
      await this.refresh();
      return this.repeating(changes, observer);
    });
  }
  async repeating(changes, observer) {
    const index = this.ensureItemIndex(), found = new Set();
    for (const [id, change] of changes) {
      const about = [...index.get(id) || []].sort((a, b) => cmpTime(a.entry.at, b.entry.at) || cmp(a.entry.id, b.entry.id)), runs = new ChangeRuns();
      const own = about.findLastIndex(({ entry, location }) => OBSERVATION_ACTIONS.has(entry.action) && (location.pack?.observer ?? entry.observedBy) === observer);
      if (own < 0) continue;
      for (const { entry, location } of about.slice(own)) {
        const record = OBSERVATION_ACTIONS.has(entry.action) ? await this.copy(location) : null;
        if (record) runs.repeats(id, changeIn(record, id), Date.parse(entry.at)); else runs.end({ taskId: id });
      }
      if (runs.repeats(id, change, Infinity)) found.add(id);
    }
    return found;
  }
  removedItems() {
    return this.locked(async () => {
      await this.refresh();
      const out = { archived: new Set(), deleted: new Set() };
      const take = e => { const k = REMOVAL_ACTIONS[e.action]; if (!k) return; for (const id of e.items) { out.archived.add(id); if (k === "deleted") out.deleted.add(id); } };
      for (const e of this.loose.values()) if (e) take(e);
      for (const p of this.packs.values()) if (p) p.entries.forEach(take);
      return out;
    });
  }
  touched(ids) {
    return this.locked(async () => {
      await this.refresh({ reuse: true });
      const wanted = new Set(ids), newest = new Map();
      const take = e => { for (const id of e.taskId ? [e.taskId, ...e.items] : e.items) if (wanted.has(id) && !(cmpTime(newest.get(id) || "", e.at) >= 0)) newest.set(id, e.at); };
      for (const e of this.loose.values()) if (e) take(e);
      for (const p of this.packs.values()) if (p) p.entries.forEach(take);
      return newest;
    });
  }
  async removeLoose(file, copy) {
    const cur = await this.readLoose(file);
    if (cur === undefined) { this.loose.delete(file); this.indexDirty = true; return false; }
    if (!cur || (stable(cur) !== stable(copy) && !require("./history-compact").compactedFrom(copy, cur))) {
      throw new Error(`History record ${file} differs from its packed copy; both are kept for review.`);
    }
    assertPhysicalPath(this.adapter.getBasePath?.(), file);
    await this.adapter.remove(file);
    this.loose.delete(file);
    this.indexDirty = true;
    return true;
  }
  async writePack(observer, records, at) {
    const id = newId(), body = `${JSON.stringify({ schema: 1, id, observer, at, records })}\n`;
    const index = `${JSON.stringify({ schema: 1, id, observer, at, entries: records.map(entryOf), count: records.length, bytes: Buffer.byteLength(body) })}\n`;
    const bodyPath = `${PACK_ROOT_OF()}/${id}.json`, indexPath = `${PACK_ROOT_OF()}/${id}.index.json`;
    for (const p of [bodyPath, indexPath]) {
      assertPhysicalPath(this.adapter.getBasePath?.(), p);
      if (await this.adapter.exists(p)) throw new Error("History pack UUID collision; nothing was overwritten.");
    }
    await this.atomicWrite(bodyPath, body);
    await this.atomicWrite(indexPath, index);
    const pack = parsePackIndex(await this.read(indexPath), indexPath), stored = parsePackBody(await this.read(bodyPath), pack);
    stored.forEach((rec, i) => ensure(stable(rec) === stable(records[i]), "A record changed while it was packed; the loose files are kept."));
    this.packs.set(indexPath, pack);
    this.indexDirty = true;
    return { pack, records: stored, indexBytes: Buffer.byteLength(index) };
  }
  async assertShared(packs, ignored = list => gitIgnores(this.adapter.getBasePath?.(), list)) {
    if (!packs.length || await ignored(packs.flatMap(p => [p.file, p.body])) === false) return;
    throw new Error(
      t("Git ignores the history pack folder {path}, so packing stopped before removing anything. Remove the ignore rule so packs reach the team.", { path: `${PACK_ROOT_OF()}/` }),
    );
  }
  async removeTemporary(now, check) {
    if (typeof this.adapter.stat !== "function") return 0;
    const listed = await historyFiles(this.adapter), root = HISTORY_ROOT_OF();
    if (!listed) return 0;
    let removed = 0;
    for (const file of listed.filter(p => within(p, root) && TEMPORARY.test(baseName(p)))) {
      const m = mtimeOf(await this.adapter.stat(file));
      if (!Number.isFinite(m) || !(now - m > DAY_MS)) continue;
      await check(); assertPhysicalPath(this.adapter.getBasePath?.(), file); await this.adapter.remove(file); removed++;
    }
    return removed;
  }
  pack(observer, { now = Date.now(), prepare = async () => {}, check = async () => {}, limits = PACK_LIMITS, ignored } = {}) {
    return this.locked(async () => {
      ensure(validLogin(observer), "Packing needs a valid observer login.");
      const summary = { candidates: 0, packs: [], packed: 0, removed: 0, skipped: [], temporary: await this.removeTemporary(now, check) };
      await this.refresh();
      const cutoff = now - limits.minAge;
      const own = [...this.loose.values()].filter(e => e && e.observedBy === observer && Date.parse(e.at) < cutoff);
      summary.candidates = own.length;
      if (own.length < limits.minFiles) return summary;
      const fileById = new Map(own.map(e => [e.id, e.file])), known = new Map();
      for (const p of this.packs.values()) if (p) p.entries.forEach((e, i) => { if (!known.has(e.id)) known.set(e.id, { pack: p, index: i }); });
      await prepare(); await check();
      await this.assertShared([...new Set(own.filter(e => known.has(e.id)).map(e => known.get(e.id).pack))], ignored);
      const records = [];
      for (const e of own) {
        const packed = known.has(e.id) ? await this.copy(known.get(e.id)) : null;
        if (packed) { await check(); if (await this.removeLoose(e.file, packed)) summary.removed++; continue; }
        const rec = await this.readLoose(e.file); if (rec) records.push(rec);
      }
      records.sort((a, b) => cmpTime(a.at, b.at) || cmp(a.id, b.id));
      for (const chunk of packChunks(records, observer, limits, summary.skipped)) {
        await check();
        const { pack, records: stored } = await this.writePack(observer, chunk, new Date(now).toISOString());
        summary.packs.push(pack.id); summary.packed += stored.length;
        await this.assertShared([pack], ignored);
        for (const rec of stored) {
          await check();
          if (await this.removeLoose(fileById.get(rec.id) || recordAt("history", rec.id, rec.at), rec)) summary.removed++;
        }
      }
      return summary;
    });
  }
}

module.exports = { HistoryStore, observedItem, involved, stable, entryOf, changedPair, changeIn, recordedText, packChunks, PACK_LIMITS };
Object.defineProperty(module.exports, "HISTORY_ROOT", { get: HISTORY_ROOT_OF, enumerable: true });
Object.defineProperty(module.exports, "PACK_ROOT", { get: PACK_ROOT_OF, enumerable: true });
