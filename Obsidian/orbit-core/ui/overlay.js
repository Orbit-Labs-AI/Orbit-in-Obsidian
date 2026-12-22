"use strict";

const { t, registerCatalogs } = require("../runtime/i18n");
const { nextFrame } = require("../runtime/frame");
const ensureKitStyles = (doc, layer) => require("./kit-styles-runtime").ensureKitStyles(doc, layer);
const {
  OVERLAY_OFFSET_PX, OVERLAY_VIEWPORT_MARGIN_PX, OVERLAY_KINDS, TOASTS_KEY, bundleOwner,
  floating, closeOverlays, overlayPosition, documentOf, contains, trackDocument,
} = require("./floating");

const OVERLAY_CATALOG = () => require("../locales/shared/overlay");
registerCatalogs?.([OVERLAY_CATALOG]);

const TOAST_EXIT_MS = 100;
const TOAST_STACK_LIMIT = 3;

function confirm(anchor, { title = "", text = "", confirmLabel = "", cancelLabel = "", tone = "", placement = "bottom-start", width, owner = bundleOwner } = {}) {
  registerCatalogs?.([OVERLAY_CATALOG]);
  return new Promise(resolve => {
    let answer = false, built = false, preferred = null;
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
        onClick: () => { answer = true; close("confirm"); },
      });
      accept.setAttribute("data-action", "confirm");
      preferred = tone === "danger" ? cancel : accept;
    }, {
      kind: "dialog", label: title ? "" : t("Confirm"), placement, width,
      className: "orbit-ui-confirm", initialFocus: () => preferred, onClose: () => resolve(answer), owner,
    });
    if (!built) resolve(false);
  });
}

function toast(target, { text = "", tone = "neutral", icon = "", action = null, timeoutMs = 4000, owner = bundleOwner, onClose = null } = {}) {
  registerCatalogs?.([OVERLAY_CATALOG]);
  const doc = documentOf(target);
  if (!doc?.body) return { el: null, close() {} };
  const view = doc.defaultView;
  const kit = require("./ui-kit");
  ensureKitStyles(doc, "overlay");
  const reg = Array.isArray(doc[TOASTS_KEY]?.toasts) ? doc[TOASTS_KEY] : (doc[TOASTS_KEY] = { region: null, toasts: [] });
  let region = reg.region;
  const fresh = !region?.isConnected;
  if (fresh) {
    region = doc.createElement("div");
    region.className = "orbit-ui-toasts";
    kit.setAttrs(region, { "aria-live": "polite", "aria-atomic": "false", "aria-relevant": "additions text" });
    doc.body.appendChild(region);
    reg.region = region;
  }
  const el = doc.createElement("div");
  el.className = "orbit-ui-toast";
  el.setAttribute("data-tone", tone || "neutral");
  const timed = timeoutMs > 0 && Number.isFinite(timeoutMs);
  if (!timed) el.setAttribute("data-lasting", "true");
  if (icon) {
    const mark = kit.el(el, "span", "orbit-ui-toast-icon");
    mark.setAttribute("aria-hidden", "true");
    if (!kit.fillIcon(mark, icon)) mark.remove();
  }
  kit.el(el, "span", "orbit-ui-toast-text", text);
  let closed = false, timer = 0, cancelFrame = null;
  const entry = { el, close, owner: owner ?? bundleOwner, lasting: !(timeoutMs > 0) };
  if (action?.label) {
    const btn = kit.button(el, {
      label: action.label, variant: "quiet", size: "small",
      onClick: event => { if (closed) return; try { action.onClick?.(event); } finally { close("action"); } },
    });
    btn.setAttribute("data-action", "toast-action");
  }
  kit.iconButton(el, { icon: "x", label: t("Dismiss"), size: "small", onClick: () => close("dismiss") }).setAttribute("data-action", "dismiss");

  const stop = () => { if (timer) view?.clearTimeout?.(timer); timer = 0; };
  const start = () => {
    stop();
    if (!closed && timed && view?.setTimeout) {
      timer = view.setTimeout(() => { timer = 0; close("timeout"); }, timeoutMs);
    }
  };
  const onLeave = e => { if (e?.type !== "focusout" || !contains(el, e.relatedTarget)) start(); };
  const book = kit.listenBook();
  book.add(el, "pointerenter", stop);
  book.add(el, "pointerleave", onLeave);
  book.add(el, "focusin", stop);
  book.add(el, "focusout", onLeave);

  function finish() {
    book.clear();
    el.remove();
    if (!reg.toasts.length && region && !region.children?.length) {
      region.remove();
      if (reg.region === region) reg.region = null;
    }
  }

  function close(reason = "close") {
    if (closed) return;
    closed = true;
    stop();
    cancelFrame?.(); cancelFrame = null;
    const i = reg.toasts.indexOf(entry);
    if (i >= 0) reg.toasts.splice(i, 1);
    onClose?.(reason);
    if (reason === "unload" || !el.isConnected || kit.reducedMotion(view) || !view?.setTimeout) { finish(); return reason; }
    el.classList.add("is-leaving");
    view.setTimeout(finish, TOAST_EXIT_MS);
    return reason;
  }

  reg.toasts.push(entry);
  trackDocument(doc);
  while (reg.toasts.length > TOAST_STACK_LIMIT) (reg.toasts.slice(0, -1).find(shown => !shown.lasting) || reg.toasts[0]).close("limit");
  if (fresh && view) cancelFrame = nextFrame(view, () => { cancelFrame = null; if (!closed) region.insertBefore(el, region.firstChild || null); });
  else region.appendChild(el);
  start();
  return entry;
}

module.exports = {
  OVERLAY_OFFSET_PX, OVERLAY_VIEWPORT_MARGIN_PX, TOAST_EXIT_MS, TOAST_STACK_LIMIT, OVERLAY_KINDS,
  floating, confirm, toast, closeOverlays, overlayPosition,
};
