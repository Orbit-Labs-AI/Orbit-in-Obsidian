"use strict";

const { Plugin, MarkdownView, MarkdownRenderChild, Notice, Component } = require("obsidian");
const { digest, archivedPath, hiddenPath } = require("../../orbit-collab-core/markdown");
const { normalized } = require("../../orbit-collab-core/comment-anchor");
const { documentOf } = require("../../orbit-core/comments/comment-ranges");
const { CommentsService } = require("../../orbit-collab-core/comments");
const { createCommentsExtension } = require("../../orbit-core/comments/editor-extension");
const { readingRail } = require("../../orbit-core/comments/margin");
const { createLogger } = require("../../orbit-collab-core/diagnostics");
const { settingsFrom, addSettingsTab, deviceSettings, saveDeviceSettings, teamValues } = require("./settings");
const { KeptDrafts, draftKeeper } = require("../../orbit-core/comments/drafts");
const { t, language, configureI18n, registerCatalogs, languageResolver } = require("../../orbit-core/runtime/i18n");
const { releaseKitStyles } = require("../../orbit-core/ui/kit-styles");
const { changeBus } = require("../../orbit-core/runtime/change-bus");
const { startupScheduler } = require("../../orbit-core/runtime/startup");
const { nextFrame } = require("../../orbit-core/runtime/frame");
const { leafVisible } = require("../../orbit-core/runtime/visibility");
const { followLayout } = require("../../orbit-collab-core/store-layout");
const kit = require("../../orbit-collab-core/ui-kit");
const permissions = require("../../orbit-collab-core/permissions");

const changes = () => require("../../orbit-collab-core/changes");
const gitHistory = () => require("../../orbit-collab-core/git-history");
const discussion = () => require("../../orbit-core/comments/discussion");
const readingSelection = () => require("../../orbit-core/comments/reading-selection");

const COMMENT_LOCAL_CATALOG = Object.freeze({
  "{field}: {value}": "{field}：{value}",
  "A new document thread cannot have a parent.": "新的文档讨论不能有上级评论。",
  "Cancel reply": "取消回复",
  "Comment changed. Keep your draft and reopen editing to review the latest version.": "评论已有新版本。草稿已保留，请重新打开编辑查看最新版本。",
  "Comment changed. Refresh and review before saving.": "评论已改变。请刷新并查看后再保存。",
  "Comment edits support text and deleted only.": "编辑评论只能修改正文或删除状态。",
  "Comment has conflicting versions.": "评论存在冲突版本。",
  "Comment is unavailable.": "评论不可用。",
  "Confirm every comment conflict before saving.": "保存前请确认所有评论冲突。",
  "Could not save the comment. Your draft is kept. Review the topic and diagnostics before retrying.": "无法保存评论；草稿已保留。请检查主题和诊断后重试。",
  "Discussion ({count})": "讨论（{count}）",
  "Document identity changed before commenting.": "评论前文档标识已改变。",
  "Document identity is detached or ambiguous. Explicitly reattach it before writing.": "文档标识已失效或不明确。请先重新关联，再写入。",
  "Document thread changed. Review it before replying.": "文档讨论已改变。请查看后再回复。",
  "Enable the topic plugin before opening this discussion.": "请先启用该主题所属的插件，再打开此讨论。",
  "Enter a comment first.": "请先输入评论。",
  "Enter comment text.": "请输入评论内容。",
  "Identity or view changed. Your draft is kept; retry after review.": "身份或视图已变化。草稿已保留；请检查后重试。",
  "Invalid discussion context.": "讨论上下文无效。",
  "Members": "成员",
  "More": "更多",
  "More actions": "更多操作",
  "New document threads cannot reuse a topic ID.": "新的文档讨论不能复用已有主题的 ID。",
  "Only the comment owner can edit it.": "只有评论作者可以编辑这条评论。",
  "Only the member who deleted these items can restore them.": "只有删除这些内容的成员可以恢复它们。",
  "Provide expectedHeads for a comment write.": "写入评论需要提供 expectedHeads。",
  "Query the comment and provide expectedHeads.": "请先查询该评论并提供 expectedHeads。",
  "Remove {name}": "移除 {name}",
  "Reopen the resolved thread before replying.": "请先重新打开已解决的讨论，再回复。",
  "Reply target changed. Review before replying.": "回复目标已改变，请查看后再回复。",
  "Reply target changed. Review it before replying.": "回复目标已改变。请查看后再回复。",
  "Replying to {member}": "正在回复 {member}",
  "Resolve a root comment with explicit expectedHeads.": "解决讨论时请为首条评论提供明确的 expectedHeads。",
  "Review every version, then explicitly resolve with your text. History is retained.": "请查看每个版本，再用你的文字解决冲突。历史记录会保留。",
  "Review latest topic (keep draft)": "查看最新内容（保留草稿）",
  "Save comment": "保存评论",
  "Select a document thread root.": "请选择文档讨论的首条评论。",
  "Source changed before capturing the comment.": "添加评论前原文已改变。",
  "Source changed. Refresh before opening.": "原文已改变，请刷新后再打开。",
  "Source identity is unavailable. No other file was opened.": "原文的文档标识不可用，未打开其他文件。",
  "Source revision changed. Refresh and review before commenting.": "原文版本已改变。请刷新并查看后再评论。",
  "Source revision changed. Refresh before commenting.": "原文版本已改变，请刷新后再评论。",
  "Team settings · managed by {maintainers}": "团队设置 · 由 {maintainers} 统一管理",
  "The captured document anchor changed. Capture it again.": "已选取的文档位置已改变。请重新选取。",
  "The comment topic is unavailable or conflicted.": "评论主题不可用或存在冲突。",
  "The reply target is unavailable or conflicted. Your draft is kept.": "要回复的评论不可用或有冲突；草稿已保留。",
  "This deletion no longer exists. Refresh to see the current list.": "这条删除记录已不存在。请刷新查看最新列表。",
  "This item no longer exists. Refresh to see the current list.": "该内容已不存在。请刷新查看最新列表。",
  "This topic is unavailable, conflicted or read-only. Your draft is kept.": "此主题不可用、有冲突或为只读。草稿已保留。",
  "Topic changed. Review before commenting.": "主题已改变，请查看后再评论。",
  "Unavailable comment": "不可用的评论",
  "Undo": "撤销",
  "Unknown comment topic.": "未知的评论主题。",
  "Unresolved": "未解决",
  "Where Orbit Sync shares the team settings, the maintainers' values apply to every member and arrive here on their own; otherwise these settings stay on this device.": "由 Orbit Sync 共享团队设置时，维护者的设置适用于每位成员，并会自动同步到这里；否则这些设置只保存在本机。",
  "Yesterday": "昨天",
  "Someone": "有人",
  "{name} (Agent)": "{name}（Agent）",
  "“{title}”": "「{title}」",
  "Decision {item}: {reason}": "决策{item}：{reason}",
  "{count} new updates · {text}": "{count} 条新动态 · {text}",
});

const COMMENT_CATALOGS = Object.freeze([
  () => require("../../orbit-core/locales/shared/common"),
  () => require("../../orbit-core/locales/shared/board"),
  () => require("../../orbit-core/locales/shared/notify"),
  () => require("../../orbit-core/locales/shared/ui-dialogs"),
  () => require("../../orbit-core/locales/shared/ui-widgets"),
  () => require("../../orbit-core/locales/collab/common"),
  () => require("../../orbit-core/locales/collab/ui-dialogs"),
  () => require("../../orbit-core/locales/collab/ui-widgets"),
  () => require("../../orbit-core/locales/collab/comments"),
  () => require("../../orbit-core/locales/collab/discussion"),
  () => require("../../orbit-core/locales/collab/changes"),
  () => require("../../orbit-core/locales/collab/board-links"),
  () => require("../../orbit-core/locales/collab/board-panels"),
  () => require("../../orbit-core/locales/collab/board-posts"),
  () => require("../../orbit-core/locales/shared/loading"),
  () => require("../../orbit-core/locales/shared/overlay"),
  () => require("../../orbit-core/locales/shared/controls"),
  COMMENT_LOCAL_CATALOG,
]);
registerCatalogs(COMMENT_CATALOGS);
const RETIRED_VIEW = "orbit-comments";
const SIDEBAR_VIEW = "orbit-comments-sidebar";
const sidebar = () => require("../../orbit-core/comments/sidebar");
const CHANGED = "Source or identity changed. Capture the passage again.";
const FLASH_MS = 1700, SETTLE_MS = 1500, FLASH_SETTLE_MS = 16;
const CHANGES_DELAY = 3000;
const CHANGES_CONCURRENCY = 2;
const CHANGE_CACHE_MAX_NOTES = 128;
const VIEWS_START_WAIT_MS = 10000;
const COMMENT_RECORD_KEY = /^(?:comments?|reactions?|members?)[/:]/;
const KIND_SEPARATOR = /[/:]/;
const COMMENT_STORE_PLACES = Object.freeze(["admin", "purged", "flags"]);
const LEGACY_PAYLOAD_FIELDS = Object.freeze({
  "orbit-workspace:changed": Object.freeze(["recordsRevision", "documentsRevision", "records", "documents"]),
  "orbit-collab:changed": Object.freeze(["keys", "kinds", "places"]),
});
const BUS_KINDS = Object.freeze(["store.records", "vault.content", "vault.metadata", "identity.actor", "settings", "git.head"]);
const LEAVES = Object.freeze(["tab", "split", "window", "current"]);
function touchesComments(detail) {
  const keys = detail?.keys, places = detail?.places;
  if (!Array.isArray(keys)) return true;
  if (keys.some(key => COMMENT_RECORD_KEY.test(String(key)) || !KIND_SEPARATOR.test(String(key)))) return true;
  return Array.isArray(places) && places.some(place => COMMENT_STORE_PLACES.includes(place));
}
function signalsStartup(app) {
  return typeof app.plugins?.plugins?.["orbit-identity"]?.api?.warming === "function";
}
function carriesPayload(event, detail) {
  const fields = LEGACY_PAYLOAD_FIELDS[event];
  return Boolean(fields && detail && typeof detail === "object" && fields.some(field => Object.hasOwn(detail, field)));
}
function onScreen(view) {
  const element = view?.containerEl ?? view?.contentEl;
  return !element || element.nodeType !== 1 || leafVisible(view);
}
function readingScroller(view) {
  const own = view?.previewMode?.containerEl;
  if (own?.classList?.contains("markdown-preview-view") && view.contentEl?.contains?.(own)) return own;
  for (const reading of view?.contentEl?.querySelectorAll?.(".markdown-reading-view") || []) {
    const scroller = [...(reading.children || [])].find(child => child.classList?.contains("markdown-preview-view"));
    if (scroller) return scroller;
  }
  return null;
}
function setLabel(button, text) { const label = button.querySelector(".orbit-ui-btn-label"); if (label) label.textContent = text; else button.textContent = text; }

class PassageBubble extends MarkdownRenderChild {
  constructor(container, plugin, path, info) { super(container); this.plugin = plugin; this.path = path; this.info = info; this.file = plugin.app.vault.getAbstractFileByPath?.(path); }
  onload() {
    this.containerEl.classList.add("orbit-comments-section");
    this.control = kit.iconButton(this.containerEl, { icon: "message-square-plus", label: t("Comment on this passage"), size: "small",
      onClick: () => { void this.plugin.run(() => this.plugin.capturePassage(this.path, this.info, this.containerEl, this.file)); } });
    this.control.classList.add("orbit-comments-passage");
    this.control.dataset.action = "comment-passage";
    this.entry = { el: this.containerEl, info: this.info, path: this.path, retire: () => this.retire() };
    this.plugin.addSection?.(this.entry);
    if (this.containerEl.ownerDocument.defaultView) readingSelection().trackReadingSelection(this.containerEl, this.plugin, this.path, this.info, this, this.file);
  }
  retire() { this.control?.remove(); this.control = null; this.containerEl.classList.remove("orbit-comments-section"); }
  onunload() { this.retire(); this.plugin.removeSection?.(this.entry); }
}
class OrbitCommentsPlugin extends Plugin {
  async onload() {
    this.logger = createLogger(this.app, { plugin: this.manifest?.id || "orbit-comments", build: this.manifest?.version });
    this.active = true; this.bubbles = new Map(); this.sourceSnapshots = new Map(); this.toolbars = new Map(); this.toolbarLifetimes = new Map();
    this.drafts = new KeptDrafts(() => this.draftKeeper?.changed()); this.composeDrafts = new KeptDrafts(() => this.draftKeeper?.changed());
    this.draftKeeper = draftKeeper(this.app, { compose: this.composeDrafts, replies: this.drafts });
    this.discussions = new Set(); this.rails = new Set(); this.readingRails = new Map(); this.readingSections = new Map(); this.sectionMemo = new WeakMap(); this.revivedViews = new WeakMap();
    this.reattaching = null; this.thaws = new Map(); this.railWaiters = new Set(); this.pendingDirty = new Set();
    this.settingsAccount = this.account();
    this.settings = { ...settingsFrom(null), ...deviceSettings(this.app, null, this.settingsAccount) };
    permissions.configurePermissions({ isAdmin: login => { try { return this.app.plugins?.plugins?.["orbit-identity"]?.api?.isAdmin?.(login) === true; } catch { return false; } } });
    this.useLanguage();
    this.startup = startupScheduler(this.app); this.startupAbort = new AbortController();
    this.registerEditorExtension(createCommentsExtension(this));
    this.settingsTab = addSettingsTab(this);
    if (typeof this.registerEvent === "function" && typeof this.app.workspace?.on === "function") this.registerEvent(this.app.workspace.on("orbit-sync:team-settings", () => {
      if (this.settingsTab?.containerEl?.isConnected) this.settingsTab.display();
    }));
    this.addCommand({ id: "comment-document", name: t("Comment on active document"), callback: () => { void this.run(() => this.captureActive(false)); } });
    this.addCommand({ id: "comment-selection", name: t("Comment on selected source text"), hotkeys: [{ modifiers: ["Mod", "Shift"], key: "m" }], callback: () => {
      const doc = this.activeMarkdown()?.contentEl?.ownerDocument, toolbar = this.toolbars.get(doc);
      if (toolbar?.snapshot) toolbar.activate(); else void this.run(() => this.captureActive(true));
    } });
    this.registerView(SIDEBAR_VIEW, leaf => new (sidebar().CommentsSidebarView)(leaf, this));
    this.addCommand({ id: "show-sidebar", name: t("Show comments in the sidebar"), callback: () => { void this.run(() => this.showSidebar({ focus: true })); } });
    this.addCommand({ id: "comment-structure", name: t("Comment on a structure"), hotkeys: [{ modifiers: ["Mod", "Shift"], key: "k" }], callback: () => { void this.run(() => this.startStructureMode()); } });
    this.addCommand({ id: "toggle-margin", name: t("Show comments in the margin"), callback: () => {
      const view = this.activeMarkdown(), rail = view && this.railOf(view);
      if (rail) rail.toggle(); else if (!this.settings.margin) new Notice(t("Comments in the margin are turned off in the Orbit Comments settings."));
    } });
    this.registerEvent(this.app.workspace.on("editor-menu", (menu, editor, view) => {
      if (archivedPath(view?.file?.path, this.app)) return;
      menu.addItem(item => item.setTitle(t("Comment on selected source text")).setIcon("message-square-plus").onClick(() => { void this.run(() => this.captureEditor(editor, view)); }));
    }));
    this.subscribeChanges();
    this.registerEvent(this.app.workspace.on("window-close", (_win, window) => this.windowClosed(window?.document)));
    if (typeof this.app.vault?.on === "function") this.registerEvent(this.app.vault.on("rename", (file, oldPath) => this.renamed(file, oldPath)));
    this.registerMarkdownPostProcessor((el, context) => {
      if (el.closest?.(".orbit-discussion, .orbit-live-editor, .orbit-comment-render, .orbit-comment-panel, .orbit-comments-popover, .orbit-comments-margin, .orbit-board-rich")) return;
      const info = context.getSectionInfo(el);
      if (!info || !documentOf(this.provider()?.comments, context.sourcePath)) return;
      context.addChild(new PassageBubble(el, this, context.sourcePath, { text: info.text, lineStart: info.lineStart, lineEnd: info.lineEnd }));
    });
    const comments = () => this.requireProvider().comments;
    this.api = Object.freeze({ version: 1, open: options => { this.ensureProvider(); return this.open(options); },
      query: filters => comments().query(filters), topics: filters => comments().query(filters),
      renderDiscussion: (parent, options) => this.renderDiscussion(parent, options), openDiscussion: options => this.openDiscussion(options),
      capture: request => comments().capture(request), add: request => comments().add(request),
      edit: (id, patch, options) => comments().edit(id, patch, options),
      remove: (id, options) => comments().remove(id, options),
      reveal: request => { this.ensureProvider(); return this.reveal(request); },
      displayQuote: topicId => comments().displayQuote(topicId),
      resolve: (id, resolved, options) => comments().resolve(id, resolved, options),
      reattach: (id, anchor, options) => comments().reattach(id, anchor, options),
      changeRange: async (id, anchor, options) => { const result = await comments().changeRange(id, anchor, options); this.forgetCommentRange?.(id); return result; },
      canChangeRange: id => { try { return Boolean(this.provider()?.comments?.canChangeRange?.(id)); } catch { return false; } },
      startRangeChange: id => this.startRangeChange(id),
      react: (id, value, options) => comments().react(id, value, options),
      reactions: id => comments().reactions(id),
      threads: filters => comments().threads(filters), thread: id => comments().thread(id),
      threadsRevision: () => comments().threadsRevision() });
    this.ensureProvider();
    const signal = this.startupAbort.signal;
    void this.startup.schedule(() => this.startViews(), { priority: "visible", after: ["identity:journal"], label: "orbit-comments:views", waitMs: VIEWS_START_WAIT_MS, signal }).catch(() => {});
    void this.startup.schedule(() => this.watchChanges(), { priority: "idle", label: "orbit-comments:changes", signal }).catch(() => {});
    this.registerEvent(this.app.workspace.on("layout-change", () => this.endVisits()));
    const [, data] = await Promise.all([
      Promise.resolve().then(() => followLayout(this, () => { const hints = this.service?.hints; if (hints && !hints.disposed) { hints.reset?.(); void hints.load(); } })).catch(() => null),
      typeof this.loadData === "function" ? Promise.resolve().then(() => this.loadData()).catch(() => undefined) : undefined,
    ]);
    if (!this.active || data === undefined) return;
    this.settingsAccount = this.account();
    const next = { ...settingsFrom(data), ...deviceSettings(this.app, data, this.settingsAccount) };
    if (JSON.stringify(next) !== JSON.stringify(this.settings)) { this.settings = next; this.applySettings(); }
  }
  get popover() {
    if (!this.popoverInstance) { const { CommentPopover } = require("../../orbit-core/comments/popover"); this.popoverInstance = new CommentPopover(this); }
    return this.popoverInstance;
  }
  account() { try { return this.provider()?.getActor?.() || ""; } catch { return ""; } }
  useAccount() {
    const account = this.account();
    this.draftKeeper.useAccount(account);
    if (account === this.settingsAccount) return;
    this.settingsAccount = account;
    const { showResolved } = deviceSettings(this.app, this.settings, account);
    if (showResolved === this.settings.showResolved) return;
    this.settings = { ...this.settings, showResolved };
    for (const rail of this.rails) rail.requestSync();
    if (this.settingsTab?.containerEl?.isConnected) this.settingsTab.display();
  }
  useLanguage() { configureI18n(languageResolver(this.app, { preferredBy: "orbit-identity" })); }
  mainWindow() { return this.app.workspace?.containerEl?.ownerDocument?.defaultView || null; }
  subscribeChanges() {
    const workspace = this.app.workspace;
    for (const event of ["orbit-identity:loaded", "orbit-identity:changed"]) this.registerEvent(workspace.on(event, () => this.ensureProvider()));
    for (const event of ["layout-change", "active-leaf-change", "file-open", "orbit-comments:changed"]) this.registerEvent(workspace.on(event, () => this.scheduleBubbles()));
    this.registerEvent(workspace.on("orbit-language:changed", () => { this.useLanguage(); this.scheduleBubbles(); }));
    for (const event of ["orbit-collab:changed", "orbit-identity:changed", "orbit-workspace:changed"]) this.registerEvent(workspace.on(event, detail => this.legacyChanged(event, detail)));
    let unsubscribe = null;
    try { unsubscribe = changeBus(this.app).subscribe(BUS_KINDS, (detail, kind) => this.changed(kind, detail)); } catch { unsubscribe = null; }
    if (unsubscribe) this.register(unsubscribe);
  }
  changed(kind, detail) {
    if (!this.active) return;
    if (kind === "git.head") { this.headMoved(detail); return; }
    if (kind === "settings") {
      if (detail?.plugin === "orbit-identity") this.scheduleBubbles();
      return;
    }
    this.busActive = true;
    if (kind === "store.records" && !touchesComments(detail)) return;
    if ((kind === "vault.content" || kind === "vault.metadata") && !this.showsAny(detail?.paths)) return;
    if (kind === "identity.actor") this.ensureProvider();
    this.scheduleBubbles();
  }
  legacyChanged(event, detail) {
    if (!this.active || this.busActive || carriesPayload(event, detail)) return;
    if (!this.viewsStarted && this.startup?.reached?.("layout") && !signalsStartup(this.app)) { this.startViews(); return; }
    this.scheduleBubbles();
  }
  showsAny(paths) {
    if (!Array.isArray(paths)) return true;
    const wanted = new Set(paths);
    for (const leaf of this.app.workspace?.getLeavesOfType?.("markdown") || []) if (wanted.has(leaf.view?.file?.path)) return true;
    return false;
  }
  startViews() {
    if (!this.active || this.viewsStarted) return;
    this.viewsStarted = true; this.layoutReady = true;
    this.retireSidebar(); this.ensureProvider(); this.announce();
    this.useAccount();
    this.updateBubbles();
  }
  watchChanges() {
    if (!this.active) return;
    const root = this.app.vault.adapter?.getBasePath?.();
    if (!root) return;
    const { watchHead, useGitLogger } = gitHistory();
    useGitLogger(this.logger);
    try { this.stopHead = watchHead({ root, onChange: move => this.changesMoved(move?.after) }); } catch { this.stopHead = null; }
    void changes().movedPaths(this.app, null).then(({ head }) => { if (this.active && !this.changesHead) this.changesHead = head; }, () => {});
  }
  headMoved(detail) {
    if (!this.active) return;
    const after = typeof detail?.after === "string" && detail.after ? detail.after : "";
    const follows = Boolean(after) && (!this.changesHead || detail?.before === this.changesHead);
    if (follows && detail?.own === true) { this.changesHead = after; return; }
    const lists = ["added", "modified", "deleted"].map(field => detail?.[field]);
    if (follows && lists.every(Array.isArray)) { this.changesHead = after; this.changesTouched(new Set(lists.flat())); return; }
    this.changesMoved(after);
  }
  renamed(file, oldPath) {
    const path = file?.path;
    if (!this.active || typeof oldPath !== "string" || typeof path !== "string" || oldPath === path) return;
    const prefix = `${oldPath}::`;
    for (const [key, text] of [...this.composeDrafts]) {
      if (!key.startsWith(prefix)) continue;
      this.composeDrafts.delete(key);
      if (!this.composeDrafts.has(`${path}::${key.slice(prefix.length)}`)) this.composeDrafts.set(`${path}::${key.slice(prefix.length)}`, text);
    }
  }
  async changesGit() {
    if (!this.active) return null;
    const root = this.app?.vault?.adapter?.getBasePath?.();
    if (typeof root !== "string" || !root) { this.disposeChangesGit(); return null; }
    if (this._changesGitPool && this._changesGitPool.root === root && !this._changesGitPool.disposed) {
      return this._changesGitPool.promise;
    }
    this.disposeChangesGit();
    const pool = { root, disposed: false, instance: null, promise: null };
    const { GitHistory, gitBinary, useGitLogger } = gitHistory();
    useGitLogger(this.logger);
    pool.promise = (async () => {
      const gitPath = await gitBinary(this.app);
      if (!this.active || pool.disposed || this._changesGitPool !== pool) return null;
      const git = new GitHistory({ root, gitPath, logger: this.logger });
      if (!this.active || pool.disposed || this._changesGitPool !== pool) {
        try { git.dispose(); } catch {}
        return null;
      }
      pool.instance = git;
      return git;
    })().catch(() => null);
    this._changesGitPool = pool;
    return pool.promise;
  }
  disposeChangesGit() {
    const pool = this._changesGitPool;
    this._changesGitPool = null;
    if (!pool) return;
    pool.disposed = true;
    try { pool.instance?.dispose?.(); } catch {}
    pool.instance = null;
  }
  async runQueuedChange(path) {
    const git = await this.changesGit();
    if (!this.active) return null;
    const all = await changes().listChanges(this.app, path, git ? { git } : undefined);
    return this.active ? all : null;
  }
  drainChangesQueue() {
    const queue = this.changesQueue;
    if (!queue?.length || !this.active) return;
    if (!this.changesIdle && this.startup && !this.startup.reached("idle")) {
      if (!this.changesWaiting) {
        this.changesWaiting = true;
        void this.startup.when("idle").then(() => { this.changesWaiting = false; this.changesIdle = true; this.drainChangesQueue(); });
      }
      return;
    }
    while (this.active && (this.changesInFlight || 0) < CHANGES_CONCURRENCY && queue.length) {
      const task = queue.shift();
      if (!task || this.changeCache?.get(task.path)?.loading !== task.token) continue;
      this.changesInFlight = (this.changesInFlight || 0) + 1;
      void this.runQueuedChange(task.path)
        .then(
          all => { if (Array.isArray(all)) task.settle({ all }); else task.settle(task.entry.value || { all: [] }); },
          () => task.settle(task.entry.value || { all: [] }),
        )
        .finally(() => {
          this.changesInFlight = Math.max(0, (this.changesInFlight || 1) - 1);
          this.drainChangesQueue();
        });
    }
  }
  rememberChange(path, entry) {
    const cache = (this.changeCache ||= new Map());
    cache.delete(path); cache.set(path, entry);
    while (cache.size > CHANGE_CACHE_MAX_NOTES) cache.delete(cache.keys().next().value);
  }
  changesOf(path) {
    if (!this.active || typeof path !== "string" || !/\.md$/i.test(path) || archivedPath(path, this.app)) return null;
    const cache = (this.changeCache ||= new Map()), entry = cache.get(path) || {}, actor = this.provider()?.getActor?.() || "";
    const answer = value => (value ? { all: value.all, others: actor ? value.all.filter(change => change.editor && change.editor !== actor) : [] } : null);
    if ((entry.value && !entry.stale) || entry.loading) return answer(entry.value);
    const token = {}; this.rememberChange(path, { ...entry, loading: token });
    const settle = value => {
      if (!this.active || cache.get(path)?.loading !== token) return;
      this.rememberChange(path, { value, stale: false, loading: null });
      this.changesShown(path);
      if (value?.all?.length && !this.readingRailFor(path)) this.syncReadingRails(undefined, new Set([path]));
    };
    (this.changesQueue ||= []).push({ path, token, entry, settle });
    this.drainChangesQueue();
    return answer(entry.value);
  }
  readingRailFor(path) { for (const [view, rail] of this.readingRails || []) if (rail.alive && view.file?.path === path) return rail; return null; }
  changesShown(path) { for (const rail of this.rails || []) if (rail.alive && rail.path === path) { rail.syncChanges(path); rail.applyState(); rail.place(); } }
  changesMoved(target = "") {
    if (!this.active || (target && target === this.changesHead)) return;
    this.changesTarget = target;
    clearTimeout(this.changesTimer);
    this.changesTimer = setTimeout(() => { void this.changesRefresh(); }, CHANGES_DELAY);
  }
  async changesRefresh() {
    if (!this.active || (this.changesTarget && this.changesTarget === this.changesHead)) return;
    let moved = { head: null, paths: null };
    try { moved = await changes().movedPaths(this.app, this.changesHead); } catch { moved = { head: null, paths: null }; }
    if (!this.active) return;
    if (moved.head) this.changesHead = moved.head;
    this.changesTouched(moved.paths);
  }
  changesTouched(moved) {
    const cache = this.changeCache || new Map();
    const touched = path => !moved || moved.has(path) || (cache.get(path)?.value?.all || []).some(change => moved.has(change.oldPath));
    const shown = new Set([...(this.rails || [])].filter(rail => rail.alive && rail.path).map(rail => rail.path));
    for (const [path, entry] of [...cache]) {
      if (!touched(path)) continue;
      if (shown.has(path)) cache.set(path, { ...entry, stale: true, loading: null }); else cache.delete(path);
    }
    for (const path of shown) if (cache.get(path)?.stale) this.changesOf(path);
  }
  changesSince(path) {
    const visits = (this.visits ||= new Map());
    if (!visits.has(path)) {
      const actor = this.provider()?.getActor?.() || "";
      const { lastSeen, markSeen } = changes();
      visits.set(path, lastSeen(this.app, actor, path)); markSeen(this.app, actor, path);
    }
    return visits.get(path);
  }
  endVisits() {
    if (!this.visits?.size) return;
    const open = new Set(this.app.workspace.getLeavesOfType("markdown").map(leaf => leaf.view?.file?.path).filter(Boolean));
    for (const path of [...this.visits.keys()]) if (!open.has(path)) this.visits.delete(path);
  }
  async openNoteChanges(path) {
    const since = this.changesSince(path), view = changes();
    view.registerChangesView(this);
    await view.openChanges(this.app, path, { since, onSeen: () => { this.visits?.set(path, Date.now()); this.changesShown(path); } });
  }
  provider() { const api = this.app.plugins?.plugins?.["orbit-identity"]?.api; return this.active && api?.version === 1 && api.comments?.version === 1 ? api : null; }
  requireProvider() { this.ensureProvider?.(); const api = this.provider(); if (!api) throw new Error("Enable matching Orbit Identity before using document comments."); return api; }
  ensureProvider() {
    const identity = this.app.plugins?.plugins?.["orbit-identity"]?.api;
    if (!this.active || this.registering || identity?.version !== 1 || typeof identity.registerCommentsProvider !== "function") return;
    if (identity === this.registeredWith && this.service && identity.comments === this.service) return;
    this.registering = true;
    try {
      const previous = this.unregister; this.unregister = null; this.registeredWith = null; this.service = null;
      try { previous?.(); } catch {}
      if (!this.active) return;
      let created = null;
      const unregister = identity.registerCommentsProvider(host => (created = new CommentsService(host)));
      if (typeof unregister === "function") { this.unregister = unregister; this.registeredWith = identity; this.service = created; }
    } catch { this.service = null; }
    finally { this.registering = false; }
    this.announce();
  }
  announce() {
    if (!this.active || !this.layoutReady || !this.service || this.announced === this.service || this.provider()?.comments !== this.service) return;
    this.announced = this.service; this.app.workspace.trigger("orbit-comments:ready");
  }
  renderDiscussion(parent, options = {}) {
    if (!this.active) throw new Error("Orbit Comments is disabled.");
    this.ensureProvider();
    return this.track(discussion().renderDiscussion(parent, { ...options, app: options.app || this.app }));
  }
  openDiscussion(options = {}) {
    if (!this.active) throw new Error("Orbit Comments is disabled.");
    this.ensureProvider();
    return this.track(discussion().openDiscussion({ ...options, app: options.app || this.app }));
  }
  track(cleanup) {
    if (typeof cleanup !== "function") return cleanup;
    if (this.discussions.size >= (this.pruneAt || 64)) {
      for (const item of this.discussions) if (item.root && !item.root.orbitDiscussion) this.discussions.delete(item);
      this.pruneAt = Math.max(64, this.discussions.size * 2);
    }
    const tracked = () => { this.discussions.delete(tracked); return cleanup(); };
    const { length: _length, name: _name, ...properties } = Object.getOwnPropertyDescriptors(cleanup);
    Object.defineProperties(tracked, properties); this.discussions.add(tracked);
    return tracked;
  }
  activeMarkdown() { return this.app.workspace?.getActiveViewOfType?.(MarkdownView) || this.lastMarkdown; }
  async run(action) {
    try { await action(); return true; }
    catch (error) {
      if (!this.active) return false;
      const message = t(error?.message || "Comments need attention. Refresh Identity and review diagnostics.");
      new Notice(t("{field}: {value}", { field: t("Document comments"), value: message }));
      return false;
    }
  }
  toolbar(doc) {
    const known = this.toolbars.get(doc);
    if (known && !known.disposed) return known;
    this.dropToolbar(doc);
    const { SelectionToolbar } = require("../../orbit-core/comments/comment-selection");
    const lifetime = this.addChild(new Component());
    const toolbar = new SelectionToolbar(doc, this, { lifetime });
    this.toolbars.set(doc, toolbar); this.toolbarLifetimes.set(doc, lifetime);
    return toolbar;
  }
  dropToolbar(doc) {
    this.toolbars.get(doc)?.dispose(); this.toolbars.delete(doc);
    const lifetime = this.toolbarLifetimes?.get(doc);
    this.toolbarLifetimes?.delete(doc);
    if (lifetime) this.removeChild(lifetime);
  }
  windowClosed(doc) {
    if (!doc) return;
    this.readingMarks?.get(doc)?.dispose();
    this.dropToolbar(doc);
  }
  async open({ path = "", topicId = "", commentId = "", focus = true } = {}) {
    if (!this.active) throw new Error("Orbit Comments is disabled.");
    if (topicId || commentId) return this.reveal({ topicId, commentId });
    if (!path) throw new Error("Open a Markdown document first.");
    await require("../../orbit-collab-core/reveal").revealInNote(this.app, { path, flash: false }, { focus });
    return { ok: true, status: "attached" };
  }
  async reveal(request = {}) {
    if (!this.active) throw new Error("Orbit Comments is disabled.");
    const { topicId: given = "", commentId = "", leaf = "" } = typeof request === "string" ? { topicId: request } : request || {};
    if (leaf && !LEAVES.includes(leaf)) throw new Error("Choose where to open the note: tab, split, window or current.");
    const api = this.requireProvider();
    const topicId = given || api.get("comment", commentId)?.values.documentId || "";
    const root = topicId ? api.get("comment", topicId) : null;
    if (!root || root.values.documentId !== topicId || root.values.parentId) throw new Error("Document thread is unavailable.");
    let location = api.comments.location(topicId);
    if (location.status === "attached") void Promise.resolve().then(() => api.comments.refresh()).catch(() => {});
    else {
      await api.comments.refresh();
      location = api.comments.location(topicId);
      if (location.status === "pending") { await api.comments.refresh({ scan: true }); location = api.comments.location(topicId); }
    }
    const anchor = root.values.anchor, whole = anchor.kind === "document", path = location.path || anchor.path;
    const attached = !whole && location.status === "attached";
    const status = whole || (attached && location.exact) ? "attached" : attached ? "moved" : "detached";
    const target = whole ? { path, flash: false } : attached ? { path, from: location.from, to: location.to, quote: location.quote, line: location.line, flash: false }
      : { path, line: Number.isInteger(location.lastLine) ? location.lastLine : undefined, quote: anchor.quote, flash: true };
    await this.openAt(target, leaf);
    await this.focusThread(topicId, { path, commentId, flash: attached });
    return { ok: true, status };
  }
  async openAt(target, leaf) {
    if (leaf === "split" || leaf === "window") {
      const file = this.app.vault.getAbstractFileByPath(target.path);
      if (!file || file.children !== undefined) throw new Error("Document thread is unavailable.");
      const pane = this.app.workspace.getLeaf(leaf);
      await pane.openFile(file, { active: true, eState: Number.isInteger(target.line) ? { line: target.line } : undefined });
      try { this.app.workspace.setActiveLeaf(pane, { focus: true }); } catch {}
      return;
    }
    if (leaf === "current") {
      const current = this.app.workspace.getMostRecentLeaf?.(), file = this.app.vault.getAbstractFileByPath(target.path);
      if (current && file && current.view?.file !== file) await current.openFile(file, { active: true });
    }
    await require("../../orbit-collab-core/reveal").revealInNote(this.app, target, { focus: true, newLeaf: leaf === "tab" });
  }
  async focusThread(topicId, { path = "", commentId = "", flash = true } = {}) {
    const rail = await this.railFor(path);
    if (!this.active) return;
    if (flash) this.flashThread(topicId);
    if (this.sidebarVisible && this.sidebarFocus(path, topicId)) return;
    if (rail?.shown && rail.cards.has(topicId) && rail.activate(topicId)) {
      if (commentId) setTimeout(() => { const card = rail.cards.get(topicId); if (card?.expanded) this.flashComment(card.thread, commentId, card.discussion); }, 260);
      return;
    }
    this.showThread(topicId, { commentId, anchor: this.underlineAnchor(topicId) });
  }
  railFor(path) {
    return new Promise(resolve => {
      let timer = null;
      const finish = rail => { this.railWaiters.delete(check); clearTimeout(timer); resolve(rail); return true; };
      const check = () => {
        const view = this.app.workspace.getActiveViewOfType(MarkdownView);
        if (!this.active) return finish(null);
        if (view?.file?.path !== path) return false;
        if (!this.settings.margin) return finish(null);
        const rail = this.railOf(view);
        return Boolean(rail && rail.path === path && rail.mode) && finish(rail);
      };
      if (check()) return;
      this.railWaiters.add(check);
      timer = setTimeout(() => {
        const view = this.app.workspace.getActiveViewOfType(MarkdownView);
        finish(view?.file?.path === path ? this.railOf(view) : null);
      }, SETTLE_MS);
    });
  }
  railChanged() { for (const check of [...(this.railWaiters || [])]) check(); }
  flashComment(container, commentId, discussion = null) {
    if (!container || !commentId) return;
    if (typeof discussion?.showComment === "function") { try { if (discussion.showComment(commentId) !== false) return; } catch {} }
    const row = [...container.querySelectorAll?.("[data-comment-id]") || []].find(el => el.dataset.commentId === commentId);
    require("../../orbit-core/collab/flash").flashElement(row || container, { block: "nearest" });
  }
  underlineAnchor(topicId) {
    const view = this.app.workspace.getActiveViewOfType(MarkdownView);
    let mark = null;
    const current = () => {
      if (!mark?.isConnected || !(mark.dataset.orbitTopics || "").split(" ").includes(topicId)) mark = this.markOf(view, topicId);
      return mark || view?.contentEl || null;
    };
    const anchor = () => current()?.getBoundingClientRect?.() || null;
    anchor.ownerDocument = view?.contentEl?.ownerDocument;
    anchor.element = current;
    return anchor;
  }
  markOf(view, topicId) {
    const marks = [...(view?.contentEl?.querySelectorAll?.(".orbit-comment-underline, .orbit-comment-point, .orbit-comment-reading-line") || []), ...(view?.containerEl?.ownerDocument?.querySelectorAll?.(".orbit-comment-reading-line") || [])];
    return marks.find(el => el.isConnected && (el.dataset.orbitTopics || "").split(" ").includes(topicId)) || null;
  }
  showThread(topicId, { anchor = null, commentId = "" } = {}) {
    if (!this.active) throw new Error("Orbit Comments is disabled.");
    const element = anchor?.ownerDocument && typeof anchor.getBoundingClientRect === "function" ? anchor : null;
    const fresh = element ? this.underlineAnchor(topicId) : null;
    const target = element ? Object.assign(() => (element.isConnected ? element.getBoundingClientRect() : fresh()), { ownerDocument: element.ownerDocument }) : anchor || this.underlineAnchor(topicId);
    return this.popover.thread(topicId, { anchor: target, commentId });
  }
  flashThread(topicId) {
    if (!this.active || !topicId) return;
    this.flashing = { id: topicId, until: Date.now() + FLASH_MS };
    this.flashCommentEditors?.(topicId);
    const docs = new Set(this.app.workspace.getLeavesOfType?.("markdown").map(leaf => leaf.view?.containerEl?.ownerDocument).filter(Boolean));
    for (const doc of docs) for (const line of doc.body?.querySelectorAll?.(".orbit-comment-reading-line") || []) {
      if ((line.dataset.orbitTopics || "").split(" ").includes(topicId)) line.classList.add("is-flash");
    }
    clearTimeout(this.flashTimer);
    this.flashTimer = setTimeout(() => { this.flashTimer = null; if (this.active) for (const redraw of this.readingRefresh || []) redraw(); }, FLASH_MS + FLASH_SETTLE_MS);
  }
  passageMarkdown(anchor) {
    if (anchor?.kind !== "range") return "";
    const snapshot = this.sourceSnapshots.get(anchor.path);
    const { quoteMarkdown } = require("../../orbit-collab-core/excerpt");
    if (snapshot && snapshot.hash === anchor.documentHash && snapshot.text.slice(anchor.from, anchor.to) === anchor.quote) return quoteMarkdown(snapshot.text, anchor.from, anchor.to) || anchor.quote;
    return quoteMarkdown(anchor.quote, 0, anchor.quote.length) || anchor.quote;
  }
  hasBoard() {
    const board = this.app.plugins?.plugins?.["orbit-board"]?.api;
    return board?.version === 1 && typeof board.openPosts === "function";
  }
  composeDraftKey(anchor) {
    if (!anchor?.path) return "";
    if (anchor.kind === "document") return `${anchor.path}::document`;
    return `${anchor.path}::range::${anchor.from}::${anchor.to}`;
  }
  reviveReadingViews(leaves, docs) {
    for (const { view } of leaves) {
      const path = view?.file?.path, doc = path && docs.get(path);
      if (!doc || view?.getMode?.() !== "preview" || !onScreen(view)) continue;
      const sections = this.readingSections?.get(path);
      const hasSection = sections && [...sections].some(entry => entry.el?.isConnected !== false && (!view.contentEl || view.contentEl.contains?.(entry.el)));
      if (hasSection) { this.revivedViews?.set(view, doc.documentHash); continue; }
      if (this.revivedViews?.get(view) === doc.documentHash) continue;
      this.revivedViews?.set(view, doc.documentHash);
      try { view.previewMode?.rerender?.(true); } catch {}
    }
  }
  async openBoard(path) {
    const board = this.app.plugins?.plugins?.["orbit-board"]?.api;
    if (board?.version !== 1 || typeof board.openPosts !== "function") throw new Error("Enable Orbit Board to see all comments.");
    return board.openPosts({ text: path || "", path: path || "" });
  }
  startRangeChange(id, path = "") {
    if (this.reattaching?.id === id) { this.cancelRangeChange(); return false; }
    const api = this.provider(), location = api?.comments.location(id), root = api?.get("comment", id);
    path ||= location?.path || root?.values.anchor?.path || "";
    if (!api?.comments.canChangeRange?.(id) || !path) throw new Error("Only members who may edit the document can change a comment's range.");
    this.reattaching = { id, path };
    this.rangeChanged();
    new Notice(t("Select the new passage in the document, then click “Use as the new range”."));
    return true;
  }
  cancelRangeChange() { if (!this.reattaching) return; this.reattaching = null; this.rangeChanged(); }
  rangeChanged() {
    for (const rail of this.rails) rail.requestSync();
    this.popoverInstance?.refreshRange?.();
    for (const toolbar of this.toolbars.values()) if (toolbar.snapshot) toolbar.show(toolbar.snapshot);
  }
  selectionLabel(snapshot = null) { return this.reattaching && (!snapshot?.path || snapshot.path === this.reattaching.path) ? "Use as the new range" : ""; }
  selectionExtra(snapshot = null) {
    if (this.reattaching || !snapshot?.path || snapshot.refused) return null;
    const id = this.activeThread(snapshot.path);
    return id ? { label: "Change range", activate: () => { this.reattaching = { id, path: snapshot.path }; } } : null;
  }
  activeThread(path) {
    const api = this.provider(), able = id => Boolean(id) && Boolean(api?.comments.canChangeRange?.(id)) && api.comments.location(id)?.path === path;
    if (able(this.popoverInstance?.topicId)) return this.popoverInstance.topicId;
    for (const rail of this.rails || []) if (rail.alive && rail.path === path) for (const id of [rail.activeId, rail.cursorTopic]) if (able(id)) return id;
    return "";
  }
  async postCapture(capture, text, reattachId = "") {
    const api = this.provider();
    if (!this.active || !capture || api !== capture.api || api?.getActor() !== capture.actor) throw new Error("Identity or view changed. Recapture the passage; your text is kept.");
    if (!reattachId && !String(text || "").trim()) throw new Error("Enter a comment first.");
    if (reattachId) return api.comments.changeRange(reattachId, capture.anchor);
    return api.comments.add({ topicKind: "document", anchor: capture.anchor, text, expectedSourceHash: capture.anchor.documentHash, expectedTopicHeads: [] });
  }
  async stageCapture(anchor, api, actor, { view = null, kind = "editor", element = null, ref = null, geometry = null } = {}) {
    const reattach = this.reattaching, file = view?.file || this.app.vault.getAbstractFileByPath?.(anchor.path) || null;
    if (reattach && reattach.path === anchor.path) {
      if (anchor.kind !== "range") throw new Error("Select the new passage first.");
      this.reattaching = null;
      try { await this.postCapture({ anchor, api, actor }, "", reattach.id); }
      finally { this.rangeChanged(); }
      this.forgetCommentRange?.(reattach.id);
      await api.comments.refresh();
      return this.reveal({ topicId: reattach.id });
    }
    for (const rail of this.rails || []) {
      if (!rail.shown || rail.handedOff || rail.adapter.kind !== kind || !(element ? rail.contains(element) : rail.adapter.source() === view)) continue;
      if (rail.compose({ anchor, api, actor, file }, ref)) return rail;
    }
    return this.popover.compose({ anchor, api, actor, file }, geometry || element || view?.contentEl || null);
  }
  startStructureMode(view = this.activeMarkdown()) {
    if (!view?.file) throw new Error("Open a Markdown note first.");
    this.structureMode?.exit();
    const { StructureMode } = require("../../orbit-core/comments/structure-mode");
    this.structureMode = new StructureMode(this, view, { onExit: mode => { if (this.structureMode === mode) this.structureMode = null; } });
    return this.structureMode;
  }
  sidebarView() {
    for (const leaf of this.app.workspace.getLeavesOfType?.(SIDEBAR_VIEW) || []) if (leaf.view?.getViewType?.() === SIDEBAR_VIEW && typeof leaf.view.isShown === "function") return leaf.view;
    return null;
  }
  async showSidebar({ path = "", focus = false, topicId = "" } = {}) {
    const workspace = this.app.workspace;
    let leaf = workspace.getLeavesOfType?.(SIDEBAR_VIEW)?.[0] || null;
    if (!leaf) { leaf = workspace.getRightLeaf?.(false); if (!leaf) throw new Error("The right sidebar is unavailable."); await leaf.setViewState({ type: SIDEBAR_VIEW, active: focus }); }
    if (workspace.rightSplit?.collapsed) workspace.rightSplit.expand?.();
    await workspace.revealLeaf?.(leaf);
    const view = leaf.view;
    if (path) view?.setPath?.(path);
    if (topicId) view?.focusThread?.(topicId);
    if (focus) { workspace.setActiveLeaf?.(leaf, { focus: true }); view?.focusContent?.(); }
    this.sidebarVisibility();
    return view;
  }
  sidebarVisibility(closing = null) {
    let visible = false;
    for (const leaf of this.app.workspace?.getLeavesOfType?.(SIDEBAR_VIEW) || []) if (leaf.view !== closing && typeof leaf.view?.isShown === "function" && leaf.view.isShown()) visible = true;
    if (visible === Boolean(this.sidebarVisible)) return visible;
    this.sidebarVisible = visible;
    for (const rail of this.rails || []) if (rail.alive) rail.setHandedOff(visible);
    return visible;
  }
  sidebarFocus(path, topicId) {
    const view = this.sidebarView();
    if (!view || !topicId || (path && view.path && view.path !== path)) return false;
    return view.focusThread(topicId);
  }
  retireSidebar() {
    try { this.app.workspace.detachLeavesOfType?.(RETIRED_VIEW); } catch {}
    try {
      const stale = [];
      this.app.workspace.iterateAllLeaves?.(leaf => { if (leaf.view?.getViewType?.() === RETIRED_VIEW || leaf.getViewState?.()?.type === RETIRED_VIEW) stale.push(leaf); });
      for (const leaf of stale) leaf.detach();
    } catch {}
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
  async captureOffsets(view, raw, from, to, geometry, expected = { file: view.file, path: view.file?.path }, mode = "text") {
    const editor = view.editor, { file, path } = expected, api = this.requireProvider(), actor = api.getActor();
    const same = () => Boolean(file) && view.file === file && file.path === path && this.app.vault.getAbstractFileByPath(path) === file;
    const current = () => same() && editor?.getValue?.() === raw && this.provider() === api && api.getActor() === actor && this.active;
    if (!same()) throw new Error(CHANGED);
    let saved = await this.app.vault.read(file);
    if (normalized(saved) !== normalized(raw)) {
      if (editor?.getValue?.() !== raw || typeof view.save !== "function") throw new Error(CHANGED);
      await view.save();
      if (!current()) throw new Error(CHANGED);
      await api.comments.refresh({ scan: true });
      if (!current()) throw new Error(CHANGED);
      saved = await this.app.vault.read(file);
      if (!current()) throw new Error(CHANGED);
      if (normalized(saved) !== normalized(raw)) throw new Error("Save the source before capturing a comment.");
    }
    if (!documentOf(api.comments, path)) throw new Error("Save and reindex the document before capturing a comment.");
    const anchor = await api.comments.capture({ path, expectedHash: digest(saved), from, to, mode });
    if (!current()) throw new Error(CHANGED);
    await this.stageCapture(anchor, api, actor, { view, kind: "editor", ref: from + (raw.startsWith("\uFEFF") ? 1 : 0), geometry });
  }
  async captureActive(selection = true) {
    const view = this.activeMarkdown();
    if (view?.editor && view.getMode?.() !== "preview") return this.captureEditor(view.editor, view, selection);
    return this.captureDocument(view);
  }
  async captureDocument(view) {
    if (!view?.file) throw new Error("Open a Markdown document first.");
    const api = this.requireProvider(), file = view.file, path = file.path, actor = api.getActor();
    const anchor = await api.comments.capture({ path, expectedHash: documentOf(api.comments, path)?.documentHash });
    if (this.provider() !== api || api.getActor() !== actor || view.file !== file || file.path !== path || this.app.vault.getAbstractFileByPath(path) !== file) throw new Error(CHANGED);
    await this.stageCapture(anchor, api, actor, { view, kind: "reading", geometry: view.contentEl });
  }
  async captureReading(path, snapshot, from, to, geometry, container = null, mode = "text") {
    const api = this.requireProvider(), actor = api.getActor();
    const anchor = await api.comments.capture({ path, expectedHash: snapshot.hash, from, to, mode });
    if (this.provider() !== api || api.getActor() !== actor || this.app.vault.getAbstractFileByPath(path) !== snapshot.file) throw new Error(CHANGED);
    await this.stageCapture(anchor, api, actor, { kind: "reading", element: container, ref: container ? { element: container } : null, geometry });
  }
  async capturePassage(path, info, geometry = null, expectedFile = null) {
    const api = this.requireProvider(), actor = api.getActor();
    const doc = documentOf(api.comments, path), file = this.app.vault.getAbstractFileByPath(path);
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
  addSection(entry) {
    if (!this.readingSections.has(entry.path)) this.readingSections.set(entry.path, new Set());
    this.readingSections.get(entry.path).add(entry); this.sectionsVersion = (this.sectionsVersion || 0) + 1; this.placeReading(entry.path);
  }
  removeSection(entry) {
    const sections = this.readingSections?.get(entry?.path);
    if (!sections?.delete(entry)) return;
    if (!sections.size) this.readingSections.delete(entry.path);
    this.sectionsVersion = (this.sectionsVersion || 0) + 1;
    this.placeReading(entry.path);
  }
  placeReading(path) {
    (this.placeQueue ||= new Set()).add(path);
    if (this.placeFrame) return;
    this.placeFrame = nextFrame(this.mainWindow(), () => {
      this.placeFrame = null;
      const paths = this.placeQueue; this.placeQueue = new Set();
      if (this.active) for (const rail of this.rails || []) if (rail.adapter.kind === "reading" && paths.has(rail.path)) rail.place();
    });
  }
  renderedSections(path, scroller, snapshot) {
    const version = this.sectionsVersion || 0, known = (this.renderedByScroller ||= new WeakMap()).get(scroller);
    if (known && known.path === path && known.snapshot === snapshot && known.version === version) return known.sections;
    let memo = this.sectionMemo.get(snapshot);
    if (!memo) { memo = new Map(); this.sectionMemo.set(snapshot, memo); }
    const same = text => { if (!memo.has(text)) memo.set(text, typeof text === "string" && normalized(text) === snapshot.text); return memo.get(text); };
    const sections = [...(this.readingSections.get(path) || [])].filter(entry => entry.el.isConnected && scroller.contains(entry.el) && same(entry.info.text))
      .sort((first, second) => first.info.lineStart - second.info.lineStart);
    this.renderedByScroller.set(scroller, { path, snapshot, version, sections });
    return sections;
  }
  sectionTop(entry, snapshot, from) { return readingSelection().sectionTop(entry.el, entry.info, snapshot, from); }
  syncReadingRails(allowed = this.readingAllowed || new Set(), dirty = null) {
    this.readingAllowed = allowed;
    const wanted = new Set();
    if (this.active && this.settings.margin) for (const { view } of this.app.workspace.getLeavesOfType("markdown")) {
      const path = view?.file?.path;
      if (view?.getMode?.() !== "preview" || typeof path !== "string" || !path.endsWith(".md") || hiddenPath(path)) continue;
      const scroller = this.scrollerOf(view);
      if (!scroller) continue;
      wanted.add(view);
      let rail = this.readingRails.get(view);
      if (rail && (!rail.alive || rail.adapter.scroller !== scroller)) { rail.destroy(); rail = null; }
      if (!rail) { rail = readingRail(this, view, scroller); this.readingRails.set(view, rail); rail.requestSync(); }
      else if (!dirty || dirty.has(path)) rail.requestSync();
    }
    for (const [view, rail] of this.readingRails) if (!wanted.has(view)) { rail.destroy(); this.readingRails.delete(view); }
  }
  pathsOf(path) {
    let earlier = [];
    try { earlier = this.provider()?.moves?.history?.(path) || []; } catch { earlier = []; }
    return [...new Set([path, ...earlier.map(move => move?.from).filter(item => typeof item === "string" && item)])];
  }
  coldThreads(path) {
    try {
      const api = this.provider();
      return path && typeof api?.coldTopics === "function" ? this.pathsOf(path).reduce((sum, item) => sum + (Number(api.coldTopics({ kind: "thread", path: item })?.count) || 0), 0) : 0;
    } catch { return 0; }
  }
  thawThreads(path) {
    const running = this.thaws?.get(path);
    if (running) return running;
    const work = (async () => {
      const api = this.requireProvider();
      if (!path || typeof api.thaw !== "function") return 0;
      let loaded = 0;
      for (const item of this.pathsOf(path)) loaded += Number(await api.thaw({ kind: "thread", path: item })) || 0;
      return loaded;
    })().finally(() => { if (this.thaws?.get(path) === work) this.thaws.delete(path); });
    (this.thaws ||= new Map()).set(path, work);
    return work;
  }
  thawingThreads(path) { return this.thaws?.get(path) || null; }
  scrollerOf(view) { return readingScroller(view); }
  railOf(view) {
    const kind = view?.getMode?.() === "preview" ? "reading" : "editor";
    for (const rail of this.rails || []) if (rail.alive && rail.adapter.kind === kind && rail.adapter.source() === view) return rail;
    return null;
  }
  railShown(view) { return Boolean(this.railOf(view)?.shown); }
  syncBubbles() { if (this.active) for (const [view, entry] of this.bubbles) this.syncBubble(view, entry); }
  async updateSettings(patch) {
    this.settingsAccount = this.account();
    this.settings = { ...settingsFrom({ ...this.settings, ...patch }), ...saveDeviceSettings(this.app, { ...this.settings, ...patch }, this.settingsAccount) };
    this.applySettings();
    if (Object.keys(patch).every(key => !Object.hasOwn(teamValues(this.settings), key))) return this.saving;
    this.saving = (this.saving || Promise.resolve()).then(() => this.active && typeof this.saveData === "function" ? this.saveData(teamValues(this.settings)) : undefined)
      .catch(() => { if (this.active) new Notice(t("{field}: {value}", { field: t("Document comments"), value: t("Comments settings were not saved.") })); });
    return this.saving;
  }
  async onExternalSettingsChange() {
    if (!this.active || typeof this.loadData !== "function") return;
    let next;
    const account = this.account();
    try { const data = await this.loadData(); next = { ...settingsFrom(data), ...deviceSettings(this.app, data, account) }; } catch { return; }
    if (!this.active || JSON.stringify(next) === JSON.stringify(this.settings)) return;
    this.settings = next; this.settingsAccount = account;
    this.applySettings();
    if (this.settingsTab?.containerEl?.isConnected) this.settingsTab.display();
  }
  applySettings() {
    if (!this.active) return;
    for (const rail of this.rails) { rail.requestSync(); rail.schedule(); }
    this.refreshCommentEditors?.(); this.scheduleBubbles();
    try { changeBus(this.app).publish("settings", { plugin: "orbit-comments" }); } catch { return; }
  }
  async updateSnapshots(docs, dirty) {
    for (const path of dirty) this.pendingDirty.add(path);
    const token = this.snapshotToken = {}, api = this.provider(), next = new Map(), reads = [];
    const leaves = this.app.workspace.getLeavesOfType("markdown"), shown = leaves.filter(leaf => onScreen(leaf.view));
    for (const { view } of [...shown, ...leaves.filter(leaf => !shown.includes(leaf))]) {
      const file = view.file, path = file?.path, doc = docs.get(path); if (!doc || next.has(path)) continue;
      const old = this.sourceSnapshots.get(path);
      if (old?.file === file && old.hash === doc.documentHash) { next.set(path, old); continue; }
      next.set(path, null);
      reads.push(this.readSnapshot(view, file, path, doc, api).then(snapshot => { if (snapshot) next.set(path, snapshot); else next.delete(path); }));
    }
    await Promise.all(reads);
    if (this.active && this.snapshotToken === token && this.provider() === api) {
      const refreshed = this.pendingDirty; this.pendingDirty = new Set();
      this.sourceSnapshots = next; this.refreshCommentEditors?.(refreshed);
      for (const refresh of this.readingRefresh || []) refresh();
      for (const rail of this.rails) if (rail.adapter.kind === "reading" && refreshed.has(rail.path)) rail.place();
    }
  }
  async readSnapshot(view, file, path, doc, api) {
    let known = null;
    try { known = api?.comments?.sourceText?.(path) || null; } catch { known = null; }
    if (known && known.hash === doc.documentHash && typeof known.text === "string") return { file, hash: doc.documentHash, text: known.text };
    try {
      const raw = await this.app.vault.read(file);
      const current = this.active && this.provider() === api && view.file === file && file.path === path && this.app.vault.getAbstractFileByPath(path) === file;
      return current && digest(raw) === doc.documentHash ? { file, hash: doc.documentHash, text: normalized(raw) } : null;
    } catch { return null; }
  }
  scheduleBubbles() {
    if (!this.active || !this.viewsStarted || this.viewsFrame) return;
    this.viewsFrame = nextFrame(this.mainWindow(), () => { this.viewsFrame = null; this.updateBubbles(); });
  }
  cancelViewsFrame() { const cancel = this.viewsFrame; this.viewsFrame = null; if (typeof cancel === "function") cancel(); }
  sharedChanged(api, comments) {
    let revision = null, members = [], small = "";
    try { revision = comments?.commentsRevision ?? comments?.index?.().signature ?? api?.journalRevision?.() ?? null; } catch { revision = null; }
    try { members = (api?.getMembers?.() || []).map(member => [member?.id, member?.label]); } catch { members = []; }
    try { small = JSON.stringify([Boolean(api), comments?.locationsVersion ?? null, api?.getActor?.() || "", api?.admins?.() || [], members, this.settings, language()]); }
    catch { small = String(Math.random()); }
    const changed = small !== this.sharedSmall || revision !== this.sharedRevision;
    this.sharedSmall = small; this.sharedRevision = revision;
    return changed;
  }
  updateBubbles() {
    if (!this.active) return;
    this.cancelViewsFrame();
    const api = this.provider(), comments = api?.comments;
    if (comments && typeof comments.healthy === "function" && !comments.healthy()) return;
    if (this.viewsStarted) this.useAccount();
    const leaves = this.app.workspace?.getLeavesOfType?.("markdown") || [], docs = new Map();
    for (const { view } of leaves) { const path = view?.file?.path; if (path && !docs.has(path)) { const doc = documentOf(comments, path); if (doc) docs.set(path, doc); } }
    const shared = this.sharedChanged(api, comments), dirty = new Set(), keys = new Map();
    for (const [path, doc] of docs) { keys.set(path, doc.documentHash); if (shared || this.pathKeys?.get(path) !== doc.documentHash) dirty.add(path); }
    this.pathKeys = keys;
    for (const path of this.sourceSnapshots.keys()) if (!docs.has(path)) this.sourceSnapshots.delete(path);
    void this.updateSnapshots(docs, dirty);
    this.syncReadingRails(new Set(docs.keys()), dirty);
    this.reviveReadingViews(leaves, docs);
    const live = new Set(leaves.map(leaf => leaf.view));
    if (this.lastMarkdown && !live.has(this.lastMarkdown)) this.lastMarkdown = null;
    const current = this.app.workspace.getActiveViewOfType(MarkdownView); if (current?.file) this.lastMarkdown = current;
    const boardReady = this.hasBoard();
    for (const [view, entry] of this.bubbles) if (!live.has(view) || !docs.has(view.file?.path) || view.file?.path !== entry.path) { entry.button.remove(); entry.host.classList.remove("orbit-comments-source"); this.bubbles.delete(view); }
    for (const { view } of leaves) {
      if (!docs.has(view.file?.path)) continue;
      let entry = this.bubbles.get(view);
      if (!entry) {
        const path = view.file.path, host = view.contentEl || view.containerEl;
        host.classList.add("orbit-comments-source");
        const control = kit.button(host, { label: t("Comments ({count})", { count: 0 }), icon: "message-square", onClick: () => { void this.run(() => this.openBoard(path)); } });
        control.classList.add("orbit-comments-bubble"); control.dataset.action = "open-board-comments"; entry = { path, host, button: control, counted: false }; this.bubbles.set(view, entry);
      }
      entry.button.disabled = !boardReady; entry.button.setAttribute("aria-disabled", String(!boardReady));
      entry.button.title = boardReady ? "" : t("Enable Orbit Board to see all comments.");
      if (dirty.has(entry.path)) entry.counted = false;
      this.syncBubble(view, entry, api);
    }
  }
  syncBubble(view, entry, api = this.provider()) {
    entry.button.hidden = Boolean(this.railOf(view)?.alive) || this.railShown(view);
    if (entry.button.hidden || entry.counted || !api?.comments) return;
    let count = 0;
    try { count = api.comments.query({ path: entry.path }).filter(topic => topic.kind === "document" && !topic.resolved).length; } catch { return; }
    entry.counted = true; setLabel(entry.button, t("Comments ({count})", { count }));
  }
  hasUnsavedWork() {
    if (!this.active) return false;
    const holdsText = editor => Boolean(String(editor?.getValue?.() ?? "").trim());
    for (const rail of this.rails || []) if (rail.draft && (rail.draft.busy || holdsText(rail.draft.editor))) return true;
    const open = this.popoverInstance?.current;
    if (open && (open.sender?.busy || holdsText(open.editor))) return true;
    for (const draft of this.drafts?.values() || []) if ((draft?.pendingPosts || []).some(post => post?.state === "pending" || post?.state === "failed")) return true;
    return false;
  }
  onunload() {
    this.api = undefined; this.active = false; this.popoverInstance?.close(); this.cancelViewsFrame(); clearTimeout(this.flashTimer);
    const placeFrame = this.placeFrame; this.placeFrame = null; if (typeof placeFrame === "function") placeFrame();
    this.startupAbort?.abort();
    this.draftKeeper?.dispose();
    void this.logger?.dispose().catch(() => {});
    this.app.workspace.trigger("orbit-comments:unload");
    for (const cleanup of [...(this.discussions || [])]) { try { cleanup(); } catch {} }
    this.discussions?.clear();
    for (const rail of [...(this.rails || [])]) rail.destroy();
    for (const sections of this.readingSections?.values() || []) for (const entry of sections) entry.retire?.();
    this.readingRails?.clear(); this.readingSections?.clear();
    for (const marks of [...(this.readingMarks?.values() || [])]) marks.dispose();
    this.sourceSnapshots.clear(); for (const doc of [...this.toolbars.keys()]) this.dropToolbar(doc); this.drafts.forget?.(); this.composeDrafts?.forget?.();
    for (const entry of this.bubbles.values()) { entry.button.remove(); entry.host.classList.remove("orbit-comments-source"); } this.bubbles.clear(); this.lastMarkdown = null;
    const unregister = this.unregister; this.unregister = null; this.registeredWith = null; this.service = null; this.announced = null;
    try { unregister?.(); } catch {}
    this.reattaching = null; this.railChanged();
    try { this.stopHead?.(); } catch {}
    this.stopHead = null;
    clearTimeout(this.changesTimer);
    this.changeCache?.clear();
    if (this.changesQueue) this.changesQueue.length = 0;
    this.changesInFlight = 0;
    this.disposeChangesGit();
    try { require("../../orbit-core/ui/floating").closeOverlays(this); } finally { releaseKitStyles(this); }
  }
}
module.exports = OrbitCommentsPlugin;
