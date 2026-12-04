"use strict";

const { setIcon } = require("obsidian");
const kit = require("../../orbit-collab-core/ui-kit");
const { t, language } = require("../../orbit-core/runtime/i18n");
const { formatFrequency } = require("../../orbit-collab-core/pickers");
const { STATUSES, PRIORITIES } = require("../../orbit-core/collab/core-constants");
const { friendly, titleCase, conflicted, display, openMenu, memberEntries, MENTION_KINDS, kitLoading } = require("./ui");
const { INVOLVED } = require("./reviews-panel");

const { BOARD_TABS: TABS, categoryOfTab, groupStarts } = require("../../orbit-collab-core/categories");
const LAYOUTS = [["list", "List", "list"], ["table", "Table", "table-2"], ["board", "Board", "columns-3"], ["whiteboard", "Whiteboard", "waypoints"]];
const GROUPS = [["status", "Status"], ["assignee", "Assignee"], ["priority", "Priority"], ["project", "Project"], ["none", "No grouping"]];
const SORTS = {
  tasks: [["rank", "Manual order"], ["created", "Created"], ["due", "Due date"], ["priority", "Priority"], ["updated", "Updated"], ["title", "Title"]],
  mentions: [["activity", "Latest mention"], ["title", "Title"]],
  reviews: [["updated", "Latest change"], ["title", "Title"]],
  decisions: [["priority", "Priority"], ["deadline", "Deadline"], ["updated", "Recently updated"]],
  posts: [["activity", "Latest activity"]],
  notices: [["recent", "Newest first"]],
};
const NATURAL = { rank: "asc", created: "desc", due: "asc", priority: "desc", updated: "desc", title: "asc" };
const SHARED_SORTS = ["rank", "priority", "due"];
const FIELDS = [["priority", "Priority", "signal-high"], ["labels", "Labels", "tag"], ["project", "Project", "folder"], ["due", "Due date", "calendar"],
  ["assignees", "Assigned to", "user"], ["created", "Created", "calendar-plus"], ["updated", "Updated", "clock"]];
const DEFAULT_FIELDS = ["priority", "labels", "project", "due", "assignees"];
const DENSITIES = [["comfortable", "Comfortable"], ["compact", "Compact"]];
const POST_STATES = [["unresolved", "Unresolved"], ["resolved", "Resolved"], ["all", "All"]];
const POST_KINDS = [["task", "Tasks"], ["mention", "Mentions"], ["decision", "Decisions"], ["document", "Documents"]];
const DUE = [["overdue", "Overdue"], ["today", "Due today"], ["week", "Due within 7 days"], ["none", "No due date"]];
const FILTERS = { tasks: ["status", "priority", "assignees", "labels", "project", "due"], mentions: ["priority"], reviews: [], decisions: ["priority"], posts: ["kind", "here"], notices: [] };
const FILTER_DEFS = { status: ["Status", "circle-dashed"], priority: ["Priority", "signal-high"], assignees: ["Assigned to", "user"], labels: ["Labels", "tag"],
  project: ["Project", "folder"], due: ["Due date", "calendar"], cycle: ["Cycle", "repeat"], kind: ["Discussion kind", "messages-square"], here: ["This note", "file-text"] };
const DEFAULTS = {
  tasks: { layout: "list", groupBy: "status", sort: "created", dir: "", fields: DEFAULT_FIELDS, density: "comfortable", showDone: true, showCanceled: false },
  mentions: { sort: "activity", density: "comfortable", broadcast: true },
  reviews: { sort: "updated", density: "comfortable" },
  decisions: { sort: "priority", density: "comfortable" },
  posts: { sort: "activity", density: "comfortable", state: "unresolved" },
  notices: { sort: "recent", density: "comfortable", audience: [] },
};
const RELATED = {
  tasks: "Related to me: tasks assigned to you, and tasks you created while they wait for you (in review, or assigned to nobody).",
  mentions: "Related to me: mentions that name you in their own lines; with Include @all also mentions of everyone.",
  reviews: "Related to me: pages waiting for you to review them or to revise them.",
  decisions: "Related to me: your drafts, votes you may still answer, votes waiting for you, and closed votes you took part in.",
  posts: "Related to me: discussions you commented in, where another member mentioned you, or about an item you own or are assigned to.",
  notices: "Related to me: announcements to everyone, messages to you, and what you or your agents sent; the number counts the unread ones.",
};
const SEARCHES = { tasks: "Search tasks…", mentions: "Search mentions…", reviews: "Search reviews…", decisions: "Search decisions…", posts: "Search discussions…", notices: "Search notices…" };
const NOTICE_AUDIENCES = [["me", "To me", "inbox"], ["agents", "To my agents", "bot"], ["sent", "From me", "send"]];
const DEVICE = "orbit-board-view", FOLD_MAX = 300, SEARCH_DELAY = 150, ARCHIVED_GROUP = "decisions:archived";
const REFRESH_DEADLINE_MS = 120000;
const busy = (control, task, options) => kitLoading().runBusy(control, task, options);

const plain = value => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const oneOf = (list, value) => list.some(([id]) => id === value) ? value : undefined;
const flag = value => typeof value === "boolean" ? value : undefined;
const fieldsOf = value => Array.isArray(value) ? [...new Set(value.filter(id => FIELDS.some(([key]) => key === id)))] : undefined;
const audiencesOf = value => Array.isArray(value) ? [...new Set(value.filter(id => NOTICE_AUDIENCES.some(([key]) => key === id)))] : undefined;
const valuesOf = value => Array.isArray(value) ? [...new Set(value.filter(item => typeof item === "string" && item && item.length <= 300))].slice(0, 50) : [];
const deviceKey = actor => (actor ? `${DEVICE}:${actor}` : DEVICE);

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
  if (tab === "notices") put("audience", audiencesOf(raw.audience));
  if (plain(raw.folded)) {
    const folded = Object.entries(raw.folded).filter(([key, value]) => key.length <= 600 && typeof value === "boolean").slice(-FOLD_MAX);
    if (folded.length) out.folded = Object.fromEntries(folded);
  }
  if (plain(raw.filters)) out.filters = Object.fromEntries((FILTERS[tab] || []).map(field => [field, valuesOf(raw.filters[field])]).filter(([, list]) => list.length));
  return out;
}

function teamPrefsFrom(data) {
  const value = plain(data) ? data : {}, raw = {};
  for (const tab of Object.keys(DEFAULTS)) raw[tab] = { sort: value.sorts?.[tab], density: value.density };
  Object.assign(raw.tasks, { layout: value.layout, groupBy: value.groupBy, fields: value.fields, dir: value.directions?.tasks, showDone: value.showDone,
    showCanceled: value.showCanceled ?? value.showSecondary });
  raw.mentions.broadcast = value.includeBroadcast;
  if (typeof value.archivedOpen === "boolean") raw.decisions.folded = { [ARCHIVED_GROUP]: !value.archivedOpen };
  raw.posts.state = value.postsStatus;
  if (POST_KINDS.some(([id]) => id === value.postsKind)) raw.posts.filters = { kind: [value.postsKind] };
  return { tabs: Object.fromEntries(Object.entries(raw).map(([tab, prefs]) => [tab, tabPrefs(tab, prefs)])), projectRoot: projectRootOf(value.projectRoot) };
}
function projectRootOf(value) {
  const path = typeof value === "string" ? value.trim().replace(/^\/+|\/+$/g, "") : "";
  return path && path.length <= 512 && !/[\\:*?\x22<>|\u0000-\u001f]/.test(path) && path.split("/").every(part => part && part !== "." && part !== ".." && !part.startsWith(".")) ? path : "项目";
}
function readDevice(app, actor) {
  let value = null;
  try { value = typeof app?.loadLocalStorage === "function" ? app.loadLocalStorage(deviceKey(actor)) : null; } catch { value = null; }
  const tabs = plain(value?.tabs) ? value.tabs : {};
  return Object.fromEntries(Object.keys(DEFAULTS).map(tab => [tab, tabPrefs(tab, tabs[tab])]));
}
const scratch = doc => doc.createElement("span");
const deviceStates = new WeakMap();

const viewOptions = {
  device() {
    let actor = "";
    try { actor = this.plugin.provider?.()?.getActor?.() || ""; } catch { actor = ""; }
    const shared = deviceStates.get(this.plugin);
    if (shared?.actor === actor) return shared;
    const state = { actor, tabs: readDevice(this.app || this.plugin.app, actor) };
    deviceStates.set(this.plugin, state);
    return state;
  },
  saveDevice() {
    const state = this.device();
    try { (this.app || this.plugin.app)?.saveLocalStorage?.(deviceKey(state.actor), { v: 1, tabs: state.tabs }); } catch {}
  },
  opt(key, tab = this.mode) {
    const visit = this.visitOf(tab);
    if (visit && Object.hasOwn(visit, key)) return visit[key];
    const own = this.device().tabs[tab]?.[key];
    if (own !== undefined) return own;
    const team = this.plugin.teamPrefs?.tabs?.[tab]?.[key];
    return team !== undefined ? team : DEFAULTS[tab]?.[key];
  },
  setOpt(key, value, tab = this.mode) {
    const visit = this.visitOf(tab);
    if (visit) delete visit[key];
    const tabs = this.device().tabs;
    (tabs[tab] ||= {})[key] = value;
    this.saveDevice();
  },
  visitOf(tab = this.mode) { return this.visits?.get(tab) || null; },
  setVisit(tab, values) { (this.visits ||= new Map()).set(tab, { ...this.visits.get(tab), ...values }); },
  endVisit(tab) { this.visits?.delete(tab); },
  direction() { return this.opt("dir", "tasks") || NATURAL[this.state.sortBy] || "asc"; },
  isFolded(key, tab = this.mode, fallback = false) {
    const visit = this.visitOf(tab)?.folded?.[key];
    if (typeof visit === "boolean") return visit;
    const own = this.device().tabs[tab]?.folded?.[key];
    if (typeof own === "boolean") return own;
    const team = this.plugin.teamPrefs?.tabs?.[tab]?.folded?.[key];
    return typeof team === "boolean" ? team : fallback;
  },
  unfoldForVisit(key, tab = this.mode) {
    this.setVisit(tab, { folded: { ...this.visitOf(tab)?.folded, [key]: false } });
  },
  setFolded(key, folded, tab = this.mode) {
    const visit = this.visitOf(tab);
    if (visit?.folded && Object.hasOwn(visit.folded, key)) visit.folded = Object.fromEntries(Object.entries(visit.folded).filter(([name]) => name !== key));
    const prefs = this.device().tabs[tab] ||= {}, map = prefs.folded ||= {};
    delete map[key]; map[key] = Boolean(folded);
    const keys = Object.keys(map);
    for (const old of keys.slice(0, Math.max(0, keys.length - FOLD_MAX))) delete map[old];
    this.saveDevice();
  },
  filtersOf(tab = this.mode) {
    const visit = this.visitOf(tab)?.filters;
    if (visit) return { ...visit };
    const own = this.device().tabs[tab]?.filters;
    return { ...(own || this.plugin.teamPrefs?.tabs?.[tab]?.filters) };
  },
  setFilter(field, values, tab = this.mode) {
    const filters = this.filtersOf(tab);
    if (values.length) filters[field] = [...values]; else delete filters[field];
    this.setOpt("filters", filters, tab);
  },
  tabGroup(list, { key, title, icon, count, folded = false, actions = [], build, onOpen }) {
    const mode = this.mode, closed = this.isFolded(key, mode, folded);
    let built = false;
    const draw = () => { if (!built) { built = true; build?.(handle.body); } };
    const handle = kit.group(list, { key, title, icon, count, open: !closed, actions, onToggle: open => {
      this.setFolded(key, !open, mode);
      if (open) { draw(); onOpen?.(handle.body); }
    } });
    handle.header.querySelector(".orbit-ui-group-toggle").dataset.focusKey = `group:${key}`;
    handle.body.setAttribute("role", "list");
    if (!closed) { draw(); onOpen?.(handle.body); }
    return handle;
  },
  activeFilters(tab = this.mode) {
    const filters = this.filtersOf(tab);
    return (FILTERS[tab] || []).filter(field => filters[field]?.length).length + (tab === "tasks" && this.state.filters.cycle ? 1 : 0)
      + (["@unassigned", INVOLVED].includes(this.state.filters.assignee) ? 1 : 0);
  },

  buildHeader(root) {
    this.shownTab = this.shownLayout = this.headerFitKey = undefined;
    const bar = this.bar = kit.toolbar(root), end = bar.end;
    bar.el.classList.add("orbit-board-bar");
    this.tabsControl = kit.segmented(bar.start, { label: t("Workspace lists"), value: this.mode, onChange: id => this.selectTab(id),
      options: TABS.map(([id, label]) => ({ id, label: t(label), count: "" })) });
    this.tabsControl.el.classList.add("orbit-board-tabs");
    this.tabs = new Map([...this.tabsControl.el.children].map(node => [node.dataset.id, node]));
    const starts = groupStarts("tab");
    for (const [id, tab] of this.tabs) {
      tab.id = `${this.uid}-tab-${id}`; tab.dataset.tab = id;
      const category = categoryOfTab(id);
      if (category) { tab.dataset.category = category.id; tab.dataset.group = category.group; }
      tab.classList.toggle("is-group-start", starts.includes(id));
    }
    this.searchControl = kit.search(end, { placeholder: t(SEARCHES.tasks), delay: SEARCH_DELAY, onInput: () => this.applySearch() });
    this.search = this.searchControl.input;
    this.filterButton = kit.iconButton(end, { icon: "list-filter", label: t("Filter"), expand: true, onClick: () => this.openFilters(this.filterButton) });
    this.displayButton = kit.iconButton(end, { icon: "sliders-horizontal", label: t("Display"), expand: true, onClick: () => this.openDisplay(this.displayButton) });
    this.layoutControl = kit.segmented(end, { iconsOnly: true, label: t("Layout"), value: this.layout, onChange: id => this.setLayout(id),
      options: LAYOUTS.map(([id, label, icon]) => ({ id, label: t(label), icon })) });
    this.moreButton = kit.iconButton(end, { icon: "more-horizontal", label: t("More actions"), onClick: event => this.openBoardMenu(event) });
    for (const [node, fold] of [[this.moreButton, "0"], [this.layoutControl.el, "1"], [this.filterButton, "2"], [this.displayButton, "3"]]) node.dataset.fold = fold;
    for (const node of [this.filterButton, this.displayButton]) node.setAttribute("aria-haspopup", "dialog");
    this.moreButton.setAttribute("aria-haspopup", "menu");
    for (const [node, action, name] of [[this.filterButton, "filter", "Filter"], [this.displayButton, "display", "Display"], [this.moreButton, "more", "More actions"]]) {
      node.dataset.action = action; node.setAttribute("aria-label", t(name));
    }
    for (const option of this.layoutControl.el.children) option.dataset.layout = option.dataset.id;
    this.primaryButton = kit.button(end, { label: t("New task"), icon: "plus", variant: "primary", onClick: () => this.primaryFor(this.mode)?.run() });
    this.primaryButton.dataset.fold = "4"; this.primaryButton.dataset.foldLast = "";
    const sub = this.sub = kit.toolbar(root, { sub: true });
    sub.el.classList.add("orbit-board-sub");
    this.allButton = kit.button(sub.start, { label: t("All"), variant: "quiet", size: "small", onClick: () => this.setScope("") });
    this.allButton.dataset.filter = "all";
    this.memberBar = kit.el(sub.start, "div", "orbit-board-members");
    this.memberBar.setAttribute("role", "group"); this.memberBar.setAttribute("aria-label", t("Filter by member"));
    this.myTasks = kit.button(sub.start, { label: t("Related to me"), variant: "quiet", size: "small", onClick: () => this.setScope(this.state.filters.assignee === "@me" ? "" : "@me") });
    this.myTasks.dataset.filter = "mine";
    this.broadcastPill = kit.button(sub.start, { label: t("Include @all"), variant: "quiet", size: "small", onClick: () => { this.includeBroadcast = !this.includeBroadcast; this.renderData(); } });
    this.broadcastPill.dataset.filter = "broadcast";
    this.filterChips = kit.el(sub.start, "div", "orbit-board-chips");
    this.progress = kit.el(sub.end, "span", "orbit-board-progress");
    this.wbBar = kit.el(sub.end, "div", "orbit-board-wb-bar");
    this.wbBar.hidden = true;
  },

  noticeControls() {
    const sub = this.sub;
    if (this.audienceBar?.parentNode === sub.start) return;
    this.audienceBar = kit.el(sub.start, "div", "orbit-board-audience");
    sub.start.insertBefore(this.audienceBar, this.filterChips);
    this.audienceBar.setAttribute("role", "group"); this.audienceBar.setAttribute("aria-label", t("Show notices"));
    this.audiencePills = new Map(NOTICE_AUDIENCES.map(([id, label, icon]) => {
      const pill = kit.iconButton(this.audienceBar, { icon, label: t(label), size: "small", pressed: false, onClick: () => this.toggleAudience(id) });
      pill.dataset.filter = `audience-${id}`;
      return [id, pill];
    }));
    this.archiveReadButton = kit.button(sub.end, { label: t("Archive {count} read", { count: 0 }), icon: "archive", variant: "quiet", size: "small", onClick: () => this.archiveReadNotices() });
    this.archiveReadButton.classList.add("orbit-board-archive-read");
    kit.el(this.archiveReadButton, "span", "orbit-board-archive-count").setAttribute("aria-hidden", "true");
    this.archiveReadButton.dataset.action = "archive-read"; this.archiveReadButton.hidden = true;
  },

  setScope(scope) {
    this.state.filters.assignee = scope;
    this.renderData();
  },

  noticeAudience() {
    return audiencesOf(this.opt("audience", "notices")) || [];
  },

  toggleAudience(id) {
    const now = this.noticeAudience();
    this.setOpt("audience", now.includes(id) ? now.filter(value => value !== id) : [...now, id], "notices");
    this.renderData();
  },

  primaryFor(mode) {
    if (mode === "tasks") return { label: "New task", action: "new-task", run: () => { const { TaskEditorModal } = require("./task-modals"); new TaskEditorModal(this.plugin).open(); } };
    const decisions = (this.app || this.plugin.app)?.plugins?.plugins?.["orbit-decisions"]?.api;
    if (mode === "decisions" && typeof decisions?.create === "function") return { label: "New decision", action: "new-decision", run: () => { void this.plugin.run("New decision", () => decisions.create(), this.primaryButton, this); } };
    if (mode === "notices" && require("./notices-panel").notifyApi(this.app || this.plugin.app)) return { label: "New notice", action: "new-notice", run: () => { void this.plugin.run("New notice", () => this.composeNotice(), this.primaryButton, this); } };
    return null;
  },

  heldCount(mode) {
    const kind = mode === "tasks" ? "task" : mode === "decisions" ? "decision" : "";
    if (!kind) return 0;
    let held = null;
    try { const api = (this.app || this.plugin.app)?.plugins?.plugins?.["orbit-identity"]?.api; held = typeof api?.held === "function" ? api.held() : null; } catch { held = null; }
    return (Array.isArray(held?.records) ? held.records : []).filter(entry => entry?.kind === kind).length;
  },

  renderHeader(snapshot, revisions) {
    const mode = this.mode, tasksMode = mode === "tasks", scope = this.state.filters.assignee;
    if (this.shownTab !== mode) { this.tabsControl.set(mode); this.shownTab = mode; }
    if (mode !== "notices" && this.archiveReadButton) this.archiveReadButton.hidden = true;
    this.renderCounts(snapshot, revisions);
    this.board.setAttribute("aria-labelledby", this.tabs.get(mode)?.id || "");
    this.search.placeholder = t(SEARCHES[mode]); this.search.setAttribute("aria-label", t(SEARCHES[mode]));
    const active = this.activeFilters(mode), filterLabel = this.filterButton.querySelector(".orbit-ui-btn-label");
    this.filterButton.hidden = !(FILTERS[mode] || []).length && !active;
    if (filterLabel) filterLabel.textContent = active ? `${t("Filter")} · ${active}` : t("Filter");
    this.filterButton.classList.toggle("has-value", active > 0);
    this.layoutControl.el.hidden = !tasksMode;
    if (this.shownLayout !== this.layout) { this.layoutControl.set(this.layout); this.shownLayout = this.layout; }
    const primary = this.primaryFor(mode), primaryLabel = this.primaryButton.querySelector(".orbit-ui-btn-label");
    this.primaryButton.hidden = !primary;
    if (primary && primaryLabel) {
      primaryLabel.textContent = t(primary.label);
      this.primaryButton.dataset.action = primary.action; this.primaryButton.setAttribute("aria-label", t(primary.label));
    }
    this.primaryButton.disabled = !snapshot.canWrite;
    this.renderMembers(snapshot);
    this.allButton.setAttribute("aria-pressed", String(!scope));
    this.myTasks.setAttribute("aria-pressed", String(scope === "@me"));
    this.myTasks.setAttribute("aria-label", t(RELATED[mode]));
    this.broadcastPill.hidden = mode !== "mentions" || !scope || scope === "@unassigned";
    this.broadcastPill.setAttribute("aria-pressed", String(this.includeBroadcast === true));
    if (mode === "notices") this.noticeControls();
    this.sub.el.classList.toggle("is-notices", mode === "notices");
    if (this.audienceBar) {
      const audience = this.noticeAudience();
      this.audienceBar.hidden = mode !== "notices";
      for (const [id, pill] of this.audiencePills) pill.setAttribute("aria-pressed", String(audience.includes(id)));
    }
    this.renderChips(snapshot);
    const whiteboard = tasksMode && this.layout === "whiteboard";
    const workload = tasksMode ? this.visibleTasks(snapshot, "tasks", scope, { display: false }).filter(task => !MENTION_KINDS.includes(task.nativeKind) && !["backlog", "canceled"].includes(task.values.status)) : [];
    const done = workload.filter(task => task.values.status === "done").length;
    this.progress.textContent = t("{done} / {count} complete", { done, count: workload.length });
    this.progress.hidden = !tasksMode || whiteboard || !workload.length;
    this.wbBar.hidden = !whiteboard;
    this.banner.hidden = snapshot.canWrite || !snapshot.reason;
    this.banner.textContent = t(snapshot.reason);
    const quarantined = snapshot.quarantined || [];
    this.quarantineLine.hidden = !quarantined.length;
    this.quarantineLine.textContent = quarantined.length ? t("These notes cannot be read and are skipped until they are fixed: {names}", {
      names: quarantined.map(path => friendly(String(path).split("/").at(-1).replace(/\.md$/i, ""))).join(language() === "en" ? ", " : "、") }) : "";
    if (quarantined.length) this.quarantineLine.title = quarantined.join("\n");
    const heldCount = this.heldCount(mode);
    const heldKey = heldCount ? `${mode}:${heldCount}:${language()}` : "";
    if ((this.heldLineKey || "") !== heldKey) {
      this.heldLineKey = heldKey;
      this.heldLine?.remove();
      this.heldLine = null;
      if (heldCount && this.quarantineLine?.parentNode) {
        this.heldLine = this.quarantineLine.ownerDocument.createElement("div");
        this.heldLine.className = "orbit-board-held";
        this.quarantineLine.after(this.heldLine);
        require("../../orbit-core/ui/controls").banner(this.heldLine, { tone: "warning", live: true,
          text: t(mode === "decisions" ? "{count} decisions cannot be read on this device; they show again once they can be read." : "{count} tasks cannot be read on this device; they show again once they can be read.", { count: heldCount }) });
      }
    }
    if (this.diagnosticErrors !== snapshot.errors) {
      this.diagnosticErrors = snapshot.errors;
      this.diagnostics.hidden = snapshot.errors.length === 0;
      this.diagnosticBody.textContent = snapshot.errors.length ? friendly(display(snapshot.errors)) : "";
    }
    this.renderConflictList(snapshot);
    const fitKey = JSON.stringify([mode, active, this.filterButton.hidden, this.layoutControl.el.hidden, this.primaryButton.hidden, primary?.label || "", language()]);
    if (fitKey !== this.headerFitKey) { this.headerFitKey = fitKey; this.bar.fit(); }
  },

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
    let index = 0;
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
      if (box.children[index] !== chip) box.insertBefore(chip, box.children[index] || null);
      index += 1;
    }
    for (const chip of chips.values()) chip.remove();
    this.clearChips ||= kit.button(box, { label: t("Clear"), variant: "quiet", size: "small", onClick: () => this.clearFilters() });
    if (box.lastChild !== this.clearChips) box.appendChild(this.clearChips);
    this.clearChips.hidden = entries.length < 1;
    box.hidden = !entries.length;
  },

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
    if (this.plugin.teamEditable?.()) {
      const team = kit.popSection(panel);
      const save = row(team, "team", { label: t("Save as team default"), icon: "users", onClick: () => {
        void this.plugin.run("Save as team default", () => busy(save, () => this.plugin.saveTeamPrefs(this.teamData())), null, this).then(ok => { if (ok) this.showStatus(t("Saved as the team's default view."), "success"); });
      } });
      save.dataset.action = "save-team-default";
    }
  },

  teamData() {
    const kinds = this.filtersOf("posts").kind || [], showCanceled = this.opt("showCanceled", "tasks");
    return { layout: this.layout, groupBy: this.state.groupBy, sorts: Object.fromEntries(Object.keys(SORTS).map(tab => [tab, this.opt("sort", tab)])),
      ...(this.opt("dir", "tasks") ? { directions: { tasks: this.opt("dir", "tasks") } } : {}), fields: [...this.opt("fields", "tasks")], density: this.opt("density", "tasks"),
      showDone: this.opt("showDone", "tasks"), showCanceled, showSecondary: showCanceled, compactMentions: true, includeBroadcast: this.includeBroadcast,
      archivedOpen: !this.isFolded(ARCHIVED_GROUP, "decisions", true), postsKind: kinds.length === 1 ? kinds[0] : "all", postsStatus: this.opt("state", "posts"),
      projectRoot: this.plugin.prefs?.projectRoot };
  },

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
    if (choices.length > 8) {
      const field = kit.search(panel, { placeholder: t("Search…"), onInput: text => { const query = text.trim().toLocaleLowerCase(); for (const row of rows) row.hidden = Boolean(query) && !row.dataset.search.includes(query); } });
      field.el.classList.remove("mod-expand");
      field.el.classList.add("orbit-board-pop-search");
      panel.insertBefore(field.el, list);
    }
  },

  filterChoices(mode, field, snapshot) {
    const doc = this.contentEl.ownerDocument, tasks = snapshot.tasks.filter(task => !conflicted(task) && !MENTION_KINDS.includes(task.nativeKind));
    const used = pick => [...new Set(tasks.flatMap(pick).filter(Boolean))].sort((a, b) => a.localeCompare(b, language() === "en" ? "en" : "zh-CN"));
    if (field === "status") return [...STATUSES, "archived"].map(id => ({ id, label: t(titleCase(id)), icon: kit.statusIcon(scratch(doc), id) }));
    if (field === "priority") return [...PRIORITIES].reverse().map(id => ({ id, label: t(titleCase(id)), icon: kit.priorityIcon(scratch(doc), id) }));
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

  viewState() {
    const filters = this.filtersOf("tasks"), one = list => (list || []).length === 1 ? list[0] : "";
    return { filters: { assignee: this.state.filters.assignee, status: one(filters.status), priority: one(filters.priority), label: one(filters.labels),
      project: one(filters.project), cycle: this.state.filters.cycle || "", query: this.state.filters.query },
      groupBy: ["status", "assignee"].includes(this.state.groupBy) ? this.state.groupBy : "status", sortBy: SHARED_SORTS.includes(this.state.sortBy) ? this.state.sortBy : "rank" };
  },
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
  openSaveView() {
    const view = this, { SaveViewModal } = require("./modals");
    new SaveViewModal(this.plugin, { state: this.viewState(), unshared: this.unsharedFilters(), get selectedViewId() { return view.selectedViewId; }, set selectedViewId(id) { view.selectedViewId = id; } }).open();
  },
  openBoardMenu(event) {
    const snapshot = this.plugin.snapshot(), exportable = ["tasks", "mentions"].includes(this.mode) && snapshot.available;
    const canScope = Boolean(this.plugin.provider()?.workspace);
    const anchor = this.moreButton.classList.contains("is-folded") ? this.bar.el.querySelector(".orbit-ui-toolbar-more") || this.moreButton : this.moreButton;
    openMenu(this.plugin, [
      { title: "Refresh", icon: "refresh-cw", action: () => busy(anchor, async () => { await this.plugin.refreshNow(); await this.plugin.liveProvider().workspace?.scan(); this.renderData(); }, { deadlineMs: REFRESH_DEADLINE_MS }) },
      { title: "Export visible items to Canvas", icon: "layout-dashboard", disabled: !exportable, action: () => this.exportCanvas() },
      { title: "Scan scope…", icon: "folder-search", disabled: !canScope, action: () => { const { ScopeModal } = require("./modals"); new ScopeModal(this.plugin).open(); } },
      "separator",
      ...snapshot.views.map(view => ({ title: "Apply shared view", label: friendly(view.values.name) || t("Unnamed view"), icon: "bookmark",
        checked: view.id === this.selectedViewId, disabled: conflicted(view), action: () => this.applySavedView(view.id) })),
      { title: "Save current view…", icon: "bookmark-plus", disabled: !snapshot.canWrite, action: () => this.openSaveView() },
    ], event, anchor, this);
  },
};

module.exports = { viewOptions, TABS, SORTS, NATURAL, FIELDS, DEFAULTS, POST_KINDS, DUE, NOTICE_AUDIENCES, REFRESH_DEADLINE_MS, teamPrefsFrom, projectRootOf, tabPrefs, readDevice, deviceKey };
