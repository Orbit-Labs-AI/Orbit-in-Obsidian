"use strict";

const assigneesOf = r => (Array.isArray(r?.assignees) ? r.assignees : typeof r?.values?.assignee === "string" && r.values.assignee ? [r.values.assignee] : []);
const waitingOf = r => (Array.isArray(r?.waiting) ? r.waiting : []);
const isAssigned = (r, actor) => assigneesOf(r).includes(actor) || waitingOf(r).includes(actor);

module.exports = { assigneesOf, waitingOf, isAssigned };
