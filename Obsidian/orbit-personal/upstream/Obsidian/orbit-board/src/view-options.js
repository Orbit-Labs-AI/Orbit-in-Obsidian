"use strict";

// Board view options (round Feature 12, 0.1.0-dev.6): the two header rows, the Display and Filter popovers, the filter
// chips, saved views and where every choice lives. OrbitBoardView methods applied by plugin.js.
//
// Row 1: the tabs (a segmented control with counts), an expanding search, Filter (with the number of active filters),
// Display, the layout switch (Tasks), More actions and the tab's primary action. Row 2: All, the member avatars,
// Related to me, Include @all (Mentions), the active filter chips with Clear, and the progress or the whiteboard's
// controls. Controls that do not fit fold into the toolbar's More menu; the rows never wrap.
//
// Device and team: every choice a member makes is this device's, in local storage per vault and account
// (`orbit-board-view:<login>`): layout, grouping, sort and direction, fields, density, folded groups, filters, Include
// @all and the Discussions state. data.json holds the team's defaults (Orbit Sync shares it as a team setting); they
// apply where this device has chosen nothing, and a maintainer sets them with Save as team default. Builds before
// 0.1.0-dev.6 saved their choices in data.json, so those values stay what they were: defaults.
const { setIcon } = require("obsidian");
const kit = require("../../orbit-collab-core/ui-kit");
const { t, language } = require("../../orbit-collab-core/i18n");
const { formatFrequency } = require("../../orbit-collab-core/pickers");
const { STATUSES } = require("./core");
const { friendly, titleCase, conflicted, display, openMenu, memberEntries, MENTION_KINDS } = require("./ui");
const { SaveViewModal, ScopeModal } = require("./modals");
const { TaskEditorModal } = require("./task-modals");
const { INVOLVED } = require("./reviews-panel");
const { place } = require("../../orbit-collab-core/store-layout");

const TABS = [["tasks", "Tasks"], ["mentions", "Mentions & requests"], ["reviews", "Reviews"], ["decisions", "Decisions"], ["posts", "Posts"]];
// "board" is the kanban (its id since 0.0.1, so data.json of older builds keeps meaning the same).
const LAYOUTS = [["list", "List", "list"], ["table", "Table", "table-2"], ["board", "Board", "columns-3"], ["whiteboard", "Whiteboard", "waypoints"]];
const GROUPS = [["status", "Status"], ["assignee", "Assignee"], ["priority", "Priority"], ["project", "Project"], ["none", "No grouping"]];
// One sort per tab. Tasks also choose a direction; `NATURAL` is each key's own direction (newest, earliest due and most
// urgent first). Saved shared views carry only rank, priority and due (the journal's choices).
const SORTS = {
  tasks: [["rank", "Manual order"], ["created", "Created"], ["due", "Due date"], ["priority", "Priority"], ["updated", "Updated"], ["title", "Title"]],
  mentions: [["activity", "Latest mention"], ["title", "Title"]],
  reviews: [["updated", "Latest change"], ["title", "Title"]],
  decisions: [["priority", "Priority"], ["deadline", "Deadline"], ["updated", "Recently updated"]],
  posts: [["activity", "Latest activity"]],
};
const NATURAL = { rank: "asc", created: "desc", due: "asc", priority: "desc", updated: "desc", title: "asc" };
const SHARED_SORTS = ["rank", "priority", "due"];
// The Tasks fields: columns of the list and the table, the icon line of a board card.
const FIELDS = [["priority", "Priority", "signal-high"], ["labels", "Labels", "tag"], ["project", "Project", "folder"], ["due", "Due date", "calendar"],
  ["assignees", "Assigned to", "user"], ["created", "Created", "calendar-plus"], ["updated", "Updated", "clock"]];
const DEFAULT_FIELDS = ["priority", "labels", "project", "due", "assignees"];
const DENSITIES = [["comfortable", "Comfortable"], ["compact", "Compact"]];
const POST_STATES = [["unresolved", "Unresolved"], ["resolved", "Resolved"], ["all", "All"]];
const POST_KINDS = [["task", "Tasks"], ["mention", "Mentions"], ["decision", "Decisions"], ["document", "Documents"]];
const DUE = [["overdue", "Overdue"], ["today", "Due today"], ["week", "Due within 7 days"], ["none", "No due date"]];
// Filter fields per tab (each a multi-select), with their name and icon. `cycle` comes only from older saved views and
// shows as a chip that removes it.
const FILTERS = { tasks: ["status", "priority", "assignees", "labels", "project", "due"], mentions: ["priority"], reviews: [], decisions: ["priority"], posts: ["kind", "here"] };
const FILTER_DEFS = { status: ["Status", "circle-dashed"], priority: ["Priority", "signal-high"], assignees: ["Assigned to", "user"], labels: ["Labels", "tag"],
  project: ["Project", "folder"], due: ["Due date", "calendar"], cycle: ["Cycle", "repeat"], kind: ["Discussion kind", "messages-square"], here: ["This note", "file-text"] };
const DEFAULTS = {
  tasks: { layout: "list", groupBy: "status", sort: "created", dir: "", fields: DEFAULT_FIELDS, density: "comfortable", showDone: true, showCanceled: false },
  mentions: { sort: "activity", density: "comfortable", broadcast: false },
  reviews: { sort: "updated", density: "comfortable" },
  decisions: { sort: "priority", density: "comfortable" },
  posts: { sort: "activity", density: "comfortable", state: "unresolved" },
};
// What Related to me includes on each tab (relevance.js and the panels' rules), for its tooltip.
const RELATED = {
  tasks: "Related to me: tasks assigned to you, and tasks you created while they wait for you (in review, or assigned to nobody).",
  mentions: "Related to me: mentions that name you in their own lines; with Include @all also mentions of everyone.",
  reviews: "Related to me: pages waiting for you to review them or to revise them.",
  decisions: "Related to me: your drafts, votes you may still answer, votes waiting for you, and closed votes you took part in.",
  posts: "Related to me: discussions you commented in, where another member mentioned you, or about an item you own or are assigned to.",
};
const SEARCHES = { tasks: "Search tasks…", mentions: "Search mentions…", reviews: "Search reviews…", decisions: "Search decisions…", posts: "Search discussions…" };
const DEVICE = "orbit-board-view", FOLD_MAX = 300, SEARCH_DELAY = 150, ARCHIVED_GROUP = "decisions:archived";

const plain = value => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const oneOf = (list, value) => list.some(([id]) => id === value) ? value : undefined;
const flag = value => typeof value === "boolean" ? value : undefined;
const fieldsOf = value => Array.isArray(value) ? [...new Set(value.filter(id => FIELDS.some(([key]) => key === id)))] : undefined;
const valuesOf = value => Array.isArray(value) ? [...new Set(value.filter(item => typeof item === "string" && item && item.length <= 300))].slice(0, 50) : [];
const deviceKey = actor => (actor ? `${DEVICE}:${actor}` : DEVICE);

// One tab's choices in their canonical shape: unknown or invalid values are left out (they fall back to the team's
// default, then the built-in one). The same shape serves this device's choices and the team's defaults.
function tabPrefs(tab, raw) {
  if (!plain(raw)) return {};
  const out = {}, put = (key, value) => { if (value !== undefined) out[key] = value; };
  if (tab === "tasks") {
    put("layout", oneOf(LAYOUTS, raw.layout)); put("groupBy", oneOf(GROUPS, raw.groupBy)); put("fields", fieldsOf(raw.fields));
    put("showDone", flag(raw.showDone)); put("showCanceled", flag(raw.showCanceled));
    put("dir", ["asc", "desc"].includes(raw.dir) ? raw.dir : undefined);
  }
  put("sort", oneOf(SORTS[tab] || [], raw.sort)); put("density", oneOf(DENSITIES, raw.density));
  if (tab === "mentions") put("broadcast", flag(raw.broadcast));
  if (tab === "posts") put("state", oneOf(POST_STATES, raw.state));
  if (plain(raw.folded)) {
    const folded = Object.entries(raw.folded).filter(([key, value]) => key.length <= 600 && typeof value === "boolean").slice(-FOLD_MAX);
    if (folded.length) out.folded = Object.fromEntries(folded);
  }
  // An empty filter object is a choice too: the member cleared the team's default filters.
  if (plain(raw.filters)) out.filters = Object.fromEntries((FILTERS[tab] || []).map(field => [field, valuesOf(raw.filters[field])]).filter(([, list]) => list.length));
  return out;
}

// The team's defaults from data.json: the keys of builds before 0.1.0-dev.6 (layout, groupBy, sorts, showSecondary,
// includeBroadcast, archivedOpen, postsKind, postsStatus) and those of 0.1.0-dev.6 (directions, fields, density,
// showDone, showCanceled). projectRoot is a team setting of the project picker.
function teamPrefsFrom(data) {
  const value = plain(data) ? data : {}, raw = {};
  for (const tab of Object.keys(DEFAULTS)) raw[tab] = { sort: value.sorts?.[tab], density: value.density };
  Object.assign(raw.tasks, { layout: value.layout, groupBy: value.groupBy, fields: value.fields, dir: value.directions?.tasks, showDone: value.showDone,
    showCanceled: value.showCanceled ?? value.showSecondary });
  raw.mentions.broadcast = value.includeBroadcast;
  // archivedOpen opens the Decisions tab's Archived group, whose fold key is decisions:archived (decisions-panel.js).
  if (typeof value.archivedOpen === "boolean") raw.decisions.folded = { [ARCHIVED_GROUP]: !value.archivedOpen };
  raw.posts.state = value.postsStatus;
  if (POST_KINDS.some(([id]) => id === value.postsKind)) raw.posts.filters = { kind: [value.postsKind] };
  return { tabs: Object.fromEntries(Object.entries(raw).map(([tab, prefs]) => [tab, tabPrefs(tab, prefs)])), projectRoot: projectRootOf(value.projectRoot) };
}
// The folder whose subfolders the project picker suggests (a team setting in data.json); "项目" by default.
function projectRootOf(value) {
  const path = typeof value === "string" ? value.trim().replace(/^\/+|\/+$/g, "") : "";
  // \x22 is the double quote, written so that source scanners pair this file's string quotes correctly.
  return path && path.length <= 512 && !/[\\:*?\x22<>|\u0000-\u001f]/.test(path) && path.split("/").every(part => part && part !== "." && part !== ".." && !part.startsWith(".")) ? path : "项目";
}
function readDevice(app, actor) {
  let value = null;
  try { value = typeof app?.loadLocalStorage === "function" ? app.loadLocalStorage(deviceKey(actor)) : null; } catch { value = null; }
  const tabs = plain(value?.tabs) ? value.tabs : {};
  return Object.fromEntries(Object.keys(DEFAULTS).map(tab => [tab, tabPrefs(tab, tabs[tab])]));
}
// A small detached holder for icons drawn by the kit (status, priority, avatars) that a popover row then adopts.
const scratch = doc => doc.createElement("span");

const viewOptions = {
  // This device's choices for the current account; another account (or a late actor) reads its own.
  device() {
    let actor = "";
    try { actor = this.plugin.provider?.()?.getActor?.() || ""; } catch { actor = ""; }
    if (!this.deviceState || this.deviceState.actor !== actor) this.deviceState = { actor, tabs: readDevice(this.app || this.plugin.app, actor) };
    return this.deviceState;
  },
  saveDevice() {
    const state = this.device();
    try { (this.app || this.plugin.app)?.saveLocalStorage?.(deviceKey(state.actor), { v: 1, tabs: state.tabs }); } catch { /* The choice holds for this session. */ }
  },
  // A view option: the current visit's value (a link that jumped here), else this device's choice, else the team's
  // default, else the built-in one.
  opt(key, tab = this.mode) {
    const visit = this.visitOf(tab);
    if (visit && Object.hasOwn(visit, key)) return visit[key];
    const own = this.device().tabs[tab]?.[key];
    if (own !== undefined) return own;
    const team = this.plugin.teamPrefs?.tabs?.[tab]?.[key];
    return team !== undefined ? team : DEFAULTS[tab]?.[key];
  },
  // The member's own choice: saved on this device, and it replaces the visit's value of that option.
  setOpt(key, value, tab = this.mode) {
    const visit = this.visitOf(tab);
    if (visit) delete visit[key];
    const tabs = this.device().tabs;
    (tabs[tab] ||= {})[key] = value;
    this.saveDevice();
  },
  // A visit: what a link that jumps to a tab (a member's board link, a discussion link) shows there, over this device's
  // choices and never saved; it ends when the member leaves the tab or closes the Board, and the device's own filters
  // show again.
  visitOf(tab = this.mode) { return this.visits?.get(tab) || null; },
  setVisit(tab, values) { (this.visits ||= new Map()).set(tab, { ...(this.visits.get(tab) || {}), ...values }); },
  endVisit(tab) { this.visits?.delete(tab); },
  // The direction of the Tasks sort: the member's, else the key's own.
  direction() { return this.opt("dir", "tasks") || NATURAL[this.state.sortBy] || "asc"; },
  // Whether a group is folded: this device's choice, else the team's, else `fallback` (some groups start folded).
  isFolded(key, tab = this.mode, fallback = false) {
    const own = this.device().tabs[tab]?.folded?.[key];
    if (typeof own === "boolean") return own;
    const team = this.plugin.teamPrefs?.tabs?.[tab]?.folded?.[key];
    return typeof team === "boolean" ? team : fallback;
  },
  setFolded(key, folded, tab = this.mode) {
    const prefs = this.device().tabs[tab] ||= {}, map = prefs.folded ||= {};
    delete map[key]; map[key] = Boolean(folded);
    const keys = Object.keys(map);
    for (const old of keys.slice(0, Math.max(0, keys.length - FOLD_MAX))) delete map[old];
    this.saveDevice();
  },
  // The filter fields of a tab ({ field: [values] }): the visit's, else this device's, else the team's defaults
  // (Discussions' kind).
  filtersOf(tab = this.mode) {
    const visit = this.visitOf(tab)?.filters;
    if (visit) return { ...visit };
    const own = this.device().tabs[tab]?.filters;
    return { ...(own || this.plugin.teamPrefs?.tabs?.[tab]?.filters || {}) };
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
    return (FILTERS[tab] || []).filter(field => filters[field]?.length).length + (tab === "tasks" && this.state.filters.cycle ? 1 : 0)
      + (["@unassigned", INVOLVED].includes(this.state.filters.assignee) ? 1 : 0);
  },

  // ---- Header ----
  buildHeader(root) {
    const bar = this.bar = kit.toolbar(root), end = bar.end;
    bar.el.classList.add("orbit-board-bar");
    this.tabsControl = kit.segmented(bar.start, { label: t("Workspace lists"), value: this.mode, onChange: id => this.selectTab(id),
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
    // Stable names and hooks (the members' guide finds these controls by them): the Filter label shows a count, the
    // name does not.
    for (const [node, action, name] of [[this.filterButton, "filter", "Filter"], [this.displayButton, "display", "Display"], [this.moreButton, "more", "More actions"]]) {
      node.dataset.action = action; node.setAttribute("aria-label", t(name));
    }
    for (const option of this.layoutControl.el.children) option.dataset.layout = option.dataset.id;
    this.primaryButton = kit.button(end, { label: t("New task"), icon: "plus", variant: "primary", onClick: () => this.primaryFor(this.mode)?.run() });
    const sub = this.sub = kit.toolbar(root, { sub: true });
    sub.el.classList.add("orbit-board-sub");
    this.allButton = kit.button(sub.start, { label: t("All"), variant: "quiet", size: "small", onClick: () => this.setScope("") });
    this.allButton.dataset.filter = "all";
    this.memberBar = kit.el(sub.start, "div", "orbit-board-members");
    this.memberBar.setAttribute("role", "group"); this.memberBar.setAttribute("aria-label", t("Filter by member"));
    this.myTasks = kit.button(sub.start, { label: t("Related to me"), variant: "quiet", size: "small", onClick: () => this.setScope(this.state.filters.assignee === "@me" ? "" : "@me") });
    this.myTasks.dataset.filter = "mine";
    // Mentions only: mentions of @all, @所有人 or @everyone count as related too (this device's choice, off by default).
    this.broadcastPill = kit.button(sub.start, { label: t("Include @all"), variant: "quiet", size: "small", onClick: () => { this.includeBroadcast = !this.includeBroadcast; this.renderData(); } });
    this.broadcastPill.dataset.filter = "broadcast";
    this.filterChips = kit.el(sub.start, "div", "orbit-board-chips");
    this.progress = kit.el(sub.end, "span", "orbit-board-progress");
    this.wbBar = kit.el(sub.end, "div", "orbit-board-wb-bar");
    this.wbBar.hidden = true;
  },

  setScope(scope) {
    this.state.filters.assignee = scope;
    this.renderData();
  },

  // The tab's primary action: New task on Tasks, New decision on Decisions (with Orbit Decisions), none elsewhere.
  primaryFor(mode) {
    if (mode === "tasks") return { label: "New task", action: "new-task", run: () => new TaskEditorModal(this.plugin).open() };
    const decisions = (this.app || this.plugin.app)?.plugins?.plugins?.["orbit-decisions"]?.api;
    if (mode === "decisions" && typeof decisions?.create === "function") return { label: "New decision", action: "new-decision", run: () => { void this.plugin.run("New decision", () => decisions.create(), this.primaryButton, this); } };
    return null;
  },

  renderHeader(snapshot, tasks, revisions) {
    const mode = this.mode, tasksMode = mode === "tasks", scope = this.state.filters.assignee;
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
    const primary = this.primaryFor(mode), primaryLabel = this.primaryButton.querySelector(".orbit-ui-btn-label");
    this.primaryButton.hidden = !primary;
    if (primary && primaryLabel) {
      primaryLabel.textContent = t(primary.label);
      this.primaryButton.dataset.action = primary.action; this.primaryButton.setAttribute("aria-label", t(primary.label));
    }
    this.primaryButton.disabled = !snapshot.canWrite;
    // Row 2.
    this.renderMembers(snapshot);
    this.allButton.setAttribute("aria-pressed", String(!scope));
    this.myTasks.setAttribute("aria-pressed", String(scope === "@me"));
    this.myTasks.setAttribute("aria-label", t(RELATED[mode]));
    this.broadcastPill.hidden = mode !== "mentions" || !scope || scope === "@unassigned";
    this.broadcastPill.setAttribute("aria-pressed", String(this.includeBroadcast === true));
    this.renderChips(snapshot);
    const whiteboard = tasksMode && this.layout === "whiteboard";
    const workload = tasksMode ? this.visibleTasks(snapshot, "tasks", scope, { display: false }).filter(task => !MENTION_KINDS.includes(task.nativeKind) && !["backlog", "canceled"].includes(task.values.status)) : [];
    const done = workload.filter(task => task.values.status === "done").length;
    this.progress.textContent = t("{done} / {count} complete", { done, count: workload.length });
    this.progress.hidden = !tasksMode || whiteboard || !workload.length;
    this.wbBar.hidden = !whiteboard;
    this.banner.hidden = snapshot.canWrite;
    this.banner.textContent = t(snapshot.reason);
    const quarantined = snapshot.quarantined || [];
    this.quarantineLine.hidden = !quarantined.length;
    this.quarantineLine.textContent = quarantined.length ? t("These notes cannot be read and are skipped until they are fixed: {names}", {
      names: quarantined.map(path => friendly(String(path).split("/").at(-1).replace(/\.md$/i, ""))).join(language() === "en" ? ", " : "、") }) : "";
    if (quarantined.length) this.quarantineLine.title = quarantined.join("\n");
    this.diagnostics.hidden = snapshot.errors.length === 0;
    this.diagnosticBody.textContent = friendly(display(snapshot.errors));
    this.renderConflictList(snapshot);
    this.bar.fit();
  },

  // Member avatars: drawn again only when the members or the chosen one change; keyboard focus stays on its avatar.
  renderMembers(snapshot) {
    const scope = this.state.filters.assignee, entries = memberEntries(snapshot), key = JSON.stringify([entries, scope]);
    if (key === this.membersKey) return;
    this.membersKey = key;
    const doc = this.contentEl.ownerDocument, focused = this.memberBar.contains(doc.activeElement) ? doc.activeElement.dataset.member : null;
    this.memberBar.replaceChildren();
    for (const [id] of entries) {
      const avatar = this.plugin.provider()?.renderPerson?.(this.memberBar, id, { onClick: () => this.setScope(scope === id ? "" : id) });
      if (!avatar) continue;
      avatar.dataset.member = id;
      avatar.classList.toggle("is-selected", scope === id);
      avatar.setAttribute("aria-pressed", String(scope === id));
      if (focused === id) avatar.focus({ preventScroll: true });
    }
  },

  // The active filters as chips (each opens its field's values, × removes it), then Clear. Chips are kept per field, so
  // a popover opened from one stays open while its values change.
  renderChips(snapshot) {
    const mode = this.mode, filters = this.filtersOf(mode), scope = this.state.filters.assignee, entries = [];
    if (scope === "@unassigned") entries.push(["scope", "user", "Member", t("Unassigned")]);
    if (scope === INVOLVED) entries.push(["scope", "user", "Member", t("All I am involved in")]);
    for (const field of FILTERS[mode] || []) {
      const values = filters[field] || [];
      if (values.length) entries.push([field, FILTER_DEFS[field][1], FILTER_DEFS[field][0], this.valueText(field, values, snapshot)]);
    }
    if (mode === "tasks" && this.state.filters.cycle) entries.push(["cycle", "repeat", "Cycle", formatFrequency(this.state.filters.cycle)]);
    const box = this.filterChips, chips = new Map([...box.children].filter(node => node.dataset.field).map(node => [node.dataset.field, node]));
    for (const [field, icon, name, value] of entries) {
      let chip = chips.get(field);
      if (!chip || chip.dataset.name !== name) {
        chip?.remove();
        chip = kit.filterChip(box, { icon, field: t(name), value, onOpen: FILTERS[mode]?.includes(field) ? anchor => this.openFilters(anchor, field) : null, onRemove: () => this.clearFilter(field) });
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
  valueText(field, values, snapshot) {
    const name = value => this.choiceLabel(field, value, snapshot);
    return values.length > 1 ? `${name(values[0])} +${values.length - 1}` : name(values[0]);
  },
  choiceLabel(field, value, snapshot) {
    if (field === "status") return t(titleCase(value));
    if (field === "priority") return t(titleCase(value));
    if (field === "assignees") return value === "@unassigned" ? t("Unassigned") : snapshot?.members?.find(member => member.id === value)?.values?.label || `@${value}`;
    if (field === "due") return t(DUE.find(([id]) => id === value)?.[1] || value);
    if (field === "kind") return t(POST_KINDS.find(([id]) => id === value)?.[1] || value);
    if (field === "here") return this.plugin.lastNote ? friendly(this.plugin.lastNote.split("/").at(-1).replace(/\.md$/i, "")) : t("This note");
    return friendly(value);
  },

  clearFilter(field) {
    if (field === "scope") this.state.filters.assignee = "";
    else if (field === "cycle") this.state.filters.cycle = "";
    else this.setFilter(field, []);
    this.renderData();
    (this.filterChips.querySelector("button") || this.filterButton).focus();
  },
  clearFilters() {
    if (["@unassigned", INVOLVED].includes(this.state.filters.assignee)) this.state.filters.assignee = "";
    this.state.filters.cycle = "";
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
    if (mode === "posts") {
      kit.segmented(row(tail, "state", { label: t("Thread state") }).control, { label: t("Thread state"), value: this.opt("state", "posts"),
        options: POST_STATES.map(([id, label]) => ({ id, label: t(label) })), onChange: id => { this.setOpt("state", id, "posts"); this.renderData(); } });
    }
    if (!tail.childElementCount) tail.remove();
    // The team's defaults: on the maintainer's device while Orbit Sync shares Board's settings.
    if (this.plugin.teamEditable?.()) {
      const team = kit.popSection(panel);
      row(team, "team", { label: t("Save as team default"), icon: "users", onClick: () => { void this.plugin.run("Save as team default", () => this.plugin.saveTeamPrefs(this.teamData()), null, this).then(ok => { if (ok) this.showStatus(t("Saved as the team's default view."), "success"); }); } });
    }
  },

  // The current choices as the team's defaults, in data.json's shape (builds before 0.1.0-dev.6 read the older keys).
  teamData() {
    const kinds = this.filtersOf("posts").kind || [], showCanceled = this.opt("showCanceled", "tasks");
    return { layout: this.layout, groupBy: this.state.groupBy, sorts: Object.fromEntries(Object.keys(SORTS).map(tab => [tab, this.opt("sort", tab)])),
      ...(this.opt("dir", "tasks") ? { directions: { tasks: this.opt("dir", "tasks") } } : {}), fields: [...this.opt("fields", "tasks")], density: this.opt("density", "tasks"),
      showDone: this.opt("showDone", "tasks"), showCanceled, showSecondary: showCanceled, compactMentions: true, includeBroadcast: this.opt("broadcast", "mentions") === true,
      archivedOpen: !this.isFolded(ARCHIVED_GROUP, "decisions", true), postsKind: kinds.length === 1 ? kinds[0] : "all", postsStatus: this.opt("state", "posts"),
      projectRoot: this.plugin.prefs?.projectRoot };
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
    const snapshot = this.plugin.snapshot(), selected = new Set(this.filtersOf(mode)[field] || []), choices = this.filterChoices(mode, field, snapshot);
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
    // Long lists (labels, projects, members) narrow as you type.
    if (choices.length > 8) {
      const field = kit.search(panel, { placeholder: t("Search…"), onInput: text => { const query = text.trim().toLocaleLowerCase(); for (const row of rows) row.hidden = Boolean(query) && !row.dataset.search.includes(query); } });
      field.el.classList.remove("mod-expand");
      field.el.classList.add("orbit-board-pop-search");
      panel.insertBefore(field.el, list);
    }
  },

  // The values a filter offers, in the order people read them.
  filterChoices(mode, field, snapshot) {
    const doc = this.contentEl.ownerDocument, tasks = snapshot.tasks.filter(task => !conflicted(task) && !MENTION_KINDS.includes(task.nativeKind));
    const used = pick => [...new Set(tasks.flatMap(pick).filter(Boolean))].sort((a, b) => a.localeCompare(b, language() === "en" ? "en" : "zh-CN"));
    if (field === "status") return [...STATUSES, "archived"].map(id => ({ id, label: t(titleCase(id)), icon: id === "archived" ? "archive" : kit.statusIcon(scratch(doc), id) }));
    if (field === "priority") return ["urgent", "high", "medium", "low", "none"].map(id => ({ id, label: t(titleCase(id)), icon: kit.priorityIcon(scratch(doc), id) }));
    if (field === "assignees") {
      const avatar = id => { const holder = scratch(doc); return this.plugin.provider()?.renderPerson?.(holder, id) || "user"; };
      return [{ id: "@unassigned", label: t("Unassigned"), icon: "user-x" }, ...memberEntries(snapshot).map(([id]) => ({ id, label: this.choiceLabel("assignees", id, snapshot), icon: avatar(id) }))];
    }
    if (field === "labels") return used(task => task.values.labels || []).map(id => ({ id, label: friendly(id), icon: "tag" }));
    if (field === "project") return used(task => [task.values.project]).map(id => ({ id, label: friendly(id), icon: "folder" }));
    if (field === "due") return DUE.map(([id, label]) => ({ id, label: t(label) }));
    if (field === "kind") return POST_KINDS.map(([id, label]) => ({ id, label: t(label) }));
    if (field === "here") return this.plugin.lastNote ? [{ id: "here", label: t("This note: {name}", { name: this.choiceLabel("here", "here") }), icon: "file-text" }] : [];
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

  // ---- Saved views and the board menu ----
  // A saved view stores the journal's filter shape, one value per field: builds before 0.1.0-dev.6 compare a field with
  // that one value, so a field with several values would match no task there. Such a field is left out of the shared
  // view (it stays on this device; unsharedFilters names it), as are the member and due-date filters, which the shape
  // cannot hold. Views saved by earlier 0.1.0-dev.6 builds with line-separated values still apply (applySavedView).
  viewState() {
    const filters = this.filtersOf("tasks"), one = list => (list || []).length === 1 ? list[0] : "";
    return { filters: { assignee: this.state.filters.assignee, status: one(filters.status), priority: one(filters.priority), label: one(filters.labels),
      project: one(filters.project), cycle: this.state.filters.cycle || "", query: this.state.filters.query },
      groupBy: ["status", "assignee"].includes(this.state.groupBy) ? this.state.groupBy : "status", sortBy: SHARED_SORTS.includes(this.state.sortBy) ? this.state.sortBy : "rank" };
  },
  // The names of the Tasks filters a shared view leaves out, for the save dialog.
  unsharedFilters() {
    const filters = this.filtersOf("tasks"), several = ["status", "priority", "labels", "project"], unshared = ["assignees", "due"];
    return [...several.filter(field => (filters[field] || []).length > 1), ...unshared.filter(field => (filters[field] || []).length)].map(field => t(FILTER_DEFS[field][0]));
  },
  applySavedView(id) {
    this.selectedViewId = id;
    const record = this.plugin.snapshot().views.find(view => view.id === id);
    if (record && !conflicted(record)) {
      const values = record.values, filters = values.filters || {}, split = text => String(text || "").split("\n").map(item => item.trim()).filter(Boolean);
      this.state.filters.assignee = typeof filters.assignee === "string" ? filters.assignee : "";
      this.state.filters.query = typeof filters.query === "string" ? filters.query : "";
      this.state.filters.cycle = typeof filters.cycle === "string" ? filters.cycle : "";
      const next = { status: split(filters.status), priority: split(filters.priority), labels: split(filters.label), project: split(filters.project) };
      this.setOpt("filters", Object.fromEntries(Object.entries(next).filter(([, list]) => list.length)), "tasks");
      if (["status", "assignee"].includes(values.groupBy)) this.setOpt("groupBy", values.groupBy, "tasks");
      if (SHARED_SORTS.includes(values.sortBy)) this.setOpt("sort", values.sortBy, "tasks");
      this.searchControl.set(this.state.filters.query);
      if (this.mode !== "tasks") { this.selectTab("tasks", this.state.filters.assignee); return; }
    }
    this.renderData();
  },
  // Shared views store only rank, priority or due; another sort saves as Manual order.
  openSaveView() {
    const view = this;
    new SaveViewModal(this.plugin, { state: this.viewState(), unshared: this.unsharedFilters(), get selectedViewId() { return view.selectedViewId; }, set selectedViewId(id) { view.selectedViewId = id; } }).open();
  },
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
    ], event, this.moreButton.classList.contains("is-folded") ? this.bar.el.querySelector(".orbit-ui-toolbar-more") || this.moreButton : this.moreButton, this);
  },
};

module.exports = { viewOptions, TABS, SORTS, NATURAL, FIELDS, DEFAULTS, POST_KINDS, DUE, teamPrefsFrom, projectRootOf, tabPrefs, readDevice, deviceKey };
