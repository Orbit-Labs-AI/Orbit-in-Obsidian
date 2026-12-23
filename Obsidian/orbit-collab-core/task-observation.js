"use strict";

const { whenTaskLinked } = require("../orbit-core/collab/page-links");
const { isPersonalTaskPath } = require("../orbit-core/collab/personal-tasks");
const { currentLayout, place, recordAt } = require("../orbit-core/collab/store-layout");
const { t } = require("../orbit-core/runtime/i18n");
const { newId } = require("../orbit-core/runtime/ids");
const { validLogin } = require("../orbit-core/runtime/login");
const { armTimer, clearTimers } = require("../orbit-core/runtime/timers");
const { atomicWriteFile } = require("../orbit-core/storage/vault-paths");
const { changedPair, observedItem, stable } = require("./history-record");

const historyMod = () => require("./history-store");
const OBSERVED = "Observed source state, not proof that the observing member authored external changes.";
const fail = (msg, code) => { throw Object.assign(new Error(msg), code && { code }); };
const clone = v => JSON.parse(JSON.stringify(v));
const errMsg = e => (e instanceof Error ? e.message : String(e));
const errName = e => e?.name || "Error";
const dirOf = p => p.slice(0, p.lastIndexOf("/") + 1);

function movedBetweenTaskFiles([before, after]) {
  const only = s => Object.keys(s).every(k => k === "id" || k === "source") && s.source && Object.keys(s.source).length === 1 && typeof s.source.path === "string";
  if (!only(before) || !only(after)) return false;
  const a = before.source.path, b = after.source.path;
  return isPersonalTaskPath(a) && isPersonalTaskPath(b) && dirOf(a) === dirOf(b);
}

class TaskObservation {
  constructor(workspace) {
    Object.assign(this, {
      workspace, persisted: null, baselineView: null, baselineTimer: null, pendingBaseline: null, baselineFlush: null, projections: new WeakMap(),
      archivedIds: new Set(), deletedIds: new Set(), recorded: { archived: new Set(), deleted: new Set() }, removalsLearned: false,
      settled: false, persisting: null, persistQueued: false, persistRetryTimer: null, persistFailures: 0, persistenceIssue: "",
      flushPlan: null, flushing: null, flushes: 0, explained: new Map(), packTimer: null, packStarted: false, packResult: null, _historyStore: null,
    });
  }
  dispose() {
    clearTimers(this, "packTimer", "baselineTimer", "persistRetryTimer");
    void this.flushHistory({ final: true }).catch(() => {}).finally(() => this.flushBaseline());
    void this._historyStore?.dispose?.()?.catch?.(() => {});
  }

  get isBehind() { return !this.settled || Boolean(this.flushPlan); }
  get underWay() { return this.persisting || this.flushing; }
  forgetBaseline() { this.persisted = null; }
  knownIn(notes) {
    const ids = new Set();
    if (!notes.size || !Array.isArray(this.persisted?.items)) return ids;
    for (const item of this.persisted.items) {
      if (typeof item?.id === "string" && item?.source?.path && notes.has(item.source.path)) ids.add(item.id);
    }
    return ids;
  }
  noteArchived(ids) { for (const id of ids) this.archivedIds.add(id); }
  noteReturned(records) {
    for (const id of [...this.archivedIds]) if (records.has(id)) {
      this.archivedIds.delete(id);
      this.deletedIds.delete(id);
      this.recorded.archived.delete(id);
      this.recorded.deleted.delete(id);
    }
  }
  get historyStore() {
    return (this._historyStore ||= new (historyMod().HistoryStore)(this.workspace.adapter, {
      cache: this.workspace.localFile("history-entries.json"), logger: this.workspace.plugin.logger,
      noteRemovals: files => require("../orbit-core/collab/store-removals").noteRemovals(this.workspace.app, files),
    }));
  }
  localIndexPath(actor) { return this.workspace.localFile(`index/${actor}.json`); }
  projection(rec) {
    const note = rec?.values?.note, moving = typeof note === "string" && note !== "" && note !== rec.source?.path;
    const written = whenTaskLinked(this.workspace.records.get(rec?.id) || rec), key = moving ? stable([this.workspace.placesKey(), written]) : "", cached = this.projections.get(rec);
    if (cached?.key === key) return cached;
    const item = clone(observedItem(rec));
    if (moving && item.values) item.values.note = this.workspace.follow(note, written);
    const found = { key, item, text: stable(item) };
    this.projections.set(rec, found);
    return found;
  }
  sourceDeleted(path) {
    if (typeof path !== "string" || !path || this.workspace.fileAt(path)) return false;
    try { return (this.workspace.plugin.lifecycle || this.workspace.plugin.api?.documentLifecycle)?.status?.(path)?.state === "deleted"; } catch { return false; }
  }
  async loadArchived() {
    try {
      const { archived, deleted } = await this.historyStore.removedItems();
      if (this.workspace.disposed) return;
      let added = false;
      for (const [ids, known, live] of [[archived, this.recorded.archived, null], [deleted, this.recorded.deleted, this.deletedIds]]) {
        for (const id of ids) {
          if (this.workspace.records.has(id)) continue;
          known.add(id);
          live?.add(id);
          if (!this.archivedIds.has(id)) { this.archivedIds.add(id); added = true; }
        }
      }
      if (added && this.workspace.stateKey) this.workspace.publish({ archived: true });
    } catch (e) { this.workspace.warn("history.removed-items-failed", { error: errName(e) }); }
  }
  async persistIndex() {
    const actor = this.workspace.actor, generation = this.workspace.scopeLoad || 0;
    if (this.flushing) await this.flushing.catch(() => {});
    this.workspace.assertActor(actor);
    if (generation !== (this.workspace.scopeLoad || 0)) fail("Scope changed before index persistence.");
    const baseline = this.persisted?.observer === actor ? this.persisted : (this.persisted = await this.storedIndex(actor));
    if (!baseline) { this.cancelFlush(); return this.commitHistory({ actor, generation }); }
    const p = this.observation(baseline, this.workspace.records);
    if (p.archived.length || p.deleted.length) { this.cancelFlush(); return this.commitHistory({ actor, generation }); }
    if (!p.changed.length) {
      this.cancelFlush();
      if (baseline.items.some(i => Array.isArray(i?.heads))) await this.writeBaseline(actor, new Map(this.workspace.records));
      return;
    }
    this.scheduleFlush(actor, generation, p.signature);
  }
  async storedIndex(actor) {
    const p = this.localIndexPath(actor);
    try {
      if (!await this.workspace.adapter.exists(p)) return null;
      const stored = JSON.parse(await this.workspace.adapter.read(p));
      return stored?.schema === 1 && Array.isArray(stored.items) && stored.observer === actor ? stored : null;
    } catch { return null; }
  }
  baselineItem(rec) {
    const item = observedItem(rec);
    if (Array.isArray(rec.values?.authors) && item.values) item.values.authors = rec.values.authors;
    if (rec.source?.stable !== undefined && item.source) item.source.stable = rec.source.stable;
    return item;
  }
  buildBaseline(actor, records) {
    const prevMs = this.persisted?.observer === actor ? Date.parse(this.persisted.observedAt || "") : NaN;
    const nowMs = Number.isFinite(prevMs) ? Math.max(Date.now(), prevMs + 1) : Date.now();
    return { schema: 1, observer: actor, observedAt: new Date(nowMs).toISOString(), items: [...records.values()].map(r => this.baselineItem(r)) };
  }
  writeBaselineDisk(snapshot) {
    const p = this.localIndexPath(snapshot.observer);
    return atomicWriteFile(this.workspace.adapter, p, `${JSON.stringify(snapshot)}\n`, {
      queueKey: `baseline:${p}`, allowHiddenRoots: this.workspace.localHiddenRoots(),
    });
  }
  queueBaselineWrite(snapshot) {
    const prev = this.baselineFlush;
    const run = prev ? prev.catch(() => {}).then(() => this.writeBaselineDisk(snapshot)) : this.writeBaselineDisk(snapshot);
    const tail = run.catch(() => {});
    this.baselineFlush = tail;
    tail.finally(() => { if (this.baselineFlush === tail) this.baselineFlush = null; });
    return run;
  }
  async writeBaseline(actor, records, { immediate = false } = {}) {
    const snapshot = this.buildBaseline(actor, records);
    this.persisted = clone(snapshot);
    this.carryProjections(this.persisted.items, records);
    if (immediate || this.workspace.disposed || !await this.workspace.adapter.exists(this.localIndexPath(actor))) {
      clearTimeout(this.baselineTimer);
      this.baselineTimer = null;
      this.pendingBaseline = null;
      return this.queueBaselineWrite(snapshot);
    }
    this.pendingBaseline = snapshot;
    armTimer(this, "baselineTimer", 1000, () => { void this.flushBaseline().catch(() => {}); });
  }
  carryProjections(items, records) {
    let i = 0;
    for (const r of records.values()) {
      const known = this.projections.get(r), item = items[i++];
      if (known && item?.id === r.id) this.projections.set(item, known);
    }
  }
  async flushBaseline() {
    clearTimeout(this.baselineTimer);
    this.baselineTimer = null;
    const snapshot = this.pendingBaseline;
    if (!snapshot) return this.baselineFlush || null;
    this.pendingBaseline = null;
    return this.queueBaselineWrite(snapshot);
  }
  observation(baseline, records) {
    if (this.baselineView?.snapshot !== baseline) {
      this.baselineView = { snapshot: baseline, items: new Map(baseline.items.filter(i => typeof i?.id === "string").map(i => [i.id, i])) };
    }
    const oldItems = this.baselineView.items, newItems = records;
    const before = id => (oldItems.has(id) ? this.projection(oldItems.get(id)) : null);
    const after = id => (newItems.has(id) ? this.projection(newItems.get(id)) : null);
    const changed = [];
    for (const id of oldItems.keys()) if (!newItems.has(id) || before(id).text !== after(id).text) changed.push(id);
    for (const id of newItems.keys()) if (!oldItems.has(id)) changed.push(id);
    const archived = changed.filter(id => !newItems.has(id) && ((this.archivedIds.has(id) && !this.deletedIds.has(id)) || this.workspace.movedToArchive(oldItems.get(id)?.source?.path)));
    const archivedSet = new Set(archived);
    const deleted = changed.filter(id => !newItems.has(id) && !archivedSet.has(id) && (this.deletedIds.has(id) || this.sourceDeleted(oldItems.get(id)?.source?.path)));
    const removed = new Set([...archived, ...deleted]);
    for (const id of removed) if (!this.archivedIds.has(id)) { this.archivedIds.add(id); this.removalsLearned = true; }
    for (const id of deleted) if (!this.deletedIds.has(id)) { this.deletedIds.add(id); this.removalsLearned = true; }
    const rest = changed.filter(id => !removed.has(id));
    return { oldItems, newItems, archived, deleted, changed: rest, before, after, signature: stable(rest.map(id => [id, after(id)?.text ?? null])) };
  }
  async commitHistory({ actor, generation, final = false }) {
    const unloading = () => final || this.workspace.disposed || this.workspace.plugin.disposed;
    const check = () => {
      if (!unloading()) this.workspace.assertActor(actor);
      else if (this.workspace.plugin.settingsTrusted === false || this.workspace.scopeError || !validLogin(actor) || this.workspace.journal.errors().length) {
        fail("Collaboration data is not writable; the history flush stopped.");
      }
      if (generation !== (this.workspace.scopeLoad || 0)) fail("Scope changed before index persistence.");
    };
    check();
    const stored = await this.storedIndex(actor);
    check();
    const memory = this.persisted?.observer === actor ? this.persisted : null;
    const baseline = !memory || (stored && Date.parse(stored.observedAt || "") > Date.parse(memory.observedAt || "")) ? stored : memory;
    const records = new Map(this.workspace.records);
    if (!baseline) { await this.writeBaseline(actor, records, { immediate: true }); return; }
    const p = this.observation(baseline, records);
    if (!p.changed.length && !p.archived.length && !p.deleted.length) { this.persisted = baseline; return; }
    if (!unloading()) { await this.workspace.ensureStore(); check(); }
    const sameId = id => p.oldItems.has(id) && p.newItems.has(id);
    const stableItem = id => (p.oldItems.get(id) || p.newItems.get(id))?.source?.stable !== false;
    let kept = p.changed.filter(id => (sameId(id) || stableItem(id)) && !this.explained.has(id) && historyMod().involved(p.oldItems.get(id), p.newItems.get(id), actor));
    const writes = [], pairs = new Map(kept.filter(sameId).map(id => [id, changedPair(p.before(id).item, p.after(id).item)]));
    for (const [id, pair] of pairs) if (movedBetweenTaskFiles(pair)) pairs.delete(id);
    kept = kept.filter(id => !sameId(id) || pairs.has(id));
    if (pairs.size) {
      const repeated = await this.historyStore.repeated(new Map([...pairs].map(([id, pair]) => [id, stable(pair)])), actor);
      kept = kept.filter(id => !repeated.has(id));
      check();
    }
    if (kept.length) {
      writes.push({
        action: "source-observation", actor: null,
        before: kept.filter(id => p.oldItems.has(id)).map(id => pairs.get(id)?.[0] || p.before(id).item),
        after: kept.filter(id => p.newItems.has(id)).map(id => pairs.get(id)?.[1] || p.after(id).item),
        ...(pairs.size ? { changes: "fields" } : {}), note: OBSERVED,
      });
    }
    const archived = p.archived.filter(id => !this.recorded.archived.has(id));
    const deleted = p.deleted.filter(id => !this.recorded.deleted.has(id));
    if (archived.length) writes.push({ action: "moved-to-archive", actor: null, ids: archived, note: "Observed sources moving into an archive; their records left the live index." });
    if (deleted.length) writes.push({ action: "source-deleted", actor: null, ids: deleted, note: "Observed sources deleted on the shared branch; their records left the live index and count as archived." });
    for (const rec of writes) { check(); await this.appendHistory(actor, rec, check); }
    for (const id of archived) this.recorded.archived.add(id);
    for (const id of deleted) this.recorded.deleted.add(id);
    check();
    await this.writeBaseline(actor, records, { immediate: unloading() });
    const changed = new Set(p.changed);
    for (const [id, flush] of this.explained) if (changed.has(id) || flush < this.flushes) this.explained.delete(id);
    this.flushes++;
  }
  scheduleFlush(actor, generation, signature) {
    const pending = this.flushPlan, same = pending?.actor === actor && pending.generation === generation;
    if (same && pending.signature === signature) return;
    const now = Date.now(), first = same ? pending.first : now;
    clearTimeout(pending?.timer);
    const p = { actor, generation, signature, first, timer: null };
    p.timer = setTimeout(() => { void this.flushHistory({ plan: p }).catch(e => this.historyFailed(e)); }, Math.max(0, Math.min(60000, first + 600000 - now)));
    p.timer?.unref?.();
    this.flushPlan = p;
  }
  cancelFlush() { clearTimeout(this.flushPlan?.timer); this.flushPlan = null; }
  async flushHistory({ final = false, plan: expected = null } = {}) {
    if (expected && this.flushPlan !== expected) return;
    await this.workspace.quiet();
    const p = this.flushPlan;
    if (!p || (expected && p !== expected)) return;
    this.cancelFlush();
    if (p.generation !== (this.workspace.scopeLoad || 0) || (!final && !this.workspace.disposed && this.workspace.actor !== p.actor)) return;
    this.flushing = this.commitHistory({ actor: p.actor, generation: p.generation, final }).then(() => this.announceRemovals()).finally(() => { this.flushing = null; });
    return this.flushing;
  }
  historyFailed(e) { this.settled = false; this.persistenceFailed(e); }
  schedulePersist() {
    if (this.persistQueued || this.workspace.disposed) return this.persisting;
    this.persistQueued = true;
    const run = (this.persisting || Promise.resolve()).then(async () => {
      this.persistQueued = false;
      if (this.workspace.disposed || !this.workspace.actor) return;
      try { await this.persistIndex(); this.settled = true; this.persistenceRecovered(); }
      catch (e) { this.settled = false; this.persistenceFailed(e); }
      this.announceRemovals();
    });
    const settle = () => { if (this.persisting === run) this.persisting = null; };
    this.persisting = run;
    run.then(settle, settle);
    return run;
  }
  persistenceFailed(e) {
    if (this.workspace.disposed) return;
    const issue = errMsg(e), changed = issue !== this.persistenceIssue;
    if (!changed && this.persistRetryTimer !== null) return;
    this.workspace.warn("workspace.persist-failed", { error: issue });
    if (this.persistRetryTimer === null) {
      this.persistFailures++;
      armTimer(this, "persistRetryTimer", Math.min(600000, 30000 * 2 ** Math.min(this.persistFailures - 1, 8)), () => { void this.schedulePersist(); });
    }
    if (changed) { this.persistenceIssue = issue; this.workspace.publish(); }
  }
  persistenceRecovered() {
    this.persistFailures = 0;
    clearTimeout(this.persistRetryTimer);
    this.persistRetryTimer = null;
    if (this.persistenceIssue) { this.persistenceIssue = ""; this.workspace.publish(); }
  }
  announceRemovals() { if (this.removalsLearned && !this.workspace.disposed) { this.removalsLearned = false; this.workspace.publish({ archived: true }); } }
  async audit(data) {
    this.workspace.assertWrite();
    const observer = this.workspace.actor, id = await this.appendHistory(observer, data, () => this.workspace.assertActor(observer));
    if (typeof data.taskId === "string" && /-completed$/.test(data.action || "")) this.explain([data.taskId]);
    return id;
  }
  explain(ids) { for (const id of ids) this.explained.set(id, this.flushes); }
  async appendHistory(observer, given, check) {
    const { places } = this.workspace.plugin, data = places ? await places.sharedPart(given) : given;
    if (!data) return "";
    const adapter = this.workspace.adapter, id = newId(), rec = { schema: 1, id, observedBy: observer, at: new Date().toISOString(), ...data };
    const p = recordAt("history", id, rec.at), tmp = `${p}.tmp`, text = `${JSON.stringify(rec)}\n`;
    if (await adapter.exists(p) || await adapter.exists(tmp)) fail("History UUID collision; nothing was overwritten.");
    await this.workspace.ensureFolder(p.slice(0, p.lastIndexOf("/")));
    check();
    await adapter.write(tmp, text);
    await adapter.rename(tmp, p);
    this.historyStore.added?.(p, rec);
    return id;
  }
  async history(id, limit = 50) {
    if (!Number.isInteger(limit) || limit < 1 || limit > 500) fail("History limit must be 1–500.", "INVALID_ARGUMENT");
    return this.historyStore.query(id, limit);
  }
  schedulePacking() {
    if (this.packTimer || this.packStarted || this.workspace.disposed) return;
    armTimer(this, "packTimer", 180000, () => {
      const layout = currentLayout();
      void this.packHistory().catch(e => {
        if (this.workspace.plugin.storeMoving || currentLayout() !== layout) {
          this.packStarted = false;
          this.packResult = null;
          if (!this.workspace.plugin.storeMoving) this.schedulePacking();
          return;
        }
        this.packResult = { error: e.message };
      });
    });
  }
  async packHistory({ now = Date.now() } = {}) {
    if (this.packStarted || this.workspace.disposed) return null;
    this.packStarted = true;
    const actor = this.workspace.actor;
    await this.idle(actor);
    return (this.packResult = await this.historyStore.pack(actor, {
      now, check: async () => this.workspace.assertActor(actor), prepare: () => this.workspace.ensureFolder(place("historyPacks")),
    }));
  }
  async idle(actor) { await this.workspace.quiet(); this.workspace.assertActor(actor); }
  async compactHistory({ dryRun = false } = {}) {
    this.workspace.assertWrite();
    const actor = this.workspace.actor;
    await this.idle(actor);
    const installed = this.workspace.app.plugins?.plugins?.["orbit-sync"], id = "history-compaction";
    let isWhole = !installed?.api?.status?.()?.holds?.some(h => h.operationId === id);
    const run = () => require("./history-compact").compactHistory(this.historyStore, {
      dryRun, check: async () => this.workspace.assertActor(actor), prepare: () => this.workspace.ensureFolder(place("historyPacks")), beforeRemoval: () => { isWhole = false; },
    });
    if (dryRun) return run();
    return require("./sync-hold").withSyncHold(this.workspace.app, { reason: "compacting the task history", operation: { id, isOver: () => isWhole } }, async () => {
      let res;
      try { res = await run(); isWhole = true; }
      catch (e) {
        this.workspace.warn("history.compact-failed", { error: errName(e) });
        fail(isWhole ? errMsg(e) : t("History compaction stopped before it finished: {error}. Run the compaction again to finish it.", { error: errMsg(e).replace(/[.。]$/, "") }));
      }
      if (res.removed || res.packs.length) {
        try { await this.audit({ action: "history-compacted", actor, packs: res.packs, records: res.records, bytes: res.bytes }); }
        catch (e) { this.workspace.warn("history.compact-record-failed", { error: errName(e) }); }
      }
      return { ...res, sync: installed ? "paused" : "none" };
    });
  }
}

module.exports = { TaskObservation };
