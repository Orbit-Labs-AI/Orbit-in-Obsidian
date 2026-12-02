"use strict";
const { newId } = require("../../orbit-core/runtime/ids");

const STATUSES = Object.freeze(["backlog", "todo", "in-progress", "in-review", "done", "canceled"]);
const PRIORITIES = Object.freeze(["none", "low", "medium", "high", "urgent"]);

module.exports = { newId, STATUSES, PRIORITIES };
