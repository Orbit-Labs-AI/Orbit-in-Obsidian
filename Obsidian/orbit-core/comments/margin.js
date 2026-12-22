"use strict";
const commentCopy = () => require("../ui/comment-copy");

const { Component, setIcon } = require("obsidian");
const { wordingOf, edition } = require("./edition");
const { personColor } = require("../collab/person-style");
const { t, language } = require("../runtime/i18n");
const kit = require("../collab/ui-kit");
const { composingKey } = require("../ui/composition");
const { lineAt } = require("../collab/comment-anchor");
const { nextFrame } = require("../runtime/frame");
const {
  safe, listen, node, writeText, writeAttr, relabel, setLabel, iconAction, kitBtn,
  mountComposer, quoteRenderer, buttonsShown, nearButtons, edgeUnfolds, commentsButtonAction,
} = require("./comment-panel");

const discussion = () => require("./discussion");
const liveMarkdown = (...a) => require("../collab/comment-render").liveMarkdown(...a);
const busy = () => require("../ui/loading");
const agentTags = () => require("../collab/agent-tags");

const GAP = 8, GUTTER = 16, COMPACT_BELOW = 640, MARKER = 24, ESTIMATE = 96, DRAFT = "orbit-comments-draft";
const IN_USE = ".orbit-discussion-editor:not([hidden]), .orbit-discussion-edit, .orbit-discussion-confirm, .orbit-discussion-undo, .is-armed";
const PASSAGE_STATES = Object.freeze({
  deleted: "The commented text was deleted.",
  ambiguous: "This passage appears more than once in the document.",
  detached: "The commented text was changed or removed.",
});
const passageState = tp => (
  tp.record?.values.anchor?.kind !== "range" ? ""
    : tp.source?.status === "attached" ? (tp.source.deleted ? "deleted" : "")
      : (tp.source?.status === "ambiguous" || tp.source?.status === "detached" ? tp.source.status : "")
);
const cCls = name => (name ? name.split(" ").map(p => (p.startsWith("orbit-") || p.startsWith("is-") || p.startsWith("markdown-") ? p : `orbit-comments-${p}`)).join(" ") : "");
const cNode = (p, tag, name, opts) => node(p, tag, cCls(name), opts);
const iconBtn = (parent, icon, label, cb, cls = "", act = "") => iconAction(parent, icon, label, cb, cls, act, true);

function dropCard(rail, id, el, owner) {
  rail.unobserve(el);
  rail.cachedHeights?.delete(id);
  rail.dirtyHeights?.delete(id);
  rail.owner.removeChild(owner);
  el.remove();
}

function layoutNotes(items, { activeId = "", gap = GAP, top = 0 } = {}) {
  const notes = items.map(x => ({ ...x, anchor: x.document ? top : Math.max(top, Number.isFinite(x.anchor) ? x.anchor : top), height: Math.max(0, Number(x.height) || 0) }))
    .sort((a, b) => a.anchor - b.anchor || Number(Boolean(b.document)) - Number(Boolean(a.document)) || String(a.created || "").localeCompare(String(b.created || "")) || String(a.id).localeCompare(String(b.id)));
  const flow = (list, bot) => { for (const n of list) { n.top = Math.max(n.anchor, bot + gap); bot = n.top + n.height; } };
  const idx = notes.findIndex(n => n.id === activeId);
  if (idx < 0) { flow(notes, top - gap); return notes; }
  const before = notes.slice(0, idx), active = notes[idx];
  flow(before, top - gap);
  active.top = active.anchor;
  for (let i = before.length - 1, lim = active.top - gap; i >= 0 && before[i].top + before[i].height > lim; i--) {
    before[i].top = lim - before[i].height;
    lim = before[i].top - gap;
  }
  const shift = Math.max(0, top - Math.min(active.top, ...before.map(n => n.top)));
  for (const n of [...before, active]) n.top += shift;
  flow(notes.slice(idx + 1), active.top + active.height);
  return notes;
}

const pickThread = cands => (cands || []).filter(x => x?.id && Number.isFinite(x.from) && Number.isFinite(x.to))
  .sort((a, b) => (a.to - a.from) - (b.to - b.from) || a.from - b.from || String(a.created || "").localeCompare(String(b.created || "")) || String(a.id).localeCompare(String(b.id)))[0]?.id || "";

class NoteCard {
  constructor(rail, id) {
    Object.assign(this, { rail, id, expanded: false, document: false, created: "", passageState: { lost: "", reattaching: false, able: false } });
    this.owner = rail.owner.addChild(new Component());
    const el = this.el = cNode(rail.list, "article", "note", { tabIndex: 0, attrs: { "aria-expanded": "false" } });
    el.dataset.topicId = id;
    this.marker = cNode(el, "span", "note-marker", { attrs: { "aria-hidden": "true" } });
    const head = cNode(el, "div", "note-head");
    this.author = cNode(head, "span", "note-author");
    this.time = cNode(head, "time", "note-time");
    const showCopy = () => {
      if (!this.copy && !this.expanded && this.text && !this.deleted && !this.state)
        this.copy = commentCopy().copyCommentButton(head, () => this.text);
    };
    el.addEventListener("pointerenter", showCopy);
    el.addEventListener("focusin", showCopy);
    this.body = cNode(el, "div", "note-body markdown-rendered");
    this.status = cNode(el, "p", "note-status");
    this.passage = cNode(el, "div", "note-passage", { hidden: true });
    this.foot = cNode(el, "div", "note-foot");
    this.bar = cNode(el, "div", "note-bar");
    this.thread = cNode(el, "div", "note-thread");
    this.undoLine = cNode(el, "div", "note-undo", { role: "status" });
    this.preview = liveMarkdown(rail.app, this.owner, this.body, () => rail.path);
    el.addEventListener("click", e => {
      if (commentCopy().hasSelectedText(this.el)) return;
      if (this.ghost && !this.expanded) rail.unfold();
      else if (rail.mode === "compact") rail.popover(id);
      else if (!this.expanded && !e.target?.closest?.("a, button, input, textarea, select")) rail.activate(id);
    });
    el.addEventListener("keydown", e => {
      if (composingKey(e)) return;
      if (e.key === "Escape" && this.expanded) { e.preventDefault(); rail.collapse(id, { focus: true }); return; }
      if (e.target === el && !this.expanded && !this.ghost && (e.key === "Enter" || e.key === " ")) {
        e.preventDefault();
        rail.mode === "compact" ? rail.popover(id) : rail.activate(id, { focus: true });
      }
    });
    el.addEventListener("focus", () => rail.noteFocused(el));
    el.addEventListener("mouseenter", () => rail.hover(id, true));
    el.addEventListener("mouseleave", () => rail.hover(id, false));
    rail.elToId?.set(el, id);
    rail.invalidateHeight?.(id);
    rail.observe(el);
  }

  cls(k, on) { this.el.classList.toggle(k, Boolean(on)); }
  changeRange(e) { e?.stopPropagation?.(); void this.rail.plugin.run(async () => { this.rail.plugin.startRangeChange(this.id, this.rail.path); }); }

  ensureBar() {
    if (this.fold) return;
    this.barLabel = cNode(this.bar, "span", "note-bar-label");
    this.range = kitBtn(this.bar, { label: t("Change range"), variant: "quiet", size: "small", onClick: e => this.changeRange(e) }, "orbit-comments-note-range", "change-range");
    this.range.hidden = true;
    this.fold = iconBtn(this.bar, "chevron-up", "Collapse thread", () => this.rail.collapse(this.id, { focus: true }), "orbit-comments-note-fold", "collapse");
    this.syncBar();
  }

  ensureUndo() {
    if (this.undoButton) return;
    this.undoText = node(this.undoLine, "span", "", "Deleted");
    node(this.undoLine, "span", "orbit-discussion-separator", { raw: "·" });
    this.undoButton = kitBtn(this.undoLine, { label: t("Undo"), variant: "link", onClick: e => { e.stopPropagation?.(); this.rail.undo(this); } }, "orbit-discussion-undo", "undo");
    this.undoError = node(this.undoLine, "span", "orbit-discussion-error", { role: "alert" });
  }

  syncBar() {
    if (!this.fold) return;
    const { lost, reattaching, able } = this.passageState;
    writeText(this.barLabel, this.barText || "");
    relabel(this.fold, "Collapse thread");
    this.range.hidden = !able || Boolean(lost) || reattaching;
    setLabel(this.range, t("Change range"));
  }

  syncPassage() {
    const { lost, reattaching, able } = this.passageState;
    this.passage.hidden = !lost && !reattaching;
    if (!this.passage.hidden && !this.passageText) {
      this.passageText = node(this.passage, "span", "");
      this.reattach = kitBtn(this.passage, { label: t("Change range"), size: "small", onClick: e => this.changeRange(e) }, "orbit-comments-note-reattach", "change-range");
    }
    if (this.passageText) {
      writeText(this.passageText, reattaching ? t("Select the new passage in the document, then click “Use as the new range”.") : lost ? t(PASSAGE_STATES[lost]) : "");
      this.reattach.hidden = !able && !reattaching;
      setLabel(this.reattach, t(reattaching ? "Cancel" : "Change range"));
    }
    this.syncBar();
  }

  update(topic, api, members, undo = null) {
    const { conflicted, createdAt, labelOf, relativeTime } = discussion(), root = topic.record;
    const live = (topic.comments || []).filter(r => !r.values.deleted && !conflicted(r)).sort((a, b) => createdAt(a).localeCompare(createdAt(b)));
    const head = root || live[0], deleted = Boolean(head?.values.deleted), vals = deleted ? {} : head?.values || {};
    const login = vals.owner || "", replies = live.filter(r => r.id !== head?.id).length, lang = language();
    const rx = deleted ? { like: 0, dislike: 0 } : safe(() => api.comments.reactions(head?.id || topic.id), null) || { like: 0, dislike: 0 };
    const attr = deleted ? null : safe(() => api.comments.attribution?.(head) || null);
    const label = deleted ? t("This comment was deleted") : labelOf(members, login), at = deleted ? "" : createdAt(head), state = conflicted(head) ? "conflict" : "";
    this.document = root?.values.anchor?.kind === "document";
    this.created = createdAt(root) || at;
    this.cls("is-resolved", topic.resolved);
    this.cls("is-document", this.document);
    this.topic = topic;
    this.pending = undo;
    this.ghost = Boolean(undo?.gone);
    this.cls("is-ghost", this.ghost);
    if (this.ghost || this.failure) this.ensureUndo();
    if (this.language !== lang) {
      this.language = lang;
      this.passageSignature = this.timeKey = "";
      if (this.undoButton) { writeText(this.undoText, t("Deleted")); setLabel(this.undoButton, t("Undo")); }
    }
    if (this.undoError) { writeText(this.undoError, this.failure || ""); this.undoError.hidden = !this.failure; }
    const credit = attr ? `${attr.agent.harness}/${attr.agent.model}|${attr.authors.join(",")}` : "";
    if (this.login !== login || this.label !== label || this.credit !== credit) {
      Object.assign(this, { login, label, credit });
      this.author.replaceChildren();
      if (deleted) {
        cNode(this.author, "span", "note-ghost", { attrs: { "aria-hidden": "true" } });
        cNode(this.author, "span", "note-name is-deleted", { raw: label });
        this.el.style.removeProperty?.("--orbit-person-hue");
      } else {
        try { api.renderPerson?.(this.author, login, { members }); } catch { this.author.replaceChildren(); }
        if (attr) agentTags().renderAgentTags(this.author, { agent: attr.agent, authors: attr.authors, members, className: "orbit-comments-note-agent" });
        else cNode(this.author, "span", "note-name", { raw: label });
        this.el.style.setProperty("--orbit-person-hue", String(personColor(login, members)));
      }
    }
    let sized = false;
    if (this.text !== vals.text || this.state !== state || this.deleted !== deleted) {
      sized = true;
      Object.assign(this, { text: vals.text, state, deleted });
      this.status.hidden = !state;
      this.body.hidden = Boolean(state) || deleted;
      if (this.copy) this.copy.hidden = this.body.hidden || !vals.text;
      this.status.textContent = state ? t("Comment has conflicting versions.") : "";
      if (!state && !deleted) void this.preview.update(vals.text || "");
    }
    const foot = JSON.stringify([replies, rx.like, rx.dislike, Boolean(topic.resolved), this.document, live.length, label, lang]);
    if (foot !== this.footSignature) {
      sized = true;
      this.footSignature = foot;
      this.foot.replaceChildren();
      if (this.document) node(this.foot, "span", "orbit-ui-chip", "Whole document").dataset.tone = "accent";
      if (replies) {
        const c = cNode(this.foot, "span", "note-replies");
        setIcon(c, "message-square");
        node(c, "span", "", { raw: t(replies === 1 ? "1 reply" : "{count} replies", { count: replies }) });
      }
      for (const [v, icon] of [["like", "thumbs-up"], ["dislike", "thumbs-down"]]) if (rx[v]) {
        const tot = cNode(this.foot, "span", "note-reaction");
        setIcon(tot, icon);
        node(tot, "span", "", { raw: String(rx[v]) });
        tot.title = `${t(v === "like" ? "Like" : "Dislike")} · ${rx[v]}`;
      }
      if (topic.resolved) node(this.foot, "span", "orbit-ui-chip", "Resolved").dataset.tone = "green";
      this.marker.textContent = String(Math.max(1, live.length));
      this.el.setAttribute("aria-label", `${label} · ${t("Comments ({count})", { count: live.length })}`);
      this.barText = this.document ? t("Whole document") : t("{count} comments", { count: live.length });
      this.syncBar();
    }
    const lost = passageState(topic), reattaching = this.rail.plugin.reattaching?.id === this.id;
    const able = !this.document && safe(() => Boolean(api?.comments?.canChangeRange?.(this.id)), false);
    const pSig = `${lost}|${reattaching}|${able}|${Boolean(this.ghost)}`;
    if (pSig !== this.passageSignature) {
      this.passageSignature = pSig;
      sized = true;
      this.cls("is-lost", lost);
      this.cls("is-reselecting", reattaching);
      this.passageState = { lost, reattaching, able };
      this.syncPassage();
    }
    if (sized) this.rail.invalidateHeight?.(this.id);
    const tKey = `${at}|${lang}`;
    if (tKey !== this.timeKey) {
      this.timeKey = tKey;
      this.time.dateTime = at;
      this.time.title = at && Number.isFinite(Date.parse(at)) ? new Date(at).toLocaleString(lang) : "";
    }
    writeText(this.time, at ? relativeTime(at) : "");
  }

  expand(open, { focus = false } = {}) {
    if (open === this.expanded || (open && !this.rail.alive)) return;
    this.expanded = open;
    this.cls("is-expanded", open);
    this.el.setAttribute("aria-expanded", String(open));
    this.rail.invalidateHeight?.(this.id);
    if (!open) { const c = this.discussion; this.discussion = null; c?.(); return; }
    this.ensureBar();
    this.discussion = discussion().renderDiscussion(this.thread, {
      app: this.rail.app, owner: this.owner, topicKind: "document", topicId: this.id, sourcePath: this.rail.path,
      drafts: this.rail.plugin.drafts, initiallyOpen: true, collapsed: false, foldStyle: "none",
      onToggle: next => { if (!next) this.rail.defer(() => this.rail.collapse(this.id, { focus: true })); },
    });
    this.discussion.open({ focus: false, scroll: false });
    if (focus) this.fold.focus?.({ preventScroll: true });
  }

  destroy() {
    this.expand(false);
    this.rail.lines.delete(this.id);
    dropCard(this.rail, this.id, this.el, this.owner);
  }
}

class DraftCard {
  constructor(rail, capture) {
    Object.assign(this, { rail, capture, id: DRAFT, document: capture.anchor.kind === "document", created: "", wantsFocus: true, settling: null });
    this.owner = rail.owner.addChild(new Component());
    const el = this.el = cNode(rail.list, "article", "note is-draft is-expanded", { label: "New comment" });
    el.style.setProperty("--orbit-person-hue", String(personColor(capture.actor)));
    const quote = cNode(el, "div", `note-quote${this.document ? " is-document" : ""}`);
    if (this.document) node(quote, "span", "", "Whole document");
    else {
      const r = cNode(quote, "div", "quote-render");
      const p = rail.plugin.passageQuote?.(capture.anchor) || { markdown: rail.plugin.passageMarkdown(capture.anchor), full: "" };
      void quoteRenderer(rail.app, this.owner, r, { sourcePath: capture.anchor.path, onToggle: () => rail.invalidateHeight?.(DRAFT) })
        .update(p.markdown, p.full).then(() => rail.invalidateHeight?.(DRAFT));
    }
    Object.assign(this, mountComposer(el, {
      app: rail.app, owner: this.owner, capture, plugin: rail.plugin, actionsClass: "orbit-comments-note-actions",
      onCancel: () => rail.cancelDraft(), onLive: () => rail.alive && rail.draft === this,
      onPosted: res => rail.posted(this, res), onLayout: () => rail.invalidateHeight?.(DRAFT),
    }));
    el.addEventListener("keydown", e => { if (e.key === "Escape" && !composingKey(e)) { e.preventDefault(); rail.cancelDraft(); } });
    rail.elToId?.set(el, DRAFT);
    rail.invalidateHeight?.(DRAFT);
    rail.observe(el);
  }
  get busy() { return this.sender.busy || Boolean(this.settling); }
  post() { return this.settling || !this.rail.alive || this.rail.draft !== this ? Promise.resolve() : this.sender.send(); }
  settle(id) { this.settling = { id, timer: this.rail.later(15000, () => this.rail.finishDraft(this)) }; }
  destroy() {
    if (this.settling?.timer != null) this.rail.win?.clearTimeout?.(this.settling.timer);
    dropCard(this.rail, DRAFT, this.el, this.owner);
    this.rail.plugin?.composeEnded?.(this.capture);
  }
}

class MarginRail {
  constructor(plugin, adapter) {
    Object.assign(this, {
      plugin, app: plugin.app, adapter, alive: true,
      cards: new Map(), lines: new Map(), topics: [], items: [],
      cachedHeights: new Map(), dirtyHeights: new Set(), elToId: new WeakMap(), appliedStyles: { cardTops: new WeakMap() },
      activeId: "", pendingActive: "", mode: "", modeKey: "", path: "", labels: "", cursorTopic: "",
      draft: null, frame: null, syncFrame: null, pointerFrame: null, geometry: null, pendingGlide: null, glide: null, afterGlide: null,
      unfolded: false, reopenAfterHandOff: false, changesUnseen: false, openCount: 0, scrolledAt: 0, scrollTop: 0, changeCount: 0, coldCount: 0,
      timers: { hot: null, fold: null, bar: null, scroll: null, cursor: null }, listeners: [],
      pointer: { x: -1, y: -1, buttons: 0, inside: false, moved: false }, handedOff: Boolean(plugin.sidebarVisible),
    });
    const scroller = adapter.scroller;
    this.doc = scroller.ownerDocument;
    this.win = this.doc.defaultView;
    this.owner = new Component();
    if (typeof plugin.addChild === "function") plugin.addChild(this.owner); else this.owner.load();
    const el = this.el = cNode(scroller, "div", `margin is-${adapter.kind}${this.handedOff ? " is-handed-off" : ""}`, { role: "complementary", label: "Comments" });
    for (const ev of ["mousedown", "pointerdown", "keydown"]) el.addEventListener(ev, e => e.stopPropagation());
    el.addEventListener("keydown", e => { if (e.key === "Escape" && !e.defaultPrevented && this.fold({ focusText: true })) e.preventDefault(); });
    const cap = this.cap = cNode(el, "div", "margin-top"), header = this.header = cNode(cap, "header", "margin-header");
    this.title = cNode(header, "span", "margin-title");
    this.titleText = node(this.title, "span", "");
    this.count = node(this.title, "span", "orbit-ui-count");
    this.filter = kit.segmented(header, {
      label: t("Filter"), value: plugin.settings?.showResolved ? "all" : "unresolved",
      options: [{ id: "unresolved", label: t("Unresolved") }, { id: "all", label: t("All") }],
      onChange: id => { const v = id === "all"; if (Boolean(plugin.settings?.showResolved) !== v) void plugin.updateSettings({ showResolved: v }); },
    });
    this.filter.el.classList.add("orbit-comments-margin-filter");
    this.filter.el.dataset.group = "resolved";
    const tools = cNode(header, "div", "margin-tools");
    this.add = iconBtn(tools, "message-square-plus", "Comment on the selection or the whole document", () => { void plugin.run(() => adapter.captureNew()); });
    this.board = iconBtn(tools, "kanban-square", "Show all comments on the Board", () => { void plugin.run(() => plugin.openBoard(this.notePath)); });
    this.changesTool = iconBtn(tools, "history", "Edit history of this note", () => this.openChanges(), "orbit-comments-changes-tool", "history");
    cNode(this.changesTool, "span", "changes-dot", { attrs: { "aria-hidden": "true" } });
    if (plugin?.historyShown === false) this.changesTool.hidden = true;
    this.sidebarTool = iconBtn(tools, "panel-right", "Show comments in the sidebar", () => { void plugin.run(() => plugin.showSidebar({ path: this.notePath, focus: true })); }, "orbit-comments-sidebar-tool", "sidebar");
    this.structureTool = iconBtn(tools, "box-select", "Comment on a structure", () => { void plugin.run(() => plugin.startStructureMode(adapter.source?.())); }, "orbit-comments-structure-tool", "structure");
    this.attention = kitBtn(header, { label: t("{count} need attention", { count: 0 }), icon: "triangle-alert", variant: "quiet", size: "small", onClick: () => this.showLost() }, "orbit-comments-margin-attention");
    this.attention.hidden = true;
    this.chip = cNode(cap, "button", "orbit-ui-chip margin-chip", { type: "button", hidden: true, act: "comments", attrs: { "aria-expanded": "false", "aria-label": t("Show comments ({count})", { count: 0 }) } });
    setIcon(cNode(this.chip, "span", "margin-chip-icon"), "message-square");
    this.chipCount = node(this.chip, "span", "");
    this.chip.addEventListener("click", e => {
      if (commentsButtonAction({ mode: this.mode, commentable: this.commentable, handedOff: this.handedOff }) === "sidebar") {
        void plugin.run(() => plugin.showSidebar?.({ path: this.notePath, focus: this.handedOff || e.detail === 0 }));
      } else if (this.unfold() && e.detail === 0) this.focusInside();
    });
    this.changes = cNode(cap, "button", "margin-changes", { type: "button", hidden: true, act: "history" });
    setIcon(cNode(this.changes, "span", "margin-changes-icon"), "history");
    cNode(this.changes, "span", "changes-dot", { attrs: { "aria-hidden": "true" } });
    this.changes.addEventListener("click", e => { e.preventDefault(); e.stopPropagation(); this.openChanges(); });
    this.list = cNode(el, "div", "margin-notes");
    this.older = cNode(el, "div", "margin-older", { hidden: true });
    this.olderButton = kitBtn(this.older, { label: t("Show {count} older resolved threads", { count: 0 }), icon: "history", variant: "quiet", size: "small", onClick: () => this.showOlder() });
    this.olderLabel = this.olderButton.querySelector(".orbit-ui-btn-label");
    this.olderError = node(this.older, "p", "orbit-discussion-error", { role: "alert", hidden: true });
    this.observer = this.win?.ResizeObserver ? new this.win.ResizeObserver(entries => {
      for (const e of Array.isArray(entries) ? entries : []) {
        const id = this.elToId.get(e.target);
        if (!id) continue;
        const h = e.borderBoxSize?.[0]?.blockSize ?? e.contentRect?.height;
        if (Number.isFinite(h) && h > 0) { this.cachedHeights.set(id, h); this.dirtyHeights.delete(id); }
        else this.dirtyHeights.add(id);
      }
      this.schedule();
    }) : null;
    this.listen(this.doc, "visibilitychange", () => { if (this.historyReady && !this.doc.hidden) this.schedule(); });
    this.listen(header, "focusin", () => { if (this.historyReady) this.schedule(); });
    this.listen(scroller, "pointermove", e => this.pointerMoved(e), { passive: true });
    this.listen(scroller, "pointerleave", () => { this.pointer.inside = false; this.track(); }, { passive: true });
    this.listen(scroller, "pointerdown", () => this.clear("hot"), { capture: true, passive: true });
    this.listen(scroller, "scroll", () => this.scrolled(), { passive: true });
    adapter.init?.(this);
    plugin.rails?.add(this);
  }

  cls(k, on) { this.el.classList.toggle(k, Boolean(on)); }
  get shown() { return this.alive && (this.mode === "wide" || this.mode === "reserve"); }
  get onScreen() {
    const { scroller } = this.adapter;
    return this.el.isConnected && !this.doc.hidden && this.doc.visibilityState !== "hidden"
      && scroller.clientWidth > 0 && scroller.clientHeight > 0 && scroller.isShown?.() !== false;
  }
  get foldable() { return this.plugin.settings?.marginAutoFold !== false; }
  get isFolded() { return this.foldable && !this.unfolded; }
  get markersShown() { return buttonsShown({ mode: this.mode, folded: this.isFolded, handedOff: this.handedOff }); }
  get hasContent() { return Boolean(this.draft) || this.topics.length > 0 || this.openCount > 0 || this.coldCount > 0; }
  get followsText() { return this.items.length > 0 || this.changeCount > 0; }
  get thawing() { return Boolean(this.path && this.plugin.thawingThreads?.(this.path)); }
  get notePath() { return this.path || this.adapter?.path?.() || ""; }
  contains(el) { return Boolean(el) && this.adapter.scroller.contains(el); }
  observe(el) { safe(() => this.observer?.observe(el)); }
  unobserve(el) { safe(() => this.observer?.unobserve(el)); }
  invalidateHeight(id) { if (id) this.dirtyHeights.add(id); }
  listen(tgt, ev, cb, opts) { listen(this.listeners, tgt, ev, cb, opts); }
  defer(cb) { this.win?.setTimeout(() => { if (this.alive) cb(); }, 0); }
  later(ms, cb) { return this.win?.setTimeout ? this.win.setTimeout(() => { if (this.alive) cb(); }, ms) : null; }
  clear(n) { if (this.timers[n] != null) this.win?.clearTimeout?.(this.timers[n]); this.timers[n] = null; }
  collapseCards() { for (const c of this.cards.values()) { c.expand(false); c.el.classList.remove("is-active"); } this.activeId = ""; }
  schedule() { if (this.alive) this.adapter.request(this); }
  requestSync() { if (this.alive && this.syncFrame === null) this.syncFrame = nextFrame(this.win, () => { this.syncFrame = null; this.sync(); }); }

  sync() {
    if (!this.alive) return;
    const plugin = this.plugin, path = this.path = this.adapter.path(), showResolved = Boolean(plugin.settings?.showResolved);
    const commentable = typeof this.adapter.commentable === "function" ? this.adapter.commentable() : true;
    const api = commentable ? plugin.provider() : null;
    this.commentable = commentable;
    if (this.draft && !this.draftBelongs(path)) this.cancelDraft(false);
    let topics = safe(() => (api && path ? api.comments.query({ path }).filter(tp => tp.kind === "document") : []), []);
    const pending = tp => safe(() => api?.comments?.pendingUndo?.((tp.comments || []).map(r => r.id)) || null);
    const undo = new Map(), listed = new Set(topics.map(tp => tp.id));
    topics = topics.filter(tp => {
      if ((tp.comments || []).some(r => !r.values.deleted)) return true;
      const f = pending(tp);
      if (f) undo.set(tp.id, { ...f, gone: true });
      return Boolean(f);
    });
    for (const [id, card] of this.cards) {
      const f = !listed.has(id) && card.topic ? pending(card.topic) : null;
      if (f) { undo.set(id, { ...f, gone: true }); topics.push(card.topic); }
    }
    const open = topics.filter(tp => !tp.resolved && !undo.get(tp.id)?.gone);
    this.openCount = open.length;
    this.syncHeader({
      open: open.length, attention: open.filter(tp => passageState(tp)).length,
      boardReady: typeof plugin.hasBoard === "function" ? plugin.hasBoard() : true, ready: Boolean(api), showResolved,
    });
    this.syncChanges(path);
    this.coldCount = showResolved ? plugin.coldThreads?.(path) || 0 : 0;
    this.syncOlder();
    this.topics = topics.filter(tp => (showResolved || !tp.resolved) && ["attached", "pending", "detached", "ambiguous"].includes(tp.source?.status));
    const members = this.topics.length ? discussion().memberList(api) : [], keep = new Set();
    for (const tp of this.topics) {
      keep.add(tp.id);
      const card = this.cards.get(tp.id) || (c => (this.cards.set(tp.id, c), c))(new NoteCard(this, tp.id));
      card.update(tp, api, members, undo.get(tp.id) || null);
      if (tp.source?.status === "attached" && Number.isInteger(tp.source.line)) this.lines.set(tp.id, tp.source.line);
    }
    for (const [id, card] of this.cards) if (!keep.has(id)) { card.destroy(); this.cards.delete(id); if (this.activeId === id) this.activeId = ""; }
    if (this.topics.some(tp => tp.record?.values.anchor?.kind === "range")) this.adapter.revive?.(this);
    if (this.draft?.settling && this.cards.has(this.draft.settling.id)) this.finishDraft(this.draft);
    this.applyState();
    if (this.pendingActive && this.cards.has(this.pendingActive)) {
      const id = this.pendingActive;
      this.pendingActive = "";
      if (this.activate(id)) { plugin.railChanged?.(); return; }
    }
    this.place();
    plugin.railChanged?.();
  }

  syncHeader({ open, attention, boardReady, ready, showResolved }) {
    const lang = language(), labels = `${lang}|${open}|${attention}|${boardReady}|${ready}|${this.commentable !== false}`;
    if (labels !== this.labels) {
      this.labels = labels;
      writeText(this.titleText, t("Comments"));
      writeText(this.count, String(open));
      this.count.hidden = !open;
      this.attention.hidden = !attention;
      setLabel(this.attention, t("{count} need attention", { count: attention }));
      for (const item of this.filter.el.querySelectorAll("button[data-id]")) {
        const l = item.querySelector(".orbit-ui-segmented-label");
        if (l) writeText(l, t(item.dataset.id === "all" ? "All" : "Unresolved"));
      }
      writeAttr(this.filter.el, "aria-label", t("Filter"));
      this.add.disabled = !ready;
      relabel(this.add, this.commentable === false ? "Comments are not available for this note: it is outside the shared workspace." : "Comment on the selection or the whole document");
      this.board.disabled = !boardReady;
      writeAttr(this.board, "aria-disabled", String(!boardReady));
      relabel(this.board, boardReady ? "Show all comments on the Board" : "Enable Orbit Board to see all comments.");
      this.board.hidden = edition()?.board === false;
      writeAttr(this.el, "aria-label", t("Comments"));
      writeText(this.chipCount, open ? String(open) : "");
      this.chip.dataset.tone = attention ? "orange" : open ? "accent" : "gray";
      writeAttr(this.chip, "aria-label", t("Show comments ({count})", { count: open }));
    }
    const f = showResolved ? "all" : "unresolved";
    if (this.filterValue !== f) { this.filterValue = f; this.filter.set(f); }
  }

  syncOlder() {
    if (!this.coldCount && !this.thawing) this.olderError.hidden = true;
    if (this.olderLabel) writeText(this.olderLabel, t("Show {count} older resolved threads", { count: this.coldCount }));
    const work = this.thawing ? this.plugin.thawingThreads(this.path) : null;
    if (!work || this.olderWork === work) return;
    this.olderWork = work;
    const path = this.path;
    void busy().runBusy(this.olderButton, () => work).then(
      () => { if (this.alive && this.path === path) this.olderError.hidden = true; },
      err => {
        if (!this.alive || this.path !== path) return;
        this.olderError.textContent = t(err?.message || "The action failed. Refresh and try again.");
        this.olderError.hidden = false;
      },
    ).finally(() => { if (this.olderWork === work) this.olderWork = null; if (this.alive) this.requestSync(); });
  }

  draftBelongs(path) {
    const cap = this.draft?.capture, file = cap && this.adapter.source?.()?.file;
    return Boolean(cap) && (cap.anchor.path === path || (Boolean(cap.file) && cap.file === file && file.path === path));
  }

  syncChanges(path = this.path) {
    const info = path ? this.plugin.changesOf?.(path) : null, count = info?.others?.length || 0;
    const unseen = count > 0 && (info.unseen ?? info.others.some(c => Date.parse(c.at) > (this.plugin.changesSince?.(path) ?? 0)));
    this.changeCount = count;
    this.historyReady = Boolean(info);
    this.changesUnseen = unseen;
    const text = unseen ? t(wordingOf("history-unseen", this.plugin?.adapter || undefined)) : t("Edit history of this note");
    for (const btn of [this.changes, this.changesTool]) { btn.setAttribute("aria-label", text); btn.classList.toggle("has-unseen", unseen); }
    this.changesTool.hidden = this.plugin?.historyShown === false;
  }

  openChanges() { const p = this.notePath; if (p) void this.plugin.run(() => this.plugin.openNoteChanges(p)); }

  place() {
    if (!this.alive) return;
    const { scroller } = this.adapter;
    if (this.el.parentNode !== scroller && scroller.isConnected) scroller.appendChild(this.el);
    const items = [];
    for (const tp of this.topics) {
      const card = this.cards.get(tp.id);
      if (!card) continue;
      const ref = card.document ? null : this.adapter.ref(tp, this);
      const fixed = ref == null && card.ghost && Number.isFinite(card.lastTop) ? card.lastTop : null;
      if (!card.document && ref == null && fixed === null) { card.el.hidden = true; continue; }
      items.push({ id: tp.id, el: card.el, document: card.document, created: card.created, ref, fixed });
    }
    if (this.draft) items.push({ id: DRAFT, el: this.draft.el, document: this.draft.document, created: "", ref: this.draft.document ? null : this.adapter.draftRef() });
    this.items = items;
    this.schedule();
  }

  read() {
    if (!this.alive || !this.el.isConnected) return null;
    const { scroller } = this.adapter, box = scroller.getBoundingClientRect();
    if (!box.width || !scroller.clientWidth) return { hidden: true };
    const [sx, sy] = this.adapter.scale(), inset = safe(() => parseFloat(this.win?.getComputedStyle?.(scroller).paddingTop) || 0, 0);
    const toY = y => (y - box.top) / sy + scroller.scrollTop, toX = x => (x - box.left) / sx + scroller.scrollLeft;
    const content = this.adapter.content()?.getBoundingClientRect(), extent = this.adapter.extent()?.getBoundingClientRect();
    const tops = this.adapter.anchors(this.items, toY), cap = this.cap.getBoundingClientRect();
    for (const it of this.items) if (it.fixed != null && !tops.has(it.id)) tops.set(it.id, it.fixed);
    return {
      mark: this.pendingGlide ? this.markPlace(this.pendingGlide.keep, tops, scroller) : null,
      drift: !this.pendingGlide && this.glide?.mark ? this.driftOf(this.glide.mark, tops, scroller) : 0,
      width: scroller.clientWidth, frame: Math.round(box.width / (sx || 1)),
      historyPath: this.historyReady && this.onScreen ? this.adapter.path() : "",
      contentRight: content ? toX(content.right) : 0, extentRight: extent ? toX(extent.right) : 0,
      bottom: extent ? toY(extent.bottom) : 0, readable: Boolean(this.adapter.root?.classList.contains("is-readable-line-width")),
      header: (this.header.offsetHeight || 0) + inset, headerHeight: this.header.offsetHeight || 0,
      chip: this.chip.offsetHeight || 0, older: this.older.offsetHeight || 0,
      inset, scrollTop: scroller.scrollTop, scrollLeft: scroller.scrollLeft,
      box: { left: box.left, top: box.top, right: box.left + scroller.clientWidth * sx, bottom: box.top + scroller.clientHeight * sy, sx, sy, capTop: cap.top },
      tops,
      heights: new Map(this.items.map(it => {
        let h = !this.dirtyHeights.has(it.id) ? this.cachedHeights.get(it.id) : 0;
        if (!(h > 0) && (h = it.el.offsetHeight || 0) > 0) { this.cachedHeights.set(it.id, h); this.dirtyHeights.delete(it.id); }
        return [it.id, h];
      })),
    };
  }

  write(m) {
    if (!m || m.hidden || !this.alive) return false;
    const width = this.plugin.settings?.marginWidth || 280, key = `${m.frame ?? m.width}|${width}|${m.readable}|${this.foldable}`;
    if (this.mode === "reserve" && key !== this.modeKey) { this.reserve(false); this.mode = ""; return true; }
    if (this.mode !== "reserve") {
      const mode = m.width - m.contentRight >= width + 2 * GUTTER ? "wide" : m.width >= COMPACT_BELOW && this.adapter.root ? "reserve" : "compact";
      if (mode !== this.mode) { this.setMode(mode, key, width); if (mode === "reserve") return true; }
    }
    const markers = this.markersShown, stacked = markers && !this.chip.hidden && !this.changes.hidden;
    const chip = markers && !this.chip.hidden ? (m.chip || 22) + (stacked ? MARKER + 4 : 0) : markers && !this.changes.hidden ? MARKER : 0;
    this.gutter(markers ? Math.max(0, MARKER + 8 - (m.width - (m.extentRight || m.contentRight))) : 0);
    const left = markers ? m.width - MARKER - 4 : this.mode === "wide" ? m.contentRight + Math.min(48, Math.max(GUTTER, (m.width - m.contentRight - width) / 2)) : m.width - width - GUTTER;
    if (this.pendingGlide) {
      const g = this.pendingGlide;
      this.pendingGlide = null;
      if (this.mode === "reserve") { this.startGlide(g.open, m.mark); return true; }
    }
    const ending = Boolean(this.glide);
    if (ending && Math.abs(m.drift) >= 0.5) this.adapter.scroller.scrollTop += m.drift;
    const railLeft = Math.max(0, Math.round(left)), railWidth = markers ? MARKER : width, ap = this.appliedStyles;
    const set = (k, val, fn) => { if (ap[k] !== val) { ap[k] = val; fn(val); } };
    set("railLeft", `${railLeft}px`, v => { this.el.style.left = v; });
    set("railWidth", `${railWidth}px`, v => { this.el.style.width = v; });
    const capTop = this.mode === "compact" ? `${Math.round(m.inset)}px` : "0px";
    set("chipTop", capTop, v => { this.chip.style.top = v; });
    set("changesTop", stacked ? `${Math.round(m.inset + (m.chip || 22) + 4)}px` : capTop, v => { this.changes.style.top = v; });
    const barEnd = markers && (!this.chip.hidden || !this.changes.hidden) ? MARKER + 4 : 0;
    const barRight = railLeft + railWidth - barEnd, barLeft = markers ? barRight - width : railLeft;
    set("barWidth", `${width}px`, v => this.el.style.setProperty("--orbit-comments-bar-width", v));
    set("barEnd", `${barEnd}px`, v => this.el.style.setProperty("--orbit-comments-bar-end", v));
    const placed = layoutNotes(this.items.filter(it => m.tops.has(it.id)).map(it => ({
      id: it.id, anchor: m.tops.get(it.id), height: m.heights.get(it.id) || (markers ? MARKER : ESTIMATE), document: it.document, created: it.created,
    })), { activeId: markers ? "" : this.draft ? DRAFT : this.activeId, gap: markers ? 2 : GAP, top: markers ? (chip ? m.inset + chip + 6 : 0) : m.header + GAP });
    const tops = new Map(placed.map(n => [n.id, n]));
    let bottom = m.bottom, revealedHeight = false;
    for (const it of this.items) {
      const note = tops.get(it.id), wasHidden = it.el.hidden;
      it.el.hidden = !note;
      if (note) {
        if (wasHidden && !(m.heights.get(it.id) > 0)) { this.dirtyHeights.add(it.id); revealedHeight = true; }
        const nt = `${Math.round(note.top)}px`;
        if (ap.cardTops.get(it.el) !== nt) { ap.cardTops.set(it.el, nt); it.el.style.setProperty("--orbit-comments-note-top", nt); }
        const pc = this.cards.get(it.id) || (it.id === DRAFT ? this.draft : null);
        if (pc) pc.placedTop = Math.round(note.top);
        bottom = Math.max(bottom, note.top + note.height + GAP);
      }
      const card = this.cards.get(it.id);
      if (card && m.tops.has(it.id)) card.lastTop = m.tops.get(it.id);
    }
    if (revealedHeight && !this.observer) this.schedule();
    this.older.hidden = markers || !(this.coldCount > 0 || this.thawing);
    if (!this.older.hidden) {
      const top = placed.reduce((end, n) => Math.max(end, n.top + n.height + GAP), m.header + GAP);
      set("olderTop", `${Math.round(top)}px`, v => this.older.style.setProperty("--orbit-comments-older-top", v));
      bottom = Math.max(bottom, top + (m.older || 30) + GAP);
    }
    set("railHeight", `${Math.ceil(Math.max(0, bottom))}px`, v => { this.el.style.height = v; });
    this.scrollTop = m.scrollTop;
    const cx = x => m.box.left + (x - m.scrollLeft) * m.box.sx;
    this.geometry = {
      ...m.box, railLeft, railWidth, scrollLeft: m.scrollLeft, inset: m.inset, headerHeight: m.headerHeight,
      bar: { left: cx(barLeft), right: cx(barRight), top: m.box.capTop, bottom: m.box.capTop + m.headerHeight * m.box.sy },
    };
    if (this.draft?.wantsFocus && tops.has(DRAFT)) { const d = this.draft; d.wantsFocus = false; this.defer(() => { if (this.draft === d) d.editor.focus(); }); }
    if (ending) this.endGlide();
    const toolShown = !this.changesTool.hidden && (this.headerShown || this.header.contains(this.doc.activeElement));
    if (m.historyPath && m.historyPath === this.path && this.el.isConnected && (!this.changes.hidden || toolShown)) this.plugin.markChangesSeen?.(this.path);
    this.plugin.railChanged?.();
    return false;
  }

  setMode(mode, key, width) {
    const shown = this.shown;
    this.mode = mode;
    this.modeKey = key;
    this.reserve(mode === "reserve", width);
    this.cls("is-compact", mode === "compact");
    if (mode === "compact") {
      this.collapseCards();
      this.unfolded = false;
      if (this.draft) this.defer(() => this.draftToPopover());
    }
    this.applyState();
    if (shown !== this.shown) this.defer(() => this.plugin.syncBubbles?.());
  }

  gutter(px) {
    const root = this.adapter.root, val = px > 0 ? `${Math.ceil(px)}px` : "";
    if (!root || this.appliedStyles.gutter === val) return;
    this.appliedStyles.gutter = val;
    root.classList.toggle("orbit-comments-gutter", Boolean(val));
    val ? root.style.setProperty("--orbit-comments-gutter", val) : root.style.removeProperty("--orbit-comments-gutter");
  }

  reserve(on, width = 0) {
    const root = this.adapter.root;
    if (!root) return;
    on = on && !(this.handedOff && !this.foldable);
    const glide = on && this.foldable;
    root.classList.toggle("orbit-comments-reserve", on && !glide);
    root.classList.toggle("orbit-comments-glide", glide);
    on ? root.style.setProperty("--orbit-comments-reserve", `${width + 2 * GUTTER}px`) : root.style.removeProperty("--orbit-comments-reserve");
    glide ? this.glideTo(this.unfolded ? 1 : 0) : root.style.removeProperty("--orbit-comments-glide");
  }

  glideTo(v) { this.adapter.root?.style.setProperty("--orbit-comments-glide", String(this.handedOff ? 0 : v)); }

  startGlide(open, mark) {
    this.glideTo(open ? 1 : 0);
    if (!this.glide) this.plugin.pauseMarks = (this.plugin.pauseMarks || 0) + 1;
    this.glide = { mark };
    this.el.classList.add("is-gliding");
    if (mark) this.adapter.holdAnchor?.(true);
  }

  endGlide() {
    if (!this.glide) return;
    const after = this.afterGlide;
    this.afterGlide = this.glide = null;
    this.adapter.holdAnchor?.(false);
    this.el.classList.remove("is-gliding");
    this.plugin.pauseMarks = Math.max(0, (this.plugin.pauseMarks || 0) - 1);
    if (!this.plugin.pauseMarks) for (const fn of this.plugin.readingRefresh || []) fn();
    this.defer(() => { after?.(); this.track(); });
  }

  markPlace(keep, tops, scroller) {
    if (keep?.topic && tops.has(keep.topic)) {
      const y = tops.get(keep.topic) - scroller.scrollTop;
      if (y >= 0 && y <= scroller.clientHeight) return { topic: keep.topic, y };
    }
    return this.adapter.mark?.(keep === "caret" ? "caret" : "top") || null;
  }

  driftOf(mark, tops, scroller) {
    return mark.topic ? (tops.has(mark.topic) ? tops.get(mark.topic) - scroller.scrollTop - mark.y : 0) : this.adapter.drift?.(mark) || 0;
  }

  applyState() {
    if (!this.alive) return;
    if (!this.foldable) { this.cursorTopic = ""; this.clear("hot"); this.clear("fold"); }
    const foldable = this.foldable && this.shown, folded = foldable && !this.unfolded;
    this.cls("is-foldable", foldable);
    this.cls("is-folded", folded);
    writeAttr(this.chip, "aria-expanded", String(foldable && !folded));
    this.chip.hidden = this.changes.hidden = !this.markersShown;
    if (!this.barAvailable) this.setHeader(false);
    const btns = this.foldable && this.markersShown;
    for (const c of this.cards.values()) btns ? c.el.setAttribute("role", "button") : c.el.removeAttribute("role");
  }

  setOpen(open, { keep = "top" } = {}) {
    open = Boolean(open);
    if (!this.foldable || open === this.unfolded || (open && this.handedOff)) { this.applyState(); return; }
    this.unfolded = open;
    this.clear("hot");
    this.clear("fold");
    this.setHeader(false);
    this.pointer.moved = false;
    if (this.geometry) this.geometry = { ...this.geometry, railWidth: 0, bar: null };
    if (!open) this.collapseCards();
    if (this.mode === "reserve" && this.adapter.root) this.pendingGlide = { open, keep };
    this.applyState();
    this.place();
    if (open) this.track();
  }

  unfold() { if (!this.alive || !this.shown || !this.foldable || this.handedOff) return false; this.setOpen(true); return true; }

  setHandedOff(on) {
    on = Boolean(on);
    if (!this.alive || this.handedOff === on) return;
    if (on) {
      this.reopenAfterHandOff = this.unfolded || Boolean(this.draft);
      if (this.unfolded) { this.unfolded = false; this.clear("hot"); this.clear("fold"); this.setHeader(false); this.collapseCards(); }
    }
    this.handedOff = on;
    this.cls("is-handed-off", on);
    if (on) this.draftToPopover();
    if (this.mode === "reserve") this.reserve(true, this.plugin.settings?.marginWidth || 280);
    if (!on && this.reopenAfterHandOff && this.foldable && this.shown) {
      this.reopenAfterHandOff = false;
      this.unfolded = true;
      this.reserve(this.mode === "reserve", this.plugin.settings?.marginWidth || 280);
    }
    this.applyState();
    this.place();
  }

  fold({ focusText = false } = {}) {
    if (!this.alive || !this.shown || !this.foldable || !this.unfolded || this.holds({ keyboard: true })) return false;
    const inside = this.el.contains(this.doc.activeElement);
    this.setOpen(false, { keep: "caret" });
    if (focusText && inside) {
      this.adapter.focus?.();
      if (this.el.contains(this.doc.activeElement)) this.doc.activeElement.blur?.();
    }
    return true;
  }

  toggle() {
    if (!this.alive) return;
    if (!this.shown) { if (this.cursorTopic) this.popover(this.cursorTopic); return; }
    if (this.el.contains(this.doc.activeElement)) { if (!this.fold({ focusText: true }) && !this.foldable) this.adapter.focus?.(); return; }
    this.unfold();
    this.focusInside();
  }

  focusInside() {
    const g = this.geometry, top = this.scrollTop || 0, bottom = top + (g ? g.bottom - g.top : Infinity);
    const vis = c => Boolean(c) && !c.el.hidden && c.el.isConnected;
    const act = this.cards.get(this.activeId), cur = this.cards.get(this.cursorTopic);
    const inView = [...this.cards.values()].filter(vis).map(c => [c, c.placedTop || 0]).filter(([, y]) => y >= top && y < bottom).sort((a, b) => a[1] - b[1]);
    (vis(act) && act.expanded ? act.fold : vis(cur) ? cur.el : inView[0]?.[0].el || (this.add.disabled ? this.board : this.add)).focus?.({ preventScroll: true });
  }

  noteFocused(el) { if (this.isFolded && this.shown && el.matches?.(":focus-visible")) this.setOpen(true); }

  holds({ keyboard = false } = {}) {
    if (this.draft || this.thawing || (this.plugin.reattaching && this.cards.has(this.plugin.reattaching.id))) return true;
    for (const c of this.cards.values()) if (c.pending || (c.expanded && c.thread.querySelector(IN_USE))) return true;
    if (this.doc.body?.querySelector?.(":scope > .menu")) return true;
    if (keyboard) return false;
    const active = this.doc.activeElement;
    return Boolean((active && this.el.contains(active) && (active.matches?.(":focus-visible") || active.closest?.(".orbit-live-editor"))) || this.list.matches?.(":hover"));
  }

  cursorAt(id) {
    if (this.alive && this.handedOff) {
      const tp = String(id || "");
      if (tp && tp !== this.cursorTopic) this.plugin.sidebarFocus?.(this.path, tp);
      this.cursorTopic = tp;
      return;
    }
    id = this.alive && this.foldable ? String(id || "") : "";
    if (id === this.cursorTopic) return;
    this.cursorTopic = id;
    this.clear("cursor");
    if (!id) { this.scheduleFold(); return; }
    if (this.shown) {
      this.timers.cursor = this.later(150, () => {
        this.timers.cursor = null;
        if (this.cursorTopic === id && this.cards.has(id)) this.activate(id, { keep: "caret" });
      });
    }
  }

  textClick() { if (this.foldable && this.shown && this.unfolded && !this.glide && !this.holds()) this.setOpen(false, { keep: "caret" }); }

  pointerMoved(e) {
    const p = this.pointer;
    if (e.clientX !== p.x || e.clientY !== p.y) p.moved = true;
    Object.assign(p, { x: e.clientX, y: e.clientY, buttons: e.buttons || 0, inside: true });
    if (this.shown && this.pointerFrame === null) this.pointerFrame = nextFrame(this.win, () => { this.pointerFrame = null; this.track(); });
  }

  near() {
    const g = this.geometry, p = this.pointer;
    if (!g || !p.inside || p.x < g.left || p.x > g.right || p.y < g.top || p.y > g.bottom) return { hot: false, over: false, band: false };
    const left = g.left + (g.railLeft - g.scrollLeft) * (g.sx || 1), b = g.bar;
    const onBar = Boolean(b) && this.headerShown && p.x >= b.left && p.x <= b.right && p.y >= b.top && p.y <= b.bottom;
    const edge = p.x >= g.right - 40;
    const nearBtns = edge && this.markersShown && nearButtons(p, [this.chip, this.changes].filter(x => !x.hidden).map(x => x.getBoundingClientRect?.()));
    const hot = edge && !onBar && edgeUnfolds({ foldable: this.foldable, handedOff: this.handedOff, gliding: Boolean(this.glide), nearButtons: nearBtns });
    const band = Boolean(b) && p.x >= b.left - 20 && p.x <= b.right + 20 && p.y <= b.bottom + 20 && (onBar || !(this.isFolded && edge));
    return { hot, over: !this.markersShown && p.x >= left && p.x <= left + g.railWidth * (g.sx || 1), band };
  }

  track() {
    if (!this.alive) return;
    if (!this.shown) { this.clear("hot"); this.setHeader(false); return; }
    const n = this.near();
    if (!this.foldable || this.glide || this.handedOff) this.clear("hot");
    else if (!this.unfolded) {
      if (!n.hot || this.pointer.buttons || !this.hasContent) this.clear("hot");
      else if (this.timers.hot == null) {
        this.timers.hot = this.later(150, () => {
          this.timers.hot = null;
          if (!this.unfolded && !this.glide && this.near().hot && !this.pointer.buttons) this.setOpen(true);
        });
      }
    } else if (n.hot || n.over) this.clear("fold");
    else this.scheduleFold();
    this.updateHeader(n);
  }

  scheduleFold(delay = 1200) {
    if (this.alive && this.foldable && this.unfolded && this.timers.fold == null) {
      this.timers.fold = this.later(delay, () => { this.timers.fold = null; this.tryFold(); });
    }
  }

  tryFold() {
    if (!this.alive || !this.foldable || !this.unfolded || !this.shown) return;
    const n = this.near();
    if (!n.hot && !n.over) (this.glide || this.cursorTopic || this.holds() ? this.scheduleFold() : this.setOpen(false));
  }

  get headerShown() { return this.el.classList.contains("is-header-shown"); }
  setHeader(on) {
    if (!on) this.clear("bar");
    else if (this.historyReady && !this.headerShown) this.schedule();
    this.el.classList.toggle("is-header-shown", Boolean(on));
  }
  get barAvailable() { return this.shown && !this.handedOff && Boolean(this.geometry?.bar) && !this.glide && !this.pendingGlide && (!this.isFolded || !this.chip.hidden || !this.changes.hidden); }

  updateHeader(n = this.near()) {
    if (!this.barAvailable) { this.setHeader(false); return; }
    const shown = this.headerShown;
    if (n.band || (shown && this.header.matches?.(":hover"))) {
      if (!shown && !this.pointer.moved) return;
      const wait = 600 - (Date.now() - this.scrolledAt);
      if (!shown && wait > 0) {
        if (this.timers.bar == null) this.timers.bar = this.later(wait + 16, () => { this.timers.bar = null; this.updateHeader(); });
        return;
      }
      this.clear("bar");
      this.setHeader(true);
      return;
    }
    if (!shown) { this.clear("bar"); return; }
    if (this.timers.bar == null) {
      this.timers.bar = this.later(350, () => { this.timers.bar = null; if (!this.near().band && !this.header.matches?.(":hover")) this.setHeader(false); });
    }
  }

  scrolled() {
    this.scrolledAt = Date.now();
    this.pointer.moved = false;
    this.scrollTop = safe(() => this.adapter.scroller.scrollTop, 0);
    if (this.timers.scroll == null) {
      this.el.classList.add("is-scrolling");
      this.timers.scroll = this.later(600, () => this.scrollSettled());
    }
    this.setHeader(false);
  }

  scrollSettled() {
    const w = 600 - (Date.now() - this.scrolledAt);
    if (w > 0) { this.timers.scroll = this.later(w, () => this.scrollSettled()); return; }
    this.timers.scroll = null;
    this.el.classList.remove("is-scrolling");
  }

  activate(id, { focus = false, keep = null } = {}) {
    if (this.handedOff) return Boolean(this.plugin.sidebarFocus?.(this.path, id));
    const card = this.cards.get(id);
    if (!this.shown || !card || (card.el.hidden && !this.items.some(x => x.id === id))) return false;
    if (this.isFolded) this.setOpen(true, { keep: keep || { topic: id } });
    for (const [other, e] of this.cards) if (other !== id) e.expand(false);
    this.activeId = id;
    for (const e of this.cards.values()) e.el.classList.toggle("is-active", e.id === id);
    const expand = () => { if (this.alive && this.activeId === id && this.cards.get(id) === card) { card.expand(true, { focus }); this.place(); } };
    if (this.pendingGlide || this.glide) { this.afterGlide = expand; this.place(); } else expand();
    return true;
  }

  collapse(id, { focus = false } = {}) {
    const card = this.cards.get(id);
    if (!card || !this.alive) return;
    card.expand(false);
    card.el.classList.remove("is-active");
    if (this.activeId === id) this.activeId = "";
    this.place();
    if (focus && card.el.isConnected) card.el.focus({ preventScroll: true });
  }

  hover(id, on) { safe(() => this.adapter.highlight(on ? id : "")); }

  highlight(ids) {
    const k = ids.join(" ");
    if (k === this.highlighted) return;
    this.highlighted = k;
    for (const [id, c] of this.cards) c.el.classList.toggle("is-hovered", ids.includes(id));
  }

  compose(capture, ref) {
    if (!this.shown) return false;
    if (this.isFolded) this.setOpen(true, { keep: "caret" });
    this.cancelDraft(false);
    this.collapseCards();
    this.adapter.setDraft(ref);
    this.draft = new DraftCard(this, capture);
    this.place();
    return true;
  }

  finishDraft(d, focusSource = false) {
    if (!d || this.draft !== d) return;
    this.draft = null;
    d.destroy();
    this.adapter.setDraft(null);
    this.place();
    if (focusSource) this.adapter.focus?.();
  }
  cancelDraft(focusSource = true) { this.finishDraft(this.draft, focusSource); }

  posted(draft, res) {
    if (!res?.id || !this.draftBelongs(this.adapter.path())) { this.finishDraft(draft); this.requestSync(); return; }
    this.adapter.provisional?.(res.id, draft.capture.anchor, this);
    this.pendingActive = res.id;
    draft.settle(res.id);
    this.requestSync();
  }

  draftToPopover() {
    const d = this.draft;
    if (!d || (this.shown && !this.handedOff) || d.busy) return;
    const cap = d.capture;
    this.finishDraft(d);
    const opened = safe(() => {
      if (!this.onScreen || this.plugin.popover.current?.capture) return false;
      this.plugin.popover.compose(cap, this.adapter.scroller);
      return true;
    }, false);
    if (!opened && cap.draft.text.trim()) this.plugin.commentUnsent(cap);
  }

  popover(id) {
    const c = this.cards.get(id);
    void this.plugin.run(async () => { this.plugin.showThread(id, { anchor: c?.el?.isConnected ? c.el : null }); });
  }

  showLost() {
    const tp = this.topics.find(x => passageState(x) && !x.resolved);
    if (tp) this.shown ? (this.unfold(), this.activate(tp.id, { focus: true })) : this.popover(tp.id);
  }

  showOlder() {
    if (!this.path || !this.alive || this.thawing) return;
    this.olderError.hidden = true;
    void Promise.resolve(this.plugin.thawThreads(this.path)).catch(() => {});
    this.syncOlder();
    this.requestSync();
  }

  undo(card) {
    const e = card.pending;
    if (!e || !this.alive) return;
    card.failure = "";
    void busy().runBusy(card.undoButton, async () => {
      const api = this.plugin.provider();
      if (typeof api?.comments?.undo !== "function") throw new Error("Undo is unavailable.");
      await api.comments.undo(e.id);
    }).catch(() => { card.failure = t("The action failed. Refresh and try again."); }).finally(() => {
      if (this.alive) { writeText(card.undoError, card.failure); card.undoError.hidden = !card.failure; this.requestSync(); }
    });
  }

  destroy() {
    if (!this.alive) return;
    this.alive = false;
    for (const n of ["syncFrame", "frame", "pointerFrame"]) { const c = this[n]; this[n] = null; if (typeof c === "function") c(); }
    if (this.glide) {
      this.glide = null;
      this.adapter.holdAnchor?.(false);
      this.plugin.pauseMarks = Math.max(0, (this.plugin.pauseMarks || 0) - 1);
    }
    this.afterGlide = null;
    for (const n of Object.keys(this.timers)) this.clear(n);
    for (const off of this.listeners.splice(0)) off();
    this.observer?.disconnect();
    this.draft?.destroy();
    this.draft = null;
    for (const c of this.cards.values()) c.destroy();
    this.cards.clear();
    this.items = [];
    this.reserve(false);
    this.gutter(0);
    this.el.remove();
    this.adapter.teardown?.();
    safe(() => this.adapter.highlight(""));
    if (typeof this.plugin.removeChild === "function") this.plugin.removeChild(this.owner); else this.owner.unload();
    this.plugin.rails?.delete(this);
    this.plugin.syncBubbles?.();
  }
}

function editorRail(plugin, cm) {
  const view = cm.view;
  return new MarginRail(plugin, {
    kind: "editor", scroller: view.scrollDOM, root: view.dom.closest?.(".markdown-source-view") || null,
    path: () => cm.ctx?.path || "", source: () => cm.ctx?.source || null, commentable: () => Boolean(cm.ctx?.commentable),
    content: () => view.contentDOM, extent: () => view.contentDOM.closest?.(".cm-sizer") || view.contentDOM,
    scale: () => [view.scaleX || 1, view.scaleY || 1],
    ref: tp => {
      const r = cm.anchors.get(tp.id);
      if (r) return r.from;
      const l = tp.source?.lastLine;
      return Number.isInteger(l) ? view.state.doc.line(Math.min(view.state.doc.lines, l + 1)).from : null;
    },
    draftRef: () => cm.draftPos,
    setDraft: pos => { cm.draftPos = Number.isInteger(pos) ? pos : null; },
    anchors(items, toY) {
      const tops = new Map(), top = toY(view.documentTop), size = view.state.doc.length;
      for (const it of items) {
        if (it.document) tops.set(it.id, 0);
        else if (Number.isInteger(it.ref)) tops.set(it.id, top + view.lineBlockAt(Math.max(0, Math.min(it.ref, size))).top);
      }
      return tops;
    },
    request(rail) {
      const job = { key: rail, read: () => rail.read(), write: m => { if (rail.write(m)) view.requestMeasure(job); } };
      view.requestMeasure(job);
    },
    highlight: id => cm.hover(id),
    provisional: (id, a) => cm.provisional(id, a),
    mark(kind) {
      if (kind !== "caret") return null;
      const h = view.state.selection.main.head, at = view.coordsAtPos(h), b = view.scrollDOM.getBoundingClientRect();
      return at && at.top >= b.top && at.bottom <= b.bottom ? { pos: h, y: at.top - b.top } : null;
    },
    drift(m) {
      const at = view.coordsAtPos(Math.min(m.pos, view.state.doc.length));
      return at ? at.top - view.scrollDOM.getBoundingClientRect().top - m.y : 0;
    },
    focus: () => safe(() => view.focus()),
    captureNew: () => {
      const s = cm.ctx?.source;
      if (!s?.editor) throw new Error("Open a Markdown source editor first.");
      return plugin.captureEditor(s.editor, s, true);
    },
  });
}

function sectionAt(sections, line) {
  let lo = 0, hi = sections.length - 1, found = null;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (sections[mid].info.lineStart <= line) { found = sections[mid]; lo = mid + 1; }
    else hi = mid - 1;
  }
  return found && line <= found.info.lineEnd && found.el.isConnected ? found : null;
}

function readingRail(plugin, mv, scroller) {
  const sizer = () => scroller.querySelector(".markdown-preview-sizer") || scroller;
  let draftRef = null;
  const positioned = safe(() => scroller.ownerDocument.defaultView?.getComputedStyle?.(scroller).position !== "static", true);
  if (!positioned) scroller.classList.add("orbit-comments-margin-host");
  const threadsAt = (rail, r) => require("./reading-selection").readingThreadsAt(plugin, mv.file?.path || "", r).map(x => ({ ...x, created: rail.cards.get(x.id)?.created }));
  return new MarginRail(plugin, {
    kind: "reading", scroller, root: scroller,
    init: rail => {
      rail.observe(scroller);
      if (sizer() !== scroller) rail.observe(sizer());
      const doc = scroller.ownerDocument, win = doc.defaultView;
      let frame = null;
      const caret = () => {
        frame = null;
        const sel = doc.getSelection?.(), r = sel?.rangeCount ? sel.getRangeAt(0) : null;
        if (rail.alive && r && scroller.contains(r.startContainer) && !rail.el.contains(r.startContainer)) rail.cursorAt(pickThread(threadsAt(rail, r)));
      };
      rail.listen(doc, "selectionchange", () => { if (frame === null) frame = nextFrame(win, caret); });
      rail.listen(scroller, "click", e => {
        if (e.target?.closest?.("a, button, input, textarea, select, label, .orbit-comments-margin")) return;
        const sel = doc.getSelection?.(), r = sel?.rangeCount ? sel.getRangeAt(0) : null;
        if (!(r && !r.collapsed) && !(r && scroller.contains(r.startContainer) && threadsAt(rail, r).length)) rail.textClick();
      });
      rail.listeners.push(() => { const c = frame; frame = null; if (typeof c === "function") c(); });
    },
    revive: rail => {
      if (!rail.revived && !plugin.readingSections?.get(mv.file?.path)?.size) {
        rail.revived = true;
        safe(() => mv.previewMode?.rerender?.(true));
      }
    },
    teardown: () => { if (!positioned) scroller.classList.remove("orbit-comments-margin-host"); },
    path: () => mv.file?.path || "", source: () => mv, commentable: () => Boolean(plugin.readingAllowed?.has(mv.file?.path)),
    content: sizer, extent: sizer, scale: () => [1, 1],
    ref: (tp, rail) => {
      const att = tp.source?.status === "attached", line = att ? tp.source.line : rail.lines.get(tp.id) ?? tp.source?.lastLine;
      return Number.isInteger(line) ? { line, from: att ? tp.source.from : null } : null;
    },
    draftRef: () => draftRef,
    setDraft: ref => { draftRef = ref || null; },
    anchors(items, toY) {
      const tops = new Map(), file = mv.file, snap = plugin.sourceSnapshots?.get(file?.path);
      const sections = snap?.file === file ? plugin.renderedSections(file.path, scroller, snap) : [];
      for (const it of items) {
        if (it.document) { tops.set(it.id, 0); continue; }
        const el = it.ref?.element;
        if (el) { if (el.isConnected && scroller.contains(el)) tops.set(it.id, toY(el.getBoundingClientRect().top)); continue; }
        const sec = Number.isInteger(it.ref?.line) && sectionAt(sections, it.ref.line);
        if (sec) tops.set(it.id, toY(plugin.sectionTop(sec, snap, it.ref.from) ?? sec.el.getBoundingClientRect().top));
      }
      return tops;
    },
    request(rail) {
      if (rail.frame !== null || !rail.alive) return;
      let tries = 0;
      const run = () => { rail.frame = null; if (rail.write(rail.read()) && rail.alive && ++tries < 3) rail.frame = nextFrame(rail.win, run); };
      rail.frame = nextFrame(rail.win, run);
    },
    highlight: id => {
      for (const l of scroller.ownerDocument.body?.querySelectorAll?.(".orbit-comment-reading-line") || []) {
        l.classList.toggle("is-hovered", Boolean(id) && (l.dataset.orbitTopics || "").split(" ").includes(id));
      }
    },
    provisional: (id, a, rail) => {
      const snap = plugin.sourceSnapshots?.get(a.path);
      if (a.kind === "range" && typeof snap?.text === "string") rail.lines.set(id, lineAt(snap.text, Math.max(0, Math.min(a.from, snap.text.length))));
    },
    focus: () => safe(() => scroller.focus?.({ preventScroll: true })),
    mark(kind) {
      const box = scroller.getBoundingClientRect(), inView = r => r && r.height > 0 && r.top >= box.top && r.top <= box.bottom;
      if (kind === "caret") {
        const sel = scroller.ownerDocument.getSelection?.(), r = sel?.rangeCount ? sel.getRangeAt(0).cloneRange() : null;
        const rect = r && scroller.contains(r.startContainer) ? r.getClientRects?.()[0] || r.getBoundingClientRect() : null;
        if (inView(rect)) return { range: r, y: rect.top - box.top };
      }
      for (const b of sizer().children) { const r = b.getBoundingClientRect(); if (r.height > 0 && r.bottom > box.top + 1) return { el: b, y: r.top - box.top }; }
      return null;
    },
    drift(m) {
      const r = m.range ? m.range.getClientRects?.()[0] || m.range.getBoundingClientRect() : m.el?.isConnected ? m.el.getBoundingClientRect() : null;
      return r && r.height > 0 ? r.top - scroller.getBoundingClientRect().top - m.y : 0;
    },
    holdAnchor: on => { scroller.style.overflowAnchor = on ? "none" : ""; },
    captureNew: () => plugin.captureDocument(mv),
  });
}

module.exports = { layoutNotes, pickThread, MarginRail, editorRail, readingRail };
