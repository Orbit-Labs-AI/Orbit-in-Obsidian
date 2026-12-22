import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { describeApp, describeDocument, describeHost, describeWindow, printsAs } from "../../../orbit-testkit/print.mjs";

const require = createRequire(import.meta.url);

export function freshModule(moduleUrl) {
  const resolved = require.resolve(fileURLToPath(moduleUrl));
  delete require.cache[resolved];
  const copy = require(resolved);
  delete require.cache[resolved];
  return copy;
}

export async function drainMicrotasks(turns = 3) {
  for (let turn = 0; turn < turns; turn++) await new Promise(resolve => setImmediate(resolve));
}

export function createClock(start = 1000) {
  let now = start;
  let nextId = 1;
  let order = 0;
  const timers = new Map();
  const frames = new Map();
  const idles = new Map();

  function nextDue(limit) {
    let best = null;
    for (const [id, timer] of timers) {
      if (timer.at > limit) continue;
      if (!best || timer.at < best.at || (timer.at === best.at && timer.order < best.order)) {
        best = { at: timer.at, order: timer.order, run: () => { timers.delete(id); timer.fn(); } };
      }
    }
    for (const [id, idle] of idles) {
      if (idle.timeoutAt > limit) continue;
      if (!best || idle.timeoutAt < best.at || (idle.timeoutAt === best.at && idle.order < best.order)) {
        best = { at: idle.timeoutAt, order: idle.order, run: () => { idles.delete(id); idle.fn({ didTimeout: true, timeRemaining: () => 0 }); } };
      }
    }
    return best;
  }

  const clock = {
    get now() { return now; },
    setTimeout(fn, delayMs = 0) {
      const id = nextId++;
      timers.set(id, { at: now + Math.max(0, Number(delayMs) || 0), fn, order: order++ });
      return id;
    },
    clearTimeout(id) { timers.delete(id); },
    requestAnimationFrame(fn) {
      const id = nextId++;
      frames.set(id, fn);
      return id;
    },
    cancelAnimationFrame(id) { frames.delete(id); },
    requestIdleCallback(fn, options = {}) {
      const id = nextId++;
      const timeout = Number(options?.timeout);
      idles.set(id, { fn, timeoutAt: Number.isFinite(timeout) && timeout > 0 ? now + timeout : Infinity, order: order++ });
      return id;
    },
    cancelIdleCallback(id) { idles.delete(id); },
    pending() { return { timers: timers.size, frames: frames.size, idles: idles.size }; },
    timerDelays() { return [...timers.values()].map(timer => timer.at - now).sort((a, b) => a - b); },
    async advance(delayMs = 0) {
      const target = now + delayMs;
      for (let step = 0; step < 100000; step++) {
        await drainMicrotasks();
        const due = nextDue(Math.max(target, now));
        if (!due) {
          now = Math.max(target, now);
          await drainMicrotasks();
          return;
        }
        now = Math.max(now, due.at);
        due.run();
      }
      throw new Error("The fake clock ran more than 100000 callbacks in one advance.");
    },
    async frame() {
      const callbacks = [...frames.values()];
      frames.clear();
      for (const fn of callbacks) fn(now);
      await drainMicrotasks();
      return callbacks.length;
    },
    async idle(timeRemainingMs = 50) {
      const callbacks = [...idles.values()].sort((a, b) => a.order - b.order);
      idles.clear();
      for (const idle of callbacks) idle.fn({ didTimeout: false, timeRemaining: () => timeRemainingMs });
      await drainMicrotasks();
      return callbacks.length;
    },
    async runNext() {
      await drainMicrotasks();
      const due = nextDue(now);
      if (!due) return false;
      due.run();
      await drainMicrotasks();
      return true;
    },
    tick(ms) { now += ms; },
  };
  return clock;
}

export function createDocument(win, { hidden = false } = {}) {
  const listeners = new Map();
  const doc = {
    nodeType: 9,
    defaultView: win,
    hidden,
    get visibilityState() { return doc.hidden ? "hidden" : "visible"; },
    addEventListener(type, fn) {
      const set = listeners.get(type) || new Set();
      set.add(fn);
      listeners.set(type, set);
    },
    removeEventListener(type, fn) { listeners.get(type)?.delete(fn); },
    listenerCount(type) {
      if (type) return listeners.get(type)?.size || 0;
      let total = 0;
      for (const set of listeners.values()) total += set.size;
      return total;
    },
    setHidden(value) {
      doc.hidden = Boolean(value);
      for (const fn of [...(listeners.get("visibilitychange") || [])]) fn({ type: "visibilitychange" });
    },
  };
  return doc;
}

export function createWindow(clock, { hidden = false, frames = true, idle = true, resizeObserver = false } = {}) {
  const marks = [];
  const observers = new Set();
  const win = {
    setTimeout: (fn, delayMs) => clock.setTimeout(fn, delayMs),
    clearTimeout: id => clock.clearTimeout(id),
    performance: { now: () => clock.now, mark: name => { marks.push(name); } },
    Date: { now: () => clock.now },
    marks,
    observers,
  };
  if (frames) {
    win.requestAnimationFrame = fn => clock.requestAnimationFrame(fn);
    win.cancelAnimationFrame = id => clock.cancelAnimationFrame(id);
  }
  if (idle) {
    win.requestIdleCallback = (fn, options) => clock.requestIdleCallback(fn, options);
    win.cancelIdleCallback = id => clock.cancelIdleCallback(id);
  }
  if (resizeObserver) {
    win.ResizeObserver = class {
      constructor(callback) { this.callback = callback; this.targets = new Set(); }
      observe(target) { this.targets.add(target); observers.add(this); }
      disconnect() { this.targets.clear(); observers.delete(this); }
    };
    win.resize = target => {
      for (const observer of [...observers]) if (observer.targets.has(target)) observer.callback([{ target }]);
    };
  }
  win.document = printsAs(createDocument(win, { hidden }), describeDocument);
  return printsAs(win, describeWindow);
}

export function createElement(doc, { shown = true, connected = true } = {}) {
  return {
    nodeType: 1,
    ownerDocument: doc,
    shown,
    connected,
    get isConnected() { return this.connected; },
    isShown() { return this.shown; },
  };
}

export function createWorkspace(win, { layoutReady = false } = {}) {
  const handlers = new Map();
  const layoutCallbacks = [];
  const workspace = {
    containerEl: createElement(win.document),
    layoutReady,
    on(name, fn) {
      const ref = { name, fn };
      const set = handlers.get(name) || new Set();
      set.add(ref);
      handlers.set(name, set);
      return ref;
    },
    offref(ref) { handlers.get(ref?.name)?.delete(ref); },
    trigger(name, ...args) { for (const ref of [...(handlers.get(name) || [])]) ref.fn(...args); },
    onLayoutReady(fn) {
      if (workspace.layoutReady) fn();
      else layoutCallbacks.push(fn);
    },
    finishLayout() {
      workspace.layoutReady = true;
      for (const fn of layoutCallbacks.splice(0)) fn();
    },
    listenerCount() {
      let total = 0;
      for (const set of handlers.values()) total += set.size;
      return total;
    },
  };
  return workspace;
}

export function createAdapter() {
  const files = new Map();
  const folders = new Set();
  const operations = [];
  let failWrites = 0;
  let gate = null;
  const adapter = {
    files,
    folders,
    operations,
    failNextWrites(count = 1) { failWrites = count; },
    holdWrites() {
      let release = () => {};
      gate = new Promise(resolve => { release = resolve; });
      return () => { gate = null; release(); };
    },
    async exists(path) { operations.push(["exists", path]); return files.has(path) || folders.has(path); },
    async read(path) {
      operations.push(["read", path]);
      if (!files.has(path)) throw Object.assign(new Error(`ENOENT ${path}`), { code: "ENOENT" });
      return files.get(path);
    },
    async write(path, text) {
      operations.push(["write", path]);
      if (gate) await gate;
      if (failWrites > 0) { failWrites -= 1; throw new Error("disk full"); }
      files.set(path, String(text));
    },
    async mkdir(path) { operations.push(["mkdir", path]); folders.add(path); },
    async remove(path) { operations.push(["remove", path]); files.delete(path); },
  };
  return adapter;
}

export function createHost({ clock = createClock(), hidden = false, frames = true, idle = true, resizeObserver = false, layoutReady = false } = {}) {
  const win = createWindow(clock, { hidden, frames, idle, resizeObserver });
  const workspace = createWorkspace(win, { layoutReady });
  const storage = new Map();
  const storageWrites = [];
  const adapter = createAdapter();
  const app = {
    workspace,
    vault: { configDir: ".obsidian", adapter },
    loadLocalStorage(key) { return storage.has(key) ? JSON.parse(storage.get(key)) : null; },
    saveLocalStorage(key, value) {
      storageWrites.push(key);
      if (value === null || value === undefined) storage.delete(key);
      else storage.set(key, JSON.stringify(value));
    },
  };
  printsAs(app, describeApp);
  return printsAs({ clock, win, doc: win.document, workspace, app, storage, storageWrites, adapter }, describeHost);
}

export function createView(host, { shown = true, connected = true, collapsed = false } = {}) {
  const cleanups = [];
  const containerEl = createElement(host.doc, { shown, connected });
  const root = { collapsed };
  const view = {
    app: host.app,
    containerEl,
    leaf: { getRoot: () => root },
    root,
    register(cleanup) { cleanups.push(cleanup); },
    close() { for (const cleanup of cleanups.splice(0)) cleanup(); containerEl.connected = false; },
    cleanupCount: () => cleanups.length,
  };
  return view;
}

export function createSignal() {
  const listeners = new Set();
  const signal = {
    aborted: false,
    reason: undefined,
    listeners,
    addEventListener(type, fn) { if (type === "abort") listeners.add(fn); },
    removeEventListener(type, fn) { if (type === "abort") listeners.delete(fn); },
    abort() {
      if (signal.aborted) return;
      signal.aborted = true;
      signal.reason = Object.assign(new Error("Stopped by the test."), { name: "AbortError" });
      for (const fn of [...listeners]) { listeners.delete(fn); fn(); }
    },
  };
  return signal;
}

export function diagnosticsOf(app, prefix = "") {
  return app.orbitDiagnostics ? app.orbitDiagnostics.recent(500, prefix ? { event: prefix } : {}) : [];
}
