"use strict";
const { Plugin, Modal, Setting, Notice, MarkdownView } = require("obsidian");
const { ensureKitStyles, releaseKitStyles } = require("../../../../orbit-core/ui/kit-styles");
const { t, configureI18n, registerCatalogs } = require("../../../../orbit-core/runtime/i18n");
const { renamedPath } = require("../../../../orbit-core/storage/vault-paths");
const { typingModal } = require("../../../../orbit-core/ui/composition");
const { requestRefusal } = require("../../../../orbit-core/runtime/request-errors");
const { reportRecord } = require("../../../../orbit-core/runtime/report");
const { cacheAge } = require("../../../../orbit-core/runtime/cache-age");
const { actionError } = require("../../../../orbit-core/ui/action-error");
const { place, within } = require("../../../core/store-layout");
const {
  normalizeFolder, normalizeRepo, pathKey, repoKey, movedPath, matchProject, checkedFolder, loadBindings, changeBindings,
  readPublications, savePublication, readSnapshot, writeSnapshot,
} = require("./bindings");
const { resolveAuth } = require("./auth");
const { GitHubClient, githubWords, parseGitHubUrl } = require("./github");
const { deviceNotes, publishNote } = require("./publish-run");
const { VIEW_TYPE, ProjectsView, safeHttpUrl, stateWord } = require("./view");
registerCatalogs([() => require("../../../../orbit-core/locales/personal/common"), () => require("./catalog")]);
const STORE_READ_DELAY_MS = 300, LIST_REUSE_MS = 60000, NEWS_ROWS = 20;
class BindProjectModal extends typingModal(Modal) {
  constructor(app, plugin, opts = {}) { super(app); this.plugin = plugin; this.opts = opts; }
  onOpen() {
    ensureKitStyles(this.contentEl, "base", this.plugin);
    const { existing } = this.opts;
    let repo = existing?.repo || "", folder = this.opts.folder ?? existing?.folder ?? "";
    this.contentEl.textContent = "";
    new Setting(this.contentEl)
      .setName(t("Repository (account/repo)"))
      .addText(c => c.setValue(repo).onChange(v => { repo = v; }));
    new Setting(this.contentEl)
      .setName(t("Vault folder"))
      .addText(c => c.setValue(folder).onChange(v => { folder = v; }));
    new Setting(this.contentEl)
      .addButton(b => b.setButtonText(t("Cancel")).onClick(() => this.close()))
      .addButton(b => b.setButtonText(t("Save binding")).setCta().onClick(() => this.save({ repo, folder })));
  }
  async save({ repo, folder }) {
    if (this.saving) return;
    this.saving = true;
    const { existing } = this.opts;
    try {
      await this.plugin.bindProject({ repo, folder, previousId: existing?.id, previousRepo: existing?.repo, previousFolder: existing?.folder });
      new Notice(t("Project binding saved."));
      this.close();
    } catch (error) { this.plugin.say(error, "bind-folder"); }
    finally { this.saving = false; }
  }
  onClose() { if (this.contentEl) this.contentEl.textContent = ""; }
}
class SameNoteModal extends Modal {
  constructor(app, plugin, ref, answer) { super(app); Object.assign(this, { plugin, ref, answer }); }
  onOpen() {
    ensureKitStyles(this.contentEl, "base", this.plugin);
    const choose = answer => () => { this.answer(answer); this.close(); };
    new Setting(this.contentEl)
      .setName(t("Is this the note that was published as {ref}?", { ref: this.ref }))
      .setDesc(t("A note with this name was published and then deleted. Updating replaces the text of that issue."));
    new Setting(this.contentEl)
      .addButton(b => b.setButtonText(t("Publish as a new issue")).onClick(choose("new")))
      .addButton(b => b.setButtonText(t("Update {ref}", { ref: this.ref })).setCta().onClick(choose("same")));
  }
  onClose() { this.answer(""); this.contentEl.textContent = ""; }
}
class OrbitProjectsPlugin extends Plugin {
  async onload() {
    this.unloaded = false;
    this.boundProjects = [];
    this.bindingsProblem = "";
    this.publications = [];
    this.repoCache = new Map();
    this.lists = new Map();
    this.drafts = new Map();
    this.acting = new Set();
    this.publishing = new Set();
    this.notifyDrops = [];
    this.notifyListeners = new Set();
    this.auth = { token: "", source: "none", host: "github.com" };
    this.lastSync = "";
    configureI18n(() => this.app?.plugins?.plugins?.["orbit-personal"]?.settings?.language || "zh-CN");
    this.github ||= new GitHubClient();
    this.registerView(VIEW_TYPE, leaf => new ProjectsView(leaf, this));
    this.registerCommands();
    this.api = Object.freeze({ version: 1, projects: () => this.projects(), projectOf: p => this.projectOf(p), connected: () => this.connected(),
      open: o => this.open(o), openBindModal: o => this.openBindModal(o), lookup: u => this.lookup(u), fetchCard: u => this.fetchCard(u),
      request: r => this.handleRequest(r) });
    for (const e of ["orbit-language:changed", "orbit-personal:loaded"]) this.registerEvent(this.app.workspace.on(e, () => {
      this.registerCommands();
      this.refreshViews();
    }));
    this.registerEvent(this.app.workspace.on("orbit-notify:loaded", () => this.registerNotifyProviders()));
    this.watchVault();
    await this.loadStore();
    if (this.unloaded) return;
    this.refreshViews();
    if (this.unloaded) return;
    this.registerNotifyProviders();
    void this.connect();
  }
  registerCommands() {
    for (const [id, name, work] of [
      ["open-projects", t("Open Orbit Projects"), () => this.open()],
      ["bind-folder", t("Bind folder"), () => this.openBindModal({})],
      ["publish-note", t("Publish current note"), () => this.publishActiveNote()],
    ]) this.addCommand({ id, name, callback: () => void this.run(id, work) });
  }
  signIn() { return resolveAuth(this.app); }
  connect() {
    return (this.connecting ||= this.signIn().then(auth => {
      if (!this.unloaded && (auth.token || !this.auth.token)) this.auth = auth;
    }, () => {}).finally(() => { this.connecting = null; }));
  }
  async withLogin(work, { fresh = false, required = false } = {}) {
    if (fresh || this.connecting || !this.auth.token) await this.connect();
    const { token } = this.auth;
    if (required && !token) throw requestRefusal(t("GitHub is not connected. Run gh auth login in a terminal, then try again."), "NOT_READY");
    try { return await work(token); }
    catch (error) {
      if (error?.status !== 401 || !token) throw error;
      const drop = () => { if (this.auth.token === token) this.auth = { ...this.auth, token: "", source: "none" }; };
      drop();
      if (!this.auth.token) await this.connect();
      drop();
      if (!this.auth.token) throw error;
      return work(this.auth.token);
    }
  }
  words(error, action) { return githubWords(error) || actionError(error, { app: this.app }, "projects.action-failed", action); }
  say(error, action) { if (!this.unloaded) new Notice(this.words(error, action)); }
  async run(action, work) {
    try { return await work(); }
    catch (error) { this.say(error, action); return null; }
  }
  watchVault() {
    const { vault } = this.app;
    if (typeof vault?.on !== "function") return;
    const touched = (...paths) => {
      if (paths.some(path => typeof path === "string" && (path === place("projects") || within(path, place("publications"))))) this.readStoreSoon();
    };
    for (const name of ["create", "modify"]) this.registerEvent(vault.on(name, file => touched(file?.path)));
    this.registerEvent(vault.on("delete", file => {
      touched(file?.path);
      deviceNotes(this.app).noteDeleted(file.path, this.publications);
    }));
    this.registerEvent(vault.on("rename", (file, from) => {
      touched(file?.path, from);
      this.moves = (this.moves || Promise.resolve()).then(() => this.followMove(from, file.path)).catch(error => this.say(error, "folder-moved"));
    }));
  }
  readStoreSoon() {
    clearTimeout(this.storeTimer);
    this.storeTimer = setTimeout(() => void this.loadStore(), STORE_READ_DELAY_MS);
  }
  async loadStore() {
    const reading = this.storeRead = {};
    const bindings = await loadBindings(this.app.vault).then(projects => ({ projects, problem: "" }), error => ({ projects: null, problem: error.message }));
    const publications = await readPublications(this.app.vault).then(found => found.records, () => this.publications);
    if (this.unloaded || reading !== this.storeRead) return;
    const known = () => JSON.stringify([this.boundProjects, this.bindingsProblem, this.publications]), before = known();
    if (bindings.projects) this.boundProjects = bindings.projects;
    this.bindingsProblem = bindings.problem;
    this.publications = publications;
    if (known() !== before) this.emitChanged("bindings");
  }
  async saveProjects(change) {
    const projects = await changeBindings(this.app.vault, change);
    this.storeRead = null;
    this.boundProjects = projects;
    this.bindingsProblem = "";
  }
  async followMove(from, to) {
    if (this.unloaded) return;
    deviceNotes(this.app).noteMoved(from, to);
    const steps = await Promise.allSettled([this.moveBindings(from, to), this.movePublications(from, to)]);
    if (steps.some(step => step.value)) this.emitChanged("bindings");
    for (const { reason } of steps) if (reason) throw reason;
  }
  async moveBindings(from, to) {
    if (!this.boundProjects.some(p => movedPath(p.folder, from, to))) return false;
    await this.saveProjects(projects => projects.map(p => {
      const folder = movedPath(p.folder, from, to);
      return folder ? { ...p, id: `${p.repo}:${folder}`, folder } : p;
    }));
    return true;
  }
  async movePublications(from, to) {
    const moved = this.publications.map(record => ({ ...record, path: renamedPath(record.path, to, from) })).filter(record => record.path);
    for (const record of moved) await savePublication(this.app.vault, record);
    if (!moved.length) return false;
    this.storeRead = null;
    this.publications = this.publications.map(record => moved.find(({ id }) => id === record.id) || record);
    return true;
  }
  onunload() { this.unloaded = true; clearTimeout(this.storeTimer); this.withdrawNotifyProviders(); this.github?.dispose(); releaseKitStyles(this); }
  projects() { return (this.boundProjects || []).map(p => ({ ...p })); }
  projectOf(vaultPath) { return matchProject(this.boundProjects || [], vaultPath); }
  connected() { return Boolean(this.auth?.token); }
  itemsOf(repo) { return this.repoCache?.get(repoKey(repo)) || { pulls: [], issues: [] }; }
  listState(repo) {
    const key = repoKey(repo);
    this.lists ||= new Map();
    if (!this.lists.has(key)) this.lists.set(key, { run: null, error: null, readAt: 0 });
    return this.lists.get(key);
  }
  emitChanged(reason, keys = []) {
    for (const listener of this.notifyListeners) { try { listener(); } catch {} }
    this.app.workspace?.trigger?.("orbit-projects:changed", { reason, keys });
    this.refreshViews();
  }
  refreshViews() { for (const leaf of this.app.workspace?.getLeavesOfType?.(VIEW_TYPE) || []) leaf.view?.render?.(); }
  registerNotifyProviders() {
    this.withdrawNotifyProviders();
    if (this.unloaded) return;
    const notify = this.app?.plugins?.plugins?.["orbit-notify"]?.api;
    if (typeof notify?.provide !== "function") return;
    const sub = cb => { this.notifyListeners.add(cb); return () => this.notifyListeners.delete(cb); };
    const lists = () => [...new Set(this.boundProjects.map(p => repoKey(p.repo)))].map(key => this.itemsOf(key));
    const row = (kind, section, item, reason) => ({
      id: `${kind}:${item.repo}#${item.number}`, section, category: t("Orbit Projects"), title: `${item.repo}#${item.number} ${item.title}`,
      reason, at: item.updatedAt, open: () => this.open({ repo: item.repo, number: item.number }),
    });
    const newest = (a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || ""));
    const reviews = () => lists().flatMap(list => list.pulls).filter(pr => pr.state === "open" && (pr.review === "pending" || pr.review === "changes"))
      .map(pr => row("pr", "todo", pr, pr.review === "changes" ? t("Changes requested") : t("Awaiting review")));
    const news = () => lists().flatMap(list => [...list.pulls, ...list.issues].sort(newest).slice(0, NEWS_ROWS)).map(item => row("news", "activity", item, stateWord(item)));
    const d1 = notify.provide("orbit-projects:reviews", { list: reviews, onChange: sub }), d2 = notify.provide("orbit-projects:news", { list: news, onChange: sub });
    this.notifyDrops = [() => (typeof d1 === "function" ? d1() : notify.withdraw?.("orbit-projects:reviews")), () => (typeof d2 === "function"
      ? d2() : notify.withdraw?.("orbit-projects:news"))];
  }
  withdrawNotifyProviders() { for (const drop of this.notifyDrops.splice(0)) { try { drop(); } catch {} } }
  pluginDir() { return this.manifest?.dir || `${this.app.vault.configDir || ".obsidian"}/plugins/orbit-projects`; }
  async showList(repo) {
    if (!repo) return;
    const state = this.listState(repo), key = repoKey(repo);
    if (state.run || cacheAge(state.readAt) < LIST_REUSE_MS) return;
    if (!this.repoCache.has(key)) {
      const saved = await readSnapshot(this.app.vault.adapter, this.pluginDir(), repo);
      if (this.unloaded || state.run) return;
      if (!this.repoCache.has(key) && Array.isArray(saved?.pulls) && Array.isArray(saved.issues)) {
        this.repoCache.set(key, saved);
        this.refreshViews();
      }
    }
    await this.refreshRepo(repo).catch(() => {});
  }
  async refreshRepo(repo, { fresh = false } = {}) {
    if (!repo) return null;
    const state = this.listState(repo), run = {};
    Object.assign(state, { run, error: null });
    this.refreshViews();
    let changed = false;
    try {
      const found = await this.withLogin(token => this.github.fetchRepoItems(repo, { token }), { fresh });
      if (this.unloaded || state.run !== run) return this.itemsOf(repo);
      state.readAt = Date.now();
      if (!found.notModified || !this.repoCache.has(repoKey(repo))) {
        const { pulls, issues, more } = found, updatedAt = new Date().toISOString(), list = { pulls, issues, more, updatedAt };
        changed = true;
        this.repoCache.set(repoKey(repo), list);
        this.lastSync = updatedAt;
        await writeSnapshot(this.app.vault.adapter, this.pluginDir(), repo, list)
          .catch(error => reportRecord(this.app, { plugin: "orbit-projects", level: "warn", event: "projects.list-not-kept", data: {} }, error));
      }
      return this.itemsOf(repo);
    } catch (error) {
      if (state.run === run) state.error = error;
      throw error;
    } finally {
      if (state.run === run) {
        state.run = null;
        if (!this.unloaded) changed ? this.emitChanged("refresh", [repo]) : this.refreshViews();
      }
    }
  }
  loadDetail(repo, number, kind) { return this.withLogin(token => this.github.fetchItemDetail(repo, number, kind, { token })); }
  async createQuickIssue(repo, title) {
    await this.withLogin(token => this.github.publishIssue(repo, { title, body: "" }, { token }), { required: true });
    await this.refreshRepo(repo).catch(() => {});
  }
  async act(kind, item, data) {
    const { repo, number } = item, { github } = this;
    await this.withLogin(async token => {
      if (kind === "comment") return github.postComment(repo, number, data.body, { token });
      if (kind === "labels") return github.addLabels(repo, number, data.labels, { token });
      if (kind === "state") return github.setItemState(repo, number, data.state, { token });
      if (data.event === "APPROVE" && (!data.headSha || await github.headOf(repo, number, { token }) !== data.headSha)) {
        throw requestRefusal(t("The pull request has commits that are not shown here yet. Look at them, then approve."), "CONFLICT");
      }
      return github.submitReview(repo, number, data, { token });
    }, { required: true });
    if (kind === "state") {
      const { pulls, issues } = this.itemsOf(repo), row = [...pulls, ...issues].find(x => x.number === number);
      if (row) row.state = data.state;
    }
    await this.refreshRepo(repo).catch(() => {});
  }
  async createTask(item) {
    const api = this.app.plugins?.plugins?.["orbit-personal"]?.api, workspace = api?.workspace;
    if (typeof workspace?.createTask !== "function") throw requestRefusal(t("Turn on Orbit in Obsidian Personal to create tasks."), "PLUGIN_DISABLED");
    if (api.ready?.() === false) throw requestRefusal(t("Orbit in Obsidian Personal is still starting. Try again in a moment."), "NOT_READY");
    const ref = `${item.repo}#${item.number}: `, isOpen = values => !values.archived && values.status !== "done" && values.status !== "canceled";
    if (workspace.list?.().some(({ values }) => String(values?.title).startsWith(ref) && isOpen(values))) return false;
    await workspace.createTask({ title: `${ref}${item.title}`, description: safeHttpUrl(item.url), status: "todo" });
    return true;
  }
  async open(opts) {
    const { repo = "", number = 0 } = opts || {}, { workspace } = this.app;
    const project = repo ? this.boundProjects.find(p => repoKey(p.repo) === repoKey(repo)) : null;
    if (repo && !project) throw requestRefusal(t("No folder is connected to {repo}.", { repo }), "NOT_FOUND");
    let leaf = workspace?.getLeavesOfType?.(VIEW_TYPE)?.[0];
    if (!leaf) {
      leaf = workspace?.getLeaf?.(true);
      await leaf?.setViewState?.({ type: VIEW_TYPE, active: true });
    }
    await workspace?.revealLeaf?.(leaf);
    if (project) await leaf?.view?.show?.(project.repo, number);
    return true;
  }
  openBindModal(opts = {}) { new BindProjectModal(this.app, this, opts).open(); }
  async bindProject({ repo, folder, name, branch, isDefault, remove = false, previousId = "", previousRepo = "", previousFolder } = {}) {
    const wanted = normalizeRepo(repo);
    if (!wanted) throw requestRefusal(t("Invalid repository format (expected account/repo)."), "INVALID_ARGUMENT");
    const home = remove ? normalizeFolder(folder) : checkedFolder(this.app.vault, folder);
    const sameRepo = (p, other) => repoKey(p.repo) === repoKey(other), sameFolder = (p, other) => pathKey(p.folder) === pathKey(other);
    const isFormer = p => (previousId && p.id === previousId)
      || ((previousRepo || previousFolder != null) && (!previousRepo || sameRepo(p, normalizeRepo(previousRepo))) && (previousFolder == null || sameFolder(p, previousFolder)));
    await this.saveProjects(projects => {
      if (remove) {
        const kept = projects.filter(p => !(isFormer(p) || (sameRepo(p, wanted) && (folder == null || sameFolder(p, home)))));
        if (kept.length === projects.length) throw requestRefusal(t("No folder is connected to {repo}.", { repo: wanted }), "NOT_FOUND");
        return kept;
      }
      const former = projects.find(isFormer) || projects.find(p => sameFolder(p, home));
      const kept = former && sameRepo(former, wanted) ? former : { isDefault: former?.isDefault };
      return [...projects.filter(p => !isFormer(p) && !sameFolder(p, home)), {
        id: `${wanted}:${home}`, repo: wanted, folder: home, name: name || kept.name, branch: branch || kept.branch, isDefault: isDefault ?? kept.isDefault,
      }];
    });
    this.emitChanged("bindings", [wanted]);
    return this.projects();
  }
  askSameNote({ repo, number }) { return new Promise(resolve => { new SameNoteModal(this.app, this, `${repo}#${number}`, resolve).open(); }); }
  async publishActiveNote() {
    const file = this.app.workspace?.getActiveViewOfType?.(MarkdownView)?.file;
    if (!file) throw requestRefusal(t("Open a note first, then publish it."), "NOT_FOUND");
    if (this.publishing.has(file)) throw requestRefusal(t("This note is being published already."), "CONFLICT");
    this.publishing.add(file);
    try {
      const done = await publishNote(this, file);
      if (!done || this.unloaded) return null;
      const { record, stayed } = done, ref = `${record.repo}#${record.number}`;
      this.storeRead = null;
      this.publications = [record, ...this.publications.filter(({ id }) => id !== record.id)];
      this.emitChanged("publish", [record.id]);
      new Notice(stayed ? t("Note published as {ref}. Left out: {count} pictures, embedded notes or queries of this vault.", { ref, count: stayed }) : t("Note published as {ref}.", { ref }));
      return record;
    } finally { this.publishing.delete(file); }
  }
  lookup(url) {
    const info = parseGitHubUrl(url);
    if (!info || !info.number) return null;
    const c = this.itemsOf(info.repo), hit = [...c.pulls, ...c.issues].find(x => x.number === info.number);
    return hit ? {
      ...hit, itemKind: hit.kind
    } : null;
    }
  async fetchCard(url) {
    try { return await this.withLogin(token => this.github.fetchCard(url, { token })); }
    catch (error) {
      if (error?.status === 404 || error?.status === 410) return null;
      throw error;
    }
  }
  async handleRequest(req) {
    const op = String(req?.operation || ""), args = req?.args || req || {};
    if (op === "projects.list") return { projects: this.projects(), connected: this.connected() };
    if (op === "projects.set") return { projects: await this.bindProject(args) };
    if (op === "projects.status") return {
      connected: this.connected(), source: this.auth.source, projectsCount: this.boundProjects.length, publicationsCount: this.publications.length, lastSync: this.lastSync };
    throw requestRefusal(`Unknown operation: ${op}`, "UNKNOWN_OPERATION");
  }
}
OrbitProjectsPlugin.BindProjectModal = BindProjectModal;
module.exports = OrbitProjectsPlugin;
