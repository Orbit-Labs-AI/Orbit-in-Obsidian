"use strict";

const LOAD_DEADLINE_MS = 15000;
const LOAD_TIMEOUT_CODE = "ORBIT_LOAD_TIMEOUT";
const LOAD_PHASES = Object.freeze(["idle", "loading", "refreshing", "ready", "empty", "error"]);
const hasValue = v => v !== null && v !== undefined;
const isBusyPhase = p => p === "loading" || p === "refreshing";
const isSettledPhase = p => p === "ready" || p === "empty" || p === "error";
const positiveMs = (v, fallback) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : fallback; };

function loadTimeoutError(deadlineMs) {
  const err = new Error(`The load made no progress for ${deadlineMs} ms.`);
  err.name = "LoadTimeoutError";
  err.code = LOAD_TIMEOUT_CODE;
  err.deadlineMs = deadlineMs;
  return err;
}

function asError(reason) {
  if (reason instanceof Error) return reason;
  if (reason && typeof reason === "object" && typeof reason.message === "string") return reason;
  const err = new Error(hasValue(reason) ? String(reason) : "The load failed.");
  err.cause = reason;
  return err;
}

const countOrNull = v => {
  if (!hasValue(v) || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : null;
};

const winTimer = k => (...a) => {
  const w = globalThis.activeWindow;
  return typeof w?.[k] === "function" ? w[k](...a) : globalThis[k](...a);
};

function createLoadState({
  deadlineMs = LOAD_DEADLINE_MS, isEmpty = () => false, onChange, now = () => Date.now(),
  setTimer = winTimer("setTimeout"), clearTimer = winTimer("clearTimeout"), value: initialValue,
} = {}) {
  const limitMs = positiveMs(deadlineMs, LOAD_DEADLINE_MS);
  const emptyTest = typeof isEmpty === "function" ? isEmpty : () => false;
  const waiters = [];
  let listener = typeof onChange === "function" ? onChange : null;
  let current = null, trailing = null, lastRequest = null, serial = 0, destroyed = false, recovering = false;

  let opening = { value: null, error: null, progress: null, requestId: 0, quiet: false, phase: "idle" };
  if (hasValue(initialValue)) {
    try { opening = { ...opening, value: initialValue, phase: emptyTest(initialValue) ? "empty" : "ready" }; }
    catch (err) { opening = { ...opening, value: initialValue, phase: "error", error: asError(err) }; }
  }
  let snapshot = Object.freeze({ ...opening, at: now() });

  const isBusy = () => !destroyed && Boolean(current && !current.settled);
  const stopTimer = rec => { if (rec.timer !== null) { clearTimer(rec.timer); rec.timer = null; } };
  const startDeadline = rec => { stopTimer(rec); rec.timer = setTimer(() => expire(rec), limitMs); };

  function flushWaiters() {
    if (!isSettledPhase(snapshot.phase) || isBusy()) return;
    for (const resolve of waiters.splice(0)) resolve(snapshot);
  }

  function notify() {
    if (!listener || destroyed) return;
    try {
      listener(snapshot);
    } catch (failure) {
      if (recovering || destroyed || !listener) throw failure;
      recovering = true;
      try {
        if (current && !current.settled) { stopTimer(current); current.settled = true; current.controller.abort(); }
        trailing = null;
        snapshot = Object.freeze({ ...snapshot, phase: "error", error: asError(failure), progress: null, at: now() });
        listener(snapshot);
      } finally {
        recovering = false;
        flushWaiters();
      }
    }
  }

  const commit = fields => { snapshot = Object.freeze({ ...fields, at: now() }); notify(); };

  function settledFields(rec, outcome) {
    const base = { value: snapshot.value, progress: null, requestId: rec.id, quiet: rec.spec.quiet };
    if (Object.hasOwn(outcome, "error")) return { ...base, phase: "error", error: asError(outcome.error) };
    try { return { ...base, value: outcome.value, phase: emptyTest(outcome.value) ? "empty" : "ready", error: null }; }
    catch (err) { return { ...base, value: outcome.value, phase: "error", error: asError(err) }; }
  }

  function finish(rec, outcome) {
    stopTimer(rec);
    rec.settled = true;
    const fields = settledFields(rec, outcome), queued = trailing;
    trailing = null;
    if (queued) {
      if (!rec.spec.quiet && Object.hasOwn(outcome, "error") && queued.quiet) lastRequest = rec.spec;
      else { begin(queued, fields); return; }
    }
    commit(fields);
    flushWaiters();
  }

  function arrive(rec, value) {
    if (destroyed || rec !== current) return;
    if (!rec.settled) { finish(rec, { value }); return; }
    if (!rec.timedOut) return;
    commit(settledFields(rec, { value }));
    flushWaiters();
  }

  const fail = (rec, error) => { if (!destroyed && rec === current && !rec.settled) finish(rec, { error }); };

  function expire(rec) {
    rec.timer = null;
    if (destroyed || rec !== current || rec.settled) return;
    rec.timedOut = true;
    finish(rec, { error: loadTimeoutError(limitMs) });
  }

  function advance(rec, update) {
    if (destroyed || rec !== current || rec.settled) return;
    startDeadline(rec);
    const hasProgress = update && typeof update === "object" && (Object.hasOwn(update, "done") || Object.hasOwn(update, "total"));
    const progress = hasProgress ? Object.freeze({ done: countOrNull(update.done), total: countOrNull(update.total) }) : snapshot.progress;
    const fields = { ...snapshot, progress };
    if (update && typeof update === "object" && Object.hasOwn(update, "partial")) fields.value = update.partial;
    commit(fields);
  }

  function begin(spec, base) {
    if (current) { stopTimer(current); if (!current.settled || current.timedOut) current.controller.abort(); current.settled = true; }
    const rec = { id: ++serial, spec, controller: new AbortController(), settled: false, timedOut: false, timer: null };
    current = rec;
    const value = spec.keepValue ? base.value : null;
    commit({ phase: hasValue(value) ? "refreshing" : "loading", value, error: null, progress: null, requestId: rec.id, quiet: spec.quiet });
    if (destroyed || current !== rec || rec.settled) return;
    startDeadline(rec);
    let result;
    try { result = spec.run({ signal: rec.controller.signal, progress: u => advance(rec, u) }); }
    catch (err) { fail(rec, err); return; }
    Promise.resolve(result).then(v => arrive(rec, v), err => fail(rec, err));
  }

  function request(run, { quiet = false, coalesce = false, keepValue = true } = {}) {
    if (typeof run !== "function") throw new TypeError("A load request needs a run function.");
    if (destroyed) return Promise.resolve(snapshot);
    const spec = { run, quiet: Boolean(quiet), keepValue: keepValue !== false };
    lastRequest = spec;
    const settled = new Promise(resolve => waiters.push(resolve));
    if (coalesce && isBusy()) { trailing = spec; return settled; }
    trailing = null;
    begin(spec, snapshot);
    return settled;
  }

  return {
    request,
    retry: () => (destroyed || !lastRequest ? Promise.resolve(snapshot) : request(lastRequest.run, { quiet: lastRequest.quiet, keepValue: lastRequest.keepValue })),
    destroy() {
      if (destroyed) return;
      destroyed = true;
      if (current) { stopTimer(current); current.controller.abort(); }
      trailing = listener = null;
      for (const resolve of waiters.splice(0)) resolve(snapshot);
    },
    get snapshot() { return snapshot; },
    get busy() { return isBusy(); },
  };
}

module.exports = { LOAD_DEADLINE_MS, LOAD_TIMEOUT_CODE, LOAD_PHASES, createLoadState, loadTimeoutError, isBusyPhase, isSettledPhase };
