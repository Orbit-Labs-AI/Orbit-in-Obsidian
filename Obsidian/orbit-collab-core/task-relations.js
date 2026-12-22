"use strict";

const { canEdit } = require("./permissions");
const { refusal } = require("./task-graph");

const ids = value => (Array.isArray(value) ? value.filter(id => typeof id === "string" && id) : []);

function assertRelations(task, values, previous, { actor, tasks }) {
  const before = previous || {}, parent = values.parentId && values.parentId !== (before.parentId || "") ? values.parentId : "";
  const [blockers, related] = ["blockedBy", "related"].map(key => ids(values[key]).filter(id => !ids(before[key]).includes(id)));
  if (!parent && !blockers.length && !related.length) return;
  const draft = {
    ...task,
    values: {
      ...values, parentId: parent ? "" : values.parentId || "",
      blockedBy: ids(values.blockedBy).filter(id => !blockers.includes(id)), related: ids(values.related).filter(id => !related.includes(id)),
    },
  };
  const records = [...tasks().filter(other => other.id !== task.id), draft];
  const check = (kind, from, to) => { const reason = refusal(records, kind, from, to); if (reason) throw new Error(reason); };
  if (parent) {
    check("parent", parent, task.id);
    const target = records.find(other => other.id === parent);
    if (["owner", "participants"].includes(target?.values?.permission) && !canEdit(target, actor)) {
      throw Object.assign(new Error("Only the people who may edit “{title}” can give it subtasks."), { values: { title: String(target.values.title || "") } });
    }
    draft.values.parentId = parent;
  }
  for (const other of blockers) { check("blocks", other, task.id); draft.values.blockedBy.push(other); }
  for (const other of related) check("related", task.id, other);
}

module.exports = { assertRelations };
