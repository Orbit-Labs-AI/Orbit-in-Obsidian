"use strict";
const { Component, setIcon } = require("obsidian");
const { wordingOf, edition } = require("./edition");
const { personColor } = require("../collab/person-style");
const { t, language } = require("../runtime/i18n");
const kit = require("../collab/ui-kit");
const { lineAt } = require("../collab/comment-anchor");
const { nextFrame } = require("../runtime/frame");

const discussion = () => require("./discussion");
const liveMarkdown = (...args) => require("../collab/comment-render").liveMarkdown(...args);
const busy = () => require("../ui/loading");
const pageButtons = () => require("./page-buttons");
const agentTags = () => require("../collab/agent-tags");
function node(parent, tag, className, text) {
  const el = parent.ownerDocument.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = t(text);
  parent.appendChild(el);
  return el;
}

const GAP = 8, GUTTER = 16, COMPACT_BELOW = 640, MARKER = 24, ESTIMATE = 96, DRAFT = "orbit-comments-draft";
const HOT_ZONE = 40, HOT_DELAY = 150, FOLD_DELAY = 1200, SCROLL_QUIET = 600;
const CURSOR_REST_MS = 150, POST_SETTLE_MS = 15000;
const BAR_BAND = 20, BAR_HIDE = 350;
const POST_ERRORS = ["Identity or view changed. Recapture the passage; your text is kept.", "Enter a comment first."];
const IN_USE = ".orbit-discussion-editor:not([hidden]), .orbit-discussion-edit, .orbit-discussion-confirm, .orbit-discussion-undo, .is-armed";
const PASSAGE_STATES = Object.freeze({ deleted: "The commented text was deleted.", ambiguous: "This passage appears more than once in the document.", detached: "The commented text was changed or removed." });
const passageState = topic => topic.record?.values.anchor?.kind !== "range" ? "" : topic.source?.status === "attached" ? (topic.source.deleted ? "deleted" : "")
  : ["ambiguous", "detached"].includes(topic.source?.status) ? topic.source.status : "";
function iconButton(parent, icon, label, callback, className = "") {
  const el = kit.iconButton(parent, { icon, label: t(label), size: "small", onClick: event => { event.preventDefault(); callback(event); } });
  if (className) el.classList.add(...className.split(/\s+/).filter(Boolean));
  return el;
}
function relabel(el, label) { writeAttribute(el, "aria-label", t(label)); }
function setLabel(button, text) {
  const label = button.querySelector(".orbit-ui-btn-label") || node(button, "span", "orbit-ui-btn-label");
  writeText(label, text); button.classList.remove("mod-icon");
}
function writeText(el, text) { const value = String(text ?? ""); if (el.textContent !== value) el.textContent = value; }
function writeAttribute(el, name, value) { const next = String(value); if (el.getAttribute(name) !== next) el.setAttribute(name, next); }
function timedOut(error) { return error?.code === require("./send").SEND_TIMEOUT_CODE; }

function layoutNotes(items, { activeId = "", gap = GAP, top = 0 } = {}) {
  const notes = items.map(item => ({ ...item, anchor: item.document ? top : Math.max(top, Number.isFinite(item.anchor) ? item.anchor : top), height: Math.max(0, Number(item.height) || 0) }))
    .sort((a, b) => a.anchor - b.anchor || Number(Boolean(b.document)) - Number(Boolean(a.document)) || String(a.created || "").localeCompare(String(b.created || "")) || String(a.id).localeCompare(String(b.id)));
  const flow = (list, bottom) => { for (const note of list) { note.top = Math.max(note.anchor, bottom + gap); bottom = note.top + note.height; } };
  const index = notes.findIndex(note => note.id === activeId);
  if (index < 0) { flow(notes, top - gap); return notes; }
  const before = notes.slice(0, index), active = notes[index];
  flow(before, top - gap); active.top = active.anchor;
  for (let i = before.length - 1, limit = active.top - gap; i >= 0 && before[i].top + before[i].height > limit; i--) { before[i].top = limit - before[i].height; limit = before[i].top - gap; }
  const shift = Math.max(0, top - Math.min(active.top, ...before.map(note => note.top)));
  for (const note of [...before, active]) note.top += shift;
  flow(notes.slice(index + 1), active.top + active.height);
  return notes;
}
function pickThread(candidates) {
  const ranked = (candidates || []).filter(item => item?.id && Number.isFinite(item.from) && Number.isFinite(item.to));
  ranked.sort((a, b) => (a.to - a.from) - (b.to - b.from) || a.from - b.from || String(a.created || "").localeCompare(String(b.created || "")) || String(a.id).localeCompare(String(b.id)));
  return ranked[0]?.id || "";
}

class NoteCard {
  constructor(rail, id) {
    this.rail = rail; this.id = id; this.expanded = false; this.document = false; this.created = "";
    this.owner = rail.owner.addChild(new Component());
    const el = this.el = node(rail.list, "article", "orbit-comments-note");
    el.tabIndex = 0; el.setAttribute("aria-expanded", "false"); el.dataset.topicId = id;
    this.marker = node(el, "span", "orbit-comments-note-marker"); this.marker.setAttribute("aria-hidden", "true");
    const head = node(el, "div", "orbit-comments-note-head");
    this.author = node(head, "span", "orbit-comments-note-author");
    this.time = node(head, "time", "orbit-comments-note-time");
    this.body = node(el, "div", "orbit-comments-note-body markdown-rendered");
    this.status = node(el, "p", "orbit-comments-note-status");
    this.passage = node(el, "div", "orbit-comments-note-passage"); this.passage.hidden = true;
    this.foot = node(el, "div", "orbit-comments-note-foot");
    this.bar = node(el, "div", "orbit-comments-note-bar");
    this.thread = node(el, "div", "orbit-comments-note-thread");
    this.undoLine = node(el, "div", "orbit-comments-note-undo"); this.undoLine.setAttribute("role", "status");
    this.passageState = { lost: "", reattaching: false, able: false };
    this.preview = liveMarkdown(rail.app, this.owner, this.body, () => rail.path);
    el.addEventListener("click", event => {
      if (this.ghost && !this.expanded) { rail.unfold(); return; }
      if (rail.mode === "compact") { rail.popover(id); return; }
      if (!this.expanded && !event.target?.closest?.("a, button, input, textarea, select")) rail.activate(id);
    });
    el.addEventListener("keydown", event => {
      if (event.key === "Escape" && this.expanded) { event.preventDefault(); rail.collapse(id, { focus: true }); return; }
      if (event.target !== el || this.expanded || this.ghost || (event.key !== "Enter" && event.key !== " ")) return;
      event.preventDefault();
      if (rail.mode === "compact") rail.popover(id); else rail.activate(id, { focus: true });
    });
    el.addEventListener("focus", () => rail.noteFocused(el));
    el.addEventListener("mouseenter", () => rail.hover(id, true));
    el.addEventListener("mouseleave", () => rail.hover(id, false));
    rail.elToId?.set(el, id); rail.invalidateHeight?.(id);
    rail.observe(el);
  }
  changeRange(event) { event?.stopPropagation?.(); void this.rail.plugin.run(async () => { this.rail.plugin.startRangeChange(this.id, this.rail.path); }); }
  ensurePassage() {
    if (this.passageText) return;
    this.passageText = node(this.passage, "span", "");
    this.reattach = kit.button(this.passage, { label: t("Change range"), size: "small", onClick: event => this.changeRange(event) });
    this.reattach.classList.add("orbit-comments-note-reattach"); this.reattach.dataset.action = "change-range";
  }
  ensureBar() {
    if (this.fold) return;
    this.barLabel = node(this.bar, "span", "orbit-comments-note-bar-label");
    this.range = kit.button(this.bar, { label: t("Change range"), variant: "quiet", size: "small", onClick: event => this.changeRange(event) });
    this.range.classList.add("orbit-comments-note-range"); this.range.dataset.action = "change-range"; this.range.hidden = true;
    this.fold = iconButton(this.bar, "chevron-up", "Collapse thread", () => this.rail.collapse(this.id, { focus: true }), "orbit-comments-note-fold");
    this.fold.dataset.action = "collapse";
    this.syncBar();
  }
  ensureUndo() {
    if (this.undoButton) return;
    this.undoText = node(this.undoLine, "span", "", "Deleted");
    node(this.undoLine, "span", "orbit-discussion-separator").textContent = "·";
    this.undoButton = kit.button(this.undoLine, { label: t("Undo"), variant: "link", onClick: event => { event.stopPropagation?.(); this.rail.undo(this); } });
    this.undoButton.classList.add("orbit-discussion-undo"); this.undoButton.dataset.action = "undo";
    this.undoError = node(this.undoLine, "span", "orbit-discussion-error"); this.undoError.setAttribute("role", "alert");
  }
  syncBar() {
    if (!this.fold) return;
    const { lost, reattaching, able } = this.passageState;
    writeText(this.barLabel, this.barText || "");
    relabel(this.fold, "Collapse thread");
    this.range.hidden = !able || Boolean(lost) || reattaching; setLabel(this.range, t("Change range"));
  }
  syncPassage() {
    const { lost, reattaching, able } = this.passageState;
    this.passage.hidden = !lost && !reattaching;
    if (!this.passage.hidden) this.ensurePassage();
    if (this.passageText) {
      writeText(this.passageText, reattaching ? t("Select the new passage in the document, then click “Use as the new range”.") : lost ? t(PASSAGE_STATES[lost]) : "");
      this.reattach.hidden = !able && !reattaching; setLabel(this.reattach, t(reattaching ? "Cancel" : "Change range"));
    }
    this.syncBar();
  }
  update(topic, api, members, undo = null) {
    const { conflicted, createdAt, labelOf, relativeTime } = discussion();
    const root = topic.record, live = (topic.comments || []).filter(record => !record.values.deleted && !conflicted(record)).sort((a, b) => createdAt(a).localeCompare(createdAt(b)));
    const headline = root || live[0], deleted = Boolean(headline?.values.deleted), values = deleted ? {} : headline?.values || {}, login = values.owner || "";
    const replies = live.filter(record => record.id !== headline?.id).length;
    let reactions = { like: 0, dislike: 0 };
    if (!deleted) { try { reactions = api.comments.reactions(headline?.id || topic.id) || reactions; } catch { reactions = { like: 0, dislike: 0 }; } }
    const label = deleted ? t("This comment was deleted") : labelOf(members, login), at = deleted ? "" : createdAt(headline), state = conflicted(headline) ? "conflict" : "";
    this.document = root?.values.anchor?.kind === "document"; this.created = createdAt(root) || at;
    this.el.classList.toggle("is-resolved", Boolean(topic.resolved)); this.el.classList.toggle("is-document", this.document);
    this.topic = topic; this.pending = undo; this.ghost = Boolean(undo?.gone);
    this.el.classList.toggle("is-ghost", this.ghost);
    const lang = language();
    if (this.ghost || this.failure) this.ensureUndo();
    if (this.language !== lang) { this.language = lang; this.passageSignature = ""; this.timeKey = ""; if (this.undoButton) { writeText(this.undoText, t("Deleted")); setLabel(this.undoButton, t("Undo")); } }
    if (this.undoError) { writeText(this.undoError, this.failure || ""); this.undoError.hidden = !this.failure; }
    let attribution = null;
    if (!deleted) { try { attribution = api.comments.attribution?.(headline) || null; } catch { attribution = null; } }
    const credit = attribution ? `${attribution.agent.harness}/${attribution.agent.model}|${attribution.authors.join(",")}` : "";
    if (this.login !== login || this.label !== label || this.credit !== credit) {
      this.login = login; this.label = label; this.credit = credit; this.author.replaceChildren();
      if (deleted) {
        node(this.author, "span", "orbit-comments-note-ghost").setAttribute("aria-hidden", "true");
        node(this.author, "span", "orbit-comments-note-name is-deleted").textContent = label;
        this.el.style.removeProperty?.("--orbit-person-hue");
      } else {
        try { api.renderPerson?.(this.author, login, { members }); } catch { this.author.replaceChildren(); }
        if (attribution) agentTags().renderAgentTags(this.author, { agent: attribution.agent, authors: attribution.authors, members, className: "orbit-comments-note-agent" });
        else node(this.author, "span", "orbit-comments-note-name").textContent = label;
        this.el.style.setProperty("--orbit-person-hue", String(personColor(login, members)));
      }
    }
    let sizeChanged = false;
    if (this.text !== values.text || this.state !== state || this.deleted !== deleted) {
      sizeChanged = true;
      this.text = values.text; this.state = state; this.deleted = deleted;
      this.status.hidden = !state; this.body.hidden = Boolean(state) || deleted;
      this.status.textContent = state ? t("Comment has conflicting versions.") : "";
      if (!state && !deleted) void this.preview.update(values.text || "");
    }
    const foot = JSON.stringify([replies, reactions.like, reactions.dislike, Boolean(topic.resolved), this.document, live.length, label, lang]);
    if (foot !== this.footSignature) {
      sizeChanged = true;
      this.footSignature = foot; this.foot.replaceChildren();
      if (this.document) node(this.foot, "span", "orbit-ui-chip", "Whole document").dataset.tone = "accent";
      if (replies) {
        const count = node(this.foot, "span", "orbit-comments-note-replies"); setIcon(count, "message-square");
        node(count, "span", "").textContent = t(replies === 1 ? "1 reply" : "{count} replies", { count: replies });
      }
      for (const [value, icon] of [["like", "thumbs-up"], ["dislike", "thumbs-down"]]) {
        if (!reactions[value]) continue;
        const total = node(this.foot, "span", "orbit-comments-note-reaction"); setIcon(total, icon);
        node(total, "span", "").textContent = String(reactions[value]); total.title = `${t(value === "like" ? "Like" : "Dislike")} · ${reactions[value]}`;
      }
      if (topic.resolved) node(this.foot, "span", "orbit-ui-chip", "Resolved").dataset.tone = "green";
      this.marker.textContent = String(Math.max(1, live.length));
      this.el.setAttribute("aria-label", `${label} · ${t("Comments ({count})", { count: live.length })}`);
      this.barText = this.document ? t("Whole document") : t("{count} comments", { count: live.length });
      this.syncBar();
    }
    const lost = passageState(topic), reattaching = this.rail.plugin.reattaching?.id === this.id;
    let able = false;
    try { able = !this.document && Boolean(api?.comments?.canChangeRange?.(this.id)); } catch { able = false; }
    const passageSig = `${lost}|${reattaching}|${able}|${Boolean(this.ghost)}`;
    if (passageSig !== this.passageSignature) {
      this.passageSignature = passageSig; sizeChanged = true;
      this.el.classList.toggle("is-lost", Boolean(lost)); this.el.classList.toggle("is-reselecting", reattaching);
      this.passageState = { lost, reattaching, able };
      this.syncPassage();
    }
    if (sizeChanged) this.rail.invalidateHeight?.(this.id);
    const timeKey = `${at}|${lang}`;
    if (timeKey !== this.timeKey) { this.timeKey = timeKey; this.time.dateTime = at; this.time.title = at && Number.isFinite(Date.parse(at)) ? new Date(at).toLocaleString(lang) : ""; }
    writeText(this.time, at ? relativeTime(at) : "");
  }
  expand(open, { focus = false } = {}) {
    if (open === this.expanded || (open && !this.rail.alive)) return;
    this.expanded = open; this.el.classList.toggle("is-expanded", open); this.el.setAttribute("aria-expanded", String(open));
    this.rail.invalidateHeight?.(this.id);
    if (!open) { const cleanup = this.discussion; this.discussion = null; cleanup?.(); return; }
    this.ensureBar();
    const rail = this.rail;
    this.discussion = discussion().renderDiscussion(this.thread, { app: rail.app, owner: this.owner, topicKind: "document", topicId: this.id, sourcePath: rail.path, drafts: rail.plugin.drafts,
      initiallyOpen: true, collapsed: false, foldStyle: "none",
      onToggle: next => { if (!next) rail.defer(() => rail.collapse(this.id, { focus: true })); } });
    this.discussion.open({ focus: false, scroll: false });
    if (focus) this.fold.focus?.({ preventScroll: true });
  }
  destroy() { this.expand(false); this.rail.unobserve(this.el); this.rail.cachedHeights?.delete(this.id); this.rail.dirtyHeights?.delete(this.id); this.rail.lines.delete(this.id); this.rail.owner.removeChild(this.owner); this.el.remove(); }
}

class DraftCard {
  constructor(rail, capture) {
    const { createLiveEditor, SUBMIT_SHORTCUT } = require("../ui/live-editor");
    this.rail = rail; this.capture = capture; this.id = DRAFT; this.document = capture.anchor.kind === "document"; this.created = ""; this.wantsFocus = true;
    this.settling = null;
    const path = capture.anchor.path, kept = (rail.plugin.composeDrafts ||= new Map());
    const draftKey = typeof rail.plugin.composeDraftKey === "function" ? rail.plugin.composeDraftKey(capture.anchor) : path;
    this.draftKey = draftKey;
    this.sender = require("./send").createSender({ text: () => this.editor.getValue(), write: text => rail.plugin.postCapture(this.capture, text), written: () => kept.delete(draftKey), sentNode: () => this.sent,
      live: () => rail.alive && rail.draft === this, shown: text => this.showSent(text), posted: result => rail.posted(this, result), failed: message => { this.showEditor(); this.fail(message); } });
    this.owner = rail.owner.addChild(new Component());
    const el = this.el = node(rail.list, "article", "orbit-comments-note is-draft is-expanded");
    el.setAttribute("aria-label", t("New comment"));
    el.style.setProperty("--orbit-person-hue", String(personColor(capture.actor)));
    const quote = node(el, "div", `orbit-comments-note-quote${this.document ? " is-document" : ""}`);
    if (this.document) node(quote, "span", "").textContent = t("Whole document");
    else {
      const render = node(quote, "div", "orbit-comments-quote-render"), passage = rail.plugin.passageQuote?.(capture.anchor) || { markdown: rail.plugin.passageMarkdown(capture.anchor), full: "" };
      const view = require("./quote-fold").quoteRenderer(rail.app, this.owner, render, { sourcePath: path, onToggle: () => rail.invalidateHeight?.(DRAFT) });
      void view.update(passage.markdown, passage.full).then(() => rail.invalidateHeight?.(DRAFT));
    }
    this.editor = createLiveEditor(rail.app, el, { owner: this.owner, value: kept.get(draftKey) || "", placeholder: t("Comment… (Markdown and math supported)"), sourcePath: path,
      className: "orbit-discussion-live", inputClass: "orbit-discussion-input", previewClass: "orbit-discussion-preview",
      onChange: text => kept.set(draftKey, text), onSubmit: () => { void this.post(); }, onEscape: () => rail.cancelDraft() });
    this.sent = node(el, "div", "orbit-comments-sent markdown-rendered"); this.sent.hidden = true;
    this.sentPreview = null;
    const actions = this.actions = node(el, "div", "orbit-discussion-submit orbit-comments-note-actions");
    node(actions, "span", "orbit-discussion-hint").textContent = SUBMIT_SHORTCUT;
    kit.button(actions, { label: t("Cancel"), variant: "quiet", size: "small", onClick: () => rail.cancelDraft() });
    this.postButton = kit.button(actions, { label: t("Send"), variant: "primary", size: "small", onClick: () => { void this.post(); } });
    this.postButton.setAttribute("aria-label", t("Send ({shortcut})", { shortcut: SUBMIT_SHORTCUT }));
    this.postButton.dataset.action = "send";
    this.error = node(el, "p", "orbit-discussion-error"); this.error.setAttribute("role", "alert"); this.error.hidden = true;
    el.addEventListener("keydown", event => { if (event.key === "Escape") { event.preventDefault(); rail.cancelDraft(); } });
    rail.elToId?.set(el, DRAFT); rail.invalidateHeight?.(DRAFT);
    rail.observe(el);
  }
  get busy() { return this.sender.busy || Boolean(this.settling); }
  post() {
    if (this.settling || !this.rail.alive || this.rail.draft !== this) return Promise.resolve();
    return this.sender.send();
  }
  showSent(text) {
    this.error.hidden = true;
    this.el.classList.add("is-sent");
    this.editor.el.hidden = true; this.actions.hidden = true; this.sent.hidden = false;
    if (this.sentText !== text) {
      this.sentText = text; this.sent.replaceChildren();
      this.sentPreview ||= liveMarkdown(this.rail.app, this.owner, this.sent, this.capture.anchor.path);
      void this.sentPreview.update(text);
    }
    busy().markPending(this.sent);
    this.rail.invalidateHeight?.(DRAFT);
  }
  showEditor() {
    busy().clearMark(this.sent);
    this.el.classList.remove("is-sent");
    this.sent.hidden = true; this.editor.el.hidden = false; this.actions.hidden = false;
    this.rail.invalidateHeight?.(DRAFT);
    this.editor.focus?.();
  }
  fail(message) {
    this.error.textContent = t(POST_ERRORS.includes(message) ? message : "Not saved. Your draft is kept; review identity, source and thread revisions before retrying.");
    this.error.hidden = false;
    this.rail.invalidateHeight?.(DRAFT);
  }
  settle(id) {
    this.settling = { id, timer: this.rail.later(POST_SETTLE_MS, () => this.rail.finishDraft(this)) };
  }
  destroy() {
    if (this.settling?.timer != null) this.rail.win?.clearTimeout?.(this.settling.timer);
    this.rail.unobserve(this.el); this.rail.cachedHeights?.delete(DRAFT); this.rail.dirtyHeights?.delete(DRAFT); this.rail.owner.removeChild(this.owner); this.el.remove();
    this.rail.plugin?.composeEnded?.(this.capture);
  }
}

class MarginRail {
  constructor(plugin, adapter) {
    this.plugin = plugin; this.app = plugin.app; this.adapter = adapter; this.alive = true;
    this.cards = new Map(); this.lines = new Map(); this.topics = []; this.items = [];
    this.cachedHeights = new Map(); this.dirtyHeights = new Set(); this.elToId = new WeakMap();
    this.appliedStyles = { cardTops: new WeakMap() };
    this.activeId = ""; this.pendingActive = ""; this.mode = ""; this.modeKey = ""; this.path = ""; this.draft = null; this.frame = null; this.syncFrame = null; this.labels = "";
    this.unfolded = false; this.cursorTopic = ""; this.openCount = 0; this.timers = { hot: null, fold: null, bar: null, scroll: null, cursor: null }; this.pointerFrame = null; this.listeners = [];
    this.pointer = { x: -1, y: -1, buttons: 0, inside: false, moved: false }; this.scrolledAt = 0; this.scrollTop = 0; this.geometry = null;
    this.pendingGlide = null; this.glide = null; this.afterGlide = null; this.handedOff = Boolean(plugin.sidebarVisible); this.reopenAfterHandOff = false;
    const scroller = adapter.scroller; this.doc = scroller.ownerDocument; this.win = this.doc.defaultView;
    this.owner = new Component();
    if (typeof plugin.addChild === "function") plugin.addChild(this.owner); else this.owner.load();
    const el = this.el = node(scroller, "div", `orbit-comments-margin is-${adapter.kind}${this.handedOff ? " is-handed-off" : ""}`);
    el.setAttribute("role", "complementary"); el.setAttribute("aria-label", t("Comments"));
    for (const type of ["mousedown", "pointerdown", "keydown"]) el.addEventListener(type, event => event.stopPropagation());
    el.addEventListener("keydown", event => { if (event.key === "Escape" && !event.defaultPrevented && this.fold({ focusText: true })) event.preventDefault(); });
    const cap = this.cap = node(el, "div", "orbit-comments-margin-top");
    const header = this.header = node(cap, "header", "orbit-comments-margin-header");
    this.title = node(header, "span", "orbit-comments-margin-title");
    this.titleText = node(this.title, "span", ""); this.count = node(this.title, "span", "orbit-ui-count");
    this.filter = kit.segmented(header, { label: t("Filter"), value: plugin.settings?.showResolved ? "all" : "unresolved",
      options: [{ id: "unresolved", label: t("Unresolved") }, { id: "all", label: t("All") }],
      onChange: id => { const value = id === "all"; if (Boolean(plugin.settings?.showResolved) !== value) void plugin.updateSettings({ showResolved: value }); } });
    this.filter.el.classList.add("orbit-comments-margin-filter"); this.filter.el.dataset.group = "resolved";
    const tools = node(header, "div", "orbit-comments-margin-tools");
    this.add = iconButton(tools, "message-square-plus", "Comment on the selection or the whole document", () => { void plugin.run(() => adapter.captureNew()); });
    this.board = iconButton(tools, "kanban-square", "Show all comments on the Board", () => { void plugin.run(() => plugin.openBoard(this.notePath)); });
    this.changesTool = iconButton(tools, "history", "Edit history of this note", () => this.openChanges(), "orbit-comments-changes-tool");
    node(this.changesTool, "span", "orbit-comments-changes-dot").setAttribute("aria-hidden", "true");
    if (this.plugin?.historyShown === false) this.changesTool.hidden = true;
    this.sidebarTool = iconButton(tools, "panel-right", "Show comments in the sidebar", () => { void plugin.run(() => plugin.showSidebar({ path: this.notePath, focus: true })); }, "orbit-comments-sidebar-tool");
    this.structureTool = iconButton(tools, "box-select", "Comment on a structure", () => { const view = this.adapter.source?.(); void plugin.run(() => plugin.startStructureMode(view)); }, "orbit-comments-structure-tool");
    this.changesTool.dataset.action = "history"; this.sidebarTool.dataset.action = "sidebar"; this.structureTool.dataset.action = "structure";
    this.attention = kit.button(header, { label: t("{count} need attention", { count: 0 }), icon: "triangle-alert", variant: "quiet", size: "small", onClick: () => this.showLost() });
    this.attention.classList.add("orbit-comments-margin-attention"); this.attention.hidden = true;
    this.chip = node(cap, "button", "orbit-ui-chip orbit-comments-margin-chip"); this.chip.type = "button"; this.chip.hidden = true; this.chip.setAttribute("aria-expanded", "false"); this.chip.dataset.action = "comments";
    this.chip.setAttribute("aria-label", t("Show comments ({count})", { count: 0 }));
    setIcon(node(this.chip, "span", "orbit-comments-margin-chip-icon"), "message-square"); this.chipCount = node(this.chip, "span", "");
    this.chip.addEventListener("click", event => {
      if (pageButtons().commentsButtonAction({ mode: this.mode, commentable: this.commentable, handedOff: this.handedOff }) === "sidebar") { void plugin.run(() => plugin.showSidebar?.({ path: this.notePath, focus: this.handedOff || event.detail === 0 })); return; }
      if (this.unfold() && event.detail === 0) this.focusInside();
    });
    this.changes = node(cap, "button", "orbit-comments-margin-changes"); this.changes.type = "button"; this.changes.hidden = true; this.changes.dataset.action = "history";
    setIcon(node(this.changes, "span", "orbit-comments-margin-changes-icon"), "history");
    node(this.changes, "span", "orbit-comments-changes-dot").setAttribute("aria-hidden", "true");
    this.changes.addEventListener("click", event => { event.preventDefault(); event.stopPropagation(); this.openChanges(); });
    this.changeCount = 0; this.changesUnseen = false;
    this.list = node(el, "div", "orbit-comments-margin-notes");
    this.coldCount = 0;
    this.older = node(el, "div", "orbit-comments-margin-older"); this.older.hidden = true;
    this.olderButton = kit.button(this.older, { label: t("Show {count} older resolved threads", { count: 0 }), icon: "history", variant: "quiet", size: "small", onClick: () => this.showOlder() });
    this.olderLabel = this.olderButton.querySelector(".orbit-ui-btn-label");
    this.olderError = node(this.older, "p", "orbit-discussion-error"); this.olderError.setAttribute("role", "alert"); this.olderError.hidden = true;
    this.observer = this.win?.ResizeObserver ? new this.win.ResizeObserver(entries => {
      if (Array.isArray(entries)) {
        for (const entry of entries) {
          const id = this.elToId.get(entry.target);
          if (!id) continue;
          const h = entry.borderBoxSize?.[0]?.blockSize ?? entry.contentRect?.height;
          if (Number.isFinite(h) && h > 0) { this.cachedHeights.set(id, h); this.dirtyHeights.delete(id); }
          else this.dirtyHeights.add(id);
        }
      }
      this.schedule();
    }) : null;
    this.listen(scroller, "pointermove", event => this.pointerMoved(event), { passive: true });
    this.listen(scroller, "pointerleave", () => { this.pointer.inside = false; this.track(); }, { passive: true });
    this.listen(scroller, "pointerdown", () => this.clear("hot"), { capture: true, passive: true });
    this.listen(scroller, "scroll", () => this.scrolled(), { passive: true });
    adapter.init?.(this);
    plugin.rails?.add(this);
  }
  get shown() { return this.alive && (this.mode === "wide" || this.mode === "reserve"); }
  get foldable() { return this.plugin.settings?.marginAutoFold !== false; }
  get isFolded() { return this.foldable && !this.unfolded; }
  get markersShown() { return pageButtons().buttonsShown({ mode: this.mode, folded: this.isFolded, handedOff: this.handedOff }); }
  get hasContent() { return Boolean(this.draft) || this.topics.length > 0 || this.openCount > 0 || this.coldCount > 0; }
  get followsText() { return this.items.length > 0 || this.changeCount > 0; }
  get thawing() { return Boolean(this.path) && Boolean(this.plugin.thawingThreads?.(this.path)); }
  contains(el) { return Boolean(el) && this.adapter.scroller.contains(el); }
  observe(el) { try { this.observer?.observe(el); } catch {} }
  unobserve(el) { try { this.observer?.unobserve(el); } catch {} }
  invalidateHeight(id) { if (id) this.dirtyHeights.add(id); }
  listen(target, type, callback, options) { target?.addEventListener?.(type, callback, options); this.listeners.push(() => target?.removeEventListener?.(type, callback, options)); }
  defer(callback) { this.win?.setTimeout(() => { if (this.alive) callback(); }, 0); }
  later(ms, callback) { return this.win?.setTimeout ? this.win.setTimeout(() => { if (this.alive) callback(); }, ms) : null; }
  clear(name) { if (this.timers[name] != null) this.win?.clearTimeout?.(this.timers[name]); this.timers[name] = null; }
  schedule() { if (this.alive) this.adapter.request(this); }
  requestSync() {
    if (!this.alive || this.syncFrame !== null) return;
    this.syncFrame = nextFrame(this.win, () => { this.syncFrame = null; this.sync(); });
  }
  sync() {
    if (!this.alive) return;
    const plugin = this.plugin, path = this.path = this.adapter.path(), showResolved = Boolean(plugin.settings?.showResolved);
    const commentable = typeof this.adapter.commentable === "function" ? this.adapter.commentable() : true, api = commentable ? plugin.provider() : null;
    this.commentable = commentable;
    if (this.draft && !this.draftBelongs(path)) this.cancelDraft(false);
    let topics = [];
    try { topics = api && path ? api.comments.query({ path }).filter(topic => topic.kind === "document") : []; } catch { topics = []; }
    const pending = topic => { try { return api?.comments?.pendingUndo?.((topic.comments || []).map(record => record.id)) || null; } catch { return null; } };
    const live = topic => (topic.comments || []).some(record => !record.values.deleted);
    const undo = new Map(), listed = new Set(topics.map(topic => topic.id));
    topics = topics.filter(topic => { if (live(topic)) return true; const found = pending(topic); if (found) undo.set(topic.id, { ...found, gone: true }); return Boolean(found); });
    for (const [id, card] of this.cards) {
      const found = !listed.has(id) && card.topic ? pending(card.topic) : null;
      if (found) { undo.set(id, { ...found, gone: true }); topics.push(card.topic); }
    }
    const open = topics.filter(topic => !topic.resolved && !undo.get(topic.id)?.gone), attention = open.filter(topic => passageState(topic)).length;
    const boardReady = typeof plugin.hasBoard === "function" ? plugin.hasBoard() : true;
    this.openCount = open.length;
    this.syncHeader({ open: open.length, attention, boardReady, ready: Boolean(api), showResolved });
    this.syncChanges(path);
    this.coldCount = showResolved ? plugin.coldThreads?.(path) || 0 : 0;
    this.syncOlder();
    this.topics = topics.filter(topic => (showResolved || !topic.resolved) && ["attached", "pending", "detached", "ambiguous"].includes(topic.source?.status));
    const members = this.topics.length ? discussion().memberList(api) : [], keep = new Set();
    for (const topic of this.topics) {
      keep.add(topic.id);
      let card = this.cards.get(topic.id);
      if (!card) { card = new NoteCard(this, topic.id); this.cards.set(topic.id, card); }
      card.update(topic, api, members, undo.get(topic.id) || null);
      if (topic.source?.status === "attached" && Number.isInteger(topic.source.line)) this.lines.set(topic.id, topic.source.line);
    }
    for (const [id, card] of this.cards) if (!keep.has(id)) { card.destroy(); this.cards.delete(id); if (this.activeId === id) this.activeId = ""; }
    if (this.topics.some(topic => topic.record?.values.anchor?.kind === "range")) this.adapter.revive?.(this);
    if (this.draft?.settling && this.cards.has(this.draft.settling.id)) this.finishDraft(this.draft);
    this.applyState();
    if (this.pendingActive && this.cards.has(this.pendingActive)) { const id = this.pendingActive; this.pendingActive = ""; if (this.activate(id)) { this.plugin.railChanged?.(); return; } }
    this.place();
    this.plugin.railChanged?.();
  }
  syncHeader({ open, attention, boardReady, ready, showResolved }) {
    const lang = language(), labels = `${lang}|${open}|${attention}|${boardReady}|${ready}|${this.commentable !== false}`;
    if (labels !== this.labels) {
      this.labels = labels;
      writeText(this.titleText, t("Comments")); writeText(this.count, String(open)); this.count.hidden = !open;
      this.attention.hidden = !attention; setLabel(this.attention, t("{count} need attention", { count: attention }));
      for (const item of this.filter.el.querySelectorAll("button[data-id]")) { const label = item.querySelector(".orbit-ui-segmented-label"); if (label) writeText(label, t(item.dataset.id === "all" ? "All" : "Unresolved")); }
      writeAttribute(this.filter.el, "aria-label", t("Filter")); this.add.disabled = !ready;
      relabel(this.add, this.commentable === false ? "Comments are not available for this note: it is outside the shared workspace." : "Comment on the selection or the whole document");
      this.board.disabled = !boardReady; writeAttribute(this.board, "aria-disabled", String(!boardReady));
      relabel(this.board, boardReady ? "Show all comments on the Board" : "Enable Orbit Board to see all comments.");
      this.board.hidden = edition()?.board === false;
      writeAttribute(this.el, "aria-label", t("Comments"));
      writeText(this.chipCount, open ? String(open) : "");
      this.chip.dataset.tone = attention ? "orange" : open ? "accent" : "gray"; writeAttribute(this.chip, "aria-label", t("Show comments ({count})", { count: open }));
    }
    const filter = showResolved ? "all" : "unresolved";
    if (this.filterValue !== filter) { this.filterValue = filter; this.filter.set(filter); }
  }
  syncOlder() {
    if (!this.coldCount && !this.thawing) this.olderError.hidden = true;
    if (this.olderLabel) writeText(this.olderLabel, t("Show {count} older resolved threads", { count: this.coldCount }));
    const work = this.thawing ? this.plugin.thawingThreads(this.path) : null;
    if (!work || this.olderWork === work) return;
    this.olderWork = work;
    const path = this.path;
    void busy().runBusy(this.olderButton, () => work).then(() => { if (this.alive && this.path === path) this.olderError.hidden = true; }, error => {
      if (!this.alive || this.path !== path) return;
      this.olderError.textContent = timedOut(error) ? t("Loading took too long.") : t(error?.message || "The action failed. Refresh and try again.");
      this.olderError.hidden = false;
    }).finally(() => { if (this.olderWork === work) this.olderWork = null; if (this.alive) this.requestSync(); });
  }
  draftBelongs(path) {
    const capture = this.draft?.capture;
    if (!capture) return false;
    if (capture.anchor.path === path) return true;
    const file = this.adapter.source?.()?.file;
    return Boolean(capture.file) && capture.file === file && file.path === path;
  }
  syncChanges(path = this.path) {
    const info = path ? this.plugin.changesOf?.(path) : null, count = info?.others?.length || 0, since = count ? this.plugin.changesSince?.(path) ?? 0 : 0;
    const unseen = count > 0 && info.others.some(change => Date.parse(change.at) > since);
    this.changeCount = count; this.changesUnseen = unseen;
    const text = unseen ? t(wordingOf("history-unseen", this.plugin?.adapter || undefined)) : t("Edit history of this note");
    for (const button of [this.changes, this.changesTool]) { button.setAttribute("aria-label", text); button.classList.toggle("has-unseen", unseen); }
    this.changesTool.hidden = this.plugin?.historyShown === false;
  }
  get notePath() { return this.path || this.adapter?.path?.() || ""; }
  openChanges() { const path = this.notePath; if (path) void this.plugin.run(() => this.plugin.openNoteChanges(path)); }
  place() {
    if (!this.alive) return;
    const { scroller } = this.adapter;
    if (this.el.parentNode !== scroller && scroller.isConnected) scroller.appendChild(this.el);
    const items = [];
    for (const topic of this.topics) {
      const card = this.cards.get(topic.id); if (!card) continue;
      const ref = card.document ? null : this.adapter.ref(topic, this);
      const fixed = ref == null && card.ghost && Number.isFinite(card.lastTop) ? card.lastTop : null;
      if (!card.document && ref == null && fixed === null) { card.el.hidden = true; continue; }
      items.push({ id: topic.id, el: card.el, document: card.document, created: card.created, ref, fixed });
    }
    if (this.draft) items.push({ id: DRAFT, el: this.draft.el, document: this.draft.document, created: "", ref: this.draft.document ? null : this.adapter.draftRef() });
    this.items = items; this.schedule();
  }
  inset(scroller) { try { return parseFloat(this.win?.getComputedStyle?.(scroller).paddingTop) || 0; } catch { return 0; } }
  read() {
    if (!this.alive || !this.el.isConnected) return null;
    const { scroller } = this.adapter, box = scroller.getBoundingClientRect();
    if (!box.width || !scroller.clientWidth) return { hidden: true };
    const [sx, sy] = this.adapter.scale(), inset = this.inset(scroller);
    const toY = y => (y - box.top) / sy + scroller.scrollTop, toX = x => (x - box.left) / sx + scroller.scrollLeft;
    const content = this.adapter.content()?.getBoundingClientRect(), extent = this.adapter.extent()?.getBoundingClientRect();
    const tops = this.adapter.anchors(this.items, toY);
    const cap = this.cap.getBoundingClientRect();
    for (const item of this.items) if (item.fixed != null && !tops.has(item.id)) tops.set(item.id, item.fixed);
    const mark = this.pendingGlide ? this.markPlace(this.pendingGlide.keep, tops, scroller) : null;
    const drift = !this.pendingGlide && this.glide?.mark ? this.driftOf(this.glide.mark, tops, scroller) : 0;
    return { mark, drift, width: scroller.clientWidth, frame: Math.round(box.width / (sx || 1)), contentRight: content ? toX(content.right) : 0, extentRight: extent ? toX(extent.right) : 0, bottom: extent ? toY(extent.bottom) : 0,
      readable: Boolean(this.adapter.root?.classList.contains("is-readable-line-width")), header: (this.header.offsetHeight || 0) + inset,
      headerHeight: this.header.offsetHeight || 0, chip: this.chip.offsetHeight || 0, older: this.older.offsetHeight || 0, inset, scrollTop: scroller.scrollTop, scrollLeft: scroller.scrollLeft,
      box: { left: box.left, top: box.top, right: box.left + scroller.clientWidth * sx, bottom: box.top + scroller.clientHeight * sy, sx, sy, capTop: cap.top },
      tops, heights: new Map(this.items.map(item => {
        let h = !this.dirtyHeights.has(item.id) ? this.cachedHeights.get(item.id) : 0;
        if (!(h > 0)) {
          h = item.el.offsetHeight || 0;
          if (h > 0) { this.cachedHeights.set(item.id, h); this.dirtyHeights.delete(item.id); }
        }
        return [item.id, h];
      })) };
  }
  write(m) {
    if (!m || m.hidden || !this.alive) return false;
    const width = this.plugin.settings?.marginWidth || 280, fold = this.foldable, key = `${m.frame ?? m.width}|${width}|${m.readable}|${fold}`;
    if (this.mode === "reserve" && key !== this.modeKey) { this.reserve(false); this.mode = ""; return true; }
    if (this.mode !== "reserve") {
      const room = m.width - m.contentRight >= width + 2 * GUTTER;
      const mode = room ? "wide" : m.width >= COMPACT_BELOW && this.adapter.root ? "reserve" : "compact";
      if (mode !== this.mode) { this.setMode(mode, key, width); if (mode === "reserve") return true; }
    }
    const markers = this.markersShown, stacked = markers && !this.chip.hidden && !this.changes.hidden;
    const chip = markers && !this.chip.hidden ? (m.chip || 22) + (stacked ? MARKER + 4 : 0) : markers && !this.changes.hidden ? MARKER : 0;
    this.gutter(markers ? Math.max(0, MARKER + 8 - (m.width - (m.extentRight || m.contentRight))) : 0);
    const left = markers ? m.width - MARKER - 4 : this.mode === "wide" ? m.contentRight + Math.min(48, Math.max(GUTTER, (m.width - m.contentRight - width) / 2)) : m.width - width - GUTTER;
    if (this.pendingGlide) {
      const glide = this.pendingGlide; this.pendingGlide = null;
      if (this.mode === "reserve") { this.startGlide(glide.open, m.mark); return true; }
    }
    const ending = Boolean(this.glide);
    if (ending && Math.abs(m.drift) >= 0.5) this.adapter.scroller.scrollTop += m.drift;
    const railLeft = Math.max(0, Math.round(left)), railWidth = markers ? MARKER : width;
    const applied = this.appliedStyles;
    const leftPx = `${railLeft}px`, widthPx = `${railWidth}px`;
    if (applied.railLeft !== leftPx) { applied.railLeft = leftPx; this.el.style.left = leftPx; }
    if (applied.railWidth !== widthPx) { applied.railWidth = widthPx; this.el.style.width = widthPx; }
    const capTop = this.mode === "compact" ? `${Math.round(m.inset)}px` : "0px";
    if (applied.chipTop !== capTop) { applied.chipTop = capTop; this.chip.style.top = capTop; }
    const changesTop = stacked ? `${Math.round(m.inset + (m.chip || 22) + 4)}px` : capTop;
    if (applied.changesTop !== changesTop) { applied.changesTop = changesTop; this.changes.style.top = changesTop; }
    const cluster = markers && (!this.chip.hidden || !this.changes.hidden) ? MARKER : 0;
    const barEnd = cluster ? cluster + 4 : 0, barRight = railLeft + railWidth - barEnd, barLeft = markers ? barRight - width : railLeft;
    const barW = `${width}px`, barE = `${barEnd}px`;
    if (applied.barWidth !== barW) { applied.barWidth = barW; this.el.style.setProperty("--orbit-comments-bar-width", barW); }
    if (applied.barEnd !== barE) { applied.barEnd = barE; this.el.style.setProperty("--orbit-comments-bar-end", barE); }
    const placed = layoutNotes(this.items.filter(item => m.tops.has(item.id)).map(item => ({ id: item.id, anchor: m.tops.get(item.id), height: m.heights.get(item.id) || (markers ? MARKER : ESTIMATE), document: item.document, created: item.created })),
      { activeId: markers ? "" : this.draft ? DRAFT : this.activeId, gap: markers ? 2 : GAP, top: markers ? (chip ? m.inset + chip + 6 : 0) : m.header + GAP });
    const tops = new Map(placed.map(note => [note.id, note]));
    let bottom = m.bottom, revealedHeight = false;
    for (const item of this.items) {
      const note = tops.get(item.id), wasHidden = item.el.hidden; item.el.hidden = !note;
      if (note) {
        if (wasHidden && !(m.heights.get(item.id) > 0)) { this.dirtyHeights.add(item.id); revealedHeight = true; }
        const noteTop = `${Math.round(note.top)}px`;
        if (applied.cardTops.get(item.el) !== noteTop) { applied.cardTops.set(item.el, noteTop); item.el.style.setProperty("--orbit-comments-note-top", noteTop); }
        const placedCard = this.cards.get(item.id) || (item.id === DRAFT ? this.draft : null);
        if (placedCard) placedCard.placedTop = Math.round(note.top);
        bottom = Math.max(bottom, note.top + note.height + GAP);
      }
      const card = this.cards.get(item.id);
      if (card && m.tops.has(item.id)) card.lastTop = m.tops.get(item.id);
    }
    if (revealedHeight && !this.observer) this.schedule();
    this.older.hidden = markers || !(this.coldCount > 0 || this.thawing);
    if (!this.older.hidden) {
      const top = placed.reduce((end, note) => Math.max(end, note.top + note.height + GAP), m.header + GAP);
      const olderTop = `${Math.round(top)}px`;
      if (applied.olderTop !== olderTop) { applied.olderTop = olderTop; this.older.style.setProperty("--orbit-comments-older-top", olderTop); }
      bottom = Math.max(bottom, top + (m.older || 30) + GAP);
    }
    const railHeight = `${Math.ceil(Math.max(0, bottom))}px`;
    if (applied.railHeight !== railHeight) { applied.railHeight = railHeight; this.el.style.height = railHeight; }
    this.scrollTop = m.scrollTop;
    const clientX = x => m.box.left + (x - m.scrollLeft) * m.box.sx;
    this.geometry = { ...m.box, railLeft, railWidth, scrollLeft: m.scrollLeft, inset: m.inset, headerHeight: m.headerHeight,
      bar: { left: clientX(barLeft), right: clientX(barRight), top: m.box.capTop, bottom: m.box.capTop + m.headerHeight * m.box.sy } };
    if (this.draft?.wantsFocus && tops.has(DRAFT)) { const draft = this.draft; draft.wantsFocus = false; this.defer(() => { if (this.draft === draft) draft.editor.focus(); }); }
    if (ending) this.endGlide();
    this.plugin.railChanged?.();
    return false;
  }
  setMode(mode, key, width) {
    const shown = this.shown;
    this.mode = mode; this.modeKey = key; this.reserve(mode === "reserve", width);
    this.el.classList.toggle("is-compact", mode === "compact");
    if (mode === "compact") {
      for (const card of this.cards.values()) card.expand(false);
      this.activeId = ""; this.unfolded = false;
      if (this.draft) this.defer(() => this.draftToPopover());
    }
    this.applyState();
    if (shown !== this.shown) this.defer(() => this.plugin.syncBubbles?.());
  }
  gutter(px) {
    const root = this.adapter.root, value = px > 0 ? `${Math.ceil(px)}px` : "";
    if (!root || this.appliedStyles.gutter === value) return;
    this.appliedStyles.gutter = value;
    root.classList.toggle("orbit-comments-gutter", Boolean(value));
    if (value) root.style.setProperty("--orbit-comments-gutter", value); else root.style.removeProperty("--orbit-comments-gutter");
  }
  reserve(on, width = 0) {
    const root = this.adapter.root; if (!root) return;
    on = on && !(this.handedOff && !this.foldable);
    const glide = on && this.foldable;
    root.classList.toggle("orbit-comments-reserve", on && !glide);
    root.classList.toggle("orbit-comments-glide", glide);
    if (on) root.style.setProperty("--orbit-comments-reserve", `${width + 2 * GUTTER}px`); else root.style.removeProperty("--orbit-comments-reserve");
    if (glide) this.glideTo(this.unfolded ? 1 : 0);
    else root.style.removeProperty("--orbit-comments-glide");
  }
  glideTo(value) {
    const root = this.adapter.root; if (!root) return;
    root.style.setProperty("--orbit-comments-glide", String(this.handedOff ? 0 : value));
  }
  startGlide(open, mark) {
    this.glideTo(open ? 1 : 0);
    if (!this.glide) this.plugin.pauseMarks = (this.plugin.pauseMarks || 0) + 1;
    this.glide = { mark };
    this.el.classList.add("is-gliding");
    if (mark) this.adapter.holdAnchor?.(true);
  }
  endGlide() {
    if (!this.glide) return;
    const after = this.afterGlide; this.afterGlide = null;
    this.glide = null; this.adapter.holdAnchor?.(false); this.el.classList.remove("is-gliding");
    this.plugin.pauseMarks = Math.max(0, (this.plugin.pauseMarks || 0) - 1);
    if (!this.plugin.pauseMarks) for (const redraw of this.plugin.readingRefresh || []) redraw();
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
    if (mark.topic) return tops.has(mark.topic) ? tops.get(mark.topic) - scroller.scrollTop - mark.y : 0;
    return this.adapter.drift?.(mark) || 0;
  }
  applyState() {
    if (!this.alive) return;
    if (!this.foldable) { this.cursorTopic = ""; this.clear("hot"); this.clear("fold"); }
    const foldable = this.foldable && this.shown, folded = foldable && !this.unfolded;
    this.el.classList.toggle("is-foldable", foldable); this.el.classList.toggle("is-folded", folded);
    writeAttribute(this.chip, "aria-expanded", String(foldable && !folded));
    this.chip.hidden = !this.markersShown;
    this.changes.hidden = !this.markersShown;
    if (!this.barAvailable) this.setHeader(false);
    const buttons = this.foldable && this.markersShown;
    for (const card of this.cards.values()) { if (buttons) card.el.setAttribute("role", "button"); else card.el.removeAttribute("role"); }
  }
  setOpen(open, { keep = "top" } = {}) {
    open = Boolean(open);
    if (!this.foldable || open === this.unfolded || (open && this.handedOff)) { this.applyState(); return; }
    this.unfolded = open; this.clear("hot"); this.clear("fold");
    this.setHeader(false); this.pointer.moved = false;
    if (this.geometry) this.geometry = { ...this.geometry, railWidth: 0, bar: null };
    if (!open) { for (const card of this.cards.values()) { card.expand(false); card.el.classList.remove("is-active"); } this.activeId = ""; }
    if (this.mode === "reserve" && this.adapter.root) this.pendingGlide = { open, keep };
    this.applyState(); this.place();
    if (open) this.track();
  }
  unfold() { if (!this.alive || !this.shown || !this.foldable || this.handedOff) return false; this.setOpen(true); return true; }
  setHandedOff(on) {
    on = Boolean(on);
    if (!this.alive || this.handedOff === on) return;
    if (on) {
      this.reopenAfterHandOff = this.unfolded || Boolean(this.draft);
      if (this.unfolded) { this.unfolded = false; this.clear("hot"); this.clear("fold"); this.setHeader(false); for (const card of this.cards.values()) { card.expand(false); card.el.classList.remove("is-active"); } this.activeId = ""; }
    }
    this.handedOff = on;
    this.el.classList.toggle("is-handed-off", on);
    if (this.mode === "reserve") this.reserve(true, this.plugin.settings?.marginWidth || 280);
    if (!on && this.reopenAfterHandOff && this.foldable && this.shown) { this.reopenAfterHandOff = false; this.unfolded = true; this.reserve(this.mode === "reserve", this.plugin.settings?.marginWidth || 280); }
    this.applyState(); this.place();
  }
  fold({ focusText = false } = {}) {
    if (!this.alive || !this.shown || !this.foldable || !this.unfolded || this.holds({ keyboard: true })) return false;
    const inside = this.el.contains(this.doc.activeElement);
    this.setOpen(false, { keep: "caret" });
    if (focusText && inside) { this.adapter.focus?.(); if (this.el.contains(this.doc.activeElement)) this.doc.activeElement.blur?.(); }
    return true;
  }
  toggle() {
    if (!this.alive) return;
    if (!this.shown) { if (this.cursorTopic) this.popover(this.cursorTopic); return; }
    if (this.el.contains(this.doc.activeElement)) { if (!this.fold({ focusText: true }) && !this.foldable) this.adapter.focus?.(); return; }
    this.unfold(); this.focusInside();
  }
  focusInside() {
    const g = this.geometry, top = this.scrollTop || 0, bottom = top + (g ? g.bottom - g.top : Infinity);
    const visible = card => Boolean(card) && !card.el.hidden && card.el.isConnected, active = this.cards.get(this.activeId), cursor = this.cards.get(this.cursorTopic);
    const inView = [...this.cards.values()].filter(visible).map(card => [card, card.placedTop || 0]).filter(([, y]) => y >= top && y < bottom).sort((a, b) => a[1] - b[1]);
    const target = visible(active) && active.expanded ? active.fold : visible(cursor) ? cursor.el : inView[0]?.[0].el || (this.add.disabled ? this.board : this.add);
    target.focus?.({ preventScroll: true });
  }
  noteFocused(el) { if (this.isFolded && this.shown && el.matches?.(":focus-visible")) this.setOpen(true); }
  holds({ keyboard = false } = {}) {
    if (this.draft || this.thawing || (this.plugin.reattaching && this.cards.has(this.plugin.reattaching.id))) return true;
    for (const card of this.cards.values()) if (card.pending || (card.expanded && card.thread.querySelector(IN_USE))) return true;
    if (this.doc.body?.querySelector?.(":scope > .menu")) return true;
    if (keyboard) return false;
    const active = this.doc.activeElement;
    if (active && this.el.contains(active) && (active.matches?.(":focus-visible") || active.closest?.(".orbit-live-editor"))) return true;
    return Boolean(this.list.matches?.(":hover"));
  }
  cursorAt(id) {
    if (this.alive && this.handedOff) {
      const topic = String(id || "");
      if (topic && topic !== this.cursorTopic) this.plugin.sidebarFocus?.(this.path, topic);
      this.cursorTopic = topic;
      return;
    }
    id = this.alive && this.foldable ? String(id || "") : "";
    if (id === this.cursorTopic) return;
    this.cursorTopic = id;
    this.clear("cursor");
    if (!id) { this.scheduleFold(); return; }
    if (this.shown) this.timers.cursor = this.later(CURSOR_REST_MS, () => { this.timers.cursor = null; if (this.cursorTopic === id && this.cards.has(id)) this.activate(id, { keep: "caret" }); });
  }
  textClick() { if (this.foldable && this.shown && this.unfolded && !this.glide && !this.holds()) this.setOpen(false, { keep: "caret" }); }
  pointerMoved(event) {
    const p = this.pointer;
    if (event.clientX !== p.x || event.clientY !== p.y) p.moved = true;
    p.x = event.clientX; p.y = event.clientY; p.buttons = event.buttons || 0; p.inside = true;
    if (!this.shown || this.pointerFrame !== null) return;
    this.pointerFrame = nextFrame(this.win, () => { this.pointerFrame = null; this.track(); });
  }
  near() {
    const g = this.geometry, p = this.pointer;
    if (!g || !p.inside || p.x < g.left || p.x > g.right || p.y < g.top || p.y > g.bottom) return { hot: false, over: false, band: false };
    const left = g.left + (g.railLeft - g.scrollLeft) * (g.sx || 1), b = g.bar;
    const onBar = Boolean(b) && this.headerShown && p.x >= b.left && p.x <= b.right && p.y >= b.top && p.y <= b.bottom;
    const edge = p.x >= g.right - HOT_ZONE, buttons = edge && this.markersShown && pageButtons().nearButtons(p, [this.chip, this.changes].filter(button => !button.hidden).map(button => button.getBoundingClientRect?.()));
    const hot = edge && !onBar && pageButtons().edgeUnfolds({ foldable: this.foldable, handedOff: this.handedOff, gliding: Boolean(this.glide), nearButtons: buttons });
    const band = Boolean(b) && p.x >= b.left - BAR_BAND && p.x <= b.right + BAR_BAND && p.y <= b.bottom + BAR_BAND && (onBar || !(this.isFolded && edge));
    return { hot, over: !this.markersShown && p.x >= left && p.x <= left + g.railWidth * (g.sx || 1), band };
  }
  track() {
    if (!this.alive) return;
    if (!this.shown) { this.clear("hot"); this.setHeader(false); return; }
    const near = this.near();
    if (!this.foldable || this.glide || this.handedOff) this.clear("hot");
    else if (!this.unfolded) {
      if (!near.hot || this.pointer.buttons || !this.hasContent) this.clear("hot");
      else if (this.timers.hot == null) this.timers.hot = this.later(HOT_DELAY, () => { this.timers.hot = null; if (!this.unfolded && !this.glide && this.near().hot && !this.pointer.buttons) this.setOpen(true); });
    } else if (near.hot || near.over) this.clear("fold"); else this.scheduleFold();
    this.updateHeader(near);
  }
  scheduleFold(delay = FOLD_DELAY) {
    if (!this.alive || !this.foldable || !this.unfolded || this.timers.fold != null) return;
    this.timers.fold = this.later(delay, () => { this.timers.fold = null; this.tryFold(); });
  }
  tryFold() {
    if (!this.alive || !this.foldable || !this.unfolded || !this.shown) return;
    const near = this.near();
    if (near.hot || near.over) return;
    if (this.glide || this.cursorTopic || this.holds()) { this.scheduleFold(); return; }
    this.setOpen(false);
  }
  get headerShown() { return this.el.classList.contains("is-header-shown"); }
  setHeader(on) { if (!on) this.clear("bar"); this.el.classList.toggle("is-header-shown", Boolean(on)); }
  get barAvailable() { return this.shown && !this.handedOff && Boolean(this.geometry?.bar) && !this.glide && !this.pendingGlide && (!this.isFolded || !this.chip.hidden || !this.changes.hidden); }
  updateHeader(near = this.near()) {
    if (!this.barAvailable) { this.setHeader(false); return; }
    const shown = this.headerShown;
    if (near.band || (shown && this.header.matches?.(":hover"))) {
      if (!shown && !this.pointer.moved) return;
      const wait = SCROLL_QUIET - (Date.now() - this.scrolledAt);
      if (!shown && wait > 0) { if (this.timers.bar == null) this.timers.bar = this.later(wait + 16, () => { this.timers.bar = null; this.updateHeader(); }); return; }
      this.clear("bar"); this.setHeader(true); return;
    }
    if (!shown) { this.clear("bar"); return; }
    if (this.timers.bar == null) this.timers.bar = this.later(BAR_HIDE, () => {
      this.timers.bar = null;
      if (!this.near().band && !this.header.matches?.(":hover")) this.setHeader(false);
    });
  }
  scrolled() {
    this.scrolledAt = Date.now(); this.pointer.moved = false;
    try { this.scrollTop = this.adapter.scroller.scrollTop; } catch { this.scrollTop = 0; }
    if (this.timers.scroll == null) { this.el.classList.add("is-scrolling"); this.timers.scroll = this.later(SCROLL_QUIET, () => this.scrollSettled()); }
    this.setHeader(false);
  }
  scrollSettled() {
    const wait = SCROLL_QUIET - (Date.now() - this.scrolledAt);
    if (wait > 0) { this.timers.scroll = this.later(wait, () => this.scrollSettled()); return; }
    this.timers.scroll = null; this.el.classList.remove("is-scrolling");
  }
  activate(id, { focus = false, keep = null } = {}) {
    if (this.handedOff) return Boolean(this.plugin.sidebarFocus?.(this.path, id));
    const card = this.cards.get(id);
    if (!this.shown || !card || card.el.hidden && !this.items.some(item => item.id === id)) return false;
    if (this.isFolded) this.setOpen(true, { keep: keep || { topic: id } });
    for (const [other, entry] of this.cards) if (other !== id) entry.expand(false);
    this.activeId = id;
    for (const entry of this.cards.values()) entry.el.classList.toggle("is-active", entry.id === id);
    const expand = () => { if (this.alive && this.activeId === id && this.cards.get(id) === card) { card.expand(true, { focus }); this.place(); } };
    if (this.pendingGlide || this.glide) { this.afterGlide = expand; this.place(); } else expand();
    return true;
  }
  collapse(id, { focus = false } = {}) {
    const card = this.cards.get(id); if (!card || !this.alive) return;
    card.expand(false); card.el.classList.remove("is-active");
    if (this.activeId === id) this.activeId = "";
    this.place();
    if (focus && card.el.isConnected) card.el.focus({ preventScroll: true });
  }
  hover(id, on) { try { this.adapter.highlight(on ? id : ""); } catch {} }
  highlight(ids) {
    const key = ids.join(" ");
    if (key === this.highlighted) return;
    this.highlighted = key;
    for (const [id, card] of this.cards) card.el.classList.toggle("is-hovered", ids.includes(id));
  }
  compose(capture, ref) {
    if (!this.shown) return false;
    if (this.isFolded) this.setOpen(true, { keep: "caret" });
    this.cancelDraft(false);
    for (const card of this.cards.values()) { card.expand(false); card.el.classList.remove("is-active"); }
    this.activeId = ""; this.adapter.setDraft(ref);
    this.draft = new DraftCard(this, capture);
    this.place();
    return true;
  }
  cancelDraft(focusSource = true) {
    const draft = this.draft; if (!draft) return;
    this.draft = null; draft.destroy(); this.adapter.setDraft(null); this.place();
    if (focusSource) this.adapter.focus?.();
  }
  posted(draft, result) {
    const key = draft.draftKey || (typeof this.plugin.composeDraftKey === "function" ? this.plugin.composeDraftKey(draft.capture.anchor) : draft.capture.anchor.path);
    this.plugin.composeDrafts?.delete(key);
    if (!result?.id) { this.finishDraft(draft); this.requestSync(); return; }
    this.adapter.provisional?.(result.id, draft.capture.anchor, this);
    this.pendingActive = result.id;
    draft.settle(result.id);
    this.requestSync();
  }
  finishDraft(draft) {
    if (this.draft !== draft) return;
    this.draft = null; draft.destroy(); this.adapter.setDraft(null); this.place();
  }
  draftToPopover() {
    const draft = this.draft; if (!draft || this.shown || draft.busy) return;
    const capture = draft.capture, anchor = this.adapter.scroller;
    this.draft = null; draft.destroy(); this.adapter.setDraft(null); this.place();
    void this.plugin.run(async () => { this.plugin.popover.compose(capture, anchor); });
  }
  popover(topicId) { const card = this.cards.get(topicId); void this.plugin.run(async () => { this.plugin.showThread(topicId, { anchor: card?.el?.isConnected ? card.el : null }); }); }
  showLost() {
    const topic = this.topics.find(item => passageState(item) && !item.resolved);
    if (!topic) return;
    if (this.shown) { this.unfold(); this.activate(topic.id, { focus: true }); } else this.popover(topic.id);
  }
  showOlder() {
    if (!this.path || !this.alive || this.thawing) return;
    this.olderError.hidden = true;
    void Promise.resolve(this.plugin.thawThreads(this.path)).catch(() => {});
    this.syncOlder(); this.requestSync();
  }
  undo(card) {
    const entry = card.pending;
    if (!entry || !this.alive) return;
    card.failure = "";
    void busy().runBusy(card.undoButton, async () => {
      const api = this.plugin.provider();
      if (typeof api?.comments?.undo !== "function") throw new Error("Undo is unavailable.");
      await api.comments.undo(entry.id);
    }).catch(() => { card.failure = t("The action failed. Refresh and try again."); }).finally(() => {
      if (!this.alive) return;
      writeText(card.undoError, card.failure); card.undoError.hidden = !card.failure; this.requestSync();
    });
  }
  destroy() {
    if (!this.alive) return;
    this.alive = false;
    for (const name of ["syncFrame", "frame", "pointerFrame"]) { const cancel = this[name]; this[name] = null; if (typeof cancel === "function") cancel(); }
    if (this.glide) { this.glide = null; this.adapter.holdAnchor?.(false); this.plugin.pauseMarks = Math.max(0, (this.plugin.pauseMarks || 0) - 1); }
    this.afterGlide = null;
    for (const name of Object.keys(this.timers)) this.clear(name);
    for (const off of this.listeners.splice(0)) off();
    this.observer?.disconnect();
    this.draft?.destroy(); this.draft = null;
    for (const card of this.cards.values()) card.destroy();
    this.cards.clear(); this.items = [];
    this.reserve(false); this.gutter(0); this.el.remove(); this.adapter.teardown?.();
    try { this.adapter.highlight(""); } catch {}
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
    ref: topic => {
      const range = cm.anchors.get(topic.id);
      if (range) return range.from;
      const line = topic.source?.lastLine, doc = view.state.doc;
      return Number.isInteger(line) ? doc.line(Math.min(doc.lines, line + 1)).from : null;
    },
    draftRef: () => cm.draftPos,
    setDraft: pos => { cm.draftPos = Number.isInteger(pos) ? pos : null; },
    anchors(items, toY) {
      const tops = new Map(), top = toY(view.documentTop), size = view.state.doc.length;
      for (const item of items) {
        if (item.document) tops.set(item.id, 0);
        else if (Number.isInteger(item.ref)) tops.set(item.id, top + view.lineBlockAt(Math.max(0, Math.min(item.ref, size))).top);
      }
      return tops;
    },
    request(rail) {
      const job = { key: rail, read: () => rail.read(), write: measured => { if (rail.write(measured)) view.requestMeasure(job); } };
      view.requestMeasure(job);
    },
    highlight: id => cm.hover(id),
    provisional: (id, anchor) => cm.provisional(id, anchor),
    mark(kind) {
      if (kind !== "caret") return null;
      const head = view.state.selection.main.head, at = view.coordsAtPos(head), box = view.scrollDOM.getBoundingClientRect();
      return at && at.top >= box.top && at.bottom <= box.bottom ? { pos: head, y: at.top - box.top } : null;
    },
    drift(mark) {
      const at = view.coordsAtPos(Math.min(mark.pos, view.state.doc.length));
      return at ? at.top - view.scrollDOM.getBoundingClientRect().top - mark.y : 0;
    },
    focus: () => { try { view.focus(); } catch {} },
    captureNew: () => {
      const source = cm.ctx?.source;
      if (!source?.editor) throw new Error("Open a Markdown source editor first.");
      return plugin.captureEditor(source.editor, source, true);
    },
  });
}

function sectionAt(sections, line) {
  let low = 0, high = sections.length - 1, found = null;
  while (low <= high) {
    const middle = (low + high) >> 1, entry = sections[middle];
    if (entry.info.lineStart <= line) { found = entry; low = middle + 1; } else high = middle - 1;
  }
  return found && line <= found.info.lineEnd && found.el.isConnected ? found : null;
}

function readingRail(plugin, markdownView, scroller) {
  const sizer = () => scroller.querySelector(".markdown-preview-sizer") || scroller;
  let draftRef = null, positioned = true;
  try { positioned = scroller.ownerDocument.defaultView?.getComputedStyle?.(scroller).position !== "static"; } catch {}
  if (!positioned) scroller.classList.add("orbit-comments-margin-host");
  const threadsAt = (rail, range) => require("./reading-selection").readingThreadsAt(plugin, markdownView.file?.path || "", range).map(item => ({ ...item, created: rail.cards.get(item.id)?.created }));
  return new MarginRail(plugin, {
    kind: "reading", scroller, root: scroller,
    init: rail => {
      rail.observe(scroller); if (sizer() !== scroller) rail.observe(sizer());
      const doc = scroller.ownerDocument, win = doc.defaultView;
      let frame = null;
      const caret = () => {
        frame = null;
        const selection = doc.getSelection?.(), range = selection?.rangeCount ? selection.getRangeAt(0) : null;
        if (!rail.alive || !range || !scroller.contains(range.startContainer) || rail.el.contains(range.startContainer)) return;
        rail.cursorAt(pickThread(threadsAt(rail, range)));
      };
      rail.listen(doc, "selectionchange", () => { if (frame === null) frame = nextFrame(win, caret); });
      rail.listen(scroller, "click", event => {
        if (event.target?.closest?.("a, button, input, textarea, select, label, .orbit-comments-margin")) return;
        const selection = doc.getSelection?.(), range = selection?.rangeCount ? selection.getRangeAt(0) : null;
        if (range && !range.collapsed) return;
        if (range && scroller.contains(range.startContainer) && threadsAt(rail, range).length) return;
        rail.textClick();
      });
      rail.listeners.push(() => { const cancel = frame; frame = null; if (typeof cancel === "function") cancel(); });
    },
    revive: rail => {
      if (rail.revived || plugin.readingSections?.get(markdownView.file?.path)?.size) return;
      rail.revived = true;
      try { markdownView.previewMode?.rerender?.(true); } catch {}
    },
    teardown: () => { if (!positioned) scroller.classList.remove("orbit-comments-margin-host"); },
    path: () => markdownView.file?.path || "", source: () => markdownView, commentable: () => Boolean(plugin.readingAllowed?.has(markdownView.file?.path)),
    content: sizer, extent: sizer, scale: () => [1, 1],
    ref: (topic, rail) => {
      const attached = topic.source?.status === "attached", line = attached ? topic.source.line : rail.lines.get(topic.id) ?? topic.source?.lastLine;
      return Number.isInteger(line) ? { line, from: attached ? topic.source.from : null } : null;
    },
    draftRef: () => draftRef,
    setDraft: ref => { draftRef = ref || null; },
    anchors(items, toY) {
      const tops = new Map(), file = markdownView.file, snapshot = plugin.sourceSnapshots?.get(file?.path);
      const sections = snapshot?.file === file ? plugin.renderedSections(file.path, scroller, snapshot) : [];
      for (const item of items) {
        if (item.document) { tops.set(item.id, 0); continue; }
        const element = item.ref?.element;
        if (element) { if (element.isConnected && scroller.contains(element)) tops.set(item.id, toY(element.getBoundingClientRect().top)); continue; }
        const section = Number.isInteger(item.ref?.line) && sectionAt(sections, item.ref.line);
        if (section) tops.set(item.id, toY(plugin.sectionTop(section, snapshot, item.ref.from) ?? section.el.getBoundingClientRect().top));
      }
      return tops;
    },
    request(rail) {
      if (rail.frame !== null || !rail.alive) return;
      rail.frame = nextFrame(rail.win, () => { rail.frame = null; for (let i = 0; i < 3 && rail.write(rail.read()); i++); });
    },
    highlight: id => {
      for (const line of scroller.ownerDocument.body?.querySelectorAll?.(".orbit-comment-reading-line") || []) line.classList.toggle("is-hovered", Boolean(id) && (line.dataset.orbitTopics || "").split(" ").includes(id));
    },
    provisional: (id, anchor, rail) => {
      const snapshot = plugin.sourceSnapshots?.get(anchor.path);
      if (anchor.kind === "range" && snapshot && typeof snapshot.text === "string") {
        rail.lines.set(id, lineAt(snapshot.text, Math.max(0, Math.min(anchor.from, snapshot.text.length))));
      }
    },
    focus: () => { try { scroller.focus?.({ preventScroll: true }); } catch {} },
    mark(kind) {
      const box = scroller.getBoundingClientRect(), doc = scroller.ownerDocument, inView = rect => rect && rect.height > 0 && rect.top >= box.top && rect.top <= box.bottom;
      if (kind === "caret") {
        const selection = doc.getSelection?.(), range = selection?.rangeCount ? selection.getRangeAt(0).cloneRange() : null;
        const rect = range && scroller.contains(range.startContainer) ? range.getClientRects?.()[0] || range.getBoundingClientRect() : null;
        if (inView(rect)) return { range, y: rect.top - box.top };
      }
      for (const block of sizer().children) { const rect = block.getBoundingClientRect(); if (rect.height > 0 && rect.bottom > box.top + 1) return { el: block, y: rect.top - box.top }; }
      return null;
    },
    drift(mark) {
      const rect = mark.range ? mark.range.getClientRects?.()[0] || mark.range.getBoundingClientRect() : mark.el?.isConnected ? mark.el.getBoundingClientRect() : null;
      return rect && rect.height > 0 ? rect.top - scroller.getBoundingClientRect().top - mark.y : 0;
    },
    holdAnchor: on => { scroller.style.overflowAnchor = on ? "none" : ""; },
    captureNew: () => plugin.captureDocument(markdownView),
  });
}
module.exports = { layoutNotes, pickThread, MarginRail, editorRail, readingRail };
