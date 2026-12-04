"use strict";

const { t } = require("../../orbit-core/runtime/i18n");
const { pickTasks, chipList, taskItem } = require("../../orbit-core/collab/pickers");
const { element, kitButton } = require("./ui");
const { hasConflicts } = require("./vote-view");
const { provider } = require("./providers");

function taskChooser(app, box, { taskId = "", locked = false, choose, open = null }) {
  box.replaceChildren();
  const api = provider(app), linked = taskId ? api?.get("task", taskId) : null;
  if (taskId) {
    chipList(box, {
      items: [{ id: taskId, label: linked ? taskItem(linked).title : t("Linked task unavailable"), icon: "list-checks", onOpen: linked && open ? () => open(taskId) : null }],
      disabled: locked, onRemove: () => choose(""),
    });
  }
  if (locked) { if (!taskId) element(box, "span", t("None"), "od-fact"); return; }
  const btn = kitButton(box, taskId ? "Change" : "Link task", () => pickTasks(app, {
    tasks: (api?.list("task") || []).filter(item => !hasConflicts(item)), selected: taskId ? [taskId] : [], title: t("Linked task"), onApply: choose,
  }), { icon: taskId ? "" : "list-checks", mods: ["quiet", "small"] });
  if (!api) { btn.disabled = true; btn.title = t("Enable Orbit Identity with API v1, then refresh this decision."); }
}

function tasksFor(api) {
  const list = (api?.list("task") || []).filter(x => !hasConflicts(x)).map(x => ({
    id: x.id, title: x.values.title || t("Untitled task"),
    ctx: x.source && !x.source.managed ? `${x.source.path}:${x.source.line + 1}` : [x.values.project, x.values.cycle, x.values.assignee ? `@${x.values.assignee}` : ""].filter(Boolean).join(" / "),
  })).sort((a, b) => a.title.localeCompare(b.title) || a.id.localeCompare(b.id));
  const counts = new Map(), totals = new Map(), seen = new Map();
  for (const x of list) counts.set(x.title, (counts.get(x.title) || 0) + 1);
  const labels = list.map(x => (counts.get(x.title) > 1 && x.ctx ? `${x.title} — ${x.ctx}` : x.title));
  for (const l of labels) totals.set(l, (totals.get(l) || 0) + 1);
  return list.map((x, i) => {
    const l = labels[i];
    let n = (seen.get(l) || 0) + 1;
    while (totals.has(`${l} (${n})`)) n++;
    seen.set(l, n);
    return { id: x.id, title: totals.get(l) > 1 ? `${l} (${n})` : l };
  });
}

function checkTask(api, id) {
  if (!id) return;
  const task = api.get("task", id);
  if (!task || hasConflicts(task)) throw new Error("Choose an existing, conflict-free task, or remove the task link.");
}

module.exports = { taskChooser, tasksFor, checkTask };
