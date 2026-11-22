"use strict";
const { digest } = require("../../../../orbit-core/markdown/markdown");
const { HASH, DAY } = require("./common");
const TOUCH_AFTER = 20 * DAY;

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
}
module.exports = { Lists };
