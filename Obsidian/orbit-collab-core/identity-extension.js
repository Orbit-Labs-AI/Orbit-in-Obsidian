"use strict";

const { t } = require("../orbit-core/runtime/i18n");
const { guardedPostProcessor } = require("../orbit-core/runtime/post-processor");
const { startupScheduler } = require("../orbit-core/runtime/startup");
const { MentionSuggest } = require("../orbit-core/collab/people");
const { inStore } = require("../orbit-core/collab/store-layout");
const { agentFolderOf } = require("../orbit-core/collab/vault-paths");
const { MemberFolders } = require("./member-folders");

const STAGE_MILESTONES = Object.freeze({ journal: "identity:journal", workspace: "identity:workspace" });
const STAGE_ISSUES = Object.freeze({ workspace: "workspace-start", join: "member-join" });
const STAGE_RETRY_EVENTS = Object.freeze(["orbit-identity:changed", "orbit-collab:changed", "orbit-workspace:changed"]);
const DECORATE_EVENTS = Object.freeze(["orbit-identity:changed", "orbit-access:changed", "orbit-workspace:changed", "orbit-collab:changed", "orbit-language:changed"]);
const SPLIT_VIEW_LOAD_WAIT_MS = 30000;

const optional = load => { try { return load() || {}; } catch { return {}; } };

function editorExtensions(extension) {
  const { editorInfoField, editorLivePreviewField } = require("obsidian"), found = [];
  const { Decoration, EditorView, ViewPlugin } = optional(() => require("@codemirror/view")), { StateEffect } = optional(() => require("@codemirror/state")), { syntaxTree } = optional(() => require("@codemirror/language"));
  if (!editorInfoField) return found;
  if (ViewPlugin && Decoration && StateEffect && syntaxTree && editorLivePreviewField) {
    found.push(ViewPlugin.define(view => extension.drawing.mentionsIn(view), {
      decorations: mentions => mentions.decorations,
      eventHandlers: { mousedown(event) { return this.follow(event); } },
    }));
  }
  if (EditorView?.updateListener) found.push(EditorView.updateListener.of(update => { if (update.docChanged && !extension.disposed) extension.attribution.heard(update); }));
  return found;
}

class IdentityExtension {
  constructor(plugin) {
    Object.assign(this, {
      plugin, app: plugin.app, disposed: false, ready: false, _memberFolders: null,
      stages: new Map(), signalled: new Set(), joinQueue: Promise.resolve(),
    });
  }
  get memberFolders() { return (this._memberFolders ||= new MemberFolders(this.plugin)); }
  get pagePeople() {
    const { app, plugin } = this;
    return (this._pagePeople ||= new (require("./page-people").PagePeople)({
      app, ws: this.ws, logger: plugin.logger, actor: () => this.actor(), members: () => this.members(), isAdmin: login => Boolean(plugin.isAdmin?.(login)), access: () => plugin.access,
      validatePath: p => plugin.validateNotePath(p), allowed: p => this.allowed(p), sectionOf: p => this.sectionOf(p), locationOf: p => this.locationOf(p),
      changed: p => this.queueDecorate(p), disposed: () => this.disposed,
    }));
  }
  get attribution() {
    const { app, plugin } = this;
    return (this._attribution ||= new (require("./note-attribution").NoteAttribution)({
      app, ws: this.ws, pagePeople: this.pagePeople, actor: () => this.actor(), access: () => plugin.access, isOn: () => plugin.settings.autoAttributeNewNotes, ready: () => this.ready,
      allowed: p => this.allowed(p), sectionOf: p => this.sectionOf(p), locationOf: p => this.locationOf(p), issue: (key, error) => this.issue(key, error),
      registerEvent: ref => plugin.registerEvent(ref), disposed: () => this.disposed,
    }));
  }
  get drawing() {
    const { app, plugin } = this;
    return (this._drawing ||= new (require("./people-drawing").PeopleDrawing)({
      app, pagePeople: this.pagePeople, actor: () => this.actor(), members: () => this.members(), isAdmin: login => Boolean(plugin.isAdmin?.(login)), access: () => plugin.access,
      excludedFolders: () => plugin.settings?.excludedFolders, validatePath: p => plugin.validateNotePath(p), allowed: p => this.allowed(p),
      openMember: (login, panel) => this.openMember(login, panel), notifyError: error => plugin.notifyError(error), disposed: () => this.disposed,
    }));
  }
  setAuthor(p, login) { return this.pagePeople.setAuthor(p, login); }
  setAuthors(p, change) { return this.pagePeople.setAuthors(p, change); }
  setOwner(p, to) { return this.pagePeople.setOwner(p, to); }
  setReviewers(p, change) { return this.pagePeople.setReviewers(p, change); }
  planText(text, p, options) { return this.pagePeople.planText(text, p, options); }
  normalizeDocument(p, options) { return this.pagePeople.normalizeDocument(p, options); }
  normalizeAll(options) { return this.pagePeople.normalizeAll(options); }
  async settleContribution(file) { await this._attribution?.settleContribution(file); }
  busy() { return Boolean(this._pagePeople?.normalizing || this._attribution?.busy()); }
  get ws() { return this.plugin.workspaceService; }
  get vault() { return this.app.vault; }
  actor() { return this.plugin.getActor(); }
  members() { return this.plugin.getMembers(); }
  ensureMemberFolders(login) { return this.memberFolders.ensure(login); }
  allowed(p) { try { this.plugin.validateNotePath(p); return !inStore(p); } catch { return false; } }

  async start() {
    if (this.disposed) return;
    if (this.plugin.settingsTrusted === false) throw new Error(t("Repair local exclusion settings and reload Identity before automatic collaboration starts."));
    this.startedAt ??= Date.now();
    this.registerEditor();
    this.attribution.start();
    this.watchStages();
    await Promise.all([
      this.runStage("journal", () => this.plugin.refresh({ identity: !this.plugin.identityAttempted })),
      this.runStage("scope", () => this.ws.loadScope()).then(ok => (ok ? this.restoreWorkspace() : false)),
    ]);
    if (!this.disposed) await this.runStage("workspace", () => this.startWorkspace());
  }
  resume() {
    if (this.disposed) return Promise.resolve();
    if (this.resuming) { this.resumeAgain = true; return this.resuming; }
    this.resuming = (async () => {
      do {
        this.resumeAgain = false;
        if (this.stageState("journal") === "failed") await this.runStage("journal", () => this.assertJournalHealthy());
        if (this.stageState("scope") === "failed") await this.runStage("scope", () => this.reloadInvalidScope());
        if (this.stageState("workspace") === "failed") await this.runStage("workspace", () => this.rescanWorkspace());
        if (this.stageState("join") === "failed") await this.joinWhenReady();
      } while (this.resumeAgain && !this.disposed);
    })().finally(() => { this.resuming = null; });
    return this.resuming;
  }
  stageState(name) { return this.stages.get(name)?.state || "idle"; }
  runStage(name, work) {
    const cur = this.stages.get(name);
    if (cur && cur.state !== "failed") return cur.promise;
    const stage = { state: "running", error: cur?.error || null, promise: null };
    this.stages.set(name, stage);
    stage.promise = Promise.resolve().then(work).then(() => {
      if (this.disposed) return false;
      stage.state = "done"; stage.error = null;
      if (STAGE_ISSUES[name]) this.issue(STAGE_ISSUES[name], null);
      if (name === "journal") this.ready = true;
      if (STAGE_MILESTONES[name]) this.milestone(STAGE_MILESTONES[name], true);
      if (name === "journal" || name === "scope") void this.joinWhenReady();
      return true;
    }, err => {
      if (this.disposed) return false;
      stage.state = "failed"; stage.error = err;
      if (STAGE_ISSUES[name]) { this.reportingStage = true; try { this.issue(STAGE_ISSUES[name], err); } finally { this.reportingStage = false; } }
      return false;
    });
    return stage.promise;
  }
  milestone(name, reached) {
    try {
      const sched = startupScheduler(this.app);
      if (reached) { sched.signal(name); this.signalled.add(name); }
      else { sched.reset(name); this.signalled.delete(name); }
    } catch (e) { this.plugin.logger?.warn?.("identity.milestone-failed", { milestone: name, error: e?.message }); }
  }
  watchStages() {
    if (this.stagesWatched || this.disposed) return;
    this.stagesWatched = true;
    for (const ev of STAGE_RETRY_EVENTS) {
      this.plugin.registerEvent(this.app.workspace.on(ev, () => {
        if (this.disposed || this.retryQueued || this.reportingStage || ![...this.stages.values()].some(s => s.state === "failed")) return;
        this.retryQueued = true;
        queueMicrotask(() => { this.retryQueued = false; void this.resume(); });
      }));
    }
  }
  assertJournalHealthy() {
    const p = this.plugin;
    if (p.journalError || p.identityError || p.journal?.errors?.().length) throw this.stages.get("journal")?.error || new Error(p.journalError || p.identityError);
  }
  async reloadInvalidScope() { if (this.ws.scopeError) await this.ws.loadScope(); if (this.ws.scopeError) throw new Error(this.ws.scopeError); }
  async restoreWorkspace() {
    if (this.disposed || typeof this.ws?.restore !== "function") return false;
    try {
      const ok = await this.ws.restore();
      if (ok && !this.disposed) this.milestone(STAGE_MILESTONES.workspace, true);
      return Boolean(ok);
    } catch (e) { this.plugin.logger?.warn?.("identity.workspace-restore-failed", { error: e?.message || "Error" }); return false; }
  }
  async startWorkspace() {
    try { await this.ws.start(); }
    catch (e) { if (this.disposed || this.ws.scopeError || typeof this.ws.scan !== "function") throw e; await this.ws.scan(); this.ws.schedulePacking?.(); }
  }
  async rescanWorkspace() { if (this.ws.scopeError) await this.ws.loadScope(); await this.ws.scan(); this.ws.schedulePacking?.(); }
  joinWhenReady() {
    return !this.disposed && this.stageState("journal") === "done" && this.stageState("scope") === "done"
      ? this.runStage("join", () => this.joinStage()) : Promise.resolve(false);
  }
  async joinStage() {
    const known = new Set(this.ws?.personalPaths || []);
    await this.join();
    if (this.disposed || this.stageState("workspace") === "idle") return;
    if ([...(this.ws?.personalPaths || [])].some(p => !known.has(p) && !this.ws.documents?.has?.(p))) this.ws.schedule?.();
  }

  registerEditor() {
    if (this.editorRegistered || this.disposed) return;
    this.editorRegistered = true;
    this.plugin.registerEditorSuggest(new MentionSuggest(this.app));
    this.plugin.registerMarkdownPostProcessor(guardedPostProcessor(this.app, this.plugin.manifest?.id || "orbit-identity", (el, ctx) => this.drawing.renderMentions(el, ctx)));
    if (typeof this.plugin.registerEditorExtension === "function") for (const ext of editorExtensions(this)) this.plugin.registerEditorExtension(ext);
    this.plugin.registerEvent(this.app.workspace.on("layout-change", () => { this.queueDecorate(); this._attribution?.closeEpisodes(); }));
    this.plugin.registerEvent(this.app.workspace.on("file-open", () => this.queueDecorate()));
    this.plugin.registerEvent(this.app.metadataCache.on("changed", file => this.queueDecorate(file?.path)));
    for (const ev of DECORATE_EVENTS) this.plugin.registerEvent(this.app.workspace.on(ev, () => this.queueDecorate()));
    this.queueDecorate();
  }
  issue(key, error) { if (typeof this.plugin.setIssue === "function") this.plugin.setIssue(key, error); else if (error) this.plugin.notifyError(error); }
  join() { const run = this.joinQueue.then(() => this.joinOnce()); this.joinQueue = run.catch(() => {}); return run; }
  async joinOnce() {
    const actor = this.actor();
    if (!actor) return;
    if (!this.plugin.journal.get("member", actor)) await this.plugin.mutate("member", actor, { label: actor });
    await this.syncFolders(actor);
    this.plugin.changed();
  }
  labelOf(login) { return this.plugin.getMembers().find(m => m.id === login)?.label || login; }
  async syncFolders(login) {
    clearTimeout(this.folderTimer);
    this.folderTimer = null;
    try {
      const rule = this.excludedRule = this.memberFolders.exclusion?.(login, this.labelOf(login)) || "";
      if (rule) {
        this.memberFolders.renaming = false;
        throw new Error(
          t("Your member task files are excluded by “{rule}”, so Orbit cannot create or update your task list and personal board. Remove that exclusion from the shared scope or Identity settings.", { rule }),
        );
      }
      await this.ensureMemberFolders(login);
      await this.ws.ensurePersonalTasks?.(login);
      this.plugin.folderError = "";
      this.folderFailures = 0;
      this.folderLabel = this.labelOf(login);
      if (this.plugin.isAdmin?.(login)) {
        try {
          const r = await this.memberFolders.relocateMembers(login);
          if (r.relocated || r.upgraded || r.failed) this.plugin.logger?.info?.("member-folders.relocated", r);
        } catch (e) { this.plugin.logger?.warn?.("member-folders.relocate-failed", { error: e?.name || "Error" }); }
      }
    } catch (e) { this.folderBlocked(login, e); }
  }
  folderBlocked(login, error) {
    if (this.disposed) return;
    const msg = t(error.message);
    this.plugin.folderError = this.memberFolders.renaming ? t("Folder rename pending: {error} Orbit retries automatically.", { error: msg }) : msg;
    this.folderFailures = (this.folderFailures || 0) + 1;
    clearTimeout(this.folderTimer);
    this.folderTimer = setTimeout(() => {
      this.folderTimer = null;
      if (!this.disposed && !this.plugin.disposed && this.actor() === login) void this.syncFolders(login).then(() => this.plugin.changed());
    }, error.retryAfter || Math.min(300000, 15000 * 2 ** Math.min(this.folderFailures - 1, 5)));
    this.folderTimer?.unref?.();
  }
  foldersStale() {
    const actor = this.actor();
    if (this.ready && actor && this.excludedRule && !this.memberFolders.exclusion?.(actor, this.labelOf(actor))) return true;
    return this.ready && !this.folderTimer && Boolean(actor) && this.folderLabel !== undefined && this.labelOf(actor) !== this.folderLabel;
  }
  openMember(login, panel) {
    if (this.disposed || this.plugin.disposed) return;
    const board = this.app.plugins?.plugins?.["orbit-board"]?.api, card = () => this.plugin.openMemberProfile?.(login);
    if (typeof board?.openForMember !== "function") { card(); return; }
    Promise.resolve().then(() => (panel ? board.openForMember(login, panel) : board.openForMember(login))).catch(card);
  }
  sectionOf(p) {
    if (agentFolderOf(p) !== null) return "agent";
    const plugins = this.app.plugins, split = plugins?.plugins?.["orbit-split-explorer"];
    const loaded = split && (typeof split.api?.isLoaded === "function" ? split.api.isLoaded() : split._loaded !== false);
    if (plugins?.enabledPlugins?.has?.("orbit-split-explorer") && !loaded) {
      if (!this.splitViewIssue && !this.disposed && this.startedAt && Date.now() - this.startedAt >= SPLIT_VIEW_LOAD_WAIT_MS) {
        this.splitViewIssue = true;
        this.issue("split-view", new Error(t("Orbit Split View did not load, so new notes get no properties.")));
      }
      return null;
    }
    if (this.splitViewIssue) { this.splitViewIssue = false; this.issue("split-view", null); }
    try { const s = typeof split?.api?.sectionOf === "function" ? split.api.sectionOf(p) : split?.sectionOfPath?.(p); if (s === "human" || s === "agent") return s; } catch {}
    return "human";
  }
  locationOf(p) {
    const split = this.app.plugins?.plugins?.["orbit-split-explorer"], file = this.vault.getAbstractFileByPath?.(p);
    if (!file) return null;
    try {
      const s = typeof split?.api?.inheritedWorkspace === "function" ? split.api.inheritedWorkspace(file)
        : (split?.settings?.property ?? "workspace") === "workspace" ? split?.classifier?.inheritedSection?.(file) : null;
      return s === "human" || s === "agent" ? s : null;
    } catch { return null; }
  }
  queueDecorate(p) {
    if (this.disposed) return;
    if (typeof p !== "string") this.decorateScope = null;
    else if (this.decorateScope !== null) (this.decorateScope ??= new Set()).add(p);
    clearTimeout(this.decorateTimer);
    this.decorateTimer = setTimeout(() => this.decorate(), 100);
  }
  decorate() {
    if (this.disposed) return;
    const scope = this.decorateScope;
    this.decorateScope = undefined;
    this.drawing.decorate(scope);
  }
  dispose() {
    for (const n of [...this.signalled]) this.milestone(n, false);
    this.disposed = true;
    this.ready = false;
    clearTimeout(this.decorateTimer);
    clearTimeout(this.folderTimer);
    this.folderTimer = null;
    this._attribution?.dispose();
    this._drawing?.dispose();
    this._memberFolders?.dispose();
    this.ws.dispose();
  }
}

module.exports = { IdentityExtension };
