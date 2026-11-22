"use strict";
const { createHash } = require("node:crypto");
const { gitIgnores } = require("../orbit-core/node/git-ignores");
const { validLogin } = require("../orbit-core/runtime/login");
const { assertPhysicalPath } = require("./markdown");
const { observedItem, changedPair, stable, entryOf, packChunks, PACK_LIMITS } = require("./history-store");
const { t } = require("../orbit-core/runtime/i18n");

const OBSERVATIONS = new Set(["source-observation", "initial-index"]);
const HOUR_MS = 3600000, READ_BATCH = 16;
const plain = value => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const digest = text => createHash("sha256").update(text).digest("hex");
function sideOf(list) {
  if (list === undefined) return new Map();
  if (!Array.isArray(list)) return null;
  const items = new Map();
  for (const item of list) {
    if (!plain(item) || typeof item.id !== "string" || !item.id || items.has(item.id)) return null;
    items.set(item.id, item);
  }
  return items;
}
function compactRecord(record) {
  if (!plain(record) || typeof record.action !== "string") return record;
  if (/-intent$/.test(record.action) && plain(record.before)) { const { before: _before, ...rest } = record; return rest; }
  if (!OBSERVATIONS.has(record.action) || (record.before === undefined && record.after === undefined)) return record;
  const before = sideOf(record.before), after = sideOf(record.after);
  if (!before || !after) return record;
  const left = [], right = []; let pairs = false;
  for (const id of new Set([...before.keys(), ...after.keys()])) {
    const old = before.has(id) ? observedItem(before.get(id)) : null, next = after.has(id) ? observedItem(after.get(id)) : null;
    if (old && next) {
      const [l, r] = changedPair(old, next);
      if (Object.keys(l).length === 1 && Object.keys(r).length === 1) continue;
      left.push(l); right.push(r); pairs = true;
    } else if (old) left.push(old); else right.push(next);
  }
  const compact = { ...record, before: left, after: right };
  if (pairs) compact.changes = "fields";
  return stable(compact) === stable(record) ? record : compact;
}
function compactedFrom(copy, original) {
  if (stable(copy) === stable(original)) return true;
  try {
    const full = compactRecord(original);
    if (stable(copy) === stable(full)) return true;
    if (!plain(copy) || !OBSERVATIONS.has(full.action) || !Array.isArray(copy.before) || !Array.isArray(copy.after) || !Array.isArray(full.before) || !Array.isArray(full.after)) return false;
    const { before: fullBefore, after: fullAfter, ...head } = full, { before: copyBefore, after: copyAfter, ...copyHead } = copy;
    const within = (items, list) => { const known = new Set(list.map(stable)); return items.every(item => known.has(stable(item))); };
    return stable(head) === stable(copyHead) && within(copyBefore, fullBefore) && within(copyAfter, fullAfter);
  } catch { return false; }
}
const itemless = record => OBSERVATIONS.has(record.action) && Array.isArray(record.before) && Array.isArray(record.after) && !record.before.length && !record.after.length;
function dropDuplicates(records, counts) {
  const seen = new Map(), kept = [];
  for (const record of records) {
    if (!OBSERVATIONS.has(record.action) || !Array.isArray(record.before) || !Array.isArray(record.after)) { kept.push(record); continue; }
    const at = Date.parse(record.at), before = sideOf(record.before), after = sideOf(record.after);
    if (!before || !after || !Number.isFinite(at)) { kept.push(record); continue; }
    const gone = new Set();
    for (const id of new Set([...before.keys(), ...after.keys()])) {
      const key = `${id}\0${stable([before.get(id) ?? null, after.get(id) ?? null])}`, earlier = seen.get(key);
      if (earlier !== undefined && at - earlier <= HOUR_MS) gone.add(id); else seen.set(key, at);
    }
    if (!gone.size) { kept.push(record); continue; }
    counts.duplicateItems += gone.size;
    const next = { ...record, before: record.before.filter(item => !gone.has(item.id)), after: record.after.filter(item => !gone.has(item.id)) };
    if (itemless(next)) counts.duplicate++; else kept.push(next);
  }
  return kept;
}
function compactHistory(store, { dryRun = false, now = Date.now(), prepare = async () => {}, check = async () => {}, limits = PACK_LIMITS,
  ignored = paths => gitIgnores(store.adapter.getBasePath?.(), paths) } = {}) {
  return store.locked(async () => {
    const summary = { dryRun: Boolean(dryRun), records: { loose: 0, kept: 0, rewritten: 0, unchanged: 0, empty: 0, duplicate: 0, duplicateItems: 0, skipped: 0 }, bytes: { before: 0, after: 0 }, packs: [], removed: 0 };
    const span = store.logger?.span?.("history.compact");
    try {
      await store.refresh();
      const files = [...store.loose].filter(([, entry]) => entry).map(([file]) => file);
      summary.records.skipped = store.loose.size - files.length;
      const packed = new Map();
      for (const pack of store.packs.values()) if (pack) pack.entries.forEach((entry, index) => { if (!packed.has(entry.id)) packed.set(entry.id, { pack, index }); });
      const plans = [];
      for (let start = 0; start < files.length; start += READ_BATCH) await Promise.all(files.slice(start, start + READ_BATCH).map(async file => {
        const read = await store.readLooseSized(file);
        if (!read) { if (read === null) summary.records.skipped++; return; }
        const { record, bytes } = read, compact = compactRecord(record);
        plans.push({ file, id: record.id, at: record.at, bytes, compact, digest: digest(stable(compact)), changed: compact !== record });
      }));
      plans.sort((a, b) => compare(a.at, b.at) || compare(a.id, b.id));
      summary.records.loose = plans.length;
      for (const plan of plans) summary.bytes.before += plan.bytes;
      const live = plans.filter(plan => !packed.has(plan.id) && !itemless(plan.compact));
      summary.records.empty = plans.filter(plan => !packed.has(plan.id) && itemless(plan.compact)).length;
      const kept = new Map(dropDuplicates(live.map(plan => plan.compact), summary.records).map(record => [record.id, record]));
      for (const plan of live) {
        const final = kept.get(plan.id);
        if (!final) continue;
        summary.records.kept++;
        if (plan.changed || final !== plan.compact) summary.records.rewritten++; else summary.records.unchanged++;
      }
      const byObserver = new Map();
      for (const record of kept.values()) { if (!byObserver.has(record.observedBy)) byObserver.set(record.observedBy, []); byObserver.get(record.observedBy).push(record); }
      const chunks = [], oversized = [];
      for (const [observer, records] of [...byObserver].sort(([a], [b]) => compare(a, b))) {
        if (!validLogin(observer)) throw new Error("A history record names an invalid observer; nothing was compacted.");
        for (const chunk of packChunks(records, observer, limits, oversized)) chunks.push({ observer, records: chunk });
      }
      const loose = new Set(oversized);
      summary.records.skipped += loose.size; summary.records.kept -= loose.size;
      if (dryRun) {
        for (const { observer, records } of chunks) {
          const body = Buffer.byteLength(`${JSON.stringify({ schema: 1, id: "00000000-0000-4000-8000-000000000000", observer, at: new Date(now).toISOString(), records })}\n`);
          const index = Buffer.byteLength(`${JSON.stringify({ schema: 1, id: "00000000-0000-4000-8000-000000000000", observer, at: new Date(now).toISOString(), entries: records.map(entryOf), count: records.length, bytes: body })}\n`);
          summary.bytes.after += body + index;
        }
        for (const plan of plans) if (loose.has(plan.id)) summary.bytes.after += plan.bytes;
        summary.packs = chunks.map(() => "");
        return summary;
      }
      if (!plans.length) return summary;
      await prepare(); await check();
      let guarded = false;
      const guard = async pack => {
        if (guarded) return;
        if (await ignored([pack.file, pack.body]) === true) throw new Error(t("Git ignores the history pack folder {path}, so packing stopped before removing anything. Remove the ignore rule so packs reach the team.", { path: `${pack.file.slice(0, pack.file.lastIndexOf("/"))}/` }));
        guarded = true;
      };
      const stored = new Map();
      for (const { observer, records } of chunks) {
        await check();
        const written = await store.writePack(observer, records, new Date(now).toISOString());
        await guard(written.pack);
        summary.packs.push(written.pack.id);
        summary.bytes.after += written.pack.bytes + Buffer.byteLength(await store.read(written.pack.file));
        for (const record of written.records) stored.set(record.id, record);
      }
      for (const plan of plans) {
        if (loose.has(plan.id)) { summary.bytes.after += plan.bytes; continue; }
        await check();
        const current = await store.readLoose(plan.file);
        if (current === undefined) { store.loose.delete(plan.file); continue; }
        if (!current || digest(stable(compactRecord(current))) !== plan.digest) throw new Error(`History record ${plan.file} changed while it was compacted; the remaining loose files are kept.`);
        const earlier = packed.get(plan.id);
        if (earlier) {
          const copy = await store.copy(earlier);
          if (!copy || !compactedFrom(copy, current)) throw new Error(`History record ${plan.file} differs from its packed copy; both are kept for review.`);
          await guard(earlier.pack);
        } else if (kept.has(plan.id) && stable(stored.get(plan.id)) !== stable(kept.get(plan.id))) throw new Error(`History record ${plan.file} is missing from the new packs; the remaining loose files are kept.`);
        assertPhysicalPath(store.adapter.getBasePath?.(), plan.file);
        await store.adapter.remove(plan.file); store.loose.delete(plan.file); summary.removed++;
      }
      store.saveCacheSoon();
      return summary;
    } finally {
      span?.end({ dryRun: summary.dryRun, loose: summary.records.loose, kept: summary.records.kept, removed: summary.removed, packs: summary.packs.length, before: summary.bytes.before, after: summary.bytes.after });
    }
  });
}
module.exports = { compactRecord, compactedFrom, dropDuplicates, compactHistory };
