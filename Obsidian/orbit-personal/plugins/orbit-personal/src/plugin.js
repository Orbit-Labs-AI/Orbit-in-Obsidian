"use strict";
// Orbit Personal's record service. It keeps the store in Orbit/ (store-start.js), brings over what Orbit Personal 0.0.1
// kept (migrate.js), starts the workspace (the task list and the checkboxes of the notes), the reminders and the reviews,
// writes the diagnostics of every Orbit plugin on this device, holds the settings and the text width slider, and answers
// Orbit Board, Orbit Notify, Orbit Split View and agents through `api`.
const { Plugin, Notice, setIcon } = require("obsidian");
const { newId } = require("../../../core/constants");
const { WorkspaceService } = require("./workspace");
const { ReminderService } = require("./reminders");
const { ReviewService } = require("./review");
const { t, configureI18n, registerCatalogs } = require("../../../../orbit-core/runtime/i18n");
const { forgetPhysicalPaths } = require("../../../../orbit-core/markdown/markdown");
const { registerCapabilities } = require("../../../../orbit-core/runtime/capabilities");
const { place, inStore } = require("../../../core/store-layout");
const properties = require("./properties");
const textWidth = require("../../../../orbit-core/ui/text-width");
const { createLogger, sinkOf, fileWriter, diagnosticsFile } = require("../../../../orbit-core/runtime/diagnostics");
const { settled, ensureStore, ensureFolder } = require("./store-start");
const { migrate } = require("./migrate");
const maintenance = require("./maintenance");
const { messageOf } = require("./ui");
const { PersonalSettingsTab } = require("./settings-tab");

registerCatalogs([
  require("../../../../orbit-core/locales/personal/common"),
  require("../../../../orbit-core/locales/personal/personal"),
  require("../../../../orbit-core/locales/personal/tasks"),
  require("../../../../orbit-core/locales/personal/reviews"),
  require("../../../../orbit-core/locales/personal/ui-dialogs"),
]);

// This device's random ID, per vault, in Obsidian's local storage: never in data.json, so another device of the person
// that receives the vault never takes it over.
const DEVICE_KEY = "orbit-personal-device";
// Whether this device completed a start in this vault before (local storage as well).
const STARTED_KEY = "orbit-personal-started";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const LANGUAGES = Object.freeze(["zh-CN", "en"]);
function textWidthSettingsFrom(value) {
  const defaults = textWidth.DEFAULTS;
  return {
    textWidthSlider: typeof value.textWidthSlider === "boolean" ? value.textWidthSlider : defaults.textWidthSlider,
    textWidthDefault: Number.isInteger(value.textWidthDefault) && value.textWidthDefault >= textWidth.MIN && value.textWidthDefault <= textWidth.MAX
      ? value.textWidthDefault : defaults.textWidthDefault,
    textWidthSliderLength: Number.isInteger(value.textWidthSliderLength) && value.textWidthSliderLength >= textWidth.SLIDER_LENGTH.min && value.textWidthSliderLength <= textWidth.SLIDER_LENGTH.max
      ? value.textWidthSliderLength : defaults.textWidthSliderLength,
  };
}
// The settings in data.json. A missing or invalid value is its default.
function settingsFrom(data) {
  const value = data && typeof data === "object" && !Array.isArray(data) ? data : {};
  return {
    language: LANGUAGES.includes(value.language) ? value.language : "zh-CN",
    remindersEnabled: typeof value.remindersEnabled === "boolean" ? value.remindersEnabled : true,
    ...textWidthSettingsFrom(value),
  };
}
// scope.set: the folders that are read for checkboxes and the folders skipped inside them, each a list of vault folders.
function scopePatch(args) {
  const keys = Object.keys(args);
  if (!keys.length || keys.some(key => !["watchedFolders", "excludedFolders"].includes(key) || !Array.isArray(args[key]) || args[key].some(folder => typeof folder !== "string"))) {
    throw new Error(t("scope.set takes watchedFolders and excludedFolders, each a list of vault folders."));
  }
  return { ...args };
}
const copy = value => JSON.parse(JSON.stringify(value));

class OrbitPersonalPlugin extends Plugin {
  async onload() {
    this.disposed = false;
    // `started`: the store is there and the workspace has loaded its first scan.
    this.started = false; this.storeReady = false; this.workspaceStarted = false; this.migrated = false; this.layoutReady = false;
    this.starting = null; this.issues = {}; this.listeners = new Set(); this.dialogs = new Set();
    this.saving = Promise.resolve();
    this.logger = createLogger(this.app, { plugin: this.manifest?.id || "orbit-personal", build: this.build() });
    const span = this.logger.span("plugin.load");
    this.device = null;
    try { this.deviceId(); } catch { /* Without local storage there is no device ID, and nothing per device is written. */ }
    this.settings = settingsFrom(null);
    configureI18n(() => this.settings.language);
    await this.loadSettings();
    if (this.disposed) return;
    this.configureDiagnostics();

    this.workspaceService = new WorkspaceService(this);
    this.reminderService = new ReminderService(this);
    this.reviewService = new ReviewService(this);
    this.api = this.createApi();
    this.unregisterCapabilities = registerCapabilities(this.app, {
      mode: "personal",
      providerId: "orbit-personal",
      capabilities: {
        workspace: this.workspaceService,
        reviews: this.api.reviews,
        tasks: this.workspaceService,
        store: {
          version: 1,
          inStore,
          place,
          deviceId: () => this.disposed ? null : this.deviceId(),
          ready: () => this.ready(),
          preferences: () => this.preferences(),
          properties: this.api.properties,
        },
      },
    });

    this.createStatus();
    // Carry over the legacy per-device text-width key so existing users keep their width across shared TextWidth storage.
    if (this.localValue(textWidth.STORAGE_KEY) === null) {
      const legacyWidth = this.localValue("orbit-personal-text-width");
      if (legacyWidth !== null) this.saveLocalValue(textWidth.STORAGE_KEY, legacyWidth);
    }
    // Text width: this device's width applies now; the widths of single notes follow the open notes from layout-ready.
    this.textWidth = new textWidth.TextWidth(this);
    this.textWidth.load();
    this.settingTab = new PersonalSettingsTab(this.app, this);
    this.addSettingTab(this.settingTab);
    this.registerCommands();

    this.app.workspace.onLayoutReady(() => {
      if (this.disposed || this.layoutReady) return;
      this.layoutReady = true;
      // Path checks are reused for a moment (markdown.js); a file or folder that appears, goes or moves is checked again
      // at once. Registered before the workspace's own vault events, so those see fresh results.
      for (const name of ["create", "delete", "rename"]) this.registerEvent(this.app.vault.on(name, () => forgetPhysicalPaths()));
      // Notes the workspace could not read are set aside; one status issue names them, so the person learns why their
      // tasks may be out of date.
      this.registerEvent(this.app.workspace.on("orbit-workspace:changed", () => this.quarantineIssue()));
      this.textWidth?.start();
      void this.start();
      this.app.workspace.trigger("orbit-personal:loaded");
    });
    this.changed(true);
    // Board, Notify and Split View read the API again on this event, also when they loaded first.
    this.app.workspace.trigger("orbit-personal:loaded");
    span.end();
  }

  // ---- Start ----

  // After the layout is ready: the store (created when the vault has none, after Obsidian Sync had its chance to bring
  // it), the workspace with its first scan, what 0.0.1 kept (the workspace takes its tasks), then the reminders. The
  // service is ready once the 0.0.1 step ran. A failure stays the status issue "startup"; refresh() and the next
  // Obsidian start try again from the step that failed.
  start() {
    if (this.disposed) return Promise.resolve();
    if (!this.starting) this.starting = this.startOnce().finally(() => { this.starting = null; });
    return this.starting;
  }
  async startOnce() {
    try {
      if (!this.storeReady) {
        // A device's first start waits for Obsidian Sync in any case: what another device created may still be on its way.
        await settled(this.app, { first: this.localValue(STARTED_KEY) !== true, report: error => this.logger?.warn("store.sync-wait-failed", { error: messageOf(error) }) });
        if (this.disposed) return;
        await ensureStore(this.app);
        this.storeReady = true;
        if (this.disposed) return;
      }
      // The workspace registers its vault events once; a later attempt only scans again.
      if (!this.workspaceStarted) { this.workspaceStarted = true; await this.workspaceService.start(); }
      else await this.workspaceService.scan();
      if (this.disposed) return;
      // Once per session; a failure is the status issue "migration" and the next Obsidian start tries again.
      if (!this.migrated) { this.migrated = true; await this.migrateLegacy(); }
      if (this.disposed) return;
      this.started = true;
      this.setIssue("startup", null);
      this.saveLocalValue(STARTED_KEY, true);
      await this.reminderService.start();
    } catch (error) {
      if (this.disposed) return;
      this.logger?.error("plugin.start-failed", error);
      this.setIssue("startup", error);
    } finally {
      if (!this.disposed) this.changed(true);
    }
  }

  // Brings over what Orbit Personal 0.0.1 kept (migrate.js). A failure stays the status issue "migration": nothing that
  // was not brought over goes to the trash, and the next start tries again.
  async migrateLegacy() {
    try {
      const result = await migrate(this.app, this.workspaceService);
      if (!result) { this.setIssue("migration", null); return; }
      this.logger?.info("migration.done", { tasks: result.tasks, history: result.history, scope: result.scope, canvases: result.canvases, moved: result.moved.length,
        trashed: result.trashed.length, failed: result.failed.length }, { keep: true });
      this.setIssue("migration", result.failed.length ? new Error(t("Orbit brought over the tasks of Orbit Personal 0.0.1, but {count} old file(s) could not be put into the trash: {files}. Orbit tries again at the next start.", {
        count: result.failed.length, files: result.failed.slice(0, 3).map(item => item.path).join(", ") })) : null);
    } catch (error) {
      if (this.disposed) return;
      this.logger?.error("migration.failed", error);
      this.setIssue("migration", new Error(t("Orbit could not bring over the tasks of Orbit Personal 0.0.1: {error} Nothing was put into the trash; Orbit tries again at the next start.", { error: messageOf(error) })));
    }
  }

  // Whether the store is there and the workspace has loaded its first scan.
  ready() { return !this.disposed && this.started; }

  // Reads the vault again: finishes a start that did not complete, or scans once more.
  async refresh() {
    this.assertActive();
    if (!this.layoutReady) return;
    if (!this.started) {
      await this.start();
      if (!this.started) throw new Error(this.issues.startup || t("Orbit Personal is still starting. Try again in a moment."));
      return;
    }
    await this.workspaceService.scan();
    this.changed();
  }

  // ---- API ----

  createApi() {
    const reviews = Object.freeze({ version: 1,
      get: path => this.reviewService.get(path),
      list: () => this.reviewService.list(),
      transition: (path, to, options) => this.reviewService.transition(path, to, options),
      timeline: path => this.reviewService.timeline(path),
      request: path => this.reviewService.request(path),
      revised: path => this.reviewService.revised(path) });
    const api = {
      version: 1,
      // The version of the plugins this device runs.
      build: this.build(),
      workspace: this.workspaceService,
      // The order in which Orbit writes a note's properties.
      properties: Object.freeze({ version: 1, order: properties.ORDER }),
      ready: () => this.ready(),
      // Any argument is ignored.
      refresh: () => this.refresh(),
      errors: () => this.errors(),
      subscribe: listener => this.subscribe(listener),
      request: request => this.request(request),
      deviceId: () => this.disposed ? null : this.deviceId(),
      preferences: () => this.preferences(),
      // Tasks only: another kind has no records.
      get: (kind, id) => kind === "task" ? this.workspaceService.get(id) : undefined,
      list: kind => kind === "task" ? this.workspaceService.list() : [],
    };
    // Reviews of pages (review.js); null once this plugin unloads.
    Object.defineProperty(api, "reviews", { enumerable: true, get: () => this.disposed ? null : reviews });
    return Object.freeze(api);
  }

  build() { return this.manifest?.version || "0.0.0"; }

  // What keeps the record service from working: the store could not be prepared or the workspace did not start.
  errors() { return !this.disposed && this.issues.startup ? [{ message: this.issues.startup }] : []; }

  // The preferences that the other Orbit plugins follow; "orbit-personal:preferences" fires when they change.
  preferences() { return { language: this.settings?.language === "en" ? "en" : "zh-CN" }; }

  subscribe(listener) {
    if (typeof listener !== "function") throw new TypeError("subscribe takes a function.");
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  assertActive() {
    if (this.disposed) throw new Error(t("Orbit Personal is not running. Enable the plugin and try again."));
  }
  // The scan scope can be read and set once the workspace runs, also while the start waits for a scope that one scan
  // can read.
  assertScope() {
    this.assertActive();
    if (!this.workspaceStarted || !this.workspaceService?.started) throw new Error(t("Orbit Personal is still starting. Try again in a moment."));
  }
  // Workspace, task and reminder requests wait for the start.
  assertReady() {
    this.assertActive();
    if (!this.started) throw new Error(this.issues.startup || t("Orbit Personal is still starting. Try again in a moment."));
  }

  // The answers to agents (agent.mjs) and to the other plugins.
  async request(request) {
    this.assertActive();
    if (!request || typeof request !== "object" || Array.isArray(request)) throw new Error(t("Provide a JSON request object."));
    const { operation, ...args } = request, workspace = this.workspaceService, reviews = this.reviewService;
    switch (operation) {
      case "workspace.query": this.assertReady(); return workspace.query(args);
      case "workspace.scan":
        this.assertReady();
        await workspace.scan();
        this.quarantineIssue();
        return { items: workspace.list().length, diagnostics: workspace.diagnostics, quarantined: workspace.quarantined?.() || [] };
      case "task.create": this.assertReady(); return workspace.createTask(args.values);
      case "task.update":
        this.assertReady();
        if (!workspace.get(args.id)) throw new Error(t("Task no longer exists; update cannot create it."));
        if (!Array.isArray(args.expectedHeads)) throw new Error(t("Query the task, then provide expectedHeads for a guarded update."));
        return workspace.updateTask(args.id, args.patch, { expectedHeads: args.expectedHeads });
      case "task.toggle": this.assertReady(); return workspace.toggleTask(args.id, args.expectedHeads);
      // Links a note (path) to a task of the task list (taskId, guarded by the task's expectedHeads), or unlinks it.
      case "task.link": case "task.unlink":
        this.assertReady();
        return workspace.linkDocument(args.taskId, args.path, args.expectedHeads, operation === "task.link");
      // The folders that are read for checkboxes (Orbit/data/scope.json, or the default).
      case "scope.get": this.assertScope(); return copy(workspace.scope);
      case "scope.set": {
        this.assertScope();
        const scope = await workspace.configure(scopePatch(args));
        // A start that stopped at the first scan (more notes than one scan reads, a scope file that could not be used)
        // goes on with the new scope.
        if (!this.started) await this.start();
        return scope;
      }
      case "reminders.list": {
        this.assertReady();
        // Orbit Notify lists reminders through here, so the receipts of listed reminders stay alive from here.
        const rows = this.reminderService.list();
        this.reminderService.keepAlive?.(rows);
        return rows;
      }
      case "review.list": return reviews.list();
      case "review.get": return reviews.get(args.path);
      case "review.request": return reviews.request(args.path);
      case "review.revised": return reviews.revised(args.path);
      case "review.approve": return reviews.transition(args.path, "approved", { expected: args.expected });
      case "review.changes": return reviews.transition(args.path, "changes-requested", { expected: args.expected });
      // Diagnostics of every Orbit plugin on this device: the newest records in memory (newest last), filtered by level,
      // plugin, event prefix and ISO time; counts; and an immediate write of what waits.
      case "diagnostics.recent": {
        const filter = {};
        for (const key of ["level", "plugin", "event", "since"]) if (args[key] !== undefined) {
          if (typeof args[key] !== "string" || args[key].length > 200) throw new Error(t("diagnostics.recent takes limit, level, plugin, event and since."));
          filter[key] = args[key];
        }
        if (args.limit !== undefined && !(Number.isInteger(args.limit) && args.limit >= 1 && args.limit <= 500)) throw new Error(t("diagnostics.recent takes limit, level, plugin, event and since."));
        return sinkOf(this.app).recent(args.limit ?? 100, filter);
      }
      case "diagnostics.stats": {
        const stats = sinkOf(this.app).stats(), month = new Date().toISOString().slice(0, 7);
        // `file`: this month's diagnostics file on this device, once the writer is configured.
        return { ...stats, file: stats.configured ? `${this.pluginFolder()}/${diagnosticsFile(month)}` : null };
      }
      case "diagnostics.flush": return { written: await sinkOf(this.app).flush() };
      case "maintenance.rebuild": return maintenance.rebuild(this);
      default: throw new Error(t("Unknown request operation."));
    }
  }

  // ---- Status ----

  // A status bar item that shows only while there is a problem; a click lists the problems and offers a rebuild.
  createStatus() {
    const el = this.statusEl = this.addStatusBarItem();
    el.addClass("orbit-personal-status");
    el.setAttribute("role", "button");
    el.setAttribute("tabindex", "0");
    el.setAttribute("data-tooltip-position", "top");
    el.hidden = true;
    setIcon(el.createSpan({ cls: "orbit-personal-status-icon", attr: { "aria-hidden": "true" } }), "alert-circle");
    this.statusText = el.createSpan();
    this.registerDomEvent(el, "click", () => this.openStatus());
    this.registerDomEvent(el, "keydown", event => {
      if (event.key === "Enter" || event.key === " ") { event.preventDefault(); this.openStatus(); }
    });
  }
  renderStatus() {
    const el = this.statusEl;
    if (!el) return;
    const problems = this.problems(), text = t("Orbit · Needs attention"), revision = JSON.stringify([problems, text]);
    if (el.dataset.revision === revision) return;
    el.dataset.revision = revision;
    el.hidden = !problems.length;
    this.statusText.setText(text);
    el.setAttribute("aria-label", problems.length ? `${text}: ${problems.join(" ")}` : text);
  }
  openStatus() { if (!this.disposed) new maintenance.StatusModal(this).open(); }

  // Lasting problems by key (startup, migration, settings, and what the services report); null clears one.
  setIssue(key, error) {
    if (this.disposed) return;
    const message = error ? messageOf(error) : "";
    if ((this.issues[key] || "") === message) return;
    if (message) this.issues[key] = message; else delete this.issues[key];
    this.changed();
  }
  problems() { return this.disposed ? [] : [...new Set(Object.values(this.issues).filter(Boolean))]; }
  quarantineIssue() {
    const list = this.workspaceService?.quarantined?.() || [];
    this.setIssue("quarantine", list.length ? new Error(t("{count} note(s) could not be read for tasks and are set aside, so their tasks may be out of date: {files}", {
      count: list.length, files: list.slice(0, 3).map(item => item.path).join(", ") })) : null);
  }

  // Something the views show changed: the status item, the subscribers and open dialogs update, and
  // "orbit-personal:changed" fires when the service's state changed (ready, problems) or `force` asks for it.
  changed(force = false) {
    if (this.disposed) return;
    this.renderStatus();
    for (const listener of [...this.listeners]) {
      try { listener(); } catch (error) { this.logger?.error("plugin.listener-failed", error); }
    }
    for (const dialog of [...this.dialogs]) dialog.refresh?.();
    const state = JSON.stringify([this.ready(), this.problems()]);
    if (force || state !== this.serviceState) {
      this.serviceState = state;
      this.app.workspace.trigger("orbit-personal:changed");
    }
  }

  // A failed action that the person started shows as a notice; background failures are status issues instead.
  notifyError(error) {
    if (this.disposed) return;
    new Notice(messageOf(error), 9000);
  }

  // ---- Commands ----

  // Registered again when the language changes, so their names follow it.
  registerCommands() {
    this.addCommand({ id: "show-my-reminders", name: t("Show my reminders"), callback: () => { void this.showMyReminders(); } });
    this.addCommand({ id: "rebuild-caches", name: t("Rebuild caches"), callback: () => this.openStatus() });
    // The text width of this device (0–100), in steps of 5.
    this.addCommand({ id: "text-width-wider", name: t("Make text wider"), callback: () => this.textWidth?.step(textWidth.STEP) });
    this.addCommand({ id: "text-width-narrower", name: t("Make text narrower"), callback: () => this.textWidth?.step(-textWidth.STEP) });
    this.addCommand({ id: "text-width-reset", name: t("Reset text width"), callback: () => this.textWidth?.reset() });
  }
  async showMyReminders() {
    try { this.assertActive(); await this.reminderService.show(); }
    catch (error) { this.notifyError(error); }
  }

  // ---- Settings ----

  async loadSettings() {
    let data = null;
    try { data = await this.loadData(); }
    catch (error) { this.setIssue("settings", new Error(t("Orbit could not read its settings, so it uses the defaults: {error}", { error: messageOf(error) }))); }
    this.settings = settingsFrom(data);
  }
  // A change from the settings tab: it applies at once and is saved. Saves run one after another, so the file ends with
  // the last change.
  async updateSettings(patch) {
    this.assertActive();
    this.applySettings(settingsFrom({ ...this.settings, ...patch }));
    const save = this.saving.catch(() => {}).then(() => this.saveData(this.settings));
    this.saving = save;
    try {
      await save;
      this.setIssue("settings", null);
    } catch (error) {
      this.setIssue("settings", new Error(t("Local settings were not saved: {error}", { error: messageOf(error) })));
      throw error;
    }
  }
  applySettings(next) {
    const old = this.settings, language = old.language !== next.language;
    this.settings = next;
    if (language) {
      this.registerCommands();
      this.app.workspace.trigger("orbit-language:changed", next.language);
      this.app.workspace.trigger("orbit-personal:preferences", this.preferences());
    }
    this.textWidth?.settingsChanged();
    this.changed(language || old.remindersEnabled !== next.remindersEnabled);
  }
  // Obsidian calls this when data.json changed on disk, for example when a sync brought the settings of another device.
  async onExternalSettingsChange() {
    if (this.disposed) return;
    let data;
    try { data = await this.loadData(); } catch { return; }
    if (this.disposed) return;
    const next = settingsFrom(data);
    if (JSON.stringify(next) === JSON.stringify(this.settings)) return;
    this.applySettings(next);
    this.settingTab?.refresh();
  }

  // ---- This device ----

  // A value in Obsidian's local storage for this vault (never data.json); null when it is missing or unreadable.
  localValue(name) {
    const app = this.app;
    try { return typeof app.loadLocalStorage === "function" ? app.loadLocalStorage(name) : JSON.parse(globalThis.localStorage?.getItem(`${app.appId}-${name}`) || "null"); }
    catch { return null; }
  }
  saveLocalValue(name, value) {
    const app = this.app;
    try {
      if (typeof app.saveLocalStorage === "function") app.saveLocalStorage(name, value);
      else globalThis.localStorage?.setItem(`${app.appId}-${name}`, JSON.stringify(value));
    } catch { /* Local storage is a convenience; the vault's files do not depend on it. */ }
  }
  // This device's random ID, created once; null when local storage cannot keep it, so no file is written under an ID that
  // the next session would not repeat.
  deviceId() {
    if (typeof this.device === "string" && UUID.test(this.device)) return this.device;
    const stored = this.localValue(DEVICE_KEY);
    if (typeof stored === "string" && UUID.test(stored)) return (this.device = stored);
    const id = newId();
    this.saveLocalValue(DEVICE_KEY, id);
    return this.localValue(DEVICE_KEY) === id ? (this.device = id) : null;
  }

  // This plugin's folder in the vault's configuration folder: device-local, never part of the notes.
  pluginFolder() { return this.manifest?.dir || `${this.app.vault.configDir}/plugins/${this.manifest?.id || "orbit-personal"}`; }
  // Diagnostics of every Orbit plugin go to <plugin folder>/diagnostics/<YYYY-MM>.jsonl on this device.
  configureDiagnostics() {
    const sink = sinkOf(this.app), adapter = this.app.vault.adapter;
    const write = fileWriter({ adapter, folder: () => `${this.pluginFolder()}/diagnostics`,
      mkdir: path => ensureFolder(adapter, path.slice(0, path.lastIndexOf("/"))) });
    sink.configure({ device: this.device || "", write, base: adapter.getBasePath?.() || "", host: this });
  }

  onunload() {
    // Diagnostics that wait are written now through this plugin's writer, which is then taken off the shared sink.
    const logger = this.logger, sink = logger?.sink;
    if (sink) void sink.detachHost(this);
    void logger?.dispose().catch(() => {});
    this.disposed = true;
    this.unregisterCapabilities?.();
    this.unregisterCapabilities = null;
    this.reminderService?.dispose();
    this.workspaceService?.dispose();
    this.reviewService?.dispose?.();
    for (const dialog of [...this.dialogs]) dialog.close();
    this.listeners.clear();
    this.statusEl?.remove();
    this.textWidth?.dispose();
    this.api = undefined;
    // Consumers read app.plugins.plugins["orbit-personal"]?.api again.
    this.app.workspace.trigger("orbit-personal:changed");
  }
}

module.exports = OrbitPersonalPlugin;
