"use strict";
const { Component } = require("obsidian");
const { floating } = require("../ui/overlay");
const { t } = require("../runtime/i18n");
const kit = require("../collab/ui-kit");
const { createSender } = require("./send");
const { eventsOf } = require("./edition");

const POPOVER_WIDTH_PX = 360;
const POPOVER_SETTLE_MS = 15000;
const POPOVER_FALLBACK_INSET_PX = 8;
const POPOVER_FALLBACK_TOP_PX = 48;
const POST_ERRORS = ["Identity or view changed. Recapture the passage; your text is kept.", "Enter a comment first."];
const loading = () => require("../ui/loading");
const liveMarkdown = (...args) => require("../collab/comment-render").liveMarkdown(...args);

function node(parent, tag, className, text) {
  const el = parent.ownerDocument.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = t(text);
  parent.appendChild(el);
  return el;
}
function setLabel(button, text) { const label = button.querySelector(".orbit-ui-btn-label"); if (label) label.textContent = text; else button.textContent = text; }
function ownerDocumentOf(anchor) {
  try { return (typeof anchor === "function" ? anchor.ownerDocument || anchor()?.ownerDocument : anchor?.ownerDocument) || null; } catch { return null; }
}
function rectOf(anchor) {
  try {
    const target = typeof anchor === "function" ? anchor() : anchor;
    if (target?.isConnected === false) return null;
    const rect = typeof target?.getBoundingClientRect === "function" ? target.getBoundingClientRect() : target;
    return rect && [rect.left, rect.right, rect.top, rect.bottom].every(Number.isFinite) && rect.right > rect.left && rect.bottom >= rect.top ? rect : null;
  } catch { return null; }
}
function fallbackRect(doc) {
  const width = doc.defaultView?.innerWidth || POPOVER_WIDTH_PX + 2 * POPOVER_FALLBACK_INSET_PX, right = width - POPOVER_FALLBACK_INSET_PX;
  return { left: right - POPOVER_WIDTH_PX, right, top: POPOVER_FALLBACK_TOP_PX, bottom: POPOVER_FALLBACK_TOP_PX, width: POPOVER_WIDTH_PX, height: 0 };
}

class CommentPopover {
  constructor(plugin) { this.plugin = plugin; this.current = null; }
  get topicId() { return this.current?.topicId || ""; }
  frame(anchor, label, extra = {}, { titled = false } = {}) {
    this.close();
    const doc = ownerDocumentOf(anchor) || this.plugin.app.workspace.containerEl?.ownerDocument || globalThis.document;
    const owner = new Component(); this.plugin.addChild(owner);
    const probe = doc.createElement("span");
    probe.className = "orbit-comments-popover-anchor"; probe.setAttribute("aria-hidden", "true");
    let lastRect = null;
    probe.getBoundingClientRect = () => (lastRect = rectOf(anchor) || lastRect || fallbackRect(doc));
    doc.body.appendChild(probe);
    const current = { owner, probe, content: null, returnFocus: doc.activeElement, ...extra };
    this.current = current;
    current.overlay = floating(probe, (panel, close) => {
      current.content = panel;
      const head = node(panel, "div", "orbit-comments-popover-head");
      if (titled) node(head, "p", "orbit-comments-popover-title", label);
      const dismiss = kit.iconButton(head, { icon: "x", label: t("Close"), size: "small", onClick: () => close("close") });
      dismiss.dataset.action = "close";
    }, { kind: "dialog", label: t(label), className: "orbit-comments-popover", width: POPOVER_WIDTH_PX, trapFocus: false, dismiss: { outside: false, anchorGone: false },
      app: this.plugin.app, owner: this.plugin, onClose: () => { if (this.current === current) this.close(); } });
    return current;
  }
  passage(anchor, location = null) {
    const plugin = this.plugin;
    return typeof plugin.passageQuote === "function" ? plugin.passageQuote(anchor, location) : { markdown: plugin.passageMarkdown(anchor), full: "", source: "quote" };
  }
  quote(parent, current, passage, path, whole = false, missing = "The commented text was changed or removed.") {
    const box = node(parent, "div", `orbit-comments-popover-quote${whole ? " is-document" : ""}`);
    const { markdown = "", full = "" } = typeof passage === "string" ? { markdown: passage } : passage || {};
    if (whole || !markdown) { box.textContent = t(whole ? "Whole document" : missing); return box; }
    current.quoteView = require("./quote-fold").quoteRenderer(this.plugin.app, current.owner, box, { sourcePath: path });
    void current.quoteView.update(markdown, full);
    return box;
  }
  compose(capture, anchor) {
    const plugin = this.plugin, path = capture.anchor.path, kept = (plugin.composeDrafts ||= new Map()), whole = capture.anchor.kind === "document";
    const { createLiveEditor, SUBMIT_SHORTCUT } = require("../ui/live-editor");
    const key = typeof plugin.composeDraftKey === "function" ? plugin.composeDraftKey(capture.anchor) : path;
    const current = this.frame(anchor, "New comment", { capture }, { titled: true });
    const { content, owner } = current;
    this.quote(content, current, this.passage(capture.anchor), path, whole);
    current.editor = createLiveEditor(plugin.app, content, { owner, value: kept.get(key) || "", placeholder: t("Comment… (Markdown and math supported)"), sourcePath: path,
      className: "orbit-discussion-live", inputClass: "orbit-discussion-input", previewClass: "orbit-discussion-preview",
      onChange: text => kept.set(key, text), onSubmit: () => { void post(); }, onEscape: () => this.close() });
    const sent = node(content, "div", "orbit-comments-sent markdown-rendered"); sent.hidden = true;
    const actions = node(content, "div", "orbit-discussion-submit orbit-comments-popover-actions");
    node(actions, "span", "orbit-discussion-hint").textContent = SUBMIT_SHORTCUT;
    const cancel = kit.button(actions, { label: t("Cancel"), variant: "quiet", size: "small", onClick: () => this.close() });
    cancel.dataset.action = "cancel";
    const send = kit.button(actions, { label: t("Send"), variant: "primary", size: "small", onClick: () => { void post(); } });
    send.setAttribute("aria-label", t("Send ({shortcut})", { shortcut: SUBMIT_SHORTCUT })); send.dataset.action = "send";
    const error = node(content, "p", "orbit-discussion-error"); error.setAttribute("role", "alert"); error.hidden = true;
    let preview = null;
    const showSent = text => {
      error.hidden = true; current.editor.el.hidden = true; actions.hidden = true; sent.hidden = false;
      if (current.sentText !== text) { current.sentText = text; sent.replaceChildren(); preview ||= liveMarkdown(plugin.app, owner, sent, path); void preview.update(text); }
      loading().markPending(sent);
    };
    const showEditor = message => {
      loading().clearMark(sent);
      sent.hidden = true; current.editor.el.hidden = false; actions.hidden = false;
      error.textContent = t(POST_ERRORS.includes(message) ? message : "Not saved. Your draft is kept; review identity, source and thread revisions before retrying.");
      error.hidden = false; current.editor.focus();
    };
    const posted = result => {
      kept.delete(key);
      if (this.current !== current) return;
      if (this.showPosted(current, result?.id, anchor)) return;
      loading().clearMark(sent);
      const retry = () => { if (this.current === current) this.showPosted(current, result?.id, anchor); };
      for (const event of eventsOf("posted", plugin.adapter || undefined)) owner.registerEvent(plugin.app.workspace.on(event, retry));
      const timer = setTimeout(() => { if (this.current === current) this.close(); }, POPOVER_SETTLE_MS);
      owner.register(() => clearTimeout(timer));
    };
    const sender = createSender({ text: () => current.editor.getValue(), write: text => plugin.postCapture(capture, text), written: () => kept.delete(key), sentNode: () => sent,
      live: () => this.current === current, shown: showSent, posted, failed: showEditor });
    current.sender = sender;
    const post = () => sender.send();
    current.editor.refreshPreview?.(); current.editor.layout?.(); current.editor.focus();
    return current;
  }
  showPosted(current, id, anchor) {
    if (!id) { this.close(); return true; }
    try { this.thread(id, { anchor }); return true; } catch { return false; }
  }
  thread(topicId, { anchor = null, commentId = "" } = {}) {
    const plugin = this.plugin, api = plugin.requireProvider(), root = api.get("comment", topicId);
    if (!root || root.values.documentId !== topicId) throw new Error("Document thread is unavailable.");
    const location = api.comments.location(topicId), path = location.path || root.values.anchor.path, whole = root.values.anchor.kind === "document";
    const current = this.frame(anchor, "Discussion", { topicId });
    const { content, owner } = current;
    const deleted = !whole && location.status === "attached" && Boolean(location.deleted), passage = whole || deleted ? null : this.passage(root.values.anchor, location);
    this.quote(content, current, passage, path, whole, deleted ? "The commented text was deleted." : undefined);
    if (passage && passage.source !== "note") void Promise.resolve(api.comments.displayQuote?.(topicId)).then(markdown => { if (this.current === current && markdown && current.quoteView) void current.quoteView.update(markdown); }, () => {});
    if (!plugin.app.vault.getAbstractFileByPath?.(path)) node(content, "p", "orbit-comments-note-gone", "The note of this comment no longer exists.").setAttribute("role", "status");
    const followed = require("./passage-changes").followStatus(location.follow);
    if (followed) node(content, "p", "orbit-comments-follow-line", followed.detail).setAttribute("role", "status");
    if (!whole) {
      const row = current.rangeRow = node(content, "div", "orbit-comments-popover-range");
      current.rangeText = node(row, "span", "");
      current.rangeButton = kit.button(row, { label: t("Change range"), variant: "quiet", size: "small", onClick: () => { void plugin.run(async () => { plugin.startRangeChange(topicId, path); }); } });
      current.rangeButton.dataset.action = "change-range";
      this.refreshRange();
    }
    const slot = node(content, "div", "orbit-comments-popover-thread");
    current.discussion = plugin.track(require("./discussion").renderDiscussion(slot, { app: plugin.app, owner, topicKind: "document", topicId, sourcePath: path, drafts: plugin.drafts,
      initiallyOpen: true, collapsed: false, foldStyle: "none" }));
    current.discussion.open({ focus: false, scroll: false });
    current.content.focus?.({ preventScroll: true });
    if (commentId) plugin.flashComment(slot, commentId, current.discussion);
    return current;
  }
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
    const doc = current.probe.ownerDocument, focusInside = !doc.activeElement || doc.activeElement === doc.body || current.content?.contains?.(doc.activeElement);
    try { current.discussion?.(); } catch { current.discussion = null; }
    current.editor?.destroy?.();
    current.overlay?.close?.("close");
    current.probe.remove();
    this.plugin.removeChild(current.owner);
    if (focusInside && current.returnFocus?.isConnected) current.returnFocus.focus?.({ preventScroll: true });
    if (current.capture) this.plugin.composeEnded?.(current.capture);
  }
}
module.exports = { CommentPopover, POPOVER_WIDTH_PX };
