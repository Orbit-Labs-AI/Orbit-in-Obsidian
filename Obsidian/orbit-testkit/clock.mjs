import assert from "node:assert/strict";

import { printsAs } from "./print.mjs";
import { nextTurn, realFileWork } from "./turn.mjs";

export const FRAME_MS = 16;
export const IDLE_DELAY_MS = 1;
export const IDLE_BUDGET_MS = 50;
export const DEFAULT_NOW = "2026-11-20T09:00:00.000Z";
export const HIDDEN_THROTTLE_MS = 1000;
const MAX_STEPS = 100_000;
const QUIET_TURNS = 2;
const PLANNING = Object.freeze(["setTimeout", "setInterval", "setImmediate", "requestAnimationFrame", "requestIdleCallback"]);
const MAX_TIMER_MS = 2 ** 31 - 1;
const EXCERPT_CHARS = 80;

const microtask = globalThis.queueMicrotask;
const RealDate = Date;
const installations = [];

function msOf(value) {
  const ms = typeof value === "number" ? value : value instanceof RealDate ? value.getTime() : RealDate.parse(value);
  if (!Number.isFinite(ms)) throw new Error(`Not a time: ${value}`);
  return ms;
}

function delayOf(value) {
  const ms = Number(value);
  if (!Number.isFinite(ms) || ms <= 0 || ms > MAX_TIMER_MS) return 0;
  return Math.trunc(ms);
}

function excerptOf(callback) {
  const text = String(callback).replace(/\s+/g, " ").trim();
  return text.length > EXCERPT_CHARS ? `${text.slice(0, EXCERPT_CHARS)}...` : text;
}

function dateClass(wallNow) {
  const Own = function Date(...args) {
    if (!new.target) return String(new RealDate(wallNow()));
    return Reflect.construct(RealDate, args.length ? args : [wallNow()], new.target);
  };
  Object.setPrototypeOf(Own, RealDate);
  Object.defineProperties(Own, { prototype: { value: RealDate.prototype }, length: { value: RealDate.length }, now: { value: () => wallNow(), writable: true, configurable: true } });
  return Own;
}

function installGlobals(t, globals) {
  const layer = { saved: new Map(), ended: false };
  const restore = () => {
    layer.ended = true;
    while (installations.at(-1)?.ended) {
      const { saved } = installations.pop();
      for (const [name, descriptor] of saved) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else delete globalThis[name];
      }
      saved.clear();
    }
  };
  installations.push(layer);
  try {
    for (const [name, value] of Object.entries(globals)) {
      layer.saved.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
      Object.defineProperty(globalThis, name, { value, configurable: true, writable: true, enumerable: true });
    }
    t?.after?.(restore);
    return restore;
  } catch (error) {
    restore();
    throw error;
  }
}

function throwAll(errors) {
  if (errors.length === 1) throw errors[0];
  if (errors.length) throw new AggregateError(errors, `${errors.length} callbacks of the clock threw; the first: ${errors[0]?.message ?? errors[0]}`);
}

export function createClock({ now = DEFAULT_NOW, platform = "darwin", onError = null } = {}) {
  let wallMs = msOf(now);
  let monotonicMs = 0;
  let awakeMs = 0;
  let nextId = 1;
  let nextOrder = 1;
  let hidden = false;
  let throttleMs = HIDDEN_THROTTLE_MS;
  let inFlight = 0;
  let frameAt = null;
  let closed = false;
  const entries = new Map();
  const thrown = [];
  const powerListeners = new Set();
  const visibilityListeners = new Set();
  const frameHooks = new Set();
  const errorSources = new Set();
  let renderId = 0;
  const waiters = [];
  const goals = [];
  let pumping = false;
  let governed = false;

  const fail = error => {
    if (onError) onError(error);
    else thrown.push(error);
  };
  const raise = () => throwAll(allThrown());

  let group = null;
  const add = (kind, callback, waitMs, args = [], extra = {}) => {
    if (typeof callback !== "function") throw new TypeError(`The callback of a ${kind} must be a function`);
    const id = nextId;
    nextId += 1;
    entries.set(id, { id, kind, callback, args, waitMs, at: awakeMs + waitMs, order: nextOrder, group, ...extra });
    nextOrder += 1;
    return id;
  };
  const clear = kinds => id => {
    const entry = entries.get(typeof id === "object" && id !== null ? Number(id) : id);
    if (entry && kinds.includes(entry.kind)) entries.delete(entry.id);
  };

  const host = {
    setTimeout: (callback, ms, ...args) => add("timeout", callback, delayOf(ms), args),
    clearTimeout: clear(["timeout", "interval"]),
    setInterval: (callback, ms, ...args) => {
      const everyMs = Math.max(1, delayOf(ms));
      return add("interval", callback, everyMs, args, { everyMs });
    },
    clearInterval: clear(["timeout", "interval"]),
    setImmediate: (callback, ...args) => add("immediate", callback, 0, args),
    clearImmediate: clear(["immediate"]),
    requestAnimationFrame: callback => {
      frameAt ??= awakeMs + FRAME_MS;
      return add("frame", callback, frameAt - awakeMs);
    },
    cancelAnimationFrame: clear(["frame"]),
    requestIdleCallback: (callback, options) => {
      const timeoutMs = delayOf(options?.timeout);
      return add("idle", callback, IDLE_DELAY_MS, [], { deadlineAt: timeoutMs ? awakeMs + timeoutMs : Infinity });
    },
    cancelIdleCallback: clear(["idle"]),
    queueMicrotask: microtask,
  };

  const throttled = entry => hidden && (entry.kind === "timeout" || entry.kind === "interval");
  const isFrame = entry => entry.kind === "frame" || entry.kind === "render";
  const dueAt = entry => {
    if (isFrame(entry)) return hidden ? Infinity : entry.at;
    if (entry.kind === "idle") return hidden ? entry.deadlineAt : Math.min(entry.at, entry.deadlineAt);
    return throttled(entry) ? Math.ceil(entry.at / throttleMs) * throttleMs : entry.at;
  };
  const isTask = entry => entry.kind !== "idle";
  const nextEntry = limit => {
    let best = null;
    let bestAt = Infinity;
    for (const entry of entries.values()) {
      const at = Math.max(awakeMs, dueAt(entry));
      if (at > limit) continue;
      const sooner = !best || at < bestAt || (at === bestAt && (isTask(entry) === isTask(best) ? entry.order < best.order : isTask(entry)));
      if (sooner) {
        best = entry;
        bestAt = at;
      }
    }
    return best && { entry: best, at: bestAt };
  };

  const pass = ms => {
    wallMs += ms;
    monotonicMs += ms;
    awakeMs += ms;
  };
  const passTo = at => {
    if (at > awakeMs) pass(at - awakeMs);
  };
  const call = (entry, ...args) => {
    try {
      entry.callback(...args);
    } catch (error) {
      fail(error);
    }
  };
  const wantFrame = () => {
    if (entries.has(renderId)) return;
    frameAt ??= awakeMs + FRAME_MS;
    const before = group;
    group = null;
    renderId = add("render", () => {}, frameAt - awakeMs);
    group = before;
  };
  const tellHooks = stage => {
    for (const hook of [...frameHooks]) {
      try {
        hook[stage]?.();
      } catch (error) {
        fail(error);
      }
    }
  };
  const runFrame = () => {
    entries.delete(renderId);
    tellHooks("before");
    const batch = [...entries.values()].filter(entry => entry.kind === "frame");
    frameAt = null;
    const startedAt = monotonicMs;
    for (const entry of batch) if (entries.delete(entry.id)) call(entry, startedAt);
    tellHooks("after");
    return batch.length;
  };
  const runIdle = (entry, budgetMs = IDLE_BUDGET_MS) => {
    entries.delete(entry.id);
    const didTimeout = awakeMs >= entry.deadlineAt;
    const endsAt = Math.min(awakeMs + budgetMs, hidden || frameAt === null ? Infinity : Math.max(awakeMs, frameAt));
    call(entry, { didTimeout, timeRemaining: () => (didTimeout ? 0 : Math.max(0, endsAt - awakeMs)) });
  };
  const run = entry => {
    if (isFrame(entry)) return runFrame();
    if (entry.kind === "idle") {
      runIdle(entry);
      return 1;
    }
    if (entry.kind === "interval") Object.assign(entry, { at: awakeMs + entry.everyMs, order: nextOrder++ });
    else entries.delete(entry.id);
    call(entry, ...entry.args);
    return 1;
  };

  const settle = async () => {
    for (let quiet = 0; quiet < QUIET_TURNS; quiet += 1) {
      await nextTurn();
      while (inFlight) {
        await new Promise(resolve => waiters.push(resolve));
        quiet = -1;
      }
      if (await realFileWork()) quiet = -1;
    }
  };

  const standstill = goal => {
    const waiting = clock.describe();
    return new Error(waiting.length ? `The promise did not settle within ${goal.maxMs} ms; still planned:\n${waiting.join("\n")}` : "The promise can never settle: no timer, frame, idle callback or file operation is left to wake it");
  };
  const allThrown = () => [...thrown.splice(0), ...[...errorSources].flatMap(source => source())];
  const finish = (goal, error = null) => {
    goals.splice(goals.indexOf(goal), 1);
    const broken = allThrown();
    if (broken.length) goal.reject(broken.length === 1 ? broken[0] : new AggregateError(broken, `${broken.length} callbacks of the clock threw; the first: ${broken[0]?.message ?? broken[0]}`));
    else if (error) goal.reject(error);
    else goal.resolve(goal.ran);
  };
  const pump = async () => {
    for (let step = 0; goals.length; step += 1) {
      await settle();
      const reached = goals.filter(goal => goal.reached());
      if (reached.length) {
        for (const goal of reached) finish(goal);
        step = 0;
        continue;
      }
      if (!goals.length) break;
      if (step > MAX_STEPS) {
        finish(goals.at(-1), new Error(`The clock ran more than ${MAX_STEPS} callbacks and is not done; the next one: ${clock.describe()[0]}`));
        continue;
      }
      const limit = Math.min(...goals.map(goal => goal.limit));
      const next = nextEntry(limit);
      if (next) {
        passTo(next.at);
        const ran = run(next.entry);
        for (const goal of goals) goal.ran += ran;
        continue;
      }
      const strict = goals.filter(goal => goal.limit === limit && goal.passes);
      if (strict.length) {
        passTo(limit);
        continue;
      }
      const stuck = goals.at(-1);
      finish(stuck, stuck.failure(stuck));
    }
    pumping = false;
  };
  const drive = goal => new Promise((resolve, reject) => {
    goals.push({ ran: 0, limit: Infinity, passes: false, failure: standstill, ...goal, resolve, reject });
    if (pumping) return;
    pumping = true;
    void pump();
  });
  const governedOnly = name => { throw new Error(`explore() moves this clock; ${name} would take a decision out of its hands`); };

  const clock = {
    ...host,
    platform,
    now: () => wallMs,
    monotonic: () => monotonicMs,
    get size() {
      return entries.size - Number(entries.has(renderId));
    },
    wantFrame,
    onFrame(hook) {
      frameHooks.add(hook);
      return () => frameHooks.delete(hook);
    },
    onVisibility(listener) {
      visibilityListeners.add(listener);
      return () => visibilityListeners.delete(listener);
    },
    errorsFrom(source) {
      errorSources.add(source);
      return () => errorSources.delete(source);
    },
    settle,
    advance(ms = 0) {
      if (governed) return new Promise(resolve => host.setTimeout(resolve, ms));
      const target = awakeMs + ms;
      return drive({ limit: target, passes: true, reached: () => awakeMs >= target && !nextEntry(target) });
    },
    async next() {
      await settle();
      const next = nextEntry(Infinity);
      if (!next) return false;
      passTo(next.at);
      run(next.entry);
      await settle();
      raise();
      return true;
    },
    async frame(count = 1) {
      let ran = 0;
      for (let index = 0; index < count; index += 1) {
        const target = frameAt ?? awakeMs + FRAME_MS;
        ran += await clock.advance(Math.max(0, target - awakeMs));
      }
      return ran;
    },
    drain({ maxMs = 3_600_000, intervals = false } = {}) {
      if (governed) governedOnly("drain()");
      const finite = () => [...entries.values()].some(entry => intervals || entry.kind !== "interval");
      return drive({ limit: awakeMs + maxMs, reached: () => !finite(), failure: () => new Error(`Work is still planned after ${maxMs} ms:\n${clock.describe().join("\n")}`) });
    },
    async until(promise, { maxMs = 3_600_000 } = {}) {
      if (governed) return promise;
      let settledYet = false;
      const watched = Promise.resolve(promise);
      watched.then(() => { settledYet = true; }, () => { settledYet = true; });
      await drive({ limit: awakeMs + maxMs, maxMs, reached: () => settledYet });
      return watched;
    },
    govern() {
      governed = true;
    },
    advanceSync(ms = 0) {
      const target = awakeMs + ms;
      for (let step = 0; ; step += 1) {
        if (step > MAX_STEPS) throw new Error(`The clock ran more than ${MAX_STEPS} callbacks within ${ms} ms`);
        const next = nextEntry(target);
        if (!next) break;
        passTo(next.at);
        run(next.entry);
      }
      passTo(target);
      raise();
    },
    frameSync() {
      const ran = runFrame();
      raise();
      return ran;
    },
    idleSync(budgetMs = IDLE_BUDGET_MS) {
      const batch = [...entries.values()].filter(entry => entry.kind === "idle").sort((left, right) => left.order - right.order);
      for (const entry of batch) if (entries.has(entry.id)) runIdle(entry, budgetMs);
      raise();
      return batch.length;
    },
    spend(ms) {
      pass(ms);
    },
    sleepComputer(ms) {
      for (const listener of [...powerListeners]) listener("suspend");
      wallMs += ms;
      if (platform === "win32") {
        monotonicMs += ms;
        awakeMs += ms;
      }
      for (const listener of [...powerListeners]) listener("resume");
    },
    setWallClock(value) {
      wallMs = msOf(value);
    },
    shiftWallClock(ms) {
      wallMs += ms;
    },
    hide({ everyMs = HIDDEN_THROTTLE_MS } = {}) {
      const changed = !hidden;
      hidden = true;
      throttleMs = everyMs;
      if (changed) for (const listener of [...visibilityListeners]) listener("hidden");
    },
    show() {
      const changed = hidden;
      hidden = false;
      if (frameAt !== null && frameAt < awakeMs) frameAt = awakeMs;
      if (changed) for (const listener of [...visibilityListeners]) listener("visible");
    },
    get hidden() {
      return hidden;
    },
    onPower(listener) {
      powerListeners.add(listener);
      return () => powerListeners.delete(listener);
    },
    track(work) {
      inFlight += 1;
      const release = () => {
        inFlight -= 1;
        for (const wake of waiters.splice(0)) wake();
      };
      const promise = Promise.resolve(work);
      promise.then(release, release);
      return promise;
    },
    get inFlight() {
      return inFlight;
    },
    pending() {
      return [...entries.values()]
        .map(entry => ({ kind: entry.kind, inMs: Math.max(0, dueAt(entry) - awakeMs), waitMs: entry.waitMs, callback: entry.callback }))
        .sort((left, right) => left.inMs - right.inMs);
    },
    describe() {
      return clock.pending().map(({ kind, inMs, callback }) => `${kind} in ${inMs} ms: ${excerptOf(callback)}`);
    },
    assertIdle({ allow = [] } = {}) {
      const left = clock.pending().filter(entry => entry.kind !== "render" && !allow.includes(entry.kind));
      assert.deepEqual(left.map(({ kind, inMs, callback }) => `${kind} in ${inMs} ms: ${excerptOf(callback)}`), [], "Nothing may stay planned on the clock");
    },
    clearAll() {
      entries.clear();
      frameAt = null;
    },
    device({ offsetMs = 0, random = Math.random } = {}) {
      const own = Symbol("device");
      const mine = make => (...args) => {
        const before = group;
        group = own;
        try {
          return make(...args);
        } finally {
          group = before;
        }
      };
      const planned = Object.fromEntries(PLANNING.map(name => [name, mine(host[name])]));
      return {
        source: clock,
        now: () => wallMs + offsetMs,
        monotonic: () => monotonicMs,
        random,
        platform,
        wantFrame,
        onFrame: clock.onFrame,
        onVisibility: clock.onVisibility,
        errorsFrom: clock.errorsFrom,
        hide: clock.hide,
        show: clock.show,
        get hidden() { return hidden; },
        ...host,
        ...planned,
        globals: () => clock.globals({ offsetMs, host: { ...host, ...planned }, plan: mine(add) }),
        pending: () => [...entries.values()].filter(entry => entry.group === own).length,
        stop() {
          for (const entry of [...entries.values()]) if (entry.group === own) entries.delete(entry.id);
        },
      };
    },
    globals({ offsetMs = 0, host: hostFunctions = host, plan = add } = {}) {
      const channelClass = class MessageChannel {
        constructor() {
          const make = () => ({
            onmessage: null,
            closed: false,
            start() {},
            close() { this.closed = true; },
            addEventListener(type, listener) { if (type === "message") this.onmessage = listener; },
            removeEventListener(type, listener) { if (type === "message" && this.onmessage === listener) this.onmessage = null; },
          });
          this.port1 = make();
          this.port2 = make();
          for (const [port, peer] of [[this.port1, this.port2], [this.port2, this.port1]]) {
            port.postMessage = data => {
              if (port.closed) return;
              plan("message", () => { if (!peer.closed) peer.onmessage?.({ data }); }, 0);
            };
          }
        }
      };
      return {
        ...hostFunctions,
        Date: dateClass(() => wallMs + offsetMs),
        performance: {
          now: () => monotonicMs,
          timeOrigin: wallMs + offsetMs - monotonicMs,
          mark: (name, options) => ({ name, startTime: monotonicMs, duration: 0, detail: options?.detail ?? null }),
          measure: name => ({ name, startTime: monotonicMs, duration: 0 }),
          getEntriesByName: () => [],
          getEntriesByType: () => [],
          clearMarks() {},
          clearMeasures() {},
        },
        MessageChannel: channelClass,
        scheduler: { yield: () => new Promise(resolve => plan("message", resolve, 0)) },
        sleep: ms => new Promise(resolve => hostFunctions.setTimeout(resolve, ms)),
      };
    },
    install(t, options) {
      if (closed) throw new Error("This clock was disposed");
      return installGlobals(t, clock.globals(options));
    },
    dispose() {
      closed = true;
      clock.clearAll();
      powerListeners.clear();
      visibilityListeners.clear();
      frameHooks.clear();
      errorSources.clear();
    },
  };
  return printsAs(clock, () => `clock at ${new RealDate(wallMs).toISOString()} with ${entries.size} planned`);
}

export async function withTimeZone(zone, work) {
  const before = process.env.TZ;
  process.env.TZ = zone;
  try {
    return await work();
  } finally {
    if (before === undefined) delete process.env.TZ;
    else process.env.TZ = before;
  }
}
