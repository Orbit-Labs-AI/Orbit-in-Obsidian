"use strict";

const PROVIDER_FRESH_MS = 2000;
const ACTION_DEADLINE_MS = 15000;
const DATA_WAIT_MS = 15000;
const DELTA_MAX_RECORDS = 400;
const JOURNAL_KINDS = new Set(Object.keys(require("../../orbit-core/collab/core-constants").FIELDS));
const providerIds = new WeakMap();
let providerSerial = 0;

const providerId = api => api && typeof api === "object" ? (providerIds.get(api) || providerIds.set(api, ++providerSerial).get(api)) : 0;
const frozenSameList = (a, b) => Array.isArray(a) && Array.isArray(b) && a !== b && a.length === b.length && b.every((v, i) => v === a[i] && Object.isFrozen(v));
const strings = v => Array.isArray(v) && v.every(x => typeof x === "string") ? v : null;
const invoke = fn => { try { return Promise.resolve(fn()); } catch (e) { return Promise.reject(e); } };
const readNumber = fn => { try { const v = fn(); return Number.isFinite(v) ? v : null; } catch { return null; } };
const readText = fn => { try { const v = fn(); return v == null ? null : String(v); } catch { return null; } };

const decActivity = r => r.history?.at(-1)?.at || "";

function linkedDecisions(snap, task) {
  const decisions = snap?.decisions || [], own = task?.values?.decisionId || "", found = [];
  if (own) found.push({ id: own, record: decisions.find(r => r.id === own) || null, own: true });
  const linking = decisions.filter(r => r.id !== own && (
    r.values?.taskId === task?.id || (Array.isArray(r.values?.links) && r.values.links.some(l => l.kind === "task" && l.target === task?.id))
  )).sort((a, b) => decActivity(b).localeCompare(decActivity(a)) || a.id.localeCompare(b.id));
  for (const r of linking) found.push({ id: r.id, record: r, own: false });
  return found;
}

function indexBallots(ballots) {
  const map = new Map();
  for (const i of Array.isArray(ballots) ? ballots : []) {
    const did = i?.values?.decisionId || (typeof i?.id === "string" && i.id.includes("--") ? i.id.slice(0, i.id.indexOf("--")) : "");
    if (did) (map.get(did) || map.set(did, []).get(did)).push(i);
  }
  return map;
}

function journalKindsOf(detail) {
  if (!detail || typeof detail !== "object") return null;
  const kinds = strings(detail.kinds) || strings(detail.keys)?.map(k => k.includes("/") ? k.slice(0, k.indexOf("/")) : "");
  return kinds && kinds.every(k => JOURNAL_KINDS.has(k)) ? new Set(kinds) : null;
}

function recordDeltaOf(detail) {
  if (!detail || typeof detail !== "object" || !Number.isFinite(detail.recordsRevision)) return null;
  const r = detail.records, rev = detail.recordsRevision;
  if (!r || typeof r !== "object") return { revision: rev, ids: null };
  const changed = strings(r.changed), removed = strings(r.removed);
  const heads = r.headsOnly === undefined || typeof r.headsOnly === "boolean" ? [] : strings(r.headsOnly);
  return changed && removed && heads ? { revision: rev, ids: [...changed, ...removed, ...heads] } : { revision: rev, ids: null };
}

class ReadModel {
  constructor() {
    this.parts = new Map();
    this.resetJournal(0);
    this.resetWorkspace(0);
  }
  resetJournal(provider) { this.journal = { provider, payloads: false, all: 0, kinds: new Map(), eventRevision: null }; }
  resetWorkspace(provider) { this.workspace = { provider, contract: false, base: null, through: null, touched: new Set(), complete: false }; }
  journalEvent(provider, detail, revision) {
    if (this.journal.provider !== provider) this.resetJournal(provider);
    const kinds = journalKindsOf(detail);
    this.journal.eventRevision = revision;
    if (!kinds) { this.journal.all += 1; return; }
    this.journal.payloads = true;
    for (const k of kinds) this.journal.kinds.set(k, (this.journal.kinds.get(k) || 0) + 1);
  }
  journalKey(provider, kind, rev, identity) {
    const j = this.journal;
    return j.provider === provider && j.payloads && j.eventRevision === rev ? `k${j.all}:${j.kinds.get(kind) || 0}:${identity}` : `r${rev}`;
  }
  workspaceEvent(provider, detail) {
    if (this.workspace.provider !== provider) this.resetWorkspace(provider);
    const s = this.workspace, delta = recordDeltaOf(detail);
    if (!delta) { s.complete = false; return; }
    s.contract = true;
    if (delta.revision === s.through) return;
    if (!delta.ids || s.touched.size + delta.ids.length > DELTA_MAX_RECORDS) s.complete = false;
    else for (const id of delta.ids) s.touched.add(id);
    s.through = delta.revision;
  }
  workspaceKey(provider, ws, fallback) {
    const rec = this.workspace.provider === provider && this.workspace.contract;
    return `${rec ? "rr" : "r"}${readNumber(() => rec ? ws?.recordsRevision : ws?.revision) ?? fallback}`;
  }
  workspaceDelta(provider, ws, builtAt) {
    const s = this.workspace, now = readNumber(() => ws?.recordsRevision);
    return s.provider === provider && s.contract && s.complete && now !== null && builtAt === s.base && s.through === now ? new Set(s.touched) : null;
  }
  workspaceBuilt(provider, ws) {
    if (this.workspace.provider !== provider) this.resetWorkspace(provider);
    const s = this.workspace, now = readNumber(() => ws?.recordsRevision);
    s.base = s.through = now;
    s.touched.clear();
    s.complete = now !== null;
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
  const put = id => { if (!placed.has(id)) { placed.add(id); const live = read(id); if (live) next.push(live); } };
  for (const task of tasks) { if (touched.has(task?.id)) put(task.id); else next.push(task); }
  for (const id of touched) put(id);
  return next;
}

module.exports = {
  PROVIDER_FRESH_MS, ACTION_DEADLINE_MS, DATA_WAIT_MS,
  decActivity, linkedDecisions, indexBallots,
  providerId, frozenSameList, journalKindsOf, recordDeltaOf, invoke, readNumber, readText, applyTaskDelta, ReadModel,
};
