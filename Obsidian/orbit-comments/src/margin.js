"use strict";
// Word/PDF-style sticky notes beside the text. One rail per main Markdown editor (the last child of
// its scrollDOM) or Reading view (inside .markdown-preview-view). Notes are absolutely positioned in
// that scroll container, so they scroll with the text and need no scroll handlers.
const { Component, setIcon } = require("obsidian");
const { liveMarkdown } = require("../../orbit-collab-core/comment-render");
const { createLiveEditor, SUBMIT_SHORTCUT } = require("../../orbit-collab-core/live-editor");
const { renderDiscussion, relativeTime } = require("../../orbit-collab-core/discussion");
const { personColor } = require("../../orbit-collab-core/person-style");
const { t, language } = require("../../orbit-collab-core/i18n");

const GAP = 8, GUTTER = 16, COMPACT_BELOW = 640, MARKER = 24, ESTIMATE = 96, QUOTE = 160, DRAFT = "orbit-comments-draft";
const POST_ERRORS = ["Identity or view changed. Recapture the passage; your text is kept.", "Enter a comment first."];
const conflicted = record => Object.keys(record?.conflicts || {}).length > 0;
const memberList = api => { try { return api?.getMembers?.() || []; } catch { return []; } };
// Aliases are user content: never pass them through t().
const labelOf = (members, login) => members.find(member => member?.id === login)?.label || (login ? `@${login}` : t("Unknown"));
const quoteOf = anchor => anchor.kind === "document" ? t("Whole document") : anchor.quote.length > QUOTE ? `${anchor.quote.slice(0, QUOTE - 1)}…` : anchor.quote;
function node(parent, tag, className, text) {
  const el = parent.ownerDocument.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = t(text);
  parent.appendChild(el); return el;
}
function iconButton(parent, icon, label, callback, className = "") {
  const el = node(parent, "button", `clickable-icon ${className}`.trim()); el.type = "button";
  el.title = t(label); el.setAttribute("aria-label", el.title); setIcon(el, icon);
  el.addEventListener("click", event => { event.preventDefault(); callback(event); });
  return el;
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

class NoteCard {
  constructor(rail, id) {
    this.rail = rail; this.id = id; this.expanded = false; this.document = false; this.created = "";
    this.owner = rail.owner.addChild(new Component());
    const el = this.el = node(rail.list, "article", "orbit-comments-note");
    el.tabIndex = 0; el.setAttribute("aria-expanded", "false");
    // Compact mode shows only this marker: comment count in the author's color.
    this.marker = node(el, "span", "orbit-comments-note-marker"); this.marker.setAttribute("aria-hidden", "true");
    const head = node(el, "div", "orbit-comments-note-head");
    this.author = node(head, "span", "orbit-comments-note-author");
    this.time = node(head, "time", "orbit-comments-note-time");
    this.fold = iconButton(head, "chevron-up", "Collapse thread", () => rail.collapse(id, { focus: true }), "orbit-comments-note-fold");
    this.body = node(el, "div", "orbit-comments-note-body markdown-rendered");
    this.status = node(el, "p", "orbit-comments-note-status");
    this.foot = node(el, "div", "orbit-comments-note-foot");
    this.thread = node(el, "div", "orbit-comments-note-thread");
    this.preview = liveMarkdown(rail.app, this.owner, this.body, () => rail.path);
    el.addEventListener("click", event => {
      if (rail.mode === "compact") { rail.openSidebar(id); return; }
      if (!this.expanded && !event.target?.closest?.("a, button, input, textarea, select")) rail.activate(id);
    });
    el.addEventListener("keydown", event => {
      if (event.key === "Escape" && this.expanded) { event.preventDefault(); rail.collapse(id, { focus: true }); return; }
      if (event.target !== el || this.expanded || (event.key !== "Enter" && event.key !== " ")) return;
      event.preventDefault();
      if (rail.mode === "compact") rail.openSidebar(id); else rail.activate(id, { focus: true });
    });
    el.addEventListener("mouseenter", () => rail.hover(id, true));
    el.addEventListener("mouseleave", () => rail.hover(id, false));
    rail.observe(el);
  }
  // Rerenders only what changed; the Markdown body renders again only when the root text changes.
  update(topic, api, members) {
    const root = topic.record, values = root?.values || {}, login = values.owner || "";
    const live = (topic.comments || []).filter(record => !record.values.deleted && !conflicted(record));
    const replies = live.filter(record => record.id !== root?.id).length;
    let reactions = { like: 0, dislike: 0 };
    try { reactions = api.comments.reactions(topic.id) || reactions; } catch { /* Counts are optional on a card. */ }
    const label = labelOf(members, login), at = root?.history?.[0]?.at || "", state = values.deleted ? "deleted" : conflicted(root) ? "conflict" : "";
    this.document = values.anchor?.kind === "document"; this.created = at;
    this.el.classList.toggle("is-resolved", Boolean(topic.resolved)); this.el.classList.toggle("is-document", this.document);
    if (this.login !== login || this.label !== label) {
      this.login = login; this.label = label; this.author.replaceChildren();
      try { api.renderPerson?.(this.author, login); } catch { /* Avatars are optional. */ }
      node(this.author, "span", "orbit-comments-note-name").textContent = label;
      this.el.style.setProperty("--orbit-person-hue", String(personColor(login, members)));
    }
    if (this.text !== values.text || this.state !== state) {
      this.text = values.text; this.state = state;
      this.status.hidden = !state; this.body.hidden = Boolean(state);
      this.status.textContent = state ? t(state === "deleted" ? "Comment deleted. Replies and history are retained." : "Comment has conflicting versions.") : "";
      if (!state) void this.preview.update(values.text || "");
    }
    const foot = JSON.stringify([replies, reactions.like, reactions.dislike, Boolean(topic.resolved), this.document, live.length, label, language()]);
    if (foot !== this.footSignature) {
      this.footSignature = foot; this.foot.replaceChildren();
      if (this.document) node(this.foot, "span", "orbit-comments-note-scope", "Whole document");
      if (replies) node(this.foot, "span", "orbit-comments-note-replies").textContent = t(replies === 1 ? "1 reply" : "{count} replies", { count: replies });
      for (const [value, icon] of [["like", "thumbs-up"], ["dislike", "thumbs-down"]]) {
        if (!reactions[value]) continue;
        const total = node(this.foot, "span", "orbit-comments-note-reaction"); setIcon(total, icon);
        node(total, "span", "").textContent = String(reactions[value]); total.title = `${t(value === "like" ? "Like" : "Dislike")} · ${reactions[value]}`;
      }
      if (topic.resolved) node(this.foot, "span", "orbit-comments-note-badge", "Resolved thread");
      this.marker.textContent = String(Math.max(1, live.length));
      this.el.setAttribute("aria-label", `${label} · ${t("Comments ({count})", { count: live.length })}`);
      this.fold.title = t("Collapse thread"); this.fold.setAttribute("aria-label", this.fold.title);
    }
    this.time.dateTime = at; this.time.textContent = at ? relativeTime(at) : "";
    this.time.title = at && Number.isFinite(Date.parse(at)) ? new Date(at).toLocaleString(language()) : "";
  }
  // Expanded notes host the shared discussion: replies, own edit/delete, resolve, reactions, composer.
  expand(open, { focus = false } = {}) {
    if (open === this.expanded || (open && !this.rail.alive)) return;
    this.expanded = open; this.el.classList.toggle("is-expanded", open); this.el.setAttribute("aria-expanded", String(open));
    if (!open) { const cleanup = this.discussion; this.discussion = null; cleanup?.(); return; }
    const rail = this.rail;
    this.discussion = renderDiscussion(this.thread, { app: rail.app, owner: this.owner, topicKind: "document", topicId: this.id, sourcePath: rail.path, drafts: rail.plugin.drafts,
      initiallyOpen: true, showComposer: true,
      // Escape in the composer folds the thread; fold the note after that handler returns.
      onToggle: next => { if (!next) rail.defer(() => rail.collapse(this.id, { focus: true })); } });
    this.discussion.open({ focus, scroll: false });
  }
  destroy() { this.expand(false); this.rail.unobserve(this.el); this.rail.owner.removeChild(this.owner); this.el.remove(); }
}

// A new comment written in place. Escape or Cancel keeps the text for the next draft on this note.
class DraftCard {
  constructor(rail, capture) {
    this.rail = rail; this.capture = capture; this.id = DRAFT; this.document = capture.anchor.kind === "document"; this.created = ""; this.busy = false; this.wantsFocus = true;
    const path = capture.anchor.path, kept = rail.plugin.composeDrafts;
    this.owner = rail.owner.addChild(new Component());
    const el = this.el = node(rail.list, "article", "orbit-comments-note is-draft is-expanded");
    el.setAttribute("aria-label", t("New comment"));
    el.style.setProperty("--orbit-person-hue", String(personColor(capture.actor)));
    node(el, "blockquote", "orbit-comments-note-quote").textContent = quoteOf(capture.anchor);
    this.editor = createLiveEditor(rail.app, el, { owner: this.owner, value: kept.get(path) || "", placeholder: t("Markdown and LaTeX are supported."), sourcePath: path,
      className: "orbit-discussion-live", inputClass: "orbit-discussion-input", previewClass: "orbit-discussion-preview",
      onChange: text => kept.set(path, text), onSubmit: () => { void this.post(); }, onEscape: () => rail.cancelDraft() });
    const actions = node(el, "div", "orbit-discussion-submit orbit-comments-note-actions");
    node(actions, "span", "orbit-discussion-hint").textContent = SUBMIT_SHORTCUT;
    const cancel = node(actions, "button", "", "Cancel"); cancel.type = "button"; cancel.addEventListener("click", () => rail.cancelDraft());
    this.postButton = node(actions, "button", "mod-cta", "Post comment"); this.postButton.type = "button";
    this.postButton.title = t("Post comment ({shortcut})", { shortcut: SUBMIT_SHORTCUT });
    this.postButton.addEventListener("click", () => { void this.post(); });
    this.error = node(el, "p", "orbit-discussion-error"); this.error.setAttribute("role", "alert"); this.error.hidden = true;
    el.addEventListener("keydown", event => { if (event.key === "Escape") { event.preventDefault(); rail.cancelDraft(); } });
    rail.observe(el);
  }
  async post() {
    const rail = this.rail;
    if (this.busy || !rail.alive || rail.draft !== this) return;
    const text = this.editor.getValue(); this.busy = true; this.postButton.disabled = true; this.error.hidden = true;
    try {
      const result = await rail.plugin.postCapture(this.capture, text);
      if (rail.alive && rail.draft === this) rail.posted(this, result);
    } catch (failure) {
      if (!rail.alive || rail.draft !== this) return;
      const message = failure instanceof Error ? failure.message : "";
      this.error.textContent = t(POST_ERRORS.includes(message) ? message : "Not saved. Your draft is kept; review identity, source and thread revisions before retrying.");
      this.error.hidden = false;
    } finally { this.busy = false; this.postButton.disabled = false; }
  }
  destroy() { this.rail.unobserve(this.el); this.rail.owner.removeChild(this.owner); this.el.remove(); }
}

class MarginRail {
  constructor(plugin, adapter) {
    this.plugin = plugin; this.app = plugin.app; this.adapter = adapter; this.alive = true;
    this.cards = new Map(); this.lines = new Map(); this.topics = []; this.items = [];
    this.activeId = ""; this.pendingActive = ""; this.mode = ""; this.modeKey = ""; this.path = ""; this.draft = null; this.frame = null; this.syncFrame = null;
    const scroller = adapter.scroller; this.doc = scroller.ownerDocument; this.win = this.doc.defaultView;
    this.owner = new Component();
    if (typeof plugin.addChild === "function") plugin.addChild(this.owner); else this.owner.load();
    const el = this.el = node(scroller, "div", `orbit-comments-margin is-${adapter.kind}`);
    el.setAttribute("role", "complementary"); el.setAttribute("aria-label", t("Comments"));
    // The outer editor never sees pointer or key input aimed at notes: its caret and selection stay put.
    for (const type of ["mousedown", "pointerdown", "keydown"]) el.addEventListener(type, event => event.stopPropagation());
    const header = this.header = node(el, "header", "orbit-comments-margin-header");
    this.title = node(header, "span", "orbit-comments-margin-title");
    this.attention = node(header, "button", "orbit-comments-margin-attention"); this.attention.type = "button"; this.attention.hidden = true;
    this.attention.addEventListener("click", () => this.openSidebar(""));
    const tools = node(header, "div", "orbit-comments-margin-tools");
    this.add = iconButton(tools, "message-square-plus", "Comment on the whole document", () => { void plugin.run(() => adapter.captureDocument()); });
    this.sidebar = iconButton(tools, "messages-square", "Open the comments list", () => this.openSidebar(""));
    const toggle = node(tools, "label", "orbit-comments-margin-resolved");
    this.resolved = node(toggle, "input", ""); this.resolved.type = "checkbox";
    this.resolvedLabel = node(toggle, "span", "", "Show resolved");
    this.resolved.addEventListener("change", () => { void plugin.updateSettings({ showResolved: this.resolved.checked }); });
    this.list = node(el, "div", "orbit-comments-margin-notes");
    this.observer = this.win?.ResizeObserver ? new this.win.ResizeObserver(() => this.schedule()) : null;
    adapter.init?.(this);
    plugin.rails?.add(this);
  }
  get shown() { return this.alive && (this.mode === "wide" || this.mode === "reserve"); }
  contains(el) { return Boolean(el) && this.adapter.scroller.contains(el); }
  observe(el) { try { this.observer?.observe(el); } catch { /* Old hosts have no observer. */ } }
  unobserve(el) { try { this.observer?.unobserve(el); } catch { /* Disconnected. */ } }
  defer(callback) { this.win?.setTimeout(() => { if (this.alive) callback(); }, 0); }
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
    const open = topics.filter(topic => !topic.resolved), attention = open.filter(topic => ["detached", "ambiguous"].includes(topic.source?.status)).length;
    this.title.textContent = t("Comments ({count})", { count: open.length });
    this.attention.hidden = !attention; this.attention.textContent = t("{count} need attention", { count: attention });
    this.resolved.checked = showResolved; this.resolvedLabel.textContent = t("Show resolved"); this.add.disabled = !api;
    for (const [button, label] of [[this.add, "Comment on the whole document"], [this.sidebar, "Open the comments list"]]) { button.title = t(label); button.setAttribute("aria-label", button.title); }
    this.el.setAttribute("aria-label", t("Comments"));
    // Detached and ambiguous threads get no note; the header counts them and opens the sidebar list.
    this.topics = topics.filter(topic => (showResolved || !topic.resolved) && ["attached", "pending"].includes(topic.source?.status));
    const members = memberList(api), keep = new Set();
    for (const topic of this.topics) {
      keep.add(topic.id);
      let card = this.cards.get(topic.id);
      if (!card) { card = new NoteCard(this, topic.id); this.cards.set(topic.id, card); }
      card.update(topic, api, members);
      if (topic.source?.status === "attached" && Number.isInteger(topic.source.line)) this.lines.set(topic.id, topic.source.line);
    }
    for (const [id, card] of this.cards) if (!keep.has(id)) { card.destroy(); this.cards.delete(id); if (this.activeId === id) this.activeId = ""; }
    if (this.topics.some(topic => topic.record?.values.anchor?.kind === "range")) this.adapter.revive?.(this);
    if (this.pendingActive && this.cards.has(this.pendingActive)) { const id = this.pendingActive; this.pendingActive = ""; if (this.activate(id)) return; }
    this.place();
  }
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
      if (!card.document && ref == null) { card.el.hidden = true; continue; }
      items.push({ id: topic.id, el: card.el, document: card.document, created: card.created, ref });
    }
    if (this.draft) items.push({ id: DRAFT, el: this.draft.el, document: this.draft.document, created: "", ref: this.draft.document ? null : this.adapter.draftRef() });
    this.items = items; this.schedule();
  }
  // Layout reads only (CM read phase or the start of a Reading frame).
  read() {
    if (!this.alive || !this.el.isConnected) return null;
    const { scroller } = this.adapter, box = scroller.getBoundingClientRect();
    if (!box.width || !scroller.clientWidth) return { hidden: true };
    const [sx, sy] = this.adapter.scale();
    const toY = y => (y - box.top) / sy + scroller.scrollTop, toX = x => (x - box.left) / sx + scroller.scrollLeft;
    const content = this.adapter.content()?.getBoundingClientRect(), extent = this.adapter.extent()?.getBoundingClientRect();
    return { width: scroller.clientWidth, contentRight: content ? toX(content.right) : 0, bottom: extent ? toY(extent.bottom) : 0,
      readable: Boolean(this.adapter.root?.classList.contains("is-readable-line-width")), header: this.header.offsetHeight || 0,
      tops: this.adapter.anchors(this.items, toY), heights: new Map(this.items.map(item => [item.id, item.el.offsetHeight || 0])) };
  }
  // Layout writes only. Returns true when the geometry changed and must be measured again.
  write(m) {
    if (!m || m.hidden || !this.alive) return false;
    const width = this.plugin.settings?.marginWidth || 280, key = `${m.width}|${width}|${m.readable}`;
    // Reserve mode keeps its text column until the pane, width or line length changes; then measure the
    // natural layout again, so the two modes never oscillate.
    if (this.mode === "reserve" && key !== this.modeKey) { this.reserve(false); this.mode = ""; return true; }
    if (this.mode !== "reserve") {
      const mode = m.width - m.contentRight >= width + 2 * GUTTER ? "wide" : m.width >= COMPACT_BELOW && this.adapter.root ? "reserve" : "compact";
      if (mode !== this.mode) { this.setMode(mode, key, width); if (mode === "reserve") return true; }
    }
    const compact = this.mode === "compact";
    const left = compact ? m.width - MARKER - 4 : this.mode === "wide" ? m.contentRight + Math.min(48, Math.max(GUTTER, (m.width - m.contentRight - width) / 2)) : m.width - width - GUTTER;
    this.el.style.left = `${Math.max(0, Math.round(left))}px`; this.el.style.width = `${compact ? MARKER : width}px`;
    const placed = layoutNotes(this.items.filter(item => m.tops.has(item.id)).map(item => ({ id: item.id, anchor: m.tops.get(item.id), height: m.heights.get(item.id) || (compact ? MARKER : ESTIMATE), document: item.document, created: item.created })),
      { activeId: compact ? "" : this.draft ? DRAFT : this.activeId, gap: compact ? 2 : GAP, top: compact ? 0 : m.header + GAP });
    const tops = new Map(placed.map(note => [note.id, note]));
    let bottom = m.bottom;
    for (const item of this.items) {
      const note = tops.get(item.id); item.el.hidden = !note;
      if (note) { item.el.style.top = `${Math.round(note.top)}px`; bottom = Math.max(bottom, note.top + note.height + GAP); }
    }
    this.el.style.height = `${Math.ceil(Math.max(0, bottom))}px`;
    if (this.draft?.wantsFocus && tops.has(DRAFT)) { const draft = this.draft; draft.wantsFocus = false; this.defer(() => { if (this.draft === draft) draft.editor.focus(); }); }
    return false;
  }
  setMode(mode, key, width) {
    const shown = this.shown;
    this.mode = mode; this.modeKey = key; this.reserve(mode === "reserve", width);
    this.el.classList.toggle("is-compact", mode === "compact");
    if (mode === "compact") {
      for (const card of this.cards.values()) card.expand(false);
      this.activeId = "";
      if (this.draft) this.defer(() => this.draftToSidebar());
    }
    if (shown !== this.shown) this.defer(() => this.plugin.syncBubbles?.());
  }
  // The text column makes room: a class on the editor or preview root sets margin-inline-end on its sizer.
  reserve(on, width = 0) {
    const root = this.adapter.root; if (!root) return;
    root.classList.toggle("orbit-comments-reserve", on);
    if (on) root.style.setProperty("--orbit-comments-reserve", `${width + 2 * GUTTER}px`); else root.style.removeProperty("--orbit-comments-reserve");
  }
  activate(id, { focus = false } = {}) {
    const card = this.cards.get(id);
    if (!this.shown || !card || card.el.hidden && !this.items.some(item => item.id === id)) return false;
    for (const [other, entry] of this.cards) if (other !== id) entry.expand(false);
    this.activeId = id;
    for (const entry of this.cards.values()) entry.el.classList.toggle("is-active", entry.id === id);
    card.expand(true, { focus });
    this.place();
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
    this.plugin.composeDrafts.delete(draft.capture.anchor.path);
    this.place(); this.requestSync();
  }
  // A pane narrowed to compact mode moves an open draft to the sidebar composer with its text.
  draftToSidebar() {
    const draft = this.draft; if (!draft || this.shown) return;
    const { anchor, api, actor } = draft.capture, text = this.plugin.composeDrafts.get(anchor.path) || "";
    this.draft = null; draft.destroy(); this.adapter.setDraft(null); this.place();
    void this.plugin.run(async () => {
      const view = await this.plugin.open({ path: anchor.path }); view.stage(anchor, api, actor);
      if (text && !view.editor.getValue().trim()) view.editor.setValue(text);
    });
  }
  openSidebar(topicId) { void this.plugin.run(() => this.plugin.open(topicId ? { topicId, focus: false } : { path: this.path })); }
  destroy() {
    if (!this.alive) return;
    this.alive = false;
    if (this.syncFrame !== null) this.win?.cancelAnimationFrame?.(this.syncFrame);
    if (this.frame !== null) this.win?.cancelAnimationFrame?.(this.frame);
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
    ref: topic => cm.anchors.get(topic.id)?.from ?? null,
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
    focus: () => { try { view.focus(); } catch { /* Destroyed editor. */ } },
    captureDocument: () => {
      const source = cm.ctx?.source;
      if (!source?.editor) throw new Error("Open a Markdown source editor first.");
      return plugin.captureEditor(source.editor, source, false);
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
  return new MarginRail(plugin, {
    kind: "reading", scroller, root: scroller,
    // Reading view has no editor geometry events: pane resizes and section renders re-layout through these.
    init: rail => { rail.observe(scroller); if (sizer() !== scroller) rail.observe(sizer()); },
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
      const attached = topic.source?.status === "attached", line = attached ? topic.source.line : rail.lines.get(topic.id);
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
    // One read-then-write pass per frame; a changed geometry is measured again in the same frame.
    request(rail) {
      if (rail.frame !== null || !rail.win?.requestAnimationFrame) return;
      rail.frame = rail.win.requestAnimationFrame(() => { rail.frame = null; for (let i = 0; i < 4 && rail.write(rail.read()); i++); });
    },
    highlight: id => {
      for (const line of scroller.ownerDocument.body?.querySelectorAll?.(".orbit-comment-reading-line") || []) line.classList.toggle("is-hovered", Boolean(id) && (line.dataset.orbitTopics || "").split(" ").includes(id));
    },
    provisional: (id, anchor, rail) => {
      const snapshot = plugin.sourceSnapshots?.get(anchor.path);
      if (anchor.kind === "range" && snapshot) rail.lines.set(id, snapshot.text.slice(0, anchor.from).split("\n").length - 1);
    },
    captureDocument: () => plugin.captureDocument(markdownView),
  });
}
module.exports = { layoutNotes, MarginRail, editorRail, readingRail, DRAFT };
