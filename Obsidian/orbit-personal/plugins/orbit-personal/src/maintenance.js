"use strict";
const { Modal } = require("obsidian");
const { forgetPhysicalPaths } = require("../../../../orbit-core/markdown/markdown");
const { t } = require("../../../../orbit-core/runtime/i18n");
const { messageOf, button, banner } = require("./ui");

function rebuild(plugin) {
  plugin.assertActive();
  return (plugin.rebuilding ||= rebuildNow(plugin).finally(() => { plugin.rebuilding = null; }));
}
async function rebuildNow(plugin) {
  const span = plugin.logger?.span?.("maintenance.rebuild"), rebuilt = ["path-checks"];
  forgetPhysicalPaths();
  if (typeof plugin.workspaceService?.historyStore?.reset === "function") {
    plugin.workspaceService.historyStore.reset();
    rebuilt.push("history-cache");
    }
  plugin.reviewService?.rebuildIndex?.();
  if (typeof plugin.choiceService?.reload === "function") { await plugin.choiceService.reload(); rebuilt.push("choices"); }
  if (typeof plugin.lifecycleService?.scanAttachments === "function") {
    await plugin.lifecycleService.scanAttachments();
    rebuilt.push("attachments");
    }
  await plugin.refresh();
  rebuilt.push("tasks");
  span?.end?.({ rebuilt: rebuilt.length });
  return { rebuilt };
}

class StatusModal extends Modal {
  constructor(plugin) { super(plugin.app); Object.assign(this, { plugin, busy: false, done: false, error: "" }); }
  onOpen() { this.plugin.dialogs.add(this);
  this.modalEl.addClass("orbit-ui-modal", "orbit-personal-dialog");
  this.titleEl.setText("Orbit in Obsidian Personal");
  this.render();
  }
  refresh() { if (!this.busy) this.render(); }
  render() {
    const content = this.contentEl, problems = this.plugin.problems();
    content.empty();
    const section = content.createDiv({ cls: "orbit-ui-modal-section" });
    if (this.error) banner(section, "error", this.error);
    else if (this.done) banner(section, "success", t("Caches rebuilt."));
    for (const p of problems) banner(section, "error", p);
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
    catch (e) { this.error = messageOf(e); }
    finally { this.busy = false; if (!this.plugin.disposed) this.render(); }
  }
  onClose() { this.contentEl.empty(); this.plugin.dialogs.delete(this); }
}
module.exports = { rebuild, StatusModal };
