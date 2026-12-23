"use strict";

const kit = require("../../../../orbit-core/ui/ui-kit");
const { t } = require("../../../../orbit-core/runtime/i18n");
const { STATUSES } = require("../../../core/constants");
const { CHOICE_STATES } = require("../../../core/choice-state");
const u = require("./ui");

const TABS = [["tasks", "Tasks"], ["choices", "Choices"], ["reviews", "Reviews"], ["comments", "Comments"]];
const LYS = [["list", "List", "list"], ["table", "Table", "table-2"], ["board", "Board", "columns-3"], ["whiteboard", "Whiteboard", "waypoints"]];
const FM = {
  status: ["Status", "circle-dashed"], priority: ["Priority", "signal-high"], labels: ["Labels", "tag"], project: ["Project", "folder"],
    due: ["Due date", "calendar"], created: ["Created", "calendar-plus"], updated: ["Updated", "clock"] };
const FLD = ["priority", "labels", "project", "due", "created", "updated"], FLT = ["status", "priority", "labels", "project", "due"];
const GRPS = [["status", FM.status[0]], ["priority", FM.priority[0]], ["project", FM.project[0]], ["none", "No grouping"]];
const LT = [["updated", "Latest change"], ["title", "Title"]];
const SORTS = {
  tasks: [["rank", "Manual order"], ["created", FM.created[0]], ["due", FM.due[0]], ["priority", FM.priority[0]], ["updated", FM.updated[0]],
    ["title", "Title"]], choices: LT, reviews: LT, comments: [LT[0]] };
const NATURAL = { rank: "asc", created: "desc", due: "asc", priority: "desc", updated: "desc", title: "asc" };
const DUE = [["overdue", "Overdue"], ["today", "Due today"], ["week", "Due within 7 days"], ["none", "No due date"]];
const DEFS = {
  tasks: {
    layout: "list", groupBy: "status", sort: "created", dir: "", fields: ["priority", "labels", "project", "due"], density: "comfortable",
      showDone: true, showCanceled: false, todos: false }, choices: {
      sort: "updated", density: "comfortable", choiceScope: "open" }, reviews: {
        sort: "updated", density: "comfortable", waiting: true }, comments: {
          sort: "updated", density: "comfortable"
        } };
const SCOPES = {
  reviews: ["waiting", [[true, "Waiting for review"], [false, "All"]], true], choices: ["choiceScope", [...Object.entries(CHOICE_STATES), ["all", "All"]], "open"] };
const SEARCH = { tasks: "Search tasks…", choices: "Search choices…", comments: "Search comments…" };
const DEV = "orbit-board-view";

const viewOptions = {
  device() {
    if (this.plugin.deviceState) return this.plugin.deviceState;
    let v = null;
    try { v = (this.app || this.plugin.app)?.loadLocalStorage?.(DEV) ?? null; } catch {}
    return (this.plugin.deviceState = { tabs: Object.fromEntries(Object.keys(DEFS).map(k => [k, v?.tabs?.[k] && typeof v.tabs[k] === "object" ? { ...v.tabs[k] } : {}])) });
  },
  saveDevice() { try { (this.app || this.plugin.app)?.saveLocalStorage?.(DEV, { v: 1, tabs: this.device().tabs }); } catch {} },
  opt(k, tab = this.mode) {
    const v = this.visits?.get(tab);
    if (v && Object.hasOwn(v, k)) return v[k];
    const o = this.device().tabs[tab]?.[k];
    return o !== undefined ? o : DEFS[tab]?.[k];
    },
  setOpt(k, v, tab = this.mode) {
    if (this.visits?.get(tab)) delete this.visits.get(tab)[k];
    (this.device().tabs[tab] ||= {})[k] = v;
    this.saveDevice();
    },
  setVisit(tab, vals) { (this.visits ||= new Map()).set(tab, { ...this.visits.get(tab), ...vals }); },
  endVisit(tab) { this.visits?.delete(tab); },
  direction() { return this.opt("dir", "tasks") || NATURAL[this.state.sortBy] || "asc"; },
  isFolded(k, tab = this.mode, fb = false) { const o = this.device().tabs[tab]?.folded?.[k]; return typeof o === "boolean" ? o : fb; },
  setFolded(k, v, tab = this.mode) { ((this.device().tabs[tab] ||= {}).folded ||= {})[k] = Boolean(v); this.saveDevice(); },
  filtersOf(tab = this.mode) { return { ...(this.visits?.get(tab)?.filters || this.device().tabs[tab]?.filters) }; },
  setFilter(f, vs, tab = this.mode) {
    const fl = this.filtersOf(tab);
    vs.length ? (fl[f] = [...vs]) : delete fl[f];
    this.setOpt("filters", fl, tab);
    },
  activeFilters(tab = this.mode) { return tab === "tasks" ? FLT.filter(k => this.filtersOf(tab)[k]?.length).length : 0; },

  buildHeader(root) {
    const bar = this.bar = kit.toolbar(root), end = bar.end, sub = kit.toolbar(root, { sub: true });
    this.tabsControl = kit.segmented(bar.start, { label: t("Board tabs"), value: this.mode, onChange: id => this.selectTab(id),
      options: TABS.map(([id, l]) => ({ id, label: t(l), count: "" })) });
    this.searchControl = kit.search(end, { placeholder: t(SEARCH.tasks), delay: 150, onInput: () => this.applySearch() });
    this.search = this.searchControl.input;
    const ib = (icon, label, onClick) => kit.iconButton(end, { icon, label: t(label), onClick });
    this.filterBtn = ib("list-filter", "Filter", () => this.openFilters(this.filterBtn));
    ib("sliders-horizontal", "Display", e => this.openDisplay(e.currentTarget));
    this.layoutCtrl = kit.segmented(end, { iconsOnly: true, label: t("Layout"), value: this.layout, onChange: id => this.setLayout(id),
      options: LYS.map(([id, l, icon]) => ({ id, label: t(l), icon })) });
    this.moreBtn = ib("more-horizontal", "More actions", e => u.openMenu(this.plugin, [
      { title: "Refresh", icon: "refresh-cw", action: async () => { await this.plugin.rescanProvider(); this.renderData(); } },
      { title: "Export visible items to Canvas", icon: "layout-dashboard", disabled: this.mode !== "tasks", action: () => this.exportCanvas() },
      { title: "Scan scope…", icon: "folder-search", action: () => this.openScopeModal() },
    ], e, this.moreBtn, this));
    this.primaryBtn = kit.button(end, { label: t("New task"), icon: "plus", variant: "primary", onClick: () => (this.mode === "choices"
      ? this.openChoicePane(null) : this.openEditor(null)) });
    this.scopeBar = kit.el(sub.start, "div", "ob-scope");
    this.filterChips = kit.el(sub.start, "div", "ob-chips");
    this.progress = kit.el(sub.end, "span", "ob-prog");
    this.wbBar = Object.assign(kit.el(sub.end, "div", "ob-wb-bar"), { hidden: true });
  },

  renderHeader(snap) {
    const m = this.mode, isT = m === "tasks", isC = m === "choices";
    this.tabsControl.set(m);
    this.search.placeholder = t(SEARCH[m] || "Search…");
    this.search.setAttribute("aria-label", this.search.placeholder);
    this.renderCounts(snap);
    this.filterBtn.hidden = !isT && !this.activeFilters(m);
    this.layoutCtrl.el.hidden = !isT;
    this.layoutCtrl.set(this.layout);
    this.primaryBtn.hidden = !isT && !isC;
    this.primaryBtn.disabled = !snap.canWrite && isT;
    const pl = this.primaryBtn.querySelector(".orbit-ui-btn-label");
    if (pl) pl.textContent = t(isC ? "New choice" : "New task");
    this.scopeBar.replaceChildren();
    if (isT) u.btn(this.scopeBar, "Checkboxes of notes", () => { this.setOpt("todos", !this.opt("todos", "tasks"),
      "tasks"); this.renderData(); }).setAttribute("aria-pressed", String(this.opt("todos", "tasks") === true));
    else if (SCOPES[m]) {
      const [k, opts, def] = SCOPES[m], cur = this.opt(k, m) ?? def;
      for (const [v, l] of opts) u.btn(this.scopeBar, l, () => { this.setOpt(k, v, m); this.renderData(); }).setAttribute("aria-pressed", String(v === cur));
      }
    this.renderChips();
    const wb = isT && this.layout === "whiteboard", wk = isT ? this.visibleTasks(snap, { display: false }).filter(r => !["backlog", "canceled"].includes(r.values.status)) : [];
    this.progress.textContent = t("{done} / {count} complete", { done: wk.filter(r => r.values.status === "done").length, count: wk.length });
    this.progress.hidden = !isT || wb || !wk.length;
    this.wbBar.hidden = !wb;
    if (!this.statusMsg) {
      this.banner.hidden = !snap.available || (snap.canWrite && !snap.errors.length);
      this.banner.dataset.tone = "warning";
      this.banner.textContent = u.fr(t(snap.reason || snap.errors[0] || ""));
      }
    this.bar.fit();
  },

  renderChips() {
    const fl = this.filtersOf(this.mode), es = [];
    for (const f of this.mode === "tasks" ? FLT : []) {
      const vs = fl[f] || [];
      if (vs.length) es.push([f, FM[f][1], FM[f][0], this.valueText(f, vs)]);
      }
    const box = this.filterChips, old = new Map([...box.children].filter(n => n.dataset.field).map(n => [n.dataset.field, n])), placed = [];
    for (const [f, icon, name, value] of es) {
      let c = old.get(f);
      if (!c || c.dataset.name !== name) {
        c?.remove();
        c = kit.filterChip(box, { icon, field: t(name), value, onOpen: a => this.openFilters(a, f), onRemove: () => { this.setFilter(f, []); this.renderData(); } });
        Object.assign(c.dataset, { field: f, name });
        }
      old.delete(f);
      const tx = c.querySelector(".orbit-ui-filter-chip-value");
      if (tx && tx.textContent !== value) tx.textContent = value;
      placed.push(c);
    }
    for (const c of old.values()) c.remove();
    this.clearChips ||= u.btn(box, "Clear", () => { this.setOpt("filters", {}, this.mode); this.renderData(); });
    placed.push(this.clearChips);
    placed.forEach((n, i) => { if (box.children[i] !== n) box.insertBefore(n, box.children[i] || null); });
    this.clearChips.hidden = box.hidden = !es.length;
  },
  valueText(f, vs) {
    const nm = v => (f === "status" || f === "priority" ? t(u.tCase(v)) : f === "due" ? t(DUE.find(([id]) => id === v)?.[1] || v) : u.fr(v));
    return vs.length > 1 ? `${nm(vs[0])
  } +${vs.length - 1}` : nm(vs[0]); },

  openDisplay(anc) {
    const m = this.mode, isT = m === "tasks";
    kit.popover(anc, p => {
      const draw = () => {
        p.replaceChildren();
        const ly = this.layout, top = kit.popSection(p), wb = isT && ly === "whiteboard";
        const sw = (sec, l, ic, val, fn) => kit.switchControl(kit.popRow(sec, { label: t(l), icon: ic }).control, { value: val, label: t(l),
          onChange: v => { fn(v); this.renderData(); } });
        const dd = (l, opts, val, fn) => u.sel(kit.popRow(top, { label: t(l) }).control, opts, val).addEventListener("change",
          e => { fn(e.target.value); this.renderData(); draw(); });
        if (isT) {
          kit.segmented(kit.popRow(top, { label: t("Layout") }).control, { iconsOnly: true, label: t("Layout"), value: ly, options: LYS.map(([id, l,
            icon]) => ({ id, label: t(l), icon })), onChange: id => { this.setLayout(id); draw(); } });
          if (["list", "board"].includes(ly)) dd("Group by", GRPS, this.state.groupBy, v => this.setOpt("groupBy", v, "tasks"));
        }
        const ss = SORTS[m] || [];
        if (ss.length > 1 && !wb) dd("Sort", ss, this.opt("sort", m), v => this.setOpt("sort", v, m));
        if (isT && !wb) {
          const sec = kit.popSection(p, t("Fields")), sh = this.opt("fields", "tasks");
          for (const id of FLD) sw(sec, FM[id][0], FM[id][1], sh.includes(id), on => { const c = this.opt("fields", "tasks"); this.setOpt("fields",
            on ? [...c, id] : c.filter(x => x !== id), "tasks"); });
          }
        const tl = kit.popSection(p);
        if (!wb) kit.segmented(kit.popRow(tl, { label: t("Density") }).control, { label: t("Density"), value: this.opt("density", m),
          options: [{ id: "comfortable", label: t("Comfortable") }, { id: "compact", label: t("Compact") }], onChange: id => { this.setOpt("density", id,
          m); this.renderData(); } });
        if (isT) for (const [k, l] of [["showDone", "Show done"], ["showCanceled", "Show canceled"]]) sw(tl, l, "", this.opt(k, "tasks"), v => this.setOpt(k, v, "tasks"));
      };
      draw();
    }, { placement: "bottom-end", width: 256 });
  },

  openFilters(anc, field = null) {
    const m = this.mode;
    kit.popover(anc, p => {
      const draw = f => {
        p.replaceChildren();
        if (!f) {
          const fl = this.filtersOf(m), sec = kit.popSection(p);
          for (const k of FLT) kit.popRow(sec, { label: t(FM[k][0]), icon: FM[k][1], hint: fl[k]?.length ? String(fl[k].length) : "", onClick: () => draw(k) });
          if (this.activeFilters(m)) kit.popRow(kit.popSection(p), { label: t("Clear filters"), icon: "x", onClick: () => { this.setOpt("filters", {},
            m); this.renderData(); draw(null); } });
          return;
        }
        const s = new Set(this.filtersOf(m)[f] || []), ts = this.plugin.snapshot().tasks.filter(r => this.opt("todos", "tasks") === true || !u.isTodo(r));
        const used = fn => [...new Set(ts.flatMap(fn).filter(Boolean))].sort().map(id => [id, u.fr(id)]);
        const opts = f === "status" ? [...STATUSES, "archived"].map(id => [id, t(u.tCase(id))]) : f === "priority" ? ["urgent", "high", "medium",
          "low", "none"].map(id => [id, t(u.tCase(id))]) : f === "labels" ? used(r => r.values.labels || []) : f === "project"
          ? used(r => [r.values.project]) : DUE.map(([id, l]) => [id, t(l)]);
        if (!field) kit.popRow(kit.popSection(p), { label: t(FM[f][0]), icon: "chevron-left", onClick: () => draw(null) });
        const sec = kit.popSection(p);
        for (const [id, label] of opts) {
          const r = kit.popRow(sec, { label, checked: s.has(id), onClick: () => { s.has(id) ? s.delete(id) : s.add(id); r.setAttribute("aria-pressed",
            String(s.has(id))); this.setFilter(f, opts.map(x => x[0]).filter(x => s.has(x)), m); this.renderData(); } });
          }
        if (!opts.length) kit.el(sec, "p", "ob-empty", t("Nothing to choose yet."));
      };
      draw(field);
    }, { placement: field ? "bottom-start" : "bottom-end", width: 232 });
  },

  setLayout(l) { if (LYS.some(([id]) => id === l)) { this.layout = l; this.renderData(); } },
  sortFor(tab) { return tab === "tasks" ? this.state.sortBy : this.opt("sort", tab); },
};

module.exports = { viewOptions, TABS, NATURAL };
