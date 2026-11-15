"use strict";

// Orbit Board: the person's tasks (list, table, board and whiteboard layouts) and the pages that wait for their review,
// in one view with two tabs. The record service (Orbit Personal) holds the data; the Board reads it through
// app.plugins.plugins["orbit-personal"].api on every use and writes tasks through its workspace.
const { Plugin, ItemView, Notice, TFile, Component } = require("obsidian");
const kit = require("../../../../orbit-core/ui/ui-kit");
const { t, configureI18n, registerCatalogs, language } = require("../../../../orbit-core/runtime/i18n");
const { createLogger } = require("../../../../orbit-core/runtime/diagnostics");
const { frameBatched } = require("../../../../orbit-core/runtime/schedule");
const { getCapability } = require("../../../../orbit-core/runtime/capabilities");
const { PAGE, nextCount, sentinel } = require("../../../../orbit-core/ui/windowed-list");
const { reviewState } = require("../../../core/review-state");
const { VIEW_TYPE, element, friendly, matches, compareTasks, isTodo } = require("./ui");
const { TaskEditorModal, TaskDetailModal } = require("./task-modals");
const { tasksPanel } = require("./tasks-panel");
const { reviewsPanel } = require("./reviews-panel");
const { whiteboardPanel } = require("./whiteboard-panel");
const { viewOptions, TABS, defaultsFrom } = require("./view-options");

registerCatalogs([
  require("../../../../orbit-core/locales/personal/common"),
  require("../../../../orbit-core/locales/personal/board"),
  require("../../../../orbit-core/locales/personal/tasks"),
  require("../../../../orbit-core/locales/personal/reviews"),
  require("../../../../orbit-core/locales/personal/ui-dialogs"),
]);

// The data each tab draws (the Board's redraw key): a change elsewhere updates the tab counts but not the list.
// `boardLayout` only belongs to the whiteboard layout (`PERF-10`).
const TAB_DATA = {
  tasks: ["provider", "service", "workspace"],
  reviews: ["provider", "service", "reviews"],
};
let viewSerial = 0;
// The interface language of the record service's settings.
function languageOf(app) {
  try {
    return getCapability(app, "store")?.preferences?.()?.language
      || app?.plugins?.plugins?.["orbit-personal"]?.api?.preferences?.().language
      || "zh-CN";
  } catch { return "zh-CN"; }
}

class OrbitBoardView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    this.app = plugin.app || this.app;
    // The search belongs to this view; grouping and the Tasks sort are view choices (view-options.js).
    const view = this;
    this.state = { filters: { query: "" },
      get groupBy() { return view.opt("groupBy", "tasks"); }, set groupBy(value) { view.setOpt("groupBy", value, "tasks"); },
      get sortBy() { return view.opt("sort", "tasks"); }, set sortBy(value) { view.setOpt("sort", value, "tasks"); } };
    this.mode = "tasks";
    // Subtasks folded under their parent, for this session. Group folds are view choices.
    this.folded = new Map();
    this.uid = `orbit-board-${++viewSerial}`;
    // Rows drawn per list (windowed-list.js) and the end markers of the lists on screen.
    this.pages = new Map(); this.sentinels = [];
    // In-place edits not written yet: the row shows them until the task's revision changes (tasks-panel.js).
    this.optimistic = new Map();
  }

  get layout() { return this.opt("layout", "tasks"); }
  set layout(value) { this.setOpt("layout", value, "tasks"); }

  getViewType() { return VIEW_TYPE; }
  getDisplayText() { return t("Orbit Board"); }
  getIcon() { return "kanban-square"; }

  async onOpen() {
    const root = this.contentEl;
    root.replaceChildren();
    root.classList.add("orbit-board");
    this.buildHeader(root);
    // Errors from explicit Board actions appear here instead of a corner toast; confirmations fade on their own.
    this.statusLine = element(root, "div", "orbit-board-status orbit-ui-banner");
    this.statusLine.dataset.tone = "error"; this.statusLine.setAttribute("role", "alert"); this.statusLine.hidden = true;
    this.statusText = element(this.statusLine, "span", "orbit-board-status-text");
    kit.iconButton(this.statusLine, { icon: "x", label: t("Dismiss"), size: "small", onClick: () => this.showStatus("") });
    // A status held by the pointer or focus fades once both have left it.
    this.statusLine.addEventListener("pointerleave", () => this.releaseStatus());
    this.statusLine.addEventListener("focusout", event => { if (!this.statusLine.contains(event.relatedTarget)) this.releaseStatus(); });
    this.banner = element(root, "div", "orbit-board-banner orbit-ui-banner");
    this.banner.dataset.tone = "warning"; this.banner.setAttribute("role", "status");
    // Notes the record service could not read: one line naming them; everything else stays writable.
    this.quarantineLine = element(root, "div", "orbit-board-quarantine orbit-ui-banner");
    this.quarantineLine.dataset.tone = "warning"; this.quarantineLine.setAttribute("role", "status"); this.quarantineLine.hidden = true;
    this.diagnostics = element(root, "details", "orbit-board-diagnostics");
    element(this.diagnostics, "summary", "", "Diagnostics · originals are never changed by the board");
    this.diagnosticBody = element(this.diagnostics, "pre", "orbit-board-plain");
    // The content region: the only part that scrolls. Panels mark it is-scroll (one list) or is-lanes (side by side).
    this.board = element(root, "div", "orbit-board-columns is-scroll");
    this.board.setAttribute("role", "region");
    this.unsubscribe = this.plugin.subscribe(() => this.refreshSafely());
    this.renderData();
    if (this.plugin.provider()) await this.plugin.run("Refresh board", async () => { await this.plugin.readyProvider(); this.plugin.notify(); }, null, this);
  }

  // The interface language changed: the view is drawn again from the start, and the tab's title follows.
  async relabel() {
    this.onClose();
    // Controls that the view keeps between redraws are built again with the new texts.
    this.clearChips = null;
    await this.onOpen();
    this.titleEl?.setText?.(this.getDisplayText());
    this.leaf.updateHeader?.();
  }

  // Typing redraws once the typing pauses (the search control's delay), never per keystroke or mid-composition.
  applySearch() {
    if (!this.search || this.state.filters.query === this.search.value) return;
    this.state.filters.query = this.search.value; this.renderData();
  }
  setSearch(text) {
    this.state.filters.query = String(text ?? "");
    this.searchControl?.set(this.state.filters.query);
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

  // The next notify redraws everything (the defaults of data.json changed).
  invalidate() { this.headerKey = this.bodyKey = this.frame = null; }

  // The visible tasks as a new canvas in Orbit's canvas folder, opened in a new tab.
  exportCanvas() {
    if (this.mode !== "tasks") throw new Error("Choose the Tasks tab to export to Canvas.");
    const ids = this.visibleTasks(this.plugin.snapshot()).map(record => record.id);
    return this.plugin.readyProvider(true).then(async api => {
      const result = await api.workspace.exportCanvas(ids, { title: t("Orbit tasks") });
      const file = this.app.vault.getAbstractFileByPath(result.path);
      if (file) await this.app.workspace.getLeaf("tab").openFile(file);
    });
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
      this.showStatus(t("The board could not be drawn. Refresh it and review the diagnostics."));
    }
  }

  // tone: error (stays until dismissed or replaced), info or success (fade after a few seconds). action { label, run }
  // adds one button after the text (label shown as given; run's errors go to this line); such a status stays about
  // 8 s, and longer while the pointer or keyboard focus is on the line.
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

  // A link that opens a tab clears the search; the choices of a visit (a page under review that must show) end when the
  // person leaves the tab.
  selectTab(mode, { reset = false } = {}) {
    if (!TABS.some(([id]) => id === mode)) return;
    if (mode !== this.mode) this.endVisit(this.mode);
    this.mode = mode;
    if (reset) this.setSearch("");
    this.renderData();
  }

  onClose() {
    clearTimeout(this.statusTimer);
    // Whiteboard moves not saved yet are written when the view closes.
    if (this.wb?.pending.size) void this.wbSave();
    this.wbCleanup?.();
    this.dropSentinels();
    this.taskList?.dispose(); this.taskList = null;
    this.laneList?.dispose(); this.laneList = null;
    this.reviewDom?.dispose(); this.reviewDom = null;
    this.unsubscribe?.();
    if (this.cardsOwner) this.removeChild(this.cardsOwner);
    this.contentEl.replaceChildren();
  }

  // The tasks the Tasks tab lists: the tasks of the task list, and the checkboxes of the notes while the switch is on;
  // the filters and the search apply. `display` false ignores Show done and Show canceled (the progress counts every task
  // the filters keep).
  visibleTasks(snapshot, { display = true } = {}) {
    const own = this.filtersOf("tasks"), todos = this.opt("todos", "tasks") === true;
    const filters = { status: own.status || [], priority: own.priority || [], labels: own.labels || [], project: own.project || [], due: own.due || [], query: this.state.filters.query };
    const statuses = filters.status;
    const showDone = Boolean(this.opt("showDone", "tasks")), showCanceled = Boolean(this.opt("showCanceled", "tasks"));
    const sortBy = this.state.sortBy, dir = this.direction();
    const slot = display ? "shown" : "all";
    const memoKey = JSON.stringify([todos, showDone, showCanceled, sortBy, dir, filters]);
    if (this._visibleMemo?.tasksRef !== snapshot.tasks || this._visibleMemo?.key !== memoKey) {
      this._visibleMemo = { tasksRef: snapshot.tasks, key: memoKey, shown: null, all: null };
    }
    if (this._visibleMemo[slot]) return this._visibleMemo[slot].slice();
    const hidden = new Set(display ? [...(!showDone && !statuses.includes("done") ? ["done"] : []),
      ...(!showCanceled && !statuses.includes("canceled") ? ["canceled"] : [])] : []);
    const result = snapshot.tasks.filter(task => (task.nativeKind === "task" || (todos && isTodo(task))) && matches(task, filters)
      && (task.values.archived || !hidden.has(task.values.status)))
      .sort(this.taskOrder());
    this._visibleMemo[slot] = result;
    return result.slice();
  }

  // The Tasks sort and its direction; "Updated" reads each task's time once per sort.
  taskOrder() {
    const times = new Map(), updatedAt = record => {
      if (!times.has(record.id)) times.set(record.id, this.updatedAt(record));
      return times.get(record.id);
    };
    return compareTasks(this.state.sortBy, updatedAt, this.direction());
  }

  // A task's own `updatedAt`; for a checkbox, the modification time of its note.
  updatedAt(record) {
    const own = Date.parse(record.values?.updatedAt || "");
    if (Number.isFinite(own)) return own;
    const path = record.source?.path, file = path ? this.app?.vault?.getAbstractFileByPath?.(path) : null;
    return Number(file?.stat?.mtime) || 0;
  }

  // Tab counts by the rules each list uses: open tasks, and pages that wait for review. Computed again only when the
  // data or those inputs changed.
  renderCounts(snapshot, revisions) {
    const key = JSON.stringify([revisions, this.state.filters, this.device().tabs, this.plugin.defaults, snapshot.available]);
    if (key === this.countsKey) return;
    this.countsKey = key;
    const counts = {
      tasks: () => this.visibleTasks(snapshot).filter(task => !["done", "canceled"].includes(task.values.status) && !task.values.archived).length,
      reviews: () => this.reviewCount(),
    };
    for (const [tab] of TABS) {
      let count = 0;
      try { count = snapshot.available ? counts[tab]() : 0; } catch { count = 0; }
      this.tabsControl.setCount(tab, count ? String(count) : "");
    }
  }

  // What the view shows, apart from the data: a redraw is needed when this or the data's revisions change.
  viewKey(snapshot) {
    return [this.mode, this.state, this.device().tabs[this.mode], this.visitOf(this.mode), this.plugin.defaults?.tabs?.[this.mode], [...this.optimistic],
      snapshot.canWrite, snapshot.available, language()];
  }

  // What a full redraw depends on; within one frame every layout keeps its container DOM and updates incrementally (`PERF-10`).
  frameKey(snapshot) {
    return JSON.stringify([this.mode, this.layout, this.state.groupBy, this.opt("fields", "tasks"), this.opt("density", this.mode), snapshot.canWrite, snapshot.available, language()]);
  }

  // Draws the view. `force` (every explicit change of the view) draws everything that changed; a background refresh
  // (force false) draws the header only when the data or the view changed, and the list only when the data its tab
  // shows changed (TAB_DATA), so scans and actions that change nothing shown cost nothing.
  renderData(force = true) {
    const snapshot = this.plugin.snapshot(), revisions = this.plugin.revisions(), view = this.viewKey(snapshot);
    const headerKey = JSON.stringify([view, revisions]);
    const bodyRevs = (TAB_DATA[this.mode] || []).map(name => revisions?.[name]);
    if (this.mode === "tasks" && this.layout === "whiteboard") bodyRevs.push(revisions?.boardLayout);
    const bodyKey = JSON.stringify([view, bodyRevs]);
    const header = force || headerKey !== this.headerKey, body = force || bodyKey !== this.bodyKey;
    if (!header && !body) return;
    const tasks = this.mode === "tasks" ? this.visibleTasks(snapshot) : [];
    if (header) { this.renderHeader(snapshot, tasks, revisions); this.headerKey = headerKey; }
    if (body && this.renderBody(snapshot, tasks, revisions)) this.bodyKey = bodyKey;
  }

  // The list of the active tab. Returns false when the draw waits for a drag in progress, so the next refresh draws it.
  // Within the same frame, Tasks (list, table, board, whiteboard) and Reviews reuse existing containers and rows (`PERF-10`).
  renderBody(snapshot, tasks, revisions = null) {
    const mode = this.mode;
    // Keep the native drag source mounted until drop or dragend; actions read the record service again anyway.
    if (this.plugin.dragged) return false;
    const document = this.contentEl.ownerDocument, active = document.activeElement;
    const focusedKey = this.board.contains(active) ? active.dataset.focusKey :
      !active || active === document.body || active === document.documentElement ? this.pendingFocusKey : null;
    this.pendingFocusKey = null;
    // Lists draw far enough to include the focused control and the item an opener asked for.
    this.focusTargets = [focusedKey, this.focusReview && `review:${this.focusReview}`].filter(Boolean);
    const frame = this.frameKey(snapshot);
    const keep = frame === this.frame && snapshot.available && (
      (mode === "tasks" && ["list", "table"].includes(this.layout) && Boolean(this.taskList?.root?.isConnected)) ||
      (mode === "tasks" && this.layout === "board" && Boolean(this.laneList?.root === this.board && this.board.classList.contains("is-lanes"))) ||
      (mode === "tasks" && this.layout === "whiteboard" && Boolean(this.wb?.viewport?.isConnected)) ||
      (mode === "reviews" && Boolean(this.reviewDom?.root === this.board))
    );
    // Lanes scroll on their own; remember each lane body's offset by its group (or position) so a refresh does not jump.
    const scrollLeft = this.board.scrollLeft, scrollTop = this.board.scrollTop;
    const laneBodies = () => [...this.board.querySelectorAll(".orbit-board-lane")].map((lane, index) => [lane.dataset.group ?? String(index),
      [...lane.children].find(node => node.classList?.contains("orbit-board-lane-body"))]);
    const laneScroll = keep ? new Map() : new Map(laneBodies().map(([key, body]) => [key, body?.scrollTop || 0]));
    if (!keep) {
      this.wbCleanup?.();
      this.dropSentinels();
      this.taskList?.dispose(); this.taskList = null;
      this.laneList?.dispose(); this.laneList = null;
      this.reviewDom?.dispose(); this.reviewDom = null;
      if (this.cardsOwner) this.removeChild(this.cardsOwner);
      this.cardsOwner = new Component(); this.addChild(this.cardsOwner);
      this.board.replaceChildren();
      this.board.className = "orbit-board-columns is-scroll";
    }
    this.frame = frame;
    this.board.dataset.mode = mode;
    this.board.classList.toggle("is-compact", this.opt("density", mode) === "compact");
    if (!snapshot.available) kit.empty(this.board, { icon: "plug-zap", text: t(snapshot.reason) });
    else if (mode === "reviews") this.renderReviews();
    else this.renderTasks(tasks, snapshot, revisions);
    if (!keep) {
      this.board.scrollLeft = scrollLeft; this.board.scrollTop = scrollTop;
      for (const [key, body] of laneBodies()) if (body && laneScroll.get(key)) body.scrollTop = laneScroll.get(key);
    }
    this.focusTargets = [];
    // Every panel marks its controls with data-focus-key so keyboard focus survives a redraw.
    if (focusedKey && !this.board.contains(document.activeElement)) {
      const controls = [...this.board.querySelectorAll("[data-focus-key]")];
      const target = controls.find(node => node.dataset.focusKey === focusedKey) ||
        (focusedKey.endsWith("-toggle") ? controls.find(node => node.dataset.focusKey.endsWith("-toggle")) || this.search : null);
      target?.focus({ preventScroll: true });
    }
    return true;
  }
}

// Panel modules contribute tab-specific rendering methods.
Object.assign(OrbitBoardView.prototype, viewOptions, tasksPanel, reviewsPanel, whiteboardPanel);

// The Board view that owns a control, or the active Board view for control-less actions such as drops.
function statusView(plugin, control) {
  const workspace = plugin.app?.workspace;
  const views = (workspace?.getLeavesOfType?.(VIEW_TYPE) || []).map(leaf => leaf.view).filter(view => typeof view?.showStatus === "function");
  if (control) return views.find(view => view.contentEl?.contains?.(control)) || null;
  const active = workspace?.getActiveViewOfType?.(OrbitBoardView);
  return views.includes(active) ? active : null;
}

// The paths of the notes the record service could not read.
function quarantined(api) {
  try { return [...new Set((api?.workspace?.quarantined?.() || []).map(item => typeof item === "string" ? item : item?.path).filter(path => typeof path === "string" && path))].sort(); }
  catch { return []; }
}
// One number per record service instance, so a reloaded service redraws everything.
const providers = new WeakMap();
let providerSerial = 0;

class OrbitBoardPlugin extends Plugin {
  async onload() {
    this.logger = createLogger(this.app, { plugin: this.manifest?.id || "orbit-board", build: this.manifest?.version });
    configureI18n(() => languageOf(this.app));
    this.active = true;
    this.subscribers = new Set();
    this.modals = new Set();
    this.dragged = null;
    // Counts of the change events of each data source; the workspace has its own revision (revisions()).
    this.serials = { service: 0, workspace: 0, reviews: 0, boardLayout: 0 };
    // data.json holds the defaults of a device that has chosen nothing yet (view-options.js); the person's own choices
    // live on each device.
    this.data = null; this.defaults = defaultsFrom(null);
    try { if (typeof this.loadData === "function") { this.data = await this.loadData(); this.defaults = defaultsFrom(this.data); } } catch { /* Unreadable settings keep the built-in defaults. */ }
    this.registerView(VIEW_TYPE, (leaf) => new OrbitBoardView(leaf, this));
    const follow = (event, source) => this.registerEvent(this.app.workspace.on(event, () => this.changed(source)));
    // The record service started, stopped or changed its state; the views read its API again.
    follow("orbit-personal:changed", "service");
    follow("orbit-personal:loaded", "service");
    follow("orbit-workspace:changed", "workspace");
    // Reviews: steps taken here and in Notify, and a new scan scope.
    follow("orbit-reviews:changed", "reviews");
    // Whiteboard positions arrived or changed (the record service folds the position files of the person's devices).
    follow("orbit-board-layout:changed", "boardLayout");
    // Command names and every view follow the interface language.
    this.registerEvent(this.app.workspace.on("orbit-language:changed", () => {
      this.registerCommands(); this.changed("service");
      for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) if (leaf.view instanceof OrbitBoardView) void leaf.view.relabel().catch(() => {});
    }));
    // Front matter edits of pages under review (by an agent, by hand, or on another device) reach the Board through the
    // metadata cache; only changes of a page's review state redraw.
    this.reviewSignatures = new Map();
    const cache = this.app.metadataCache, vault = this.app.vault;
    if (typeof cache?.on === "function") this.registerEvent(cache.on("changed", (file, data, metadata) => this.reviewPageChanged(file?.path, metadata?.frontmatter)));
    if (typeof vault?.on === "function") {
      this.registerEvent(vault.on("delete", file => this.reviewPageChanged(file?.path, null)));
      this.registerEvent(vault.on("rename", (file, previous) => { this.reviewPageChanged(previous, null); this.reviewPageChanged(file?.path, cache?.getFileCache?.(file)?.frontmatter); }));
    }
    // obsidian://orbit-board opens the Board; &task=<id> one task's details, &review=<path> a page under review, &panel=
    // tasks or reviews a tab. A link without vault opens in the current vault.
    this.registerObsidianProtocolHandler("orbit-board", params => { void this.run(params.task ? "Open task" : params.review ? "Open reviews" : "Open board", async () => {
      if (params.vault && params.vault !== this.app.vault.getName()) throw new Error("This board link belongs to a different vault.");
      if (params.task) { await this.openBoard(); await this.openTask(params.task); return; }
      if (params.review) { await this.openReviews(params.review); return; }
      const panel = params.panel || "tasks";
      if (!TABS.some(([id]) => id === panel)) throw new Error("This board link names an unknown list.");
      (await this.openBoard())?.selectTab(panel, { reset: true });
    }); });
    this.addRibbonIcon("kanban-square", t("Open Orbit Board"), () => { void this.run("Open board", () => this.openBoard()); });
    this.registerCommands();
    // What the other Orbit plugins call. openTask resolves true once the task's details are shown and false after an
    // error (shown on the Board or as a notice), so a caller (Notify) marks a row read only after it opened.
    this.api = {
      version: 1,
      // The Board on a tab: "tasks" (default) or "reviews".
      openBoard: (tab = "tasks") => this.run("Open board", async () => { (await this.openBoard())?.selectTab(TABS.some(([id]) => id === tab) ? tab : "tasks"); }),
      openTask: id => this.run("Open task", () => this.openTask(id)),
      // The Reviews tab; with a page's path, scrolled to and flashing that page's row.
      openReviews: path => this.openReviews(path),
      // A new task of the task list (task fields, and `children` to adopt or create); resolves with the task.
      createTask: async values => this.writer().workspace.createTask(values),
    };
  }

  // The record service for a write another plugin asks for, without the scan that readyProvider runs first.
  writer() {
    const api = this.provider();
    if (!this.active || !api) throw new Error("Enable Orbit Personal first.");
    if (!api.ready()) throw new Error("Orbit Personal is still starting. Try again in a moment.");
    return api;
  }

  // Registered again when the interface language changes, so their names follow it.
  registerCommands() {
    this.addCommand({ id: "open-board", name: t("Open board"), callback: () => { void this.run("Open board", () => this.openBoard()); } });
    this.addCommand({ id: "new-task", name: t("New task"), callback: () => { void this.run("New task", async () => { await this.readyProvider(true); new TaskEditorModal(this).open(); }); } });
    this.addCommand({ id: "refresh-board", name: t("Refresh board"), callback: () => { void this.run("Refresh board", async () => { await this.readyProvider(); this.notify(); }); } });
  }

  // Obsidian calls this when data.json changed on disk (by hand, or brought by a sync of the vault): open boards take
  // the new defaults at once where this device has chosen nothing. Unreadable data is ignored.
  async onExternalSettingsChange() {
    if (!this.active || typeof this.loadData !== "function") return;
    let data;
    try { data = await this.loadData(); } catch { return; }
    if (!this.active || JSON.stringify(data) === JSON.stringify(this.data)) return;
    this.data = data; this.defaults = defaultsFrom(data);
    for (const leaf of this.app.workspace.getLeavesOfType?.(VIEW_TYPE) || []) {
      try { leaf.view?.invalidate?.(); leaf.view?.refreshSafely?.(true); } catch (error) { console.error("orbit-board: could not apply the defaults", error); }
    }
  }

  provider() {
    const api = this.app.plugins?.plugins?.["orbit-personal"]?.api;
    return api?.version === 1 && api.workspace?.version === 1 ? api : null;
  }

  // A change event: its count goes up and the views refresh.
  changed(source) {
    if (this.serials && source in this.serials) this.serials[source]++;
    this.notify();
  }

  // The revision of each data source the Board draws: the workspace's own revision, the other sources by the count of
  // their change events.
  revisions() {
    const api = this.provider(), revisions = { ...(this.serials || {}) };
    if (api && !providers.has(api)) providers.set(api, ++providerSerial);
    revisions.provider = api ? providers.get(api) : 0;
    try { if (Number.isFinite(api?.workspace?.revision)) revisions.workspace = `r${api.workspace.revision}`; } catch { /* The event count stays. */ }
    return revisions;
  }

  // One snapshot per data revision: the views, the dialogs and every action ask for it, and listing copies every task.
  snapshot() {
    const api = this.provider();
    let key = null;
    try { key = api ? JSON.stringify([this.revisions(), api.ready()]) : null; } catch { key = null; }
    if (key && this.snapshotCache?.key === key) return this.snapshotCache.value;
    const value = this.readSnapshot(api);
    this.snapshotCache = key && value.available ? { key, value } : null;
    return value;
  }

  // { available, canWrite, tasks, errors, quarantined, reason }: `reason` says why the Board cannot show or change tasks.
  readSnapshot(api) {
    const empty = { available: false, canWrite: false, tasks: [], errors: [], quarantined: [] };
    if (!api) return { ...empty, reason: "Enable Orbit Personal first." };
    try {
      const problems = (api.errors() || []).map(error => String(error?.message || error)).filter(Boolean);
      if (!api.ready()) return { ...empty, errors: problems, reason: problems[0] || "Orbit Personal is still starting. Try again in a moment." };
      const errors = [...problems, ...(api.workspace.diagnostics || []).map(String)];
      return { available: true, canWrite: errors.length === 0, tasks: api.list("task"), errors, quarantined: quarantined(api), reason: errors[0] || "" };
    } catch (error) {
      return { ...empty, reason: "Orbit Personal could not read your tasks. Refresh the board and try again.", errors: [error instanceof Error ? error.message : "Unknown error"] };
    }
  }

  // The record service, refreshed before an action. A refresh that finds something new fires its own change events,
  // so nothing redraws here.
  async readyProvider(write = false) {
    if (!this.active) throw new Error("Orbit Board is no longer active. Re-enable it before retrying.");
    const api = this.provider();
    if (!api) throw new Error("Enable Orbit Personal first.");
    await api.refresh();
    if (!this.active) throw new Error("Orbit Board was disabled during this action. No new action was started.");
    if (this.provider() !== api) throw new Error("Orbit Personal reloaded during this action. Try again.");
    if (write && !api.ready()) throw new Error("Orbit Personal is still starting. Try again in a moment.");
    const problems = write ? api.errors() || [] : [];
    if (problems.length) throw new Error(String(problems[0]?.message || problems[0]));
    return api;
  }

  subscribe(callback) {
    this.subscribers.add(callback);
    return () => this.subscribers.delete(callback);
  }

  // Subscribers run on every background refresh, so failures are logged and shown inline, never as toasts. One change
  // fires several events; views refresh once per animation frame for all of them, and redraw only what changed
  // (renderData).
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
      const localized = message !== source || /[㐀-鿿]/u.test(message) || language() === "en";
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

  // Opens the task's details dialog in the same vault; used by "Copy link" on cards.
  taskLink(id) {
    return `obsidian://orbit-board?vault=${encodeURIComponent(this.app.vault.getName())}&task=${encodeURIComponent(id)}`;
  }

  // Opens the Board's Reviews tab on that page's row.
  reviewLink(path) {
    return `obsidian://orbit-board?vault=${encodeURIComponent(this.app.vault.getName())}&review=${encodeURIComponent(path)}`;
  }

  // The Reviews tab; a page's path is scrolled to and flashed, with the search cleared and, when the page does not wait
  // for review, all pages listed for this visit, so it shows.
  async openReviews(path = "") {
    if (path && (typeof path !== "string" || !/\.md$/i.test(path))) throw new Error("Unsafe note path. Use an existing vault-relative Markdown path.");
    const view = await this.openBoard();
    if (!view) return null;
    if (path) {
      view.focusReview = path;
      const row = view.reviewRows().find(item => item.path === path);
      if (row && !row.waiting) view.setVisit("reviews", { waiting: false });
    }
    view.selectTab("reviews", { reset: Boolean(path) });
    return view;
  }

  // Front matter edits reach the Board through the metadata cache; only changes of a page's review state redraw.
  reviewPageChanged(path, frontmatter) {
    if (!path) return;
    let signature = "";
    try { signature = frontmatter ? JSON.stringify(reviewState(frontmatter) || "") : ""; } catch { signature = ""; }
    if ((this.reviewSignatures.get(path) || "") === signature || (!signature && !this.reviewSignatures.has(path))) return;
    if (signature) this.reviewSignatures.set(path, signature); else this.reviewSignatures.delete(path);
    clearTimeout(this.reviewTimer);
    this.reviewTimer = setTimeout(() => { if (this.active) this.changed("reviews"); }, 200);
  }

  async openTask(id) {
    const api = await this.readyProvider();
    if (typeof id !== "string" || !api.workspace.has(id)) throw new Error("This task is no longer available.");
    new TaskDetailModal(this, id).open();
  }

  async openNote(path) {
    const file = typeof path === "string" && /\.md$/i.test(path) ? this.app.vault.getAbstractFileByPath(path) : null;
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
    // An open board stays open: Obsidian opens its tab again when the plugin loads again (an update).
  }
}

module.exports = OrbitBoardPlugin;
