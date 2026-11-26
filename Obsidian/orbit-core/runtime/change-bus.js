"use strict";

const { frameScheduler, windowTiming } = require("./frame");
const { windowHidden, windowOf } = require("./visibility");

const CHANGES_REGISTRY_KEY = Symbol.for("orbit.changes.v1");
const CHANGES_REVISION = 1;
const CHANGE_KINDS = Object.freeze([
  "vault.content",
  "vault.metadata",
  "store.records",
  "git.head",
  "sync.state",
  "sync.delivery",
  "identity.actor",
  "settings",
]);
const CHANGE_BUS_FALLBACK_MS = 100;
const CHANGE_LISTENER_REPORT_INTERVAL_MS = 60000;

const LIST_FIELDS = Object.freeze({
  "vault.content": Object.freeze(["paths"]),
  "vault.metadata": Object.freeze(["paths"]),
  "store.records": Object.freeze(["keys", "places"]),
  "git.head": Object.freeze(["added", "modified", "deleted"]),
});
const PATH_FIELDS = Object.freeze({
  "vault.content": Object.freeze(["paths"]),
  "vault.metadata": Object.freeze(["paths"]),
  "git.head": Object.freeze(["added", "modified", "deleted"]),
  "sync.delivery": Object.freeze(["paths"]),
});
const HEAD_CHANGE_FIELD = Object.freeze({ A: "added", M: "modified", D: "deleted" });
const HEAD_CHANGE_AFTER = Object.freeze({
  A: Object.freeze({ A: "A", M: "A", D: null }),
  M: Object.freeze({ A: "M", M: "M", D: "D" }),
  D: Object.freeze({ A: "M", M: "M", D: "D" }),
});

function stringList(value) {
  if (!Array.isArray(value)) return null;
  return [...new Set(value.filter(item => typeof item === "string" && item))];
}

function unionLists(first, second) {
  if (first === null || second === null) return null;
  return [...new Set([...first, ...second])];
}

function normalizedDetail(kind, detail) {
  const source = detail && typeof detail === "object" ? detail : {};
  const normalized = { ...source };
  if (kind === "git.head") {
    normalized.before = typeof source.before === "string" ? source.before : "";
    normalized.after = typeof source.after === "string" ? source.after : "";
    normalized.own = source.own === true;
  }
  const listFields = LIST_FIELDS[kind] || [];
  for (const field of listFields) normalized[field] = stringList(source[field]);
  for (const [field, value] of Object.entries(normalized)) {
    if (Array.isArray(value) && !listFields.includes(field)) normalized[field] = [...new Set(value)];
  }
  return normalized;
}

function headChanges(detail) {
  const changes = new Map();
  for (const [code, field] of Object.entries(HEAD_CHANGE_FIELD)) for (const path of detail[field]) changes.set(path, code);
  return changes;
}

function composeHeadMoves(earlier, later) {
  const composed = { ...earlier, ...later, before: earlier.before || later.before, after: later.after || earlier.after, own: earlier.own && later.own };
  const contiguous = Boolean(earlier.after) && earlier.after === later.before;
  const listsKnown = ["added", "modified", "deleted"].every(field => Array.isArray(earlier[field]) && Array.isArray(later[field]));
  if (!contiguous || !listsKnown) {
    composed.added = composed.modified = composed.deleted = null;
    return composed;
  }
  const net = headChanges(earlier);
  for (const [path, code] of headChanges(later)) {
    const previous = net.get(path);
    const next = previous ? HEAD_CHANGE_AFTER[previous][code] : code;
    if (next) net.set(path, next);
    else net.delete(path);
  }
  composed.added = [];
  composed.modified = [];
  composed.deleted = [];
  for (const [path, code] of net) composed[HEAD_CHANGE_FIELD[code]].push(path);
  return composed;
}

function mergeDetails(kind, earlier, later) {
  if (kind === "git.head") return composeHeadMoves(earlier, later);
  const merged = { ...earlier };
  const listFields = LIST_FIELDS[kind] || [];
  for (const [field, value] of Object.entries(later)) {
    if (listFields.includes(field)) merged[field] = unionLists(earlier[field], value);
    else if (Array.isArray(value) && Array.isArray(earlier[field])) merged[field] = [...new Set([...earlier[field], ...value])];
    else merged[field] = value;
  }
  return merged;
}

function frozenDetail(detail) {
  const copy = {};
  for (const [field, value] of Object.entries(detail)) copy[field] = Array.isArray(value) ? Object.freeze([...value]) : value;
  return Object.freeze(copy);
}

function normalizedPrefix(prefix) {
  return String(prefix).replace(/^\/+/, "").replace(/\/+$/, "");
}

function underPrefix(path, prefix) {
  return prefix === "" || path === prefix || path.startsWith(`${prefix}/`);
}

function narrowedDetail(kind, detail, prefixes) {
  const fields = PATH_FIELDS[kind];
  if (!prefixes || !fields) return detail;
  let matched = false;
  let narrowed = null;
  for (const field of fields) {
    const list = detail[field];
    if (!Array.isArray(list)) { matched = true; continue; }
    const kept = list.filter(path => prefixes.some(prefix => underPrefix(path, prefix)));
    if (kept.length) matched = true;
    if (kept.length !== list.length) (narrowed ||= { ...detail })[field] = Object.freeze(kept);
  }
  if (!matched) return null;
  return narrowed ? Object.freeze(narrowed) : detail;
}

function reportListenerFailure(app, kind, error, suppressed) {
  if (!app || typeof app !== "object") return;
  try {
    const { sinkOf, errorFields } = require("./diagnostics");
    sinkOf(app).push({ plugin: "orbit", level: "error", event: "changes.listener-failed", data: { kind, suppressed, error: errorFields(error) } });
  } catch { return; }
}

function createChangeBus(app) {
  const timing = windowTiming(windowOf(app));
  const subscribers = new Set();
  let pending = new Map();
  let cancelFrame = null;
  let cancelTimer = null;
  let disposed = false;

  function cancelDispatch() {
    cancelFrame?.();
    cancelTimer?.();
    cancelFrame = null;
    cancelTimer = null;
  }

  function requestDispatch() {
    if (disposed || cancelFrame || cancelTimer) return;
    const mainWindow = timing.win;
    if (mainWindow && !windowHidden(mainWindow)) cancelFrame = frameScheduler(mainWindow).write(dispatch);
    cancelTimer = timing.later(dispatch, CHANGE_BUS_FALLBACK_MS);
  }

  function queueDelivery(detail) {
    const paths = stringList(detail?.paths);
    const state = typeof detail?.state === "string" ? detail.state : "";
    if (!paths?.length || !state) return false;
    let bucket = pending.get("sync.delivery");
    if (!bucket) {
      bucket = { kind: "sync.delivery", states: new Map() };
      pending.set("sync.delivery", bucket);
    }
    for (const path of paths) {
      bucket.states.delete(path);
      bucket.states.set(path, state);
    }
    return true;
  }

  function publish(kind, detail) {
    if (typeof kind !== "string" || !kind) throw new TypeError("publish needs a change kind.");
    if (disposed || !subscribers.size) return;
    if (kind === "sync.delivery") {
      if (queueDelivery(detail)) requestDispatch();
      return;
    }
    const normalized = normalizedDetail(kind, detail);
    const bucketKey = kind === "settings" ? `settings\u0000${String(normalized.plugin ?? "")}` : kind;
    const bucket = pending.get(bucketKey);
    if (bucket) bucket.detail = mergeDetails(kind, bucket.detail, normalized);
    else pending.set(bucketKey, { kind, detail: normalized });
    requestDispatch();
  }

  function batchOf(buckets) {
    const batch = [];
    for (const bucket of buckets.values()) {
      if (bucket.kind !== "sync.delivery") {
        batch.push([bucket.kind, frozenDetail(bucket.detail)]);
        continue;
      }
      const byState = new Map();
      for (const [path, state] of bucket.states) {
        const paths = byState.get(state) || [];
        paths.push(path);
        byState.set(state, paths);
      }
      for (const [state, paths] of byState) batch.push([bucket.kind, frozenDetail({ paths, state })]);
    }
    return batch;
  }

  function deliver(subscriber, kind, detail) {
    const shown = narrowedDetail(kind, detail, subscriber.prefixes);
    if (!shown) return;
    try { subscriber.listener(shown, kind); }
    catch (error) {
      const now = timing.monotonicNow();
      if (subscriber.reportedAt !== null && now - subscriber.reportedAt < CHANGE_LISTENER_REPORT_INTERVAL_MS) {
        subscriber.suppressed += 1;
        return;
      }
      reportListenerFailure(app, kind, error, subscriber.suppressed);
      subscriber.reportedAt = now;
      subscriber.suppressed = 0;
    }
  }

  function dispatch() {
    cancelDispatch();
    if (disposed) return;
    const buckets = pending;
    pending = new Map();
    const batch = batchOf(buckets);
    const listeners = [...subscribers];
    for (const [kind, detail] of batch) {
      for (const subscriber of listeners) {
        if (subscriber.active && subscriber.kinds.has(kind)) deliver(subscriber, kind, detail);
      }
    }
  }

  function subscribe(kinds, listener, { paths = null } = {}) {
    const names = (Array.isArray(kinds) ? kinds : [kinds]).filter(kind => typeof kind === "string" && kind);
    if (!names.length) throw new TypeError("subscribe needs at least one change kind.");
    if (typeof listener !== "function") throw new TypeError("subscribe needs a listener function.");
    const prefixList = paths === null || paths === undefined ? null : (Array.isArray(paths) ? paths : [paths]).filter(prefix => typeof prefix === "string");
    const subscriber = {
      kinds: new Set(names),
      listener,
      prefixes: prefixList ? [...new Set(prefixList.map(normalizedPrefix))] : null,
      active: true,
      reportedAt: null,
      suppressed: 0,
    };
    subscribers.add(subscriber);
    return () => {
      subscriber.active = false;
      subscribers.delete(subscriber);
      if (subscribers.size) return;
      cancelDispatch();
      pending = new Map();
    };
  }

  function dispose() {
    disposed = true;
    cancelDispatch();
    pending = new Map();
    for (const subscriber of subscribers) subscriber.active = false;
    subscribers.clear();
  }

  return { publish, subscribe, dispose };
}

function changeBus(app) {
  if (!app || typeof app !== "object") throw new TypeError("changeBus needs the Obsidian app.");
  const existing = app[CHANGES_REGISTRY_KEY];
  if (existing && typeof existing.publish === "function" && typeof existing.subscribe === "function") return existing;
  const bus = createChangeBus(app);
  const shared = Object.freeze({ revision: CHANGES_REVISION, kinds: CHANGE_KINDS, publish: bus.publish, subscribe: bus.subscribe });
  try { Object.defineProperty(app, CHANGES_REGISTRY_KEY, { value: shared, configurable: true, enumerable: false, writable: false }); }
  catch { app[CHANGES_REGISTRY_KEY] = shared; }
  return shared;
}

module.exports = {
  CHANGES_REGISTRY_KEY,
  CHANGES_REVISION,
  CHANGE_KINDS,
  CHANGE_BUS_FALLBACK_MS,
  CHANGE_LISTENER_REPORT_INTERVAL_MS,
  changeBus,
  createChangeBus,
};
