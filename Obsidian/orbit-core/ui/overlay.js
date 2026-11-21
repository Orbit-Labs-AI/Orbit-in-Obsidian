"use strict";

const { Scope } = require("obsidian");
const { t } = require("../runtime/i18n");
const { nextFrame } = require("../runtime/frame");
const { ensureKitStyles } = require("./kit-styles");

const OVERLAY_OFFSET_PX = 8;
const OVERLAY_VIEWPORT_MARGIN_PX = 8;
const TOAST_TIMEOUT_MS = 4000;
const TOAST_EXIT_MS = 100;
const TOAST_STACK_LIMIT = 3;
const OVERLAY_KINDS = Object.freeze(["menu", "listbox", "dialog", "tooltip"]);
const OVERLAYS_KEY = Symbol.for("orbit.overlays.v1");
const TOASTS_KEY = Symbol.for("orbit.toasts.v1");
const FOCUSABLE_SELECTOR = "button, input, select, textarea, a[href], [tabindex], [contenteditable=\"true\"]";
const MENU_KEYS = new Set(["ArrowDown", "ArrowUp", "Home", "End"]);
const CLOSE_REASONS_WITHOUT_FOCUS_RETURN = new Set(["outside", "anchor"]);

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

function toastRegistry(doc) {
  const existing = doc[TOASTS_KEY];
  if (existing && Array.isArray(existing.toasts)) return existing;
  const registry = { region: null, toasts: [] };
  doc[TOASTS_KEY] = registry;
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
  return contains(entry.el, target) || contains(entry.anchor, target);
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

function pressAt(registry, target) {
  for (const entry of [...registry.stack].reverse()) {
    if (entry.kind === "tooltip" && entry.dismiss.outside && !within(entry, target)) entry.close("outside");
  }
  const top = topmostEntry(registry, { tooltips: false });
  if (!top || within(top, target)) return;
  if (top.dismiss.outside) top.close("outside");
}

function updateAll(registry, scrolled) {
  for (const entry of [...registry.stack]) if (!contains(entry.el, scrolled)) entry.update();
}

function listen(doc, registry) {
  if (registry.detach) return;
  const view = doc.defaultView;
  const onPointerDown = event => pressAt(registry, event.target);
  const onKeyDown = event => {
    if (event.key !== "Escape" || event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
    if (!escapeTopmost(registry)) return;
    event.preventDefault();
    event.stopPropagation();
  };
  const onScroll = event => updateAll(registry, event.target);
  const onResize = () => updateAll(registry, null);
  doc.addEventListener("pointerdown", onPointerDown, true);
  doc.addEventListener("keydown", onKeyDown, true);
  doc.addEventListener("scroll", onScroll, true);
  view?.addEventListener?.("resize", onResize);
  registry.detach = () => {
    doc.removeEventListener("pointerdown", onPointerDown, true);
    doc.removeEventListener("keydown", onKeyDown, true);
    doc.removeEventListener("scroll", onScroll, true);
    view?.removeEventListener?.("resize", onResize);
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
    else if (kind !== "tooltip" && entry.dismiss.outside) entry.close("replaced");
  }
}

function isVisible(node) {
  if (node.hidden) return false;
  if (typeof node.getClientRects !== "function") return true;
  return node.getClientRects().length > 0;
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
    trapFocus = kind !== "tooltip",
    dismiss = {},
    className = "",
    reference = null,
    initialFocus = null,
    onClose = null,
    app = null,
  } = options;
  if (!OVERLAY_KINDS.includes(kind)) throw new RangeError(`Unknown overlay kind: ${String(kind)}`);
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
    outside: dismiss.outside !== false,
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
  const anchorControls = anchor.getAttribute("aria-controls");
  const referenceElement = () => (typeof reference === "function" ? reference() : reference) || anchor;
  const parent = anchor.isConnected ? parentFor(registry, anchor) : null;
  const entry = { el, anchor, kind, parent, dismiss: dismissal, close, update };

  function update() {
    if (closed) return;
    if (!anchor.isConnected) {
      if (dismissal.anchorGone) close("anchor");
      return;
    }
    const position = overlayPosition({
      box: referenceElement().getBoundingClientRect(),
      width: el.offsetWidth,
      height: el.offsetHeight,
      viewportWidth: view?.innerWidth ?? 0,
      viewportHeight: view?.innerHeight ?? 0,
      placement,
      offset,
    });
    el.style.left = `${position.left}px`;
    el.style.top = `${position.top}px`;
    el.setAttribute("data-side", position.side);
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

  function close(reason = "close") {
    if (closed) return;
    closed = true;
    for (const child of descendantsOf(registry, entry).reverse()) child.close("parent");
    const index = registry.stack.indexOf(entry);
    if (index >= 0) registry.stack.splice(index, 1);
    const returnFocus = kind !== "tooltip" && !CLOSE_REASONS_WITHOUT_FOCUS_RETURN.has(reason) && el.isConnected && focusIsWithin(doc, el);
    el.removeEventListener("keydown", onKey);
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
    if (returnFocus && anchor.isConnected) focusNode(anchor);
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
  listen(doc, registry);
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
        if (event?.isComposing) return true;
        escapeTopmost(registry);
        return false;
      });
      host.keymap.pushScope(scope);
    }
  }
  const Observer = view?.ResizeObserver;
  if (typeof Observer === "function") {
    observer = new Observer(() => update());
    observer.observe(anchor);
    observer.observe(el);
    const ref = referenceElement();
    if (ref !== anchor) observer.observe(ref);
  }
  update();
  if (closed) return entry;
  if (trapFocus && !contains(el, doc.activeElement)) {
    const preferred = typeof initialFocus === "function" ? initialFocus() : initialFocus;
    focusNode(preferred && contains(el, preferred) ? preferred : focusablesIn(el)[0] || el);
  }
  return entry;
}

function confirm(anchor, { title = "", text = "", confirmLabel = "", cancelLabel = "", tone = "", placement = "bottom-start", width } = {}) {
  return new Promise(resolve => {
    let answer = false;
    let built = false;
    let preferred = null;
    floating(anchor, (panel, close) => {
      built = true;
      const kit = require("./ui-kit");
      panel.setAttribute("role", "alertdialog");
      if (title) {
        const heading = kit.el(panel, "div", "orbit-ui-confirm-title", title);
        heading.id = `${panel.id}-title`;
        panel.setAttribute("aria-labelledby", heading.id);
      }
      if (text) {
        const body = kit.el(panel, "div", "orbit-ui-confirm-text", text);
        body.id = `${panel.id}-text`;
        panel.setAttribute("aria-describedby", body.id);
      }
      const actions = kit.el(panel, "div", "orbit-ui-confirm-actions");
      const cancel = kit.button(actions, { label: cancelLabel || t("Cancel"), onClick: () => close("cancel") });
      cancel.setAttribute("data-action", "cancel");
      const accept = kit.button(actions, {
        label: confirmLabel || t("Confirm"),
        variant: tone === "danger" ? "primary danger" : "primary",
        onClick: () => {
          answer = true;
          close("confirm");
        },
      });
      accept.setAttribute("data-action", "confirm");
      preferred = tone === "danger" ? cancel : accept;
    }, {
      kind: "dialog",
      label: title ? "" : t("Confirm"),
      placement,
      width,
      className: "orbit-ui-confirm",
      initialFocus: () => preferred,
      onClose: () => resolve(answer),
    });
    if (!built) resolve(false);
  });
}

function prefersReducedMotion(view) {
  try {
    return Boolean(view?.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);
  } catch {
    return false;
  }
}

function toast(target, { text = "", tone = "neutral", icon = "", action = null, timeoutMs = TOAST_TIMEOUT_MS } = {}) {
  const doc = documentOf(target);
  const view = doc.defaultView;
  const kit = require("./ui-kit");
  ensureKitStyles(doc, "overlay");
  const registry = toastRegistry(doc);
  let region = registry.region;
  const fresh = !region || !region.isConnected;
  if (fresh) {
    region = doc.createElement("div");
    region.className = "orbit-ui-toasts";
    region.setAttribute("aria-live", "polite");
    region.setAttribute("aria-atomic", "false");
    region.setAttribute("aria-relevant", "additions text");
    doc.body.appendChild(region);
    registry.region = region;
  }
  const el = doc.createElement("div");
  el.className = "orbit-ui-toast";
  el.setAttribute("data-tone", tone || "neutral");
  if (icon) {
    const mark = kit.el(el, "span", "orbit-ui-toast-icon");
    mark.setAttribute("aria-hidden", "true");
    try { require("obsidian").setIcon?.(mark, icon); } catch { mark.remove(); }
  }
  kit.el(el, "span", "orbit-ui-toast-text", text);
  let closed = false;
  let timer = 0;
  let cancelEntryFrame = null;
  let exitTimer = 0;
  const entry = { el, close };
  if (action?.label) {
    const button = kit.button(el, {
      label: action.label,
      variant: "quiet",
      size: "small",
      onClick: event => {
        if (closed) return;
        try { action.onClick?.(event); } finally { close("action"); }
      },
    });
    button.setAttribute("data-action", "toast-action");
  }
  const dismissButton = kit.iconButton(el, { icon: "x", label: t("Dismiss"), size: "small", onClick: () => close("dismiss") });
  dismissButton.setAttribute("data-action", "dismiss");

  const stopTimer = () => {
    if (timer) view?.clearTimeout?.(timer);
    timer = 0;
  };
  const startTimer = () => {
    stopTimer();
    if (closed || !(timeoutMs > 0) || !Number.isFinite(timeoutMs) || !view?.setTimeout) return;
    timer = view.setTimeout(() => {
      timer = 0;
      close("timeout");
    }, timeoutMs);
  };
  const onEnter = () => stopTimer();
  const onLeave = event => {
    if (event?.type === "focusout" && contains(el, event.relatedTarget)) return;
    startTimer();
  };
  el.addEventListener("pointerenter", onEnter);
  el.addEventListener("pointerleave", onLeave);
  el.addEventListener("focusin", onEnter);
  el.addEventListener("focusout", onLeave);

  function settleRegion() {
    if (registry.toasts.length || !region || region.children?.length) return;
    region.remove();
    if (registry.region === region) registry.region = null;
  }

  function finish() {
    exitTimer = 0;
    el.removeEventListener("pointerenter", onEnter);
    el.removeEventListener("pointerleave", onLeave);
    el.removeEventListener("focusin", onEnter);
    el.removeEventListener("focusout", onLeave);
    el.remove();
    settleRegion();
  }

  function close(reason = "close") {
    if (closed) return;
    closed = true;
    stopTimer();
    cancelEntryFrame?.();
    cancelEntryFrame = null;
    const index = registry.toasts.indexOf(entry);
    if (index >= 0) registry.toasts.splice(index, 1);
    if (!el.isConnected || prefersReducedMotion(view) || !view?.setTimeout) {
      finish();
      return reason;
    }
    el.classList.add("is-leaving");
    exitTimer = view.setTimeout(finish, TOAST_EXIT_MS);
    return reason;
  }

  registry.toasts.push(entry);
  while (registry.toasts.length > TOAST_STACK_LIMIT) registry.toasts[0].close("limit");
  if (fresh && view) {
    cancelEntryFrame = nextFrame(view, () => {
      cancelEntryFrame = null;
      if (!closed) region.insertBefore(el, region.firstChild || null);
    });
  } else {
    region.appendChild(el);
  }
  startTimer();
  return entry;
}

module.exports = {
  OVERLAY_OFFSET_PX,
  OVERLAY_VIEWPORT_MARGIN_PX,
  TOAST_TIMEOUT_MS,
  TOAST_EXIT_MS,
  TOAST_STACK_LIMIT,
  OVERLAY_KINDS,
  floating,
  confirm,
  toast,
  overlayPosition,
};
