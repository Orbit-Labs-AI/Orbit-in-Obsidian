"use strict";
const { Plugin, Notice, setIcon, TFile } = require("obsidian");
const { newId } = require("../../../core/constants");
const { WorkspaceService, TASK_FIELDS } = require("./workspace");
const { ReminderService } = require("./reminders");
const { ReviewService } = require("./review");
const { ChoiceService } = require("./choice-service");
const { LifecycleService } = require("./lifecycle-service");
const { PropertyService } = require("./property-service");
const { t, configureI18n, registerCatalogs } = require("../../../../orbit-core/runtime/i18n");
const { forgetPhysicalPaths } = require("../../../../orbit-core/markdown/markdown");
const { registerCapabilities } = require("../../../../orbit-core/runtime/capabilities");
const { place, inStore, MIGRATED_SCHEMA } = require("../../../core/store-layout");
const properties = require("./properties");
const textWidth = require("../../../../orbit-core/ui/text-width");
const { readPluginData, savePluginData } = require("../../../../orbit-core/runtime/plugin-data");
const { storeRetry } = require("../../../../orbit-core/storage/store-retry");
const { createLogger, sinkOf, fileWriter, diagnosticsFile } = require("../../../../orbit-core/runtime/diagnostics");
const { settled, ensureStore, ensureFolder, markerSchema, markMigrated } = require("./store-start");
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
  () => require("../../../../orbit-core/locales/personal/common"),
  () => require("../../../../orbit-core/locales/personal/personal"),
  () => require("../../../../orbit-core/locales/personal/tasks"),
  () => require("../../../../orbit-core/locales/personal/board"),
  () => require("../../../../orbit-core/locales/personal/reviews"),
  () => require("../../../../orbit-core/locales/personal/ui-dialogs"),
  () => require("../../../../orbit-core/locales/personal/history"),
  () => require("../../../../orbit-core/locales/personal/guide"),
  () => require("../../../../orbit-core/locales/shared/comment-copy"),
  () => require("../../../../orbit-core/locales/personal/comments-ui"),
  () => require("../../../../orbit-core/locales/shared/controls"),
  () => require("../../../../orbit-core/locales/shared/drafts"),
  () => require("../../../../orbit-core/locales/shared/plugin-data"),
  () => require("../../../../orbit-core/locales/shared/structures"),
  () => require("./catalog"),
]);

const SHARED_KEY = Symbol.for("orbit.shared.v1");
const DEVICE_KEY = "orbit-personal-device", STARTED_KEY = "orbit-personal-started";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const LANGUAGES = Object.freeze(["zh-CN", "en"]);
const copy = v => JSON.parse(JSON.stringify(v));

function ensureRouter(app) {
  const shared = (app[SHARED_KEY] ||= {});
  if (shared.router) return shared.router;
  const routes = new Map();
  shared.router = {
    register(route, handler, owner = null) {
      const entry = { handler, owner };
      routes.set(route, entry);
      return () => { if (routes.get(route) === entry) routes.delete(route); };
    },
    has: route => routes.has(route),
    async open(route, payload, options) {
      const entry = routes.get(route);
      if (!entry) return false;
      await entry.handler(payload, options);
      return true;
    },
    releaseOwner(owner) { for (const [k, v] of [...routes]) if (v.owner === owner) routes.delete(k); },
  };
  return shared.router;
}

function textWidthSettingsFrom(v) {
  const d = textWidth.DEFAULTS;
  return {
    textWidthSlider: typeof v.textWidthSlider === "boolean" ? v.textWidthSlider : d.textWidthSlider,
    textWidthDefault: Number.isInteger(v.textWidthDefault) && v.textWidthDefault >= textWidth.MIN && v.textWidthDefault <= textWidth.MAX ? v.textWidthDefault : d.textWidthDefault,
    textWidthSliderLength: Number.isInteger(v.textWidthSliderLength) && v.textWidthSliderLength >= textWidth.SLIDER_LENGTH.min && v.textWidthSliderLength <= textWidth.SLIDER_LENGTH.max
      ? v.textWidthSliderLength : d.textWidthSliderLength,
  };
}
function commentSettings(v) {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const out = {};
  for (const k of ["margin", "marginAutoFold"]) if (typeof v[k] === "boolean") out[k] = v[k];
  if (Number.isFinite(v.marginWidth)) out.marginWidth = v.marginWidth;
  return Object.keys(out).length ? out : null;
}
function settingsFrom(data) {
  const v = data && typeof data === "object" && !Array.isArray(data) ? data : {};
  return {
    language: LANGUAGES.includes(v.language) ? v.language : "zh-CN",
    remindersEnabled: typeof v.remindersEnabled === "boolean" ? v.remindersEnabled : true,
    ...textWidthSettingsFrom(v),
    ...(GUIDE_VALUES.includes(v.guide) ? { guide: v.guide } : {}),
    ...(commentSettings(v.comments) ? { comments: commentSettings(v.comments) } : {}),
  };
}
function scopePatch(args) {
  const keys = Object.keys(args);
  if (!keys.length || keys.some(k => !["watchedFolders", "excludedFolders"].includes(k) || !Array.isArray(args[k]) || args[k].some(f => typeof f !== "string"))) {
    throw new Error(t("scope.set takes watchedFolders and excludedFolders, each a list of vault folders."));
  }
  return { ...args };
}

function taskValues(values) {
  if (!values || typeof values !== "object" || Array.isArray(values) || Object.keys(values).some(key => !TASK_FIELDS.includes(key))) throw new Error(t("Unsupported native task field."));
  return values;
}

class OrbitPersonalPlugin extends Plugin {
  async onload() {
    Object.assign(this, {
      disposed: false, started: false, storeReady: false, workspaceStarted: false, migrated: false, layoutReady: false,
      starting: null, startFailure: "", issues: {}, listeners: new Set(), dialogs: new Set(), saving: Promise.resolve(), device: null, choiceTimer: null,
    });
    this.logger = createLogger(this.app, { plugin: this.manifest?.id || "orbit-personal", build: this.build() });
    const span = this.logger.span("plugin.load");
    try { this.deviceId(); } catch {}
    this.settings = settingsFrom(null);
    configureI18n(() => this.settings.language);
    await this.loadSettings();
    if (this.disposed) return;
    this.configureDiagnostics();

    this.router = ensureRouter(this.app);
    this.router.register("changes.open", ({ path } = {}) => path && this.openHistory(path), this);
    this.workspaceService = new WorkspaceService(this);
    this.choiceService = new ChoiceService(this);
    this.lifecycleService = new LifecycleService(this);
    this.propertyService = new PropertyService(this);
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
        choices: this.api.choices,
        lifecycle: this.api.lifecycle,
        store: { version: 1, inStore, place, deviceId: () => this.disposed ? null : this.deviceId(), ready: () => this.ready(),
          preferences: () => this.preferences(), properties: this.api.properties },
        changes: historyCapability({ threads: p => this.commentService.pathThreads(p), reveal: r => this.commentService.reveal(r) }),
      },
    });
    changes.registerChangesView(this);
    this.historySource = historyVersionSource(this.app);
    this.register(registerHistorySource(this.app, this.historySource));
    this.registerMarkdownCodeBlockProcessor?.("orbit-choice", (source, el, ctx) => this.choiceService.renderCodeBlock(source, el, ctx));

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
    this.registerEvent(this.app.workspace.on("file-menu", (menu, file) => {
      if (!(file instanceof TFile) || file.extension !== "md" || inStore(file.path)) return;
      menu.addItem(item => item.setTitle(t("Show the history of this note")).setIcon("history").onClick(() => { void this.openHistory(file.path); }));
      menu.addItem(item => item.setTitle(t("Archive note safely")).setIcon("archive").onClick(() => {
        void this.lifecycleService.apply({ action: "archive", paths: [file.path] }).then(() => new Notice(t("Note archived."))).catch(e => this.notifyError(e));
      }));
    }));
    this.commentsView = this.addChild(new PersonalComments(this));

    this.app.workspace.onLayoutReady(() => {
      if (this.disposed || this.layoutReady) return;
      this.layoutReady = true;
      for (const name of ["create", "delete", "rename"]) this.registerEvent(this.app.vault.on(name, (f, old) => this.forgetPathChecks(f?.path, old)));
      const watchChoice = (...paths) => {
        if (this.disposed) return;
        const root = `${place("choices")}/`;
        if (!paths.some(p => typeof p === "string" && p.startsWith(root) && p.endsWith(".json"))) return;
        clearTimeout(this.choiceTimer);
        this.choiceTimer = setTimeout(() => {
          this.choiceTimer = null;
          if (!this.disposed) void this.choiceService?.reload?.().catch(() => {});
        }, 120);
      };
      this.registerEvent(this.app.vault.on("create", f => {
        void this.commentService.store.fileChanged(f?.path);
        watchChoice(f?.path);
      }));
      this.registerEvent(this.app.vault.on("modify", f => {
        void this.commentService.store.fileChanged(f?.path, false, { reread: true });
        watchChoice(f?.path);
      }));
      this.registerEvent(this.app.vault.on("delete", f => {
        void this.commentService.store.fileChanged(f?.path, true);
        watchChoice(f?.path);
      }));
      this.registerEvent(this.app.vault.on("rename", (f, old) => {
        void this.commentService.store.fileChanged(old, true).then(() => this.commentService.store.fileChanged(f?.path));
        void this.commentService.moved(f, old).catch(e => this.logger?.warn?.("comments.move-failed", { error: e?.name || "Error" }));
        if (f?.path && old) void this.choiceService.renameNote(old, f.path).catch(() => {});
        watchChoice(f?.path, old);
      }));
      void this.commentService.start().then(() => { if (!this.disposed) this.commentInterface.start(); }).catch(e => this.logger?.warn?.("comments.load-failed",
        { error: e?.name || "Error" }));
      this.registerEvent(this.app.workspace.on("orbit-workspace:changed", () => this.quarantineIssue()));
      this.reviewService.start();
      this.textWidth?.start();
      void this.start();
    });
    this.changed(true);
    this.app.workspace.trigger("orbit-personal:loaded");
    span.end();
  }

  start() {
    if (this.disposed) return Promise.resolve();
    return (this.starting ||= this.startOnce().finally(() => { this.starting = null; }));
  }
  async startOnce() {
    this.startFailure = "";
    try {
      if (!this.storeReady) {
        await settled(this.app, { first: this.localValue(STARTED_KEY) !== true, report: e => this.logger?.warn("store.sync-wait-failed", { error: messageOf(e) }) });
        if (this.disposed) return;
        this.storeCreated = await ensureStore(this.app) === true;
        this.storeReady = true;
        if (this.disposed) return;
      }
      this.workspaceStarted = true;
      if (this.workspaceService.started) await this.workspaceService.scan();
      else await this.workspaceService.start();
      if (this.disposed) return;
      if (!this.migrated) {
        if (await markerSchema(this.app) < MIGRATED_SCHEMA) {
          try {
            await this.workspaceService.migrateAllLegacy();
            await markMigrated(this.app);
            this.migrated = true;
            this.setIssue("migration", null);
          } catch (error) {
            this.logger?.warn?.("workspace.migrate-failed", { error: messageOf(error) });
            this.setIssue("migration", error);
          }
        } else {
          this.migrated = true;
        }
      }
      await Promise.all([
        this.choiceService?.start?.().catch(() => {}),
        this.lifecycleService?.start?.().catch(() => {}),
      ]);
      if (this.disposed) return;
      this.started = true;
      this.setIssue("startup", null);
      this.saveLocalValue(STARTED_KEY, true);
      this.changed(true);
      void this.guide?.check?.({ created: this.storeCreated === true });
      await this.reminderService?.start?.();
    } catch (error) {
      if (this.disposed) return;
      this.logger?.error("plugin.start-failed", error);
      this.startFailure = messageOf(error) || messageOf(null);
      this.setIssue("startup", error);
    } finally {
      if (!this.disposed) this.changed(true);
    }
  }

  ready() { return !this.disposed && this.started; }
  status() {
    if (this.disposed) return { state: "stopped", message: "" };
    if (this.started) return { state: "ready", message: "" };
    return this.startFailure ? { state: "failed", message: this.startFailure } : { state: "starting", message: "" };
  }
  forgetPathChecks(p, old) {
    const paths = [p, old].filter(x => typeof x === "string" && x);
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
    await this.workspaceService.refresh();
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
    const bind = (svc, names, extra = {}) => Object.freeze({ version: 1, ...Object.fromEntries(names.map(n => [n, (...a) => svc[n](...a)])), ...extra });
    const facets = {
      reviews: bind(this.reviewService, ["revision", "get", "list", "transition", "timeline", "request", "revised"]),
      choices: bind(this.choiceService, ["revision", "list", "get", "create", "update", "conclude", "archive", "remove", "restore", "revisitDue", "subscribe"]),
      lifecycle: bind(this.lifecycleService, ["impact", "apply", "restore", "scanAttachments", "collectOrphans", "health"]),
      comments: bind(this.commentService, ["threads", "thread", "pathThreads", "threadsRevision", "reveal", "subscribe"],
        { reply: i => this.commentService.personReply(i), setState: i => this.commentService.personState(i) }),
    };
    const api = {
      version: 1, build: this.build(), workspace: this.workspaceService, router: this.router,
      properties: Object.freeze({ version: 1, order: properties.ORDER, isYours: path => this.propertyService.isYours(path) }),
      ready: () => this.ready(), status: () => this.status(), refresh: () => this.refresh(), settle: () => this.settle(),
      errors: () => this.errors(), subscribe: fn => this.subscribe(fn), request: r => this.request(r),
      deviceId: () => this.disposed ? null : this.deviceId(), preferences: () => this.preferences(),
      get: (kind, id) => kind === "task" ? this.workspaceService.get(id) : kind === "choice" ? this.choiceService.get(id) : undefined,
      list: kind => kind === "task" ? this.workspaceService.list() : kind === "choice" ? this.choiceService.list() : [],
    };
    for (const [k, v] of Object.entries(facets)) Object.defineProperty(api, k, { enumerable: true, get: () => this.disposed ? null : v });
    return Object.freeze(api);
  }

  build() { return this.manifest?.version || "0.0.0"; }
  errors() { return !this.disposed && this.issues.startup ? [{ message: this.issues.startup }] : []; }
  preferences() { return { language: this.settings?.language === "en" ? "en" : "zh-CN" }; }
  subscribe(fn) {
    if (typeof fn !== "function") throw new TypeError("subscribe takes a function.");
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
    }
  assertActive() { if (this.disposed) throw new Error(t("Orbit in Obsidian Personal is not running. Enable the plugin and try again.")); }
  assertScope() {
    this.assertActive();
    if (!this.workspaceStarted || !(this.workspaceService?.started || this.workspaceService?.scopeError)) throw new Error(t("Orbit in Obsidian Personal is still starting. Try again in a moment."));
    }
  assertReady() {
    this.assertActive();
    if (!this.started) throw new Error(this.issues.startup || t("Orbit in Obsidian Personal is still starting. Try again in a moment."));
    }

  async request(request) {
    this.assertActive();
    if (!request || typeof request !== "object" || Array.isArray(request)) throw new Error(t("Provide a JSON request object."));
    const { operation, ...args } = request, ws = this.workspaceService, reviews = this.reviewService;
    if (operation?.startsWith("comment.")) return this.commentService.request(operation, args);
    if (operation?.startsWith("choice.")) { this.assertReady(); return this.choiceService.request(operation, args); }
    if (["document.normalize", "document.normalizeAll", "document.undoNormalize"].includes(operation)) { this.assertReady(); return this.propertyService.request(operation, args); }
    if (operation?.startsWith("lifecycle.") || operation?.startsWith("document.")) {
      this.assertReady(); return this.lifecycleService.request(operation, args);
    }
    switch (operation) {
      case "workspace.query": this.assertReady(); return ws.query(args);
      case "workspace.scan": this.assertReady();
      await ws.refresh();
      this.quarantineIssue();
      return {
        items: ws.count(), diagnostics: ws.diagnostics, quarantined: ws.quarantined() };
      case "workspace.canvas": this.assertReady(); return ws.exportCanvas(args.ids, { title: args.title });
      case "workspace.migrate": this.assertReady();
      return ws.migrateFromMarkdown(args.path || place("tasks"), { dryRun: args.dryRun === true });
      case "task.create": this.assertReady(); return ws.createTask(taskValues(args.values));
      case "task.update":
        this.assertReady();
        if (!ws.get(args.id)) throw new Error(t("Task no longer exists; update cannot create it."));
        if (!Array.isArray(args.expectedHeads)) throw new Error(t("Query the task, then provide expectedHeads for a guarded update."));
        return ws.updateTask(args.id, taskValues(args.patch), { expectedHeads: args.expectedHeads });
      case "task.toggle": this.assertReady(); return ws.toggleTask(args.id, args.expectedHeads);
      case "task.link": case "task.unlink": this.assertReady();
      return ws.linkDocument(args.taskId, args.path, args.expectedHeads, operation === "task.link");
      case "history.query": this.assertReady(); return ws.history(args.id, args.limit || 50);
      case "board.layout.get": this.assertReady(); return ws.boardLayout();
      case "board.layout.set": this.assertReady(); return ws.setBoardLayout(args);
      case "scope.get": this.assertScope(); return copy(ws.scope);
      case "scope.set": {
        this.assertScope();
        const scope = await ws.configure(scopePatch(args));
        if (!this.started) await this.start();
        return scope;
        }
      case "reminders.list": {
        this.assertReady();
        if (!this.reminderService.started) await this.reminderService.start();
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
        for (const k of ["level", "plugin", "event", "since"]) if (args[k] !== undefined) {
          if (typeof args[k] !== "string" || args[k].length > 200) throw new Error(t("diagnostics.recent takes limit, level, plugin, event and since."));
          filter[k] = args[k];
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
    this.registerDomEvent(el, "keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); this.openStatus(); } });
  }
  renderStatus() {
    const el = this.statusEl;
    if (!el) return;
    const problems = this.problems(), text = t("Orbit · Needs attention"), rev = JSON.stringify([problems, text]);
    if (el.dataset.revision === rev) return;
    el.dataset.revision = rev; el.hidden = !problems.length; this.statusText.setText(text);
    el.setAttribute("aria-label", problems.length ? `${text}: ${problems.join(" ")}` : text);
  }
  openStatus() { if (!this.disposed) new (maintenance().StatusModal)(this).open(); }
  setIssue(key, error) {
    if (this.disposed) return;
    const msg = error ? messageOf(error) : "";
    if ((this.issues[key] || "") === msg) return;
    if (msg) this.issues[key] = msg; else delete this.issues[key];
    this.changed();
  }
  problems() { return this.disposed ? [] : [...new Set(Object.values(this.issues).filter(Boolean))]; }
  quarantineIssue() {
    const list = this.workspaceService?.quarantined?.() || [];
    this.setIssue("quarantine", list.length ? new Error(t("{count} note(s) could not be read for tasks and are set aside, so their tasks may be out of date: {files}", {
      count: list.length, files: list.slice(0, 3).map(x => x.path).join(", ") })) : null);
  }
  changed(force = false) {
    if (this.disposed) return;
    this.renderStatus();
    for (const fn of [...this.listeners]) { try { fn(); } catch (e) { this.logger?.error("plugin.listener-failed", e); } }
    for (const d of [...this.dialogs]) d.refresh?.();
    const state = JSON.stringify([this.ready(), this.problems()]);
    if (force || state !== this.serviceState) { this.serviceState = state; this.app.workspace.trigger("orbit-personal:changed"); }
  }
  notifyError(error) { if (!this.disposed) new Notice(messageOf(error), 9000); }

  registerCommands() {
    this.addCommand({ id: "show-history", name: t("Show the history of this note"), checkCallback: checking => {
      const f = this.app.workspace.getActiveFile?.();
      if (!(f instanceof TFile) || f.extension !== "md") return false;
      if (!checking) void this.openHistory(f.path);
      return true;
    } });
    this.addCommand({ id: "insert-choice", name: t("Insert choice record"), editorCallback: (editor,
      view) => { void this.choiceService.insertFromEditor(editor, view?.file).catch(e => this.notifyError(e)); } });
    this.addCommand({ id: "archive-note-safely", name: t("Archive note safely"), checkCallback: checking => {
      const f = this.app.workspace.getActiveFile?.();
      if (!(f instanceof TFile) || f.extension !== "md" || inStore(f.path)) return false;
      if (!checking) void this.lifecycleService.apply({ action: "archive", paths: [f.path] }).then(() => new Notice(t("Note archived."))).catch(e => this.notifyError(e));
      return true;
    } });
    this.addCommand({ id: "normalize-document-properties", name: t("Normalize document properties"), checkCallback: checking => {
      const f = this.app.workspace.getActiveFile?.();
      if (!(f instanceof TFile) || !this.propertyService.covers(f.path)) return false;
      if (!checking) void this.normalizeNote(f.path);
      return true;
    } });
    this.addCommand({ id: "normalize-all-document-properties", name: t("Normalize all document properties"), callback: () => this.openProperties() });
    this.addCommand({ id: "undo-normalize-document-properties", name: t("Undo the last change of document properties"), callback: () => { void this.undoProperties(); } });
    this.addCommand({ id: "open-guide", name: t("Open the getting started guide"), callback: () => { this.guide?.open(); } });
    this.addCommand({ id: "show-my-reminders", name: t("Show my reminders"), callback: () => { void this.showMyReminders(); } });
    this.addCommand({ id: "rebuild-caches", name: t("Rebuild caches"), callback: () => this.openStatus() });
    this.addCommand({ id: "text-width-wider", name: t("Make text wider"), callback: () => this.textWidth?.step(textWidth.STEP) });
    this.addCommand({ id: "text-width-narrower", name: t("Make text narrower"), callback: () => this.textWidth?.step(-textWidth.STEP) });
    this.addCommand({ id: "text-width-reset", name: t("Reset text width"), callback: () => this.textWidth?.reset() });
  }
  openProperties() { if (!this.disposed) new (require("./property-dialog").PropertyDialog)(this).open(); }
  async normalizeNote(p) {
    try {
      const { changed, changes, kept } = await this.propertyService.normalize(p);
      new Notice(changed ? t("Properties: {changes}", { changes: require("./property-dialog").changeText({ changes, kept, refused: "" }) }) : t("The properties of this note are in order."));
    } catch (e) { this.notifyError(e); }
  }
  async undoProperties() {
    try {
      const { restored, skipped } = await this.propertyService.undo();
      new Notice([t("{count} note(s) have their former properties again.", { count: restored }), ...(skipped.length ? [t("Left as they are, because their properties changed since or their files are in use: {files}", { files: skipped.join(", ") })] : [])].join(" "));
    } catch (e) { this.notifyError(e); }
  }
  async openHistory(p, opts = {}) { try { await changes.openChanges(this.app, p, opts); } catch (e) { new Notice(messageOf(e)); } }
  async showMyReminders() { try { this.assertActive(); await this.reminderService.show(); } catch (e) { this.notifyError(e); } }

  async loadSettings() {
    const { state, data } = await readPluginData(this);
    this.settingsUnreadable = state === "unreadable";
    if (this.settingsUnreadable) this.setIssue("settings", new Error(t("Orbit could not read its settings, so it uses the defaults: {error}", { error: t("the file cannot be read") })));
    this.settings = settingsFrom(data);
    if (this.settingsUnreadable) (this.settingsRetry = storeRetry(() => this.retrySettings())).schedule();
  }
  async retrySettings() {
    await this.takeSettings();
    if (this.settingsUnreadable && !this.disposed) this.settingsRetry.schedule();
  }
  async updateSettings(patch) {
    this.assertActive();
    this.applySettings(settingsFrom({ ...this.settings, ...patch }));
    const save = this.saving.catch(() => {}).then(() => this.saveSettings(patch));
    this.saving = save;
    try { await save; this.setIssue("settings", null); }
    catch (e) { this.setIssue("settings", new Error(t("Local settings were not saved: {error}", { error: messageOf(e) }))); throw e; }
  }
  async saveSettings(patch) {
    if (this.settingsUnreadable) {
      const { state, data } = await readPluginData(this);
      if (state === "ok") this.applySettings(settingsFrom({ ...settingsFrom(data), ...patch }));
    }
    const answer = await savePluginData(this, this.settings);
    this.settingsUnreadable = false;
    if (answer === "changed") await this.takeSettings();
  }
  applySettings(next) {
    const old = this.settings, lang = old.language !== next.language;
    this.settings = next;
    if (lang) {
      this.registerCommands();
      this.app.workspace.trigger("orbit-language:changed", next.language);
      this.app.workspace.trigger("orbit-personal:preferences", this.preferences());
    }
    this.textWidth?.settingsChanged();
    this.changed(lang || old.remindersEnabled !== next.remindersEnabled);
  }
  async onExternalSettingsChange() {
    if (this.disposed) return;
    await this.saving.catch(() => {});
    await this.takeSettings();
  }
  async takeSettings() {
    const { state, data } = await readPluginData(this);
    if (this.disposed || state !== "ok") return;
    this.settingsUnreadable = false;
    this.setIssue("settings", null);
    const next = settingsFrom(data);
    if (JSON.stringify(next) === JSON.stringify(this.settings)) return;
    this.applySettings(next); this.settingTab?.refresh();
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
    const id = newId(); this.saveLocalValue(DEVICE_KEY, id);
    return this.localValue(DEVICE_KEY) === id ? (this.device = id) : null;
  }
  pluginFolder() { return this.manifest?.dir || `${this.app.vault.configDir}/plugins/${this.manifest?.id || "orbit-personal"}`; }
  configureDiagnostics() {
    const sink = sinkOf(this.app), adapter = this.app.vault.adapter;
    const write = fileWriter({ adapter, folder: () => `${this.pluginFolder()}/diagnostics`, mkdir: p => ensureFolder(adapter, p.slice(0, p.lastIndexOf("/"))) });
    sink.configure({ device: this.device || "", write, base: adapter.getBasePath?.() || "", host: this });
  }
  onunload() {
    const sink = this.logger?.sink;
    if (sink) void sink.detachHost(this);
    void this.logger?.dispose().catch(() => {});
    this.disposed = true;
    clearTimeout(this.choiceTimer); this.choiceTimer = null;
    this.settingsRetry?.reset();
    this.router?.releaseOwner?.(this);
    this.unregisterCapabilities?.(); this.unregisterCapabilities = null;
    this.historySource?.dispose?.();
    this.reminderService?.dispose();
    this.workspaceService?.dispose();
    this.reviewService?.dispose?.();
    this.choiceService?.dispose?.();
    this.lifecycleService?.dispose?.();
    this.propertyService?.dispose();
    this.commentInterface?.dispose();
    this.commentService?.dispose();
    this.releaseEdition?.();
    this.guide?.dispose();
    for (const d of [...this.dialogs]) d.close();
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
