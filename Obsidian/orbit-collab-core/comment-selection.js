"use strict";
const { rectOf } = require("./comment-panel");
const { t } = require("./i18n");
// Does not focus itself. Captured immutable offsets outlive toolbar focus; a
// subsequent action still verifies the original file/editor/source revision.
// Loaded lazily: offline tests require this module without the Obsidian host.
function icon(el, name) { try { require("obsidian").setIcon?.(el, name); } catch { /* No host icons: the label stays. */ } }
class SelectionToolbar {
  constructor(doc, owner) {
    // The owner may name the action differently for a while (Orbit Comments: "Use as the new range" while a thread waits
    // for its new passage) and may offer a second action (Orbit Comments: "Change range" while a thread is open).
    this.doc = doc; this.owner = owner; this.control = doc.createElement("button");
    this.control.type = "button"; this.control.className = "orbit-comment-selection"; this.control.hidden = true;
    // A small accent pill beside the selection: icon and a short label; the shortcut is in its tooltip.
    const glyph = doc.createElement("span"); glyph.className = "orbit-comment-selection-icon"; this.control.appendChild(glyph); icon(glyph, "message-square-plus");
    this.label = doc.createElement("span"); this.label.textContent = t("Comment on selection"); this.control.appendChild(this.label);
    this.control.setAttribute("aria-label", t("Comment on selection (Mod+Shift+M)")); doc.body.appendChild(this.control);
    // The second action: a separate small pill right of the first, hidden unless the owner offers one.
    this.extra = doc.createElement("button"); this.extra.type = "button"; this.extra.className = "orbit-comment-selection is-extra"; this.extra.hidden = true;
    const extraGlyph = doc.createElement("span"); extraGlyph.className = "orbit-comment-selection-icon"; this.extra.appendChild(extraGlyph); icon(extraGlyph, "text-cursor-input");
    this.extraLabel = doc.createElement("span"); this.extra.appendChild(this.extraLabel); doc.body.appendChild(this.extra);
    for (const type of ["pointerdown", "mousedown"]) this.extra.addEventListener(type, event => event.preventDefault());
    this.extra.addEventListener("click", () => { const action = this.extraAction; if (!action || !this.snapshot || this.disposed) return; action.activate(); this.activate(); });
    this.control.addEventListener("pointerdown", event => event.preventDefault());
    this.control.addEventListener("mousedown", event => event.preventDefault());
    this.control.addEventListener("click", () => this.activate());
    this.control.addEventListener("keydown", event => { if (event.key === "Escape") { this.hide(); } });
    const reposition = () => this.place();
    // A context menu opened over the selection takes over: the pill steps aside instead of covering the menu's items.
    const menu = () => { this.snapshot = null; this.control.hidden = true; this.extra.hidden = true; };
    doc.addEventListener?.("scroll", reposition, true); doc.defaultView?.addEventListener("resize", reposition); doc.addEventListener?.("contextmenu", menu, true);
    owner.register(() => { this.disposed = true; this.control.remove(); this.extra.remove(); doc.removeEventListener?.("scroll", reposition, true); doc.defaultView?.removeEventListener("resize", reposition); doc.removeEventListener?.("contextmenu", menu, true); this.snapshot = null; });
  }
  show(snapshot) {
    if (this.disposed) return;
    this.snapshot = snapshot; this.control.hidden = false;
    this.label.textContent = t(snapshot.refused ? "Use source mode for exact selection" : this.owner?.selectionLabel?.(snapshot) || "Comment on selection");
    this.control.classList.toggle("is-refused", Boolean(snapshot.refused));
    let extra = null;
    try { extra = snapshot.refused ? null : this.owner?.selectionExtra?.(snapshot) || null; } catch { extra = null; }
    this.extraAction = extra; this.extraLabel.textContent = extra ? t(extra.label) : "";
    if (extra) this.extra.setAttribute("aria-label", t(extra.label));
    this.place();
  }
  place() {
    if (!this.snapshot) return;
    const rect = rectOf(this.snapshot.anchor), win = this.doc.defaultView, vp = win?.visualViewport;
    if (!rect) { this.control.hidden = true; this.extra.hidden = true; return; }
    const left = vp?.offsetLeft || 0, top = vp?.offsetTop || 0, width = vp?.width || win?.innerWidth || 1024, height = vp?.height || win?.innerHeight || 768;
    if (rect.bottom < top || rect.top > top + height) { this.control.hidden = true; this.extra.hidden = true; return; }
    this.control.hidden = false; this.extra.hidden = !this.extraAction;
    const w = Math.min(this.control.offsetWidth || 240, Math.max(1, width - 16)), h = this.control.offsetHeight || 32;
    // Above the note, below Obsidian's menus, modals and notices (their layers start at --layer-modal).
    const x = Math.max(left + 8, Math.min(rect.right + 6, left + width - w - 8)), y = Math.max(top + 8, Math.min(rect.top - h - 6, top + height - h - 8));
    Object.assign(this.control.style, { position: "fixed", zIndex: "var(--layer-popover, 30)", maxWidth: `${width - 16}px`, left: `${x}px`, top: `${y}px` });
    if (this.extraAction) {
      // Beside the main pill when it fits, else just below it.
      const extraWidth = this.extra.offsetWidth || 120, fits = x + w + 6 + extraWidth <= left + width - 8;
      Object.assign(this.extra.style, { position: "fixed", zIndex: "var(--layer-popover, 30)", maxWidth: `${width - 16}px`, left: `${fits ? x + w + 6 : x}px`, top: `${fits ? y : y + h + 4}px` });
    }
  }
  activate() { if (this.snapshot && !this.disposed) this.snapshot.activate(); }
  hide(source) { if (source && this.snapshot?.source !== source) return; this.snapshot = null; this.extraAction = null; this.control.hidden = true; this.extra.hidden = true; }
}
module.exports = { SelectionToolbar };
