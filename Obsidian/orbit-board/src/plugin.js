"use strict";

const { Plugin, ItemView, Notice, TFile, Component } = require("obsidian");
const kit = require("../../orbit-collab-core/ui-kit");
const { mentions } = require("../../orbit-collab-core/markdown");
const permissions = require("../../orbit-collab-core/permissions");
const { canEdit, PERMISSIONS } = permissions;
const { t, configureI18n, registerCatalogs, language } = require("../../orbit-core/runtime/i18n");
const { releaseKitStyles } = require("../../orbit-core/ui/kit-styles");
const { createLogger } = require("../../orbit-collab-core/diagnostics");
const { frameBatched } = require("../../orbit-collab-core/schedule");
const { PAGE, nextCount, sentinel } = require("../../orbit-collab-core/windowed-list");
const { PRIORITIES } = require("../../orbit-core/collab/core-constants");
const { validLogin } = require("../../orbit-core/runtime/login");
const { safeNotePath } = require("../../orbit-core/storage/vault-paths");
const { LOCAL_CATALOG } = require("./catalog");
registerCatalogs([
  require("../../orbit-core/locales/collab/board"),
  require("../../orbit-core/locales/collab/board-tasks"),
  require("../../orbit-core/locales/collab/board-panels"),
  require("../../orbit-core/locales/collab/board-posts"),
  require("../../orbit-core/locales/collab/board-links"),
  require("../../orbit-core/locales/collab/common"),
  require("../../orbit-core/locales/collab/ui-dialogs"),
  require("../../orbit-core/locales/collab/ui-widgets"),
  require("../../orbit-core/locales/collab/reviews"),
  require("../../orbit-core/locales/collab/discussion"),
  LOCAL_CATALOG,
]);
const {
  VIEW_TYPE, PERMISSION_LABELS, element, select, property, titleCase, conflicted, same, taskTitle, friendly, fieldLabel, fieldValue,
  recordEntries, hierarchy, emptyFilters, memberEntries, assigneesOf, hasOnlyUnregisteredAssignees, matches, compareTasks, between, COMMENTS_MISSING,
  commentsApi, retireComments, followPath, followTasks, MENTION_KINDS, relations, memberIndex,
  MEMBER_ROOT, docPolicyOf, noteAccessRefusal, assertNoteAccess, taskCreateTargetPath,
  taskIndexOf, compileTaskFilter,
} = require("./ui");
const { TaskEditorModal, TaskDetailModal, openConvertTask } = require("./task-modals");
const { tasksPanel } = require("./tasks-panel");
const { mentionsPanel, mentionText } = require("./mentions-panel");
const { decisionsPanel, DecisionSummaryModal, decisionState, decisionRelated, decisionWaits } = require("./decisions-panel");
const { postsPanel, withoutDeletedPages, postRelated } = require("./posts-panel");
const { reviewsPanel, INVOLVED } = require("./reviews-panel");
const { whiteboardPanel } = require("./whiteboard-panel");
const { viewOptions, TABS, teamPrefsFrom } = require("./view-options");
const { reviewState } = require("../../orbit-collab-core/review-state");
const { pickTasks, taskItem } = require("../../orbit-collab-core/pickers");
const { followLayout } = require("../../orbit-collab-core/store-layout");
const { boundDecision, documentArchived, documentLifecycle } = require("../../orbit-core/collab/notification-links");

const DEFAULT_MEMBER = "@me";
const defaultFilters = () => ({ ...emptyFilters(), assignee: DEFAULT_MEMBER });
const TAB_DATA = {
  tasks: ["provider", "workspace", "journal", "moves", "lifecycle", "identity", "layout", "boardLayout", "access"],
  mentions: ["provider", "workspace", "journal", "moves", "lifecycle", "identity", "layout"],
  reviews: ["provider", "reviews", "comments", "identity", "layout"],
  decisions: ["provider", "journal", "lifecycle", "reviews", "identity", "layout"],
  posts: ["provider", "comments", "journal", "workspace", "moves", "lifecycle", "identity", "layout"],
};
let viewSerial = 0;
function teamSettings(app, id) {
  try { const value = app?.plugins?.plugins?.["orbit-sync"]?.api?.teamSettings?.(id); return value && typeof value === "object" ? value : null; }
  catch { return null; }
}

class OrbitBoardView extends ItemView {
  constructor(leaf, plugin) {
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
    this.discussions = new Map(); this.openedPosts = new Set();
    this.memberByTab = new Map(); this.uid = `orbit-board-${++viewSerial}`;
    this.pages = new Map(); this.sentinels = [];
    this.taskLists = new Map(); this.boardLanesByField = new Map(); this.panelLists = new Map();
    this.optimistic = new Map();
  }

  get layout() { return this.opt("layout", "tasks"); }
  set layout(value) { this.setOpt("layout", value, "tasks"); }
  get includeBroadcast() { return this.opt("broadcast", "mentions") === true; }
  set includeBroadcast(value) { this.setOpt("broadcast", Boolean(value), "mentions"); }

  getViewType() { return VIEW_TYPE; }
  getDisplayText() { return t("Orbit Board"); }
  getIcon() { return "kanban-square"; }

  async onOpen() {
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
    this.conflicts = element(root, "section", "orbit-board-conflict-list orbit-ui-banner");
    this.conflicts.dataset.tone = "warning"; this.conflicts.hidden = true;
    this.board = element(root, "div", "orbit-board-columns is-scroll");
    this.board.setAttribute("role", "region");
    this.registerDomEvent(this.board, "compositionend", () => {
      if (this.renderDeferred) setTimeout(() => { if (this.renderDeferred) this.refreshSafely(); }, 60);
    });
    this.unsubscribe = this.plugin.subscribe(() => this.refreshSafely());
    this.renderData();
    if (this.plugin.provider()) await this.plugin.run("Refresh board", async () => { await this.plugin.readyProvider(); this.plugin.notify(); }, null, this);
  }

  applySearch() {
    if (!this.search || this.state.filters.query === this.search.value) return;
    this.state.filters.query = this.search.value; this.renderData();
  }
  setSearch(text) {
    this.state.filters.query = String(text ?? "");
    this.searchControl?.set(this.state.filters.query);
  }

  pageRows(parent, key, items, draw, idOf = item => item.id) {
    let drawn = 0;
    const targets = this.focusTargets || [];
    const wanted = targets.length ? items.findIndex(item => { const id = String(idOf(item) || ""); return id && targets.some(target => target.startsWith(id)); }) : -1;
    const end = sentinel(parent, { root: this.board, more: () => fill(nextCount(drawn, items.length)), label: left => t("Show {count} more", { count: left }) });
    const fill = count => {
      const target = Math.min(items.length, count);
      while (drawn < target) draw(items[drawn++]);
      if (drawn > PAGE) this.pages.set(key, drawn); else this.pages.delete(key);
      end.update(items.length - drawn);
    };
    this.sentinels.push(end);
    fill(Math.max(PAGE, this.pages.get(key) || 0, wanted + 1));
    return { next: () => items[drawn] };
  }

  dropSentinels() {
    for (const end of this.sentinels.splice(0)) end.disconnect();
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
      console.error("orbit-board: render failed", error);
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
    if (!TABS.some(([id]) => id === mode)) return;
    if (mode !== this.mode) { this.memberByTab.set(this.mode, this.state.filters.assignee); this.endVisit(this.mode); }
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
    if (this.cardsOwner) { this.removeChild(this.cardsOwner); this.cardsOwner = null; }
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
    clearTimeout(this.statusTimer); clearTimeout(this.decisionTimer);
    if (this.wb?.pending.size) void this.wbSave();
    clearTimeout(this.wbTimer);
    this.wbDispose?.();
    this.dropSentinels();
    this.disposeCachedPanels();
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
    const filters = mentionMode ? { assignee: member, priority: own.priority || [], query: "" }
      : { assignee: member, status: own.status || [], priority: own.priority || [], label: own.labels || [], project: own.project || [], assignees: own.assignees || [],
        due: own.due || [], cycle: this.state.filters.cycle || "", query: this.state.filters.query };
    const statuses = filters.status || [], tasksMode = mode === "tasks" && display;
    const hideDone = Boolean(tasksMode && !this.opt("showDone", "tasks") && !statuses.includes("done"));
    const hideCanceled = Boolean(tasksMode && !this.opt("showCanceled", "tasks") && !statuses.includes("canceled"));
    const sortBy = mode === "tasks" ? this.state.sortBy : "rank";
    const dir = mode === "tasks" ? this.direction() : "";
    const broadcast = this.includeBroadcast === true;
    const idx = sortBy !== "updated" ? taskIndexOf(snapshot.tasks) : null;
    let cacheKey = "";
    if (idx) {
      cacheKey = JSON.stringify([mode, member, display, sorted, snapshot.actor || "", broadcast, hideDone, hideCanceled, sortBy, dir, sortBy === "title" ? language() : "", filters, query]);
      const cached = idx.visibleCache.get(cacheKey);
      if (cached) return cached.slice();
    }
    const context = { ...relations(snapshot), broadcast };
    const matchFn = compileTaskFilter({ filters }, snapshot.actor, context);
    const list = snapshot.tasks;
    const out = [];
    for (let i = 0; i < list.length; i++) {
      const task = list[i];
      const isMent = task.nativeKind === "mention" || task.nativeKind === "request";
      if (mentionMode ? (!isMent || context.converted.has(task.id)) : isMent) continue;
      if (!task.values.archived && ((hideDone && task.values.status === "done") || (hideCanceled && task.values.status === "canceled"))) continue;
      if (!matchFn(task)) continue;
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
    const query = this.state.filters.query.trim().toLocaleLowerCase();
    const effectiveRevs = revisions ?? (typeof this.plugin.revisions === "function" ? this.plugin.revisions() : null);
    const countRevs = effectiveRevs ? { ...effectiveRevs, boardLayout: undefined } : snapshot?.revision ?? null;
    const postsFilters = this.filtersOf("posts");
    const tabCountInputs = TABS.map(([tab]) => [
      tab,
      this.tabMember(tab),
      tab === "posts" ? postsFilters : this.filtersOf(tab),
      tab === "tasks" ? [Boolean(this.opt("showDone", "tasks")), Boolean(this.opt("showCanceled", "tasks"))]
        : tab === "mentions" ? this.includeBroadcast === true
        : tab === "posts" ? [this.opt("state", "posts"), postsFilters.here?.length ? this.plugin.lastNote || "" : ""]
        : null,
    ]);
    const sharedFilters = {
      status: this.state.filters.status,
      priority: this.state.filters.priority,
      label: this.state.filters.label,
      project: this.state.filters.project,
      cycle: this.state.filters.cycle,
      query: this.state.filters.query,
    };
    const key = JSON.stringify([countRevs, sharedFilters, tabCountInputs, snapshot.actor, snapshot.available, snapshot.tasks?.length || 0, snapshot.decisions?.length || 0]);
    if (key === this.countsKey) return;
    this.countsKey = key;
    const counts = {
      tasks: () => this.visibleTasks(snapshot, "tasks", this.tabMember("tasks"), { sorted: false }).filter(task => !["done", "canceled"].includes(task.values.status) && !task.values.archived).length,
      mentions: () => this.visibleTasks(snapshot, "mentions", this.tabMember("mentions"), { sorted: false }).length,
      reviews: () => this.reviewCount(snapshot),
      decisions: () => {
        const member = this.tabMember("decisions"), context = this.decisionContext(snapshot);
        return snapshot.decisions.filter(record => {
          if (conflicted(record) || record.archived || !this.decisionMatches(record, snapshot, context, member, query)) return false;
          const state = context.states.get(record.id);
          return ["draft", "open"].includes(state.key) || (member === "@me" && decisionWaits(record, snapshot.actor, state, context));
        }).length;
      },
      posts: () => this.postTopics(snapshot, this.tabMember("posts"), this.state.filters.query).filter(topic => topic.comments?.some(comment => !comment.values.deleted)).length,
    };
    for (const [tab] of TABS) {
      let count = 0;
      try { count = snapshot.available ? counts[tab]() : 0; } catch { count = 0; }
      this.tabsControl.setCount(tab, count ? String(count) : "");
    }
  }

  decisionContext(snapshot) {
    const now = Date.now();
    if (this.decisionCache?.snapshot === snapshot && Math.abs(now - this.decisionCache.now) < 1000) return this.decisionCache;
    let ballots = [], team = null;
    try { ballots = this.plugin.provider()?.list("ballot") || []; } catch { ballots = []; }
    try { team = this.plugin.provider()?.team?.() || null; } catch { team = null; }
    const revs = typeof this.plugin.revisions === "function" ? this.plugin.revisions() : null;
    const dataKey = revs
      ? `${revs.provider}:${revs.journal}:${revs.lifecycle}:${revs.reviews}:${snapshot.decisions?.length || 0}:${ballots.length}:${team?.decisionFormat || 1}:${team?.tieBreaker || ""}:${Math.floor(now / 1000)}`
      : null;
    if (dataKey && this.decisionCache?.dataKey === dataKey && this.decisionCache.decisionsRef === snapshot.decisions) {
      return this.decisionCache;
    }
    const ballotsByDecision = new Map();
    for (let i = 0; i < ballots.length; i++) {
      const item = ballots[i];
      const did = item?.values?.decisionId || (typeof item?.id === "string" && item.id.includes("--") ? item.id.slice(0, item.id.indexOf("--")) : "");
      if (!did) continue;
      let list = ballotsByDecision.get(did);
      if (!list) { list = []; ballotsByDecision.set(did, list); }
      list.push(item);
    }
    const name = login => this.memberLabel?.(login) || `@${login}`;
    const states = new Map(snapshot.decisions.map(record => [record.id, decisionState(record, ballots, { team, now, name })]));
    this.decisionCache = { snapshot, dataKey, decisionsRef: snapshot.decisions, ballots, ballotsByDecision, team, now, states, members: snapshot.members || [] };
    return this.decisionCache;
  }

  decisionMatches(record, snapshot, context, member = this.state.filters.assignee, query = this.state.filters.query.trim().toLocaleLowerCase()) {
    if (member === "@me" ? !decisionRelated(record, snapshot.actor, { ...context, state: context.states.get(record.id) }) : !this.memberMatches(record, "decision", snapshot, [], member)) return false;
    const priorities = this.filtersOf("decisions").priority || [];
    if (priorities.length && !priorities.includes(record.values.priority || "none")) return false;
    return !query || [record.values.title, ...(record.values.options || []).map(option => option.label)].some(text => String(text || "").toLocaleLowerCase().includes(query));
  }

  postTopics(snapshot, member, text) {
    const comments = commentsApi(this.app || this.plugin.app);
    if (typeof comments?.topics !== "function") return [];
    const login = member === "@me" ? snapshot.actor : member && !member.startsWith("@") ? member : "";
    const topics = withoutDeletedPages(this.app || this.plugin.app, comments.topics({ member: member === "@unassigned" ? member : "", text }) || []);
    if (!member || member === "@unassigned") return topics;
    if (!login) return [];
    const members = (snapshot.members || []).map(item => ({ id: item.id, label: item.values?.label, aliases: item.values?.aliases || [] }));
    return topics.filter(topic => postRelated(topic, login, comment => this.commentMentions(comment, members)));
  }

  commentMentions(comment, members) {
    const roster = JSON.stringify(members);
    if (this.mentionRoster !== roster || (this.mentionCache?.size || 0) > 2000) { this.mentionRoster = roster; this.mentionCache = new Map(); }
    const text = String(comment.values?.text || "");
    if (!this.mentionCache.has(text)) this.mentionCache.set(text, mentions(text, members));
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
    return [this.mode, this.state, this.selectedViewId, this.device().tabs[this.mode], this.visitOf(this.mode), this.plugin.teamPrefs?.tabs?.[this.mode], this.includeBroadcast,
      this.mode === "posts" && this.filtersOf("posts").here?.length ? this.plugin.lastNote || "" : "", [...this.optimistic], snapshot.actor, snapshot.canWrite, snapshot.available, language()];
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
    if (!header && !body && !layoutOnly) { this.refreshThreads(); return; }
    const tasks = ["tasks", "mentions"].includes(this.mode) ? this.visibleTasks(snapshot) : [];
    if (header) { this.renderHeader(snapshot, tasks, revisions); this.headerKey = headerKey; }
    if (body) {
      if (this.renderBody(snapshot, tasks)) { this.bodyKey = bodyKey; this.layoutKey = layoutKey; }
    } else if (layoutOnly) {
      if (this.wb?.viewport?.isConnected) { void this.wbLoad(); this.layoutKey = layoutKey; }
      else if (this.renderBody(snapshot, tasks)) { this.bodyKey = bodyKey; this.layoutKey = layoutKey; }
    } else {
      this.refreshThreads();
    }
  }

  refreshThreads() {
    const board = this.board;
    if (!board) return;
    for (const entry of this.discussions.values()) {
      for (let p = entry.host; p; p = p.parentNode) {
        if (p === board) { entry.cleanup.refresh?.(); break; }
      }
    }
  }

  renderBody(snapshot, tasks) {
    const mode = this.mode, board = this.board;
    const inside = (node, root) => { for (let p = node; p; p = p.parentNode) if (p === root) return true; return false; };
    if (this.plugin.dragged) return false;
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
      (["mentions", "reviews", "decisions", "posts"].includes(mode) && Boolean(this.panelList?.el?.isConnected && this.panelList.mode === mode))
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
      this.dropSentinels();
      this.taskList = null;
      this.boardLanes = null;
      this.panelList = null;
      if (!this.cardsOwner) { this.cardsOwner = new Component(); this.addChild(this.cardsOwner); }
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
      this.refreshThreads();
      this.focusTargets = [];
    };
    if (!snapshot.available) {
      this.disposeCachedPanels();
      kit.empty(this.board, { icon: "plug-zap", text: t("Enable Orbit Identity and refresh your Git identity to join the workspace.") });
      finish(); return true;
    }
    if (mode === "decisions") this.renderDecisions(snapshot);
    else if (mode === "reviews") this.renderReviews(snapshot);
    else if (mode === "mentions") this.renderMentions(tasks, snapshot);
    else if (mode === "posts") this.renderPosts(snapshot);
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

  memberMatches(record, kind, snapshot, comments = [], filter = this.state.filters.assignee) {
    const member = filter === "@me" ? snapshot.actor : filter;
    if (!filter) return true;
    if (!member) return false;
    const participants = kind === "decision" ? [...(record.values.eligible || []), ...(record.values.editors || [])] : assigneesOf(record);
    if (member === "@unassigned") return !participants.length;
    if (kind === "decision" && !(record.values.eligible || []).length) return true;
    const members = (snapshot.members || []).map(item => ({ id: item.id, label: item.values?.label, aliases: item.values?.aliases || [] }));
    return record.values.owner === member || participants.includes(member) || comments.some(comment =>
      comment.values.owner === member || mentions(comment.values.text || "", members).includes(member));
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

Object.assign(OrbitBoardView.prototype, viewOptions, tasksPanel, mentionsPanel, reviewsPanel, decisionsPanel, postsPanel, whiteboardPanel);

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
const workspaceBlocks = api => quarantined(api) === null && (api?.workspace?.diagnostics || []).length > 0;
const providers = new WeakMap();
let providerSerial = 0;

class OrbitBoardPlugin extends Plugin {
  async onload() {
    this.logger = createLogger(this.app, { plugin: this.manifest?.id || "orbit-board", build: this.manifest?.version });
    configureI18n(() => this.app.plugins?.plugins?.["orbit-identity"]?.settings?.language || "zh-CN");
    permissions.configurePermissions?.({ isAdmin: login => { try { return this.app.plugins?.plugins?.["orbit-identity"]?.api?.isAdmin?.(login) === true; } catch { return false; } } });
    this.active = true;
    this.drafts = new Map();
    this.subscribers = new Set();
    this.modals = new Set();
    this.dragged = null;
    this.serials = { workspace: 0, journal: 0, identity: 0, comments: 0, moves: 0, lifecycle: 0, reviews: 0, layout: 0, boardLayout: 0, access: 0 };
    this.data = null; this.teamPrefs = teamPrefsFrom(null);
    try { if (typeof this.loadData === "function") { this.data = await this.loadData(); this.teamPrefs = teamPrefsFrom(this.data); } } catch {}
    this.prefs = { projectRoot: this.teamPrefs.projectRoot };
    await followLayout(this, () => this.changed("layout"));
    this.registerEvent(this.app.workspace.on("orbit-access:changed", () => this.changed("access")));
    this.registerView(VIEW_TYPE, (leaf) => new OrbitBoardView(leaf, this));
    this.registerEvent(this.app.workspace.on("orbit-collab:changed", () => this.changed("journal")));
    this.registerEvent(this.app.workspace.on("orbit-identity:changed", () => this.changed("identity")));
    this.registerEvent(this.app.workspace.on("orbit-workspace:changed", () => this.changed("workspace")));
    this.registerEvent(this.app.workspace.on("orbit-comments:changed", () => this.changed("comments")));
    this.registerEvent(this.app.workspace.on("orbit-notify:changed", () => {
      for (const leaf of this.app.workspace.getLeavesOfType?.(VIEW_TYPE) || []) leaf.view?.mentionTimesChanged?.();
    }));
    this.registerEvent(this.app.workspace.on("orbit-moves:changed", () => this.changed("moves")));
    this.registerEvent(this.app.workspace.on("orbit-identity:lifecycle", () => this.changed("lifecycle")));
    this.registerEvent(this.app.workspace.on("orbit-reviews:changed", () => this.changed("reviews")));
    this.registerEvent(this.app.workspace.on("orbit-board-layout:changed", () => this.changed("boardLayout")));
    this.reviewSignatures = new Map();
    const cache = this.app.metadataCache, vault = this.app.vault;
    if (typeof cache?.on === "function") this.registerEvent(cache.on("changed", (file, data, metadata) => this.reviewPageChanged(file?.path, metadata?.frontmatter)));
    if (typeof vault?.on === "function") {
      this.registerEvent(vault.on("delete", file => this.reviewPageChanged(file?.path, null)));
      this.registerEvent(vault.on("rename", (file, previous) => { this.reviewPageChanged(previous, null); this.reviewPageChanged(file?.path, cache?.getFileCache?.(file)?.frontmatter); }));
    }
    this.registerEvent(this.app.workspace.on("orbit-comments:ready", () => this.commentsChanged(false)));
    this.registerEvent(this.app.workspace.on("orbit-comments:unload", () => this.commentsChanged(true)));
    this.lastNote = this.app.workspace.getActiveFile?.()?.path || "";
    this.registerEvent(this.app.workspace.on("file-open", file => {
      if (!file || file.extension?.toLowerCase?.() !== "md" || file.path === this.lastNote) return;
      this.lastNote = file.path;
      for (const leaf of this.app.workspace.getLeavesOfType?.(VIEW_TYPE) || []) if (leaf.view?.mode === "posts" && leaf.view.filtersOf?.("posts").here?.length) leaf.view.refreshSafely?.();
    }));
    this.registerObsidianProtocolHandler("orbit-board", params => { void this.run(params.task ? "Open task" : params.review ? "Open reviews" : "Open personal board", async () => {
      if (params.vault && params.vault !== this.app.vault.getName()) throw new Error("This board link belongs to a different vault.");
      if (params.task) { await this.openBoard(); await this.openTask(params.task); return; }
      if (params.review) { await this.openReviews(params.review); return; }
      const panel = params.panel || "tasks";
      if (!TABS.some(([id]) => id === panel)) throw new Error("This board link names an unknown list.");
      if (params.member) await this.openForMember(params.member, panel);
      else (await this.openBoard())?.selectTab(panel);
    }); });
    this.addRibbonIcon("kanban-square", t("Open Orbit Board"), () => { void this.run("Open board", () => this.openBoard()); });
    this.addCommand({ id: "open-board", name: t("Open board"), callback: () => { void this.run("Open board", () => this.openBoard()); } });
    this.addCommand({ id: "new-task", name: t("New task"), callback: () => { void this.run("New task", async () => { await this.readyProvider(true); new TaskEditorModal(this).open(); }); } });
    this.addCommand({ id: "refresh-board", name: t("Refresh shared tasks"), callback: () => { void this.run("Refresh shared tasks", async () => { await this.readyProvider(); this.notify(); }); } });
    this.api = { version: 1, openTask: (id, options) => this.run("Open task", () => this.openTask(id, options)),
      openThread: options => this.run("Open discussion", () => this.openThread(options)),
      openForMember: (member, panel) => this.openForMember(member, panel),
      openDiscussion: (id, options) => this.openDiscussion(id, options),
      openPosts: async ({ member, text = "" } = {}) => {
        const view = await this.openBoard();
        if (view) { view.setSearch(text); view.selectTab("posts", member ?? (text ? "" : undefined)); }
      },
      openReviews: path => this.openReviews(path),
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
    this.data = data; this.teamPrefs = teamPrefsFrom(data); this.prefs = { projectRoot: this.teamPrefs.projectRoot };
    for (const leaf of this.app.workspace.getLeavesOfType?.(VIEW_TYPE) || []) {
      try { leaf.view?.invalidate?.(); leaf.view?.refreshSafely?.(true); } catch (error) { console.error("orbit-board: could not apply view options", error); }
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

  canWrite() {
    const api = this.provider();
    if (!api) return false;
    try { return Boolean(api.getActor()) && api.errors().length === 0 && !workspaceBlocks(api); } catch { return false; }
  }

  changed(source) {
    if (this.serials && source in this.serials) this.serials[source]++;
    this.notify();
  }

  revisions() {
    const api = this.provider(), serials = this.serials || {}, revisions = { ...serials };
    if (api && !providers.has(api)) providers.set(api, ++providerSerial);
    revisions.provider = api ? providers.get(api) : 0;
    try { if (Number.isFinite(api?.workspace?.revision)) revisions.workspace = `r${api.workspace.revision}`; } catch {}
    try { if (typeof api?.journalRevision === "function") revisions.journal = `r${api.journalRevision()}`; } catch {}
    return revisions;
  }

  snapshot() {
    const api = this.provider();
    let key = null;
    try { key = api ? JSON.stringify([this.revisions(), api.getActor()]) : null; } catch { key = null; }
    if (key && this.snapshotCache?.key === key) return this.snapshotCache.value;
    const value = this.readSnapshot(api);
    this.snapshotCache = key && value.available ? { key, value } : null;
    return value;
  }

  readSnapshot(api) {
    const empty = { available: false, actor: null, canWrite: false, tasks: [], members: [], views: [], decisions: [], comments: [], errors: [], quarantined: [] };
    if (!api) return { ...empty, reason: "Orbit Identity v1 is unavailable. Enable or update Orbit Identity in Settings → Community plugins, then Refresh." };
    try {
      const actor = api.getActor(), journal = api.errors(), blocked = workspaceBlocks(api);
      const errors = [...journal, ...(api.workspace?.diagnostics || [])];
      return {
        available: true, actor, canWrite: Boolean(actor) && journal.length === 0 && !blocked, quarantined: quarantined(api) || [],
        tasks: followTasks(api, api.list("task")), members: api.getMembers ? api.getMembers().map(member => ({ id: member.id, values: { label: member.label, aliases: member.aliases || [] }, conflicts: {} })) : api.list("member"), views: api.list("view"), decisions: this.liveDecisions(api.list("decision")), comments: api.list("comment"), errors,
        reason: journal.length || blocked ? "Journal diagnostics block all writes. Fix the original sync/corruption issue without deleting history, then Refresh. See diagnostics below."
          : !actor ? "Read-only: configure a GitHub noreply Git identity for this vault, refresh it in Orbit Identity, then Refresh this board." : "",
      };
    } catch (error) {
      return { ...empty, reason: "Orbit Identity could not read the journal. Refresh identity and retry.", errors: [error instanceof Error ? error.message : "Unknown error"] };
    }
  }

  liveDecisions(records) {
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

  async readyProvider(write = false) {
    if (!this.active) throw new Error("Orbit Board is no longer active. Re-enable it before retrying.");
    const api = this.provider();
    if (!api) throw new Error("Enable Orbit Identity v1 in Settings → Community plugins, then retry.");
    await api.refresh();
    if (!this.active) throw new Error("Orbit Board was disabled during this action. No new action was started.");
    if (this.provider() !== api) throw new Error("Orbit Identity reloaded during this action. Retry with the current provider.");
    if (write && !api.getActor()) throw new Error("Configure your vault's GitHub noreply Git identity and refresh it in Orbit Identity first.");
    if (write && (api.errors().length || workspaceBlocks(api))) throw new Error("Journal errors block writes. Repair the original sync/corruption issue and refresh first.");
    return api;
  }

  commentsChanged(unloading) {
    if (unloading) retireComments(this.app);
    for (const leaf of this.app.workspace.getLeavesOfType?.(VIEW_TYPE) || []) { leaf.view?.disposeDiscussions?.(); leaf.view?.invalidate?.(); }
    this.changed("comments");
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
      try { callback(); } catch (error) { console.error("orbit-board: subscriber failed", error); this.logger?.error("board.render-failed", error); }
    }
    span?.end();
  }

  async run(label, action, control, view = null) {
    if (control?.dataset.busy === "true") return false;
    const disabled = control?.disabled, target = view || statusView(this, control);
    target?.showStatus("");
    if (control) { control.disabled = true; control.dataset.busy = "true"; control.setAttribute("aria-busy", "true"); }
    try {
      await action();
      return true;
    } catch (error) {
      const source = error instanceof Error ? error.message : "The action could not be completed.";
      const message = t(source);
      const localized = message !== source || /[㐀-鿿]/u.test(message) || this.app.plugins?.plugins?.["orbit-identity"]?.settings?.language === "en";
      const text = t("{field}: {value}", { field: t(label), value: friendly(localized ? message : t("The action could not be completed. Review the current item and diagnostics before retrying; your input is kept.")) });
      if (target) { target.showStatus(text); target.refreshSafely?.(true); } else new Notice(text);
      return false;
    } finally {
      if (control) { control.disabled = disabled; delete control.dataset.busy; control.removeAttribute("aria-busy"); }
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

  documentControls(parent, record, { compact = false } = {}) {
    const api = this.provider();
    if (!record.source || record.source.managed || typeof api?.workspace?.updateDocument !== "function") return null;
    const section = element(parent, compact ? "div" : "details", `orbit-board-document-controls${compact ? " is-compact" : ""}`);
    if (!compact) element(section, "summary", "orbit-board-help", "Source document properties");
    element(section, "p", "orbit-board-help", "These properties apply to the whole source document. Contributors are separate from ownership; only the explicit owner can change permissions.");
    for (const [field, entries] of [["priority", PRIORITIES.map(id => [id, titleCase(id)])], ["permission", PERMISSIONS.map(id => [id, PERMISSION_LABELS[id]])]]) {
      const control = select(property(section, fieldLabel(field)), entries, record.values[field] || (field === "priority" ? "none" : "team"));
      const policy = item => (permissions.canChangePolicy || ((value, actor) => canEdit(value, actor) && (value.values || value).owner === actor))(item, api.getActor());
      const accessRefusal = record.source?.path ? noteAccessRefusal(this.app, api, record.source.path, { action: "edit", actor: api.getActor(), doc: docPolicyOf(record) }) : null;
      control.disabled = !this.canWrite() || !canEdit(record, api.getActor()) || Boolean(accessRefusal) || (field === "permission" && !policy(record));
      if (accessRefusal) control.title = accessRefusal.text;
      control.addEventListener("change", () => { void this.run("Update document properties", async () => {
        const value = control.value, live = await this.readyProvider(true), current = live.get("task", record.id);
        if (!current || !canEdit(current, live.getActor()) || (field === "permission" && !policy(current))) throw new Error("Only the explicit owner can change document permissions.");
        const targetPath = current.source?.path || record.source?.path;
        if (targetPath) await assertNoteAccess(this.app, live, targetPath, { action: "edit", doc: docPolicyOf(current) });
        if (typeof live.workspace.updateDocument !== "function") throw new Error("Update and enable Orbit Identity first.");
        await live.workspace.updateDocument(targetPath, { [field]: value }, record.source.documentHash);
      }, control); });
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
    try { signature = frontmatter ? JSON.stringify(reviewState(frontmatter) || "") : ""; } catch { signature = ""; }
    if ((this.reviewSignatures.get(path) || "") === signature || (!signature && !this.reviewSignatures.has(path))) return;
    if (signature) this.reviewSignatures.set(path, signature); else this.reviewSignatures.delete(path);
    clearTimeout(this.reviewTimer);
    this.reviewTimer = setTimeout(() => { if (this.active) this.notify(); }, 200);
  }

  async openForMember(member, panel = "tasks") {
    member = this.canonicalMember(member);
    if (!TABS.some(([id]) => id === panel)) throw new Error("This board link names an unknown list.");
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
    const api = await this.readyProvider(true), current = api.get("task", record.id);
    if (!current || conflicted(current) || !same(current.heads, record.heads)) throw new Error("This source changed. Refresh and review it before creating a personal task.");
    return openConvertTask(this, current);
  }

  async linkMention(record) {
    const api = await this.readyProvider(true), current = api.get("task", record.id);
    if (!current || conflicted(current) || !same(current.heads, record.heads)) throw new Error("This mention changed. Refresh and review it before linking it.");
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
    new DecisionSummaryModal(this, id).open();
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

  async openTask(id, options = {}) {
    const api = await this.readyProvider();
    const known = typeof id === "string" && ((typeof api.workspace?.has === "function" && api.workspace.has(id)) || Boolean(api.get("task", id)));
    if (!known) throw new Error("Task not found in the current shared journal. Refresh and review the source.");
    new TaskDetailModal(this, id, { commentId: options?.commentId }).open();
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
    this.api = undefined;
    this.dragged = null;
    for (const modal of [...(this.modals || [])]) modal.close();
    this.subscribers?.clear();
    releaseKitStyles(this);
  }
}

module.exports = OrbitBoardPlugin;
