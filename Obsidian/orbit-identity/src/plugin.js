"use strict";

const { Plugin, PluginSettingTab, Setting, Modal, Notice, TFolder, setIcon, parseYaml } = require("obsidian");
const { Journal, readIdentity, validLogin, safeNotePath } = require("./core");
const { WorkspaceService, localDate } = require("../../orbit-collab-core/workspace");
const { IdentityExtension } = require("../../orbit-collab-core/identity-extension");
const { ReminderService } = require("../../orbit-collab-core/reminders");
const { renderPerson, pickMember, pickMembers, validateAlias, mentionToken, personColor, MAX_ALIAS_LENGTH } = require("../../orbit-collab-core/people");
const { t, configureI18n } = require("../../orbit-collab-core/i18n");
const { assertPhysicalPath, splitFrontmatter, digest } = require("../../orbit-collab-core/markdown");
const { documentPolicy } = require("../../orbit-collab-core/document-metadata");
const { PRIORITIES, PERMISSIONS, canEdit, canChangePolicy } = require("../../orbit-collab-core/permissions");
const { folderPaths } = require("../../orbit-collab-core/member-folders");
const PRIORITY_LABELS = Object.freeze({ none: "None", low: "Low", medium: "Medium", high: "High", urgent: "Urgent" });
const PERMISSION_LABELS = Object.freeze({ team: "Team", participants: "Participants", owner: "Owner only" });

const POLL_MS = 5000;
const DEFAULT_SETTINGS = Object.freeze({
  enableFolderAttribution: false,
  autoAttributeNewNotes: true,
  remindersEnabled: true,
  defaultFolder: "",
  excludedFolders: [],
  language: "zh-CN",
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
  return t(error && typeof error.message === "string" ? error.message : "An unexpected error occurred.");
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
    || !Array.isArray(settings.excludedFolders) || settings.excludedFolders.length > 100 || !["zh-CN", "en"].includes(settings.language)) {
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
  };
}

function button(parent, text, action, primary = false) {
  const element = parent.createEl("button", { text: t(text), cls: primary ? "mod-cta" : "" });
  element.type = "button";
  element.addEventListener("click", action);
  return element;
}

class OrbitIdentityPlugin extends Plugin {
  async onload() {
    this.disposed = false;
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

    this.workspaceService = new WorkspaceService(this);
    this.commentsService = null;
    this.extension = new IdentityExtension(this);
    this.journal = new Journal({
      adapter: this.app.vault.adapter,
      externalTask: id => this.workspaceService.get(id),
      // Without a registered provider no document source is proven, so document comment writes fail closed.
      externalDocument: (values, id) => liveComments(this)?.sourceFor(values, id) || null,
      actor: () => this.getActor(),
      onChange: () => {
        if (this.disposed) return;
        this.changed();
        this.app.workspace.trigger("orbit-collab:changed");
      },
    });
    this.reminderService = new ReminderService(this);
    const api = {
      version: 1,
      getActor: () => this.getActor(),
      refresh: options => this.refresh(options),
      list: (kind) => { this.assertActive(); return kind === "task" ? [...this.workspaceService.list(), ...this.journal.list(kind).filter(r => !this.workspaceService.get(r.id))] : this.journal.list(kind); },
      get: (kind, id) => { this.assertActive(); return (kind === "task" && this.workspaceService.get(id)) || this.journal.get(kind, id); },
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
      errors: () => { this.assertActive(); return this.journal.errors(); },
    };
    // The current CommentsService that Orbit Comments registered, or null while that plugin is absent.
    Object.defineProperty(api, "comments", { enumerable: true, get: () => this.disposed ? null : liveComments(this) });
    this.api = Object.freeze(api);

    this.statusEl = this.addStatusBarItem();
    this.statusEl.addClass("orbit-identity-status");
    this.statusEl.setAttribute("role", "button");
    this.statusEl.setAttribute("tabindex", "0");
    this.statusDot = this.statusEl.createSpan({ cls: "orbit-identity-status-person", attr: { "aria-hidden": "true" } });
    this.statusText = this.statusEl.createSpan();
    this.registerDomEvent(this.statusEl, "click", () => this.openStatus());
    this.registerDomEvent(this.statusEl, "keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        this.openStatus();
      }
    });

    this.addSettingTab(new IdentitySettingsTab(this.app, this));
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
    this.pollInterval = window.setInterval(() => { void this.backgroundRefresh(false); }, POLL_MS);
    this.registerInterval(this.pollInterval);
    this.registerDomEvent(window, "focus", () => { void this.backgroundRefresh(true); });
    this.changed(true);
    this.app.workspace.onLayoutReady(() => {
      if (this.disposed || this.layoutStarted) return;
      this.layoutStarted = true;
      this.startDocumentUi();
      // Startup failures stay in the status bar and overview; background work never pops up.
      void this.extension.start().then(async () => {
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
    el.setAttribute("aria-label", t("Priority: {priority} · Permissions: {permission}", { priority: t(PRIORITY_LABELS[priority]), permission: t(PERMISSION_LABELS[permission] || "Team") }));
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
        try {
          await this.withJournal(() => this.journal.refresh());
          this.assertActive();
          const errors = this.journal.errors();
          if (errors.length) throw new Error(t("The collaboration journal has {count} diagnostic(s). Fix the original records before writing.", { count: errors.length }));
          this.journalError = "";
          this.lastChecked = new Date();
        } catch (error) {
          if (this.disposed) throw error;
          this.journalError = messageOf(error);
          failure = failure || error;
        }
        this.changed(readGit);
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
    this.backgroundDepth = (this.backgroundDepth || 0) + 1;
    try {
      await this.refresh({ identity });
      // Identity refreshes and alias changes synced from elsewhere re-check the member folders.
      if (this.extension?.ready && (identity || this.extension.foldersStale?.())) await this.extension.join();
      if (this.extension?.ready && this.getActor()) {
        await this.workspaceService.syncDiscussionProjections?.();
        if (this.issues?.projection) this.setIssue("projection", null);
      }
      this.backgroundError = "";
    } catch (error) {
      if (this.disposed) return;
      // Periodic synchronization reports persistent state instead of toast floods.
      this.backgroundError = messageOf(error);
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
      case "reminders.list": return this.reminderService.list();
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
      case "document.update":
        if (typeof this.workspaceService.updateDocument !== "function") throw new Error(t("Document updates are unavailable. Update the collaboration plugins together."));
        return this.workspaceService.updateDocument(args.path, args.patch, args.expectedHash);
      case "task.create": return this.workspaceService.createTask(args.values);
      case "task.update":
        if (!this.api.get("task", args.id)) throw new Error(t("Task no longer exists; update cannot create it."));
        if (!Array.isArray(args.expectedHeads)) throw new Error(t("Query the task, then provide expectedHeads for a guarded update."));
        return this.api.mutate("task", args.id, args.patch, { expectedHeads: args.expectedHeads });
      case "task.toggle": return this.workspaceService.toggleTask(args.id, args.expectedHeads);
      case "task.accept": return this.workspaceService.promote(args.id);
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
    const serviceState = JSON.stringify([this.actor, ...this.problems(), this.journal.errors().length]);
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
    const oldLanguage = this.settings.language, oldRemindersEnabled = this.settings.remindersEnabled;
    this.settingsSaving = true;
    try {
      await this.saveData(next);
      if (this.disposed) return;
      this.settings = next;
      this.settingsTrusted = true;
      this.settingsError = "";
      if (oldLanguage !== next.language) {
        if (this.commandsRegistered) this.registerIdentityCommands();
        this.app.workspace.trigger("orbit-language:changed", next.language); this.changed(true);
      }
      if (oldRemindersEnabled !== next.remindersEnabled) this.changed(true);
      if (this.extension?.ready) this.workspaceService.schedule();
    } catch (error) {
      this.settingsError = t("Local settings were not saved: {error}", { error: messageOf(error) });
      throw error;
    } finally {
      this.settingsSaving = false;
      this.changed();
    }
  }

  onunload() {
    this.disposed = true;
    this.reminderService?.dispose();
    // The registered provider dies with its host; a later unregister() from Orbit Comments is a no-op.
    this.commentsService?.dispose();
    this.commentsService = null; this.commentsRegistration = null;
    this.extension?.dispose();
    this.actor = null;
    this.api = undefined;
    this.identityRequested = false;
    if (this.pollInterval !== undefined) window.clearInterval(this.pollInterval);
    for (const dialog of [...(this.dialogs || [])]) dialog.close();
    this.listeners?.clear();
    this.statusEl?.remove();
    this.badgeEl?.remove();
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
  }

  onOpen() {
    this.closed = false;
    this.plugin.dialogs.add(this);
    this.contentEl.addClass("orbit-identity-modal");
  }

  watch(callback) {
    this.unsubscribe = this.plugin.subscribe(() => { if (!this.closed) callback(); });
    callback();
  }

  heading(title, description, icon) {
    const header = this.contentEl.createDiv({ cls: "orbit-identity-heading" });
    setIcon(header.createSpan({ cls: "orbit-identity-heading-icon", attr: { "aria-hidden": "true" } }), icon);
    const copy = header.createDiv();
    copy.createEl("h2", { text: t(title) });
    copy.createEl("p", { text: t(description), cls: "orbit-identity-muted" });
  }

  errorArea() {
    return this.contentEl.createDiv({ cls: "orbit-identity-inline-error", attr: { role: "alert", "aria-live": "polite" } });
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

class IdentityOverviewModal extends IdentityModal {
  onOpen() {
    super.onOpen();
    this.heading("Your collaboration identity", "Local Git identity. Explicit, attributed collaboration.", "fingerprint");
    this.card = this.contentEl.createDiv({ cls: "orbit-identity-card" });
    this.details = this.contentEl.createDiv({ cls: "orbit-identity-details" });
    const actions = this.contentEl.createDiv({ cls: "orbit-identity-actions" });
    this.refreshButton = button(actions, "Refresh Git identity", () => { void this.plugin.refreshFromCommand(); });
    button(actions, "My member card", () => { this.close(); this.plugin.openMemberCard(); });
    button(actions, "Create attributed note", () => this.plugin.openNewNote(), true);

    const setup = this.contentEl.createEl("details", { cls: "orbit-identity-setup" });
    setup.createEl("summary", { text: t("Identity setup and privacy") });
    setup.createEl("p", { text: t("In this vault's Git repository, set user.email to the GitHub noreply address shown in your GitHub email settings. Then refresh. Orbit Identity never changes Git configuration.") });
    setup.createEl("pre").createEl("code", { text: 'git config --local user.email "123456+your-login@users.noreply.github.com"' });
    setup.createEl("p", { text: t("Only the lowercase login is used. No display-name fallback, email storage, network request, or Git push/pull. A noreply identity is attribution, not authentication or a role assignment.") });
    setup.createEl("p", { text: t("Local preferences are stored only in this plugin's data.json. Exclude that file from your own Git/sync configuration; the plugin does not edit ignore rules.") });
    this.diagnostics = this.contentEl.createDiv({ cls: "orbit-identity-diagnostics", attr: { "aria-live": "polite" } });
    this.watch(() => this.render());
  }

  render() {
    const plugin = this.plugin;
    const actor = plugin.getActor();
    this.card.empty();
    const members = plugin.getMembers(), label = members.find(member => member.id === actor)?.label || actor;
    renderPerson(this.card, actor, { label, members });
    const identity = this.card.createDiv();
    identity.createEl("strong", { text: actor ? label : t("No GitHub noreply identity"), attr: actor ? { title: t("{name} · @{login}", { name: label, login: actor }) } : {} });
    identity.createDiv({ cls: "orbit-identity-muted", text: actor ? t("Identified locally · not authenticated") : t("Collaboration writes are unavailable until identity is configured.") });
    this.details.empty();
    const member = actor ? plugin.journal.get("member", actor) : null;
    this.details.createDiv({ text: member ? hasConflicts(member) ? t("Your member card has unresolved conflicts.") : t("Member card: {name}", { name: member.values.label || actor }) : t("Your member card has not been published.") });
    this.details.createDiv({ cls: "orbit-identity-muted", text: plugin.lastChecked
      ? t("Journal last checked {time}. Checks every 5 seconds and on focus.", { time: plugin.lastChecked.toLocaleTimeString(plugin.settings.language) })
      : t("Waiting for a successful journal check. Joining publishes your own member card; watched-folder indexes are shared under Agent/collaboration.") });
    this.refreshButton.disabled = !!plugin.refreshPromise;
    this.refreshButton.setText(t(plugin.refreshPromise ? "Refreshing…" : "Refresh Git identity"));
    this.diagnostics.empty();
    const diagnostics = plugin.journal.errors();
    const problems = plugin.problems();
    if (diagnostics.length || problems.length) {
      this.diagnostics.createEl("h3", { text: t("Needs attention") });
      const list = this.diagnostics.createEl("ul");
      for (const problem of problems) list.createEl("li", { text: problem });
      for (const diagnostic of diagnostics) {
        const message = typeof diagnostic === "string" ? diagnostic : diagnostic?.message || diagnostic?.reason || "Invalid collaboration record.";
        const path = typeof diagnostic?.path === "string" ? ` (${diagnostic.path})` : "";
        list.createEl("li", { text: `${t(message)}${path}` });
      }
      this.diagnostics.createEl("p", { text: t("Fix journal records outside this plugin and refresh. Originals are retained; Orbit Identity never deletes or silently repairs history.") });
    }
  }
}

class MemberCardModal extends IdentityModal {
  onOpen() {
    super.onOpen();
    this.heading("My member card", "Your alias is the name teammates see and @-mention. Your Git login stays the same.", "contact");
    this.preview = this.contentEl.createDiv({ cls: "orbit-identity-card" });
    const actor = this.plugin.getActor();
    const member = actor ? this.plugin.journal.get("member", actor) : null;
    this.label = typeof member?.values.label === "string" ? member.values.label : actor || "";
    new Setting(this.contentEl).setName(t("My alias")).setDesc(t("Public in the journal and Git history. Use a unique, non-sensitive name of up to 60 characters. Old aliases keep resolving to your Git login.")).addText((text) => {
      text.setPlaceholder(t("Your public alias")).setValue(this.label).onChange((value) => { this.label = value; this.renderPreview(); });
      text.inputEl.maxLength = MAX_ALIAS_LENGTH;
      text.inputEl.setAttribute("aria-label", t("Member alias"));
      // Enter saves; an IME composition (for example Chinese input) must not submit.
      text.inputEl.addEventListener("keydown", (event) => { if (event.key === "Enter" && !event.isComposing) { event.preventDefault(); void this.submit(); } });
      this.inputEl = text.inputEl;
    });
    this.contentEl.createEl("p", { cls: "orbit-identity-muted", text: t("Your member and weekly-report folders carry your alias. Changing it renames them automatically and updates links; handwritten folders are never adopted.") });
    this.conflictEl = this.contentEl.createDiv({ cls: "orbit-identity-conflicts" });
    this.resolve = false;
    this.resolveSetting = new Setting(this.contentEl).setName(t("Resolve member-card conflicts"))
      .setDesc(t("Explicitly choose the alias above and retain all prior aliases for old mentions. All previous events remain in history."))
      .addToggle((toggle) => { this.resolveToggle = toggle; toggle.setValue(false).onChange((value) => { this.resolve = value; }); });
    this.errorEl = this.errorArea();
    this.noteEl = this.contentEl.createDiv({ cls: "orbit-identity-muted", attr: { "aria-live": "polite" } });
    const actions = this.contentEl.createDiv({ cls: "orbit-identity-actions" });
    button(actions, "Identity status", () => { this.close(); this.plugin.openOverview(); });
    button(actions, "Cancel", () => this.close());
    this.saveButton = button(actions, "Save alias", () => { void this.submit(); }, true);
    this.watch(() => this.render());
    this.inputEl?.focus?.(); this.inputEl?.select?.();
  }

  renderPreview() {
    const actor = this.plugin.getActor(), alias = this.label.trim() || actor || "", members = this.plugin.getMembers();
    this.preview.empty();
    renderPerson(this.preview, actor, { label: alias, members });
    const copy = this.preview.createDiv();
    copy.createEl("strong", { text: actor ? alias : t("No GitHub noreply identity") });
    copy.createDiv({ cls: "orbit-identity-muted", text: actor ? t("@{login} · Mentioned as {token}", { login: actor, token: mentionToken({ id: actor, label: alias }, members) })
      : t("No GitHub noreply identity. Refresh Orbit Identity before publishing.") });
  }

  render() {
    const actor = this.plugin.getActor();
    this.renderPreview();
    this.saveButton.disabled = this.busy || !actor;
    this.saveButton.setText(t(this.busy ? "Saving…" : "Save alias"));
    const member = actor ? this.plugin.journal.get("member", actor) : null;
    const revision = JSON.stringify([actor, member?.heads || [], member?.conflicts || {}]);
    if (this.memberRevision !== undefined && this.memberRevision !== revision) {
      this.resolve = false;
      this.resolveToggle?.setValue(false);
    }
    this.memberRevision = revision;
    this.conflictEl.empty();
    const conflicts = member?.conflicts || {};
    this.resolveSetting.settingEl.hidden = Object.keys(conflicts).length === 0;
    if (hasConflicts(member)) {
      this.conflictEl.createEl("strong", { text: t("Conflicting member-card history") });
      for (const [field, values] of Object.entries(conflicts)) {
        for (const entry of values) {
          this.conflictEl.createDiv({ text: t("{field}: {value} · @{login} · {time}", { field: t(field === "label" ? "Alias" : field === "aliases" ? "Historical aliases" : field), value: String(entry.value), login: entry.actor, time: entry.at }) });
        }
      }
    }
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

class NewNoteModal extends IdentityModal {
  constructor(plugin, folder) {
    super(plugin);
    this.path = `${folder ? `${folder}/` : ""}Untitled.md`;
  }

  onOpen() {
    super.onOpen();
    this.heading("Create an attributed note", "A new Markdown file only. Existing, imported, and pulled notes are never edited.", "file-plus-2");
    new Setting(this.contentEl).setName(t("Vault-relative path")).setDesc(t("Include .md. Choose an existing, non-private folder; the destination must not exist.")).addText((text) => {
      text.setValue(this.path).setPlaceholder(t("Notes/My note.md")).onChange((value) => { this.path = value; });
      text.inputEl.setAttribute("aria-label", t("New Markdown note path"));
      text.inputEl.maxLength = 1024;
    });
    this.preview = this.contentEl.createEl("pre", { cls: "orbit-identity-note-preview" }).createEl("code");
    this.contentEl.createEl("p", { cls: "orbit-identity-muted", text: t("This action always adds attribution, even when the optional folder-menu shortcut is off. You decide whether and how this note is shared.") });
    this.errorEl = this.errorArea();
    const actions = this.contentEl.createDiv({ cls: "orbit-identity-actions" });
    button(actions, "Cancel", () => this.close());
    this.createButton = button(actions, "Create note", () => { void this.submit(); }, true);
    this.watch(() => this.render());
  }

  render() {
    const actor = this.plugin.getActor();
    this.preview.setText(actor ? `Author: ${JSON.stringify([actor])}\norbit_owner: ${JSON.stringify(actor)}` : t("No GitHub noreply identity. Refresh Orbit Identity before creating a note."));
    this.createButton.disabled = this.busy || !actor;
    this.createButton.setText(t(this.busy ? "Creating…" : "Create note"));
  }

  async submit() {
    if (this.busy) return;
    const actor = this.plugin.getActor();
    this.busy = true;
    this.errorEl.empty();
    this.render();
    let file;
    try {
      file = await this.plugin.createAttributedNote(this.path, actor, () => !this.closed);
    } catch (error) {
      this.showError(error);
    } finally {
      this.busy = false;
      if (!this.closed) this.render();
    }
    if (!file || this.plugin.disposed) return;
    const shouldOpen = !this.closed;
    this.close();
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
    this.card = this.contentEl.createDiv({ cls: "orbit-identity-card" });
    this.actions = this.contentEl.createDiv({ cls: "orbit-identity-actions" });
    this.watch(() => this.render());
  }

  render() {
    const members = this.plugin.getMembers(), member = members.find(item => item.id === this.login), label = member?.label || this.login;
    this.card.empty();
    renderPerson(this.card, this.login, { label, members, size: "orbit-person-large" });
    const copy = this.card.createDiv();
    copy.createEl("strong", { text: label });
    copy.createDiv({ cls: "orbit-identity-muted", text: `@${this.login}${member ? member.joined === false ? t(" · roster") : "" : t(" · not in the roster")}` });
    const aliases = (member?.aliases || []).filter(alias => alias !== label);
    if (aliases.length) copy.createDiv({ cls: "orbit-identity-muted", text: t("Also known as {aliases}", { aliases: aliases.join(", ") }) });
    this.actions.empty();
    const board = this.app.plugins?.plugins?.["orbit-board"]?.api;
    if (typeof board?.openForMember === "function") {
      button(this.actions, "Open personal tasks", () => { this.close(); Promise.resolve().then(() => board.openForMember(this.login)).catch(error => this.plugin.notifyError(error)); });
    }
    const tasks = this.app.vault.getAbstractFileByPath(folderPaths(this.login, label).tasksPath);
    if (tasks?.extension === "md") button(this.actions, "Tasks and todos", () => { this.close(); void this.app.workspace.getLeaf(false).openFile(tasks).catch(error => this.plugin.notifyError(error)); });
    if (this.login === this.plugin.getActor()) button(this.actions, "Edit my alias", () => { this.close(); this.plugin.openMemberCard(); }, true);
  }
}

// Priority for everyone who may edit; permission and editors for the owner only. Writes use document.update.
class DocumentPolicyModal extends IdentityModal {
  constructor(plugin, file) { super(plugin); this.file = file; this.base = null; this.draft = null; }

  onOpen() {
    super.onOpen();
    this.heading("Document priority and permission", "Priority labels this note for the whole team. Only the note's owner decides who may edit it.", "flag");
    this.contentEl.createDiv({ cls: "orbit-identity-muted orbit-identity-path", text: this.file.path });
    this.form = this.contentEl.createDiv({ cls: "orbit-identity-policy" });
    this.errorEl = this.errorArea();
    const actions = this.contentEl.createDiv({ cls: "orbit-identity-actions" });
    button(actions, "Cancel", () => this.close());
    this.saveButton = button(actions, "Save", () => { void this.submit(); }, true);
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
    } catch (error) { this.showError(error); }
  }

  render() {
    if (!this.base || this.closed) return;
    const actor = this.plugin.getActor(), members = this.plugin.getMembers(), owner = this.base.values.owner;
    const editable = canEdit(this.base, actor), policy = canChangePolicy(this.base, actor);
    this.form.empty();
    const ownerRow = this.form.createDiv({ cls: "orbit-identity-owner" });
    if (owner) {
      renderPerson(ownerRow, owner, { label: members.find(member => member.id === owner)?.label, members });
      ownerRow.createSpan({ text: t("Owner: {name}", { name: members.find(member => member.id === owner)?.label || owner }) });
    } else ownerRow.createSpan({ cls: "orbit-identity-muted", text: t("No owner is recorded, so editing cannot be restricted.") });
    new Setting(this.form).setName(t("Priority")).addDropdown((control) => {
      for (const priority of PRIORITIES) control.addOption(priority, t(PRIORITY_LABELS[priority]));
      control.setValue(this.draft.priority).onChange((value) => { this.draft.priority = value; this.update(); });
      control.setDisabled(!editable);
    });
    new Setting(this.form).setName(t("Permissions")).setDesc(policy ? "" : t("Only the owner can change permissions."))
      .addDropdown((control) => {
        for (const permission of PERMISSIONS) control.addOption(permission, t(PERMISSION_LABELS[permission]));
        control.setValue(this.draft.permission).onChange((value) => { this.draft.permission = value; this.render(); });
        control.setDisabled(!policy);
      });
    if (this.draft.permission === "participants") {
      const row = new Setting(this.form).setName(t("Editors")).setDesc(t("Assignees and these members may edit."));
      const people = row.controlEl.createDiv({ cls: "orbit-identity-people" });
      for (const login of this.draft.editors) renderPerson(people, login, { label: members.find(member => member.id === login)?.label, members });
      if (!this.draft.editors.length) people.createSpan({ cls: "orbit-identity-muted", text: t("No editors") });
      if (policy) row.addButton((control) => control.setButtonText(t("Choose members")).onClick(() => pickMembers(this.app, this.draft.editors, (selected) => { this.draft.editors = selected; this.render(); })));
    }
    if (!editable) this.form.createDiv({ cls: "orbit-identity-muted", text: t("You do not have permission to edit this item.") });
    this.update();
  }

  patch() {
    if (!this.base) return {};
    const values = this.base.values, patch = {};
    if (this.draft.priority !== values.priority) patch.priority = this.draft.priority;
    if (this.draft.permission !== values.permission) patch.permission = this.draft.permission;
    if (JSON.stringify([...this.draft.editors].sort()) !== JSON.stringify([...values.editors].sort())) patch.editors = [...this.draft.editors];
    return patch;
  }

  update() { if (this.saveButton) this.saveButton.disabled = this.busy || !Object.keys(this.patch()).length; }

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
    container.createEl("h2", { text: t("Orbit Identity") });
    container.createEl("p", { cls: "orbit-identity-muted", text: t("Your Git email stays local. Your login joins the shared roster; watched-folder records and explicit actions are shared.") });
    this.stateEl = container.createDiv({ cls: "orbit-identity-callout", attr: { "aria-live": "polite" } });
    this.unsubscribe = this.plugin.subscribe(() => this.renderState());
    this.renderState();
    new Setting(container).setName(t("GitHub identity")).setDesc(t("Read from Git's noreply user.email only. No manual login override, role field, or authentication token."))
      .addButton((control) => control.setButtonText(t("Refresh Git identity")).onClick(() => { void this.plugin.refreshFromCommand(); }))
      .addButton((control) => control.setButtonText(t("Open identity")).onClick(() => this.plugin.openOverview()));

    new Setting(container).setName(t("My alias")).setDesc(t("Change your public name without changing your Git login or breaking old mentions."))
      .addButton(control => control.setButtonText(t("Edit my alias")).onClick(() => this.plugin.openMemberCard()));
    const draft = { ...this.plugin.settings, excludedFolders: [...this.plugin.settings.excludedFolders] };
    let exclusions = draft.excludedFolders.join("\n");
    new Setting(container).setName(t("Language")).setDesc(t("Choose the language for Orbit collaboration controls. Saved locally; member aliases and document content are not translated."))
      .addDropdown(control => control.addOption("zh-CN", t("Simplified Chinese")).addOption("en", t("English")).setValue(draft.language).onChange(value => { draft.language = value; }));
    new Setting(container).setName(t("Attribute new notes from the folder menu"))
      .setDesc(t("Adds an explicit attributed-note command to folder menus. Existing local preferences are preserved."))
      .addToggle((toggle) => toggle.setValue(draft.enableFolderAttribution).onChange((value) => { draft.enableFolderAttribution = value; }));
    new Setting(container).setName(t("Automatically attribute locally created notes"))
      .setDesc(t("On by default. Applies only to new Vault.create calls with no existing author and an untracked Git path. Git checkouts, external imports, startup files and existing notes are not relabeled. Agents should use document.create."))
      .addToggle(toggle => toggle.setValue(draft.autoAttributeNewNotes).onChange(value => { draft.autoAttributeNewNotes = value; }));
    new Setting(container).setName(t("Enable local reminders"))
      .setDesc(t("Show reminders from locally available collaboration records. Acknowledgements stay on this device and do not confirm delivery to anyone."))
      .addToggle(toggle => toggle.setValue(draft.remindersEnabled).onChange(value => { draft.remindersEnabled = value; }));
    new Setting(container).setName(t("Default new-note folder"))
      .setDesc(t("Vault-relative existing folder, without a trailing /. Empty means the vault root. Private, hidden, archive, and excluded paths remain blocked."))
      .addText((text) => text.setValue(draft.defaultFolder).setPlaceholder(t("Notes")).onChange((value) => { draft.defaultFolder = value; }));
    new Setting(container).setName(t("Additional excluded folders"))
      .setDesc(t("One vault-relative folder per line. These folders and their descendants are blocked, case-insensitively. Obsidian exclusions are honored when its ignore API is available; list any other sensitive locations here before creating notes."))
      .addTextArea((text) => {
        text.setValue(exclusions).setPlaceholder(t("Personal\nResearch/Restricted")).onChange((value) => { exclusions = value; });
        text.inputEl.rows = 4;
      });
    const errorEl = container.createDiv({ cls: "orbit-identity-inline-error", attr: { role: "alert" } });
    // Inline confirmation survives the re-render after saving; no toast.
    const savedEl = container.createDiv({ cls: "orbit-identity-muted", attr: { "aria-live": "polite" } });
    if (this.saved) { savedEl.setText(t("Orbit Identity preferences saved locally.")); this.saved = false; }
    new Setting(container).setName(t("Save local preferences"))
      .setDesc(t("Stored in this plugin's data.json, never in the collaboration journal. Keep data.json out of external Git/sync; Orbit Identity cannot control your sync configuration."))
      .addButton((control) => control.setButtonText(t("Save preferences")).setCta().onClick(async () => {
        control.setDisabled(true);
        errorEl.empty(); savedEl.setText("");
        try {
          draft.excludedFolders = exclusions.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
          await this.plugin.savePreferences(draft);
          if (!this.plugin.disposed) { this.saved = true; this.display(); }
        } catch (error) {
          errorEl.setText(messageOf(error));
        } finally { control.setDisabled(false); }
      }));
    container.createEl("p", { cls: "orbit-identity-muted", text: t("Journal checks run every 5 seconds and on focus. The board scans only watched, non-excluded Markdown folders. This plugin never commits, pulls or pushes. Use the board's folder control to configure scope.") });
  }

  renderState() {
    const actor = this.plugin.getActor();
    const problems = this.plugin.problems();
    this.stateEl.setText(problems.length ? t("Needs attention: {errors}", { errors: problems.join(" ") }) : actor ? t("Current identity: @{login}", { login: actor }) : t("No GitHub noreply identity. Configure Git user.email, then refresh."));
  }

  hide() {
    this.unsubscribe?.();
    this.unsubscribe = null;
  }
}

module.exports = OrbitIdentityPlugin;
