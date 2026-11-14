"use strict";
// Orbit Projects (0.0.1): binds project folders of the team vault to GitHub repositories. Members see the repository's
// issues and pull requests in the project's view, review with their own GitHub account and publish final pages as pull
// requests. Nothing read from GitHub is written into the vault: lists and items live in this device's cache
// (<config>/plugins/orbit-projects/cache.json), so a private repository's titles never reach members without access and
// no fetch becomes a commit. The plugin writes only <Tools>/obsidian/projects.json (maintainers), `orbit_published` on a
// page that was published, and its own folder.
const { Plugin, Notice, Modal, TFile, TFolder } = require("obsidian");
const { t } = require("../../orbit-core/runtime/i18n");
const { createLogger } = require("../../orbit-core/runtime/diagnostics");
const { teamConfigPath, rootNames, agentFolderOf, TEAM_CONFIG } = require("../../orbit-core/collab/vault-paths");
const { initI18n } = require("./catalog");
const bindings = require("./bindings");
const { createCache, createTransport, isCardBaseCompatible, parseCardUrl, cardKey, cardSummary, reviewState, checksState, normalizeBase, loopbackHttpAllowed } = require("./github");
const { createConnection, openConnectDialog } = require("./auth");
const { API_BASE_STORAGE_KEY, settingsFrom, sharedSettingsOf, addSettingsTab } = require("./settings");
const { VIEW_TYPE, ProjectsView } = require("./workspace-view");
const publish = require("./publish");

const CACHE_FILE = "cache.json";
const SAVE_MS = 30 * 1000;
const CARD_MS = 60 * 60 * 1000;
const BINDINGS_DELAY = 300;
// Review state and checks of the rows on screen are loaded this many at a time.
const EXTRAS_AT_ONCE = 4;
const isBindingsFile = path => typeof path === "string" && agentFolderOf(path) === "tools" && path.slice(path.indexOf("/") + 1) === `${TEAM_CONFIG}/${bindings.FILE}`;
const errorCode = error => (typeof error?.code === "string" ? error.code : error?.name || "error");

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
    this.logger = createLogger(this.app, { plugin: this.manifest?.id || "orbit-projects", build: this.manifest?.version });
    initI18n(this.app);
    this.settings = settingsFrom(null, this.loadLocalApiBase());
    try { this.settings = settingsFrom(await this.loadData(), this.loadLocalApiBase()); } catch { /* Unreadable local data keeps the defaults. */ }
    await this.detectManagedVault();
    if (!this.active) return;
    this.projectsMap = {}; this.bindingsProblem = null; this.lists = new Map(); this.extras = new Map();
    this.cardTimes = new Map(); this.cardGone = new Map(); this.cardRecent = new Map(); this.cardInflight = new Map();
    this.cache = null; this.index = null; this.reviewedIndex = null; this.reviewedNow = new Set();
    // Node HTTP/HTTPS transport blocks redirects manually so bearer tokens never leave apiBase (V3-21).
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
    this.addCommand({ id: "clear-cache", name: t("Clear the GitHub cache"), callback: () => { void this.run(async () => { await this.clearCache(); new Notice(t("The GitHub cache is cleared.")); }); } });
    this.addCommand({ id: "publish", name: t("Publish to the repository…"), checkCallback: checking => {
      const file = this.app.workspace.getActiveFile();
      if (!(file instanceof TFile) || file.extension !== "md" || !this.projectOf(file.path)) return false;
      if (!checking) void this.run(() => publish.openPublishDialog(this, file));
      return true;
    } });
    this.registerEvent(this.app.workspace.on("file-menu", (menu, file) => {
      if (!this.active || !(file instanceof TFile) || file.extension !== "md" || !this.projectOf(file.path)) return;
      menu.addItem(item => item.setTitle(t("Publish to the repository…")).setIcon("upload").onClick(() => { void this.run(() => publish.openPublishDialog(this, file)); }));
    }));
    // The bindings file arrives through the sync or changes on this device: read it again once the burst settles.
    const touched = (file, oldPath) => {
      if (isBindingsFile(file?.path) || isBindingsFile(oldPath)) { clearTimeout(this.bindingsTimer); this.bindingsTimer = setTimeout(() => { void this.loadBindings(); }, BINDINGS_DELAY); }
    };
    for (const name of ["create", "modify", "delete"]) this.registerEvent(this.app.vault.on(name, file => touched(file)));
    this.registerEvent(this.app.vault.on("rename", (file, oldPath) => { touched(file, oldPath); if (file instanceof TFolder) void this.folderMoved(oldPath, file.path); }));
    this.settingsTab = addSettingsTab(this);
    this.registerEvent(this.app.workspace.on("orbit-sync:team-settings", () => { if (this.settingsTab?.containerEl?.isConnected) this.settingsTab.display(); }));
    this.registerEvent(this.app.workspace.on("orbit-sync:changed", () => { void this.detectManagedVault(); }));
    this.registerEvent(this.app.workspace.on("orbit-identity:changed", () => {
      initI18n(this.app);
      void this.detectManagedVault();
      this.changed();
      if (this.settingsTab?.containerEl?.isConnected) this.settingsTab.display();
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
      void this.detectManagedVault();
      void this.loadBindings();
      // The cache answers Cards' lookups; reading this device's file sends nothing.
      if (this.settings.source) void this.ensureCache();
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
    if (!same) { this.changed(); if (this.settingsTab?.containerEl?.isConnected) this.settingsTab.display(); }
  }
  // A binding without `docs` publishes pages to docs/human/<language>/ (publish.js defaultTarget).
  projects() {
    return Object.entries(this.projectsMap).map(([id, project]) => ({ id, ...project, broken: !(this.app.vault.getAbstractFileByPath(project.folder) instanceof TFolder) }));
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
  async updateSettings(patch = {}) {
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
      this.saveLocalApiBase(merged.apiBase);
      this.connection.disconnect();
      this.lists.clear(); this.extras.clear(); this.cardTimes.clear(); this.cardGone.clear(); this.cardRecent.clear(); this.cardInflight.clear();
      this.changed();
    }
    this.saving = (this.saving || Promise.resolve()).then(() => (this.active ? this.saveData(sharedSettingsOf(this.settings)) : undefined)).catch(() => {
      if (this.active) new Notice(t("Orbit Projects settings were not saved."));
    });
    return this.saving;
  }
  // Orbit Sync rewrote data.json: apply shared preferences only; `apiBase` stays strictly device-local (V3-21).
  async onExternalSettingsChange() {
    if (!this.active) return;
    let next;
    try { next = settingsFrom(await this.loadData(), this.settings.apiBase); } catch { return; }
    if (!this.active || JSON.stringify(next) === JSON.stringify(this.settings)) return;
    this.settings = next;
    this.changed();
    if (this.settingsTab?.containerEl?.isConnected) this.settingsTab.display();
  }

  // ----- Connection -----
  connected() {
    if (this.identityPending()) return false;
    return Boolean(this.settings.source) && this.connection.usable(this.settings.source, this.settings.apiBase);
  }
  openConnect() {
    openConnectDialog(this.app, { apiBase: this.settings.apiBase, onConnect: choice => this.connect(choice) });
  }
  // What the Connect dialog calls with the member's choice: { source, token } (token only for "token"). Returns
  // { login, kept }; throws when Identity is missing in a managed vault or when the GitHub login differs from Identity.
  async connect({ source, token } = {}) {
    if (this.identityPending()) throw new Error(t("Enable Orbit Identity first: it says who you are in the vault."));
    const actor = this.actor(), requireActor = this.identityExpected();
    const result = await this.connection.connect({ source, token, apiBase: this.settings.apiBase, actor, request: this.http, requireActor });
    this.lists.clear(); this.extras.clear();
    await this.updateSettings({ source });
    await this.ensureCache();
    this.changed();
    if (this.settingsTab?.containerEl?.isConnected) this.settingsTab.display();
    return result;
  }
  async disconnect() {
    this.connection.disconnect(); this.lists.clear(); this.extras.clear();
    await this.updateSettings({ source: "" });
    this.changed();
  }
  // A client with the member's token after the session's viewer check, or null while not connected. `force` retries a
  // connection that failed a moment ago (the refresh button).
  async client({ force = false } = {}) {
    if (!this.active || !this.settings.source || this.identityPending()) return null;
    await this.ensureCache();
    const before = this.connection.state().connected;
    const login = await this.connection.restore({ source: this.settings.source, apiBase: this.settings.apiBase, actor: this.actor(), request: this.http, force, requireActor: this.identityExpected() });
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
  // At most one write every 30 seconds, and one on unload.
  cacheChanged() {
    this.index = null; this.reviewedIndex = null; this.cacheDirty = true;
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
    this.index = null; this.reviewedIndex = null; this.reviewedNow.clear();
    try { const adapter = this.app.vault.adapter; if (await adapter.exists(this.cachePath())) await adapter.remove(this.cachePath()); } catch { /* Nothing to remove. */ }
    this.changed();
  }
  // The cards of every issue, pull request, repository and commit in the cache by cardKey(), built once per cache change.
  summaries() {
    if (this.index) return this.index;
    const index = new Map();
    const add = body => {
      const found = cardSummary(body);
      if (!found) return;
      const key = cardKey(found), old = index.get(key);
      if (!old || (found.updated || "") >= (old.updated || "")) index.set(key, found);
    };
    for (const [, entry] of this.cache?.entries() || []) {
      if (Array.isArray(entry.body)) entry.body.forEach(add);
      else if (entry.body && typeof entry.body === "object") add(entry.body);
    }
    return (this.index = index);
  }
  lookup(url) {
    const at = parseCardUrl(url);
    if (!at || !this.cache) return null;
    const index = this.summaries(), key = cardKey(at), found = index.get(key);
    if (found || at.kind !== "commit" || at.sha.length === 40) return found || null;
    // A short commit address: the cached commit whose full SHA starts with it.
    for (const [other, card] of index) if (other.startsWith(key)) return card;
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

  // Whether the member has reviewed a pull request, as far as this device knows: a review by their login in a cached
  // answer of that pull request's reviews (loaded for rows on screen and for the detail), or one posted in this session.
  // "Related to me" keeps such a pull request after GitHub drops the member from its requested reviewers. No request.
  reviewedByMe(repo, number) {
    const viewer = this.connection.state().login.toLowerCase(), key = `${String(repo).toLowerCase()}#${number}`;
    if (!viewer) return false;
    if (this.reviewedNow.has(`${viewer} ${key}`)) return true;
    if (this.reviewedIndex?.viewer !== viewer) {
      const set = new Set();
      for (const [request, entry] of this.cache?.entries() || []) {
        const match = /\/repos\/([^/]+)\/([^/]+)\/pulls\/(\d+)\/reviews(?:\?|$)/.exec(request);
        if (match && Array.isArray(entry.body) && entry.body.some(review => String(review?.user?.login || "").toLowerCase() === viewer)) {
          set.add(`${decodeURIComponent(match[1])}/${decodeURIComponent(match[2])}`.toLowerCase() + `#${match[3]}`);
        }
      }
      this.reviewedIndex = { viewer, set };
    }
    return this.reviewedIndex.set.has(key);
  }
  // ----- Lists and items -----
  // { items, at, error } of one list; a refresh that changes nothing keeps the old object, so views redraw nothing.
  listOf(project, kind, state) { return this.lists.get(`${project.repo}|${kind}|${state}`) || null; }
  async loadList(project, kind, state, { force = false } = {}) {
    const key = `${project.repo}|${kind}|${state}`, old = this.lists.get(key);
    const client = await this.client({ force });
    if (!client) return old || null;
    const span = this.logger.span("projects.fetch", { kind, state });
    try {
      const items = kind === "pulls" ? await client.pulls(project.repo, { state }) : await client.issues(project.repo, { state });
      span.end({ count: items.length });
      const digest = JSON.stringify(items.map(item => [item.number, item.updated_at, item.state, item.title]));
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
  // { review, checks } of a pull request row on screen, loaded once per version of the pull request.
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
  // A small queue so that a page of rows loads its extras a few at a time.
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
  // Everything the detail shows: { item, pull, comments, reviews, files, checks } (pull request fields only for one).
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
  // What the composer calls after the member confirmed: action "comment", "approve" or "changes". Approve and Request
  // changes only for an open pull request that is not the member's own.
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
    // The lists load the new state at their next refresh.
    for (const [key, entry] of this.lists) if (key.startsWith(`${project.repo}|`)) entry.digest = "";
    this.changed();
  }
  // After a posted review the row shows it at once: the member stays related to the pull request, GitHub no longer asks
  // them for a review (the cached rows lose them from requested_reviewers, as GitHub's own answer will), and the row's
  // review chip loads again (one request, for a row on screen). The cached answers themselves are not changed.
  reviewPosted(project, number, viewer) {
    const login = String(viewer || "").toLowerCase();
    this.reviewedNow.add(`${login} ${project.repo.toLowerCase()}#${number}`);
    for (const [key, entry] of this.lists) {
      if (!key.startsWith(`${project.repo}|pulls|`)) continue;
      entry.items = entry.items.map(item => (item.number !== number ? item : { ...item, requested_reviewers: (item.requested_reviewers || []).filter(user => String(user?.login || "").toLowerCase() !== login) }));
    }
    for (const key of [...this.extras.keys()]) if (key.startsWith(`${project.repo}#${number}@`)) this.extras.delete(key);
  }
  // Composer: one question, then the post.
  async confirmPost(project, number, choice) {
    const login = this.connection.state().login || "?";
    const label = { comment: t("Comment"), approve: t("Approve"), changes: t("Request changes") }[choice.action];
    if (!(await confirmDialog(this.app, t("Post to GitHub as @{login}?", { login }), label))) return false;
    await this.postToGitHub(project, number, choice);
    return true;
  }
  // What the publish dialog calls with the confirmed values: { target, pull } (see publish.js publishPage).
  async publishPage(path, choices) {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) throw new Error(t("Only Markdown pages can be published."));
    const result = await publish.publishPage(this, file, choices);
    this.changed();
    return result;
  }
  // The repository path the publish dialog proposes for a page, or null for a path that is not a page.
  async publishTarget(path) {
    const file = this.app.vault.getAbstractFileByPath(path);
    return file instanceof TFile ? publish.defaultTarget(this.projectOf(path)?.docs, file.basename, await this.app.vault.read(file)) : null;
  }
  // Publishing writes orbit_published into the page, so it fails closed while Identity is missing/loading or access is unknown (V2-COMP-06).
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
  // Row action: a Board task for the item, in the project, with the item's address in its description.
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
  // The bindings, the connection or the cached lists changed.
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
    return { source: this.settings.source || null, connected: state.connected, login: state.login || null, apiBase: normalizeBase(this.settings.apiBase, { allowLoopbackHttp: loopbackHttpAllowed() }),
      cache: { entries: this.cache?.size || 0, bytes: this.cache?.bytes || 0, ageMs: oldest ? Date.now() - oldest : null }, counts };
  }

  onunload() {
    this.active = false; this.api = undefined;
    clearTimeout(this.bindingsTimer); clearTimeout(this.saveTimer); this.saveTimer = null;
    void this.saveCache();
    void this.logger?.dispose().catch(() => {});
    this.waiting = [];
    this.cardInflight?.clear(); this.cardGone?.clear(); this.cardRecent?.clear(); this.cardTimes?.clear();
    // The view's leaves stay where they are: Obsidian opens them again when the plugin loads again (an update through
    // Orbit Sync), so an update does not close the view.
    this.app.workspace.trigger("orbit-projects:changed");
  }
}
module.exports = OrbitProjectsPlugin;
