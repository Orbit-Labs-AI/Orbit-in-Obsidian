"use strict";
// Small helpers the plugins share: record IDs, the check of a linked note's path, and the task statuses and priorities.
const { randomUUID } = require("node:crypto");

// A task's status, in the order the task list's sections and Board's columns show them.
const STATUSES = Object.freeze(["backlog", "todo", "in-progress", "in-review", "done", "canceled"]);
const PRIORITIES = Object.freeze(["none", "low", "medium", "high", "urgent"]);

// Whether a path may be linked from a task: a Markdown note with a safe name, outside hidden, private and archive folders.
function safeNotePath(path) {
  return typeof path === "string" && path.length > 3 && path.length <= 1024 && /\.md$/i.test(path)
    && !/[\\:*?"<>|\u0000-\u001f\u007f#]/.test(path) && path === path.trim()
    && path.split("/").every((part) => part && part === part.trim() && !part.startsWith(".") && !part.endsWith(".")
      && !/^(?:private|archive|archives|archived|私有|私人|归档)$/i.test(part));
}
// A new record ID: a random UUID.
function newId() { return randomUUID(); }

module.exports = { newId, safeNotePath, STATUSES, PRIORITIES };
