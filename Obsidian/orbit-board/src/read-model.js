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
  if (!providerIds.has(api)) providerIds.set(api, ++providerSerial);
  return providerIds.get(api);
}

function frozenSameList(previous, next) {
  if (!Array.isArray(previous) || !Array.isArray(next) || previous === next || previous.length !== next.length) return false;
  for (let index = 0; index < next.length; index++) {
    if (next[index] !== previous[index] || !Object.isFrozen(next[index])) return false;
  }
  return true;
}

const stringList = value => Array.isArray(value) && value.every(item => typeof item === "string") ? value : null;

function journalKindsOf(detail) {
  if (!detail || typeof detail !== "object") return null;
  const kinds = stringList(detail.kinds) || stringList(detail.keys)?.map(key => key.includes("/") ? key.slice(0, key.indexOf("/")) : "");
  if (!kinds || kinds.some(kind => !JOURNAL_KINDS.has(kind))) return null;
  return new Set(kinds);
}

function recordDeltaOf(detail) {
  if (!detail || typeof detail !== "object" || !Number.isFinite(detail.recordsRevision)) return null;
  const records = detail.records;
  const unknown = { revision: detail.recordsRevision, ids: null };
  if (!records || typeof records !== "object") return unknown;
  const changed = stringList(records.changed), removed = stringList(records.removed);
  const headsOnly = records.headsOnly === undefined || typeof records.headsOnly === "boolean" ? [] : stringList(records.headsOnly);
  if (!changed || !removed || !headsOnly) return unknown;
  return { revision: detail.recordsRevision, ids: [...changed, ...removed, ...headsOnly] };
}

const finiteOr = (value, fallback) => Number.isFinite(value) ? value : fallback;

function readNumber(read) {
  try { const value = read(); return Number.isFinite(value) ? value : null; } catch { return null; }
}

function readText(read) {
  try { const value = read(); return value === undefined || value === null ? null : String(value); } catch { return null; }
}

class ReadModel {
  constructor() {
    this.parts = new Map();
    this.journal = { provider: 0, payloads: false, all: 0, kinds: new Map(), eventRevision: null };
    this.workspace = { provider: 0, contract: false, base: null, through: null, touched: new Set(), complete: false };
  }

  journalEvent(provider, detail, revision) {
    if (this.journal.provider !== provider) this.journal = { provider, payloads: false, all: 0, kinds: new Map(), eventRevision: null };
    const journal = this.journal, kinds = journalKindsOf(detail);
    journal.eventRevision = revision;
    if (!kinds) { journal.all += 1; return; }
    journal.payloads = true;
    for (const kind of kinds) journal.kinds.set(kind, (journal.kinds.get(kind) || 0) + 1);
  }

  journalKey(provider, kind, revision, identity) {
    const journal = this.journal;
    if (journal.provider !== provider || !journal.payloads || journal.eventRevision !== revision) return `r${revision}`;
    return `k${journal.all}:${journal.kinds.get(kind) || 0}:${identity}`;
  }

  workspaceEvent(provider, detail) {
    if (this.workspace.provider !== provider) this.workspace = { provider, contract: false, base: null, through: null, touched: new Set(), complete: false };
    const state = this.workspace, delta = recordDeltaOf(detail);
    if (!delta) { state.complete = false; return; }
    state.contract = true;
    if (delta.revision === state.through) return;
    if (!delta.ids || state.touched.size + delta.ids.length > DELTA_MAX_RECORDS) state.complete = false;
    else for (const id of delta.ids) state.touched.add(id);
    state.through = delta.revision;
  }

  workspaceKey(provider, workspace, fallback) {
    const state = this.workspace;
    if (state.provider === provider && state.contract) return `rr${finiteOr(readNumber(() => workspace?.recordsRevision), fallback)}`;
    return `r${finiteOr(readNumber(() => workspace?.revision), fallback)}`;
  }

  workspaceDelta(provider, workspace, builtAt) {
    const state = this.workspace, now = readNumber(() => workspace?.recordsRevision);
    if (state.provider !== provider || !state.contract || !state.complete || now === null || builtAt !== state.base || state.through !== now) return null;
    return new Set(state.touched);
  }

  workspaceBuilt(provider, workspace) {
    if (this.workspace.provider !== provider) this.workspace = { provider, contract: false, base: null, through: null, touched: new Set(), complete: false };
    const state = this.workspace, now = readNumber(() => workspace?.recordsRevision);
    state.base = now; state.through = now; state.touched.clear(); state.complete = now !== null;
    return now;
  }

  part(name) { return this.parts.get(name) || null; }

  store(name, key, value, details = {}, same = frozenSameList) {
    const previous = this.parts.get(name);
    if (previous && same(previous.value, value)) {
      const kept = { ...previous, ...details, key };
      this.parts.set(name, kept);
      return kept;
    }
    const next = { ...details, key, value, gen: (previous?.gen || 0) + 1 };
    this.parts.set(name, next);
    return next;
  }

  generations() {
    const out = {};
    for (const [name, part] of this.parts) out[name] = part.gen;
    return out;
  }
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
