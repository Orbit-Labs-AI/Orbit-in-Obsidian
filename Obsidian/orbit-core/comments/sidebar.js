"use strict";

const { Component, ItemView, MarkdownView } = require("obsidian");
const { eventsOf } = require("./edition");
const { t, language } = require("../runtime/i18n");
const { nextFrame } = require("../runtime/frame");
const kit = require("../collab/ui-kit");
const { chip } = require("../ui/controls");
const { leafVisible, rebuildView, rebuildWhenMoved } = require("../runtime/visibility");
const { BLOCK_LABELS } = require("./structure-mode");
const { safe, failedText, node, placeInOrder, setLabel, iconAction, kitBtn, threadQuote, quoteRenderer, followStatus, renderPassageChanges } = require("./comment-panel");

const SIDEBAR_VIEW = "orbit-comments-sidebar";
const PAGE = 30;
const WAITING = "Comments are not ready yet. Your comments are safe.";
const STATES = Object.freeze({ open: ["Unresolved", "accent"], resolved: ["Resolved", "green"], detached: ["Detached", "orange"], moved: ["Passage moved", "yellow"] });
const FLAGS = [["mine", "Mine", "user"], ["agents", "Agents", "bot"], ["detached", "Detached", "unlink"]];
const INTERACTIVE = "a, button, input, textarea, select, label, [contenteditable='true'], .orbit-discussion, .orbit-ui-agent-tags";
const linesLabel = a => (a.startLine ? (a.endLine && a.endLine !== a.startLine ? t("Lines {from}–{to}", { from: a.startLine, to: a.endLine }) : t("Line {line}", { line: a.startLine })) : "");
const stateOf = th => (th.state === "resolved" ? "resolved" : th.anchor.detached ? "detached" : th.anchor.status === "moved" && th.anchor.follow?.state !== "followed" ? "moved" : "open");
const placeOf = th => (th.anchor.mode === "document" ? -1 : Number.isInteger(th.anchor.from) ? th.anchor.from : (th.anchor.fallback?.startLine ?? th.anchor.lastLine ?? 0) * 1e6);

function noteStatus(api, path) {
  const service = api?.comments;
  if (!service) return "Enable Orbit Identity to read comments.";
  if (!path) return "Open a note to see its comments.";
  if (typeof service.pathThreads !== "function" || service.healthy?.() === false) return WAITING;
  if (service.document?.(path)) return "";
  return api.workspace?.allowedSource?.(path) === false ? "This note is outside the shared workspace, so it has no comments." : WAITING;
}

class CommentsSidebarView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    Object.assign(this, {
      plugin, path: "", text: "", revision: "", focusId: "", state: "open",
      flags: new Set(), openQuotes: new Set(), threads: [], shown: [], cards: new Map(),
      timer: null, readText: null, loading: 0, drawn: 0, visible: false,
    });
  }

  getViewType() { return SIDEBAR_VIEW; }
  getDisplayText() { return t("Comments"); }
  getIcon() { return "message-square"; }

  getEphemeralState() {
    return { ...super.getEphemeralState?.(), orbitComments: {
      state: this.state, flags: [...this.flags], query: this.searchBox?.input.value ?? this.text,
    } };
  }

  setEphemeralState(state) {
    super.setEphemeralState?.(state);
    const saved = state?.orbitComments;
    if (!["open", "resolved", "all"].includes(saved?.state) || !Array.isArray(saved.flags) || typeof saved.query !== "string") return;
    this.state = saved.state;
    this.stateControl?.set(this.state);
    this.flags = new Set(FLAGS.map(([id]) => id).filter(id => saved.flags.includes(id)));
    for (const [id, button] of this.flagButtons || []) button.setAttribute("aria-pressed", String(this.flags.has(id)));
    this.text = saved.query.trim().toLowerCase();
    this.searchBox?.set(saved.query);
    this.revision = "";
    void this.reload();
  }

  async onOpen() {
    rebuildWhenMoved(this);
    const root = this.contentEl;
    root.empty?.();
    root.classList.add("orbit-comments-sidebar");
    const bar = this.bar = kit.toolbar(root, {});
    const head = this.head = node(bar.start, "div", "orbit-comments-sidebar-title");
    this.titleEl = node(head, "span", "orbit-comments-sidebar-note");
    this.countEl = node(head, "span", "orbit-ui-count");
    this.addButton = iconAction(bar.end, "message-square-plus", "Comment on the selection or the whole document", () => { void this.plugin.run(() => this.plugin.captureActive(true)); }, "", "comment");
    this.structureButton = iconAction(bar.end, "box-select", "Comment on a structure", () => { void this.plugin.run(() => this.plugin.startStructureMode(this.plugin.lastMarkdown || undefined)); }, "", "structure");
    const filters = this.filterBar = kit.toolbar(root, {});
    filters.el.classList.add("orbit-comments-sidebar-filters");
    this.stateControl = kit.segmented(filters.start, {
      label: t("Filter"), value: this.state,
      options: [["open", "Unresolved"], ["resolved", "Resolved"], ["all", "All"]].map(([id, l]) => ({ id, label: t(l) })),
      onChange: id => { this.state = id; if (id !== "open" && !this.thawed) { this.revision = ""; void this.reload(); } else this.render(); },
    });
    this.stateControl.el.dataset.group = "state";
    const chips = node(filters.end, "div", "orbit-comments-sidebar-chips", { role: "group", label: "Show only" });
    chips.dataset.fold = "1";
    this.flagButtons = new Map();
    for (const [id, label, icon] of FLAGS) {
      const btn = kit.iconButton(chips, {
        icon, label: t(label), size: "small", pressed: false,
        onClick: () => { this.flags.has(id) ? this.flags.delete(id) : this.flags.add(id); btn.setAttribute("aria-pressed", String(this.flags.has(id))); this.render(); },
      });
      btn.title = t(label);
      btn.dataset.filter = id;
      this.flagButtons.set(id, btn);
    }
    const search = this.searchBox = kit.search(filters.end, { placeholder: t("Search comments"), delay: 120, onInput: v => { this.text = String(v || "").trim().toLowerCase(); this.render(); } });
    (search.el || search).classList?.add("orbit-comments-sidebar-search");
    this.status = node(root, "p", "orbit-comments-sidebar-status", { role: "status" });
    this.list = node(root, "div", "orbit-comments-sidebar-list", { role: "list", label: "Comments" });
    this.more = require("../ui/windowed-list").sentinel(root, { root: this.contentEl, more: () => this.drawMore(), label: c => t("Show {count} more", { count: c }) });
    const ws = this.app.workspace;
    for (const n of eventsOf("sidebar", this.plugin?.adapter || undefined)) this.registerEvent(ws.on(n, () => this.schedule()));
    for (const [ev, cb] of [["orbit-language:changed", () => rebuildView(this)], ["active-leaf-change", l => this.follow(l)], ["file-open", () => this.follow()], ["layout-change", () => this.plugin.sidebarVisibility?.()]]) {
      this.registerEvent(ws.on(ev, cb));
    }
    if (this.app.vault?.on) this.registerEvent(this.app.vault.on("rename", () => {
      if (this.file?.path && this.file.path !== this.path) this.setPath(this.file.path);
    }));
    const Obs = root.ownerDocument.defaultView?.ResizeObserver;
    if (Obs) { this.observer = new Obs(() => this.plugin.sidebarVisibility?.()); this.observer.observe(root); }
    this.follow();
    this.plugin.sidebarVisibility?.();
  }

  async onClose() {
    this.loading++;
    this.service = null;
    this.revision = "";
    clearTimeout(this.timer);
    this.timer = null;
    this.observer?.disconnect();
    this.observer = null;
    this.clearThreads();
    for (const x of [this.more, this.stateControl, this.bar, this.filterBar, this.searchBox]) x?.dispose?.() ?? x?.destroy?.();
    this.plugin.sidebarVisibility?.(this);
  }

  isShown() { return Boolean(this.contentEl?.isConnected) && leafVisible(this) && this.contentEl.clientWidth > 0; }

  follow(leaf = null) {
    const view = leaf?.view instanceof MarkdownView ? leaf.view : this.app.workspace.getActiveViewOfType?.(MarkdownView) || null;
    const path = view?.file?.path || (leaf ? this.path : this.plugin.lastMarkdown?.file?.path || this.path);
    if (path) this.setPath(path);
    else this.render();
  }

  clearThreads() {
    for (const c of this.cards.values()) c.dispose();
    this.cards.clear();
    this.threads = [];
    this.shown = [];
    this.drawn = 0;
  }

  setPath(path) {
    if (typeof path !== "string" || !path || path === this.path) return;
    if (this.file?.path !== path) { this.focusId = ""; this.thawed = false; this.clearThreads(); }
    this.changePath(path);
    void this.reload();
  }

  changePath(path) {
    this.path = path;
    this.file = this.app.vault.getAbstractFileByPath(path);
    this.revision = "";
    this.readText = null;
  }

  schedule() { clearTimeout(this.timer); this.timer = setTimeout(() => { this.timer = null; this.reload(); }, 80); }

  async reload() {
    const api = this.plugin.provider(), service = api?.comments, ticket = ++this.loading;
    if (service !== this.service) { this.service = service; this.thawed = false; this.revision = ""; }
    if (!service || !this.path) return this.render();
    this.file = this.app.vault.getAbstractFileByPath(this.path);
    if (!this.file) {
      const next = this.plugin.adapter?.followPath?.(this.app, this.path);
      if (next && next !== this.path && this.app.vault.getAbstractFileByPath(next)) this.changePath(next);
    }
    const path = this.path;
    const status = noteStatus(api, path);
    if (status) return this.render(status);
    const rev = safe(() => `${path}|${service.threadsRevision?.() || ""}|${api.getActor?.() || ""}|${language()}`, "");
    if (rev && rev === this.revision) return;
    this.revision = "";
    let threads;
    const thaw = this.state !== "open";
    try { threads = await service.pathThreads(path, { thaw }); }
    catch (e) { if (ticket === this.loading) this.showStatus(failedText(this.app, e, "read-list")); return; }
    if (ticket !== this.loading || path !== this.path) return;
    if (typeof this.plugin?.sourceSnapshots?.get?.(path)?.text !== "string") {
      const f = this.app.vault.getAbstractFileByPath(path);
      const text = f && typeof this.app.vault.cachedRead === "function" ? await this.app.vault.cachedRead(f).catch(() => null) : null;
      if (ticket !== this.loading || path !== this.path) return;
      this.readText = typeof text === "string" ? { path, text } : null;
    }
    if (this.plugin.provider()?.comments !== service) return this.reload();
    const current = noteStatus(api, path);
    if (current) return this.render(current);
    if (thaw) this.thawed = true;
    this.revision = rev;
    this.threads = threads.sort((a, b) => placeOf(a) - placeOf(b) || String(a.createdAt).localeCompare(String(b.createdAt)));
    this.render(current);
    this.applyWanted();
  }

  showStatus(text) { this.status.textContent = text ? t(text) : ""; this.status.hidden = !text; }
  noteText() { const s = this.plugin?.sourceSnapshots?.get?.(this.path); return typeof s?.text === "string" ? s.text : this.readText?.path === this.path ? this.readText.text : null; }
  quoteToggled(id, open) { open ? this.openQuotes.add(id) : this.openQuotes.delete(id); }

  matches(th, actor) {
    if ((this.state === "open" && th.state !== "open") || (this.state === "resolved" && th.state !== "resolved")) return false;
    if (this.flags.has("mine") && !th.comments.some(c => c.authors.includes(actor))) return false;
    if (this.flags.has("agents") && !th.comments.some(c => c.authors.includes("agent"))) return false;
    if (this.flags.has("detached") && stateOf(th) !== "detached") return false;
    return !this.text || [th.anchor.quote, th.anchor.original, ...th.comments.map(c => `${c.body} ${c.author}`)].join("\n").toLowerCase().includes(this.text);
  }

  render(status = noteStatus(this.plugin.provider(), this.path)) {
    if (!this.list) return;
    const api = this.plugin.provider(), actor = api?.getActor?.() || "", file = this.path ? this.app.vault.getAbstractFileByPath(this.path) : null;
    this.titleEl.textContent = file?.basename || t("Comments");
    this.titleEl.title = this.path;
    this.addButton.disabled = this.structureButton.disabled = Boolean(status);
    if (status) {
      this.revision = "";
      if (status === WAITING && this.threads.length) return this.showStatus(status);
      this.threads = [];
    }
    this.shown = this.threads.filter(th => this.matches(th, actor));
    const open = this.threads.filter(th => th.state === "open").length;
    this.countEl.textContent = open ? String(open) : "";
    this.countEl.hidden = !open;
    this.showStatus(status || (!this.threads.length ? "No comments on this note yet. Select text and comment on it." : !this.shown.length ? "No comments match these filters." : ""));
    const keep = new Set(this.shown.map(th => th.id));
    for (const [id, c] of this.cards) if (!keep.has(id)) { c.dispose(); this.cards.delete(id); }
    this.drawn = Math.min(this.shown.length, Math.max(PAGE, this.drawn, this.focusIndex() + 1));
    this.place();
  }

  focusIndex() { return this.focusId ? this.shown.findIndex(th => th.id === this.focusId) : -1; }
  drawMore() { this.drawn = Math.min(this.shown.length, this.drawn + PAGE); this.place(); }

  place() {
    const api = this.plugin.provider(), nodes = [], active = this.list.ownerDocument.activeElement;
    const pinned = [...this.cards.values()].find(c => c.discussion?.composing || c.el.contains(active));
    if (pinned) this.drawn = Math.max(this.drawn, this.shown.findIndex(th => th.id === pinned.id) + 1);
    this.shown.forEach((th, i) => {
      let card = this.cards.get(th.id);
      if (i >= this.drawn) { if (card) { card.dispose(); this.cards.delete(th.id); } return; }
      if (!card) this.cards.set(th.id, (card = new SidebarCard(this, th.id)));
      card.update(th, api);
      nodes.push(card.el);
    });
    placeInOrder(this.list, nodes, pinned?.el);
    this.more?.update?.(this.shown.length - Math.min(this.drawn, this.shown.length));
    this.markFocus();
  }

  focusContent() {
    const pick = () => this.list?.querySelector(".orbit-comments-card.is-active, .orbit-comments-card") || this.searchBox?.input || null;
    const focus = () => { const target = pick(); if (target && !this.contentEl.contains(this.contentEl.ownerDocument.activeElement)) target.focus({ preventScroll: false }); };
    focus();
    nextFrame(this.contentEl.ownerDocument.defaultView, () => { if (this.contentEl.isConnected) focus(); });
    return Boolean(pick());
  }

  focusThread(id, { scroll = true } = {}) {
    if (!id) return false;
    this.focusId = id;
    const idx = this.focusIndex();
    if (idx >= this.drawn) { this.drawn = idx + 1; this.place(); }
    this.markFocus();
    const card = this.cards.get(id);
    if (card && scroll) card.el.scrollIntoView?.({ block: "nearest" });
    return Boolean(card);
  }

  revealThread(topicId, { commentId = "" } = {}) { if (!topicId) return false; this.wanted = { topicId, commentId }; this.applyWanted(); return true; }

  applyWanted() {
    const w = this.wanted, th = w && this.list ? this.threads.find(x => x.id === w.topicId) : null;
    if (!th) return;
    if (!this.shown.some(x => x.id === w.topicId)) {
      this.flags.clear();
      for (const b of this.flagButtons?.values() || []) b.setAttribute("aria-pressed", "false");
      if (this.text) { this.text = ""; this.searchBox?.set?.(""); }
      if (!this.matches(th, this.plugin.provider()?.getActor?.() || "")) { this.state = "all"; this.stateControl?.set?.("all"); }
      this.wanted = null;
      this.focusId = w.topicId;
      this.render();
      this.wanted = w;
    }
    this.wanted = null;
    this.focusThread(w.topicId);
    const card = this.cards.get(w.topicId);
    if (!card) return;
    safe(() => card.discussion?.open?.({ focus: false, scroll: false }));
    if (w.commentId) setTimeout(() => { if (card.el.isConnected) this.plugin.flashComment?.(card.thread, w.commentId, card.discussion); }, 120);
  }

  markFocus() {
    for (const [id, c] of this.cards) {
      const on = id === this.focusId;
      c.el.classList.toggle("is-active", on);
      on ? c.el.setAttribute("aria-current", "true") : c.el.removeAttribute("aria-current");
    }
  }
}

let cardSerial = 0;

class SidebarCard {
  constructor(view, id) {
    Object.assign(this, { view, id, key: "", owner: view.addChild(new Component()) });
    const el = this.el = view.list.ownerDocument.createElement("article");
    el.className = "orbit-comments-card";
    el.dataset.topicId = id;
    el.setAttribute("role", "listitem");
    el.tabIndex = 0;
    this.name = node(el, "span", "orbit-comments-sr");
    this.name.id = `orbit-comments-card-${++cardSerial}`;
    el.setAttribute("aria-labelledby", this.name.id);
    this.top = node(el, "div", "orbit-comments-card-top");
    this.quote = node(el, "div", "orbit-comments-card-quote orbit-ui-markdown");
    this.thread = node(el, "div", "orbit-comments-card-thread");
    const actions = node(el, "div", "orbit-comments-card-actions");
    const btn = (label, icon, act, onClick) => kitBtn(actions, { label: t(label), icon, variant: "quiet", size: "small", onClick }, "", act);
    this.resolveButton = btn("Mark as resolved", "check-circle-2", "resolve", () => this.toggleResolved());
    this.reveal = btn("Show in the note", "locate", "reveal", () => this.open());
    this.changesButton = btn("Show changes", "git-compare", "passage-changes", () => this.toggleChanges());
    this.changesButton.hidden = true;
    this.changesBox = node(el, "div", "orbit-comments-card-changes", { hidden: true });
    el.addEventListener("click", e => { if (!e.target?.closest?.(INTERACTIVE) && !e.defaultPrevented) this.open(); });
    el.addEventListener("keydown", e => { if (e.target === el && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); this.open(); } });
  }

  toggleChanges() {
    const f = this.thread_?.anchor?.follow;
    if (!this.changesBox.hidden || !f) { this.changesBox.hidden = true; this.changesBox.replaceChildren(); return; }
    const ended = f.state === "ended", plugin = this.view.plugin, path = this.thread_.path;
    renderPassageChanges(this.changesBox, { before: f.original || this.thread_.anchor.original, after: ended ? f.last?.text || "" : this.thread_.anchor.quote || f.last?.text || "", ended });
    kitBtn(this.changesBox, {
      label: t("Edit history since then"), icon: "history", variant: "quiet", size: "small",
      onClick: () => { void plugin.run(() => plugin.openNoteChanges(path, { since: Number.isFinite(f.sinceAt) ? f.sinceAt - 1 : undefined })); },
    }, "", "history-since");
    this.changesBox.hidden = false;
  }

  open() { this.view.focusId = this.id; this.view.markFocus(); void this.view.plugin.run(() => this.view.plugin.reveal({ topicId: this.id })); }

  toggleResolved() {
    if (!this.thread_) return;
    void this.view.plugin.run(async () => {
      const api = this.view.plugin.requireProvider(), r = api.get("comment", this.id);
      if (!r) throw new Error(t("This item no longer exists. Refresh to see the current list."));
      await api.comments.resolve(this.id, !r.values.resolved, { ...safe(() => api.comments.revision("document", this.id), {}), expectedHeads: [...r.heads] });
    });
  }

  update(thread, api) {
    const root = thread.comments[0], state = stateOf(thread), [stateLabel, stateTone] = STATES[state];
    const members = api?.getMembers?.() || [], actor = api?.getActor?.() || "", lang = language(), ds = require("../collab/document-state");
    this.thread_ = thread;
    const followed = followStatus(thread.anchor.follow);
    this.changesButton.hidden = !followed;
    if (!followed && !this.changesBox.hidden) { this.changesBox.hidden = true; this.changesBox.replaceChildren(); }
    const lbl = t(thread.state === "resolved" ? "Reopen" : "Mark as resolved");
    this.resolveButton.hidden = !(Boolean(root && actor) && (root.author === actor || api?.isAdmin?.(actor) === true)) || root?.conflicted;
    setLabel(this.resolveButton, lbl);
    this.resolveButton.setAttribute("aria-label", lbl);
    const quote = threadQuote(thread.anchor, this.view.noteText()), fl = thread.anchor.follow;
    const key = JSON.stringify([
      lang, state, quote.markdown, quote.full.length, quote.source, thread.path,
      thread.anchor.headings, thread.anchor.startLine, thread.anchor.endLine, thread.anchor.fallback,
      root?.authors, root?.agent, root?.author, root?.createdAt, thread.anchor.mode,
      ds.documentStateKey(thread.document || {}), fl ? [fl.state, fl.rule, fl.changed, fl.endedAt] : null,
    ]);
    if (key !== this.key) {
      this.key = key;
      this.top.replaceChildren();
      chip(this.top, { text: t(stateLabel), tone: stateTone, size: "s" }).dataset.state = state;
      if (thread.document) ds.documentStateChip(this.top, thread.document);
      if (followed) chip(this.top, { text: t(followed.label), tone: followed.tone, size: "s", title: followed.detail }).dataset.follow = fl.state;
      const meta = node(this.top, "span", "orbit-comments-card-meta", {
        raw: [
          thread.anchor.mode === "document" ? t("Whole document") : thread.anchor.headings.join(" › "),
          linesLabel(thread.anchor),
          thread.anchor.mode === "structure" && BLOCK_LABELS[thread.anchor.block] ? t(BLOCK_LABELS[thread.anchor.block]) : "",
        ].filter(Boolean).join(" · "),
      });
      if (root?.createdAt) {
        const tm = node(this.top, "time", "orbit-comments-card-time", { raw: kit.relativeTime(Date.parse(root.createdAt)) });
        tm.dateTime = root.createdAt;
        tm.title = new Date(root.createdAt).toLocaleString(lang);
      }
      const shown = thread.anchor.quote || thread.anchor.original;
      this.quote.hidden = !quote.markdown;
      this.quote.classList.toggle("is-original", quote.source === "original");
      if (quote.markdown) {
        this.quoteView ||= quoteRenderer(this.view.app, this.owner, this.quote, {
          sourcePath: thread.path, expanded: this.view.openQuotes.has(this.id), onToggle: open => this.view.quoteToggled(this.id, open),
        });
        void this.quoteView.update(quote.markdown, quote.full);
      }
      const who = root?.agent ? require("../collab/agent-tags").agentTagsLabel(root.agent, root.authors) : require("./discussion").labelOf(members, root?.author || "");
      this.name.textContent = [t(stateLabel), who, meta.textContent, shown ? shown.slice(0, 120) : ""].filter(Boolean).join(", ");
    }
    if (!this.discussion) {
      this.discussion = this.view.plugin.renderDiscussion(this.thread, {
        owner: this.view, topicKind: "document", topicId: this.id, sourcePath: thread.path,
        drafts: this.view.plugin.drafts, initiallyOpen: true, collapsed: true, peek: 2, pinRoot: true, foldStyle: "link",
      });
    }
  }

  dispose() {
    safe(() => (typeof this.discussion === "function" ? this.discussion() : this.discussion?.dispose?.()));
    this.quoteView = this.discussion = null;
    safe(() => this.view.removeChild(this.owner));
    this.el.remove();
  }
}

module.exports = { SIDEBAR_VIEW, CommentsSidebarView };
