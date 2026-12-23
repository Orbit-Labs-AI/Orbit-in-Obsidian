"use strict";

const { same, rank, assigneesOf } = require("./ui");

const LISTS = new Set(["labels", "blockedBy", "related", "links", "mentions", "editors"]);

const pageLinks = () => require("../../orbit-core/collab/page-links");
const storedLinks = (task, shown) => pageLinks().storedLinks(shown, task?.movedLinks);
const chosenLinks = (task, shown) => pageLinks().chosenLinks(shown, task?.movedLinks);
const asStored = (task, values) => (Array.isArray(values?.links) ? { ...values, links: storedLinks(task, values.links) } : values);
const storedSet = (task, values) => ({ set: asStored(task, values), chosen: chosenLinks(task, values?.links || []) });
const pickedLinks = ({ chosen = [], add = {} }) => [...chosen, ...(add.links || [])];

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

function linksWith(task, gone, added) {
  const left = (task?.values?.links || []).filter(shown => !storedLinks(task, [shown]).every(path => gone.includes(path)));
  return storedLinks(task, [...left, ...added]).filter(path => added.includes(path) || !gone.includes(path));
}

function patchOf(task, change) {
  const { set = {}, add = {}, remove = {}, conflicts = {} } = change, wanted = { ...set };
  for (const field of new Set([...Object.keys(add), ...Object.keys(remove)])) {
    const gone = remove[field] || [], added = add[field] || [];
    wanted[field] = field === "links" ? linksWith(task, gone, added) : [...new Set([...shownValue(task, field).filter(item => !gone.includes(item)), ...added])];
  }
  const isPicked = field => field === "links" && chosenLinks(task, pickedLinks(change)).length > 0;
  return Object.fromEntries(Object.entries(wanted).filter(([field, value]) => Object.hasOwn(conflicts, field) || isPicked(field) || !sameField(field, shownValue(task, field), value)));
}

module.exports = { asStored, storedSet, storedLinks, pickedLinks, shownValue, sameField, statusPatch, shownOf, changedSince, patchOf };
