"use strict";

const { sliceWork, windowTiming } = require("./frame");
const { windowOf } = require("./visibility");

const STARTUP_REGISTRY_KEY = Symbol.for("orbit.startup.v1");
const STARTUP_REVISION = 1;
const STARTUP_MILESTONES = Object.freeze([
  "layout",
  "identity:actor",
  "identity:journal",
  "identity:workspace",
  "identity:reminders",
  "sync:first-cycle",
  "personal:started",
  "idle",
]);
const STARTUP_PRIORITIES = Object.freeze(["visible", "user", "background", "idle"]);
const STARTUP_GIT_SLOTS = 2;
const STARTUP_MILESTONE_WAIT_MS = 60000;
const STARTUP_IDLE_DEADLINE_MS = 30000;
const STARTUP_IDLE_WAIT_MS = 1000;
const STARTUP_SLICE_BUDGET_MS = 8;
const STARTUP_MARK_PREFIX = "orbit:";
const STARTUP_TASK_EVENT_PREFIX = "startup.task.";
const STARTUP_MILESTONE_EVENT_PREFIX = "startup.milestone.";
const STARTUP_PRIORITIES_BEFORE_IDLE = Object.freeze(["visible", "user", "background"]);
const STARTUP_OWN_MILESTONES = Object.freeze(["layout", "idle"]);

const releaseNothing = () => {};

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
    const fields = level === "error" ? { ...data, error: errorFields(failure) } : data;
    sinkOf(app).push({ plugin: "orbit", level, event, data: fields });
  } catch { return; }
}

function reportStartupSpan(app, event, ms, data) {
  if (!app || typeof app !== "object" || !Number.isFinite(ms)) return;
  try {
    const { sinkOf } = require("./diagnostics");
    const sink = sinkOf(app);
    if (typeof sink.sleptWithin === "function" && sink.sleptWithin(ms)) return;
    sink.push({ plugin: "orbit", level: "perf", event, ms, data, keep: true });
  } catch { return; }
}

function milestoneNames(after) {
  const list = Array.isArray(after) ? after : after === undefined || after === null ? [] : [after];
  return [...new Set(list.filter(name => typeof name === "string" && name))];
}

function waitOf(waitMs) {
  if (waitMs === undefined || waitMs === null) return STARTUP_MILESTONE_WAIT_MS;
  const number = Number(waitMs);
  return Number.isFinite(number) && number >= 0 ? number : STARTUP_MILESTONE_WAIT_MS;
}

function createStartupScheduler(app) {
  const timing = windowTiming(windowOf(app));
  const reachedMilestones = new Set();
  const reportedMissing = new Set();
  const milestoneWaiters = new Map();
  const queues = new Map(STARTUP_PRIORITIES.map(priority => [priority, []]));
  const gitWaiters = [];
  let sequence = 0;
  let layoutReached = false;
  let disposed = false;
  let runningBeforeIdle = 0;
  let gitSlotsInUse = 0;
  let cancelPump = null;
  let cancelIdleDeadline = null;
  let idleDeadlineAt = 0;
  let cancelIdleWait = null;
  let cancelIdleTask = null;

  const idleReached = () => reachedMilestones.has("idle");
  const afterSatisfied = entry => entry.waitOver || entry.after.every(name => reachedMilestones.has(name));

  function mark(label) {
    if (typeof label !== "string" || !label) return;
    const performance = timing.win?.performance;
    const timeline = performance && typeof performance.mark === "function" ? performance : globalThis.performance;
    try { timeline?.mark?.(`${STARTUP_MARK_PREFIX}${label}`); } catch { return; }
  }

  function reportMissed(names, label) {
    const fresh = names.filter(name => !reportedMissing.has(name));
    if (!fresh.length) return;
    for (const name of fresh) reportedMissing.add(name);
    reportStartup(app, "warn", "startup.milestones-missed", label ? { milestones: fresh, label } : { milestones: fresh });
  }

  function stopWait(holder) {
    holder.cancelWait?.();
    holder.cancelWait = null;
  }

  function armWaiter(waiter) {
    if (waiter.cancelWait || disposed) return;
    waiter.cancelWait = timing.later(() => {
      waiter.cancelWait = null;
      const waiters = milestoneWaiters.get(waiter.name);
      if (!waiters?.delete(waiter)) return;
      if (!waiters.size) milestoneWaiters.delete(waiter.name);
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
      const missed = entry.after.filter(name => !reachedMilestones.has(name));
      if (missed.length) reportMissed(missed, entry.labelled ? entry.label : "");
      if (entry.priority === "idle") requestIdleTask();
      else requestPump();
    }, entry.waitMs);
  }

  function takeRunnable(priorities) {
    for (const priority of priorities) {
      const queue = queues.get(priority);
      const index = queue.findIndex(afterSatisfied);
      if (index >= 0) return queue.splice(index, 1)[0];
    }
    return null;
  }

  function hasRunnable(priorities) {
    return priorities.some(priority => queues.get(priority).some(afterSatisfied));
  }

  function workBeforeIdle() {
    return runningBeforeIdle > 0 || STARTUP_PRIORITIES_BEFORE_IDLE.some(priority => queues.get(priority).length > 0);
  }

  function holdIdleDeadline() {
    if (disposed || !layoutReached || idleReached()) return;
    if (!workBeforeIdle()) {
      cancelIdleDeadline?.();
      cancelIdleDeadline = null;
      return;
    }
    if (cancelIdleDeadline) return;
    cancelIdleDeadline = timing.later(() => {
      cancelIdleDeadline = null;
      reachMilestone("idle");
    }, Math.max(0, idleDeadlineAt - timing.monotonicNow()));
  }

  function requestPump() {
    if (disposed || !layoutReached) return;
    holdIdleDeadline();
    if (!hasRunnable(STARTUP_PRIORITIES_BEFORE_IDLE)) {
      cancelPump?.();
      cancelPump = null;
      considerIdle();
      return;
    }
    if (!cancelPump) cancelPump = timing.nextTurn(pump);
  }

  function pump() {
    cancelPump = null;
    if (disposed || !layoutReached) return;
    const entry = takeRunnable(STARTUP_PRIORITIES_BEFORE_IDLE);
    if (entry) start(entry);
    requestPump();
  }

  function considerIdle() {
    if (disposed || idleReached() || cancelIdleWait) return;
    if (runningBeforeIdle > 0 || hasRunnable(STARTUP_PRIORITIES_BEFORE_IDLE)) return;
    cancelIdleWait = timing.whenIdle(() => {
      cancelIdleWait = null;
      if (disposed || idleReached()) return;
      if (runningBeforeIdle > 0 || hasRunnable(STARTUP_PRIORITIES_BEFORE_IDLE)) return;
      reachMilestone("idle");
    }, STARTUP_IDLE_WAIT_MS);
  }

  function releaseIdleTask() {
    if (!cancelIdleTask || hasRunnable(["idle"])) return;
    cancelIdleTask();
    cancelIdleTask = null;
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
      reportStartupSpan(app, `${STARTUP_TASK_EVENT_PREFIX}${entry.label}`, timing.monotonicNow() - entry.startedAt, { priority: entry.priority });
    }
    if (outcome.failed) {
      reportStartup(app, "error", "startup.task-failed", { label: entry.label, priority: entry.priority }, outcome.error);
      entry.reject(outcome.error);
    } else {
      entry.resolve(outcome.value);
    }
    if (entry.countsBeforeIdle) requestPump();
  }

  function start(entry) {
    stopWait(entry);
    entry.detachAbort();
    if (entry.signal?.aborted) {
      entry.reject(abortReasonOf(entry.signal));
      return;
    }
    entry.countsBeforeIdle = entry.priority !== "idle";
    if (entry.countsBeforeIdle) runningBeforeIdle += 1;
    entry.startedAt = timing.monotonicNow();
    const missed = entry.after.filter(name => !reachedMilestones.has(name));
    let result;
    try { result = entry.task({ signal: entry.signal || null, missed }); }
    catch (error) { settle(entry, { failed: true, error }); return; }
    Promise.resolve(result).then(
      value => settle(entry, { value }),
      error => settle(entry, { failed: true, error }),
    );
  }

  function schedule(task, { priority = "background", after = [], label = "", signal: abortSignal = null, waitMs } = {}) {
    if (typeof task !== "function") throw new TypeError("schedule needs a task function.");
    if (!STARTUP_PRIORITIES.includes(priority)) {
      throw new RangeError(`Unknown startup priority "${priority}"; use ${STARTUP_PRIORITIES.join(", ")}.`);
    }
    const labelled = typeof label === "string" && label.length > 0;
    let resolve;
    let reject;
    const promise = new Promise((done, fail) => { resolve = done; reject = fail; });
    promise.catch(releaseNothing);
    if (disposed) {
      reject(abortReasonOf(null));
      return promise;
    }
    if (abortSignal?.aborted) {
      reject(abortReasonOf(abortSignal));
      return promise;
    }
    const entry = {
      id: ++sequence,
      task,
      priority,
      after: milestoneNames(after),
      label: labelled ? label : "task",
      labelled,
      signal: abortSignal,
      resolve,
      reject,
      waitMs: waitOf(waitMs),
      waitOver: false,
      cancelWait: null,
      countsBeforeIdle: false,
      startedAt: 0,
      detachAbort: releaseNothing,
    };
    if (abortSignal && typeof abortSignal.addEventListener === "function") {
      const onAbort = () => {
        const queue = queues.get(entry.priority);
        const index = queue.indexOf(entry);
        if (index < 0) return;
        queue.splice(index, 1);
        stopWait(entry);
        entry.detachAbort();
        entry.reject(abortReasonOf(abortSignal));
        if (entry.priority === "idle") releaseIdleTask();
        else requestPump();
      };
      abortSignal.addEventListener("abort", onAbort, { once: true });
      entry.detachAbort = () => {
        entry.detachAbort = releaseNothing;
        abortSignal.removeEventListener?.("abort", onAbort);
      };
    }
    queues.get(priority).push(entry);
    if (layoutReached) armEntry(entry);
    if (priority === "idle") requestIdleTask();
    else requestPump();
    return promise;
  }

  function onLayout() {
    layoutReached = true;
    idleDeadlineAt = timing.monotonicNow() + STARTUP_IDLE_DEADLINE_MS;
    for (const waiters of milestoneWaiters.values()) for (const waiter of waiters) armWaiter(waiter);
    for (const queue of queues.values()) for (const entry of queue) armEntry(entry);
  }

  function onIdle() {
    cancelIdleDeadline?.();
    cancelIdleDeadline = null;
    cancelIdleWait?.();
    cancelIdleWait = null;
    handOffGitSlots();
  }

  function signal(name) {
    if (STARTUP_OWN_MILESTONES.includes(name)) {
      reportStartup(app, "warn", "startup.signal-refused", { milestone: name });
      return;
    }
    reachMilestone(name);
  }

  function reset(name) {
    if (STARTUP_OWN_MILESTONES.includes(name)) {
      reportStartup(app, "warn", "startup.reset-refused", { milestone: name });
      return;
    }
    if (disposed || typeof name !== "string") return;
    reachedMilestones.delete(name);
  }

  function reachMilestone(name) {
    if (disposed || typeof name !== "string" || !name || reachedMilestones.has(name)) return;
    const marked = !idleReached();
    reachedMilestones.add(name);
    reportedMissing.delete(name);
    if (marked) {
      mark(name);
      reportStartupSpan(app, `${STARTUP_MILESTONE_EVENT_PREFIX}${name}`, timing.monotonicNow());
    }
    if (name === "layout") onLayout();
    if (name === "idle") onIdle();
    const waiters = milestoneWaiters.get(name);
    milestoneWaiters.delete(name);
    for (const waiter of waiters || []) {
      stopWait(waiter);
      waiter.detachAbort();
      waiter.resolve(true);
    }
    requestPump();
    requestIdleTask();
  }

  function when(name, { waitMs, signal: abortSignal = null } = {}) {
    if (typeof name === "string" && reachedMilestones.has(name)) return Promise.resolve(true);
    if (disposed || typeof name !== "string" || !name || abortSignal?.aborted) return Promise.resolve(false);
    return new Promise(resolve => {
      const waiter = { name, resolve, waitMs: waitOf(waitMs), cancelWait: null, detachAbort: releaseNothing };
      const waiters = milestoneWaiters.get(name) || new Set();
      waiters.add(waiter);
      milestoneWaiters.set(name, waiters);
      if (abortSignal && typeof abortSignal.addEventListener === "function") {
        const onAbort = () => {
          const current = milestoneWaiters.get(name);
          if (!current?.delete(waiter)) return;
          if (!current.size) milestoneWaiters.delete(name);
          stopWait(waiter);
          waiter.detachAbort();
          resolve(false);
        };
        abortSignal.addEventListener("abort", onAbort, { once: true });
        waiter.detachAbort = () => {
          waiter.detachAbort = releaseNothing;
          abortSignal.removeEventListener?.("abort", onAbort);
        };
      }
      if (layoutReached) armWaiter(waiter);
    });
  }

  function reached(name) {
    return reachedMilestones.has(name);
  }

  async function slice(items, step, { budgetMs = STARTUP_SLICE_BUDGET_MS, signal: abortSignal = null } = {}) {
    if (typeof step !== "function") throw new TypeError("slice needs a step function.");
    const list = Array.isArray(items) ? items : Array.from(items || []);
    const budget = Number.isFinite(budgetMs) && budgetMs > 0 ? budgetMs : STARTUP_SLICE_BUDGET_MS;
    return sliceWork(list, step, { win: timing.win, signal: abortSignal, budgetMs: budget });
  }

  function makeGitRelease() {
    let released = false;
    return () => {
      if (released) return;
      released = true;
      gitSlotsInUse = Math.max(0, gitSlotsInUse - 1);
      handOffGitSlots();
    };
  }

  function handOffGitSlots() {
    while (gitWaiters.length && (idleReached() || gitSlotsInUse < STARTUP_GIT_SLOTS)) {
      const waiter = gitWaiters.shift();
      waiter.detachAbort();
      if (idleReached()) {
        waiter.resolve(releaseNothing);
      } else {
        gitSlotsInUse += 1;
        waiter.resolve(makeGitRelease());
      }
    }
  }

  function gitSlot({ signal: abortSignal = null } = {}) {
    if (idleReached() || disposed) return Promise.resolve(releaseNothing);
    if (abortSignal?.aborted) return Promise.reject(abortReasonOf(abortSignal));
    if (gitSlotsInUse < STARTUP_GIT_SLOTS && !gitWaiters.length) {
      gitSlotsInUse += 1;
      return Promise.resolve(makeGitRelease());
    }
    return new Promise((resolve, reject) => {
      const waiter = { resolve, reject, detachAbort: releaseNothing };
      if (abortSignal && typeof abortSignal.addEventListener === "function") {
        const onAbort = () => {
          const index = gitWaiters.indexOf(waiter);
          if (index < 0) return;
          gitWaiters.splice(index, 1);
          waiter.detachAbort();
          reject(abortReasonOf(abortSignal));
        };
        abortSignal.addEventListener("abort", onAbort, { once: true });
        waiter.detachAbort = () => {
          waiter.detachAbort = releaseNothing;
          abortSignal.removeEventListener?.("abort", onAbort);
        };
      }
      gitWaiters.push(waiter);
    });
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    for (const cancel of [cancelPump, cancelIdleDeadline, cancelIdleWait, cancelIdleTask]) cancel?.();
    cancelPump = cancelIdleDeadline = cancelIdleWait = cancelIdleTask = null;
    const stopped = abortReasonOf(null);
    for (const queue of queues.values()) {
      for (const entry of queue.splice(0)) {
        stopWait(entry);
        entry.detachAbort();
        entry.reject(stopped);
      }
    }
    for (const waiter of gitWaiters.splice(0)) {
      waiter.detachAbort();
      waiter.resolve(releaseNothing);
    }
    const waiting = [...milestoneWaiters.values()];
    milestoneWaiters.clear();
    for (const waiters of waiting) {
      for (const waiter of waiters) {
        stopWait(waiter);
        waiter.detachAbort();
        waiter.resolve(false);
      }
    }
  }

  const workspace = app?.workspace;
  if (workspace && typeof workspace.onLayoutReady === "function") {
    try { workspace.onLayoutReady(() => reachMilestone("layout")); }
    catch { reachMilestone("layout"); }
  } else {
    reachMilestone("layout");
  }

  return { schedule, signal, reset, when, reached, slice, gitSlot, mark, dispose };
}

function startupScheduler(app) {
  if (!app || typeof app !== "object") throw new TypeError("startupScheduler needs the Obsidian app.");
  const existing = app[STARTUP_REGISTRY_KEY];
  if (existing && typeof existing.schedule === "function") return existing;
  const scheduler = createStartupScheduler(app);
  const shared = Object.freeze({
    revision: STARTUP_REVISION,
    milestones: STARTUP_MILESTONES,
    schedule: scheduler.schedule,
    signal: scheduler.signal,
    reset: scheduler.reset,
    when: scheduler.when,
    reached: scheduler.reached,
    slice: scheduler.slice,
    gitSlot: scheduler.gitSlot,
    mark: scheduler.mark,
  });
  try { Object.defineProperty(app, STARTUP_REGISTRY_KEY, { value: shared, configurable: true, enumerable: false, writable: false }); }
  catch { app[STARTUP_REGISTRY_KEY] = shared; }
  return shared;
}

module.exports = {
  STARTUP_REGISTRY_KEY,
  STARTUP_REVISION,
  STARTUP_MILESTONES,
  STARTUP_PRIORITIES,
  STARTUP_GIT_SLOTS,
  STARTUP_MILESTONE_WAIT_MS,
  STARTUP_IDLE_DEADLINE_MS,
  STARTUP_IDLE_WAIT_MS,
  STARTUP_SLICE_BUDGET_MS,
  STARTUP_MARK_PREFIX,
  STARTUP_TASK_EVENT_PREFIX,
  STARTUP_MILESTONE_EVENT_PREFIX,
  startupScheduler,
  createStartupScheduler,
};
