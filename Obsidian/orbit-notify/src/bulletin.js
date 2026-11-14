"use strict";
// Orbit Notify: team activity (团队动态), redesigned in round Feature 12 (0.1.0-dev.6) on the suite's UI kit. One tab in
// the main area lists what the team did, newest first: pages created, edited, moved and deleted, attachments, comments,
// decisions and votes, tasks, reviews and releases, in groups by day (or by member or folder) that fold. One toolbar row
// holds the range, the search, the member and type filters, the grouping, fold all, refresh and 全部标为已看; a second row
// shows the filters while any is set. team-feed.js turns what was read into rows without abstract ones.
//
// The sources are read when the view opens, when it is opened again and when its range changes, never in the
// background: one read-only `git log` of Markdown paths (markdownLog, at most 2,000 commits), one log of added, deleted
// and renamed files for attachments (git.changes), Identity's records, moves and document lifecycles as they are now, and
// the plugin's verified release records. Rows are drawn 30 at a time; before a row is drawn, its page's two versions are
// read in one cat-file batch with the rows around it, to tell a body change from a property or link change
// (activity.js sameText) and to say in one line what changed. That text serves the row on screen only: it is never
// stored, logged or sent. Nothing about the board is written anywhere except the account's last visit (account state,
// namespace `notify`): `visit:head`, the HEAD commit the member saw, and `visit:at`, written by 全部标为已看 or when the member
// closes the tab after it was the active tab for at least five seconds (a reload or an unload of the plugin, which closes
// the tab too, writes nothing); one account's devices agree. The filters, the grouping
// and the folded groups are this device's (`orbit-notify-device`, field `bulletin`).
//
// From round Feature 13 (0.1.0-dev.7) a view switch at the toolbar's start (动态 | 统计) turns the tab into the statistics
// dashboard (stats-view.js, with Collab's model in stats-team.js and the numbers of stats-data.js) and back. The feed
// keeps every control and behaviour; the dashboard's toolbar holds its range, the member scope, 编辑布局 and 刷新 (in
// the edit mode 添加组件, 恢复默认 and 完成), and row 2 the focused day. Only time spent in the feed counts towards a
// visit. The mode and the dashboard's choices (range, scope, layout, hidden tiles, each tile's metric and table) are this
// device's too (fields `view` and `stats` of `bulletin`).
const { ItemView, Notice, setIcon } = require("obsidian");
const kit = require("../../orbit-collab-core/ui-kit");
const { displayName, plainText, plainTitle, reviewPagePath, documentLifecycle } = require("../../orbit-collab-core/notifications");
const { archivedPath, protectedPath, safePath, hiddenPath } = require("../../orbit-collab-core/markdown");
const { inStore } = require("../../orbit-collab-core/store-layout");
const { isPersonalTaskPath } = require("../../orbit-collab-core/personal-tasks");
const { sameText } = require("../../orbit-collab-core/activity");
const { decisionState } = require("../../orbit-core/collab/decisions-tally");
const { validLogin } = require("../../orbit-core/runtime/login");
const { openPlace } = require("../../orbit-collab-core/reveal");
const { t, language } = require("../../orbit-core/runtime/i18n");
const { PAGE, sentinel } = require("../../orbit-collab-core/windowed-list");
const { DAY, memberList } = require("./common");
const feed = require("./team-feed");
const { createStatsBoard, boardState, dateText, RANGES: STATS_RANGES } = require("./stats-view");
const { teamModel } = require("./stats-team");

const BULLETIN = "orbit-notify-bulletin";
// Ranges: since the last visit (the visit's HEAD, else the last 7 days), today, the last 7 or 30 days.
const RANGES = [["visit", "Since your last visit"], ["today", "Today"], ["week", "7 days"], ["month", "30 days"]];
const GROUPINGS = [["day", "By day", "calendar-days"], ["member", "By member", "users"], ["folder", "By folder", "folder"]];
const SECTIONS = [["pages", "Pages"], ["comments", "Comments"], ["decisions", "Decisions"], ["tasks", "Tasks"], ["reviews", "Reviews"], ["other", "Other"]];
// At most this many commits are read; a visit counts when the tab was active this long; the start waits at most this
// long for Orbit Sync's first cycle before it looks anyway; at most this many folded groups are remembered.
const MAX_COMMITS = 2000, VISIT_MS = 5000, START_WAIT_MS = 120000, FOLDS_MAX = 200;
// Files that Orbit keeps by itself outside its store, by name, are no one's attachments: a member folder's marker
// (member-folders.js MARKER, written by Identity when it sets up the folder).
const ORBIT_FILES = new Set(["orbit-member-folder.json"]);
// Orbit Sync states that end a cycle (with or without success): the session's first one lets the board open on start.
const RUNNING = new Set(["idle", "syncing", "busy", "waiting"]);
const ICONS = { ...Object.fromEntries(feed.TYPES.map(([id, , icon]) => [id, icon])), files: "files" };
// The tone of a kind's icon: green adds, red removes, the accent finishes; the rest stay muted.
const TONES = { created: "green", files: "green", attachment: "green", deleted: "red", completed: "accent", approved: "green", changes: "orange", closed: "accent" };
// The sentence of each row: the actor first, then this template with the item in its place ({item}), so word order follows
// the language. Aggregate rows name their count.
const VERBS = { created: "created {item}", edited: "edited {item}", moved: "moved {item}", renamed: "renamed {item}", deleted: "deleted {item}",
  deletedMany: "deleted {count} pages", filesCreated: "created {count} files in {item}", filesEdited: "edited {count} files in {item}",
  attachment: "added the attachment {item}", attachments: "added {count} attachments to {item}", thread: "commented on {item}", reply: "replied in {item}",
  resolved: "resolved a comment on {item}", decision: "started the decision {item}", vote: "voted “{option}” on {item}", closed: "closed the decision {item}",
  task: "created the task {item}", assigned: "assigned {item} to {name}", completed: "completed {item}", review: "asked for a review of {item}",
  approved: "approved {item}", changes: "requested changes to {item}", release: "released {item}" };
const editKey = row => (row.type === "edited" && row.base ? `e\u0000${row.base}:${row.start}\u0000${row.last}:${row.gitPath}` : row.type === "created" && row.last ? `c\u0000${row.last}:${row.gitPath}` : "");
const SEARCH_TEXTS = new WeakMap();
const FEED_MEMO_MAX = 12;

class BulletinView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf); this.plugin = plugin; this.range = "visit"; this.query = ""; this.generation = 0; this.drawing = 0;
    this.activeSince = 0; this.activeMs = 0; this.shownHead = ""; this.data = null;
    // The view's mode ("feed" or "stats", from the device's state on open) and the dashboard, made on its first showing.
    this.mode = "feed"; this.board = null; this.feedRead = false;
    // Body checks of this read (by the two versions they compared), memoized feed slices and keyed DOM rows.
    this.checks = new Map(); this.expanded = new Set();
    this.feedMemo = new Map(); this.countsMemo = new Map(); this.rowNodes = new Map();
  }
  getViewType() { return BULLETIN; }
  getDisplayText() { return t("Team activity"); }
  getIcon() { return "megaphone"; }
  async onOpen() {
    this.contentEl.classList.add("orbit-notify-bulletin");
    // The board lives in the main area only: a leaf restored or dragged into a sidebar gives way to a main-area tab.
    if (this.leaf.getRoot?.() !== this.app.workspace.rootSplit) { window.setTimeout(() => { void this.plugin.openBulletin({ focus: false }).then(() => this.leaf.detach()); }, 0); return; }
    // How long the tab was the active one: only a visit that was looked at counts (a background tab never writes). Coming
    // to the front also brings the relative times up to date (no timer runs).
    this.registerEvent(this.app.workspace.on("active-leaf-change", leaf => { this.track(leaf); if (leaf === this.leaf) this.times(); }));
    this.mode = this.state().view;
    this.track(this.app.workspace.activeLeaf);
    this.build();
    if (this.mode === "stats") this.showStats(); else await this.read();
  }
  // Only time in the feed counts towards a visit: the clock runs while this tab is active and shows the feed.
  track(leaf) {
    const now = Date.now();
    if (this.activeSince) { this.activeMs += now - this.activeSince; this.activeSince = 0; }
    if (leaf === this.leaf && this.mode === "feed") this.activeSince = now;
  }
  async onClose() {
    this.track(null); this.generation++; this.drawing++; this.end?.disconnect(); this.resizer?.disconnect();
    this.feedMemo.clear(); this.countsMemo.clear(); this.rowNodes.clear();
    this.board?.destroy(); this.board = null;
    // Only the member's own close of a tab they looked at is a visit: on 自上次查看, after it was the active tab for
    // VISIT_MS. A reload or an unload of the plugin closes the view as well, before the plugin's onunload: the plugin's
    // `unloading` says so (plugin.js unload), and then nothing is marked as seen.
    if (this.plugin.unloading || !this.plugin.active || this.range !== "visit" || !this.shownHead || this.activeMs < VISIT_MS) return;
    // A visit that cannot be written (Identity not ready, no Git) is not recorded: the diagnostics keep the error's name.
    try { await this.plugin.markVisit(this.shownHead); }
    catch (error) { this.plugin.logger?.warn?.("notify.visit-failed", { error: error?.name || "Error" }); }
  }
  // This device's filters, grouping and folds (plugin.device.bulletin), and a change to them.
  state() { return this.plugin.bulletinState(); }
  setState(patch) { this.plugin.saveBulletin(patch); this.render(); }

  // The toolbar: the title, the view switch and the range on the left; in the feed search, members, types, grouping, fold
  // all, refresh and the primary action on the right, and row 2 holds the active filters; in the dashboard the scope,
  // 编辑布局 and 刷新 (while the layout is edited 添加组件, 恢复默认 and the primary 完成), and row 2 the focused day.
  // Both sets are made once; the mode shows one of them (controls()). Controls fold into More when the tab is narrow, the
  // least important first; the primary action never folds.
  build() {
    const root = this.contentEl;
    root.replaceChildren();
    root.classList.toggle("is-stats", this.mode === "stats");
    const head = kit.el(root, "div", "orbit-notify-bulletin-head"), bar = this.bar = kit.toolbar(head);
    kit.el(bar.start, "span", "orbit-ui-toolbar-title", t("Team activity"));
    this.viewSwitch = kit.segmented(bar.start, { options: [{ id: "feed", label: t("Activity"), icon: "list" }, { id: "stats", label: t("Statistics"), icon: "chart-column" }],
      value: this.mode, label: t("View"), onChange: mode => this.setMode(mode) });
    this.viewSwitch.el.dataset.action = "view";
    this.rangeButton = kit.button(bar.start, { label: t(RANGES[0][1]), variant: "quiet", onClick: () => this.rangeMenu() });
    this.rangeButton.dataset.action = "range"; this.rangeButton.dataset.fold = "2"; this.rangeButton.setAttribute("aria-haspopup", "dialog");
    const chevron = kit.el(this.rangeButton, "span", "orbit-notify-bulletin-chevron"); chevron.setAttribute("aria-hidden", "true");
    try { setIcon(chevron, "chevron-down"); } catch { /* Decoration. */ }
    this.search = kit.search(bar.end, { placeholder: t("Search titles…"), value: this.query, delay: 150, onInput: text => { this.query = text.trim(); this.render(); } });
    this.search.el.dataset.fold = "4";
    const control = (icon, label, action, fold, onClick, expand = true) => {
      const node = kit.iconButton(bar.end, { icon, label: t(label), expand, badge: expand ? "" : undefined, onClick });
      node.dataset.action = action; node.dataset.fold = fold;
      if (expand) node.setAttribute("aria-haspopup", "dialog");
      return node;
    };
    this.memberButton = control("users", "Members", "members", "3", () => this.memberMenu());
    this.typeButton = control("list-filter", "Type", "types", "3", () => this.typeMenu());
    this.groupButton = control("layers", "Group by", "grouping", "2", () => this.groupMenu());
    this.foldButton = control("chevrons-down-up", "Fold all", "fold", "1", () => this.foldAll(), false);
    this.refreshButton = control("refresh-cw", "Refresh", "refresh", "1", () => { void this.read(); }, false);
    this.seen = kit.button(bar.end, { label: t("Mark all as seen"), variant: "primary", onClick: () => this.act(async () => { await this.plugin.markVisit(this.shownHead); this.range = "visit"; await this.read(); }, this.seen) });
    this.seen.dataset.action = "seen";
    this.feedControls = { start: [this.rangeButton], end: [this.search.el, this.memberButton, this.typeButton, this.groupButton, this.foldButton, this.refreshButton, this.seen] };
    // The dashboard's controls.
    const stats = this.state().stats;
    this.statsRange = kit.segmented(bar.start, { options: STATS_RANGES.map(days => ({ id: String(days), label: days === 365 ? t("1 year") : t("{count} days", { count: days }) })),
      value: String(stats.range), label: t("Range"), onChange: id => this.board?.setRange(Number(id)) });
    Object.assign(this.statsRange.el.dataset, { action: "stats-range", fold: "2" });
    const quiet = (label, icon, action, fold, onClick, variant = "quiet") => {
      const node = kit.button(bar.end, { label: t(label), icon, variant, onClick });
      node.dataset.action = action; if (fold) node.dataset.fold = fold;
      return node;
    };
    this.scopeButton = quiet("All members", undefined, "scope", "3", () => this.board?.openScopes(this.scopeButton));
    this.scopeButton.setAttribute("aria-haspopup", "dialog");
    this.layoutButton = quiet("Edit layout", "layout-grid", "layout", "1", () => this.board?.setEditing(true));
    this.statsRefresh = kit.iconButton(bar.end, { icon: "refresh-cw", label: t("Refresh"), onClick: () => { void this.board?.read(); } });
    Object.assign(this.statsRefresh.dataset, { action: "refresh", fold: "1" });
    this.addButton = quiet("Add widget", "plus", "add-widget", "", () => this.board?.openGallery(this.addButton));
    this.addButton.setAttribute("aria-haspopup", "dialog");
    this.resetButton = quiet("Restore default", "rotate-ccw", "reset-layout", "1", () => this.board?.reset());
    this.doneButton = quiet("Done editing", undefined, "done", "", () => this.board?.setEditing(false), "primary");
    this.statsControls = { start: [this.statsRange.el], end: [this.scopeButton, this.layoutButton, this.statsRefresh], editing: [this.addButton, this.resetButton, this.doneButton] };
    this.sub = kit.toolbar(head, { sub: true });
    this.body = kit.el(root, "div", "orbit-notify-bulletin-body");
    this.statsHost = kit.el(root, "div", "orbit-notify-bulletin-stats");
    // Only the mode's own body takes room: the dashboard's host has padding of its own, also while it is empty.
    this.body.hidden = this.mode === "stats"; this.statsHost.hidden = this.mode !== "stats";
    this.controls();
    this.labels();
  }
  // Shows the toolbar controls of the mode (and of the dashboard's edit mode); the others leave the row.
  controls() {
    const stats = this.mode === "stats", editing = stats && Boolean(this.board?.editing), feedSet = this.feedControls, statsSet = this.statsControls;
    const start = stats ? statsSet.start : feedSet.start, end = stats ? (editing ? statsSet.editing : statsSet.end) : feedSet.end, wanted = new Set([...start, ...end]);
    for (const node of [...feedSet.start, ...feedSet.end, ...statsSet.start, ...statsSet.end, ...statsSet.editing]) if (!wanted.has(node)) node.remove();
    // Re-placed only when they are not in order yet (a move would drop the focus of a control).
    for (const [row, list] of [[this.bar.start, start], [this.bar.end, end]]) {
      const shown = [...row.children].filter(node => list.includes(node));
      if (shown.length !== list.length || shown.some((node, index) => node !== list[index])) for (const node of list) row.appendChild(node);
    }
    this.statsEditing = editing;
    this.bar.fit();
  }
  // Switches between the feed and the dashboard; the device keeps the choice. The visit clock runs only in the feed.
  setMode(mode) {
    if ((mode !== "feed" && mode !== "stats") || mode === this.mode) return;
    this.mode = mode;
    this.plugin.saveBulletin({ view: mode });
    this.track(this.app.workspace.activeLeaf);
    this.contentEl.classList.toggle("is-stats", mode === "stats");
    this.viewSwitch.set(mode);
    if (mode === "stats") this.showStats(); else this.showFeed();
  }
  showFeed() {
    if (this.board?.editing) this.board.setEditing(false);
    this.statsHost.hidden = true; this.body.hidden = false;
    this.controls(); this.chips(); this.labels();
    if (!this.feedRead) void this.read(); else this.times();
  }
  // The dashboard, made on its first showing; every showing reads again (a warm read takes milliseconds).
  showStats() {
    this.body.hidden = true; this.statsHost.hidden = false;
    this.board ||= createStatsBoard({
      host: this.statsHost, model: teamModel({ provider: () => this.plugin.provider() }), state: this.state().stats, logger: this.plugin.logger,
      load: options => this.plugin.statsData(options),
      backfill: options => this.plugin.statsBackfill(options).then(result => Number(result?.computed) > 0),
      saveState: stats => this.plugin.saveBulletin({ stats }),
      onState: () => this.statsLabels(),
      openFolder: path => this.revealFolder(path),
      notify: text => new Notice(text),
    });
    this.controls(); this.statsLabels();
    void this.board.read();
  }
  // The dashboard's toolbar as the board stands: the scope's chip and name (the scope control hides when the model has no
  // scopes), the range, the edit mode's controls, the refresh's spinner and the focused day in row 2.
  statsLabels() {
    const board = this.board;
    if (this.mode !== "stats" || !board || !this.scopeButton) return;
    const entry = board.scopeEntry(), label = this.scopeButton.querySelector(".orbit-ui-btn-label");
    if (label) label.textContent = entry?.label || t("All members");
    this.scopeButton.querySelector(":scope > .orbit-notify-bulletin-face")?.remove();
    const face = this.contentEl.ownerDocument.createElement("span");
    face.className = "orbit-notify-bulletin-face"; face.setAttribute("aria-hidden", "true");
    try { if (entry?.icon) { entry.icon(face); face.firstElementChild?.removeAttribute("title"); face.firstElementChild?.removeAttribute("aria-label"); } else setIcon(face, "users"); } catch { /* No chip. */ }
    if (face.firstElementChild) this.scopeButton.insertBefore(face, this.scopeButton.firstChild);
    this.scopeButton.hidden = Boolean(board.stats) && !board.scopes().length;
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
  // A folder of the dashboard in the file explorer, as Orbit Projects shows one.
  revealFolder(path) {
    const folder = this.app.vault.getAbstractFileByPath(path), explorer = this.app.workspace.getLeavesOfType("file-explorer")[0];
    if (!folder || typeof explorer?.view?.revealInFolder !== "function") return false;
    explorer.view.revealInFolder(folder);
    void this.app.workspace.revealLeaf?.(explorer);
    return true;
  }
  // The range button names the range; the filter buttons count what they hold; the fold button says what it does next.
  labels() {
    const range = RANGES.find(([id]) => id === this.range) || RANGES[0], label = this.rangeButton.querySelector(".orbit-ui-btn-label");
    if (label) label.textContent = t(range[1]);
    const state = this.state(), shown = feed.TYPE_IDS.filter(id => !state.hidden.includes(id));
    const badge = (node, value) => { const element = node.querySelector(".orbit-ui-btn-badge"); if (element) element.textContent = value ? String(value) : ""; };
    badge(this.memberButton, state.members.length);
    badge(this.typeButton, this.typesChanged(state) ? shown.length : "");
    const folded = this.groups?.length && this.groups.every(group => this.folded(group.key));
    this.foldButton.setAttribute("aria-label", t(folded ? "Unfold all" : "Fold all"));
    this.foldButton.replaceChildren(); try { setIcon(this.foldButton, folded ? "chevrons-up-down" : "chevrons-down-up"); } catch { /* Decoration. */ }
    this.bar.fit();
  }
  typesChanged(state = this.state()) { return [...state.hidden].sort().join() !== [...feed.HIDDEN_TYPES].sort().join(); }
  // Toolbar and row actions: a button waits with the kit's spinner while its task runs (a row never takes is-loading,
  // which Obsidian would draw as a progress bar); a failure shows as a notice.
  act(task, button = null) {
    if (button) { button.disabled = true; button.classList.add("is-loading"); button.setAttribute("aria-busy", "true"); }
    void Promise.resolve().then(task).catch(error => new Notice(t(error?.message || "Team activity is unavailable."))).finally(() => {
      if (!button?.isConnected) return;
      button.disabled = false; button.classList.remove("is-loading"); button.removeAttribute("aria-busy");
    });
  }

  // One read for the chosen range; a newer choice supersedes a read still running. Not named `load`: Obsidian's View.open
  // calls the view's Component load, which must stay Obsidian's, or the events registered in onOpen are never released.
  async read() {
    const generation = ++this.generation;
    this.feedRead = true;
    this.drawing++; this.end?.disconnect(); this.end = null; this.data = null; this.checks.clear(); this.expanded.clear();
    this.feedMemo.clear(); this.countsMemo.clear(); this.rowNodes.clear();
    this.labels();
    this.body.replaceChildren();
    const loading = kit.el(this.body, "div", "orbit-notify-bulletin-loading");
    kit.spinner(loading); kit.el(loading, "span", "", t("Loading team activity…"));
    this.refreshButton.classList.add("is-loading"); this.refreshButton.setAttribute("aria-busy", "true");
    let data;
    try { data = await this.plugin.bulletinData(this.range); }
    catch (error) {
      if (generation !== this.generation) return;
      this.body.replaceChildren();
      kit.empty(this.body, { icon: "circle-alert", text: t(error?.message || "Team activity is unavailable."), action: { label: t("Refresh"), icon: "refresh-cw", size: "small", onClick: () => { void this.read(); } } });
      return;
    } finally { if (generation === this.generation) { this.refreshButton.classList.remove("is-loading"); this.refreshButton.removeAttribute("aria-busy"); } }
    if (generation !== this.generation) return;
    this.data = data; this.shownHead = data.head;
    this.render();
  }
  filterKey(state = this.state()) {
    const members = state.members.length > 1 ? [...state.members].sort().join(",") : state.members[0] || "";
    const hidden = state.hidden.length > 1 ? [...state.hidden].sort().join(",") : state.hidden[0] || "";
    return `${this.data?.actor || ""}\u0000${state.own ? 1 : 0}\u0000${members}\u0000${hidden}\u0000${String(this.query || "").trim().toLocaleLowerCase()}`;
  }
  feedModel(state = this.state()) {
    const data = this.data, fKey = this.filterKey(state);
    let entry = this.feedMemo.get(fKey);
    if (!entry || entry.data !== data) {
      const needle = String(this.query || "").trim().toLocaleLowerCase();
      const memberSet = state.members.length ? new Set(state.members) : null;
      const hiddenSet = new Set(state.hidden);
      const events = data.events.filter(event => feed.passes(event, { actor: data.actor, own: state.own, members: state.members, memberSet, hidden: state.hidden, hiddenSet, query: this.query, needle, lowerText: item => this.lowerSearchText(item) }));
      const rows = feed.aggregate(events), repeated = feed.repeatedNames(rows);
      entry = { data, fKey, rows, repeated, grouped: new Map() };
      if (this.feedMemo.size >= FEED_MEMO_MAX) this.feedMemo.delete(this.feedMemo.keys().next().value);
      this.feedMemo.set(fKey, entry);
    } else {
      this.feedMemo.delete(fKey);
      this.feedMemo.set(fKey, entry);
    }
    let grouped = entry.grouped.get(state.grouping);
    if (!grouped) {
      grouped = feed.groupRows(entry.rows, state.grouping);
      entry.grouped.set(state.grouping, grouped);
    }
    return { fKey, rows: entry.rows, repeated: entry.repeated, grouped };
  }
  // Filters and groups what was read and draws the first page; no Git read. Body checks already made are kept.
  render() {
    const drawing = ++this.drawing;
    this.end?.disconnect(); this.end = null;
    this.labels(); this.chips();
    if (!this.data || !this.body) return;
    const state = this.state(), model = this.feedModel(state);
    this.activeFilterKey = model.fKey;
    this.rows = model.rows; this.repeated = model.repeated;
    this.groups = model.grouped.map(group => ({ ...group, count: group.rows.length, ui: null, skipped: [], shown: 0, unfolding: null }));
    this.queue = this.groups.flatMap(group => group.rows.map(row => ({ group, row })));
    this.cursor = 0; this.drawnRows = 0;
    this.body.replaceChildren();
    // One grid for every row: avatar, kind, the sentence, the folder and the time (the row's actions take the time's place
    // on hover). The folder column narrows with the tab; English times need more room than Chinese ones.
    this.list = kit.rows(this.body, { cols: `20px 16px minmax(0, 1fr) clamp(56px, 17%, 168px) ${language() === "en" ? 96 : 72}px` });
    this.list.classList.add("orbit-notify-feed");
    this.list.style.setProperty("--orbit-ui-detail-col", "3 / -1");
    this.fitFolders();
    const Observer = this.contentEl.ownerDocument.defaultView?.ResizeObserver;
    this.resizer?.disconnect(); this.resizer = Observer ? new Observer(() => this.fitFolders()) : null; this.resizer?.observe(this.list);
    this.end = sentinel(this.body, { root: this.contentEl, more: () => this.more(drawing), label: left => t("Show {count} older", { count: left }) });
    void this.more(drawing);
  }
  // How much folder text the folder column holds (feed.units: a wide character counts two), so a label keeps its last
  // segment instead of being cut; when the tab's width changes (one ResizeObserver on the list), the drawn labels follow.
  fitFolders() {
    const width = this.list?.clientWidth || 0;
    if (!width) { this.folderUnits ||= 22; return; }
    const units = Math.max(6, Math.floor(Math.min(168, Math.max(56, 0.17 * width)) / 6.5));
    if (units === this.folderUnits) return;
    this.folderUnits = units;
    for (const cell of this.list.querySelectorAll(".orbit-notify-feed-folder[data-folder]")) cell.textContent = feed.folderLabel(cell.dataset.folder, units);
  }
  searchText(event) {
    const title = event.path ? `${feed.basename(event.path)} ${event.path}` : "";
    return [title, event.title || "", event.topic?.title || "", event.folder || ""].join(" ");
  }
  lowerSearchText(event) {
    if (event && typeof event === "object") {
      const hit = SEARCH_TEXTS.get(event);
      if (hit !== undefined) return hit;
      const value = this.searchText(event).toLocaleLowerCase();
      SEARCH_TEXTS.set(event, value);
      return value;
    }
    return this.searchText(event).toLocaleLowerCase();
  }
  folded(key) { return this.state().folds[key] === false; }

  // The next page of rows. Before rows are drawn, the page versions of the rows ahead are read in one batch: an edit that
  // changed nothing below the properties (a moved folder's rewritten links, property changes) is left out, and a bulk row
  // of edits that falls below five files gives way to its files. Rows of folded groups wait until the group opens.
  async more(drawing = this.drawing) {
    let drawn = 0;
    while (drawn < PAGE && this.cursor < this.queue.length) {
      const ahead = this.queue.slice(this.cursor, this.cursor + 2 * PAGE).filter(item => !this.folded(item.group.key)).map(item => item.row);
      const pending = this.plugin.bulletinPending(ahead, this.checks);
      if (pending.length) { await this.plugin.checkBulletinRows(pending, this.checks); if (drawing !== this.drawing) return; }
      const { group, row } = this.queue[this.cursor++];
      if (this.folded(group.key)) { group.skipped.push(row); this.ensureGroup(group); continue; }
      if (this.place(group, row, this.cursor)) drawn++;
    }
    if (drawing !== this.drawing) return;
    this.end?.update(this.queue.length - this.cursor);
    if (this.cursor >= this.queue.length) this.finish();
  }
  // A row after its checks: drawn (true), left out, or split into its files, which go back into the queue in order.
  place(group, row, at) {
    const shown = this.plugin.settleBulletinRow(row, this.checks, this.state().hidden);
    if (shown?.split) {
      const rest = this.queue.slice(at), end = rest.findIndex(item => item.group !== group);
      let stop = at + (end < 0 ? rest.length : end);
      for (const member of shown.members) {
        let index = at;
        while (index < stop && this.queue[index].row.at >= member.at) index++;
        this.queue.splice(index, 0, { group, row: member }); stop++;
      }
      group.count += shown.members.length - 1; group.ui?.setCount(group.count);
      return false;
    }
    if (!shown) { this.drop(group); return false; }
    this.ensureGroup(group);
    this.drawRow(group.ui.body, shown);
    group.shown++; this.drawnRows++;
    return true;
  }
  drop(group) {
    group.count--;
    if (!group.ui) return;
    group.ui.setCount(group.count);
    if (group.count <= 0 && !group.shown && !group.skipped.length) { group.ui.el.remove(); group.ui = null; }
  }
  // The group's header, once its first row is reached: its title, an icon for members and folders, and its count.
  ensureGroup(group) {
    if (group.ui) return group.ui;
    const key = group.key, sample = group.rows[0], roster = this.data.roster, api = this.plugin.provider();
    let title = "", icon;
    if (key.startsWith("day:")) title = this.dayTitle(sample.at);
    else if (key.startsWith("member:")) { title = sample.login ? displayName(sample.login, roster) : t("Someone"); icon = this.avatar(sample.login, api, roster); }
    else if (sample.area === feed.RECORDS) { title = t("Tasks and decisions"); icon = "list-checks"; }
    else if (sample.area === feed.RELEASES) { title = t("Releases"); icon = "package"; }
    else { title = sample.area || t("Vault root"); icon = "folder"; }
    group.ui = kit.group(this.list, { key, title, icon, count: group.count, open: !this.folded(key), onToggle: open => this.toggled(group, open) });
    return group.ui;
  }
  toggled(group, open) {
    const folds = { ...this.state().folds };
    if (open) delete folds[group.key]; else folds[group.key] = false;
    this.plugin.saveBulletin({ folds });
    if (open) void this.unfold(group);
    this.labels();
  }
  // A folded group that the cursor passed draws its rows when it opens, a page at a time.
  async unfold(group) {
    if (group.unfolding) return group.unfolding;
    const run = (async () => {
      const drawing = this.drawing, rows = group.skipped.splice(0, PAGE);
      if (!rows.length) return;
      await this.plugin.checkBulletinRows(this.plugin.bulletinPending(rows, this.checks), this.checks);
      if (drawing !== this.drawing || !group.ui) return;
      if (this.folded(group.key)) { group.skipped.unshift(...rows); return; }
      group.ui.body.querySelector(":scope > .orbit-notify-feed-more")?.remove();
      for (const row of rows) {
        const shown = this.plugin.settleBulletinRow(row, this.checks, this.state().hidden);
        for (const item of shown?.split ? shown.members : shown ? [shown] : []) { this.drawRow(group.ui.body, item); group.shown++; }
        if (shown?.split) { group.count += shown.members.length - 1; group.ui.setCount(group.count); }
        if (!shown) this.drop(group);
      }
      if (group.skipped.length) {
        const more = kit.button(group.ui.body, { label: t("Show {count} older", { count: group.skipped.length }), variant: "quiet", size: "small", onClick: () => { void this.unfold(group); } });
        more.classList.add("orbit-notify-feed-more");
      }
      this.times();
    })();
    group.unfolding = run;
    try { await run; } finally { if (group.unfolding === run) group.unfolding = null; }
  }
  foldAll() {
    const groups = this.groups || [], fold = !groups.every(group => this.folded(group.key)), folds = { ...this.state().folds };
    for (const group of groups) { if (fold) folds[group.key] = false; else delete folds[group.key]; }
    this.plugin.saveBulletin({ folds });
    for (const group of groups) { group.ui?.setOpen(!fold); if (!fold) void this.unfold(group); }
    this.labels();
  }
  // After the last row: the empty state when nothing is shown, or the note that older commits were not read.
  finish() {
    this.body.querySelector(":scope > .orbit-notify-bulletin-end")?.remove();
    const anything = this.groups.some(group => group.ui);
    if (!anything) {
      const state = this.state(), filtered = state.members.length || state.own || this.typesChanged(state) || this.query;
      const wider = this.range === "visit" || this.range === "today" ? "week" : this.range === "week" ? "month" : "";
      const box = kit.el(this.body, "div", "orbit-notify-bulletin-end");
      if (filtered) kit.empty(box, { icon: "search-x", text: t("Nothing here matches these filters."), action: { label: t("Clear filters"), size: "small", onClick: () => this.clear() } });
      else kit.empty(box, { icon: "coffee", text: t(this.range === "visit" ? "Nothing new since your last visit." : "Nothing new in this range."),
        action: wider ? { label: t(wider === "week" ? "Show the last 7 days" : "Show the last 30 days"), size: "small", onClick: () => { this.range = wider; void this.read(); } } : undefined });
    } else if (this.data?.more) kit.el(kit.el(this.body, "div", "orbit-notify-bulletin-end"), "p", "orbit-notify-bulletin-note", t("And older changes: only the newest {count} commits were read.", { count: MAX_COMMITS }));
    this.times();
  }
  clear() { this.query = ""; this.search.set(""); this.setState({ members: [], own: false, hidden: [...feed.HIDDEN_TYPES] }); }

  // ---- Rows ---------------------------------------------------------------------------------------------------------
  dayTitle(at) {
    const key = feed.dayKey(at), today = new Date();
    if (key === feed.dayKey(today.getTime())) return t("Today");
    if (key === feed.dayKey(new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1).getTime())) return t("Yesterday");
    try { return new Intl.DateTimeFormat(language(), { month: language() === "en" ? "short" : "long", day: "numeric", weekday: "short", ...(new Date(at).getFullYear() !== today.getFullYear() ? { year: "numeric" } : {}) }).format(new Date(at)); }
    catch { return key; }
  }
  // A member's 20 px avatar (Identity's person chip in the kit's avatar stack), or the icon name "user" without Identity.
  avatar(login, api = this.plugin.provider(), roster = this.data?.roster || []) {
    const holder = this.contentEl.ownerDocument.createElement("span");
    if (typeof api?.renderPerson === "function") return kit.avatarStack(holder, [login || ""], { renderPerson: (parent, who) => { try { api.renderPerson(parent, who, { members: roster }); } catch { /* No avatar. */ } } });
    return "user";
  }
  // What a row says: { verb (template with {item}), values, item, stats, detail, folder, open, changes }.
  describe(row) {
    const repeated = this.repeated || new Set(), title = path => feed.pageTitle(path, repeated), page = row.path || "";
    const name = login => (login ? displayName(login, this.data?.roster || []) : t("Someone"));
    const record = value => plainTitle(value || "", 120) || t("Untitled");
    const out = { verb: VERBS[row.type] || "", values: {}, item: "", stats: "", detail: "", folder: feed.parentOf(page), open: true, changes: false };
    switch (row.type) {
      case "created":
        out.item = title(page); if (row.sentence) out.detail = t("“{title}”", { title: row.sentence });
        break;
      case "edited":
        out.item = title(page); out.changes = true;
        out.stats = [[row.added ? `+${row.added}` : "", row.removed ? `−${row.removed}` : ""].filter(Boolean).join(" "), row.count > 1 ? t("{count} times", { count: row.count }) : ""].filter(Boolean).join(" · ");
        if (row.sentence) out.detail = t("Added “{text}”", { text: row.sentence }); else if (row.removedSentence) out.detail = t("Removed “{text}”", { text: row.removedSentence });
        break;
      case "moved": {
        const from = row.from || "", same = feed.parentOf(from) === feed.parentOf(page);
        out.verb = same ? VERBS.renamed : VERBS.moved; out.item = title(page);
        if (from) out.detail = t(same ? "Was “{name}”" : "From {path}", { name: feed.basename(from), path: from.replace(/\.md$/i, "") });
        break;
      }
      case "deleted":
        if (row.members) { out.verb = VERBS.deletedMany; out.values.count = row.members.length; out.folder = row.folder || ""; out.open = "toggle"; }
        else { out.item = title(page); out.open = false; }
        break;
      case "files":
        out.verb = row.action === "created" ? VERBS.filesCreated : VERBS.filesEdited; out.values.count = row.members.length;
        out.item = feed.tail(row.folder.split("/").at(-1), 24); out.folder = feed.parentOf(row.folder); out.open = "toggle";
        break;
      case "attachment":
        if (row.members?.length > 1) { out.verb = VERBS.attachments; out.values.count = row.members.length; out.item = feed.tail(row.folder.split("/").at(-1) || t("Vault root"), 24); out.folder = feed.parentOf(row.folder); out.open = "toggle"; }
        else { const file = row.members?.[0] || row; out.item = file.path.split("/").at(-1); out.folder = feed.parentOf(file.path); }
        break;
      case "thread": case "reply": case "resolved":
        out.item = row.topic?.kind === "document" ? title(page) : record(row.topic?.title); out.folder = row.topic?.kind === "document" ? feed.parentOf(page) : "";
        if (row.type !== "resolved") out.detail = plainText(row.text || "", 160);
        if (row.type === "reply" && row.count > 1) out.stats = t("{count} replies", { count: row.count });
        break;
      case "decision": case "closed":
        out.item = record(row.title); out.folder = "";
        if (row.type === "closed" && (row.outcome?.label || row.outcome?.id)) out.detail = t("Outcome: {option}", { option: this.outcome(row.outcome) });
        break;
      case "vote":
        out.item = record(row.title); out.folder = ""; out.values.option = (row.options || []).map(option => this.outcome(option)).join("、");
        break;
      case "task": case "assigned": case "completed":
        out.item = record(row.title); out.folder = "";
        if (row.type === "assigned") out.values.name = name(row.assignee);
        if (row.type === "task" && row.assignee && row.assignee !== row.login) out.detail = t("Assignee: {name}", { name: name(row.assignee) });
        break;
      case "review": case "approved": case "changes":
        out.item = title(page);
        break;
      case "release":
        out.item = record(row.title); out.folder = ""; out.detail = plainTitle(row.summary || "", 160);
        break;
      default: break;
    }
    return out;
  }
  outcome(option) {
    if (option?.label) return plainTitle(option.label, 40);
    return { yes: t("Yes"), no: t("No"), other: t("Other") }[option?.id] || plainTitle(option?.id || "", 40);
  }
  // One row on the grid: avatar, kind icon, the sentence (actor, verb, item, stats), folder and time; the actions take the
  // time's place on hover or focus; the second line says what changed. Aggregate rows unfold to their files.
  drawRow(parent, row, { sub = false } = {}) {
    const unitsNow = this.folderUnits || 22;
    const cacheKey = !sub && row.key
      ? `${this.activeFilterKey || ""}\u0000${language()}\u0000${row.key}\u0000${row.type}:${row.at}:${row.count || 0}:${row.added || 0}:${row.removed || 0}:${row.sentence || ""}:${row.removedSentence || ""}:${row.members?.length || 0}`
      : "";
    if (cacheKey) {
      const cached = this.rowNodes.get(cacheKey);
      if (cached && !cached.isConnected) {
        if (cached.dataset.units !== String(unitsNow)) {
          cached.dataset.units = String(unitsNow);
          const folderCell = cached.querySelector(".orbit-notify-feed-folder[data-folder]");
          if (folderCell) folderCell.textContent = feed.folderLabel(folderCell.dataset.folder, unitsNow);
        }
        const toggleable = cached.hasAttribute("aria-expanded");
        if (toggleable) cached.setAttribute("aria-expanded", String(this.expanded.has(row.key)));
        parent.appendChild(cached);
        if (toggleable && this.expanded.has(row.key)) this.subRows(cached, row);
        return cached;
      }
    }
    const said = this.describe(row), roster = this.data?.roster || [], api = this.plugin.provider();
    const opens = said.open === true ? event => this.activate(row, event) : said.open === "toggle" ? () => this.toggle(row, node) : null;
    const node = kit.row(parent, opens ? { onOpen: opens } : {});
    node.classList.add("orbit-notify-feed-row"); if (sub) node.classList.add("is-sub");
    // Stable hooks for agents, tests and the members' guide: the kind of activity (a type of team-feed.js, or "files"),
    // the page's vault path on a row that stands for a page, the record's ID, the actor and the time.
    Object.assign(node.dataset, { kind: row.type, at: String(row.at), login: row.login || "", key: row.key || "", units: String(unitsNow) });
    if (row.path && row.type !== "release") node.dataset.path = row.path;
    if (row.id) node.dataset.id = row.id;
    if (said.open === "toggle") node.setAttribute("aria-expanded", String(this.expanded.has(row.key)));
    const who = kit.cell(node, "mod-icon orbit-notify-feed-avatar"), face = sub ? null : this.avatar(row.login, api, roster);
    if (face && typeof face !== "string") who.appendChild(face);
    const kind = kit.cell(node, "mod-icon orbit-notify-feed-kind");
    kind.dataset.tone = TONES[row.type] || ""; kind.setAttribute("aria-hidden", "true");
    try { setIcon(kind, sub ? (/\.md$/i.test(row.path || "") ? "file-text" : "file") : ICONS[row.type] || "dot"); } catch { /* Decoration. */ }
    const sentence = kit.cell(node, "mod-title orbit-notify-feed-title");
    if (sub) kit.el(sentence, "span", "orbit-notify-feed-item", feed.pageTitle(row.path, this.repeated));
    else {
      kit.el(sentence, "span", "orbit-notify-feed-actor", row.login ? displayName(row.login, roster) : t("Someone"));
      const text = t(said.verb, { ...said.values, item: "\u0000" }), [before, after = ""] = text.split("\u0000");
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
    const folder = kit.cell(node, "mod-meta orbit-notify-feed-folder", feed.folderLabel(said.folder, unitsNow));
    if (said.folder) { folder.title = said.folder; folder.dataset.folder = said.folder; }
    const time = kit.cell(node, "mod-num orbit-notify-feed-time", kit.relativeTime(row.at));
    time.dataset.at = String(row.at); time.title = new Date(row.at).toLocaleString(language());
    const actions = [];
    if (said.changes) actions.push(["git-compare", "View changes", "changes", (event, button) => this.act(() => this.plugin.openBulletinChanges(row, this.data?.since), button)]);
    if (said.open === true) actions.push(["arrow-up-right", "Open", "open", (event, button) => this.activate(row, event, button)]);
    if (actions.length) {
      const bar = kit.cell(node, "mod-actions orbit-notify-feed-actions");
      for (const [icon, label, action, run] of actions) {
        const button = kit.iconButton(bar, { icon, label: t(label), size: "small", onClick: event => { event.stopPropagation(); run(event, button); } });
        button.dataset.action = action;
      }
    }
    if (said.detail) kit.cell(node, "mod-detail orbit-notify-feed-detail", said.detail);
    if (cacheKey) this.rowNodes.set(cacheKey, node);
    if (said.open === "toggle" && this.expanded.has(row.key)) this.subRows(node, row);
    return node;
  }
  agentPage(path) {
    try { const file = this.app.vault.getAbstractFileByPath(path); return Boolean(file && this.app.metadataCache.getFileCache(file)?.frontmatter?.origin === "agent"); } catch { return false; }
  }
  // An aggregate row unfolds to its files, one sub-row each, right below it.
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
    for (const member of row.members || []) {
      const sub = this.drawRow(box, { ...member, key: `${row.key}\u0000${member.path}`, type: member.type === "deleted" ? "deleted" : member.type }, { sub: true });
      if (member.type === "deleted") sub.classList.remove("is-action");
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
  activate(row, event, button = null) { this.act(() => this.plugin.openBulletinItem(row, event), button); }

  // ---- Popovers and filter chips -------------------------------------------------------------------------------------
  rangeMenu(anchor = this.rangeButton) {
    kit.popover(anchor, (panel, close) => {
      const section = kit.popSection(panel);
      for (const [id, label] of RANGES) {
        const hint = id === "visit" && this.data?.since && this.range === "visit" ? kit.relativeTime(this.data.since) : "";
        kit.popRow(section, { label: t(label), hint, checked: this.range === id, onClick: () => { close(); if (this.range !== id) { this.range = id; void this.read(); } } }).dataset.range = id;
      }
    }, { placement: "bottom-start", width: 240 });
  }
  // How many rows each member or kind would show with the other filters as they are (rows as aggregated, before their
  // body checks), for the popovers' hints.
  counts(field) {
    const state = this.state(), data = this.data;
    if (!data) return new Map();
    const members = field === "login" ? [] : state.members;
    const hidden = field === "type" ? [] : state.hidden;
    const needle = String(this.query || "").trim().toLocaleLowerCase();
    const key = `${field}\u0000${data.actor || ""}\u0000${state.own ? 1 : 0}\u0000${members.length > 1 ? [...members].sort().join(",") : members[0] || ""}\u0000${hidden.length > 1 ? [...hidden].sort().join(",") : hidden[0] || ""}\u0000${needle}`;
    const hit = this.countsMemo.get(key);
    if (hit && hit.data === data) return hit.counts;
    const counts = new Map();
    const memberSet = members.length ? new Set(members) : null;
    const hiddenSet = new Set(hidden);
    const filters = { actor: data.actor, own: state.own, members, memberSet, hidden, hiddenSet, query: this.query, needle, lowerText: event => this.lowerSearchText(event) };
    for (const row of feed.aggregate(data.events.filter(event => feed.passes(event, filters)))) {
      const k = field === "type" ? (row.type === "files" ? row.action : row.type) : row.login;
      if (k) counts.set(k, (counts.get(k) || 0) + 1);
    }
    if (this.countsMemo.size >= FEED_MEMO_MAX) this.countsMemo.delete(this.countsMemo.keys().next().value);
    this.countsMemo.set(key, { data, counts });
    return counts;
  }
  // Members: everyone in the roster and everyone in what was read, but not the reader (own activity is the switch).
  memberLogins() {
    const actor = this.data?.actor || "", counts = this.counts("login");
    const logins = new Set([...memberList(this.plugin.provider()).map(member => member.id).filter(validLogin), ...(this.data?.events || []).map(event => event.login).filter(Boolean)]);
    logins.delete(actor);
    const roster = this.data?.roster || [];
    return [...logins].sort((a, b) => (counts.get(b) || 0) - (counts.get(a) || 0) || displayName(a, roster).localeCompare(displayName(b, roster))).map(login => ({ login, count: counts.get(login) || 0 }));
  }
  memberMenu(anchor = this.memberButton) {
    kit.popover(anchor, panel => {
      const roster = this.data?.roster || [], rows = [];
      const sync = () => { const chosen = this.state().members; everyone.setAttribute("aria-pressed", String(!chosen.length)); for (const row of rows) row.setAttribute("aria-pressed", String(chosen.includes(row.dataset.value))); };
      const top = kit.popSection(panel);
      const everyone = kit.popRow(top, { label: t("All members"), checked: !this.state().members.length, onClick: () => { this.setState({ members: [] }); sync(); } });
      everyone.dataset.value = "";
      const people = kit.popSection(panel, t("Members"));
      for (const { login, count } of this.memberLogins()) {
        const row = kit.popRow(people, { label: displayName(login, roster), icon: this.avatar(login, undefined, roster), hint: count ? String(count) : "", checked: this.state().members.includes(login),
          onClick: () => { const chosen = new Set(this.state().members); if (chosen.has(login)) chosen.delete(login); else chosen.add(login); this.setState({ members: [...chosen] }); sync(); } });
        row.dataset.value = login; rows.push(row);
      }
      const own = kit.popSection(panel), mine = kit.popRow(own, { label: t("Include my own") });
      kit.switchControl(mine.control, { value: this.state().own, label: t("Include my own"), onChange: value => this.setState({ own: value }) });
      mine.dataset.value = "own";
    }, { placement: "bottom-end", width: 260 });
  }
  typeMenu(anchor = this.typeButton) {
    kit.popover(anchor, panel => {
      const counts = this.counts("type"), rows = [];
      const sync = () => { const hidden = this.state().hidden; for (const row of rows) row.setAttribute("aria-pressed", String(!hidden.includes(row.dataset.value))); };
      kit.popRow(kit.popSection(panel), { label: t("Default types"), icon: "rotate-ccw", onClick: () => { this.setState({ hidden: [...feed.HIDDEN_TYPES] }); sync(); } }).dataset.value = "default";
      for (const [section, heading] of SECTIONS) {
        const block = kit.popSection(panel, t(heading));
        for (const [id, , icon, label] of feed.TYPES.filter(type => type[1] === section)) {
          const row = kit.popRow(block, { label: t(label), icon, hint: counts.get(id) ? String(counts.get(id)) : "", checked: !this.state().hidden.includes(id),
            onClick: () => { const hidden = new Set(this.state().hidden); if (hidden.has(id)) hidden.delete(id); else hidden.add(id); this.setState({ hidden: [...hidden] }); sync(); } });
          row.dataset.value = id; rows.push(row);
        }
      }
    }, { placement: "bottom-end", width: 260 });
  }
  groupMenu(anchor = this.groupButton) {
    kit.popover(anchor, (panel, close) => {
      const section = kit.popSection(panel, t("Group by"));
      for (const [id, label, icon] of GROUPINGS) kit.popRow(section, { label: t(label), icon, checked: this.state().grouping === id, onClick: () => { close(); this.setState({ grouping: id }); } }).dataset.value = id;
    }, { placement: "bottom-end", width: 220 });
  }
  // Row 2: one chip per active filter, then Clear; the kit hides the row while it is empty. The dashboard has its own.
  chips() {
    if (!this.sub || this.mode !== "feed") return;
    const { start } = this.sub, state = this.state(), roster = this.data?.roster || [];
    start.replaceChildren();
    const few = (names, more) => (names.length > 2 ? `${names.slice(0, 2).join("、")} +${names.length - 2}` : names.join("、")) || more;
    if (state.members.length || state.own) {
      const names = few(state.members.map(login => displayName(login, roster)), t("All members"));
      kit.filterChip(start, { icon: "users", field: t("Members"), value: state.own ? t("{names}, with yours", { names }) : names, onOpen: anchor => this.memberMenu(anchor), onRemove: () => this.setState({ members: [], own: false }) }).dataset.filter = "members";
    }
    if (this.typesChanged(state)) {
      const shown = feed.TYPES.filter(([id]) => !state.hidden.includes(id)).map(([, , , label]) => t(label));
      kit.filterChip(start, { icon: "list-filter", field: t("Type"), value: shown.length ? few(shown, "") : t("None"), onOpen: anchor => this.typeMenu(anchor), onRemove: () => this.setState({ hidden: [...feed.HIDDEN_TYPES] }) }).dataset.filter = "types";
    }
    if (this.query) kit.filterChip(start, { icon: "search", field: t("Search"), value: this.query, onOpen: () => this.search.input.focus(), onRemove: () => { this.search.set(""); this.query = ""; this.render(); } }).dataset.filter = "search";
    if (start.childElementCount) kit.button(start, { label: t("Clear"), variant: "quiet", size: "small", onClick: () => this.clear() }).dataset.action = "clear";
  }
}

// The board as plugin methods (mixed into the plugin like the other parts).
class Bulletin {
  // The board's device state: grouping, chosen members, hidden types, own activity and folded groups.
  bulletinState() { return this.device?.bulletin || bulletinState(null); }
  saveBulletin(patch) {
    const next = bulletinState({ ...this.bulletinState(), ...patch });
    this.saveDevice({ bulletin: next }, { quiet: true });
  }
  // What the board shows for a range: { head, since, more, actor, roster, events }. Git and Identity's records are read
  // now; text is not (bodies are checked when rows are drawn).
  async bulletinData(range) {
    const api = this.provider(), actor = api?.getActor?.() || "";
    if (api && (!actor || !this.sameIdentity(actor, api))) throw new Error("Enable Orbit Identity, refresh identity and resolve diagnostics first.");
    if (api) await this.ensureAccount(actor, api);
    const git = await this.gitReader(), head = await git.head(), store = api ? this.store(actor) : null, now = Date.now();
    if (!head) throw new Error("Team activity needs a vault that is a Git repository with commits.");
    let base = null, since = range === "today" ? new Date(new Date().setHours(0, 0, 0, 0)).getTime() : now - (range === "month" ? 30 : 7) * DAY;
    if (range === "visit") {
      const visit = store ? store.get("visit:head") : this.device?.bulletinVisit?.head;
      const at = store ? store.get("visit:at") : this.device?.bulletinVisit?.at;
      // A visit commit unknown here (a fresh clone, rewritten history) falls back to the last 7 days.
      if (typeof visit === "string" && await git.exists(visit).catch(() => false)) { base = visit; if (Number.isSafeInteger(at)) since = at; }
    }
    const span = this.logger?.span?.("notify.bulletin");
    const { commits, more } = base === head ? { commits: [], more: false } : await git.markdownLog({ base, head, since: base ? 0 : since, max: MAX_COMMITS });
    // Attachments: every file added in the same range (a time range starts at the newest commit before it).
    let files = [];
    if (base !== head) {
      try { const from = base || await git.commitBefore(head, since); if (from !== head) files = await git.changes(from, head); }
      catch (error) { this.logger?.warn?.("notify.bulletin-files", { error: error?.name || "Error" }); files = []; }
    }
    const vault = this.app.vault, lifecycle = api ? documentLifecycle(this.app) : null, inRange = new Set(commits.map(commit => commit.sha));
    const exists = path => Boolean(vault.getAbstractFileByPath(path));
    const resolve = path => { try { const found = api?.moves?.resolve?.(path); return typeof found === "string" && found ? found : null; } catch { return null; } };
    const fate = path => { try { return lifecycle?.status?.(path) || {}; } catch { return {}; } };
    // A page that arrived at `path` by a move inside the range from another place than the row's own first name.
    const arrived = (path, start) => {
      try { const last = api?.moves?.history?.(path)?.at(-1); return Boolean(last && last.from !== start && (last.sha ? inRange.has(last.sha) : last.at >= since)); }
      catch { return false; }
    };
    const plain = path => typeof path === "string" && safePath(path, "") && !hiddenPath(path) && !protectedPath(path) && !archivedPath(path, this.app) && !inStore(path) && !isPersonalTaskPath(path);
    // Pages Orbit keeps by itself (a member's task and board pages) are no one's activity.
    const kept = path => { try { const file = vault.getAbstractFileByPath(path); return ["personal-tasks", "personal-board"].includes(file && this.app.metadataCache.getFileCache(file)?.frontmatter?.orbit_kind); } catch { return false; } };
    // Pages in Orbit's scope (a page that is gone is only checked by its path); attachments by their path alone, since the
    // scope's excluded folders (Attachments/ among them in TeamHub) are about indexing notes, not about seeing a file arrive.
    const shown = (path, gone = false) => plain(path) && (gone || (this.allowed(path, api) && !kept(path)));
    const pages = feed.placeRows(feed.pageRows(commits), { exists, resolve, fate, arrived, shown });
    const attachments = feed.attachmentRows(files, { exists, resolve, shown: path => plain(path) && !ORBIT_FILES.has(path.split("/").at(-1)), since: base ? 0 : since });
    const records = api ? this.bulletinRecords(api, { since, until: now, exists, resolve, shown }) : [];
    const releases = (await this.releases().catch(() => [])).map(record => ({ type: "release", login: record.by, at: Date.parse(record.at), path: record.path, title: record.title, summary: record.summary }))
      .filter(item => Number.isFinite(item.at) && item.at >= since && item.at <= now);
    const events = [...pages, ...attachments, ...records, ...releases];
    let roster = api ? memberList(api) : [];
    if (!api) {
      const logins = new Set(commits.map(c => c.login).filter(validLogin));
      for (const m of await this.maintainerLogins().catch(() => [])) logins.add(m);
      roster = [...logins].sort().map(id => ({ id, label: id }));
    }
    span?.end?.({ range, commits: commits.length, files: files.length, events: events.length });
    return { head, since, more, actor, roster, events };
  }
  // Events from Identity's records as they are now (team-feed.js recordEvents), with the titles of comment topics.
  bulletinRecords(api, { since, until, exists, resolve, shown }) {
    const list = kind => { try { return api.list(kind) || []; } catch { return []; } };
    const comments = list("comment"), decisions = list("decision"), ballots = list("ballot"), tasks = list("task");
    const team = (() => { try { return api.team?.() || null; } catch { return null; } })(), byDecision = new Map();
    for (const ballot of ballots) { const id = ballot.values?.decisionId || String(ballot.id).split("--")[0]; if (!byDecision.has(id)) byDecision.set(id, []); byDecision.get(id).push(ballot); }
    const roots = new Map(comments.map(record => [record.id, record]));
    // Where a document thread's page is now: Orbit Comments' location, else the thread's anchor followed through moves.
    const topicPath = id => {
      let path = "";
      try { const location = api.comments?.location?.(id); if (location?.status === "deleted") return ""; path = location?.path || ""; } catch { path = ""; }
      if (!path) path = roots.get(id)?.values?.anchor?.path || "";
      if (path && !exists(path)) path = resolve(path) || "";
      return path && exists(path) && shown(path) ? path : "";
    };
    const reviewPath = values => {
      const target = reviewPagePath(values);
      if (!target) return "";
      const path = /\.md$/i.test(target) ? target : `${target}.md`, found = exists(path) ? path : resolve(path);
      return found && exists(found) && shown(found) ? found : "";
    };
    const review = path => { try { return api.reviews?.get?.(path) || null; } catch { return null; } };
    const ended = decision => {
      try { const state = decisionState(decision, byDecision.get(decision.id) || [], { team, now: until }); return state?.phase === "ended" ? Date.parse(state.deadline || "") || 0 : 0; }
      catch { return 0; }
    };
    const events = feed.recordEvents({ comments, decisions, ballots, tasks }, { since, until, topicPath, reviewPath, review, ended });
    for (const event of events) {
      if (!event.topic || event.topic.kind === "document") continue;
      try { event.topic.title = api.get(event.topic.kind, event.topic.id)?.values?.title || ""; } catch { event.topic.title = ""; }
    }
    return events;
  }
  // The body checks that the rows (and the files of bulk rows of edits) still need.
  bulletinPending(rows, checks) {
    const pending = new Map();
    const add = row => { const key = editKey(row); if (key && !checks.has(key)) pending.set(key, row); };
    for (const row of rows) { if (row.type === "files") { if (row.action === "edited") row.members.forEach(add); } else add(row); }
    return [...pending.values()];
  }
  // Reads the rows' page versions in one cat-file batch: an edit compares its first parent's version with its newest (a
  // version Git cannot supply counts as changed), a new page reads its first sentence. Only counts and one sentence stay,
  // in the open view's memory.
  async checkBulletinRows(rows, checks) {
    if (!rows.length) return;
    const specs = new Set();
    for (const row of rows) { if (row.type === "edited") specs.add(`${row.base}:${row.start}`); specs.add(`${row.last}:${row.gitPath}`); }
    let blobs = null;
    try { blobs = await this.readBlobs([...specs]); } catch { blobs = null; }
    for (const row of rows) {
      const after = blobs?.get(`${row.last}:${row.gitPath}`)?.text;
      if (row.type === "created") { checks.set(editKey(row), typeof after === "string" ? { body: true, ...feed.whatChanged(null, after) } : { body: true }); continue; }
      const before = blobs?.get(`${row.base}:${row.start}`)?.text;
      checks.set(editKey(row), typeof before === "string" && typeof after === "string" ? { body: !sameText(before, after), ...feed.whatChanged(before, after) } : { body: true });
    }
  }
  // A row as drawn after its checks: null when it shows nothing (an edit of properties or links only, or a move while
  // moves are hidden); a bulk row of edits with its changed files, `split` when fewer than five are left.
  settleBulletinRow(row, checks, hidden = feed.HIDDEN_TYPES) {
    if (row.type === "edited") { const result = feed.settled(row, checks.get(editKey(row))); return result && !hidden.includes(result.type) ? result : null; }
    if (row.type === "created") { const result = checks.get(editKey(row)); return result?.sentence ? { ...row, sentence: result.sentence } : row; }
    if (row.type === "files" && row.action === "edited") {
      const members = row.members.map(member => feed.settled(member, checks.get(editKey(member)))).filter(Boolean);
      if (!members.length) return null;
      return members.length < feed.BULK_MIN ? { ...row, members, split: true } : { ...row, members, at: Math.max(...members.map(member => member.at)) };
    }
    return row;
  }
  // Whether the board would show a row: the device's filters, then rows in feed order, their checks a batch at a time,
  // until one stays. The start uses it, so the board never opens on a range that shows nothing.
  async bulletinShows(data) {
    const state = this.bulletinState(), checks = new Map();
    const rows = feed.aggregate(data.events.filter(event => feed.passes(event, { actor: data.actor, own: state.own, members: state.members, hidden: state.hidden })));
    for (let at = 0; at < rows.length; at += 2 * PAGE) {
      const batch = rows.slice(at, at + 2 * PAGE);
      await this.checkBulletinRows(this.bulletinPending(batch, checks), checks);
      if (batch.some(row => this.settleBulletinRow(row, checks, state.hidden))) return true;
    }
    return false;
  }
  // The last visit: the HEAD the member saw (or HEAD now) and the time, for every device of the account. Never while the
  // plugin goes (a reload or an unload is no visit, whoever asks), also when that begins while the account is read.
  async markVisit(head = "") {
    const going = () => !this.active || this.unloading === true;
    if (going()) throw new Error("Orbit Notify is unloading.");
    const api = this.provider(), actor = api?.getActor?.() || "";
    if (api && (!actor || !this.sameIdentity(actor, api))) throw new Error("Enable Orbit Identity, refresh identity and resolve diagnostics first.");
    const store = api ? await this.ensureAccount(actor, api) : null, at = head || await (await this.gitReader()).head();
    if (going()) throw new Error("Orbit Notify is unloading.");
    if (api && !store) throw new Error("Enable Orbit Identity, refresh identity and resolve diagnostics first.");
    if (!at) throw new Error("Team activity needs a vault that is a Git repository with commits.");
    const now = Date.now();
    if (store) store.setMany({ "visit:head": at, "visit:at": now });
    else this.saveDevice({ bulletinVisit: { head: at, at: now } }, { quiet: true });
  }
  // A row's place, by the suite's reveal functions: the page (where a click opens notes), the comment thread at its
  // passage or in its task or decision, the decision, the task, a review page at its banner, an attachment, a release.
  async openBulletinItem(row, event = null) {
    const api = this.provider(), mode = this.openMode(event), nav = require("../../orbit-collab-core/reminders");
    const page = path => { if (!path || !this.app.vault.getAbstractFileByPath(path)) throw new Error("This page is no longer available."); return path; };
    switch (row.type) {
      case "created": case "edited": case "moved": return openPlace(this.app, { path: page(row.path) }, { mode });
      case "attachment": { const path = page(row.members?.[0]?.path || row.path); return this.app.workspace.openLinkText(path, "", mode === "tab" ? "tab" : mode === "split" ? "split" : false); }
      case "thread": case "reply": case "resolved": {
        const topic = row.topic || {}, details = { commentId: row.id, sourcePath: row.path, event };
        if (topic.kind === "task") return this.openTask(topic.id, details);
        if (topic.kind === "decision") return this.openDecision(topic.id, details);
        return nav.revealThread(this.app, { topicId: topic.id, commentId: row.id, comments: api?.comments, path: row.path }, { newLeaf: mode });
      }
      case "decision": case "vote": case "closed": return this.openDecision(row.id, { sourcePath: row.path, event });
      case "task": case "assigned": case "completed": return this.openTask(row.id, { sourcePath: row.path, event });
      case "review": case "approved": case "changes": return nav.revealPage(this.app, page(row.path), { newLeaf: mode });
      case "release": return this.openRelease(row.path, "notes", event);
      default: return null;
    }
  }
  // The suite's diff view of the page, with the changes since the range's start as its first entry.
  async openBulletinChanges(row, since) {
    if (!this.app.vault.getAbstractFileByPath(row.path)) throw new Error("This page is no longer available.");
    return require("../../orbit-collab-core/changes").openChanges(this.app, row.path, Number.isSafeInteger(since) && since > 0 ? { since } : {});
  }
  // Opens the board in the main area (a background open keeps the note in front). A board that is open already is shown
  // and, when the member opens it (focus), read again: it may hold what it read on start, long before (0.1.0).
  async openBulletin({ focus = true } = {}) {
    if (!this.active) return null;
    const workspace = this.app.workspace;
    let leaf = workspace.getLeavesOfType(BULLETIN).find(item => item.getRoot?.() === workspace.rootSplit);
    const open = leaf?.view instanceof BulletinView ? leaf.view : null;
    if (open && focus) void (open.mode === "stats" ? open.board?.read() : open.read());
    if (!leaf) {
      const previous = workspace.getMostRecentLeaf?.(workspace.rootSplit) || null;
      leaf = workspace.getLeaf("tab");
      await leaf.setViewState({ type: BULLETIN, active: focus });
      if (!focus && previous && previous !== leaf) { try { workspace.setActiveLeaf(previous, { focus: true }); } catch { /* The board stays in front. */ } }
    }
    if (focus) { workspace.setActiveLeaf?.(leaf, { focus: true }); await workspace.revealLeaf?.(leaf); }
    return leaf.view;
  }
  // On start (the device's choice, on by default): after Orbit Sync's first finished cycle of this session (without Orbit
  // Sync, after the Git feed's first run), the board opens once as a background tab when the range since the last visit
  // holds a row it would really show, with this device's filters (0.1.0-dev.6; before, any commit by others opened it,
  // also one whose rows were all left out). Nothing opens when a board is already open.
  bulletinStart() {
    if (this.device?.bulletinOnStart === false || this.bulletinStarted) return;
    const sync = () => { try { const api = this.syncApi(); return typeof api?.status === "function" ? api.status() : null; } catch { return null; } };
    const ready = () => {
      if (this.bulletinForce) return true;
      const status = sync();
      if (!status || ["off", "unsupported", "paused"].includes(status.state)) return this.feed?.status?.state && this.feed.status.state !== "idle";
      return status.at > 0 || !RUNNING.has(status.state);
    };
    const go = async () => {
      if (this.bulletinStarted || !this.active || !ready()) return;
      this.bulletinStarted = true; this.bulletinCheck = null;
      if (this.app.workspace.getLeavesOfType(BULLETIN).length) return;
      try { const data = await this.bulletinData("visit"); if (this.active && await this.bulletinShows(data)) await this.openBulletin({ focus: false }); }
      catch { this.bulletinStarted = false; /* Identity not ready yet: the next sync or feed run asks again. */ }
    };
    this.bulletinCheck = () => { void go(); };
    this.registerEvent(this.app.workspace.on("orbit-sync:changed", () => this.bulletinCheck?.()));
    // A sync that never finishes a cycle does not hold the board back forever.
    const timer = setTimeout(() => { if (!this.bulletinStarted) { this.bulletinForce = true; this.bulletinCheck?.(); } }, START_WAIT_MS);
    this.register(() => clearTimeout(timer));
    void go();
  }
}

// The board's device state, as read from local storage or a patch: grouping (day, member or folder), chosen members (none:
// all), hidden types (moves by default), own activity, folded groups (key → false; the newest FOLDS_MAX kept), the view
// (feed or stats, 0.1.0-dev.7) and the dashboard's choices (stats-view.js boardState: range, scope, layout, hidden
// tiles, each tile's metric and table twin, the layout's version).
function bulletinState(value) {
  const list = (items, test, max) => (Array.isArray(items) ? [...new Set(items.filter(test))].slice(0, max) : null);
  const folds = value?.folds && typeof value.folds === "object" && !Array.isArray(value.folds)
    ? Object.fromEntries(Object.entries(value.folds).filter(([key, open]) => typeof key === "string" && key.length <= 300 && open === false).slice(-FOLDS_MAX)) : {};
  return { grouping: GROUPINGS.some(([id]) => id === value?.grouping) ? value.grouping : "day", members: list(value?.members, validLogin, 50) || [],
    hidden: list(value?.hidden, id => feed.TYPE_IDS.includes(id), feed.TYPE_IDS.length) || [...feed.HIDDEN_TYPES], own: value?.own === true, folds,
    view: value?.view === "stats" ? "stats" : "feed", stats: boardState(value?.stats) };
}

module.exports = { BulletinView, Bulletin, BULLETIN, bulletinState };
