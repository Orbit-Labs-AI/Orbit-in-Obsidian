"use strict";

const { ItemView } = require("obsidian");
const { t, language } = require("../../orbit-core/runtime/i18n");

const { invoke, readText, DATA_WAIT_MS } = require("./read-model");
const { viewOptions, tabIds, isTab } = require("./view-options");
const ui = () => require("./ui");
const { VIEW_TYPE, pluginApi } = ui();
const kitMod = () => require("../../orbit-collab-core/ui-kit");
const notifySections = () => require("../../orbit-collab-core/notify-sections");

const SECTION_TIPS = Object.freeze({
  tasks: "{count} task to-dos wait for you in Orbit Notify",
  decisions: "{count} decision to-dos wait for you in Orbit Notify",
  reviews: "{count} review to-dos wait for you in Orbit Notify",
  mentions: "{count} unread mentions in Orbit Notify",
  discussions: "{count} unread discussion updates in Orbit Notify",
  notices: "{count} unread notices in Orbit Notify",
});

const DEFAULT_MEMBER = "@me";
const NOTIFY_PANES = Object.freeze({ tasks: "tasks", decisions: "decisions", reviews: "reviews", mentions: "mentions", posts: "discussions" });
const TAB_DATA = {
  tasks: ["provider", "taskRecords", "memberRecords", "decisionRecords", "commentRecords", "moves", "lifecycle", "identity", "layout", "boardLayout", "access"],
  mentions: ["provider", "taskRecords", "memberRecords", "commentRecords", "moves", "lifecycle", "identity", "layout", "access"],
  reviews: ["provider", "reviews", "comments", "identity", "layout"],
  decisions: ["provider", "decisionRecords", "ballotRecords", "memberRecords", "lifecycle", "reviews", "identity", "layout"],
  posts: ["provider", "comments", "decisionRecords", "journal", "workspace", "moves", "lifecycle", "identity", "layout"],
  notices: ["provider", "identity", "notices"],
};
const PANEL_RENDERERS = { decisions: "renderDecisions", reviews: "renderReviews", mentions: "renderMentions", posts: "renderPosts", notices: "renderNotices" };

let viewSerial = 0;
let panelsInstalled = false;

const defaultFilters = () => ({ ...ui().emptyFilters(), assignee: DEFAULT_MEMBER });

const inside = (node, root) => { for (let p = node; p; p = p.parentNode) if (p === root) return true; return false; };
const topicKindOf = topic => topic.topicKind || (["decision", "document"].includes(topic.kind) ? topic.kind : "task");
const notifyCountsOf = app => {
  const api = pluginApi(app, "orbit-notify");
  try { return api?.version === 1 && typeof api.sections === "function" ? api.sections() : null; } catch { return null; }
};

function installPanels() {
  if (panelsInstalled) return;
  panelsInstalled = true;
  Object.assign(
    OrbitBoardView.prototype,
    viewOptions,
    require("./tasks-panel").tasksPanel,
    require("./mentions-panel").mentionsPanel,
    require("./reviews-panel").reviewsPanel,
    require("./decisions-panel").decisionsPanel,
    require("./posts-panel").postsPanel,
    require("./notices-panel").noticesPanel,
    require("./whiteboard-panel").whiteboardPanel,
  );
}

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
    if (shown?.kind === kind && shown.id === id) {
      const own = this.detailState();
      options = { ...own, ...options, editDraft: own.editDraft || options.editDraft };
      this.closeDetail();
    } else this.leaveDetail();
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
        const pane = entry.pane = new (require("./task-detail").TaskDetailPane)(this.plugin, id, host, { embedded: true, commentId: options?.commentId, pickerDrafts: options?.pickerDrafts });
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
          const reopen = editDraft => this.plugin.active && this.plugin.openDecision(id, { inBoard: true, editDraft });
          Object.assign(entry, { editDraft: () => mounted?.editDraft?.(), leave: () => mounted?.leave?.({ target: this.contentEl, reopen }) });
          entry.cleanup = typeof mounted === "function" ? mounted : () => mounted?.destroy?.();
        } else {
          const host = createDetailHost(this.plugin, body, { ...hostOpts, title: "Linked decision" });
          entry.cleanup = () => host.dispose();
          const stopSummary = require("./decision-summary").mountDecisionSummary(host, this.plugin, app, id, { embedded: true });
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
    void this.activeDetail?.leave?.();
    this.closeDetail();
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
        deadlineMs: DATA_WAIT_MS,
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
    this.leaveDetail();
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
    const mentionText = mentionMode ? require("./mentions-panel").mentionText : null;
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
        const { decisionWaits } = require("./decision-state");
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

  renderPeople(parent, logins, snapshot, { max = 3, waiting = [] } = {}) {
    const { memberIndex, memberLabelMap, friendly, WAITS_FOR_OWNER } = ui(), kit = kitMod();
    const members = memberIndex(snapshot), people = [...logins, ...waiting];
    const known = people.filter(id => members.has(id));
    const others = people.filter(id => id && !members.has(id));
    const api = this.plugin.provider();
    const renderPerson = (to, login) => {
      const node = api?.renderPerson?.(to, login);
      if (!node || !waiting.includes(login)) return;
      node.classList.add("is-waiting");
      node.title = t("{field}: {value}", { field: memberLabelMap(snapshot).get(login) || login, value: t(WAITS_FOR_OWNER) });
      node.setAttribute("aria-label", node.title);
    };
    const stack = kit.avatarStack(parent, known, { max, renderPerson });
    if (others.length) {
      const note = kit.el(stack, "span", "orbit-ui-avatars-more", t("{count} unregistered", { count: others.length }));
      note.title = t("Source references, not members: {members}", { members: others.map(id => `@${friendly(id)}`).join(", ") });
    }
    return stack;
  }
}

module.exports = { OrbitBoardView };
