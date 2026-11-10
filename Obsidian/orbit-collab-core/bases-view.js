"use strict";
const { BasesView, Notice, setIcon } = require("obsidian");
const { safePath, within } = require("./markdown");
const { place } = require("./store-layout");
const { t } = require("./i18n");
// The members chosen for a row's task, saved against the task as it is now: the heads of a member task note change with
// any block in it, so the check is that the assignees are still the ones the picker started from. Failures show a
// Notice (a Base has no inline status line).
function assign(plugin, task, selected) {
  const fail = error => { new Notice(t(error instanceof Error ? error.message : "The action could not be completed.")); };
  try {
    const live = plugin.provider(), current = live?.get?.("task", task.id);
    if (!live?.workspace || !current) throw new Error("This task is no longer available.");
    if (JSON.stringify(current.assignees || []) !== JSON.stringify(task.assignees || [])) throw new Error("The task changed since it was displayed. Review it and try again.");
    return Promise.resolve(live.workspace.updateTask(task.id, { assignees: selected }, { expectedHeads: current.heads })).catch(fail);
  } catch (error) { fail(error); return undefined; }
}

// Feature-detected: older supported Obsidian versions keep the ordinary board.
function registerBoardBase(plugin) {
  if (typeof BasesView !== "function" || typeof plugin.registerBasesView !== "function") return false;
  class OrbitTaskBase extends BasesView {
    constructor(controller, parent) {
      super(controller); this.type = "orbit-board"; this.plugin = plugin; this.root = parent.createDiv("orbit-board orbit-bases-view");
      for (const name of ["orbit-workspace:changed", "orbit-identity:changed"]) this.registerEvent(plugin.app.workspace.on(name, () => this.onDataUpdated()));
    }
    onDataUpdated() {
      const api = plugin.provider(); this.root.empty();
      if (!api?.workspace) { this.root.createEl("p", { text: t("Enable Orbit Identity to connect these notes to the board.") }); return; }
      const fragment = this.root.ownerDocument.createDocumentFragment();
      let count = 0;
      const indexed = new Map(api.workspace.list().filter(record => record.source.managed).map(record => [record.source.path, record]));
      for (const group of this.data?.groupedData || []) {
        for (const entry of group.entries) {
          // Only copy immutable paths. Bases entries are recreated after every query.
          const path = entry.file.path;
          if (!safePath(path) || !within(path, place("tasks"))) continue;
          const task = indexed.get(path);
          if (!task || ++count > 500) continue;
          const row = this.root.ownerDocument.createElement("div"); row.className = "orbit-bases-row";
          const checkbox = row.createEl("input", { type: "checkbox" }); checkbox.checked = task.values.status === "done"; checkbox.setAttribute("aria-label", t("Toggle {title}", { title: task.values.title }));
          // Explicit-action errors only: a Base has no inline status line.
          checkbox.addEventListener("change", async () => {
            checkbox.disabled = true;
            try { await plugin.provider().workspace.toggleTask(task.id, task.heads); }
            catch (error) { new Notice(t(error.message)); checkbox.checked = !checkbox.checked; }
            finally { checkbox.disabled = false; }
          });
          const link = row.createEl("button", { cls: "orbit-board-card-title", text: task.values.title });
          link.addEventListener("click", () => { void plugin.openTask(task.id).catch(e => new Notice(t(e.message))); });
          row.createSpan({ cls: "orbit-board-chip", text: t(task.values.status) });
          const people = row.createSpan({ cls: "orbit-board-people" });
          for (const id of task.assignees.length ? task.assignees : [""]) api.renderPerson(people, id, { onClick: () => plugin.provider().pickMembers(task.assignees, selected => assign(plugin, task, selected)) });
          const source = row.createEl("button", { cls: "clickable-icon" }); source.setAttribute("aria-label", t("Open task note")); setIcon(source, "arrow-up-right");
          source.addEventListener("click", () => { void plugin.provider().workspace.openSource(task.id).catch(e => new Notice(t(e.message))); });
          fragment.appendChild(row);
        }
      }
      this.root.appendChild(fragment);
      if (count > 500) this.root.createEl("p", { text: t("Showing 500 task notes. Narrow this Base's filters to show the remaining results.") });
      if (!count) this.root.createEl("p", { text: t("No indexed task notes in this Base. Refresh the watched folders, or create a task from Orbit Board.") });
    }
    onunload() { this.root.remove(); }
  }
  return plugin.registerBasesView("orbit-board", { name: "Orbit Board", icon: "list-checks", factory: (controller, parent) => new OrbitTaskBase(controller, parent) });
}
module.exports = { registerBoardBase };
