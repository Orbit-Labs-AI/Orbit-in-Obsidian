"use strict";
const { rectOf } = require("./comment-panel");
const { t } = require("./i18n");
// Does not focus itself. Captured immutable offsets outlive toolbar focus; a
// subsequent action still verifies the original file/editor/source revision.
class SelectionToolbar {
  constructor(doc, owner) {
    this.doc = doc; this.control = doc.createElement("button");
    this.control.type = "button"; this.control.className = "orbit-comment-selection"; this.control.hidden = true;
    this.control.textContent = t("Comment on selection"); this.control.title = t("Comment on selection (Mod+Shift+M)");
    this.control.setAttribute("aria-label", this.control.title); doc.body.appendChild(this.control);
    this.control.addEventListener("pointerdown", event => event.preventDefault());
    this.control.addEventListener("mousedown", event => event.preventDefault());
    this.control.addEventListener("click", () => this.activate());
    this.control.addEventListener("keydown", event => { if (event.key === "Escape") { this.hide(); } });
    const reposition = () => this.place();
    doc.addEventListener?.("scroll", reposition, true); doc.defaultView?.addEventListener("resize", reposition);
    owner.register(() => { this.disposed = true; this.control.remove(); doc.removeEventListener?.("scroll", reposition, true); doc.defaultView?.removeEventListener("resize", reposition); this.snapshot = null; });
  }
  show(snapshot) {
    if (this.disposed) return;
    this.snapshot = snapshot; this.control.hidden = false;
    this.control.textContent = t(snapshot.refused ? "Use source mode for exact selection" : "Comment on selection");
    this.place();
  }
  place() {
    if (!this.snapshot) return;
    const rect = rectOf(this.snapshot.anchor), win = this.doc.defaultView, vp = win?.visualViewport;
    if (!rect) { this.control.hidden = true; return; }
    const left = vp?.offsetLeft || 0, top = vp?.offsetTop || 0, width = vp?.width || win?.innerWidth || 1024, height = vp?.height || win?.innerHeight || 768;
    if (rect.bottom < top || rect.top > top + height) { this.control.hidden = true; return; }
    this.control.hidden = false;
    const w = Math.min(this.control.offsetWidth || 240, Math.max(1, width - 16)), h = this.control.offsetHeight || 32;
    Object.assign(this.control.style, { position: "fixed", zIndex: "1001", maxWidth: `${width - 16}px`, left: `${Math.max(left + 8, Math.min(rect.right + 6, left + width - w - 8))}px`, top: `${Math.max(top + 8, Math.min(rect.top - h - 6, top + height - h - 8))}px` });
  }
  activate() { if (this.snapshot && !this.disposed) this.snapshot.activate(); }
  hide(source) { if (source && this.snapshot?.source !== source) return; this.snapshot = null; this.control.hidden = true; }
}
module.exports = { SelectionToolbar };
