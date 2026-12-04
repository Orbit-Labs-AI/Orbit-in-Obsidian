"use strict";

const { windowTiming } = require("../runtime/frame");
const { windowOf } = require("../runtime/visibility");

const OPTIMISTIC_TIMEOUT_MS = 15000;
const LAYER_KEY = Symbol.for("orbit.optimistic.v1");
const OPTIMISTIC_REASONS = Object.freeze(["applied", "written", "settled", "rolled-back", "expired"]);

function reportError(app, event, err) {
  if (!app || typeof app !== "object") return;
  try {
    const { sinkOf, errorFields } = require("../runtime/diagnostics");
    sinkOf(app).push({ plugin: "orbit", level: "error", event, data: { error: errorFields(err) } });
  } catch {}
}

function applyPatch(record, patch, key) {
  if (typeof patch === "function") return patch(record, key);
  return record && typeof record === "object" ? { ...record, ...patch } : { ...patch };
}

function sameVal(a, b) {
  if (Object.is(a, b)) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a), kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  for (const k of ka) if (!Object.hasOwn(b, k) || !sameVal(a[k], b[k])) return false;
  return true;
}

function optimisticLayer({ app = null } = {}) {
  const patchesByKey = new Map();
  const liveByKey = new Map();
  const listeners = new Set();
  let seq = 0, disposed = false;

  const timing = () => windowTiming(windowOf(app));
  const emit = (key, reason) => {
    for (const fn of [...listeners]) {
      try { fn({ key, reason }); } catch (err) { reportError(app, "optimistic.listener-failed", err); }
    }
  };

  function remove(entry) {
    const list = patchesByKey.get(entry.key);
    const i = list ? list.indexOf(entry) : -1;
    if (i < 0) return false;
    list.splice(i, 1);
    entry.cancelTimer?.();
    entry.cancelTimer = null;
    if (!list.length) { patchesByKey.delete(entry.key); liveByKey.delete(entry.key); }
    return true;
  }

  function isSettled(entry, live) {
    if (!entry.settled) return true;
    try { return entry.settled(live, entry.key) === true; } catch { return false; }
  }

  function supersededBy(older, newer, live) {
    try {
      const a = applyPatch(applyPatch(live, older.patch, older.key), newer.patch, newer.key);
      const b = applyPatch(live, newer.patch, newer.key);
      return sameVal(a, b);
    } catch { return false; }
  }

  function retireSettled(key, live) {
    const list = patchesByKey.get(key);
    if (!list) return false;
    const drop = new Set();
    for (let i = list.length - 1; i >= 0; i--) {
      const entry = list[i];
      if (entry.state !== "written" || !isSettled(entry, live)) continue;
      drop.add(entry);
      for (let j = 0; j < i; j++) {
        if (list[j].state === "written" && !drop.has(list[j]) && supersededBy(list[j], entry, live)) drop.add(list[j]);
      }
    }
    for (const entry of drop) remove(entry);
    return drop.size > 0;
  }

  function add(key, patch, settled, timeoutMs) {
    const clock = timing();
    const entry = { id: `optimistic-${++seq}`, order: seq, key, patch, settled, state: "pending", at: clock.wallNow(), cancelTimer: null, reported: false };
    let list = patchesByKey.get(key);
    if (!list) patchesByKey.set(key, (list = []));
    list.push(entry);
    entry.cancelTimer = clock.later(() => { entry.cancelTimer = null; if (remove(entry)) emit(key, "expired"); }, timeoutMs);
    emit(key, "applied");
    return entry;
  }

  function written(entry) {
    if (disposed || !patchesByKey.get(entry.key)?.includes(entry)) return;
    entry.state = "written";
    if (!entry.settled || liveByKey.has(entry.key)) retireSettled(entry.key, liveByKey.get(entry.key));
    emit(entry.key, patchesByKey.get(entry.key)?.includes(entry) ? "written" : "settled");
  }

  const failed = entry => { if (!disposed && remove(entry)) emit(entry.key, "rolled-back"); };

  const layer = {
    apply(key, record) {
      if (!patchesByKey.has(key)) return record;
      liveByKey.set(key, record);
      retireSettled(key, record);
      const list = patchesByKey.get(key);
      if (!list) return record;
      let shown = record;
      for (const entry of list) {
        try { shown = applyPatch(shown, entry.patch, key); }
        catch (err) { if (!entry.reported) { entry.reported = true; reportError(app, "optimistic.patch-failed", err); } }
      }
      return shown;
    },
    patches() {
      const all = [];
      for (const list of patchesByKey.values()) all.push(...list);
      return all.sort((a, b) => a.order - b.order).map(e => Object.freeze({ key: e.key, id: e.id, state: e.state, at: e.at }));
    },
    onChange(fn) {
      if (typeof fn !== "function") throw new TypeError("onChange needs a listener function.");
      if (disposed) return () => {};
      listeners.add(fn);
      return () => { listeners.delete(fn); };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const list of patchesByKey.values()) for (const e of list) { e.cancelTimer?.(); e.cancelTimer = null; }
      patchesByKey.clear(); liveByKey.clear(); listeners.clear();
    },
  };
  Object.defineProperty(layer, LAYER_KEY, { value: Object.freeze({ add, written, failed, disposed: () => disposed }), enumerable: false });
  return layer;
}

function optimistic(layer, { key, patch, write, settled = null, timeoutMs = OPTIMISTIC_TIMEOUT_MS } = {}) {
  const api = layer?.[LAYER_KEY];
  if (!api) throw new TypeError("optimistic needs a layer made by optimisticLayer().");
  const keys = Array.isArray(key) ? [...new Set(key)] : [key];
  if (!keys.length || keys.some(k => typeof k !== "string" || !k)) throw new TypeError("optimistic needs the key of the record it patches.");
  if (!patch || (typeof patch !== "object" && typeof patch !== "function")) throw new TypeError("optimistic needs a patch object or function.");
  if (typeof write !== "function") throw new TypeError("optimistic needs a write function.");
  if (settled !== null && settled !== undefined && typeof settled !== "function") throw new TypeError("settled must be a function of the live record.");
  const limit = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : OPTIMISTIC_TIMEOUT_MS;
  const entries = api.disposed() ? [] : keys.map(k => api.add(k, patch, typeof settled === "function" ? settled : null, limit));
  let running;
  try { running = Promise.resolve(write()); } catch (err) { running = Promise.reject(err); }
  return running.then(
    res => { for (const e of entries) api.written(e); return res; },
    err => { for (const e of entries) api.failed(e); throw err; },
  );
}

module.exports = { OPTIMISTIC_TIMEOUT_MS, OPTIMISTIC_REASONS, optimisticLayer, optimistic };
