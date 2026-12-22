"use strict";

const { Plugin, Notice, TFile, TFolder } = require("obsidian");
const { t } = require("../../orbit-core/runtime/i18n");
const requestErrors = () => require("../../orbit-core/runtime/request-errors");
const { createLogger } = require("../../orbit-core/runtime/diagnostics");
const { startupScheduler } = require("../../orbit-core/runtime/startup");
const { teamConfigPath, rootNames, managedVaultMarkers, agentFolderOf, TEAM_CONFIG } = require("../../orbit-core/collab/vault-paths");
const { teamFileReader } = require("../../orbit-collab-core/team-file");
const { initI18n } = require("./catalog");
const bindings = require("./bindings");
const github = () => require("./github");
const auth = () => require("./auth");
const {
  VIEW_TYPE, VIEW_ICON, RIBBON_TITLE, API_BASE_STORAGE_KEY, storedViewProject,
  deviceStorageKey, parseDevicePrefs, settingsFrom, sharedSettingsOf, askConfirm, openBindDialog, addSettingsTab,
} = require("./settings");

const BINDINGS_RELOAD_DEBOUNCE_MS = 300;
const CHANGED_EVENT = "orbit-projects:changed";
const isBindingsFile = p => typeof p === "string" && agentFolderOf(p) === "tools" && p.slice(p.indexOf("/") + 1) === `${TEAM_CONFIG}/${bindings.FILE}`;
const errCode = e => (typeof e?.code === "string" ? e.code : e?.name || "error");
const plainObj = v => (v && typeof v === "object" && !Array.isArray(v) ? v : {});
const bindingConflict = () => new Error(t("The project bindings changed. Reopen the binding and try again."));
const bindingsUnreadable = () => t("The project bindings could not be read. Check the file and try again.");
const itemKeyOf = (r, n) => require("../../orbit-core/projects/entities").itemKey(r, n);

const legacyItemOf = e => ({
  number: e.number, title: e.title, state: e.state === "merged" ? "closed" : e.state, draft: e.draft,
  user: { login: e.author }, assignees: (e.assignees || []).map(login => ({ login })),
  requested_reviewers: (e.requested || []).map(login => ({ login })),
  labels: (e.labels || []).map(l => ({ name: l.name, color: l.color })),
  comments: e.comments, created_at: e.createdAt, updated_at: e.updatedAt,
  closed_at: e.closedAt, merged_at: e.mergedAt, html_url: e.url,
  ...(e.kind === "pull" ? { pull_request: { html_url: e.url }, head: e.head || null, base: e.base || null } : {}),
});

function windowFocused(win) {
  if (!win || require("../../orbit-core/runtime/visibility").windowHidden(win)) return false;
  try { return typeof win.document?.hasFocus === "function" ? win.document.hasFocus() : true; }
  catch { return true; }
}

class OrbitProjectsPlugin extends Plugin {
  get http() {
    if (!this._http) {
      const g = github();
      this._http = g.createTransport({ allowLoopbackHttp: () => g.loopbackHttpAllowed() });
    }
    return this._http;
  }
  set http(v) { this._http = v; }
  get connection() {
    if (!this._connection) {
      const g = github();
      this._connection = auth().createConnection(this.app, {
        gitBinary: () => {
          const sync = this.app.plugins?.plugins?.["orbit-sync"];
          return typeof sync?.api?.gitBinary === "function" ? sync.api.gitBinary() : sync?.local?.gitBinary || "";
        },
        cwd: () => this.app.vault.adapter?.getBasePath?.(),
        allowLoopbackHttp: () => g.loopbackHttpAllowed(),
        http: (...a) => this.http(...a),
        onInvalidate: () => { this.sessionChanged(); this.changed("connection"); this.redrawSettings(); },
      });
    }
    return this._connection;
  }
  set connection(v) { this._connection = v; }

  ls(k, v) {
    try { return arguments.length < 2 ? (this.app?.loadLocalStorage?.(k) ?? "") : this.app?.saveLocalStorage?.(k, v); }
    catch { return ""; }
  }
  loadLocalApiBase() { const v = this.ls(API_BASE_STORAGE_KEY); return typeof v === "string" ? v : ""; }
  saveLocalApiBase(v) { this.ls(API_BASE_STORAGE_KEY, v ? String(v) : undefined); }
  loadDevicePrefs(actor = this.actor()) { return parseDevicePrefs(this.ls(deviceStorageKey(actor))); }
  saveDevicePrefs(actor = this.actor()) {
    this.ls(deviceStorageKey(actor), JSON.stringify({
      source: this.settings?.source || "", openIn: this.settings?.openIn || "tab", lastProject: this.settings?.lastProject || "",
      expectedLogin: this.expectedLogin || "", disconnected: Boolean(this.localDisconnected),
    }));
  }
  applyStoredSettings(actor = this.actor(), clearMissing = false) {
    const prefs = this.loadDevicePrefs(actor);
    const stored = plainObj(this.storedData);
    this.activeSettingsActor = actor.toLowerCase();
    this.expectedLogin = prefs?.expectedLogin || "";
    this.localDisconnected = Boolean(prefs?.disconnected);
    this.settings = settingsFrom(clearMissing && !prefs ? { ...stored, source: "" } : { ...stored, ...prefs }, this.settings?.apiBase || this.loadLocalApiBase());
  }
  syncActorSettings() {
    if (!this.active) return false;
    const next = this.actor();
    const key = next.toLowerCase();
    if (key === this.activeSettingsActor) return false;
    const previous = this.activeSettingsActor || this.lastSettingsActor;
    this.bindingActorEpoch = (this.bindingActorEpoch || 0) + 1;
    if (this.activeSettingsActor) this.lastSettingsActor = this.activeSettingsActor;
    if (previous || this._connection) this._connection?.resetSession();
    this.applyStoredSettings(next, Boolean(previous && previous !== key));
    this.sessionChanged();
    return true;
  }

  async detectManagedVault() {
    const probe = this.managedProbe = Symbol();
    const p = this.app?.plugins;
    let found = Boolean(this.identity() || p?.plugins?.["orbit-sync"] || p?.enabledPlugins?.has?.("orbit-identity") || p?.enabledPlugins?.has?.("orbit-sync"));
    if (!found) {
      const m = managedVaultMarkers(this.app);
      const a = this.app?.vault?.adapter;
      found = m.some(x => Boolean(this.app?.vault?.getAbstractFileByPath?.(x)));
      if (!found) {
        const checks = await Promise.allSettled(m.map(async x => a.exists(x)));
        found = checks.some(c => c.status === "fulfilled" && c.value) ? true
          : checks.every(c => c.status === "fulfilled" && c.value === false) ? false : null;
      }
    }
    if (probe !== this.managedProbe) return this.managedVault;
    const prev = this.managedVault;
    this.managedVault = found;
    if (prev !== found && this.active && this.managedChecked) { this.changed("identity"); this.redrawSettings(); }
    this.managedChecked = true;
    return found;
  }

  async onload() {
    this.ribbon = this.addRibbonIcon(VIEW_ICON, RIBBON_TITLE, () => { void this.run(() => this.open({ reveal: true })); });
    initI18n(this.app);
    this.labelRibbon();
    Object.assign(this, {
      active: true, lifetime: new AbortController(), managedVault: null, storedData: null, bindingsError: null,
      _projectsList: null, expectedLogin: "", activeSettingsActor: "", localDisconnected: false,
      projectsMap: {}, projectsEpoch: 1, reviewedThisSession: new Set(),
      logger: createLogger(this.app, { plugin: this.manifest?.id || "orbit-projects", build: this.manifest?.version }),
    });
    this.applyStoredSettings();
    this.registerView(VIEW_TYPE, leaf => new (require("./workspace-view").ProjectsView)(leaf, this));
    this.registerCommands();
    this.registerEvent(this.app.workspace.on("file-menu", (m, f) => this.onFileMenu(m, f)));
    const touched = (f, old, kind) => {
      if (kind !== "modify") { this._projectsList = null; this.projectsEpoch++; }
      const repos = new Set();
      for (const fp of [f?.path, old]) {
        if (!fp) continue;
        this.linkIndex?.forget(fp);
        const proj = this.projectOf(fp);
        if (proj && (fp.endsWith(".md") || kind !== "modify")) repos.add(proj.repo.toLowerCase());
      }
      if (repos.size) {
        this._pendingLinkRepos ||= new Set();
        for (const r of repos) this._pendingLinkRepos.add(r);
        clearTimeout(this.linksTimer);
        this.linksTimer = setTimeout(() => {
          const ks = [...(this._pendingLinkRepos || [])];
          this._pendingLinkRepos?.clear();
          if (this.active && ks.length) this.changed("links", ks);
        }, 120);
      }
      if (isBindingsFile(f?.path) || isBindingsFile(old)) {
        this.bindingRead = null;
        clearTimeout(this.bindingsTimer);
        this.bindingsTimer = setTimeout(() => { void this.loadBindings(); }, BINDINGS_RELOAD_DEBOUNCE_MS);
      }
    };
    for (const n of ["create", "modify", "delete"]) this.registerEvent(this.app.vault.on(n, f => touched(f, undefined, n)));
    this.registerEvent(this.app.vault.on("rename", (f, o) => { touched(f, o, "rename"); if (f instanceof TFolder) void this.folderMoved(o, f.path); }));
    this.settingsTab = addSettingsTab(this);
    this.registerWorkspaceEvents();
    const router = this.app?.[Symbol.for("orbit.shared.v1")]?.router;
    if (typeof router?.register === "function") this.unregRouter = router.register("projects.openItem", p => this.openItem(p?.repo, p?.number), this);
    this.api = Object.freeze({
      version: 1, projects: () => this.projects(), projectOf: p => this.projectOf(p), connected: () => this.connected(),
      open: o => this.open(o), lookup: u => this.lookup(u), fetchCard: (u, o) => this.fetchCard(u, o),
      remoteHead: q => this.remoteHead(q), request: i => this.agentRequest(i),
    });
    const [stored] = await Promise.all([this.loadData().catch(() => null), this.detectManagedVault(), this.loadBindings({ announce: false })]);
    if (!this.active) return;
    this.storedData = plainObj(stored);
    this.applyStoredSettings();
    const scheduler = startupScheduler(this.app);
    const signal = this.lifetime.signal;
    void scheduler.schedule(() => this.start(), { priority: "background", label: "projects:start", signal }).catch(() => null);
    void scheduler.schedule(() => this.preload(), { priority: "idle", label: "projects:preload", signal }).catch(() => null);
  }

  registerCommands() {
    for (const cmd of [
      { id: "open", name: t("Open projects"), callback: () => { void this.run(() => this.open({ reveal: true })); } },
      { id: "refresh", name: t("Refresh projects"), callback: () => { void this.run(() => this.refreshAll()); } },
      { id: "connect", name: t("Connect GitHub…"), callback: () => this.openConnect() },
      { id: "bind-folder", name: t("Bind GitHub repository…"), checkCallback: c => (!this.isMaintainer() ? false : (c || this.openBindModal(), true)) },
      { id: "clear-cache", name: t("Clear the GitHub cache"), callback: () => { void this.run(async () => { await this.clearCache(); new Notice(t("The GitHub cache is cleared.")); }); } },
      { id: "publish", name: t("Publish to the repository…"), checkCallback: c => {
        const f = this.app.workspace.getActiveFile();
        return !(f instanceof TFile) || f.extension !== "md" || !this.projectOf(f.path) ? false : (c || void this.run(() => this.openPublish(f)), true);
      } },
    ]) this.addCommand(cmd);
  }

  labelRibbon() {
    try { this.ribbon?.setAttribute?.("aria-label", t("Open Orbit Projects")); }
    catch (e) { this.logger?.warn("projects.ribbon-label-failed", { code: errCode(e) }); }
  }

  registerWorkspaceEvents() {
    const ws = this.app.workspace;
    const win = this.mainWindow();
    for (const [ev, fn] of [
      ["orbit-sync:team-settings", () => { void this.loadBindings(); this.redrawSettings(); }],
      ["orbit-sync:changed", info => {
        void this.detectManagedVault();
        if (this.bindingsWaiting && !this.bindingRead && info?.state === "synced") void this.loadBindings();
      }],
      ["orbit-identity:changed", () => this.onIdentityChanged()],
      ["orbit-notify:changed", () => { this.collab?.provide(); }],
      ["orbit-language:changed", () => {
        initI18n(this.app); this.labelRibbon(); this.registerCommands();
        this.collab?.refreshRows(); this.changed("settings"); this.redrawSettings();
      }],
    ]) this.registerEvent(ws.on(ev, fn));
    if (win?.addEventListener) {
      this.registerDomEvent(win, "focus", () => this.onWindowFocus());
      this.registerDomEvent(win, "online", () => this.onOnline(true));
      this.registerDomEvent(win, "offline", () => this.onOnline(false));
    }
  }

  mainWindow() { return this.app.workspace?.containerEl?.ownerDocument?.defaultView || (typeof window !== "undefined" ? window : null); }
  openViews() { return (this.app.workspace?.getLeavesOfType?.(VIEW_TYPE) || []).map(l => l.view).filter(v => v && !v.closed); }
  hasOpenView() { return this.openViews().length > 0; }

  start() {
    if (!this.active) return;
    initI18n(this.app);
    if (this.syncActorSettings()) this.changed("connection");
    if (!this.identityPending()) this.startCollab();
  }

  startCollab() {
    if (!this.active || this.collab) return;
    const { createCollab, REVIEW_POLL_TICK_MS } = require("./collab");
    const win = this.mainWindow();
    const timers = typeof win?.setInterval === "function" ? win : globalThis;
    this.collab = createCollab({ plugin: this, focused: () => windowFocused(win) });
    this.collab.provide();
    this.reviewTimer = timers.setInterval(() => { void this.collab?.poll(); }, REVIEW_POLL_TICK_MS);
    this.reviewTimers = timers;
    this.registerInterval(this.reviewTimer);
    void this.collab.poll();
  }

  preload() {
    if (!this.active || !this.settings.source) return null;
    const last = this.project(storedViewProject(this.app, this.actor())) || this.project(this.settings.lastProject) || this.projects()[0] || null;
    return this.data.preload(last ? [last.repo] : []).catch(() => null);
  }

  onIdentityChanged() {
    initI18n(this.app);
    const switched = this.syncActorSettings();
    void this.detectManagedVault().then(() => {
      if (!this.active) return;
      if (switched) this.changed("connection");
      this.changed("identity");
      if (!this.identityPending()) this.startCollab();
      this.redrawSettings();
    });
  }

  onWindowFocus() {
    if (!this.active) return;
    if (this.managedVault === null) void this.detectManagedVault();
    if (this.bindingsProblem) void this.loadBindings();
    void this.collab?.poll();
    for (const v of this.openViews()) v.onWindowFocus?.();
  }

  onOnline(online) {
    if (!this.active) return;
    this.dataLayer?.setOnline(online);
    if (online) { void this.collab?.poll({ force: true }); for (const v of this.openViews()) v.onOnline?.(); }
  }

  refreshAll() {
    return Promise.allSettled([
      ...this.openViews().filter(v => typeof v.refresh === "function").map(v => v.refresh(true)),
      this.collab?.poll({ force: true }), this.repoStateStore?.revalidate(),
    ]);
  }

  get data() {
    if (!this.dataLayer) {
      this.dataLayer = require("../../orbit-core/projects/engine").createProjectsData({
        app: this.app, connection: this.connection, session: () => this.session(), http: this.http,
        pluginDir: this.manifest?.dir || "", logger: this.logger, githubHelpers: github(),
        onCacheError: () => { if (this.active) new Notice(t("The offline copy could not be saved; your work on GitHub is unchanged.")); },
      });
      this.offData = this.dataLayer.subscribe(e => { this.changed(e.reason, e.keys); this.collab?.observe(e); });
    }
    return this.dataLayer;
  }
  get repoStates() { return this.active ? (this.repoStateStore ||= require("../../orbit-core/projects/engine").createRepoStates({ plugin: this })) : null; }
  get links() {
    return this.active ? (this.linkIndex ||= require("../../orbit-core/projects/smart-bind").createLinks({
      plugin: this, identityError: () => t("Enable Orbit Identity first: it says who you are in the vault."),
    })) : null;
  }

  onFileMenu(menu, file) {
    if (!this.active || !file || typeof menu?.addItem !== "function") return;
    const add = (title, icon, fn) => menu.addItem(i => { i.setSection?.("action"); i.setTitle(title).setIcon(icon).onClick(fn); });
    if (file instanceof TFile) {
      if (file.extension === "md" && this.projectOf(file.path)) add(t("Publish to the repository…"), "upload", () => { void this.run(() => this.openPublish(file)); });
      return;
    }
    if (!(file instanceof TFolder)) return;
    const bound = this.projectOf(file.path);
    if (bound) {
      const openLabel = t("Open project workspace");
      const split = this.app?.plugins?.plugins?.["orbit-split-explorer"];
      const splitHandles = bound.folder.toLowerCase() === String(file.path || "").toLowerCase()
        && (typeof split?.api?.isSplitActive === "function" ? split.api.isSplitActive() : Boolean(split?.splitActive));
      const dupTitles = [openLabel, "Open the project workspace", "\u6253\u5f00\u9879\u76ee\u5de5\u4f5c\u533a"];
      const dup = Array.isArray(menu.items) && menu.items.some(e => dupTitles.includes(String(e?.title ?? e?.titleEl?.textContent ?? "")));
      if (!splitHandles && !dup) add(openLabel, VIEW_ICON, () => { void this.run(() => this.open({ project: bound.id })); });
    }
    if (this.isMaintainer() && bindings.safeFolder(file.path)) {
      const fLow = bindings.folderKey(file.path);
      const direct = this.projects().find(p => bindings.folderKey(p.folder) === fLow) || null;
      add(direct ? t("Edit repository binding…") : t("Bind GitHub repository…"), "git-branch", () => this.openBindModal(direct ? { existing: direct } : { folder: file.path }));
    }
  }

  openBindModal(o = {}) { return openBindDialog(this, { ...o, onSaved: id => { o.onSaved?.(id); this.redrawSettings(); } }); }
  identity() { const api = this.app.plugins?.plugins?.["orbit-identity"]?.api; return api?.version === 1 ? api : null; }
  actor() { try { return this.identity()?.getActor?.() || ""; } catch { return ""; } }
  isManagedVault() { return this.managedVault !== false; }
  identityExpected() { return Boolean(this.identity() || this.app?.plugins?.enabledPlugins?.has?.("orbit-identity") || this.isManagedVault()); }
  identityPending() { return this.managedVault === null ? true : this.identity() ? !this.actor() : this.identityExpected(); }
  identityProblem() {
    if (this.managedChecked && this.managedVault === null) return t("Orbit Projects cannot verify whether this is a team vault. Check the vault and try again.");
    if (!this.identity() || this.actor() || !startupScheduler(this.app).reached("identity:actor")) return "";
    let r = "";
    try { r = this.identity().problems?.()?.find(s => typeof s === "string" && s) || ""; } catch {}
    return r || t("Orbit Identity could not tell who you are on this device. Set Git's user.email to your GitHub noreply address, then refresh your Git identity.");
  }
  openIdentityStatus() { try { return Boolean(this.app.commands?.executeCommandById?.("orbit-identity:open-identity")); } catch { return false; } }
  isMaintainer() {
    if (this.identityPending()) return false;
    const id = this.identity();
    if (!id) return !this.isManagedVault();
    try { const a = this.actor(); return Boolean(a && id.isAdmin?.(a) === true); } catch { return false; }
  }
  canCreateTask() { return Boolean(!this.identityPending() && typeof this.identity()?.request === "function"); }
  get bindingsProblem() { return this.bindingsError?.message ?? null; }
  bindingsPath() { return teamConfigPath(rootNames(this.app), bindings.FILE); }
  async readBindingsText(sync = teamFileReader(this.app)) {
    if (sync) return sync.readTeamFile(bindings.FILE);
    const p = this.bindingsPath();
    const a = this.app.vault.adapter;
    return (await a.exists(p)) ? await a.read(p) : null;
  }
  bindingNotice() {
    return this.bindingsWaiting
      ? { tone: "info", text: t("Waiting for Orbit Sync to verify the project bindings.") }
      : { tone: "error", text: t("The projects file is invalid and binds nothing: {reason}", { reason: this.bindingsProblem }) };
  }
  applyBindings(text, { announce = true, verified = false, error: failure } = {}) {
    this.bindingRead = null;
    const waiting = failure?.code === "NOT_READY";
    const { projects, error } = failure
      ? { projects: waiting && this.bindingsVerified ? this.projectsMap : {}, error: waiting ? failure : new Error(bindingsUnreadable()) }
      : bindings.parse(text);
    const problem = error?.message ?? null;
    if (problem && !waiting && problem !== this.bindingsProblem) this.logger.warn("projects.invalid", { path: this.bindingsPath(), reason: problem });
    const same = JSON.stringify(projects) === JSON.stringify(this.projectsMap) && problem === this.bindingsProblem && waiting === this.bindingsWaiting;
    this.bindingsWaiting = waiting;
    if (!waiting) this.bindingsVerified = verified && !problem;
    this.projectsMap = projects;
    this.bindingsError = error;
    this._projectsList = null;
    this.projectsEpoch++;
    if (same || !announce) return false;
    this.changed("bindings");
    this.collab?.refreshRows();
    this.redrawSettings();
    return true;
  }
  async loadBindings({ announce = true } = {}) {
    if (!this.active) return;
    const token = this.bindingRead = Symbol();
    let text, sync, error;
    try { sync = teamFileReader(this.app); text = await this.readBindingsText(sync); }
    catch (e) { error = e || new Error(bindingsUnreadable()); }
    if (this.active && token === this.bindingRead) this.applyBindings(text, { announce, verified: Boolean(sync), error });
  }
  async checkBinding(page, plan) {
    let text;
    try { text = await this.readBindingsText(); }
    catch (e) { if (e?.code === "NOT_READY") throw e; throw new Error(bindingsUnreadable()); }
    const parsed = bindings.parse(text);
    const current = bindings.projectOf(parsed.projects, page);
    if (parsed.error || !current || current.id !== plan.project || current.repo !== plan.repo
      || current.folder !== plan.folder || current.docs !== plan.docs) throw bindingConflict();
  }
  projects() { return (this._projectsList ||= Object.entries(this.projectsMap).map(([id, p]) => ({ id, ...p, broken: !(this.app.vault.getAbstractFileByPath(p.folder) instanceof TFolder) }))); }
  hasProjects() { for (const _ in this.projectsMap) return true; return false; }
  projectOf(p) { return bindings.projectOf(this.projectsMap, p); }
  project(id) { return Object.hasOwn(this.projectsMap, id) ? { id, ...this.projectsMap[id] } : null; }
  projectOfRepo(r) { const w = String(r || "").toLowerCase(); return this.projects().find(i => i.repo.toLowerCase() === w) || null; }

  async setProjects(projects) {
    if (!this.active || !this.isMaintainer()) throw requestErrors().requestRefusal(t("Only maintainers bind project folders."), "FORBIDDEN");
    const expected = bindings.serialize({ projects: this.projectsMap });
    let replacement;
    try { replacement = bindings.validate({ schema: bindings.SCHEMA, projects }).projects; }
    catch (error) { throw requestErrors().requestRefusal(error.message, "INVALID_ARGUMENT"); }
    return this.changeBindings(current => {
      if (bindings.serialize({ projects: current }) !== expected) throw bindingConflict();
      return replacement;
    });
  }

  editBinding(before, after) {
    return this.changeBindings(current => {
      if (before && !bindings.sameProject(current[before.id], before)) throw bindingConflict();
      const next = { ...current };
      if (before) delete next[before.id];
      if (after) {
        if (Object.hasOwn(next, after.id)) throw bindingConflict();
        return { ...next, [after.id]: after.value };
      }
      return next;
    });
  }

  async changeBindings(change) {
    const actor = this.actor(), epoch = this.bindingActorEpoch, path = this.bindingsPath();
    const check = () => {
      if (!this.active || this.bindingActorEpoch !== epoch || actor !== this.actor() || !this.isMaintainer()) {
        throw requestErrors().requestRefusal(t("Only maintainers bind project folders."), "FORBIDDEN");
      }
      if (path !== this.bindingsPath()) throw bindingConflict();
    };
    check();
    const write = async () => {
      if (!this.identity()) await this.detectManagedVault();
      check();
      if (this.bindingsError) throw this.bindingsError;
      const v = this.app.vault, sync = teamFileReader(this.app);
      const verified = sync ? await sync.readTeamFile(bindings.FILE) : null;
      const transform = raw => {
        check();
        if (sync && raw !== verified) throw bindingConflict();
        const { projects, error } = bindings.parse(raw);
        if (error) throw error;
        const next = change(projects);
        return next ? bindings.serialize({ projects: next }) : raw;
      };
      const file = v.getAbstractFileByPath(path);
      if (file instanceof TFile) {
        if (typeof v.process !== "function") throw new Error(bindingsUnreadable());
        await v.process(file, transform);
      } else {
        if (await v.adapter.exists(path)) throw bindingConflict();
        const text = transform(null);
        if (text === null) return this.projects();
        const dir = path.slice(0, path.lastIndexOf("/"));
        if (!v.getAbstractFileByPath(dir)) await v.createFolder(dir);
        check();
        await v.create(path, text);
      }
      await this.loadBindings();
      if (this.bindingsError) throw this.bindingsError;
      return this.projects();
    };
    const job = (this.bindingWrite || Promise.resolve()).then(write, write);
    this.bindingWrite = job;
    try { return await job; }
    finally { if (this.bindingWrite === job) this.bindingWrite = null; }
  }

  async folderMoved(from, to) {
    if (!this.active || !this.isMaintainer()) return;
    if (!this.bindingWrite && !bindings.renameFolder(this.projectsMap, from, to)) return;
    try { await this.changeBindings(current => bindings.renameFolder(current, from, to)); }
    catch (e) {
      this.logger.warn("projects.invalid", { path: to, reason: e?.code || "rename" });
      if (this.active) new Notice(require("./action-error").projectError(this.app, e, "folder-moved"));
    }
  }

  async updateSettings(patch = {}, meta = {}) {
    const before = this.settings;
    let nextBase = before.apiBase;
    if (Object.hasOwn(patch, "apiBase")) {
      const g = github();
      nextBase = g.normalizeBase(patch.apiBase, { allowLoopbackHttp: g.loopbackHttpAllowed() });
      if (!nextBase) throw new Error(t("The GitHub API address is not valid."));
    }
    const baseChanged = nextBase !== before.apiBase;
    this.settings = settingsFrom({ ...before, ...patch, ...(baseChanged ? { source: "" } : {}) }, nextBase);
    if (baseChanged) {
      this.expectedLogin = "";
      this.localDisconnected = false;
      this.saveLocalApiBase(this.settings.apiBase);
      this.connection.disconnect(this.actor());
      this.sessionChanged();
      this.changed("connection");
    }
    if (Object.hasOwn(meta, "expectedLogin")) this.expectedLogin = String(meta.expectedLogin || "").trim().toLowerCase();
    if (Object.hasOwn(meta, "disconnected")) this.localDisconnected = Boolean(meta.disconnected);
    this.saveDevicePrefs(this.actor());
    try { require("../../orbit-core/runtime/change-bus").changeBus(this.app).publish("settings", { plugin: this.manifest?.id || "orbit-projects" }); }
    catch (e) { this.logger.warn("projects.settings-event-failed", { code: errCode(e) }); }
    const shared = sharedSettingsOf(this.settings);
    this.storedData = shared;
    this.saving = (this.saving || Promise.resolve())
      .then(() => (this.active ? this.saveData(shared) : undefined))
      .catch(() => { if (this.active) new Notice(t("Orbit Projects settings were not saved.")); });
    return this.saving;
  }

  async onExternalSettingsChange() {
    if (!this.active) return;
    let loaded;
    try { loaded = await this.loadData(); } catch { return; }
    if (!this.active) return;
    this.storedData = plainObj(loaded);
    const next = settingsFrom({ ...this.storedData, ...this.loadDevicePrefs(this.actor()) }, this.settings.apiBase);
    if (JSON.stringify(next) !== JSON.stringify(this.settings)) { this.settings = next; this.changed("settings"); this.redrawSettings(); }
  }

  connected() { return !this.identityPending() && Boolean(this.settings.source) && this.connection.usable(this.settings.source, this.settings.apiBase, this.actor()); }
  session() {
    return this.active && this.settings.source && !this.identityPending()
      ? { source: this.settings.source, apiBase: this.settings.apiBase, actor: this.actor(), expectedActor: this.expectedLogin || "", requireActor: this.identityExpected() }
      : null;
  }
  probeLocalSources(o = {}) {
    return this.connection.probeLocalSources({
      apiBase: this.settings.apiBase, actor: this.actor(),
      allowProcess: Object.hasOwn(o, "allowProcess") ? Boolean(o.allowProcess) : Boolean(this.app?.vault?.adapter?.getBasePath?.()),
    });
  }
  shouldAutoConnectOnOpen() {
    return Boolean(this.active && !this.identityPending() && this.identity() && this.actor() && !this.settings.source
      && !this.localDisconnected && github().isGitHubCom(this.settings.apiBase) && this.app?.vault?.adapter?.getBasePath?.());
  }
  sessionKey() {
    return JSON.stringify([this.active, this.actor().toLowerCase(), this.settings.apiBase, this.settings.source, this.expectedLogin || "", this._connection?.generation?.() || 0]);
  }
  sessionChanged() {
    this.dataLayer?.account?.();
    this.reviewedThisSession?.clear();
    this.listViews?.clear();
    this.repoStateStore?.dispose();
    this.repoStateStore = null;
    this.linkIndex?.clear();
    this.collab?.reset?.();
  }
  openConnect() {
    const key = this.sessionKey();
    return auth().openConnectDialog(this.app, {
      apiBase: this.settings.apiBase, actor: this.actor(), probeLocal: () => this.probeLocalSources(),
      onConnect: c => {
        if (!this.active || key !== this.sessionKey()) throw new Error(t("The GitHub connection changed. Check the account and try again."));
        return this.connect(c);
      },
    });
  }
  async connect({ source, token, allowAccountMismatch = false, expectedActor = "" } = {}) {
    if (this.identityPending()) throw new Error(t("Enable Orbit Identity first: it says who you are in the vault."));
    const actor = this.actor(), apiBase = this.settings.apiBase;
    const current = () => this.active && this.actor() === actor && this.settings.apiBase === apiBase && !this.identityPending();
    const res = await this.connection.connect({
      source, token, apiBase: this.settings.apiBase, actor, expectedActor, allowAccountMismatch,
      request: this.http, requireActor: this.identityExpected(), current,
    });
    if (!current()) throw new Error(t("The GitHub connection changed. Check the account and try again."));
    const exp = allowAccountMismatch && actor && res.login && res.login.toLowerCase() !== actor.toLowerCase() ? res.login.toLowerCase() : "";
    await this.updateSettings({ source }, { expectedLogin: exp, disconnected: false });
    this.connectionChanged();
    return res;
  }
  async disconnect() {
    this.connection.disconnect(this.actor());
    await this.updateSettings({ source: "" }, { expectedLogin: "", disconnected: true });
    this.connectionChanged();
  }
  connectionChanged() { this.sessionChanged(); this.changed("connection"); this.redrawSettings(); if (this.connected()) void this.collab?.poll({ force: true }); }
  client(o = {}) { return this.active ? this.data.client(o) : Promise.resolve(null); }
  lookup(u) { return this.active ? this.data.lookup(u) : null; }
  fetchCard(u, o = {}) { return this.active ? this.data.fetchCard(u, o) : Promise.resolve(null); }
  remoteHead(q = {}) { return this.active ? this.data.remoteHead(q) : Promise.resolve(null); }

  listOf(project, kind, state) {
    if (!this.active || !project?.repo) return null;
    const list = this.data.list({ repo: project.repo, kind, state });
    if (!Array.isArray(list.items)) return null;
    this.listViews ||= new Map();
    const k = `${project.repo.toLowerCase()}|${kind}|${state}`;
    const memo = this.listViews.get(k);
    if (memo?.items === list.items && memo.fetchedAt === list.fetchedAt && memo.error === list.error) return memo.view;
    const view = Object.freeze({ items: list.items.map(legacyItemOf), at: list.fetchedAt, error: list.error });
    this.listViews.set(k, { items: list.items, fetchedAt: list.fetchedAt, error: list.error, view });
    return view;
  }
  reviewedByMe(r, n) {
    const v = String(this.connection.state().login || "").toLowerCase();
    const item = this.dataLayer?.item({ repo: r, number: n }) || { repo: r, number: n };
    return require("../../orbit-core/projects/entities").reviewedBy(item, v, this.reviewedThisSession);
  }
  async postToGitHub(project, number, { action, body = "", revision, retryId } = {}) {
    const repo = project.repo;
    const session = this.sessionKey();
    const text = String(body || "");
    if (action === "comment") await this.data.comment({ repo, number, body: text, retryId });
    else if (action === "approve" || action === "changes") await this.data.review({ repo, number, revision, retryId, event: action === "approve" ? "APPROVE" : "REQUEST_CHANGES", body: text });
    else throw new Error(t("Unknown action."));
    if (session !== this.sessionKey()) return;
    if (action !== "comment") this.reviewedThisSession.add(itemKeyOf(repo, number));
    this.afterOwnAction(project, number, action === "comment" ? null : "pull");
  }
  githubLogin() { return this.connection.state().login || this.expectedLogin || this.actor() || ""; }
  confirmGitHub({ anchor = null, label = "" } = {}) {
    const login = this.githubLogin() || "?";
    return askConfirm(this.app, { anchor, owner: this, title: t("Post to GitHub as @{login}?", { login }), confirmLabel: label || t("Post") });
  }
  afterOwnAction(project, number, kind = null) {
    if (!this.active) return;
    const repo = project.repo;
    const itemKind = kind || this.dataLayer?.item({ repo, number })?.kind || null;
    const lk = itemKind === "issue" ? "issues" : "pulls";
    const states = this.data.invalidateItem?.(repo, number, lk) || ["open"];
    for (const state of states) {
      void this.data.loadList({ repo, kind: lk, state }, { fresh: true, background: true }).catch(() => null);
    }
    void this.data.loadDetail({ repo, number, kind: itemKind }).catch(() => null);
  }
  runAction(project, number, action, o = {}) { return require("./actions").runAction(this, { project, number, action, ...o }); }
  repoState(p) { return p?.repo ? this.repoStates?.get(p.repo) || null : null; }
  loadRepoState(p, o = {}) { return p?.repo && this.repoStates ? this.repoStates.load(p.repo, o) : Promise.resolve(null); }
  tasksFor(p, n, o = {}) { return this.links ? this.links.tasksFor(p.repo, n, o) : Promise.resolve([]); }
  notesFor(p, i) { return this.links ? this.links.notesFor(p, i) : Promise.resolve([]); }
  async createTask(project, item) {
    const { created, task } = await this.links.createTask(project, item);
    new Notice(created ? t("Task created.") : t("A task for this item already exists."));
    this.changed("links", [itemKeyOf(project.repo, item.number)]);
    return task;
  }
  openPublish(file) { return require("./publish").openPublishDialog(this, file); }
  async publishPage(path, choices) {
    const f = this.app.vault.getAbstractFileByPath(path);
    if (!(f instanceof TFile)) throw new Error(t("Only Markdown pages can be published."));
    const res = await require("./publish").publishPage(this, f, choices);
    this.changed("published", [path]);
    return res;
  }
  async publishTarget(path) {
    const f = this.app.vault.getAbstractFileByPath(path);
    return f instanceof TFile ? require("./publish").defaultTarget(this.projectOf(path)?.docs, f.basename, await this.app.vault.read(f)) : null;
  }
  editRefusal(path) {
    if (this.identityPending()) return { pending: true, owners: [] };
    const id = this.identity();
    if (!id) return null;
    let v = null;
    try { v = id.access?.can?.("edit", path) ?? null; } catch {}
    const ref = require("../../orbit-core/collab/edit-refusal").editRefusal(
      this.isManagedVault() && v?.ok === false && v.reason === "unknown" ? { ...v, enforced: true } : v,
      { managed: this.isManagedVault() }
    );
    return ref ? { pending: ref.pending, owners: ref.owners } : null;
  }

  async open({ project, repo, number } = {}) {
    if (!this.active) return null;
    const target = project !== undefined ? this.project(project) : repo !== undefined ? this.projectOfRepo(repo) : null;
    if ((project !== undefined && !target) || (repo !== undefined && (!target || target.repo.toLowerCase() !== String(repo).toLowerCase()))) {
      throw new Error(t("This project or repository is no longer bound; nothing was opened."));
    }
    let leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE)[0];
    if (!leaf) {
      leaf = this.settings.openIn === "right" ? this.app.workspace.getRightLeaf(false) : this.app.workspace.getLeaf("tab");
      if (!leaf) throw new Error(t("The right sidebar is unavailable."));
      await leaf.setViewState({ type: VIEW_TYPE, active: true });
    }
    await this.app.workspace.revealLeaf(leaf);
    await leaf.loadIfDeferred?.();
    if (!this.active) return null;
    if (target && this.project(target.id)?.repo !== target.repo) throw new Error(t("The project changed; choose the item again."));
    const view = leaf.view?.getViewType?.() === VIEW_TYPE ? leaf.view : null;
    if (view && (target || number !== undefined)) {
      view.show({ ...(target ? { project: target.id } : {}), ...(number !== undefined ? { number: Number.isInteger(number) ? number : null } : {}) });
    }
    return view;
  }
  openItem(repo, number) { return this.run(() => this.open({ repo: repo || "", number })); }
  rememberProject(id) { if (id && id !== this.settings.lastProject) void this.updateSettings({ lastProject: id }); }
  frontmatterOf(file) { return this.app.metadataCache.getFileCache(file)?.frontmatter || {}; }
  changed(reason, keys = []) { if (this.active) this.app.workspace.trigger(CHANGED_EVENT, { reason, keys: [...keys] }); }
  redrawSettings() { if (this.settingsTab?.containerEl?.isConnected) this.settingsTab.display(); }
  async run(work, action = "command") {
    try { return await work(); }
    catch (e) { new Notice(require("./action-error").projectError(this.app, e, action)); return null; }
  }

  async agentRequest(input) {
    try {
      if (!input || typeof input !== "object" || Array.isArray(input) || typeof input.operation !== "string") {
        throw requestErrors().requestRefusal("Provide a JSON request object with an operation.", "INVALID_ARGUMENT");
      }
      const { PROJECTS_REQUEST_FIELDS } = require("./request-fields");
      const allowed = Object.hasOwn(PROJECTS_REQUEST_FIELDS, input.operation) ? PROJECTS_REQUEST_FIELDS[input.operation] : null;
      if (!allowed) throw requestErrors().requestRefusal("Unknown Orbit Projects operation. Use projects.list, projects.set or projects.status.", "UNKNOWN_OPERATION");
      const unknown = Object.keys(input).filter(k => !allowed.includes(k));
      if (unknown.length) throw requestErrors().requestRefusal(`Unknown ${input.operation} fields: ${unknown.join(", ")}.`, "INVALID_ARGUMENT");
      if (input.operation === "projects.list") return { projects: this.projects(), problem: this.bindingsProblem };
      if (input.operation === "projects.set") return { projects: await this.setProjects(input.projects) };
      if (input.operation === "projects.status") {
        const st = this.connection.state();
        const status = this.dataLayer?.status() || null;
        const cnt = (repo, kind) => { const items = this.dataLayer?.list({ repo, kind, state: "open" }).items; return Array.isArray(items) ? items.length : null; };
        const counts = Object.fromEntries(this.projects().map(p => [p.id, { pulls: cnt(p.repo, "pulls"), issues: cnt(p.repo, "issues") }]));
        return {
          source: this.settings.source || null, resolvedSource: st.resolvedSource || null, connected: st.connected, login: st.login || null,
          apiBase: github().normalizeBase(this.settings.apiBase, { allowLoopbackHttp: github().loopbackHttpAllowed() }),
          cache: { account: status?.account || null, offline: Boolean(status?.offline), graphql: status?.graphql || "unknown", rate: status?.rate || null },
          counts,
        };
      }
    } catch (e) {
      throw requestErrors().requestError(e);
    }
  }

  async clearCache() {
    const a = this.app.vault.adapter;
    const p = `${this.manifest.dir}/cache.json`;
    try { if (await a.exists(p)) await a.remove(p); } catch (e) {
      this.logger.warn("projects.cache-failed", { code: errCode(e) });
      throw new Error(t("Some GitHub cache files could not be cleared. Try again."));
    }
    await this.data.clear();
    this.repoStates?.clear();
    this.links?.clear();
    this.listViews?.clear();
  }

  onunload() {
    this.active = false;
    this._connection?.resetSession?.();
    this.api = undefined;
    this.lifetime?.abort();
    clearTimeout(this.bindingsTimer);
    clearTimeout(this.linksTimer);
    if (this.reviewTimer !== undefined) this.reviewTimers?.clearInterval?.(this.reviewTimer);
    this.unregRouter?.();
    this.unregRouter = null;
    this.collab?.dispose();
    this.repoStateStore?.dispose();
    this.offData?.();
    if (this.dataLayer) void this.dataLayer.dispose();
    this._http?.destroy?.();
    void this.logger?.dispose().catch(() => {});
    this.app.workspace.trigger(CHANGED_EVENT, { reason: "connection", keys: [] });
    require("../../orbit-core/ui/floating").closeOverlays(this);
    require("../../orbit-core/ui/kit-styles-runtime").releaseKitStyles(this);
  }
}

module.exports = OrbitProjectsPlugin;
