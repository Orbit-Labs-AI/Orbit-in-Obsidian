"use strict";
const { createHash } = require("node:crypto");
const { place, deviceFile, deviceFileOf, monthFolder } = require("../../../core/store-layout");
const { assertPhysicalPath } = require("../../../../orbit-core/markdown/markdown");

const RECORDED = Object.freeze(["title", "description", "status", "priority", "due", "labels", "project", "cycle", "parentId", "related", "blockedBy", "links", "note", "archived"]);
const EVENTS = Object.freeze(["created", "changed", "removed"]);
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const KEEP_MONTHS = 24;
const TEXT_LIMIT = 240, TEXT_DIGEST = /^sha256:[0-9a-f]{64}$/;
const textDigest = text => `sha256:${createHash("sha256").update(text).digest("hex")}`;
const recordedText = text => typeof text === "string" && text.length > TEXT_LIMIT && !TEXT_DIGEST.test(text) ? textDigest(text) : text;
const plain = value => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const clone = value => JSON.parse(JSON.stringify(value));
const empty = value => value === undefined || value === null || value === "" || value === false || (Array.isArray(value) && !value.length);
function stable(value) {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (plain(value)) return `{${Object.keys(value).filter(key => value[key] !== undefined).sort().map(key => `${JSON.stringify(key)}:${stable(value[key])}`).join(",")}}`;
  return JSON.stringify(value) ?? "null";
}
function isoTime(value) {
  try { return typeof value === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value) && new Date(value).toISOString() === value; }
  catch { return false; }
}
function observedItem(record) {
  if (!plain(record) || !plain(record.values)) return null;
  const item = {};
  for (const key of RECORDED) if (!empty(record.values[key])) item[key] = key === "description" ? recordedText(record.values[key]) : record.values[key];
  const path = record.source?.path;
  if (typeof path === "string" && path) { item.path = path; if (item.note === path) delete item.note; }
  return item;
}
function changedPair(before, after) {
  const left = {}, right = {};
  for (const key of new Set([...Object.keys(before || {}), ...Object.keys(after || {})])) {
    if (stable(before?.[key]) === stable(after?.[key])) continue;
    if (before?.[key] !== undefined) left[key] = before[key];
    if (after?.[key] !== undefined) right[key] = after[key];
  }
  return [left, right];
}
const changeKey = line => stable([line?.event ?? null, line?.before ?? null, line?.after ?? null]);
function validLine(value) {
  return plain(value) && value.v === 1 && isoTime(value.at) && typeof value.id === "string" && ID.test(value.id) && EVENTS.includes(value.event)
    && (value.before === undefined || plain(value.before)) && (value.after === undefined || plain(value.after));
}
const lineOf = value => ({ v: 1, at: value.at, id: value.id, event: value.event, ...(value.before ? { before: clone(value.before) } : {}), ...(value.after ? { after: clone(value.after) } : {}) });

class HistoryStore {
  constructor(adapter, { device = () => null, logger = null } = {}) {
    this.adapter = adapter; this.device = device; this.logger = logger;
    this.files = new Map(); this.listing = null; this.lock = Promise.resolve();
  }
  invalidate() { this.listing = null; }
  reset() { this.files.clear(); this.listing = null; }
  locked(operation) { const run = this.lock.then(operation); this.lock = run.catch(() => {}); return run; }
  async ensureFolder(folder) {
    let prefix = "";
    for (const part of folder.split("/")) {
      prefix = prefix ? `${prefix}/${part}` : part;
      if (await this.adapter.exists(prefix)) continue;
      try { await this.adapter.mkdir(prefix); } catch (error) { if (!await this.adapter.exists(prefix)) throw error; }
    }
  }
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
  async all() {
    const files = await this.list(), span = files.length ? this.logger?.span?.("history.read") : null, result = [];
    for (const [order, path] of files.entries()) (await this.readFile(path)).forEach((line, row) => result.push({ line, order, row }));
    span?.end?.({ files: files.length, lines: result.length });
    return result.sort((a, b) => compare(a.line.at, b.line.at) || a.order - b.order || a.row - b.row).map(item => item.line);
  }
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
  latest(ids) {
    return this.locked(async () => {
      const wanted = new Set(ids), found = new Map();
      for (const line of await this.all()) if (wanted.has(line.id)) found.set(line.id, line);
      return new Map([...found].map(([id, line]) => [id, clone(line)]));
    });
  }
  touched(ids) {
    return this.locked(async () => {
      const wanted = new Set(ids), found = new Map();
      for (const line of await this.all()) if (wanted.has(line.id)) found.set(line.id, line.at);
      return found;
    });
  }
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
        catch {}
      }
      if (removed) this.listing = null;
      return removed;
    });
  }
  dispose() { this.reset(); return Promise.resolve(); }
}
module.exports = { HistoryStore, RECORDED, EVENTS, observedItem, changedPair, changeKey, stable, recordedText, validLine };
