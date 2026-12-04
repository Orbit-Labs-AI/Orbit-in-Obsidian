"use strict";
const { openPlace, clickMode } = require("../../../core/reveal");
const { archivedPath, protectedPath, safePath } = require("../../../../orbit-core/markdown/markdown");
const { t } = require("../../../../orbit-core/runtime/i18n");
const { VIEW } = require("./common");

class Navigation {
  boardApi() { const api = this.app.plugins?.plugins?.["orbit-board"]?.api; return api?.version === 1 ? api : null; }
  openMode(event = null) { return clickMode(event, this.device?.openIn || "reuse"); }
  allowed(path) {
    try { return typeof path === "string" && safePath(path) && !protectedPath(path) && !archivedPath(path, this.app); } catch { return false; }
  }
  async openPage(path, event = null) {
    const file = this.allowed(path) ? this.app.vault.getAbstractFileByPath(path) : null;
    if (!file || file.extension !== "md") throw new Error(t("This page is no longer available."));
    return openPlace(this.app, { path }, { mode: this.openMode(event) });
  }
  async openTask(id) {
    const board = this.boardApi();
    if (typeof board?.openTask !== "function") throw new Error(t("Enable Orbit Board to open this task."));
    return board.openTask(id);
  }
  async openTodo(row, event = null) {
    const result = row.kind === "page" ? await this.openPage(row.targetId, event) : await this.openTask(row.targetId);
    this.markTodos([row.id], true);
    return result;
  }
  async openNotice(notice, target = null, event = null) {
    const goal = target || (notice.paths[0] ? { kind: "page", id: notice.paths[0] } : notice.tasks[0] ? { kind: "task", id: notice.tasks[0] } : null);
    const result = goal?.kind === "page" ? await this.openPage(goal.id, event) : goal?.kind === "task" ? await this.openTask(goal.id) : null;
    this.markNotices([notice.id], true);
    return result;
  }
  requireComments() {
    const api = this.commentsApi();
    if (!api) throw new Error(t("Orbit in Obsidian Personal is still starting. Try again in a moment."));
    return api;
  }
  async openComment(row) {
    const api = this.requireComments();
    this.markComments([row.id], true);
    return api.reveal({ topicId: row.threadId, commentId: row.id });
  }
  async replyComment(row, text) {
    const api = this.requireComments(), result = await api.reply({ threadId: row.threadId, parentId: row.id, text, expectedHeads: row.heads });
    this.markComments([row.id], true);
    return result;
  }
  async resolveComment(row) {
    const api = this.requireComments();
    return api.setState({ id: row.threadId, resolved: row.state !== "resolved", expectedHeads: row.threadHeads });
  }
  async openTarget(id) {
    if (!id) return this.openInbox();
    const notice = this.noticeList().find(item => item.id === id);
    if (notice) return this.openNotice(notice);
    const { rows } = await this.snapshot(), row = rows.find(item => item.id === id);
    return row ? this.openTodo(row) : this.openInbox();
  }
  async openInbox() {
    if (!this.active) return null;
    let leaf = this.app.workspace.getLeavesOfType(VIEW)[0];
    if (!leaf) {
      leaf = this.app.workspace.getRightLeaf(false);
      if (!leaf) throw new Error(t("The right sidebar is unavailable."));
      await leaf.setViewState({ type: VIEW, active: true });
    }
    await this.app.workspace.revealLeaf(leaf);
    return leaf.view;
  }
}
module.exports = { Navigation };
