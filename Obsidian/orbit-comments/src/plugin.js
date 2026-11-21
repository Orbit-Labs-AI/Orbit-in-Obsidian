"use strict";

const { Plugin, MarkdownView, MarkdownRenderChild, Notice } = require("obsidian");
const { digest, archivedPath } = require("../../orbit-collab-core/markdown");
const { normalized } = require("../../orbit-collab-core/comment-anchor");
const { documentOf } = require("../../orbit-collab-core/comment-ranges");
const { CommentsService } = require("../../orbit-collab-core/comments");
const { renderDiscussion, openDiscussion } = require("../../orbit-collab-core/discussion");
const { quoteMarkdown } = require("../../orbit-collab-core/excerpt");
const { revealInNote, flashElement } = require("../../orbit-collab-core/reveal");
const { SelectionToolbar } = require("../../orbit-collab-core/comment-selection");
const { createCommentsExtension } = require("./editor-extension");
const { trackReadingSelection, sectionTop } = require("./reading-selection");
const { readingRail } = require("./margin");
const { listChanges, movedPaths, openChanges, lastSeen, markSeen, registerChangesView } = require("../../orbit-collab-core/changes");
const { GitHistory, gitBinary, watchHead, useGitLogger } = require("../../orbit-collab-core/git-history");
const { createLogger } = require("../../orbit-collab-core/diagnostics");
const { CommentPopover } = require("./popover");
const { settingsFrom, addSettingsTab, deviceSettings, saveDeviceSettings, teamValues } = require("./settings");
const { t, language, configureI18n, registerCatalogs } = require("../../orbit-core/runtime/i18n");
const { releaseKitStyles } = require("../../orbit-core/ui/kit-styles");
const { followLayout } = require("../../orbit-collab-core/store-layout");
const kit = require("../../orbit-collab-core/ui-kit");
// Admins (Identity 0.0.9) pass the bundle's edit checks; builds of the core before 0.0.9 have no resolver to configure.
const permissions = require("../../orbit-collab-core/permissions");

// Small comment/thread UI strings from shared/decisions/board/identity/notify keys that Comments renders without
// pulling the full multi-hundred-KB catalogs of sibling plugins (`PERF-03`).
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
  require("../../orbit-core/locales/shared/common"),
  require("../../orbit-core/locales/shared/board"),
  require("../../orbit-core/locales/shared/notify"),
  require("../../orbit-core/locales/shared/ui-dialogs"),
  require("../../orbit-core/locales/shared/ui-widgets"),
  require("../../orbit-core/locales/collab/common"),
  require("../../orbit-core/locales/collab/ui-dialogs"),
  require("../../orbit-core/locales/collab/ui-widgets"),
  require("../../orbit-core/locales/collab/comments"),
  require("../../orbit-core/locales/collab/discussion"),
  require("../../orbit-core/locales/collab/changes"),
  require("../../orbit-core/locales/collab/board-links"),
  require("../../orbit-core/locales/collab/board-panels"),
  require("../../orbit-core/locales/collab/board-posts"),
  COMMENT_LOCAL_CATALOG,
]);
registerCatalogs(COMMENT_CATALOGS);
// The retired comments sidebar's view type: leaves a saved layout still holds are closed on start (R5).
const RETIRED_VIEW = "orbit-comments";
const CHANGED = "Source or identity changed. Capture the passage again.";
const FLASH_MS = 1700, SETTLE_MS = 1500;
// A note's changes are read from Git again this long after HEAD moved (a pull or Orbit Sync's own commit).
const CHANGES_DELAY = 3000;
const CHANGES_CONCURRENCY = 2;
const CHANGES_HEAD_TTL_MS = 15000;
const CHANGES_HEAD_CACHE_MAX = 128;
// Workspace, journal and comment events arrive in bursts (a save raises several): the views follow once they settle.
const VIEWS_DELAY = 80;
// How api.reveal may open a note: a new tab, a split beside the current pane, a new window, or the current pane.
const LEAVES = Object.freeze(["tab", "split", "window", "current"]);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
// A kit button's visible label (ui-kit.js keeps it in .orbit-ui-btn-label).
function setLabel(button, text) { const label = button.querySelector(".orbit-ui-btn-label"); if (label) label.textContent = text; else button.textContent = text; }
function normalizeLanguageTag(value) {
  const raw = String(value || "").trim().toLowerCase();
  if (!raw) return "";
  return raw.startsWith("zh") ? "zh-CN" : "en";
}
function obsidianLanguage(app) {
  try {
    let obsLang = "";
    try { const obsidian = require("obsidian"); obsLang = obsidian?.getLanguage?.() || ""; } catch { /* Test environment. */ }
    const lang = obsLang || globalThis?.localStorage?.getItem?.("language") || app?.vault?.getConfig?.("language") || (typeof moment === "function" ? moment.locale?.() : "");
    const resolved = normalizeLanguageTag(lang);
    if (resolved) return resolved;
  } catch { /* Restricted environment. */ }
  return "en";
}

class PassageBubble extends MarkdownRenderChild {
  constructor(container, plugin, path, info) { super(container); this.plugin = plugin; this.path = path; this.info = info; this.file = plugin.app.vault.getAbstractFileByPath?.(path); }
  onload() {
    // A small kit icon button in the section's top right corner, outside the flow (the section is its containing
    // block), so the blocks that follow keep their place; CSS reveals it while its section is hovered or focused.
    this.containerEl.classList.add("orbit-comments-section");
    this.control = kit.iconButton(this.containerEl, { icon: "message-square-plus", label: t("Comment on this passage"), size: "small",
      onClick: () => { void this.plugin.run(() => this.plugin.capturePassage(this.path, this.info, this.containerEl, this.file)); } });
    this.control.classList.add("orbit-comments-passage");
    this.entry = { el: this.containerEl, info: this.info, path: this.path };
    this.plugin.addSection?.(this.entry);
    if (this.containerEl.ownerDocument.defaultView) trackReadingSelection(this.containerEl, this.plugin, this.path, this.info, this, this.file);
  }
  onunload() { this.control?.remove(); this.containerEl.classList.remove("orbit-comments-section"); this.plugin.removeSection?.(this.entry); }
}
class OrbitCommentsPlugin extends Plugin {
  async onload() {
    this.logger = createLogger(this.app, { plugin: this.manifest?.id || "orbit-comments", build: this.manifest?.version }); useGitLogger(this.logger);
    this.active = true; this.bubbles = new Map(); this.sourceSnapshots = new Map(); this.toolbars = new Map(); this.drafts = new Map(); this.composeDrafts = new Map();
    this.discussions = new Set(); this.rails = new Set(); this.readingRails = new Map(); this.readingSections = new Map(); this.sectionMemo = new WeakMap(); this.revivedViews = new WeakMap();
    // The floating composer or thread when the margin cannot show one; a thread waiting for its new passage (the
    // re-select tool, also used to attach a lost thread again).
    this.popover = new CommentPopover(this); this.reattaching = null;
    this.settings = { ...settingsFrom(null), ...deviceSettings(this.app, null) };
    if (typeof permissions.configurePermissions === "function") permissions.configurePermissions({ isAdmin: login => { try { return this.app.plugins?.plugins?.["orbit-identity"]?.api?.isAdmin?.(login) === true; } catch { return false; } } });
    registerCatalogs(COMMENT_CATALOGS);
    configureI18n({ language: () => normalizeLanguageTag(this.app.plugins?.plugins?.["orbit-identity"]?.settings?.language) || obsidianLanguage(this.app) });
    // Anchor hints live in the store layout's anchors folder: after a switch they are read again from there.
    await followLayout(this, () => { const hints = this.service?.hints; if (hints && !hints.disposed) { hints.reset?.(); void hints.load(); } });
    try { if (typeof this.loadData === "function") { const data = await this.loadData(); this.settings = { ...settingsFrom(data), ...deviceSettings(this.app, data) }; } } catch { /* Unreadable local data keeps the defaults. */ }
    if (!this.active) return;
    this.registerEditorExtension(createCommentsExtension(this));
    // The changes view (a tab) is shared by the plugins that bundle changes.js: whichever loads first registers it.
    registerChangesView(this);
    this.settingsTab = addSettingsTab(this);
    // Orbit Sync's role or policy changed: an open settings tab shows whether the team manages these settings.
    if (typeof this.registerEvent === "function" && typeof this.app.workspace?.on === "function") this.registerEvent(this.app.workspace.on("orbit-sync:team-settings", () => {
      if (this.settingsTab?.containerEl?.isConnected) this.settingsTab.display();
    }));
    this.addCommand({ id: "comment-document", name: t("Comment on active document"), callback: () => { void this.run(() => this.captureActive(false)); } });
    this.addCommand({ id: "comment-selection", name: t("Comment on selected source text"), hotkeys: [{ modifiers: ["Mod", "Shift"], key: "m" }], callback: () => {
      const doc = this.activeMarkdown()?.contentEl?.ownerDocument, toolbar = this.toolbars.get(doc);
      if (toolbar?.snapshot) toolbar.activate(); else void this.run(() => this.captureActive(true));
    } });
    // Opens the margin and moves focus into it, or folds it again from inside; a pane too narrow for it shows the thread
    // at the cursor in a popover. It never changes settings (they may be the team's): with the margin turned off it says so.
    this.addCommand({ id: "toggle-margin", name: t("Show comments in the margin"), callback: () => {
      const view = this.activeMarkdown(), rail = view && this.railOf(view);
      if (rail) rail.toggle(); else if (!this.settings.margin) new Notice(t("Comments in the margin are turned off in the Orbit Comments settings."));
    } });
    this.registerEvent(this.app.workspace.on("editor-menu", (menu, editor, view) => {
      if (archivedPath(view?.file?.path, this.app)) return; // Archived notes take no new comments.
      menu.addItem(item => item.setTitle(t("Comment on selected source text")).setIcon("message-square-plus").onClick(() => { void this.run(() => this.captureEditor(editor, view)); }));
    }));
    // Identity (re)loads announce themselves; register the provider before the views refresh.
    for (const event of ["orbit-identity:loaded", "orbit-identity:changed"]) this.registerEvent(this.app.workspace.on(event, () => this.ensureProvider()));
    for (const event of ["layout-change", "active-leaf-change", "file-open", "orbit-comments:changed", "orbit-collab:changed", "orbit-identity:changed", "orbit-workspace:changed"]) this.registerEvent(this.app.workspace.on(event, () => this.scheduleBubbles()));
    // A popout window closed: its selection pill and Reading controller go with it.
    this.registerEvent(this.app.workspace.on("window-close", (_win, window) => this.windowClosed(window?.document)));
    this.registerMarkdownPostProcessor((el, context) => {
      if (el.closest?.(".orbit-discussion, .orbit-live-editor, .orbit-comment-render, .orbit-comment-panel, .orbit-comments-popover, .orbit-comments-margin, .orbit-board-rich")) return;
      const info = context.getSectionInfo(el);
      if (!info || !documentOf(this.provider()?.comments, context.sourcePath)) return;
      context.addChild(new PassageBubble(el, this, context.sourcePath, { text: info.text, lineStart: info.lineStart, lineEnd: info.lineEnd }));
    });
    const comments = () => this.requireProvider().comments;
    // `open` keeps working for older callers; it never opens a sidebar (there is none).
    this.api = Object.freeze({ version: 1, open: options => { this.ensureProvider(); return this.open(options); },
      query: filters => comments().query(filters), topics: filters => comments().query(filters),
      renderDiscussion: (parent, options) => this.renderDiscussion(parent, options), openDiscussion: options => this.openDiscussion(options),
      capture: request => comments().capture(request), add: request => comments().add(request),
      edit: (id, patch, options) => comments().edit(id, patch, options),
      // Deletes your own comment with its replies and reactions from every view; restorable (see Identity's restore).
      remove: (id, options) => comments().remove(id, options),
      // Opens the note at a thread's passage, flashes it and opens its margin card: reveal({ topicId, commentId, leaf }) (a
      // topic ID string still works) → { ok, status: "attached" | "moved" | "detached" }. `leaf` is "tab", "split",
      // "window" or "current"; without it a pane that shows the note, else the most recent one, is used.
      reveal: request => { this.ensureProvider(); return this.reveal(request); },
      // Display Markdown of the thread's current passage.
      displayQuote: topicId => comments().displayQuote(topicId),
      resolve: (id, resolved, options) => comments().resolve(id, resolved, options),
      reattach: (id, anchor, options) => comments().reattach(id, anchor, options),
      // The re-select tool: changeRange(topicId, capturedAnchor) moves a thread to a new passage (owner or admin: journal anchor;
      // anyone else who may edit the note: a "selected" position hint). Silent. startRangeChange(topicId) starts it in
      // the open note: the next selection's toolbar action becomes "Use as the new range".
      changeRange: async (id, anchor, options) => { const result = await comments().changeRange(id, anchor, options); this.forgetCommentRange?.(id); return result; },
      canChangeRange: id => { try { return Boolean(this.provider()?.comments?.canChangeRange?.(id)); } catch { return false; } },
      startRangeChange: id => this.startRangeChange(id),
      react: (id, value, options) => comments().react(id, value, options),
      reactions: id => comments().reactions(id) });
    this.ensureProvider();
    this.app.workspace.onLayoutReady(() => {
      if (!this.active) return; this.layoutReady = true; this.retireSidebar(); this.ensureProvider(); this.announce(); this.updateBubbles();
      // HEAD moved: the notes on screen may have new changes by other members.
      const root = this.app.vault.adapter?.getBasePath?.();
      if (root) {
        try { this.stopHead = watchHead({ root, onChange: () => this.changesMoved() }); } catch { this.stopHead = null; }
        void movedPaths(this.app, null).then(({ head }) => { if (this.active && !this.changesHead) this.changesHead = head; }, () => {});
      }
    });
    // A note no longer shown on any leaf ends its visit: the next open compares against this look.
    this.registerEvent(this.app.workspace.on("layout-change", () => this.endVisits()));
  }
  // ----- Changes by other members (changes.js): the margin's changes button and the diff view -----
  async changesGit() {
    if (!this.active) return null;
    const root = this.app?.vault?.adapter?.getBasePath?.();
    if (typeof root !== "string" || !root) { this.disposeChangesGit(); return null; }
    if (this._changesGitPool && this._changesGitPool.root === root && !this._changesGitPool.disposed) {
      return this._changesGitPool.promise;
    }
    this.disposeChangesGit();
    const pool = { root, disposed: false, instance: null, promise: null };
    pool.promise = (async () => {
      const gitPath = await gitBinary(this.app);
      if (!this.active || pool.disposed || this._changesGitPool !== pool) return null;
      const git = new GitHistory({ root, gitPath, logger: this.logger });
      if (!this.active || pool.disposed || this._changesGitPool !== pool) {
        try { git.dispose(); } catch { /* Already closed. */ }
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
    try { pool.instance?.dispose?.(); } catch { /* Already closed. */ }
    pool.instance = null;
  }
  getCachedHeadChanges(path, head) {
    const cache = this.changeHeadCache;
    if (!cache || !head) return null;
    const key = `${path}\0${head}`;
    const hit = cache.get(key);
    if (!hit) return null;
    if (Date.now() - hit.at >= CHANGES_HEAD_TTL_MS) { cache.delete(key); return null; }
    cache.delete(key);
    cache.set(key, hit);
    return hit.value;
  }
  setCachedHeadChanges(path, head, all) {
    if (!this.active || !head || !Array.isArray(all)) return;
    const cache = (this.changeHeadCache ||= new Map());
    const key = `${path}\0${head}`;
    cache.delete(key);
    while (cache.size >= CHANGES_HEAD_CACHE_MAX) {
      const oldest = cache.keys().next().value;
      if (oldest === undefined) break;
      cache.delete(oldest);
    }
    cache.set(key, { value: all, at: Date.now() });
  }
  async runQueuedChange(path) {
    const git = await this.changesGit();
    let head = "";
    if (git) {
      try { head = (await git.head()) || ""; } catch { head = ""; }
    }
    if (!this.active) return null;
    const cached = head ? this.getCachedHeadChanges(path, head) : null;
    if (cached) return cached;
    const all = await listChanges(this.app, path, git ? { git } : undefined);
    if (!this.active) return null;
    if (head && Array.isArray(all) && !this._changesGitPool?.disposed) {
      this.setCachedHeadChanges(path, head, all);
    }
    return all;
  }
  drainChangesQueue() {
    const queue = this.changesQueue;
    if (!queue?.length) return;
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
  // The cached changes of a note ({ others, all }), or null until Git was read; reading starts here when needed. A stale
  // entry (HEAD moved) keeps answering while it is read again, so the button does not flicker.
  changesOf(path) {
    if (!this.active || typeof path !== "string" || !/\.md$/i.test(path) || archivedPath(path, this.app)) return null;
    const cache = (this.changeCache ||= new Map()), entry = cache.get(path) || {}, actor = this.provider()?.getActor?.() || "";
    // Other members' changes, by the current identity (it may load after the first read).
    const answer = value => (value ? { all: value.all, others: actor ? value.all.filter(change => change.editor && change.editor !== actor) : [] } : null);
    if ((entry.value && !entry.stale) || entry.loading) return answer(entry.value);
    const token = {}; cache.set(path, { ...entry, loading: token });
    const settle = value => {
      if (!this.active || cache.get(path)?.loading !== token) return;
      cache.set(path, { value, stale: false, loading: null });
      this.changesShown(path);
      // A note shown in Reading view without comments gets its rail once Git says others changed it.
      if (value?.all?.length && !this.readingRailFor(path)) this.syncReadingRails();
    };
    (this.changesQueue ||= []).push({ path, token, entry, settle });
    this.drainChangesQueue();
    return answer(entry.value);
  }
  readingRailFor(path) { for (const [view, rail] of this.readingRails || []) if (rail.alive && view.file?.path === path) return rail; return null; }
  changesShown(path) { for (const rail of this.rails || []) if (rail.alive && rail.path === path) { rail.syncChanges(path); rail.applyState(); rail.place(); } }
  changesMoved() {
    if (!this.active) return;
    this._changesGitPool?.instance?.invalidateCache?.();
    clearTimeout(this.changesTimer);
    this.changesTimer = setTimeout(() => { void this.changesRefresh(); }, CHANGES_DELAY);
  }
  // One diff of the paths HEAD's move touched decides which cached notes are read again: those shown now at once (their
  // old answer stays meanwhile), others when they show. Without a known previous HEAD every note counts as touched.
  async changesRefresh() {
    if (!this.active) return;
    let moved = { head: null, paths: null };
    try { moved = await movedPaths(this.app, this.changesHead); } catch { /* Every note counts as touched. */ }
    if (!this.active) return;
    if (moved.head) this.changesHead = moved.head;
    const touched = path => !moved.paths || moved.paths.has(path) || (this.changeCache?.get(path)?.value?.all || []).some(change => moved.paths.has(change.oldPath));
    const shown = new Set([...(this.rails || [])].filter(rail => rail.alive && rail.path).map(rail => rail.path)), cache = this.changeCache || new Map();
    for (const [path, entry] of [...cache]) {
      if (!touched(path)) continue;
      if (shown.has(path)) cache.set(path, { ...entry, stale: true, loading: null }); else cache.delete(path);
    }
    for (const path of shown) if (cache.get(path)?.stale) this.changesOf(path);
  }
  // What counts as seen on this visit: the member's last look before the note was opened. Opening a note is a look, so
  // the next visit starts from now; the dot stays for this visit until the diff view opens.
  changesSince(path) {
    const visits = (this.visits ||= new Map());
    if (!visits.has(path)) {
      const actor = this.provider()?.getActor?.() || "";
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
    const since = this.changesSince(path);
    await openChanges(this.app, path, { since, onSeen: () => { this.visits?.set(path, Date.now()); this.changesShown(path); } });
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
  activeMarkdown() { return this.app.workspace?.getActiveViewOfType?.(MarkdownView) || this.lastMarkdown; }
  // Errors of explicit actions show in a popover's own error line when they come from it; otherwise a short notice.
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
    if (!this.toolbars.get(doc) || this.toolbars.get(doc).disposed) this.toolbars.set(doc, new SelectionToolbar(doc, this));
    return this.toolbars.get(doc);
  }
  windowClosed(doc) {
    if (!doc) return;
    this.readingMarks?.get(doc)?.dispose();
    this.toolbars.get(doc)?.dispose(); this.toolbars.delete(doc);
  }
  // Older callers: a topic opens like reveal(); a path opens that note and its margin. Never a sidebar.
  async open({ path = "", topicId = "", commentId = "", focus = true } = {}) {
    if (!this.active) throw new Error("Orbit Comments is disabled.");
    if (topicId || commentId) return this.reveal({ topicId, commentId });
    if (!path) throw new Error("Open a Markdown document first.");
    await revealInNote(this.app, { path, flash: false }, { focus });
    return { ok: true, status: "attached" };
  }
  // The navigation target of comment threads (R1b): opens the note at the thread's passage, flashes its underline,
  // opens its margin card (or, without a margin, a popover) and flashes `commentId` there. A passage that moved is
  // found again by content; one that is gone opens the note where it was last seen. Resolves { ok, status }.
  async reveal(request = {}) {
    if (!this.active) throw new Error("Orbit Comments is disabled.");
    const { topicId: given = "", commentId = "", leaf = "" } = typeof request === "string" ? { topicId: request } : request || {};
    if (leaf && !LEAVES.includes(leaf)) throw new Error("Choose where to open the note: tab, split, window or current.");
    const api = this.requireProvider();
    const topicId = given || api.get("comment", commentId)?.values.documentId || "";
    const root = topicId ? api.get("comment", topicId) : null;
    if (!root || root.values.documentId !== topicId || root.values.parentId) throw new Error("Document thread is unavailable.");
    await api.comments.refresh();
    let location = api.comments.location(topicId);
    if (location.status === "pending") { await api.comments.refresh({ scan: true }); location = api.comments.location(topicId); }
    const anchor = root.values.anchor, whole = anchor.kind === "document", path = location.path || anchor.path;
    const attached = !whole && location.status === "attached";
    const status = whole || (attached && location.exact) ? "attached" : attached ? "moved" : "detached";
    const target = whole ? { path, flash: false } : attached ? { path, from: location.from, to: location.to, quote: location.quote, line: location.line, flash: false }
      : { path, line: Number.isInteger(location.lastLine) ? location.lastLine : undefined, quote: anchor.quote, flash: true };
    await this.openAt(target, leaf);
    await this.focusThread(topicId, { path, commentId, flash: attached });
    return { ok: true, status };
  }
  // revealInNote opens the note in a pane that shows it or the most recent one (a new tab when `newLeaf`). A split or a
  // new window is opened here first; revealInNote then lands on the passage in the pane that is now active.
  async openAt(target, leaf) {
    if (leaf === "split" || leaf === "window") {
      const file = this.app.vault.getAbstractFileByPath(target.path);
      if (!file || file.children !== undefined) throw new Error("Document thread is unavailable.");
      const pane = this.app.workspace.getLeaf(leaf);
      await pane.openFile(file, { active: true, eState: Number.isInteger(target.line) ? { line: target.line } : undefined });
      try { this.app.workspace.setActiveLeaf(pane, { focus: true }); } catch { /* Older host signature. */ }
      return;
    }
    if (leaf === "current") {
      const current = this.app.workspace.getMostRecentLeaf?.(), file = this.app.vault.getAbstractFileByPath(target.path);
      if (current && file && current.view?.file !== file) await current.openFile(file, { active: true });
    }
    await revealInNote(this.app, target, { focus: true, newLeaf: leaf === "tab" });
  }
  // Once the note shows the thread (its editor or Reading view settles within about a second): flash the passage and
  // expand its margin card, or show the thread in a popover when no margin can.
  async focusThread(topicId, { path = "", commentId = "", flash = true } = {}) {
    const started = Date.now();
    let rail = null;
    while (this.active && Date.now() - started < SETTLE_MS) {
      const view = this.app.workspace.getActiveViewOfType(MarkdownView);
      rail = view?.file?.path === path ? this.railOf(view) : null;
      if (rail?.cards.has(topicId) || (rail && !rail.shown) || (view?.file?.path === path && !this.settings.margin)) break;
      await wait(60);
    }
    if (!this.active) return;
    if (flash) this.flashThread(topicId);
    if (rail?.shown && rail.cards.has(topicId) && rail.activate(topicId)) {
      if (commentId) setTimeout(() => { const card = rail.cards.get(topicId); if (card?.expanded) this.flashComment(card.thread, commentId, card.discussion); }, 260);
      return;
    }
    this.showThread(topicId, { commentId, anchor: this.underlineAnchor(topicId) });
  }
  // A comment row inside a rendered thread: scrolled into view and flashed; the whole thread when rows carry no ID.
  flashComment(container, commentId, discussion = null) {
    if (!container || !commentId) return;
    if (typeof discussion?.showComment === "function") { try { if (discussion.showComment(commentId) !== false) return; } catch { /* Fall back below. */ } }
    const row = [...container.querySelectorAll?.("[data-comment-id]") || []].find(el => el.dataset.commentId === commentId);
    flashElement(row || container, { block: "nearest" });
  }
  // Where a popover for a thread points: its underline in the active note, else the note's text.
  underlineAnchor(topicId) {
    const view = this.app.workspace.getActiveViewOfType(MarkdownView);
    const anchor = () => {
      const mark = [...view?.contentEl?.querySelectorAll?.(".orbit-comment-underline, .orbit-comment-point, .orbit-comment-reading-line") || [], ...view?.containerEl?.ownerDocument?.querySelectorAll?.(".orbit-comment-reading-line") || []]
        .find(el => el.isConnected && (el.dataset.orbitTopics || "").split(" ").includes(topicId));
      return (mark || view?.contentEl)?.getBoundingClientRect?.() || null;
    };
    anchor.ownerDocument = view?.contentEl?.ownerDocument;
    return anchor;
  }
  // The thread in a popover beside its passage (no margin, a narrow pane, or the margin turned off).
  showThread(topicId, { anchor = null, commentId = "" } = {}) {
    if (!this.active) throw new Error("Orbit Comments is disabled.");
    const element = anchor?.ownerDocument && typeof anchor.getBoundingClientRect === "function" ? anchor : null;
    const fresh = element ? this.underlineAnchor(topicId) : null;
    // Underlines redraw while the note changes: follow the current one, falling back to the clicked element.
    const target = element ? Object.assign(() => (element.isConnected ? element.getBoundingClientRect() : fresh()), { ownerDocument: element.ownerDocument }) : anchor || this.underlineAnchor(topicId);
    return this.popover.thread(topicId, { anchor: target, commentId });
  }
  flashThread(topicId) {
    if (!this.active || !topicId) return;
    this.flashing = { id: topicId, until: Date.now() + FLASH_MS };
    this.flashCommentEditors?.(topicId);
    // Reading view: the overlay bars of that thread (redraws while flashing keep the mark, see reading-selection).
    const docs = new Set(this.app.workspace.getLeavesOfType?.("markdown").map(leaf => leaf.view?.containerEl?.ownerDocument).filter(Boolean));
    for (const doc of docs) for (const line of doc.body?.querySelectorAll?.(".orbit-comment-reading-line") || []) {
      if ((line.dataset.orbitTopics || "").split(" ").includes(topicId)) line.classList.add("is-flash");
    }
  }
  // Display Markdown of a captured passage: from the saved text it was captured in when this device has it, so a passage
  // inside a math or code block keeps its delimiters (R7); else from the stored quote.
  passageMarkdown(anchor) {
    if (anchor?.kind !== "range") return "";
    const snapshot = this.sourceSnapshots.get(anchor.path);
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
      if (!doc || view?.getMode?.() !== "preview") continue;
      const sections = this.readingSections?.get(path);
      const hasSection = sections && [...sections].some(entry => entry.el?.isConnected !== false && (!view.contentEl || view.contentEl.contains?.(entry.el)));
      if (hasSection) { this.revivedViews?.set(view, doc.documentHash); continue; }
      if (this.revivedViews?.get(view) === doc.documentHash) continue;
      this.revivedViews?.set(view, doc.documentHash);
      try { view.previewMode?.rerender?.(true); } catch { /* Host rerender unavailable. */ }
    }
  }
  // Every thread of a note lives in Board's Posts, grouped by document (R5).
  async openBoard(path) {
    const board = this.app.plugins?.plugins?.["orbit-board"]?.api;
    if (board?.version !== 1 || typeof board.openPosts !== "function") throw new Error("Enable Orbit Board to see all comments.");
    return board.openPosts({ text: path || "", path: path || "" });
  }
  // The re-select tool (R7): the next passage selected in the thread's note becomes its range. Calling it again for the
  // same thread cancels. Offered on the thread's note in the margin, its popover and, while a thread is active, the
  // selection toolbar; a lost thread offers it to attach its passage again.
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
    this.popover?.refreshRange?.();
    for (const toolbar of this.toolbars.values()) if (toolbar.snapshot) toolbar.show(toolbar.snapshot);
  }
  // The toolbar's main action while a thread waits for its new passage (only on that thread's note).
  selectionLabel(snapshot = null) { return this.reattaching && (!snapshot?.path || snapshot.path === this.reattaching.path) ? "Use as the new range" : ""; }
  // A second toolbar action while a thread of the selection's note is open (its margin note, its popover, or the
  // underline under the cursor): move that thread to the selection.
  selectionExtra(snapshot = null) {
    if (this.reattaching || !snapshot?.path || snapshot.refused) return null;
    const id = this.activeThread(snapshot.path);
    return id ? { label: "Change range", activate: () => { this.reattaching = { id, path: snapshot.path }; } } : null;
  }
  activeThread(path) {
    const api = this.provider(), able = id => Boolean(id) && Boolean(api?.comments.canChangeRange?.(id)) && api.comments.location(id)?.path === path;
    if (able(this.popover?.topicId)) return this.popover.topicId;
    for (const rail of this.rails || []) if (rail.alive && rail.path === path) for (const id of [rail.activeId, rail.cursorTopic]) if (able(id)) return id;
    return "";
  }
  // The one guarded append for a captured anchor, shared by margin draft notes and the popover composer.
  async postCapture(capture, text, reattachId = "") {
    const api = this.provider();
    if (!this.active || !capture || api !== capture.api || api?.getActor() !== capture.actor) throw new Error("Identity or view changed. Recapture the passage; your text is kept.");
    if (!reattachId && !String(text || "").trim()) throw new Error("Enter a comment first.");
    if (reattachId) return api.comments.changeRange(reattachId, capture.anchor);
    return api.comments.add({ topicKind: "document", anchor: capture.anchor, text, expectedSourceHash: capture.anchor.documentHash, expectedTopicHeads: [] });
  }
  // A visible margin takes the new comment as a draft note; otherwise a popover beside the selection does. A pending
  // reattach takes the passage directly (the selection and its click are the confirmation).
  async stageCapture(anchor, api, actor, { view = null, kind = "editor", element = null, ref = null, geometry = null } = {}) {
    const reattach = this.reattaching;
    if (reattach && reattach.path === anchor.path) {
      if (anchor.kind !== "range") throw new Error("Select the new passage first.");
      this.reattaching = null;
      try { await this.postCapture({ anchor, api, actor }, "", reattach.id); }
      finally { this.rangeChanged(); }
      // Editors drop the range they followed for this thread, so no hint of the old passage is written after the choice.
      this.forgetCommentRange?.(reattach.id);
      await api.comments.refresh();
      return this.reveal({ topicId: reattach.id });
    }
    for (const rail of this.rails || []) {
      if (!rail.shown || rail.adapter.kind !== kind || !(element ? rail.contains(element) : rail.adapter.source() === view)) continue;
      if (rail.compose({ anchor, api, actor }, ref)) return rail;
    }
    return this.popover.compose({ anchor, api, actor }, geometry || element || view?.contentEl || null);
  }
  // The retired comments sidebar: close any leaf a saved layout still holds, so no empty pane remains.
  retireSidebar() {
    try { this.app.workspace.detachLeavesOfType?.(RETIRED_VIEW); } catch { /* Nothing to close. */ }
    try {
      const stale = [];
      this.app.workspace.iterateAllLeaves?.(leaf => { if (leaf.view?.getViewType?.() === RETIRED_VIEW || leaf.getViewState?.()?.type === RETIRED_VIEW) stale.push(leaf); });
      for (const leaf of stale) leaf.detach();
    } catch { /* The layout keeps an inert pane until closed by hand. */ }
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
    if (!documentOf(api.comments, path)) throw new Error("Save and reindex the document before capturing a comment.");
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
    const anchor = await api.comments.capture({ path, expectedHash: documentOf(api.comments, path)?.documentHash });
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
  // Reading views get a rail on comment documents and on any other note that other members changed (its changes button);
  // editing views have one on every note.
  // Only rails of `dirty` notes (all when null) take a data refresh; new rails always do.
  syncReadingRails(allowed = this.readingAllowed || new Set(), dirty = null) {
    this.readingAllowed = allowed;
    const wanted = new Set();
    if (this.active && this.settings.margin) for (const { view } of this.app.workspace.getLeavesOfType("markdown")) {
      const path = view?.file?.path;
      if (view?.getMode?.() !== "preview" || !(allowed.has(path) || this.changesOf(path)?.others?.length)) continue;
      const scroller = view.contentEl?.querySelector?.(".markdown-reading-view .markdown-preview-view, .markdown-preview-view");
      if (!scroller) continue;
      wanted.add(view);
      let rail = this.readingRails.get(view);
      if (rail && (!rail.alive || rail.adapter.scroller !== scroller)) { rail.destroy(); rail = null; }
      if (!rail) { rail = readingRail(this, view, scroller); this.readingRails.set(view, rail); rail.requestSync(); }
      else if (!dirty || dirty.has(path)) rail.requestSync();
    }
    for (const [view, rail] of this.readingRails) if (!wanted.has(view)) { rail.destroy(); this.readingRails.delete(view); }
  }
  // The paths a note had (its own first): packed threads keep the path they were captured at, so a renamed or moved
  // note also counts and loads those of its earlier paths (Identity's moves).
  pathsOf(path) {
    let earlier = [];
    try { earlier = this.provider()?.moves?.history?.(path) || []; } catch { earlier = []; }
    return [...new Set([path, ...earlier.map(move => move?.from).filter(item => typeof item === "string" && item)])];
  }
  // Packed (settled) resolved threads whose root is anchored at `path` or one of its earlier paths, from Identity's
  // storage tiers (index facts only, nothing loaded): 0 without them.
  coldThreads(path) {
    try {
      const api = this.provider();
      return path && typeof api?.coldTopics === "function" ? this.pathsOf(path).reduce((sum, item) => sum + (Number(api.coldTopics({ kind: "thread", path: item })?.count) || 0), 0) : 0;
    } catch { return 0; }
  }
  // Loads them for this session (until restart); resolves with how many loaded, and rejects with the pack problem.
  async thawThreads(path) {
    const api = this.requireProvider();
    if (!path || typeof api.thaw !== "function") return 0;
    let loaded = 0;
    for (const item of this.pathsOf(path)) loaded += Number(await api.thaw({ kind: "thread", path: item })) || 0;
    return loaded;
  }
  // The margin of a Markdown view in its current mode, if it has one.
  railOf(view) {
    const kind = view?.getMode?.() === "preview" ? "reading" : "editor";
    for (const rail of this.rails || []) if (rail.alive && rail.adapter.kind === kind && rail.adapter.source() === view) return rail;
    return null;
  }
  // With a visible margin its header (or, folded, its count chip) replaces the floating bubble; compact or no margin
  // keeps the bubble.
  railShown(view) { return Boolean(this.railOf(view)?.shown); }
  syncBubbles() { if (this.active) for (const [view, entry] of this.bubbles) entry.button.hidden = this.railShown(view); }
  // Team settings go to data.json, which Orbit Sync may share; showResolved is this device's own choice (local storage),
  // so the margin's Unresolved/All switch never writes a team setting.
  async updateSettings(patch) {
    this.settings = { ...settingsFrom({ ...this.settings, ...patch }), ...saveDeviceSettings(this.app, { ...this.settings, ...patch }) };
    this.applySettings();
    if (Object.keys(patch).every(key => !Object.hasOwn(teamValues(this.settings), key))) return this.saving;
    // Saves run in order and always write the newest values.
    this.saving = (this.saving || Promise.resolve()).then(() => this.active && typeof this.saveData === "function" ? this.saveData(teamValues(this.settings)) : undefined)
      .catch(() => { if (this.active) new Notice(t("{field}: {value}", { field: t("Document comments"), value: t("Comments settings were not saved.") })); });
    return this.saving;
  }
  // Obsidian calls this when data.json changed on disk, such as Orbit Sync applying the team settings: the margin follows
  // at once and an open settings tab shows the new values. Unreadable data keeps the current settings.
  async onExternalSettingsChange() {
    if (!this.active || typeof this.loadData !== "function") return;
    let next;
    try { const data = await this.loadData(); next = { ...settingsFrom(data), ...deviceSettings(this.app, data) }; } catch { return; }
    if (!this.active || JSON.stringify(next) === JSON.stringify(this.settings)) return;
    this.settings = next;
    this.applySettings();
    if (this.settingsTab?.containerEl?.isConnected) this.settingsTab.display();
  }
  applySettings() {
    if (!this.active) return;
    for (const rail of this.rails) { rail.requestSync(); rail.schedule(); }
    this.refreshCommentEditors?.(); this.updateBubbles();
  }
  // Snapshots of the saved text of the notes shown, for proving editor ranges and mapping Reading sections. A note is
  // read only when its saved text changed since its snapshot; `dirty` notes then refresh their editors and margins.
  async updateSnapshots(docs, dirty) {
    const token = this.snapshotToken = {}, api = this.provider(), next = new Map();
    for (const { view } of this.app.workspace.getLeavesOfType("markdown")) {
      const file = view.file, path = file?.path, doc = docs.get(path); if (!doc || next.has(path)) continue;
      const old = this.sourceSnapshots.get(path);
      if (old?.file === file && old.hash === doc.documentHash) { next.set(path, old); continue; }
      try {
        const raw = await this.app.vault.read(file);
        if (this.active && this.provider() === api && view.file === file && file.path === path && this.app.vault.getAbstractFileByPath(path) === file && digest(raw) === doc.documentHash) {
          next.set(path, { file, hash: doc.documentHash, text: normalized(raw) });
        }
      } catch { /* Unavailable source has no selection marks. */ }
    }
    if (this.active && this.snapshotToken === token && this.provider() === api) {
      this.sourceSnapshots = next; this.refreshCommentEditors?.(dirty);
      for (const refresh of this.readingRefresh || []) refresh();
      for (const rail of this.rails) if (rail.adapter.kind === "reading" && dirty.has(rail.path)) rail.place();
    }
  }
  scheduleBubbles() {
    if (!this.active) return;
    clearTimeout(this.viewsTimer);
    this.viewsTimer = setTimeout(() => { this.viewsTimer = null; this.updateBubbles(); }, VIEWS_DELAY);
  }
  // The notes on screen follow comment, journal, identity and workspace changes. Only notes whose saved text changed are
  // refreshed, unless something every note shows changed (comments, their places, people, settings). While Identity
  // reports a passing problem everything stays as it is.
  updateBubbles() {
    if (!this.active) return;
    clearTimeout(this.viewsTimer); this.viewsTimer = null;
    const api = this.provider(), comments = api?.comments;
    if (comments && typeof comments.healthy === "function" && !comments.healthy()) return;
    const leaves = this.app.workspace?.getLeavesOfType?.("markdown") || [], docs = new Map();
    for (const { view } of leaves) { const path = view?.file?.path; if (path && !docs.has(path)) { const doc = documentOf(comments, path); if (doc) docs.set(path, doc); } }
    let members = [];
    try { members = (api?.getMembers?.() || []).map(member => [member?.id, member?.label]); } catch { members = []; }
    let shared = "";
    try { shared = JSON.stringify([Boolean(api), comments?.index?.().signature ?? api?.journalRevision?.() ?? null, comments?.locationsVersion ?? null, api?.getActor?.() || "", api?.admins?.() || [], members, this.settings, language()]); }
    catch { shared = String(Math.random()); }
    const dirty = new Set(), keys = new Map();
    for (const [path, doc] of docs) { keys.set(path, doc.documentHash); if (shared !== this.sharedKey || this.pathKeys?.get(path) !== doc.documentHash) dirty.add(path); }
    this.sharedKey = shared; this.pathKeys = keys;
    for (const path of this.sourceSnapshots.keys()) if (!docs.has(path)) this.sourceSnapshots.delete(path);
    void this.updateSnapshots(docs, dirty);
    this.syncReadingRails(new Set(docs.keys()), dirty);
    this.reviveReadingViews(leaves, docs);
    const live = new Set(leaves.map(leaf => leaf.view));
    const current = this.app.workspace.getActiveViewOfType(MarkdownView); if (current?.file) this.lastMarkdown = current;
    const boardReady = this.hasBoard();
    for (const [view, entry] of this.bubbles) if (!live.has(view) || !docs.has(view.file?.path) || view.file?.path !== entry.path) { entry.button.remove(); entry.host.classList.remove("orbit-comments-source"); this.bubbles.delete(view); }
    for (const { view } of leaves) {
      if (!docs.has(view.file?.path)) continue;
      let entry = this.bubbles.get(view);
      if (!entry) {
        const path = view.file.path, host = view.contentEl || view.containerEl;
        host.classList.add("orbit-comments-source");
        // Without a margin, the note's threads are listed in Board's Posts.
        // A kit button floating at the note's top right (secondary, with the comment icon and the count).
        const control = kit.button(host, { label: t("Comments ({count})", { count: 0 }), icon: "message-square", onClick: () => { void this.run(() => this.openBoard(path)); } });
        control.classList.add("orbit-comments-bubble"); entry = { path, host, button: control, counted: false }; this.bubbles.set(view, entry);
      }
      entry.button.disabled = !boardReady; entry.button.setAttribute("aria-disabled", String(!boardReady));
      entry.button.title = boardReady ? "" : t("Enable Orbit Board to see all comments.");
      if (!entry.counted || dirty.has(entry.path)) {
        const count = api.comments.query({ path: entry.path }).filter(topic => topic.kind === "document" && !topic.resolved).length;
        entry.counted = true; setLabel(entry.button, t("Comments ({count})", { count }));
      }
      entry.button.hidden = this.railShown(view);
    }
  }
  onunload() {
    // Consumers lose the API first and re-render without comment controls; then every tracked thread,
    // margin and bubble is removed, and only then the provider leaves Identity's slot.
    this.api = undefined; this.active = false; this.popover?.close(); clearTimeout(this.viewsTimer);
    void this.logger?.dispose().catch(() => {});
    this.app.workspace.trigger("orbit-comments:unload");
    for (const cleanup of [...(this.discussions || [])]) { try { cleanup(); } catch { /* Its owner already removed it. */ } }
    this.discussions?.clear();
    for (const rail of [...(this.rails || [])]) rail.destroy();
    this.readingRails?.clear(); this.readingSections?.clear(); this.orbitDiscussion?.();
    for (const marks of [...(this.readingMarks?.values() || [])]) marks.dispose();
    this.sourceSnapshots.clear(); for (const toolbar of this.toolbars.values()) toolbar.dispose(); this.toolbars.clear(); this.drafts.clear(); this.composeDrafts?.clear();
    for (const entry of this.bubbles.values()) { entry.button.remove(); entry.host.classList.remove("orbit-comments-source"); } this.bubbles.clear(); this.lastMarkdown = null;
    const unregister = this.unregister; this.unregister = null; this.registeredWith = null; this.service = null; this.announced = null;
    try { unregister?.(); } catch { /* Identity unloaded first and disposed the service. */ }
    this.reattaching = null;
    try { this.stopHead?.(); } catch { /* Already stopped. */ }
    this.stopHead = null;
    clearTimeout(this.changesTimer);
    this.changeCache?.clear();
    this.changeHeadCache?.clear();
    if (this.changesQueue) this.changesQueue.length = 0;
    this.changesInFlight = 0;
    this.disposeChangesGit();
    releaseKitStyles(this);
  }
}
module.exports = OrbitCommentsPlugin;
