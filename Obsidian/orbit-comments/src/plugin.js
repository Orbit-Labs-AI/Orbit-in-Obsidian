"use strict";

const { archivedPath } = require("../../orbit-collab-core/markdown");
const { CommentsService } = require("../../orbit-collab-core/comments");
const { createLogger } = require("../../orbit-collab-core/diagnostics");
const { addSettingsTab } = require("./settings");
const { registerCatalogs, configureI18n, languageResolver } = require("../../orbit-core/runtime/i18n");
const { followLayout } = require("../../orbit-collab-core/store-layout");
const permissions = require("../../orbit-collab-core/permissions");
const { useEdition } = require("../../orbit-core/comments/edition");
const { CommentsCorePlugin } = require("../../orbit-core/comments/plugin-core");
const { TEAM_ADAPTER } = require("./team-adapter");

const changes = () => require("../../orbit-collab-core/changes");
const gitHistory = () => require("../../orbit-collab-core/git-history");
const { registerHistorySource } = require("../../orbit-core/collab/history-source");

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
useEdition(TEAM_ADAPTER);
const CHANGES_DELAY = 3000;
const CHANGES_CONCURRENCY = 2;
const CHANGE_CACHE_MAX_NOTES = 128;

class OrbitCommentsPlugin extends CommentsCorePlugin {
  get adapter() { return TEAM_ADAPTER; }
  startEdition() {
    this.logger = createLogger(this.app, { plugin: this.manifest?.id || "orbit-comments", build: this.manifest?.version });
    permissions.configurePermissions({ isAdmin: login => { try { return this.app.plugins?.plugins?.["orbit-identity"]?.api?.isAdmin?.(login) === true; } catch { return false; } } });
    if (typeof this.registerEvent === "function" && typeof this.app.workspace?.on === "function") this.registerEvent(this.app.workspace.on("orbit-sync:team-settings", () => {
      if (this.settingsTab?.containerEl?.isConnected) this.settingsTab.display();
    }));
  }
  stopEdition() { void this.logger?.dispose().catch(() => {}); }
  useLanguage() { configureI18n(languageResolver(this.app, { preferredBy: TEAM_ADAPTER.host })); }
  addSettingsTab() { return addSettingsTab(this); }
  followStore() { return followLayout(this, () => { const hints = this.service?.hints; if (hints && !hints.disposed) { hints.reset?.(); void hints.load(); } }); }
  discussionModule() { return require("./discussion"); }
  get historyShown() { return true; }
  watchChanges() {
    if (!this.active) return;
    this.releaseHistory?.();
    this.releaseHistory = registerHistorySource(this.app, { kind: "git", revision: () => this.changesHead || "", versions: async (path, basis, options) => {
      const git = await this.changesGit();
      if (!git) throw new Error("The note's Git history is not ready.");
      if (this.gitSource?.git !== git) this.gitSource = { git, source: require("../../orbit-collab-core/history-source-git").createGitHistorySource({ git }) };
      return this.gitSource.source.versions(path, basis, options);
    } });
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
  async openNoteChanges(path, { since: from } = {}) {
    const since = Number.isFinite(from) ? from : this.changesSince(path), view = changes();
    view.registerChangesView(this);
    await view.openChanges(this.app, path, { since, onSeen: () => { this.visits?.set(path, Date.now()); this.changesShown(path); } });
  }
  stopHistory() {
    try { this.releaseHistory?.(); } catch {}
    this.releaseHistory = null;
    try { this.stopHead?.(); } catch {}
    this.stopHead = null;
    clearTimeout(this.changesTimer);
    this.changeCache?.clear();
    if (this.changesQueue) this.changesQueue.length = 0;
    this.changesInFlight = 0;
    this.disposeChangesGit();
  }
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
}
module.exports = OrbitCommentsPlugin;
