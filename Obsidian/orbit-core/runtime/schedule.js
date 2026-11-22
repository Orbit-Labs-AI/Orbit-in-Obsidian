"use strict";

const HIDDEN_DELAY_MS = 1000;
const FALLBACK_MS = 16;
const FRAME_BATCH_FALLBACK_MS = 100;

function hiddenWindow(win) {
  try { return win?.document?.hidden === true; } catch { return false; }
}

function closedWindow(win) {
  try { return win?.closed === true; } catch { return true; }
}

function defaultWindow() {
  const active = globalThis.activeWindow;
  if (active && typeof active === "object" && !closedWindow(active)) return active;
  return typeof window !== "undefined" ? window : null;
}

function frameBatched(fn, getWindow = null) {
  let latestArgs = [];
  let win = null;
  let frame = null;
  let timer = null;
  let watchedDocument = null;

  const targetWindow = () => (typeof getWindow === "function" ? getWindow() : null) || defaultWindow();
  const pending = () => frame !== null || timer !== null;

  const clear = () => {
    if (frame !== null) {
      try { win?.cancelAnimationFrame?.(frame); } catch {}
      frame = null;
    }
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    if (watchedDocument) {
      try { watchedDocument.removeEventListener?.("visibilitychange", onVisibilityChange); } catch {}
      watchedDocument = null;
    }
  };

  const run = () => {
    const args = latestArgs;
    latestArgs = [];
    clear();
    fn(...args);
  };

  function onVisibilityChange() {
    if (!hiddenWindow(win)) run();
  }

  const arm = () => {
    win = targetWindow();
    if (win && hiddenWindow(win)) {
      timer = setTimeout(run, HIDDEN_DELAY_MS);
      const doc = win.document;
      if (doc && typeof doc.addEventListener === "function") {
        doc.addEventListener("visibilitychange", onVisibilityChange);
        watchedDocument = doc;
      }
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
    if (!pending()) {
      arm();
      return;
    }
    if (closedWindow(win) || targetWindow() !== win) {
      clear();
      arm();
    }
  };

  call.cancel = () => {
    latestArgs = [];
    clear();
  };
  call.flush = () => { if (pending()) run(); };
  call.pending = pending;
  return call;
}

function yieldTurn() {
  if (typeof globalThis.MessageChannel === "function") {
    return new Promise(resolve => {
      const channel = new globalThis.MessageChannel();
      channel.port1.onmessage = () => {
        try { channel.port1.close(); channel.port2.close(); } catch {}
        resolve();
      };
      channel.port2.postMessage(undefined);
    });
  }
  return new Promise(resolve => setTimeout(resolve, 0));
}

module.exports = { FRAME_BATCH_FALLBACK_MS, HIDDEN_DELAY_MS, frameBatched, hiddenWindow, yieldTurn };
