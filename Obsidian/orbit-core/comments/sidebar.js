"use strict";

const { Component, ItemView, MarkdownView, setIcon } = require("obsidian");
const { eventsOf } = require("./edition");
const { t } = require("../runtime/i18n");
const { nextFrame } = require("../runtime/frame");
const kit = require("../collab/ui-kit");
const { chip } = require("../ui/controls");
const { leafVisible } = require("../runtime/visibility");

const SIDEBAR_VIEW = "orbit-comments-sidebar";
const RELOAD_MS = 80, PAGE = 30;
const STATE_TONES = Object.freeze({ open: "accent", resolved: "green", detached: "orange", moved: "yellow" });
const STATE_LABELS = Object.freeze({ open: "Unresolved", resolved: "Resolved", detached: "Detached", moved: "Passage moved" });
const { BLOCK_LABELS } = require("./block-labels");
const discussion = () => require("./discussion");
const passageChanges = () => require("./passage-changes");
const quoteFold = () => require("./quote-fold");
const quoteText = () => require("./quote-text");
const agentTags = () => require("../collab/agent-tags");
const documentState = () => require("../collab/document-state");
const windowed = () => require("../ui/windowed-list");

function node(parent, tag, className, text) {
  const el = parent.ownerDocument.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = t(text);
  parent.appendChild(el);
  return el;
}

const interactive = target => Boolean(target?.closest?.("a, button, input, textarea, select, label, [contenteditable='true'], .orbit-discussion, .orbit-ui-agent-tags"));
const lines = anchor => anchor.startLine ? (anchor.endLine && anchor.endLine !== anchor.startLine ? t("Lines {from}–{to}", { from: anchor.startLine, to: anchor.endLine }) : t("Line {line}", { line: anchor.startLine })) : "";

function stateOf(thread) {
  if (thread.state === "resolved") return "resolved";
  if (thread.anchor.detached) return "detached";
  return thread.anchor.status === "moved" && thread.anchor.follow?.state !== "followed" ? "moved" : "open";
}

function placeOf(thread) {
  if (thread.anchor.mode === "document") return -1;
  if (Number.isInteger(thread.anchor.from)) return thread.anchor.from;
  const line = thread.anchor.fallback?.startLine ?? thread.anchor.lastLine ?? 0;
  return line * 1e6;
}

class CommentsSidebarView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin; this.path = ""; this.state = "open"; this.flags = new Set(); this.text = ""; this.threads = []; this.shown = [];
    this.cards = new Map(); this.revision = ""; this.timer = null; this.loading = 0; this.drawn = 0; this.focusId = ""; this.visible = false;
    this.openQuotes = new Set(); this.readText = null;
  }
  getViewType() { return SIDEBAR_VIEW; }
  getDisplayText() { return t("Comments"); }
  getIcon() { return "message-square"; }
  async onOpen() {
    const root = this.contentEl;
    root.empty?.(); root.classList.add("orbit-comments-sidebar");
    const bar = this.bar = kit.toolbar(root, {});
    const head = this.head = node(bar.start, "div", "orbit-comments-sidebar-title");
    this.titleEl = node(head, "span", "orbit-comments-sidebar-note"); this.countEl = node(head, "span", "orbit-ui-count");
    this.addButton = kit.iconButton(bar.end, { icon: "message-square-plus", label: t("Comment on the selection or the whole document"), size: "small", onClick: () => { void this.plugin.run(() => this.plugin.captureActive(true)); } });
    this.addButton.dataset.action = "comment";
    this.structureButton = kit.iconButton(bar.end, { icon: "box-select", label: t("Comment on a structure"), size: "small", onClick: () => { void this.plugin.run(() => this.plugin.startStructureMode(this.plugin.lastMarkdown || undefined)); } });
    this.structureButton.dataset.action = "structure";
    const filters = this.filterBar = kit.toolbar(root, {});
    filters.el.classList.add("orbit-comments-sidebar-filters");
    this.stateControl = kit.segmented(filters.start, { label: t("Filter"), value: this.state, options: [{ id: "open", label: t("Unresolved") }, { id: "resolved", label: t("Resolved") }, { id: "all", label: t("All") }], onChange: id => { this.state = id; if (id !== "open" && !this.thawed?.has(this.path)) { this.revision = ""; void this.reload(); } else this.render(); } });
    this.stateControl.el.dataset.group = "state";
    const chips = node(filters.end, "div", "orbit-comments-sidebar-chips");
    chips.setAttribute("role", "group"); chips.setAttribute("aria-label", t("Show only")); chips.dataset.fold = "1";
    this.flagButtons = new Map();
    for (const [id, label, icon] of [["mine", "Mine", "user"], ["agents", "Agents", "bot"], ["detached", "Detached", "unlink"]]) {
      const button = kit.iconButton(chips, { icon, label: t(label), size: "small", pressed: false, onClick: () => { if (this.flags.has(id)) this.flags.delete(id); else this.flags.add(id); button.setAttribute("aria-pressed", String(this.flags.has(id))); this.render(); } });
      button.title = t(label); button.dataset.filter = id; this.flagButtons.set(id, button);
    }
    const search = this.searchBox = kit.search(filters.end, { placeholder: t("Search comments"), onInput: value => { this.text = String(value || "").trim().toLowerCase(); this.render(); }, delay: 120 });
    (search.el || search).classList?.add("orbit-comments-sidebar-search");
    this.status = node(root, "p", "orbit-comments-sidebar-status"); this.status.setAttribute("role", "status");
    this.list = node(root, "div", "orbit-comments-sidebar-list"); this.list.setAttribute("role", "list"); this.list.setAttribute("aria-label", t("Comments"));
    this.more = windowed().sentinel(root, { root: this.contentEl, more: () => this.drawMore(), label: count => t("Show {count} more", { count }) });
    for (const name of eventsOf("sidebar", this.plugin?.adapter || undefined)) this.registerEvent(this.app.workspace.on(name, () => this.schedule()));
    this.registerEvent(this.app.workspace.on("active-leaf-change", leaf => this.follow(leaf)));
    this.registerEvent(this.app.workspace.on("file-open", () => this.follow()));
    this.registerEvent(this.app.workspace.on("layout-change", () => this.plugin.sidebarVisibility?.()));
    const Observer = this.contentEl.ownerDocument.defaultView?.ResizeObserver;
    if (Observer) { this.observer = new Observer(() => this.plugin.sidebarVisibility?.()); this.observer.observe(this.contentEl); }
    this.follow();
    this.plugin.sidebarVisibility?.();
  }
  async onClose() {
    clearTimeout(this.timer); this.timer = null;
    this.observer?.disconnect(); this.observer = null;
    for (const card of this.cards.values()) card.dispose();
    this.cards.clear(); this.more?.dispose?.(); this.bar?.destroy?.(); this.filterBar?.destroy?.(); this.searchBox?.destroy?.();
    this.plugin.sidebarVisibility?.(this);
  }
  isShown() { return Boolean(this.contentEl?.isConnected) && leafVisible(this) && this.contentEl.clientWidth > 0; }
  follow(leaf = null) {
    const view = leaf?.view instanceof MarkdownView ? leaf.view : this.app.workspace.getActiveViewOfType?.(MarkdownView) || null;
    const path = view?.file?.path || (leaf ? this.path : this.plugin.lastMarkdown?.file?.path || this.path);
    if (path && path !== this.path) { this.path = path; this.focusId = ""; this.revision = ""; this.reload(); }
    else if (!this.path) this.render();
  }
  setPath(path) { if (typeof path === "string" && path && path !== this.path) { this.path = path; this.focusId = ""; this.revision = ""; this.reload(); } }
  schedule() { clearTimeout(this.timer); this.timer = setTimeout(() => { this.timer = null; this.reload(); }, RELOAD_MS); }
  async reload() {
    const api = this.plugin.provider(), path = this.path, ticket = ++this.loading;
    if (!api || !path) { this.threads = []; this.render(); return; }
    let revision = "";
    try { revision = `${path}|${api.comments.threadsRevision?.() || ""}|${api.getActor?.() || ""}`; } catch { revision = ""; }
    if (revision && revision === this.revision) return;
    let threads = [];
    const thaw = this.state !== "open";
    try { threads = typeof api.comments.pathThreads === "function" ? await api.comments.pathThreads(path, { thaw }) : []; }
    catch (error) { if (ticket === this.loading) this.showStatus(error?.message || "The comments could not be read."); return; }
    if (ticket !== this.loading || path !== this.path) return;
    if (thaw) (this.thawed ||= new Set()).add(path);
    if (typeof this.plugin?.sourceSnapshots?.get?.(path)?.text !== "string") {
      let text = null;
      try { const file = this.app.vault.getAbstractFileByPath(path); text = file && typeof this.app.vault.cachedRead === "function" ? await this.app.vault.cachedRead(file) : null; } catch { text = null; }
      if (ticket !== this.loading || path !== this.path) return;
      this.readText = typeof text === "string" ? { path, text } : null;
    }
    this.revision = revision; this.threads = threads.sort((a, b) => placeOf(a) - placeOf(b) || String(a.createdAt).localeCompare(String(b.createdAt)));
    this.render();
    this.applyWanted();
  }
  showStatus(text) { this.status.textContent = text ? t(text) : ""; this.status.hidden = !text; }
  noteText() {
    const snapshot = this.plugin?.sourceSnapshots?.get?.(this.path);
    if (typeof snapshot?.text === "string") return snapshot.text;
    return this.readText?.path === this.path ? this.readText.text : null;
  }
  quoteToggled(id, open) { if (open) this.openQuotes.add(id); else this.openQuotes.delete(id); }
  matches(thread, actor) {
    const state = stateOf(thread);
    if (this.state === "open" && thread.state !== "open") return false;
    if (this.state === "resolved" && thread.state !== "resolved") return false;
    if (this.flags.has("mine") && !thread.comments.some(comment => comment.authors.includes(actor))) return false;
    if (this.flags.has("agents") && !thread.comments.some(comment => comment.authors.includes("agent"))) return false;
    if (this.flags.has("detached") && state !== "detached") return false;
    if (this.text) {
      const haystack = [thread.anchor.quote, thread.anchor.original, ...thread.comments.map(comment => `${comment.body} ${comment.author}`)].join("\n").toLowerCase();
      if (!haystack.includes(this.text)) return false;
    }
    return true;
  }
  render() {
    if (!this.list) return;
    const api = this.plugin.provider(), actor = api?.getActor?.() || "", file = this.path ? this.app.vault.getAbstractFileByPath(this.path) : null;
    this.titleEl.textContent = file?.basename || t("Comments");
    this.titleEl.title = this.path;
    const commentable = Boolean(api && this.path && api.comments?.document?.(this.path));
    this.addButton.disabled = !commentable; this.structureButton.disabled = !commentable;
    this.shown = commentable ? this.threads.filter(thread => this.matches(thread, actor)) : [];
    const open = this.threads.filter(thread => thread.state === "open").length;
    this.countEl.textContent = open ? String(open) : ""; this.countEl.hidden = !open;
    if (!api) this.showStatus("Enable Orbit Identity to read comments.");
    else if (!this.path) this.showStatus("Open a note to see its comments.");
    else if (!commentable) this.showStatus("This note is outside the shared workspace, so it has no comments.");
    else if (!this.threads.length) this.showStatus("No comments on this note yet. Select text and comment on it.");
    else if (!this.shown.length) this.showStatus("No comments match these filters.");
    else this.showStatus("");
    const keep = new Set(this.shown.map(thread => thread.id));
    for (const [id, card] of this.cards) if (!keep.has(id)) { card.dispose(); this.cards.delete(id); }
    this.drawn = Math.min(this.shown.length, Math.max(PAGE, this.drawn, this.focusIndex() + 1));
    this.place();
  }
  focusIndex() { return this.focusId ? this.shown.findIndex(thread => thread.id === this.focusId) : -1; }
  drawMore() { this.drawn = Math.min(this.shown.length, this.drawn + PAGE); this.place(); }
  place() {
    const api = this.plugin.provider();
    let previous = null;
    this.shown.forEach((thread, index) => {
      let card = this.cards.get(thread.id);
      if (index >= this.drawn) { if (card) { card.dispose(); this.cards.delete(thread.id); } return; }
      if (!card) { card = new SidebarCard(this, thread.id); this.cards.set(thread.id, card); }
      card.update(thread, api);
      const anchor = previous ? previous.el.nextSibling : this.list.firstChild;
      if (card.el !== anchor) this.list.insertBefore(card.el, anchor);
      previous = card;
    });
    this.more?.update?.(this.shown.length - Math.min(this.drawn, this.shown.length));
    this.markFocus();
  }
  focusContent() {
    const pick = () => this.list?.querySelector(".orbit-comments-card.is-active") || this.list?.querySelector(".orbit-comments-card") || this.searchBox?.input || null;
    const focus = () => { const target = pick(); if (target && !this.contentEl.contains(this.contentEl.ownerDocument.activeElement)) target.focus({ preventScroll: false }); };
    focus();
    nextFrame(this.contentEl.ownerDocument.defaultView, () => { if (this.contentEl.isConnected) focus(); });
    return Boolean(pick());
  }
  focusThread(topicId, { scroll = true } = {}) {
    if (!topicId) return false;
    this.focusId = topicId;
    const index = this.focusIndex();
    if (index >= this.drawn) { this.drawn = index + 1; this.place(); }
    this.markFocus();
    const card = this.cards.get(topicId);
    if (card && scroll) card.el.scrollIntoView?.({ block: "nearest" });
    return Boolean(card);
  }
  revealThread(topicId, { commentId = "" } = {}) {
    if (!topicId) return false;
    this.wanted = { topicId, commentId };
    this.applyWanted();
    return true;
  }
  applyWanted() {
    const wanted = this.wanted;
    if (!wanted || !this.list) return;
    const thread = this.threads.find(item => item.id === wanted.topicId);
    if (!thread) return;
    if (!this.shown.some(item => item.id === wanted.topicId)) {
      this.flags.clear(); for (const button of this.flagButtons?.values() || []) button.setAttribute("aria-pressed", "false");
      if (this.text) { this.text = ""; this.searchBox?.set?.(""); }
      if (!this.matches(thread, this.plugin.provider()?.getActor?.() || "")) { this.state = "all"; this.stateControl?.set?.("all"); }
      this.wanted = null; this.focusId = wanted.topicId; this.render(); this.wanted = wanted;
    }
    this.wanted = null;
    this.focusThread(wanted.topicId);
    const card = this.cards.get(wanted.topicId);
    if (!card) return;
    try { card.discussion?.open?.({ focus: false, scroll: false }); } catch {}
    if (wanted.commentId) setTimeout(() => { if (card.el.isConnected) this.plugin.flashComment?.(card.thread, wanted.commentId, card.discussion); }, 120);
  }
  markFocus() { for (const [id, card] of this.cards) { const on = id === this.focusId; card.el.classList.toggle("is-active", on); if (on) card.el.setAttribute("aria-current", "true"); else card.el.removeAttribute("aria-current"); } }
}

let cardSerial = 0;

class SidebarCard {
  constructor(view, id) {
    this.view = view; this.id = id; this.key = "";
    this.owner = view.addChild(new Component());
    const el = this.el = view.list.ownerDocument.createElement("article");
    el.className = "orbit-comments-card"; el.dataset.topicId = id; el.setAttribute("role", "listitem"); el.tabIndex = 0;
    this.name = node(el, "span", "orbit-comments-sr"); this.name.id = `orbit-comments-card-${++cardSerial}`; el.setAttribute("aria-labelledby", this.name.id);
    this.top = node(el, "div", "orbit-comments-card-top");
    this.quote = node(el, "div", "orbit-comments-card-quote orbit-ui-markdown");
    this.thread = node(el, "div", "orbit-comments-card-thread");
    const actions = node(el, "div", "orbit-comments-card-actions");
    this.resolveButton = kit.button(actions, { label: t("Mark as resolved"), icon: "check-circle-2", variant: "quiet", size: "small", onClick: () => this.toggleResolved() });
    this.resolveButton.dataset.action = "resolve";
    this.reveal = kit.button(actions, { label: t("Show in the note"), icon: "locate", variant: "quiet", size: "small", onClick: () => this.open() });
    this.reveal.dataset.action = "reveal";
    this.changesButton = kit.button(actions, { label: t("Show changes"), icon: "git-compare", variant: "quiet", size: "small", onClick: () => this.toggleChanges() });
    this.changesButton.dataset.action = "passage-changes"; this.changesButton.hidden = true;
    this.changesBox = node(el, "div", "orbit-comments-card-changes"); this.changesBox.hidden = true;
    el.addEventListener("click", event => { if (!interactive(event.target) && !event.defaultPrevented) this.open(); });
    el.addEventListener("keydown", event => { if (event.target === el && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); this.open(); } });
  }
  toggleChanges() {
    const follow = this.thread_?.anchor?.follow;
    if (!this.changesBox.hidden || !follow) { this.changesBox.hidden = true; this.changesBox.replaceChildren(); return; }
    const ended = follow.state === "ended", plugin = this.view.plugin, path = this.thread_.path;
    passageChanges().renderPassageChanges(this.changesBox, { before: follow.original || this.thread_.anchor.original, after: ended ? follow.last?.text || "" : this.thread_.anchor.quote || follow.last?.text || "", ended });
    const history = kit.button(this.changesBox, { label: t("Edit history since then"), icon: "history", variant: "quiet", size: "small", onClick: () => { void plugin.run(() => plugin.openNoteChanges(path, { since: Number.isFinite(follow.sinceAt) ? follow.sinceAt - 1 : undefined })); } });
    history.dataset.action = "history-since";
    this.changesBox.hidden = false;
  }
  open() { this.view.focusId = this.id; this.view.markFocus(); void this.view.plugin.run(() => this.view.plugin.reveal({ topicId: this.id })); }
  toggleResolved() {
    const plugin = this.view.plugin, thread = this.thread_;
    if (!thread) return;
    void plugin.run(async () => {
      const api = plugin.requireProvider(), record = api.get("comment", this.id);
      if (!record) throw new Error(t("This item no longer exists. Refresh to see the current list."));
      let revision = {};
      try { revision = api.comments.revision("document", this.id); } catch { revision = {}; }
      await api.comments.resolve(this.id, !record.values.resolved, { ...revision, expectedHeads: [...record.heads] });
    });
  }
  update(thread, api) {
    const root = thread.comments[0], state = stateOf(thread), members = api?.getMembers?.() || [], actor = api?.getActor?.() || "";
    this.thread_ = thread;
    const offers = Boolean(passageChanges().followStatus(thread.anchor.follow));
    this.changesButton.hidden = !offers;
    if (!offers && !this.changesBox.hidden) { this.changesBox.hidden = true; this.changesBox.replaceChildren(); }
    const canResolve = Boolean(root && actor) && (root.author === actor || api?.isAdmin?.(actor) === true);
    const resolved = thread.state === "resolved";
    this.resolveButton.hidden = !canResolve || root?.conflicted;
    const resolveLabel = this.resolveButton.querySelector(".orbit-ui-btn-label");
    if (resolveLabel) resolveLabel.textContent = t(resolved ? "Reopen" : "Mark as resolved");
    this.resolveButton.setAttribute("aria-label", t(resolved ? "Reopen" : "Mark as resolved"));
    const quote = quoteText().threadQuote(thread.anchor, this.view.noteText());
    const key = JSON.stringify([state, quote.markdown, quote.full.length, quote.source, thread.path, thread.anchor.headings, thread.anchor.startLine, thread.anchor.endLine, thread.anchor.fallback, root?.authors, root?.agent, root?.author, root?.createdAt, thread.anchor.mode, documentState().documentStateKey(thread.document || {}), thread.anchor.follow ? [thread.anchor.follow.state, thread.anchor.follow.rule, thread.anchor.follow.changed, thread.anchor.follow.endedAt] : null]);
    if (key !== this.key) {
      this.key = key;
      this.top.replaceChildren();
      const badge = chip(this.top, { text: t(STATE_LABELS[state]), tone: STATE_TONES[state], size: "s" });
      badge.dataset.state = state;
      if (thread.document) documentState().documentStateChip(this.top, thread.document);
      const followed = passageChanges().followStatus(thread.anchor.follow);
      if (followed) { const mark = chip(this.top, { text: t(followed.label), tone: followed.tone, size: "s", title: followed.detail }); mark.dataset.follow = thread.anchor.follow.state; }
      const meta = node(this.top, "span", "orbit-comments-card-meta");
      const parts = [thread.anchor.mode === "document" ? t("Whole document") : thread.anchor.headings.join(" › "), lines(thread.anchor), thread.anchor.mode === "structure" && BLOCK_LABELS[thread.anchor.block] ? t(BLOCK_LABELS[thread.anchor.block]) : ""].filter(Boolean);
      meta.textContent = parts.join(" · ");
      if (root?.createdAt) { const time = node(this.top, "time", "orbit-comments-card-time"); time.dateTime = root.createdAt; time.textContent = kit.relativeTime(Date.parse(root.createdAt)); time.title = new Date(root.createdAt).toLocaleString(); }
      const shown = thread.anchor.quote || thread.anchor.original;
      this.quote.hidden = !quote.markdown;
      this.quote.classList.toggle("is-original", quote.source === "original");
      if (quote.markdown) {
        this.quoteView ||= quoteFold().quoteRenderer(this.view.app, this.owner, this.quote, { sourcePath: thread.path, expanded: this.view.openQuotes.has(this.id), onToggle: open => this.view.quoteToggled(this.id, open) });
        void this.quoteView.update(quote.markdown, quote.full);
      }
      const who = root?.agent ? agentTags().agentTagsLabel(root.agent, root.authors) : discussion().labelOf(members, root?.author || "");
      this.name.textContent = [t(STATE_LABELS[state]), who, meta.textContent, shown ? shown.slice(0, 120) : ""].filter(Boolean).join(", ");
    }
    if (!this.discussion) this.discussion = this.view.plugin.renderDiscussion(this.thread, { owner: this.view, topicKind: "document", topicId: this.id, sourcePath: thread.path, drafts: this.view.plugin.drafts, initiallyOpen: true, collapsed: true, peek: 2, pinRoot: true, foldStyle: "link" });
  }
  dispose() {
    try { if (typeof this.discussion === "function") this.discussion(); else this.discussion?.dispose?.(); } catch {}
    this.quoteView = null;
    try { this.view.removeChild(this.owner); } catch {}
    this.discussion = null; this.el.remove();
  }
}

module.exports = { SIDEBAR_VIEW, CommentsSidebarView };
