"use strict";
const { rectOf } = require("./comment-panel");
const { t } = require("../orbit-core/runtime/i18n");
// Does not focus itself. Captured immutable offsets outlive toolbar focus; a
// subsequent action still verifies the original file/editor/source revision.
// Loaded lazily: offline tests require this module without the Obsidian host.
function icon(el, name) { try { require("obsidian").setIcon?.(el, name); } catch { /* No host icons: the label stays. */ } }
class SelectionToolbar {
  constructor(doc, owner) {
    // The owner may name the action differently for a while (Orbit Comments: "Use as the new range" while a thread waits
    // for its new passage) and may offer a second action (Orbit Comments: "Change range" while a thread is open).
    this.doc = doc; this.owner = owner; this.control = doc.createElement("button");
    // The UI kit's primary button beside the selection (the markup of ui-kit.js button(), written here because offline
    // tests load this module without the host): icon and a short label; the shortcut is in its tooltip.
    this.control.type = "button"; this.control.className = "orbit-ui-btn mod-primary orbit-comment-selection"; this.control.hidden = true;
    const glyph = doc.createElement("span"); glyph.className = "orbit-comment-selection-icon"; this.control.appendChild(glyph); icon(glyph, "message-square-plus");
    this.label = doc.createElement("span"); this.label.className = "orbit-ui-btn-label"; this.label.textContent = t("Comment on selection"); this.control.appendChild(this.label);
    this.control.setAttribute("aria-label", t("Comment on selection (Mod+Shift+M)")); doc.body.appendChild(this.control);
    // The second action: a secondary kit button right of the first, hidden unless the owner offers one.
    this.extra = doc.createElement("button"); this.extra.type = "button"; this.extra.className = "orbit-ui-btn orbit-comment-selection is-extra"; this.extra.hidden = true;
    const extraGlyph = doc.createElement("span"); extraGlyph.className = "orbit-comment-selection-icon"; this.extra.appendChild(extraGlyph); icon(extraGlyph, "text-cursor-input");
    this.extraLabel = doc.createElement("span"); this.extraLabel.className = "orbit-ui-btn-label"; this.extra.appendChild(this.extraLabel); doc.body.appendChild(this.extra);
    for (const type of ["pointerdown", "mousedown"]) this.extra.addEventListener(type, event => event.preventDefault());
    this.extra.addEventListener("click", () => { const action = this.extraAction; if (!action || !this.snapshot || this.disposed) return; action.activate(); this.activate(); });
    this.control.addEventListener("pointerdown", event => event.preventDefault());
    this.control.addEventListener("mousedown", event => event.preventDefault());
    this.control.addEventListener("click", () => this.activate());
    this.control.addEventListener("keydown", event => { if (event.key === "Escape") { this.hide(); } });
    // Scrolling moves the pill at most once per frame, and only while it shows.
    const win = doc.defaultView;
    this.placeFrame = null;
    const cancelPlace = () => {
      if (this.placeFrame !== null) { win?.cancelAnimationFrame?.(this.placeFrame); this.placeFrame = null; }
    };
    this.schedulePlace = () => {
      if (!this.snapshot || this.disposed) return;
      if (typeof win?.requestAnimationFrame !== "function") { this.place(); return; }
      if (this.placeFrame !== null) return;
      this.placeFrame = win.requestAnimationFrame(() => { this.placeFrame = null; this.place(); });
    };
    const reposition = () => this.schedulePlace();
    // A context menu opened over the selection takes over: the pill steps aside instead of covering the menu's items.
    const menu = () => { cancelPlace(); this.snapshot = null; this.control.hidden = true; this.extra.hidden = true; };
    doc.addEventListener?.("scroll", reposition, true); win?.addEventListener("resize", reposition); doc.addEventListener?.("contextmenu", menu, true);
    this.release = () => {
      cancelPlace();
      this.control.remove(); this.extra.remove(); doc.removeEventListener?.("scroll", reposition, true); win?.removeEventListener("resize", reposition); doc.removeEventListener?.("contextmenu", menu, true); this.snapshot = null;
    };
    owner.register(() => this.dispose());
  }
  // Removes the pill and its listeners: on unload, or when its window (a popout) closes.
  dispose() { if (this.disposed) return; this.disposed = true; this.release(); }
  show(snapshot) {
    if (this.disposed) return;
    this.snapshot = snapshot; this.control.hidden = false;
    this.label.textContent = t(snapshot.refused ? "Use source mode for exact selection" : this.owner?.selectionLabel?.(snapshot) || "Comment on selection");
    // A refused selection (Reading view cannot map it exactly) says why on a secondary button.
    this.control.classList.toggle("is-refused", Boolean(snapshot.refused)); this.control.classList.toggle("mod-primary", !snapshot.refused);
    let extra = null;
    try { extra = snapshot.refused ? null : this.owner?.selectionExtra?.(snapshot) || null; } catch { extra = null; }
    this.extraAction = extra; this.extraLabel.textContent = extra ? t(extra.label) : "";
    this.extra.hidden = !extra;
    if (extra) this.extra.setAttribute("aria-label", t(extra.label));
    this.schedulePlace();
  }
  place() {
    if (!this.snapshot || this.disposed) return;
    const controlVisible = !this.control.hidden, extraVisible = !this.extra.hidden;
    const rect = rectOf(this.snapshot.anchor), win = this.doc.defaultView, vp = win?.visualViewport;
    const left = vp?.offsetLeft || 0, top = vp?.offsetTop || 0, width = vp?.width || win?.innerWidth || 1024, height = vp?.height || win?.innerHeight || 768;
    const offscreen = !rect || rect.bottom < top || rect.top > top + height;
    // Read all currently visible geometry before making any visibility or style writes (avoids forced reflows).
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
      this.control.hidden = true; this.extra.hidden = true;
      return;
    }
    const wantExtraHidden = !this.extraAction;
    if (this.control.hidden) this.control.hidden = false;
    if (this.extra.hidden !== wantExtraHidden) this.extra.hidden = wantExtraHidden;
    const x = Math.max(left + 8, Math.min(rect.right + 6, left + width - w - 8)), y = Math.max(top + 8, Math.min(rect.top - h - 6, top + height - h - 8));
    // Above the note, below Obsidian's menus, modals and notices (their layers start at --layer-modal).
    Object.assign(this.control.style, { position: "fixed", zIndex: "var(--layer-popover, 30)", maxWidth: `${width - 16}px`, left: `${x}px`, top: `${y}px` });
    if (this.extraAction) {
      // Beside the main pill when it fits, else just below it.
      const fits = x + w + 6 + extraWidth <= left + width - 8;
      Object.assign(this.extra.style, { position: "fixed", zIndex: "var(--layer-popover, 30)", maxWidth: `${width - 16}px`, left: `${fits ? x + w + 6 : x}px`, top: `${fits ? y : y + h + 4}px` });
    }
    if ((!controlVisible || (this.extraAction && !extraVisible)) && typeof win?.requestAnimationFrame === "function") {
      this.schedulePlace();
    }
  }
  activate() { if (this.snapshot && !this.disposed) this.snapshot.activate(); }
  hide(source) {
    if (source && this.snapshot?.source !== source) return;
    if (this.placeFrame !== null) { this.doc.defaultView?.cancelAnimationFrame?.(this.placeFrame); this.placeFrame = null; }
    this.snapshot = null; this.extraAction = null; this.control.hidden = true; this.extra.hidden = true;
  }
}
module.exports = { SelectionToolbar };
