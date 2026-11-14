"use strict";
// Task history: what changed in each task, one JSON line per change, in one file per device and month (store-layout.js
// deviceFile: Orbit/data/history/<YYYY-MM>/<device>.jsonl, the UTC month of the change). A device appends only to its
// own files and removes those older than 24 months; readers combine every device's files. A line:
//
//   {"v":1,"at":"<ISO time>","id":"<task id>","event":"changed","before":{"status":"todo"},"after":{"status":"done"}}
//
// `event` is "created" (the task appeared; `after` holds all its recorded fields), "changed" (`before` and `after` hold
// the recorded fields that differ, a field missing on one side being empty there) or "removed" (`before` holds all its
// recorded fields). The recorded fields are those of observedItem.
const { createHash } = require("node:crypto");
const { place, deviceFile, deviceFileOf, monthFolder } = require("../../../core/store-layout");
const { assertPhysicalPath } = require("../../../../orbit-core/markdown/markdown");

// The fields worth recording. Left out on purpose: rank (reordering is no history), createdAt and updatedAt (they change
// with every write), and everything derived (depth, children, progress, hashes, line numbers, headings).
const RECORDED = Object.freeze(["title", "description", "status", "priority", "due", "labels", "project", "cycle", "parentId", "related", "blockedBy", "links", "note", "archived"]);
const EVENTS = Object.freeze(["created", "changed", "removed"]);
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// A device keeps its own files for this many months and removes older ones at the start of a session.
const KEEP_MONTHS = 24;
// A recorded description longer than this is stored as its digest: readers only compare it.
const TEXT_LIMIT = 240, TEXT_DIGEST = /^sha256:[0-9a-f]{64}$/;
const textDigest = text => `sha256:${createHash("sha256").update(text).digest("hex")}`;
// The recorded form of a text: itself when short (or already a digest), else its digest.
const recordedText = text => typeof text === "string" && text.length > TEXT_LIMIT && !TEXT_DIGEST.test(text) ? textDigest(text) : text;
const plain = value => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const clone = value => JSON.parse(JSON.stringify(value));
const empty = value => value === undefined || value === null || value === "" || value === false || (Array.isArray(value) && !value.length);
// Key-order independent JSON, so equal projections compare equal.
function stable(value) {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (plain(value)) return `{${Object.keys(value).filter(key => value[key] !== undefined).sort().map(key => `${JSON.stringify(key)}:${stable(value[key])}`).join(",")}}`;
  return JSON.stringify(value) ?? "null";
}
function isoTime(value) {
  try { return typeof value === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value) && new Date(value).toISOString() === value; }
  catch { return false; }
}
// The recorded fields of an index record: its values of RECORDED that are not empty, and `path`, the note that holds it.
// A checkbox's `note` is its own note, so it is left out.
function observedItem(record) {
  if (!plain(record) || !plain(record.values)) return null;
  const item = {};
  for (const key of RECORDED) if (!empty(record.values[key])) item[key] = key === "description" ? recordedText(record.values[key]) : record.values[key];
  const path = record.source?.path;
  if (typeof path === "string" && path) { item.path = path; if (item.note === path) delete item.note; }
  return item;
}
// What changed between two recorded items: [before, after], each with only the fields whose values differ.
function changedPair(before, after) {
  const left = {}, right = {};
  for (const key of new Set([...Object.keys(before || {}), ...Object.keys(after || {})])) {
    if (stable(before?.[key]) === stable(after?.[key])) continue;
    if (before?.[key] !== undefined) left[key] = before[key];
    if (after?.[key] !== undefined) right[key] = after[key];
  }
  return [left, right];
}
// The change a line records, for telling two lines of the same change apart from different ones.
const changeKey = line => stable([line?.event ?? null, line?.before ?? null, line?.after ?? null]);
function validLine(value) {
  return plain(value) && value.v === 1 && isoTime(value.at) && typeof value.id === "string" && ID.test(value.id) && EVENTS.includes(value.event)
    && (value.before === undefined || plain(value.before)) && (value.after === undefined || plain(value.after));
}
// A line as readers get it: only the fields of the format.
const lineOf = value => ({ v: 1, at: value.at, id: value.id, event: value.event, ...(value.before ? { before: clone(value.before) } : {}), ...(value.after ? { after: clone(value.after) } : {}) });

class HistoryStore {
  // `device()` names this device (null when it has no ID: nothing is written then); `logger` records slow reads.
  constructor(adapter, { device = () => null, logger = null } = {}) {
    this.adapter = adapter; this.device = device; this.logger = logger;
    // Lines of every file read, by path: { stamp, lines }; the files of the history folder, listed once until a vault
    // event in the folder says it changed (invalidate).
    this.files = new Map(); this.listing = null; this.lock = Promise.resolve();
  }
  invalidate() { this.listing = null; }
  // Forgets everything read, so the next reader reads every file again.
  reset() { this.files.clear(); this.listing = null; }
  // Reads and appends take turns, so a reader never sees half of an append of this device.
  locked(operation) { const run = this.lock.then(operation); this.lock = run.catch(() => {}); return run; }
  async ensureFolder(folder) {
    let prefix = "";
    for (const part of folder.split("/")) {
      prefix = prefix ? `${prefix}/${part}` : part;
      if (await this.adapter.exists(prefix)) continue;
      try { await this.adapter.mkdir(prefix); } catch (error) { if (!await this.adapter.exists(prefix)) throw error; }
    }
  }
  // Every device's file of every month, sorted by path.
  async list() {
    if (this.listing) return this.listing;
    const adapter = this.adapter, root = place("history"), found = [];
    if (await adapter.exists(root)) {
      for (const folder of (await adapter.list(root)).folders) {
        if (!monthFolder(folder.slice(folder.lastIndexOf("/") + 1))) continue;
        for (const file of (await adapter.list(folder)).files) if (deviceFileOf("history", file)) found.push(file);
      }
    }
    return (this.listing = found.sort());
  }
  // One file's valid lines, read again only when its size or time changed. A line that does not parse (cut short by a
  // crash, or edited by hand) is skipped.
  async readFile(path) {
    let stat = null;
    try { stat = typeof this.adapter.stat === "function" ? await this.adapter.stat(path) : null; } catch { stat = null; }
    const stamp = stat ? `${stat.size}:${stat.mtime}` : null, cached = this.files.get(path);
    if (cached && stamp && cached.stamp === stamp) return cached.lines;
    let text;
    try { assertPhysicalPath(this.adapter.getBasePath?.(), path); text = await this.adapter.read(path); }
    catch (error) { if (!await this.adapter.exists(path)) { this.files.delete(path); return []; } throw error; }
    const lines = [];
    for (const row of text.split("\n")) {
      if (!row.trim()) continue;
      let value; try { value = JSON.parse(row); } catch { continue; }
      if (validLine(value)) lines.push(lineOf(value));
    }
    this.files.set(path, { stamp, lines });
    return lines;
  }
  // Every line of every device, oldest first; lines of one instant in the order of their files and rows.
  async all() {
    const files = await this.list(), span = files.length ? this.logger?.span?.("history.read") : null, result = [];
    for (const [order, path] of files.entries()) (await this.readFile(path)).forEach((line, row) => result.push({ line, order, row }));
    span?.end?.({ files: files.length, lines: result.length });
    return result.sort((a, b) => compare(a.line.at, b.line.at) || a.order - b.order || a.row - b.row).map(item => item.line);
  }
  // Appends `lines` ({ v, at, id, event, before?, after? }) to this device's files, each to the file of its month.
  append(lines) {
    return this.locked(async () => {
      const device = this.device?.();
      if (!device) throw new Error("This device has no Orbit device ID, so its task history is not written.");
      const byFile = new Map();
      for (const line of lines) {
        if (!validLine(line)) throw new Error("Invalid task history line.");
        const path = deviceFile("history", device, line.at);
        if (!byFile.has(path)) byFile.set(path, []);
        byFile.get(path).push(line);
      }
      for (const [path, group] of byFile) {
        const text = group.map(line => `${JSON.stringify(lineOf(line))}\n`).join("");
        assertPhysicalPath(this.adapter.getBasePath?.(), path);
        await this.ensureFolder(path.slice(0, path.lastIndexOf("/")));
        if (!await this.adapter.exists(path)) await this.adapter.write(path, text);
        else if (typeof this.adapter.append === "function") await this.adapter.append(path, text);
        else await this.adapter.write(path, `${await this.adapter.read(path)}${text}`);
        this.files.delete(path);
        if (this.listing && !this.listing.includes(path)) this.listing = [...this.listing, path].sort();
      }
    });
  }
  // The lines about task `id` (every task when empty), newest first, at most `limit`. One change that two devices
  // recorded shows once: a line equal to the line before it for the same task is left out.
  query(id = "", limit = 50) {
    return this.locked(async () => {
      const kept = [], last = new Map();
      for (const line of await this.all()) {
        if (id && line.id !== id) continue;
        const key = changeKey(line);
        if (last.get(line.id) === key) continue;
        last.set(line.id, key); kept.push(line);
      }
      return kept.reverse().slice(0, limit).map(clone);
    });
  }
  // The newest line of each of `ids`, of any device: a Map of id → line.
  latest(ids) {
    return this.locked(async () => {
      const wanted = new Set(ids), found = new Map();
      for (const line of await this.all()) if (wanted.has(line.id)) found.set(line.id, line);
      return new Map([...found].map(([id, line]) => [id, clone(line)]));
    });
  }
  // The time (`at`) of the newest line of each of `ids`: a Map of id → at.
  touched(ids) {
    return this.locked(async () => {
      const wanted = new Set(ids), found = new Map();
      for (const line of await this.all()) if (wanted.has(line.id)) found.set(line.id, line.at);
      return found;
    });
  }
  // Removes this device's files of months older than KEEP_MONTHS, and a month folder that is empty afterwards. The
  // files of the person's other devices are theirs to remove. Resolves with the number of files removed.
  prune(now = new Date()) {
    return this.locked(async () => {
      const device = this.device?.();
      if (!device) return 0;
      const first = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - KEEP_MONTHS, 1)).toISOString().slice(0, 7);
      let removed = 0;
      for (const path of [...await this.list()]) {
        const file = deviceFileOf("history", path);
        if (!file || file.device !== device || file.month >= first) continue;
        assertPhysicalPath(this.adapter.getBasePath?.(), path);
        await this.adapter.remove(path);
        this.files.delete(path); removed++;
        const folder = path.slice(0, path.lastIndexOf("/"));
        try { const rest = await this.adapter.list(folder); if (!rest.files.length && !rest.folders.length) await this.adapter.rmdir(folder, true); }
        catch { /* The folder stays; nothing reads an empty one. */ }
      }
      if (removed) this.listing = null;
      return removed;
    });
  }
  dispose() { this.reset(); return Promise.resolve(); }
}
module.exports = { HistoryStore, RECORDED, EVENTS, observedItem, changedPair, changeKey, stable, recordedText, validLine };
