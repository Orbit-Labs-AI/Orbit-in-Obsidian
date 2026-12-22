"use strict";

const { parsePersonalTasks, stableJson } = require("../../orbit-core/collab/task-note-format");
const { readableTaskNote, writableTaskNote, recordedTask } = require("../../orbit-core/collab/task-note-merge");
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

function changesOf({ record, before, edit, after }) {
  if (after && readableTaskNote(after)) return changedTasks(before, after);
  const { id, key } = recordedTask(record) || {}, concerns = task => (id ? task.data.id === id : edit && task.start <= edit.from && edit.to <= task.end);
  return tasksIn(before).filter(concerns).map(task => ({ task: asRecord(task), patch: key ? { [key]: null } : {} }));
}

function refusalOf({ actor, isAdmin, ...choice }) {
  configurePermissions({ isAdmin });
  for (const { task, patch } of changesOf(choice)) {
    try { assertCanEdit(task, actor, patch); }
    catch {
      const { owner, permission, assignees, editors } = task.values, others = permission === "participants" && !canEdit(task, actor) ? [...assignees, ...editors] : [];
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

module.exports = { readableTaskNote, writableTaskNote, recordedTask, refusalOf, assertRelationsKept };
