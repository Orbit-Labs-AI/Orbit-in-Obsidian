"use strict";

const { windowTiming } = require("./frame");

const VISIBILITY_WORKSPACE_EVENTS = Object.freeze(["layout-change", "active-leaf-change", "resize"]);
const POLL_MIN_INTERVAL_MS = 100;
const pendingWatchers = new WeakMap(), closeHooked = new WeakSet(), reopening = new WeakSet(), noop = () => {};

const isEl = v => Boolean(v) && typeof v === "object" && v.nodeType === 1;
const isDoc = v => Boolean(v) && typeof v === "object" && v.nodeType === 9;
const isWin = v => { try { return Boolean(v) && typeof v === "object" && isDoc(v.document) && v.document.defaultView === v; } catch { return false; } };

function elementOf(t) {
  if (!t || typeof t !== "object") return null;
  if (isEl(t)) return t;
  for (const c of [t.containerEl, t.contentEl, t.view?.containerEl, t.workspace?.containerEl]) if (isEl(c)) return c;
  return null;
}

function documentOf(t) {
  if (!t || typeof t !== "object") return null;
  if (isDoc(t)) return t;
  if (isWin(t)) return t.document;
  const el = elementOf(t);
  return el && isDoc(el.ownerDocument) ? el.ownerDocument : null;
}

function windowOf(t) {
  if (isWin(t)) return t;
  const v = documentOf(t)?.defaultView;
  return v && typeof v === "object" ? v : null;
}

const appOf = t => (!t || typeof t !== "object" ? null : t.workspace && typeof t.workspace === "object" ? t : t.app || t.view?.app || t.plugin?.app || null);
const registerCleanup = (c, fn) => { if (typeof c?.register !== "function") return false; try { c.register(fn); return true; } catch { return false; } };
const windowHidden = t => { const d = documentOf(t); if (!d) return false; try { return d.visibilityState === "hidden" || d.hidden === true; } catch { return false; } };

function reportFailure(app, event, error) {
  if (!app || typeof app !== "object") return;
  try { const d = require("./diagnostics"); d.sinkOf(app).push({ plugin: "orbit", level: "error", event, data: { error: d.errorFields(error) } }); } catch {}
}

function leafVisible(view) {
  const el = elementOf(view);
  if (!el) return false;
  try {
    if (el.isConnected === false || windowHidden(el)) return false;
    const leaf = view?.leaf && typeof view.leaf === "object" ? view.leaf : (typeof view?.getRoot === "function" ? view : null);
    if (leaf?.getRoot?.()?.collapsed === true) return false;
    return typeof el.isShown === "function" ? el.isShown() !== false : true;
  } catch { return true; }
}

const shownNow = t => (elementOf(t) ? leafVisible(t) : !windowHidden(t));

function attachWatcher(target, watcher) {
  const el = elementOf(target), doc = documentOf(target), ws = appOf(target)?.workspace;
  const check = () => watcher.check(), detachers = [];
  if (typeof ws?.on === "function") for (const name of VISIBILITY_WORKSPACE_EVENTS) { const ref = ws.on(name, check); detachers.push(() => { try { ws.offref?.(ref); } catch {} }); }
  if (typeof doc?.addEventListener === "function") { doc.addEventListener("visibilitychange", check); detachers.push(() => doc.removeEventListener?.("visibilitychange", check)); }
  const RO = windowOf(target)?.ResizeObserver;
  if (el && typeof RO === "function") { const obs = new RO(check); obs.observe(el); detachers.push(() => obs.disconnect()); }
  return () => { for (const d of detachers.splice(0)) d(); };
}

function watcherFor(target) {
  const anchor = elementOf(target) || documentOf(target);
  if (!anchor) return null;
  let w = pendingWatchers.get(anchor);
  if (w) return w;
  w = {
    works: new Map(), detach: null,
    add(fn) { w.works.set(fn, (w.works.get(fn) || 0) + 1); if (!w.detach) w.detach = attachWatcher(target, w); },
    remove(fn) { const n = w.works.get(fn) || 0; if (n > 1) w.works.set(fn, n - 1); else w.works.delete(fn); if (!w.works.size) w.stop(); },
    stop() { w.works.clear(); const d = w.detach; w.detach = null; pendingWatchers.delete(anchor); d?.(); },
    check() {
      if (!w.works.size || !shownNow(target)) return;
      const list = [...w.works.keys()];
      w.stop();
      for (const fn of list) { try { fn(); } catch (error) { reportFailure(appOf(target), "visibility.work-failed", error); } }
    },
  };
  pendingWatchers.set(anchor, w);
  if (!closeHooked.has(target) && registerCleanup(target, () => pendingWatchers.get(anchor)?.stop())) closeHooked.add(target);
  return w;
}

function whenVisible(view, work) {
  if (typeof work !== "function") throw new TypeError("whenVisible needs the work to run.");
  if (shownNow(view)) { work(); return noop; }
  const w = watcherFor(view);
  if (!w) return noop;
  w.add(work);
  let cancelled = false;
  return () => { if (cancelled) return; cancelled = true; if (pendingWatchers.get(elementOf(view) || documentOf(view)) === w) w.remove(work); };
}

function pollWhileVisible(work, { intervalMs, idleIntervalMs = 0, view = null, win = null } = {}) {
  if (typeof work !== "function") throw new TypeError("pollWhileVisible needs the work to run.");
  if (!Number.isFinite(intervalMs) || intervalMs < POLL_MIN_INTERVAL_MS) throw new RangeError(`pollWhileVisible needs intervalMs of at least ${POLL_MIN_INTERVAL_MS}.`);
  const target = view || win, timing = windowTiming(windowOf(target));
  const hiddenPeriod = Number.isFinite(idleIntervalMs) && idleIntervalMs >= POLL_MIN_INTERVAL_MS ? idleIntervalMs : 0;
  const visible = () => (target ? shownNow(target) : true);
  let stopped = false, running = false, lastRunAt = timing.monotonicNow(), cancelTimer = null, cancelShow = null;

  const clearTimer = () => { cancelTimer?.(); cancelTimer = null; };
  const clearShow = () => { cancelShow?.(); cancelShow = null; };

  const arm = () => {
    clearTimer();
    if (stopped || running) return;
    const shown = visible();
    if (shown) clearShow(); else if (!cancelShow && target) cancelShow = whenVisible(target, onShown);
    const period = shown ? intervalMs : hiddenPeriod;
    if (period) cancelTimer = timing.later(tick, Math.max(0, lastRunAt + period - timing.monotonicNow()));
  };

  const run = async () => {
    if (stopped || running) return;
    running = true; clearTimer();
    try { await work({ visible: visible() }); }
    catch (error) { reportFailure(appOf(target), "visibility.poll-failed", error); }
    finally { running = false; lastRunAt = timing.monotonicNow(); arm(); }
  };

  function tick() { cancelTimer = null; if (!stopped) { if (!visible() && !hiddenPeriod) arm(); else void run(); } }
  function onShown() { cancelShow = null; if (!stopped && !running) { if (timing.monotonicNow() - lastRunAt >= intervalMs) void run(); else arm(); } }

  const stop = () => { if (stopped) return; stopped = true; clearTimer(); clearShow(); };
  registerCleanup(view, stop);
  arm();
  return stop;
}

async function reopen(leaf) {
  if (typeof leaf.rebuildView === "function") { await leaf.rebuildView(); return; }
  const state = leaf.getViewState(), ephemeral = leaf.getEphemeralState?.();
  await leaf.setViewState({ type: "empty" });
  await leaf.setViewState(state, ephemeral);
}

function rebuildView(view) {
  const leaf = view?.leaf;
  if (!leaf || leaf.view !== view || reopening.has(view)) return;
  reopening.add(view);
  void reopen(leaf).catch(error => reportFailure(appOf(view), "visibility.rebuild-failed", error)).finally(() => { reopening.delete(view); });
}

function rebuildWhenMoved(view) {
  const el = elementOf(view);
  if (typeof el?.onWindowMigrated !== "function") return noop;
  let watching = true;
  const release = el.onWindowMigrated(() => {
    if (!watching || view.leaf?.view !== view) return;
    stop();
    rebuildView(view);
  });
  const stop = () => { if (!watching) return; watching = false; release?.(); };
  registerCleanup(view, stop);
  return stop;
}

module.exports = { VISIBILITY_WORKSPACE_EVENTS, POLL_MIN_INTERVAL_MS, windowHidden, leafVisible, whenVisible, pollWhileVisible, rebuildView, rebuildWhenMoved, windowOf, documentOf };
