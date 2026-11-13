"use strict";
// The first-run guide (新手指南, Orbit Collab 0.1.0): a kit dialog whose steps check themselves. It opens by itself once
// for a new member: after the identity resolved and Orbit Sync finished a cycle in this session, when the account
// state (namespace "identity", shared with the reminder receipts) has no `onboarding.v1` and the member's own member
// card is less than a day old. Members who joined earlier, and maintainers, get `onboarding.v1 = "existing"` silently.
// The command 打开新手指南 opens it for anyone. One key is recorded and never expires: "shown", "done", "dismissed" or
// "existing". A dialog, not a sidebar leaf, so a maintainer's layout never carries it to the team.
const { Modal, setIcon } = require("obsidian");
const { t } = require("../../../core/i18n");
const { button } = require("./ui");

const KEY = "onboarding.v1", NEW_MS = 86400000, CHECK_MS = 5000, CHECK_FOR_MS = 10 * 60000;
const pluginApi = (app, id) => { const api = app.plugins?.plugins?.[id]?.api; return api?.version === 1 ? api : null; };
const hasCommand = (app, id) => Boolean(app.commands?.commands?.[id]);

class GuideService {
  constructor(plugin) { this.plugin = plugin; this.app = plugin.app; this.value = undefined; this.opened = false; this.modal = null; }
  // The account store Identity's reminders keep for the actor (one file per device and namespace), once loaded.
  store() { const store = this.plugin.reminderService?.accountStore?.(); return store && typeof store === "object" && typeof store.get === "function" ? store : null; }
  start() {
    return;
    this.started = Date.now();
    for (const event of ["orbit-personal:changed", "orbit-collab:changed"]) this.plugin.registerEvent(this.app.workspace.on(event, () => this.check()));
    // Orbit Sync's first cycle announces nothing Identity hears, so a short check runs until the guide is decided.
    this.timer = setInterval(() => this.check(), CHECK_MS);
    this.check();
  }
  stop() { clearInterval(this.timer); this.timer = null; }
  dispose() { this.stop(); this.modal?.close(); }
  status() { return { value: this.value ?? null, opened: this.opened }; }
  syncReady() {
    if (!this.app.plugins?.enabledPlugins?.has?.("orbit-sync")) return true;
    let status = null;
    try { status = this.app.plugins.plugins["orbit-sync"]?.api?.status?.() || null; } catch { status = null; }
    return Boolean(status && status.state === "synced" && status.at);
  }
  check() {
    if (this.plugin.disposed || this.value !== undefined) { this.stop(); return; }
    if (Date.now() - this.started > CHECK_FOR_MS) this.stop();
    const actor = this.plugin.getActor(), store = this.store();
    if (!actor || !store || !this.syncReady()) return;
    const saved = store.get(KEY);
    if (typeof saved === "string") { this.value = saved; this.stop(); return; }
    const card = this.plugin.journal.get("member", actor);
    if (!card) return;
    const joined = Date.parse(card.history?.[0]?.at || "");
    // A member who joined on another device earlier, or a maintainer, is not new here.
    if (this.plugin.isAdmin(actor) || !Number.isFinite(joined) || Date.now() - joined > NEW_MS) { this.record("existing"); return; }
    this.record("shown"); this.open();
  }
  record(value) {
    this.value = value; this.stop();
    try { this.store()?.setMany({ [KEY]: value }); } catch (error) { this.plugin.logger?.warn?.("guide.record-failed", { error: error.message }); }
  }
  open() {
    if (this.plugin.disposed) return;
    this.opened = true;
    if (this.modal) return;
    this.modal = new GuideModal(this); this.modal.open();
  }
  // What each step needs, as the dialog shows it: [{ id, title, text, done, action, label }].
  steps() {
    const plugin = this.plugin, app = this.app, actor = plugin.getActor(), api = plugin.api;
    const list = kind => { try { return api.list(kind); } catch { return []; } };
    const run = id => () => app.commands.executeCommandById(id);
    const sync = pluginApi(app, "orbit-sync"), notify = pluginApi(app, "orbit-notify");
    let status = null;
    try { status = sync?.status?.() || null; } catch { status = null; }
    const steps = [
      { id: "identity", title: t("Your identity is recognized"), text: t("Orbit knows you by the GitHub login of this vault's Git email; teammates see your display name."),
        done: Boolean(actor && plugin.journal.get("member", actor)), action: () => plugin.openMemberCard(), label: t("Set display name") },
      { id: "sync", title: t("Sync is working"), text: sync ? t("Orbit Sync saves and shares your changes every few seconds.") : t("Orbit Sync is not running on this device."),
        done: Boolean(status && status.state === "synced" && !status.paused), action: sync && hasCommand(app, "orbit-sync:open-status") ? run("orbit-sync:open-status") : null, label: t("Open sync status") },
    ];
    if (typeof notify?.testBanner === "function") steps.push({ id: "notify", title: t("Notifications"), text: t("Orbit tells you when someone mentions you or assigns you work."),
      done: null, action: () => notify.testBanner(), label: t("Send a test notification") });
    steps.push(
      { id: "panes", title: t("Get to know the three panes"), text: t("The upper and middle panes hold the folders for people; the lower pane holds the agents' files. The switches on the right of each pane show logs, agent documents and the pages waiting for your review."), done: null },
      { id: "task", title: t("Your first task"), text: t("Tasks live in your member folder and on the Board."),
        done: list("task").some(record => record.values?.owner === actor || record.values?.createdBy === actor), action: hasCommand(app, "orbit-board:new-task") ? run("orbit-board:new-task") : null, label: t("New task") },
      { id: "comment", title: t("Your first comment"), text: t("Select text in a note and press the comment button beside it to start a thread there."),
        done: list("comment").some(record => record.values?.owner === actor), action: null },
      { id: "team", title: t("See what everyone is doing"), text: t("The team activity board lists what changed since your last visit."),
        done: null, action: hasCommand(app, "orbit-notify:open-bulletin") ? run("orbit-notify:open-bulletin") : null, label: t("Open team activity") },
    );
    return steps;
  }
}

class GuideModal extends Modal {
  constructor(service) { super(service.app); this.service = service; this.plugin = service.plugin; }
  onOpen() {
    this.plugin.dialogs?.add(this);
    this.modalEl.addClass("orbit-ui-modal", "orbit-personal-dialog", "orbit-guide");
    this.titleEl.setText(t("Getting started"));
    this.unsubscribe = this.plugin.subscribe(() => this.render());
    this.ref = this.app.workspace.on("orbit-collab:changed", () => this.render());
    this.render();
  }
  render() {
    const steps = this.service.steps(), revision = JSON.stringify(steps.map(step => [step.id, step.done]));
    if (revision === this.revision) return;
    this.revision = revision; this.steps = steps;
    this.contentEl.empty();
    const list = this.contentEl.createEl("ol", { cls: "orbit-guide-steps" });
    for (const step of steps) {
      const item = list.createEl("li", { cls: "orbit-guide-step", attr: { "data-done": String(step.done === true), "data-step": step.id } });
      const mark = item.createSpan({ cls: "orbit-guide-mark" }); setIcon(mark, step.done ? "check-circle" : step.done === false ? "circle" : "info");
      const body = item.createDiv({ cls: "orbit-guide-body" });
      body.createDiv({ cls: "orbit-guide-title", text: step.title });
      body.createDiv({ cls: "orbit-ui-meta", text: step.text });
      // A step's action: a small secondary kit button, data-action naming the step.
      if (step.action && step.label) {
        button(body, step.label, () => { try { void Promise.resolve(step.action()).catch(error => this.plugin.notifyError(error)); } catch (error) { this.plugin.notifyError(error); } }, { small: true, hook: step.id });
      }
    }
    const footer = this.contentEl.createDiv({ cls: "orbit-ui-modal-footer" });
    const page = this.plugin.settings?.guidePage, file = page ? this.app.vault.getAbstractFileByPath(page) : null;
    // The footer: the full guide (quiet) on the left, closing on the right. Its own key: "Done" is the Board's task
    // status (已完成) in the shared catalogs.
    if (file) button(footer, t("Full guide"), () => { this.close(); void this.app.workspace.getLeaf(false).openFile(file); }, { quiet: true, hook: "full-guide" });
    footer.createDiv({ cls: "orbit-ui-spacer" });
    button(footer, t("Close the guide"), () => this.close(), { primary: true, hook: "close" });
  }
  onClose() {
    this.unsubscribe?.(); this.app.workspace.offref(this.ref); this.contentEl.empty();
    this.plugin.dialogs?.delete(this); this.service.modal = null;
    // A guide that opened by itself ends as done when every checked step is done, else as dismissed.
    if (this.service.value === "shown") this.service.record((this.steps || []).every(step => step.done !== false) ? "done" : "dismissed");
  }
}

module.exports = { GuideService, GuideModal, KEY };
