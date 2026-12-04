"use strict";

const { ItemView, TFile, TFolder, Vault } = require("obsidian");
const { t, language } = require("../../orbit-core/runtime/i18n");
const kit = require("../../orbit-core/collab/ui-kit");
const controls = require("../../orbit-core/ui/controls");
const { statusLine, runBusy } = require("../../orbit-core/ui/loading");
const { frameScheduler } = require("../../orbit-core/runtime/frame");
const { leafVisible, whenVisible, pollWhileVisible } = require("../../orbit-core/runtime/visibility");
const { repoHealthWidget } = require("../../orbit-core/projects/widgets");
const { parsePublished, prepare, textHash, PROPERTY } = require("./publish");
const publications = () => require("./publications");
const { isGitHubCom } = require("./github");
const { sourceLabelOf } = require("./settings");
const { VIEW_TYPE, VIEW_ICON, VIEW_PREFS_STORAGE_PREFIX, VIEW_PREFS_VERSION, viewPrefsKey, storedViewProject } = require("./view-type");
const parts = require("./view-parts");
const { ListPanel, REVALIDATE_AFTER_MS } = require("./list-view");
const { ItemPanel } = require("./detail-view");

const LIST_POLL_INTERVAL_MS = 60000, PUBLISHED_RESCAN_DELAY_MS = 120, STATUS_CLEAR_MS = 3000, CONNECT_DEADLINE_MS = 60000;
const TABS = Object.freeze([{ id: "pulls", label: "Pull requests", icon: "git-pull-request" }, { id: "issues", label: "Issues", icon: "circle-dot" }, { id: "published", label: "Published", icon: "upload" }]);
const TAB_IDS = Object.freeze(TABS.map(x => x.id)), STATES = Object.freeze(["open", "closed", "all"]), SCOPES = Object.freeze(["mine", "everyone"]);
const IGNORED_REASONS = new Set(["cards", "inbox"]);
const PATH_COLLATOR = { compare: (a, b) => (PATH_COLLATOR.collator ||= new Intl.Collator()).compare(a, b) };
const valid = (list, v, fb) => (list.includes(v) ? v : fb), lower = v => String(v || "").toLowerCase();
const markOptions = (c, h) => { c.el.dataset.group = h; for (const o of c.el.children) if (o.dataset.id) o.dataset[h] = o.dataset.id; };

class ProjectsView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    this.view = { project: "", tab: "pulls", state: "open", scope: "mine", filter: "" };
    this.detail = this.published = this.item = this.cancelDraw = this.cancelVisible = this.focusAfterDraw = null;
    this.publishedMemo = new Map(); this.panels = new Map(); this.sections = new Map(); this.countMemo = new Map(); this.loadedKeys = new Set();
    this.publishedStale = this.closed = true; this.shownMode = ""; this.drawnKeys = {};
  }

  getViewType() { return VIEW_TYPE; }
  getDisplayText() { return t("Projects"); }
  getIcon() { return VIEW_ICON; }
  getState() { return { ...super.getState?.(), project: this.view.project, tab: this.view.tab, state: this.view.state, scope: this.view.scope }; }
  async setState(s, res) {
    if (s && typeof s === "object") {
      if (typeof s.project === "string") this.view.project = s.project;
      this.view.tab = valid(TAB_IDS, s.tab, this.view.tab);
      this.view.state = valid(STATES, s.state, this.view.state);
      this.view.scope = valid(SCOPES, s.scope, this.view.scope);
    }
    await super.setState?.(s, res);
    this.invalidate();
  }

  onOpen() {
    this.closed = false;
    this.build();
    this.registerEvent(this.app.workspace.on("orbit-projects:changed", d => this.onChanged(d)));
    for (const n of ["create", "modify", "delete"]) this.registerEvent(this.app.vault.on(n, f => this.onNoteChange(f)));
    this.registerEvent(this.app.vault.on("rename", (f, o) => this.onNoteChange(f, o)));
    this.registerEvent(this.app.metadataCache.on("changed", f => this.onNoteChange(f)));
    this.listen(this.contentEl, "click", e => this.onContentClick(e));
    this.listen(this.contentEl, "keydown", e => this.onKeydown(e));
    this.draw();
    this.stopPolling = pollWhileVisible(() => this.revalidate({ quiet: true }), { intervalMs: LIST_POLL_INTERVAL_MS, view: this });
    if (this.plugin.shouldAutoConnectOnOpen()) void this.connectAutomatically();
  }

  onClose() {
    this.closed = true;
    for (const k of ["cancelDraw", "cancelVisible", "stopPolling"]) { this[k]?.(); this[k] = null; }
    this.contentEl.ownerDocument.defaultView?.clearTimeout(this.publishedTimer);
    for (const off of this.listeners || []) off();
    this.listeners = [];
    this.teardown();
    return Promise.resolve();
  }

  listen(target, type, fn) { if (target?.addEventListener) { target.addEventListener(type, fn); (this.listeners ||= []).push(() => target.removeEventListener(type, fn)); } }
  data() { return this.plugin.data; }
  viewer() { return this.plugin.connection.state().login || this.plugin.actor(); }
  shownNow() { return !this.closed && leafVisible(this); }
  current() { const p = this.plugin; return p.project(this.view.project) || p.project(this.lastProject()) || p.project(p.settings.lastProject) || p.projects()[0] || null; }
  mode() { const p = this.plugin; return p.identityPending() ? "identity" : !p.hasProjects() ? "none" : !p.settings.source ? "connect" : this.detail ? "item" : "list"; }
  prefsKey() { return viewPrefsKey(this.plugin.actor()); }
  lastProject() { return storedViewProject(this.app, this.plugin.actor()); }
  rememberProject(id) {
    if (!id || id === this.lastProject()) return;
    try { this.app.saveLocalStorage?.(this.prefsKey(), JSON.stringify({ v: VIEW_PREFS_VERSION, project: id })); }
    catch (e) { this.plugin.logger?.warn?.("projects.view-prefs-failed", { code: e?.code || e?.name || "error" }); }
  }

  build() {
    const content = this.contentEl;
    this.builtLanguage = language();
    content.classList.add("orbit-projects-view");
    this.headerEl = kit.el(content, "div", "orbit-projects-header");
    this.bar = kit.toolbar(this.headerEl); this.bar.el.classList.add("orbit-projects-bar");
    this.switcher = controls.menuButton(this.bar.start, { label: t("Project"), icon: VIEW_ICON, quiet: true, field: "project", options: [], onChange: id => this.pick({ project: id }) });
    this.tabs = kit.segmented(this.bar.start, { options: TABS.map(x => ({ id: x.id, label: t(x.label), icon: x.icon })), value: this.view.tab, label: t("Lists"), onChange: id => this.pick({ tab: id }) });
    markOptions(this.tabs, "tab");
    const act = kit.iconButton(this.bar.end, { icon: "more-vertical", label: t("Project actions"), onClick: e => this.openActions(e) });
    act.dataset.action = "project-actions"; act.dataset.fold = "0";
    this.search = kit.search(this.bar.end, { placeholder: t("Filter by title, number, author or label"), value: this.view.filter, onInput: s => this.setFilter(s) });
    this.search.el.dataset.group = "filter"; this.search.input.dataset.field = "filter";
    this.freshness = controls.freshness(this.bar.end, { onRefresh: () => { void this.refresh(true); } });
    this.freshness.el.dataset.fold = "1";
    this.primary = null;
    this.sub = kit.toolbar(this.headerEl, { sub: true }); this.sub.el.classList.add("orbit-projects-controls");
    this.scopeControl = kit.segmented(this.sub.start, { options: SCOPES.map(id => ({ id, label: t(id === "mine" ? "Related to me" : "Everyone") })), value: this.view.scope, label: t("Scope"), onChange: id => this.pick({ scope: id }) });
    markOptions(this.scopeControl, "scope");
    this.stateControl = kit.segmented(this.sub.start, { options: STATES.map(id => ({ id, label: id === "all" ? t("All") : parts.stateWord(id === "open" ? "Open" : "Closed") })), value: this.view.state, label: t("State"), onChange: id => this.pick({ state: id }) });
    markOptions(this.stateControl, "state");
    this.repoSlot = kit.el(this.sub.end, "span", "orbit-projects-repo op-slot");
    this.folderSlot = kit.el(this.sub.end, "span", "orbit-projects-folder op-slot");
    this.accountSlot = kit.el(this.sub.end, "span", "orbit-projects-account op-slot");
    this.bannersEl = kit.el(content, "div", "orbit-projects-banners op-col");
    this.status = statusLine(this.bannersEl);
    this.bodyEl = kit.el(content, "div", "orbit-projects-body");
    this.drawnKeys = {}; this.shownProjects = null;
  }

  teardown() {
    for (const p of this.panels.values()) p.dispose();
    this.panels.clear();
    parts.destroyAll(this, ["item", "freshness", "tabs", "scopeControl", "stateControl", "search", "sub", "bar", "switcher"]);
    this.item = null; this.publishedMemo.clear(); this.sections.clear(); this.shownMode = "";
    this.contentEl.replaceChildren();
  }

  relabel() { if (!this.closed) { this.teardown(); this.build(); this.invalidate(); } }
  invalidate() { if (!this.closed && !this.cancelDraw) this.cancelDraw = frameScheduler(this.contentEl.ownerDocument.defaultView).write(() => { this.cancelDraw = null; this.draw(); }); }

  draw() {
    this.cancelDraw?.(); this.cancelDraw = null;
    if (this.closed || !this.headerEl) return;
    if (!this.shownNow() && !this.cancelVisible) this.cancelVisible = whenVisible(this, () => { this.cancelVisible = null; this.invalidate(); });
    const mode = this.mode(), project = this.current();
    this.drawHeader(mode, project);
    this.drawBanners(mode, project);
    this.drawBody(mode, project);
    this.drawFreshness(mode);
    if (this.focusAfterDraw !== null && mode === "list") { const k = this.focusAfterDraw; this.focusAfterDraw = null; this.panels.get(this.view.tab)?.nav.focus(k); }
  }

  drawHeader(mode, project) {
    const plugin = this.plugin, projects = plugin.projects(), { tab, state, scope } = this.view;
    this.headerEl.hidden = mode === "item";
    if (projects !== this.shownProjects) {
      this.shownProjects = projects;
      this.switcher.setOptions(projects.map(i => ({ id: i.id, label: i.name, hint: i.repo, icon: i.broken ? "folder-x" : VIEW_ICON, tone: i.broken ? "red" : undefined })));
    }
    this.switcher.el.hidden = !projects.length;
    parts.onceKey(this.drawnKeys, "project", project?.id || "", null, () => this.switcher.set(project?.id ?? ""));
    parts.onceKey(this.drawnKeys, "tab", tab, null, () => this.tabs.set(tab));
    parts.onceKey(this.drawnKeys, "scope", scope, null, () => this.scopeControl.set(scope));
    parts.onceKey(this.drawnKeys, "state", state, null, () => this.stateControl.set(state));
    if (this.search.input.value !== this.view.filter && this.search.input.ownerDocument.activeElement !== this.search.input) this.search.set(this.view.filter);
    for (const id of TAB_IDS) {
      const c = project ? this.countFor(id, project) : null, txt = c === null ? "" : String(c);
      parts.onceKey(this.drawnKeys, `count:${id}`, txt, null, () => this.tabs.setCount(id, txt));
    }
    this.scopeControl.el.hidden = this.stateControl.el.hidden = tab === "published";
    const kind = !project || tab === "published" ? "" : tab === "pulls" ? "pull" : "issue";
    parts.onceKey(this.drawnKeys, "primary", `${kind}|${language()}`, null, () => {
      this.primary?.remove(); this.primary = null;
      if (!kind) return;
      this.primary = kit.button(this.bar.end, { label: kind === "pull" ? t("New pull request") : t("New issue"), icon: "plus", variant: "primary", onClick: () => this.openNew(kind) });
      this.primary.dataset.action = kind === "pull" ? "new-pull" : "new-issue";
    });
    if (project && this.drawnKeys.repoRequested !== project.repo && plugin.settings.source && this.shownNow()) {
      this.drawnKeys.repoRequested = project.repo;
      void plugin.loadRepoState(project, { background: true }).catch(() => null);
    }
    const rs = project ? plugin.repoState(project) : null;
    parts.onceKey(this.drawnKeys, "repoState", rs ? `${rs.defaultBranch}|${rs.head?.checks?.state || ""}|${rs.head?.at || ""}|${language()}` : "", this.repoSlot, () => {
      if (rs) repoHealthWidget(this.repoSlot, rs, () => this.openExternal(`${parts.webBase(plugin.settings.apiBase)}/${project.repo}`));
    });
    parts.onceKey(this.drawnKeys, "folder", project ? `${project.folder}|${project.repo}|${project.broken ? 1 : 0}|${language()}` : "", this.folderSlot, () => {
      if (!project) return;
      const chip = kit.valueChip(this.folderSlot, { icon: project.broken ? "folder-x" : "folder", value: project.folder, title: project.broken ? t("The folder does not exist.") : `${project.folder} \u2192 ${project.repo}`, onOpen: project.broken ? undefined : () => this.revealFolder(project) });
      chip.classList.add("orbit-projects-folder-badge"); chip.dataset.folder = project.folder;
    });
    const st = plugin.connection.state(), actor = plugin.actor(), cross = Boolean(st.connected && actor && st.login && lower(actor) !== lower(st.login));
    parts.onceKey(this.drawnKeys, "account", cross ? `${actor}|${st.login}|${st.source || plugin.settings.source}|${st.resolvedSource || ""}|${language()}` : "", this.accountSlot, () => {
      if (cross) controls.chip(this.accountSlot, { text: `TeamHub @${actor} · GitHub @${st.login}`, tone: "accent", title: t("Connected to GitHub as @{login} via {source}", { login: st.login, source: sourceLabelOf(st.source || plugin.settings.source, st.resolvedSource) }) }).classList.add("orbit-projects-connection-chip");
    });
  }

  countFor(tab, project) {
    if (tab === "published") return this.published?.project === project.id ? this.published.rows.length : null;
    const list = this.data().list({ repo: project.repo, kind: tab, state: this.view.state });
    if (!list.items) return null;
    if (this.view.scope === "everyone") return list.items.length;
    const viewer = this.viewer(), memo = this.countMemo.get(tab);
    if (memo && memo.items === list.items && memo.viewer === viewer) return memo.count;
    const count = list.items.reduce((n, e) => n + (parts.involves(e, viewer) ? 1 : 0), 0);
    this.countMemo.set(tab, { items: list.items, viewer, count });
    return count;
  }

  drawBanners(mode, project) {
    const plugin = this.plugin, specs = [];
    if (plugin.bindingsProblem) specs.push({ key: "bindings", tone: "error", text: t("The projects file is invalid and binds nothing: {reason}", { reason: plugin.bindingsProblem }) });
    if (project?.broken && (mode === "list" || mode === "item")) specs.push({ key: `folder:${project.folder}`, tone: "error", icon: "folder-x", text: t("The folder {folder} does not exist.", { folder: project.folder }), actions: plugin.isMaintainer() ? [{ label: t("Edit repository binding…"), action: "edit-binding", onClick: () => plugin.openBindModal({ existing: project }) }] : [] });
    if (mode === "list" || mode === "item") {
      const s = this.data().status();
      if (s.offline) specs.push({ key: "offline", tone: "warning", icon: "wifi-off", text: t("Offline: showing the saved list."), actions: [{ label: t("Retry"), icon: "rotate-cw", action: "retry", onClick: () => { void this.refresh(true); } }] });
      else if (s.blockedUntil > Date.now()) specs.push({ key: `limited:${s.blockedUntil}`, tone: "warning", icon: "gauge", text: t("GitHub's request limit is reached until {time}; showing the saved list.", { time: new Date(s.blockedUntil).toLocaleTimeString() }) });
    }
    parts.onceKey(this.drawnKeys, "banners", `${specs.map(s => `${s.key}:${s.text}`).join("\n")}|${language()}`, null, () => {
      for (const n of [...this.bannersEl.children]) if (n !== this.status.el) n.remove();
      for (const s of specs) {
        const b = controls.banner(this.bannersEl, { tone: s.tone, icon: s.icon, text: s.text, actions: s.actions || [] });
        b.el.dataset.banner = s.key.split(":")[0];
        this.bannersEl.insertBefore(b.el, this.status.el);
      }
    });
  }

  sectionFor(mode) {
    let sec = this.sections.get(mode);
    if (!sec) { sec = kit.el(this.bodyEl, "div", `orbit-projects-mode orbit-projects-mode-${mode}`); sec.dataset.mode = mode; this.sections.set(mode, sec); }
    return sec;
  }
  panelFor(tab) { return this.panels.get(tab) || (this.panels.set(tab, new ListPanel(this, tab, this.sectionFor("list"))), this.panels.get(tab)); }

  drawBody(mode, project) {
    if (mode !== this.shownMode) {
      const leaving = this.shownMode; this.shownMode = mode;
      for (const [n, sec] of this.sections) sec.hidden = n !== mode;
      if (mode === "item") this.bodyEl.scrollTop = 0;
      else if (mode === "list" && leaving === "item") this.bodyEl.scrollTop = this.listScroll || 0;
    }
    const sec = this.sectionFor(mode); sec.hidden = false;
    if (mode !== "item" && this.item) { this.item.dispose(); this.item = null; }
    if (mode === "list") this.drawList();
    else if (mode === "item") this.drawItem(sec, project);
    else if (mode === "connect") this.drawConnect(sec);
    else if (mode === "none") this.drawNone(sec);
    else this.drawIdentity(sec);
  }

  drawList() {
    const tab = this.view.tab, panel = this.panelFor(tab);
    for (const [k, other] of this.panels) other.show(k === tab);
    if (tab === "published" && this.publishedStale && this.published && this.shownNow()) { this.publishedStale = false; void panel.loadNow({ quiet: true }); }
    panel.update();
  }

  drawItem(sec, project) {
    if (!project) { this.detail = null; this.drawList(); return; }
    const n = this.detail.number;
    if (!this.item || this.item.number !== n || this.item.repo !== project.repo) {
      this.item?.dispose(); this.item = new ItemPanel(this, sec, project, n); this.item.update();
      if (this.shownNow()) void this.item.load(); else this.itemWaiting = true;
      return;
    }
    if (this.itemWaiting && this.shownNow()) { this.itemWaiting = false; void this.item.load(); }
    this.item.update();
  }

  drawConnect(sec) {
    const plugin = this.plugin, actor = plugin.actor(), github = isGitHubCom(plugin.settings.apiBase);
    parts.onceKey(this.drawnKeys, "connect", `${actor}|${plugin.settings.apiBase}|${language()}`, sec, () => {
      const box = kit.empty(sec, { icon: "plug", text: t("Connect GitHub to see this project's issues and pull requests and to review with your own account.") });
      box.classList.add("orbit-projects-connect-state");
      const actions = kit.el(box, "div", "orbit-projects-connect-actions op-wrap op-center");
      this.connectButton = null;
      if (github) {
        this.connectButton = kit.button(actions, { label: actor ? t("Connect synced account (@{actor})", { actor }) : t("Connect automatically"), variant: "primary", onClick: () => { void this.connectAutomatically(); } });
        this.connectButton.dataset.action = "connect-auto";
        kit.button(actions, { label: t("Other ways…"), variant: "quiet", onClick: () => plugin.openConnect() }).dataset.action = "connect";
      } else kit.button(actions, { label: t("Connect GitHub…"), variant: "primary", onClick: () => plugin.openConnect() }).dataset.action = "connect";
      const hint = statusLine(box); hint.el.dataset.role = "connect-hint"; this.connectHint = hint;
      if (github) void Promise.resolve(plugin.probeLocalSources()).then(p => { if (hint.el.isConnected && p?.available && hint.el.dataset.tone !== "error" && !plugin.settings.source) hint.set(actor ? t("Detected local Git/GitHub CLI credentials for @{actor} — click to enable in one step.", { actor }) : t("Detected local Git/GitHub CLI credentials on this device — click to enable in one step.")); }, () => null);
    });
  }

  drawNone(sec) {
    const plugin = this.plugin, m = plugin.isMaintainer();
    parts.onceKey(this.drawnKeys, "none", `${m ? 1 : 0}|${language()}`, sec, () => {
      if (!m) { kit.empty(sec, { icon: VIEW_ICON, text: t("No project folder is bound to a repository yet. Maintainers bind them in the Orbit Projects settings.") }); return; }
      const box = kit.empty(sec, { icon: VIEW_ICON, text: t("No project folder is bound to a repository yet. Bind a vault folder to its GitHub repository to start reviewing pull requests and tracking issues."), action: { label: t("Bind GitHub repository…"), icon: "git-branch", variant: "primary", onClick: () => plugin.openBindModal() } });
      parts.markAction(box, "bind");
      void require("./bindings").suggestBindings(this.app, plugin.projectsMap).then(list => {
        if (!box.isConnected || !list.length) return;
        const row = kit.el(box, "div", "op-wrap op-center");
        for (const s of list.slice(0, 4)) kit.button(row, { label: `${s.folder} \u2192 ${s.repo}`, size: "small", variant: "quiet", onClick: () => plugin.openBindModal({ folder: s.folder, repo: s.repo }) });
      }).catch(() => null);
    });
  }

  drawIdentity(sec) {
    const prob = this.plugin.identityProblem();
    parts.onceKey(this.drawnKeys, "identity", `${prob}|${language()}`, sec, () => {
      if (!prob) kit.empty(sec, { icon: "user-round", text: t("Waiting for Orbit Identity before connecting or publishing.") });
      else parts.markAction(kit.empty(sec, { icon: "user-round-x", text: prob, action: { label: t("Open Identity status"), icon: "user-round", onClick: () => this.plugin.openIdentityStatus() } }), "identity-status");
    });
  }

  drawFreshness(mode) {
    let next;
    if (mode === "identity") next = { state: "waiting", text: t("Waiting for Orbit Identity…") };
    else if (mode !== "list" && mode !== "item") next = { state: "fresh", at: undefined };
    else {
      const s = this.data().status(), shown = mode === "item" ? this.item?.status() : this.panels.get(this.view.tab)?.status();
      next = s.offline ? { state: "offline" } : s.blockedUntil > Date.now() ? { state: "limited", text: t("Request limit reached until {time}", { time: new Date(s.blockedUntil).toLocaleTimeString() }) } : shown?.busy ? { state: "loading" } : shown?.error ? { state: "error" } : shown?.fetchedAt ? { state: Date.now() - shown.fetchedAt > parts.STALE_AFTER_MS ? "stale" : "fresh", at: shown.fetchedAt } : { state: "fresh", at: undefined };
    }
    const key = `${next.state}|${next.at || ""}|${next.text || ""}`;
    parts.onceKey(this.drawnKeys, "freshness", key, null, () => this.freshness.set(next));
    if (mode === "item" && this.item && (this.drawnKeys.itemFreshness !== key || this.drawnKeys.itemFreshnessOf !== this.item)) {
      this.drawnKeys.itemFreshness = key; this.drawnKeys.itemFreshnessOf = this.item; this.item.freshness.set(next);
    }
  }

  onChanged(d) {
    const { reason = "", keys = [] } = d && typeof d === "object" ? d : {};
    if (this.closed || IGNORED_REASONS.has(reason)) return;
    if (this.builtLanguage !== language()) { this.relabel(); return; }
    const p = this.current();
    if (["lists", "items", "links", "repos"].includes(reason)) {
      const r = lower(p?.repo);
      if (p && keys.length && !keys.some(k => k === r || k.startsWith(`${r}|`) || k.startsWith(`${r}#`))) return;
    }
    if (!reason || reason === "lists" || reason === "published" || reason === "bindings") this.publishedStale = true;
    if (reason === "links") this.item?.forgetLinks();
    if (reason === "connection" && this.data().connected()) {
      for (const panel of this.panels.values()) if (panel.load.snapshot.phase === "error") panel.requestedKey = "";
      if (this.item?.loader.snapshot.phase === "error") this.itemWaiting = true;
    }
    this.invalidate();
  }

  onWindowFocus() {
    if (this.closed) return;
    const mode = this.mode(), shown = mode === "item" ? this.item?.status() : mode === "list" ? this.panels.get(this.view.tab)?.status() : null;
    if (shown && (!shown.fetchedAt || Date.now() - shown.fetchedAt >= REVALIDATE_AFTER_MS)) void this.revalidate({ quiet: true });
  }
  onOnline() { if (!this.closed) void this.revalidate({ quiet: true }); }

  onNoteChange(file, oldPath) {
    if (typeof file?.path === "string") this.publishedMemo.delete(file.path);
    if (typeof oldPath === "string") this.publishedMemo.delete(oldPath);
    const p = !this.closed && this.view.tab === "published" && !this.detail ? this.current() : null;
    if (!p) return;
    const hit = x => typeof x === "string" && ((x.endsWith(".md") && this.plugin.projectOf(x)?.id === p.id) || (x.endsWith(".json") && publications().isPublicationPath(x)));
    if (!hit(file?.path) && !hit(oldPath)) return;
    const win = this.contentEl.ownerDocument.defaultView;
    win.clearTimeout(this.publishedTimer);
    this.publishedTimer = win.setTimeout(() => { this.publishedTimer = null; this.publishedStale = true; this.invalidate(); }, PUBLISHED_RESCAN_DELAY_MS);
  }

  onContentClick(e) {
    const pre = e.target?.closest?.(".orbit-projects-html pre");
    if (pre && this.contentEl.contains(pre) && !e.target?.closest?.("a")) { void this.copyText(pre.textContent || "", t("Link copied.")); return; }
    const link = e.target?.closest?.("a.external-link");
    if (link && this.contentEl.contains(link)) { e.preventDefault(); this.openExternal(link.getAttribute("href")); }
  }

  onKeydown(e) {
    if (e.defaultPrevented || e.isComposing || e.metaKey || e.ctrlKey) return;
    const typing = e.target?.closest?.("input, textarea, select, [contenteditable='true'], .orbit-ui-composer");
    if (this.detail) {
      if ((e.key === "Escape" && !typing) || (e.key === "ArrowLeft" && e.altKey)) { e.preventDefault(); this.closeDetail(); }
      else if (!typing && !e.altKey && !e.shiftKey) {
        if (e.key === "c") { e.preventDefault(); this.item?.composer?.focus?.(); }
        else if (e.key === "r") { e.preventDefault(); void this.refresh(true); }
        else if (e.key === "x") { e.preventDefault(); this.openExternal(this.item?.url()); }
      }
      return;
    }
    if (typing || e.altKey || e.shiftKey) return;
    if (e.key === "/") { e.preventDefault(); this.search.input.focus(); }
    else if (e.key === "r") { e.preventDefault(); void this.refresh(true); }
    else if ("123".includes(e.key)) { e.preventDefault(); this.pick({ tab: TAB_IDS[+e.key - 1] }); }
    else if (e.key === "m" && this.view.tab !== "published") { e.preventDefault(); this.pick({ scope: this.view.scope === "mine" ? "everyone" : "mine" }); }
    else if (e.key === "j" || e.key === "k") {
      const rows = [...(this.panels.get(this.view.tab)?.rowsEl.querySelectorAll(".orbit-projects-row") || [])];
      const cur = rows.indexOf(this.contentEl.ownerDocument.activeElement?.closest?.(".orbit-projects-row"));
      const next = rows[e.key === "j" ? Math.min(rows.length - 1, cur + 1) : Math.max(0, cur - 1)];
      if (next) { e.preventDefault(); next.focus?.(); }
    }
  }

  revalidate({ quiet = false, force = false } = {}) {
    if (this.closed) return Promise.resolve(null);
    const mode = this.mode();
    return mode === "item" ? (this.item ? this.item.load({ quiet, force }) : Promise.resolve(null)) : mode === "list" ? this.panelFor(this.view.tab).loadNow({ quiet, force }) : Promise.resolve(null);
  }
  refresh(force = false) { return this.revalidate({ force: Boolean(force) }); }

  show({ project, number } = {}) {
    const changed = typeof project === "string" && Boolean(project) && project !== this.current()?.id;
    if (typeof project === "string" && project) { this.view.project = project; this.rememberProject(project); }
    if (Number.isInteger(number)) this.detail = { number };
    else if (number === null || changed) this.detail = null;
    this.invalidate();
  }
  openItem(n) { if (Number.isInteger(n)) { if (!this.detail) this.listScroll = this.bodyEl?.scrollTop || 0; this.detail = { number: n }; this.invalidate(); } }
  closeDetail() {
    const n = this.detail?.number;
    this.detail = null; this.focusAfterDraw = Number.isInteger(n) ? String(n) : null; this.invalidate();
    const p = this.panels.get(this.view.tab), at = p?.status().fetchedAt || 0;
    if (p && (!at || Date.now() - at >= REVALIDATE_AFTER_MS)) void p.loadNow({ quiet: true });
  }
  pick(patch = {}) {
    const next = { ...this.view };
    if (typeof patch.project === "string" && patch.project) next.project = patch.project;
    if (patch.tab) next.tab = valid(TAB_IDS, patch.tab, next.tab);
    if (patch.state) next.state = valid(STATES, patch.state, next.state);
    if (patch.scope) next.scope = valid(SCOPES, patch.scope, next.scope);
    const changed = next.project !== (this.current()?.id || "");
    Object.assign(this.view, next);
    if (changed) { this.rememberProject(next.project); this.detail = null; this.publishedStale = true; }
    this.app.workspace.requestSaveLayout?.();
    this.invalidate();
  }
  setFilter(text, { input = false } = {}) { this.view.filter = String(text ?? ""); if (input) this.search.set(this.view.filter); this.invalidate(); }

  connectAutomatically() {
    if (this.connecting) return this.connecting;
    const hint = this.connectHint, plugin = this.plugin;
    const work = async () => {
      hint?.set(t("Checking with GitHub…"));
      try { await plugin.connect({ source: "auto" }); hint?.clear(); }
      catch (e) { hint?.set(e?.message || t("GitHub could not be reached."), { tone: "error" }); if (e?.code === "actor-mismatch") plugin.openConnect(); }
    };
    return (this.connecting = runBusy(this.connectButton?.isConnected ? this.connectButton : null, work, { deadlineMs: CONNECT_DEADLINE_MS }).catch(e => { hint?.set(e?.message || t("GitHub could not be reached."), { tone: "error" }); }).finally(() => { this.connecting = null; }));
  }

  createTask(e) { const p = this.current(); return p && e ? this.plugin.run(() => this.plugin.createTask(p, e)) : Promise.resolve(null); }
  copyText(text, done) { return parts.copyText(this.contentEl.ownerDocument.defaultView, text).then(ok => { if (!this.closed) this.status.set(ok ? done : t("The link could not be copied."), { tone: ok ? "success" : "error", clearAfterMs: STATUS_CLEAR_MS }); return ok; }); }
  copyLink(url) { return url ? this.copyText(url, t("Link copied.")) : Promise.resolve(false); }
  openExternal(href) { return parts.openExternal(this.contentEl.ownerDocument.defaultView, href); }
  openNote(file) { if (file instanceof TFile) void this.app.workspace.getLeaf(false)?.openFile(file); }
  openNew(kind) { const p = this.current(); if (p) this.openExternal(`${parts.webBase(this.plugin.settings.apiBase)}/${p.repo}/${kind === "pull" ? "compare" : "issues/new"}`); }
  revealFolder(p) { const f = this.app.vault.getAbstractFileByPath(p.folder), ex = this.app.workspace.getLeavesOfType("file-explorer")[0]; if (f && typeof ex?.view?.revealInFolder === "function") { ex.view.revealInFolder(f); void this.app.workspace.revealLeaf(ex); } }

  openActions(event) {
    const plugin = this.plugin, p = this.current(), url = p ? `${parts.webBase(plugin.settings.apiBase)}/${p.repo}` : "";
    const items = [];
    if (p) { items.push([t("Open on GitHub"), "external-link", () => this.openExternal(url)], [t("Copy repository link"), "link", () => { void this.copyLink(url); }]); if (!p.broken) items.push([t("Show the project folder"), "folder", () => this.revealFolder(p)]); }
    items.push([t("Connect GitHub…"), "plug", () => plugin.openConnect()]);
    if (plugin.isMaintainer()) { items.push("-"); if (p) items.push([t("Edit repository binding…"), "git-branch", () => plugin.openBindModal({ existing: p })]); items.push([t("Bind GitHub repository…"), "git-branch", () => plugin.openBindModal()]); }
    parts.popupMenu(event, items);
  }

  async loadPublished(project) {
    const folder = this.app.vault.getAbstractFileByPath(project.folder), files = [];
    if (folder instanceof TFolder) Vault.recurseChildren(folder, f => { if (f instanceof TFile && f.extension === "md") files.push(f); });
    const open = new Set((this.data().list({ repo: project.repo, kind: "pulls", state: "open" }).items || []).map(p => p.number));
    const repoLow = project.repo.toLowerCase(), rows = [], seenPaths = new Set();
    let records = new Map();
    try { records = await publications().latestPublications(this.plugin); } catch { records = new Map(); }
    for (const file of files) {
      const rec = records.get(file.path) || null, rawProp = rec ? `record:${rec.id}` : this.plugin.frontmatterOf(file)?.[PROPERTY];
      if (!rawProp || typeof rawProp !== "string") continue;
      const st = file.stat, hasStat = Boolean(st && Number.isFinite(st.mtime) && Number.isFinite(st.size)), prev = this.publishedMemo.get(file.path);
      if (hasStat && prev?.hasStat && prev.mtime === st.mtime && prev.size === st.size && prev.rawProp === rawProp) {
        if (prev.info) { seenPaths.add(file.path); rows.push({ file, info: prev.info, changed: prev.changed, open: prev.repoLow === repoLow && open.has(prev.info.pr) }); }
        continue;
      }
      const info = prev?.rawProp === rawProp ? prev.info : rec ? publications().publicationInfo(rec) : parsePublished(rawProp);
      if (!info) { if (hasStat) this.publishedMemo.set(file.path, { hasStat: true, mtime: st.mtime, size: st.size, raw: null, rawProp, info: null, repoLow: "", publishedHash: "", changed: false }); continue; }
      seenPaths.add(file.path);
      const infoRepoLow = info.repo.toLowerCase();
      let changed = true;
      try {
        const raw = await this.app.vault.cachedRead(file);
        if (!hasStat && prev && !prev.hasStat && prev.raw === raw && prev.publishedHash === info.hash) changed = prev.changed;
        else { changed = textHash(prepare(raw).text) !== info.hash; this.publishedMemo.set(file.path, { hasStat, mtime: hasStat ? st.mtime : 0, size: hasStat ? st.size : 0, raw: hasStat ? null : raw, rawProp, info, repoLow: infoRepoLow, publishedHash: info.hash, changed }); }
      } catch { changed = true; }
      rows.push({ file, info, changed, open: infoRepoLow === repoLow && open.has(info.pr) });
    }
    for (const p of [...this.publishedMemo.keys()]) if (!seenPaths.has(p) && this.plugin.projectOf(p)?.id === project.id) this.publishedMemo.delete(p);
    rows.sort((a, b) => Number(b.changed) - Number(a.changed) || PATH_COLLATOR.compare(a.file.path, b.file.path));
    this.published = { project: project.id, rows, at: Date.now() };
  }
}

module.exports = { VIEW_TYPE, VIEW_ICON, VIEW_PREFS_STORAGE_PREFIX, VIEW_PREFS_VERSION, LIST_POLL_INTERVAL_MS, PUBLISHED_RESCAN_DELAY_MS, ProjectsView };
