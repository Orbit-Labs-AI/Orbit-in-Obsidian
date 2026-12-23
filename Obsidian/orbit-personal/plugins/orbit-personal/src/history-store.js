"use strict";
const { createHash } = require("node:crypto");
const { place, deviceFile, deviceFileOf, monthFolder } = require("../../../core/store-layout");
const { assertPhysicalPath } = require("../../../../orbit-core/markdown/markdown");
const { fileText, isAbsent } = require("../../../../orbit-core/storage/absent");
const { storeRetry } = require("../../../../orbit-core/storage/store-retry");
const { appendLines, parseLines } = require("./device-lines");

const RECORDED = Object.freeze(["title", "description", "status", "priority", "due", "labels", "project", "cycle", "parentId", "related", "blockedBy",
  "links", "note", "archived"]);
const EVENTS = Object.freeze(["created", "changed", "removed"]);
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const KEEP_MONTHS = 24, WAITING_MAX = 1000;
const TEXT_LIMIT = 240, TEXT_DIGEST = /^sha256:[0-9a-f]{64}$/;
const recordedText = text => typeof text === "string" && text.length > TEXT_LIMIT && !TEXT_DIGEST.test(text) ? `sha256:${createHash("sha256").update(text).digest("hex")}` : text;
const monthsBefore = (month, count) => { const [year, index] = month.split("-").map(Number); return new Date(Date.UTC(year, index - 1 - count, 1)).toISOString().slice(0, 7); };
const plain = v => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const empty = v => v === undefined || v === null || v === "" || v === false || (Array.isArray(v) && !v.length);
const compareIso = (a, b) => (Date.parse(a) - Date.parse(b)) || (a < b ? -1 : a > b ? 1 : 0);
const stable = v => Array.isArray(v) ? `[${v.map(stable).join(",")}]` : plain(v)
  ? `{${Object.keys(v).filter(k => v[k] !== undefined).sort().map(k => `${JSON.stringify(k)}:${stable(v[k])}`).join(",")}}` : (JSON.stringify(v) ?? "null");
const validLine = v => plain(v) && v.v === 1 && typeof v.at === "string" && Number.isFinite(Date.parse(v.at)) && ID.test(v.id || "") && EVENTS.includes(v.event);

function observedItem(record) {
  if (!plain(record?.values)) return null;
  const item = {};
  for (const k of RECORDED) if (!empty(record.values[k])) item[k] = k === "description" ? recordedText(record.values[k]) : record.values[k];
  const p = record.source?.path;
  if (typeof p === "string" && p.endsWith(".md")) { item.path = p; if (item.note === p) delete item.note; }
  return item;
}
function changedPair(before, after) {
  const left = {}, right = {};
  for (const k of new Set([...Object.keys(before || {}), ...Object.keys(after || {})])) {
    if (stable(before?.[k]) === stable(after?.[k])) continue;
    if (before?.[k] !== undefined) left[k] = before[k];
    if (after?.[k] !== undefined) right[k] = after[k];
  }
  return [left, right];
}

class HistoryStore {
  constructor(adapter, { device = () => null, logger = null } = {}) {
    Object.assign(this, { adapter, device, logger, files: new Map(), waiting: [], lock: Promise.resolve(), retry: storeRetry(() => this.flush().catch(() => {})) });
  }
  reset() { this.files.clear(); }
  locked(op) { const run = this.lock.then(op); this.lock = run.catch(() => {}); return run; }
  async list() {
    const adapter = this.adapter, root = place("history"), found = [];
    if (!await isAbsent(adapter, root)) {
      for (const folder of (await adapter.list(root)).folders || []) {
        if (!monthFolder(folder.slice(folder.lastIndexOf("/") + 1))) continue;
        for (const f of (await adapter.list(folder)).files || []) if (deviceFileOf("history", f)) found.push(f);
      }
    }
    return found.sort();
  }
  async readFile(p) {
    let stat = null;
    try { stat = await this.adapter.stat?.(p); } catch {}
    const stamp = stat ? `${stat.size}:${stat.mtime}` : null, cached = this.files.get(p);
    if (cached && stamp && cached.stamp === stamp) return cached.lines;
    assertPhysicalPath(this.adapter.getBasePath?.(), p);
    let text;
    try { text = await fileText(this.adapter, p); }
    catch (error) {
      this.logger?.warn?.("history.read-failed", { error: error?.code || error?.name });
      return cached?.lines || [];
    }
    if (text === null) { this.files.delete(p); return []; }
    const { lines } = parseLines(text, validLine);
    this.files.set(p, { stamp, lines });
    return lines;
  }
  append(lines) {
    this.waiting = [...this.waiting, ...lines.filter(validLine)].slice(-WAITING_MAX);
    return this.flush();
  }
  flush() {
    return this.locked(async () => {
      const device = this.device?.(), byFile = new Map();
      if (!device) { this.waiting = []; return; }
      for (const line of this.waiting) {
        const p = deviceFile("history", device, line.at);
        byFile.set(p, [...(byFile.get(p) || []), line]);
      }
      try {
        for (const [p, group] of byFile) {
          assertPhysicalPath(this.adapter.getBasePath?.(), p);
          await appendLines({ adapter: this.adapter }, p, group.map(line => `${JSON.stringify(line)}\n`).join(""));
          this.waiting = this.waiting.filter(line => !group.includes(line));
          this.files.delete(p);
        }
        this.retry.reset();
      } catch (error) { this.retry.schedule(); throw error; }
    });
  }
  prune() {
    return this.locked(async () => {
      const device = this.device?.(), files = (await this.list()).map(path => ({ path, ...deviceFileOf("history", path) }));
      const now = new Date().toISOString().slice(0, 7), [former, newest] = [...new Set(files.map(file => file.month))].filter(month => month <= now).slice(-2);
      if (!device || !newest || former !== monthsBefore(newest, 1)) return;
      const oldest = monthsBefore(newest, KEEP_MONTHS);
      for (const file of files) if (file.device === device && file.month < oldest) {
        await this.adapter.remove(file.path);
        this.files.delete(file.path);
      }
    });
  }
  query(id = "", limit = 50) {
    return this.locked(async () => {
      const files = await this.list(), byMonth = new Map(), out = [];
      for (const f of files) {
        const m = f.slice(0, f.lastIndexOf("/"));
        if (!byMonth.has(m)) byMonth.set(m, []);
        byMonth.get(m).push(f);
      }
      for (const month of [...byMonth.keys()].sort().reverse()) {
        for (const f of byMonth.get(month)) {
          for (const line of await this.readFile(f)) if (!id || line.id === id) out.push(line);
        }
        if (out.length >= limit) break;
      }
      return out.reverse().sort((a, b) => compareIso(b.at, a.at)).slice(0, limit);
    });
  }
  dispose() { this.retry.reset(); this.reset(); return this.lock; }
}
module.exports = { HistoryStore, RECORDED, EVENTS, observedItem, changedPair, stable, recordedText, validLine };
