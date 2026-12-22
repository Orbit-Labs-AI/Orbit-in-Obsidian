import { after } from "node:test";
import { fileURLToPath } from "node:url";
import { createClock as kitClock } from "../../../orbit-testkit/clock.mjs";
import { listenersOf } from "../../../orbit-testkit/dom/events.mjs";
import { createGate } from "../../../orbit-testkit/gate.mjs";
import loader from "../../../orbit-testkit/loader.cjs";
import { createObsidian } from "../../../orbit-testkit/obsidian.mjs";
import { describeHost, describeView, printsAs } from "../../../orbit-testkit/print.mjs";

export function freshModule(moduleUrl) {
  return loader.createSandbox({}).require(fileURLToPath(moduleUrl));
}

export async function drainMicrotasks(turns = 3) {
  for (let turn = 0; turn < turns; turn++) await new Promise(resolve => setImmediate(resolve));
}

export function createClock(start = 1000) {
  const time = kitClock({ now: start });
  time.hide({ everyMs: 1 });
  const timers = () => time.pending().filter(entry => entry.kind === "timeout");
  return {
    time,
    get now() { return time.now(); },
    setTimeout: time.setTimeout,
    clearTimeout: time.clearTimeout,
    requestAnimationFrame: fn => time.requestAnimationFrame(() => fn(time.now())),
    cancelAnimationFrame: time.cancelAnimationFrame,
    requestIdleCallback: time.requestIdleCallback,
    cancelIdleCallback: time.cancelIdleCallback,
    pending() {
      const pending = time.pending();
      const count = kind => pending.filter(entry => entry.kind === kind).length;
      return { timers: count("timeout"), frames: count("frame"), idles: count("idle") };
    },
    timerDelays: () => timers().map(entry => entry.inMs),
    advance: time.advance,
    async frame() {
      const count = time.frameSync();
      await time.settle();
      return count;
    },
    async idle(ms) {
      const count = time.idleSync(ms);
      await time.settle();
      return count;
    },
    async runNext() {
      await time.settle();
      return time.pending().some(entry => entry.inMs === 0) && time.next();
    },
    tick: time.spend,
  };
}

function runtimeWindow(clock, { hidden = false, frames = true, idle = true, resizeObserver = false, disk } = {}) {
  const host = createObsidian({ clock: clock.time, disk });
  after(host.dispose);
  const { dom } = host;
  const { window: win, document: doc } = dom;
  const realm = dom.realmOf(win);
  realm.isHidden = () => hidden;
  doc.setHidden = value => {
    hidden = Boolean(value);
    doc.dispatchEvent(new win.Event("visibilitychange"));
  };
  doc.listenerCount = type => listenersOf(doc).filter(entry => !type || entry.type === type).length;
  win.marks = [];
  win.performance.now = () => clock.now;
  win.performance.mark = name => win.marks.push(name);
  win.MessageChannel = undefined;
  win.scheduler = undefined;
  win.requestAnimationFrame = frames ? clock.requestAnimationFrame : undefined;
  if (!frames) win.cancelAnimationFrame = undefined;
  if (!idle) win.requestIdleCallback = win.cancelIdleCallback = undefined;
  if (!resizeObserver) win.ResizeObserver = undefined;
  win.observers = { get size() { return dom.observers().length; } };
  win.resize = () => realm.observers.tellSizes();
  return host;
}

export function createWindow(clock, options) {
  return runtimeWindow(clock, options).dom.window;
}

export function createElement(doc, { shown = true, connected = true } = {}) {
  const el = doc.createElement("div");
  Object.defineProperties(el, {
    connected: {
      get: () => el.isConnected,
      set: value => { if (value) el.ownerDocument.body.appendChild(el); else el.remove(); },
    },
    shown: { get: () => !el.hidden, set: value => { el.hidden = !value; } },
  });
  el.connected = connected;
  el.shown = shown;
  return el;
}

export function createWorkspace(win, { layoutReady = false } = {}) {
  const workspace = win.app.workspace;
  workspace.trigger = workspace.trigger.bind(workspace);
  const ready = [];
  workspace.layoutReady = layoutReady;
  workspace.onLayoutReady = work => { if (workspace.layoutReady) work(); else ready.push(work); };
  workspace.finishLayout = () => {
    workspace.layoutReady = true;
    for (const work of ready.splice(0)) work();
  };
  workspace.listenerCount = () => Object.values(workspace._).reduce((total, refs) => total + refs.length, 0);
  return workspace;
}

function watchAdapter(adapter) {
  const calls = createGate();
  after(calls.faults.assertUsed);
  for (const op of ["exists", "read", "write", "mkdir", "remove"]) {
    const execute = adapter[op];
    adapter[op] = (path, ...args) => calls.perform({ op, path }, { turn: false, whole: () => execute(path, ...args) });
  }
  return calls;
}

export function createHost({ clock = createClock(), layoutReady = false, ...options } = {}) {
  const host = runtimeWindow(clock, options);
  const { app, dom, disk, obsidian } = host;
  const { window: win, document: doc } = dom;
  const workspace = createWorkspace(win, { layoutReady });
  const adapter = app.vault.adapter;
  if (!options.disk) delete adapter.getBasePath;
  const calls = watchAdapter(adapter);
  const storageWrites = [];
  const save = app.saveLocalStorage;
  app.saveLocalStorage = (key, value) => { storageWrites.push(key); save(key, value); };
  return printsAs({ clock, win, doc, workspace, app, storageWrites, adapter, calls, disk, obsidian }, describeHost);
}

export function createView(host, { shown = true, connected = true, collapsed = false } = {}) {
  const containerEl = createElement(host.doc, { shown, connected });
  const root = { collapsed };
  const view = new host.obsidian.Component();
  view.load();
  return printsAs(Object.assign(view, {
    app: host.app, containerEl, leaf: { getRoot: () => root }, root,
    close() { view.unload(); containerEl.remove(); },
    cleanupCount: () => view._events.length,
  }), describeView);
}

export function diagnosticsOf(app, prefix = "") {
  return app.orbitDiagnostics ? app.orbitDiagnostics.recent(500, prefix ? { event: prefix } : {}) : [];
}
