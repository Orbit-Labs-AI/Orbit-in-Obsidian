"use strict";

const { Component, ItemView, MarkdownView } = require("obsidian");
const { eventsOf } = require("./edition");
const { t, language } = require("../runtime/i18n");
const { nextFrame } = require("../runtime/frame");
const kit = require("../collab/ui-kit");
const { chip } = require("../ui/controls");
const { leafVisible } = require("../runtime/visibility");
const { BLOCK_LABELS } = require("./block-labels");
const { node, setLabel } = require("./comment-panel");

const SIDEBAR_VIEW = "orbit-comments-sidebar", RELOAD_MS = 80, PAGE = 30;
const STATE_TONES = Object.freeze({ open: "accent", resolved: "green", detached: "orange", moved: "yellow" });
const STATE_LABELS = Object.freeze({ open: "Unresolved", resolved: "Resolved", detached: "Detached", moved: "Passage moved" });
const interactive = el => Boolean(el?.closest?.("a, button, input, textarea, select, label, [contenteditable='true'], .orbit-discussion, .orbit-ui-agent-tags"));
const lines = a => a.startLine ? (a.endLine && a.endLine !== a.startLine ? t("Lines {from}–{to}", { from: a.startLine, to: a.endLine }) : t("Line {line}", { line: a.startLine })) : "";
const stateOf = th => th.state === "resolved" ? "resolved" : th.anchor.detached ? "detached" : th.anchor.status === "moved" && th.anchor.follow?.state !== "followed" ? "moved" : "open";
const placeOf = th => th.anchor.mode === "document" ? -1 : Number.isInteger(th.anchor.from) ? th.anchor.from : (th.anchor.fallback?.startLine ?? th.anchor.lastLine ?? 0) * 1e6;

class CommentsSidebarView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin; this.path = this.text = this.revision = this.focusId = ""; this.state = "open";
    this.flags = new Set(); this.openQuotes = new Set(); this.threads = []; this.shown = []; this.cards = new Map();
    this.timer = this.readText = null; this.loading = this.drawn = 0; this.visible = false;
  }
  getViewType() { return SIDEBAR_VIEW; }
  getDisplayText() { return t("Comments"); }
  getIcon() { return "message-square"; }
  async onOpen() {
    const root = this.contentEl; root.empty?.(); root.classList.add("orbit-comments-sidebar");
    const bar = this.bar = kit.toolbar(root, {}), head = this.head = node(bar.start, "div", "orbit-comments-sidebar-title");
    this.titleEl = node(head, "span", "orbit-comments-sidebar-note"); this.countEl = node(head, "span", "orbit-ui-count");
    this.addButton = kit.iconButton(bar.end, { icon: "message-square-plus", label: t("Comment on the selection or the whole document"), size: "small", onClick: () => { void this.plugin.run(() => this.plugin.captureActive(true)); } });
    this.addButton.dataset.action = "comment";
    this.structureButton = kit.iconButton(bar.end, { icon: "box-select", label: t("Comment on a structure"), size: "small", onClick: () => { void this.plugin.run(() => this.plugin.startStructureMode(this.plugin.lastMarkdown || undefined)); } });
    this.structureButton.dataset.action = "structure";
    const filters = this.filterBar = kit.toolbar(root, {}); filters.el.classList.add("orbit-comments-sidebar-filters");
    this.stateControl = kit.segmented(filters.start, { label: t("Filter"), value: this.state, options: [{ id: "open", label: t("Unresolved") }, { id: "resolved", label: t("Resolved") }, { id: "all", label: t("All") }],
      onChange: id => { this.state = id; if (id !== "open" && !this.thawed?.has(this.path)) { this.revision = ""; void this.reload(); } else this.render(); } });
    this.stateControl.el.dataset.group = "state";
    const chips = node(filters.end, "div", "orbit-comments-sidebar-chips");
    chips.setAttribute("role", "group"); chips.setAttribute("aria-label", t("Show only")); chips.dataset.fold = "1";
    this.flagButtons = new Map();
    for (const [id, label, icon] of [["mine", "Mine", "user"], ["agents", "Agents", "bot"], ["detached", "Detached", "unlink"]]) {
      const btn = kit.iconButton(chips, { icon, label: t(label), size: "small", pressed: false, onClick: () => { this.flags.has(id) ? this.flags.delete(id) : this.flags.add(id); btn.setAttribute("aria-pressed", String(this.flags.has(id))); this.render(); } });
      btn.title = t(label); btn.dataset.filter = id; this.flagButtons.set(id, btn);
    }
    const search = this.searchBox = kit.search(filters.end, { placeholder: t("Search comments"), onInput: v => { this.text = String(v || "").trim().toLowerCase(); this.render(); }, delay: 120 });
    (search.el || search).classList?.add("orbit-comments-sidebar-search");
    this.status = node(root, "p", "orbit-comments-sidebar-status"); this.status.setAttribute("role", "status");
    this.list = node(root, "div", "orbit-comments-sidebar-list"); this.list.setAttribute("role", "list"); this.list.setAttribute("aria-label", t("Comments"));
    this.more = require("../ui/windowed-list").sentinel(root, { root: this.contentEl, more: () => this.drawMore(), label: c => t("Show {count} more", { count: c }) });
    for (const n of eventsOf("sidebar", this.plugin?.adapter || undefined)) this.registerEvent(this.app.workspace.on(n, () => this.schedule()));
    this.registerEvent(this.app.workspace.on("orbit-language:changed", () => this.render()));
    this.registerEvent(this.app.workspace.on("active-leaf-change", l => this.follow(l)));
    this.registerEvent(this.app.workspace.on("file-open", () => this.follow()));
    this.registerEvent(this.app.workspace.on("layout-change", () => this.plugin.sidebarVisibility?.()));
    const Obs = this.contentEl.ownerDocument.defaultView?.ResizeObserver;
    if (Obs) { this.observer = new Obs(() => this.plugin.sidebarVisibility?.()); this.observer.observe(this.contentEl); }
    this.follow(); this.plugin.sidebarVisibility?.();
  }
  async onClose() {
    clearTimeout(this.timer); this.timer = null; this.observer?.disconnect(); this.observer = null;
    for (const c of this.cards.values()) c.dispose();
    this.cards.clear(); this.more?.dispose?.(); this.bar?.destroy?.(); this.filterBar?.destroy?.(); this.searchBox?.destroy?.();
    this.plugin.sidebarVisibility?.(this);
  }
  isShown() { return Boolean(this.contentEl?.isConnected) && leafVisible(this) && this.contentEl.clientWidth > 0; }
  follow(leaf = null) {
    const view = leaf?.view instanceof MarkdownView ? leaf.view : this.app.workspace.getActiveViewOfType?.(MarkdownView) || null;
    const path = view?.file?.path || (leaf ? this.path : this.plugin.lastMarkdown?.file?.path || this.path);
    if (path && path !== this.path) { this.path = path; this.focusId = this.revision = ""; this.reload(); } else if (!this.path) this.render();
  }
  setPath(p) { if (typeof p === "string" && p && p !== this.path) { this.path = p; this.focusId = this.revision = ""; this.reload(); } }
  schedule() { clearTimeout(this.timer); this.timer = setTimeout(() => { this.timer = null; this.reload(); }, RELOAD_MS); }
  async reload() {
    const api = this.plugin.provider(), path = this.path, ticket = ++this.loading;
    if (!api || !path) { this.threads = []; this.render(); return; }
    let rev = ""; try { rev = `${path}|${api.comments.threadsRevision?.() || ""}|${api.getActor?.() || ""}|${language()}`; } catch {}
    if (rev && rev === this.revision) return;
    let threads = []; const thaw = this.state !== "open";
    try { threads = typeof api.comments.pathThreads === "function" ? await api.comments.pathThreads(path, { thaw }) : []; }
    catch (e) { if (ticket === this.loading) this.showStatus(e?.message || "The comments could not be read."); return; }
    if (ticket !== this.loading || path !== this.path) return;
    if (thaw) (this.thawed ||= new Set()).add(path);
    if (typeof this.plugin?.sourceSnapshots?.get?.(path)?.text !== "string") {
      let text = null; try { const f = this.app.vault.getAbstractFileByPath(path); text = f && typeof this.app.vault.cachedRead === "function" ? await this.app.vault.cachedRead(f) : null; } catch {}
      if (ticket !== this.loading || path !== this.path) return;
      this.readText = typeof text === "string" ? { path, text } : null;
    }
    this.revision = rev; this.threads = threads.sort((a, b) => placeOf(a) - placeOf(b) || String(a.createdAt).localeCompare(String(b.createdAt)));
    this.render(); this.applyWanted();
  }
  showStatus(text) { this.status.textContent = text ? t(text) : ""; this.status.hidden = !text; }
  noteText() { const s = this.plugin?.sourceSnapshots?.get?.(this.path); return typeof s?.text === "string" ? s.text : this.readText?.path === this.path ? this.readText.text : null; }
  quoteToggled(id, open) { open ? this.openQuotes.add(id) : this.openQuotes.delete(id); }
  matches(th, actor) {
    if ((this.state === "open" && th.state !== "open") || (this.state === "resolved" && th.state !== "resolved")) return false;
    if ((this.flags.has("mine") && !th.comments.some(c => c.authors.includes(actor))) || (this.flags.has("agents") && !th.comments.some(c => c.authors.includes("agent"))) || (this.flags.has("detached") && stateOf(th) !== "detached")) return false;
    return !this.text || [th.anchor.quote, th.anchor.original, ...th.comments.map(c => `${c.body} ${c.author}`)].join("\n").toLowerCase().includes(this.text);
  }
  render() {
    if (!this.list) return;
    const api = this.plugin.provider(), actor = api?.getActor?.() || "", file = this.path ? this.app.vault.getAbstractFileByPath(this.path) : null;
    this.titleEl.textContent = file?.basename || t("Comments"); this.titleEl.title = this.path;
    const ok = Boolean(api && this.path && api.comments?.document?.(this.path));
    this.addButton.disabled = this.structureButton.disabled = !ok;
    this.shown = ok ? this.threads.filter(th => this.matches(th, actor)) : [];
    const open = this.threads.filter(th => th.state === "open").length;
    this.countEl.textContent = open ? String(open) : ""; this.countEl.hidden = !open;
    this.showStatus(!api ? "Enable Orbit Identity to read comments." : !this.path ? "Open a note to see its comments." : !ok ? "This note is outside the shared workspace, so it has no comments." : !this.threads.length ? "No comments on this note yet. Select text and comment on it." : !this.shown.length ? "No comments match these filters." : "");
    const keep = new Set(this.shown.map(th => th.id));
    for (const [id, c] of this.cards) if (!keep.has(id)) { c.dispose(); this.cards.delete(id); }
    this.drawn = Math.min(this.shown.length, Math.max(PAGE, this.drawn, this.focusIndex() + 1));
    this.place();
  }
  focusIndex() { return this.focusId ? this.shown.findIndex(th => th.id === this.focusId) : -1; }
  drawMore() { this.drawn = Math.min(this.shown.length, this.drawn + PAGE); this.place(); }
  place() {
    const api = this.plugin.provider(); let prev = null;
    this.shown.forEach((th, i) => {
      let card = this.cards.get(th.id);
      if (i >= this.drawn) { if (card) { card.dispose(); this.cards.delete(th.id); } return; }
      if (!card) { card = new SidebarCard(this, th.id); this.cards.set(th.id, card); }
      card.update(th, api);
      const anchor = prev ? prev.el.nextSibling : this.list.firstChild;
      if (card.el !== anchor) this.list.insertBefore(card.el, anchor);
      prev = card;
    });
    this.more?.update?.(this.shown.length - Math.min(this.drawn, this.shown.length));
    this.markFocus();
  }
  focusContent() {
    const pick = () => this.list?.querySelector(".orbit-comments-card.is-active, .orbit-comments-card") || this.searchBox?.input || null;
    const focus = () => { const target = pick(); if (target && !this.contentEl.contains(this.contentEl.ownerDocument.activeElement)) target.focus({ preventScroll: false }); };
    focus(); nextFrame(this.contentEl.ownerDocument.defaultView, () => { if (this.contentEl.isConnected) focus(); }); return Boolean(pick());
  }
  focusThread(id, { scroll = true } = {}) {
    if (!id) return false;
    this.focusId = id; const idx = this.focusIndex(); if (idx >= this.drawn) { this.drawn = idx + 1; this.place(); }
    this.markFocus(); const card = this.cards.get(id); if (card && scroll) card.el.scrollIntoView?.({ block: "nearest" }); return Boolean(card);
  }
  revealThread(topicId, { commentId = "" } = {}) { if (!topicId) return false; this.wanted = { topicId, commentId }; this.applyWanted(); return true; }
  applyWanted() {
    const w = this.wanted; if (!w || !this.list) return;
    const th = this.threads.find(x => x.id === w.topicId); if (!th) return;
    if (!this.shown.some(x => x.id === w.topicId)) {
      this.flags.clear(); for (const b of this.flagButtons?.values() || []) b.setAttribute("aria-pressed", "false");
      if (this.text) { this.text = ""; this.searchBox?.set?.(""); }
      if (!this.matches(th, this.plugin.provider()?.getActor?.() || "")) { this.state = "all"; this.stateControl?.set?.("all"); }
      this.wanted = null; this.focusId = w.topicId; this.render(); this.wanted = w;
    }
    this.wanted = null; this.focusThread(w.topicId);
    const card = this.cards.get(w.topicId); if (!card) return;
    try { card.discussion?.open?.({ focus: false, scroll: false }); } catch {}
    if (w.commentId) setTimeout(() => { if (card.el.isConnected) this.plugin.flashComment?.(card.thread, w.commentId, card.discussion); }, 120);
  }
  markFocus() { for (const [id, c] of this.cards) { const on = id === this.focusId; c.el.classList.toggle("is-active", on); on ? c.el.setAttribute("aria-current", "true") : c.el.removeAttribute("aria-current"); } }
}

let cardSerial = 0;
class SidebarCard {
  constructor(view, id) {
    this.view = view; this.id = id; this.key = ""; this.owner = view.addChild(new Component());
    const el = this.el = view.list.ownerDocument.createElement("article");
    el.className = "orbit-comments-card"; el.dataset.topicId = id; el.setAttribute("role", "listitem"); el.tabIndex = 0;
    this.name = node(el, "span", "orbit-comments-sr"); this.name.id = `orbit-comments-card-${++cardSerial}`; el.setAttribute("aria-labelledby", this.name.id);
    this.top = node(el, "div", "orbit-comments-card-top"); this.quote = node(el, "div", "orbit-comments-card-quote orbit-ui-markdown");
    this.thread = node(el, "div", "orbit-comments-card-thread");
    const actions = node(el, "div", "orbit-comments-card-actions");
    const btn = (label, icon, act, cb) => { const b = kit.button(actions, { label: t(label), icon, variant: "quiet", size: "small", onClick: cb }); b.dataset.action = act; return b; };
    this.resolveButton = btn("Mark as resolved", "check-circle-2", "resolve", () => this.toggleResolved());
    this.reveal = btn("Show in the note", "locate", "reveal", () => this.open());
    this.changesButton = btn("Show changes", "git-compare", "passage-changes", () => this.toggleChanges()); this.changesButton.hidden = true;
    this.changesBox = node(el, "div", "orbit-comments-card-changes"); this.changesBox.hidden = true;
    el.addEventListener("click", e => { if (!interactive(e.target) && !e.defaultPrevented) this.open(); });
    el.addEventListener("keydown", e => { if (e.target === el && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); this.open(); } });
  }
  toggleChanges() {
    const f = this.thread_?.anchor?.follow;
    if (!this.changesBox.hidden || !f) { this.changesBox.hidden = true; this.changesBox.replaceChildren(); return; }
    const ended = f.state === "ended", plugin = this.view.plugin, path = this.thread_.path;
    require("./passage-changes").renderPassageChanges(this.changesBox, { before: f.original || this.thread_.anchor.original, after: ended ? f.last?.text || "" : this.thread_.anchor.quote || f.last?.text || "", ended });
    kit.button(this.changesBox, { label: t("Edit history since then"), icon: "history", variant: "quiet", size: "small", onClick: () => { void plugin.run(() => plugin.openNoteChanges(path, { since: Number.isFinite(f.sinceAt) ? f.sinceAt - 1 : undefined })); } }).dataset.action = "history-since";
    this.changesBox.hidden = false;
  }
  open() { this.view.focusId = this.id; this.view.markFocus(); void this.view.plugin.run(() => this.view.plugin.reveal({ topicId: this.id })); }
  toggleResolved() {
    if (!this.thread_) return;
    void this.view.plugin.run(async () => {
      const api = this.view.plugin.requireProvider(), r = api.get("comment", this.id);
      if (!r) throw new Error(t("This item no longer exists. Refresh to see the current list."));
      let rev = {}; try { rev = api.comments.revision("document", this.id); } catch {}
      await api.comments.resolve(this.id, !r.values.resolved, { ...rev, expectedHeads: [...r.heads] });
    });
  }
  update(thread, api) {
    const root = thread.comments[0], state = stateOf(thread), members = api?.getMembers?.() || [], actor = api?.getActor?.() || "", lang = language();
    const pc = require("./passage-changes"), ds = require("../collab/document-state");
    this.thread_ = thread;
    const followed = pc.followStatus(thread.anchor.follow);
    this.changesButton.hidden = !followed; if (!followed && !this.changesBox.hidden) { this.changesBox.hidden = true; this.changesBox.replaceChildren(); }
    const lbl = t(thread.state === "resolved" ? "Reopen" : "Mark as resolved");
    this.resolveButton.hidden = !(Boolean(root && actor) && (root.author === actor || api?.isAdmin?.(actor) === true)) || root?.conflicted;
    setLabel(this.resolveButton, lbl); this.resolveButton.setAttribute("aria-label", lbl);
    const quote = require("./quote-text").threadQuote(thread.anchor, this.view.noteText());
    const key = JSON.stringify([lang, state, quote.markdown, quote.full.length, quote.source, thread.path, thread.anchor.headings, thread.anchor.startLine, thread.anchor.endLine, thread.anchor.fallback, root?.authors, root?.agent, root?.author, root?.createdAt, thread.anchor.mode, ds.documentStateKey(thread.document || {}), thread.anchor.follow ? [thread.anchor.follow.state, thread.anchor.follow.rule, thread.anchor.follow.changed, thread.anchor.follow.endedAt] : null]);
    if (key !== this.key) {
      this.key = key; this.top.replaceChildren();
      chip(this.top, { text: t(STATE_LABELS[state]), tone: STATE_TONES[state], size: "s" }).dataset.state = state;
      if (thread.document) ds.documentStateChip(this.top, thread.document);
      if (followed) chip(this.top, { text: t(followed.label), tone: followed.tone, size: "s", title: followed.detail }).dataset.follow = thread.anchor.follow.state;
      const meta = node(this.top, "span", "orbit-comments-card-meta");
      meta.textContent = [thread.anchor.mode === "document" ? t("Whole document") : thread.anchor.headings.join(" › "), lines(thread.anchor), thread.anchor.mode === "structure" && BLOCK_LABELS[thread.anchor.block] ? t(BLOCK_LABELS[thread.anchor.block]) : ""].filter(Boolean).join(" · ");
      if (root?.createdAt) { const tm = node(this.top, "time", "orbit-comments-card-time"); tm.dateTime = root.createdAt; tm.textContent = kit.relativeTime(Date.parse(root.createdAt)); tm.title = new Date(root.createdAt).toLocaleString(lang); }
      const shown = thread.anchor.quote || thread.anchor.original;
      this.quote.hidden = !quote.markdown; this.quote.classList.toggle("is-original", quote.source === "original");
      if (quote.markdown) {
        this.quoteView ||= require("./quote-fold").quoteRenderer(this.view.app, this.owner, this.quote, { sourcePath: thread.path, expanded: this.view.openQuotes.has(this.id), onToggle: open => this.view.quoteToggled(this.id, open) });
        void this.quoteView.update(quote.markdown, quote.full);
      }
      const who = root?.agent ? require("../collab/agent-tags").agentTagsLabel(root.agent, root.authors) : require("./discussion").labelOf(members, root?.author || "");
      this.name.textContent = [t(STATE_LABELS[state]), who, meta.textContent, shown ? shown.slice(0, 120) : ""].filter(Boolean).join(", ");
    }
    if (!this.discussion) this.discussion = this.view.plugin.renderDiscussion(this.thread, { owner: this.view, topicKind: "document", topicId: this.id, sourcePath: thread.path, drafts: this.view.plugin.drafts, initiallyOpen: true, collapsed: true, peek: 2, pinRoot: true, foldStyle: "link" });
  }
  dispose() {
    try { if (typeof this.discussion === "function") this.discussion(); else this.discussion?.dispose?.(); } catch {}
    this.quoteView = this.discussion = null; try { this.view.removeChild(this.owner); } catch {} this.el.remove();
  }
}

module.exports = { SIDEBAR_VIEW, CommentsSidebarView };
