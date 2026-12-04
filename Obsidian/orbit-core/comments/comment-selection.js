"use strict";

const { safe, rectOf } = require("./comment-panel");
const { t } = require("../runtime/i18n");
const nextFrame = (win, run) => require("../runtime/frame").nextFrame(win, run);
const setGlyph = (el, name) => safe(() => require("obsidian").setIcon?.(el, name));

class SelectionToolbar {
  constructor(doc, owner, { lifetime = owner } = {}) {
    Object.assign(this, { doc, owner, placeFrame: null, extraIcon: "text-cursor-input" });
    const makeBtn = (cls, icon, text) => {
      const b = doc.createElement("button"), g = doc.createElement("span"), l = doc.createElement("span");
      b.type = "button";
      b.className = cls;
      b.hidden = true;
      g.className = "orbit-comment-selection-icon";
      setGlyph(g, icon);
      l.className = "orbit-ui-btn-label";
      if (text) l.textContent = text;
      b.appendChild(g);
      b.appendChild(l);
      doc.body.appendChild(b);
      for (const ev of ["pointerdown", "mousedown"]) b.addEventListener(ev, e => e.preventDefault());
      return [b, g, l];
    };
    const [ctrl, , lbl] = makeBtn("orbit-ui-btn mod-primary orbit-comment-selection", "message-square-plus", t("Comment on selection"));
    ctrl.setAttribute("aria-label", t("Comment on selection (Mod+Shift+M)"));
    const [ext, extG, extL] = makeBtn("orbit-ui-btn orbit-comment-selection is-extra", "text-cursor-input", "");
    Object.assign(this, { control: ctrl, label: lbl, extra: ext, extraGlyph: extG, extraLabel: extL });
    ext.addEventListener("click", () => { const a = this.extraAction; if (a && this.snapshot && !this.disposed) { a.activate(); if (!a.alone) this.activate(); } });
    ctrl.addEventListener("click", () => this.activate());
    ctrl.addEventListener("keydown", e => { if (e.key === "Escape") this.hide(); });
    const win = doc.defaultView;
    this.cancelPlace = () => { if (this.placeFrame !== null) { this.placeFrame(); this.placeFrame = null; } };
    this.schedulePlace = () => {
      if (this.snapshot && !this.disposed && this.placeFrame === null) this.placeFrame = nextFrame(win, () => { this.placeFrame = null; this.place(); });
    };
    const reposition = () => this.schedulePlace(), menu = () => { if (!this.snapshot?.extra?.alone) this.hide(); };
    doc.addEventListener?.("scroll", reposition, true);
    win?.addEventListener("resize", reposition);
    doc.addEventListener?.("contextmenu", menu, true);
    this.release = () => {
      this.cancelPlace();
      ctrl.remove();
      ext.remove();
      this.snapshot = null;
      doc.removeEventListener?.("scroll", reposition, true);
      win?.removeEventListener("resize", reposition);
      doc.removeEventListener?.("contextmenu", menu, true);
    };
    lifetime.register(() => this.dispose());
  }

  dispose() { if (!this.disposed) { this.disposed = true; this.release(); } }

  show(snap) {
    if (this.disposed) return;
    this.snapshot = snap;
    this.control.hidden = false;
    this.label.textContent = t(snap.refused ? "Use source mode for exact selection" : this.owner?.selectionLabel?.(snap) || "Comment on selection");
    this.control.classList.toggle("is-refused", Boolean(snap.refused));
    this.control.classList.toggle("mod-primary", !snap.refused);
    snap.title ? (this.control.title = snap.title) : this.control.removeAttribute("title");
    const extra = this.extraAction = safe(() => (snap.refused ? null : snap.extra || this.owner?.selectionExtra?.(snap) || null));
    this.extraLabel.textContent = extra && !extra.alone ? t(extra.label) : "";
    const g = extra?.icon || "text-cursor-input";
    if (g !== this.extraIcon) { this.extraGlyph.replaceChildren(); setGlyph(this.extraGlyph, g); this.extraIcon = g; }
    this.extra.classList.toggle("is-close", Boolean(extra?.alone));
    this.extra.hidden = !extra;
    if (extra) { this.extra.setAttribute("aria-label", t(extra.label)); this.extra.title = t(extra.label); }
    else this.extra.removeAttribute("title");
    this.schedulePlace();
  }

  place() {
    if (!this.snapshot || this.disposed) return;
    const cVis = !this.control.hidden, eVis = !this.extra.hidden, rect = rectOf(this.snapshot.anchor), win = this.doc.defaultView, vp = win?.visualViewport;
    const left = vp?.offsetLeft || 0, top = vp?.offsetTop || 0, width = vp?.width || win?.innerWidth || 1024, height = vp?.height || win?.innerHeight || 768;
    let w = this.lastSize?.w ?? 240, h = this.lastSize?.h ?? 32, ew = this.lastSize?.ew ?? 120;
    if (!rect || rect.bottom < top || rect.top > top + height) { this.control.hidden = this.extra.hidden = true; return; }
    if (cVis) { w = this.control.offsetWidth || w; h = this.control.offsetHeight || h; }
    if (this.extraAction && eVis) ew = this.extra.offsetWidth || ew;
    this.lastSize = { w, h, ew };
    w = Math.min(w, Math.max(1, width - 16));
    if (!cVis) this.control.hidden = false;
    if (Boolean(this.extraAction) !== eVis) this.extra.hidden = !this.extraAction;
    const x = Math.max(left + 8, Math.min(rect.right + 6, left + width - w - 8));
    const y = Math.max(top + 8, Math.min(rect.top - h - 6, top + height - h - 8));
    const base = { position: "fixed", zIndex: "var(--layer-popover, 30)", maxWidth: `${width - 16}px` };
    Object.assign(this.control.style, base, { left: `${x}px`, top: `${y}px` });
    if (this.extraAction) {
      const fits = x + w + 6 + ew <= left + width - 8;
      Object.assign(this.extra.style, base, { left: `${fits ? x + w + 6 : x}px`, top: `${fits ? y : y + h + 4}px` });
    }
    if (!cVis || (this.extraAction && !eVis)) this.schedulePlace();
  }

  activate() { if (this.snapshot && !this.disposed) void require("../ui/loading").runBusy(this.control, () => this.snapshot.activate()).catch(() => {}); }
  hide(src) { if (!src || this.snapshot?.source === src) { this.cancelPlace(); this.snapshot = this.extraAction = null; this.control.hidden = this.extra.hidden = true; } }
}

module.exports = { SelectionToolbar };
