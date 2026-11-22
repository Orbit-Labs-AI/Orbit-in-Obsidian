"use strict";

const { windowTiming } = require("../runtime/frame");
const { windowOf } = require("../runtime/visibility");

const OPTIMISTIC_TIMEOUT_MS = 15000;
const OPTIMISTIC_LAYER_KEY = Symbol.for("orbit.optimistic.v1");
const OPTIMISTIC_REASONS = Object.freeze(["applied", "written", "settled", "rolled-back", "expired"]);

function reportOptimistic(app, event, failure) {
  if (!app || typeof app !== "object") return;
  try {
    const { sinkOf, errorFields } = require("../runtime/diagnostics");
    sinkOf(app).push({ plugin: "orbit", level: "error", event, data: { error: errorFields(failure) } });
  } catch { return; }
}

function patchedRecord(record, patch, key) {
  if (typeof patch === "function") return patch(record, key);
  if (record && typeof record === "object") return { ...record, ...patch };
  return { ...patch };
}

function optimisticLayer({ app = null } = {}) {
  const timing = windowTiming(windowOf(app));
  const patchesByKey = new Map();
  const liveByKey = new Map();
  const listeners = new Set();
  let sequence = 0;
  let disposed = false;

  function emit(key, reason) {
    for (const listener of [...listeners]) {
      try { listener({ key, reason }); } catch (error) { reportOptimistic(app, "optimistic.listener-failed", error); }
    }
  }

  function remove(entry) {
    const list = patchesByKey.get(entry.key);
    const index = list ? list.indexOf(entry) : -1;
    if (index < 0) return false;
    list.splice(index, 1);
    entry.cancelTimer?.();
    entry.cancelTimer = null;
    if (!list.length) {
      patchesByKey.delete(entry.key);
      liveByKey.delete(entry.key);
    }
    return true;
  }

  function isSettled(entry, live) {
    if (!entry.settled) return true;
    try { return entry.settled(live, entry.key) === true; } catch { return false; }
  }

  function retireSettled(key, live) {
    const list = patchesByKey.get(key);
    if (!list) return false;
    let newest = -1;
    for (let index = list.length - 1; index >= 0; index--) {
      if (list[index].state === "written" && isSettled(list[index], live)) { newest = index; break; }
    }
    if (newest < 0) return false;
    for (const entry of list.slice(0, newest + 1)) if (entry.state === "written") remove(entry);
    return true;
  }

  function add(key, patch, settled, timeoutMs) {
    const entry = { id: `optimistic-${++sequence}`, order: sequence, key, patch, settled, state: "pending", at: timing.wallNow(), cancelTimer: null, failureReported: false };
    const list = patchesByKey.get(key) || [];
    list.push(entry);
    patchesByKey.set(key, list);
    entry.cancelTimer = timing.later(() => {
      entry.cancelTimer = null;
      if (remove(entry)) emit(key, "expired");
    }, timeoutMs);
    emit(key, "applied");
    return entry;
  }

  function written(entry) {
    if (disposed || !patchesByKey.get(entry.key)?.includes(entry)) return;
    entry.state = "written";
    if (!entry.settled || liveByKey.has(entry.key)) retireSettled(entry.key, liveByKey.get(entry.key));
    const stillShown = Boolean(patchesByKey.get(entry.key)?.includes(entry));
    emit(entry.key, stillShown ? "written" : "settled");
  }

  function failed(entry) {
    if (disposed) return;
    if (remove(entry)) emit(entry.key, "rolled-back");
  }

  const layer = {
    apply(key, record) {
      if (!patchesByKey.has(key)) return record;
      liveByKey.set(key, record);
      retireSettled(key, record);
      const list = patchesByKey.get(key);
      if (!list) return record;
      let shown = record;
      for (const entry of list) {
        try { shown = patchedRecord(shown, entry.patch, key); }
        catch (error) {
          if (!entry.failureReported) reportOptimistic(app, "optimistic.patch-failed", error);
          entry.failureReported = true;
        }
      }
      return shown;
    },
    patches() {
      const all = [];
      for (const list of patchesByKey.values()) for (const entry of list) all.push(entry);
      return all
        .sort((first, second) => first.order - second.order)
        .map(entry => Object.freeze({ key: entry.key, id: entry.id, state: entry.state, at: entry.at }));
    },
    onChange(listener) {
      if (typeof listener !== "function") throw new TypeError("onChange needs a listener function.");
      if (disposed) return () => {};
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const list of patchesByKey.values()) for (const entry of list) { entry.cancelTimer?.(); entry.cancelTimer = null; }
      patchesByKey.clear();
      liveByKey.clear();
      listeners.clear();
    },
  };
  Object.defineProperty(layer, OPTIMISTIC_LAYER_KEY, {
    value: Object.freeze({ add, written, failed, disposed: () => disposed }),
    enumerable: false,
  });
  return layer;
}

function optimistic(layer, { key, patch, write, settled = null, timeoutMs = OPTIMISTIC_TIMEOUT_MS } = {}) {
  const internals = layer?.[OPTIMISTIC_LAYER_KEY];
  if (!internals) throw new TypeError("optimistic needs a layer made by optimisticLayer().");
  const keys = Array.isArray(key) ? [...new Set(key)] : [key];
  if (!keys.length || keys.some(item => typeof item !== "string" || !item)) throw new TypeError("optimistic needs the key of the record it patches.");
  if (!patch || (typeof patch !== "object" && typeof patch !== "function")) throw new TypeError("optimistic needs a patch object or function.");
  if (typeof write !== "function") throw new TypeError("optimistic needs a write function.");
  if (settled !== null && settled !== undefined && typeof settled !== "function") throw new TypeError("settled must be a function of the live record.");
  const limit = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : OPTIMISTIC_TIMEOUT_MS;
  const judge = typeof settled === "function" ? settled : null;
  const entries = internals.disposed() ? [] : keys.map(item => internals.add(item, patch, judge, limit));
  let running;
  try { running = Promise.resolve(write()); } catch (error) { running = Promise.reject(error); }
  return running.then(
    result => {
      for (const entry of entries) internals.written(entry);
      return result;
    },
    error => {
      for (const entry of entries) internals.failed(entry);
      throw error;
    },
  );
}

module.exports = {
  OPTIMISTIC_TIMEOUT_MS,
  OPTIMISTIC_LAYER_KEY,
  OPTIMISTIC_REASONS,
  optimisticLayer,
  optimistic,
};
