"use strict";

const { parsePersonalTasks, stableJson } = require("../../orbit-core/collab/task-note-format");
const { readableTaskNote, writableTaskNote } = require("../../orbit-core/collab/task-note-merge");
const { disputeOf } = require("../../orbit-core/collab/task-dispute");
const { assertCanEdit, canEdit, configurePermissions } = require("../../orbit-core/collab/permissions");
const { assertRelations } = require("../../orbit-collab-core/task-relations");

const STAMPS = new Set(["updatedAt", "updatedBy"]);
const tasksIn = text => { try { return parsePersonalTasks(text)?.tasks || []; } catch { return []; } };
const asRecord = ({ data }) => ({ id: data.id, kind: "task", values: data, assignees: data.assignees, conflicts: {} });

function changedTasks(before, after) {
  const now = new Map(tasksIn(after).map(task => [task.data.id, task]));
  return tasksIn(before).filter(task => now.get(task.data.id)?.text !== task.text).map(task => {
    const data = now.get(task.data.id)?.data || {}, keys = Object.keys({ ...task.data, ...data }).filter(key => !STAMPS.has(key) && stableJson([task.data[key]]) !== stableJson([data[key]]));
    return { task: asRecord(task), patch: Object.fromEntries(keys.map(key => [key, data[key]])) };
  });
}

function namedTask({ record, before, find }) {
  const { id, keys } = disputeOf(record) || {};
  if (!id) return null;
  const here = tasksIn(before).find(task => task.data.id === id), task = here ? asRecord(here) : find(id);
  return { task, patch: Object.fromEntries(keys.map(key => [key, null])) };
}

function changesOf({ record, before, edit, after, find }) {
  const named = namedTask({ record, before, find }), changed = after && readableTaskNote(after) ? changedTasks(before, after) : null;
  if (named) return [...(changed || []), ...(named.task ? [named] : [])];
  return changed || tasksIn(before).filter(task => edit && task.start <= edit.from && edit.to <= task.end).map(task => ({ task: asRecord(task), patch: {} }));
}

function refusalOf({ actor, isAdmin, ...choice }) {
  configurePermissions({ isAdmin });
  for (const { task, patch } of changesOf(choice)) {
    try { assertCanEdit(task, actor, patch); }
    catch {
      const { owner, permission, editors = [] } = task.values, others = permission === "participants" && !canEdit(task, actor) ? [...(task.assignees || []), ...editors] : [];
      return { reason: actor ? "task" : "unknown", owners: [...new Set([owner, ...others])], pending: !actor };
    }
  }
  return null;
}

function assertRelationsKept(before, after, { actor, isAdmin, others }) {
  configurePermissions({ isAdmin });
  const tasks = () => { const own = tasksIn(after).map(asRecord), known = new Set(own.map(task => task.id)); return [...own, ...others().filter(task => !known.has(task.id))]; };
  for (const { task, patch } of changedTasks(before, after)) assertRelations(task, { ...task.values, ...patch }, task.values, { actor, tasks });
}

module.exports = { readableTaskNote, writableTaskNote, disputeOf, refusalOf, assertRelationsKept };
