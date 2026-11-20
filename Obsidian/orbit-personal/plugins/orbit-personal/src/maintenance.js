"use strict";
// Rebuilding this device's caches, and the dialog that lists the record service's problems and offers the rebuild. A
// rebuild forgets the path checks and what the task history reader kept in memory, then reads the vault again (or
// finishes a start that did not complete). Nothing in the vault changes.
const { Modal } = require("obsidian");
const { forgetPhysicalPaths } = require("../../../../orbit-core/markdown/markdown");
const { t } = require("../../../../orbit-core/runtime/i18n");
const { messageOf, button, banner } = require("./ui");

// maintenance.rebuild: resolves with { rebuilt }, the caches that were rebuilt. A rebuild that runs is joined.
function rebuild(plugin) {
  plugin.assertActive();
  if (!plugin.rebuilding) plugin.rebuilding = rebuildNow(plugin).finally(() => { plugin.rebuilding = null; });
  return plugin.rebuilding;
}
async function rebuildNow(plugin) {
  const span = plugin.logger?.span?.("maintenance.rebuild"), rebuilt = ["path-checks"];
  forgetPhysicalPaths();
  const history = plugin.workspaceService?.historyStore;
  if (typeof history?.reset === "function") { history.reset(); rebuilt.push("history-cache"); }
  await plugin.refresh();
  rebuilt.push("tasks");
  span?.end?.({ rebuilt: rebuilt.length });
  return { rebuilt };
}

// The problems of the record service (the status bar item opens this dialog, and so does the command Rebuild caches),
// and the rebuild.
class StatusModal extends Modal {
  constructor(plugin) { super(plugin.app); this.plugin = plugin; this.busy = false; this.done = false; this.error = ""; }
  onOpen() {
    this.plugin.dialogs.add(this);
    this.modalEl.addClass("orbit-ui-modal", "orbit-personal-dialog");
    this.titleEl.setText("Orbit Personal");
    this.render();
  }
  // The record service changed: the problems show as they are now, unless a rebuild runs.
  refresh() { if (!this.busy) this.render(); }
  render() {
    const content = this.contentEl, problems = this.plugin.problems();
    content.empty();
    const section = content.createDiv({ cls: "orbit-ui-modal-section" });
    if (this.error) banner(section, "error", this.error);
    else if (this.done) banner(section, "success", t("Caches rebuilt."));
    for (const problem of problems) banner(section, "error", problem);
    if (!problems.length && !this.done && !this.error) section.createDiv({ cls: "orbit-ui-empty", text: t("Nothing to report.") });
    section.createDiv({ cls: "orbit-ui-field-help", text: t("Rebuilding reads the tasks and their history again on this device. Your notes stay as they are.") });
    const footer = content.createDiv({ cls: "orbit-ui-modal-footer" });
    footer.createDiv({ cls: "orbit-ui-spacer" });
    button(footer, t("Close"), () => this.close(), { quiet: true });
    const run = button(footer, t("Rebuild caches"), () => { void this.rebuild(run); }, { primary: true });
  }
  async rebuild(control) {
    if (this.busy) return;
    this.busy = true; this.done = false; this.error = "";
    control.disabled = true; control.classList.add("is-loading"); control.setAttribute("aria-busy", "true");
    try { await rebuild(this.plugin); this.done = true; }
    catch (error) { this.error = messageOf(error); }
    finally { this.busy = false; if (!this.plugin.disposed) this.render(); }
  }
  onClose() { this.contentEl.empty(); this.plugin.dialogs.delete(this); }
}

module.exports = { rebuild, StatusModal };
