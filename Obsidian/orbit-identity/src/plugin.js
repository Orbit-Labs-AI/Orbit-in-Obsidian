"use strict";

const { Plugin, PluginSettingTab, Setting, Modal, Notice, TFolder, AbstractInputSuggest, setIcon, parseYaml } = require("obsidian");
const { Journal, readIdentity, validLogin, safeNotePath, newId, validateTeam, validateDevice, TEAM_DEFAULTS, DECISION_FORMAT } = require("./core");
const { LEGACY_ROOT, rootOf, markerPath, inStore, place, currentLayout, setLayout, layoutOf, watchLayout, inLayout } = require("../../orbit-collab-core/store-layout");
const { moveStore, tidyLegacy, walk } = require("../../orbit-collab-core/store-move");
const { reloadAccountStates } = require("../../orbit-collab-core/account-state");
const { WorkspaceService, localDate } = require("../../orbit-collab-core/workspace");
const { IdentityExtension } = require("../../orbit-collab-core/identity-extension");
const { ReminderService, LATE_CATEGORIES } = require("../../orbit-collab-core/reminders");
const { ReviewService } = require("../../orbit-collab-core/review");
const { renderPerson, pickMember, pickMembers, validateAlias, mentionToken, personColor, MAX_ALIAS_LENGTH } = require("../../orbit-collab-core/people");
const { t, configureI18n } = require("../../orbit-collab-core/i18n");
const { assertPhysicalPath, forgetPhysicalPaths, splitFrontmatter, digest } = require("../../orbit-collab-core/markdown");
const { documentPolicy } = require("../../orbit-collab-core/document-metadata");
const { PRIORITIES, PERMISSIONS, canEdit, canChangePolicy, configurePermissions } = require("../../orbit-collab-core/permissions");
const { folderPaths, layoutOf: memberLayoutOf, DEFAULT_LAYOUT } = require("../../orbit-collab-core/member-folders");
const { PathMoves } = require("../../orbit-collab-core/path-moves");
const { DocumentLifecycle } = require("../../orbit-collab-core/document-lifecycle");
const properties = require("../../orbit-collab-core/properties");
const textWidth = require("../../orbit-collab-core/text-width");
const vaultPaths = require("../../orbit-collab-core/vault-paths");
const { createLogger, sinkOf, diagnosticsFile } = require("../../orbit-collab-core/diagnostics");
const { watchHead, useGitLogger } = require("../../orbit-collab-core/git-history");
const { catalogOf, catalogText } = require("../../orbit-collab-core/store-catalog");
// A device's diagnostics file stops growing at this size for the month; later records are counted, not written.
const DIAGNOSTICS_MAX_BYTES = 4 * 1048576;
const PRIORITY_LABELS = Object.freeze({ none: "None", low: "Low", medium: "Medium", high: "High", urgent: "Urgent" });
const PERMISSION_LABELS = Object.freeze({ team: "Team can edit", participants: "Participants only", owner: "Only the owner" });

// Store changes (a pull, another plugin's write) refresh at once through vault events (0.1.0); the poll is a fallback for
// what Obsidian does not index (the legacy .orbit-collab folder) and stops while the window is hidden. Before 0.1.0 the
// journal, team and device files were listed every 5 s whether anything changed or not.
const POLL_MS = 60000, STORE_EVENT_DELAY_MS = 400;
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
const BUILD = "2026.11.09-dev.4";
// The random ID of this device, per vault, in Obsidian's local storage: never in data.json (written only by Save in the
// settings), Git or sync, so two devices never share it.
const DEVICE_KEY = "orbit-identity-device";
// The last valid tie-breaker this device read from team.json, kept (device-local) while the file is invalid or mid-merge.
const TEAM_KEY = "orbit-identity-team";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const TEAM_BYTES = 16384, DEVICE_BYTES = 4096;
// Only the selector fields of journal.cold and journal.thaw reach the journal, which validates them.
function topicSpec(args) {
  const spec = {};
  for (const key of ["keys", "kind", "path", "review", "hidden"]) if (args[key] !== undefined) spec[key] = args[key];
  return spec;
}
// The folders above a store path, outermost first ("Agent", "Agent/collaboration" for a layout 1 file).
function parentFolders(path) { const parts = path.split("/").slice(0, -1); return parts.map((_, index) => parts.slice(0, index + 1).join("/")); }
// A device record's `build` is "<suite version>+<date>". Suite builds from 0.0.6 read store layout 2.
const STORE_BUILD = [0, 0, 6];
function buildAtLeast(build, minimum) {
  const parts = String(build || "").split("+")[0].split(".").map(Number);
  for (let index = 0; index < 3; index++) { if (!Number.isInteger(parts[index])) return false; if (parts[index] !== minimum[index]) return parts[index] > minimum[index]; }
  return true;
}
const readsLayout2 = build => buildAtLeast(build, STORE_BUILD);
// The team's admins are its maintainers: Orbit Sync's verified list where it manages Identity's settings, else the
// `maintainers` of Orbit Sync's team file.
// Orbit Sync's team file, <tools>/obsidian/sync.json as this vault spells the tools folder (Tools/ from TeamHub's
// 2026-11-09 restructure, tools/ before).
const SYNC_BYTES = 262144;
const syncFileOf = app => vaultPaths.teamConfigPath(vaultPaths.rootNames(app), "sync.json");
// Whether a vault path is the team file, in either spelling of the tools folder.
const isSyncFile = path => typeof path === "string" && vaultPaths.agentFolderOf(path) === "tools" && path.slice(path.indexOf("/") + 1) === `${vaultPaths.TEAM_CONFIG}/sync.json`;
const adminLogins = list => Array.isArray(list) ? [...new Set(list.filter(item => typeof item === "string").map(item => item.trim().toLowerCase()).filter(validLogin))].sort() : [];
// Orbit Sync's view of a plugin's team settings ({managed, editable, maintainers, local}), or null without Orbit Sync.
function teamSettings(app, id) {
  try { const value = app?.plugins?.plugins?.["orbit-sync"]?.api?.teamSettings?.(id); return value && typeof value === "object" ? value : null; }
  catch { return null; }
}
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

function messageOf(error) {
  if (typeof error === "string") return t(error);
  // A message key may come with its placeholder values (error.values).
  return t(error && typeof error.message === "string" ? error.message : "An unexpected error occurred.", error?.values && typeof error.values === "object" ? error.values : {});
}

function hasConflicts(record) {
  return !!record && Object.keys(record.conflicts || {}).length > 0;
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
    || !textWidth.validSettings(settings)) {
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
    // An invalid layout falls back to the default rather than refusing the settings.
    ...memberLayoutOf(settings),
  };
}

// Kit text button (.orbit-ui-btn); callers pass translated text. A dialog footer holds at most one primary action.
function button(parent, text, action, { primary = false, quiet = false, icon = "" } = {}) {
  const element = parent.createEl("button", { cls: `orbit-ui-btn${primary ? " mod-primary" : quiet ? " mod-quiet" : ""}` });
  element.type = "button";
  if (icon) { setIcon(element, icon); element.createSpan({ text }); }
  else element.setText(text);
  element.addEventListener("click", action);
  return element;
}

// Tinted kit pill for states such as "Recognized", "You" or "Not joined".
function chip(parent, text, tone = "gray", icon = "") {
  const element = parent.createSpan({ cls: "orbit-ui-chip", attr: { "data-tone": tone } });
  if (icon) setIcon(element, icon);
  element.createSpan({ text });
  return element;
}

const BANNER_ICONS = Object.freeze({ info: "info", warning: "alert-triangle", error: "alert-circle", success: "check-circle" });
// Kit status banner: what is wrong, then the fix in one muted sentence. Returns the body for extra lines.
function banner(parent, tone, message, fix = "") {
  const element = parent.createDiv({ cls: "orbit-ui-banner", attr: { "data-tone": tone } });
  setIcon(element, BANNER_ICONS[tone]);
  const body = element.createDiv({ cls: "orbit-identity-banner-body" });
  body.createDiv({ text: message });
  if (fix) body.createDiv({ cls: "orbit-identity-banner-fix", text: fix });
  return body;
}

// A member as avatar and name, with an optional note ("Owner", "You") or a remove button.
function personTag(parent, login, members, { note = "", remove = null } = {}) {
  const label = members.find(member => member.id === login)?.label || login;
  const tag = parent.createSpan({ cls: "orbit-identity-person" });
  renderPerson(tag, login, { label, members });
  tag.createSpan({ cls: "orbit-identity-person-name", text: label });
  if (note) tag.createSpan({ cls: "orbit-identity-person-note", text: note });
  if (remove) {
    const control = tag.createEl("button", { cls: "orbit-ui-icon-btn mod-small", attr: { "aria-label": t("Remove {name}", { name: label }) } });
    control.type = "button";
    setIcon(control, "x");
    control.addEventListener("click", remove);
  }
  return tag;
}

// Arrow keys move focus between the items of a list; Home and End jump to its ends.
function arrowKeys(list, selector) {
  list.addEventListener("keydown", (event) => {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    const items = [...list.querySelectorAll(selector)], index = items.indexOf(event.target);
    if (index < 0) return;
    event.preventDefault();
    const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : index + (event.key === "ArrowDown" ? 1 : -1);
    items[Math.max(0, Math.min(items.length - 1, next))].focus();
  });
}

function diagnosticText(diagnostic) {
  const message = typeof diagnostic === "string" ? diagnostic : diagnostic?.message || diagnostic?.reason || "Invalid collaboration record.";
  return `${t(message)}${typeof diagnostic?.path === "string" ? ` (${diagnostic.path})` : ""}`;
}

class OrbitIdentityPlugin extends Plugin {
  async onload() {
    this.disposed = false;
    // Structured diagnostics (diagnostics.js): one sink per app for every suite plugin; Identity gives it the writer.
    this.logger = createLogger(this.app, { plugin: this.manifest?.id || "orbit-identity", build: this.suiteBuild() }); useGitLogger(this.logger);
    const loadSpan = this.logger.span("plugin.load");
    this.layoutStarted = false;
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
    this.reminderService = new ReminderService(this);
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
      // The document property model (order, types, kinds, legacy keys): see orbit-collab-core/properties.js.
      properties,
    };
    // The current CommentsService that Orbit Comments registered, or null while that plugin is absent.
    Object.defineProperty(api, "comments", { enumerable: true, get: () => this.disposed ? null : liveComments(this) });
    // Review of agent pages: list, get, transition(path, to, {expected}) and timeline(path); see review.js.
    const reviews = Object.freeze({ version: 1, list: () => this.reviewService.list(), get: path => this.reviewService.get(path),
      transition: (path, to, options) => this.reviewService.transition(path, to, options), timeline: path => this.reviewService.timeline(path),
      ensureDecision: path => this.reviewService.ensureDecision(path) });
    Object.defineProperty(api, "reviews", { enumerable: true, get: () => this.disposed ? null : reviews });
    this.api = Object.freeze(api);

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
    this.registerDomEvent(window, "focus", () => { void this.backgroundRefresh(true); });
    // Back from hidden: catch up once (the poll and the head watchers paused meanwhile).
    if (window.document) this.registerDomEvent(window.document, "visibilitychange", () => { if (!hidden()) this.storeChanged(); });
    this.changed(true);
    this.app.workspace.onLayoutReady(() => {
      if (this.disposed || this.layoutStarted) return;
      this.layoutStarted = true;
      // Physical path checks are reused for a moment (markdown.js); a file or folder that appears, goes or moves is
      // checked again at once. Registered before Identity's other vault hooks, so they see fresh results.
      for (const name of ["create", "delete", "rename"]) this.registerEvent(this.app.vault.on(name, () => forgetPhysicalPaths()));
      // Orbit Sync's role or policy changed: an open settings tab shows whether the team manages these settings.
      this.registerEvent(this.app.workspace.on("orbit-sync:team-settings", () => { this.settingTab?.settingsChanged?.(); void this.refreshAdmins(); }));
      this.watchAdmins();
      this.watchStore();
      this.startDocumentUi();
      this.textWidth?.start();
      this.watchTeamFiles();
      // Vault hooks wait for layout readiness; the first check reads the layout from the disk (a switch that happened
      // meanwhile included) before anything writes to the store.
      const layoutChecked = watchLayout(this, layout => this.layoutSwitched(layout))();
      this.watchLegacyStore();
      void this.bootstrapSync();
      void layoutChecked.then(() => this.announceDevice());
      void this.moves.start().catch(() => { /* Relations keep their recorded paths until Git can be read. */ });
      void layoutChecked.then(() => this.lifecycle?.start()).catch(() => { /* Lifecycles stay unknown until the store can be read. */ });
      // Startup failures stay in the status bar and overview; background work never pops up.
      void layoutChecked.then(() => this.extension.start()).then(async () => {
        if (this.disposed) return;
        this.setIssue("startup", null);
        await this.reminderService.start();
        if (this.disposed) this.reminderService.dispose();
      }).catch(error => this.setIssue("startup", error));
      this.app.workspace.trigger("orbit-identity:loaded");
    });
    void this.backgroundRefresh(true);
    // Orbit Comments (re)registers its provider on this event, also when it loaded before Identity.
    this.app.workspace.trigger("orbit-identity:loaded");
    loadSpan.end();
  }

  suiteBuild() { return `${this.manifest?.version || "0.0.0"}+${BUILD}`; }

  // A file of the store (either layout) created, changed, removed or renamed: one refresh shortly after, for all of them.
  watchStore() {
    const relevant = path => typeof path === "string" && inStore(path) && !path.endsWith(".md");
    const changed = (file, oldPath) => { if (relevant(file?.path) || relevant(oldPath)) this.storeChanged(); };
    for (const name of ["create", "modify", "delete", "rename"]) this.registerEvent(this.app.vault.on(name, changed));
    // A pull, merge or commit moves the Git head: the shared head watcher (git-history.js, one poller per vault for every
    // plugin) refreshes too, whatever Obsidian's file events say.
    const root = this.app.vault.adapter?.getBasePath?.();
    if (typeof root === "string" && root) {
      try { this.stopHead = watchHead({ root, onChange: () => this.storeChanged() }); } catch { /* Vault events and the poll remain. */ }
    }
  }
  // The first event of a burst starts the timer and later ones join it (a steady trickle of writes must not hold the
  // refresh back); events that arrive while a refresh runs start the next one after it.
  storeChanged() {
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
  // during a journal read gets one follow-up pass, never a concurrent journal read.
  refresh({ identity = false } = {}) {
    try { this.assertActive(); } catch (error) { return Promise.reject(error); }
    if (identity) this.identityRequested = true;
    if (this.refreshPromise) return this.refreshPromise;
    this.refreshPromise = Promise.resolve().then(async () => {
      do {
        const readGit = this.identityRequested;
        this.identityRequested = false;
        let failure = null;
        if (readGit) {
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
        this.changed(readGit);
        if (this.layoutStarted && this.actor) void this.announceDevice();
        if (failure) throw failure;
      } while (this.identityRequested && !this.disposed);
    }).finally(() => {
      this.refreshPromise = null;
      if (!this.disposed) this.changed();
    });
    this.changed();
    return this.refreshPromise;
  }

  async backgroundRefresh(identity) {
    // While the store moves its files come and go; the switch refreshes everything afterwards.
    if (this.storeMoving) return;
    this.backgroundDepth = (this.backgroundDepth || 0) + 1;
    try {
      await this.refresh({ identity });
      // Lifecycle records that waited for a writable store.
      this.lifecycle?.retry();
      // Identity refreshes and alias changes synced from elsewhere re-check the member folders.
      if (this.extension?.ready && (identity || this.extension.foldersStale?.())) await this.extension.join();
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

  // Reads team.json when its stat in Obsidian's index changed. An invalid file (also one that resolves outside the vault,
  // or a Git conflict mid-merge) is a status issue and never blocks the journal: decision format 1 applies, and the last
  // valid tie-breaker this device read stays, so nobody else ends a tie meanwhile. A missing file means the defaults; on a
  // device that read a valid file with a tie-breaker before, it means format 1 with that tie-breaker and a status issue
  // until the file is back. A failed read keeps the last settings and is tried again on the next refresh.
  async readTeam() {
    if (this.disposed) return;
    const file = this.app.vault.getAbstractFileByPath?.(place("team")) || null, stat = file ? file.stat ? `${file.stat.size}:${file.stat.mtime}` : null : "";
    if (stat !== null && stat === this.teamState.stat) return;
    let settings = { ...TEAM_DEFAULTS }, problem = "";
    if (file) {
      try {
        if (Array.isArray(file.children) || file.stat?.size > TEAM_BYTES) throw new Error(t("Team settings must be one small JSON file."));
        assertPhysicalPath(this.app.vault.adapter.getBasePath?.(), place("team"));
        let text;
        try { text = await this.app.vault.adapter.read(place("team")); } catch { return; }
        settings = validateTeam(JSON.parse(text));
      } catch (error) { problem = messageOf(error); }
    }
    if (this.disposed) return;
    const kept = this.keptTieBreaker();
    // `problem` names an invalid file only; a missing one is not invalid, so the tie-breaker can still restore it.
    if (problem || !file) settings = { ...TEAM_DEFAULTS, tieBreaker: kept };
    else if (this.localValue(TEAM_KEY)?.tieBreaker !== settings.tieBreaker) this.saveLocalValue(TEAM_KEY, { tieBreaker: settings.tieBreaker });
    const before = JSON.stringify([this.teamState.settings, this.teamState.problem]);
    this.teamState = { settings, stat, problem };
    this.setIssue("team", problem ? new Error(settings.tieBreaker
      ? t("The team settings in {path} are invalid, so Orbit keeps the last valid tie-breaker (@{login}) and turns decision editing off until the file is repaired: {error}", { path: place("team"), login: settings.tieBreaker, error: problem })
      : t("The team settings in {path} are invalid, so Orbit uses the defaults (no tie-breaker, decision editing off): {error}", { path: place("team"), error: problem }))
      : !file && kept ? new Error(t("The team settings file {path} is missing, so Orbit keeps the last valid tie-breaker (@{login}) and turns decision editing off until the file is restored.", { path: place("team"), login: kept }))
        : null);
    if (JSON.stringify([settings, problem]) !== before) this.teamChanged();
  }
  // The last valid tie-breaker this device read from team.json ("" for none), kept in Obsidian's local storage.
  keptTieBreaker() {
    const kept = this.localValue(TEAM_KEY)?.tieBreaker;
    return typeof kept === "string" && validLogin(kept) ? kept : "";
  }

  // Reads the devices' readiness records whose stat changed; an invalid one is ignored and becomes a status issue.
  async readDevices() {
    if (this.disposed) return;
    const folder = this.app.vault.getAbstractFileByPath?.(place("devices")), seen = new Set(), problems = [];
    let changed = false;
    for (const child of Array.isArray(folder?.children) ? folder.children : []) {
      const path = child.path, name = path.slice(place("devices").length + 1);
      if (name === "README.md" || name === ".DS_Store") continue;
      seen.add(path);
      const stat = child.stat ? `${child.stat.size}:${child.stat.mtime}` : null, cached = this.devices.get(path);
      if (cached && stat !== null && cached.stat === stat) { if (cached.problem) problems.push(cached.problem); continue; }
      let record = null, problem = "";
      try {
        if (Array.isArray(child.children) || child.stat?.size > DEVICE_BYTES) throw new Error(t("A device readiness record must be one small JSON file."));
        assertPhysicalPath(this.app.vault.adapter.getBasePath?.(), path);
        let text;
        try { text = await this.app.vault.adapter.read(path); } catch { continue; }
        record = validateDevice(JSON.parse(text), name);
      } catch (error) { problem = `${messageOf(error)} (${path})`; }
      this.devices.set(path, { stat, record, problem });
      changed = true;
      if (problem) problems.push(problem);
    }
    for (const path of [...this.devices.keys()]) if (!seen.has(path)) { this.devices.delete(path); changed = true; }
    if (this.disposed) return;
    this.setIssue("devices", problems.length ? new Error(t("{count} device readiness record(s) could not be read and are ignored: {files}", { count: problems.length, files: problems.slice(0, 3).join(" ") })) : null);
    if (changed) this.app.workspace.trigger("orbit-team:changed");
  }

  // The members (roster and member cards) with a device whose build reads decision format 2, those still waiting, every
  // valid readiness record (by member, newest first), and per member their recorded devices with `recordedAt`, when the
  // device first recorded itself with that build. Devices on builds before decision format 2 never record themselves, so
  // a ready member may still have another device that would reject format-2 data.
  readiness() {
    const devices = [...this.devices.values()].map(entry => entry.record).filter(Boolean)
      .map(({ login, device, build, decisionFormat, at }) => ({ login, device, build, decisionFormat, at }))
      .sort((a, b) => a.login.localeCompare(b.login) || b.at.localeCompare(a.at));
    const members = this.getMembers().map(member => member.id), ready = new Set(devices.filter(item => item.decisionFormat >= DECISION_FORMAT).map(item => item.login));
    return { ready: members.filter(login => ready.has(login)), waiting: members.filter(login => !ready.has(login)), devices,
      members: members.map(login => ({ login, ready: ready.has(login), devices: devices.filter(item => item.login === login)
        .map(({ device, build, decisionFormat, at }) => ({ device, build, decisionFormat, recordedAt: at })) })) };
  }

  // Writes team.json whole: the tie-breaker, or switching the team to decision format 2 (recorded with the current actor
  // and time), and who changed the file last (changedBy, changedAt). When the file names a tie-breaker, only that member
  // changes it; without one anyone may, and the first tie-breaker named then guards it. A missing file is guarded by the
  // last valid tie-breaker this device read (keptTieBreaker), who stays the tie-breaker when restoring it. The format
  // never goes back, and switching waits until every member has a device whose build reads format 2, unless `force:
  // true`; it never happens while Orbit knows no members or the journal has diagnostics. A collaboration guard, not access
  // control: anyone who can write to the vault can still edit the file.
  async setTeam(patch) {
    this.assertActive();
    if (!patch || typeof patch !== "object" || Array.isArray(patch) || Object.keys(patch).some(key => !["tieBreaker", "decisionFormat", "force"].includes(key))
      || (Object.hasOwn(patch, "tieBreaker") && patch.tieBreaker !== "" && !validLogin(patch.tieBreaker))
      || (Object.hasOwn(patch, "decisionFormat") && patch.decisionFormat !== 1 && patch.decisionFormat !== 2) || (Object.hasOwn(patch, "force") && typeof patch.force !== "boolean")) {
      throw new Error(t("Team settings take tieBreaker (a lowercase GitHub login or an empty text), decisionFormat (1 or 2) and force (true or false)."));
    }
    if (this.teamSaving) throw new Error(t("Team settings are already being saved. Please wait."));
    this.teamSaving = true;
    try {
      const actor = this.getActor(), adapter = this.app.vault.adapter, at = new Date().toISOString();
      if (!actor) throw new Error(t("Configure a GitHub noreply Git email, then refresh Orbit Identity before writing."));
      assertPhysicalPath(adapter.getBasePath?.(), place("team"));
      const exists = await adapter.exists(place("team"));
      let current = { ...TEAM_DEFAULTS, tieBreaker: exists ? "" : this.keptTieBreaker() };
      if (exists) {
        try { current = validateTeam(JSON.parse(await adapter.read(place("team")))); }
        catch (error) { throw new Error(t("The team settings in {path} are invalid. Repair or remove the file before changing them: {error}", { path: place("team"), error: messageOf(error) })); }
      }
      if (current.tieBreaker && actor !== current.tieBreaker) throw new Error(t("Only the tie-breaker @{login} can change the team settings.", { login: current.tieBreaker }));
      const next = { ...current };
      if (Object.hasOwn(patch, "tieBreaker")) next.tieBreaker = patch.tieBreaker;
      if (Object.hasOwn(patch, "decisionFormat") && patch.decisionFormat !== current.decisionFormat) {
        if (patch.decisionFormat < current.decisionFormat) throw new Error(t("Decision editing stays on once the team uses decision format 2."));
        // Not even `force` switches blind: without members nobody is known to be ready, and diagnostics hide records.
        if (!this.getMembers().length) throw new Error(t("Orbit knows no team members yet, so it cannot check that everyone is ready. Decision format 2 stays off."));
        if (this.journal.errors().length) throw new Error(t("Fix the collaboration journal's diagnostics before switching the decision format."));
        await this.readDevices();
        const { waiting } = this.readiness();
        if (waiting.length && patch.force !== true) throw new Error(t("Not every member runs a build that reads decision format 2 yet: {members}. Wait until they update Orbit, or pass force: true.", { members: waiting.map(login => `@${login}`).join(", ") }));
        Object.assign(next, { decisionFormat: patch.decisionFormat, decisionFormatBy: actor, decisionFormatAt: at });
      }
      if (exists && JSON.stringify(next) === JSON.stringify(current)) return this.team();
      const value = { schema: 1, tieBreaker: next.tieBreaker, decisionFormat: next.decisionFormat,
        ...(next.decisionFormatBy ? { decisionFormatBy: next.decisionFormatBy, decisionFormatAt: next.decisionFormatAt } : {}), changedBy: actor, changedAt: at };
      const settings = validateTeam(value);
      await this.ensureFolders(parentFolders(place("team")));
      assertPhysicalPath(adapter.getBasePath?.(), place("team"));
      if (this.disposed || this.getActor() !== actor) throw new Error(t("Your Git identity changed. Review it and try again."));
      await adapter.write(place("team"), `${JSON.stringify(value, null, 2)}\n`);
      const before = JSON.stringify([this.teamState.settings, this.teamState.problem]);
      this.teamState = { settings, stat: null, problem: "" };
      this.saveLocalValue(TEAM_KEY, { tieBreaker: settings.tieBreaker });
      this.setIssue("team", null);
      if (JSON.stringify([settings, ""]) !== before) this.teamChanged();
      // The journal applies the new settings at once: the format gate and which tie-break flags count.
      try { await this.withJournal(() => this.journal.refresh()); } catch { /* Diagnostics stay visible as before. */ }
      return this.team();
    } finally {
      this.teamSaving = false;
      if (!this.disposed) this.changed();
    }
  }

  // ---- Store layout (store-layout.js, store-move.js) ----

  // Readiness for layout 2, per device: a member is ready when every device of theirs recorded in the last 30 days (the
  // device records' `at`) runs a suite build that reads layout 2 (0.0.6 or later), and they have at least one such
  // device. `waiting` lists the members who are not ready (Notify's Task updates hold reads it too); `devices` lists the
  // devices that hold them back ({ login, device: the first 8 characters of its ID, build, at }).
  storeReadiness(now = Date.now()) { return this.buildReadiness(readsLayout2, now); }
  // The same rule for any build test (readsLayout2). A record's `at` is when its device first recorded
  // that build, not when it was last used, so a lasting rule (`lasting: true`) counts a member's newer build at any age:
  // otherwise an up-to-date member would wait again 30 days after their last update.
  buildReadiness(reads, now = Date.now(), { lasting = false } = {}) {
    const all = [...this.devices.values()].map(entry => entry.record).filter(Boolean);
    const recent = all.filter(item => now - Date.parse(item.at) <= 30 * 86400000);
    const blocking = recent.filter(item => !reads(item.build));
    const members = this.getMembers().map(member => member.id);
    const ready = new Set(members.filter(login => (lasting ? all : recent).some(item => item.login === login && reads(item.build)) && !blocking.some(item => item.login === login)));
    const devices = blocking.map(item => ({ login: item.login, device: item.device.slice(0, 8), build: item.build, at: item.at })).sort((a, b) => a.login.localeCompare(b.login) || a.device.localeCompare(b.device));
    return { ready: members.filter(login => ready.has(login)), waiting: members.filter(login => !ready.has(login)), devices,
      members: members.map(login => ({ login, ready: ready.has(login), builds: [...new Set(recent.filter(item => item.login === login).map(item => item.build))],
        waiting: devices.filter(item => item.login === login) })) };
  }

  // ---- Admins (the team's maintainers) ----

  admins() { return this.disposed ? [] : [...(this.adminList || [])]; }
  isAdmin(login) { return !this.disposed && validLogin(login) && (this.adminList || []).includes(login); }
  // Kept for callers of 0.0.9, which waited for every member's 0.0.9 build before an admin change: the journal now writes
  // admin changes in the owner's name with an admin receipt, which every build since 0.0.3 reads, so nothing waits.
  adminReadiness() { return { ready: true, waiting: [], devices: [] }; }
  // Orbit Sync's verified maintainers where it manages Identity's settings, else the team file's list (read here), else
  // none. A change re-renders and fires "orbit-identity:changed" (changed() compares the list).
  async refreshAdmins() {
    if (this.disposed) return;
    const team = teamSettings(this.app, "orbit-identity");
    let next;
    if (team?.managed === true) next = adminLogins(team.maintainers);
    else {
      if (this.syncFileAdmins === null) this.syncFileAdmins = await this.readSyncFileAdmins();
      next = this.syncFileAdmins;
    }
    if (this.disposed || JSON.stringify(next) === JSON.stringify(this.adminList)) return;
    this.adminList = next;
    this.changed();
    this.settingTab?.settingsChanged?.();
    // A maintainer known only now keeps the store catalog current (configureDiagnostics ran before the list was read).
    if (this.diagnosticsKey) void this.writeCatalog().catch(error => this.logger?.warn("catalog.write-failed", { error: messageOf(error) }));
  }
  async readSyncFileAdmins() {
    try {
      const adapter = this.app.vault.adapter;
      const file = syncFileOf(this.app);
      if (!await adapter.exists(file)) return [];
      const text = await adapter.read(file);
      if (text.length > SYNC_BYTES) return [];
      return adminLogins(JSON.parse(text)?.maintainers);
    } catch { return []; }
  }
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

  // { layout, ready, waiting, legacy, tieBreaker, moving, progress, movedBy, movedAt, last }: `legacy` counts the files
  // left under Agent/collaboration/ (all of the store in layout 1; late files of older builds in layout 2).
  async storeStatus() {
    this.assertActive();
    if (!this.storeMoving) { await this.readTeam(); await this.readDevices(); }
    const adapter = this.app.vault.adapter, layout = currentLayout(), { ready, waiting, members, devices } = this.storeReadiness();
    let legacy = 0, marker = null;
    // While moving, the progress counts instead of listing the folder again.
    if (this.storeMoving) legacy = Math.max(0, this.storeState.total - this.storeState.done);
    else { try { legacy = (await walk(adapter, LEGACY_ROOT)).files.filter(path => !/(?:^|\/)(?:\.DS_Store|Thumbs\.db)$/.test(path)).length; } catch { legacy = 0; } }
    if (layout === 2) { try { marker = JSON.parse(await adapter.read(markerPath())); } catch { marker = null; } }
    const state = this.storeState;
    // Layout 1 with store files already in collaboration/: a move that stopped half way (Orbit Sync stays paused).
    let unfinished = false;
    if (layout === 1 && !this.storeMoving) { try { unfinished = (await walk(adapter, rootOf(2))).files.length > 0; } catch { unfinished = false; } }
    return { layout, ready, waiting, waitingDevices: devices, legacy, members, unfinished, tieBreaker: this.team().tieBreaker, moving: this.storeMoving,
      progress: this.storeMoving ? { done: state.done, total: state.total } : null, movedBy: marker?.movedBy || "", movedAt: marker?.movedAt || "",
      last: state.result ? { ...state.result, kept: state.result.kept.slice(0, 50), failed: (state.result.failed || []).slice(0, 50), unresolved: (state.result.unresolved || []).slice(0, 50) } : null, error: state.error };
  }

  storeChanged() {
    if (this.disposed) return;
    this.app.workspace.trigger("orbit-store:changed");
    this.changed();
  }

  // Moves the store to layout 2 on the tie-breaker's device, once. Orbit Sync pauses first and resumes after the marker
  // is written, so the team receives the move as one commit; journal writes wait in the journal queue meanwhile, and
  // scans and workspace writes wait for the switch. A move that stopped half way keeps Sync paused and continues on the
  // next run.
  async migrateStore(args = {}) {
    this.assertActive();
    if (!args || typeof args !== "object" || Array.isArray(args) || Object.keys(args).some(key => key !== "force") || (Object.hasOwn(args, "force") && typeof args.force !== "boolean")) {
      throw new Error(t("store.migrate takes only force (true or false)."));
    }
    if (this.storeMoving) throw new Error(t("The store is already moving. Please wait."));
    if (currentLayout() === 2) throw new Error(t("The shared records are already in {path}.", { path: `${rootOf(2)}/` }));
    // A move that stopped half way leaves records whose first events already moved, so the journal reports them: finishing
    // skips the diagnostics and readiness checks (the journal is read again after the switch).
    let unfinished = false;
    try { unfinished = (await walk(this.app.vault.adapter, rootOf(2))).files.length > 0; } catch { unfinished = false; }
    if (unfinished) { try { await this.refresh(); } catch { /* Diagnostics are expected half way through a move. */ } }
    else await this.refresh();
    this.assertActive();
    const actor = this.getActor(), team = this.team();
    if (!actor) throw new Error(t("Configure a GitHub noreply Git email, then refresh Orbit Identity before writing."));
    if (!team.tieBreaker) throw new Error(t("Choose the team's tie-breaker first: only the tie-breaker moves the store."));
    if (actor !== team.tieBreaker) throw new Error(t("Only the tie-breaker @{login} can move the store.", { login: team.tieBreaker }));
    if (!unfinished && this.journal.errors().length) throw new Error(t("Fix the collaboration journal's diagnostics before moving the store."));
    if (!unfinished && !this.getMembers().length) throw new Error(t("Orbit knows no team members yet, so it cannot check that everyone is ready. The store stays where it is."));
    const { waiting } = this.storeReadiness();
    if (!unfinished && waiting.length && args.force !== true) throw new Error(t("Not every member runs Orbit Collab 0.0.6 or later yet: {members}. Wait until they update Orbit, or pass force: true.", { members: waiting.map(login => `@${login}`).join(", ") }));
    const sync = this.app.plugins?.plugins?.["orbit-sync"]?.api;
    if (typeof sync?.pause !== "function" || typeof sync?.resume !== "function") throw new Error(t("Orbit Sync must sync this device to move the store, so the team receives the move as one commit."));
    this.storeMoving = true;
    this.storeState = { phase: "pausing", done: 0, total: 0, result: null, error: "" };
    this.storeChanged();
    let resume = false, started = false;
    try {
      // Paused until resumed by hand or below; pause() returns once a running cycle has finished.
      await sync.pause(0);
      for (let tries = 0; !sync.status()?.paused; tries++) {
        if (tries >= 60) throw new Error(t("Orbit Sync did not pause, so the store did not move."));
        await new Promise(resolve => window.setTimeout(resolve, 500));
      }
      this.storeState.phase = "moving"; this.storeChanged();
      const notice = new Notice(t("Moving Orbit's shared records to {path}…", { path: `${rootOf(2)}/` }), 0);
      let last = 0;
      started = true;
      // The layout switches inside the same journal operation, right after the marker: a journal write queued during the
      // move then runs against layout 2's paths.
      const result = await this.withJournal(async () => {
        const moved = await moveStore(this.app, { actor, progress: ({ done, total }) => {
          Object.assign(this.storeState, { done, total });
          if (Date.now() - last > 500 || done === total) { last = Date.now(); notice.setMessage?.(t("Moving Orbit's shared records: {done} of {total} files…", { done, total })); this.storeChanged(); }
        } });
        if (moved.marker) setLayout(2);
        return moved;
      });
      notice.hide();
      this.storeState.result = result;
      if (!result.marker) {
        const failed = result.failed.slice(0, 3).map(item => item.path).join(", ");
        throw new Error(t("{count} file(s) could not be moved, so the store keeps its old layout and Orbit Sync stays paused: {files}. Fix them, then move the store again.", { count: result.failed.length, files: failed }));
      }
      resume = true;
      // This device's layout already switched with the marker; refresh what the services cached.
      await this.layoutSwitched(2);
      new Notice(result.kept.length
        ? t("Orbit moved its shared records to {path}. {count} file(s) kept both copies because of a name clash; see Identity's settings.", { path: `${rootOf(2)}/`, count: result.kept.length })
        : result.unresolved?.length ? t("Orbit moved its shared records to {path}. {count} link(s) in moved notes point to no file; see Identity's settings.", { path: `${rootOf(2)}/`, count: result.unresolved.length })
          : t("Orbit moved its shared records to {path}.", { path: `${rootOf(2)}/` }), 10000);
      return this.storeStatus();
    } catch (error) {
      this.storeState.error = messageOf(error);
      // Nothing moved yet (Sync did not pause, or a file could not be filed and nothing moved): the sync may continue. A
      // move that stopped half way keeps the pause, so the team never receives half of it.
      if (!started || (this.storeState.result && !this.storeState.result.moved && !this.storeState.result.removed)) resume = true;
      new Notice(this.storeState.error, 15000);
      throw error;
    } finally {
      this.storeMoving = false; this.storeState.phase = "";
      // The switch ran while writes still waited: write layout 2's README pages and tasks.base now, before the sync resumes.
      if (this.storeState.result?.marker) { try { await this.workspaceService.ensureStore(); } catch { /* Written with the next store write. */ } }
      if (resume) { try { await sync.resume(); } catch (error) { this.setIssue("store", new Error(t("Resume Orbit Sync by hand: {error}", { error: messageOf(error) }))); } }
      this.storeChanged();
    }
  }

  // The vault switched layouts (collaboration/store.json appeared or went): every cached store read starts again from the
  // new places, the workspace scans them, and legacy files left by older builds are tidied.
  async layoutSwitched(layout) {
    if (this.disposed || !this.workspaceService) return;
    this.teamState = { ...this.teamState, stat: undefined };
    this.devices.clear();
    this.workspaceService.persisted = null;
    // Account state (the reminder store and every other one in this bundle) reads the new folder again.
    await reloadAccountStates();
    try { await this.workspaceService.loadScope(); } catch { /* The scope problem shows as a diagnostic. */ }
    // The new layout's README pages and task Bases file, so the store explains itself right after the move or pull.
    if (this.getActor() && !this.storeMoving) { try { await this.workspaceService.ensureStore(); } catch { /* Written with the next store write. */ } }
    this.workspaceService.schedule();
    // History packing that the move interrupted runs in the new layout.
    this.workspaceService.schedulePacking?.();
    try { await this.refresh(); } catch { /* Problems stay in the status bar. */ }
    this.app.workspace.trigger("orbit-workspace:changed");
    this.storeChanged();
    if (layout === 2) this.scheduleTidy(2000);
    this.lifecycle?.layoutSwitched();
  }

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
  async tidyStore() {
    if (this.disposed || this.storeMoving || currentLayout() !== 2 || !this.getActor()) return;
    try {
      const result = await this.withJournal(() => tidyLegacy(this.app));
      const kept = result.kept.filter(item => item.reason === "clash" || item.reason === "time");
      this.setIssue("store", kept.length ? new Error(t("{count} file(s) in {legacy} differ from their copy in {path} and stay where they are for review: {files}", {
        count: kept.length, legacy: `${LEGACY_ROOT}/`, path: `${rootOf(2)}/`, files: kept.slice(0, 3).map(item => item.path).join(", ") })) : null);
      if (result.moved || result.removed) { try { await this.refresh(); } catch { /* Shown in the status bar. */ } this.storeChanged(); }
    } catch (error) {
      this.setIssue("store", new Error(t("Orbit could not tidy the old store folder: {error}", { error: messageOf(error) })));
    }
  }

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

  // This device's random ID, created once; null when local storage cannot keep it, so no record is written that the next
  // session would repeat under another ID.
  deviceId() {
    if (typeof this.device === "string" && UUID.test(this.device)) return this.device;
    const stored = this.localValue(DEVICE_KEY);
    if (typeof stored === "string" && UUID.test(stored)) return (this.device = stored);
    const id = newId();
    this.saveLocalValue(DEVICE_KEY, id);
    return this.localValue(DEVICE_KEY) === id ? (this.device = id) : null;
  }

  // Records this device's build in devices/<login>--<device>.json when that file is missing or names another build: at
  // most once per session, login and build. The maintainer reads these records before switching on decision format 2.
  async recordDevice() {
    const actor = this.getActor();
    if (this.disposed || !actor || !this.layoutStarted) return;
    const device = this.deviceId(), build = this.suiteBuild();
    if (!device || this.deviceAnnounced === `${actor}:${device}:${build}`) return;
    this.deviceAnnounced = `${actor}:${device}:${build}`;
    const file = `${actor}--${device}.json`, path = `${place("devices")}/${file}`, adapter = this.app.vault.adapter;
    try {
      assertPhysicalPath(adapter.getBasePath?.(), path);
      if (await adapter.exists(path)) {
        let current = null;
        try { current = validateDevice(JSON.parse(await adapter.read(path)), file); } catch { /* An unreadable record of this device is replaced. */ }
        if (current?.build === build && current.decisionFormat === DECISION_FORMAT) { this.setIssue("device", null); return; }
      }
      const record = validateDevice({ schema: 1, login: actor, device, build, decisionFormat: DECISION_FORMAT, at: new Date().toISOString() }, file);
      await this.ensureFolders([...parentFolders(place("devices")), place("devices")]);
      assertPhysicalPath(adapter.getBasePath?.(), path);
      if (this.disposed || this.getActor() !== actor) { this.deviceAnnounced = null; return; }
      await adapter.write(path, `${JSON.stringify(record, null, 2)}\n`);
      this.setIssue("device", null);
    } catch (error) {
      this.setIssue("device", new Error(t("Orbit could not record which build this device runs: {error}", { error: messageOf(error) })));
      this.logger?.error("device.record-failed", error);
    }
  }
  announceDevice() {
    const run = this.recordDevice();
    void run.then(() => this.configureDiagnostics()).catch(() => {});
    return run;
  }

  // Once the store and this device are known: diagnostics go to <store>/log/diagnostics/<YYYY-MM>/<login>--<device>.jsonl
  // (appended; one writer per file), and the maintainers' devices keep the store catalog current.
  configureDiagnostics() {
    const actor = this.getActor(), device = this.deviceId();
    if (this.disposed || !actor || !device || !this.layoutStarted) return;
    const key = `${actor}:${device}:${currentLayout()}:${rootOf(2)}`;
    if (this.diagnosticsKey === key) return;
    this.diagnosticsKey = key;
    const sink = sinkOf(this.app), adapter = this.app.vault.adapter;
    const write = async (month, text) => {
      if (this.storeMoving) throw new Error("The store is moving; diagnostics wait for the next flush.");
      const path = `${place("diagnostics")}/${diagnosticsFile(month, actor, device).slice("diagnostics/".length)}`;
      assertPhysicalPath(adapter.getBasePath?.(), path);
      const exists = await adapter.exists(path);
      if (exists) {
        const stat = typeof adapter.stat === "function" ? await adapter.stat(path) : null;
        if (stat?.size > DIAGNOSTICS_MAX_BYTES) throw new Error("This month's diagnostics file is full.");
        await adapter.append(path, text);
      } else {
        await this.ensureFolders(parentFolders(path));
        await adapter.write(path, text);
      }
    };
    sink.configure({ login: actor, device, write, base: adapter.getBasePath?.() || "" });
    sink.orbitOwner = this;
    void this.writeCatalog().catch(error => this.logger?.warn("catalog.write-failed", { error: messageOf(error) }));
  }

  // The store catalog (store-catalog.js) on the maintainers' devices, written only when its text differs.
  async writeCatalog() {
    const actor = this.getActor();
    if (!actor || !this.isAdmin(actor) || this.storeMoving || this.disposed) return false;
    const adapter = this.app.vault.adapter, path = place("catalog"), text = catalogText(currentLayout());
    assertPhysicalPath(adapter.getBasePath?.(), path);
    if (await adapter.exists(path) && await adapter.read(path) === text) return false;
    await this.ensureFolders(parentFolders(path));
    await adapter.write(path, text);
    return true;
  }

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
    await this.refresh();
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
    const action = fragment.createEl("button", { text: t("Let Obsidian Git sync"), cls: "orbit-ui-btn mod-primary" });
    const notice = new Notice(fragment, 0);
    action.addEventListener("click", async () => {
      action.disabled = true;
      try {
        await require("../../orbit-sync/src/takeover").restoreObsidianGit(this.app);
        this.setIssue("sync-bootstrap", new Error(t("Orbit Sync did not load; Obsidian Git syncs this device.")));
        notice.hide();
      } catch (error) {
        action.disabled = false;
        this.setIssue("sync-bootstrap", new Error(t("Orbit could not turn on Obsidian Git's sync: {error}", { error: messageOf(error) })));
      }
    });
  }

  // api.documentLifecycle never throws: a failure answers like an unknown document.
  lifecycleCall(read, fallback) {
    try { return this.disposed || !this.lifecycle ? fallback : read(); } catch { return fallback; }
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
      if (this.workspaceService.get(id)) return this.workspaceService.updateTask(id, patch, options);
      if (options?.expectedHeads?.length) throw new Error(t("The source task disappeared. A guarded update never creates a replacement."));
      return this.workspaceService.createTask(patch, id);
    }
    const previous = this.journal.get(kind, id);
    const taskId = patch.taskId || previous?.values.taskId;
    const decisionComment = kind === "comment" && (patch.decisionId || previous?.values.decisionId);
    if (["comment", "decision"].includes(kind) && !decisionComment && taskId && this.workspaceService?.get(taskId)) await this.workspaceService.pinTask(taskId);
    const guardedOptions = { ...options, expectedHeads: options?.expectedHeads ?? previous?.heads ?? [] };
    await this.refresh();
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
    await this.refresh();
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
    await this.refresh();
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
        // The same generated reference note that Orbit Decisions writes for a new decision.
        const path = `${place("decisions")}/${record.id}.md`;
        if (this.app.vault.getAbstractFileByPath(path) || !await this.app.vault.adapter.exists(place("decisions"))) continue;
        try { await this.workspaceService.createDocument(path, `---\nworkspace: agent\n---\n\n# Decision proposal\n\n\`\`\`orbit-decision\n${JSON.stringify({ id: record.id })}\n\`\`\`\n`); }
        catch (error) { new Notice(t("The decision was restored, but its note could not be recreated: {error}", { error: messageOf(error) })); }
      }
      return keys;
    } finally {
      if (!this.disposed) this.changed();
    }
  }

  async flagRecord(action, kind, id, options = {}) {
    this.assertActive();
    await this.refresh();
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
    const members = new Map((this.workspaceService?.roster || []).map(member => [member.id, { ...member, joined: false }]));
    for (const record of this.journal.list("member").filter(record => !hasConflicts(record))) {
      members.set(record.id, { ...(members.get(record.id) || {}), id: record.id, label: record.values.label, aliases: [...(record.values.aliases || [])], joined: true });
    }
    return [...members.values()].sort((a, b) => a.id.localeCompare(b.id));
  }

  async request(request) {
    this.assertActive();
    if (!request || typeof request !== "object") throw new Error(t("Provide a JSON request object."));
    const { operation, ...args } = request;
    switch (operation) {
      case "identity.get": return { actor: this.getActor(), members: this.getMembers() };
      case "comment.query": return commentsProvider(this).query(args);
      case "comment.capture": return commentsProvider(this).capture(args);
      case "comment.add": return commentsProvider(this).add(args);
      case "comment.edit": return commentsProvider(this).edit(args.id, args.patch, args);
      case "comment.resolve": return commentsProvider(this).resolve(args.id, args.resolved, args);
      case "comment.reattach": return commentsProvider(this).reattach(args.id, args.anchor, args);
      case "comment.open": return commentsProvider(this).open(args.id, args);
      case "comment.react": return commentsProvider(this).react(args.id, args.value, args);
      case "comment.reactions": return commentsProvider(this).reactions(args.id);
      // Categories newer than 0.0.8 go only to callers that name them in `accept`: older inboxes reject unknown ones.
      case "reminders.list": { const accept = new Set(Array.isArray(args.accept) ? args.accept.filter(item => typeof item === "string") : []);
        return this.reminderService.list().filter(row => !LATE_CATEGORIES.includes(row.category) || accept.has(row.category)); }
      // Agents read review signals and report a finished revision; only a person approves or requests changes.
      case "review.list": return this.reviewService.list();
      case "review.timeline": return this.reviewService.timeline(args.path);
      case "review.revised": return this.reviewService.transition(args.path, "revised", { expected: "changes-requested" });
      case "review.request": return this.reviewService.ensureDecision(args.path);
      // Deletions only hide records; an agent lists them and restores its operator's own deletion (an admin's: anyone's)
      // on request. Packed
      // deletions are thawed first so their labels show; an unreadable pack leaves them unlabelled.
      case "journal.receipts":
        try { await this.thaw({ hidden: true }); } catch { /* Restoring reports the unreadable pack. */ }
        return this.journal.receiptList();
      case "journal.restore": return this.restore(args.receipt);
      // Storage tiers: capacity, packed topics (index facts, no content), thawing for this session and the packing pass.
      case "journal.capacity": return this.journal.capacity();
      case "journal.cold": return this.journal.coldTopics(topicSpec(args));
      case "journal.thaw": return this.thaw(topicSpec(args));
      case "journal.compact": return this.compact();
      // Team settings with readiness (which members run a build that reads decision format 2) and the admins
      // (adminReadiness stays for 0.0.9 callers and is always ready); team.set writes them, and switching to format 2 waits
      // for every member unless force: true.
      case "team.get":
        await this.readTeam(); await this.readDevices();
        return { ...this.team(), problem: this.teamState.problem, readiness: this.readiness(), admins: this.admins(), adminReadiness: this.adminReadiness() };
      case "team.set": return this.setTeam(args);
      // The store layout ({ layout, ready, waiting, legacy, … }); store.migrate moves the store to layout 2 (the
      // tie-breaker only; waits for every member's 0.0.6 build unless force: true).
      case "store.status": return this.storeStatus();
      // Diagnostics (diagnostics.js) of every suite plugin on this device: the newest records in memory, newest last,
      // filtered by level, plugin, event prefix and ISO time; counts; and an immediate write of what waits.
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
        // `file`: this device's diagnostics file of the current month (null until the writer is configured).
        return { ...stats, file: stats.configured && this.diagnosticsKey ? `${place("diagnostics")}/${diagnosticsFile(month, this.getActor(), this.deviceId()).slice("diagnostics/".length)}` : null };
      }
      case "diagnostics.flush": return { written: await sinkOf(this.app).flush() };
      // The store catalog: every place of the store with its path, format, schema, writer, retention and contents.
      case "store.catalog": return catalogOf(currentLayout());
      case "store.migrate": return this.migrateStore(args);
      case "reminders.ack": return this.reminderService.acknowledge(args.id);
      case "reminders.open": {
        const row = this.reminderService.list().find(item => item.id === args.id);
        if (!row) throw new Error("Reminder changed or disappeared; refresh before opening it.");
        // Without Orbit Comments the reminder opens its topic instead of the inline thread.
        const comments = liveComments(this);
        if (row.commentId && comments) return comments.open(row.commentId);
        return this.reminderService.open(row);
      }
      case "workspace.query": return this.workspaceService.query(args);
      case "workspace.scan": await this.workspaceService.scan(); return { items: this.workspaceService.list().length, diagnostics: this.workspaceService.diagnostics };
      case "workspace.canvas": return this.workspaceService.exportCanvas(args.ids, { title: args.title });
      case "document.create": return this.workspaceService.createDocument(args.path, args.content || "");
      case "document.author": return this.extension.setAuthor(args.path, args.member);
      // Contributors: add/remove lists, or set: the whole list. Anyone who may edit the note; returns {path,authors}.
      case "document.authors": return this.extension.setAuthors(args.path, { add: args.add, remove: args.remove, set: args.set });
      // Legacy keys folded, known required keys filled, canonical order; returns {path,kind,changed,changes,kept,missing}.
      case "document.normalize": return this.extension.normalizeDocument(args.path);
      case "document.update":
        if (typeof this.workspaceService.updateDocument !== "function") throw new Error(t("Document updates are unavailable. Update the collaboration plugins together."));
        return this.workspaceService.updateDocument(args.path, args.patch, args.expectedHash);
      case "task.create": return this.workspaceService.createTask(args.values);
      case "task.update":
        if (!this.api.get("task", args.id)) throw new Error(t("Task no longer exists; update cannot create it."));
        if (!Array.isArray(args.expectedHeads)) throw new Error(t("Query the task, then provide expectedHeads for a guarded update."));
        return this.api.mutate("task", args.id, args.patch, { expectedHeads: args.expectedHeads });
      case "task.toggle": return this.workspaceService.toggleTask(args.id, args.expectedHeads);
      // Converts without a dialog; optional values (title, assignees, priority, due, …) override the defaults.
      case "task.accept": return this.workspaceService.promote(args.id, args.values);
      // Links a mention (id) to an existing member task (taskId, guarded by the task's expectedHeads), or unlinks it.
      case "task.link": case "task.unlink":
        return this.workspaceService.linkMention(args.id, args.taskId, args.expectedHeads, operation === "task.link");
      case "history.query": return this.workspaceService.history(args.id, args.limit || 50);
      default: throw new Error(t("Unknown Identity request operation."));
    }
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
    try { this.assertActive(); await this.reminderService.show(); }
    catch (error) { this.notifyError(error); }
  }

  validateNotePath(path, settings = this.settings) {
    if (settings === this.settings && !this.settingsTrusted) throw new Error(t("Local exclusion settings could not be read. Repair and save preferences before file operations."));
    const segments = relativeSegments(path);
    if (!/\.md$/i.test(path) || segments.some((segment) => segment.startsWith(".") || PROTECTED_FOLDER.test(segment))) {
      throw new Error(t("Choose a Markdown (.md) path outside hidden, private, and archive folders."));
    }
    if (!safeNotePath(path)) throw new Error(t("The collaboration protocol does not allow this note path."));
    assertPhysicalPath(this.app.vault.adapter.getBasePath?.(), path);
    const lower = path.toLowerCase();
    if (settings.excludedFolders.some((folder) => lower === folder.toLowerCase() || lower.startsWith(`${folder.toLowerCase()}/`))) {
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
      // One create, never read/modify/processFrontMatter: attribution is part of a
      // brand-new note, not an edit of an existing, pulled, or imported document.
      const added = localDate();
      const contents = `---\nadded: ${added}\nupdated: ${added}\nAuthor: ${JSON.stringify([actor])}\norbit_owner: ${JSON.stringify(actor)}\n---\n\n`;
      return await vault.create(path, contents);
    } finally {
      this.noteCreationPending = false;
    }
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
    this.reminderService?.dispose();
    // The registered provider dies with its host; a later unregister() from Orbit Comments is a no-op.
    this.commentsService?.dispose();
    this.commentsService = null; this.commentsRegistration = null;
    this.extension?.dispose();
    this.lifecycle?.dispose();
    this.moves?.dispose();
    this.actor = null;
    this.api = undefined;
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
  }
}

class IdentityModal extends Modal {
  constructor(plugin) {
    super(plugin.app);
    this.plugin = plugin;
    this.busy = false;
    this.closed = false;
    this.revisions = {};
  }

  onOpen() {
    this.closed = false;
    this.plugin.dialogs.add(this);
    this.contentEl.addClass("orbit-identity-modal");
  }

  // Kit dialog skeleton: the title sits in Obsidian's header; a hero, sections and a sticky footer follow.
  frame(title, narrow = true) {
    this.modalEl.addClass("orbit-ui-modal", "orbit-identity-dialog");
    if (narrow) this.modalEl.addClass("mod-narrow");
    this.titleEl.setText(title);
    // Cmd/Ctrl+Enter submits a form dialog; an IME composition never submits, nor does a form whose live check
    // already shows a problem.
    if (typeof this.submit === "function") this.contentEl.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && !event.isComposing) { event.preventDefault(); if (!this.problem) void this.submit(); }
    });
  }

  section(title = "", cls = "") {
    const section = this.contentEl.createDiv({ cls: `orbit-ui-modal-section${cls ? ` ${cls}` : ""}` });
    if (title) section.createEl("h3", { cls: "orbit-ui-modal-section-title", text: title });
    return section;
  }

  footer() { return this.contentEl.createDiv({ cls: "orbit-ui-modal-footer" }); }

  // Obsidian focuses the first focusable element right after onOpen; a dialog that should start elsewhere
  // (its main action, not the first list row) moves focus once open() has returned.
  focusAfterOpen(element) { void Promise.resolve().then(() => { if (!this.closed) element?.focus?.(); }); }

  // The five-second poll re-renders open dialogs. Rebuild a region only when its data changed, so focus,
  // text selection and scroll position survive.
  changedSince(key, value) {
    const revision = JSON.stringify(value);
    if (this.revisions[key] === revision) return false;
    this.revisions[key] = revision;
    return true;
  }

  watch(callback) {
    this.unsubscribe = this.plugin.subscribe(() => { if (!this.closed) callback(); });
    callback();
  }

  errorArea() {
    return this.contentEl.createDiv({ cls: "orbit-ui-banner orbit-identity-error", attr: { "data-tone": "error", role: "alert", "aria-live": "polite" } });
  }

  // Errors of an open dialog stay inline; only a closed dialog falls back to a notice.
  showError(error) {
    if (!this.closed && this.errorEl) this.errorEl.setText(messageOf(error));
    else this.plugin.notifyError(error);
  }

  onClose() {
    this.closed = true;
    this.unsubscribe?.();
    this.plugin.dialogs.delete(this);
    this.contentEl.empty();
  }
}

// Large avatar, name and one meta line: the hero of the identity, member card and profile dialogs.
function personHero(hero, login, label, members) {
  hero.empty();
  if (login) renderPerson(hero, login, { label, members, size: "orbit-person-large" });
  else setIcon(hero.createSpan({ cls: "orbit-person orbit-person-large orbit-identity-placeholder", attr: { "aria-hidden": "true" } }), "user");
  const copy = hero.createDiv({ cls: "orbit-identity-hero-copy" });
  copy.createDiv({ cls: "orbit-identity-hero-title", text: login ? label || login : t("Identity not set up") });
  return copy.createDiv({ cls: "orbit-ui-meta" });
}

const SETUP_COMMAND = 'git config --local user.email "123456+your-login@users.noreply.github.com"';

class IdentityOverviewModal extends IdentityModal {
  onOpen() {
    super.onOpen();
    this.frame(t("Identity and members"));
    this.hero = this.contentEl.createDiv({ cls: "orbit-ui-modal-hero orbit-identity-hero" });
    this.banners = this.contentEl.createDiv({ cls: "orbit-identity-banners", attr: { "aria-live": "polite" } });
    this.membersEl = this.section("", "orbit-identity-members-section");
    const setup = this.contentEl.createEl("details", { cls: "orbit-ui-modal-section orbit-identity-setup" });
    // Setup steps stay in view until an identity is found.
    setup.open = !this.plugin.getActor();
    setup.createEl("summary", { cls: "orbit-ui-modal-section-title", text: t("How identity works") });
    setup.createEl("p", { text: t("Orbit reads your GitHub login from user.email in this vault's Git configuration. Use the noreply address shown in your GitHub email settings.") });
    const code = setup.createDiv({ cls: "orbit-identity-code" });
    code.createEl("code", { text: SETUP_COMMAND });
    const copy = code.createEl("button", { cls: "orbit-ui-icon-btn mod-small", attr: { "aria-label": t("Copy command") } });
    copy.type = "button";
    setIcon(copy, "copy");
    copy.addEventListener("click", () => {
      void navigator.clipboard?.writeText(SETUP_COMMAND).then(() => {
        setIcon(copy, "check"); copy.setAttribute("aria-label", t("Copied"));
        window.setTimeout(() => { setIcon(copy, "copy"); copy.setAttribute("aria-label", t("Copy command")); }, 1600);
      });
    });
    setup.createEl("p", { text: t("Only the lowercase login is used. Orbit stores no email, sends nothing over the network and never commits, pulls or pushes. A noreply identity records who wrote what; it is not a sign-in or a role.") });
    const footer = this.footer();
    this.checkedEl = footer.createSpan({ cls: "orbit-identity-footnote" });
    footer.createDiv({ cls: "orbit-ui-spacer" });
    this.refreshButton = button(footer, t("Refresh identity"), () => { void this.refreshIdentity(); });
    this.cardButton = button(footer, t("Edit my alias"), () => { this.close(); this.plugin.openMemberCard(); }, { primary: true });
    this.watch(() => this.render());
    // Start on the main action instead of the first member row, which would read as a selection.
    this.focusAfterOpen(this.cardButton.hidden ? this.refreshButton : this.cardButton);
  }

  // Only a refresh asked for here shows progress; the five-second background check stays silent.
  async refreshIdentity() {
    if (this.refreshing) return;
    this.refreshing = true; this.render();
    try { await this.plugin.refreshFromCommand(); }
    finally { this.refreshing = false; if (!this.closed) this.render(); }
  }

  render() {
    const plugin = this.plugin, actor = plugin.getActor(), members = plugin.getMembers();
    const label = members.find(member => member.id === actor)?.label || actor;
    const member = actor ? plugin.journal.get("member", actor) : null;
    const state = member ? hasConflicts(member) ? "conflict" : "published" : actor ? "unpublished" : "none";
    if (this.changedSince("hero", [actor, label, members.map(item => item.id)])) {
      const meta = personHero(this.hero, actor, label, members);
      if (actor) meta.createSpan({ text: `@${actor}` });
      meta.createSpan({ text: t("Git email") });
      chip(meta, actor ? t("Recognized") : t("Not set up"), actor ? "green" : "orange", actor ? "check" : "alert-circle");
    }
    const diagnostics = plugin.journal.errors(), problems = plugin.problems();
    if (this.changedSince("banners", [state, problems, diagnostics.map(diagnosticText)])) this.renderBanners(state, problems, diagnostics);
    if (this.changedSince("members", [actor, members, plugin.admins()])) this.renderMembers(actor, members);
    this.checkedEl.setText(plugin.lastChecked
      ? t("Last checked {time}", { time: plugin.lastChecked.toLocaleTimeString(plugin.settings.language) }) : t("Waiting for the first journal check…"));
    this.refreshButton.disabled = !!this.refreshing;
    this.refreshButton.setAttribute("aria-busy", String(!!this.refreshing));
    this.refreshButton.setText(this.refreshing ? t("Refreshing…") : t("Refresh identity"));
    this.cardButton.hidden = !actor;
    this.cardButton.setText(state === "unpublished" ? t("Publish member card") : state === "conflict" ? t("Resolve card conflict") : t("Edit my alias"));
  }

  renderBanners(state, problems, diagnostics) {
    const plugin = this.plugin, setupFix = t("Set user.email as shown under How identity works, then refresh.");
    this.banners.empty();
    if (state === "none" && !plugin.identityError) banner(this.banners, "warning", t("No GitHub noreply identity was found in this vault's Git configuration."), setupFix);
    if (state === "unpublished") banner(this.banners, "info", t("Your member card is not published yet."), t("Publish it so teammates see your alias and can @-mention you."));
    if (state === "conflict") banner(this.banners, "warning", t("Your member card has conflicting changes."), t("Open your member card and keep one alias to resolve them."));
    // The diagnostics banner below already says what the journal error says.
    for (const problem of problems.filter(problem => !(diagnostics.length && problem === plugin.journalError))) {
      banner(this.banners, "error", problem, problem === plugin.identityError ? setupFix : "");
    }
    if (!diagnostics.length) return;
    const body = banner(this.banners, "error", t("{count} collaboration record(s) cannot be read.", { count: diagnostics.length }),
      t("Fix the original records outside Orbit, then refresh. Orbit never deletes or silently repairs history."));
    const list = body.createEl("ul", { cls: "orbit-identity-diagnostics" });
    for (const diagnostic of diagnostics.slice(0, 20)) list.createEl("li", { text: diagnosticText(diagnostic) });
  }

  renderMembers(actor, members) {
    const section = this.membersEl;
    section.empty();
    const header = section.createDiv({ cls: "orbit-identity-section-header" });
    header.createEl("h3", { cls: "orbit-ui-modal-section-title", text: t("Members") });
    header.createSpan({ cls: "orbit-ui-count", text: String(members.length) });
    if (!members.length) { section.createDiv({ cls: "orbit-identity-empty", text: t("No members yet. Teammates appear here after they join and sync.") }); return; }
    const list = section.createDiv({ cls: "orbit-identity-members" });
    for (const member of members) {
      const name = member.label || member.id;
      const row = list.createEl("button", { cls: "orbit-identity-member", attr: { "aria-label": t("Open profile of {name}", { name }) } });
      row.type = "button";
      renderPerson(row, member.id, { label: member.label, members });
      const copy = row.createSpan({ cls: "orbit-identity-member-copy" });
      copy.createSpan({ cls: "orbit-identity-member-name", text: name });
      copy.createSpan({ cls: "orbit-identity-member-login", text: `@${member.id}` });
      if (member.id === actor) chip(row, t("You"), "accent");
      else if (member.joined === false) chip(row, t("Not joined"), "gray");
      if (this.plugin.isAdmin(member.id)) chip(row, t("Admin"), "purple", "shield");
      row.addEventListener("click", () => { this.close(); this.plugin.openMemberProfile(member.id); });
    }
    arrowKeys(list, "button");
  }
}

class MemberCardModal extends IdentityModal {
  onOpen() {
    super.onOpen();
    this.frame(t("My member card"));
    const actor = this.plugin.getActor();
    const member = actor ? this.plugin.journal.get("member", actor) : null;
    this.label = typeof member?.values.label === "string" ? member.values.label : actor || "";
    this.resolve = false;
    this.preview = this.contentEl.createDiv({ cls: "orbit-ui-modal-hero orbit-identity-hero" });
    const field = this.contentEl.createDiv({ cls: "orbit-ui-field orbit-identity-field" });
    field.createEl("label", { cls: "orbit-ui-field-label", text: t("Alias"), attr: { for: "orbit-identity-alias" } });
    this.inputEl = field.createEl("input", { type: "text", attr: { id: "orbit-identity-alias", autocomplete: "off", spellcheck: "false", placeholder: t("Your public alias"), "aria-describedby": "orbit-identity-alias-hint" } });
    this.inputEl.value = this.label;
    this.inputEl.maxLength = MAX_ALIAS_LENGTH;
    this.inputEl.addEventListener("input", () => { this.label = this.inputEl.value; this.render(); });
    // Enter saves; an IME composition (for example Chinese input) must not submit.
    this.inputEl.addEventListener("keydown", (event) => { if (event.key === "Enter" && !event.isComposing) { event.preventDefault(); if (!this.problem) void this.submit(); } });
    // Live validation sits under the field instead of a toast.
    this.validationEl = field.createDiv({ cls: "orbit-identity-validation", attr: { id: "orbit-identity-alias-hint", "aria-live": "polite" } });
    field.createDiv({ cls: "orbit-ui-field-help", text: t("Teammates see this name and @-mention you with it. It is public in the journal and Git history; up to 60 characters. Your member and weekly-report folders are renamed with it, and links are updated.") });
    this.aliasesEl = this.contentEl.createDiv();
    this.conflictEl = this.contentEl.createDiv({ cls: "orbit-identity-banners" });
    this.noteEl = this.contentEl.createDiv({ cls: "orbit-ui-banner orbit-identity-note", attr: { "data-tone": "info", "aria-live": "polite" } });
    this.errorEl = this.errorArea();
    const footer = this.footer();
    button(footer, t("Identity and members"), () => { this.close(); this.plugin.openOverview(); }, { quiet: true, icon: "users" });
    footer.createDiv({ cls: "orbit-ui-spacer" });
    button(footer, t("Cancel"), () => this.close(), { quiet: true });
    this.saveButton = button(footer, t("Save"), () => { void this.submit(); }, { primary: true });
    this.watch(() => this.render());
    this.inputEl.focus?.(); this.inputEl.select?.();
  }

  render() {
    const actor = this.plugin.getActor(), members = this.plugin.getMembers();
    const member = actor ? this.plugin.journal.get("member", actor) : null;
    const revision = JSON.stringify([actor, member?.heads || [], member?.conflicts || {}]);
    // New conflict history withdraws an earlier resolution consent.
    if (this.memberRevision !== undefined && this.memberRevision !== revision) this.resolve = false;
    if (this.memberRevision !== revision) { this.memberRevision = revision; this.renderAliases(member); this.renderConflicts(member); }
    const alias = this.label.trim();
    let problem = actor ? "" : t("Refresh your identity before editing your member card.");
    if (actor) { try { validateAlias(alias, actor, members); } catch (error) { problem = messageOf(error); } }
    this.problem = problem;
    if (this.changedSince("preview", [actor, alias, members.map(item => item.id)])) {
      const meta = personHero(this.preview, actor, alias || actor, members);
      if (actor) meta.createSpan({ text: t("@{login} · Mentioned as {token}", { login: actor, token: mentionToken({ id: actor, label: alias }, members) }) });
    }
    this.validationEl.setText(problem);
    this.validationEl.setAttribute("data-state", problem ? "error" : "ok");
    this.inputEl.setAttribute("aria-invalid", String(!!problem && !!actor));
    const conflicted = hasConflicts(member), changed = !member || conflicted || member.values.label !== alias;
    this.saveButton.disabled = this.busy || !!problem || !changed || (conflicted && !this.resolve);
    this.saveButton.setAttribute("aria-busy", String(this.busy));
    this.saveButton.setText(this.busy ? t("Saving…") : t("Save"));
  }

  // Earlier aliases keep resolving to this member, so old @-mentions still work; they are shown, not removable.
  renderAliases(member) {
    this.aliasesEl.empty();
    const aliases = [...new Set(member?.values.aliases || [])].filter(alias => alias !== member?.values.label);
    if (!aliases.length) return;
    const section = this.aliasesEl.createDiv({ cls: "orbit-ui-modal-section" });
    section.createEl("h3", { cls: "orbit-ui-modal-section-title", text: t("Historical aliases") });
    const chips = section.createDiv({ cls: "orbit-identity-chips" });
    for (const alias of aliases) chip(chips, alias, "gray");
    section.createDiv({ cls: "orbit-ui-field-help", text: t("Old aliases keep pointing to you, so earlier @-mentions still work. They cannot be removed.") });
  }

  renderConflicts(member) {
    this.conflictEl.empty();
    if (!hasConflicts(member)) return;
    const body = banner(this.conflictEl, "warning", t("Your member card has conflicting changes."));
    const list = body.createEl("ul", { cls: "orbit-identity-conflict-list" });
    for (const [field, values] of Object.entries(member.conflicts)) {
      for (const entry of values) {
        const at = new Date(entry.at), time = Number.isNaN(at.getTime()) ? String(entry.at) : at.toLocaleString(this.plugin.settings.language);
        list.createEl("li", { text: t("{field}: {value} · @{login} · {time}", { field: field === "label" ? t("Alias") : field === "aliases" ? t("Historical aliases") : field, value: Array.isArray(entry.value) ? entry.value.join(", ") : String(entry.value), login: entry.actor, time }) });
      }
    }
    const option = body.createEl("label", { cls: "orbit-identity-check" });
    const box = option.createEl("input", { type: "checkbox" });
    box.checked = this.resolve;
    box.addEventListener("change", () => { this.resolve = box.checked; this.render(); });
    option.createSpan({ text: t("Keep the alias above and resolve the conflict. All earlier aliases keep pointing to you.") });
  }

  async submit() {
    if (this.busy) return;
    const expectedActor = this.plugin.getActor();
    const expectedHeads = this.plugin.journal.get("member", expectedActor)?.heads || [];
    this.busy = true;
    this.errorEl.empty();
    this.render();
    try {
      const label = validateAlias(this.label.trim(), expectedActor, this.plugin.getMembers());
      await this.plugin.refresh({ identity: true });
      this.plugin.assertActive();
      if (this.closed) return;
      const actor = this.plugin.getActor();
      if (!actor || actor !== expectedActor) throw new Error(t("Your Git identity is unavailable or changed. Review the author and try again."));
      const member = this.plugin.journal.get("member", actor);
      if (JSON.stringify(member?.heads || []) !== JSON.stringify(expectedHeads)) throw new Error(t("Your member card changed. Review the current versions and confirm again."));
      if (hasConflicts(member) && !this.resolve) throw new Error(t("Review the conflicts and explicitly enable resolution before publishing."));
      if (hasConflicts(member) && Object.keys(member.conflicts).some((field) => !["label", "aliases"].includes(field))) {
        throw new Error(t("This member card has conflicts beyond its aliases. Review the journal before writing."));
      }
      if (hasConflicts(member) || member?.values.label !== label) {
        await this.plugin.mutate("member", actor, { label }, { resolve: hasConflicts(member) && this.resolve, expectedHeads });
        // Folder renames that must wait stay pending and retry; say so here instead of in a popup.
        if (this.plugin.folderError && !this.closed) { this.noteEl.setText(t("Alias saved. {status}", { status: this.plugin.folderError })); return; }
      }
      this.close();
    } catch (error) { this.showError(error); }
    finally {
      this.busy = false;
      if (!this.closed) this.render();
    }
  }
}

// Folder suggestions for the new-note dialog (Obsidian 1.4.10+); absent in hosts without the API.
const FolderSuggest = typeof AbstractInputSuggest === "function" ? class extends AbstractInputSuggest {
  constructor(app, input, folders, choose) { super(app, input); this.folders = folders; this.choose = choose; this.limit = 50; }
  getSuggestions(query) {
    const needle = query.trim().toLowerCase();
    return this.folders().filter(path => path.toLowerCase() !== needle && path.toLowerCase().includes(needle)).slice(0, this.limit);
  }
  renderSuggestion(path, el) { el.setText(path); }
  selectSuggestion(path) { this.setValue(path); this.choose(path); this.close(); }
} : null;

class NewNoteModal extends IdentityModal {
  constructor(plugin, folder) {
    super(plugin);
    this.folder = folder || "";
    this.noteTitle = t("Untitled");
    // Co-authors besides the creator, who is always author and owner.
    this.authors = [];
  }

  // The vault-relative path of the note to create.
  get path() {
    const folder = this.folder.trim().replace(/^\/+|\/+$/g, ""), name = `${this.noteTitle.trim().replace(/\.md$/i, "")}.md`;
    return folder ? `${folder}/${name}` : name;
  }

  onOpen() {
    super.onOpen();
    this.frame(t("New attributed note"));
    this.contentEl.createDiv({ cls: "orbit-ui-modal-hero orbit-identity-lead", text: t("Creates a new Markdown note that records you as its author and owner. Existing notes are never changed.") });
    const form = this.contentEl.createDiv({ cls: "orbit-identity-form" });
    const titleField = form.createDiv({ cls: "orbit-ui-field" });
    titleField.createEl("label", { cls: "orbit-ui-field-label", text: t("Title"), attr: { for: "orbit-identity-note-title" } });
    this.titleInput = titleField.createEl("input", { type: "text", attr: { id: "orbit-identity-note-title", autocomplete: "off", placeholder: t("Untitled") } });
    this.titleInput.value = this.noteTitle;
    this.titleInput.addEventListener("input", () => { this.noteTitle = this.titleInput.value; this.render(); });
    this.titleInput.addEventListener("keydown", (event) => { if (event.key === "Enter" && !event.isComposing) { event.preventDefault(); if (!this.problem) void this.submit(); } });
    const folderField = form.createDiv({ cls: "orbit-ui-field" });
    folderField.createEl("label", { cls: "orbit-ui-field-label", text: t("Folder"), attr: { for: "orbit-identity-note-folder" } });
    this.folderInput = folderField.createEl("input", { type: "text", attr: { id: "orbit-identity-note-folder", autocomplete: "off", spellcheck: "false", placeholder: t("Vault root") } });
    this.folderInput.value = this.folder;
    this.folderInput.addEventListener("input", () => { this.folder = this.folderInput.value; this.render(); });
    if (FolderSuggest) new FolderSuggest(this.app, this.folderInput, () => this.folders(), (folder) => { this.folder = folder; this.render(); });
    folderField.createDiv({ cls: "orbit-ui-field-help", text: t("An existing folder. Leave it empty for the vault root.") });
    const authorsField = form.createDiv({ cls: "orbit-ui-field" });
    authorsField.createDiv({ cls: "orbit-ui-field-label", text: t("Authors") });
    const people = authorsField.createDiv({ cls: "orbit-identity-people" });
    this.authorsEl = people.createDiv({ cls: "orbit-identity-people-list" });
    this.addButton = button(people, t("Add"), () => {
      pickMembers(this.app, this.authors, (selected) => { this.authors = selected.filter(login => login !== this.plugin.getActor()); this.render(); });
    }, { quiet: true, icon: "user-plus" });
    this.addButton.addClass("mod-small");
    this.addButton.setAttribute("aria-label", t("Add authors"));
    this.pathEl = this.contentEl.createDiv({ cls: "orbit-identity-path-preview", attr: { "aria-live": "polite" } });
    this.errorEl = this.errorArea();
    const footer = this.footer();
    footer.createDiv({ cls: "orbit-ui-spacer" });
    button(footer, t("Cancel"), () => this.close(), { quiet: true });
    this.createButton = button(footer, t("Create"), () => { void this.submit(); }, { primary: true });
    this.watch(() => this.render());
    this.titleInput.focus?.(); this.titleInput.select?.();
  }

  // Existing folders where an attributed note may be created; hidden, private, archive and excluded ones never show.
  folders() {
    if (!this.folderList) {
      this.folderList = (this.app.vault.getAllFolders?.() || []).map(folder => folder.path).filter((path) => {
        if (!path || path === "/") return false;
        try { this.plugin.validateNotePath(`${path}/Untitled.md`); return true; } catch { return false; }
      }).sort((a, b) => a.localeCompare(b));
    }
    return this.folderList;
  }

  pathProblem() {
    const title = this.noteTitle.trim();
    if (!title) return t("Enter a title.");
    if (/[\\/]/.test(title)) return t("A title cannot contain / or \\.");
    const path = this.path;
    try { this.plugin.validateNotePath(path); } catch (error) { return messageOf(error); }
    const parent = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
    if (parent && !(this.app.vault.getAbstractFileByPath(parent) instanceof TFolder)) return t("The folder “{folder}” does not exist.", { folder: parent });
    if (this.app.vault.getAbstractFileByPath(path)) return t("This folder already has a note with this title.");
    return "";
  }

  render() {
    const actor = this.plugin.getActor(), members = this.plugin.getMembers();
    if (this.changedSince("authors", [actor, this.authors, members])) this.renderAuthors(actor, members);
    const problem = this.problem = actor ? this.pathProblem() : t("Refresh your identity before creating a note.");
    this.pathEl.empty();
    if (problem) this.pathEl.createDiv({ cls: "orbit-identity-validation", text: problem, attr: { "data-state": "error" } });
    else {
      this.pathEl.createSpan({ cls: "orbit-identity-path-label", text: t("Will create") });
      this.pathEl.createSpan({ cls: "orbit-identity-path-value", text: this.path });
    }
    this.createButton.disabled = this.busy || !!problem;
    this.createButton.setAttribute("aria-busy", String(this.busy));
    this.createButton.setText(this.busy ? t("Creating…") : t("Create"));
  }

  renderAuthors(actor, members) {
    this.authorsEl.empty();
    if (actor) personTag(this.authorsEl, actor, members, { note: t("You") });
    for (const login of this.authors) {
      personTag(this.authorsEl, login, members, { remove: () => { this.authors = this.authors.filter(item => item !== login); this.render(); this.addButton.focus(); } });
    }
  }

  async submit() {
    if (this.busy) return;
    const actor = this.plugin.getActor(), path = this.path, authors = [...this.authors];
    const problem = actor ? this.pathProblem() : "";
    if (problem) { this.errorEl.setText(problem); return; }
    this.busy = true;
    this.errorEl.empty();
    this.render();
    let file;
    try {
      file = await this.plugin.createAttributedNote(path, actor, () => !this.closed);
    } catch (error) {
      this.showError(error);
    } finally {
      this.busy = false;
      if (!this.closed) this.render();
    }
    if (!file || this.plugin.disposed) return;
    const shouldOpen = !this.closed;
    this.close();
    // Co-authors are explicit additions after the single create, like the + in the note's Author property.
    for (const member of authors) {
      try { await this.plugin.request({ operation: "document.author", path: file.path, member }); }
      catch (error) { this.plugin.notifyError(new Error(t("The note was created, but {name} could not be added as an author: {error}", { name: member, error: messageOf(error) }))); break; }
    }
    // Opening the new note is the confirmation; no success toast.
    if (shouldOpen) {
      try { await this.app.workspace.getLeaf(false).openFile(file); }
      catch (error) { this.plugin.notifyError(new Error(t("The note was created, but could not be opened: {error}", { error: messageOf(error) }))); }
    }
  }
}

// Read-only member card: the fallback target of a mention click when Board is unavailable.
class MemberProfileModal extends IdentityModal {
  constructor(plugin, login) { super(plugin); this.login = login; }

  onOpen() {
    super.onOpen();
    this.frame(t("Member profile"));
    this.hero = this.contentEl.createDiv({ cls: "orbit-ui-modal-hero orbit-identity-hero" });
    this.aliasesEl = this.contentEl.createDiv();
    this.statsEl = this.section("", "orbit-identity-work");
    this.statsList = this.statsEl.createDiv({ cls: "orbit-identity-stats" });
    this.footerEl = this.footer();
    this.watch(() => this.render());
    this.focusAfterOpen(this.primaryButton);
  }

  // Open tasks and mentions assigned to this member, counted the way Board splits its tabs.
  counts() {
    try {
      let tasks = 0, mentions = 0;
      for (const record of this.plugin.api.list("task")) {
        const people = record.assignees || record.values.assignees || (record.values.assignee ? [record.values.assignee] : []);
        if (record.values.archived || ["done", "canceled"].includes(record.values.status) || !people.includes(this.login)) continue;
        if (["mention", "request"].includes(record.nativeKind)) mentions += 1; else tasks += 1;
      }
      return { tasks, mentions };
    } catch { return null; }
  }

  render() {
    const plugin = this.plugin, actor = plugin.getActor(), members = plugin.getMembers();
    const member = members.find(item => item.id === this.login), label = member?.label || this.login;
    const admin = plugin.isAdmin(this.login);
    if (this.changedSince("hero", [label, actor, member?.joined, !!member, member?.aliases || [], members.map(item => item.id), admin])) {
      const meta = personHero(this.hero, this.login, label, members);
      meta.createSpan({ text: `@${this.login}` });
      if (this.login === actor) chip(meta, t("You"), "accent");
      else if (!member) chip(meta, t("Not in the roster"), "gray");
      else if (member.joined === false) chip(meta, t("Not joined"), "gray");
      if (admin) chip(meta, t("Admin"), "purple", "shield");
      this.aliasesEl.empty();
      const aliases = (member?.aliases || []).filter(alias => alias !== label);
      if (aliases.length) {
        const row = this.aliasesEl.createDiv({ cls: "orbit-identity-aliases" });
        row.createSpan({ cls: "orbit-identity-aliases-label", text: t("Also known as") });
        for (const alias of aliases) chip(row, alias, "gray");
      }
    }
    const counts = this.counts();
    if (this.changedSince("stats", counts)) {
      this.statsList.empty();
      for (const [key, name] of [["tasks", t("Open tasks")], ["mentions", t("Mentions")]]) {
        const stat = this.statsList.createDiv({ cls: "orbit-identity-stat" });
        stat.createDiv({ cls: "orbit-identity-stat-value", text: counts ? String(counts[key]) : "–" });
        stat.createDiv({ cls: "orbit-identity-stat-label", text: name });
      }
    }
    const board = this.app.plugins?.plugins?.["orbit-board"]?.api;
    const tasks = this.plugin.memberTaskFile?.(this.login) ?? this.app.vault.getAbstractFileByPath(folderPaths(this.login, label, this.plugin.settings).tasksPath);
    if (this.changedSince("actions", [typeof board?.openForMember, tasks?.path || "", actor])) {
      this.footerEl.empty();
      this.footerEl.createDiv({ cls: "orbit-ui-spacer" });
      if (tasks?.extension === "md") button(this.footerEl, t("Open task list"), () => { this.close(); void this.app.workspace.getLeaf(false).openFile(tasks).catch(error => this.plugin.notifyError(error)); }, { quiet: true, icon: "file-text" });
      if (this.login === actor) button(this.footerEl, t("Edit my alias"), () => { this.close(); this.plugin.openMemberCard(); }, { quiet: true });
      this.primaryButton = null;
      if (typeof board?.openForMember === "function") {
        this.primaryButton = button(this.footerEl, t("View on the board"), () => { this.close(); Promise.resolve().then(() => board.openForMember(this.login)).catch(error => this.plugin.notifyError(error)); }, { primary: true, icon: "kanban-square" });
      }
    }
  }
}

const PERMISSION_HELP = Object.freeze({
  team: "Every member can edit.",
  participants: "Only the owner, assignees and the editors chosen below can edit.",
  owner: "Only the owner can edit.",
});

// Priority for everyone who may edit; permission and editors for the owner only. Writes use document.update.
class DocumentPolicyModal extends IdentityModal {
  constructor(plugin, file) { super(plugin); this.file = file; this.base = null; this.draft = null; }

  onOpen() {
    super.onOpen();
    this.frame(t("Document priority and permission"));
    const hero = this.contentEl.createDiv({ cls: "orbit-ui-modal-hero" });
    const meta = hero.createDiv({ cls: "orbit-ui-meta orbit-identity-file" });
    setIcon(meta.createSpan({ cls: "orbit-identity-file-icon", attr: { "aria-hidden": "true" } }), "file-text");
    meta.createSpan({ cls: "orbit-ui-path orbit-ui-meta-plain", text: this.file.path, attr: { title: this.file.path } });
    this.notices = this.contentEl.createDiv({ cls: "orbit-identity-banners" });
    this.form = this.contentEl.createEl("dl", { cls: "orbit-ui-props orbit-identity-policy" });
    this.errorEl = this.errorArea();
    const footer = this.footer();
    footer.createDiv({ cls: "orbit-ui-spacer" });
    button(footer, t("Cancel"), () => this.close(), { quiet: true });
    this.saveButton = button(footer, t("Save"), () => { void this.submit(); }, { primary: true });
    this.saveButton.disabled = true;
    void this.load();
  }

  async read() {
    this.plugin.assertActive(); this.plugin.validateNotePath(this.file.path);
    const raw = await this.app.vault.read(this.file);
    return { raw, policy: documentPolicy(splitFrontmatter(raw, parseYaml).properties) };
  }

  async load() {
    try {
      const { policy } = await this.read();
      if (this.closed) return;
      this.base = policy;
      this.draft = { priority: policy.values.priority, permission: policy.values.permission, editors: [...policy.values.editors] };
      this.render();
      this.priorityButtons.find(item => item.getAttribute("aria-pressed") === "true" && !item.disabled)?.focus();
    } catch (error) { this.showError(error); }
  }

  render() {
    if (!this.base || this.closed) return;
    const actor = this.plugin.getActor(), members = this.plugin.getMembers(), owner = this.base.values.owner;
    const editable = canEdit(this.base, actor), policy = canChangePolicy(this.base, actor);
    this.notices.empty();
    if (!owner) banner(this.notices, "info", t("This document has no recorded owner, so who may edit it cannot be restricted."));
    else if (!editable) banner(this.notices, "warning", t("You do not have permission to edit this document."));
    this.form.empty();
    const row = (label) => { this.form.createEl("dt", { text: label }); return this.form.createEl("dd"); };
    const ownerCell = row(t("Document owner"));
    if (owner) personTag(ownerCell, owner, members, { note: owner === actor ? t("You") : "" });
    else ownerCell.createSpan({ cls: "orbit-identity-muted", text: t("Not recorded") });

    const priorities = row(t("Priority")).createDiv({ cls: "orbit-ui-segmented orbit-identity-priority", attr: { role: "group", "aria-label": t("Priority") } });
    this.priorityButtons = PRIORITIES.map((priority) => {
      const option = priorities.createEl("button", { text: t(PRIORITY_LABELS[priority]), attr: { "data-priority": priority, "aria-pressed": String(this.draft.priority === priority) } });
      option.type = "button";
      option.disabled = !editable;
      option.addEventListener("click", () => {
        this.draft.priority = priority;
        for (const item of this.priorityButtons) item.setAttribute("aria-pressed", String(item === option));
        this.update();
      });
      return option;
    });

    const choices = row(t("Permissions")).createDiv({ cls: "orbit-identity-choices", attr: { role: "radiogroup", "aria-label": t("Permissions") } });
    for (const permission of PERMISSIONS) {
      const option = choices.createEl("label", { cls: "orbit-identity-choice" });
      const radio = option.createEl("input", { type: "radio", attr: { name: "orbit-identity-permission" } });
      radio.value = permission;
      radio.checked = this.draft.permission === permission;
      radio.disabled = !policy;
      radio.addEventListener("change", () => { if (!radio.checked) return; this.draft.permission = permission; this.renderEditors(policy, members); this.update(); });
      const copy = option.createDiv({ cls: "orbit-identity-choice-copy" });
      copy.createDiv({ cls: "orbit-identity-choice-title", text: t(PERMISSION_LABELS[permission]) });
      copy.createDiv({ cls: "orbit-identity-choice-help", text: t(PERMISSION_HELP[permission]) });
    }
    if (owner && editable && !policy) choices.createDiv({ cls: "orbit-ui-field-help", text: t("Only the owner can change who may edit.") });
    this.editorsLabel = this.form.createEl("dt", { text: t("Editors") });
    this.editorsCell = this.form.createEl("dd");
    const people = this.editorsCell.createDiv({ cls: "orbit-identity-people" });
    this.editorsList = people.createDiv({ cls: "orbit-identity-people-list" });
    this.chooseButton = policy ? button(people, t("Choose members"), () => pickMembers(this.app, this.draft.editors, (selected) => { this.draft.editors = selected; this.renderEditors(policy, members); this.update(); }), { quiet: true, icon: "user-plus" }) : null;
    this.chooseButton?.addClass("mod-small");
    this.renderEditors(policy, members);
    this.update();
  }

  // Editors matter only for "Participants only"; the row stays hidden otherwise.
  renderEditors(policy, members) {
    const hidden = this.draft.permission !== "participants";
    this.editorsLabel.hidden = hidden; this.editorsCell.hidden = hidden;
    this.editorsList.empty();
    for (const login of this.draft.editors) {
      const remove = policy ? () => { this.draft.editors = this.draft.editors.filter(item => item !== login); this.renderEditors(policy, members); this.update(); this.chooseButton?.focus(); } : null;
      personTag(this.editorsList, login, members, { remove });
    }
    if (!this.draft.editors.length) this.editorsList.createSpan({ cls: "orbit-identity-muted", text: t("No editors chosen") });
  }

  patch() {
    if (!this.base) return {};
    const values = this.base.values, patch = {};
    if (this.draft.priority !== values.priority) patch.priority = this.draft.priority;
    if (this.draft.permission !== values.permission) patch.permission = this.draft.permission;
    if (JSON.stringify([...this.draft.editors].sort()) !== JSON.stringify([...values.editors].sort())) patch.editors = [...this.draft.editors];
    return patch;
  }

  update() {
    if (!this.saveButton) return;
    this.saveButton.disabled = this.busy || !Object.keys(this.patch()).length;
    this.saveButton.setAttribute("aria-busy", String(this.busy));
  }

  async submit() {
    const patch = this.patch();
    if (this.busy || !Object.keys(patch).length) return;
    this.busy = true; this.errorEl.empty(); this.update();
    try {
      // Flush this note's pending editor text so the guarded write does not refuse an autosave gap.
      for (const leaf of this.app.workspace.getLeavesOfType?.("markdown") || []) if (leaf.view?.file === this.file && typeof leaf.view.save === "function") await leaf.view.save();
      // Unrelated edits (for example a Git sync) need no review; changed policy values do.
      const { raw, policy } = await this.read();
      if (JSON.stringify(policy.values) !== JSON.stringify(this.base.values)) {
        this.base = policy; this.render();
        throw new Error(t("This note's priority or permission changed meanwhile. Review the current values and save again."));
      }
      await this.plugin.request({ operation: "document.update", path: this.file.path, patch, expectedHash: digest(raw) });
      this.close();
    } catch (error) { this.showError(error); }
    finally { this.busy = false; if (!this.closed) this.update(); }
  }
}

class IdentitySettingsTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display() {
    this.hide();
    const container = this.containerEl;
    container.empty();
    container.addClass("orbit-identity-settings");
    this.stateEl = container.createDiv({ cls: "orbit-identity-settings-state", attr: { "aria-live": "polite" } });
    this.stateRevision = null;
    this.unsubscribe = this.plugin.subscribe(() => { this.renderState(); this.renderTeam(); });
    this.renderState();
    const draft = { ...this.plugin.settings, excludedFolders: [...this.plugin.settings.excludedFolders] };
    let exclusions = draft.excludedFolders.join("\n");
    let statusEl = null;
    this.dirty = false;
    // Edits stay a draft until saved; say so next to the save button.
    const edited = () => { this.dirty = true; if (statusEl) { statusEl.setText(t("Unsaved changes.")); statusEl.dataset.state = "pending"; } };
    const heading = (name) => new Setting(container).setName(name).setHeading();
    // A member under team settings: the shared preferences are read-only here (their local keys stay editable).
    const team = teamSettings(this.app, "orbit-identity"), locked = Boolean(team?.managed && !team.editable);
    const localKeys = new Set(Array.isArray(team?.local) ? team.local : []), lockedKey = key => locked && !localKeys.has(key);
    const lock = (key, control) => { if (lockedKey(key)) control.setDisabled?.(true); return control; };
    if (locked) {
      const maintainers = (Array.isArray(team.maintainers) ? team.maintainers : []).map(login => `@${login}`).join(", ");
      banner(container, "info", t("Team settings · managed by {maintainers}", { maintainers: maintainers || "—" }));
    }

    heading(t("Identity"));
    new Setting(container).setName(t("GitHub identity")).setDesc(t("Read from the GitHub noreply address in this vault's Git user.email. There is no manual login, role or token."))
      .addButton(control => control.setButtonText(t("Refresh identity")).onClick(() => { void this.plugin.refreshFromCommand(); }))
      .addButton(control => control.setButtonText(t("Identity and members")).onClick(() => this.plugin.openOverview()));
    new Setting(container).setName(t("My alias")).setDesc(t("The name teammates see and @-mention. Changing it keeps your Git login and earlier mentions."))
      .addButton(control => control.setButtonText(t("Edit my alias")).onClick(() => this.plugin.openMemberCard()));
    new Setting(container).setName(t("Language")).setDesc(t("Language of the Orbit collaboration plugins and Orbit Split View. Member aliases and note content are not translated."))
      .addDropdown(control => lock("language", control.addOption("zh-CN", t("Simplified Chinese")).addOption("en", t("English")).setValue(draft.language).onChange(value => { draft.language = value; edited(); })));

    heading(t("New notes"));
    new Setting(container).setName(t("Automatically record document authors"))
      .setDesc(t("Notes you create on this device in the Human section record you as author at once. When you change a note's text in the Human section, you join its authors and its update date becomes today, without interrupting your typing; if you undo the change, both go back. In the Agent section only the dates follow your edits. Notes from Git and imports are never relabeled."))
      .addToggle(toggle => lock("autoAttributeNewNotes", toggle.setValue(draft.autoAttributeNewNotes).onChange(value => { draft.autoAttributeNewNotes = value; edited(); })));
    new Setting(container).setName(t("Attribute new notes from the folder menu"))
      .setDesc(t("Adds “New attributed Markdown note” to the folder context menu."))
      .addToggle(toggle => lock("enableFolderAttribution", toggle.setValue(draft.enableFolderAttribution).onChange(value => { draft.enableFolderAttribution = value; edited(); })));
    new Setting(container).setName(t("Default new-note folder"))
      .setDesc(t("Where “Create attributed Markdown note” starts. An existing folder, without a trailing /; empty means the vault root."))
      .addText(text => lock("defaultFolder", text.setValue(draft.defaultFolder).setPlaceholder(t("Notes")).onChange(value => { draft.defaultFolder = value; edited(); })));

    heading(t("Reminders"));
    new Setting(container).setName(t("Enable local reminders"))
      .setDesc(t("Show reminders from the collaboration records on this device. Acknowledging a reminder archives it on all your devices; it confirms delivery to no one."))
      .addToggle(toggle => lock("remindersEnabled", toggle.setValue(draft.remindersEnabled).onChange(value => { draft.remindersEnabled = value; edited(); })));

    // Text width: team settings; each device's own width stays in its local storage (orbit-collab-core/text-width.js).
    heading(t("Text width"));
    new Setting(container).setName(t("Show the text width slider"))
      .setDesc(t("A slider and its value in the status bar set how wide notes are on this device. Each device keeps its own width; clicking the value goes back to the team default."))
      .addToggle(toggle => lock("textWidthSlider", toggle.setValue(draft.textWidthSlider).onChange(value => { draft.textWidthSlider = value; edited(); })));
    new Setting(container).setName(t("Team default width"))
      .setDesc(t("The width of devices that have not chosen their own: 0 is Obsidian's 700 px, each step adds 10 px, 100 is 1700 px."))
      .addSlider(slider => lock("textWidthDefault", slider.setLimits(textWidth.MIN, textWidth.MAX, 1).setValue(draft.textWidthDefault).setDynamicTooltip()
        .onChange(value => { draft.textWidthDefault = value; edited(); })));
    new Setting(container).setName(t("Slider length"))
      .setDesc(t("Length of the status-bar slider in pixels (60–240)."))
      .addSlider(slider => lock("textWidthSliderLength", slider.setLimits(textWidth.SLIDER_LENGTH.min, textWidth.SLIDER_LENGTH.max, 1).setValue(draft.textWidthSliderLength).setDynamicTooltip()
        .onChange(value => { draft.textWidthSliderLength = value; edited(); })));
    container.createEl("p", { cls: "orbit-identity-settings-note", text: t("The width applies only while Obsidian's “Readable line length” is on (Settings → Editor). A note can set its own width with the property editor-width (0–100).") });

    heading(t("Member folders"));
    new Setting(container).setName(t("Member root"))
      .setDesc(t("Where a member's folder is created: <member root>/<alias> (@<login>). Folders that already exist are found by their bindings wherever they are moved. Default: 团队/成员与分工."))
      .addText(text => lock("memberRoot", text.setValue(draft.memberRoot).setPlaceholder(DEFAULT_LAYOUT.memberRoot).onChange(value => { draft.memberRoot = value.trim(); edited(); })));
    new Setting(container).setName(t("Weekly folder"))
      .setDesc(t("Where a member's weekly folder is created: {member} is the member folder, {name} is “<alias> (@<login>)”. Default: 团队/进展汇报/周报/{name}; for a weekly folder inside the member folder: {member}/周报."))
      .addText(text => lock("weeklyFolder", text.setValue(draft.weeklyFolder).setPlaceholder(DEFAULT_LAYOUT.weeklyFolder).onChange(value => { draft.weeklyFolder = value.trim(); edited(); })));

    heading(t("Privacy"));
    new Setting(container).setName(t("Additional excluded folders"))
      .setDesc(t("One vault-relative folder per line, not case-sensitive. Orbit Identity never creates, attributes or relabels notes in these folders or below them. Obsidian's excluded files are honored too."))
      .addTextArea((text) => {
        text.setValue(exclusions).setPlaceholder(t("Personal\nResearch/Restricted")).onChange((value) => { exclusions = value; edited(); });
        text.inputEl.rows = 4;
        lock("excludedFolders", text);
      });

    const save = new Setting(container).setName(t("Save settings"))
      .setDesc(t("Saved in this plugin's data.json, never in the collaboration journal. Where Orbit Sync shares the team settings, the maintainers' values apply to every member and arrive here on their own."));
    const allLocked = ["language", "autoAttributeNewNotes", "enableFolderAttribution", "defaultFolder", "remindersEnabled", "excludedFolders", "memberRoot", "weeklyFolder", ...textWidth.KEYS].every(lockedKey);
    save.addButton((control) => control.setButtonText(t("Save")).setCta().setDisabled(allLocked).onClick(async () => {
      control.setDisabled(true);
      statusEl.setText(""); delete statusEl.dataset.state;
      try {
        draft.excludedFolders = exclusions.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
        await this.plugin.savePreferences(draft);
        if (!this.plugin.disposed) { this.saved = true; this.display(); }
      } catch (error) {
        statusEl.setText(messageOf(error)); statusEl.dataset.state = "error";
      } finally { control.setDisabled(false); }
    }));
    // Inline confirmation survives the re-render after saving; no toast.
    statusEl = save.infoEl.createDiv({ cls: "orbit-identity-settings-status", attr: { role: "status", "aria-live": "polite" } });
    this.saveStatusEl = statusEl;
    if (this.saved) { statusEl.setText(t("Settings saved.")); statusEl.dataset.state = "saved"; this.saved = false; }

    // The team's decision settings are shared by every member (the store's team.json), not this device's: they
    // save at once. ("Team settings" is Orbit Sync's shared Obsidian configuration.)
    heading(t("Team decisions")).setDesc(t(this.plugin.getActor() ? "Shared with every member through {path}, and saved at once."
      : "Shared with every member through {path}. Refresh your GitHub identity to change them.", { path: place("team") }));
    this.teamEl = container.createDiv({ cls: "orbit-identity-team" });
    this.teamRevision = null;
    this.teamConfirm = 0;
    this.teamRef = this.app.workspace.on("orbit-team:changed", () => this.renderTeam());
    this.renderTeam();
    // Where the shared records live (store layout 1 or 2), who is ready for layout 2, and the tie-breaker's move.
    heading(t("Store layout")).setDesc(t("Where Orbit keeps the team's shared records. Shared with every member through the vault."));
    this.storeEl = container.createDiv({ cls: "orbit-identity-store" });
    this.storeRevision = null; this.storeConfirm = false;
    this.storeRef = this.app.workspace.on("orbit-store:changed", () => this.renderStore());
    this.storeTeamRef = this.app.workspace.on("orbit-team:changed", () => this.renderStore());
    this.renderStore();
    container.createEl("p", { cls: "orbit-identity-settings-footnote", text: t("The journal is checked every 5 seconds and when the window gets focus. Orbit never commits, pulls or pushes. Board's folder control sets which folders are scanned.") });
  }

  // The settings changed outside this tab (the team settings arrived): an open tab without edits shows them at once; one
  // with unsaved edits keeps the draft and says so.
  settingsChanged() {
    if (!this.containerEl?.isConnected || !this.saveStatusEl) return;
    if (!this.dirty) { this.display(); return; }
    this.saveStatusEl.setText(t("The team settings changed meanwhile. Reopen the settings to see them, or save to keep your draft."));
    this.saveStatusEl.dataset.state = "pending";
  }

  // The team's tie-breaker, and decision format 2 (editing and links) with each member's recorded devices. Once a
  // tie-breaker is named only they change these settings (setTeam refuses anyone else), so for everyone else the section
  // says so and stays read-only. Turning format 2 on asks once; when a member still waits for an update it names them
  // and asks a second time before going ahead without them (setTeam's force). The last step says what happens to devices
  // still on an older build and asks the maintainer to confirm that members who use several devices updated each of them
  // (devices on older builds never record themselves). Once on it only says who switched it on and when.
  renderTeam() {
    const plugin = this.plugin, box = this.teamEl;
    if (!box || plugin.disposed) return;
    let readiness = { ready: [], waiting: [], devices: [], members: [] };
    try { readiness = plugin.readiness(); } catch { /* Identity is unloading. */ }
    const team = plugin.team(), problem = plugin.teamState?.problem || "", actor = plugin.getActor(), members = plugin.getMembers(), locale = plugin.settings.language === "en" ? "en-US" : "zh-CN";
    const admins = plugin.admins();
    if (team.decisionFormat >= 2 || !this.teamConfirm) { this.teamConfirm = 0; this.teamChecked = false; }
    const revision = JSON.stringify([team, problem, actor, readiness, members.map(member => [member.id, member.label]), this.teamConfirm, this.teamChecked, this.teamBusy, this.teamError, this.teamNotice, locale, admins]);
    if (this.teamRevision === revision) return;
    this.teamRevision = revision;
    box.empty();
    const label = login => members.find(member => member.id === login)?.label || login;
    // "Bob and Carol" / "Bob 和 Carol": the locale's list, with a space between Chinese and Latin words as the catalogs write.
    const people = logins => {
      let list = logins.map(label).join(", ");
      try { list = new Intl.ListFormat(locale, { type: "conjunction" }).format(logins.map(label)); } catch { /* Keep the plain list. */ }
      return list.replace(/([一-鿿])([A-Za-z0-9@])/g, "$1 $2").replace(/([A-Za-z0-9])([一-鿿])/g, "$1 $2");
    };
    const when = iso => { const date = new Date(iso || ""); return Number.isFinite(date.getTime()) ? date.toLocaleString(locale, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) : ""; };
    // Once team.json names a tie-breaker, only they change it.
    const guard = !problem && team.tieBreaker && actor && actor !== team.tieBreaker ? team.tieBreaker : "";
    const locked = !actor || Boolean(problem) || Boolean(this.teamBusy) || Boolean(guard);
    if (problem) {
      banner(box, "warning", team.tieBreaker
        ? t("The team settings in {path} are invalid, so Orbit keeps the last valid tie-breaker (@{login}) and turns decision editing off until the file is repaired: {error}", { path: place("team"), login: team.tieBreaker, error: problem })
        : t("The team settings in {path} are invalid, so Orbit uses the defaults (no tie-breaker, decision editing off): {error}", { path: place("team"), error: problem }), t("Repair or remove the file, then change the settings here."));
    } else if (guard) box.createDiv({ cls: "orbit-identity-team-guard", text: t("Only the tie-breaker @{login} can change the team settings.", { login: guard }) });
    // The admins (the maintainers in Orbit Sync's team file). Their changes to others' items need no member update.
    const adminSetting = new Setting(box).setName(t("Admins")).setDesc(admins.length
      ? t("{members} may resolve, delete and restore others' comments (never change their words) and change others' tasks, documents and decisions.", { members: people(admins) })
      : t("Nobody: Orbit Sync's team file names no maintainers."));
    adminSetting.settingEl.addClass("orbit-identity-team-admins");
    // Each member with their recorded devices (Identity's readiness records), ready members first.
    const roster = Array.isArray(readiness.members) ? readiness.members : [...readiness.ready, ...readiness.waiting].map(login => ({ login, ready: readiness.ready.includes(login),
      devices: readiness.devices.filter(device => device.login === login).map(device => ({ ...device, recordedAt: device.at })) }));
    const readyDevices = member => (member.devices || []).filter(device => device.decisionFormat >= 2);

    // Only the current tie-breaker's choices count (Identity reads tie-breaks by team.json's tie-breaker), so changing it
    // says what happens to the ties already broken.
    const breaker = new Setting(box).setName(t("Tie-breaker"))
      .setDesc(t("Breaks ties in single-choice votes, also on other members' votes. With nobody chosen, each vote's owner breaks its ties."));
    breaker.settingEl.addClass("orbit-identity-team-breaker");
    breaker.descEl.createDiv({ cls: "orbit-identity-team-warning", text: t("When you change the tie-breaker, the ties the previous tie-breaker broke no longer count: the new tie-breaker breaks them again.") });
    const current = breaker.controlEl.createDiv({ cls: "orbit-identity-team-current" });
    if (team.tieBreaker) personTag(current, team.tieBreaker, members, { remove: locked ? null : () => { void this.saveTeam({ tieBreaker: "" }).catch(() => {}); } });
    else current.createSpan({ cls: "orbit-identity-team-none", text: t("Not chosen") });
    breaker.addButton(control => control.setButtonText(t(team.tieBreaker ? "Change tie-breaker" : "Choose tie-breaker")).setDisabled(locked)
      .onClick(() => pickMember(this.app, login => this.saveTeam({ tieBreaker: login }))));

    const format = new Setting(box).setName(t("Decision format 2 (editing and links)"));
    format.settingEl.addClass("orbit-identity-team-format");
    if (team.decisionFormat >= 2) {
      format.setDesc(t("On since {date}, switched on by {name}. Owners edit their votes in place, decisions link tasks, pages and other decisions, and the tie-breaker breaks ties on other members' votes.",
        { date: when(team.decisionFormatAt), name: label(team.decisionFormatBy) }));
      chip(format.controlEl, t("On"), "green", "check");
    } else {
      format.setDesc(t("Lets owners edit their votes in place (question, options, rules, voters and deadline) and link decisions to tasks, pages and other decisions, and lets the tie-breaker break ties on other members' votes. Once on, it stays on."));
      format.addButton(control => {
        // Switching needs known members: without them nobody is known to be ready (setTeam refuses it too).
        control.setButtonText(t("Turn on")).setDisabled(locked || !roster.length || this.teamConfirm > 0).onClick(() => {
          Object.assign(this, { teamConfirm: 1, teamChecked: false, teamError: "", teamNotice: "", teamFocus: true }); this.renderTeam();
        });
        control.buttonEl.setAttribute("aria-expanded", String(this.teamConfirm > 0));
      });
    }

    // Before switching: each member's devices that record a build reading format 2 (when each recorded itself with that
    // build), and who still waits for an update.
    const list = box.createDiv({ cls: "orbit-identity-readiness" });
    list.createDiv({ cls: "orbit-identity-readiness-title", text: t("Members' Orbit builds") });
    for (const member of [...roster.filter(item => item.ready), ...roster.filter(item => !item.ready)]) {
      const row = list.createDiv({ cls: "orbit-identity-readiness-row", attr: { "data-ready": String(Boolean(member.ready)) } });
      const head = row.createDiv({ cls: "orbit-identity-readiness-head" });
      personTag(head, member.login, members);
      chip(head, t(member.ready ? "Ready" : "Needs an update"), member.ready ? "green" : "orange");
      const devices = readyDevices(member);
      if (!devices.length) row.createDiv({ cls: "orbit-identity-readiness-meta", text: t("No device runs a build that reads format 2 yet.") });
      for (const device of devices) row.createDiv({ cls: "orbit-identity-readiness-meta", text: `${device.build} · ${t("Recorded with this build")} ${when(device.recordedAt)}`.trim() });
    }
    if (!roster.length) list.createDiv({ cls: "orbit-identity-readiness-meta", text: t("No members yet. Teammates appear here after they join and sync.") });

    if (this.teamConfirm && team.decisionFormat < 2) {
      const panel = box.createDiv({ cls: "orbit-identity-team-confirm" }), waiting = people(readiness.waiting);
      // Step 1 names who still waits; step 2 confirms going ahead without them. The last step says what happens to
      // devices on older builds and needs the maintainer's check, with every member, of all their devices.
      let label = "Turn on", run = () => { void this.saveTeam({ decisionFormat: 2 }).catch(() => {}); }, tone = "primary", last = true;
      if (this.teamConfirm === 1 && readiness.waiting.length) {
        banner(panel, "warning", t("{members} still run an older Orbit build. Until they update, their Orbit stops syncing the shared log: it shows an error and cannot comment, vote or change tasks and decisions.", { members: waiting }),
          t("Ask them to update Orbit first; each name leaves this list once its device runs the new build."));
        label = "Turn on anyway"; tone = ""; last = false;
        run = () => { this.teamConfirm = 2; this.teamFocus = true; this.renderTeam(); };
      } else if (this.teamConfirm === 1) {
        banner(panel, "info", t("Every member has at least one device on a build that reads decision format 2. Any other device still on an older build stops syncing the shared log until it updates. Once on, it cannot be switched off."));
      } else {
        banner(panel, "error", t("Turn on decision format 2 before {members} update? Their Orbit stops syncing the shared log until they do.", { members: waiting }));
        label = "Turn on now"; tone = "danger";
        run = () => { void this.saveTeam({ decisionFormat: 2, force: true }).catch(() => {}); };
      }
      let go = null, tick = null;
      if (last) {
        // Orbit sees only devices that recorded a new build (older builds never record themselves): the maintainer checks
        // every member's devices.
        panel.createDiv({ cls: "orbit-identity-team-several", text: t("Check with every member that each device they use Orbit on runs the new build: {members}.", { members: people(roster.map(member => member.login)) }) });
        const check = panel.createEl("label", { cls: "orbit-identity-team-check" });
        tick = check.createEl("input", { type: "checkbox" });
        tick.checked = Boolean(this.teamChecked);
        tick.disabled = locked;
        check.createSpan({ text: t("I checked with every member that each of their devices runs the new build.") });
        tick.addEventListener("change", () => { this.teamChecked = tick.checked; if (go) go.disabled = locked || !tick.checked; });
      }
      const actions = panel.createDiv({ cls: "orbit-identity-team-actions" });
      button(actions, t("Cancel"), () => { this.teamConfirm = 0; this.renderTeam(); }, { quiet: true }).disabled = Boolean(this.teamBusy);
      go = button(actions, t(label), run, { primary: tone === "primary" });
      if (tone === "danger") go.addClass("mod-danger");
      go.disabled = locked || (last && !this.teamChecked);
      (tick || go).dataset.teamFocus = "true";
    }
    const status = box.createDiv({ cls: "orbit-identity-settings-status", attr: { role: "status", "aria-live": "polite" } });
    if (this.teamError) { status.setText(this.teamError); status.dataset.state = "error"; }
    else if (this.teamNotice) { status.setText(this.teamNotice); status.dataset.state = "saved"; }
    if (this.teamFocus) { this.teamFocus = false; box.querySelector("[data-team-focus]")?.focus(); }
  }

  // Writes the team settings; the outcome shows under the section (and a refusal also in the member picker).
  // The store layout: layout 1 (Agent/collaboration/) or layout 2 (collaboration/), each member's readiness for layout 2,
  // and for the tie-breaker the move, confirmed once more when members still wait for 0.0.6.
  renderStore() {
    const plugin = this.plugin, box = this.storeEl;
    if (!box || plugin.disposed) return;
    void plugin.storeStatus().then(status => {
      const members = plugin.getMembers(), actor = plugin.getActor(), locale = plugin.settings.language === "en" ? "en-US" : "zh-CN";
      const revision = JSON.stringify([status, actor, this.storeConfirm, this.storeBusy, locale]);
      if (!box.isConnected || this.storeRevision === revision) return;
      this.storeRevision = revision;
      box.empty();
      const when = iso => { const date = new Date(iso || ""); return Number.isFinite(date.getTime()) ? date.toLocaleString(locale, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) : ""; };
      const label = login => members.find(member => member.id === login)?.label || login;
      const current = new Setting(box).setName(t("Store layout"));
      if (status.layout === 2) {
        current.setDesc(status.movedBy ? t("The shared records are in {path} at the vault root, grouped into team, records, log, state and reports. Moved by {name} on {date}.", { path: `${rootOf(2)}/`, name: label(status.movedBy), date: when(status.movedAt) })
          : t("The shared records are in {path} at the vault root, grouped into team, records, log, state and reports.", { path: `${rootOf(2)}/` }));
        chip(current.controlEl, t("Layout 2"), "green", "check");
        if (status.legacy) banner(box, "info", t("{count} file(s) that older Orbit builds wrote are still in {path}.", { count: status.legacy, path: `${LEGACY_ROOT}/` }),
          t("Orbit moves them into place on its own; a file that differs from its copy stays for review."));
      } else {
        current.setDesc(t("The shared records are in {path}. Orbit Collab 0.0.6 can move them to {target} at the vault root, grouped by kind, once every member runs 0.0.6 or later. Older builds read only {path}.", { path: `${LEGACY_ROOT}/`, target: `${rootOf(2)}/` }));
        chip(current.controlEl, t("Layout 1"), "gray");
      }
      if (status.moving) banner(box, "info", status.progress?.total ? t("Moving Orbit's shared records: {done} of {total} files…", status.progress) : t("Pausing Orbit Sync before the move…"));
      if (status.unfinished && !status.moving) banner(box, "warning", t("A store move stopped before it finished, so Orbit Sync stays paused on the tie-breaker's device."), t("The tie-breaker moves the store again to finish it."));
      if (status.error && !status.moving) banner(box, "error", status.error);
      if (status.last?.kept?.length) {
        const body = banner(box, "warning", t("{count} file(s) kept both copies because of a name clash:", { count: status.last.kept.length }));
        for (const item of status.last.kept.slice(0, 10)) body.createDiv({ cls: "orbit-identity-banner-fix", text: `${item.path} → ${item.target}` });
      }
      if (status.last?.unresolved?.length) {
        const body = banner(box, "warning", t("{count} link(s) in moved notes point to no file and stay as they were:", { count: status.last.unresolved.length }));
        for (const item of status.last.unresolved.slice(0, 10)) body.createDiv({ cls: "orbit-identity-banner-fix", text: `${item.path}: ${item.link}` });
      }
      if (status.layout === 1) {
        const list = box.createDiv({ cls: "orbit-identity-readiness" });
        list.createDiv({ cls: "orbit-identity-readiness-title", text: t("Members ready for layout 2") });
        for (const member of [...status.members.filter(item => item.ready), ...status.members.filter(item => !item.ready)]) {
          const row = list.createDiv({ cls: "orbit-identity-readiness-row", attr: { "data-ready": String(member.ready) } });
          const head = row.createDiv({ cls: "orbit-identity-readiness-head" });
          personTag(head, member.login, members);
          chip(head, t(member.ready ? "Ready" : "Needs an update"), member.ready ? "green" : "orange");
          row.createDiv({ cls: "orbit-identity-readiness-meta", text: member.builds.length ? member.builds.join(" · ") : t("No device has recorded its build yet.") });
          for (const device of member.waiting || []) row.createDiv({ cls: "orbit-identity-readiness-meta", text: t("Device {device} still runs {build}.", { device: device.device, build: device.build }) });
        }
        if (!status.members.length) list.createDiv({ cls: "orbit-identity-readiness-meta", text: t("No members yet. Teammates appear here after they join and sync.") });
        const breaker = status.tieBreaker, allowed = actor && breaker && actor === breaker;
        const move = new Setting(box).setName(t("Move the store")).setDesc(!breaker ? t("Choose the team's tie-breaker first: only the tie-breaker moves the store.")
          : allowed ? t("Pauses Orbit Sync, moves every file into {target} as one commit, then resumes the sync. Every member's Orbit switches after their next sync.", { target: `${rootOf(2)}/` })
            : t("Only the tie-breaker @{login} can move the store.", { login: breaker }));
        const run = force => { this.storeBusy = true; this.storeConfirm = false; this.renderStore();
          void plugin.migrateStore(force ? { force: true } : {}).catch(() => {}).finally(() => { this.storeBusy = false; this.storeRevision = null; this.renderStore(); }); };
        if (this.storeConfirm && status.waiting.length) {
          banner(box, "warning", t("{members} still run an older Orbit build, which reads only {path}. Until they update, their Orbit shows none of the moved records and writes new ones into the old folder.", {
            members: status.waiting.map(label).join(", "), path: `${LEGACY_ROOT}/` }), t("Ask them to update Orbit first; each name turns ready once its device runs 0.0.6."));
          move.addButton(control => control.setButtonText(t("Cancel")).onClick(() => { this.storeConfirm = false; this.renderStore(); }));
          move.addButton(control => control.setButtonText(t("Move anyway")).setWarning().setDisabled(Boolean(this.storeBusy)).onClick(() => run(true)));
        } else {
          move.addButton(control => control.setButtonText(t(status.unfinished ? "Finish the move" : "Move the store")).setCta()
            .setDisabled(!allowed || status.moving || Boolean(this.storeBusy))
            .onClick(() => { if (status.waiting.length) { this.storeConfirm = true; this.renderStore(); } else run(false); }));
        }
      }
    }).catch(() => { /* Identity is unloading. */ });
  }

  async saveTeam(patch) {
    this.teamBusy = true; this.teamError = ""; this.teamNotice = "";
    this.renderTeam();
    try {
      await this.plugin.setTeam(patch);
      this.teamConfirm = 0;
      this.teamNotice = t(Object.hasOwn(patch, "decisionFormat") ? "Decision format 2 is on for the team." : "Saved for the team.");
    } catch (error) { this.teamError = messageOf(error); throw error; }
    finally { this.teamBusy = false; this.renderTeam(); }
  }

  renderState() {
    const plugin = this.plugin, actor = plugin.getActor(), problems = plugin.problems();
    const label = plugin.getMembers().find(member => member.id === actor)?.label || actor;
    const revision = JSON.stringify([actor, label, problems]);
    if (!this.stateEl || this.stateRevision === revision) return;
    this.stateRevision = revision;
    this.stateEl.empty();
    if (problems.length) banner(this.stateEl, "error", t("Needs attention: {errors}", { errors: problems.join(" ") }), t("Open Identity and members to review the problem and refresh."));
    else if (actor) banner(this.stateEl, "success", t("Current identity: {name} · @{login}", { name: label, login: actor }));
    else banner(this.stateEl, "warning", t("No GitHub noreply identity yet."), t("Set this vault's Git user.email to your GitHub noreply address, then refresh."));
  }

  hide() {
    this.saveStatusEl = null;
    this.unsubscribe?.();
    this.unsubscribe = null;
    if (this.teamRef) this.app.workspace.offref(this.teamRef);
    this.teamRef = null;
    for (const ref of [this.storeRef, this.storeTeamRef]) if (ref) this.app.workspace.offref(ref);
    this.storeRef = this.storeTeamRef = null;
  }
}

module.exports = OrbitIdentityPlugin;
