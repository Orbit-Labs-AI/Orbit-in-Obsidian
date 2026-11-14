"use strict";
// The projects view (view type "orbit-projects", 「项目」): a header with the project switcher, bound folder badge,
// connection chip, refresh, Open on GitHub, project folder and maintainer binding action; tabs for Pull requests, Issues
// and Published with live counts and quick issue creation; lists that start on Related to me with Open, Closed and All
// and a text filter, 30 rows at a time (windowed-list.js). An item opens in the same view (detail-view.js). Lists load
// only while the view is open and its window is visible: on open, on focus after five minutes and on the refresh button.
// A refresh that changes nothing redraws nothing.
const { ItemView, TFile, TFolder, Vault } = require("obsidian");
const { t } = require("../../orbit-core/runtime/i18n");
const { sentinel, nextCount } = require("../../orbit-core/ui/windowed-list");
const { frameBatched, hiddenWindow } = require("../../orbit-core/runtime/schedule");
const kit = require("../../orbit-core/collab/ui-kit");
const { node, button, iconButton, titleButton, chip, stateWord, stateChip, person, relativeTime, itemActions, renderDetail } = require("./detail-view");
const { parsePublished, prepare, textHash, PROPERTY } = require("./publish");
const { httpsUrl } = require("./safe-html");
const { isGitHubCom } = require("./github");
const { sourceLabelOf } = require("./settings");

const VIEW_TYPE = "orbit-projects";
const ITEM_META = Symbol.for("orbit.projects.itemMeta");
const STALE_MS = 5 * 60 * 1000;
const PUBLISHED_REFRESH_DELAY = 120;
const PATH_COLLATOR = new Intl.Collator();
const TABS = [["pulls", "Pull requests"], ["issues", "Issues"], ["published", "Published"]];
const STATES = [["open", "Open"], ["closed", "Closed"], ["all", "All"]];
const SCOPES = [["mine", "Related to me"], ["everyone", "Everyone"]];
const valid = (list, value, fallback) => (list.some(([id]) => id === value) ? value : fallback);
const lower = value => String(value || "").toLowerCase();

// Precomputes lowercased participant sets, display logins, parsed timestamp, and normalized search text once per item when
// lists arrive from GitHub, eliminating per-keystroke array allocations, .map(lower) passes and string concatenations.
function indexItem(item) {
  if (!item || typeof item !== "object") return null;
  const participants = new Set();
  const requestedSet = new Set();
  const peopleSeen = new Set();
  const peopleLogins = [];
  const author = lower(item.user?.login);
  if (author) participants.add(author);
  if (Array.isArray(item.assignees)) {
    for (let i = 0; i < item.assignees.length; i++) {
      const rawLogin = item.assignees[i]?.login;
      const login = lower(rawLogin);
      if (login) {
        participants.add(login);
        if (peopleLogins.length < 4 && !peopleSeen.has(rawLogin)) {
          peopleSeen.add(rawLogin);
          peopleLogins.push(rawLogin);
        }
      }
    }
  }
  if (Array.isArray(item.requested_reviewers)) {
    for (let i = 0; i < item.requested_reviewers.length; i++) {
      const rawLogin = item.requested_reviewers[i]?.login;
      const login = lower(rawLogin);
      if (login) {
        participants.add(login);
        requestedSet.add(login);
        if (peopleLogins.length < 4 && !peopleSeen.has(rawLogin)) {
          peopleSeen.add(rawLogin);
          peopleLogins.push(rawLogin);
        }
      }
    }
  }
  let labelsText = "";
  if (Array.isArray(item.labels)) {
    for (let i = 0; i < item.labels.length; i++) {
      const name = item.labels[i]?.name;
      if (name) labelsText += (labelsText ? " " : "") + name;
    }
  }
  const updatedMs = Date.parse(item.updated_at || "");
  const searchKey = lower(`#${item.number ?? ""} ${item.title || ""} ${item.user?.login || ""} ${labelsText}`);
  const meta = { participants, requestedSet, peopleLogins, updatedMs, searchKey };
  Object.defineProperty(item, ITEM_META, { value: meta, configurable: true, writable: true, enumerable: false });
  return meta;
}

// The kit's segmented control (ui-kit.js). `hook` names the group and each option for tests and the guide's screenshots
// (data-tab, data-scope, data-state), independent of the visible text.
// Open and Closed are GitHub's states here, which have words of their own (detail-view.js stateWord).
function segmented(parent, entries, current, onPick, hook, counts = null) {
  const label = text => (hook === "state" && text !== "All" ? stateWord(text) : t(text));
  const options = entries.map(([id, text]) => {
    const count = counts && Number.isInteger(counts[id]) ? counts[id] : undefined;
    return count === undefined ? { id, label: label(text) } : { id, label: label(text), count };
  });
  const control = kit.segmented(parent, { options, value: current, onChange: onPick });
  control.el.dataset.group = hook;
  for (const option of control.el.querySelectorAll(":scope > button")) option.dataset[hook] = option.dataset.id;
  return control;
}

class ProjectsView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    this.view = { project: "", tab: "pulls", state: "open", scope: "mine", filter: "" };
    this.detail = null;
    this.lastRefresh = 0;
    this.published = null;
    this.publishedMemo = new Map();
    this._rowsCache = null;
    this._rowEls = new Map();
    this.keys = {};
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
    this.keys = {}; this._rowsCache = null; this.schedule();
  }
  async onOpen() {
    this.contentEl.classList.add("orbit-projects-view");
    this.headerEl = node(this.contentEl, "div", "orbit-projects-header");
    this.bodyEl = node(this.contentEl, "div", "orbit-projects-body");
    this.registerEvent(this.app.workspace.on("orbit-projects:changed", () => {
      this._rowsCache = null;
      this.schedule();
      if (this.view.tab === "published" && !this.detail) void this.refreshPublished();
    }));
    const noteTouched = (file, oldPath) => {
      if (typeof file?.path === "string") this.publishedMemo.delete(file.path);
      if (typeof oldPath === "string") this.publishedMemo.delete(oldPath);
      if (this.view.tab !== "published" || this.detail) return;
      const current = this.current();
      if (!current) return;
      const hit = p => typeof p === "string" && p.endsWith(".md") && this.plugin.projectOf(p)?.id === current.id;
      if (hit(file?.path) || hit(oldPath)) this.schedulePublishedRefresh();
    };
    for (const ev of ["create", "modify", "delete"]) this.registerEvent(this.app.vault.on(ev, file => noteTouched(file)));
    this.registerEvent(this.app.vault.on("rename", (file, oldPath) => noteTouched(file, oldPath)));
    this.registerEvent(this.app.metadataCache.on("changed", file => noteTouched(file)));
    this.registerEvent(this.app.workspace.on("orbit-language:changed", () => { this.keys = {}; this._rowEls.clear(); this.schedule(); }));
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
    if (this.plugin.shouldAutoConnectOnOpen?.()) {
      void this.tryAutoConnect();
    } else {
      void this.refresh();
    }
  }
  async onClose() {
    clearTimeout(this.publishedTimer);
    this.publishedTimer = null;
    this.schedule.cancel();
    this.end?.disconnect();
    this.end = null;
    this.detailToken = null;
    this._rowEls.clear();
  }
  async tryAutoConnect() {
    if (this.autoConnecting || !this.plugin.shouldAutoConnectOnOpen?.()) return;
    this.autoConnecting = true;
    try {
      await this.plugin.connect({ source: "auto" });
      if (this.contentEl?.isConnected) await this.refresh();
    } catch {
      // Leave the connect card visible when no local credentials match yet.
    } finally {
      this.autoConnecting = false;
    }
  }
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
    this.keys = {}; this._rowsCache = null; this.render();
    if (!this.detail) void this.refresh();
  }
  closeDetail() { this.detail = null; this.detailToken = null; this.keys = {}; this._rowsCache = null; this.render(); void this.refresh(); }
  openExternal(href) { const url = httpsUrl(href); if (url) window.open(url, "_blank"); }
  pick(patch) {
    Object.assign(this.view, patch);
    if (patch.project) this.plugin.rememberProject(patch.project);
    this.app.workspace.requestSaveLayout?.();
    this.keys = {}; this._rowsCache = null; this.render();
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
  // and whether the pull request is still open. Memoizes unchanged notes by (path, mtime, size, publishedHash) so repeat
  // scans skip cachedRead + frontmatter stripping + SHA-256 hashing.
  async loadPublished(project) {
    const folder = this.app.vault.getAbstractFileByPath(project.folder), files = [];
    if (folder instanceof TFolder) Vault.recurseChildren(folder, file => { if (file instanceof TFile && file.extension === "md") files.push(file); });
    const open = new Set((this.plugin.listOf(project, "pulls", "open")?.items || []).map(pull => pull.number)), rows = [];
    const repoLow = project.repo.toLowerCase();
    const seenPaths = new Set();
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      const rawProp = this.plugin.frontmatterOf(file)?.[PROPERTY];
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
      const info = (prev && prev.rawProp === rawProp) ? prev.info : parsePublished(rawProp);
      if (!info) {
        if (hasStat) {
          this.publishedMemo.set(file.path, { hasStat: true, mtime: stat.mtime, size: stat.size, raw: null, rawProp, info: null, repoLow: "", publishedHash: "", changed: false });
        }
        continue;
      }
      seenPaths.add(file.path);
      const infoRepoLow = info.repo.toLowerCase();
      let changed = true;
      try {
        const raw = await this.app.vault.cachedRead(file);
        if (!hasStat && prev && !prev.hasStat && prev.raw === raw && prev.publishedHash === info.hash) {
          changed = prev.changed;
        } else {
          changed = textHash(prepare(raw).text) !== info.hash;
          this.publishedMemo.set(file.path, {
            hasStat,
            mtime: hasStat ? stat.mtime : 0,
            size: hasStat ? stat.size : 0,
            raw: hasStat ? null : raw,
            rawProp,
            info,
            repoLow: infoRepoLow,
            publishedHash: info.hash,
            changed,
          });
        }
      } catch {
        changed = true;
      }
      rows.push({ file, info, changed, open: infoRepoLow === repoLow && open.has(info.pr) });
    }
    if (this.publishedMemo.size > seenPaths.size + 64) {
      for (const key of this.publishedMemo.keys()) if (!seenPaths.has(key)) this.publishedMemo.delete(key);
    }
    let sortedRows = null;
    const prevPub = this.published;
    if (prevPub && prevPub.project === project.id && prevPub.rows.length === rows.length && rows.length > 1) {
      const byPath = new Map();
      for (let i = 0; i < rows.length; i++) byPath.set(rows[i].file.path, rows[i]);
      if (byPath.size === rows.length) {
        const reused = new Array(rows.length);
        let allPresent = true;
        for (let i = 0; i < prevPub.rows.length; i++) {
          const hit = byPath.get(prevPub.rows[i].file.path);
          if (!hit) { allPresent = false; break; }
          reused[i] = hit;
        }
        if (allPresent) sortedRows = reused;
      }
    }
    if (!sortedRows) {
      rows.sort((a, b) => PATH_COLLATOR.compare(a.file.path, b.file.path));
      sortedRows = rows;
    }
    let digest = `${sortedRows.length}:`;
    for (let i = 0; i < sortedRows.length; i++) {
      const row = sortedRows[i];
      digest += `${row.file.path}\t${row.info.hash}\t${row.info.pr}\t${row.changed ? 1 : 0}\t${row.open ? 1 : 0}\n`;
    }
    this.published = { project: project.id, rows: sortedRows, digest };
  }

  render() {
    if (!this.headerEl) return;
    this.schedule.cancel();
    this.renderHeader();
    this.renderBody();
  }
  renderHeader() {
    const plugin = this.plugin, project = this.current(), state = plugin.connection.state(), problem = plugin.connection.problem();
    const actor = plugin.actor(), maintainer = plugin.isMaintainer();
    const key = `${plugin.projectsEpoch || 0}|${project?.id || ""}|${state.connected ? 1 : 0}|${state.login}|${state.resolvedSource || ""}|${actor}|${maintainer ? 1 : 0}|${plugin.settings.source}|${problem?.message || ""}|${t("Projects")}`;
    if (key === this.keys.header) return;
    this.keys.header = key;
    const projects = plugin.projects();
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
    if (project) {
      const folderBadge = chip(bar, project.folder, project.broken ? "red" : "gray");
      folderBadge.classList.add("orbit-projects-folder-badge");
      folderBadge.dataset.folder = project.folder;
      folderBadge.title = project.broken ? t("The folder does not exist.") : `${project.folder} → ${project.repo}`;
      if (!project.broken) folderBadge.addEventListener("click", () => this.revealFolder(project));
    }
    node(bar, "span", "orbit-ui-spacer");
    if (state.connected) {
      const crossAccount = Boolean(actor && state.login && actor.toLowerCase() !== state.login.toLowerCase());
      const connLabel = crossAccount ? `TeamHub @${actor} · GitHub @${state.login}` : `@${state.login}`;
      const connChip = chip(bar, connLabel, "green");
      connChip.classList.add("orbit-projects-connection-chip");
      connChip.title = t("Connected to GitHub as @{login} via {source}", {
        login: state.login,
        source: sourceLabelOf(state.source || plugin.settings.source, state.resolvedSource),
      });
    } else {
      const off = chip(bar, t("Not connected"), problem ? "red" : "gray");
      if (problem) off.title = problem.message;
    }
    iconButton(bar, "refresh-cw", t("Refresh"), () => { void this.refresh(true); });
    if (project) {
      iconButton(bar, "external-link", t("Open on GitHub"), () => this.openExternal(`${this.webBase()}/${project.repo}`));
      const folder = iconButton(bar, project.broken ? "folder-x" : "folder", project.broken ? t("The folder does not exist.") : t("Show the project folder"), () => this.revealFolder(project));
      folder.disabled = project.broken;
    }
    if (maintainer && typeof plugin.openBindModal === "function") {
      const bindBtn = iconButton(bar, "git-branch", project ? t("Edit repository binding…") : t("Bind GitHub repository…"), () => plugin.openBindModal(project ? { existing: project } : {}));
      bindBtn.dataset.action = "bind-project";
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
    const maintainer = !pending && plugin.isMaintainer();
    const hasAnyProject = typeof plugin.hasProjects === "function" ? plugin.hasProjects() : plugin.projects().length > 0;
    const mode = pending ? "identity" : !hasAnyProject ? "none" : !plugin.settings.source ? "connect" : this.detail ? `detail:${project?.id}#${this.detail.number}` : `list:${project?.id}:${this.view.tab}`;
    const problem = plugin.connection.problem();
    const key = `${mode}|${mode === "none" ? (maintainer ? 1 : 0) : ""}|${mode === "connect" ? `${plugin.actor()}:${plugin.settings.apiBase}` : ""}|${mode === "connect" || mode.startsWith("list") ? `${plugin.connection.state().connected ? 1 : 0}:${problem?.message || ""}` : ""}`;
    if (key !== this.keys.body) {
      this.keys.body = key; this.keys.list = null; this.keys.controls = null;
      this.end?.disconnect(); this.end = null;
      body.replaceChildren();
      if (mode === "identity") return this.empty(body, t("Waiting for Orbit Identity before connecting or publishing."));
      if (mode === "none") {
        const box = node(body, "div", "orbit-ui-empty orbit-projects-empty-bindings");
        node(box, "p", "", maintainer
          ? t("No project folder is bound to a repository yet. Bind a vault folder to its GitHub repository to start reviewing pull requests and tracking issues.")
          : t("No project folder is bound to a repository yet. Maintainers bind them in the Orbit Projects settings."));
        if (maintainer && typeof plugin.openBindModal === "function") {
          button(box, t("Bind GitHub repository…"), () => plugin.openBindModal(), { icon: "git-branch", variant: "primary", size: "" }).dataset.action = "bind";
        }
        return;
      }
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
    if (mode.startsWith("list")) { this.renderControls(project); this.renderList(project); }
  }
  empty(parent, text) { node(parent, "div", "orbit-ui-empty", text); }
  // Not connected: 1-click automatic vault identity sign-in on github.com plus explicit connection options.
  connectState(parent) {
    const plugin = this.plugin, actor = plugin.actor(), github = isGitHubCom(plugin.settings.apiBase);
    const box = node(parent, "div", "orbit-ui-empty orbit-projects-connect-state");
    node(box, "p", "", t("Connect GitHub to see this project's issues and pull requests and to review with your own account."));
    const ways = node(box, "ul", "orbit-projects-ways");
    const items = github
      ? [
          t("Use synced GitHub identity: automatically reuses your Git credential, GitHub CLI login, or saved token on this device."),
          t("Paste a token: kept in Obsidian's secret storage on this device."),
          t("Use the GitHub CLI: the account that gh auth login signed in."),
          t("Use the Git credential: the github.com login that syncs this vault."),
        ]
      : [t("Paste a token: kept in Obsidian's secret storage on this device.")];
    for (const text of items) node(ways, "li", "", text);
    const hint = node(box, "div", "orbit-projects-connect-status");
    hint.dataset.role = "connect-hint";
    const actions = node(box, "div", "orbit-ui-toolbar orbit-projects-connect-actions");
    if (github) {
      const autoLabel = actor ? t("Connect synced account (@{actor})", { actor }) : t("Connect automatically");
      const autoBtn = button(actions, autoLabel, async () => {
        autoBtn.disabled = true; autoBtn.classList.add("is-loading"); autoBtn.setAttribute("aria-busy", "true");
        hint.textContent = t("Checking with GitHub…"); hint.removeAttribute("data-tone");
        try {
          await plugin.connect({ source: "auto" });
          void this.refresh(true);
        } catch (error) {
          hint.textContent = error?.message || t("GitHub could not be reached.");
          hint.dataset.tone = "error";
          if (error?.code === "actor-mismatch") plugin.openConnect();
        } finally {
          if (autoBtn.isConnected) {
            autoBtn.disabled = false; autoBtn.classList.remove("is-loading"); autoBtn.removeAttribute("aria-busy");
          }
        }
      }, { variant: "primary", size: "" });
      autoBtn.dataset.action = "connect-auto";
      button(actions, t("Connect GitHub…"), () => plugin.openConnect(), { size: "" }).dataset.action = "connect";
      if (typeof plugin.probeLocalSources === "function") {
        void Promise.resolve(plugin.probeLocalSources()).then(probe => {
          if (!hint.isConnected || !probe?.available || hint.dataset.tone === "error" || plugin.settings.source) return;
          hint.textContent = actor
            ? t("Detected local Git/GitHub CLI credentials for @{actor} — click to enable in one step.", { actor })
            : t("Detected local Git/GitHub CLI credentials on this device — click to enable in one step.");
        }, () => {});
      }
    } else {
      button(actions, t("Connect GitHub…"), () => plugin.openConnect(), { variant: "primary", size: "" }).dataset.action = "connect";
    }
  }
  filterItems(project, kind, list, scope, filterText) {
    const me = lower(this.viewer());
    const connViewer = lower(this.plugin.connection.state().login);
    const rawFilter = lower(filterText).trim();
    const words = rawFilter ? rawFilter.split(/\s+/) : null;
    const wordCount = words ? words.length : 0;
    const checkMine = scope === "mine" && Boolean(me);
    const hasReviewedSet = checkMine && kind === "pulls" && typeof this.plugin.reviewedNumbersFor === "function";
    const reviewedNums = hasReviewedSet ? this.plugin.reviewedNumbersFor(project.repo, connViewer) : null;
    const legacyReviewed = checkMine && kind === "pulls" && !hasReviewedSet;
    const items = list.items;
    const out = [];
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const meta = item[ITEM_META] || indexItem(item);
      if (checkMine) {
        if (!meta.participants.has(me)
          && !(reviewedNums !== null && reviewedNums.has(item.number))
          && !(legacyReviewed && this.plugin.reviewedByMe(project.repo, item.number))) {
          continue;
        }
      }
      if (wordCount > 0) {
        const sk = meta.searchKey;
        let matched = true;
        for (let w = 0; w < wordCount; w++) {
          if (!sk.includes(words[w])) { matched = false; break; }
        }
        if (!matched) continue;
      }
      out.push(item);
    }
    return out;
  }
  tabCounts(project) {
    if (!project) return null;
    const counts = {};
    for (const kind of ["pulls", "issues"]) {
      const list = this.plugin.listOf(project, kind, this.view.state);
      if (list && !list.error && Array.isArray(list.items)) {
        counts[kind] = this.view.scope === "everyone"
          ? list.items.length
          : this.filterItems(project, kind, list, this.view.scope, "").length;
      }
    }
    if (this.published?.project === project.id && Array.isArray(this.published.rows)) {
      counts.published = this.published.rows.length;
    }
    return counts;
  }
  // Tabs, then scope, state and the text filter: the kit's segmented controls and search field. A choice redraws these
  // rows, so a control that had the keyboard focus gets it back.
  renderControls(project = this.current()) {
    const { tab, state, scope } = this.view;
    const pullsDigest = project ? this.plugin.listOf(project, "pulls", state)?.digest || "" : "";
    const issuesDigest = project ? this.plugin.listOf(project, "issues", state)?.digest || "" : "";
    const pubDigest = this.published?.project === project?.id ? this.published?.digest || "" : "";
    const preKey = `${tab}|${state}|${scope}|${project?.id || ""}|${pullsDigest}|${issuesDigest}|${pubDigest}|${this.viewer()}|${this.plugin.reviewedEpoch || 0}|${t("Pull requests")}`;
    if (preKey === this.keys.controls) return;
    this.keys.controls = preKey;
    const counts = this.tabCounts(project);
    const controls = this.controlsEl, active = controls.ownerDocument.activeElement;
    const focused = controls.contains(active) ? active.closest?.("[data-group]")?.dataset.group || "" : "";
    controls.replaceChildren();
    const topBar = node(controls, "div", "orbit-ui-toolbar");
    segmented(topBar, TABS, tab, id => this.pick({ tab: id }), "tab", counts);
    if (project) {
      node(topBar, "span", "orbit-ui-spacer");
      const newIssue = button(topBar, t("New issue"), () => this.openExternal(`${this.webBase()}/${project.repo}/issues/new`), {
        icon: "plus",
        variant: "quiet",
      });
      newIssue.dataset.action = "new-issue";
      newIssue.title = t("New issue on GitHub");
    }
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
  // The rows of the shown list after scope and filter, memoized across unchanged renders.
  rows(project) {
    if (this.view.tab === "published") return this.published?.project === project.id ? this.published.rows : null;
    const list = this.plugin.listOf(project, this.view.tab, this.view.state);
    if (!list) return null;
    const me = lower(this.viewer());
    const connViewer = lower(this.plugin.connection.state().login);
    const rawFilter = lower(this.view.filter).trim();
    const revEpoch = this.plugin.reviewedEpoch || 0;
    const cacheVer = this.plugin.cache?.version || 0;
    const rc = this._rowsCache;
    if (
      rc
      && rc.list === list
      && rc.digest === list.digest
      && rc.projectId === project.id
      && rc.tab === this.view.tab
      && rc.state === this.view.state
      && rc.scope === this.view.scope
      && rc.filter === rawFilter
      && rc.me === me
      && rc.connViewer === connViewer
      && rc.revEpoch === revEpoch
      && rc.cacheVer === cacheVer
    ) {
      return rc.rows;
    }
    const out = this.filterItems(project, this.view.tab, list, this.view.scope, rawFilter);
    this._rowsCache = {
      list,
      digest: list.digest,
      projectId: project.id,
      tab: this.view.tab,
      state: this.view.state,
      scope: this.view.scope,
      filter: rawFilter,
      me,
      connViewer,
      revEpoch,
      cacheVer,
      rows: out,
    };
    return out;
  }
  renderList(project) {
    if (!project || !this.listEl) return;
    const list = this.view.tab === "published" ? null : this.plugin.listOf(project, this.view.tab, this.view.state);
    const revEpoch = this.plugin.reviewedEpoch || 0;
    const key = `${this.view.tab}|${this.view.state}|${this.view.scope}|${this.view.filter}|${list?.digest ?? this.published?.digest ?? ""}|${list?.error?.code || ""}|${this.viewer()}|${revEpoch}`;
    if (key === this.keys.list) return;
    this.keys.list = key;
    if (this._lastRowRevEpoch !== revEpoch) {
      this._lastRowRevEpoch = revEpoch;
      this._rowEls.clear();
    }
    const rows = this.rows(project);
    this.end?.disconnect(); this.end = null;
    this.listEl.replaceChildren(); this.statusEl.replaceChildren();
    if (list?.error) {
      const error = list.error, text = error.code === "rate" && error.reset ? t("GitHub's rate limit is reached until {time}.", { time: new Date(error.reset).toLocaleTimeString() }) : error.message;
      const banner = node(this.statusEl, "div", "orbit-ui-banner", text); banner.dataset.tone = "warning";
    } else if (list?.at) node(this.statusEl, "div", "orbit-ui-meta", t("Updated {time}", { time: relativeTime(list.at) }));
    if (!rows) return this.empty(this.listEl, t("Loading…"));
    if (!rows.length) return this.empty(this.listEl, this.view.tab === "published" ? t("No page of this project is published yet.") : this.view.scope === "mine" ? t("Nothing here involves you.") : t("Nothing here."));
    let drawn = 0;
    const draw = () => {
      const count = nextCount(drawn, rows.length);
      for (let i = drawn; i < count; i++) {
        if (this.view.tab === "published") this.publishedRow(rows[i]);
        else this.itemRow(project, rows[i]);
      }
      drawn = count;
      this.end.update(rows.length - drawn);
    };
    this.end = sentinel(this.listEl, { root: this.contentEl, more: draw, label: left => t("Show {count} more", { count: left }) });
    draw();
  }
  itemRow(project, item) {
    const plugin = this.plugin;
    const metaInfo = item[ITEM_META] || indexItem(item);
    const requested = this.view.tab === "pulls" && metaInfo.requestedSet.has(lower(this.viewer()));
    const canTask = plugin.canCreateTask?.() ? 1 : 0;
    const nowBucket = Math.floor(Date.now() / 60000);
    const rowKey = `${project.id}|${this.view.tab}|${item.number}|${item.updated_at || ""}|${item.state}|${item.draft ? 1 : 0}|${item.comments || 0}|${requested ? 1 : 0}|${canTask}|${nowBucket}`;
    const cachedRow = this._rowEls.get(rowKey);
    if (cachedRow && !cachedRow.parentNode) {
      this.listEl.appendChild(cachedRow);
      return;
    }
    const row = node(this.listEl, "div", "orbit-ui-list-row orbit-projects-row");
    row.dataset.number = String(item.number);
    stateChip(row, item).classList.add("orbit-ui-list-chip");
    const main = node(row, "div", "orbit-projects-row-main");
    const title = titleButton(main, `${item.title} #${item.number}`, () => this.show({ project: project.id, number: item.number }));
    title.title = item.title;
    const meta = node(main, "div", "orbit-ui-list-meta orbit-ui-meta");
    node(meta, "span", "", `@${item.user?.login || "?"}`);
    node(meta, "span", "", t("updated {time}", { time: relativeTime(metaInfo.updatedMs) }));
    if (Number.isInteger(item.comments) && item.comments) node(meta, "span", "", t("{count} comments", { count: item.comments }));
    const people = node(row, "span", "orbit-ui-list-people");
    for (let i = 0; i < metaInfo.peopleLogins.length; i++) person(plugin, people, metaInfo.peopleLogins[i]);
    if (this.view.tab === "pulls") {
      const review = node(row, "span", "orbit-projects-review"), checks = node(row, "span", "orbit-projects-checks");
      if (requested) chip(review, t("Review requested"), "orange");
      if (item.state === "open") void plugin.pullExtras(project, item).then(extras => {
        if (!requested && extras.review) {
          review.replaceChildren();
          chip(review, extras.review === "approved" ? t("Approved") : t("Changes requested"), extras.review === "approved" ? "green" : "red");
        }
        if (extras.checks) {
          checks.replaceChildren();
          chip(checks, { success: t("Checks passed"), failure: t("Checks failed"), pending: t("Checks running") }[extras.checks], { success: "green", failure: "red", pending: "yellow" }[extras.checks]);
        }
      }, () => {});
    }
    itemActions(node(row, "span", "orbit-ui-list-actions"), plugin, project, item);
    if (this._rowEls.size >= 256) this._rowEls.delete(this._rowEls.keys().next().value);
    this._rowEls.set(rowKey, row);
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

module.exports = { VIEW_TYPE, ITEM_META, indexItem, ProjectsView };
