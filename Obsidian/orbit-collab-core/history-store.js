"use strict";
const { createHash } = require("node:crypto");
const { newId } = require("../orbit-core/runtime/ids");
const { validLogin } = require("../orbit-core/runtime/login");
const { gitIgnores } = require("../orbit-core/node/git-ignores");
const { assertPhysicalPath } = require("./markdown");
const { place, recordAt, currentLayout, monthFolder } = require("./store-layout");
const { t } = require("../orbit-core/runtime/i18n");

const HISTORY_ROOT_OF = () => place("history"), PACK_ROOT_OF = () => place("historyPacks");
const baseName = file => file.slice(file.lastIndexOf("/") + 1);
async function historyFiles(adapter) {
  const root = HISTORY_ROOT_OF();
  if (!await adapter.exists(root)) return null;
  const listing = await adapter.list(root), files = [...listing.files];
  if (currentLayout() === 2) for (const folder of listing.folders) if (monthFolder(baseName(folder))) files.push(...(await adapter.list(folder)).files);
  return files;
}
const DAY_MS = 86400000, MIB = 1048576;
const PACK_LIMITS = Object.freeze({ minAge: 30 * DAY_MS, minFiles: 200, maxRecords: 5000, maxBytes: 8 * MIB });
const BODY_CACHE_BYTES = 16 * MIB;
const LOOSE = /^[0-9a-f-]{36}\.json$/, TEMPORARY = /^[0-9a-f-]{36}\.json\.tmp$/, RECORD_ID = /^[0-9a-f-]{36}$/;
const PACK_INDEX = /^([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\.index\.json$/;
const ITEM_FIELDS = ["id", "kind", "nativeKind", "assignees", "parentId"];
const VALUE_FIELDS = ["title", "description", "status", "assignee", "priority", "labels", "project", "cycle", "due", "note", "decisionId", "blockedBy", "archived", "owner", "permission", "editors"];
const SOURCE_FIELDS = ["path", "text", "checkbox", "checkStatus", "blockId", "managed", "documentTask", "structure"];
const MEMBER_METADATA = /^<!-- orbit-task:\{[^\r\n]*\} -->(?:\r?\n)?/gm, MEMBER_META_LINE = /^[^\r\n]*<!-- orbit-meta -->\r?(?:\n|$)/gm;
const MEMBER_COMMENTS = /^<!-- orbit-comments:begin [0-9a-f-]{36} [0-9a-f]{64} -->\r?\n[\s\S]*?^<!-- orbit-comments:end [0-9a-f-]{36} -->(?:\r?\n)?/gm;

const TEXT_LIMIT = 240, TEXT_DIGEST = /^sha256:[0-9a-f]{64}$/;
const textDigest = text => `sha256:${createHash("sha256").update(text).digest("hex")}`;
const recordedText = text => typeof text === "string" && text.length > TEXT_LIMIT && !TEXT_DIGEST.test(text) ? textDigest(text) : text;
const plain = value => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const clone = value => JSON.parse(JSON.stringify(value));
function ensure(condition, message) { if (!condition) throw new Error(message); }
function pick(object, keys) { const result = {}; for (const key of keys) if (object[key] !== undefined) result[key] = object[key]; return result; }
function stable(value) {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (plain(value)) return `{${Object.keys(value).filter(key => value[key] !== undefined).sort().map(key => `${JSON.stringify(key)}:${stable(value[key])}`).join(",")}}`;
  return JSON.stringify(value) ?? "null";
}
function isoTime(value) {
  try { return typeof value === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value) && new Date(value).toISOString() === value; }
  catch { return false; }
}
function observedItem(item) {
  if (!plain(item)) return null;
  const result = pick(item, ITEM_FIELDS);
  if (plain(item.values)) result.values = pick(item.values, VALUE_FIELDS);
  if (plain(item.source)) result.source = pick(item.source, SOURCE_FIELDS);
  if (item.source?.personal === true && typeof result.source.text === "string") result.source.text = result.source.text.replace(MEMBER_METADATA, "").replace(MEMBER_META_LINE, "").replace(MEMBER_COMMENTS, "");
  if (typeof result.source?.text === "string") result.source.text = recordedText(result.source.text);
  return result;
}
function changedPair(before, after) {
  const left = { id: before?.id ?? after?.id }, right = { id: after?.id ?? before?.id };
  for (const key of ITEM_FIELDS) {
    if (key === "id" || stable(before?.[key]) === stable(after?.[key])) continue;
    if (before?.[key] !== undefined) left[key] = before[key];
    if (after?.[key] !== undefined) right[key] = after[key];
  }
  for (const [part, keys] of [["values", VALUE_FIELDS], ["source", SOURCE_FIELDS]]) {
    const a = plain(before?.[part]) ? before[part] : {}, b = plain(after?.[part]) ? after[part] : {}, l = {}, r = {};
    let any = false;
    for (const key of keys) {
      if (stable(a[key]) === stable(b[key])) continue;
      any = true;
      if (a[key] !== undefined) l[key] = a[key];
      if (b[key] !== undefined) r[key] = b[key];
    }
    if (any) { left[part] = l; right[part] = r; }
  }
  return [left, right];
}
function sameChange(record, id, pair) {
  const find = list => Array.isArray(list) ? list.find(item => plain(item) && item.id === id) : undefined;
  const before = find(record?.before), after = find(record?.after);
  if (!before || !after) return false;
  return stable(changedPair(observedItem(before), observedItem(after))) === stable(pair);
}
const OBSERVATION_ACTIONS = new Set(["source-observation", "initial-index"]);
function involved(before, after, observer) {
  const sides = [before, after].filter(plain).map(item => ({ assignees: Array.isArray(item.assignees) ? item.assignees : [],
    owner: typeof item.values?.owner === "string" ? item.values.owner : "", authors: Array.isArray(item.values?.authors) ? item.values.authors : [] }));
  if (sides.some(side => side.assignees.includes(observer) || side.owner === observer)) return true;
  if (sides.some(side => side.assignees.length || side.owner)) return false;
  if (sides.some(side => side.authors.includes(observer))) return true;
  return !sides.some(side => side.authors.length);
}
function entryOf(record) {
  const items = new Set();
  for (const list of [record.before, record.after]) if (Array.isArray(list)) for (const item of list) if (plain(item) && typeof item.id === "string") items.add(item.id);
  if (Array.isArray(record.ids)) for (const id of record.ids) if (typeof id === "string") items.add(id);
  return { id: record.id, at: record.at, action: record.action, items: [...items], taskId: typeof record.taskId === "string" ? record.taskId : "" };
}
function recordProblem(record, name) {
  if (!plain(record) || record.schema !== 1) return "not a schema 1 history record";
  if (typeof record.id !== "string" || !RECORD_ID.test(record.id) || (name !== undefined && record.id !== name)) return "its id does not match the file name";
  if (!validLogin(record.observedBy) || !isoTime(record.at) || typeof record.action !== "string" || !record.action || record.action.length > 200) return "invalid observer, time or action";
  return "";
}
const sameKeys = (value, keys) => plain(value) && Object.keys(value).length === keys.length && keys.every(key => Object.prototype.hasOwnProperty.call(value, key));
const inOrder = list => list.every((item, index) => !index || compare(list[index - 1].at, item.at) < 0 || (list[index - 1].at === item.at && compare(list[index - 1].id, item.id) < 0));
function parsePackIndex(raw, file) {
  const match = PACK_INDEX.exec(file.slice(PACK_ROOT_OF().length + 1)), index = JSON.parse(raw);
  ensure(match && sameKeys(index, ["schema", "id", "observer", "at", "entries", "count", "bytes"]) && index.schema === 1 && index.id === match[1]
    && validLogin(index.observer) && isoTime(index.at), "invalid pack index header");
  ensure(Array.isArray(index.entries) && index.entries.length === index.count && index.count >= 1 && index.count <= PACK_LIMITS.maxRecords
    && Number.isInteger(index.bytes) && index.bytes > 0 && index.bytes <= PACK_LIMITS.maxBytes, "invalid pack count or size");
  for (const entry of index.entries) ensure(sameKeys(entry, ["id", "at", "action", "items", "taskId"]) && RECORD_ID.test(entry.id) && isoTime(entry.at)
    && typeof entry.action === "string" && entry.action && Array.isArray(entry.items) && entry.items.every(item => typeof item === "string")
    && new Set(entry.items).size === entry.items.length && typeof entry.taskId === "string", "invalid pack index entry");
  ensure(inOrder(index.entries), "pack index entries are not sorted by time and ID");
  return { ...index, file, body: `${PACK_ROOT_OF()}/${index.id}.json` };
}
function parsePackBody(raw, pack) {
  ensure(Buffer.byteLength(raw) === pack.bytes && raw.indexOf("\n") === raw.length - 1, "pack body size or layout differs from its index");
  const body = JSON.parse(raw);
  ensure(sameKeys(body, ["schema", "id", "observer", "at", "records"]) && body.schema === 1 && body.id === pack.id && body.observer === pack.observer
    && body.at === pack.at && Array.isArray(body.records) && body.records.length === pack.count, "pack body header differs from its index");
  body.records.forEach((record, index) => ensure(!recordProblem(record) && record.observedBy === pack.observer && stable(entryOf(record)) === stable(pack.entries[index]),
    "a packed record differs from its index entry"));
  return body.records;
}
function packChunks(records, observer, limits, skipped) {
  const overhead = Buffer.byteLength(`${JSON.stringify({ schema: 1, id: newId(), observer, at: new Date(0).toISOString(), records: [] })}\n`);
  const chunks = []; let chunk = [], size = overhead;
  for (const record of records) {
    const bytes = Buffer.byteLength(JSON.stringify(record));
    if (overhead + bytes > limits.maxBytes) { skipped.push(record.id); continue; }
    if (chunk.length && (chunk.length >= limits.maxRecords || size + 1 + bytes > limits.maxBytes)) { chunks.push(chunk); chunk = []; size = overhead; }
    size += (chunk.length ? 1 : 0) + bytes; chunk.push(record);
  }
  if (chunk.length) chunks.push(chunk);
  return chunks;
}

const cachedEntry = value => Array.isArray(value) && value.length === 6 && RECORD_ID.test(value[0]) && isoTime(value[1]) && typeof value[2] === "string" && value[2]
  && Array.isArray(value[3]) && value[3].every(item => typeof item === "string") && typeof value[4] === "string" && validLogin(value[5]);
const CACHE_SAVE_MS = 5000;
const LISTING_REUSE_MS = 600000;
const REMOVAL_ACTIONS = Object.freeze({ "moved-to-archive": "archived", "source-deleted": "deleted" });

class HistoryStore {
  constructor(adapter, { cache = "", logger = null } = {}) {
    this.adapter = adapter; this.loose = new Map(); this.packs = new Map(); this.bodies = new Map(); this.problems = new Map(); this.lock = Promise.resolve();
    this.cachePath = typeof cache === "string" ? cache : ""; this.cached = null; this.cacheTimer = null; this.logger = logger;
    this.listedAt = 0; this.stale = true; this.revision = 0; this.watchers = new Set();
  }
  subscribe(watcher) { this.watchers.add(watcher); return () => { this.watchers.delete(watcher); }; }
  changed() {
    this.revision++;
    for (const watcher of [...this.watchers]) { try { watcher(); } catch (error) { this.logger?.warn?.("history.watcher-failed", { error: error?.message }); } }
  }
  invalidate(path) { if (!this.loose.get(String(path).replace(/\.tmp$/, ""))) { this.stale = true; this.changed(); } }
  added(file, record) {
    if (this.listedAt && !recordProblem(record, baseName(file).slice(0, -".json".length))) { this.loose.set(file, { ...entryOf(record), observedBy: record.observedBy, file }); this.saveCacheSoon(); }
    this.changed();
  }
  async loadCache() {
    if (this.cached) return this.cached;
    this.cached = new Map();
    if (!this.cachePath) return this.cached;
    try {
      if (!await this.adapter.exists(this.cachePath)) return this.cached;
      const value = JSON.parse(await this.adapter.read(this.cachePath));
      if (value?.schema === 1 && plain(value.entries)) for (const [file, entry] of Object.entries(value.entries)) if (cachedEntry(entry)) this.cached.set(file, entry);
    } catch {}
    return this.cached;
  }
  saveCacheSoon() {
    if (!this.cachePath || this.cacheTimer) return;
    this.cacheTimer = setTimeout(() => { this.cacheTimer = null; void this.saveCache(); }, CACHE_SAVE_MS);
    this.cacheTimer?.unref?.();
  }
  async saveCache() {
    if (!this.cachePath) return;
    const entries = {};
    for (const [file, entry] of this.loose) if (entry) entries[file] = [entry.id, entry.at, entry.action, entry.items, entry.taskId, entry.observedBy];
    try {
      const folder = this.cachePath.slice(0, this.cachePath.lastIndexOf("/"));
      if (folder && typeof this.adapter.mkdir === "function" && !await this.adapter.exists(folder)) await this.adapter.mkdir(folder);
      await this.adapter.write(this.cachePath, `${JSON.stringify({ schema: 1, entries })}\n`);
    } catch (error) { this.logger?.warn?.("history.cache-write-failed", { error: error?.message }); }
  }
  dispose() { if (this.cacheTimer) { clearTimeout(this.cacheTimer); this.cacheTimer = null; return this.saveCache(); } return Promise.resolve(); }
  locked(operation) { const run = this.lock.then(operation); this.lock = run.catch(() => {}); return run; }
  read(path) { assertPhysicalPath(this.adapter.getBasePath?.(), path); return this.adapter.read(path); }
  async readLoose(file) { const read = await this.readLooseSized(file); return read ? read.record : read; }
  async readLooseSized(file) {
    let raw;
    try { raw = await this.read(file); } catch (error) { if (!await this.adapter.exists(file)) { this.stale = true; return undefined; } throw error; }
    let record = null; try { record = JSON.parse(raw); } catch {}
    const problem = recordProblem(record, baseName(file).slice(0, -".json".length));
    if (problem) { this.problems.set(file, problem); return null; }
    return { record, bytes: Buffer.byteLength(raw) };
  }
  async refresh({ reuse = false } = {}) {
    const adapter = this.adapter;
    if (reuse && !this.stale && Date.now() - this.listedAt < LISTING_REUSE_MS) return;
    this.stale = false;
    let listed;
    try { listed = await historyFiles(adapter); } catch (error) { this.stale = true; throw error; }
    this.listedAt = Date.now();
    const files = (listed || []).filter(path => path.startsWith(`${HISTORY_ROOT_OF()}/`) && LOOSE.test(baseName(path)));
    const present = new Set(files), cache = await this.loadCache();
    let fresh = files.filter(file => !this.loose.has(file));
    for (const file of this.loose.keys()) if (!present.has(file)) this.loose.delete(file);
    let reused = 0;
    fresh = fresh.filter(file => {
      const entry = cache.get(file);
      if (!entry) return true;
      this.loose.set(file, { id: entry[0], at: entry[1], action: entry[2], items: entry[3], taskId: entry[4], observedBy: entry[5], file }); reused++;
      return false;
    });
    const span = fresh.length ? this.logger?.span?.("history.load") : null;
    for (let start = 0; start < fresh.length; start += 16) await Promise.all(fresh.slice(start, start + 16).map(async file => {
      const record = await this.readLoose(file);
      if (record !== undefined) this.loose.set(file, record && { ...entryOf(record), observedBy: record.observedBy, file });
    }));
    span?.end({ read: fresh.length, reused, files: files.length });
    if (fresh.length || cache.size !== this.loose.size) { this.cached = new Map([...this.loose].filter(([, entry]) => entry).map(([file, entry]) => [file, [entry.id, entry.at, entry.action, entry.items, entry.taskId, entry.observedBy]])); this.saveCacheSoon(); }
    const indexes = await adapter.exists(PACK_ROOT_OF()) ? (await adapter.list(PACK_ROOT_OF())).files.filter(path => path.startsWith(`${PACK_ROOT_OF()}/`) && PACK_INDEX.test(path.slice(PACK_ROOT_OF().length + 1))) : [];
    const known = new Set(indexes);
    for (const file of this.packs.keys()) if (!known.has(file)) this.packs.delete(file);
    for (const file of indexes) if (!this.packs.has(file)) {
      let pack = null;
      try { pack = parsePackIndex(await this.read(file), file); } catch (error) { if (!await adapter.exists(file)) continue; this.problems.set(file, error.message); }
      this.packs.set(file, pack);
    }
  }
  async packRecords(pack) {
    const cached = this.bodies.get(pack.body);
    if (cached) { this.bodies.delete(pack.body); this.bodies.set(pack.body, cached); return cached.records; }
    let raw;
    try { raw = await this.read(pack.body); }
    catch (error) { if (await this.adapter.exists(pack.body)) throw error; this.problems.set(pack.body, "the pack body is missing"); return null; }
    let records = null;
    try { records = parsePackBody(raw, pack); this.problems.delete(pack.body); } catch (error) { this.problems.set(pack.body, error.message); }
    this.bodies.set(pack.body, { records, bytes: records ? pack.bytes : 0 });
    let total = 0; for (const entry of this.bodies.values()) total += entry.bytes;
    for (const [path, entry] of this.bodies) { if (total <= BODY_CACHE_BYTES || path === pack.body) break; this.bodies.delete(path); total -= entry.bytes; }
    return records;
  }
  async copy(location) {
    if (location.file) return await this.readLoose(location.file) || null;
    return (await this.packRecords(location.pack))?.[location.index] || null;
  }
  query(id = "", limit = 50) {
    return this.locked(async () => {
      await this.refresh({ reuse: true });
      const records = await this.matching(id, limit);
      if (!this.stale) return records;
      await this.refresh();
      return this.matching(id, limit);
    });
  }
  async matching(id, limit) {
    const groups = new Map(), matches = entry => !id || entry.taskId === id || entry.items.includes(id);
    const add = (entry, location) => { const group = groups.get(entry.id); if (group) group.locations.push(location); else groups.set(entry.id, { entry, locations: [location] }); };
    for (const entry of this.loose.values()) if (entry && matches(entry)) add(entry, { file: entry.file });
    for (const pack of this.packs.values()) if (pack) pack.entries.forEach((entry, index) => { if (matches(entry)) add(entry, { pack, index }); });
    const ordered = [...groups.values()].sort((a, b) => compare(b.entry.at, a.entry.at) || compare(a.entry.id, b.entry.id)), result = [];
    for (const { entry, locations } of ordered) {
      if (result.length >= limit) break;
      const copies = [];
      for (const location of locations) { const copy = await this.copy(location); if (copy) copies.push(copy); }
      if (!copies.length) continue;
      let copy = copies[0];
      if (copies.length > 1 && new Set(copies.map(stable)).size > 1) {
        const { compactedFrom } = require("./history-compact");
        copy = copies.reduce((small, next) => JSON.stringify(next).length < JSON.stringify(small).length ? next : small);
        if (!copies.every(other => compactedFrom(copy, other))) throw new Error(`History record ${entry.id} has differing copies; keep both and review.`);
      }
      result.push(clone(copy));
    }
    return result;
  }
  latest(ids, observer) {
    return this.locked(async () => {
      await this.refresh({ reuse: true });
      const wanted = new Set(ids), best = new Map();
      const consider = (entry, observedBy, location) => {
        if (observedBy !== observer || !OBSERVATION_ACTIONS.has(entry.action)) return;
        for (const id of entry.items) {
          if (!wanted.has(id)) continue;
          const current = best.get(id);
          if (!current || compare(current.entry.at, entry.at) < 0 || (current.entry.at === entry.at && compare(current.entry.id, entry.id) < 0)) best.set(id, { entry, location });
        }
      };
      for (const entry of this.loose.values()) if (entry) consider(entry, entry.observedBy, { file: entry.file });
      for (const pack of this.packs.values()) if (pack) pack.entries.forEach((entry, index) => consider(entry, pack.observer, { pack, index }));
      const result = new Map(), read = new Map();
      for (const [id, { entry, location }] of best) {
        if (!read.has(entry.id)) read.set(entry.id, await this.copy(location));
        const record = read.get(entry.id);
        if (record) result.set(id, record);
      }
      return result;
    });
  }
  removedItems() {
    return this.locked(async () => {
      await this.refresh();
      const result = { archived: new Set(), deleted: new Set() };
      const take = entry => { const kind = REMOVAL_ACTIONS[entry.action]; if (!kind) return; for (const id of entry.items) { result.archived.add(id); if (kind === "deleted") result.deleted.add(id); } };
      for (const entry of this.loose.values()) if (entry) take(entry);
      for (const pack of this.packs.values()) if (pack) pack.entries.forEach(take);
      return result;
    });
  }
  touched(ids) {
    return this.locked(async () => {
      await this.refresh({ reuse: true });
      const wanted = new Set(ids), newest = new Map();
      const take = entry => { for (const id of entry.taskId ? [entry.taskId, ...entry.items] : entry.items) if (wanted.has(id) && !(compare(newest.get(id) || "", entry.at) >= 0)) newest.set(id, entry.at); };
      for (const entry of this.loose.values()) if (entry) take(entry);
      for (const pack of this.packs.values()) if (pack) pack.entries.forEach(take);
      return newest;
    });
  }
  async removeLoose(file, copy) {
    const current = await this.readLoose(file);
    if (current === undefined) { this.loose.delete(file); return false; }
    if (!current || (stable(current) !== stable(copy) && !require("./history-compact").compactedFrom(copy, current))) throw new Error(`History record ${file} differs from its packed copy; both are kept for review.`);
    assertPhysicalPath(this.adapter.getBasePath?.(), file);
    await this.adapter.remove(file); this.loose.delete(file); return true;
  }
  async writePack(observer, records, at) {
    const id = newId(), body = `${JSON.stringify({ schema: 1, id, observer, at, records })}\n`;
    const index = `${JSON.stringify({ schema: 1, id, observer, at, entries: records.map(entryOf), count: records.length, bytes: Buffer.byteLength(body) })}\n`;
    const bodyPath = `${PACK_ROOT_OF()}/${id}.json`, indexPath = `${PACK_ROOT_OF()}/${id}.index.json`;
    for (const path of [bodyPath, indexPath]) {
      assertPhysicalPath(this.adapter.getBasePath?.(), path);
      if (await this.adapter.exists(path)) throw new Error("History pack UUID collision; nothing was overwritten.");
    }
    await this.adapter.write(bodyPath, body);
    await this.adapter.write(indexPath, index);
    const pack = parsePackIndex(await this.read(indexPath), indexPath), stored = parsePackBody(await this.read(bodyPath), pack);
    stored.forEach((record, position) => ensure(stable(record) === stable(records[position]), "A record changed while it was packed; the loose files are kept."));
    this.packs.set(indexPath, pack);
    return { pack, records: stored };
  }
  async removeTemporary(now, check) {
    if (typeof this.adapter.stat !== "function") return 0;
    const listed = await historyFiles(this.adapter);
    if (!listed) return 0;
    let removed = 0;
    for (const file of listed.filter(path => path.startsWith(`${HISTORY_ROOT_OF()}/`) && TEMPORARY.test(baseName(path)))) {
      const stat = await this.adapter.stat(file);
      if (!stat || !(now - stat.mtime > DAY_MS)) continue;
      await check(); assertPhysicalPath(this.adapter.getBasePath?.(), file); await this.adapter.remove(file); removed++;
    }
    return removed;
  }
  pack(observer, { now = Date.now(), prepare = async () => {}, check = async () => {}, limits = PACK_LIMITS, ignored = paths => gitIgnores(this.adapter.getBasePath?.(), paths) } = {}) {
    return this.locked(async () => {
      let guarded = false;
      const guard = async pack => {
        if (guarded) return;
        if (await ignored([pack.file, pack.body]) === true) throw new Error(t("Git ignores the history pack folder {path}, so packing stopped before removing anything. Remove the ignore rule so packs reach the team.", { path: `${PACK_ROOT_OF()}/` }));
        guarded = true;
      };
      ensure(validLogin(observer), "Packing needs a valid observer login.");
      const summary = { candidates: 0, packs: [], packed: 0, removed: 0, skipped: [], temporary: await this.removeTemporary(now, check) };
      await this.refresh();
      const cutoff = now - limits.minAge;
      const own = [...this.loose.values()].filter(entry => entry && entry.observedBy === observer && Date.parse(entry.at) < cutoff);
      summary.candidates = own.length;
      if (own.length < limits.minFiles) return summary;
      const known = new Map();
      for (const pack of this.packs.values()) if (pack) pack.entries.forEach((entry, index) => { if (!known.has(entry.id)) known.set(entry.id, { pack, index }); });
      await prepare(); await check();
      const records = [];
      for (const entry of own) {
        const packed = known.has(entry.id) ? await this.copy(known.get(entry.id)) : null;
        if (packed) { await check(); await guard(known.get(entry.id).pack); if (await this.removeLoose(entry.file, packed)) summary.removed++; continue; }
        const record = await this.readLoose(entry.file); if (record) records.push(record);
      }
      records.sort((a, b) => compare(a.at, b.at) || compare(a.id, b.id));
      for (const chunk of packChunks(records, observer, limits, summary.skipped)) {
        await check(); const { pack, records: stored } = await this.writePack(observer, chunk, new Date(now).toISOString());
        summary.packs.push(pack.id); summary.packed += stored.length;
        await guard(pack);
        for (const record of stored) { await check(); if (await this.removeLoose(recordAt("history", record.id, record.at), record)) summary.removed++; }
      }
      return summary;
    });
  }
}
module.exports = { HistoryStore, observedItem, involved, stable, entryOf, changedPair, sameChange, recordedText, packChunks, PACK_LIMITS };
Object.defineProperty(module.exports, "HISTORY_ROOT", { get: HISTORY_ROOT_OF, enumerable: true });
Object.defineProperty(module.exports, "PACK_ROOT", { get: PACK_ROOT_OF, enumerable: true });
