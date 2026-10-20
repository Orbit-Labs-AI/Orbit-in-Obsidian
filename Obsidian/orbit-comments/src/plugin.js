"use strict";

const { Plugin, ItemView, MarkdownView, MarkdownRenderChild, Notice, setIcon } = require("obsidian");
const { digest, archivedPath } = require("../../orbit-collab-core/markdown");
const { normalized } = require("../../orbit-collab-core/comment-anchor");
const { CommentsService } = require("../../orbit-collab-core/comments");
const { renderDiscussion, openDiscussion } = require("../../orbit-collab-core/discussion");
const { createLiveEditor } = require("../../orbit-collab-core/live-editor");
const { SelectionToolbar } = require("../../orbit-collab-core/comment-selection");
const { createCommentsExtension } = require("./editor-extension");
const { trackReadingSelection, sectionTop } = require("./reading-selection");
const { readingRail } = require("./margin");
const { settingsFrom, addSettingsTab } = require("./settings");
const { t, configureI18n } = require("../../orbit-collab-core/i18n");
const VIEW = "orbit-comments";
// Sidebar kind filter over topics(); mention and request threads are task topics.
const KINDS = Object.freeze([["all", "All threads"], ["document", "Document threads"], ["task", "Tasks and mentions"], ["decision", "Decision threads"]]);
const KIND_LABELS = Object.freeze({ task: "Task thread", mention: "Mention thread", request: "Request thread", decision: "Decision thread" });
const CHANGED = "Source or identity changed. Capture the passage again.";
function node(parent, tag, className, text) {
  const el = parent.ownerDocument.createElement(tag); el.className = className;
  if (text !== undefined) el.textContent = t(text); parent.appendChild(el); return el;
}
function button(parent, label, action) {
  const el = node(parent, "button", "", label); el.type = "button"; el.addEventListener("click", action); return el;
}
class CommentsView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf); this.plugin = plugin; this.path = ""; this.topicId = ""; this.kind = "all"; this.drafts = new Map(); this.threads = new Map(); this.alive = false;
  }
  getViewType() { return VIEW; }
  getDisplayText() { return t("Document comments"); }
  getIcon() { return "messages-square"; }
  async onOpen() {
    this.alive = true; this.contentEl.classList.add("orbit-comments-view");
    const header = node(this.contentEl, "header", "orbit-comments-header");
    node(header, "h3", "", "Document comments");
    this.pathEl = node(header, "p", "orbit-comments-path");
    button(header, "All threads", () => { this.path = ""; this.topicId = ""; this.refresh(); });
    button(header, "Comment on active document", () => { void this.plugin.run(() => this.plugin.captureActive(false)); });
    this.kindSelect = node(header, "select", "dropdown orbit-comments-kind");
    for (const [value, label] of KINDS) node(this.kindSelect, "option", "", label).value = value;
    this.kindSelect.value = this.kind; this.kindSelect.setAttribute("aria-label", t("Thread kind"));
    this.kindSelect.addEventListener("change", () => { this.kind = this.kindSelect.value; this.refresh(); });
    this.banner = node(this.contentEl, "p", "orbit-comments-status"); this.banner.setAttribute("role", "status");
    // Inline in the sidebar (normal flow), shown only while a passage is captured.
    this.compose = node(this.contentEl, "section", "orbit-comments-compose"); this.compose.hidden = true;
    this.captureLabel = node(this.compose, "p", "orbit-comments-path");
    this.quote = node(this.compose, "blockquote", "orbit-comments-quote");
    this.editor = createLiveEditor(this.app, this.compose, { owner: this, value: "", placeholder: t("Markdown and LaTeX are supported."),
      sourcePath: () => this.capture?.anchor.path || "", className: "orbit-discussion-live", inputClass: "orbit-discussion-input", previewClass: "orbit-discussion-preview",
      onSubmit: () => { if (!this.post.disabled) void this.submit(); }, onEscape: () => this.cancelCapture() });
    const actions = node(this.compose, "div", "orbit-comments-compose-actions");
    this.post = button(actions, "Post document comment", () => { void this.submit(); }); this.post.classList.add("mod-cta");
    this.reattach = button(actions, "Attach selected thread to this passage", () => { void this.submit(true); });
    button(actions, "Cancel capture (keep text)", () => this.cancelCapture());
    this.list = node(this.contentEl, "div", "orbit-comments-threads");
    for (const event of ["orbit-collab:changed", "orbit-workspace:changed", "orbit-identity:changed", "orbit-comments:changed"]) this.registerEvent(this.app.workspace.on(event, () => this.refresh()));
    this.refresh();
  }
  stage(anchor, api, actor, geometry = null) {
    this.capture = { anchor, api, actor, geometry }; this.failure = "";
    this.captureLabel.textContent = anchor.path; this.quote.textContent = anchor.quote || t("Whole document");
    this.path = anchor.path; this.refresh(); this.editor.refreshPreview(); this.editor.layout();
    try { this.compose.scrollIntoView?.({ block: "nearest" }); } catch { /* Detached view. */ }
    this.editor.focus();
  }
  cancelCapture() { this.capture = null; this.failure = ""; this.refresh(); }
  showFailure(message) { this.failure = message; this.refresh(); }
  async submit(reattach = false) {
    if (this.busy || !this.capture) return;
    const capture = this.capture, text = this.editor.getValue();
    this.busy = true; this.refresh();
    try {
      if (!this.alive) throw new Error("Identity or view changed. Recapture the passage; your text is kept.");
      const result = await this.plugin.postCapture(capture, text, reattach ? this.topicId : "");
      if (this.alive) {
        this.failure = ""; this.topicId = result.id;
        if (this.capture === capture) this.capture = null;
        if (!reattach && this.editor.getValue() === text) this.editor.setValue("");
        // The append already succeeded; navigation failure must not invite a duplicate post.
        void this.plugin.run(() => this.plugin.open({ topicId: result.id, focus: false }));
      }
    } catch {
      if (this.alive) this.failure = t("Not saved. Your draft is kept; review identity, source and thread revisions before retrying.");
    } finally { this.busy = false; if (this.alive) this.refresh(); }
  }
  refresh() {
    if (!this.alive) return;
    const api = this.plugin.provider();
    this.pathEl.textContent = this.path || t("All threads");
    if (this.kindSelect.value !== this.kind) this.kindSelect.value = this.kind;
    this.banner.hidden = Boolean(api) && !this.failure;
    this.banner.textContent = this.failure || t("Enable matching Orbit Identity to read and write comments. Drafts are kept while this view stays open.");
    if (!this.composeStatus) { this.composeStatus = node(this.compose, "p", "orbit-comments-status"); this.composeStatus.setAttribute("role", "status"); }
    this.composeStatus.textContent = this.failure || (!api ? this.banner.textContent : "");
    this.compose.hidden = !this.capture;
    this.post.disabled = this.busy || !api || !this.capture || api !== this.capture.api || api.getActor() !== this.capture.actor;
    const selected = api?.get("comment", this.topicId);
    this.reattach.hidden = !this.capture || !selected || selected.values.owner !== api?.getActor();
    this.reattach.disabled = this.post.disabled || !selected || Object.keys(selected.conflicts || {}).length > 0;
    let topics = [];
    try { topics = api?.comments.query({ path: this.path })?.filter(topic => this.kind === "all" || (topic.topicKind || topic.kind) === this.kind) || []; }
    catch { this.banner.hidden = false; this.banner.textContent = t("Comments need attention. Refresh Identity and review diagnostics."); }
    const active = this.contentEl.ownerDocument.activeElement;
    for (const entry of this.threads.values()) entry.used = false;
    this.empty?.remove();
    for (const topic of topics) {
      const topicKind = topic.topicKind || topic.kind, key = topicKind === "document" ? topic.id : `${topicKind}:${topic.id}`;
      let entry = this.threads.get(key);
      const sourcePath = topic.source?.path || "";
      if (entry && entry.sourcePath !== sourcePath) { entry.cleanup(); entry.card.remove(); this.threads.delete(key); entry = null; }
      if (!entry) { entry = this.thread(topic, topicKind, sourcePath); this.threads.set(key, entry); }
      entry.used = true; entry.card.hidden = false;
      if (topicKind === "document") this.describeDocument(entry, topic);
      else {
        entry.kindLabel.textContent = t(KIND_LABELS[topic.kind] || KIND_LABELS[topicKind] || KIND_LABELS.task);
        // Titles are user content; only the missing-topic placeholder is translated.
        entry.title.textContent = topic.record ? topic.title : t("Unavailable topic");
        entry.state.textContent = sourcePath || topic.path || "";
      }
      entry.cleanup.refresh();
    }
    for (const [key, entry] of this.threads) if (!entry.used) { entry.cleanup(); entry.card.remove(); this.threads.delete(key); }
    if (!topics.length) this.empty = node(this.list, "p", "orbit-comments-status", ["all", "document"].includes(this.kind) ? "No document threads here. Select source text or comment on the whole document." : "No threads of this kind here.");
    if (active && this.contentEl.contains(active)) active.focus();
  }
  // One card per thread: document threads can be selected for reattachment; task, mention and decision
  // threads link to their Board card or decision.
  thread(topic, topicKind, sourcePath) {
    const card = node(this.list, "article", `orbit-comments-sticky${topicKind === "document" ? "" : " is-topic"}`), entry = { card, sourcePath };
    if (topicKind === "document") {
      entry.title = button(card, "Select thread", () => { this.topicId = topic.id; this.refresh(); });
      entry.quote = node(card, "blockquote", "orbit-comments-quote");
      entry.state = node(card, "p", "orbit-comments-status");
      button(card, "Open source", () => { void this.plugin.run(() => this.plugin.provider().comments.open(topic.id, { source: true })); });
    } else {
      entry.kindLabel = node(card, "p", "orbit-comments-kind-label");
      entry.title = node(card, "p", "orbit-comments-topic-title");
      entry.state = node(card, "p", "orbit-comments-path");
      button(card, topicKind === "decision" ? "Open decision" : "Open in Board", () => { void this.plugin.run(() => this.plugin.openTopic(topicKind, topic.id)); });
    }
    const key = `${topicKind}:${topic.id}`;
    if (!this.drafts.has(key)) this.drafts.set(key, { text: "", open: false, parentId: "" });
    entry.cleanup = renderDiscussion(card, { app: this.app, owner: this, topicKind, topicId: topic.id, sourcePath, drafts: this.drafts });
    return entry;
  }
  describeDocument(entry, topic) {
    entry.card.classList.toggle("is-selected", this.topicId === topic.id);
    entry.title.textContent = topic.source.path || topic.originalPath || t("Unavailable topic");
    entry.title.setAttribute("aria-pressed", String(this.topicId === topic.id));
    entry.quote.textContent = topic.record?.values.anchor?.quote || t("Whole document");
    const states = { attached: "Attached passage", detached: "Detached — source or context changed", ambiguous: "Ambiguous — duplicate source or passage", pending: "Rechecking source…" };
    entry.state.textContent = `${t(states[topic.source.status] || states.detached)}${topic.resolved ? ` · ${t("Resolved thread")}` : ""}`;
  }
  async onClose() {
    this.alive = false; this.editor?.destroy();
    for (const entry of this.threads.values()) entry.cleanup();
    this.threads.clear(); this.drafts.clear(); this.capture = null; this.contentEl.replaceChildren();
  }
}
class PassageBubble extends MarkdownRenderChild {
  constructor(container, plugin, path, info) { super(container); this.plugin = plugin; this.path = path; this.info = info; this.file = plugin.app.vault.getAbstractFileByPath?.(path); }
  onload() {
    // CSS reveals the action only while its section is hovered or focused.
    this.containerEl.classList.add("orbit-comments-section");
    this.control = button(this.containerEl, "Comment on this passage", () => { void this.plugin.run(() => this.plugin.capturePassage(this.path, this.info, this.containerEl, this.file)); });
    this.control.className = "orbit-comments-passage clickable-icon"; this.control.title = t("Comment on this passage"); this.control.setAttribute("aria-label", this.control.title); setIcon(this.control, "message-square-plus");
    this.entry = { el: this.containerEl, info: this.info, path: this.path };
    this.plugin.addSection?.(this.entry);
    if (this.containerEl.ownerDocument.defaultView) trackReadingSelection(this.containerEl, this.plugin, this.path, this.info, this, this.file);
  }
  onunload() { this.control?.remove(); this.containerEl.classList.remove("orbit-comments-section"); this.plugin.removeSection?.(this.entry); }
}
class OrbitCommentsPlugin extends Plugin {
  async onload() {
    this.active = true; this.bubbles = new Map(); this.sourceSnapshots = new Map(); this.toolbars = new Map(); this.drafts = new Map(); this.composeDrafts = new Map();
    this.discussions = new Set(); this.rails = new Set(); this.readingRails = new Map(); this.readingSections = new Map(); this.sectionMemo = new WeakMap();
    this.settings = settingsFrom(null);
    configureI18n(() => this.app.plugins?.plugins?.["orbit-identity"]?.settings?.language || "zh-CN");
    try { if (typeof this.loadData === "function") this.settings = settingsFrom(await this.loadData()); } catch { /* Unreadable local data keeps the defaults. */ }
    if (!this.active) return;
    this.registerEditorExtension(createCommentsExtension(this));
    this.registerView(VIEW, leaf => new CommentsView(leaf, this));
    addSettingsTab(this);
    this.addRibbonIcon("messages-square", t("Document comments"), () => { void this.run(() => this.open({ path: this.activeMarkdown()?.file?.path || "" })); });
    this.addCommand({ id: "open-comments", name: t("Open document comments"), callback: () => { void this.run(() => this.open({ path: this.activeMarkdown()?.file?.path || "" })); } });
    this.addCommand({ id: "comment-document", name: t("Comment on active document"), callback: () => { void this.run(() => this.captureActive(false)); } });
    this.addCommand({ id: "comment-selection", name: t("Comment on selected source text"), hotkeys: [{ modifiers: ["Mod", "Shift"], key: "m" }], callback: () => {
      const doc = this.activeMarkdown()?.contentEl?.ownerDocument, toolbar = this.toolbars.get(doc);
      if (toolbar?.snapshot) toolbar.activate(); else void this.run(() => this.captureActive(true));
    } });
    this.registerEvent(this.app.workspace.on("editor-menu", (menu, editor, view) => {
      if (archivedPath(view?.file?.path, this.app)) return; // Archived notes take no new comments.
      menu.addItem(item => item.setTitle(t("Comment on selected source text")).setIcon("message-square-plus").onClick(() => { void this.run(() => this.captureEditor(editor, view)); }));
    }));
    // Identity (re)loads announce themselves; register the provider before the views refresh.
    for (const event of ["orbit-identity:loaded", "orbit-identity:changed"]) this.registerEvent(this.app.workspace.on(event, () => this.ensureProvider()));
    for (const event of ["layout-change", "active-leaf-change", "orbit-comments:changed", "orbit-collab:changed", "orbit-identity:changed", "orbit-workspace:changed"]) this.registerEvent(this.app.workspace.on(event, () => this.updateBubbles()));
    this.registerEvent(this.app.workspace.on("file-open", file => {
      this.updateBubbles();
      if (file?.extension === "md") for (const leaf of this.app.workspace.getLeavesOfType(VIEW)) {
        // Restored workspaces may still contain Obsidian DeferredView instances.
        if (typeof leaf.view?.refresh !== "function") continue;
        leaf.view.path = file.path; leaf.view.topicId = ""; leaf.view.refresh();
      }
    }));
    this.registerMarkdownPostProcessor((el, context) => {
      if (el.closest?.(".orbit-discussion, .orbit-live-editor, .orbit-comment-render, .orbit-comment-panel, .orbit-comments-view, .orbit-comments-margin, .orbit-board-rich")) return;
      const info = context.getSectionInfo(el);
      if (!info || !this.provider()?.comments.documents().some(doc => doc.path === context.sourcePath)) return;
      context.addChild(new PassageBubble(el, this, context.sourcePath, { text: info.text, lineStart: info.lineStart, lineEnd: info.lineEnd }));
    });
    const comments = () => this.requireProvider().comments;
    this.api = Object.freeze({ version: 1, open: options => { this.ensureProvider(); return this.open(options); },
      query: filters => comments().query(filters), topics: filters => comments().query(filters),
      renderDiscussion: (parent, options) => this.renderDiscussion(parent, options), openDiscussion: options => this.openDiscussion(options),
      capture: request => comments().capture(request), add: request => comments().add(request),
      edit: (id, patch, options) => comments().edit(id, patch, options),
      resolve: (id, resolved, options) => comments().resolve(id, resolved, options),
      reattach: (id, anchor, options) => comments().reattach(id, anchor, options),
      react: (id, value, options) => comments().react(id, value, options),
      reactions: id => comments().reactions(id) });
    this.ensureProvider();
    this.app.workspace.onLayoutReady(() => { if (!this.active) return; this.layoutReady = true; this.ensureProvider(); this.announce(); this.updateBubbles(); });
  }
  provider() { const api = this.app.plugins?.plugins?.["orbit-identity"]?.api; return this.active && api?.version === 1 && api.comments?.version === 1 ? api : null; }
  requireProvider() { this.ensureProvider?.(); const api = this.provider(); if (!api) throw new Error("Enable matching Orbit Identity before using document comments."); return api; }
  // Comments owns the CommentsService; Identity hosts it in its replaceable provider slot (contract K2).
  // Register whenever the live Identity API is another object or no longer returns this plugin's service.
  ensureProvider() {
    const identity = this.app.plugins?.plugins?.["orbit-identity"]?.api;
    if (!this.active || this.registering || identity?.version !== 1 || typeof identity.registerCommentsProvider !== "function") return;
    if (identity === this.registeredWith && this.service && identity.comments === this.service) return;
    // Registration triggers comment events synchronously; handlers must not re-enter it.
    this.registering = true;
    try {
      const previous = this.unregister; this.unregister = null; this.registeredWith = null; this.service = null;
      try { previous?.(); } catch { /* A replaced Identity already disposed that service. */ }
      if (!this.active) return;
      let created = null;
      const unregister = identity.registerCommentsProvider(host => (created = new CommentsService(host)));
      if (typeof unregister === "function") { this.unregister = unregister; this.registeredWith = identity; this.service = created; }
    } catch { this.service = null; /* Identity keeps its slot empty and asks to enable Orbit Comments. */ }
    finally { this.registering = false; }
    this.announce();
  }
  announce() {
    if (!this.active || !this.layoutReady || !this.service || this.announced === this.service || this.provider()?.comments !== this.service) return;
    this.announced = this.service; this.app.workspace.trigger("orbit-comments:ready");
  }
  // Board and Decisions render threads through these; every result is disposed on unload.
  renderDiscussion(parent, options = {}) {
    if (!this.active) throw new Error("Orbit Comments is disabled.");
    this.ensureProvider();
    return this.track(renderDiscussion(parent, { ...options, app: options.app || this.app }));
  }
  openDiscussion(options = {}) {
    if (!this.active) throw new Error("Orbit Comments is disabled.");
    this.ensureProvider();
    return this.track(openDiscussion({ ...options, app: options.app || this.app }));
  }
  // A tracked cleanup leaves the set once it runs. Owners may also remove a section without calling it
  // (Component unload); such entries are dropped whenever the set has doubled, so it stays bounded.
  track(cleanup) {
    if (typeof cleanup !== "function") return cleanup;
    if (this.discussions.size >= (this.pruneAt || 64)) {
      for (const item of this.discussions) if (item.root && !item.root.orbitDiscussion) this.discussions.delete(item);
      this.pruneAt = Math.max(64, this.discussions.size * 2);
    }
    const tracked = () => { this.discussions.delete(tracked); return cleanup(); };
    const { length, name, ...properties } = Object.getOwnPropertyDescriptors(cleanup);
    Object.defineProperties(tracked, properties); this.discussions.add(tracked);
    return tracked;
  }
  activeMarkdown() { return this.app.workspace.getActiveViewOfType(MarkdownView) || this.lastMarkdown; }
  // Errors of explicit actions show inline in an open Comments view; a toast only when none is open.
  async run(action) {
    try { await action(); return true; }
    catch (error) {
      if (!this.active) return false;
      const message = t(error?.message || "Comments need attention. Refresh Identity and review diagnostics.");
      const view = this.app.workspace.getLeavesOfType?.(VIEW)?.map(leaf => leaf.view).find(view => view?.alive && typeof view.showFailure === "function");
      if (view) view.showFailure(message); else new Notice(`${t("Document comments")}: ${message}`);
      return false;
    }
  }
  toolbar(doc) {
    if (!this.toolbars.has(doc)) this.toolbars.set(doc, new SelectionToolbar(doc, this));
    return this.toolbars.get(doc);
  }
  // Path opening returns the sidebar view. Topic opening selects that thread in the sidebar and
  // expands its inline discussion (never a floating panel); it returns a function that collapses it.
  // `anchor` is accepted for API compatibility only: runtime geometry never positions anything.
  // Explicit capture actions keep the default reveal, so a collapsed right sidebar opens on its composer.
  async open({ path = "", topicId = "", reveal = true, focus = true } = {}) {
    if (!this.active) throw new Error("Orbit Comments is disabled.");
    const api = this.provider();
    if (topicId) {
      const root = api?.get("comment", topicId);
      if (!root || root.values.documentId !== topicId) throw new Error("Document thread is unavailable.");
      path = api.comments.location(topicId).path || root.values.anchor.path;
    }
    let leaf = this.app.workspace.getLeavesOfType(VIEW)[0];
    if (!leaf) { leaf = this.app.workspace.getRightLeaf(false); if (!leaf) throw new Error("Right sidebar is unavailable."); await leaf.setViewState({ type: VIEW, active: reveal }); }
    await leaf.loadIfDeferred?.();
    if (!this.active || typeof leaf.view?.refresh !== "function") throw new Error("Right sidebar is unavailable.");
    // A kind filter must not hide the thread being opened.
    if (topicId && leaf.view.kind && leaf.view.kind !== "document") leaf.view.kind = "all";
    leaf.view.path = path; leaf.view.topicId = topicId; leaf.view.refresh(); if (reveal) await this.app.workspace.revealLeaf(leaf);
    if (!topicId) return leaf.view;
    const thread = leaf.view.threads?.get(topicId)?.cleanup;
    if (!thread) throw new Error("Document thread is unavailable.");
    thread.open({ focus, scroll: true });
    return () => thread.close();
  }
  async openTopic(kind, id) {
    const decision = kind === "decision", api = this.app.plugins?.plugins?.[decision ? "orbit-decisions" : "orbit-board"]?.api;
    if (api?.version !== 1 || typeof (decision ? api.openDecision : api.openTask) !== "function") throw new Error(decision ? "Enable Orbit Decisions to open this decision." : "Enable Orbit Board to open this task.");
    return decision ? api.openDecision(id) : api.openTask(id);
  }
  // The one guarded append for a captured anchor, shared by the sidebar composer and margin draft notes.
  async postCapture(capture, text, reattachId = "") {
    const api = this.provider();
    if (!this.active || !capture || api !== capture.api || api?.getActor() !== capture.actor) throw new Error("Identity or view changed. Recapture the passage; your text is kept.");
    if (!reattachId && !String(text || "").trim()) throw new Error("Enter a comment first.");
    if (reattachId) return api.comments.reattach(reattachId, capture.anchor, { expectedSourceHash: capture.anchor.documentHash, expectedHeads: api.get("comment", reattachId)?.heads });
    return api.comments.add({ topicKind: "document", anchor: capture.anchor, text, expectedSourceHash: capture.anchor.documentHash, expectedTopicHeads: [] });
  }
  // A visible margin takes the new comment as a draft note; otherwise the sidebar composer does.
  async stageCapture(anchor, api, actor, { view = null, kind = "editor", element = null, ref = null, geometry = null } = {}) {
    for (const rail of this.rails || []) {
      if (!rail.shown || rail.adapter.kind !== kind || !(element ? rail.contains(element) : rail.adapter.source() === view)) continue;
      if (rail.compose({ anchor, api, actor }, ref)) return rail;
    }
    const sidebar = await this.open({ path: anchor.path });
    sidebar.stage(anchor, api, actor, geometry);
    return sidebar;
  }
  async captureEditor(editor, view, selection = true) {
    const file = view?.file, raw = editor?.getValue();
    if (!file || typeof raw !== "string") throw new Error("Open a Markdown source editor first.");
    const from = selection ? editor.posToOffset(editor.getCursor("from")) : 0, to = selection ? editor.posToOffset(editor.getCursor("to")) : 0;
    const range = view.contentEl?.ownerDocument.getSelection?.();
    const selected = range?.rangeCount ? range.getRangeAt(0).cloneRange() : null;
    const rect = selected ? () => selected.getBoundingClientRect() : null;
    if (rect) rect.ownerDocument = view.contentEl.ownerDocument;
    const normalizedOffset = offset => normalized(raw.slice(0, offset)).length;
    return this.captureOffsets(view, raw, normalizedOffset(from), normalizedOffset(to), rect);
  }
  async captureOffsets(view, raw, from, to, geometry, expected = { file: view.file, path: view.file?.path }) {
    const editor = view.editor, { file, path } = expected, api = this.requireProvider(), actor = api.getActor();
    const same = () => Boolean(file) && view.file === file && file.path === path && this.app.vault.getAbstractFileByPath(path) === file;
    const current = () => same() && editor?.getValue?.() === raw && this.provider() === api && api.getActor() === actor && this.active;
    if (!same()) throw new Error(CHANGED);
    let saved = await this.app.vault.read(file);
    if (normalized(saved) !== normalized(raw)) {
      // Unsaved editor text: save it and rescan first, then prove the capture against the saved file.
      if (editor?.getValue?.() !== raw || typeof view.save !== "function") throw new Error(CHANGED);
      await view.save();
      if (!current()) throw new Error(CHANGED);
      await api.comments.refresh({ scan: true });
      if (!current()) throw new Error(CHANGED);
      saved = await this.app.vault.read(file);
      if (!current()) throw new Error(CHANGED);
      if (normalized(saved) !== normalized(raw)) throw new Error("Save the source before capturing a comment.");
    }
    const doc = api.comments.documents().find(doc => doc.path === path);
    if (!doc) throw new Error("Save and reindex the document before capturing a comment.");
    const anchor = await api.comments.capture({ path, expectedHash: digest(saved), from, to });
    if (!current()) throw new Error(CHANGED);
    await this.stageCapture(anchor, api, actor, { view, kind: "editor", ref: from + (raw.startsWith("\uFEFF") ? 1 : 0), geometry });
  }
  async captureActive(selection = true) {
    const view = this.activeMarkdown();
    if (view?.editor && view.getMode?.() !== "preview") return this.captureEditor(view.editor, view, selection);
    return this.captureDocument(view);
  }
  // Whole-document capture without a source editor: Reading view and its margin header.
  async captureDocument(view) {
    if (!view?.file) throw new Error("Open a Markdown document first.");
    const api = this.requireProvider(), file = view.file, path = file.path, actor = api.getActor();
    const doc = api.comments.documents().find(doc => doc.path === path);
    const anchor = await api.comments.capture({ path, expectedHash: doc?.documentHash });
    if (this.provider() !== api || api.getActor() !== actor || view.file !== file || file.path !== path || this.app.vault.getAbstractFileByPath(path) !== file) throw new Error(CHANGED);
    await this.stageCapture(anchor, api, actor, { view, kind: "reading", geometry: view.contentEl });
  }
  async captureReading(path, snapshot, from, to, geometry, container = null) {
    const api = this.requireProvider(), actor = api.getActor();
    const anchor = await api.comments.capture({ path, expectedHash: snapshot.hash, from, to });
    if (this.provider() !== api || api.getActor() !== actor || this.app.vault.getAbstractFileByPath(path) !== snapshot.file) throw new Error(CHANGED);
    await this.stageCapture(anchor, api, actor, { kind: "reading", element: container, ref: container ? { element: container } : null, geometry });
  }
  async capturePassage(path, info, geometry = null, expectedFile = null) {
    const api = this.requireProvider(), actor = api.getActor();
    const doc = api.comments.documents().find(doc => doc.path === path), file = this.app.vault.getAbstractFileByPath(path);
    if (!doc || !file || (expectedFile && expectedFile !== file)) throw new Error("Source is unavailable or excluded.");
    const raw = await this.app.vault.read(file), text = normalized(raw), lines = text.split("\n");
    if (text !== normalized(info.text) || !Number.isInteger(info.lineStart) || !Number.isInteger(info.lineEnd) || info.lineStart < 0 || info.lineEnd < info.lineStart || info.lineEnd >= lines.length) throw new Error("Rendered passage is stale. Reopen the source before commenting.");
    const from = lines.slice(0, info.lineStart).reduce((sum, line) => sum + line.length + 1, 0);
    const to = from + lines.slice(info.lineStart, info.lineEnd + 1).join("\n").length;
    const anchor = await api.comments.capture({ path, expectedHash: doc.documentHash, from, to });
    if (this.provider() !== api || api.getActor() !== actor || file.path !== path || this.app.vault.getAbstractFileByPath(path) !== file) throw new Error(CHANGED);
    const element = typeof geometry?.getBoundingClientRect === "function" && geometry.ownerDocument ? geometry : null;
    await this.stageCapture(anchor, api, actor, { kind: "reading", element, ref: element ? { element } : null, geometry });
  }
  // Rendered Reading sections per path (registered by the post-processor) align margin notes.
  addSection(entry) {
    if (!this.readingSections.has(entry.path)) this.readingSections.set(entry.path, new Set());
    this.readingSections.get(entry.path).add(entry); this.placeReading(entry.path);
  }
  removeSection(entry) {
    const sections = this.readingSections?.get(entry?.path);
    if (!sections?.delete(entry)) return;
    if (!sections.size) this.readingSections.delete(entry.path);
    this.placeReading(entry.path);
  }
  placeReading(path) { for (const rail of this.rails || []) if (rail.adapter.kind === "reading" && rail.path === path) rail.place(); }
  // Only sections rendered from the saved snapshot align notes; each source text is compared once per snapshot.
  renderedSections(path, scroller, snapshot) {
    let memo = this.sectionMemo.get(snapshot);
    if (!memo) { memo = new Map(); this.sectionMemo.set(snapshot, memo); }
    const same = text => { if (!memo.has(text)) memo.set(text, typeof text === "string" && normalized(text) === snapshot.text); return memo.get(text); };
    return [...(this.readingSections.get(path) || [])].filter(entry => entry.el.isConnected && scroller.contains(entry.el) && same(entry.info.text));
  }
  sectionTop(entry, snapshot, from) { return sectionTop(entry.el, entry.info, snapshot, from); }
  syncReadingRails(allowed) {
    const wanted = new Set();
    if (this.active && this.settings.margin) for (const { view } of this.app.workspace.getLeavesOfType("markdown")) {
      if (view?.getMode?.() !== "preview" || !allowed.has(view.file?.path)) continue;
      const scroller = view.contentEl?.querySelector?.(".markdown-reading-view .markdown-preview-view, .markdown-preview-view");
      if (!scroller) continue;
      wanted.add(view);
      let rail = this.readingRails.get(view);
      if (rail && (!rail.alive || rail.adapter.scroller !== scroller)) { rail.destroy(); rail = null; }
      if (!rail) { rail = readingRail(this, view, scroller); this.readingRails.set(view, rail); }
      rail.requestSync();
    }
    for (const [view, rail] of this.readingRails) if (!wanted.has(view)) { rail.destroy(); this.readingRails.delete(view); }
  }
  // With a visible margin its header replaces the floating bubble; compact or no margin keeps the bubble.
  railShown(view) {
    const kind = view.getMode?.() === "preview" ? "reading" : "editor";
    for (const rail of this.rails || []) if (rail.shown && rail.adapter.kind === kind && rail.adapter.source() === view) return true;
    return false;
  }
  syncBubbles() { if (this.active) for (const [view, entry] of this.bubbles) entry.button.hidden = this.railShown(view); }
  async updateSettings(patch) {
    this.settings = settingsFrom({ ...this.settings, ...patch });
    this.applySettings();
    // Saves run in order and always write the newest values.
    this.saving = (this.saving || Promise.resolve()).then(() => this.active && typeof this.saveData === "function" ? this.saveData(this.settings) : undefined)
      .catch(() => { if (this.active) new Notice(`${t("Document comments")}: ${t("Comments settings were not saved.")}`); });
    return this.saving;
  }
  applySettings() {
    if (!this.active) return;
    for (const rail of this.rails) { rail.requestSync(); rail.schedule(); }
    this.refreshCommentEditors?.(); this.updateBubbles();
  }
  async updateSnapshots() {
    const token = this.snapshotToken = {}, api = this.provider();
    const allowed = new Map((api?.comments.documents() || []).map(doc => [doc.path, doc]));
    const next = new Map();
    for (const { view } of this.app.workspace.getLeavesOfType("markdown")) {
      const file = view.file, path = file?.path, doc = allowed.get(path); if (!doc) continue;
      try {
        const raw = await this.app.vault.read(file);
        if (this.active && this.provider() === api && view.file === file && file.path === path && this.app.vault.getAbstractFileByPath(path) === file && digest(raw) === doc.documentHash) {
          const old = this.sourceSnapshots.get(path);
          next.set(path, old?.file === file && old.hash === doc.documentHash ? old : { file, hash: doc.documentHash, text: normalized(raw) });
        }
      } catch { /* Unavailable source has no selection marks. */ }
    }
    if (this.active && this.snapshotToken === token && this.provider() === api) {
      this.sourceSnapshots = next; this.refreshCommentEditors?.();
      for (const refresh of this.readingRefresh || []) refresh();
      for (const rail of this.rails) if (rail.adapter.kind === "reading") rail.place();
    }
  }
  updateBubbles() {
    if (!this.active) return;
    const api = this.provider(), allowed = new Set(api?.comments.documents().map(doc => doc.path) || []);
    for (const path of this.sourceSnapshots.keys()) if (!allowed.has(path)) this.sourceSnapshots.delete(path);
    for (const toolbar of this.toolbars.values()) toolbar.hide();
    this.refreshCommentEditors?.(); void this.updateSnapshots();
    this.syncReadingRails(allowed);
    const leaves = this.app.workspace.getLeavesOfType("markdown"), live = new Set(leaves.map(leaf => leaf.view));
    const current = this.app.workspace.getActiveViewOfType(MarkdownView); if (current?.file) this.lastMarkdown = current;
    for (const [view, entry] of this.bubbles) if (!live.has(view) || !allowed.has(view.file?.path) || view.file?.path !== entry.path) { entry.button.remove(); entry.host.classList.remove("orbit-comments-source"); this.bubbles.delete(view); }
    for (const { view } of leaves) {
      if (!allowed.has(view.file?.path)) continue;
      let entry = this.bubbles.get(view);
      if (!entry) {
        const path = view.file.path, host = view.contentEl || view.containerEl;
        host.classList.add("orbit-comments-source");
        const control = button(host, "Document comments", () => { void this.run(() => this.open({ path })); });
        control.className = "orbit-comments-bubble"; entry = { path, host, button: control }; this.bubbles.set(view, entry);
      }
      const count = api.comments.query({ path: entry.path }).filter(topic => topic.kind === "document" && !topic.resolved).length;
      entry.button.textContent = t("Comments ({count})", { count }); entry.button.setAttribute("aria-label", entry.button.textContent);
      entry.button.hidden = this.railShown(view);
    }
  }
  onunload() {
    // Consumers lose the API first and re-render without comment controls; then every tracked thread,
    // margin and bubble is removed, and only then the provider leaves Identity's slot.
    this.api = undefined; this.active = false;
    this.app.workspace.trigger("orbit-comments:unload");
    for (const cleanup of [...(this.discussions || [])]) { try { cleanup(); } catch { /* Its owner already removed it. */ } }
    this.discussions?.clear();
    for (const rail of [...(this.rails || [])]) rail.destroy();
    this.readingRails?.clear(); this.readingSections?.clear(); this.orbitDiscussion?.();
    this.sourceSnapshots.clear(); for (const toolbar of this.toolbars.values()) toolbar.hide(); this.toolbars.clear(); this.drafts.clear(); this.composeDrafts?.clear();
    for (const entry of this.bubbles.values()) { entry.button.remove(); entry.host.classList.remove("orbit-comments-source"); } this.bubbles.clear(); this.lastMarkdown = null;
    const unregister = this.unregister; this.unregister = null; this.registeredWith = null; this.service = null; this.announced = null;
    try { unregister?.(); } catch { /* Identity unloaded first and disposed the service. */ }
    this.app.workspace.detachLeavesOfType(VIEW);
  }
}
module.exports = OrbitCommentsPlugin;
