"use strict";

const { Plugin, ItemView, Notice, TFile } = require("obsidian");
const kit = require("../../orbit-collab-core/ui-kit");
const permissions = require("../../orbit-collab-core/permissions");
const { canEdit, PERMISSIONS } = permissions;
const { t, configureI18n, registerCatalogs, language, languageResolver } = require("../../orbit-core/runtime/i18n");
const { releaseKitStyles } = require("../../orbit-core/ui/kit-styles");
const { createLogger } = require("../../orbit-collab-core/diagnostics");
const { frameBatched } = require("../../orbit-collab-core/schedule");
const { PRIORITIES } = require("../../orbit-core/collab/core-constants");
const { validLogin } = require("../../orbit-core/runtime/login");
const { safeNotePath } = require("../../orbit-core/storage/vault-paths");
const { followLayout } = require("../../orbit-collab-core/store-layout");
const {
  VIEW_TYPE, PERMISSION_LABELS, pluginApi, element, select, property, titleCase, conflicted, same, taskTitle, friendly, fieldLabel,
  emptyFilters, compareTasks, COMMENTS_MISSING, commentsApi, retireComments, followPath, followTasks, MENTION_KINDS,
  relations, memberIndex, MEMBER_ROOT, docPolicyOf, noteAccessRefusal, assertNoteAccess, taskCreateTargetPath,
  taskIndexOf, compileTaskFilter,
} = require("./ui");

const notifySections = () => require("../../orbit-collab-core/notify-sections");
const readModel = () => require("./read-model");
const taskModals = () => require("./task-modals");
const decisionsModule = () => require("./decisions-panel");
const viewOptionsMod = () => require("./view-options");

const SECTION_TIPS = Object.freeze({
  tasks: "{count} task to-dos wait for you in Orbit Notify",
  decisions: "{count} decision to-dos wait for you in Orbit Notify",
  reviews: "{count} review to-dos wait for you in Orbit Notify",
  mentions: "{count} unread mentions in Orbit Notify",
  discussions: "{count} unread discussion updates in Orbit Notify",
  notices: "{count} unread notices in Orbit Notify",
});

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
  () => require("../../orbit-core/locales/shared/controls"),
  () => require("../../orbit-core/locales/shared/overlay"),
  () => require("../../orbit-core/locales/shared/keyed-list"),
  () => require("./catalog").LOCAL_CATALOG,
]);

const ORBIT_SHARED = Symbol.for("orbit.shared.v1");
const STARTUP_REGISTRY = Symbol.for("orbit.startup.v1");
const COMMANDS = [["open-board", "Open board"], ["new-task", "New task"], ["refresh-board", "Refresh shared tasks"]];
const DEFAULT_MEMBER = "@me";
const NOTIFY_PANES = Object.freeze({ tasks: "tasks", decisions: "decisions", reviews: "reviews", mentions: "mentions", posts: "discussions" });
const TAB_DATA = {
  tasks: ["provider", "taskRecords", "memberRecords", "decisionRecords", "commentRecords", "moves", "lifecycle", "identity", "layout", "boardLayout", "access"],
  mentions: ["provider", "taskRecords", "memberRecords", "commentRecords", "moves", "lifecycle", "identity", "layout", "access"],
  reviews: ["provider", "reviews", "comments", "identity", "layout"],
  decisions: ["provider", "decisionRecords", "ballotRecords", "memberRecords", "lifecycle", "reviews", "identity", "layout"],
  posts: ["provider", "comments", "journal", "workspace", "moves", "lifecycle", "identity", "layout"],
  notices: ["provider", "identity", "notices"],
};
const EMPTY_MAP = new Map();
const ballotIndexCache = new WeakMap();
let viewSerial = 0, panelsInstalled = false;

const providerId = api => readModel().providerId(api);
const readNumber = fn => readModel().readNumber(fn);
const readText = fn => readModel().readText(fn);
const tabIds = () => viewOptionsMod().TABS.map(([id]) => id);
const isTab = id => tabIds().includes(id);
const defaultFilters = () => ({ ...emptyFilters(), assignee: DEFAULT_MEMBER });
const invoke = fn => { try { return Promise.resolve(fn()); } catch (e) { return Promise.reject(e); } };
const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const actionText = (label, message) => t("{field}: {value}", { field: t(label), value: t(message) });
const workspaceBlocks = api => api?.workspace?.quarantined === undefined && (api?.workspace?.diagnostics || []).length > 0;
const membersOf = api => api.getMembers ? api.getMembers().map(m => ({ id: m.id, values: { label: m.label, aliases: m.aliases || [] }, conflicts: {} })) : api.list("member");
const inside = (node, root) => { for (let p = node; p; p = p.parentNode) if (p === root) return true; return false; };
const topicKindOf = topic => topic.topicKind || (["decision", "document"].includes(topic.kind) ? topic.kind : "task");
const notifyCountsOf = app => {
  const api = pluginApi(app, "orbit-notify");
  try { return api?.version === 1 && typeof api.sections === "function" ? api.sections() : null; } catch { return null; }
};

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
    has(route) { return routes.has(route); },
    async open(route, payload, options) {
      const entry = routes.get(route);
      if (!entry) return false;
      await entry.handler(payload, options);
      return true;
    },
  };
}

function indexBallots(ballots) {
  if (!Array.isArray(ballots) || !ballots.length) return EMPTY_MAP;
  let map = ballotIndexCache.get(ballots);
  if (map) return map;
  map = new Map();
  for (let i = 0; i < ballots.length; i++) {
    const item = ballots[i];
    const did = item?.values?.decisionId || (typeof item?.id === "string" && item.id.includes("--") ? item.id.slice(0, item.id.indexOf("--")) : "");
    if (!did) continue;
    let list = map.get(did);
    if (!list) { list = []; map.set(did, list); }
    list.push(item);
  }
  ballotIndexCache.set(ballots, map);
  return map;
}

function readBallots(api) {
  try { return api?.list?.("ballot") || []; } catch { return []; }
}

function voteWake(record) {
  if (record?.key !== "open" || !record.vote?.deadline) return NaN;
  const end = Date.parse(record.vote.deadline);
  return record.vote.counting ? end + require("../../orbit-core/collab/core-constants").VOTE_GRACE_MS : end;
}

function installPanels() {
  if (panelsInstalled) return;
  panelsInstalled = true;
  Object.assign(OrbitBoardView.prototype,
    viewOptionsMod().viewOptions, require("./tasks-panel").tasksPanel, require("./mentions-panel").mentionsPanel,
    require("./reviews-panel").reviewsPanel, decisionsModule().decisionsPanel, require("./posts-panel").postsPanel,
    require("./notices-panel").noticesPanel, require("./whiteboard-panel").whiteboardPanel);
}

function teamSettings(app, id) {
  try { const v = pluginApi(app, "orbit-sync")?.teamSettings?.(id); return v && typeof v === "object" ? v : null; }
  catch { return null; }
}

function quarantined(api) {
  const svc = api?.workspace, val = svc?.quarantined;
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
  const active = ws?.getActiveViewOfType?.(OrbitBoardView);
  return views.includes(active) ? active : null;
}

function reportActionFailure(plugin, label, error, target) {
  const source = error instanceof Error ? error.message : "The action could not be completed.";
  const msg = t(source), localized = msg !== source || /[㐀-鿿]/u.test(msg) || plugin.app?.plugins?.plugins?.["orbit-identity"]?.settings?.language === "en";
  const text = t("{field}: {value}", { field: t(label), value: friendly(localized ? msg : t("The action could not be completed. Review the current item and diagnostics before retrying; your input is kept.")) });
  if (target) { target.showStatus(text); target.refreshSafely?.(true); } else new Notice(text);
}

const unavailableSnapshot = reason => ({
  available: false, loading: false, actor: null, canWrite: false, tasks: [], members: [], views: [],
  decisions: [], ballots: [], ballotsByDecision: EMPTY_MAP, comments: [], errors: [], quarantined: [], reason,
});

class OrbitBoardView extends ItemView {
  constructor(leaf, plugin) {
    installPanels();
    super(leaf);
    this.plugin = plugin;
    this.app = plugin.app || this.app;
    this.plugin.drafts ||= new Map();
    const view = this;
    this.state = {
      filters: defaultFilters(),
      get groupBy() { return view.opt("groupBy", "tasks"); }, set groupBy(v) { view.setOpt("groupBy", v, "tasks"); },
      get sortBy() { return view.opt("sort", "tasks"); }, set sortBy(v) { view.setOpt("sort", v, "tasks"); },
    };
    this.selectedViewId = "";
    this.mode = "tasks";
    this.uid = `orbit-board-${++viewSerial}`;
    this.folded = new Map(); this.discussions = new Map(); this.memberByTab = new Map();
    this.pages = new Map(); this.taskLists = new Map(); this.boardLanesByField = new Map();
    this.panelLists = new Map(); this.optimistic = new Map();
  }

  get layout() { return this.opt("layout", "tasks"); }
  set layout(v) { this.setOpt("layout", v, "tasks"); }
  get includeBroadcast() { return this.opt("broadcast", "mentions") !== false; }
  set includeBroadcast(v) { this.setOpt("broadcast", Boolean(v), "mentions"); }
  getViewType() { return VIEW_TYPE; }
  getDisplayText() { return t("Orbit Board"); }
  getIcon() { return "kanban-square"; }

  async onOpen() {
    this.paint();
    if (this.plugin.isLoading?.()) this.startLoad();
    this.unsubscribe?.();
    this.unsubscribe = this.plugin.subscribe(() => this.refreshVisible());
    this.refreshSafely(true);
  }

  paint() {
    const root = this.contentEl;
    root.replaceChildren();
    root.classList.add("orbit-board");
    this.buildHeader(root);
    this.statusLine = element(root, "div", "orbit-board-status orbit-ui-banner");
    this.statusLine.dataset.tone = "error"; this.statusLine.setAttribute("role", "alert"); this.statusLine.hidden = true;
    this.statusText = element(this.statusLine, "span", "orbit-board-status-text");
    kit.iconButton(this.statusLine, { icon: "x", label: t("Dismiss"), size: "small", onClick: () => this.showStatus("") });
    this.statusLine.addEventListener("pointerleave", () => this.releaseStatus());
    this.statusLine.addEventListener("focusout", e => { if (!this.statusLine.contains(e.relatedTarget)) this.releaseStatus(); });
    this.banner = element(root, "div", "orbit-board-banner orbit-ui-banner");
    this.banner.dataset.tone = "warning"; this.banner.setAttribute("role", "status");
    this.quarantineLine = element(root, "div", "orbit-board-quarantine orbit-ui-banner");
    this.quarantineLine.dataset.tone = "warning"; this.quarantineLine.setAttribute("role", "status"); this.quarantineLine.hidden = true;
    this.diagnostics = element(root, "details", "orbit-board-diagnostics");
    element(this.diagnostics, "summary", "", "Diagnostics · originals are never changed by the board");
    this.diagnosticBody = element(this.diagnostics, "pre", "orbit-board-plain");
    this.diagnosticErrors = undefined;
    this.conflicts = element(root, "section", "orbit-board-conflict-list orbit-ui-banner");
    this.conflicts.dataset.tone = "warning";
    this.conflicts.hidden = true;
    this.splitEl = null;
    this.detailEl = null;
    this.board = element(root, "div", "orbit-board-columns is-scroll");
    this.board.setAttribute("role", "region");
    this.registerDomEvent(this.board, "compositionend", () => {
      if (this.renderDeferred) setTimeout(() => { if (this.renderDeferred) this.refreshSafely(); }, 60);
    });
    this.headerKey = this.bodyKey = this.layoutKey = this.frame = this.conflictsKey = this.membersKey = this.countKeys = null;
  }

  openDetail(kind, id, options = {}) {
    if (!this.board || !id) return false;
    this.closeDetail();
    const doc = this.board.ownerDocument;
    const split = this.splitEl = doc.createElement("div");
    split.className = "orbit-board-split has-detail";
    this.board.before(split);
    split.appendChild(this.board);
    this.detailEl = element(split, "aside", "orbit-board-detail");
    const head = element(this.detailEl, "div", "orbit-board-detail-head");
    element(head, "span", "orbit-board-detail-kind", kind === "decision" ? "Decision" : "Task");
    element(head, "span", "orbit-ui-spacer");
    kit.iconButton(head, {
      icon: "external-link", label: t("Pop out"), size: "small",
      onClick: () => {
        this.closeDetail();
        if (kind === "decision") void this.plugin.run("Open decision", () => this.plugin.openDecision(id, { modal: true }), null, this);
        else void this.plugin.run("Open task", () => this.plugin.openTask(id, { modal: true }), null, this);
      },
    });
    kit.iconButton(head, { icon: "x", label: t("Close"), size: "small", onClick: () => this.closeDetail() });
    const body = element(this.detailEl, "div", "orbit-board-detail-body");
    const { createDetailHost } = require("./modals");
    const hostOpts = {
      close: () => this.closeDetail(),
      openTask: nextId => this.openDetail("task", nextId),
      openDecision: nextId => this.openDetail("decision", nextId),
    };
    let cleanup = null;
    if (kind === "task") {
      const host = createDetailHost(this.plugin, body, { ...hostOpts, title: "Task details" });
      const pane = new (taskModals().TaskDetailPane)(this.plugin, id, host, { embedded: true, commentId: options?.commentId });
      host.showError = err => { pane.error = err; pane.update(); };
      pane.mount();
      cleanup = () => { pane.dispose(); host.dispose(); };
    } else if (kind === "decision") {
      const decApi = pluginApi(this.app || this.plugin.app, "orbit-decisions");
      if (decApi?.version === 1 && typeof decApi.mountDecisionDetail === "function") {
        const mounted = decApi.mountDecisionDetail(body, id, {
          embedded: true,
          ballot: Boolean(options?.ballot),
          discussion: Boolean(options?.discussion),
          commentId: options?.commentId || "",
          close: () => this.closeDetail(),
        });
        cleanup = typeof mounted === "function" ? mounted : () => mounted?.destroy?.();
      } else {
        const host = createDetailHost(this.plugin, body, { ...hostOpts, title: "Linked decision" });
        host.chips = element(host.hero, "div", "orbit-board-dialog-chips");
        host.banner = host.statusLine();
        host.body = element(body, "div", "orbit-board-summary-body");
        const { start, end } = host.footer();
        host.footerStart = start;
        host.footerEnd = end;
        host.update = () => decisionsModule().renderDecisionSummary(host, this.plugin, this.app || this.plugin.app, id, { embedded: true });
        host.showError = () => { host.signature = null; host.update(); };
        host.watch(() => host.update());
        host.update();
        cleanup = () => { clearTimeout(host.voteTimer); host.dispose(); };
      }
    }
    this.activeDetail = { kind, id, cleanup };
    return true;
  }

  closeDetail() {
    try { this.activeDetail?.cleanup?.(); } catch {}
    this.activeDetail = null;
    this.detailEl?.remove();
    this.detailEl = null;
    if (this.splitEl) {
      if (this.board?.parentNode === this.splitEl) this.splitEl.before(this.board);
      this.splitEl.remove();
      this.splitEl = null;
    }
  }

  startLoad() {
    if (!this.dataLoad) {
      this.dataLoad = require("../../orbit-core/ui/load-state").createLoadState({ deadlineMs: readModel().DATA_WAIT_MS, onChange: s => this.loadChanged(s) });
    }
    if (this.dataLoad.busy || typeof this.plugin.whenDataReady !== "function") return;
    void this.dataLoad.request(({ signal, progress }) => this.plugin.whenDataReady({ signal, progress }));
  }

  loadChanged(s) { if (s.phase === "error") this.refreshSafely(true); else if (s.phase === "ready") this.refreshSafely(); }
  retryLoad() { this.startLoad(); this.refreshSafely(true); }

  refreshVisible() {
    const { leafVisible, whenVisible } = require("../../orbit-core/runtime/visibility");
    if (leafVisible(this)) { this.refreshSafely(); return; }
    if (!this.cancelHiddenRefresh) this.cancelHiddenRefresh = whenVisible(this, () => { this.cancelHiddenRefresh = null; this.refreshSafely(); });
  }

  languageChanged() {
    this.closeDetail();
    this.disposeCachedPanels(); this.disposeDiscussions(); this.wbDispose?.(); this.disposeHeader();
    const query = this.state.filters.query;
    this.paint(); this.setSearch(query); this.refreshSafely(true);
  }

  disposeHeader() { for (const c of [this.bar, this.sub, this.tabsControl, this.layoutControl]) c?.destroy?.(); }
  applySearch() { if (this.search && this.state.filters.query !== this.search.value) { this.state.filters.query = this.search.value; this.renderData(); } }
  setSearch(text) { this.state.filters.query = String(text ?? ""); this.searchControl?.set(this.state.filters.query); }
  invalidate() { this.disposeCachedPanels(); this.headerKey = this.bodyKey = this.layoutKey = this.frame = null; }

  exportCanvas() {
    if (!["tasks", "mentions"].includes(this.mode)) throw new Error("Use Tasks or Mentions & requests for Canvas export; open decisions through their Markdown references.");
    const ids = this.visibleTasks(this.plugin.snapshot()).map(r => r.id);
    return this.plugin.readyProvider(true).then(async api => {
      const res = await api.workspace.exportCanvas(ids, { title: t(this.mode === "mentions" ? "Orbit mentions & requests" : "Orbit tasks") });
      const file = this.app.vault.getAbstractFileByPath(res.path);
      if (file) await this.app.workspace.getLeaf("tab").openFile(file);
    });
  }

  refreshSafely(force = false) {
    try { this.renderData(force); if (this.renderFailed) { this.renderFailed = false; this.showStatus(""); } }
    catch (error) {
      this.renderFailed = true;
      this.plugin.logger?.error?.("board.render-failed", error);
      this.showStatus(t("Unable to render shared records. Refresh the board and review diagnostics."));
    }
  }

  showStatus(message, tone = "error", action = null) {
    if (!this.statusLine) return;
    clearTimeout(this.statusTimer);
    this.statusText.textContent = message || "";
    this.statusAction?.remove(); this.statusAction = null; this.statusHeld = "";
    if (message && action?.label && typeof action.run === "function") {
      const ctrl = kit.button(this.statusLine, { label: String(action.label), variant: "soft", size: "small", onClick: () => { void this.plugin.run(action.label, () => action.run(), null, this); } });
      this.statusText.after(ctrl); this.statusAction = ctrl;
    }
    this.statusLine.hidden = !message; this.statusLine.dataset.tone = tone;
    this.statusLine.setAttribute("role", tone === "error" ? "alert" : "status");
    if (message && tone !== "error") this.fadeStatus(message, this.statusAction ? 8000 : 4000);
  }

  fadeStatus(message, delay) {
    clearTimeout(this.statusTimer);
    this.statusTimer = setTimeout(() => {
      if (this.statusText.textContent !== message || this.statusLine.hidden) return;
      const line = this.statusLine;
      if (line.matches?.(":hover") || line.contains(line.ownerDocument.activeElement)) { this.statusHeld = message; return; }
      this.showStatus("");
    }, delay);
  }

  releaseStatus() { if (this.statusHeld && this.statusText.textContent === this.statusHeld) this.fadeStatus(this.statusHeld, 1500); }

  selectTab(mode, member, reset = false) {
    if (!isTab(mode)) return;
    if (mode !== this.mode) {
      this.memberByTab.set(this.mode, this.state.filters.assignee);
      this.endVisit(this.mode);
      if (this.mode === "notices") this.endNoticeVisit?.();
    }
    this.mode = mode;
    if (reset) {
      this.state.filters = defaultFilters(); this.setSearch("");
      if (Object.keys(this.filtersOf(mode)).length) this.setVisit(mode, { filters: {} });
    }
    this.state.filters.assignee = member ?? (this.memberByTab.has(mode) ? this.memberByTab.get(mode) : DEFAULT_MEMBER);
    this.memberByTab.set(mode, this.state.filters.assignee);
    this.renderData();
  }

  disposeCachedPanels() {
    this.taskList?.dispose(); this.taskList = null;
    for (const l of this.taskLists?.values() || []) l.dispose();
    this.taskLists?.clear();
    this.boardLanes?.dispose?.(); this.boardLanes = null;
    for (const b of this.boardLanesByField?.values() || []) b.dispose?.();
    this.boardLanesByField?.clear();
    this.panelList?.dispose?.(); this.panelList = null;
    for (const p of this.panelLists?.values() || []) p.dispose?.();
    this.panelLists?.clear();
  }

  retainedRoots() {
    const roots = new Set(this.board ? [this.board] : []);
    for (const l of this.taskLists?.values() || []) if (l.root) roots.add(l.root);
    for (const b of this.boardLanesByField?.values() || []) for (const e of b.lanes.values()) if (e.el) roots.add(e.el);
    for (const p of this.panelLists?.values() || []) if (p.list) roots.add(p.list);
    return roots;
  }

  onClose() {
    const win = this.contentEl?.ownerDocument?.defaultView;
    clearTimeout(this.statusTimer); clearTimeout(this.decisionTimer); clearTimeout(this.postFocusTimer);
    (typeof win?.clearTimeout === "function" ? win.clearTimeout : clearTimeout)(this.idleRefresh);
    this.idleRefresh = 0; this.postFocusTimer = 0;
    this.clearReviewTimers?.(); this.endNoticeVisit?.(); this.closeDetail();
    this.cancelHiddenRefresh?.(); this.cancelHiddenRefresh = null;
    this.dragWatch?.release();
    if (this.plugin.dragView === this) this.plugin.releaseDrag();
    this.countsAbort?.abort(); this.countsAbort = null;
    this.dataLoad?.destroy(); this.dataLoad = null;
    if (this.wb?.pending.size) void this.wbSave();
    this.wbDispose?.(); this.disposeCachedPanels(); this.disposeHeader();
    this.unsubscribe?.(); this.disposeDiscussions();
    this.contentEl.replaceChildren();
  }

  disposeDiscussions() {
    for (const e of this.discussions.values()) e.cleanup();
    this.discussions.clear(); this.renderDeferred = false;
  }

  discussion(parent, record, topicKind, slot = "", actions) {
    parent.dataset.orbitTopicId = record.id; parent.dataset.orbitTopicKind = topicKind;
    const comments = commentsApi(this.app || this.plugin.app);
    if (!comments) return;
    const key = `${topicKind}:${record.id}:${slot}`, sourcePath = record.source?.path || record.values.note || "";
    let entry = this.discussions.get(key);
    if (entry && (entry.sourcePath !== sourcePath || entry.api !== comments)) { entry.cleanup(); this.discussions.delete(key); entry = null; }
    if (!entry) {
      const host = element(parent, "div", "orbit-board-discussion-slot");
      const cleanup = comments.renderDiscussion(host, { app: this.app || this.plugin.app, owner: this, topicKind, topicId: record.id, sourcePath, drafts: this.plugin.drafts, notify: () => this.plugin.notify() });
      entry = { host, cleanup, sourcePath, api: comments }; this.discussions.set(key, entry);
    } else { parent.appendChild(entry.host); entry.cleanup.refresh?.(); }
    entry.cleanup.panel?.setAnchor?.(parent);
    if (actions && entry.cleanup.toggle) {
      actions.appendChild(entry.cleanup.toggle);
      entry.cleanup.toggle.dataset.focusKey = `${key}-comment`;
      entry.host.classList.add("has-external-toggle");
    }
    entry.used = true;
  }

  visibleTasks(snapshot, mode = this.mode, member = this.state.filters.assignee, { display = true, sorted = true } = {}) {
    const mentionMode = mode === "mentions", query = this.state.filters.query.trim().toLocaleLowerCase(), own = this.filtersOf(mode);
    const todo = mode === "tasks" && member === "@me" ? this.notifyKeys("tasks", snapshot) : null;
    const filters = mentionMode ? { assignee: member, priority: own.priority || [], query: "" }
      : { assignee: member, status: own.status || [], priority: own.priority || [], label: own.labels || [], project: own.project || [],
        assignees: own.assignees || [], due: own.due || [], cycle: this.state.filters.cycle || "", query: this.state.filters.query };
    const statuses = filters.status || [], tasksMode = mode === "tasks" && display;
    const hideDone = Boolean(tasksMode && !this.opt("showDone", "tasks") && !statuses.includes("done"));
    const hideCanceled = Boolean(tasksMode && !this.opt("showCanceled", "tasks") && !statuses.includes("canceled"));
    const sortBy = mode === "tasks" ? this.state.sortBy : "rank", dir = mode === "tasks" ? this.direction() : "";
    const broadcast = this.includeBroadcast === true, held = mentionMode && member === "@me" ? this.heldMentionPaths() : null;
    const idx = sortBy !== "updated" ? taskIndexOf(snapshot.tasks) : null;
    let cacheKey = "";
    if (idx) {
      cacheKey = JSON.stringify([mode, member, display, sorted, snapshot.actor || "", broadcast, hideDone, hideCanceled, sortBy, dir, sortBy === "title" ? language() : "", filters, query, held ? [...held].sort() : null, todo ? [...todo] : null]);
      const cached = idx.visibleCache.get(cacheKey);
      if (cached) return cached.slice();
    }
    const context = { ...relations(snapshot), broadcast };
    const matchFn = compileTaskFilter({ filters }, snapshot.actor, context);
    const waitingFn = todo ? compileTaskFilter({ filters: { ...filters, assignee: "" } }, snapshot.actor, context) : null;
    const mentionText = mentionMode ? require("./mentions-panel").mentionText : null, out = [];
    for (const task of snapshot.tasks) {
      const isMent = task.nativeKind === "mention" || task.nativeKind === "request";
      if (mentionMode ? (!isMent || context.converted.has(task.id) || held?.has(task.source?.path)) : isMent) continue;
      const waiting = Boolean(todo?.has(`task:${task.id}`));
      if (!waiting && !task.values.archived && ((hideDone && task.values.status === "done") || (hideCanceled && task.values.status === "canceled"))) continue;
      if (!(waiting ? waitingFn(task) : matchFn(task))) continue;
      if (mentionMode && query && !mentionText(task).includes(query)) continue;
      out.push(task);
    }
    if (sorted && out.length > 1) out.sort(this.taskOrder(mode));
    if (idx) {
      if (idx.visibleCache.size >= 32) idx.visibleCache.delete(idx.visibleCache.keys().next().value);
      idx.visibleCache.set(cacheKey, out);
      return out.slice();
    }
    return out;
  }

  taskOrder(mode) {
    if (mode !== "tasks") return compareTasks("rank");
    const times = new Map(), updatedAt = r => (times.has(r.id) ? times.get(r.id) : (times.set(r.id, this.updatedAt(r)), times.get(r.id)));
    return compareTasks(this.state.sortBy, updatedAt, this.direction());
  }

  updatedAt(record) {
    const own = Date.parse(record.values?.updatedAt || "");
    if (Number.isFinite(own)) return own;
    const journal = Date.parse(record.history?.at?.(-1)?.at || "") || 0, path = record.source?.path;
    return Math.max(journal, Number(path ? this.app?.vault?.getAbstractFileByPath?.(path)?.stat?.mtime : 0) || 0);
  }

  tabMember(tab) { return tab === this.mode ? this.state.filters.assignee : (this.memberByTab.has(tab) ? this.memberByTab.get(tab) : DEFAULT_MEMBER); }
  targetMember(tab) { return this.tabMember(tab) === "" ? "" : DEFAULT_MEMBER; }

  renderCounts(snapshot, revisions) {
    const tabs = tabIds();
    if (!snapshot.available || snapshot.loading) {
      for (const tab of tabs) this.tabsControl.setCount(tab, "");
      this.countKeys = null;
      return;
    }
    const keys = this.countKeys ||= new Map(), stale = tabs.filter(tab => keys.get(tab) !== this.countKey(tab, snapshot, revisions));
    if (stale.includes(this.mode)) this.drawCount(this.mode, snapshot, revisions);
    if (stale.some(tab => tab !== this.mode)) this.scheduleCounts();
  }

  notifyKeys(section, snapshot) {
    const counts = notifyCountsOf(this.app), list = counts?.actor === snapshot?.actor ? counts.keys?.[section] : null;
    if (!Array.isArray(list)) return null;
    const memo = (this.notifyKeyMemo ||= new WeakMap());
    if (!memo.has(counts)) memo.set(counts, new Map());
    const sets = memo.get(counts);
    if (!sets.has(section)) sets.set(section, new Set(list));
    return sets.get(section);
  }

  markNotifyRead(section, keys) {
    const api = pluginApi(this.app, "orbit-notify");
    const counts = notifyCountsOf(this.app);
    const map = counts?.rows?.[section] || {};
    const ids = [...new Set(keys.flatMap(k => map[k] || []))];
    if (ids.length && typeof api?.markRead === "function") {
      void Promise.resolve().then(() => api.markRead(ids, true)).catch(e => this.plugin.reportOnce?.("board.notify-read-failed", e, { section }));
    }
  }

  markMentionRead(id) {
    const rec = this.plugin.snapshot?.()?.tasks?.find(r => r.id === id);
    if (rec) this.markNotifyRead("mentions", notifySections().mentionKeysOf(rec));
  }

  markTopicRead(topic) { this.markNotifyRead("discussions", [notifySections().topicKey(topicKindOf(topic), topic.id)]); }
  mentionUnread(record, keys) { return Boolean(keys) && notifySections().mentionKeysOf(record).some(k => keys.has(k)); }

  notifyCount(tab, snapshot) {
    const { BOARD_PANELS, TODO_SECTIONS } = notifySections(), section = BOARD_PANELS[tab];
    if (!section || this.tabMember(tab) !== DEFAULT_MEMBER || this.state.filters.query.trim() || this.activeFilters(tab) > 0 || (tab === "mentions" && !this.includeBroadcast) || (tab === "notices" && this.noticeAudience().length)) return null;
    const counts = notifyCountsOf(this.app);
    if (!counts || counts.actor !== snapshot.actor) return null;
    const value = TODO_SECTIONS.includes(section) ? counts.todo?.[section] : counts.activity?.[section];
    return Number.isSafeInteger(value) && value >= 0 ? { value, section } : null;
  }

  countKey(tab, snapshot, revisions) {
    const filters = this.filtersOf(tab);
    const options = tab === "tasks" ? [Boolean(this.opt("showDone", "tasks")), Boolean(this.opt("showCanceled", "tasks"))]
      : tab === "mentions" ? this.includeBroadcast === true
      : tab === "posts" ? [this.opt("state", "posts"), filters.here?.length ? this.plugin.lastNote || "" : ""]
      : tab === "decisions" ? this.decisionContext(snapshot).epoch
      : tab === "notices" ? this.noticeAudience() : null;
    const sources = revisions ? (TAB_DATA[tab] || []).map(n => revisions[n]) : (this.countSerial = (this.countSerial || 0) + 1);
    return JSON.stringify([this.tabMember(tab), filters, options, this.state.filters.query, this.state.filters.cycle, snapshot.actor, sources, this.notifyCount(tab, snapshot)]);
  }

  drawCount(tab, snapshot, revisions) {
    const key = this.countKey(tab, snapshot, revisions), query = this.state.filters.query.trim().toLocaleLowerCase();
    const counts = {
      tasks: () => {
        const m = this.tabMember("tasks"), list = this.visibleTasks(snapshot, "tasks", m, { sorted: false }), w = m === "@me" ? this.notifyKeys("tasks", snapshot) : null;
        return w ? list.filter(r => w.has(`task:${r.id}`)).length : list.filter(r => !["done", "canceled"].includes(r.values.status) && !r.values.archived).length;
      },
      mentions: () => {
        const m = this.tabMember("mentions"), list = this.visibleTasks(snapshot, "mentions", m, { sorted: false }), k = m === "@me" ? this.notifyKeys("mentions", snapshot) : null;
        return k ? list.filter(r => this.mentionUnread(r, k)).length : list.length;
      },
      reviews: () => this.reviewCount(snapshot),
      notices: () => this.noticeCount(snapshot),
      decisions: () => {
        const { decisionWaits } = decisionsModule(), m = this.tabMember("decisions"), ctx = this.decisionContext(snapshot), todo = m === "@me" ? this.notifyKeys("decisions", snapshot) : null;
        return snapshot.decisions.filter(r => {
          if (todo) return todo.has(`decision:${r.id}`) && this.decisionMatches(r, snapshot, ctx, m, query);
          if (conflicted(r) || r.archived || !this.decisionMatches(r, snapshot, ctx, m, query)) return false;
          const st = ctx.states.get(r.id);
          return ["draft", "open"].includes(st.key) || (m === "@me" && decisionWaits(r, snapshot.actor, st, ctx));
        }).length;
      },
      posts: () => {
        const m = this.tabMember("posts"), unread = m === "@me" ? this.notifyKeys("discussions", snapshot) : null;
        const topics = this.visiblePosts(this.postTopics(snapshot, m, this.state.filters.query), unread).filter(tp => tp.comments?.some(c => !c.values.deleted));
        return unread ? topics.filter(tp => unread.has(notifySections().topicKey(topicKindOf(tp), tp.id))).length : topics.length;
      },
    };
    const notified = this.notifyCount(tab, snapshot);
    let count = 0;
    try { count = notified ? notified.value : counts[tab]?.() || 0; }
    catch (error) { count = 0; this.plugin.reportOnce?.("board.count-failed", error, { tab }); }
    this.tabsControl.setCount(tab, count ? String(count) : "");
    const el = this.tabs?.get(tab);
    if (el) {
      const tip = notified ? t(SECTION_TIPS[notified.section] || "", { count }) : "";
      if (tip) el.title = tip; else el.removeAttribute("title");
    }
    (this.countKeys ||= new Map()).set(tab, key);
  }

  notifyListing(tab, snapshot) {
    const section = NOTIFY_PANES[tab];
    if (!section || !snapshot) return "";
    const member = this.tabMember(tab);
    if (member !== "@me") return JSON.stringify([tab, member]);
    const counts = notifyCountsOf(this.app), mine = counts?.actor === snapshot.actor ? counts : null, entries = mine?.entries?.[section];
    return JSON.stringify([tab, member, mine?.keys?.[section] || null, Array.isArray(entries) ? entries.map(e => [e.id, e.keys, e.title, e.text, e.sender, e.at]) : null,
      tab === "mentions" ? [...this.heldMentionPaths()].sort() : null, tab === "reviews" ? (this.reviewRequests?.("@me", "") || []).map(r => [r.id, r.title, r.reason]) : null]);
  }

  showWaitingLine(more) {
    const text = more > 0 ? t("{count} more wait for you; see them in the list", { count: more }) : "";
    if ((this.waitingLineKey || "") === text && (!text || this.waitingLine?.isConnected)) return;
    this.waitingLineKey = text; this.waitingLine?.remove(); this.waitingLine = null;
    const anchor = this.splitEl || this.board;
    if (!text || !anchor?.parentNode) return;
    const line = this.waitingLine = anchor.ownerDocument.createElement("div");
    line.className = "orbit-board-waiting-line";
    anchor.before(line);
    require("../../orbit-core/ui/controls").banner(line, { tone: "info", icon: "inbox", live: true, text,
      actions: [{ label: t("List"), icon: "list", action: "waiting-list", onClick: () => this.setLayout("list") }] });
  }

  notifyCountsChanged() {
    if (!this.tabsControl || !this.countKeys) return;
    this.scheduleCounts();
    if (this.drawnListing !== undefined && Object.hasOwn(NOTIFY_PANES, this.mode) && this.notifyListing(this.mode, this.plugin.snapshot?.() || null) !== this.drawnListing) this.refreshWhenIdle();
  }

  refreshWhenIdle() {
    const { whenIdle } = require("../../orbit-core/runtime/frame"), win = this.contentEl.ownerDocument?.defaultView || globalThis;
    const clear = typeof win.clearTimeout === "function" ? win.clearTimeout.bind(win) : clearTimeout;
    const set = typeof win.setTimeout === "function" ? win.setTimeout.bind(win) : setTimeout;
    clear(this.idleRefresh);
    this.idleRefresh = set(() => {
      this.idleRefresh = 0;
      whenIdle(win, () => { if (this.board?.isConnected && this.notifyListing(this.mode, this.plugin.snapshot?.() || null) !== this.drawnListing) this.refreshSafely(true); }, 1500);
    }, 600);
  }

  heldMentionPaths() {
    const api = pluginApi(this.app, "orbit-notify");
    let paths = [];
    try { paths = api?.version === 1 && typeof api.heldPaths === "function" ? api.heldPaths() : []; } catch { paths = []; }
    return new Set(Array.isArray(paths) ? paths.filter(p => typeof p === "string") : []);
  }

  scheduleCounts() {
    const { frameScheduler } = require("../../orbit-core/runtime/frame");
    this.countsAbort ||= new AbortController();
    void frameScheduler(this.contentEl.ownerDocument?.defaultView).task(() => this.drawStaleCounts(), { priority: "background", signal: this.countsAbort.signal, key: `orbit-board:${this.uid}:counts` });
  }

  drawStaleCounts() {
    if (!this.tabsControl || !this.countKeys) return;
    const snap = this.plugin.snapshot();
    if (!snap.available || snap.loading) return;
    const rev = typeof this.plugin.revisions === "function" ? this.plugin.revisions() : null;
    for (const tab of tabIds()) if (this.countKeys.get(tab) !== this.countKey(tab, snap, rev)) this.drawCount(tab, snap, rev);
  }

  decisionContext(snapshot) {
    const now = Date.now(), team = this.decisionTeam(), ballotKey = this.plugin.journalKindKey?.("ballot") ?? null;
    const held = decisionsModule().heldBallotsFor(this.app || this.plugin.app);
    const dataKey = JSON.stringify([ballotKey, this.plugin.serials?.reviews ?? null, team?.decisionFormat || 1, team?.tieBreaker || "", held.key]);
    const cached = this.decisionCache;
    if (cached && cached.decisionsRef === snapshot.decisions && cached.membersRef === snapshot.members && cached.dataKey === dataKey && ballotKey !== null && now < cached.validUntil) return cached;
    const ballots = Array.isArray(snapshot.ballots) ? snapshot.ballots : readBallots(this.plugin.provider());
    const ballotsByDecision = snapshot.ballotsByDecision instanceof Map ? snapshot.ballotsByDecision : indexBallots(ballots);
    const { decisionState } = decisionsModule(), name = login => this.memberLabel?.(login) || `@${login}`;
    const states = new Map(snapshot.decisions.map(r => [r.id, decisionState(r, ballotsByDecision.get(r.id) || [], { team, now, name, heldBallots: held.of })]));
    const wakes = [...states.values()].map(voteWake).filter(tm => tm > now);
    this.decisionEpoch = (this.decisionEpoch || 0) + 1;
    return this.decisionCache = {
      snapshot, dataKey, decisionsRef: snapshot.decisions, membersRef: snapshot.members, ballots, ballotsByDecision,
      team, now, validUntil: wakes.length ? Math.min(...wakes) : Infinity, states, members: snapshot.members || [], epoch: this.decisionEpoch,
    };
  }

  decisionTeam() { try { return this.plugin.provider()?.team?.() || null; } catch { return null; } }

  decisionMatches(record, snapshot, context, member = this.state.filters.assignee, query = this.state.filters.query.trim().toLocaleLowerCase()) {
    const todo = member === "@me" ? this.notifyKeys("decisions", snapshot) : null;
    if (!todo?.has(`decision:${record.id}`) && (member === "@me" ? !decisionsModule().decisionRelated(record, snapshot.actor, { ...context, state: context.states.get(record.id) }) : !this.memberMatches(record, snapshot, member))) return false;
    const priorities = this.filtersOf("decisions").priority || [];
    if (priorities.length && !priorities.includes(record.values.priority || "none")) return false;
    return !query || [record.values.title, ...(record.values.options || []).map(o => o.label)].some(s => String(s || "").toLocaleLowerCase().includes(query));
  }

  postTopics(snapshot, member, text) {
    const comments = commentsApi(this.app || this.plugin.app);
    if (typeof comments?.topics !== "function") return [];
    const { withoutDeletedPages, postRelated } = require("./posts-panel");
    const login = member === "@me" ? snapshot.actor : member && !member.startsWith("@") ? member : "";
    const topics = withoutDeletedPages(this.app || this.plugin.app, comments.topics({ member: member === "@unassigned" ? member : "", text }) || []);
    if (!member || member === "@unassigned") return topics;
    if (!login) return [];
    const members = this.mentionRoster(snapshot), unread = member === "@me" ? this.notifyKeys("discussions", snapshot) : null, { topicKey } = notifySections();
    return topics.filter(tp => unread?.has(topicKey(topicKindOf(tp), tp.id)) || postRelated(tp, login, c => this.commentMentions(c, members)));
  }

  mentionRoster(snapshot) {
    if (this.mentionMembers?.source !== snapshot.members) {
      this.mentionMembers = { source: snapshot.members, list: (snapshot.members || []).map(i => ({ id: i.id, label: i.values?.label, aliases: i.values?.aliases || [] })) };
      this.mentionCache = new Map();
    }
    return this.mentionMembers.list;
  }

  commentMentions(comment, members) {
    if (members !== this.mentionMembers?.list || (this.mentionCache?.size || 0) > 2000) this.mentionCache = new Map();
    const text = String(comment.values?.text || "");
    if (!this.mentionCache.has(text)) this.mentionCache.set(text, require("../../orbit-collab-core/markdown").mentions(text, members));
    return this.mentionCache.get(text);
  }

  renderConflictList(snapshot) {
    const conflicts = snapshot.tasks.filter(conflicted), key = JSON.stringify(conflicts.map(r => [r.id, r.values?.title]));
    if (key === this.conflictsKey) return;
    this.conflictsKey = key; this.conflicts.replaceChildren(); this.conflicts.hidden = !conflicts.length;
    if (!conflicts.length) return;
    const text = element(this.conflicts, "div", "orbit-board-conflict-text");
    element(text, "strong", "", "Needs resolution");
    element(text, "span", "orbit-board-help", "Outside board counts and filters. Resolve concurrent fields before moving or editing these tasks.");
    const list = element(this.conflicts, "div", "orbit-board-conflict-actions");
    for (const task of conflicts) {
      const ctrl = kit.button(list, { label: taskTitle(task), size: "small", onClick: () => { void this.plugin.run(taskTitle(task), () => this.plugin.openTask(task.id), ctrl, this); } });
    }
  }

  viewKey(snapshot) {
    const { folded: _f, ...tabOptions } = this.device().tabs[this.mode] || {};
    return [this.mode, this.state, this.selectedViewId, tabOptions, this.visitOf(this.mode), this.plugin.teamPrefs?.tabs?.[this.mode], this.includeBroadcast,
      this.mode === "posts" && this.filtersOf("posts").here?.length ? this.plugin.lastNote || "" : "", [...this.optimistic], snapshot.actor, snapshot.canWrite, snapshot.available,
      Boolean(snapshot.loading), snapshot.loading ? this.dataLoad?.snapshot.phase || "" : "", language()];
  }

  frameKey(snapshot) {
    return JSON.stringify([this.mode, this.layout, this.state.groupBy, this.opt("fields", "tasks"), this.opt("density"), snapshot.canWrite, snapshot.actor, snapshot.available, language()]);
  }

  renderData(force = true) {
    const snapshot = this.plugin.snapshot(), revisions = typeof this.plugin.revisions === "function" ? this.plugin.revisions() : null, view = this.viewKey(snapshot);
    force ||= !revisions;
    const whiteboard = this.mode === "tasks" && this.layout === "whiteboard";
    const bodySources = (TAB_DATA[this.mode] || []).filter(n => n !== "boardLayout");
    const headerKey = JSON.stringify([view, revisions ? { ...revisions, boardLayout: undefined } : null]);
    const bodyKey = JSON.stringify([view, bodySources.map(n => revisions?.[n])]);
    const layoutKey = whiteboard ? JSON.stringify([view, revisions?.boardLayout]) : "";
    const header = force || headerKey !== this.headerKey, body = force || bodyKey !== this.bodyKey;
    const layoutOnly = !body && whiteboard && layoutKey !== this.layoutKey;
    if (!header && !body && !layoutOnly) return;
    if (header) { this.renderHeader(snapshot, revisions); this.headerKey = headerKey; }
    if (body) {
      const tasks = !snapshot.loading && ["tasks", "mentions"].includes(this.mode) ? this.visibleTasks(snapshot) : [];
      if (this.renderBody(snapshot, tasks)) { this.bodyKey = bodyKey; this.layoutKey = layoutKey; }
    } else if (layoutOnly) {
      if (this.wb?.viewport?.isConnected) { void this.wbLoad(); this.layoutKey = layoutKey; }
      else if (this.renderBody(snapshot, this.visibleTasks(snapshot))) { this.bodyKey = bodyKey; this.layoutKey = layoutKey; }
    }
  }

  holdsDrag() { const h = this.plugin.dragView; return Boolean(this.plugin.dragged) && (!h || h === this); }

  watchDragGuard() {
    if (this.dragWatch) return;
    const doc = this.contentEl.ownerDocument, dragged = this.plugin.dragged;
    if (typeof doc?.addEventListener !== "function") return;
    const moveEvents = ["pointermove", "mousemove"], endEvents = ["dragend", "drop"];
    const release = () => {
      for (const n of moveEvents) doc.removeEventListener(n, moved, true);
      for (const n of endEvents) doc.removeEventListener(n, ended);
      this.dragWatch = null;
    };
    const finish = () => { release(); this.plugin.releaseDrag(dragged); this.refreshSafely(); };
    const moved = e => { if (e.buttons === 0) finish(); };
    const ended = () => { setTimeout(() => { if (this.dragWatch === watch) finish(); }, 0); };
    const watch = { release };
    for (const n of moveEvents) doc.addEventListener(n, moved, true);
    for (const n of endEvents) doc.addEventListener(n, ended);
    this.dragWatch = watch;
  }

  renderLoading(board) {
    this.disposeCachedPanels(); this.wbDispose?.(); this.frame = null;
    board.replaceChildren(); board.className = "orbit-board-columns is-scroll"; board.dataset.mode = this.mode;
    if (this.dataLoad?.snapshot.phase === "error") {
      require("../../orbit-core/ui/controls").errorState(board, { title: t("The shared tasks did not load."), detail: t(this.plugin.loadingProblem?.() || ""), retry: () => this.retryLoad(), announce: true });
      return true;
    }
    if (!this.dataLoad?.busy) this.startLoad();
    require("../../orbit-core/ui/loading").skeleton(board, { shape: "rows", count: 8 });
    return true;
  }

  renderBody(snapshot, tasks) {
    this.drawnListing = this.notifyListing(this.mode, snapshot);
    if (this.mode !== "tasks" || this.layout !== "board") { this.laneWaiting = null; this.showWaitingLine(0); }
    const mode = this.mode, board = this.board;
    if (snapshot.loading) return this.renderLoading(board);
    if (this.holdsDrag()) { this.watchDragGuard(); return false; }
    this.renderDeferred = [...this.discussions.values()].some(e => e.cleanup.composing && inside(e.host, board));
    if (this.renderDeferred) return false;
    const doc = this.contentEl.ownerDocument, active = doc.activeElement;
    const activeInBoard = Boolean(active && active !== doc.body && active !== doc.documentElement && inside(active, board));
    const focusedKey = activeInBoard ? active.dataset.focusKey : !active || active === doc.body || active === doc.documentElement ? this.pendingFocusKey : null;
    this.pendingFocusKey = null;
    this.focusTargets = [focusedKey, this.focusPost && `${this.focusPost.kind}:${this.focusPost.id}`, this.focusReview && `review:${this.focusReview}`].filter(Boolean);
    const frame = this.frameKey(snapshot);
    const keep = Boolean(snapshot.available) && frame === this.frame && (
      (mode === "tasks" && ["list", "table"].includes(this.layout) && Boolean(this.taskList?.root?.isConnected)) ||
      (mode === "tasks" && this.layout === "whiteboard" && Boolean(this.wb?.viewport?.isConnected)) ||
      (mode === "tasks" && this.layout === "board" && Boolean(this.boardLanes?.el?.isConnected && this.boardLanes.field === this.state.groupBy)) ||
      (["mentions", "reviews", "decisions", "posts", "notices"].includes(mode) && Boolean(this.panelList?.el?.isConnected && this.panelList.mode === mode))
    );
    const retainedFocus = activeInBoard && [...this.discussions.values()].some(e => inside(active, e.host)) ? active : null;
    const selection = retainedFocus?.tagName === "TEXTAREA" ? [retainedFocus.selectionStart, retainedFocus.selectionEnd, retainedFocus.selectionDirection] : null;
    const saveScroll = !keep && board.children.length > 0;
    const scrollLeft = saveScroll ? board.scrollLeft : 0;
    const scrollTop = saveScroll ? board.scrollTop : 0;
    const laneBodies = () => board.classList.contains("is-lanes")
      ? [...board.children].filter(n => n.classList?.contains("orbit-board-lane")).map((l, i) => [l.dataset.group ?? String(i), [...l.children].find(n => n.classList?.contains("orbit-board-lane-body"))])
      : [];
    const laneScroll = keep ? new Map() : new Map(laneBodies().map(([k, b]) => [k, b?.scrollTop || 0]));
    if (!keep) { this.wbDispose?.(); this.taskList = this.boardLanes = this.panelList = null; board.replaceChildren(); board.className = "orbit-board-columns is-scroll"; }
    this.frame = frame; board.dataset.mode = mode; board.classList.toggle("is-compact", this.opt("density") === "compact");
    const finish = () => {
      const roots = this.retainedRoots();
      for (const [k, e] of this.discussions) {
        let kept = false;
        for (let p = e.host; p; p = p.parentNode) if (roots.has(p)) { kept = true; break; }
        if (!kept) { e.cleanup(); this.discussions.delete(k); }
      }
      if (saveScroll) { board.scrollLeft = scrollLeft; board.scrollTop = scrollTop; }
      if (!keep) { for (const [k, b] of laneBodies()) if (b && laneScroll.get(k)) b.scrollTop = laneScroll.get(k); }
      if (retainedFocus && inside(retainedFocus, board) && doc.activeElement !== retainedFocus) { retainedFocus.focus({ preventScroll: true }); if (selection) retainedFocus.setSelectionRange(...selection); }
      this.focusTargets = [];
    };
    if (!snapshot.available) {
      this.disposeCachedPanels();
      kit.empty(board, { icon: "plug-zap", text: t("Enable Orbit Identity and refresh your Git identity to join the workspace.") });
      finish(); return true;
    }
    this.threadsApi = commentsApi(this.app || this.plugin.app);
    this.threadsService = this.plugin.commentsService?.() ?? null;
    if (mode === "decisions") this.renderDecisions(snapshot);
    else if (mode === "reviews") this.renderReviews(snapshot);
    else if (mode === "mentions") this.renderMentions(tasks, snapshot);
    else if (mode === "posts") this.renderPosts(snapshot);
    else if (mode === "notices") this.renderNotices(snapshot);
    else this.renderTasks(tasks, snapshot);
    finish();
    if (focusedKey && !retainedFocus && !board.contains(doc.activeElement)) {
      const controls = [...board.querySelectorAll("[data-focus-key]")];
      const target = controls.find(n => n.dataset.focusKey === focusedKey) || (focusedKey.endsWith("-toggle") ? controls.find(n => n.dataset.focusKey.endsWith("-toggle")) || this.search : null);
      target?.focus({ preventScroll: true });
    }
    return true;
  }

  memberMatches(record, snapshot, filter = this.state.filters.assignee) {
    const member = filter === "@me" ? snapshot.actor : filter;
    if (!filter) return true;
    if (!member) return false;
    const eligible = record.values.eligible || [], participants = [...eligible, ...(record.values.editors || [])];
    return member === "@unassigned" ? !participants.length : (!eligible.length || record.values.owner === member || participants.includes(member));
  }

  renderPeople(parent, logins, snapshot, { max = 3 } = {}) {
    const members = memberIndex(snapshot), known = logins.filter(id => members.has(id)), others = logins.filter(id => id && !members.has(id));
    const api = this.plugin.provider();
    const stack = kit.avatarStack(parent, known, { max, renderPerson: (to, login) => api?.renderPerson?.(to, login) });
    if (others.length) {
      const note = kit.el(stack, "span", "orbit-ui-avatars-more", t("{count} unregistered", { count: others.length }));
      note.title = t("Source references, not members: {members}", { members: others.map(id => `@${friendly(id)}`).join(", ") });
    }
    return stack;
  }
}

class OrbitBoardPlugin extends Plugin {
  async onload() {
    this.logger = createLogger(this.app, { plugin: this.manifest?.id || "orbit-board", build: this.manifest?.version });
    configureI18n(languageResolver(this.app, { preferredBy: "orbit-identity" }));
    permissions.configurePermissions({ isAdmin: login => { try { return this.app.plugins?.plugins?.["orbit-identity"]?.api?.isAdmin?.(login) === true; } catch { return false; } } });
    this.active = true; this.drafts = new Map(); this.subscribers = new Set(); this.modals = new Set();
    this.readyWaiters = new Set(); this.reported = new Set(); this.routeDisposers = [];
    this.releaseDrag();
    this.serials = { workspace: 0, journal: 0, identity: 0, comments: 0, moves: 0, lifecycle: 0, reviews: 0, layout: 0, boardLayout: 0, access: 0, notices: 0 };
    this.data = null;
    this.registerView(VIEW_TYPE, leaf => new OrbitBoardView(leaf, this));
    this.registerChangeEvents();
    this.registerProtocol();
    this.registerRoutes();
    this.ribbon = this.addRibbonIcon("kanban-square", "Orbit Board", () => { void this.run("Open board", () => this.openBoard()); });
    this.labelRibbon();
    this.commands = [
      this.addCommand({ id: "open-board", name: t("Open board"), callback: () => { void this.run("Open board", () => this.openBoard()); } }),
      this.addCommand({ id: "new-task", name: t("New task"), callback: () => { void this.run("New task", () => this.openNewTask()); } }),
      this.addCommand({ id: "refresh-board", name: t("Refresh shared tasks"), callback: () => { void this.run("Refresh shared tasks", () => this.refreshNow()); } }),
    ];
    this.api = this.publicApi();
    const [data] = await Promise.all([this.readData(), followLayout(this, () => this.changed("layout"))]);
    if (!this.active) return;
    if (this.boardViews().length) this.applyTeamData(data); else this.data = data;
  }

  get model() { return this.readModelState ||= new (readModel().ReadModel)(); }
  async readData() { if (typeof this.loadData !== "function") return null; try { return await this.loadData(); } catch { return null; } }
  get teamPrefs() {
    if (this.teamPrefsMemo?.data !== this.data) this.teamPrefsMemo = { data: this.data, value: viewOptionsMod().teamPrefsFrom(this.data) };
    return this.teamPrefsMemo.value;
  }
  get prefs() { return { projectRoot: this.teamPrefs.projectRoot }; }
  boardViews() { return (this.app.workspace.getLeavesOfType?.(VIEW_TYPE) || []).map(l => l.view).filter(Boolean); }

  registerRoutes() {
    const router = sharedRouter(this.app);
    if (!router) return;
    this.routeDisposers.push(
      router.register("board.openTask", (payload = {}) => this.openTask(payload.id, { inBoard: true, commentId: payload.focusCommentId || payload.commentId || "" }), this),
      router.register("board.openDecision", (payload = {}) => this.openDecision(payload.id, { inBoard: true, ballot: Boolean(payload.ballot), commentId: payload.focusCommentId || payload.commentId || "" }), this),
      router.register("board.openSection", (payload = {}) => this.openSection(payload.section || "tasks", payload), this),
    );
  }

  registerChangeEvents() {
    const ws = this.app.workspace, cache = this.app.metadataCache, vault = this.app.vault;
    const map = [["orbit-access:changed", "access"], ["orbit-identity:changed", "identity"], ["orbit-comments:changed", "comments"],
      ["orbit-moves:changed", "moves"], ["orbit-identity:lifecycle", "lifecycle"], ["orbit-references:changed", "lifecycle"],
      ["orbit-reviews:changed", "reviews"], ["orbit-board-layout:changed", "boardLayout"]];
    for (const [ev, key] of map) this.registerEvent(ws.on(ev, () => this.changed(key)));
    this.registerEvent(ws.on("orbit-collab:changed", d => this.journalChanged(d)));
    this.registerEvent(ws.on("orbit-workspace:changed", d => this.workspaceChanged(d)));
    this.registerEvent(ws.on("orbit-notify:changed", () => {
      this.serials.notices++;
      for (const v of this.boardViews()) { v.syncExternalNoticeRead?.(); v.mentionTimesChanged?.(); if (v.mode === "notices") v.refreshSafely?.(); }
    }));
    this.registerEvent(ws.on("orbit-notify:counts", () => { for (const v of this.boardViews()) v.notifyCountsChanged?.(); }));
    this.registerEvent(ws.on("orbit-language:changed", () => this.languageChanged()));
    this.reviewSignatures = new Map();
    if (typeof cache?.on === "function") this.registerEvent(cache.on("changed", (f, _d, m) => this.reviewPageChanged(f?.path, m?.frontmatter)));
    if (typeof vault?.on === "function") {
      this.registerEvent(vault.on("delete", f => this.reviewPageChanged(f?.path, null)));
      this.registerEvent(vault.on("rename", (f, prev) => { this.reviewPageChanged(prev, null); this.reviewPageChanged(f?.path, cache?.getFileCache?.(f)?.frontmatter); }));
    }
    this.registerEvent(ws.on("orbit-comments:ready", () => this.commentsChanged(false)));
    this.registerEvent(ws.on("orbit-comments:unload", () => this.commentsChanged(true)));
    this.lastNote = ws.getActiveFile?.()?.path || "";
    this.registerEvent(ws.on("file-open", file => {
      if (!file || file.extension?.toLowerCase?.() !== "md" || file.path === this.lastNote) return;
      this.lastNote = file.path;
      for (const v of this.boardViews()) if (v.mode === "posts" && v.filtersOf?.("posts").here?.length) v.refreshSafely?.();
    }));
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

  labelRibbon() { this.ribbon?.setAttribute?.("aria-label", t("Open Orbit Board")); }

  languageChanged() {
    this.labelRibbon();
    for (const [i, [, label]] of COMMANDS.entries()) {
      const cmd = this.commands?.[i];
      if (!cmd || typeof cmd.name !== "string") continue;
      const prev = cmd.label || "", prefix = prev && cmd.name.endsWith(prev) ? cmd.name.slice(0, cmd.name.length - prev.length) : "";
      cmd.label = t(label); cmd.name = `${prefix}${cmd.label}`;
    }
    for (const v of this.boardViews()) v.languageChanged?.();
  }

  publicApi() {
    return {
      version: 1,
      openTask: (id, options) => this.run("Open task", () => this.openTask(id, options)),
      openDecision: (id, options) => this.run("Open decision", () => this.openDecision(id, options)),
      openSection: (section, options) => this.run("Open board", () => this.openSection(section, options)),
      openThread: options => this.run("Open discussion", () => this.openThread(options)),
      openForMember: (member, panel) => this.openForMember(member, panel),
      openDiscussion: (id, options) => this.openDiscussion(id, options),
      openPosts: async ({ member, text = "" } = {}) => {
        const view = await this.openBoard();
        if (view) { view.setSearch(text); view.selectTab("posts", member ?? (text ? "" : undefined)); }
      },
      openReviews: path => this.openReviews(path),
      openNotices: id => this.run("Open message board", () => this.openNotices(id)),
      migrateTasksToDb: options => this.migrateTasksToDb(options),
      personalLink: member => this.personalLink(member),
      query: filters => this.provider()?.workspace?.query(filters) || [],
      createTask: values => {
        const api = this.provider();
        if (!api?.workspace) throw new Error("Enable Orbit Identity v1 in Settings → Community plugins, then retry.");
        const target = taskCreateTargetPath(this.app, api, this.snapshot(), values) || `${MEMBER_ROOT}/`;
        return assertNoteAccess(this.app, api, target, { action: "edit" }).then(() => api.workspace.createTask(values));
      },
      updateTask: (id, patch, options) => {
        const api = this.provider();
        if (!api) throw new Error("Enable Orbit Identity v1 in Settings → Community plugins, then retry.");
        const record = api.get?.("task", id);
        return record?.source?.path
          ? assertNoteAccess(this.app, api, record.source.path, { action: "edit", doc: docPolicyOf(record) }).then(() => api.mutate("task", id, patch, options))
          : api.mutate("task", id, patch, options);
      },
      history: (id, limit) => this.provider()?.workspace?.history?.(id, limit) || [],
      exportCanvas: async (ids, options) => (await this.readyProvider(true)).workspace.exportCanvas(ids, options),
    };
  }

  async onExternalSettingsChange() {
    if (!this.active || typeof this.loadData !== "function") return;
    let data;
    try { data = await this.loadData(); } catch { return; }
    if (this.active && JSON.stringify(data) !== JSON.stringify(this.data)) this.applyTeamData(data);
  }

  applyTeamData(data) {
    this.data = data;
    for (const v of this.boardViews()) {
      try { v.invalidate?.(); v.refreshSafely?.(true); } catch (e) { this.logger?.error?.("board.team-view-failed", e); }
    }
  }

  async saveTeamPrefs(values) {
    if (!this.teamEditable()) throw new Error("Only a maintainer can change the team's default view.");
    const data = { ...(this.data && typeof this.data === "object" ? this.data : {}), ...values };
    await this.saveData(data); this.applyTeamData(data);
  }

  teamEditable() { const tm = teamSettings(this.app, "orbit-board"); return Boolean(tm?.managed && tm.editable); }
  provider() {
    const api = pluginApi(this.app, "orbit-identity");
    return api?.version === 1 && api.workspace?.version === 1 ? api : null;
  }
  identityExpected() { try { return this.app.plugins?.enabledPlugins?.has?.("orbit-identity") === true; } catch { return false; } }

  isLoading(api = this.provider()) {
    if (!api) return this.active === true && this.identityExpected();
    const rev = readNumber(() => api.workspace?.revision);
    if (rev === null || rev > 0) return false;
    try { return this.app[STARTUP_REGISTRY]?.reached?.("identity:workspace") !== true; } catch { return true; }
  }

  loadingProblem() {
    return this.provider() ? "Orbit Identity has not finished reading the workspace. Retry, or check Orbit Identity's status in the status bar."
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
    const ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort(new Error("timeout")), readModel().DATA_WAIT_MS);
    try { await this.whenDataReady({ signal: ctrl.signal }).catch(() => false); } finally { clearTimeout(timer); }
  }

  checkReadyWaiters() { for (const w of [...(this.readyWaiters || [])]) w.check(); }
  canWrite() { const api = this.provider(); try { return Boolean(api?.getActor()) && api.errors().length === 0 && !workspaceBlocks(api); } catch { return false; } }
  holdDrag(view, token, { heads = null, lane = null } = {}) { this.dragged = token; this.dragHeads = heads; this.dragLane = lane; this.dragView = view; }
  releaseDrag(token = this.dragged) { if (this.dragged !== token) return false; this.dragged = this.dragHeads = this.dragLane = this.dragView = null; return true; }

  changed(source) { if (this.serials && source in this.serials) this.serials[source]++; this.checkReadyWaiters(); this.notify(); }
  journalChanged(detail) { const api = this.provider(); if (api) this.model.journalEvent(providerId(api), detail, this.rawJournalRevision(api)); this.changed("journal"); }
  workspaceChanged(detail) { const api = this.provider(); if (api) this.model.workspaceEvent(providerId(api), detail); this.changed("workspace"); }
  rawJournalRevision(api) { return typeof api?.journalRevision === "function" ? (readText(() => api.journalRevision()) ?? `s${this.serials.journal}`) : `s${this.serials.journal}`; }
  journalKindKey(kind, api = this.provider()) { return api ? this.model.journalKey(providerId(api), kind, this.rawJournalRevision(api), this.serials.identity) : null; }

  revisions() {
    const api = this.provider(), rev = { ...(this.serials || {}), provider: providerId(api) };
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
      const value = loading ? { ...unavailableSnapshot(""), available: true, loading: true }
        : unavailableSnapshot("Orbit Identity v1 is unavailable. Enable or update Orbit Identity in Settings → Community plugins, then Refresh.");
      return (this.snapshotCache = { missing: loading, value }).value;
    }
    let probe = null;
    try {
      const ws = api.workspace;
      probe = JSON.stringify([providerId(api), readNumber(() => ws?.revision), readNumber(() => ws?.recordsRevision), this.rawJournalRevision(api),
        this.serials.workspace, this.serials.journal, this.serials.moves, this.serials.lifecycle, this.serials.identity, api.getActor(), this.isLoading(api)]);
    } catch { probe = null; }
    if (probe && this.snapshotCache?.probe === probe) return this.snapshotCache.value;
    const value = this.readSnapshot(api);
    this.snapshotCache = probe && value.available ? { probe, value } : null;
    return value;
  }

  readSnapshot(api) {
    try {
      const provider = providerId(api), loading = this.isLoading(api), actor = api.getActor(), journal = api.errors(), blocked = workspaceBlocks(api);
      const tasks = this.taskPart(api, provider), taskList = this.lifecycleTasks(tasks.value);
      const decisions = this.journalPart(api, provider, "decisionRecords", "decision", [this.serials.lifecycle], () => this.liveDecisions(api.list("decision")));
      const ballots = this.journalPart(api, provider, "ballotRecords", "ballot", [], () => readBallots(api));
      const comments = this.journalPart(api, provider, "commentRecords", "comment", [], () => api.list("comment"));
      const views = this.journalPart(api, provider, "viewRecords", "view", [], () => api.list("view"));
      const members = this.memberPart(api, provider);
      const errors = [...journal, ...(api.workspace?.diagnostics || [])], quarantinedPaths = quarantined(api) || [];
      const canWrite = !loading && Boolean(actor) && !journal.length && !blocked;
      const reason = loading ? "" : journal.length || blocked ? "Journal diagnostics block all writes. Fix the original sync/corruption issue without deleting history, then Refresh. See diagnostics below."
        : !actor ? "Read-only: configure a GitHub noreply Git identity for this vault, refresh it in Orbit Identity, then Refresh this board." : "";
      const identity = JSON.stringify([provider, tasks.gen, this.serials.lifecycle, decisions.gen, ballots.gen, comments.gen, views.gen, members.gen, loading, actor, canWrite, reason, errors, quarantinedPaths]);
      if (this.assembled?.identity === identity && this.assembled.value.tasks === taskList) return this.assembled.value;
      const value = { available: true, loading, actor, canWrite, quarantined: quarantinedPaths, tasks: taskList, members: members.value, views: views.value,
        decisions: decisions.value, ballots: ballots.value, ballotsByDecision: indexBallots(ballots.value), comments: comments.value, errors, reason };
      return (this.assembled = { identity, value }).value;
    } catch (error) {
      return { ...unavailableSnapshot("Orbit Identity could not read the journal. Refresh identity and retry."), errors: [error instanceof Error ? error.message : "Unknown error"] };
    }
  }

  taskPart(api, provider) {
    const ws = api.workspace, model = this.model, journalKey = this.journalKindKey("task", api), moves = this.serials.moves;
    const key = JSON.stringify([provider, model.workspaceKey(provider, ws, this.serials.workspace), journalKey, moves]);
    const prev = model.part("taskRecords");
    if (prev?.key === key) return prev;
    const sameSrc = prev?.provider === provider && prev.journalKey === journalKey && prev.moves === moves;
    const touched = sameSrc ? model.workspaceDelta(provider, ws, prev.recordsRevision) : null;
    const read = id => { const r = api.get("task", id); return r ? followTasks(api, [r])[0] : null; };
    const value = touched ? readModel().applyTaskDelta(prev.value, touched, read) : followTasks(api, api.list("task"));
    return model.store("taskRecords", key, value, { provider, journalKey, moves, recordsRevision: model.workspaceBuilt(provider, ws) });
  }

  lifecycleTasks(list) {
    let refs = null;
    try { refs = this.app.plugins?.plugins?.["orbit-identity"]?.api?.references || null; } catch { refs = null; }
    if (refs?.version !== 1 || typeof refs.recordState !== "function" || !Array.isArray(list)) return list;
    const memo = this.lifecycleTaskMemo, serial = this.serials.lifecycle;
    if (memo && memo.list === list && memo.serial === serial && memo.references === refs) return memo.value;
    let changed = false;
    const out = [];
    for (const task of list) {
      let fact = null;
      try { fact = refs.recordState("task", task.id); } catch { fact = null; }
      if (fact?.state === "deleted") { changed = true; continue; }
      if (fact?.state === "archived") {
        changed = true;
        out.push({ ...task, values: { ...task.values, archived: true }, lifecycle: Object.freeze({ state: "archived", at: typeof fact.at === "string" ? fact.at : "", by: typeof fact.actor === "string" ? fact.actor : "" }) });
        continue;
      }
      out.push(task);
    }
    const value = changed ? out : list;
    this.lifecycleTaskMemo = { list, serial, references: refs, value };
    return value;
  }

  journalPart(api, provider, name, kind, extra, build) {
    const key = JSON.stringify([provider, this.journalKindKey(kind, api), ...extra]), prev = this.model.part(name);
    return prev?.key === key ? prev : this.model.store(name, key, build());
  }

  memberPart(api, provider) {
    const key = JSON.stringify([provider, this.journalKindKey("member", api), this.serials.identity, readNumber(() => api.workspace?.revision) ?? this.serials.workspace]);
    const prev = this.model.part("memberRecords");
    return prev?.key === key ? prev : this.model.store("memberRecords", key, membersOf(api), {}, sameJson);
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

  assertActive() { if (!this.active) throw new Error("Orbit Board is no longer active. Re-enable it before retrying."); }
  liveProvider() { this.assertActive(); const api = this.provider(); if (!api) throw new Error("Enable Orbit Identity v1 in Settings → Community plugins, then retry."); return api; }
  writableProvider() {
    const api = this.liveProvider();
    if (!api.getActor()) throw new Error("Configure your vault's GitHub noreply Git identity and refresh it in Orbit Identity first.");
    if (api.errors().length || workspaceBlocks(api)) throw new Error("Journal errors block writes. Repair the original sync/corruption issue and refresh first.");
    return api;
  }

  async readyProvider(write = false) {
    const api = this.liveProvider();
    await this.freshProvider(api);
    if (!this.active) throw new Error("Orbit Board was disabled during this action. No new action was started.");
    if (this.provider() !== api) throw new Error("Orbit Identity reloaded during this action. Retry with the current provider.");
    return write ? this.writableProvider() : api;
  }

  freshProvider(api) {
    if (typeof api.currentRefresh === "function") return api.currentRefresh();
    const st = this.refreshState;
    if (st?.api === api && st.promise) return st.promise;
    if (st?.api === api && Date.now() - st.at < readModel().PROVIDER_FRESH_MS) return Promise.resolve();
    const promise = invoke(() => api.refresh()).then(() => { this.refreshState = { api, at: Date.now(), promise: null }; },
      err => { if (this.refreshState?.promise === promise) this.refreshState = null; throw err; });
    this.refreshState = { api, at: 0, promise };
    return promise;
  }

  async refreshNow() { const api = this.liveProvider(); this.refreshState = null; await api.refresh(); this.notify(); }

  commentsChanged(unloading) {
    if (unloading) retireComments(this.app);
    const api = commentsApi(this.app), svc = this.commentsService();
    for (const v of this.boardViews()) {
      if (!unloading && api && v.threadsApi === api && v.threadsService === svc) continue;
      v.disposeDiscussions?.(); v.invalidate?.();
    }
    this.changed("comments");
  }

  commentsService() { try { return this.provider()?.comments ?? null; } catch { return null; } }
  subscribe(cb) { this.subscribers.add(cb); return () => this.subscribers.delete(cb); }
  notify() { (this.notifySoon ||= frameBatched(() => this.notifyNow()))(); }

  notifyNow() {
    if (!this.active) return;
    const span = this.logger?.span("board.render", { views: this.subscribers?.size || 0 });
    for (const cb of this.subscribers || []) { try { cb(); } catch (e) { this.logger?.error("board.render-failed", e); } }
    span?.end();
  }

  reportOnce(event, error, data = {}) {
    const sig = `${event}:${error instanceof Error ? error.message : String(error)}`;
    if (this.reported?.has(sig)) return;
    this.reported?.add(sig);
    this.logger?.warn?.(event, { ...data, error: error instanceof Error ? error.message : String(error) });
  }

  async run(label, action, control, view = null) {
    const running = this.runningControls ||= new WeakMap(), target = view || statusView(this, control);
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
    let leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE)[0];
    if (!leaf) { leaf = this.app.workspace.getLeaf("tab"); await leaf.setViewState({ type: VIEW_TYPE, active: true }); }
    await this.app.workspace.revealLeaf(leaf);
    if (typeof leaf.loadIfDeferred === "function") await leaf.loadIfDeferred();
    return typeof leaf.view?.selectTab === "function" ? leaf.view : null;
  }

  openNewTask() { this.liveProvider(); new (taskModals().TaskEditorModal)(this).open(); }

  documentControls(parent, record, { compact = false } = {}) {
    const api = this.provider();
    if (!record.source || record.source.managed || typeof api?.workspace?.updateDocument !== "function") return null;
    const section = element(parent, compact ? "div" : "details", `orbit-board-document-controls${compact ? " is-compact" : ""}`);
    if (!compact) element(section, "summary", "orbit-board-help", "Source document properties");
    element(section, "p", "orbit-board-help", "These properties apply to the whole source document. Contributors are separate from ownership; only the explicit owner can change permissions.");
    for (const [field, entries] of [["priority", PRIORITIES.map(id => [id, titleCase(id)])], ["permission", PERMISSIONS.map(id => [id, PERMISSION_LABELS[id]])]]) {
      const ctrl = select(property(section, fieldLabel(field)), entries, record.values[field] || (field === "priority" ? "none" : "team"));
      const refused = record.source?.path ? noteAccessRefusal(this.app, api, record.source.path, { action: "edit", actor: api.getActor(), doc: docPolicyOf(record) }) : null;
      const locked = () => !this.canWrite() || !canEdit(record, api.getActor()) || Boolean(refused) || (field === "permission" && !permissions.canChangePolicy(record, api.getActor()));
      ctrl.disabled = locked();
      if (refused) ctrl.title = refused.text;
      ctrl.addEventListener("change", () => {
        ctrl.disabled = true;
        void this.run("Update document properties", async () => {
          const live = await this.readyProvider(true), cur = live.get("task", record.id);
          if (!cur || !canEdit(cur, live.getActor()) || (field === "permission" && !permissions.canChangePolicy(cur, live.getActor()))) throw new Error("Only the explicit owner can change document permissions.");
          const target = cur.source?.path || record.source?.path;
          if (target) await assertNoteAccess(this.app, live, target, { action: "edit", doc: docPolicyOf(cur) });
          if (typeof live.workspace.updateDocument !== "function") throw new Error("Update and enable Orbit Identity first.");
          await live.workspace.updateDocument(target, { [field]: ctrl.value }, record.source.documentHash);
        }, ctrl).then(() => { ctrl.disabled = locked(); });
      });
    }
    return section;
  }

  canonicalMember(member) {
    if (typeof member !== "string" || member !== member.trim().toLowerCase() || !validLogin(member)) throw new Error("Choose a canonical lowercase GitHub member login.");
    return member;
  }

  personalLink(member) { return `obsidian://orbit-board?vault=${encodeURIComponent(this.app.vault.getName())}&member=${encodeURIComponent(this.canonicalMember(member))}&panel=tasks`; }
  taskLink(id) { return `obsidian://orbit-board?vault=${encodeURIComponent(this.app.vault.getName())}&task=${encodeURIComponent(id)}`; }
  reviewLink(path) { return `obsidian://orbit-board?vault=${encodeURIComponent(this.app.vault.getName())}&review=${encodeURIComponent(path)}`; }

  async openSection(section = "tasks", { member, reset = false } = {}) {
    const tab = section === "discussions" ? "posts" : section;
    if (!isTab(tab)) throw new Error("This board link names an unknown list.");
    const view = await this.openBoard();
    view?.selectTab(tab, member, reset);
    return view;
  }

  async openReviews(path = "") {
    if (path && (typeof path !== "string" || !safeNotePath(path))) throw new Error("Unsafe note path. Use an existing vault-relative Markdown path.");
    const view = await this.openBoard();
    if (!view) return null;
    let member;
    if (path) {
      const { INVOLVED } = require("./reviews-panel");
      view.focusReview = path; view.setSearch("");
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
      const { reviewState, reviewersOf } = require("../../orbit-collab-core/review-state"), revs = frontmatter ? reviewersOf(frontmatter) : [];
      sig = revs.length ? JSON.stringify([revs, reviewState(frontmatter) || ""]) : "";
    } catch { sig = ""; }
    if ((this.reviewSignatures.get(path) || "") === sig || (!sig && !this.reviewSignatures.has(path))) return;
    if (sig) this.reviewSignatures.set(path, sig); else this.reviewSignatures.delete(path);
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

  async propose(id) {
    await this.readyProvider(true);
    const api = pluginApi(this.app, "orbit-decisions");
    if (api?.version !== 1 || typeof api.proposeFromTask !== "function") throw new Error("Enable Orbit Decisions to draft a proposal.");
    return api.proposeFromTask(id);
  }

  async promote(record) {
    const api = this.writableProvider(), cur = api.get("task", record.id);
    if (!cur || conflicted(cur) || !same(cur.heads, record.heads)) throw new Error("This source changed. Refresh and review it before creating a personal task.");
    return taskModals().openConvertTask(this, cur);
  }

  async linkMention(record) {
    const api = this.writableProvider(), cur = api.get("task", record.id);
    if (!cur || conflicted(cur) || !same(cur.heads, record.heads)) throw new Error("This mention changed. Refresh and review it before linking it.");
    const { pickTasks, taskItem } = require("../../orbit-collab-core/pickers");
    const actor = api.getActor(), tasks = this.snapshot().tasks.filter(r => !MENTION_KINDS.includes(r.nativeKind) && !conflicted(r));
    const describe = r => {
      if (!r.source?.personal) return { ...taskItem(r), disabled: true, hint: t("Only tasks in member task notes can link mentions.") };
      if (!canEdit(r, actor)) return { ...taskItem(r), disabled: true, hint: t("You do not have permission to edit this item.") };
      const ref = r.source?.path ? noteAccessRefusal(this.app, api, r.source.path, { action: "edit", actor, doc: docPolicyOf(r) }) : null;
      return ref ? { ...taskItem(r), disabled: true, hint: ref.text } : taskItem(r);
    };
    pickTasks(this.app, { tasks, title: t("Link to task"), applyLabel: t("Link"), describe, onApply: async id => {
      const live = await this.readyProvider(true), task = live.get("task", id);
      if (!task) throw new Error("Native task not found; refresh the watched folders.");
      if (task.source?.path) await assertNoteAccess(this.app, live, task.source.path, { action: "edit", doc: docPolicyOf(task) });
      await live.workspace.linkMention(record.id, id, task.heads);
    } });
  }

  async migrateTasksToDb(options = {}) {
    const api = options.dryRun === false ? this.writableProvider() : this.liveProvider();
    return require("./task-db").migratePersonalTasks(this.app, api, options);
  }

  migrateTasksCommand(view) {
    this.liveProvider();
    require("./task-db").openMigrateModal(this, view);
  }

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
    new (decisionsModule().DecisionSummaryModal)(this, id).open();
  }

  openDiscussion(id, { anchor = null } = {}) {
    const rec = this.provider()?.get("task", id);
    if (!rec) throw new Error("Task unavailable.");
    const comments = commentsApi(this.app);
    if (typeof comments?.openDiscussion !== "function") throw new Error(t(COMMENTS_MISSING));
    if (!anchor) {
      const find = () => {
        for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
          const card = [...leaf.view.contentEl.querySelectorAll(".orbit-board-row, .orbit-board-card")].find(c => c.dataset.orbitTopicId === id && c.dataset.orbitTopicKind === "task");
          if (card) return card;
        }
        return null;
      };
      if (!find()) return this.openTask(id);
      anchor = find; anchor.ownerDocument = find()?.ownerDocument;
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
      if (!this.knownTask(id)) await this.refreshQuietly();
      if (!this.knownTask(id)) throw new Error("Task not found in the current shared journal. Refresh and review the source.");
    }
    if ((options?.inBoard || options?.view === "detail") && !options?.modal) {
      const view = await this.openBoard();
      if (view && view.openDetail("task", id, { commentId: options?.commentId })) return view;
    }
    new (taskModals().TaskDetailModal)(this, id, { commentId: options?.commentId }).open();
  }

  async refreshQuietly() {
    const api = this.liveProvider();
    let timer = null;
    const deadline = new Promise(resolve => { timer = setTimeout(resolve, readModel().DATA_WAIT_MS); });
    try { await Promise.race([this.freshProvider(api).catch(() => false), deadline]); } finally { clearTimeout(timer); }
  }

  async openThread({ topicKind = "document", topicId = "", commentId = "" } = {}) {
    const kind = { mention: "task", request: "task" }[topicKind] || topicKind;
    if (!["task", "decision", "document"].includes(kind) || typeof topicId !== "string" || !topicId) throw new Error("This discussion is unavailable.");
    const view = await this.openBoard();
    if (view) {
      view.setVisit("posts", { filters: {}, state: "all" }); view.setSearch("");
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
    const comments = commentsApi(this.app);
    if (typeof comments?.reveal === "function") return comments.reveal({ topicId, commentId });
    throw new Error(t(COMMENTS_MISSING));
  }

  async openNote(path) {
    if (typeof path !== "string" || !safeNotePath(path)) throw new Error("Unsafe note path. Use an existing vault-relative Markdown path.");
    const file = this.app.vault.getAbstractFileByPath(followPath(this.provider(), path));
    if (!(file instanceof TFile) || file.extension.toLowerCase() !== "md") throw new Error("The linked Markdown note does not exist. No file was created.");
    await this.app.workspace.getLeaf(false).openFile(file);
  }

  onunload() {
    this.active = false;
    for (const off of this.routeDisposers || []) { try { off(); } catch {} }
    this.routeDisposers = [];
    this.notifySoon?.cancel();
    void this.logger?.dispose().catch(() => {});
    clearTimeout(this.reviewTimer);
    for (const w of [...(this.readyWaiters || [])]) w.abort(new Error("Orbit Board was disabled during this action. No new action was started."));
    this.api = undefined; this.releaseDrag();
    for (const m of [...(this.modals || [])]) m.close();
    this.subscribers?.clear();
    try { require("../../orbit-core/ui/floating").closeOverlays(this); }
    catch (e) { this.logger?.warn?.("board.overlays-close-failed", { error: e instanceof Error ? e.message : String(e) }); }
    releaseKitStyles(this);
  }
}

module.exports = OrbitBoardPlugin;
OrbitBoardPlugin.OrbitBoardView = OrbitBoardView;
