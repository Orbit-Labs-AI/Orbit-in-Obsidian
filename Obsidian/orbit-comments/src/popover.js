"use strict";
// A floating card beside the passage, for when the margin is off or the pane too narrow for it (R5: there is no
// comments sidebar). It holds either a new comment's composer or one thread. One at a time; Escape or Close dismisses
// it and a draft's text stays for the next comment on that note.
const { Component } = require("obsidian");
const { anchoredPanel } = require("../../orbit-collab-core/comment-panel");
const { createLiveEditor, SUBMIT_SHORTCUT } = require("../../orbit-collab-core/live-editor");
const { renderDiscussion, node } = require("../../orbit-collab-core/discussion");
const { liveMarkdown } = require("../../orbit-collab-core/comment-render");
const { t } = require("../../orbit-core/runtime/i18n");
const kit = require("../../orbit-collab-core/ui-kit");
// A kit button's visible label (ui-kit.js keeps it in .orbit-ui-btn-label).
function setLabel(button, text) { const label = button.querySelector(".orbit-ui-btn-label"); if (label) label.textContent = text; else button.textContent = text; }

const POST_ERRORS = ["Identity or view changed. Recapture the passage; your text is kept.", "Enter a comment first."];
function documentOf(anchor) {
  try { return (typeof anchor === "function" ? anchor.ownerDocument || anchor()?.ownerDocument : anchor?.ownerDocument) || null; } catch { return null; }
}

class CommentPopover {
  constructor(plugin) { this.plugin = plugin; this.current = null; }
  get topicId() { return this.current?.topicId || ""; }
  // A new panel in the anchor's window; the previous one closes first.
  frame(anchor, label, extra = {}) {
    this.close();
    const doc = documentOf(anchor) || this.plugin.app.workspace.containerEl?.ownerDocument || globalThis.document;
    const owner = new Component(); this.plugin.addChild(owner);
    const content = doc.createElement("section"); content.className = "orbit-comments-popover"; doc.body.appendChild(content);
    const current = { owner, content, ...extra };
    current.panel = anchoredPanel(content, { owner, anchor, label, onClose: () => { if (this.current === current) this.close(); } });
    this.current = current;
    return current;
  }
  // The passage as it renders in the note (display Markdown from excerpt.quoteMarkdown).
  quote(parent, current, markdown, path, whole = false) {
    const box = node(parent, "div", `orbit-comments-popover-quote${whole ? " is-document" : ""}`);
    if (whole || !markdown) { box.textContent = t(whole ? "Whole document" : "The commented text was changed or removed."); return box; }
    void liveMarkdown(this.plugin.app, current.owner, box, path).update(markdown);
    return box;
  }
  // The composer for a captured passage. Send posts the thread, then the card shows it.
  compose(capture, anchor) {
    const plugin = this.plugin, path = capture.anchor.path, kept = (plugin.composeDrafts ||= new Map()), whole = capture.anchor.kind === "document";
    const key = typeof plugin.composeDraftKey === "function" ? plugin.composeDraftKey(capture.anchor) : path;
    const current = this.frame(anchor, "New comment", { capture });
    const { content, owner } = current;
    node(content, "p", "orbit-comments-popover-title", "New comment");
    this.quote(content, current, plugin.passageMarkdown(capture.anchor), path, whole);
    current.editor = createLiveEditor(plugin.app, content, { owner, value: kept.get(key) || "", placeholder: t("Comment… (Markdown and math supported)"), sourcePath: path,
      className: "orbit-discussion-live", inputClass: "orbit-discussion-input", previewClass: "orbit-discussion-preview",
      onChange: text => kept.set(key, text), onSubmit: () => { void post(); }, onEscape: () => this.close() });
    const actions = node(content, "div", "orbit-discussion-submit orbit-comments-popover-actions");
    node(actions, "span", "orbit-discussion-hint").textContent = SUBMIT_SHORTCUT;
    kit.button(actions, { label: t("Cancel"), variant: "quiet", size: "small", onClick: () => this.close() });
    const send = kit.button(actions, { label: t("Send"), variant: "primary", size: "small" });
    send.setAttribute("aria-label", t("Send ({shortcut})", { shortcut: SUBMIT_SHORTCUT }));
    const error = node(content, "p", "orbit-discussion-error"); error.setAttribute("role", "alert"); error.hidden = true;
    let busy = false;
    const post = async () => {
      if (busy || this.current !== current) return;
      busy = true; send.disabled = true; send.classList.add("is-loading"); send.setAttribute("aria-busy", "true"); error.hidden = true;
      try {
        const result = await plugin.postCapture(capture, current.editor.getValue());
        if (this.current !== current) return;
        kept.delete(key);
        this.thread(result.id, { anchor });
      } catch (failure) {
        if (this.current !== current) return;
        const message = failure instanceof Error ? failure.message : "";
        error.textContent = t(POST_ERRORS.includes(message) ? message : "Not saved. Your draft is kept; review identity, source and thread revisions before retrying.");
        error.hidden = false;
      } finally { busy = false; send.disabled = false; send.classList.remove("is-loading"); send.removeAttribute("aria-busy"); }
    };
    send.addEventListener("click", () => { void post(); });
    current.panel.show(false); current.editor.refreshPreview?.(); current.editor.layout?.(); current.editor.focus();
    return current;
  }
  // One document thread, expanded with its replies and composer.
  thread(topicId, { anchor = null, commentId = "" } = {}) {
    const plugin = this.plugin, api = plugin.requireProvider(), root = api.get("comment", topicId);
    if (!root || root.values.documentId !== topicId) throw new Error("Document thread is unavailable.");
    const location = api.comments.location(topicId), path = location.path || root.values.anchor.path, whole = root.values.anchor.kind === "document";
    const current = this.frame(anchor, "Discussion", { topicId });
    const { content, owner } = current;
    const quote = this.quote(content, current, "", path, whole);
    if (!whole) {
      if (location.status === "attached" && location.deleted) quote.textContent = t("The commented text was deleted.");
      else void api.comments.displayQuote?.(topicId).then(markdown => { if (this.current === current && markdown) { quote.replaceChildren(); void liveMarkdown(plugin.app, owner, quote, path).update(markdown); } });
    }
    // The re-select tool for members who may edit the note; while the thread waits for its new passage, a hint and Cancel.
    if (!whole) {
      const row = current.rangeRow = node(content, "div", "orbit-comments-popover-range");
      current.rangeText = node(row, "span", "");
      current.rangeButton = kit.button(row, { label: t("Change range"), variant: "quiet", size: "small", onClick: () => { void plugin.run(async () => { plugin.startRangeChange(topicId, path); }); } });
      this.refreshRange();
    }
    const slot = node(content, "div", "orbit-comments-popover-thread");
    current.discussion = plugin.track(renderDiscussion(slot, { app: plugin.app, owner, topicKind: "document", topicId, sourcePath: path, drafts: plugin.drafts,
      initiallyOpen: true, collapsed: false, foldStyle: "none" }));
    current.discussion.open({ focus: false, scroll: false });
    current.panel.show(true);
    if (commentId) plugin.flashComment(slot, commentId, current.discussion);
    return current;
  }
  // The thread's Change range row follows the plugin's re-select state and the member's rights.
  refreshRange() {
    const current = this.current; if (!current?.rangeRow) return;
    const waiting = this.plugin.reattaching?.id === current.topicId;
    let able = false;
    try { able = Boolean(this.plugin.provider()?.comments?.canChangeRange?.(current.topicId)); } catch { able = false; }
    current.rangeRow.hidden = !able && !waiting;
    current.rangeText.textContent = waiting ? t("Select the new passage in the document, then click “Use as the new range”.") : "";
    current.rangeText.hidden = !waiting;
    setLabel(current.rangeButton, t(waiting ? "Cancel" : "Change range"));
  }
  close() {
    const current = this.current; if (!current) return;
    this.current = null;
    try { current.discussion?.(); } catch { /* Its owner already removed it. */ }
    current.editor?.destroy?.();
    this.plugin.removeChild(current.owner); current.content.remove();
  }
}
module.exports = { CommentPopover };
