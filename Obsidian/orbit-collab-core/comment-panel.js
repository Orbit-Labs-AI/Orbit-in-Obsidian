"use strict";
// Shared helpers for inline discussion consumers and adjacent nonmodal panels.
// Keep both interfaces available while consumers are upgraded together.
const { t } = require("../orbit-core/runtime/i18n");
function rectOf(anchor) {
  try {
    const target = typeof anchor === "function" ? anchor() : anchor;
    if (target?.isConnected === false) return null;
    const rect = target?.getBoundingClientRect ? target.getBoundingClientRect() : target;
    return rect && [rect.left, rect.right, rect.top, rect.bottom].every(Number.isFinite) && rect.right > rect.left && rect.bottom > rect.top ? rect : null;
  } catch { return null; }
}
// State-preserving move: Element.moveBefore keeps focus, selection and IME composition when
// both nodes are connected in one document. Otherwise use an ordinary insertion.
function moveNode(parent, node, before = null) {
  if (!parent || !node) return node;
  try {
    if (typeof parent.moveBefore === "function" && node.isConnected && parent.isConnected && node.ownerDocument === parent.ownerDocument) { parent.moveBefore(node, before); return node; }
  } catch { /* Fall back to a plain insertion. */ }
  if (before && typeof parent.insertBefore === "function") parent.insertBefore(node, before); else parent.appendChild(node);
  return node;
}
// A navigated discussion must be visible: open collapsed <details> ancestors (board columns).
function reveal(el) {
  for (let node = el?.parentNode; node; node = node.parentNode) if (node.tagName === "DETAILS" && !node.open) node.open = true;
}
const clamp = (n, min, max) => Math.max(min, Math.min(n, Math.max(min, max)));
function panelLayout(rect, viewport, width = 360, height = 560) {
  const margin = 8, gap = 10, x = viewport.left || 0, y = viewport.top || 0;
  const w = Math.max(1, Math.min(width, viewport.width - margin * 2));
  const h = Math.max(1, Math.min(height, viewport.height - margin * 2));
  let side = "sidebar", left = x + viewport.width - margin - w;
  if (rect && rect.bottom > y && rect.top < y + viewport.height) {
    if (rect.right + gap + w <= x + viewport.width - margin && rect.right >= x) { side = "right"; left = rect.right + gap; }
    else if (rect.left - gap - w >= x + margin && rect.left <= x + viewport.width) { side = "left"; left = rect.left - gap - w; }
  }
  return { side, left: clamp(left, x + margin, x + viewport.width - margin - w), top: clamp(rect?.top ?? y + margin, y + margin, y + viewport.height - margin - h), width: w, maxHeight: h };
}
function anchoredPanel(content, { owner, anchor, label = "Discussion", onClose = () => {} }) {
  let doc = content.ownerDocument, win = doc.defaultView;
  const home = content.parentNode, cleanups = [], viewportCleanups = [];
  let alive = true, opened = false, returnFocus, observer;
  content.classList.add("orbit-comment-panel");
  content.setAttribute("role", "dialog"); content.setAttribute("aria-modal", "false"); content.setAttribute("aria-label", t(label));
  content.tabIndex = -1; content.hidden = true;
  // A quiet small kit button (the markup of ui-kit.js button(); this module stays free of `obsidian` for its tests).
  const close = doc.createElement("button"); close.type = "button"; close.className = "orbit-ui-btn mod-quiet mod-small orbit-comment-panel-close";
  const closeLabel = doc.createElement("span"); closeLabel.className = "orbit-ui-btn-label"; closeLabel.textContent = t("Close discussion");
  close.appendChild(closeLabel); close.setAttribute("aria-label", closeLabel.textContent); content.appendChild(close);
  function listen(target, event, callback, options) {
    target?.addEventListener?.(event, callback, options);
    cleanups.push(() => target?.removeEventListener?.(event, callback, options));
  }
  function watchViewport() {
    for (const off of viewportCleanups.splice(0)) off();
    const watch = (target, event, options) => { target?.addEventListener?.(event, place, options); viewportCleanups.push(() => target?.removeEventListener?.(event, place, options)); };
    watch(doc, "scroll", true); watch(win, "resize"); watch(win?.visualViewport, "resize"); watch(win?.visualViewport, "scroll");
    observer?.disconnect(); observer = win?.ResizeObserver ? new win.ResizeObserver(place) : null; observer?.observe(content);
  }
  function moveToWindow() {
    let next = doc;
    try { next = (typeof anchor === "function" ? anchor()?.ownerDocument : null) || anchor?.ownerDocument || doc; } catch { /* Lost geometry uses the current window rail. */ }
    if (next !== doc) { doc = next; win = doc.defaultView; watchViewport(); }
    if (win && content.parentNode !== doc.body) moveNode(doc.body, content);
  }
  function place() {
    if (!opened || !alive) return;
    moveToWindow();
    const vp = win?.visualViewport;
    const layout = panelLayout(rectOf(anchor), { left: vp?.offsetLeft || 0, top: vp?.offsetTop || 0, width: vp?.width || win?.innerWidth || 1024, height: vp?.height || win?.innerHeight || 768 });
    content.dataset.placement = layout.side;
    Object.assign(content.style, { position: "fixed", left: `${layout.left}px`, top: `${layout.top}px`, width: `${layout.width}px`, maxHeight: `${layout.maxHeight}px`, zIndex: "1000" });
  }
  function hide(restore = false) {
    opened = false; content.hidden = true;
    if (restore && returnFocus?.isConnected !== false) returnFocus?.focus?.({ preventScroll: true });
  }
  function dismiss() { hide(true); onClose(); }
  listen(close, "click", dismiss);
  listen(content, "keydown", event => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); dismiss(); } });
  watchViewport();
  function show(focus = false) {
    if (!alive) return;
    if (!opened) { moveToWindow(); returnFocus = doc.activeElement; opened = true; }
    content.hidden = false; place(); if (focus) content.focus({ preventScroll: true });
  }
  function dispose() { if (!alive) return; alive = false; opened = false; observer?.disconnect(); for (const off of [...cleanups, ...viewportCleanups]) off(); content.remove(); }
  owner.register(dispose);
  return { show, hide, place, dispose, setAnchor(next) { anchor = next; place(); }, get opened() { return opened; }, home };
}
module.exports = { rectOf, moveNode, reveal, panelLayout, anchoredPanel };
