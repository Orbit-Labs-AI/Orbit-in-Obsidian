"use strict";
const { digest } = require("../../../../orbit-core/markdown/markdown");
const { HASH, DAY } = require("./common");
const TOUCH_AFTER = 20 * DAY;
const COMMENT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const COMMENT_ROWS = 100;

function commentRows(threads, read = () => false) {
  const rows = [];
  for (const thread of threads || []) {
    const root = thread.comments?.[0];
    for (const comment of thread.comments || []) {
      if (comment.deleted || !Array.isArray(comment.authors) || !comment.authors.includes("agent")) continue;
      const first = comment.depth === 0, quote = first ? (thread.anchor?.quote || thread.anchor?.original || "") : (comment.origin?.quote || "");
      rows.push({ id: comment.id, threadId: thread.id, parentId: comment.parentId || null, first, text: String(comment.body || ""), agent: comment.agent || null,
        at: Date.parse(comment.createdAt || "") || 0, path: thread.path, quote, startLine: first ? thread.anchor?.startLine ?? null : comment.origin?.startLine ?? null,
        headings: first ? thread.anchor?.headings || [] : comment.origin?.headings || [], state: thread.state, heads: comment.heads || [], threadHeads: root?.heads || [],
        gone: thread.document?.state === "deleted", read: read(comment.id) });
    }
  }
  return rows.sort((a, b) => b.at - a.at || a.id.localeCompare(b.id)).slice(0, COMMENT_ROWS);
}

class Lists {
  todoKey(row) { return row?.kind === "task" ? digest(JSON.stringify(["task", row.targetId, row.due || ""])) : row?.id || ""; }
  archivedAt(row, store = this.store()) { const at = store.get(`a:${this.todoKey(row)}`); return Number.isSafeInteger(at) ? at : undefined; }
  snoozeOf(row, store = this.store()) {
    const key = `z:${this.todoKey(row)}`, until = store.get(key);
    return Number.isSafeInteger(until) ? { until, at: store.stamp(key) } : null;
  }
  todoRead(id, store = this.store()) { return store.get(`t:${id}`) === 1; }
  todoList(rows, { record = false } = {}) {
    const store = this.store(), now = Date.now(), open = [], archived = [];
    for (const row of rows || []) {
      if (row.acknowledged) continue;
      if (record) for (const key of [`a:${this.todoKey(row)}`, `t:${row.id}`]) if (store.has(key) && now - store.stamp(key) > TOUCH_AFTER) store.touch(key);
      const at = this.archivedAt(row, store);
      if (at === undefined) open.push(row); else archived.push({ ...row, archivedAt: at });
    }
    return { open, archived: archived.sort((a, b) => b.archivedAt - a.archivedAt) };
  }
  markTodos(ids, read, { quiet = false } = {}) {
    const store = this.store(), values = {};
    for (const id of ids) if (HASH.test(id) && this.todoRead(id, store) !== read) values[`t:${id}`] = read ? 1 : null;
    if (Object.keys(values).length) store.setMany(values);
    if (!quiet) this.changed();
  }
  async markAllTodosRead() { const { rows } = await this.snapshot(); this.markTodos(this.todoList(rows).open.map(row => row.id), true); }
  archiveTodos(rows) {
    const store = this.store(), now = Date.now(), values = {};
    for (const row of rows) { const key = this.todoKey(row); if (key && store.get(`a:${key}`) === undefined) values[`a:${key}`] = now; }
    this.markTodos(rows.map(row => row.id), true, { quiet: true });
    if (Object.keys(values).length) store.setMany(values);
    this.changed();
  }
  restoreTodo(row) {
    const store = this.store(), key = this.todoKey(row);
    if (key && store.get(`a:${key}`) !== undefined) store.setMany({ [`a:${key}`]: null });
    this.changed();
  }
  noticeList() {
    const store = this.store();
    return (this.delivery?.notices() || []).map(notice => ({ ...notice, read: store.get(`r:${notice.id}`) === 1 }));
  }
  markNotices(ids, read) {
    const store = this.store(), values = {};
    for (const id of ids) if (HASH.test(id) && (store.get(`r:${id}`) === 1) !== read) values[`r:${id}`] = read ? 1 : null;
    if (Object.keys(values).length) store.setMany(values);
    this.changed();
  }
  markAllNoticesRead() { this.markNotices(this.noticeList().filter(notice => !notice.read).map(notice => notice.id), true); }
  commentsApi() { const api = this.provider?.(); return api?.comments?.version === 1 ? api.comments : null; }
  async commentList() {
    const api = this.commentsApi();
    if (!api) return [];
    let page = null;
    try { page = await api.threads({ writer: "agent", limit: COMMENT_ROWS }); } catch { return []; }
    const store = this.store();
    return commentRows(page?.threads, id => this.commentRead(id, store));
  }
  commentRead(id, store = this.store()) { return store.get(`c:${id}`) === 1; }
  markComments(ids, read) {
    const store = this.store(), values = {};
    for (const id of ids) if (COMMENT_ID.test(id) && this.commentRead(id, store) !== read) values[`c:${id}`] = read ? 1 : null;
    if (Object.keys(values).length) store.setMany(values);
    this.changed();
  }
  async markAllCommentsRead() { this.markComments((await this.commentList()).filter(row => !row.read).map(row => row.id), true); }
}
module.exports = { Lists, commentRows, COMMENT_ROWS };
