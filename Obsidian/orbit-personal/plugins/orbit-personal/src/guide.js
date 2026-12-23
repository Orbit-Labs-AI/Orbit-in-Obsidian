"use strict";
const { Modal, setIcon } = require("obsidian");
const { t } = require("../../../../orbit-core/runtime/i18n");
const { button } = require("./ui");

const SHOWN = "shown", DISMISSED = "dismissed", EXISTING = "existing";
const GUIDE_VALUES = Object.freeze([SHOWN, DISMISSED, EXISTING]);
const ARRIVED = Object.freeze([
  ["orbit-personal", "database", "Keeps your tasks, reminders, reviews and comments in the vault, shows the history of each note and answers your agents' requests."],
  ["orbit-board", "kanban-square", "Your tasks and the pages that wait for your review."],
  ["orbit-notify", "bell", "What is due, what your agents sent and commented, and what changed in the vault."],
  ["orbit-split-explorer", "panels-left-bottom", "The file list in a section for your notes and one for your agents' files."],
  ["orbit-diagrams", "git-branch", "Mermaid diagrams and heatmaps in your theme colors with full-size zoom."],
  ["orbit-pdf", "file-down", "Exports a note to PDF as it looks on screen."],
  ["orbit-projects", "folder-git-2", "Connects vault folders to GitHub pull requests, issues and publishing."],
  ["orbit-tweet-card", "link-2", "Turns links on their own line into rich preview cards."],
]);

function inMainWindow(task) {
  const main = typeof window === "undefined" ? null : window, active = main?.activeWindow;
  if (!main || !active || active === main) return task();
  const activeDoc = main.activeDocument;
  try { main.activeWindow = main;
  main.activeDocument = main.document;
  return task();
  } finally {
    main.activeWindow = active;
    main.activeDocument = activeDoc;
    }
}

class GuideService {
  constructor(plugin) { Object.assign(this, { plugin, app: plugin.app, modal: null, checked: false, disposed: false }); }
  value() { const v = this.plugin.settings?.guide; return GUIDE_VALUES.includes(v) ? v : null; }
  status() { return { value: this.value(), open: Boolean(this.modal) }; }
  async record(v) {
    if (this.value() === v || this.disposed || this.plugin.disposed) return;
    try { await this.plugin.updateSettings({ guide: v }); }
    catch (e) { this.plugin.logger?.warn?.("guide.record-failed", { error: e?.name || "Error" }); }
  }
  async check({ created = false } = {}) {
    if (this.checked || this.disposed || this.plugin.disposed || this.plugin.settingsUnreadable) return false;
    this.checked = true;
    const v = this.value();
    if (v === DISMISSED || v === EXISTING) return false;
    if (v === null && !created) { await this.record(EXISTING); return false; }
    if (v === null) await this.record(SHOWN);
    if (this.disposed || this.plugin.disposed) return false;
    this.open();
    return true;
  }
  open() {
    if (this.disposed || this.plugin.disposed) return null;
    if (this.modal) return this.modal;
    const modal = new GuideModal(this);
    this.modal = modal;
    inMainWindow(() => modal.open());
    return modal;
  }
  closed(modal) {
    if (this.modal === modal) this.modal = null;
    if (!this.disposed && !this.plugin.disposed && this.value() !== DISMISSED) void this.record(DISMISSED);
  }
  dispose() { this.disposed = true; const m = this.modal; this.modal = null; m?.close(); }
  arrived() {
    const manifests = this.app.plugins?.manifests || {}, enabled = this.app.plugins?.enabledPlugins;
    return ARRIVED.filter(([id]) => manifests[id] && (!enabled?.has || enabled.has(id))).map(([id, icon, text]) => ({ id, icon, name: manifests[id].name || id, text: t(text) }));
  }
  steps() {
    const app = this.app, plugin = this.plugin, enabled = app.plugins?.enabledPlugins;
    const has = id => Boolean(enabled?.has?.(id.slice(0, id.indexOf(":")))), run = id => () => app.commands?.executeCommandById(id);
    let hasTask = false;
    try { hasTask = typeof plugin.workspaceService?.hasAny === "function" ? plugin.workspaceService.hasAny() : (plugin.workspaceService?.list?.() || []).length > 0;
    } catch {}
    const file = app.workspace?.getActiveFile?.(), note = file && file.extension === "md" ? file : null;
    return [
      { id: "task", title: t("Your first task"), text: t("Tasks live in your task list and on the Board; Orbit reminds you when one is due."),
        done: hasTask, action: has("orbit-board:new-task") ? run("orbit-board:new-task") : null, label: t("New task") },
      { id: "notify",
        title: t("What needs you"), text: t("Orbit Notify lists what is due, the pages that wait for your review, and what your agents sent and commented."),
        done: null, action: has("orbit-notify:open-inbox") ? run("orbit-notify:open-inbox") : null, label: t("Open notifications") },
      { id: "history", title: t("The history of a note"),
        text: t("Every version that Git, Obsidian Sync or File recovery keeps, in one timeline. Open it from a note's menu or the command palette."),
        done: null, action: note ? () => plugin.openHistory(note.path) : null, label: t("Show the history of this note") },
      { id: "agents",
        title: t("Your agents"),
        text: t("Agents reach Orbit through agent.mjs from the release: they keep your tasks, ask for your review, send notices and comment on passages of your notes."),
        done: null, action: null },
    ];
  }
}

class GuideModal extends Modal {
  constructor(service) { super(service.app); this.service = service; this.plugin = service.plugin; }
  onOpen() {
    this.plugin.dialogs?.add(this);
    this.modalEl.addClass("orbit-ui-modal", "orbit-personal-dialog", "orbit-personal-guide");
    this.titleEl.setText(t("Getting started"));
    this.titleEl.id = "orbit-personal-guide-title";
    this.modalEl.setAttribute("role", "dialog");
    this.modalEl.setAttribute("aria-modal", "true");
    this.modalEl.setAttribute("aria-labelledby", this.titleEl.id);
    this.unsubscribe = this.plugin.subscribe?.(() => this.render());
    this.render(true);
  }
  render(force = false) {
    const steps = this.service.steps(), arrived = this.service.arrived();
    const rev = JSON.stringify([arrived.map(x => x.id), steps.map(s => [s.id, s.done, s.text, s.label || "", Boolean(s.action)])]);
    if (!force && rev === this.revision) return;
    const doc = this.contentEl.ownerDocument, active = doc?.activeElement, focused = active && this.contentEl.contains(active) ? active.dataset?.action || "" : "";
    this.revision = rev;
    this.contentEl.empty();
    this.contentEl.createEl("p", { cls: "orbit-personal-guide-lead",
      text: t("Orbit in Obsidian Personal keeps your tasks, reviews, reminders, comments and the history of your notes in this vault, and lets your agents work with them.") });
    if (arrived.length) {
      const sec = this.contentEl.createDiv({ cls: "orbit-personal-guide-section" });
      const head = sec.createDiv({ cls: "orbit-personal-guide-heading", text: t("What arrived") });
      head.id = "orbit-personal-guide-arrived";
      const list = sec.createEl("ul", { cls: "orbit-personal-guide-list", attr: { "aria-labelledby": head.id } });
      for (const item of arrived) {
        const row = list.createEl("li", { cls: "orbit-personal-guide-item", attr: { "data-plugin": item.id } });
        setIcon(row.createSpan({ cls: "orbit-personal-guide-mark", attr: { "aria-hidden": "true" } }), item.icon);
        const body = row.createDiv({ cls: "orbit-personal-guide-body" });
        body.createDiv({ cls: "orbit-personal-guide-title", text: item.name });
        body.createDiv({ cls: "orbit-ui-meta", text: item.text });
      }
    }
    const sec = this.contentEl.createDiv({ cls: "orbit-personal-guide-section" });
    const head = sec.createDiv({ cls: "orbit-personal-guide-heading", text: t("Your first steps") });
    head.id = "orbit-personal-guide-steps";
    const list = sec.createEl("ol", { cls: "orbit-personal-guide-list", attr: { "aria-labelledby": head.id } });
    for (const step of steps) {
      const item = list.createEl("li", { cls: "orbit-personal-guide-item", attr: { "data-step": step.id, "data-done": String(step.done === true) } });
      const mark = item.createSpan({ cls: "orbit-personal-guide-mark", attr: { role: "img", "aria-label": step.done ? t("Done") : step.done === false
        ? t("To do") : t("Information") } });
      setIcon(mark, step.done ? "check-circle" : step.done === false ? "circle" : "info");
      mark.querySelector("svg")?.setAttribute("aria-hidden", "true");
      const body = item.createDiv({ cls: "orbit-personal-guide-body" });
      body.createDiv({ cls: "orbit-personal-guide-title", text: step.title });
      body.createDiv({ cls: "orbit-ui-meta", text: step.text });
      if (step.action && step.label) {
        const actions = body.createDiv({ cls: "orbit-personal-guide-actions" });
        button(actions,
          step.label, () => { this.close(); try { void Promise.resolve(step.action()).catch(e => this.plugin.notifyError(e)); } catch (e) { this.plugin.notifyError(e); } },
          { small: true, hook: step.id });
      }
    }
    const footer = this.contentEl.createDiv({ cls: "orbit-ui-modal-footer" });
    footer.createDiv({ cls: "orbit-ui-spacer" });
    button(footer, t("Close the guide"), () => this.close(), { primary: true, hook: "close" });
    if (focused) this.contentEl.querySelector(`[data-action="${focused}"]`)?.focus({ preventScroll: true });
  }
  onClose() { this.unsubscribe?.(); this.contentEl.empty(); this.plugin.dialogs?.delete(this); this.service.closed(this); }
}
module.exports = { GuideService, GuideModal, GUIDE_VALUES };
