"use strict";

const HIDDEN_DELAY_MS = 1000;
const FALLBACK_MS = 16;

function hiddenWindow(win) {
  try { return win?.document?.hidden === true; } catch { return false; }
}

/**
 * Coalesces bursts of updates into a single run per animation frame (or timer when hidden/headless).
 */
function frameBatched(fn, getWindow = null) {
  let frame = null;
  let timer = null;
  let win = null;

  const clear = () => {
    if (frame !== null) {
      try { win?.cancelAnimationFrame?.(frame); } catch { /* Window may already be closed. */ }
      frame = null;
    }
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const run = () => {
    clear();
    fn();
  };

  const call = () => {
    if (frame !== null || timer !== null) return;
    win = (typeof getWindow === "function" ? getWindow() : null) || (typeof window !== "undefined" ? window : null);
    if (win && typeof win.requestAnimationFrame === "function" && !hiddenWindow(win)) {
      frame = win.requestAnimationFrame(run);
    } else {
      timer = setTimeout(run, win && hiddenWindow(win) ? HIDDEN_DELAY_MS : FALLBACK_MS);
    }
  };

  call.cancel = clear;
  call.flush = () => { if (frame !== null || timer !== null) run(); };
  call.pending = () => frame !== null || timer !== null;
  return call;
}

function yieldTurn() {
  if (typeof globalThis.MessageChannel === "function") {
    return new Promise(resolve => {
      const channel = new globalThis.MessageChannel();
      channel.port1.onmessage = () => {
        try { channel.port1.close(); channel.port2.close(); } catch { /* Ignore closed ports. */ }
        resolve();
      };
      channel.port2.postMessage(undefined);
    });
  }
  return new Promise(resolve => setTimeout(resolve, 0));
}

module.exports = { frameBatched, hiddenWindow, yieldTurn };
