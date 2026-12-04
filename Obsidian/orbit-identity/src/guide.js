"use strict";
const { Modal, setIcon } = require("obsidian");
const { t } = require("../../orbit-core/runtime/i18n");
const { button } = require("./ui");

const KEY = "onboarding.v1", NEW_MS = 86400000;
const PROGRESS_KEY = "orbit-guide-progress", PROGRESS_VERSION = 1, LOCAL_KEY = "orbit-guide";
const GUIDE_CHECK_EVENTS = Object.freeze(["orbit-identity:changed", "orbit-collab:changed", "orbit-sync:changed"]);
const PATHS = Object.freeze(["setup", "join", "tour"]);
const ARRIVED = Object.freeze([
  ["orbit-identity", "user-round", "Knows you by the Git identity of this vault and keeps the list of members."],
  ["orbit-sync", "refresh-cw", "Saves and shares every change through Git, a few seconds after you make it."],
  ["orbit-split-explorer", "panels-left-bottom", "Splits the file list into panes for people and a pane for agents."],
  ["orbit-board", "kanban-square", "Tasks, the pages waiting for review and the team's decisions."],
  ["orbit-notify", "bell", "Tells you what needs you and what changed."],
  ["orbit-comments", "message-square", "Threads on any passage of a page."],
  ["orbit-decisions", "vote", "Proposals that the team votes on."],
  ["orbit-projects", "github", "GitHub issues and pull requests next to the notes."],
  ["orbit-diagrams", "workflow", "Diagrams in the colors of your theme."],
  ["orbit-tweet-card", "rectangle-horizontal", "Posts shown as cards."],
]);
const pluginApi = (app, id) => { const api = app.plugins?.plugins?.[id]?.api; return api?.version === 1 ? api : null; };
const hasCommand = (app, id) => Boolean(app.commands?.commands?.[id]);
const LOGIN = /^[a-z\d](?:[a-z\d-]{0,38})$/;

function suiteName() {
  try {
    const name = require("../../orbit-collab-core/suite.json").name;
    return typeof name === "string" && name ? t(name) : "";
  } catch { return ""; }
}

function inMainWindow(task) {
  const main = typeof window === "undefined" ? null : window;
  const active = main?.activeWindow;
  if (!main || !active || active === main) return task();
  const activeDoc = main.activeDocument;
  try { main.activeWindow = main; main.activeDocument = main.document; return task(); } finally { main.activeWindow = active; main.activeDocument = activeDoc; }
}

function readProgress(raw) {
  let value = raw;
  if (typeof value === "string") { try { value = JSON.parse(value); } catch { return null; } }
  if (!value || typeof value !== "object" || value.v !== PROGRESS_VERSION) return null;
  return {
    path: PATHS.includes(value.path) ? value.path : null,
    seen: Array.isArray(value.seen) ? value.seen.filter(id => typeof id === "string").slice(0, 40) : [],
    tour: value.tour === "done" ? "done" : null,
    solo: value.solo === true,
  };
}

class GuideService {
  constructor(plugin) { this.plugin = plugin; this.app = plugin.app; this.value = undefined; this.opened = false; this.modal = null; this.tour = null; }
  store() { const store = this.plugin.reminderService?.accountStore?.(); return store && typeof store === "object" && typeof store.get === "function" ? store : null; }
  start() {
    if (this.started || this.plugin.disposed) return;
    this.started = true;
    for (const event of GUIDE_CHECK_EVENTS) this.plugin.registerEvent(this.app.workspace.on(event, () => this.check()));
    this.check();
  }
  dispose() { this.disposed = true; this.tour?.end(false); this.tour = null; this.modal?.close(); }
  status() { return { value: this.value ?? null, opened: this.opened, path: this.path(), progress: this.progress(), touring: Boolean(this.tour) }; }
  login() { const actor = this.plugin.getActor?.(); return typeof actor === "string" && LOGIN.test(actor) ? actor : ""; }
  progressKey() { const login = this.login(); return login ? `${PROGRESS_KEY}:${login}` : PROGRESS_KEY; }
  progress() { return readProgress(this.app.loadLocalStorage?.(this.progressKey())) || { path: null, seen: [], tour: null, solo: false }; }
  saveProgress(change) {
    const next = { ...this.progress(), ...change };
    this.app.saveLocalStorage?.(this.progressKey(), { v: PROGRESS_VERSION, path: next.path, seen: [...new Set(next.seen)], tour: next.tour, solo: next.solo });
    this.modal?.render(true);
    return next;
  }
  markSeen(id) { const progress = this.progress(); if (!progress.seen.includes(id)) this.saveProgress({ seen: [...progress.seen, id] }); }
  members() { try { return this.plugin.api?.getMembers?.() || []; } catch { return []; } }
  unconfigured() { return this.plugin.extension?.ready === true && Array.isArray(this.plugin.syncFileAdmins) && !(this.plugin.admins?.() || []).length; }
  path() {
    const saved = this.progress().path;
    if (saved) return saved;
    if (this.unconfigured()) return "setup";
    const actor = this.login(), card = actor ? this.plugin.journal?.get?.("member", actor) : null;
    const joined = Date.parse(card?.history?.[0]?.at || "");
    if (actor && !this.plugin.isAdmin?.(actor) && Number.isFinite(joined) && Date.now() - joined <= NEW_MS) return "join";
    return "tour";
  }
  syncReady() {
    if (!this.app.plugins?.enabledPlugins?.has?.("orbit-sync")) return true;
    let status = null;
    try { status = this.app.plugins.plugins["orbit-sync"]?.api?.status?.() || null; } catch { status = null; }
    return Boolean(status && status.state === "synced" && status.at);
  }
  updateWaiting() {
    const reloads = this.app.plugins?.plugins?.["orbit-sync"]?.configSync?.reloads;
    return reloads instanceof Map && reloads.size > 0;
  }
  check() {
    if (this.plugin.disposed || this.disposed || this.value !== undefined) return;
    if (this.unconfigured()) {
      const decided = this.savedDecision();
      if (decided && decided !== "shown") { this.value = decided; return; }
      this.saveProgress({ path: "setup" });
      this.record("shown"); this.open();
      return;
    }
    const actor = this.plugin.getActor(), store = this.store();
    if (!actor || !store || !this.syncReady()) return;
    const saved = this.savedDecision();
    if (saved && saved !== "shown") { this.value = saved; return; }
    const card = this.plugin.journal.get("member", actor);
    if (!card) return;
    const joined = Date.parse(card.history?.[0]?.at || "");
    if (this.plugin.isAdmin(actor) || !Number.isFinite(joined) || Date.now() - joined > NEW_MS) { this.record("existing"); return; }
    this.saveProgress({ path: "join" });
    this.record("shown"); this.open();
  }
  localKeys() { const login = this.login(); return login ? [`${LOCAL_KEY}:${login}`, LOCAL_KEY] : [LOCAL_KEY]; }
  savedDecision() {
    const store = this.store(), saved = store ? store.get(KEY) : undefined;
    if (typeof saved === "string") return saved;
    for (const key of this.localKeys()) { const local = this.app.loadLocalStorage?.(key); if (typeof local === "string") return local; }
    return null;
  }
  record(value) {
    this.value = value;
    this.app.saveLocalStorage?.(this.localKeys()[0], value);
    const store = this.store();
    if (!store) return;
    try { store.setMany({ [KEY]: value }); } catch (error) { this.plugin.logger?.warn?.("guide.record-failed", { error: error.message }); }
  }
  open() {
    if (this.plugin.disposed) return;
    this.opened = true;
    if (this.modal) return;
    this.tour?.end(false);
    this.modal = new GuideModal(this);
    inMainWindow(() => this.modal.open());
  }
  startTour({ resume = false } = {}) {
    if (this.plugin.disposed || this.disposed) return null;
    this.modal?.close();
    this.tour?.end(false);
    const { Tour, stepsFor } = require("./tour");
    const steps = stepsFor({ team: !this.progress().solo });
    const seen = new Set(this.progress().seen);
    const from = resume ? Math.max(0, steps.findIndex(step => !seen.has(step.id))) : 0;
    this.tour = new Tour(this.app, {
      steps, from, owner: this.plugin,
      onStep: id => this.markSeen(id),
      onEnd: ({ finished }) => {
        this.tour = null;
        if (finished) this.saveProgress({ tour: "done" });
        if (!this.disposed && !this.plugin.disposed) {
          const { toast } = require("../../orbit-core/ui/overlay");
          toast(this.app.workspace.containerEl, { text: finished ? t("Tour finished. Open the getting started guide again from the command palette or Identity's settings.") : t("Tour ended. Resume it any time from the getting started guide."), owner: this.plugin });
        }
      },
    }).start();
    return this.tour;
  }
  steps() {
    const plugin = this.plugin, app = this.app, actor = plugin.getActor(), api = plugin.api, path = this.path(), progress = this.progress();
    const list = kind => { try { return api.list(kind); } catch { return []; } };
    const run = id => () => app.commands.executeCommandById(id);
    const sync = pluginApi(app, "orbit-sync"), notify = pluginApi(app, "orbit-notify");
    let status = null;
    try { status = sync?.status?.() || null; } catch { status = null; }
    const { stepsFor } = require("./tour");
    const tourSteps = stepsFor({ team: !progress.solo }), seen = tourSteps.filter(step => progress.seen.includes(step.id)).length;
    const steps = [
      { id: "identity", title: t("Your identity is recognized"), text: t("Orbit knows you by the GitHub login of this vault's Git email; teammates see your display name."),
        done: Boolean(actor && plugin.journal.get("member", actor)), action: () => plugin.openMemberCard(), label: t("Set display name") },
    ];
    if (path === "setup") {
      steps.push({ id: "sync", title: t("Share the vault, or work alone for now"), text: progress.solo ? t("You work alone for now. Orbit Sync can share the vault later; its settings tell how.")
        : t("Orbit Sync shares the vault through a Git repository that your team can reach. You can also work alone for now and share it later."),
      done: progress.solo || Boolean(status && status.state === "synced" && !status.paused), action: progress.solo ? null : () => this.saveProgress({ solo: true }), label: t("Work alone for now"),
      secondary: sync && hasCommand(app, "orbit-sync:open-status") && !progress.solo ? { action: run("orbit-sync:open-status"), label: t("Open sync status"), hook: "sync-status" } : null });
      if (!progress.solo) steps.push({ id: "invite", title: t("Invite your team"), text: t("Give your teammates access to the vault's Git repository; each of them runs the installer and opens the vault, and Orbit adds them to the team."), done: this.members().length > 1, action: null });
    } else {
      steps.push({ id: "sync", title: t("Sync is working"), text: sync ? t("Orbit Sync saves and shares your changes every few seconds.") : t("Orbit Sync is not running on this device."),
        done: Boolean(status && status.state === "synced" && !status.paused), action: sync && hasCommand(app, "orbit-sync:open-status") ? run("orbit-sync:open-status") : null, label: t("Open sync status") });
      if (typeof notify?.testBanner === "function") steps.push({ id: "notify", title: t("Notifications"), text: t("Orbit tells you when someone mentions you or assigns you work."),
        done: null, action: () => notify.testBanner(), label: t("Send a test notification") });
    }
    steps.push({ id: "tour", title: t("A short tour"), text: t("{seen} of {total} stops seen. The tour points at each part of the interface; you can try it, step back or end the tour at any time.", { seen, total: tourSteps.length }),
      done: progress.tour === "done" || seen === tourSteps.length, action: () => this.startTour({ resume: seen > 0 && seen < tourSteps.length }), label: seen > 0 && seen < tourSteps.length ? t("Resume the tour") : t("Show me around") });
    if (path !== "setup" || !progress.solo) {
      steps.push({ id: "task", title: t("Your first task"), text: t("Tasks live in your member folder and on the Board."),
        done: list("task").some(record => record.values?.owner === actor || record.values?.createdBy === actor), action: hasCommand(app, "orbit-board:new-task") ? run("orbit-board:new-task") : null, label: t("New task") });
    }
    if (path === "tour") {
      steps.push({ id: "comment", title: t("Your first comment"), text: t("Select text in a note and press the comment button beside it to start a thread there."),
        done: list("comment").some(record => record.values?.owner === actor), action: null },
      { id: "team", title: t("See what everyone is doing"), text: t("The team activity board lists what changed since your last visit."),
        done: null, action: hasCommand(app, "orbit-notify:open-bulletin") ? run("orbit-notify:open-bulletin") : null, label: t("Open team activity") });
    }
    return steps;
  }
  arrived() {
    const manifests = this.app.plugins?.manifests || {}, enabled = this.app.plugins?.enabledPlugins;
    return ARRIVED.filter(([id]) => manifests[id] && (!enabled?.has || enabled.has(id))).map(([id, icon, text]) => ({ id, icon, name: manifests[id].name || id, text: t(text) }));
  }
}

class GuideModal extends Modal {
  constructor(service) { super(service.app); this.service = service; this.plugin = service.plugin; }
  onOpen() {
    this.plugin.dialogs?.add(this);
    this.modalEl.addClass("orbit-ui-modal", "orbit-identity-dialog", "orbit-guide");
    this.titleEl.setText(t("Getting started"));
    this.titleEl.id = `orbit-guide-title-${this.plugin.manifest?.id || "identity"}`;
    this.modalEl.setAttribute("role", "dialog");
    this.modalEl.setAttribute("aria-modal", "true");
    this.modalEl.setAttribute("aria-labelledby", this.titleEl.id);
    this.unsubscribe = this.plugin.subscribe(() => this.render());
    this.ref = this.app.workspace.on("orbit-collab:changed", () => this.render());
    this.syncRef = this.app.workspace.on("orbit-sync:changed", () => this.render());
    this.render();
  }
  render(force = false) {
    const steps = this.service.steps(), path = this.service.path(), waiting = this.service.updateWaiting();
    const revision = JSON.stringify([path, waiting, steps.map(step => [step.id, step.done, step.text, step.label || ""])]);
    if (!force && revision === this.revision) return;
    const active = this.contentEl.ownerDocument.activeElement, focused = active && this.contentEl.contains(active) ? active.dataset?.action || "" : "";
    this.revision = revision; this.steps = steps;
    this.contentEl.empty();
    this.modalEl.dataset.path = path;
    const intro = this.contentEl.createDiv({ cls: "orbit-guide-intro" });
    const product = suiteName();
    intro.createEl("p", { cls: "orbit-guide-lead", text: path === "join" ? t("Welcome to the team. {product} is already set up in this vault; these steps get you started.", { product })
      : path === "setup" ? t("{product} turns this vault into a workspace for a team: tasks, reviews, decisions, comments and notifications that travel with the notes through Git.", { product })
        : t("Everything {product} offers, and where to find it.", { product }) });
    const arrived = this.service.arrived();
    if (arrived.length && path !== "join") {
      const section = this.contentEl.createDiv({ cls: "orbit-guide-section" });
      section.createDiv({ cls: "orbit-guide-heading", text: t("What arrived") });
      const listEl = section.createEl("ul", { cls: "orbit-guide-arrived" });
      for (const item of arrived) {
        const row = listEl.createEl("li", { cls: "orbit-guide-plugin", attr: { "data-plugin": item.id } });
        const mark = row.createSpan({ cls: "orbit-guide-mark", attr: { "aria-hidden": "true" } }); setIcon(mark, item.icon);
        const body = row.createDiv({ cls: "orbit-guide-body" });
        body.createDiv({ cls: "orbit-guide-title", text: item.name });
        body.createDiv({ cls: "orbit-ui-meta", text: item.text });
      }
    }
    if (waiting) {
      const { banner } = require("../../orbit-core/ui/controls");
      banner(this.contentEl, { tone: "info", live: true, text: t("An update of the plugins is waiting; it installs as soon as you close this guide.") }).el.classList.add("orbit-guide-update");
    }
    const heading = this.contentEl.createDiv({ cls: "orbit-guide-heading", text: t("Your first steps") });
    heading.id = `orbit-guide-steps-${this.plugin.manifest?.id || "identity"}`;
    const list = this.contentEl.createEl("ol", { cls: "orbit-guide-steps", attr: { "aria-labelledby": heading.id } });
    for (const step of steps) {
      const item = list.createEl("li", { cls: "orbit-guide-step", attr: { "data-done": String(step.done === true), "data-step": step.id } });
      const mark = item.createSpan({ cls: "orbit-guide-mark", attr: { role: "img", "aria-label": step.done ? t("Done") : step.done === false ? t("To do") : t("Information") } });
      setIcon(mark, step.done ? "check-circle" : step.done === false ? "circle" : "info");
      const body = item.createDiv({ cls: "orbit-guide-body" });
      body.createDiv({ cls: "orbit-guide-title", text: step.title });
      body.createDiv({ cls: "orbit-ui-meta", text: step.text });
      const actions = body.createDiv({ cls: "orbit-guide-actions" });
      if (step.action && step.label) {
        button(actions, step.label, () => { try { void Promise.resolve(step.action()).catch(error => this.plugin.notifyError(error)); } catch (error) { this.plugin.notifyError(error); } }, { small: true, hook: step.id });
      }
      if (step.secondary) button(actions, step.secondary.label, () => { try { void Promise.resolve(step.secondary.action()).catch(error => this.plugin.notifyError(error)); } catch (error) { this.plugin.notifyError(error); } }, { small: true, quiet: true, hook: step.secondary.hook });
    }
    const footer = this.contentEl.createDiv({ cls: "orbit-ui-modal-footer" });
    const page = this.plugin.settings?.guidePage, file = page ? this.app.vault.getAbstractFileByPath(page) : null;
    if (file) button(footer, t("Full guide"), () => { this.close(); void this.app.workspace.getLeaf(false).openFile(file); }, { quiet: true, hook: "full-guide" });
    footer.createDiv({ cls: "orbit-ui-spacer" });
    button(footer, t("Close the guide"), () => this.close(), { primary: true, hook: "close" });
    if (focused) this.contentEl.querySelector(`[data-action="${focused}"]`)?.focus({ preventScroll: true });
  }
  onClose() {
    this.unsubscribe?.(); this.app.workspace.offref(this.ref); this.app.workspace.offref(this.syncRef); this.contentEl.empty();
    this.plugin.dialogs?.delete(this); this.service.modal = null;
    if (this.service.value === "shown" && !this.service.disposed && !this.plugin.disposed) this.service.record((this.steps || []).every(step => step.done !== false) ? "done" : "dismissed");
  }
}

module.exports = { GuideService, readProgress, suiteName };
