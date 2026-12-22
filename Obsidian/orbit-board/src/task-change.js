"use strict";

const { same, rank, assigneesOf } = require("./ui");

const LISTS = new Set(["labels", "blockedBy", "related", "links", "mentions", "editors"]);

const storedLinks = (task, shown) => [...new Set(shown.flatMap(path => (Object.hasOwn(task?.movedLinks || {}, path) ? task.movedLinks[path] : [path])))];
const asStored = (task, values) => (Array.isArray(values?.links) ? { ...values, links: storedLinks(task, values.links) } : values);

function shownValue(task, field) {
  const value = task?.values?.[field];
  if (field === "links") return storedLinks(task, value || []);
  if (field === "archived") return Boolean(value);
  if (field === "assignees") return assigneesOf(task);
  if (field === "rank") return task ? rank(task) : 0;
  return value ?? (LISTS.has(field) ? [] : "");
}

const sameField = (field, a, b) => same(a, b) || (field === "priority" && (a || "none") === (b || "none"));
const statusPatch = (task, next) => next === "archived" ? { archived: true } : { status: next, ...(task.values.archived ? { archived: false } : {}) };
const shownOf = (task, fields) => Object.fromEntries(fields.map(field => [field, shownValue(task, field)]));

function changedSince(task, { shown = {}, set = {} }) {
  return Object.keys(shown).filter(field => {
    const now = shownValue(task, field);
    return !sameField(field, now, shown[field]) && !(Object.hasOwn(set, field) && sameField(field, now, set[field]));
  });
}

function patchOf(task, { set = {}, add = {}, remove = {}, conflicts = {} }) {
  const wanted = { ...set };
  for (const field of new Set([...Object.keys(add), ...Object.keys(remove)])) {
    const gone = remove[field] || [];
    wanted[field] = [...new Set([...shownValue(task, field).filter(item => !gone.includes(item)), ...(add[field] || [])])];
  }
  return Object.fromEntries(Object.entries(wanted).filter(([field, value]) => Object.hasOwn(conflicts, field) || !sameField(field, shownValue(task, field), value)));
}

module.exports = { asStored, storedLinks, shownValue, sameField, statusPatch, shownOf, changedSince, patchOf };
