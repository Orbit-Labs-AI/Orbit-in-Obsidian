"use strict";

const { sliceWork, windowTiming } = require("./frame");
const { windowOf } = require("./visibility");

const STARTUP_REGISTRY_KEY = Symbol.for("orbit.startup.v1");
const STARTUP_REVISION = 1;
const STARTUP_MILESTONES = Object.freeze(["layout", "identity:actor", "identity:journal", "identity:workspace", "identity:reminders", "sync:first-cycle", "personal:started", "idle"]);
const STARTUP_PRIORITIES = Object.freeze(["visible", "user", "background", "idle"]);
const STARTUP_GIT_SLOTS = 2;
const STARTUP_MILESTONE_WAIT_MS = 60000;
const STARTUP_IDLE_DEADLINE_MS = 30000;
const STARTUP_IDLE_WAIT_MS = 1000;
const STARTUP_SLICE_BUDGET_MS = 8;
const STARTUP_MARK_PREFIX = "orbit:";
const STARTUP_TASK_EVENT_PREFIX = "startup.task.";
const STARTUP_MILESTONE_EVENT_PREFIX = "startup.milestone.";
const BEFORE_IDLE = Object.freeze(["visible", "user", "background"]);
const OWN_MILESTONES = Object.freeze(["layout", "idle"]);
const noop = () => {};

function abortReasonOf(signal) {
  if (signal?.reason !== undefined) return signal.reason;
  const error = new Error("The task was aborted.");
  error.name = "AbortError";
  return error;
}

function reportStartup(app, level, event, data, failure) {
  if (!app || typeof app !== "object") return;
  try {
    const { sinkOf, errorFields } = require("./diagnostics");
    sinkOf(app).push({ plugin: "orbit", level, event, data: level === "error" ? { ...data, error: errorFields(failure) } : data });
  } catch {}
}

function reportSpan(app, event, ms, data) {
  if (!app || typeof app !== "object" || !Number.isFinite(ms)) return;
  try {
    const sink = require("./diagnostics").sinkOf(app);
    if (typeof sink.sleptWithin === "function" && sink.sleptWithin(ms)) return;
    sink.push({ plugin: "orbit", level: "perf", event, ms, data, keep: true });
  } catch {}
}

const milestoneNames = after => [...new Set((Array.isArray(after) ? after : after == null ? [] : [after]).filter(n => typeof n === "string" && n))];
const waitOf = ms => (ms == null ? STARTUP_MILESTONE_WAIT_MS : Number.isFinite(Number(ms)) && Number(ms) >= 0 ? Number(ms) : STARTUP_MILESTONE_WAIT_MS);

function watchAbort(signal, onAbort) {
  if (!signal || typeof signal.addEventListener !== "function") return noop;
  signal.addEventListener("abort", onAbort, { once: true });
  let live = true;
  return () => { if (!live) return; live = false; signal.removeEventListener?.("abort", onAbort); };
}

function createStartupScheduler(app) {
  const timing = windowTiming(windowOf(app));
  const reachedMilestones = new Set(), reportedMissing = new Set(), milestoneWaiters = new Map();
  const queues = new Map(STARTUP_PRIORITIES.map(p => [p, []])), gitWaiters = [];
  let seq = 0, layoutReached = false, disposed = false, runningBeforeIdle = 0, gitSlotsInUse = 0;
  let cancelPump = null, cancelIdleDeadline = null, idleDeadlineAt = 0, cancelIdleWait = null, cancelIdleTask = null;

  const idleReached = () => reachedMilestones.has("idle");
  const afterSatisfied = e => e.waitOver || e.after.every(n => reachedMilestones.has(n));
  const stopWait = h => { h.cancelWait?.(); h.cancelWait = null; };
  const hasRunnable = list => list.some(p => queues.get(p).some(afterSatisfied));

  function takeRunnable(list) {
    for (const p of list) {
      const q = queues.get(p), i = q.findIndex(afterSatisfied);
      if (i >= 0) return q.splice(i, 1)[0];
    }
    return null;
  }

  function mark(label) {
    if (typeof label !== "string" || !label) return;
    const tl = typeof timing.win?.performance?.mark === "function" ? timing.win.performance : globalThis.performance;
    try { tl?.mark?.(`${STARTUP_MARK_PREFIX}${label}`); } catch {}
  }

  function reportMissed(names, label) {
    const fresh = names.filter(n => !reportedMissing.has(n));
    if (!fresh.length) return;
    for (const n of fresh) reportedMissing.add(n);
    reportStartup(app, "warn", "startup.milestones-missed", label ? { milestones: fresh, label } : { milestones: fresh });
  }

  function armWaiter(waiter) {
    if (waiter.cancelWait || disposed) return;
    waiter.cancelWait = timing.later(() => {
      waiter.cancelWait = null;
      const set = milestoneWaiters.get(waiter.name);
      if (!set?.delete(waiter)) return;
      if (!set.size) milestoneWaiters.delete(waiter.name);
      waiter.detachAbort();
      reportMissed([waiter.name], "");
      waiter.resolve(false);
    }, waiter.waitMs);
  }

  function armEntry(entry) {
    if (entry.cancelWait || entry.waitOver || !entry.after.length || disposed) return;
    entry.cancelWait = timing.later(() => {
      entry.cancelWait = null;
      if (!queues.get(entry.priority).includes(entry)) return;
      entry.waitOver = true;
      const missed = entry.after.filter(n => !reachedMilestones.has(n));
      if (missed.length) reportMissed(missed, entry.labelled ? entry.label : "");
      if (entry.priority === "idle") requestIdleTask(); else requestPump();
    }, entry.waitMs);
  }

  function holdIdleDeadline() {
    if (disposed || !layoutReached || idleReached()) return;
    const work = runningBeforeIdle > 0 || BEFORE_IDLE.some(p => queues.get(p).length > 0);
    if (!work) { cancelIdleDeadline?.(); cancelIdleDeadline = null; return; }
    if (!cancelIdleDeadline) cancelIdleDeadline = timing.later(() => { cancelIdleDeadline = null; reachMilestone("idle"); }, Math.max(0, idleDeadlineAt - timing.monotonicNow()));
  }

  function considerIdle() {
    if (disposed || idleReached() || cancelIdleWait || runningBeforeIdle > 0 || hasRunnable(BEFORE_IDLE)) return;
    cancelIdleWait = timing.whenIdle(() => {
      cancelIdleWait = null;
      if (!disposed && !idleReached() && runningBeforeIdle === 0 && !hasRunnable(BEFORE_IDLE)) reachMilestone("idle");
    }, STARTUP_IDLE_WAIT_MS);
  }

  function requestPump() {
    if (disposed || !layoutReached) return;
    holdIdleDeadline();
    if (!hasRunnable(BEFORE_IDLE)) { cancelPump?.(); cancelPump = null; considerIdle(); return; }
    if (!cancelPump) cancelPump = timing.nextTurn(pump);
  }

  function pump() {
    cancelPump = null;
    if (disposed || !layoutReached) return;
    const entry = takeRunnable(BEFORE_IDLE);
    if (entry) start(entry);
    requestPump();
  }

  function requestIdleTask() {
    if (disposed || !idleReached() || cancelIdleTask || !hasRunnable(["idle"])) return;
    cancelIdleTask = timing.whenIdle(() => {
      cancelIdleTask = null;
      if (disposed) return;
      const entry = takeRunnable(["idle"]);
      if (entry) start(entry);
      requestIdleTask();
    }, STARTUP_IDLE_WAIT_MS);
  }

  function settle(entry, outcome) {
    if (entry.countsBeforeIdle) runningBeforeIdle -= 1;
    if (entry.labelled && !idleReached()) {
      mark(entry.label);
      reportSpan(app, `${STARTUP_TASK_EVENT_PREFIX}${entry.label}`, timing.monotonicNow() - entry.startedAt, { priority: entry.priority });
    }
    if (outcome.failed) {
      reportStartup(app, "error", "startup.task-failed", { label: entry.label, priority: entry.priority }, outcome.error);
      entry.reject(outcome.error);
    } else entry.resolve(outcome.value);
    if (entry.countsBeforeIdle) requestPump();
  }

  function start(entry) {
    stopWait(entry);
    entry.detachAbort();
    if (entry.signal?.aborted) { entry.reject(abortReasonOf(entry.signal)); return; }
    entry.countsBeforeIdle = entry.priority !== "idle";
    if (entry.countsBeforeIdle) runningBeforeIdle += 1;
    entry.startedAt = timing.monotonicNow();
    const missed = entry.after.filter(n => !reachedMilestones.has(n));
    let result;
    try { result = entry.task({ signal: entry.signal || null, missed }); }
    catch (error) { settle(entry, { failed: true, error }); return; }
    Promise.resolve(result).then(value => settle(entry, { value }), error => settle(entry, { failed: true, error }));
  }

  function schedule(task, { priority = "background", after = [], label = "", signal: abortSignal = null, waitMs } = {}) {
    if (typeof task !== "function") throw new TypeError("schedule needs a task function.");
    if (!STARTUP_PRIORITIES.includes(priority)) throw new RangeError(`Unknown startup priority "${priority}"; use ${STARTUP_PRIORITIES.join(", ")}.`);
    let resolve, reject;
    const promise = new Promise((done, fail) => { resolve = done; reject = fail; });
    promise.catch(noop);
    if (disposed || abortSignal?.aborted) { reject(abortReasonOf(disposed ? null : abortSignal)); return promise; }
    const labelled = typeof label === "string" && label.length > 0;
    const entry = {
      id: ++seq, task, priority, after: milestoneNames(after), label: labelled ? label : "task", labelled,
      signal: abortSignal, resolve, reject, waitMs: waitOf(waitMs), waitOver: false, cancelWait: null, countsBeforeIdle: false, startedAt: 0, detachAbort: noop,
    };
    entry.detachAbort = watchAbort(abortSignal, () => {
      const q = queues.get(entry.priority), idx = q.indexOf(entry);
      if (idx < 0) return;
      q.splice(idx, 1); stopWait(entry); entry.detachAbort(); entry.reject(abortReasonOf(abortSignal));
      if (entry.priority === "idle") { if (cancelIdleTask && !hasRunnable(["idle"])) { cancelIdleTask(); cancelIdleTask = null; } }
      else requestPump();
    });
    queues.get(priority).push(entry);
    if (layoutReached) armEntry(entry);
    if (priority === "idle") requestIdleTask(); else requestPump();
    return promise;
  }

  function makeGitRelease() {
    let released = false;
    return () => { if (released) return; released = true; gitSlotsInUse = Math.max(0, gitSlotsInUse - 1); handOffGitSlots(); };
  }

  function handOffGitSlots() {
    while (gitWaiters.length && (idleReached() || gitSlotsInUse < STARTUP_GIT_SLOTS)) {
      const w = gitWaiters.shift();
      w.detachAbort();
      if (idleReached()) w.resolve(noop);
      else { gitSlotsInUse += 1; w.resolve(makeGitRelease()); }
    }
  }

  function reachMilestone(name) {
    if (disposed || typeof name !== "string" || !name || reachedMilestones.has(name)) return;
    const marked = !idleReached();
    reachedMilestones.add(name);
    reportedMissing.delete(name);
    if (marked) { mark(name); reportSpan(app, `${STARTUP_MILESTONE_EVENT_PREFIX}${name}`, timing.monotonicNow()); }
    if (name === "layout") {
      layoutReached = true;
      idleDeadlineAt = timing.monotonicNow() + STARTUP_IDLE_DEADLINE_MS;
      for (const ws of milestoneWaiters.values()) for (const w of ws) armWaiter(w);
      for (const q of queues.values()) for (const e of q) armEntry(e);
    }
    if (name === "idle") {
      cancelIdleDeadline?.(); cancelIdleDeadline = null;
      cancelIdleWait?.(); cancelIdleWait = null;
      handOffGitSlots();
    }
    const waiters = milestoneWaiters.get(name);
    milestoneWaiters.delete(name);
    for (const w of waiters || []) { stopWait(w); w.detachAbort(); w.resolve(true); }
    requestPump();
    requestIdleTask();
  }

  function signal(name) {
    if (OWN_MILESTONES.includes(name)) { reportStartup(app, "warn", "startup.signal-refused", { milestone: name }); return; }
    reachMilestone(name);
  }

  function reset(name) {
    if (OWN_MILESTONES.includes(name)) { reportStartup(app, "warn", "startup.reset-refused", { milestone: name }); return; }
    if (!disposed && typeof name === "string") reachedMilestones.delete(name);
  }

  function when(name, { waitMs, signal: abortSignal = null } = {}) {
    if (typeof name === "string" && reachedMilestones.has(name)) return Promise.resolve(true);
    if (disposed || typeof name !== "string" || !name || abortSignal?.aborted) return Promise.resolve(false);
    return new Promise(resolve => {
      const waiter = { name, resolve, waitMs: waitOf(waitMs), cancelWait: null, detachAbort: noop };
      const set = milestoneWaiters.get(name) || new Set();
      set.add(waiter); milestoneWaiters.set(name, set);
      waiter.detachAbort = watchAbort(abortSignal, () => {
        const cur = milestoneWaiters.get(name);
        if (!cur?.delete(waiter)) return;
        if (!cur.size) milestoneWaiters.delete(name);
        stopWait(waiter); waiter.detachAbort(); resolve(false);
      });
      if (layoutReached) armWaiter(waiter);
    });
  }

  function gitSlot({ signal: abortSignal = null } = {}) {
    if (idleReached() || disposed) return Promise.resolve(noop);
    if (abortSignal?.aborted) return Promise.reject(abortReasonOf(abortSignal));
    if (gitSlotsInUse < STARTUP_GIT_SLOTS && !gitWaiters.length) { gitSlotsInUse += 1; return Promise.resolve(makeGitRelease()); }
    return new Promise((resolve, reject) => {
      const waiter = { resolve, reject, detachAbort: noop };
      waiter.detachAbort = watchAbort(abortSignal, () => {
        const idx = gitWaiters.indexOf(waiter);
        if (idx < 0) return;
        gitWaiters.splice(idx, 1); waiter.detachAbort(); reject(abortReasonOf(abortSignal));
      });
      gitWaiters.push(waiter);
    });
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    for (const c of [cancelPump, cancelIdleDeadline, cancelIdleWait, cancelIdleTask]) c?.();
    cancelPump = cancelIdleDeadline = cancelIdleWait = cancelIdleTask = null;
    const stopped = abortReasonOf(null);
    for (const q of queues.values()) for (const e of q.splice(0)) { stopWait(e); e.detachAbort(); e.reject(stopped); }
    for (const w of gitWaiters.splice(0)) { w.detachAbort(); w.resolve(noop); }
    const waiting = [...milestoneWaiters.values()];
    milestoneWaiters.clear();
    for (const ws of waiting) for (const w of ws) { stopWait(w); w.detachAbort(); w.resolve(false); }
  }

  const ws = app?.workspace;
  if (typeof ws?.onLayoutReady === "function") { try { ws.onLayoutReady(() => reachMilestone("layout")); } catch { reachMilestone("layout"); } }
  else reachMilestone("layout");

  return {
    schedule, signal, reset, when, reached: name => reachedMilestones.has(name),
    slice: (items, step, { budgetMs = STARTUP_SLICE_BUDGET_MS, signal: abortSignal = null } = {}) => {
      if (typeof step !== "function") throw new TypeError("slice needs a step function.");
      return sliceWork(Array.isArray(items) ? items : Array.from(items || []), step, { win: timing.win, signal: abortSignal, budgetMs: Number.isFinite(budgetMs) && budgetMs > 0 ? budgetMs : STARTUP_SLICE_BUDGET_MS });
    },
    gitSlot, mark, dispose,
  };
}

function startupScheduler(app) {
  if (!app || typeof app !== "object") throw new TypeError("startupScheduler needs the Obsidian app.");
  const existing = app[STARTUP_REGISTRY_KEY];
  if (existing && typeof existing.schedule === "function") return existing;
  const s = createStartupScheduler(app);
  const shared = Object.freeze({ revision: STARTUP_REVISION, milestones: STARTUP_MILESTONES, schedule: s.schedule, signal: s.signal, reset: s.reset, when: s.when, reached: s.reached, slice: s.slice, gitSlot: s.gitSlot, mark: s.mark });
  try { Object.defineProperty(app, STARTUP_REGISTRY_KEY, { value: shared, configurable: true, enumerable: false, writable: false }); }
  catch { app[STARTUP_REGISTRY_KEY] = shared; }
  return shared;
}

module.exports = {
  STARTUP_REGISTRY_KEY, STARTUP_REVISION, STARTUP_MILESTONES, STARTUP_PRIORITIES, STARTUP_GIT_SLOTS,
  STARTUP_MILESTONE_WAIT_MS, STARTUP_IDLE_DEADLINE_MS, STARTUP_IDLE_WAIT_MS, STARTUP_SLICE_BUDGET_MS,
  STARTUP_MARK_PREFIX, STARTUP_TASK_EVENT_PREFIX, STARTUP_MILESTONE_EVENT_PREFIX, startupScheduler, createStartupScheduler,
};
