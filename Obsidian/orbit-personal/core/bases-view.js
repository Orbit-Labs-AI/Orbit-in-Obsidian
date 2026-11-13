"use strict";
const { BasesView, Notice } = require("obsidian");
const { safePath, within } = require("./markdown");
const { place } = require("./store-layout");
const { t } = require("./i18n");
const kit = require("./ui-kit");
const { statusChip } = require("./pickers");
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
      for (const name of ["orbit-workspace:changed", "orbit-personal:changed"]) this.registerEvent(plugin.app.workspace.on(name, () => this.onDataUpdated()));
    }
    // The UI kit's rows (ui-kit.js) on one grid: the done box, the title (the row opens the task on click or Enter), the
    // state chip, the assignees and, on hover, the button that opens the task's note.
    onDataUpdated() {
      const api = plugin.provider(); this.root.empty();
      if (!api?.workspace) { kit.empty(this.root, { icon: "list-checks", text: t("Enable Orbit Identity to connect these notes to the board.") }); return; }
      const fragment = this.root.ownerDocument.createDocumentFragment(), list = kit.rows(fragment, { cols: "16px minmax(0, 1fr) auto auto 24px" });
      let count = 0;
      const indexed = new Map(api.workspace.list().filter(record => record.source.managed).map(record => [record.source.path, record]));
      for (const group of this.data?.groupedData || []) {
        for (const entry of group.entries) {
          // Only copy immutable paths. Bases entries are recreated after every query.
          const path = entry.file.path;
          if (!safePath(path) || !within(path, place("tasks"))) continue;
          const task = indexed.get(path);
          if (!task || ++count > 500) continue;
          const row = kit.row(list, { onOpen: () => { void plugin.openTask(task.id).catch(e => new Notice(t(e.message))); } });
          row.classList.add("orbit-bases-row");
          const checkbox = kit.cell(row, "mod-icon").createEl("input", { type: "checkbox" }); checkbox.checked = task.values.status === "done"; checkbox.setAttribute("aria-label", t("Toggle {title}", { title: task.values.title }));
          // Explicit-action errors only: a Base has no inline status line.
          checkbox.addEventListener("change", async () => {
            checkbox.disabled = true;
            try { await plugin.provider().workspace.toggleTask(task.id, task.heads); }
            catch (error) { new Notice(t(error.message)); checkbox.checked = !checkbox.checked; }
            finally { checkbox.disabled = false; }
          });
          kit.cell(row, "mod-title", task.values.title);
          // The state's label in its tone (the row showed the raw status ID before).
          const state = statusChip(task);
          kit.el(kit.cell(row, "mod-chips"), "span", "orbit-ui-chip", state.text).dataset.tone = state.tone;
          const pick = () => plugin.provider().pickMembers(task.assignees, selected => assign(plugin, task, selected)), people = kit.cell(row, "mod-icon");
          if (task.assignees.length) kit.avatarStack(people, task.assignees, { renderPerson: (to, login) => api.renderPerson(to, login, { onClick: pick }) });
          else api.renderPerson(people, "", { onClick: pick });
          kit.iconButton(kit.cell(row, "mod-actions"), { icon: "arrow-up-right", label: t("Open task note"), size: "small",
            onClick: () => { void plugin.provider().workspace.openSource(task.id).catch(e => new Notice(t(e.message))); } });
        }
      }
      this.root.appendChild(fragment);
      if (count > 500) this.root.createEl("p", { cls: "orbit-ui-meta", text: t("Showing 500 task notes. Narrow this Base's filters to show the remaining results.") });
      if (!count) kit.empty(this.root, { icon: "list-checks", text: t("No indexed task notes in this Base. Refresh the watched folders, or create a task from Orbit Board.") });
    }
    onunload() { this.root.remove(); }
  }
  return plugin.registerBasesView("orbit-board", { name: "Orbit Board", icon: "list-checks", factory: (controller, parent) => new OrbitTaskBase(controller, parent) });
}
module.exports = { registerBoardBase };
