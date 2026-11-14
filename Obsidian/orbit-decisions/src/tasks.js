"use strict";

// Linked tasks: the shared task picker as a chip, readable task titles for selectors, and the check before linking one.
const { t } = require("../../orbit-core/runtime/i18n");
const { pickTasks, chipList, taskItem } = require("../../orbit-core/collab/pickers");
const { element, kitButton } = require("./ui");
const { hasConflicts } = require("./vote-view");
const { provider } = require("./providers");

// The shared task picker as one removable chip and a quiet Link task / Change button. `choose(id)` saves ("" unlinks).
function taskChooser(app, box, { taskId = "", locked = false, choose, open = null }) {
  box.replaceChildren();
  const api = provider(app), linked = taskId ? api?.get("task", taskId) : null;
  if (taskId) chipList(box, { items: [{ id: taskId, label: linked ? taskItem(linked).title : t("Linked task unavailable"), icon: "list-checks", onOpen: linked && open ? () => open(taskId) : null }],
    disabled: locked, onRemove: () => choose("") });
  if (locked) { if (!taskId) element(box, "span", t("None"), "orbit-decisions-fact"); return; }
  const button = kitButton(box, taskId ? "Change" : "Link task", () => pickTasks(app, { tasks: (api?.list("task") || []).filter(task => !hasConflicts(task)), selected: taskId ? [taskId] : [],
    title: t("Linked task"), onApply: id => choose(id) }), { icon: taskId ? "" : "list-checks", mods: ["quiet", "small"] });
  if (!api) {
    button.disabled = true;
    button.title = t("Enable Orbit Identity with API v1, then refresh this decision.");
  }
}

function tasksFor(api) {
  const tasks = (api?.list("task") || []).filter(task => !hasConflicts(task))
    .map(task => ({ id: task.id, title: task.values.title || t("Untitled task"),
      context: task.source && !task.source.managed ? `${task.source.path}:${task.source.line + 1}`
        : [task.values.project, task.values.cycle, task.values.assignee ? `@${task.values.assignee}` : ""].filter(Boolean).join(" / ") }))
    .sort((left, right) => left.title.localeCompare(right.title) || left.id.localeCompare(right.id));
  const titles = new Map();
  for (const task of tasks) titles.set(task.title, (titles.get(task.title) || 0) + 1);
  const labels = tasks.map(task => titles.get(task.title) > 1 && task.context ? `${task.title} — ${task.context}` : task.title);
  const totals = new Map(), seen = new Map();
  for (const label of labels) totals.set(label, (totals.get(label) || 0) + 1);
  return tasks.map((task, index) => {
    const label = labels[index];
    let number = (seen.get(label) || 0) + 1;
    while (totals.has(`${label} (${number})`)) number++;
    seen.set(label, number);
    return { id: task.id, title: totals.get(label) > 1 ? `${label} (${number})` : label };
  });
}

function checkTask(api, id) {
  if (!id) return;
  const task = api.get("task", id);
  if (!task || hasConflicts(task)) throw new Error("Choose an existing, conflict-free task, or remove the task link.");
}

module.exports = { taskChooser, tasksFor, checkTask };
