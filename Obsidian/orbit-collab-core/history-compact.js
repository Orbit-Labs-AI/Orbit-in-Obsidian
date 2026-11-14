"use strict";
// History compaction (Orbit Collab 0.1.0-dev.5): a one-off pass that a maintainer starts (workspace.compactHistory, the
// request history.compact). Builds of October 2026 wrote whole index items into every observation, every observing
// device wrote the same change, and intents repeated a task's values; the store's history folder grew to tens of MB of
// which a tenth says something. The pass rewrites every loose record into packs (history-store.js) and removes the
// loose files:
//
//   1. An observation (`source-observation`, `initial-index`) keeps, per item, only what observedItem records. An item on
//      both sides keeps the fields that differ (changedPair); an item whose sides differ in nothing recorded (hash and
//      line churn) goes; a record left without items goes.
//   2. A recorded text longer than 240 characters becomes its digest (observedItem does this for new records too).
//   3. The same change of the same item recorded again within an hour (another observer's device, or a second device
//      of one account) goes; the earliest stays.
//   4. An intent loses `before` (the task's values before the write); no reader uses it.
//   5. What remains is written as packs with the same record IDs, one observer per pack, read back and compared record
//      by record; only then is each loose original read once more, compared with what was packed, and removed.
//
// Readers of every build see the result as ordinary packs: the pack format is unchanged, and a reader drops the index
// entries of loose files that are gone. The packs and the removals must reach the other devices as one commit (the
// caller pauses Orbit Sync): a device that held a loose original beside its compacted pack copy would meet two
// differing copies of one record. A pass that stopped halfway is finished by running it again. A dry run reads and
// counts and writes nothing.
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
// The items of one side by ID, or null when the side is not a list of items with distinct string IDs (such a record is
// left as it is: nothing here guesses).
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
// Steps 1, 2 and 4 for one record, without looking at any other: the same record in its compact form (a new object when
// something changed, the record itself otherwise). An observation may come back with no items; compactHistory drops it.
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
      if (Object.keys(l).length === 1 && Object.keys(r).length === 1) continue; // Nothing recorded differs.
      left.push(l); right.push(r); pairs = true;
    } else if (old) left.push(old); else right.push(next);
  }
  const compact = { ...record, before: left, after: right };
  if (pairs) compact.changes = "fields";
  return stable(compact) === stable(record) ? record : compact;
}
// Whether `copy` is `original` or what a compaction made of it: the original's compact form, possibly without items
// that step 3 dropped as repeated. A loose original and its pack copy relate like this.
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
// Step 3 over compacted records in time order: returns the records that stay (new objects where items left) and counts
// the items and records that went.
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
// Compacts every loose record of `store` (a HistoryStore). options:
//   dryRun   count only, write and remove nothing
//   now      the packs' time (ms)
//   prepare  async, creates the pack folder before the first pack
//   check    async, called before every write and removal; it throws to stop the pass (identity changed, a scan runs)
//   ignored  async paths => true when Git ignores them (the pass stops before it removes anything)
// Returns { dryRun, records: { loose, kept, rewritten, unchanged, empty, duplicate, duplicateItems, skipped },
//   bytes: { before, after }, packs: [ids], removed }. `bytes.before` counts the loose files as they are stored,
//   `bytes.after` the pack bodies and indexes (estimated from the records in a dry run).
function compactHistory(store, { dryRun = false, now = Date.now(), prepare = async () => {}, check = async () => {}, limits = PACK_LIMITS,
  ignored = paths => gitIgnores(store.adapter.getBasePath?.(), paths) } = {}) {
  return store.locked(async () => {
    const summary = { dryRun: Boolean(dryRun), records: { loose: 0, kept: 0, rewritten: 0, unchanged: 0, empty: 0, duplicate: 0, duplicateItems: 0, skipped: 0 }, bytes: { before: 0, after: 0 }, packs: [], removed: 0 };
    const span = store.logger?.span?.("history.compact");
    try {
      await store.refresh();
      const files = [...store.loose].filter(([, entry]) => entry).map(([file]) => file);
      summary.records.skipped = store.loose.size - files.length; // Files that are no valid record stay where they are.
      // A record already in a pack (an earlier pass stopped before it removed the loose file) is only removed below.
      const packed = new Map();
      for (const pack of store.packs.values()) if (pack) pack.entries.forEach((entry, index) => { if (!packed.has(entry.id)) packed.set(entry.id, { pack, index }); });
      // Pass 1: one record at a time, so the whole history is never in memory in its stored form. `plans` keeps, per
      // file, the compact record and a digest of it for the comparison before the file is removed.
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
      // Steps 1 and 3: records without items go, then repeated changes.
      const live = plans.filter(plan => !packed.has(plan.id) && !itemless(plan.compact));
      summary.records.empty = plans.filter(plan => !packed.has(plan.id) && itemless(plan.compact)).length;
      const kept = new Map(dropDuplicates(live.map(plan => plan.compact), summary.records).map(record => [record.id, record]));
      for (const plan of live) {
        const final = kept.get(plan.id);
        if (!final) continue;
        summary.records.kept++;
        if (plan.changed || final !== plan.compact) summary.records.rewritten++; else summary.records.unchanged++;
      }
      // Step 5: one observer per pack, within the pack limits.
      const byObserver = new Map();
      for (const record of kept.values()) { if (!byObserver.has(record.observedBy)) byObserver.set(record.observedBy, []); byObserver.get(record.observedBy).push(record); }
      const chunks = [], oversized = [];
      for (const [observer, records] of [...byObserver].sort(([a], [b]) => compare(a, b))) {
        if (!validLogin(observer)) throw new Error("A history record names an invalid observer; nothing was compacted.");
        for (const chunk of packChunks(records, observer, limits, oversized)) chunks.push({ observer, records: chunk });
      }
      // A record too large for any pack stays loose, as it is.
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
      // Every pack is written and verified before the first loose file goes: a pass that stops here leaves duplicates
      // that the next pass removes, never a gap.
      const stored = new Map();
      for (const { observer, records } of chunks) {
        await check();
        const written = await store.writePack(observer, records, new Date(now).toISOString());
        await guard(written.pack);
        summary.packs.push(written.pack.id);
        summary.bytes.after += written.pack.bytes + Buffer.byteLength(await store.read(written.pack.file));
        for (const record of written.records) stored.set(record.id, record);
      }
      // Removal: the file must still compact to what the plan saw. A kept record must also be in a verified pack (this
      // pass's, or an earlier pass's with the same content); a dropped record needs no copy.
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
