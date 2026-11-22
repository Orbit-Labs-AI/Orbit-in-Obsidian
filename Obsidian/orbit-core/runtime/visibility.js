"use strict";

const { windowTiming } = require("./frame");

const VISIBILITY_WORKSPACE_EVENTS = Object.freeze(["layout-change", "active-leaf-change", "resize"]);
const POLL_MIN_INTERVAL_MS = 100;

const pendingWatchers = new WeakMap();
const closeHooked = new WeakSet();
const noop = () => {};

function isElement(value) {
  return Boolean(value) && typeof value === "object" && value.nodeType === 1;
}

function isDocument(value) {
  return Boolean(value) && typeof value === "object" && value.nodeType === 9;
}

function isWindow(value) {
  try { return Boolean(value) && typeof value === "object" && isDocument(value.document) && value.document.defaultView === value; }
  catch { return false; }
}

function elementOf(target) {
  if (!target || typeof target !== "object") return null;
  if (isElement(target)) return target;
  for (const candidate of [target.containerEl, target.contentEl, target.view?.containerEl, target.workspace?.containerEl]) {
    if (isElement(candidate)) return candidate;
  }
  return null;
}

function documentOf(target) {
  if (!target || typeof target !== "object") return null;
  if (isDocument(target)) return target;
  if (isWindow(target)) return target.document;
  const element = elementOf(target);
  if (element && isDocument(element.ownerDocument)) return element.ownerDocument;
  return null;
}

function windowOf(target) {
  if (isWindow(target)) return target;
  const view = documentOf(target)?.defaultView;
  return view && typeof view === "object" ? view : null;
}

function appOf(target) {
  if (!target || typeof target !== "object") return null;
  if (target.workspace && typeof target.workspace === "object") return target;
  return target.app || target.view?.app || target.plugin?.app || null;
}

function registerCleanup(component, cleanup) {
  if (!component || typeof component.register !== "function") return false;
  try { component.register(cleanup); return true; } catch { return false; }
}

function reportFailure(app, event, error, data) {
  if (!app || typeof app !== "object") return;
  try {
    const { sinkOf, errorFields } = require("./diagnostics");
    sinkOf(app).push({ plugin: "orbit", level: "error", event, data: { ...data, error: errorFields(error) } });
  } catch { return; }
}

function windowHidden(target) {
  const doc = documentOf(target);
  if (!doc) return false;
  try { return doc.visibilityState === "hidden" || doc.hidden === true; } catch { return false; }
}

function leafOf(view) {
  if (!view || typeof view !== "object") return null;
  if (view.leaf && typeof view.leaf === "object") return view.leaf;
  return typeof view.getRoot === "function" ? view : null;
}

function leafVisible(view) {
  const element = elementOf(view);
  if (!element) return false;
  try {
    if (element.isConnected === false) return false;
    if (windowHidden(element)) return false;
    const leaf = leafOf(view);
    if (leaf && typeof leaf.getRoot === "function" && leaf.getRoot()?.collapsed === true) return false;
    return typeof element.isShown === "function" ? element.isShown() !== false : true;
  } catch { return true; }
}

function shownNow(target) {
  return elementOf(target) ? leafVisible(target) : !windowHidden(target);
}

function attachWatcher(target, watcher) {
  const element = elementOf(target);
  const doc = documentOf(target);
  const workspace = appOf(target)?.workspace;
  const check = () => watcher.check();
  const detachers = [];
  if (workspace && typeof workspace.on === "function") {
    for (const name of VISIBILITY_WORKSPACE_EVENTS) {
      const ref = workspace.on(name, check);
      detachers.push(() => { try { workspace.offref?.(ref); } catch { return; } });
    }
  }
  if (doc && typeof doc.addEventListener === "function") {
    doc.addEventListener("visibilitychange", check);
    detachers.push(() => doc.removeEventListener?.("visibilitychange", check));
  }
  const Observer = windowOf(target)?.ResizeObserver;
  if (element && typeof Observer === "function") {
    const observer = new Observer(check);
    observer.observe(element);
    detachers.push(() => observer.disconnect());
  }
  return () => { for (const detach of detachers.splice(0)) detach(); };
}

function watcherFor(target) {
  const anchor = elementOf(target) || documentOf(target);
  if (!anchor) return null;
  const existing = pendingWatchers.get(anchor);
  if (existing) return existing;
  const watcher = {
    works: new Map(),
    detach: null,
    add(work) {
      watcher.works.set(work, (watcher.works.get(work) || 0) + 1);
      if (!watcher.detach) watcher.detach = attachWatcher(target, watcher);
    },
    remove(work) {
      const count = watcher.works.get(work) || 0;
      if (count > 1) watcher.works.set(work, count - 1);
      else watcher.works.delete(work);
      if (!watcher.works.size) watcher.stop();
    },
    stop() {
      watcher.works.clear();
      const detach = watcher.detach;
      watcher.detach = null;
      pendingWatchers.delete(anchor);
      detach?.();
    },
    check() {
      if (!watcher.works.size || !shownNow(target)) return;
      const works = [...watcher.works.keys()];
      watcher.stop();
      for (const work of works) {
        try { work(); } catch (error) { reportFailure(appOf(target), "visibility.work-failed", error, {}); }
      }
    },
  };
  pendingWatchers.set(anchor, watcher);
  if (!closeHooked.has(target) && registerCleanup(target, () => pendingWatchers.get(anchor)?.stop())) closeHooked.add(target);
  return watcher;
}

function whenVisible(view, work) {
  if (typeof work !== "function") throw new TypeError("whenVisible needs the work to run.");
  if (shownNow(view)) {
    work();
    return noop;
  }
  const watcher = watcherFor(view);
  if (!watcher) return noop;
  watcher.add(work);
  let cancelled = false;
  return () => {
    if (cancelled) return;
    cancelled = true;
    if (pendingWatchers.get(elementOf(view) || documentOf(view)) === watcher) watcher.remove(work);
  };
}

function pollWhileVisible(work, { intervalMs, idleIntervalMs = 0, view = null, win = null } = {}) {
  if (typeof work !== "function") throw new TypeError("pollWhileVisible needs the work to run.");
  if (!Number.isFinite(intervalMs) || intervalMs < POLL_MIN_INTERVAL_MS) {
    throw new RangeError(`pollWhileVisible needs intervalMs of at least ${POLL_MIN_INTERVAL_MS}.`);
  }
  const target = view || win;
  const timing = windowTiming(windowOf(target));
  const hiddenPeriod = Number.isFinite(idleIntervalMs) && idleIntervalMs >= POLL_MIN_INTERVAL_MS ? idleIntervalMs : 0;
  const visible = () => (target ? shownNow(target) : true);
  let stopped = false;
  let running = false;
  let lastRunAt = timing.monotonicNow();
  let cancelTimer = null;
  let cancelShow = null;

  const clearTimer = () => { cancelTimer?.(); cancelTimer = null; };
  const clearShow = () => { cancelShow?.(); cancelShow = null; };

  const arm = () => {
    clearTimer();
    if (stopped || running) return;
    const shown = visible();
    if (shown) clearShow();
    else if (!cancelShow && target) cancelShow = whenVisible(target, onShown);
    const period = shown ? intervalMs : hiddenPeriod;
    if (!period) return;
    cancelTimer = timing.later(tick, Math.max(0, lastRunAt + period - timing.monotonicNow()));
  };

  const run = async () => {
    if (stopped || running) return;
    running = true;
    clearTimer();
    const shown = visible();
    try { await work({ visible: shown }); }
    catch (error) { reportFailure(appOf(target), "visibility.poll-failed", error, {}); }
    finally {
      running = false;
      lastRunAt = timing.monotonicNow();
      arm();
    }
  };

  function tick() {
    cancelTimer = null;
    if (stopped) return;
    if (!visible() && !hiddenPeriod) { arm(); return; }
    void run();
  }

  function onShown() {
    cancelShow = null;
    if (stopped || running) return;
    if (timing.monotonicNow() - lastRunAt >= intervalMs) void run();
    else arm();
  }

  const stop = () => {
    if (stopped) return;
    stopped = true;
    clearTimer();
    clearShow();
  };
  registerCleanup(view, stop);
  arm();
  return stop;
}

module.exports = {
  VISIBILITY_WORKSPACE_EVENTS,
  POLL_MIN_INTERVAL_MS,
  windowHidden,
  leafVisible,
  whenVisible,
  pollWhileVisible,
  windowOf,
  documentOf,
};
