"use strict";
const { Plugin, Notice, setIcon, TFile } = require("obsidian");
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
const { messageOf } = require("./ui");
const { PersonalSettingsTab } = require("./settings-tab");
const { releaseKitStyles } = require("../../../../orbit-core/ui/kit-styles");
const changes = require("../../../../orbit-core/collab/changes");
const { historyCapability, historyVersionSource } = require("./history-source");
const { registerHistorySource } = require("../../../../orbit-core/collab/history-source");
const { CommentService } = require("./comment-service");
const { GuideService, GUIDE_VALUES } = require("./guide");
const { CommentInterface, PersonalComments, personalAdapter } = require("./comment-interface");
const { useEdition } = require("../../../../orbit-core/comments/edition");
const maintenance = () => require("./maintenance");

registerCatalogs([
  require("../../../../orbit-core/locales/personal/common"),
  require("../../../../orbit-core/locales/personal/personal"),
  require("../../../../orbit-core/locales/personal/tasks"),
  require("../../../../orbit-core/locales/personal/reviews"),
  require("../../../../orbit-core/locales/personal/ui-dialogs"),
  require("../../../../orbit-core/locales/personal/history"),
  require("../../../../orbit-core/locales/personal/guide"),
  require("../../../../orbit-core/locales/personal/comments-ui"),
  require("../../../../orbit-core/locales/shared/controls"),
]);

const DEVICE_KEY = "orbit-personal-device";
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
function commentSettings(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const out = {};
  for (const key of ["margin", "marginAutoFold"]) if (typeof value[key] === "boolean") out[key] = value[key];
  if (Number.isFinite(value.marginWidth)) out.marginWidth = value.marginWidth;
  return Object.keys(out).length ? out : null;
}
function settingsFrom(data) {
  const value = data && typeof data === "object" && !Array.isArray(data) ? data : {};
  return {
    language: LANGUAGES.includes(value.language) ? value.language : "zh-CN",
    remindersEnabled: typeof value.remindersEnabled === "boolean" ? value.remindersEnabled : true,
    ...textWidthSettingsFrom(value),
    ...(GUIDE_VALUES.includes(value.guide) ? { guide: value.guide } : {}),
    ...(commentSettings(value.comments) ? { comments: commentSettings(value.comments) } : {}),
  };
}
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
    this.started = false; this.storeReady = false; this.workspaceStarted = false; this.migrated = false; this.layoutReady = false;
    this.starting = null; this.startFailure = ""; this.issues = {}; this.listeners = new Set(); this.dialogs = new Set();
    this.saving = Promise.resolve();
    this.logger = createLogger(this.app, { plugin: this.manifest?.id || "orbit-personal", build: this.build() });
    const span = this.logger.span("plugin.load");
    this.device = null;
    try { this.deviceId(); } catch {}
    this.settings = settingsFrom(null);
    configureI18n(() => this.settings.language);
    await this.loadSettings();
    if (this.disposed) return;
    this.configureDiagnostics();

    this.workspaceService = new WorkspaceService(this);
    this.commentsAdapter = personalAdapter(this);
    this.releaseEdition = useEdition(this.commentsAdapter);
    this.commentService = new CommentService(this);
    this.commentInterface = new CommentInterface(this);
    this.reminderService = new ReminderService(this);
    this.reviewService = new ReviewService(this);
    this.guide = new GuideService(this);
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
        changes: historyCapability({ threads: path => this.commentService.pathThreads(path), reveal: request => this.commentService.reveal(request) }),
      },
    });
    changes.registerChangesView(this);
    this.register(registerHistorySource(this.app, historyVersionSource(this.app)));

    this.createStatus();
    if (this.localValue(textWidth.STORAGE_KEY) === null) {
      const legacyWidth = this.localValue("orbit-personal-text-width");
      if (legacyWidth !== null) this.saveLocalValue(textWidth.STORAGE_KEY, legacyWidth);
    }
    this.textWidth = new textWidth.TextWidth(this);
    this.textWidth.load();
    this.settingTab = new PersonalSettingsTab(this.app, this);
    this.addSettingTab(this.settingTab);
    this.registerCommands();
    this.commentsView = this.addChild(new PersonalComments(this));

    this.app.workspace.onLayoutReady(() => {
      if (this.disposed || this.layoutReady) return;
      this.layoutReady = true;
      for (const name of ["create", "delete", "rename"]) this.registerEvent(this.app.vault.on(name, (file, oldPath) => this.forgetPathChecks(file?.path, oldPath)));
      this.registerEvent(this.app.vault.on("create", file => { void this.commentService.store.fileChanged(file?.path); }));
      this.registerEvent(this.app.vault.on("modify", file => { void this.commentService.store.fileChanged(file?.path, false, { reread: true }); }));
      this.registerEvent(this.app.vault.on("delete", file => { void this.commentService.store.fileChanged(file?.path, true); }));
      this.registerEvent(this.app.vault.on("rename", (file, oldPath) => {
        void this.commentService.store.fileChanged(oldPath, true).then(() => this.commentService.store.fileChanged(file?.path));
        void this.commentService.moved(file, oldPath).catch(error => this.logger?.warn?.("comments.move-failed", { error: error?.name || "Error" }));
      }));
      void this.commentService.start().then(() => { if (!this.disposed) this.commentInterface.start(); }).catch(error => this.logger?.warn?.("comments.load-failed", { error: error?.name || "Error" }));
      this.registerEvent(this.app.workspace.on("orbit-workspace:changed", () => this.quarantineIssue()));
      this.textWidth?.start();
      void this.start();
      this.app.workspace.trigger("orbit-personal:loaded");
    });
    this.changed(true);
    this.app.workspace.trigger("orbit-personal:loaded");
    span.end();
  }

  start() {
    if (this.disposed) return Promise.resolve();
    if (!this.starting) this.starting = this.startOnce().finally(() => { this.starting = null; });
    return this.starting;
  }
  async startOnce() {
    this.startFailure = "";
    try {
      if (!this.storeReady) {
        await settled(this.app, { first: this.localValue(STARTED_KEY) !== true, report: error => this.logger?.warn("store.sync-wait-failed", { error: messageOf(error) }) });
        if (this.disposed) return;
        this.storeCreated = await ensureStore(this.app) === true;
        this.storeReady = true;
        if (this.disposed) return;
      }
      if (!this.workspaceStarted) { this.workspaceStarted = true; await this.workspaceService.start(); }
      else await this.workspaceService.scan();
      if (this.disposed) return;
      if (!this.migrated) { this.migrated = true; await this.migrateLegacy(); }
      if (this.disposed) return;
      this.started = true;
      this.setIssue("startup", null);
      this.saveLocalValue(STARTED_KEY, true);
      this.changed(true);
      void this.guide.check({ created: this.storeCreated === true });
      await this.reminderService.start();
    } catch (error) {
      if (this.disposed) return;
      this.logger?.error("plugin.start-failed", error);
      this.startFailure = messageOf(error) || messageOf(null);
      this.setIssue("startup", error);
    } finally {
      if (!this.disposed) this.changed(true);
    }
  }

  async migrateLegacy() {
    try {
      const result = await require("./migrate").migrate(this.app, this.workspaceService);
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

  ready() { return !this.disposed && this.started; }
  status() {
    if (this.disposed) return { state: "stopped", message: "" };
    if (this.started) return { state: "ready", message: "" };
    if (this.startFailure) return { state: "failed", message: this.startFailure };
    return { state: "starting", message: "" };
  }
  forgetPathChecks(path, oldPath) {
    const paths = [path, oldPath].filter(item => typeof item === "string" && item);
    forgetPhysicalPaths(paths.length ? paths : undefined);
  }

  async refresh() {
    this.assertActive();
    if (!this.layoutReady) return;
    if (!this.started) {
      await this.start();
      if (!this.started) throw new Error(this.issues.startup || t("Orbit in Obsidian Personal is still starting. Try again in a moment."));
      return;
    }
    await this.workspaceService.scan();
    this.changed();
  }
  async settle() {
    this.assertActive();
    if (!this.layoutReady) return;
    if (!this.started) {
      await this.start();
      if (!this.started) throw new Error(this.issues.startup || t("Orbit in Obsidian Personal is still starting. Try again in a moment."));
      return;
    }
    await this.workspaceService.settle();
  }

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
      build: this.build(),
      workspace: this.workspaceService,
      properties: Object.freeze({ version: 1, order: properties.ORDER }),
      ready: () => this.ready(),
      status: () => this.status(),
      refresh: () => this.refresh(),
      settle: () => this.settle(),
      errors: () => this.errors(),
      subscribe: listener => this.subscribe(listener),
      request: request => this.request(request),
      deviceId: () => this.disposed ? null : this.deviceId(),
      preferences: () => this.preferences(),
      get: (kind, id) => kind === "task" ? this.workspaceService.get(id) : undefined,
      list: kind => kind === "task" ? this.workspaceService.list() : [],
    };
    const comments = Object.freeze({ version: 1,
      threads: filters => this.commentService.threads(filters),
      thread: id => this.commentService.thread(id),
      pathThreads: path => this.commentService.pathThreads(path),
      threadsRevision: () => this.commentService.threadsRevision(),
      reveal: request => this.commentService.reveal(request),
      reply: input => this.commentService.personReply(input),
      setState: input => this.commentService.personState(input),
      subscribe: listener => this.commentService.subscribe(listener) });
    Object.defineProperty(api, "comments", { enumerable: true, get: () => this.disposed ? null : comments });
    Object.defineProperty(api, "reviews", { enumerable: true, get: () => this.disposed ? null : reviews });
    return Object.freeze(api);
  }

  build() { return this.manifest?.version || "0.0.0"; }

  errors() { return !this.disposed && this.issues.startup ? [{ message: this.issues.startup }] : []; }

  preferences() { return { language: this.settings?.language === "en" ? "en" : "zh-CN" }; }

  subscribe(listener) {
    if (typeof listener !== "function") throw new TypeError("subscribe takes a function.");
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  assertActive() {
    if (this.disposed) throw new Error(t("Orbit in Obsidian Personal is not running. Enable the plugin and try again."));
  }
  assertScope() {
    this.assertActive();
    if (!this.workspaceStarted || !this.workspaceService?.started) throw new Error(t("Orbit in Obsidian Personal is still starting. Try again in a moment."));
  }
  assertReady() {
    this.assertActive();
    if (!this.started) throw new Error(this.issues.startup || t("Orbit in Obsidian Personal is still starting. Try again in a moment."));
  }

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
      case "task.link": case "task.unlink":
        this.assertReady();
        return workspace.linkDocument(args.taskId, args.path, args.expectedHeads, operation === "task.link");
      case "scope.get": this.assertScope(); return copy(workspace.scope);
      case "scope.set": {
        this.assertScope();
        const scope = await workspace.configure(scopePatch(args));
        if (!this.started) await this.start();
        return scope;
      }
      case "reminders.list": {
        this.assertReady();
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
        return { ...stats, file: stats.configured ? `${this.pluginFolder()}/${diagnosticsFile(month)}` : null };
      }
      case "diagnostics.flush": return { written: await sinkOf(this.app).flush() };
      case "maintenance.rebuild": return maintenance().rebuild(this);
      case "comment.threads": case "comment.thread": case "comment.select": case "comment.post": case "comment.reply": case "comment.state":
        return this.commentService.request(operation, args);
      default: throw new Error(t("Unknown request operation."));
    }
  }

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
  openStatus() { if (!this.disposed) new (maintenance().StatusModal)(this).open(); }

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

  notifyError(error) {
    if (this.disposed) return;
    new Notice(messageOf(error), 9000);
  }

  registerCommands() {
    this.addCommand({ id: "show-history", name: t("Show the history of this note"), checkCallback: checking => {
      const file = this.app.workspace.getActiveFile?.();
      if (!(file instanceof TFile) || file.extension !== "md") return false;
      if (!checking) void this.openHistory(file.path);
      return true;
    } });
    this.registerEvent(this.app.workspace.on("file-menu", (menu, file) => {
      if (!(file instanceof TFile) || file.extension !== "md") return;
      menu.addItem(item => item.setTitle(t("Show the history of this note")).setIcon("history").onClick(() => { void this.openHistory(file.path); }));
    }));
    this.addCommand({ id: "open-guide", name: t("Open the getting started guide"), callback: () => { this.guide?.open(); } });
    this.addCommand({ id: "show-my-reminders", name: t("Show my reminders"), callback: () => { void this.showMyReminders(); } });
    this.addCommand({ id: "rebuild-caches", name: t("Rebuild caches"), callback: () => this.openStatus() });
    this.addCommand({ id: "text-width-wider", name: t("Make text wider"), callback: () => this.textWidth?.step(textWidth.STEP) });
    this.addCommand({ id: "text-width-narrower", name: t("Make text narrower"), callback: () => this.textWidth?.step(-textWidth.STEP) });
    this.addCommand({ id: "text-width-reset", name: t("Reset text width"), callback: () => this.textWidth?.reset() });
  }
  async openHistory(path, options = {}) {
    try { await changes.openChanges(this.app, path, options); }
    catch (error) { new Notice(messageOf(error)); }
  }

  async showMyReminders() {
    try { this.assertActive(); await this.reminderService.show(); }
    catch (error) { this.notifyError(error); }
  }

  async loadSettings() {
    let data = null;
    try { data = await this.loadData(); }
    catch (error) { this.setIssue("settings", new Error(t("Orbit could not read its settings, so it uses the defaults: {error}", { error: messageOf(error) }))); }
    this.settings = settingsFrom(data);
  }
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
    } catch {}
  }
  deviceId() {
    if (typeof this.device === "string" && UUID.test(this.device)) return this.device;
    const stored = this.localValue(DEVICE_KEY);
    if (typeof stored === "string" && UUID.test(stored)) return (this.device = stored);
    const id = newId();
    this.saveLocalValue(DEVICE_KEY, id);
    return this.localValue(DEVICE_KEY) === id ? (this.device = id) : null;
  }

  pluginFolder() { return this.manifest?.dir || `${this.app.vault.configDir}/plugins/${this.manifest?.id || "orbit-personal"}`; }
  configureDiagnostics() {
    const sink = sinkOf(this.app), adapter = this.app.vault.adapter;
    const write = fileWriter({ adapter, folder: () => `${this.pluginFolder()}/diagnostics`,
      mkdir: path => ensureFolder(adapter, path.slice(0, path.lastIndexOf("/"))) });
    sink.configure({ device: this.device || "", write, base: adapter.getBasePath?.() || "", host: this });
  }

  onunload() {
    const logger = this.logger, sink = logger?.sink;
    if (sink) void sink.detachHost(this);
    void logger?.dispose().catch(() => {});
    this.disposed = true;
    this.unregisterCapabilities?.();
    this.unregisterCapabilities = null;
    this.reminderService?.dispose();
    this.workspaceService?.dispose();
    this.reviewService?.dispose?.();
    this.commentInterface?.dispose();
    this.commentService?.dispose();
    this.releaseEdition?.();
    this.guide?.dispose();
    for (const dialog of [...this.dialogs]) dialog.close();
    this.listeners.clear();
    this.statusEl?.remove();
    this.textWidth?.dispose();
    require("../../../../orbit-core/ui/floating").closeOverlays(this);
    releaseKitStyles(this);
    this.api = undefined;
    this.app.workspace.trigger("orbit-personal:changed");
  }
}

module.exports = OrbitPersonalPlugin;
