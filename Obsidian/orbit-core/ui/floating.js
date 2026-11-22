"use strict";

const { Scope } = require("obsidian");
const { frameScheduler } = require("../runtime/frame");
const { ensureKitStyles } = require("./kit-styles");

const OVERLAY_OFFSET_PX = 8;
const OVERLAY_VIEWPORT_MARGIN_PX = 8;
const OVERLAY_KINDS = Object.freeze(["menu", "listbox", "dialog", "tooltip"]);
const OVERLAYS_KEY = Symbol.for("orbit.overlays.v1");
const TOASTS_KEY = Symbol.for("orbit.toasts.v1");
const OVERLAY_DOCUMENTS_KEY = Symbol.for("orbit.overlayDocuments.v1");
const FOCUSABLE_SELECTOR = "button, input, select, textarea, a[href], [tabindex], [contenteditable=\"true\"]";
const MENU_KEYS = new Set(["ArrowDown", "ArrowUp", "Home", "End"]);
const CLOSE_REASONS_WITHOUT_FOCUS_RETURN = new Set(["outside", "anchor", "unload", "quiet"]);
const bundleOwner = Object.freeze({ overlayBundle: true });

function overlayDocuments() {
  const existing = globalThis[OVERLAY_DOCUMENTS_KEY];
  if (existing && existing.documents instanceof Set) return existing.documents;
  const registry = { documents: new Set() };
  globalThis[OVERLAY_DOCUMENTS_KEY] = registry;
  return registry.documents;
}

function liveDocuments() {
  const documents = [];
  const overlayDocumentSet = overlayDocuments();
  for (const reference of [...overlayDocumentSet]) {
    const doc = typeof reference?.deref === "function" ? reference.deref() : reference;
    if (!doc || doc.defaultView === null || doc.defaultView?.closed) overlayDocumentSet.delete(reference);
    else documents.push(doc);
  }
  return documents;
}

function trackDocument(doc) {
  if (liveDocuments().includes(doc)) return;
  overlayDocuments().add(typeof WeakRef === "function" ? new WeakRef(doc) : doc);
}

function ownedBy(entry, owner) {
  return entry.owner === owner || (owner !== bundleOwner && entry.owner === bundleOwner);
}

function closeOverlays(owner = bundleOwner) {
  let closed = 0;
  for (const doc of liveDocuments()) {
    for (const entry of [...(doc[OVERLAYS_KEY]?.stack || [])].reverse()) {
      if (!ownedBy(entry, owner) || !doc[OVERLAYS_KEY].stack.includes(entry)) continue;
      entry.close("unload");
      closed += 1;
    }
    for (const entry of [...(doc[TOASTS_KEY]?.toasts || [])]) {
      if (!ownedBy(entry, owner)) continue;
      entry.close("unload");
      closed += 1;
    }
  }
  return closed;
}

function documentOf(target) {
  if (!target || typeof target !== "object") return null;
  return target.nodeType === 9 ? target : target.ownerDocument || null;
}

function overlayRegistry(doc) {
  const existing = doc[OVERLAYS_KEY];
  if (existing && Array.isArray(existing.stack)) return existing;
  const registry = { stack: [], serial: 0, detach: null };
  doc[OVERLAYS_KEY] = registry;
  return registry;
}

function overlayPosition({ box, width, height, viewportWidth, viewportHeight, placement = "bottom-start", offset = OVERLAY_OFFSET_PX, margin = OVERLAY_VIEWPORT_MARGIN_PX }) {
  const [side = "bottom", align = "start"] = String(placement).split("-");
  const right = viewportWidth - margin;
  const bottom = viewportHeight - margin;
  const below = box.bottom + offset;
  const above = box.top - offset - height;
  const fitsBelow = below + height <= bottom;
  const fitsAbove = above >= margin;
  const roomierAbove = box.top > viewportHeight - box.bottom;
  const up = side === "top" ? fitsAbove || (!fitsBelow && roomierAbove) : !fitsBelow && (fitsAbove || roomierAbove);
  const top = Math.max(margin, Math.min(up ? above : below, bottom - height));
  const preferred = align === "end" ? box.right - width : align === "center" ? box.left + (box.width - width) / 2 : box.left;
  const left = Math.max(margin, Math.min(preferred, right - width));
  return { left: Math.round(left), top: Math.round(top), side: up ? "top" : "bottom" };
}

function contains(node, target) {
  return Boolean(node && target && (node === target || node.contains?.(target)));
}

function within(entry, target) {
  return contains(entry.el, target) || contains(entry.anchor, target) || contains(entry.referenceNode?.(), target);
}

function topmostEntry(registry, { tooltips = true } = {}) {
  for (let index = registry.stack.length - 1; index >= 0; index--) {
    const entry = registry.stack[index];
    if (tooltips || entry.kind !== "tooltip") return entry;
  }
  return null;
}

function descendantsOf(registry, ancestor) {
  return registry.stack.filter(entry => {
    for (let parent = entry.parent; parent; parent = parent.parent) if (parent === ancestor) return true;
    return false;
  });
}

function ancestorsOf(entry) {
  const chain = new Set();
  for (let current = entry; current; current = current.parent) chain.add(current);
  return chain;
}

function escapeTopmost(registry) {
  const top = topmostEntry(registry);
  if (!top) return false;
  if (top.dismiss.escape) top.close("escape");
  return true;
}

function composingTopmost(registry) {
  return Boolean(topmostEntry(registry)?.composing);
}

function searchClaimsEscape(doc, registry) {
  const active = doc.activeElement;
  const top = topmostEntry(registry);
  return Boolean(top && active?.classList?.contains("orbit-ui-search-input") && active.value && contains(top.el, active));
}

function dismissesOnPress(entry, event) {
  const rule = entry.dismiss.outside;
  return typeof rule === "function" ? rule(event) === true : Boolean(rule);
}

function pressAt(registry, event) {
  const target = event.target;
  for (const entry of [...registry.stack].reverse()) {
    if (entry.kind === "tooltip" && !within(entry, target) && dismissesOnPress(entry, event)) entry.close("outside");
  }
  const top = topmostEntry(registry, { tooltips: false });
  if (!top || within(top, target)) return;
  if (dismissesOnPress(top, event)) top.close("outside");
}

function positionsDue(registry, { all, targets }) {
  return registry.stack.filter(entry => all || targets.some(target => !contains(entry.el, target)));
}

function placeAll(entries) {
  const measured = entries.map(entry => [entry, typeof entry.measure === "function" ? entry.measure() : undefined]);
  return () => {
    for (const [entry, position] of measured) {
      if (position === undefined) entry.update();
      else entry.place(position);
    }
  };
}

function listen(doc, registry) {
  if (registry.detach) return;
  const view = doc.defaultView;
  const pending = { all: false, targets: [] };
  let cancelRead = null;
  let cancelWrite = null;
  const flush = () => {
    cancelRead = null;
    const due = positionsDue(registry, pending);
    pending.all = false;
    pending.targets = [];
    const write = placeAll(due);
    cancelWrite = frameScheduler(view).write(() => {
      cancelWrite = null;
      write();
    });
  };
  const schedule = () => {
    if (!cancelRead) cancelRead = frameScheduler(view).read(flush);
  };
  const onPointerDown = event => pressAt(registry, event);
  const onKeyDown = event => {
    if (event.key !== "Escape" || event.defaultPrevented || event.isComposing || event.keyCode === 229 || composingTopmost(registry) || searchClaimsEscape(doc, registry)) return;
    if (!escapeTopmost(registry)) return;
    event.preventDefault();
    event.stopPropagation();
  };
  const onScroll = event => {
    pending.targets.push(event.target);
    schedule();
  };
  const onResize = () => {
    pending.all = true;
    schedule();
  };
  doc.addEventListener("pointerdown", onPointerDown, true);
  doc.addEventListener("keydown", onKeyDown, true);
  doc.addEventListener("scroll", onScroll, true);
  view?.addEventListener?.("resize", onResize);
  registry.detach = () => {
    doc.removeEventListener("pointerdown", onPointerDown, true);
    doc.removeEventListener("keydown", onKeyDown, true);
    doc.removeEventListener("scroll", onScroll, true);
    view?.removeEventListener?.("resize", onResize);
    cancelRead?.();
    cancelWrite?.();
    cancelRead = null;
    cancelWrite = null;
    registry.detach = null;
  };
}

function settleListeners(registry) {
  if (!registry.stack.length) registry.detach?.();
}

function parentFor(registry, anchor) {
  for (let index = registry.stack.length - 1; index >= 0; index--) {
    const entry = registry.stack[index];
    if (entry.kind !== "tooltip" && contains(entry.el, anchor)) return entry;
  }
  return null;
}

function closeUnrelated(registry, parent, kind) {
  const keep = ancestorsOf(parent);
  for (const entry of [...registry.stack].reverse()) {
    if (keep.has(entry)) continue;
    if (entry.kind === "tooltip") entry.close("replaced");
    else if (kind !== "tooltip" && entry.dismiss.outside === true) entry.close("replaced");
  }
}

function isVisible(node) {
  if (node.hidden) return false;
  if (typeof node.getClientRects !== "function") return true;
  return node.getClientRects().length > 0;
}

function isElement(node) {
  return node?.nodeType === 1;
}

function borderBoxOf(record) {
  const box = Array.isArray(record?.borderBoxSize) ? record.borderBoxSize[0] : record?.borderBoxSize;
  return box && Number.isFinite(box.inlineSize) && Number.isFinite(box.blockSize) ? { width: box.inlineSize, height: box.blockSize } : null;
}

function clampWidth(width, { min = 0, max = Infinity } = {}) {
  return Math.min(Math.max(width, min), max);
}

function focusablesIn(el) {
  return [...el.querySelectorAll(FOCUSABLE_SELECTOR)].filter(node => node.tabIndex >= 0 && !node.disabled && isVisible(node));
}

function isTextField(node) {
  if (!node || node.nodeType !== 1) return false;
  if (node.isContentEditable || node.getAttribute?.("contenteditable") === "true") return true;
  if (node.tagName === "TEXTAREA") return true;
  return node.tagName === "INPUT" && !["button", "checkbox", "radio", "submit", "reset", "range", "color", "file"].includes(String(node.type || "text").toLowerCase());
}

function focusIsWithin(doc, el) {
  const active = doc.activeElement;
  return !active || active === doc.body || contains(el, active);
}

function focusNode(node) {
  node?.focus?.({ preventScroll: true });
}

function addToken(value, token) {
  const tokens = String(value || "").split(/\s+/).filter(Boolean);
  if (!tokens.includes(token)) tokens.push(token);
  return tokens.join(" ");
}

function removeToken(value, token) {
  return String(value || "").split(/\s+/).filter(name => name && name !== token).join(" ");
}

function restoreAttribute(node, name, previous) {
  if (previous === null || previous === undefined) node.removeAttribute(name);
  else node.setAttribute(name, previous);
}

function floating(anchor, build, options = {}) {
  const {
    kind = "dialog",
    label = "",
    placement = "bottom-start",
    offset = OVERLAY_OFFSET_PX,
    width,
    anchorWidth = null,
    trapFocus = kind !== "tooltip",
    dismiss = {},
    className = "",
    reference = null,
    initialFocus = null,
    onClose = null,
    app = null,
    owner = bundleOwner,
    keys = [],
  } = options;
  if (!OVERLAY_KINDS.includes(kind)) throw new RangeError(`Unknown overlay kind: ${String(kind)}`);
  if (!Array.isArray(keys) || keys.some(entry => typeof entry?.key !== "string" || typeof entry.run !== "function")) throw new TypeError("Overlay keys take { modifiers, key, run }.");
  const doc = anchor.ownerDocument;
  const view = doc.defaultView;
  const registry = overlayRegistry(doc);
  const open = registry.stack.find(entry => entry.anchor === anchor && entry.kind === kind);
  if (open) {
    open.close("toggle");
    return open;
  }
  ensureKitStyles(doc, "overlay");
  const dismissal = Object.freeze({
    escape: dismiss.escape !== false,
    outside: typeof dismiss.outside === "function" ? dismiss.outside : dismiss.outside !== false,
    anchorGone: dismiss.anchorGone !== false,
  });
  const el = doc.createElement("div");
  el.className = ["orbit-ui-overlay", className].filter(Boolean).join(" ");
  el.id = `orbit-ui-overlay-${++registry.serial}`;
  el.setAttribute("role", kind);
  el.setAttribute("data-kind", kind);
  if (label) el.setAttribute("aria-label", label);
  if (kind !== "tooltip") el.tabIndex = -1;
  if (width) el.style.width = `${width}px`;

  let closed = false;
  let attached = false;
  let scope = null;
  let observer = null;
  let host = null;
  let measuredSize = null;
  const anchorControls = anchor.getAttribute("aria-controls");
  const referenceElement = () => (typeof reference === "function" ? reference() : reference) || anchor;
  const referenceNode = () => {
    const node = referenceElement();
    return isElement(node) ? node : null;
  };
  const parent = anchor.isConnected ? parentFor(registry, anchor) : null;
  const entry = { el, anchor, kind, parent, owner: owner ?? bundleOwner, dismiss: dismissal, composing: false, close, update, measure, place, referenceNode };
  const onCompositionStart = () => { entry.composing = true; };
  const onCompositionEnd = () => { entry.composing = false; };

  function sizeOf() {
    return measuredSize || { width: el.offsetWidth, height: el.offsetHeight };
  }

  function measure() {
    if (closed) return null;
    if (!anchor.isConnected) return { gone: true };
    const box = referenceElement().getBoundingClientRect();
    const size = sizeOf();
    const minWidth = anchorWidth ? Math.round(clampWidth(box.width, anchorWidth)) : 0;
    const position = overlayPosition({
      box,
      width: Math.max(size.width, minWidth),
      height: size.height,
      viewportWidth: view?.innerWidth ?? 0,
      viewportHeight: view?.innerHeight ?? 0,
      placement,
      offset,
    });
    return minWidth ? { ...position, minWidth } : position;
  }

  function place(position) {
    if (closed || !position) return;
    if (position.gone) {
      if (dismissal.anchorGone) close("anchor");
      return;
    }
    if (position.minWidth) el.style.minWidth = `${position.minWidth}px`;
    el.style.left = `${position.left}px`;
    el.style.top = `${position.top}px`;
    el.setAttribute("data-side", position.side);
  }

  function update() {
    place(measure());
  }

  function moveFocus(event, items) {
    const index = items.indexOf(doc.activeElement);
    const last = items.length - 1;
    const next = event.key === "Home" ? 0
      : event.key === "End" ? last
        : event.key === "ArrowDown" ? (index + 1) % items.length
          : (index - 1 + items.length) % items.length;
    event.preventDefault();
    focusNode(items[next]);
  }

  function onKey(event) {
    if (event.key === "Tab" && trapFocus) {
      const items = focusablesIn(el);
      if (!items.length) {
        event.preventDefault();
        focusNode(el);
        return;
      }
      const active = doc.activeElement;
      const first = items[0];
      const last = items[items.length - 1];
      const outside = !items.includes(active);
      if (event.shiftKey ? active === first || active === el || outside && active !== el : active === last || outside && active !== el) {
        event.preventDefault();
        focusNode(event.shiftKey ? last : first);
      }
      return;
    }
    if (!MENU_KEYS.has(event.key)) return;
    if (isTextField(event.target) && (event.key === "Home" || event.key === "End")) return;
    if (kind === "menu") {
      const items = focusablesIn(el);
      if (items.length) moveFocus(event, items);
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const rows = focusablesIn(el).filter(node => node.classList?.contains("orbit-ui-pop-row"));
    if (rows.includes(doc.activeElement)) moveFocus(event, rows);
  }

  function focusReturnTarget() {
    if (isVisible(anchor)) return anchor;
    const node = referenceNode();
    return node && node.isConnected ? node : anchor;
  }

  function close(reason = "close") {
    if (closed) return;
    closed = true;
    for (const child of descendantsOf(registry, entry).reverse()) child.close(reason === "unload" ? "unload" : "parent");
    const index = registry.stack.indexOf(entry);
    if (index >= 0) registry.stack.splice(index, 1);
    const returnFocus = kind !== "tooltip" && !CLOSE_REASONS_WITHOUT_FOCUS_RETURN.has(reason) && el.isConnected && focusIsWithin(doc, el);
    const back = returnFocus ? focusReturnTarget() : null;
    el.removeEventListener("keydown", onKey);
    el.removeEventListener("compositionstart", onCompositionStart);
    el.removeEventListener("compositionend", onCompositionEnd);
    observer?.disconnect();
    observer = null;
    if (scope) host.keymap.popScope(scope);
    scope = null;
    el.remove();
    if (attached && kind === "tooltip") {
      restoreAttribute(anchor, "aria-describedby", removeToken(anchor.getAttribute("aria-describedby"), el.id) || null);
    } else if (attached) {
      anchor.setAttribute("aria-expanded", "false");
      restoreAttribute(anchor, "aria-controls", anchorControls);
    }
    settleListeners(registry);
    if (back?.isConnected) focusNode(back);
    onClose?.(reason);
  }

  if (!anchor.isConnected) {
    closed = true;
    onClose?.("anchor");
    return entry;
  }
  closeUnrelated(registry, parent, kind);
  build?.(el, close);
  if (closed) return entry;

  (anchor.closest?.(".modal-container") || doc.body).appendChild(el);
  attached = true;
  registry.stack.push(entry);
  trackDocument(doc);
  listen(doc, registry);
  el.addEventListener("compositionstart", onCompositionStart);
  el.addEventListener("compositionend", onCompositionEnd);
  if (kind === "tooltip") {
    anchor.setAttribute("aria-describedby", addToken(anchor.getAttribute("aria-describedby"), el.id));
  } else {
    anchor.setAttribute("aria-expanded", "true");
    anchor.setAttribute("aria-controls", el.id);
    el.addEventListener("keydown", onKey);
    host = app || view?.app || globalThis.app || null;
    if (typeof Scope === "function" && host?.keymap && host.scope) {
      scope = new Scope(host.scope);
      scope.register([], "Escape", event => {
        if (event?.isComposing || composingTopmost(registry) || searchClaimsEscape(doc, registry)) return true;
        escapeTopmost(registry);
        return false;
      });
      for (const { modifiers = [], key, run } of keys) scope.register(modifiers, key, (event, context) => run(event, context));
      host.keymap.pushScope(scope);
    }
  }
  const Observer = view?.ResizeObserver;
  if (typeof Observer === "function") {
    observer = new Observer(records => {
      for (const record of records || []) if (record?.target === el) measuredSize = borderBoxOf(record) || measuredSize;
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
  OVERLAY_OFFSET_PX,
  OVERLAY_VIEWPORT_MARGIN_PX,
  OVERLAY_KINDS,
  OVERLAYS_KEY,
  TOASTS_KEY,
  bundleOwner,
  floating,
  closeOverlays,
  overlayPosition,
  documentOf,
  contains,
  trackDocument,
};
