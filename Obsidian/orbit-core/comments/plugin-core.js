"use strict";

const { Plugin, MarkdownView, MarkdownRenderChild, Notice, Component } = require("obsidian");
const { t, language, configureI18n, languageResolver } = require("../runtime/i18n");
const { useEdition, wordingOf, eventsOf, hostOf, archivedIn, hiddenIn } = require("./edition");

const digest = text => require("../markdown/markdown").digest(text);
const normalized = text => require("../collab/comment-anchor").normalized(text);
const rangesMod = () => require("./comment-ranges");
const panelMod = () => require("./comment-panel");
const nextFrame = (...a) => require("../runtime/frame").nextFrame(...a);
const changeBus = app => require("../runtime/change-bus").changeBus(app);
const discussion = () => require("./discussion");
const draftsMod = () => require("./drafts");
const readingSelection = () => require("./reading-selection");
const sidebarMod = () => require("./sidebar");
const safe = (fn, fb = null) => { try { return fn(); } catch { return fb; } };

const RETIRED_VIEW = "orbit-comments";
const SIDEBAR_VIEW = "orbit-comments-sidebar";
const CHANGED = "Source or identity changed. Capture the passage again.";
const RECAPTURE = "Identity or view changed. Recapture the passage; your text is kept.";
const PASSAGE_CHANGED = "The passage changed while you were writing. Select it again; your text is kept.";
const UNSAVED_NOTE = "Save the source before capturing a comment.";
const NOTE_SAVE_MS = 4000, NOTE_LOOK_MS = 250;
const BUS_KINDS = Object.freeze(["store.records", "vault.content", "vault.metadata", "identity.actor", "settings", "git.head"]);
const LEAVES = Object.freeze(["tab", "split", "window", "current"]);
const API_PASS = ["query", "displayQuote", "reactions", "threadsRevision"], API_ASKED = ["capture", "add", "edit", "remove", "resolve", "reattach", "react", "threads", "thread"];
const DEFAULT_SETTINGS = Object.freeze({ margin: true, marginAutoFold: true, marginWidth: 280, showResolved: false });
const MARGIN_WIDTH = Object.freeze({ min: 220, max: 400, step: 10 });
const DEVICE_PREFIX = "orbit-comments-";
const SHOW_RESOLVED = `${DEVICE_PREFIX}show-resolved`;
const showResolvedKey = (login, key = SHOW_RESOLVED) => (login ? `${key}:${login}` : key);

function settingsFrom(data) {
  const src = data && typeof data === "object" && !Array.isArray(data) ? data : {}, w = src.marginWidth;
  return {
    margin: typeof src.margin === "boolean" ? src.margin : DEFAULT_SETTINGS.margin,
    marginAutoFold: typeof src.marginAutoFold === "boolean" ? src.marginAutoFold : DEFAULT_SETTINGS.marginAutoFold,
    marginWidth: Number.isInteger(w) && w >= MARGIN_WIDTH.min && w <= MARGIN_WIDTH.max ? w : DEFAULT_SETTINGS.marginWidth,
    showResolved: typeof src.showResolved === "boolean" ? src.showResolved : DEFAULT_SETTINGS.showResolved,
  };
}
const storedValues = ({ showResolved: _s, ...stored }) => stored;
const storedChoice = (app, key) => safe(() => app?.loadLocalStorage?.(key));
function deviceSettings(app, data, login = "", key = SHOW_RESOLVED) {
  const own = login ? storedChoice(app, showResolvedKey(login, key)) : null;
  const stored = typeof own === "boolean" ? own : storedChoice(app, key);
  return { showResolved: typeof stored === "boolean" ? stored : settingsFrom(data).showResolved };
}
const settingsNotSaved = (message = "Comments settings were not saved.") => new Notice(t("{field}: {value}", { field: t("Document comments"), value: t(message) }));
function saveDeviceSettings(app, settings, login = "", key = SHOW_RESOLVED) {
  const showResolved = Boolean(settings?.showResolved), target = showResolvedKey(login, key);
  safe(() => app?.saveLocalStorage?.(target, Object(showResolved)));
  if (storedChoice(app, target) !== showResolved) settingsNotSaved();
  return { showResolved };
}

const onScreen = view => { const el = view?.containerEl ?? view?.contentEl; return !el || el.nodeType !== 1 || require("../runtime/visibility").leafVisible(view); };

function readingScroller(view) {
  const own = view?.previewMode?.containerEl;
  if (own?.classList?.contains("markdown-preview-view") && view.contentEl?.contains?.(own)) return own;
  for (const r of view?.contentEl?.querySelectorAll?.(".markdown-reading-view") || []) {
    const s = [...(r.children || [])].find(c => c.classList?.contains("markdown-preview-view"));
    if (s) return s;
  }
  return null;
}

class PassageBubble extends MarkdownRenderChild {
  constructor(container, plugin, path, info) {
    super(container);
    Object.assign(this, { plugin, path, info, file: plugin.app.vault.getAbstractFileByPath?.(path) });
  }
  onload() {
    this.containerEl.classList.add("orbit-comments-section");
    this.control = panelMod().iconAction(this.containerEl, "message-square-plus", "Comment on this passage", () => {
      void this.plugin.run(() => this.plugin.capturePassage(this.path, this.info, this.containerEl, this.file));
    }, "orbit-comments-passage", "comment-passage");
    this.entry = { el: this.containerEl, info: this.info, path: this.path, retire: () => this.retire() };
    this.plugin.addSection?.(this.entry);
    if (this.containerEl.ownerDocument.defaultView) readingSelection().trackReadingSelection(this.containerEl, this.plugin, this.path, this.info, this, this.file);
  }
  retire() { this.control?.remove(); this.control = null; this.containerEl.classList.remove("orbit-comments-section"); }
  onunload() { this.retire(); this.plugin.removeSection?.(this.entry); }
}

class CommentsCorePlugin extends Plugin {
  async onload() {
    this.releaseEdition = useEdition(this.adapter);
    this.startEdition();
    const { KeptDrafts, ComposeDrafts, draftKeeper } = draftsMod(), changed = now => this.draftKeeper?.changed(now);
    Object.assign(this, {
      active: true, reattaching: null, bubbles: new Map(), sourceSnapshots: new Map(), toolbars: new Map(), toolbarLifetimes: new Map(),
      drafts: new KeptDrafts(changed), composeDrafts: new ComposeDrafts(changed),
      discussions: new Set(), rails: new Set(), readingRails: new Map(), readingSections: new Map(),
      sectionMemo: new WeakMap(), revivedViews: new WeakMap(), thaws: new Map(), railWaiters: new Set(), pendingDirty: new Set(),
    });
    this.draftKeeper = draftKeeper(this.app, {
      prefix: DEVICE_PREFIX, compose: this.composeDrafts, replies: this.drafts, report: kept => { if (!kept && this.active) new Notice(t(draftsMod().NOT_KEPT), 10000); },
    });
    this.settingsAccount = this.account();
    this.settings = { ...settingsFrom(null), ...deviceSettings(this.app, null, this.settingsAccount, this.deviceKey()) };
    this.useLanguage();
    this.startup = require("../runtime/startup").startupScheduler(this.app);
    this.startupAbort = new AbortController();
    this.registerEditorExtension(require("./editor-extension").createCommentsExtension(this));
    this.settingsTab = this.addSettingsTab();
    this.registerView(SIDEBAR_VIEW, leaf => new (sidebarMod().CommentsSidebarView)(leaf, this));
    require("../runtime/sidebar-tabs").useSidebarTabs(this, { defaultTab: SIDEBAR_VIEW });
    this.addRibbonIcon?.("message-square", "Orbit Comments", () => { void this.run(() => this.showSidebar({ focus: true })); })?.setAttribute?.("aria-label", t("Show comments in the sidebar"));
    const commands = [
      ["comment-document", "Comment on active document", null, () => { void this.run(() => this.captureActive(false)); }],
      ["comment-selection", "Comment on selected source text", [{ modifiers: ["Mod", "Shift"], key: "m" }], () => {
        const tb = this.toolbars.get(this.activeMarkdown()?.contentEl?.ownerDocument);
        tb?.snapshot ? tb.activate() : void this.run(() => this.captureActive(true));
      }],
      ["show-sidebar", "Show comments in the sidebar", null, () => { void this.run(() => this.showSidebar({ focus: true })); }],
      ["comment-structure", "Comment on a structure", [{ modifiers: ["Mod", "Shift"], key: "k" }], () => { void this.run(() => this.startStructureMode()); }],
      ["toggle-margin", "Show comments in the margin", null, () => {
        const rail = this.activeMarkdown() && this.railOf(this.activeMarkdown());
        if (rail) rail.toggle();
        else if (!this.settings.margin) new Notice(t("Comments in the margin are turned off in the Orbit Comments settings."));
      }],
    ];
    for (const [id, name, hotkeys, callback] of commands) this.addCommand({ id, name: t(name), ...(hotkeys ? { hotkeys } : {}), callback });
    const ws = this.app.workspace;
    this.registerEvent(ws.on("editor-menu", (menu, editor, view) => {
      if (!archivedIn(view?.file?.path, this.app, this.adapter || undefined)) {
        menu.addItem(item => item.setTitle(t("Comment on selected source text")).setIcon("message-square-plus").onClick(() => { void this.run(() => this.captureEditor(editor, view)); }));
      }
    }));
    this.subscribeChanges();
    this.registerEvent(ws.on("window-close", (_w, win) => this.windowClosed(win?.document)));
    this.registerEvent(ws.on("layout-change", () => this.endVisits()));
    this.registerEvent(ws.on("orbit-comments:open-thread", req => { if (req && typeof req === "object") void this.run(() => this.openThread(req)); }));
    if (typeof this.app.vault?.on === "function") this.registerEvent(this.app.vault.on("rename", (f, old) => this.renamed(f, old)));
    this.registerMarkdownPostProcessor(require("../runtime/post-processor").guardedPostProcessor(this.app, this.manifest.id, (el, ctx) => {
      if (el.closest?.(".orbit-discussion, .orbit-live-editor, .orbit-comment-render, .orbit-comment-panel, .orbit-comments-popover, .orbit-comments-margin, .orbit-board-rich")) return;
      const info = ctx.getSectionInfo(el);
      if (info && rangesMod().documentOf(this.provider()?.comments, ctx.sourcePath)) {
        ctx.addChild(new PassageBubble(el, this, ctx.sourcePath, { text: info.text, lineStart: info.lineStart, lineEnd: info.lineEnd }));
      }
    }));
    const c = () => this.requireProvider().comments, asked = work => require("../ui/action-error").inActionWords(work);
    const api = {
      version: 1,
      open: o => asked(() => (this.ensureProvider(), this.open(o))),
      topics: f => c().query(f),
      renderDiscussion: (p, o) => this.renderDiscussion(p, o),
      openDiscussion: o => this.openDiscussion(o),
      reveal: r => asked(() => (this.ensureProvider(), this.reveal(r))),
      openThread: r => asked(() => (this.ensureProvider(), this.openThread(r))),
      changeRange: (id, a, o) => asked(async () => { const r = await c().changeRange(id, a, o); this.forgetCommentRange?.(id); return r; }),
      canChangeRange: id => safe(() => Boolean(this.provider()?.comments?.canChangeRange?.(id)), false),
      startRangeChange: id => this.startRangeChange(id),
    };
    for (const m of API_PASS) api[m] = (...a) => c()[m](...a);
    for (const m of API_ASKED) api[m] = (...a) => asked(() => c()[m](...a));
    this.api = Object.freeze(api);
    this.ensureProvider();
    const signal = this.startupAbort.signal, after = Array.isArray(this.adapter?.after) ? [...this.adapter.after] : [];
    void this.startup.schedule(() => this.startViews(), { priority: "visible", after, label: "orbit-comments:views", waitMs: 10000, signal }).catch(() => {});
    void this.startup.schedule(() => this.watchChanges(), { priority: "idle", label: "orbit-comments:changes", signal }).catch(() => {});
    await Promise.all([
      Promise.resolve().then(() => this.followStore()).catch(() => null),
      this.onExternalSettingsChange(),
    ]);
  }

  get popover() { return (this.popoverInstance ||= new (require("./popover").CommentPopover)(this)); }
  get historyShown() { return typeof this.adapter?.openHistory === "function"; }
  account() { return safe(() => this.provider()?.getActor?.() || "", ""); }
  deviceKey() { return typeof this.adapter?.deviceKey === "string" && this.adapter.deviceKey ? this.adapter.deviceKey : undefined; }
  useLanguage() { configureI18n(languageResolver(this.app, { preferredBy: hostOf(this.adapter || undefined) })); }
  wording(k) { return wordingOf(k, this.adapter || undefined); }
  startEdition() { this.adapter?.start?.(this); }
  stopEdition() { safe(() => this.adapter?.stop?.(this)); }
  addSettingsTab() { return typeof this.adapter?.settingsTab === "function" ? this.adapter.settingsTab(this) : null; }
  followStore() { return typeof this.adapter?.follow === "function" ? this.adapter.follow(this) : null; }
  discussionModule() { return discussion(); }
  watchChanges() {}
  headMoved() {}
  endVisits() {}
  stopHistory() {}
  changesOf(p) { return typeof this.adapter?.changesOf === "function" ? this.adapter.changesOf(p) : null; }
  changesSince(p) { return typeof this.adapter?.changesSince === "function" ? this.adapter.changesSince(p) : 0; }
  async openNoteChanges(p, o = {}) { if (typeof this.adapter?.openHistory === "function") await this.adapter.openHistory(p, o); }
  mainWin() { return this.app.workspace?.containerEl?.ownerDocument?.defaultView || null; }
  scrollerOf(v) { return readingScroller(v); }

  useAccount() {
    const account = this.account(), before = this.draftKeeper.account;
    if (account) for (const cap of this.closeComposers(cap => cap.actor !== account)) if (this.composeDrafts.holds(cap.draft)) this.commentUnsent(cap);
    if (this.draftKeeper.useAccount(account) && (before || this.drafts.size)) this.app.workspace.trigger("orbit-comments:changed");
    this.unsent?.show();
    if (account === this.settingsAccount) return;
    this.settingsAccount = account;
    const { showResolved } = deviceSettings(this.app, this.settings, account, this.deviceKey());
    if (showResolved === this.settings.showResolved) return;
    this.settings = { ...this.settings, showResolved };
    for (const r of this.rails) r.requestSync();
    if (this.settingsTab?.containerEl?.isConnected) this.settingsTab.display();
  }

  subscribeChanges() {
    const ws = this.app.workspace;
    for (const ev of eventsOf("service", this.adapter || undefined)) this.registerEvent(ws.on(ev, () => this.ensureProvider()));
    for (const ev of ["layout-change", "active-leaf-change", "file-open", "orbit-comments:changed"]) this.registerEvent(ws.on(ev, () => this.scheduleBubbles()));
    this.registerEvent(ws.on("orbit-language:changed", () => { this.useLanguage(); this.scheduleBubbles(); }));
    for (const ev of eventsOf("legacy", this.adapter || undefined)) this.registerEvent(ws.on(ev, d => this.legacyChanged(ev, d)));
    safe(() => { const off = changeBus(this.app).subscribe(BUS_KINDS, (d, k) => this.changed(k, d)); if (off) this.register(off); });
  }

  changed(kind, detail) {
    if (!this.active) return;
    if (kind === "git.head") { this.headMoved(detail); return; }
    if (kind === "settings") { if (detail?.plugin === hostOf(this.adapter || undefined)) this.scheduleBubbles(); return; }
    this.busActive = true;
    if (kind === "store.records" && typeof this.adapter?.touches === "function" && this.adapter.touches(detail) === false) return;
    if ((kind === "vault.content" || kind === "vault.metadata") && !this.showsAny(detail?.paths)) return;
    if (kind === "identity.actor") { this.ensureProvider(); if (this.viewsStarted) this.useAccount(); }
    this.scheduleBubbles();
  }

  legacyChanged(ev, detail) {
    if (!this.active || this.busActive || (typeof this.adapter?.carriesPayload === "function" && this.adapter.carriesPayload(ev, detail) === true)) return;
    const warming = safe(() => this.adapter?.warming?.(this.app) === true, false);
    if (!this.viewsStarted && this.startup?.reached?.("layout") && !warming) this.startViews();
    else this.scheduleBubbles();
  }

  requireActive() { if (!this.active) throw new Error("Orbit Comments is disabled."); }
  fileAt(p) { return this.app.vault.getAbstractFileByPath?.(p) || null; }
  mdLeaves() { return this.app.workspace?.getLeavesOfType?.("markdown") || []; }
  activeView() { return this.app.workspace?.getActiveViewOfType?.(MarkdownView) || null; }
  async loadRawSettings() {
    if (typeof this.adapter?.loadSettings === "function") return this.adapter.loadSettings();
    const { readPluginData, hasUnreadableData } = require("../runtime/plugin-data");
    const { data, state } = await readPluginData(this);
    return state === "unreadable" || (state === "missing" && await hasUnreadableData(this)) ? undefined : data;
  }
  saveRawSettings(values) {
    if (typeof this.adapter?.saveSettings === "function") {
      if (!this.settingsReadable) throw new Error("Comments settings were not saved.");
      return this.adapter.saveSettings(values);
    }
    const recover = this.settingsReadable ? undefined : () => this.active ? this.settingsRecovery?.() ?? "wait" : "wait";
    return require("../runtime/plugin-data").savePluginData(this, values, { recover });
  }
  showsAny(paths) { return !Array.isArray(paths) || this.mdLeaves().some(l => paths.includes(l.view?.file?.path)); }

  startViews() {
    if (!this.active || this.viewsStarted) return;
    this.viewsStarted = this.layoutReady = true;
    this.retireSidebar();
    this.ensureProvider();
    this.announce();
    this.useAccount();
    this.updateBubbles();
  }

  renamed(file, oldPath) {
    const path = file?.path;
    if (!this.active || typeof oldPath !== "string" || typeof path !== "string" || oldPath === path) return;
    const pages = this.draftPages();
    this.composeDrafts.renamed(oldPath, path, pages);
    for (const { capture } of this.composers()) pages.follow(capture.spot.bound, oldPath, path);
  }

  readingRailFor(p) { for (const [v, r] of this.readingRails || []) if (r.alive && v.file?.path === p) return r; return null; }
  changesShown(p) { for (const r of this.rails || []) if (r.alive && r.path === p) { r.syncChanges(p); r.applyState(); r.place(); } }
  provider() { const api = this.adapter?.service?.(this.app) ?? null; return this.active && api?.version === 1 && api.comments?.version === 1 ? api : null; }
  requireProvider() { this.ensureProvider?.(); const api = this.provider(); if (!api) throw new Error(this.wording("service-missing")); return api; }

  ensureProvider() {
    if (!this.active || this.registering || typeof this.adapter?.connect !== "function") return;
    this.registering = true;
    try { this.adapter.connect(this); } catch {} finally { this.registering = false; }
    this.announce();
  }

  announce() {
    if (this.active && this.layoutReady && this.service && this.announced !== this.service && this.provider()?.comments === this.service) {
      this.announced = this.service;
      this.app.workspace.trigger("orbit-comments:ready");
    }
  }

  renderDiscussion(parent, opts = {}) {
    this.requireActive();
    this.ensureProvider();
    return this.track(this.discussionModule().renderDiscussion(parent, { ...opts, app: opts.app || this.app }));
  }

  openDiscussion(opts = {}) {
    this.requireActive();
    this.ensureProvider();
    return this.track(this.discussionModule().openDiscussion({ ...opts, app: opts.app || this.app }));
  }

  track(cleanup) {
    if (typeof cleanup !== "function") return cleanup;
    if (this.discussions.size >= (this.pruneAt || 64)) {
      for (const x of this.discussions) if (x.root && !x.root.orbitDiscussion) this.discussions.delete(x);
      this.pruneAt = Math.max(64, this.discussions.size * 2);
    }
    const tracked = () => { this.discussions.delete(tracked); return cleanup(); };
    const { length: _l, name: _n, ...props } = Object.getOwnPropertyDescriptors(cleanup);
    Object.defineProperties(tracked, props);
    this.discussions.add(tracked);
    return tracked;
  }

  activeMarkdown() { return this.activeView() || this.lastMarkdown; }

  async run(action) {
    try { await action(); return true; }
    catch (err) {
      if (this.active) new Notice(t("{field}: {value}", { field: t("Document comments"), value: err?.message ? panelMod().failedText(this.app, err, "command") : t(this.wording("attention")) }));
      return false;
    }
  }

  toolbar(doc) {
    const known = this.toolbars.get(doc);
    if (known && !known.disposed) return known;
    this.dropToolbar(doc);
    const { SelectionToolbar } = require("./comment-selection");
    const lifetime = this.addChild(new Component()), tb = new SelectionToolbar(doc, this, { lifetime });
    this.toolbars.set(doc, tb);
    this.toolbarLifetimes.set(doc, lifetime);
    return tb;
  }

  dropToolbar(doc) {
    this.toolbars.get(doc)?.dispose();
    this.toolbars.delete(doc);
    const l = this.toolbarLifetimes?.get(doc);
    this.toolbarLifetimes?.delete(doc);
    if (l) this.removeChild(l);
  }

  windowClosed(doc) { if (doc) { this.readingMarks?.get(doc)?.dispose(); this.dropToolbar(doc); } }

  async open({ path = "", topicId = "", commentId = "", focus = true } = {}) {
    this.requireActive();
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
    this.requireActive();
    const { topicId: given = "", commentId = "", leaf = "", path: hint = "", sidebar = false } = typeof req === "string" ? { topicId: req } : req || {};
    if (leaf && !LEAVES.includes(leaf)) throw new Error("Choose where to open the note: tab, split, window or current.");
    const api = this.requireProvider(), topicId = given || api.get("comment", commentId)?.values.documentId || "";
    let root = topicId ? api.get("comment", topicId) : null;
    if (!root && topicId && hint) { await api.comments.refresh({ scan: true }); root = api.get("comment", topicId); }
    if (!root || root.values.documentId !== topicId || root.values.parentId) throw new Error("Document thread is unavailable.");
    let loc = api.comments.location(topicId);
    if (loc.status === "attached") void Promise.resolve().then(() => api.comments.refresh()).catch(() => {});
    else {
      await api.comments.refresh();
      loc = api.comments.location(topicId);
      if (loc.status === "pending") { await api.comments.refresh({ scan: true }); loc = api.comments.location(topicId); }
    }
    const anchor = root.values.anchor, whole = anchor.kind === "document", known = loc.path || anchor.path;
    const path = !this.fileAt(known) && hint && this.fileAt(hint) ? hint : known;
    const attached = !whole && loc.status === "attached", status = whole || (attached && loc.exact) ? "attached" : attached ? "moved" : "detached";
    const target = whole ? { path, flash: false }
      : attached ? { path, from: loc.from, to: loc.to, quote: loc.quote, line: loc.line, flash: false }
        : { path, line: Number.isInteger(loc.lastLine) ? loc.lastLine : undefined, quote: anchor.quote, flash: true };
    if (!attached && !this.fileAt(path)) {
      if (sidebar) (await this.showSidebar({ path, topicId, focus: false }))?.revealThread?.(topicId, { commentId });
      this.showThread(topicId, { commentId });
      return sidebar ? { ok: true, status: "detached", topicId, path } : { ok: true, status: "detached" };
    }
    await this.openAt(target, leaf);
    await this.focusThread(topicId, { path, commentId, flash: attached, sidebar });
    return sidebar ? { ok: true, status, topicId, path } : { ok: true, status };
  }

  async openAt(target, leaf) {
    const file = this.fileAt(target.path);
    if (leaf === "split" || leaf === "window") {
      if (!file || file.children !== undefined) throw new Error("Document thread is unavailable.");
      const pane = this.app.workspace.getLeaf(leaf);
      await pane.openFile(file, { active: true, eState: Number.isInteger(target.line) ? { line: target.line } : undefined });
      safe(() => this.app.workspace.setActiveLeaf(pane, { focus: true }));
      return;
    }
    if (leaf === "current") {
      const cur = this.app.workspace.getMostRecentLeaf?.();
      if (cur && file && cur.view?.file !== file) await cur.openFile(file, { active: true });
    }
    await require("../collab/reveal").revealInNote(this.app, target, { focus: true, newLeaf: leaf === "tab" });
  }

  async focusThread(topicId, { path = "", commentId = "", flash = true, sidebar = false } = {}) {
    if (sidebar) {
      if (flash) this.flashThread(topicId);
      (await this.showSidebar({ path, topicId, focus: false }))?.revealThread?.(topicId, { commentId });
      return;
    }
    const rail = await this.railFor(path);
    if (!this.active) return;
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
        const v = this.activeView();
        if (!this.active) return finish(null);
        if (v?.file?.path !== path) return false;
        if (!this.settings.margin) return finish(null);
        const r = this.railOf(v);
        return Boolean(r && r.path === path && r.mode) && finish(r);
      };
      if (check()) return;
      this.railWaiters.add(check);
      timer = setTimeout(() => { const v = this.activeView(); finish(v?.file?.path === path ? this.railOf(v) : null); }, 1500);
    });
  }

  railChanged() { for (const check of [...(this.railWaiters || [])]) check(); }

  flashComment(container, commentId, disc = null) {
    if (!container || !commentId) return;
    const focusFn = typeof disc?.focus === "function" ? disc.focus : typeof disc?.showComment === "function" ? disc.showComment : null;
    if (focusFn && safe(() => focusFn(commentId) !== false, false)) return;
    const row = [...(container.querySelectorAll?.("[data-comment-id]") || [])].find(el => el.dataset.commentId === commentId);
    require("../collab/flash").flashElement(row || container, { block: "nearest" });
  }

  underlineAnchor(topicId) {
    const view = this.activeView();
    let mark = null;
    const current = () => {
      if (!mark?.isConnected || !(mark.dataset.orbitTopics || "").split(" ").includes(topicId)) mark = this.markOf(view, topicId);
      return mark || view?.contentEl || null;
    };
    return Object.assign(() => current()?.getBoundingClientRect?.() || null, { ownerDocument: view?.contentEl?.ownerDocument, element: current });
  }

  markOf(view, topicId) {
    const sel = ".orbit-comment-underline, .orbit-comment-point, .orbit-comment-reading-line";
    return [...(view?.contentEl?.querySelectorAll?.(sel) || []), ...(view?.containerEl?.ownerDocument?.querySelectorAll?.(".orbit-comment-reading-line") || [])]
      .find(el => el.isConnected && (el.dataset.orbitTopics || "").split(" ").includes(topicId)) || null;
  }

  showThread(topicId, { anchor = null, commentId = "" } = {}) {
    this.requireActive();
    const el = anchor?.ownerDocument && typeof anchor.getBoundingClientRect === "function" ? anchor : null;
    const fresh = el ? this.underlineAnchor(topicId) : null;
    const target = el ? Object.assign(() => (el.isConnected ? el.getBoundingClientRect() : fresh()), { ownerDocument: el.ownerDocument }) : anchor || this.underlineAnchor(topicId);
    return this.popover.thread(topicId, { anchor: target, commentId });
  }

  flashThread(topicId) {
    if (!this.active || !topicId) return;
    this.flashing = { id: topicId, until: Date.now() + 1700 };
    this.flashCommentEditors?.(topicId);
    for (const d of new Set(this.mdLeaves().map(l => l.view?.containerEl?.ownerDocument).filter(Boolean))) {
      for (const l of d.body?.querySelectorAll?.(".orbit-comment-reading-line") || []) {
        if ((l.dataset.orbitTopics || "").split(" ").includes(topicId)) l.classList.add("is-flash");
      }
    }
    clearTimeout(this.flashTimer);
    this.flashTimer = setTimeout(() => { this.flashTimer = null; if (this.active) for (const r of this.readingRefresh || []) r(); }, 1716);
  }

  passageMarkdown(a) { return this.passageQuote(a).markdown; }
  passageQuote(a, loc = null) { return a?.kind === "range" ? panelMod().anchorQuote(a, this.sourceSnapshots.get(a.path), loc) : { markdown: "", full: "", source: "none" }; }
  hasBoard() { const b = this.app.plugins?.plugins?.["orbit-board"]?.api; return b?.version === 1 && typeof b.openPosts === "function"; }

  reviveReadingViews(leaves, docs) {
    for (const { view } of leaves) {
      const p = view?.file?.path, doc = p && docs.get(p);
      if (!doc || view?.getMode?.() !== "preview" || !onScreen(view)) continue;
      const secs = this.readingSections?.get(p);
      if (secs && [...secs].some(e => e.el?.isConnected !== false && (!view.contentEl || view.contentEl.contains?.(e.el)))) {
        this.revivedViews?.set(view, doc.documentHash);
        continue;
      }
      if (this.revivedViews?.get(view) === doc.documentHash) continue;
      this.revivedViews?.set(view, doc.documentHash);
      safe(() => view.previewMode?.rerender?.(true));
    }
  }

  async openBoard(path) {
    const b = this.app.plugins?.plugins?.["orbit-board"]?.api;
    if (b?.version !== 1 || typeof b.openPosts !== "function") throw new Error("Enable Orbit Board to see all comments.");
    return b.openPosts({ text: path || "", path: path || "" });
  }

  startRangeChange(id, path = "") {
    if (this.reattaching?.id === id) { this.cancelRangeChange(); return false; }
    const api = this.provider();
    path ||= api?.comments.location(id)?.path || api?.get("comment", id)?.values.anchor?.path || "";
    if (!api?.comments.canChangeRange?.(id) || !path) throw new Error(this.wording("range-denied"));
    this.reattaching = { id, path };
    this.rangeChanged();
    new Notice(t("Select the new passage in the document, then click “Use as the new range”."));
    return true;
  }

  cancelRangeChange() { if (this.reattaching) { this.reattaching = null; this.rangeChanged(); } }
  rangeChanged() {
    for (const r of this.rails) r.requestSync();
    this.popoverInstance?.refreshRange?.();
    for (const tb of this.toolbars.values()) if (tb.snapshot) tb.show(tb.snapshot);
  }

  selectionLabel(snap = null) { return this.reattaching && (!snap?.path || snap.path === this.reattaching.path) ? "Use as the new range" : ""; }
  selectionExtra(snap = null) {
    if (this.reattaching || !snap?.path || snap.refused) return null;
    const id = this.activeThread(snap.path);
    return id ? { label: "Change range", activate: () => { this.reattaching = { id, path: snap.path }; } } : null;
  }

  activeThread(path) {
    const api = this.provider(), able = id => Boolean(id && api?.comments.canChangeRange?.(id) && api.comments.location(id)?.path === path);
    if (able(this.popoverInstance?.topicId)) return this.popoverInstance.topicId;
    for (const r of this.rails || []) if (r.alive && r.path === path) for (const id of [r.activeId, r.cursorTopic]) if (able(id)) return id;
    return "";
  }

  async postCapture(cap, text, reattachId = "") {
    const live = () => {
      const api = this.provider();
      if (!this.active || !cap || api !== cap.api || api?.getActor() !== cap.actor) throw new Error(RECAPTURE);
      return api;
    };
    const api = live(), { comments } = api;
    if (reattachId) return comments.changeRange(reattachId, cap.anchor);
    if (!String(text || "").trim()) throw new Error("Enter a comment first.");
    const { id } = cap.draft, saved = () => draftsMod().landed(api, id), prior = saved();
    if (prior) return prior;
    await this.followPassage(cap, api);
    live();
    try { return await comments.add({ id, topicKind: "document", anchor: cap.anchor, text, expectedSourceHash: cap.anchor.documentHash, expectedTopicHeads: [] }); }
    catch (err) { const record = saved(); if (record) return record; throw err; }
  }

  draftPages(api = this.provider()) {
    return new (require("./draft-page").DraftPages)({ comments: api?.comments, moves: api?.moves, fileAt: p => this.fileAt(p) });
  }

  async followPassage(cap, api) {
    const { comments } = api, { bound } = cap.spot, { passage, anchor } = cap;
    const { path, file, raw, hash } = await this.draftPages(api).find(bound, anchor.documentHash, f => this.savedNote(f));
    if (path !== (cap.file?.path || anchor.path)) new Notice(t("This page is now “{name}”. Your comment goes there.", { name: panelMod().noteName(path) }));
    cap.file = file;
    if (hash === anchor.documentHash && path === anchor.path && (rangesMod().documentOf(comments, path)?.documentKey || "") === anchor.documentKey) return;
    const text = normalized(raw), mode = passage?.mode || "text", at = anchor.kind === "document" ? { from: 0, to: 0 } : draftsMod().samePassage(passage, text);
    if (!at) throw new Error(PASSAGE_CHANGED);
    const next = await comments.capture({ path, expectedHash: hash, ...at, mode }).catch(err => { throw mode === "structure" ? new Error(PASSAGE_CHANGED) : err; });
    if (bound.documentKey && next.documentKey !== bound.documentKey) throw new Error(require("./draft-page").PAGE_GONE);
    Object.assign(cap, { anchor: next, passage: { text, ...at, mode } });
  }

  async savedNote(file) {
    const typed = ({ view }) => (view?.file === file && view.getMode?.() !== "preview" ? view.editor?.getValue?.() : null);
    for (const until = Date.now() + NOTE_SAVE_MS; ;) {
      const raw = await this.app.vault.read(file), saved = normalized(raw);
      if (this.mdLeaves().map(typed).every(text => typeof text !== "string" || normalized(text) === saved)) return raw;
      if (Date.now() >= until) throw new Error(UNSAVED_NOTE);
      await new Promise(resolve => setTimeout(resolve, NOTE_LOOK_MS));
    }
  }

  openDraft(cap) {
    const { api, anchor, actor } = cap, { landed } = draftsMod();
    Object.assign(cap, this.composeDrafts.open({ ...cap.passage, anchor, actor }, { pages: this.draftPages(api), landed: id => landed(api, id) }));
    this.closeComposers(open => open.draft === cap.draft);
    return cap;
  }

  composers() {
    const popover = this.popoverInstance, margins = [...(this.rails || [])].map(r => ({ capture: r.draft?.capture, close: () => r.cancelDraft(false) }));
    return [...margins, { capture: popover?.current?.capture, close: () => popover.close() }].filter(c => c.capture);
  }

  closeComposers(matches) {
    const closing = this.composers().filter(c => matches(c.capture));
    for (const c of closing) c.close();
    return closing.map(c => c.capture);
  }

  commentUnsent(cap) {
    if (!this.active) return;
    this.unsent ||= new (require("./unsent-comments").UnsentComments)({
      owner: this, body: () => this.app.workspace.containerEl.ownerDocument.body, account: () => this.account(), run: action => this.run(action),
      reopen: kept => { this.useAccount(); this.closeComposers(open => open.draft === kept.draft); this.popover.compose(kept, null); },
    });
    this.unsent.tell(cap, panelMod().noteName(cap.file?.path || cap.anchor.path));
  }

  composeEnded(cap) {
    if (typeof cap?.onEnd !== "function") return;
    setTimeout(() => {
      if (typeof cap.onEnd !== "function" || this.popoverInstance?.current?.capture === cap || [...(this.rails || [])].some(r => r.alive && r.draft?.capture === cap)) return;
      const end = cap.onEnd;
      cap.onEnd = null;
      safe(end);
    }, 0);
  }

  async stageCapture(anchor, api, actor, { view = null, kind = "editor", element = null, ref = null, geometry = null, onEnd = null, passage = null } = {}) {
    const reattach = this.reattaching, file = view?.file || this.fileAt(anchor.path);
    if (reattach && reattach.path === anchor.path) {
      if (anchor.kind !== "range") throw new Error("Select the new passage first.");
      this.reattaching = null;
      try { await this.postCapture({ anchor, api, actor }, "", reattach.id); } finally { this.rangeChanged(); }
      this.forgetCommentRange?.(reattach.id);
      await api.comments.refresh();
      try { return await this.reveal({ topicId: reattach.id }); } finally { if (typeof onEnd === "function") safe(onEnd); }
    }
    await this.draftPages(api).upToDate();
    if (!this.sameFile(anchor.path, file, api, actor, view)) throw new Error(CHANGED);
    this.useAccount();
    const cap = this.openDraft({ anchor, api, actor, file, passage, ...(typeof onEnd === "function" ? { onEnd } : {}) });
    for (const r of this.rails || []) {
      if (r.shown && !r.handedOff && r.adapter.kind === kind && (element ? r.contains(element) : r.adapter.source() === view) && r.compose(cap, ref)) return r;
    }
    return this.popover.compose(cap, geometry || element || view?.contentEl || null);
  }

  startStructureMode(view = this.activeMarkdown()) {
    if (!view?.file) throw new Error("Open a Markdown note first.");
    this.structureMode?.exit();
    const open = this.popoverInstance?.current;
    if (open && !String(open.editor?.getValue?.() ?? "").trim()) this.popoverInstance.close();
    const { StructureMode } = require("./structure-mode");
    return (this.structureMode = new StructureMode(this, view, { onExit: m => { if (this.structureMode === m) this.structureMode = null; } }));
  }

  sidebarView() {
    for (const l of this.app.workspace.getLeavesOfType?.(SIDEBAR_VIEW) || []) {
      if (l.view?.getViewType?.() === SIDEBAR_VIEW && typeof l.view.isShown === "function") return l.view;
    }
    return null;
  }

  async showSidebar({ path = "", focus = false, topicId = "" } = {}) {
    const ws = this.app.workspace;
    let leaf = ws.getLeavesOfType?.(SIDEBAR_VIEW)?.[0] || null;
    if (!leaf) {
      leaf = ws.getRightLeaf?.(false);
      if (!leaf) throw new Error("The right sidebar is unavailable.");
      await leaf.setViewState({ type: SIDEBAR_VIEW, active: focus });
    }
    if (ws.rightSplit?.collapsed) ws.rightSplit.expand?.();
    await ws.revealLeaf?.(leaf);
    const view = leaf.view;
    if (path) view?.setPath?.(path);
    if (topicId) view?.focusThread?.(topicId);
    if (focus) { ws.setActiveLeaf?.(leaf, { focus: true }); view?.focusContent?.(); }
    this.sidebarVisibility();
    return view;
  }

  sidebarVisibility(closing = null) {
    const vis = (this.app.workspace?.getLeavesOfType?.(SIDEBAR_VIEW) || []).some(l => l.view !== closing && l.view?.isShown?.());
    if (vis !== Boolean(this.sidebarVisible)) {
      this.sidebarVisible = vis;
      for (const r of this.rails || []) if (r.alive) r.setHandedOff(vis);
    }
    return vis;
  }

  sidebarFocus(path, topicId) {
    const v = this.sidebarView();
    return Boolean(v && topicId && (!path || !v.path || v.path === path)) && v.focusThread(topicId);
  }

  retireSidebar() {
    safe(() => this.app.workspace.detachLeavesOfType?.(RETIRED_VIEW));
    safe(() => {
      const stale = [];
      this.app.workspace.iterateAllLeaves?.(l => {
        if (l.view?.getViewType?.() === RETIRED_VIEW || l.getViewState?.()?.type === RETIRED_VIEW) stale.push(l);
      });
      for (const l of stale) l.detach();
    });
  }

  sameFile(path, file, api, actor, view = null) {
    return this.provider() === api && api.getActor() === actor && (!view || view.file === file)
      && (!file || file.path === path) && this.fileAt(path) === file;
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
    if (!file || view.file !== file || file.path !== path || this.fileAt(path) !== file) throw new Error(CHANGED);
    let saved = await this.app.vault.read(file);
    if (normalized(saved) !== normalized(raw)) {
      if (editor?.getValue?.() !== raw) throw new Error(CHANGED);
      const { saveOpenNote, OPEN_NOTE_CHANGED } = require("../storage/open-editor");
      if (await saveOpenNote(this.app, file) === "changed") throw new Error(OPEN_NOTE_CHANGED);
      if (!cur()) throw new Error(CHANGED);
      await api.comments.refresh({ scan: true });
      if (!cur()) throw new Error(CHANGED);
      saved = await this.app.vault.read(file);
      if (!cur()) throw new Error(CHANGED);
      if (normalized(saved) !== normalized(raw)) throw new Error("Save the source before capturing a comment.");
    }
    if (!rangesMod().documentOf(api.comments, path)) throw new Error("Save and reindex the document before capturing a comment.");
    const anchor = await api.comments.capture({ path, expectedHash: digest(saved), from, to, mode });
    if (!cur()) throw new Error(CHANGED);
    await this.stageCapture(anchor, api, actor, { view, kind: "editor", ref: from + (raw.startsWith("\uFEFF") ? 1 : 0), geometry, onEnd, passage: { text: normalized(saved), from, to, mode } });
  }

  async captureActive(sel = true) {
    const v = this.activeMarkdown();
    return sel ? this.captureFrom(v) : this.captureView(v, false);
  }

  async captureFrom(view) {
    const tb = this.toolbars.get(view?.contentEl?.ownerDocument), snap = tb?.snapshot;
    return snap && (snap.path === view.file?.path || view.contentEl.contains(snap.element)) ? tb.activate() : this.captureView(view, true);
  }

  async captureView(v, sel) { return v?.editor && v.getMode?.() !== "preview" ? this.captureEditor(v.editor, v, sel) : this.captureDocument(v); }

  async captureDocument(view) {
    if (!view?.file) throw new Error("Open a Markdown document first.");
    const api = this.requireProvider(), file = view.file, path = file.path, actor = api.getActor();
    const anchor = await api.comments.capture({ path, expectedHash: rangesMod().documentOf(api.comments, path)?.documentHash });
    const text = normalized(await this.app.vault.read(file));
    if (!this.sameFile(path, file, api, actor, view)) throw new Error(CHANGED);
    await this.stageCapture(anchor, api, actor, { view, kind: "reading", geometry: view.contentEl, passage: { text, from: 0, to: 0, mode: "text" } });
  }

  async captureReading(path, snap, from, to, geometry, container = null, mode = "text", { onEnd = null } = {}) {
    const api = this.requireProvider(), actor = api.getActor();
    const anchor = await api.comments.capture({ path, expectedHash: snap.hash, from, to, mode });
    if (!this.sameFile(path, snap.file, api, actor)) throw new Error(CHANGED);
    await this.stageCapture(anchor, api, actor, { kind: "reading", element: container, ref: container ? { element: container } : null, geometry, onEnd, passage: { text: snap.text, from, to, mode } });
  }

  async capturePassage(path, info, geometry = null, expectedFile = null) {
    const api = this.requireProvider(), actor = api.getActor(), doc = rangesMod().documentOf(api.comments, path), file = this.fileAt(path);
    if (!doc || !file || (expectedFile && expectedFile !== file)) throw new Error("Source is unavailable or excluded.");
    const text = normalized(await this.app.vault.read(file)), lines = text.split("\n");
    if (text !== normalized(info.text) || !Number.isInteger(info.lineStart) || !Number.isInteger(info.lineEnd)
      || info.lineStart < 0 || info.lineEnd < info.lineStart || info.lineEnd >= lines.length) {
      throw new Error("Rendered passage is stale. Reopen the source before commenting.");
    }
    const from = lines.slice(0, info.lineStart).reduce((s, l) => s + l.length + 1, 0);
    const to = from + lines.slice(info.lineStart, info.lineEnd + 1).join("\n").length;
    const anchor = await api.comments.capture({ path, expectedHash: doc.documentHash, from, to });
    if (!this.sameFile(path, file, api, actor)) throw new Error(CHANGED);
    const element = typeof geometry?.getBoundingClientRect === "function" && geometry.ownerDocument ? geometry : null;
    await this.stageCapture(anchor, api, actor, { kind: "reading", element, ref: element ? { element } : null, geometry, passage: { text, from, to, mode: "text" } });
  }

  addSection(e) {
    (this.readingSections.get(e.path) || this.readingSections.set(e.path, new Set()).get(e.path)).add(e);
    this.sectionsVersion = (this.sectionsVersion || 0) + 1;
    this.placeReading(e.path);
  }

  removeSection(e) {
    const s = this.readingSections?.get(e?.path);
    if (!s?.delete(e)) return;
    if (!s.size) this.readingSections.delete(e.path);
    this.sectionsVersion = (this.sectionsVersion || 0) + 1;
    this.placeReading(e.path);
  }

  placeReading(path) {
    (this.placeQueue ||= new Set()).add(path);
    if (this.placeFrame) return;
    this.placeFrame = nextFrame(this.mainWin(), () => {
      this.placeFrame = null;
      const paths = this.placeQueue;
      this.placeQueue = new Set();
      if (this.active) for (const r of this.rails || []) if (r.adapter.kind === "reading" && paths.has(r.path)) r.place();
    });
  }

  renderedSections(path, scroller, snap) {
    const ver = this.sectionsVersion || 0, known = (this.renderedByScroller ||= new WeakMap()).get(scroller);
    if (known?.path === path && known.snapshot === snap && known.version === ver) return known.sections;
    const memo = this.sectionMemo.get(snap) || (m => (this.sectionMemo.set(snap, m), m))(new Map());
    const same = text => (memo.has(text) ? memo.get(text) : (memo.set(text, typeof text === "string" && normalized(text) === snap.text), memo.get(text)));
    const sections = [...(this.readingSections.get(path) || [])].filter(e => e.el.isConnected && scroller.contains(e.el) && same(e.info.text)).sort((a, b) => a.info.lineStart - b.info.lineStart);
    this.renderedByScroller.set(scroller, { path, snapshot: snap, version: ver, sections });
    return sections;
  }

  sectionTop(e, snap, from) { return readingSelection().sectionTop(e.el, e.info, snap, from); }

  syncReadingRails(allowed = this.readingAllowed || new Set(), dirty = null) {
    this.readingAllowed = allowed;
    const wanted = new Set();
    if (this.active && this.settings.margin) {
      for (const { view } of this.mdLeaves()) {
        const path = view?.file?.path;
        if (view?.getMode?.() !== "preview" || typeof path !== "string" || !path.endsWith(".md") || hiddenIn(path, this.adapter || undefined)) continue;
        const scroller = this.scrollerOf(view);
        if (!scroller) continue;
        wanted.add(view);
        let rail = this.readingRails.get(view);
        if (rail && (!rail.alive || rail.adapter.scroller !== scroller)) { rail.destroy(); rail = null; }
        if (!rail) { rail = require("./margin").readingRail(this, view, scroller); this.readingRails.set(view, rail); rail.requestSync(); }
        else if (!dirty || dirty.has(path)) rail.requestSync();
      }
    }
    for (const [v, r] of this.readingRails) if (!wanted.has(v)) { r.destroy(); this.readingRails.delete(v); }
  }

  pathsOf(p) {
    const e = safe(() => this.provider()?.moves?.history?.(p) || [], []);
    return [...new Set([p, ...e.map(m => m?.from).filter(x => typeof x === "string" && x)])];
  }

  coldThreads(p) {
    return safe(() => {
      const api = this.provider();
      return p && typeof api?.coldTopics === "function" ? this.pathsOf(p).reduce((s, x) => s + (Number(api.coldTopics({ kind: "thread", path: x })?.count) || 0), 0) : 0;
    }, 0);
  }

  thawThreads(p) {
    const running = this.thaws?.get(p);
    if (running) return running;
    const work = (async () => {
      const api = this.requireProvider();
      if (!p || typeof api.thaw !== "function") return 0;
      let n = 0;
      for (const x of this.pathsOf(p)) n += Number(await api.thaw({ kind: "thread", path: x })) || 0;
      return n;
    })().finally(() => { if (this.thaws?.get(p) === work) this.thaws.delete(p); });
    (this.thaws ||= new Map()).set(p, work);
    return work;
  }

  thawingThreads(p) { return this.thaws?.get(p) || null; }
  railOf(v) {
    const k = v?.getMode?.() === "preview" ? "reading" : "editor";
    for (const r of this.rails || []) if (r.alive && r.adapter.kind === k && r.adapter.source() === v) return r;
    return null;
  }
  railShown(v) { return Boolean(this.railOf(v)?.shown); }
  syncBubbles() { if (this.active) for (const [v, e] of this.bubbles) this.syncBubble(v, e); }

  async updateSettings(patch) {
    if (!this.active) return;
    if (Object.hasOwn(patch, "showResolved")) {
      this.settingsAccount = this.account();
      this.settings = { ...this.settings, ...saveDeviceSettings(this.app, patch, this.settingsAccount, this.deviceKey()) };
      this.applySettings();
    }
    const shared = storedValues(patch);
    if (!Object.keys(shared).length) return this.saving;
    this.saving = (this.saving || Promise.resolve()).then(async () => {
      if (!this.active) return;
      if (!this.settingsReadable) await this.readSettings();
      if (!this.active) return;
      const values = storedValues(settingsFrom({ ...this.settings, ...shared }));
      if (await this.saveRawSettings(values) === "changed") return this.readSettings();
      if (!this.active) return;
      this.settingsReadable = true;
      this.settings = { ...this.settings, ...values };
      this.applySettings();
    }).catch(error => {
      if (!this.active) return;
      const recoveryError = !this.settingsReadable && error?.code === require("../runtime/plugin-data").SETTINGS_NOT_SAVED;
      settingsNotSaved(recoveryError ? error.message : undefined);
      if (this.settingsTab?.containerEl?.isConnected) this.settingsTab.display();
    });
    return this.saving;
  }

  onExternalSettingsChange() {
    if (!this.active || (typeof this.loadData !== "function" && typeof this.adapter?.loadSettings !== "function")) return;
    this.saving = (this.saving || Promise.resolve()).then(() => this.readSettings());
    return this.saving;
  }

  async readSettings() {
    if (!this.active) return;
    this.settingsReadable = false;
    const data = await this.loadRawSettings().catch(() => undefined);
    if (!this.active || data === undefined) return;
    this.settingsReadable = true;
    this.settingsAccount = this.account();
    const next = { ...settingsFrom(data), ...deviceSettings(this.app, data, this.settingsAccount, this.deviceKey()) };
    if (JSON.stringify(next) === JSON.stringify(this.settings)) return;
    this.settings = next;
    this.applySettings();
    if (this.settingsTab?.containerEl?.isConnected) this.settingsTab.display();
  }

  applySettings() {
    if (!this.active) return;
    for (const r of this.rails) { r.requestSync(); r.schedule(); }
    this.refreshCommentEditors?.();
    this.scheduleBubbles();
    safe(() => changeBus(this.app).publish("settings", { plugin: "orbit-comments" }));
  }

  async updateSnapshots(docs, dirty) {
    for (const p of dirty) this.pendingDirty.add(p);
    const token = this.snapshotToken = {}, api = this.provider(), next = new Map(), reads = [];
    const leaves = this.mdLeaves(), shown = leaves.filter(l => onScreen(l.view));
    for (const { view } of [...shown, ...leaves.filter(l => !shown.includes(l))]) {
      const file = view.file, path = file?.path, doc = docs.get(path);
      if (!doc || next.has(path)) continue;
      const old = this.sourceSnapshots.get(path);
      if (old?.file === file && old.hash === doc.documentHash) { next.set(path, old); continue; }
      next.set(path, old?.file === file ? old : null);
      reads.push(this.readSnapshot(view, file, path, doc, api).then(snap => {
        if (snap) next.set(path, snap);
        else if (old?.file === file) next.set(path, old);
        else next.delete(path);
      }));
    }
    await Promise.all(reads);
    if (this.active && this.snapshotToken === token && this.provider() === api) {
      const refreshed = this.pendingDirty;
      this.pendingDirty = new Set();
      this.sourceSnapshots = next;
      this.refreshCommentEditors?.(refreshed);
      for (const fn of this.readingRefresh || []) fn();
      for (const r of this.rails) if (r.adapter.kind === "reading" && refreshed.has(r.path)) r.place();
    }
  }

  async readSnapshot(view, file, path, doc, api) {
    const known = safe(() => api?.comments?.sourceText?.(path) || null);
    if (known && known.hash === doc.documentHash && typeof known.text === "string") return { file, hash: doc.documentHash, text: known.text };
    try {
      const raw = await this.app.vault.read(file);
      return this.active && this.provider() === api && view.file === file && file.path === path
        && this.fileAt(path) === file && digest(raw) === doc.documentHash
        ? { file, hash: doc.documentHash, text: normalized(raw) } : null;
    } catch { return null; }
  }

  scheduleBubbles() {
    if (this.active && this.viewsStarted && !this.viewsFrame) {
      this.viewsFrame = nextFrame(this.mainWin(), () => { this.viewsFrame = null; this.updateBubbles(); });
    }
  }

  sharedChanged(api, comments) {
    const rev = safe(() => comments?.commentsRevision ?? comments?.index?.().signature ?? api?.journalRevision?.() ?? null);
    const members = safe(() => (api?.getMembers?.() || []).map(m => [m?.id, m?.label]), []);
    const small = safe(() => JSON.stringify([Boolean(api), comments?.locationsVersion ?? null, api?.getActor?.() || "", api?.admins?.() || [], members, this.settings, language()]), String(Math.random()));
    const changed = small !== this.sharedSmall || rev !== this.sharedRevision;
    this.sharedSmall = small;
    this.sharedRevision = rev;
    return changed;
  }

  updateBubbles() {
    if (!this.active) return;
    if (typeof this.viewsFrame === "function") this.viewsFrame();
    this.viewsFrame = null;
    if (this.viewsStarted) this.useAccount();
    const api = this.provider(), comments = api?.comments;
    if (comments && typeof comments.healthy === "function" && !comments.healthy()) return;
    const leaves = this.mdLeaves(), docs = new Map();
    for (const { view } of leaves) {
      const p = view?.file?.path;
      if (p && !docs.has(p)) { const d = rangesMod().documentOf(comments, p); if (d) docs.set(p, d); }
    }
    const shared = this.sharedChanged(api, comments), dirty = new Set(), keys = new Map();
    for (const [p, d] of docs) { keys.set(p, d.documentHash); if (shared || this.pathKeys?.get(p) !== d.documentHash) dirty.add(p); }
    this.pathKeys = keys;
    for (const p of this.sourceSnapshots.keys()) if (!docs.has(p)) this.sourceSnapshots.delete(p);
    void this.updateSnapshots(docs, dirty);
    this.syncReadingRails(new Set(docs.keys()), dirty);
    this.reviveReadingViews(leaves, docs);
    const live = new Set(leaves.map(l => l.view));
    if (this.lastMarkdown && !live.has(this.lastMarkdown)) this.lastMarkdown = null;
    const cur = this.activeView();
    if (cur?.file) this.lastMarkdown = cur;
    const boardReady = this.hasBoard();
    for (const [v, e] of this.bubbles) if (!live.has(v) || !docs.has(v.file?.path) || v.file?.path !== e.path) {
      e.button.remove();
      e.host.classList.remove("orbit-comments-source");
      this.bubbles.delete(v);
    }
    for (const { view } of leaves) {
      if (!docs.has(view.file?.path)) continue;
      let e = this.bubbles.get(view);
      if (!e) {
        const path = view.file.path, host = view.contentEl || view.containerEl;
        host.classList.add("orbit-comments-source");
        const button = panelMod().kitBtn(
          host,
          { label: t("Comments ({count})", { count: 0 }), icon: "message-square", onClick: () => { void this.run(() => this.openBoard(path)); } },
          "orbit-comments-bubble", "open-board-comments",
        );
        this.bubbles.set(view, (e = { path, host, button, counted: false }));
      }
      e.button.hidden = this.adapter?.board === false;
      e.button.disabled = !boardReady;
      e.button.setAttribute("aria-disabled", String(!boardReady));
      e.button.title = boardReady ? "" : t("Enable Orbit Board to see all comments.");
      if (dirty.has(e.path)) e.counted = false;
      this.syncBubble(view, e, api);
    }
  }

  syncBubble(view, entry, api = this.provider()) {
    entry.button.hidden = Boolean(this.railOf(view)?.alive) || this.railShown(view);
    if (entry.button.hidden || entry.counted || !api?.comments) return;
    const count = safe(() => api.comments.query({ path: entry.path }).filter(tp => tp.kind === "document" && !tp.resolved).length, null);
    if (count === null) return;
    entry.counted = true;
    panelMod().setLabel(entry.button, t("Comments ({count})", { count }));
  }

  hasUnsavedWork() {
    if (!this.active) return false;
    const hasText = ed => Boolean(String(ed?.getValue?.() ?? "").trim());
    for (const r of this.rails || []) if (r.draft && (r.draft.busy || hasText(r.draft.editor))) return true;
    const open = this.popoverInstance?.current;
    if (open && (open.sender?.busy || hasText(open.editor))) return true;
    for (const d of this.composeDrafts?.values() || []) if (d.sending) return true;
    return draftsMod().repliesBusy(this.drafts, this.draftKeeper) || require("../ui/floating").hasLastingToast(this);
  }

  onunload() {
    this.api = undefined;
    this.active = false;
    this.structureMode?.exit();
    this.structureMode = null;
    this.popoverInstance?.close();
    for (const f of ["viewsFrame", "placeFrame"]) { const c = this[f]; this[f] = null; if (typeof c === "function") c(); }
    clearTimeout(this.flashTimer);
    this.startupAbort?.abort();
    this.draftKeeper?.dispose();
    this.stopEdition();
    this.app.workspace.trigger("orbit-comments:unload");
    for (const c of [...(this.discussions || [])]) safe(c);
    this.discussions?.clear();
    for (const r of [...(this.rails || [])]) r.destroy();
    for (const secs of this.readingSections?.values() || []) for (const e of secs) e.retire?.();
    this.readingRails?.clear();
    this.readingSections?.clear();
    for (const m of [...(this.readingMarks?.values() || [])]) m.dispose();
    this.sourceSnapshots.clear();
    for (const d of [...this.toolbars.keys()]) this.dropToolbar(d);
    this.drafts.forget?.();
    this.composeDrafts?.forget?.();
    for (const e of this.bubbles.values()) { e.button.remove(); e.host.classList.remove("orbit-comments-source"); }
    this.bubbles.clear();
    this.lastMarkdown = null;
    const off = this.unregister;
    this.unregister = this.registeredWith = this.service = this.announced = this.reattaching = null;
    safe(() => off?.());
    this.railChanged();
    this.stopHistory();
    rangesMod().clearSectionCaches();
    this.releaseEdition?.();
    this.releaseEdition = null;
    try { require("../ui/floating").closeOverlays(this); } finally { require("../ui/kit-styles-runtime").releaseKitStyles(this); }
  }
}

module.exports = {
  CommentsCorePlugin, DEFAULT_SETTINGS, MARGIN_WIDTH, settingsFrom, storedValues, deviceSettings, saveDeviceSettings,
};
