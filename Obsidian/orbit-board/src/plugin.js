"use strict";

const { Plugin, ItemView, Notice, TFile } = require("obsidian");
const permissions = require("../../orbit-collab-core/permissions");
const { t, configureI18n, registerCatalogs, language, languageResolver } = require("../../orbit-core/runtime/i18n");
const { createLogger } = require("../../orbit-collab-core/diagnostics");
const { followLayout } = require("../../orbit-collab-core/store-layout");
const pluginData = () => require("../../orbit-core/runtime/plugin-data");

const VIEW_TYPE = "orbit-board";
const pluginApi = (app, id) => { try { return app?.plugins?.plugins?.[id]?.api || null; } catch { return null; } };
const ui = () => require("./ui");
const kitMod = () => require("../../orbit-collab-core/ui-kit");
const notifySections = () => require("../../orbit-collab-core/notify-sections");
const readModel = () => require("./read-model");
const taskModals = () => require("./task-modals");
const panelsModule = () => require("./panels");
const viewOptionsMod = () => require("./view-options");
const sharedTab = () => require("../../orbit-core/collab/shared-tab");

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
const PANEL_RENDERERS = { decisions: "renderDecisions", reviews: "renderReviews", mentions: "renderMentions", posts: "renderPosts", notices: "renderNotices" };
const EMPTY_MAP = new Map();
const QUIT_SAVE_MS = 3000;
const ballotIndexCache = new WeakMap();
let viewSerial = 0;
let panelsInstalled = false;

const providerId = api => readModel().providerId(api);
const readNumber = fn => readModel().readNumber(fn);
const readText = fn => readModel().readText(fn);
const tabIds = () => viewOptionsMod().TABS.map(([id]) => id);
const isTab = id => tabIds().includes(id);
const defaultFilters = () => ({ ...ui().emptyFilters(), assignee: DEFAULT_MEMBER });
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
    has: route => routes.has(route),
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
  for (const item of ballots) {
    const did = item?.values?.decisionId || (typeof item?.id === "string" && item.id.includes("--") ? item.id.slice(0, item.id.indexOf("--")) : "");
    if (did) (map.get(did) || map.set(did, []).get(did)).push(item);
  }
  ballotIndexCache.set(ballots, map);
  return map;
}

function installPanels() {
  if (panelsInstalled) return;
  panelsInstalled = true;
  const p = panelsModule();
  Object.assign(
    OrbitBoardView.prototype,
    viewOptionsMod().viewOptions,
    require("./tasks-panel").tasksPanel,
    p.mentionsPanel,
    p.reviewsPanel,
    p.decisionsPanel,
    p.postsPanel,
    p.noticesPanel,
    require("./whiteboard-panel").whiteboardPanel,
  );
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
  const active = ws?.getActiveViewOfType?.(OrbitBoardView);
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

function makeBanner(root, tag, cls, tone, role, hidden = false) {
  const node = ui().element(root, tag, `${cls} orbit-ui-banner`);
  node.dataset.tone = tone;
  if (role) node.setAttribute("role", role);
  if (hidden) node.hidden = true;
  return node;
}

class OrbitBoardView extends ItemView {
  constructor(leaf, plugin) {
    installPanels();
    super(leaf);
    this.plugin = plugin;
    this.app = plugin.app || this.app;
    const view = this;
    this.state = {
      filters: defaultFilters(),
      get groupBy() { return view.opt("groupBy", "tasks"); },
      set groupBy(v) { view.setOpt("groupBy", v, "tasks"); },
      get sortBy() { return view.opt("sort", "tasks"); },
      set sortBy(v) { view.setOpt("sort", v, "tasks"); },
    };
    Object.assign(this, { selectedViewId: "", mode: "tasks", uid: `orbit-board-${++viewSerial}` });
    for (const k of ["folded", "discussions", "memberByTab", "pages", "taskLists", "boardLanesByField", "panelLists", "optimistic"]) this[k] = new Map();
  }

  get layout() { return this.opt("layout", "tasks"); }
  set layout(v) { this.setOpt("layout", v, "tasks"); }
  get includeBroadcast() { return this.opt("broadcast", "mentions") !== false; }
  set includeBroadcast(v) { this.setOpt("broadcast", Boolean(v), "mentions"); }
  getViewType() { return VIEW_TYPE; }
  getDisplayText() { return t("Orbit Board"); }
  getIcon() { return "kanban-square"; }

  detailState() {
    const d = this.activeDetail;
    return d ? { kind: d.kind, id: d.id, pickerDrafts: d.pane?.pickerDrafts(), editDraft: d.editDraft?.() } : null;
  }

  getEphemeralState() {
    return { ...super.getEphemeralState?.(), orbitBoard: {
      mode: this.mode, filters: { ...this.state.filters, query: this.search?.value ?? this.state.filters.query },
      members: [...this.memberByTab], selectedViewId: this.selectedViewId,
      detail: this.detailState(),
      camera: this.wb ? { x: this.wb.x, y: this.wb.y, zoom: this.wb.zoom } : null,
    } };
  }

  setEphemeralState(state) {
    super.setEphemeralState?.(state);
    const saved = state?.orbitBoard;
    if (!saved || !isTab(saved.mode) || !Array.isArray(saved.members)) return;
    this.mode = saved.mode;
    for (const key of Object.keys(defaultFilters())) if (typeof saved.filters?.[key] === "string") this.state.filters[key] = saved.filters[key];
    this.memberByTab = new Map(saved.members.filter(pair => Array.isArray(pair) && isTab(pair[0]) && typeof pair[1] === "string"));
    if (typeof saved.selectedViewId === "string") this.selectedViewId = saved.selectedViewId;
    this.setSearch(this.state.filters.query);
    this.refreshSafely(true);
    const { camera, detail } = saved;
    if (this.wb && camera && [camera.x, camera.y, camera.zoom].every(Number.isFinite) && camera.zoom > 0) {
      Object.assign(this.wb, { x: camera.x, y: camera.y, zoom: camera.zoom });
      this.wbApply();
    }
    if (["task", "decision"].includes(detail?.kind) && typeof detail.id === "string") this.openDetail(detail.kind, detail.id, detail);
  }

  async onOpen() {
    require("../../orbit-core/runtime/visibility").rebuildWhenMoved(this);
    if (this.wb) this.wb.closing = false;
    this.paint();
    if (this.plugin.isLoading?.()) this.startLoad();
    this.unsubscribe?.();
    this.unsubscribe = this.plugin.subscribe(() => this.refreshVisible());
    this.watchDay();
    this.refreshSafely(true);
  }

  paint() {
    const { element } = ui(), kit = kitMod();
    const root = this.contentEl;
    root.replaceChildren();
    root.classList.add("orbit-board");
    this.buildHeader(root);
    this.statusLine = makeBanner(root, "div", "orbit-board-status", "error", "alert", true);
    this.statusText = element(this.statusLine, "span", "orbit-board-status-text");
    kit.iconButton(this.statusLine, { icon: "x", label: t("Dismiss"), size: "small", onClick: () => this.showStatus("") });
    this.statusLine.addEventListener("pointerleave", () => this.releaseStatus());
    this.statusLine.addEventListener("focusout", e => { if (!this.statusLine.contains(e.relatedTarget)) this.releaseStatus(); });
    this.banner = makeBanner(root, "div", "orbit-board-banner", "warning", "status");
    this.quarantineLine = makeBanner(root, "div", "orbit-board-quarantine", "warning", "status", true);
    this.diagnostics = element(root, "details", "orbit-board-diagnostics");
    element(this.diagnostics, "summary", "", "Diagnostics · originals are never changed by the board");
    this.diagnosticBody = element(this.diagnostics, "pre", "orbit-board-plain");
    this.diagnosticErrors = undefined;
    this.conflicts = makeBanner(root, "section", "orbit-board-conflict-list", "warning", "", true);
    this.splitEl = this.detailEl = null;
    this.board = element(root, "div", "orbit-board-columns is-scroll");
    this.board.setAttribute("role", "region");
    this.registerDomEvent(this.board, "compositionend", () => {
      if (this.renderDeferred) setTimeout(() => { if (this.renderDeferred) this.refreshSafely(); }, 60);
    });
    this.headerKey = this.bodyKey = this.layoutKey = this.frame = this.conflictsKey = this.membersKey = this.countKeys = null;
  }

  openDetail(kind, id, options = {}) {
    if (!this.board || !id) return false;
    const { element } = ui(), kit = kitMod(), shown = this.activeDetail;
    if (shown?.kind === kind && shown.id === id) { options = { ...this.detailState(), ...options }; this.closeDetail(); } else this.leaveDetail();
    const entry = { kind, id, cleanup: null };
    const closeSelf = () => { if (this.activeDetail === entry) this.leaveDetail(); };
    this.activeDetail = entry;
    try {
      const split = this.splitEl = this.board.ownerDocument.createElement("div");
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
          const isDec = kind === "decision";
          void this.plugin.run(isDec ? "Open decision" : "Open task", async () => {
            const opened = await (isDec
              ? this.plugin.openDecision(id, { modal: true, editDraft: entry.editDraft?.() })
              : this.plugin.openTask(id, { modal: true, pickerDrafts: entry.pane?.pickerDrafts() }));
            if (opened !== false && this.activeDetail === entry) this.closeDetail();
          }, null, this);
        },
      });
      kit.iconButton(head, { icon: "x", label: t("Close"), size: "small", onClick: closeSelf });
      const body = element(this.detailEl, "div", "orbit-board-detail-body");
      const { createDetailHost } = require("./modals");
      const hostOpts = { close: closeSelf, openTask: nextId => this.openDetail("task", nextId), openDecision: nextId => this.openDetail("decision", nextId) };
      if (kind === "task") {
        const host = createDetailHost(this.plugin, body, { ...hostOpts, title: "Task details" });
        entry.cleanup = () => host.dispose();
        const pane = entry.pane = new (taskModals().TaskDetailPane)(this.plugin, id, host, { embedded: true, commentId: options?.commentId, pickerDrafts: options?.pickerDrafts });
        host.showError = err => { pane.error = err; pane.update(); };
        entry.cleanup = () => { pane.dispose(); host.dispose(); };
        pane.mount();
      } else if (kind === "decision") {
        const app = this.app || this.plugin.app;
        const decApi = pluginApi(app, "orbit-decisions");
        if (decApi?.version === 1 && typeof decApi.mountDecisionDetail === "function") {
          const mounted = decApi.mountDecisionDetail(body, id, {
            embedded: true, ballot: Boolean(options?.ballot), discussion: Boolean(options?.discussion),
            commentId: options?.commentId || "", close: closeSelf, editDraft: options?.editDraft,
          });
          Object.assign(entry, { editDraft: () => mounted?.editDraft?.(), leave: () => mounted?.leave?.() });
          entry.cleanup = typeof mounted === "function" ? mounted : () => mounted?.destroy?.();
        } else {
          const host = createDetailHost(this.plugin, body, { ...hostOpts, title: "Linked decision" });
          entry.cleanup = () => host.dispose();
          const stopSummary = panelsModule().mountDecisionSummary(host, this.plugin, app, id, { embedded: true });
          entry.cleanup = () => { stopSummary(); host.dispose(); };
        }
      }
      return true;
    } catch (err) {
      this.closeDetail();
      throw err;
    }
  }

  leaveDetail() {
    const { id, leave } = this.activeDetail || {}, author = this.plugin.provider()?.getActor(), left = leave?.();
    this.closeDetail();
    void left?.then(editDraft => { if (editDraft) this.plugin.offerDraft(this.contentEl, author, () => this.plugin.openDecision(id, { inBoard: true, editDraft })); });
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
      this.dataLoad = require("../../orbit-core/ui/load-state").createLoadState({
        deadlineMs: readModel().DATA_WAIT_MS,
        onChange: s => { if (s.phase === "error") this.refreshSafely(true); else if (s.phase === "ready") this.refreshSafely(); },
      });
    }
    if (!this.dataLoad.busy && typeof this.plugin.whenDataReady === "function") {
      void this.dataLoad.request(({ signal, progress }) => this.plugin.whenDataReady({ signal, progress }));
    }
  }

  retryLoad() { this.startLoad(); this.refreshSafely(true); }

  watchDay() {
    this.stopDayWatch?.();
    const { localDay } = ui(), { wakeDelay } = require("../../orbit-core/runtime/schedule");
    const doc = this.contentEl.ownerDocument, win = doc.defaultView;
    let day = localDay(), timer;
    const check = () => {
      clearTimeout(timer);
      const now = new Date(), today = localDay(now);
      const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
      timer = setTimeout(check, wakeDelay(midnight.getTime(), now.getTime()));
      timer.unref?.();
      if (today !== day) { day = today; this.refreshVisible(); }
    };
    doc.addEventListener?.("visibilitychange", check);
    win?.addEventListener?.("focus", check);
    this.stopDayWatch = () => {
      clearTimeout(timer);
      doc.removeEventListener?.("visibilitychange", check);
      win?.removeEventListener?.("focus", check);
    };
    check();
  }

  refreshVisible() {
    const { leafVisible, whenVisible } = require("../../orbit-core/runtime/visibility");
    if (leafVisible(this)) { this.refreshSafely(); return; }
    if (!this.cancelHiddenRefresh) this.cancelHiddenRefresh = whenVisible(this, () => { this.cancelHiddenRefresh = null; this.refreshSafely(); });
  }

  languageChanged() {
    const detail = this.detailState();
    this.closeDetail();
    this.disposeCachedPanels();
    this.disposeDiscussions();
    this.wbDispose?.();
    this.disposeHeader();
    const query = this.state.filters.query;
    this.paint();
    this.setSearch(query);
    this.refreshSafely(true);
    if (detail) this.openDetail(detail.kind, detail.id, detail);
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
    try {
      this.renderData(force);
      if (this.renderFailed) { this.renderFailed = false; this.showStatus(""); }
    } catch (error) {
      this.renderFailed = true;
      this.plugin.logger?.error?.("board.render-failed", error);
      this.showStatus(t("Unable to render shared records. Refresh the board and review diagnostics."));
    }
  }

  showStatus(message, tone = "error", action = null) {
    if (!this.statusLine) return;
    clearTimeout(this.statusTimer);
    this.statusText.textContent = message || "";
    this.statusAction?.remove();
    this.statusAction = null;
    this.statusHeld = "";
    if (message && action?.label && typeof action.run === "function") {
      const ctrl = kitMod().button(this.statusLine, { label: String(action.label), variant: "soft", size: "small", onClick: () => { void this.plugin.run(action.label, () => action.run(), null, this); } });
      this.statusText.after(ctrl);
      this.statusAction = ctrl;
    }
    this.statusLine.hidden = !message;
    this.statusLine.dataset.tone = tone;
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
      this.state.filters = defaultFilters();
      this.setSearch("");
      if (Object.keys(this.filtersOf(mode)).length) this.setVisit(mode, { filters: {} });
    }
    this.state.filters.assignee = member ?? (this.memberByTab.has(mode) ? this.memberByTab.get(mode) : DEFAULT_MEMBER);
    this.memberByTab.set(mode, this.state.filters.assignee);
    this.renderData();
  }

  disposeCachedPanels() {
    for (const [cur, map] of [["taskList", "taskLists"], ["boardLanes", "boardLanesByField"], ["panelList", "panelLists"]]) {
      this[cur]?.dispose?.();
      this[cur] = null;
      for (const item of this[map]?.values() || []) item.dispose?.();
      this[map]?.clear();
    }
  }

  retainedRoots() {
    const roots = new Set(this.board ? [this.board] : []);
    for (const l of this.taskLists?.values() || []) if (l.root) roots.add(l.root);
    for (const b of this.boardLanesByField?.values() || []) for (const e of b.lanes.values()) if (e.el) roots.add(e.el);
    for (const p of this.panelLists?.values() || []) if (p.list) roots.add(p.list);
    return roots;
  }

  onClose() {
    this.stopDayWatch?.();
    this.stopDayWatch = null;
    clearTimeout(this.statusTimer);
    clearTimeout(this.decisionTimer);
    this.decisionTimer = this.decisionCache = null;
    clearTimeout(this.postFocusTimer);
    this.cancelIdleRefresh?.();
    this.cancelIdleRefresh = null;
    this.postFocusTimer = 0;
    this.clearReviewTimers?.();
    this.endNoticeVisit?.();
    this.closeDetail();
    this.cancelHiddenRefresh?.();
    this.cancelHiddenRefresh = null;
    this.dragWatch?.release();
    if (this.plugin.dragView === this) this.plugin.releaseDrag();
    this.countsAbort?.abort();
    this.countsAbort = null;
    this.dataLoad?.destroy();
    this.dataLoad = null;
    if (this.wb) { this.wb.closing = true; void this.wbSave(); }
    this.wbDispose?.();
    this.disposeCachedPanels();
    this.disposeHeader();
    this.unsubscribe?.();
    this.disposeDiscussions();
    this.contentEl.replaceChildren();
  }

  disposeDiscussions() {
    for (const e of this.discussions.values()) e.cleanup();
    this.discussions.clear();
    this.renderDeferred = false;
  }

  discussion(parent, record, topicKind, slot = "", actions, extra = null) {
    parent.dataset.orbitTopicId = record.id;
    parent.dataset.orbitTopicKind = topicKind;
    const app = this.app || this.plugin.app;
    const { commentsApi, element } = ui();
    const comments = commentsApi(app);
    if (!comments) return null;
    const key = `${topicKind}:${record.id}:${slot}`;
    const sourcePath = record.source?.path || record.values.note || "";
    let entry = this.discussions.get(key);
    if (entry && (entry.sourcePath !== sourcePath || entry.api !== comments)) {
      entry.cleanup();
      this.discussions.delete(key);
      entry = null;
    }
    if (!entry) {
      const { className = "orbit-board-discussion-slot", drafts = this.plugin.drafts, ...rest } = extra || {};
      const host = element(parent, "div", className);
      const cleanup = comments.renderDiscussion(host, { app, owner: this, topicKind, topicId: record.id, sourcePath, drafts, notify: () => this.plugin.notify(), ...rest });
      entry = { host, cleanup, sourcePath, api: comments };
      this.discussions.set(key, entry);
    } else {
      parent.appendChild(entry.host);
      entry.cleanup.refresh?.();
    }
    if (!extra) entry.cleanup.panel?.setAnchor?.(parent);
    if (actions && entry.cleanup.toggle) {
      actions.appendChild(entry.cleanup.toggle);
      entry.cleanup.toggle.dataset.focusKey = `${key}-comment`;
      entry.host.classList.add("has-external-toggle");
    }
    entry.used = true;
    return entry.cleanup;
  }

  visibleTasks(snapshot, mode = this.mode, member = this.state.filters.assignee, { display = true, sorted = true } = {}) {
    const mentionMode = mode === "mentions";
    const query = this.state.filters.query.trim().toLocaleLowerCase();
    const own = this.filtersOf(mode);
    const todo = mode === "tasks" && member === "@me" ? this.notifyKeys("tasks", snapshot) : null;
    const filters = mentionMode
      ? { assignee: member, priority: own.priority || [], query: "" }
      : {
        assignee: member, status: own.status || [], priority: own.priority || [], label: own.labels || [], project: own.project || [],
        assignees: own.assignees || [], due: own.due || [], cycle: this.state.filters.cycle || "", query: this.state.filters.query,
      };
    const statuses = filters.status || [];
    const tasksMode = mode === "tasks" && display;
    const hideDone = Boolean(tasksMode && !this.opt("showDone", "tasks") && !statuses.includes("done"));
    const hideCanceled = Boolean(tasksMode && !this.opt("showCanceled", "tasks") && !statuses.includes("canceled"));
    const sortBy = mode === "tasks" ? this.state.sortBy : "rank";
    const dir = mode === "tasks" ? this.direction() : "";
    const broadcast = this.includeBroadcast === true;
    const held = mentionMode && member === "@me" ? this.heldMentionPaths() : null;
    const { taskIndexOf, relations, compileTaskFilter } = ui();
    const idx = sortBy !== "updated" ? taskIndexOf(snapshot.tasks) : null;
    let cacheKey = "";
    if (idx) {
      cacheKey = JSON.stringify([
        mode, member, display, sorted, snapshot.actor || "", broadcast, hideDone, hideCanceled, ui().localDay(),
        sortBy, dir, sortBy === "title" ? language() : "", filters, query,
        held ? [...held].sort() : null, todo ? [...todo] : null,
      ]);
      const cached = idx.visibleCache.get(cacheKey);
      if (cached) return cached.slice();
    }
    const context = { ...relations(snapshot), broadcast };
    const matchFn = compileTaskFilter({ filters }, snapshot.actor, context);
    const waitingFn = todo ? compileTaskFilter({ filters: { ...filters, assignee: "" } }, snapshot.actor, context) : null;
    const mentionText = mentionMode ? panelsModule().mentionText : null;
    const out = [];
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
    const { compareTasks } = ui();
    if (mode !== "tasks") return compareTasks("rank");
    const times = new Map();
    const updatedAt = r => (times.has(r.id) ? times.get(r.id) : (times.set(r.id, this.updatedAt(r)), times.get(r.id)));
    return compareTasks(this.state.sortBy, updatedAt, this.direction());
  }

  updatedAt(record) {
    const own = Date.parse(record.values?.updatedAt || "");
    if (Number.isFinite(own)) return own;
    const journal = Date.parse(record.history?.at?.(-1)?.at || "") || 0;
    const path = record.source?.path;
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
    const keys = this.countKeys ||= new Map();
    const stale = tabs.filter(tab => keys.get(tab) !== this.countKey(tab, snapshot, revisions));
    if (stale.includes(this.mode)) this.drawCount(this.mode, snapshot, revisions);
    if (stale.some(tab => tab !== this.mode)) this.scheduleCounts();
  }

  notifyKeys(section, snapshot) {
    const counts = notifyCountsOf(this.app);
    const list = counts?.actor === snapshot?.actor ? counts.keys?.[section] : null;
    if (!Array.isArray(list)) return null;
    const memo = (this.notifyKeyMemo ||= new WeakMap());
    const sets = memo.get(counts) || memo.set(counts, new Map()).get(counts);
    return sets.get(section) || sets.set(section, new Set(list)).get(section);
  }

  notifyReadAction(section, keys) {
    const api = pluginApi(this.app, "orbit-notify"), counts = notifyCountsOf(this.app);
    const actor = readText(() => this.plugin.provider()?.getActor());
    if (!actor || counts?.actor !== actor || typeof api?.markRead !== "function") return null;
    const rows = counts.rows?.[section] || {};
    const ids = [...new Set(keys.flatMap(k => rows[k] || []))];
    if (!ids.length) return null;
    return () => { void invoke(() => api.markRead(ids, true, { actor })).catch(e => this.plugin.reportOnce?.("board.notify-read-failed", e, { section })); };
  }

  mentionReadAction(id) {
    const rec = this.plugin.snapshot?.()?.tasks?.find(r => r.id === id);
    return rec ? this.notifyReadAction("mentions", notifySections().mentionKeysOf(rec)) : null;
  }

  markMentionRead(id, action = this.mentionReadAction(id)) { action?.(); }
  topicReadAction(topic) { return this.notifyReadAction("discussions", [notifySections().topicKey(topicKindOf(topic), topic.id)]); }
  mentionUnread(record, keys) { return Boolean(keys) && notifySections().mentionKeysOf(record).some(k => keys.has(k)); }

  notifyCount(tab, snapshot) {
    const { BOARD_PANELS, TODO_SECTIONS } = notifySections();
    const section = BOARD_PANELS[tab];
    if (!section || this.tabMember(tab) !== DEFAULT_MEMBER || this.state.filters.query.trim() || this.activeFilters(tab) > 0
      || (tab === "mentions" && !this.includeBroadcast) || (tab === "notices" && this.noticeAudience().length)) return null;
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
    return JSON.stringify([this.tabMember(tab), filters, options, ui().localDay(), this.state.filters.query, this.state.filters.cycle, snapshot.actor, sources, this.notifyCount(tab, snapshot)]);
  }

  drawCount(tab, snapshot, revisions) {
    const key = this.countKey(tab, snapshot, revisions);
    const query = this.state.filters.query.trim().toLocaleLowerCase();
    const notified = this.notifyCount(tab, snapshot);
    let count = 0;
    try {
      if (notified) {
        count = notified.value;
      } else if (tab === "tasks") {
        const m = this.tabMember("tasks");
        const list = this.visibleTasks(snapshot, "tasks", m, { sorted: false });
        const w = m === "@me" ? this.notifyKeys("tasks", snapshot) : null;
        count = w ? list.filter(r => w.has(`task:${r.id}`)).length : list.filter(r => !["done", "canceled"].includes(r.values.status) && !r.values.archived).length;
      } else if (tab === "mentions") {
        const m = this.tabMember("mentions");
        const list = this.visibleTasks(snapshot, "mentions", m, { sorted: false });
        const k = m === "@me" ? this.notifyKeys("mentions", snapshot) : null;
        count = k ? list.filter(r => this.mentionUnread(r, k)).length : list.length;
      } else if (tab === "reviews") {
        count = this.reviewCount(snapshot);
      } else if (tab === "notices") {
        count = this.noticeCount(snapshot);
      } else if (tab === "decisions") {
        const { decisionWaits } = panelsModule();
        const m = this.tabMember("decisions");
        const ctx = this.decisionContext(snapshot);
        const todo = m === "@me" ? this.notifyKeys("decisions", snapshot) : null;
        count = snapshot.decisions.filter(r => {
          if (todo) return todo.has(`decision:${r.id}`) && this.decisionMatches(r, snapshot, ctx, m, query);
          if (ui().conflicted(r) || r.archived || !this.decisionMatches(r, snapshot, ctx, m, query)) return false;
          const st = ctx.states.get(r.id);
          return ["draft", "open"].includes(st.key) || (m === "@me" && decisionWaits(r, snapshot.actor, st, ctx));
        }).length;
      } else if (tab === "posts") {
        const m = this.tabMember("posts");
        const unread = m === "@me" ? this.notifyKeys("discussions", snapshot) : null;
        const topics = this.visiblePosts(this.postTopics(snapshot, m, this.state.filters.query), unread).filter(tp => tp.comments?.some(c => !c.values.deleted));
        count = unread ? topics.filter(tp => unread.has(notifySections().topicKey(topicKindOf(tp), tp.id))).length : topics.length;
      }
    } catch (error) {
      count = 0;
      this.plugin.reportOnce?.("board.count-failed", error, { tab });
    }
    this.tabsControl.setCount(tab, count ? String(count) : "");
    const el = this.tabs?.get(tab);
    if (el) {
      const tip = notified ? t(SECTION_TIPS[notified.section] || "", { count }) : "";
      if (tip) el.title = tip;
      else el.removeAttribute("title");
    }
    (this.countKeys ||= new Map()).set(tab, key);
  }

  notifyListing(tab, snapshot) {
    const section = NOTIFY_PANES[tab];
    if (!section || !snapshot) return "";
    const member = this.tabMember(tab);
    if (member !== "@me") return JSON.stringify([tab, member]);
    const counts = notifyCountsOf(this.app);
    const mine = counts?.actor === snapshot.actor ? counts : null;
    const entries = mine?.entries?.[section];
    return JSON.stringify([
      tab, member, mine?.keys?.[section] || null,
      Array.isArray(entries) ? entries.map(e => [e.id, e.keys, e.title, e.text, e.sender, e.at]) : null,
      tab === "mentions" ? [...this.heldMentionPaths()].sort() : null,
      tab === "reviews" ? (this.reviewRequests?.("@me", "") || []).map(r => [r.id, r.title, r.reason]) : null,
    ]);
  }

  showWaitingLine(more) {
    const text = more > 0 ? t("{count} more wait for you; see them in the list", { count: more }) : "";
    if ((this.waitingLineKey || "") === text && (!text || this.waitingLine?.isConnected)) return;
    this.waitingLineKey = text;
    this.waitingLine?.remove();
    this.waitingLine = null;
    const anchor = this.splitEl || this.board;
    if (!text || !anchor?.parentNode) return;
    const line = this.waitingLine = anchor.ownerDocument.createElement("div");
    line.className = "orbit-board-waiting-line";
    anchor.before(line);
    require("../../orbit-core/ui/controls").banner(line, {
      tone: "info", icon: "inbox", live: true, text,
      actions: [{ label: t("List"), icon: "list", action: "waiting-list", onClick: () => this.setLayout("list") }],
    });
  }

  notifyCountsChanged() {
    if (!this.tabsControl || !this.countKeys) return;
    this.scheduleCounts();
    if (this.drawnListing !== undefined && Object.hasOwn(NOTIFY_PANES, this.mode) && this.notifyListing(this.mode, this.plugin.snapshot?.() || null) !== this.drawnListing) {
      const timing = require("../../orbit-core/runtime/frame").windowTiming(this.contentEl.ownerDocument?.defaultView);
      this.cancelIdleRefresh?.();
      this.cancelIdleRefresh = timing.later(() => {
        this.cancelIdleRefresh = timing.whenIdle(() => {
          this.cancelIdleRefresh = null;
          if (this.board?.isConnected && this.notifyListing(this.mode, this.plugin.snapshot?.() || null) !== this.drawnListing) this.refreshSafely(true);
        }, 1500);
      }, 600);
    }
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

  renderConflictList(snapshot) {
    const { conflicted, element, taskTitle } = ui(), kit = kitMod();
    const conflicts = snapshot.tasks.filter(conflicted);
    const key = JSON.stringify(conflicts.map(r => [r.id, r.values?.title]));
    if (key === this.conflictsKey) return;
    this.conflictsKey = key;
    this.conflicts.replaceChildren();
    this.conflicts.hidden = !conflicts.length;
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
    return [
      this.mode, this.state, this.selectedViewId, ui().localDay(), tabOptions, this.visitOf(this.mode), this.plugin.teamPrefs?.tabs?.[this.mode], this.includeBroadcast,
      this.mode === "posts" && this.filtersOf("posts").here?.length ? this.plugin.lastNote || "" : "", [...this.optimistic],
      snapshot.actor, snapshot.canWrite, snapshot.available, Boolean(snapshot.loading), snapshot.loading ? this.dataLoad?.snapshot.phase || "" : "", language(),
    ];
  }

  frameKey(snapshot) {
    return JSON.stringify([this.mode, this.layout, this.state.groupBy, this.opt("fields", "tasks"), this.opt("density"), snapshot.canWrite, snapshot.actor, snapshot.available, language()]);
  }

  renderData(force = true) {
    const snapshot = this.plugin.snapshot();
    const revisions = typeof this.plugin.revisions === "function" ? this.plugin.revisions() : null;
    const view = this.viewKey(snapshot);
    force ||= !revisions;
    const whiteboard = this.mode === "tasks" && this.layout === "whiteboard";
    const bodySources = (TAB_DATA[this.mode] || []).filter(n => n !== "boardLayout");
    const votes = snapshot.available && !snapshot.loading ? this.decisionContext(snapshot).epoch : null;
    const headerKey = JSON.stringify([view, revisions ? { ...revisions, boardLayout: undefined } : null, votes]);
    const bodyKey = JSON.stringify([view, bodySources.map(n => revisions?.[n]), this.mode === "decisions" ? votes : null]);
    const layoutKey = whiteboard ? JSON.stringify([view, revisions?.boardLayout]) : "";
    const header = force || headerKey !== this.headerKey;
    const body = force || bodyKey !== this.bodyKey;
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
    const doc = this.contentEl.ownerDocument;
    const dragged = this.plugin.dragged;
    if (typeof doc?.addEventListener !== "function") return;
    const release = () => {
      for (const n of ["pointermove", "mousemove"]) doc.removeEventListener(n, moved, true);
      for (const n of ["dragend", "drop"]) doc.removeEventListener(n, ended);
      this.dragWatch = null;
    };
    const finish = () => { release(); this.plugin.releaseDrag(dragged); this.refreshSafely(); };
    const moved = e => { if (e.buttons === 0) finish(); };
    const ended = () => { setTimeout(() => { if (this.dragWatch === watch) finish(); }, 0); };
    const watch = { release };
    for (const n of ["pointermove", "mousemove"]) doc.addEventListener(n, moved, true);
    for (const n of ["dragend", "drop"]) doc.addEventListener(n, ended);
    this.dragWatch = watch;
  }

  renderBody(snapshot, tasks) {
    this.drawnListing = this.notifyListing(this.mode, snapshot);
    if (this.mode !== "tasks" || this.layout !== "board") { this.laneWaiting = null; this.showWaitingLine(0); }
    const mode = this.mode;
    const board = this.board;
    if (snapshot.loading) {
      this.disposeCachedPanels();
      this.wbDispose?.();
      this.frame = null;
      board.replaceChildren();
      board.className = "orbit-board-columns is-scroll";
      board.dataset.mode = mode;
      if (this.dataLoad?.snapshot.phase === "error") {
        require("../../orbit-core/ui/controls").errorState(board, { title: t("The shared tasks did not load."), detail: t(this.plugin.loadingProblem?.() || ""), retry: () => this.retryLoad(), announce: true });
      } else {
        if (!this.dataLoad?.busy) this.startLoad();
        require("../../orbit-core/ui/loading").skeleton(board, { shape: "rows", count: 8 });
      }
      return true;
    }
    if (this.holdsDrag()) {
      this.watchDragGuard();
      return false;
    }
    this.renderDeferred = [...this.discussions.values()].some(e => e.cleanup.composing && inside(e.host, board));
    if (this.renderDeferred) return false;
    const doc = this.contentEl.ownerDocument;
    const active = doc.activeElement;
    const activeInBoard = Boolean(active && active !== doc.body && active !== doc.documentElement && inside(active, board));
    const focusedKey = activeInBoard ? active.dataset.focusKey : !active || active === doc.body || active === doc.documentElement ? this.pendingFocusKey : null;
    this.pendingFocusKey = null;
    this.focusTargets = [focusedKey, this.focusPost && `${this.focusPost.kind}:${this.focusPost.id}`, this.focusReview && `review:${this.focusReview}`].filter(Boolean);
    const frame = this.frameKey(snapshot);
    const keep = Boolean(snapshot.available) && frame === this.frame && (
      (mode === "tasks" && ["list", "table"].includes(this.layout) && Boolean(this.taskList?.root?.isConnected)) ||
      (mode === "tasks" && this.layout === "whiteboard" && Boolean(this.wb?.viewport?.isConnected)) ||
      (mode === "tasks" && this.layout === "board" && Boolean(this.boardLanes?.el?.isConnected && this.boardLanes.field === this.state.groupBy)) ||
      (Object.hasOwn(PANEL_RENDERERS, mode) && Boolean(this.panelList?.el?.isConnected && this.panelList.mode === mode))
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
    if (!keep) {
      this.wbDispose?.();
      this.taskList = this.boardLanes = this.panelList = null;
      board.replaceChildren();
      board.className = "orbit-board-columns is-scroll";
    }
    this.frame = frame;
    board.dataset.mode = mode;
    board.classList.toggle("is-compact", this.opt("density") === "compact");
    const finish = () => {
      const roots = this.retainedRoots();
      for (const [k, e] of this.discussions) {
        let kept = false;
        for (let p = e.host; p; p = p.parentNode) if (roots.has(p)) { kept = true; break; }
        if (!kept) { e.cleanup(); this.discussions.delete(k); }
      }
      if (saveScroll) { board.scrollLeft = scrollLeft; board.scrollTop = scrollTop; }
      if (!keep) for (const [k, b] of laneBodies()) if (b && laneScroll.get(k)) b.scrollTop = laneScroll.get(k);
      if (retainedFocus && inside(retainedFocus, board) && doc.activeElement !== retainedFocus) {
        retainedFocus.focus({ preventScroll: true });
        if (selection) retainedFocus.setSelectionRange(...selection);
      }
      this.focusTargets = [];
    };
    if (!snapshot.available) {
      this.disposeCachedPanels();
      kitMod().empty(board, { icon: "plug-zap", text: t("Enable Orbit Identity and refresh your Git identity to join the workspace.") });
      finish();
      return true;
    }
    this.threadsApi = ui().commentsApi(this.app || this.plugin.app);
    this.threadsService = this.plugin.commentsService?.() ?? null;
    if (mode === "mentions") this.renderMentions(tasks, snapshot);
    else if (PANEL_RENDERERS[mode]) this[PANEL_RENDERERS[mode]](snapshot);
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
    const eligible = record.values.eligible || [];
    const participants = [...eligible, ...(record.values.editors || [])];
    return member === "@unassigned" ? !participants.length : (!eligible.length || record.values.owner === member || participants.includes(member));
  }

  renderPeople(parent, logins, snapshot, { max = 3 } = {}) {
    const { memberIndex, friendly } = ui(), kit = kitMod();
    const members = memberIndex(snapshot);
    const known = logins.filter(id => members.has(id));
    const others = logins.filter(id => id && !members.has(id));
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
    Object.assign(this, {
      active: true, subscribers: new Set(), modals: new Set(), readyWaiters: new Set(), reported: new Set(), routeDisposers: [], unsavedLayouts: new Set(),
      serials: { workspace: 0, journal: 0, identity: 0, comments: 0, moves: 0, lifecycle: 0, reviews: 0, layout: 0, boardLayout: 0, access: 0, notices: 0 },
      data: null,
    });
    this.releaseDrag();
    this.registerView(VIEW_TYPE, leaf => new OrbitBoardView(leaf, this));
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
    on("quit", tasks => { if (this.unsavedLayouts.size) tasks.addPromise(Promise.race([this.saveLayouts(), new Promise(done => { setTimeout(done, QUIT_SAVE_MS); })])); });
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
        decisions: decisions.value, ballots: ballots.value, ballotsByDecision: indexBallots(ballots.value), comments: comments.value, errors, reason,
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

  openNewTask() { this.liveProvider(); new (taskModals().TaskEditorModal)(this).open(); }

  documentControls(parent, record, opts) { return taskModals().documentControls(this, parent, record, opts); }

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
      const { INVOLVED } = panelsModule();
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
    if (!this.active) return;
    require("../../orbit-core/collab/closed-draft").offerDraft(target, { owner: this, author, reopen, run: fn => this.run("Undo", fn), actor: () => this.provider()?.getActor() });
  }

  async propose(id) {
    await this.readyProvider(true);
    const api = pluginApi(this.app, "orbit-decisions");
    if (api?.version !== 1 || typeof api.proposeFromTask !== "function") throw new Error("Enable Orbit Decisions to draft a proposal.");
    return api.proposeFromTask(id);
  }

  async promote(record) {
    const api = this.writableProvider(), { conflicted, same } = ui();
    const cur = api.get("task", record.id);
    if (!cur || conflicted(cur) || !same(cur.heads, record.heads)) throw new Error("This source changed. Refresh and review it before creating a personal task.");
    return taskModals().openConvertTask(this, cur);
  }

  linkMention(record, onLinked) { return panelsModule().linkMention(this, record, onLinked); }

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
    new (panelsModule().DecisionSummaryModal)(this, id).open();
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
    new (taskModals().TaskDetailModal)(this, id, { commentId: options?.commentId, pickerDrafts: options?.pickerDrafts }).open();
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
OrbitBoardPlugin.OrbitBoardView = OrbitBoardView;
