"use strict";

const { Plugin, Notice, TFolder, setIcon } = require("obsidian");
const { Journal, readIdentity } = require("../../orbit-core/collab/journal");
const { enhanceJournal } = require("../../orbit-collab-core/core");
const { validLogin } = require("../../orbit-core/runtime/login");
const { safeNotePath } = require("../../orbit-core/storage/vault-paths");
const { newId } = require("../../orbit-core/runtime/ids");
const { validateDevice, TEAM_DEFAULTS, DECISION_FORMAT, isReviewDecision } = require("../../orbit-core/collab/core-constants");
const { inStore, place, placeOf, currentLayout, setLayout, layoutOf, watchLayout } = require("../../orbit-collab-core/store-layout");
const { WorkspaceService } = require("../../orbit-collab-core/workspace");
const { todayIso: localDate } = require("../../orbit-core/runtime/dates");
const { IdentityExtension } = require("../../orbit-collab-core/identity-extension");
const { ReminderService } = require("../../orbit-collab-core/reminders");
const { ReviewService } = require("../../orbit-collab-core/review");
const { renderPerson, pickMember, pickMembers, validateAlias, personColor } = require("../../orbit-collab-core/people");
const { t, configureI18n, registerCatalogs } = require("../../orbit-core/runtime/i18n");
const { releaseKitStyles } = require("../../orbit-core/ui/kit-styles");
const { startupScheduler } = require("../../orbit-core/runtime/startup");
const { changeBus } = require("../../orbit-core/runtime/change-bus");
const { viewSnapshot } = require("../../orbit-core/storage/view-snapshot");

registerCatalogs([
  () => require("../../orbit-core/locales/collab/common"),
  () => require("../../orbit-core/locales/collab/identity"),
  () => require("../../orbit-core/locales/collab/storage"),
  () => require("../../orbit-core/locales/collab/properties"),
  () => require("../../orbit-core/locales/collab/reviews"),
  () => require("../../orbit-core/locales/collab/notify"),
  () => require("../../orbit-core/locales/collab/changes"),
  () => require("../../orbit-core/locales/collab/store"),
  () => require("../../orbit-core/locales/collab/board-panels"),
  () => require("../../orbit-core/locales/collab/board-posts"),
  () => require("../../orbit-core/locales/collab/decisions"),
  () => require("../../orbit-core/locales/collab/discussion"),
  () => require("../../orbit-core/locales/collab/ui-dialogs"),
  () => require("../../orbit-core/locales/collab/lifecycle"),
  () => require("../../orbit-core/locales/shared/loading"),
  () => require("../../orbit-core/locales/shared/controls"),
]);
const { assertPhysicalPath, forgetPhysicalPaths, inScope, safePath, within } = require("../../orbit-collab-core/markdown");
const { documentPolicy } = require("../../orbit-collab-core/document-metadata");
const { PERMISSIONS, configurePermissions } = require("../../orbit-collab-core/permissions");
const { layoutOf: memberLayoutOf, DEFAULT_LAYOUT } = require("../../orbit-collab-core/member-folders");
const { PathMoves } = require("../../orbit-collab-core/path-moves");
const { DocumentLifecycle } = require("../../orbit-collab-core/document-lifecycle");
const properties = require("../../orbit-collab-core/properties");
const textWidth = require("../../orbit-collab-core/text-width");
const vaultPaths = require("../../orbit-collab-core/vault-paths");
const { createLogger } = require("../../orbit-collab-core/diagnostics");
const { watchHead, useGitLogger } = require("../../orbit-collab-core/git-history");
const { registerCapabilities } = require("../../orbit-core/runtime/capabilities");
const { fencedBlocks } = require("../../orbit-core/markdown/fences");
const { PRIORITY_LABELS, PERMISSION_LABELS, messageOf, hasConflicts, button } = require("./ui");
const { IdentitySettingsTab } = require("./settings-tab");
const { AccessHost } = require("./access");
const { GuideService } = require("./guide");
const { identityStamp } = require("./git-identity");
const { parentFolders, readsLayout2, syncFileOf, isSyncFile, readTeamState, keptTieBreaker, readDevicesState, buildReadinessSummary, saveTeamPatch, buildReadiness, refreshAdminList, readSyncFileAdmins } = require("./team-admin");
const { getStoreStatus, migrateStoreLayout, onLayoutSwitched, tidyLegacyStore, configureDiagnosticsSink, writeMissingPropertyTypes, writeStoreCatalog } = require("./store-ops");
const { dispatchRequest } = require("./request-router");
const requestErrors = () => require("../../orbit-core/runtime/request-errors");

const POLL_MS = 60000, STORE_EVENT_DELAY_MS = 400, FRESH_MS = 2000;
const COMPACT_DELAY_MS = 120000, COMPACT_RETRY_MS = 3600000, COMPACT_DAILY_MS = 86400000;
const CAPACITY_WARNINGS = Object.freeze({
  near: "The shared log is filling up: {active} of {limit} active entries. Resolve finished threads and close old decisions; Orbit then moves settled history into packs.",
  full: "The shared log has reached 50,000 active entries. Resolve finished threads, close old decisions, or delete what you no longer need; Orbit then moves settled history into packs. If this keeps happening, look for a tool writing in a loop.",
  files: "The journal folder holds more than 100,000 files. Orbit keeps working, but loading slows down; resolve finished threads and close old decisions so settled history can move into packs.",
});
const BUILD = "2026.12.04-dev.19";
const DEVICE_KEY = "orbit-identity-device";
const DEVICE_RETRY_MS = 300000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const JOURNAL_PLACES = Object.freeze(["events", "packs", "purged", "flags", "admin"]);
const IDENTITY_MILESTONES = Object.freeze(["identity:actor", "identity:journal", "identity:workspace", "identity:reminders"]);
const ADMIN_REFRESH_DELAY_MS = 300;
const TEAM_REFRESH_DELAY_MS = 300;
const LEGACY_TIDY_DELAY_MS = 10000;
const SYNC_LOAD_WAIT_MS = 5000;
const STATUS_SNAPSHOT_VERSION = 1;
function topicSpec(args) {
  const spec = {};
  for (const key of ["keys", "kind", "path", "review", "hidden"]) if (args[key] !== undefined) spec[key] = args[key];
  return spec;
}
const DEFAULT_SETTINGS = Object.freeze({
  enableFolderAttribution: false,
  autoAttributeNewNotes: true,
  remindersEnabled: true,
  defaultFolder: "",
  excludedFolders: [],
  language: "zh-CN",
  memberRoot: DEFAULT_LAYOUT.memberRoot,
  weeklyFolder: DEFAULT_LAYOUT.weeklyFolder,
  ...textWidth.DEFAULTS,
  guidePage: "",
});
const PROTECTED_FOLDER = /^(?:private|archive|archives|archived|私有|私人|归档)$/i;
const COMMENTS_REQUIRED = "Enable Orbit Comments to use comments.";
const PROVIDER_INVALID = "The comment provider is incompatible. Update the collaboration plugins together.";
const PROVIDER_METHODS = Object.freeze(["start", "dispose", "sourceFor", "location", "documents", "refresh", "query", "capture", "revision",
  "add", "edit", "resolve", "reattach", "react", "reactions", "open", "canWrite", "archived", "mutate", "sourcesReady"]);
const liveComments = plugin => plugin.commentsService && !plugin.commentsService.disposed ? plugin.commentsService : null;
function commentsProvider(plugin) {
  const service = liveComments(plugin);
  if (!service) throw new Error(t(COMMENTS_REQUIRED));
  return service;
}


function relativeSegments(path, allowEmpty = false) {
  if (allowEmpty && path === "") return [];
  if (typeof path !== "string" || !path || path.length > 1024 || path !== path.trim()
    || /[\\:*?"<>|\u0000-\u001f\u007f]/.test(path)) {
    throw requestErrors().requestRefusal(t("Use a vault-relative path with ordinary folder and file names, separated by /."), "INVALID_ARGUMENT");
  }
  const segments = path.split("/");
  if (segments.some((part) => !part || part === "." || part === ".." || part !== part.trim() || part.endsWith("."))) {
    throw requestErrors().requestRefusal(t("Empty segments, traversal, and leading or trailing spaces or dots are not allowed."), "INVALID_ARGUMENT");
  }
  return segments;
}

function settingsFrom(data) {
  if (data == null) return { ...DEFAULT_SETTINGS, excludedFolders: [] };
  if (typeof data !== "object" || Array.isArray(data)) throw new Error(t("Local settings are invalid. Review and save the settings to reset them safely."));
  const settings = { ...DEFAULT_SETTINGS, ...data };
  if (typeof settings.autoAttributeNewNotes !== "boolean" || typeof settings.enableFolderAttribution !== "boolean" || typeof settings.remindersEnabled !== "boolean" || typeof settings.defaultFolder !== "string"
    || !Array.isArray(settings.excludedFolders) || settings.excludedFolders.length > 100 || !["zh-CN", "en"].includes(settings.language)
    || !textWidth.validSettings(settings) || typeof settings.guidePage !== "string" || settings.guidePage.length > 512) {
    throw new Error(t("Local settings are invalid. Review and save the settings to reset them safely."));
  }
  relativeSegments(settings.defaultFolder, true);
  for (const folder of settings.excludedFolders) relativeSegments(folder);
  return {
    enableFolderAttribution: settings.enableFolderAttribution,
    autoAttributeNewNotes: settings.autoAttributeNewNotes,
    remindersEnabled: settings.remindersEnabled,
    defaultFolder: settings.defaultFolder,
    excludedFolders: [...new Set(settings.excludedFolders)],
    language: settings.language,
    textWidthSlider: settings.textWidthSlider,
    textWidthDefault: settings.textWidthDefault,
    textWidthSliderLength: settings.textWidthSliderLength,
    guidePage: settings.guidePage && /\.md$/i.test(settings.guidePage) && (() => { try { relativeSegments(settings.guidePage); return true; } catch { return false; } })() ? settings.guidePage : "",
    ...memberLayoutOf(settings),
  };
}


function windowHidden() {
  try { return window.document?.hidden === true; } catch { return false; }
}

function paintedStatusOf(model) {
  if (!model || typeof model !== "object" || typeof model.stamp !== "string" || !model.stamp || typeof model.root !== "string") return null;
  if (model.login !== null && !validLogin(model.login)) return null;
  return Object.freeze({ login: model.login, label: typeof model.label === "string" ? model.label : "", stamp: model.stamp, root: model.root });
}

class OrbitIdentityPlugin extends Plugin {
  async onload() {
    this.disposed = false;
    require("../../orbit-collab-core/changes").registerChangesView(this);
    this.logger = createLogger(this.app, { plugin: this.manifest?.id || "orbit-identity", build: this.suiteBuild() }); useGitLogger(this.logger);
    const loadSpan = this.logger.span("plugin.load");
    this.startup = startupScheduler(this.app);
    this.bus = changeBus(this.app);
    this.lifetime = new AbortController();
    this.layoutStarted = false; this.layoutConfirmed = false;
    this.actor = null;
    this.identityError = "";
    this.journalError = "";
    this.settingsError = "";
    this.lastChecked = null;
    this.refreshPromise = null;
    this.identityRequested = false;
    this.journalRequested = false;
    this.journalPaths = null;
    this.journalQueue = Promise.resolve();
    this.listeners = new Set();
    this.dialogs = new Set();
    this.issues = {};
    this.pendingStorePaths = null;
    this.membersSettled = false;
    this.adminList = []; this.syncFileAdmins = null;
    configurePermissions({ isAdmin: login => this.isAdmin(login) });
    this.device = null;
    try { this.deviceId(); } catch {}
    this.settings = settingsFrom(null);
    configureI18n(() => this.settings.language);
    this.settingsTrusted = false;
    this.statusSnapshot = viewSnapshot(this.app, { plugin: this.manifest?.id || "orbit-identity", view: "status", version: STATUS_SNAPSHOT_VERSION });
    this.paintedStatus = paintedStatusOf(this.statusSnapshot.read()?.model);
    this.registerIdentityCommands();
    try {
      this.settings = settingsFrom(await this.loadData());
      this.settingsTrusted = true;
    } catch (error) {
      this.settingsError = messageOf(error);
    }
    if (this.disposed) return;
    if (this.settings.language !== DEFAULT_SETTINGS.language) this.registerIdentityCommands();

    this.storeMoving = false; this.storeState = { phase: "", done: 0, total: 0, result: null, error: "" };
    setLayout(layoutOf(this.app));
    this.workspaceService = new WorkspaceService(this);
    this.commentsService = null;
    this.extension = new IdentityExtension(this);
    this.extension.registerEditor();
    this.teamState = { settings: { ...TEAM_DEFAULTS }, stat: null, problem: "" };
    this.devices = new Map();
    this.journal = new Journal({
      adapter: this.app.vault.adapter,
      configDir: this.app.vault.configDir,
      logger: this.logger,
      team: () => this.team(),
      fileStat: path => this.app.vault.getAbstractFileByPath(path)?.stat,
      externalTask: id => this.workspaceService.get(id),
      externalDocument: (values, id) => { const service = liveComments(this); return (typeof service?.journalSource === "function" ? service.journalSource(values, id) : service?.sourceFor(values, id)) || null; },
      actor: () => this.getActor(),
      isAdmin: login => this.isAdmin(login),
      onChange: detail => this.journalChanged(detail),
      storeEvents: true,
    });
    enhanceJournal(this.journal);
    this.reminderService = new ReminderService(this);
    this.remindersReady = null;
    this.resolveRemindersReady = null;
    if (typeof this.app?.workspace?.layoutReady === "boolean") {
      this.remindersReady = new Promise(resolve => { this.resolveRemindersReady = resolve; });
    }
    this.access = new AccessHost(this);
    this.guide = new GuideService(this);
    this.reviewService = new ReviewService(this);
    this.moves = new PathMoves({ app: this.app, actor: () => this.getActor(), onChange: () => { if (!this.disposed) this.app.workspace.trigger("orbit-moves:changed"); } });
    this.lifecycle = new DocumentLifecycle({
      app: this.app, moves: this.moves,
      tracked: path => this.trackedPath(path),
      documents: () => this.workspaceService?.documents,
      canWrite: () => { try { if (this.disposed || this.storeMoving || !this.layoutStarted) return false; this.workspaceService.assertWrite(); return true; } catch { return false; } },
      ensureFolder: path => this.workspaceService.ensureFolder(path),
      onChange: () => { if (!this.disposed) this.app.workspace.trigger("orbit-identity:lifecycle"); },
      onNotice: problems => this.setIssue("lifecycle", problems.length ? new Error(t("{count} document lifecycle record(s) could not be read and are ignored: {files}", {
        count: problems.length, files: problems.slice(0, 3).map(item => item.path).join(", ") })) : null),
    });
    const api = {
      version: 1,
      getActor: () => this.getActor(),
      refresh: options => this.refresh(options),
      currentRefresh: () => this.currentRefresh(),
      problems: () => this.disposed ? [] : this.problems(),
      list: (kind) => { this.assertActive(); return kind === "task" ? [...this.workspaceService.list(), ...this.journal.list(kind).filter(r => !this.workspaceService.has(r.id))] : this.journal.list(kind); },
      get: (kind, id) => { this.assertActive(); return (kind === "task" && this.workspaceService.get(id)) || this.journal.get(kind, id); },
      journalRevision: () => { this.assertActive(); return `${this.journal.revision()}:${this.admins().join(",")}`; },
      getMembers: () => this.getMembers(),
      membersReady: () => !this.disposed && (this.membersSettled === true || this.startup.reached("idle")),
      membersRevision: () => this.disposed ? 0 : this.membersRevision(),
      renderPerson: (parent, login, options) => { const members = this.memberList(); return renderPerson(parent, login, { label: this.memberLabel(login), members, ...options }); },
      personColor: login => personColor(login, this.memberList()),
      openMember: login => this.extension?.openMember(login),
      pickMember: (choose, allowEmpty = false) => pickMember(this.app, choose, allowEmpty),
      pickMembers: (initial, choose) => pickMembers(this.app, initial, choose),
      workspace: this.workspaceService,
      registerCommentsProvider: factory => this.registerCommentsProvider(factory),
      request: request => this.request(request),
      mutate: (kind, id, patch, options = { resolve: false }) => this.mutate(kind, id, patch, options),
      purge: (kind, id, options) => this.purge(kind, id, options),
      hidden: (kind, id) => { this.assertActive(); return this.journal.hidden(kind, id); },
      receipts: () => { this.assertActive(); return this.journal.receiptList(); },
      restore: receiptId => this.restore(receiptId),
      archive: (kind, id, options) => this.flagRecord("archive", kind, id, options),
      unarchive: (kind, id) => this.flagRecord("unarchive", kind, id),
      errors: () => { this.assertActive(); return this.journal.errors(); },
      held: (kind, id) => { this.assertActive(); return kind === undefined ? this.journal.held() : this.journal.heldRecord(kind, id); },
      heldFiles: () => { this.assertActive(); return this.heldWithAuthors(); },
      isCold: (kind, id) => { this.assertActive(); return this.journal.isCold(kind, id); },
      coldTopics: spec => { this.assertActive(); return this.journal.coldTopics(spec); },
      thaw: spec => this.thaw(spec),
      warming: keys => { this.assertActive(); return this.journal.warming(keys); },
      capacity: () => { this.assertActive(); return this.journal.capacity(); },
      packedEvent: (id, key, batch) => { this.assertActive(); return this.journal.packedEvent(id, key, batch); },
      team: () => this.team(),
      setTeam: patch => this.setTeam(patch),
      readiness: () => { this.assertActive(); return this.readiness(); },
      admins: () => this.admins(),
      isAdmin: login => this.isAdmin(login === undefined ? this.getActor() : login),
      adminReadiness: () => this.adminReadiness(),
      deviceId: () => this.disposed ? null : this.deviceId(),
      build: this.suiteBuild(),
      preferences: () => this.preferences(),
      tiebreak: (id, choice) => this.tiebreak(id, choice),
      moves: Object.freeze({ version: 1, resolve: (path, options) => this.moves.resolve(path, options), history: path => this.moves.history(path), list: () => this.moves.list() }),
      documentLifecycle: Object.freeze({ version: 1, status: path => this.lifecycleCall(() => this.lifecycle.status(path), { state: "unknown", path, from: path, at: null, by: null, commit: null }),
        history: path => this.lifecycleCall(() => this.lifecycle.history(path), []), deletedPaths: () => this.lifecycleCall(() => this.lifecycle.deletedPaths(), []) }),
      properties: Object.freeze({ ...properties, version: 1, order: properties.ORDER,
        plan: (text, options = {}) => this.extension.planText(typeof text === "string" ? text : "", options?.path) }),
      references: Object.freeze({ version: 1,
        linkState: (target, source) => this.referencesService()?.linkState(target, source) || "live",
        recordState: (kind, id) => this.referencesService()?.recordState(kind, id) || null,
        impact: input => this.referencesService().impact(input || {}),
        scan: () => this.referencesService().scan(),
        collect: input => this.referencesService().collect(input || {}),
        settle: input => this.referencesService().settle(input || {}),
        archive: input => this.referencesService().apply({ ...(input || {}), action: "archive" }),
        delete: input => this.referencesService().apply({ ...(input || {}), action: "delete" }),
        restore: input => this.referencesService().restore(input || {}),
        operations: () => this.referencesService()?.operations() || [],
        register: provider => this.referencesService().registry.register(provider),
        declarations: () => this.referencesService()?.registry.declarations() || [] }),
    };
    Object.defineProperty(api, "comments", { enumerable: true, get: () => this.disposed ? null : liveComments(this) });
    const reviews = Object.freeze({ version: 1, list: () => this.reviewService.list(), get: path => this.reviewService.get(path),
      transition: (path, to, options) => this.reviewService.transition(path, to, options), timeline: path => this.reviewService.timeline(path),
      ensureDecision: path => this.reviewService.ensureDecision(path), request: path => this.reviewService.request(path) });
    Object.defineProperty(api, "reviews", { enumerable: true, get: () => this.disposed ? null : reviews });
    const accessApi = Object.freeze({ version: 1,
      can: (action, path, options = {}) => this.access.can(action, path, { actor: options?.actor, to: options?.to }),
      editRefusal: (path, options = {}) => this.access.editRefusal(path, { actor: options?.actor }),
      effective: path => this.access.effective(path), rules: () => this.access.rules(), enforce: () => this.access.enforce(),
      set: (path, rule) => this.access.set(path, rule), remove: path => this.access.remove(path), setEnforce: value => this.access.setEnforce(value),
      openDialog: path => this.access.openDialog(path), history: (path, options) => this.access.history(path, options) });
    Object.defineProperty(api, "access", { enumerable: true, get: () => this.disposed ? null : accessApi });
    this.api = Object.freeze(api);
    this.unregisterCapabilities = registerCapabilities(this.app, {
      mode: "collab",
      providerId: this.manifest?.id || "orbit-identity",
      capabilities: {
        identity: this.api,
        access: this.api.access,
        reviews: this.api.reviews,
        properties: this.api.properties,
        documentLifecycle: this.api.documentLifecycle,
        moves: this.api.moves,
        references: this.api.references,
        changes: Object.freeze({ lanes: require("../../orbit-core/collab/changes-people").peopleLanes(this.app) }),
      },
    });

    this.statusEl = this.addStatusBarItem();
    this.statusEl.addClass("orbit-identity-status");
    this.statusEl.setAttribute("role", "button");
    this.statusEl.setAttribute("tabindex", "0");
    this.statusEl.setAttribute("data-tooltip-position", "top");
    this.statusDot = this.statusEl.createSpan({ cls: "orbit-identity-status-person", attr: { "aria-hidden": "true" } });
    this.statusText = this.statusEl.createSpan();
    this.registerDomEvent(this.statusEl, "click", () => this.openStatus());
    this.registerDomEvent(this.statusEl, "keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        this.openStatus();
      }
    });

    this.textWidth = new textWidth.TextWidth(this);
    this.textWidth.load();

    this.settingTab = new IdentitySettingsTab(this.app, this);
    this.addSettingTab(this.settingTab);

    this.registerEvent(this.app.workspace.on("file-menu", (menu, file) => {
      if (this.policyTarget(file)) {
        menu.addItem((item) => item.setTitle(t("Set priority and permission")).setIcon("flag").onClick(() => this.openDocumentPolicy(file)));
        return;
      }
      if (!this.settings.enableFolderAttribution || !(file instanceof TFolder)) return;
      try { this.validateNotePath(`${file.path ? `${file.path}/` : ""}Untitled.md`); } catch { return; }
      menu.addItem((item) => item.setTitle(t("New attributed Markdown note"))
        .setIcon("file-plus-2").onClick(() => this.openNewNote(file.path)));
    }));
    this.registerDomEvent(window, "focus", () => { void this.checkIdentity(); });
    if (window.document) this.registerDomEvent(window.document, "visibilitychange", () => { if (!windowHidden() && this.layoutStarted) this.storeUnnamed(); });
    void this.access.load();
    this.changed(true);
    this.startup.schedule(() => this.startAfterLayout(), { priority: "user", label: "identity:layout", signal: this.lifetime.signal });
    this.app.workspace.trigger("orbit-identity:loaded");
    loadSpan.end();
    this.startup.mark("identity:onload-end");
  }

  startAfterLayout() {
    if (this.disposed || this.layoutStarted) return;
    this.layoutStarted = true;
    if (!this.remindersReady && !this.reminderService?.started) {
      this.remindersReady = new Promise(resolve => { this.resolveRemindersReady = resolve; });
    }
    this.watchVault();
    this.registerEvent(this.app.workspace.on("orbit-sync:team-settings", () => { this.settingTab?.settingsChanged?.(); void this.refreshAdmins(); }));
    void this.refreshAdmins();
    this.registerEvent(this.app.workspace.on("orbit-workspace:changed", () => this.workspacePublished()));
    this.registerEvent(this.app.workspace.on("orbit-sync:pulled", detail => this.pulled(detail)));
    this.register(this.bus.subscribe(["git.head"], detail => this.headMoved(detail)));
    void Promise.resolve(this.workspaceService.whenPublished()).then(() => this.signalMilestone("identity:workspace"));
    this.startDocumentUi();
    this.startReferences();
    this.textWidth?.start();
    const layoutChecked = watchLayout(this, layout => this.layoutSwitched(layout))();
    this.startJournalPoll();
    const signal = this.lifetime.signal;
    void this.startup.schedule(() => this.resolveActor(), { priority: "user", label: "identity:actor", signal }).catch(() => {});
    void layoutChecked.then(() => {
      if (this.disposed) return;
      this.layoutConfirmed = true;
      void this.startup.schedule(() => this.announceDevice(), { priority: "background", label: "identity:device", signal }).catch(() => {});
      void this.startup.schedule(() => this.withGitSlot(() => this.moves.start()), { priority: "background", label: "identity:moves", signal }).catch(() => {});
      void this.startup.schedule(() => this.withGitSlot(() => this.lifecycle?.start()), { priority: "background", label: "identity:lifecycle", signal }).catch(() => {});
      try { this.access.start(); } catch (error) { this.logger?.warn("access.start-failed", { error: messageOf(error) }); }
      void this.startup.schedule(() => this.startCollaboration(), { priority: "user", after: ["identity:actor"], label: "identity:collaboration", signal }).catch(() => {});
      void this.startup.schedule(() => this.bootstrapSync(), { priority: "idle", label: "identity:sync-bootstrap", signal }).catch(() => {});
      if (currentLayout() === 2) void this.startup.schedule(() => this.tidyStore(), { priority: "idle", label: "identity:legacy-tidy", signal }).catch(() => {});
    });
    this.app.workspace.trigger("orbit-identity:loaded");
  }

  async withGitSlot(work) {
    const release = await this.startup.gitSlot({ signal: this.lifetime.signal });
    try { return await work(); } finally { release(); }
  }

  referencesService() {
    if (this.disposed) return null;
    if (!this.references) {
      const { LifecycleService } = require("../../orbit-collab-core/lifecycle-service");
      this.references = new LifecycleService(this);
    }
    return this.references;
  }

  startReferences() {
    if (this.referencesStarted || this.disposed) return;
    this.referencesStarted = true;
    const stateOf = (target, source) => this.referencesService()?.linkState(target, source) || "live";
    this.registerMarkdownPostProcessor((element, context) => {
      if (this.disposed || !element?.querySelector?.("a.internal-link, .internal-embed")) return;
      require("../../orbit-collab-core/link-status").decorateRendered(element, context?.sourcePath || "", stateOf);
    });
    this.linkExtensions = [];
    if (typeof this.registerEditorExtension === "function") this.registerEditorExtension(this.linkExtensions);
    this.registerEvent(this.app.workspace.on("orbit-references:changed", () => {
      if (this.disposed) return;
      require("../../orbit-collab-core/link-status").refreshRendered(this.app, stateOf);
      this.liveLinks?.refresh();
    }));
    this.registerEvent(this.app.workspace.on("file-menu", (menu, file) => this.lifecycleMenu(menu, [file])));
    this.registerEvent(this.app.workspace.on("files-menu", (menu, files) => this.lifecycleMenu(menu, files)));
    const signal = this.lifetime.signal;
    void this.startup.schedule(() => {
      if (this.disposed || this.lifecycleIntercept) return;
      this.lifecycleIntercept = require("../../orbit-collab-core/lifecycle-intercept").installIntercept(this.app, {
        intercept: (action, files, options) => this.referencesService()?.intercept(action, files, options) ?? Promise.resolve("native"),
        disposed: () => this.disposed,
      });
    }, { priority: "user", after: ["identity:actor"], label: "identity:lifecycle-intercept", signal }).catch(() => {});
    void this.startup.schedule(async () => {
      const service = this.referencesService();
      if (!service) return;
      await service.start();
      const live = require("../../orbit-collab-core/link-status").liveLinkExtension({ stateOf });
      if (live && !this.disposed) { this.liveLinks = live; this.linkExtensions.push(live.extension); this.app.workspace.updateOptions?.(); }
      this.app.workspace.trigger("orbit-references:changed", {});
      if (!this.disposed) void service.backgroundScan().catch(error => this.logger?.warn?.("lifecycle.background-scan-failed", { error: error?.name || "Error" }));
    }, { priority: "idle", after: ["identity:journal", "identity:workspace"], label: "identity:lifecycle-operations", signal }).catch(error => this.logger?.warn?.("lifecycle.start-failed", { error: error?.name || "Error" }));
  }

  lifecycleMenu(menu, files) {
    const { archivedPath, hiddenPath } = require("../../orbit-collab-core/markdown");
    const single = Array.isArray(files) && files.length === 1 ? files[0] : null;
    if (single && typeof single.path === "string" && archivedPath(single.path, this.app) && !this.disposed && this.getActor()) {
      let restorable = false;
      try { restorable = this.referencesService()?.restorable?.(single.path) === true; } catch { restorable = false; }
      if (restorable) menu.addItem(item => { item.setTitle(t("Restore with what went with it…")).setIcon("archive-restore").onClick(() => { void this.restoreFromMenu(single); }); item.setSection?.("action"); });
      return;
    }
    const list = (Array.isArray(files) ? files : []).filter(file => typeof file?.path === "string" && file.path && !archivedPath(file.path, this.app) && !hiddenPath(file.path) && !inStore(file.path));
    if (!list.length || list.length !== (Array.isArray(files) ? files.length : 0) || this.disposed || !this.getActor()) return;
    menu.addItem(item => {
      item.setTitle(list.length === 1 ? t("Archive with what belongs to it…") : t("Archive {count} items with what belongs to them…", { count: list.length }))
        .setIcon("archive").onClick(() => { void this.archiveFromMenu(list); });
      item.setSection?.("action");
    });
  }

  async restoreFromMenu(file) {
    const { Notice } = require("obsidian");
    const service = this.referencesService();
    let plan = null;
    try { plan = await service.restore({ path: file.path, dryRun: true }); } catch (error) { new Notice(String(error?.message || error)); return; }
    const { openRestoreDialog } = require("../../orbit-collab-core/lifecycle-dialog");
    if (!await openRestoreDialog(service, { path: file.path, plan })) return;
    try {
      await service.restore({ path: file.path, dryRun: false });
      new Notice(t("Restored {name} with what went with it.", { name: file.name || file.path }));
    } catch (error) { new Notice(String(error?.message || error)); }
  }
  async archiveFromMenu(files) {
    const service = this.referencesService();
    if (!service) return;
    try {
      const outcome = await service.intercept("archive", files);
      if (outcome === "native") await service.apply({ action: "archive", paths: files.map(file => file.path) });
    } catch (error) { new Notice(messageOf(error)); }
  }

  signalMilestone(name) {
    if (!this.disposed) this.startup.signal(name);
  }

  async resolveActor() {
    try {
      const root = this.app.vault.adapter?.getBasePath?.();
      const stamp = typeof root === "string" && root ? await identityStamp(root) : "";
      if (this.disposed) return;
      const verified = this.verifiedIdentity, painted = this.paintedStatus;
      if (stamp && verified?.stamp === stamp && verified.root === root) return;
      if (!this.identityAttempted && stamp && painted?.stamp === stamp && painted.root === root) {
        this.actor = painted.login;
        this.identityError = "";
        this.identityAttempted = true;
        this.verifiedIdentity = { login: painted.login, stamp, root };
        this.changed();
        void this.startup.schedule(() => this.withGitSlot(() => this.refresh({ identity: true, journal: false })), { priority: "idle", label: "identity:verify", signal: this.lifetime.signal }).catch(() => {});
        return;
      }
      await this.withGitSlot(() => this.refresh({ identity: true, journal: false })).catch(() => {});
    } finally {
      this.signalMilestone("identity:actor");
    }
  }

  checkIdentity() {
    if (this.disposed || !this.layoutStarted) return Promise.resolve();
    if (this.identityCheck) return this.identityCheck;
    this.identityCheck = (async () => {
      const root = this.app.vault.adapter?.getBasePath?.();
      const stamp = typeof root === "string" && root ? await identityStamp(root) : "";
      if (this.disposed) return;
      const verified = this.verifiedIdentity;
      if (stamp && verified?.stamp === stamp && verified.root === root) return;
      await this.backgroundRefresh(true, { journal: false });
    })().finally(() => { this.identityCheck = null; });
    return this.identityCheck;
  }

  async startCollaboration() {
    let failure = null;
    try { await this.extension.start(); }
    catch (error) { failure = error; }
    if (this.disposed) return;
    this.membersSettled = true;
    this.setIssue("startup", failure);
    this.signalMilestone("identity:workspace");
    this.lifecycle?.retry();
    try {
      await this.reminderService.start();
      if (this.disposed) { this.reminderService.dispose(); return; }
    } catch (error) {
      this.setIssue("reminders", error);
    } finally {
      this.resolveRemindersReady?.();
      this.resolveRemindersReady = null;
      this.signalMilestone("identity:reminders");
    }
    const after = this.app.plugins?.enabledPlugins?.has?.("orbit-sync") ? ["identity:reminders", "sync:first-cycle"] : ["identity:reminders"];
    void this.startup.schedule(() => { if (!this.disposed) this.guide.start(); }, { priority: "idle", after, label: "identity:guide", signal: this.lifetime.signal }).catch(() => {});
  }

  startJournalPoll() {
    const { pollWhileVisible } = require("../../orbit-core/runtime/visibility");
    this.register(pollWhileVisible(() => this.backgroundRefresh(false), { intervalMs: POLL_MS, win: this.app }));
  }

  suiteBuild() { return `${this.manifest?.version || "0.0.0"}+${BUILD}`; }

  watchVault() {
    for (const name of ["create", "modify", "delete", "rename"]) this.registerEvent(this.app.vault.on(name, (file, oldPath) => this.vaultChanged(name, file?.path, oldPath)));
    const root = this.app.vault.adapter?.getBasePath?.();
    if (typeof root === "string" && root) {
      try { this.stopHead = watchHead({ root, app: this.app, onChange: () => {} }); } catch { this.stopHead = null; }
    }
  }

  vaultChanged(kind, path, oldPath) {
    if (this.disposed) return;
    const paths = [path, oldPath].filter(item => typeof item === "string" && item);
    if (kind !== "modify") {
      if (paths.length) for (const item of paths) forgetPhysicalPaths(item);
      else forgetPhysicalPaths();
    }
    for (const item of paths) this.routeStorePath(kind, item);
  }

  routeStorePath(kind, path) {
    if (isSyncFile(path)) {
      this.syncFileAdmins = null;
      window.clearTimeout(this.adminTimer);
      this.adminTimer = window.setTimeout(() => { void this.refreshAdmins(); }, ADMIN_REFRESH_DELAY_MS);
      return;
    }
    const entry = inStore(path) ? placeOf(path) : null;
    if (!entry) return;
    if (entry.layout === 1 && currentLayout() === 2) {
      if (kind !== "delete") this.scheduleTidy(LEGACY_TIDY_DELAY_MS);
      return;
    }
    if (entry.layout !== currentLayout()) return;
    if (entry.key === "team") this.scheduleTeamRefresh();
    else if (entry.key === "devices") this.scheduleDevicesRead();
    else if (JOURNAL_PLACES.includes(entry.key) && this.journal.storeChanged([path])) this.scheduleStoreRefresh([path]);
  }

  storePaths(paths) {
    return paths.filter(path => {
      const entry = typeof path === "string" && inStore(path) ? placeOf(path) : null;
      return Boolean(entry) && entry.layout === currentLayout() && JOURNAL_PLACES.includes(entry.key);
    });
  }

  pulled(detail) {
    if (this.disposed) return;
    const lists = ["added", "modified", "deleted"].map(field => detail?.[field]);
    let paths = [];
    if (lists.every(Array.isArray)) paths = lists.flat();
    else if (Array.isArray(detail?.changed)) paths = detail.changed;
    for (const path of paths) {
      if (typeof path !== "string") continue;
      const entry = inStore(path) ? placeOf(path) : null;
      if (entry?.layout === currentLayout() && entry.key === "team") this.scheduleTeamRefresh();
      else if (entry?.layout === currentLayout() && entry.key === "devices") this.scheduleDevicesRead();
    }
    const store = this.storePaths(paths);
    if (!store.length) return;
    this.journal.storeChanged(store);
    this.refreshStoreNow(store);
  }

  headMoved(detail) {
    if (this.disposed || ["added", "modified", "deleted"].every(field => Array.isArray(detail?.[field]))) return;
    this.storeUnnamed();
  }

  storeUnnamed() {
    if (this.disposed) return;
    this.journal.storeChanged();
    this.scheduleStoreRefresh(null);
  }

  queueStorePaths(paths) {
    if (paths === null) this.pendingStorePaths = "all";
    else if (this.pendingStorePaths !== "all") this.pendingStorePaths = new Set([...(this.pendingStorePaths || []), ...paths]);
  }

  takeStorePaths() {
    const pending = this.pendingStorePaths;
    this.pendingStorePaths = null;
    return pending === "all" || !pending ? null : [...pending];
  }

  scheduleStoreRefresh(paths = null) {
    if (this.disposed) return;
    this.queueStorePaths(paths);
    if (this.storeTimer) return;
    this.storeTimer = window.setTimeout(async () => {
      this.storeTimer = null;
      if (this.refreshPromise) await this.refreshPromise.catch(() => {});
      if (!this.disposed) void this.backgroundRefresh(false, { paths: this.takeStorePaths() });
    }, STORE_EVENT_DELAY_MS);
  }

  refreshStoreNow(paths) {
    if (this.disposed) return;
    this.queueStorePaths(paths);
    if (this.storeTimer || this.storeNow) return;
    this.storeNow = (async () => {
      while (this.pendingStorePaths && !this.storeTimer && !this.disposed) {
        if (this.refreshPromise) await this.refreshPromise.catch(() => {});
        if (!this.disposed && !this.storeTimer) await this.backgroundRefresh(false, { paths: this.takeStorePaths() });
      }
    })().finally(() => { this.storeNow = null; });
  }

  scheduleTeamRefresh() {
    if (this.disposed) return;
    window.clearTimeout(this.teamTimer);
    this.teamTimer = window.setTimeout(() => { if (!this.disposed) void this.backgroundRefresh(false); }, TEAM_REFRESH_DELAY_MS);
  }

  scheduleDevicesRead() {
    if (this.disposed) return;
    window.clearTimeout(this.devicesTimer);
    this.devicesTimer = window.setTimeout(() => {
      if (this.disposed) return;
      void this.readDevices().then(() => { if (!this.disposed) this.changed(); }).catch(() => {});
    }, TEAM_REFRESH_DELAY_MS);
  }

  registerIdentityCommands() {
    this.addCommand({ id: "open-identity", name: t("Open identity and collaboration status"), callback: () => { if (this.journal) this.openOverview(); } });
    this.addCommand({ id: "refresh-identity", name: t("Refresh Git identity and collaboration records"), callback: () => { if (this.journal) void this.refreshFromCommand(); } });
    this.addCommand({ id: "publish-member-card", name: t("Edit my alias"), callback: () => { if (this.journal) this.openMemberCard(); } });
    this.addCommand({ id: "create-attributed-note", name: t("Create attributed Markdown note"), callback: () => { if (this.journal) this.openNewNote(); } });
    this.addCommand({ id: "show-my-reminders", name: t("Show my reminders"), callback: () => { if (this.reminderService) void this.showMyReminders(); } });
    this.addCommand({ id: "set-document-policy", name: t("Set document priority and permission"), checkCallback: (checking) => {
      if (!this.journal) return false;
      const file = this.activeMarkdownFile();
      if (!this.policyTarget(file)) return false;
      if (!checking) this.openDocumentPolicy(file);
      return true;
    } });
    this.addCommand({ id: "open-guide", name: t("Open the getting started guide"), callback: () => this.guide?.open() });
    this.addCommand({ id: "start-tour", name: t("Show me around: a tour of the interface"), callback: () => this.guide?.startTour({ resume: true }) });
    this.addCommand({ id: "open-access", name: t("Owners and permissions of this note"), checkCallback: checking => {
      const file = this.activeMarkdownFile();
      if (!file || this.disposed || !this.access) return false;
      if (!checking) this.access.openDialog(file.path);
      return true;
    } });
    this.addCommand({ id: "normalize-all-document-properties", name: t("Normalize all document properties"), callback: () => { if (!this.disposed && this.extension) new (require("./maintenance").NormalizeReportModal)(this).open(); } });
    this.addCommand({ id: "rebuild-caches", name: t("Rebuild caches and clean up"), callback: () => { if (!this.disposed && this.journal) new (require("./maintenance").MaintenanceModal)(this).open(); } });
    this.addCommand({ id: "archive-document", name: t("Archive this document with what belongs to it"), checkCallback: checking => {
      const file = this.activeMarkdownFile();
      if (!file || this.disposed || !this.journal || require("../../orbit-collab-core/markdown").archivedPath(file.path, this.app)) return false;
      if (!checking) void this.archiveFromMenu([file]);
      return true;
    } });
    this.addCommand({ id: "restore-document", name: t("Restore this archived document with what went with it"), checkCallback: checking => {
      const file = this.activeMarkdownFile();
      let restorable = false;
      try { restorable = Boolean(file) && !this.disposed && Boolean(this.journal) && this.referencesService()?.restorable?.(file.path) === true; } catch { restorable = false; }
      if (!restorable) return false;
      if (!checking) void this.restoreFromMenu(file);
      return true;
    } });
    this.addCommand({ id: "normalize-document-properties", name: t("Normalize document properties"), checkCallback: (checking) => {
      const file = this.activeMarkdownFile();
      if (!this.policyTarget(file) || !this.extension) return false;
      if (!checking) void this.normalizeFromCommand(file);
      return true;
    } });
    this.addCommand({ id: "text-width-wider", name: t("Make text wider"), callback: () => this.textWidth?.step(textWidth.STEP) });
    this.addCommand({ id: "text-width-narrower", name: t("Make text narrower"), callback: () => this.textWidth?.step(-textWidth.STEP) });
    this.addCommand({ id: "text-width-reset", name: t("Reset text width"), callback: () => this.textWidth?.reset() });
    this.commandsRegistered = true;
  }

  startDocumentUi() {
    this.registerEvent(this.app.workspace.on("editor-menu", (menu, _editor, info) => {
      const file = info?.file;
      if (this.policyTarget(file)) menu.addItem((item) => item.setTitle(t("Set priority and permission")).setIcon("flag").onClick(() => this.openDocumentPolicy(file)));
    }));
    this.badgeEl = this.addStatusBarItem();
    this.badgeEl.addClass("orbit-document-priority");
    this.badgeEl.setAttribute("role", "button");
    this.badgeEl.setAttribute("tabindex", "0");
    this.badgeEl.hidden = true;
    const open = () => { const file = this.activeMarkdownFile(); if (this.policyTarget(file)) this.openDocumentPolicy(file); };
    this.registerDomEvent(this.badgeEl, "click", open);
    this.registerDomEvent(this.badgeEl, "keydown", (event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); open(); } });
    const update = () => this.renderDocumentBadge();
    for (const name of ["active-leaf-change", "file-open", "orbit-language:changed"]) this.registerEvent(this.app.workspace.on(name, update));
    if (typeof this.app.metadataCache?.on === "function") this.registerEvent(this.app.metadataCache.on("changed", (file) => { if (file === this.activeMarkdownFile()) update(); }));
    update();
  }

  activeMarkdownFile() {
    const file = this.app.workspace.getActiveFile?.();
    return file?.extension === "md" ? file : null;
  }

  policyTarget(file) {
    if (this.disposed || file?.extension !== "md" || Array.isArray(file.children)) return false;
    try { this.validateNotePath(file.path); return true; } catch { return false; }
  }

  renderDocumentBadge() {
    const el = this.badgeEl;
    if (!el || this.disposed) return;
    const file = this.activeMarkdownFile(), allowed = this.policyTarget(file);
    const policy = documentPolicy(allowed ? this.app.metadataCache.getFileCache(file)?.frontmatter : null);
    const { priority, permission } = policy.values, restricted = PERMISSIONS.includes(permission) && permission !== "team";
    const revision = JSON.stringify([allowed && file.path, priority, permission, this.settings.language]);
    if (el.dataset.revision === revision) return;
    el.dataset.revision = revision;
    el.empty();
    el.hidden = !allowed || (priority === "none" && !restricted);
    if (el.hidden) return;
    el.dataset.priority = priority;
    if (priority !== "none") {
      el.createSpan({ cls: "orbit-document-priority-dot", attr: { "aria-hidden": "true" } });
      el.createSpan({ text: t(PRIORITY_LABELS[priority]) });
    }
    if (restricted) setIcon(el.createSpan({ cls: "orbit-document-priority-lock", attr: { "aria-hidden": "true" } }), "lock");
    el.setAttribute("aria-label", t("Priority: {priority} · Permissions: {permission}", { priority: t(PRIORITY_LABELS[priority]), permission: t(PERMISSION_LABELS[permission] || PERMISSION_LABELS.team) }));
  }

  assertActive() {
    if (this.disposed || !this.journal) throw requestErrors().requestRefusal(t("Orbit Identity is unavailable. Enable the plugin and try again."), "NOT_READY");
  }

  getActor() {
    return this.disposed ? null : this.actor;
  }

  registerCommentsProvider(factory) {
    this.assertActive();
    const service = typeof factory === "function" ? factory(this) : null;
    if (service?.version !== 1 || PROVIDER_METHODS.some(name => typeof service[name] !== "function")) throw new Error(t(PROVIDER_INVALID));
    this.assertActive();
    const previous = this.commentsService, registration = { service };
    if (previous && previous !== service) previous.dispose();
    this.commentsService = service; this.commentsRegistration = registration;
    service.start();
    this.commentsChanged();
    return () => {
      if (this.commentsRegistration !== registration) return;
      this.commentsRegistration = null; this.commentsService = null;
      service.dispose();
      this.commentsChanged();
    };
  }

  commentsChanged() {
    if (this.disposed) return;
    this.app.workspace.trigger("orbit-comments:changed");
    this.app.workspace.trigger("orbit-collab:changed");
  }

  withJournal(operation) {
    const pending = this.journalQueue.then(() => { this.assertActive(); return operation(); });
    this.journalQueue = pending.catch(() => {});
    return pending;
  }

  refresh({ identity = false, journal = true, paths = null } = {}) {
    try { this.assertActive(); } catch (error) { return Promise.reject(error); }
    if (identity) this.identityRequested = true;
    if (journal) this.requestJournal(paths);
    if (this.refreshPromise) return this.refreshPromise;
    this.refreshPromise = Promise.resolve().then(async () => {
      let identityFailure = null, journalFailure = null;
      do {
        const readGit = this.identityRequested, readJournal = this.journalRequested, journalPaths = this.journalPaths;
        this.identityRequested = false; this.journalRequested = false; this.journalPaths = null;
        this.passJournal = readJournal; this.passPaths = journalPaths;
        if (readGit) {
          this.identityAttempted = true;
          try {
            const adapter = this.app.vault.adapter;
            if (typeof adapter.getBasePath !== "function") throw new Error(t("A desktop filesystem vault is required to read Git identity."));
            const root = adapter.getBasePath();
            const stamp = await identityStamp(root);
            this.assertActive();
            const login = await readIdentity(root);
            this.assertActive();
            if (login !== null && (typeof login !== "string" || !validLogin(login) || login !== login.toLowerCase())) {
              throw new Error(t("Git identity did not return a valid lowercase GitHub login."));
            }
            this.actor = login;
            this.identityError = "";
            this.verifiedIdentity = { login, stamp, root };
            identityFailure = null;
          } catch (error) {
            if (this.disposed) throw error;
            this.actor = null;
            this.identityError = messageOf(error);
            this.verifiedIdentity = null;
            identityFailure = error;
          }
        }
        this.assertActive();
        if (readJournal) {
          await this.readTeam();
          await this.readDevices();
          this.assertActive();
          try {
            await this.withJournal(() => journalPaths ? this.journal.refresh({ paths: journalPaths }) : this.journal.refresh());
            this.assertActive();
            const errors = this.journal.errors();
            if (errors.length) throw new Error(t("The collaboration journal has {count} diagnostic(s). Fix the original records before writing.", { count: errors.length }));
            this.journalError = "";
            this.lastChecked = new Date();
            journalFailure = null;
            this.journalHealthy();
          } catch (error) {
            if (this.disposed) throw error;
            this.journalError = messageOf(error);
            journalFailure = error;
          }
          if (this.layoutStarted) this.signalMilestone("identity:journal");
        }
        this.changed();
        if (this.layoutStarted && this.actor) void this.announceDevice();
      } while ((this.identityRequested || this.journalRequested) && !this.disposed);
      const failure = identityFailure || journalFailure;
      if (failure) throw failure;
    }).finally(() => {
      this.refreshPromise = null; this.passJournal = false; this.passPaths = null;
      if (!this.disposed) this.changed();
    });
    this.changed();
    return this.refreshPromise;
  }

  requestJournal(paths) {
    const list = Array.isArray(paths) ? paths.filter(path => typeof path === "string" && path) : null;
    const inFlight = this.refreshPromise && this.passJournal;
    if (inFlight && (!this.passPaths || (list && list.every(path => this.passPaths.includes(path))))) return;
    if (!list) {
      this.journalRequested = true;
      this.journalPaths = null;
      return;
    }
    if (this.journalRequested && !this.journalPaths) return;
    this.journalRequested = true;
    this.journalPaths = [...new Set([...(this.journalPaths || []), ...list])];
  }

  async backgroundRefresh(identity, { journal = true, paths = null } = {}) {
    if (this.storeMoving) return;
    this.backgroundDepth = (this.backgroundDepth || 0) + 1;
    try {
      const before = this.actor;
      await this.refresh({ identity, journal, paths });
      this.lifecycle?.retry();
      if (this.extension?.ready && ((identity && this.actor !== before) || this.extension.foldersStale?.())) await this.extension.join();
      if (this.extension?.ready && this.getActor()) {
        const projection = `${this.journal.revision?.()}:${this.workspaceService.recordsRevision}:${this.getActor()}`;
        if (projection !== this.projectionKey) {
          await this.workspaceService.syncDiscussionProjections?.();
          this.projectionKey = projection;
        }
        if (this.issues?.projection) this.setIssue("projection", null);
      }
      if (journal && !this.journalError) void this.extension?.resume();
      this.backgroundError = "";
    } catch (error) {
      if (this.disposed) return;
      const message = messageOf(error);
      if (message !== this.backgroundError) this.logger?.warn("identity.refresh-failed", { error: message });
      this.backgroundError = message;
    } finally {
      this.backgroundDepth -= 1;
      if (!this.disposed) this.changed();
    }
  }

  currentRefresh() {
    if (this.refreshPromise) return this.refreshPromise;
    if (!this.journalError && this.lastChecked && Date.now() - this.lastChecked.getTime() < FRESH_MS) return Promise.resolve();
    return this.refresh();
  }

  journalWritable() {
    if (this.refreshPromise) return this.refreshPromise;
    return this.journalError || !this.lastChecked ? this.refresh() : Promise.resolve();
  }

  async refreshFromCommand() {
    this.setIssue("action", null);
    try {
      await this.refresh({ identity: true });
      if (this.extension?.ready) await this.extension.join();
    } catch (error) {
      if (!this.disposed && !this.problems().includes(messageOf(error))) this.setIssue("action", error);
    }
  }

  journalHealthy() {
    if (this.disposed) return;
    const workspace = this.workspaceService, skipped = workspace?.historyStore?.problems?.size || 0, packing = workspace?.packResult?.error;
    this.setIssue("history", skipped ? new Error(t("{count} task history file(s) could not be read and were skipped; they stay in the vault for review.", { count: skipped })) : null);
    this.setIssue("history-packs", packing ? new Error(t("Orbit could not pack older task history records: {error}", { error: messageOf(packing) })) : null);
    const notices = typeof this.journal.notices === "function" ? this.journal.notices() : [];
    this.setIssue("journal-notices", notices.length ? new Error([...new Set(notices.map(notice => t(notice.message)))].slice(0, 3).join(" ")) : null);
    if (typeof this.journal.capacity !== "function") return;
    const capacity = this.journal.capacity(), now = Date.now(), count = value => value.toLocaleString(this.settings.language);
    this.setIssue("capacity", capacity.warning ? new Error(t(CAPACITY_WARNINGS[capacity.warning], { active: count(capacity.active), limit: count(capacity.limit) })) : null);
    if (this.compactionDue(capacity, now) && !this.compacting) void this.compact().catch(() => {});
  }

  compactionDue(capacity, now) {
    if (this.compactAt === undefined) this.compactAt = now + COMPACT_DELAY_MS;
    if (this.lastCompaction === undefined) return now >= this.compactAt;
    const since = now - this.lastCompaction, pressed = this.compactionFailed || capacity.active >= capacity.limit * 0.8;
    return (pressed && since >= COMPACT_RETRY_MS) || since >= COMPACT_DAILY_MS;
  }

  async compact() {
    this.assertActive();
    this.compacting = true;
    try {
      const summary = await this.withJournal(() => this.journal.compact());
      this.compactionFailed = false;
      this.setIssue("compaction", null);
      return summary;
    } catch (error) {
      this.compactionFailed = true;
      this.setIssue("compaction", new Error(t("Orbit could not move settled history into packs: {error}", { error: messageOf(error) })));
      throw error;
    } finally {
      this.compacting = false;
      this.lastCompaction = Date.now();
    }
  }

  thaw(spec) { return this.withJournal(() => this.journal.thaw(spec)); }

  team() { return { ...TEAM_DEFAULTS, ...this.teamState.settings }; }

  teamChanged() {
    if (this.disposed) return;
    this.app.workspace.trigger("orbit-team:changed");
    this.app.workspace.trigger("orbit-collab:changed");
  }

  readTeam() { return readTeamState(this); }
  keptTieBreaker() { return keptTieBreaker(this); }
  readDevices() { return readDevicesState(this); }
  readiness() { return buildReadinessSummary(this); }
  setTeam(patch) { return saveTeamPatch(this, patch); }

  storeReadiness(now = Date.now()) { return this.buildReadiness(readsLayout2, now); }
  buildReadiness(reads, now = Date.now(), options = {}) { return buildReadiness(this, reads, now, options); }

  admins() { return this.disposed ? [] : [...(this.adminList || [])]; }
  isAdmin(login) { return !this.disposed && validLogin(login) && (this.adminList || []).includes(login); }
  adminReadiness() { return { ready: true, waiting: [], devices: [] }; }
  refreshAdmins() { return refreshAdminList(this); }
  readSyncFileAdmins() { return readSyncFileAdmins(this); }
  storeStatus() { return getStoreStatus(this); }

  storeChanged() {
    if (this.disposed) return;
    this.app.workspace.trigger("orbit-store:changed");
    this.changed();
  }

  migrateStore(args = {}) { return migrateStoreLayout(this, args); }
  layoutSwitched(layout) { return onLayoutSwitched(this, layout); }

  scheduleTidy(delay) {
    if (this.disposed) return;
    window.clearTimeout(this.tidyTimer);
    this.tidyTimer = window.setTimeout(() => { void this.tidyStore(); }, delay);
  }
  tidyStore() { return tidyLegacyStore(this); }

  async ensureFolders(folders) {
    const adapter = this.app.vault.adapter;
    for (const folder of folders) {
      if (await adapter.exists(folder)) continue;
      try { await adapter.mkdir(folder); } catch (error) { if (!await adapter.exists(folder)) throw error; }
    }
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
    this.device = id;
    return id;
  }

  async recordDevice() {
    const actor = this.getActor();
    if (this.disposed || !actor || !this.layoutStarted || !this.layoutConfirmed) return;
    const device = this.deviceId(), build = this.suiteBuild();
    if (!device) return;
    const file = `${actor}--${device}.json`, path = `${place("devices")}/${file}`, adapter = this.app.vault.adapter;
    const key = `${actor}:${device}:${build}:${path}`;
    if (this.deviceAnnounced === key || (this.deviceFailed?.key === key && Date.now() < this.deviceFailed.until)) return;
    this.deviceAnnounced = key;
    try {
      assertPhysicalPath(adapter.getBasePath?.(), path);
      if (await adapter.exists(path)) {
        let current = null;
        try { current = validateDevice(JSON.parse(await adapter.read(path)), file); } catch {}
        if (current?.build === build && current.decisionFormat === DECISION_FORMAT) { this.deviceFailed = null; this.setIssue("device", null); return; }
      }
      const record = validateDevice({ schema: 1, login: actor, device, build, decisionFormat: DECISION_FORMAT, at: new Date().toISOString() }, file);
      await this.ensureFolders([...parentFolders(place("devices")), place("devices")]);
      assertPhysicalPath(adapter.getBasePath?.(), path);
      if (this.disposed || this.getActor() !== actor) { this.deviceAnnounced = null; return; }
      await adapter.write(path, `${JSON.stringify(record, null, 2)}\n`);
      this.deviceFailed = null;
      this.setIssue("device", null);
    } catch (error) {
      this.deviceAnnounced = null;
      this.deviceFailed = { key, until: Date.now() + DEVICE_RETRY_MS };
      this.setIssue("device", new Error(t("Orbit could not record which build this device runs: {error}", { error: messageOf(error) })));
      this.logger?.error("device.record-failed", error, { path });
    }
  }
  announceDevice() {
    const run = this.recordDevice();
    void run.then(() => this.configureDiagnostics()).catch(() => {});
    return run;
  }

  configureDiagnostics() { return configureDiagnosticsSink(this); }
  writePropertyTypes() { return writeMissingPropertyTypes(this); }
  writeCatalog() { return writeStoreCatalog(this); }

  async tiebreak(id, choice) {
    this.assertActive();
    await this.journalWritable();
    this.assertActive();
    if (!this.getActor()) throw new Error(t("Configure a GitHub noreply Git email, then refresh Orbit Identity before writing."));
    try { return await this.withJournal(() => this.journal.tiebreak(id, choice)); }
    finally { if (!this.disposed) this.changed(); }
  }

  async bootstrapSync() {
    const plugins = this.app.plugins;
    if (this.syncBootstrapped || typeof plugins?.enablePluginAndSave !== "function") return;
    this.syncBootstrapped = true;
    try {
      const manifest = `${this.app.vault.configDir}/plugins/orbit-sync/manifest.json`, adapter = this.app.vault.adapter;
      if (plugins.enabledPlugins?.has?.("orbit-sync") && !plugins.plugins?.["orbit-sync"]) {
        await this.startup.when("sync:first-cycle", { waitMs: SYNC_LOAD_WAIT_MS, signal: this.lifetime.signal });
        if (!this.disposed && !plugins.plugins?.["orbit-sync"]) this.reportSyncNotLoaded();
        return;
      }
      if (plugins.enabledPlugins?.has?.("orbit-sync") || plugins.plugins?.["orbit-sync"] || !(await adapter.exists(manifest)) || !(await adapter.exists(syncFileOf(this.app)))) return;
      await plugins.loadManifests();
      if (this.disposed || !plugins.manifests?.["orbit-sync"]) return;
      if (!(await plugins.enablePluginAndSave("orbit-sync"))) throw new Error(t("Obsidian did not load it."));
      this.setIssue("sync-bootstrap", null);
    } catch (error) {
      this.setIssue("sync-bootstrap", new Error(t("Orbit could not turn on Orbit Sync: {error}", { error: messageOf(error) })));
    }
  }
  reportSyncNotLoaded() {
    const text = t("Orbit Sync is turned on but did not load, so this device does not sync. Let Obsidian Git sync it until Orbit Sync is fixed.");
    this.setIssue("sync-bootstrap", new Error(text));
    const fragment = document.createDocumentFragment();
    fragment.createSpan({ text });
    const action = button(fragment, t("Let Obsidian Git sync"), () => {
      const { runBusy } = require("../../orbit-core/ui/loading");
      void runBusy(action, () => this.letObsidianGitSync(notice));
    }, { primary: true, hook: "obsidian-git" });
    const notice = new Notice(fragment, 0);
    this.syncNotice = notice;
  }

  async letObsidianGitSync(notice) {
    try {
      const { restoreObsidianGit } = require("./sync-takeover");
      await restoreObsidianGit(this.app);
      this.setIssue("sync-bootstrap", new Error(t("Orbit Sync did not load; Obsidian Git syncs this device.")));
      notice?.hide();
      if (this.syncNotice === notice) this.syncNotice = null;
    } catch (error) {
      this.setIssue("sync-bootstrap", new Error(t("Orbit could not turn on Obsidian Git's sync: {error}", { error: messageOf(error) })));
    }
  }

  lifecycleCall(read, fallback) {
    try { return this.disposed || !this.lifecycle ? fallback : read(); } catch { return fallback; }
  }

  quarantineIssue() {
    const list = typeof this.workspaceService?.quarantined === "function" ? this.workspaceService.quarantined() : [];
    this.setIssue("quarantine", list.length ? new Error(t("{count} note(s) could not be read for tasks and are set aside, so their tasks may be out of date: {files}", {
      count: list.length, files: list.slice(0, 3).map(item => item.path).join(", ") })) : null);
  }

  workspacePublished() {
    if (this.disposed) return;
    this.quarantineIssue();
    const persistence = this.workspaceService.persistenceIssue;
    this.setIssue("history-persistence", persistence ? new Error(t("Orbit could not save the task history on this device and tries again: {error}", { error: persistence })) : null);
    if (this.serviceStateKey() !== this.serviceState) this.changed();
  }

  setIssue(key, error) {
    if (this.disposed) return;
    this.issues = this.issues || {};
    const message = error ? messageOf(error) : "";
    if ((this.issues[key] || "") === message) return;
    if (message) this.issues[key] = message; else delete this.issues[key];
    this.changed();
  }

  async mutate(kind, id, patch, options) {
    this.assertActive();
    if (kind === "comment" && (patch.documentId || this.journal.get(kind, id)?.values.documentId)) return commentsProvider(this).mutate(id, patch, options);
    if (kind === "reaction") {
      const commentId = this.journal.get(kind, id)?.values.commentId || patch.commentId;
      if (id !== `${commentId}--${this.getActor()}` || Object.keys(patch).some(key => !["commentId", "value"].includes(key)) || (patch.commentId && patch.commentId !== commentId)) throw new Error(t("You can write only your own comment reaction."));
      return commentsProvider(this).react(commentId, patch.value, options);
    }
    if (kind === "task" && this.workspaceService && (this.workspaceService.get(id) || !this.journal.get(kind, id))) {
      const existing = this.workspaceService.get(id);
      if (!existing && options?.expectedHeads?.length) throw new Error(t("The source task disappeared. A guarded update never creates a replacement."));
      if (this.access) {
        await this.access.ready?.();
        this.assertActive();
        const guardPath = (action, targetPath) => {
          if (typeof targetPath !== "string" || !targetPath) return;
          this.access.assert(action, targetPath);
        };
        if (existing) {
          guardPath("edit", existing.source?.path);
          guardPath("edit", patch?.note || (!existing.source?.path ? existing.values?.note : ""));
        } else {
          if (typeof patch?.path === "string" && patch.path) {
            const exists = Boolean(this.app.vault.getAbstractFileByPath(patch.path)) || Boolean(await this.app.vault.adapter?.exists?.(patch.path));
            guardPath(exists ? "edit" : "create", patch.path);
          } else if (patch?.parentId) {
            const parent = this.workspaceService.get(patch.parentId);
            guardPath("edit", parent?.source?.path);
          } else {
            const targetActor = (Array.isArray(patch?.assignees) && patch.assignees[0]) || patch?.assignee || this.getActor();
            const taskFile = this.memberTaskFile?.(targetActor);
            const targetPath = taskFile?.path || (targetActor ? this.extension?.memberFolders?.folderPaths?.(targetActor)?.tasksPath : "");
            if (targetPath) {
              const exists = Boolean(this.app.vault.getAbstractFileByPath(targetPath)) || Boolean(await this.app.vault.adapter?.exists?.(targetPath));
              guardPath(exists ? "edit" : "create", targetPath);
            }
          }
          guardPath("edit", patch?.note);
        }
      }
      if (existing) return this.workspaceService.updateTask(id, patch, options);
      return this.workspaceService.createTask(patch, id);
    }
    const previous = this.journal.get(kind, id);
    const taskId = patch.taskId || previous?.values.taskId;
    const decisionComment = kind === "comment" && (patch.decisionId || previous?.values.decisionId);
    if (["comment", "decision"].includes(kind) && !decisionComment && taskId && this.workspaceService?.get(taskId)) await this.workspaceService.pinTask(taskId);
    const guardedOptions = { ...options, expectedHeads: options?.expectedHeads ?? previous?.heads ?? [] };
    await this.journalWritable();
    this.assertActive();
    if (!this.getActor()) throw new Error(t("Configure a GitHub noreply Git email, then refresh Orbit Identity before writing."));
    try {
      if (kind === "member") {
        const actor = this.getActor();
        patch = this.memberPatch(id, patch);
        const beforeWrite = guardedOptions.beforeWrite;
        guardedOptions.beforeWrite = () => {
          if (this.getActor() !== actor) throw new Error(t("Your Git identity changed. Review it and try again."));
          this.memberPatch(id, patch); beforeWrite?.();
        };
        if (previous && previous.values.label !== patch.label && this.extension?.ready) await this.extension.memberFolders.preflightAlias(id, patch.label, { live: false });
      }
      const result = await this.withJournal(() => this.journal.mutate(kind, id, patch, guardedOptions));
      if (kind === "comment" && !decisionComment && taskId && this.workspaceService?.syncTaskComments) {
        try { await this.workspaceService.syncTaskComments(taskId); this.setIssue("projection", null); }
        catch (error) {
          this.workspaceService.discussionSignature = null; this.projectionKey = null;
          this.setIssue("projection", new Error(t("The comment was saved, but its Markdown projection could not be updated: {error}", { error: messageOf(error) })));
        }
      }
      if (kind === "member" && this.extension?.ready) {
        this.workspaceService.schedule?.();
        if (typeof this.extension.syncFolders === "function") await this.extension.syncFolders(id);
        else { try { await this.extension.ensureMemberFolders(id); this.folderError = ""; } catch (error) { this.folderError = messageOf(error); } }
      }
      return result;
    } finally {
      if (!this.disposed) this.changed();
    }
  }

  async purge(kind, id, options = {}) {
    this.assertActive();
    await this.journalWritable();
    this.assertActive();
    if (!this.getActor()) throw new Error(t("Configure a GitHub noreply Git email, then refresh Orbit Identity before writing."));
    const record = this.journal.get(kind, id);
    if (!Array.isArray(options.expectedHeads)) throw new Error(t("This item changed during your action. Review it before deleting."));
    const expectedHeads = options.expectedHeads;
    const taskId = kind === "comment" && !record?.values.decisionId && !record?.values.documentId ? record?.values.taskId : "";
    try {
      const keys = await this.withJournal(() => this.journal.purge(kind, id, { ...options, expectedHeads }));
      if (taskId && this.workspaceService?.syncTaskComments) {
        try { await this.workspaceService.syncTaskComments(taskId); this.setIssue("projection", null); }
        catch (error) {
          this.workspaceService.discussionSignature = null; this.projectionKey = null;
          this.setIssue("projection", new Error(t("The comment was deleted, but its Markdown projection could not be updated: {error}", { error: messageOf(error) })));
        }
      }
      return keys;
    } finally {
      if (!this.disposed) this.changed();
    }
  }

  async restore(receiptId) {
    this.assertActive();
    await this.journalWritable();
    this.assertActive();
    if (!this.getActor()) throw new Error(t("Configure a GitHub noreply Git email, then refresh Orbit Identity before writing."));
    try {
      const keys = await this.withJournal(() => this.journal.restore(receiptId));
      const records = keys.map(key => this.journal.get(key.slice(0, key.indexOf("/")), key.slice(key.indexOf("/") + 1))).filter(Boolean);
      for (const taskId of new Set(records.filter(record => record.kind === "comment" && record.values.taskId).map(record => record.values.taskId))) {
        try { await this.workspaceService.syncTaskComments?.(taskId); }
        catch (error) { this.setIssue("projection", new Error(t("The comment was restored, but its Markdown projection could not be updated: {error}", { error: messageOf(error) }))); }
      }
      for (const record of records.filter(record => record.kind === "decision")) {
        if (record.values?.documentId || isReviewDecision(record.values) || String(record.values?.rationale || "").startsWith("审阅 [[")) continue;
        const path = `${place("decisions")}/${record.id}.md`;
        if (this.app.vault.getAbstractFileByPath(path) || !await this.app.vault.adapter.exists(place("decisions"))) continue;
        if (await this.decisionEmbeddedInLiveNote(record.id, path)) continue;
        try { await this.workspaceService.createDocument(path, `---\nworkspace: agent\n---\n\n# Decision proposal\n\n\`\`\`orbit-decision\n${JSON.stringify({ id: record.id })}\n\`\`\`\n`); }
        catch (error) { new Notice(t("The decision was restored, but its note could not be recreated: {error}", { error: messageOf(error) })); }
      }
      return keys;
    } finally {
      if (!this.disposed) this.changed();
    }
  }

  async decisionEmbeddedInLiveNote(id, stubPath) {
    const files = this.app.vault.getMarkdownFiles?.() || [];
    const targetId = String(id || "").toLowerCase();
    const idRe = /"id"\s*:\s*"([^"]+)"/gi;
    const containsDecision = text => {
      const normalized = String(text ?? "").replace(
        /^((?:[ \t]{0,3}>[ \t]?)*[ \t]*)(?:[-*+]|\d+[.)])[ \t]+(?=(?:`{3,}|~{3,})[ \t]*orbit-decision(?:\s|$))/gim,
        (_, prefix) => `${prefix}  `,
      );
      for (const block of fencedBlocks(normalized)) {
        if (!/^orbit-decision(?:\s|$)/i.test(String(block.info || ""))) continue;
        try { if (String(JSON.parse(block.body)?.id || "").toLowerCase() === targetId) return true; }
        catch {
          for (const match of block.body.matchAll(idRe)) {
            if (match[1].toLowerCase() === targetId) return true;
          }
        }
      }
      return false;
    };
    for (const file of files) {
      if (!file || file.path === stubPath) continue;
      const cache = this.app.metadataCache?.getFileCache?.(file);
      if (Array.isArray(cache?.sections) && !cache.sections.some(section => ["code", "callout", "blockquote", "list"].includes(section.type))) continue;
      try {
        const text = typeof this.app.vault.cachedRead === "function" ? await this.app.vault.cachedRead(file) : await this.app.vault.read(file);
        if (typeof text === "string" && containsDecision(text)) return true;
      } catch {}
    }
    return false;
  }

  async flagRecord(action, kind, id, options = {}) {
    this.assertActive();
    await this.journalWritable();
    this.assertActive();
    if (!this.getActor()) throw new Error(t("Configure a GitHub noreply Git email, then refresh Orbit Identity before writing."));
    try { return await this.withJournal(() => action === "archive" ? this.journal.archive(kind, id, options) : this.journal.unarchive(kind, id, options)); }
    finally { if (!this.disposed) this.changed(); }
  }

  memberPatch(id, patch) {
    if (id !== this.getActor()) throw new Error(t("You can edit only your own member card."));
    const current = this.journal.get("member", id);
    const all = [...this.getMembers(), ...this.journal.list("member").map(record => ({
      id: record.id, label: record.values.label, aliases: [...(record.values.aliases || []),
        ...(record.conflicts?.label || []).map(entry => entry.value), ...(record.conflicts?.aliases || []).flatMap(entry => entry.value)],
    }))];
    const label = validateAlias(patch.label ?? current?.values.label, id, all);
    if (patch.aliases !== undefined && (!Array.isArray(patch.aliases) || patch.aliases.some(value => typeof value !== "string"))) throw new Error(t("Historical aliases must be a list of names."));
    const historical = [...(current?.values.aliases || []), ...(current?.conflicts?.aliases || []).flatMap(entry => entry.value),
      ...(current?.conflicts?.label || []).map(entry => entry.value), ...(current?.values.label ? [current.values.label] : [])];
    for (const alias of patch.aliases || []) if (!historical.includes(alias)) validateAlias(alias, id, all);
    const retained = [...new Set([...(current?.values.aliases || []), ...(patch.aliases || []),
      ...(current?.conflicts?.aliases || []).flatMap(entry => entry.value), ...(current?.conflicts?.label || []).map(entry => entry.value),
      ...(current?.values.label && current.values.label !== label ? [current.values.label] : [])])];
    return { ...patch, label, ...(retained.length || current?.values.aliases ? { aliases: retained } : {}) };
  }

  getMembers() {
    return this.memberList().map(member => ({ ...member, aliases: Array.isArray(member.aliases) ? [...member.aliases] : member.aliases }));
  }

  memberList() {
    const roster = this.workspaceService?.roster, journal = this.journal, revision = typeof journal?.revision === "function" ? journal.revision() : null;
    const memo = this.membersMemo;
    if (memo && revision !== null && memo.revision === revision && memo.roster === roster) return memo.list;
    const members = new Map((roster || []).map(member => [member.id, { ...member, joined: false }]));
    for (const record of (typeof journal?.list === "function" ? journal.list("member") : []).filter(record => !hasConflicts(record))) {
      members.set(record.id, { ...members.get(record.id), id: record.id, label: record.values.label, aliases: [...(record.values.aliases || [])], joined: true });
    }
    const list = Object.freeze([...members.values()].sort((a, b) => a.id.localeCompare(b.id)).map(member => Object.freeze(member)));
    const key = JSON.stringify(list);
    if (key !== this.membersKey) { this.membersKey = key; this.membersCount = (this.membersCount || 0) + 1; }
    this.membersMemo = revision === null ? null : { revision, roster, list, labels: new Map(list.map(member => [member.id, member.label])) };
    return list;
  }

  membersRevision() {
    this.memberList();
    return this.membersCount || 0;
  }

  memberLabel(login) {
    const list = this.memberList();
    const labels = this.membersMemo?.list === list ? this.membersMemo.labels : new Map(list.map(member => [member.id, member.label]));
    return labels.get(login);
  }

  async request(request) {
    try { return await dispatchRequest(this, request, { commentsProvider, liveComments, topicSpec }); }
    catch (error) { throw requestErrors().requestError(error); }
  }

  subscribe(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  changed(identity = false) {
    if (this.disposed) return;
    const serviceState = this.serviceStateKey();
    const previous = this.serviceState;
    this.serviceState = serviceState;
    if (identity || serviceState !== previous) this.app.workspace.trigger("orbit-identity:changed");
    if (previous !== undefined && serviceState !== previous) this.bus.publish("identity.actor", {});
    this.guarded("status", () => this.renderStatus());
    for (const listener of [...this.listeners]) this.guarded("listener", listener);
  }

  serviceStateKey() {
    return JSON.stringify([this.actor, ...this.problems(), this.journal.errors().length, this.adminList, this.membersRevision()]);
  }

  guarded(label, work) {
    try { work(); }
    catch (error) {
      const message = messageOf(error);
      const key = `${label}:${message}`;
      if (this.reportedFailure === key) return;
      this.reportedFailure = key;
      this.logger?.warn("identity.listener-failed", { label, error: message });
    }
  }

  journalChanged(detail) {
    if (this.disposed) return;
    this.noteHeld();
    const keys = Array.isArray(detail?.keys) ? Object.freeze([...detail.keys]) : null;
    const places = Array.isArray(detail?.places) ? Object.freeze([...detail.places]) : null;
    this.changed();
    this.app.workspace.trigger("orbit-collab:changed", { keys, places });
    this.bus.publish("store.records", { keys, places });
  }

  problems() {
    return [...new Set([this.identityError, this.journalError, this.settingsError, this.folderError, this.backgroundError, ...Object.values(this.issues || {})].filter(Boolean))];
  }

  async heldWithAuthors() {
    const held = this.journal.held();
    const by = await this.journal.addedBy?.([...held.files, ...held.ignored].map(entry => entry.path)) || {};
    const named = entry => ({ ...entry, addedBy: by[entry.path] || "" });
    return { ...held, files: held.files.map(named), ignored: held.ignored.map(named) };
  }
  noteHeld() {
    let held = null;
    try { held = this.journal?.held?.() || null; } catch { held = null; }
    const records = held?.records?.length || 0, files = held?.files?.length || 0;
    const message = records || files ? t("{records} record(s) and {files} file(s) of the shared log cannot be read on this device and are set aside; see Rebuild caches and clean up.", { records, files }) : "";
    if (message === this.heldNotice) return;
    this.heldNotice = message;
    if (message) this.logger?.info?.("journal.held-summary", { records, files, ignored: held?.ignored?.length || 0 });
    this.setIssue("journal-held", message && this.isAdmin(this.getActor()) ? new Error(message) : null);
  }

  renderStatus() {
    if (!this.statusEl) return;
    const diagnostics = this.journal.errors(), problems = this.problems();
    const failed = problems.length > 0 || diagnostics.length > 0;
    const pending = failed && !diagnostics.length && problems.length === 1 && problems[0] === this.folderError && !!this.extension?.memberFolders?.renaming;
    const loading = !failed && !this.actor && !this.identityAttempted;
    const painted = loading ? this.paintedStatus : null;
    let state = "unavailable";
    if (pending) state = "pending";
    else if (failed) state = "error";
    else if (this.actor) state = "ready";
    else if (loading) state = "loading";
    const members = this.memberList(), login = this.actor || painted?.login || null;
    const label = (this.actor ? this.memberLabel(this.actor) : painted?.label) || login;
    let text = t("Orbit · Set up identity");
    if (pending) text = t("Orbit · {name} · Folders pending", { name: label });
    else if (failed) text = t("Orbit · Needs attention");
    else if (this.actor) text = t("Orbit · {name}", { name: label });
    else if (loading) text = label ? t("Orbit · {name}", { name: label }) : t("Orbit · Reading identity…");
    this.statusEl.dataset.state = state;
    const avatar = `${login || ""}:${label || ""}:${personColor(login, members)}`;
    if (this.statusDot.dataset.actor !== avatar) {
      this.statusDot.empty(); renderPerson(this.statusDot, login, { label, members }); this.statusDot.dataset.actor = avatar;
    }
    this.statusText.setText(text);
    let detail = t("Set a GitHub noreply Git email, then refresh Orbit Identity.");
    if (failed) detail = [...problems, t("Open Orbit Identity to review errors and refresh.")].join(" ");
    else if (this.actor) detail = t("{name} · @{login} · Click to edit your alias.", { name: label, login: this.actor });
    else if (loading) detail = t("Orbit is reading your Git identity.");
    this.statusEl.setAttribute("aria-label", `${text}. ${detail}`);
    const verified = this.verifiedIdentity;
    if (!verified || verified.login !== this.actor || !verified.stamp) return;
    const model = { login: verified.login, label: label || "", stamp: verified.stamp, root: verified.root };
    const key = JSON.stringify(model);
    if (key === this.statusSnapshotKey) return;
    this.statusSnapshotKey = key;
    this.statusSnapshot?.write(model);
  }

  notifyError(error) {
    if (this.disposed) return;
    if (this.backgroundDepth > 0) { this.backgroundError = messageOf(error); this.changed(); return; }
    new Notice(t("Orbit Identity: {error}", { error: messageOf(error) }), 9000);
  }

  async normalizeFromCommand(file) {
    try {
      this.assertActive();
      const result = await this.extension.normalizeDocument(file.path);
      const missing = result.missing.length ? ` ${t("Still missing: {keys}", { keys: result.missing.join(", ") })}` : "";
      if (result.skipped === "drawing") { new Notice(t("Drawings keep their own properties; nothing was changed."), 6000); return; }
      new Notice(`${result.changed ? t("Document properties normalized.") : t("Document properties are already in order.")}${missing}`, 6000);
    } catch (error) { this.notifyError(error); }
  }

  openOverview() { if (!this.disposed) new (require("./dialogs").IdentityOverviewModal)(this).open(); }
  openMemberCard() { if (!this.disposed) new (require("./dialogs").MemberCardModal)(this).open(); }
  openStatus() {
    if (this.getActor() && !this.problems().length && !this.journal.errors().length) this.openMemberCard();
    else this.openOverview();
  }
  openMemberProfile(login) { if (!this.disposed && login) new (require("./dialogs").MemberProfileModal)(this, login).open(); }
  openDocumentPolicy(file) { if (!this.disposed && file) new (require("./dialogs").DocumentPolicyModal)(this, file).open(); }
  openNewNote(folder = this.settings.defaultFolder) { if (!this.disposed) new (require("./dialogs").NewNoteModal)(this, folder).open(); }
  async showMyReminders() {
    try {
      this.assertActive();
      if (!this.reminderService.started && this.remindersReady && !this.disposed) await this.remindersReady;
      this.assertActive();
      await this.reminderService.show();
    } catch (error) { this.notifyError(error); }
  }

  trackedPath(path) {
    const workspace = this.workspaceService;
    try {
      if (this.app.vault.getAbstractFileByPath(path)) return workspace.allowedSource(path);
      const scope = workspace.scope;
      if (!inScope(path, scope) && !(safePath(path) && workspace.personalPaths.has(path) && !scope.excludedFolders.some(folder => within(path, folder)))) return false;
      this.validateNotePath(path, this.settings, { physical: false });
      return true;
    } catch { return false; }
  }

  validateNotePath(path, settings = this.settings, { physical = true } = {}) {
    if (settings === this.settings && !this.settingsTrusted) throw requestErrors().requestRefusal(t("Local exclusion settings could not be read. Repair and save preferences before file operations."), "NOT_READY");
    const segments = relativeSegments(path);
    if (!/\.md$/i.test(path) || segments.some((segment) => segment.startsWith(".") || PROTECTED_FOLDER.test(segment))) {
      throw requestErrors().requestRefusal(t("Choose a Markdown (.md) path outside hidden, private, and archive folders."), "HIDDEN_PATH");
    }
    if (!safeNotePath(path)) throw requestErrors().requestRefusal(t("The collaboration protocol does not allow this note path."), "HIDDEN_PATH");
    if (physical) assertPhysicalPath(this.app.vault.adapter.getBasePath?.(), path);
    const fold = text => String(text ?? "").normalize("NFC").replace(/\/+$/, "").toLowerCase();
    const lower = fold(path);
    if (settings.excludedFolders.some((folder) => { const f = fold(folder); return Boolean(f) && (lower === f || lower.startsWith(`${f}/`)); })) {
      throw requestErrors().requestRefusal(t("This path is excluded in Orbit Identity settings."), "HIDDEN_PATH");
    }
    if (typeof this.app.metadataCache?.isUserIgnored === "function" && this.app.metadataCache.isUserIgnored(path)) {
      throw requestErrors().requestRefusal(t("This path is excluded in Obsidian settings."), "HIDDEN_PATH");
    }
    return path;
  }

  async createAttributedNote(path, expectedActor, stillRequested = () => true) {
    this.assertActive();
    this.validateNotePath(path);
    if (this.noteCreationPending) throw new Error(t("Another attributed note is being created. Wait for it to finish."));
    this.noteCreationPending = true;
    try {
      await this.refresh({ identity: true, journal: false });
      this.assertActive();
      if (!stillRequested()) return null;
      const actor = this.getActor();
      if (!actor) throw new Error(t("A GitHub noreply identity is required. Refresh your identity before creating a note."));
      if (actor !== expectedActor) throw new Error(t("Your Git identity changed. Review the author shown in the dialog and create again."));
      this.validateNotePath(path);
      if (this.access) {
        await this.access.ready?.();
        this.access.assert("create", path, { actor });
      }
      const vault = this.app.vault;
      if (vault.getAbstractFileByPath(path) || await vault.adapter.exists(path)) {
        throw new Error(t("A file or folder already exists at this path. Nothing was overwritten; choose a new path."));
      }
      const parentPath = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
      if (parentPath && !(vault.getAbstractFileByPath(parentPath) instanceof TFolder)) {
        throw new Error(t("The destination folder must already exist. This note command does not create folders."));
      }
      this.assertActive();
      if (!stillRequested()) return null;
      this.validateNotePath(path);
      if (this.getActor() !== actor) throw new Error(t("Your Git identity changed. Review it and try again."));
      const added = localDate();
      let section = vaultPaths.agentFolderOf(path) !== null ? "agent" : this.extension?.sectionOf?.(path);
      if (section === null) {
        section = await this.waitForSplitExplorerSection(path, stillRequested);
        this.assertActive();
        if (!stillRequested()) return null;
        if (vault.getAbstractFileByPath(path) || await vault.adapter.exists(path)) {
          throw new Error(t("A file or folder already exists at this path. Nothing was overwritten; choose a new path."));
        }
      }
      const isAgentSection = section === "agent" || section === null;
      const payload = isAgentSection
        ? { added, updated: added }
        : { added, updated: added, ...properties.pageProperties(actor) };
      const contents = `${properties.serialize(payload)}\n`;
      return await vault.create(path, contents);
    } finally {
      this.noteCreationPending = false;
    }
  }

  async waitForSplitExplorerSection(path, stillRequested = () => true) {
    const deadline = Date.now() + (Number.isFinite(this.splitExplorerReadyTimeoutMs) ? this.splitExplorerReadyTimeoutMs : 500);
    const read = () => this.extension?.sectionOf?.(path);
    let current = read();
    while (current === null && !this.disposed && stillRequested() && Date.now() < deadline) {
      await new Promise(resolve => {
        let done = false;
        const refs = [];
        const finish = () => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          for (const ref of refs) this.app.workspace?.offref?.(ref);
          resolve();
        };
        const timer = setTimeout(finish, 20);
        timer?.unref?.();
        if (typeof this.app.workspace?.on === "function") {
          for (const event of ["orbit-split-explorer:changed", "orbit-split-explorer:loaded", "layout-ready"]) {
            const ref = this.app.workspace.on(event, () => { if (read() !== null) finish(); });
            if (ref) refs.push(ref);
          }
        }
      });
      current = read();
    }
    return current;
  }

  async savePreferences(draft) {
    this.assertActive();
    if (this.settingsSaving) throw new Error(t("Settings are already being saved. Please wait."));
    const next = settingsFrom(draft);
    if (next.defaultFolder) this.validateNotePath(`${next.defaultFolder}/Untitled.md`, next);
    this.settingsSaving = true;
    try {
      await this.saveData(next);
      if (this.disposed) return;
      this.applySettings(next);
    } catch (error) {
      this.settingsError = t("Local settings were not saved: {error}", { error: messageOf(error) });
      throw error;
    } finally {
      this.settingsSaving = false;
      this.changed();
    }
  }

  memberTaskFile(login) {
    if (!validLogin(login)) return null;
    for (const file of this.app.vault.getMarkdownFiles?.() || []) {
      if (file.name !== "任务与待办.md") continue;
      const fm = this.app.metadataCache?.getFileCache?.(file)?.frontmatter;
      if (Object.hasOwn(fm || {}, "orbit_member") ? fm.orbit_kind === "personal-tasks" && fm.orbit_member === login
        : file.parent?.name?.toLowerCase().endsWith(`(@${login})`)) return file;
    }
    return null;
  }

  preferences() { return { language: this.settings?.language === "en" ? "en" : "zh-CN" }; }

  applySettings(next) {
    const old = this.settings;
    this.settings = next;
    this.settingsTrusted = true;
    this.settingsError = "";
    this.setIssue("settings-sync", null);
    let identity = false;
    if (old.language !== next.language) {
      if (this.commandsRegistered) this.registerIdentityCommands();
      this.app.workspace.trigger("orbit-language:changed", next.language);
      this.app.workspace.trigger("orbit-identity:preferences", this.preferences());
      identity = true;
    }
    if (old.remindersEnabled !== next.remindersEnabled) identity = true;
    if (JSON.stringify(old.excludedFolders || []) !== JSON.stringify(next.excludedFolders || [])) this.app.workspace.trigger("orbit-reviews:changed");
    if (this.extension?.ready) this.workspaceService.schedule();
    this.textWidth?.settingsChanged();
    this.settingTab?.settingsChanged?.();
    if (identity) this.changed(true);
  }

  async onExternalSettingsChange() {
    if (this.disposed || this.settingsSaving || !this.journal) return;
    try {
      const next = settingsFrom(await this.loadData());
      if (this.disposed || this.settingsSaving) return;
      if (JSON.stringify(next) === JSON.stringify(this.settings) && this.settingsTrusted) return;
      this.applySettings(next);
    } catch (error) {
      if (this.disposed) return;
      this.setIssue("settings-sync", new Error(t("The shared Orbit Identity settings are invalid, so this device keeps its current settings: {error}", { error: messageOf(error) })));
    }
  }

  onunload() {
    this.disposed = true;
    try { this.unregisterCapabilities?.(); } catch {}
    this.unregisterCapabilities = null;
    this.lifetime?.abort();
    for (const name of IDENTITY_MILESTONES) this.unloadStep("milestones", () => this.startup?.reset(name));
    const logger = this.logger, sink = logger?.sink;
    this.unloadStep("diagnostics", () => { if (sink) void sink.flush().catch(() => {}).finally(() => { if (sink.orbitOwner === this) { sink.orbitOwner = null; sink.configure({}); } }); });
    this.unloadStep("logger", () => { void logger?.dispose().catch(() => {}); });
    this.resolveRemindersReady?.();
    this.resolveRemindersReady = null;
    this.remindersReady = null;
    this.unloadStep("reminders", () => this.reminderService?.dispose());
    this.unloadStep("comments", () => this.commentsService?.dispose());
    this.commentsService = null; this.commentsRegistration = null;
    this.unloadStep("extension", () => this.extension?.dispose());
    this.unloadStep("access", () => this.access?.dispose());
    this.unloadStep("guide", () => this.guide?.dispose());
    this.unloadStep("journal", () => { void this.journal?.dispose?.()?.catch?.(() => {}); });
    this.unloadStep("intercept", () => this.lifecycleIntercept?.());
    this.lifecycleIntercept = null;
    this.unloadStep("references", () => this.references?.dispose());
    this.references = null; this.liveLinks = null;
    this.unloadStep("lifecycle", () => this.lifecycle?.dispose());
    this.unloadStep("moves", () => this.moves?.dispose());
    this.unloadStep("snapshot", () => this.statusSnapshot?.dispose());
    this.actor = null;
    this.api = undefined;
    this.identityRequested = false;
    for (const timer of [this.storeTimer, this.teamTimer, this.devicesTimer, this.adminTimer, this.tidyTimer]) if (timer !== undefined && timer !== null) window.clearTimeout(timer);
    this.unloadStep("head", () => this.stopHead?.()); this.stopHead = null;
    for (const dialog of [...(this.dialogs || [])]) this.unloadStep("dialog", () => dialog.close());
    this.unloadStep("notice", () => this.syncNotice?.hide()); this.syncNotice = null;
    this.listeners?.clear();
    this.statusEl?.remove();
    this.badgeEl?.remove();
    this.unloadStep("text-width", () => this.textWidth?.dispose());
    this.app.workspace.trigger("orbit-identity:changed");
    this.unloadStep("overlays", () => require("../../orbit-core/ui/floating").closeOverlays(this));
    this.unloadStep("kit-styles", () => releaseKitStyles(this));
  }

  unloadStep(label, work) {
    try { work(); }
    catch (error) { try { this.logger?.warn("identity.unload-failed", { step: label, error: messageOf(error) }); } catch { return; } }
  }
}

OrbitIdentityPlugin.settingsFrom = settingsFrom;

module.exports = OrbitIdentityPlugin;
