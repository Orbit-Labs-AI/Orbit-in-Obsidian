"use strict";

// The Board's view options: the two header rows, the Display and Filter popovers, the filter chips and where every
// choice lives. OrbitBoardView methods applied by plugin.js.
//
// Row 1: the tabs (Tasks and Reviews, a segmented control with counts), an expanding search, Filter (with the number of
// active filters), Display, the layout switch (Tasks), More actions and New task. Row 2 on Tasks: the switch that adds
// the checkboxes of the notes, the active filter chips with Clear, and the progress or the whiteboard's controls; on
// Reviews: the pages that wait for review, or all of them. Controls that do not fit fold into the toolbar's More menu;
// the rows never wrap.
//
// Every choice is this device's, in Obsidian's local storage for this vault (key `orbit-board-view`): layout, grouping,
// sort and direction, fields, density, Show done, Show canceled, the checkboxes switch, folded groups, filters and the
// Reviews filter. data.json holds the defaults of a device that has chosen nothing yet.
const { setIcon } = require("obsidian");
const kit = require("../../../../orbit-core/ui/ui-kit");
const { t, language } = require("../../../../orbit-core/runtime/i18n");
const { STATUSES } = require("../../../core/constants");
const { friendly, titleCase, display, openMenu, isTodo } = require("./ui");
const { ScopeModal } = require("./modals");

const TABS = [["tasks", "Tasks"], ["reviews", "Reviews"]];
// "board" is the kanban.
const LAYOUTS = [["list", "List", "list"], ["table", "Table", "table-2"], ["board", "Board", "columns-3"], ["whiteboard", "Whiteboard", "waypoints"]];
const GROUPS = [["status", "Status"], ["priority", "Priority"], ["project", "Project"], ["none", "No grouping"]];
// One sort per tab. Tasks also choose a direction; `NATURAL` is each key's own direction (newest, earliest due and most
// urgent first).
const SORTS = {
  tasks: [["rank", "Manual order"], ["created", "Created"], ["due", "Due date"], ["priority", "Priority"], ["updated", "Updated"], ["title", "Title"]],
  reviews: [["updated", "Latest change"], ["title", "Title"]],
};
const NATURAL = { rank: "asc", created: "desc", due: "asc", priority: "desc", updated: "desc", title: "asc" };
// The Tasks fields: columns of the list and the table, the icon line of a board card.
const FIELDS = [["priority", "Priority", "signal-high"], ["labels", "Labels", "tag"], ["project", "Project", "folder"], ["due", "Due date", "calendar"],
  ["created", "Created", "calendar-plus"], ["updated", "Updated", "clock"]];
const DEFAULT_FIELDS = ["priority", "labels", "project", "due"];
const DENSITIES = [["comfortable", "Comfortable"], ["compact", "Compact"]];
const DUE = [["overdue", "Overdue"], ["today", "Due today"], ["week", "Due within 7 days"], ["none", "No due date"]];
// Filter fields per tab (each a multi-select), with their name and icon.
const FILTERS = { tasks: ["status", "priority", "labels", "project", "due"], reviews: [] };
const FILTER_DEFS = { status: ["Status", "circle-dashed"], priority: ["Priority", "signal-high"], labels: ["Labels", "tag"], project: ["Project", "folder"], due: ["Due date", "calendar"] };
// Built-in defaults. `todos`: the checkboxes of the notes are listed with the tasks; `waiting`: Reviews lists only the
// pages that wait for review.
const DEFAULTS = {
  tasks: { layout: "list", groupBy: "status", sort: "created", dir: "", fields: DEFAULT_FIELDS, density: "comfortable", showDone: true, showCanceled: false, todos: false },
  reviews: { sort: "updated", density: "comfortable", waiting: true },
};
const SEARCHES = { tasks: "Search tasks…", reviews: "Search reviews…" };
const DEVICE = "orbit-board-view", FOLD_MAX = 300, SEARCH_DELAY = 150;

const plain = value => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const oneOf = (list, value) => list.some(([id]) => id === value) ? value : undefined;
const flag = value => typeof value === "boolean" ? value : undefined;
const fieldsOf = value => Array.isArray(value) ? [...new Set(value.filter(id => FIELDS.some(([key]) => key === id)))] : undefined;
const valuesOf = value => Array.isArray(value) ? [...new Set(value.filter(item => typeof item === "string" && item && item.length <= 300))].slice(0, 50) : [];

// One tab's choices in their canonical shape: unknown or invalid values are left out (they fall back to data.json's
// defaults, then to the built-in ones). The same shape serves this device's choices and the defaults.
function tabPrefs(tab, raw) {
  if (!plain(raw)) return {};
  const out = {}, put = (key, value) => { if (value !== undefined) out[key] = value; };
  if (tab === "tasks") {
    put("layout", oneOf(LAYOUTS, raw.layout)); put("groupBy", oneOf(GROUPS, raw.groupBy)); put("fields", fieldsOf(raw.fields));
    put("showDone", flag(raw.showDone)); put("showCanceled", flag(raw.showCanceled)); put("todos", flag(raw.todos));
    put("dir", ["asc", "desc"].includes(raw.dir) ? raw.dir : undefined);
  }
  if (tab === "reviews") put("waiting", flag(raw.waiting));
  put("sort", oneOf(SORTS[tab] || [], raw.sort)); put("density", oneOf(DENSITIES, raw.density));
  if (plain(raw.folded)) {
    const folded = Object.entries(raw.folded).filter(([key, value]) => key.length <= 600 && typeof value === "boolean").slice(-FOLD_MAX);
    if (folded.length) out.folded = Object.fromEntries(folded);
  }
  // An empty filter object is a choice too: the person cleared the filters.
  if (plain(raw.filters)) out.filters = Object.fromEntries((FILTERS[tab] || []).map(field => [field, valuesOf(raw.filters[field])]).filter(([, list]) => list.length));
  return out;
}

// The defaults of a new device, from data.json: layout, groupBy, sort, fields, density, showDone and showCanceled (older
// files spell the sort `sorts.tasks` and Show canceled `showSecondary`). projectRoot is the folder whose subfolders the
// project picker offers ("" offers every top-level folder).
function defaultsFrom(data) {
  const value = plain(data) ? data : {};
  const tasks = tabPrefs("tasks", { layout: value.layout, groupBy: value.groupBy, sort: value.sort ?? value.sorts?.tasks, fields: value.fields, density: value.density,
    showDone: value.showDone, showCanceled: value.showCanceled ?? value.showSecondary });
  return { tabs: { tasks, reviews: tabPrefs("reviews", { density: value.density }) }, projectRoot: projectRootOf(value.projectRoot) };
}
function projectRootOf(value) {
  const path = typeof value === "string" ? value.trim().replace(/^\/+|\/+$/g, "") : "";
  // \x22 is the double quote, written so that source scanners pair this file's string quotes correctly.
  return path && path.length <= 512 && !/[\\:*?\x22<>|\u0000-\u001f]/.test(path) && path.split("/").every(part => part && part !== "." && part !== ".." && !part.startsWith(".")) ? path : "";
}

// Obsidian's local storage for this vault: read and write by name, and the names of the entries that start with
// `prefix`. A failure reads as nothing and writes nothing: the choices then hold for this session only.
function loadLocal(app, name) {
  try { return typeof app?.loadLocalStorage === "function" ? app.loadLocalStorage(name) : null; } catch { return null; }
}
function saveLocal(app, name, value) {
  try { app?.saveLocalStorage?.(name, value); } catch { /* The choice holds for this session. */ }
}
function localNames(app, prefix) {
  const storage = globalThis.localStorage, base = typeof app?.appId === "string" && app.appId ? `${app.appId}-` : "";
  if (!base || !storage) return [];
  const names = [];
  try { for (let index = 0; index < storage.length; index++) { const key = storage.key(index); if (key?.startsWith(`${base}${prefix}`)) names.push(key.slice(base.length)); } }
  catch { return []; }
  return names;
}
// This device's choices. Earlier builds kept them under a key that also named an account (`orbit-board-view:<name>`):
// when this device has no choices of its own yet, the first of those that holds any becomes them, and every such key is
// removed.
function readDevice(app) {
  let value = loadLocal(app, DEVICE);
  const older = localNames(app, `${DEVICE}:`);
  if (older.length) {
    if (!plain(value?.tabs)) {
      value = older.map(name => loadLocal(app, name)).find(item => plain(item?.tabs)) || null;
      if (value) saveLocal(app, DEVICE, { v: 1, tabs: value.tabs });
    }
    for (const name of older) saveLocal(app, name, null);
  }
  const tabs = plain(value?.tabs) ? value.tabs : {};
  return Object.fromEntries(Object.keys(DEFAULTS).map(tab => [tab, tabPrefs(tab, tabs[tab])]));
}
// A small detached holder for icons drawn by the kit (status, priority) that a popover row then adopts.
const scratch = doc => doc.createElement("span");

const viewOptions = {
  // This device's choices, read once and shared by every Board view of the plugin.
  device() {
    const plugin = this.plugin;
    plugin.deviceState ||= { tabs: readDevice(this.app || plugin.app) };
    return plugin.deviceState;
  },
  saveDevice() {
    saveLocal(this.app || this.plugin.app, DEVICE, { v: 1, tabs: this.device().tabs });
  },
  // A view option: the current visit's value (a link that jumped here), else this device's choice, else the default
  // of data.json, else the built-in one.
  opt(key, tab = this.mode) {
    const visit = this.visitOf(tab);
    if (visit && Object.hasOwn(visit, key)) return visit[key];
    const own = this.device().tabs[tab]?.[key];
    if (own !== undefined) return own;
    const preset = this.plugin.defaults?.tabs?.[tab]?.[key];
    return preset !== undefined ? preset : DEFAULTS[tab]?.[key];
  },
  // The person's own choice: saved on this device, and it replaces the visit's value of that option.
  setOpt(key, value, tab = this.mode) {
    const visit = this.visitOf(tab);
    if (visit) delete visit[key];
    const tabs = this.device().tabs;
    (tabs[tab] ||= {})[key] = value;
    this.saveDevice();
  },
  // A visit: what a link that jumps to a tab (a page under review) shows there, over this device's choices and never
  // saved; it ends when the person leaves the tab or closes the Board.
  visitOf(tab = this.mode) { return this.visits?.get(tab) || null; },
  setVisit(tab, values) { (this.visits ||= new Map()).set(tab, { ...(this.visits.get(tab) || {}), ...values }); },
  endVisit(tab) { this.visits?.delete(tab); },
  // The direction of the Tasks sort: the person's, else the key's own.
  direction() { return this.opt("dir", "tasks") || NATURAL[this.state.sortBy] || "asc"; },
  // Whether a group is folded: this device's choice, else data.json's, else `fallback` (some groups start folded).
  isFolded(key, tab = this.mode, fallback = false) {
    const own = this.device().tabs[tab]?.folded?.[key];
    if (typeof own === "boolean") return own;
    const preset = this.plugin.defaults?.tabs?.[tab]?.folded?.[key];
    return typeof preset === "boolean" ? preset : fallback;
  },
  setFolded(key, folded, tab = this.mode) {
    const prefs = this.device().tabs[tab] ||= {}, map = prefs.folded ||= {};
    delete map[key]; map[key] = Boolean(folded);
    const keys = Object.keys(map);
    for (const old of keys.slice(0, Math.max(0, keys.length - FOLD_MAX))) delete map[old];
    this.saveDevice();
  },
  // The filter fields of a tab ({ field: [values] }): the visit's, else this device's.
  filtersOf(tab = this.mode) {
    const visit = this.visitOf(tab)?.filters;
    if (visit) return { ...visit };
    return { ...(this.device().tabs[tab]?.filters || {}) };
  },
  setFilter(field, values, tab = this.mode) {
    const filters = this.filtersOf(tab);
    if (values.length) filters[field] = [...values]; else delete filters[field];
    this.setOpt("filters", filters, tab);
  },
  // A folding group of a tab, folded as this device last left it (`folded`: how it starts otherwise); `build(body)`
  // draws its rows the first time it is open.
  tabGroup(list, { key, title, icon, count, folded = false, actions = [], build }) {
    const mode = this.mode, closed = this.isFolded(key, mode, folded);
    let built = false;
    const draw = () => { if (!built) { built = true; build?.(handle.body); } };
    const handle = kit.group(list, { key, title, icon, count, open: !closed, actions, onToggle: open => { this.setFolded(key, !open, mode); if (open) draw(); } });
    handle.header.querySelector(".orbit-ui-group-toggle").dataset.focusKey = `group:${key}`;
    handle.body.setAttribute("role", "list");
    if (!closed) draw();
    return handle;
  },
  activeFilters(tab = this.mode) {
    const filters = this.filtersOf(tab);
    return (FILTERS[tab] || []).filter(field => filters[field]?.length).length;
  },

  // ---- Header ----
  buildHeader(root) {
    const bar = this.bar = kit.toolbar(root), end = bar.end;
    bar.el.classList.add("orbit-board-bar");
    this.tabsControl = kit.segmented(bar.start, { label: t("Board tabs"), value: this.mode, onChange: id => this.selectTab(id),
      options: TABS.map(([id, label]) => ({ id, label: t(label), count: "" })) });
    this.tabsControl.el.classList.add("orbit-board-tabs");
    this.tabs = new Map([...this.tabsControl.el.children].map(node => [node.dataset.id, node]));
    for (const [id, tab] of this.tabs) { tab.id = `${this.uid}-tab-${id}`; tab.dataset.tab = id; }
    this.searchControl = kit.search(end, { placeholder: t(SEARCHES.tasks), delay: SEARCH_DELAY, onInput: () => this.applySearch() });
    this.search = this.searchControl.input;
    this.filterButton = kit.iconButton(end, { icon: "list-filter", label: t("Filter"), expand: true, onClick: () => this.openFilters(this.filterButton) });
    this.displayButton = kit.iconButton(end, { icon: "sliders-horizontal", label: t("Display"), expand: true, onClick: () => this.openDisplay(this.displayButton) });
    this.layoutControl = kit.segmented(end, { iconsOnly: true, label: t("Layout"), value: this.layout, onChange: id => this.setLayout(id),
      options: LAYOUTS.map(([id, label, icon]) => ({ id, label: t(label), icon })) });
    this.moreButton = kit.iconButton(end, { icon: "more-horizontal", label: t("More actions"), onClick: event => this.openBoardMenu(event) });
    // Least important first into More: the board menu, the layout switch (also in Display), Filter, Display.
    for (const [node, fold] of [[this.moreButton, "0"], [this.layoutControl.el, "1"], [this.filterButton, "2"], [this.displayButton, "3"]]) node.dataset.fold = fold;
    for (const node of [this.filterButton, this.displayButton]) node.setAttribute("aria-haspopup", "dialog");
    this.moreButton.setAttribute("aria-haspopup", "menu");
    // Stable names and hooks: the Filter label shows a count, the name does not.
    for (const [node, action, name] of [[this.filterButton, "filter", "Filter"], [this.displayButton, "display", "Display"], [this.moreButton, "more", "More actions"]]) {
      node.dataset.action = action; node.setAttribute("aria-label", t(name));
    }
    for (const option of this.layoutControl.el.children) option.dataset.layout = option.dataset.id;
    this.primaryButton = kit.button(end, { label: t("New task"), icon: "plus", variant: "primary", onClick: () => { if (this.mode === "tasks") this.openEditor(null); } });
    this.primaryButton.dataset.action = "new-task";
    const sub = this.sub = kit.toolbar(root, { sub: true });
    sub.el.classList.add("orbit-board-sub");
    // Tasks: the checkboxes of the notes join the tasks of the task list while this is on.
    this.todosButton = kit.button(sub.start, { label: t("Checkboxes of notes"), icon: "list-checks", variant: "quiet", size: "small", onClick: () => {
      this.setOpt("todos", this.opt("todos", "tasks") !== true, "tasks"); this.renderData();
    } });
    this.todosButton.dataset.filter = "todos";
    // Reviews: the pages that wait for review, or all of them.
    this.reviewScope = kit.el(sub.start, "div", "orbit-board-review-scope");
    this.reviewScope.setAttribute("role", "group"); this.reviewScope.setAttribute("aria-label", t("Reviews"));
    this.waitingButton = kit.button(this.reviewScope, { label: t("Waiting for review"), variant: "quiet", size: "small", onClick: () => this.setWaiting(true) });
    this.waitingButton.dataset.filter = "waiting";
    this.allReviewsButton = kit.button(this.reviewScope, { label: t("All"), variant: "quiet", size: "small", onClick: () => this.setWaiting(false) });
    this.allReviewsButton.dataset.filter = "all";
    this.filterChips = kit.el(sub.start, "div", "orbit-board-chips");
    this.progress = kit.el(sub.end, "span", "orbit-board-progress");
    this.wbBar = kit.el(sub.end, "div", "orbit-board-wb-bar");
    this.wbBar.hidden = true;
  },

  setWaiting(waiting) {
    this.setOpt("waiting", Boolean(waiting), "reviews");
    this.renderData();
  },

  renderHeader(snapshot, tasks, revisions) {
    const mode = this.mode, tasksMode = mode === "tasks";
    this.tabsControl.set(mode);
    this.renderCounts(snapshot, revisions);
    this.board.setAttribute("aria-labelledby", this.tabs.get(mode)?.id || "");
    this.search.placeholder = t(SEARCHES[mode]); this.search.setAttribute("aria-label", t(SEARCHES[mode]));
    const active = this.activeFilters(mode), filterLabel = this.filterButton.querySelector(".orbit-ui-btn-label");
    this.filterButton.hidden = !(FILTERS[mode] || []).length && !active;
    if (filterLabel) filterLabel.textContent = active ? `${t("Filter")} · ${active}` : t("Filter");
    this.filterButton.classList.toggle("has-value", active > 0);
    this.layoutControl.el.hidden = !tasksMode;
    this.layoutControl.set(this.layout);
    this.primaryButton.hidden = !tasksMode;
    this.primaryButton.disabled = !snapshot.canWrite;
    // Row 2.
    this.todosButton.hidden = !tasksMode;
    this.todosButton.setAttribute("aria-pressed", String(this.opt("todos", "tasks") === true));
    this.reviewScope.hidden = mode !== "reviews";
    const waiting = this.opt("waiting", "reviews") !== false;
    this.waitingButton.setAttribute("aria-pressed", String(waiting));
    this.allReviewsButton.setAttribute("aria-pressed", String(!waiting));
    this.renderChips();
    const whiteboard = tasksMode && this.layout === "whiteboard";
    const workload = tasksMode ? this.visibleTasks(snapshot, { display: false }).filter(task => !["backlog", "canceled"].includes(task.values.status)) : [];
    const done = workload.filter(task => task.values.status === "done").length;
    this.progress.textContent = t("{done} / {count} complete", { done, count: workload.length });
    this.progress.hidden = !tasksMode || whiteboard || !workload.length;
    this.wbBar.hidden = !whiteboard;
    this.banner.hidden = !snapshot.available || snapshot.canWrite;
    this.banner.textContent = t(snapshot.reason || "");
    const quarantined = snapshot.quarantined || [];
    this.quarantineLine.hidden = !quarantined.length;
    this.quarantineLine.textContent = quarantined.length ? t("These notes cannot be read and are skipped until they are fixed: {names}", {
      names: quarantined.map(path => friendly(String(path).split("/").at(-1).replace(/\.md$/i, ""))).join(language() === "en" ? ", " : "、") }) : "";
    if (quarantined.length) this.quarantineLine.title = quarantined.join("\n");
    this.diagnostics.hidden = snapshot.errors.length === 0;
    this.diagnosticBody.textContent = friendly(snapshot.errors.map(error => display(t(String(error)))).join("\n"));
    this.bar.fit();
  },

  // The active filters as chips (each opens its field's values, × removes it), then Clear. Chips are kept per field, so
  // a popover opened from one stays open while its values change.
  renderChips() {
    const mode = this.mode, filters = this.filtersOf(mode), entries = [];
    for (const field of FILTERS[mode] || []) {
      const values = filters[field] || [];
      if (values.length) entries.push([field, FILTER_DEFS[field][1], FILTER_DEFS[field][0], this.valueText(field, values)]);
    }
    const box = this.filterChips, chips = new Map([...box.children].filter(node => node.dataset.field).map(node => [node.dataset.field, node]));
    for (const [field, icon, name, value] of entries) {
      let chip = chips.get(field);
      if (!chip || chip.dataset.name !== name) {
        chip?.remove();
        chip = kit.filterChip(box, { icon, field: t(name), value, onOpen: anchor => this.openFilters(anchor, field), onRemove: () => this.clearFilter(field) });
        chip.dataset.field = field; chip.dataset.name = name;
      }
      chips.delete(field);
      const text = chip.querySelector(".orbit-ui-filter-chip-value");
      if (text && text.textContent !== value) text.textContent = value;
      box.appendChild(chip);
    }
    for (const chip of chips.values()) chip.remove();
    this.clearChips ||= kit.button(box, { label: t("Clear"), variant: "quiet", size: "small", onClick: () => this.clearFilters() });
    box.appendChild(this.clearChips);
    this.clearChips.hidden = entries.length < 1;
    box.hidden = !entries.length;
  },

  // A filter's values as one short text: the first value's name, and +n for the rest.
  valueText(field, values) {
    const name = value => this.choiceLabel(field, value);
    return values.length > 1 ? `${name(values[0])} +${values.length - 1}` : name(values[0]);
  },
  choiceLabel(field, value) {
    if (field === "status" || field === "priority") return t(titleCase(value));
    if (field === "due") return t(DUE.find(([id]) => id === value)?.[1] || value);
    return friendly(value);
  },

  clearFilter(field) {
    this.setFilter(field, []);
    this.renderData();
    (this.filterChips.querySelector("button") || this.filterButton).focus();
  },
  clearFilters() {
    this.setOpt("filters", {}, this.mode);
    this.renderData();
    this.filterButton.focus();
  },

  // ---- Display ----
  // Every option takes one row. Group by and Sort show their value and open their choices in the same popover (a back
  // row returns), which keeps the popover short.
  openDisplay(anchor) {
    const mode = this.mode;
    let page = null;
    kit.popover(anchor, panel => {
      const draw = (next = page) => {
        const doc = panel.ownerDocument, turned = next !== page;
        const focused = !turned && panel.contains(doc.activeElement) ? doc.activeElement.closest?.("[data-key]")?.dataset.key : turned ? page && `${page}` : null;
        page = next;
        panel.replaceChildren();
        if (page) this.buildDisplayChoices(panel, mode, page, () => draw(null));
        else this.buildDisplay(panel, mode, draw);
        const target = focused ? [...panel.querySelectorAll("[data-key]")].find(node => node.dataset.key === focused) : turned ? panel.querySelector("button.orbit-ui-pop-row") : null;
        target?.focus({ preventScroll: true });
      };
      draw(null);
    }, { placement: "bottom-end", width: 284 });
  },

  // The choices of Group by or Sort; a choice applies at once and returns to the first page.
  buildDisplayChoices(panel, mode, which, back) {
    const row = (section, key, options) => { const node = kit.popRow(section, options); node.dataset.key = key; return node; };
    row(kit.popSection(panel), "back", { label: t(which === "group" ? "Group by" : "Sort"), icon: "chevron-left", onClick: back });
    const list = kit.popSection(panel);
    if (which === "group") {
      for (const [id, label] of GROUPS) row(list, `group:${id}`, { label: t(label), checked: this.state.groupBy === id, onClick: () => { this.setOpt("groupBy", id, "tasks"); this.renderData(); back(); } });
      return;
    }
    const current = this.opt("sort", mode);
    for (const [id, label] of SORTS[mode] || []) row(list, `sort:${id}`, { label: t(label), checked: current === id, onClick: () => { this.setOpt("sort", id, mode); this.renderData(); back(); } });
  },

  buildDisplay(panel, mode, redraw) {
    const row = (section, key, options) => { const node = kit.popRow(section, options); node.dataset.key = key; return node; };
    // A row that opens a page of choices: its value as the hint, then a chevron.
    const opener = (section, key, label, value) => {
      const node = row(section, key, { label: t(label), hint: value, onClick: () => redraw(key) });
      node.setAttribute("aria-haspopup", "true");
      const chevron = kit.el(node.control, "span", "orbit-board-pop-chevron");
      setIcon(chevron, "chevron-right"); chevron.setAttribute("aria-hidden", "true");
      return node;
    };
    const tasks = mode === "tasks", layout = this.layout;
    const top = kit.popSection(panel);
    if (tasks) {
      const switcher = kit.segmented(row(top, "layout", { label: t("Layout") }).control, { iconsOnly: true, label: t("Layout"), value: layout,
        options: LAYOUTS.map(([id, label, icon]) => ({ id, label: t(label), icon })), onChange: id => { this.setLayout(id); redraw(); } });
      for (const option of switcher.el.children) option.dataset.layout = option.dataset.id;
      if (["list", "board"].includes(layout)) opener(top, "group", "Group by", t(GROUPS.find(([id]) => id === this.state.groupBy)?.[1] || "Status"));
    }
    const sorts = SORTS[mode] || [], current = this.opt("sort", mode);
    if (sorts.length > 1 && !(tasks && layout === "whiteboard")) {
      opener(top, "sort", "Sort", t(sorts.find(([id]) => id === current)?.[1] || sorts[0][1]));
      if (tasks && current !== "rank") {
        kit.segmented(row(top, "direction", { label: t("Order") }).control, { label: t("Order"), value: this.direction(),
          options: [{ id: "asc", label: t("Ascending") }, { id: "desc", label: t("Descending") }], onChange: id => { this.setOpt("dir", id, "tasks"); this.renderData(); } });
      }
    }
    if (!top.childElementCount) top.remove();
    if (tasks && layout !== "whiteboard") {
      const fields = kit.popSection(panel, t("Fields")), shown = this.opt("fields", "tasks");
      // The table orders its columns as listed here: the shown fields first, in their order; ↑ moves one earlier.
      const order = layout === "table" ? [...shown, ...FIELDS.map(([id]) => id).filter(id => !shown.includes(id))] : FIELDS.map(([id]) => id);
      order.forEach((id, index) => {
        const [, label, icon] = FIELDS.find(([key]) => key === id), on = shown.includes(id);
        const line = row(fields, `field:${id}`, { label: t(label), icon });
        if (layout === "table" && on && index > 0) {
          const up = kit.iconButton(line.control, { icon: "arrow-up", label: t("Move up"), size: "small", onClick: event => {
            event.stopPropagation();
            const next = [...shown]; next.splice(index, 1); next.splice(index - 1, 0, id);
            this.setOpt("fields", next, "tasks"); this.renderData(); redraw();
          } });
          up.dataset.key = `up:${id}`;
        }
        kit.switchControl(line.control, { value: on, label: t(label), onChange: value => {
          this.setOpt("fields", value ? [...this.opt("fields", "tasks"), id] : this.opt("fields", "tasks").filter(item => item !== id), "tasks");
          this.renderData(); if (layout === "table") redraw();
        } });
      });
    }
    const tail = kit.popSection(panel);
    if (!(tasks && layout === "whiteboard")) {
      kit.segmented(row(tail, "density", { label: t("Density") }).control, { label: t("Density"), value: this.opt("density", mode),
        options: DENSITIES.map(([id, label]) => ({ id, label: t(label) })), onChange: id => { this.setOpt("density", id, mode); this.renderData(); } });
    }
    if (tasks) {
      for (const [key, label] of [["showDone", "Show done"], ["showCanceled", "Show canceled"]]) {
        kit.switchControl(row(tail, key, { label: t(label) }).control, { value: this.opt(key, "tasks"), label: t(label), onChange: value => { this.setOpt(key, value, "tasks"); this.renderData(); } });
      }
    }
    if (!tail.childElementCount) tail.remove();
  },

  // ---- Filter ----
  // The fields first, then one field's values; a chip opens its field's values directly. Every choice applies at once.
  openFilters(anchor, field = null) {
    const mode = this.mode;
    kit.popover(anchor, panel => {
      const draw = which => {
        panel.replaceChildren();
        if (which) this.buildFilterValues(panel, mode, which, field ? null : () => draw(null));
        else this.buildFilterFields(panel, mode, draw);
        (panel.querySelector("input") || panel.querySelector("button"))?.focus({ preventScroll: true });
      };
      draw(field);
    }, { placement: field ? "bottom-start" : "bottom-end", width: 264 });
  },

  buildFilterFields(panel, mode, draw) {
    const filters = this.filtersOf(mode), section = kit.popSection(panel);
    for (const field of FILTERS[mode] || []) {
      const [label, icon] = FILTER_DEFS[field], count = filters[field]?.length || 0;
      const row = kit.popRow(section, { label: t(label), icon, hint: count ? String(count) : "", onClick: () => draw(field) });
      const chevron = kit.el(row.control, "span", "orbit-board-pop-chevron");
      setIcon(chevron, "chevron-right"); chevron.setAttribute("aria-hidden", "true");
    }
    if (this.activeFilters(mode)) kit.popRow(kit.popSection(panel), { label: t("Clear filters"), icon: "x", onClick: () => { this.clearFilters(); draw(null); } });
  },

  buildFilterValues(panel, mode, field, back) {
    const snapshot = this.plugin.snapshot(), selected = new Set(this.filtersOf(mode)[field] || []), choices = this.filterChoices(field, snapshot);
    if (back) kit.popRow(kit.popSection(panel), { label: t(FILTER_DEFS[field][0]), icon: "chevron-left", onClick: back });
    const list = kit.popSection(panel), rows = [];
    for (const choice of choices) {
      const row = kit.popRow(list, { label: choice.label, icon: choice.icon, hint: choice.hint, checked: selected.has(choice.id), onClick: () => {
        if (selected.has(choice.id)) selected.delete(choice.id); else selected.add(choice.id);
        row.setAttribute("aria-pressed", String(selected.has(choice.id)));
        this.setFilter(field, choices.map(item => item.id).filter(id => selected.has(id)), mode);
        this.renderData();
      } });
      row.dataset.search = choice.label.toLocaleLowerCase();
      rows.push(row);
    }
    if (!choices.length) kit.el(list, "p", "orbit-board-pop-empty", t("Nothing to choose yet."));
    // Long lists (labels, projects) narrow as you type.
    if (choices.length > 8) {
      const search = kit.search(panel, { placeholder: t("Search…"), onInput: text => { const query = text.trim().toLocaleLowerCase(); for (const row of rows) row.hidden = Boolean(query) && !row.dataset.search.includes(query); } });
      search.el.classList.remove("mod-expand");
      search.el.classList.add("orbit-board-pop-search");
      panel.insertBefore(search.el, list);
    }
  },

  // The values a filter offers, in the order people read them; labels and projects from the tasks the switch lists.
  filterChoices(field, snapshot) {
    const doc = this.contentEl.ownerDocument, todos = this.opt("todos", "tasks") === true;
    const tasks = snapshot.tasks.filter(task => todos || !isTodo(task));
    const used = pick => [...new Set(tasks.flatMap(pick).filter(Boolean))].sort((a, b) => a.localeCompare(b, language() === "en" ? "en" : "zh-CN"));
    if (field === "status") return [...STATUSES, "archived"].map(id => ({ id, label: t(titleCase(id)), icon: id === "archived" ? "archive" : kit.statusIcon(scratch(doc), id) }));
    if (field === "priority") return ["urgent", "high", "medium", "low", "none"].map(id => ({ id, label: t(titleCase(id)), icon: kit.priorityIcon(scratch(doc), id) }));
    if (field === "labels") return used(task => task.values.labels || []).map(id => ({ id, label: friendly(id), icon: "tag" }));
    if (field === "project") return used(task => [task.values.project]).map(id => ({ id, label: friendly(id), icon: "folder" }));
    if (field === "due") return DUE.map(([id, label]) => ({ id, label: t(label) }));
    return [];
  },

  // ---- Layout, grouping, sort ----
  setLayout(layout) {
    if (!LAYOUTS.some(([id]) => id === layout)) return;
    this.layout = layout;
    this.renderData();
  },
  setGroup(groupBy) {
    if (!GROUPS.some(([id]) => id === groupBy)) return;
    this.state.groupBy = groupBy;
    this.renderData();
  },
  sortFor(tab) { return tab === "tasks" ? this.state.sortBy : this.opt("sort", tab); },
  setSort(tab, key, direction) {
    if (!SORTS[tab]?.some(([id]) => id === key)) return;
    this.setOpt("sort", key, tab);
    if (direction) this.setOpt("dir", direction, "tasks");
    this.renderData();
  },

  // ---- The board menu ----
  openBoardMenu(event) {
    const tasks = this.mode === "tasks";
    openMenu(this.plugin, [
      { title: "Refresh", icon: "refresh-cw", action: async () => { await this.plugin.readyProvider(); this.renderData(); } },
      { title: "Export visible items to Canvas", icon: "layout-dashboard", disabled: !tasks, action: () => this.exportCanvas() },
      { title: "Scan scope…", icon: "folder-search", action: () => new ScopeModal(this.plugin).open() },
    ], event, this.moreButton.classList.contains("is-folded") ? this.bar.el.querySelector(".orbit-ui-toolbar-more") || this.moreButton : this.moreButton, this);
  },
};

module.exports = { viewOptions, TABS, SORTS, NATURAL, FIELDS, DEFAULTS, DUE, defaultsFrom, projectRootOf, tabPrefs, readDevice };
