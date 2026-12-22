"use strict";

const { setIcon } = require("obsidian");
const { t } = require("../../orbit-core/runtime/i18n");
const { OrbitModal, div, span, pluginApi, openNote, button } = require("./ui");

const KEY = "onboarding.v1";
const NEW_MS = 86400000;
const PROGRESS_KEY = "orbit-guide-progress";
const LOCAL_KEY = "orbit-guide";
const PATHS = Object.freeze(["setup", "join", "tour"]);
const LOGIN = /^[a-z\d](?:[a-z\d-]{0,38})$/;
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

function suiteName() {
  try { const n = require("../../orbit-collab-core/suite.json").name; return typeof n === "string" && n ? t(n) : ""; }
  catch { return ""; }
}

function inMainWindow(task) {
  const main = typeof window === "undefined" ? null : window, active = main?.activeWindow;
  if (!main || !active || active === main) return task();
  const activeDoc = main.activeDocument;
  try { main.activeWindow = main; main.activeDocument = main.document; return task(); }
  finally { main.activeWindow = active; main.activeDocument = activeDoc; }
}

function readProgress(raw) {
  let v = raw;
  if (typeof v === "string") { try { v = JSON.parse(v); } catch { return null; } }
  if (!v || typeof v !== "object" || v.v !== 1) return null;
  return {
    path: PATHS.includes(v.path) ? v.path : null,
    seen: Array.isArray(v.seen) ? v.seen.filter(id => typeof id === "string").slice(0, 40) : [],
    tour: v.tour === "done" ? "done" : null,
    solo: v.solo === true,
  };
}

class GuideService {
  constructor(plugin) { Object.assign(this, { plugin, app: plugin.app, value: undefined, opened: false, modal: null, tour: null }); }
  store() { const s = this.plugin.reminderService?.accountStore?.(); return typeof s?.get === "function" ? s : null; }
  start() {
    if (this.started || this.plugin.disposed) return;
    this.started = true;
    for (const ev of ["orbit-identity:changed", "orbit-collab:changed", "orbit-sync:changed"]) this.plugin.registerEvent(this.app.workspace.on(ev, () => this.check()));
    this.check();
  }
  dispose() { this.disposed = true; this.tour?.end(false); this.tour = null; this.modal?.close(); }
  status() { return { value: this.value ?? null, opened: this.opened, path: this.path(), progress: this.progress(), touring: Boolean(this.tour) }; }
  login() { const a = this.plugin.getActor?.(); return typeof a === "string" && LOGIN.test(a) ? a : ""; }
  progressKey() { const l = this.login(); return l ? `${PROGRESS_KEY}:${l}` : PROGRESS_KEY; }
  progress() { return readProgress(this.app.loadLocalStorage?.(this.progressKey())) || { path: null, seen: [], tour: null, solo: false }; }
  saveProgress(change) {
    const next = { ...this.progress(), ...change };
    this.app.saveLocalStorage?.(this.progressKey(), { v: 1, path: next.path, seen: [...new Set(next.seen)], tour: next.tour, solo: next.solo });
    this.modal?.render(true);
    return next;
  }
  markSeen(id) { const p = this.progress(); if (!p.seen.includes(id)) this.saveProgress({ seen: [...p.seen, id] }); }
  unconfigured() { return this.plugin.extension?.ready === true && Array.isArray(this.plugin.syncFileAdmins) && !(this.plugin.admins?.() || []).length; }
  path() {
    const saved = this.progress().path;
    if (saved) return saved;
    if (this.unconfigured()) return "setup";
    const actor = this.login();
    const joined = Date.parse(actor && this.plugin.journal?.get?.("member", actor)?.history?.[0]?.at || "");
    return actor && !this.plugin.isAdmin?.(actor) && Number.isFinite(joined) && Date.now() - joined <= NEW_MS ? "join" : "tour";
  }
  localKeys() { const l = this.login(); return l ? [`${LOCAL_KEY}:${l}`, LOCAL_KEY] : [LOCAL_KEY]; }
  savedDecision() {
    const saved = this.store()?.get(KEY);
    if (typeof saved === "string") return saved;
    for (const k of this.localKeys()) { const v = this.app.loadLocalStorage?.(k); if (typeof v === "string") return v; }
    return null;
  }
  record(value) {
    this.value = value;
    this.app.saveLocalStorage?.(this.localKeys()[0], value);
    try { this.store()?.setMany({ [KEY]: value }); }
    catch (err) { this.plugin.logger?.warn?.("guide.record-failed", { error: err.message }); }
  }
  check() {
    if (this.plugin.disposed || this.disposed || this.value !== undefined) return;
    if (this.unconfigured()) {
      const decided = this.savedDecision();
      if (decided && decided !== "shown") { this.value = decided; return; }
      this.saveProgress({ path: "setup" });
      this.record("shown");
      this.open();
      return;
    }
    const actor = this.plugin.getActor();
    let synced = true;
    if (this.app.plugins?.enabledPlugins?.has?.("orbit-sync")) {
      try {
        const s = pluginApi(this.app, "orbit-sync")?.status?.();
        synced = Boolean(s && s.state === "synced" && s.at);
      } catch {
        synced = false;
      }
    }
    if (!actor || !this.store() || !synced) return;
    const saved = this.savedDecision();
    if (saved && saved !== "shown") { this.value = saved; return; }
    const card = this.plugin.journal.get("member", actor);
    if (!card) return;
    const joined = Date.parse(card.history?.[0]?.at || "");
    if (this.plugin.isAdmin(actor) || !Number.isFinite(joined) || Date.now() - joined > NEW_MS) { this.record("existing"); return; }
    this.saveProgress({ path: "join" });
    this.record("shown");
    this.open();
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
    this.tour = new Tour(this.app, {
      steps, from: resume ? Math.max(0, steps.findIndex(s => !seen.has(s.id))) : 0, owner: this.plugin,
      onStep: id => this.markSeen(id),
      onEnd: ({ finished }) => {
        this.tour = null;
        if (finished) this.saveProgress({ tour: "done" });
        if (!this.disposed && !this.plugin.disposed) {
          require("../../orbit-core/ui/overlay").toast(this.app.workspace.containerEl, {
            text: finished ? t("Tour finished. Open the getting started guide again from the command palette or Identity's settings.") : t("Tour ended. Resume it any time from the getting started guide."),
            owner: this.plugin,
          });
        }
      },
    }).start();
    return this.tour;
  }
  steps() {
    const { plugin, app } = this;
    const actor = plugin.getActor(), path = this.path(), progress = this.progress();
    const list = kind => { try { return plugin.api.list(kind); } catch { return []; } };
    const run = id => (app.commands?.commands?.[id] ? () => app.commands.executeCommandById(id) : null);
    const apiV1 = id => { const a = pluginApi(app, id); return a?.version === 1 ? a : null; };
    const sync = apiV1("orbit-sync"), notify = apiV1("orbit-notify");
    let st = null;
    try { st = sync?.status?.() || null; } catch {}
    const tourSteps = require("./tour").stepsFor({ team: !progress.solo });
    const seen = tourSteps.filter(s => progress.seen.includes(s.id)).length;
    const synced = Boolean(st && st.state === "synced" && !st.paused);
    const out = [{
      id: "identity", title: t("Your identity is recognized"),
      text: t("Orbit knows you by the GitHub login of this vault's Git email; teammates see your display name."),
      done: Boolean(actor && plugin.journal.get("member", actor)),
      action: () => plugin.openMemberCard(), label: t("Set display name"),
    }];
    if (path === "setup") {
      out.push({
        id: "sync", title: t("Share the vault, or work alone for now"),
        text: progress.solo
          ? t("You work alone for now. Orbit Sync can share the vault later; its settings tell how.")
          : t("Orbit Sync shares the vault through a Git repository that your team can reach. You can also work alone for now and share it later."),
        done: progress.solo || synced, action: progress.solo ? null : () => this.saveProgress({ solo: true }), label: t("Work alone for now"),
        secondary: sync && !progress.solo && run("orbit-sync:open-status") ? { action: run("orbit-sync:open-status"), label: t("Open sync status"), hook: "sync-status" } : null,
      });
      if (!progress.solo) {
        let members = [];
        try { members = plugin.api?.getMembers?.() || []; } catch {}
        out.push({
          id: "invite", title: t("Invite your team"),
          text: t("Give your teammates access to the vault's Git repository; each of them runs the installer and opens the vault, and Orbit adds them to the team."),
          done: members.length > 1, action: null,
        });
      }
    } else {
      out.push({
        id: "sync", title: t("Sync is working"),
        text: sync ? t("Orbit Sync saves and shares your changes every few seconds.") : t("Orbit Sync is not running on this device."),
        done: synced, action: sync ? run("orbit-sync:open-status") : null, label: t("Open sync status"),
      });
      if (typeof notify?.testBanner === "function") {
        out.push({
          id: "notify", title: t("Notifications"),
          text: t("Orbit tells you when someone mentions you or assigns you work."),
          done: null, action: () => notify.testBanner(), label: t("Send a test notification"),
        });
      }
    }
    out.push({
      id: "tour", title: t("A short tour"),
      text: t("{seen} of {total} stops seen. The tour points at each part of the interface; you can try it, step back or end the tour at any time.", { seen, total: tourSteps.length }),
      done: progress.tour === "done" || seen === tourSteps.length,
      action: () => this.startTour({ resume: seen > 0 && seen < tourSteps.length }),
      label: seen > 0 && seen < tourSteps.length ? t("Resume the tour") : t("Show me around"),
    });
    if (path !== "setup" || !progress.solo) {
      out.push({
        id: "task", title: t("Your first task"),
        text: t("Tasks live in your member folder and on the Board."),
        done: list("task").some(r => r.values?.owner === actor || r.values?.createdBy === actor),
        action: run("orbit-board:new-task"), label: t("New task"),
      });
    }
    if (path === "tour") {
      out.push(
        {
          id: "comment", title: t("Your first comment"),
          text: t("Select text in a note and press the comment button beside it to start a thread there."),
          done: list("comment").some(r => r.values?.owner === actor), action: null,
        },
        {
          id: "team", title: t("See what everyone is doing"),
          text: t("The team activity board lists what changed since your last visit."),
          done: null, action: run("orbit-notify:open-bulletin"), label: t("Open team activity"),
        },
      );
    }
    return out;
  }
  arrived() {
    const manifests = this.app.plugins?.manifests || {}, enabled = this.app.plugins?.enabledPlugins;
    return ARRIVED.filter(([id]) => manifests[id] && (!enabled?.has || enabled.has(id))).map(([id, icon, text]) => ({ id, icon, name: manifests[id].name || id, text: t(text) }));
  }
}

class GuideModal extends OrbitModal {
  constructor(service) { super(service.plugin); this.service = service; }
  onOpen() {
    super.onOpen();
    this.frame(t("Getting started"), { cls: "orbit-guide" });
    this.titleEl.id = `orbit-guide-title-${this.plugin.manifest?.id || "identity"}`;
    for (const [k, v] of [["role", "dialog"], ["aria-modal", "true"], ["aria-labelledby", this.titleEl.id]]) this.modalEl.setAttribute(k, v);
    this.refs = ["orbit-collab:changed", "orbit-sync:changed"].map(ev => this.app.workspace.on(ev, () => this.render()));
    this.watch(() => this.render());
  }
  hasPendingReloads() {
    const sync = this.app.plugins?.plugins?.["orbit-sync"];
    if (typeof sync?.api?.hasPendingReloads === "function") return sync.api.hasPendingReloads();
    const reloads = sync?.configSync?.reloads;
    return reloads instanceof Map && reloads.size > 0;
  }
  render(force = false) {
    const steps = this.service.steps(), path = this.service.path();
    const waiting = this.hasPendingReloads();
    const rev = JSON.stringify([path, waiting, steps.map(s => [s.id, s.done, s.text, s.label || ""])]);
    if (!force && rev === this.revision) return;
    const active = this.contentEl.ownerDocument.activeElement;
    const focused = active && this.contentEl.contains(active) ? active.dataset?.action || "" : "";
    this.revision = rev;
    this.steps = steps;
    this.contentEl.empty();
    this.modalEl.dataset.path = path;
    const product = suiteName();
    const lead = path === "join"
      ? t("Welcome to the team. {product} is already set up in this vault; these steps get you started.", { product })
      : path === "setup"
        ? t("{product} turns this vault into a workspace for a team: tasks, reviews, decisions, comments and notifications that travel with the notes through Git.", { product })
        : t("Everything {product} offers, and where to find it.", { product });
    div(this.contentEl, "orbit-guide-intro").createEl("p", { cls: "orbit-guide-lead", text: lead });
    const arrived = this.service.arrived();
    if (arrived.length && path !== "join") {
      const sec = div(this.contentEl, "orbit-guide-section");
      div(sec, "orbit-guide-heading", t("What arrived"));
      const ul = sec.createEl("ul", { cls: "orbit-guide-arrived" });
      for (const item of arrived) {
        const li = ul.createEl("li", { cls: "orbit-guide-plugin", attr: { "data-plugin": item.id } });
        setIcon(span(li, "orbit-guide-mark", undefined, { "aria-hidden": "true" }), item.icon);
        const body = div(li, "orbit-guide-body");
        div(body, "orbit-guide-title", item.name);
        div(body, "orbit-ui-meta", item.text);
      }
    }
    if (waiting) {
      const b = require("../../orbit-core/ui/controls").banner(this.contentEl, {
        tone: "info", live: true,
        text: t("An update of the plugins is waiting; it installs as soon as you close this guide."),
      });
      b.el.classList.add("orbit-guide-update");
    }
    const heading = div(this.contentEl, "orbit-guide-heading", t("Your first steps"));
    heading.id = `orbit-guide-steps-${this.plugin.manifest?.id || "identity"}`;
    const list = this.contentEl.createEl("ol", { cls: "orbit-guide-steps", attr: { "aria-labelledby": heading.id } });
    const runAction = fn => () => { try { void Promise.resolve(fn()).catch(e => this.plugin.notifyError(e)); } catch (e) { this.plugin.notifyError(e); } };
    for (const step of steps) {
      const li = list.createEl("li", { cls: "orbit-guide-step", attr: { "data-done": String(step.done === true), "data-step": step.id } });
      const markLabel = step.done ? t("Done") : step.done === false ? t("To do") : t("Information");
      const markIcon = step.done ? "check-circle" : step.done === false ? "circle" : "info";
      setIcon(span(li, "orbit-guide-mark", undefined, { role: "img", "aria-label": markLabel }), markIcon);
      const body = div(li, "orbit-guide-body");
      div(body, "orbit-guide-title", step.title);
      div(body, "orbit-ui-meta", step.text);
      const actions = div(body, "orbit-guide-actions");
      if (step.action && step.label) button(actions, step.label, runAction(step.action), { small: true, hook: step.id });
      if (step.secondary) button(actions, step.secondary.label, runAction(step.secondary.action), { small: true, quiet: true, hook: step.secondary.hook });
    }
    const f = this.footer();
    const file = this.plugin.settings?.guidePage ? this.app.vault.getAbstractFileByPath(this.plugin.settings.guidePage) : null;
    if (file) button(f, t("Full guide"), () => { this.close(); openNote(this.plugin, file); }, { quiet: true, hook: "full-guide" });
    div(f, "orbit-ui-spacer");
    button(f, t("Close the guide"), () => this.close(), { primary: true, hook: "close" });
    if (focused) this.contentEl.querySelector(`[data-action="${focused}"]`)?.focus({ preventScroll: true });
  }
  onClose() {
    super.onClose();
    this.service.modal = null;
    if (this.service.value === "shown" && !this.service.disposed && !this.plugin.disposed) {
      this.service.record((this.steps || []).every(s => s.done !== false) ? "done" : "dismissed");
    }
  }
}

module.exports = { GuideService, readProgress, suiteName };
