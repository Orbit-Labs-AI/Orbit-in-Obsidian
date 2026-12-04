"use strict";
const { ItemView, Menu, Component, MarkdownRenderer, Keymap } = require("obsidian");
const kit = require("../../orbit-collab-core/ui-kit");
const { sanitizeRenderedDom, escapeHtmlOutsideCode } = require("../../orbit-core/markdown/safe-markdown");
const { displayName, activityText, reminderText, quote, plainText, plainTitle } = require("../../orbit-collab-core/notifications");
const { MENTION_CATEGORIES, MENTION_REASONS, SECTION_INFO, todoSection, activitySection } = require("../../orbit-collab-core/notify-sections");
const { mentionSpans } = require("../../orbit-collab-core/markdown");
const { inStore } = require("../../orbit-collab-core/store-layout");
const { isPersonalTaskPath } = require("../../orbit-collab-core/personal-tasks");
const { t, language, registerCatalogs } = require("../../orbit-core/runtime/i18n");
const { relativeTime } = kit;
const { frameBatched } = require("../../orbit-collab-core/schedule");
const { PAGE, nextCount, sentinel } = require("../../orbit-collab-core/windowed-list");
const {
  VIEW, HOUR, DAY, NAME, ITEM, SHARE_MIN, PANE_MIN, PANE_STEP, PANES, SETTINGS_URL, NEEDS, STEPS, FEED_STATUS,
  EPOCH_EVENTS, workspaceQuiet, node, glyph, memberList, platform, record, reviewUi, dueText, safely, BoundedMap,
} = require("./common");
const { PROVIDED_KIND } = require("./providers");

const loadState = () => require("../../orbit-core/ui/load-state");
const loading = () => require("../../orbit-core/ui/loading");
const keyed = () => require("../../orbit-core/ui/keyed-list");
const snapshots = () => require("../../orbit-core/storage/view-snapshot");
const agentTags = () => require("../../orbit-core/collab/agent-tags");
const identities = () => require("../../orbit-core/collab/identities");
const documentState = () => require("../../orbit-core/collab/document-state");
const reviewState = () => require("../../orbit-core/collab/review-state");
const controls = () => require("../../orbit-core/ui/controls");

registerCatalogs([() => require("../../orbit-core/locales/shared/controls"), () => require("../../orbit-core/locales/shared/overlay")]);

const HELD_TEXTS = {
  task: ["This task cannot be read on this device.", "A newer Orbit build changed this task. Update Orbit to show it."],
  decision: ["This decision cannot be read on this device. A maintainer can find it in Rebuild caches and clean up.", "A newer Orbit build changed this decision. Update Orbit to show it."],
};
const heldText = (kind, hold) => t((HELD_TEXTS[kind] || HELD_TEXTS.task)[hold === "newer" ? 1 : 0]);
const PANE_LABELS = {
  ...Object.fromEntries(Object.entries(SECTION_INFO).map(([id, i]) => [id, [i.label, i.tone, i.describe]])),
  read: ["Read", "", "Activity you read or archived, newest first."],
  archived: ["Archived", "", "To-dos you archived and to-dos that settled elsewhere, kept for 30 days."],
};
const ACTIVITY_CHIPS = {
  comment: ["Comment", "pink"], edit: ["Changed", "yellow"], summary: ["Changed", "yellow"], assignment: ["Assigned", "blue"],
  task: ["Completed", "green"], decision: ["Decision", "purple"], agent: ["Agent", "accent"], release: ["Update", "accent"], notice: ["Notice", "gray"],
};
const isMentionRow = row => MENTION_CATEGORIES.includes(row.category) || MENTION_REASONS.includes(row.reason);
const activityChip = row => (isMentionRow(row) ? (row.reason === "decision-request" ? ["Request", "cyan"] : ["Mention", "cyan"]) : ACTIVITY_CHIPS[row.kind] || ["Notice", "gray"]);
const activityKind = row => (row.kind === PROVIDED_KIND ? PROVIDED_KIND : isMentionRow(row) ? (row.reason === "decision-request" ? "request" : "mention") : row.kind === "summary" ? "edit" : Object.hasOwn(ACTIVITY_CHIPS, row.kind) ? row.kind : "notice");
const PROVIDED_CHIPS = Object.freeze({ "review-request": ["Review requested", "accent"], "pull-request": ["Pull request", "purple"] });
const providedChip = row => (Object.hasOwn(PROVIDED_CHIPS, row.category) ? PROVIDED_CHIPS[row.category] : ["Update", "accent"]);
const PROVIDED_FACTS = Object.freeze({ target: null, item: "", note: "", section: "", title: "", sender: "", outcome: "", archived: false, review: null, context: Object.freeze([]) });

const INBOX_START_GRACE_MS = 60000, INBOX_FIRST_PAINT_ROWS = 24, INBOX_KEPT_ROWS = PAGE, INBOX_SKELETON_ROWS = 4;
const INBOX_SNAPSHOT_VERSION = 1, INBOX_SNAPSHOT_ROWS = 12, INBOX_TEXT_CACHE_FILES = 40;
const IDENTITY_NOT_READY = "Enable matching Orbit Identity and resolve its diagnostics to read notifications.";
const RENDERS = 3, SETTLE_MS = 400, RETRY_MS = 1500, STALL_MS = 4000, STALL_LIMIT = 30000, OPTION_MAX = 6;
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
const ENDED = { completed: ["Completed", "green"], submitted: ["Submitted for acceptance", "purple"], ended: ["Ended", "gray"], unassigned: ["No longer assigned", "gray"], removed: ["Removed", "gray"] };
const REVIEW_NOW = { pending: "Waiting for review in round {n}", "changes-requested": "Changes were requested in round {n}", revised: "Revised in round {n}, waiting for re-review", approved: "Approved in round {n}" };
const REVIEW_ACTIONS = { revised: "revised", approved: "approve", "changes-requested": "request-changes", pending: "reopen" };
const KIND_ICONS = { task: "list-todo", decision: "vote", page: "file-text", document: "message-square", notice: "triangle-alert", agent: "bot", sync: "git-merge", release: "package" };
const INTERACTIVE = "a, button, input, textarea, select, .orbit-mention, .orbit-person, [contenteditable]";
const VARIANTS = ["primary", "quiet", "soft", "danger", "link"];
const KEPT_ROW_ATTRIBUTES = new Set(["data-key", "style"]);

const selectedIn = el => safely(() => { const s = el.ownerDocument.getSelection?.(); return Boolean(s && !s.isCollapsed && String(s).trim() && (el.contains(s.anchorNode) || el.contains(s.focusNode))); }, false);
const selectionText = el => safely(() => String(el.ownerDocument.getSelection?.() || ""), "");
const reduced = el => Boolean(el.ownerDocument.defaultView?.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
const storedText = (v, max) => (typeof v === "string" ? v.slice(0, max) : "");
const todoKind = row => (Object.hasOwn(TODO, row.category) ? TODO[row.category] : row.kind === "decision" ? TODO.vote : row.kind === "page" ? TODO["page-review"] : row.kind === "document" ? TODO["comment-mention"] : TODO.assignment);
const overdue = row => row.reason === "Overdue" || row.category === "expired";
const urgency = (a, b) => Number(overdue(b)) - Number(overdue(a)) || todoKind(a)[2] - todoKind(b)[2] || String(a.due || "9").localeCompare(String(b.due || "9")) || String(a.title).localeCompare(String(b.title));
const sameItems = (a, b) => Array.isArray(a) && a.length === b.length && a.every((x, i) => x.key === b[i].key && x.sig === b[i].sig);

function iconButton(parent, name, label, onClick, className = "") {
  const cls = className.split(/\s+/).filter(Boolean);
  const el = kit.iconButton(parent, { icon: name, label: t(label), size: cls.includes("mod-small") ? "small" : undefined, onClick: e => { e.stopPropagation(); onClick(e); } });
  el.classList.add(...cls.filter(c => c !== "mod-small"));
  return el;
}

function textButton(parent, label, onClick, className = "") {
  const cls = className.split(/\s+/).filter(Boolean), variant = VARIANTS.filter(v => cls.includes(`mod-${v}`)).join(" ");
  const el = kit.button(parent, { label: t(label), size: "small", variant, onClick: e => { e.stopPropagation(); onClick(e); } });
  el.classList.add(...cls.filter(c => !VARIANTS.some(v => c === `mod-${v}`)));
  if (!label) el.classList.remove("mod-icon");
  return el;
}

function commentRef(row) {
  if (row?.kind === "comment" && row.topicKind === "document" && row.topicId && row.commentId) return { topicId: row.topicId, commentId: row.commentId };
  const r = row?.reminder;
  return r?.kind === "document" && r.targetId && r.commentId ? { topicId: r.targetId, commentId: r.commentId } : null;
}

function glueTail(meta, group = [...meta.children].find(c => c.classList.contains("orbit-ui-agent-tags"))) {
  const last = group?.lastElementChild;
  if (!last) return;
  let time = group.nextElementSibling;
  while (time?.hidden) time = time.nextElementSibling;
  if (!time?.classList.contains("orbit-notify-time")) return;
  const glue = meta.ownerDocument.createElement("span");
  glue.className = "orbit-notify-glue";
  group.appendChild(glue);
  glue.append(last, time);
  if (time.title) { time.setAttribute("aria-label", time.title); time.removeAttribute("title"); }
}

function storedRowModel(v) {
  if (!v || typeof v !== "object" || typeof v.id !== "string" || !v.id || v.id.length > 128) return null;
  return {
    id: v.id, kind: storedText(v.kind, 32), section: storedText(v.section, 32), read: v.read === true, todo: v.todo === true,
    chip: storedText(v.chip, 80), tone: storedText(v.tone, 24), title: storedText(v.title, 300), phrase: storedText(v.phrase, 300),
    at: Number.isSafeInteger(v.at) && v.at > 0 ? v.at : 0,
  };
}

function storedInboxModel(v) {
  if (!v || typeof v !== "object" || !Array.isArray(v.panes)) return null;
  const panes = v.panes.filter(p => p && typeof p.id === "string").map(p => ({
    id: p.id, open: p.open !== false, count: Number.isSafeInteger(p.count) && p.count >= 0 ? p.count : 0,
    rows: (Array.isArray(p.rows) ? p.rows : []).map(storedRowModel).filter(Boolean).slice(0, INBOX_SNAPSHOT_ROWS),
  }));
  return { tab: v.tab === "todo" ? "todo" : "activity", unread: Number.isSafeInteger(v.unread) ? v.unread : 0, todoUnread: Number.isSafeInteger(v.todoUnread) ? v.todoUnread : 0, panes };
}

function headline(parent, text, name, item, onItem = null) {
  for (const part of String(text).split(/([\u0001\u0002])/)) {
    if (part === NAME) node(parent, "strong", name, "orbit-notify-actor");
    else if (part === ITEM) {
      const el = node(parent, onItem ? "button" : "span", quote(item), "orbit-notify-item");
      if (onItem) { el.type = "button"; el.addEventListener("click", e => { e.stopPropagation(); onItem(e); }); }
    } else if (part) parent.appendChild(parent.ownerDocument.createTextNode(part));
  }
}

class ReminderView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    Object.assign(this, {
      plugin, alive: false, generation: 0, shell: null, viewError: "", viewNote: "",
      uid: `orbit-notify-${Math.random().toString(36).slice(2, 8)}`,
      excerpts: new Map(), byRow: new Map(), bodies: new WeakMap(), texts: new BoundedMap(INBOX_TEXT_CACHE_FILES),
      expanded: new Set(), records: new WeakMap(), banners: new Map(), loads: null, openedAt: 0, hasLive: false,
      startShown: "", startSkeleton: null, startProgress: null, snapshotStore: null, relabelNeeded: false,
      panes: new Map(), tabBoxes: new Map(), slots: new WeakMap(), measuring: new Set(),
      renders: { running: 0, waiting: [] }, scrolled: 0, gripping: false, stalled: 0,
      timers: new Set(), docCleanups: new Set(),
    });
  }
  getViewType() { return VIEW; }
  getDisplayText() { return t("Orbit notifications"); }
  getIcon() { return "bell"; }
  defer(fn, ms) {
    const id = setTimeout(() => { this.timers.delete(id); if (this.alive) fn(); }, ms);
    this.timers.add(id);
    return id;
  }

  async onOpen() {
    this.alive = true;
    this.openedAt = Date.now();
    this.contentEl.classList.add("orbit-notify-inbox");
    this.measureFrame = frameBatched(() => this.measureAll(), () => this.contentEl.ownerDocument?.defaultView);
    if (typeof ResizeObserver === "function") this.observer = new ResizeObserver(entries => { for (const e of entries) this.measure(this.bodies.get(e.target)); });
    for (const name of [...EPOCH_EVENTS.filter(n => n !== "orbit-language:changed"), "orbit-notify:changed"]) {
      this.registerEvent(this.app.workspace.on(name, d => { if (name === "orbit-workspace:changed" && workspaceQuiet(d)) return; this.queue(); }));
    }
    const shown = () => { if (this.redrawWhenShown && this.visible()) this.queue(); };
    for (const name of ["layout-change", "active-leaf-change", "resize"]) this.registerEvent(this.app.workspace.on(name, shown));
    if (this.contentEl.ownerDocument) this.registerDomEvent(this.contentEl.ownerDocument, "visibilitychange", shown);
    this.registerEvent(this.app.workspace.on("orbit-language:changed", () => { this.relabelNeeded = true; this.queue(); }));
    this.opening = true;
    void this.render();
  }

  visible() {
    const el = this.contentEl;
    return safely(() => el.isConnected !== false && (typeof el.isShown !== "function" || el.isShown()) && el.ownerDocument?.hidden !== true, true);
  }
  queue(delay = 60) {
    if (!this.alive) return;
    if (!this.visible()) { this.redrawWhenShown = true; clearTimeout(this.timer); this.sleep(); return; }
    this.redrawWhenShown = false;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => { const wait = this.busy(); if (wait > 0) this.queue(wait); else void this.render(); }, delay);
  }
  busy() { const idle = Date.now() - this.scrolled; return (this.gripping || this.pressing) && idle < 10000 ? SETTLE_MS : Math.max(0, SETTLE_MS - idle); }

  render(immediate = false) {
    if (!this.alive) return Promise.resolve();
    this.openedAt ||= Date.now();
    if (this.relabelNeeded) this.relabel();
    if (this.opening) { this.opening = false; this.paintStart(this.ensureShell()); }
    if (!this.visible()) { this.redrawWhenShown = true; return Promise.resolve(); }
    return this.update(immediate);
  }

  ensureShell() { return this.shell?.list.isConnected ? this.shell : (this.shell = this.build()); }
  relabel() {
    this.relabelNeeded = false;
    this.resetShell(false);
  }
  resetShell(full) {
    this.shell?.bar?.destroy?.();
    this.contentEl.replaceChildren();
    this.shell = null;
    if (full) { this.forget(); this.hasLive = false; this.actor = undefined; }
    else { this.resetPanes(); this.shownApi = this.data = null; }
    this.endStart();
    this.banners.clear();
    this.startShown = "";
  }
  liveActor() { return safely(() => this.plugin.provider()?.getActor?.() || "", ""); }
  snapshotFor(actor) {
    if (!actor || typeof this.app?.saveLocalStorage !== "function" || typeof this.app?.loadLocalStorage !== "function") return null;
    if (this.snapshotStore?.actor !== actor) {
      this.snapshotStore?.store.dispose();
      this.snapshotStore = { actor, store: snapshots().viewSnapshot(this.app, { plugin: this.plugin.manifest?.id || "orbit-notify", view: "inbox", account: actor, version: INBOX_SNAPSHOT_VERSION }) };
    }
    return this.snapshotStore.store;
  }

  paintStart(shell) {
    const actor = this.liveActor(), stored = this.startShown === "stored" ? null : storedInboxModel(this.snapshotFor(actor)?.read()?.model);
    if (stored) { this.paintStored(shell, stored, actor); return; }
    if (this.startShown) return;
    this.startShown = "skeleton";
    this.startSkeleton = loading().skeleton(shell.list, { shape: "cards", count: INBOX_SKELETON_ROWS });
  }

  paintStored(shell, stored, actor) {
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
    shell.tabs.set(tab);
    shell.tabs.setCount("activity", stored.unread || "");
    shell.tabs.setCount("todo", stored.todoUnread || "");
    let opened = 0;
    for (const entry of stored.panes) {
      const pane = this.panes.get(entry.id);
      if (!pane) continue;
      const open = entry.open && entry.rows.length > 0;
      this.paneState(pane, Math.max(entry.count, entry.rows.length), open);
      if (!open) continue;
      opened++;
      pane.keyed ||= this.rowList(pane);
      void pane.keyed.set(entry.rows.map(r => ({ id: r.id, key: `stored:${r.id}`, sig: "stored", stored: r })));
    }
    box.classList.toggle("is-collapsed", !opened);
    this.inert(box);
    this.startProgress = loading().progressLine(list, { label: t("Loading…") });
  }

  storedRow(stored) {
    const { item, main } = this.row(stored.id, `is-card is-snapshot ${stored.read ? "is-read" : "is-unread"}${stored.todo ? " is-todo" : ""}`, stored.section);
    item.dataset.kind = stored.kind;
    item.tabIndex = -1;
    item.removeAttribute("role");
    item.setAttribute("aria-hidden", "true");
    const top = node(main, "div", undefined, "orbit-notify-card-top");
    if (stored.chip) controls().chip(top, { text: stored.chip, tone: stored.tone || "gray" }).classList.add("orbit-notify-kind");
    node(top, "span", stored.title, "orbit-notify-card-title");
    const meta = node(main, "div", undefined, "orbit-ui-meta orbit-notify-meta");
    if (stored.phrase) node(meta, "span", stored.phrase, "orbit-notify-phrase");
    if (stored.at) this.time(meta, stored.at);
    return item;
  }

  endStart() { this.startSkeleton?.remove(); this.startSkeleton = null; this.startProgress?.done(); this.startProgress = null; }
  identityEnabled() { const en = this.app?.plugins?.enabledPlugins; return typeof en?.has === "function" ? en.has("orbit-identity") : true; }
  starting(err) {
    if (this.hasLive || Date.now() - this.openedAt >= INBOX_START_GRACE_MS || !this.identityEnabled()) return false;
    return !err || err.notReady === true || err.code === loadState().LOAD_TIMEOUT_CODE || !safely(() => this.plugin.provider());
  }
  waitForIdentity() { clearTimeout(this.retryTimer); this.retryTimer = setTimeout(() => this.queue(), RETRY_MS); }

  async update(immediate) {
    const generation = ++this.generation;
    let live = null, liveActor = null;
    const read = () => { live = safely(() => this.plugin.provider()); liveActor = safely(() => live?.getActor() || null); };
    const kept = () => { read(); return Boolean(live && liveActor && liveActor === this.actor && this.shell?.list.isConnected && this.data) && !(this.stalled && Date.now() - this.stalled > STALL_LIMIT); };
    read();
    if (!safely(() => this.plugin.current(liveActor, live), false) && kept()) return this.stall();
    if (this.actor && liveActor !== this.actor) this.wipe();
    this.loads ||= loadState().createLoadState();
    const loaded = await this.loads.request(() => this.plugin.snapshot(), { quiet: true, coalesce: true });
    if (!this.alive || generation !== this.generation) return;
    let rows = [], error = "", actor, api;
    if (loaded.phase === "error" || !loaded.value) {
      if (kept()) return this.stall();
      if (this.starting(loaded.error)) { this.paintStart(this.ensureShell()); return this.waitForIdentity(); }
      error = IDENTITY_NOT_READY;
    } else ({ rows, actor, api } = loaded.value);
    if (this.actor && actor !== this.actor) this.wipe();
    this.actor = actor;
    this.stalled = 0;
    clearTimeout(this.retryTimer);
    if (!error) this.hasLive = true;
    const shell = this.ensureShell(), plugin = this.plugin, now = Date.now(), d = new Date(now);
    const dayStamp = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`, rev = plugin.markRevision || 0;
    const activity = error ? [] : plugin.activityEntries(actor, api, rows);
    const lists = error ? { open: [], archived: [] } : plugin.todoList(rows, api, actor, now);
    const seen = error ? new Map() : plugin.arrivals(actor, lists.open);
    let todoModel = this.todoViewMemo;
    if (!todoModel || error || todoModel.lists !== lists || todoModel.seen !== seen || todoModel.actor !== actor || todoModel.rev !== rev) {
      const late = r => !r.ended && overdue(r);
      const todo = error ? [] : lists.open.map(r => ({ ...r, at: seen.get(r.id) })).sort((a, b) => Number(late(b)) - Number(late(a)) || b.at - a.at || urgency(a, b));
      todoModel = { lists, seen, actor, rev, todo, todoUnread: error ? 0 : todo.filter(r => !plugin.todoRead(r.id, actor)).length };
      if (!error) this.todoViewMemo = todoModel;
    }
    let unreadModel = this.activityUnreadMemo;
    if (!unreadModel || error || unreadModel.activity !== activity) {
      unreadModel = { activity, unread: error ? 0 : activity.filter(r => !r.read).length };
      if (!error) this.activityUnreadMemo = unreadModel;
    }
    const data = {
      actor, api, error, activity, todo: todoModel.todo, archived: lists.archived, tab: plugin.tab(), epoch: plugin.epoch,
      rev, now, dayStamp, unread: unreadModel.unread, todoUnread: todoModel.todoUnread, roster: memberList(api),
      failed: error ? 0 : plugin.failures(actor), generation,
    };
    if (!error) {
      await plugin.warmCommentThreads(activity);
      if (!this.alive || generation !== this.generation) return;
    }
    this.renderHeader(shell, data);
    this.renderStatus(shell, data);
    if (!error) plugin.publishSections(actor, data.todo, activity, api);
    if (!immediate && this.busy() > 0) { this.queue(this.busy()); return; }
    this.renderList(shell, data);
  }

  wipe() { this.resetShell(true); }
  sleep() { clearInterval(this.clock); this.clock = null; }
  stall() {
    this.stalled ||= Date.now();
    clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(() => this.queue(), RETRY_MS);
    const status = this.shell?.status;
    if (!status || Date.now() - this.stalled < STALL_MS || status.querySelector(".is-stalled")) return;
    const item = node(status, "span", undefined, "orbit-notify-status-item is-warning is-stalled");
    glyph(item, "loader", "");
    node(item, "span", t("Waiting for Orbit Identity. The list updates when it is ready."));
    status.hidden = false;
  }

  build() {
    this.shell?.bar?.destroy?.();
    const root = this.contentEl;
    root.replaceChildren();
    const header = node(root, "div", undefined, "orbit-notify-header"), bar = kit.toolbar(header);
    const tabs = kit.segmented(bar.start, {
      label: t("Notifications"), value: this.plugin.tab(), onChange: id => this.select(id),
      options: [{ id: "activity", label: t("Activity"), count: "" }, { id: "todo", label: t("To-do"), count: "" }],
    });
    tabs.el.classList.add("orbit-notify-tabs");
    for (const el of tabs.el.querySelectorAll(":scope > button")) {
      el.dataset.tab = el.dataset.id;
      el.id = `${this.uid}-tab-${el.dataset.id}`;
      el.setAttribute("aria-controls", `${this.uid}-list`);
    }
    const action = (icon, label, run, fold, cls = "") => {
      const el = iconButton(bar.end, icon, label, e => this.act(e.currentTarget, run), cls);
      el.dataset.fold = fold;
      return el;
    };
    const readAll = action("check-check", "Mark all as read", () => (this.plugin.tab() === "todo" ? this.plugin.markAllTodosRead() : this.plugin.markAllRead()), "4");
    const refresh = action("refresh-cw", "Refresh", () => this.plugin.refresh({ force: true }), "3", "orbit-notify-refresh");
    action("megaphone", "Team activity", () => this.plugin.openBulletin({ focus: true }), "2", "orbit-notify-bulletin-button");
    action("settings", "Notification settings", () => this.plugin.openSettings(), "1");
    const status = node(header, "div", undefined, "orbit-notify-status"), attention = node(header, "div", undefined, "orbit-notify-attention");
    const list = node(root, "div", undefined, "orbit-notify-list");
    list.id = `${this.uid}-list`;
    list.setAttribute("role", "region");
    this.wire(list);
    bar.fit();
    return { bar, readAll, refresh, tabs, status, attention, list };
  }

  trackDocUp(doc, onDone) {
    const off = () => {
      this.docCleanups.delete(off);
      doc.removeEventListener("pointerup", up, true);
      doc.removeEventListener("pointercancel", up, true);
    };
    const up = () => { off(); onDone(); };
    this.docCleanups.add(off);
    doc.addEventListener("pointerup", up, true);
    doc.addEventListener("pointercancel", up, true);
  }

  wire(list) {
    const source = el => el.closest?.(".orbit-notify-row")?.dataset.source || "";
    const moved = () => { this.scrolled = Date.now(); };
    const release = () => { if (this.gripping) { this.gripping = false; moved(); } };
    for (const n of ["wheel", "scroll", "touchmove"]) list.addEventListener(n, moved, { capture: true, passive: true });
    list.addEventListener("touchstart", () => { this.gripping = true; moved(); }, { passive: true });
    for (const n of ["touchend", "touchcancel"]) list.addEventListener(n, release, { passive: true });
    list.addEventListener("mousedown", e => { if (e.button === 1 && e.target.closest?.(".orbit-notify-row")) e.preventDefault(); });
    list.addEventListener("pointerdown", () => {
      this.pressSelection = selectionText(list);
      this.pressing = true;
      moved();
      this.trackDocUp(list.ownerDocument, () => { this.defer(() => { this.pressing = false; }, 0); });
    }, { capture: true });
    list.addEventListener("pointerdown", e => {
      const box = e.target;
      if (typeof box?.matches !== "function" || !box.matches(".orbit-ui-pane-body, .orbit-notify-list") || e.offsetX < box.clientWidth) return;
      this.gripping = true;
      moved();
      this.trackDocUp(list.ownerDocument, release);
    });
    list.addEventListener("click", e => {
      const link = e.target.closest?.("a.internal-link");
      if (!link) return;
      e.preventDefault();
      e.stopPropagation();
      void this.app.workspace.openLinkText(link.dataset.href || link.getAttribute("href") || "", source(link), Keymap?.isModEvent?.(e) || false);
    });
    list.addEventListener("mouseover", e => {
      const link = e.target.closest?.("a.internal-link");
      if (link) this.app.workspace.trigger("hover-link", { event: e, source: VIEW, hoverParent: this, targetEl: link, linktext: link.dataset.href || link.getAttribute("href") || "", sourcePath: source(link) });
    });
    list.addEventListener("keydown", e => {
      const row = e.target.closest?.(".orbit-notify-row");
      if (!row || e.target !== row || !["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
      const rows = [...list.querySelectorAll(".orbit-notify-row")].filter(i => i.getClientRects().length), idx = rows.indexOf(row);
      const next = e.key === "Home" ? rows[0] : e.key === "End" ? rows.at(-1) : rows[idx + (e.key === "ArrowDown" ? 1 : -1)];
      if (next) { e.preventDefault(); next.focus(); }
    });
  }

  select(id) { if (this.plugin.tab() !== id) { this.plugin.setTab(id); void this.render(true); } }

  renderHeader(shell, data) {
    if (!shell.readAll.classList.contains("is-pressed")) shell.readAll.disabled = !(data.tab === "todo" ? data.todoUnread : data.unread);
    const drawn = `${data.tab}\u0000${data.unread || ""}\u0000${data.todoUnread || ""}`;
    if (shell.headerDrawn === drawn) return;
    shell.headerDrawn = drawn;
    shell.tabs.set(data.tab);
    shell.tabs.setCount("activity", data.unread || "");
    shell.tabs.setCount("todo", data.todoUnread || "");
    shell.list.setAttribute("aria-labelledby", `${this.uid}-tab-${data.tab}`);
    shell.bar.fit();
  }

  renderStatus(shell, data) {
    const { status, attention } = shell, plugin = this.plugin, items = [];
    const add = (icon, text, tone, title = "") => items.push([icon, t(text), tone, title]);
    const state = plugin.bannerState(), [icon, text, tone] = BANNER_STATUS[state] || BANNER_STATUS.unavailable;
    if (tone === "warning") add(icon, text, tone);
    const feed = FEED_STATUS[plugin.feed?.status?.state] || FEED_STATUS.idle, accountError = plugin.account?.store?.lastError;
    if (accountError) add("cloud-off", "Your read marks could not be saved for your other devices", "warning", String(accountError?.message || accountError));
    if (plugin.feed?.status?.catchingUp) add("history", "Loading the last 30 days of activity…", "", plugin.feedDetails());
    else if (feed[1] !== "ok") add("git-branch", feed[0], feed[1], plugin.feedDetails());
    const drawn = JSON.stringify(items);
    if (shell.statusDrawn !== drawn || status.querySelector(".is-stalled")) {
      shell.statusDrawn = drawn;
      status.replaceChildren();
      for (const [ic, txt, tn, title] of items) {
        const el = node(status, "span", undefined, `orbit-notify-status-item${tn ? ` is-${tn}` : ""}`);
        glyph(el, ic, "");
        node(el, "span", txt);
        if (title) el.title = title;
      }
      status.hidden = !status.childElementCount;
    }
    this.syncBanners(attention, this.notices(data, state));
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
        const shown = controls().banner(box, { tone: notice.tone, text: notice.lines.filter(Boolean), actions, live: true, closeLabel: t("Dismiss"), onClose: notice.dismiss ? e => entry.notice.dismiss?.(e) : undefined });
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
    if (data.error) return [{ key: "identity", tone: "error", lines: [t(data.error)] }];
    const p = this.plugin, os = platform(), list = [];
    const act = (l, task, primary = false) => [l, e => this.act(e.currentTarget, task), primary];
    const settings = (primary = false) => (SETTINGS_URL[os] ? [act("Open System Settings", () => p.openSystemSettings(), primary)] : []);
    if (this.viewError) list.push({ key: "view-error", tone: "error", lines: [t(this.viewError)], dismiss: () => { this.viewError = ""; this.queue(); } });
    if (this.viewNote) list.push({ key: "view-note", tone: "info", lines: [this.viewNote], dismiss: () => { this.viewNote = ""; this.queue(); } });
    if (p.lastError && p.lastError !== this.viewError) list.push({ key: "plugin-error", tone: "error", lines: [t(p.lastError)], dismiss: () => { p.lastError = ""; this.queue(); } });
    const bannerByState = {
      default: { tone: "info", lines: [t("System notifications are not on yet. Turn them on to get a banner when someone mentions or replies to you.")], actions: [act("Enable system notifications", () => p.permission(), true)] },
      denied: { tone: "warning", lines: [t("Obsidian is not allowed to send notifications."), t(STEPS[os])], actions: settings(true) },
      pending: { tone: "info", lines: [t("Test banner sent. Did you see it?")], actions: [act("I saw it", () => p.confirmBanner(true), true), act("I did not", () => p.confirmBanner(false))] },
      missed: { tone: "warning", lines: [t(STEPS[os]), QUIET_HOURS[os] && t(QUIET_HOURS[os])], actions: [...settings(true), act("Test again", () => p.sendTest())] },
      untested: { tone: "info", lines: [t(NEEDS[os]), t("Send a test banner once to check this device.")], actions: [act("Send test banner", () => p.sendTest(), true), ...settings()] },
    };
    if (bannerByState[state]) list.push({ key: "banners", ...bannerByState[state] });
    if (data.failed) list.push({ key: "failed", tone: "warning", lines: [t("{count} banners could not be sent. The notifications are still here.", { count: data.failed })], actions: [act("Retry", () => p.retry(), true)] });
    if (p.feed?.status?.state === "unavailable") list.push({ key: "feed", tone: "warning", lines: [t("Git activity is unavailable. Reminders still arrive."), t(p.feed.status.reason)], actions: [act("Retry", () => p.refresh({ force: true }))] });
    return list;
  }

  act(control, task) {
    this.viewError = "";
    return loading().runBusy(control?.nodeType === 1 ? control : null, () => task())
      .catch(e => { if (this.alive) this.viewError = e?.message || "Orbit notifications are unavailable."; })
      .finally(() => { if (this.alive) void this.render(true); });
  }

  rowAction(actor, api, error, callback) {
    return event => {
      const ctrl = event?.currentTarget?.nodeType === 1 ? event.currentTarget : null;
      const row = ctrl?.classList.contains("orbit-notify-row") ? ctrl : null;
      if (row?.orbitRunning) return row.orbitRunning;
      error.textContent = "";
      const run = loading().runBusy(row ? null : ctrl, async () => {
        if (!this.plugin.sameIdentity(actor, api)) throw new Error("Identity changed. Refresh before acting on notifications.");
        const result = await callback(ctrl, event?.type ? event : null);
        if (typeof result?.note === "string" && this.alive) this.viewNote = result.note;
        this.plugin.changed();
        if (this.alive) void this.render(true);
      }).catch(e => { if (this.alive) this.live(error, ".orbit-notify-row-error").textContent = t(e?.message || "Orbit notifications are unavailable."); });
      if (!row) return run;
      row.orbitRunning = run;
      return run.finally(() => { if (row.orbitRunning === run) row.orbitRunning = null; });
    };
  }

  live(el, selector) {
    if (el.isConnected) return el;
    const id = el.closest?.(".orbit-notify-row")?.dataset.id;
    const row = id && [...(this.shell?.list.querySelectorAll(".orbit-notify-row") || [])].find(i => i.dataset.id === id);
    return row?.querySelector(selector) || el;
  }

  renderList(shell, data) {
    const list = shell.list, doc = list.ownerDocument;
    this.data = data;
    this.endStart();
    if (data.error) {
      this.resetPanes();
      this.menus = new Map();
      list.replaceChildren();
      node(list, "div", t("Notifications appear here once Orbit Identity is ready."), "orbit-ui-empty");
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
    let tabEntry = this.tabBoxes.get(data.tab), built = false;
    if (!tabEntry?.box) {
      built = true;
      if (this.box?.isConnected) { for (const p of this.panes.values()) p.savedScrollTop = p.body.scrollTop; this.box.remove(); }
      list.querySelector(":scope > .orbit-ui-empty")?.remove();
      this.panes = new Map();
      const box = this.buildPanes(list, data.tab);
      tabEntry = { box, panes: this.panes };
      this.tabBoxes.set(data.tab, tabEntry);
      this.box = box;
      list.dataset.tab = data.tab;
    } else if (tabChanged || !tabEntry.box.isConnected) {
      if (this.box && this.box !== tabEntry.box && this.box.isConnected) { for (const p of this.panes.values()) p.savedScrollTop = p.body.scrollTop; this.box.remove(); }
      list.querySelector(":scope > .orbit-ui-empty")?.remove();
      this.box = tabEntry.box;
      this.panes = tabEntry.panes;
      if (!this.box.isConnected) list.insertBefore(this.box, list.firstElementChild || null);
      if (tabChanged) for (const p of this.panes.values()) if (Number.isFinite(p.savedScrollTop) && Math.abs(p.body.scrollTop - p.savedScrollTop) > 0.5) p.body.scrollTop = p.savedScrollTop;
      list.dataset.tab = data.tab;
    }
    const groups = this.groups(data);
    const plan = [...groups].map(([id, rows]) => [id, rows, rows.length > 0 && this.plugin.paneOpen(data.tab, id, id === PANES[data.tab].last)]);
    const plannedItems = new Map();
    if (!built && !tabChanged && this.reconcile === ReminderView.prototype.reconcile) {
      let unchanged = true;
      for (const [id, rows, open] of plan) {
        const pane = this.panes.get(id);
        if (!pane || pane.folding || pane.open !== open || pane.total !== rows.length) { unchanged = false; break; }
        if (!open) continue;
        const count = Math.min(Math.max(pane.count, Math.min(PAGE, rows.length)), rows.length);
        const used = new Set(), items = rows.slice(0, count).map(r => this.rowItem(r, data, used));
        if (!pane.keyed || !sameItems(pane.lastItems, items)) { unchanged = false; break; }
        plannedItems.set(id, items);
      }
      if (unchanged) {
        this.times(list);
        this.tick();
        this.writeSnapshot(data);
        return;
      }
    }
    const active = doc.activeElement, focus = list.contains(active) ? this.focusPoint(list, active) : null;
    const places = built ? new Map() : this.places(list), top = built ? 0 : list.scrollTop;
    const firstPaint = Math.max(1, Math.ceil(INBOX_FIRST_PAINT_ROWS / Math.max(1, plan.filter(([, , open]) => open).length)));
    let opened = 0;
    for (const [id, rows, open] of plan) {
      const pane = this.panes.get(id), emptying = !open && !rows.length && pane.open && (pane.drawn.size > 0 || Boolean(pane.folding));
      this.paneState(pane, rows.length, open || emptying);
      if (open) { opened++; this.reconcile(pane, rows, data, places.get(id), firstPaint, plannedItems.get(id)); }
      else this.clearPane(pane);
      if (emptying) this.foldWhenLeft(pane);
    }
    this.menus = new Map([...this.panes.values()].flatMap(p => [...p.drawn].map(([id, i]) => [id, i.menus])));
    this.box.classList.toggle("is-collapsed", !opened);
    list.querySelector(":scope > .orbit-notify-panes-empty")?.remove();
    if (!opened) {
      const box = node(list, "div", undefined, "orbit-notify-panes-empty"), any = [...groups.values()].some(r => r.length);
      if (data.tab === "todo") this.empty(box, "circle-check", any ? "Nothing to do. Archived to-dos stay below for 30 days." : "Nothing to do: tasks assigned to you, votes and pages to review appear here.");
      else this.empty(box, "bell", any ? "No unread activity." : "No new activity: mentions, discussions, progress, edits and notices for you appear here.");
    }
    this.inert(this.box);
    if (top && Math.abs(list.scrollTop - top) > 0.5) list.scrollTop = top;
    if (places.size) this.restore(list, places);
    if (focus) this.refocus(list, focus);
    this.times(list);
    this.tick();
    this.sweep();
    for (const p of this.panes.values()) for (const i of p.drawn.values()) if (i.near || i.local) this.fill(i);
    this.writeSnapshot(data);
  }

  writeSnapshot(data) {
    const store = this.snapshotFor(data.actor);
    if (!store || !this.box?.isConnected) return;
    const panes = [];
    for (const p of this.panes.values()) {
      const rows = [];
      if (p.open) for (const rec of p.drawn.values()) {
        if (rows.length >= INBOX_SNAPSHOT_ROWS) break;
        const stored = this.rowSnapshot(rec.node);
        if (stored) rows.push(stored);
      }
      panes.push({ id: p.id, open: Boolean(p.open), count: p.total || 0, rows });
    }
    store.write({ tab: data.tab, unread: data.unread || 0, todoUnread: data.todoUnread || 0, panes });
  }

  rowSnapshot(row) {
    if (!row?.isConnected || row.classList.contains("is-conflict") || row.classList.contains("is-snapshot") || row.dataset.kind === PROVIDED_KIND) return null;
    const top = row.querySelector(".orbit-notify-card-top"), title = top?.querySelector(".orbit-notify-card-title"), lead = top?.firstElementChild;
    if (!title) return null;
    const chip = lead && lead !== title ? lead : null, time = row.querySelector(".orbit-notify-meta .orbit-notify-time[data-at]");
    return storedRowModel({
      id: row.dataset.id, kind: row.dataset.kind, section: row.dataset.section, read: row.classList.contains("is-read"), todo: row.classList.contains("is-todo"),
      chip: chip?.textContent || "", tone: chip?.dataset.tone || "", title: title.textContent, phrase: row.querySelector(".orbit-notify-phrase")?.textContent || "", at: Number(time?.dataset.at) || 0,
    });
  }

  groups(data) {
    this.groupsMemo ||= new Map();
    const cached = this.groupsMemo.get(data.tab);
    if (cached && cached.actor === data.actor && cached.epoch === data.epoch && cached.rev === data.rev
      && (data.tab === "todo" ? cached.todo === data.todo && cached.archived === data.archived : cached.activity === data.activity)) return cached.groups;
    const { sections, last } = PANES[data.tab], groups = new Map([...sections, last].map(id => [id, []]));
    if (data.tab === "todo") { for (const r of data.todo) groups.get(todoSection(r) || "tasks").push(r); groups.get(last).push(...data.archived); }
    else for (const e of data.activity) groups.get(e.read ? last : activitySection(e))?.push(e);
    this.groupsMemo.set(data.tab, { actor: data.actor, epoch: data.epoch, rev: data.rev, todo: data.todo, archived: data.archived, activity: data.activity, groups });
    return groups;
  }

  buildPanes(list, tab) {
    const { sections, last } = PANES[tab], box = node(list, "div", undefined, "orbit-ui-panes orbit-notify-panes");
    for (const id of [...sections, last]) {
      if (box.childElementCount) this.divider(box, id);
      const el = node(box, "section", undefined, "orbit-ui-pane orbit-notify-pane");
      el.dataset.pane = id;
      const header = this.paneHeader(el, tab, id), body = node(el, "div", undefined, "orbit-ui-pane-body orbit-notify-pane-body");
      body.id = `${this.uid}-pane-${id}`;
      header.element.setAttribute("aria-controls", body.id);
      const rows = node(body, "div", undefined, "orbit-notify-rows");
      rows.setAttribute("role", "list");
      rows.setAttribute("aria-labelledby", `${this.uid}-pane-title-${id}`);
      const pane = { id, tab, el, header, body, list: rows, count: PAGE, drawn: new Map(), rows: [], fresh: 0, end: null, near: null, keyed: null, total: 0, lastItems: null };
      const Observer = el.ownerDocument.defaultView?.IntersectionObserver;
      if (typeof Observer === "function") {
        pane.near = new Observer(entries => {
          for (const e of entries) { const i = this.slots.get(e.target); if (i) { i.near = e.isIntersecting; if (i.near) this.fill(i); } }
        }, { root: body, rootMargin: "300px 0px" });
      }
      body.addEventListener("scroll", () => { if (pane.fresh && !body.scrollTop) { pane.fresh = 0; this.chip(pane); } }, { passive: true });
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
    header.element.setAttribute("aria-expanded", String(open));
    if (count) { header.element.removeAttribute("aria-disabled"); header.element.tabIndex = 0; }
    else { header.element.setAttribute("aria-disabled", "true"); header.element.tabIndex = -1; }
    pane.open = Boolean(open);
    pane.total = count;
  }

  foldWhenLeft(pane) {
    if (pane.folding) return;
    const { nextFrame } = require("../../orbit-core/runtime/frame"), win = pane.el.ownerDocument.defaultView;
    const step = () => {
      if (!this.alive || pane.total) { pane.folding = false; return; }
      if (pane.list.querySelector(".is-leaving")) { nextFrame(win, step); return; }
      pane.folding = false;
      this.paneState(pane, 0, false);
    };
    pane.folding = true;
    nextFrame(win, step);
  }

  clearPane(pane) {
    void pane.keyed?.set([]);
    pane.drawn.clear();
    pane.rows = [];
    pane.lastItems = null;
    pane.count = PAGE;
    pane.fresh = 0;
    this.chip(pane);
    pane.end?.disconnect();
    pane.end = null;
  }

  resetPanes() {
    const seen = new Set(this.panes.values());
    if (this.tabBoxes) {
      for (const e of this.tabBoxes.values()) { for (const p of e.panes.values()) seen.add(p); e.box?.remove?.(); }
      this.tabBoxes.clear();
    }
    for (const p of seen) { p.keyed?.dispose(); p.keyed = null; p.lastItems = null; p.near?.disconnect(); p.end?.disconnect(); }
    this.panes = new Map();
    this.box = null;
  }

  reconcile(pane, rows, data, place = null, firstPaint = INBOX_FIRST_PAINT_ROWS, prebuilt = null) {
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
    pane.drawn = this.drawnOf(pane, items);
    this.chip(pane);
    if (!pane.end) pane.end = sentinel(pane.body, { root: pane.body, more: () => this.grow(pane), label: left => t("Show {count} older", { count: left }) });
    pane.end.update(total - pane.count, { after: drawing });
    return drawing;
  }

  rowList(pane) {
    return keyed().keyedList(pane.list, {
      key: i => i.key, sig: i => i.sig,
      create: (i, { context }) => this.createRow(pane, i, context),
      update: (el, i, { context }) => this.updateRow(pane, el, i, context),
      discard: row => this.releaseRow(pane, row),
      motion: { followers: () => this.followersOf(pane) },
      keep: INBOX_KEPT_ROWS,
    });
  }
  followersOf(pane) { const out = []; for (let el = pane.el.nextElementSibling; el; el = el.nextElementSibling) out.push(el); return out; }
  drawnOf(pane, items) {
    const drawn = new Map();
    for (const i of items) { const row = pane.keyed.nodeOf(i.key), rec = row && this.records.get(row); if (rec) drawn.set(i.id, rec); }
    return drawn;
  }

  rowKey(row, data) {
    if (data.tab === "todo") return `todo:${row.id}`;
    if (row.reminder) {
      const rem = row.reminder;
      if (rem.commentId) return `comment:${rem.commentId}`;
      const src = record(data.api, "task", rem.targetId)?.source;
      return src?.path && Number.isSafeInteger(src.line) ? `mention:${src.path}:${src.line + 1}` : `entry:${row.id}`;
    }
    const first = (row.rows || [row]).at(-1);
    if (first.kind === "comment" && first.commentId) return `comment:${first.commentId}`;
    if (first.kind === "mention" && first.path && first.line > 0) return `mention:${first.path}:${first.line}`;
    return `entry:${first.id}`;
  }

  rowItem(row, data, used = null) {
    const facts = this.factsOf(row, data);
    let key = this.rowKey(row, data);
    if (used) { if (used.has(key)) key = `entry:${row.id}`; used.add(key); }
    return { id: row.id, key, row, facts, sig: data.tab === "todo" ? this.todoSignature(row, data, facts) : this.activitySignature(row, data, facts) };
  }

  factsOf(row, data) {
    if (row.kind === PROVIDED_KIND && data.tab !== "todo") return PROVIDED_FACTS;
    if (data.tab === "todo") return this.plugin.facts(row, false, data.api);
    return row.reminder ? this.plugin.facts(row.reminder, false, data.api) : this.plugin.facts(row, true, data.api);
  }

  commentThreadOf(row) {
    const ref = commentRef(row), th = ref ? this.plugin.commentThread(ref.topicId) : null;
    return th && !th.deleted && th.comments.some(i => i.id === ref.commentId && !i.deleted) ? th : null;
  }

  cardShell(row, data, { cls, section, kind, read, open, archive, unread, slot = true, bar = true }) {
    const { item, main } = this.row(row.id, `is-card ${cls} ${read ? "is-read" : "is-unread"}`.trim(), section);
    item.dataset.kind = kind;
    if (!read) {
      const dot = node(item, "span", undefined, "orbit-ui-dot orbit-notify-dot");
      dot.setAttribute("aria-label", t("Unread"));
      dot.setAttribute("role", "img");
    }
    const error = node(main, "p", undefined, "orbit-notify-row-error");
    error.setAttribute("role", "alert");
    const mk = fn => (fn ? this.rowAction(data.actor, data.api, error, fn) : null);
    const top = node(main, "div", undefined, "orbit-notify-card-top");
    main.insertBefore(top, error);
    const meta = node(main, "div", undefined, "orbit-ui-meta orbit-notify-meta");
    main.insertBefore(meta, error);
    const slotEl = slot ? node(main, "div", undefined, "orbit-notify-excerpt-slot") : null;
    if (slotEl) main.insertBefore(slotEl, error);
    const barEl = bar ? node(main, "div", undefined, "orbit-notify-todo-actions") : null;
    if (barEl) main.insertBefore(barEl, error);
    return { item, main, top, meta, error, slot: slotEl, bar: barEl, open: mk(open), archive: mk(archive), unread: mk(unread) };
  }

  finishCard(item, main, bar, error, menu, open, { archive = null, read = false, clickable = true } = {}) {
    if (archive) {
      if (!read) textButton(bar, "Archive", archive, "mod-primary").dataset.action = "archive";
      else bar.remove();
    }
    this.overflow(main, menu, error);
    item.classList.add("has-overflow");
    if (clickable) this.clickable(item, open);
    else item.classList.add("is-static");
  }

  commentCard(row, data, thread) {
    const { actor, api } = data, plugin = this.plugin, ids = (row.rows || [row]).map(i => i.id), ref = commentRef(row);
    const target = { ...row, topicKind: "document", topicId: ref.topicId, commentId: ref.commentId };
    const comment = thread.comments.find(i => i.id === ref.commentId), anchor = thread.anchor || {};
    const { item, main, top, meta, error, bar, open, archive, unread } = this.cardShell(row, data, {
      cls: "is-comment", section: row.read ? "read" : activitySection(row), kind: activityKind(row), read: row.read, slot: false,
      open: (_c, e) => plugin.openCommentThread(actor, target, api, e), archive: () => plugin.markActivity(ids, true), unread: () => plugin.markActivity(ids, false),
    });
    item.dataset.thread = thread.id;
    item.dataset.comment = comment.id;
    const [chip, tone] = activityChip(row);
    controls().chip(top, { text: t(chip), tone }).classList.add("orbit-notify-kind");
    const title = node(top, "span", (thread.document?.path || thread.path || row.path || "").split("/").at(-1).replace(/\.md$/i, "") || t("Untitled"), "orbit-notify-card-title");
    this.label(item, title);
    if (thread.path) title.title = thread.path;
    if (thread.document && documentState().DOCUMENT_STATE_LOOKS[thread.document.state]) documentState().documentStateChip(top, thread.document);
    if (!agentTags().renderAgentTags(meta, { agent: comment.agent, authors: comment.authors, members: data.roster })) node(meta, "strong", displayName(comment.author, data.roster), "orbit-notify-actor");
    this.time(meta, Date.parse(comment.createdAt || "") || row.at);
    glueTail(meta);
    const I = identities();
    const people = [...new Map(thread.comments.filter(i => !i.deleted).map(i => I.identityOfAuthors(i.authors, i.agent || null, i.author)).filter(Boolean).map(id => [I.identityId(id), id])).values()];
    main.insertBefore(node(main, "p", plainText(comment.body, 600), "orbit-notify-comment-text"), bar);
    const passage = anchor.quote || anchor.original || "";
    if (passage) main.insertBefore(node(main, "blockquote", plainText(passage, 300), "orbit-notify-excerpt orbit-notify-comment-quote"), bar);
    const headings = (anchor.headings || []).map(e => (typeof e === "string" ? e : e?.text || "")).filter(Boolean);
    const place = [headings.join(" › "), Number.isInteger(anchor.startLine) ? t("Line {line}", { line: anchor.startLine }) : ""].filter(Boolean).join(" · ");
    if (place) main.insertBefore(node(main, "div", place, "orbit-ui-meta orbit-notify-comment-place"), bar);
    if (ids.length > 1 || people.length > 1) {
      const line = node(main, "div", undefined, "orbit-ui-meta orbit-notify-thread-line");
      main.insertBefore(line, bar);
      if (ids.length > 1) node(line, "span", t("+{count} more", { count: ids.length - 1 }), "orbit-notify-more");
      if (people.length > 1) agentTags().renderParticipants(line, people, { actor, members: data.roster, shown: people.length });
    }
    textButton(bar, "Reply", () => this.openComposer(target, data, main, error, comment), "mod-primary").dataset.action = "reply";
    if (!row.read) textButton(bar, "Archive", archive).dataset.action = "archive";
    const resolved = thread.state === "resolved", root = thread.comments[0], owner = Boolean(root && (root.author === actor || root.authors?.includes(actor)));
    const resolve = this.rowAction(actor, api, error, () => plugin.resolveCommentThread(target, !resolved));
    if (resolved) controls().chip(top, { text: t("Resolved"), tone: "green", size: "s" }).classList.add("orbit-notify-kind");
    this.finishCard(item, main, bar, error, [
      ["Open", "arrow-up-right", () => open({}), "open"],
      ...(owner ? [[resolved ? "Reopen" : "Resolve", resolved ? "rotate-ccw" : "check", () => resolve({}), resolved ? "reopen" : "resolve"]] : []),
      row.read ? ["Mark as unread", "circle-dot", () => unread({}), "unread"] : ["Archive", "archive", () => archive({}), "archive"],
    ], open);
    if (plugin.replyDrafts?.has(comment.id)) this.openComposer(target, data, main, error, comment, { focus: false });
    return { node: item, fill: null };
  }

  openComposer(row, data, main, error, comment, { focus = true } = {}) {
    const plugin = this.plugin, drafts = (plugin.replyDrafts ||= new Map());
    let box = main.querySelector(".orbit-notify-composer");
    if (!box) {
      box = node(main, "div", undefined, "orbit-notify-composer");
      main.insertBefore(box, error);
      const field = node(box, "textarea", undefined, "orbit-notify-composer-input");
      field.rows = 2;
      field.value = drafts.get(comment.id) || "";
      field.placeholder = t("Reply to {name}", { name: displayName(comment.author, data.roster) });
      field.setAttribute("aria-label", t("Reply"));
      const close = () => { drafts.delete(comment.id); box.remove(); };
      const send = this.rowAction(data.actor, data.api, error, async () => { const text = field.value.trim(); if (text) { await plugin.replyToComment(row, text); close(); } });
      field.addEventListener("input", () => drafts.set(comment.id, field.value));
      field.addEventListener("keydown", e => {
        if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); e.stopPropagation(); send({}); }
        else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); }
      });
      const actions = node(box, "div", undefined, "orbit-notify-todo-actions");
      textButton(actions, "Send", send, "mod-primary").dataset.action = "send";
      textButton(actions, "Cancel", close).dataset.action = "cancel";
      drafts.set(comment.id, field.value);
    }
    if (focus) box.querySelector("textarea")?.focus();
  }

  activitySignature(row, data, facts) {
    const p = this.plugin, th = this.commentThreadOf(row);
    if (th) {
      const c = th.comments.find(i => i.id === commentRef(row).commentId), a = th.anchor || {};
      return JSON.stringify([
        "c", language(), data.dayStamp, row.id, Boolean(row.read), (row.rows || []).map(i => i.id), th.path, th.state || "",
        c.body, c.author, c.authors, c.agent, c.createdAt, a.quote || a.original || "", a.headings || [], a.startLine ?? null,
        displayName(c.author, data.roster), th.document?.state || "", th.document?.path || "", th.comments.map(i => [i.author, i.authors, i.agent, Boolean(i.deleted)]),
      ]);
    }
    const rem = row.reminder || null;
    const sender = rem ? displayName(rem.sender || facts.sender, data.roster, rem.agent === true) : displayName(row.sender, data.roster, row.agent === true && row.kind !== "agent");
    const head = rem ? "" : row.rows ? p.headRow(row)?.id || "" : row.id;
    const nr = row.kind === "agent" ? p.noticeOfAgentRow(data.actor, row) : row.kind === "message" ? p.noticeOf(row)?.record || null : null;
    const notice = nr ? [nr.id, p.noticeRecipientsOf(nr).map(i => identities().identityKey(i)), p.noticeSendersOf(nr).map(i => identities().identityKey(i))] : "";
    return JSON.stringify([
      "a", language(), data.dayStamp, row.id, row.kind, row.reason, row.category, Boolean(row.read), row.at, row.count, row.path, row.line,
      row.delivery, row.summary, row.title, row.added, row.removed, (row.rows || []).map(i => i.id), rem?.id || "", rem?.title || "",
      rem?.reason || "", facts.item, facts.note, facts.section, facts.title, facts.outcome, facts.archived, facts.target?.unavailable,
      facts.target?.gone, facts.target?.held, facts.target?.state?.state, facts.target?.state?.path, facts.context, sender, head, notice,
    ]);
  }

  todoSignature(row, data, facts) {
    const { api, actor } = data, p = this.plugin, rc = p.delivery?.receipt(actor, row.id);
    const tk = row.kind === "task" ? record(api, "task", row.targetId) : null, dec = row.kind === "decision" ? record(api, "decision", row.targetId) : null;
    const bal = dec ? record(api, "ballot", `${row.targetId}--${actor}`) : null, rel = row.kind === "release" ? p.releaseOf(row.targetId) : null;
    const board = p.boardApi(), decs = p.decisionsApi(), sync = p.syncApi(), path = this.taskNotePath(row);
    return JSON.stringify([
      "t", language(), data.dayStamp, row.id, row.kind, row.category, row.title, row.reason, row.due, row.ended, row.archivedAt, row.settled, row.held, row.round,
      facts.item, facts.sender, facts.archived, facts.review?.state, facts.review?.round, facts.review?.next, facts.review?.incomplete, facts.vote?.phase, facts.vote?.tally?.voters, facts.vote?.total, facts.context,
      p.todoRead(row.id), rc?.status || "", rc?.until > data.now ? rc.until : 0,
      tk && [tk.values?.status, tk.values?.priority, tk.values?.due, tk.source?.path || "", tk.assignees || null],
      dec && [dec.values?.status, dec.values?.mode, dec.values?.allowOther, dec.values?.options, dec.values?.document, Boolean(dec.archived)],
      bal && [bal.values?.choices, bal.values?.withdrawn, Object.keys(bal.conflicts || {})],
      displayName(row.sender || facts.sender, data.roster, row.agent === true),
      rel && [rel.title || "", Boolean(rel.prompt), Boolean(rel.guide)],
      row.kind === "page" ? p.pageTarget(row.targetId, api) : "",
      path && [p.allowed(path, api), Boolean(this.app.vault.getAbstractFileByPath(path))],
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
    const menus = building.get(item.id) || [], prev = pane.drawn.get(item.id);
    const rec = { id: item.id, key: item.sig, node: built.node, slot: built.node.querySelector(".orbit-notify-excerpt-slot"), fill: built.fill, menus, near: Boolean(prev?.near), local: item.row?.kind === "message" };
    this.records.set(built.node, rec);
    if (rec.slot) { this.slots.set(rec.slot, rec); this.cached(rec.slot, item.id); pane.near?.observe(rec.slot); }
    pane.drawn.set(item.id, rec);
    (this.menus ||= new Map()).set(item.id, menus);
    return built.node;
  }

  releaseRow(pane, row) {
    const rec = this.records.get(row);
    if (!rec) return;
    this.records.delete(row);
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

  chip(pane) { pane.header.fresh.set(pane.fresh); }
  times(root) {
    for (const el of root.querySelectorAll(".orbit-notify-time[data-at]")) {
      const at = Number(el.dataset.at), txt = el.dataset.template ? t(el.dataset.template, { time: relativeTime(at) }) : relativeTime(at);
      if (el.textContent !== txt) el.textContent = txt;
    }
  }
  tick() {
    if (this.clock) return;
    this.clock = setInterval(() => { if (!this.alive || !this.visible()) { this.sleep(); this.redrawWhenShown = true; return; } if (this.shell) this.times(this.shell.list); }, 60000);
  }

  places(list) {
    const map = new Map();
    for (const pane of list.querySelectorAll(".orbit-ui-pane[data-pane]")) {
      const body = pane.classList.contains("is-folded") ? null : pane.querySelector(".orbit-ui-pane-body");
      if (!body?.scrollTop) continue;
      const edge = body.getBoundingClientRect().top;
      const row = [...body.querySelectorAll(".orbit-notify-row")].find(i => !i.classList.contains("is-leaving") && i.getBoundingClientRect().bottom > edge + 1);
      map.set(pane.dataset.pane, { top: body.scrollTop, id: row?.dataset.id || "", offset: row ? row.getBoundingClientRect().top - edge : 0 });
    }
    return map;
  }

  restore(list, places) {
    for (const pane of list.querySelectorAll(".orbit-ui-pane[data-pane]")) {
      const place = places.get(pane.dataset.pane), body = pane.querySelector(".orbit-ui-pane-body");
      if (!place || !body) continue;
      const row = place.id && [...body.querySelectorAll(".orbit-notify-row")].find(i => i.dataset.id === place.id);
      const top = Math.max(0, row ? body.scrollTop + (row.getBoundingClientRect().top - body.getBoundingClientRect().top) - place.offset : place.top);
      if (Math.abs(top - body.scrollTop) > 0.5) body.scrollTop = top;
    }
  }

  focusPoint(list, active) {
    const row = active.closest?.(".orbit-notify-row");
    if (!row) return ["pane", "divider"].includes(active.dataset?.action) ? { pane: active.dataset.pane || "", action: active.dataset.action } : null;
    const rows = [...list.querySelectorAll(".orbit-notify-row")].filter(i => i.getClientRects().length), idx = rows.indexOf(row);
    return { id: row.dataset.id, key: row.dataset.key || "", section: row.dataset.section, action: active === row ? "" : active.dataset?.action || "", near: [rows[idx + 1], rows[idx - 1]].filter(Boolean).map(i => i.dataset.id) };
  }

  refocus(list, focus) {
    const hdr = pane => [...list.querySelectorAll('[data-action="pane"]')].find(i => i.dataset.pane === pane && i.tabIndex >= 0);
    if (focus.pane !== undefined) {
      const same = [...list.querySelectorAll(`[data-action="${focus.action}"]`)].find(i => i.dataset.pane === focus.pane && i.tabIndex >= 0);
      (same || hdr(focus.pane) || list.querySelector('[data-action="pane"][tabindex="0"]'))?.focus({ preventScroll: true });
      return;
    }
    const vis = id => [...list.querySelectorAll(".orbit-notify-row")].find(i => i.dataset.id === id && i.getClientRects().length);
    const row = (focus.key && [...list.querySelectorAll(".orbit-notify-row")].find(i => i.dataset.key === focus.key && i.getClientRects().length)) || vis(focus.id);
    if (row) { ((focus.action && row.querySelector(`[data-action="${focus.action}"]`)) || row).focus({ preventScroll: true }); return; }
    (focus.near.map(vis).find(Boolean) || hdr(focus.section) || list.querySelector('[data-action="pane"][tabindex="0"]'))?.focus({ preventScroll: true });
  }

  empty(parent, icon, text) { const b = node(parent, "div", undefined, "orbit-ui-empty orbit-notify-empty"); glyph(b, icon, ""); node(b, "p", t(text)); }

  paneHeader(pane, tab, id) {
    const [label, tone, describe] = PANE_LABELS[id] || [id, "", ""], el = node(pane, "div", undefined, "orbit-ui-pane-header orbit-notify-pane-header");
    el.dataset.action = "pane";
    el.dataset.pane = id;
    el.setAttribute("role", "button");
    if (describe) el.title = t(describe);
    const title = node(el, "span", t(label), tone ? "orbit-ui-chip orbit-notify-pane-chip" : "orbit-ui-pane-title");
    title.id = `${this.uid}-pane-title-${id}`;
    if (tone) title.dataset.tone = tone;
    const count = node(el, "span", "", "orbit-ui-count");
    const fresh = controls().newItemsPill(el, {
      onClick: () => { const s = this.panes.get(id); if (s) { s.fresh = 0; this.chip(s); s.body.scrollTo?.({ top: 0, behavior: reduced(s.body) ? "auto" : "smooth" }); } },
    });
    fresh.el.classList.add("orbit-notify-new");
    const toggle = () => { if (el.getAttribute("aria-disabled") !== "true") { this.plugin.setPaneOpen(tab, id, el.getAttribute("aria-expanded") !== "true"); void this.render(true); } };
    el.addEventListener("click", toggle);
    el.addEventListener("keydown", e => { if ((e.key === "Enter" || e.key === " ") && e.target === el) { e.preventDefault(); toggle(); } });
    return { element: el, count, fresh };
  }

  divider(box, id) {
    const line = node(box, "div", undefined, "orbit-ui-pane-divider");
    line.dataset.action = "divider";
    line.dataset.pane = id;
    line.setAttribute("role", "separator");
    line.setAttribute("aria-orientation", "horizontal");
    line.setAttribute("aria-label", t("Drag to resize the sections"));
    return line;
  }

  pair(box, line) {
    const panes = [...box.querySelectorAll(":scope > .orbit-ui-pane")], open = p => !p.classList.contains("is-folded"), idx = panes.indexOf(line.nextElementSibling);
    return { above: panes.slice(0, idx).reverse().find(open), below: panes.slice(idx).find(open) };
  }

  inert(box) {
    for (const line of box.querySelectorAll(":scope > .orbit-ui-pane-divider")) {
      const { above, below } = this.pair(box, line), live = Boolean(above && below);
      line.classList.toggle("is-inert", !live);
      line.tabIndex = live ? 0 : -1;
      if (live) {
        const a = Number(above.style.flexGrow) || 1, b = Number(below.style.flexGrow) || 1;
        line.removeAttribute("aria-hidden");
        line.setAttribute("aria-valuenow", String(Math.round((100 * a) / (a + b))));
      } else line.setAttribute("aria-hidden", "true");
    }
  }

  resizable(box, tab) {
    for (const line of box.querySelectorAll(":scope > .orbit-ui-pane-divider")) {
      line.setAttribute("aria-valuemin", "0");
      line.setAttribute("aria-valuemax", "100");
      const share = p => Number(p.style.flexGrow) || 1;
      const val = (a, b) => line.setAttribute("aria-valuenow", String(Math.round((100 * share(a)) / (share(a) + share(b)))));
      const resize = (s, delta) => {
        const total = s.a + s.b, sum = s.sa + s.sb, h = Math.min(Math.max(s.a + delta, PANE_MIN), Math.max(PANE_MIN, total - PANE_MIN));
        const next = Math.min(Math.max((sum * h) / total, SHARE_MIN), sum - SHARE_MIN);
        s.above.style.flexGrow = String(next);
        s.below.style.flexGrow = String(sum - next);
        val(s.above, s.below);
      };
      const measure = () => { const { above, below } = this.pair(box, line); return above && below ? { above, below, a: above.getBoundingClientRect().height, b: below.getBoundingClientRect().height, sa: share(above), sb: share(below) } : null; };
      const save = ({ above, below }) => this.plugin.setPaneShares(tab, { [above.dataset.pane]: share(above), [below.dataset.pane]: share(below) });
      line.addEventListener("pointerdown", e => {
        const start = e.button === 0 ? measure() : null;
        if (!start) return;
        e.preventDefault();
        const y = e.clientY;
        safely(() => line.setPointerCapture(e.pointerId));
        line.classList.add("is-dragging");
        box.classList.add("is-resizing");
        const move = n => resize(start, n.clientY - y);
        const up = () => stop(true), cancel = () => stop(false), esc = k => { if (k.key === "Escape") { k.preventDefault(); k.stopPropagation(); stop(false); } };
        const stop = commit => {
          this.stopDrag = null;
          line.removeEventListener("pointermove", move);
          line.removeEventListener("pointerup", up);
          line.removeEventListener("pointercancel", cancel);
          line.ownerDocument.removeEventListener("keydown", esc, true);
          line.classList.remove("is-dragging");
          box.classList.remove("is-resizing");
          if (commit) save(start);
          else { start.above.style.flexGrow = String(start.sa); start.below.style.flexGrow = String(start.sb); val(start.above, start.below); }
        };
        this.stopDrag = () => stop(false);
        line.addEventListener("pointermove", move);
        line.addEventListener("pointerup", up);
        line.addEventListener("pointercancel", cancel);
        line.ownerDocument.addEventListener("keydown", esc, true);
      });
      line.addEventListener("keydown", e => {
        if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
        const s = measure();
        if (s) { e.preventDefault(); resize(s, e.key === "ArrowUp" ? -PANE_STEP : PANE_STEP); save(s); }
      });
      line.addEventListener("dblclick", () => {
        const p = measure();
        if (p) { p.above.style.flexGrow = p.below.style.flexGrow = String((p.sa + p.sb) / 2); val(p.above, p.below); save(p); }
      });
    }
  }

  row(id, cls, section) {
    const item = this.contentEl.ownerDocument.createElement("div");
    item.className = `orbit-notify-row ${cls}`.trim();
    item.dataset.id = id;
    item.dataset.section = section;
    item.tabIndex = 0;
    item.setAttribute("role", "listitem");
    return { item, main: node(item, "div", undefined, "orbit-notify-main") };
  }
  label(item, line) { line.id = `${this.uid}-${item.dataset.id.slice(0, 16)}`; item.setAttribute("aria-labelledby", line.id); }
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
    item.addEventListener("click", e => { if (e.button === 0) go(e); });
    item.addEventListener("auxclick", e => { if (e.button === 1) { e.preventDefault(); go(e); } });
    item.addEventListener("keydown", e => { if (e.key === "Enter" && e.target === item && item.orbitOpen) { e.preventDefault(); item.orbitOpen(e); } });
  }

  updateRow(pane, el, item, data) {
    const fresh = this.createRow(pane, item, data);
    if (!el || !fresh || fresh === el || item.stored || el.classList.contains("is-snapshot") || fresh.classList.contains("is-snapshot") || el.classList.contains("is-leaving")) return fresh;
    this.releaseRow(pane, el);
    for (const n of el.getAttributeNames()) if (!KEPT_ROW_ATTRIBUTES.has(n) && !fresh.hasAttribute(n)) el.removeAttribute(n);
    for (const n of fresh.getAttributeNames()) if (!KEPT_ROW_ATTRIBUTES.has(n)) el.setAttribute(n, fresh.getAttribute(n));
    el.replaceChildren(...fresh.childNodes);
    if (fresh.orbitOpen) this.clickable(el, fresh.orbitOpen); else el.orbitOpen = null;
    const rec = this.records.get(fresh);
    if (rec) { this.records.delete(fresh); rec.node = el; this.records.set(el, rec); }
    return el;
  }

  context(meta, parts = []) {
    for (const part of parts) {
      if (Array.isArray(part.size)) {
        const size = node(meta, "span", undefined, "orbit-notify-size");
        size.title = t("{added} lines added, {removed} removed", { added: part.size[0], removed: part.size[1] });
        node(size, "span", `+${part.size[0]}`, "is-added");
        node(size, "span", `−${part.size[1]}`, "is-removed");
        continue;
      }
      const el = node(meta, "span", part.text, part.tone ? "orbit-ui-chip" : part.fluid ? "orbit-notify-fluid" : "");
      if (part.tone) el.dataset.tone = part.tone;
    }
  }

  activityRow(row, data, facts = this.factsOf(row, { ...data, tab: "activity" })) {
    if (row.kind === PROVIDED_KIND) return this.providedRow(row, data);
    if (row.kind === "message") return this.messageRow(row, data);
    const thread = this.commentThreadOf(row);
    if (thread) return this.commentCard(row, data, thread);
    const { actor, api } = data, plugin = this.plugin, rem = row.reminder || null, ids = (row.rows || [row]).map(i => i.id);
    const target = facts.target || { kind: rem?.kind || "none" }, gone = Boolean(target.gone);
    const { item, main, top, meta, error, bar, open, archive, unread } = this.cardShell(row, data, {
      cls: gone ? "is-gone" : "", section: row.read ? "read" : activitySection(row), kind: activityKind(row), read: row.read,
      open: (_c, e) => (rem ? plugin.openMention(actor, row, api, e) : plugin.openActivity(actor, row, api, e)),
      archive: () => plugin.markActivity(ids, true), unread: () => plugin.markActivity(ids, false),
    });
    const page = row.kind === "edit" && row.change ? this.rowAction(actor, api, error, (_c, e) => plugin.openActivity(actor, row, api, e, { page: true })) : null;
    const [chip, tone] = activityChip(row), pill = node(top, "span", t(chip), "orbit-ui-chip orbit-notify-kind");
    pill.dataset.tone = tone;
    const title = node(top, "span", this.activityTitle(row, facts, target), "orbit-notify-card-title");
    this.label(item, title);
    if (target.path) title.title = target.path;
    if (target.state) documentState().documentStateChip(top, target.state);
    if (target.held) item.classList.add("is-held");
    const report = row.kind === "agent" ? plugin.noticeOfAgentRow(actor, row) : null;
    let people = null;
    if (report) {
      const senders = plugin.noticeSendersOf(report);
      people = senders.length > 1 ? agentTags().renderSenders(meta, senders, { actor, members: data.roster }) : agentTags().renderAgentTags(meta, { agent: report.agent, authors: report.authors, members: data.roster });
      people = agentTags().renderRecipients(meta, plugin.noticeRecipientsOf(report), { actor, members: data.roster }) || people;
    }
    if (row.kind !== "notice") {
      const phrase = report ? node(main, "div", undefined, "orbit-notify-summary") : node(meta, "span", undefined, "orbit-notify-phrase");
      if (report) main.insertBefore(phrase, main.querySelector(".orbit-notify-excerpt-slot"));
      if (rem) headline(phrase, reminderText(rem, NAME, "", facts), displayName(rem.sender || facts.sender, data.roster, rem.agent === true), "");
      else headline(phrase, activityText(row, NAME, "", facts), displayName(row.sender, data.roster, row.agent === true && row.kind !== "agent"), "");
      if (report) phrase.title = phrase.textContent;
    }
    this.time(meta, row.at);
    if (!rem) this.context(meta, facts.context);
    if (row.count > 1 && row.kind !== "summary") node(meta, "span", t("+{count} more", { count: row.count - 1 }), "orbit-notify-more");
    if (gone) node(meta, "span", t("Content deleted"), "orbit-notify-gone");
    if (row.delivery === "failed") node(meta, "span", t("Banner not delivered"), "orbit-notify-warning");
    if (people) glueTail(meta, people);
    const menu = [];
    if (page) menu.push(["View changes", "git-compare", () => open({}), "open"], ["Open page", "file-text", () => page({}), "page"]);
    else if (row.kind !== "notice") menu.push([rem?.category === "comment-mention" || row.kind === "comment" ? "Reply" : "Open", rem?.category === "comment-mention" || row.kind === "comment" ? "reply" : "arrow-up-right", () => open({}), "open"]);
    menu.push(row.read ? ["Mark as unread", "circle-dot", () => unread({}), "unread"] : ["Archive", "archive", () => archive({}), "archive"]);
    this.finishCard(item, main, bar, error, menu, open, { archive, read: row.read, clickable: row.kind !== "notice" });
    return { node: item, fill: rem ? { row: rem, todo: true } : gone ? null : { row: row.rows ? plugin.headRow(row) : row, todo: false } };
  }

  providedRow(row, data) {
    const { actor, api } = data, plugin = this.plugin;
    const { item, main, top, meta, error, bar, open, archive, unread } = this.cardShell(row, data, {
      cls: "", section: row.read ? "read" : activitySection(row), kind: PROVIDED_KIND, read: row.read, slot: false,
      open: (_c, e) => plugin.openProvided(actor, row, api, e), archive: () => plugin.markActivity([row.id], true), unread: () => plugin.markActivity([row.id], false),
    });
    const [chip, tone] = providedChip(row);
    controls().chip(top, { text: t(chip), tone }).classList.add("orbit-notify-kind");
    this.label(item, node(top, "span", plainTitle(row.title, 120) || t("Untitled"), "orbit-notify-card-title"));
    if (row.reason) node(meta, "span", row.reason, "orbit-notify-phrase");
    this.time(meta, row.at);
    this.finishCard(item, main, bar, error, [["Open", "arrow-up-right", () => open({}), "open"], row.read ? ["Mark as unread", "circle-dot", () => unread({}), "unread"] : ["Archive", "archive", () => archive({}), "archive"]], open, { archive, read: row.read });
    return { node: item, fill: null };
  }

  messageRow(row, data) {
    const { actor, api } = data, plugin = this.plugin, notice = plugin.noticeOf(row)?.record || null, everyone = row.reason === "notice-everyone";
    const { item, main, top, meta, error, bar, open, archive, unread } = this.cardShell(row, data, {
      cls: "", section: row.read ? "read" : activitySection(row), kind: "message", read: row.read,
      open: (_c, e) => plugin.openActivity(actor, row, api, e), archive: () => plugin.markActivity([row.id], true), unread: () => plugin.markActivity([row.id], false),
    });
    controls().chip(top, { text: t(everyone ? "Announcement" : "Message"), tone: everyone ? "accent" : "blue" }).classList.add("orbit-notify-kind");
    this.label(item, node(top, "span", notice ? notice.title || plainTitle(notice.body, 120) : t("Notice"), "orbit-notify-card-title"));
    const system = Boolean(notice) && require("../../orbit-core/collab/notices").systemNotice(notice), senders = notice && !system ? plugin.noticeSendersOf(notice) : [];
    let people = senders.length > 1 ? agentTags().renderSenders(meta, senders, { actor, members: data.roster }) : notice && !system ? agentTags().renderAgentTags(meta, { agent: notice.agent, authors: notice.authors, members: data.roster }) : null;
    if (!people) node(meta, "strong", system ? t("Orbit") : displayName(row.sender, data.roster), "orbit-notify-actor");
    if (notice) people = agentTags().renderRecipients(meta, plugin.noticeRecipientsOf(notice), { actor, members: data.roster }) || people;
    else node(meta, "span", everyone ? t("To everyone") : t("To you"), "orbit-notify-phrase");
    this.time(meta, row.at);
    if (people) glueTail(meta, people);
    this.finishCard(item, main, bar, error, [["Open the message board", "messages-square", () => open({}), "open"], row.read ? ["Mark as unread", "circle-dot", () => unread({}), "unread"] : ["Archive", "archive", () => archive({}), "archive"]], open, { archive, read: row.read });
    return { node: item, fill: notice ? { row, todo: false } : null };
  }

  activityTitle(row, facts, target) {
    if (row.reminder) return plainTitle(facts.item || row.reminder.title || "", 120) || t("Untitled");
    if (row.kind === "notice") return activityText(row, "");
    if (target.held) return heldText(target.kind, target.held);
    if (target.unavailable && !target.gone && target.kind === "page" && (target.state?.path || target.path)) {
      const name = plainTitle(String(target.state?.path || target.path).split("/").at(-1).replace(/\.md$/i, ""), 120);
      return !name ? t("Page no longer available") : target.state ? name : `${name} · ${t("Page no longer available")}`;
    }
    if (target.unavailable && !target.gone) return t(target.kind === "task" ? "Task no longer available" : target.kind === "decision" ? "Decision no longer available" : "Page no longer available");
    const name = plainTitle(facts.note || facts.item || facts.title || "", 120);
    return (facts.section ? `${name} › ${facts.section}` : name) || t("Untitled");
  }

  pageTopic(meta, path, unavailable, open) {
    if (unavailable) { node(meta, "span", t("Page no longer available"), "orbit-notify-gone"); return; }
    const link = node(meta, "button", undefined, "orbit-notify-topic");
    link.type = "button";
    glyph(link, KIND_ICONS.page, "");
    const parts = path.replace(/\.md$/i, "").split("/");
    parts.forEach((p, i) => { if (i) node(link, "span", "›", "orbit-notify-crumb-sep"); node(link, "span", p, i < parts.length - 1 ? "orbit-notify-crumb-folder" : "orbit-notify-crumb-page"); });
    link.title = path;
    link.addEventListener("click", e => { e.stopPropagation(); open(e); });
  }

  todoRow(row, data, facts = this.plugin.facts(row, false, data.api)) {
    const { actor, api } = data, plugin = this.plugin, archived = Boolean(row.archivedAt), ended = row.ended || "", read = archived || plugin.todoRead(row.id);
    const [chip, tone] = row.kind === PROVIDED_KIND ? providedChip(row) : todoKind(row), late = !ended && overdue(row);
    const rc = plugin.delivery?.receipt(actor, row.id), snoozed = !ended && !archived && rc?.status === "snoozed" && rc.until > Date.now();
    const { item, main, top, meta, slot, bar, error, open } = this.cardShell(row, data, {
      cls: `is-todo${snoozed ? " is-snoozed" : ""}${ended || archived ? " is-ended" : ""}`, section: archived ? "archived" : todoSection(row) || "tasks",
      kind: row.kind || "task", read, open: async (_c, e) => { const res = await plugin.openReminder(actor, row.id, api, row, e); plugin.markTodos([row.id], true, { quiet: true }); return res; },
    });
    const menu = [];
    if (!archived) menu.push([read ? "Mark as unread" : "Mark as read", read ? "circle-dot" : "check", () => plugin.markTodos([row.id], !read), read ? "unread" : "read"]);
    if (!archived && !ended && row.kind !== "release" && row.kind !== PROVIDED_KIND) {
      menu.push(["Remind in 1 hour", "alarm-clock", () => this.rowAction(actor, api, error, () => plugin.snooze(row.id, HOUR, actor))({}), "remind-hour"]);
      menu.push(["Remind tomorrow", "alarm-clock", () => this.rowAction(actor, api, error, () => plugin.snooze(row.id, DAY, actor))({}), "remind-tomorrow"]);
    }
    const conflict = row.kind === "sync" && !ended && !archived ? plugin.syncApi() : null;
    if (typeof conflict?.renderConflict === "function") {
      const box = node(main, "div", undefined, "orbit-notify-conflict");
      main.insertBefore(box, error);
      try { conflict.renderConflict(box, row.targetId, { compact: true }); } catch { box.replaceChildren(); }
      if (!box.childElementCount) box.remove();
      else {
        top.remove(); meta.remove(); slot.remove(); bar.remove();
        menu.push(["Archive", "archive", () => this.rowAction(actor, api, error, () => plugin.archiveTodos([row.id], data.todo))({}), "archive"]);
        this.overflow(main, menu, error);
        item.classList.add("is-conflict");
        item.tabIndex = -1;
        return { node: item, fill: null };
      }
    }
    const moved = row.kind === "page" && ended === "review", round = facts.review?.round || row.round || 1;
    const state = row.kind === "page" && (!ended || moved) ? facts.review?.state || (moved ? "" : row.review) || "" : "";
    if (state) reviewUi().stateChip(top, state);
    else {
      const pill = node(top, "span", row.category === "deadline" && row.due && !ended ? t("Due {date}", { date: dueText(row.due) }) : t(chip), "orbit-ui-chip orbit-notify-kind");
      pill.dataset.tone = late ? "red" : tone;
    }
    const name = plainTitle(facts.item || row.title || t(chip), 120);
    this.label(item, node(top, "span", row.kind === "release" ? t("Update to {item}", { item: name }) : name, "orbit-notify-card-title"));
    const phrase = node(meta, "span", undefined, "orbit-notify-phrase");
    headline(phrase, moved && REVIEW_NOW[state] ? t(REVIEW_NOW[state], { n: round }) : reminderText(row, NAME, "", facts), displayName(row.sender || facts.sender, data.roster, row.agent === true && !moved), "");
    if (ended && ENDED[ended]) { const pill = node(meta, "span", t(ENDED[ended][0]), "orbit-ui-chip"); pill.dataset.tone = ENDED[ended][1]; }
    if (state && !moved) { const chip$ = node(meta, "span", t("Round {n}", { n: round }), "orbit-ui-chip orbit-review-round"); chip$.dataset.tone = "gray"; }
    this.context(meta, facts.context.filter(p => !(state && p.round)));
    if (snoozed) node(meta, "span", t("Snoozed until {time}", { time: dueText(new Date(rc.until).toISOString()) }));
    if (archived) this.time(meta, row.archivedAt, row.settled ? "Ended {time}" : "Archived {time}");
    if (row.held) { item.classList.add("is-held"); node(meta, "span", heldText(row.kind, row.held), "orbit-notify-warning"); }
    if (state && facts.review?.incomplete) node(meta, "span", t(reviewState().HELD_VERDICT_TEXT), "orbit-notify-warning");
    const path = this.taskNotePath(row);
    if (path) this.pageTopic(meta, path, !plugin.allowed(path, api) || !this.app.vault.getAbstractFileByPath(path), this.rowAction(actor, api, error, (_c, e) => plugin.openTopic(actor, null, { kind: "page", path, line: 0 }, api, e)));
    if (archived) { if (!row.acknowledged && !row.settled) textButton(bar, "Restore", () => plugin.restoreTodo(row.id), "mod-quiet").dataset.action = "restore"; }
    else if (!row.held) this.todoActions(bar, row, data, facts, error, menu);
    if (!archived && !ended) menu.push(["Archive", "archive", () => this.rowAction(actor, api, error, () => plugin.archiveTodos([row.id], data.todo))({}), "archive"]);
    if (!bar.childElementCount) bar.remove();
    this.finishCard(item, main, bar, error, menu, open);
    return { node: item, fill: row.kind === "sync" || (row.sender && row.commentId) ? { row, todo: true } : null };
  }

  expose(bar, action, label, run) {
    const id = bar.closest?.(".orbit-notify-row")?.dataset.id || "", menus = this.building || (this.menus ||= new Map());
    if (id) menus.set(id, [...(menus.get(id) || []), { action, label, run }]);
  }

  overflow(parent, entries, error) {
    if (!entries.length) return;
    const id = parent.closest?.(".orbit-notify-row")?.dataset.id || "", safe = run => () => { try { run(); } catch (e) { error.textContent = t(e?.message || "Orbit notifications are unavailable."); } };
    const menus = this.building || (this.menus ||= new Map());
    if (id) menus.set(id, [...(menus.get(id) || []), ...entries.map(([l, , run, a]) => ({ action: a || "", label: t(l), run: safe(run) }))]);
    const btn = iconButton(parent, "more-horizontal", "More actions", e => {
      const menu = new Menu(), rect = e.currentTarget.getBoundingClientRect();
      for (const [l, ic, run, a] of entries) menu.addItem(i => { i.setTitle(t(l)).setIcon(ic).onClick(safe(run)); safely(() => { if (a) i.dom?.setAttribute("data-orbit-action", a); }); });
      menu.showAtPosition({ x: rect.right, y: rect.bottom + 4 });
    }, "mod-small orbit-notify-overflow");
    btn.dataset.action = "more";
    btn.setAttribute("aria-haspopup", "menu");
  }

  todoActions(bar, row, data, facts, error, menu) {
    const { actor, api } = data, p = this.plugin, cat = row.category, path = row.kind === "page" ? p.pageTarget(row.targetId, api) : row.targetId;
    const add = (id, label, task, { primary = false, button = primary, quiet = false, icon = "", archive = false, text = "" } = {}) => {
      const run = this.rowAction(actor, api, error, async (ctrl, e) => {
        const others = ctrl ? [...bar.querySelectorAll("button")].filter(o => o !== ctrl && !o.disabled) : [];
        for (const o of others) o.disabled = true;
        try { if ((await task(ctrl, e)) === false) return; p.markTodos([row.id], true, { quiet: true }); if (archive) p.archiveTodos([row.id], data.todo); }
        finally { for (const o of others) o.disabled = false; }
      });
      if (!button) { menu.push([label, icon || "arrow-right", () => run({}), id]); return null; }
      const ctrl = textButton(bar, label, run, primary ? "mod-primary" : quiet ? "mod-quiet" : "");
      ctrl.dataset.action = id;
      if (text) { ctrl.textContent = text; ctrl.title = text; }
      this.expose(bar, id, text || t(label), () => run({}));
      return ctrl;
    };
    const openDoc = docPath => docPath && add("open", "Open document", (_c, e) => p.openPath(docPath, 0, api, e), { primary: true });
    if (row.kind === PROVIDED_KIND) add("open", "Open item", (_c, e) => p.openReminder(actor, row.id, api, row, e), { primary: true });
    else if (["page-review", "page-rereview", "page-revise"].includes(cat)) {
      const rev = facts.review, steps = Object.keys(REVIEW_ACTIONS).filter(to => rev?.next?.includes(to));
      if (!rev) error.textContent = t("Update and enable Orbit Identity first.");
      steps.forEach((to, i) => {
        const ctrl = add(REVIEW_ACTIONS[to], reviewUi().REVIEW_STEPS[to].label, () => reviewUi().performStep(this.app, rev, to), { primary: i === 0 && to !== "pending", button: true, quiet: to === "pending", archive: true });
        ctrl?.classList.toggle("orbit-review-approve", to === "approved");
      });
      if (cat === "page-revise" || (!steps.length && path)) add("open", "Open document", (_c, e) => p.openReminder(actor, row.id, api, row, e), { button: true, primary: !steps.length });
    } else if (cat === "document-review") add("open", "Open document", (_c, e) => p.openReminder(actor, row.id, api, row, e), { primary: true });
    else if (cat === "assignment" || cat === "deadline") {
      const tk = record(api, "task", row.targetId), src = row.sourcePath || tk?.source?.path || "";
      if (typeof p.boardApi()?.updateTask === "function") {
        add("complete", "Complete", () => p.completeTask(actor, api, row.targetId), { primary: true, archive: true });
        if (tk?.values?.status !== "in-review") add("submit", "Submit for acceptance", () => p.submitTask(actor, api, row.targetId), { button: true });
        if (!row.due) menu.push(["Set due date", "calendar", () => {
          try { p.pickDue(bar.querySelector('[data-action="complete"]') || bar, row, due => this.rowAction(actor, api, error, async () => { await p.setDue(actor, api, row.targetId, due); p.markTodos([row.id], true, { quiet: true }); })({})); }
          catch (e) { error.textContent = t(e?.message || "Orbit notifications are unavailable."); }
        }, "due"]);
      } else openDoc(src);
    } else if (cat === "vote" || cat === "decision-edited") {
      const decs = p.decisionsApi(), dec = record(api, "decision", row.targetId), v = dec?.values, opts = Array.isArray(v?.options) ? v.options : [];
      const docPath = v?.document || row.sourcePath || "", own = record(api, "ballot", `${row.targetId}--${actor}`);
      const plain = !Object.keys(own?.conflicts || {}).length && facts.vote?.phase === "voting" && dec && !dec.archived && v.mode === "single" && !v.allowOther && opts.length >= 2 && opts.length <= OPTION_MAX
        && opts.every(o => typeof o?.id === "string" && o.id && o.id !== "other" && typeof o.label === "string") && typeof decs?.vote === "function";
      if (plain) {
        const mine = own?.values && !own.values.withdrawn ? own.values.choices || [] : [];
        for (const o of opts) {
          const ctrl = add(`vote:${o.id}`, "", () => p.castVote(actor, api, row.targetId, [o.id]), { button: true, archive: true, text: plainTitle(o.label, 40) || o.id });
          if (mine.includes(o.id)) { ctrl.classList.add("is-current"); ctrl.setAttribute("aria-pressed", "true"); }
        }
        add("vote", "Cast your vote", (_c, e) => p.openDecision(row.targetId, { ballot: true, sourcePath: docPath, event: e }), { icon: "vote", archive: true });
      } else if (decs) add("vote", "Cast your vote", (_c, e) => p.openDecision(row.targetId, { ballot: true, sourcePath: docPath, event: e }), { primary: true, archive: true });
      else openDoc(docPath);
    } else if (cat === "draft" || ((cat === "expired" || cat === "decision-close") && !facts.archived)) {
      const docPath = record(api, "decision", row.targetId)?.values?.document || row.sourcePath || "";
      if (p.decisionsApi()) add(cat === "draft" ? "start" : "close", cat === "draft" ? "Start voting" : "End voting", (_c, e) => p.openDecision(row.targetId, { sourcePath: docPath, event: e }), { primary: true, archive: cat === "expired" });
      else openDoc(docPath);
    } else if (cat === "sync-conflict" && typeof p.syncApi()?.openConflict === "function") add("resolve", "Resolve", () => p.openConflict(row.targetId), { primary: true });
    else if (cat === "release-update") {
      const rel = p.releaseOf(row.targetId);
      const copy = !rel?.prompt ? null : add("copy", "Copy update prompt", async ctrl => {
        const say = (l, title = "") => { if (!ctrl) return; ctrl.textContent = t(l); ctrl.title = title; this.defer(() => { if (ctrl.isConnected) { ctrl.textContent = t("Copy update prompt"); ctrl.title = ""; } }, 3000); };
        try { await p.copyReleasePrompt(row.targetId); say("Copied"); } catch (e) { say("Could not copy", t(e?.message || "")); throw e; }
        return false;
      }, { primary: true });
      if (copy) copy.dataset.action = "copy";
      textButton(bar, "View release notes", this.rowAction(actor, api, error, (_c, e) => p.openRelease(row.targetId, "notes", e)), "mod-quiet").dataset.action = "notes";
      if (rel?.guide) add("guide", "Open the update guide", (_c, e) => p.openRelease(row.targetId, "guide", e), { icon: "book-open" });
      add("restart", "Restart Obsidian", async () => { await p.restartObsidian(); return false; }, { icon: "rotate-ccw" });
    } else if (cat === "comment-mention" || (row.sender && row.commentId)) add("reply", "Reply", (_c, e) => p.openReminder(actor, row.id, api, row, e), { primary: true });
    if (row.kind === "page" && path) {
      add("history", "Review trajectory", () => p.openHistory(path), { icon: "git-graph" });
      if (typeof p.boardApi()?.openReviews === "function") add("board", "View on the board", () => p.boardApi().openReviews(path), { icon: "kanban-square" });
    }
  }

  decorate(body, api) {
    if (body.querySelector(".orbit-mention") || typeof api?.renderPerson !== "function" || !body.textContent.includes("@")) return;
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
      return this.mount(item.slot, `${row.id}\u0000${src.sourcePath || ""}\u0000${src.text}\u0000${src.removed || ""}`, src, item.id, data.api);
    }).catch(() => {}).finally(() => { item.filling = null; });
  }

  mount(slot, key, source, id, api) {
    let entry = this.excerpts.get(key);
    if (!entry) {
      const doc = slot.ownerDocument, box = doc.createElement("div"), body = doc.createElement("div"), more = doc.createElement("button"), component = new Component();
      box.className = "orbit-notify-excerpt orbit-ui-clamp";
      body.className = "orbit-ui-markdown markdown-rendered";
      box.appendChild(body);
      if (source.removed) { const gone = node(box, "p", undefined, "orbit-notify-removed"); node(gone, "del", source.removed); }
      body.textContent = plainText(source.text, 4000);
      more.type = "button";
      more.className = "orbit-ui-more";
      more.hidden = true;
      entry = { key, id, box, body, more, component, collapsed: 0, source: source.sourcePath || "" };
      more.addEventListener("click", e => { e.stopPropagation(); if (this.expanded.has(id)) this.expanded.delete(id); else this.expanded.add(id); entry.collapsed = 0; this.measure(entry); });
      this.excerpts.set(key, entry);
      this.addChild(component);
      this.bodies.set(body, entry);
      this.observer?.observe(body);
      const target = doc.createElement("div"), safeMd = escapeHtmlOutsideCode(source.text);
      entry.ready = this.rendering(() => (this.excerpts.has(key) ? MarkdownRenderer.render(this.app, safeMd, target, source.sourcePath || "", component) : null)).then(() => {
        if (!this.excerpts.has(key)) return;
        sanitizeRenderedDom(target);
        for (const cb of target.querySelectorAll("input[type=checkbox]")) { cb.disabled = true; cb.tabIndex = -1; }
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
      if (q.running < RENDERS) start(); else q.waiting.push(start);
    });
  }

  cached(slot, id) {
    const entry = this.excerpts.get(this.byRow.get(id));
    if (!entry) return;
    slot.replaceChildren(entry.box, entry.more);
    const row = slot.closest(".orbit-notify-row");
    if (row) row.dataset.source = entry.source;
  }

  measure(entry) { if (entry) { this.measuring.add(entry); this.measureFrame?.(); } }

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
      e.more.setAttribute("aria-expanded", String(exp));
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
  }

  forget() {
    for (const k of [...this.excerpts.keys()]) this.dropExcerpt(k);
    this.resetPanes();
    this.excerpts.clear();
    this.byRow.clear();
    this.texts.clear();
    this.expanded.clear();
    this.viewError = this.viewNote = "";
    this.shownApi = this.data = this.todoViewMemo = this.activityUnreadMemo = this.groupsMemo = null;
    this.stalled = 0;
    this.menus = new Map();
  }

  async onClose() {
    this.alive = false;
    this.generation++;
    clearTimeout(this.timer);
    clearTimeout(this.retryTimer);
    for (const id of this.timers) clearTimeout(id);
    this.timers.clear();
    for (const off of [...this.docCleanups]) off();
    this.docCleanups.clear();
    this.sleep();
    this.measureFrame?.cancel();
    this.observer?.disconnect();
    this.stopDrag?.();
    this.shell?.bar?.destroy?.();
    this.loads?.destroy();
    this.loads = null;
    this.endStart();
    this.snapshotStore?.store.dispose();
    this.snapshotStore = null;
    this.forget();
    this.banners.clear();
    this.shell = null;
    this.contentEl.replaceChildren();
  }
}

module.exports = { ReminderView };
