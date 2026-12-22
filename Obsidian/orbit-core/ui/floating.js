"use strict";

const { Scope } = require("obsidian");
const { frameScheduler } = require("../runtime/frame");
const { composingKey } = require("./composition");
const ensureKitStyles = (doc, layer) => require("./kit-styles-runtime").ensureKitStyles(doc, layer);

const OVERLAY_OFFSET_PX = 8;
const OVERLAY_VIEWPORT_MARGIN_PX = 8;
const OVERLAY_KINDS = Object.freeze(["menu", "listbox", "dialog", "tooltip"]);
const OVERLAYS_KEY = Symbol.for("orbit.overlays.v1");
const TOASTS_KEY = Symbol.for("orbit.toasts.v1");
const OVERLAY_DOCUMENTS_KEY = Symbol.for("orbit.overlayDocuments.v1");
const FOCUSABLE = 'button, input, select, textarea, a[href], [tabindex], [contenteditable="true"]';
const MENU_KEYS = new Set(["ArrowDown", "ArrowUp", "Home", "End"]);
const NO_RETURN = new Set(["outside", "anchor", "unload", "quiet"]);
const NON_TEXT_INPUTS = new Set(["button", "checkbox", "radio", "submit", "reset", "range", "color", "file"]);
const bundleOwner = Object.freeze({ overlayBundle: true });

const overlayDocs = () => {
  const cur = globalThis[OVERLAY_DOCUMENTS_KEY];
  if (cur?.documents instanceof Set) return cur.documents;
  return (globalThis[OVERLAY_DOCUMENTS_KEY] = { documents: new Set() }).documents;
};

const closedDocument = doc => !doc || doc.defaultView === null || Boolean(doc.defaultView?.closed);

function liveDocuments() {
  const docs = [], set = overlayDocs();
  for (const ref of [...set]) {
    const doc = typeof ref?.deref === "function" ? ref.deref() : ref;
    if (closedDocument(doc)) set.delete(ref);
    else docs.push(doc);
  }
  return docs;
}

function trackDocument(doc) {
  if (!liveDocuments().includes(doc)) overlayDocs().add(typeof WeakRef === "function" ? new WeakRef(doc) : doc);
}

const ownedBy = (entry, owner) => entry.owner === owner || (owner !== bundleOwner && entry.owner === bundleOwner);
const documentOf = target => (!target || typeof target !== "object" ? null : target.nodeType === 9 ? target : target.ownerDocument || null);
const contains = (node, target) => Boolean(node && target && (node === target || node.contains?.(target)));
const isVisible = node => !node.hidden && (typeof node.getClientRects !== "function" || node.getClientRects().length > 0);
const focusNode = node => node?.focus?.({ preventScroll: true });
const focusablesIn = el => [...el.querySelectorAll(FOCUSABLE)].filter(n => n.tabIndex >= 0 && !n.disabled && isVisible(n));

function hasLastingToast(owner = bundleOwner) {
  return liveDocuments().some(doc => doc[TOASTS_KEY]?.toasts?.some(entry => ownedBy(entry, owner) && entry.el.getAttribute("data-lasting") === "true"));
}

function closeOverlays(owner = bundleOwner) {
  let closed = 0;
  for (const doc of liveDocuments()) {
    for (const entry of [...(doc[OVERLAYS_KEY]?.stack || [])].reverse()) {
      if (ownedBy(entry, owner) && doc[OVERLAYS_KEY].stack.includes(entry)) { entry.close("unload"); closed++; }
    }
    for (const entry of [...(doc[TOASTS_KEY]?.toasts || [])]) {
      if (ownedBy(entry, owner)) { entry.close("unload"); closed++; }
    }
  }
  return closed;
}

function overlayRegistry(doc) {
  const cur = doc[OVERLAYS_KEY];
  return Array.isArray(cur?.stack) ? cur : (doc[OVERLAYS_KEY] = { stack: [], serial: 0, detach: null });
}

function overlayPosition({ box, width, height, viewportWidth, viewportHeight, placement = "bottom-start", offset = OVERLAY_OFFSET_PX, margin = OVERLAY_VIEWPORT_MARGIN_PX }) {
  const [side = "bottom", align = "start"] = String(placement).split("-");
  const below = box.bottom + offset, above = box.top - offset - height;
  const fitsBelow = below + height <= viewportHeight - margin, fitsAbove = above >= margin;
  const roomierAbove = box.top > viewportHeight - box.bottom;
  const up = side === "top" ? fitsAbove || (!fitsBelow && roomierAbove) : !fitsBelow && (fitsAbove || roomierAbove);
  const top = Math.max(margin, Math.min(up ? above : below, viewportHeight - margin - height));
  const preferred = align === "end" ? box.right - width : align === "center" ? box.left + (box.width - width) / 2 : box.left;
  const left = Math.max(margin, Math.min(preferred, viewportWidth - margin - width));
  return { left: Math.round(left), top: Math.round(top), side: up ? "top" : "bottom" };
}

const within = (entry, target) => contains(entry.el, target) || contains(entry.anchor, target) || contains(entry.referenceNode?.(), target);
const topmost = (reg, tooltips = true) => {
  for (let i = reg.stack.length - 1; i >= 0; i--) if (tooltips || reg.stack[i].kind !== "tooltip") return reg.stack[i];
  return null;
};

function escapeTopmost(reg) {
  const top = topmost(reg);
  if (!top) return false;
  if (top.dismiss.escape) top.close("escape");
  return true;
}

function searchClaimsEscape(doc, reg) {
  const active = doc.activeElement, top = topmost(reg);
  return Boolean(top && active?.classList?.contains("orbit-ui-search-input") && active.value && contains(top.el, active));
}

const dismissOnPress = (entry, event) => (typeof entry.dismiss.outside === "function" ? entry.dismiss.outside(event) === true : Boolean(entry.dismiss.outside));

function listen(doc, reg) {
  if (reg.detach) return;
  const view = doc.defaultView;
  const pending = { all: false, targets: [] };
  let cancelRead = null, cancelWrite = null;
  const flush = () => {
    cancelRead = null;
    const due = reg.stack.filter(e => pending.all || pending.targets.some(t => !contains(e.el, t)));
    pending.all = false; pending.targets = [];
    const measured = due.map(e => [e, typeof e.measure === "function" ? e.measure() : undefined]);
    cancelWrite = frameScheduler(view).write(() => {
      cancelWrite = null;
      for (const [e, pos] of measured) pos === undefined ? e.update() : e.place(pos);
    });
  };
  const schedule = () => { if (!cancelRead) cancelRead = frameScheduler(view).read(flush); };
  const onPointerDown = event => {
    const target = event.target;
    for (const e of [...reg.stack].reverse()) if (e.kind === "tooltip" && !within(e, target) && dismissOnPress(e, event)) e.close("outside");
    const top = topmost(reg, false);
    if (top && !within(top, target) && dismissOnPress(top, event)) top.close("outside");
  };
  const onKeyDown = event => {
    if (event.key !== "Escape" || event.defaultPrevented || composingKey(event) || topmost(reg)?.composing || searchClaimsEscape(doc, reg)) return;
    if (!escapeTopmost(reg)) return;
    event.preventDefault(); event.stopPropagation();
  };
  const onScroll = event => { pending.targets.push(event.target); schedule(); };
  const onResize = () => { pending.all = true; schedule(); };
  const onUnload = () => { for (const e of [...reg.stack].reverse()) e.close("unload"); };
  const bindings = [
    [doc, "pointerdown", onPointerDown, true],
    [doc, "keydown", onKeyDown, true],
    [doc, "scroll", onScroll, true],
    [view, "resize", onResize, false],
    [view, "pagehide", onUnload, false],
    [view, "unload", onUnload, false],
  ];
  for (const [t, ev, fn, cap] of bindings) t?.addEventListener?.(ev, fn, cap);
  reg.detach = () => {
    for (const [t, ev, fn, cap] of bindings) t?.removeEventListener?.(ev, fn, cap);
    cancelRead?.(); cancelWrite?.();
    cancelRead = cancelWrite = reg.detach = null;
  };
}

function borderBoxOf(record) {
  const box = Array.isArray(record?.borderBoxSize) ? record.borderBoxSize[0] : record?.borderBoxSize;
  return box && Number.isFinite(box.inlineSize) && Number.isFinite(box.blockSize) ? { width: box.inlineSize, height: box.blockSize } : null;
}

function isTextField(node) {
  if (node?.nodeType !== 1) return false;
  if (node.isContentEditable || node.getAttribute?.("contenteditable") === "true" || node.tagName === "TEXTAREA") return true;
  return node.tagName === "INPUT" && !NON_TEXT_INPUTS.has(String(node.type || "text").toLowerCase());
}

const restoreAttr = (node, name, prev) => (prev === null || prev === undefined ? node.removeAttribute(name) : node.setAttribute(name, prev));
const editTokens = (val, token, add) => {
  const list = String(val || "").split(/\s+/).filter(t => t && t !== token);
  if (add) list.push(token);
  return list.join(" ");
};

function containingOffset(parent, doc, view) {
  if (!parent || parent === doc.body) return null;
  const style = view?.getComputedStyle?.(parent);
  if (!style) return null;
  const hasBlock = (style.transform && style.transform !== "none") || (style.filter && style.filter !== "none") || /layout|paint|strict|content/.test(style.contain || "");
  if (!hasBlock || typeof parent.getBoundingClientRect !== "function") return null;
  const rect = parent.getBoundingClientRect();
  return rect ? { left: rect.left || 0, top: rect.top || 0 } : null;
}

function floating(anchor, build, options = {}) {
  const {
    kind = "dialog", label = "", placement = "bottom-start", offset = OVERLAY_OFFSET_PX,
    width, anchorWidth = null, trapFocus = kind !== "tooltip", dismiss = {}, className = "",
    reference = null, initialFocus = null, onClose = null, app = null, owner = bundleOwner, keys = [],
  } = options;
  if (!OVERLAY_KINDS.includes(kind)) throw new RangeError(`Unknown overlay kind: ${String(kind)}`);
  if (!Array.isArray(keys) || keys.some(k => typeof k?.key !== "string" || typeof k.run !== "function")) throw new TypeError("Overlay keys take { modifiers, key, run }.");
  const doc = anchor.ownerDocument, view = doc.defaultView, reg = overlayRegistry(doc);
  const existing = reg.stack.find(e => e.anchor === anchor && e.kind === kind);
  if (existing) { existing.close("toggle"); return existing; }
  ensureKitStyles(doc, "overlay");
  const dismissal = Object.freeze({
    escape: dismiss.escape !== false,
    outside: typeof dismiss.outside === "function" ? dismiss.outside : dismiss.outside !== false,
    anchorGone: dismiss.anchorGone !== false,
  });
  const el = doc.createElement("div");
  el.className = className ? `orbit-ui-overlay ${className}` : "orbit-ui-overlay";
  el.id = `orbit-ui-overlay-${++reg.serial}`;
  el.setAttribute("role", kind);
  el.setAttribute("data-kind", kind);
  if (label) el.setAttribute("aria-label", label);
  if (kind !== "tooltip") el.tabIndex = -1;
  if (width) el.style.width = `${width}px`;

  let closed = false, attached = false, scope = null, observer = null, host = null, measuredSize = null;
  const anchorControls = anchor.getAttribute("aria-controls");
  const refEl = () => (typeof reference === "function" ? reference() : reference) || anchor;
  const referenceNode = () => { const n = refEl(); return n?.nodeType === 1 ? n : null; };
  let parent = null;
  if (anchor.isConnected) {
    for (let i = reg.stack.length - 1; i >= 0; i--) {
      if (reg.stack[i].kind !== "tooltip" && contains(reg.stack[i].el, anchor)) { parent = reg.stack[i]; break; }
    }
  }
  const entry = { el, anchor, kind, parent, owner: owner ?? bundleOwner, dismiss: dismissal, composing: false, close, update, measure, place, referenceNode };
  const onCompStart = () => { entry.composing = true; };
  const onCompEnd = () => { entry.composing = false; };

  function measure(fresh = false) {
    if (closed) return null;
    if (!anchor.isConnected) return { gone: true };
    if (fresh) measuredSize = null;
    const box = refEl().getBoundingClientRect();
    const size = measuredSize || { width: el.offsetWidth, height: el.offsetHeight };
    const minWidth = anchorWidth ? Math.round(Math.min(Math.max(box.width, anchorWidth.min ?? 0), anchorWidth.max ?? Infinity)) : 0;
    const pos = overlayPosition({
      box, width: Math.max(size.width, minWidth), height: size.height,
      viewportWidth: view?.innerWidth ?? 0, viewportHeight: view?.innerHeight ?? 0, placement, offset,
    });
    const shift = containingOffset(el.parentNode, doc, view);
    if (shift) { pos.left -= Math.round(shift.left); pos.top -= Math.round(shift.top); }
    return minWidth ? { ...pos, minWidth } : pos;
  }

  function place(pos) {
    if (closed || !pos) return;
    if (pos.gone) { if (dismissal.anchorGone) close("anchor"); return; }
    if (pos.minWidth) el.style.minWidth = `${pos.minWidth}px`;
    el.style.left = `${pos.left}px`;
    el.style.top = `${pos.top}px`;
    el.setAttribute("data-side", pos.side);
  }

  function update(fresh = false) { place(measure(fresh === true)); }

  function moveFocus(event, items) {
    const i = items.indexOf(doc.activeElement), n = items.length;
    const next = event.key === "Home" ? 0 : event.key === "End" ? n - 1 : (i + (event.key === "ArrowDown" ? 1 : -1) + n) % n;
    event.preventDefault();
    focusNode(items[next]);
  }

  function onKey(event) {
    if (event.key === "Tab" && trapFocus) {
      const items = focusablesIn(el);
      if (!items.length) { event.preventDefault(); focusNode(el); return; }
      const active = doc.activeElement, first = items[0], last = items.at(-1), outside = !items.includes(active) && active !== el;
      if (event.shiftKey ? active === first || active === el || outside : active === last || outside) {
        event.preventDefault(); focusNode(event.shiftKey ? last : first);
      }
      return;
    }
    if (!MENU_KEYS.has(event.key) || (isTextField(event.target) && (event.key === "Home" || event.key === "End"))) return;
    if (kind === "menu") { const items = focusablesIn(el); if (items.length) moveFocus(event, items); return; }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      const rows = focusablesIn(el).filter(n => n.classList?.contains("orbit-ui-pop-row"));
      if (rows.includes(doc.activeElement)) moveFocus(event, rows);
    }
  }

  function close(reason = "close") {
    if (closed) return;
    closed = true;
    const children = reg.stack.filter(e => { for (let p = e.parent; p; p = p.parent) if (p === entry) return true; return false; });
    for (const child of children.reverse()) child.close(reason === "unload" ? "unload" : "parent");
    const idx = reg.stack.indexOf(entry);
    if (idx >= 0) reg.stack.splice(idx, 1);
    const active = doc.activeElement;
    const withinEl = !active || active === doc.body || contains(el, active);
    const back = kind !== "tooltip" && !NO_RETURN.has(reason) && el.isConnected && withinEl
      ? (isVisible(anchor) ? anchor : (referenceNode()?.isConnected ? referenceNode() : anchor))
      : null;
    el.removeEventListener("keydown", onKey);
    el.removeEventListener("compositionstart", onCompStart);
    el.removeEventListener("compositionend", onCompEnd);
    observer?.disconnect(); observer = null;
    if (scope) host.keymap.popScope(scope);
    scope = null;
    el.remove();
    if (attached && kind === "tooltip") restoreAttr(anchor, "aria-describedby", editTokens(anchor.getAttribute("aria-describedby"), el.id, false) || null);
    else if (attached) { anchor.setAttribute("aria-expanded", "false"); restoreAttr(anchor, "aria-controls", anchorControls); }
    if (!reg.stack.length) reg.detach?.();
    if (back?.isConnected) focusNode(back);
    onClose?.(reason);
  }

  if (!anchor.isConnected) { closed = true; onClose?.("anchor"); return entry; }
  const keep = new Set();
  for (let cur = parent; cur; cur = cur.parent) keep.add(cur);
  for (const e of [...reg.stack].reverse()) {
    if (keep.has(e)) continue;
    if (e.kind === "tooltip" || (kind !== "tooltip" && e.dismiss.outside === true)) e.close("replaced");
  }
  build?.(el, close);
  if (closed) return entry;

  (anchor.closest?.(".modal-container") || doc.body).appendChild(el);
  attached = true;
  reg.stack.push(entry);
  trackDocument(doc);
  listen(doc, reg);
  el.addEventListener("compositionstart", onCompStart);
  el.addEventListener("compositionend", onCompEnd);
  if (kind === "tooltip") {
    anchor.setAttribute("aria-describedby", editTokens(anchor.getAttribute("aria-describedby"), el.id, true));
  } else {
    anchor.setAttribute("aria-expanded", "true");
    anchor.setAttribute("aria-controls", el.id);
    el.addEventListener("keydown", onKey);
    host = app || view?.app || globalThis.app || null;
    if (typeof Scope === "function" && host?.keymap && host.scope) {
      scope = new Scope(host.scope);
      scope.register([], "Escape", event => {
        if (composingKey(event) || topmost(reg)?.composing || searchClaimsEscape(doc, reg)) return true;
        escapeTopmost(reg);
        return false;
      });
      for (const { modifiers = [], key, run } of keys) scope.register(modifiers, key, (e, c) => run(e, c));
      host.keymap.pushScope(scope);
    }
  }
  if (typeof view?.ResizeObserver === "function") {
    observer = new view.ResizeObserver(records => {
      for (const rec of records || []) if (rec?.target === el) measuredSize = borderBoxOf(rec);
      update();
    });
    observer.observe(anchor);
    observer.observe(el);
    const node = referenceNode();
    if (node && node !== anchor) observer.observe(node);
  }
  update();
  if (closed) return entry;
  if (trapFocus && !contains(el, doc.activeElement)) {
    const preferred = typeof initialFocus === "function" ? initialFocus() : initialFocus;
    focusNode(preferred && contains(el, preferred) ? preferred : focusablesIn(el)[0] || el);
  }
  return entry;
}

module.exports = {
  OVERLAY_OFFSET_PX, OVERLAY_VIEWPORT_MARGIN_PX, OVERLAY_KINDS, TOASTS_KEY, bundleOwner,
  floating, closeOverlays, hasLastingToast, overlayPosition, documentOf, closedDocument, contains, trackDocument,
};
