"use strict";

const { setIcon } = require("obsidian");
const kit = require("../../orbit-collab-core/ui-kit");
const { t, language } = require("../../orbit-core/runtime/i18n");
const { formatFrequency } = require("../../orbit-collab-core/pickers");
const { STATUSES, PRIORITIES } = require("../../orbit-core/collab/core-constants");
const { pluginApi, friendly, titleCase, conflicted, display, openMenu, memberEntries, MENTION_KINDS, kitLoading } = require("./ui");
const { INVOLVED } = require("./panels");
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
const FIELDS = [
  ["priority", "Priority", "signal-high"], ["labels", "Labels", "tag"], ["project", "Project", "folder"],
  ["due", "Due date", "calendar"], ["assignees", "Assigned to", "user"], ["created", "Created", "calendar-plus"], ["updated", "Updated", "clock"],
];
const DEFAULT_FIELDS = ["priority", "labels", "project", "due", "assignees"];
const DENSITIES = [["comfortable", "Comfortable"], ["compact", "Compact"]];
const POST_STATES = [["unresolved", "Unresolved"], ["resolved", "Resolved"], ["all", "All"]];
const POST_KINDS = [["task", "Tasks"], ["mention", "Mentions"], ["decision", "Decisions"], ["document", "Documents"]];
const DUE = [["overdue", "Overdue"], ["today", "Due today"], ["week", "Due within 7 days"], ["none", "No due date"]];
const FILTERS = { tasks: ["status", "priority", "assignees", "labels", "project", "due"], mentions: ["priority"], reviews: [], decisions: ["priority"], posts: ["kind", "here"], notices: [] };
const FILTER_DEFS = {
  status: ["Status", "circle-dashed"], priority: ["Priority", "signal-high"], assignees: ["Assigned to", "user"],
  labels: ["Labels", "tag"], project: ["Project", "folder"], due: ["Due date", "calendar"],
  cycle: ["Cycle", "repeat"], kind: ["Discussion kind", "messages-square"], here: ["This note", "file-text"],
};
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
const DEVICE = "orbit-board-view";
const FOLD_MAX = 300;
const SEARCH_DELAY = 150;
const ARCHIVED_GROUP = "decisions:archived";
const REFRESH_DEADLINE_MS = 120000;

const plain = v => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const oneOf = (list, v) => list.some(([id]) => id === v) ? v : undefined;
const flag = v => typeof v === "boolean" ? v : undefined;
const listOf = (allowed, v) => Array.isArray(v) ? [...new Set(v.filter(id => allowed.some(([k]) => k === id)))] : undefined;
const valuesOf = v => Array.isArray(v) ? [...new Set(v.filter(i => typeof i === "string" && i && i.length <= 300))].slice(0, 50) : [];
const deviceKey = actor => actor ? `${DEVICE}:${actor}` : DEVICE;
const scratch = doc => doc.createElement("span");
const baseName = p => friendly(String(p).split("/").at(-1).replace(/\.md$/i, ""));
const deviceStates = new WeakMap();

function addChevron(row) {
  const chev = kit.el(row.control, "span", "orbit-board-pop-chevron");
  setIcon(chev, "chevron-right");
  chev.setAttribute("aria-hidden", "true");
  return row;
}

function tabPrefs(tab, raw) {
  if (!plain(raw)) return {};
  const out = {};
  const put = (k, v) => { if (v !== undefined) out[k] = v; };
  if (tab === "tasks") {
    put("layout", oneOf(LAYOUTS, raw.layout));
    put("groupBy", oneOf(GROUPS, raw.groupBy));
    put("fields", listOf(FIELDS, raw.fields));
    put("showDone", flag(raw.showDone));
    put("showCanceled", flag(raw.showCanceled));
    put("dir", raw.dir === "asc" || raw.dir === "desc" ? raw.dir : undefined);
  }
  put("sort", oneOf(SORTS[tab] || [], raw.sort));
  put("density", oneOf(DENSITIES, raw.density));
  if (tab === "mentions") put("broadcast", flag(raw.broadcast));
  if (tab === "posts") put("state", oneOf(POST_STATES, raw.state));
  if (tab === "notices") put("audience", listOf(NOTICE_AUDIENCES, raw.audience));
  if (plain(raw.folded)) {
    const folded = Object.entries(raw.folded).filter(([k, v]) => k.length <= 600 && typeof v === "boolean").slice(-FOLD_MAX);
    if (folded.length) out.folded = Object.fromEntries(folded);
  }
  if (plain(raw.filters)) out.filters = Object.fromEntries((FILTERS[tab] || []).map(f => [f, valuesOf(raw.filters[f])]).filter(([, l]) => l.length));
  return out;
}

function projectRootOf(value) {
  const path = typeof value === "string" ? value.trim().replace(/^\/+|\/+$/g, "") : "";
  return path && path.length <= 512 && !/[\\:*?\x22<>|\u0000-\u001f]/.test(path) && path.split("/").every(p => p && p !== "." && p !== ".." && !p.startsWith(".")) ? path : "项目";
}

function teamPrefsFrom(data) {
  const v = plain(data) ? data : {};
  const raw = Object.fromEntries(Object.keys(DEFAULTS).map(tab => [tab, { sort: v.sorts?.[tab], density: v.density }]));
  Object.assign(raw.tasks, { layout: v.layout, groupBy: v.groupBy, fields: v.fields, dir: v.directions?.tasks, showDone: v.showDone, showCanceled: v.showCanceled ?? v.showSecondary });
  raw.mentions.broadcast = v.includeBroadcast;
  if (typeof v.archivedOpen === "boolean") raw.decisions.folded = { [ARCHIVED_GROUP]: !v.archivedOpen };
  raw.posts.state = v.postsStatus;
  if (POST_KINDS.some(([id]) => id === v.postsKind)) raw.posts.filters = { kind: [v.postsKind] };
  return { tabs: Object.fromEntries(Object.entries(raw).map(([tab, p]) => [tab, tabPrefs(tab, p)])), projectRoot: projectRootOf(v.projectRoot) };
}

function readDevice(app, actor) {
  let v = null;
  try { v = typeof app?.loadLocalStorage === "function" ? app.loadLocalStorage(deviceKey(actor)) : null; } catch {}
  const tabs = plain(v?.tabs) ? v.tabs : {};
  return Object.fromEntries(Object.keys(DEFAULTS).map(tab => [tab, tabPrefs(tab, tabs[tab])]));
}

const viewOptions = {
  device() {
    let actor = "";
    try { actor = this.plugin.provider?.()?.getActor?.() || ""; } catch {}
    const shared = deviceStates.get(this.plugin);
    if (shared?.actor === actor) return shared;
    const state = { actor, tabs: readDevice(this.app || this.plugin.app, actor) };
    deviceStates.set(this.plugin, state);
    return state;
  },

  saveDevice() {
    const s = this.device();
    try { (this.app || this.plugin.app)?.saveLocalStorage?.(deviceKey(s.actor), { v: 1, tabs: s.tabs }); } catch {}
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
    (this.device().tabs[tab] ||= {})[key] = value;
    this.saveDevice();
  },

  visitOf(tab = this.mode) { return this.visits?.get(tab) || null; },
  setVisit(tab, values) { (this.visits ||= new Map()).set(tab, { ...this.visits.get(tab), ...values }); },
  endVisit(tab) { this.visits?.delete(tab); },
  direction() { return this.opt("dir", "tasks") || NATURAL[this.state.sortBy] || "asc"; },

  isFolded(key, tab = this.mode, fallback = false) {
    for (const src of [this.visitOf(tab)?.folded?.[key], this.device().tabs[tab]?.folded?.[key], this.plugin.teamPrefs?.tabs?.[tab]?.folded?.[key]]) {
      if (typeof src === "boolean") return src;
    }
    return fallback;
  },

  unfoldForVisit(key, tab = this.mode) { this.setVisit(tab, { folded: { ...this.visitOf(tab)?.folded, [key]: false } }); },

  setFolded(key, folded, tab = this.mode) {
    const visit = this.visitOf(tab);
    if (visit?.folded && Object.hasOwn(visit.folded, key)) visit.folded = Object.fromEntries(Object.entries(visit.folded).filter(([n]) => n !== key));
    const map = (this.device().tabs[tab] ||= {}).folded ||= {};
    delete map[key];
    map[key] = Boolean(folded);
    for (const old of Object.keys(map).slice(0, Math.max(0, Object.keys(map).length - FOLD_MAX))) delete map[old];
    this.saveDevice();
  },

  filtersOf(tab = this.mode) { return { ...(this.visitOf(tab)?.filters || this.device().tabs[tab]?.filters || this.plugin.teamPrefs?.tabs?.[tab]?.filters) }; },

  setFilter(field, values, tab = this.mode) {
    const filters = this.filtersOf(tab);
    if (values.length) filters[field] = [...values];
    else delete filters[field];
    this.setOpt("filters", filters, tab);
  },

  tabGroup(list, { key, title, icon, count, folded = false, actions = [], build, onOpen }) {
    const mode = this.mode;
    const closed = this.isFolded(key, mode, folded);
    let built = false;
    const draw = () => { if (!built) { built = true; build?.(handle.body); } };
    const handle = kit.group(list, {
      key, title, icon, count, open: !closed, actions,
      onToggle: open => {
        this.setFolded(key, !open, mode);
        if (open) { draw(); onOpen?.(handle.body); }
      },
    });
    handle.header.querySelector(".orbit-ui-group-toggle").dataset.focusKey = `group:${key}`;
    handle.body.setAttribute("role", "list");
    if (!closed) { draw(); onOpen?.(handle.body); }
    return handle;
  },

  activeFilters(tab = this.mode) {
    const f = this.filtersOf(tab);
    const scope = this.state.filters.assignee;
    return (FILTERS[tab] || []).filter(k => f[k]?.length).length + (tab === "tasks" && this.state.filters.cycle ? 1 : 0) + (scope === "@unassigned" || scope === INVOLVED ? 1 : 0);
  },

  buildHeader(root) {
    this.shownTab = this.shownLayout = this.headerFitKey = undefined;
    const bar = this.bar = kit.toolbar(root);
    const end = bar.end;
    bar.el.classList.add("orbit-board-bar");
    this.sharedTab = require("../../orbit-core/collab/shared-tab").sharedTabSwitch(bar.start, {
      app: this.app, current: "orbit-board", onError: error => this.showStatus(error?.message || String(error)),
    });
    this.tabsControl = kit.segmented(bar.start, {
      label: t("Workspace lists"),
      value: this.mode,
      onChange: id => this.selectTab(id),
      options: TABS.map(([id, label]) => ({ id, label: t(label), count: "" })),
    });
    this.tabsControl.el.classList.add("orbit-board-tabs");
    this.tabs = new Map([...this.tabsControl.el.children].map(n => [n.dataset.id, n]));
    const starts = groupStarts("tab");
    for (const [id, tab] of this.tabs) {
      tab.id = `${this.uid}-tab-${id}`;
      tab.dataset.tab = id;
      const cat = categoryOfTab(id);
      if (cat) { tab.dataset.category = cat.id; tab.dataset.group = cat.group; }
      tab.classList.toggle("is-group-start", starts.includes(id));
    }
    this.searchControl = kit.search(end, { placeholder: t(SEARCHES.tasks), delay: SEARCH_DELAY, onInput: () => this.applySearch() });
    this.search = this.searchControl.input;
    this.filterButton = kit.iconButton(end, { icon: "list-filter", label: t("Filter"), expand: true, onClick: () => this.openFilters(this.filterButton) });
    this.displayButton = kit.iconButton(end, { icon: "sliders-horizontal", label: t("Display"), expand: true, onClick: () => this.openDisplay(this.displayButton) });
    this.layoutControl = kit.segmented(end, {
      iconsOnly: true,
      label: t("Layout"),
      value: this.layout,
      onChange: id => this.setLayout(id),
      options: LAYOUTS.map(([id, label, icon]) => ({ id, label: t(label), icon })),
    });
    this.moreButton = kit.iconButton(end, { icon: "more-horizontal", label: t("More actions"), onClick: e => this.openBoardMenu(e) });
    for (const [node, fold, action, name, popup] of [
      [this.moreButton, "0", "more", "More actions", "menu"],
      [this.layoutControl.el, "1"],
      [this.filterButton, "2", "filter", "Filter", "dialog"],
      [this.displayButton, "3", "display", "Display", "dialog"],
    ]) {
      node.dataset.fold = fold;
      if (action) {
        node.dataset.action = action;
        node.setAttribute("aria-label", t(name));
        node.setAttribute("aria-haspopup", popup);
      }
    }
    for (const opt of this.layoutControl.el.children) opt.dataset.layout = opt.dataset.id;
    this.primaryButton = kit.button(end, { label: t("New task"), icon: "plus", variant: "primary", onClick: () => this.primaryFor(this.mode)?.run() });
    this.primaryButton.dataset.fold = "4";
    this.primaryButton.dataset.foldLast = "";
    const sub = this.sub = kit.toolbar(root, { sub: true });
    sub.el.classList.add("orbit-board-sub");
    const pill = (label, filter, onClick) => {
      const b = kit.button(sub.start, { label: t(label), variant: "quiet", size: "small", onClick });
      b.dataset.filter = filter;
      return b;
    };
    this.allButton = pill("All", "all", () => this.setScope(""));
    this.memberBar = kit.el(sub.start, "div", "orbit-board-members");
    this.memberBar.setAttribute("role", "group");
    this.memberBar.setAttribute("aria-label", t("Filter by member"));
    this.myTasks = pill("Related to me", "mine", () => this.setScope(this.state.filters.assignee === "@me" ? "" : "@me"));
    this.broadcastPill = pill("Include @all", "broadcast", () => { this.includeBroadcast = !this.includeBroadcast; this.renderData(); });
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
    this.audienceBar.setAttribute("role", "group");
    this.audienceBar.setAttribute("aria-label", t("Show notices"));
    this.audiencePills = new Map(NOTICE_AUDIENCES.map(([id, label, icon]) => {
      const btn = kit.iconButton(this.audienceBar, { icon, label: t(label), size: "small", pressed: false, onClick: () => this.toggleAudience(id) });
      btn.dataset.filter = `audience-${id}`;
      return [id, btn];
    }));
    this.archiveReadButton = kit.button(sub.end, { label: t("Archive {count} read", { count: 0 }), icon: "archive", variant: "quiet", size: "small", onClick: () => this.archiveReadNotices() });
    this.archiveReadButton.classList.add("orbit-board-archive-read");
    kit.el(this.archiveReadButton, "span", "orbit-board-archive-count").setAttribute("aria-hidden", "true");
    this.archiveReadButton.dataset.action = "archive-read";
    this.archiveReadButton.hidden = true;
  },

  setScope(scope) { this.state.filters.assignee = scope; this.renderData(); },
  noticeAudience() { return listOf(NOTICE_AUDIENCES, this.opt("audience", "notices")) || []; },
  toggleAudience(id) {
    const now = this.noticeAudience();
    this.setOpt("audience", now.includes(id) ? now.filter(v => v !== id) : [...now, id], "notices");
    this.renderData();
  },

  primaryFor(mode) {
    const app = this.app || this.plugin.app;
    if (mode === "tasks") return { label: "New task", action: "new-task", run: () => new (require("./task-modals").TaskEditorModal)(this.plugin).open() };
    const decisions = pluginApi(app, "orbit-decisions");
    if (mode === "decisions" && typeof decisions?.create === "function") {
      return { label: "New decision", action: "new-decision", run: () => { void this.plugin.run("New decision", () => decisions.create(), this.primaryButton, this); } };
    }
    if (mode === "notices" && require("./panels").notifyApi(app)) {
      return { label: "New notice", action: "new-notice", run: () => { void this.plugin.run("New notice", () => this.composeNotice(), this.primaryButton, this); } };
    }
    return null;
  },

  heldCount(mode) {
    const kind = mode === "tasks" ? "task" : mode === "decisions" ? "decision" : "";
    if (!kind) return 0;
    try {
      const held = pluginApi(this.app || this.plugin.app, "orbit-identity")?.held?.();
      return (Array.isArray(held?.records) ? held.records : []).filter(e => e?.kind === kind).length;
    } catch { return 0; }
  },

  renderHeader(snapshot, revisions) {
    const mode = this.mode;
    const tasksMode = mode === "tasks";
    const scope = this.state.filters.assignee;
    if (this.shownTab !== mode) { this.tabsControl.set(mode); this.shownTab = mode; }
    if (mode !== "notices" && this.archiveReadButton) this.archiveReadButton.hidden = true;
    this.renderCounts(snapshot, revisions);
    this.board.setAttribute("aria-labelledby", this.tabs.get(mode)?.id || "");
    this.search.placeholder = t(SEARCHES[mode]);
    this.search.setAttribute("aria-label", this.search.placeholder);
    const active = this.activeFilters(mode);
    const filterLabel = this.filterButton.querySelector(".orbit-ui-btn-label");
    this.filterButton.hidden = !(FILTERS[mode] || []).length && !active;
    if (filterLabel) filterLabel.textContent = active ? `${t("Filter")} · ${active}` : t("Filter");
    this.filterButton.classList.toggle("has-value", active > 0);
    this.layoutControl.el.hidden = !tasksMode;
    if (this.shownLayout !== this.layout) { this.layoutControl.set(this.layout); this.shownLayout = this.layout; }
    const primary = this.primaryFor(mode);
    const primaryLabel = this.primaryButton.querySelector(".orbit-ui-btn-label");
    this.primaryButton.hidden = !primary;
    if (primary && primaryLabel) {
      primaryLabel.textContent = t(primary.label);
      this.primaryButton.dataset.action = primary.action;
      this.primaryButton.setAttribute("aria-label", primaryLabel.textContent);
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
      const aud = this.noticeAudience();
      this.audienceBar.hidden = mode !== "notices";
      for (const [id, pill] of this.audiencePills) pill.setAttribute("aria-pressed", String(aud.includes(id)));
    }
    this.renderChips(snapshot);
    const whiteboard = tasksMode && this.layout === "whiteboard";
    const workload = tasksMode
      ? this.visibleTasks(snapshot, "tasks", scope, { display: false }).filter(task => !MENTION_KINDS.includes(task.nativeKind) && task.values.status !== "backlog" && task.values.status !== "canceled")
      : [];
    const done = workload.filter(task => task.values.status === "done").length;
    const progressText = t("{done} / {count} complete", { done, count: workload.length });
    if (this.progress.textContent !== progressText) {
      this.progress.textContent = progressText;
      this.progress.style.setProperty("--orbit-board-pct", `${workload.length ? Math.round(done * 100 / workload.length) : 0}%`);
    }
    this.progress.hidden = !tasksMode || whiteboard || !workload.length;
    this.wbBar.hidden = !whiteboard;
    this.banner.hidden = snapshot.canWrite || !snapshot.reason;
    this.banner.textContent = t(snapshot.reason);
    const quarantined = snapshot.quarantined || [];
    this.quarantineLine.hidden = !quarantined.length;
    this.quarantineLine.textContent = quarantined.length
      ? t("These notes cannot be read and are skipped until they are fixed: {names}", { names: quarantined.map(baseName).join(language() === "en" ? ", " : "、") })
      : "";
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
        const key = mode === "decisions"
          ? "{count} decisions cannot be read on this device; they show again once they can be read."
          : "{count} tasks cannot be read on this device; they show again once they can be read.";
        require("../../orbit-core/ui/controls").banner(this.heldLine, { tone: "warning", live: true, text: t(key, { count: heldCount }) });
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
    const scope = this.state.filters.assignee;
    const entries = memberEntries(snapshot);
    const key = JSON.stringify([entries, scope]);
    if (key === this.membersKey) return;
    this.membersKey = key;
    const focused = this.memberBar.contains(this.contentEl.ownerDocument.activeElement) ? this.contentEl.ownerDocument.activeElement.dataset.member : null;
    this.memberBar.replaceChildren();
    for (const [id] of entries) {
      const av = this.plugin.provider()?.renderPerson?.(this.memberBar, id, { onClick: () => this.setScope(scope === id ? "" : id) });
      if (!av) continue;
      av.dataset.member = id;
      av.classList.toggle("is-selected", scope === id);
      av.setAttribute("aria-pressed", String(scope === id));
      if (focused === id) av.focus({ preventScroll: true });
    }
  },

  renderChips(snapshot) {
    const mode = this.mode;
    const filters = this.filtersOf(mode);
    const scope = this.state.filters.assignee;
    const entries = [];
    if (scope === "@unassigned") entries.push(["scope", "user", "Member", t("Unassigned")]);
    if (scope === INVOLVED) entries.push(["scope", "user", "Member", t("All I am involved in")]);
    for (const f of FILTERS[mode] || []) {
      const vals = filters[f] || [];
      if (!vals.length) continue;
      const first = this.choiceLabel(f, vals[0], snapshot);
      entries.push([f, FILTER_DEFS[f][1], FILTER_DEFS[f][0], vals.length > 1 ? `${first} +${vals.length - 1}` : first]);
    }
    if (mode === "tasks" && this.state.filters.cycle) entries.push(["cycle", "repeat", "Cycle", formatFrequency(this.state.filters.cycle)]);
    const box = this.filterChips;
    const chips = new Map([...box.children].filter(n => n.dataset.field).map(n => [n.dataset.field, n]));
    let index = 0;
    for (const [f, icon, name, val] of entries) {
      let c = chips.get(f);
      if (!c || c.dataset.name !== name) {
        c?.remove();
        c = kit.filterChip(box, {
          icon,
          field: t(name),
          value: val,
          onOpen: FILTERS[mode]?.includes(f) ? a => this.openFilters(a, f) : null,
          onRemove: () => {
            if (f === "scope") this.state.filters.assignee = "";
            else if (f === "cycle") this.state.filters.cycle = "";
            else this.setFilter(f, []);
            this.renderData();
            (this.filterChips.querySelector("button") || this.filterButton).focus();
          },
        });
        c.dataset.field = f;
        c.dataset.name = name;
      }
      chips.delete(f);
      const text = c.querySelector(".orbit-ui-filter-chip-value");
      if (text && text.textContent !== val) text.textContent = val;
      if (box.children[index] !== c) box.insertBefore(c, box.children[index] || null);
      index++;
    }
    for (const c of chips.values()) c.remove();
    this.clearChips ||= kit.button(box, { label: t("Clear"), variant: "quiet", size: "small", onClick: () => this.clearFilters() });
    if (box.lastChild !== this.clearChips) box.appendChild(this.clearChips);
    this.clearChips.hidden = box.hidden = !entries.length;
  },

  choiceLabel(f, v, snap) {
    if (f === "status" || f === "priority") return t(titleCase(v));
    if (f === "assignees") return v === "@unassigned" ? t("Unassigned") : snap?.members?.find(m => m.id === v)?.values?.label || `@${v}`;
    if (f === "due") return t(DUE.find(([id]) => id === v)?.[1] || v);
    if (f === "kind") return t(POST_KINDS.find(([id]) => id === v)?.[1] || v);
    if (f === "here") return this.plugin.lastNote ? baseName(this.plugin.lastNote) : t("This note");
    return friendly(v);
  },

  clearFilters() {
    if (this.state.filters.assignee === "@unassigned" || this.state.filters.assignee === INVOLVED) this.state.filters.assignee = "";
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
        const doc = panel.ownerDocument;
        const turned = next !== page;
        const focused = !turned && panel.contains(doc.activeElement)
          ? doc.activeElement.closest?.("[data-key]")?.dataset.key
          : turned ? page && `${page}` : null;
        page = next;
        panel.replaceChildren();
        if (page) {
          const isGroup = page === "group";
          const addRow = (sec, key, opts) => { const n = kit.popRow(sec, opts); n.dataset.key = key; return n; };
          addRow(kit.popSection(panel), "back", { label: t(isGroup ? "Group by" : "Sort"), icon: "chevron-left", onClick: () => draw(null) });
          const list = kit.popSection(panel);
          const cur = isGroup ? this.state.groupBy : this.opt("sort", mode);
          for (const [id, label] of (isGroup ? GROUPS : SORTS[mode] || [])) {
            addRow(list, `${page}:${id}`, {
              label: t(label),
              checked: cur === id,
              onClick: () => {
                this.setOpt(isGroup ? "groupBy" : "sort", id, isGroup ? "tasks" : mode);
                this.renderData();
                draw(null);
              },
            });
          }
        } else {
          this.buildDisplay(panel, mode, draw);
        }
        const target = focused
          ? [...panel.querySelectorAll("[data-key]")].find(n => n.dataset.key === focused)
          : turned ? panel.querySelector("button.orbit-ui-pop-row") : null;
        target?.focus({ preventScroll: true });
      };
      draw(null);
    }, { placement: "bottom-end", width: 284 });
  },

  buildDisplay(panel, mode, redraw) {
    const row = (sec, key, opts) => { const n = kit.popRow(sec, opts); n.dataset.key = key; return n; };
    const opener = (sec, key, label, val) => {
      const n = row(sec, key, { label: t(label), hint: val, onClick: () => redraw(key) });
      n.setAttribute("aria-haspopup", "true");
      addChevron(n);
    };
    const seg = (sec, key, label, value, options, onChange, extra = {}) => kit.segmented(row(sec, key, { label: t(label) }).control, { label: t(label), value, options, onChange, ...extra });
    const tasks = mode === "tasks";
    const layout = this.layout;
    const top = kit.popSection(panel);
    if (tasks) {
      const sw = seg(top, "layout", "Layout", layout, LAYOUTS.map(([id, label, icon]) => ({ id, label: t(label), icon })), id => { this.setLayout(id); redraw(); }, { iconsOnly: true });
      for (const opt of sw.el.children) opt.dataset.layout = opt.dataset.id;
      if (layout === "list" || layout === "board") opener(top, "group", "Group by", t(GROUPS.find(([id]) => id === this.state.groupBy)?.[1] || "Status"));
    }
    const sorts = SORTS[mode] || [];
    const cur = this.opt("sort", mode);
    if (sorts.length > 1 && !(tasks && layout === "whiteboard")) {
      opener(top, "sort", "Sort", t(sorts.find(([id]) => id === cur)?.[1] || sorts[0][1]));
      if (tasks && cur !== "rank") {
        seg(top, "direction", "Order", this.direction(), [{ id: "asc", label: t("Ascending") }, { id: "desc", label: t("Descending") }], id => { this.setOpt("dir", id, "tasks"); this.renderData(); });
      }
    }
    if (!top.childElementCount) top.remove();
    if (tasks && layout !== "whiteboard") {
      const sec = kit.popSection(panel, t("Fields"));
      const shown = this.opt("fields", "tasks");
      const allIds = FIELDS.map(([id]) => id);
      const order = layout === "table" ? [...shown, ...allIds.filter(id => !shown.includes(id))] : allIds;
      order.forEach((id, idx) => {
        const [, label, icon] = FIELDS.find(([k]) => k === id);
        const on = shown.includes(id);
        const line = row(sec, `field:${id}`, { label: t(label), icon });
        if (layout === "table" && on && idx > 0) {
          kit.iconButton(line.control, {
            icon: "arrow-up",
            label: t("Move up"),
            size: "small",
            onClick: e => {
              e.stopPropagation();
              const next = [...shown];
              next.splice(idx, 1);
              next.splice(idx - 1, 0, id);
              this.setOpt("fields", next, "tasks");
              this.renderData();
              redraw();
            },
          }).dataset.key = `up:${id}`;
        }
        kit.switchControl(line.control, {
          value: on,
          label: t(label),
          onChange: v => {
            const prev = this.opt("fields", "tasks");
            this.setOpt("fields", v ? [...prev, id] : prev.filter(i => i !== id), "tasks");
            this.renderData();
            if (layout === "table") redraw();
          },
        });
      });
    }
    const tail = kit.popSection(panel);
    if (!(tasks && layout === "whiteboard")) {
      seg(tail, "density", "Density", this.opt("density", mode), DENSITIES.map(([id, label]) => ({ id, label: t(label) })), id => { this.setOpt("density", id, mode); this.renderData(); });
    }
    if (tasks) {
      for (const [k, l] of [["showDone", "Show done"], ["showCanceled", "Show canceled"]]) {
        kit.switchControl(row(tail, k, { label: t(l) }).control, {
          value: this.opt(k, "tasks"),
          label: t(l),
          onChange: v => { this.setOpt(k, v, "tasks"); this.renderData(); },
        });
      }
    }
    if (mode === "posts") {
      seg(tail, "state", "Thread state", this.opt("state", "posts"), POST_STATES.map(([id, label]) => ({ id, label: t(label) })), id => { this.setOpt("state", id, "posts"); this.renderData(); });
    }
    if (!tail.childElementCount) tail.remove();
    if (this.plugin.teamEditable?.()) {
      const save = row(kit.popSection(panel), "team", {
        label: t("Save as team default"),
        icon: "users",
        onClick: () => {
          void this.plugin.run("Save as team default", () => kitLoading().runBusy(save, () => this.plugin.saveTeamPrefs(this.teamData())), null, this)
            .then(ok => { if (ok) this.showStatus(t("Saved as the team's default view."), "success"); });
        },
      });
      save.dataset.action = "save-team-default";
    }
  },

  teamData() {
    const kinds = this.filtersOf("posts").kind || [];
    const showCanceled = this.opt("showCanceled", "tasks");
    const dir = this.opt("dir", "tasks");
    return {
      layout: this.layout,
      groupBy: this.state.groupBy,
      sorts: Object.fromEntries(Object.keys(SORTS).map(tab => [tab, this.opt("sort", tab)])),
      ...(dir ? { directions: { tasks: dir } } : {}),
      fields: [...this.opt("fields", "tasks")],
      density: this.opt("density", "tasks"),
      showDone: this.opt("showDone", "tasks"),
      showCanceled,
      showSecondary: showCanceled,
      compactMentions: true,
      includeBroadcast: this.includeBroadcast,
      archivedOpen: !this.isFolded(ARCHIVED_GROUP, "decisions", true),
      postsKind: kinds.length === 1 ? kinds[0] : "all",
      postsStatus: this.opt("state", "posts"),
      projectRoot: this.plugin.prefs?.projectRoot,
    };
  },

  openFilters(anchor, field = null) {
    const mode = this.mode;
    kit.popover(anchor, panel => {
      const draw = which => {
        panel.replaceChildren();
        if (!which) {
          const filters = this.filtersOf(mode);
          const sec = kit.popSection(panel);
          for (const f of FILTERS[mode] || []) {
            const [label, icon] = FILTER_DEFS[f];
            const count = filters[f]?.length || 0;
            addChevron(kit.popRow(sec, { label: t(label), icon, hint: count ? String(count) : "", onClick: () => draw(f) }));
          }
          if (this.activeFilters(mode)) kit.popRow(kit.popSection(panel), { label: t("Clear filters"), icon: "x", onClick: () => { this.clearFilters(); draw(null); } });
        } else {
          const snap = this.plugin.snapshot();
          const selected = new Set(this.filtersOf(mode)[which] || []);
          const choices = this.filterChoices(mode, which, snap);
          if (!field) kit.popRow(kit.popSection(panel), { label: t(FILTER_DEFS[which][0]), icon: "chevron-left", onClick: () => draw(null) });
          const list = kit.popSection(panel);
          const rows = choices.map(c => {
            const row = kit.popRow(list, {
              label: c.label,
              icon: c.icon,
              hint: c.hint,
              checked: selected.has(c.id),
              onClick: () => {
                if (selected.has(c.id)) selected.delete(c.id);
                else selected.add(c.id);
                row.setAttribute("aria-pressed", String(selected.has(c.id)));
                this.setFilter(which, choices.map(i => i.id).filter(id => selected.has(id)), mode);
                this.renderData();
              },
            });
            row.dataset.search = c.label.toLocaleLowerCase();
            return row;
          });
          if (!choices.length) kit.el(list, "p", "orbit-board-pop-empty", t("Nothing to choose yet."));
          if (choices.length > 8) {
            const s = kit.search(panel, {
              placeholder: t("Search…"),
              onInput: text => {
                const q = text.trim().toLocaleLowerCase();
                for (const r of rows) r.hidden = Boolean(q) && !r.dataset.search.includes(q);
              },
            });
            s.el.classList.remove("mod-expand");
            s.el.classList.add("orbit-board-pop-search");
            panel.insertBefore(s.el, list);
          }
        }
        (panel.querySelector("input") || panel.querySelector("button"))?.focus({ preventScroll: true });
      };
      draw(field);
    }, { placement: field ? "bottom-start" : "bottom-end", width: 264 });
  },

  filterChoices(_mode, field, snapshot) {
    const doc = this.contentEl.ownerDocument;
    const tasks = snapshot.tasks.filter(item => !conflicted(item) && !MENTION_KINDS.includes(item.nativeKind));
    const locale = language() === "en" ? "en" : "zh-CN";
    const used = pick => [...new Set(tasks.flatMap(pick).filter(Boolean))].sort((a, b) => a.localeCompare(b, locale));
    if (field === "status") return [...STATUSES, "archived"].map(id => ({ id, label: t(titleCase(id)), icon: kit.statusIcon(scratch(doc), id) }));
    if (field === "priority") return [...PRIORITIES].reverse().map(id => ({ id, label: t(titleCase(id)), icon: kit.priorityIcon(scratch(doc), id) }));
    if (field === "assignees") {
      return [
        { id: "@unassigned", label: t("Unassigned"), icon: "user-x" },
        ...memberEntries(snapshot).map(([id]) => ({ id, label: this.choiceLabel("assignees", id, snapshot), icon: this.plugin.provider()?.renderPerson?.(scratch(doc), id) || "user" })),
      ];
    }
    if (field === "labels") return used(item => item.values.labels || []).map(id => ({ id, label: friendly(id), icon: "tag" }));
    if (field === "project") return used(item => [item.values.project]).map(id => ({ id, label: friendly(id), icon: "folder" }));
    if (field === "due") return DUE.map(([id, label]) => ({ id, label: t(label) }));
    if (field === "kind") return POST_KINDS.map(([id, label]) => ({ id, label: t(label) }));
    return field === "here" && this.plugin.lastNote ? [{ id: "here", label: t("This note: {name}", { name: this.choiceLabel("here", "here") }), icon: "file-text" }] : [];
  },

  setLayout(layout) { if (LAYOUTS.some(([id]) => id === layout)) { this.layout = layout; this.renderData(); } },
  setGroup(groupBy) { if (GROUPS.some(([id]) => id === groupBy)) { this.state.groupBy = groupBy; this.renderData(); } },
  sortFor(tab) { return tab === "tasks" ? this.state.sortBy : this.opt("sort", tab); },
  setSort(tab, key, dir) { if (SORTS[tab]?.some(([id]) => id === key)) { this.setOpt("sort", key, tab); if (dir) this.setOpt("dir", dir, "tasks"); this.renderData(); } },

  viewState() {
    const f = this.filtersOf("tasks");
    const one = l => (l || []).length === 1 ? l[0] : "";
    return {
      filters: {
        assignee: this.state.filters.assignee,
        status: one(f.status),
        priority: one(f.priority),
        label: one(f.labels),
        project: one(f.project),
        cycle: this.state.filters.cycle || "",
        query: this.state.filters.query,
      },
      groupBy: this.state.groupBy === "status" || this.state.groupBy === "assignee" ? this.state.groupBy : "status",
      sortBy: SHARED_SORTS.includes(this.state.sortBy) ? this.state.sortBy : "rank",
    };
  },

  applySavedView(id) {
    this.selectedViewId = id;
    const rec = this.plugin.snapshot().views.find(v => v.id === id);
    if (rec && !conflicted(rec)) {
      const v = rec.values;
      const f = v.filters || {};
      const split = s => String(s || "").split("\n").map(i => i.trim()).filter(Boolean);
      this.state.filters.assignee = typeof f.assignee === "string" ? f.assignee : "";
      this.state.filters.query = typeof f.query === "string" ? f.query : "";
      this.state.filters.cycle = typeof f.cycle === "string" ? f.cycle : "";
      const next = { status: split(f.status), priority: split(f.priority), labels: split(f.label), project: split(f.project) };
      this.setOpt("filters", Object.fromEntries(Object.entries(next).filter(([, l]) => l.length)), "tasks");
      if (v.groupBy === "status" || v.groupBy === "assignee") this.setOpt("groupBy", v.groupBy, "tasks");
      if (SHARED_SORTS.includes(v.sortBy)) this.setOpt("sort", v.sortBy, "tasks");
      this.searchControl.set(this.state.filters.query);
      if (this.mode !== "tasks") {
        this.selectTab("tasks", this.state.filters.assignee);
        return;
      }
    }
    this.renderData();
  },

  openSaveView() {
    const f = this.filtersOf("tasks"), view = this;
    const unshared = [...["status", "priority", "labels", "project"].filter(k => (f[k] || []).length > 1), ...["assignees", "due"].filter(k => (f[k] || []).length)].map(k => t(FILTER_DEFS[k][0]));
    new (require("./modals").SaveViewModal)(this.plugin, {
      state: this.viewState(),
      unshared,
      get selectedViewId() { return view.selectedViewId; },
      set selectedViewId(id) { view.selectedViewId = id; },
    }).open();
  },
  openBoardMenu(event) {
    const snap = this.plugin.snapshot();
    const exportable = (this.mode === "tasks" || this.mode === "mentions") && snap.available;
    const anchor = this.moreButton.classList.contains("is-folded") ? this.bar.el.querySelector(".orbit-ui-toolbar-more") || this.moreButton : this.moreButton;
    openMenu(this.plugin, [
      {
        title: "Refresh", icon: "refresh-cw",
        action: () => kitLoading().runBusy(anchor, async () => {
          await this.plugin.refreshNow();
          await this.plugin.liveProvider().workspace?.scan();
          this.renderData();
        }, { deadlineMs: REFRESH_DEADLINE_MS }),
      },
      { title: "Export visible items to Canvas", icon: "layout-dashboard", disabled: !exportable, action: () => this.exportCanvas() },
      { title: "Scan scope…", icon: "folder-search", disabled: !this.plugin.provider()?.workspace, action: () => new (require("./modals").ScopeModal)(this.plugin).open() },
      this.mode === "tasks" && { title: "Migrate personal tasks to database", icon: "database", disabled: !snap.canWrite, action: () => this.plugin.migrateTasksCommand?.(this) },
      "separator",
      ...snap.views.map(v => ({
        title: "Apply shared view", label: friendly(v.values.name) || t("Unnamed view"), icon: "bookmark",
        checked: v.id === this.selectedViewId, disabled: conflicted(v), action: () => this.applySavedView(v.id),
      })),
      { title: "Save current view…", icon: "bookmark-plus", disabled: !snap.canWrite, action: () => this.openSaveView() },
    ].filter(Boolean), event, anchor, this);
  },
};

module.exports = { viewOptions, TABS, NATURAL, FIELDS, teamPrefsFrom, projectRootOf };
