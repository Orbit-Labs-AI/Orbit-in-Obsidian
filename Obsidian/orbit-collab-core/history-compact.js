"use strict";
const { createHash } = require("node:crypto");
const { gitIgnores } = require("../orbit-core/node/git-ignores");
const { validLogin } = require("../orbit-core/runtime/login");
const { assertPhysicalPath } = require("./markdown");
const { observedItem, changedPair, stable, entryOf, packChunks, PACK_LIMITS } = require("./history-store");
const { t } = require("../orbit-core/runtime/i18n");

const OBSERVATIONS = new Set(["source-observation", "initial-index"]);
const HOUR_MS = 36e5, READ_BATCH = 64;
const plain = v => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
let _docAst = null;
const cmpTime = (a, b) => (_docAst ||= require("../orbit-core/markdown/doc-ast")).compareIsoTime(a, b);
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
  if (/-intent$/.test(record.action) && plain(record.before)) { const { before: _, ...rest } = record; return rest; }
  if (!OBSERVATIONS.has(record.action) || (record.before === undefined && record.after === undefined)) return record;
  const before = sideOf(record.before), after = sideOf(record.after);
  if (!before || !after) return record;
  const left = [], right = [];
  let pairs = false, changed = false;
  for (const id of new Set([...before.keys(), ...after.keys()])) {
    const rawOld = before.has(id) ? before.get(id) : null, rawNext = after.has(id) ? after.get(id) : null;
    const old = rawOld ? observedItem(rawOld) : null, next = rawNext ? observedItem(rawNext) : null;
    if (old && next) {
      const [l, r] = changedPair(old, next);
      if (Object.keys(l).length === 1 && Object.keys(r).length === 1) { changed = true; continue; }
      left.push(l); right.push(r); pairs = true;
      if (!changed && (Object.keys(l).length !== Object.keys(rawOld).length || Object.keys(r).length !== Object.keys(rawNext).length)) changed = true;
    } else if (old) {
      left.push(old);
      if (!changed && old !== rawOld && Object.keys(old).length !== Object.keys(rawOld).length) changed = true;
    } else {
      right.push(next);
      if (!changed && next !== rawNext && Object.keys(next).length !== Object.keys(rawNext).length) changed = true;
    }
  }
  if (pairs && record.changes !== "fields") changed = true;
  const compact = { ...record, before: left, after: right };
  if (pairs) compact.changes = "fields";
  if (changed) return compact;
  return stable(compact) === stable(record) ? record : compact;
}

function compactedFrom(copy, original) {
  if (stable(copy) === stable(original)) return true;
  try {
    const full = compactRecord(original);
    if (stable(copy) === stable(full)) return true;
    if (!plain(copy) || !OBSERVATIONS.has(full.action) || !Array.isArray(copy.before) || !Array.isArray(copy.after) || !Array.isArray(full.before) || !Array.isArray(full.after)) return false;
    const { before: fb, after: fa, ...head } = full, { before: cb, after: ca, ...ch } = copy;
    const withinSet = (items, list) => { const known = new Set(list.map(stable)); return items.every(i => known.has(stable(i))); };
    return stable(head) === stable(ch) && withinSet(cb, fb) && withinSet(ca, fa);
  } catch { return false; }
}

const itemless = r => OBSERVATIONS.has(r.action) && Array.isArray(r.before) && Array.isArray(r.after) && !r.before.length && !r.after.length;

const byTime = (a, b) => cmpTime(a.at, b.at) || cmp(a.id, b.id);

function dropDuplicates(records, counts, packed = []) {
  const seen = new Map(), kept = [], between = [];
  const forget = entry => {
    if (entry.taskId) seen.delete(entry.taskId);
    for (const id of entry.items) seen.delete(id);
  };
  if (records.length > 1) for (const { pack, index } of packed) {
    const entry = pack.entries[index];
    if (byTime(records[0], entry) < 0 && byTime(entry, records.at(-1)) < 0) between.push(entry);
  }
  between.sort(byTime);
  let nextPack = 0;
  for (const r of records) {
    while (nextPack < between.length && byTime(between[nextPack], r) < 0) forget(between[nextPack++]);
    if (!OBSERVATIONS.has(r.action) || !Array.isArray(r.before) || !Array.isArray(r.after)) { forget(entryOf(r)); kept.push(r); continue; }
    const at = Date.parse(r.at), before = sideOf(r.before), after = sideOf(r.after);
    if (!before || !after || !Number.isFinite(at)) { forget(entryOf(r)); kept.push(r); continue; }
    const gone = new Set();
    for (const id of new Set([...before.keys(), ...after.keys()])) {
      const change = stable([before.get(id) ?? null, after.get(id) ?? null]), prev = seen.get(id);
      if (prev?.change === change && at - prev.at <= HOUR_MS) gone.add(id); else seen.set(id, { change, at });
    }
    if (!gone.size) { kept.push(r); continue; }
    counts.duplicateItems += gone.size;
    const next = { ...r, before: r.before.filter(i => !gone.has(i.id)), after: r.after.filter(i => !gone.has(i.id)) };
    if (itemless(next)) counts.duplicate++; else kept.push(next);
  }
  return kept;
}

function compactHistory(store, { dryRun = false, now = Date.now(), prepare = async () => {}, check = async () => {}, limits = PACK_LIMITS,
  ignored = list => gitIgnores(store.adapter.getBasePath?.(), list) } = {}) {
  return store.locked(async () => {
    const summary = { dryRun: Boolean(dryRun), records: { loose: 0, kept: 0, rewritten: 0, unchanged: 0, empty: 0, duplicate: 0, duplicateItems: 0, skipped: 0 }, bytes: { before: 0, after: 0 }, packs: [], removed: 0 };
    const span = store.logger?.span?.("history.compact");
    try {
      const keepBodies = new Map();
      await store.refresh({ keepBodies });
      const files = [...store.loose].filter(([, e]) => e).map(([f]) => f);
      summary.records.skipped = store.loose.size - files.length;
      const packed = new Map();
      for (const p of store.packs.values()) if (p) p.entries.forEach((e, i) => { if (!packed.has(e.id)) packed.set(e.id, { pack: p, index: i }); });
      const plans = [];
      for (let s = 0; s < files.length; s += READ_BATCH) await Promise.all(files.slice(s, s + READ_BATCH).map(async file => {
        const read = keepBodies.get(file) ?? await store.readLooseSized(file);
        if (!read) { if (read === null) summary.records.skipped++; return; }
        const { record, bytes, raw } = read, compact = compactRecord(record);
        plans.push({ file, id: record.id, at: record.at, bytes, raw, record, compact, digest: "", changed: compact !== record });
      }));
      keepBodies.clear();
      plans.sort(byTime);
      summary.records.loose = plans.length;
      for (const p of plans) summary.bytes.before += p.bytes;
      const live = plans.filter(p => !packed.has(p.id) && !itemless(p.compact));
      summary.records.empty = plans.filter(p => !packed.has(p.id) && itemless(p.compact)).length;
      const kept = new Map(dropDuplicates(live.map(p => p.compact), summary.records, packed.values()).map(r => [r.id, r]));
      for (const p of live) {
        const final = kept.get(p.id);
        if (!final) continue;
        summary.records.kept++;
        if (p.changed || final !== p.compact) summary.records.rewritten++; else summary.records.unchanged++;
      }
      const byObs = new Map();
      for (const r of kept.values()) { let list = byObs.get(r.observedBy); if (!list) byObs.set(r.observedBy, (list = [])); list.push(r); }
      const chunks = [], oversized = [];
      for (const [obs, recs] of [...byObs].sort(([a], [b]) => cmp(a, b))) {
        if (!validLogin(obs)) throw new Error("A history record names an invalid observer; nothing was compacted.");
        for (const c of packChunks(recs, obs, limits, oversized)) chunks.push({ observer: obs, records: c });
      }
      const loose = new Set(oversized);
      summary.records.skipped += loose.size; summary.records.kept -= loose.size;
      if (dryRun) {
        for (const { observer, records } of chunks) {
          const body = Buffer.byteLength(`${JSON.stringify({ schema: 1, id: "00000000-0000-4000-8000-000000000000", observer, at: new Date(now).toISOString(), records })}\n`);
        const indexPayload = {
          schema: 1, id: "00000000-0000-4000-8000-000000000000", observer,
          at: new Date(now).toISOString(), entries: records.map(entryOf), count: records.length, bytes: body,
        };
        const index = Buffer.byteLength(`${JSON.stringify(indexPayload)}\n`);
          summary.bytes.after += body + index;
        }
        for (const p of plans) if (loose.has(p.id)) summary.bytes.after += p.bytes;
        summary.packs = chunks.map(() => "");
        return summary;
      }
      if (!plans.length) return summary;
      await prepare(); await check();
      let guarded = false;
      const guard = async pack => {
        if (guarded) return;
        if (await ignored([pack.file, pack.body]) === true) {
          throw new Error(
            t("Git ignores the history pack folder {path}, so packing stopped before removing anything. Remove the ignore rule so packs reach the team.", {
              path: `${pack.file.slice(0, pack.file.lastIndexOf("/"))}/`,
            }),
          );
        }
        guarded = true;
      };
      const stored = new Map();
      for (const { observer, records } of chunks) {
        await check();
        const w = await store.writePack(observer, records, new Date(now).toISOString());
        await guard(w.pack);
        summary.packs.push(w.pack.id);
        summary.bytes.after += w.pack.bytes + (w.indexBytes ?? Buffer.byteLength(await store.read(w.pack.file)));
        for (const r of w.records) stored.set(r.id, r);
      }
      const toRemove = [];
      for (const p of plans) {
        if (loose.has(p.id)) { summary.bytes.after += p.bytes; continue; }
        toRemove.push(p);
      }
      const verifyRemove = async p => {
        let curRaw;
        try { curRaw = await store.read(p.file); }
        catch (err) {
          if (!await store.adapter.exists(p.file)) { store.loose.delete(p.file); return; }
          throw err;
        }
        let cur = p.record;
        if (p.raw === undefined || curRaw !== p.raw) {
          cur = null;
          try { cur = JSON.parse(curRaw); } catch {}
          if (!cur || digest(stable(compactRecord(cur))) !== (p.digest ||= digest(stable(p.compact)))) {
            throw new Error(`History record ${p.file} changed while it was compacted; the remaining loose files are kept.`);
          }
        }
        const earlier = packed.get(p.id);
        if (earlier) {
          const copy = await store.copy(earlier);
          if (!copy || !compactedFrom(copy, cur)) throw new Error(`History record ${p.file} differs from its packed copy; both are kept for review.`);
          await guard(earlier.pack);
        } else if (kept.has(p.id)) {
          const saved = stored.get(p.id), want = kept.get(p.id);
          if (saved !== want && stable(saved) !== stable(want)) {
            throw new Error(`History record ${p.file} is missing from the new packs; the remaining loose files are kept.`);
          }
        }
        assertPhysicalPath(store.adapter.getBasePath?.(), p.file);
        await store.adapter.remove(p.file);
        p.raw = "";
        store.loose.delete(p.file);
        store.indexDirty = true;
        summary.removed++;
      };
      for (let s = 0; s < toRemove.length; s += READ_BATCH) {
        await check();
        await Promise.all(toRemove.slice(s, s + READ_BATCH).map(verifyRemove));
      }
      store.saveCacheSoon();
      return summary;
    } finally {
      span?.end({ dryRun: summary.dryRun, loose: summary.records.loose, kept: summary.records.kept, removed: summary.removed, packs: summary.packs.length, before: summary.bytes.before, after: summary.bytes.after });
    }
  });
}

module.exports = { compactRecord, compactedFrom, dropDuplicates, compactHistory };
