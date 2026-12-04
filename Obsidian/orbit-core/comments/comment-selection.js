"use strict";
const { rectOf } = require("./comment-panel");
const { t } = require("../runtime/i18n");
const nextFrame = (win, run) => require("../runtime/frame").nextFrame(win, run);
function icon(el, name) { try { require("obsidian").setIcon?.(el, name); } catch {} }
class SelectionToolbar {
  constructor(doc, owner, { lifetime = owner } = {}) {
    this.doc = doc; this.owner = owner; this.control = doc.createElement("button");
    this.control.type = "button"; this.control.className = "orbit-ui-btn mod-primary orbit-comment-selection"; this.control.hidden = true;
    const glyph = doc.createElement("span"); glyph.className = "orbit-comment-selection-icon"; this.control.appendChild(glyph); icon(glyph, "message-square-plus");
    this.label = doc.createElement("span"); this.label.className = "orbit-ui-btn-label"; this.label.textContent = t("Comment on selection"); this.control.appendChild(this.label);
    this.control.setAttribute("aria-label", t("Comment on selection (Mod+Shift+M)")); doc.body.appendChild(this.control);
    this.extra = doc.createElement("button"); this.extra.type = "button"; this.extra.className = "orbit-ui-btn orbit-comment-selection is-extra"; this.extra.hidden = true;
    const extraGlyph = doc.createElement("span"); extraGlyph.className = "orbit-comment-selection-icon"; this.extra.appendChild(extraGlyph); icon(extraGlyph, "text-cursor-input");
    this.extraLabel = doc.createElement("span"); this.extraLabel.className = "orbit-ui-btn-label"; this.extra.appendChild(this.extraLabel); doc.body.appendChild(this.extra);
    for (const type of ["pointerdown", "mousedown"]) this.extra.addEventListener(type, event => event.preventDefault());
    this.closer = doc.createElement("button"); this.closer.type = "button"; this.closer.className = "orbit-ui-btn orbit-comment-selection is-close"; this.closer.hidden = true;
    const closeGlyph = doc.createElement("span"); closeGlyph.className = "orbit-comment-selection-icon"; this.closer.appendChild(closeGlyph); icon(closeGlyph, "x"); doc.body.appendChild(this.closer);
    for (const type of ["pointerdown", "mousedown"]) this.closer.addEventListener(type, event => event.preventDefault());
    this.closer.addEventListener("click", () => { const close = this.snapshot?.close; if (close && !this.disposed) close.activate(); });
    this.extra.addEventListener("click", () => { const action = this.extraAction; if (!action || !this.snapshot || this.disposed) return; action.activate(); this.activate(); });
    this.control.addEventListener("pointerdown", event => event.preventDefault());
    this.control.addEventListener("mousedown", event => event.preventDefault());
    this.control.addEventListener("click", () => this.activate());
    this.control.addEventListener("keydown", event => { if (event.key === "Escape") { this.hide(); } });
    const win = doc.defaultView;
    this.placeFrame = null;
    const cancelPlace = () => {
      if (this.placeFrame !== null) { this.placeFrame(); this.placeFrame = null; }
    };
    this.cancelPlace = cancelPlace;
    this.schedulePlace = () => {
      if (!this.snapshot || this.disposed || this.placeFrame !== null) return;
      this.placeFrame = nextFrame(win, () => { this.placeFrame = null; this.place(); });
    };
    const reposition = () => this.schedulePlace();
    const menu = event => { if (this.snapshot?.close && !this.control.contains(event?.target) && !this.closer.contains(event?.target)) return; cancelPlace(); this.snapshot = null; this.control.hidden = true; this.extra.hidden = true; this.closer.hidden = true; };
    doc.addEventListener?.("scroll", reposition, true); win?.addEventListener("resize", reposition); doc.addEventListener?.("contextmenu", menu, true);
    this.release = () => {
      cancelPlace();
      this.control.remove(); this.extra.remove(); this.closer.remove(); doc.removeEventListener?.("scroll", reposition, true); win?.removeEventListener("resize", reposition); doc.removeEventListener?.("contextmenu", menu, true); this.snapshot = null;
    };
    lifetime.register(() => this.dispose());
  }
  dispose() { if (this.disposed) return; this.disposed = true; this.release(); }
  show(snapshot) {
    if (this.disposed) return;
    this.snapshot = snapshot; this.control.hidden = false;
    this.label.textContent = t(snapshot.refused ? "Use source mode for exact selection" : this.owner?.selectionLabel?.(snapshot) || "Comment on selection");
    this.control.classList.toggle("is-refused", Boolean(snapshot.refused)); this.control.classList.toggle("mod-primary", !snapshot.refused);
    if (snapshot.title) this.control.title = snapshot.title; else this.control.removeAttribute("title");
    this.closer.hidden = !snapshot.close;
    if (snapshot.close) { this.closer.setAttribute("aria-label", t(snapshot.close.label)); this.closer.title = t(snapshot.close.label); }
    let extra = null;
    try { extra = snapshot.refused ? null : this.owner?.selectionExtra?.(snapshot) || null; } catch { extra = null; }
    this.extraAction = extra; this.extraLabel.textContent = extra ? t(extra.label) : "";
    this.extra.hidden = !extra;
    if (extra) this.extra.setAttribute("aria-label", t(extra.label));
    this.schedulePlace();
  }
  place() {
    if (!this.snapshot || this.disposed) return;
    const controlVisible = !this.control.hidden, extraVisible = !this.extra.hidden, closeWanted = Boolean(this.snapshot.close);
    const rect = rectOf(this.snapshot.anchor), win = this.doc.defaultView, vp = win?.visualViewport;
    const left = vp?.offsetLeft || 0, top = vp?.offsetTop || 0, width = vp?.width || win?.innerWidth || 1024, height = vp?.height || win?.innerHeight || 768;
    const offscreen = !rect || rect.bottom < top || rect.top > top + height;
    let w = this.lastSize?.w ?? 240, h = this.lastSize?.h ?? 32, extraWidth = this.lastSize?.extraWidth ?? 120;
    if (!offscreen) {
      if (controlVisible) {
        w = this.control.offsetWidth || w;
        h = this.control.offsetHeight || h;
      }
      if (this.extraAction && extraVisible) {
        extraWidth = this.extra.offsetWidth || extraWidth;
      }
      this.lastSize = { w, h, extraWidth };
    }
    w = Math.min(w, Math.max(1, width - 16));
    if (offscreen) {
      this.control.hidden = true; this.extra.hidden = true; this.closer.hidden = true;
      return;
    }
    const wantExtraHidden = !this.extraAction;
    if (this.control.hidden) this.control.hidden = false;
    if (this.extra.hidden !== wantExtraHidden) this.extra.hidden = wantExtraHidden;
    const x = Math.max(left + 8, Math.min(rect.right + 6, left + width - w - 8)), y = Math.max(top + 8, Math.min(rect.top - h - 6, top + height - h - 8));
    Object.assign(this.control.style, { position: "fixed", zIndex: "var(--layer-popover, 30)", maxWidth: `${width - 16}px`, left: `${x}px`, top: `${y}px` });
    if (this.extraAction) {
      const fits = x + w + 6 + extraWidth <= left + width - 8;
      Object.assign(this.extra.style, { position: "fixed", zIndex: "var(--layer-popover, 30)", maxWidth: `${width - 16}px`, left: `${fits ? x + w + 6 : x}px`, top: `${fits ? y : y + h + 4}px` });
    }
    if (closeWanted) {
      if (this.closer.hidden) this.closer.hidden = false;
      const after = this.extraAction && x + w + 6 + extraWidth <= left + width - 8 ? x + w + 6 + extraWidth + 4 : x + w + 4;
      const size = this.closer.offsetWidth || h, fits = after + size <= left + width - 8;
      Object.assign(this.closer.style, { position: "fixed", zIndex: "var(--layer-popover, 30)", left: `${fits ? after : Math.max(left + 8, x - size - 4)}px`, top: `${y}px` });
    } else if (!this.closer.hidden) this.closer.hidden = true;
    if (!controlVisible || (this.extraAction && !extraVisible)) this.schedulePlace();
  }
  activate() {
    const snapshot = this.snapshot;
    if (!snapshot || this.disposed) return;
    void require("../ui/loading").runBusy(this.control, () => snapshot.activate()).catch(() => {});
  }
  hide(source) {
    if (source && this.snapshot?.source !== source) return;
    this.cancelPlace();
    this.snapshot = null; this.extraAction = null; this.control.hidden = true; this.extra.hidden = true; this.closer.hidden = true;
  }
}
module.exports = { SelectionToolbar };
