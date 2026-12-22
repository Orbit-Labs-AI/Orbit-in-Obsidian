"use strict";
const commentCopy = () => require("../../orbit-core/ui/comment-copy");
const { ItemView, Menu, Component, MarkdownRenderer, Keymap } = require("obsidian");
const kit = require("../../orbit-core/collab/ui-kit");
const { sanitizeRenderedDom, escapeHtmlOutsideCode } = require("../../orbit-core/markdown/safe-markdown");
const { displayName, activityText, reminderText, plainText, plainTitle } = require("../../orbit-collab-core/notifications");
const { MENTION_CATEGORIES, MENTION_REASONS, SECTION_INFO, todoSection, activitySection } = require("../../orbit-collab-core/notify-sections");
const { mentionSpans } = require("../../orbit-core/collab/markdown");
const { inStore } = require("../../orbit-collab-core/store-layout");
const { isPersonalTaskPath } = require("../../orbit-core/collab/task-note-format");
const { t, language } = require("../../orbit-core/runtime/i18n");
const { frameBatched } = require("../../orbit-collab-core/schedule");
const { PAGE, nextCount, sentinel } = require("../../orbit-core/ui/windowed-list");
const {
  VIEW, HOUR, DAY, SHARE_MIN, PANES, SETTINGS_URL, NEEDS, STEPS, FEED_STATUS,
  EPOCH_EVENTS, ERR, workspaceQuiet, node, glyph, memberList, basename, fileOf, platform, record, reviewUi, failText,
  dueText, safely, sameDeps, commentRef, attrs, activityRows, BoundedMap,
} = require("./common");
const { PROVIDED_KIND } = require("./providers");
const { ReplyBoxes } = require("./composer");
const NAME = "\u0001", PANE_MIN = 104, PANE_STEP = 24;

const loadState = () => require("../../orbit-core/ui/load-state");
const loading = () => require("../../orbit-core/ui/loading");
const keyed = () => require("../../orbit-core/ui/keyed-list");
const snapshots = () => require("../../orbit-core/storage/view-snapshot");
const agentTags = () => require("../../orbit-core/collab/agent-tags");
const ids = () => require("../../orbit-core/collab/identities");
const docState = () => require("../../orbit-core/collab/document-state");
const revState = () => require("../../orbit-core/collab/review-state");
const controls = () => require("../../orbit-core/ui/controls");
const WAITS = Object.freeze({ onSlow: () => {} });
const visit = open => (...args) => loading().runBusy(null, () => open(...args));

const IDENTITY_ERROR = "Enable matching Orbit Identity and resolve its diagnostics to read notifications.";
const HELD = {
  task: ["This task cannot be read on this device.", "A newer Orbit build changed this task. Update Orbit to show it."],
  decision: ["This decision cannot be read on this device. A maintainer can find it in Rebuild caches and clean up.", "A newer Orbit build changed this decision. Update Orbit to show it."],
};
const heldText = (k, h) => t((HELD[k] || HELD.task)[h === "newer" ? 1 : 0]);
const PANE_LABELS = {
  ...Object.fromEntries(Object.entries(SECTION_INFO).map(([id, i]) => [id, [i.label, i.tone, i.describe]])),
  read: ["Read", "", "Activity you read or archived, newest first."],
  archived: ["Archived", "", "To-dos you archived and to-dos that settled elsewhere, kept for 30 days."],
};
const ACT_CHIPS = {
  comment: ["Comment", "pink"], edit: ["Changed", "yellow"], summary: ["Changed", "yellow"], assignment: ["Assigned", "blue"],
  task: ["Completed", "green"], decision: ["Decision", "purple"], agent: ["Agent", "accent"], release: ["Update", "accent"], notice: ["Notice", "gray"],
};
const activityMarks = (plugin, actor, row) => {
  const rows = activityRows(row);
  return { archive: () => plugin.markActivity(rows, true, actor), unread: () => plugin.markActivity(rows, false, actor) };
};
const isMentionRow = r => MENTION_CATEGORIES.includes(r.category) || MENTION_REASONS.includes(r.reason);
const actChip = r => (isMentionRow(r) ? (r.reason === "decision-request" ? ["Request", "cyan"] : ["Mention", "cyan"]) : ACT_CHIPS[r.kind] || ["Notice", "gray"]);
const actKind = r => (
  r.kind === PROVIDED_KIND ? PROVIDED_KIND
    : r.kind === "message" ? "message"
      : isMentionRow(r) ? (r.reason === "decision-request" ? "request" : "mention")
        : r.kind === "summary" ? "edit" : Object.hasOwn(ACT_CHIPS, r.kind) ? r.kind : "notice"
);
const PROV_CHIPS = { "review-request": ["Review requested", "accent"], "pull-request": ["Pull request", "purple"] };
const provChip = r => PROV_CHIPS[r.category] || ["Update", "accent"];
const EMPTY_FACTS = Object.freeze({ target: null, item: "", note: "", section: "", title: "", sender: "", outcome: "", archived: false, review: null, context: Object.freeze([]) });
const QUIET_HOURS = { mac: "Focus modes hide banners while they are on.", windows: "Do not disturb hides banners while it is on.", other: "" };
const BANNER_STATUS = {
  confirmed: ["bell", "Banners confirmed", "ok"], untested: ["bell", "Banners not tested yet", "warning"], pending: ["bell", "Banner test sent", "warning"],
  missed: ["bell-off", "Banners not appearing", "warning"], off: ["bell-off", "Banners off", ""], default: ["bell-off", "System notifications off", "warning"],
  denied: ["bell-off", "System notifications blocked", "warning"], unsupported: ["bell-off", "No system notifications on this device", ""], unavailable: ["bell-off", "Banners unavailable", "warning"],
};
const TODO = {
  expired: ["Vote", "red", 0], deadline: ["Task", "orange", 1], "page-revise": ["Changes requested", "orange", 2],
  "page-review": ["Pending review", "accent", 2], "page-rereview": ["Revised", "blue", 2], "document-review": ["Page review", "green", 2],
  vote: ["Vote", "purple", 3], "decision-request-candidate": ["Mention", "cyan", 4], "comment-mention": ["Comment", "pink", 5],
  "mention-candidate": ["Mention", "cyan", 5], draft: ["Vote", "purple", 6], assignment: ["Task", "blue", 7],
  "sync-conflict": ["Sync conflict", "red", 0], "release-update": ["Update", "accent", 0],
};
const ENDED = {
  completed: ["Completed", "green"], submitted: ["Submitted for acceptance", "purple"],
  ended: ["Ended", "gray"], unassigned: ["No longer assigned", "gray"], removed: ["Removed", "gray"],
};
const REVIEW_NOW = {
  pending: "Waiting for review in round {n}", "changes-requested": "Changes were requested in round {n}",
  revised: "Revised in round {n}, waiting for re-review", approved: "Approved in round {n}",
};
const REVIEW_ACTIONS = { revised: "revised", approved: "approve", "changes-requested": "request-changes", pending: "reopen" };
const INTERACTIVE = "a, button, input, textarea, select, .orbit-mention, .orbit-person, .orbit-notify-composer, [contenteditable]";
const KEPT_ATTRS = new Set(["data-key", "style"]);

const selectedIn = el => safely(() => {
  const s = el.ownerDocument.getSelection?.();
  return Boolean(s && !s.isCollapsed && String(s).trim() && (el.contains(s.anchorNode) || el.contains(s.focusNode)));
}, false);
const selectionText = el => safely(() => String(el.ownerDocument.getSelection?.() || ""), "");
const reduced = el => Boolean(el.ownerDocument.defaultView?.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
const str = (v, max) => (typeof v === "string" ? v.slice(0, max) : "");
const todoKind = r => TODO[r.category] || (r.kind === "decision" ? TODO.vote : r.kind === "page" ? TODO["page-review"] : r.kind === "document" ? TODO["comment-mention"] : TODO.assignment);
const overdue = r => r.reason === "Overdue" || r.category === "expired";
const urgency = (a, b) => Number(overdue(b)) - Number(overdue(a)) || todoKind(a)[2] - todoKind(b)[2] || String(a.due || "9").localeCompare(String(b.due || "9")) || String(a.title).localeCompare(String(b.title));
const sameItems = (a, b) => Array.isArray(a) && a.length === b.length && a.every((x, i) => x.key === b[i].key && x.sig === b[i].sig);
const qs = (el, s) => el?.querySelector(s), qsa = (el, s) => [...(el?.querySelectorAll(s) || [])];
const hasCls = (el, c) => Boolean(el?.classList.contains(c)), rectOf = el => el.getBoundingClientRect();
const onEl = (el, ev, fn, o) => el.addEventListener(ev, fn, o), sa = (el, k, v) => el?.setAttribute(k, String(v));
const rowsOf = root => qsa(root, ".orbit-notify-row");
const visRows = root => rowsOf(root).filter(i => !hasCls(i, "is-leaving") && i.getClientRects().length);
const statusItem = (parent, icon, label, cls = "", title = "") => {
  const el = node(parent, "span", undefined, `orbit-notify-status-item${cls ? ` ${cls}` : ""}`);
  glyph(el, icon);
  node(el, "span", label);
  if (title) el.title = title;
  return el;
};
const menuToggle = (read, archive, unread) => (read ? ["Mark as unread", "circle-dot", () => unread({}), "unread"] : ["Archive", "archive", () => archive({}), "archive"]);
const chip = (parent, text, tone, cls = "", size) => {
  const el = controls().chip(parent, { text, tone: tone || "gray", ...(size ? { size } : {}) });
  if (cls) el.classList.add(...cls.split(" "));
  return el;
};
const btn = (parent, label, onClick, { variant = "", action = "", text = "" } = {}) => {
  const el = kit.button(parent, { label: label ? t(label) : "", size: "small", variant, onClick: e => { e.stopPropagation(); onClick(e); } });
  if (!label) el.classList.remove("mod-icon");
  if (action) el.dataset.action = action;
  if (text) { el.textContent = text; el.title = text; }
  return el;
};
const iconBtn = (parent, icon, label, onClick, { size, cls = "", fold = "", action = "" } = {}) => {
  const el = kit.iconButton(parent, { icon, label: t(label), size, onClick: e => { e.stopPropagation(); onClick(e); } });
  if (cls) el.classList.add(...cls.split(" "));
  if (fold) el.dataset.fold = fold;
  if (action) el.dataset.action = action;
  return el;
};
function glueTail(meta, group = [...meta.children].find(c => c.classList.contains("orbit-ui-agent-tags"))) {
  const last = group?.lastElementChild;
  if (!last) return;
  let tm = group.nextElementSibling;
  while (tm?.hidden) tm = tm.nextElementSibling;
  if (!tm?.classList.contains("orbit-notify-time")) return;
  const glue = node(group, "span", undefined, "orbit-notify-glue");
  glue.append(last, tm);
  if (tm.title) { sa(tm, "aria-label", tm.title); tm.removeAttribute("title"); }
}
function phrase(parent, text, name) {
  String(text).split(NAME).forEach((p, i) => {
    if (i) node(parent, "strong", name, "orbit-notify-actor");
    if (p) parent.appendChild(parent.ownerDocument.createTextNode(p));
  });
}
function storedRowModel(v) {
  if (!v || typeof v !== "object" || typeof v.id !== "string" || !v.id || v.id.length > 128) return null;
  return {
    id: v.id, kind: str(v.kind, 32), section: str(v.section, 32), read: v.read === true, todo: v.todo === true,
    chip: str(v.chip, 80), tone: str(v.tone, 24), title: str(v.title, 300), phrase: str(v.phrase, 300),
    at: Number.isSafeInteger(v.at) && v.at > 0 ? v.at : 0,
  };
}
function storedInboxModel(v) {
  if (!v || typeof v !== "object" || !Array.isArray(v.panes)) return null;
  return {
    tab: v.tab === "todo" ? "todo" : "activity",
    unread: Number.isSafeInteger(v.unread) ? v.unread : 0,
    todoUnread: Number.isSafeInteger(v.todoUnread) ? v.todoUnread : 0,
    panes: v.panes.filter(p => p && typeof p.id === "string").map(p => ({
      id: p.id, open: p.open !== false, count: Number.isSafeInteger(p.count) && p.count >= 0 ? p.count : 0,
      rows: (Array.isArray(p.rows) ? p.rows : []).map(storedRowModel).filter(Boolean).slice(0, 12),
    })),
  };
}

class ReminderView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    Object.assign(this, {
      plugin, alive: false, reading: null, shell: null, viewError: "", viewNote: "",
      uid: `orbit-notify-${Math.random().toString(36).slice(2, 8)}`,
      excerpts: new Map(), byRow: new Map(), bodies: new WeakMap(), sized: new WeakMap(), texts: new BoundedMap(40),
      expanded: new Set(), records: new WeakMap(), banners: new Map(), loads: null, sizes: null, openedAt: 0, hasLive: false,
      startShown: "", startSkeleton: null, startProgress: null, snapshotStore: null, relabelNeeded: false,
      panes: new Map(), tabBoxes: new Map(), slots: new WeakMap(), measuring: new Set(),
      renders: { running: 0, waiting: [] }, scrolled: 0, gripping: false, stalled: 0,
      timers: new Set(), docCleanups: new Set(), rowErrors: new Map(), running: new Map(), replies: new ReplyBoxes(this),
    });
  }
  getViewType() { return VIEW; }
  getDisplayText() { return t("Orbit notifications"); }
  getIcon() { return "bell"; }
  defer(fn, ms) { const id = setTimeout(() => { this.timers.delete(id); if (this.alive) fn(); }, ms); this.timers.add(id); return id; }
  async onOpen() {
    require("../../orbit-core/runtime/visibility").rebuildWhenMoved(this);
    this.alive = true;
    this.openedAt = Date.now();
    this.contentEl.classList.add("orbit-notify-inbox");
    this.measureFrame = frameBatched(() => this.measureAll(), () => this.contentEl.ownerDocument?.defaultView);
    if (typeof ResizeObserver === "function") {
      this.observer = new ResizeObserver(es => { for (const e of es) this.measure(this.bodies.get(e.target)); });
      this.sizes = new ResizeObserver(es => { for (const e of es) this.sized.get(e.target)?.(); });
    }
    const ws = this.app.workspace;
    for (const n of [...EPOCH_EVENTS.filter(n => n !== "orbit-language:changed"), "orbit-notify:changed"]) {
      this.registerEvent(ws.on(n, d => { if (n === "orbit-workspace:changed" && workspaceQuiet(d)) return; this.queue(); }));
    }
    const shown = () => { if (this.redrawWhenShown && this.visible()) this.queue(); };
    for (const n of ["layout-change", "active-leaf-change", "resize"]) this.registerEvent(ws.on(n, shown));
    if (this.contentEl.ownerDocument) this.registerDomEvent(this.contentEl.ownerDocument, "visibilitychange", shown);
    this.registerEvent(ws.on("orbit-language:changed", () => { this.relabelNeeded = true; this.queue(); }));
    this.opening = true;
    void this.render();
  }
  visible() {
    const el = this.contentEl;
    return safely(() => el.isConnected !== false && (typeof el.isShown !== "function" || el.isShown()) && el.ownerDocument?.hidden !== true, true);
  }
  queue(delay = 60) {
    if (!this.alive) return;
    if (!this.visible()) { this.redrawWhenShown = true; clearTimeout(this.timer); this.timer = null; this.sleep(); return; }
    this.redrawWhenShown = false;
    if (this.timer) return;
    this.timer = setTimeout(() => { this.timer = null; const w = this.busy(); if (w > 0) this.queue(w); else void this.render(); }, delay);
  }
  busy() { const idle = Date.now() - this.scrolled; return (this.gripping || this.pressing) && idle < 10000 ? 400 : Math.max(0, 400 - idle); }
  render(immediate = false) {
    if (!this.alive) return Promise.resolve();
    this.openedAt ||= Date.now();
    if (this.relabelNeeded) { this.relabelNeeded = false; if (this.shell) this.relabel(); }
    if (this.opening) { this.opening = false; this.paintStart(this.ensureShell()); }
    if (!this.visible()) { this.redrawWhenShown = true; return Promise.resolve(); }
    return this.update(immediate);
  }
  ensureShell() { return this.shell?.list.isConnected ? this.shell : (this.shell = this.build()); }
  relabel() {
    const { list, status } = this.shell;
    status.parentNode.remove();
    this.banners.clear();
    this.shell = this.build(list);
    list.dataset.tab = "";
    for (const { box, panes } of this.tabBoxes.values()) {
      for (const divider of qsa(box, '[data-action="divider"]')) sa(divider, "aria-label", t("Drag to resize the sections"));
      for (const { header } of panes.values()) header.relabel();
    }
  }
  leaveFormer(actor = safely(() => this.plugin.actorNow()) || null) { if (this.actor && actor !== this.actor) this.resetShell(); }
  resetShell() {
    this.shell?.bar?.destroy?.();
    this.contentEl.replaceChildren();
    this.shell = null;
    this.forget();
    this.hasLive = false;
    this.actor = undefined;
    this.endStart();
    this.banners.clear();
    this.startShown = "";
  }
  snapshotFor(actor) {
    if (!actor || typeof this.app?.saveLocalStorage !== "function" || typeof this.app?.loadLocalStorage !== "function") return null;
    if (this.snapshotStore?.actor !== actor) {
      this.snapshotStore?.store.dispose();
      this.snapshotStore = {
        actor,
        store: snapshots().viewSnapshot(this.app, { plugin: this.plugin.manifest?.id || "orbit-notify", view: "inbox", account: actor, version: 1 }),
      };
    }
    return this.snapshotStore.store;
  }
  paintStart(shell) {
    const actor = safely(() => this.plugin.provider()?.getActor?.() || "", "");
    const stored = this.startShown === "stored" ? null : storedInboxModel(this.snapshotFor(actor)?.read()?.model);
    if (stored) {
      const list = shell.list, tab = stored.tab;
      this.endStart();
      this.resetPanes();
      list.replaceChildren();
      this.startShown = "stored";
      this.actor = actor;
      const box = this.buildPanes(list, tab);
      this.tabBoxes.set(tab, { box, panes: this.panes });
      this.box = box;
      list.dataset.tab = tab;
      this.syncTabs(shell, tab, stored.unread, stored.todoUnread);
      let opened = 0;
      for (const e of stored.panes) {
        const pane = this.panes.get(e.id);
        if (!pane) continue;
        const open = e.open && e.rows.length > 0;
        this.paneState(pane, Math.max(e.count, e.rows.length), open);
        if (!open) continue;
        opened++;
        pane.keyed ||= this.rowList(pane);
        void pane.keyed.set(e.rows.map(r => ({ id: r.id, key: `stored:${r.id}`, sig: "stored", stored: r })));
      }
      box.classList.toggle("is-collapsed", !opened);
      this.inert(box);
      this.startProgress = loading().progressLine(list, { label: t("Loading…") });
      return;
    }
    if (this.startShown) return;
    this.startShown = "skeleton";
    this.startSkeleton = loading().skeleton(shell.list, { shape: "cards", count: 4 });
  }
  storedRow(s) {
    const { item, main } = this.row(s.id, `is-card is-snapshot ${s.read ? "is-read" : "is-unread"}${s.todo ? " is-todo" : ""}`, s.section);
    item.dataset.kind = s.kind;
    item.tabIndex = -1;
    attrs(item, { role: null, "aria-hidden": "true" });
    const top = node(main, "div", undefined, "orbit-notify-card-top");
    if (s.chip) chip(top, s.chip, s.tone, "orbit-notify-kind");
    node(top, "span", s.title, "orbit-notify-card-title");
    const meta = node(main, "div", undefined, "orbit-ui-meta orbit-notify-meta");
    if (s.phrase) node(meta, "span", s.phrase, "orbit-notify-phrase");
    if (s.at) this.time(meta, s.at);
    return item;
  }
  endStart() { this.startSkeleton?.remove(); this.startSkeleton = null; this.startProgress?.done(); this.startProgress = null; }
  starting(err) {
    const en = this.app?.plugins?.enabledPlugins;
    if (this.hasLive || Date.now() - this.openedAt >= 60000 || (typeof en?.has === "function" && !en.has("orbit-identity"))) return false;
    return !err || err.notReady === true || err.code === loadState().LOAD_TIMEOUT_CODE || !safely(() => this.plugin.provider());
  }
  waitForIdentity() { clearTimeout(this.retryTimer); this.retryTimer = setTimeout(() => this.queue(), 1500); }
  canKeep(actor) {
    return Boolean(actor && actor === this.actor && this.shell?.list.isConnected && this.data) && !(this.stalled && Date.now() - this.stalled > 30000);
  }
  async update(immediate) {
    const api = safely(() => this.plugin.provider()), actor = safely(() => api?.getActor() || null);
    const ready = safely(() => this.plugin.current(actor, api), false);
    if (!ready && this.canKeep(actor)) return this.stall();
    this.leaveFormer(actor);
    if (immediate && ready && this.data?.api === api && this.data.actor === actor && !this.data.error) this.paint(this.data, true, { record: false });
    if (this.reading && this.reading.actor === actor && this.reading.api === api) {
      this.reading.again = true;
      return this.reading.done;
    }
    const read = this.reading = { actor, api };
    read.done = this.refresh(read, immediate);
    try { await read.done; }
    finally {
      if (this.reading === read) {
        this.reading = null;
        if (read.again) this.queue(0);
      }
    }
  }
  async refresh(read, immediate) {
    this.loads ||= loadState().createLoadState();
    const loaded = await this.loads.request(() => this.plugin.snapshot(), { quiet: true });
    if (read !== this.reading) return;
    let rows = [], error = "", actor, api;
    if (loaded.phase === "error" || !loaded.value) {
      const failure = loaded.error;
      if (failure?.message && !failure.notReady && failure.code !== loadState().LOAD_TIMEOUT_CODE) {
        error = failure.message;
        if (read.actor && read.actor === this.actor && this.plugin.sameIdentity(read.actor, read.api) && this.shell?.list.isConnected && (this.data || this.startShown === "stored")) {
          this.endStart();
          return this.renderStatus(this.shell, { error });
        }
      } else {
        if (this.canKeep(safely(() => this.plugin.provider()?.getActor()))) return this.stall();
        if (this.starting(failure)) { this.paintStart(this.ensureShell()); return this.waitForIdentity(); }
        error = IDENTITY_ERROR;
      }
    } else {
      ({ rows, actor, api } = loaded.value);
      if (!this.plugin.sameIdentity(actor, api)) return this.queue();
      await this.plugin.warmCommentThreads(this.plugin.activityEntries(actor, api, rows));
      if (read !== this.reading) return;
      if (!this.plugin.sameIdentity(actor, api)) return this.queue();
    }
    this.leaveFormer(actor);
    this.actor = actor;
    this.stalled = 0;
    clearTimeout(this.retryTimer);
    if (!error) this.hasLive = true;
    this.paint({ rows, actor, api, error }, immediate);
  }
  paint({ rows, actor, api, error }, immediate, listOptions) {
    const shell = this.ensureShell(), p = this.plugin, now = Date.now(), d = new Date(now);
    const dayStamp = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`, rev = p.markRevision || 0;
    const activity = error ? [] : p.activityEntries(actor, api, rows, listOptions);
    const lists = error ? { open: [], archived: [] } : p.todoList(rows, api, actor, now, listOptions);
    const seen = error ? new Map() : p.arrivals(actor, lists.open, listOptions);
    const tmDeps = [lists, seen, actor, rev];
    let tm = !error && this.todoViewMemo && sameDeps(this.todoViewMemo.deps, tmDeps) ? this.todoViewMemo : null;
    if (!tm) {
      const late = r => !r.ended && overdue(r);
      const todo = error ? [] : lists.open.map(r => ({ ...r, at: seen.get(r.id) })).sort((a, b) => Number(late(b)) - Number(late(a)) || b.at - a.at || urgency(a, b));
      tm = { deps: tmDeps, todo, todoUnread: error ? 0 : todo.filter(r => !p.todoRead(r.id, actor)).length };
      if (!error) this.todoViewMemo = tm;
    }
    let um = !error && this.activityUnreadMemo?.activity === activity ? this.activityUnreadMemo : null;
    if (!um) {
      um = { activity, unread: error ? 0 : activity.filter(r => !r.read).length };
      if (!error) this.activityUnreadMemo = um;
    }
    const data = {
      actor, api, rows, error, activity, todo: tm.todo, archived: lists.archived, tab: p.tab(), epoch: p.epoch,
      rev, now, dayStamp, unread: um.unread, todoUnread: tm.todoUnread, roster: memberList(api),
      failed: error ? 0 : p.failures(actor),
    };
    this.renderHeader(shell, data);
    this.renderStatus(shell, data);
    if (!immediate && this.busy() > 0) this.queue(this.busy());
    else this.renderList(shell, data);
    if (error) return;
    if (!immediate) return p.publishSections(actor, data.todo, activity, api);
    this.defer(() => { if (this.data === data && p.sameIdentity(actor, api)) p.publishSections(actor, data.todo, activity, api); }, 0);
  }
  sleep() { clearInterval(this.clock); this.clock = null; }
  stall() {
    this.stalled ||= Date.now();
    this.waitForIdentity();
    const st = this.shell?.status;
    if (!st || Date.now() - this.stalled < 4000 || qs(st, ".is-stalled")) return;
    statusItem(st, "loader", t("Waiting for Orbit Identity. The list updates when it is ready."), "is-warning is-stalled");
    st.hidden = false;
  }
  select(id) { if (this.plugin.tab() !== id) { this.plugin.setTab(id); void this.render(true); } }
  build(list) {
    this.shell?.bar?.destroy?.();
    const root = this.contentEl;
    if (!list) root.replaceChildren();
    const header = node(root, "div", undefined, "orbit-notify-header"), bar = kit.toolbar(header);
    const tabs = kit.segmented(bar.start, {
      label: t("Notifications"), value: this.plugin.tab(),
      onChange: id => this.select(id),
      options: [{ id: "activity", label: t("Activity"), count: "" }, { id: "todo", label: t("To-do"), count: "" }],
    });
    tabs.el.classList.add("orbit-notify-tabs");
    for (const el of qsa(tabs.el, ":scope > button")) {
      el.dataset.tab = el.dataset.id;
      el.id = `${this.uid}-tab-${el.dataset.id}`;
      sa(el, "aria-controls", `${this.uid}-list`);
    }
    const act = (ic, label, fn, fold, cls = "") => iconBtn(bar.end, ic, label, e => this.act(e.currentTarget, fn), { fold, cls });
    const readAll = act("check-check", "Mark all as read", () => (this.plugin.tab() === "todo" ? this.plugin.markAllTodosRead(this.actor) : this.plugin.markAllRead(this.actor)), "4");
    const refresh = act("refresh-cw", "Refresh", () => this.plugin.refresh({ force: true }), "3", "orbit-notify-refresh");
    act("megaphone", "Team activity", () => this.plugin.openBulletin({ focus: true }), "2", "orbit-notify-bulletin-button");
    act("settings", "Notification settings", () => this.plugin.openSettings(), "1");
    const status = node(header, "div", undefined, "orbit-notify-status"), attention = node(header, "div", undefined, "orbit-notify-attention");
    if (list) root.insertBefore(header, list);
    else {
      list = node(root, "div", undefined, "orbit-notify-list");
      list.id = `${this.uid}-list`;
      list.tabIndex = -1;
      sa(list, "role", "region");
      this.wire(list);
    }
    bar.fit();
    return { bar, readAll, refresh, tabs, status, attention, list };
  }
  trackDocUp(doc, onDone) {
    const off = () => { this.docCleanups.delete(off); doc.removeEventListener("pointerup", up, true); doc.removeEventListener("pointercancel", up, true); };
    const up = () => { off(); onDone(); };
    this.docCleanups.add(off);
    doc.addEventListener("pointerup", up, true);
    doc.addEventListener("pointercancel", up, true);
  }
  wire(list) {
    const src = el => el.closest?.(".orbit-notify-row")?.dataset.source || "";
    const linkOf = e => e.target.closest?.("a.internal-link"), linkHref = el => el.dataset.href || el.getAttribute("href") || "";
    const moved = () => { this.scrolled = Date.now(); }, on = (ev, fn, o) => list.addEventListener(ev, fn, o);
    const release = () => { if (this.gripping) { this.gripping = false; moved(); } };
    for (const n of ["wheel", "scroll", "touchmove"]) on(n, moved, { capture: true, passive: true });
    on("touchstart", () => { this.gripping = true; moved(); }, { passive: true });
    for (const n of ["touchend", "touchcancel"]) on(n, release, { passive: true });
    on("mousedown", e => { if (e.button === 1 && e.target.closest?.(".orbit-notify-row")) e.preventDefault(); });
    on("pointerdown", () => {
      this.pressSelection = selectionText(list);
      this.pressing = true;
      moved();
      this.trackDocUp(list.ownerDocument, () => { this.defer(() => { this.pressing = false; }, 0); });
    }, { capture: true });
    on("pointerdown", e => {
      const box = e.target;
      if (typeof box?.matches !== "function" || !box.matches(".orbit-ui-pane-body, .orbit-notify-list") || e.offsetX < box.clientWidth) return;
      this.gripping = true;
      moved();
      this.trackDocUp(list.ownerDocument, release);
    });
    on("click", e => {
      const link = linkOf(e);
      if (!link) return;
      e.preventDefault();
      e.stopPropagation();
      void this.app.workspace.openLinkText(linkHref(link), src(link), Keymap?.isModEvent?.(e) || false);
    });
    on("mouseover", e => {
      const link = linkOf(e);
      if (link) this.app.workspace.trigger("hover-link", { event: e, source: VIEW, hoverParent: this, targetEl: link, linktext: linkHref(link), sourcePath: src(link) });
    });
    on("keydown", e => {
      const row = e.target.closest?.(".orbit-notify-row");
      if (!row || e.target !== row || !["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
      const rows = visRows(list), idx = rows.indexOf(row);
      const next = e.key === "Home" ? rows[0] : e.key === "End" ? rows.at(-1) : rows[idx + (e.key === "ArrowDown" ? 1 : -1)];
      if (next) { e.preventDefault(); next.focus(); }
    });
  }
  syncTabs(shell, tab, unread, todoUnread) {
    shell.tabs.set(tab);
    shell.tabs.setCount("activity", unread || "");
    shell.tabs.setCount("todo", todoUnread || "");
  }
  renderHeader(shell, data) {
    if (!hasCls(shell.readAll, "is-pressed")) shell.readAll.disabled = !(data.tab === "todo" ? data.todoUnread : data.unread);
    const drawn = `${data.tab}\0${data.unread || ""}\0${data.todoUnread || ""}`;
    if (shell.headerDrawn === drawn) return;
    shell.headerDrawn = drawn;
    this.syncTabs(shell, data.tab, data.unread, data.todoUnread);
    sa(shell.list, "aria-labelledby", `${this.uid}-tab-${data.tab}`);
    shell.bar.fit();
  }
  renderStatus(shell, data) {
    const { status, attention } = shell, p = this.plugin, items = [];
    const add = (ic, txt, tone, title = "") => items.push([ic, t(txt), tone, title]);
    const st = p.bannerState(), [ic, txt, tone] = BANNER_STATUS[st] || BANNER_STATUS.unavailable;
    if (tone === "warning") add(ic, txt, tone);
    const feed = FEED_STATUS[p.feed?.status?.state] || FEED_STATUS.idle, accErr = p.account?.store?.lastError;
    if (accErr) {
      const reading = accErr.readingState || (data.error && data.error === accErr.message);
      add("cloud-off", reading ? "Orbit will try to read your marks again" : "Your read marks could not be saved for your other devices", "warning", t(String(accErr.message || accErr)));
    }
    if (p.feed?.status?.catchingUp) add("history", "Loading the last 30 days of activity…", "", p.feedDetails());
    else if (feed[1] !== "ok") add("git-branch", feed[0], feed[1], p.feedDetails());
    const drawn = JSON.stringify(items);
    if (shell.statusDrawn !== drawn || qs(status, ".is-stalled")) {
      shell.statusDrawn = drawn;
      status.replaceChildren();
      for (const [icon, label, tn, title] of items) statusItem(status, icon, label, tn ? `is-${tn}` : "", title);
      status.hidden = !status.childElementCount;
    }
    this.syncBanners(attention, this.notices(data, st));
  }
  syncBanners(box, notices) {
    const wanted = new Set();
    let prev = null;
    for (const notice of notices) {
      wanted.add(notice.key);
      const drawn = JSON.stringify([notice.tone, notice.lines, (notice.actions || []).map(([l, , p]) => [l, Boolean(p)]), Boolean(notice.dismiss)]);
      let entry = this.banners.get(notice.key);
      if (!entry || entry.drawn !== drawn || entry.el.parentNode !== box) {
        entry?.el.remove();
        entry = { drawn, notice, el: null };
        const actions = (notice.actions || []).map(([l, , p], i) => ({ label: t(l), variant: p ? "primary" : "", onClick: e => entry.notice.actions?.[i]?.[1]?.(e) }));
        const shown = controls().banner(box, {
          tone: notice.tone, text: notice.lines.filter(Boolean), actions, live: true,
          closeLabel: t("Dismiss"), onClose: notice.dismiss ? e => entry.notice.dismiss?.(e) : undefined,
        });
        shown.el.classList.add("orbit-notify-banner");
        shown.el.dataset.banner = notice.key;
        entry.el = shown.el;
        this.banners.set(notice.key, entry);
      }
      entry.notice = notice;
      const next = prev ? prev.el.nextSibling : box.firstChild;
      if (entry.el !== next) box.insertBefore(entry.el, next);
      prev = entry;
    }
    for (const [k, entry] of this.banners) if (!wanted.has(k)) { entry.el.remove(); this.banners.delete(k); }
  }
  notices(data, state) {
    if (data.error) return [{ key: data.error === IDENTITY_ERROR ? "identity" : "load", tone: "error", lines: [t(data.error)] }];
    const p = this.plugin, os = platform(), list = [];
    const act = (l, fn, primary = false) => [l, e => this.act(e.currentTarget, fn), primary];
    const sys = (primary = false) => (SETTINGS_URL[os] ? [act("Open System Settings", () => p.openSystemSettings(), primary)] : []);
    for (const [key, tone, text, clear] of [
      ["view-error", "error", this.viewError && t(this.viewError), () => { this.viewError = ""; }],
      ["view-note", "info", this.viewNote, () => { this.viewNote = ""; }],
      ["plugin-error", "error", p.lastError && p.lastError !== this.viewError && t(p.lastError), () => { p.lastError = ""; }],
    ]) if (text) list.push({ key, tone, lines: [text], dismiss: () => { clear(); this.queue(); } });
    const byState = {
      default: {
        tone: "info",
        lines: [t("System notifications are not on yet. Turn them on to get a banner when someone mentions or replies to you.")],
        actions: [act("Enable system notifications", () => p.permission(), true)],
      },
      denied: { tone: "warning", lines: [t("Obsidian is not allowed to send notifications."), t(STEPS[os])], actions: sys(true) },
      pending: { tone: "info", lines: [t("Test banner sent. Did you see it?")], actions: [act("I saw it", () => p.confirmBanner(true), true), act("I did not", () => p.confirmBanner(false))] },
      missed: { tone: "warning", lines: [t(STEPS[os]), QUIET_HOURS[os] && t(QUIET_HOURS[os])], actions: [...sys(true), act("Test again", () => p.sendTest())] },
      untested: { tone: "info", lines: [t(NEEDS[os]), t("Send a test banner once to check this device.")], actions: [act("Send test banner", () => p.sendTest(), true), ...sys()] },
    };
    if (byState[state]) list.push({ key: "banners", ...byState[state] });
    if (data.failed) {
      list.push({
        key: "failed", tone: "warning",
        lines: [t("{count} banners could not be sent. The notifications are still here.", { count: data.failed })],
        actions: [act("Retry", () => p.retry(), true)],
      });
    }
    if (p.feed?.status?.state === "unavailable") {
      list.push({
        key: "feed", tone: "warning",
        lines: [t("Git activity is unavailable. Reminders still arrive."), t(p.feed.status.reason)],
        actions: [act("Retry", () => p.refresh({ force: true }))],
      });
    }
    return list;
  }
  act(ctrl, fn) {
    this.viewError = "";
    return loading().runBusy(ctrl?.nodeType === 1 ? ctrl : null, fn, WAITS)
      .catch(e => { if (this.alive) { this.leaveFormer(); this.viewError = e?.message || ERR.unavailable; } })
      .finally(() => { if (this.alive) void this.render(true); });
  }
  rowAction(actor, api, error, fn, name = "") {
    const id = `${error.dataset.row || ""}\0${name}`;
    return e => {
      const ctrl = e?.currentTarget?.nodeType === 1 ? e.currentTarget : null;
      const run = this.running.get(id) || this.startAction(id, error, async () => {
        if (!this.plugin.sameIdentity(actor, api)) throw new Error(ERR.changed);
        const rev = this.plugin.markRevision || 0, res = await fn(ctrl, e?.type ? e : null);
        if (typeof res?.note === "string" && this.alive) this.viewNote = res.note;
        if ((this.plugin.markRevision || 0) === rev) this.plugin.changed();
        if (this.alive) void this.render(true);
      });
      return loading().runBusy(hasCls(ctrl, "orbit-notify-row") ? null : ctrl, () => run, WAITS);
    };
  }
  startAction(id, error, work) {
    let slow = false;
    this.sayOn(error, "");
    const run = loading().runBusy(null, work, { onSlow: () => { slow = true; this.sayOn(error, t("Still working…"), "info"); } })
      .then(() => { if (slow) this.sayOn(error, ""); }, e => this.sayOn(error, failText(e)))
      .finally(() => { this.running.delete(id); });
    this.running.set(id, run);
    return run;
  }
  resumeActions(card) {
    const key = qs(card, ".orbit-notify-row-error[data-row]")?.dataset.row;
    for (const button of qsa(card, "[data-action]")) {
      const run = this.running.get(`${key}\0${button.dataset.action}`);
      if (run) void loading().runBusy(button, () => run, WAITS);
    }
  }
  sayOn(error, text, tone = "error") {
    if (!this.alive) return;
    if (text && tone === "error") this.leaveFormer();
    const key = error.dataset.row || "", said = { text, tone };
    if (text && key) this.rowErrors.set(key, said); else this.rowErrors.delete(key);
    const line = qs(this.cardOf(error), ".orbit-notify-row-error[data-row]");
    if (line) this.drawSaid(line, said);
    else if (text && tone === "error") { this.viewError = text; void this.render(true); }
  }
  cardOf(error) { return error.isConnected ? error.closest(".orbit-notify-row") : rowsOf(this.shell?.list).find(row => row.dataset.key === error.dataset.row) || null; }
  drawSaid(line, said) {
    line.textContent = said?.text || "";
    line.dataset.tone = said?.tone || "error";
  }
  renderList(shell, data) {
    const list = shell.list, doc = list.ownerDocument, typing = this.replies.typing(doc);
    this.data = data;
    this.endStart();
    if (data.error) {
      this.resetPanes();
      this.menus = new Map();
      list.replaceChildren();
      if (data.error === IDENTITY_ERROR) node(list, "div", t("Notifications appear here once Orbit Identity is ready."), "orbit-ui-empty");
      list.dataset.tab = "";
      return;
    }
    if (data.api !== this.shownApi) {
      this.resetPanes();
      list.replaceChildren();
      this.shownApi = data.api;
      list.dataset.tab = "";
    }
    const tabChanged = list.dataset.tab !== data.tab;
    let tabEntry = this.tabBoxes.get(data.tab);
    const built = !tabEntry?.box;
    if (built || tabChanged || !tabEntry.box.isConnected) {
      if (this.box && (built || this.box !== tabEntry.box) && this.box.isConnected) {
        for (const p of this.panes.values()) p.savedScrollTop = p.body.scrollTop;
        this.box.remove();
      }
      qs(list, ":scope > .orbit-ui-empty")?.remove();
      if (built) {
        this.panes = new Map();
        const box = this.buildPanes(list, data.tab);
        this.tabBoxes.set(data.tab, tabEntry = { box, panes: this.panes });
      } else {
        this.panes = tabEntry.panes;
        if (!tabEntry.box.isConnected) list.insertBefore(tabEntry.box, list.firstElementChild || null);
        if (tabChanged) {
          for (const p of this.panes.values()) if (Number.isFinite(p.savedScrollTop) && Math.abs(p.body.scrollTop - p.savedScrollTop) > 0.5) p.body.scrollTop = p.savedScrollTop;
        }
      }
      this.box = tabEntry.box;
      list.dataset.tab = data.tab;
    }
    const groups = this.groups(data);
    const plan = [...groups].map(([id, rows]) => [id, rows, rows.length > 0 && this.plugin.paneOpen(data.tab, id, id === PANES[data.tab].last)]);
    const planned = new Map();
    if (!built && !tabChanged && this.reconcile === ReminderView.prototype.reconcile) {
      let same = true;
      for (const [id, rows, open] of plan) {
        const pane = this.panes.get(id);
        if (!pane || pane.folding || pane.open !== open || pane.total !== rows.length) { same = false; break; }
        if (!open) continue;
        const count = Math.min(Math.max(pane.count, Math.min(PAGE, rows.length)), rows.length);
        const used = new Set(), items = rows.slice(0, count).map(r => this.rowItem(r, data, used));
        if (!pane.keyed || !sameItems(pane.lastItems, items)) { same = false; break; }
        planned.set(id, items);
      }
      if (same) { this.times(list); this.tick(); this.writeSnapshot(data); return; }
    }
    const active = doc.activeElement, focus = !typing && list.contains(active) ? this.focusPoint(list, active) : null;
    const places = built ? new Map() : this.places(list), top = built ? 0 : list.scrollTop;
    const firstPaint = Math.max(1, Math.ceil(24 / Math.max(1, plan.filter(([, , o]) => o).length)));
    let opened = 0;
    const draw = () => {
      for (const [id, rows, open] of plan) {
        const pane = this.panes.get(id), emptying = !open && !rows.length && pane.open && (pane.drawn.size > 0 || Boolean(pane.folding));
        this.paneState(pane, rows.length, open || emptying);
        if (open) { opened++; this.reconcile(pane, rows, data, places.get(id), firstPaint, planned.get(id)); }
        else this.clearPane(pane);
        if (emptying) this.foldWhenLeft(pane);
      }
    };
    const opening = [];
    if (!built && !tabChanged) for (const [id, , open] of plan) {
      const pane = this.panes.get(id);
      if (open && !pane.total && !pane.open) opening.push(pane.keyed ||= this.rowList(pane));
    }
    if (opening.length) opening[0].around(draw, opening.slice(1));
    else draw();
    this.menus = new Map([...this.panes.values()].flatMap(p => [...p.drawn].map(([id, i]) => [id, i.menus])));
    this.box.classList.toggle("is-collapsed", !opened);
    qs(list, ":scope > .orbit-notify-panes-empty")?.remove();
    if (!opened) {
      const box = node(list, "div", undefined, "orbit-notify-panes-empty"), any = [...groups.values()].some(r => r.length);
      const b = node(box, "div", undefined, "orbit-ui-empty orbit-notify-empty");
      glyph(b, data.tab === "todo" ? "circle-check" : "bell");
      node(b, "p", t(data.tab === "todo"
        ? (any ? "Nothing to do. Archived to-dos stay below for 30 days." : "Nothing to do: tasks assigned to you, votes and pages to review appear here.")
        : (any ? "No unread activity." : "No new activity: mentions, discussions, progress, edits and notices for you appear here.")));
    }
    this.inert(this.box);
    if (top && Math.abs(list.scrollTop - top) > 0.5) list.scrollTop = top;
    if (places.size) this.restore(list, places);
    if (typing) typing.restore(); else if (focus) this.refocus(list, focus);
    this.times(list);
    this.tick();
    this.sweep();
    for (const p of this.panes.values()) for (const i of p.drawn.values()) if (i.near || i.local) this.fill(i);
    this.writeSnapshot(data);
  }
  writeSnapshot(data) {
    const store = this.snapshotFor(data.actor);
    if (!store || !this.box?.isConnected) return;
    const panes = [...this.panes.values()].map(p => ({
      id: p.id, open: Boolean(p.open), count: p.total || 0,
      rows: p.open ? [...p.drawn.values()].map(r => this.rowSnapshot(r.node)).filter(Boolean).slice(0, 12) : [],
    }));
    store.write({ tab: data.tab, unread: data.unread || 0, todoUnread: data.todoUnread || 0, panes });
  }
  rowSnapshot(row) {
    if (!row?.isConnected || hasCls(row, "is-conflict") || hasCls(row, "is-snapshot") || row.dataset.kind === PROVIDED_KIND) return null;
    const top = qs(row, ".orbit-notify-card-top"), title = qs(top, ".orbit-notify-card-title"), lead = top?.firstElementChild;
    if (!title) return null;
    const ch = lead && lead !== title ? lead : null, tm = qs(row, ".orbit-notify-meta .orbit-notify-time[data-at]");
    return storedRowModel({
      id: row.dataset.id, kind: row.dataset.kind, section: row.dataset.section,
      read: hasCls(row, "is-read"), todo: hasCls(row, "is-todo"),
      chip: ch?.textContent || "", tone: ch?.dataset.tone || "", title: title.textContent,
      phrase: qs(row, ".orbit-notify-phrase")?.textContent || "", at: Number(tm?.dataset.at) || 0,
    });
  }
  groups(data) {
    this.groupsMemo ||= new Map();
    const deps = [data.actor, data.epoch, data.rev, ...(data.tab === "todo" ? [data.todo, data.archived] : [data.activity, this.replies.drafts.revision])];
    const cached = this.groupsMemo.get(data.tab);
    if (cached && sameDeps(cached.deps, deps)) return cached.groups;
    const { sections, last } = PANES[data.tab], groups = new Map([...sections, last].map(id => [id, []]));
    if (data.tab === "todo") { for (const r of data.todo) groups.get(todoSection(r) || "tasks").push(r); groups.get(last).push(...data.archived); }
    else for (const e of data.activity) groups.get(e.read && !this.replies.keepsPlace(data.actor, commentRef(e)?.topicId) ? last : activitySection(e))?.push(e);
    this.groupsMemo.set(data.tab, { deps, groups });
    return groups;
  }
  buildPanes(list, tab) {
    const { sections, last } = PANES[tab], box = node(list, "div", undefined, "orbit-ui-panes orbit-notify-panes");
    for (const id of [...sections, last]) {
      if (box.childElementCount) {
        const line = attrs(node(box, "div", undefined, "orbit-ui-pane-divider"), {
          role: "separator", "aria-orientation": "horizontal", "aria-label": t("Drag to resize the sections"),
        });
        Object.assign(line.dataset, { action: "divider", pane: id });
      }
      const el = node(box, "section", undefined, "orbit-ui-pane orbit-notify-pane");
      el.dataset.pane = id;
      const header = this.paneHeader(el, tab, id), body = node(el, "div", undefined, "orbit-ui-pane-body orbit-notify-pane-body");
      body.id = `${this.uid}-pane-${id}`;
      sa(header.element, "aria-controls", body.id);
      const rows = attrs(node(body, "div", undefined, "orbit-notify-rows"), { role: "list", "aria-labelledby": `${this.uid}-pane-title-${id}` });
      const pane = { id, tab, el, header, body, list: rows, count: PAGE, drawn: new Map(), rows: [], fresh: 0, end: null, near: null, keyed: null, total: 0, lastItems: null };
      const IO = el.ownerDocument.defaultView?.IntersectionObserver;
      if (typeof IO === "function") {
        pane.near = new IO(es => { for (const e of es) { const i = this.slots.get(e.target); if (i) { i.near = e.isIntersecting; if (i.near) this.fill(i); } } }, { root: body, rootMargin: "300px 0px" });
      }
      this.sized?.set(rows, () => this.floor(pane));
      this.sizes?.observe(rows);
      onEl(body, "scroll", () => { if (pane.fresh && !body.scrollTop) { pane.fresh = 0; pane.header.fresh.set(0); } }, { passive: true });
      this.panes.set(id, pane);
    }
    this.resizable(box, tab);
    return box;
  }
  paneState(pane, count, open) {
    const { el, header } = pane;
    el.classList.toggle("is-folded", !open);
    el.classList.toggle("is-empty", !count);
    el.style.flexGrow = open ? String(this.plugin.paneShare(pane.tab, pane.id)) : "";
    header.count.textContent = String(count);
    attrs(header.element, { "aria-expanded": open, "aria-disabled": count ? null : "true" });
    header.element.tabIndex = count ? 0 : -1;
    pane.open = Boolean(open);
    pane.total = count;
  }
  foldWhenLeft(pane) {
    if (pane.folding) return;
    const { nextFrame } = require("../../orbit-core/runtime/frame"), win = pane.el.ownerDocument.defaultView;
    const step = () => {
      if (!this.alive || pane.total) { pane.folding = false; return; }
      if (qs(pane.list, ".is-leaving")) return void nextFrame(win, step);
      pane.folding = false;
      this.paneState(pane, 0, false);
    };
    pane.folding = true;
    nextFrame(win, step);
  }
  clearPane(pane) {
    void pane.keyed?.set([]);
    pane.drawn.clear();
    pane.header.fresh.set(0);
    pane.end?.disconnect();
    Object.assign(pane, { rows: [], count: PAGE, lastItems: null, fresh: 0, end: null });
  }
  resetPanes() {
    const seen = new Set(this.panes.values());
    if (this.tabBoxes) {
      for (const e of this.tabBoxes.values()) { for (const p of e.panes.values()) seen.add(p); e.box?.remove?.(); }
      this.tabBoxes.clear();
    }
    for (const p of seen) { p.keyed?.dispose(); p.keyed = null; p.lastItems = null; p.near?.disconnect(); p.end?.disconnect(); this.sizes?.unobserve(p.list); }
    this.panes = new Map();
    this.box = null;
  }
  rowList(pane) {
    return keyed().keyedList(pane.list, {
      key: i => i.key, sig: i => i.sig,
      create: (i, { context }) => this.replies.settle(this.createRow(pane, i, context)),
      update: (el, i, { context }) => this.updateRow(pane, el, i, context),
      discard: row => this.releaseRow(pane, row),
      motion: { followers: () => { const out = []; for (let el = pane.el.nextElementSibling; el; el = el.nextElementSibling) out.push(el); return out; } },
      keep: PAGE,
    });
  }
  reconcile(pane, rows, data, place = null, firstPaint = 24, prebuilt = null) {
    const total = rows.length, before = new Set(pane.rows.map(r => r.id));
    if (place?.id && before.size) {
      const idx = rows.findIndex(r => r.id === place.id), added = idx > 0 ? rows.slice(0, idx).filter(r => !before.has(r.id)).length : 0;
      if (added) { pane.count += added; pane.fresh += added; }
    } else if (pane.fresh && !pane.body.scrollTop) pane.fresh = 0;
    pane.rows = rows;
    pane.count = Math.min(Math.max(pane.count, Math.min(PAGE, total)), total);
    const items = prebuilt || (() => { const used = new Set(); return rows.slice(0, pane.count).map(r => this.rowItem(r, data, used)); })();
    let drawing = Promise.resolve();
    if (!pane.keyed || !sameItems(pane.lastItems, items)) {
      pane.keyed ||= this.rowList(pane);
      pane.lastItems = items;
      drawing = pane.keyed.set(items, { firstPaint, context: data });
    }
    const drawn = new Map();
    for (const i of items) { const row = pane.keyed.nodeOf(i.key), rec = row && this.records.get(row); if (rec) drawn.set(i.id, rec); }
    pane.drawn = drawn;
    pane.header.fresh.set(pane.fresh);
    pane.end ||= sentinel(pane.body, { root: pane.body, more: () => this.grow(pane), label: left => t("Show {count} older", { count: left }) });
    pane.end.update(total - pane.count, { after: drawing });
    return drawing;
  }
  rowKey(row, data) {
    if (data.tab === "todo") return `todo:${row.id}`;
    if (row.reminder) {
      const rem = row.reminder;
      if (rem.commentId) return `comment:${data.actor}:${rem.commentId}`;
      const src = record(data.api, "task", rem.targetId)?.source;
      return src?.path && Number.isSafeInteger(src.line) ? `mention:${data.actor}:${src.path}:${src.line + 1}` : `entry:${row.id}`;
    }
    const first = activityRows(row).at(-1);
    if (first.kind === "comment" && first.commentId) return `comment:${data.actor}:${first.commentId}`;
    if (first.kind === "mention" && first.path && first.line > 0) return `mention:${data.actor}:${first.path}:${first.line}`;
    return `entry:${first.id}`;
  }
  rowItem(row, data, used = null) {
    const facts = this.factsOf(row, data);
    let key = this.rowKey(row, data);
    if (used) { if (used.has(key)) key = `entry:${row.id}`; used.add(key); }
    return { id: row.id, key, row, facts, sig: data.tab === "todo" ? this.todoSignature(row, data, facts) : this.activitySignature(row, data, facts) };
  }
  factsOf(row, data) {
    if (row.kind === PROVIDED_KIND && data.tab !== "todo") return EMPTY_FACTS;
    if (data.tab === "todo") return this.plugin.facts(row, false, data.api);
    return row.reminder ? this.plugin.facts(row.reminder, false, data.api) : this.plugin.facts(row, true, data.api);
  }
  commentThreadOf(row) {
    const ref = commentRef(row), th = ref ? this.plugin.commentThread(ref.topicId) : null;
    return th && !th.deleted && th.comments.some(i => i.id === ref.commentId && !i.deleted) ? th : null;
  }
  cardShell(row, data, { cls, section, kind, read, open, archive, unread, slot = true }) {
    const { item, main } = this.row(row.id, `is-card ${cls} ${read ? "is-read" : "is-unread"}`.trim(), section);
    item.dataset.kind = kind;
    if (!read) attrs(node(item, "span", undefined, "orbit-ui-dot orbit-notify-dot"), { "aria-label": t("Unread"), role: "img" });
    const top = node(main, "div", undefined, "orbit-notify-card-top");
    const meta = node(main, "div", undefined, "orbit-ui-meta orbit-notify-meta");
    const slotEl = slot ? node(main, "div", undefined, "orbit-notify-excerpt-slot") : null;
    const bar = node(main, "div", undefined, "orbit-notify-todo-actions");
    const error = node(main, "p", undefined, "orbit-notify-row-error"), key = this.rowKey(row, data);
    error.dataset.row = key;
    this.drawSaid(error, this.rowErrors.get(key));
    sa(error, "role", "alert");
    const mk = (name, fn) => (fn ? this.rowAction(data.actor, data.api, error, fn, name) : null);
    return { item, main, top, meta, error, slot: slotEl, bar, open: mk("open", open && visit(open)), archive: mk("archive", archive), unread: mk("unread", unread) };
  }
  finishCard(item, main, bar, error, menu, open, { archive = null, read = false, clickable = true } = {}) {
    if (archive) { if (!read) btn(bar, "Archive", archive, { variant: "primary", action: "archive" }); else bar.remove(); }
    this.overflow(main, menu, error);
    item.classList.add("has-overflow");
    if (clickable) this.clickable(item, open); else item.classList.add("is-static");
  }
  renderNoticePeople(meta, notice, { actor, roster, sys = false, fallback = "" }) {
    const p = this.plugin, senders = notice && !sys ? p.noticeSendersOf(notice) : [];
    let people = senders.length > 1
      ? agentTags().renderSenders(meta, senders, { actor, members: roster })
      : notice && !sys ? agentTags().renderAgentTags(meta, { agent: notice.agent, authors: notice.authors, members: roster }) : null;
    if (!people && fallback) node(meta, "strong", fallback, "orbit-notify-actor");
    if (notice) people = agentTags().renderRecipients(meta, p.noticeRecipientsOf(notice), { actor, members: roster }) || people;
    return people;
  }
  cardHead(item, top, [lbl, tone], text, { tip = "", doc = null } = {}) {
    chip(top, t(lbl), tone, "orbit-notify-kind");
    const title = node(top, "span", text, "orbit-notify-card-title");
    this.label(item, title);
    if (tip) title.title = tip;
    if (doc) docState().documentStateChip(top, doc);
    return title;
  }
  commentCard(row, data, thread) {
    const { actor, api } = data, p = this.plugin, count = activityRows(row).length, ref = commentRef(row);
    const target = { ...row, topicKind: "document", topicId: ref.topicId, commentId: ref.commentId };
    const c = thread.comments.find(i => i.id === ref.commentId), a = thread.anchor || {};
    const { item, main, top, meta, error, bar, open, archive, unread } = this.cardShell(row, data, {
      cls: "is-comment", section: row.read ? "read" : activitySection(row), kind: actKind(row), read: row.read, slot: false,
      open: (_c, e) => p.openCommentThread(actor, target, api, e),
      ...activityMarks(p, actor, row),
    });
    Object.assign(item.dataset, { thread: thread.id, comment: c.id });
    const doc = thread.document && docState().DOCUMENT_STATE_LOOKS[thread.document.state] ? thread.document : null;
    this.cardHead(item, top, actChip(row), basename(thread.document?.path || thread.path || row.path) || t("Untitled"), { tip: thread.path, doc });
    if (!agentTags().renderAgentTags(meta, { agent: c.agent, authors: c.authors, members: data.roster })) node(meta, "strong", displayName(c.author, data.roster), "orbit-notify-actor");
    this.time(meta, Date.parse(c.createdAt || "") || row.at);
    glueTail(meta);
    const I = ids(), put = (tag, txt, cls) => main.insertBefore(node(main, tag, txt, cls), bar);
    const people = [...new Map(
      thread.comments.filter(i => !i.deleted).map(i => I.identityOfAuthors(i.authors, i.agent || null, i.author)).filter(Boolean).map(id => [I.identityId(id), id]),
    ).values()];
    put("p", plainText(c.body, 600), "orbit-notify-comment-text");
    const passage = a.quote || a.original || "";
    if (passage) put("blockquote", plainText(passage, 300), "orbit-notify-excerpt orbit-notify-comment-quote");
    const heads = (a.headings || []).map(e => (typeof e === "string" ? e : e?.text || "")).filter(Boolean);
    const place = [heads.join(" › "), Number.isInteger(a.startLine) ? t("Line {line}", { line: a.startLine }) : ""].filter(Boolean).join(" · ");
    if (place) put("div", place, "orbit-ui-meta orbit-notify-comment-place");
    if (count > 1 || people.length > 1) {
      const line = put("div", undefined, "orbit-ui-meta orbit-notify-thread-line");
      if (count > 1) node(line, "span", t("+{count} more", { count: count - 1 }), "orbit-notify-more");
      if (people.length > 1) this.fitRow(line, agentTags().renderParticipants(line, people, { actor, members: data.roster, shown: people.length }));
    }
    if (c.body) commentCopy().copyCommentButton(bar, () => c.body);
    btn(bar, "Reply", () => this.replies.reply({ actor, topicId: ref.topicId, comment: c, row, before: error, roster: data.roster }), { variant: "primary", action: "reply" });
    if (!row.read) btn(bar, "Archive", archive, { action: "archive" });
    const resolved = thread.state === "resolved", root = thread.comments[0], owner = Boolean(root && (root.author === actor || root.authors?.includes(actor)));
    const resolve = this.rowAction(actor, api, error, () => p.resolveCommentThread(target, !resolved), resolved ? "reopen" : "resolve");
    if (resolved) chip(top, t("Resolved"), "green", "orbit-notify-kind", "s");
    this.finishCard(item, main, bar, error, [
      ["Open", "arrow-up-right", () => open({}), "open"],
      ...(owner ? [[resolved ? "Reopen" : "Resolve", resolved ? "rotate-ccw" : "check", () => resolve({}), resolved ? "reopen" : "resolve"]] : []),
      menuToggle(row.read, archive, unread),
    ], open);
    this.replies.place({ actor, topicId: ref.topicId, row, leadId: c.id, before: error });
    return { node: item, fill: null };
  }
  activitySignature(row, data, facts) {
    const p = this.plugin, th = this.commentThreadOf(row);
    if (th) {
      const c = th.comments.find(i => i.id === commentRef(row).commentId), a = th.anchor || {};
      return JSON.stringify([
        "c", language(), data.dayStamp, row.id, Boolean(row.read), activityRows(row).map(i => i.id), th.path, th.state || "",
        c.body, c.author, c.authors, c.agent, c.createdAt, a.quote || a.original || "", a.headings || [], a.startLine ?? null,
        displayName(c.author, data.roster), th.document?.state || "", th.document?.path || "", th.comments.map(i => [i.author, i.authors, i.agent, Boolean(i.deleted)]),
      ]);
    }
    const rem = row.reminder || null;
    const sender = rem ? displayName(rem.sender || facts.sender, data.roster, rem.agent === true) : displayName(row.sender, data.roster, row.agent === true && row.kind !== "agent");
    const nr = row.kind === "agent" ? p.noticeOfAgentRow(data.actor, row) : row.kind === "message" ? p.noticeOf(row)?.record || null : null;
    const notice = nr ? [nr.id, p.noticeRecipientsOf(nr).map(i => ids().identityKey(i)), p.noticeSendersOf(nr).map(i => ids().identityKey(i))] : "";
    return JSON.stringify([
      "a", language(), data.dayStamp, row.id, row.kind, row.reason, row.category, Boolean(row.read), row.at, row.count, row.path, row.line,
      row.delivery, row.summary, row.title, row.added, row.removed, activityRows(row).map(i => [i.id, i.head, i.parts, i.editHeads, i.mentionChange]), rem?.id || "", rem?.title || "",
      rem?.reason || "", facts.item, facts.note, facts.section, facts.title, facts.outcome, facts.archived, facts.target?.unavailable,
      facts.target?.gone, facts.target?.held, facts.target?.state?.state, facts.target?.state?.path, facts.context, sender,
      rem ? "" : row.rows ? p.headRow(row)?.id || "" : row.id, notice,
    ]);
  }
  todoSignature(row, data, facts) {
    const { api, actor } = data, p = this.plugin, rc = p.delivery?.receipt(actor, row.id);
    const tk = row.kind === "task" ? record(api, "task", row.targetId) : null, dec = row.kind === "decision" ? record(api, "decision", row.targetId) : null;
    const bal = dec ? record(api, "ballot", `${row.targetId}--${actor}`) : null, rel = row.kind === "release" ? p.releaseOf(row.targetId) : null;
    const board = p.boardApi(), decs = p.decisionsApi(), sync = p.syncApi(), path = this.taskNotePath(row);
    return JSON.stringify([
      "t", language(), data.dayStamp, row.id, row.kind, row.category, row.title, row.reason, row.due, row.ended, row.archivedAt, row.settled, row.held, row.round,
      facts.item, facts.sender, facts.archived, facts.review?.state, facts.review?.round, facts.review?.next, facts.review?.incomplete,
      facts.vote?.phase, facts.vote?.tally?.voters, facts.vote?.total, facts.voteRequested, facts.context,
      p.todoRead(row.id), rc?.status || "", rc?.until > data.now ? rc.until : 0,
      tk && [tk.values?.status, tk.values?.priority, tk.values?.due, tk.source?.path || "", tk.assignees || null],
      dec && [dec.values?.status, dec.values?.mode, dec.values?.allowOther, dec.values?.options, dec.values?.document, Boolean(dec.archived)],
      bal && [bal.values?.choices, bal.values?.withdrawn, Object.keys(bal.conflicts || {})],
      displayName(row.sender || facts.sender, data.roster, row.agent === true),
      rel && [rel.title || "", Boolean(rel.prompt), Boolean(rel.guide)],
      row.kind === "page" ? p.pageTarget(row.targetId, api) : "",
      path && [p.allowed(path, api), Boolean(fileOf(this.app, path))],
      [typeof board?.updateTask, typeof board?.openReviews, Boolean(decs), typeof decs?.vote, typeof sync?.renderConflict, typeof sync?.openConflict],
    ]);
  }
  taskNotePath(row) { return row.kind === "task" && row.sourcePath && !isPersonalTaskPath(row.sourcePath) && !inStore(row.sourcePath) ? row.sourcePath : ""; }
  createRow(pane, item, data) {
    if (item.stored) return this.storedRow(item.stored);
    const building = this.building = new Map();
    let built;
    try { built = data.tab === "todo" ? this.todoRow(item.row, data, item.facts) : this.activityRow(item.row, data, item.facts); }
    finally { this.building = null; }
    if (this.running.size) this.resumeActions(built.node);
    const menus = building.get(item.id) || [], prev = pane.drawn.get(item.id);
    const rec = {
      id: item.id, key: item.sig, node: built.node, slot: qs(built.node, ".orbit-notify-excerpt-slot"),
      fill: built.fill, menus, near: Boolean(prev?.near), local: item.row?.kind === "message",
    };
    this.records.set(built.node, rec);
    if (rec.slot) {
      this.slots.set(rec.slot, rec);
      const entry = this.excerpts.get(this.byRow.get(item.id));
      if (entry) { rec.slot.replaceChildren(entry.box, entry.more); built.node.dataset.source = entry.source; }
      pane.near?.observe(rec.slot);
    }
    pane.drawn.set(item.id, rec);
    (this.menus ||= new Map()).set(item.id, menus);
    return built.node;
  }
  releaseRow(pane, row) {
    const rec = this.records.get(row);
    if (!rec) return;
    this.records.delete(row);
    const ln = qs(row, ".orbit-notify-thread-line");
    if (ln) this.sizes?.unobserve(ln);
    if (rec.slot) { pane.near?.unobserve(rec.slot); this.slots.delete(rec.slot); }
    if (pane.drawn.get(rec.id) === rec) pane.drawn.delete(rec.id);
  }
  grow(pane) {
    if (!this.data || !pane.open || this.panes.get(pane.id) !== pane) return;
    pane.count = nextCount(pane.count, pane.rows.length);
    this.reconcile(pane, pane.rows, this.data);
    this.menus = new Map([...(this.menus || []), ...[...pane.drawn].map(([id, i]) => [id, i.menus])]);
    this.times(pane.list);
  }
  times(root) {
    for (const el of qsa(root, ".orbit-notify-time[data-at]")) {
      const at = Number(el.dataset.at), txt = el.dataset.template ? t(el.dataset.template, { time: kit.relativeTime(at) }) : kit.relativeTime(at);
      if (el.textContent !== txt) el.textContent = txt;
    }
  }
  tick() {
    if (!this.clock) {
      this.clock = setInterval(() => {
        if (!this.alive || !this.visible()) { this.sleep(); this.redrawWhenShown = true; return; }
        if (this.shell) this.times(this.shell.list);
      }, 60000);
    }
  }
  places(list) {
    const map = new Map();
    for (const pane of qsa(list, ".orbit-ui-pane[data-pane]")) {
      const body = hasCls(pane, "is-folded") ? null : qs(pane, ".orbit-ui-pane-body");
      if (!body?.scrollTop) continue;
      const edge = rectOf(body).top;
      const row = rowsOf(body).find(i => !hasCls(i, "is-leaving") && rectOf(i).bottom > edge + 1);
      map.set(pane.dataset.pane, { top: body.scrollTop, id: row?.dataset.id || "", offset: row ? rectOf(row).top - edge : 0 });
    }
    return map;
  }
  restore(list, places) {
    for (const pane of qsa(list, ".orbit-ui-pane[data-pane]")) {
      const pl = places.get(pane.dataset.pane), body = qs(pane, ".orbit-ui-pane-body");
      if (!pl || !body) continue;
      const row = pl.id && rowsOf(body).find(i => i.dataset.id === pl.id);
      const top = Math.max(0, row ? body.scrollTop + (rectOf(row).top - rectOf(body).top) - pl.offset : pl.top);
      if (Math.abs(top - body.scrollTop) > 0.5) body.scrollTop = top;
    }
  }
  focusPoint(list, active) {
    const row = active.closest?.(".orbit-notify-row");
    if (!row) return ["pane", "divider"].includes(active.dataset?.action) ? { pane: active.dataset.pane || "", action: active.dataset.action } : null;
    const rows = visRows(list), idx = rows.indexOf(row);
    return {
      id: row.dataset.id, key: row.dataset.key || "", section: row.dataset.section,
      action: active === row ? "" : active.dataset?.action || "", near: [rows[idx + 1], rows[idx - 1]].filter(Boolean).map(i => i.dataset.id),
    };
  }
  refocus(list, focus) {
    const hdr = pane => qsa(list, '[data-action="pane"]').find(i => i.dataset.pane === pane && i.tabIndex >= 0) || qs(list, '[data-action="pane"][tabindex="0"]') || list;
    if (focus.pane !== undefined) {
      const same = qsa(list, `[data-action="${focus.action}"]`).find(i => i.dataset.pane === focus.pane && i.tabIndex >= 0);
      return void (same || hdr(focus.pane)).focus({ preventScroll: true });
    }
    const vis = id => visRows(list).find(i => i.dataset.id === id);
    const row = (focus.key && visRows(list).find(i => i.dataset.key === focus.key)) || vis(focus.id);
    if (row) return void ((focus.action && qs(row, `[data-action="${focus.action}"]`)) || row).focus({ preventScroll: true });
    (focus.near.map(vis).find(Boolean) || hdr(focus.section)).focus({ preventScroll: true });
  }
  paneHeader(pane, tab, id) {
    const [label, tone, describe] = PANE_LABELS[id] || [id, "", ""];
    const el = node(pane, "div", undefined, "orbit-ui-pane-header orbit-notify-pane-header");
    Object.assign(el.dataset, { action: "pane", pane: id });
    el.setAttribute("role", "button");
    if (describe) el.title = t(describe);
    const title = tone ? chip(el, t(label), tone, "orbit-notify-pane-chip") : node(el, "span", t(label), "orbit-ui-pane-title");
    title.id = `${this.uid}-pane-title-${id}`;
    const count = node(el, "span", "", "orbit-ui-count");
    const fresh = controls().newItemsPill(el, {
      onClick: () => { const s = this.panes.get(id); if (s) { s.fresh = 0; s.header.fresh.set(0); s.body.scrollTo?.({ top: 0, behavior: reduced(s.body) ? "auto" : "smooth" }); } },
    });
    fresh.el.classList.add("orbit-notify-new");
    const toggle = () => { if (el.getAttribute("aria-disabled") !== "true") { this.plugin.setPaneOpen(tab, id, el.getAttribute("aria-expanded") !== "true"); void this.render(true); } };
    onEl(el, "click", toggle);
    onEl(el, "keydown", e => { if ((e.key === "Enter" || e.key === " ") && e.target === el) { e.preventDefault(); toggle(); } });
    const relabel = () => {
      if (describe) el.title = t(describe);
      (qs(title, ".orbit-ui-chip-label") || title).textContent = t(label);
    };
    return { element: el, count, fresh, relabel };
  }
  pair(box, line) {
    const panes = qsa(box, ":scope > .orbit-ui-pane"), open = p => !hasCls(p, "is-folded"), idx = panes.indexOf(line.nextElementSibling);
    return { above: panes.slice(0, idx).reverse().find(open), below: panes.slice(idx).find(open) };
  }
  inert(box) {
    for (const line of qsa(box, ":scope > .orbit-ui-pane-divider")) {
      const { above, below } = this.pair(box, line), live = Boolean(above && below);
      line.classList.toggle("is-inert", !live);
      line.tabIndex = live ? 0 : -1;
      if (live) {
        const a = Number(above.style.flexGrow) || 1, b = Number(below.style.flexGrow) || 1;
        attrs(line, { "aria-hidden": null, "aria-valuenow": Math.round((100 * a) / (a + b)) });
      } else sa(line, "aria-hidden", "true");
    }
  }
  resizable(box, tab) {
    const share = p => Number(p.style.flexGrow) || 1;
    for (const line of qsa(box, ":scope > .orbit-ui-pane-divider")) {
      attrs(line, { "aria-valuemin": 0, "aria-valuemax": 100 });
      const val = (a, b) => sa(line, "aria-valuenow", Math.round((100 * share(a)) / (share(a) + share(b))));
      const apply = (a, b, ga, gb) => { a.style.flexGrow = String(ga); b.style.flexGrow = String(gb); val(a, b); };
      const resize = (s, delta) => {
        const total = s.a + s.b, sum = s.sa + s.sb, h = Math.min(Math.max(s.a + delta, PANE_MIN), Math.max(PANE_MIN, total - PANE_MIN));
        const next = Math.min(Math.max((sum * h) / total, SHARE_MIN), sum - SHARE_MIN);
        apply(s.above, s.below, next, sum - next);
      };
      const measure = () => {
        const { above, below } = this.pair(box, line);
        return above && below ? { above, below, a: rectOf(above).height, b: rectOf(below).height, sa: share(above), sb: share(below) } : null;
      };
      const save = ({ above, below }) => this.plugin.setPaneShares(tab, { [above.dataset.pane]: share(above), [below.dataset.pane]: share(below) });
      onEl(line, "pointerdown", e => {
        const s = e.button === 0 ? measure() : null;
        if (!s) return;
        e.preventDefault();
        safely(() => line.setPointerCapture(e.pointerId));
        line.classList.add("is-dragging");
        box.classList.add("is-resizing");
        const handlers = [["pointermove", n => resize(s, n.clientY - e.clientY)], ["pointerup", () => stop(true)], ["pointercancel", () => stop(false)]];
        const esc = k => { if (k.key === "Escape") { k.preventDefault(); k.stopPropagation(); stop(false); } };
        const stop = commit => {
          this.stopDrag = null;
          for (const [ev, fn] of handlers) line.removeEventListener(ev, fn);
          line.ownerDocument.removeEventListener("keydown", esc, true);
          line.classList.remove("is-dragging");
          box.classList.remove("is-resizing");
          if (commit) save(s); else apply(s.above, s.below, s.sa, s.sb);
        };
        this.stopDrag = () => stop(false);
        for (const [ev, fn] of handlers) onEl(line, ev, fn);
        onEl(line.ownerDocument, "keydown", esc, true);
      });
      onEl(line, "keydown", e => {
        if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
        const s = measure();
        if (s) { e.preventDefault(); resize(s, e.key === "ArrowUp" ? -PANE_STEP : PANE_STEP); save(s); }
      });
      line.addEventListener("dblclick", () => { const p = measure(); if (p) { apply(p.above, p.below, (p.sa + p.sb) / 2, (p.sa + p.sb) / 2); save(p); } });
    }
  }
  row(id, cls, section) {
    const item = this.contentEl.ownerDocument.createElement("div");
    item.className = `orbit-notify-row ${cls}`.trim();
    Object.assign(item.dataset, { id, section });
    item.tabIndex = 0;
    sa(item, "role", "listitem");
    return { item, main: node(item, "div", undefined, "orbit-notify-main") };
  }
  label(item, line) { line.id = `${this.uid}-${item.dataset.id.slice(0, 16)}`; sa(item, "aria-labelledby", line.id); }
  time(parent, at, template = "") {
    const el = node(parent, "span", "", template ? "orbit-notify-time is-wrapped" : "orbit-notify-time");
    el.dataset.at = String(at);
    if (template) el.dataset.template = template;
    el.title = new Date(at).toLocaleString(language());
    return el;
  }
  clickable(item, open) {
    item.orbitOpen = open;
    if (item.orbitClickable) return;
    item.orbitClickable = true;
    const go = e => {
      const run = item.orbitOpen, hit = e.target.closest?.(INTERACTIVE);
      if (!run || (hit && hit !== item && item.contains(hit)) || (selectedIn(item) && selectionText(item) !== (this.pressSelection || ""))) return;
      run(e);
    };
    onEl(item, "click", e => { if (e.button === 0) go(e); });
    onEl(item, "auxclick", e => { if (e.button === 1) { e.preventDefault(); go(e); } });
    onEl(item, "keydown", e => { if (e.key === "Enter" && e.target === item && item.orbitOpen) { e.preventDefault(); item.orbitOpen(e); } });
  }
  updateRow(pane, el, item, data) {
    const fresh = this.createRow(pane, item, data);
    if (!el || !fresh || fresh === el || item.stored || hasCls(el, "is-snapshot") || hasCls(fresh, "is-snapshot") || hasCls(el, "is-leaving")) return this.replies.settle(fresh);
    this.releaseRow(pane, el);
    for (const n of el.getAttributeNames()) if (!KEPT_ATTRS.has(n) && !fresh.hasAttribute(n)) el.removeAttribute(n);
    for (const n of fresh.getAttributeNames()) if (!KEPT_ATTRS.has(n)) sa(el, n, fresh.getAttribute(n));
    this.replies.renew(el, fresh);
    if (fresh.orbitOpen) this.clickable(el, fresh.orbitOpen); else el.orbitOpen = null;
    const rec = this.records.get(fresh);
    if (rec) { this.records.delete(fresh); rec.node = el; this.records.set(el, rec); }
    return el;
  }
  context(meta, parts = []) {
    for (const part of parts) {
      if (Array.isArray(part.size)) {
        const sz = node(meta, "span", undefined, "orbit-notify-size");
        sz.title = t("{added} lines added, {removed} removed", { added: part.size[0], removed: part.size[1] });
        node(sz, "span", `+${part.size[0]}`, "is-added");
        node(sz, "span", `−${part.size[1]}`, "is-removed");
      } else if (part.tone) chip(meta, part.text, part.tone);
      else node(meta, "span", part.text, part.fluid ? "orbit-notify-fluid" : "");
    }
  }
  activityRow(row, data, facts = this.factsOf(row, { ...data, tab: "activity" })) {
    const { actor, api } = data, p = this.plugin;
    const thread = row.kind !== PROVIDED_KIND && row.kind !== "message" ? this.commentThreadOf(row) : null;
    if (thread) return this.commentCard(row, data, thread);
    const prov = row.kind === PROVIDED_KIND, msg = row.kind === "message", rem = row.reminder || null;
    const target = facts.target || { kind: rem?.kind || "none" }, gone = Boolean(target.gone);
    const { item, main, top, meta, error, bar, open, archive, unread } = this.cardShell(row, data, {
      cls: gone ? "is-gone" : "", section: row.read ? "read" : activitySection(row), kind: actKind(row), read: row.read, slot: !prov,
      open: (_c, e) => (prov ? p.openProvided(actor, row, api, e) : rem ? p.openMention(actor, row, api, e) : p.openActivity(actor, row, api, e)),
      ...activityMarks(p, actor, row),
    });
    const toggleItem = menuToggle(row.read, archive, unread);
    if (prov) {
      this.cardHead(item, top, provChip(row), plainTitle(row.title, 120) || t("Untitled"));
      if (row.reason) node(meta, "span", row.reason, "orbit-notify-phrase");
      this.time(meta, row.at);
      this.finishCard(item, main, bar, error, [["Open", "arrow-up-right", () => open({}), "open"], toggleItem], open, { archive, read: row.read });
      return { node: item, fill: null };
    }
    if (msg) {
      const notice = p.noticeOf(row)?.record || null, everyone = row.reason === "notice-everyone";
      this.cardHead(item, top, [everyone ? "Announcement" : "Message", everyone ? "accent" : "blue"], notice ? notice.title || plainTitle(notice.body, 120) : t("Notice"));
      const sys = Boolean(notice) && require("../../orbit-core/collab/notices").systemNotice(notice);
      const people = this.renderNoticePeople(meta, notice, { actor, roster: data.roster, sys, fallback: sys ? t("Orbit") : displayName(row.sender, data.roster) });
      if (!notice) node(meta, "span", t(everyone ? "To everyone" : "To you"), "orbit-notify-phrase");
      this.time(meta, row.at);
      if (people) glueTail(meta, people);
      this.finishCard(item, main, bar, error, [["Open the message board", "messages-square", () => open({}), "open"], toggleItem], open, { archive, read: row.read });
      return { node: item, fill: notice ? { row, todo: false } : null };
    }
    const page = row.kind === "edit" && row.change ? this.rowAction(actor, api, error, visit((_c, e) => p.openActivity(actor, row, api, e, { page: true })), "page") : null;
    this.cardHead(item, top, actChip(row), this.activityTitle(row, facts, target), { tip: target.path, doc: target.state });
    if (target.held) item.classList.add("is-held");
    const report = row.kind === "agent" ? p.noticeOfAgentRow(actor, row) : null;
    const people = report ? this.renderNoticePeople(meta, report, { actor, roster: data.roster }) : null;
    if (row.kind !== "notice") {
      const ph = report ? node(main, "div", undefined, "orbit-notify-summary") : node(meta, "span", undefined, "orbit-notify-phrase");
      if (report) main.insertBefore(ph, qs(main, ".orbit-notify-excerpt-slot"));
      if (rem) phrase(ph, reminderText(rem, NAME, "", facts), displayName(rem.sender || facts.sender, data.roster, rem.agent === true));
      else phrase(ph, activityText(row, NAME, "", facts), displayName(row.sender, data.roster, row.agent === true && row.kind !== "agent"));
      if (report) ph.title = ph.textContent;
    }
    this.time(meta, row.at);
    if (!rem) this.context(meta, facts.context);
    if (row.count > 1 && row.kind !== "summary") node(meta, "span", t("+{count} more", { count: row.count - 1 }), "orbit-notify-more");
    if (gone) node(meta, "span", t("Content deleted"), "orbit-notify-gone");
    if (row.delivery === "failed") node(meta, "span", t("Banner not delivered"), "orbit-notify-warning");
    if (people) glueTail(meta, people);
    const isComment = rem?.category === "comment-mention" || row.kind === "comment";
    const menu = page
      ? [["View changes", "git-compare", () => open({}), "open"], ["Open page", "file-text", () => page({}), "page"]]
      : row.kind !== "notice" ? [[isComment ? "Reply" : "Open", isComment ? "reply" : "arrow-up-right", () => open({}), "open"]] : [];
    menu.push(toggleItem);
    this.finishCard(item, main, bar, error, menu, open, { archive, read: row.read, clickable: row.kind !== "notice" });
    this.replies.place({ actor, topicId: commentRef(row)?.topicId || "", row, leadId: "", before: error });
    return { node: item, fill: rem ? { row: rem, todo: true } : gone ? null : { row: row.rows ? p.headRow(row) : row, todo: false } };
  }
  activityTitle(row, facts, target) {
    if (row.reminder) return plainTitle(facts.item || row.reminder.title || "", 120) || t("Untitled");
    if (row.kind === "notice") return activityText(row, "");
    if (target.held) return heldText(target.kind, target.held);
    if (target.unavailable && !target.gone && target.kind === "page" && (target.state?.path || target.path)) {
      const name = plainTitle(basename(target.state?.path || target.path), 120);
      return !name ? t("Page no longer available") : target.state ? name : `${name} · ${t("Page no longer available")}`;
    }
    if (target.unavailable && !target.gone) {
      return t(target.kind === "task" ? "Task no longer available" : target.kind === "decision" ? "Decision no longer available" : "Page no longer available");
    }
    const name = plainTitle(facts.note || facts.item || facts.title || "", 120);
    return (facts.section ? `${name} › ${facts.section}` : name) || t("Untitled");
  }
  pageTopic(meta, path, unavailable, open) {
    if (unavailable) return void node(meta, "span", t("Page no longer available"), "orbit-notify-gone");
    const link = node(meta, "button", undefined, "orbit-notify-topic");
    link.type = "button";
    glyph(link, "file-text");
    const parts = path.replace(/\.md$/i, "").split("/");
    parts.forEach((p, i) => {
      if (i) node(link, "span", "›", "orbit-notify-crumb-sep");
      node(link, "span", p, i < parts.length - 1 ? "orbit-notify-crumb-folder" : "orbit-notify-crumb-page");
    });
    link.title = path;
    onEl(link, "click", e => { e.stopPropagation(); open(e); });
  }
  todoRow(row, data, facts = this.plugin.facts(row, false, data.api)) {
    const { actor, api } = data, p = this.plugin, arch = Boolean(row.archivedAt), ended = row.ended || "", read = arch || p.todoRead(row.id);
    const [lbl, tone] = row.kind === PROVIDED_KIND ? provChip(row) : todoKind(row), late = !ended && overdue(row);
    const rc = p.delivery?.receipt(actor, row.id), snoozed = !ended && !arch && rc?.status === "snoozed" && rc.until > Date.now();
    const { item, main, top, meta, slot, bar, error, open } = this.cardShell(row, data, {
      cls: `is-todo${snoozed ? " is-snoozed" : ""}${ended || arch ? " is-ended" : ""}`,
      section: arch ? "archived" : todoSection(row) || "tasks", kind: row.kind || "task", read,
      open: async (_c, e) => { const res = await p.openReminder(actor, row.id, api, row, e); p.settleTodo(actor, row.id); return res; },
    });
    const menu = [], act = (name, fn) => this.rowAction(actor, api, error, fn, name);
    if (!arch) menu.push([read ? "Mark as unread" : "Mark as read", read ? "circle-dot" : "check", () => act("read", () => p.markTodos([row.id], !read, { actor }))({}), read ? "unread" : "read"]);
    if (!arch && !ended && row.kind !== "release" && row.kind !== PROVIDED_KIND) {
      menu.push(["Remind in 1 hour", "alarm-clock", () => act("remind-hour", () => p.snooze(row.id, HOUR, actor))({}), "remind-hour"]);
      menu.push(["Remind tomorrow", "alarm-clock", () => act("remind-tomorrow", () => p.snooze(row.id, DAY, actor))({}), "remind-tomorrow"]);
    }
    const archiveItem = ["Archive", "archive", () => act("archive", () => p.archiveTodos([row.id], data.todo, actor))({}), "archive"];
    const conflict = row.kind === "sync" && !ended && !arch ? p.syncApi() : null;
    if (typeof conflict?.renderConflict === "function") {
      const box = node(main, "div", undefined, "orbit-notify-conflict");
      main.insertBefore(box, error);
      try { conflict.renderConflict(box, row.targetId, { compact: true }); } catch { box.replaceChildren(); }
      if (!box.childElementCount) box.remove();
      else {
        top.remove(); meta.remove(); slot.remove(); bar.remove();
        menu.push(archiveItem);
        this.overflow(main, menu, error);
        item.classList.add("is-conflict");
        item.tabIndex = -1;
        return { node: item, fill: null };
      }
    }
    const moved = row.kind === "page" && ended === "review", round = facts.review?.round || row.round || 1;
    const state = row.kind === "page" && (!ended || moved) ? facts.review?.state || (moved ? "" : row.review) || "" : "";
    if (state) reviewUi().stateChip(top, state);
    else chip(top, row.category === "deadline" && row.due && !ended ? t("Due {date}", { date: dueText(row.due) }) : t(lbl), late ? "red" : tone, "orbit-notify-kind");
    const title = facts.item || row.title || t(lbl);
    const name = row.kind === "page" ? title : plainTitle(title, 120);
    this.label(item, node(top, "span", row.kind === "release" ? t("Update to {item}", { item: name }) : name, "orbit-notify-card-title"));
    phrase(
      node(meta, "span", undefined, "orbit-notify-phrase"),
      moved && REVIEW_NOW[state] ? t(REVIEW_NOW[state], { n: round }) : reminderText(row, NAME, "", facts),
      displayName(row.sender || facts.sender, data.roster, row.agent === true && !moved),
    );
    if (ended && ENDED[ended]) chip(meta, t(ENDED[ended][0]), ENDED[ended][1]);
    if (state && !moved) chip(meta, t("Round {n}", { n: round }), "gray", "orbit-review-round");
    this.context(meta, facts.context.filter(x => !(state && x.round)));
    if (snoozed) node(meta, "span", t("Snoozed until {time}", { time: dueText(new Date(rc.until).toISOString()) }));
    if (arch) this.time(meta, row.archivedAt, row.settled ? "Ended {time}" : "Archived {time}");
    if (row.held) { item.classList.add("is-held"); node(meta, "span", heldText(row.kind, row.held), "orbit-notify-warning"); }
    if (state && facts.review?.incomplete) node(meta, "span", t(revState().HELD_VERDICT_TEXT), "orbit-notify-warning");
    const path = this.taskNotePath(row);
    if (path) this.pageTopic(meta, path, !p.allowed(path, api) || !fileOf(this.app, path), act("topic", visit((_c, e) => p.openTopic(actor, null, { kind: "page", path, line: 0 }, api, e))));
    if (arch) { if (!row.acknowledged && !row.settled) btn(bar, "Restore", act("restore", () => p.restoreTodo(row.id, null, actor)), { variant: "quiet", action: "restore" }); }
    else if (!row.held && (!facts.vote?.result?.incomplete || facts.voteRequested)) this.todoActions(bar, row, data, facts, error, menu);
    if (!arch && !ended) menu.push(archiveItem);
    if (!bar.childElementCount) bar.remove();
    this.finishCard(item, main, bar, error, menu, open);
    return { node: item, fill: row.kind === "sync" || (row.sender && row.commentId) ? { row, todo: true } : null };
  }
  overflow(parent, entries, error) {
    if (!entries.length) return;
    const id = parent.closest?.(".orbit-notify-row")?.dataset.id || "";
    const safe = fn => () => { try { fn(); } catch (e) { this.sayOn(error, t(e?.message || ERR.unavailable)); } };
    const menus = this.building || (this.menus ||= new Map());
    if (id) menus.set(id, [...(menus.get(id) || []), ...entries.map(([l, , fn, a]) => ({ action: a || "", label: t(l), run: safe(fn) }))]);
    const el = iconBtn(parent, "more-horizontal", "More actions", e => {
      const menu = new Menu(), rect = rectOf(e.currentTarget);
      for (const [l, ic, fn, a] of entries) {
        menu.addItem(i => { i.setTitle(t(l)).setIcon(ic).onClick(safe(fn)); safely(() => { if (a) sa(i.dom, "data-orbit-action", a); }); });
      }
      menu.showAtPosition({ x: rect.right, y: rect.bottom + 4 });
    }, { size: "small", cls: "orbit-notify-overflow", action: "more" });
    sa(el, "aria-haspopup", "menu");
  }
  todoActions(bar, row, data, facts, error, menu) {
    const { actor, api } = data, p = this.plugin, cat = row.category;
    const path = row.kind === "page" ? p.pageTarget(row.targetId, api) : row.targetId;
    const menus = this.building || (this.menus ||= new Map()), rowId = bar.closest?.(".orbit-notify-row")?.dataset.id || "";
    const add = (id, label, task, { primary = false, button = primary, quiet = false, icon = "", archive = false, text = "" } = {}) => {
      const run = this.rowAction(actor, api, error, async (ctrl, e) => {
        const others = ctrl ? qsa(bar, "button").filter(o => o !== ctrl && !o.disabled) : [];
        for (const o of others) o.disabled = true;
        try { if (await task(ctrl, e) !== false) p.settleTodo(actor, row.id, archive ? data.todo : null); }
        finally { for (const o of others) o.disabled = false; }
      }, id);
      if (!button) return (menu.push([label, icon || "arrow-right", () => run({}), id]), null);
      const ctrl = btn(bar, label, run, { variant: primary ? "primary" : quiet ? "quiet" : "", action: id, text });
      if (rowId) menus.set(rowId, [...(menus.get(rowId) || []), { action: id, label: text || t(label), run: () => run({}) }]);
      return ctrl;
    };
    const openRem = (id, label, opts = { primary: true }) => add(id, label, visit((_c, e) => p.openReminder(actor, row.id, api, row, e)), opts);
    const openDoc = docPath => docPath && add("open", "Open document", visit((_c, e) => p.openPath(docPath, 0, api, e)), { primary: true });
    if (row.kind === PROVIDED_KIND) openRem("open", "Open item");
    else if (["page-review", "page-rereview", "page-revise"].includes(cat)) {
      const rev = facts.review, steps = Object.keys(REVIEW_ACTIONS).filter(to => rev?.next?.includes(to));
      if (!rev) error.textContent = t("Update and enable Orbit Identity first.");
      steps.forEach((to, i) => add(REVIEW_ACTIONS[to], reviewUi().REVIEW_STEPS[to].label, () => reviewUi().performStep(this.app, rev, to), {
        primary: i === 0 && to !== "pending", button: true, quiet: to === "pending", archive: true,
      })?.classList.toggle("orbit-review-approve", to === "approved"));
      if (cat === "page-revise" || (!steps.length && path)) openRem("open", "Open document", { button: true, primary: !steps.length });
    } else if (cat === "document-review") openRem("open", "Open document");
    else if (cat === "assignment" || cat === "deadline") {
      const tk = facts.task, src = row.sourcePath || tk?.source?.path || "", shown = { status: tk?.values?.status ?? "", due: row.due || "" };
      if (typeof p.boardApi()?.updateTask === "function") {
        add("complete", "Complete", () => p.completeTask(actor, api, row.targetId, shown), { primary: true, archive: true });
        if (shown.status !== "in-review") add("submit", "Submit for acceptance", () => p.submitTask(actor, api, row.targetId, shown), { button: true });
        if (!row.due) {
          menu.push(["Set due date", "calendar", () => {
            const card = this.cardOf(error);
            if (!card) throw new Error("This notification is no longer in the inbox.");
            require("../../orbit-core/ui/date-picker").openDatePicker(card, {
              reference: () => qs(card, '[data-action="complete"]'),
              onPick: due => this.rowAction(actor, api, error, async () => {
                await p.setDue(actor, api, row.targetId, due, shown);
                p.settleTodo(actor, row.id);
              }, `due:${due}`)({}),
            });
          }, "due"]);
        }
      } else openDoc(src);
    } else if (cat === "vote" || cat === "decision-edited") {
      const decs = p.decisionsApi(), dec = record(api, "decision", row.targetId), v = facts.voteShown || dec?.values, opts = Array.isArray(v?.options) ? v.options : [];
      const docPath = v?.document || row.sourcePath || "", own = record(api, "ballot", `${row.targetId}--${actor}`);
      const plain = !Object.keys(own?.conflicts || {}).length && facts.vote?.phase === "voting" && dec && !dec.archived && v.mode === "single"
        && !v.allowOther && opts.length >= 2 && opts.length <= 6
        && opts.every(o => typeof o?.id === "string" && o.id && o.id !== "other" && typeof o.label === "string") && typeof decs?.vote === "function";
      const openDec = (id, label, opts) => add(id, label, visit((_c, e) => p.openDecision(row.targetId, { ...(opts.ballot ? { ballot: true } : {}), sourcePath: docPath, event: e })), opts);
      if (plain) {
        const mine = own?.values && !own.values.withdrawn ? own.values.choices || [] : [];
        for (const o of opts) {
          const ctrl = add(`vote:${o.id}`, "", () => p.castVote(actor, api, row.targetId, [o.id], v), { button: true, archive: true, text: plainTitle(o.label, 40) || o.id });
          if (mine.includes(o.id)) { ctrl.classList.add("is-current"); sa(ctrl, "aria-pressed", "true"); }
        }
        openDec("vote", "Cast your vote", { ballot: true, icon: "vote", archive: true });
      } else if (decs) openDec("vote", "Cast your vote", { ballot: true, primary: true, archive: true });
      else openDoc(docPath);
    } else if (cat === "draft" || ((cat === "expired" || cat === "decision-close") && !facts.archived)) {
      const docPath = record(api, "decision", row.targetId)?.values?.document || row.sourcePath || "";
      if (p.decisionsApi()) {
        add(
          cat === "draft" ? "start" : "close", cat === "draft" ? "Start voting" : "End voting",
          visit((_c, e) => p.openDecision(row.targetId, { sourcePath: docPath, event: e })),
          { primary: true, archive: cat === "expired" },
        );
      } else openDoc(docPath);
    } else if (cat === "sync-conflict" && typeof p.syncApi()?.openConflict === "function") add("resolve", "Resolve", visit(() => p.openConflict(row.targetId)), { primary: true });
    else if (cat === "release-update") {
      const rel = p.releaseOf(row.targetId);
      if (rel?.prompt) {
        add("copy", "Copy update prompt", async ctrl => {
          const say = (l, title = "") => { if (ctrl) { ctrl.textContent = t(l); ctrl.title = title; this.defer(() => { if (ctrl.isConnected) { ctrl.textContent = t("Copy update prompt"); ctrl.title = ""; } }, 3000); } };
          try { await p.copyReleasePrompt(row.targetId); say("Copied"); } catch (e) { say("Could not copy", t(e?.message || "")); throw e; }
          return false;
        }, { primary: true });
      }
      btn(bar, "View release notes", this.rowAction(actor, api, error, visit((_c, e) => p.openRelease(row.targetId, "notes", e)), "notes"), { variant: "quiet", action: "notes" });
      if (rel?.guide) add("guide", "Open the update guide", visit((_c, e) => p.openRelease(row.targetId, "guide", e)), { icon: "book-open" });
      add("restart", "Restart Obsidian", async () => { await p.restartObsidian(); return false; }, { icon: "rotate-ccw" });
    } else if (cat === "comment-mention" || (row.sender && row.commentId)) openRem("reply", "Reply");
    if (row.kind === "page" && path) {
      add("history", "Review trajectory", visit(() => p.openHistory(path)), { icon: "git-graph" });
      if (typeof p.boardApi()?.openReviews === "function") add("board", "View on the board", visit(() => p.boardApi().openReviews(path)), { icon: "kanban-square" });
    }
  }
  decorate(body, api) {
    if (qs(body, ".orbit-mention") || typeof api?.renderPerson !== "function" || !body.textContent.includes("@")) return;
    const members = memberList(api), doc = body.ownerDocument;
    if (!members.length) return;
    const walker = doc.createTreeWalker(body, 4), texts = [];
    for (let tx = walker.nextNode(); tx; tx = walker.nextNode()) if (!tx.parentElement?.closest("a, pre, code, button, .math, mjx-container, .orbit-person")) texts.push(tx);
    for (const tx of texts) {
      const val = tx.textContent, spans = mentionSpans(val, members);
      if (!spans.length) continue;
      const frag = doc.createDocumentFragment();
      let off = 0;
      for (const sp of spans) {
        frag.appendChild(doc.createTextNode(val.slice(off, sp.from)));
        const wrap = doc.createElement("span");
        wrap.className = "orbit-mention";
        if (sp.all) node(wrap, "span", t("@All"), "orbit-person orbit-person-mention orbit-mention-all");
        else { try { api.renderPerson(wrap, sp.login, { mention: true }); } catch { wrap.textContent = val.slice(sp.from, sp.to); } }
        frag.appendChild(wrap);
        off = sp.to;
      }
      frag.appendChild(doc.createTextNode(val.slice(off)));
      tx.replaceWith(frag);
    }
  }
  fill(item) {
    if (!item.fill || !item.slot?.isConnected || item.filling || !this.data) return;
    const data = this.data, { row, todo } = item.fill;
    item.filling = this.plugin.excerptOf(row, data.api, this.texts, { todo }).then(src => {
      if (!this.alive || !item.slot.isConnected || data.api !== this.shownApi || !src?.text) return;
      item.node.dataset.source = src.sourcePath || "";
      return this.mount(item.slot, `${row.id}\0${src.sourcePath || ""}\0${src.text}\0${src.removed || ""}`, src, item.id, data.api);
    }).catch(() => {}).finally(() => { item.filling = null; });
  }
  mount(slot, key, source, id, api) {
    let entry = this.excerpts.get(key);
    if (!entry) {
      const doc = slot.ownerDocument, box = doc.createElement("div"), body = doc.createElement("div"), more = doc.createElement("button"), component = new Component();
      box.className = "orbit-notify-excerpt orbit-ui-clamp";
      body.className = "orbit-ui-markdown markdown-rendered";
      box.appendChild(body);
      if (source.removed) node(node(box, "p", undefined, "orbit-notify-removed"), "del", source.removed);
      body.textContent = plainText(source.text, 4000);
      more.type = "button";
      more.className = "orbit-ui-more";
      more.hidden = true;
      entry = { key, id, box, body, more, component, collapsed: 0, source: source.sourcePath || "" };
      onEl(more, "click", e => {
        e.stopPropagation();
        if (this.expanded.has(id)) this.expanded.delete(id); else this.expanded.add(id);
        entry.collapsed = 0;
        this.measure(entry);
      });
      this.excerpts.set(key, entry);
      this.addChild(component);
      this.bodies.set(body, entry);
      this.observer?.observe(body);
      const target = doc.createElement("div");
      entry.ready = this.rendering(() => (
        this.excerpts.has(key) ? MarkdownRenderer.render(this.app, escapeHtmlOutsideCode(source.text), target, source.sourcePath || "", component) : null
      )).then(() => {
        if (!this.excerpts.has(key)) return;
        sanitizeRenderedDom(target);
        for (const cb of qsa(target, "input[type=checkbox]")) { cb.disabled = true; cb.tabIndex = -1; }
        body.replaceChildren(...target.childNodes);
        this.decorate(body, api);
        this.measure(entry);
      }).catch(() => {});
    }
    const prev = this.byRow.get(id);
    this.byRow.set(id, key);
    if (entry.box.parentNode !== slot || entry.more.parentNode !== slot) slot.replaceChildren(entry.box, entry.more);
    if (prev && prev !== key) this.dropExcerpt(prev);
    this.measure(entry);
    return entry.ready;
  }
  rendering(task) {
    const q = this.renders;
    return new Promise((res, rej) => {
      const start = () => { q.running++; Promise.resolve().then(task).then(res, rej).finally(() => { q.running--; q.waiting.shift()?.(); }); };
      if (q.running < 3) start(); else q.waiting.push(start);
    });
  }
  measure(entry) { if (entry) { this.measuring.add(entry); this.measureFrame?.(); } }
  floor(pane) {
    if (!pane?.el?.isConnected) return;
    const first = [...pane.list.children].find(r => !hasCls(r, "is-leaving")), head = pane.el.firstElementChild;
    const v = `${Math.ceil((first ? rectOf(first).height : 0) + (head && head !== pane.body ? rectOf(head).height : 0) + 12)}px`;
    if (pane.el.style.getPropertyValue("--orbit-notify-pane-floor") !== v) pane.el.style.setProperty("--orbit-notify-pane-floor", v);
  }
  fitRow(line, group) {
    if (!group) return;
    const more = node(group, "span", "", "orbit-ui-recipients-more orbit-notify-fit-more");
    more.hidden = true;
    this.sized?.set(line, () => this.fit(line, group, more));
    this.sizes?.observe(line);
  }
  fit(line, group, more) {
    if (!line.isConnected) return void this.sizes?.unobserve(line);
    const chips = qsa(group, "[data-participant]");
    for (const c of chips) c.hidden = false;
    more.hidden = true;
    const room = line.clientWidth - [...line.children].filter(c => c !== group && !c.hidden).reduce((s, c) => s + rectOf(c).width + 8, 0);
    let used = 0, shown = 0;
    for (const c of chips) {
      const w = rectOf(c).width + 4;
      if (shown && used + w > room - (shown === chips.length - 1 ? 0 : 72)) break;
      used += w; shown++;
    }
    chips.forEach((c, i) => { c.hidden = i >= shown; });
    if (shown < chips.length) { more.textContent = t("+{count} more participants", { count: chips.length - shown }); more.hidden = false; }
  }
  measureAll() {
    const list = [...this.measuring].filter(e => e.box.isConnected);
    this.measuring.clear();
    for (const e of list) if (!this.expanded.has(e.id) || !e.collapsed) e.box.classList.remove("is-expanded");
    const sizes = list.map(e => ({ e, box: this.expanded.has(e.id) && e.collapsed ? e.collapsed : e.box.clientHeight, body: e.body.offsetHeight }));
    for (const { e, box, body } of sizes) {
      const exp = this.expanded.has(e.id), over = body > box + 2;
      e.collapsed = box;
      e.box.classList.toggle("is-expanded", exp);
      e.box.classList.toggle("is-clamped", over && !exp);
      e.more.hidden = !over;
      e.more.textContent = t(exp ? "Show less" : "Show more");
      sa(e.more, "aria-expanded", exp);
    }
  }
  dropExcerpt(key) {
    const e = this.excerpts.get(key);
    if (!e) return;
    this.observer?.unobserve(e.body);
    this.removeChild(e.component);
    e.box.remove();
    e.more.remove();
    this.excerpts.delete(key);
    this.measuring.delete(e);
    if (this.byRow.get(e.id) === key) this.byRow.delete(e.id);
  }
  sweep() {
    const panes = this.tabBoxes?.size ? [...this.tabBoxes.values()].flatMap(e => [...e.panes.values()]) : [...this.panes.values()];
    const drawn = new Set(panes.flatMap(p => [...p.drawn.keys()]));
    for (const [k, e] of [...this.excerpts]) if (!drawn.has(e.id) || this.byRow.get(e.id) !== k) this.dropExcerpt(k);
    const keys = new Set(panes.flatMap(p => [...p.drawn.values()].map(rec => rec.node.dataset.key)));
    for (const key of [...this.rowErrors.keys()]) if (!keys.has(key)) this.rowErrors.delete(key);
  }
  forget() {
    for (const k of [...this.excerpts.keys()]) this.dropExcerpt(k);
    this.resetPanes();
    for (const m of [this.excerpts, this.byRow, this.texts, this.expanded, this.rowErrors, this.replies]) m.clear();
    this.viewError = this.viewNote = "";
    this.shownApi = this.data = this.todoViewMemo = this.activityUnreadMemo = this.groupsMemo = null;
    this.stalled = 0;
    this.menus = new Map();
  }
  async onClose() {
    this.alive = false;
    this.reading = null;
    for (const id of [this.timer, this.retryTimer, ...this.timers]) clearTimeout(id);
    this.timer = this.retryTimer = null;
    this.timers.clear();
    for (const off of [...this.docCleanups]) off();
    this.docCleanups.clear();
    this.sleep();
    this.measureFrame?.cancel();
    this.observer?.disconnect();
    this.sizes?.disconnect();
    this.sizes = null;
    this.stopDrag?.();
    this.shell?.bar?.destroy?.();
    this.loads?.destroy();
    this.snapshotStore?.store.dispose();
    this.loads = this.snapshotStore = this.shell = null;
    this.endStart();
    this.forget();
    this.banners.clear();
    this.contentEl.replaceChildren();
  }
}

module.exports = { ReminderView };
