"use strict";

const { Plugin, Notice, TFolder, setIcon } = require("obsidian");
const { Journal, readIdentity } = require("../../orbit-core/collab/journal");
const { validLogin } = require("../../orbit-core/runtime/login");
const { validateDevice, TEAM_DEFAULTS, DECISION_FORMAT, isReviewDecision } = require("../../orbit-core/collab/core-constants");
const { inStore, place, placeOf, currentLayout, setLayout, layoutOf, watchLayout } = require("../../orbit-collab-core/store-layout");
const { t, configureI18n, registerCatalogs } = require("../../orbit-core/runtime/i18n");
const { PRIORITY_LABELS, PERMISSION_LABELS, refuse, fail, span, pluginApi, messageOf, hasConflicts } = require("./ui");

const DEFAULT_MEMBER_ROOT = "\u56e2\u961f/\u6210\u5458\u4e0e\u5206\u5de5";
const DEFAULT_WEEKLY_FOLDER = "\u56e2\u961f/\u8fdb\u5c55\u6c47\u62a5/\u5468\u62a5/{name}";
const memberFoldersMod = () => require("../../orbit-collab-core/member-folders");
const gitHistoryMod = () => require("../../orbit-collab-core/git-history");
const peopleMod = () => require("../../orbit-collab-core/people");
const teamAdminMod = () => require("./team-admin");
const storeOpsMod = () => require("./store-ops");
const gitIdentityMod = () => require("../../orbit-core/node/git-config-stamp");
const routerReqMod = () => require("./request-router");
const mdMod = () => require("../../orbit-collab-core/markdown");
const textWidthMod = () => require("../../orbit-collab-core/text-width");
const propsMod = () => require("../../orbit-collab-core/properties");
const permMod = () => require("../../orbit-collab-core/permissions");
const vaultPathsMod = () => require("../../orbit-collab-core/vault-paths");
const documentsMod = () => require("../../orbit-core/collab/document-store");
const NO_POLICY = Object.freeze({ priority: "none", permission: "team" });
const TEXT_WIDTH_DEFAULTS = Object.freeze({ textWidthSlider: false, textWidthDefault: 0, textWidthSliderLength: 100 });

const IDENTITY_FALLBACK_ZH = Object.freeze({
  Documents: "\u6587\u6863",
  "The note {path} is unavailable. It may have been moved or deleted.": "\u7b14\u8bb0 {path} \u4e0d\u53ef\u7528\uff0c\u53ef\u80fd\u5df2\u88ab\u79fb\u52a8\u6216\u5220\u9664\u3002",
  "This page is no longer available.": "\u6b64\u9875\u9762\u5df2\u4e0d\u53ef\u7528\u3002",
  "Enable Orbit Comments to open this comment.": "\u8bf7\u542f\u7528 Orbit Comments \u4ee5\u6253\u5f00\u8fd9\u6761\u8bc4\u8bba\u3002",
  "This mention is no longer available.": "\u8fd9\u6761\u63d0\u53ca\u5df2\u4e0d\u53ef\u7528\u3002",
  Someone: "\u6709\u4eba",
  "{name} (Agent)": "{name}\uff08Agent\uff09",
  "\u201c{title}\u201d": "\u300c{title}\u300d",
  "Decision {item}: {reason}": "\u51b3\u7b56{item}\uff1a{reason}",
  "{count} new updates \u00b7 {text}": "{count} \u6761\u65b0\u52a8\u6001 \u00b7 {text}",
  "{text}: {excerpt}": "{text}\uff1a{excerpt}",
  "Open team activity": "\u6253\u5f00\u56e2\u961f\u52a8\u6001",
  "The vault is not a Git repository with commits.": "\u6b64\u4ed3\u5e93\u4e0d\u662f\u5df2\u6709\u63d0\u4ea4\u7684 Git \u4ed3\u5e93\u3002",
  "View changes": "\u67e5\u770b\u6539\u52a8",
});

registerCatalogs([
  () => require("../../orbit-core/locales/collab/common"),
  () => require("../../orbit-core/locales/collab/identity"),
  () => require("../../orbit-core/locales/collab/storage"),
  () => require("../../orbit-core/locales/collab/properties"),
  () => require("../../orbit-core/locales/collab/reviews"),
  () => require("../../orbit-core/locales/collab/changes"),
  () => require("../../orbit-core/locales/collab/ui-dialogs"),
  () => require("../../orbit-core/locales/collab/lifecycle"),
  () => require("../../orbit-core/locales/shared/loading"),
  () => require("../../orbit-core/locales/shared/structures"),
  () => require("../../orbit-core/locales/shared/plugin-data"),
  () => require("../../orbit-core/locales/shared/controls"),
  () => require("../../orbit-core/locales/shared/tasks"),
  () => IDENTITY_FALLBACK_ZH,
  () => require("../../orbit-core/locales/shared/drafts"),
]);

const BUILD = "2026.12.11-dev.22";
const POLL_MS = 60000, STORE_EVENT_DELAY_MS = 400, FRESH_MS = 2000;
const COMPACT_DELAY_MS = 120000, COMPACT_RETRY_MS = 3600000, COMPACT_DAILY_MS = 86400000;
const DEVICE_KEY = "orbit-identity-device", DEVICE_RETRY_MS = 300000;
const IDENTITY_RETRY_MS = Object.freeze([5000, 30000, 120000, 300000]), IDENTITY_TURNS = 3;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const JOURNAL_PLACES = Object.freeze(["events", "packs", "purged", "flags", "admin"]);
const IDENTITY_MILESTONES = Object.freeze(["identity:actor", "identity:journal", "identity:workspace", "identity:reminders"]);
const PROTECTED_FOLDER = /^(?:private|archive|archives|archived|私有|私人|归档)$/i;
const PROVIDER_METHODS = Object.freeze([
  "start", "dispose", "sourceFor", "location", "documents", "refresh", "query", "capture", "revision",
  "add", "edit", "resolve", "reattach", "react", "reactions", "open", "canWrite", "archived", "mutate", "sourcesReady",
]);
const CAPACITY_WARNINGS = Object.freeze({
  near: "The shared log is filling up: {active} of {limit} active entries. Resolve finished threads and close old decisions; Orbit then moves settled history into packs.",
  full: "The shared log has reached 50,000 active entries. Resolve finished threads, close old decisions, or delete what you no longer need; Orbit then moves settled history into packs. If this keeps happening, look for a tool writing in a loop.",
  files: "The journal folder holds more than 100,000 files. Orbit keeps working, but loading slows down; resolve finished threads and close old decisions so settled history can move into packs.",
});
const DEFAULT_SETTINGS = Object.freeze({
  enableFolderAttribution: false, autoAttributeNewNotes: true, remindersEnabled: true,
  defaultFolder: "", excludedFolders: [], language: "zh-CN",
  memberRoot: DEFAULT_MEMBER_ROOT, weeklyFolder: DEFAULT_WEEKLY_FOLDER,
  ...TEXT_WIDTH_DEFAULTS, guidePage: "",
});
const DISPOSABLE_FIELDS = Object.freeze([
  "_reminderService", "_reviewService", "reviews", "commentsService", "extension",
  "access", "_guide", "references", "_lifecycle", "_moves", "statusSnapshot", "textWidth",
]);

const changesMod = () => require("../../orbit-collab-core/changes");
const linkMod = () => require("../../orbit-collab-core/link-status");
const sharedMod = () => require("../../orbit-core/runtime/shared");
const routerMod = () => require("../../orbit-core/runtime/router");
const liveComments = p => (p.commentsService && !p.commentsService.disposed ? p.commentsService : null);
const commentsProvider = p => liveComments(p) || fail("Enable Orbit Comments to use comments.");
const topicSpec = a => Object.fromEntries(["keys", "kind", "path", "review", "hidden"].filter(k => a[k] !== undefined).map(k => [k, a[k]]));
const windowHidden = () => { try { return window.document?.hidden === true; } catch { return false; } };
const foldPath = s => String(s ?? "").normalize("NFC").replace(/\/+$/, "").toLowerCase();
const bindMethods = (obj, keys, wrap = fn => fn) => Object.fromEntries(keys.map(k => [k, wrap((...a) => obj[k](...a))]));
const bindLazy = (getObj, keys) => Object.fromEntries(keys.map(k => [k, (...a) => getObj()[k](...a)]));

function relativeSegments(p, allowEmpty = false) {
  if (allowEmpty && p === "") return [];
  if (typeof p !== "string" || !p || p.length > 1024 || p !== p.trim() || /[\\:*?"<>|\u0000-\u001f\u007f]/.test(p)) {
    throw refuse(t("Use a vault-relative path with ordinary folder and file names, separated by /."), "INVALID_ARGUMENT");
  }
  const segs = p.split("/");
  if (segs.some(s => !s || s === "." || s === ".." || s !== s.trim() || s.endsWith("."))) {
    throw refuse(t("Empty segments, traversal, and leading or trailing spaces or dots are not allowed."), "INVALID_ARGUMENT");
  }
  return segs;
}

function settingsFrom(data) {
  if (data == null) return { ...DEFAULT_SETTINGS, excludedFolders: [] };
  if (typeof data !== "object" || Array.isArray(data)) fail("Local settings are invalid. Review and save the settings to reset them safely.");
  const s = { ...DEFAULT_SETTINGS, ...data };
  const bad = typeof s.autoAttributeNewNotes !== "boolean" || typeof s.enableFolderAttribution !== "boolean"
    || typeof s.remindersEnabled !== "boolean" || typeof s.defaultFolder !== "string"
    || !Array.isArray(s.excludedFolders) || s.excludedFolders.length > 100
    || !["zh-CN", "en"].includes(s.language) || !textWidthMod().validSettings(s)
    || typeof s.guidePage !== "string" || s.guidePage.length > 512;
  if (bad) fail("Local settings are invalid. Review and save the settings to reset them safely.");
  relativeSegments(s.defaultFolder, true);
  for (const f of s.excludedFolders) relativeSegments(f);
  let guidePage = "";
  if (s.guidePage && /\.md$/i.test(s.guidePage)) { try { relativeSegments(s.guidePage); guidePage = s.guidePage; } catch {} }
  return {
    enableFolderAttribution: s.enableFolderAttribution, autoAttributeNewNotes: s.autoAttributeNewNotes,
    remindersEnabled: s.remindersEnabled, defaultFolder: s.defaultFolder,
    excludedFolders: [...new Set(s.excludedFolders)], language: s.language,
    textWidthSlider: s.textWidthSlider, textWidthDefault: s.textWidthDefault,
    textWidthSliderLength: s.textWidthSliderLength, guidePage,
    ...(data == null ? { memberRoot: DEFAULT_MEMBER_ROOT, weeklyFolder: DEFAULT_WEEKLY_FOLDER } : memberFoldersMod().layoutOf(s)),
  };
}

function paintedStatusOf(m) {
  if (!m || typeof m !== "object" || typeof m.stamp !== "string" || !m.stamp || typeof m.root !== "string") return null;
  if (m.login !== null && !validLogin(m.login)) return null;
  return Object.freeze({ login: m.login, label: typeof m.label === "string" ? m.label : "", stamp: m.stamp, root: m.root });
}

function extractDecisionIds(text, wanted) {
  const found = new Set();
  const norm = String(text ?? "").replace(/^((?:[ \t]{0,3}>[ \t]?)*[ \t]*)(?:[-*+]|\d+[.)])[ \t]+(?=(?:`{3,}|~{3,})[ \t]*orbit-decision(?:\s|$))/gim, (_, p) => `${p}  `);
  for (const block of require("../../orbit-core/markdown/fences").fencedBlocks(norm)) {
    if (!/^orbit-decision(?:\s|$)/i.test(String(block.info || ""))) continue;
    try {
      const id = String(JSON.parse(block.body)?.id || "").toLowerCase();
      if (wanted.has(id)) found.add(id);
    } catch {
      for (const m of block.body.matchAll(/"id"\s*:\s*"([^"]+)"/gi)) {
        if (wanted.has(m[1].toLowerCase())) found.add(m[1].toLowerCase());
      }
    }
  }
  return found;
}

const workOf = plugin => (plugin._openWork ||= new (require("../../orbit-core/runtime/open-work").OpenWork)());

class OrbitIdentityPlugin extends Plugin {
  emit(...args) {
    if (!this.disposed) this.app.workspace.trigger(...args);
  }

  get reminderService() { return (this._reminderService ||= new (require("../../orbit-collab-core/reminders").ReminderService)(this)); }
  set reminderService(v) { this._reminderService = v; }
  get reviewService() { return (this._reviewService ||= new (require("../../orbit-collab-core/review").ReviewService)(this)); }
  set reviewService(v) { this._reviewService = v; }
  get guide() { return (this._guide ||= new (require("./guide").GuideService)(this)); }
  set guide(v) { this._guide = v; }
  get moves() {
    return (this._moves ||= new (require("../../orbit-collab-core/path-moves").PathMoves)({
      app: this.app, actor: () => this.getActor(), onChange: () => this.emit("orbit-moves:changed"),
    }));
  }
  set moves(v) { this._moves = v; }
  get lifecycle() {
    if (!this._lifecycle) {
      const { DocumentLifecycle } = require("../../orbit-collab-core/document-lifecycle");
      this._lifecycle = new DocumentLifecycle({
        app: this.app, moves: this.moves, tracked: p => this.trackedPath(p), documents: () => this.workspaceService?.documents,
        canWrite: () => {
          try { if (this.disposed || this.storeMoving || !this.layoutStarted) return false; this.workspaceService.assertWrite(); return true; }
          catch { return false; }
        },
        ensureFolder: p => this.workspaceService.ensureFolder(p),
        onChange: () => this.emit("orbit-identity:lifecycle"),
        onNotice: probs => this.setIssue("lifecycle", probs.length
          ? new Error(t("{count} document lifecycle record(s) could not be read and are ignored: {files}", {
            count: probs.length, files: probs.slice(0, 3).map(i => i.path).join(", "),
          }))
          : null),
      });
    }
    return this._lifecycle;
  }
  set lifecycle(v) { this._lifecycle = v; }

  async onload() {
    const { app } = this, { workspace, vault } = app;
    const id = this.manifest?.id || "orbit-identity";
    this.disposed = false;
    changesMod().registerChangesView(this);
    this.logger = require("../../orbit-collab-core/diagnostics").createLogger(app, { plugin: id, build: this.suiteBuild() });
    const loadSpan = this.logger.span("plugin.load");
    this.register(require("../../orbit-collab-core/link-guard").installLinkGuard(app, { logger: this.logger }));
    Object.assign(this, {
      startup: require("../../orbit-core/runtime/startup").startupScheduler(app),
      bus: require("../../orbit-core/runtime/change-bus").changeBus(app),
      lifetime: new AbortController(),
      layoutStarted: false, layoutConfirmed: false, actor: null, identityError: "", journalError: "", settingsError: "",
      lastChecked: null, refreshPromise: null, identityRequested: false, journalRequested: false, journalPaths: null,
      journalQueue: Promise.resolve(), listeners: new Set(), dialogs: new Set(), issues: {}, timers: new Map(),
      pendingStorePaths: null, membersSettled: false, adminList: null, syncFileAdmins: null, device: null,
      settingsTrusted: false, storeMoving: false, storeClaimed: false, storeState: { phase: "", done: 0, total: 0, result: null, error: "" },
      commentsService: null, closeDocuments: null, _sharedRegistered: false,
      teamState: { settings: { ...TEAM_DEFAULTS }, stat: null, problem: "" }, devices: new Map(),
    });
    permMod().configurePermissions({ isAdmin: l => this.isAdmin(l) });
    try { this.deviceId(); } catch {}
    this.settings = settingsFrom(null);
    configureI18n(() => this.settings.language);
    this.statusSnapshot = require("../../orbit-core/storage/view-snapshot").viewSnapshot(app, { plugin: id, view: "status", version: 1 });
    this.paintedStatus = paintedStatusOf(this.statusSnapshot.read()?.model);
    this.answeredRoot = this.paintedStatus?.login ? this.paintedStatus.root : "";
    this.registerIdentityCommands();
    try { this.settings = settingsFrom(await this.loadData()); this.settingsTrusted = true; }
    catch (err) { this.settingsError = messageOf(err); }
    if (this.disposed) return;
    if (this.settings.language !== DEFAULT_SETTINGS.language) this.registerIdentityCommands();

    setLayout(layoutOf(app));
    this.openDocuments();
    this.workspaceService = new (require("../../orbit-collab-core/workspace").WorkspaceService)(this);
    this.extension = new (require("../../orbit-collab-core/identity-extension").IdentityExtension)(this);
    this.extension.registerEditor();
    this.journal = new Journal({
      adapter: vault.adapter, configDir: vault.configDir, logger: this.logger,
      team: () => this.team(), fileStat: p => vault.getAbstractFileByPath(p)?.stat,
      externalTask: taskId => this.workspaceService.get(taskId),
      externalDocument: (vals, docId) => {
        const s = liveComments(this);
        return (typeof s?.journalSource === "function" ? s.journalSource(vals, docId) : s?.sourceFor(vals, docId)) || null;
      },
      actor: () => this.getActor(), isAdmin: l => this.isAdmin(l), onChange: d => this.journalChanged(d), storeEvents: true,
      onRemoved: (path, source) => this.emit("orbit-store:removed", { path, source }),
    });
    this._reminderService = null;
    this._reviewService = null;
    this._guide = null;
    this._moves = null;
    this._lifecycle = null;
    this.remindersReady = typeof workspace?.layoutReady === "boolean" ? new Promise(r => { this.resolveRemindersReady = r; }) : null;
    this.access = new (require("./access").AccessHost)(this);

    this.api = Object.freeze(this.buildApi());
    this.unregisterCapabilities = require("../../orbit-core/runtime/capabilities").registerCapabilities(app, {
      mode: "collab", providerId: id,
      capabilities: {
        identity: this.api, access: this.api.access, reviews: this.api.reviews, properties: this.api.properties,
        documentLifecycle: this.api.documentLifecycle, moves: this.api.moves, references: this.api.references,
        changes: Object.freeze({ get lanes() { return require("../../orbit-core/collab/changes-people").peopleLanes(app); } }),
        shared: {
          get registry() { return sharedMod().getShared(app); },
          get router() { return routerMod().getRouter(app); },
        },
      },
    });

    this.statusEl = this.makeStatusButton("orbit-identity-status", () => this.openStatus());
    this.statusEl.setAttribute("data-tooltip-position", "top");
    this.statusDot = span(this.statusEl, "orbit-identity-status-person", undefined, { "aria-hidden": "true" });
    this.statusText = span(this.statusEl);

    this.textWidth = new (textWidthMod().TextWidth)(this);
    this.textWidth.load();
    this.settingTab = new (require("./settings-tab").IdentitySettingsTab)(app, this);
    this.addSettingTab(this.settingTab);
    this.registerEvent(workspace.on("file-menu", (menu, file) => {
      if (this.policyTarget(file)) {
        menu.addItem(i => i.setTitle(t("Set priority and permission")).setIcon("flag").onClick(() => this.openDocumentPolicy(file)));
        return;
      }
      if (!this.settings.enableFolderAttribution || !(file instanceof TFolder)) return;
      try { this.validateNotePath(`${file.path ? `${file.path}/` : ""}Untitled.md`); } catch { return; }
      menu.addItem(i => i.setTitle(t("New attributed Markdown note")).setIcon("file-plus-2").onClick(() => this.openNewNote(file.path)));
    }));
    this.registerDomEvent(window, "focus", () => void this.checkIdentity());
    if (window.document) this.registerDomEvent(window.document, "visibilitychange", () => { if (!windowHidden() && this.layoutStarted) this.storeUnnamed(); });
    void this.access.load();
    this.changed(true);
    this.startup.schedule(() => this.startAfterLayout(), { priority: "user", label: "identity:layout", signal: this.lifetime.signal });
    workspace.trigger("orbit-identity:loaded");
    loadSpan.end();
    this.startup.mark("identity:onload-end");
  }

  makeStatusButton(cls, onActivate) {
    const el = this.addStatusBarItem();
    el.addClass(cls);
    el.setAttribute("role", "button");
    el.setAttribute("tabindex", "0");
    this.registerDomEvent(el, "click", onActivate);
    this.registerDomEvent(el, "keydown", e => {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onActivate(); }
    });
    return el;
  }

  buildApi() {
    const active = fn => (...a) => { this.assertActive(); return fn(...a); };
    const refAsync = fn => async (...a) => fn(await this.ensureReferencesStarted(), ...a);
    const dryRef = method => refAsync((s, i) => s[method]({ dryRun: true, ...(i || {}) }));
    const dryApply = action => refAsync((s, i) => s.apply({ dryRun: true, ...(i || {}), action }));
    const api = {
      version: 1,
      ...bindMethods(this, [
        "getActor", "refresh", "currentRefresh", "getMembers", "registerCommentsProvider",
        "request", "purge", "restore", "thaw", "team", "setTeam", "admins", "adminReadiness", "preferences", "tiebreak",
      ]),
      ...bindMethods(this.journal, ["hidden", "errors", "isCold", "coldTopics", "warming", "capacity", "packedEvent"], active),
      problems: () => (this.disposed ? [] : this.problems()),
      list: active(kind => (kind === "task"
        ? [...this.workspaceService.list(), ...this.journal.list(kind).filter(r => !this.workspaceService.has(r.id))]
        : this.journal.list(kind))),
      get: active((kind, id) => (kind === "task" && this.workspaceService.get(id)) || this.journal.get(kind, id)),
      journalRevision: active(() => `${this.journal.revision()}:${this.admins().join(",")}`),
      membersReady: () => !this.disposed && (this.membersSettled === true || this.startup.reached("idle")),
      membersRevision: () => (this.disposed ? 0 : this.membersRevision()),
      renderPerson: (parent, login, opts) => {
        const members = this.memberList();
        return peopleMod().renderPerson(parent, login, { label: this.memberLabel(login), members, ...opts });
      },
      personColor: login => peopleMod().personColor(login, this.memberList()),
      openMember: login => this.extension?.openMember(login),
      pickMember: (choose, allowEmpty = false) => peopleMod().pickMember(this.app, choose, allowEmpty),
      pickMembers: (initial, choose) => peopleMod().pickMembers(this.app, initial, choose),
      workspace: this.workspaceService,
      mutate: (kind, id, patch, opts = { resolve: false }) => this.mutate(kind, id, patch, opts),
      receipts: active(() => this.journal.receiptList()),
      archive: (kind, id, opts) => this.flagRecord("archive", kind, id, opts),
      unarchive: (kind, id, opts) => this.flagRecord("unarchive", kind, id, opts),
      held: active((kind, id) => (kind === undefined ? this.journal.held() : this.journal.heldRecord(kind, id))),
      heldFiles: active(() => this.heldWithAuthors()),
      readiness: active(() => this.readiness()),
      storeReadiness: active(() => this.storeReadiness()),
      memberRoot: () => this.settings?.memberRoot,
      isAdmin: l => this.isAdmin(l === undefined ? this.getActor() : l),
      deviceId: () => (this.disposed ? null : this.deviceId()),
      build: this.suiteBuild(),
      moves: Object.freeze({ version: 1, ...bindLazy(() => this.moves, ["resolve", "history", "list", "trail", "leftFrom", "current"]), ready: path => this.moves.isRead(path) }),
      documentLifecycle: Object.freeze({
        version: 1,
        status: (p, record) => this.lifecycleCall(() => this.lifecycle.status(p, record), { state: "unknown", path: p, from: p, at: null, by: null, commit: null }),
        history: p => this.lifecycleCall(() => this.lifecycle.history(p), []),
        deletionsAt: (p, since) => this.lifecycleCall(() => this.lifecycle.deletionsAt(p, since), []),
        deletedPaths: () => this.lifecycleCall(() => this.lifecycle.deletedPaths(), []),
      }),
      properties: Object.freeze({
        ...propsMod(),
        version: 1,
        order: propsMod().ORDER,
        plan: (txt, o = {}) => this.extension.planText(typeof txt === "string" ? txt : "", o?.path),
      }),
      references: Object.freeze({
        version: 1,
        linkState: (target, src) => this.referencesService()?.linkState(target, src) || "live",
        ready: () => this.referencesService()?.loaded === true,
        recordState: (kind, id) => this.referencesService()?.recordState(kind, id) || null,
        impact: refAsync((s, i) => s.impact(i || {})),
        scan: refAsync(s => s.scan()),
        collect: dryRef("collect"),
        settle: dryRef("settle"),
        restore: dryRef("restore"),
        archive: dryApply("archive"),
        delete: dryApply("delete"),
        intercept: refAsync((s, action, files) => s?.intercept(action, files) ?? "native"),
        operations: () => this.referencesService()?.operations() || [],
        register: provider => this.referencesService().registry.register(provider),
        declarations: () => this.referencesService()?.registry.declarations() || [],
      }),
    };
    const reviews = Object.freeze({
      version: 1, ...bindLazy(() => this.reviewService, ["list", "get", "check", "timeline", "ensureDecision", "request", "pageOf", "owns", "endOf"]),
      transition: (...a) => require("../../orbit-core/ui/action-error").inActionWords(() => this.reviewService.transition(...a)),
    });
    const accessApi = Object.freeze({
      version: 1,
      ...bindMethods(this.access, ["effective", "rules", "enforce", "set", "remove", "setEnforce", "openDialog", "history", "askToEdit"]),
      can: (a, p, o = {}) => this.access.can(a, p, { actor: o?.actor, to: o?.to }),
      editRefusal: (p, o = {}) => this.access.editRefusal(p, { actor: o?.actor }),
    });
    for (const [k, get] of [
      ["comments", () => liveComments(this)],
      ["reviews", () => reviews],
      ["access", () => accessApi],
      ["shared", () => sharedMod().getShared(this.app)],
      ["router", () => routerMod().getRouter(this.app)],
    ]) {
      Object.defineProperty(api, k, { enumerable: true, get: () => (this.disposed ? null : get()) });
    }
    return api;
  }

  startAfterLayout() {
    if (this.disposed || this.layoutStarted) return;
    gitHistoryMod().useGitLogger(this.logger);
    const { workspace } = this.app;
    this.layoutStarted = true;
    if (!this.remindersReady && !this._reminderService?.started) this.remindersReady = new Promise(r => { this.resolveRemindersReady = r; });
    this.watchVault();
    this.registerEvent(workspace.on("orbit-sync:team-settings", () => { this.settingTab?.settingsChanged?.(); void this.refreshAdmins(); }));
    void this.refreshAdmins();
    this.registerEvent(workspace.on("orbit-workspace:changed", () => this.workspacePublished()));
    this.registerEvent(workspace.on("orbit-sync:pulled", d => this.pulled(d)));
    this.registerEvent(workspace.on("orbit-documents:changed", () => { this.renderDocumentBadge(); this.access?.changed(); }));
    this.register(this.bus.subscribe(["git.head"], d => this.headMoved(d)));
    void Promise.resolve(this.workspaceService.whenPublished()).then(() => this.signalMilestone("identity:workspace"));
    try {
      routerMod().getRouter(this.app).register(
        "changes.open",
        (payload = {}, options = {}) => changesMod().openChanges(this.app, payload?.path || "", { ...payload, ...options }),
        this
      );
      this._sharedRegistered = true;
    } catch {}
    this.startDocumentUi();
    this.startReferences();
    this.textWidth?.start();
    const layoutChecked = watchLayout(this, layout => this.layoutSwitched(layout))();
    this.register(require("../../orbit-core/runtime/visibility").pollWhileVisible(() => this.backgroundRefresh(false), { intervalMs: POLL_MS, win: this.app }));
    const signal = this.lifetime.signal;
    const sched = (label, priority, fn, after) => void this.startup.schedule(fn, { priority, label, signal, ...(after ? { after } : {}) }).catch(() => {});
    sched("identity:actor", "user", () => this.resolveActor());
    void layoutChecked.then(() => {
      if (this.disposed) return;
      this.layoutConfirmed = true;
      this.emit("orbit-store:changed");
      sched("identity:device", "background", () => this.announceDevice());
      sched("identity:moves", "background", () => this.withGitSlot(() => this.moves.start()));
      sched("identity:lifecycle", "background", () => this.withGitSlot(() => this.lifecycle?.start()));
      try { this.access.start(); } catch (err) { this.logger?.warn("access.start-failed", { error: messageOf(err) }); }
      sched("identity:collaboration", "user", () => this.startCollaboration(), ["identity:actor"]);
      sched("identity:sync-bootstrap", "idle", () => this.bootstrapSync());
      if (currentLayout() === 2) sched("identity:legacy-tidy", "idle", () => this.tidyStore());
      sched("identity:store-move", "idle", () => this.noteUnfinishedMove());
    });
  }

  async withGitSlot(work) {
    const release = await this.startup.gitSlot({ signal: this.lifetime.signal });
    try { return await work(); } finally { release(); }
  }

  openDocuments() {
    this.closeDocuments = documentsMod().openTaskStore(this.app, {
      owner: this, logger: this.logger, actor: () => this.getActor(), device: () => this.deviceId(),
      isAdmin: login => this.isAdmin(login), wroteAsAdmin: (login, line) => teamAdminMod().wroteAsAdmin(this, login, line), adminsKnown: () => this.adminsKnown(), adminsUnavailable: () => Boolean(this.issues?.admins),
      moves: () => (this.disposed ? null : this.moves),
      folder: () => (this.layoutConfirmed || currentLayout() === 2 ? place("tasksDb") : ""),
      exclusive: work => this.withStore(work),
      onProblem: text => this.setIssue("documents", text ? new Error(text) : null),
    });
  }

  referencesService() {
    if (this.disposed) return null;
    if (!this.references) this.references = new (require("../../orbit-collab-core/lifecycle-service").LifecycleService)(this);
    return this.references;
  }
  ensureReferencesStarted() {
    const service = this.referencesService();
    if (!service) return Promise.resolve(null);
    if (service.started) return this.referencesReady || Promise.resolve(service);
    if (!this.referencesReady) {
      this.referencesReady = Promise.resolve(service.start?.()).then(() => service).catch(err => {
        this.referencesReady = null;
        throw err;
      });
    }
    return this.referencesReady;
  }

  startReferences() {
    if (this.referencesStarted || this.disposed) return;
    const { workspace } = this.app;
    this.referencesStarted = true;
    const stateOf = (target, src) => this.referencesService()?.linkState(target, src) || "live";
    this.registerMarkdownPostProcessor(require("../../orbit-core/runtime/post-processor").guardedPostProcessor(this.app, this.manifest?.id || "orbit-identity", (el, ctx) => {
      if (!this.disposed && el?.querySelector?.("a.internal-link, .internal-embed")) linkMod().decorateRendered(el, ctx?.sourcePath || "", stateOf);
    }));
    this.linkExtensions = [];
    if (typeof this.registerEditorExtension === "function") this.registerEditorExtension(this.linkExtensions);
    this.registerEvent(workspace.on("orbit-references:changed", () => {
      if (this.disposed) return;
      linkMod().refreshRendered(this.app, stateOf);
      this.liveLinks?.refresh();
    }));
    this.registerEvent(workspace.on("file-menu", (menu, f) => this.lifecycleMenu(menu, [f])));
    this.registerEvent(workspace.on("files-menu", (menu, fs) => this.lifecycleMenu(menu, fs)));
    const signal = this.lifetime.signal;
    void this.startup.schedule(() => {
      if (this.disposed || this.lifecycleIntercept) return;
      this.lifecycleIntercept = require("../../orbit-collab-core/lifecycle-intercept").installIntercept(this.app, {
        intercept: async (action, files, options) => (await this.ensureReferencesStarted())?.intercept(action, files, options) ?? "native",
        disposed: () => this.disposed,
      });
    }, { priority: "user", after: ["identity:actor"], label: "identity:lifecycle-intercept", signal }).catch(() => {});
    void this.startup.schedule(async () => {
      const service = await this.ensureReferencesStarted();
      if (!service || this.disposed) return;
      const live = linkMod().liveLinkExtension({ stateOf });
      if (live && !this.disposed) {
        this.liveLinks = live;
        this.linkExtensions.push(live.extension);
        workspace.updateOptions?.();
      }
      this.emit("orbit-references:changed", {});
      if (!this.disposed) void service.backgroundScan().catch(err => this.logger?.warn?.("lifecycle.background-scan-failed", { error: err?.name || "Error" }));
    }, { priority: "idle", after: ["identity:journal", "identity:workspace"], label: "identity:lifecycle-operations", signal })
      .catch(err => this.logger?.warn?.("lifecycle.start-failed", { error: err?.name || "Error" }));
  }

  lifecycleMenu(menu, files) {
    const arr = Array.isArray(files) ? files : [];
    const single = arr.length === 1 ? arr[0] : null;
    if (single && typeof single.path === "string" && mdMod().archivedPath(single.path, this.app) && !this.disposed && this.getActor()) {
      let ok = false;
      try { ok = this.referencesService()?.restorable?.(single.path) === true; } catch {}
      if (ok) {
        menu.addItem(i => {
          i.setTitle(t("Restore with what went with it…")).setIcon("archive-restore").onClick(() => void this.restoreFromMenu(single));
          i.setSection?.("action");
        });
      }
      return;
    }
    const list = arr.filter(f => typeof f?.path === "string" && f.path && !mdMod().archivedPath(f.path, this.app) && !mdMod().hiddenPath(f.path) && !inStore(f.path));
    if (!list.length || list.length !== arr.length || this.disposed || !this.getActor()) return;
    let isOffered = false;
    try { isOffered = Boolean(single) && this.referencesService()?.restorable?.(single.path) === true; } catch {}
    if (isOffered) {
      menu.addItem(i => {
        i.setTitle(t("Restore with what went with it…")).setIcon("archive-restore").onClick(() => void this.restoreFromMenu(single));
        i.setSection?.("action");
      });
    }
    menu.addItem(i => {
      i.setTitle(list.length === 1 ? t("Archive with what belongs to it…") : t("Archive {count} items with what belongs to them…", { count: list.length }))
        .setIcon("archive").onClick(() => void this.archiveFromMenu(list));
      i.setSection?.("action");
    });
  }
  async restoreFromMenu(file) {
    const service = await this.ensureReferencesStarted();
    let plan;
    try { plan = await service.restoreOffer({ path: file.path }); } catch (err) { new Notice(String(err?.message || err)); return; }
    if (!await require("../../orbit-collab-core/lifecycle-dialog").openRestoreDialog(service, { path: file.path, plan })) return;
    try {
      const { operations, left = [] } = await service.restore({ path: file.path, dryRun: false, shown: plan });
      const name = file.name || file.path, errors = new Set([...operations.flatMap(o => o.errors.map(e => t(e.error))), ...left.map(row => t(row.reason))]);
      if (errors.size) {
        const lines = [t("Restored {name}, but Orbit could not bring everything back: {errors}", { name, errors: [...errors].slice(0, 3).join("; ") })];
        const actors = service.retryActors(operations);
        if (actors.length) lines.push(t("Orbit on the devices of {people} will try again after syncing. A maintainer’s device can take over after a day.", { people: actors.map(a => "@" + a).join(t(", ")) }));
        new Notice(lines.join("\n"), 0);
      } else new Notice(t("Restored {name} with what went with it.", { name }));
    } catch (err) {
      new Notice(String(err?.message || err));
    }
  }
  async archiveFromMenu(files) {
    const service = await this.ensureReferencesStarted();
    if (!service) return;
    try {
      if (await service.intercept("archive", files) === "native") {
        await service.apply({ action: "archive", paths: files.map(f => f.path), dryRun: false });
      }
    } catch (err) {
      new Notice(messageOf(err));
    }
  }

  signalMilestone(name) { if (!this.disposed) this.startup.signal(name); }
  async currentStamp() {
    const root = this.app.vault.adapter?.getBasePath?.();
    if (typeof root !== "string" || !root) return { root, stamp: "", absent: true };
    try { const stamp = await gitIdentityMod().identityStamp(root); return { root, stamp, absent: !stamp }; }
    catch { return { root, stamp: "", absent: false }; }
  }
  async readLogin(root) {
    if (typeof root !== "string" || !root) fail("A desktop filesystem vault is required to read Git identity.");
    const login = await readIdentity(root);
    if (login !== null && (typeof login !== "string" || !validLogin(login) || login !== login.toLowerCase())) fail("Git identity did not return a valid lowercase GitHub login.");
    return login;
  }
  async readActor() {
    this.identityAttempted = true;
    for (let turn = 1; ; turn++) {
      const before = await this.currentStamp();
      this.assertActive();
      let login = null, error = null;
      try { login = await this.readLogin(before.root); } catch (err) { error = err; }
      this.assertActive();
      const now = await this.currentStamp(), { root, stamp } = now, known = this.verifiedIdentity;
      this.assertActive();
      const steady = root === before.root && stamp === before.stamp;
      if (!error && !steady && turn < IDENTITY_TURNS) continue;
      if (!error && steady) {
        Object.assign(this, { actor: login, identityError: "", verifiedIdentity: { login, stamp, root }, identityFailures: 0, identityFailure: "" });
        if (login) this.answeredRoot = root;
        this.cancelTimer("identity");
        return null;
      }
      error ||= new Error(t("The Git configuration changed while Orbit was reading it. Orbit reads it again in a moment."));
      const kept = Boolean(steady && stamp && known?.stamp === stamp && known.root === root), msg = messageOf(error);
      if (msg !== this.identityFailure) this.logger?.warn("identity.read-failed", { error: msg, kept });
      this.identityFailure = msg;
      if (!kept) Object.assign(this, { actor: null, identityError: msg, verifiedIdentity: null });
      if (!now.absent || root === this.answeredRoot) this.retryIdentity();
      return kept ? null : error;
    }
  }
  async resolveActor() {
    try {
      const { root, stamp } = await this.currentStamp();
      if (this.disposed) return;
      if (stamp && this.verifiedIdentity?.stamp === stamp && this.verifiedIdentity.root === root) return;
      const painted = this.paintedStatus;
      if (!this.identityAttempted && stamp && painted?.stamp === stamp && painted.root === root) {
        Object.assign(this, { actor: painted.login, identityError: "", identityAttempted: true, verifiedIdentity: { login: painted.login, stamp, root } });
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
      const { root, stamp } = await this.currentStamp();
      if (this.disposed || (stamp && this.verifiedIdentity?.stamp === stamp && this.verifiedIdentity.root === root)) return;
      await this.backgroundRefresh(true, { journal: false });
    })().finally(() => { this.identityCheck = null; });
    return this.identityCheck;
  }

  async startCollaboration() {
    let failure = null;
    try { await this.extension.start(); } catch (err) { failure = err; }
    if (this.disposed) return;
    this.membersSettled = true;
    this.setIssue("startup", failure);
    this.signalMilestone("identity:workspace");
    this.lifecycle?.retry();
    try {
      await this.reminderService.start();
      if (this.disposed) { this.reminderService.dispose(); return; }
    } catch (err) {
      this.setIssue("reminders", err);
    } finally {
      this.resolveRemindersReady?.();
      this.resolveRemindersReady = null;
      this.signalMilestone("identity:reminders");
    }
    const after = this.app.plugins?.enabledPlugins?.has?.("orbit-sync") ? ["identity:reminders", "sync:first-cycle"] : ["identity:reminders"];
    void this.startup.schedule(() => { if (!this.disposed) this.guide.start(); }, { priority: "idle", after, label: "identity:guide", signal: this.lifetime.signal }).catch(() => {});
  }

  suiteBuild() { return `${this.manifest?.version || "0.0.0"}+${BUILD}`; }
  cancelTimer(key) {
    if (!this.timers.has(key)) return;
    window.clearTimeout(this.timers.get(key));
    this.timers.delete(key);
  }
  debounce(key, ms, fn) {
    if (this.disposed) return;
    this.cancelTimer(key);
    this.timers.set(key, window.setTimeout(() => { this.timers.delete(key); if (!this.disposed) fn(); }, ms));
  }
  watchVault() {
    for (const ev of ["create", "modify", "delete", "rename"]) {
      this.registerEvent(this.app.vault.on(ev, (f, old) => this.vaultChanged(ev, f?.path, old)));
    }
    const root = this.app.vault.adapter?.getBasePath?.();
    if (typeof root === "string" && root) {
      try { this.stopHead = gitHistoryMod().watchHead({ root, app: this.app, onChange: () => {} }); }
      catch { this.stopHead = null; }
    }
  }
  vaultChanged(kind, p, old) {
    if (this.disposed) return;
    const paths = [p, old].filter(x => typeof x === "string" && x);
    if (kind !== "modify") {
      const { forgetPhysicalPaths } = mdMod();
      if (paths.length) for (const item of paths) forgetPhysicalPaths(item);
      else forgetPhysicalPaths();
    }
    for (const item of paths) this.routeStorePath(kind, item);
  }
  routeEntry(entry, p) {
    if (entry.key === "team") this.debounce("team", 300, () => void this.backgroundRefresh(false));
    else if (entry.key === "devices") this.debounce("devices", 300, () => void this.readDevices().then(() => { if (!this.disposed) this.changed(); }).catch(() => {}));
    else return JOURNAL_PLACES.includes(entry.key);
    return false;
  }
  routeStorePath(kind, p) {
    if (teamAdminMod().isSyncFile(p)) {
      teamAdminMod().syncFileChanged(this);
      this.debounce("admin", 300, () => void this.refreshAdmins());
      return;
    }
    const entry = inStore(p) ? placeOf(p) : null;
    if (!entry) return;
    if (entry.layout === 1 && currentLayout() === 2) { if (kind !== "delete") this.scheduleTidy(10000); return; }
    if (entry.layout === currentLayout() && this.routeEntry(entry, p) && this.journal.storeChanged([p])) this.scheduleStoreRefresh([p]);
  }
  pulled(detail) {
    if (this.disposed) return;
    const lists = ["added", "modified", "deleted"].map(f => detail?.[f]);
    const paths = lists.every(Array.isArray) ? lists.flat() : (Array.isArray(detail?.changed) ? detail.changed : []);
    const store = [];
    for (const p of paths) {
      if (typeof p !== "string") continue;
      const entry = inStore(p) ? placeOf(p) : null;
      if (entry?.layout === currentLayout() && this.routeEntry(entry, p)) store.push(p);
    }
    if (!store.length) return;
    this.journal.storeChanged(store);
    this.refreshStoreNow(store);
  }
  headMoved(detail) {
    if (!this.disposed && !["added", "modified", "deleted"].every(f => Array.isArray(detail?.[f]))) this.storeUnnamed();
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
    const p = this.pendingStorePaths;
    this.pendingStorePaths = null;
    return p === "all" || !p ? null : [...p];
  }
  scheduleStoreRefresh(paths = null) {
    if (this.disposed) return;
    this.queueStorePaths(paths);
    if (this.timers.has("store")) return;
    this.debounce("store", STORE_EVENT_DELAY_MS, async () => {
      if (this.refreshPromise) await this.refreshPromise.catch(() => {});
      if (!this.disposed) void this.backgroundRefresh(false, { paths: this.takeStorePaths() });
    });
  }
  refreshStoreNow(paths) {
    if (this.disposed) return;
    this.queueStorePaths(paths);
    if (this.timers.has("store") || this.storeNow) return;
    this.storeNow = (async () => {
      while (this.pendingStorePaths && !this.timers.has("store") && !this.disposed) {
        if (this.refreshPromise) await this.refreshPromise.catch(() => {});
        if (!this.disposed && !this.timers.has("store")) await this.backgroundRefresh(false, { paths: this.takeStorePaths() });
      }
    })().finally(() => { this.storeNow = null; });
  }
  scheduleTidy(delay) { this.debounce("tidy", delay, () => void this.tidyStore()); }

  registerIdentityCommands() {
    const active = (req, pred = () => true) => () => {
      const f = !this.disposed && this[req] && this.activeMarkdownFile();
      return f && pred(f) ? f : null;
    };
    const specs = [
      ["open-identity", "Open identity and collaboration status", () => { if (this.journal) this.openOverview(); }],
      ["refresh-identity", "Refresh Git identity and collaboration records", () => { if (this.journal) void this.refreshFromCommand(); }],
      ["publish-member-card", "Edit my alias", () => { if (this.journal) this.openMemberCard(); }],
      ["create-attributed-note", "Create attributed Markdown note", () => { if (this.journal) this.openNewNote(); }],
      ["show-my-reminders", "Show my reminders", () => { if (this.reminderService) void this.showMyReminders(); }],
      ["open-guide", "Open the getting started guide", () => this.guide?.open()],
      ["start-tour", "Show me around: a tour of the interface", () => this.guide?.startTour({ resume: true })],
      ["normalize-all-document-properties", "Normalize all document properties", () => { if (!this.disposed && this.extension) new (require("./maintenance").NormalizeReportModal)(this).open(); }],
      ["rebuild-caches", "Rebuild caches and clean up", () => { if (!this.disposed && this.journal) new (require("./maintenance").MaintenanceModal)(this).open(); }],
      ["text-width-wider", "Make text wider", () => this.textWidth?.step(textWidthMod().STEP)],
      ["text-width-narrower", "Make text narrower", () => this.textWidth?.step(-textWidthMod().STEP)],
      ["text-width-reset", "Reset text width", () => this.textWidth?.reset()],
      ["set-document-policy", "Set document priority and permission", f => this.openDocumentPolicy(f), active("journal", f => this.policyTarget(f))],
      ["open-access", "Owners and permissions of this note", f => this.access.openDialog(f.path), active("access")],
      ["archive-document", "Archive this document with what belongs to it", f => void this.archiveFromMenu([f]), active("journal", f => !mdMod().archivedPath(f.path, this.app))],
      [
        "restore-document", "Restore this archived document with what went with it",
        f => void this.restoreFromMenu(f),
        active("journal", f => { try { return this.referencesService()?.restorable?.(f.path) === true; } catch { return false; } }),
      ],
      ["normalize-document-properties", "Normalize document properties", f => void this.normalizeFromCommand(f), active("extension", f => this.policyTarget(f))],
    ];
    for (const [id, name, run, ok] of specs) {
      this.addCommand(ok
        ? { id, name: t(name), checkCallback: checking => { const ctx = ok(); if (!ctx) return false; if (!checking) run(ctx); return true; } }
        : { id, name: t(name), callback: run });
    }
    this.commandsRegistered = true;
  }

  startDocumentUi() {
    const { workspace, metadataCache } = this.app;
    this.registerEvent(workspace.on("editor-menu", (menu, _ed, info) => {
      if (this.policyTarget(info?.file)) menu.addItem(i => i.setTitle(t("Set priority and permission")).setIcon("flag").onClick(() => this.openDocumentPolicy(info.file)));
    }));
    this.badgeEl = this.makeStatusButton("orbit-document-priority", () => {
      const f = this.activeMarkdownFile();
      if (this.policyTarget(f)) this.openDocumentPolicy(f);
    });
    this.badgeEl.hidden = true;
    const update = () => this.renderDocumentBadge();
    for (const ev of ["active-leaf-change", "file-open", "orbit-language:changed"]) this.registerEvent(workspace.on(ev, update));
    if (typeof metadataCache?.on === "function") this.registerEvent(metadataCache.on("changed", f => { if (f === this.activeMarkdownFile()) update(); }));
    update();
  }
  activeMarkdownFile() { const f = this.app.workspace.getActiveFile?.(); return f?.extension === "md" ? f : null; }
  policyTarget(file) {
    if (this.disposed || file?.extension !== "md" || Array.isArray(file.children)) return false;
    try { this.validateNotePath(file.path); return true; } catch { return false; }
  }
  knownPolicy(p) {
    const doc = documentsMod().readDocument(this.app, p);
    return doc.state === "loading" ? NO_POLICY : { priority: doc.priority, permission: PERMISSION_LABELS[doc.permission] ? doc.permission : "team" };
  }
  renderDocumentBadge() {
    const el = this.badgeEl;
    if (!el || this.disposed) return;
    const file = this.activeMarkdownFile(), allowed = this.policyTarget(file);
    const { priority, permission } = allowed ? this.knownPolicy(file.path) : NO_POLICY;
    const restricted = permission !== "team";
    const rev = JSON.stringify([allowed && file.path, priority, permission, this.settings.language]);
    if (el.dataset.revision === rev) return;
    el.dataset.revision = rev;
    el.empty();
    el.hidden = !allowed || (priority === "none" && !restricted);
    if (el.hidden) return;
    el.dataset.priority = priority;
    if (priority !== "none") {
      span(el, "orbit-document-priority-dot", undefined, { "aria-hidden": "true" });
      span(el, "", t(PRIORITY_LABELS[priority]));
    }
    if (restricted) setIcon(span(el, "orbit-document-priority-lock", undefined, { "aria-hidden": "true" }), "lock");
    el.setAttribute("aria-label", t("Priority: {priority} · Permissions: {permission}", {
      priority: t(PRIORITY_LABELS[priority]),
      permission: t(PERMISSION_LABELS[permission]),
    }));
  }

  assertActive() { if (this.disposed || !this.journal) throw refuse(t("Orbit Identity is unavailable. Enable the plugin and try again."), "NOT_READY"); }
  getActor() { return this.disposed ? null : this.actor; }

  registerCommentsProvider(factory) {
    this.assertActive();
    const service = typeof factory === "function" ? factory(this) : null;
    if (service?.version !== 1 || PROVIDER_METHODS.some(m => typeof service[m] !== "function")) fail("The comment provider is incompatible. Update the collaboration plugins together.");
    this.assertActive();
    const prev = this.commentsService, reg = { service };
    if (prev && prev !== service) prev.dispose();
    Object.assign(this, { commentsService: service, commentsRegistration: reg });
    service.start();
    this.commentsChanged();
    return () => {
      if (this.commentsRegistration !== reg) return;
      this.commentsRegistration = null;
      this.commentsService = null;
      service.dispose();
      this.commentsChanged();
    };
  }
  commentsChanged() { this.emit("orbit-comments:changed"); this.emit("orbit-collab:changed"); }
  withJournal(op) {
    const p = this.journalQueue.then(() => { this.assertActive(); return op(); });
    this.journalQueue = p.catch(() => {});
    return p;
  }
  withStore(work) {
    const run = (this.storeClaimed ? this.journalQueue : Promise.resolve()).then(work);
    this.journalQueue = Promise.all([this.journalQueue, run.catch(() => {})]).then(() => {});
    return run;
  }

  refresh({ identity = false, journal = true, paths = null } = {}) {
    try { this.assertActive(); } catch (err) { return Promise.reject(err); }
    if (identity) this.identityRequested = true;
    if (journal) this.requestJournal(paths);
    if (this.refreshPromise) return this.refreshPromise;
    this.refreshPromise = Promise.resolve().then(async () => {
      let idErr = null, jErr = null;
      do {
        const readGit = this.identityRequested, readJournal = this.journalRequested, jPaths = this.journalPaths;
        Object.assign(this, { identityRequested: false, journalRequested: false, journalPaths: null, passJournal: readJournal, passPaths: jPaths });
        if (readGit) idErr = await this.readActor();
        this.assertActive();
        if (readJournal) {
          await this.readTeam();
          await this.readDevices();
          this.assertActive();
          try {
            await this.withJournal(() => (jPaths ? this.journal.refresh({ paths: jPaths }) : this.journal.refresh()));
            this.assertActive();
            const errs = this.journal.errors();
            if (errs.length) fail("The collaboration journal has {count} diagnostic(s). Fix the original records before writing.", { count: errs.length });
            this.journalError = "";
            this.lastChecked = new Date();
            jErr = null;
            this.journalHealthy();
          } catch (err) {
            if (this.disposed) throw err;
            this.journalError = messageOf(err);
            jErr = err;
          }
          if (this.layoutStarted) this.signalMilestone("identity:journal");
        }
        this.changed();
        if (this.layoutStarted && this.actor) void this.announceDevice();
      } while ((this.identityRequested || this.journalRequested) && !this.disposed);
      if (idErr || jErr) throw (idErr || jErr);
    }).finally(() => {
      Object.assign(this, { refreshPromise: null, passJournal: false, passPaths: null });
      if (!this.disposed) this.changed();
    });
    this.changed();
    return this.refreshPromise;
  }

  retryIdentity() {
    const failures = this.identityFailures || 0;
    this.identityFailures = failures + 1;
    this.debounce("identity", IDENTITY_RETRY_MS[Math.min(failures, IDENTITY_RETRY_MS.length - 1)], () => {
      if (this.storeMoving) this.retryIdentity();
      else void this.backgroundRefresh(true, { journal: false });
    });
  }

  requestJournal(paths) {
    const list = Array.isArray(paths) ? paths.filter(p => typeof p === "string" && p) : null;
    if (this.refreshPromise && this.passJournal && (!this.passPaths || (list && list.every(p => this.passPaths.includes(p))))) return;
    if (!list) { this.journalRequested = true; this.journalPaths = null; return; }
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
        const proj = `${this.journal.revision?.()}:${this.workspaceService.recordsRevision}:${this.getActor()}`;
        if (proj !== this.projectionKey) {
          await this.workspaceService.syncDiscussionProjections?.();
          this.projectionKey = proj;
        }
        if (this.issues?.projection) this.setIssue("projection", null);
      }
      if (journal && !this.journalError) void this.extension?.resume();
      this.backgroundError = "";
    } catch (err) {
      if (this.disposed) return;
      const msg = messageOf(err);
      if (msg !== this.backgroundError) this.logger?.warn("identity.refresh-failed", { error: msg });
      this.backgroundError = msg;
    } finally {
      this.backgroundDepth -= 1;
      if (!this.disposed) this.changed();
    }
  }

  currentRefresh() {
    if (this.refreshPromise) return this.refreshPromise;
    return !this.journalError && this.lastChecked && Date.now() - this.lastChecked.getTime() < FRESH_MS ? Promise.resolve() : this.refresh();
  }
  journalWritable() { return this.refreshPromise || (this.journalError || !this.lastChecked ? this.refresh() : Promise.resolve()); }
  async refreshFromCommand() {
    this.setIssue("action", null);
    try {
      await this.refresh({ identity: true });
      if (this.extension?.ready) await this.extension.join();
    } catch (err) {
      if (!this.disposed && !this.problems().includes(messageOf(err))) this.setIssue("action", err);
    }
  }

  journalHealthy() {
    if (this.disposed) return;
    const ws = this.workspaceService, skipped = ws?.historyStore?.problems?.size || 0, packing = ws?.packResult?.error;
    this.setIssue("history", skipped ? new Error(t("{count} task history file(s) could not be read and were skipped; they stay in the vault for review.", { count: skipped })) : null);
    this.setIssue("history-packs", packing ? new Error(t("Orbit could not pack older task history records: {error}", { error: messageOf(packing) })) : null);
    const notices = typeof this.journal.notices === "function" ? this.journal.notices() : [];
    this.setIssue("journal-notices", notices.length ? new Error([...new Set(notices.map(n => t(n.message)))].slice(0, 3).join(" ")) : null);
    if (typeof this.journal.capacity !== "function") return;
    const cap = this.journal.capacity(), now = Date.now(), fmt = v => v.toLocaleString(this.settings.language);
    this.setIssue("capacity", cap.warning ? new Error(t(CAPACITY_WARNINGS[cap.warning], { active: fmt(cap.active), limit: fmt(cap.limit) })) : null);
    if (this.compactionDue(cap, now) && !this.compacting) void this.compact().catch(() => {});
  }
  compactionDue(cap, now) {
    if (this.compactAt === undefined) this.compactAt = now + COMPACT_DELAY_MS;
    if (this.lastCompaction === undefined) return now >= this.compactAt;
    const since = now - this.lastCompaction;
    return ((this.compactionFailed || cap.active >= cap.limit * 0.8) && since >= COMPACT_RETRY_MS) || since >= COMPACT_DAILY_MS;
  }
  async compact() {
    this.assertActive();
    this.compacting = true;
    try {
      const s = await this.withJournal(() => this.journal.compact());
      this.compactionFailed = false;
      this.setIssue("compaction", null);
      return s;
    } catch (err) {
      this.compactionFailed = true;
      this.setIssue("compaction", new Error(t("Orbit could not move settled history into packs: {error}", { error: messageOf(err) })));
      throw err;
    } finally {
      this.compacting = false;
      this.lastCompaction = Date.now();
    }
  }
  thaw(spec) { return this.withJournal(() => this.journal.thaw(spec)); }

  hasUnsavedWork() {
    if (this.disposed) return false;
    return Boolean(this.storeClaimed || this.storeMoving || this.teamSaving || this.cleaning || this.references?.applying
      || this.extension?.normalizing || this.extension?.contributions?.size || this.workspaceService?.busy?.() || this._openWork?.busy);
  }

  team() { return { ...TEAM_DEFAULTS, ...this.teamState.settings }; }
  teamChanged() { this.emit("orbit-team:changed"); this.emit("orbit-collab:changed"); }
  storeReadiness(now = Date.now()) { const ta = teamAdminMod(); return ta.buildReadiness(this, ta.readsLayout2, now, { lasting: true }); }
  buildReadiness(reads, now = Date.now(), opts = {}) { return teamAdminMod().buildReadiness(this, reads, now, opts); }
  admins() { return this.disposed ? [] : [...(this.adminList || [])]; }
  adminsKnown() { return !this.disposed && Array.isArray(this.adminList); }
  isAdmin(login) { return !this.disposed && validLogin(login) && (this.adminList || []).includes(login); }
  adminReadiness() { return { ready: true, waiting: [], devices: [] }; }
  storeChanged() { this.emit("orbit-store:changed"); if (!this.disposed) this.changed(); }

  async ensureFolders(folders) {
    const adapter = this.app.vault.adapter;
    for (const f of folders) {
      if (!await adapter.exists(f)) {
        try { await adapter.mkdir(f); } catch (err) { if (!await adapter.exists(f)) throw err; }
      }
    }
  }
  localValue(name) {
    try {
      return typeof this.app.loadLocalStorage === "function"
        ? this.app.loadLocalStorage(name)
        : JSON.parse(globalThis.localStorage?.getItem(`${this.app.appId}-${name}`) || "null");
    } catch {
      return null;
    }
  }
  saveLocalValue(name, val) {
    try {
      if (typeof this.app.saveLocalStorage === "function") this.app.saveLocalStorage(name, val);
      else globalThis.localStorage?.setItem(`${this.app.appId}-${name}`, JSON.stringify(val));
    } catch {}
  }
  deviceId() {
    if (typeof this.device === "string" && UUID.test(this.device)) return this.device;
    const stored = this.localValue(DEVICE_KEY);
    if (typeof stored === "string" && UUID.test(stored)) return (this.device = stored);
    const id = require("../../orbit-core/runtime/ids").newId();
    this.saveLocalValue(DEVICE_KEY, id);
    return (this.device = id);
  }
  async recordDevice() {
    const actor = this.getActor();
    if (this.disposed || !actor || !this.layoutStarted || !this.layoutConfirmed) return;
    const device = this.deviceId(), build = this.suiteBuild();
    if (!device) return;
    const file = `${actor}--${device}.json`, p = `${place("devices")}/${file}`;
    const adapter = this.app.vault.adapter, key = `${actor}:${device}:${build}:${p}`;
    if (this.deviceAnnounced === key || (this.deviceFailed?.key === key && Date.now() < this.deviceFailed.until)) return;
    this.deviceAnnounced = key;
    try {
      mdMod().assertPhysicalPath(adapter.getBasePath?.(), p);
      if (await adapter.exists(p)) {
        let cur = null;
        try { cur = validateDevice(JSON.parse(await adapter.read(p)), file); } catch {}
        if (cur?.build === build && cur.decisionFormat === DECISION_FORMAT) {
          this.deviceFailed = null;
          this.setIssue("device", null);
          return;
        }
      }
      const record = validateDevice({ schema: 1, login: actor, device, build, decisionFormat: DECISION_FORMAT, at: new Date().toISOString() }, file);
      await this.ensureFolders([...teamAdminMod().parentFolders(place("devices")), place("devices")]);
      mdMod().assertPhysicalPath(adapter.getBasePath?.(), p);
      if (this.disposed || this.getActor() !== actor) { this.deviceAnnounced = null; return; }
      await adapter.write(p, `${JSON.stringify(record, null, 2)}\n`);
      this.deviceFailed = null;
      this.setIssue("device", null);
    } catch (err) {
      this.deviceAnnounced = null;
      this.deviceFailed = { key, until: Date.now() + DEVICE_RETRY_MS };
      this.setIssue("device", new Error(t("Orbit could not record which build this device runs: {error}", { error: messageOf(err) })));
      this.logger?.error("device.record-failed", err, { path: p });
    }
  }
  announceDevice() {
    const run = this.recordDevice();
    void run.then(() => this.configureDiagnostics()).catch(() => {});
    return run;
  }

  async withWritableJournal(work) {
    this.assertActive();
    await this.journalWritable();
    this.assertActive();
    if (!this.getActor()) fail("Configure a GitHub noreply Git email, then refresh Orbit Identity before writing.");
    try { return await work(); } finally { if (!this.disposed) this.changed(); }
  }
  tiebreak(id, choice, opts) { return this.withWritableJournal(() => this.withJournal(() => this.journal.tiebreak(id, choice, opts))); }
  flagRecord(action, kind, id, opts = {}) {
    return this.withWritableJournal(() => this.withJournal(() => this.journal[action](kind, id, opts)));
  }

  async bootstrapSync() {
    const plugins = this.app.plugins;
    if (this.syncBootstrapped || typeof plugins?.enablePluginAndSave !== "function") return;
    this.syncBootstrapped = true;
    try {
      const manifest = `${this.app.vault.configDir}/plugins/orbit-sync/manifest.json`, adapter = this.app.vault.adapter;
      if (plugins.enabledPlugins?.has?.("orbit-sync") && !plugins.plugins?.["orbit-sync"]) {
        await this.startup.when("sync:first-cycle", { waitMs: 5000, signal: this.lifetime.signal });
        if (!this.disposed && !plugins.plugins?.["orbit-sync"]) require("./sync-takeover").reportSyncNotLoaded(this);
        return;
      }
      if (plugins.enabledPlugins?.has?.("orbit-sync") || plugins.plugins?.["orbit-sync"] || !(await adapter.exists(manifest)) || !(await adapter.exists(teamAdminMod().syncFileOf(this.app)))) return;
      await plugins.loadManifests();
      if (this.disposed || !plugins.manifests?.["orbit-sync"]) return;
      if (!(await plugins.enablePluginAndSave("orbit-sync"))) fail("Obsidian did not load it.");
      this.setIssue("sync-bootstrap", null);
    } catch (err) {
      this.setIssue("sync-bootstrap", new Error(t("Orbit could not turn on Orbit Sync: {error}", { error: messageOf(err) })));
    }
  }

  lifecycleCall(read, fallback) { try { return this.disposed || !this.lifecycle ? fallback : read(); } catch { return fallback; } }
  quarantineIssue() {
    const list = typeof this.workspaceService?.quarantined === "function" ? this.workspaceService.quarantined() : [];
    this.setIssue("quarantine", list.length
      ? new Error(t("{count} note(s) could not be read for tasks and are set aside, so their tasks may be out of date: {files}", { count: list.length, files: list.slice(0, 3).map(i => i.path).join(", ") }))
      : null);
  }
  workspacePublished() {
    if (this.disposed) return;
    this.quarantineIssue();
    const p = this.workspaceService.persistenceIssue;
    this.setIssue("history-persistence", p ? new Error(t("Orbit could not save the task history on this device and tries again: {error}", { error: p })) : null);
    if (this.serviceStateKey() !== this.serviceState) this.changed();
  }
  setIssue(key, err) {
    if (this.disposed) return;
    this.issues = this.issues || {};
    const msg = err ? messageOf(err) : "";
    if ((this.issues[key] || "") === msg) return;
    if (msg) this.issues[key] = msg;
    else delete this.issues[key];
    this.changed();
  }

  async syncProjection(taskId, errKey, clear = true) {
    if (!taskId || !this.workspaceService?.syncTaskComments) return;
    try {
      await this.workspaceService.syncTaskComments(taskId);
      if (clear) this.setIssue("projection", null);
    } catch (err) {
      if (clear) {
        this.workspaceService.discussionSignature = null;
        this.projectionKey = null;
      }
      this.setIssue("projection", new Error(t(errKey, { error: messageOf(err) })));
    }
  }

  async mutate(kind, id, patch, options) {
    this.assertActive();
    if (kind === "comment" && (patch.documentId || this.journal.get(kind, id)?.values.documentId)) return commentsProvider(this).mutate(id, patch, options);
    if (kind === "reaction") {
      const commentId = this.journal.get(kind, id)?.values.commentId || patch.commentId;
      if (id !== `${commentId}--${this.getActor()}` || Object.keys(patch).some(k => !["commentId", "value"].includes(k)) || (patch.commentId && patch.commentId !== commentId)) {
        fail("You can write only your own comment reaction.");
      }
      return commentsProvider(this).react(commentId, patch.value, options);
    }
    if (kind === "task" && this.workspaceService && (this.workspaceService.get(id) || !this.journal.get(kind, id))) {
      const existing = this.workspaceService.get(id);
      if (!existing && options?.expectedHeads?.length) fail("The source task disappeared. A guarded update never creates a replacement.");
      if (this.access) {
        await this.access.ready?.();
        this.assertActive();
      }
      return existing ? this.workspaceService.updateTask(id, patch, options) : this.workspaceService.createTask(patch, id);
    }
    const prev = this.journal.get(kind, id), taskId = patch.taskId || prev?.values.taskId;
    if (kind === "comment") patch = { ...patch };
    const decComment = kind === "comment" && (prev?.values.decisionId || patch.decisionId);
    if (["comment", "decision"].includes(kind) && !decComment && taskId && this.workspaceService?.get(taskId)) await this.workspaceService.pinTask(taskId);
    const guarded = { ...options, expectedHeads: options?.expectedHeads ?? prev?.heads ?? [] };
    if (decComment) {
      const { assertDecisionDiscussion } = require("../../orbit-core/collab/notification-links");
      const check = () => assertDecisionDiscussion(this.app, this.journal.get("decision", decComment));
      check();
      const before = guarded.beforeWrite;
      guarded.beforeWrite = async () => { await before?.(); check(); };
    }
    return this.withWritableJournal(async () => {
      if (kind === "member") {
        const actor = this.getActor();
        patch = this.memberPatch(id, patch);
        const bw = guarded.beforeWrite;
        guarded.beforeWrite = () => {
          if (this.getActor() !== actor) fail("Your Git identity changed. Review it and try again.");
          this.memberPatch(id, patch);
          bw?.();
        };
        if (prev && prev.values.label !== patch.label && this.extension?.ready) await this.extension.memberFolders.preflightAlias(id, patch.label, { live: false });
      }
      const res = await this.withJournal(() => this.journal.mutate(kind, id, patch, guarded));
      if (kind === "comment" && !decComment) await this.syncProjection(taskId, "The comment was saved, but its Markdown projection could not be updated: {error}");
      if (kind === "member" && this.extension?.ready) {
        this.workspaceService.schedule?.();
        if (typeof this.extension.syncFolders === "function") await this.extension.syncFolders(id);
        else { try { await this.extension.ensureMemberFolders(id); this.folderError = ""; } catch (err) { this.folderError = messageOf(err); } }
      }
      return res;
    });
  }

  purge(kind, id, options = {}) {
    return this.withWritableJournal(async () => {
      const rec = this.journal.get(kind, id);
      if (!Array.isArray(options.expectedHeads)) fail("This item changed during your action. Review it before deleting.");
      const taskId = kind === "comment" && !rec?.values.decisionId && !rec?.values.documentId ? rec?.values.taskId : "";
      const keys = await this.withJournal(() => this.journal.purge(kind, id, { ...options, expectedHeads: options.expectedHeads }));
      await this.syncProjection(taskId, "The comment was deleted, but its Markdown projection could not be updated: {error}");
      return keys;
    });
  }

  restore(receiptId) {
    return this.withWritableJournal(async () => {
      const keys = await this.withJournal(() => this.journal.restore(receiptId));
      const records = keys.map(k => this.journal.get(k.slice(0, k.indexOf("/")), k.slice(k.indexOf("/") + 1))).filter(Boolean);
      for (const taskId of new Set(records.filter(r => r.kind === "comment" && r.values.taskId).map(r => r.values.taskId))) {
        await this.syncProjection(taskId, "The comment was restored, but its Markdown projection could not be updated: {error}", false);
      }
      const pending = [];
      if (await this.app.vault.adapter.exists(place("decisions"))) {
        for (const r of records.filter(r => r.kind === "decision")) {
          if (r.values?.documentId || isReviewDecision(r.values) || String(r.values?.rationale || "").startsWith("审阅 [[")) continue;
          const p = `${place("decisions")}/${r.id}.md`;
          if (!this.app.vault.getAbstractFileByPath(p)) pending.push({ id: r.id, path: p });
        }
      }
      if (pending.length) {
        const embedded = await this.embeddedDecisions(pending.map(d => d.id), new Set(pending.map(d => d.path)));
        for (const { id, path: p } of pending) {
          if (embedded.has(String(id).toLowerCase())) continue;
          try {
            await this.workspaceService.createDocument(p, `---\nworkspace: agent\n---\n\n# Decision proposal\n\n\`\`\`orbit-decision\n${JSON.stringify({ id })}\n\`\`\`\n`);
          } catch (err) {
            new Notice(t("The decision was restored, but its note could not be recreated: {error}", { error: messageOf(err) }));
          }
        }
      }
      return keys;
    });
  }

  async embeddedDecisions(ids, excludePaths = new Set()) {
    const remaining = new Set(ids.map(x => String(x || "").toLowerCase()).filter(Boolean)), found = new Set();
    if (!remaining.size) return found;
    const decApi = pluginApi(this.app, "orbit-decisions");
    if (typeof decApi?.sourceOf === "function") {
      for (const id of [...remaining]) {
        const src = decApi.sourceOf(id);
        if (src && !excludePaths.has(src)) { found.add(id); remaining.delete(id); }
      }
      if (!remaining.size) return found;
    }
    const readFile = f => (typeof this.app.vault.cachedRead === "function" ? this.app.vault.cachedRead(f) : this.app.vault.read(f));
    const scanFile = async file => {
      if (!file || excludePaths.has(file.path) || inStore(file.path)) return;
      const cache = this.app.metadataCache?.getFileCache?.(file);
      if (Array.isArray(cache?.sections) && !cache.sections.some(s => ["code", "callout", "blockquote", "list"].includes(s.type))) return;
      let text;
      try { text = await readFile(file); } catch { return; }
      if (typeof text !== "string") return;
      const lower = text.toLowerCase();
      if (!lower.includes("orbit-decision")) return;
      const hit = new Set([...remaining].filter(id => lower.includes(id)));
      if (!hit.size) return;
      for (const id of extractDecisionIds(text, hit)) { found.add(id); remaining.delete(id); }
    };
    const seen = new Set();
    for (const leaf of this.app.workspace?.getLeavesOfType?.("markdown") || []) {
      const f = leaf?.view?.file;
      if (f?.path && !seen.has(f.path)) {
        seen.add(f.path);
        await scanFile(f);
        if (!remaining.size) return found;
      }
    }
    const candidates = (this.app.vault.getMarkdownFiles?.() || []).filter(f => f?.path && !seen.has(f.path) && !excludePaths.has(f.path) && !inStore(f.path));
    for (let i = 0; i < candidates.length && remaining.size; i += 16) await Promise.all(candidates.slice(i, i + 16).map(scanFile));
    return found;
  }
  async decisionEmbeddedInLiveNote(id, stubPath) {
    return (await this.embeddedDecisions([id], new Set(stubPath ? [stubPath] : []))).has(String(id || "").toLowerCase());
  }

  memberPatch(id, patch) {
    if (id !== this.getActor()) fail("You can edit only your own member card.");
    const cur = this.journal.get("member", id);
    const conflictVals = rec => [...(rec?.conflicts?.aliases || []).flatMap(e => e.value), ...(rec?.conflicts?.label || []).map(e => e.value)];
    const all = [...this.getMembers(), ...this.journal.list("member").map(r => ({ id: r.id, label: r.values.label, aliases: [...(r.values.aliases || []), ...conflictVals(r)] }))];
    const label = peopleMod().validateAlias(patch.label ?? cur?.values.label, id, all);
    if (patch.aliases !== undefined && (!Array.isArray(patch.aliases) || patch.aliases.some(v => typeof v !== "string"))) fail("Historical aliases must be a list of names.");
    const historical = [...(cur?.values.aliases || []), ...conflictVals(cur), ...(cur?.values.label ? [cur.values.label] : [])];
    for (const a of patch.aliases || []) if (!historical.includes(a)) peopleMod().validateAlias(a, id, all);
    const retained = [...new Set([...(cur?.values.aliases || []), ...(patch.aliases || []), ...conflictVals(cur), ...(cur?.values.label && cur.values.label !== label ? [cur.values.label] : [])])];
    return { ...patch, label, ...(retained.length || cur?.values.aliases ? { aliases: retained } : {}) };
  }

  getMembers() { return this.memberList().map(m => ({ ...m, aliases: Array.isArray(m.aliases) ? [...m.aliases] : m.aliases })); }
  memberList() {
    const roster = this.workspaceService?.roster, j = this.journal;
    const rev = typeof j?.revision === "function" ? j.revision() : null, memo = this.membersMemo;
    if (memo && rev !== null && memo.revision === rev && memo.roster === roster) return memo.list;
    const map = new Map((roster || []).map(m => [m.id, { ...m, joined: false }]));
    for (const r of (typeof j?.list === "function" ? j.list("member") : []).filter(r => !hasConflicts(r))) {
      map.set(r.id, { ...map.get(r.id), id: r.id, label: r.values.label, aliases: [...(r.values.aliases || [])], joined: true });
    }
    const list = Object.freeze([...map.values()].sort((a, b) => a.id.localeCompare(b.id)).map(m => Object.freeze(m)));
    const key = JSON.stringify(list);
    if (key !== this.membersKey) {
      this.membersKey = key;
      this.membersCount = (this.membersCount || 0) + 1;
    }
    this.membersMemo = rev === null ? null : { revision: rev, roster, list, labels: new Map(list.map(m => [m.id, m.label])) };
    return list;
  }
  membersRevision() { this.memberList(); return this.membersCount || 0; }
  memberLabel(login) {
    const list = this.memberList();
    return (this.membersMemo?.list === list ? this.membersMemo.labels : new Map(list.map(m => [m.id, m.label]))).get(login);
  }

  async request(request) {
    try { return await routerReqMod().dispatchRequest(this, request, { commentsProvider, liveComments, topicSpec }); }
    catch (err) { throw require("../../orbit-core/runtime/request-errors").requestError(err); }
  }
  subscribe(listener) { this.listeners.add(listener); return () => this.listeners.delete(listener); }
  changed(identity = false) {
    if (this.disposed) return;
    const state = this.serviceStateKey(), prev = this.serviceState;
    this.serviceState = state;
    if (identity || state !== prev) this.emit("orbit-identity:changed");
    if (prev !== undefined && state !== prev) this.bus.publish("identity.actor", {});
    this.guarded("status", () => this.renderStatus());
    for (const fn of [...this.listeners]) this.guarded("listener", fn);
  }
  serviceStateKey() { return JSON.stringify([this.actor, ...this.problems(), this.journal.errors().length, this.adminList, this.membersRevision()]); }
  guarded(label, work) {
    try { work(); }
    catch (err) {
      const msg = messageOf(err), key = `${label}:${msg}`;
      if (this.reportedFailure !== key) {
        this.reportedFailure = key;
        this.logger?.warn("identity.listener-failed", { label, error: msg });
      }
    }
  }
  journalChanged(detail) {
    if (this.disposed) return;
    this.noteHeld();
    const keys = Array.isArray(detail?.keys) ? Object.freeze([...detail.keys]) : null;
    const places = Array.isArray(detail?.places) ? Object.freeze([...detail.places]) : null;
    this.changed();
    this.emit("orbit-collab:changed", { keys, places });
    this.bus.publish("store.records", { keys, places });
  }
  problems() {
    return [...new Set([this.identityError, this.journalError, this.settingsError, this.folderError, this.backgroundError, ...Object.values(this.issues || {})].filter(Boolean))];
  }
  async heldWithAuthors() {
    const held = this.journal.held();
    const by = await this.journal.addedBy?.([...held.files, ...held.ignored].map(e => e.path)) || {};
    const named = e => ({ ...e, addedBy: by[e.path] || "" });
    return { ...held, files: held.files.map(named), ignored: held.ignored.map(named) };
  }
  noteHeld() {
    let held = null;
    try { held = this.journal?.held?.() || null; } catch {}
    const records = held?.records?.length || 0, files = held?.files?.length || 0;
    const msg = records || files
      ? t("{records} record(s) and {files} file(s) of the shared log cannot be read on this device and are set aside; see Rebuild caches and clean up.", { records, files })
      : "";
    if (msg === this.heldNotice) return;
    this.heldNotice = msg;
    if (msg) this.logger?.info?.("journal.held-summary", { records, files, ignored: held?.ignored?.length || 0 });
    this.setIssue("journal-held", msg && this.isAdmin(this.getActor()) ? new Error(msg) : null);
  }

  renderStatus() {
    if (!this.statusEl) return;
    const diags = this.journal.errors(), problems = this.problems(), failed = problems.length > 0 || diags.length > 0;
    const pending = failed && !diags.length && problems.length === 1 && problems[0] === this.folderError && Boolean(this.extension?.memberFolders?.renaming);
    const loading = !failed && !this.actor && !this.identityAttempted, painted = loading ? this.paintedStatus : null;
    const state = pending ? "pending" : failed ? "error" : this.actor ? "ready" : loading ? "loading" : "unavailable";
    const members = this.memberList(), login = this.actor || painted?.login || null;
    const label = (this.actor ? this.memberLabel(this.actor) : painted?.label) || login;
    const text = pending ? t("Orbit · {name} · Folders pending", { name: label }) : failed ? t("Orbit · Needs attention")
      : this.actor ? t("Orbit · {name}", { name: label }) : loading ? (label ? t("Orbit · {name}", { name: label }) : t("Orbit · Reading identity…")) : t("Orbit · Set up identity");
    this.statusEl.dataset.state = state;
    const avatar = `${login || ""}:${label || ""}:${peopleMod().personColor(login, members)}`;
    if (this.statusDot.dataset.actor !== avatar) {
      this.statusDot.empty();
      peopleMod().renderPerson(this.statusDot, login, { label, members });
      this.statusDot.dataset.actor = avatar;
    }
    this.statusText.setText(text);
    const detail = failed ? [...problems, t("Open Orbit Identity to review errors and refresh.")].join(" ")
      : this.actor ? t("{name} · @{login} · Click to edit your alias.", { name: label, login: this.actor })
        : loading ? t("Orbit is reading your Git identity.") : t("Set a GitHub noreply Git email, then refresh Orbit Identity.");
    this.statusEl.setAttribute("aria-label", `${text}. ${detail}`);
    const v = this.verifiedIdentity;
    if (!v || v.login !== this.actor || !v.stamp) return;
    const model = { login: v.login, label: label || "", stamp: v.stamp, root: v.root }, key = JSON.stringify(model);
    if (key !== this.statusSnapshotKey) {
      this.statusSnapshotKey = key;
      this.statusSnapshot?.write(model);
    }
  }

  notifyError(err) {
    if (this.disposed) return;
    if (this.backgroundDepth > 0) {
      this.backgroundError = messageOf(err);
      this.changed();
      return;
    }
    new Notice(t("Orbit Identity: {error}", { error: messageOf(err) }), 9000);
  }
  async normalizeFromCommand(file) {
    try {
      this.assertActive();
      const res = await this.extension.normalizeDocument(file.path);
      if (res.skipped === "drawing") { new Notice(t("Drawings keep their own properties; nothing was changed."), 6000); return; }
      const miss = res.missing.length ? ` ${t("Still missing: {keys}", { keys: res.missing.join(", ") })}` : "";
      new Notice(`${res.changed ? t("Document properties normalized.") : t("Document properties are already in order.")}${miss}`, 6000);
    } catch (err) {
      this.notifyError(err);
    }
  }

  openModal(name, ...args) { if (!this.disposed) new (require("./dialogs")[name])(this, ...args).open(); }
  openStatus() { if (this.getActor() && !this.problems().length && !this.journal.errors().length) this.openMemberCard(); else this.openOverview(); }
  openNewNote(folder = this.settings.defaultFolder) { this.openModal("NewNoteModal", folder); }
  async showMyReminders() {
    try {
      this.assertActive();
      if (!this.reminderService.started && this.remindersReady && !this.disposed) await this.remindersReady;
      this.assertActive();
      await this.reminderService.show();
    } catch (err) {
      this.notifyError(err);
    }
  }

  trackedPath(p) {
    const ws = this.workspaceService;
    try {
      if (this.app.vault.getAbstractFileByPath(p)) return ws.allowedSource(p);
      const { inScope, safePath, within } = mdMod();
      if (!inScope(p, ws.scope) && !(safePath(p) && ws.personalPaths.has(p) && !ws.scope.excludedFolders.some(f => within(p, f)))) return false;
      this.validateNotePath(p, this.settings, { physical: false });
      return true;
    } catch {
      return false;
    }
  }
  validateNotePath(p, settings = this.settings, { physical = true } = {}) {
    if (settings === this.settings && !this.settingsTrusted) throw refuse(t("Local exclusion settings could not be read. Repair and save preferences before file operations."), "NOT_READY");
    const segs = relativeSegments(p);
    if (!/\.md$/i.test(p) || segs.some(s => s.startsWith(".") || PROTECTED_FOLDER.test(s))) throw refuse(t("Choose a Markdown (.md) path outside hidden, private, and archive folders."), "HIDDEN_PATH");
    if (!require("../../orbit-core/storage/vault-paths").safeNotePath(p)) throw refuse(t("The collaboration protocol does not allow this note path."), "HIDDEN_PATH");
    if (physical) mdMod().assertPhysicalPath(this.app.vault.adapter.getBasePath?.(), p);
    const lower = foldPath(p);
    if (settings.excludedFolders.some(f => {
      const n = foldPath(f);
      return Boolean(n) && (lower === n || lower.startsWith(`${n}/`));
    })) throw refuse(t("This path is excluded in Orbit Identity settings."), "HIDDEN_PATH");
    if (typeof this.app.metadataCache?.isUserIgnored === "function" && this.app.metadataCache.isUserIgnored(p)) throw refuse(t("This path is excluded in Obsidian settings."), "HIDDEN_PATH");
    return p;
  }

  async createAttributedNote(p, expectedActor, stillRequested = () => true) {
    this.assertActive();
    this.validateNotePath(p);
    if (this.noteCreationPending) fail("Another attributed note is being created. Wait for it to finish.");
    this.noteCreationPending = true;
    try {
      const vault = this.app.vault;
      const assertMissing = async () => {
        if (vault.getAbstractFileByPath(p) || await vault.adapter.exists(p)) {
          fail("A file or folder already exists at this path. Nothing was overwritten; choose a new path.");
        }
      };
      const alive = () => { this.assertActive(); return stillRequested(); };
      await this.refresh({ identity: true, journal: false });
      if (!alive()) return null;
      const actor = this.getActor();
      if (!actor) fail("A GitHub noreply identity is required. Refresh your identity before creating a note.");
      if (actor !== expectedActor) fail("Your Git identity changed. Review the author shown in the dialog and create again.");
      this.validateNotePath(p);
      if (this.access) { await this.access.ready?.(); this.access.assert("create", p, { actor }); }
      await assertMissing();
      const parent = p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "";
      if (parent && !(vault.getAbstractFileByPath(parent) instanceof TFolder)) fail("The destination folder must already exist. This note command does not create folders.");
      if (!alive()) return null;
      this.validateNotePath(p);
      if (this.getActor() !== actor) fail("Your Git identity changed. Review it and try again.");
      const added = require("../../orbit-core/runtime/dates").todayIso(), props = propsMod();
      let section = vaultPathsMod().agentFolderOf(p) !== null ? "agent" : this.extension?.sectionOf?.(p);
      if (section === null) {
        section = await this.waitForSplitExplorerSection(p, stillRequested);
        if (!alive()) return null;
        await assertMissing();
      }
      const payload = section === "agent" || section === null ? { added, updated: added } : { added, updated: added, ...props.pageProperties(actor) };
      return await vault.create(p, `${props.serialize(payload)}\n`);
    } finally {
      this.noteCreationPending = false;
    }
  }

  async waitForSplitExplorerSection(p, stillRequested = () => true) {
    const deadline = Date.now() + (Number.isFinite(this.splitExplorerReadyTimeoutMs) ? this.splitExplorerReadyTimeoutMs : 500);
    const read = () => this.extension?.sectionOf?.(p);
    let cur = read();
    while (cur === null && !this.disposed && stillRequested() && Date.now() < deadline) {
      await new Promise(resolve => {
        let done = false;
        const refs = [];
        const finish = () => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          for (const r of refs) this.app.workspace?.offref?.(r);
          resolve();
        };
        const timer = setTimeout(finish, 20);
        timer?.unref?.();
        if (typeof this.app.workspace?.on === "function") {
          for (const ev of ["orbit-split-view:changed", "layout-ready"]) {
            const ref = this.app.workspace.on(ev, () => { if (read() !== null) finish(); });
            if (ref) refs.push(ref);
          }
        }
      });
      cur = read();
    }
    return cur;
  }

  async savePreferences(draft) {
    this.assertActive();
    if (this.settingsSaving) fail("Settings are already being saved. Please wait.");
    const next = settingsFrom(draft);
    if (next.defaultFolder) this.validateNotePath(`${next.defaultFolder}/Untitled.md`, next);
    this.settingsSaving = true;
    try {
      await this.saveData(next);
      if (!this.disposed) this.applySettings(next);
    } catch (err) {
      this.settingsError = t("Local settings were not saved: {error}", { error: messageOf(err) });
      throw err;
    } finally {
      this.settingsSaving = false;
      this.changed();
    }
  }
  memberTaskFile(login) { return this.extension.memberFolders.taskFile(login); }
  preferences() { return { language: this.settings?.language === "en" ? "en" : "zh-CN" }; }
  applySettings(next) {
    const old = this.settings;
    Object.assign(this, { settings: next, settingsTrusted: true, settingsError: "" });
    this.setIssue("settings-sync", null);
    let identity = old.remindersEnabled !== next.remindersEnabled;
    if (old.language !== next.language) {
      if (this.commandsRegistered) this.registerIdentityCommands();
      this.emit("orbit-language:changed", next.language);
      this.emit("orbit-identity:preferences", this.preferences());
      identity = true;
    }
    if (JSON.stringify(old.excludedFolders || []) !== JSON.stringify(next.excludedFolders || [])) this.emit("orbit-reviews:changed");
    if (this.extension?.ready) this.workspaceService.schedule();
    this.textWidth?.settingsChanged();
    this.settingTab?.settingsChanged?.();
    if (identity) this.changed(true);
  }
  async onExternalSettingsChange() {
    if (this.disposed || this.settingsSaving || !this.journal) return;
    try {
      const next = settingsFrom(await this.loadData());
      if (this.disposed || this.settingsSaving || (JSON.stringify(next) === JSON.stringify(this.settings) && this.settingsTrusted)) return;
      this.applySettings(next);
    } catch (err) {
      if (!this.disposed) this.setIssue("settings-sync", new Error(t("The shared Orbit Identity settings are invalid, so this device keeps its current settings: {error}", { error: messageOf(err) })));
    }
  }

  onunload() {
    this.disposed = true;
    try { this.unregisterCapabilities?.(); } catch {}
    this.unregisterCapabilities = null;
    this.lifetime?.abort();
    for (const name of IDENTITY_MILESTONES) this.unloadStep("milestones", () => this.startup?.reset(name));
    const logger = this.logger, sink = logger?.sink;
    const steps = [
      ["diagnostics", () => void sink?.detachHost(this).catch(() => {})],
      ["logger", () => void logger?.dispose().catch(() => {})],
      ["documents", () => void this.closeDocuments?.().catch(() => {})],
      ...DISPOSABLE_FIELDS.map(field => [field, () => this[field]?.dispose?.()]),
      ["journal", () => void this.journal?.dispose?.()?.catch?.(() => {})],
      ["intercept", () => this.lifecycleIntercept?.()],
      ["shared", () => { if (this._sharedRegistered) sharedMod().releaseSharedOwner(this.app, this); }],
      ["head", () => this.stopHead?.()],
      ["notice", () => this.syncNotice?.hide()],
    ];
    this.resolveRemindersReady?.();
    Object.assign(this, { resolveRemindersReady: null, remindersReady: null, referencesReady: null });
    for (const [k, fn] of steps) this.unloadStep(k, fn);
    Object.assign(this, {
      commentsService: null, commentsRegistration: null, lifecycleIntercept: null, references: null,
      liveLinks: null, closeDocuments: null, _sharedRegistered: false,
      stopHead: null, syncNotice: null, actor: null, api: undefined, identityRequested: false,
    });
    for (const timer of this.timers?.values?.() || []) window.clearTimeout(timer);
    this.timers?.clear();
    for (const dialog of [...(this.dialogs || [])]) this.unloadStep("dialog", () => dialog.close());
    this.listeners?.clear();
    this.statusEl?.remove();
    this.badgeEl?.remove();
    this.app.workspace.trigger("orbit-identity:changed");
    this.unloadStep("overlays", () => require("../../orbit-core/ui/floating").closeOverlays(this));
    this.unloadStep("kit-styles", () => require("../../orbit-core/ui/kit-styles-runtime").releaseKitStyles(this));
  }
  unloadStep(label, work) {
    try { work(); }
    catch (err) { try { this.logger?.warn("identity.unload-failed", { step: label, error: messageOf(err) }); } catch {} }
  }
}

for (const [name, mod, fn] of [
  ["readTeam", teamAdminMod, "readTeamState"], ["keptTieBreaker", teamAdminMod, "keptTieBreaker"],
  ["readDevices", teamAdminMod, "readDevicesState"], ["readiness", teamAdminMod, "buildReadinessSummary"],
  ["setTeam", teamAdminMod, "saveTeamPatch"], ["refreshAdmins", teamAdminMod, "refreshAdminList"],
  ["readSyncFileAdmins", teamAdminMod, "readSyncFileAdmins"], ["storeStatus", storeOpsMod, "getStoreStatus"],
  ["migrateStore", storeOpsMod, "migrateStoreLayout"], ["layoutSwitched", storeOpsMod, "onLayoutSwitched"],
  ["tidyStore", storeOpsMod, "tidyLegacyStore"], ["noteUnfinishedMove", storeOpsMod, "noteUnfinishedMove"], ["configureDiagnostics", storeOpsMod, "configureDiagnosticsSink"],
  ["writePropertyTypes", storeOpsMod, "writeMissingPropertyTypes"], ["writeCatalog", storeOpsMod, "writeStoreCatalog"],
]) {
  OrbitIdentityPlugin.prototype[name] = function (...args) { return mod()[fn](this, ...args); };
}

for (const name of ["mutate", "request", "withWritableJournal", "withJournal", "compact", "savePreferences", "createAttributedNote"]) {
  const run = OrbitIdentityPlugin.prototype[name];
  OrbitIdentityPlugin.prototype[name] = function (...args) { return workOf(this).track((async () => run.apply(this, args))()); };
}

for (const [name, modal, requireArg] of [
  ["openOverview", "IdentityOverviewModal", false], ["openMemberCard", "MemberCardModal", false],
  ["openMemberProfile", "MemberProfileModal", true], ["openDocumentPolicy", "DocumentPolicyModal", true],
]) {
  OrbitIdentityPlugin.prototype[name] = function (arg) {
    if (!requireArg || arg) this.openModal(modal, ...(requireArg ? [arg] : []));
  };
}

OrbitIdentityPlugin.settingsFrom = settingsFrom;
module.exports = OrbitIdentityPlugin;
