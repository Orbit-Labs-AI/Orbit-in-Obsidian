"use strict";
// Orbit Notify: My activity, a tab in the main area that lists what changed in the vault, newest first: pages created,
// edited, moved and deleted, attachments added, tasks created and completed, and review steps, in groups by day (or by
// source or folder) that fold. Each row says whether the change was the person's own in Obsidian on this device (Me) or
// came from outside (agents, other programs, a sync tool, what changed while Obsidian was closed): the change log's best
// guess (change-log.js). One toolbar row holds the range, the search, the source and type filters, the grouping, fold
// all, refresh and "Mark all as seen"; a second row shows the filters while any is set. activity-rows.js turns what was
// read into rows.
//
// The change log is read when the view opens, when it is opened again and when its range changes, never in the
// background; rows are drawn 30 at a time. Of the view only the last visit is written, in Notify's state (`visit:at`,
// ms), by "Mark all as seen" or when the person closes the tab after it was the active tab for at least five seconds (a
// reload or an unload of the plugin, which closes the tab too, writes nothing); the person's devices share it. The
// filters, the grouping and the folded groups are this device's (`orbit-notify-device`, field `activity`).
//
// A view switch at the toolbar's start (动态 | 统计) turns the tab into the statistics dashboard (stats-view.js with
// Orbit Personal's model in stats-own.js and the numbers of stats-data.js) and back. The list keeps every control and
// behaviour; the dashboard's toolbar holds its range, 编辑布局 and 刷新 (in the edit mode 添加组件, 恢复默认 and 完成),
// and row 2 the focused day. The dashboard reads when it is shown and, quietly, whenever the statistics report new
// numbers while it is shown (at most every 10 seconds, and once when their first reading of the notes ends). Only time
// spent in the list counts towards a visit. The mode and the dashboard's choices (range, layout, hidden tiles, each
// tile's metric and table) are this device's too (fields `view` and `stats` of `activity`).
const { ItemView, Notice, setIcon } = require("obsidian");
const kit = require("../../../../orbit-core/ui/ui-kit");
const { plainTitle } = require("./notifications");
const { archivedPath, protectedPath, safePath } = require("../../../../orbit-core/markdown/markdown");
const { inStore } = require("../../../core/store-layout");
const { isPersonalTaskPath } = require("../../../core/personal-tasks");
const { openPlace } = require("../../../core/reveal");
const { t, language } = require("../../../../orbit-core/runtime/i18n");
const { PAGE, sentinel } = require("../../../../orbit-core/ui/windowed-list");
const { DAY, record } = require("./common");
const { LOCAL, OUTSIDE, SOURCES } = require("./change-log");
const rows = require("./activity-rows");
const { createStatsBoard, boardState, dateText, RANGES: STATS_RANGES } = require("./stats-view");
const { ownModel } = require("./stats-own");

const ACTIVITY = "orbit-notify-activity", OLD_ACTIVITY = "orbit-notify-bulletin";
const RANGES = Object.freeze(["visit", "today", "week", "month"]), GROUPINGS = Object.freeze(["day", "source", "folder"]);
// At most this many batches of changes are read; a visit counts when the tab was active this long; at most this many
// folded groups are remembered; on start the view waits this long for the record service before it looks.
const MAX_ENTRIES = 2000, VISIT_MS = 5000, FOLDS_MAX = 200, START_DELAY_MS = 5000;
const ICONS = { ...Object.fromEntries(rows.TYPES.map(([id, , icon]) => [id, icon])), files: "files" };
// The tone of a kind's icon: green adds, red removes, the accent finishes; the rest stay muted.
const TONES = { created: "green", files: "green", attachment: "green", deleted: "red", completed: "accent", approved: "green", changes: "orange" };
const GROUPING_ICONS = { day: "calendar-days", source: "arrow-left-right", folder: "folder" };
const SOURCE_ICONS = { [LOCAL]: "keyboard", [OUTSIDE]: "globe" };
// A row's item stands where this mark is in the translated sentence, so word order follows the language.
const ITEM = "\u0000";

const rangeLabel = id => ({ visit: t("Since your last visit"), today: t("Today"), week: t("7 days"), month: t("30 days") })[id] || "";
const groupingLabel = id => ({ day: t("By day"), source: t("By source"), folder: t("By folder") })[id] || "";
const sectionLabel = id => ({ pages: t("Pages"), tasks: t("Tasks"), reviews: t("Reviews") })[id] || "";
const typeLabel = id => ({ created: t("New pages"), edited: t("Page edits"), moved: t("Moves and renames"), deleted: t("Deleted pages"), attachment: t("Attachments"),
  task: t("New tasks"), completed: t("Completed tasks"), review: t("Review requests"), approved: t("Approvals"), changes: t("Requests for changes") })[id] || id;
const sourceLabel = id => (id === LOCAL ? t("Me") : t("Outside"));

class ActivityView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf); this.plugin = plugin; this.range = "visit"; this.query = ""; this.generation = 0; this.drawing = 0;
    this.activeSince = 0; this.activeMs = 0; this.readAt = 0; this.data = null;
    // The aggregate rows unfolded to their pages.
    this.expanded = new Set();
    // The view's mode ("feed" or "stats", from the device's state on open); the dashboard, made on its first showing; the
    // statistics' listener while the dashboard was shown once; whether new numbers came while the tab was hidden.
    this.mode = "feed"; this.board = null; this.listRead = false; this.unlisten = null; this.stale = false; this.waitingForStats = false;
  }
  getViewType() { return ACTIVITY; }
  getDisplayText() { return t("My activity"); }
  getIcon() { return "activity"; }
  async onOpen() {
    this.contentEl.classList.add("orbit-notify-activity");
    // The view lives in the main area only: a leaf restored or dragged into a sidebar gives way to a main-area tab.
    if (this.leaf.getRoot?.() !== this.app.workspace.rootSplit) { window.setTimeout(() => { void this.plugin.openActivity({ focus: false }).then(() => this.leaf.detach()); }, 0); return; }
    // How long the tab was the active one: only a visit that was looked at counts (a background tab never writes). Coming
    // to the front also brings the relative times up to date (no timer runs), or the dashboard when new numbers came.
    this.registerEvent(this.app.workspace.on("active-leaf-change", leaf => { this.track(leaf); if (leaf === this.leaf) this.cameForward(); }));
    this.mode = this.state().view;
    this.track(this.app.workspace.activeLeaf);
    this.build();
    // A tab restored at start opens before Obsidian has loaded the vault, and the change log starts only then: both modes
    // show their loading state and read once it has started. onOpen does not wait for that read, because the layout is
    // not ready until its views have opened.
    if (this.mode === "stats") this.showStats(); else void this.read();
  }
  // The interface language changed: the toolbar, the rows and the dashboard (with the model's words) are drawn again, and
  // the tab's title follows.
  async relabel() {
    this.board?.destroy(); this.board = null;
    this.build();
    this.titleEl?.setText?.(this.getDisplayText());
    this.leaf.updateHeader?.();
    if (this.mode === "stats") this.showStats(); else await this.read();
  }
  // Only time in the list counts towards a visit: the clock runs while this tab is active and shows the list.
  track(leaf) {
    const now = Date.now();
    if (this.activeSince) { this.activeMs += now - this.activeSince; this.activeSince = 0; }
    if (leaf === this.leaf && this.mode === "feed") this.activeSince = now;
  }
  cameForward() {
    if (this.mode !== "stats") { this.times(); return; }
    if (this.stale && this.board) { this.stale = false; void this.board.read({ quiet: true }); }
  }
  async onClose() {
    this.track(null); this.generation++; this.drawing++; this.end?.disconnect(); this.resizer?.disconnect();
    this.unlisten?.(); this.unlisten = null; this.board?.destroy(); this.board = null;
    // Only the person's own close of a tab they looked at is a visit: on "Since your last visit", after it was the active
    // tab for VISIT_MS. A reload or an unload of the plugin closes the view as well, before the plugin's onunload: the
    // plugin's `unloading` says so, and then nothing is marked as seen.
    if (this.plugin.unloading || !this.plugin.active || this.range !== "visit" || !this.readAt || this.activeMs < VISIT_MS) return;
    try { await this.plugin.markVisit(this.readAt); }
    catch (error) { this.plugin.logger?.warn?.("notify.visit-failed", { error: error?.name || "Error" }); }
  }
  // This device's filters, grouping and folds (plugin.device.activity), and a change to them.
  state() { return this.plugin.activityState(); }
  changeFilters(patch) { this.plugin.saveActivityState(patch); this.render(); }

  // The toolbar: the title, the view switch and the range on the left; in the list search, sources, types, grouping, fold
  // all, refresh and the primary action on the right, and row 2 holds the active filters; in the dashboard 编辑布局 and 刷新
  // (while the layout is edited 添加组件, 恢复默认 and the primary 完成), and row 2 the focused day. Both sets are made
  // once; the mode shows one of them (controls()). Controls fold into More when the tab is narrow, the least important
  // first; the primary action never folds.
  build() {
    const root = this.contentEl;
    root.replaceChildren();
    root.classList.toggle("is-stats", this.mode === "stats");
    this.listRead = false;
    const head = kit.el(root, "div", "orbit-notify-activity-head"), bar = this.bar = kit.toolbar(head);
    kit.el(bar.start, "span", "orbit-ui-toolbar-title", t("My activity"));
    this.viewSwitch = kit.segmented(bar.start, { options: [{ id: "feed", label: t("Activity"), icon: "list" }, { id: "stats", label: t("Statistics"), icon: "chart-column" }],
      value: this.mode, label: t("View"), onChange: mode => this.setMode(mode) });
    this.viewSwitch.el.dataset.action = "view";
    this.rangeButton = kit.button(bar.start, { label: rangeLabel(this.range), variant: "quiet", trailingIcon: "chevron-down", onClick: () => this.rangeMenu() });
    this.rangeButton.dataset.action = "range"; this.rangeButton.dataset.fold = "2"; this.rangeButton.setAttribute("aria-haspopup", "dialog");
    this.search = kit.search(bar.end, { placeholder: t("Search titles…"), value: this.query, delay: 150, onInput: text => { this.query = text.trim(); this.render(); } });
    this.search.el.dataset.fold = "4";
    const control = (icon, label, action, fold, onClick, expand = true) => {
      const node = kit.iconButton(bar.end, { icon, label, expand, badge: expand ? "" : undefined, onClick });
      node.dataset.action = action; node.dataset.fold = fold;
      if (expand) node.setAttribute("aria-haspopup", "dialog");
      return node;
    };
    this.sourceButton = control("arrow-left-right", t("Source"), "sources", "3", () => this.sourceMenu());
    this.typeButton = control("list-filter", t("Type"), "types", "3", () => this.typeMenu());
    this.groupButton = control("layers", t("Group by"), "grouping", "2", () => this.groupMenu());
    this.foldButton = control("chevrons-down-up", t("Fold all"), "fold", "1", () => this.foldAll(), false);
    this.refreshButton = control("refresh-cw", t("Refresh"), "refresh", "1", () => { void this.read(); }, false);
    this.seen = kit.button(bar.end, { label: t("Mark all as seen"), variant: "primary", onClick: () => this.act(async () => { await this.plugin.markVisit(); this.range = "visit"; await this.read(); }, this.seen) });
    this.seen.dataset.action = "seen";
    this.listControls = { start: [this.rangeButton], end: [this.search.el, this.sourceButton, this.typeButton, this.groupButton, this.foldButton, this.refreshButton, this.seen] };
    // The dashboard's controls.
    this.statsRange = kit.segmented(bar.start, { options: STATS_RANGES.map(days => ({ id: String(days), label: days === 365 ? t("1 year") : t("{count} days", { count: days }) })),
      value: String(this.state().stats.range), label: t("Range"), onChange: id => this.board?.setRange(Number(id)) });
    Object.assign(this.statsRange.el.dataset, { action: "stats-range", fold: "2" });
    const quiet = (label, icon, action, fold, onClick, variant = "quiet") => {
      const node = kit.button(bar.end, { label, icon, variant, onClick });
      node.dataset.action = action; if (fold) node.dataset.fold = fold;
      return node;
    };
    this.layoutButton = quiet(t("Edit layout"), "layout-grid", "layout", "1", () => this.board?.setEditing(true));
    // An explicit refresh first writes the change log's open batches and waits for their words.
    this.statsRefresh = kit.iconButton(bar.end, { icon: "refresh-cw", label: t("Refresh"), onClick: () => { void this.board?.read({ refresh: true }); } });
    Object.assign(this.statsRefresh.dataset, { action: "refresh", fold: "1" });
    this.addButton = quiet(t("Add widget"), "plus", "add-widget", "", () => this.board?.openGallery(this.addButton));
    this.addButton.setAttribute("aria-haspopup", "dialog");
    this.resetButton = quiet(t("Restore default"), "rotate-ccw", "reset-layout", "1", () => this.board?.reset());
    this.doneButton = quiet(t("Done editing"), undefined, "done", "", () => this.board?.setEditing(false), "primary");
    this.statsControls = { start: [this.statsRange.el], end: [this.layoutButton, this.statsRefresh], editing: [this.addButton, this.resetButton, this.doneButton] };
    this.sub = kit.toolbar(head, { sub: true });
    this.body = kit.el(root, "div", "orbit-notify-activity-body");
    this.statsHost = kit.el(root, "div", "orbit-notify-activity-stats");
    this.body.hidden = this.mode === "stats"; this.statsHost.hidden = this.mode !== "stats";
    this.controls();
    this.labels();
  }
  // Shows the toolbar controls of the mode (and of the dashboard's edit mode); the others leave the row.
  controls() {
    const stats = this.mode === "stats", editing = stats && Boolean(this.board?.editing), listSet = this.listControls, statsSet = this.statsControls;
    const start = stats ? statsSet.start : listSet.start, end = stats ? (editing ? statsSet.editing : statsSet.end) : listSet.end, wanted = new Set([...start, ...end]);
    for (const node of [...listSet.start, ...listSet.end, ...statsSet.start, ...statsSet.end, ...statsSet.editing]) if (!wanted.has(node)) node.remove();
    // Placed again only when they are not in order yet (a move would drop the focus of a control).
    for (const [row, list] of [[this.bar.start, start], [this.bar.end, end]]) {
      const shown = [...row.children].filter(node => list.includes(node));
      if (shown.length !== list.length || shown.some((node, index) => node !== list[index])) for (const node of list) row.appendChild(node);
    }
    this.statsEditing = editing;
    this.bar.fit();
  }
  // Switches between the list and the dashboard; the device keeps the choice. The visit clock runs only in the list.
  setMode(mode) {
    if ((mode !== "feed" && mode !== "stats") || mode === this.mode) return;
    this.mode = mode;
    this.plugin.saveActivityState({ view: mode });
    this.track(this.app.workspace.activeLeaf);
    this.contentEl.classList.toggle("is-stats", mode === "stats");
    this.viewSwitch.set(mode);
    if (mode === "stats") this.showStats(); else this.showList();
  }
  showList() {
    if (this.board?.editing) this.board.setEditing(false);
    this.statsHost.hidden = true; this.body.hidden = false;
    this.controls(); this.chips(); this.labels();
    if (!this.listRead) void this.read(); else this.times();
  }
  // The dashboard, made on its first showing; every showing reads again (a read takes milliseconds). There is no history
  // to fill in here: the statistics estimate the days before their first run themselves.
  showStats() {
    this.body.hidden = true; this.statsHost.hidden = false;
    this.board ||= createStatsBoard({
      host: this.statsHost, model: ownModel(), state: this.state().stats, logger: this.plugin.logger,
      load: ({ days, refresh }) => this.plugin.statsData({ days, fresh: refresh === true }),
      saveState: stats => this.plugin.saveActivityState({ stats }),
      onState: () => this.statsLabels(),
      openFolder: path => this.revealFolder(path),
      notify: text => new Notice(text),
    });
    this.listen();
    this.controls(); this.statsLabels();
    this.stale = false;
    void this.board.read();
  }
  // The statistics' news (changed days, at most every 10 seconds; and the end of their first reading of the notes): the
  // dashboard reads again, quietly, while it is shown; a tab in the background reads when it comes to the front. The
  // listener goes when the view closes. A dashboard restored at start opens before the statistics exist: it listens once
  // Notify's start has made them.
  listen() {
    const stats = this.plugin.changeStats;
    if (this.unlisten) return;
    if (typeof stats?.onChange !== "function") {
      if (!this.waitingForStats && this.plugin.active) {
        this.waitingForStats = true;
        void this.plugin.logStart?.then(() => { this.waitingForStats = false; if (this.board && typeof this.plugin.changeStats?.onChange === "function") this.listen(); });
      }
      return;
    }
    this.unlisten = stats.onChange(() => {
      if (this.mode !== "stats" || !this.board) return;
      if (this.contentEl.isShown?.() === false) { this.stale = true; return; }
      this.stale = false;
      void this.board.read({ quiet: true });
    });
  }
  // The dashboard's toolbar as the board stands: the range, the edit mode's controls, the refresh's spinner and the focused
  // day in row 2. A dashboard that opened before the statistics started listens once they have.
  statsLabels() {
    const board = this.board;
    if (this.mode !== "stats" || !board || !this.statsRange) return;
    this.listen();
    this.statsRange.set(String(board.range));
    this.statsRefresh.classList.toggle("is-loading", board.busy);
    if (board.busy) this.statsRefresh.setAttribute("aria-busy", "true"); else this.statsRefresh.removeAttribute("aria-busy");
    if (Boolean(board.editing) !== Boolean(this.statsEditing)) this.controls();
    const { start } = this.sub;
    start.replaceChildren();
    if (board.day) {
      const chip = kit.valueChip(start, { icon: "calendar", value: dateText(board.day, "day"), title: t("Focused day"), onRemove: () => this.board?.setDay(null) });
      chip.dataset.action = "day"; chip.dataset.day = board.day;
    }
    this.bar.fit();
  }
  // A folder of the dashboard in the file explorer (with Split View on, in the section that holds it: Split View wraps the
  // explorer's revealInFolder).
  revealFolder(path) {
    const folder = this.app.vault.getAbstractFileByPath(path), explorer = this.app.workspace.getLeavesOfType("file-explorer")[0];
    if (!folder || typeof explorer?.view?.revealInFolder !== "function") return false;
    explorer.view.revealInFolder(folder);
    void this.app.workspace.revealLeaf?.(explorer);
    return true;
  }
  // The range button names the range; the filter buttons count what they hold; the fold button says what it does next.
  labels() {
    const label = this.rangeButton.querySelector(".orbit-ui-btn-label");
    if (label) label.textContent = rangeLabel(this.range);
    const state = this.state(), shown = rows.TYPE_IDS.filter(id => !state.hidden.includes(id));
    const badge = (node, value) => { const element = node.querySelector(".orbit-ui-btn-badge"); if (element) element.textContent = value ? String(value) : ""; };
    badge(this.sourceButton, state.sources.length);
    badge(this.typeButton, this.typesChanged(state) ? shown.length : "");
    const folded = this.groups?.length && this.groups.every(group => this.folded(group.key));
    this.foldButton.setAttribute("aria-label", folded ? t("Unfold all") : t("Fold all"));
    this.foldButton.replaceChildren(); try { setIcon(this.foldButton, folded ? "chevrons-up-down" : "chevrons-down-up"); } catch { /* Decoration. */ }
    this.bar.fit();
  }
  typesChanged(state = this.state()) { return [...state.hidden].sort().join() !== [...rows.HIDDEN_TYPES].sort().join(); }
  // Toolbar and row actions: a button waits with the kit's spinner while its task runs; a failure shows as a notice.
  act(task, button = null) {
    if (button) { button.disabled = true; button.classList.add("is-loading"); button.setAttribute("aria-busy", "true"); }
    void Promise.resolve().then(task).catch(error => new Notice(error?.message ? t(error.message) : t("My activity is unavailable."))).finally(() => {
      if (!button?.isConnected) return;
      button.disabled = false; button.classList.remove("is-loading"); button.removeAttribute("aria-busy");
    });
  }

  // One read for the chosen range; a newer choice supersedes a read still running. Not named `load`: Obsidian's View.open
  // calls the view's Component load, which must stay Obsidian's, or the events registered in onOpen are never released.
  async read() {
    const generation = ++this.generation;
    this.listRead = true;
    this.drawing++; this.end?.disconnect(); this.end = null; this.data = null; this.expanded.clear();
    this.labels();
    this.body.replaceChildren();
    const loading = kit.el(this.body, "div", "orbit-notify-activity-loading");
    kit.spinner(loading); kit.el(loading, "span", "", t("Loading activity…"));
    this.refreshButton.classList.add("is-loading"); this.refreshButton.setAttribute("aria-busy", "true");
    let data;
    try { data = await this.plugin.activityData(this.range); }
    catch (error) {
      if (generation !== this.generation) return;
      this.body.replaceChildren();
      kit.empty(this.body, { icon: "circle-alert", text: error?.message ? t(error.message) : t("My activity is unavailable."), action: { label: t("Refresh"), icon: "refresh-cw", size: "small", onClick: () => { void this.read(); } } });
      return;
    } finally { if (generation === this.generation) { this.refreshButton.classList.remove("is-loading"); this.refreshButton.removeAttribute("aria-busy"); } }
    if (generation !== this.generation) return;
    this.data = data; this.readAt = data.at;
    this.render();
  }
  // Filters and groups what was read and draws the first page.
  render() {
    const drawing = ++this.drawing;
    this.end?.disconnect(); this.end = null;
    this.labels(); this.chips();
    if (!this.data || !this.body) return;
    const state = this.state();
    const events = this.data.events.filter(event => rows.passes(event, { sources: state.sources, hidden: state.hidden, query: this.query, text: event => this.searchText(event) }));
    this.rows = rows.aggregate(events); this.repeated = rows.repeatedNames(this.rows);
    this.groups = rows.groupRows(this.rows, state.grouping).map(group => ({ ...group, count: group.rows.length, ui: null, skipped: [] }));
    this.queue = this.groups.flatMap(group => group.rows.map(row => ({ group, row })));
    this.cursor = 0;
    this.body.replaceChildren();
    // One grid for every row: source, kind, the sentence, the folder and the time (the row's actions take the time's place
    // on hover). The folder column narrows with the tab; English times need more room than Chinese ones.
    this.list = kit.rows(this.body, { cols: `20px 16px minmax(0, 1fr) clamp(56px, 17%, 168px) ${language() === "en" ? 96 : 72}px` });
    this.list.classList.add("orbit-notify-feed");
    this.list.style.setProperty("--orbit-ui-detail-col", "3 / -1");
    this.fitFolders();
    const Observer = this.contentEl.ownerDocument.defaultView?.ResizeObserver;
    this.resizer?.disconnect(); this.resizer = Observer ? new Observer(() => this.fitFolders()) : null; this.resizer?.observe(this.list);
    this.end = sentinel(this.body, { root: this.contentEl, more: () => this.more(drawing), label: left => t("Show {count} older", { count: left }) });
    this.more(drawing);
  }
  // How much folder text the folder column holds (a wide character counts two), so a label keeps its last segment instead
  // of being cut; when the tab's width changes, the drawn labels follow.
  fitFolders() {
    const width = this.list?.clientWidth || 0;
    if (!width) { this.folderUnits ||= 22; return; }
    const units = Math.max(6, Math.floor(Math.min(168, Math.max(56, 0.17 * width)) / 6.5));
    if (units === this.folderUnits) return;
    this.folderUnits = units;
    for (const cell of this.list.querySelectorAll(".orbit-notify-feed-folder[data-folder]")) cell.textContent = rows.folderLabel(cell.dataset.folder, units);
  }
  searchText(event) { return [event.path ? `${rows.basename(event.path)} ${event.path}` : "", event.title || "", event.folder || ""].join(" "); }
  folded(key) { return this.state().folds[key] === false; }
  // The next page of rows; rows of folded groups wait until the group opens.
  more(drawing = this.drawing) {
    let drawn = 0;
    while (drawn < PAGE && this.cursor < this.queue.length) {
      const { group, row } = this.queue[this.cursor++];
      this.ensureGroup(group);
      if (this.folded(group.key)) { group.skipped.push(row); continue; }
      this.drawRow(group.ui.body, row); drawn++;
    }
    if (drawing !== this.drawing) return;
    this.end?.update(this.queue.length - this.cursor);
    if (this.cursor >= this.queue.length) this.finish();
  }
  // The group's header, once its first row is reached: its title, an icon for sources and folders, and its count.
  ensureGroup(group) {
    if (group.ui) return group.ui;
    const key = group.key, sample = group.rows[0];
    let title = "", icon;
    if (key.startsWith("day:")) title = this.dayTitle(sample.at);
    else if (key.startsWith("source:")) { title = sourceLabel(sample.source); icon = SOURCE_ICONS[sample.source]; }
    else if (sample.area === rows.TASKS) { title = t("Tasks"); icon = "list-checks"; }
    else { title = sample.area || t("Vault root"); icon = "folder"; }
    group.ui = kit.group(this.list, { key, title, icon, count: group.count, open: !this.folded(key), onToggle: open => this.toggled(group, open) });
    return group.ui;
  }
  toggled(group, open) {
    const folds = { ...this.state().folds };
    if (open) delete folds[group.key]; else folds[group.key] = false;
    this.plugin.saveActivityState({ folds });
    if (open) this.unfold(group);
    this.labels();
  }
  // A folded group that the cursor passed draws its rows when it opens, a page at a time.
  unfold(group) {
    const items = group.skipped.splice(0, PAGE);
    if (!items.length || !group.ui) return;
    group.ui.body.querySelector(":scope > .orbit-notify-feed-more")?.remove();
    for (const row of items) this.drawRow(group.ui.body, row);
    if (group.skipped.length) {
      const more = kit.button(group.ui.body, { label: t("Show {count} older", { count: group.skipped.length }), variant: "quiet", size: "small", onClick: () => this.unfold(group) });
      more.classList.add("orbit-notify-feed-more");
    }
    this.times();
  }
  foldAll() {
    const groups = this.groups || [], fold = !groups.every(group => this.folded(group.key)), folds = { ...this.state().folds };
    for (const group of groups) { if (fold) folds[group.key] = false; else delete folds[group.key]; }
    this.plugin.saveActivityState({ folds });
    for (const group of groups) { group.ui?.setOpen(!fold); if (!fold) this.unfold(group); }
    this.labels();
  }
  // After the last row: the empty state when nothing is shown, or the note that older changes were not read.
  finish() {
    this.body.querySelector(":scope > .orbit-notify-activity-end")?.remove();
    if (!this.groups.some(group => group.ui)) {
      const state = this.state(), filtered = state.sources.length || this.typesChanged(state) || this.query;
      const wider = this.range === "visit" || this.range === "today" ? "week" : this.range === "week" ? "month" : "";
      const box = kit.el(this.body, "div", "orbit-notify-activity-end");
      if (filtered) kit.empty(box, { icon: "search-x", text: t("Nothing here matches these filters."), action: { label: t("Clear filters"), size: "small", onClick: () => this.clear() } });
      else kit.empty(box, { icon: "coffee", text: this.range === "visit" ? t("Nothing new since your last visit.") : t("Nothing new in this range."),
        action: wider ? { label: wider === "week" ? t("Show the last 7 days") : t("Show the last 30 days"), size: "small", onClick: () => { this.range = wider; void this.read(); } } : undefined });
    } else if (this.data?.more) {
      kit.el(kit.el(this.body, "div", "orbit-notify-activity-end"), "p", "orbit-notify-activity-note", t("And older changes: only the newest {count} batches of changes were read.", { count: MAX_ENTRIES }));
    }
    this.times();
  }
  clear() { this.query = ""; this.search.set(""); this.changeFilters({ sources: [], hidden: [...rows.HIDDEN_TYPES] }); }

  // ---- Rows ---------------------------------------------------------------------------------------------------------
  dayTitle(at) {
    const key = rows.dayKey(at), today = new Date();
    if (key === rows.dayKey(today.getTime())) return t("Today");
    if (key === rows.dayKey(new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1).getTime())) return t("Yesterday");
    try { return new Intl.DateTimeFormat(language(), { month: language() === "en" ? "short" : "long", day: "numeric", weekday: "short", ...(new Date(at).getFullYear() !== today.getFullYear() ? { year: "numeric" } : {}) }).format(new Date(at)); }
    catch { return key; }
  }
  // Where a page came from: its old name, or its old place.
  fromText(from, page) {
    return rows.parentOf(from) === rows.parentOf(page) ? t("Was “{name}”", { name: rows.basename(from) }) : t("From {path}", { path: from.replace(/\.md$/i, "") });
  }
  // What a row says: { text (the translated sentence, ITEM where the item goes), item, stats, detail, folder, open }.
  describe(row) {
    const title = path => rows.pageTitle(path, this.repeated || new Set()), page = row.path || "";
    const out = { text: "", item: "", stats: "", detail: "", folder: rows.parentOf(page), open: true };
    switch (row.type) {
      case "created": out.text = t("Created {item}", { item: ITEM }); out.item = title(page); break;
      case "edited":
        out.text = t("Edited {item}", { item: ITEM }); out.item = title(page);
        if (row.edits > 1) out.stats = t("{count} times", { count: row.edits });
        if (row.from) out.detail = this.fromText(row.from, page);
        break;
      case "moved":
        out.text = rows.parentOf(row.from || page) === rows.parentOf(page) ? t("Renamed {item}", { item: ITEM }) : t("Moved {item}", { item: ITEM });
        out.item = title(page);
        if (row.from) out.detail = this.fromText(row.from, page);
        break;
      case "deleted":
        if (row.items) { out.text = t("Deleted {count} pages", { count: row.items.length }); out.folder = row.folder || ""; out.open = "toggle"; }
        else { out.text = t("Deleted {item}", { item: ITEM }); out.item = title(page); out.open = false; }
        break;
      case "files":
        out.text = row.action === "created" ? t("Created {count} pages in {item}", { count: row.items.length, item: ITEM }) : t("Edited {count} pages in {item}", { count: row.items.length, item: ITEM });
        out.item = rows.tail(row.folder.split("/").at(-1), 24); out.folder = rows.parentOf(row.folder); out.open = "toggle";
        break;
      case "attachment":
        if (row.items?.length > 1) {
          out.text = t("Added {count} attachments to {item}", { count: row.items.length, item: ITEM }); out.item = rows.tail(row.folder.split("/").at(-1) || t("Vault root"), 24);
          out.folder = rows.parentOf(row.folder); out.open = "toggle";
        } else { const file = row.items?.[0] || row; out.text = t("Added the attachment {item}", { item: ITEM }); out.item = file.path.split("/").at(-1); out.folder = rows.parentOf(file.path); }
        break;
      case "task": case "completed":
        out.text = row.type === "task" ? t("Created the task {item}", { item: ITEM }) : t("Completed the task {item}", { item: ITEM });
        out.item = plainTitle(row.title || "", 120) || t("Untitled"); out.folder = "";
        break;
      case "review": out.text = t("Asked for a review of {item}", { item: ITEM }); out.item = title(page); break;
      case "approved": out.text = t("Approved {item}", { item: ITEM }); out.item = title(page); break;
      case "changes": out.text = t("Requested changes to {item}", { item: ITEM }); out.item = title(page); break;
      default: break;
    }
    return out;
  }
  // One row on the grid: source, kind icon, the sentence (verb, item, stats), folder and time; the actions take the time's
  // place on hover or focus; the second line says from where a page moved. Aggregate rows unfold to their pages.
  drawRow(parent, row, { sub = false } = {}) {
    const said = this.describe(row);
    const opens = said.open === true ? event => this.activate(row, event) : said.open === "toggle" ? () => this.toggle(row, node) : null;
    const node = kit.row(parent, opens ? { onOpen: opens } : {});
    node.classList.add("orbit-notify-feed-row"); if (sub) node.classList.add("is-sub");
    // Stable hooks for agents and tests: the kind of row (a type of activity-rows.js, or "files"), the source, the time,
    // the page's vault path and the task's ID.
    Object.assign(node.dataset, { kind: row.type, at: String(row.at), source: row.source || "", key: row.key || "" });
    if (row.path) node.dataset.path = row.path;
    if (row.id) node.dataset.id = row.id;
    if (said.open === "toggle") node.setAttribute("aria-expanded", String(this.expanded.has(row.key)));
    const source = kit.cell(node, "mod-icon orbit-notify-feed-source");
    if (!sub && SOURCES.includes(row.source)) {
      source.dataset.source = row.source; source.setAttribute("aria-label", sourceLabel(row.source));
      try { setIcon(source, SOURCE_ICONS[row.source]); } catch { /* Decoration. */ }
    }
    const kind = kit.cell(node, "mod-icon orbit-notify-feed-kind");
    kind.dataset.tone = TONES[row.type] || ""; kind.setAttribute("aria-hidden", "true");
    try { setIcon(kind, sub ? (/\.md$/i.test(row.path || "") ? "file-text" : "file") : ICONS[row.type] || "dot"); } catch { /* Decoration. */ }
    const sentence = kit.cell(node, "mod-title orbit-notify-feed-title");
    if (sub) kit.el(sentence, "span", "orbit-notify-feed-item", rows.pageTitle(row.path, this.repeated));
    else {
      const [before, after = ""] = said.text.split(ITEM);
      if (before.trim()) kit.el(sentence, "span", "orbit-notify-feed-verb", before.trim());
      // A long item keeps three characters when the line is narrow; a short one takes only its own width.
      if (said.item) kit.el(sentence, "span", `orbit-notify-feed-item${[...said.item].length > 3 ? " is-long" : ""}`, said.item);
      if (after.trim()) kit.el(sentence, "span", "orbit-notify-feed-verb", after.trim());
      if (row.type !== "files" && row.type !== "attachment" && row.path && this.agentPage(row.path)) {
        const mark = kit.el(sentence, "span", "orbit-notify-feed-agent"); mark.setAttribute("aria-label", t("Written by an agent"));
        try { setIcon(mark, "bot"); } catch { mark.textContent = "Agent"; }
      }
      if (said.stats) kit.el(sentence, "span", "orbit-notify-feed-stats", said.stats);
      if (said.open === "toggle") { const chevron = kit.el(sentence, "span", "orbit-notify-feed-toggle"); chevron.setAttribute("aria-hidden", "true"); try { setIcon(chevron, "chevron-right"); } catch { /* Decoration. */ } }
    }
    const folder = kit.cell(node, "mod-meta orbit-notify-feed-folder", rows.folderLabel(said.folder, this.folderUnits || 22));
    if (said.folder) { folder.title = said.folder; folder.dataset.folder = said.folder; }
    const time = kit.cell(node, "mod-num orbit-notify-feed-time", kit.relativeTime(row.at));
    time.dataset.at = String(row.at); time.title = new Date(row.at).toLocaleString(language());
    if (said.open === true) {
      const bar = kit.cell(node, "mod-actions orbit-notify-feed-actions");
      const button = kit.iconButton(bar, { icon: "arrow-up-right", label: t("Open"), size: "small", onClick: event => { event.stopPropagation(); this.activate(row, event, button); } });
      button.dataset.action = "open";
    }
    if (said.detail) kit.cell(node, "mod-detail orbit-notify-feed-detail", said.detail);
    if (said.open === "toggle" && this.expanded.has(row.key)) this.subRows(node, row);
    return node;
  }
  agentPage(path) {
    try { const file = this.app.vault.getAbstractFileByPath(path); return Boolean(file && this.app.metadataCache.getFileCache(file)?.frontmatter?.origin === "agent"); } catch { return false; }
  }
  // An aggregate row unfolds to its pages, one sub-row each, right below it.
  toggle(row, node) {
    const open = !this.expanded.has(row.key);
    if (open) this.expanded.add(row.key); else this.expanded.delete(row.key);
    node.setAttribute("aria-expanded", String(open));
    if (open) this.subRows(node, row); else if (node.nextElementSibling?.classList.contains("orbit-notify-feed-sub")) node.nextElementSibling.remove();
  }
  subRows(node, row) {
    if (node.nextElementSibling?.classList.contains("orbit-notify-feed-sub")) return;
    const box = node.ownerDocument.createElement("div");
    box.className = "orbit-notify-feed-sub"; box.setAttribute("role", "list");
    node.after(box);
    for (const part of row.items || []) {
      const sub = this.drawRow(box, { ...part, key: `${row.key}\u0000${part.path}` }, { sub: true });
      if (part.type === "deleted") sub.classList.remove("is-action");
    }
    this.times();
  }
  // Relative times in place (when the tab comes to the front and after each page; no timer).
  times() {
    for (const element of this.body?.querySelectorAll(".orbit-notify-feed-time[data-at]") || []) {
      const text = kit.relativeTime(Number(element.dataset.at));
      if (element.textContent !== text) element.textContent = text;
    }
  }
  activate(row, event, button = null) { this.act(() => this.plugin.openActivityItem(row, event), button); }

  // ---- Popovers and filter chips -------------------------------------------------------------------------------------
  rangeMenu(anchor = this.rangeButton) {
    kit.popover(anchor, (panel, close) => {
      const section = kit.popSection(panel);
      for (const id of RANGES) {
        const hint = id === "visit" && this.data?.since && this.range === "visit" ? kit.relativeTime(this.data.since) : "";
        kit.popRow(section, { label: rangeLabel(id), hint, checked: this.range === id, onClick: () => { close(); if (this.range !== id) { this.range = id; void this.read(); } } }).dataset.range = id;
      }
    }, { placement: "bottom-start", width: 240 });
  }
  // How many rows each source or kind would show with the other filters as they are, for the popovers' hints.
  counts(field) {
    const state = this.state(), counts = new Map();
    if (!this.data) return counts;
    const filters = { sources: field === "source" ? [] : state.sources, hidden: field === "type" ? [] : state.hidden, query: this.query, text: event => this.searchText(event) };
    for (const row of rows.aggregate(this.data.events.filter(event => rows.passes(event, filters)))) {
      const key = field === "type" ? (row.type === "files" ? row.action : row.type) : row.source;
      if (key) counts.set(key, (counts.get(key) || 0) + 1);
    }
    return counts;
  }
  sourceMenu(anchor = this.sourceButton) {
    kit.popover(anchor, panel => {
      const counts = this.counts("source"), choices = [];
      const sync = () => { const chosen = this.state().sources; both.setAttribute("aria-pressed", String(!chosen.length)); for (const row of choices) row.setAttribute("aria-pressed", String(chosen.includes(row.dataset.value))); };
      const both = kit.popRow(kit.popSection(panel), { label: t("All sources"), checked: !this.state().sources.length, onClick: () => { this.changeFilters({ sources: [] }); sync(); } });
      both.dataset.value = "";
      const section = kit.popSection(panel, t("Source"));
      for (const id of SOURCES) {
        const row = kit.popRow(section, { label: sourceLabel(id), icon: SOURCE_ICONS[id], hint: counts.get(id) ? String(counts.get(id)) : "", checked: this.state().sources.includes(id),
          onClick: () => { const chosen = new Set(this.state().sources); if (chosen.has(id)) chosen.delete(id); else chosen.add(id); this.changeFilters({ sources: chosen.size === SOURCES.length ? [] : [...chosen] }); sync(); } });
        row.dataset.value = id; choices.push(row);
      }
    }, { placement: "bottom-end", width: 240 });
  }
  typeMenu(anchor = this.typeButton) {
    kit.popover(anchor, panel => {
      const counts = this.counts("type"), choices = [];
      const sync = () => { const hidden = this.state().hidden; for (const row of choices) row.setAttribute("aria-pressed", String(!hidden.includes(row.dataset.value))); };
      kit.popRow(kit.popSection(panel), { label: t("Default types"), icon: "rotate-ccw", onClick: () => { this.changeFilters({ hidden: [...rows.HIDDEN_TYPES] }); sync(); } }).dataset.value = "default";
      for (const section of rows.SECTIONS) {
        const block = kit.popSection(panel, sectionLabel(section));
        for (const [id, , icon] of rows.TYPES.filter(type => type[1] === section)) {
          const row = kit.popRow(block, { label: typeLabel(id), icon, hint: counts.get(id) ? String(counts.get(id)) : "", checked: !this.state().hidden.includes(id),
            onClick: () => { const hidden = new Set(this.state().hidden); if (hidden.has(id)) hidden.delete(id); else hidden.add(id); this.changeFilters({ hidden: [...hidden] }); sync(); } });
          row.dataset.value = id; choices.push(row);
        }
      }
    }, { placement: "bottom-end", width: 260 });
  }
  groupMenu(anchor = this.groupButton) {
    kit.popover(anchor, (panel, close) => {
      const section = kit.popSection(panel, t("Group by"));
      for (const id of GROUPINGS) kit.popRow(section, { label: groupingLabel(id), icon: GROUPING_ICONS[id], checked: this.state().grouping === id, onClick: () => { close(); this.changeFilters({ grouping: id }); } }).dataset.value = id;
    }, { placement: "bottom-end", width: 220 });
  }
  // Row 2: one chip per active filter, then Clear; the kit hides the row while it is empty.
  chips() {
    if (!this.sub || this.mode !== "feed") return;
    const { start } = this.sub, state = this.state();
    start.replaceChildren();
    const few = names => (names.length > 2 ? `${names.slice(0, 2).join("、")} +${names.length - 2}` : names.join("、"));
    if (state.sources.length) kit.filterChip(start, { icon: "arrow-left-right", field: t("Source"), value: few(state.sources.map(sourceLabel)), onOpen: anchor => this.sourceMenu(anchor), onRemove: () => this.changeFilters({ sources: [] }) }).dataset.filter = "sources";
    if (this.typesChanged(state)) {
      const shown = rows.TYPE_IDS.filter(id => !state.hidden.includes(id)).map(typeLabel);
      kit.filterChip(start, { icon: "list-filter", field: t("Type"), value: shown.length ? few(shown) : t("None"), onOpen: anchor => this.typeMenu(anchor), onRemove: () => this.changeFilters({ hidden: [...rows.HIDDEN_TYPES] }) }).dataset.filter = "types";
    }
    if (this.query) kit.filterChip(start, { icon: "search", field: t("Search"), value: this.query, onOpen: () => this.search.input.focus(), onRemove: () => { this.search.set(""); this.query = ""; this.render(); } }).dataset.filter = "search";
    if (start.childElementCount) kit.button(start, { label: t("Clear"), variant: "quiet", size: "small", onClick: () => this.clear() }).dataset.action = "clear";
  }
}

// The view as plugin methods (mixed into the plugin like its other parts).
class Activity {
  // The view's device state: grouping, chosen sources, hidden types, folded groups, the mode and the dashboard's choices.
  activityState() { return this.device?.activity || activityState(null); }
  saveActivityState(patch) { this.saveDevice({ activity: activityState({ ...this.activityState(), ...patch }) }, { quiet: true }); }
  // What the view shows for a range: { at (when it was read), since, more, events }. The change log is read now (once it
  // has started: startedLog waits for that); the titles of tasks come from the record service, and a task that no longer
  // exists is left out.
  async activityData(range) {
    const log = await this.startedLog();
    await this.ensureStore();
    const at = Date.now();
    let since = range === "today" ? new Date(new Date(at).setHours(0, 0, 0, 0)).getTime() : at - (range === "month" ? 30 : 7) * DAY;
    if (range === "visit") { const visit = this.store().get("visit:at"); if (Number.isSafeInteger(visit) && visit > 0) since = visit; }
    const span = this.logger?.span?.("notify.activity");
    const { entries, more } = await log.read({ since, limit: MAX_ENTRIES });
    const vault = this.app.vault, exists = path => Boolean(vault.getAbstractFileByPath(path));
    // Notes and files the view shows: not hidden, not among Obsidian's excluded files, not Orbit's own.
    const shown = path => typeof path === "string" && safePath(path, "") && !protectedPath(path) && !archivedPath(path, this.app) && !inStore(path) && !isPersonalTaskPath(path, this.app);
    const api = this.provider();
    const tasks = rows.taskRows(entries).map(event => ({ ...event, title: record(api, "task", event.id)?.values?.title })).filter(event => typeof event.title === "string");
    const events = [...rows.placeRows(rows.pageRows(entries), { exists, shown }), ...rows.attachmentRows(entries, { exists, shown }), ...tasks,
      ...rows.reviewRows(entries).filter(event => exists(event.path) && shown(event.path))];
    span?.end?.({ range, entries: entries.length, events: events.length });
    return { at, since, more, events };
  }
  // Whether the view would show a row of `data` with this device's filters.
  activityShows(data) {
    const state = this.activityState();
    return data.events.some(event => rows.passes(event, { sources: state.sources, hidden: state.hidden }));
  }
  // The last visit, for every device of the person: the time the view read, else now. Never while the plugin goes (a
  // reload or an unload is no visit).
  async markVisit(at = Date.now()) {
    const going = () => !this.active || this.unloading === true;
    if (going()) throw new Error(t("Orbit Notify is unloading."));
    const store = await this.ensureStore();
    if (going()) throw new Error(t("Orbit Notify is unloading."));
    if (!store || store.memory) throw new Error(t("Orbit Personal is still starting. Try again in a moment."));
    store.setMany({ "visit:at": Math.min(at, Date.now()) });
  }
  // A row's place: the page (in the tab the click names), the attachment, the task in Board.
  async openActivityItem(row, event = null) {
    const page = path => { if (!path || !this.app.vault.getAbstractFileByPath(path)) throw new Error(t("This page is no longer available.")); return path; };
    switch (row.type) {
      case "created": case "edited": case "moved": case "review": case "approved": case "changes": return openPlace(this.app, { path: page(row.path) }, { mode: this.openMode(event) });
      case "attachment": {
        const path = page(row.items?.[0]?.path || row.path), mode = this.openMode(event);
        return this.app.workspace.openLinkText(path, "", ["tab", "split", "window"].includes(mode) ? mode : false);
      }
      case "task": case "completed": return this.openTask(row.id);
      default: return null;
    }
  }
  // Opens the view in the main area (a background open keeps the note in front). A view that is open already is shown and,
  // when the person opens it (focus), read again.
  async openActivity({ focus = true } = {}) {
    if (!this.active) return null;
    const workspace = this.app.workspace;
    let leaf = workspace.getLeavesOfType(ACTIVITY).find(item => item.getRoot?.() === workspace.rootSplit);
    const open = leaf?.view instanceof ActivityView ? leaf.view : null;
    if (open && focus) void (open.mode === "stats" ? open.board?.read() : open.read());
    if (!leaf) {
      const previous = workspace.getMostRecentLeaf?.(workspace.rootSplit) || null;
      leaf = workspace.getLeaf("tab");
      await leaf.setViewState({ type: ACTIVITY, active: focus });
      if (!focus && previous && previous !== leaf) { try { workspace.setActiveLeaf(previous, { focus: true }); } catch { /* The view stays in front. */ } }
    }
    if (focus) { workspace.setActiveLeaf?.(leaf, { focus: true }); await workspace.revealLeaf?.(leaf); }
    return leaf.view;
  }
  // On start (this device's choice, off by default): once the change log has started and the record service had a moment,
  // the view opens as a background tab when the range since the last visit holds a row it would show.
  // A tab that Orbit Personal 0.0.1 left open carries that version's view type, which nothing draws any more: the first
  // one becomes My activity, a further one closes.
  async adoptOldTabs() {
    const workspace = this.app.workspace, old = [];
    workspace.iterateAllLeaves(leaf => { try { if (leaf.getViewState?.()?.type === OLD_ACTIVITY) old.push(leaf); } catch { /* A leaf without a state. */ } });
    for (const leaf of old) {
      try {
        if (workspace.getLeavesOfType(ACTIVITY).length) leaf.detach();
        else { await leaf.setViewState({ type: ACTIVITY, active: false }); await leaf.loadIfDeferred?.(); }
      } catch { /* The tab stays as it is. */ }
    }
  }
  activityOnStart() {
    if (this.device?.activityOnStart !== true || this.activityStarted) return;
    this.activityStarted = true;
    const timer = setTimeout(() => {
      void (async () => {
        if (!this.active || this.app.workspace.getLeavesOfType(ACTIVITY).length) return;
        try { const data = await this.activityData("visit"); if (this.active && this.activityShows(data)) await this.openActivity({ focus: false }); }
        catch { /* The change log is not available: nothing opens this time. */ }
      })();
    }, START_DELAY_MS);
    this.register(() => clearTimeout(timer));
  }
}

// The view's device state, as read from local storage or a patch: grouping (day, source or folder), chosen sources (none:
// both), hidden types (moves by default), folded groups (key → false; the newest FOLDS_MAX kept), the view (the list,
// "feed", or the dashboard, "stats") and the dashboard's choices (stats-view.js boardState: range, layout, hidden tiles,
// each tile's metric and table twin, the layout's version).
function activityState(value) {
  const list = (items, test, max) => (Array.isArray(items) ? [...new Set(items.filter(test))].slice(0, max) : null);
  const folds = value?.folds && typeof value.folds === "object" && !Array.isArray(value.folds)
    ? Object.fromEntries(Object.entries(value.folds).filter(([key, open]) => typeof key === "string" && key.length <= 300 && open === false).slice(-FOLDS_MAX)) : {};
  return { grouping: GROUPINGS.includes(value?.grouping) ? value.grouping : "day", sources: list(value?.sources, id => SOURCES.includes(id), SOURCES.length) || [],
    hidden: list(value?.hidden, id => rows.TYPE_IDS.includes(id), rows.TYPE_IDS.length) || [...rows.HIDDEN_TYPES], folds,
    view: value?.view === "stats" ? "stats" : "feed", stats: boardState(value?.stats) };
}

module.exports = { ActivityView, Activity, ACTIVITY, activityState };
