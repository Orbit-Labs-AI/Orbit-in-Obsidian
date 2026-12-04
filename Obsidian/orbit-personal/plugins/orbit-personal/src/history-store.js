"use strict";
const { createHash } = require("node:crypto");
const { place, deviceFile, deviceFileOf, monthFolder, ensureFolder } = require("../../../core/store-layout");
const { assertPhysicalPath } = require("../../../../orbit-core/markdown/markdown");

const RECORDED = Object.freeze(["title", "description", "status", "priority", "due", "labels", "project", "cycle", "parentId", "related", "blockedBy",
  "links", "note", "archived"]);
const EVENTS = Object.freeze(["created", "changed", "removed"]);
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const TEXT_LIMIT = 240, TEXT_DIGEST = /^sha256:[0-9a-f]{64}$/;
const recordedText = text => typeof text === "string" && text.length > TEXT_LIMIT && !TEXT_DIGEST.test(text) ? `sha256:${createHash("sha256").update(text).digest("hex")}` : text;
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
  if (typeof p === "string" && p) { item.path = p; if (item.note === p) delete item.note; }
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
    Object.assign(this, { adapter, device, logger, files: new Map(), listing: null, lock: Promise.resolve() });
  }
  invalidate() { this.listing = null; }
  reset() { this.files.clear(); this.listing = null; }
  locked(op) { const run = this.lock.then(op); this.lock = run.catch(() => {}); return run; }
  async list() {
    if (this.listing) return this.listing;
    const adapter = this.adapter, root = place("history"), found = [];
    if (await adapter.exists(root)) {
      for (const folder of (await adapter.list(root)).folders || []) {
        if (!monthFolder(folder.slice(folder.lastIndexOf("/") + 1))) continue;
        for (const f of (await adapter.list(folder)).files || []) if (deviceFileOf("history", f)) found.push(f);
      }
    }
    return (this.listing = found.sort());
  }
  async readFile(p) {
    let stat = null;
    try { stat = await this.adapter.stat?.(p); } catch {}
    const stamp = stat ? `${stat.size}:${stat.mtime}` : null, cached = this.files.get(p);
    if (cached && stamp && cached.stamp === stamp) return cached.lines;
    assertPhysicalPath(this.adapter.getBasePath?.(), p);
    const text = await this.adapter.read(p).catch(() => "");
    const lines = [];
    for (const row of text.split("\n")) {
      if (!row.trim()) continue;
      try { const v = JSON.parse(row); if (validLine(v)) lines.push(v); } catch {}
    }
    this.files.set(p, { stamp, lines });
    return lines;
  }
  append(lines) {
    return this.locked(async () => {
      const device = this.device?.();
      if (!device) return;
      const byFile = new Map();
      for (const l of lines) {
        if (!validLine(l)) continue;
        const p = deviceFile("history", device, l.at);
        if (!byFile.has(p)) byFile.set(p, []);
        byFile.get(p).push(l);
      }
      for (const [p, group] of byFile) {
        const text = group.map(l => `${JSON.stringify(l)}\n`).join("");
        assertPhysicalPath(this.adapter.getBasePath?.(), p);
        await ensureFolder({ adapter: this.adapter }, p.slice(0, p.lastIndexOf("/")));
        if (!await this.adapter.exists(p)) await this.adapter.write(p, text);
        else if (typeof this.adapter.append === "function") await this.adapter.append(p, text);
        else await this.adapter.write(p, `${await this.adapter.read(p)}${text}`);
        this.files.delete(p);
        if (this.listing && !this.listing.includes(p)) this.listing = [...this.listing, p].sort();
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
      return out.sort((a, b) => compareIso(b.at, a.at)).slice(0, limit);
    });
  }
  dispose() { this.reset(); return Promise.resolve(); }
}
module.exports = { HistoryStore, RECORDED, EVENTS, observedItem, changedPair, stable, recordedText, validLine };
