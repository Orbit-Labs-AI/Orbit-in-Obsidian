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
const notifySections = () => require("../../orbit-collab-core/notify-sections");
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
const {
  VIEW_TYPE, PERMISSION_LABELS, element, select, property, titleCase, conflicted, same, taskTitle, friendly, fieldLabel,
  emptyFilters, compareTasks, COMMENTS_MISSING,
  commentsApi, retireComments, followPath, followTasks, MENTION_KINDS, relations, memberIndex,
  MEMBER_ROOT, docPolicyOf, noteAccessRefusal, assertNoteAccess, taskCreateTargetPath,
  taskIndexOf, compileTaskFilter,
} = require("./ui");
const { followLayout } = require("../../orbit-collab-core/store-layout");
const readModel = () => require("./read-model");
const providerId = api => readModel().providerId(api);
const readNumber = read => readModel().readNumber(read);
const readText = read => readModel().readText(read);

const RIBBON_TITLE = "Orbit Board";
const STARTUP_REGISTRY = Symbol.for("orbit.startup.v1");
const LOADING_ROWS = 8;
const DRAG_MOVE_EVENTS = ["pointermove", "mousemove"];
const DRAG_END_EVENTS = ["dragend", "drop"];
const COMMANDS = [["open-board", "Open board"], ["new-task", "New task"], ["refresh-board", "Refresh shared tasks"]];

const DEFAULT_MEMBER = "@me";
const NOTIFY_REFRESH_IDLE_MS = 1500, NOTIFY_REFRESH_SETTLE_MS = 600;
const NOTIFY_PANES = Object.freeze({ tasks: "tasks", decisions: "decisions", reviews: "reviews", mentions: "mentions", posts: "discussions" });
const defaultFilters = () => ({ ...emptyFilters(), assignee: DEFAULT_MEMBER });
const TAB_DATA = {
  tasks: ["provider", "taskRecords", "memberRecords", "decisionRecords", "commentRecords", "moves", "lifecycle", "identity", "layout", "boardLayout", "access"],
  mentions: ["provider", "taskRecords", "memberRecords", "commentRecords", "moves", "lifecycle", "identity", "layout", "access"],
  reviews: ["provider", "reviews", "comments", "identity", "layout"],
  decisions: ["provider", "decisionRecords", "ballotRecords", "memberRecords", "lifecycle", "reviews", "identity", "layout"],
  posts: ["provider", "comments", "journal", "workspace", "moves", "lifecycle", "identity", "layout"],
  notices: ["provider", "identity", "notices"],
};
const VOTE_WAKE = record => {
  if (record?.key !== "open" || !record.vote?.deadline) return NaN;
  const end = Date.parse(record.vote.deadline);
  return record.vote.counting ? end + require("../../orbit-core/collab/core-constants").VOTE_GRACE_MS : end;
};
let viewSerial = 0;
let panelsInstalled = false;

const tabIds = () => require("./view-options").TABS.map(([id]) => id);
const isTab = id => tabIds().includes(id);
const taskModals = () => require("./task-modals");
const decisionsModule = () => require("./decisions-panel");

function installPanels() {
  if (panelsInstalled) return;
  panelsInstalled = true;
  Object.assign(OrbitBoardView.prototype,
    require("./view-options").viewOptions, require("./tasks-panel").tasksPanel, require("./mentions-panel").mentionsPanel,
    require("./reviews-panel").reviewsPanel, decisionsModule().decisionsPanel, require("./posts-panel").postsPanel,
    require("./notices-panel").noticesPanel, require("./whiteboard-panel").whiteboardPanel);
}

function teamSettings(app, id) {
  try { const value = app?.plugins?.plugins?.["orbit-sync"]?.api?.teamSettings?.(id); return value && typeof value === "object" ? value : null; }
  catch { return null; }
}

function invoke(action) {
  try { return Promise.resolve(action()); } catch (error) { return Promise.reject(error); }
}

class OrbitBoardView extends ItemView {
  constructor(leaf, plugin) {
    installPanels();
    super(leaf);
    this.plugin = plugin;
    this.app = plugin.app || this.app;
    this.plugin.drafts ||= new Map();
    const view = this;
    this.state = { filters: defaultFilters(),
      get groupBy() { return view.opt("groupBy", "tasks"); }, set groupBy(value) { view.setOpt("groupBy", value, "tasks"); },
      get sortBy() { return view.opt("sort", "tasks"); }, set sortBy(value) { view.setOpt("sort", value, "tasks"); } };
    this.selectedViewId = "";
    this.mode = "tasks";
    this.folded = new Map();
    this.discussions = new Map();
    this.memberByTab = new Map(); this.uid = `orbit-board-${++viewSerial}`;
    this.pages = new Map();
    this.taskLists = new Map(); this.boardLanesByField = new Map(); this.panelLists = new Map();
    this.optimistic = new Map();
  }

  get layout() { return this.opt("layout", "tasks"); }
  set layout(value) { this.setOpt("layout", value, "tasks"); }
  get includeBroadcast() { return this.opt("broadcast", "mentions") !== false; }
  set includeBroadcast(value) { this.setOpt("broadcast", Boolean(value), "mentions"); }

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
    this.statusLine.addEventListener("focusout", event => { if (!this.statusLine.contains(event.relatedTarget)) this.releaseStatus(); });
    this.banner = element(root, "div", "orbit-board-banner orbit-ui-banner");
    this.banner.dataset.tone = "warning"; this.banner.setAttribute("role", "status");
    this.quarantineLine = element(root, "div", "orbit-board-quarantine orbit-ui-banner");
    this.quarantineLine.dataset.tone = "warning"; this.quarantineLine.setAttribute("role", "status"); this.quarantineLine.hidden = true;
    this.diagnostics = element(root, "details", "orbit-board-diagnostics");
    element(this.diagnostics, "summary", "", "Diagnostics · originals are never changed by the board");
    this.diagnosticBody = element(this.diagnostics, "pre", "orbit-board-plain");
    this.diagnosticErrors = undefined;
    this.conflicts = element(root, "section", "orbit-board-conflict-list orbit-ui-banner");
    this.conflicts.dataset.tone = "warning"; this.conflicts.hidden = true;    this.board = element(root, "div", "orbit-board-columns is-scroll");
    this.board.setAttribute("role", "region");
    this.registerDomEvent(this.board, "compositionend", () => {
      if (this.renderDeferred) setTimeout(() => { if (this.renderDeferred) this.refreshSafely(); }, 60);
    });
    this.headerKey = this.bodyKey = this.layoutKey = this.frame = this.conflictsKey = this.membersKey = null;
    this.countKeys = null;
  }

  startLoad() {
    if (!this.dataLoad) {
      const { createLoadState } = require("../../orbit-core/ui/load-state");
      this.dataLoad = createLoadState({ deadlineMs: readModel().DATA_WAIT_MS, onChange: snapshot => this.loadChanged(snapshot) });
    }
    if (this.dataLoad.busy || typeof this.plugin.whenDataReady !== "function") return;
    void this.dataLoad.request(({ signal, progress }) => this.plugin.whenDataReady({ signal, progress }));
  }

  loadChanged(snapshot) {
    if (snapshot.phase === "error") this.refreshSafely(true);
    else if (snapshot.phase === "ready") this.refreshSafely();
  }

  retryLoad() {
    this.startLoad();
    this.refreshSafely(true);
  }

  refreshVisible() {
    const { leafVisible, whenVisible } = require("../../orbit-core/runtime/visibility");
    if (leafVisible(this)) { this.refreshSafely(); return; }
    if (this.cancelHiddenRefresh) return;
    this.cancelHiddenRefresh = whenVisible(this, () => {
      this.cancelHiddenRefresh = null;
      this.refreshSafely();
    });
  }

  languageChanged() {
    this.disposeCachedPanels();
    this.disposeDiscussions();
    this.wbDispose?.();
    this.disposeHeader();
    const query = this.state.filters.query;
    this.paint();
    this.setSearch(query);
    this.refreshSafely(true);
  }

  disposeHeader() {
    for (const control of [this.bar, this.sub, this.tabsControl, this.layoutControl]) control?.destroy?.();
  }

  applySearch() {
    if (!this.search || this.state.filters.query === this.search.value) return;
    this.state.filters.query = this.search.value; this.renderData();
  }
  setSearch(text) {
    this.state.filters.query = String(text ?? "");
    this.searchControl?.set(this.state.filters.query);
  }

  invalidate() { this.disposeCachedPanels(); this.headerKey = this.bodyKey = this.layoutKey = this.frame = null; }

  exportCanvas() {
    if (!["tasks", "mentions"].includes(this.mode)) throw new Error("Use Tasks or Mentions & requests for Canvas export; open decisions through their Markdown references.");
    const ids = this.visibleTasks(this.plugin.snapshot()).map(record => record.id);
    return this.plugin.readyProvider(true).then(async api => {
      const result = await api.workspace.exportCanvas(ids, { title: t(this.mode === "mentions" ? "Orbit mentions & requests" : "Orbit tasks") });
      const file = this.app.vault.getAbstractFileByPath(result.path);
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
    this.statusAction?.remove(); this.statusAction = null; this.statusHeld = "";
    if (message && action?.label && typeof action.run === "function") {
      const control = kit.button(this.statusLine, { label: String(action.label), variant: "soft", size: "small", onClick: () => { void this.plugin.run(action.label, () => action.run(), null, this); } });
      this.statusText.after(control); this.statusAction = control;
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

  releaseStatus() {
    const message = this.statusHeld;
    if (message && this.statusText.textContent === message) this.fadeStatus(message, 1500);
  }

  selectTab(mode, member, reset = false) {
    if (!isTab(mode)) return;
    if (mode !== this.mode) { this.memberByTab.set(this.mode, this.state.filters.assignee); this.endVisit(this.mode); if (this.mode === "notices") this.endNoticeVisit?.(); }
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
    for (const list of this.taskLists?.values() || []) list.dispose();
    this.taskLists?.clear();
    this.boardLanes?.dispose?.(); this.boardLanes = null;
    for (const lanes of this.boardLanesByField?.values() || []) lanes.dispose?.();
    this.boardLanesByField?.clear();
    this.panelList?.dispose?.(); this.panelList = null;
    for (const panel of this.panelLists?.values() || []) panel.dispose?.();
    this.panelLists?.clear();
  }

  retainedRoots() {
    const roots = new Set();
    if (this.board) roots.add(this.board);
    for (const list of this.taskLists?.values() || []) if (list.root) roots.add(list.root);
    for (const board of this.boardLanesByField?.values() || []) {
      for (const entry of board.lanes.values()) if (entry.el) roots.add(entry.el);
    }
    for (const panel of this.panelLists?.values() || []) if (panel.list) roots.add(panel.list);
    return roots;
  }

  onClose() {
    clearTimeout(this.statusTimer); clearTimeout(this.decisionTimer); this.clearReviewTimers?.();
    this.cancelHiddenRefresh?.(); this.cancelHiddenRefresh = null;
    this.dragWatch?.release();
    if (this.plugin.dragView === this) this.plugin.releaseDrag();
    this.countsAbort?.abort(); this.countsAbort = null;
    this.dataLoad?.destroy(); this.dataLoad = null;
    if (this.wb?.pending.size) void this.wbSave();
    this.wbDispose?.();
    this.disposeCachedPanels();
    this.disposeHeader();
    this.unsubscribe?.();
    this.disposeDiscussions();
    this.contentEl.replaceChildren();
  }

  disposeDiscussions() {
    for (const entry of this.discussions.values()) entry.cleanup();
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
      : { assignee: member, status: own.status || [], priority: own.priority || [], label: own.labels || [], project: own.project || [], assignees: own.assignees || [],
        due: own.due || [], cycle: this.state.filters.cycle || "", query: this.state.filters.query };
    const statuses = filters.status || [], tasksMode = mode === "tasks" && display;
    const hideDone = Boolean(tasksMode && !this.opt("showDone", "tasks") && !statuses.includes("done"));
    const hideCanceled = Boolean(tasksMode && !this.opt("showCanceled", "tasks") && !statuses.includes("canceled"));
    const sortBy = mode === "tasks" ? this.state.sortBy : "rank";
    const dir = mode === "tasks" ? this.direction() : "";
    const broadcast = this.includeBroadcast === true;
    const held = mentionMode && member === "@me" ? this.heldMentionPaths() : null;
    const idx = sortBy !== "updated" ? taskIndexOf(snapshot.tasks) : null;
    let cacheKey = "";
    if (idx) {
      cacheKey = JSON.stringify([mode, member, display, sorted, snapshot.actor || "", broadcast, hideDone, hideCanceled, sortBy, dir, sortBy === "title" ? language() : "", filters, query, held ? [...held].sort() : null, todo ? [...todo] : null]);
      const cached = idx.visibleCache.get(cacheKey);
      if (cached) return cached.slice();
    }
    const context = { ...relations(snapshot), broadcast };
    const matchFn = compileTaskFilter({ filters }, snapshot.actor, context), waitingFn = todo ? compileTaskFilter({ filters: { ...filters, assignee: "" } }, snapshot.actor, context) : null;
    const mentionText = mentionMode ? require("./mentions-panel").mentionText : null;
    const list = snapshot.tasks;
    const out = [];
    for (let i = 0; i < list.length; i++) {
      const task = list[i];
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
    const times = new Map(), updatedAt = record => {
      if (!times.has(record.id)) times.set(record.id, this.updatedAt(record));
      return times.get(record.id);
    };
    return compareTasks(this.state.sortBy, updatedAt, this.direction());
  }

  updatedAt(record) {
    const own = Date.parse(record.values?.updatedAt || "");
    if (Number.isFinite(own)) return own;
    const journal = Date.parse(record.history?.at?.(-1)?.at || "") || 0, path = record.source?.path;
    const file = path ? this.app?.vault?.getAbstractFileByPath?.(path) : null;
    return Math.max(journal, Number(file?.stat?.mtime) || 0);
  }

  tabMember(tab) {
    if (tab === this.mode) return this.state.filters.assignee;
    return this.memberByTab.has(tab) ? this.memberByTab.get(tab) : DEFAULT_MEMBER;
  }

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
    const api = this.app?.plugins?.plugins?.["orbit-notify"]?.api;
    let counts = null;
    try { counts = api?.version === 1 && typeof api.sections === "function" ? api.sections() : null; } catch { counts = null; }
    const list = counts && counts.actor === snapshot?.actor ? counts.keys?.[section] : null;
    if (!Array.isArray(list)) return null;
    const memo = (this.notifyKeyMemo ||= new WeakMap());
    if (!memo.has(counts)) memo.set(counts, new Map());
    const sets = memo.get(counts);
    if (!sets.has(section)) sets.set(section, new Set(list));
    return sets.get(section);
  }

  markNotifyRead(section, keys) {
    const api = this.app?.plugins?.plugins?.["orbit-notify"]?.api;
    let counts = null;
    try { counts = api?.version === 1 && typeof api.sections === "function" ? api.sections() : null; } catch { counts = null; }
    const map = counts?.rows?.[section] || {}, ids = [...new Set(keys.flatMap(key => map[key] || []))];
    if (!ids.length || typeof api?.markRead !== "function") return;
    void Promise.resolve().then(() => api.markRead(ids, true)).catch(error => this.plugin.reportOnce?.("board.notify-read-failed", error, { section }));
  }

  markMentionRead(id) {
    const record = this.plugin.snapshot?.()?.tasks?.find(task => task.id === id);
    if (record) this.markNotifyRead("mentions", notifySections().mentionKeysOf(record));
  }

  markTopicRead(topic) {
    this.markNotifyRead("discussions", [notifySections().topicKey(topic.topicKind || (["decision", "document"].includes(topic.kind) ? topic.kind : "task"), topic.id)]);
  }

  mentionUnread(record, keys) {
    return Boolean(keys) && notifySections().mentionKeysOf(record).some(key => keys.has(key));
  }

  notifyCount(tab, snapshot) {
    const { BOARD_PANELS, TODO_SECTIONS } = notifySections(), section = BOARD_PANELS[tab];
    if (!section || this.tabMember(tab) !== DEFAULT_MEMBER || this.state.filters.query.trim() || this.activeFilters(tab) > 0 || (tab === "mentions" && !this.includeBroadcast) || (tab === "notices" && this.noticeAudience().length)) return null;
    const api = this.app?.plugins?.plugins?.["orbit-notify"]?.api;
    let counts = null;
    try { counts = api?.version === 1 && typeof api.sections === "function" ? api.sections() : null; } catch { counts = null; }
    if (!counts || counts.actor !== snapshot.actor) return null;
    const value = TODO_SECTIONS.includes(section) ? counts.todo?.[section] : counts.activity?.[section];
    return Number.isSafeInteger(value) && value >= 0 ? { value, section } : null;
  }

  countKey(tab, snapshot, revisions) {
    const filters = tab === "posts" ? this.filtersOf("posts") : this.filtersOf(tab);
    const options = tab === "tasks" ? [Boolean(this.opt("showDone", "tasks")), Boolean(this.opt("showCanceled", "tasks"))]
      : tab === "mentions" ? this.includeBroadcast === true
      : tab === "posts" ? [this.opt("state", "posts"), filters.here?.length ? this.plugin.lastNote || "" : ""]
      : tab === "decisions" ? this.decisionContext(snapshot).epoch
      : tab === "notices" ? this.noticeAudience()
      : null;
    const sources = revisions ? (TAB_DATA[tab] || []).map(name => revisions[name]) : (this.countSerial = (this.countSerial || 0) + 1);
    const notified = this.notifyCount(tab, snapshot);
    return JSON.stringify([this.tabMember(tab), filters, options, this.state.filters.query, this.state.filters.cycle, snapshot.actor, sources, notified]);
  }

  drawCount(tab, snapshot, revisions) {
    const key = this.countKey(tab, snapshot, revisions);
    const query = this.state.filters.query.trim().toLocaleLowerCase();
    const counts = {
      tasks: () => {
        const member = this.tabMember("tasks"), list = this.visibleTasks(snapshot, "tasks", member, { sorted: false }), waiting = member === "@me" ? this.notifyKeys("tasks", snapshot) : null;
        return waiting ? list.filter(task => waiting.has(`task:${task.id}`)).length : list.filter(task => !["done", "canceled"].includes(task.values.status) && !task.values.archived).length;
      },
      mentions: () => {
        const member = this.tabMember("mentions"), list = this.visibleTasks(snapshot, "mentions", member, { sorted: false }), keys = member === "@me" ? this.notifyKeys("mentions", snapshot) : null;
        return keys ? list.filter(record => this.mentionUnread(record, keys)).length : list.length;
      },
      reviews: () => this.reviewCount(snapshot),
      notices: () => this.noticeCount(snapshot),
      decisions: () => {
        const { decisionWaits } = decisionsModule();
        const member = this.tabMember("decisions"), context = this.decisionContext(snapshot), todo = member === "@me" ? this.notifyKeys("decisions", snapshot) : null;
        return snapshot.decisions.filter(record => {
          if (todo) return todo.has(`decision:${record.id}`) && this.decisionMatches(record, snapshot, context, member, query);
          if (conflicted(record) || record.archived || !this.decisionMatches(record, snapshot, context, member, query)) return false;
          const state = context.states.get(record.id);
          return ["draft", "open"].includes(state.key) || (member === "@me" && decisionWaits(record, snapshot.actor, state, context));
        }).length;
      },
      posts: () => {
        const member = this.tabMember("posts"), unread = member === "@me" ? this.notifyKeys("discussions", snapshot) : null;
        const topics = this.visiblePosts(this.postTopics(snapshot, member, this.state.filters.query), unread).filter(topic => topic.comments?.some(comment => !comment.values.deleted));
        return unread ? topics.filter(topic => unread.has(notifySections().topicKey(topic.topicKind || (["decision", "document"].includes(topic.kind) ? topic.kind : "task"), topic.id))).length : topics.length;
      },
    };
    const notified = this.notifyCount(tab, snapshot);
    let count = 0;
    try { count = notified ? notified.value : counts[tab]?.() || 0; }
    catch (error) { count = 0; this.plugin.reportOnce?.("board.count-failed", error, { tab }); }
    this.tabsControl.setCount(tab, count ? String(count) : "");
    const element = this.tabs?.get(tab);
    if (element) {
      const tip = notified ? t(SECTION_TIPS[notified.section] || "", { count }) : "";
      if (tip) element.title = tip; else element.removeAttribute("title");
    }
    (this.countKeys ||= new Map()).set(tab, key);
  }

  notifyListing(tab, snapshot) {
    const section = NOTIFY_PANES[tab];
    if (!section || !snapshot) return "";
    const api = this.app?.plugins?.plugins?.["orbit-notify"]?.api;
    let counts = null;
    try { counts = api?.version === 1 && typeof api.sections === "function" ? api.sections() : null; } catch { counts = null; }
    const mine = counts && counts.actor === snapshot.actor ? counts : null, entries = mine?.entries?.[section], member = this.tabMember(tab);
    if (member !== "@me") return JSON.stringify([tab, member]);
    return JSON.stringify([tab, member, mine?.keys?.[section] || null, Array.isArray(entries) ? entries.map(entry => [entry.id, entry.keys, entry.title, entry.text, entry.sender, entry.at]) : null,
      tab === "mentions" ? [...this.heldMentionPaths()].sort() : null, tab === "reviews" ? (this.reviewRequests?.("@me", "") || []).map(row => [row.id, row.title, row.reason]) : null]);
  }

  showWaitingLine(more) {
    const text = more > 0 ? t("{count} more wait for you; see them in the list", { count: more }) : "";
    if ((this.waitingLineKey || "") === text && (!text || this.waitingLine?.isConnected)) return;
    this.waitingLineKey = text;
    this.waitingLine?.remove();
    this.waitingLine = null;
    if (!text || !this.board?.parentNode) return;
    const line = this.waitingLine = this.board.ownerDocument.createElement("div");
    line.className = "orbit-board-waiting-line";
    this.board.before(line);
    require("../../orbit-core/ui/controls").banner(line, { tone: "info", icon: "inbox", live: true, text,
      actions: [{ label: t("List"), icon: "list", action: "waiting-list", onClick: () => this.setLayout("list") }] });
  }

  notifyCountsChanged() {
    if (!this.tabsControl || !this.countKeys) return;
    this.scheduleCounts();
    if (this.drawnListing === undefined || !Object.hasOwn(NOTIFY_PANES, this.mode)) return;
    if (this.notifyListing(this.mode, this.plugin.snapshot?.() || null) !== this.drawnListing) this.refreshWhenIdle();
  }

  refreshWhenIdle() {
    const { whenIdle } = require("../../orbit-core/runtime/frame"), win = this.contentEl.ownerDocument?.defaultView || globalThis;
    win.clearTimeout(this.idleRefresh);
    this.idleRefresh = win.setTimeout(() => {
      this.idleRefresh = 0;
      whenIdle(win, () => { if (this.board?.isConnected && this.notifyListing(this.mode, this.plugin.snapshot?.() || null) !== this.drawnListing) this.refreshSafely(true); }, NOTIFY_REFRESH_IDLE_MS);
    }, NOTIFY_REFRESH_SETTLE_MS);
  }

  heldMentionPaths() {
    const api = this.app?.plugins?.plugins?.["orbit-notify"]?.api;
    let paths = [];
    try { paths = api?.version === 1 && typeof api.heldPaths === "function" ? api.heldPaths() : []; } catch { paths = []; }
    return new Set(Array.isArray(paths) ? paths.filter(path => typeof path === "string") : []);
  }

  scheduleCounts() {
    const { frameScheduler } = require("../../orbit-core/runtime/frame");
    this.countsAbort ||= new AbortController();
    const win = this.contentEl.ownerDocument?.defaultView;
    void frameScheduler(win).task(() => this.drawStaleCounts(), { priority: "background", signal: this.countsAbort.signal, key: `orbit-board:${this.uid}:counts` });
  }

  drawStaleCounts() {
    if (!this.tabsControl || !this.countKeys) return;
    const snapshot = this.plugin.snapshot();
    if (!snapshot.available || snapshot.loading) return;
    const revisions = typeof this.plugin.revisions === "function" ? this.plugin.revisions() : null;
    for (const tab of tabIds()) if (this.countKeys.get(tab) !== this.countKey(tab, snapshot, revisions)) this.drawCount(tab, snapshot, revisions);
  }

  decisionContext(snapshot) {
    const now = Date.now(), team = this.decisionTeam();
    const ballotKey = this.plugin.journalKindKey?.("ballot") ?? null;
    const held = decisionsModule().heldBallotsFor(this.app || this.plugin.app);
    const dataKey = JSON.stringify([ballotKey, this.plugin.serials?.reviews ?? null, team?.decisionFormat || 1, team?.tieBreaker || "", held.key]);
    const cached = this.decisionCache;
    if (cached && cached.decisionsRef === snapshot.decisions && cached.membersRef === snapshot.members && cached.dataKey === dataKey && ballotKey !== null && now < cached.validUntil) return cached;
    let ballots = [];
    try { ballots = this.plugin.provider()?.list("ballot") || []; } catch { ballots = []; }
    const ballotsByDecision = new Map();
    for (let i = 0; i < ballots.length; i++) {
      const item = ballots[i];
      const did = item?.values?.decisionId || (typeof item?.id === "string" && item.id.includes("--") ? item.id.slice(0, item.id.indexOf("--")) : "");
      if (!did) continue;
      let list = ballotsByDecision.get(did);
      if (!list) { list = []; ballotsByDecision.set(did, list); }
      list.push(item);
    }
    const { decisionState } = decisionsModule();
    const name = login => this.memberLabel?.(login) || `@${login}`;
    const states = new Map(snapshot.decisions.map(record => [record.id, decisionState(record, ballots, { team, now, name, heldBallots: held.of })]));
    const wakes = [...states.values()].map(VOTE_WAKE).filter(time => time > now);
    const validUntil = wakes.length ? Math.min(...wakes) : Infinity;
    this.decisionEpoch = (this.decisionEpoch || 0) + 1;
    this.decisionCache = { snapshot, dataKey, decisionsRef: snapshot.decisions, membersRef: snapshot.members, ballots, ballotsByDecision, team, now, validUntil,
      states, members: snapshot.members || [], epoch: this.decisionEpoch };
    return this.decisionCache;
  }

  decisionTeam() {
    try { return this.plugin.provider()?.team?.() || null; } catch { return null; }
  }

  decisionMatches(record, snapshot, context, member = this.state.filters.assignee, query = this.state.filters.query.trim().toLocaleLowerCase()) {
    const todo = member === "@me" ? this.notifyKeys("decisions", snapshot) : null;
    if (!todo?.has(`decision:${record.id}`) && (member === "@me" ? !decisionsModule().decisionRelated(record, snapshot.actor, { ...context, state: context.states.get(record.id) }) : !this.memberMatches(record, snapshot, member))) return false;
    const priorities = this.filtersOf("decisions").priority || [];
    if (priorities.length && !priorities.includes(record.values.priority || "none")) return false;
    return !query || [record.values.title, ...(record.values.options || []).map(option => option.label)].some(text => String(text || "").toLocaleLowerCase().includes(query));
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
    const kindOf = topic => topic.topicKind || (["decision", "document"].includes(topic.kind) ? topic.kind : "task");
    return topics.filter(topic => unread?.has(topicKey(kindOf(topic), topic.id)) || postRelated(topic, login, comment => this.commentMentions(comment, members)));
  }

  mentionRoster(snapshot) {
    if (this.mentionMembers?.source !== snapshot.members) {
      this.mentionMembers = { source: snapshot.members, list: (snapshot.members || []).map(item => ({ id: item.id, label: item.values?.label, aliases: item.values?.aliases || [] })) };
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
    const conflicts = snapshot.tasks.filter(conflicted), key = JSON.stringify(conflicts.map(task => [task.id, task.values?.title]));
    if (key === this.conflictsKey) return;
    this.conflictsKey = key;
    this.conflicts.replaceChildren();
    this.conflicts.hidden = conflicts.length === 0;
    if (!conflicts.length) return;
    const text = element(this.conflicts, "div", "orbit-board-conflict-text");
    element(text, "strong", "", "Needs resolution");
    element(text, "span", "orbit-board-help", "Outside board counts and filters. Resolve concurrent fields before moving or editing these tasks.");
    const list = element(this.conflicts, "div", "orbit-board-conflict-actions");
    for (const task of conflicts) {
      const control = kit.button(list, { label: taskTitle(task), size: "small", onClick: () => { void this.plugin.run(taskTitle(task), () => this.plugin.openTask(task.id), control, this); } });
    }
  }

  viewKey(snapshot) {
    const { folded: _folded, ...tabOptions } = this.device().tabs[this.mode] || {};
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
    const bodySources = (TAB_DATA[this.mode] || []).filter(name => name !== "boardLayout");
    const headerRevs = revisions ? { ...revisions, boardLayout: undefined } : null;
    const headerKey = JSON.stringify([view, headerRevs]);
    const bodyKey = JSON.stringify([view, bodySources.map(name => revisions?.[name])]);
    const layoutKey = whiteboard ? JSON.stringify([view, revisions?.boardLayout]) : "";
    const header = force || headerKey !== this.headerKey, body = force || bodyKey !== this.bodyKey;
    const layoutOnly = !body && whiteboard && layoutKey !== this.layoutKey;
    if (!header && !body && !layoutOnly) return;
    if (header) {
      this.renderHeader(snapshot, revisions);
      this.headerKey = headerKey;
    }
    if (body) {
      const tasks = !snapshot.loading && ["tasks", "mentions"].includes(this.mode) ? this.visibleTasks(snapshot) : [];
      if (this.renderBody(snapshot, tasks)) { this.bodyKey = bodyKey; this.layoutKey = layoutKey; }
    } else if (layoutOnly) {
      if (this.wb?.viewport?.isConnected) { void this.wbLoad(); this.layoutKey = layoutKey; }
      else if (this.renderBody(snapshot, this.visibleTasks(snapshot))) { this.bodyKey = bodyKey; this.layoutKey = layoutKey; }
    }
  }

  holdsDrag() {
    const holder = this.plugin.dragView;
    return Boolean(this.plugin.dragged) && (!holder || holder === this);
  }

  watchDragGuard() {
    if (this.dragWatch) return;
    const doc = this.contentEl.ownerDocument, dragged = this.plugin.dragged;
    if (!doc || typeof doc.addEventListener !== "function") return;
    const release = () => {
      for (const name of DRAG_MOVE_EVENTS) doc.removeEventListener(name, moved, true);
      for (const name of DRAG_END_EVENTS) doc.removeEventListener(name, ended);
      this.dragWatch = null;
    };
    const finish = () => {
      release();
      this.plugin.releaseDrag(dragged);
      this.refreshSafely();
    };
    const moved = event => { if (event.buttons === 0) finish(); };
    const ended = () => { setTimeout(() => { if (this.dragWatch === watch) finish(); }, 0); };
    const watch = { release };
    for (const name of DRAG_MOVE_EVENTS) doc.addEventListener(name, moved, true);
    for (const name of DRAG_END_EVENTS) doc.addEventListener(name, ended);
    this.dragWatch = watch;
  }

  renderLoading(board) {
    this.disposeCachedPanels();
    this.wbDispose?.();
    this.frame = null;
    board.replaceChildren();
    board.className = "orbit-board-columns is-scroll";
    board.dataset.mode = this.mode;
    if (this.dataLoad?.snapshot.phase === "error") {
      const { errorState } = require("../../orbit-core/ui/controls");
      errorState(board, { title: t("The shared tasks did not load."), detail: t(this.plugin.loadingProblem?.() || ""), retry: () => this.retryLoad(), announce: true });
      return true;
    }
    if (!this.dataLoad?.busy) this.startLoad();
    const { skeleton } = require("../../orbit-core/ui/loading");
    skeleton(board, { shape: "rows", count: LOADING_ROWS });
    return true;
  }

  renderBody(snapshot, tasks) {
    this.drawnListing = this.notifyListing(this.mode, snapshot);
    if (this.mode !== "tasks" || this.layout !== "board") { this.laneWaiting = null; this.showWaitingLine(0); }
    const mode = this.mode, board = this.board;
    const inside = (node, root) => { for (let p = node; p; p = p.parentNode) if (p === root) return true; return false; };
    if (snapshot.loading) return this.renderLoading(board);
    if (this.holdsDrag()) { this.watchDragGuard(); return false; }
    this.renderDeferred = [...this.discussions.values()].some(entry => entry.cleanup.composing && inside(entry.host, board));
    if (this.renderDeferred) return false;
    const document = this.contentEl.ownerDocument, active = document.activeElement;
    const activeInBoard = Boolean(active && active !== document.body && active !== document.documentElement && inside(active, board));
    const focusedKey = activeInBoard ? active.dataset.focusKey :
      !active || active === document.body || active === document.documentElement ? this.pendingFocusKey : null;
    this.pendingFocusKey = null;
    this.focusTargets = [focusedKey, this.focusPost && `${this.focusPost.kind}:${this.focusPost.id}`, this.focusReview && `review:${this.focusReview}`].filter(Boolean);
    const frame = this.frameKey(snapshot);
    const keep = Boolean(snapshot.available) && frame === this.frame && (
      (mode === "tasks" && ["list", "table"].includes(this.layout) && Boolean(this.taskList?.root?.isConnected)) ||
      (mode === "tasks" && this.layout === "whiteboard" && Boolean(this.wb?.viewport?.isConnected)) ||
      (mode === "tasks" && this.layout === "board" && Boolean(this.boardLanes?.el?.isConnected && this.boardLanes.field === this.state.groupBy)) ||
      (["mentions", "reviews", "decisions", "posts", "notices"].includes(mode) && Boolean(this.panelList?.el?.isConnected && this.panelList.mode === mode))
    );
    const retainedFocus = activeInBoard && [...this.discussions.values()].some(entry => inside(active, entry.host)) ? active : null;
    const selection = retainedFocus?.tagName === "TEXTAREA" ? [retainedFocus.selectionStart, retainedFocus.selectionEnd, retainedFocus.selectionDirection] : null;
    const scrollLeft = board.scrollLeft, scrollTop = board.scrollTop;
    const laneBodies = () => board.classList.contains("is-lanes")
      ? [...board.children].filter(node => node.classList?.contains("orbit-board-lane")).map((lane, index) => [lane.dataset.group ?? String(index),
          [...lane.children].find(node => node.classList?.contains("orbit-board-lane-body"))])
      : [];
    const laneScroll = keep ? new Map() : new Map(laneBodies().map(([key, body]) => [key, body?.scrollTop || 0]));
    if (!keep) {
      this.wbDispose?.();
      this.taskList = null;
      this.boardLanes = null;
      this.panelList = null;
      board.replaceChildren();
      board.className = "orbit-board-columns is-scroll";
    }
    this.frame = frame;
    board.dataset.mode = mode;
    board.classList.toggle("is-compact", this.opt("density") === "compact");
    const finish = () => {
      const roots = this.retainedRoots();
      for (const [key, entry] of this.discussions) {
        let kept = false;
        for (let p = entry.host; p; p = p.parentNode) if (roots.has(p)) { kept = true; break; }
        if (!kept) { entry.cleanup(); this.discussions.delete(key); }
      }
      if (!keep) {
        board.scrollLeft = scrollLeft; board.scrollTop = scrollTop;
        for (const [key, body] of laneBodies()) if (body && laneScroll.get(key)) body.scrollTop = laneScroll.get(key);
      }
      if (retainedFocus && inside(retainedFocus, board) && document.activeElement !== retainedFocus) { retainedFocus.focus({ preventScroll: true }); if (selection) retainedFocus.setSelectionRange(...selection); }
      this.focusTargets = [];
    };
    if (!snapshot.available) {
      this.disposeCachedPanels();
      kit.empty(this.board, { icon: "plug-zap", text: t("Enable Orbit Identity and refresh your Git identity to join the workspace.") });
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
    if (focusedKey && !retainedFocus && !this.board.contains(document.activeElement)) {
      const controls = [...this.board.querySelectorAll("[data-focus-key]")];
      const target = controls.find(node => node.dataset.focusKey === focusedKey) ||
        (focusedKey.endsWith("-toggle") ? controls.find(node => node.dataset.focusKey.endsWith("-toggle")) || this.search : null);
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
    if (member === "@unassigned") return !participants.length;
    return !eligible.length || record.values.owner === member || participants.includes(member);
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

function statusView(plugin, control) {
  const workspace = plugin.app?.workspace;
  const views = (workspace?.getLeavesOfType?.(VIEW_TYPE) || []).map(leaf => leaf.view).filter(view => typeof view?.showStatus === "function");
  if (control) return views.find(view => view.contentEl?.contains?.(control)) || null;
  const active = workspace?.getActiveViewOfType?.(OrbitBoardView);
  return views.includes(active) ? active : null;
}


function quarantined(api) {
  const service = api?.workspace, value = service?.quarantined;
  if (value === undefined) return null;
  let list;
  try { list = typeof value === "function" ? value.call(service) : value; } catch { return []; }
  const items = list instanceof Map ? [...list.keys()] : list instanceof Set ? [...list] : Array.isArray(list) ? list : [];
  return [...new Set(items.map(item => typeof item === "string" ? item : item?.path).filter(path => typeof path === "string" && path))].sort();
}
const workspaceBlocks = api => api?.workspace?.quarantined === undefined && (api?.workspace?.diagnostics || []).length > 0;
const membersOf = api => api.getMembers ? api.getMembers().map(member => ({ id: member.id, values: { label: member.label, aliases: member.aliases || [] }, conflicts: {} })) : api.list("member");
const sameJson = (previous, next) => JSON.stringify(previous) === JSON.stringify(next);
const STILL_WORKING = "Still working. The board updates when it finishes.";
const actionText = (label, message) => t("{field}: {value}", { field: t(label), value: t(message) });

function reportActionFailure(plugin, label, error, target) {
  const source = error instanceof Error ? error.message : "The action could not be completed.";
  const message = t(source);
  const localized = message !== source || /[㐀-鿿]/u.test(message) || plugin.app?.plugins?.plugins?.["orbit-identity"]?.settings?.language === "en";
  const text = t("{field}: {value}", { field: t(label), value: friendly(localized ? message : t("The action could not be completed. Review the current item and diagnostics before retrying; your input is kept.")) });
  if (target) { target.showStatus(text); target.refreshSafely?.(true); } else new Notice(text);
}

const unavailableSnapshot = reason => ({ available: false, loading: false, actor: null, canWrite: false, tasks: [], members: [], views: [], decisions: [], comments: [], errors: [], quarantined: [], reason });

class OrbitBoardPlugin extends Plugin {
  async onload() {
    this.logger = createLogger(this.app, { plugin: this.manifest?.id || "orbit-board", build: this.manifest?.version });
    configureI18n(languageResolver(this.app, { preferredBy: "orbit-identity" }));
    permissions.configurePermissions({ isAdmin: login => { try { return this.app.plugins?.plugins?.["orbit-identity"]?.api?.isAdmin?.(login) === true; } catch { return false; } } });
    this.active = true;
    this.drafts = new Map();
    this.subscribers = new Set();
    this.modals = new Set();
    this.readyWaiters = new Set();
    this.reported = new Set();
    this.releaseDrag();
    this.serials = { workspace: 0, journal: 0, identity: 0, comments: 0, moves: 0, lifecycle: 0, reviews: 0, layout: 0, boardLayout: 0, access: 0, notices: 0 };
    this.data = null;
    this.registerView(VIEW_TYPE, leaf => new OrbitBoardView(leaf, this));
    this.registerChangeEvents();
    this.registerProtocol();
    this.ribbon = this.addRibbonIcon("kanban-square", RIBBON_TITLE, () => { void this.run("Open board", () => this.openBoard()); });
    this.labelRibbon();
    this.commands = [
      this.addCommand({ id: "open-board", name: t("Open board"), callback: () => { void this.run("Open board", () => this.openBoard()); } }),
      this.addCommand({ id: "new-task", name: t("New task"), callback: () => { void this.run("New task", () => this.openNewTask()); } }),
      this.addCommand({ id: "refresh-board", name: t("Refresh shared tasks"), callback: () => { void this.run("Refresh shared tasks", () => this.refreshNow()); } }),
    ];
    this.api = this.publicApi();
    const [data] = await Promise.all([this.readData(), followLayout(this, () => this.changed("layout"))]);
    if (!this.active) return;
    if (this.boardViews().length) this.applyTeamData(data);
    else this.data = data;
  }

  get model() {
    return this.readModelState ||= new (readModel().ReadModel)();
  }

  async readData() {
    if (typeof this.loadData !== "function") return null;
    try { return await this.loadData(); } catch { return null; }
  }

  get teamPrefs() {
    if (this.teamPrefsMemo?.data !== this.data) this.teamPrefsMemo = { data: this.data, value: require("./view-options").teamPrefsFrom(this.data) };
    return this.teamPrefsMemo.value;
  }

  get prefs() { return { projectRoot: this.teamPrefs.projectRoot }; }

  boardViews() {
    return (this.app.workspace.getLeavesOfType?.(VIEW_TYPE) || []).map(leaf => leaf.view).filter(Boolean);
  }

  registerChangeEvents() {
    const workspace = this.app.workspace;
    this.registerEvent(workspace.on("orbit-access:changed", () => this.changed("access")));
    this.registerEvent(workspace.on("orbit-collab:changed", detail => this.journalChanged(detail)));
    this.registerEvent(workspace.on("orbit-identity:changed", () => this.changed("identity")));
    this.registerEvent(workspace.on("orbit-workspace:changed", detail => this.workspaceChanged(detail)));
    this.registerEvent(workspace.on("orbit-comments:changed", () => this.changed("comments")));
    this.registerEvent(workspace.on("orbit-notify:changed", () => {
      this.serials.notices++;
      for (const view of this.boardViews()) { view.mentionTimesChanged?.(); if (view.mode === "notices") view.refreshSafely?.(); }
    }));
    this.registerEvent(workspace.on("orbit-notify:counts", () => {
      for (const view of this.boardViews()) view.notifyCountsChanged?.();
    }));
    this.registerEvent(workspace.on("orbit-moves:changed", () => this.changed("moves")));
    this.registerEvent(workspace.on("orbit-identity:lifecycle", () => this.changed("lifecycle")));
    this.registerEvent(workspace.on("orbit-references:changed", () => this.changed("lifecycle")));
    this.registerEvent(workspace.on("orbit-reviews:changed", () => this.changed("reviews")));
    this.registerEvent(workspace.on("orbit-board-layout:changed", () => this.changed("boardLayout")));
    this.registerEvent(workspace.on("orbit-language:changed", () => this.languageChanged()));
    this.reviewSignatures = new Map();
    const cache = this.app.metadataCache, vault = this.app.vault;
    if (typeof cache?.on === "function") this.registerEvent(cache.on("changed", (file, data, metadata) => this.reviewPageChanged(file?.path, metadata?.frontmatter)));
    if (typeof vault?.on === "function") {
      this.registerEvent(vault.on("delete", file => this.reviewPageChanged(file?.path, null)));
      this.registerEvent(vault.on("rename", (file, previous) => { this.reviewPageChanged(previous, null); this.reviewPageChanged(file?.path, cache?.getFileCache?.(file)?.frontmatter); }));
    }
    this.registerEvent(workspace.on("orbit-comments:ready", () => this.commentsChanged(false)));
    this.registerEvent(workspace.on("orbit-comments:unload", () => this.commentsChanged(true)));
    this.lastNote = workspace.getActiveFile?.()?.path || "";
    this.registerEvent(workspace.on("file-open", file => {
      if (!file || file.extension?.toLowerCase?.() !== "md" || file.path === this.lastNote) return;
      this.lastNote = file.path;
      for (const view of this.boardViews()) if (view.mode === "posts" && view.filtersOf?.("posts").here?.length) view.refreshSafely?.();
    }));
  }

  registerProtocol() {
    this.registerObsidianProtocolHandler("orbit-board", params => { void this.run(params.task ? "Open task" : params.review ? "Open reviews" : "Open personal board", async () => {
      if (params.vault && params.vault !== this.app.vault.getName()) throw new Error("This board link belongs to a different vault.");
      if (params.task) { await this.openBoard(); await this.openTask(params.task); return; }
      if (params.review) { await this.openReviews(params.review); return; }
      const panel = params.panel || "tasks";
      if (!isTab(panel)) throw new Error("This board link names an unknown list.");
      if (params.member) await this.openForMember(params.member, panel);
      else (await this.openBoard())?.selectTab(panel);
    }); });
  }

  labelRibbon() {
    this.ribbon?.setAttribute?.("aria-label", t("Open Orbit Board"));
  }

  languageChanged() {
    this.labelRibbon();
    for (const [index, [, label]] of COMMANDS.entries()) {
      const command = this.commands?.[index];
      if (!command || typeof command.name !== "string") continue;
      const previous = command.label || "";
      const prefix = previous && command.name.endsWith(previous) ? command.name.slice(0, command.name.length - previous.length) : "";
      command.label = t(label);
      command.name = `${prefix}${command.label}`;
    }
    for (const view of this.boardViews()) view.languageChanged?.();
  }

  publicApi() {
    return { version: 1, openTask: (id, options) => this.run("Open task", () => this.openTask(id, options)),
      openThread: options => this.run("Open discussion", () => this.openThread(options)),
      openForMember: (member, panel) => this.openForMember(member, panel),
      openDiscussion: (id, options) => this.openDiscussion(id, options),
      openPosts: async ({ member, text = "" } = {}) => {
        const view = await this.openBoard();
        if (view) { view.setSearch(text); view.selectTab("posts", member ?? (text ? "" : undefined)); }
      },
      openReviews: path => this.openReviews(path),
      openNotices: id => this.run("Open message board", () => this.openNotices(id)),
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
        if (record?.source?.path) {
          return assertNoteAccess(this.app, api, record.source.path, { action: "edit", doc: docPolicyOf(record) }).then(() => api.mutate("task", id, patch, options));
        }
        return api.mutate("task", id, patch, options);
      },
      history: (id, limit) => this.provider()?.workspace?.history?.(id, limit) || [],
      exportCanvas: async (ids, options) => (await this.readyProvider(true)).workspace.exportCanvas(ids, options),
    };
  }

  async onExternalSettingsChange() {
    if (!this.active || typeof this.loadData !== "function") return;
    let data;
    try { data = await this.loadData(); } catch { return; }
    if (!this.active || JSON.stringify(data) === JSON.stringify(this.data)) return;
    this.applyTeamData(data);
  }

  applyTeamData(data) {
    this.data = data;
    for (const view of this.boardViews()) {
      try { view.invalidate?.(); view.refreshSafely?.(true); } catch (error) { this.logger?.error?.("board.team-view-failed", error); }
    }
  }

  async saveTeamPrefs(values) {
    if (!this.teamEditable()) throw new Error("Only a maintainer can change the team's default view.");
    const data = { ...(this.data && typeof this.data === "object" ? this.data : {}), ...values };
    await this.saveData(data);
    this.applyTeamData(data);
  }

  teamEditable() { const team = teamSettings(this.app, "orbit-board"); return Boolean(team?.managed && team.editable); }

  provider() {
    const api = this.app.plugins?.plugins?.["orbit-identity"]?.api;
    return api?.version === 1 && api.workspace?.version === 1 ? api : null;
  }

  identityExpected() {
    try { return this.app.plugins?.enabledPlugins?.has?.("orbit-identity") === true; } catch { return false; }
  }

  isLoading(api = this.provider()) {
    if (!api) return this.active === true && this.identityExpected();
    const revision = readNumber(() => api.workspace?.revision);
    if (revision === null || revision > 0) return false;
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
        check: () => {
          if (this.isLoading()) { progress?.({}); return; }
          release(); resolve(true);
        },
        abort: reason => { release(); reject(reason); },
      };
      const aborted = () => waiter.abort(signal.reason);
      const release = () => { this.readyWaiters.delete(waiter); signal?.removeEventListener?.("abort", aborted); };
      if (signal?.aborted) { reject(signal.reason); return; }
      signal?.addEventListener?.("abort", aborted, { once: true });
      this.readyWaiters.add(waiter);
      const registry = this.app[STARTUP_REGISTRY];
      if (typeof registry?.when === "function") registry.when("identity:workspace").then(() => { if (this.readyWaiters?.has(waiter)) waiter.check(); }, () => {});
    });
  }

  async awaitData() {
    if (!this.isLoading()) return;
    const controller = new AbortController(), timer = setTimeout(() => controller.abort(new Error("timeout")), readModel().DATA_WAIT_MS);
    try { await this.whenDataReady({ signal: controller.signal }).catch(() => false); }
    finally { clearTimeout(timer); }
  }

  checkReadyWaiters() {
    for (const waiter of [...(this.readyWaiters || [])]) waiter.check();
  }

  canWrite() {
    const api = this.provider();
    if (!api) return false;
    try { return Boolean(api.getActor()) && api.errors().length === 0 && !workspaceBlocks(api); } catch { return false; }
  }

  holdDrag(view, token, { heads = null, lane = null } = {}) {
    this.dragged = token; this.dragHeads = heads; this.dragLane = lane; this.dragView = view;
  }

  releaseDrag(token = this.dragged) {
    if (this.dragged !== token) return false;
    this.dragged = null; this.dragHeads = null; this.dragLane = null; this.dragView = null;
    return true;
  }

  changed(source) {
    if (this.serials && source in this.serials) this.serials[source]++;
    this.checkReadyWaiters();
    this.notify();
  }

  journalChanged(detail) {
    const api = this.provider();
    if (api) this.model.journalEvent(providerId(api), detail, this.rawJournalRevision(api));
    this.changed("journal");
  }

  workspaceChanged(detail) {
    const api = this.provider();
    if (api) this.model.workspaceEvent(providerId(api), detail);
    this.changed("workspace");
  }

  rawJournalRevision(api) {
    if (typeof api?.journalRevision !== "function") return `s${this.serials.journal}`;
    return readText(() => api.journalRevision()) ?? `s${this.serials.journal}`;
  }

  journalKindKey(kind, api = this.provider()) {
    if (!api) return null;
    return this.model.journalKey(providerId(api), kind, this.rawJournalRevision(api), this.serials.identity);
  }

  revisions() {
    const api = this.provider(), serials = this.serials || {}, revisions = { ...serials };
    revisions.provider = providerId(api);
    const workspace = readNumber(() => api?.workspace?.revision);
    if (workspace !== null) revisions.workspace = `r${workspace}`;
    if (typeof api?.journalRevision === "function") {
      const journal = readText(() => api.journalRevision());
      if (journal !== null) revisions.journal = `r${journal}`;
    }
    if (api) {
      this.snapshot();
      Object.assign(revisions, this.model.generations());
      revisions.ballotRecords = this.journalKindKey("ballot", api);
    }
    return revisions;
  }

  snapshot() {
    const api = this.provider();
    if (!api) {
      const loading = this.isLoading(null);
      if (this.snapshotCache?.missing === loading) return this.snapshotCache.value;
      const value = loading ? { ...unavailableSnapshot(""), available: true, loading: true }
        : unavailableSnapshot("Orbit Identity v1 is unavailable. Enable or update Orbit Identity in Settings → Community plugins, then Refresh.");
      this.snapshotCache = { missing: loading, value };
      return value;
    }
    let probe = null;
    try {
      const workspace = api.workspace;
      probe = JSON.stringify([providerId(api), readNumber(() => workspace?.revision), readNumber(() => workspace?.recordsRevision), this.rawJournalRevision(api),
        this.serials.workspace, this.serials.journal, this.serials.moves, this.serials.lifecycle, this.serials.identity, api.getActor(), this.isLoading(api)]);
    } catch { probe = null; }
    if (probe && this.snapshotCache?.probe === probe) return this.snapshotCache.value;
    const value = this.readSnapshot(api);
    this.snapshotCache = probe && value.available ? { probe, value } : null;
    return value;
  }

  readSnapshot(api) {
    try {
      const provider = providerId(api), loading = this.isLoading(api);
      const actor = api.getActor(), journal = api.errors(), blocked = workspaceBlocks(api);
      const tasks = this.taskPart(api, provider), taskList = this.lifecycleTasks(tasks.value);
      const decisions = this.journalPart(api, provider, "decisionRecords", "decision", [this.serials.lifecycle], () => this.liveDecisions(api.list("decision")));
      const comments = this.journalPart(api, provider, "commentRecords", "comment", [], () => api.list("comment"));
      const views = this.journalPart(api, provider, "viewRecords", "view", [], () => api.list("view"));
      const members = this.memberPart(api, provider);
      const errors = [...journal, ...(api.workspace?.diagnostics || [])];
      const quarantinedPaths = quarantined(api) || [];
      const canWrite = !loading && Boolean(actor) && journal.length === 0 && !blocked;
      const reason = loading ? "" : journal.length || blocked ? "Journal diagnostics block all writes. Fix the original sync/corruption issue without deleting history, then Refresh. See diagnostics below."
        : !actor ? "Read-only: configure a GitHub noreply Git identity for this vault, refresh it in Orbit Identity, then Refresh this board." : "";
      const identity = JSON.stringify([provider, tasks.gen, this.serials.lifecycle, decisions.gen, comments.gen, views.gen, members.gen, loading, actor, canWrite, reason, errors, quarantinedPaths]);
      if (this.assembled?.identity === identity && this.assembled.value.tasks === taskList) return this.assembled.value;
      const value = { available: true, loading, actor, canWrite, quarantined: quarantinedPaths, tasks: taskList, members: members.value, views: views.value,
        decisions: decisions.value, comments: comments.value, errors, reason };
      this.assembled = { identity, value };
      return value;
    } catch (error) {
      return { ...unavailableSnapshot("Orbit Identity could not read the journal. Refresh identity and retry."), errors: [error instanceof Error ? error.message : "Unknown error"] };
    }
  }

  taskPart(api, provider) {
    const workspace = api.workspace, model = this.model;
    const journalKey = this.journalKindKey("task", api), moves = this.serials.moves;
    const key = JSON.stringify([provider, model.workspaceKey(provider, workspace, this.serials.workspace), journalKey, moves]);
    const previous = model.part("taskRecords");
    if (previous?.key === key) return previous;
    const sameSources = previous?.provider === provider && previous.journalKey === journalKey && previous.moves === moves;
    const touched = sameSources ? model.workspaceDelta(provider, workspace, previous.recordsRevision) : null;
    const read = id => { const record = api.get("task", id); return record ? followTasks(api, [record])[0] : null; };
    const value = touched ? readModel().applyTaskDelta(previous.value, touched, read) : followTasks(api, api.list("task"));
    const recordsRevision = model.workspaceBuilt(provider, workspace);
    return model.store("taskRecords", key, value, { provider, journalKey, moves, recordsRevision });
  }

  lifecycleTasks(list) {
    let references = null;
    try { references = this.app.plugins?.plugins?.["orbit-identity"]?.api?.references || null; } catch { references = null; }
    if (references?.version !== 1 || typeof references.recordState !== "function" || !Array.isArray(list)) return list;
    const memo = this.lifecycleTaskMemo, serial = this.serials.lifecycle;
    if (memo && memo.list === list && memo.serial === serial && memo.references === references) return memo.value;
    let changed = false;
    const out = [];
    for (const task of list) {
      let fact = null;
      try { fact = references.recordState("task", task.id); } catch { fact = null; }
      if (fact?.state === "deleted") { changed = true; continue; }
      if (fact?.state === "archived") {
        changed = true;
        out.push({ ...task, values: { ...task.values, archived: true }, lifecycle: Object.freeze({ state: "archived", at: typeof fact.at === "string" ? fact.at : "", by: typeof fact.actor === "string" ? fact.actor : "" }) });
        continue;
      }
      out.push(task);
    }
    const value = changed ? out : list;
    this.lifecycleTaskMemo = { list, serial, references, value };
    return value;
  }

  journalPart(api, provider, name, kind, extra, build) {
    const key = JSON.stringify([provider, this.journalKindKey(kind, api), ...extra]);
    const previous = this.model.part(name);
    if (previous?.key === key) return previous;
    return this.model.store(name, key, build());
  }

  memberPart(api, provider) {
    const key = JSON.stringify([provider, this.journalKindKey("member", api), this.serials.identity, readNumber(() => api.workspace?.revision) ?? this.serials.workspace]);
    const previous = this.model.part("memberRecords");
    if (previous?.key === key) return previous;
    return this.model.store("memberRecords", key, membersOf(api), {}, sameJson);
  }

  liveDecisions(records) {
    const { boundDecision, documentArchived, documentLifecycle } = require("../../orbit-core/collab/notification-links");
    const lifecycle = documentLifecycle(this.app);
    if (!lifecycle) return records;
    let changed = false;
    const out = records.map(record => {
      if (record?.archived) return record;
      const next = documentArchived(record, boundDecision(this.app, record, lifecycle));
      if (next !== record) changed = true;
      return next;
    });
    return changed ? out : records;
  }

  assertActive() {
    if (!this.active) throw new Error("Orbit Board is no longer active. Re-enable it before retrying.");
  }

  liveProvider() {
    this.assertActive();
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
    const api = this.liveProvider();
    await this.freshProvider(api);
    if (!this.active) throw new Error("Orbit Board was disabled during this action. No new action was started.");
    if (this.provider() !== api) throw new Error("Orbit Identity reloaded during this action. Retry with the current provider.");
    return write ? this.writableProvider() : api;
  }

  freshProvider(api) {
    if (typeof api.currentRefresh === "function") return api.currentRefresh();
    const state = this.refreshState;
    if (state?.api === api && state.promise) return state.promise;
    if (state?.api === api && Date.now() - state.at < readModel().PROVIDER_FRESH_MS) return Promise.resolve();
    const promise = invoke(() => api.refresh()).then(() => { this.refreshState = { api, at: Date.now(), promise: null }; },
      error => { if (this.refreshState?.promise === promise) this.refreshState = null; throw error; });
    this.refreshState = { api, at: 0, promise };
    return promise;
  }

  async refreshNow() {
    const api = this.liveProvider();
    this.refreshState = null;
    await api.refresh();
    this.notify();
  }

  commentsChanged(unloading) {
    if (unloading) retireComments(this.app);
    const api = commentsApi(this.app), service = this.commentsService();
    for (const view of this.boardViews()) {
      if (!unloading && api && view.threadsApi === api && view.threadsService === service) continue;
      view.disposeDiscussions?.(); view.invalidate?.();
    }
    this.changed("comments");
  }

  commentsService() {
    try { return this.provider()?.comments ?? null; } catch { return null; }
  }

  subscribe(callback) {
    this.subscribers.add(callback);
    return () => this.subscribers.delete(callback);
  }

  notify() {
    (this.notifySoon ||= frameBatched(() => this.notifyNow()))();
  }
  notifyNow() {
    if (!this.active) return;
    const span = this.logger?.span("board.render", { views: this.subscribers?.size || 0 });
    for (const callback of this.subscribers || []) {
      try { callback(); } catch (error) { this.logger?.error("board.render-failed", error); }
    }
    span?.end();
  }

  reportOnce(event, error, data = {}) {
    const signature = `${event}:${error instanceof Error ? error.message : String(error)}`;
    if (this.reported?.has(signature)) return;
    this.reported?.add(signature);
    this.logger?.warn?.(event, { ...data, error: error instanceof Error ? error.message : String(error) });
  }

  async run(label, action, control, view = null) {
    const running = this.runningControls ||= new WeakMap();
    const target = view || statusView(this, control);
    if (control && running.has(control)) {
      target?.showStatus(actionText(label, STILL_WORKING), "info");
      return false;
    }
    target?.showStatus("");
    let settled = null;
    const start = () => (settled = invoke(action));
    const outcome = control ? require("../../orbit-core/ui/loading").runBusy(control, start, { deadlineMs: readModel().ACTION_DEADLINE_MS }) : start();
    if (control) {
      running.set(control, settled);
      const release = () => { if (running.get(control) === settled) running.delete(control); };
      settled.then(release, release);
    }
    try {
      await outcome;
      return true;
    } catch (error) {
      if (settled && error?.code === require("../../orbit-core/ui/load-state").LOAD_TIMEOUT_CODE) {
        target?.showStatus(actionText(label, STILL_WORKING), "info");
        settled.then(() => this.notify(), late => reportActionFailure(this, label, late, target));
        return false;
      }
      reportActionFailure(this, label, error, target);
      return false;
    } finally {
      this.notify();
    }
  }

  async openBoard() {
    let leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE)[0];
    if (!leaf) {
      leaf = this.app.workspace.getLeaf("tab");
      await leaf.setViewState({ type: VIEW_TYPE, active: true });
    }
    await this.app.workspace.revealLeaf(leaf);
    if (typeof leaf.loadIfDeferred === "function") await leaf.loadIfDeferred();
    return typeof leaf.view?.selectTab === "function" ? leaf.view : null;
  }

  openNewTask() {
    this.liveProvider();
    new (taskModals().TaskEditorModal)(this).open();
  }

  documentControls(parent, record, { compact = false } = {}) {
    const api = this.provider();
    if (!record.source || record.source.managed || typeof api?.workspace?.updateDocument !== "function") return null;
    const section = element(parent, compact ? "div" : "details", `orbit-board-document-controls${compact ? " is-compact" : ""}`);
    if (!compact) element(section, "summary", "orbit-board-help", "Source document properties");
    element(section, "p", "orbit-board-help", "These properties apply to the whole source document. Contributors are separate from ownership; only the explicit owner can change permissions.");
    for (const [field, entries] of [["priority", PRIORITIES.map(id => [id, titleCase(id)])], ["permission", PERMISSIONS.map(id => [id, PERMISSION_LABELS[id]])]]) {
      const control = select(property(section, fieldLabel(field)), entries, record.values[field] || (field === "priority" ? "none" : "team"));
      const accessRefusal = record.source?.path ? noteAccessRefusal(this.app, api, record.source.path, { action: "edit", actor: api.getActor(), doc: docPolicyOf(record) }) : null;
      const locked = () => !this.canWrite() || !canEdit(record, api.getActor()) || Boolean(accessRefusal) || (field === "permission" && !permissions.canChangePolicy(record, api.getActor()));
      control.disabled = locked();
      if (accessRefusal) control.title = accessRefusal.text;
      control.addEventListener("change", () => {
        control.disabled = true;
        void this.run("Update document properties", async () => {
          const value = control.value, live = await this.readyProvider(true), current = live.get("task", record.id);
          if (!current || !canEdit(current, live.getActor()) || (field === "permission" && !permissions.canChangePolicy(current, live.getActor()))) throw new Error("Only the explicit owner can change document permissions.");
          const targetPath = current.source?.path || record.source?.path;
          if (targetPath) await assertNoteAccess(this.app, live, targetPath, { action: "edit", doc: docPolicyOf(current) });
          if (typeof live.workspace.updateDocument !== "function") throw new Error("Update and enable Orbit Identity first.");
          await live.workspace.updateDocument(targetPath, { [field]: value }, record.source.documentHash);
        }, control).then(() => { control.disabled = locked(); });
      });
    }
    return section;
  }

  canonicalMember(member) {
    if (typeof member !== "string" || member !== member.trim().toLowerCase() || !validLogin(member)) throw new Error("Choose a canonical lowercase GitHub member login.");
    return member;
  }

  personalLink(member) {
    return `obsidian://orbit-board?vault=${encodeURIComponent(this.app.vault.getName())}&member=${encodeURIComponent(this.canonicalMember(member))}&panel=tasks`;
  }

  taskLink(id) {
    return `obsidian://orbit-board?vault=${encodeURIComponent(this.app.vault.getName())}&task=${encodeURIComponent(id)}`;
  }

  reviewLink(path) {
    return `obsidian://orbit-board?vault=${encodeURIComponent(this.app.vault.getName())}&review=${encodeURIComponent(path)}`;
  }

  async openReviews(path = "") {
    if (path && (typeof path !== "string" || !safeNotePath(path))) throw new Error("Unsafe note path. Use an existing vault-relative Markdown path.");
    const view = await this.openBoard();
    if (!view) return null;
    let member;
    if (path) {
      const { INVOLVED } = require("./reviews-panel");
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
    let signature = "";
    try {
      const { reviewState, reviewersOf } = require("../../orbit-collab-core/review-state"), reviewers = frontmatter ? reviewersOf(frontmatter) : [];
      signature = reviewers.length ? JSON.stringify([reviewers, reviewState(frontmatter) || ""]) : "";
    } catch { signature = ""; }
    if ((this.reviewSignatures.get(path) || "") === signature || (!signature && !this.reviewSignatures.has(path))) return;
    if (signature) this.reviewSignatures.set(path, signature); else this.reviewSignatures.delete(path);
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
    const view = await this.openBoard();
    view?.selectTab(panel, member, true);
  }

  async propose(id) {
    await this.readyProvider(true);
    const api = this.app.plugins?.plugins?.["orbit-decisions"]?.api;
    if (api?.version !== 1 || typeof api.proposeFromTask !== "function") throw new Error("Enable Orbit Decisions to draft a proposal.");
    return api.proposeFromTask(id);
  }

  async promote(record) {
    const api = this.writableProvider(), current = api.get("task", record.id);
    if (!current || conflicted(current) || !same(current.heads, record.heads)) throw new Error("This source changed. Refresh and review it before creating a personal task.");
    return taskModals().openConvertTask(this, current);
  }

  async linkMention(record) {
    const api = this.writableProvider(), current = api.get("task", record.id);
    if (!current || conflicted(current) || !same(current.heads, record.heads)) throw new Error("This mention changed. Refresh and review it before linking it.");
    const { pickTasks, taskItem } = require("../../orbit-collab-core/pickers");
    const actor = api.getActor(), tasks = this.snapshot().tasks.filter(task => !MENTION_KINDS.includes(task.nativeKind) && !conflicted(task));
    const accessRefusalOf = task => task.source?.path ? noteAccessRefusal(this.app, api, task.source.path, { action: "edit", actor, doc: docPolicyOf(task) }) : null;
    const describe = task => {
      if (!task.source?.personal) return { ...taskItem(task), disabled: true, hint: t("Only tasks in member task notes can link mentions.") };
      if (!canEdit(task, actor)) return { ...taskItem(task), disabled: true, hint: t("You do not have permission to edit this item.") };
      const refused = accessRefusalOf(task);
      return refused ? { ...taskItem(task), disabled: true, hint: refused.text } : taskItem(task);
    };
    pickTasks(this.app, { tasks, title: t("Link to task"), applyLabel: t("Link"), describe, onApply: async id => {
      const live = await this.readyProvider(true), task = live.get("task", id);
      if (!task) throw new Error("Native task not found; refresh the watched folders.");
      if (task.source?.path) await assertNoteAccess(this.app, live, task.source.path, { action: "edit", doc: docPolicyOf(task) });
      await live.workspace.linkMention(record.id, id, task.heads);
    } });
  }

  async openDecision(id, options = {}) {
    const api = this.app.plugins?.plugins?.["orbit-decisions"]?.api;
    if (api?.version === 1 && typeof api.openDecision === "function") return api.openDecision(id, options);
    new (decisionsModule().DecisionSummaryModal)(this, id).open();
  }

  openDiscussion(id, { anchor = null } = {}) {
    const record = this.provider()?.get("task", id);
    if (!record) throw new Error("Task unavailable.");
    const comments = commentsApi(this.app);
    if (typeof comments?.openDiscussion !== "function") throw new Error(t(COMMENTS_MISSING));
    if (!anchor) {
      const find = () => {
        for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
          const card = [...leaf.view.contentEl.querySelectorAll(".orbit-board-row, .orbit-board-card")].find(card => card.dataset.orbitTopicId === id && card.dataset.orbitTopicKind === "task");
          if (card) return card;
        }
        return null;
      };
      if (!find()) return this.openTask(id);
      anchor = find; anchor.ownerDocument = find()?.ownerDocument;
    }
    return comments.openDiscussion({ app: this.app, owner: this, anchor, drafts: this.drafts, topicKind: "task", topicId: id, sourcePath: record.source?.path || record.values.note || "" });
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
    new (taskModals().TaskDetailModal)(this, id, { commentId: options?.commentId }).open();
  }

  async refreshQuietly() {
    const api = this.liveProvider();
    let timer = null;
    const deadline = new Promise(resolve => { timer = setTimeout(resolve, readModel().DATA_WAIT_MS); });
    try { await Promise.race([this.freshProvider(api).catch(() => false), deadline]); }
    finally { clearTimeout(timer); }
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
    this.notifySoon?.cancel();
    void this.logger?.dispose().catch(() => {});
    clearTimeout(this.reviewTimer);
    for (const waiter of [...(this.readyWaiters || [])]) waiter.abort(new Error("Orbit Board was disabled during this action. No new action was started."));
    this.api = undefined;
    this.releaseDrag();
    for (const modal of [...(this.modals || [])]) modal.close();
    this.subscribers?.clear();
    try { require("../../orbit-core/ui/floating").closeOverlays(this); }
    catch (error) { this.logger?.warn?.("board.overlays-close-failed", { error: error instanceof Error ? error.message : String(error) }); }
    releaseKitStyles(this);
  }
}

module.exports = OrbitBoardPlugin;
OrbitBoardPlugin.OrbitBoardView = OrbitBoardView;
