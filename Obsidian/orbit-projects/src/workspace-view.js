"use strict";

const { ItemView, TFile, Notice } = require("obsidian");
const { t, language } = require("../../orbit-core/runtime/i18n");
const { cacheAge } = require("../../orbit-core/runtime/cache-age");
const kit = require("../../orbit-core/collab/ui-kit");
const controls = require("../../orbit-core/ui/controls");
const { composingKey } = require("../../orbit-core/ui/composition");
const { statusLine, runBusy } = require("../../orbit-core/ui/loading");
const { frameScheduler, windowTiming } = require("../../orbit-core/runtime/frame");
const { leafVisible, whenVisible, pollWhileVisible, rebuildWhenMoved } = require("../../orbit-core/runtime/visibility");
const { repoHealthWidget } = require("../../orbit-core/projects/widgets");
const { folderNotes } = require("../../orbit-core/projects/smart-bind");
const { parsePublished, prepare, textHash, PROPERTY } = require("./publish");
const publications = () => require("./publications");
const { isGitHubCom } = require("./github");
const { VIEW_TYPE, VIEW_ICON, VIEW_PREFS_STORAGE_PREFIX, VIEW_PREFS_VERSION, viewPrefsKey, storedViewProject, sourceLabelOf } = require("./settings");
const parts = require("./view-parts");
const { ListPanel, REVALIDATE_AFTER_MS } = require("./list-view");
const { ItemPanel } = require("./detail-view");

const LIST_POLL_INTERVAL_MS = 60000;
const PUBLISHED_RESCAN_DELAY_MS = 120;
const STATUS_CLEAR_MS = 3000;
const CONNECT_DEADLINE_MS = 60000;
const TAB_IDS = ["pulls", "issues", "published"];
const STATES = ["open", "closed", "all"];
const SCOPES = ["mine", "everyone"];
const IGNORED_REASONS = new Set(["cards", "inbox"]);
const PATH_COLLATOR = { compare: (a, b) => (PATH_COLLATOR.collator ||= new Intl.Collator()).compare(a, b) };
const valid = (list, v, fb) => (list.includes(v) ? v : fb);
const lower = v => String(v || "").toLowerCase();

function makeSeg(parent, group, opts) {
  const c = kit.segmented(parent, opts);
  c.el.dataset.group = group;
  for (const o of c.el.children) if (o.dataset.id) o.dataset[group] = o.dataset.id;
  return c;
}

class ProjectsView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    Object.assign(this, {
      plugin, view: { project: "", tab: "pulls", state: "open", scope: "mine", filter: "" },
      detail: null, published: null, item: null, cancelDraw: null, cancelVisible: null, focusAfterDraw: null,
      publishedMemo: new Map(), panels: new Map(), sections: new Map(), countMemo: new Map(), loadedKeys: new Set(),
      publishedStale: true, closed: true, shownMode: "", drawnKeys: {},
    });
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

  getEphemeralState() {
    const project = this.item?.project ?? this.current();
    return { ...super.getEphemeralState?.(), orbitProjects: {
      filter: this.search?.input.value ?? this.view.filter,
      detail: this.detail && project ? { project: project.id, repo: project.repo, number: this.detail.number } : null,
    } };
  }
  setEphemeralState(state) {
    super.setEphemeralState?.(state);
    const saved = state?.orbitProjects;
    if (typeof saved?.filter !== "string") return;
    this.view.filter = saved.filter;
    this.search?.set(saved.filter);
    const d = saved.detail, project = this.current();
    if (project && d?.project === project.id && d.repo === project.repo && Number.isSafeInteger(d.number) && d.number > 0) {
      this.detail = { project: d.project, repo: d.repo, number: d.number };
    }
    this.invalidate();
  }

  onOpen() {
    rebuildWhenMoved(this);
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
    this.resumeAge = null;
    for (const k of ["cancelDraw", "cancelVisible", "stopPolling"]) { this[k]?.(); this[k] = null; }
    this.cancelPublished?.();
    for (const off of this.listeners || []) off();
    this.listeners = [];
    this.teardown();
    return Promise.resolve();
  }

  listen(target, type, fn) {
    if (!target?.addEventListener) return;
    target.addEventListener(type, fn);
    (this.listeners ||= []).push(() => target.removeEventListener(type, fn));
  }

  data() { return this.plugin.data; }
  viewer() { return this.plugin.connection.state().login || this.plugin.actor(); }
  shownNow() { return !this.closed && leafVisible(this); }
  current() {
    const p = this.plugin;
    return p.project(this.view.project) || p.project(this.lastProject()) || p.project(p.settings.lastProject) || p.projects()[0] || null;
  }
  checkDetail() {
    if (!this.detail || this.plugin.bindingsProblem) return;
    const project = this.current();
    if (project && project.id === this.detail.project && project.repo === this.detail.repo) return;
    this.detail = null;
    this.item?.dispose();
    this.item = null;
    new Notice(t("The project changed; choose the item again."));
  }
  mode() {
    const p = this.plugin;
    return p.identityPending() ? "identity" : !p.hasProjects() ? "none" : !p.settings.source ? "connect" : this.detail ? "item" : "list";
  }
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
    this.headerEl = kit.el(content, "div", "orbit-projects-header op-hd");
    this.bar = kit.toolbar(this.headerEl);
    this.bar.el.classList.add("op-bar");
    this.switcher = controls.menuButton(this.bar.start, {
      label: t("Project"), icon: VIEW_ICON, quiet: true, flush: true, field: "project", options: [], onChange: id => this.pick({ project: id }),
    });
    this.tabs = makeSeg(this.bar.start, "tab", {
      options: [
        { id: "pulls", label: t("Pull requests"), icon: "git-pull-request" },
        { id: "issues", label: t("Issues"), icon: "circle-dot" },
        { id: "published", label: t("Published"), icon: "upload" },
      ],
      value: this.view.tab, label: t("Lists"), collapse: true, onChange: id => this.pick({ tab: id }),
    });
    this.search = kit.search(this.bar.end, { placeholder: t("Filter by title, number, author or label"), value: this.view.filter, onInput: s => this.setFilter(s) });
    this.search.el.dataset.group = "filter";
    this.search.input.dataset.field = "filter";
    this.freshness = controls.freshness(this.bar.end, { onRefresh: () => { void this.refresh(true); } });
    this.freshness.el.dataset.fold = "1";
    const act = kit.iconButton(this.bar.end, { icon: "more-vertical", label: t("Project actions"), onClick: e => this.openActions(e) });
    Object.assign(act.dataset, { action: "project-actions", fold: "0" });
    this.primary = null;
    this.sub = kit.toolbar(this.headerEl, { sub: true });
    this.sub.el.classList.add("orbit-projects-controls");
    this.scopeControl = makeSeg(this.sub.start, "scope", {
      options: [{ id: "mine", label: t("Related to me") }, { id: "everyone", label: t("Everyone") }],
      value: this.view.scope, label: t("Scope"), onChange: id => this.pick({ scope: id }),
    });
    this.stateControl = makeSeg(this.sub.start, "state", {
      options: [{ id: "open", label: parts.stateWord("Open") }, { id: "closed", label: parts.stateWord("Closed") }, { id: "all", label: t("All") }],
      value: this.view.state, label: t("State"), onChange: id => this.pick({ state: id }),
    });
    this.repoSlot = kit.el(this.sub.end, "span", "op-slot");
    this.folderSlot = kit.el(this.sub.end, "span", "op-slot");
    this.accountSlot = kit.el(this.sub.end, "span", "op-slot");
    this.bannersEl = kit.el(content, "div", "op-ban op-col");
    this.status = statusLine(this.bannersEl);
    this.bodyEl = kit.el(content, "div", "op-body");
    this.drawnKeys = {};
    this.shownProjects = null;
  }

  teardown() {
    for (const p of this.panels.values()) p.dispose();
    this.panels.clear();
    parts.destroyAll(this, ["item", "freshness", "tabs", "scopeControl", "stateControl", "search", "sub", "bar", "switcher"]);
    this.item = null;
    this.publishedMemo.clear();
    this.sections.clear();
    this.shownMode = "";
    this.contentEl.replaceChildren();
  }

  relabel() { if (!this.closed) { this.teardown(); this.build(); this.invalidate(); } }

  invalidate() {
    if (this.closed || this.cancelDraw) return;
    this.cancelDraw = frameScheduler(this.contentEl.ownerDocument.defaultView).write(() => { this.cancelDraw = null; this.draw(); });
  }

  draw() {
    this.cancelDraw?.();
    this.cancelDraw = null;
    if (this.closed || !this.headerEl) return;
    if (!this.shownNow() && !this.cancelVisible) {
      this.cancelVisible = whenVisible(this, () => { this.cancelVisible = null; this.invalidate(); });
    }
    this.checkDetail();
    const mode = this.mode();
    const project = this.current();
    this.drawHeader(mode, project);
    this.drawBanners(mode, project);
    this.drawBody(mode, project);
    this.drawFreshness(mode);
    if (this.resumeAge != null && this.shownNow()) this.refreshWhenVisible(this.resumeAge);
    if (this.focusAfterDraw !== null && mode === "list") {
      const k = this.focusAfterDraw;
      this.focusAfterDraw = null;
      const panel = this.panels.get(this.view.tab);
      panel?.nav.focus(panel.rowKey(k));
    }
  }

  drawHeader(mode, project) {
    const plugin = this.plugin;
    const projects = plugin.projects();
    const { tab, state, scope } = this.view;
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
      const c = project ? this.countFor(id, project) : null;
      const txt = c === null ? "" : `${c}${this.listOf(id, project)?.continues ? "+" : ""}`;
      parts.onceKey(this.drawnKeys, `count:${id}`, txt, null, () => this.tabs.setCount(id, txt));
    }
    this.scopeControl.el.hidden = this.stateControl.el.hidden = tab === "published";
    const kind = !project || tab === "published" ? "" : tab === "pulls" ? "pull" : "issue";
    parts.onceKey(this.drawnKeys, "primary", `${kind}|${language()}`, null, () => {
      this.primary?.remove();
      this.primary = kind ? kit.button(this.bar.end, {
        label: kind === "pull" ? t("New pull request") : t("New issue"), icon: "plus", variant: "primary", onClick: () => this.openNew(kind),
      }) : null;
      if (this.primary) {
        this.primary.dataset.action = kind === "pull" ? "new-pull" : "new-issue";
        this.primary.dataset.fold = "2";
      }
      this.bar.fit();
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
      const chip = kit.valueChip(this.folderSlot, {
        icon: project.broken ? "folder-x" : "folder", value: project.folder,
        title: project.broken ? t("The folder does not exist.") : `${project.folder} \u2192 ${project.repo}`,
        onOpen: project.broken ? undefined : () => this.revealFolder(project),
      });
      chip.classList.add("orbit-projects-folder-badge");
      chip.dataset.folder = project.folder;
    });
    const st = plugin.connection.state();
    const actor = plugin.actor();
    const cross = Boolean(st.connected && actor && st.login && lower(actor) !== lower(st.login));
    parts.onceKey(this.drawnKeys, "account", cross ? `${actor}|${st.login}|${st.source || plugin.settings.source}|${st.resolvedSource || ""}|${language()}` : "", this.accountSlot, () => {
      if (!cross) return;
      controls.chip(this.accountSlot, {
        text: `TeamHub @${actor} · GitHub @${st.login}`, tone: "accent",
        title: t("Connected to GitHub as @{login} via {source}", { login: st.login, source: sourceLabelOf(st.source || plugin.settings.source, st.resolvedSource) }),
      }).classList.add("orbit-projects-connection-chip");
    });
  }

  publishedFor(project, scan = this.published) {
    return project && scan?.project === project.id && scan.repo === project.repo && scan.folder === project.folder ? scan : null;
  }

  listOf(tab, project) { return project && tab !== "published" ? this.data().list({ repo: project.repo, kind: tab, state: this.view.state }) : null; }

  countFor(tab, project) {
    if (tab === "published") return this.publishedFor(project)?.rows.length ?? null;
    const list = this.listOf(tab, project);
    if (!list.items) return null;
    if (this.view.scope === "everyone") return list.items.length;
    const viewer = this.viewer();
    const session = this.plugin.reviewedThisSession;
    const memo = this.countMemo.get(tab);
    if (memo?.items === list.items && memo.viewer === viewer && memo.reviews === session?.size) return memo.count;
    const count = list.items.reduce((n, e) => n + (parts.involves(e, viewer, session) ? 1 : 0), 0);
    this.countMemo.set(tab, { items: list.items, viewer, reviews: session?.size, count });
    return count;
  }

  drawBanners(mode, project) {
    const plugin = this.plugin;
    const s = mode === "list" || mode === "item" ? this.data().status() : null;
    const { tab, state } = this.view, list = mode === "list" ? this.listOf(tab, project) : null;
    const specs = [
      plugin.bindingsProblem && { key: "bindings", ...plugin.bindingNotice() },
      project?.broken && s && {
        key: `folder:${project.folder}`, tone: "error", icon: "folder-x", text: t("The folder {folder} does not exist.", { folder: project.folder }),
        actions: plugin.isMaintainer() ? [{ label: t("Edit repository binding…"), action: "edit-binding", onClick: () => plugin.openBindModal({ existing: project }) }] : [],
      },
      s?.offline && {
        key: "offline", tone: "warning", icon: "wifi-off", text: t("Offline: showing the saved list."),
        actions: [{ label: t("Retry"), icon: "rotate-cw", action: "retry", onClick: () => { void this.refresh(true); } }],
      },
      !s?.offline && s?.blockedUntil > Date.now() && {
        key: `limited:${s.blockedUntil}`, tone: "warning", icon: "gauge",
        text: t("GitHub's request limit is reached until {time}; showing the saved list.", { time: new Date(s.blockedUntil).toLocaleTimeString() }),
      },
      list?.continues && {
        key: `newest:${project.repo}|${tab}|${state}`, tone: "info", text: t("Only the newest {count} are loaded here; older ones are on GitHub.", { count: list.items.length }),
        actions: [{ label: t("Open on GitHub"), icon: "external-link", action: "github", onClick: () => this.openExternal(parts.listUrl(project.repo, tab, state, plugin.settings.apiBase)) }],
      },
    ].filter(Boolean);
    parts.onceKey(this.drawnKeys, "banners", `${specs.map(x => `${x.key}:${x.text}`).join("\n")}|${language()}`, null, () => {
      for (const n of [...this.bannersEl.children]) if (n !== this.status.el) n.remove();
      for (const x of specs) {
        const b = controls.banner(this.bannersEl, { tone: x.tone, icon: x.icon, text: x.text, actions: x.actions || [] });
        b.el.dataset.banner = x.key.split(":")[0];
        this.bannersEl.insertBefore(b.el, this.status.el);
      }
    });
  }

  sectionFor(mode) {
    let sec = this.sections.get(mode);
    if (!sec) {
      sec = kit.el(this.bodyEl, "div", "");
      sec.dataset.mode = mode;
      this.sections.set(mode, sec);
    }
    return sec;
  }

  panelFor(tab) {
    let p = this.panels.get(tab);
    if (!p) { p = new ListPanel(this, tab, this.sectionFor("list")); this.panels.set(tab, p); }
    return p;
  }

  drawBody(mode, project) {
    if (mode !== this.shownMode) {
      const leaving = this.shownMode;
      this.shownMode = mode;
      for (const [n, sec] of this.sections) sec.hidden = n !== mode;
      if (mode === "item") this.bodyEl.scrollTop = 0;
      else if (mode === "list" && leaving === "item") this.bodyEl.scrollTop = this.listScroll || 0;
    }
    const sec = this.sectionFor(mode);
    sec.hidden = false;
    if (mode !== "item" && this.item) { this.item.dispose(); this.item = null; }
    if (mode === "list") this.drawList();
    else if (mode === "item") this.drawItem(sec, project);
    else if (mode === "connect") this.drawConnect(sec);
    else if (mode === "none") this.drawNone(sec);
    else this.drawIdentity(sec);
  }

  drawList() {
    const tab = this.view.tab;
    const panel = this.panelFor(tab);
    for (const [k, other] of this.panels) other.show(k === tab);
    if (tab === "published" && this.publishedStale && this.published && panel.requestedKey === panel.key() && this.shownNow()) {
      void panel.scanPublished(this.current());
    }
    panel.update();
  }

  drawItem(sec, project) {
    if (!project) { this.detail = null; this.drawList(); return; }
    const n = this.detail.number;
    if (!this.item || this.item.number !== n || this.item.repo !== project.repo) {
      this.item?.dispose();
      this.item = new ItemPanel(this, sec, project, n);
      this.item.update();
      if (this.shownNow()) void this.item.load();
      else this.itemWaiting = true;
      return;
    }
    if (this.itemWaiting && this.shownNow()) { this.itemWaiting = false; void this.item.load(); }
    this.item.update();
  }

  drawConnect(sec) {
    const plugin = this.plugin;
    const actor = plugin.actor();
    const github = isGitHubCom(plugin.settings.apiBase);
    parts.onceKey(this.drawnKeys, "connect", `${actor}|${plugin.settings.apiBase}|${language()}`, sec, () => {
      const box = kit.empty(sec, { icon: "plug", text: t("Connect GitHub to see this project's issues and pull requests and to review with your own account.") });
      const actions = kit.el(box, "div", "op-wrap op-center");
      this.connectButton = null;
      if (github) {
        this.connectButton = kit.button(actions, {
          label: actor ? t("Connect synced account (@{actor})", { actor }) : t("Connect automatically"),
          variant: "primary", onClick: () => { void this.connectAutomatically(); },
        });
        this.connectButton.dataset.action = "connect-auto";
        kit.button(actions, { label: t("Other ways…"), variant: "quiet", onClick: () => plugin.openConnect() }).dataset.action = "connect";
      } else {
        kit.button(actions, { label: t("Connect GitHub…"), variant: "primary", onClick: () => plugin.openConnect() }).dataset.action = "connect";
      }
      const hint = statusLine(box);
      hint.el.dataset.role = "connect-hint";
      this.connectHint = hint;
      if (github) {
        void Promise.resolve(plugin.probeLocalSources()).then(p => {
          if (hint.el.isConnected && p?.available && hint.el.dataset.tone !== "error" && !plugin.settings.source) {
            hint.set(actor
              ? t("Detected local Git/GitHub CLI credentials for @{actor} — click to enable in one step.", { actor })
              : t("Detected local Git/GitHub CLI credentials on this device — click to enable in one step."));
          }
        }, () => null);
      }
    });
  }

  drawNone(sec) {
    const plugin = this.plugin;
    const m = plugin.isMaintainer();
    parts.onceKey(this.drawnKeys, "none", `${m ? 1 : 0}|${plugin.bindingsWaiting}|${language()}`, sec, () => {
      if (plugin.bindingsWaiting) return;
      const box = kit.empty(sec, m ? {
        icon: VIEW_ICON,
        text: t("No project folder is bound to a repository yet. Bind a vault folder to its GitHub repository to start reviewing pull requests and tracking issues."),
        action: { label: t("Bind GitHub repository…"), icon: "git-branch", variant: "primary", onClick: () => plugin.openBindModal() },
      } : {
        icon: VIEW_ICON, text: t("No project folder is bound to a repository yet. Maintainers bind them in the Orbit Projects settings."),
      });
      if (!m) return;
      parts.markAction(box, "bind");
      void require("./bindings").suggestBindings(this.app, plugin.projectsMap).then(list => {
        if (!box.isConnected || !list.length) return;
        const row = kit.el(box, "div", "op-wrap op-center");
        for (const s of list.slice(0, 4)) {
          kit.button(row, { label: `${s.folder} \u2192 ${s.repo}`, size: "small", variant: "quiet", onClick: () => plugin.openBindModal({ folder: s.folder, repo: s.repo }) });
        }
      }).catch(() => null);
    });
  }

  drawIdentity(sec) {
    const prob = this.plugin.identityProblem();
    parts.onceKey(this.drawnKeys, "identity", `${prob}|${language()}`, sec, () => {
      if (!prob) kit.empty(sec, { icon: "user-round", text: t("Waiting for Orbit Identity before connecting or publishing.") });
      else parts.markAction(kit.empty(sec, {
        icon: "user-round-x", text: prob, action: { label: t("Open Identity status"), icon: "user-round", onClick: () => this.plugin.openIdentityStatus() },
      }), "identity-status");
    });
  }

  drawFreshness(mode) {
    let next = { state: "fresh", at: undefined };
    if (mode === "identity") next = { state: "waiting", text: t("Waiting for Orbit Identity…") };
    else if (this.plugin.bindingsWaiting) next = { state: "waiting", text: this.plugin.bindingNotice().text };
    else if (mode === "list" || mode === "item") {
      const s = this.data().status();
      const shown = mode === "item" ? this.item?.status() : this.panels.get(this.view.tab)?.status();
      next = s.offline ? { state: "offline" }
        : s.blockedUntil > Date.now() ? { state: "limited", text: t("Request limit reached until {time}", { time: new Date(s.blockedUntil).toLocaleTimeString() }) }
        : shown?.busy ? { state: "loading" }
        : shown?.error ? { state: "error" }
        : shown?.fetchedAt ? { state: cacheAge(shown.fetchedAt) > parts.STALE_AFTER_MS ? "stale" : "fresh", at: shown.fetchedAt }
        : next;
    }
    const key = `${next.state}|${next.at || ""}|${next.text || ""}`;
    parts.onceKey(this.drawnKeys, "freshness", key, null, () => this.freshness.set(next));
    if (mode === "item" && this.item && (this.drawnKeys.itemFreshness !== key || this.drawnKeys.itemFreshnessOf !== this.item)) {
      this.drawnKeys.itemFreshness = key;
      this.drawnKeys.itemFreshnessOf = this.item;
      this.item.freshness.set(next);
    }
  }

  onChanged(d) {
    const { reason = "", keys = [] } = d && typeof d === "object" ? d : {};
    if (this.closed || IGNORED_REASONS.has(reason)) return;
    if (reason === "bindings") this.checkDetail();
    if (this.builtLanguage !== language()) { this.relabel(); return; }
    const p = this.current();
    if (["lists", "items", "links", "repos"].includes(reason)) {
      const r = lower(p?.repo);
      if (p && keys.length && !keys.some(k => k === r || k.startsWith(`${r}|`) || k.startsWith(`${r}#`))) return;
    }
    if (!reason || reason === "published" || reason === "bindings") this.publishedStale = true;
    if (reason === "lists" || reason === "items") this.updatePublishedPulls(p);
    if (reason === "bindings" && this.published) {
      const pub = this.publishedFor(p);
      if (!pub) this.published = null;
      else pub.rows = pub.rows.filter(row => this.plugin.projectOf(row.file.path)?.id === p.id);
    }
    if (reason === "links") this.item?.forgetLinks();
    if (reason === "connection" || reason === "identity") {
      const session = this.plugin.sessionKey?.();
      if (session !== this.drawnSession) {
        this.drawnSession = session;
        this.published = null;
        this.loadedKeys.clear();
        this.countMemo.clear();
        this.drawnKeys.repoRequested = "";
        this.item?.dispose();
        this.item = null;
        for (const panel of this.panels.values()) panel.dispose();
        this.panels.clear();
      }
    }
    if (reason === "connection" && this.data().connected()) {
      for (const panel of this.panels.values()) if (panel.load.snapshot.phase === "error") panel.requestedKey = "";
      if (this.item?.loader.snapshot.phase === "error") this.itemWaiting = true;
    }
    this.invalidate();
  }

  onWindowFocus() { this.refreshWhenVisible(REVALIDATE_AFTER_MS); }
  onOnline() { this.refreshWhenVisible(0); }

  refreshWhenVisible(age) {
    if (this.closed) return;
    const threshold = Math.min(this.resumeAge ?? age, age);
    if (!this.shownNow()) {
      this.resumeAge = threshold;
      this.invalidate();
      return;
    }
    this.resumeAge = null;
    const mode = this.mode();
    const shown = mode === "item" ? this.item?.status() : mode === "list" ? this.panels.get(this.view.tab)?.status() : null;
    const project = this.current();
    if (project && shown) void this.plugin.repoStates?.revalidate(project.repo);
    if (shown && cacheAge(shown.fetchedAt) >= threshold) void this.revalidate({ quiet: true });
  }

  onNoteChange(file, oldPath) {
    if (typeof file?.path === "string") this.publishedMemo.delete(file.path);
    if (typeof oldPath === "string") this.publishedMemo.delete(oldPath);
    const p = !this.closed && this.view.tab === "published" && !this.detail ? this.current() : null;
    if (!p) return;
    const hit = x => typeof x === "string" && ((x.endsWith(".md") && this.plugin.projectOf(x)?.id === p.id) || (x.endsWith(".json") && publications().isPublicationPath(x)));
    if (!hit(file?.path) && !hit(oldPath)) return;
    const win = this.contentEl.ownerDocument.defaultView;
    this.cancelPublished?.();
    this.cancelPublished = windowTiming(win).later(() => { this.cancelPublished = null; this.publishedStale = true; this.invalidate(); }, PUBLISHED_RESCAN_DELAY_MS);
  }

  onContentClick(e) {
    const pre = e.target?.closest?.(".orbit-projects-html pre");
    if (pre && this.contentEl.contains(pre) && !e.target?.closest?.("a")) {
      if (this.contentEl.ownerDocument.defaultView?.getSelection?.()?.toString()) return;
      void this.copyText(pre.textContent || "", t("Code copied."));
      return;
    }
    const link = e.target?.closest?.("a.external-link");
    if (link && this.contentEl.contains(link)) { e.preventDefault(); this.openExternal(link.getAttribute("href")); }
  }

  onKeydown(e) {
    if (e.defaultPrevented || composingKey(e) || e.metaKey || e.ctrlKey) return;
    const typing = e.target?.closest?.("input, textarea, select, [contenteditable='true'], .orbit-ui-composer");
    if (this.detail) {
      if (!typing && (e.key === "Escape" || (e.key === "ArrowLeft" && e.altKey))) { e.preventDefault(); this.closeDetail(); }
      else if (!typing && !e.altKey && !e.shiftKey) {
        const map = { c: () => this.item?.composer?.focus?.(), r: () => { void this.refresh(true); }, x: () => this.openExternal(this.item?.url()) };
        if (map[e.key]) { e.preventDefault(); map[e.key](); }
      }
      return;
    }
    if (this.mode() !== "list" || typing || e.altKey || e.shiftKey) return;
    const listKeys = {
      "/": () => this.search.input.focus(),
      r: () => { void this.refresh(true); },
      m: () => { if (this.view.tab !== "published") this.pick({ scope: this.view.scope === "mine" ? "everyone" : "mine" }); },
      1: () => this.pick({ tab: TAB_IDS[0] }), 2: () => this.pick({ tab: TAB_IDS[1] }), 3: () => this.pick({ tab: TAB_IDS[2] }),
    };
    if (listKeys[e.key]) { e.preventDefault(); listKeys[e.key](); return; }
    if (e.key === "j" || e.key === "k") {
      const rows = [...(this.panels.get(this.view.tab)?.rowsEl.querySelectorAll(".orbit-projects-row") || [])];
      const cur = rows.indexOf(this.contentEl.ownerDocument.activeElement?.closest?.(".orbit-projects-row"));
      const next = rows[e.key === "j" ? Math.min(rows.length - 1, cur + 1) : Math.max(0, cur - 1)];
      if (next) { e.preventDefault(); next.focus?.(); }
    }
  }

  revalidate({ quiet = false, force = false } = {}) {
    if (this.closed) return Promise.resolve(null);
    const mode = this.mode();
    if (mode === "item") return this.item ? this.item.load({ quiet, force }) : Promise.resolve(null);
    return mode === "list" ? this.panelFor(this.view.tab).loadNow({ quiet, force }) : Promise.resolve(null);
  }
  refresh(force = false) { return this.revalidate({ force: Boolean(force) }); }

  show({ project, number } = {}) {
    if (project !== undefined && !this.plugin.project(project)) throw new Error(t("This project or repository is no longer bound; nothing was opened."));
    const changed = typeof project === "string" && Boolean(project) && project !== this.current()?.id;
    if (typeof project === "string" && project) { this.view.project = project; this.rememberProject(project); }
    if (Number.isInteger(number)) return this.openItem(number);
    if (number === null || changed) this.detail = null;
    this.invalidate();
  }
  openItem(n) {
    const project = this.current();
    if (!project || !Number.isInteger(n)) return;
    if (!this.detail) this.listScroll = this.bodyEl?.scrollTop || 0;
    this.detail = { number: n, repo: project.repo, project: project.id };
    this.invalidate();
  }
  closeDetail() {
    const n = this.detail?.number;
    this.detail = null;
    this.focusAfterDraw = Number.isInteger(n) ? String(n) : null;
    this.invalidate();
    const p = this.panels.get(this.view.tab);
    if (p?.outdated()) void p.loadNow({ quiet: true });
  }
  pick(patch = {}) {
    const next = {
      ...this.view,
      ...(typeof patch.project === "string" && patch.project ? { project: patch.project } : {}),
      ...(patch.tab ? { tab: valid(TAB_IDS, patch.tab, this.view.tab) } : {}),
      ...(patch.state ? { state: valid(STATES, patch.state, this.view.state) } : {}),
      ...(patch.scope ? { scope: valid(SCOPES, patch.scope, this.view.scope) } : {}),
    };
    const changed = next.project !== (this.current()?.id || "");
    Object.assign(this.view, next);
    if (changed) { this.rememberProject(next.project); this.detail = null; this.publishedStale = true; }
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
    const plugin = this.plugin;
    const fail = e => { hint?.set(require("./action-error").projectError(plugin.app, e, "connect-auto"), { tone: "error" }); if (e?.code === "actor-mismatch") plugin.openConnect(); };
    this.connecting = runBusy(this.connectButton?.isConnected ? this.connectButton : null, async () => {
      hint?.set(t("Checking with GitHub…"));
      try { await plugin.connect({ source: "auto" }); hint?.clear(); } catch (e) { fail(e); }
    }, { deadlineMs: CONNECT_DEADLINE_MS }).catch(fail).finally(() => { this.connecting = null; });
    return this.connecting;
  }

  createTask(e) { const p = this.current(); return p && e ? this.plugin.run(() => this.plugin.createTask(p, e)) : Promise.resolve(null); }
  copyText(text, done) {
    return parts.copyText(this.contentEl.ownerDocument.defaultView, text).then(ok => {
      if (!this.closed) this.status.set(ok ? done : t("The link could not be copied."), { tone: ok ? "success" : "error", clearAfterMs: STATUS_CLEAR_MS });
      return ok;
    });
  }
  copyLink(url) { return url ? this.copyText(url, t("Link copied.")) : Promise.resolve(false); }
  openExternal(href) { return parts.openExternal(this.contentEl.ownerDocument.defaultView, href); }
  openNote(file) { if (file instanceof TFile) void this.app.workspace.getLeaf(false)?.openFile(file); }
  openNew(kind) { const p = this.current(); if (p) this.openExternal(`${parts.webBase(this.plugin.settings.apiBase)}/${p.repo}/${kind === "pull" ? "compare" : "issues/new"}`); }
  revealFolder(p) {
    const f = this.app.vault.getAbstractFileByPath(p.folder);
    const ex = this.app.workspace.getLeavesOfType("file-explorer")[0];
    if (f && typeof ex?.view?.revealInFolder === "function") { ex.view.revealInFolder(f); void this.app.workspace.revealLeaf(ex); }
  }

  openActions(event) {
    const plugin = this.plugin;
    const p = this.current();
    const url = p ? `${parts.webBase(plugin.settings.apiBase)}/${p.repo}` : "";
    parts.popupMenu(event, [
      p && [t("Open on GitHub"), "external-link", () => this.openExternal(url)],
      p && [t("Copy repository link"), "link", () => { void this.copyLink(url); }],
      p && !p.broken && [t("Show the project folder"), "folder", () => this.revealFolder(p)],
      [t("Connect GitHub…"), "plug", () => plugin.openConnect()],
      ...(plugin.isMaintainer() ? [
        "-",
        p && [t("Edit repository binding…"), "git-branch", () => plugin.openBindModal({ existing: p })],
        [t("Bind GitHub repository…"), "git-branch", () => plugin.openBindModal()],
      ] : []),
    ]);
  }

  updatePublishedPulls(project) {
    const pub = this.publishedFor(project);
    if (!pub) return;
    const pulls = this.data().list({ repo: project.repo, kind: "pulls", state: "open" }).items;
    if (pub.pulls === pulls) return;
    pub.pulls = pulls;
    const open = new Set((pulls || []).filter(p => p.state === "open").map(p => p.number));
    pub.rows = pub.rows.map(row => ({ ...row, open: lower(row.info.repo) === lower(project.repo) && open.has(row.info.pr) }));
  }

  async loadPublished(project, signal) {
    const files = folderNotes(this.app, project.folder, 5000, f => this.plugin.projectOf(f.path)?.id === project.id);
    const rows = [];
    const seen = new Set();
    let records = new Map();
    try { records = await publications().latestPublications(this.plugin); } catch {}
    for (const file of files) {
      if (signal?.aborted) return;
      const rec = records.get(file.path) || null;
      const rawProp = rec ? `record:${rec.id}` : this.plugin.frontmatterOf(file)?.[PROPERTY];
      if (!rawProp || typeof rawProp !== "string") continue;
      const stamp = Number.isFinite(file.stat?.mtime) && Number.isFinite(file.stat?.size) ? `${file.stat.mtime}:${file.stat.size}` : "";
      const prev = this.publishedMemo.get(file.path);
      if (stamp && prev?.stamp === stamp && prev.rawProp === rawProp) {
        if (prev.info) { seen.add(file.path); rows.push({ file, info: prev.info, changed: prev.changed }); }
        continue;
      }
      const info = prev?.rawProp === rawProp ? prev.info : rec ? publications().publicationInfo(rec) : parsePublished(rawProp);
      if (!info) { if (stamp) this.publishedMemo.set(file.path, { stamp, rawProp, info: null, raw: null, changed: false }); continue; }
      seen.add(file.path);
      let changed = true;
      try {
        const raw = await this.app.vault.cachedRead(file);
        if (signal?.aborted) return;
        if (!stamp && prev && !prev.stamp && prev.raw === raw && prev.info?.hash === info.hash) changed = prev.changed;
        else {
          changed = textHash(prepare(raw).text) !== info.hash;
          this.publishedMemo.set(file.path, { stamp, rawProp, info, raw: stamp ? null : raw, changed });
        }
      } catch {}
      rows.push({ file, info, changed });
    }
    const scan = { project: project.id, rows, at: Date.now(), repo: project.repo, folder: project.folder };
    if (signal?.aborted || !this.publishedFor(this.current(), scan)) return;
    for (const p of [...this.publishedMemo.keys()]) if (!seen.has(p) && this.plugin.projectOf(p)?.id === project.id) this.publishedMemo.delete(p);
    rows.sort((a, b) => Number(b.changed) - Number(a.changed) || PATH_COLLATOR.compare(a.file.path, b.file.path));
    this.published = scan;
    this.updatePublishedPulls(project);
  }
}

module.exports = {
  VIEW_TYPE, VIEW_ICON, VIEW_PREFS_STORAGE_PREFIX, VIEW_PREFS_VERSION,
  LIST_POLL_INTERVAL_MS, PUBLISHED_RESCAN_DELAY_MS, ProjectsView,
};
