"use strict";

const LOAD_DEADLINE_MS = 15000;
const LOAD_TIMEOUT_CODE = "ORBIT_LOAD_TIMEOUT";
const LOAD_PHASES = Object.freeze(["idle", "loading", "refreshing", "ready", "empty", "error"]);
const LOAD_BUSY_PHASES = Object.freeze(["loading", "refreshing"]);
const LOAD_SETTLED_PHASES = Object.freeze(["ready", "empty", "error"]);

const hasValue = value => value !== null && value !== undefined;
const isBusyPhase = phase => LOAD_BUSY_PHASES.includes(phase);
const isSettledPhase = phase => LOAD_SETTLED_PHASES.includes(phase);

function positiveMs(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : fallback;
}

function loadTimeoutError(deadlineMs) {
  const error = new Error(`The load made no progress for ${deadlineMs} ms.`);
  error.name = "LoadTimeoutError";
  error.code = LOAD_TIMEOUT_CODE;
  error.deadlineMs = deadlineMs;
  return error;
}

function asError(reason) {
  if (reason instanceof Error) return reason;
  if (reason && typeof reason === "object" && typeof reason.message === "string") return reason;
  const error = new Error(reason === undefined || reason === null ? "The load failed." : String(reason));
  error.cause = reason;
  return error;
}

function countOrNull(value) {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : null;
}

function progressFrom(update, previous) {
  if (!update || typeof update !== "object") return previous;
  if (!Object.hasOwn(update, "done") && !Object.hasOwn(update, "total")) return previous;
  return Object.freeze({ done: countOrNull(update.done), total: countOrNull(update.total) });
}

function createLoadState({
  deadlineMs = LOAD_DEADLINE_MS,
  isEmpty = () => false,
  onChange,
  now = () => Date.now(),
  setTimer = (callback, ms) => setTimeout(callback, ms),
  clearTimer = handle => clearTimeout(handle),
  value: initialValue,
} = {}) {
  const limitMs = positiveMs(deadlineMs, LOAD_DEADLINE_MS);
  const emptyTest = typeof isEmpty === "function" ? isEmpty : () => false;
  const waiters = [];
  let listener = typeof onChange === "function" ? onChange : null;
  let current = null;
  let trailing = null;
  let lastRequest = null;
  let serial = 0;
  let destroyed = false;
  let recoveringListener = false;
  let snapshot = Object.freeze({ ...openingFields(), at: now() });

  function openingFields() {
    const base = { value: null, error: null, progress: null, requestId: 0, quiet: false };
    if (!hasValue(initialValue)) return { ...base, phase: "idle" };
    try {
      return { ...base, value: initialValue, phase: emptyTest(initialValue) ? "empty" : "ready" };
    } catch (error) {
      return { ...base, value: initialValue, phase: "error", error: asError(error) };
    }
  }

  const isBusy = () => !destroyed && Boolean(current && !current.settled);

  function stopTimer(record) {
    if (record.timer === null) return;
    clearTimer(record.timer);
    record.timer = null;
  }

  function startDeadline(record) {
    stopTimer(record);
    record.timer = setTimer(() => expire(record), limitMs);
  }

  function retire(record) {
    if (!record) return;
    stopTimer(record);
    if (!record.settled || record.timedOut) record.controller.abort();
    record.settled = true;
  }

  function flushWaiters() {
    if (!isSettledPhase(snapshot.phase) || isBusy()) return;
    for (const resolve of waiters.splice(0)) resolve(snapshot);
  }

  function endAfterListenerFailure(failure) {
    const record = current;
    if (record && !record.settled) {
      stopTimer(record);
      record.settled = true;
      record.controller.abort();
    }
    trailing = null;
    snapshot = Object.freeze({ ...snapshot, phase: "error", error: asError(failure), progress: null, at: now() });
  }

  function notify() {
    if (!listener || destroyed) return;
    try {
      listener(snapshot);
    } catch (failure) {
      if (recoveringListener || destroyed || !listener) throw failure;
      recoveringListener = true;
      try {
        endAfterListenerFailure(failure);
        listener(snapshot);
      } finally {
        recoveringListener = false;
        flushWaiters();
      }
    }
  }

  function commit(fields) {
    snapshot = Object.freeze({ ...fields, at: now() });
    notify();
  }

  function settledFields(record, outcome) {
    const base = { value: snapshot.value, progress: null, requestId: record.id, quiet: record.spec.quiet };
    if (Object.hasOwn(outcome, "error")) return { ...base, phase: "error", error: asError(outcome.error) };
    try {
      return { ...base, value: outcome.value, phase: emptyTest(outcome.value) ? "empty" : "ready", error: null };
    } catch (error) {
      return { ...base, value: outcome.value, phase: "error", error: asError(error) };
    }
  }

  function finish(record, outcome) {
    stopTimer(record);
    record.settled = true;
    const fields = settledFields(record, outcome);
    const queued = trailing;
    trailing = null;
    if (queued) {
      begin(queued, fields);
      return;
    }
    commit(fields);
    flushWaiters();
  }

  function arrive(record, value) {
    if (destroyed || record !== current) return;
    if (!record.settled) {
      finish(record, { value });
      return;
    }
    if (!record.timedOut) return;
    commit(settledFields(record, { value }));
    flushWaiters();
  }

  function fail(record, error) {
    if (destroyed || record !== current || record.settled) return;
    finish(record, { error });
  }

  function expire(record) {
    record.timer = null;
    if (destroyed || record !== current || record.settled) return;
    record.timedOut = true;
    finish(record, { error: loadTimeoutError(limitMs) });
  }

  function advance(record, update) {
    if (destroyed || record !== current || record.settled) return;
    startDeadline(record);
    const fields = { ...snapshot, progress: progressFrom(update, snapshot.progress) };
    if (update && typeof update === "object" && Object.hasOwn(update, "partial")) fields.value = update.partial;
    commit(fields);
  }

  function invoke(record) {
    let result;
    try {
      result = record.spec.run({ signal: record.controller.signal, progress: update => advance(record, update) });
    } catch (error) {
      fail(record, error);
      return;
    }
    Promise.resolve(result).then(value => arrive(record, value), error => fail(record, error));
  }

  function begin(spec, base) {
    retire(current);
    const record = { id: ++serial, spec, controller: new AbortController(), settled: false, timedOut: false, timer: null };
    current = record;
    const value = spec.keepValue ? base.value : null;
    commit({ phase: hasValue(value) ? "refreshing" : "loading", value, error: null, progress: null, requestId: record.id, quiet: spec.quiet });
    if (destroyed || current !== record || record.settled) return;
    startDeadline(record);
    invoke(record);
  }

  function request(run, { quiet = false, coalesce = false, keepValue = true } = {}) {
    if (typeof run !== "function") throw new TypeError("A load request needs a run function.");
    if (destroyed) return Promise.resolve(snapshot);
    const spec = { run, quiet: Boolean(quiet), keepValue: keepValue !== false };
    lastRequest = spec;
    const settled = new Promise(resolve => waiters.push(resolve));
    if (coalesce && isBusy()) {
      trailing = spec;
      return settled;
    }
    trailing = null;
    begin(spec, snapshot);
    return settled;
  }

  function retry() {
    if (destroyed || !lastRequest) return Promise.resolve(snapshot);
    return request(lastRequest.run, { quiet: lastRequest.quiet, keepValue: lastRequest.keepValue });
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    if (current) {
      stopTimer(current);
      current.controller.abort();
    }
    trailing = null;
    listener = null;
    for (const resolve of waiters.splice(0)) resolve(snapshot);
  }

  return {
    request,
    retry,
    destroy,
    get snapshot() { return snapshot; },
    get busy() { return isBusy(); },
  };
}

module.exports = {
  LOAD_DEADLINE_MS,
  LOAD_TIMEOUT_CODE,
  LOAD_PHASES,
  LOAD_BUSY_PHASES,
  LOAD_SETTLED_PHASES,
  createLoadState,
  loadTimeoutError,
  isBusyPhase,
  isSettledPhase,
};
