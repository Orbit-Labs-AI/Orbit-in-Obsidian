"use strict";

const { rectOf } = require("./comment-panel");
const { t } = require("../runtime/i18n");
const nextFrame = (win, run) => require("../runtime/frame").nextFrame(win, run);
const setGlyph = (el, name) => { try { require("obsidian").setIcon?.(el, name); } catch {} };

class SelectionToolbar {
  constructor(doc, owner, { lifetime = owner } = {}) {
    this.doc = doc; this.owner = owner; this.placeFrame = null;
    this.control = doc.createElement("button"); this.control.type = "button"; this.control.className = "orbit-ui-btn mod-primary orbit-comment-selection"; this.control.hidden = true;
    const glyph = doc.createElement("span"); glyph.className = "orbit-comment-selection-icon"; this.control.appendChild(glyph); setGlyph(glyph, "message-square-plus");
    this.label = doc.createElement("span"); this.label.className = "orbit-ui-btn-label"; this.label.textContent = t("Comment on selection"); this.control.appendChild(this.label);
    this.control.setAttribute("aria-label", t("Comment on selection (Mod+Shift+M)")); doc.body.appendChild(this.control);
    this.extra = doc.createElement("button"); this.extra.type = "button"; this.extra.className = "orbit-ui-btn orbit-comment-selection is-extra"; this.extra.hidden = true;
    this.extraGlyph = doc.createElement("span"); this.extraGlyph.className = "orbit-comment-selection-icon"; this.extra.appendChild(this.extraGlyph); setGlyph(this.extraGlyph, "text-cursor-input"); this.extraIcon = "text-cursor-input";
    this.extraLabel = doc.createElement("span"); this.extraLabel.className = "orbit-ui-btn-label"; this.extra.appendChild(this.extraLabel); doc.body.appendChild(this.extra);
    for (const el of [this.control, this.extra]) for (const ev of ["pointerdown", "mousedown"]) el.addEventListener(ev, e => e.preventDefault());
    this.extra.addEventListener("click", () => { const a = this.extraAction; if (!a || !this.snapshot || this.disposed) return; a.activate(); if (!a.alone) this.activate(); });
    this.control.addEventListener("click", () => this.activate());
    this.control.addEventListener("keydown", e => { if (e.key === "Escape") this.hide(); });
    const win = doc.defaultView;
    this.cancelPlace = () => { if (this.placeFrame !== null) { this.placeFrame(); this.placeFrame = null; } };
    this.schedulePlace = () => { if (this.snapshot && !this.disposed && this.placeFrame === null) this.placeFrame = nextFrame(win, () => { this.placeFrame = null; this.place(); }); };
    const reposition = () => this.schedulePlace();
    const menu = () => { if (this.snapshot?.extra?.alone) return; this.cancelPlace(); this.snapshot = null; this.control.hidden = true; this.extra.hidden = true; };
    doc.addEventListener?.("scroll", reposition, true); win?.addEventListener("resize", reposition); doc.addEventListener?.("contextmenu", menu, true);
    this.release = () => {
      this.cancelPlace(); this.control.remove(); this.extra.remove(); this.snapshot = null;
      doc.removeEventListener?.("scroll", reposition, true); win?.removeEventListener("resize", reposition); doc.removeEventListener?.("contextmenu", menu, true);
    };
    lifetime.register(() => this.dispose());
  }
  dispose() { if (!this.disposed) { this.disposed = true; this.release(); } }
  show(snap) {
    if (this.disposed) return;
    this.snapshot = snap; this.control.hidden = false;
    this.label.textContent = t(snap.refused ? "Use source mode for exact selection" : this.owner?.selectionLabel?.(snap) || "Comment on selection");
    this.control.classList.toggle("is-refused", Boolean(snap.refused)); this.control.classList.toggle("mod-primary", !snap.refused);
    if (snap.title) this.control.title = snap.title; else this.control.removeAttribute("title");
    let extra = null; try { extra = snap.refused ? null : snap.extra || this.owner?.selectionExtra?.(snap) || null; } catch {}
    this.extraAction = extra; this.extraLabel.textContent = extra && !extra.alone ? t(extra.label) : "";
    const g = extra?.icon || "text-cursor-input";
    if (g !== this.extraIcon) { this.extraGlyph.replaceChildren(); setGlyph(this.extraGlyph, g); this.extraIcon = g; }
    this.extra.classList.toggle("is-close", Boolean(extra?.alone)); this.extra.hidden = !extra;
    if (extra) { this.extra.setAttribute("aria-label", t(extra.label)); this.extra.title = t(extra.label); } else this.extra.removeAttribute("title");
    this.schedulePlace();
  }
  place() {
    if (!this.snapshot || this.disposed) return;
    const cVis = !this.control.hidden, eVis = !this.extra.hidden, rect = rectOf(this.snapshot.anchor), win = this.doc.defaultView, vp = win?.visualViewport;
    const left = vp?.offsetLeft || 0, top = vp?.offsetTop || 0, width = vp?.width || win?.innerWidth || 1024, height = vp?.height || win?.innerHeight || 768;
    const off = !rect || rect.bottom < top || rect.top > top + height;
    let w = this.lastSize?.w ?? 240, h = this.lastSize?.h ?? 32, ew = this.lastSize?.ew ?? 120;
    if (!off) {
      if (cVis) { w = this.control.offsetWidth || w; h = this.control.offsetHeight || h; }
      if (this.extraAction && eVis) ew = this.extra.offsetWidth || ew;
      this.lastSize = { w, h, ew };
    }
    if (off) { this.control.hidden = true; this.extra.hidden = true; return; }
    w = Math.min(w, Math.max(1, width - 16));
    if (this.control.hidden) this.control.hidden = false;
    if (this.extra.hidden !== !this.extraAction) this.extra.hidden = !this.extraAction;
    const x = Math.max(left + 8, Math.min(rect.right + 6, left + width - w - 8)), y = Math.max(top + 8, Math.min(rect.top - h - 6, top + height - h - 8));
    Object.assign(this.control.style, { position: "fixed", zIndex: "var(--layer-popover, 30)", maxWidth: `${width - 16}px`, left: `${x}px`, top: `${y}px` });
    if (this.extraAction) {
      const fits = x + w + 6 + ew <= left + width - 8;
      Object.assign(this.extra.style, { position: "fixed", zIndex: "var(--layer-popover, 30)", maxWidth: `${width - 16}px`, left: `${fits ? x + w + 6 : x}px`, top: `${fits ? y : y + h + 4}px` });
    }
    if (!cVis || (this.extraAction && !eVis)) this.schedulePlace();
  }
  activate() { if (this.snapshot && !this.disposed) void require("../ui/loading").runBusy(this.control, () => this.snapshot.activate()).catch(() => {}); }
  hide(src) { if (src && this.snapshot?.source !== src) return; this.cancelPlace(); this.snapshot = null; this.extraAction = null; this.control.hidden = true; this.extra.hidden = true; }
}

module.exports = { SelectionToolbar };
