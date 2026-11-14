"use strict";
// Word/PDF-style sticky notes beside the text. One rail per main Markdown editor (the last child of
// its scrollDOM) or Reading view (inside .markdown-preview-view). Notes are absolutely positioned in
// that scroll container, so they scroll with the text and need no scroll handlers.
// With the device setting marginAutoFold (default) the rail folds to markers at the right edge while it is not in
// use, so the text keeps its centered column. It opens when the pointer rests near that edge, the cursor enters
// underlined text, a marker or the count chip is used, a comment starts, a note gets keyboard focus or the toggle
// command runs, and folds again once the pointer stays away (see holds() for what keeps it open). Where the open
// rail needs room (reserve mode), the text column glides aside and back while the reader's line stays in place.
// The header bar (title and count, 未解决/全部, new comment, Board, changes), the folded count chip and the changes
// button sit in one sticky, zero-height cap at the top of the rail, so they follow the view top while the text scrolls
// (the rail itself spans the whole document; before, only the open header was sticky, and the chip and changes button
// were absolute at the document top). Wherever the rail shows notes or markers (not in compact mode) the bar is hidden
// by default: it appears while the pointer moves in a band around its place at the top of the visible comment column
// (beside the chip on a folded rail, without opening it), overlays any note under it, hides shortly after the pointer
// leaves and at once on scroll, and stays while the pointer is on it or one of its controls has keyboard focus.
const { Component, setIcon } = require("obsidian");
const { liveMarkdown } = require("../../orbit-collab-core/comment-render");
const { createLiveEditor, SUBMIT_SHORTCUT } = require("../../orbit-collab-core/live-editor");
const { renderDiscussion, relativeTime, node, memberList, labelOf, conflicted, createdAt } = require("../../orbit-collab-core/discussion");
const { personColor } = require("../../orbit-collab-core/person-style");
const { t, language } = require("../../orbit-core/runtime/i18n");
const kit = require("../../orbit-collab-core/ui-kit");
const { lineAt } = require("../../orbit-collab-core/comment-anchor");
const { readingThreadsAt } = require("./reading-selection");

const GAP = 8, GUTTER = 16, COMPACT_BELOW = 640, MARKER = 24, ESTIMATE = 96, DRAFT = "orbit-comments-draft";
// Folding: the hot zone along the pane's right edge and how long the pointer rests there before the rail opens, how
// long the pointer stays away before it folds, how long after a scroll the header stays hidden, and how long notes
// slide in after the text column moved aside (the CSS animation).
const HOT_ZONE = 40, HOT_DELAY = 150, FOLD_DELAY = 1200, SCROLL_QUIET = 600, GLIDE_MS = 220;
// The header bar: the margin around its box that shows it, and how long it stays after the pointer left that band.
const BAR_BAND = 20, BAR_HIDE = 350;
const POST_ERRORS = ["Identity or view changed. Recapture the passage; your text is kept.", "Enter a comment first."];
// What is still in use inside an expanded note's thread: a reply or edit composer, a delete confirmation, an armed
// delete button or an undo row.
const IN_USE = ".orbit-discussion-editor:not([hidden]), .orbit-discussion-edit, .orbit-discussion-confirm, .orbit-discussion-undo, .is-armed";
// What a note says about its passage when it is not simply attached; anyone who may edit the note can give a lost
// thread a new passage (the re-select tool).
const PASSAGE_STATES = Object.freeze({ deleted: "The commented text was deleted.", ambiguous: "This passage appears more than once in the document.", detached: "The commented text was changed or removed." });
const passageState = topic => topic.record?.values.anchor?.kind !== "range" ? "" : topic.source?.status === "attached" ? (topic.source.deleted ? "deleted" : "")
  : ["ambiguous", "detached"].includes(topic.source?.status) ? topic.source.status : "";
// Icon-only buttons are the UI kit's small icon buttons, named by aria-label (Obsidian shows it as their tooltip).
function iconButton(parent, icon, label, callback, className = "") {
  const el = kit.iconButton(parent, { icon, label: t(label), size: "small", onClick: event => { event.preventDefault(); callback(event); } });
  if (className) el.classList.add(...className.split(/\s+/).filter(Boolean));
  return el;
}
function relabel(el, label) { el.setAttribute("aria-label", t(label)); }
// A kit button's visible label (ui-kit.js keeps it in .orbit-ui-btn-label).
function setLabel(button, text) {
  const label = button.querySelector(".orbit-ui-btn-label") || node(button, "span", "orbit-ui-btn-label");
  label.textContent = text; button.classList.remove("mod-icon");
}

// Pure layout. Items {id, anchor, height, document?, created?} come back sorted (anchor top, then
// whole-document notes, then creation time) with `top`. Without an active note each one sits at its
// anchor or just below the previous note. The active note stays aligned with its anchor: later notes
// move down, earlier ones move up, and if they reach the rail top the whole group shifts down.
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
// The thread that a cursor or selection inside underlined text means when ranges overlap: the innermost (shortest)
// range, then the earliest one by start and then by creation time. Candidates are {id, from, to, created?}.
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
    // Compact and folded rails show only this marker: comment count in the author's color.
    this.marker = node(el, "span", "orbit-comments-note-marker"); this.marker.setAttribute("aria-hidden", "true");
    // Collapsed: author and time, two lines of the first comment, then replies, reactions and state.
    const head = node(el, "div", "orbit-comments-note-head");
    this.author = node(head, "span", "orbit-comments-note-author");
    this.time = node(head, "time", "orbit-comments-note-time");
    this.body = node(el, "div", "orbit-comments-note-body markdown-rendered");
    this.status = node(el, "p", "orbit-comments-note-status");
    // The passage was deleted, changed beyond recognition or appears twice (or the thread waits for its new passage):
    // one muted line, with Change range (or Cancel) for members who may edit the note.
    this.passage = node(el, "div", "orbit-comments-note-passage"); this.passage.hidden = true;
    this.passageText = node(this.passage, "span", "");
    const changeRange = event => { event.stopPropagation?.(); void rail.plugin.run(async () => { rail.plugin.startRangeChange(id, rail.path); }); };
    this.reattach = kit.button(this.passage, { label: t("Change range"), size: "small", onClick: changeRange }); this.reattach.classList.add("orbit-comments-note-reattach");
    this.foot = node(el, "div", "orbit-comments-note-foot");
    // Expanded: a slim bar (scope, collapse) above the whole thread, which shows every author itself.
    const bar = node(el, "div", "orbit-comments-note-bar");
    this.barLabel = node(bar, "span", "orbit-comments-note-bar-label");
    // The re-select tool on an open thread: the next selection in the note becomes its passage.
    this.range = kit.button(bar, { label: t("Change range"), variant: "quiet", size: "small", onClick: changeRange });
    this.range.classList.add("orbit-comments-note-range"); this.range.hidden = true;
    this.fold = iconButton(bar, "chevron-up", "Collapse thread", () => rail.collapse(id, { focus: true }), "orbit-comments-note-fold");
    this.thread = node(el, "div", "orbit-comments-note-thread");
    // A thread the member deleted a moment ago: while collapsed, the note is one line, Deleted · Undo.
    this.undoLine = node(el, "div", "orbit-comments-note-undo"); this.undoLine.setAttribute("role", "status");
    this.undoText = node(this.undoLine, "span", "");
    node(this.undoLine, "span", "orbit-discussion-separator").textContent = "·";
    // Undo is a kit link, as in a thread's own "Deleted · Undo" line.
    this.undoButton = kit.button(this.undoLine, { label: t("Undo"), variant: "link", onClick: event => { event.stopPropagation?.(); rail.undo(this); } });
    this.undoButton.classList.add("orbit-discussion-undo");
    this.undoError = node(this.undoLine, "span", "orbit-discussion-error"); this.undoError.setAttribute("role", "alert");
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
    // Keyboard focus on a folded marker opens the rail; a pointer opens it by click, so the click still lands here.
    el.addEventListener("focus", () => rail.noteFocused(el));
    el.addEventListener("mouseenter", () => rail.hover(id, true));
    el.addEventListener("mouseleave", () => rail.hover(id, false));
    rail.elToId?.set(el, id); rail.invalidateHeight?.(id);
    rail.observe(el);
  }
  // Rerenders only what changed; the Markdown body renders again only when the headline text changes. The headline
  // is the thread's first comment; a deleted first comment that keeps replies heads the note as a muted placeholder.
  // `undo` is the member's own deletion that just emptied the thread ({ id, mode, gone }): the note offers Undo.
  update(topic, api, members, undo = null) {
    const root = topic.record, live = (topic.comments || []).filter(record => !record.values.deleted && !conflicted(record)).sort((a, b) => createdAt(a).localeCompare(createdAt(b)));
    const headline = root || live[0], deleted = Boolean(headline?.values.deleted), values = deleted ? {} : headline?.values || {}, login = values.owner || "";
    const replies = live.filter(record => record.id !== headline?.id).length;
    let reactions = { like: 0, dislike: 0 };
    if (!deleted) { try { reactions = api.comments.reactions(headline?.id || topic.id) || reactions; } catch { /* Counts are optional on a card. */ } }
    const label = deleted ? t("This comment was deleted") : labelOf(members, login), at = deleted ? "" : createdAt(headline), state = conflicted(headline) ? "conflict" : "";
    this.document = root?.values.anchor?.kind === "document"; this.created = createdAt(root) || at;
    this.el.classList.toggle("is-resolved", Boolean(topic.resolved)); this.el.classList.toggle("is-document", this.document);
    this.topic = topic; this.pending = undo; this.ghost = Boolean(undo?.gone);
    this.el.classList.toggle("is-ghost", this.ghost);
    this.undoText.textContent = t("Deleted"); setLabel(this.undoButton, t("Undo")); this.undoButton.disabled = Boolean(this.busy);
    this.undoError.textContent = this.failure || ""; this.undoError.hidden = !this.failure;
    if (this.login !== login || this.label !== label) {
      this.login = login; this.label = label; this.author.replaceChildren();
      if (deleted) {
        node(this.author, "span", "orbit-comments-note-ghost").setAttribute("aria-hidden", "true");
        node(this.author, "span", "orbit-comments-note-name is-deleted").textContent = label;
        this.el.style.removeProperty?.("--orbit-person-hue");
      } else {
        try { api.renderPerson?.(this.author, login, { members }); } catch { /* Avatars are optional. */ }
        node(this.author, "span", "orbit-comments-note-name").textContent = label;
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
    const foot = JSON.stringify([replies, reactions.like, reactions.dislike, Boolean(topic.resolved), this.document, live.length, label, language()]);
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
      this.barLabel.textContent = this.document ? t("Whole document") : t("{count} comments", { count: live.length });
      relabel(this.fold, "Collapse thread");
    }
    const lost = passageState(topic), reattaching = this.rail.plugin.reattaching?.id === this.id;
    let able = false;
    try { able = !this.document && Boolean(api?.comments?.canChangeRange?.(this.id)); } catch { able = false; }
    const passageSig = `${lost}|${reattaching}|${able}|${Boolean(this.ghost)}`;
    if (passageSig !== this.passageSignature) { this.passageSignature = passageSig; sizeChanged = true; }
    if (sizeChanged) this.rail.invalidateHeight?.(this.id);
    this.el.classList.toggle("is-lost", Boolean(lost)); this.el.classList.toggle("is-reselecting", reattaching); this.passage.hidden = !lost && !reattaching;
    this.passageText.textContent = reattaching ? t("Select the new passage in the document, then click “Use as the new range”.") : lost ? t(PASSAGE_STATES[lost]) : "";
    this.reattach.hidden = !able && !reattaching; setLabel(this.reattach, t(reattaching ? "Cancel" : "Change range"));
    this.range.hidden = !able || Boolean(lost) || reattaching; setLabel(this.range, t("Change range"));
    this.time.dateTime = at; this.time.textContent = at ? relativeTime(at) : "";
    this.time.title = at && Number.isFinite(Date.parse(at)) ? new Date(at).toLocaleString(language()) : "";
  }
  // Expanded notes host the shared discussion, unfolded: replies, own edit/delete, resolve, reactions, and the
  // composer once the member replies.
  expand(open, { focus = false } = {}) {
    if (open === this.expanded || (open && !this.rail.alive)) return;
    this.expanded = open; this.el.classList.toggle("is-expanded", open); this.el.setAttribute("aria-expanded", String(open));
    this.rail.invalidateHeight?.(this.id);
    if (!open) { const cleanup = this.discussion; this.discussion = null; cleanup?.(); return; }
    const rail = this.rail;
    this.discussion = renderDiscussion(this.thread, { app: rail.app, owner: this.owner, topicKind: "document", topicId: this.id, sourcePath: rail.path, drafts: rail.plugin.drafts,
      initiallyOpen: true, collapsed: false, foldStyle: "none",
      onToggle: next => { if (!next) rail.defer(() => rail.collapse(this.id, { focus: true })); } });
    this.discussion.open({ focus: false, scroll: false });
    if (focus) this.fold.focus?.({ preventScroll: true });
  }
  destroy() { this.expand(false); this.rail.unobserve(this.el); this.rail.cachedHeights?.delete(this.id); this.rail.dirtyHeights?.delete(this.id); this.rail.owner.removeChild(this.owner); this.el.remove(); }
}

// A new comment written in place. Escape or Cancel keeps the text for the next draft on that passage/note.
class DraftCard {
  constructor(rail, capture) {
    this.rail = rail; this.capture = capture; this.id = DRAFT; this.document = capture.anchor.kind === "document"; this.created = ""; this.busy = false; this.wantsFocus = true;
    const path = capture.anchor.path, kept = (rail.plugin.composeDrafts ||= new Map());
    const draftKey = typeof rail.plugin.composeDraftKey === "function" ? rail.plugin.composeDraftKey(capture.anchor) : path;
    this.draftKey = draftKey;
    this.owner = rail.owner.addChild(new Component());
    const el = this.el = node(rail.list, "article", "orbit-comments-note is-draft is-expanded");
    el.setAttribute("aria-label", t("New comment"));
    el.style.setProperty("--orbit-person-hue", String(personColor(capture.actor)));
    // The passage renders as in the note (display Markdown: inline math, code and links are never cut, R7).
    const quote = node(el, "div", `orbit-comments-note-quote${this.document ? " is-document" : ""}`);
    if (this.document) node(quote, "span", "").textContent = t("Whole document");
    else void liveMarkdown(rail.app, this.owner, node(quote, "div", "orbit-comments-quote-render"), path).update(rail.plugin.passageMarkdown(capture.anchor));
    this.editor = createLiveEditor(rail.app, el, { owner: this.owner, value: kept.get(draftKey) || "", placeholder: t("Comment… (Markdown and math supported)"), sourcePath: path,
      className: "orbit-discussion-live", inputClass: "orbit-discussion-input", previewClass: "orbit-discussion-preview",
      onChange: text => kept.set(draftKey, text), onSubmit: () => { void this.post(); }, onEscape: () => rail.cancelDraft() });
    const actions = node(el, "div", "orbit-discussion-submit orbit-comments-note-actions");
    node(actions, "span", "orbit-discussion-hint").textContent = SUBMIT_SHORTCUT;
    kit.button(actions, { label: t("Cancel"), variant: "quiet", size: "small", onClick: () => rail.cancelDraft() });
    this.postButton = kit.button(actions, { label: t("Send"), variant: "primary", size: "small", onClick: () => { void this.post(); } });
    this.postButton.setAttribute("aria-label", t("Send ({shortcut})", { shortcut: SUBMIT_SHORTCUT }));
    this.error = node(el, "p", "orbit-discussion-error"); this.error.setAttribute("role", "alert"); this.error.hidden = true;
    el.addEventListener("keydown", event => { if (event.key === "Escape") { event.preventDefault(); rail.cancelDraft(); } });
    rail.elToId?.set(el, DRAFT); rail.invalidateHeight?.(DRAFT);
    rail.observe(el);
  }
  async post() {
    const rail = this.rail;
    if (this.busy || !rail.alive || rail.draft !== this) return;
    const text = this.editor.getValue(); this.busy = true; this.error.hidden = true;
    this.postButton.disabled = true; this.postButton.classList.add("is-loading"); this.postButton.setAttribute("aria-busy", "true");
    try {
      const result = await rail.plugin.postCapture(this.capture, text);
      if (rail.alive && rail.draft === this) rail.posted(this, result);
    } catch (failure) {
      if (!rail.alive || rail.draft !== this) return;
      const message = failure instanceof Error ? failure.message : "";
      this.error.textContent = t(POST_ERRORS.includes(message) ? message : "Not saved. Your draft is kept; review identity, source and thread revisions before retrying.");
      this.error.hidden = false;
    } finally { this.busy = false; this.postButton.disabled = false; this.postButton.classList.remove("is-loading"); this.postButton.removeAttribute("aria-busy"); }
  }
  destroy() { this.rail.unobserve(this.el); this.rail.cachedHeights?.delete(DRAFT); this.rail.dirtyHeights?.delete(DRAFT); this.rail.owner.removeChild(this.owner); this.el.remove(); }
}

class MarginRail {
  constructor(plugin, adapter) {
    this.plugin = plugin; this.app = plugin.app; this.adapter = adapter; this.alive = true;
    this.cards = new Map(); this.lines = new Map(); this.topics = []; this.items = [];
    this.cachedHeights = new Map(); this.dirtyHeights = new Set(); this.elToId = new WeakMap();
    this.appliedStyles = { cardTops: new WeakMap() };
    this.activeId = ""; this.pendingActive = ""; this.mode = ""; this.modeKey = ""; this.path = ""; this.draft = null; this.frame = null; this.syncFrame = null;
    // Folding state: opened in place, the thread under the text cursor, timers, the last pointer position (client
    // coordinates, from pointer events) and the geometry of the last layout (with the header bar's box), so pointer checks
    // read no layout.
    this.unfolded = false; this.cursorTopic = ""; this.openCount = 0; this.timers = { hot: null, fold: null, bar: null, slide: null, scroll: null }; this.pointerFrame = null; this.listeners = [];
    this.pointer = { x: -1, y: -1, buttons: 0, inside: false, moved: false }; this.scrolledAt = 0; this.scrollTop = 0; this.geometry = null;
    // A move of the text column: requested by a fold change (applied in the next write, after the reader's place was
    // measured), then kept for one more measure that scrolls the reader's line back where it was.
    this.pendingGlide = null; this.glide = null; this.afterGlide = null;
    const scroller = adapter.scroller; this.doc = scroller.ownerDocument; this.win = this.doc.defaultView;
    this.owner = new Component();
    if (typeof plugin.addChild === "function") plugin.addChild(this.owner); else this.owner.load();
    const el = this.el = node(scroller, "div", `orbit-comments-margin is-${adapter.kind}`);
    el.setAttribute("role", "complementary"); el.setAttribute("aria-label", t("Comments"));
    // The outer editor never sees pointer or key input aimed at notes: its caret and selection stay put.
    for (const type of ["mousedown", "pointerdown", "keydown"]) el.addEventListener(type, event => event.stopPropagation());
    // Escape that no note, composer or confirmation used folds the rail and returns to the text.
    el.addEventListener("keydown", event => { if (event.key === "Escape" && !event.defaultPrevented && this.fold({ focusText: true })) event.preventDefault(); });
    // The cap: a sticky, zero-height strip at the rail top that keeps the header bar, the folded chip and the changes
    // button at the top of the current view (static in compact mode, where they stay at the document top).
    const cap = this.cap = node(el, "div", "orbit-comments-margin-top");
    // Header: "评论 n", the 未解决/全部 toggle (device setting showResolved), new comment and every thread on the Board.
    const header = this.header = node(cap, "header", "orbit-comments-margin-header");
    this.title = node(header, "span", "orbit-comments-margin-title");
    this.titleText = node(this.title, "span", ""); this.count = node(this.title, "span", "orbit-ui-count");
    // 未解决 / 全部: the kit's segmented control (arrows move between the two).
    this.filter = kit.segmented(header, { label: t("Filter"), value: plugin.settings?.showResolved ? "all" : "unresolved",
      options: [{ id: "unresolved", label: t("Unresolved") }, { id: "all", label: t("All") }],
      onChange: id => { const value = id === "all"; if (Boolean(plugin.settings?.showResolved) !== value) void plugin.updateSettings({ showResolved: value }); } });
    this.filter.el.classList.add("orbit-comments-margin-filter"); this.filter.el.dataset.group = "resolved";
    const tools = node(header, "div", "orbit-comments-margin-tools");
    this.add = iconButton(tools, "message-square-plus", "Comment on the selection or the whole document", () => { void plugin.run(() => adapter.captureNew()); });
    this.board = iconButton(tools, "kanban-square", "Show all comments on the Board", () => { void plugin.run(() => plugin.openBoard(this.path)); });
    // Changes by other members (changes.js): the open rail's header tool, with a dot while one is unseen.
    this.changesTool = iconButton(tools, "git-compare", "Show changes by other members", () => this.openChanges(), "orbit-comments-changes-tool");
    this.changesTool.hidden = true; node(this.changesTool, "span", "orbit-comments-changes-dot").setAttribute("aria-hidden", "true");
    // Threads whose passage was lost: the chip opens the first one, whose note offers Reattach.
    // A quiet small kit button across the header with an orange warning icon.
    this.attention = kit.button(header, { label: t("{count} need attention", { count: 0 }), icon: "triangle-alert", variant: "quiet", size: "small", onClick: () => this.showLost() });
    this.attention.classList.add("orbit-comments-margin-attention"); this.attention.hidden = true;
    // Folded: a count chip at the top of the marker strip; resting the pointer on it or clicking it opens the rail.
    // The marker strip's own control (with the round changes button below): not a kit button, named by aria-label.
    this.chip = node(cap, "button", "orbit-ui-chip orbit-comments-margin-chip"); this.chip.type = "button"; this.chip.hidden = true; this.chip.setAttribute("aria-expanded", "false");
    this.chip.setAttribute("aria-label", t("Show comments ({count})", { count: 0 }));
    setIcon(node(this.chip, "span", "orbit-comments-margin-chip-icon"), "message-square"); this.chipCount = node(this.chip, "span", "");
    this.chip.addEventListener("click", event => { if (this.unfold() && event.detail === 0) this.focusInside(); });
    // Folded (or compact): a round changes button directly left of the chip and as tall as it; alone at the chip's place
    // on a note without comments. A dot marks changes the member has not seen yet. A click opens the diff view.
    this.changes = node(cap, "button", "orbit-comments-margin-changes"); this.changes.type = "button"; this.changes.hidden = true;
    setIcon(node(this.changes, "span", "orbit-comments-margin-changes-icon"), "git-compare");
    node(this.changes, "span", "orbit-comments-changes-dot").setAttribute("aria-hidden", "true");
    this.changes.addEventListener("click", event => { event.preventDefault(); event.stopPropagation(); this.openChanges(); });
    this.changeCount = 0; this.changesUnseen = false;
    this.list = node(el, "div", "orbit-comments-margin-notes");
    // With All: this note's packed (settled) resolved threads load on request, from a row below the open rail's last
    // note; a failure stays under it.
    this.coldCount = 0; this.thawing = false;
    this.older = node(el, "div", "orbit-comments-margin-older"); this.older.hidden = true;
    // A quiet button, like the comments page's row: the rail sits beside the text, never over it.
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
    // Pointer tracking for folding: at most one check per frame, from cached geometry.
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
  // Markers instead of notes: a narrow (compact) pane, or a folded rail.
  get markersShown() { return this.mode === "compact" || this.isFolded; }
  get hasContent() { return Boolean(this.draft) || this.topics.length > 0 || this.openCount > 0 || this.coldCount > 0; }
  contains(el) { return Boolean(el) && this.adapter.scroller.contains(el); }
  observe(el) { try { this.observer?.observe(el); } catch { /* Old hosts have no observer. */ } }
  unobserve(el) { try { this.observer?.unobserve(el); } catch { /* Disconnected. */ } }
  invalidateHeight(id) { if (id) this.dirtyHeights.add(id); }
  listen(target, type, callback, options) { target?.addEventListener?.(type, callback, options); this.listeners.push(() => target?.removeEventListener?.(type, callback, options)); }
  defer(callback) { this.win?.setTimeout(() => { if (this.alive) callback(); }, 0); }
  later(ms, callback) { return this.win?.setTimeout ? this.win.setTimeout(() => { if (this.alive) callback(); }, ms) : null; }
  clear(name) { if (this.timers[name] != null) this.win?.clearTimeout?.(this.timers[name]); this.timers[name] = null; }
  schedule() { if (this.alive) this.adapter.request(this); }
  // Comment, workspace and identity events: coalesce to one data refresh per frame.
  requestSync() {
    if (!this.alive || this.syncFrame !== null) return;
    if (!this.win?.requestAnimationFrame) { this.sync(); return; }
    this.syncFrame = this.win.requestAnimationFrame(() => { this.syncFrame = null; this.sync(); });
  }
  sync() {
    if (!this.alive) return;
    const plugin = this.plugin, api = plugin.provider(), path = this.path = this.adapter.path(), showResolved = Boolean(plugin.settings?.showResolved);
    // The leaf switched files: an open draft belongs to the old note (its text stays kept).
    if (this.draft && this.draft.capture.anchor.path !== path) this.cancelDraft(false);
    let topics = [];
    try { topics = api && path ? api.comments.query({ path }).filter(topic => topic.kind === "document") : []; } catch { topics = []; }
    // A thread with nothing left to read (all of it deleted) gets no note, except right after the member deleted it:
    // then its note stays in place, also when a deletion receipt hid the whole thread, and offers Undo.
    const pending = topic => { try { return api?.comments?.pendingUndo?.((topic.comments || []).map(record => record.id)) || null; } catch { return null; } };
    const live = topic => (topic.comments || []).some(record => !record.values.deleted);
    const undo = new Map(), listed = new Set(topics.map(topic => topic.id));
    topics = topics.filter(topic => { if (live(topic)) return true; const found = pending(topic); if (found) undo.set(topic.id, { ...found, gone: true }); return Boolean(found); });
    for (const [id, card] of this.cards) {
      const found = !listed.has(id) && card.topic ? pending(card.topic) : null;
      if (found) { undo.set(id, { ...found, gone: true }); topics.push(card.topic); }
    }
    const open = topics.filter(topic => !topic.resolved && !undo.get(topic.id)?.gone), attention = open.filter(topic => passageState(topic)).length;
    this.titleText.textContent = t("Comments"); this.count.textContent = String(open.length); this.count.hidden = !open.length;
    this.attention.hidden = !attention; setLabel(this.attention, t("{count} need attention", { count: attention }));
    for (const item of this.filter.el.querySelectorAll("button[data-id]")) { const label = item.querySelector(".orbit-ui-segmented-label"); if (label) label.textContent = t(item.dataset.id === "all" ? "All" : "Unresolved"); }
    this.filter.set(showResolved ? "all" : "unresolved");
    this.filter.el.setAttribute("aria-label", t("Filter")); this.add.disabled = !api;
    relabel(this.add, "Comment on the selection or the whole document");
    const boardReady = typeof plugin.hasBoard === "function" ? plugin.hasBoard() : true;
    this.board.disabled = !boardReady; this.board.setAttribute("aria-disabled", String(!boardReady));
    relabel(this.board, boardReady ? "Show all comments on the Board" : "Enable Orbit Board to see all comments.");
    this.el.setAttribute("aria-label", t("Comments"));
    // The folded chip counts unresolved threads (orange while some need attention); the header opens their list.
    this.openCount = open.length; this.chipCount.textContent = open.length ? String(open.length) : "";
    this.chip.dataset.tone = attention ? "orange" : "accent"; this.chip.setAttribute("aria-label", t("Show comments ({count})", { count: open.length }));
    this.syncChanges(path);
    this.coldCount = showResolved ? plugin.coldThreads?.(path) || 0 : 0;
    if (!this.coldCount && !this.thawing) this.olderError.hidden = true;
    this.olderLabel.textContent = this.thawing ? t("Loading older threads…") : t("Show {count} older resolved threads", { count: this.coldCount });
    this.olderButton.disabled = this.thawing; this.olderButton.setAttribute("aria-busy", String(this.thawing)); this.olderButton.classList.toggle("is-loading", this.thawing);
    // Detached and ambiguous threads keep a note where their passage was last seen (it says so); the header counts them.
    this.topics = topics.filter(topic => (showResolved || !topic.resolved) && ["attached", "pending", "detached", "ambiguous"].includes(topic.source?.status));
    const members = memberList(api), keep = new Set();
    for (const topic of this.topics) {
      keep.add(topic.id);
      let card = this.cards.get(topic.id);
      if (!card) { card = new NoteCard(this, topic.id); this.cards.set(topic.id, card); }
      card.update(topic, api, members, undo.get(topic.id) || null);
      if (topic.source?.status === "attached" && Number.isInteger(topic.source.line)) this.lines.set(topic.id, topic.source.line);
    }
    for (const [id, card] of this.cards) if (!keep.has(id)) { card.destroy(); this.cards.delete(id); if (this.activeId === id) this.activeId = ""; }
    if (this.topics.some(topic => topic.record?.values.anchor?.kind === "range")) this.adapter.revive?.(this);
    this.applyState();
    if (this.pendingActive && this.cards.has(this.pendingActive)) { const id = this.pendingActive; this.pendingActive = ""; if (this.activate(id)) return; }
    this.place();
  }
  // The note's changes by other members, from the plugin's cache (Git is read in the background): the folded button,
  // the header tool, and their dot while a change is newer than the member's last look.
  syncChanges(path = this.path) {
    const info = path ? this.plugin.changesOf?.(path) : null, count = info?.others?.length || 0, since = count ? this.plugin.changesSince?.(path) ?? 0 : 0;
    const unseen = count > 0 && info.others.some(change => Date.parse(change.at) > since);
    this.changeCount = count; this.changesUnseen = unseen;
    const text = unseen ? t("Show changes by other members (new changes)") : t("Show changes by other members");
    for (const button of [this.changes, this.changesTool]) { button.setAttribute("aria-label", text); button.classList.toggle("has-unseen", unseen); }
    this.changesTool.hidden = !count;
  }
  openChanges() { if (this.path) void this.plugin.run(() => this.plugin.openNoteChanges(this.path)); }
  // Cheap: which notes have an anchor now. Unsaved edits only move anchors, so no data refresh.
  place() {
    if (!this.alive) return;
    // A host re-render that cleared the scroller must not leave the rail detached.
    const { scroller } = this.adapter;
    if (this.el.parentNode !== scroller && scroller.isConnected) scroller.appendChild(this.el);
    const items = [];
    for (const topic of this.topics) {
      const card = this.cards.get(topic.id); if (!card) continue;
      const ref = card.document ? null : this.adapter.ref(topic, this);
      // A thread hidden a moment ago has no anchor any more; its note keeps the last place it had.
      const fixed = ref == null && card.ghost && Number.isFinite(card.lastTop) ? card.lastTop : null;
      if (!card.document && ref == null && fixed === null) { card.el.hidden = true; continue; }
      items.push({ id: topic.id, el: card.el, document: card.document, created: card.created, ref, fixed });
    }
    if (this.draft) items.push({ id: DRAFT, el: this.draft.el, document: this.draft.document, created: "", ref: this.draft.document ? null : this.adapter.draftRef() });
    this.items = items; this.schedule();
  }
  inset(scroller) { try { return parseFloat(this.win?.getComputedStyle?.(scroller).paddingTop) || 0; } catch { return 0; } }
  // Layout reads only (CM read phase or the start of a Reading frame).
  read() {
    if (!this.alive || !this.el.isConnected) return null;
    const { scroller } = this.adapter, box = scroller.getBoundingClientRect();
    if (!box.width || !scroller.clientWidth) return { hidden: true };
    const [sx, sy] = this.adapter.scale(), inset = this.inset(scroller);
    const toY = y => (y - box.top) / sy + scroller.scrollTop, toX = x => (x - box.left) / sx + scroller.scrollLeft;
    const content = this.adapter.content()?.getBoundingClientRect(), extent = this.adapter.extent()?.getBoundingClientRect();
    const tops = this.adapter.anchors(this.items, toY);
    // The cap's place in client coordinates: sticky, it stays at the top of the view below the scroller's padding.
    const cap = this.cap.getBoundingClientRect();
    for (const item of this.items) if (item.fixed != null && !tops.has(item.id)) tops.set(item.id, item.fixed);
    // The reader's place: before a glide, the line to keep; during it, how far that line moved on screen.
    const mark = this.pendingGlide ? this.markPlace(this.pendingGlide.keep, tops, scroller) : null;
    const drift = !this.pendingGlide && this.glide?.mark ? this.driftOf(this.glide.mark, tops, scroller) : 0;
    return { mark, drift, width: scroller.clientWidth, contentRight: content ? toX(content.right) : 0, bottom: extent ? toY(extent.bottom) : 0,
      // The header bar rests below the scroller's top padding; at the document top notes start under it, never beneath it.
      readable: Boolean(this.adapter.root?.classList.contains("is-readable-line-width")), header: (this.header.offsetHeight || 0) + inset,
      headerHeight: this.header.offsetHeight || 0, chip: this.chip.offsetHeight || 0, older: this.older.offsetHeight || 0, inset, scrollTop: scroller.scrollTop, scrollLeft: scroller.scrollLeft,
      // The visible text area in client coordinates (without a scrollbar) for pointer checks between layouts.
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
  // Layout writes only. Returns true when the geometry changed and must be measured again.
  write(m) {
    if (!m || m.hidden || !this.alive) return false;
    const width = this.plugin.settings?.marginWidth || 280, fold = this.foldable, key = `${m.width}|${width}|${m.readable}|${fold}`;
    // Reserve mode keeps its text column until the pane, width, line length or folding changes; then measure the
    // natural layout again, so the two modes never oscillate.
    if (this.mode === "reserve" && key !== this.modeKey) { this.reserve(false); this.mode = ""; return true; }
    if (this.mode !== "reserve") {
      const room = m.width - m.contentRight >= width + 2 * GUTTER;
      const mode = room ? "wide" : m.width >= COMPACT_BELOW && this.adapter.root ? "reserve" : "compact";
      if (mode !== this.mode) { this.setMode(mode, key, width); if (mode === "reserve") return true; }
    }
    // Markers start below the chip, or below the changes button when it stands alone.
    const markers = this.markersShown, chip = markers && !this.chip.hidden ? m.chip || 22 : markers && !this.changes.hidden ? 24 : 0;
    const left = markers ? m.width - MARKER - 4 : this.mode === "wide" ? m.contentRight + Math.min(48, Math.max(GUTTER, (m.width - m.contentRight - width) / 2)) : m.width - width - GUTTER;
    // A fold change in reserve mode moves the text column now that the reader's place is known, and measures again at
    // once. The next pass scrolls the reader's line back by how far it moved, places the notes with their anchors and
    // ends the move. Opening notes slide in from just right of where the text was.
    if (this.pendingGlide) {
      const glide = this.pendingGlide; this.pendingGlide = null;
      if (this.mode === "reserve") { this.startGlide(glide.open, m.mark, glide.open ? Math.max(0, m.contentRight + GUTTER - left) : 0); return true; }
    }
    const ending = Boolean(this.glide);
    if (ending && Math.abs(m.drift) >= 0.5) this.adapter.scroller.scrollTop += m.drift;
    const railLeft = Math.max(0, Math.round(left)), railWidth = markers ? MARKER : width;
    const applied = this.appliedStyles;
    const leftPx = `${railLeft}px`, widthPx = `${railWidth}px`;
    if (applied.railLeft !== leftPx) { applied.railLeft = leftPx; this.el.style.left = leftPx; }
    if (applied.railWidth !== widthPx) { applied.railWidth = widthPx; this.el.style.width = widthPx; }
    // The folded chip sits where the text starts; markers stack below it. The changes button sits left of the chip.
    // Both live in the sticky cap, which already rests below the scroller's padding; only in compact mode (static cap)
    // they keep the document top below that padding.
    const capTop = this.mode === "compact" ? `${Math.round(m.inset)}px` : "0px";
    if (applied.chipTop !== capTop) { applied.chipTop = capTop; this.chip.style.top = capTop; this.changes.style.top = capTop; }
    const beside = !this.chip.hidden;
    this.changes.classList.toggle("is-beside", beside);
    const changesHeight = beside && m.chip ? `${Math.round(m.chip)}px` : "";
    if (applied.changesHeight !== changesHeight) { applied.changesHeight = changesHeight; this.changes.style.height = changesHeight; }
    // The header bar's box: the open column, or on a folded rail as wide as the open rail and ending left of the chip
    // and the changes button (CSS reads the two variables).
    const cluster = markers ? (!this.chip.hidden && !this.changes.hidden ? 52 : !this.chip.hidden || !this.changes.hidden ? 24 : 0) : 0;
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
        if (applied.cardTops.get(item.el) !== noteTop) { applied.cardTops.set(item.el, noteTop); item.el.style.top = noteTop; }
        bottom = Math.max(bottom, note.top + note.height + GAP);
      }
      const card = this.cards.get(item.id);
      if (card && m.tops.has(item.id)) card.lastTop = m.tops.get(item.id);
    }
    if (revealedHeight && !this.observer) this.schedule();
    // The older-threads row follows the last note of an open rail (never on markers).
    this.older.hidden = markers || !(this.coldCount > 0 || this.thawing);
    if (!this.older.hidden) {
      const top = placed.reduce((end, note) => Math.max(end, note.top + note.height + GAP), m.header + GAP);
      const olderTop = `${Math.round(top)}px`;
      if (applied.olderTop !== olderTop) { applied.olderTop = olderTop; this.older.style.top = olderTop; }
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
  // The text column makes room: a class on the editor or preview root sets margin-inline-end on its sizer. A folding
  // rail uses `orbit-comments-glide` instead: --orbit-comments-glide (0 folded, 1 open) moves the sizer between its
  // centered place and that same reserve place; layout changes apply at once, only opening and folding glide.
  reserve(on, width = 0) {
    const root = this.adapter.root; if (!root) return;
    const glide = on && this.foldable;
    root.classList.toggle("orbit-comments-reserve", on && !glide);
    root.classList.toggle("orbit-comments-glide", glide);
    if (on) root.style.setProperty("--orbit-comments-reserve", `${width + 2 * GUTTER}px`); else root.style.removeProperty("--orbit-comments-reserve");
    if (glide) this.glideTo(this.unfolded ? 1 : 0, { instant: true });
    else { root.style.removeProperty("--orbit-comments-glide"); root.classList.remove("orbit-comments-glide-instant"); }
  }
  glideTo(value, { instant = false } = {}) {
    const root = this.adapter.root; if (!root) return;
    root.classList.toggle("orbit-comments-glide-instant", instant);
    root.style.setProperty("--orbit-comments-glide", String(value));
    // The value applies without a transition this frame; transitions apply again from the next one.
    const token = this.instantToken = {};
    if (instant) this.win?.requestAnimationFrame?.(() => { if (this.instantToken === token) root.classList.remove("orbit-comments-glide-instant"); });
  }
  // Opening or folding in reserve mode: the text column moves at once (one layout, instead of one per frame of an
  // animation) and the rail's next measure scrolls the reader's line back. Reading bars hide until it is done.
  startGlide(open, mark, slide = 0) {
    this.glideTo(open ? 1 : 0, { instant: true });
    if (!this.glide) this.plugin.pauseMarks = (this.plugin.pauseMarks || 0) + 1;
    this.glide = { mark };
    // `is-gliding` turns off the notes' own top transition, which would trail the text.
    this.el.classList.add("is-gliding");
    this.clear("slide");
    this.el.classList.toggle("is-sliding", open && slide > 0);
    if (open && slide > 0) this.el.style.setProperty("--orbit-comments-slide", `${Math.round(slide)}px`); else this.el.style.removeProperty("--orbit-comments-slide");
    if (mark) this.adapter.holdAnchor?.(true);
  }
  endGlide() {
    if (!this.glide) return;
    const after = this.afterGlide; this.afterGlide = null;
    this.glide = null; this.adapter.holdAnchor?.(false); this.el.classList.remove("is-gliding");
    // The notes' slide-in animation keeps its start offset until it ran.
    this.timers.slide = this.later(GLIDE_MS, () => { this.timers.slide = null; this.el.classList.remove("is-sliding"); this.el.style.removeProperty("--orbit-comments-slide"); });
    // Reading underlines were paused while the text moved (they follow client rectangles): draw them once now.
    this.plugin.pauseMarks = Math.max(0, (this.plugin.pauseMarks || 0) - 1);
    if (!this.plugin.pauseMarks) for (const redraw of this.plugin.readingRefresh || []) redraw();
    // The thread an opening activated expands now; the pointer may have moved meanwhile: open, fold or show the header.
    this.defer(() => { after?.(); this.track(); });
  }
  // The line to keep while the text rewraps: the activated thread's anchor when it is on screen, else the adapter's
  // caret line or top line (an editor keeps its top line itself). Screen offsets are relative to the scroller's top.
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
  // Classes, roles and the chip for the current mode and fold state; cheap, so every sync and change runs it.
  applyState() {
    if (!this.alive) return;
    if (!this.foldable) { this.cursorTopic = ""; this.clear("hot"); this.clear("fold"); }
    const foldable = this.foldable && this.shown, folded = foldable && !this.unfolded;
    this.el.classList.toggle("is-foldable", foldable); this.el.classList.toggle("is-folded", folded);
    if (foldable) this.el.setAttribute("aria-expanded", String(!folded)); else this.el.removeAttribute("aria-expanded");
    this.chip.hidden = !folded || !this.hasContent;
    this.changes.hidden = !this.changeCount || !this.markersShown;
    if (!this.barAvailable) this.setHeader(false);
    // While folding is on, markers are buttons that name their thread.
    const buttons = this.foldable && this.markersShown;
    for (const card of this.cards.values()) { if (buttons) card.el.setAttribute("role", "button"); else card.el.removeAttribute("role"); }
  }
  // Opens (unfolds) or folds the rail in place. Folding collapses the expanded note; drafts stay in their maps. `keep`
  // names the line the reader looks at while a reserve-mode text column glides: "caret", {topic} or "top".
  setOpen(open, { keep = "top" } = {}) {
    open = Boolean(open);
    if (!this.foldable || open === this.unfolded) { this.applyState(); return; }
    this.unfolded = open; this.clear("hot"); this.clear("fold");
    // The header bar moves between the chip and the open column: it shows again from the next pointer move there.
    this.setHeader(false); this.pointer.moved = false;
    // The rail's column moves with the fold state: until the next layout the pointer is over neither column nor bar.
    if (this.geometry) this.geometry = { ...this.geometry, railWidth: 0, bar: null };
    if (!open) { for (const card of this.cards.values()) { card.expand(false); card.el.classList.remove("is-active"); } this.activeId = ""; }
    if (this.mode === "reserve" && this.adapter.root) this.pendingGlide = { open, keep };
    this.applyState(); this.place();
    // Opened by the cursor, a command or the keyboard: the fold timer starts at once if the pointer is elsewhere.
    if (open) this.track();
  }
  unfold() { if (!this.alive || !this.shown || !this.foldable) return false; this.setOpen(true); return true; }
  // Escape and the toggle command fold at once unless something is still in use; focus inside returns to the text.
  fold({ focusText = false } = {}) {
    if (!this.alive || !this.shown || !this.foldable || !this.unfolded || this.holds({ keyboard: true })) return false;
    const inside = this.el.contains(this.doc.activeElement);
    this.setOpen(false, { keep: "caret" });
    if (focusText && inside) { this.adapter.focus?.(); if (this.el.contains(this.doc.activeElement)) this.doc.activeElement.blur?.(); }
    return true;
  }
  // The toggle command: open the rail and move focus into it; with focus already inside, fold it (with folding off,
  // return to the text). Narrow panes open the thread at the cursor in a popover instead.
  toggle() {
    if (!this.alive) return;
    if (!this.shown) { if (this.cursorTopic) this.popover(this.cursorTopic); return; }
    if (this.el.contains(this.doc.activeElement)) { if (!this.fold({ focusText: true }) && !this.foldable) this.adapter.focus?.(); return; }
    this.unfold(); this.focusInside();
  }
  // Keyboard entry: the expanded note's collapse button, else the note at the cursor or the first one in view, else
  // the header's new comment button, or its Board button while commenting is unavailable (focus shows the header).
  focusInside() {
    const g = this.geometry, top = this.scrollTop || 0, bottom = top + (g ? g.bottom - g.top : Infinity);
    const visible = card => Boolean(card) && !card.el.hidden && card.el.isConnected, active = this.cards.get(this.activeId), cursor = this.cards.get(this.cursorTopic);
    const inView = [...this.cards.values()].filter(visible).map(card => [card, parseFloat(card.el.style.top) || 0]).filter(([, y]) => y >= top && y < bottom).sort((a, b) => a[1] - b[1]);
    const target = visible(active) && active.expanded ? active.fold : visible(cursor) ? cursor.el : inView[0]?.[0].el || (this.add.disabled ? this.board : this.add);
    target.focus?.({ preventScroll: true });
  }
  noteFocused(el) { if (this.isFolded && this.shown && el.matches?.(":focus-visible")) this.setOpen(true); }
  // What keeps an open rail from folding: a draft note, an open composer, edit form, menu or delete confirmation, a
  // pending undo, a thread waiting for its new passage, and (unless the member pressed Escape or ran the command)
  // keyboard focus or the pointer on a note.
  holds({ keyboard = false } = {}) {
    // A thread of this note waiting for its new passage keeps its note (and the hint on it) in view.
    if (this.draft || this.thawing || (this.plugin.reattaching && this.cards.has(this.plugin.reattaching.id))) return true;
    for (const card of this.cards.values()) if (card.pending || (card.expanded && card.thread.querySelector(IN_USE))) return true;
    if (this.doc.body?.querySelector?.(":scope > .menu")) return true;
    if (keyboard) return false;
    const active = this.doc.activeElement;
    if (active && this.el.contains(active) && (active.matches?.(":focus-visible") || active.closest?.(".orbit-live-editor"))) return true;
    return Boolean(this.list.matches?.(":hover"));
  }
  // The text cursor (or a Reading selection) entered underlined text, moved to another thread's text or left it.
  // Typing inside the same range never triggers again. The thread opens without taking focus from the text.
  cursorAt(id) {
    id = this.alive && this.foldable ? String(id || "") : "";
    if (id === this.cursorTopic) return;
    this.cursorTopic = id;
    if (!id) { this.scheduleFold(); return; }
    // Narrow panes: an underline click opens a popover; the cursor alone never does.
    if (this.shown) this.defer(() => { if (this.cursorTopic === id && this.cards.has(id)) this.activate(id, { keep: "caret" }); });
  }
  // A click in the text outside any underline folds an open rail that is not in use (not while the text glides).
  textClick() { if (this.foldable && this.shown && this.unfolded && !this.glide && !this.holds()) this.setOpen(false, { keep: "caret" }); }
  pointerMoved(event) {
    const p = this.pointer;
    if (event.clientX !== p.x || event.clientY !== p.y) p.moved = true;
    p.x = event.clientX; p.y = event.clientY; p.buttons = event.buttons || 0; p.inside = true;
    if (!this.shown || this.pointerFrame !== null) return;
    if (!this.win?.requestAnimationFrame) { this.track(); return; }
    this.pointerFrame = this.win.requestAnimationFrame(() => { this.pointerFrame = null; this.track(); });
  }
  // Where the pointer is: in the hot zone along the right edge of the text area, over the open rail's column, on the
  // header bar's box, or in the band around it (from the view top to a little below and beside the bar). On a folded
  // rail the hot zone keeps the right edge (the chip opens the rail there), except on the shown bar itself.
  near() {
    const g = this.geometry, p = this.pointer;
    if (!g || !p.inside || p.x < g.left || p.x > g.right || p.y < g.top || p.y > g.bottom) return { hot: false, over: false, band: false };
    const left = g.left + (g.railLeft - g.scrollLeft) * (g.sx || 1), b = g.bar;
    const onBar = Boolean(b) && this.headerShown && p.x >= b.left && p.x <= b.right && p.y >= b.top && p.y <= b.bottom;
    const edge = p.x >= g.right - HOT_ZONE, hot = edge && !onBar;
    const band = Boolean(b) && p.x >= b.left - BAR_BAND && p.x <= b.right + BAR_BAND && p.y <= b.bottom + BAR_BAND && (onBar || !(this.isFolded && edge));
    return { hot, over: !this.markersShown && p.x >= left && p.x <= left + g.railWidth * (g.sx || 1), band };
  }
  // One pointer check per frame: a folded rail opens after the pointer rests in the hot zone with no button held (a
  // text selection drag never opens it); an open rail schedules folding once the pointer is away. In every mode where
  // the rail shows, the header bar follows the pointer's band.
  track() {
    if (!this.alive) return;
    if (!this.shown) { this.clear("hot"); this.setHeader(false); return; }
    const near = this.near();
    // While the text glides nothing opens or folds again (the pointer may sit where the text moves); endGlide() checks.
    if (!this.foldable || this.glide) this.clear("hot");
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
  // Folds unless the pointer came back (tracking starts the timer again once it leaves) or something is in use (check
  // again later).
  tryFold() {
    if (!this.alive || !this.foldable || !this.unfolded || !this.shown) return;
    const near = this.near();
    if (near.hot || near.over) return;
    if (this.glide || this.cursorTopic || this.holds()) { this.scheduleFold(); return; }
    this.setOpen(false);
  }
  get headerShown() { return this.el.classList.contains("is-header-shown"); }
  setHeader(on) { if (!on) this.clear("bar"); this.el.classList.toggle("is-header-shown", Boolean(on)); }
  // The bar can show where the rail shows notes or markers, outside a glide, and on a folded rail only while it shows
  // its chip or changes button.
  get barAvailable() { return this.shown && Boolean(this.geometry?.bar) && !this.glide && !this.pendingGlide && (!this.isFolded || !this.chip.hidden || !this.changes.hidden); }
  // The header bar shows while the pointer moves in its band (after a scroll, once the text rested for a moment) and
  // overlays any note under it; it hides BAR_HIDE ms after the pointer left the band and is not on the bar. Keyboard
  // focus on one of its controls shows it too (CSS).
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
  // Any scroll hides the header and disables note transitions; they return once scrolling settles.
  scrolled() {
    this.scrolledAt = Date.now(); this.pointer.moved = false;
    try { this.scrollTop = this.adapter.scroller.scrollTop; } catch { /* Detached. */ }
    this.el.classList.add("is-scrolling");
    this.clear("scroll");
    this.timers.scroll = this.later(SCROLL_QUIET, () => { this.timers.scroll = null; this.el.classList.remove("is-scrolling"); });
    this.setHeader(false);
  }
  activate(id, { focus = false, keep = null } = {}) {
    const card = this.cards.get(id);
    if (!this.shown || !card || card.el.hidden && !this.items.some(item => item.id === id)) return false;
    if (this.isFolded) this.setOpen(true, { keep: keep || { topic: id } });
    for (const [other, entry] of this.cards) if (other !== id) entry.expand(false);
    this.activeId = id;
    for (const entry of this.cards.values()) entry.el.classList.toggle("is-active", entry.id === id);
    // While the text column moves, the thread expands once it has arrived (building a discussion mid-move stalls it).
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
  // Hovering a note marks its underline; hovering an underline marks its notes.
  hover(id, on) { try { this.adapter.highlight(on ? id : ""); } catch { /* The editor may be mid-update. */ } }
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
  // After a successful post the draft becomes the new thread's note, expanded at the same place.
  posted(draft, result) {
    // The provisional range starts at the draft's position, mapped through any edits since capture.
    if (result?.id) { this.adapter.provisional?.(result.id, draft.capture.anchor, this); this.pendingActive = result.id; }
    this.draft = null; draft.destroy(); this.adapter.setDraft(null);
    const key = draft.draftKey || (typeof this.plugin.composeDraftKey === "function" ? this.plugin.composeDraftKey(draft.capture.anchor) : draft.capture.anchor.path);
    this.plugin.composeDrafts?.delete(key);
    this.place(); this.requestSync();
  }
  // A pane narrowed to compact mode moves an open draft to a popover composer; its text is kept per note.
  draftToPopover() {
    const draft = this.draft; if (!draft || this.shown) return;
    const capture = draft.capture, anchor = this.adapter.scroller;
    this.draft = null; draft.destroy(); this.adapter.setDraft(null); this.place();
    void this.plugin.run(async () => { this.plugin.popover.compose(capture, anchor); });
  }
  // A thread in a popover beside its note (compact panes).
  popover(topicId) { const card = this.cards.get(topicId); void this.plugin.run(async () => { this.plugin.showThread(topicId, { anchor: card?.el?.isConnected ? card.el : null }); }); }
  // The first thread whose passage was lost, opened in place (its note offers Reattach).
  showLost() {
    const topic = this.topics.find(item => passageState(item) && !item.resolved);
    if (!topic) return;
    if (this.shown) { this.unfold(); this.activate(topic.id, { focus: true }); } else this.popover(topic.id);
  }
  // Loads this note's packed threads for the session; Identity's reload (orbit-collab:changed) renders them here.
  showOlder() {
    if (this.thawing || !this.path || !this.alive) return;
    this.thawing = true; this.olderError.hidden = true; this.requestSync();
    void (async () => {
      let failure = "";
      try { await this.plugin.thawThreads(this.path); } catch (error) { failure = t(error?.message || "The action failed. Refresh and try again."); }
      finally {
        this.thawing = false;
        if (this.alive) { this.olderError.textContent = failure; this.olderError.hidden = !failure; this.requestSync(); }
      }
    })();
  }
  // Undo on a note whose whole thread the member deleted a moment ago; a failure stays on that note.
  undo(card) {
    const entry = card.pending;
    if (!entry || card.busy || !this.alive) return;
    card.busy = true; card.failure = ""; card.undoButton.disabled = true;
    void (async () => {
      try {
        const api = this.plugin.provider();
        if (typeof api?.comments?.undo !== "function") throw new Error();
        await api.comments.undo(entry.id);
      } catch { card.failure = t("The action failed. Refresh and try again."); }
      finally {
        card.busy = false;
        if (this.alive) { card.undoButton.disabled = false; card.undoError.textContent = card.failure; card.undoError.hidden = !card.failure; this.requestSync(); }
      }
    })();
  }
  destroy() {
    if (!this.alive) return;
    this.alive = false;
    if (this.syncFrame !== null) this.win?.cancelAnimationFrame?.(this.syncFrame);
    if (this.frame !== null) this.win?.cancelAnimationFrame?.(this.frame);
    if (this.pointerFrame !== null) this.win?.cancelAnimationFrame?.(this.pointerFrame);
    if (this.glide) { this.glide = null; this.adapter.holdAnchor?.(false); this.plugin.pauseMarks = Math.max(0, (this.plugin.pauseMarks || 0) - 1); }
    this.afterGlide = null;
    for (const name of Object.keys(this.timers)) this.clear(name);
    for (const off of this.listeners.splice(0)) off();
    this.observer?.disconnect();
    this.draft?.destroy(); this.draft = null;
    for (const card of this.cards.values()) card.destroy();
    this.cards.clear(); this.items = [];
    this.reserve(false); this.el.remove(); this.adapter.teardown?.();
    try { this.adapter.highlight(""); } catch { /* Destroyed editor. */ }
    if (typeof this.plugin.removeChild === "function") this.plugin.removeChild(this.owner); else this.owner.unload();
    this.plugin.rails?.delete(this);
    this.plugin.syncBubbles?.();
  }
}

// The main editor of a Markdown leaf. `cm` is the editor extension instance that keeps the display
// anchors (proven offsets mapped through unsaved edits) and the draft position.
function editorRail(plugin, cm) {
  const view = cm.view;
  return new MarginRail(plugin, {
    kind: "editor", scroller: view.scrollDOM, root: view.dom.closest?.(".markdown-source-view") || null,
    path: () => cm.ctx?.path || "", source: () => cm.ctx?.source || null,
    content: () => view.contentDOM, extent: () => view.contentDOM.closest?.(".cm-sizer") || view.contentDOM,
    scale: () => [view.scaleX || 1, view.scaleY || 1],
    // A thread whose passage was lost sits at the line where it was last seen.
    ref: topic => {
      const range = cm.anchors.get(topic.id);
      if (range) return range.from;
      const line = topic.source?.lastLine, doc = view.state.doc;
      return Number.isInteger(line) ? doc.line(Math.min(doc.lines, line + 1)).from : null;
    },
    draftRef: () => cm.draftPos,
    setDraft: pos => { cm.draftPos = Number.isInteger(pos) ? pos : null; },
    // Read phase only: CM forbids lineBlockAt and coordsAtPos while it writes.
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
    // The reader's place while the text glides (read phase): the caret's visual line when it is on screen. The top
    // line needs nothing: CodeMirror keeps its top line in place itself when line heights change.
    mark(kind) {
      if (kind !== "caret") return null;
      const head = view.state.selection.main.head, at = view.coordsAtPos(head), box = view.scrollDOM.getBoundingClientRect();
      return at && at.top >= box.top && at.bottom <= box.bottom ? { pos: head, y: at.top - box.top } : null;
    },
    drift(mark) {
      const at = view.coordsAtPos(Math.min(mark.pos, view.state.doc.length));
      return at ? at.top - view.scrollDOM.getBoundingClientRect().top - mark.y : 0;
    },
    focus: () => { try { view.focus(); } catch { /* Destroyed editor. */ } },
    // The header's new comment takes the editor's selection, or the whole document when nothing is selected.
    captureNew: () => {
      const source = cm.ctx?.source;
      if (!source?.editor) throw new Error("Open a Markdown source editor first.");
      return plugin.captureEditor(source.editor, source, true);
    },
  });
}

// Reading view: notes align with the rendered section that contains the anchor's start line, or with
// the exact text rectangle when the section is an exact copy of its source. Unrendered sections hide
// their notes until the post-processor renders them.
function readingRail(plugin, markdownView, scroller) {
  const sizer = () => scroller.querySelector(".markdown-preview-sizer") || scroller;
  let draftRef = null, positioned = true;
  // Notes scroll with the text only when the scroller is their containing block.
  try { positioned = scroller.ownerDocument.defaultView?.getComputedStyle?.(scroller).position !== "static"; } catch { /* Keep the host layout. */ }
  if (!positioned) scroller.classList.add("orbit-comments-margin-host");
  // Threads under a Reading selection or caret (exactly mapped sections only, like the underlines).
  const threadsAt = (rail, range) => readingThreadsAt(plugin, markdownView.file?.path || "", range).map(item => ({ ...item, created: rail.cards.get(item.id)?.created }));
  return new MarginRail(plugin, {
    kind: "reading", scroller, root: scroller,
    // Reading view has no editor geometry events: pane resizes and section renders re-layout through these.
    init: rail => {
      rail.observe(scroller); if (sizer() !== scroller) rail.observe(sizer());
      // A caret or selection in underlined text opens its thread (one check per frame); a click in the text outside
      // any underline folds the rail.
      const doc = scroller.ownerDocument, win = doc.defaultView;
      let frame = null;
      const caret = () => {
        frame = null;
        const selection = doc.getSelection?.(), range = selection?.rangeCount ? selection.getRangeAt(0) : null;
        if (!rail.alive || !range || !scroller.contains(range.startContainer) || rail.el.contains(range.startContainer)) return;
        rail.cursorAt(pickThread(threadsAt(rail, range)));
      };
      rail.listen(doc, "selectionchange", () => { if (frame === null && win?.requestAnimationFrame) frame = win.requestAnimationFrame(caret); });
      rail.listen(scroller, "click", event => {
        if (event.target?.closest?.("a, button, input, textarea, select, label, .orbit-comments-margin")) return;
        const selection = doc.getSelection?.(), range = selection?.rangeCount ? selection.getRangeAt(0) : null;
        if (range && !range.collapsed) return;
        if (range && scroller.contains(range.startContainer) && threadsAt(rail, range).length) return;
        rail.textClick();
      });
      rail.listeners.push(() => { if (frame !== null) win?.cancelAnimationFrame?.(frame); });
    },
    // A view rendered before its document became commentable registered no sections: render it once more.
    revive: rail => {
      if (rail.revived || plugin.readingSections?.get(markdownView.file?.path)?.size) return;
      rail.revived = true;
      try { markdownView.previewMode?.rerender?.(true); } catch { /* The next render registers its sections. */ }
    },
    teardown: () => { if (!positioned) scroller.classList.remove("orbit-comments-margin-host"); },
    path: () => markdownView.file?.path || "", source: () => markdownView,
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
        const section = Number.isInteger(item.ref?.line) && sections.find(entry => entry.info.lineStart <= item.ref.line && item.ref.line <= entry.info.lineEnd);
        if (section) tops.set(item.id, toY(plugin.sectionTop(section, snapshot, item.ref.from) ?? section.el.getBoundingClientRect().top));
      }
      return tops;
    },
    // One read-then-write pass per frame; a changed geometry (a mode change, a moved text column) is measured once more.
    request(rail) {
      if (rail.frame !== null || !rail.win?.requestAnimationFrame) return;
      rail.frame = rail.win.requestAnimationFrame(() => { rail.frame = null; for (let i = 0; i < 3 && rail.write(rail.read()); i++); });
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
    // Folding returns focus to the Reading view when it can take it.
    focus: () => { try { scroller.focus?.({ preventScroll: true }); } catch { /* Not focusable. */ } },
    // The reader's place while the text glides (read phase): the selection's line when it is on screen, else the first
    // block that reaches into view. The browser's own scroll anchoring pauses meanwhile, so only this keeps the place.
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
    // Reading view has no source selection to capture here: the header comments on the whole document.
    captureNew: () => plugin.captureDocument(markdownView),
  });
}
module.exports = { layoutNotes, pickThread, MarginRail, editorRail, readingRail, DRAFT };
