"use strict";

const { Plugin, ItemView, Notice, TFile, Component, setIcon } = require("obsidian");
const { registerBoardBase } = require("../../orbit-collab-core/bases-view");
const { mentions } = require("../../orbit-collab-core/markdown");
const { canEdit, PERMISSIONS } = require("../../orbit-collab-core/permissions");
const { t, configureI18n } = require("../../orbit-collab-core/i18n");
const { STATUSES, PRIORITIES, safeNotePath, validLogin } = require("./core");
// Some of these names are used only by the test suffixes appended to this file; keep them in scope.
const {
  VIEW_TYPE, PERMISSION_LABELS, FILTER_FIELDS, element, button, asyncButton, iconButton, input, options, select, property, titleCase,
  conflicted, same, display, taskTitle, friendly, fieldLabel, fieldValue, recordEntries, hierarchy, emptyFilters, memberEntries, assigneesOf,
  hasOnlyUnregisteredAssignees, matches, compareTasks, between, COMMENTS_MISSING, commentsApi, retireComments,
} = require("./ui");
const { SaveViewModal, ScopeModal } = require("./modals");
const { TaskEditorModal, TaskDetailModal } = require("./task-modals");
const { tasksPanel } = require("./tasks-panel");
const { mentionsPanel, MENTION_KINDS, mentionText } = require("./mentions-panel");
const { decisionsPanel, DecisionSummaryModal } = require("./decisions-panel");
const { postsPanel } = require("./posts-panel");

const TABS = [["tasks", "Tasks"], ["mentions", "Mentions & requests"], ["decisions", "Decisions"], ["posts", "Posts"]];
// Mentions and Posts start on the current member; Tasks and Decisions start on All.
const ACTOR_TABS = ["mentions", "posts"];
let viewSerial = 0;

class OrbitBoardView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    this.app = plugin.app || this.app;
    this.plugin.drafts ||= new Map();
    this.state = { filters: emptyFilters(), groupBy: "status", sortBy: "rank", includeArchived: false };
    this.selectedViewId = "";
    this.layout = "list"; this.mode = "tasks"; this.folded = new Map();
    this.discussions = new Map(); this.openedPosts = new Set();
    this.memberByTab = new Map(); this.uid = `orbit-board-${++viewSerial}`;
  }

  getViewType() { return VIEW_TYPE; }
  getDisplayText() { return t("Orbit Board"); }
  getIcon() { return "kanban-square"; }

  async onOpen() {
    this.contentEl.replaceChildren();
    this.contentEl.classList.add("orbit-board");
    const header = element(this.contentEl, "header", "orbit-board-header");
    const heading = element(header, "div");
    element(heading, "h2", "", "Workspace");

    const actions = element(header, "div", "orbit-board-actions");
    iconButton(this.plugin, actions, "refresh-cw", "Refresh watched folders", async () => { const api = await this.plugin.readyProvider(); await api.workspace?.scan(); this.plugin.notify(); });
    iconButton(this.plugin, actions, "rows-3", "Switch list / board layout", () => { this.layout = this.layout === "list" ? "board" : "list"; this.renderData(); });
    iconButton(this.plugin, actions, "table-2", "Open task Bases", async () => { const api = this.plugin.provider(); await api.workspace.ensureStore(); await this.app.workspace.openLinkText("Agent/collaboration/tasks.base", "", false); });
    iconButton(this.plugin, actions, "layout-dashboard", "Export visible items to a new Canvas snapshot", async () => {
      if (!["tasks", "mentions"].includes(this.mode)) throw new Error("Use Tasks or Mentions & requests for Canvas export; open decisions through their Markdown references.");
      const ids = this.visibleTasks(this.plugin.snapshot()).map(record => record.id);
      const api = await this.plugin.readyProvider(true);
      const result = await api.workspace.exportCanvas(ids, { title: t(this.mode === "mentions" ? "Orbit mentions & requests" : "Orbit tasks") });
      const file = this.app.vault.getAbstractFileByPath(result.path);
      if (file) await this.app.workspace.getLeaf("tab").openFile(file);
    });
    iconButton(this.plugin, actions, "folder-search", "Configure watched folders", () => new ScopeModal(this.plugin).open());
    this.newTask = iconButton(this.plugin, actions, "plus", "New task", () => new TaskEditorModal(this.plugin).open());
    this.newTask.classList.add("mod-cta");
    // Errors from explicit Board actions appear here instead of a corner toast.
    this.statusLine = element(this.contentEl, "div", "orbit-board-status");
    this.statusLine.setAttribute("role", "alert"); this.statusLine.hidden = true;
    this.statusText = element(this.statusLine, "span", "orbit-board-status-text");
    iconButton(this.plugin, this.statusLine, "x", "Dismiss", () => this.showStatus(""));
    this.banner = element(this.contentEl, "div", "orbit-board-banner");
    this.banner.setAttribute("role", "status");
    this.diagnostics = element(this.contentEl, "details", "orbit-board-diagnostics");
    element(this.diagnostics, "summary", "", "Diagnostics · originals are never changed by the board");
    this.diagnosticBody = element(this.diagnostics, "pre", "orbit-board-plain");
    // Containers are named through hidden labels: Obsidian shows aria-label as a hover tooltip.
    const sectionBar = element(this.contentEl, "div", "orbit-board-sectionbar");
    const listsLabel = element(sectionBar, "span", "orbit-board-sr-only", "Workspace lists"); listsLabel.id = `${this.uid}-lists`;
    const tabs = element(sectionBar, "nav", "orbit-board-tabs"); tabs.setAttribute("aria-labelledby", listsLabel.id);
    this.tabs = new Map();
    for (const [id, label] of TABS) {
      const tab = button(tabs, label, () => this.selectTab(id)); tab.id = `${this.uid}-tab-${id}`; this.tabs.set(id, tab);
    }
    this.search = input(sectionBar, "search");
    this.search.className = "orbit-board-search";
    this.search.setAttribute("aria-label", t("Search workspace items"));
    this.search.addEventListener("input", () => { this.state.filters.query = this.search.value; this.renderData(); });
    const quickbar = element(this.contentEl, "div", "orbit-board-quickbar");
    const membersLabel = element(quickbar, "span", "orbit-board-sr-only", "Filter by member"); membersLabel.id = `${this.uid}-members`;
    this.memberBar = element(quickbar, "div", "orbit-board-memberbar");
    this.memberBar.setAttribute("role", "group"); this.memberBar.setAttribute("aria-labelledby", membersLabel.id);
    this.myTasks = button(quickbar, "My tasks", () => {
      this.state.filters.assignee = this.state.filters.assignee === "@me" ? "" : "@me";
      this.renderData();
    }, "orbit-board-filter-chip orbit-board-mine");
    this.progress = element(quickbar, "div", "orbit-board-progress");
    this.progressBar = element(this.progress, "progress");
    this.progressText = element(this.progress, "span", "orbit-board-help"); this.progressText.id = `${this.uid}-progress`;
    this.progressBar.setAttribute("aria-labelledby", this.progressText.id);
    const filters = element(quickbar, "details", "orbit-board-secondary");
    const filterToggle = element(filters, "summary", "orbit-board-filter-toggle");
    const filterIcon = element(filterToggle, "span", "orbit-board-filter-icon"); setIcon?.(filterIcon, "list-filter");
    element(filterToggle, "span", "", "Filters");
    this.filterCount = element(filterToggle, "span", "orbit-board-filter-count");
    filterToggle.title = t("Filters, grouping and saved views");
    const secondary = element(filters, "div", "orbit-board-filter-panel");
    filters.addEventListener("keydown", event => {
      if (event.key === "Escape") { filters.open = false; filterToggle.focus(); event.stopPropagation(); }
    });
    this.registerDomEvent(this.contentEl.ownerDocument, "pointerdown", event => {
      if (filters.open && !filters.contains(event.target)) filters.open = false;
    });
    this.group = select(property(secondary, "Group by"), [["status", "Status"], ["assignee", "Assignee"]], this.state.groupBy);
    this.group.addEventListener("change", () => { this.state.groupBy = this.group.value; this.renderData(); });
    this.sort = select(property(secondary, "Sort"), [["rank", "Manual rank"], ["priority", "Priority"], ["due", "Due date"]], this.state.sortBy);
    this.sort.addEventListener("change", () => { this.state.sortBy = this.sort.value; this.renderData(); });
    const filterBar = element(secondary, "div", "orbit-board-filters");
    this.filters = {};
    for (const field of FILTER_FIELDS.filter((key) => key !== "query")) {
      const control = select(property(filterBar, field === "assignee" ? "Member" : titleCase(field)), [["", "All"]], "");
      control.addEventListener("change", () => { this.state.filters[field] = control.value; this.renderData(); });
      control.addEventListener("blur", () => this.renderData());
      this.filters[field] = control;
    }
    const viewBar = element(secondary, "div", "orbit-board-viewbar");
    this.saved = select(property(viewBar, "Shared view"), [["", "Unsaved view"]], "");
    this.saved.addEventListener("change", () => {
      this.selectedViewId = this.saved.value;
      const record = this.plugin.snapshot().views.find((view) => view.id === this.selectedViewId);
      if (record && !conflicted(record)) {
        this.state.filters = { ...emptyFilters(), ...record.values.filters };
        this.state.groupBy = record.values.groupBy;
        this.state.sortBy = record.values.sortBy;
        this.search.value = this.state.filters.query;
        this.group.value = this.state.groupBy;
        this.sort.value = this.state.sortBy;
      }
      this.renderData();
    });
    this.saved.addEventListener("blur", () => this.renderData());
    this.saveView = asyncButton(this.plugin, viewBar, "Save view…", () => new SaveViewModal(this.plugin, this).open());
    this.viewState = element(viewBar, "span", "orbit-board-help");
    this.archived = input(property(viewBar, "Include archived"), "checkbox", false);
    this.archived.addEventListener("change", () => { this.state.includeArchived = this.archived.checked; this.renderData(); });
    button(viewBar, "Reset filters", () => {
      this.state.filters = emptyFilters();
      this.state.includeArchived = false;
      this.archived.checked = false;
      this.selectedViewId = "";
      this.search.value = "";
      this.renderData();
    });
    this.conflicts = element(this.contentEl, "section", "orbit-board-conflict-list");
    this.board = element(this.contentEl, "div", "orbit-board-columns");
    this.board.setAttribute("role", "region");
    this.registerDomEvent(this.board, "compositionend", () => {
      if (this.renderDeferred) setTimeout(() => { if (this.renderDeferred) this.refreshSafely(); }, 60);
    });
    this.unsubscribe = this.plugin.subscribe(() => this.refreshSafely());
    this.renderData();
    if (this.plugin.provider()) await this.plugin.run("Refresh board", async () => { await this.plugin.readyProvider(); this.plugin.notify(); }, null, this);
  }

  // Background refreshes never raise toasts; a render failure stays visible in the status line.
  refreshSafely() {
    try {
      this.renderData();
      if (this.renderFailed) { this.renderFailed = false; this.showStatus(""); }
    } catch (error) {
      this.renderFailed = true;
      console.error("orbit-board: render failed", error);
      this.showStatus(t("Unable to render shared records. Refresh the board and review diagnostics."));
    }
  }

  showStatus(message) {
    if (!this.statusLine) return;
    this.statusText.textContent = message || "";
    this.statusLine.hidden = !message;
  }

  // Each tab keeps its own member filter; the active one lives in state.filters.assignee for every panel.
  selectTab(mode, member, reset = false) {
    if (!TABS.some(([id]) => id === mode)) return;
    if (mode !== this.mode) this.memberByTab.set(this.mode, this.state.filters.assignee);
    this.mode = mode;
    if (reset) { this.state.filters = emptyFilters(); if (this.search) this.search.value = ""; }
    this.state.filters.assignee = member ?? (this.memberByTab.has(mode) ? this.memberByTab.get(mode)
      : ACTOR_TABS.includes(mode) && this.plugin.snapshot().actor ? "@me" : "");
    this.memberByTab.set(mode, this.state.filters.assignee);
    this.renderData();
  }

  onClose() {
    this.unsubscribe?.();
    this.disposeDiscussions();
    if (this.cardsOwner) this.removeChild(this.cardsOwner);
    this.contentEl.replaceChildren();
  }

  // Each thread belongs to the Comments instance that rendered it; drafts stay in the plugin's Maps.
  disposeDiscussions() {
    for (const entry of this.discussions.values()) entry.cleanup();
    this.discussions.clear(); this.renderDeferred = false;
  }

  discussion(parent, record, topicKind, slot = "", actions) {
    parent.dataset.orbitTopicId = record.id; parent.dataset.orbitTopicKind = topicKind;
    // Orbit Comments renders the thread. Without it cards and rows have no comment control; an unused entry is disposed.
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
    // Older discussion modules float beside an anchor; the inline composer needs none.
    entry.cleanup.panel?.setAnchor?.(parent);
    if (actions && entry.cleanup.toggle) {
      actions.appendChild(entry.cleanup.toggle);
      entry.cleanup.toggle.dataset.focusKey = `${key}-comment`;
      entry.host.classList.add("has-external-toggle");
    }
    entry.used = true;
  }

  visibleTasks(snapshot) {
    const mentionMode = this.mode === "mentions", query = this.state.filters.query.trim().toLocaleLowerCase();
    // Mentions search their complete source block and document/heading context, not only the first line.
    const state = mentionMode && query ? { ...this.state, filters: { ...this.state.filters, query: "" } } : this.state;
    return snapshot.tasks.filter(task => (mentionMode ? MENTION_KINDS.includes(task.nativeKind) : !MENTION_KINDS.includes(task.nativeKind))
      && matches(task, state, snapshot.actor) && (state === this.state || mentionText(task).includes(query))).sort(compareTasks(this.state.sortBy));
  }

  renderData() {
    const snapshot = this.plugin.snapshot();
    const tasks = this.visibleTasks(snapshot);
    this.search.placeholder = t(this.mode === "decisions" ? "Search decisions…" : this.mode === "mentions" ? "Search mentions…" : this.mode === "posts" ? "Search discussions…" : "Search tasks…");
    for (const [id, tab] of this.tabs) tab.setAttribute("aria-current", String(this.mode === id));
    this.board.setAttribute("aria-labelledby", this.tabs.get(this.mode)?.id || "");
    const memberFocus = this.memberBar.contains(this.contentEl.ownerDocument.activeElement) ? this.contentEl.ownerDocument.activeElement.dataset.member : null;
    this.memberBar.replaceChildren();
    const all = button(this.memberBar, "All", () => { this.state.filters.assignee = ""; this.renderData(); }, "orbit-board-filter-chip");
    all.dataset.member = "@all";
    all.classList.toggle("is-selected", !this.state.filters.assignee);
    all.setAttribute("aria-pressed", String(!this.state.filters.assignee));
    if (memberFocus === "@all") all.focus({ preventScroll: true });
    for (const [id] of memberEntries(snapshot)) {
      const avatar = this.plugin.provider()?.renderPerson?.(this.memberBar, id, { onClick: () => { this.state.filters.assignee = this.state.filters.assignee === id ? "" : id; this.renderData(); } });
      if (avatar) {
        avatar.dataset.member = id;
        avatar.classList.toggle("is-selected", this.state.filters.assignee === id);
        avatar.setAttribute("aria-pressed", String(this.state.filters.assignee === id));
        if (memberFocus === id) avatar.focus({ preventScroll: true });
      }
    }
    const workload = tasks.filter(task => !MENTION_KINDS.includes(task.nativeKind) && !["backlog", "canceled"].includes(task.values.status));
    const done = workload.filter(task => task.values.status === "done").length;
    this.progressBar.max = workload.length || 1; this.progressBar.value = done;
    this.progressText.textContent = t("{done} / {count} complete", { done, count: workload.length });
    this.progress.hidden = this.mode !== "tasks";
    this.group.parentNode.hidden = this.sort.parentNode.hidden = this.mode !== "tasks";
    const hiddenFilter = field => field !== "assignee" && (this.mode === "posts" || this.mode === "decisions" && field !== "priority");
    for (const [field, control] of Object.entries(this.filters)) control.parentNode.hidden = hiddenFilter(field);
    const activeFilters = Object.keys(this.filters).filter(field => field !== "assignee" && !hiddenFilter(field) && this.state.filters[field]).length + (this.state.includeArchived ? 1 : 0);
    this.filterCount.textContent = activeFilters ? String(activeFilters) : ""; this.filterCount.hidden = !activeFilters;
    this.newTask.disabled = !snapshot.canWrite;
    this.saveView.disabled = !snapshot.canWrite;
    this.banner.hidden = snapshot.canWrite;
    this.banner.textContent = t(snapshot.reason);
    this.diagnostics.hidden = snapshot.errors.length === 0;
    this.diagnosticBody.textContent = friendly(display(snapshot.errors));
    this.myTasks.textContent = t(this.mode === "tasks" ? "My tasks" : "Related to me");
    this.myTasks.setAttribute("aria-pressed", String(this.state.filters.assignee === "@me"));
    const filterOptions = {
      assignee: [["", "All members"], ["@me", "Me"], ["@unassigned", "Unassigned"], ...memberEntries(snapshot)],
      status: [["", "All statuses"], ...STATUSES.map((id) => [id, titleCase(id)])],
      priority: [["", "All priorities"], ...PRIORITIES.map((id) => [id, titleCase(id)])],
    };
    for (const field of ["label", "project", "cycle"]) {
      const values = [...new Set(snapshot.tasks.filter((task) => !conflicted(task)).flatMap((task) => field === "label" ? task.values.labels || [] : [task.values[field]]).filter(Boolean))].sort();
      filterOptions[field] = [["", t({ label: "All labels", project: "All projects", cycle: "All cycles" }[field])], ...values.map((value) => [value, friendly(value)])];
    }
    for (const [field, control] of Object.entries(this.filters)) options(control, filterOptions[field], this.state.filters[field], true);
    options(this.saved, [["", "Unsaved view"], ...snapshot.views.map((view) => [view.id, `${friendly(view.values.name) || t("Unnamed view")}${conflicted(view) ? ` · ${t("Conflict")}` : ""} · ${view.values.owner ? `@${view.values.owner}` : t("Unknown")}`, conflicted(view)])], this.selectedViewId, true);
    const selected = snapshot.views.find((view) => view.id === this.selectedViewId);
    this.viewState.textContent = t(selected ? conflicted(selected) ? "Saved view has conflicts; current filters kept." : same(selected.values.filters, this.state.filters) && selected.values.groupBy === this.state.groupBy && selected.values.sortBy === this.state.sortBy ? "Shared" : "Modified locally" : "Filters stay local until saved");
    this.conflicts.replaceChildren();
    const conflicts = snapshot.tasks.filter(conflicted);
    this.conflicts.hidden = conflicts.length === 0;
    if (conflicts.length) {
      element(this.conflicts, "h3", "", "Needs resolution");
      element(this.conflicts, "p", "orbit-board-help", "Outside board counts and filters. Resolve concurrent fields before moving or editing these tasks.");
      for (const task of conflicts) asyncButton(this.plugin, this.conflicts, taskTitle(task), () => this.plugin.openTask(task.id));
    }
    // Keep the native drag source mounted until drop/dragend; actions still revalidate the live provider.
    if (this.plugin.dragged) return;
    // Moving a discussion editor cancels an IME composition; compositionend renders the deferred refresh.
    this.renderDeferred = [...this.discussions.values()].some(entry => entry.cleanup.composing);
    if (this.renderDeferred) return;
    const document = this.contentEl.ownerDocument, active = document.activeElement;
    const focusedKey = this.board.contains(active) ? active.dataset.focusKey :
      !active || active === document.body || active === document.documentElement ? this.pendingFocusKey : null;
    this.pendingFocusKey = null;
    const retainedFocus = [...this.discussions.values()].some(entry => entry.host.contains(active)) ? active : null;
    const selection = retainedFocus?.tagName === "TEXTAREA" ? [retainedFocus.selectionStart, retainedFocus.selectionEnd, retainedFocus.selectionDirection] : null;
    const scrollLeft = this.board.scrollLeft;
    const scrollTop = this.board.scrollTop;
    for (const entry of this.discussions.values()) { entry.used = false; entry.host.remove(); }
    if (this.cardsOwner) this.removeChild(this.cardsOwner);
    this.cardsOwner = new Component(); this.addChild(this.cardsOwner);
    this.board.replaceChildren();
    this.board.classList.toggle("is-list", this.mode !== "tasks" || this.layout === "list");
    const finish = () => {
      for (const [key, entry] of this.discussions) if (!entry.used) { entry.cleanup(); this.discussions.delete(key); }
      this.board.scrollLeft = scrollLeft; this.board.scrollTop = scrollTop;
      if (retainedFocus && this.board.contains(retainedFocus)) { retainedFocus.focus({ preventScroll: true }); if (selection) retainedFocus.setSelectionRange(...selection); }
    };
    if (!snapshot.available) {
      element(this.board, "p", "orbit-board-empty", "Enable Orbit Identity and refresh your Git identity to join the workspace.");
      finish(); return;
    }
    if (this.mode === "decisions") this.renderDecisions(snapshot);
    else if (this.mode === "mentions") this.renderMentions(tasks, snapshot);
    else if (this.mode === "posts") this.renderPosts(snapshot);
    else this.renderTasks(tasks, snapshot);
    finish();
    // Every panel marks its controls with data-focus-key so keyboard focus survives a refresh.
    if (focusedKey && !retainedFocus) {
      const controls = [...this.board.querySelectorAll("[data-focus-key]")];
      const target = controls.find(node => node.dataset.focusKey === focusedKey) ||
        (focusedKey.endsWith("-toggle") ? controls.find(node => node.dataset.focusKey.endsWith("-toggle")) || this.search : null);
      target?.focus({ preventScroll: true });
    }
  }

  memberMatches(record, kind, snapshot, comments = []) {
    const filter = this.state.filters.assignee, member = filter === "@me" ? snapshot.actor : filter;
    if (!filter) return true;
    if (!member) return false;
    const participants = kind === "decision" ? [...(record.values.eligible || []), ...(record.values.editors || [])] : assigneesOf(record);
    if (member === "@unassigned") return !participants.length;
    const members = (snapshot.members || []).map(item => ({ id: item.id, label: item.values?.label, aliases: item.values?.aliases || [] }));
    return record.values.owner === member || participants.includes(member) || comments.some(comment =>
      comment.values.owner === member || mentions(comment.values.text || "", members).includes(member));
  }

  // limit keeps compact rows on one line (the rest become +N); placeholder: false omits the empty-assignee "+" bubble.
  renderPeople(parent, assigned, snapshot, choose, { limit = Infinity, placeholder = true } = {}) {
    const people = element(parent, "span", "orbit-board-people"), api = this.plugin.provider();
    const entries = new Map(memberEntries(snapshot)), members = new Set(entries.keys());
    const known = assigned.filter(id => members.has(id)), unregistered = assigned.filter(id => id && !members.has(id));
    for (const id of known.slice(0, limit)) api?.renderPerson?.(people, id, choose ? { onClick: choose } : {});
    if (known.length > limit) element(people, "span", "orbit-board-more-people", `+${known.length - limit}`).title = known.slice(limit).map(id => entries.get(id)).join(", ");
    if (!assigned.length && placeholder) api?.renderPerson?.(people, "", choose ? { onClick: choose } : {})?.classList?.add("orbit-board-assign");
    if (unregistered.length) {
      const text = t("{count} unregistered", { count: unregistered.length });
      const other = choose ? button(people, text, choose, "orbit-board-unregistered") : element(people, "span", "orbit-board-help", text);
      other.title = t("Source references, not members: {members}", { members: unregistered.map(id => `@${friendly(id)}`).join(", ") });
    }
    return people;
  }
}

// Panel modules contribute tab-specific rendering methods.
Object.assign(OrbitBoardView.prototype, tasksPanel, mentionsPanel, decisionsPanel, postsPanel);

// The Board view that owns a control, or the active Board view for control-less actions such as drops.
function statusView(plugin, control) {
  const workspace = plugin.app?.workspace;
  const views = (workspace?.getLeavesOfType?.(VIEW_TYPE) || []).map(leaf => leaf.view).filter(view => typeof view?.showStatus === "function");
  if (control) return views.find(view => view.contentEl?.contains?.(control)) || null;
  const active = workspace?.getActiveViewOfType?.(OrbitBoardView);
  return views.includes(active) ? active : null;
}

class OrbitBoardPlugin extends Plugin {
  async onload() {
    configureI18n(() => this.app.plugins?.plugins?.["orbit-identity"]?.settings?.language || "zh-CN");
    this.active = true;
    this.drafts = new Map();
    this.subscribers = new Set();
    this.modals = new Set();
    this.dragged = null;
    this.registerView(VIEW_TYPE, (leaf) => new OrbitBoardView(leaf, this));
    this.registerEvent(this.app.workspace.on("orbit-collab:changed", () => this.notify()));
    this.registerEvent(this.app.workspace.on("orbit-identity:changed", () => this.notify()));
    this.registerEvent(this.app.workspace.on("orbit-workspace:changed", () => this.notify()));
    this.registerEvent(this.app.workspace.on("orbit-comments:changed", () => this.notify()));
    // A ready or unloading Comments instance replaces every rendered thread.
    this.registerEvent(this.app.workspace.on("orbit-comments:ready", () => this.commentsChanged(false)));
    this.registerEvent(this.app.workspace.on("orbit-comments:unload", () => this.commentsChanged(true)));
    registerBoardBase(this);
    // obsidian://orbit-board?member=<login>&panel=tasks; a link without vault opens in the current vault.
    this.registerObsidianProtocolHandler("orbit-board", params => { void this.run("Open personal board", async () => {
      if (params.vault && params.vault !== this.app.vault.getName()) throw new Error("This board link belongs to a different vault.");
      const panel = params.panel || "tasks";
      if (!TABS.some(([id]) => id === panel)) throw new Error("This board link names an unknown list.");
      if (params.member) await this.openForMember(params.member, panel);
      else (await this.openBoard())?.selectTab(panel);
    }); });
    this.addRibbonIcon("kanban-square", t("Open Orbit Board"), () => { void this.run("Open board", () => this.openBoard()); });
    this.addCommand({ id: "open-board", name: t("Open board"), callback: () => { void this.run("Open board", () => this.openBoard()); } });
    this.addCommand({ id: "new-task", name: t("New task"), callback: () => { void this.run("New task", async () => { await this.readyProvider(true); new TaskEditorModal(this).open(); }); } });
    this.addCommand({ id: "refresh-board", name: t("Refresh shared tasks"), callback: () => { void this.run("Refresh shared tasks", async () => { await this.readyProvider(); this.notify(); }); } });
    this.api = { version: 1, openTask: (id) => this.run("Open task", () => this.openTask(id)),
      openForMember: member => this.openForMember(member),
      openDiscussion: (id, options) => this.openDiscussion(id, options),
      openPosts: async ({ member = "", text = "" } = {}) => {
        const view = await this.openBoard();
        if (view) { view.state.filters.query = text; if (view.search) view.search.value = text; view.selectTab("posts", member); }
      },
      personalLink: member => this.personalLink(member),
      query: filters => this.provider()?.workspace?.query(filters) || [],
      createTask: values => this.provider().workspace.createTask(values),
      updateTask: (id, patch, options) => this.provider().mutate("task", id, patch, options),
      history: (id, limit) => this.provider().workspace.history(id, limit),
      exportCanvas: async (ids, options) => (await this.readyProvider(true)).workspace.exportCanvas(ids, options),
    };
  }

  provider() {
    const api = this.app.plugins?.plugins?.["orbit-identity"]?.api;
    return api?.version === 1 && api.workspace?.version === 1 ? api : null;
  }

  snapshot() {
    const empty = { available: false, actor: null, canWrite: false, tasks: [], members: [], views: [], decisions: [], comments: [], errors: [] };
    const api = this.provider();
    if (!api) return { ...empty, reason: "Orbit Identity v1 is unavailable. Enable or update Orbit Identity in Settings → Community plugins, then Refresh." };
    try {
      const actor = api.getActor();
      const errors = [...api.errors(), ...(api.workspace?.diagnostics || [])];
      return {
        available: true, actor, canWrite: Boolean(actor) && errors.length === 0,
        tasks: api.list("task"), members: api.getMembers ? api.getMembers().map(member => ({ id: member.id, values: { label: member.label, aliases: member.aliases || [] }, conflicts: {} })) : api.list("member"), views: api.list("view"), decisions: api.list("decision"), comments: api.list("comment"), errors,
        reason: errors.length ? "Journal diagnostics block all writes. Fix the original sync/corruption issue without deleting history, then Refresh. See diagnostics below."
          : !actor ? "Read-only: configure a GitHub noreply Git identity for this vault, refresh it in Orbit Identity, then Refresh this board." : "",
      };
    } catch (error) {
      return { ...empty, reason: "Orbit Identity could not read the journal. Refresh identity and retry.", errors: [error instanceof Error ? error.message : "Unknown error"] };
    }
  }

  async readyProvider(write = false) {
    if (!this.active) throw new Error("Orbit Board is no longer active. Re-enable it before retrying.");
    const api = this.provider();
    if (!api) throw new Error("Enable Orbit Identity v1 in Settings → Community plugins, then retry.");
    try {
      await api.refresh();
      if (!this.active) throw new Error("Orbit Board was disabled during this action. No new action was started.");
      if (this.provider() !== api) throw new Error("Orbit Identity reloaded during this action. Retry with the current provider.");
      if (write && !api.getActor()) throw new Error("Configure your vault's GitHub noreply Git identity and refresh it in Orbit Identity first.");
      if (write && (api.errors().length || api.workspace.diagnostics?.length)) throw new Error("Journal errors block writes. Repair the original sync/corruption issue and refresh first.");
      return api;
    } finally {
      this.notify();
    }
  }

  // Dispose the threads of the previous Comments instance first, then re-render views and remount dialog threads.
  commentsChanged(unloading) {
    if (unloading) retireComments(this.app);
    for (const leaf of this.app.workspace.getLeavesOfType?.(VIEW_TYPE) || []) leaf.view?.disposeDiscussions?.();
    this.notify();
  }

  subscribe(callback) {
    this.subscribers.add(callback);
    return () => this.subscribers.delete(callback);
  }

  // Subscribers run on every background refresh, so failures are logged and shown inline, never as toasts.
  notify() {
    for (const callback of this.subscribers || []) {
      try { callback(); } catch (error) { console.error("orbit-board: subscriber failed", error); }
    }
  }

  // Errors of actions started inside a Board view go to that view's status line; other callers keep a Notice.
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
      const localized = message !== source || /[\u3400-\u9fff]/u.test(message) || this.app.plugins?.plugins?.["orbit-identity"]?.settings?.language === "en";
      const text = `${t(label)}: ${friendly(localized ? message : t("The action could not be completed. Review the current item and diagnostics before retrying; your input is kept."))}`;
      if (target) target.showStatus(text); else new Notice(text);
      return false;
    } finally {
      if (control) { control.disabled = disabled; delete control.dataset.busy; control.removeAttribute("aria-busy"); }
      this.notify();
    }
  }

  // Returns the loaded Board view, or null when Obsidian could not create it.
  async openBoard() {
    let leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE)[0];
    if (!leaf) {
      leaf = this.app.workspace.getLeaf("tab");
      await leaf.setViewState({ type: VIEW_TYPE, active: true });
    }
    await this.app.workspace.revealLeaf(leaf);
    if (typeof leaf.loadIfDeferred === "function") await leaf.loadIfDeferred(); // Obsidian 1.7+ deferred tabs.
    return typeof leaf.view?.selectTab === "function" ? leaf.view : null;
  }

  // compact renders the controls without their own disclosure, for a panel that already provides one.
  documentControls(parent, record, { compact = false } = {}) {
    const api = this.provider();
    if (!record.source || record.source.managed || typeof api?.workspace?.updateDocument !== "function") return null;
    const section = element(parent, compact ? "div" : "details", `orbit-board-document-controls${compact ? " is-compact" : ""}`);
    if (!compact) element(section, "summary", "orbit-board-help", "Source document properties");
    element(section, "p", "orbit-board-help", "These properties apply to the whole source document. Contributors are separate from ownership; only the explicit owner can change permissions.");
    for (const [field, entries] of [["priority", PRIORITIES.map(id => [id, titleCase(id)])], ["permission", PERMISSIONS.map(id => [id, PERMISSION_LABELS[id]])]]) {
      const control = select(property(section, fieldLabel(field)), entries, record.values[field] || (field === "priority" ? "none" : "team"));
      control.disabled = !this.snapshot().canWrite || !canEdit(record, api.getActor()) || (field === "permission" && record.values.owner !== api.getActor());
      control.addEventListener("change", () => { void this.run("Update document properties", async () => {
        const value = control.value, live = await this.readyProvider(true), current = live.get("task", record.id);
        if (!current || !canEdit(current, live.getActor()) || (field === "permission" && current.values.owner !== live.getActor())) throw new Error("Only the explicit owner can change document permissions.");
        if (typeof live.workspace.updateDocument !== "function") throw new Error("Update and enable Orbit Identity first.");
        await live.workspace.updateDocument(record.source.path, { [field]: value }, record.source.documentHash);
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

  // Personal board links: one member, filters reset, Tasks unless the link names another list.
  async openForMember(member, panel = "tasks") {
    member = this.canonicalMember(member);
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
    return api.workspace.promote(record.id);
  }

  async openDecision(id) {
    const api = this.app.plugins?.plugins?.["orbit-decisions"]?.api;
    if (api?.version === 1 && typeof api.openDecision === "function") return api.openDecision(id);
    new DecisionSummaryModal(this, id).open();
  }

  openDiscussion(id, { anchor = null } = {}) {
    const record = this.provider()?.get("task", id);
    if (!record) throw new Error("Task unavailable.");
    const comments = commentsApi(this.app);
    if (typeof comments?.openDiscussion !== "function") throw new Error(t(COMMENTS_MISSING));
    if (!anchor) {
      anchor = () => {
        for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
          const card = [...leaf.view.contentEl.querySelectorAll(".orbit-board-card, .orbit-board-mention-row, .orbit-board-thread")].find(card => card.dataset.orbitTopicId === id && card.dataset.orbitTopicKind === "task");
          if (card) return card;
        }
        return null;
      };
      anchor.ownerDocument = anchor()?.ownerDocument;
    }
    return comments.openDiscussion({ app: this.app, owner: this, anchor, drafts: this.drafts, topicKind: "task", topicId: id, sourcePath: record.source?.path || record.values.note || "" });
  }

  async openTask(id) {
    const api = await this.readyProvider();
    const record = typeof id === "string" ? api.get("task", id) : null;
    if (!record) throw new Error("Task not found in the current shared journal. Refresh and review the source.");
    new TaskDetailModal(this, id).open();
  }

  async openNote(path) {
    if (typeof path !== "string" || !safeNotePath(path)) throw new Error("Unsafe note path. Use an existing vault-relative Markdown path.");
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile) || file.extension.toLowerCase() !== "md") throw new Error("The linked Markdown note does not exist. No file was created.");
    await this.app.workspace.getLeaf(false).openFile(file);
  }

  onunload() {
    this.active = false;
    this.api = undefined;
    this.dragged = null;
    for (const modal of [...(this.modals || [])]) modal.close();
    this.subscribers?.clear();
    this.app.workspace.detachLeavesOfType(VIEW_TYPE);
  }
}

module.exports = OrbitBoardPlugin;
