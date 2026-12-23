"use strict";
const { ItemView, Notice, setIcon } = require("obsidian");
const kit = require("../../orbit-core/collab/ui-kit");
const { displayName, plainText, plainTitle, reviewPage, documentLifecycle, tasksWithPages } = require("../../orbit-collab-core/notifications");
const { archivedPath, protectedPath, safePath, hiddenPath } = require("../../orbit-core/collab/markdown");
const { inStore } = require("../../orbit-collab-core/store-layout");
const { isPersonalTaskPath } = require("../../orbit-core/collab/task-note-format");
const { boardKindOf } = require("../../orbit-core/collab/properties");
const { sameText } = require("../../orbit-core/collab/activity");
const { notificationVotes, voteInputs } = require("../../orbit-collab-core/notification-votes");
const { validLogin } = require("../../orbit-core/runtime/login");
const { openPlace } = require("../../orbit-core/collab/reveal");
const { t, language } = require("../../orbit-core/runtime/i18n");
const { PAGE, sentinel } = require("../../orbit-core/ui/windowed-list");
const { BULLETIN, DAY, ERR, memberList, fileOf, outcomeText, bulletinState, safely, BoundedMap, failText } = require("./common");
const feed = require("./team-feed");

const loadState = () => require("../../orbit-core/ui/load-state");
const loading = () => require("../../orbit-core/ui/loading");
const statsView = () => require("./stats-view");
const sharedTab = () => require("../../orbit-core/collab/shared-tab");

const sa = (el, k, v) => el.setAttribute(k, String(v));
const RANGES = [["visit", "Since your last visit"], ["today", "Today"], ["week", "7 days"], ["month", "30 days"]];
const GROUPINGS = [["day", "By day", "calendar-days"], ["member", "By member", "users"], ["folder", "By folder", "folder"]];
const SECTIONS = [["pages", "Pages"], ["comments", "Comments"], ["decisions", "Decisions"], ["tasks", "Tasks"], ["reviews", "Reviews"], ["other", "Other"]];
const ORBIT_FILES = new Set(["orbit-member-folder.json"]), RUNNING = new Set(["idle", "syncing", "busy", "waiting"]);
const ICONS = { ...Object.fromEntries(feed.TYPES.map(([id, , icon]) => [id, icon])), files: "files" };
const TONES = { created: "green", files: "green", attachment: "green", deleted: "red", completed: "accent", approved: "green", changes: "orange", closed: "accent" };
const VERBS = {
  created: "created {item}", edited: "edited {item}", moved: "moved {item}", renamed: "renamed {item}", deleted: "deleted {item}",
  deletedMany: "deleted {count} pages", filesCreated: "created {count} files in {item}", filesEdited: "edited {count} files in {item}",
  attachment: "added the attachment {item}", attachments: "added {count} attachments to {item}", thread: "commented on {item}", reply: "replied in {item}",
  resolved: "resolved a comment on {item}", decision: "started the decision {item}", vote: "voted “{option}” on {item}", closed: "closed the decision {item}",
  task: "created the task {item}", assigned: "assigned {item} to {name}", completed: "completed {item}", review: "asked for a review of {item}",
  approved: "approved {item}", changes: "requested changes to {item}", release: "released {item}",
};
const editKey = r => (r.type === "edited" && r.base ? `e\0${r.base}:${r.start}\0${r.last}:${r.gitPath}` : r.type === "created" && r.last ? `c\0${r.last}:${r.gitPath}` : "");
const SEARCH_TEXTS = new WeakMap();

class BulletinView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    Object.assign(this, {
      plugin, range: "visit", query: "", generation: 0, drawing: 0, activeSince: 0, activeMs: 0, shownHead: "", shownFor: null, reader: null, data: null,
      mode: "feed", board: null, feedRead: false, checks: new Map(), expanded: new Set(),
      feedMemo: new BoundedMap(12), countsMemo: new BoundedMap(12), rowNodes: new BoundedMap(300), rowData: new WeakMap(),
      loads: null, surface: null, feedHost: null, frame: null, shownAt: 0, readRange: "",
      cancelStatsRead: null, cancelStatsRefresh: null, reopenTimer: null,
    });
  }
  getViewType() { return BULLETIN; }
  getDisplayText() { return t("Team activity"); }
  getIcon() { return "megaphone"; }
  getEphemeralState() {
    return { ...super.getEphemeralState?.(), orbitBulletin: { range: this.range, query: this.search?.input.value ?? this.query } };
  }
  setEphemeralState(state) {
    super.setEphemeralState?.(state);
    const saved = state?.orbitBulletin;
    if (typeof saved?.query !== "string" || !RANGES.some(([id]) => id === saved.range)) return;
    this.search?.set(saved.query);
    this.query = saved.query.trim();
    this.range = saved.range;
    if (this.mode === "feed" && this.loads) {
      if (this.range !== this.readRange) void this.read();
      else this.render();
    }
  }
  async onOpen() {
    require("../../orbit-core/runtime/visibility").rebuildWhenMoved(this);
    this.openedIn = this.contentEl.ownerDocument;
    this.contentEl.classList.add("orbit-notify-bulletin");
    const main = this.app.workspace.containerEl?.ownerDocument;
    if ((!main || main === this.openedIn) && this.leaf.getRoot?.() !== this.app.workspace.rootSplit) {
      this.reopenTimer = window.setTimeout(() => {
        this.reopenTimer = null;
        const shared = sharedTab().sharedTabLeaf(this.app, BULLETIN), keepsBoard = Boolean(shared) && shared.view?.getViewType?.() !== BULLETIN;
        void (keepsBoard ? Promise.resolve() : this.plugin.openBulletin({ focus: false })).then(() => this.leaf.detach());
      }, 0);
      return;
    }
    const ws = this.app.workspace;
    this.registerEvent(ws.on("active-leaf-change", leaf => { this.track(leaf); if (leaf === this.leaf) this.times(); }));
    this.registerEvent(ws.on("orbit-language:changed", () => this.relabel()));
    for (const n of ["orbit-identity:loaded", "orbit-identity:changed"]) {
      this.registerEvent(ws.on(n, () => { this.readerChanged(); if (this.board?.stats?.coverage?.note) this.statsStale(); }));
    }
    this.register(require("../../orbit-core/runtime/change-bus").changeBus(this.app).subscribe(["git.head"], () => this.statsStale()));
    this.mode = this.state().view;
    this.track(ws.activeLeaf);
    this.build();
    if (this.mode === "stats") this.showStats(); else void this.read();
  }
  relabel() {
    if (!this.bar) return;
    const value = this.loads?.snapshot?.value ?? null;
    this.stopStats();
    this.build(value);
    if (this.mode === "stats") this.showStats(); else if (!value) void this.read();
  }
  stopStats() {
    this.cancelStatsRead?.();
    this.cancelStatsRefresh?.();
    this.cancelStatsRead = this.cancelStatsRefresh = null;
    this.board?.destroy();
    this.board = null;
  }
  track(leaf) {
    const now = Date.now();
    if (this.activeSince) { this.activeMs += now - this.activeSince; this.activeSince = 0; }
    if (leaf === this.leaf && this.mode === "feed") this.activeSince = now;
  }
  readerNow() { return safely(() => this.plugin.provider()?.getActor?.() || "", ""); }
  readerChanged() {
    const reader = this.readerNow();
    if (!reader || this.reader === null || reader === this.reader) return;
    Object.assign(this, { shownHead: "", shownFor: null, feedRead: false, readRange: "" });
    this.track(this.app.workspace.activeLeaf);
    this.activeMs = 0;
    if (this.mode === "feed") void this.read();
  }
  async onClose() {
    clearTimeout(this.reopenTimer);
    this.reopenTimer = null;
    this.track(null);
    this.generation++;
    this.drawing++;
    this.end?.disconnect();
    this.resizer?.disconnect();
    this.bar?.destroy?.();
    this.sub?.destroy?.();
    this.bar = this.sub = null;
    for (const m of [this.feedMemo, this.countsMemo, this.rowNodes]) m.clear();
    this.disposeFeedLoading();
    this.stopStats();
    if (this.plugin.unloading || !this.plugin.active || this.openedIn !== this.contentEl?.ownerDocument
      || this.range !== "visit" || !this.shownHead || this.activeMs < 5000) return;
    try { await this.plugin.markVisit(this.shownHead, this.shownAt, this.shownFor); }
    catch (e) { this.plugin.logger?.warn?.("notify.visit-failed", { error: e?.name || "Error" }); }
  }
  disposeFeedLoading() { this.loads?.destroy(); this.surface?.destroy(); this.loads = this.surface = this.feedHost = this.frame = null; }
  state() { return this.plugin.bulletinState(); }
  patchFilters(patch) { this.plugin.saveBulletin(patch); this.render(); }
  toggleSetFilter(field, id, sync) {
    const set = new Set(this.state()[field]);
    if (set.has(id)) set.delete(id); else set.add(id);
    this.patchFilters({ [field]: [...set] });
    sync();
  }
  build(value = null) {
    this.bar?.destroy?.();
    this.sub?.destroy?.();
    this.disposeFeedLoading();
    const root = this.contentEl;
    root.replaceChildren();
    root.classList.toggle("is-stats", this.mode === "stats");
    const head = kit.el(root, "div", "orbit-notify-bulletin-head"), bar = this.bar = kit.toolbar(head);
    bar.title(t("Team activity"));
    const views = sharedTab().sharedTabSwitch(bar.start, { app: this.app, current: BULLETIN, onError: e => { new Notice(failText(e, this.app, "switch-view")); } });
    if (views) bar.start.insertBefore(views.el, bar.start.firstChild);
    this.viewSwitch = kit.segmented(bar.start, {
      options: [{ id: "feed", label: t("Activity"), icon: "list" }, { id: "stats", label: t("Statistics"), icon: "chart-column" }],
      value: this.mode, label: t("View"), onChange: m => this.setMode(m),
    });
    this.viewSwitch.el.dataset.action = "view";
    const mkBtn = (parent, label, opts) => {
      const el = kit.button(parent, { label: t(label), icon: opts.icon, trailingIcon: opts.trail, variant: opts.variant ?? "quiet", onClick: opts.onClick });
      el.dataset.action = opts.action;
      if (opts.fold) el.dataset.fold = opts.fold;
      if (opts.popup) sa(el, "aria-haspopup", "dialog");
      return el;
    };
    const mkIcon = (icon, label, action, fold, onClick, expand = true) => {
      const el = kit.iconButton(bar.end, { icon, label: t(label), expand, badge: expand ? "" : undefined, onClick });
      Object.assign(el.dataset, { action, fold });
      if (expand) sa(el, "aria-haspopup", "dialog");
      return el;
    };
    this.rangeButton = mkBtn(bar.start, RANGES[0][1], { action: "range", fold: "2", popup: true, trail: "chevron-down", onClick: () => this.rangeMenu() });
    this.search = kit.search(bar.end, { placeholder: t("Search titles…"), value: this.query, delay: 150, onInput: txt => { this.query = txt.trim(); this.render(); } });
    this.search.el.dataset.fold = "4";
    this.memberButton = mkIcon("users", "Members", "members", "3", () => this.memberMenu());
    this.typeButton = mkIcon("list-filter", "Type", "types", "3", () => this.typeMenu());
    this.groupButton = mkIcon("layers", "Group by", "grouping", "2", () => this.groupMenu());
    this.foldButton = mkIcon("chevrons-down-up", "Fold all", "fold", "1", () => this.foldAll(), false);
    this.refreshButton = mkIcon("refresh-cw", "Refresh", "refresh", "1", () => { void this.runRefresh(this.refreshButton, () => this.read()); }, false);
    this.seen = mkBtn(bar.end, "Mark all as seen", {
      action: "seen", variant: "primary",
      onClick: () => this.act(async () => { await this.plugin.markVisit(this.shownHead, this.shownAt, this.shownFor); this.range = "visit"; await this.read(); }, this.seen),
    });
    this.feedControls = { start: [this.rangeButton], end: [this.search.el, this.memberButton, this.typeButton, this.groupButton, this.foldButton, this.refreshButton, this.seen] };
    const stats = statsView().boardState(this.state().stats);
    this.statsRange = kit.segmented(bar.start, {
      options: statsView().RANGES.map(d => ({ id: String(d), label: d === 365 ? t("1 year") : t("{count} days", { count: d }) })),
      value: String(stats.range), label: t("Range"), onChange: id => this.board?.setRange(Number(id)),
    });
    Object.assign(this.statsRange.el.dataset, { action: "stats-range", fold: "2" });
    this.scopeButton = mkBtn(bar.end, "All members", { action: "scope", fold: "3", popup: true, onClick: () => this.board?.openScopes(this.scopeButton) });
    this.layoutButton = mkBtn(bar.end, "Edit layout", { icon: "layout-grid", action: "layout", fold: "1", onClick: () => this.board?.setEditing(true) });
    this.statsRefresh = mkIcon("refresh-cw", "Refresh", "refresh", "1", () => { void this.runRefresh(this.statsRefresh, () => this.board?.read({ refresh: true })); }, false);
    this.addButton = mkBtn(bar.end, "Add widget", { icon: "plus", action: "add-widget", popup: true, onClick: () => this.board?.openGallery(this.addButton) });
    this.resetButton = mkBtn(bar.end, "Restore default", { icon: "rotate-ccw", action: "reset-layout", fold: "1", onClick: () => this.board?.reset() });
    this.doneButton = mkBtn(bar.end, "Done editing", { action: "done", variant: "primary", onClick: () => this.board?.setEditing(false) });
    this.statsControls = {
      start: [this.statsRange.el], end: [this.scopeButton, this.layoutButton, this.statsRefresh],
      editing: [this.addButton, this.resetButton, this.doneButton],
    };
    this.sub = kit.toolbar(head, { sub: true });
    this.body = kit.el(root, "div", "orbit-notify-bulletin-body");
    this.statsHost = kit.el(root, "div", "orbit-notify-bulletin-stats");
    this.body.hidden = this.mode === "stats";
    this.statsHost.hidden = this.mode !== "stats";
    this.surface = loading().loadSurface(this.body, {
      skeleton: { shape: "rows", count: 8, avatar: true }, render: (_h, loaded) => this.drawRead(loaded),
      label: t("Loading team activity…"), retry: () => this.read(),
    });
    this.feedHost = this.surface.content;
    this.loads = loadState().createLoadState({ value, onChange: s => this.surface?.update(s) });
    if (value) this.surface.update(this.loads.snapshot);
    this.controls();
    this.labels();
  }
  controls() {
    const stats = this.mode === "stats", editing = stats && Boolean(this.board?.editing);
    const f = this.feedControls, s = this.statsControls;
    const start = stats ? s.start : f.start, end = stats ? (editing ? s.editing : s.end) : f.end, wanted = new Set([...start, ...end]);
    for (const el of [...f.start, ...f.end, ...s.start, ...s.end, ...s.editing]) if (!wanted.has(el)) el.remove();
    for (const [row, list] of [[this.bar.start, start], [this.bar.end, end]]) {
      const shown = [...row.children].filter(el => list.includes(el));
      if (shown.length !== list.length || shown.some((el, i) => el !== list[i])) for (const el of list) row.appendChild(el);
    }
    this.statsEditing = editing;
    this.bar.fit();
  }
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
    this.statsHost.hidden = true;
    this.body.hidden = false;
    this.controls();
    this.chips();
    this.labels();
    if (!this.feedRead) void this.read(); else this.times();
  }
  showStats() {
    this.body.hidden = true;
    this.statsHost.hidden = false;
    this.board ||= statsView().createStatsBoard({
      host: this.statsHost, model: require("./stats-team").teamModel({ provider: () => this.plugin.provider() }),
      state: this.state().stats, logger: this.plugin.logger,
      load: o => this.plugin.statsData(o), backfill: o => this.plugin.statsBackfill(o).then(r => Number(r?.computed) > 0),
      saveState: stats => this.plugin.saveBulletin({ stats }), onState: () => this.statsLabels(),
      openFolder: p => this.revealFolder(p), notify: txt => new Notice(txt),
    });
    this.controls();
    this.statsLabels();
    this.whenStatsVisible("cancelStatsRead", () => { this.cancelStatsRead = null; void this.board?.read(); });
  }
  whenStatsVisible(key, fn) {
    this[key]?.();
    this[key] = require("../../orbit-core/runtime/visibility").whenVisible(this, () => { if (this.mode === "stats") fn(); });
  }
  statsStale() {
    if (this.mode !== "stats" || !this.board) return;
    if (this.board.busy) { this.statsStalePending = true; return; }
    this.statsStalePending = false;
    this.whenStatsVisible("cancelStatsRefresh", () => { if (this.board?.busy) this.statsStalePending = true; else void this.board?.read({ quiet: true }); });
  }
  statsLabels() {
    const b = this.board;
    if (this.mode !== "stats" || !b || !this.scopeButton) return;
    if (this.statsStalePending && !b.busy) { this.statsStalePending = false; if (b.phase === "ready") this.statsStale(); }
    const entry = b.scopeEntry(), label = this.scopeButton.querySelector(".orbit-ui-btn-label");
    if (label) label.textContent = entry?.label || t("All members");
    this.scopeButton.querySelector(":scope > .orbit-notify-bulletin-face")?.remove();
    const face = this.contentEl.ownerDocument.createElement("span");
    face.className = "orbit-notify-bulletin-face";
    sa(face, "aria-hidden", true);
    safely(() => {
      if (entry?.icon) { entry.icon(face); face.firstElementChild?.removeAttribute("title"); face.firstElementChild?.removeAttribute("aria-label"); }
      else setIcon(face, "users");
    });
    if (face.firstElementChild) this.scopeButton.insertBefore(face, this.scopeButton.firstChild);
    this.scopeButton.hidden = Boolean(b.stats) && !b.scopes().length;
    this.statsRange.set(String(b.range));
    if (Boolean(b.editing) !== Boolean(this.statsEditing)) this.controls();
    this.sub.start.replaceChildren();
    if (b.day) {
      const chip = kit.valueChip(this.sub.start, { icon: "calendar", value: statsView().dateText(b.day, "day"), title: t("Focused day"), onRemove: () => this.board?.setDay(null) });
      Object.assign(chip.dataset, { action: "day", day: b.day });
    }
    this.bar.fit();
  }
  revealFolder(path) {
    const folder = fileOf(this.app, path), ex = this.app.workspace.getLeavesOfType("file-explorer")[0];
    if (!folder || typeof ex?.view?.revealInFolder !== "function") return false;
    ex.view.revealInFolder(folder);
    void this.app.workspace.revealLeaf?.(ex);
    return true;
  }
  labels() {
    const range = RANGES.find(([id]) => id === this.range) || RANGES[0], label = this.rangeButton.querySelector(".orbit-ui-btn-label");
    if (label) label.textContent = t(range[1]);
    const st = this.state(), shown = feed.TYPE_IDS.filter(id => !st.hidden.includes(id));
    const badge = (el, v) => { const b = el.querySelector(".orbit-ui-btn-badge"); if (b) b.textContent = v ? String(v) : ""; };
    badge(this.memberButton, st.members.length);
    badge(this.typeButton, this.typesChanged(st) ? shown.length : "");
    const folded = this.groups?.length && this.groups.every(g => this.folded(g.key));
    sa(this.foldButton, "aria-label", t(folded ? "Unfold all" : "Fold all"));
    this.foldButton.replaceChildren();
    kit.fillIcon(this.foldButton, folded ? "chevrons-up-down" : "chevrons-down-up");
    this.bar.fit();
  }
  typesChanged(st = this.state()) { return [...st.hidden].sort().join() !== [...feed.HIDDEN_TYPES].sort().join(); }
  act(task, btn = null) { return loading().runBusy(btn, task).catch(e => { new Notice(failText(e, this.app, "activity")); }); }
  runRefresh(ctrl, load) { return loading().runBusy(ctrl, load).catch(e => { this.plugin.logger?.warn?.("notify.refresh-failed", { error: e?.name || "Error" }); }); }
  read({ quiet = false } = {}) {
    this.feedRead = true;
    if (!this.loads) return Promise.resolve(null);
    const range = this.range, keepValue = this.readRange === range;
    this.readRange = range;
    this.reader = this.readerNow();
    this.labels();
    return this.loads.request(({ signal, progress }) => this.loadFeed(range, { signal, progress }), { quiet, keepValue });
  }
  async loadFeed(range, { signal, progress }) {
    const checks = this.plugin.bulletinChecks?.() || this.checks;
    const first = async data => {
      const rows = this.feedModel(this.state(), data).grouped.flatMap(g => (this.folded(g.key) ? [] : g.rows)).slice(0, 2 * PAGE);
      await this.plugin.checkBulletinRows(this.plugin.bulletinPending(rows, checks), checks);
      return { data, checks };
    };
    return first(await this.plugin.bulletinData(range, { onChunk: async p => { const v = await first(p); if (!signal.aborted) progress({ partial: v }); } }));
  }
  drawRead(loaded) {
    if (!loaded?.data) return;
    this.data = loaded.data;
    if (loaded.checks) this.checks = loaded.checks;
    if (!loaded.data.partial) Object.assign(this, { shownHead: loaded.data.head, shownAt: loaded.data.until || 0, shownFor: loaded.data.actor ?? null });
    this.render();
  }
  feedModel(st = this.state(), data = this.data, { members = st.members, hidden = st.hidden } = {}) {
    const needle = String(this.query || "").trim().toLocaleLowerCase();
    const fKey = `${data?.actor || ""}\0${st.own ? 1 : 0}\0${[...members].sort().join(",")}\0${[...hidden].sort().join(",")}\0${needle}`;
    let entry = this.feedMemo.get(fKey);
    if (!entry || entry.data !== data) {
      const filters = {
        actor: data.actor, own: st.own, members, memberSet: members.length ? new Set(members) : null,
        hidden, hiddenSet: new Set(hidden), query: this.query, needle, lowerText: i => this.lowerSearchText(i),
      };
      const rows = feed.aggregate(data.events.filter(ev => feed.passes(ev, filters)));
      entry = { data, fKey, rows, repeated: feed.repeatedNames(rows), grouped: new Map() };
    }
    this.feedMemo.set(fKey, entry);
    let grouped = entry.grouped.get(st.grouping);
    if (!grouped) entry.grouped.set(st.grouping, grouped = feed.groupRows(entry.rows, st.grouping));
    return { fKey, rows: entry.rows, repeated: entry.repeated, grouped };
  }
  render() {
    const drawing = ++this.drawing;
    this.end?.disconnect();
    this.end = null;
    this.labels();
    this.chips();
    const host = this.feedHost;
    if (!this.data || !host) return;
    const model = this.feedModel();
    this.activeFilterKey = model.fKey;
    this.rows = model.rows;
    this.repeated = model.repeated;
    this.groups = model.grouped.map(g => ({ ...g, count: g.rows.length, ui: null, skipped: [], shown: 0, unfolding: null }));
    this.queue = this.groups.flatMap(g => g.rows.map(row => ({ group: g, row })));
    this.cursor = this.drawnRows = 0;
    const frame = this.frame = host.ownerDocument.createElement("div");
    frame.className = "orbit-notify-feed-frame";
    this.list = kit.rows(frame, { cols: `20px 16px minmax(0, 1fr) clamp(56px, 17%, 168px) ${language() === "en" ? 96 : 72}px` });
    this.list.classList.add("orbit-notify-feed");
    this.list.style.setProperty("--orbit-ui-detail-col", "3 / -1");
    this.end = sentinel(frame, { root: this.contentEl, more: () => this.more(drawing), label: left => t("Show {count} older", { count: left }) });
    const ahead = this.queue.slice(0, 2 * PAGE).filter(i => !this.folded(i.group.key)).map(i => i.row);
    if (!this.plugin.bulletinPending(ahead, this.checks).length || !host.firstElementChild) this.mount(frame, drawing);
    void this.more(drawing).then(() => this.mount(frame, drawing));
  }
  mount(frame, drawing) {
    if (drawing !== this.drawing || !this.feedHost || frame.parentNode === this.feedHost) return;
    this.feedHost.replaceChildren(frame);
    this.fitFolders();
    const RO = this.contentEl.ownerDocument.defaultView?.ResizeObserver;
    this.resizer?.disconnect();
    this.resizer = RO ? new RO(() => this.fitFolders()) : null;
    this.resizer?.observe(this.list);
  }
  fitFolders() {
    const width = this.list?.clientWidth || 0;
    if (!width) { this.folderUnits ||= 22; return; }
    const units = Math.max(6, Math.floor(Math.min(168, Math.max(56, 0.17 * width)) / 6.5));
    if (units === this.folderUnits) return;
    this.folderUnits = units;
    for (const c of this.list.querySelectorAll(".orbit-notify-feed-folder[data-folder]")) c.textContent = feed.folderLabel(c.dataset.folder, units);
  }
  lowerSearchText(ev) {
    const build = () => [ev?.path ? `${feed.basename(ev.path)} ${ev.path}` : "", ev?.title || "", ev?.topic?.title || "", ev?.folder || ""].join(" ").toLocaleLowerCase();
    if (!ev || typeof ev !== "object") return build();
    if (!SEARCH_TEXTS.has(ev)) SEARCH_TEXTS.set(ev, build());
    return SEARCH_TEXTS.get(ev);
  }
  folded(key) { return this.state().folds[key] === false; }
  async more(drawing = this.drawing) {
    let drawn = 0;
    while (drawn < PAGE && this.cursor < this.queue.length) {
      const ahead = this.queue.slice(this.cursor, this.cursor + 2 * PAGE).filter(i => !this.folded(i.group.key)).map(i => i.row);
      const pending = this.plugin.bulletinPending(ahead.slice(0, 1), this.checks).length ? this.plugin.bulletinPending(ahead, this.checks) : [];
      if (pending.length) { await this.plugin.checkBulletinRows(pending, this.checks); if (drawing !== this.drawing) return; }
      const { group, row } = this.queue[this.cursor++];
      if (this.folded(group.key)) { group.skipped.push(row); this.ensureGroup(group); continue; }
      if (this.place(group, row, this.cursor)) drawn++;
    }
    if (drawing !== this.drawing) return;
    this.end?.update(this.queue.length - this.cursor);
    if (this.cursor >= this.queue.length) this.finish();
  }
  place(group, row, at) {
    const shown = this.plugin.settleBulletinRow(row, this.checks, this.state().hidden);
    if (shown?.split) {
      const rest = this.queue.slice(at), end = rest.findIndex(i => i.group !== group);
      let stop = at + (end < 0 ? rest.length : end);
      for (const m of shown.members) {
        let i = at;
        while (i < stop && this.queue[i].row.at >= m.at) i++;
        this.queue.splice(i, 0, { group, row: m });
        stop++;
      }
      group.count += shown.members.length - 1;
      group.ui?.setCount(group.count);
      return false;
    }
    if (!shown) return (this.drop(group), false);
    this.ensureGroup(group);
    this.drawRow(group.ui.body, shown);
    group.shown++;
    this.drawnRows++;
    return true;
  }
  drop(group) {
    group.count--;
    if (!group.ui) return;
    group.ui.setCount(group.count);
    if (group.count <= 0 && !group.shown && !group.skipped.length) { group.ui.el.remove(); group.ui = null; }
  }
  ensureGroup(group) {
    if (group.ui) return group.ui;
    const key = group.key, s = group.rows[0], roster = this.data.roster;
    const [title, icon] = key.startsWith("day:") ? [this.dayTitle(s.at), undefined]
      : key.startsWith("member:") ? [s.login ? displayName(s.login, roster) : t("Someone"), this.avatar(s.login, this.plugin.provider(), roster)]
      : s.area === feed.RECORDS ? [t("Tasks and decisions"), "list-checks"]
      : s.area === feed.RELEASES ? [t("Releases"), "package"]
      : [s.area || t("Vault root"), "folder"];
    group.ui = kit.group(this.list, { key, title, icon, count: group.count, open: !this.folded(key), onToggle: open => this.toggled(group, open) });
    sa(group.ui.body, "role", "list");
    return group.ui;
  }
  toggled(group, open) {
    const folds = { ...this.state().folds };
    if (open) delete folds[group.key]; else folds[group.key] = false;
    this.plugin.saveBulletin({ folds });
    if (open) void this.unfold(group);
    this.labels();
  }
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
        kit.button(group.ui.body, { label: t("Show {count} older", { count: group.skipped.length }), variant: "quiet", size: "small", onClick: () => { void this.unfold(group); } })
          .classList.add("orbit-notify-feed-more");
      }
      this.times();
    })();
    group.unfolding = run;
    try { await run; } finally { if (group.unfolding === run) group.unfolding = null; }
  }
  foldAll() {
    const groups = this.groups || [], fold = !groups.every(g => this.folded(g.key)), folds = { ...this.state().folds };
    for (const g of groups) { if (fold) folds[g.key] = false; else delete folds[g.key]; }
    this.plugin.saveBulletin({ folds });
    for (const g of groups) { g.ui?.setOpen(!fold); if (!fold) void this.unfold(g); }
    this.labels();
  }
  finish() {
    const frame = this.frame;
    if (!frame) return;
    frame.querySelector(":scope > .orbit-notify-bulletin-end")?.remove();
    if (!this.groups.some(g => g.ui)) {
      const st = this.state(), filtered = st.members.length || st.own || this.typesChanged(st) || this.query;
      const wider = this.range === "visit" || this.range === "today" ? "week" : this.range === "week" ? "month" : "";
      const box = kit.el(frame, "div", "orbit-notify-bulletin-end");
      if (filtered) {
        kit.empty(box, { icon: "search-x", text: t("Nothing here matches these filters."), action: { label: t("Clear filters"), size: "small", onClick: () => this.clear() } });
      } else {
        kit.empty(box, {
          icon: "coffee",
          text: t(this.range === "visit" ? "Nothing new since your last visit." : "Nothing new in this range."),
          action: wider ? { label: t(wider === "week" ? "Show the last 7 days" : "Show the last 30 days"), size: "small", onClick: () => { this.range = wider; void this.read(); } } : undefined,
        });
      }
    } else if (this.data?.more && !this.data.partial) {
      kit.el(kit.el(frame, "div", "orbit-notify-bulletin-end"), "p", "orbit-notify-bulletin-note", t("And older changes: only the newest {count} commits were read.", { count: 2000 }));
    }
    this.times();
  }
  clear() { this.query = ""; this.search.set(""); this.patchFilters({ members: [], own: false, hidden: [...feed.HIDDEN_TYPES] }); }
  dayTitle(at) {
    const key = feed.dayKey(at), today = new Date();
    if (key === feed.dayKey(today.getTime())) return t("Today");
    if (key === feed.dayKey(new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1).getTime())) return t("Yesterday");
    return safely(() => new Intl.DateTimeFormat(language(), {
      month: language() === "en" ? "short" : "long", day: "numeric", weekday: "short",
      ...(new Date(at).getFullYear() !== today.getFullYear() ? { year: "numeric" } : {}),
    }).format(new Date(at)), key);
  }
  avatar(login, api = this.plugin.provider(), roster = this.data?.roster || []) {
    return typeof api?.renderPerson !== "function"
      ? "user"
      : kit.avatarStack(this.contentEl.ownerDocument.createElement("span"), [login || ""], { renderPerson: (p, who) => safely(() => api.renderPerson(p, who, { members: roster })) });
  }
  describe(row) {
    const page = row.path || "", name = l => (l ? displayName(l, this.data?.roster || []) : t("Someone"));
    const rec = v => plainTitle(v || "", 120) || t("Untitled");
    const optText = o => (o?.label ? plainTitle(o.label, 40) : outcomeText(o?.id));
    const out = { verb: VERBS[row.type] || "", values: {}, item: feed.pageTitle(page, this.repeated || new Set()), stats: "", detail: "", folder: feed.parentOf(page), open: true, changes: false };
    const k = row.type;
    if (k === "created") { if (row.sentence) out.detail = t("“{title}”", { title: row.sentence }); }
    else if (k === "edited") {
      out.changes = true;
      out.stats = [[row.added ? `+${row.added}` : "", row.removed ? `−${row.removed}` : ""].filter(Boolean).join(" "), row.count > 1 ? t("{count} times", { count: row.count }) : ""].filter(Boolean).join(" · ");
      out.detail = row.sentence ? t("Added “{text}”", { text: row.sentence }) : row.removedSentence ? t("Removed “{text}”", { text: row.removedSentence }) : "";
    } else if (k === "moved") {
      const from = row.from || "", same = feed.parentOf(from) === feed.parentOf(page);
      out.verb = same ? VERBS.renamed : VERBS.moved;
      if (from) out.detail = t(same ? "Was “{name}”" : "From {path}", { name: feed.basename(from), path: from.replace(/\.md$/i, "") });
    } else if (k === "deleted") {
      if (row.members) Object.assign(out, { verb: VERBS.deletedMany, values: { count: row.members.length }, item: "", folder: row.folder || "", open: "toggle" });
      else out.open = false;
    } else if (k === "files") {
      Object.assign(out, {
        verb: row.action === "created" ? VERBS.filesCreated : VERBS.filesEdited, values: { count: row.members.length },
        item: feed.tail(row.folder.split("/").at(-1), 24), folder: feed.parentOf(row.folder), open: "toggle",
      });
    } else if (k === "attachment") {
      if (row.members?.length > 1) {
        Object.assign(out, {
          verb: VERBS.attachments, values: { count: row.members.length },
          item: feed.tail(row.folder.split("/").at(-1) || t("Vault root"), 24), folder: feed.parentOf(row.folder), open: "toggle",
        });
      } else { const f = row.members?.[0] || row; Object.assign(out, { item: f.path.split("/").at(-1), folder: feed.parentOf(f.path) }); }
    } else if (k === "thread" || k === "reply" || k === "resolved") {
      if (row.topic?.kind !== "document") Object.assign(out, { item: rec(row.topic?.title), folder: "" });
      if (k !== "resolved") out.detail = plainText(row.text || "", 160);
      if (k === "reply" && row.count > 1) out.stats = t("{count} replies", { count: row.count });
    } else if (["decision", "closed", "vote", "task", "assigned", "completed", "release"].includes(k)) {
      Object.assign(out, { item: rec(row.title), folder: "" });
      if (k === "closed" && (row.outcome?.label || row.outcome?.id)) out.detail = t("Outcome: {option}", { option: optText(row.outcome) });
      else if (k === "vote") out.values.option = (row.options || []).map(optText).join("、");
      else if (k === "assigned") out.values.name = name(row.assignee);
      else if (k === "task" && row.assignee && row.assignee !== row.login) out.detail = t("Assignee: {name}", { name: name(row.assignee) });
      else if (k === "release") out.detail = plainTitle(row.summary || "", 160);
    }
    return out;
  }
  drawRow(parent, row, { sub = false } = {}) {
    const unitsNow = this.folderUnits || 22;
    const said = this.describe(row), roster = this.data?.roster || [], api = this.plugin.provider();
    const actor = row.login ? displayName(row.login, roster) : t("Someone");
    const isAgent = !sub && row.type !== "files" && row.type !== "attachment" && row.path && safely(() => {
      const f = fileOf(this.app, row.path);
      return Boolean(f && require("../../orbit-core/collab/document-metadata").agentAuthored(this.app.metadataCache.getFileCache(f)?.frontmatter));
    }, false);
    const cacheKey = !sub && row.key ? JSON.stringify([
      language(), row.key, row.type, row.at, row.login, row.id, row.path, actor, isAgent, said,
    ]) : "";
    if (cacheKey) {
      const cached = this.rowNodes.get(cacheKey);
      if (cached && !cached.isConnected) {
        this.rowData.set(cached, row);
        if (cached.dataset.units !== String(unitsNow)) {
          cached.dataset.units = String(unitsNow);
          const fc = cached.querySelector(".orbit-notify-feed-folder[data-folder]");
          if (fc) fc.textContent = feed.folderLabel(fc.dataset.folder, unitsNow);
        }
        if (cached.hasAttribute("aria-expanded")) sa(cached, "aria-expanded", this.expanded.has(row.key));
        parent.appendChild(cached);
        if (cached.hasAttribute("aria-expanded") && this.expanded.has(row.key)) this.subRows(cached, row);
        return cached;
      }
    }
    let el;
    const liveRow = () => this.rowData.get(el) || row;
    const opens = said.open === true ? e => this.activate(liveRow(), e) : said.open === "toggle" ? () => this.toggle(liveRow(), el) : null;
    el = kit.row(parent, opens ? { onOpen: opens } : {});
    this.rowData.set(el, row);
    el.classList.add("orbit-notify-feed-row");
    if (sub) el.classList.add("is-sub");
    if (said.open === true) {
      el.addEventListener("mousedown", e => { if (e.button === 1) e.preventDefault(); });
      el.addEventListener("auxclick", e => { if (e.button === 1 && !e.target?.closest?.("button, a, input, select, textarea")) { e.preventDefault(); this.activate(liveRow(), e); } });
    }
    Object.assign(el.dataset, { kind: row.type, at: String(row.at), login: row.login || "", key: row.key || "", units: String(unitsNow) });
    if (row.path && row.type !== "release") el.dataset.path = row.path;
    if (row.id) el.dataset.id = row.id;
    if (said.open === "toggle") sa(el, "aria-expanded", this.expanded.has(row.key));
    const who = kit.cell(el, "mod-icon orbit-notify-feed-avatar"), face = sub ? null : this.avatar(row.login, api, roster);
    if (face && typeof face !== "string") who.appendChild(face);
    const kind = kit.cell(el, "mod-icon orbit-notify-feed-kind");
    kind.dataset.tone = TONES[row.type] || "";
    sa(kind, "aria-hidden", true);
    kit.fillIcon(kind, sub ? (/\.md$/i.test(row.path || "") ? "file-text" : "file") : ICONS[row.type] || "dot");
    const sentence = kit.cell(el, "mod-title orbit-notify-feed-title"), span = (cls, txt) => kit.el(sentence, "span", cls, txt);
    if (sub) span("orbit-notify-feed-item", feed.pageTitle(row.path, this.repeated));
    else {
      span("orbit-notify-feed-actor", actor);
      const [before, after = ""] = t(said.verb, { ...said.values, item: "\0" }).split("\0");
      if (before.trim()) span("orbit-notify-feed-verb", before.trim());
      if (said.item) span(`orbit-notify-feed-item${[...said.item].length > 3 ? " is-long" : ""}`, said.item);
      if (after.trim()) span("orbit-notify-feed-verb", after.trim());
      if (isAgent) {
        const mark = span("orbit-notify-feed-agent");
        sa(mark, "aria-label", t("Written by an agent"));
        if (!kit.fillIcon(mark, "bot")) mark.textContent = "Agent";
      }
      if (said.stats) span("orbit-notify-feed-stats", said.stats);
      if (said.open === "toggle") { const ch = span("orbit-notify-feed-toggle"); sa(ch, "aria-hidden", true); kit.fillIcon(ch, "chevron-right"); }
    }
    const folder = kit.cell(el, "mod-meta orbit-notify-feed-folder", feed.folderLabel(said.folder, unitsNow));
    if (said.folder) { folder.title = said.folder; folder.dataset.folder = said.folder; }
    const words = [...sentence.children].filter(p => !p.classList.contains("orbit-notify-feed-toggle")).map(p => p.getAttribute("aria-label") || p.textContent.trim()).filter(Boolean).join(" ");
    sa(el, "aria-label", [words, folder.textContent.trim()].filter(Boolean).join(" · "));
    const time = kit.cell(el, "mod-num orbit-notify-feed-time", kit.relativeTime(row.at));
    time.dataset.at = String(row.at);
    time.title = new Date(row.at).toLocaleString(language());
    const actions = [
      ...(said.changes ? [["git-compare", "View changes", "changes", (_e, b) => this.act(() => this.plugin.openBulletinChanges(liveRow(), this.data?.since), b)]] : []),
      ...(said.open === true ? [["arrow-up-right", "Open", "open", (e, b) => this.activate(liveRow(), e, b)]] : []),
    ];
    if (actions.length) {
      const bar = kit.cell(el, "mod-actions orbit-notify-feed-actions");
      for (const [ic, label, action, run] of actions) {
        kit.iconButton(bar, { icon: ic, label: t(label), size: "small", onClick: e => { e.stopPropagation(); run(e, e.currentTarget); } }).dataset.action = action;
      }
    }
    if (said.detail) kit.cell(el, "mod-detail orbit-notify-feed-detail", said.detail);
    if (cacheKey) this.rowNodes.set(cacheKey, el);
    if (said.open === "toggle" && this.expanded.has(row.key)) this.subRows(el, row);
    return el;
  }
  toggle(row, el) {
    const open = !this.expanded.has(row.key);
    if (open) this.expanded.add(row.key); else this.expanded.delete(row.key);
    sa(el, "aria-expanded", open);
    if (open) this.subRows(el, row); else if (el.nextElementSibling?.classList.contains("orbit-notify-feed-sub")) el.nextElementSibling.remove();
  }
  subRows(el, row) {
    if (el.nextElementSibling?.classList.contains("orbit-notify-feed-sub")) return;
    const box = el.ownerDocument.createElement("div");
    box.className = "orbit-notify-feed-sub";
    sa(box, "role", "list");
    el.after(box);
    for (const m of row.members || []) {
      const sub = this.drawRow(box, { ...m, key: `${row.key}\0${m.path}`, type: m.type === "deleted" ? "deleted" : m.type }, { sub: true });
      if (m.type === "deleted") sub.classList.remove("is-action");
    }
    this.times();
  }
  times() {
    for (const el of this.body?.querySelectorAll(".orbit-notify-feed-time[data-at]") || []) {
      const txt = kit.relativeTime(Number(el.dataset.at));
      if (el.textContent !== txt) el.textContent = txt;
    }
  }
  activate(row, e, btn = null) { this.act(() => this.plugin.openBulletinItem(row, e), btn); }
  pop(anchor, width, render, placement = "bottom-end") { kit.popover(anchor, render, { placement, width }); }
  rangeMenu(anchor = this.rangeButton) {
    this.pop(anchor, 240, (panel, close) => {
      const sec = kit.popSection(panel);
      for (const [id, label] of RANGES) {
        const hint = id === "visit" && this.data?.since && this.range === "visit" ? kit.relativeTime(this.data.since) : "";
        kit.popRow(sec, { label: t(label), hint, checked: this.range === id, onClick: () => { close(); if (this.range !== id) { this.range = id; void this.read(); } } }).dataset.range = id;
      }
    }, "bottom-start");
  }
  counts(field) {
    if (!this.data) return new Map();
    const { fKey, rows } = this.feedModel(this.state(), this.data, field === "login" ? { members: [] } : { hidden: [] }), key = `${field}\0${fKey}`, hit = this.countsMemo.get(key);
    if (hit && hit.data === this.data) return hit.counts;
    const counts = new Map();
    for (const r of rows) { const k = field === "type" ? (r.type === "files" ? r.action : r.type) : r.login; if (k) counts.set(k, (counts.get(k) || 0) + 1); }
    this.countsMemo.set(key, { data: this.data, counts });
    return counts;
  }
  memberMenu(anchor = this.memberButton) {
    this.pop(anchor, 260, panel => {
      const actor = this.data?.actor || "", counts = this.counts("login"), roster = this.data?.roster || [], rows = [];
      const logins = new Set([...memberList(this.plugin.provider()).map(m => m.id).filter(validLogin), ...(this.data?.events || []).map(e => e.login).filter(Boolean)]);
      logins.delete(actor);
      const sorted = [...logins].sort((a, b) => (counts.get(b) || 0) - (counts.get(a) || 0) || displayName(a, roster).localeCompare(displayName(b, roster)));
      const sync = () => { const c = this.state().members; sa(all, "aria-pressed", !c.length); for (const r of rows) sa(r, "aria-pressed", c.includes(r.dataset.value)); };
      const all = kit.popRow(kit.popSection(panel), { label: t("All members"), checked: !this.state().members.length, onClick: () => { this.patchFilters({ members: [] }); sync(); } });
      all.dataset.value = "";
      const people = kit.popSection(panel, t("Members"));
      for (const login of sorted) {
        const r = kit.popRow(people, {
          label: displayName(login, roster), icon: this.avatar(login, undefined, roster),
          hint: counts.get(login) ? String(counts.get(login)) : "", checked: this.state().members.includes(login),
          onClick: () => this.toggleSetFilter("members", login, sync),
        });
        r.dataset.value = login;
        rows.push(r);
      }
      const mine = kit.popRow(kit.popSection(panel), { label: t("Include my own") });
      kit.switchControl(mine.control, { value: this.state().own, label: t("Include my own"), onChange: v => this.patchFilters({ own: v }) });
      mine.dataset.value = "own";
    });
  }
  typeMenu(anchor = this.typeButton) {
    this.pop(anchor, 260, panel => {
      const counts = this.counts("type"), rows = [];
      const sync = () => { const h = this.state().hidden; for (const r of rows) sa(r, "aria-pressed", !h.includes(r.dataset.value)); };
      kit.popRow(kit.popSection(panel), { label: t("Default types"), icon: "rotate-ccw", onClick: () => { this.patchFilters({ hidden: [...feed.HIDDEN_TYPES] }); sync(); } }).dataset.value = "default";
      for (const [sec, heading] of SECTIONS) {
        const block = kit.popSection(panel, t(heading));
        for (const [id, , icon, label] of feed.TYPES.filter(item => item[1] === sec)) {
          const r = kit.popRow(block, { label: t(label), icon, hint: counts.get(id) ? String(counts.get(id)) : "", checked: !this.state().hidden.includes(id), onClick: () => this.toggleSetFilter("hidden", id, sync) });
          r.dataset.value = id;
          rows.push(r);
        }
      }
    });
  }
  groupMenu(anchor = this.groupButton) {
    this.pop(anchor, 220, (panel, close) => {
      const sec = kit.popSection(panel, t("Group by"));
      for (const [id, label, icon] of GROUPINGS) kit.popRow(sec, { label: t(label), icon, checked: this.state().grouping === id, onClick: () => { close(); this.patchFilters({ grouping: id }); } }).dataset.value = id;
    });
  }
  chips() {
    if (!this.sub || this.mode !== "feed") return;
    const { start } = this.sub, st = this.state(), roster = this.data?.roster || [];
    start.replaceChildren();
    const few = (names, more) => (names.length > 2 ? `${names.slice(0, 2).join("、")} +${names.length - 2}` : names.join("、")) || more;
    const addChip = (filter, opts) => { kit.filterChip(start, opts).dataset.filter = filter; };
    if (st.members.length || st.own) {
      const names = few(st.members.map(l => displayName(l, roster)), t("All members"));
      addChip("members", {
        icon: "users", field: t("Members"), value: st.own ? t("{names}, with yours", { names }) : names,
        onOpen: a => this.memberMenu(a), onRemove: () => this.patchFilters({ members: [], own: false }),
      });
    }
    if (this.typesChanged(st)) {
      const shown = feed.TYPES.filter(([id]) => !st.hidden.includes(id)).map(([, , , l]) => t(l));
      addChip("types", { icon: "list-filter", field: t("Type"), value: shown.length ? few(shown, "") : t("None"), onOpen: a => this.typeMenu(a), onRemove: () => this.patchFilters({ hidden: [...feed.HIDDEN_TYPES] }) });
    }
    if (this.query) addChip("search", { icon: "search", field: t("Search"), value: this.query, onOpen: () => this.search.input.focus(), onRemove: () => { this.search.set(""); this.query = ""; this.render(); } });
    if (start.childElementCount) kit.button(start, { label: t("Clear"), variant: "quiet", size: "small", onClick: () => this.clear() }).dataset.action = "clear";
  }
}

class Bulletin {
  bulletinState() { return this.device?.bulletin || bulletinState(null); }
  saveBulletin(patch) { this.saveDevice({ bulletin: bulletinState({ ...this.bulletinState(), ...patch }) }, { quiet: true }); }
  bulletinChecks() {
    const cache = this.bulletinCheckCache ||= new BoundedMap(4000), skipped = new Set();
    return {
      has: key => skipped.has(key) || cache.has(key), get: key => cache.get(key),
      set: (key, value) => cache.set(key, value), skip: key => skipped.add(key),
    };
  }
  requireActor() {
    const api = this.provider(), actor = api?.getActor?.() || "";
    if (api && (!actor || !this.sameIdentity(actor, api))) throw new Error(ERR.identity);
    return { api, actor };
  }
  async bulletinData(range, { onChunk = null } = {}) {
    const { api, actor } = this.requireActor();
    if (api) await this.ensureAccount(actor, api);
    const git = await this.gitReader(), head = await git.head(), store = api ? this.store(actor) : null, now = Date.now(), min = now - (now % 60000);
    if (!head) throw new Error(ERR.noGit);
    let base = null, since = range === "today" ? new Date(new Date().setHours(0, 0, 0, 0)).getTime() : min - (range === "month" ? 30 : 7) * DAY;
    if (range === "visit") {
      const visit = store ? store.get("visit:head") : this.device?.bulletinVisit?.head, at = store ? store.get("visit:at") : this.device?.bulletinVisit?.at;
      if (typeof visit === "string" && await git.exists(visit).catch(() => false)) { base = visit; if (Number.isSafeInteger(at)) since = at; }
    }
    const key = JSON.stringify([actor, range, head, base, since, this.epoch || 0]);
    if (this.bulletinCache?.key === key && now - this.bulletinCache.at < 60000) return this.bulletinCache.promise;
    const promise = this.readBulletin({ api, actor, git, head, base, since, now, onChunk });
    this.bulletinCache = { key, at: now, promise };
    promise.catch(() => { if (this.bulletinCache?.promise === promise) this.bulletinCache = null; });
    return promise;
  }
  async readBulletin({ api, actor, git, head, base, since, now, onChunk }) {
    const span = this.logger?.span?.("notify.bulletin");
    const log = max => (base === head ? { commits: [], more: false } : git.markdownLog({ base, head, since: base ? 0 : since, max }));
    let first = null;
    if (typeof onChunk === "function" && base !== head) {
      first = await log(100);
      if (first.more && first.commits.length) {
        try { await onChunk(await this.bulletinEvents({ api, actor, head, since, now, commits: first.commits, files: [], more: true, cutoff: first.commits[0].at || 0 })); }
        catch (e) { this.logger?.warn?.("notify.bulletin-chunk", { error: e?.name || "Error" }); }
      }
    }
    const { commits, more } = first && !first.more ? first : await log(2000);
    let files = [];
    if (base !== head) {
      try { const from = base || await git.commitBefore(head, since); if (from !== head) files = await git.changes(from, head); }
      catch (e) { this.logger?.warn?.("notify.bulletin-files", { error: e?.name || "Error" }); }
    }
    const data = await this.bulletinEvents({ api, actor, head, since, now, commits, files, more, base });
    span?.end?.({ range: base ? "visit" : "time", commits: commits.length, files: files.length, events: data.events.length });
    return data;
  }
  async bulletinEvents({ api, actor, head, since, now, commits, files, more, base = null, cutoff = 0 }) {
    const lc = api ? documentLifecycle(this.app) : null, inRange = new Set(commits.map(c => c.sha));
    const exists = p => Boolean(fileOf(this.app, p));
    const resolve = p => safely(() => { const f = api?.moves?.resolve?.(p); return typeof f === "string" && f ? f : null; });
    const fate = p => safely(() => lc?.status?.(p) || {}, {});
    const arrived = (p, start) => safely(() => { const last = api?.moves?.history?.(p)?.at(-1); return Boolean(last && last.from !== start && (last.sha ? inRange.has(last.sha) : last.at >= since)); }, false);
    const plain = p => typeof p === "string" && safePath(p, "") && !hiddenPath(p) && !protectedPath(p) && !archivedPath(p, this.app) && !inStore(p) && !isPersonalTaskPath(p);
    const kept = p => safely(() => { const f = fileOf(this.app, p); return Boolean(boardKindOf(p, f && this.app.metadataCache.getFileCache(f)?.frontmatter)); }, false);
    const shown = (p, gone = false) => plain(p) && (gone || (this.allowed(p, api) && !kept(p)));
    const pages = feed.placeRows(feed.pageRows(commits), { exists, resolve, fate, arrived, shown });
    const attachments = feed.attachmentRows(files, { exists, resolve, shown: p => plain(p) && !ORBIT_FILES.has(p.split("/").at(-1)), since: base ? 0 : since });
    const records = api ? this.bulletinRecords(api, { since: Math.max(since, cutoff), until: now, exists, resolve, shown }) : [];
    const releases = (await this.releases().catch(() => []))
      .map(r => ({ type: "release", login: r.by, at: Date.parse(r.at), path: r.path, title: r.title, summary: r.summary }))
      .filter(i => Number.isFinite(i.at) && i.at >= Math.max(since, cutoff) && i.at <= now);
    const roster = api
      ? memberList(api)
      : [...new Set([...commits.map(c => c.login).filter(validLogin), ...(await this.maintainerLogins().catch(() => []))])].sort().map(id => ({ id, label: id }));
    return { head, since, until: now, more, actor, roster, events: [...pages, ...attachments, ...records, ...releases], partial: cutoff > 0 };
  }
  bulletinRecords(api, { since, until, exists, resolve, shown }) {
    const list = k => safely(() => api.list(k) || [], []);
    const comments = list("comment"), decisions = list("decision"), ballots = list("ballot"), tasks = tasksWithPages(this.app, list("task"));
    const votes = notificationVotes(ballots, { ...voteInputs(api), now: until }), roots = new Map(comments.map(r => [r.id, r]));
    const topicPath = id => {
      const loc = safely(() => api.comments?.location?.(id));
      if (loc?.status === "deleted") return "";
      let p = loc?.path || roots.get(id)?.values?.anchor?.path || "";
      if (p && !exists(p)) p = resolve(p) || "";
      return p && exists(p) && shown(p) ? p : "";
    };
    const reviewPath = (v, id) => {
      const target = reviewPage(this.app, { id, values: v });
      if (!target) return "";
      const p = /\.md$/i.test(target) ? target : `${target}.md`, found = exists(p) ? p : resolve(p);
      return found && exists(found) && shown(found) ? found : "";
    };
    const events = feed.recordEvents({ comments, decisions, ballots, tasks }, {
      since, until, topicPath, reviewPath, review: p => safely(() => api.reviews?.get?.(p) || null),
      ended: d => safely(() => votes.ended(d), 0),
    });
    for (const ev of events) if (ev.topic && ev.topic.kind !== "document") ev.topic.title = safely(() => api.get(ev.topic.kind, ev.topic.id)?.values?.title || "", "");
    return events;
  }
  bulletinPending(rows, checks) {
    const pending = new Map(), add = r => { const k = editKey(r); if (k && !checks.has(k)) pending.set(k, r); };
    for (const r of rows) { if (r.type === "files") { if (r.action === "edited") r.members.forEach(add); } else add(r); }
    return [...pending.values()];
  }
  async checkBulletinRows(rows, checks) {
    if (!rows.length) return;
    const specs = new Set();
    for (const r of rows) { if (r.type === "edited") specs.add(`${r.base}:${r.start}`); specs.add(`${r.last}:${r.gitPath}`); }
    const blobs = await this.readBlobs([...specs]).catch(error => {
      this.logger?.warn?.("notify.bulletin-versions", { error: error?.name || "Error" });
      return null;
    });
    if (!blobs) {
      for (const row of rows) checks.skip?.(editKey(row));
      return;
    }
    for (const r of rows) {
      const after = blobs?.get(`${r.last}:${r.gitPath}`)?.text;
      if (r.type === "created") { checks.set(editKey(r), typeof after === "string" ? { body: true, ...feed.whatChanged(null, after) } : { body: true }); continue; }
      const before = blobs?.get(`${r.base}:${r.start}`)?.text;
      checks.set(editKey(r), typeof before === "string" && typeof after === "string" ? { body: !sameText(before, after), ...feed.whatChanged(before, after) } : { body: true });
    }
  }
  settleBulletinRow(row, checks, hidden = feed.HIDDEN_TYPES) {
    if (row.type === "edited") { const r = feed.settled(row, checks.get(editKey(row))); return r && !hidden.includes(r.type) ? r : null; }
    if (row.type === "created") { const r = checks.get(editKey(row)); return r?.sentence ? { ...row, sentence: r.sentence } : row; }
    if (row.type === "files" && row.action === "edited") {
      const members = row.members.map(m => feed.settled(m, checks.get(editKey(m)))).filter(Boolean);
      return !members.length ? null : members.length < feed.BULK_MIN ? { ...row, members, split: true } : { ...row, members, at: Math.max(...members.map(m => m.at)) };
    }
    return row;
  }
  async bulletinShows(data) {
    const st = this.bulletinState(), checks = this.bulletinChecks();
    const rows = feed.aggregate(data.events.filter(e => feed.passes(e, { actor: data.actor, own: st.own, members: st.members, hidden: st.hidden })));
    for (let i = 0; i < rows.length; i += 2 * PAGE) {
      const batch = rows.slice(i, i + 2 * PAGE);
      await this.checkBulletinRows(this.bulletinPending(batch, checks), checks);
      if (batch.some(r => this.settleBulletinRow(r, checks, st.hidden))) return true;
    }
    return false;
  }
  async markVisit(head = "", seenAt = 0, member = null) {
    const going = () => !this.active || this.unloading === true;
    if (going()) throw new Error(ERR.unloading);
    const { api, actor } = this.requireActor();
    if (member !== null && member !== actor) throw new Error(ERR.changed);
    const store = api ? await this.ensureAccount(actor, api) : null, at = head || await (await this.gitReader()).head();
    if (going()) throw new Error(ERR.unloading);
    if (api && !store) throw new Error(ERR.identity);
    if (!at) throw new Error(ERR.noGit);
    const now = head && Number.isSafeInteger(seenAt) && seenAt > 0 ? Math.min(seenAt, Date.now()) : Date.now();
    const previous = store ? store.get("visit:at") : this.device?.bulletinVisit?.at;
    if (Number.isSafeInteger(previous) && previous > now) return;
    if (store) store.setMany({ "visit:head": at, "visit:at": now }, now);
    else this.saveDevice({ bulletinVisit: { head: at, at: now } }, { quiet: true });
  }
  async openBulletinItem(row, event = null) {
    const api = this.provider(), mode = this.openMode(event), nav = require("../../orbit-collab-core/reminder-targets");
    const page = p => { if (!fileOf(this.app, p)) throw new Error(ERR.page); return p; };
    const k = row.type;
    if (k === "created" || k === "edited" || k === "moved") return openPlace(this.app, { path: page(row.path) }, { mode });
    if (k === "attachment") return this.app.workspace.openLinkText(page(row.members?.[0]?.path || row.path), "", mode === "tab" ? "tab" : mode === "split" ? "split" : false);
    if (k === "thread" || k === "reply" || k === "resolved") {
      const topic = row.topic || {}, details = { commentId: row.id, sourcePath: row.path, event };
      if (topic.kind === "task") return this.openTask(topic.id, details);
      if (topic.kind === "decision") return this.openDecision(topic.id, details);
      return nav.revealThread(this.app, { topicId: topic.id, commentId: row.id, comments: api?.comments, path: row.path }, { newLeaf: mode });
    }
    if (k === "decision" || k === "vote" || k === "closed") return this.openDecision(row.id, { sourcePath: row.path, event });
    if (k === "task" || k === "assigned" || k === "completed") return this.openTask(row.id, { sourcePath: row.path, event });
    if (k === "review" || k === "approved" || k === "changes") return nav.revealPage(this.app, page(row.path), { newLeaf: mode });
    if (k === "release") return this.openRelease(row.path, "notes", event);
    return null;
  }
  async openBulletinChanges(row, since) {
    if (!fileOf(this.app, row.path)) throw new Error(ERR.page);
    return require("../../orbit-core/collab/changes").openChanges(this.app, row.path, Number.isSafeInteger(since) && since > 0 ? { since } : {});
  }
  async openBulletin({ focus = true } = {}) {
    if (!this.active) return null;
    const ws = this.app.workspace, shown = sharedTab().sharedTabLeaf(this.app, BULLETIN);
    const open = shown?.view instanceof BulletinView ? shown.view : null;
    if (open && focus) void (open.mode === "stats" ? open.board?.read() : open.read());
    const prev = focus || shown ? null : ws.getMostRecentLeaf?.(ws.rootSplit) || null;
    const leaf = await sharedTab().openInSharedTab(this.app, BULLETIN, { active: focus });
    if (prev && prev !== leaf) safely(() => ws.setActiveLeaf(prev, { focus: false }));
    return leaf.view;
  }
  bulletinStart() {
    if (this.device?.bulletinOnStart === false || this.bulletinStarted) return;
    const ready = () => {
      if (this.bulletinForce) return true;
      const st = safely(() => this.syncApi()?.status?.() || null);
      if (!st || ["off", "unsupported", "paused"].includes(st.state)) return Boolean(this.feed?.status?.state && this.feed.status.state !== "idle");
      return st.at > 0 || !RUNNING.has(st.state);
    };
    const go = async () => {
      if (this.bulletinStarted || !this.active || !ready()) return;
      this.bulletinStarted = true;
      if (sharedTab().sharedTabLeaf(this.app)) { this.bulletinCheck = null; return; }
      let shows = false;
      try { shows = await this.bulletinShows(await this.bulletinData("visit")); } catch { this.bulletinStarted = false; return; }
      this.bulletinCheck = null;
      if (this.active && shows) await this.openBulletin({ focus: false });
    };
    this.bulletinCheck = () => { void go(); };
    this.registerEvent(this.app.workspace.on("orbit-sync:changed", () => this.bulletinCheck?.()));
    const force = () => { if (!this.bulletinStarted) { this.bulletinForce = true; this.bulletinCheck?.(); } };
    void this.startup?.schedule(force, {
      priority: "idle", after: ["sync:first-cycle"], label: "notify:bulletin-start", signal: this.lifetime?.signal, waitMs: 120000,
    })?.catch(() => {});
    void go();
  }
}

module.exports = { BulletinView, Bulletin, BULLETIN, bulletinState };
