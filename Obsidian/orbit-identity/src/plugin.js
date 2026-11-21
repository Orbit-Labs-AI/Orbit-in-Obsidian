"use strict";

const { Plugin, Notice, TFolder, setIcon } = require("obsidian");
const { Journal, readIdentity } = require("../../orbit-core/collab/journal");
const { enhanceJournal } = require("../../orbit-collab-core/core");
const { validLogin } = require("../../orbit-core/runtime/login");
const { safeNotePath } = require("../../orbit-core/storage/vault-paths");
const { newId } = require("../../orbit-core/runtime/ids");
const { validateTeam, validateDevice, TEAM_DEFAULTS, DECISION_FORMAT } = require("../../orbit-core/collab/core-constants");
const { inStore, place, currentLayout, setLayout, layoutOf, watchLayout, inLayout } = require("../../orbit-collab-core/store-layout");
const { WorkspaceService } = require("../../orbit-collab-core/workspace");
const { todayIso: localDate } = require("../../orbit-core/runtime/dates");
const { IdentityExtension } = require("../../orbit-collab-core/identity-extension");
const { ReminderService, LATE_CATEGORIES } = require("../../orbit-collab-core/reminders");
const { ReviewService } = require("../../orbit-collab-core/review");
const { renderPerson, pickMember, pickMembers, validateAlias, personColor } = require("../../orbit-collab-core/people");
const { t, configureI18n, registerCatalogs } = require("../../orbit-core/runtime/i18n");
const { releaseKitStyles } = require("../../orbit-core/ui/kit-styles");

registerCatalogs([
  require("../../orbit-core/locales/collab/common"),
  require("../../orbit-core/locales/collab/identity"),
  require("../../orbit-core/locales/collab/storage"),
  require("../../orbit-core/locales/collab/properties"),
  require("../../orbit-core/locales/collab/reviews"),
  require("../../orbit-core/locales/collab/notify"),
  require("../../orbit-core/locales/collab/changes"),
  require("../../orbit-core/locales/collab/store"),
  require("../../orbit-core/locales/collab/board-panels"),
  require("../../orbit-core/locales/collab/board-posts"),
  require("../../orbit-core/locales/collab/decisions"),
  require("../../orbit-core/locales/collab/discussion"),
  require("../../orbit-core/locales/collab/ui-dialogs"),
]);
const { assertPhysicalPath, forgetPhysicalPaths } = require("../../orbit-collab-core/markdown");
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
const maintenance = require("./maintenance");
const { PRIORITY_LABELS, PERMISSION_LABELS, messageOf, hasConflicts, button } = require("./ui");
const { IdentityOverviewModal, MemberCardModal, NewNoteModal, MemberProfileModal, DocumentPolicyModal } = require("./dialogs");
const { IdentitySettingsTab } = require("./settings-tab");
const { AccessHost } = require("./access");
const { GuideService } = require("./guide");
const { restoreObsidianGit } = require("./sync-takeover");
const { readsLayout2, isSyncFile, readTeamState, keptTieBreaker, readDevicesState, buildReadinessSummary, saveTeamPatch, buildReadiness, refreshAdminList, readSyncFileAdmins } = require("./team-admin");
const { getStoreStatus, migrateStoreLayout, onLayoutSwitched, tidyLegacyStore, configureDiagnosticsSink, writeMissingPropertyTypes, writeStoreCatalog } = require("./store-ops");
const { dispatchRequest } = require("./request-router");

// Store changes (a pull, another plugin's write) refresh at once through vault events (0.1.0); the poll is a fallback for
// what Obsidian does not index (the legacy .orbit-collab folder) and stops while the window is hidden. Before 0.1.0 the
// journal, team and device files were listed every 5 s whether anything changed or not.
const POLL_MS = 60000, STORE_EVENT_DELAY_MS = 400, FRESH_MS = 2000;
// Settled history moves into packs once per session, about two minutes after the first refresh without diagnostics;
// again under pressure (80 % of the active limit) or after a failed pass, at most hourly.
const COMPACT_DELAY_MS = 120000, COMPACT_RETRY_MS = 3600000;
const CAPACITY_WARNINGS = Object.freeze({
  near: "The shared log is filling up: {active} of {limit} active entries. Resolve finished threads and close old decisions; Orbit then moves settled history into packs.",
  full: "The shared log has reached 50,000 active entries. Resolve finished threads, close old decisions, or delete what you no longer need; Orbit then moves settled history into packs. If this keeps happening, look for a tool writing in a loop.",
  files: "The journal folder holds more than 100,000 files. Orbit keeps working, but loading slows down; resolve finished threads and close old decisions so settled history can move into packs.",
});
// This device's readiness record names its build: the manifest version plus this constant. Bump it with every release,
// so each device announces a new build once. A development build installed between releases ends in "-dev", so device
// records tell it apart from the release whose versions it still carries.
const BUILD = "2026.11.22-dev.11";
// The random ID of this device, per vault, in Obsidian's local storage: never in data.json (written only by Save in the
// settings), Git or sync, so two devices never share it.
const DEVICE_KEY = "orbit-identity-device";
// A device record that could not be written is tried again this much later in the same place, or at once in another.
const DEVICE_RETRY_MS = 300000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
// Only the selector fields of journal.cold and journal.thaw reach the journal, which validates them.
function topicSpec(args) {
  const spec = {};
  for (const key of ["keys", "kind", "path", "review", "hidden"]) if (args[key] !== undefined) spec[key] = args[key];
  return spec;
}
function parentFolders(path) { const parts = path.split("/").slice(0, -1); return parts.map((_, index) => parts.slice(0, index + 1).join("/")); }
const DEFAULT_SETTINGS = Object.freeze({
  enableFolderAttribution: false,
  autoAttributeNewNotes: true,
  remindersEnabled: true,
  defaultFolder: "",
  excludedFolders: [],
  language: "zh-CN",
  // Where new member folders are created (0.1.0, team settings): the member root, and the weekly folder's pattern with
  // {member} (the member folder) or {name} ("<alias> (@<login>)"). Existing folders are found by their bindings.
  memberRoot: DEFAULT_LAYOUT.memberRoot,
  weeklyFolder: DEFAULT_LAYOUT.weeklyFolder,
  // Text width (orbit-collab-core/text-width.js): the status-bar slider, the team default and the slider's length.
  ...textWidth.DEFAULTS,
  // The vault page that the first-run guide's "Full guide" opens (team setting, 0.1.0); empty for none.
  guidePage: "",
});
const PROTECTED_FOLDER = /^(?:private|archive|archives|archived|私有|私人|归档)$/i;
// Orbit Comments owns the comment service and registers it here; Identity keeps only the provider slot.
const COMMENTS_REQUIRED = "Enable Orbit Comments to use comments.";
const PROVIDER_INVALID = "The comment provider is incompatible. Update the collaboration plugins together.";
const PROVIDER_METHODS = Object.freeze(["start", "dispose", "sourceFor", "location", "documents", "refresh", "query", "capture", "revision",
  "add", "edit", "resolve", "reattach", "react", "reactions", "open", "canWrite", "archived", "mutate"]);
const liveComments = plugin => plugin.commentsService && !plugin.commentsService.disposed ? plugin.commentsService : null;
// Comment writes and comment.* requests need the registered service; reading comment records does not.
function commentsProvider(plugin) {
  const service = liveComments(plugin);
  if (!service) throw new Error(t(COMMENTS_REQUIRED));
  return service;
}


function relativeSegments(path, allowEmpty = false) {
  if (allowEmpty && path === "") return [];
  if (typeof path !== "string" || !path || path.length > 1024 || path !== path.trim()
    || /[\\:*?"<>|\u0000-\u001f\u007f]/.test(path)) {
    throw new Error(t("Use a vault-relative path with ordinary folder and file names, separated by /."));
  }
  const segments = path.split("/");
  if (segments.some((part) => !part || part === "." || part === ".." || part !== part.trim() || part.endsWith("."))) {
    throw new Error(t("Empty segments, traversal, and leading or trailing spaces or dots are not allowed."));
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
    // A guide page that is not a vault path is ignored, never a reason to refuse the settings.
    guidePage: settings.guidePage && /\.md$/i.test(settings.guidePage) && (() => { try { relativeSegments(settings.guidePage); return true; } catch { return false; } })() ? settings.guidePage : "",
    // An invalid layout falls back to the default rather than refusing the settings.
    ...memberLayoutOf(settings),
  };
}


class OrbitIdentityPlugin extends Plugin {
  async onload() {
    this.disposed = false;
    // The changes view (a tab) is shared by the plugins that bundle changes.js: whichever loads first registers it.
    require("../../orbit-collab-core/changes").registerChangesView(this);
    // Structured diagnostics (diagnostics.js): one sink per app for every suite plugin; Identity gives it the writer.
    this.logger = createLogger(this.app, { plugin: this.manifest?.id || "orbit-identity", build: this.suiteBuild() }); useGitLogger(this.logger);
    const loadSpan = this.logger.span("plugin.load");
    // layoutStarted: Obsidian's layout is ready. layoutConfirmed: the store's layout has also been read from the disk, so
    // place() names the store that the vault has (at load it follows Obsidian's index, which may not list it yet).
    this.layoutStarted = false; this.layoutConfirmed = false;
    this.actor = null;
    this.identityError = "";
    this.journalError = "";
    this.settingsError = "";
    this.lastChecked = null;
    this.refreshPromise = null;
    this.identityRequested = false;
    this.journalQueue = Promise.resolve();
    this.listeners = new Set();
    this.dialogs = new Set();
    this.issues = {};
    // Admins first, before anything checks a permission: this bundle's guards (permissions.js) ask this plugin.
    this.adminList = []; this.syncFileAdmins = null;
    configurePermissions({ isAdmin: login => this.isAdmin(login) });
    // The device ID first, before anything awaits: account state (Notify, reminders, Sync's layout) keys its files by it,
    // and the shared deviceIdOf() reads the same local-storage value while this API is not published yet.
    this.device = null;
    try { this.deviceId(); } catch { /* Local storage unavailable: deviceId() stays null and nothing per device is written. */ }
    this.settings = settingsFrom(null);
    configureI18n(() => this.settings.language);
    this.settingsTrusted = false;
    try {
      this.settings = settingsFrom(await this.loadData());
      this.settingsTrusted = true;
    } catch (error) {
      this.settingsError = messageOf(error);
    }
    if (this.disposed) return;

    // Every store path resolves by the vault's layout; collaboration/store.json switches it (the move here, or a pull).
    // Obsidian's index gives it now without touching the disk; the watcher confirms it from the disk at layout-ready
    // (nothing is written before then) and switches if the two differ.
    this.storeMoving = false; this.storeState = { phase: "", done: 0, total: 0, result: null, error: "" };
    setLayout(layoutOf(this.app));
    this.workspaceService = new WorkspaceService(this);
    this.commentsService = null;
    this.extension = new IdentityExtension(this);
    // Team settings (team.json, defaults while it is missing or invalid) and the devices' readiness records, each cached
    // by the file's stat in Obsidian's index.
    this.teamState = { settings: { ...TEAM_DEFAULTS }, stat: null, problem: "" };
    this.devices = new Map();
    this.journal = new Journal({
      adapter: this.app.vault.adapter,
      // The device-local journal cache lives in Identity's plugin folder (core.js cacheDir).
      configDir: this.app.vault.configDir,
      logger: this.logger,
      team: () => this.team(),
      // Obsidian's file index tells whether a journal file changed, so a refresh reads only new or changed files.
      fileStat: path => this.app.vault.getAbstractFileByPath(path)?.stat,
      externalTask: id => this.workspaceService.get(id),
      // Without a registered provider no document source is proven, so document comment writes fail closed.
      // A thread whose document is gone may still be resolved, reopened or deleted by its owner or an admin: the provider
      // then vouches for the thread itself (journalSource), never for the missing page.
      externalDocument: (values, id) => { const service = liveComments(this); return (typeof service?.journalSource === "function" ? service.journalSource(values, id) : service?.sourceFor(values, id)) || null; },
      actor: () => this.getActor(),
      // Admins write into others' records in the owner's name, with an admin receipt naming them.
      isAdmin: login => this.isAdmin(login),
      onChange: () => {
        if (this.disposed) return;
        this.changed();
        this.app.workspace.trigger("orbit-collab:changed");
      },
    });
    enhanceJournal(this.journal);
    this.reminderService = new ReminderService(this);
    this.remindersReady = null;
    this.resolveRemindersReady = null;
    if (typeof this.app?.workspace?.layoutReady === "boolean") {
      this.remindersReady = new Promise(resolve => { this.resolveRemindersReady = resolve; });
    }
    // Folder owners and edit permissions (access.js) and the first-run guide (guide.js) start after Identity's start.
    this.access = new AccessHost(this);
    this.guide = new GuideService(this);
    this.reviewService = new ReviewService(this);
    // Where renamed documents went (Git renames and this session's renames): relations resolve old paths through it.
    this.moves = new PathMoves({ app: this.app, actor: () => this.getActor(), onChange: () => { if (!this.disposed) this.app.workspace.trigger("orbit-moves:changed"); } });
    // What became of documents (live, moved, archived, deleted on the shared branch), from the same Git reads as the
    // moves; deletions, restorations and inferred moves are recorded in the store's documents place.
    this.lifecycle = new DocumentLifecycle({
      app: this.app, moves: this.moves,
      tracked: path => { try { return this.workspaceService.allowedSource(path); } catch { return false; } },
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
      list: (kind) => { this.assertActive(); return kind === "task" ? [...this.workspaceService.list(), ...this.journal.list(kind).filter(r => !this.workspaceService.get(r.id))] : this.journal.list(kind); },
      get: (kind, id) => { this.assertActive(); return (kind === "task" && this.workspaceService.get(id)) || this.journal.get(kind, id); },
      // Changes whenever list() or get() of a journal kind (every kind but task) could return something else: a new
      // projection, or other admins (who annotate copies). Views that list the same kind many times per redraw reuse one
      // listing while it holds.
      journalRevision: () => { this.assertActive(); return `${this.journal.revision()}:${this.admins().join(",")}`; },
      getMembers: () => this.getMembers(),
      // Alias-first person chip with the shared roster color.
      renderPerson: (parent, login, options) => { const members = this.getMembers(); return renderPerson(parent, login, { label: members.find(m => m.id === login)?.label, members, ...options }); },
      // Roster-assigned hue for --orbit-person-hue, identical to avatars and mention pills.
      personColor: login => personColor(login, this.getMembers()),
      openMember: login => this.extension?.openMember(login),
      pickMember: (choose, allowEmpty = false) => pickMember(this.app, choose, allowEmpty),
      pickMembers: (initial, choose) => pickMembers(this.app, initial, choose),
      workspace: this.workspaceService,
      registerCommentsProvider: factory => this.registerCommentsProvider(factory),
      request: request => this.request(request),
      mutate: (kind, id, patch, options = { resolve: false }) => this.mutate(kind, id, patch, options),
      // Deletes your own comment thread or decision (with its ballots and discussion; an admin also others')
      // from every view; returns the hidden "kind/id" keys. Events stay in the vault: hidden(kind, id).receipt names the deletion, restore(receipt)
      // undoes it, receipts() lists them.
      purge: (kind, id, options) => this.purge(kind, id, options),
      hidden: (kind, id) => { this.assertActive(); return this.journal.hidden(kind, id); },
      receipts: () => { this.assertActive(); return this.journal.receiptList(); },
      restore: receiptId => this.restore(receiptId),
      // Archive your own decision (an admin also others'): read-only with its votes and discussion, listed apart
      // (record.archived). Restoring an archived decision and undoing a deletion follow the same rule.
      archive: (kind, id, options) => this.flagRecord("archive", kind, id, options),
      unarchive: (kind, id) => this.flagRecord("unarchive", kind, id),
      errors: () => { this.assertActive(); return this.journal.errors(); },
      // Storage tiers: settled history waits in packs until something needs it. isCold names a packed record that is
      // not loaded yet (get() then loads it in the background), coldTopics lists packed topics without content, thaw
      // loads them for this session, and capacity reports active entries against the limit.
      isCold: (kind, id) => { this.assertActive(); return this.journal.isCold(kind, id); },
      coldTopics: spec => { this.assertActive(); return this.journal.coldTopics(spec); },
      thaw: spec => this.thaw(spec),
      capacity: () => { this.assertActive(); return this.journal.capacity(); },
      // The packed copy of an event (or null): the Git activity feed skips event files written back from a pack.
      packedEvent: (id, key, batch) => { this.assertActive(); return this.journal.packedEvent(id, key, batch); },
      // Team settings ({tieBreaker, decisionFormat, decisionFormatBy, decisionFormatAt}; defaults while team.json is
      // missing or invalid), their writer, which members run a build that reads decision format 2, and the tie-breaker's
      // choice for a tied vote (format 2).
      team: () => this.team(),
      setTeam: patch => this.setTeam(patch),
      readiness: () => { this.assertActive(); return this.readiness(); },
      // The team's admins (its maintainers, sorted logins) and whether a login (by default the current actor) is one.
      // adminReadiness() stays for callers of 0.0.9 and always answers { ready: true, waiting: [], devices: [] }: admin
      // changes go out in a form every build reads. Never throw; "orbit-identity:changed" fires on a change.
      admins: () => this.admins(),
      isAdmin: login => this.isAdmin(login === undefined ? this.getActor() : login),
      adminReadiness: () => this.adminReadiness(),
      // This device's ID as written in its readiness record (null when local storage cannot keep one). Available as soon
      // as the API exists (it is created at the start of onload) and stable for the session.
      deviceId: () => this.disposed ? null : this.deviceId(),
      // The suite build this device runs, "<version>+<BUILD>", as its device record names it (0.1.0).
      build: this.suiteBuild(),
      // The suite's preferences that other plugins follow ({language}); "orbit-identity:preferences" fires when they change.
      preferences: () => this.preferences(),
      tiebreak: (id, choice) => this.tiebreak(id, choice),
      // Renamed documents: resolve(path, {since}) is where the document that was at `path` lives now (itself while it
      // exists, null when gone), history(path) the moves that led to `path`, oldest first; "orbit-moves:changed" fires
      // when moves arrive. Derived from Git and this session; read-only.
      moves: Object.freeze({ version: 1, resolve: (path, options) => this.moves.resolve(path, options), history: path => this.moves.history(path), list: () => this.moves.list() }),
      // Document lifecycles: status(path) → { state: live|moved|archived|deleted|unknown, path, from, at, by, commit },
      // history(path) → [{ event: created|moved|archived|deleted|restored, path, to?, at, by, commit }] oldest first, and
      // deletedPaths(). Synchronous, cached and never throwing; "orbit-identity:lifecycle" fires when a status changes.
      documentLifecycle: Object.freeze({ version: 1, status: path => this.lifecycleCall(() => this.lifecycle.status(path), { state: "unknown", path, from: path, at: null, by: null, commit: null }),
        history: path => this.lifecycleCall(() => this.lifecycle.history(path), []), deletedPaths: () => this.lifecycleCall(() => this.lifecycle.deletedPaths(), []) }),
      // The document property model (order, types, kinds, legacy keys): see orbit-collab-core/properties.js. From
      // 0.1.0-dev.5 also `version`, `order` (ORDER) and plan(text, { path }): the canonical form of a note's text by its
      // path's section and kind, or the text as it is for a path the canonical writer leaves alone (meant for Orbit
      // Sync; its 0.1.0-dev.5 build does not call it yet, so nothing is normalized at commit time).
      properties: Object.freeze({ ...properties, version: 1, order: properties.ORDER,
        plan: (text, options = {}) => this.extension.planText(typeof text === "string" ? text : "", options?.path) }),
    };
    // The current CommentsService that Orbit Comments registered, or null while that plugin is absent.
    Object.defineProperty(api, "comments", { enumerable: true, get: () => this.disposed ? null : liveComments(this) });
    // Review of agent pages: list, get, transition(path, to, {expected}) and timeline(path); see review.js.
    const reviews = Object.freeze({ version: 1, list: () => this.reviewService.list(), get: path => this.reviewService.get(path),
      transition: (path, to, options) => this.reviewService.transition(path, to, options), timeline: path => this.reviewService.timeline(path),
      ensureDecision: path => this.reviewService.ensureDecision(path), request: path => this.reviewService.request(path) });
    Object.defineProperty(api, "reviews", { enumerable: true, get: () => this.disposed ? null : reviews });
    // Folder owners and edit permissions (0.1.0): can(action, path, { actor, to }) → { ok, reason, owners, enforced } for
    // edit, create, rename, move, delete and manage; "orbit-access:changed" fires when the rules, the admins or the actor
    // change. set, remove and setEnforce are for maintainers. A guard in the interface, not access control.
    const accessApi = Object.freeze({ version: 1,
      can: (action, path, options = {}) => this.access.can(action, path, { actor: options?.actor, to: options?.to }),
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

    // Text width: this device's width applies now; per-note widths follow the open notes from layout-ready.
    this.textWidth = new textWidth.TextWidth(this);
    this.textWidth.load();

    this.settingTab = new IdentitySettingsTab(this.app, this);
    this.addSettingTab(this.settingTab);
    this.registerIdentityCommands();

    // Keep the explicit shortcut alongside provenance-gated native creation.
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
    const hidden = () => { try { return window.document?.hidden === true; } catch { return false; } };
    this.pollInterval = window.setInterval(() => { if (!hidden()) void this.backgroundRefresh(false); }, POLL_MS);
    this.registerInterval(this.pollInterval);
    // A window focus re-reads the Git identity only: store changes arrive through vault and head events (0.1.0-dev.5).
    this.registerDomEvent(window, "focus", () => { void this.backgroundRefresh(true, { journal: false }); });
    // Back from hidden: catch up once (the poll and the head watchers paused meanwhile).
    if (window.document) this.registerDomEvent(window.document, "visibilitychange", () => { if (!hidden()) this.scheduleStoreRefresh(); });
    this.changed(true);
    this.app.workspace.onLayoutReady(() => {
      if (this.disposed || this.layoutStarted) return;
      this.layoutStarted = true;
      if (!this.remindersReady && !this.reminderService?.started) {
        this.remindersReady = new Promise(resolve => { this.resolveRemindersReady = resolve; });
      }
      // Physical path checks are reused for a moment (markdown.js); a file or folder that appears, goes or moves is
      // checked again at once. Registered before Identity's other vault hooks, so they see fresh results.
      for (const name of ["create", "delete", "rename"]) this.registerEvent(this.app.vault.on(name, () => forgetPhysicalPaths()));
      // Orbit Sync's role or policy changed: an open settings tab shows whether the team manages these settings.
      this.registerEvent(this.app.workspace.on("orbit-sync:team-settings", () => { this.settingTab?.settingsChanged?.(); void this.refreshAdmins(); }));
      this.watchAdmins();
      this.watchStore();
      // Notes the workspace could not parse are set aside; one status issue names them, so a member learns why their
      // tasks are stale.
      this.registerEvent(this.app.workspace.on("orbit-workspace:changed", () => this.quarantineIssue()));
      this.startDocumentUi();
      this.textWidth?.start();
      this.watchTeamFiles();
      // Vault hooks wait for layout readiness; the first check reads the layout from the disk (a switch that happened
      // meanwhile included) before anything writes to the store.
      const layoutChecked = watchLayout(this, layout => this.layoutSwitched(layout))();
      this.watchLegacyStore();
      void this.bootstrapSync();
      // Run independent startup services concurrently so AccessHost, PathMoves, Device announcement, Lifecycle,
      // and IdentityExtension do not serialize in a waterfall (PERF-02).
      void layoutChecked.then(() => { this.layoutConfirmed = true; }).then(() => Promise.allSettled([
        this.announceDevice(),
        this.moves.start().catch(() => { /* Relations keep their recorded paths until Git can be read. */ }),
        Promise.resolve().then(() => this.lifecycle?.start()).catch(() => { /* Lifecycles stay unknown until the store can be read. */ }),
        Promise.resolve().then(() => { if (!this.disposed) this.access.start(); }).catch(error => this.logger?.warn("access.start-failed", { error: messageOf(error) })),
        this.extension.start().then(async () => {
          if (this.disposed) return;
          this.setIssue("startup", null);
          await this.reminderService.start();
          if (this.disposed) { this.reminderService.dispose(); return; }
          this.guide.start();
        }).catch(error => this.setIssue("startup", error)).finally(() => {
          this.resolveRemindersReady?.();
          this.resolveRemindersReady = null;
        }),
      ])).finally(() => {
        this.resolveRemindersReady?.();
        this.resolveRemindersReady = null;
      });
      this.app.workspace.trigger("orbit-identity:loaded");
    });
    // The Git identity now; the first journal load waits for layout-ready (Identity's start), when Obsidian's index
    // knows the store's files, so it neither misses team.json nor reads every event twice.
    void this.backgroundRefresh(true, { journal: false });
    // Orbit Comments (re)registers its provider on this event, also when it loaded before Identity.
    this.app.workspace.trigger("orbit-identity:loaded");
    loadSpan.end();
  }

  suiteBuild() { return `${this.manifest?.version || "0.0.0"}+${BUILD}`; }

  // A file of the store (either layout) created, changed, removed or renamed: one refresh shortly after, for all of them.
  watchStore() {
    const relevant = path => typeof path === "string" && inStore(path) && !path.endsWith(".md");
    const changed = (file, oldPath) => { if (relevant(file?.path) || relevant(oldPath)) this.scheduleStoreRefresh(); };
    for (const name of ["create", "modify", "delete", "rename"]) this.registerEvent(this.app.vault.on(name, changed));
    // A pull, merge or commit moves the Git head: the shared head watcher (git-history.js, one poller per vault for every
    // plugin) refreshes too, whatever Obsidian's file events say.
    const root = this.app.vault.adapter?.getBasePath?.();
    if (typeof root === "string" && root) {
      try { this.stopHead = watchHead({ root, onChange: () => this.scheduleStoreRefresh() }); } catch { /* Vault events and the poll remain. */ }
    }
  }
  // The first event of a burst starts the timer and later ones join it (a steady trickle of writes must not hold the
  // refresh back); events that arrive while a refresh runs start the next one after it. (Until 0.1.0-dev.5 a second
  // method named storeChanged replaced this one, so store events refreshed nothing before the next poll.)
  scheduleStoreRefresh() {
    if (this.disposed || this.storeTimer) return;
    this.storeTimer = window.setTimeout(async () => {
      this.storeTimer = null;
      // A refresh in flight may have listed the folder before these files arrived: the next one starts after it.
      if (this.refreshPromise) await this.refreshPromise.catch(() => {});
      if (!this.disposed) void this.backgroundRefresh(false);
    }, STORE_EVENT_DELAY_MS);
  }

  registerIdentityCommands() {
    this.addCommand({ id: "open-identity", name: t("Open identity and collaboration status"), callback: () => this.openOverview() });
    this.addCommand({ id: "refresh-identity", name: t("Refresh Git identity and collaboration records"), callback: () => { void this.refreshFromCommand(); } });
    this.addCommand({ id: "publish-member-card", name: t("Edit my alias"), callback: () => this.openMemberCard() });
    this.addCommand({ id: "create-attributed-note", name: t("Create attributed Markdown note"), callback: () => this.openNewNote() });
    this.addCommand({ id: "show-my-reminders", name: t("Show my reminders"), callback: () => { void this.showMyReminders(); } });
    this.addCommand({ id: "set-document-policy", name: t("Set document priority and permission"), checkCallback: (checking) => {
      const file = this.activeMarkdownFile();
      if (!this.policyTarget(file)) return false;
      if (!checking) this.openDocumentPolicy(file);
      return true;
    } });
    this.addCommand({ id: "open-guide", name: t("Open the getting started guide"), callback: () => this.guide?.open() });
    this.addCommand({ id: "open-access", name: t("Owners and permissions of this note"), checkCallback: checking => {
      const file = this.activeMarkdownFile();
      if (!file || this.disposed) return false;
      if (!checking) this.access.openDialog(file.path);
      return true;
    } });
    this.addCommand({ id: "normalize-all-document-properties", name: t("Normalize all document properties"), callback: () => { if (!this.disposed) new maintenance.NormalizeReportModal(this).open(); } });
    this.addCommand({ id: "rebuild-caches", name: t("Rebuild caches and clean up"), callback: () => { if (!this.disposed) new maintenance.MaintenanceModal(this).open(); } });
    this.addCommand({ id: "normalize-document-properties", name: t("Normalize document properties"), checkCallback: (checking) => {
      const file = this.activeMarkdownFile();
      if (!this.policyTarget(file) || !this.extension) return false;
      if (!checking) void this.normalizeFromCommand(file);
      return true;
    } });
    // Text width of this device (0–100), in steps of 5.
    this.addCommand({ id: "text-width-wider", name: t("Make text wider"), callback: () => this.textWidth?.step(textWidth.STEP) });
    this.addCommand({ id: "text-width-narrower", name: t("Make text narrower"), callback: () => this.textWidth?.step(-textWidth.STEP) });
    this.addCommand({ id: "text-width-reset", name: t("Reset text width"), callback: () => this.textWidth?.reset() });
    this.commandsRegistered = true;
  }

  // Document labelling surfaces: editor menu and a status-bar priority badge for the active note.
  startDocumentUi() {
    this.registerEvent(this.app.workspace.on("editor-menu", (menu, editor, info) => {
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
    if (this.disposed || !this.journal) throw new Error(t("Orbit Identity is unavailable. Enable the plugin and try again."));
  }

  getActor() {
    return this.disposed ? null : this.actor;
  }

  // One replaceable provider slot. The factory receives this plugin as the service host; a newer registration
  // disposes the previous service, and a stale unregister never removes a newer one.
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

  // Consumers reread api.comments; the journal projection itself is unchanged.
  commentsChanged() {
    if (this.disposed) return;
    this.app.workspace.trigger("orbit-comments:changed");
    this.app.workspace.trigger("orbit-collab:changed");
  }

  withJournal(operation) {
    // Keep external polls away from the core's refresh-before-append operation.
    const pending = this.journalQueue.then(() => { this.assertActive(); return operation(); });
    this.journalQueue = pending.catch(() => {});
    return pending;
  }

  // All public/poll/focus refresh requests share one flight. A Git refresh requested
  // during a journal read gets one follow-up pass, never a concurrent journal read. `journal: false` reads the Git
  // identity only (startup before layout-ready, a window focus); a journal request that joins such a pass gets one
  // follow-up pass with the journal.
  refresh({ identity = false, journal = true } = {}) {
    try { this.assertActive(); } catch (error) { return Promise.reject(error); }
    if (identity) this.identityRequested = true;
    if (journal && !(this.refreshPromise && this.passJournal)) this.journalRequested = true;
    if (this.refreshPromise) return this.refreshPromise;
    this.refreshPromise = Promise.resolve().then(async () => {
      do {
        const readGit = this.identityRequested, readJournal = this.journalRequested;
        this.identityRequested = false; this.journalRequested = false; this.passJournal = readJournal;
        let failure = null;
        if (readGit) {
          this.identityAttempted = true;
          try {
            const adapter = this.app.vault.adapter;
            if (typeof adapter.getBasePath !== "function") throw new Error(t("A desktop filesystem vault is required to read Git identity."));
            const login = await readIdentity(adapter.getBasePath());
            this.assertActive();
            if (login !== null && (typeof login !== "string" || !validLogin(login) || login !== login.toLowerCase())) {
              throw new Error(t("Git identity did not return a valid lowercase GitHub login."));
            }
            this.actor = login;
            this.identityError = "";
          } catch (error) {
            if (this.disposed) throw error;
            this.actor = null;
            this.identityError = messageOf(error);
            failure = error;
          }
        }
        this.assertActive();
        if (readJournal) {
          // Team settings first: the journal applies them (the decision format, the tie-breaker) as it loads. Neither
          // read throws; problems become status issues.
          await this.readTeam();
          await this.readDevices();
          this.assertActive();
          try {
            await this.withJournal(() => this.journal.refresh());
            this.assertActive();
            const errors = this.journal.errors();
            if (errors.length) throw new Error(t("The collaboration journal has {count} diagnostic(s). Fix the original records before writing.", { count: errors.length }));
            this.journalError = "";
            this.lastChecked = new Date();
            this.journalHealthy();
          } catch (error) {
            if (this.disposed) throw error;
            this.journalError = messageOf(error);
            failure = failure || error;
          }
        }
        this.changed(readGit);
        if (this.layoutStarted && this.actor) void this.announceDevice();
        if (failure) throw failure;
      } while ((this.identityRequested || this.journalRequested) && !this.disposed);
    }).finally(() => {
      this.refreshPromise = null; this.passJournal = false;
      if (!this.disposed) this.changed();
    });
    this.changed();
    return this.refreshPromise;
  }

  async backgroundRefresh(identity, { journal = true } = {}) {
    // While the store moves its files come and go; the switch refreshes everything afterwards.
    if (this.storeMoving) return;
    this.backgroundDepth = (this.backgroundDepth || 0) + 1;
    try {
      const before = this.actor;
      await this.refresh({ identity, journal });
      // Lifecycle records that waited for a writable store.
      this.lifecycle?.retry();
      // A changed identity and alias changes synced from elsewhere re-check the member folders; an unchanged identity
      // (every window focus) does not walk them again.
      if (this.extension?.ready && ((identity && this.actor !== before) || this.extension.foldersStale?.())) await this.extension.join();
      if (this.extension?.ready && this.getActor()) {
        await this.workspaceService.syncDiscussionProjections?.();
        if (this.issues?.projection) this.setIssue("projection", null);
      }
      this.backgroundError = "";
    } catch (error) {
      if (this.disposed) return;
      // Periodic synchronization reports persistent state instead of toast floods; diagnostics record each new problem once.
      const message = messageOf(error);
      if (message !== this.backgroundError) this.logger?.warn("identity.refresh-failed", { error: message });
      this.backgroundError = message;
    } finally {
      this.backgroundDepth -= 1;
      if (!this.disposed) this.changed();
    }
  }

  // Before a write: the journal loads again inside the write itself (the core reads before it appends), so a healthy
  // plugin-level refresh younger than two seconds, or one in flight, is not repeated.
  currentRefresh() {
    if (this.refreshPromise) return this.refreshPromise;
    if (!this.journalError && this.lastChecked && Date.now() - this.lastChecked.getTime() < FRESH_MS) return Promise.resolve();
    return this.refresh();
  }

  // The result shows in the status bar, overview and settings state; no toast.
  async refreshFromCommand() {
    this.setIssue("action", null);
    try {
      await this.refresh({ identity: true });
      if (this.extension?.ready) await this.extension.join();
    } catch (error) {
      if (!this.disposed && !this.problems().includes(messageOf(error))) this.setIssue("action", error);
    }
  }

  // After each refresh without diagnostics: storage problems as status issues (never popups), and the journal's
  // background packing pass.
  journalHealthy() {
    if (this.disposed) return;
    // Task history files that cannot be read stay in the vault and are skipped; a failed history pack keeps its files.
    const workspace = this.workspaceService, skipped = workspace?.historyStore?.problems?.size || 0, packing = workspace?.packResult?.error;
    this.setIssue("history", skipped ? new Error(t("{count} task history file(s) could not be read and were skipped; they stay in the vault for review.", { count: skipped })) : null);
    this.setIssue("history-packs", packing ? new Error(t("Orbit could not pack older task history records: {error}", { error: messageOf(packing) })) : null);
    // Journal notices (a skipped pack file, an oversized item, packs that Git ignores) never block anything.
    const notices = typeof this.journal.notices === "function" ? this.journal.notices() : [];
    this.setIssue("journal-notices", notices.length ? new Error([...new Set(notices.map(notice => t(notice.message)))].slice(0, 3).join(" ")) : null);
    if (typeof this.journal.capacity !== "function") return;
    const capacity = this.journal.capacity(), now = Date.now(), count = value => value.toLocaleString(this.settings.language);
    this.setIssue("capacity", capacity.warning ? new Error(t(CAPACITY_WARNINGS[capacity.warning], { active: count(capacity.active), limit: count(capacity.limit) })) : null);
    if (this.compactAt === undefined) this.compactAt = now + COMPACT_DELAY_MS;
    const due = this.lastCompaction === undefined ? now >= this.compactAt
      : (this.compactionFailed || capacity.active >= capacity.limit * 0.8) && now - this.lastCompaction >= COMPACT_RETRY_MS;
    if (due && !this.compacting) void this.compact().catch(() => {});
  }

  // Moves settled history into packs now and resolves with the pass's summary; a failure stays a status issue.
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

  // Loads packed topics for this session; resolves with how many became warm.
  thaw(spec) { return this.withJournal(() => this.journal.thaw(spec)); }

  // Team settings as the journal and the plugins apply them.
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
  watchAdmins() {
    const changed = (file, oldPath) => {
      if (!isSyncFile(file?.path) && !isSyncFile(oldPath)) return;
      this.syncFileAdmins = null;
      window.clearTimeout(this.adminTimer);
      this.adminTimer = window.setTimeout(() => { void this.refreshAdmins(); }, 300);
    };
    for (const name of ["create", "modify", "delete", "rename"]) this.registerEvent(this.app.vault.on(name, changed));
    void this.refreshAdmins();
  }

  storeStatus() { return getStoreStatus(this); }

  storeChanged() {
    if (this.disposed) return;
    this.app.workspace.trigger("orbit-store:changed");
    this.changed();
  }

  migrateStore(args = {}) { return migrateStoreLayout(this, args); }
  layoutSwitched(layout) { return onLayoutSwitched(this, layout); }

  // In layout 2, legacy files that a build before 0.0.6 wrote late move into place (or go, when layout 2 has them).
  watchLegacyStore() {
    const legacy = path => typeof path === "string" && inLayout(path, 1);
    for (const name of ["create", "modify", "rename"]) this.registerEvent(this.app.vault.on(name, (file, old) => {
      if (currentLayout() === 2 && (legacy(file?.path) || legacy(old))) this.scheduleTidy(10000);
    }));
    if (currentLayout() === 2) this.scheduleTidy(30000);
  }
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

  // A value in Obsidian's local storage for this vault (never data.json, Git or sync); null when it is missing or unreadable.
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
    } catch { /* Local storage is a convenience; nothing shared depends on it. */ }
  }

  // This device's random ID, persisted locally when available and retained on the session otherwise (V2-COMP-03).
  deviceId() {
    if (typeof this.device === "string" && UUID.test(this.device)) return this.device;
    const stored = this.localValue(DEVICE_KEY);
    if (typeof stored === "string" && UUID.test(stored)) return (this.device = stored);
    const id = newId();
    this.saveLocalValue(DEVICE_KEY, id);
    this.device = id;
    return id;
  }

  // Records this device's build in devices/<login>--<device>.json when that file is missing or names another build: at
  // most once per session, login, build and place. The maintainer reads these records before switching on decision
  // format 2. It waits until the store's layout has been read from the disk: a refresh pass that ended before that named
  // the layout of Obsidian's index at load, wrote toward Agent/collaboration/devices/ and failed (0.1.0-dev.10). The
  // place is part of the key, so a switch of the layout records the device again; a failure is tried again later.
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
        try { current = validateDevice(JSON.parse(await adapter.read(path)), file); } catch { /* An unreadable record of this device is replaced. */ }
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

  // Team settings and readiness records that Git or another device changed are read at once, not only at the next poll.
  watchTeamFiles() {
    const relevant = path => typeof path === "string" && (path === place("team") || path === place("devices") || path.startsWith(`${place("devices")}/`));
    const changed = (file, oldPath) => {
      if (!relevant(file?.path) && !relevant(oldPath)) return;
      window.clearTimeout(this.teamTimer);
      this.teamTimer = window.setTimeout(() => { if (!this.disposed) void this.backgroundRefresh(false); }, 300);
    };
    for (const name of ["create", "modify", "delete", "rename"]) this.registerEvent(this.app.vault.on(name, changed));
  }

  // The tie-breaker's choice for a single-choice vote tied when voting ended (decision format 2); every device then
  // computes the outcome from it (decisionState).
  async tiebreak(id, choice) {
    this.assertActive();
    await this.currentRefresh();
    this.assertActive();
    if (!this.getActor()) throw new Error(t("Configure a GitHub noreply Git email, then refresh Orbit Identity before writing."));
    try { return await this.withJournal(() => this.journal.tiebreak(id, choice)); }
    finally { if (!this.disposed) this.changed(); }
  }

  // Orbit Sync arrives through Git like every plugin build, but Obsidian turns on only the plugins it read at startup.
  // Once per session, turn it on when its files are here and it is off; from then on the shared plugin list does it.
  // Only a vault that shares its Obsidian settings (tools/obsidian/sync.json, Orbit Sync's team file) opts in, so other
  // vaults and test vaults that merely contain the build never get it.
  async bootstrapSync() {
    const plugins = this.app.plugins;
    if (this.syncBootstrapped || typeof plugins?.enablePluginAndSave !== "function") return;
    this.syncBootstrapped = true;
    try {
      const manifest = `${this.app.vault.configDir}/plugins/orbit-sync/manifest.json`, adapter = this.app.vault.adapter;
      // Turned on but not loaded (a broken build): sync has stopped; say so and offer Obsidian Git's timers back.
      if (plugins.enabledPlugins?.has?.("orbit-sync") && !plugins.plugins?.["orbit-sync"]) {
        await new Promise(resolve => window.setTimeout(resolve, 5000));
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
    // The notice's one action: the kit's primary button (ui.js button()), with the kit's loading look while it works.
    const busy = on => { action.disabled = on; action.classList.toggle("is-loading", on); if (on) action.setAttribute("aria-busy", "true"); else action.removeAttribute("aria-busy"); };
    const action = button(fragment, t("Let Obsidian Git sync"), async () => {
      busy(true);
      try {
        await restoreObsidianGit(this.app);
        this.setIssue("sync-bootstrap", new Error(t("Orbit Sync did not load; Obsidian Git syncs this device.")));
        notice.hide();
      } catch (error) {
        busy(false);
        this.setIssue("sync-bootstrap", new Error(t("Orbit could not turn on Obsidian Git's sync: {error}", { error: messageOf(error) })));
      }
    }, { primary: true, hook: "obsidian-git" });
    const notice = new Notice(fragment, 0);
  }

  // api.documentLifecycle never throws: a failure answers like an unknown document.
  lifecycleCall(read, fallback) {
    try { return this.disposed || !this.lifecycle ? fallback : read(); } catch { return fallback; }
  }

  quarantineIssue() {
    const list = typeof this.workspaceService?.quarantined === "function" ? this.workspaceService.quarantined() : [];
    this.setIssue("quarantine", list.length ? new Error(t("{count} note(s) could not be read for tasks and are set aside, so their tasks may be out of date: {files}", {
      count: list.length, files: list.slice(0, 3).map(item => item.path).join(", ") })) : null);
  }

  // Persistent, keyed status problems (startup, attribution, projections …); null clears one.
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
      if (id !== `${commentId}--${this.getActor()}` || Object.keys(patch).some(key => !["commentId", "value"].includes(key)) || (patch.commentId && patch.commentId !== commentId)) throw new Error("You can write only your own comment reaction.");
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
    await this.currentRefresh();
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
        // Only lasting blockers refuse an alias; transient rename blockers leave the folders pending.
        if (previous && previous.values.label !== patch.label && this.extension?.ready) await this.extension.memberFolders.preflightAlias(id, patch.label, { live: false });
      }
      const result = await this.withJournal(() => this.journal.mutate(kind, id, patch, guardedOptions));
      if (kind === "comment" && !decisionComment && taskId && this.workspaceService?.syncTaskComments) {
        try { await this.workspaceService.syncTaskComments(taskId); this.setIssue("projection", null); }
        catch (error) {
          // The journal append succeeded. Do not report a failed post and invite a duplicate retry;
          // the background projection sync retries and the status bar keeps the problem visible.
          this.workspaceService.discussionSignature = null;
          this.setIssue("projection", new Error(t("The comment was saved, but its Markdown projection could not be updated: {error}", { error: messageOf(error) })));
        }
      }
      if (kind === "member" && this.extension?.ready) {
        this.workspaceService.schedule?.();
        // The card is saved; folder work that cannot run yet stays pending and retries automatically.
        if (typeof this.extension.syncFolders === "function") await this.extension.syncFolders(id);
        else { try { await this.extension.ensureMemberFolders(id); this.folderError = ""; } catch (error) { this.folderError = messageOf(error); } }
      }
      return result;
    } finally {
      if (!this.disposed) this.changed();
    }
  }

  // Deletes the actor's own comment (with its replies and reactions) or decision (with its ballots and discussion) from
  // every view; the events stay for restore. Task comment projections in member task documents drop the hidden text.
  async purge(kind, id, options = {}) {
    this.assertActive();
    await this.currentRefresh();
    this.assertActive();
    if (!this.getActor()) throw new Error(t("Configure a GitHub noreply Git email, then refresh Orbit Identity before writing."));
    const record = this.journal.get(kind, id);
    // Deleting hides a whole thread, so the caller must name the revision it displayed; there is no fresh-heads fallback.
    if (!Array.isArray(options.expectedHeads)) throw new Error(t("This item changed during your action. Review it before deleting."));
    const expectedHeads = options.expectedHeads;
    // Only task threads are projected into Markdown; a thread never spans topics, so one task at most.
    const taskId = kind === "comment" && !record?.values.decisionId && !record?.values.documentId ? record?.values.taskId : "";
    try {
      const keys = await this.withJournal(() => this.journal.purge(kind, id, { ...options, expectedHeads }));
      if (taskId && this.workspaceService?.syncTaskComments) {
        try { await this.workspaceService.syncTaskComments(taskId); this.setIssue("projection", null); }
        catch (error) {
          this.workspaceService.discussionSignature = null;
          this.setIssue("projection", new Error(t("The comment was deleted, but its Markdown projection could not be updated: {error}", { error: messageOf(error) })));
        }
      }
      return keys;
    } finally {
      if (!this.disposed) this.changed();
    }
  }

  // Undoes the actor's own deletion: the records return from their kept events, task comment projections are
  // rewritten, and a restored decision gets its generated reference note back when the deletion trashed it.
  async restore(receiptId) {
    this.assertActive();
    await this.currentRefresh();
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
        // Inline document decisions and review decisions belong to live/source notes; only orphaned standalone decisions recreate a stub (S4-08).
        if (record.values?.documentId || String(record.values?.rationale || "").startsWith("审阅 [[")) continue;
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
    const idRe = new RegExp(`"id"\\s*:\\s*"${targetId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`, "i");
    const containsDecision = text => {
      // Support callouts/blockquotes (`> ```orbit-decision`), 4-space indented list blocks, and bullet-line openers.
      const normalized = String(text ?? "").replace(
        /^((?:[ \t]{0,3}>[ \t]?)*[ \t]*)(?:[-*+]|\d+[.)])[ \t]+(?=(?:`{3,}|~{3,})[ \t]*orbit-decision(?:\s|$))/gim,
        (_, prefix) => `${prefix}  `,
      );
      for (const block of fencedBlocks(normalized)) {
        if (!/^orbit-decision(?:\s|$)/i.test(String(block.info || ""))) continue;
        try { if (String(JSON.parse(block.body)?.id || "").toLowerCase() === targetId) return true; }
        catch { if (idRe.test(block.body)) return true; }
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
      } catch { /* Unreadable live note does not block restoration check. */ }
    }
    return false;
  }

  async flagRecord(action, kind, id, options = {}) {
    this.assertActive();
    await this.currentRefresh();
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

  // The roster merged with the member cards. Mention decorations, the status bar and every change ask for it, so the
  // merge is kept while the journal's revision and the registry roster stay the same; callers get fresh copies.
  getMembers() {
    const roster = this.workspaceService?.roster, revision = typeof this.journal.revision === "function" ? this.journal.revision() : null;
    const memo = this.membersMemo;
    let list = memo && revision !== null && memo.revision === revision && memo.roster === roster ? memo.list : null;
    if (!list) {
      const members = new Map((roster || []).map(member => [member.id, { ...member, joined: false }]));
      for (const record of this.journal.list("member").filter(record => !hasConflicts(record))) {
        members.set(record.id, { ...(members.get(record.id) || {}), id: record.id, label: record.values.label, aliases: [...(record.values.aliases || [])], joined: true });
      }
      list = [...members.values()].sort((a, b) => a.id.localeCompare(b.id));
      this.membersMemo = revision === null ? null : { revision, roster, list };
    }
    return list.map(member => ({ ...member, aliases: Array.isArray(member.aliases) ? [...member.aliases] : member.aliases }));
  }

  request(request) {
    return dispatchRequest(this, request, { commentsProvider, liveComments, topicSpec });
  }

  subscribe(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  changed(identity = false) {
    if (this.disposed) return;
    this.renderStatus();
    for (const listener of this.listeners) listener();
    // A failed core refresh need not emit onChange. Notify dependants when the
    // service becomes unhealthy or recovers, even if no records changed.
    // The admin list counts too: Board, Comments and Decisions enable admin actions by it.
    const serviceState = JSON.stringify([this.actor, ...this.problems(), this.journal.errors().length, this.adminList]);
    if (identity || serviceState !== this.serviceState) {
      this.serviceState = serviceState;
      this.app.workspace.trigger("orbit-identity:changed");
    }
  }

  problems() {
    return [...new Set([this.identityError, this.journalError, this.settingsError, this.folderError, this.backgroundError, ...Object.values(this.issues || {})].filter(Boolean))];
  }

  renderStatus() {
    if (!this.statusEl) return;
    const diagnostics = this.journal.errors(), problems = this.problems();
    const failed = problems.length > 0 || diagnostics.length > 0;
    // A blocked alias rename alone is pending work that retries itself, not an error.
    const pending = failed && !diagnostics.length && problems.length === 1 && problems[0] === this.folderError && !!this.extension?.memberFolders?.renaming;
    const state = pending ? "pending" : failed ? "error" : this.actor ? "ready" : "unavailable";
    const members = this.getMembers(), label = members.find(member => member.id === this.actor)?.label || this.actor;
    const text = pending ? t("Orbit · {name} · Folders pending", { name: label }) : failed ? t("Orbit · Needs attention") : this.actor ? t("Orbit · {name}", { name: label }) : t("Orbit · Set up identity");
    this.statusEl.dataset.state = state;
    const avatar = `${this.actor || ""}:${label || ""}:${personColor(this.actor, members)}`;
    if (this.statusDot.dataset.actor !== avatar) {
      this.statusDot.empty(); renderPerson(this.statusDot, this.actor, { label, members }); this.statusDot.dataset.actor = avatar;
    }
    this.statusText.setText(text);
    const detail = failed ? [...problems, t("Open Orbit Identity to review errors and refresh.")].join(" ") : this.actor
      ? t("{name} · @{login} · Click to edit your alias.", { name: label, login: this.actor }) : t("Set a GitHub noreply Git email, then refresh Orbit Identity.");
    this.statusEl.setAttribute("aria-label", `${text}. ${detail}`);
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

  openOverview() { if (!this.disposed) new IdentityOverviewModal(this).open(); }
  openMemberCard() { if (!this.disposed) new MemberCardModal(this).open(); }
  // Status-bar chip: straight to the alias field when healthy, otherwise to the diagnostics overview.
  openStatus() {
    if (this.getActor() && !this.problems().length && !this.journal.errors().length) this.openMemberCard();
    else this.openOverview();
  }
  openMemberProfile(login) { if (!this.disposed && login) new MemberProfileModal(this, login).open(); }
  openDocumentPolicy(file) { if (!this.disposed && file) new DocumentPolicyModal(this, file).open(); }
  openNewNote(folder = this.settings.defaultFolder) { if (!this.disposed) new NewNoteModal(this, folder).open(); }
  async showMyReminders() {
    try {
      this.assertActive();
      if (!this.reminderService.started && this.remindersReady && !this.disposed) await this.remindersReady;
      this.assertActive();
      await this.reminderService.show();
    } catch (error) { this.notifyError(error); }
  }

  validateNotePath(path, settings = this.settings) {
    if (settings === this.settings && !this.settingsTrusted) throw new Error(t("Local exclusion settings could not be read. Repair and save preferences before file operations."));
    const segments = relativeSegments(path);
    if (!/\.md$/i.test(path) || segments.some((segment) => segment.startsWith(".") || PROTECTED_FOLDER.test(segment))) {
      throw new Error(t("Choose a Markdown (.md) path outside hidden, private, and archive folders."));
    }
    if (!safeNotePath(path)) throw new Error(t("The collaboration protocol does not allow this note path."));
    assertPhysicalPath(this.app.vault.adapter.getBasePath?.(), path);
    const fold = text => String(text ?? "").normalize("NFC").replace(/\/+$/, "").toLowerCase();
    const lower = fold(path);
    if (settings.excludedFolders.some((folder) => { const f = fold(folder); return Boolean(f) && (lower === f || lower.startsWith(`${f}/`)); })) {
      throw new Error(t("This path is excluded in Orbit Identity settings."));
    }
    if (typeof this.app.metadataCache?.isUserIgnored === "function" && this.app.metadataCache.isUserIgnored(path)) {
      throw new Error(t("This path is excluded in Obsidian settings."));
    }
    return path;
  }

  async createAttributedNote(path, expectedActor, stillRequested = () => true) {
    this.assertActive();
    this.validateNotePath(path);
    if (this.noteCreationPending) throw new Error(t("Another attributed note is being created. Wait for it to finish."));
    this.noteCreationPending = true;
    try {
      await this.refresh({ identity: true });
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
      // Never inject Author/orbit_owner into Agent folders or while Split Explorer classification is unresolved (V2-COMP-03 / V3-29).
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
        : { added, updated: added, Author: [actor], orbit_owner: actor };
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

  // A member's task list (任务与待办.md) wherever their folder now sits: the note Orbit manages for them (orbit_kind
  // personal-tasks, orbit_member), else null.
  memberTaskFile(login) {
    if (!validLogin(login)) return null;
    for (const file of this.app.vault.getMarkdownFiles?.() || []) {
      if (file.name !== "任务与待办.md") continue;
      const fm = this.app.metadataCache?.getFileCache?.(file)?.frontmatter;
      if (fm?.orbit_kind === "personal-tasks" && fm.orbit_member === login) return file;
    }
    return null;
  }

  // The suite's preferences that other plugins follow (Orbit Split View's language).
  preferences() { return { language: this.settings?.language === "en" ? "en" : "zh-CN" }; }

  // Makes settings current: a save here, or a team change that Orbit Sync wrote into data.json.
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
    // The excluded folders decide which pages are under review: listeners of the review list ask again.
    if (JSON.stringify(old.excludedFolders || []) !== JSON.stringify(next.excludedFolders || [])) this.app.workspace.trigger("orbit-reviews:changed");
    if (this.extension?.ready) this.workspaceService.schedule();
    // Text width team settings apply at once, after a save here or from Orbit Sync (onExternalSettingsChange).
    this.textWidth?.settingsChanged();
    this.settingTab?.settingsChanged?.();
    if (identity) this.changed(true);
  }

  // Obsidian calls this when data.json changed on disk (Orbit Sync applying the team settings). The new values apply at
  // once; invalid ones keep the current settings and say so. It never throws, so a bad file cannot break startup.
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
    // Diagnostics that wait are written now through this plugin's writer, which is then taken off the shared sink.
    const logger = this.logger, sink = logger?.sink;
    if (sink) void sink.flush().catch(() => {}).finally(() => { if (sink.orbitOwner === this) { sink.orbitOwner = null; sink.configure({}); } });
    void logger?.dispose().catch(() => {});
    this.disposed = true;
    this.resolveRemindersReady?.();
    this.resolveRemindersReady = null;
    this.remindersReady = null;
    this.reminderService?.dispose();
    // The registered provider dies with its host; a later unregister() from Orbit Comments is a no-op.
    this.commentsService?.dispose();
    this.commentsService = null; this.commentsRegistration = null;
    this.extension?.dispose();
    this.access?.dispose();
    this.guide?.dispose();
    // Stops the journal's timers and writes its device cache.
    void this.journal?.dispose?.()?.catch?.(() => {});
    this.lifecycle?.dispose();
    this.moves?.dispose();
    this.actor = null;
    this.api = undefined;
    try { this.unregisterCapabilities?.(); } catch { /* Capability handle already torn down. */ }
    this.unregisterCapabilities = null;
    this.identityRequested = false;
    if (this.pollInterval !== undefined) window.clearInterval(this.pollInterval);
    if (this.storeTimer !== undefined) window.clearTimeout(this.storeTimer);
    this.stopHead?.(); this.stopHead = null;
    if (this.teamTimer !== undefined) window.clearTimeout(this.teamTimer);
    if (this.adminTimer !== undefined) window.clearTimeout(this.adminTimer);
    if (this.tidyTimer !== undefined) window.clearTimeout(this.tidyTimer);
    for (const dialog of [...(this.dialogs || [])]) dialog.close();
    this.listeners?.clear();
    this.statusEl?.remove();
    this.badgeEl?.remove();
    this.textWidth?.dispose();
    // Consumers must reacquire app.plugins.plugins["orbit-identity"]?.api.
    this.app.workspace.trigger("orbit-identity:changed");
    releaseKitStyles(this);
  }
}

module.exports = OrbitIdentityPlugin;
