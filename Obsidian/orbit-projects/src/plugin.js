"use strict";
// Orbit Projects (0.0.1+): binds project folders of the team vault to GitHub repositories. Members see the repository's
// issues and pull requests in the project's view, review with their own GitHub account and publish final pages as pull
// requests. Nothing read from GitHub is written into the vault: lists and items live in this device's cache
// (<config>/plugins/orbit-projects/cache.json), so a private repository's titles never reach members without access and
// no fetch becomes a commit. The plugin writes only <Tools>/obsidian/projects.json (maintainers), `orbit_published` on a
// page that was published, and its own folder.
const { Plugin, Notice, Modal, TFile, TFolder } = require("obsidian");
const { t } = require("../../orbit-core/runtime/i18n");
const { releaseKitStyles } = require("../../orbit-core/ui/kit-styles");
const { createLogger } = require("../../orbit-core/runtime/diagnostics");
const { teamConfigPath, rootNames, agentFolderOf, TEAM_CONFIG } = require("../../orbit-core/collab/vault-paths");
const { initI18n } = require("./catalog");
const bindings = require("./bindings");
const { createCache, createTransport, isGitHubCom, isCardBaseCompatible, parseCardUrl, cardKey, cardSummary, reviewState, checksState, normalizeBase, loopbackHttpAllowed } = require("./github");
const { createConnection, openConnectDialog } = require("./auth");
const { API_BASE_STORAGE_KEY, deviceStorageKey, parseDevicePrefs, settingsFrom, sharedSettingsOf, openBindDialog, addSettingsTab } = require("./settings");
const { VIEW_TYPE, ITEM_META, indexItem, ProjectsView } = require("./workspace-view");
const publish = require("./publish");

const CACHE_FILE = "cache.json";
const SAVE_MS = 30 * 1000;
const CARD_MS = 60 * 60 * 1000;
const BINDINGS_DELAY = 300;
// Review state and checks of the rows on screen are loaded this many at a time.
const EXTRAS_AT_ONCE = 4;
const REVIEW_URL_RE = /\/repos\/([^/]+)\/([^/]+)\/pulls\/(\d+)\/reviews(?:\?|$)/;
const isBindingsFile = path => typeof path === "string" && agentFolderOf(path) === "tools" && path.slice(path.indexOf("/") + 1) === `${TEAM_CONFIG}/${bindings.FILE}`;
const errorCode = error => (typeof error?.code === "string" ? error.code : error?.name || "error");

function computeListDigest(items) {
  let out = `${items.length}:`;
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    indexItem(it);
    out += `${it.number ?? ""}\t${it.updated_at || ""}\t${it.state || ""}\t${it.title || ""}\n`;
  }
  return out;
}

// One question before a post to GitHub. Resolves true when confirmed.
function confirmDialog(app, text, action) {
  return new Promise(resolve => {
    let answered = false;
    class ConfirmModal extends Modal {
      onOpen() {
        this.modalEl.classList.add("orbit-ui-modal", "mod-narrow");
        this.contentEl.createEl("p", { text });
        const footer = this.contentEl.createDiv({ cls: "orbit-ui-modal-footer" });
        footer.createDiv({ cls: "orbit-ui-spacer" });
        footer.createEl("button", { cls: "orbit-ui-btn mod-quiet", text: t("Cancel") }).addEventListener("click", () => this.close());
        const ok = footer.createEl("button", { cls: "orbit-ui-btn mod-primary", text: action });
        ok.type = "button"; ok.dataset.action = "confirm";
        ok.addEventListener("click", () => { answered = true; this.close(); });
        window.setTimeout(() => ok.focus(), 0);
      }
      onClose() { this.contentEl.empty(); resolve(answered); }
    }
    new ConfirmModal(app).open();
  });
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
    } catch { /* Ignore when minimal test stubs omit saveLocalStorage. */ }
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
    } catch { /* Ignore when minimal test stubs omit saveLocalStorage. */ }
  }
  async syncActorSettings() {
    if (!this.active) return;
    const nextActor = this.actor();
    const nextKey = nextActor.toLowerCase();
    if (nextKey === this.activeSettingsActor) return;
    const prevKey = this.activeSettingsActor;
    this.activeSettingsActor = nextKey;
    if (prevKey && nextKey && prevKey !== nextKey) {
      this.connection?.resetSession?.();
      this.lists?.clear();
      this.extras?.clear();
      this.reviewedState = null;
    }
    let rawData = null;
    try { rawData = await this.loadData(); } catch { rawData = null; }
    if (!this.active) return;
    const prefs = this.loadDevicePrefs(nextActor);
    const baseData = (prevKey && nextKey && prevKey !== nextKey && !prefs)
      ? { ...(rawData && typeof rawData === "object" ? rawData : {}), source: "" }
      : { ...(rawData && typeof rawData === "object" ? rawData : {}), ...(prefs || {}) };
    this.settings = settingsFrom(baseData, this.settings?.apiBase || this.loadLocalApiBase());
    this.expectedLogin = prefs?.expectedLogin || "";
    this.localDisconnected = Boolean(prefs?.disconnected);
  }
  async detectManagedVault() {
    const plugins = this.app?.plugins;
    const enabled = plugins?.enabledPlugins;
    if (Boolean(this.identity()) || Boolean(plugins?.plugins?.["orbit-sync"])
      || enabled?.has?.("orbit-identity") || enabled?.has?.("orbit-sync")) {
      this.managedVault = true;
      return true;
    }
    const roots = rootNames(this.app);
    const markers = [
      teamConfigPath(roots, "sync.json"),
      teamConfigPath(roots, "access.json"),
      teamConfigPath(roots, "protection.json"),
      `${roots.collaboration}/store.json`,
      `${roots.collaboration}/team/team.json`,
    ];
    const adapter = this.app?.vault?.adapter;
    let found = false;
    for (const marker of markers) {
      if (this.app?.vault?.getAbstractFileByPath?.(marker)) { found = true; break; }
      if (typeof adapter?.exists === "function") {
        try { if (await adapter.exists(marker)) { found = true; break; } } catch { /* Ignore unreadable marker check. */ }
      }
    }
    const prev = this.managedVault;
    this.managedVault = found;
    if (prev !== found && this.active) {
      this.changed();
      if (this.settingsTab?.containerEl?.isConnected) this.settingsTab.display();
    }
    return found;
  }

  async onload() {
    this.active = true;
    this.managedVault = null;
    this.expectedLogin = "";
    this.localDisconnected = false;
    this.activeSettingsActor = "";
    this.reviewedEpoch = 0;
    this.logger = createLogger(this.app, { plugin: this.manifest?.id || "orbit-projects", build: this.manifest?.version });
    initI18n(this.app);
    const localApiBase = this.loadLocalApiBase();
    const initialActor = this.actor();
    const initialPrefs = this.loadDevicePrefs(initialActor);
    this.activeSettingsActor = initialActor.toLowerCase();
    this.expectedLogin = initialPrefs?.expectedLogin || "";
    this.localDisconnected = Boolean(initialPrefs?.disconnected);
    this.settings = settingsFrom(initialPrefs, localApiBase);
    try {
      const loaded = await this.loadData();
      const latestActor = this.actor();
      const prefs = this.loadDevicePrefs(latestActor);
      this.activeSettingsActor = latestActor.toLowerCase();
      this.expectedLogin = prefs?.expectedLogin || "";
      this.localDisconnected = Boolean(prefs?.disconnected);
      this.settings = settingsFrom({ ...(loaded && typeof loaded === "object" ? loaded : {}), ...(prefs || {}) }, localApiBase);
    } catch { /* Unreadable local data keeps the defaults. */ }
    await this.detectManagedVault();
    if (!this.active) return;
    this.projectsMap = {}; this.bindingsProblem = null; this._projectsList = null; this.projectsEpoch = 1;
    this.lists = new Map(); this.extras = new Map();
    this.cardTimes = new Map(); this.cardGone = new Map(); this.cardRecent = new Map(); this.cardInflight = new Map();
    this.cache = null; this.summaryState = null; this.reviewedState = null; this.reviewedNow = new Set(); this.reviewedNowByRepo = new Map();
    // Node HTTP/HTTPS transport blocks redirects manually and sends User-Agent on every request (V3-21).
    this.http = createTransport({ allowLoopbackHttp: () => loopbackHttpAllowed() });
    // Orbit Sync's Git (a device setting it keeps) answers `git credential fill` the same way the vault's sync does.
    this.connection = createConnection(this.app, {
      gitBinary: () => this.app.plugins?.plugins?.["orbit-sync"]?.local?.gitBinary || "",
      cwd: () => this.app.vault.adapter?.getBasePath?.(),
      allowLoopbackHttp: () => loopbackHttpAllowed(),
      http: this.http,
      onInvalidate: () => { this.changed(); if (this.settingsTab?.containerEl?.isConnected) this.settingsTab.display(); },
    });
    this.registerView(VIEW_TYPE, leaf => new ProjectsView(leaf, this));
    this.addCommand({ id: "open", name: t("Open projects"), callback: () => { void this.run(() => this.open()); } });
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
      if (!checking) void this.run(() => publish.openPublishDialog(this, file));
      return true;
    } });
    this.registerEvent(this.app.workspace.on("file-menu", (menu, file) => this.onFileMenu(menu, file)));
    // The bindings file arrives through the sync or changes on this device: read it again once the burst settles.
    const touched = (file, oldPath, kind) => {
      if (kind !== "modify") { this._projectsList = null; this.projectsEpoch++; }
      if (isBindingsFile(file?.path) || isBindingsFile(oldPath)) { clearTimeout(this.bindingsTimer); this.bindingsTimer = setTimeout(() => { void this.loadBindings(); }, BINDINGS_DELAY); }
    };
    for (const name of ["create", "modify", "delete"]) this.registerEvent(this.app.vault.on(name, file => touched(file, undefined, name)));
    this.registerEvent(this.app.vault.on("rename", (file, oldPath) => { touched(file, oldPath, "rename"); if (file instanceof TFolder) void this.folderMoved(oldPath, file.path); }));
    this.settingsTab = addSettingsTab(this);
    this.registerEvent(this.app.workspace.on("orbit-sync:team-settings", () => { if (this.settingsTab?.containerEl?.isConnected) this.settingsTab.display(); }));
    this.registerEvent(this.app.workspace.on("orbit-sync:changed", () => { void this.detectManagedVault(); }));
    this.registerEvent(this.app.workspace.on("orbit-identity:changed", () => {
      initI18n(this.app);
      void (async () => {
        await this.syncActorSettings();
        await this.detectManagedVault();
        this.changed();
        if (this.settingsTab?.containerEl?.isConnected) this.settingsTab.display();
      })();
    }));
    this.registerEvent(this.app.workspace.on("orbit-language:changed", () => {
      initI18n(this.app);
      this.changed();
      if (this.settingsTab?.containerEl?.isConnected) this.settingsTab.display();
    }));
    this.api = Object.freeze({ version: 1,
      projects: () => this.projects(),
      projectOf: path => this.projectOf(path),
      connected: () => this.connected(),
      open: options => this.open(options),
      // Cards: the device cache's answer for the address of an issue, a pull request (or one of its sub-pages), a
      // repository or a commit, never a request.
      lookup: url => this.lookup(url),
      // Cards: coalesced authenticated request per address and hour while connected (`{ force, status }`).
      fetchCard: (url, options) => this.fetchCard(url, options),
      request: input => this.agentRequest(input) });
    this.app.workspace.onLayoutReady(() => {
      if (!this.active) return;
      initI18n(this.app);
      void this.syncActorSettings();
      void this.detectManagedVault();
      void this.loadBindings();
      // The cache answers Cards' lookups; reading this device's file sends nothing.
      if (this.settings.source) void this.ensureCache();
    });
  }

  onFileMenu(menu, file) {
    if (!this.active || !file || !menu || typeof menu.addItem !== "function") return;
    if (file instanceof TFile) {
      if (file.extension !== "md" || !this.projectOf(file.path)) return;
      menu.addItem(item => {
        if (typeof item.setSection === "function") item.setSection("action");
        item.setTitle(t("Publish to the repository…")).setIcon("upload").onClick(() => { void this.run(() => publish.openPublishDialog(this, file)); });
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
          item.setTitle(openLabel).setIcon("git-pull-request").onClick(() => { void this.run(() => this.open({ project: bound.id })); });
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

  // ----- Identity -----
  identity() { const api = this.app.plugins?.plugins?.["orbit-identity"]?.api; return api?.version === 1 ? api : null; }
  actor() { try { return this.identity()?.getActor?.() || ""; } catch { return ""; } }
  isManagedVault() { return this.managedVault !== false; }
  identityExpected() {
    const enabled = this.app?.plugins?.enabledPlugins;
    return Boolean(this.identity() || enabled?.has?.("orbit-identity") || this.isManagedVault());
  }
  // Fail-closed while a managed vault is loading Identity or Identity has not verified the current actor yet (V2-COMP-06).
  identityPending() {
    if (this.managedVault === null) return true;
    const id = this.identity();
    if (id) return !this.actor();
    return this.identityExpected();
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

  // ----- Bindings -----
  bindingsPath() { return teamConfigPath(rootNames(this.app), bindings.FILE); }
  async loadBindings() {
    if (!this.active) return;
    const path = this.bindingsPath(), adapter = this.app.vault.adapter;
    let text = null;
    try { if (await adapter.exists(path)) text = await adapter.read(path); } catch { text = null; }
    const { projects, problem } = bindings.parse(text);
    if (!this.active) return;
    if (problem && problem !== this.bindingsProblem) this.logger.warn("projects.invalid", { path, reason: problem });
    const same = JSON.stringify(projects) === JSON.stringify(this.projectsMap) && problem === this.bindingsProblem;
    this.projectsMap = projects; this.bindingsProblem = problem;
    this._projectsList = null; this.projectsEpoch++;
    if (!same) { this.changed(); if (this.settingsTab?.containerEl?.isConnected) this.settingsTab.display(); }
  }
  // A binding without `docs` publishes pages to docs/human/<language>/ (publish.js defaultTarget).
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
  // Writes the whole set (maintainers only, or local owner in standalone vaults), in the file's canonical text.
  async setProjects(projects) {
    if (!this.isMaintainer()) throw new Error(t("Only maintainers bind project folders."));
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
  // A maintainer's device follows a bound folder that was renamed or moved.
  async folderMoved(from, to) {
    if (!this.active || !this.isMaintainer()) return;
    const next = bindings.renameFolder(this.projectsMap, from, to);
    if (!next) return;
    try { await this.setProjects(next); } catch (error) { this.logger.warn("projects.invalid", { path: to, reason: error?.message || "rename" }); }
  }

  // ----- Settings -----
  async updateSettings(patch = {}, meta = {}) {
    const before = this.settings;
    let nextApiBase = before.apiBase;
    if (Object.hasOwn(patch, "apiBase")) {
      const validated = normalizeBase(patch.apiBase, { allowLoopbackHttp: loopbackHttpAllowed() });
      if (!validated) throw new Error(t("The GitHub API address is not valid."));
      nextApiBase = validated;
    }
    const baseChanged = nextApiBase !== before.apiBase;
    const merged = settingsFrom({ ...before, ...patch, ...(baseChanged ? { source: "" } : {}) }, nextApiBase);
    this.settings = merged;
    if (baseChanged) {
      this.expectedLogin = "";
      this.localDisconnected = false;
      this.saveLocalApiBase(merged.apiBase);
      this.connection.disconnect(this.actor());
      this.lists.clear(); this.extras.clear(); this.cardTimes.clear(); this.cardGone.clear(); this.cardRecent.clear(); this.cardInflight.clear();
      this.changed();
    }
    if (Object.hasOwn(meta, "expectedLogin")) this.expectedLogin = String(meta.expectedLogin || "").trim().toLowerCase();
    if (Object.hasOwn(meta, "disconnected")) this.localDisconnected = Boolean(meta.disconnected);
    this.saveDevicePrefs(this.actor());
    this.saving = (this.saving || Promise.resolve()).then(() => (this.active ? this.saveData(sharedSettingsOf(this.settings)) : undefined)).catch(() => {
      if (this.active) new Notice(t("Orbit Projects settings were not saved."));
    });
    return this.saving;
  }
  // Orbit Sync rewrote data.json: apply shared preferences only when no local per-member preference overrides them; `apiBase` stays strictly device-local (V3-21).
  async onExternalSettingsChange() {
    if (!this.active) return;
    let next;
    try {
      const loaded = await this.loadData();
      const prefs = this.loadDevicePrefs(this.actor());
      next = settingsFrom({ ...(loaded && typeof loaded === "object" ? loaded : {}), ...(prefs || {}) }, this.settings.apiBase);
    } catch { return; }
    if (!this.active || JSON.stringify(next) === JSON.stringify(this.settings)) return;
    this.settings = next;
    this.changed();
    if (this.settingsTab?.containerEl?.isConnected) this.settingsTab.display();
  }

  // ----- Connection -----
  connected() {
    if (this.identityPending()) return false;
    return Boolean(this.settings.source) && this.connection.usable(this.settings.source, this.settings.apiBase, this.actor());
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
  // Connects using { source, token, allowAccountMismatch, expectedActor }. Default strictly requires GitHub login === actor.
  async connect({ source, token, allowAccountMismatch = false, expectedActor = "" } = {}) {
    if (this.identityPending()) throw new Error(t("Enable Orbit Identity first: it says who you are in the vault."));
    const actor = this.actor(), requireActor = this.identityExpected();
    const result = await this.connection.connect({
      source,
      token,
      apiBase: this.settings.apiBase,
      actor,
      expectedActor,
      allowAccountMismatch,
      request: this.http,
      requireActor,
    });
    const nextExpectedLogin = (allowAccountMismatch && actor && result.login && result.login.toLowerCase() !== actor.toLowerCase())
      ? result.login.toLowerCase()
      : "";
    this.lists.clear(); this.extras.clear(); this.reviewedState = null;
    await this.updateSettings({ source }, { expectedLogin: nextExpectedLogin, disconnected: false });
    await this.ensureCache();
    this.changed();
    if (this.settingsTab?.containerEl?.isConnected) this.settingsTab.display();
    return result;
  }
  async disconnect() {
    this.connection.disconnect(this.actor());
    this.lists.clear(); this.extras.clear(); this.reviewedState = null;
    await this.updateSettings({ source: "" }, { expectedLogin: "", disconnected: true });
    this.changed();
  }
  // A client with the member's token after the session's viewer check, or null while not connected. `force` retries a
  // connection that failed a moment ago (the refresh button).
  async client({ force = false } = {}) {
    if (!this.active || !this.settings.source || this.identityPending()) return null;
    await this.ensureCache();
    const before = this.connection.state().connected;
    const login = await this.connection.restore({
      source: this.settings.source,
      apiBase: this.settings.apiBase,
      actor: this.actor(),
      expectedActor: this.expectedLogin || "",
      request: this.http,
      force,
      requireActor: this.identityExpected(),
    });
    if (before !== Boolean(login)) this.changed();
    return login ? this.connection.client({ request: this.http, cache: this.cache }) : null;
  }

  // ----- Cache -----
  cachePath() { return `${this.manifest.dir}/${CACHE_FILE}`; }
  async ensureCache() {
    if (this.cache) return this.cache;
    this.cacheLoading ||= (async () => {
      let entries = null;
      try { const adapter = this.app.vault.adapter, path = this.cachePath(); if (await adapter.exists(path)) entries = JSON.parse(await adapter.read(path))?.entries || null; } catch { entries = null; }
      this.cache ||= createCache(entries, () => this.cacheChanged());
      return this.cache;
    })();
    return this.cacheLoading;
  }
  // At most one write every 30 seconds, and one on unload. Derived summary/review indexes update incrementally via cache.rebuilds & journalLength.
  cacheChanged() {
    this.cacheDirty = true;
    if (this.saveTimer || !this.active) return;
    this.saveTimer = setTimeout(() => { this.saveTimer = null; void this.saveCache(); }, SAVE_MS);
  }
  async saveCache() {
    if (!this.cache || !this.cacheDirty) return;
    this.cacheDirty = false;
    try { await this.app.vault.adapter.write(this.cachePath(), JSON.stringify({ schema: 1, entries: this.cache.toJSON() })); }
    catch (error) { this.logger.warn("projects.cache-failed", { code: errorCode(error) }); }
  }
  async clearCache() {
    this.cache?.clear(); this.cacheDirty = false; clearTimeout(this.saveTimer); this.saveTimer = null;
    this.lists.clear(); this.extras.clear(); this.cardTimes.clear(); this.cardGone.clear(); this.cardRecent.clear(); this.cardInflight.clear();
    this.summaryState = null; this.reviewedState = null; this.reviewedNow.clear(); this.reviewedNowByRepo.clear(); this.reviewedEpoch++;
    try { const adapter = this.app.vault.adapter; if (await adapter.exists(this.cachePath())) await adapter.remove(this.cachePath()); } catch { /* Nothing to remove. */ }
    this.changed();
  }
  // Incremental card summary index keyed by cache.rebuilds + append-only journal offset.
  summaries() {
    if (!this.cache) return new Map();
    const ingest = (state, entry) => {
      const add = body => {
        const found = cardSummary(body);
        if (!found) return;
        const key = cardKey(found), old = state.map.get(key);
        if (!old || (found.updated || "") >= (old.updated || "")) {
          state.map.set(key, found);
          if (found.kind === "commit" && found.sha) {
            const repoLow = found.repo.toLowerCase();
            let commits = state.commitsByRepo.get(repoLow);
            if (!commits) state.commitsByRepo.set(repoLow, (commits = new Map()));
            commits.set(found.sha, found);
          }
        }
      };
      if (Array.isArray(entry.body)) {
        for (let i = 0; i < entry.body.length; i++) add(entry.body[i]);
      } else if (entry.body && typeof entry.body === "object") {
        add(entry.body);
      }
    };
    if (!this.summaryState || this.summaryState.cache !== this.cache || this.summaryState.rebuilds !== this.cache.rebuilds) {
      const state = { cache: this.cache, rebuilds: this.cache.rebuilds, offset: 0, map: new Map(), commitsByRepo: new Map() };
      this.cache.forEach(entry => ingest(state, entry));
      state.offset = this.cache.journalLength;
      this.summaryState = state;
    } else if (this.cache.journalLength > this.summaryState.offset) {
      this.cache.forEachSince(this.summaryState.offset, entry => ingest(this.summaryState, entry));
      this.summaryState.offset = this.cache.journalLength;
    }
    return this.summaryState.map;
  }
  lookup(url) {
    const at = parseCardUrl(url);
    if (!at || !this.cache) return null;
    const index = this.summaries(), key = cardKey(at), found = index.get(key);
    if (found || at.kind !== "commit" || at.sha.length === 40) return found || null;
    // Short commit address: scan only commits cached for that repository.
    const repoCommits = this.summaryState?.commitsByRepo.get(at.repo.toLowerCase());
    if (repoCommits) {
      for (const [sha, card] of repoCommits) if (sha.startsWith(at.sha)) return card;
    }
    return null;
  }
  // Cards helper: returns cached summary when fresh, null when disconnected (no requests made), `{ state: "mismatch" }` if
  // `apiBase` points at a third-party GitHub Enterprise host, `{ state: "gone", status }` on 404/410 when `options.status`
  // is true, or coalesced live card summary. Transient errors never trigger a 60m cooldown (V2-COMP-05).
  async fetchCard(url, options = {}) {
    const at = parseCardUrl(url);
    if (!at || !this.connected()) return null;
    if (!isCardBaseCompatible(this.settings.apiBase)) return options?.status ? { state: "mismatch" } : null;
    const key = cardKey(at), force = Boolean(options?.force);
    if (!force) {
      const gone = this.cardGone.get(key);
      if (gone && Date.now() - gone.at < CARD_MS) return options?.status ? { state: "gone", status: gone.status } : null;
      if (Date.now() - (this.cardTimes.get(key) || 0) < CARD_MS) return this.lookup(url) || this.cardRecent.get(key) || null;
    }
    let pending = this.cardInflight.get(key);
    if (!pending) {
      pending = (async () => {
        try {
          const client = await this.client();
          if (!client) return { card: null };
          const body = at.kind === "repo" ? await client.repo(at.repo) : at.kind === "commit" ? await client.commit(at.repo, at.sha) : await client.issue(at.repo, at.number);
          const card = cardSummary(body, at);
          if (card) {
            this.cardGone.delete(key);
            this.cardRecent.set(key, card);
            this.cardTimes.set(key, Date.now());
          }
          return { card };
        } catch (error) {
          this.logger.warn("projects.fetch-failed", { code: errorCode(error) });
          if (error?.code === "access" && (error.status === 404 || error.status === 410)) {
            this.cardGone.set(key, { at: Date.now(), status: error.status });
            return { goneStatus: error.status };
          }
          return { card: null };
        } finally {
          if (this.cardInflight.get(key) === pending) this.cardInflight.delete(key);
        }
      })();
      this.cardInflight.set(key, pending);
    }
    const outcome = await pending;
    if (outcome?.goneStatus) return options?.status ? { state: "gone", status: outcome.goneStatus } : null;
    return outcome?.card || null;
  }

  // Incremental per-repo Set of PR numbers reviewed by `viewerLower` (from cached /reviews responses + in-session posts).
  reviewedNumbersFor(repo, viewerLower = this.connection.state().login.toLowerCase()) {
    if (!viewerLower) return null;
    const repoLow = String(repo || "").toLowerCase();
    const ingest = (state, entry, request) => {
      const match = REVIEW_URL_RE.exec(request);
      if (!match || !Array.isArray(entry.body)) return;
      for (let i = 0; i < entry.body.length; i++) {
        if (String(entry.body[i]?.user?.login || "").toLowerCase() === state.viewer) {
          const r = `${decodeURIComponent(match[1])}/${decodeURIComponent(match[2])}`.toLowerCase();
          let set = state.byRepo.get(r);
          if (!set) state.byRepo.set(r, (set = new Set()));
          set.add(Number(match[3]));
          break;
        }
      }
    };
    if (this.cache) {
      if (!this.reviewedState || this.reviewedState.viewer !== viewerLower || this.reviewedState.cache !== this.cache || this.reviewedState.rebuilds !== this.cache.rebuilds) {
        const state = { viewer: viewerLower, cache: this.cache, rebuilds: this.cache.rebuilds, offset: 0, byRepo: new Map() };
        this.cache.forEach((entry, reqKey) => ingest(state, entry, reqKey));
        state.offset = this.cache.journalLength;
        this.reviewedState = state;
      } else if (this.cache.journalLength > this.reviewedState.offset) {
        this.cache.forEachSince(this.reviewedState.offset, (entry, reqKey) => ingest(this.reviewedState, entry, reqKey));
        this.reviewedState.offset = this.cache.journalLength;
      }
    }
    const cachedSet = this.reviewedState?.viewer === viewerLower ? this.reviewedState.byRepo.get(repoLow) : null;
    const nowSet = this.reviewedNowByRepo.get(`${viewerLower}|${repoLow}`);
    if (!cachedSet && !nowSet) return null;
    if (cachedSet && !nowSet) return cachedSet;
    if (!cachedSet && nowSet) return nowSet;
    const merged = new Set(cachedSet);
    for (const n of nowSet) merged.add(n);
    return merged;
  }

  reviewedByMe(repo, number) {
    const viewer = this.connection.state().login.toLowerCase();
    if (!viewer) return false;
    const num = Number(number);
    if (this.reviewedNow.has(`${viewer} ${String(repo).toLowerCase()}#${num}`)) return true;
    return this.reviewedNumbersFor(repo, viewer)?.has(num) || false;
  }

  // ----- Lists and items -----
  listOf(project, kind, state) { return this.lists.get(`${project.repo}|${kind}|${state}`) || null; }
  async loadList(project, kind, state, { force = false } = {}) {
    const key = `${project.repo}|${kind}|${state}`, old = this.lists.get(key);
    const client = await this.client({ force });
    if (!client) return old || null;
    const span = this.logger.span("projects.fetch", { kind, state });
    try {
      const items = kind === "pulls" ? await client.pulls(project.repo, { state }) : await client.issues(project.repo, { state });
      span.end({ count: items.length });
      const digest = computeListDigest(items);
      if (old && !old.error && old.digest === digest) { old.at = Date.now(); return old; }
      const entry = { items, at: Date.now(), error: null, digest };
      this.lists.set(key, entry);
      this.changed();
      return entry;
    } catch (error) {
      span.end({ failed: errorCode(error) });
      this.logger.warn("projects.fetch-failed", { code: errorCode(error) });
      const entry = { items: old?.items || [], at: old?.at || 0, error, digest: old?.digest || "" };
      this.lists.set(key, entry);
      return entry;
    }
  }
  pullExtras(project, pull) {
    const key = `${project.repo}#${pull.number}@${pull.updated_at}`;
    if (!this.extras.has(key)) {
      const run = async () => {
        const client = await this.client();
        if (!client) return { review: null, checks: null };
        const [reviews, checks] = await Promise.all([client.reviews(project.repo, pull.number).catch(() => []), pull.head?.sha ? client.checks(project.repo, pull.head.sha).catch(() => null) : null]);
        return { review: reviewState(reviews), checks: checksState(checks) };
      };
      this.extras.set(key, this.queue(run));
    }
    return this.extras.get(key);
  }
  queue(work) {
    this.waiting ||= []; this.running ||= 0;
    return new Promise((resolve, reject) => {
      this.waiting.push({ work, resolve, reject });
      const next = () => {
        while (this.running < EXTRAS_AT_ONCE && this.waiting.length) {
          const job = this.waiting.shift(); this.running++;
          job.work().then(job.resolve, job.reject).finally(() => { this.running--; next(); });
        }
      };
      next();
    });
  }
  async loadItem(project, number) {
    const client = await this.client();
    if (!client) throw new Error(t("Connect GitHub first."));
    const span = this.logger.span("projects.fetch", { kind: "item" });
    try {
      const item = await client.issue(project.repo, number), isPull = Boolean(item?.pull_request);
      const [comments, pull, reviews, files] = await Promise.all([client.comments(project.repo, number),
        isPull ? client.pull(project.repo, number) : null, isPull ? client.reviews(project.repo, number) : [], isPull ? client.files(project.repo, number) : []]);
      const checks = pull?.head?.sha ? await client.checks(project.repo, pull.head.sha).catch(() => null) : null;
      span.end({ comments: comments.length, files: files.length });
      return { item, pull, comments, reviews, files, checks: Array.isArray(checks?.check_runs) ? checks.check_runs : [] };
    } catch (error) {
      span.end({ failed: errorCode(error) });
      this.logger.warn("projects.fetch-failed", { code: errorCode(error) });
      throw error;
    }
  }
  async postToGitHub(project, number, { action, body = "" }) {
    const client = await this.client();
    if (!client) throw new Error(t("Connect GitHub first."));
    const text = String(body || "").trim(), viewer = this.connection.state().login;
    if (action === "comment") {
      if (!text) throw new Error(t("Write a comment first."));
      await client.addComment(project.repo, number, text);
    } else if (action === "approve" || action === "changes") {
      const pull = await client.pull(project.repo, number);
      if (pull?.state !== "open" || pull?.user?.login?.toLowerCase() === viewer.toLowerCase()) throw new Error(t("Only an open pull request by someone else can be reviewed here."));
      if (action === "changes" && !text) throw new Error(t("Say what should change."));
      await client.review(project.repo, number, { event: action === "approve" ? "APPROVE" : "REQUEST_CHANGES", body: text });
    } else throw new Error(t("Unknown action."));
    if (action !== "comment") this.reviewPosted(project, number, viewer);
    for (const [key, entry] of this.lists) if (key.startsWith(`${project.repo}|`)) entry.digest = "";
    this.changed();
  }
  reviewPosted(project, number, viewer) {
    const login = String(viewer || "").toLowerCase();
    const repoLow = project.repo.toLowerCase();
    this.reviewedNow.add(`${login} ${repoLow}#${number}`);
    let set = this.reviewedNowByRepo.get(`${login}|${repoLow}`);
    if (!set) this.reviewedNowByRepo.set(`${login}|${repoLow}`, (set = new Set()));
    set.add(Number(number));
    this.reviewedEpoch++;
    for (const [key, entry] of this.lists) {
      if (!key.startsWith(`${project.repo}|pulls|`)) continue;
      entry.items = entry.items.map(item => {
        if (item.number !== number) return item;
        const updated = { ...item, requested_reviewers: (item.requested_reviewers || []).filter(user => String(user?.login || "").toLowerCase() !== login) };
        indexItem(updated);
        return updated;
      });
    }
    for (const key of [...this.extras.keys()]) if (key.startsWith(`${project.repo}#${number}@`)) this.extras.delete(key);
  }
  async confirmPost(project, number, choice) {
    const login = this.connection.state().login || "?";
    const label = { comment: t("Comment"), approve: t("Approve"), changes: t("Request changes") }[choice.action];
    if (!(await confirmDialog(this.app, t("Post to GitHub as @{login}?", { login }), label))) return false;
    await this.postToGitHub(project, number, choice);
    return true;
  }
  async publishPage(path, choices) {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) throw new Error(t("Only Markdown pages can be published."));
    const result = await publish.publishPage(this, file, choices);
    this.changed();
    return result;
  }
  async publishTarget(path) {
    const file = this.app.vault.getAbstractFileByPath(path);
    return file instanceof TFile ? publish.defaultTarget(this.projectOf(path)?.docs, file.basename, await this.app.vault.read(file)) : null;
  }
  editRefusal(path) {
    if (this.identityPending()) return { pending: true, owners: [] };
    const id = this.identity();
    if (!id) return null;
    if (typeof id.access?.can !== "function") {
      return this.isManagedVault() ? { pending: true, owners: [] } : null;
    }
    let verdict = null;
    try { verdict = id.access.can("edit", path); } catch { return { pending: true, owners: [] }; }
    if (!verdict || typeof verdict !== "object" || typeof verdict.then === "function") {
      return { pending: true, owners: [] };
    }
    if (verdict.reason === "unknown" || verdict.reason === "loading" || verdict.reason === "pending" || verdict.reason === "error" || verdict.reason === "no-actor") {
      return { pending: true, owners: Array.isArray(verdict.owners) ? verdict.owners : [] };
    }
    if (!verdict.ok && verdict.enforced) {
      return { pending: false, owners: Array.isArray(verdict.owners) ? verdict.owners : [] };
    }
    return null;
  }
  async createTask(project, item) {
    if (!this.canCreateTask()) throw new Error(t("Enable Orbit Identity first: it says who you are in the vault."));
    await this.identity().request({ operation: "task.create", values: { title: `${item.title} (#${item.number})`.slice(0, 1024), description: String(item.html_url || ""), project: project.name } });
    new Notice(t("Task created."));
  }

  // ----- Views -----
  async open({ project, repo, number } = {}) {
    if (!this.active) return null;
    const target = (project && this.project(project)) || (repo && this.projects().find(item => item.repo.toLowerCase() === String(repo).toLowerCase())) || null;
    let leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE)[0];
    if (!leaf) {
      leaf = this.settings.openIn === "right" ? this.app.workspace.getRightLeaf(false) : this.app.workspace.getLeaf("tab");
      if (!leaf) throw new Error(t("The right sidebar is unavailable."));
      await leaf.setViewState({ type: VIEW_TYPE, active: true });
    }
    await this.app.workspace.revealLeaf(leaf);
    if (typeof leaf.loadIfDeferred === "function") await leaf.loadIfDeferred();
    const view = leaf.view;
    if (view instanceof ProjectsView) view.show({ project: target?.id, number: Number.isInteger(number) ? number : null });
    return view instanceof ProjectsView ? view : null;
  }
  views() { return this.app.workspace.getLeavesOfType(VIEW_TYPE).map(leaf => leaf.view).filter(view => view instanceof ProjectsView); }
  rememberProject(id) { if (id && id !== this.settings.lastProject) void this.updateSettings({ lastProject: id }); }
  frontmatterOf(file) { return this.app.metadataCache.getFileCache(file)?.frontmatter || {}; }
  changed() { if (this.active) this.app.workspace.trigger("orbit-projects:changed"); }
  async run(work) {
    try { return await work(); } catch (error) { new Notice(error?.message || String(error)); return null; }
  }

  // ----- Agent requests (routed here by the bridge for projects.*) -----
  async agentRequest(input) {
    if (!input || typeof input !== "object" || Array.isArray(input) || typeof input.operation !== "string") throw new Error("Provide a JSON request object with an operation.");
    const allowed = { "projects.list": ["operation"], "projects.set": ["operation", "projects"], "projects.status": ["operation"] }[input.operation];
    if (!allowed) throw new Error("Unknown Orbit Projects operation. Use projects.list, projects.set or projects.status.");
    const unknown = Object.keys(input).filter(key => !allowed.includes(key));
    if (unknown.length) throw new Error(`Unknown ${input.operation} fields: ${unknown.join(", ")}.`);
    if (input.operation === "projects.list") return { projects: this.projects(), problem: this.bindingsProblem };
    if (input.operation === "projects.set") return { projects: await this.setProjects(input.projects) };
    const state = this.connection.state(), counts = {};
    for (const project of this.projects()) {
      const count = kind => { const list = this.listOf(project, kind, "open"); return list ? list.items.length : null; };
      counts[project.id] = { pulls: count("pulls"), issues: count("issues") };
    }
    const oldest = this.cache?.oldest() || 0;
    return {
      source: this.settings.source || null,
      resolvedSource: state.resolvedSource || null,
      connected: state.connected,
      login: state.login || null,
      apiBase: normalizeBase(this.settings.apiBase, { allowLoopbackHttp: loopbackHttpAllowed() }),
      cache: { entries: this.cache?.size || 0, bytes: this.cache?.bytes || 0, ageMs: oldest ? Date.now() - oldest : null },
      counts,
    };
  }

  onunload() {
    this.active = false; this.api = undefined;
    clearTimeout(this.bindingsTimer); clearTimeout(this.saveTimer); this.saveTimer = null;
    void this.saveCache();
    void this.logger?.dispose().catch(() => {});
    this.waiting = [];
    this.cardInflight?.clear(); this.cardGone?.clear(); this.cardRecent?.clear(); this.cardTimes?.clear();
    this.app.workspace.trigger("orbit-projects:changed");
    releaseKitStyles(this);
  }
}
module.exports = OrbitProjectsPlugin;
