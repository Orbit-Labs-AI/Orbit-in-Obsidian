"use strict";
const { Plugin, Notice, TFile, TFolder } = require("obsidian");
const { t } = require("../../orbit-core/runtime/i18n");
const requestErrors = () => require("../../orbit-core/runtime/request-errors");
const { releaseKitStyles } = require("../../orbit-core/ui/kit-styles");
const { createLogger } = require("../../orbit-core/runtime/diagnostics");
const { startupScheduler } = require("../../orbit-core/runtime/startup");
const { windowHidden } = require("../../orbit-core/runtime/visibility");
const { teamConfigPath, rootNames, resolveTop, agentFolderOf, TEAM_CONFIG } = require("../../orbit-core/collab/vault-paths");
const { initI18n } = require("./catalog");
const bindings = require("./bindings");
const { createTransport, isGitHubCom, normalizeBase, loopbackHttpAllowed } = require("./github");
const { createConnection, openConnectDialog } = require("./auth");
const { API_BASE_STORAGE_KEY, deviceStorageKey, parseDevicePrefs, settingsFrom, sharedSettingsOf, openBindDialog, addSettingsTab } = require("./settings");
const { VIEW_TYPE, VIEW_ICON, RIBBON_TITLE, storedViewProject } = require("./view-type");

const BINDINGS_RELOAD_DEBOUNCE_MS = 300;
const CHANGED_EVENT = "orbit-projects:changed";
const IDENTITY_STATUS_COMMAND = "orbit-identity:open-identity";
const LEGACY_CACHE_FILE = "cache.json";
const isBindingsFile = path => typeof path === "string" && agentFolderOf(path) === "tools" && path.slice(path.indexOf("/") + 1) === `${TEAM_CONFIG}/${bindings.FILE}`;
const errorCode = error => (typeof error?.code === "string" ? error.code : error?.name || "error");
const plainObject = value => (value && typeof value === "object" && !Array.isArray(value) ? value : {});
const itemKeyOf = (repo, number) => `${String(repo || "").toLowerCase()}#${number}`;

function legacyItemOf(entity) {
  const user = login => ({ login });
  return {
    number: entity.number,
    title: entity.title,
    state: entity.state === "merged" ? "closed" : entity.state,
    draft: entity.draft,
    user: user(entity.author),
    assignees: (entity.assignees || []).map(user),
    requested_reviewers: (entity.requested || []).map(user),
    labels: (entity.labels || []).map(label => ({ name: label.name, color: label.color })),
    comments: entity.comments,
    created_at: entity.createdAt,
    updated_at: entity.updatedAt,
    closed_at: entity.closedAt,
    merged_at: entity.mergedAt,
    html_url: entity.url,
    ...(entity.kind === "pull" ? { pull_request: { html_url: entity.url }, head: entity.head || null, base: entity.base || null } : {}),
  };
}

function windowFocused(win) {
  if (!win || windowHidden(win)) return false;
  try { return typeof win.document?.hasFocus === "function" ? win.document.hasFocus() : true; } catch { return true; }
}

class OrbitProjectsPlugin extends Plugin {
  loadLocalApiBase() {
    try {
      const value = this.app?.loadLocalStorage?.(API_BASE_STORAGE_KEY);
      return typeof value === "string" ? value : "";
    } catch { return ""; }
  }
  saveLocalApiBase(value) {
    try {
      if (typeof this.app?.saveLocalStorage === "function") {
        this.app.saveLocalStorage(API_BASE_STORAGE_KEY, value ? String(value) : undefined);
      }
    } catch {}
  }
  loadDevicePrefs(actor = this.actor()) {
    try {
      return parseDevicePrefs(this.app?.loadLocalStorage?.(deviceStorageKey(actor)));
    } catch { return null; }
  }
  saveDevicePrefs(actor = this.actor()) {
    try {
      if (typeof this.app?.saveLocalStorage === "function") {
        const payload = {
          source: this.settings?.source || "",
          openIn: this.settings?.openIn || "tab",
          lastProject: this.settings?.lastProject || "",
          expectedLogin: this.expectedLogin || "",
          disconnected: Boolean(this.localDisconnected),
        };
        this.app.saveLocalStorage(deviceStorageKey(actor), JSON.stringify(payload));
      }
    } catch {}
  }
  applyStoredSettings(actor = this.actor()) {
    const prefs = this.loadDevicePrefs(actor);
    this.activeSettingsActor = actor.toLowerCase();
    this.expectedLogin = prefs?.expectedLogin || "";
    this.localDisconnected = Boolean(prefs?.disconnected);
    this.settings = settingsFrom({ ...plainObject(this.storedData), ...prefs }, this.settings?.apiBase || this.loadLocalApiBase());
  }
  syncActorSettings() {
    if (!this.active) return false;
    const nextActor = this.actor();
    const nextKey = nextActor.toLowerCase();
    if (nextKey === this.activeSettingsActor) return false;
    const switched = Boolean(this.activeSettingsActor && nextKey && this.activeSettingsActor !== nextKey);
    this.activeSettingsActor = nextKey;
    if (switched) this.connection.resetSession();
    const prefs = this.loadDevicePrefs(nextActor);
    const stored = plainObject(this.storedData);
    this.settings = settingsFrom(switched && !prefs ? { ...stored, source: "" } : { ...stored, ...prefs }, this.settings.apiBase);
    this.expectedLogin = prefs?.expectedLogin || "";
    this.localDisconnected = Boolean(prefs?.disconnected);
    return true;
  }
  managedByPlugins() {
    const plugins = this.app?.plugins, enabled = plugins?.enabledPlugins;
    return Boolean(this.identity() || plugins?.plugins?.["orbit-sync"] || enabled?.has?.("orbit-identity") || enabled?.has?.("orbit-sync"));
  }
  managedVaultMarkers() {
    const roots = rootNames(this.app), store = resolveTop(roots, "store");
    return [
      teamConfigPath(roots, "sync.json"),
      teamConfigPath(roots, "access.json"),
      teamConfigPath(roots, "protection.json"),
      `${store}/store.json`,
      `${store}/team/team.json`,
    ];
  }
  async detectManagedVault() {
    let found = this.managedByPlugins();
    if (!found) {
      const markers = this.managedVaultMarkers();
      found = markers.some(marker => Boolean(this.app?.vault?.getAbstractFileByPath?.(marker)));
      const adapter = this.app?.vault?.adapter;
      if (!found && typeof adapter?.exists === "function") {
        const answers = await Promise.all(markers.map(marker => Promise.resolve().then(() => adapter.exists(marker)).catch(() => false)));
        found = answers.some(Boolean);
      }
    }
    const prev = this.managedVault;
    this.managedVault = found;
    if (prev !== null && prev !== undefined && prev !== found && this.active) {
      this.changed("identity");
      this.redrawSettings();
    }
    return found;
  }

  async onload() {
    this.ribbon = this.addRibbonIcon(VIEW_ICON, RIBBON_TITLE, () => { void this.run(() => this.open({ reveal: true })); });
    initI18n(this.app);
    this.labelRibbon();
    this.active = true;
    this.lifetime = new AbortController();
    this.managedVault = null;
    this.storedData = null;
    this.expectedLogin = "";
    this.localDisconnected = false;
    this.activeSettingsActor = "";
    this.projectsMap = {}; this.bindingsProblem = null; this._projectsList = null; this.projectsEpoch = 1;
    this.reviewedThisSession = new Set();
    this.logger = createLogger(this.app, { plugin: this.manifest?.id || "orbit-projects", build: this.manifest?.version });
    this.applyStoredSettings();
    this.http = createTransport({ allowLoopbackHttp: () => loopbackHttpAllowed() });
    this.connection = createConnection(this.app, {
      gitBinary: () => this.app.plugins?.plugins?.["orbit-sync"]?.local?.gitBinary || "",
      cwd: () => this.app.vault.adapter?.getBasePath?.(),
      allowLoopbackHttp: () => loopbackHttpAllowed(),
      http: this.http,
      onInvalidate: () => { this.changed("connection"); this.redrawSettings(); },
    });
    this.registerView(VIEW_TYPE, leaf => new (require("./workspace-view").ProjectsView)(leaf, this));
    this.registerCommands();
    this.registerEvent(this.app.workspace.on("file-menu", (menu, file) => this.onFileMenu(menu, file)));
    const touched = (file, oldPath, kind) => {
      if (kind !== "modify") { this._projectsList = null; this.projectsEpoch++; }
      if (isBindingsFile(file?.path) || isBindingsFile(oldPath)) { clearTimeout(this.bindingsTimer); this.bindingsTimer = setTimeout(() => { void this.loadBindings(); }, BINDINGS_RELOAD_DEBOUNCE_MS); }
    };
    for (const name of ["create", "modify", "delete"]) this.registerEvent(this.app.vault.on(name, file => touched(file, undefined, name)));
    this.registerEvent(this.app.vault.on("rename", (file, oldPath) => { touched(file, oldPath, "rename"); if (file instanceof TFolder) void this.folderMoved(oldPath, file.path); }));
    this.settingsTab = addSettingsTab(this);
    this.registerWorkspaceEvents();
    this.api = Object.freeze({ version: 1,
      projects: () => this.projects(),
      projectOf: path => this.projectOf(path),
      connected: () => this.connected(),
      open: options => this.open(options),
      lookup: url => this.lookup(url),
      fetchCard: (url, options) => this.fetchCard(url, options),
      remoteHead: query => this.remoteHead(query),
      request: input => this.agentRequest(input) });
    const [stored, , bindingsText] = await Promise.all([
      this.loadData().catch(() => null),
      this.detectManagedVault(),
      this.readBindingsText(),
    ]);
    if (!this.active) return;
    this.storedData = plainObject(stored);
    this.applyStoredSettings();
    this.applyBindings(bindingsText, { announce: false });
    const scheduler = startupScheduler(this.app), signal = this.lifetime.signal;
    void scheduler.schedule(() => this.start(), { priority: "background", label: "projects:start", signal }).catch(() => null);
    void scheduler.schedule(() => this.preload(), { priority: "idle", label: "projects:preload", signal }).catch(() => null);
  }

  registerCommands() {
    this.addCommand({ id: "open", name: t("Open projects"), callback: () => { void this.run(() => this.open({ reveal: true })); } });
    this.addCommand({ id: "refresh", name: t("Refresh projects"), callback: () => { void this.run(() => this.refreshAll()); } });
    this.addCommand({ id: "connect", name: t("Connect GitHub…"), callback: () => this.openConnect() });
    this.addCommand({ id: "bind-folder", name: t("Bind GitHub repository…"), checkCallback: checking => {
      if (!this.isMaintainer()) return false;
      if (!checking) this.openBindModal();
      return true;
    } });
    this.addCommand({ id: "clear-cache", name: t("Clear the GitHub cache"), callback: () => { void this.run(async () => { await this.clearCache(); new Notice(t("The GitHub cache is cleared.")); }); } });
    this.addCommand({ id: "publish", name: t("Publish to the repository…"), checkCallback: checking => {
      const file = this.app.workspace.getActiveFile();
      if (!(file instanceof TFile) || file.extension !== "md" || !this.projectOf(file.path)) return false;
      if (!checking) void this.run(() => this.openPublish(file));
      return true;
    } });
  }
  labelRibbon() {
    try { this.ribbon?.setAttribute?.("aria-label", t("Open Orbit Projects")); } catch (error) { this.logger?.warn("projects.ribbon-label-failed", { code: errorCode(error) }); }
  }
  registerWorkspaceEvents() {
    const workspace = this.app.workspace;
    this.registerEvent(workspace.on("orbit-sync:team-settings", () => this.redrawSettings()));
    this.registerEvent(workspace.on("orbit-sync:changed", () => { void this.detectManagedVault(); }));
    this.registerEvent(workspace.on("orbit-identity:changed", () => this.onIdentityChanged()));
    this.registerEvent(workspace.on("orbit-language:changed", () => {
      initI18n(this.app);
      this.labelRibbon();
      this.registerCommands();
      this.collab?.refreshRows();
      this.changed("settings");
      this.redrawSettings();
    }));
    this.registerEvent(workspace.on("orbit-notify:changed", () => { this.collab?.provide(); }));
    const win = this.mainWindow();
    if (win && typeof win.addEventListener === "function") {
      this.registerDomEvent(win, "focus", () => this.onWindowFocus());
      this.registerDomEvent(win, "online", () => this.onOnline(true));
      this.registerDomEvent(win, "offline", () => this.onOnline(false));
    }
  }
  mainWindow() {
    return this.app.workspace?.containerEl?.ownerDocument?.defaultView || (typeof window !== "undefined" ? window : null);
  }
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
    this.collab = createCollab({ plugin: this, focused: () => windowFocused(win) });
    this.collab.provide();
    const timers = win && typeof win.setInterval === "function" ? win : globalThis;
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
    void this.collab?.poll();
    void this.repoStateStore?.revalidate();
  }
  onOnline(online) {
    if (!this.active) return;
    this.dataLayer?.setOnline(online);
    if (online) void this.collab?.poll();
  }
  async refreshAll() {
    const views = this.app.workspace.getLeavesOfType(VIEW_TYPE).map(leaf => leaf.view).filter(view => typeof view?.refresh === "function");
    await Promise.allSettled([...views.map(view => view.refresh(true)), this.collab?.poll({ force: true }), this.repoStateStore?.revalidate()]);
  }

  get data() {
    if (!this.dataLayer) {
      const { createProjectsData } = require("./data");
      this.dataLayer = createProjectsData({ app: this.app, connection: this.connection, session: () => this.session(), http: this.http, pluginDir: this.manifest?.dir || "", logger: this.logger });
      this.offData = this.dataLayer.subscribe(event => this.onDataEvent(event));
    }
    return this.dataLayer;
  }
  get repoStates() {
    if (!this.repoStateStore && this.active) this.repoStateStore = require("./repo-state").createRepoStates({ plugin: this });
    return this.repoStateStore || null;
  }
  get links() {
    if (!this.linkIndex && this.active) this.linkIndex = require("./links").createLinks({ plugin: this });
    return this.linkIndex || null;
  }
  onDataEvent(event) {
    this.changed(event.reason, event.keys);
    this.collab?.observe(event);
  }

  onFileMenu(menu, file) {
    if (!this.active || !file || !menu || typeof menu.addItem !== "function") return;
    if (file instanceof TFile) {
      if (file.extension !== "md" || !this.projectOf(file.path)) return;
      menu.addItem(item => {
        if (typeof item.setSection === "function") item.setSection("action");
        item.setTitle(t("Publish to the repository…")).setIcon("upload").onClick(() => { void this.run(() => this.openPublish(file)); });
      });
      return;
    }
    if (!(file instanceof TFolder)) return;
    const bound = this.projectOf(file.path);
    if (bound) {
      const exactBound = bound.folder.toLowerCase() === String(file.path || "").toLowerCase();
      const splitHandlesExact = exactBound && Boolean(this.app?.plugins?.plugins?.["orbit-split-explorer"]?.splitActive);
      const openLabel = t("Open project workspace");
      const alreadyHasOpen = Array.isArray(menu.items) && menu.items.some(entry => {
        const title = String(entry?.title ?? entry?.titleEl?.textContent ?? "");
        return title === openLabel || title === "Open the project workspace" || title === "打开项目工作区";
      });
      if (!splitHandlesExact && !alreadyHasOpen) {
        menu.addItem(item => {
          if (typeof item.setSection === "function") item.setSection("action");
          item.setTitle(openLabel).setIcon(VIEW_ICON).onClick(() => { void this.run(() => this.open({ project: bound.id })); });
        });
      }
    }
    if (this.isMaintainer() && bindings.safeFolder(file.path)) {
      const direct = this.projects().find(p => p.folder === file.path) || null;
      menu.addItem(item => {
        if (typeof item.setSection === "function") item.setSection("action");
        item
          .setTitle(direct ? t("Edit repository binding…") : t("Bind GitHub repository…"))
          .setIcon("git-branch")
          .onClick(() => this.openBindModal(direct ? { existing: direct } : { folder: file.path }));
      });
    }
  }

  openBindModal(options = {}) {
    return openBindDialog(this, {
      ...options,
      onSaved: id => {
        options.onSaved?.(id);
        if (this.settingsTab?.containerEl?.isConnected) this.settingsTab.display();
      },
    });
  }

  identity() { const api = this.app.plugins?.plugins?.["orbit-identity"]?.api; return api?.version === 1 ? api : null; }
  actor() { try { return this.identity()?.getActor?.() || ""; } catch { return ""; } }
  isManagedVault() { return this.managedVault !== false; }
  identityExpected() {
    const enabled = this.app?.plugins?.enabledPlugins;
    return Boolean(this.identity() || enabled?.has?.("orbit-identity") || this.isManagedVault());
  }
  identityPending() {
    if (this.managedVault === null) return true;
    const id = this.identity();
    if (id) return !this.actor();
    return this.identityExpected();
  }
  identityProblem() {
    if (!this.identity() || this.actor() || !startupScheduler(this.app).reached("identity:actor")) return "";
    let reported = "";
    try { reported = this.identity().problems?.()?.find(text => typeof text === "string" && text) || ""; } catch { reported = ""; }
    return reported || t("Orbit Identity could not tell who you are on this device. Set Git's user.email to your GitHub noreply address, then refresh your Git identity.");
  }
  openIdentityStatus() {
    try { return Boolean(this.app.commands?.executeCommandById?.(IDENTITY_STATUS_COMMAND)); } catch { return false; }
  }
  isMaintainer() {
    if (this.identityPending()) return false;
    const id = this.identity();
    if (!id) return !this.isManagedVault();
    try { const actor = this.actor(); return Boolean(actor && id.isAdmin?.(actor) === true); } catch { return false; }
  }
  canCreateTask() {
    return Boolean(!this.identityPending() && typeof this.identity()?.request === "function");
  }

  bindingsPath() { return teamConfigPath(rootNames(this.app), bindings.FILE); }
  async readBindingsText() {
    const path = this.bindingsPath(), adapter = this.app.vault.adapter;
    try { return (await adapter.exists(path)) ? await adapter.read(path) : null; } catch { return null; }
  }
  applyBindings(text, { announce = true } = {}) {
    const { projects, problem } = bindings.parse(text);
    if (problem && problem !== this.bindingsProblem) this.logger.warn("projects.invalid", { path: this.bindingsPath(), reason: problem });
    const same = JSON.stringify(projects) === JSON.stringify(this.projectsMap) && problem === this.bindingsProblem;
    this.projectsMap = projects; this.bindingsProblem = problem;
    this._projectsList = null; this.projectsEpoch++;
    if (same || !announce) return false;
    this.changed("bindings");
    this.collab?.refreshRows();
    this.redrawSettings();
    return true;
  }
  async loadBindings() {
    if (!this.active) return;
    const text = await this.readBindingsText();
    if (this.active) this.applyBindings(text);
  }
  projects() {
    if (!this._projectsList) {
      this._projectsList = Object.entries(this.projectsMap).map(([id, project]) => ({
        id,
        ...project,
        broken: !(this.app.vault.getAbstractFileByPath(project.folder) instanceof TFolder),
      }));
    }
    return this._projectsList;
  }
  hasProjects() {
    for (const _ in this.projectsMap) return true;
    return false;
  }
  projectOf(path) { return bindings.projectOf(this.projectsMap, path); }
  project(id) { const project = this.projectsMap[id]; return project ? { id, ...project } : null; }
  projectOfRepo(repo) { const wanted = String(repo || "").toLowerCase(); return this.projects().find(item => item.repo.toLowerCase() === wanted) || null; }
  async setProjects(projects) {
    if (!this.isMaintainer()) throw requestErrors().requestRefusal(t("Only maintainers bind project folders."), "FORBIDDEN");
    const text = bindings.serialize({ projects }), path = this.bindingsPath(), vault = this.app.vault;
    const file = vault.getAbstractFileByPath(path);
    if (file instanceof TFile) { if (await vault.read(file) !== text) await vault.modify(file, text); }
    else {
      const folder = path.slice(0, path.lastIndexOf("/"));
      if (!vault.getAbstractFileByPath(folder)) await vault.createFolder(folder).catch(() => {});
      await vault.create(path, text);
    }
    await this.loadBindings();
    return this.projects();
  }
  async folderMoved(from, to) {
    if (!this.active || !this.isMaintainer()) return;
    const next = bindings.renameFolder(this.projectsMap, from, to);
    if (!next) return;
    try { await this.setProjects(next); } catch (error) { this.logger.warn("projects.invalid", { path: to, reason: error?.message || "rename" }); }
  }

  async updateSettings(patch = {}, meta = {}) {
    const before = this.settings;
    let nextApiBase = before.apiBase;
    if (Object.hasOwn(patch, "apiBase")) {
      const validated = normalizeBase(patch.apiBase, { allowLoopbackHttp: loopbackHttpAllowed() });
      if (!validated) throw new Error(t("The GitHub API address is not valid."));
      nextApiBase = validated;
    }
    const baseChanged = nextApiBase !== before.apiBase;
    this.settings = settingsFrom({ ...before, ...patch, ...(baseChanged ? { source: "" } : {}) }, nextApiBase);
    if (baseChanged) {
      this.expectedLogin = "";
      this.localDisconnected = false;
      this.saveLocalApiBase(this.settings.apiBase);
      this.connection.disconnect(this.actor());
      this.changed("connection");
    }
    if (Object.hasOwn(meta, "expectedLogin")) this.expectedLogin = String(meta.expectedLogin || "").trim().toLowerCase();
    if (Object.hasOwn(meta, "disconnected")) this.localDisconnected = Boolean(meta.disconnected);
    this.saveDevicePrefs(this.actor());
    this.publishSettingsChange();
    const shared = sharedSettingsOf(this.settings);
    this.storedData = shared;
    this.saving = (this.saving || Promise.resolve()).then(() => (this.active ? this.saveData(shared) : undefined)).catch(() => {
      if (this.active) new Notice(t("Orbit Projects settings were not saved."));
    });
    return this.saving;
  }
  publishSettingsChange() {
    try { require("../../orbit-core/runtime/change-bus").changeBus(this.app).publish("settings", { plugin: this.manifest?.id || "orbit-projects" }); }
    catch (error) { this.logger.warn("projects.settings-event-failed", { code: errorCode(error) }); }
  }
  async onExternalSettingsChange() {
    if (!this.active) return;
    let loaded;
    try { loaded = await this.loadData(); } catch { return; }
    if (!this.active) return;
    this.storedData = plainObject(loaded);
    const prefs = this.loadDevicePrefs(this.actor());
    const next = settingsFrom({ ...this.storedData, ...prefs }, this.settings.apiBase);
    if (JSON.stringify(next) === JSON.stringify(this.settings)) return;
    this.settings = next;
    this.changed("settings");
    this.redrawSettings();
  }

  connected() {
    if (this.identityPending()) return false;
    return Boolean(this.settings.source) && this.connection.usable(this.settings.source, this.settings.apiBase, this.actor());
  }
  session() {
    if (!this.active || !this.settings.source || this.identityPending()) return null;
    return { source: this.settings.source, apiBase: this.settings.apiBase, actor: this.actor(), expectedActor: this.expectedLogin || "", requireActor: this.identityExpected() };
  }
  probeLocalSources(options = {}) {
    const allowProcess = Object.hasOwn(options, "allowProcess")
      ? Boolean(options.allowProcess)
      : Boolean(this.app?.vault?.adapter?.getBasePath?.());
    return this.connection.probeLocalSources({ apiBase: this.settings.apiBase, actor: this.actor(), allowProcess });
  }
  shouldAutoConnectOnOpen() {
    return Boolean(
      this.active
      && !this.identityPending()
      && this.identity()
      && this.actor()
      && !this.settings.source
      && !this.localDisconnected
      && isGitHubCom(this.settings.apiBase)
      && this.app?.vault?.adapter?.getBasePath?.(),
    );
  }
  openConnect() {
    return openConnectDialog(this.app, {
      apiBase: this.settings.apiBase,
      actor: this.actor(),
      onConnect: choice => this.connect(choice),
      probeLocal: () => this.probeLocalSources(),
    });
  }
  async connect({ source, token, allowAccountMismatch = false, expectedActor = "" } = {}) {
    if (this.identityPending()) throw new Error(t("Enable Orbit Identity first: it says who you are in the vault."));
    const actor = this.actor(), requireActor = this.identityExpected();
    const result = await this.connection.connect({ source, token, apiBase: this.settings.apiBase, actor, expectedActor, allowAccountMismatch, request: this.http, requireActor });
    const nextExpectedLogin = (allowAccountMismatch && actor && result.login && result.login.toLowerCase() !== actor.toLowerCase())
      ? result.login.toLowerCase()
      : "";
    await this.updateSettings({ source }, { expectedLogin: nextExpectedLogin, disconnected: false });
    this.connectionChanged();
    return result;
  }
  async disconnect() {
    this.connection.disconnect(this.actor());
    await this.updateSettings({ source: "" }, { expectedLogin: "", disconnected: true });
    this.connectionChanged();
  }
  connectionChanged() {
    this.changed("connection");
    this.redrawSettings();
    if (this.connected()) void this.collab?.poll({ force: true });
  }
  client({ force = false } = {}) {
    if (!this.active) return Promise.resolve(null);
    return this.data.client({ force });
  }

  lookup(url) { return this.active ? this.data.lookup(url) : null; }
  fetchCard(url, options = {}) { return this.active ? this.data.fetchCard(url, options) : Promise.resolve(null); }
  remoteHead(query = {}) { return this.active ? this.data.remoteHead(query) : Promise.resolve(null); }

  listOf(project, kind, state) {
    if (!this.active || !project?.repo) return null;
    const list = this.data.list({ repo: project.repo, kind, state });
    if (!Array.isArray(list.items)) return null;
    this.listViews ||= new Map();
    const memo = this.listViews.get(list.key);
    if (memo?.revision === list.revision) return memo.view;
    const view = Object.freeze({ items: list.items.map(legacyItemOf), at: list.fetchedAt, error: list.error, digest: list.revision });
    this.listViews.set(list.key, { revision: list.revision, view });
    return view;
  }
  reviewedByMe(repo, number) {
    const viewer = String(this.connection.state().login || "").toLowerCase();
    if (!viewer) return false;
    if (this.reviewedThisSession.has(itemKeyOf(repo, number))) return true;
    const latest = this.dataLayer?.item({ repo, number })?.review?.latest;
    return Boolean(latest && Object.hasOwn(latest, viewer));
  }
  async postToGitHub(project, number, { action, body = "" } = {}) {
    const repo = project.repo, text = String(body || "");
    if (action === "comment") await this.data.comment({ repo, number, body: text });
    else if (action === "approve" || action === "changes") await this.data.review({ repo, number, event: action === "approve" ? "APPROVE" : "REQUEST_CHANGES", body: text });
    else throw new Error(t("Unknown action."));
    if (action !== "comment") this.reviewedThisSession.add(itemKeyOf(repo, number));
    this.afterOwnAction(project, number, action === "comment" ? null : "pull");
  }
  confirmGitHub({ anchor = null, label = "" } = {}) {
    const { askConfirm } = require("./confirm");
    const login = this.connection.state().login || this.expectedLogin || this.actor() || "?";
    return askConfirm(this.app, { anchor, owner: this, title: t("Post to GitHub as @{login}?", { login }), confirmLabel: label || t("Post") });
  }
  afterOwnAction(project, number, kind = null) {
    if (!this.active) return;
    const repo = project.repo;
    const itemKind = kind || this.dataLayer?.item({ repo, number })?.kind || null;
    const listKind = itemKind === "issue" ? "issues" : "pulls";
    if (Array.isArray(this.data.list({ repo, kind: listKind, state: "open" }).items)) {
      void this.data.loadList({ repo, kind: listKind, state: "open" }, { fresh: true, background: true }).catch(() => null);
    }
    void this.data.loadDetail({ repo, number, kind: itemKind }, { background: true }).catch(() => null);
  }
  runAction(project, number, action, options = {}) {
    return require("./actions").runAction(this, { project, number, action, ...options });
  }

  repoState(project) { return project?.repo ? this.repoStates?.get(project.repo) || null : null; }
  loadRepoState(project, options = {}) { return project?.repo && this.repoStates ? this.repoStates.load(project.repo, options) : Promise.resolve(null); }
  tasksFor(project, number, options = {}) { return this.links ? this.links.tasksFor(project.repo, number, options) : Promise.resolve([]); }
  notesFor(project, item) { return this.links ? this.links.notesFor(project, item) : Promise.resolve([]); }
  async createTask(project, item) {
    const { created, task } = await this.links.createTask(project, item);
    new Notice(created ? t("Task created.") : t("A task for this item already exists."));
    this.changed("links", [itemKeyOf(project.repo, item.number)]);
    return task;
  }

  openPublish(file) { return require("./publish").openPublishDialog(this, file); }
  async publishPage(path, choices) {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) throw new Error(t("Only Markdown pages can be published."));
    const result = await require("./publish").publishPage(this, file, choices);
    this.changed("published", [path]);
    return result;
  }
  async publishTarget(path) {
    const file = this.app.vault.getAbstractFileByPath(path);
    return file instanceof TFile ? require("./publish").defaultTarget(this.projectOf(path)?.docs, file.basename, await this.app.vault.read(file)) : null;
  }
  editRefusal(path) {
    if (this.identityPending()) return { pending: true, owners: [] };
    const id = this.identity();
    if (!id) return null;
    const managed = this.isManagedVault();
    let verdict = null;
    try { verdict = typeof id.access?.can === "function" ? id.access.can("edit", path) : null; } catch { verdict = null; }
    const unknownInManagedVault = managed && verdict?.ok === false && verdict.reason === "unknown";
    const refusal = require("../../orbit-core/collab/edit-refusal").editRefusal(unknownInManagedVault ? { ...verdict, enforced: true } : verdict, { managed });
    return refusal ? { pending: refusal.pending, owners: refusal.owners } : null;
  }

  async open({ project, repo, number } = {}) {
    if (!this.active) return null;
    const target = (project && this.project(project)) || (repo && this.projectOfRepo(repo)) || null;
    let leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE)[0];
    if (!leaf) {
      leaf = this.settings.openIn === "right" ? this.app.workspace.getRightLeaf(false) : this.app.workspace.getLeaf("tab");
      if (!leaf) throw new Error(t("The right sidebar is unavailable."));
      await leaf.setViewState({ type: VIEW_TYPE, active: true });
    }
    await this.app.workspace.revealLeaf(leaf);
    if (typeof leaf.loadIfDeferred === "function") await leaf.loadIfDeferred();
    const view = leaf.view?.getViewType?.() === VIEW_TYPE ? leaf.view : null;
    if (view && (target || number !== undefined)) view.show({ ...(target ? { project: target.id } : {}), ...(number !== undefined ? { number: Number.isInteger(number) ? number : null } : {}) });
    return view;
  }
  openItem(repo, number) {
    const target = this.projectOfRepo(repo);
    return this.run(() => this.open(target ? { project: target.id, number } : { repo, number }));
  }
  rememberProject(id) { if (id && id !== this.settings.lastProject) void this.updateSettings({ lastProject: id }); }
  frontmatterOf(file) { return this.app.metadataCache.getFileCache(file)?.frontmatter || {}; }
  changed(reason, keys = []) {
    if (!this.active) return;
    this.app.workspace.trigger(CHANGED_EVENT, { reason, keys: [...keys] });
  }
  redrawSettings() { if (this.settingsTab?.containerEl?.isConnected) this.settingsTab.display(); }
  async run(work) {
    try { return await work(); } catch (error) { new Notice(error?.message || String(error)); return null; }
  }

  async agentRequest(input) {
    try { return await this.answerRequest(input); }
    catch (error) { throw requestErrors().requestError(error); }
  }

  async answerRequest(input) {
    if (!input || typeof input !== "object" || Array.isArray(input) || typeof input.operation !== "string") throw requestErrors().requestRefusal("Provide a JSON request object with an operation.", "INVALID_ARGUMENT");
    const { PROJECTS_REQUEST_FIELDS } = require("./request-fields");
    const allowed = Object.hasOwn(PROJECTS_REQUEST_FIELDS, input.operation) ? PROJECTS_REQUEST_FIELDS[input.operation] : null;
    if (!allowed) throw requestErrors().requestRefusal("Unknown Orbit Projects operation. Use projects.list, projects.set or projects.status.", "UNKNOWN_OPERATION");
    const unknown = Object.keys(input).filter(key => !allowed.includes(key));
    if (unknown.length) throw requestErrors().requestRefusal(`Unknown ${input.operation} fields: ${unknown.join(", ")}.`, "INVALID_ARGUMENT");
    if (input.operation === "projects.list") return { projects: this.projects(), problem: this.bindingsProblem };
    if (input.operation === "projects.set") return { projects: await this.setProjects(input.projects) };
    if (input.operation !== "projects.status") throw requestErrors().requestRefusal(`Unknown Orbit Projects operation: ${input.operation}`, "UNKNOWN_OPERATION");
    const state = this.connection.state(), counts = {};
    for (const project of this.projects()) {
      const count = kind => { const items = this.dataLayer?.list({ repo: project.repo, kind, state: "open" }).items; return Array.isArray(items) ? items.length : null; };
      counts[project.id] = { pulls: count("pulls"), issues: count("issues") };
    }
    const status = this.dataLayer?.status() || null;
    return {
      source: this.settings.source || null,
      resolvedSource: state.resolvedSource || null,
      connected: state.connected,
      login: state.login || null,
      apiBase: normalizeBase(this.settings.apiBase, { allowLoopbackHttp: loopbackHttpAllowed() }),
      cache: { account: status?.account || null, offline: Boolean(status?.offline), graphql: status?.graphql || "unknown", rate: status?.rate || null },
      counts,
    };
  }

  async clearCache() {
    await this.data.clear();
    this.repoStates?.clear();
    this.links?.clear();
    this.listViews?.clear();
    const adapter = this.app.vault.adapter, path = `${this.manifest.dir}/${LEGACY_CACHE_FILE}`;
    try { if (await adapter.exists(path)) await adapter.remove(path); } catch (error) { this.logger.warn("projects.cache-failed", { code: errorCode(error) }); }
    this.changed("cards");
  }

  onunload() {
    this.active = false; this.api = undefined;
    this.lifetime?.abort();
    clearTimeout(this.bindingsTimer);
    if (this.reviewTimer !== undefined) this.reviewTimers?.clearInterval?.(this.reviewTimer);
    this.collab?.dispose();
    this.repoStateStore?.dispose();
    this.offData?.();
    if (this.dataLayer) void this.dataLayer.dispose();
    void this.logger?.dispose().catch(() => {});
    this.app.workspace.trigger(CHANGED_EVENT, { reason: "connection", keys: [] });
    require("../../orbit-core/ui/floating").closeOverlays(this);
    releaseKitStyles(this);
  }
}
module.exports = OrbitProjectsPlugin;
