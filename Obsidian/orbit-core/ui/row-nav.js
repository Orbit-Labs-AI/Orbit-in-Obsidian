"use strict";

const { reportUncaught } = require("../runtime/frame");

const ROW_NAV_CLASS = "orbit-ui-row-nav";
const MOVE_KEYS = new Set(["ArrowDown", "ArrowUp", "Home", "End"]);
const TOGGLE_KEYS = new Set([" ", "Spacebar"]);

function rowNav(container, { rowSelector, onOpen = null, onToggle = null, onEscape = null } = {}) {
  if (container?.nodeType !== 1) throw new TypeError("rowNav needs a container element");
  if (typeof rowSelector !== "string" || !rowSelector.trim()) throw new TypeError("rowNav needs a row selector");
  const doc = container.ownerDocument, win = doc?.defaultView || null;
  let stop = null, lastFocused = null, lastIndex = 0, disposed = false;

  const report = err => reportUncaught(win, err);
  const keyOf = row => row?.getAttribute("data-key") ?? null;
  const rowsOf = () => [...container.querySelectorAll(rowSelector)];
  const rowOf = node => {
    const row = typeof node?.closest === "function" ? node.closest(rowSelector) : null;
    return row && row !== container && container.contains(row) ? row : null;
  };
  const unavailable = row => {
    for (let n = row; n && n !== container; n = n.parentNode) {
      if (n.nodeType !== 1) break;
      if (n.hidden || n.inert || n.getAttribute("aria-hidden") === "true") return true;
    }
    return false;
  };
  const navigable = () => rowsOf().filter(r => !unavailable(r));
  const setTab = (row, v) => { if (row.getAttribute("tabindex") !== String(v)) row.tabIndex = v; };
  const makeStop = row => { if (stop && stop !== row) setTab(stop, -1); stop = row; if (row) setTab(row, 0); };

  function focusRow(row, opts) {
    const wasStop = row === stop;
    if (!wasStop) setTab(row, 0);
    try { row.focus(opts); } catch (err) { report(err); }
    if (doc.activeElement !== row) { if (!wasStop) setTab(row, -1); return false; }
    makeStop(row);
    return true;
  }

  function siblingStep(row, forward) {
    if (row.parentNode !== container) return false;
    for (let cur = forward ? row.nextElementSibling : row.previousElementSibling; cur; cur = forward ? cur.nextElementSibling : cur.previousElementSibling) {
      if (cur.matches?.(rowSelector) && !unavailable(cur)) {
        if (focusRow(cur)) return true;
      } else if (cur.querySelector?.(rowSelector)) return false;
    }
    return true;
  }

  function move(row, key) {
    if ((key === "ArrowDown" || key === "ArrowUp") && siblingStep(row, key === "ArrowDown")) return;
    const rows = navigable(), at = rows.indexOf(row);
    const list = key === "Home" ? rows : key === "End" ? rows.slice().reverse() : key === "ArrowDown" ? rows.slice(at + 1) : rows.slice(0, Math.max(0, at)).reverse();
    for (const c of list) if (c === row || focusRow(c)) return;
  }

  function onKeydown(event) {
    if (disposed || event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const row = rowOf(event.target);
    if (!row || event.target !== row) return;
    if (MOVE_KEYS.has(event.key)) { event.preventDefault(); move(row, event.key); return; }
    const handler = event.key === "Enter" ? onOpen : TOGGLE_KEYS.has(event.key) ? onToggle : event.key === "Escape" ? onEscape : null;
    if (typeof handler !== "function") return;
    event.preventDefault();
    try { handler(row, event); } catch (err) { report(err); }
  }

  function onFocusIn(event) {
    if (disposed) return;
    const row = rowOf(event.target);
    if (!row) return;
    lastFocused = row;
    lastIndex = Math.max(0, navigable().indexOf(row));
    if (row !== stop) makeStop(row);
  }

  function onFocusOut(event) {
    if (disposed) return;
    const row = rowOf(event.target);
    if (!row || row !== lastFocused) return;
    const next = event.relatedTarget;
    if (next && container.contains(next)) return;
    if (next) { lastFocused = null; return; }
    Promise.resolve().then(() => {
      if (lastFocused === row && row.isConnected && container.contains(row) && doc.activeElement !== row && !container.contains(doc.activeElement)) lastFocused = null;
    });
  }

  function pickReplacement(key) {
    const rows = navigable();
    return (key !== null && rows.find(r => keyOf(r) === key)) || rows[Math.min(lastIndex, rows.length - 1)] || null;
  }

  function onMutations(records) {
    if (disposed) return;
    for (const rec of records) {
      for (const n of rec.addedNodes || []) {
        if (n?.nodeType !== 1) continue;
        if (n !== stop && n.matches?.(rowSelector)) setTab(n, -1);
        if (typeof n.querySelectorAll === "function") for (const r of n.querySelectorAll(rowSelector)) if (r !== stop) setTab(r, -1);
      }
    }
    if (!stop || !container.contains(stop) || unavailable(stop)) {
      const replacement = pickReplacement(keyOf(stop));
      if (stop && container.contains(stop)) setTab(stop, -1);
      stop = null;
      if (replacement) makeStop(replacement);
    }
    if (!lastFocused) return;
    const active = doc.activeElement;
    const lost = !active || active === doc.body || active === doc.documentElement;
    if (container.contains(lastFocused)) { if (lost) focusRow(lastFocused, { preventScroll: true }); return; }
    const key = keyOf(lastFocused);
    lastFocused = null;
    if (!lost) return;
    const target = pickReplacement(key);
    if (target) focusRow(target, { preventScroll: true });
  }

  const initial = rowsOf(), focused = rowOf(doc?.activeElement);
  const firstStop = focused || initial.find(r => !unavailable(r)) || null;
  for (const r of initial) if (r !== firstStop) setTab(r, -1);
  if (firstStop) makeStop(firstStop);
  if (focused) { lastFocused = focused; lastIndex = Math.max(0, navigable().indexOf(focused)); }
  const ownsClass = !container.classList.contains(ROW_NAV_CLASS);
  if (ownsClass) container.classList.add(ROW_NAV_CLASS);
  container.addEventListener("keydown", onKeydown);
  container.addEventListener("focusin", onFocusIn);
  container.addEventListener("focusout", onFocusOut);
  const observer = typeof win?.MutationObserver === "function" ? new win.MutationObserver(onMutations) : null;
  observer?.observe(container, { childList: true, subtree: true, attributeFilter: ["hidden", "inert", "aria-hidden"] });

  return {
    focus(key) {
      if (disposed || key === null || key === undefined) return false;
      const row = navigable().find(r => keyOf(r) === String(key));
      return row ? focusRow(row) : false;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      container.removeEventListener("keydown", onKeydown);
      container.removeEventListener("focusin", onFocusIn);
      container.removeEventListener("focusout", onFocusOut);
      observer?.disconnect();
      if (ownsClass) container.classList.remove(ROW_NAV_CLASS);
      stop = lastFocused = null;
    },
  };
}

module.exports = { ROW_NAV_CLASS, rowNav };
