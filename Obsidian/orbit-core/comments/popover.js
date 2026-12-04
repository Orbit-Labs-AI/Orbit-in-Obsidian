"use strict";

const { Component } = require("obsidian");
const { floating } = require("../ui/overlay");
const { t } = require("../runtime/i18n");
const kit = require("../collab/ui-kit");
const { eventsOf } = require("./edition");
const { rectOf, node, setLabel, mountComposer } = require("./comment-panel");

const POPOVER_WIDTH_PX = 360, POPOVER_SETTLE_MS = 15000, FALLBACK_INSET = 8, FALLBACK_TOP = 48;
const ownerDocOf = a => { try { return (typeof a === "function" ? a.ownerDocument || a()?.ownerDocument : a?.ownerDocument) || null; } catch { return null; } };
const fallbackRect = doc => {
  const right = (doc.defaultView?.innerWidth || POPOVER_WIDTH_PX + 2 * FALLBACK_INSET) - FALLBACK_INSET;
  return { left: right - POPOVER_WIDTH_PX, right, top: FALLBACK_TOP, bottom: FALLBACK_TOP, width: POPOVER_WIDTH_PX, height: 0 };
};

class CommentPopover {
  constructor(plugin) { this.plugin = plugin; this.current = null; }
  get topicId() { return this.current?.topicId || ""; }
  frame(anchor, label, extra = {}, titled = false) {
    this.close();
    const doc = ownerDocOf(anchor) || this.plugin.app.workspace.containerEl?.ownerDocument || globalThis.document;
    const owner = this.plugin.addChild(new Component()), probe = doc.createElement("span");
    probe.className = "orbit-comments-popover-anchor"; probe.setAttribute("aria-hidden", "true");
    let last = null; probe.getBoundingClientRect = () => (last = rectOf(anchor) || last || fallbackRect(doc));
    doc.body.appendChild(probe);
    const cur = this.current = { owner, probe, content: null, returnFocus: doc.activeElement, ...extra };
    cur.overlay = floating(probe, (panel, close) => {
      cur.content = panel;
      const head = node(panel, "div", "orbit-comments-popover-head");
      if (titled) node(head, "p", "orbit-comments-popover-title", label);
      kit.iconButton(head, { icon: "x", label: t("Close"), size: "small", onClick: () => close("close") }).dataset.action = "close";
    }, { kind: "dialog", label: t(label), className: "orbit-comments-popover", width: POPOVER_WIDTH_PX, trapFocus: false, dismiss: { outside: false, anchorGone: false }, app: this.plugin.app, owner: this.plugin, onClose: () => { if (this.current === cur) this.close(); } });
    return cur;
  }
  passage(a, loc = null) { return typeof this.plugin.passageQuote === "function" ? this.plugin.passageQuote(a, loc) : { markdown: this.plugin.passageMarkdown(a), full: "", source: "quote" }; }
  quote(parent, cur, p, path, whole = false, missing = "The commented text was changed or removed.") {
    const box = node(parent, "div", `orbit-comments-popover-quote${whole ? " is-document" : ""}`);
    const { markdown = "", full = "" } = typeof p === "string" ? { markdown: p } : p || {};
    if (whole || !markdown) { box.textContent = t(whole ? "Whole document" : missing); return box; }
    cur.quoteView = require("./quote-fold").quoteRenderer(this.plugin.app, cur.owner, box, { sourcePath: path });
    void cur.quoteView.update(markdown, full); return box;
  }
  compose(capture, anchor) {
    const plugin = this.plugin, path = capture.anchor.path, cur = this.frame(anchor, "New comment", { capture }, true);
    this.quote(cur.content, cur, this.passage(capture.anchor), path, capture.anchor.kind === "document");
    const ui = mountComposer(cur.content, {
      app: plugin.app, owner: cur.owner, capture, plugin, actionsClass: "orbit-comments-popover-actions",
      onCancel: () => this.close(), onLive: () => this.current === cur,
      onPosted: (res, sent) => {
        if (this.current !== cur || this.showPosted(cur, res?.id, anchor)) return;
        require("../ui/loading").clearMark(sent);
        const retry = () => { if (this.current === cur) this.showPosted(cur, res?.id, anchor); };
        for (const ev of eventsOf("posted", plugin.adapter || undefined)) cur.owner.registerEvent(plugin.app.workspace.on(ev, retry));
        const timer = setTimeout(() => { if (this.current === cur) this.close(); }, POPOVER_SETTLE_MS);
        cur.owner.register(() => clearTimeout(timer));
      },
    });
    cur.editor = ui.editor; cur.sender = ui.sender;
    ui.editor.refreshPreview?.(); ui.editor.layout?.(); ui.editor.focus();
    return cur;
  }
  showPosted(cur, id, anchor) { if (!id) { this.close(); return true; } try { this.thread(id, { anchor }); return true; } catch { return false; } }
  thread(topicId, { anchor = null, commentId = "" } = {}) {
    const plugin = this.plugin, api = plugin.requireProvider(), root = api.get("comment", topicId);
    if (!root || root.values.documentId !== topicId) throw new Error("Document thread is unavailable.");
    const loc = api.comments.location(topicId), path = loc.path || root.values.anchor.path, whole = root.values.anchor.kind === "document";
    const cur = this.frame(anchor, "Discussion", { topicId }), { content, owner } = cur;
    const del = !whole && loc.status === "attached" && Boolean(loc.deleted), passage = whole || del ? null : this.passage(root.values.anchor, loc);
    this.quote(content, cur, passage, path, whole, del ? "The commented text was deleted." : undefined);
    if (passage && passage.source !== "note") void Promise.resolve(api.comments.displayQuote?.(topicId)).then(md => { if (this.current === cur && md && cur.quoteView) void cur.quoteView.update(md); }, () => {});
    if (!plugin.app.vault.getAbstractFileByPath?.(path)) node(content, "p", "orbit-comments-note-gone", "The note of this comment no longer exists.").setAttribute("role", "status");
    const followed = require("./passage-changes").followStatus(loc.follow);
    if (followed) node(content, "p", "orbit-comments-follow-line", followed.detail).setAttribute("role", "status");
    if (!whole) {
      const row = cur.rangeRow = node(content, "div", "orbit-comments-popover-range");
      cur.rangeText = node(row, "span", "");
      cur.rangeButton = kit.button(row, { label: t("Change range"), variant: "quiet", size: "small", onClick: () => { void plugin.run(async () => { plugin.startRangeChange(topicId, path); }); } });
      cur.rangeButton.dataset.action = "change-range"; this.refreshRange();
    }
    const slot = node(content, "div", "orbit-comments-popover-thread");
    cur.discussion = plugin.track(require("./discussion").renderDiscussion(slot, { app: plugin.app, owner, topicKind: "document", topicId, sourcePath: path, drafts: plugin.drafts, initiallyOpen: true, collapsed: false, foldStyle: "none" }));
    cur.discussion.open({ focus: false, scroll: false }); content.focus?.({ preventScroll: true });
    if (commentId) plugin.flashComment(slot, commentId, cur.discussion);
    return cur;
  }
  refreshRange() {
    const cur = this.current; if (!cur?.rangeRow) return;
    const wait = this.plugin.reattaching?.id === cur.topicId;
    let able = false; try { able = Boolean(this.plugin.provider()?.comments?.canChangeRange?.(cur.topicId)); } catch {}
    cur.rangeRow.hidden = !able && !wait; cur.rangeText.textContent = wait ? t("Select the new passage in the document, then click “Use as the new range”.") : "";
    cur.rangeText.hidden = !wait; setLabel(cur.rangeButton, t(wait ? "Cancel" : "Change range"));
  }
  close() {
    const cur = this.current; if (!cur) return;
    this.current = null;
    const doc = cur.probe.ownerDocument, inside = !doc.activeElement || doc.activeElement === doc.body || cur.content?.contains?.(doc.activeElement);
    try { cur.discussion?.(); } catch {}
    cur.editor?.destroy?.(); cur.overlay?.close?.("close"); cur.probe.remove(); this.plugin.removeChild(cur.owner);
    if (inside && cur.returnFocus?.isConnected) cur.returnFocus.focus?.({ preventScroll: true });
    if (cur.capture) this.plugin.composeEnded?.(cur.capture);
  }
}

module.exports = { CommentPopover, POPOVER_WIDTH_PX };
