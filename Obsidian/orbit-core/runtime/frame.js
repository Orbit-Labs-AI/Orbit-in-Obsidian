"use strict";

const { frameBatched, hiddenWindow, yieldTurn } = require("./schedule");

const FRAME_SLICE_MS = 8;
const BACKGROUND_TIMEOUT_MS = 500;
const FRAME_FALLBACK_MS = 1000;
const FRAME_IDLE_FALLBACK_MS = 50;
const FRAME_REGISTRY_KEY = Symbol.for("orbit.frame.v1");
const FRAME_TASK_KEY_PATTERN = /^[^:\s]+:[^:\s]+:\S/;
const FRAME_UNCAUGHT_EVENT = "frame.uncaught";
const FRAME_CALLBACK_FAILED_EVENT = "frame.callback-failed";
const PRIORITY_USER_VISIBLE = "user-visible";
const PRIORITY_BACKGROUND = "background";

const hostOf = win => (win && typeof win === "object" ? win : globalThis);
const timerHostOf = host => (typeof host.setTimeout === "function" ? host : globalThis);
const clockOf = host => (host.performance && typeof host.performance.now === "function" ? () => host.performance.now() : () => Date.now());

function reportUncaught(win, error, event = FRAME_UNCAUGHT_EVENT, data = {}) {
  const host = hostOf(win);
  try {
    const sink = host.app?.orbitDiagnostics;
    if (sink && typeof sink.push === "function") {
      sink.push({ plugin: "orbit", level: "error", event, data: { ...data, error: require("./error-fields").errorFields(error) } });
      return;
    }
  } catch {}
  try { if (typeof host.reportError === "function") { host.reportError(error); return; } } catch {}
  globalThis.console?.error?.(error);
}

const contained = (host, run, phase) => (...args) => {
  try { run(...args); } catch (error) { reportUncaught(host, error, FRAME_CALLBACK_FAILED_EVENT, { phase }); }
};

function keyedTask(key) {
  if (key === undefined || key === null) return false;
  const kind = typeof key;
  if (kind === "object" || kind === "function" || kind === "symbol") return true;
  if (kind === "string" && FRAME_TASK_KEY_PATTERN.test(key)) return true;
  throw new TypeError("A task key is an object or Symbol its caller owns, or a string namespaced <plugin>:<view>:<what>.");
}

const removeFrom = (queue, item) => { const idx = queue.indexOf(item); if (idx >= 0) queue.splice(idx, 1); };

function later(win, run, delayMs) {
  const host = timerHostOf(hostOf(win));
  const handle = host.setTimeout(run, Math.max(0, Number(delayMs) || 0));
  return () => { try { host.clearTimeout(handle); } catch {} };
}

const turnPools = new WeakMap();

function postTurn(host, callback, phase = "turn") {
  const run = contained(host, callback, phase);
  let live = true;
  const Channel = host.MessageChannel;
  if (typeof Channel !== "function") {
    if (typeof host.setTimeout === "function") {
      const cancel = later(host, () => { if (!live) return; live = false; run(); }, 0);
      return () => { live = false; cancel(); };
    }
    yieldTurn().then(() => { if (!live) return; live = false; run(); });
    return () => { live = false; };
  }
  let pool = turnPools.get(host);
  if (!pool) turnPools.set(host, (pool = { queue: [], channel: null }));
  const closePool = () => {
    const ch = pool.channel;
    if (!ch) return;
    pool.channel = null;
    ch.port1.onmessage = null;
    try { ch.port1.close(); ch.port2.close(); } catch {}
  };
  const entry = { run, live: true };
  pool.queue.push(entry);
  if (!pool.channel) {
    const ch = new Channel();
    pool.channel = ch;
    ch.port1.onmessage = () => {
      const batch = pool.queue.splice(0);
      if (!pool.queue.length) closePool();
      for (const item of batch) if (item.live) { item.live = false; item.run(); }
    };
    ch.port2.postMessage(null);
  }
  return () => {
    if (!live) return;
    live = false;
    entry.live = false;
    const idx = pool.queue.indexOf(entry);
    if (idx >= 0) pool.queue.splice(idx, 1);
    if (!pool.queue.length) closePool();
  };
}

function requestFrame(host, callback) {
  if (hiddenWindow(host) || typeof host.requestAnimationFrame !== "function") return postTurn(host, callback, "frame");
  const run = contained(host, callback, "frame");
  let frame = null, timer = null, live = true;
  const cancel = () => {
    live = false;
    if (frame !== null) { try { host.cancelAnimationFrame?.(frame); } catch {} frame = null; }
    if (timer !== null) { try { host.clearTimeout?.(timer); } catch {} timer = null; }
  };
  const fire = () => { if (!live) return; cancel(); run(); };
  frame = host.requestAnimationFrame(fire);
  if (typeof host.setTimeout === "function") timer = host.setTimeout(fire, FRAME_FALLBACK_MS);
  return cancel;
}

function requestIdle(host, callback, timeoutMs) {
  const run = contained(host, callback, "idle");
  if (typeof host.requestIdleCallback === "function") {
    try {
      const handle = host.requestIdleCallback(run, { timeout: Math.max(1, Number(timeoutMs) || 1) });
      return () => { try { host.cancelIdleCallback?.(handle); } catch {} };
    } catch {}
  }
  return later(host, () => run({ didTimeout: true, timeRemaining: () => 0 }), FRAME_IDLE_FALLBACK_MS);
}

const nextFrame = (win, run) => { if (typeof run !== "function") throw new TypeError("nextFrame needs a function"); return requestFrame(hostOf(win), run); };
const nextTurn = (win, run) => { if (typeof run !== "function") throw new TypeError("nextTurn needs a function"); return postTurn(hostOf(win), run); };
const whenIdle = (win, run, timeoutMs) => { if (typeof run !== "function") throw new TypeError("whenIdle needs a function"); return requestIdle(hostOf(win), run, timeoutMs); };

function windowTiming(win) {
  const host = hostOf(win);
  const monotonicNow = clockOf(host);
  return Object.freeze({
    win: win && typeof win === "object" ? win : null,
    later: (run, delayMs) => later(host, run, delayMs),
    nextFrame: run => nextFrame(host, run),
    nextTurn: run => nextTurn(host, run),
    whenIdle: (run, timeoutMs) => whenIdle(host, run, timeoutMs),
    monotonicNow,
    wallNow: () => (host.Date && typeof host.Date.now === "function" ? host.Date.now() : Date.now()),
  });
}

function createFrameScheduler(host) {
  const now = clockOf(host);
  const reads = [], writes = [], visible = [], background = [];
  const keyed = new Map();
  let cancelFrame = null, cancelTaskTurn = null, cancelIdle = null, sliceEnd = null, turnActive = false;

  const idleAvailable = () => typeof host.requestIdleCallback === "function";
  const tasksWaitForTurn = () => visible.length > 0 || (background.length > 0 && !idleAvailable());

  function requestBackgroundIdle() {
    try {
      const handle = host.requestIdleCallback(runIdle, { timeout: BACKGROUND_TIMEOUT_MS });
      return () => { try { host.cancelIdleCallback?.(handle); } catch {} };
    } catch (error) { reportUncaught(host, error, FRAME_CALLBACK_FAILED_EVENT); return null; }
  }

  function reconcile() {
    if (turnActive) return;
    const tasksWaiting = tasksWaitForTurn();
    if (!tasksWaiting && cancelTaskTurn) { cancelTaskTurn(); cancelTaskTurn = null; }
    const frameNeeded = reads.length > 0 || writes.length > 0 || (tasksWaiting && !cancelTaskTurn);
    if (frameNeeded && !cancelFrame) cancelFrame = requestFrame(host, runFrame);
    else if (!frameNeeded && cancelFrame) { cancelFrame(); cancelFrame = null; }
    const idleNeeded = background.length > 0 && idleAvailable();
    if (idleNeeded && !cancelIdle) cancelIdle = requestBackgroundIdle();
    else if (!idleNeeded && cancelIdle) { cancelIdle(); cancelIdle = null; }
  }

  function runJob(job, phase) {
    if (!job.live) return;
    job.live = false;
    try { job.fn(); } catch (error) { reportUncaught(host, error, FRAME_CALLBACK_FAILED_EVENT, { phase }); }
  }

  function runFrame() {
    cancelFrame = null;
    turnActive = true;
    sliceEnd = now() + FRAME_SLICE_MS;
    try {
      for (const job of reads.splice(0)) runJob(job, "read");
      for (const job of writes.splice(0)) runJob(job, "write");
    } finally { sliceEnd = null; turnActive = false; }
    if (tasksWaitForTurn() && !cancelTaskTurn) cancelTaskTurn = postTurn(host, runTaskTurn);
    reconcile();
  }

  function runTask(record) {
    if (record.hasKey && keyed.get(record.key) === record) keyed.delete(record.key);
    record.unwatch();
    if (record.signal?.aborted) { record.resolve(undefined); return; }
    try { record.resolve(record.fn()); } catch (error) { record.reject(error); }
  }

  function drain(lanes, limitMs) {
    turnActive = true;
    sliceEnd = now() + limitMs;
    let ran = 0;
    try {
      for (const lane of lanes) {
        while (lane.length > 0 && (ran === 0 || now() < sliceEnd)) { runTask(lane.shift()); ran += 1; }
        if (lane.length > 0) break;
      }
    } finally { sliceEnd = null; turnActive = false; }
  }

  function runTaskTurn() {
    cancelTaskTurn = null;
    drain(idleAvailable() ? [visible] : [visible, background], FRAME_SLICE_MS);
    reconcile();
  }

  function runIdle(deadline) {
    cancelIdle = null;
    const timedOut = Boolean(deadline?.didTimeout);
    const remaining = typeof deadline?.timeRemaining === "function" ? Math.max(0, Number(deadline.timeRemaining()) || 0) : 0;
    if (timedOut || (remaining > 0 && visible.length === 0)) {
      drain([background], timedOut ? FRAME_SLICE_MS : Math.min(FRAME_SLICE_MS, remaining));
    }
    reconcile();
  }

  function drop(record) {
    record.unwatch();
    removeFrom(record.lane, record);
    if (record.hasKey && keyed.get(record.key) === record) keyed.delete(record.key);
    record.resolve(undefined);
    reconcile();
  }

  function createTask(fn, signal, lane, hasKey, key) {
    let resolve, reject;
    const promise = new Promise((done, fail) => { resolve = done; reject = fail; });
    const record = { fn, lane, hasKey, key, signal: null, promise, resolve, reject, release: null };
    record.unwatch = () => { record.release?.(); record.release = null; };
    record.watch = next => {
      record.unwatch();
      record.signal = next || null;
      if (!next) return;
      const onAbort = () => drop(record);
      next.addEventListener("abort", onAbort, { once: true });
      record.release = () => next.removeEventListener("abort", onAbort);
    };
    record.watch(signal);
    return record;
  }

  function task(fn, { priority = PRIORITY_USER_VISIBLE, signal = null, key } = {}) {
    if (typeof fn !== "function") throw new TypeError("frameScheduler().task needs a function");
    const hasKey = keyedTask(key);
    if (signal?.aborted) return Promise.resolve(undefined);
    const lane = priority === PRIORITY_BACKGROUND ? background : visible;
    const pending = hasKey ? keyed.get(key) : null;
    if (pending) {
      pending.fn = fn;
      pending.watch(signal);
      if (lane === visible && pending.lane === background) {
        removeFrom(background, pending);
        pending.lane = visible;
        visible.push(pending);
      }
      reconcile();
      return pending.promise;
    }
    const record = createTask(fn, signal, lane, hasKey, key);
    lane.push(record);
    if (hasKey) keyed.set(key, record);
    reconcile();
    return record.promise;
  }

  function enqueue(queue, fn, name) {
    if (typeof fn !== "function") throw new TypeError(`frameScheduler().${name} needs a function`);
    const job = { fn, live: true };
    queue.push(job);
    reconcile();
    return () => { if (!job.live) return; job.live = false; removeFrom(queue, job); reconcile(); };
  }

  return Object.freeze({
    read: fn => enqueue(reads, fn, "read"),
    write: fn => enqueue(writes, fn, "write"),
    task,
    budget: () => (sliceEnd === null ? FRAME_SLICE_MS : Math.max(0, sliceEnd - now())),
  });
}

function frameScheduler(win) {
  const host = hostOf(win);
  let shared = null;
  try { shared = host[FRAME_REGISTRY_KEY]; } catch {}
  if (shared && typeof shared.read === "function" && typeof shared.write === "function" && typeof shared.task === "function" && typeof shared.budget === "function") return shared;
  const scheduler = createFrameScheduler(host);
  try { Object.defineProperty(host, FRAME_REGISTRY_KEY, { value: scheduler, configurable: true, enumerable: false, writable: false }); } catch {}
  return scheduler;
}

function yieldSlice(host, signal) {
  if (signal?.aborted) return Promise.resolve(false);
  if (typeof host.scheduler?.yield === "function") {
    try {
      const pending = host.scheduler.yield();
      if (pending && typeof pending.then === "function") {
        const resumed = () => !signal?.aborted;
        return pending.then(resumed, resumed);
      }
    } catch {}
  }
  return new Promise(resolve => {
    let cancel = null;
    const onAbort = () => { cancel?.(); resolve(false); };
    signal?.addEventListener("abort", onAbort, { once: true });
    cancel = requestFrame(host, () => { signal?.removeEventListener("abort", onAbort); resolve(true); });
  });
}

async function sliceWork(items, step, { win = null, signal = null, budgetMs = FRAME_SLICE_MS, onSlice = null } = {}) {
  if (typeof step !== "function") throw new TypeError("sliceWork needs a step function");
  const list = items ?? [], host = hostOf(win), now = clockOf(host);
  const sliceMs = Math.min(FRAME_SLICE_MS, Math.max(0, Number(budgetMs) || 0)) || FRAME_SLICE_MS;
  let completed = 0, available = Math.min(sliceMs, frameScheduler(host).budget());
  while (completed < list.length) {
    if (signal?.aborted) return { done: false, completed };
    if (available > 0) {
      const sliceEnd = now() + available;
      do { step(list[completed], completed); completed += 1; }
      while (completed < list.length && !signal?.aborted && now() < sliceEnd);
      if (typeof onSlice === "function") {
        try { onSlice({ completed, total: list.length }); } catch (error) { reportUncaught(host, error, FRAME_CALLBACK_FAILED_EVENT, { phase: "slice" }); }
      }
      if (completed >= list.length) break;
      if (signal?.aborted) return { done: false, completed };
    }
    if (!(await yieldSlice(host, signal))) return { done: false, completed };
    available = sliceMs;
  }
  return { done: true, completed };
}

function createRenderRun() {
  let current = null;
  const abortRun = run => { if (!run.controller.signal.aborted) run.controller.abort(); };
  return Object.freeze({
    begin() {
      if (current) abortRun(current);
      const controller = new AbortController(), run = { controller };
      current = run;
      return Object.freeze({
        signal: controller.signal,
        isCurrent: () => current === run && !controller.signal.aborted,
        end: () => { if (current === run) current = null; },
      });
    },
    abort() { if (!current) return; abortRun(current); current = null; },
  });
}

module.exports = {
  FRAME_SLICE_MS, BACKGROUND_TIMEOUT_MS, FRAME_FALLBACK_MS, FRAME_IDLE_FALLBACK_MS, FRAME_CALLBACK_FAILED_EVENT,
  frameScheduler, sliceWork, createRenderRun, reportUncaught, nextFrame, nextTurn, whenIdle, windowTiming,
  frameBatched, hiddenWindow, yieldTurn,
};
