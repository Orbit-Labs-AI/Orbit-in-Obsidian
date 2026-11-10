"use strict";

const { Plugin, ItemView, Notice, TFile, Component, setIcon } = require("obsidian");
const { registerBoardBase } = require("../../orbit-collab-core/bases-view");
const { mentions } = require("../../orbit-collab-core/markdown");
const permissions = require("../../orbit-collab-core/permissions");
const { canEdit, PERMISSIONS } = permissions;
const { t, configureI18n, language } = require("../../orbit-collab-core/i18n");
const { createLogger } = require("../../orbit-collab-core/diagnostics");
const { frameBatched } = require("../../orbit-collab-core/schedule");
const { PAGE, nextCount, sentinel } = require("../../orbit-collab-core/windowed-list");
const { STATUSES, PRIORITIES, safeNotePath, validLogin } = require("./core");
// Some of these names are used only by the test suffixes appended to this file; keep them in scope.
const {
  VIEW_TYPE, PERMISSION_LABELS, FILTER_FIELDS, element, button, asyncButton, iconButton, input, options, select, property, titleCase,
  conflicted, same, copy, display, taskTitle, friendly, fieldLabel, fieldValue, recordEntries, hierarchy, emptyFilters, memberEntries, assigneesOf,
  hasOnlyUnregisteredAssignees, matches, compareTasks, between, COMMENTS_MISSING, commentsApi, retireComments, openMenu, followPath, followTasks,
  SECONDARY_STATUSES, MENTION_KINDS, relations, memberIndex,
} = require("./ui");
const { SaveViewModal, ScopeModal } = require("./modals");
const { TaskEditorModal, TaskDetailModal, openConvertTask } = require("./task-modals");
const { tasksPanel } = require("./tasks-panel");
const { mentionsPanel, mentionText } = require("./mentions-panel");
const { decisionsPanel, DecisionSummaryModal, decisionState, decisionRelated, decisionWaits } = require("./decisions-panel");
const { postsPanel, withoutDeletedPages, postRelated } = require("./posts-panel");
const { reviewsPanel, INVOLVED } = require("./reviews-panel");
const { whiteboardPanel } = require("./whiteboard-panel");
const { reviewState } = require("../../orbit-collab-core/review-state");
const { formatFrequency, pickTasks, taskItem } = require("../../orbit-collab-core/pickers");
const { place, followLayout } = require("../../orbit-collab-core/store-layout");
// Deleted pages (0.1.0): content tied to a deleted page leaves the active tabs while the page stays deleted.
const { boundDecision, documentArchived, documentLifecycle } = require("../../orbit-collab-core/notifications");

const TABS = [["tasks", "Tasks"], ["mentions", "Mentions & requests"], ["reviews", "Reviews"], ["decisions", "Decisions"], ["posts", "Posts"]];
// Every tab starts on "Related to me": the symbolic @me, resolved to Identity's actor at each render, so an actor that
// arrives late or changes applies at once (orbit-identity:changed re-renders) and no tab is left on All.
const DEFAULT_MEMBER = "@me";
const defaultFilters = () => ({ ...emptyFilters(), assignee: DEFAULT_MEMBER });
// One sort key per tab, kept per device. Panels read view.sortFor(tab); saved shared views carry only rank|priority|due.
const SORTS = {
  // "created" (0.1.0) is first, so it is the default; builds before 0.1.0 read it as an unknown key and use their first, rank.
  tasks: [["created", "Newest first"], ["rank", "Manual order"], ["priority", "Priority"], ["due", "Due date"], ["updated", "Recently updated"], ["title", "Title"]],
  // The stored key stays `activity`: groups and entries by the newest mention notification (Notify), else activity.
  mentions: [["activity", "Latest mention"], ["title", "Title"]],
  reviews: [["updated", "Latest change"], ["title", "Title"]],
  decisions: [["priority", "Priority"], ["deadline", "Deadline"], ["updated", "Recently updated"]],
  posts: [["activity", "Latest activity"]],
};
const SHARED_SORTS = ["rank", "priority", "due"];
// The data each tab draws (Board's redraw key): a change elsewhere updates the tab counts but not the list.
const TAB_DATA = {
  tasks: ["provider", "workspace", "journal", "moves", "lifecycle", "identity", "layout", "boardLayout"],
  mentions: ["provider", "workspace", "journal", "moves", "lifecycle", "identity", "layout"],
  reviews: ["provider", "reviews", "comments", "identity", "layout"],
  decisions: ["provider", "journal", "lifecycle", "reviews", "identity", "layout"],
  posts: ["provider", "comments", "journal", "workspace", "moves", "lifecycle", "identity", "layout"],
};
// Typing in the search box redraws once the typing pauses, never per keystroke or during an IME composition.
const SEARCH_DELAY = 150;
const FILTER_LABELS = { assignee: "Member", status: "Status", priority: "Priority", label: "Label", project: "Project", cycle: "Cycle" };
let viewSerial = 0;
// Orbit Sync's view of a plugin's team settings ({managed, editable, maintainers, local}), or null without Orbit Sync.
function teamSettings(app, id) {
  try { const value = app?.plugins?.plugins?.["orbit-sync"]?.api?.teamSettings?.(id); return value && typeof value === "object" ? value : null; }
  catch { return null; }
}

// View options in plugin data, never the shared journal. Orbit Sync can share them as team settings, so none of them may
// name a member: the member filter is not stored (every tab starts on the symbolic @me, resolved per reader), and
// every value is a layout, sort, group or display choice that means the same for everyone. An empty layout lets the
// leaf width choose.
function prefsFrom(data) {
  const value = data && typeof data === "object" ? data : {};
  const sorts = Object.fromEntries(Object.entries(SORTS).map(([tab, entries]) => [tab, entries.some(([id]) => id === value.sorts?.[tab]) ? value.sorts[tab] : entries[0][0]]));
  // "whiteboard" (0.1.0-dev.5) is unknown to older builds, which then let the leaf width choose.
  return { layout: ["list", "board", "whiteboard"].includes(value.layout) ? value.layout : "", groupBy: value.groupBy === "assignee" ? "assignee" : "status", sorts,
    showSecondary: value.showSecondary === true, compactMentions: value.compactMentions !== false,
    // Mentions' "Include @all" (0.1.0-dev.5): broadcast mentions count as related; off unless chosen.
    includeBroadcast: value.includeBroadcast === true,
    // The Decisions tab's archived group starts collapsed.
    archivedOpen: value.archivedOpen === true,
    // The Discussions kind filter; the Posts panel validates the value against its own kinds.
    postsKind: typeof value.postsKind === "string" && /^[a-z-]{1,24}$/.test(value.postsKind) ? value.postsKind : "all",
    // The Discussions state filter (unresolved, resolved, all); unresolved first, like the former comments sidebar.
    postsStatus: ["unresolved", "resolved", "all"].includes(value.postsStatus) ? value.postsStatus : "unresolved",
    // The folder whose subfolders the project picker suggests (0.1.0, a team setting in data.json); "项目" by default.
    projectRoot: projectRootOf(value.projectRoot) };
}
function projectRootOf(value) {
  const path = typeof value === "string" ? value.trim().replace(/^\/+|\/+$/g, "") : "";
  return path && path.length <= 512 && !/[\\:*?"<>|\u0000-\u001f]/.test(path) && path.split("/").every(part => part && part !== "." && part !== ".." && !part.startsWith(".")) ? path : "项目";
}

class OrbitBoardView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    this.app = plugin.app || this.app;
    this.plugin.drafts ||= new Map();
    const prefs = prefsFrom(plugin.prefs);
    // state.sortBy is the Tasks sort; the other tabs keep theirs in this.sorts.
    this.state = { filters: defaultFilters(), groupBy: prefs.groupBy, sortBy: prefs.sorts.tasks };
    this.sorts = { ...prefs.sorts }; this.showSecondary = prefs.showSecondary; this.compactMentions = prefs.compactMentions; this.includeBroadcast = prefs.includeBroadcast;
    this.postsKind = prefs.postsKind; this.postsStatus = prefs.postsStatus; this.postsHere = false; this.archivedOpen = prefs.archivedOpen;
    this.selectedViewId = "";
    this.layout = prefs.layout || "list"; this.mode = "tasks"; this.folded = new Map();
    // A saved layout is an explicit choice; without one the leaf width picks board or list (see syncTaskLayout).
    if (prefs.layout) this.taskLayout = { auto: false, applied: prefs.layout, wide: prefs.layout === "board" };
    this.discussions = new Map(); this.openedPosts = new Set();
    this.memberByTab = new Map(); this.uid = `orbit-board-${++viewSerial}`;
    // Rows drawn per list (windowed-list.js) and the end markers of the lists on screen.
    this.pages = new Map(); this.sentinels = [];
  }

  getViewType() { return VIEW_TYPE; }
  getDisplayText() { return t("Orbit Board"); }
  getIcon() { return "kanban-square"; }

  async onOpen() {
    const root = this.contentEl;
    root.replaceChildren();
    root.classList.add("orbit-board");
    root.classList.toggle("is-compact-mentions", this.compactMentions);
    // Row 1: list tabs with counts, search, view options and the one primary action.
    const sectionBar = element(root, "div", "orbit-board-sectionbar");
    const listsLabel = element(sectionBar, "span", "orbit-board-sr-only", "Workspace lists"); listsLabel.id = `${this.uid}-lists`;
    const tabs = element(sectionBar, "nav", "orbit-board-tabs orbit-ui-segmented"); tabs.setAttribute("aria-labelledby", listsLabel.id);
    this.tabs = new Map(); this.tabCounts = new Map();
    for (const [id, label] of TABS) {
      const tab = button(tabs, "", () => this.selectTab(id)); tab.id = `${this.uid}-tab-${id}`;
      element(tab, "span", "orbit-board-tab-label", label);
      this.tabCounts.set(id, element(tab, "span", "orbit-ui-count orbit-board-tab-count"));
      this.tabs.set(id, tab);
    }
    element(sectionBar, "span", "orbit-board-spacer");
    // Search, View options and New task wrap as one group, so a narrow leaf never strands the two buttons on a row.
    const actions = element(sectionBar, "div", "orbit-board-actions");
    this.search = input(actions, "search");
    this.search.className = "orbit-board-search";
    this.search.setAttribute("aria-label", t("Search workspace items"));
    const searchSoon = () => { clearTimeout(this.searchTimer); this.searchTimer = setTimeout(() => this.applySearch(), SEARCH_DELAY); };
    this.search.addEventListener("input", event => { if (!event.isComposing) searchSoon(); });
    this.search.addEventListener("compositionend", searchSoon);
    this.search.addEventListener("keydown", event => {
      if (event.key !== "Escape" || !this.search.value) return;
      event.preventDefault(); event.stopPropagation(); this.search.value = ""; this.applySearch();
    });
    this.viewButton = this.kitIcon(actions, "sliders-horizontal", "View options", () => this.toggleViewOptions(), "orbit-board-view-button");
    this.viewButton.setAttribute("aria-haspopup", "dialog"); this.viewButton.setAttribute("aria-expanded", "false");
    this.newTask = button(actions, "", () => new TaskEditorModal(this.plugin).open(), "orbit-ui-btn mod-primary orbit-board-new-task");
    setIcon(element(this.newTask, "span", "orbit-board-glyph"), "plus");
    element(this.newTask, "span", "orbit-board-new-task-label", "New task");
    this.newTask.setAttribute("aria-label", t("New task"));
    this.viewPanel = this.buildViewOptions(sectionBar);
    // Row 2: people, the mine/related toggle, removable filter chips, progress, @ circles and the overflow menu.
    const quickbar = element(root, "div", "orbit-board-quickbar");
    const membersLabel = element(quickbar, "span", "orbit-board-sr-only", "Filter by member"); membersLabel.id = `${this.uid}-members`;
    this.memberBar = element(quickbar, "div", "orbit-board-memberbar");
    this.memberBar.setAttribute("role", "group"); this.memberBar.setAttribute("aria-labelledby", membersLabel.id);
    this.myTasks = button(quickbar, "Related to me", () => {
      this.state.filters.assignee = this.state.filters.assignee === "@me" ? "" : "@me";
      this.renderData();
    }, "orbit-board-pill orbit-board-mine");
    // Mentions only: mentions of @all, @所有人 or @everyone count as related too (per device, off by default).
    this.broadcastPill = button(quickbar, "Include @all", () => {
      this.includeBroadcast = !this.includeBroadcast; this.savePrefs(); this.renderData();
    }, "orbit-board-pill orbit-board-broadcast");
    this.filterChips = element(quickbar, "div", "orbit-board-active-filters");
    element(quickbar, "span", "orbit-board-spacer");
    this.progress = element(quickbar, "div", "orbit-board-progress");
    this.progressText = element(this.progress, "span", "orbit-board-progress-text"); this.progressText.id = `${this.uid}-progress`;
    this.progressBar = element(this.progress, "progress");
    this.progressBar.setAttribute("aria-labelledby", this.progressText.id);
    this.circlesButton = this.kitIcon(quickbar, "at-sign", "Mentions as circles", () => this.setCompactMentions(!this.compactMentions), "orbit-board-circles");
    this.moreButton = this.kitIcon(quickbar, "more-horizontal", "More actions", event => this.openBoardMenu(event), "orbit-board-more");
    this.moreButton.setAttribute("aria-haspopup", "menu");
    // Errors from explicit Board actions appear here instead of a corner toast; confirmations fade on their own.
    this.statusLine = element(root, "div", "orbit-board-status orbit-ui-banner");
    this.statusLine.dataset.tone = "error"; this.statusLine.setAttribute("role", "alert"); this.statusLine.hidden = true;
    this.statusText = element(this.statusLine, "span", "orbit-board-status-text");
    this.kitIcon(this.statusLine, "x", "Dismiss", () => this.showStatus(""), "mod-small");
    // A status held by the pointer or focus fades once both have left it.
    this.statusLine.addEventListener("pointerleave", () => this.releaseStatus());
    this.statusLine.addEventListener("focusout", event => { if (!this.statusLine.contains(event.relatedTarget)) this.releaseStatus(); });
    this.banner = element(root, "div", "orbit-board-banner orbit-ui-banner");
    this.banner.dataset.tone = "warning"; this.banner.setAttribute("role", "status");
    // Notes the workspace could not read (Identity's quarantine): one line naming them; everything else stays writable.
    this.quarantineLine = element(root, "div", "orbit-board-quarantine orbit-ui-banner");
    this.quarantineLine.dataset.tone = "warning"; this.quarantineLine.setAttribute("role", "status"); this.quarantineLine.hidden = true;
    this.diagnostics = element(root, "details", "orbit-board-diagnostics");
    element(this.diagnostics, "summary", "", "Diagnostics · originals are never changed by the board");
    this.diagnosticBody = element(this.diagnostics, "pre", "orbit-board-plain");
    this.conflicts = element(root, "section", "orbit-board-conflict-list orbit-ui-banner");
    this.conflicts.dataset.tone = "warning";
    // The content region: the only part that scrolls. Panels mark it is-scroll (one list) or is-lanes (side by side).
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
    clearTimeout(this.searchTimer);
    if (!this.search || this.state.filters.query === this.search.value) return;
    this.state.filters.query = this.search.value; this.renderData();
  }

  // Draws `items` into `parent` a page at a time (windowed-list.js): 30 rows, then 30 more whenever the end of the list
  // comes near the visible part of the board. The number drawn per list (`key`) survives redraws, and a list that holds
  // the control that had keyboard focus, or the item an opener asked for (this.focusTargets), draws far enough to
  // include it. Returns { next() }: the first item not drawn yet.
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

  // The list markers belong to the lists a redraw replaces.
  dropSentinels() {
    for (const end of this.sentinels.splice(0)) end.disconnect();
  }

  // The next notify redraws everything (a Comments instance came or left, so every thread must mount again).
  invalidate() { this.headerKey = this.bodyKey = null; }

  // A quiet kit icon button; its label is the tooltip and the accessible name.
  kitIcon(parent, icon, label, onClick, className = "") {
    const control = button(parent, "", onClick, `orbit-ui-icon-btn${className ? ` ${className}` : ""}`);
    setIcon(control, icon); control.title = t(label); control.setAttribute("aria-label", t(label));
    return control;
  }

  // "显示": one panel of view options. Every choice applies at once and is kept per device.
  buildViewOptions(parent) {
    const panel = element(parent, "div", "orbit-board-popover");
    panel.id = `${this.uid}-view-options`; panel.hidden = true;
    // Named by its button: Obsidian shows aria-label as a hover tooltip, which the whole panel must not have.
    this.viewButton.id = `${this.uid}-view-button`;
    panel.setAttribute("role", "dialog"); panel.setAttribute("aria-labelledby", this.viewButton.id);
    this.viewButton.setAttribute("aria-controls", panel.id);
    const section = title => {
      const node = element(panel, "section", "orbit-board-popover-section");
      if (title) element(node, "h4", "orbit-board-popover-title", title);
      return node;
    };
    const row = (parentNode, label) => {
      const line = element(parentNode, "div", "orbit-board-option");
      element(line, "span", "orbit-board-option-label", label);
      return line;
    };
    const segmented = (line, entries, choose) => {
      const group = element(line, "div", "orbit-ui-segmented");
      return new Map(entries.map(([id, label]) => [id, button(group, label, () => choose(id))]));
    };
    const toggle = (parentNode, label, change) => {
      const line = element(parentNode, "label", "orbit-board-option is-toggle");
      element(line, "span", "orbit-board-option-label", label);
      const box = input(line, "checkbox", false);
      box.addEventListener("change", () => change(box.checked));
      return box;
    };
    const display = section("");
    this.layoutRow = row(display, "Layout");
    this.layoutButtons = segmented(this.layoutRow, [["list", "List"], ["board", "Board"], ["whiteboard", "Whiteboard"]], id => this.setLayout(id));
    setIcon(element(this.layoutButtons.get("whiteboard"), "span", "orbit-board-glyph"), "waypoints");
    this.groupRow = row(display, "Group by");
    this.groupButtons = segmented(this.groupRow, [["status", "Status"], ["assignee", "Assignee"]], id => this.setGroup(id));
    const sortRow = row(display, "Sort");
    this.sort = element(sortRow, "select", "dropdown orbit-board-sort");
    this.sort.setAttribute("aria-label", t("Sort"));
    this.sort.addEventListener("change", () => this.setSort(this.mode, this.sort.value));
    this.sort.addEventListener("blur", () => this.staleControls());
    this.secondaryInput = toggle(display, "Show backlog and canceled", value => { this.showSecondary = value; this.savePrefs(); this.renderData(); });
    this.secondaryRow = this.secondaryInput.parentNode;
    this.circlesInput = toggle(display, "Mentions as circles", value => this.setCompactMentions(value));
    // On a member device under a team view: adjustments last for this session only (Board does not save them).
    this.teamHint = element(display, "p", "orbit-board-help orbit-board-team-hint", "Team view · changes this session are not saved");
    this.renderTeamHint();
    const filterSection = section("Filter");
    const filterGrid = element(filterSection, "div", "orbit-board-filters");
    this.filters = {};
    for (const field of FILTER_FIELDS.filter((key) => key !== "query")) {
      const control = select(property(filterGrid, FILTER_LABELS[field] || titleCase(field)), [["", "All"]], "");
      control.classList.add("dropdown");
      control.addEventListener("change", () => { this.state.filters[field] = control.value; this.renderData(); });
      // A list that a refresh left as it was while the control had focus catches up when focus leaves.
      control.addEventListener("blur", () => this.staleControls());
      this.filters[field] = control;
    }
    const viewSection = section("Shared view");
    this.saved = select(viewSection, [["", "Unsaved view"]], "");
    this.saved.classList.add("dropdown", "orbit-board-saved-view");
    this.saved.setAttribute("aria-label", t("Shared view"));
    this.saved.addEventListener("change", () => this.applySavedView(this.saved.value));
    this.saved.addEventListener("blur", () => this.staleControls());
    const actions = element(viewSection, "div", "orbit-board-popover-actions");
    this.saveView = button(actions, "Save view…", () => this.openSaveView(), "orbit-ui-btn mod-small");
    button(actions, "Reset filters", () => this.resetFilters(), "orbit-ui-btn mod-small mod-quiet");
    this.viewState = element(viewSection, "p", "orbit-board-help");
    panel.addEventListener("keydown", event => {
      if (event.key !== "Escape") return;
      event.preventDefault(); event.stopPropagation(); this.toggleViewOptions(false, true);
    });
    this.registerDomEvent(this.contentEl.ownerDocument, "pointerdown", event => {
      if (!panel.hidden && !panel.contains(event.target) && !this.viewButton.contains(event.target)) this.toggleViewOptions(false);
    });
    return panel;
  }

  toggleViewOptions(open = this.viewPanel.hidden, restoreFocus = false) {
    this.viewPanel.hidden = !open;
    this.viewButton.setAttribute("aria-expanded", String(open));
    this.viewButton.classList.toggle("is-active", open);
    if (open) this.viewPanel.querySelector("button, select, input")?.focus({ preventScroll: true });
    else if (restoreFocus) this.viewButton.focus();
  }

  sortFor(tab) {
    return tab === "tasks" ? this.state.sortBy : this.sorts?.[tab] || SORTS[tab]?.[0]?.[0] || "";
  }

  setSort(tab, key) {
    if (!SORTS[tab]?.some(([id]) => id === key)) return;
    if (tab === "tasks") this.state.sortBy = key; else this.sorts[tab] = key;
    this.savePrefs(); this.renderData();
  }

  setLayout(layout) {
    this.layout = layout;
    this.taskLayout = { auto: false, applied: layout, wide: layout === "board" };
    this.savePrefs(); this.renderData();
  }

  setGroup(groupBy) {
    this.state.groupBy = groupBy;
    this.savePrefs(); this.renderData();
  }

  // CSS only: inside .is-compact-mentions every rendered @mention pill draws as an identity circle.
  setCompactMentions(value) {
    this.compactMentions = Boolean(value);
    this.contentEl.classList.toggle("is-compact-mentions", this.compactMentions);
    this.circlesButton?.setAttribute("aria-pressed", String(this.compactMentions));
    if (this.circlesInput) this.circlesInput.checked = this.compactMentions;
    this.savePrefs();
  }

  renderTeamHint() { if (this.teamHint) this.teamHint.hidden = !this.plugin.teamLocked?.(); }

  // New view options from outside (team settings that Orbit Sync wrote): applied in place, without saving them back.
  applyPrefs(prefs) {
    this.state.groupBy = prefs.groupBy; this.state.sortBy = prefs.sorts.tasks; this.sorts = { ...prefs.sorts };
    this.showSecondary = prefs.showSecondary; this.postsKind = prefs.postsKind; this.postsStatus = prefs.postsStatus; this.archivedOpen = prefs.archivedOpen;
    this.includeBroadcast = prefs.includeBroadcast;
    if (prefs.layout) { this.layout = prefs.layout; this.taskLayout = { auto: false, applied: prefs.layout, wide: prefs.layout === "board" }; }
    else if (this.taskLayout && !this.taskLayout.auto) this.taskLayout = { auto: true, applied: this.layout, wide: this.layout === "board" };
    this.compactMentions = prefs.compactMentions;
    this.contentEl?.classList?.toggle("is-compact-mentions", this.compactMentions);
    this.circlesButton?.setAttribute("aria-pressed", String(this.compactMentions));
    if (this.circlesInput) this.circlesInput.checked = this.compactMentions;
    if (this.secondaryInput) this.secondaryInput.checked = this.showSecondary;
    this.renderData?.();
  }

  savePrefs() {
    this.plugin.savePrefs?.({ layout: this.taskLayout && !this.taskLayout.auto ? this.layout : "", groupBy: this.state.groupBy,
      sorts: { ...this.sorts, tasks: this.state.sortBy }, showSecondary: this.showSecondary, compactMentions: this.compactMentions, includeBroadcast: this.includeBroadcast === true,
      postsKind: this.postsKind, postsStatus: this.postsStatus,
      archivedOpen: this.archivedOpen === true, projectRoot: this.plugin.prefs?.projectRoot });
  }

  applySavedView(id) {
    this.selectedViewId = id;
    const record = this.plugin.snapshot().views.find((view) => view.id === id);
    if (record && !conflicted(record)) {
      this.state.filters = { ...emptyFilters(), ...record.values.filters };
      this.state.groupBy = record.values.groupBy;
      this.state.sortBy = record.values.sortBy;
      this.search.value = this.state.filters.query;
      this.savePrefs();
    }
    this.renderData();
  }

  // Shared views store only rank|priority|due; a device-only sort saves as Manual order.
  openSaveView() {
    const view = this, state = { ...copy(this.state), sortBy: SHARED_SORTS.includes(this.state.sortBy) ? this.state.sortBy : "rank" };
    new SaveViewModal(this.plugin, { state, get selectedViewId() { return view.selectedViewId; }, set selectedViewId(id) { view.selectedViewId = id; } }).open();
  }

  // Back to the default view: "Related to me" and no other filter.
  resetFilters() {
    this.state.filters = defaultFilters(); this.memberByTab.set(this.mode, DEFAULT_MEMBER);
    this.selectedViewId = "";
    this.search.value = "";
    this.renderData();
  }

  clearFilter(field) {
    this.state.filters[field] = "";
    this.renderData();
    (this.filterChips.querySelector("button") || this.viewButton).focus();
  }

  openBoardMenu(event) {
    const snapshot = this.plugin.snapshot(), exportable = ["tasks", "mentions"].includes(this.mode);
    openMenu(this.plugin, [
      { title: "Refresh", icon: "refresh-cw", action: async () => { const api = await this.plugin.readyProvider(); await api.workspace?.scan(); this.renderData(); } },
      { title: "Open task Bases", icon: "table-2", action: async () => { const api = this.plugin.provider(); await api.workspace.ensureStore(); await this.app.workspace.openLinkText(place("tasksBase"), "", false); } },
      { title: "Export visible items to Canvas", icon: "layout-dashboard", disabled: !exportable, action: () => this.exportCanvas() },
      { title: "Scan scope…", icon: "folder-search", action: () => new ScopeModal(this.plugin).open() },
      "separator",
      ...snapshot.views.map(view => ({ title: "Apply shared view", label: friendly(view.values.name) || t("Unnamed view"), icon: "bookmark",
        checked: view.id === this.selectedViewId, disabled: conflicted(view), action: () => this.applySavedView(view.id) })),
      { title: "Save current view…", icon: "bookmark-plus", disabled: !snapshot.canWrite, action: () => this.openSaveView() },
    ], event, this.moreButton, this);
  }

  async exportCanvas() {
    if (!["tasks", "mentions"].includes(this.mode)) throw new Error("Use Tasks or Mentions & requests for Canvas export; open decisions through their Markdown references.");
    const ids = this.visibleTasks(this.plugin.snapshot()).map(record => record.id);
    const api = await this.plugin.readyProvider(true);
    const result = await api.workspace.exportCanvas(ids, { title: t(this.mode === "mentions" ? "Orbit mentions & requests" : "Orbit tasks") });
    const file = this.app.vault.getAbstractFileByPath(result.path);
    if (file) await this.app.workspace.getLeaf("tab").openFile(file);
  }

  // Background refreshes never raise toasts; a render failure stays visible in the status line. Without `force` only
  // what changed redraws (renderData).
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

  // tone: error (stays until dismissed or replaced), info or success (fade after a few seconds). action { label, run }
  // adds one quiet button after the text (label shown as given; run's errors go to this line); such a status stays about
  // 8 s, and longer while the pointer or keyboard focus is on the line.
  showStatus(message, tone = "error", action = null) {
    if (!this.statusLine) return;
    clearTimeout(this.statusTimer);
    this.statusText.textContent = message || "";
    this.statusAction?.remove(); this.statusAction = null; this.statusHeld = "";
    if (message && action?.label && typeof action.run === "function") {
      const control = button(this.statusLine, "", () => { void this.plugin.run(action.label, () => action.run(), null, this); }, "orbit-board-status-action");
      control.textContent = String(action.label);
      this.statusText.after(control); this.statusAction = control;
    }
    this.statusLine.hidden = !message;
    this.statusLine.dataset.tone = tone;
    this.statusLine.setAttribute("role", tone === "error" ? "alert" : "status");
    if (message && tone !== "error") this.fadeStatus(message, this.statusAction ? 8000 : 4000);
  }

  // A fading status waits while it is hovered or focused, then leaves shortly after the pointer and focus do.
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

  // Each tab keeps its own member filter; the active one lives in state.filters.assignee for every panel.
  selectTab(mode, member, reset = false) {
    if (!TABS.some(([id]) => id === mode)) return;
    if (mode !== this.mode) this.memberByTab.set(this.mode, this.state.filters.assignee);
    this.mode = mode;
    if (reset) { this.state.filters = defaultFilters(); if (this.search) this.search.value = ""; }
    this.state.filters.assignee = member ?? (this.memberByTab.has(mode) ? this.memberByTab.get(mode) : DEFAULT_MEMBER);
    this.memberByTab.set(mode, this.state.filters.assignee);
    this.renderData();
  }

  onClose() {
    clearTimeout(this.statusTimer); clearTimeout(this.searchTimer); clearTimeout(this.decisionTimer);
    // Whiteboard moves not saved yet are written when the view closes.
    if (this.wb?.pending.size) void this.wbSave();
    this.dropSentinels();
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

  // Tasks or mentions as listed for a member filter (default: the active one). Hidden lifecycle states stay out of Tasks.
  visibleTasks(snapshot, mode = this.mode, member = this.state.filters.assignee) {
    const mentionMode = mode === "mentions", query = this.state.filters.query.trim().toLocaleLowerCase();
    // Mentions search their complete source block and document/heading context, not only the first line. Task-only
    // filters (status, label, project, cycle) never apply to them, even when set on the Tasks tab.
    const filters = { ...this.state.filters, assignee: member, ...(mentionMode ? { status: "", label: "", project: "", cycle: "" } : {}), ...(mentionMode && query ? { query: "" } : {}) };
    const state = { ...this.state, filters }, hideSecondary = mode === "tasks" && !this.showSecondary;
    // A converted or linked mention lives in Tasks: Mentions neither lists nor counts it, under any member filter.
    const context = { ...relations(snapshot), broadcast: this.includeBroadcast === true };
    return snapshot.tasks.filter(task => (mentionMode ? MENTION_KINDS.includes(task.nativeKind) && !context.converted.has(task.id) : !MENTION_KINDS.includes(task.nativeKind))
      && matches(task, state, snapshot.actor, context) && (!mentionMode || !query || mentionText(task).includes(query))
      && (!hideSecondary || !SECONDARY_STATUSES.includes(task.values.status) || this.state.filters.status === task.values.status))
      .sort(this.taskOrder(mode));
  }

  // Mentions keep document order inside their groups; Tasks follow the Tasks sort.
  taskOrder(mode) {
    if (mode !== "tasks") return compareTasks("rank");
    const times = new Map(), updatedAt = record => {
      if (!times.has(record.id)) times.set(record.id, this.updatedAt(record));
      return times.get(record.id);
    };
    return compareTasks(this.state.sortBy, updatedAt);
  }

  // The task's own `updatedAt` (member task notes, from 0.1.0); else the latest journal change or, for a task scanned
  // from a note, that note's modification time.
  updatedAt(record) {
    const own = Date.parse(record.values?.updatedAt || "");
    if (Number.isFinite(own)) return own;
    const journal = Date.parse(record.history?.at?.(-1)?.at || "") || 0, path = record.source?.path;
    const file = path ? this.app?.vault?.getAbstractFileByPath?.(path) : null;
    return Math.max(journal, Number(file?.stat?.mtime) || 0);
  }

  // The member filter a tab uses when it is shown: its remembered choice, else "Related to me".
  tabMember(tab) {
    if (tab === this.mode) return this.state.filters.assignee;
    return this.memberByTab.has(tab) ? this.memberByTab.get(tab) : DEFAULT_MEMBER;
  }

  // The member filter an opener that targets one item starts from: All when the tab is on All, else "Related to me";
  // the opener switches to All when that filter would hide the item.
  targetMember(tab) { return this.tabMember(tab) === "" ? "" : DEFAULT_MEMBER; }

  // Tab counts, each for its tab's member filter and the search, by the rules its list uses: open tasks, listed
  // mentions, reviews waiting for the reader, drafts and running votes (and, under "Related to me", votes that wait for
  // the reader) and discussion topics. Computed again only when the data or those inputs changed.
  renderCounts(snapshot, revisions) {
    const query = this.state.filters.query.trim().toLocaleLowerCase();
    const key = JSON.stringify([revisions, this.state.filters, TABS.map(([tab]) => this.tabMember(tab)), this.showSecondary, this.includeBroadcast, snapshot.actor, snapshot.available]);
    if (key === this.countsKey) return;
    this.countsKey = key;
    const counts = {
      tasks: () => this.visibleTasks(snapshot, "tasks", this.tabMember("tasks")).filter(task => !["done", "canceled"].includes(task.values.status) && !task.values.archived).length,
      mentions: () => this.visibleTasks(snapshot, "mentions", this.tabMember("mentions")).length,
      // Reviews waiting for the reader, whatever the member filter shows.
      reviews: () => this.reviewCount(snapshot),
      // Drafts and votes still running by the computed state: a vote past its effective deadline has ended, written or not.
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
    for (const [tab, node] of this.tabCounts) {
      let count = 0;
      try { count = snapshot.available ? counts[tab]() : 0; } catch { count = 0; }
      node.textContent = count ? String(count) : ""; node.hidden = !count;
    }
  }

  // Ballots, the team's vote settings, members and every decision's computed state, once per snapshot: lists and counts
  // ask for them many times.
  decisionContext(snapshot) {
    if (this.decisionCache?.snapshot === snapshot) return this.decisionCache;
    let ballots = [], team = null;
    try { ballots = this.plugin.provider()?.list("ballot") || []; } catch { ballots = []; }
    try { team = this.plugin.provider()?.team?.() || null; } catch { team = null; }
    const now = Date.now(), name = login => this.memberLabel?.(login) || `@${login}`;
    const states = new Map(snapshot.decisions.map(record => [record.id, decisionState(record, ballots, { team, now, name })]));
    this.decisionCache = { snapshot, ballots, team, now, states, members: snapshot.members || [] };
    return this.decisionCache;
  }

  // The Decisions member filter and search: "Related to me" by relevance.md's decision rule, a member avatar by the
  // decision's people (owner, eligible voters, editors). Comments are not a relation.
  decisionMatches(record, snapshot, context, member = this.state.filters.assignee, query = this.state.filters.query.trim().toLocaleLowerCase()) {
    if (member === "@me" ? !decisionRelated(record, snapshot.actor, { ...context, state: context.states.get(record.id) }) : !this.memberMatches(record, "decision", snapshot, [], member)) return false;
    if (this.state.filters.priority && record.values.priority !== this.state.filters.priority) return false;
    return !query || [record.values.title, ...(record.values.options || []).map(option => option.label)].some(text => String(text || "").toLocaleLowerCase().includes(query));
  }

  // Discussion topics for a member filter and search. Orbit Comments lists them; a member (or "Related to me") keeps the
  // topics posts-panel's postRelated finds for them: their comments, mentions of them by others, their records.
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

  // The logins a comment mentions, cached by its text (members change rarely; the cache is dropped with them).
  commentMentions(comment, members) {
    const roster = JSON.stringify(members);
    if (this.mentionRoster !== roster || (this.mentionCache?.size || 0) > 2000) { this.mentionRoster = roster; this.mentionCache = new Map(); }
    const text = String(comment.values?.text || "");
    if (!this.mentionCache.has(text)) this.mentionCache.set(text, mentions(text, members));
    return this.mentionCache.get(text);
  }

  // Active filters other than the member avatars, each removable in place.
  renderFilterChips(hiddenFilter) {
    this.filterChips.replaceChildren();
    const entries = [];
    if (this.state.filters.assignee === "@unassigned") entries.push(["assignee", t("Member"), t("Unassigned")]);
    if (this.state.filters.assignee === INVOLVED) entries.push(["assignee", t("Member"), t("All I am involved in")]);
    for (const field of ["status", "priority", "label", "project", "cycle"]) {
      const value = this.state.filters[field];
      if (!value || hiddenFilter(field)) continue;
      entries.push([field, t(FILTER_LABELS[field]), ["status", "priority"].includes(field) ? t(titleCase(value)) : field === "cycle" ? formatFrequency(value) : friendly(value)]);
    }
    for (const [field, name, value] of entries) {
      const chip = element(this.filterChips, "span", "orbit-ui-chip orbit-board-active-filter"); chip.dataset.tone = "accent";
      element(chip, "span", "orbit-board-active-filter-text").textContent = value ? t("{field}: {value}", { field: name, value }) : name;
      const remove = button(chip, "", () => this.clearFilter(field), "orbit-board-chip-remove");
      setIcon(remove, "x"); remove.title = t("Remove filter: {field}", { field: name }); remove.setAttribute("aria-label", remove.title);
    }
    this.filterChips.hidden = !entries.length;
  }

  // What the view shows, apart from the data: a redraw is needed when this or the data's revisions change.
  viewKey(snapshot) {
    return [this.mode, this.state, this.selectedViewId, this.sorts, this.layout, this.showSecondary, this.includeBroadcast, this.postsKind, this.postsStatus,
      this.postsHere ? this.plugin.lastNote || "" : "", snapshot.actor, snapshot.canWrite, snapshot.available, language()];
  }

  // A select a refresh skipped (it had focus) catches up when focus leaves it.
  staleControls() {
    if (!this.controlsStale) return;
    this.controlsStale = false; this.headerKey = null;
    this.renderData(false);
  }

  // Draws the view. `force` (every explicit change of the view) draws everything; a background refresh (force false)
  // draws the header only when the data or the view changed, and the list only when the data its tab shows changed
  // (TAB_DATA), so scans, syncs and actions that change nothing shown cost nothing.
  renderData(force = true) {
    // A host without revisions (no Board plugin around the view) redraws on every refresh.
    const snapshot = this.plugin.snapshot(), revisions = typeof this.plugin.revisions === "function" ? this.plugin.revisions() : null, view = this.viewKey(snapshot);
    force ||= !revisions;
    const headerKey = JSON.stringify([view, revisions]);
    const bodyKey = JSON.stringify([view, (TAB_DATA[this.mode] || []).map(name => revisions?.[name])]);
    const header = force || headerKey !== this.headerKey, body = force || bodyKey !== this.bodyKey;
    if (!header && !body) { this.refreshThreads(); return; }
    const tasks = ["tasks", "mentions"].includes(this.mode) ? this.visibleTasks(snapshot) : [];
    if (header) { this.renderHeader(snapshot, tasks, revisions); this.headerKey = headerKey; }
    if (body ? this.renderBody(snapshot, tasks) : (this.refreshThreads(), false)) this.bodyKey = bodyKey;
  }

  // Mounted threads follow their own changes; a refresh that redraws nothing still lets them check (they compare first).
  refreshThreads() {
    for (const entry of this.discussions.values()) entry.cleanup.refresh?.();
  }

  renderHeader(snapshot, tasks, revisions) {
    this.renderTeamHint();
    const mode = this.mode, tasksMode = mode === "tasks";
    this.search.placeholder = t(mode === "decisions" ? "Search decisions…" : mode === "mentions" ? "Search mentions…" : mode === "posts" ? "Search discussions…"
      : mode === "reviews" ? "Search reviews…" : "Search tasks…");
    for (const [id, tab] of this.tabs) tab.setAttribute("aria-current", String(mode === id));
    this.renderCounts(snapshot, revisions);
    this.board.setAttribute("aria-labelledby", this.tabs.get(mode)?.id || "");
    const memberFocus = this.memberBar.contains(this.contentEl.ownerDocument.activeElement) ? this.contentEl.ownerDocument.activeElement.dataset.member : null;
    this.memberBar.replaceChildren();
    const all = button(this.memberBar, "All", () => { this.state.filters.assignee = ""; this.renderData(); }, "orbit-board-pill");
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
    const workload = tasks.filter(task => !MENTION_KINDS.includes(task.nativeKind) && !SECONDARY_STATUSES.includes(task.values.status));
    const done = workload.filter(task => task.values.status === "done").length;
    this.progressBar.max = workload.length || 1; this.progressBar.value = done;
    this.progressText.textContent = t("{done} / {count} complete", { done, count: workload.length });
    this.progress.hidden = !tasksMode || !workload.length;
    this.newTask.hidden = !tasksMode;
    this.newTask.disabled = !snapshot.canWrite;
    this.saveView.disabled = !snapshot.canWrite;
    this.myTasks.textContent = t("Related to me");
    this.myTasks.setAttribute("aria-pressed", String(this.state.filters.assignee === "@me"));
    // Include @all matters only where a member filter narrows the Mentions tab.
    this.broadcastPill.hidden = mode !== "mentions" || !this.state.filters.assignee || this.state.filters.assignee === "@unassigned";
    this.broadcastPill.setAttribute("aria-pressed", String(this.includeBroadcast === true));
    this.broadcastPill.classList.toggle("is-selected", this.includeBroadcast === true);
    this.circlesButton.setAttribute("aria-pressed", String(this.compactMentions));
    // View options follow the active tab: layout, grouping and lifecycle lanes exist only for Tasks.
    this.layoutRow.hidden = this.groupRow.hidden = this.secondaryRow.hidden = !tasksMode;
    for (const [id, control] of this.groupButtons) control.setAttribute("aria-pressed", String(this.state.groupBy === id));
    const active = this.contentEl.ownerDocument.activeElement;
    if ([this.sort, this.saved, ...Object.values(this.filters)].includes(active)) this.controlsStale = true;
    options(this.sort, SORTS[mode], this.sortFor(mode), true);
    this.sort.disabled = SORTS[mode].length < 2;
    this.secondaryInput.checked = this.showSecondary; this.circlesInput.checked = this.compactMentions;
    const hiddenFilter = field => field !== "assignee" && (["posts", "reviews"].includes(mode) || ["decisions", "mentions"].includes(mode) && field !== "priority");
    for (const [field, control] of Object.entries(this.filters)) control.parentNode.hidden = hiddenFilter(field);
    this.renderFilterChips(hiddenFilter);
    this.banner.hidden = snapshot.canWrite;
    this.banner.textContent = t(snapshot.reason);
    const quarantined = snapshot.quarantined || [];
    this.quarantineLine.hidden = !quarantined.length;
    this.quarantineLine.textContent = quarantined.length ? t("These notes cannot be read and are skipped until they are fixed: {names}", {
      names: quarantined.map(path => friendly(String(path).split("/").at(-1).replace(/\.md$/i, ""))).join(language() === "en" ? ", " : "、") }) : "";
    if (quarantined.length) this.quarantineLine.title = quarantined.join("\n");
    this.diagnostics.hidden = snapshot.errors.length === 0;
    this.diagnosticBody.textContent = friendly(display(snapshot.errors));
    const filterOptions = {
      assignee: [["", "All members"], ["@me", "Me"], ...(mode === "reviews" ? [[INVOLVED, "All I am involved in"]] : []), ["@unassigned", "Unassigned"], ...memberEntries(snapshot)],
      status: [["", "All statuses"], ...STATUSES.map((id) => [id, titleCase(id)]), ["archived", "Archived"]],
      priority: [["", "All priorities"], ...PRIORITIES.map((id) => [id, titleCase(id)])],
    };
    for (const field of ["label", "project", "cycle"]) {
      const values = [...new Set(snapshot.tasks.filter((task) => !conflicted(task)).flatMap((task) => field === "label" ? task.values.labels || [] : [task.values[field]]).filter(Boolean))].sort();
      filterOptions[field] = [["", t({ label: "All labels", project: "All projects", cycle: "All cycles" }[field])], ...values.map((value) => [value, field === "cycle" ? formatFrequency(value) : friendly(value)])];
    }
    for (const [field, control] of Object.entries(this.filters)) options(control, filterOptions[field], this.state.filters[field], true);
    options(this.saved, [["", "Unsaved view"], ...snapshot.views.map((view) => [view.id, `${friendly(view.values.name) || t("Unnamed view")}${conflicted(view) ? ` · ${t("Conflict")}` : ""} · ${view.values.owner ? `@${view.values.owner}` : t("Unknown")}`, conflicted(view)])], this.selectedViewId, true);
    const selected = snapshot.views.find((view) => view.id === this.selectedViewId);
    this.viewState.textContent = t(selected ? conflicted(selected) ? "Saved view has conflicts; current filters kept." : same(selected.values.filters, this.state.filters) && selected.values.groupBy === this.state.groupBy && selected.values.sortBy === this.state.sortBy ? "Shared" : "Modified locally" : "Filters stay local until saved");
    this.conflicts.replaceChildren();
    const conflicts = snapshot.tasks.filter(conflicted);
    this.conflicts.hidden = conflicts.length === 0;
    if (conflicts.length) {
      const text = element(this.conflicts, "div", "orbit-board-conflict-text");
      element(text, "strong", "", "Needs resolution");
      element(text, "span", "orbit-board-help", "Outside board counts and filters. Resolve concurrent fields before moving or editing these tasks.");
      const list = element(this.conflicts, "div", "orbit-board-conflict-actions");
      for (const task of conflicts) asyncButton(this.plugin, list, taskTitle(task), () => this.plugin.openTask(task.id), "orbit-ui-btn mod-small");
    }
  }

  // The list of the active tab. Returns false when the draw waits (a drag in progress, an IME composition in a thread),
  // so the next refresh draws it.
  renderBody(snapshot, tasks) {
    const mode = this.mode, tasksMode = mode === "tasks";
    // Keep the native drag source mounted until drop/dragend; actions still revalidate the live provider.
    if (this.plugin.dragged) return false;
    // Moving a discussion editor cancels an IME composition; compositionend renders the deferred refresh.
    this.renderDeferred = [...this.discussions.values()].some(entry => entry.cleanup.composing);
    if (this.renderDeferred) return false;
    const document = this.contentEl.ownerDocument, active = document.activeElement;
    const focusedKey = this.board.contains(active) ? active.dataset.focusKey :
      !active || active === document.body || active === document.documentElement ? this.pendingFocusKey : null;
    this.pendingFocusKey = null;
    // Lists draw far enough to include the focused control and the item an opener asked for.
    this.focusTargets = [focusedKey, this.focusPost && `${this.focusPost.kind}:${this.focusPost.id}`, this.focusReview && `review:${this.focusReview}`].filter(Boolean);
    const retainedFocus = [...this.discussions.values()].some(entry => entry.host.contains(active)) ? active : null;
    const selection = retainedFocus?.tagName === "TEXTAREA" ? [retainedFocus.selectionStart, retainedFocus.selectionEnd, retainedFocus.selectionDirection] : null;
    // Lanes scroll on their own; remember each lane body's offset by its group (or position) so a refresh does not jump.
    const scrollLeft = this.board.scrollLeft, scrollTop = this.board.scrollTop;
    const laneBodies = () => [...this.board.querySelectorAll(".orbit-board-lane")].map((lane, index) => [lane.dataset.group ?? String(index),
      [...lane.children].find(node => node.classList?.contains("orbit-board-lane-body"))]);
    const laneScroll = new Map(laneBodies().map(([key, body]) => [key, body?.scrollTop || 0]));
    for (const entry of this.discussions.values()) { entry.used = false; entry.host.remove(); }
    this.dropSentinels();
    if (this.cardsOwner) this.removeChild(this.cardsOwner);
    this.cardsOwner = new Component(); this.addChild(this.cardsOwner);
    this.board.replaceChildren();
    // Single lists by default: one scroll region (is-scroll). The Tasks board layout switches to is-lanes.
    this.board.className = `orbit-board-columns is-scroll${tasksMode && this.layout === "board" ? "" : " is-list"}`;
    this.board.dataset.mode = mode;
    const finish = () => {
      for (const [key, entry] of this.discussions) if (!entry.used) { entry.cleanup(); this.discussions.delete(key); }
      this.board.scrollLeft = scrollLeft; this.board.scrollTop = scrollTop;
      for (const [key, body] of laneBodies()) if (body && laneScroll.get(key)) body.scrollTop = laneScroll.get(key);
      if (retainedFocus && this.board.contains(retainedFocus)) { retainedFocus.focus({ preventScroll: true }); if (selection) retainedFocus.setSelectionRange(...selection); }
      for (const [id, control] of this.layoutButtons) control.setAttribute("aria-pressed", String(this.layout === id));
      this.focusTargets = [];
    };
    if (!snapshot.available) {
      element(this.board, "p", "orbit-ui-empty orbit-board-empty", "Enable Orbit Identity and refresh your Git identity to join the workspace.");
      finish(); return true;
    }
    if (mode === "decisions") this.renderDecisions(snapshot);
    else if (mode === "reviews") this.renderReviews(snapshot);
    else if (mode === "mentions") this.renderMentions(tasks, snapshot);
    else if (mode === "posts") this.renderPosts(snapshot);
    else this.renderTasks(tasks, snapshot);
    finish();
    // The Posts panel switches its kind filter itself; keep the choice per device like the View options.
    if (this.plugin.prefs && ((this.postsKind && this.postsKind !== this.plugin.prefs.postsKind) || (this.postsStatus && this.postsStatus !== this.plugin.prefs.postsStatus))) this.savePrefs();
    // Every panel marks its controls with data-focus-key so keyboard focus survives a refresh.
    if (focusedKey && !retainedFocus) {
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
    // A vote without a voter list is open to every member, so it concerns each of them.
    if (kind === "decision" && !(record.values.eligible || []).length) return true;
    const members = (snapshot.members || []).map(item => ({ id: item.id, label: item.values?.label, aliases: item.values?.aliases || [] }));
    return record.values.owner === member || participants.includes(member) || comments.some(comment =>
      comment.values.owner === member || mentions(comment.values.text || "", members).includes(member));
  }

  // limit keeps compact rows on one line (the rest become +N); placeholder: false omits the empty-assignee "+" bubble.
  renderPeople(parent, assigned, snapshot, choose, { limit = Infinity, placeholder = true } = {}) {
    const people = element(parent, "span", "orbit-board-people"), api = this.plugin.provider();
    const entries = memberIndex(snapshot), members = entries;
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
Object.assign(OrbitBoardView.prototype, tasksPanel, mentionsPanel, reviewsPanel, decisionsPanel, postsPanel, whiteboardPanel);

// The Board view that owns a control, or the active Board view for control-less actions such as drops.
function statusView(plugin, control) {
  const workspace = plugin.app?.workspace;
  const views = (workspace?.getLeavesOfType?.(VIEW_TYPE) || []).map(leaf => leaf.view).filter(view => typeof view?.showStatus === "function");
  if (control) return views.find(view => view.contentEl?.contains?.(control)) || null;
  const active = workspace?.getActiveViewOfType?.(OrbitBoardView);
  return views.includes(active) ? active : null;
}

// Notes the workspace quarantined (Identity 0.1.0-dev.5: unreadable notes keep their last records and refuse writes to
// themselves only), as paths, or null from an older workspace, which stops every write while it reports any diagnostic.
function quarantined(api) {
  const service = api?.workspace, value = service?.quarantined;
  if (value === undefined) return null;
  let list;
  try { list = typeof value === "function" ? value.call(service) : value; } catch { return []; }
  const items = list instanceof Map ? [...list.keys()] : list instanceof Set ? [...list] : Array.isArray(list) ? list : [];
  return [...new Set(items.map(item => typeof item === "string" ? item : item?.path).filter(path => typeof path === "string" && path))].sort();
}
const workspaceBlocks = api => quarantined(api) === null && (api?.workspace?.diagnostics || []).length > 0;
// One number per Identity instance, so a reloaded provider redraws everything.
const providers = new WeakMap();
let providerSerial = 0;

class OrbitBoardPlugin extends Plugin {
  async onload() {
    this.logger = createLogger(this.app, { plugin: this.manifest?.id || "orbit-board", build: this.manifest?.version });
    configureI18n(() => this.app.plugins?.plugins?.["orbit-identity"]?.settings?.language || "zh-CN");
    // Admins (Identity 0.0.9+) pass the owner-only checks; an older permissions module has no resolver to set.
    permissions.configurePermissions?.({ isAdmin: login => { try { return this.app.plugins?.plugins?.["orbit-identity"]?.api?.isAdmin?.(login) === true; } catch { return false; } } });
    this.active = true;
    this.drafts = new Map();
    this.subscribers = new Set();
    this.modals = new Set();
    this.dragged = null;
    // Counts of the change events whose source has no revision of its own (revisions()).
    this.serials = { workspace: 0, journal: 0, identity: 0, comments: 0, moves: 0, lifecycle: 0, reviews: 0, layout: 0, boardLayout: 0 };
    // View options are per device; read them before any Board view is created.
    this.prefs = prefsFrom(null);
    try { if (typeof this.loadData === "function") this.prefs = prefsFrom(await this.loadData()); } catch { /* Unreadable local data keeps the defaults. */ }
    this.teamPrefs = this.prefs;
    // Store paths (the task Bases file, decision notes) follow the vault's store layout; a switch redraws the views.
    await followLayout(this, () => this.changed("layout"));
    // The role or the policy changed: the View options hint follows.
    this.registerEvent(this.app.workspace.on("orbit-sync:team-settings", () => {
      for (const leaf of this.app.workspace.getLeavesOfType?.(VIEW_TYPE) || []) leaf.view?.renderTeamHint?.();
    }));
    this.registerView(VIEW_TYPE, (leaf) => new OrbitBoardView(leaf, this));
    this.registerEvent(this.app.workspace.on("orbit-collab:changed", () => this.changed("journal")));
    this.registerEvent(this.app.workspace.on("orbit-identity:changed", () => this.changed("identity")));
    this.registerEvent(this.app.workspace.on("orbit-workspace:changed", () => this.changed("workspace")));
    this.registerEvent(this.app.workspace.on("orbit-comments:changed", () => this.changed("comments")));
    // Notify's rows give the Mentions order (latest mention notification); only a Mentions view whose order changed redraws.
    this.registerEvent(this.app.workspace.on("orbit-notify:changed", () => {
      for (const leaf of this.app.workspace.getLeavesOfType?.(VIEW_TYPE) || []) leaf.view?.mentionTimesChanged?.();
    }));
    // Renamed or moved documents: related documents and source notes show and open at their current paths.
    this.registerEvent(this.app.workspace.on("orbit-moves:changed", () => this.changed("moves")));
    // A page deleted or restored (Identity's document lifecycle): what it held leaves or comes back.
    this.registerEvent(this.app.workspace.on("orbit-identity:lifecycle", () => this.changed("lifecycle")));
    // Reviews: steps taken here, and front matter edits of review pages by agents or other devices.
    this.registerEvent(this.app.workspace.on("orbit-reviews:changed", () => this.changed("reviews")));
    // Whiteboard positions arrived or changed (Identity, when the fold of the board's position files changes).
    this.registerEvent(this.app.workspace.on("orbit-board-layout:changed", () => this.changed("boardLayout")));
    this.reviewSignatures = new Map();
    const cache = this.app.metadataCache, vault = this.app.vault;
    if (typeof cache?.on === "function") this.registerEvent(cache.on("changed", (file, data, metadata) => this.reviewPageChanged(file?.path, metadata?.frontmatter)));
    if (typeof vault?.on === "function") {
      this.registerEvent(vault.on("delete", file => this.reviewPageChanged(file?.path, null)));
      this.registerEvent(vault.on("rename", (file, previous) => { this.reviewPageChanged(previous, null); this.reviewPageChanged(file?.path, cache?.getFileCache?.(file)?.frontmatter); }));
    }
    // A ready or unloading Comments instance replaces every rendered thread.
    this.registerEvent(this.app.workspace.on("orbit-comments:ready", () => this.commentsChanged(false)));
    this.registerEvent(this.app.workspace.on("orbit-comments:unload", () => this.commentsChanged(true)));
    registerBoardBase(this);
    // The note last open in an editor: the Discussions tab's "This note" filter follows it (only that filter redraws).
    this.lastNote = this.app.workspace.getActiveFile?.()?.path || "";
    this.registerEvent(this.app.workspace.on("file-open", file => {
      if (!file || file.extension?.toLowerCase?.() !== "md" || file.path === this.lastNote) return;
      this.lastNote = file.path;
      for (const leaf of this.app.workspace.getLeavesOfType?.(VIEW_TYPE) || []) if (leaf.view?.mode === "posts" && leaf.view.postsHere) leaf.view.refreshSafely?.();
    }));
    // obsidian://orbit-board?member=<login>&panel=tasks, &task=<id> for one task's details, or &review=<path> for a review
    // card; a link without vault opens in the current vault.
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
    // openTask(id, { commentId }) and openThread({ topicKind, topicId, commentId }) resolve true once the target is shown,
    // false after an inline error, so callers (Notify) mark a row read only after navigation succeeded.
    this.api = { version: 1, openTask: (id, options) => this.run("Open task", () => this.openTask(id, options)),
      openThread: options => this.run("Open discussion", () => this.openThread(options)),
      // panel: tasks (default), mentions, decisions or posts; Identity's profile opens Mentions this way.
      openForMember: (member, panel) => this.openForMember(member, panel),
      openDiscussion: (id, options) => this.openDiscussion(id, options),
      // Without a member: a search (Comments' "all comments" of a note) shows everyone's threads, else the tab's default.
      openPosts: async ({ member, text = "" } = {}) => {
        const view = await this.openBoard();
        if (view) { view.state.filters.query = text; if (view.search) view.search.value = text; view.selectTab("posts", member ?? (text ? "" : undefined)); }
      },
      // The Reviews tab; with a page path, scrolled to and highlighting that page's card.
      openReviews: path => this.openReviews(path),
      personalLink: member => this.personalLink(member),
      query: filters => this.provider()?.workspace?.query(filters) || [],
      createTask: values => this.provider().workspace.createTask(values),
      updateTask: (id, patch, options) => this.provider().mutate("task", id, patch, options),
      history: (id, limit) => this.provider().workspace.history(id, limit),
      exportCanvas: async (ids, options) => (await this.readyProvider(true)).workspace.exportCanvas(ids, options),
    };
  }

  // Obsidian calls this when data.json changed on disk (Orbit Sync applying the team settings): open boards follow at
  // once. Each member still sees their own panels, since no stored option names a member. Unreadable data is ignored.
  async onExternalSettingsChange() {
    if (!this.active || typeof this.loadData !== "function") return;
    let prefs;
    try { prefs = prefsFrom(await this.loadData()); } catch { return; }
    // Compared with the last team values read, so session-only adjustments are reset when the team view changes.
    if (!this.active || (JSON.stringify(prefs) === JSON.stringify(this.prefs) && JSON.stringify(prefs) === JSON.stringify(this.teamPrefs))) return;
    this.prefs = prefs; this.teamPrefs = prefs;
    for (const leaf of this.app.workspace.getLeavesOfType?.(VIEW_TYPE) || []) {
      try { leaf.view?.applyPrefs?.(prefs); } catch (error) { console.error("orbit-board: could not apply view options", error); }
    }
  }

  // Saves are serialized so a quick series of toggles lands in order.
  savePrefs(prefs) {
    this.prefs = prefsFrom(prefs);
    // A member under a team view (Orbit Sync manages Board's settings and this device may not change them): the change
    // lasts for this session only. No data.json write, so Orbit Sync has nothing to undo and shows no notice.
    if (typeof this.saveData !== "function" || this.teamLocked()) return;
    this.saving = (this.saving || Promise.resolve()).then(() => this.active ? this.saveData(this.prefs) : undefined)
      .catch(error => console.error("orbit-board: could not save view options", error));
  }

  // True when Orbit Sync manages Board's settings as team settings and this device (a member's) may not change them.
  teamLocked() { const team = teamSettings(this.app, "orbit-board"); return Boolean(team?.managed && !team.editable); }

  provider() {
    const api = this.app.plugins?.plugins?.["orbit-identity"]?.api;
    return api?.version === 1 && api.workspace?.version === 1 ? api : null;
  }

  // snapshot().canWrite without listing (and copying) every record: an actor, no journal errors and a workspace that
  // does not block writes (quarantined notes refuse writes to themselves only).
  canWrite() {
    const api = this.provider();
    if (!api) return false;
    try { return Boolean(api.getActor()) && api.errors().length === 0 && !workspaceBlocks(api); } catch { return false; }
  }

  // A change event: its count goes up (for sources without a revision of their own) and the views refresh.
  changed(source) {
    if (this.serials && source in this.serials) this.serials[source]++;
    this.notify();
  }

  // The revision of each data source the Board draws: the workspace's and the journal's own revisions where Identity
  // has them (0.1.0-dev.5 and 0.1.0), else the count of their change events; the other sources by their events.
  revisions() {
    const api = this.provider(), serials = this.serials || {}, revisions = { ...serials };
    if (api && !providers.has(api)) providers.set(api, ++providerSerial);
    revisions.provider = api ? providers.get(api) : 0;
    try { if (Number.isFinite(api?.workspace?.revision)) revisions.workspace = `r${api.workspace.revision}`; } catch { /* Event counts stay. */ }
    try { if (typeof api?.journalRevision === "function") revisions.journal = `r${api.journalRevision()}`; } catch { /* Event counts stay. */ }
    return revisions;
  }

  // One snapshot per data revision and actor: the views, the dialogs and every action ask for it, and listing copies
  // every record.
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

  // Decisions as the Board lists them: a document-bound decision of a deleted page (the review decision of a deleted
  // agent page, or one whose block lived only in deleted pages) reads as archived, with `archived.derived`
  // "document-deleted", so it leaves the lanes and counts for the Archived group at the end of Closed. Nothing is written,
  // and a restored page brings it back.
  liveDecisions(records) {
    const lifecycle = documentLifecycle(this.app);
    if (!lifecycle) return records;
    return records.map(record => record?.archived ? record : documentArchived(record, boundDecision(this.app, record, lifecycle)));
  }

  // Identity's stores, refreshed before an action. A refresh that finds something new fires its own change events, so
  // nothing redraws here.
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

  // Dispose the threads of the previous Comments instance first, then re-render views and remount dialog threads.
  commentsChanged(unloading) {
    if (unloading) retireComments(this.app);
    for (const leaf of this.app.workspace.getLeavesOfType?.(VIEW_TYPE) || []) { leaf.view?.disposeDiscussions?.(); leaf.view?.invalidate?.(); }
    this.changed("comments");
  }

  subscribe(callback) {
    this.subscribers.add(callback);
    return () => this.subscribers.delete(callback);
  }

  // Subscribers run on every background refresh, so failures are logged and shown inline, never as toasts. One change
  // fires several workspace events; views refresh once per animation frame for all of them (0.1.0), and redraw only
  // what changed (renderData).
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

  // Errors of actions started inside a Board view go to that view's status line; other callers keep a Notice. Views and
  // dialogs refresh after every action, and redraw only what changed (a no-op action draws nothing); a failed action
  // redraws its view, whose controls may show an input that was not saved.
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
      // Permissions: the owner and the team's admins (front matter, which every build reads; no journal gate).
      const policy = item => (permissions.canChangePolicy || ((value, actor) => canEdit(value, actor) && (value.values || value).owner === actor))(item, api.getActor());
      control.disabled = !this.canWrite() || !canEdit(record, api.getActor()) || (field === "permission" && !policy(record));
      control.addEventListener("change", () => { void this.run("Update document properties", async () => {
        const value = control.value, live = await this.readyProvider(true), current = live.get("task", record.id);
        if (!current || !canEdit(current, live.getActor()) || (field === "permission" && !policy(current))) throw new Error("Only the explicit owner can change document permissions.");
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

  // Opens the task's details dialog in the same vault; used by "Copy link" on cards.
  taskLink(id) {
    return `obsidian://orbit-board?vault=${encodeURIComponent(this.app.vault.getName())}&task=${encodeURIComponent(id)}`;
  }

  // Opens the Board's Reviews tab on that page's card.
  reviewLink(path) {
    return `obsidian://orbit-board?vault=${encodeURIComponent(this.app.vault.getName())}&review=${encodeURIComponent(path)}`;
  }

  // The Reviews tab; a page path is scrolled to and flashed, with the search cleared and the member filter on @me when
  // that lists the page, else on All, so it shows.
  async openReviews(path = "") {
    if (path && (typeof path !== "string" || !safeNotePath(path))) throw new Error("Unsafe note path. Use an existing vault-relative Markdown path.");
    const view = await this.openBoard();
    if (!view) return null;
    let member;
    if (path) {
      view.focusReview = path;
      view.state.filters.query = ""; if (view.search) view.search.value = "";
      member = view.targetMember("reviews");
      if (member && !view.reviewListed?.(path, member)) member = view.reviewListed?.(path, INVOLVED) ? INVOLVED : "";
    }
    view.selectTab("reviews", member);
    return view;
  }

  // Front matter edits reach the Board through the metadata cache; only changes of a page's review state re-render.
  reviewPageChanged(path, frontmatter) {
    if (!path) return;
    let signature = "";
    try { signature = frontmatter ? JSON.stringify(reviewState(frontmatter) || "") : ""; } catch { signature = ""; }
    if ((this.reviewSignatures.get(path) || "") === signature || (!signature && !this.reviewSignatures.has(path))) return;
    if (signature) this.reviewSignatures.set(path, signature); else this.reviewSignatures.delete(path);
    clearTimeout(this.reviewTimer);
    this.reviewTimer = setTimeout(() => { if (this.active) this.notify(); }, 200);
  }

  // Personal board links: one member, filters reset, Tasks unless the link names another list.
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

  // Converting a mention or request opens the task editor prefilled from it; null means the person cancelled.
  async promote(record) {
    const api = await this.readyProvider(true), current = api.get("task", record.id);
    if (!current || conflicted(current) || !same(current.heads, record.heads)) throw new Error("This source changed. Refresh and review it before creating a personal task.");
    return openConvertTask(this, current);
  }

  // "Link to task": a mention joins an existing task (in a member task note) instead of becoming a new one. The task
  // picker lists formal tasks; tasks outside member task notes, or that the member may not edit, show why they cannot
  // take it. A refusal shows in the picker.
  async linkMention(record) {
    const api = await this.readyProvider(true), current = api.get("task", record.id);
    if (!current || conflicted(current) || !same(current.heads, record.heads)) throw new Error("This mention changed. Refresh and review it before linking it.");
    const actor = api.getActor(), tasks = this.snapshot().tasks.filter(task => !MENTION_KINDS.includes(task.nativeKind) && !conflicted(task));
    const describe = task => !task.source?.personal ? { ...taskItem(task), disabled: true, hint: t("Only tasks in member task notes can link mentions.") }
      : !canEdit(task, actor) ? { ...taskItem(task), disabled: true, hint: t("You do not have permission to edit this item.") } : taskItem(task);
    pickTasks(this.app, { tasks, title: t("Link to task"), applyLabel: t("Link"), describe, onApply: async id => {
      const live = await this.readyProvider(true), task = live.get("task", id);
      if (!task) throw new Error("Native task not found; refresh the watched folders.");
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
          const card = [...leaf.view.contentEl.querySelectorAll(".orbit-board-card, .orbit-board-mention-row, .orbit-board-compact-row, .orbit-board-thread")].find(card => card.dataset.orbitTopicId === id && card.dataset.orbitTopicKind === "task");
          if (card) return card;
        }
        return null;
      };
      // With no card on screen to anchor to, the task's details dialog carries the same thread.
      if (!find()) return this.openTask(id);
      anchor = find; anchor.ownerDocument = find()?.ownerDocument;
    }
    return comments.openDiscussion({ app: this.app, owner: this, anchor, drafts: this.drafts, topicKind: "task", topicId: id, sourcePath: record.source?.path || record.values.note || "" });
  }

  // options.commentId: the details dialog opens with the discussion scrolled to that comment and flashed.
  async openTask(id, options = {}) {
    const api = await this.readyProvider();
    // An indexed task is checked without copying it (workspace.has, 0.1.0-dev.5); a journal task is read.
    const known = typeof id === "string" && ((typeof api.workspace?.has === "function" && api.workspace.has(id)) || Boolean(api.get("task", id)));
    if (!known) throw new Error("Task not found in the current shared journal. Refresh and review the source.");
    new TaskDetailModal(this, id, { commentId: options?.commentId }).open();
  }

  // The Posts tab on one topic: kind and search filters cleared and the member filter on @me when that lists the
  // topic, else on All, so it shows; its document group opened, the card
  // scrolled into view and flashed, and with commentId that comment flashed in the card's thread. A topic the tab
  // cannot show (Orbit Comments off, the thread gone) opens where it lives instead: a document thread in its note, a
  // task or decision in its details.
  async openThread({ topicKind = "document", topicId = "", commentId = "" } = {}) {
    const kind = { mention: "task", request: "task" }[topicKind] || topicKind;
    if (!["task", "decision", "document"].includes(kind) || typeof topicId !== "string" || !topicId) throw new Error("This discussion is unavailable.");
    const view = await this.openBoard();
    if (view) {
      view.postsKind = "all"; view.postsStatus = "all"; view.postsHere = false;
      view.state.filters.query = ""; if (view.search) view.search.value = "";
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
    // A stored path of a document that moved since opens the document where it lives now.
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
    // An open board stays open: Obsidian opens its tab again when the plugin loads again (an update through Orbit Sync).
  }
}

module.exports = OrbitBoardPlugin;
