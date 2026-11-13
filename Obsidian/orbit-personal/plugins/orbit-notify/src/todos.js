"use strict";
// Orbit Notify: the panel's lists, as plugin methods. To-dos are the record service's reminders (its reminders.js);
// notices are the delivery's (notifications.js). The person's marks are in Notify's state, so they follow the person
// to their devices: `t:<id>` a to-do read, `a:<key>` a to-do archived at (ms), `r:<id>` a notice read.
const { digest } = require("../../../core/markdown");
const { HASH, DAY } = require("./common");
// A mark of a to-do that is still listed is refreshed when it is this old, so it never expires while the to-do applies.
const TOUCH_AFTER = 20 * DAY;

class Lists {
  // A task's to-do renews its ID every day (its due-date banner comes once a day), so its archive mark is kept for the
  // task; a page's to-do is archived by its ID, so the page's next request for review is a new to-do.
  archiveKey(row) { return row?.kind === "task" ? digest(JSON.stringify(["task", row.targetId, row.category || ""])) : row?.id || ""; }
  archivedAt(row, store = this.store()) { const at = store.get(`a:${this.archiveKey(row)}`); return Number.isSafeInteger(at) ? at : undefined; }
  todoRead(id, store = this.store()) { return store.get(`t:${id}`) === 1; }
  // The To-do tab's rows: listed reminders are open unless archived. A reminder that the record service's own dialog
  // acknowledged is done and not shown. `record` refreshes the marks of listed to-dos (the refresh cycle asks for it).
  todoList(rows, { record = false } = {}) {
    const store = this.store(), now = Date.now(), open = [], archived = [];
    for (const row of rows || []) {
      if (row.acknowledged) continue;
      if (record) for (const key of [`a:${this.archiveKey(row)}`, `t:${row.id}`]) if (store.has(key) && now - store.stamp(key) > TOUCH_AFTER) store.touch(key);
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
  // Archiving is a mark, like reading: the task or page is untouched. It also clears the dot.
  archiveTodos(rows) {
    const store = this.store(), now = Date.now(), values = {};
    for (const row of rows) { const key = this.archiveKey(row); if (key && store.get(`a:${key}`) === undefined) values[`a:${key}`] = now; }
    this.markTodos(rows.map(row => row.id), true, { quiet: true });
    if (Object.keys(values).length) store.setMany(values);
    this.changed();
  }
  restoreTodo(row) {
    const store = this.store(), key = this.archiveKey(row);
    if (key && store.get(`a:${key}`) !== undefined) store.setMany({ [`a:${key}`]: null });
    this.changed();
  }
  // The notices, newest first, each with its read mark.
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
