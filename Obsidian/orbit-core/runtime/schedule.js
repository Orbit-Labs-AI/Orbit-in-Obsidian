"use strict";

const HIDDEN_DELAY_MS = 1000;
const FALLBACK_MS = 16;
const FRAME_BATCH_FALLBACK_MS = 100;
const WAKE_RECHECK_MS = 15 * 60000;

const hiddenWindow = win => { try { return win?.document?.hidden === true; } catch { return false; } };
const closedWindow = win => { try { return win?.closed === true; } catch { return true; } };

function defaultWindow() {
  const active = globalThis.activeWindow;
  if (active && typeof active === "object" && !closedWindow(active)) return active;
  return typeof window !== "undefined" ? window : null;
}

function frameBatched(fn, getWindow = null) {
  let latestArgs = [], win = null, frame = null, timer = null, watchedDoc = null;
  const targetWindow = () => (typeof getWindow === "function" ? getWindow() : null) || defaultWindow();
  const pending = () => frame !== null || timer !== null;

  const clear = () => {
    if (frame !== null) { try { win?.cancelAnimationFrame?.(frame); } catch {} frame = null; }
    if (timer !== null) { clearTimeout(timer); timer = null; }
    if (watchedDoc) { try { watchedDoc.removeEventListener?.("visibilitychange", onVisibility); } catch {} watchedDoc = null; }
  };

  const run = () => {
    const args = latestArgs;
    latestArgs = [];
    clear();
    fn(...args);
  };

  function onVisibility() { if (!hiddenWindow(win)) run(); }

  const arm = () => {
    win = targetWindow();
    if (win && hiddenWindow(win)) {
      timer = setTimeout(run, HIDDEN_DELAY_MS);
      if (win.document?.addEventListener) { win.document.addEventListener("visibilitychange", onVisibility); watchedDoc = win.document; }
      return;
    }
    if (win && typeof win.requestAnimationFrame === "function") {
      frame = win.requestAnimationFrame(run);
      timer = setTimeout(run, FRAME_BATCH_FALLBACK_MS);
      return;
    }
    timer = setTimeout(run, FALLBACK_MS);
  };

  const call = (...args) => {
    latestArgs = args;
    if (!pending()) { arm(); return; }
    if (closedWindow(win) || targetWindow() !== win) { clear(); arm(); }
  };
  call.cancel = () => { latestArgs = []; clear(); };
  call.flush = () => { if (pending()) run(); };
  call.pending = pending;
  return call;
}

const wakeDelay = (at, now = Date.now()) => (Number.isFinite(at) ? Math.min(WAKE_RECHECK_MS, Math.max(0, at - now)) : null);

const yieldQueues = new WeakMap();

function yieldTurnOn(host = globalThis) {
  const Channel = host?.MessageChannel;
  if (typeof Channel !== "function") return new Promise(resolve => setTimeout(resolve, 0));
  let pool = yieldQueues.get(host);
  if (!pool) {
    pool = { queue: [], channel: null };
    yieldQueues.set(host, pool);
  }
  return new Promise(resolve => {
    pool.queue.push(resolve);
    if (!pool.channel) {
      const ch = new Channel();
      pool.channel = ch;
      ch.port1.onmessage = () => {
        const batch = pool.queue.splice(0);
        if (!pool.queue.length) {
          pool.channel = null;
          ch.port1.onmessage = null;
          try { ch.port1.close(); ch.port2.close(); } catch {}
        }
        for (const done of batch) done();
      };
      ch.port2.postMessage(undefined);
    }
  });
}

const yieldTurn = () => yieldTurnOn(globalThis);

module.exports = { FRAME_BATCH_FALLBACK_MS, HIDDEN_DELAY_MS, WAKE_RECHECK_MS, frameBatched, hiddenWindow, wakeDelay, yieldTurn, yieldTurnOn };
