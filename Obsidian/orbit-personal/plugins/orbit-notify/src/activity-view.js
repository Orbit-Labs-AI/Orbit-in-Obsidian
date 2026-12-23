"use strict";

const { ItemView, Notice, setIcon } = require("obsidian");
const kit = require("../../../../orbit-core/ui/ui-kit");
const { plainTitle, DAY, t, language } = require("./todos");
const { openPlace } = require("../../../core/reveal");
const { runBusy, skeleton, statusLine } = require("../../../../orbit-core/ui/loading");
const { LOCAL, OUTSIDE, SOURCES } = require("./change-log");
const R = require("./activity-rows");
const { leafVisible, rebuildWhenMoved, whenVisible } = require("../../../../orbit-core/runtime/visibility");
const { createStatsBoard, boardState, dateText, RANGES: STATS_RANGES } = require("./stats-view");
const { ownModel } = require("./stats-own");

const ACTIVITY = "orbit-notify-activity", MAX_BATCHES = 2000;
const RANGES = [["visit", "Since your last visit"], ["today", "Today"], ["week", "7 days"], ["month", "30 days"]];
const GRPS = [["day", "By day", "calendar-days"], ["source", "By source", "arrow-left-right"], ["folder", "By folder", "folder"]];
const ICONS = { ...Object.fromEntries(R.TYPES), provided: "sparkles" };
const TONES = {
  created: "green", attachment: "green", deleted: "red", completed: "accent", approved: "green", changes: "orange", provided: "accent" };
const S_IC = {
  [LOCAL]: "keyboard", [OUTSIDE]: "globe" }, srcLbl = id => t(id === LOCAL ? "Me" : "Outside"), rLbl = id => t(RANGES.find(([k]) => k === id)?.[1] || "");

const inSidebar = (ws, leaf) => { const root = leaf.getRoot?.(); return Boolean(root) && (root === ws.leftSplit || root === ws.rightSplit); };

class ActivityView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    Object.assign(this, { plugin, range: "visit", query: "", gen: 0, limit: 150, data: null, mode: "feed", board: null, folded: new Set() });
    }
  getViewType() { return ACTIVITY; }
  getDisplayText() { return t("My activity"); }
  getIcon() { return "activity"; }

  async onOpen() {
    this.closed = false;
    rebuildWhenMoved(this);
    this.contentEl.classList.add("orbit-notify-activity");
    if (inSidebar(this.app.workspace, this.leaf)) {
      return void setTimeout(() => void this.plugin.openActivity({ focus: false }).then(() => this.leaf.detach()), 0);
    }
    this.registerEvent(this.app.workspace.on("orbit-notify:changed", () => this.queueFeed()));
    this.mode = this.state().view;
    this.build();
    this.mode === "stats" ? this.showStats() : void this.read();
  }

  queueFeed(ms = 120) {
    if (this.closed || this.mode !== "feed" || !this.body) return;
    if (!leafVisible(this)) {
      this.feedStale = true;
      this.catchUpWhenShown();
      return;
    }
    this.feedStale = false;
    clearTimeout(this.feedTm);
    this.feedTm = setTimeout(() => {
      this.feedTm = null;
      if (!this.closed && this.mode === "feed" && this.body) {
        void this.read(true);
      }
    }, ms);
  }

  catchUpWhenShown() {
    this.unwatch ||= whenVisible(this, () => {
      this.unwatch = null;
      if (this.closed) return;
      if (this.mode === "stats" && this.stale && this.board) {
        this.stale = false;
        void this.board.read({ quiet: true });
      } else if (this.mode === "feed" && this.feedStale) this.queueFeed(0);
    });
  }

  async relabel() {
    this.board?.destroy();
    this.board = null;
    this.build();
    this.titleEl?.setText?.(this.getDisplayText());
    this.leaf.updateHeader?.();
    this.mode === "stats" ? this.showStats() : await this.read();
    }
  async onClose() {
    this.closed = true;
    this.gen++;
    clearTimeout(this.feedTm);
    this.feedTm = null;
    this.unwatch?.();
    this.unlisten?.();
    this.unlisten = null;
    this.board?.destroy();
    this.board = null;
  }
  state() { return this.plugin.activityState(); }
  changeFilters(p) { this.plugin.saveActivityState(p); this.render(); }

  build() {
    const root = this.contentEl; root.replaceChildren(); this.listRead = false;
    const bar = this.bar = kit.toolbar(kit.el(root, "div", "on-ah")); bar.title(t("My activity"));
    const qb = (l, ic, fn, v = "quiet") => kit.button(bar.end, { label: t(l), icon: ic, variant: v, onClick: fn });
    const ib = (ic, l, fn, ex = {}) => kit.iconButton(bar.end, { icon: ic, label: t(l), ...ex, onClick: fn });
    const pop = (anc, fn, pl = "bottom-end") => kit.popover(anc, fn, { placement: pl, width: 220 });
    this.viewSwitch = kit.segmented(bar.start, { options: [["feed", "Activity", "list"], ["stats", "Statistics", "chart-column"]].map(([id, l,
      icon]) => ({ id, label: t(l), icon })), value: this.mode, label: t("View"), onChange: m => this.setMode(m) });
    this.rangeBtn = kit.button(bar.start, {
      label: rLbl(this.range), variant: "quiet", trailingIcon: "chevron-down",
      onClick: () => pop(this.rangeBtn, (p, done) => { const s = kit.popSection(p); for (const [id, l] of RANGES) kit.popRow(s, { label: t(l),
        checked: this.range === id, onClick: () => { done(); if (this.range !== id) { this.range = id; void this.read(); } } }); }, "bottom-start"),
    });
    this.search = kit.search(bar.end, { placeholder: t("Search titles…"), value: this.query, delay: 150, onInput: tx => { this.query = tx.trim(); this.render(); } });
    this.filterBtn = ib("list-filter", "Type", () => pop(this.filterBtn, (p, done) => {
      const s = kit.popSection(p, t("Source")), cur = this.state().sources;
      kit.popRow(s, { label: t("All sources"), checked: !cur.length, onClick: () => this.changeFilters({ sources: [] }) });
      for (const id of SOURCES) kit.popRow(s, { label: srcLbl(id), icon: S_IC[id], checked: cur.includes(id),
        onClick: () => this.changeFilters({ sources: cur.includes(id) ? [] : [id] }) });
      const g = kit.popSection(p, t("Group by"));
      for (const [id, l, icon] of GRPS) kit.popRow(g, { label: t(l), icon, checked: this.state().grouping === id,
        onClick: () => { done(); this.changeFilters({ grouping: id }); } });
    }), { expand: true });
    this.refreshButton = ib("refresh-cw", "Refresh", () => void this.act(() => this.read(), this.refreshButton));
    this.seen = qb("Mark all as seen", undefined, () => this.act(async () => { await this.plugin.markVisit(this.data?.seenTo); this.range = "visit"; await this.read(); }, this.seen), "primary");
    const sr = (this.statsRange = kit.segmented(bar.start, { options: STATS_RANGES.map(d => ({ id: String(d), label: d === 365
      ? t("1 year") : t("{count} days", { count: d }) })), value: String(this.state().stats.range), label: t("Range"),
      onChange: id => this.board?.setRange(Number(id)) })).el;
    this.statsRefresh = ib("refresh-cw", "Refresh", () => void this.act(() => this.board?.read({ refresh: true }), this.statsRefresh));
    this.ctrls = {
      list: [this.rangeBtn, this.search.el, this.filterBtn, this.refreshButton, this.seen],
      stats: [sr, qb("Edit layout", "layout-grid", () => this.board?.setEditing(true)), this.statsRefresh],
      edit: [sr, qb("Add widget", "plus", ev => this.board?.openGallery(ev.currentTarget)), qb("Restore default", "rotate-ccw",
        () => this.board?.reset()), qb("Done editing", undefined, () => this.board?.setEditing(false), "primary")],
    };
    this.body = kit.el(root, "div", "on-ab"); this.statsHost = kit.el(root, "div", "on-as");
    this.controls();
  }

  controls() {
    const st = this.mode === "stats", ed = st && Boolean(this.board?.editing), keep = new Set(this.ctrls[st ? (ed ? "edit" : "stats") : "list"]);
    this.contentEl.classList.toggle("is-stats", st); this.body.hidden = st; this.statsHost.hidden = !st;
    for (const g of Object.values(this.ctrls)) for (const n of g) n.hidden = !keep.has(n);
    this.statsEditing = ed; this.bar.fit();
  }

  setMode(m) {
    if ((m !== "feed" && m !== "stats") || m === this.mode) return;
    this.mode = m; this.plugin.saveActivityState({ view: m }); this.viewSwitch.set(m);
    if (m === "stats") this.showStats();
    else {
      if (this.board?.editing) this.board.setEditing(false);
      this.controls();
      if (!this.listRead || this.feedStale) {
        this.feedStale = false;
        void this.read();
      }
    }
  }

  showStats() {
    this.board ||= createStatsBoard({
      host: this.statsHost, model: ownModel(), state: this.state().stats, logger: this.plugin.logger,
      load: ({ days, refresh, signal, onProgress }) => this.plugin.statsData({ days, fresh: refresh === true, signal, onProgress }),
      saveState: stats => this.plugin.saveActivityState({ stats }),
      onState: () => {
        if (this.mode !== "stats" || !this.board) return;
        this.listen();
        this.statsRange?.set(String(this.board.range));
        if (Boolean(this.board.editing) !== Boolean(this.statsEditing)) this.controls();
        },
      openFolder: p => {
        const f = this.app.vault.getAbstractFileByPath(p), ex = f && this.app.workspace.getLeavesOfType("file-explorer")[0];
        if (ex?.view?.revealInFolder) {
          ex.view.revealInFolder(f);
          void this.app.workspace.revealLeaf?.(ex);
        } },
      notify: tx => new Notice(tx),
    });
    this.listen(); this.controls(); this.stale = false; void this.board.read();
  }

  listen() {
    if (this.unlisten) return;
    const cs = this.plugin.changeStats;
    if (!cs?.onChange) {
      if (!this.waiting && this.plugin.active) {
        this.waiting = true;
        void this.plugin.logStart?.then(() => { this.waiting = false; if (this.board) this.listen(); });
        }
      return;
    }
    this.unlisten = cs.onChange(() => { if (this.mode !== "stats"
      || !this.board) return; if (!leafVisible(this)) { this.stale = true; this.catchUpWhenShown(); return; } this.stale = false; void this.board.read({ quiet: true }); });
  }

  act(task, btn = null) { return runBusy(btn, () => task()).catch(e => { new Notice(t(e?.message || "My activity is unavailable.")); }); }
  syncRange() { const l = this.rangeBtn.querySelector(".orbit-ui-btn-label"); if (l) l.textContent = rLbl(this.range); }
  empty(icon, text, action) { this.body.replaceChildren(); kit.empty(this.body, { icon, text, ...(action ? { action } : {}) }); }

  async read(quiet = false) {
    const gen = ++this.gen;
    this.listRead = true;
    this.syncRange();
    if (!quiet || !this.data) {
      this.data = null;
      this.limit = 150;
      this.body.replaceChildren();
      skeleton(this.body, { shape: "rows", count: 6 });
      statusLine(this.body).set(t("Loading activity…"));
    }
    try { this.data = await this.plugin.activityData(this.range); }
    catch (e) { if (gen === this.gen && !(quiet && this.data)) this.empty("circle-alert", t(e?.message || "My activity is unavailable."), { label: t("Refresh"),
      icon: "refresh-cw", size: "small", onClick: () => void this.read() });
    return;
    }
    if (gen === this.gen) this.render();
  }

  render() {
    this.syncRange();
    if (!this.data || !this.body) return;
    const st = this.state(), all = R.aggregate(this.data.events.filter(e => R.passes(e, { sources: st.sources, hidden: st.hidden, query: this.query,
      text: x => `${x.path || ""} ${x.title || ""}` })));
    const rep = R.repeatedNames(all), groups = R.groupRows(all.slice(0, this.limit), st.grouping);
    if (!groups.length) {
      const flt = st.sources.length || this.query;
      return this.empty(flt ? "search-x" : "coffee", t(flt ? "Nothing here matches these filters." : this.range === "visit"
        ? "Nothing new since your last visit." : "Nothing new in this range."), flt ? { label: t("Clear filters"), size: "small",
        onClick: () => { this.query = ""; this.search.set(""); this.changeFilters({ sources: [], hidden: [...R.HIDDEN_TYPES] }); } } : null);
    }
    this.body.replaceChildren();
    const p = this.plugin, ac = r => (r.type === "provided" ? r.open : r.type !== "deleted");
    const list = kit.rows(this.body, { cols: `20px 16px minmax(0,1fr) clamp(56px,17%,168px) ${language() === "en"
      ? 96 : 72}px` }), now = Date.now(), td = R.dayKey(now), yd = R.dayKey(now - DAY);
    for (const g of groups) {
      const s = g.rows[0], k = g.key, dk = R.dayKey(s.at);
      const [title, icon] = k.startsWith("day:") ? [dk === td ? t("Today") : dk === yd ? t("Yesterday") : dateText(dk,
        "day")] : k.startsWith("source:") ? [srcLbl(s.source), S_IC[s.source]] : s.area === R.TASKS ? [t("Tasks"), "list-checks"] : [s.area
        || t("Vault root"), "folder"];
      const ui = kit.group(list, { key: k, title, icon, count: g.rows.length, open: !this.folded.has(k),
        onToggle: open => (open ? this.folded.delete(k) : this.folded.add(k)) });
      for (const r of g.rows) {
        const pg = r.path || "", pv = r.type === "provided", tk = r.type === "task" || r.type === "completed";
        const item = pv ? r.title : tk ? (plainTitle(r.title || "", 120) || t("Untitled")) : r.type === "attachment" ? pg.split("/").at(-1) : R.pageTitle(pg, rep);
        const n = kit.row(ui.body, ac(r) ? { onOpen: ev => this.act(() => p.openActivityItem(r, ev)) } : {});
        const ic = (c, nm, tn) => { const e = kit.cell(n, c); if (tn) e.dataset.tone = tn; if (nm) try { setIcon(e, nm); } catch {} };
        ic("mod-icon", S_IC[r.source]); ic("mod-icon on-fk", ICONS[r.type] || "dot", TONES[r.type]);
        const tx = kit.cell(n, "mod-title on-ft");
        kit.el(tx, "span", "on-fi", item);
        if (r.type === "edited" && r.edits > 1) kit.el(tx, "span", "on-fs", t("{count} times", { count: r.edits }));
        kit.cell(n, "mod-meta", R.folderLabel(pv ? r.category : tk ? "" : R.parentOf(pg), 22));
        kit.cell(n, "mod-num", kit.relativeTime(r.at));
      }
    }
    if (all.length > this.limit) kit.button(this.body, { label: t("Show {count} older", { count: all.length - this.limit }), variant: "quiet",
      size: "small", onClick: () => { this.limit += 150; this.render(); } });
    else if (this.data.more) kit.el(this.body, "p", "on-fs", t("And older changes: only the newest {count} batches of changes were read.", { count: MAX_BATCHES }));
  }
}

class Activity {
  activityState() { return this.device?.activity || activityState(null); }
  saveActivityState(p) { this.saveDevice({ activity: activityState({ ...this.activityState(), ...p }) }, true); }
  async activityData(range) {
    const log = await this.startedLog();
    await this.ensureStore();
    const at = Date.now();
    const sv = this.store().get("visit:at");
    const past = v => Number.isSafeInteger(v) && v > 0 && v <= at;
    const v = range === "visit" ? [sv, this.device?.visitAt].find(past) : 0;
    const since = v || (range === "today" ? new Date(at).setHours(0, 0, 0, 0) : at - (range === "month" ? 30 : 7) * DAY);
    const { entries, more } = await log.read({ since, limit: MAX_BATCHES }), exists = p => Boolean(this.app.vault.getAbstractFileByPath(p)), shown = p => log.shown(p);
    const api = this.provider(), tasks = R.taskRows(entries).map(e => ({ ...e, title: api?.get?.("task", e.id)?.values?.title })).filter(e => typeof e.title === "string");
    const provided = (this.providedRows?.("activity") || []).filter(r => !since || !r.at || r.at >= since).map(r => ({ ...r, type: "provided", source: OUTSIDE, at: r.at || at }));
    return { at, since, more, seenTo: Math.max(at, (entries.at(-1)?.at || 0) + 1), events: [...R.placeRows(R.pageRows(entries), { exists, shown }), ...R.attachmentRows(entries, { exists, shown }),
      ...tasks, ...R.reviewRows(entries).filter(e => exists(e.path) && shown(e.path)), ...provided] };
  }
  async markVisit(at = Date.now()) {
    const st = this.active && !this.unloading ? await this.ensureStore() : null;
    if (!st) throw new Error(t("Orbit in Obsidian Personal is still starting. Try again in a moment."));
    const ts = Math.min(at, Date.now());
    st.setMany({ "visit:at": ts });
    if (st.memory) this.saveDevice?.({ visitAt: ts }, true);
  }
  async openActivityItem(r, ev = null) {
    if (r.type === "provided") return r.open?.({ app: this.app, event: ev });
    if (r.type === "task" || r.type === "completed") return this.openTask(r.id);
    if (!r.path || !this.app.vault.getAbstractFileByPath(r.path)) throw new Error(t("This page is no longer available."));
    const md = this.openMode(ev);
    return r.type === "attachment" ? this.app.workspace.openLinkText(r.path, "", ["tab", "split", "window"].includes(md)
      ? md : false) : openPlace(this.app, { path: r.path }, { mode: md });
  }
  async openActivity({ focus = true, tab = null } = {}) {
    if (!this.active) return null;
    const ws = this.app.workspace;
    let lf = ws.getLeavesOfType(ACTIVITY).find(l => !inSidebar(ws, l));
    if (!lf) { lf = ws.getLeaf("tab"); await lf.setViewState({ type: ACTIVITY, active: focus }); }
    else if (lf.view instanceof ActivityView && focus) void (lf.view.mode === "stats" ? lf.view.board?.read() : lf.view.read());
    if (tab && lf.view instanceof ActivityView) lf.view.setMode(tab);
    if (focus) { ws.setActiveLeaf?.(lf, { focus: true }); await ws.revealLeaf?.(lf); }
    return lf.view;
  }
}

function activityState(v) {
  const ls = (xs, ok) => (Array.isArray(xs) ? [...new Set(xs.filter(ok))] : null);
  return { grouping: GRPS.some(([id]) => id === v?.grouping) ? v.grouping : "day", sources: ls(v?.sources, id => SOURCES.includes(id)) || [],
    hidden: ls(v?.hidden, id => R.TYPE_IDS.includes(id)) || [...R.HIDDEN_TYPES], view: v?.view === "stats" ? "stats" : "feed", stats: boardState(v?.stats) };
}

module.exports = { ActivityView, Activity, ACTIVITY, activityState };
