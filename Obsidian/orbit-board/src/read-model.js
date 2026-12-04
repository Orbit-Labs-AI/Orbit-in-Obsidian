"use strict";

const PROVIDER_FRESH_MS = 2000;
const ACTION_DEADLINE_MS = 15000;
const DATA_WAIT_MS = 15000;
const DELTA_MAX_RECORDS = 400;
const JOURNAL_KINDS = new Set(Object.keys(require("../../orbit-core/collab/core-constants").FIELDS));

const providerIds = new WeakMap();
let providerSerial = 0;

function providerId(api) {
  if (!api || typeof api !== "object") return 0;
  return providerIds.get(api) || providerIds.set(api, ++providerSerial).get(api);
}

function frozenSameList(prev, next) {
  if (!Array.isArray(prev) || !Array.isArray(next) || prev === next || prev.length !== next.length) return false;
  for (let i = 0; i < next.length; i++) if (next[i] !== prev[i] || !Object.isFrozen(next[i])) return false;
  return true;
}

const stringList = v => Array.isArray(v) && v.every(x => typeof x === "string") ? v : null;

function journalKindsOf(detail) {
  if (!detail || typeof detail !== "object") return null;
  const kinds = stringList(detail.kinds) || stringList(detail.keys)?.map(k => k.includes("/") ? k.slice(0, k.indexOf("/")) : "");
  return kinds && !kinds.some(k => !JOURNAL_KINDS.has(k)) ? new Set(kinds) : null;
}

function recordDeltaOf(detail) {
  if (!detail || typeof detail !== "object" || !Number.isFinite(detail.recordsRevision)) return null;
  const r = detail.records, unknown = { revision: detail.recordsRevision, ids: null };
  if (!r || typeof r !== "object") return unknown;
  const changed = stringList(r.changed), removed = stringList(r.removed);
  const headsOnly = r.headsOnly === undefined || typeof r.headsOnly === "boolean" ? [] : stringList(r.headsOnly);
  return changed && removed && headsOnly ? { revision: detail.recordsRevision, ids: [...changed, ...removed, ...headsOnly] } : unknown;
}

const readNumber = fn => { try { const v = fn(); return Number.isFinite(v) ? v : null; } catch { return null; } };
const readText = fn => { try { const v = fn(); return v === undefined || v === null ? null : String(v); } catch { return null; } };

class ReadModel {
  constructor() {
    this.parts = new Map();
    this.journal = { provider: 0, payloads: false, all: 0, kinds: new Map(), eventRevision: null };
    this.workspace = { provider: 0, contract: false, base: null, through: null, touched: new Set(), complete: false };
  }
  journalEvent(provider, detail, revision) {
    if (this.journal.provider !== provider) this.journal = { provider, payloads: false, all: 0, kinds: new Map(), eventRevision: null };
    const kinds = journalKindsOf(detail);
    this.journal.eventRevision = revision;
    if (!kinds) { this.journal.all += 1; return; }
    this.journal.payloads = true;
    for (const k of kinds) this.journal.kinds.set(k, (this.journal.kinds.get(k) || 0) + 1);
  }
  journalKey(provider, kind, revision, identity) {
    const j = this.journal;
    return j.provider === provider && j.payloads && j.eventRevision === revision ? `k${j.all}:${j.kinds.get(kind) || 0}:${identity}` : `r${revision}`;
  }
  workspaceEvent(provider, detail) {
    if (this.workspace.provider !== provider) this.workspace = { provider, contract: false, base: null, through: null, touched: new Set(), complete: false };
    const s = this.workspace, delta = recordDeltaOf(detail);
    if (!delta) { s.complete = false; return; }
    s.contract = true;
    if (delta.revision === s.through) return;
    if (!delta.ids || s.touched.size + delta.ids.length > DELTA_MAX_RECORDS) s.complete = false;
    else for (const id of delta.ids) s.touched.add(id);
    s.through = delta.revision;
  }
  workspaceKey(provider, workspace, fallback) {
    const useRec = this.workspace.provider === provider && this.workspace.contract;
    const rev = readNumber(() => useRec ? workspace?.recordsRevision : workspace?.revision);
    return `${useRec ? "rr" : "r"}${rev ?? fallback}`;
  }
  workspaceDelta(provider, workspace, builtAt) {
    const s = this.workspace, now = readNumber(() => workspace?.recordsRevision);
    return s.provider === provider && s.contract && s.complete && now !== null && builtAt === s.base && s.through === now ? new Set(s.touched) : null;
  }
  workspaceBuilt(provider, workspace) {
    if (this.workspace.provider !== provider) this.workspace = { provider, contract: false, base: null, through: null, touched: new Set(), complete: false };
    const s = this.workspace, now = readNumber(() => workspace?.recordsRevision);
    s.base = s.through = now; s.touched.clear(); s.complete = now !== null;
    return now;
  }
  part(name) { return this.parts.get(name) || null; }
  store(name, key, value, details = {}, same = frozenSameList) {
    const prev = this.parts.get(name);
    const next = prev && same(prev.value, value) ? { ...prev, ...details, key } : { ...details, key, value, gen: (prev?.gen || 0) + 1 };
    this.parts.set(name, next);
    return next;
  }
  generations() { return Object.fromEntries([...this.parts].map(([k, v]) => [k, v.gen])); }
}

function applyTaskDelta(tasks, touched, read) {
  const next = [], placed = new Set();
  for (const task of tasks) {
    if (!touched.has(task?.id)) { next.push(task); continue; }
    if (placed.has(task.id)) continue;
    placed.add(task.id);
    const live = read(task.id);
    if (live) next.push(live);
  }
  for (const id of touched) {
    if (placed.has(id)) continue;
    const live = read(id);
    if (live) next.push(live);
  }
  return next;
}

module.exports = {
  PROVIDER_FRESH_MS, ACTION_DEADLINE_MS, DATA_WAIT_MS, DELTA_MAX_RECORDS, JOURNAL_KINDS,
  providerId, frozenSameList, journalKindsOf, recordDeltaOf, readNumber, readText, applyTaskDelta, ReadModel,
};
