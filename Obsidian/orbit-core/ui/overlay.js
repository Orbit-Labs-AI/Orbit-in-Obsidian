"use strict";

const { t, registerCatalogs } = require("../runtime/i18n");
const { nextFrame } = require("../runtime/frame");
const { ensureKitStyles } = require("./kit-styles");
const {
  OVERLAY_OFFSET_PX,
  OVERLAY_VIEWPORT_MARGIN_PX,
  OVERLAY_KINDS,
  TOASTS_KEY,
  bundleOwner,
  floating,
  closeOverlays,
  overlayPosition,
  documentOf,
  contains,
  trackDocument,
} = require("./floating");

registerCatalogs([require("../locales/shared/overlay")]);

const TOAST_TIMEOUT_MS = 4000;
const TOAST_EXIT_MS = 100;
const TOAST_STACK_LIMIT = 3;

function toastRegistry(doc) {
  const existing = doc[TOASTS_KEY];
  if (existing && Array.isArray(existing.toasts)) return existing;
  const registry = { region: null, toasts: [] };
  doc[TOASTS_KEY] = registry;
  return registry;
}

function confirm(anchor, { title = "", text = "", confirmLabel = "", cancelLabel = "", tone = "", placement = "bottom-start", width, owner = bundleOwner } = {}) {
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
      owner,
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

function toast(target, { text = "", tone = "neutral", icon = "", action = null, timeoutMs = TOAST_TIMEOUT_MS, owner = bundleOwner } = {}) {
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
  const entry = { el, close, owner: owner ?? bundleOwner };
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
    if (reason === "unload" || !el.isConnected || prefersReducedMotion(view) || !view?.setTimeout) {
      finish();
      return reason;
    }
    el.classList.add("is-leaving");
    exitTimer = view.setTimeout(finish, TOAST_EXIT_MS);
    return reason;
  }

  registry.toasts.push(entry);
  trackDocument(doc);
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
  closeOverlays,
  overlayPosition,
};
