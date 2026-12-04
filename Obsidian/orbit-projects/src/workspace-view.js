"use strict";

const { ItemView, TFile, TFolder, Vault, Menu } = require("obsidian");
const { t, language } = require("../../orbit-core/runtime/i18n");
const kit = require("../../orbit-core/collab/ui-kit");
const controls = require("../../orbit-core/ui/controls");
const { statusLine, runBusy } = require("../../orbit-core/ui/loading");
const { frameScheduler } = require("../../orbit-core/runtime/frame");
const { leafVisible, whenVisible, pollWhileVisible } = require("../../orbit-core/runtime/visibility");
const { parsePublished, prepare, textHash, PROPERTY } = require("./publish");
const publications = () => require("./publications");
const { isGitHubCom } = require("./github");
const { sourceLabelOf } = require("./settings");
const { VIEW_TYPE, VIEW_ICON, VIEW_PREFS_STORAGE_PREFIX, VIEW_PREFS_VERSION, viewPrefsKey, storedViewProject } = require("./view-type");
const parts = require("./view-parts");
const { ListPanel, REVALIDATE_AFTER_MS } = require("./list-view");
const { ItemPanel } = require("./detail-view");

const LIST_POLL_INTERVAL_MS = 60 * 1000;
const PUBLISHED_RESCAN_DELAY_MS = 120;
const STATUS_CLEAR_MS = 3000;
const CONNECT_DEADLINE_MS = 60 * 1000;
const TABS = Object.freeze([
  Object.freeze({ id: "pulls", label: "Pull requests", icon: "git-pull-request" }),
  Object.freeze({ id: "issues", label: "Issues", icon: "circle-dot" }),
  Object.freeze({ id: "published", label: "Published", icon: "upload" }),
]);
const TAB_IDS = Object.freeze(TABS.map(tab => tab.id));
const STATES = Object.freeze(["open", "closed", "all"]);
const SCOPES = Object.freeze(["mine", "everyone"]);
const IGNORED_REASONS = new Set(["cards", "inbox"]);
const PATH_COLLATOR = { compare: (a, b) => (PATH_COLLATOR.collator ||= new Intl.Collator()).compare(a, b) };

const valid = (list, value, fallback) => (list.includes(value) ? value : fallback);
const lower = value => String(value || "").toLowerCase();

function markOptions(control, hook) {
  control.el.dataset.group = hook;
  for (const option of control.el.children) if (option.dataset.id) option.dataset[hook] = option.dataset.id;
}

class ProjectsView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    this.view = { project: "", tab: "pulls", state: "open", scope: "mine", filter: "" };
    this.detail = null;
    this.published = null;
    this.publishedMemo = new Map();
    this.publishedStale = true;
    this.panels = new Map();
    this.sections = new Map();
    this.loadedKeys = new Set();
    this.countMemo = new Map();
    this.item = null;
    this.shownMode = "";
    this.drawnKeys = {};
    this.closed = true;
    this.cancelDraw = null;
    this.cancelVisible = null;
    this.focusAfterDraw = null;
  }

  getViewType() { return VIEW_TYPE; }
  getDisplayText() { return t("Projects"); }
  getIcon() { return VIEW_ICON; }
  getState() { return { ...super.getState?.(), project: this.view.project, tab: this.view.tab, state: this.view.state, scope: this.view.scope }; }
  async setState(state, result) {
    if (state && typeof state === "object") {
      if (typeof state.project === "string") this.view.project = state.project;
      this.view.tab = valid(TAB_IDS, state.tab, this.view.tab);
      this.view.state = valid(STATES, state.state, this.view.state);
      this.view.scope = valid(SCOPES, state.scope, this.view.scope);
    }
    await super.setState?.(state, result);
    this.invalidate();
  }

  onOpen() {
    this.closed = false;
    this.build();
    this.registerEvent(this.app.workspace.on("orbit-projects:changed", detail => this.onChanged(detail)));
    for (const name of ["create", "modify", "delete"]) this.registerEvent(this.app.vault.on(name, file => this.onNoteChange(file)));
    this.registerEvent(this.app.vault.on("rename", (file, oldPath) => this.onNoteChange(file, oldPath)));
    this.registerEvent(this.app.metadataCache.on("changed", file => this.onNoteChange(file)));
    const win = this.contentEl.ownerDocument.defaultView;
    this.listen(win, "focus", () => this.onWindowFocus());
    this.listen(win, "online", () => this.onOnline());
    this.listen(this.contentEl, "click", event => this.onContentClick(event));
    this.listen(this.contentEl, "keydown", event => this.onKeydown(event));
    this.draw();
    this.stopPolling = pollWhileVisible(() => this.revalidate({ quiet: true }), { intervalMs: LIST_POLL_INTERVAL_MS, view: this });
    if (this.plugin.shouldAutoConnectOnOpen()) void this.connectAutomatically();
  }

  onClose() {
    this.closed = true;
    this.cancelDraw?.();
    this.cancelDraw = null;
    this.cancelVisible?.();
    this.cancelVisible = null;
    this.stopPolling?.();
    this.stopPolling = null;
    this.contentEl.ownerDocument.defaultView?.clearTimeout(this.publishedTimer);
    for (const off of this.listeners || []) off();
    this.listeners = [];
    this.teardown();
    return Promise.resolve();
  }

  listen(target, type, handler) {
    if (!target?.addEventListener) return;
    target.addEventListener(type, handler);
    (this.listeners ||= []).push(() => target.removeEventListener(type, handler));
  }

  data() { return this.plugin.data; }

  viewer() { return this.plugin.connection.state().login || this.plugin.actor(); }

  shownNow() { return !this.closed && leafVisible(this); }

  current() {
    const plugin = this.plugin;
    return plugin.project(this.view.project) || plugin.project(this.lastProject()) || plugin.project(plugin.settings.lastProject) || plugin.projects()[0] || null;
  }

  mode() {
    const plugin = this.plugin;
    if (plugin.identityPending()) return "identity";
    if (!plugin.hasProjects()) return "none";
    if (!plugin.settings.source) return "connect";
    return this.detail ? "item" : "list";
  }

  prefsKey() { return viewPrefsKey(this.plugin.actor()); }

  lastProject() { return storedViewProject(this.app, this.plugin.actor()); }

  rememberProject(id) {
    if (!id || id === this.lastProject()) return;
    try { this.app.saveLocalStorage?.(this.prefsKey(), JSON.stringify({ v: VIEW_PREFS_VERSION, project: id })); }
    catch (error) { this.plugin.logger?.warn?.("projects.view-prefs-failed", { code: error?.code || error?.name || "error" }); }
  }

  build() {
    const content = this.contentEl;
    this.builtLanguage = language();
    content.classList.add("orbit-projects-view");
    this.headerEl = kit.el(content, "div", "orbit-projects-header");
    this.bar = kit.toolbar(this.headerEl);
    this.bar.el.classList.add("orbit-projects-bar");
    this.switcher = controls.menuButton(this.bar.start, { label: t("Project"), icon: VIEW_ICON, quiet: true, field: "project", options: [], onChange: id => this.pick({ project: id }) });
    this.tabs = kit.segmented(this.bar.start, { options: TABS.map(tab => ({ id: tab.id, label: t(tab.label), icon: tab.icon })), value: this.view.tab, label: t("Lists"), onChange: id => this.pick({ tab: id }) });
    markOptions(this.tabs, "tab");
    this.search = kit.search(this.bar.end, { placeholder: t("Filter by title, number, author or label"), value: this.view.filter, onInput: text => this.setFilter(text) });
    this.search.el.dataset.group = "filter";
    this.search.input.dataset.field = "filter";
    this.freshness = controls.freshness(this.bar.end, { onRefresh: () => { void this.refresh(true); } });
    this.freshness.el.dataset.fold = "1";
    const actions = kit.iconButton(this.bar.end, { icon: "more-vertical", label: t("Project actions"), onClick: event => this.openActions(event) });
    actions.dataset.action = "project-actions";
    actions.dataset.fold = "0";
    this.primary = null;
    this.sub = kit.toolbar(this.headerEl, { sub: true });
    this.sub.el.classList.add("orbit-projects-controls");
    this.scopeControl = kit.segmented(this.sub.start, { options: SCOPES.map(id => ({ id, label: t(id === "mine" ? "Related to me" : "Everyone") })), value: this.view.scope, label: t("Scope"), onChange: id => this.pick({ scope: id }) });
    markOptions(this.scopeControl, "scope");
    this.stateControl = kit.segmented(this.sub.start, {
      options: STATES.map(id => ({ id, label: id === "all" ? t("All") : parts.stateWord(id === "open" ? "Open" : "Closed") })),
      value: this.view.state, label: t("State"), onChange: id => this.pick({ state: id }),
    });
    markOptions(this.stateControl, "state");
    this.repoSlot = kit.el(this.sub.end, "span", "orbit-projects-repo");
    this.folderSlot = kit.el(this.sub.end, "span", "orbit-projects-folder");
    this.accountSlot = kit.el(this.sub.end, "span", "orbit-projects-account");
    this.bannersEl = kit.el(content, "div", "orbit-projects-banners");
    this.status = statusLine(this.bannersEl);
    this.bodyEl = kit.el(content, "div", "orbit-projects-body");
    this.drawnKeys = {};
    this.shownProjects = null;
  }

  teardown() {
    for (const panel of this.panels.values()) panel.dispose();
    this.panels.clear();
    this.item?.dispose();
    this.item = null;
    this.freshness?.destroy();
    this.tabs?.destroy?.();
    this.scopeControl?.destroy?.();
    this.stateControl?.destroy?.();
    this.bar?.destroy?.();
    this.switcher?.destroy?.();
    this.sections.clear();
    this.shownMode = "";
    this.contentEl.replaceChildren();
  }

  relabel() {
    if (this.closed) return;
    this.teardown();
    this.build();
    this.invalidate();
  }

  invalidate() {
    if (this.closed || this.cancelDraw) return;
    const win = this.contentEl.ownerDocument.defaultView;
    this.cancelDraw = frameScheduler(win).write(() => {
      this.cancelDraw = null;
      this.draw();
    });
  }

  waitUntilShown() {
    if (this.cancelVisible || this.closed) return;
    this.cancelVisible = whenVisible(this, () => {
      this.cancelVisible = null;
      this.invalidate();
    });
  }

  draw() {
    this.cancelDraw?.();
    this.cancelDraw = null;
    if (this.closed || !this.headerEl) return;
    if (!this.shownNow()) this.waitUntilShown();
    const mode = this.mode(), project = this.current();
    this.drawHeader(mode, project);
    this.drawBanners(mode, project);
    this.drawBody(mode, project);
    this.drawFreshness(mode);
    if (this.focusAfterDraw !== null && mode === "list") {
      const key = this.focusAfterDraw;
      this.focusAfterDraw = null;
      this.panels.get(this.view.tab)?.nav.focus(key);
    }
  }

  drawHeader(mode, project) {
    const plugin = this.plugin, projects = plugin.projects();
    this.headerEl.hidden = mode === "item";
    if (projects !== this.shownProjects) {
      this.shownProjects = projects;
      this.switcher.setOptions(projects.map(item => ({ id: item.id, label: item.name, hint: item.repo, icon: item.broken ? "folder-x" : VIEW_ICON, tone: item.broken ? "red" : undefined })));
    }
    this.switcher.el.hidden = !projects.length;
    if (this.drawnKeys.project !== (project?.id || "")) {
      this.drawnKeys.project = project?.id || "";
      this.switcher.set(project?.id ?? "");
    }
    const { tab, state, scope } = this.view;
    if (this.drawnKeys.tab !== tab) { this.drawnKeys.tab = tab; this.tabs.set(tab); }
    if (this.drawnKeys.scope !== scope) { this.drawnKeys.scope = scope; this.scopeControl.set(scope); }
    if (this.drawnKeys.state !== state) { this.drawnKeys.state = state; this.stateControl.set(state); }
    if (this.search.input.value !== this.view.filter && this.search.input.ownerDocument.activeElement !== this.search.input) this.search.set(this.view.filter);
    for (const id of TAB_IDS) {
      const count = project ? this.countFor(id, project) : null;
      const text = count === null ? "" : String(count);
      if (this.drawnKeys[`count:${id}`] === text) continue;
      this.drawnKeys[`count:${id}`] = text;
      this.tabs.setCount(id, text);
    }
    const published = tab === "published";
    this.scopeControl.el.hidden = published;
    this.stateControl.el.hidden = published;
    this.drawPrimary(tab, project);
    this.drawRepoState(project);
    this.drawFolder(project);
    this.drawAccount();
  }

  drawPrimary(tab, project) {
    const kind = !project || tab === "published" ? "" : tab === "pulls" ? "pull" : "issue";
    const key = `${kind}|${language()}`;
    if (this.drawnKeys.primary === key) return;
    this.drawnKeys.primary = key;
    this.primary?.remove();
    this.primary = null;
    if (!kind) return;
    this.primary = kit.button(this.bar.end, { label: kind === "pull" ? t("New pull request") : t("New issue"), icon: "plus", variant: "primary", onClick: () => this.openNew(kind) });
    this.primary.dataset.action = kind === "pull" ? "new-pull" : "new-issue";
  }

  drawRepoState(project) {
    const plugin = this.plugin;
    if (project && this.drawnKeys.repoRequested !== project.repo && plugin.settings.source && this.shownNow()) {
      this.drawnKeys.repoRequested = project.repo;
      void plugin.loadRepoState(project, { background: true }).catch(() => null);
    }
    const state = project ? plugin.repoState(project) : null;
    const checks = state?.head?.checks || null;
    const key = state ? `${state.defaultBranch}|${checks?.state || ""}|${state.head?.at || ""}|${language()}` : "";
    if (this.drawnKeys.repoState === key) return;
    this.drawnKeys.repoState = key;
    this.repoSlot.replaceChildren();
    if (!state) return;
    const mark = parts.checksKindOf(checks);
    const tone = { success: "success", failure: "error", pending: "warning" }[checks?.state] || "muted";
    const words = [state.defaultBranch, mark?.label, state.head?.at ? t("updated {time}", { time: kit.relativeTime(Date.parse(state.head.at)) }) : ""].filter(Boolean);
    const node = controls.inlineMark(this.repoSlot, { icon: mark?.icon || "git-branch", text: state.defaultBranch, tone, label: words.join(" · ") });
    node.title = words.join(" · ");
    node.dataset.checks = checks?.state || "";
  }

  countFor(tab, project) {
    if (tab === "published") return this.published?.project === project.id ? this.published.rows.length : null;
    const list = this.data().list({ repo: project.repo, kind: tab, state: this.view.state });
    if (!list.items) return null;
    if (this.view.scope === "everyone") return list.items.length;
    const viewer = this.viewer();
    const memo = this.countMemo.get(tab);
    if (memo && memo.items === list.items && memo.viewer === viewer) return memo.count;
    let count = 0;
    for (const entity of list.items) if (parts.involves(entity, viewer)) count++;
    this.countMemo.set(tab, { items: list.items, viewer, count });
    return count;
  }

  drawFolder(project) {
    const key = project ? `${project.folder}|${project.repo}|${project.broken ? 1 : 0}|${language()}` : "";
    if (this.drawnKeys.folder === key) return;
    this.drawnKeys.folder = key;
    this.folderSlot.replaceChildren();
    if (!project) return;
    const chip = kit.valueChip(this.folderSlot, {
      icon: project.broken ? "folder-x" : "folder",
      value: project.folder,
      title: project.broken ? t("The folder does not exist.") : `${project.folder} → ${project.repo}`,
      onOpen: project.broken ? undefined : () => this.revealFolder(project),
    });
    chip.classList.add("orbit-projects-folder-badge");
    chip.dataset.folder = project.folder;
  }

  drawAccount() {
    const plugin = this.plugin, state = plugin.connection.state(), actor = plugin.actor();
    const cross = Boolean(state.connected && actor && state.login && lower(actor) !== lower(state.login));
    const key = cross ? `${actor}|${state.login}|${state.source || plugin.settings.source}|${state.resolvedSource || ""}|${language()}` : "";
    if (this.drawnKeys.account === key) return;
    this.drawnKeys.account = key;
    this.accountSlot.replaceChildren();
    if (!cross) return;
    const chip = controls.chip(this.accountSlot, {
      text: `TeamHub @${actor} · GitHub @${state.login}`,
      tone: "accent",
      title: t("Connected to GitHub as @{login} via {source}", { login: state.login, source: sourceLabelOf(state.source || plugin.settings.source, state.resolvedSource) }),
    });
    chip.classList.add("orbit-projects-connection-chip");
  }

  drawBanners(mode, project) {
    const plugin = this.plugin, specs = [];
    if (plugin.bindingsProblem) specs.push({ key: "bindings", tone: "error", text: t("The projects file is invalid and binds nothing: {reason}", { reason: plugin.bindingsProblem }) });
    if (project?.broken && (mode === "list" || mode === "item")) {
      const actions = plugin.isMaintainer() ? [{ label: t("Edit repository binding…"), action: "edit-binding", onClick: () => plugin.openBindModal({ existing: project }) }] : [];
      specs.push({ key: `folder:${project.folder}`, tone: "error", icon: "folder-x", text: t("The folder {folder} does not exist.", { folder: project.folder }), actions });
    }
    if (mode === "list" || mode === "item") {
      const status = this.data().status();
      if (status.offline) specs.push({ key: "offline", tone: "warning", icon: "wifi-off", text: t("Offline: showing the saved list."), actions: [{ label: t("Retry"), icon: "rotate-cw", action: "retry", onClick: () => { void this.refresh(true); } }] });
      else if (status.blockedUntil > Date.now()) {
        const time = new Date(status.blockedUntil).toLocaleTimeString();
        specs.push({ key: `limited:${status.blockedUntil}`, tone: "warning", icon: "gauge", text: t("GitHub's request limit is reached until {time}; showing the saved list.", { time }) });
      }
    }
    const key = `${specs.map(spec => `${spec.key}:${spec.text}`).join("\n")}|${language()}`;
    if (this.drawnKeys.banners === key) return;
    this.drawnKeys.banners = key;
    for (const node of [...this.bannersEl.children]) if (node !== this.status.el) node.remove();
    for (const spec of specs) {
      const banner = controls.banner(this.bannersEl, { tone: spec.tone, icon: spec.icon, text: spec.text, actions: spec.actions || [] });
      banner.el.dataset.banner = spec.key.split(":")[0];
      this.bannersEl.insertBefore(banner.el, this.status.el);
    }
  }

  sectionFor(mode) {
    let section = this.sections.get(mode);
    if (!section) {
      section = kit.el(this.bodyEl, "div", `orbit-projects-mode orbit-projects-mode-${mode}`);
      section.dataset.mode = mode;
      this.sections.set(mode, section);
    }
    return section;
  }

  panelFor(tab) {
    let panel = this.panels.get(tab);
    if (!panel) {
      panel = new ListPanel(this, tab, this.sectionFor("list"));
      this.panels.set(tab, panel);
    }
    return panel;
  }

  drawBody(mode, project) {
    if (mode !== this.shownMode) {
      const leaving = this.shownMode;
      this.shownMode = mode;
      for (const [name, section] of this.sections) section.hidden = name !== mode;
      if (mode === "item") this.bodyEl.scrollTop = 0;
      else if (mode === "list" && leaving === "item") this.bodyEl.scrollTop = this.listScroll || 0;
    }
    const section = this.sectionFor(mode);
    section.hidden = false;
    if (mode !== "item" && this.item) {
      this.item.dispose();
      this.item = null;
    }
    if (mode === "list") this.drawList();
    else if (mode === "item") this.drawItem(section, project);
    else if (mode === "connect") this.drawConnect(section);
    else if (mode === "none") this.drawNone(section);
    else this.drawIdentity(section);
  }

  drawList() {
    const tab = this.view.tab, panel = this.panelFor(tab);
    for (const [kind, other] of this.panels) other.show(kind === tab);
    if (tab === "published" && this.publishedStale && this.published && this.shownNow()) {
      this.publishedStale = false;
      void panel.loadNow({ quiet: true });
    }
    panel.update();
  }

  drawItem(section, project) {
    const number = this.detail.number;
    if (!this.item || this.item.number !== number || this.item.repo !== project.repo) {
      this.item?.dispose();
      this.item = new ItemPanel(this, section, project, number);
      this.item.update();
      if (this.shownNow()) void this.item.load();
      else this.itemWaiting = true;
      return;
    }
    if (this.itemWaiting && this.shownNow()) {
      this.itemWaiting = false;
      void this.item.load();
    }
    this.item.update();
  }

  drawConnect(section) {
    const plugin = this.plugin, actor = plugin.actor(), github = isGitHubCom(plugin.settings.apiBase);
    const key = `${actor}|${plugin.settings.apiBase}|${language()}`;
    if (this.drawnKeys.connect === key) return;
    this.drawnKeys.connect = key;
    section.replaceChildren();
    const box = kit.empty(section, { icon: "plug", text: t("Connect GitHub to see this project's issues and pull requests and to review with your own account.") });
    box.classList.add("orbit-projects-connect-state");
    const actions = kit.el(box, "div", "orbit-projects-connect-actions");
    this.connectButton = null;
    if (github) {
      this.connectButton = kit.button(actions, { label: actor ? t("Connect synced account (@{actor})", { actor }) : t("Connect automatically"), variant: "primary", onClick: () => { void this.connectAutomatically(); } });
      this.connectButton.dataset.action = "connect-auto";
      kit.button(actions, { label: t("Other ways…"), variant: "quiet", onClick: () => plugin.openConnect() }).dataset.action = "connect";
    } else {
      kit.button(actions, { label: t("Connect GitHub…"), variant: "primary", onClick: () => plugin.openConnect() }).dataset.action = "connect";
    }
    const hint = statusLine(box);
    hint.el.dataset.role = "connect-hint";
    this.connectHint = hint;
    if (!github) return;
    void Promise.resolve(plugin.probeLocalSources()).then(probe => {
      if (!hint.el.isConnected || !probe?.available || hint.el.dataset.tone === "error" || plugin.settings.source) return;
      hint.set(actor ? t("Detected local Git/GitHub CLI credentials for @{actor} — click to enable in one step.", { actor }) : t("Detected local Git/GitHub CLI credentials on this device — click to enable in one step."));
    }, () => null);
  }

  drawNone(section) {
    const plugin = this.plugin, maintainer = plugin.isMaintainer();
    const key = `${maintainer ? 1 : 0}|${language()}`;
    if (this.drawnKeys.none === key) return;
    this.drawnKeys.none = key;
    section.replaceChildren();
    if (!maintainer) {
      kit.empty(section, { icon: VIEW_ICON, text: t("No project folder is bound to a repository yet. Maintainers bind them in the Orbit Projects settings.") });
      return;
    }
    const box = kit.empty(section, {
      icon: VIEW_ICON,
      text: t("No project folder is bound to a repository yet. Bind a vault folder to its GitHub repository to start reviewing pull requests and tracking issues."),
      action: { label: t("Bind GitHub repository…"), icon: "git-branch", variant: "primary", onClick: () => plugin.openBindModal() },
    });
    const bind = box.querySelector("button");
    if (bind) bind.dataset.action = "bind";
  }

  drawIdentity(section) {
    const problem = this.plugin.identityProblem();
    const key = `${problem}|${language()}`;
    if (this.drawnKeys.identity === key) return;
    this.drawnKeys.identity = key;
    section.replaceChildren();
    if (!problem) {
      kit.empty(section, { icon: "user-round", text: t("Waiting for Orbit Identity before connecting or publishing.") });
      return;
    }
    const box = kit.empty(section, { icon: "user-round-x", text: problem, action: { label: t("Open Identity status"), icon: "user-round", onClick: () => this.plugin.openIdentityStatus() } });
    const open = box.querySelector("button");
    if (open) open.dataset.action = "identity-status";
  }

  drawFreshness(mode) {
    let next;
    if (mode === "identity") next = { state: "waiting", text: t("Waiting for Orbit Identity…") };
    else if (mode !== "list" && mode !== "item") next = { state: "fresh", at: undefined };
    else {
      const status = this.data().status();
      const shown = mode === "item" ? this.item?.status() : this.panels.get(this.view.tab)?.status();
      if (status.offline) next = { state: "offline" };
      else if (status.blockedUntil > Date.now()) next = { state: "limited", text: t("Request limit reached until {time}", { time: new Date(status.blockedUntil).toLocaleTimeString() }) };
      else if (shown?.busy) next = { state: "loading" };
      else if (shown?.error) next = { state: "error" };
      else if (shown?.fetchedAt) next = { state: Date.now() - shown.fetchedAt > parts.STALE_AFTER_MS ? "stale" : "fresh", at: shown.fetchedAt };
      else next = { state: "fresh", at: undefined };
    }
    const key = `${next.state}|${next.at || ""}|${next.text || ""}`;
    if (this.drawnKeys.freshness !== key) {
      this.drawnKeys.freshness = key;
      this.freshness.set(next);
    }
    if (mode !== "item" || !this.item || (this.drawnKeys.itemFreshness === key && this.drawnKeys.itemFreshnessOf === this.item)) return;
    this.drawnKeys.itemFreshness = key;
    this.drawnKeys.itemFreshnessOf = this.item;
    this.item.freshness.set(next);
  }

  onChanged(detail) {
    const { reason = "", keys = [] } = detail && typeof detail === "object" ? detail : {};
    if (this.closed || IGNORED_REASONS.has(reason)) return;
    if (this.builtLanguage !== language()) {
      this.relabel();
      return;
    }
    const project = this.current();
    if (reason === "lists" || reason === "items" || reason === "links" || reason === "repos") {
      const repo = lower(project?.repo);
      const touches = !project || !keys.length || keys.some(key => key === repo || key.startsWith(`${repo}|`) || key.startsWith(`${repo}#`));
      if (!touches) return;
    }
    if (!reason || reason === "lists" || reason === "published" || reason === "bindings") this.publishedStale = true;
    if (reason === "links") this.item?.forgetLinks();
    if (reason === "connection" && this.data().connected()) this.retryFailedLoads();
    this.invalidate();
  }

  retryFailedLoads() {
    for (const panel of this.panels.values()) if (panel.load.snapshot.phase === "error") panel.requestedKey = "";
    if (this.item?.loader.snapshot.phase === "error") this.itemWaiting = true;
  }

  onWindowFocus() {
    if (this.closed) return;
    const mode = this.mode();
    const shown = mode === "item" ? this.item?.status() : mode === "list" ? this.panels.get(this.view.tab)?.status() : null;
    if (!shown || (shown.fetchedAt && Date.now() - shown.fetchedAt < REVALIDATE_AFTER_MS)) return;
    void this.revalidate({ quiet: true });
  }

  onOnline() {
    if (!this.closed) void this.revalidate({ quiet: true });
  }

  onNoteChange(file, oldPath) {
    if (typeof file?.path === "string") this.publishedMemo.delete(file.path);
    if (typeof oldPath === "string") this.publishedMemo.delete(oldPath);
    if (this.closed || this.view.tab !== "published" || this.detail) return;
    const project = this.current();
    if (!project) return;
    const inProject = path => typeof path === "string" && path.endsWith(".md") && this.plugin.projectOf(path)?.id === project.id;
    const record = path => typeof path === "string" && path.endsWith(".json") && publications().isPublicationPath(path);
    if (!inProject(file?.path) && !inProject(oldPath) && !record(file?.path) && !record(oldPath)) return;
    const win = this.contentEl.ownerDocument.defaultView;
    win.clearTimeout(this.publishedTimer);
    this.publishedTimer = win.setTimeout(() => {
      this.publishedTimer = null;
      this.publishedStale = true;
      this.invalidate();
    }, PUBLISHED_RESCAN_DELAY_MS);
  }

  onContentClick(event) {
    const link = event.target?.closest?.("a.external-link");
    if (!link || !this.contentEl.contains(link)) return;
    event.preventDefault();
    this.openExternal(link.getAttribute("href"));
  }

  onKeydown(event) {
    if (event.defaultPrevented || event.isComposing || event.metaKey || event.ctrlKey) return;
    const typing = event.target?.closest?.("input, textarea, select, [contenteditable='true'], .orbit-ui-composer");
    if (this.detail) {
      if ((event.key === "Escape" && !typing) || (event.key === "ArrowLeft" && event.altKey)) {
        event.preventDefault();
        this.closeDetail();
      }
      return;
    }
    if (typing || event.altKey || event.shiftKey) return;
    if (event.key === "/") {
      event.preventDefault();
      this.search.input.focus();
    } else if (event.key === "r") {
      event.preventDefault();
      void this.refresh(true);
    }
  }

  revalidate({ quiet = false, force = false } = {}) {
    if (this.closed) return Promise.resolve(null);
    const mode = this.mode();
    if (mode === "item") return this.item ? this.item.load({ quiet, force }) : Promise.resolve(null);
    if (mode !== "list") return Promise.resolve(null);
    return this.panelFor(this.view.tab).loadNow({ quiet, force });
  }

  refresh(force = false) {
    return this.revalidate({ force: Boolean(force) });
  }

  show({ project, number } = {}) {
    const changedProject = typeof project === "string" && Boolean(project) && project !== this.current()?.id;
    if (typeof project === "string" && project) {
      this.view.project = project;
      this.rememberProject(project);
    }
    if (Number.isInteger(number)) this.detail = { number };
    else if (number === null || changedProject) this.detail = null;
    this.invalidate();
  }

  openItem(number) {
    if (!Number.isInteger(number)) return;
    if (!this.detail) this.listScroll = this.bodyEl?.scrollTop || 0;
    this.detail = { number };
    this.invalidate();
  }

  closeDetail() {
    const number = this.detail?.number;
    this.detail = null;
    this.focusAfterDraw = Number.isInteger(number) ? String(number) : null;
    this.invalidate();
    const panel = this.panels.get(this.view.tab);
    const fetchedAt = panel?.status().fetchedAt || 0;
    if (panel && (!fetchedAt || Date.now() - fetchedAt >= REVALIDATE_AFTER_MS)) void panel.loadNow({ quiet: true });
  }

  pick(patch = {}) {
    const next = { ...this.view };
    if (typeof patch.project === "string" && patch.project) next.project = patch.project;
    if (patch.tab) next.tab = valid(TAB_IDS, patch.tab, next.tab);
    if (patch.state) next.state = valid(STATES, patch.state, next.state);
    if (patch.scope) next.scope = valid(SCOPES, patch.scope, next.scope);
    const projectChanged = next.project !== (this.current()?.id || "");
    Object.assign(this.view, next);
    if (projectChanged) {
      this.rememberProject(next.project);
      this.detail = null;
      this.publishedStale = true;
    }
    this.app.workspace.requestSaveLayout?.();
    this.invalidate();
  }

  setFilter(text, { input = false } = {}) {
    this.view.filter = String(text ?? "");
    if (input) this.search.set(this.view.filter);
    this.invalidate();
  }

  connectAutomatically() {
    if (this.connecting) return this.connecting;
    const hint = this.connectHint;
    const work = async () => {
      hint?.set(t("Checking with GitHub…"));
      try {
        await this.plugin.connect({ source: "auto" });
        hint?.clear();
      } catch (error) {
        hint?.set(error?.message || t("GitHub could not be reached."), { tone: "error" });
        if (error?.code === "actor-mismatch") this.plugin.openConnect();
      }
    };
    const control = this.connectButton?.isConnected ? this.connectButton : null;
    this.connecting = runBusy(control, work, { deadlineMs: CONNECT_DEADLINE_MS }).catch(error => {
      hint?.set(error?.message || t("GitHub could not be reached."), { tone: "error" });
    }).finally(() => { this.connecting = null; });
    return this.connecting;
  }

  createTask(entity) {
    const project = this.current();
    if (!project || !entity) return Promise.resolve(null);
    return this.plugin.run(() => this.plugin.createTask(project, entity));
  }

  copyText(text, done) {
    const win = this.contentEl.ownerDocument.defaultView;
    return parts.copyText(win, text).then(copied => {
      if (this.closed) return copied;
      this.status.set(copied ? done : t("The link could not be copied."), { tone: copied ? "success" : "error", clearAfterMs: STATUS_CLEAR_MS });
      return copied;
    });
  }

  copyLink(url) {
    if (!url) return Promise.resolve(false);
    return this.copyText(url, t("Link copied."));
  }

  openExternal(href) {
    return parts.openExternal(this.contentEl.ownerDocument.defaultView, href);
  }

  openNote(file) {
    if (file instanceof TFile) void this.app.workspace.getLeaf(false)?.openFile(file);
  }

  openNew(kind) {
    const project = this.current();
    if (!project) return;
    this.openExternal(`${parts.webBase(this.plugin.settings.apiBase)}/${project.repo}/${kind === "pull" ? "compare" : "issues/new"}`);
  }

  revealFolder(project) {
    const folder = this.app.vault.getAbstractFileByPath(project.folder);
    const explorer = this.app.workspace.getLeavesOfType("file-explorer")[0];
    if (folder && typeof explorer?.view?.revealInFolder === "function") {
      explorer.view.revealInFolder(folder);
      void this.app.workspace.revealLeaf(explorer);
    }
  }

  openActions(event) {
    const plugin = this.plugin, project = this.current();
    const menu = new Menu();
    const add = (title, icon, run) => menu.addItem(item => item.setTitle(title).setIcon(icon).onClick(run));
    if (project) {
      const repoUrl = `${parts.webBase(plugin.settings.apiBase)}/${project.repo}`;
      add(t("Open on GitHub"), "external-link", () => this.openExternal(repoUrl));
      add(t("Copy repository link"), "link", () => { void this.copyLink(repoUrl); });
      if (!project.broken) add(t("Show the project folder"), "folder", () => this.revealFolder(project));
    }
    add(t("Connect GitHub…"), "plug", () => plugin.openConnect());
    if (plugin.isMaintainer()) {
      menu.addSeparator?.();
      if (project) add(t("Edit repository binding…"), "git-branch", () => plugin.openBindModal({ existing: project }));
      add(t("Bind GitHub repository…"), "git-branch", () => plugin.openBindModal());
    }
    const anchor = event?.currentTarget || event?.target;
    const box = anchor?.getBoundingClientRect?.();
    if (box && typeof menu.showAtPosition === "function") menu.showAtPosition({ x: box.left, y: box.bottom });
    else menu.showAtMouseEvent?.(event);
  }

  async loadPublished(project) {
    const folder = this.app.vault.getAbstractFileByPath(project.folder), files = [];
    if (folder instanceof TFolder) Vault.recurseChildren(folder, file => { if (file instanceof TFile && file.extension === "md") files.push(file); });
    const open = new Set((this.data().list({ repo: project.repo, kind: "pulls", state: "open" }).items || []).map(pull => pull.number));
    const repoLow = project.repo.toLowerCase();
    const rows = [], seenPaths = new Set();
    let records = new Map();
    try { records = await publications().latestPublications(this.plugin); } catch { records = new Map(); }
    for (const file of files) {
      const record = records.get(file.path) || null;
      const rawProp = record ? `record:${record.id}` : this.plugin.frontmatterOf(file)?.[PROPERTY];
      if (!rawProp || typeof rawProp !== "string") continue;
      const stat = file.stat;
      const hasStat = Boolean(stat && Number.isFinite(stat.mtime) && Number.isFinite(stat.size));
      const prev = this.publishedMemo.get(file.path);
      if (hasStat && prev && prev.hasStat && prev.mtime === stat.mtime && prev.size === stat.size && prev.rawProp === rawProp) {
        if (!prev.info) continue;
        seenPaths.add(file.path);
        rows.push({ file, info: prev.info, changed: prev.changed, open: prev.repoLow === repoLow && open.has(prev.info.pr) });
        continue;
      }
      const info = prev && prev.rawProp === rawProp ? prev.info : record ? publications().publicationInfo(record) : parsePublished(rawProp);
      if (!info) {
        if (hasStat) this.publishedMemo.set(file.path, { hasStat: true, mtime: stat.mtime, size: stat.size, raw: null, rawProp, info: null, repoLow: "", publishedHash: "", changed: false });
        continue;
      }
      seenPaths.add(file.path);
      const infoRepoLow = info.repo.toLowerCase();
      let changed = true;
      try {
        const raw = await this.app.vault.cachedRead(file);
        if (!hasStat && prev && !prev.hasStat && prev.raw === raw && prev.publishedHash === info.hash) changed = prev.changed;
        else {
          changed = textHash(prepare(raw).text) !== info.hash;
          this.publishedMemo.set(file.path, { hasStat, mtime: hasStat ? stat.mtime : 0, size: hasStat ? stat.size : 0, raw: hasStat ? null : raw, rawProp, info, repoLow: infoRepoLow, publishedHash: info.hash, changed });
        }
      } catch {
        changed = true;
      }
      rows.push({ file, info, changed, open: infoRepoLow === repoLow && open.has(info.pr) });
    }
    if (this.publishedMemo.size > seenPaths.size + 64) {
      for (const key of this.publishedMemo.keys()) if (!seenPaths.has(key)) this.publishedMemo.delete(key);
    }
    rows.sort((a, b) => PATH_COLLATOR.compare(a.file.path, b.file.path));
    const previous = this.published;
    const same = previous?.project === project.id && previous.rows.length === rows.length
      && previous.rows.every((row, index) => row.file === rows[index].file && row.info === rows[index].info && row.changed === rows[index].changed && row.open === rows[index].open);
    if (!same) this.published = { project: project.id, rows, at: Date.now() };
    else previous.at = Date.now();
    return this.published;
  }
}

module.exports = { LIST_POLL_INTERVAL_MS, PUBLISHED_RESCAN_DELAY_MS, STATUS_CLEAR_MS, CONNECT_DEADLINE_MS, VIEW_PREFS_STORAGE_PREFIX, VIEW_PREFS_VERSION, ProjectsView };
