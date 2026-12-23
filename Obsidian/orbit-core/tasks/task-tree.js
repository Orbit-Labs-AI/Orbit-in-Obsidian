"use strict";

const TASK_KINDS = new Set(["task", "document-task", "todo"]);
const isTask = record => TASK_KINDS.has(record?.nativeKind);
const isInlineTask = record => Boolean(record?.source && !record.source.managed && !record.source.documentTask && !record.source.personal);

function parentsOf(tasks, find = () => null) {
  const own = new Map(tasks.map(task => [task.id, task])), parents = new Map(), taskOf = id => own.get(id) || find(id);
  const stored = id => { const up = taskOf(id)?.values?.parentId || ""; return up && up !== id && taskOf(up) ? up : ""; };
  for (const { id } of tasks) {
    const way = [];
    let at = id;
    for (; at && !parents.has(at); at = parents.get(at)) { parents.set(at, stored(at)); way.push(at); }
    const loop = way.indexOf(at);
    if (loop >= 0) parents.set(way.slice(loop).sort()[0], "");
  }
  return parents;
}

function depthIn(parents, id) {
  let depth = 0;
  for (let at = parents.get(id); at; at = parents.get(at)) depth++;
  return depth;
}

module.exports = { isTask, isInlineTask, parentsOf, depthIn };
