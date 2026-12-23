"use strict";
const { Plugin, Modal, Setting, Notice, MarkdownView } = require("obsidian");
const { ensureKitStyles, releaseKitStyles } = require("../../../../orbit-core/ui/kit-styles");
const { t, configureI18n, registerCatalogs } = require("../../../../orbit-core/runtime/i18n");
const { requestRefusal } = require("../../../../orbit-core/runtime/request-errors");
const { place, within } = require("../../../core/store-layout");
const {
  normalizeFolder, normalizeRepo, pathKey, repoKey, movedPath, matchProject, checkedFolder, loadBindings, changeBindings,
  loadPublications, savePublication, readSnapshot, writeSnapshot,
} = require("./bindings");
const { resolveAuth } = require("./auth");
const { GitHubClient, parseGitHubUrl } = require("./github");
const { preparePublishPayload } = require("./publish");
const { VIEW_TYPE, ProjectsView } = require("./view");
registerCatalogs([() => require("../../../../orbit-core/locales/personal/common"), () => require("./catalog")]);
const STORE_READ_DELAY_MS = 300;
class BindProjectModal extends Modal {
  constructor(app, plugin, opts = {}) { super(app); this.plugin = plugin; this.opts = opts; }
  onOpen() {
    ensureKitStyles(this.contentEl, "base", this.plugin);
    let repo = this.opts.existing?.repo || "";
    let folder = this.opts.folder ?? this.opts.existing?.folder ?? "";
    this.contentEl.textContent = "";
    new Setting(this.contentEl)
      .setName(t("Repository (account/repo)"))
      .addText(c => c.setValue(repo).onChange(v => { repo = v; }));
    new Setting(this.contentEl)
      .setName(t("Vault folder"))
      .addText(c => c.setValue(folder).onChange(v => { folder = v; }));
    new Setting(this.contentEl)
      .addButton(b => b.setButtonText(t("Cancel")).onClick(() => this.close()))
      .addButton(b => b.setButtonText(t("Save binding")).setCta().onClick(async () => {
        try {
          await this.plugin.bindProject({
            repo,
            folder,
            previousId: this.opts.existing?.id,
            previousRepo: this.opts.existing?.repo,
            previousFolder: this.opts.existing?.folder,
          });
          new Notice(t("Project binding saved."));
          this.close();
        } catch (err) {
          new Notice(String(err?.message || err));
        }
      }));
  }
  onClose() { if (this.contentEl) this.contentEl.textContent = ""; }
}
class OrbitProjectsPlugin extends Plugin {
  async onload() {
    this.unloaded = false;
    this.boundProjects = [];
    this.bindingsProblem = "";
    this.publications = [];
    this.repoCache = new Map();
    this.notifyDrops = [];
    this.notifyListeners = new Set();
    this.auth = {
      token: "", source: "none", host: "github.com" };
      this.lastSync = "";
    configureI18n(() => this.app?.plugins?.plugins?.["orbit-personal"]?.settings?.language || "zh-CN");
    this.github ||= new GitHubClient();
    this.registerView(VIEW_TYPE, leaf => new ProjectsView(leaf, this));
    this.addCommand({ id: "open-projects", name: t("Open Orbit Projects"), callback: () => void this.open() });
    this.addCommand({ id: "bind-folder", name: t("Bind folder"), callback: () => this.openBindModal({}) });
    this.addCommand({ id: "publish-note", name: t("Publish current note"), callback: () => void this.publishActiveNote() });
    this.api = Object.freeze({ version: 1, projects: () => this.projects(), projectOf: p => this.projectOf(p), connected: () => this.connected(),
      open: o => this.open(o), openBindModal: o => this.openBindModal(o), lookup: u => this.lookup(u), fetchCard: u => this.fetchCard(u),
      request: r => this.handleRequest(r) });
    for (const e of ["orbit-language:changed", "orbit-personal:loaded"]) this.registerEvent(this.app.workspace.on(e, () => {
      this.registerRouter();
      this.refreshViews();
    }));
    this.registerEvent(this.app.workspace.on("orbit-notify:loaded", () => this.registerNotifyProviders()));
    this.watchVault();
    await this.loadStore();
    if (this.unloaded) return;
    this.refreshViews();
    if (this.unloaded) return;
    this.auth = await this.signIn();
    if (this.unloaded) return;
    this.registerNotifyProviders();
    this.registerRouter();
  }
  signIn() { return resolveAuth(this.app); }
  watchVault() {
    const { vault } = this.app;
    if (typeof vault?.on !== "function") return;
    const touched = (...paths) => {
      if (paths.some(path => typeof path === "string" && (path === place("projects") || within(path, place("publications"))))) this.readStoreSoon();
    };
    for (const name of ["create", "modify", "delete"]) this.registerEvent(vault.on(name, file => touched(file?.path)));
    this.registerEvent(vault.on("rename", (file, from) => {
      touched(file?.path, from);
      this.moves = (this.moves || Promise.resolve()).then(() => this.followMove(from, file.path)).catch(error => { if (!this.unloaded) new Notice(String(error?.message || error)); });
    }));
  }
  readStoreSoon() {
    clearTimeout(this.storeTimer);
    this.storeTimer = setTimeout(() => void this.loadStore(), STORE_READ_DELAY_MS);
  }
  async loadStore() {
    const reading = this.storeRead = {};
    const bindings = await loadBindings(this.app.vault).then(projects => ({ projects, problem: "" }), error => ({ projects: null, problem: error.message }));
    const publications = await loadPublications(this.app.vault);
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
    if (this.unloaded || !this.boundProjects.some(p => movedPath(p.folder, from, to))) return;
    await this.saveProjects(projects => projects.map(p => {
      const folder = movedPath(p.folder, from, to);
      return folder ? { ...p, id: `${p.repo}:${folder}`, folder } : p;
    }));
    this.emitChanged("bindings");
  }
  ensureRouter() {
    if (!this.app || typeof this.app !== "object") return null;
    const shared = (this.app[Symbol.for("orbit.shared.v1")] ||= {});
    if (typeof shared.router?.register === "function") return shared.router;
    const routes = new Map();
    return (shared.router = {
      register(route, handler, owner = null) {
        const entry = { handler, owner };
        routes.set(route, entry);
        return () => { if (routes.get(route) === entry) routes.delete(route); };
      },
      has: route => routes.has(route),
      async open(route, payload, options) {
        const entry = routes.get(route);
        return entry ? (await entry.handler(payload, options), true) : false;
      },
      releaseOwner(owner) { for (const [k, v] of [...routes]) if (v.owner === owner) routes.delete(k); },
    });
  }
  registerRouter() {
    if (this.unloaded) return;
    this.dropRoute?.();
    this.dropRoute = this.ensureRouter()?.register("projects.openItem", p => this.open(p), this) || null;
  }
  onunload() { this.unloaded = true; clearTimeout(this.storeTimer); this.withdrawNotifyProviders(); this.dropRoute?.(); this.github?.dispose(); releaseKitStyles(this); }
  projects() { return (this.boundProjects || []).map(p => ({ ...p })); }
  projectOf(vaultPath) { return matchProject(this.boundProjects || [], vaultPath); }
  connected() { return Boolean(this.auth?.token); }
  itemsOf(repo) { return this.repoCache?.get(repo) || { pulls: [], issues: [] }; }
  emitChanged(reason, keys = []) {
    for (const cb of this.notifyListeners) {
      try {
        cb();
      } catch {
    }
  } this.app.workspace?.trigger?.("orbit-projects:changed", { reason, keys });
  this.refreshViews();
  }
  refreshViews() { for (const leaf of this.app.workspace?.getLeavesOfType?.(VIEW_TYPE) || []) leaf.view?.render?.(); }
  registerNotifyProviders() {
    this.withdrawNotifyProviders();
    if (this.unloaded) return;
    const notify = this.app?.plugins?.plugins?.["orbit-notify"]?.api;
    if (typeof notify?.provide !== "function") return;
    const sub = cb => { this.notifyListeners.add(cb); return () => this.notifyListeners.delete(cb); };
    const reviews = () => [...this.repoCache.values()].flatMap(v => v.pulls).filter(pr => pr.state === "open" && (pr.review === "pending"
      || pr.review === "changes")).map(pr => ({ id: `pr:${pr.repo}#${pr.number}`, section: "todo", category: "projects", title: `${pr.repo}#${pr.number} ${pr.title}`, reason: pr.review === "changes" ? t("Changes requested") : t("Awaiting review"), at: pr.updatedAt, open: () => this.open({ repo: pr.repo, number: pr.number }) }));
    const news = () => [...this.repoCache.values()].flatMap(v => [...v.pulls, ...v.issues].slice(0,
      20)).map(i => ({ id: `news:${i.repo}#${i.number}`, section: "activity", category: "projects", title: `${i.repo}#${i.number} ${i.title}`, reason: i.state, at: i.updatedAt, open: () => this.open({ repo: i.repo, number: i.number }) }));
    const d1 = notify.provide("orbit-projects:reviews", { list: reviews, onChange: sub }), d2 = notify.provide("orbit-projects:news", { list: news, onChange: sub });
    this.notifyDrops = [() => (typeof d1 === "function" ? d1() : notify.withdraw?.("orbit-projects:reviews")), () => (typeof d2 === "function"
      ? d2() : notify.withdraw?.("orbit-projects:news"))];
  }
  withdrawNotifyProviders() { for (const drop of this.notifyDrops.splice(0)) { try { drop(); } catch {} } }
  async refreshRepo(repo) {
    if (!repo) return null;
    const dir = this.manifest?.dir || ".obsidian/plugins/orbit-projects", res = await this.github.fetchRepoItems(repo, { token: this.auth.token });
    if (res.notModified) {
      const snap = await readSnapshot(this.app.vault.adapter, dir, repo);
      if (snap && !this.repoCache.has(repo)) this.repoCache.set(repo, snap);
      return this.itemsOf(repo);
      }
    const payload = { pulls: res.pulls, issues: res.issues, updatedAt: new Date().toISOString() };
    this.repoCache.set(repo, payload); this.lastSync = payload.updatedAt;
    await writeSnapshot(this.app.vault.adapter, dir, repo, payload); this.emitChanged("refresh", [repo]); return payload;
  }
  loadDetail(repo, number, kind) { return this.github.fetchItemDetail(repo, number, kind, { token: this.auth.token }); }
  async createQuickIssue(repo, title) {
    await this.github.publishIssue(repo, { title, body: "" }, { token: this.auth.token });
    await this.refreshRepo(repo);
    }
  async act(kind, item, data) {
    const o = { token: this.auth.token };
    if (kind === "comment") await this.github.postComment(item.repo, item.number, data.body, o);
    else if (kind === "review") await this.github.submitReview(item.repo, item.number, data.event, data.body || "", o);
    else if (kind === "state") await this.github.setItemState(item.repo, item.number, data.state, o);
    else if (kind === "labels") await this.github.setLabels(item.repo, item.number, data.labels, o);
    await this.refreshRepo(item.repo);
  }
  async open(opts = {}) {
    let leaf = this.app.workspace?.getLeavesOfType?.(VIEW_TYPE)?.[0];
    if (!leaf) {
      leaf = this.app.workspace?.getLeaf?.(true);
      await leaf?.setViewState?.({ type: VIEW_TYPE, active: true });
    } else {
      await this.app.workspace?.revealLeaf?.(leaf);
    }
    if (leaf?.view && opts?.repo) {
      leaf.view.activeRepo = opts.repo;
      leaf.view.render();
    }
    if (leaf?.view && opts?.number && opts?.repo) {
      const item = [...this.itemsOf(opts.repo).pulls, ...this.itemsOf(opts.repo).issues].find(x => x.number === opts.number);
      if (item) await leaf.view.openItem(item);
    }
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
  async publishActiveNote() {
    const file = this.app.workspace?.getActiveViewOfType?.(MarkdownView)?.file; if (!file) return null;
    const proj = this.projectOf(file.path); if (!proj) throw requestRefusal("No project bound for this folder.", "NOT_FOUND");
    const payload = preparePublishPayload(await this.app.vault.cachedRead(file), file.basename);
    const existing = this.publications.find(p => p.path === normalizeFolder(file.path) && p.repo === proj.repo);
    const res = await this.github.publishIssue(proj.repo, { ...payload, number: existing?.number || 0 }, { token: this.auth.token });
    const rec = await savePublication(this.app.vault, { id: existing?.id, path: file.path, repo: proj.repo, number: res.data?.number
      || existing?.number || 0, kind: "issue", url: res.data?.html_url || "", title: payload.title });
    this.publications = [rec, ...this.publications.filter(p => p.id !== rec.id)];
    this.emitChanged("publish", [rec.id]);
    new Notice(t("Note published."));
    return rec;
  }
  lookup(url) {
    const info = parseGitHubUrl(url);
    if (!info || !info.number) return null;
    const c = this.itemsOf(info.repo), hit = [...c.pulls, ...c.issues].find(x => x.number === info.number);
    return hit ? {
      ...hit, itemKind: hit.kind
    } : null;
    }
  async fetchCard(url) { return this.lookup(url) || this.github.fetchCard(url, { token: this.auth.token }); }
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
