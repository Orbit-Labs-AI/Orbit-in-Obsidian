"use strict";
// Orbit Notify: the panel's lists, as plugin methods. To-dos are the record service's reminders (its reminders.js);
// notices are the delivery's (notifications.js). The person's marks are in Notify's state, so they follow the person
// to their devices: `t:<id>` a to-do's row read, `a:<key>` a to-do archived at (ms), `z:<key>` a to-do's banner snoozed
// until (ms), `r:<id>` a notice read.
const { digest } = require("../../../../orbit-core/markdown/markdown");
const { HASH, DAY } = require("./common");
// A mark of a to-do that is still listed is refreshed when it is this old, so it never expires while the to-do applies.
const TOUCH_AFTER = 20 * DAY;

class Lists {
  // One to-do: a task with one due date, or one wait of a page for review. A task's row renews its ID every day and when
  // it becomes overdue (its due-date banner comes once a day), so its to-do is the task and the due date; a page's row ID
  // changes each time the page starts to wait for review again (a request, a revision), so its to-do is the row. Archive
  // marks and snoozes belong to the to-do: a new due date, or a page that waits again, is a new to-do. Read marks and
  // delivered banners stay with the row, so a task's banner and dot come back on each day it is due.
  todoKey(row) { return row?.kind === "task" ? digest(JSON.stringify(["task", row.targetId, row.due || ""])) : row?.id || ""; }
  archivedAt(row, store = this.store()) { const at = store.get(`a:${this.todoKey(row)}`); return Number.isSafeInteger(at) ? at : undefined; }
  // The to-do's snooze, { until, at } (at: when it was set), else null.
  snoozeOf(row, store = this.store()) {
    const key = `z:${this.todoKey(row)}`, until = store.get(key);
    return Number.isSafeInteger(until) ? { until, at: store.stamp(key) } : null;
  }
  todoRead(id, store = this.store()) { return store.get(`t:${id}`) === 1; }
  // The To-do tab's rows: listed reminders are open unless archived. A reminder that the record service's own dialog
  // acknowledged is done and not shown. `record` refreshes the marks of listed to-dos (the refresh cycle asks for it).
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
  // Archiving is a mark, like reading: the task or page is untouched. It also clears the dot.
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
