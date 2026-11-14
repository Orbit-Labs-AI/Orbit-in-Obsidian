"use strict";
// The projects view (view type "orbit-projects", 「项目」): a header with the project switcher, the connection, refresh,
// Open on GitHub and the project folder; tabs for Pull requests, Issues and Published; lists that start on Related to me
// with Open, Closed and All and a text filter, 30 rows at a time (windowed-list.js). An item opens in the same view
// (detail-view.js). Lists load only while the view is open and its window is visible: on open, on focus after five
// minutes and on the refresh button. A refresh that changes nothing redraws nothing.
const { ItemView, TFile, TFolder, Vault } = require("obsidian");
const { t } = require("../../orbit-core/runtime/i18n");
const { sentinel, nextCount } = require("../../orbit-core/ui/windowed-list");
const { frameBatched, hiddenWindow } = require("../../orbit-core/runtime/schedule");
const kit = require("../../orbit-core/collab/ui-kit");
const { node, button, iconButton, titleButton, chip, stateWord, stateChip, person, relativeTime, itemActions, renderDetail } = require("./detail-view");
const { parsePublished, prepare, textHash, PROPERTY } = require("./publish");
const { httpsUrl } = require("./safe-html");
const { isGitHubCom } = require("./github");

const VIEW_TYPE = "orbit-projects";
const STALE_MS = 5 * 60 * 1000;
const PUBLISHED_REFRESH_DELAY = 120;
const TABS = [["pulls", "Pull requests"], ["issues", "Issues"], ["published", "Published"]];
const STATES = [["open", "Open"], ["closed", "Closed"], ["all", "All"]];
const SCOPES = [["mine", "Related to me"], ["everyone", "Everyone"]];
const valid = (list, value, fallback) => (list.some(([id]) => id === value) ? value : fallback);
const lower = value => String(value || "").toLowerCase();

// The kit's segmented control (ui-kit.js). `hook` names the group and each option for tests and the guide's screenshots
// (data-tab, data-scope, data-state), independent of the visible text.
// Open and Closed are GitHub's states here, which have words of their own (detail-view.js stateWord).
function segmented(parent, entries, current, onPick, hook) {
  const label = text => (hook === "state" && text !== "All" ? stateWord(text) : t(text));
  const control = kit.segmented(parent, { options: entries.map(([id, text]) => ({ id, label: label(text) })), value: current, onChange: onPick });
  control.el.dataset.group = hook;
  for (const option of control.el.querySelectorAll(":scope > button")) option.dataset[hook] = option.dataset.id;
  return control;
}

class ProjectsView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    this.view = { project: "", tab: "pulls", state: "open", scope: "mine", filter: "" };
    this.detail = null; this.lastRefresh = 0; this.published = null; this.keys = {};
    this.schedule = frameBatched(() => this.render(), () => this.containerEl.ownerDocument.defaultView);
  }
  getViewType() { return VIEW_TYPE; }
  getDisplayText() { return t("Projects"); }
  getIcon() { return "git-pull-request"; }
  getState() { return { ...super.getState?.(), project: this.view.project, tab: this.view.tab, state: this.view.state, scope: this.view.scope }; }
  async setState(state, result) {
    if (state && typeof state === "object") {
      if (typeof state.project === "string") this.view.project = state.project;
      this.view.tab = valid(TABS, state.tab, this.view.tab); this.view.state = valid(STATES, state.state, this.view.state); this.view.scope = valid(SCOPES, state.scope, this.view.scope);
    }
    await super.setState?.(state, result);
    this.keys = {}; this.schedule();
  }
  async onOpen() {
    this.contentEl.classList.add("orbit-projects-view");
    this.headerEl = node(this.contentEl, "div", "orbit-projects-header");
    this.bodyEl = node(this.contentEl, "div", "orbit-projects-body");
    this.registerEvent(this.app.workspace.on("orbit-projects:changed", () => {
      this.schedule();
      if (this.view.tab === "published" && !this.detail) void this.refreshPublished();
    }));
    const noteTouched = (file, oldPath) => {
      if (this.view.tab !== "published" || this.detail) return;
      const current = this.current();
      if (!current) return;
      const hit = p => typeof p === "string" && p.endsWith(".md") && this.plugin.projectOf(p)?.id === current.id;
      if (hit(file?.path) || hit(oldPath)) this.schedulePublishedRefresh();
    };
    for (const ev of ["create", "modify", "delete"]) this.registerEvent(this.app.vault.on(ev, file => noteTouched(file)));
    this.registerEvent(this.app.vault.on("rename", (file, oldPath) => noteTouched(file, oldPath)));
    this.registerEvent(this.app.metadataCache.on("changed", file => noteTouched(file)));
    this.registerEvent(this.app.workspace.on("orbit-language:changed", () => { this.keys = {}; this.schedule(); }));
    // Back from another window or app after five minutes: load again.
    this.registerDomEvent(this.containerEl.ownerDocument.defaultView || window, "focus", () => { if (Date.now() - this.lastRefresh > STALE_MS) void this.refresh(); });
    // GitHub links open in the system browser, never inside Obsidian.
    this.registerDomEvent(this.contentEl, "click", event => {
      const link = event.target?.closest?.("a.external-link");
      if (!link) return;
      event.preventDefault();
      this.openExternal(link.getAttribute("href"));
    });
    this.render();
    void this.refresh();
  }
  async onClose() { clearTimeout(this.publishedTimer); this.publishedTimer = null; this.schedule.cancel(); this.end?.disconnect(); this.end = null; this.detailToken = null; }
  schedulePublishedRefresh() {
    clearTimeout(this.publishedTimer);
    this.publishedTimer = setTimeout(() => { this.publishedTimer = null; void this.refreshPublished(); }, PUBLISHED_REFRESH_DELAY);
  }
  async refreshPublished() {
    const project = this.current();
    if (!project || this.detail || this.view.tab !== "published" || !this.contentEl?.isConnected) return;
    await this.loadPublished(project);
    this.schedule();
  }
  // The project shown: the chosen one, else this device's last one, else the first.
  current() {
    const plugin = this.plugin;
    return plugin.project(this.view.project) || plugin.project(plugin.settings.lastProject) || plugin.projects()[0] || null;
  }
  viewer() { return this.plugin.connection.state().login || this.plugin.actor(); }
  visible() { return this.containerEl.isConnected && !hiddenWindow(this.containerEl.ownerDocument.defaultView); }
  // api.open: a project and optionally an item.
  show({ project, number }) {
    if (project) this.view.project = project;
    this.detail = Number.isInteger(number) ? { number } : null;
    this.keys = {}; this.render();
    if (!this.detail) void this.refresh();
  }
  closeDetail() { this.detail = null; this.detailToken = null; this.keys = {}; this.render(); void this.refresh(); }
  openExternal(href) { const url = httpsUrl(href); if (url) window.open(url, "_blank"); }
  pick(patch) {
    Object.assign(this.view, patch);
    if (patch.project) this.plugin.rememberProject(patch.project);
    this.app.workspace.requestSaveLayout?.();
    this.keys = {}; this.render();
    void this.refresh();
  }

  // Loads what the shown tab needs. `force` also retries a connection that failed.
  async refresh(force = false) {
    const project = this.current();
    if (!project || this.detail || !this.plugin.settings.source || !this.visible()) return;
    this.lastRefresh = Date.now();
    const { tab, state } = this.view;
    if (tab === "published") { await this.plugin.loadList(project, "pulls", "open", { force }); await this.loadPublished(project); }
    else await this.plugin.loadList(project, tab, state, { force });
    this.schedule();
  }
  // The vault pages of the project that carry orbit_published, with their state: in step or changed since publishing,
  // and whether the pull request is still open (from the cached list of open pull requests).
  async loadPublished(project) {
    const folder = this.app.vault.getAbstractFileByPath(project.folder), files = [];
    if (folder instanceof TFolder) Vault.recurseChildren(folder, file => { if (file instanceof TFile && file.extension === "md") files.push(file); });
    const open = new Set((this.plugin.listOf(project, "pulls", "open")?.items || []).map(pull => pull.number)), rows = [];
    for (const file of files) {
      const info = parsePublished(this.plugin.frontmatterOf(file)?.[PROPERTY]);
      if (!info) continue;
      let changed = true;
      try { changed = textHash(prepare(await this.app.vault.cachedRead(file)).text) !== info.hash; } catch { changed = true; }
      rows.push({ file, info, changed, open: info.repo.toLowerCase() === project.repo.toLowerCase() && open.has(info.pr) });
    }
    rows.sort((a, b) => a.file.path.localeCompare(b.file.path));
    this.published = { project: project.id, rows, digest: JSON.stringify(rows.map(row => [row.file.path, row.info.hash, row.info.pr, row.changed, row.open])) };
  }

  render() {
    if (!this.headerEl) return;
    this.schedule.cancel();
    this.renderHeader();
    this.renderBody();
  }
  renderHeader() {
    const plugin = this.plugin, project = this.current(), state = plugin.connection.state(), problem = plugin.connection.problem();
    const projects = plugin.projects();
    const key = JSON.stringify([projects.map(item => [item.id, item.name, item.repo, item.broken]), project?.id, state.connected, state.login, plugin.settings.source, problem?.message, t("Projects")]);
    if (key === this.keys.header) return;
    this.keys.header = key;
    const header = this.headerEl; header.replaceChildren();
    const bar = node(header, "div", "orbit-ui-toolbar");
    if (projects.length) {
      const select = node(bar, "select", "dropdown orbit-projects-switcher");
      select.dataset.field = "project";
      for (const item of projects) {
        const option = node(select, "option", "", `${item.name} · ${item.repo}${item.broken ? ` (${t("folder missing")})` : ""}`);
        option.value = item.id;
      }
      select.value = project?.id || "";
      select.addEventListener("change", () => this.pick({ project: select.value }));
    }
    node(bar, "span", "orbit-ui-spacer");
    if (state.connected) chip(bar, `@${state.login}`, "green").title = t("Connected to GitHub");
    else { const off = chip(bar, t("Not connected"), problem ? "red" : "gray"); if (problem) off.title = problem.message; }
    iconButton(bar, "refresh-cw", t("Refresh"), () => { void this.refresh(true); });
    if (project) {
      iconButton(bar, "external-link", t("Open on GitHub"), () => this.openExternal(`${this.webBase()}/${project.repo}`));
      const folder = iconButton(bar, project.broken ? "folder-x" : "folder", project.broken ? t("The folder does not exist.") : t("Show the project folder"), () => this.revealFolder(project));
      folder.disabled = project.broken;
    }
  }
  // github.com for the public API, the server itself for GitHub Enterprise.
  webBase() { const base = this.plugin.settings.apiBase; try { return isGitHubCom(base) ? "https://github.com" : new URL(base).origin; } catch { return "https://github.com"; } }
  revealFolder(project) {
    const folder = this.app.vault.getAbstractFileByPath(project.folder);
    const explorer = this.app.workspace.getLeavesOfType("file-explorer")[0];
    if (folder && typeof explorer?.view?.revealInFolder === "function") { explorer.view.revealInFolder(folder); void this.app.workspace.revealLeaf(explorer); }
  }
  renderBody() {
    const plugin = this.plugin, project = this.current(), body = this.bodyEl;
    const pending = Boolean(plugin.identityPending?.());
    const mode = pending ? "identity" : !plugin.projects().length ? "none" : !plugin.settings.source ? "connect" : this.detail ? `detail:${project?.id}#${this.detail.number}` : `list:${project?.id}:${this.view.tab}`;
    const problem = plugin.connection.problem();
    const key = JSON.stringify([mode, mode === "connect" || mode.startsWith("list") ? [plugin.connection.state().connected, problem?.message] : null]);
    if (key !== this.keys.body) {
      this.keys.body = key; this.keys.list = null; this.keys.controls = null;
      this.end?.disconnect(); this.end = null;
      body.replaceChildren();
      if (mode === "identity") return this.empty(body, t("Waiting for Orbit Identity before connecting or publishing."));
      if (mode === "none") return this.empty(body, plugin.isMaintainer() ? t("No project folder is bound to a repository yet. Bind one in the Orbit Projects settings.") : t("No project folder is bound to a repository yet. Maintainers bind them in the Orbit Projects settings."));
      if (mode === "connect") return this.connectState(body);
      if (this.detail) { void renderDetail(this, node(body, "div", "orbit-projects-detail-host"), project, this.detail.number); return; }
      if (problem && !plugin.connection.state().connected) {
        const banner = node(body, "div", "orbit-ui-banner", problem.message); banner.dataset.tone = "error";
        const again = node(body, "div", "orbit-ui-toolbar");
        button(again, t("Try again"), () => { void this.refresh(true); }).dataset.action = "retry";
        button(again, t("Connect GitHub…"), () => plugin.openConnect()).dataset.action = "connect";
      }
      this.controlsEl = node(body, "div", "orbit-projects-controls");
      this.statusEl = node(body, "div", "orbit-projects-status");
      this.listEl = node(body, "div", "orbit-ui-list orbit-projects-list");
    }
    if (mode.startsWith("list")) { this.renderControls(); this.renderList(project); }
  }
  empty(parent, text) { node(parent, "div", "orbit-ui-empty", text); }
  // Not connected: the three ways, and nothing from GitHub.
  connectState(parent) {
    const box = node(parent, "div", "orbit-ui-empty orbit-projects-connect-state");
    node(box, "p", "", t("Connect GitHub to see this project's issues and pull requests and to review with your own account."));
    const ways = node(box, "ul", "orbit-projects-ways");
    for (const text of ["Paste a token: kept in Obsidian's secret storage on this device.", "Use the GitHub CLI: the account that gh auth login signed in.", "Use the Git credential: the github.com login that syncs this vault."]) node(ways, "li", "", t(text));
    button(box, t("Connect GitHub…"), () => this.plugin.openConnect(), { variant: "primary", size: "" }).dataset.action = "connect";
  }
  // Tabs, then scope, state and the text filter: the kit's segmented controls and search field. A choice redraws these
  // rows, so a control that had the keyboard focus gets it back.
  renderControls() {
    const { tab, state, scope } = this.view, key = JSON.stringify([tab, state, scope, t("Pull requests")]);
    if (key === this.keys.controls) return;
    this.keys.controls = key;
    const controls = this.controlsEl, active = controls.ownerDocument.activeElement;
    const focused = controls.contains(active) ? active.closest?.("[data-group]")?.dataset.group || "" : "";
    controls.replaceChildren();
    segmented(node(controls, "div", "orbit-ui-toolbar"), TABS, tab, id => this.pick({ tab: id }), "tab");
    if (tab !== "published") {
      const bar = node(controls, "div", "orbit-ui-toolbar");
      segmented(bar, SCOPES, scope, id => this.pick({ scope: id }), "scope");
      segmented(bar, STATES, state, id => this.pick({ state: id }), "state");
      const apply = frameBatched(() => this.renderList(this.current()), () => this.containerEl.ownerDocument.defaultView);
      const filter = kit.search(bar, { placeholder: t("Filter"), value: this.view.filter, onInput: text => { this.view.filter = text; apply(); } });
      filter.el.classList.remove("mod-expand"); filter.el.classList.add("orbit-projects-filter");
      filter.el.dataset.group = "filter"; filter.input.dataset.field = "filter";
    }
    if (focused) controls.querySelector(`[data-group="${focused}"] :is([aria-checked="true"], input)`)?.focus();
  }
  // The rows of the shown list after scope and filter.
  rows(project) {
    if (this.view.tab === "published") return this.published?.project === project.id ? this.published.rows : null;
    const list = this.plugin.listOf(project, this.view.tab, this.view.state);
    if (!list) return null;
    const me = lower(this.viewer()), words = lower(this.view.filter).split(/\s+/).filter(Boolean);
    return list.items.filter(item => {
      if (this.view.scope === "mine" && me) {
        const people = [item.user?.login, ...(item.assignees || []).map(user => user?.login), ...(item.requested_reviewers || []).map(user => user?.login)].map(lower);
        if (!people.includes(me) && !(this.view.tab === "pulls" && this.plugin.reviewedByMe(project.repo, item.number))) return false;
      }
      if (!words.length) return true;
      const text = lower(`#${item.number} ${item.title} ${item.user?.login || ""} ${(item.labels || []).map(label => label?.name).join(" ")}`);
      return words.every(word => text.includes(word));
    });
  }
  renderList(project) {
    if (!project || !this.listEl) return;
    const list = this.view.tab === "published" ? null : this.plugin.listOf(project, this.view.tab, this.view.state);
    const rows = this.rows(project);
    const key = JSON.stringify([this.view.tab, this.view.state, this.view.scope, this.view.filter, list?.digest ?? this.published?.digest ?? null, list?.error?.code || null, this.viewer()]);
    if (key === this.keys.list) return;
    this.keys.list = key;
    this.end?.disconnect(); this.end = null;
    this.listEl.replaceChildren(); this.statusEl.replaceChildren();
    if (list?.error) {
      const error = list.error, text = error.code === "rate" && error.reset ? t("GitHub's rate limit is reached until {time}.", { time: new Date(error.reset).toLocaleTimeString() }) : error.message;
      const banner = node(this.statusEl, "div", "orbit-ui-banner", text); banner.dataset.tone = "warning";
    } else if (list?.at) node(this.statusEl, "div", "orbit-ui-meta", t("Updated {time}", { time: relativeTime(new Date(list.at).toISOString()) }));
    if (!rows) return this.empty(this.listEl, t("Loading…"));
    if (!rows.length) return this.empty(this.listEl, this.view.tab === "published" ? t("No page of this project is published yet.") : this.view.scope === "mine" ? t("Nothing here involves you.") : t("Nothing here."));
    let drawn = 0;
    const draw = () => {
      const count = nextCount(drawn, rows.length);
      for (const row of rows.slice(drawn, count)) (this.view.tab === "published" ? this.publishedRow(row) : this.itemRow(project, row));
      drawn = count;
      this.end.update(rows.length - drawn);
    };
    this.end = sentinel(this.listEl, { root: this.contentEl, more: draw, label: left => t("Show {count} more", { count: left }) });
    draw();
  }
  itemRow(project, item) {
    const plugin = this.plugin, row = node(this.listEl, "div", "orbit-ui-list-row orbit-projects-row");
    row.dataset.number = String(item.number);
    stateChip(row, item).classList.add("orbit-ui-list-chip");
    const main = node(row, "div", "orbit-projects-row-main");
    const title = titleButton(main, `${item.title} #${item.number}`, () => this.show({ project: project.id, number: item.number }));
    title.title = item.title;
    const meta = node(main, "div", "orbit-ui-list-meta orbit-ui-meta");
    node(meta, "span", "", `@${item.user?.login || "?"}`);
    node(meta, "span", "", t("updated {time}", { time: relativeTime(item.updated_at) }));
    if (Number.isInteger(item.comments) && item.comments) node(meta, "span", "", t("{count} comments", { count: item.comments }));
    const people = node(row, "span", "orbit-ui-list-people");
    for (const login of [...new Set([...(item.assignees || []), ...(item.requested_reviewers || [])].map(user => user?.login).filter(Boolean))].slice(0, 4)) person(plugin, people, login);
    if (this.view.tab === "pulls") {
      const review = node(row, "span", "orbit-projects-review"), checks = node(row, "span", "orbit-projects-checks");
      const requested = (item.requested_reviewers || []).some(user => lower(user?.login) === lower(this.viewer()));
      if (requested) chip(review, t("Review requested"), "orange");
      if (item.state === "open") void plugin.pullExtras(project, item).then(extras => {
        if (!row.isConnected) return;
        if (!requested && extras.review) chip(review, extras.review === "approved" ? t("Approved") : t("Changes requested"), extras.review === "approved" ? "green" : "red");
        if (extras.checks) chip(checks, { success: t("Checks passed"), failure: t("Checks failed"), pending: t("Checks running") }[extras.checks], { success: "green", failure: "red", pending: "yellow" }[extras.checks]);
      }, () => {});
    }
    itemActions(node(row, "span", "orbit-ui-list-actions"), plugin, project, item);
  }
  publishedRow({ file, info, changed, open }) {
    const row = node(this.listEl, "div", "orbit-ui-list-row orbit-projects-row");
    chip(row, changed ? t("Changed since publishing") : t("In step"), changed ? "orange" : "green").classList.add("orbit-ui-list-chip");
    const main = node(row, "div", "orbit-projects-row-main");
    titleButton(main, file.basename, () => { void this.app.workspace.getLeaf(false).openFile(file); });
    const meta = node(main, "div", "orbit-ui-list-meta orbit-ui-meta");
    node(meta, "span", "", `${info.repo}:${info.path}`);
    node(meta, "span", "", `#${info.pr}`);
    if (open) chip(row, t("Pull request open"), "blue");
  }
}

module.exports = { VIEW_TYPE, ProjectsView };
