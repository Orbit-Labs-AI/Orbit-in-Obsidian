"use strict";

const { Plugin, MarkdownView, MarkdownRenderChild, Notice, Component } = require("obsidian");
const { digest } = require("../markdown/markdown");
const { normalized } = require("../collab/comment-anchor");
const { documentOf, clearSectionCaches } = require("./comment-ranges");
const { createCommentsExtension } = require("./editor-extension");
const { readingRail } = require("./margin");
const { settingsFrom, storedValues, deviceSettings, saveDeviceSettings } = require("./settings");
const { KeptDrafts, draftKeeper } = require("./drafts");
const { t, language, configureI18n, languageResolver } = require("../runtime/i18n");
const { releaseKitStyles } = require("../ui/kit-styles");
const { changeBus } = require("../runtime/change-bus");
const { startupScheduler } = require("../runtime/startup");
const { nextFrame } = require("../runtime/frame");
const { leafVisible } = require("../runtime/visibility");
const { useSidebarTabs } = require("../runtime/sidebar-tabs");
const kit = require("../collab/ui-kit");
const { useEdition, wordingOf, eventsOf, hostOf, archivedIn, hiddenIn } = require("./edition");

const discussion = () => require("./discussion");
const readingSelection = () => require("./reading-selection");
const sidebar = () => require("./sidebar");

const RETIRED_VIEW = "orbit-comments", SIDEBAR_VIEW = "orbit-comments-sidebar";
const CHANGED = "Source or identity changed. Capture the passage again.";
const FLASH_MS = 1700, SETTLE_MS = 1500, FLASH_SETTLE_MS = 16, VIEWS_WAIT_MS = 10000;
const BUS_KINDS = Object.freeze(["store.records", "vault.content", "vault.metadata", "identity.actor", "settings", "git.head"]);
const LEAVES = Object.freeze(["tab", "split", "window", "current"]);

const onScreen = view => { const el = view?.containerEl ?? view?.contentEl; return !el || el.nodeType !== 1 || leafVisible(view); };
const setLabel = (btn, text) => { const l = btn.querySelector(".orbit-ui-btn-label"); if (l) l.textContent = text; else btn.textContent = text; };
function readingScroller(view) {
  const own = view?.previewMode?.containerEl;
  if (own?.classList?.contains("markdown-preview-view") && view.contentEl?.contains?.(own)) return own;
  for (const r of view?.contentEl?.querySelectorAll?.(".markdown-reading-view") || []) { const s = [...(r.children || [])].find(c => c.classList?.contains("markdown-preview-view")); if (s) return s; }
  return null;
}

class PassageBubble extends MarkdownRenderChild {
  constructor(container, plugin, path, info) { super(container); this.plugin = plugin; this.path = path; this.info = info; this.file = plugin.app.vault.getAbstractFileByPath?.(path); }
  onload() {
    this.containerEl.classList.add("orbit-comments-section");
    this.control = kit.iconButton(this.containerEl, { icon: "message-square-plus", label: t("Comment on this passage"), size: "small", onClick: () => { void this.plugin.run(() => this.plugin.capturePassage(this.path, this.info, this.containerEl, this.file)); } });
    this.control.classList.add("orbit-comments-passage"); this.control.dataset.action = "comment-passage";
    this.entry = { el: this.containerEl, info: this.info, path: this.path, retire: () => this.retire() };
    this.plugin.addSection?.(this.entry);
    if (this.containerEl.ownerDocument.defaultView) readingSelection().trackReadingSelection(this.containerEl, this.plugin, this.path, this.info, this, this.file);
  }
  retire() { this.control?.remove(); this.control = null; this.containerEl.classList.remove("orbit-comments-section"); }
  onunload() { this.retire(); this.plugin.removeSection?.(this.entry); }
}

class CommentsCorePlugin extends Plugin {
  async onload() {
    this.releaseEdition = useEdition(this.adapter); this.startEdition();
    this.active = true; this.reattaching = null;
    this.bubbles = new Map(); this.sourceSnapshots = new Map(); this.toolbars = new Map(); this.toolbarLifetimes = new Map();
    this.drafts = new KeptDrafts(() => this.draftKeeper?.changed()); this.composeDrafts = new KeptDrafts(() => this.draftKeeper?.changed());
    this.draftKeeper = draftKeeper(this.app, { compose: this.composeDrafts, replies: this.drafts });
    this.discussions = new Set(); this.rails = new Set(); this.readingRails = new Map(); this.readingSections = new Map();
    this.sectionMemo = new WeakMap(); this.revivedViews = new WeakMap(); this.thaws = new Map(); this.railWaiters = new Set(); this.pendingDirty = new Set();
    this.settingsAccount = this.account();
    this.settings = { ...settingsFrom(null), ...deviceSettings(this.app, null, this.settingsAccount, this.deviceKey()) };
    this.useLanguage(); this.startup = startupScheduler(this.app); this.startupAbort = new AbortController();
    this.registerEditorExtension(createCommentsExtension(this));
    this.settingsTab = this.addSettingsTab();
    this.addCommand({ id: "comment-document", name: t("Comment on active document"), callback: () => { void this.run(() => this.captureActive(false)); } });
    this.addCommand({ id: "comment-selection", name: t("Comment on selected source text"), hotkeys: [{ modifiers: ["Mod", "Shift"], key: "m" }], callback: () => {
      const tb = this.toolbars.get(this.activeMarkdown()?.contentEl?.ownerDocument);
      if (tb?.snapshot) tb.activate(); else void this.run(() => this.captureActive(true));
    } });
    this.registerView(SIDEBAR_VIEW, leaf => new (sidebar().CommentsSidebarView)(leaf, this));
    this.addCommand({ id: "show-sidebar", name: t("Show comments in the sidebar"), callback: () => { void this.run(() => this.showSidebar({ focus: true })); } });
    this.addRibbonIcon?.("message-square", "Orbit Comments", () => { void this.run(() => this.showSidebar({ focus: true })); })?.setAttribute?.("aria-label", t("Show comments in the sidebar"));
    useSidebarTabs(this, { defaultTab: SIDEBAR_VIEW });
    this.addCommand({ id: "comment-structure", name: t("Comment on a structure"), hotkeys: [{ modifiers: ["Mod", "Shift"], key: "k" }], callback: () => { void this.run(() => this.startStructureMode()); } });
    this.addCommand({ id: "toggle-margin", name: t("Show comments in the margin"), callback: () => {
      const rail = this.activeMarkdown() && this.railOf(this.activeMarkdown());
      if (rail) rail.toggle(); else if (!this.settings.margin) new Notice(t("Comments in the margin are turned off in the Orbit Comments settings."));
    } });
    this.registerEvent(this.app.workspace.on("editor-menu", (menu, editor, view) => {
      if (!archivedIn(view?.file?.path, this.app, this.adapter || undefined))
        menu.addItem(item => item.setTitle(t("Comment on selected source text")).setIcon("message-square-plus").onClick(() => { void this.run(() => this.captureEditor(editor, view)); }));
    }));
    this.subscribeChanges();
    this.registerEvent(this.app.workspace.on("window-close", (_w, win) => this.windowClosed(win?.document)));
    if (typeof this.app.vault?.on === "function") this.registerEvent(this.app.vault.on("rename", (f, old) => this.renamed(f, old)));
    this.registerMarkdownPostProcessor((el, ctx) => {
      if (el.closest?.(".orbit-discussion, .orbit-live-editor, .orbit-comment-render, .orbit-comment-panel, .orbit-comments-popover, .orbit-comments-margin, .orbit-board-rich")) return;
      const info = ctx.getSectionInfo(el);
      if (info && documentOf(this.provider()?.comments, ctx.sourcePath)) ctx.addChild(new PassageBubble(el, this, ctx.sourcePath, { text: info.text, lineStart: info.lineStart, lineEnd: info.lineEnd }));
    });
    const c = () => this.requireProvider().comments;
    this.api = Object.freeze({
      version: 1, open: o => (this.ensureProvider(), this.open(o)), query: f => c().query(f), topics: f => c().query(f),
      renderDiscussion: (p, o) => this.renderDiscussion(p, o), openDiscussion: o => this.openDiscussion(o),
      capture: r => c().capture(r), add: r => c().add(r), edit: (id, p, o) => c().edit(id, p, o), remove: (id, o) => c().remove(id, o),
      reveal: r => (this.ensureProvider(), this.reveal(r)), openThread: r => (this.ensureProvider(), this.openThread(r)),
      displayQuote: id => c().displayQuote(id), resolve: (id, res, o) => c().resolve(id, res, o), reattach: (id, a, o) => c().reattach(id, a, o),
      changeRange: async (id, a, o) => { const r = await c().changeRange(id, a, o); this.forgetCommentRange?.(id); return r; },
      canChangeRange: id => { try { return Boolean(this.provider()?.comments?.canChangeRange?.(id)); } catch { return false; } },
      startRangeChange: id => this.startRangeChange(id), react: (id, v, o) => c().react(id, v, o), reactions: id => c().reactions(id),
      threads: f => c().threads(f), thread: id => c().thread(id), threadsRevision: () => c().threadsRevision(),
    });
    this.ensureProvider();
    const signal = this.startupAbort.signal;
    void this.startup.schedule(() => this.startViews(), { priority: "visible", after: this.startAfter(), label: "orbit-comments:views", waitMs: VIEWS_WAIT_MS, signal }).catch(() => {});
    void this.startup.schedule(() => this.watchChanges(), { priority: "idle", label: "orbit-comments:changes", signal }).catch(() => {});
    this.registerEvent(this.app.workspace.on("layout-change", () => this.endVisits()));
    this.registerEvent(this.app.workspace.on("orbit-comments:open-thread", req => { if (req && typeof req === "object") void this.run(() => this.openThread(req)); }));
    const [, data] = await Promise.all([Promise.resolve().then(() => this.followStore()).catch(() => null), Promise.resolve().then(() => this.readSettings()).catch(() => undefined)]);
    if (!this.active || data === undefined) return;
    this.settingsAccount = this.account();
    const next = { ...settingsFrom(data), ...deviceSettings(this.app, data, this.settingsAccount, this.deviceKey()) };
    if (JSON.stringify(next) !== JSON.stringify(this.settings)) { this.settings = next; this.applySettings(); }
  }

  get popover() { return (this.popoverInstance ||= new (require("./popover").CommentPopover)(this)); }
  get historyShown() { return typeof this.adapter?.openHistory === "function"; }
  account() { try { return this.provider()?.getActor?.() || ""; } catch { return ""; } }
  useAccount() {
    const account = this.account(); this.draftKeeper.useAccount(account);
    if (account === this.settingsAccount) return;
    this.settingsAccount = account;
    const { showResolved } = deviceSettings(this.app, this.settings, account, this.deviceKey());
    if (showResolved === this.settings.showResolved) return;
    this.settings = { ...this.settings, showResolved };
    for (const r of this.rails) r.requestSync();
    if (this.settingsTab?.containerEl?.isConnected) this.settingsTab.display();
  }
  useLanguage() { configureI18n(languageResolver(this.app, { preferredBy: hostOf(this.adapter || undefined) })); }
  wording(k) { return wordingOf(k, this.adapter || undefined); }
  deviceKey() { return typeof this.adapter?.deviceKey === "string" && this.adapter.deviceKey ? this.adapter.deviceKey : undefined; }
  startAfter() { return Array.isArray(this.adapter?.after) ? [...this.adapter.after] : []; }
  startEdition() { this.adapter?.start?.(this); }
  stopEdition() { try { this.adapter?.stop?.(this); } catch {} }
  addSettingsTab() { return typeof this.adapter?.settingsTab === "function" ? this.adapter.settingsTab(this) : null; }
  followStore() { return typeof this.adapter?.follow === "function" ? this.adapter.follow(this) : null; }
  readSettings() { return typeof this.adapter?.loadSettings === "function" ? this.adapter.loadSettings() : this.loadData?.(); }
  writeSettings(v) { return typeof this.adapter?.saveSettings === "function" ? this.adapter.saveSettings(v) : this.saveData?.(v); }
  touchesComments(d) { return typeof this.adapter?.touches === "function" ? this.adapter.touches(d) !== false : true; }
  carriesPayload(ev, d) { return typeof this.adapter?.carriesPayload === "function" && this.adapter.carriesPayload(ev, d) === true; }
  warming() { try { return this.adapter?.warming?.(this.app) === true; } catch { return false; } }
  discussionModule() { return discussion(); }
  watchChanges() {} headMoved() {} endVisits() {} stopHistory() {}
  changesOf(p) { return typeof this.adapter?.changesOf === "function" ? this.adapter.changesOf(p) : null; }
  changesSince(p) { return typeof this.adapter?.changesSince === "function" ? this.adapter.changesSince(p) : 0; }
  async openNoteChanges(p, o = {}) { if (typeof this.adapter?.openHistory === "function") await this.adapter.openHistory(p, o); }
  mainWindow() { return this.app.workspace?.containerEl?.ownerDocument?.defaultView || null; }

  subscribeChanges() {
    const ws = this.app.workspace;
    for (const ev of eventsOf("service", this.adapter || undefined)) this.registerEvent(ws.on(ev, () => this.ensureProvider()));
    for (const ev of ["layout-change", "active-leaf-change", "file-open", "orbit-comments:changed"]) this.registerEvent(ws.on(ev, () => this.scheduleBubbles()));
    this.registerEvent(ws.on("orbit-language:changed", () => { this.useLanguage(); this.scheduleBubbles(); }));
    for (const ev of eventsOf("legacy", this.adapter || undefined)) this.registerEvent(ws.on(ev, d => this.legacyChanged(ev, d)));
    try { const off = changeBus(this.app).subscribe(BUS_KINDS, (d, k) => this.changed(k, d)); if (off) this.register(off); } catch {}
  }
  changed(kind, detail) {
    if (!this.active) return;
    if (kind === "git.head") { this.headMoved(detail); return; }
    if (kind === "settings") { if (detail?.plugin === hostOf(this.adapter || undefined)) this.scheduleBubbles(); return; }
    this.busActive = true;
    if (kind === "store.records" && !this.touchesComments(detail)) return;
    if ((kind === "vault.content" || kind === "vault.metadata") && !this.showsAny(detail?.paths)) return;
    if (kind === "identity.actor") this.ensureProvider();
    this.scheduleBubbles();
  }
  legacyChanged(ev, detail) {
    if (!this.active || this.busActive || this.carriesPayload(ev, detail)) return;
    if (!this.viewsStarted && this.startup?.reached?.("layout") && !this.warming()) this.startViews(); else this.scheduleBubbles();
  }
  showsAny(paths) { return !Array.isArray(paths) || (this.app.workspace?.getLeavesOfType?.("markdown") || []).some(l => paths.includes(l.view?.file?.path)); }
  startViews() { if (!this.active || this.viewsStarted) return; this.viewsStarted = this.layoutReady = true; this.retireSidebar(); this.ensureProvider(); this.announce(); this.useAccount(); this.updateBubbles(); }
  renamed(file, oldPath) {
    const path = file?.path;
    if (!this.active || typeof oldPath !== "string" || typeof path !== "string" || oldPath === path) return;
    const prefix = `${oldPath}::`;
    for (const [k, text] of [...this.composeDrafts]) {
      if (!k.startsWith(prefix)) continue;
      this.composeDrafts.delete(k);
      if (!this.composeDrafts.has(`${path}::${k.slice(prefix.length)}`)) this.composeDrafts.set(`${path}::${k.slice(prefix.length)}`, text);
    }
  }
  readingRailFor(p) { for (const [v, r] of this.readingRails || []) if (r.alive && v.file?.path === p) return r; return null; }
  changesShown(p) { for (const r of this.rails || []) if (r.alive && r.path === p) { r.syncChanges(p); r.applyState(); r.place(); } }
  provider() { const api = this.adapter?.service?.(this.app) ?? null; return this.active && api?.version === 1 && api.comments?.version === 1 ? api : null; }
  requireProvider() { this.ensureProvider?.(); const api = this.provider(); if (!api) throw new Error(this.wording("service-missing")); return api; }
  ensureProvider() {
    if (!this.active || this.registering || typeof this.adapter?.connect !== "function") return;
    this.registering = true; try { this.adapter.connect(this); } catch {} finally { this.registering = false; } this.announce();
  }
  announce() { if (this.active && this.layoutReady && this.service && this.announced !== this.service && this.provider()?.comments === this.service) { this.announced = this.service; this.app.workspace.trigger("orbit-comments:ready"); } }
  renderDiscussion(parent, opts = {}) { if (!this.active) throw new Error("Orbit Comments is disabled."); this.ensureProvider(); return this.track(this.discussionModule().renderDiscussion(parent, { ...opts, app: opts.app || this.app })); }
  openDiscussion(opts = {}) { if (!this.active) throw new Error("Orbit Comments is disabled."); this.ensureProvider(); return this.track(this.discussionModule().openDiscussion({ ...opts, app: opts.app || this.app })); }
  track(cleanup) {
    if (typeof cleanup !== "function") return cleanup;
    if (this.discussions.size >= (this.pruneAt || 64)) { for (const x of this.discussions) if (x.root && !x.root.orbitDiscussion) this.discussions.delete(x); this.pruneAt = Math.max(64, this.discussions.size * 2); }
    const tracked = () => { this.discussions.delete(tracked); return cleanup(); };
    const { length: _l, name: _n, ...props } = Object.getOwnPropertyDescriptors(cleanup);
    Object.defineProperties(tracked, props); this.discussions.add(tracked); return tracked;
  }
  activeMarkdown() { return this.app.workspace?.getActiveViewOfType?.(MarkdownView) || this.lastMarkdown; }
  async run(action) { try { await action(); return true; } catch (err) { if (this.active) new Notice(t("{field}: {value}", { field: t("Document comments"), value: t(err?.message || this.wording("attention")) })); return false; } }
  toolbar(doc) {
    const known = this.toolbars.get(doc); if (known && !known.disposed) return known;
    this.dropToolbar(doc);
    const { SelectionToolbar } = require("./comment-selection"), lifetime = this.addChild(new Component()), tb = new SelectionToolbar(doc, this, { lifetime });
    this.toolbars.set(doc, tb); this.toolbarLifetimes.set(doc, lifetime); return tb;
  }
  dropToolbar(doc) { this.toolbars.get(doc)?.dispose(); this.toolbars.delete(doc); const l = this.toolbarLifetimes?.get(doc); this.toolbarLifetimes?.delete(doc); if (l) this.removeChild(l); }
  windowClosed(doc) { if (doc) { this.readingMarks?.get(doc)?.dispose(); this.dropToolbar(doc); } }

  async open({ path = "", topicId = "", commentId = "", focus = true } = {}) {
    if (!this.active) throw new Error("Orbit Comments is disabled.");
    if (topicId || commentId) return this.reveal({ topicId, commentId });
    if (!path) throw new Error("Open a Markdown document first.");
    await require("../collab/reveal").revealInNote(this.app, { path, flash: false }, { focus });
    return { ok: true, status: "attached" };
  }
  async openThread(req = {}) {
    const { topicId = "", path = "", commentId = "", leaf = "" } = typeof req === "string" ? { topicId: req } : req || {};
    if (typeof topicId !== "string" || !topicId) throw new Error("Document thread is unavailable.");
    return this.reveal({ topicId, commentId: typeof commentId === "string" ? commentId : "", leaf, path: typeof path === "string" ? path : "", sidebar: true });
  }
  async reveal(req = {}) {
    if (!this.active) throw new Error("Orbit Comments is disabled.");
    const { topicId: given = "", commentId = "", leaf = "", path: hint = "", sidebar = false } = typeof req === "string" ? { topicId: req } : req || {};
    if (leaf && !LEAVES.includes(leaf)) throw new Error("Choose where to open the note: tab, split, window or current.");
    const api = this.requireProvider(), topicId = given || api.get("comment", commentId)?.values.documentId || "";
    let root = topicId ? api.get("comment", topicId) : null;
    if (!root && topicId && hint) { await api.comments.refresh({ scan: true }); root = api.get("comment", topicId); }
    if (!root || root.values.documentId !== topicId || root.values.parentId) throw new Error("Document thread is unavailable.");
    let loc = api.comments.location(topicId);
    if (loc.status === "attached") void Promise.resolve().then(() => api.comments.refresh()).catch(() => {});
    else { await api.comments.refresh(); loc = api.comments.location(topicId); if (loc.status === "pending") { await api.comments.refresh({ scan: true }); loc = api.comments.location(topicId); } }
    const anchor = root.values.anchor, whole = anchor.kind === "document", known = loc.path || anchor.path;
    const path = !this.app.vault.getAbstractFileByPath?.(known) && hint && this.app.vault.getAbstractFileByPath?.(hint) ? hint : known;
    const attached = !whole && loc.status === "attached", status = whole || (attached && loc.exact) ? "attached" : attached ? "moved" : "detached";
    const target = whole ? { path, flash: false } : attached ? { path, from: loc.from, to: loc.to, quote: loc.quote, line: loc.line, flash: false } : { path, line: Number.isInteger(loc.lastLine) ? loc.lastLine : undefined, quote: anchor.quote, flash: true };
    if (!attached && !this.app.vault.getAbstractFileByPath?.(path)) {
      if (sidebar) (await this.showSidebar({ path, topicId, focus: false }))?.revealThread?.(topicId, { commentId });
      this.showThread(topicId, { commentId });
      return sidebar ? { ok: true, status: "detached", topicId, path } : { ok: true, status: "detached" };
    }
    await this.openAt(target, leaf);
    await this.focusThread(topicId, { path, commentId, flash: attached, sidebar });
    return sidebar ? { ok: true, status, topicId, path } : { ok: true, status };
  }
  async openAt(target, leaf) {
    if (leaf === "split" || leaf === "window") {
      const file = this.app.vault.getAbstractFileByPath(target.path); if (!file || file.children !== undefined) throw new Error("Document thread is unavailable.");
      const pane = this.app.workspace.getLeaf(leaf);
      await pane.openFile(file, { active: true, eState: Number.isInteger(target.line) ? { line: target.line } : undefined });
      try { this.app.workspace.setActiveLeaf(pane, { focus: true }); } catch {}
      return;
    }
    if (leaf === "current") { const cur = this.app.workspace.getMostRecentLeaf?.(), file = this.app.vault.getAbstractFileByPath(target.path); if (cur && file && cur.view?.file !== file) await cur.openFile(file, { active: true }); }
    await require("../collab/reveal").revealInNote(this.app, target, { focus: true, newLeaf: leaf === "tab" });
  }
  async focusThread(topicId, { path = "", commentId = "", flash = true, sidebar = false } = {}) {
    if (sidebar) { if (flash) this.flashThread(topicId); (await this.showSidebar({ path, topicId, focus: false }))?.revealThread?.(topicId, { commentId }); return; }
    const rail = await this.railFor(path); if (!this.active) return;
    if (flash) this.flashThread(topicId);
    if (this.sidebarVisible && this.sidebarFocus(path, topicId)) return;
    if (rail?.shown && rail.cards.has(topicId) && rail.activate(topicId)) {
      if (commentId) setTimeout(() => { const c = rail.cards.get(topicId); if (c?.expanded) this.flashComment(c.thread, commentId, c.discussion); }, 260);
      return;
    }
    this.showThread(topicId, { commentId, anchor: this.underlineAnchor(topicId) });
  }
  railFor(path) {
    return new Promise(resolve => {
      let timer = null;
      const finish = r => { this.railWaiters.delete(check); clearTimeout(timer); resolve(r); return true; };
      const check = () => {
        const v = this.app.workspace.getActiveViewOfType(MarkdownView);
        if (!this.active) return finish(null);
        if (v?.file?.path !== path) return false;
        if (!this.settings.margin) return finish(null);
        const r = this.railOf(v); return Boolean(r && r.path === path && r.mode) && finish(r);
      };
      if (check()) return;
      this.railWaiters.add(check);
      timer = setTimeout(() => { const v = this.app.workspace.getActiveViewOfType(MarkdownView); finish(v?.file?.path === path ? this.railOf(v) : null); }, SETTLE_MS);
    });
  }
  railChanged() { for (const check of [...(this.railWaiters || [])]) check(); }
  flashComment(container, commentId, disc = null) {
    if (!container || !commentId) return;
    const focusFn = typeof disc?.focus === "function" ? disc.focus : typeof disc?.showComment === "function" ? disc.showComment : null;
    if (focusFn) { try { if (focusFn(commentId) !== false) return; } catch {} }
    const row = [...(container.querySelectorAll?.("[data-comment-id]") || [])].find(el => el.dataset.commentId === commentId);
    require("../collab/flash").flashElement(row || container, { block: "nearest" });
  }
  underlineAnchor(topicId) {
    const view = this.app.workspace.getActiveViewOfType(MarkdownView); let mark = null;
    const current = () => { if (!mark?.isConnected || !(mark.dataset.orbitTopics || "").split(" ").includes(topicId)) mark = this.markOf(view, topicId); return mark || view?.contentEl || null; };
    const anchor = () => current()?.getBoundingClientRect?.() || null;
    anchor.ownerDocument = view?.contentEl?.ownerDocument; anchor.element = current; return anchor;
  }
  markOf(view, topicId) {
    return [...(view?.contentEl?.querySelectorAll?.(".orbit-comment-underline, .orbit-comment-point, .orbit-comment-reading-line") || []), ...(view?.containerEl?.ownerDocument?.querySelectorAll?.(".orbit-comment-reading-line") || [])]
      .find(el => el.isConnected && (el.dataset.orbitTopics || "").split(" ").includes(topicId)) || null;
  }
  showThread(topicId, { anchor = null, commentId = "" } = {}) {
    if (!this.active) throw new Error("Orbit Comments is disabled.");
    const el = anchor?.ownerDocument && typeof anchor.getBoundingClientRect === "function" ? anchor : null, fresh = el ? this.underlineAnchor(topicId) : null;
    const target = el ? Object.assign(() => (el.isConnected ? el.getBoundingClientRect() : fresh()), { ownerDocument: el.ownerDocument }) : anchor || this.underlineAnchor(topicId);
    return this.popover.thread(topicId, { anchor: target, commentId });
  }
  flashThread(topicId) {
    if (!this.active || !topicId) return;
    this.flashing = { id: topicId, until: Date.now() + FLASH_MS }; this.flashCommentEditors?.(topicId);
    for (const d of new Set(this.app.workspace.getLeavesOfType?.("markdown").map(l => l.view?.containerEl?.ownerDocument).filter(Boolean)))
      for (const l of d.body?.querySelectorAll?.(".orbit-comment-reading-line") || []) if ((l.dataset.orbitTopics || "").split(" ").includes(topicId)) l.classList.add("is-flash");
    clearTimeout(this.flashTimer);
    this.flashTimer = setTimeout(() => { this.flashTimer = null; if (this.active) for (const r of this.readingRefresh || []) r(); }, FLASH_MS + FLASH_SETTLE_MS);
  }
  passageMarkdown(a) { return this.passageQuote(a).markdown; }
  passageQuote(a, loc = null) { return a?.kind === "range" ? require("./quote-text").anchorQuote(a, this.sourceSnapshots.get(a.path), loc) : { markdown: "", full: "", source: "none" }; }
  hasBoard() { const b = this.app.plugins?.plugins?.["orbit-board"]?.api; return b?.version === 1 && typeof b.openPosts === "function"; }
  composeDraftKey(a) { return !a?.path ? "" : a.kind === "document" ? `${a.path}::document` : `${a.path}::range::${a.from}::${a.to}`; }
  reviveReadingViews(leaves, docs) {
    for (const { view } of leaves) {
      const p = view?.file?.path, doc = p && docs.get(p); if (!doc || view?.getMode?.() !== "preview" || !onScreen(view)) continue;
      const secs = this.readingSections?.get(p);
      if (secs && [...secs].some(e => e.el?.isConnected !== false && (!view.contentEl || view.contentEl.contains?.(e.el)))) { this.revivedViews?.set(view, doc.documentHash); continue; }
      if (this.revivedViews?.get(view) === doc.documentHash) continue;
      this.revivedViews?.set(view, doc.documentHash); try { view.previewMode?.rerender?.(true); } catch {}
    }
  }
  async openBoard(path) { const b = this.app.plugins?.plugins?.["orbit-board"]?.api; if (b?.version !== 1 || typeof b.openPosts !== "function") throw new Error("Enable Orbit Board to see all comments."); return b.openPosts({ text: path || "", path: path || "" }); }
  startRangeChange(id, path = "") {
    if (this.reattaching?.id === id) { this.cancelRangeChange(); return false; }
    const api = this.provider(), loc = api?.comments.location(id), root = api?.get("comment", id);
    path ||= loc?.path || root?.values.anchor?.path || "";
    if (!api?.comments.canChangeRange?.(id) || !path) throw new Error(this.wording("range-denied"));
    this.reattaching = { id, path }; this.rangeChanged();
    new Notice(t("Select the new passage in the document, then click “Use as the new range”.")); return true;
  }
  cancelRangeChange() { if (this.reattaching) { this.reattaching = null; this.rangeChanged(); } }
  rangeChanged() { for (const r of this.rails) r.requestSync(); this.popoverInstance?.refreshRange?.(); for (const tb of this.toolbars.values()) if (tb.snapshot) tb.show(tb.snapshot); }
  selectionLabel(snap = null) { return this.reattaching && (!snap?.path || snap.path === this.reattaching.path) ? "Use as the new range" : ""; }
  selectionExtra(snap = null) { if (this.reattaching || !snap?.path || snap.refused) return null; const id = this.activeThread(snap.path); return id ? { label: "Change range", activate: () => { this.reattaching = { id, path: snap.path }; } } : null; }
  activeThread(path) {
    const api = this.provider(), able = id => Boolean(id && api?.comments.canChangeRange?.(id) && api.comments.location(id)?.path === path);
    if (able(this.popoverInstance?.topicId)) return this.popoverInstance.topicId;
    for (const r of this.rails || []) if (r.alive && r.path === path) for (const id of [r.activeId, r.cursorTopic]) if (able(id)) return id;
    return "";
  }
  async postCapture(cap, text, reattachId = "") {
    const api = this.provider();
    if (!this.active || !cap || api !== cap.api || api?.getActor() !== cap.actor) throw new Error("Identity or view changed. Recapture the passage; your text is kept.");
    if (!reattachId && !String(text || "").trim()) throw new Error("Enter a comment first.");
    return reattachId ? api.comments.changeRange(reattachId, cap.anchor) : api.comments.add({ topicKind: "document", anchor: cap.anchor, text, expectedSourceHash: cap.anchor.documentHash, expectedTopicHeads: [] });
  }
  composeEnded(cap) {
    if (typeof cap?.onEnd !== "function") return;
    setTimeout(() => {
      if (typeof cap.onEnd !== "function" || this.popoverInstance?.current?.capture === cap || [...(this.rails || [])].some(r => r.alive && r.draft?.capture === cap)) return;
      const end = cap.onEnd; cap.onEnd = null; try { end(); } catch {}
    }, 0);
  }
  async stageCapture(anchor, api, actor, { view = null, kind = "editor", element = null, ref = null, geometry = null, onEnd = null } = {}) {
    const reattach = this.reattaching, file = view?.file || this.app.vault.getAbstractFileByPath?.(anchor.path) || null;
    if (reattach && reattach.path === anchor.path) {
      if (anchor.kind !== "range") throw new Error("Select the new passage first.");
      this.reattaching = null;
      try { await this.postCapture({ anchor, api, actor }, "", reattach.id); } finally { this.rangeChanged(); }
      this.forgetCommentRange?.(reattach.id); await api.comments.refresh();
      try { return await this.reveal({ topicId: reattach.id }); } finally { if (typeof onEnd === "function") { try { onEnd(); } catch {} } }
    }
    const cap = { anchor, api, actor, file, ...(typeof onEnd === "function" ? { onEnd } : {}) };
    for (const r of this.rails || []) if (r.shown && !r.handedOff && r.adapter.kind === kind && (element ? r.contains(element) : r.adapter.source() === view) && r.compose(cap, ref)) return r;
    return this.popover.compose(cap, geometry || element || view?.contentEl || null);
  }
  startStructureMode(view = this.activeMarkdown()) {
    if (!view?.file) throw new Error("Open a Markdown note first.");
    this.structureMode?.exit();
    const open = this.popoverInstance?.current; if (open && !String(open.editor?.getValue?.() ?? "").trim()) this.popoverInstance.close();
    const { StructureMode } = require("./structure-mode");
    return (this.structureMode = new StructureMode(this, view, { onExit: m => { if (this.structureMode === m) this.structureMode = null; } }));
  }
  sidebarView() { for (const l of this.app.workspace.getLeavesOfType?.(SIDEBAR_VIEW) || []) if (l.view?.getViewType?.() === SIDEBAR_VIEW && typeof l.view.isShown === "function") return l.view; return null; }
  async showSidebar({ path = "", focus = false, topicId = "" } = {}) {
    const ws = this.app.workspace; let leaf = ws.getLeavesOfType?.(SIDEBAR_VIEW)?.[0] || null;
    if (!leaf) { leaf = ws.getRightLeaf?.(false); if (!leaf) throw new Error("The right sidebar is unavailable."); await leaf.setViewState({ type: SIDEBAR_VIEW, active: focus }); }
    if (ws.rightSplit?.collapsed) ws.rightSplit.expand?.();
    await ws.revealLeaf?.(leaf);
    const view = leaf.view;
    if (path) view?.setPath?.(path); if (topicId) view?.focusThread?.(topicId);
    if (focus) { ws.setActiveLeaf?.(leaf, { focus: true }); view?.focusContent?.(); }
    this.sidebarVisibility(); return view;
  }
  sidebarVisibility(closing = null) {
    const vis = (this.app.workspace?.getLeavesOfType?.(SIDEBAR_VIEW) || []).some(l => l.view !== closing && l.view?.isShown?.());
    if (vis !== Boolean(this.sidebarVisible)) { this.sidebarVisible = vis; for (const r of this.rails || []) if (r.alive) r.setHandedOff(vis); }
    return vis;
  }
  sidebarFocus(path, topicId) { const v = this.sidebarView(); return Boolean(v && topicId && (!path || !v.path || v.path === path)) && v.focusThread(topicId); }
  retireSidebar() {
    try { this.app.workspace.detachLeavesOfType?.(RETIRED_VIEW); } catch {}
    try { const stale = []; this.app.workspace.iterateAllLeaves?.(l => { if (l.view?.getViewType?.() === RETIRED_VIEW || l.getViewState?.()?.type === RETIRED_VIEW) stale.push(l); }); for (const l of stale) l.detach(); } catch {}
  }

  sameFile(path, file, api, actor, view = null) {
    return this.provider() === api && api.getActor() === actor && (!view || view.file === file) && (!file || file.path === path) && this.app.vault.getAbstractFileByPath(path) === file;
  }
  async captureEditor(editor, view, selection = true) {
    const file = view?.file, raw = editor?.getValue();
    if (!file || typeof raw !== "string") throw new Error("Open a Markdown source editor first.");
    const from = selection ? editor.posToOffset(editor.getCursor("from")) : 0, to = selection ? editor.posToOffset(editor.getCursor("to")) : 0;
    const sel = view.contentEl?.ownerDocument.getSelection?.(), r = sel?.rangeCount ? sel.getRangeAt(0).cloneRange() : null;
    const rect = r ? Object.assign(() => r.getBoundingClientRect(), { ownerDocument: view.contentEl.ownerDocument }) : null;
    const normOff = o => normalized(raw.slice(0, o)).length;
    return this.captureOffsets(view, raw, normOff(from), normOff(to), rect);
  }
  async captureOffsets(view, raw, from, to, geometry, expected = { file: view.file, path: view.file?.path }, mode = "text", { onEnd = null } = {}) {
    const editor = view.editor, { file, path } = expected, api = this.requireProvider(), actor = api.getActor();
    const cur = () => Boolean(file) && this.active && editor?.getValue?.() === raw && this.sameFile(path, file, api, actor, view);
    if (!file || view.file !== file || file.path !== path || this.app.vault.getAbstractFileByPath(path) !== file) throw new Error(CHANGED);
    let saved = await this.app.vault.read(file);
    if (normalized(saved) !== normalized(raw)) {
      if (editor?.getValue?.() !== raw || typeof view.save !== "function") throw new Error(CHANGED);
      await view.save(); if (!cur()) throw new Error(CHANGED);
      await api.comments.refresh({ scan: true }); if (!cur()) throw new Error(CHANGED);
      saved = await this.app.vault.read(file); if (!cur()) throw new Error(CHANGED);
      if (normalized(saved) !== normalized(raw)) throw new Error("Save the source before capturing a comment.");
    }
    if (!documentOf(api.comments, path)) throw new Error("Save and reindex the document before capturing a comment.");
    const anchor = await api.comments.capture({ path, expectedHash: digest(saved), from, to, mode });
    if (!cur()) throw new Error(CHANGED);
    await this.stageCapture(anchor, api, actor, { view, kind: "editor", ref: from + (raw.startsWith("\uFEFF") ? 1 : 0), geometry, onEnd });
  }
  async captureActive(sel = true) { const v = this.activeMarkdown(); return v?.editor && v.getMode?.() !== "preview" ? this.captureEditor(v.editor, v, sel) : this.captureDocument(v); }
  async captureDocument(view) {
    if (!view?.file) throw new Error("Open a Markdown document first.");
    const api = this.requireProvider(), file = view.file, path = file.path, actor = api.getActor();
    const anchor = await api.comments.capture({ path, expectedHash: documentOf(api.comments, path)?.documentHash });
    if (!this.sameFile(path, file, api, actor, view)) throw new Error(CHANGED);
    await this.stageCapture(anchor, api, actor, { view, kind: "reading", geometry: view.contentEl });
  }
  async captureReading(path, snap, from, to, geometry, container = null, mode = "text", { onEnd = null } = {}) {
    const api = this.requireProvider(), actor = api.getActor();
    const anchor = await api.comments.capture({ path, expectedHash: snap.hash, from, to, mode });
    if (!this.sameFile(path, snap.file, api, actor)) throw new Error(CHANGED);
    await this.stageCapture(anchor, api, actor, { kind: "reading", element: container, ref: container ? { element: container } : null, geometry, onEnd });
  }
  async capturePassage(path, info, geometry = null, expectedFile = null) {
    const api = this.requireProvider(), actor = api.getActor(), doc = documentOf(api.comments, path), file = this.app.vault.getAbstractFileByPath(path);
    if (!doc || !file || (expectedFile && expectedFile !== file)) throw new Error("Source is unavailable or excluded.");
    const text = normalized(await this.app.vault.read(file)), lines = text.split("\n");
    if (text !== normalized(info.text) || !Number.isInteger(info.lineStart) || !Number.isInteger(info.lineEnd) || info.lineStart < 0 || info.lineEnd < info.lineStart || info.lineEnd >= lines.length) throw new Error("Rendered passage is stale. Reopen the source before commenting.");
    const from = lines.slice(0, info.lineStart).reduce((s, l) => s + l.length + 1, 0), to = from + lines.slice(info.lineStart, info.lineEnd + 1).join("\n").length;
    const anchor = await api.comments.capture({ path, expectedHash: doc.documentHash, from, to });
    if (!this.sameFile(path, file, api, actor)) throw new Error(CHANGED);
    const element = typeof geometry?.getBoundingClientRect === "function" && geometry.ownerDocument ? geometry : null;
    await this.stageCapture(anchor, api, actor, { kind: "reading", element, ref: element ? { element } : null, geometry });
  }

  addSection(e) { (this.readingSections.get(e.path) || this.readingSections.set(e.path, new Set()).get(e.path)).add(e); this.sectionsVersion = (this.sectionsVersion || 0) + 1; this.placeReading(e.path); }
  removeSection(e) { const s = this.readingSections?.get(e?.path); if (!s?.delete(e)) return; if (!s.size) this.readingSections.delete(e.path); this.sectionsVersion = (this.sectionsVersion || 0) + 1; this.placeReading(e.path); }
  placeReading(path) {
    (this.placeQueue ||= new Set()).add(path); if (this.placeFrame) return;
    this.placeFrame = nextFrame(this.mainWindow(), () => { this.placeFrame = null; const paths = this.placeQueue; this.placeQueue = new Set(); if (this.active) for (const r of this.rails || []) if (r.adapter.kind === "reading" && paths.has(r.path)) r.place(); });
  }
  renderedSections(path, scroller, snap) {
    const ver = this.sectionsVersion || 0, known = (this.renderedByScroller ||= new WeakMap()).get(scroller);
    if (known?.path === path && known.snapshot === snap && known.version === ver) return known.sections;
    const memo = this.sectionMemo.get(snap) || (m => (this.sectionMemo.set(snap, m), m))(new Map());
    const same = text => (memo.has(text) ? memo.get(text) : (memo.set(text, typeof text === "string" && normalized(text) === snap.text), memo.get(text)));
    const sections = [...(this.readingSections.get(path) || [])].filter(e => e.el.isConnected && scroller.contains(e.el) && same(e.info.text)).sort((a, b) => a.info.lineStart - b.info.lineStart);
    this.renderedByScroller.set(scroller, { path, snapshot: snap, version: ver, sections }); return sections;
  }
  sectionTop(e, snap, from) { return readingSelection().sectionTop(e.el, e.info, snap, from); }
  syncReadingRails(allowed = this.readingAllowed || new Set(), dirty = null) {
    this.readingAllowed = allowed; const wanted = new Set();
    if (this.active && this.settings.margin) for (const { view } of this.app.workspace.getLeavesOfType("markdown")) {
      const path = view?.file?.path; if (view?.getMode?.() !== "preview" || typeof path !== "string" || !path.endsWith(".md") || hiddenIn(path, this.adapter || undefined)) continue;
      const scroller = this.scrollerOf(view); if (!scroller) continue;
      wanted.add(view);
      let rail = this.readingRails.get(view);
      if (rail && (!rail.alive || rail.adapter.scroller !== scroller)) { rail.destroy(); rail = null; }
      if (!rail) { rail = readingRail(this, view, scroller); this.readingRails.set(view, rail); rail.requestSync(); } else if (!dirty || dirty.has(path)) rail.requestSync();
    }
    for (const [v, r] of this.readingRails) if (!wanted.has(v)) { r.destroy(); this.readingRails.delete(v); }
  }
  pathsOf(p) { let e = []; try { e = this.provider()?.moves?.history?.(p) || []; } catch {} return [...new Set([p, ...e.map(m => m?.from).filter(x => typeof x === "string" && x)])]; }
  coldThreads(p) { try { const api = this.provider(); return p && typeof api?.coldTopics === "function" ? this.pathsOf(p).reduce((s, x) => s + (Number(api.coldTopics({ kind: "thread", path: x })?.count) || 0), 0) : 0; } catch { return 0; } }
  thawThreads(p) {
    const running = this.thaws?.get(p); if (running) return running;
    const work = (async () => { const api = this.requireProvider(); if (!p || typeof api.thaw !== "function") return 0; let n = 0; for (const x of this.pathsOf(p)) n += Number(await api.thaw({ kind: "thread", path: x })) || 0; return n; })()
      .finally(() => { if (this.thaws?.get(p) === work) this.thaws.delete(p); });
    (this.thaws ||= new Map()).set(p, work); return work;
  }
  thawingThreads(p) { return this.thaws?.get(p) || null; }
  scrollerOf(v) { return readingScroller(v); }
  railOf(v) { const k = v?.getMode?.() === "preview" ? "reading" : "editor"; for (const r of this.rails || []) if (r.alive && r.adapter.kind === k && r.adapter.source() === v) return r; return null; }
  railShown(v) { return Boolean(this.railOf(v)?.shown); }
  syncBubbles() { if (this.active) for (const [v, e] of this.bubbles) this.syncBubble(v, e); }
  async updateSettings(patch) {
    this.settingsAccount = this.account();
    this.settings = { ...settingsFrom({ ...this.settings, ...patch }), ...saveDeviceSettings(this.app, { ...this.settings, ...patch }, this.settingsAccount, this.deviceKey()) };
    this.applySettings();
    if (Object.keys(patch).every(k => !Object.hasOwn(storedValues(this.settings), k))) return this.saving;
    this.saving = (this.saving || Promise.resolve()).then(() => this.active ? this.writeSettings(storedValues(this.settings)) : undefined)
      .catch(() => { if (this.active) new Notice(t("{field}: {value}", { field: t("Document comments"), value: t("Comments settings were not saved.") })); });
    return this.saving;
  }
  async onExternalSettingsChange() {
    if (!this.active || (typeof this.loadData !== "function" && typeof this.adapter?.loadSettings !== "function")) return;
    let next; const acc = this.account();
    try { const data = await this.readSettings(); next = { ...settingsFrom(data), ...deviceSettings(this.app, data, acc, this.deviceKey()) }; } catch { return; }
    if (!this.active || JSON.stringify(next) === JSON.stringify(this.settings)) return;
    this.settings = next; this.settingsAccount = acc; this.applySettings();
    if (this.settingsTab?.containerEl?.isConnected) this.settingsTab.display();
  }
  applySettings() {
    if (!this.active) return;
    for (const r of this.rails) { r.requestSync(); r.schedule(); }
    this.refreshCommentEditors?.(); this.scheduleBubbles();
    try { changeBus(this.app).publish("settings", { plugin: "orbit-comments" }); } catch {}
  }

  async updateSnapshots(docs, dirty) {
    for (const p of dirty) this.pendingDirty.add(p);
    const token = this.snapshotToken = {}, api = this.provider(), next = new Map(), reads = [];
    const leaves = this.app.workspace.getLeavesOfType("markdown"), shown = leaves.filter(l => onScreen(l.view));
    for (const { view } of [...shown, ...leaves.filter(l => !shown.includes(l))]) {
      const file = view.file, path = file?.path, doc = docs.get(path); if (!doc || next.has(path)) continue;
      const old = this.sourceSnapshots.get(path);
      if (old?.file === file && old.hash === doc.documentHash) { next.set(path, old); continue; }
      next.set(path, old?.file === file ? old : null);
      reads.push(this.readSnapshot(view, file, path, doc, api).then(snap => { if (snap) next.set(path, snap); else if (old?.file === file) next.set(path, old); else next.delete(path); }));
    }
    await Promise.all(reads);
    if (this.active && this.snapshotToken === token && this.provider() === api) {
      const refreshed = this.pendingDirty; this.pendingDirty = new Set();
      this.sourceSnapshots = next; this.refreshCommentEditors?.(refreshed);
      for (const fn of this.readingRefresh || []) fn();
      for (const r of this.rails) if (r.adapter.kind === "reading" && refreshed.has(r.path)) r.place();
    }
  }
  async readSnapshot(view, file, path, doc, api) {
    let known = null; try { known = api?.comments?.sourceText?.(path) || null; } catch {}
    if (known && known.hash === doc.documentHash && typeof known.text === "string") return { file, hash: doc.documentHash, text: known.text };
    try {
      const raw = await this.app.vault.read(file);
      return this.active && this.provider() === api && view.file === file && file.path === path && this.app.vault.getAbstractFileByPath(path) === file && digest(raw) === doc.documentHash ? { file, hash: doc.documentHash, text: normalized(raw) } : null;
    } catch { return null; }
  }
  scheduleBubbles() { if (this.active && this.viewsStarted && !this.viewsFrame) this.viewsFrame = nextFrame(this.mainWindow(), () => { this.viewsFrame = null; this.updateBubbles(); }); }
  cancelViewsFrame() { const c = this.viewsFrame; this.viewsFrame = null; if (typeof c === "function") c(); }
  sharedChanged(api, comments) {
    let rev = null, members = [], small = "";
    try { rev = comments?.commentsRevision ?? comments?.index?.().signature ?? api?.journalRevision?.() ?? null; } catch {}
    try { members = (api?.getMembers?.() || []).map(m => [m?.id, m?.label]); } catch {}
    try { small = JSON.stringify([Boolean(api), comments?.locationsVersion ?? null, api?.getActor?.() || "", api?.admins?.() || [], members, this.settings, language()]); } catch { small = String(Math.random()); }
    const changed = small !== this.sharedSmall || rev !== this.sharedRevision;
    this.sharedSmall = small; this.sharedRevision = rev; return changed;
  }
  updateBubbles() {
    if (!this.active) return;
    this.cancelViewsFrame();
    const api = this.provider(), comments = api?.comments;
    if (comments && typeof comments.healthy === "function" && !comments.healthy()) return;
    if (this.viewsStarted) this.useAccount();
    const leaves = this.app.workspace?.getLeavesOfType?.("markdown") || [], docs = new Map();
    for (const { view } of leaves) { const p = view?.file?.path; if (p && !docs.has(p)) { const d = documentOf(comments, p); if (d) docs.set(p, d); } }
    const shared = this.sharedChanged(api, comments), dirty = new Set(), keys = new Map();
    for (const [p, d] of docs) { keys.set(p, d.documentHash); if (shared || this.pathKeys?.get(p) !== d.documentHash) dirty.add(p); }
    this.pathKeys = keys;
    for (const p of this.sourceSnapshots.keys()) if (!docs.has(p)) this.sourceSnapshots.delete(p);
    void this.updateSnapshots(docs, dirty);
    this.syncReadingRails(new Set(docs.keys()), dirty);
    this.reviveReadingViews(leaves, docs);
    const live = new Set(leaves.map(l => l.view));
    if (this.lastMarkdown && !live.has(this.lastMarkdown)) this.lastMarkdown = null;
    const cur = this.app.workspace.getActiveViewOfType(MarkdownView); if (cur?.file) this.lastMarkdown = cur;
    const boardReady = this.hasBoard();
    for (const [v, e] of this.bubbles) if (!live.has(v) || !docs.has(v.file?.path) || v.file?.path !== e.path) { e.button.remove(); e.host.classList.remove("orbit-comments-source"); this.bubbles.delete(v); }
    for (const { view } of leaves) {
      if (!docs.has(view.file?.path)) continue;
      let e = this.bubbles.get(view);
      if (!e) {
        const path = view.file.path, host = view.contentEl || view.containerEl; host.classList.add("orbit-comments-source");
        const btn = kit.button(host, { label: t("Comments ({count})", { count: 0 }), icon: "message-square", onClick: () => { void this.run(() => this.openBoard(path)); } });
        btn.classList.add("orbit-comments-bubble"); btn.dataset.action = "open-board-comments"; e = { path, host, button: btn, counted: false }; this.bubbles.set(view, e);
      }
      e.button.hidden = this.adapter?.board === false; e.button.disabled = !boardReady; e.button.setAttribute("aria-disabled", String(!boardReady));
      e.button.title = boardReady ? "" : t("Enable Orbit Board to see all comments.");
      if (dirty.has(e.path)) e.counted = false;
      this.syncBubble(view, e, api);
    }
  }
  syncBubble(view, entry, api = this.provider()) {
    entry.button.hidden = Boolean(this.railOf(view)?.alive) || this.railShown(view);
    if (entry.button.hidden || entry.counted || !api?.comments) return;
    let count = 0; try { count = api.comments.query({ path: entry.path }).filter(tp => tp.kind === "document" && !tp.resolved).length; } catch { return; }
    entry.counted = true; setLabel(entry.button, t("Comments ({count})", { count }));
  }
  hasUnsavedWork() {
    if (!this.active) return false;
    const hasText = ed => Boolean(String(ed?.getValue?.() ?? "").trim());
    for (const r of this.rails || []) if (r.draft && (r.draft.busy || hasText(r.draft.editor))) return true;
    const open = this.popoverInstance?.current;
    if (open && (open.sender?.busy || hasText(open.editor))) return true;
    for (const d of this.drafts?.values() || []) if ((d?.pendingPosts || []).some(p => p?.state === "pending" || p?.state === "failed")) return true;
    return false;
  }
  onunload() {
    this.api = undefined; this.active = false; this.structureMode?.exit(); this.structureMode = null; this.popoverInstance?.close(); this.cancelViewsFrame(); clearTimeout(this.flashTimer);
    const pf = this.placeFrame; this.placeFrame = null; if (typeof pf === "function") pf();
    this.startupAbort?.abort(); this.draftKeeper?.dispose(); this.stopEdition();
    this.app.workspace.trigger("orbit-comments:unload");
    for (const c of [...(this.discussions || [])]) { try { c(); } catch {} } this.discussions?.clear();
    for (const r of [...(this.rails || [])]) r.destroy();
    for (const secs of this.readingSections?.values() || []) for (const e of secs) e.retire?.();
    this.readingRails?.clear(); this.readingSections?.clear();
    for (const m of [...(this.readingMarks?.values() || [])]) m.dispose();
    this.sourceSnapshots.clear(); for (const d of [...this.toolbars.keys()]) this.dropToolbar(d); this.drafts.forget?.(); this.composeDrafts?.forget?.();
    for (const e of this.bubbles.values()) { e.button.remove(); e.host.classList.remove("orbit-comments-source"); } this.bubbles.clear(); this.lastMarkdown = null;
    const off = this.unregister; this.unregister = this.registeredWith = this.service = this.announced = this.reattaching = null;
    try { off?.(); } catch {} this.railChanged(); this.stopHistory(); clearSectionCaches();
    this.releaseEdition?.(); this.releaseEdition = null;
    try { require("../ui/floating").closeOverlays(this); } finally { releaseKitStyles(this); }
  }
}

module.exports = { CommentsCorePlugin };
