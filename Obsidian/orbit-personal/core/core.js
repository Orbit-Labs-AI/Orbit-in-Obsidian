"use strict";
// Small helpers the plugins share: record IDs, and the task statuses and priorities.
const { randomUUID } = require("node:crypto");

// A task's status, in the order the task list's sections and Board's columns show them.
const STATUSES = Object.freeze(["backlog", "todo", "in-progress", "in-review", "done", "canceled"]);
const PRIORITIES = Object.freeze(["none", "low", "medium", "high", "urgent"]);

// A new record ID: a random UUID.
function newId() { return randomUUID(); }

module.exports = { newId, STATUSES, PRIORITIES };
