"use strict";
// Coalescing helpers for views (Orbit Collab 0.1.0). One store change fires several workspace events (orbit-collab,
// orbit-workspace, orbit-identity …); a view that redraws on each of them redraws several times for one change. A
// frame-batched callback runs once in the next animation frame however often it is called before then. While the window is
// hidden, frames do not run, so the call waits on a slow timer instead (views in a pop-out window still follow).
const HIDDEN_DELAY_MS = 1000, FALLBACK_MS = 16;

function hiddenWindow(win) { try { return win?.document?.hidden === true; } catch { return false; } }

// frameBatched(fn, getWindow?) returns call(); call.cancel() drops a pending run and call.flush() runs it now.
function frameBatched(fn, getWindow = null) {
  let frame = null, timer = null, win = null;
  const clear = () => {
    if (frame !== null) { try { win?.cancelAnimationFrame?.(frame); } catch { /* Closed window. */ } frame = null; }
    if (timer !== null) { clearTimeout(timer); timer = null; }
  };
  const run = () => { clear(); fn(); };
  const call = () => {
    if (frame !== null || timer !== null) return;
    win = (typeof getWindow === "function" ? getWindow() : null) || (typeof window !== "undefined" ? window : null);
    if (win && typeof win.requestAnimationFrame === "function" && !hiddenWindow(win)) frame = win.requestAnimationFrame(run);
    else timer = setTimeout(run, win && hiddenWindow(win) ? HIDDEN_DELAY_MS : FALLBACK_MS);
  };
  call.cancel = clear;
  call.flush = () => { if (frame !== null || timer !== null) run(); };
  call.pending = () => frame !== null || timer !== null;
  return call;
}

module.exports = { frameBatched, hiddenWindow };
