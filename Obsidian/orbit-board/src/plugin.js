"use strict";

const { Plugin, Notice, TFile } = require("obsidian");
const permissions = require("../../orbit-collab-core/permissions");
const { t, configureI18n, registerCatalogs, languageResolver } = require("../../orbit-core/runtime/i18n");
const { createLogger } = require("../../orbit-collab-core/diagnostics");
const { followLayout } = require("../../orbit-collab-core/store-layout");

const pluginData = () => require("../../orbit-core/runtime/plugin-data");

const VIEW_TYPE = "orbit-board";
const pluginApi = (app, id) => { try { return app?.plugins?.plugins?.[id]?.api || null; } catch { return null; } };
const ui = () => require("./ui");
const readModel = () => require("./read-model");
const viewOptionsMod = () => require("./view-options");
const sharedTab = () => require("../../orbit-core/collab/shared-tab");

registerCatalogs([
  () => require("../../orbit-core/locales/collab/board"),
  () => require("../../orbit-core/locales/collab/board-tasks"),
  () => require("../../orbit-core/locales/collab/board-panels"),
  () => require("../../orbit-core/locales/collab/board-posts"),
  () => require("../../orbit-core/locales/collab/board-links"),
  () => require("../../orbit-core/locales/collab/board-view"),
  () => require("../../orbit-core/locales/collab/board-whiteboard"),
  () => require("../../orbit-core/locales/collab/common"),
  () => require("../../orbit-core/locales/collab/ui-dialogs"),
  () => require("../../orbit-core/locales/collab/ui-widgets"),
  () => require("../../orbit-core/locales/collab/reviews"),
  () => require("../../orbit-core/locales/collab/discussion"),
  () => require("../../orbit-core/locales/shared/loading"),
  () => require("../../orbit-core/locales/shared/plugin-data"),
  () => require("../../orbit-core/locales/shared/controls"),
  () => require("../../orbit-core/locales/shared/overlay"),
  () => require("../../orbit-core/locales/shared/keyed-list"),
  () => require("./catalog").LOCAL_CATALOG,
]);

const ORBIT_SHARED = Symbol.for("orbit.shared.v1");
const STARTUP_REGISTRY = Symbol.for("orbit.startup.v1");
const COMMANDS = [
  ["open-board", "Open board", p => p.openBoard()],
  ["new-task", "New task", p => p.openNewTask()],
  ["refresh-board", "Refresh shared tasks", p => p.refreshNow()],
];

const EMPTY_MAP = new Map();
const ballotIndexCache = new WeakMap();

const providerId = api => readModel().providerId(api);
const readNumber = fn => readModel().readNumber(fn);
const readText = fn => readModel().readText(fn);
const invoke = fn => readModel().invoke(fn);
const isTab = id => viewOptionsMod().isTab(id);
const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const actionText = (label, message) => t("{field}: {value}", { field: t(label), value: t(message) });
const workspaceBlocks = api => api?.workspace?.quarantined === undefined && (api?.workspace?.diagnostics || []).length > 0;
const membersOf = api => api.getMembers ? api.getMembers().map(m => ({ id: m.id, values: { label: m.label, aliases: m.aliases || [] }, conflicts: {} })) : api.list("member");

function sharedRouter(app) {
  if (!app || typeof app !== "object") return null;
  const shared = app[ORBIT_SHARED] ||= {};
  if (shared.router && typeof shared.router.register === "function") return shared.router;
  const routes = new Map();
  return shared.router = {
    register(route, handler, owner) {
      const entry = { handler, owner };
      routes.set(route, entry);
      return () => { if (routes.get(route) === entry) routes.delete(route); };
    },
    has: route => routes.has(route),
    async open(route, payload, options) {
      const entry = routes.get(route);
      if (!entry) return false;
      await entry.handler(payload, options);
      return true;
    },
  };
}

function cachedBallots(ballots) {
  if (!Array.isArray(ballots) || !ballots.length) return EMPTY_MAP;
  let map = ballotIndexCache.get(ballots);
  if (map) return map;
  map = readModel().indexBallots(ballots);
  ballotIndexCache.set(ballots, map);
  return map;
}

function quarantined(api) {
  const svc = api?.workspace;
  const val = svc?.quarantined;
  if (val === undefined) return null;
  let list;
  try { list = typeof val === "function" ? val.call(svc) : val; } catch { return []; }
  const items = list instanceof Map ? [...list.keys()] : list instanceof Set ? [...list] : Array.isArray(list) ? list : [];
  return [...new Set(items.map(i => typeof i === "string" ? i : i?.path).filter(p => typeof p === "string" && p))].sort();
}

function statusView(plugin, control) {
  const ws = plugin.app?.workspace;
  const views = (ws?.getLeavesOfType?.(VIEW_TYPE) || []).map(l => l.view).filter(v => typeof v?.showStatus === "function");
  if (control) return views.find(v => v.contentEl?.contains?.(control)) || null;
  const active = ws?.getActiveViewOfType?.(OrbitBoardPlugin.OrbitBoardView);
  return views.includes(active) ? active : null;
}

function reportActionFailure(_plugin, label, error, target) {
  const text = t("{field}: {value}", { field: t(label), value: ui().errorText(error) });
  if (ui().canShowStatus(target)) { target.showStatus(text); target.refreshSafely?.(true); }
  else new Notice(text);
}

const unavailableSnapshot = reason => ({
  available: false, loading: false, actor: null, canWrite: false, tasks: [], members: [], views: [],
  decisions: [], ballots: [], ballotsByDecision: EMPTY_MAP, comments: [], errors: [], quarantined: [], reason,
});

class OrbitBoardPlugin extends Plugin {
  static get OrbitBoardView() { return require("./board-view").OrbitBoardView; }

  async onload() {
    this.logger = createLogger(this.app, { plugin: this.manifest?.id || "orbit-board", build: this.manifest?.version });
    configureI18n(languageResolver(this.app, { preferredBy: "orbit-identity" }));
    permissions.configurePermissions({ isAdmin: login => { try { return this.app.plugins?.plugins?.["orbit-identity"]?.api?.isAdmin?.(login) === true; } catch { return false; } } });
    Object.assign(this, {
      active: true, subscribers: new Set(), modals: new Set(), readyWaiters: new Set(), reported: new Set(), routeDisposers: [], unsavedLayouts: new Set(),
      serials: { workspace: 0, journal: 0, identity: 0, comments: 0, moves: 0, lifecycle: 0, reviews: 0, layout: 0, boardLayout: 0, access: 0, notices: 0 },
      data: null,
    });
    this.releaseDrag();
    this.registerView(VIEW_TYPE, leaf => new OrbitBoardPlugin.OrbitBoardView(leaf, this));
    this.registerChangeEvents();
    this.registerProtocol();
    const router = sharedRouter(this.app);
    if (router) {
      for (const [route, fn] of [
        ["board.openTask", (p = {}, o = {}) => this.openTask(p.id, { inBoard: true, commentId: p.focusCommentId || p.commentId || o.commentId || "" })],
        ["board.openDecision", (p = {}, o = {}) => this.openDecision(p.id, {
          inBoard: true, ballot: Boolean(p.ballot ?? o.ballot), discussion: Boolean(p.discussion ?? o.discussion),
          commentId: p.focusCommentId || p.commentId || o.commentId || "",
        })],
        ["board.openSection", (p = {}, o = {}) => this.openSection(p.section || o.section || "tasks", { ...o, ...p })],
      ]) this.routeDisposers.push(router.register(route, fn, this));
    }
    this.ribbon = this.addRibbonIcon("kanban-square", "Orbit Board", () => { void this.run("Open board", () => this.openBoard()); });
    this.labelRibbon();
    this.commands = COMMANDS.map(([id, name, run]) => this.addCommand({ id, name: t(name), callback: () => { void this.run(name, () => run(this)); } }));
    this.api = this.publicApi();
    await Promise.all([this.onExternalSettingsChange(), followLayout(this, () => this.changed("layout"))]);
  }

  get model() { return this.readModelState ||= new (readModel().ReadModel)(); }
  get teamPrefs() {
    if (this.teamPrefsMemo?.data !== this.data) this.teamPrefsMemo = { data: this.data, value: viewOptionsMod().teamPrefsFrom(this.data) };
    return this.teamPrefsMemo.value;
  }
  get prefs() { return { projectRoot: this.teamPrefs.projectRoot }; }
  boardViews() { return (this.app.workspace.getLeavesOfType?.(VIEW_TYPE) || []).map(l => l.view).filter(Boolean); }

  registerChangeEvents() {
    const ws = this.app.workspace, cache = this.app.metadataCache, vault = this.app.vault;
    const on = (ev, fn) => this.registerEvent(ws.on(ev, fn));
    for (const [ev, key] of [
      ["orbit-access:changed", "access"], ["orbit-identity:changed", "identity"], ["orbit-comments:changed", "comments"],
      ["orbit-moves:changed", "moves"], ["orbit-identity:lifecycle", "lifecycle"], ["orbit-references:changed", "lifecycle"],
      ["orbit-reviews:changed", "reviews"], ["orbit-board-layout:changed", "boardLayout"],
    ]) on(ev, () => this.changed(key));
    on("orbit-collab:changed", d => {
      const api = this.provider();
      if (api) this.model.journalEvent(providerId(api), d, this.rawJournalRevision(api));
      this.changed("journal");
    });
    on("orbit-workspace:changed", d => {
      const api = this.provider();
      if (api) this.model.workspaceEvent(providerId(api), d);
      this.changed("workspace");
    });
    on("orbit-notify:changed", () => {
      this.serials.notices++;
      for (const v of this.boardViews()) {
        v.syncExternalNoticeRead?.();
        v.mentionTimesChanged?.();
        if (v.mode === "notices") v.refreshSafely?.();
      }
    });
    on("orbit-notify:counts", () => { for (const v of this.boardViews()) v.notifyCountsChanged?.(); });
    on("orbit-language:changed", () => this.languageChanged());
    this.offQuit = require("../../orbit-core/runtime/quit").onQuit(this.app, () => this.unsavedLayouts.size ? this.saveLayouts() : null);
    this.reviewSignatures = new Map();
    if (typeof cache?.on === "function") this.registerEvent(cache.on("changed", (f, _d, m) => this.reviewPageChanged(f?.path, m?.frontmatter)));
    if (typeof vault?.on === "function") {
      this.registerEvent(vault.on("delete", f => this.reviewPageChanged(f?.path, null)));
      this.registerEvent(vault.on("rename", (f, prev) => {
        this.reviewPageChanged(prev, null);
        this.reviewPageChanged(f?.path, cache?.getFileCache?.(f)?.frontmatter);
      }));
    }
    on("orbit-comments:ready", () => this.commentsChanged(false));
    on("orbit-comments:unload", () => this.commentsChanged(true));
    this.lastNote = ws.getActiveFile?.()?.path || "";
    on("file-open", file => {
      if (!file || file.extension?.toLowerCase?.() !== "md" || file.path === this.lastNote) return;
      this.lastNote = file.path;
      for (const v of this.boardViews()) if (v.mode === "posts" && v.filtersOf?.("posts").here?.length) v.refreshSafely?.();
    });
  }

  registerProtocol() {
    this.registerObsidianProtocolHandler("orbit-board", params => {
      const label = params.task ? "Open task" : params.decision ? "Open decision" : params.review ? "Open reviews" : "Open personal board";
      void this.run(label, async () => {
        if (params.vault && params.vault !== this.app.vault.getName()) throw new Error("This board link belongs to a different vault.");
        if (params.task) { await this.openTask(params.task, { inBoard: true }); return; }
        if (params.decision) { await this.openDecision(params.decision, { inBoard: true }); return; }
        if (params.review) { await this.openReviews(params.review); return; }
        const panel = params.panel || params.tab || "tasks";
        if (!isTab(panel)) throw new Error("This board link names an unknown list.");
        if (params.member) await this.openForMember(params.member, panel);
        else await this.openSection(panel);
      });
    });
  }

  replies(namespace) {
    const { discussionDrafts, NOT_KEPT } = require("../../orbit-core/comments/draft-store");
    this.keptReplies ||= discussionDrafts(this.app, () => this.provider()?.getActor(), kept => {
      if (!kept && this.active) new Notice(t(NOT_KEPT), 10000);
    });
    return this.keptReplies.open(namespace);
  }

  get drafts() { return this.replies("orbit-board"); }
  get postDrafts() { return this.replies("orbit-board-posts"); }
  hasUnsavedWork() { return Boolean(this.active && (this.unsavedLayouts?.size || this.keptReplies?.busy())); }

  saveLayouts() { return Promise.all([...(this.unsavedLayouts || [])].map(v => v.wbSave())); }
  labelRibbon() { this.ribbon?.setAttribute?.("aria-label", t("Open Orbit Board")); }

  languageChanged() {
    this.labelRibbon();
    COMMANDS.forEach(([, label], i) => {
      const cmd = this.commands?.[i];
      if (!cmd || typeof cmd.name !== "string") return;
      const prev = cmd.label || "";
      const prefix = prev && cmd.name.endsWith(prev) ? cmd.name.slice(0, cmd.name.length - prev.length) : "";
      cmd.label = t(label);
      cmd.name = `${prefix}${cmd.label}`;
    });
    for (const v of this.boardViews()) v.languageChanged?.();
  }

  publicApi() {
    const needApi = ws => {
      const api = this.provider();
      if (ws ? !api?.workspace : !api) throw new Error("Enable Orbit Identity v1 in Settings → Community plugins, then retry.");
      return api;
    };
    const run = (label, fn) => (...a) => this.run(label, () => fn.apply(this, a));
    return {
      version: 1,
      ribbonElement: () => this.ribbon || null,
      openTask: run("Open task", this.openTask),
      openDecision: run("Open decision", this.openDecision),
      openSection: run("Open board", this.openSection),
      openThread: run("Open discussion", this.openThread),
      openForMember: (m, p) => this.openForMember(m, p),
      openDiscussion: (id, o) => this.openDiscussion(id, o),
      openPosts: async ({ member, text = "" } = {}) => {
        const view = await this.openBoard();
        if (view) { view.setSearch(text); view.selectTab("posts", member ?? (text ? "" : undefined)); }
      },
      openReviews: p => this.openReviews(p),
      openNotices: run("Open message board", this.openNotices),
      personalLink: m => this.personalLink(m),
      query: f => this.provider()?.workspace?.query(f) || [],
      createTask: values => {
        const api = needApi(true), { taskCreateTargetPath, MEMBER_ROOT, assertNoteAccess } = ui();
        const target = taskCreateTargetPath(this.app, api, this.snapshot(), values) || `${MEMBER_ROOT}/`;
        const check = require("./task-guard").taskGuard(this, "", { actor: api.getActor() });
        return assertNoteAccess(this.app, api, target, { action: "edit" }).then(() => { check(); return api.workspace.createTask(values); });
      },
      updateTask: (id, patch, { actor, shown, ...opts } = {}) => {
        const api = needApi(false), { assertNoteAccess, docPolicyOf } = ui(), record = api.get?.("task", id);
        const beforeWrite = require("./task-guard").taskGuard(this, id, { actor: actor ?? api.getActor(), shown });
        beforeWrite();
        const write = () => api.mutate("task", id, patch, { ...opts, beforeWrite });
        return record?.source?.path ? assertNoteAccess(this.app, api, record.source.path, { action: "edit", doc: docPolicyOf(record) }).then(write) : write();
      },
      history: (id, limit) => this.provider()?.workspace?.history?.(id, limit) || [],
      exportCanvas: async (ids, opts) => (await this.readyProvider(true)).workspace.exportCanvas(ids, opts),
    };
  }

  async onExternalSettingsChange() {
    if (!this.active || typeof this.loadData !== "function") return;
    const read = this.teamRead = pluginData().readPluginData(this);
    const { state, data } = await read;
    if (!this.active || this.teamRead !== read) return;
    this.teamRead = null;
    this.settingsUnreadable = state === "unreadable";
    if (!this.settingsUnreadable && !sameJson(data, this.data)) this.applyTeamData(data);
  }

  applyTeamData(data) {
    this.data = data;
    for (const v of this.boardViews()) {
      try { v.invalidate?.(); v.refreshSafely?.(true); } catch (e) { this.logger?.error?.("board.team-view-failed", e); }
    }
  }

  async saveTeamPrefs(values) {
    const shown = this.data;
    const changed = "The team settings changed. Your view is kept on this device. Review the settings and try again.";
    const checkAccess = () => {
      if (!this.active || !this.teamEditable()) throw new Error("Only a maintainer can change the team's default view.");
    };
    const check = () => {
      checkAccess();
      if (this.settingsUnreadable) throw new Error("The team settings cannot be read, so your view stays on this device only.");
      if (this.teamRead || this.data !== shown) throw new Error(changed);
    };
    checkAccess();
    await this.onExternalSettingsChange();
    check();
    const data = { ...shown, ...values };
    if (await pluginData().savePluginData(this, data, { check }) !== "saved") {
      await this.onExternalSettingsChange();
      throw new Error(changed);
    }
    if (this.teamRead || this.data !== shown || this.settingsUnreadable) {
      await this.onExternalSettingsChange();
      if (this.settingsUnreadable || !sameJson(data, this.data)) throw new Error(changed);
    } else if (this.active) this.applyTeamData(data);
  }

  teamEditable() {
    try { const tm = pluginApi(this.app, "orbit-sync")?.teamSettings?.("orbit-board"); return Boolean(tm?.managed && tm.editable); }
    catch { return false; }
  }

  provider() {
    const api = pluginApi(this.app, "orbit-identity");
    return api?.version === 1 && api.workspace?.version === 1 ? api : null;
  }

  isLoading(api = this.provider()) {
    if (!api) {
      if (this.active !== true) return false;
      try { return this.app.plugins?.enabledPlugins?.has?.("orbit-identity") === true; } catch { return false; }
    }
    const rev = readNumber(() => api.workspace?.revision);
    if (rev === null || rev > 0) return false;
    try { return this.app[STARTUP_REGISTRY]?.reached?.("identity:workspace") !== true; } catch { return true; }
  }

  loadingProblem() {
    return this.provider()
      ? "Orbit Identity has not finished reading the workspace. Retry, or check Orbit Identity's status in the status bar."
      : "Orbit Identity is enabled but has not started. Retry, or check Orbit Identity in Settings → Community plugins.";
  }

  whenDataReady({ signal, progress } = {}) {
    if (!this.isLoading()) return Promise.resolve(true);
    return new Promise((resolve, reject) => {
      const waiter = {
        check: () => { if (this.isLoading()) { progress?.({}); return; } release(); resolve(true); },
        abort: reason => { release(); reject(reason); },
      };
      const aborted = () => waiter.abort(signal.reason);
      const release = () => { this.readyWaiters.delete(waiter); signal?.removeEventListener?.("abort", aborted); };
      if (signal?.aborted) { reject(signal.reason); return; }
      signal?.addEventListener?.("abort", aborted, { once: true });
      this.readyWaiters.add(waiter);
      const reg = this.app[STARTUP_REGISTRY];
      if (typeof reg?.when === "function") reg.when("identity:workspace").then(() => { if (this.readyWaiters?.has(waiter)) waiter.check(); }, () => {});
    });
  }

  async awaitData() {
    if (!this.isLoading()) return;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(new Error("timeout")), readModel().DATA_WAIT_MS);
    try { await this.whenDataReady({ signal: ctrl.signal }).catch(() => false); }
    finally { clearTimeout(timer); }
  }

  canWrite() { const api = this.provider(); try { return Boolean(api?.getActor()) && api.errors().length === 0 && !workspaceBlocks(api); } catch { return false; } }
  holdDrag(view, token, { heads = null, lane = null } = {}) { this.dragged = token; this.dragHeads = heads; this.dragLane = lane; this.dragView = view; }
  releaseDrag(token = this.dragged) { if (this.dragged !== token) return false; this.dragged = this.dragHeads = this.dragLane = this.dragView = null; return true; }
  changed(source) { if (this.serials && source in this.serials) this.serials[source]++; for (const w of [...(this.readyWaiters || [])]) w.check(); this.notify(); }
  rawJournalRevision(api) { return typeof api?.journalRevision === "function" ? (readText(() => api.journalRevision()) ?? `s${this.serials.journal}`) : `s${this.serials.journal}`; }
  journalKindKey(kind, api = this.provider()) { return api ? this.model.journalKey(providerId(api), kind, this.rawJournalRevision(api), this.serials.identity) : null; }

  revisions() {
    const api = this.provider();
    const rev = { ...(this.serials || {}), provider: providerId(api) };
    const ws = readNumber(() => api?.workspace?.revision);
    if (ws !== null) rev.workspace = `r${ws}`;
    if (typeof api?.journalRevision === "function") { const j = readText(() => api.journalRevision()); if (j !== null) rev.journal = `r${j}`; }
    if (api) { this.snapshot(); Object.assign(rev, this.model.generations()); rev.ballotRecords = this.journalKindKey("ballot", api); }
    return rev;
  }

  snapshot() {
    const api = this.provider();
    if (!api) {
      const loading = this.isLoading(null);
      if (this.snapshotCache?.missing === loading) return this.snapshotCache.value;
      const value = loading
        ? { ...unavailableSnapshot(""), available: true, loading: true }
        : unavailableSnapshot("Orbit Identity v1 is unavailable. Enable or update Orbit Identity in Settings → Community plugins, then Refresh.");
      return (this.snapshotCache = { missing: loading, value }).value;
    }
    let probe = null;
    try {
      const ws = api.workspace;
      probe = JSON.stringify([
        providerId(api), readNumber(() => ws?.revision), readNumber(() => ws?.recordsRevision), this.rawJournalRevision(api),
        this.serials.workspace, this.serials.journal, this.serials.moves, this.serials.lifecycle, this.serials.identity, api.getActor(), this.isLoading(api),
      ]);
    } catch { probe = null; }
    if (probe && this.snapshotCache?.probe === probe) return this.snapshotCache.value;
    const value = this.readSnapshot(api);
    this.snapshotCache = probe && value.available ? { probe, value } : null;
    return value;
  }

  readSnapshot(api) {
    try {
      const provider = providerId(api);
      const loading = this.isLoading(api);
      const actor = api.getActor();
      const journal = api.errors();
      const blocked = workspaceBlocks(api);
      const part = (name, kind, extra, build) => {
        const key = JSON.stringify([provider, this.journalKindKey(kind, api), ...extra]);
        const prev = this.model.part(name);
        return prev?.key === key ? prev : this.model.store(name, key, build());
      };
      const tasks = this.taskPart(api, provider);
      const taskList = this.lifecycleTasks(tasks.value);
      const decisions = part("decisionRecords", "decision", [this.serials.lifecycle], () => this.liveDecisions(api.list("decision")));
      const ballots = part("ballotRecords", "ballot", [], () => { try { return api?.list?.("ballot") || []; } catch { return []; } });
      const comments = part("commentRecords", "comment", [], () => api.list("comment"));
      const views = part("viewRecords", "view", [], () => api.list("view"));
      const memberKey = JSON.stringify([provider, this.journalKindKey("member", api), this.serials.identity, readNumber(() => api.workspace?.revision) ?? this.serials.workspace]);
      const prevMem = this.model.part("memberRecords");
      const members = prevMem?.key === memberKey ? prevMem : this.model.store("memberRecords", memberKey, membersOf(api), {}, sameJson);
      const errors = [...journal, ...(api.workspace?.diagnostics || [])];
      const quarantinedPaths = quarantined(api) || [];
      const canWrite = !loading && Boolean(actor) && !journal.length && !blocked;
      const reason = loading ? "" : journal.length || blocked
        ? "Journal diagnostics block all writes. Fix the original sync/corruption issue without deleting history, then Refresh. See diagnostics below."
        : !actor ? "Read-only: configure a GitHub noreply Git identity for this vault, refresh it in Orbit Identity, then Refresh this board." : "";
      const identity = JSON.stringify([
        provider, tasks.gen, this.serials.lifecycle, decisions.gen, ballots.gen, comments.gen, views.gen, members.gen,
        loading, actor, canWrite, reason, errors, quarantinedPaths,
      ]);
      if (this.assembled?.identity === identity && this.assembled.value.tasks === taskList) return this.assembled.value;
      const value = {
        available: true, loading, actor, canWrite, quarantined: quarantinedPaths, tasks: taskList, members: members.value, views: views.value,
        decisions: decisions.value, ballots: ballots.value, ballotsByDecision: cachedBallots(ballots.value), comments: comments.value, errors, reason,
      };
      return (this.assembled = { identity, value }).value;
    } catch (error) {
      return { ...unavailableSnapshot("Orbit Identity could not read the journal. Refresh identity and retry."), errors: [error instanceof Error ? error.message : "Unknown error"] };
    }
  }

  taskPart(api, provider) {
    const ws = api.workspace;
    const model = this.model;
    const journalKey = this.journalKindKey("task", api);
    const moves = this.serials.moves;
    const key = JSON.stringify([provider, model.workspaceKey(provider, ws, this.serials.workspace), journalKey, moves]);
    const prev = model.part("taskRecords");
    if (prev?.key === key) return prev;
    const sameSrc = prev?.provider === provider && prev.journalKey === journalKey && prev.moves === moves;
    const touched = sameSrc ? model.workspaceDelta(provider, ws, prev.recordsRevision) : null;
    const { followTasks } = ui();
    const read = id => { const r = api.get("task", id); return r ? followTasks(api, [r])[0] : null; };
    const value = touched ? readModel().applyTaskDelta(prev.value, touched, read) : followTasks(api, api.list("task"));
    return model.store("taskRecords", key, value, { provider, journalKey, moves, recordsRevision: model.workspaceBuilt(provider, ws) });
  }

  lifecycleTasks(list) {
    let refs = null;
    try { refs = this.app.plugins?.plugins?.["orbit-identity"]?.api?.references || null; } catch {}
    if (refs?.version !== 1 || typeof refs.recordState !== "function" || !Array.isArray(list)) return list;
    const memo = this.lifecycleTaskMemo;
    const serial = this.serials.lifecycle;
    if (memo && memo.list === list && memo.serial === serial && memo.references === refs) return memo.value;
    let changed = false;
    const out = [];
    for (const task of list) {
      let fact = null;
      try { fact = refs.recordState("task", task.id); } catch {}
      if (fact?.state === "deleted") { changed = true; continue; }
      if (fact?.state === "archived") {
        changed = true;
        const lifecycle = Object.freeze({ state: "archived", at: typeof fact.at === "string" ? fact.at : "", by: typeof fact.actor === "string" ? fact.actor : "" });
        out.push({ ...task, values: { ...task.values, archived: true }, lifecycle });
      } else out.push(task);
    }
    const value = changed ? out : list;
    this.lifecycleTaskMemo = { list, serial, references: refs, value };
    return value;
  }

  liveDecisions(records) {
    const { boundDecision, documentArchived, documentLifecycle } = require("../../orbit-core/collab/notification-links");
    const lifecycle = documentLifecycle(this.app);
    if (!lifecycle) return records;
    let changed = false;
    const out = records.map(r => {
      if (r?.archived) return r;
      const next = documentArchived(r, boundDecision(this.app, r, lifecycle));
      if (next !== r) changed = true;
      return next;
    });
    return changed ? out : records;
  }

  liveProvider() {
    if (!this.active) throw new Error("Orbit Board is no longer active. Re-enable it before retrying.");
    const api = this.provider();
    if (!api) throw new Error("Enable Orbit Identity v1 in Settings → Community plugins, then retry.");
    return api;
  }

  writableProvider() {
    const api = this.liveProvider();
    if (!api.getActor()) throw new Error("Configure your vault's GitHub noreply Git identity and refresh it in Orbit Identity first.");
    if (api.errors().length || workspaceBlocks(api)) throw new Error("Journal errors block writes. Repair the original sync/corruption issue and refresh first.");
    return api;
  }

  async readyProvider(write = false) {
    const api = this.liveProvider(), actor = api.getActor();
    await this.freshProvider(api);
    if (!this.active) throw new Error("Orbit Board was disabled during this action. No new action was started.");
    if (this.provider() !== api) throw new Error("Orbit Identity reloaded during this action. Retry with the current provider.");
    if (write && actor) require("./task-guard").taskGuard(this, "", { actor })();
    return write ? this.writableProvider() : api;
  }

  freshProvider(api) {
    if (typeof api.currentRefresh === "function") return api.currentRefresh();
    const st = this.refreshState;
    if (st?.api === api && st.promise) return st.promise;
    if (st?.api === api && Date.now() - st.at < readModel().PROVIDER_FRESH_MS) return Promise.resolve();
    const promise = invoke(() => api.refresh()).then(
      () => { this.refreshState = { api, at: Date.now(), promise: null }; },
      err => { if (this.refreshState?.promise === promise) this.refreshState = null; throw err; },
    );
    this.refreshState = { api, at: 0, promise };
    return promise;
  }

  async refreshNow() { const api = this.liveProvider(); this.refreshState = null; await api.refresh(); this.notify(); }

  commentsChanged(unloading) {
    const { retireComments, commentsApi } = ui();
    if (unloading) retireComments(this.app);
    const api = commentsApi(this.app);
    const svc = this.commentsService();
    for (const v of this.boardViews()) {
      if (!unloading && api && v.threadsApi === api && v.threadsService === svc) continue;
      v.disposeDiscussions?.();
      v.invalidate?.();
    }
    this.changed("comments");
  }

  commentsService() { try { return this.provider()?.comments ?? null; } catch { return null; } }
  subscribe(cb) { this.subscribers.add(cb); return () => this.subscribers.delete(cb); }
  notify() { (this.notifySoon ||= require("../../orbit-collab-core/schedule").frameBatched(() => this.notifyNow()))(); }

  notifyNow() {
    if (!this.active) return;
    const span = this.logger?.span("board.render", { views: this.subscribers?.size || 0 });
    for (const cb of this.subscribers || []) { try { cb(); } catch (e) { this.logger?.error("board.render-failed", e); } }
    span?.end();
  }

  reportOnce(event, error, data = {}) {
    const msg = error instanceof Error ? error.message : String(error);
    const sig = `${event}:${msg}`;
    if (this.reported?.has(sig)) return;
    this.reported?.add(sig);
    this.logger?.warn?.(event, { ...data, error: msg });
  }

  async run(label, action, control, view = null) {
    const running = this.runningControls ||= new WeakMap();
    const target = view || statusView(this, control);
    const stillWorking = "Still working. The board updates when it finishes.";
    if (control && running.has(control)) { target?.showStatus(actionText(label, stillWorking), "info"); return false; }
    target?.showStatus("");
    let settled = null;
    const start = () => (settled = invoke(action));
    const outcome = control ? require("../../orbit-core/ui/loading").runBusy(control, start, { deadlineMs: readModel().ACTION_DEADLINE_MS }) : start();
    if (control) {
      running.set(control, settled);
      const release = () => { if (running.get(control) === settled) running.delete(control); };
      settled.then(release, release);
    }
    try { await outcome; return true; }
    catch (error) {
      if (settled && error?.code === require("../../orbit-core/ui/load-state").LOAD_TIMEOUT_CODE) {
        target?.showStatus(actionText(label, stillWorking), "info");
        settled.then(() => this.notify(), late => reportActionFailure(this, label, late, target));
        return false;
      }
      reportActionFailure(this, label, error, target);
      return false;
    } finally { this.notify(); }
  }

  async openBoard() {
    const leaf = await sharedTab().openInSharedTab(this.app, VIEW_TYPE);
    return typeof leaf.view?.selectTab === "function" ? leaf.view : null;
  }

  openNewTask() { this.liveProvider(); new (require("./task-editor").TaskEditorModal)(this).open(); }

  documentControls(parent, record, opts) { return require("./task-parts").documentControls(this, parent, record, opts); }

  canonicalMember(member) {
    const { validLogin } = require("../../orbit-core/runtime/login");
    if (typeof member !== "string" || member !== member.trim().toLowerCase() || !validLogin(member)) throw new Error("Choose a canonical lowercase GitHub member login.");
    return member;
  }

  boardUri(query) { return `obsidian://orbit-board?vault=${encodeURIComponent(this.app.vault.getName())}&${query}`; }
  personalLink(member) { return this.boardUri(`member=${encodeURIComponent(this.canonicalMember(member))}&panel=tasks`); }
  taskLink(id) { return this.boardUri(`task=${encodeURIComponent(id)}`); }
  reviewLink(path) { return this.boardUri(`review=${encodeURIComponent(path)}`); }

  async openSection(section = "tasks", { member, reset = false } = {}) {
    const tab = section === "discussions" ? "posts" : section;
    if (!isTab(tab)) throw new Error("This board link names an unknown list.");
    const view = await this.openBoard();
    view?.selectTab(tab, member, reset);
    return view;
  }

  async openReviews(path = "") {
    if (path && (typeof path !== "string" || !require("../../orbit-core/storage/vault-paths").safeNotePath(path))) throw new Error("Unsafe note path. Use an existing vault-relative Markdown path.");
    const view = await this.openBoard();
    if (!view) return null;
    let member;
    if (path) {
      const { INVOLVED } = ui();
      view.focusReview = path;
      view.setSearch("");
      member = view.targetMember("reviews");
      if (member && !view.reviewListed?.(path, member)) member = view.reviewListed?.(path, INVOLVED) ? INVOLVED : "";
    }
    view.selectTab("reviews", member);
    return view;
  }

  reviewPageChanged(path, frontmatter) {
    if (!path) return;
    let sig = "";
    try {
      const { reviewState, reviewersOf } = require("../../orbit-collab-core/review-state");
      const revs = frontmatter ? reviewersOf(frontmatter) : [];
      sig = revs.length ? JSON.stringify([revs, reviewState(frontmatter) || ""]) : "";
    } catch {}
    if ((this.reviewSignatures.get(path) || "") === sig || (!sig && !this.reviewSignatures.has(path))) return;
    if (sig) this.reviewSignatures.set(path, sig);
    else this.reviewSignatures.delete(path);
    clearTimeout(this.reviewTimer);
    this.reviewTimer = setTimeout(() => { if (this.active) this.changed("reviews"); }, 200);
  }

  async openNotices(id = "") {
    const view = await this.openBoard();
    if (!view) return null;
    view.focusNotice = typeof id === "string" ? id : "";
    view.selectTab("notices", view.targetMember("notices"));
    return view;
  }

  async openForMember(member, panel = "tasks") {
    member = this.canonicalMember(member);
    if (!isTab(panel)) throw new Error("This board link names an unknown list.");
    (await this.openBoard())?.selectTab(panel, member, true);
  }

  offerDraft(target, author, reopen) {
    require("../../orbit-core/collab/closed-draft").offerDraft(target, { owner: this, authors: [author], reopen, run: fn => this.run("Undo", fn), actor: () => this.provider()?.getActor() });
  }

  async propose(id) {
    await this.readyProvider(true);
    const api = pluginApi(this.app, "orbit-decisions");
    if (api?.version !== 1 || typeof api.proposeFromTask !== "function") throw new Error("Enable Orbit Decisions to draft a proposal.");
    return api.proposeFromTask(id);
  }

  async promote(record, onTask = null) {
    const api = this.writableProvider(), { conflicted, same } = ui();
    const cur = api.get("task", record.id);
    if (!cur || conflicted(cur) || !same(cur.heads, record.heads)) throw new Error("This source changed. Refresh and review it before creating a personal task.");
    return require("./task-editor").openConvertTask(this, cur, onTask);
  }

  linkMention(record, onLinked) { return require("./mentions-panel").linkMention(this, record, onLinked); }

  async openDecision(id, options = {}) {
    if ((options?.inBoard || options?.view === "detail") && !options?.modal) {
      const view = await this.openBoard();
      if (view) {
        view.selectTab("decisions");
        if (view.openDetail("decision", id, options)) return view;
      }
    }
    const api = pluginApi(this.app, "orbit-decisions");
    if (api?.version === 1 && typeof api.openDecision === "function") return api.openDecision(id, options);
    new (require("./decision-summary").DecisionSummaryModal)(this, id).open();
  }

  openDiscussion(id, { anchor = null } = {}) {
    const rec = this.provider()?.get("task", id);
    if (!rec) throw new Error("Task unavailable.");
    const { commentsApi, COMMENTS_MISSING } = ui(), comments = commentsApi(this.app);
    if (typeof comments?.openDiscussion !== "function") throw new Error(t(COMMENTS_MISSING));
    if (!anchor) {
      const find = () => {
        for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
          const card = [...leaf.view.contentEl.querySelectorAll(".orbit-board-row, .orbit-board-card")].find(c => c.dataset.orbitTopicId === id && c.dataset.orbitTopicKind === "task");
          if (card) return card;
        }
        return null;
      };
      const found = find();
      if (!found) return this.openTask(id);
      anchor = find;
      anchor.ownerDocument = found.ownerDocument;
    }
    return comments.openDiscussion({ app: this.app, owner: this, anchor, drafts: this.drafts, topicKind: "task", topicId: id, sourcePath: rec.source?.path || rec.values.note || "" });
  }

  knownTask(id) {
    const api = this.liveProvider();
    return typeof id === "string" && ((typeof api.workspace?.has === "function" && api.workspace.has(id)) || Boolean(api.get("task", id)));
  }

  async openTask(id, options = {}) {
    if (!this.knownTask(id)) {
      await this.awaitData();
      if (!this.knownTask(id)) {
        const api = this.liveProvider();
        let timer = null;
        try { await Promise.race([this.freshProvider(api).catch(() => false), new Promise(resolve => { timer = setTimeout(resolve, readModel().DATA_WAIT_MS); })]); }
        finally { clearTimeout(timer); }
      }
      if (!this.knownTask(id)) throw new Error("Task not found in the current shared journal. Refresh and review the source.");
    }
    if ((options?.inBoard || options?.view === "detail") && !options?.modal) {
      const view = await this.openBoard();
      if (view && view.openDetail("task", id, { commentId: options?.commentId })) return view;
    }
    new (require("./task-detail").TaskDetailModal)(this, id, { commentId: options?.commentId, pickerDrafts: options?.pickerDrafts }).open();
  }

  async openThread({ topicKind = "document", topicId = "", commentId = "" } = {}) {
    const kind = { mention: "task", request: "task" }[topicKind] || topicKind;
    if (!["task", "decision", "document"].includes(kind) || typeof topicId !== "string" || !topicId) throw new Error("This discussion is unavailable.");
    const view = await this.openBoard();
    if (view) {
      view.setVisit("posts", { filters: {}, state: "all" });
      view.setSearch("");
      view.focusPost = { kind, id: topicId };
      const member = view.targetMember("posts");
      view.selectTab("posts", member);
      let card = view.revealPost?.(kind, topicId, commentId);
      if (!card && member) { view.selectTab("posts", ""); card = view.revealPost?.(kind, topicId, commentId); }
      if (card) return true;
      if (view.focusPost?.kind === kind && view.focusPost.id === topicId) view.focusPost = null;
    }
    if (kind === "task") return this.openTask(topicId, { commentId });
    if (kind === "decision") return this.openDecision(topicId, { commentId });
    const { commentsApi, COMMENTS_MISSING } = ui(), comments = commentsApi(this.app);
    if (typeof comments?.reveal === "function") return comments.reveal({ topicId, commentId });
    throw new Error(t(COMMENTS_MISSING));
  }

  async openNote(path) {
    if (typeof path !== "string" || !require("../../orbit-core/storage/vault-paths").safeNotePath(path)) throw new Error("Unsafe note path. Use an existing vault-relative Markdown path.");
    const file = this.app.vault.getAbstractFileByPath(ui().followPath(this.provider(), path));
    if (!(file instanceof TFile) || file.extension.toLowerCase() !== "md") throw new Error("The linked Markdown note does not exist. No file was created.");
    await this.app.workspace.getLeaf(false).openFile(file);
  }

  onunload() {
    this.active = false;
    for (const off of this.routeDisposers || []) { try { off(); } catch {} }
    this.routeDisposers = [];
    this.notifySoon?.cancel();
    this.offQuit?.();
    void this.saveLayouts();
    void this.logger?.dispose().catch(() => {});
    clearTimeout(this.reviewTimer);
    for (const w of [...(this.readyWaiters || [])]) w.abort(new Error("Orbit Board was disabled during this action. No new action was started."));
    this.api = undefined;
    this.releaseDrag();
    for (const m of [...(this.modals || [])]) m.close();
    this.keptReplies?.dispose();
    this.keptReplies = null;
    this.subscribers?.clear();
    try { require("../../orbit-core/ui/floating").closeOverlays(this); }
    catch (e) { this.logger?.warn?.("board.overlays-close-failed", { error: e instanceof Error ? e.message : String(e) }); }
    require("../../orbit-core/ui/kit-styles-runtime").releaseKitStyles(this);
  }
}

module.exports = OrbitBoardPlugin;
