"use strict";

const { reportUncaught } = require("../runtime/frame");

const ROW_NAV_CLASS = "orbit-ui-row-nav";
const ROW_NAV_MOVE_KEYS = new Set(["ArrowDown", "ArrowUp", "Home", "End"]);
const ROW_NAV_TOGGLE_KEYS = new Set([" ", "Spacebar"]);
const ROW_NAV_AVAILABILITY_ATTRIBUTES = Object.freeze(["hidden", "inert", "aria-hidden"]);

function rowNav(container, { rowSelector, onOpen = null, onToggle = null, onEscape = null } = {}) {
  if (!container || container.nodeType !== 1) throw new TypeError("rowNav needs a container element");
  if (typeof rowSelector !== "string" || !rowSelector.trim()) throw new TypeError("rowNav needs a row selector");
  const doc = container.ownerDocument;
  const win = doc?.defaultView || null;
  let stop = null;
  let lastFocused = null;
  let lastIndex = 0;
  let disposed = false;

  const report = error => reportUncaught(win, error);
  const rowsOf = () => Array.from(container.querySelectorAll(rowSelector));
  const keyOf = row => (row ? row.getAttribute("data-key") : null);
  const rowOf = node => {
    const row = node && typeof node.closest === "function" ? node.closest(rowSelector) : null;
    return row && row !== container && container.contains(row) ? row : null;
  };
  const unavailable = row => {
    for (let node = row; node && node !== container; node = node.parentNode) {
      if (node.nodeType !== 1) break;
      if (node.hidden || node.inert || node.getAttribute("aria-hidden") === "true") return true;
    }
    return false;
  };
  const navigable = () => rowsOf().filter(row => !unavailable(row));
  const setTab = (row, value) => {
    if (row.getAttribute("tabindex") !== String(value)) row.tabIndex = value;
  };

  function makeStop(row) {
    if (stop && stop !== row) setTab(stop, -1);
    stop = row;
    if (row) setTab(row, 0);
  }

  function focusRow(row, focusOptions) {
    const wasStop = row === stop;
    if (!wasStop) setTab(row, 0);
    try {
      row.focus(focusOptions);
    } catch (error) {
      report(error);
    }
    if (doc.activeElement !== row) {
      if (!wasStop) setTab(row, -1);
      return false;
    }
    makeStop(row);
    return true;
  }

  function call(handler, row, event) {
    try {
      handler(row, event);
    } catch (error) {
      report(error);
    }
  }

  function move(row, key) {
    const rows = navigable();
    const at = rows.indexOf(row);
    const candidates = key === "Home" ? rows
      : key === "End" ? rows.slice().reverse()
      : key === "ArrowDown" ? rows.slice(at + 1)
      : rows.slice(0, Math.max(0, at)).reverse();
    for (const candidate of candidates) {
      if (candidate === row || focusRow(candidate)) return;
    }
  }

  function onKeydown(event) {
    if (disposed || event.defaultPrevented || event.isComposing) return;
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const row = rowOf(event.target);
    if (!row || event.target !== row) return;
    if (ROW_NAV_MOVE_KEYS.has(event.key)) {
      event.preventDefault();
      move(row, event.key);
      return;
    }
    if (event.key === "Enter" && typeof onOpen === "function") {
      event.preventDefault();
      call(onOpen, row, event);
      return;
    }
    if (ROW_NAV_TOGGLE_KEYS.has(event.key) && typeof onToggle === "function") {
      event.preventDefault();
      call(onToggle, row, event);
      return;
    }
    if (event.key === "Escape" && typeof onEscape === "function") {
      event.preventDefault();
      call(onEscape, row, event);
    }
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
    if (next) {
      lastFocused = null;
      return;
    }
    Promise.resolve().then(() => {
      if (lastFocused !== row || !row.isConnected || !container.contains(row)) return;
      if (doc.activeElement !== row && !container.contains(doc.activeElement)) lastFocused = null;
    });
  }

  function enlist(node) {
    if (!node || node.nodeType !== 1) return;
    if (node !== stop && typeof node.matches === "function" && node.matches(rowSelector)) setTab(node, -1);
    if (typeof node.querySelectorAll !== "function") return;
    for (const row of node.querySelectorAll(rowSelector)) if (row !== stop) setTab(row, -1);
  }

  function onMutations(records) {
    if (disposed) return;
    for (const record of records) for (const node of record.addedNodes || []) enlist(node);
    if (!stop || !container.contains(stop) || unavailable(stop)) {
      const rows = navigable();
      const key = keyOf(stop);
      const replacement = (key !== null && rows.find(row => keyOf(row) === key)) || rows[Math.min(lastIndex, rows.length - 1)] || null;
      if (stop && container.contains(stop)) setTab(stop, -1);
      stop = null;
      if (replacement) makeStop(replacement);
    }
    if (!lastFocused) return;
    const active = doc.activeElement;
    const lost = !active || active === doc.body || active === doc.documentElement;
    if (container.contains(lastFocused)) {
      if (lost) focusRow(lastFocused, { preventScroll: true });
      return;
    }
    const key = keyOf(lastFocused);
    lastFocused = null;
    if (!lost) return;
    const rows = navigable();
    const target = (key !== null && rows.find(row => keyOf(row) === key)) || rows[Math.min(lastIndex, rows.length - 1)] || null;
    if (target) focusRow(target, { preventScroll: true });
  }

  const initialRows = rowsOf();
  const focusedRow = rowOf(doc?.activeElement);
  const firstStop = focusedRow || initialRows.find(row => !unavailable(row)) || null;
  for (const row of initialRows) if (row !== firstStop) setTab(row, -1);
  if (firstStop) makeStop(firstStop);
  if (focusedRow) {
    lastFocused = focusedRow;
    lastIndex = Math.max(0, navigable().indexOf(focusedRow));
  }
  const ownsClass = !container.classList.contains(ROW_NAV_CLASS);
  if (ownsClass) container.classList.add(ROW_NAV_CLASS);
  container.addEventListener("keydown", onKeydown);
  container.addEventListener("focusin", onFocusIn);
  container.addEventListener("focusout", onFocusOut);
  const Observer = win?.MutationObserver;
  const observer = typeof Observer === "function" ? new Observer(onMutations) : null;
  observer?.observe(container, { childList: true, subtree: true, attributeFilter: [...ROW_NAV_AVAILABILITY_ATTRIBUTES] });

  function focus(key) {
    if (disposed || key === null || key === undefined) return false;
    const wanted = String(key);
    const row = navigable().find(item => keyOf(item) === wanted);
    return row ? focusRow(row) : false;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    container.removeEventListener("keydown", onKeydown);
    container.removeEventListener("focusin", onFocusIn);
    container.removeEventListener("focusout", onFocusOut);
    observer?.disconnect();
    if (ownsClass) container.classList.remove(ROW_NAV_CLASS);
    stop = null;
    lastFocused = null;
  }

  return { focus, dispose };
}

module.exports = { ROW_NAV_CLASS, rowNav };
