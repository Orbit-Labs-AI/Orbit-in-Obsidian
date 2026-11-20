"use strict";
// Small helpers the plugins share: record IDs, and the task statuses and priorities.
const { newId } = require("../../orbit-core/runtime/ids");

// A task's status, in the order the task list's sections and Board's columns show them.
const STATUSES = Object.freeze(["backlog", "todo", "in-progress", "in-review", "done", "canceled"]);
const PRIORITIES = Object.freeze(["none", "low", "medium", "high", "urgent"]);

module.exports = { newId, STATUSES, PRIORITIES };
