"use strict";

const { t, registerCatalogs, configureI18n, languageResolver } = require("../../orbit-core/runtime/i18n");
const { useEdition } = require("../../orbit-core/comments/edition");
const {
  CommentsCorePlugin, MARGIN_WIDTH, settingsFrom, storedValues, deviceSettings, saveDeviceSettings,
} = require("../../orbit-core/comments/plugin-core");
const { TEAM_ADAPTER } = require("./team-adapter");

const changes = () => require("../../orbit-collab-core/changes");
const gitHistory = () => require("../../orbit-collab-core/git-history");

const COMMENT_LOCAL_CATALOG = Object.freeze({
  "A new document thread cannot have a parent.": "新的文档讨论不能有上级评论。",
  "Cancel reply": "取消回复",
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
  "More actions": "更多操作",
  "New document threads cannot reuse a topic ID.": "新的文档讨论不能复用已有主题的 ID。",
  "Only the comment owner can edit it.": "只有评论作者可以编辑这条评论。",
  "Only the member who deleted these items can restore them.": "只有删除这些内容的成员可以恢复它们。",
  "Provide expectedHeads for a comment write.": "写入评论需要提供 expectedHeads。",
  "Query the comment and provide expectedHeads.": "请先查询该评论并提供 expectedHeads。",
  "Reopen the resolved thread before replying.": "请先重新打开已解决的讨论，再回复。",
  "Reply target changed. Review before replying.": "回复目标已改变，请查看后再回复。",
  "Reply target changed. Review it before replying.": "回复目标已改变。请查看后再回复。",
  "Replying to {member}": "正在回复 {member}",
  "Resolve a root comment with explicit expectedHeads.": "解决讨论时请为首条评论提供明确的 expectedHeads。",
  "Review every version, then explicitly resolve with your text. History is retained.": "请查看每个版本，再用你的文字解决冲突。历史记录会保留。",
  "Review latest topic (keep draft)": "查看最新内容（保留草稿）",
  "Save comment": "保存评论",
  "Select a document thread root.": "请选择文档讨论的首条评论。",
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
  "Where Orbit Sync shares the team settings, the maintainers' values apply to every member and arrive here on their own; otherwise these settings stay on this device.":
    "由 Orbit Sync 共享团队设置时，维护者的设置适用于每位成员，并会自动同步到这里；否则这些设置只保存在本机。",
});

const COMMENT_CATALOGS = Object.freeze([
  () => require("../../orbit-core/locales/collab/comments"),
  () => require("../../orbit-core/locales/collab/common"),
  () => require("../../orbit-core/locales/shared/board"),
  () => require("../../orbit-core/locales/shared/notify"),
  () => require("../../orbit-core/locales/collab/ui-dialogs"),
  () => require("../../orbit-core/locales/collab/discussion"),
  () => require("../../orbit-core/locales/collab/changes"),
  () => require("../../orbit-core/locales/collab/board-links"),
  () => require("../../orbit-core/locales/collab/board-panels"),
  () => require("../../orbit-core/locales/collab/board-posts"),
  () => require("../../orbit-core/locales/shared/loading"),
  () => require("../../orbit-core/locales/shared/structures"),
  () => require("../../orbit-core/locales/collab/plugin-data"),
  () => require("../../orbit-core/locales/collab/task-refusals"),
  () => require("../../orbit-core/locales/shared/controls"),
  COMMENT_LOCAL_CATALOG,
  () => require("../../orbit-core/locales/shared/comment-copy"),
  () => require("../../orbit-core/locales/shared/drafts"),
]);
registerCatalogs(COMMENT_CATALOGS);
useEdition(TEAM_ADAPTER);

function teamSettings(app, id) {
  try {
    const v = app?.plugins?.plugins?.["orbit-sync"]?.api?.teamSettings?.(id);
    return v && typeof v === "object" ? v : null;
  } catch { return null; }
}

function displaySettings(tab, plugin, save) {
  const { Setting } = require("obsidian"), el = tab.containerEl, settings = plugin.settings;
  el.replaceChildren();
  el.classList.add("orbit-comments-settings");
  const team = teamSettings(plugin.app, "orbit-comments"), locked = Boolean(team?.managed && !team.editable);
  const local = new Set(Array.isArray(team?.local) ? team.local : []);
  const lock = (k, ctrl) => { if (locked && !local.has(k)) ctrl.setDisabled?.(true); return ctrl; };
  if (locked) {
    const maintainers = (Array.isArray(team.maintainers) ? team.maintainers : []).map(l => `@${l}`).join(", ");
    el.createEl?.("p", {
      cls: "setting-item-description orbit-comments-team-note",
      text: t("Team settings · managed by {maintainers}", { maintainers: maintainers || "—" }),
    });
  }
  const marginDesc = "Show sticky notes beside the text in Live Preview, Source mode and Reading view."
    + " When off, threads open in a popover beside their passage and the Comments button lists them on the Board.";
  const foldDesc = "Comments shrink to small markers at the right edge, so the text stays centered."
    + " They open when the pointer nears the right edge, the cursor enters commented text or you start a comment.";
  const widthDesc = "Width of the comment margin in pixels, from {min} to {max}."
    + " A narrower pane moves the text aside or shows small markers instead.";
  const teamDesc = "Where Orbit Sync shares the team settings, the maintainers' values apply to every member"
    + " and arrive here on their own; otherwise these settings stay on this device.";
  for (const [key, name, desc, canLock] of [
    ["margin", "Comments in the margin", marginDesc, true],
    ["marginAutoFold", "Fold comments when not in use", foldDesc, true],
  ]) {
    new Setting(el).setName(t(name)).setDesc(t(desc)).addToggle(c => {
      c.setValue(settings[key]).onChange(value => save({ [key]: value }));
      return canLock ? lock(key, c) : c;
    });
  }
  new Setting(el).setName(t("Margin width"))
    .setDesc(t(widthDesc, { min: MARGIN_WIDTH.min, max: MARGIN_WIDTH.max }))
    .addSlider(s => lock("marginWidth", s.setLimits(MARGIN_WIDTH.min, MARGIN_WIDTH.max, MARGIN_WIDTH.step)
      .setValue(settings.marginWidth).setDynamicTooltip().onChange(value => save({ marginWidth: value }))));
  new Setting(el).setName(t("Show resolved threads"))
    .setDesc(t("Keep resolved threads as notes in the margin on this device. Board's Posts lists them either way."))
    .addToggle(c => c.setValue(settings.showResolved).onChange(value => save({ showResolved: value })));
  el.createEl?.("p", { cls: "setting-item-description", text: t(teamDesc) });
}

function addSettingsTab(plugin) {
  const { PluginSettingTab, Setting } = require("obsidian");
  if (typeof PluginSettingTab !== "function" || typeof Setting !== "function" || typeof plugin.addSettingTab !== "function") return null;
  class CommentsSettingsTab extends PluginSettingTab {
    display() { displaySettings(this, plugin, patch => { void plugin.updateSettings(patch); }); }
  }
  const tab = new CommentsSettingsTab(plugin.app, plugin);
  plugin.addSettingTab(tab);
  return tab;
}

class OrbitCommentsPlugin extends CommentsCorePlugin {
  get adapter() { return TEAM_ADAPTER; }
  get historyShown() { return true; }

  startEdition() {
    this.logger = require("../../orbit-collab-core/diagnostics").createLogger(this.app, { plugin: this.manifest?.id || "orbit-comments", build: this.manifest?.version });
    require("../../orbit-collab-core/permissions").configurePermissions({
      isAdmin: l => {
        try { return this.app.plugins?.plugins?.["orbit-identity"]?.api?.isAdmin?.(l) === true; }
        catch { return false; }
      },
    });
    if (typeof this.registerEvent === "function" && typeof this.app.workspace?.on === "function") {
      this.registerEvent(this.app.workspace.on("orbit-sync:team-settings", () => {
        if (this.settingsTab?.containerEl?.isConnected) this.settingsTab.display();
      }));
    }
  }

  stopEdition() { void this.logger?.dispose().catch(() => {}); }
  useLanguage() { configureI18n(languageResolver(this.app, { preferredBy: TEAM_ADAPTER.host })); }
  addSettingsTab() { return addSettingsTab(this); }
  settingsRecovery() {
    const team = teamSettings(this.app, this.manifest.id);
    if (!team) return this.app.plugins?.enabledPlugins?.has?.("orbit-sync") || this.app.plugins?.plugins?.["orbit-sync"]?.api ? "wait" : "local";
    if (team.managed === false && team.policy === "local") return "local";
    if (!team.managed || !this.account() || !team.maintainers?.length) return "wait";
    return "sync";
  }
  followStore() {
    return require("../../orbit-collab-core/store-layout").followLayout(this, () => {
      const h = this.service?.hints;
      if (h && !h.disposed) { h.reset?.(); void h.load(); }
    });
  }
  discussionModule() { return require("./discussion"); }

  watchChanges() {
    if (!this.active) return;
    this.releaseHistory?.();
    this.releaseHistory = require("../../orbit-core/collab/history-source").registerHistorySource(this.app, {
      kind: "git",
      revision: () => this.changesHead || this.gitSource?.source?.revision?.() || "",
      versions: async (path, basis, options) => {
        const git = await this.changesGit();
        if (!git) throw new Error("The note's Git history is not ready.");
        if (this.gitSource?.git !== git) {
          this.gitSource = { git, source: require("../../orbit-collab-core/history-source-git").createGitHistorySource({ git }) };
        }
        return this.gitSource.source.versions(path, basis, options);
      },
    });
    const root = this.app.vault.adapter?.getBasePath?.();
    if (!root) return;
    const { watchHead, useGitLogger } = gitHistory();
    useGitLogger(this.logger);
    try { this.stopHead = watchHead({ root, onChange: m => this.changesMoved(m?.after) }); } catch { this.stopHead = null; }
    void changes().movedPaths(this.app, null).then(({ head }) => {
      if (this.active && head && !this.changesHead) { this.changesHead = head; this.service?.schedule?.(); }
    }, () => {});
  }

  headMoved(detail) {
    if (!this.active) return;
    const after = typeof detail?.after === "string" && detail.after ? detail.after : "";
    const follows = Boolean(after) && (!this.changesHead || detail?.before === this.changesHead);
    if (follows && detail?.own === true) { this.changesHead = after; this.service?.schedule?.(); return; }
    const lists = ["added", "modified", "deleted"].map(f => detail?.[f]);
    if (follows && lists.every(Array.isArray)) {
      this.changesHead = after;
      this.changesTouched(new Set(lists.flat()));
      return;
    }
    this.changesMoved(after);
  }

  async changesGit() {
    if (!this.active) return null;
    const root = this.app?.vault?.adapter?.getBasePath?.();
    if (typeof root !== "string" || !root) { this.disposeChangesGit(); return null; }
    if (this._changesGitPool?.root === root && !this._changesGitPool.disposed) return this._changesGitPool.promise;
    this.disposeChangesGit();
    const pool = { root, disposed: false, instance: null, promise: null };
    const { GitHistory, gitBinary, useGitLogger } = gitHistory();
    useGitLogger(this.logger);
    pool.promise = (async () => {
      const gitPath = await gitBinary(this.app);
      if (!this.active || pool.disposed || this._changesGitPool !== pool) return null;
      const git = new GitHistory({ root, gitPath, logger: this.logger });
      if (!this.active || pool.disposed || this._changesGitPool !== pool) { try { git.dispose(); } catch {} return null; }
      return (pool.instance = git);
    })().catch(() => null);
    this._changesGitPool = pool;
    return pool.promise;
  }

  disposeChangesGit() {
    const p = this._changesGitPool;
    this._changesGitPool = null;
    if (!p) return;
    p.disposed = true;
    try { p.instance?.dispose?.(); } catch {}
    p.instance = null;
  }

  async runQueuedChange(path, look) {
    const git = await this.changesGit();
    if (!this.active) return null;
    const history = await changes().readHistory(this.app, path, { git, look });
    return this.active ? { all: history.changes, head: history.head, look: history.look } : null;
  }

  drainChangesQueue() {
    const q = this.changesQueue;
    if (!q?.length || !this.active) return;
    if (!this.changesIdle && this.startup && !this.startup.reached("idle")) {
      if (!this.changesWaiting) {
        this.changesWaiting = true;
        void this.startup.when("idle").then(() => { this.changesWaiting = false; this.changesIdle = true; this.drainChangesQueue(); });
      }
      return;
    }
    while (this.active && (this.changesInFlight || 0) < 2 && q.length) {
      const task = q.shift();
      if (!task || this.changeCache?.get(task.path)?.loading !== task.token) continue;
      this.changesInFlight = (this.changesInFlight || 0) + 1;
      void this.runQueuedChange(task.path, task.look)
        .then(value => task.settle(value || task.entry.value || { all: [] }), () => task.settle(task.entry.value || { all: [] }))
        .finally(() => { this.changesInFlight = Math.max(0, (this.changesInFlight || 1) - 1); this.drainChangesQueue(); });
    }
  }

  rememberChange(path, entry) {
    const c = (this.changeCache ||= new Map());
    c.delete(path);
    c.set(path, entry);
    while (c.size > 128) c.delete(c.keys().next().value);
  }

  changesOf(path) {
    if (!this.active || typeof path !== "string" || !/\.md$/i.test(path) || require("../../orbit-core/storage/vault-paths").archivedPath(path, this.app)) return null;
    const actor = this.account(), cache = (this.changeCache ||= new Map());
    const entry = cache.get(path)?.actor === actor ? cache.get(path) : { actor };
    const answer = v => {
      if (!v) return null;
      const others = actor ? v.all.filter(c => c.editor && c.editor !== actor) : [];
      return { all: v.all, others, unseen: others.some(c => changes().afterLook(c, v.look.at)) };
    };
    if ((entry.value && !entry.stale) || entry.loading) return answer(entry.value);
    const token = {}, visit = this.visits?.get(path);
    const look = visit?.actor === actor ? visit : changes().lastLook(this.app, actor, path);
    this.rememberChange(path, { ...entry, loading: token });
    const settle = value => {
      if (!this.active || cache.get(path)?.loading !== token) return;
      this.rememberChange(path, { actor, value, stale: false, loading: null });
      this.changesShown(path);
      if (value?.all?.length && !this.readingRailFor(path)) this.syncReadingRails(undefined, new Set([path]));
    };
    (this.changesQueue ||= []).push({ path, token, entry, settle, look });
    this.drainChangesQueue();
    return answer(entry.value);
  }

  changesMoved(target = "") {
    if (!this.active || (target && target === this.changesHead)) return;
    this.changesTarget = target;
    clearTimeout(this.changesTimer);
    this.changesTimer = setTimeout(() => { void this.changesRefresh(); }, 3000);
  }

  async changesRefresh() {
    if (!this.active || (this.changesTarget && this.changesTarget === this.changesHead)) return;
    let moved = { head: null, paths: null };
    try { moved = await changes().movedPaths(this.app, this.changesHead); } catch {}
    if (!this.active) return;
    if (moved.head) this.changesHead = moved.head;
    this.changesTouched(moved.paths);
  }

  changesTouched(moved) {
    const cache = this.changeCache || new Map();
    const shown = new Set([...(this.rails || [])].filter(r => r.alive && r.path).map(r => r.path));
    for (const [p, e] of [...cache]) {
      if (moved && !moved.has(p) && !(e?.value?.all || []).some(c => moved.has(c.oldPath))) continue;
      if (shown.has(p)) cache.set(p, { ...e, stale: true, loading: null });
      else cache.delete(p);
    }
    for (const p of shown) if (cache.get(p)?.stale) this.changesOf(p);
  }

  changesSince(path) { return this.visits?.get(path)?.at ?? changes().lastSeen(this.app, this.account(), path); }

  markChangesSeen(path) {
    const entry = this.changeCache?.get(path), actor = entry?.actor, value = entry?.value;
    if (!actor || !value?.look || this.visits?.get(path)?.actor === actor || this.account() !== actor) return;
    (this.visits ||= new Map()).set(path, value.look);
    changes().markSeen(this.app, actor, path, Date.now(), value.head);
  }

  endVisits() {
    if (!this.visits?.size && !this.changeCache?.size) return;
    const open = new Set(this.app.workspace.getLeavesOfType("markdown").map(l => l.view?.file?.path).filter(Boolean));
    for (const cache of [this.visits, this.changeCache]) {
      if (cache) for (const path of cache.keys()) if (!open.has(path)) cache.delete(path);
    }
  }

  async openNoteChanges(path, { since } = {}) {
    const view = changes(), actor = this.account(), visit = this.visits?.get(path);
    view.registerChangesView(this);
    await view.openChanges(this.app, path, { since, look: visit?.actor === actor ? visit : null, onSeen: () => {
      if (actor !== this.account()) return;
      const head = this.changeCache?.get(path)?.value?.head;
      if (head) (this.visits ||= new Map()).set(path, { actor, at: Date.now(), path, head });
      this.changeCache?.delete(path);
      this.changesShown(path);
    } });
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
      const prev = this.unregister;
      this.unregister = this.registeredWith = this.service = null;
      try { prev?.(); } catch {}
      if (!this.active) return;
      let created = null;
      const { CommentsService } = require("../../orbit-collab-core/comments");
      const off = identity.registerCommentsProvider(host => (created = new CommentsService(host)));
      if (typeof off === "function") { this.unregister = off; this.registeredWith = identity; this.service = created; }
    } catch { this.service = null; } finally { this.registering = false; }
    this.announce();
  }
}

Object.assign(OrbitCommentsPlugin, {
  MARGIN_WIDTH, settingsFrom, teamValues: storedValues, deviceSettings, saveDeviceSettings, addSettingsTab, teamSettings, displaySettings,
});

module.exports = OrbitCommentsPlugin;
