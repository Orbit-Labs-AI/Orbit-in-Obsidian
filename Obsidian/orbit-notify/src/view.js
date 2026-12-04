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
const loadState = () => require("../../orbit-core/ui/load-state");
const loading = () => require("../../orbit-core/ui/loading");
const keyed = () => require("../../orbit-core/ui/keyed-list");
const snapshots = () => require("../../orbit-core/storage/view-snapshot");
const agentTags = () => require("../../orbit-core/collab/agent-tags");
const identities = () => require("../../orbit-core/collab/identities");
const documentState = () => require("../../orbit-core/collab/document-state");
const reviewState = () => require("../../orbit-core/collab/review-state");
const HELD_TEXTS = { task: ["This task cannot be read on this device.", "A newer Orbit build changed this task. Update Orbit to show it."],
  decision: ["This decision cannot be read on this device. A maintainer can find it in Rebuild caches and clean up.", "A newer Orbit build changed this decision. Update Orbit to show it."] };
const heldText = (kind, hold) => { const texts = HELD_TEXTS[kind] || HELD_TEXTS.task; return t(hold === "newer" ? texts[1] : texts[0]); };
const controls = () => require("../../orbit-core/ui/controls");
registerCatalogs([() => require("../../orbit-core/locales/shared/controls"), () => require("../../orbit-core/locales/shared/overlay")]);
const { VIEW, HOUR, DAY, NAME, ITEM, SHARE_MIN, PANE_MIN, PANE_STEP, PANES, SETTINGS_URL, NEEDS, STEPS, FEED_STATUS, EPOCH_EVENTS, workspaceQuiet, node, glyph, memberList, platform, record, reviewUi, dueText } = require("./common");
const { PROVIDED_KIND } = require("./providers");
const PANE_LABELS = { ...Object.fromEntries(Object.entries(SECTION_INFO).map(([id, info]) => [id, [info.label, info.tone, info.describe]])),
  read: ["Read", "", "Activity you read or archived, newest first."], archived: ["Archived", "", "To-dos you archived and to-dos that settled elsewhere, kept for 30 days."] };
const ACTIVITY_CHIPS = { comment: ["Comment", "pink"], edit: ["Changed", "yellow"], summary: ["Changed", "yellow"], assignment: ["Assigned", "blue"], task: ["Completed", "green"],
  decision: ["Decision", "purple"], agent: ["Agent", "accent"], release: ["Update", "accent"], notice: ["Notice", "gray"] };
function activityChip(row) {
  if (MENTION_CATEGORIES.includes(row.category) || MENTION_REASONS.includes(row.reason)) return row.reason === "decision-request" ? ["Request", "cyan"] : ["Mention", "cyan"];
  return ACTIVITY_CHIPS[row.kind] || ["Notice", "gray"];
}
function activityKind(row) {
  if (row.kind === PROVIDED_KIND) return PROVIDED_KIND;
  if (MENTION_CATEGORIES.includes(row.category) || MENTION_REASONS.includes(row.reason)) return row.reason === "decision-request" ? "request" : "mention";
  return row.kind === "summary" ? "edit" : Object.hasOwn(ACTIVITY_CHIPS, row.kind) ? row.kind : "notice";
}
const PROVIDED_CHIPS = Object.freeze({ "review-request": ["Review requested", "accent"], "pull-request": ["Pull request", "purple"] });
const providedChip = row => (Object.hasOwn(PROVIDED_CHIPS, row.category) ? PROVIDED_CHIPS[row.category] : ["Update", "accent"]);
const PROVIDED_FACTS = Object.freeze({ target: null, item: "", note: "", section: "", title: "", sender: "", outcome: "", archived: false, review: null, context: Object.freeze([]) });
const INBOX_START_GRACE_MS = 60000;
const INBOX_FIRST_PAINT_ROWS = 24;
const INBOX_KEPT_ROWS = PAGE;
const INBOX_SKELETON_ROWS = 4;
const INBOX_SNAPSHOT_VERSION = 1;
const INBOX_SNAPSHOT_ROWS = 12;
const INBOX_TEXT_CACHE_FILES = 40;
const IDENTITY_NOT_READY = "Enable matching Orbit Identity and resolve its diagnostics to read notifications.";
const RENDERS = 3;
const SETTLE_MS = 400, RETRY_MS = 1500, STALL_MS = 4000, STALL_LIMIT = 30000;
const QUIET_HOURS = { mac: "Focus modes hide banners while they are on.", windows: "Do not disturb hides banners while it is on.", other: "" };
const BANNER_STATUS = { confirmed: ["bell", "Banners confirmed", "ok"], untested: ["bell", "Banners not tested yet", "warning"], pending: ["bell", "Banner test sent", "warning"],
  missed: ["bell-off", "Banners not appearing", "warning"], off: ["bell-off", "Banners off", ""],
  default: ["bell-off", "System notifications off", "warning"], denied: ["bell-off", "System notifications blocked", "warning"],
  unsupported: ["bell-off", "No system notifications on this device", ""], unavailable: ["bell-off", "Banners unavailable", "warning"] };
const TODO = { expired: ["Vote", "red", 0], deadline: ["Task", "orange", 1], "page-revise": ["Changes requested", "orange", 2], "page-review": ["Pending review", "accent", 2],
  "page-rereview": ["Revised", "blue", 2], "document-review": ["Page review", "green", 2], vote: ["Vote", "purple", 3], "decision-request-candidate": ["Mention", "cyan", 4],
  "comment-mention": ["Comment", "pink", 5], "mention-candidate": ["Mention", "cyan", 5], draft: ["Vote", "purple", 6], assignment: ["Task", "blue", 7],
  "sync-conflict": ["Sync conflict", "red", 0], "release-update": ["Update", "accent", 0] };
const ENDED = { completed: ["Completed", "green"], submitted: ["Submitted for acceptance", "purple"], ended: ["Ended", "gray"], unassigned: ["No longer assigned", "gray"], removed: ["Removed", "gray"] };
const REVIEW_NOW = { pending: "Waiting for review in round {n}", "changes-requested": "Changes were requested in round {n}",
  revised: "Revised in round {n}, waiting for re-review", approved: "Approved in round {n}" };
const OPTION_MAX = 6;
const REVIEW_ACTIONS = { revised: "revised", approved: "approve", "changes-requested": "request-changes", pending: "reopen" };
const KIND_ICONS = { task: "list-todo", decision: "vote", page: "file-text", document: "message-square", notice: "triangle-alert", agent: "bot", sync: "git-merge", release: "package" };
const INTERACTIVE = "a, button, input, textarea, select, .orbit-mention, .orbit-person, [contenteditable]";
function selectedIn(element) {
  try {
    const selection = element.ownerDocument.getSelection?.();
    if (!selection || selection.isCollapsed || !String(selection).trim()) return false;
    return element.contains(selection.anchorNode) || element.contains(selection.focusNode);
  } catch { return false; }
}
function selectionText(element) { try { return String(element.ownerDocument.getSelection?.() || ""); } catch { return ""; } }
const VARIANTS = ["primary", "quiet", "soft", "danger", "link"];
function iconButton(parent, name, label, onClick, className = "") {
  const classes = className.split(/\s+/).filter(Boolean);
  const element = kit.iconButton(parent, { icon: name, label: t(label), size: classes.includes("mod-small") ? "small" : undefined, onClick: event => { event.stopPropagation(); onClick(event); } });
  element.classList.add(...classes.filter(item => item !== "mod-small"));
  return element;
}
const KEPT_ROW_ATTRIBUTES = new Set(["data-key", "style"]);
function commentRef(row) {
  if (row?.kind === "comment" && row.topicKind === "document" && row.topicId && row.commentId) return { topicId: row.topicId, commentId: row.commentId };
  const reminder = row?.reminder;
  return reminder?.kind === "document" && reminder.targetId && reminder.commentId ? { topicId: reminder.targetId, commentId: reminder.commentId } : null;
}
function glueTail(meta, group = [...meta.children].find(child => child.classList.contains("orbit-ui-agent-tags"))) {
  const last = group?.lastElementChild;
  if (!last) return;
  let time = group.nextElementSibling;
  while (time && time.hidden) time = time.nextElementSibling;
  if (!time?.classList.contains("orbit-notify-time")) return;
  const after = [time];
  const glue = meta.ownerDocument.createElement("span");
  glue.className = "orbit-notify-glue";
  group.appendChild(glue);
  glue.append(last, ...after);
  for (const element of after) if (element.title) { element.setAttribute("aria-label", element.title); element.removeAttribute("title"); }
}
function textButton(parent, label, onClick, className = "") {
  const classes = className.split(/\s+/).filter(Boolean), variant = VARIANTS.filter(name => classes.includes(`mod-${name}`)).join(" ");
  const element = kit.button(parent, { label: t(label), size: "small", variant, onClick: event => { event.stopPropagation(); onClick(event); } });
  element.classList.add(...classes.filter(item => !VARIANTS.some(name => item === `mod-${name}`)));
  if (!label) element.classList.remove("mod-icon");
  return element;
}
const reduced = element => Boolean(element.ownerDocument.defaultView?.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
class BoundedTextCache extends Map {
  set(key, value) {
    super.delete(key);
    super.set(key, value);
    while (this.size > INBOX_TEXT_CACHE_FILES) super.delete(this.keys().next().value);
    return this;
  }
}
const storedText = (value, max) => (typeof value === "string" ? value.slice(0, max) : "");
function storedRowModel(value) {
  if (!value || typeof value !== "object" || typeof value.id !== "string" || !value.id || value.id.length > 128) return null;
  return { id: value.id, kind: storedText(value.kind, 32), section: storedText(value.section, 32), read: value.read === true, todo: value.todo === true,
    chip: storedText(value.chip, 80), tone: storedText(value.tone, 24), title: storedText(value.title, 300), phrase: storedText(value.phrase, 300),
    at: Number.isSafeInteger(value.at) && value.at > 0 ? value.at : 0 };
}
function storedInboxModel(value) {
  if (!value || typeof value !== "object" || !Array.isArray(value.panes)) return null;
  const panes = value.panes.filter(pane => pane && typeof pane.id === "string").map(pane => ({ id: pane.id, open: pane.open !== false,
    count: Number.isSafeInteger(pane.count) && pane.count >= 0 ? pane.count : 0, rows: (Array.isArray(pane.rows) ? pane.rows : []).map(storedRowModel).filter(Boolean).slice(0, INBOX_SNAPSHOT_ROWS) }));
  return { tab: value.tab === "todo" ? "todo" : "activity", unread: Number.isSafeInteger(value.unread) ? value.unread : 0, todoUnread: Number.isSafeInteger(value.todoUnread) ? value.todoUnread : 0, panes };
}
function todoKind(row) {
  if (Object.hasOwn(TODO, row.category)) return TODO[row.category];
  return row.kind === "decision" ? TODO.vote : row.kind === "page" ? TODO["page-review"] : row.kind === "document" ? TODO["comment-mention"] : TODO.assignment;
}
const overdue = row => row.reason === "Overdue" || row.category === "expired";
const urgency = (a, b) => Number(overdue(b)) - Number(overdue(a)) || todoKind(a)[2] - todoKind(b)[2]
  || String(a.due || "9").localeCompare(String(b.due || "9")) || String(a.title).localeCompare(String(b.title));
function headline(parent, text, name, item, onItem = null) {
  for (const part of String(text).split(/([\u0001\u0002])/)) {
    if (part === NAME) node(parent, "strong", name, "orbit-notify-actor");
    else if (part === ITEM) {
      const element = node(parent, onItem ? "button" : "span", quote(item), "orbit-notify-item");
      if (onItem) { element.type = "button"; element.addEventListener("click", event => { event.stopPropagation(); onItem(event); }); }
    } else if (part) parent.appendChild(parent.ownerDocument.createTextNode(part));
  }
}

class ReminderView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf); this.plugin = plugin; this.alive = false; this.generation = 0; this.shell = null; this.viewError = "";
    this.uid = `orbit-notify-${Math.random().toString(36).slice(2, 8)}`;
    this.excerpts = new Map(); this.byRow = new Map(); this.bodies = new WeakMap(); this.texts = new BoundedTextCache(); this.expanded = new Set();
    this.records = new WeakMap(); this.banners = new Map(); this.loads = null; this.openedAt = 0; this.hasLive = false;
    this.startShown = ""; this.startSkeleton = null; this.startProgress = null; this.snapshotStore = null; this.relabelNeeded = false;
    this.panes = new Map(); this.tabBoxes = new Map(); this.slots = new WeakMap(); this.measuring = new Set(); this.renders = { running: 0, waiting: [] };
    this.viewNote = "";
    this.scrolled = 0; this.gripping = false; this.stalled = 0;
  }
  getViewType() { return VIEW; }
  getDisplayText() { return t("Orbit notifications"); }
  getIcon() { return "bell"; }
  async onOpen() {
    this.alive = true; this.openedAt = Date.now(); this.contentEl.classList.add("orbit-notify-inbox");
    this.measureFrame = frameBatched(() => this.measureAll(), () => this.contentEl.ownerDocument?.defaultView);
    if (typeof ResizeObserver === "function") this.observer = new ResizeObserver(entries => { for (const entry of entries) this.measure(this.bodies.get(entry.target)); });
    this.sized = new WeakMap();
    if (typeof ResizeObserver === "function") this.sizes = new ResizeObserver(entries => { for (const entry of entries) this.sized.get(entry.target)?.(); });
    for (const name of [...EPOCH_EVENTS.filter(name => name !== "orbit-language:changed"), "orbit-notify:changed"]) {
      this.registerEvent(this.app.workspace.on(name, detail => { if (name === "orbit-workspace:changed" && workspaceQuiet(detail)) return; this.queue(); }));
    }
    const shown = () => { if (this.redrawWhenShown && this.visible()) this.queue(); };
    for (const name of ["layout-change", "active-leaf-change", "resize"]) this.registerEvent(this.app.workspace.on(name, shown));
    const doc = this.contentEl.ownerDocument;
    if (doc) this.registerDomEvent(doc, "visibilitychange", shown);
    this.registerEvent(this.app.workspace.on("orbit-language:changed", () => { this.relabelNeeded = true; this.queue(); }));
    this.opening = true;
    void this.render();
  }
  visible() {
    const element = this.contentEl;
    try { return element.isConnected !== false && (typeof element.isShown !== "function" || element.isShown()) && element.ownerDocument?.hidden !== true; } catch { return true; }
  }
  queue(delay = 60) {
    if (!this.alive) return;
    if (!this.visible()) { this.redrawWhenShown = true; clearTimeout(this.timer); this.sleep(); return; }
    this.redrawWhenShown = false;
    clearTimeout(this.timer); this.timer = setTimeout(() => { const wait = this.busy(); if (wait > 0) this.queue(wait); else void this.render(); }, delay);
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
  ensureShell() {
    if (!this.shell?.list.isConnected) this.shell = this.build();
    return this.shell;
  }
  relabel() {
    this.relabelNeeded = false;
    this.resetPanes(); this.banners.clear(); this.shownApi = null; this.data = null;
    this.endStart(); this.startShown = "";
    this.shell = null; this.contentEl.replaceChildren();
  }
  liveActor() {
    try { return this.plugin.provider()?.getActor?.() || ""; } catch { return ""; }
  }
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
    this.endStart(); this.resetPanes(); list.replaceChildren();
    this.startShown = "stored"; this.actor = actor;
    const box = this.buildPanes(list, tab);
    this.tabBoxes.set(tab, { box, panes: this.panes }); this.box = box; list.dataset.tab = tab;
    shell.tabs.set(tab); shell.tabs.setCount("activity", stored.unread || ""); shell.tabs.setCount("todo", stored.todoUnread || "");
    let opened = 0;
    for (const entry of stored.panes) {
      const pane = this.panes.get(entry.id);
      if (!pane) continue;
      const open = entry.open && entry.rows.length > 0;
      this.paneState(pane, Math.max(entry.count, entry.rows.length), open);
      if (!open) continue;
      opened++;
      pane.keyed ||= this.rowList(pane);
      void pane.keyed.set(entry.rows.map(row => ({ id: row.id, key: `stored:${row.id}`, sig: "stored", stored: row })));
    }
    box.classList.toggle("is-collapsed", !opened);
    this.inert(box);
    this.startProgress = loading().progressLine(list, { label: t("Loading…") });
  }
  storedRow(stored) {
    const { item, lead, main } = this.row(stored.id, `is-card is-snapshot ${stored.read ? "is-read" : "is-unread"}${stored.todo ? " is-todo" : ""}`, stored.section);
    item.dataset.kind = stored.kind; item.tabIndex = -1; item.removeAttribute("role"); item.setAttribute("aria-hidden", "true");
    lead.classList.add("is-slim");
    const top = node(main, "div", undefined, "orbit-notify-card-top");
    if (stored.chip) controls().chip(top, { text: stored.chip, tone: stored.tone || "gray" }).classList.add("orbit-notify-kind");
    node(top, "span", stored.title, "orbit-notify-card-title");
    const meta = node(main, "div", undefined, "orbit-ui-meta orbit-notify-meta");
    if (stored.phrase) node(meta, "span", stored.phrase, "orbit-notify-phrase");
    if (stored.at) this.time(meta, stored.at);
    return item;
  }
  endStart() {
    this.startSkeleton?.remove(); this.startSkeleton = null;
    this.startProgress?.done(); this.startProgress = null;
  }
  identityEnabled() {
    const enabled = this.app?.plugins?.enabledPlugins;
    return typeof enabled?.has === "function" ? enabled.has("orbit-identity") : true;
  }
  starting(error) {
    if (this.hasLive || Date.now() - this.openedAt >= INBOX_START_GRACE_MS || !this.identityEnabled()) return false;
    let provider = null;
    try { provider = this.plugin.provider(); } catch { provider = null; }
    return !error || error.notReady === true || error.code === loadState().LOAD_TIMEOUT_CODE || !provider;
  }
  waitForIdentity() {
    clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(() => this.queue(), RETRY_MS);
  }
  async update(immediate) {
    const generation = ++this.generation;
    let live = null, liveActor = null, healthy = false;
    const read = () => { try { live = this.plugin.provider(); liveActor = live?.getActor() || null; } catch { live = null; liveActor = null; } };
    const kept = () => { read(); return Boolean(live && liveActor && liveActor === this.actor && this.shell?.list.isConnected && this.data) && !(this.stalled && Date.now() - this.stalled > STALL_LIMIT); };
    read(); try { healthy = this.plugin.current(liveActor, live); } catch { healthy = false; }
    if (!healthy && kept()) return this.stall();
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
    this.actor = actor; this.stalled = 0; clearTimeout(this.retryTimer);
    if (!error) this.hasLive = true;
    const shell = this.ensureShell(), plugin = this.plugin, now = Date.now(), nowDate = new Date(now);
    const dayStamp = `${nowDate.getFullYear()}-${nowDate.getMonth()}-${nowDate.getDate()}`, rev = plugin.markRevision || 0;
    const activity = error ? [] : plugin.activityEntries(actor, api, rows);
    const lists = error ? { open: [], archived: [] } : plugin.todoList(rows, api, actor, now);
    const seen = error ? new Map() : plugin.arrivals(actor, lists.open);
    let todoModel = this.todoViewMemo;
    if (!todoModel || error || todoModel.lists !== lists || todoModel.seen !== seen || todoModel.actor !== actor || todoModel.rev !== rev) {
      const late = row => !row.ended && overdue(row);
      const todo = error ? [] : lists.open.map(row => ({ ...row, at: seen.get(row.id) })).sort((a, b) => Number(late(b)) - Number(late(a)) || b.at - a.at || urgency(a, b));
      const todoUnread = error ? 0 : todo.filter(row => !plugin.todoRead(row.id, actor)).length;
      todoModel = { lists, seen, actor, rev, todo, todoUnread };
      if (!error) this.todoViewMemo = todoModel;
    }
    let unreadModel = this.activityUnreadMemo;
    if (!unreadModel || error || unreadModel.activity !== activity) {
      unreadModel = { activity, unread: error ? 0 : activity.filter(row => !row.read).length };
      if (!error) this.activityUnreadMemo = unreadModel;
    }
    const data = { actor, api, error, activity, todo: todoModel.todo, archived: lists.archived, tab: plugin.tab(), epoch: plugin.epoch, rev, now, dayStamp,
      unread: unreadModel.unread, todoUnread: todoModel.todoUnread, roster: memberList(api), failed: error ? 0 : plugin.failures(actor), generation };
    if (!error) {
      await plugin.warmCommentThreads(activity);
      if (!this.alive || generation !== this.generation) return;
    }
    this.renderHeader(shell, data); this.renderStatus(shell, data);
    if (!error) plugin.publishSections(actor, data.todo, activity);
    if (!immediate && this.busy() > 0) { this.queue(this.busy()); return; }
    this.renderList(shell, data);
  }
  wipe() {
    this.contentEl.replaceChildren(); this.shell = null; this.forget(); this.endStart(); this.banners.clear();
    this.startShown = ""; this.hasLive = false; this.actor = undefined;
  }
  sleep() { clearInterval(this.clock); this.clock = null; }
  stall() {
    this.stalled ||= Date.now(); clearTimeout(this.retryTimer); this.retryTimer = setTimeout(() => this.queue(), RETRY_MS);
    const status = this.shell?.status;
    if (!status || Date.now() - this.stalled < STALL_MS || status.querySelector(".is-stalled")) return;
    const item = node(status, "span", undefined, "orbit-notify-status-item is-warning is-stalled"); glyph(item, "loader", "");
    node(item, "span", t("Waiting for Orbit Identity. The list updates when it is ready.")); status.hidden = false;
  }
  build() {
    const root = this.contentEl; root.replaceChildren();
    const header = node(root, "div", undefined, "orbit-notify-header"), bar = kit.toolbar(header);
    const tabs = kit.segmented(bar.start, { label: t("Notifications"), value: this.plugin.tab(), onChange: id => this.select(id),
      options: [{ id: "activity", label: t("Activity"), count: "" }, { id: "todo", label: t("To-do"), count: "" }] });
    tabs.el.classList.add("orbit-notify-tabs");
    for (const element of tabs.el.querySelectorAll(":scope > button")) {
      element.dataset.tab = element.dataset.id; element.id = `${this.uid}-tab-${element.dataset.id}`; element.setAttribute("aria-controls", `${this.uid}-list`);
    }
    const action = (icon, label, run, fold, className = "") => { const element = iconButton(bar.end, icon, label, event => this.act(event.currentTarget, run), className); element.dataset.fold = fold; return element; };
    const readAll = action("check-check", "Mark all as read", () => (this.plugin.tab() === "todo" ? this.plugin.markAllTodosRead() : this.plugin.markAllRead()), "4");
    const refresh = action("refresh-cw", "Refresh", () => this.plugin.refresh({ force: true }), "3", "orbit-notify-refresh");
    action("megaphone", "Team activity", () => this.plugin.openBulletin({ focus: true }), "2", "orbit-notify-bulletin-button");
    action("settings", "Notification settings", () => this.plugin.openSettings(), "1");
    const status = node(header, "div", undefined, "orbit-notify-status"), attention = node(header, "div", undefined, "orbit-notify-attention");
    const list = node(root, "div", undefined, "orbit-notify-list"); list.id = `${this.uid}-list`; list.setAttribute("role", "region");
    this.wire(list);
    bar.fit();
    return { bar, readAll, refresh, tabs, status, attention, list };
  }
  wire(list) {
    const source = target => target.closest?.(".orbit-notify-row")?.dataset.source || "";
    const moved = () => { this.scrolled = Date.now(); };
    for (const name of ["wheel", "scroll", "touchmove"]) list.addEventListener(name, moved, { capture: true, passive: true });
    const release = () => { if (this.gripping) { this.gripping = false; moved(); } };
    list.addEventListener("touchstart", () => { this.gripping = true; moved(); }, { passive: true });
    for (const name of ["touchend", "touchcancel"]) list.addEventListener(name, release, { passive: true });
    list.addEventListener("mousedown", event => { if (event.button === 1 && event.target.closest?.(".orbit-notify-row")) event.preventDefault(); });
    list.addEventListener("pointerdown", () => {
      try { this.pressSelection = String(list.ownerDocument.getSelection?.() || ""); } catch { this.pressSelection = ""; }
      this.pressing = true; moved();
      const doc = list.ownerDocument, up = () => { doc.removeEventListener("pointerup", up, true); doc.removeEventListener("pointercancel", up, true); setTimeout(() => { this.pressing = false; }, 0); };
      doc.addEventListener("pointerup", up, true); doc.addEventListener("pointercancel", up, true);
    }, { capture: true });
    list.addEventListener("pointerdown", event => {
      const box = event.target;
      if (typeof box?.matches !== "function" || !box.matches(".orbit-ui-pane-body, .orbit-notify-list") || event.offsetX < box.clientWidth) return;
      this.gripping = true; moved();
      const doc = list.ownerDocument, up = () => { doc.removeEventListener("pointerup", up, true); doc.removeEventListener("pointercancel", up, true); release(); };
      doc.addEventListener("pointerup", up, true); doc.addEventListener("pointercancel", up, true);
    });
    list.addEventListener("click", event => {
      const link = event.target.closest?.("a.internal-link");
      if (!link) return;
      event.preventDefault(); event.stopPropagation();
      void this.app.workspace.openLinkText(link.dataset.href || link.getAttribute("href") || "", source(link), Keymap?.isModEvent?.(event) || false);
    });
    list.addEventListener("mouseover", event => {
      const link = event.target.closest?.("a.internal-link");
      if (link) this.app.workspace.trigger("hover-link", { event, source: VIEW, hoverParent: this, targetEl: link, linktext: link.dataset.href || link.getAttribute("href") || "", sourcePath: source(link) });
    });
    list.addEventListener("keydown", event => {
      const row = event.target.closest?.(".orbit-notify-row");
      if (!row || event.target !== row || !["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
      const rows = [...list.querySelectorAll(".orbit-notify-row")].filter(item => item.getClientRects().length), index = rows.indexOf(row);
      const next = event.key === "Home" ? rows[0] : event.key === "End" ? rows.at(-1) : rows[index + (event.key === "ArrowDown" ? 1 : -1)];
      if (next) { event.preventDefault(); next.focus(); }
    });
  }
  select(id) {
    if (this.plugin.tab() === id) return;
    this.plugin.setTab(id); void this.render(true);
  }
  renderHeader(shell, data) {
    if (!shell.readAll.classList.contains("is-pressed")) shell.readAll.disabled = !(data.tab === "todo" ? data.todoUnread : data.unread);
    const drawn = `${data.tab}\u0000${data.unread || ""}\u0000${data.todoUnread || ""}`;
    if (shell.headerDrawn === drawn) return;
    shell.headerDrawn = drawn;
    shell.tabs.set(data.tab);
    shell.tabs.setCount("activity", data.unread || ""); shell.tabs.setCount("todo", data.todoUnread || "");
    shell.list.setAttribute("aria-labelledby", `${this.uid}-tab-${data.tab}`);
    shell.bar.fit();
  }
  renderStatus(shell, data) {
    const { status, attention } = shell, plugin = this.plugin, items = [];
    const item = (icon, text, tone, title = "") => items.push([icon, t(text), tone, title]);
    const state = plugin.bannerState(), [icon, text, tone] = BANNER_STATUS[state] || BANNER_STATUS.unavailable;
    if (tone === "warning") item(icon, text, tone);
    const feed = FEED_STATUS[plugin.feed?.status?.state] || FEED_STATUS.idle;
    const accountError = plugin.account?.store?.lastError;
    if (accountError) item("cloud-off", "Your read marks could not be saved for your other devices", "warning", String(accountError?.message || accountError));
    if (plugin.feed?.status?.catchingUp) item("history", "Loading the last 30 days of activity…", "", plugin.feedDetails());
    else if (feed[1] !== "ok") item("git-branch", feed[0], feed[1], plugin.feedDetails());
    const drawn = JSON.stringify(items);
    if (shell.statusDrawn !== drawn || status.querySelector(".is-stalled")) {
      shell.statusDrawn = drawn;
      status.replaceChildren();
      for (const [itemIcon, itemText, itemTone, title] of items) {
        const element = node(status, "span", undefined, `orbit-notify-status-item${itemTone ? ` is-${itemTone}` : ""}`); glyph(element, itemIcon, "");
        node(element, "span", itemText); if (title) element.title = title;
      }
      status.hidden = !status.childElementCount;
    }
    this.syncBanners(attention, this.notices(data, state));
  }
  syncBanners(box, notices) {
    const wanted = new Set();
    let previous = null;
    for (const notice of notices) {
      wanted.add(notice.key);
      const drawn = JSON.stringify([notice.tone, notice.lines, (notice.actions || []).map(([label, , primary]) => [label, Boolean(primary)]), Boolean(notice.dismiss)]);
      let entry = this.banners.get(notice.key);
      if (!entry || entry.drawn !== drawn || entry.el.parentNode !== box) {
        entry?.el.remove();
        entry = this.drawBanner(box, notice, drawn);
        this.banners.set(notice.key, entry);
      }
      entry.notice = notice;
      const next = previous ? previous.el.nextSibling : box.firstChild;
      if (entry.el !== next) box.insertBefore(entry.el, next);
      previous = entry;
    }
    for (const [key, entry] of this.banners) if (!wanted.has(key)) { entry.el.remove(); this.banners.delete(key); }
  }
  drawBanner(box, notice, drawn) {
    const entry = { drawn, notice, el: null };
    const actions = (notice.actions || []).map(([label, , primary], index) => ({ label: t(label), variant: primary ? "primary" : "", onClick: event => entry.notice.actions?.[index]?.[1]?.(event) }));
    const shown = controls().banner(box, { tone: notice.tone, text: notice.lines.filter(Boolean), actions, live: true, closeLabel: t("Dismiss"),
      onClose: notice.dismiss ? event => entry.notice.dismiss?.(event) : undefined });
    shown.el.classList.add("orbit-notify-banner"); shown.el.dataset.banner = notice.key;
    entry.el = shown.el;
    return entry;
  }
  notices(data, state) {
    const plugin = this.plugin, os = platform(), list = [];
    const action = (label, task, primary = false) => [label, event => this.act(event.currentTarget, task), primary];
    const settings = (primary = false) => (SETTINGS_URL[os] ? [action("Open System Settings", () => plugin.openSystemSettings(), primary)] : []);
    if (data.error) return [{ key: "identity", tone: "error", lines: [t(data.error)] }];
    if (this.viewError) list.push({ key: "view-error", tone: "error", lines: [t(this.viewError)], dismiss: () => { this.viewError = ""; this.queue(); } });
    if (this.viewNote) list.push({ key: "view-note", tone: "info", lines: [this.viewNote], dismiss: () => { this.viewNote = ""; this.queue(); } });
    if (plugin.lastError && plugin.lastError !== this.viewError) list.push({ key: "plugin-error", tone: "error", lines: [t(plugin.lastError)], dismiss: () => { plugin.lastError = ""; this.queue(); } });
    if (state === "default") list.push({ key: "banners", tone: "info", lines: [t("System notifications are not on yet. Turn them on to get a banner when someone mentions or replies to you.")], actions: [action("Enable system notifications", () => plugin.permission(), true)] });
    else if (state === "denied") list.push({ key: "banners", tone: "warning", lines: [t("Obsidian is not allowed to send notifications."), t(STEPS[os])], actions: settings(true) });
    else if (state === "pending") list.push({ key: "banners", tone: "info", lines: [t("Test banner sent. Did you see it?")], actions: [action("I saw it", () => plugin.confirmBanner(true), true), action("I did not", () => plugin.confirmBanner(false))] });
    else if (state === "missed") list.push({ key: "banners", tone: "warning", lines: [t(STEPS[os]), QUIET_HOURS[os] && t(QUIET_HOURS[os])], actions: [...settings(true), action("Test again", () => plugin.sendTest())] });
    else if (state === "untested") list.push({ key: "banners", tone: "info", lines: [t(NEEDS[os]), t("Send a test banner once to check this device.")], actions: [action("Send test banner", () => plugin.sendTest(), true), ...settings()] });
    if (data.failed) list.push({ key: "failed", tone: "warning", lines: [t("{count} banners could not be sent. The notifications are still here.", { count: data.failed })], actions: [action("Retry", () => plugin.retry(), true)] });
    if (plugin.feed?.status?.state === "unavailable") list.push({ key: "feed", tone: "warning", lines: [t("Git activity is unavailable. Reminders still arrive."), t(plugin.feed.status.reason)], actions: [action("Retry", () => plugin.refresh({ force: true }))] });
    return list;
  }
  act(control, task) {
    this.viewError = "";
    return loading().runBusy(control?.nodeType === 1 ? control : null, () => task())
      .catch(error => { if (this.alive) this.viewError = error?.message || "Orbit notifications are unavailable."; })
      .finally(() => { if (this.alive) void this.render(true); });
  }
  rowAction(actor, api, error, callback) {
    return event => {
      const control = event?.currentTarget?.nodeType === 1 ? event.currentTarget : null, row = control?.classList.contains("orbit-notify-row") ? control : null;
      if (row?.orbitRunning) return row.orbitRunning;
      error.textContent = "";
      const run = loading().runBusy(row ? null : control, async () => {
        if (!this.plugin.sameIdentity(actor, api)) throw new Error("Identity changed. Refresh before acting on notifications.");
        const result = await callback(control, event?.type ? event : null);
        if (typeof result?.note === "string" && this.alive) this.viewNote = result.note;
        this.plugin.changed();
        if (this.alive) void this.render(true);
      }).catch(failure => { if (this.alive) this.live(error, ".orbit-notify-row-error").textContent = t(failure?.message || "Orbit notifications are unavailable."); });
      if (!row) return run;
      row.orbitRunning = run;
      return run.finally(() => { if (row.orbitRunning === run) row.orbitRunning = null; });
    };
  }
  live(element, selector) {
    if (element.isConnected) return element;
    const id = element.closest?.(".orbit-notify-row")?.dataset.id;
    const row = id && [...(this.shell?.list.querySelectorAll(".orbit-notify-row") || [])].find(item => item.dataset.id === id);
    return row?.querySelector(selector) || element;
  }
  renderList(shell, data) {
    const list = shell.list, doc = list.ownerDocument;
    this.data = data;
    this.endStart();
    if (data.error) {
      this.resetPanes(); this.menus = new Map();
      list.replaceChildren(); node(list, "div", t("Notifications appear here once Orbit Identity is ready."), "orbit-ui-empty"); list.dataset.tab = "";
      return;
    }
    if (data.api !== this.shownApi) {
      this.resetPanes(); list.replaceChildren(); this.shownApi = data.api; list.dataset.tab = "";
    }
    const tabChanged = list.dataset.tab !== data.tab;
    let tabEntry = this.tabBoxes.get(data.tab), built = false;
    if (!tabEntry || !tabEntry.box) {
      built = true;
      if (this.box?.isConnected) {
        for (const p of this.panes.values()) p.savedScrollTop = p.body.scrollTop;
        this.box.remove();
      }
      list.querySelector(":scope > .orbit-ui-empty")?.remove();
      this.panes = new Map();
      const box = this.buildPanes(list, data.tab);
      tabEntry = { box, panes: this.panes };
      this.tabBoxes.set(data.tab, tabEntry);
      this.box = box;
      list.dataset.tab = data.tab;
    } else if (tabChanged || !tabEntry.box.isConnected) {
      if (this.box && this.box !== tabEntry.box && this.box.isConnected) {
        for (const p of this.panes.values()) p.savedScrollTop = p.body.scrollTop;
        this.box.remove();
      }
      list.querySelector(":scope > .orbit-ui-empty")?.remove();
      this.box = tabEntry.box;
      this.panes = tabEntry.panes;
      if (!this.box.isConnected) list.insertBefore(this.box, list.firstElementChild || null);
      if (tabChanged) {
        for (const p of this.panes.values()) {
          if (Number.isFinite(p.savedScrollTop) && Math.abs(p.body.scrollTop - p.savedScrollTop) > 0.5) p.body.scrollTop = p.savedScrollTop;
        }
      }
      list.dataset.tab = data.tab;
    }
    const active = doc.activeElement, focus = list.contains(active) ? this.focusPoint(list, active) : null;
    const places = built ? new Map() : this.places(list), top = list.scrollTop, groups = this.groups(data);
    const plan = [...groups].map(([id, rows]) => [id, rows, rows.length > 0 && this.plugin.paneOpen(data.tab, id, id === PANES[data.tab].last)]);
    const firstPaint = Math.max(1, Math.ceil(INBOX_FIRST_PAINT_ROWS / Math.max(1, plan.filter(([, , open]) => open).length)));
    let opened = 0;
    for (const [id, rows, open] of plan) {
      const pane = this.panes.get(id), emptying = !open && !rows.length && pane.open && (pane.drawn.size > 0 || Boolean(pane.folding));
      this.paneState(pane, rows.length, open || emptying);
      if (open) { opened++; this.reconcile(pane, rows, data, places.get(id), firstPaint); } else this.clearPane(pane);
      if (emptying) this.foldWhenLeft(pane);
    }
    this.menus = new Map([...this.panes.values()].flatMap(pane => [...pane.drawn].map(([id, item]) => [id, item.menus])));
    this.box.classList.toggle("is-collapsed", !opened);
    list.querySelector(":scope > .orbit-notify-panes-empty")?.remove();
    if (!opened) {
      const box = node(list, "div", undefined, "orbit-notify-panes-empty"), any = [...groups.values()].some(rows => rows.length);
      if (data.tab === "todo") this.empty(box, "circle-check", any ? "Nothing to do. Archived to-dos stay below for 30 days." : "Nothing to do: tasks assigned to you, votes and pages to review appear here.");
      else this.empty(box, "bell", any ? "No unread activity." : "No new activity: mentions, discussions, progress, edits and notices for you appear here.");
    }
    this.inert(this.box);
    if (top && Math.abs(list.scrollTop - top) > 0.5) list.scrollTop = top;
    this.restore(list, places);
    if (focus) this.refocus(list, focus);
    this.times(list); this.tick();
    this.sweep();
    for (const pane of this.panes.values()) for (const item of pane.drawn.values()) if (item.near || item.local) this.fill(item);
    this.writeSnapshot(data);
  }
  writeSnapshot(data) {
    const store = this.snapshotFor(data.actor);
    if (!store || !this.box?.isConnected) return;
    const panes = [];
    for (const pane of this.panes.values()) {
      const rows = [];
      if (pane.open) for (const record of pane.drawn.values()) {
        if (rows.length >= INBOX_SNAPSHOT_ROWS) break;
        const stored = this.rowSnapshot(record.node);
        if (stored) rows.push(stored);
      }
      panes.push({ id: pane.id, open: Boolean(pane.open), count: pane.total || 0, rows });
    }
    store.write({ tab: data.tab, unread: data.unread || 0, todoUnread: data.todoUnread || 0, panes });
  }
  rowSnapshot(row) {
    if (!row?.isConnected || row.classList.contains("is-conflict") || row.classList.contains("is-snapshot") || row.dataset.kind === PROVIDED_KIND) return null;
    const top = row.querySelector(".orbit-notify-card-top"), title = top?.querySelector(".orbit-notify-card-title"), lead = top?.firstElementChild;
    if (!title) return null;
    const chip = lead && lead !== title ? lead : null, time = row.querySelector(".orbit-notify-meta .orbit-notify-time[data-at]");
    return storedRowModel({ id: row.dataset.id, kind: row.dataset.kind, section: row.dataset.section, read: row.classList.contains("is-read"), todo: row.classList.contains("is-todo"),
      chip: chip?.textContent || "", tone: chip?.dataset.tone || "", title: title.textContent, phrase: row.querySelector(".orbit-notify-phrase")?.textContent || "", at: Number(time?.dataset.at) || 0 });
  }
  groups(data) {
    this.groupsMemo ||= new Map();
    const cached = this.groupsMemo.get(data.tab);
    if (cached && cached.actor === data.actor && cached.epoch === data.epoch && cached.rev === data.rev
      && (data.tab === "todo" ? cached.todo === data.todo && cached.archived === data.archived : cached.activity === data.activity)) {
      return cached.groups;
    }
    const { sections, last } = PANES[data.tab], groups = new Map([...sections, last].map(id => [id, []]));
    if (data.tab === "todo") { for (const row of data.todo) groups.get(todoSection(row) || "tasks").push(row); groups.get(last).push(...data.archived); }
    else for (const entry of data.activity) groups.get(entry.read ? last : activitySection(entry))?.push(entry);
    this.groupsMemo.set(data.tab, { actor: data.actor, epoch: data.epoch, rev: data.rev, todo: data.todo, archived: data.archived, activity: data.activity, groups });
    return groups;
  }
  buildPanes(list, tab) {
    const { sections, last } = PANES[tab], box = node(list, "div", undefined, "orbit-ui-panes orbit-notify-panes");
    for (const id of [...sections, last]) {
      if (box.childElementCount) this.divider(box, id);
      const el = node(box, "section", undefined, "orbit-ui-pane orbit-notify-pane"); el.dataset.pane = id;
      const header = this.paneHeader(el, tab, id), body = node(el, "div", undefined, "orbit-ui-pane-body orbit-notify-pane-body");
      body.id = `${this.uid}-pane-${id}`; header.element.setAttribute("aria-controls", body.id);
      const rows = node(body, "div", undefined, "orbit-notify-rows"); rows.setAttribute("role", "list"); rows.setAttribute("aria-labelledby", `${this.uid}-pane-title-${id}`);
      const pane = { id, tab, el, header, body, list: rows, count: PAGE, drawn: new Map(), rows: [], fresh: 0, end: null, near: null, keyed: null, total: 0 };
      this.sized?.set(rows, () => this.floor(pane)); this.sizes?.observe(rows);
      const Observer = el.ownerDocument.defaultView?.IntersectionObserver;
      if (typeof Observer === "function") pane.near = new Observer(entries => {
        for (const entry of entries) { const item = this.slots.get(entry.target); if (!item) continue; item.near = entry.isIntersecting; if (item.near) this.fill(item); }
      }, { root: body, rootMargin: "300px 0px" });
      body.addEventListener("scroll", () => { if (!body.scrollTop && pane.fresh) { pane.fresh = 0; this.chip(pane); } }, { passive: true });
      this.panes.set(id, pane);
    }
    this.resizable(box, tab);
    return box;
  }
  paneState(pane, count, open) {
    const { el, header } = pane, tab = pane.tab;
    el.classList.toggle("is-folded", !open); el.classList.toggle("is-empty", !count);
    el.style.flexGrow = open ? String(this.plugin.paneShare(tab, pane.id)) : "";
    header.count.textContent = String(count); header.element.setAttribute("aria-expanded", String(open));
    if (count) { header.element.removeAttribute("aria-disabled"); header.element.tabIndex = 0; } else { header.element.setAttribute("aria-disabled", "true"); header.element.tabIndex = -1; }
    pane.open = open; pane.total = count;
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
    pane.drawn.clear(); pane.rows = []; pane.count = PAGE; pane.fresh = 0; this.chip(pane);
    pane.end?.disconnect(); pane.end = null;
  }
  resetPanes() {
    const seenPanes = new Set(this.panes.values());
    if (this.tabBoxes) {
      for (const entry of this.tabBoxes.values()) {
        for (const pane of entry.panes.values()) seenPanes.add(pane);
        entry.box?.remove?.();
      }
      this.tabBoxes.clear();
    }
    for (const pane of seenPanes) { pane.keyed?.dispose(); pane.keyed = null; pane.near?.disconnect(); pane.end?.disconnect(); this.sizes?.unobserve(pane.list); }
    this.panes = new Map(); this.box = null;
  }
  reconcile(pane, rows, data, place = null, firstPaint = INBOX_FIRST_PAINT_ROWS) {
    const total = rows.length, before = new Set(pane.rows.map(row => row.id));
    if (place?.id && before.size) {
      const index = rows.findIndex(row => row.id === place.id), added = index > 0 ? rows.slice(0, index).filter(row => !before.has(row.id)).length : 0;
      if (added) { pane.count += added; pane.fresh += added; }
    } else if (!pane.body.scrollTop) pane.fresh = 0;
    pane.rows = rows; pane.count = Math.min(Math.max(pane.count, Math.min(PAGE, total)), total);
    const used = new Set(), items = rows.slice(0, pane.count).map(row => this.rowItem(row, data, used));
    pane.keyed ||= this.rowList(pane);
    const drawing = pane.keyed.set(items, { firstPaint, context: data });
    pane.drawn = this.drawnOf(pane, items);
    this.chip(pane);
    if (!pane.end) pane.end = sentinel(pane.body, { root: pane.body, more: () => this.grow(pane), label: left => t("Show {count} older", { count: left }) });
    pane.end.update(total - pane.count, { after: drawing });
    return drawing;
  }
  rowList(pane) {
    return keyed().keyedList(pane.list, {
      key: item => item.key,
      sig: item => item.sig,
      create: (item, { context }) => this.createRow(pane, item, context),
      update: (node, item, { context }) => this.updateRow(pane, node, item, context),
      discard: (row) => this.releaseRow(pane, row),
      motion: { followers: () => this.followersOf(pane) },
      keep: INBOX_KEPT_ROWS,
    });
  }
  followersOf(pane) {
    const after = [];
    for (let node = pane.el.nextElementSibling; node; node = node.nextElementSibling) after.push(node);
    return after;
  }
  drawnOf(pane, items) {
    const drawn = new Map();
    for (const item of items) {
      const row = pane.keyed.nodeOf(item.key), record = row && this.records.get(row);
      if (record) drawn.set(item.id, record);
    }
    return drawn;
  }
  rowKey(row, data) {
    if (data.tab === "todo") return `todo:${row.id}`;
    if (row.reminder) {
      const reminder = row.reminder, source = reminder.commentId ? null : record(data.api, "task", reminder.targetId)?.source;
      if (reminder.commentId) return `comment:${reminder.commentId}`;
      return source?.path && Number.isSafeInteger(source.line) ? `mention:${source.path}:${source.line + 1}` : `entry:${row.id}`;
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
    const ref = commentRef(row);
    if (!ref) return null;
    const thread = this.plugin.commentThread(ref.topicId);
    return thread && !thread.deleted && thread.comments.some(item => item.id === ref.commentId && !item.deleted) ? thread : null;
  }
  commentCard(row, data, thread) {
    const { actor, api } = data, plugin = this.plugin, ids = (row.rows || [row]).map(item => item.id), ref = commentRef(row);
    const target = { ...row, topicKind: "document", topicId: ref.topicId, commentId: ref.commentId };
    const comment = thread.comments.find(item => item.id === ref.commentId), anchor = thread.anchor || {};
    const { item, lead, main } = this.row(row.id, `is-card is-comment ${row.read ? "is-read" : "is-unread"}`, row.read ? "read" : activitySection(row));
    item.dataset.kind = activityKind(row); item.dataset.thread = thread.id; item.dataset.comment = comment.id;
    if (!row.read) { const dot = node(lead, "span", undefined, "orbit-ui-dot orbit-notify-dot"); dot.setAttribute("aria-label", t("Unread")); dot.setAttribute("role", "img"); }
    lead.classList.add("is-slim");
    const error = node(main, "p", undefined, "orbit-notify-row-error"); error.setAttribute("role", "alert");
    const open = this.rowAction(actor, api, error, (_control, event) => plugin.openCommentThread(actor, target, api, event));
    const archive = this.rowAction(actor, api, error, () => plugin.markActivity(ids, true)), unread = this.rowAction(actor, api, error, () => plugin.markActivity(ids, false));
    const top = node(main, "div", undefined, "orbit-notify-card-top"); main.insertBefore(top, error);
    const [chip, tone] = activityChip(row);
    controls().chip(top, { text: t(chip), tone }).classList.add("orbit-notify-kind");
    const title = node(top, "span", (thread.document?.path || thread.path || row.path || "").split("/").at(-1).replace(/\.md$/i, "") || t("Untitled"), "orbit-notify-card-title"); this.label(item, title);
    if (thread.path) title.title = thread.path;
    if (thread.document && documentState().DOCUMENT_STATE_LOOKS[thread.document.state]) documentState().documentStateChip(top, thread.document);
    const meta = node(main, "div", undefined, "orbit-ui-meta orbit-notify-meta"); main.insertBefore(meta, error);
    if (!agentTags().renderAgentTags(meta, { agent: comment.agent, authors: comment.authors, members: data.roster })) node(meta, "strong", displayName(comment.author, data.roster), "orbit-notify-actor");
    this.time(meta, Date.parse(comment.createdAt || "") || row.at);
    glueTail(meta);
    const people = [...new Map(thread.comments.filter(item => !item.deleted).map(item => identities().identityOfAuthors(item.authors, item.agent || null, item.author)).filter(Boolean).map(identity => [identities().identityId(identity), identity])).values()];
    const text = node(main, "p", plainText(comment.body, 600), "orbit-notify-comment-text"); main.insertBefore(text, error);
    const passage = anchor.quote || anchor.original || "";
    if (passage) { const quote = node(main, "blockquote", plainText(passage, 300), "orbit-notify-excerpt orbit-notify-comment-quote"); main.insertBefore(quote, error); }
    const headings = (anchor.headings || []).map(entry => (typeof entry === "string" ? entry : entry?.text || "")).filter(Boolean);
    const place = [headings.join(" › "), Number.isInteger(anchor.startLine) ? t("Line {line}", { line: anchor.startLine }) : ""].filter(Boolean).join(" · ");
    if (place) { const where = node(main, "div", place, "orbit-ui-meta orbit-notify-comment-place"); main.insertBefore(where, error); }
    if (ids.length > 1 || people.length > 1) {
      const line = node(main, "div", undefined, "orbit-ui-meta orbit-notify-thread-line"); main.insertBefore(line, error);
      if (ids.length > 1) node(line, "span", t("+{count} more", { count: ids.length - 1 }), "orbit-notify-more");
      if (people.length > 1) this.fitRow(line, agentTags().renderParticipants(line, people, { actor, members: data.roster, shown: people.length }));
    }
    const bar = node(main, "div", undefined, "orbit-notify-todo-actions"); main.insertBefore(bar, error);
    textButton(bar, "Reply", () => this.openComposer(target, data, main, error, comment), "mod-primary").dataset.action = "reply";
    if (!row.read) textButton(bar, "Archive", archive).dataset.action = "archive";
    const resolved = thread.state === "resolved", root = thread.comments[0], owner = Boolean(root && (root.author === actor || root.authors?.includes(actor)));
    const resolve = this.rowAction(actor, api, error, () => plugin.resolveCommentThread(target, !resolved));
    if (resolved) controls().chip(top, { text: t("Resolved"), tone: "green", size: "s" }).classList.add("orbit-notify-kind");
    this.overflow(main, [["Open", "arrow-up-right", () => open({}), "open"], ...(owner ? [[resolved ? "Reopen" : "Resolve", resolved ? "rotate-ccw" : "check", () => resolve({}), resolved ? "reopen" : "resolve"]] : []),
      row.read ? ["Mark as unread", "circle-dot", () => unread({}), "unread"] : ["Archive", "archive", () => archive({}), "archive"]], error);
    item.classList.add("has-overflow");
    this.clickable(item, open);
    if (plugin.replyDrafts?.has(comment.id)) this.openComposer(target, data, main, error, comment, { focus: false });
    return { node: item, fill: null };
  }
  openComposer(row, data, main, error, comment, { focus = true } = {}) {
    const plugin = this.plugin, drafts = (plugin.replyDrafts ||= new Map());
    let box = main.querySelector(".orbit-notify-composer");
    if (!box) {
      box = node(main, "div", undefined, "orbit-notify-composer"); main.insertBefore(box, error);
      const field = node(box, "textarea", undefined, "orbit-notify-composer-input");
      field.rows = 2; field.value = drafts.get(comment.id) || "";
      field.placeholder = t("Reply to {name}", { name: displayName(comment.author, data.roster) }); field.setAttribute("aria-label", t("Reply"));
      const close = () => { drafts.delete(comment.id); box.remove(); };
      const send = this.rowAction(data.actor, data.api, error, async () => {
        const text = field.value.trim();
        if (!text) return;
        await plugin.replyToComment(row, text);
        close();
      });
      field.addEventListener("input", () => drafts.set(comment.id, field.value));
      field.addEventListener("keydown", event => {
        if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) { event.preventDefault(); event.stopPropagation(); send({}); }
        else if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(); }
      });
      const actions = node(box, "div", undefined, "orbit-notify-todo-actions");
      textButton(actions, "Send", send, "mod-primary").dataset.action = "send";
      textButton(actions, "Cancel", close).dataset.action = "cancel";
      drafts.set(comment.id, field.value);
    }
    if (focus) box.querySelector("textarea")?.focus();
  }
  activitySignature(row, data, facts) {
    const { rows, reminder, ...fields } = row, plugin = this.plugin;
    const thread = this.commentThreadOf(row);
    if (thread) {
      const comment = thread.comments.find(item => item.id === commentRef(row).commentId), anchor = thread.anchor || {};
      return JSON.stringify(["c", language(), data.dayStamp, row.id, Boolean(row.read), (rows || []).map(item => item.id), thread.path, thread.state || "", comment.body, comment.author, comment.authors, comment.agent, comment.createdAt,
        anchor.quote || anchor.original || "", anchor.headings || [], anchor.startLine ?? null, displayName(comment.author, data.roster), thread.document?.state || "", thread.document?.path || "",
        thread.comments.map(item => [item.author, item.authors, item.agent, Boolean(item.deleted)])]);
    }
    const sender = reminder ? displayName(reminder.sender || facts.sender, data.roster, reminder.agent === true) : displayName(row.sender, data.roster, row.agent === true && row.kind !== "agent");
    const head = reminder ? "" : rows ? plugin.headRow(row)?.id || "" : row.id;
    const noticeRecord = row.kind === "agent" ? plugin.noticeOfAgentRow(data.actor, row) : row.kind === "message" ? plugin.noticeOf(row)?.record || null : null;
    const notice = noticeRecord ? [noticeRecord.id, plugin.noticeRecipientsOf(noticeRecord).map(identity => identities().identityKey(identity)), plugin.noticeSendersOf(noticeRecord).map(identity => identities().identityKey(identity))] : "";
    return JSON.stringify(["a", language(), data.dayStamp, fields, (rows || []).map(item => item.id), reminder || null, facts, sender, head, notice]);
  }
  todoSignature(row, data, facts) {
    const { api, actor } = data, plugin = this.plugin, receipt = plugin.delivery?.receipt(actor, row.id);
    const task = row.kind === "task" ? record(api, "task", row.targetId) : null, decision = row.kind === "decision" ? record(api, "decision", row.targetId) : null;
    const ballot = decision ? record(api, "ballot", `${row.targetId}--${actor}`) : null, release = row.kind === "release" ? plugin.releaseOf(row.targetId) : null;
    const board = plugin.boardApi(), decisions = plugin.decisionsApi(), sync = plugin.syncApi(), path = this.taskNotePath(row);
    return JSON.stringify(["t", language(), data.dayStamp, row, facts, plugin.todoRead(row.id), receipt?.status || "", receipt?.until > data.now ? receipt.until : 0,
      task && [task.values, task.source?.path || "", task.assignees || null], decision && [decision.values, Boolean(decision.archived)],
      ballot && [ballot.values, Object.keys(ballot.conflicts || {})], displayName(row.sender || facts.sender, data.roster, row.agent === true),
      release && [release.title || "", Boolean(release.prompt), Boolean(release.guide)], row.kind === "page" ? plugin.pageTarget(row.targetId, api) : "",
      path && [plugin.allowed(path, api), Boolean(this.app.vault.getAbstractFileByPath(path))],
      [typeof board?.updateTask, typeof board?.openReviews, Boolean(decisions), typeof decisions?.vote, typeof sync?.renderConflict, typeof sync?.openConflict]]);
  }
  taskNotePath(row) {
    return row.kind === "task" && row.sourcePath && !isPersonalTaskPath(row.sourcePath) && !inStore(row.sourcePath) ? row.sourcePath : "";
  }
  createRow(pane, item, data) {
    if (item.stored) return this.storedRow(item.stored);
    const building = this.building = new Map();
    let built;
    try { built = data.tab === "todo" ? this.todoRow(item.row, data, item.facts) : this.activityRow(item.row, data, item.facts); }
    finally { this.building = null; }
    const menus = building.get(item.id) || [], previous = pane.drawn.get(item.id);
    const record = { id: item.id, key: item.sig, node: built.node, slot: built.node.querySelector(".orbit-notify-excerpt-slot"), fill: built.fill, menus, near: Boolean(previous?.near), local: item.row?.kind === "message" };
    this.records.set(built.node, record);
    if (record.slot) { this.slots.set(record.slot, record); this.cached(record.slot, item.id); pane.near?.observe(record.slot); }
    pane.drawn.set(item.id, record);
    (this.menus ||= new Map()).set(item.id, menus);
    return built.node;
  }
  releaseRow(pane, row) {
    const record = this.records.get(row);
    if (!record) return;
    this.records.delete(row);
    if (record.slot) { pane.near?.unobserve(record.slot); this.slots.delete(record.slot); }
    if (pane.drawn.get(record.id) === record) pane.drawn.delete(record.id);
  }
  grow(pane) {
    if (!this.data || !pane.open || this.panes.get(pane.id) !== pane) return;
    pane.count = nextCount(pane.count, pane.rows.length);
    this.reconcile(pane, pane.rows, this.data);
    this.menus = new Map([...(this.menus || []), ...[...pane.drawn].map(([id, item]) => [id, item.menus])]);
    this.times(pane.list);
  }
  chip(pane) { pane.header.fresh.set(pane.fresh); }
  times(root) {
    for (const element of root.querySelectorAll(".orbit-notify-time[data-at]")) {
      const at = Number(element.dataset.at), text = element.dataset.template ? t(element.dataset.template, { time: relativeTime(at) }) : relativeTime(at);
      if (element.textContent !== text) element.textContent = text;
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
      const row = [...body.querySelectorAll(".orbit-notify-row")].find(item => !item.classList.contains("is-leaving") && item.getBoundingClientRect().bottom > edge + 1);
      map.set(pane.dataset.pane, { top: body.scrollTop, id: row?.dataset.id || "", offset: row ? row.getBoundingClientRect().top - edge : 0 });
    }
    return map;
  }
  restore(list, places) {
    for (const pane of list.querySelectorAll(".orbit-ui-pane[data-pane]")) {
      const place = places.get(pane.dataset.pane), body = pane.querySelector(".orbit-ui-pane-body");
      if (!place || !body) continue;
      const row = place.id && [...body.querySelectorAll(".orbit-notify-row")].find(item => item.dataset.id === place.id);
      const targetTop = Math.max(0, row ? body.scrollTop + (row.getBoundingClientRect().top - body.getBoundingClientRect().top) - place.offset : place.top);
      if (Math.abs(targetTop - body.scrollTop) > 0.5) body.scrollTop = targetTop;
    }
  }
  focusPoint(list, active) {
    const row = active.closest?.(".orbit-notify-row");
    if (!row) return ["pane", "divider"].includes(active.dataset?.action) ? { pane: active.dataset.pane || "", action: active.dataset.action } : null;
    const rows = [...list.querySelectorAll(".orbit-notify-row")].filter(item => item.getClientRects().length), index = rows.indexOf(row);
    return { id: row.dataset.id, key: row.dataset.key || "", section: row.dataset.section, action: active === row ? "" : active.dataset?.action || "", near: [rows[index + 1], rows[index - 1]].filter(Boolean).map(item => item.dataset.id) };
  }
  refocus(list, focus) {
    const header = pane => [...list.querySelectorAll('[data-action="pane"]')].find(item => item.dataset.pane === pane && item.tabIndex >= 0);
    if (focus.pane !== undefined) {
      const same = [...list.querySelectorAll(`[data-action="${focus.action}"]`)].find(item => item.dataset.pane === focus.pane && item.tabIndex >= 0);
      (same || header(focus.pane) || list.querySelector('[data-action="pane"][tabindex="0"]'))?.focus({ preventScroll: true }); return;
    }
    const visible = id => [...list.querySelectorAll(".orbit-notify-row")].find(item => item.dataset.id === id && item.getClientRects().length);
    const row = (focus.key && [...list.querySelectorAll(".orbit-notify-row")].find(item => item.dataset.key === focus.key && item.getClientRects().length)) || visible(focus.id);
    if (row) { ((focus.action && row.querySelector(`[data-action="${focus.action}"]`)) || row).focus({ preventScroll: true }); return; }
    (focus.near.map(visible).find(Boolean) || header(focus.section) || list.querySelector('[data-action="pane"][tabindex="0"]'))?.focus({ preventScroll: true });
  }
  empty(parent, icon, text) { const box = node(parent, "div", undefined, "orbit-ui-empty orbit-notify-empty"); glyph(box, icon, ""); node(box, "p", t(text)); }
  paneHeader(pane, tab, id) {
    const [label, tone, describe] = PANE_LABELS[id] || [id, "", ""], element = node(pane, "div", undefined, "orbit-ui-pane-header orbit-notify-pane-header");
    element.dataset.action = "pane"; element.dataset.pane = id; element.setAttribute("role", "button");
    if (describe) element.title = t(describe);
    const title = node(element, "span", t(label), tone ? "orbit-ui-chip orbit-notify-pane-chip" : "orbit-ui-pane-title"); title.id = `${this.uid}-pane-title-${id}`;
    if (tone) title.dataset.tone = tone;
    const count = node(element, "span", "", "orbit-ui-count");
    const fresh = controls().newItemsPill(element, { onClick: () => {
      const state = this.panes.get(id); if (!state) return;
      state.fresh = 0; this.chip(state); state.body.scrollTo?.({ top: 0, behavior: reduced(state.body) ? "auto" : "smooth" });
    } });
    fresh.el.classList.add("orbit-notify-new");
    const toggle = () => {
      if (element.getAttribute("aria-disabled") === "true") return;
      this.plugin.setPaneOpen(tab, id, element.getAttribute("aria-expanded") !== "true"); void this.render(true);
    };
    element.addEventListener("click", toggle);
    element.addEventListener("keydown", event => { if ((event.key === "Enter" || event.key === " ") && event.target === element) { event.preventDefault(); toggle(); } });
    return { element, count, fresh };
  }
  divider(box, id) {
    const line = node(box, "div", undefined, "orbit-ui-pane-divider"); line.dataset.action = "divider"; line.dataset.pane = id;
    line.setAttribute("role", "separator"); line.setAttribute("aria-orientation", "horizontal"); line.setAttribute("aria-label", t("Drag to resize the sections"));
    return line;
  }
  pair(box, line) {
    const panes = [...box.querySelectorAll(":scope > .orbit-ui-pane")], open = pane => !pane.classList.contains("is-folded"), index = panes.indexOf(line.nextElementSibling);
    return { above: panes.slice(0, index).reverse().find(open), below: panes.slice(index).find(open) };
  }
  inert(box) {
    for (const line of box.querySelectorAll(":scope > .orbit-ui-pane-divider")) {
      const { above, below } = this.pair(box, line), live = Boolean(above && below);
      line.classList.toggle("is-inert", !live); line.tabIndex = live ? 0 : -1;
      if (live) { line.removeAttribute("aria-hidden"); line.setAttribute("aria-valuenow", String(Math.round((100 * (Number(above.style.flexGrow) || 1)) / ((Number(above.style.flexGrow) || 1) + (Number(below.style.flexGrow) || 1))))); }
      else line.setAttribute("aria-hidden", "true");
    }
  }
  resizable(box, tab) {
    for (const line of box.querySelectorAll(":scope > .orbit-ui-pane-divider")) {
      line.setAttribute("aria-valuemin", "0"); line.setAttribute("aria-valuemax", "100");
      const share = pane => Number(pane.style.flexGrow) || 1;
      const value = (above, below) => line.setAttribute("aria-valuenow", String(Math.round((100 * share(above)) / (share(above) + share(below)))));
      const resize = (start, delta) => {
        const { above, below } = start, total = start.a + start.b, sum = start.sa + start.sb, height = Math.min(Math.max(start.a + delta, PANE_MIN), Math.max(PANE_MIN, total - PANE_MIN));
        const next = Math.min(Math.max((sum * height) / total, SHARE_MIN), sum - SHARE_MIN);
        above.style.flexGrow = String(next); below.style.flexGrow = String(sum - next); value(above, below);
      };
      const measure = () => { const { above, below } = this.pair(box, line); return above && below ? { above, below, a: above.getBoundingClientRect().height, b: below.getBoundingClientRect().height, sa: share(above), sb: share(below) } : null; };
      const save = ({ above, below }) => this.plugin.setPaneShares(tab, { [above.dataset.pane]: share(above), [below.dataset.pane]: share(below) });
      line.addEventListener("pointerdown", event => {
        const start = event.button === 0 ? measure() : null;
        if (!start) return;
        event.preventDefault(); const y = event.clientY;
        try { line.setPointerCapture(event.pointerId); } catch {}
        line.classList.add("is-dragging"); box.classList.add("is-resizing");
        const move = next => resize(start, next.clientY - y);
        const stop = commit => {
          this.stopDrag = null;
          line.removeEventListener("pointermove", move); line.removeEventListener("pointerup", up); line.removeEventListener("pointercancel", cancel); line.ownerDocument.removeEventListener("keydown", escape, true);
          line.classList.remove("is-dragging"); box.classList.remove("is-resizing");
          if (commit) save(start); else { start.above.style.flexGrow = String(start.sa); start.below.style.flexGrow = String(start.sb); value(start.above, start.below); }
        };
        const up = () => stop(true), cancel = () => stop(false);
        const escape = key => { if (key.key === "Escape") { key.preventDefault(); key.stopPropagation(); stop(false); } };
        this.stopDrag = () => { this.stopDrag = null; stop(false); };
        line.addEventListener("pointermove", move); line.addEventListener("pointerup", up); line.addEventListener("pointercancel", cancel); line.ownerDocument.addEventListener("keydown", escape, true);
      });
      line.addEventListener("keydown", event => {
        if (!["ArrowUp", "ArrowDown"].includes(event.key)) return;
        const start = measure(); if (!start) return;
        event.preventDefault(); resize(start, event.key === "ArrowUp" ? -PANE_STEP : PANE_STEP); save(start);
      });
      line.addEventListener("dblclick", () => {
        const pair = measure(); if (!pair) return;
        const sum = pair.sa + pair.sb; pair.above.style.flexGrow = pair.below.style.flexGrow = String(sum / 2); value(pair.above, pair.below); save(pair);
      });
    }
  }
  row(id, className, section) {
    const item = node(this.contentEl.ownerDocument.createElement("div"), "div", undefined, `orbit-notify-row ${className}`.trim()); item.remove(); item.dataset.id = id; item.dataset.section = section; item.tabIndex = 0; item.setAttribute("role", "listitem");
    return { item, lead: node(item, "div", undefined, "orbit-notify-lead"), main: node(item, "div", undefined, "orbit-notify-main") };
  }
  label(item, line) { line.id = `${this.uid}-${item.dataset.id.slice(0, 16)}`; item.setAttribute("aria-labelledby", line.id); }
  time(parent, at, template = "") {
    const element = node(parent, "span", "", template ? "orbit-notify-time is-wrapped" : "orbit-notify-time"); element.dataset.at = String(at);
    if (template) element.dataset.template = template;
    element.title = new Date(at).toLocaleString(language());
    return element;
  }
  clickable(item, open) {
    item.orbitOpen = open;
    if (item.orbitClickable) return;
    item.orbitClickable = true;
    const go = event => {
      const run = item.orbitOpen, hit = event.target.closest?.(INTERACTIVE);
      if (!run || (hit && hit !== item && item.contains(hit)) || (selectedIn(item) && selectionText(item) !== (this.pressSelection || ""))) return;
      run(event);
    };
    item.addEventListener("click", event => { if (event.button === 0) go(event); });
    item.addEventListener("auxclick", event => { if (event.button === 1) { event.preventDefault(); go(event); } });
    item.addEventListener("keydown", event => { if (event.key === "Enter" && event.target === item && item.orbitOpen) { event.preventDefault(); item.orbitOpen(event); } });
  }
  updateRow(pane, node, item, data) {
    const fresh = this.createRow(pane, item, data);
    if (!node || !fresh || fresh === node || item.stored || node.classList.contains("is-snapshot") || fresh.classList.contains("is-snapshot") || node.classList.contains("is-leaving")) return fresh;
    this.releaseRow(pane, node);
    for (const name of node.getAttributeNames()) if (!KEPT_ROW_ATTRIBUTES.has(name) && !fresh.hasAttribute(name)) node.removeAttribute(name);
    for (const name of fresh.getAttributeNames()) if (!KEPT_ROW_ATTRIBUTES.has(name)) node.setAttribute(name, fresh.getAttribute(name));
    node.replaceChildren(...fresh.childNodes);
    if (fresh.orbitOpen) this.clickable(node, fresh.orbitOpen); else node.orbitOpen = null;
    const record = this.records.get(fresh);
    if (record) { this.records.delete(fresh); record.node = node; this.records.set(node, record); }
    return node;
  }
  context(meta, parts = []) {
    for (const part of parts) {
      if (Array.isArray(part.size)) {
        const size = node(meta, "span", undefined, "orbit-notify-size"); size.title = t("{added} lines added, {removed} removed", { added: part.size[0], removed: part.size[1] });
        node(size, "span", `+${part.size[0]}`, "is-added"); node(size, "span", `−${part.size[1]}`, "is-removed"); continue;
      }
      const element = node(meta, "span", part.text, part.tone ? "orbit-ui-chip" : part.fluid ? "orbit-notify-fluid" : "");
      if (part.tone) element.dataset.tone = part.tone;
    }
  }
  activityRow(row, data, facts = this.factsOf(row, { ...data, tab: "activity" })) {
    if (row.kind === PROVIDED_KIND) return this.providedRow(row, data);
    if (row.kind === "message") return this.messageRow(row, data);
    const thread = this.commentThreadOf(row);
    if (thread) return this.commentCard(row, data, thread);
    const { actor, api } = data, plugin = this.plugin, reminder = row.reminder || null, ids = (row.rows || [row]).map(item => item.id);
    const target = facts.target || { kind: reminder?.kind || "none" }, gone = Boolean(target.gone);
    const { item, lead, main } = this.row(row.id, `is-card ${row.read ? "is-read" : "is-unread"}${gone ? " is-gone" : ""}`, row.read ? "read" : activitySection(row));
    item.dataset.kind = activityKind(row);
    if (!row.read) { const dot = node(lead, "span", undefined, "orbit-ui-dot orbit-notify-dot"); dot.setAttribute("aria-label", t("Unread")); dot.setAttribute("role", "img"); }
    lead.classList.add("is-slim");
    const error = node(main, "p", undefined, "orbit-notify-row-error"); error.setAttribute("role", "alert");
    const open = this.rowAction(actor, api, error, async (_control, event) => {
      if (reminder) return plugin.openMention(actor, row, api, event);
      return plugin.openActivity(actor, row, api, event);
    });
    const archive = this.rowAction(actor, api, error, () => plugin.markActivity(ids, true)), unread = this.rowAction(actor, api, error, () => plugin.markActivity(ids, false));
    const page = row.kind === "edit" && row.change ? this.rowAction(actor, api, error, (_control, event) => plugin.openActivity(actor, row, api, event, { page: true })) : null;
    const top = node(main, "div", undefined, "orbit-notify-card-top"); main.insertBefore(top, error);
    const [chip, tone] = activityChip(row), pill = node(top, "span", t(chip), "orbit-ui-chip orbit-notify-kind"); pill.dataset.tone = tone;
    const title = node(top, "span", this.activityTitle(row, facts, target), "orbit-notify-card-title"); this.label(item, title);
    if (target.path) title.title = target.path;
    if (target.state) documentState().documentStateChip(top, target.state);
    if (target.held) item.classList.add("is-held");
    const meta = node(main, "div", undefined, "orbit-ui-meta orbit-notify-meta"); main.insertBefore(meta, error);
    const report = row.kind === "agent" ? plugin.noticeOfAgentRow(actor, row) : null;
    let people = null;
    if (report) {
      const senders = plugin.noticeSendersOf(report);
      people = senders.length > 1 ? agentTags().renderSenders(meta, senders, { actor, members: data.roster }) : agentTags().renderAgentTags(meta, { agent: report.agent, authors: report.authors, members: data.roster });
      people = agentTags().renderRecipients(meta, plugin.noticeRecipientsOf(report), { actor, members: data.roster }) || people;
    }
    if (row.kind !== "notice") {
      const phrase = report ? node(main, "div", undefined, "orbit-notify-summary") : node(meta, "span", undefined, "orbit-notify-phrase");
      if (report) main.insertBefore(phrase, error);
      if (reminder) headline(phrase, reminderText(reminder, NAME, "", facts), displayName(reminder.sender || facts.sender, data.roster, reminder.agent === true), "");
      else headline(phrase, activityText(row, NAME, "", facts), displayName(row.sender, data.roster, row.agent === true && row.kind !== "agent"), "");
      if (report) phrase.title = phrase.textContent;
    }
    this.time(meta, row.at);
    if (!reminder) this.context(meta, facts.context);
    if (row.count > 1 && row.kind !== "summary") node(meta, "span", t("+{count} more", { count: row.count - 1 }), "orbit-notify-more");
    if (gone) node(meta, "span", t("Content deleted"), "orbit-notify-gone");
    if (row.delivery === "failed") node(meta, "span", t("Banner not delivered"), "orbit-notify-warning");
    if (people) glueTail(meta, people);
    const slot = node(main, "div", undefined, "orbit-notify-excerpt-slot"); main.insertBefore(slot, error);
    const bar = node(main, "div", undefined, "orbit-notify-todo-actions"); main.insertBefore(bar, error);
    if (!row.read) textButton(bar, "Archive", archive, "mod-primary").dataset.action = "archive";
    else bar.remove();
    const menu = [];
    if (page) menu.push(["View changes", "git-compare", () => open({}), "open"], ["Open page", "file-text", () => page({}), "page"]);
    else if (row.kind !== "notice") menu.push([reminder?.category === "comment-mention" || row.kind === "comment" ? "Reply" : "Open", reminder?.category === "comment-mention" || row.kind === "comment" ? "reply" : "arrow-up-right", () => open({}), "open"]);
    if (row.read) menu.push(["Mark as unread", "circle-dot", () => unread({}), "unread"]);
    else menu.push(["Archive", "archive", () => archive({}), "archive"]);
    this.overflow(main, menu, error);
    item.classList.add("has-overflow");
    if (row.kind !== "notice") this.clickable(item, open); else item.classList.add("is-static");
    return { node: item, fill: reminder ? { row: reminder, todo: true } : gone ? null : { row: row.rows ? this.plugin.headRow(row) : row, todo: false } };
  }
  providedRow(row, data) {
    const { actor, api } = data, plugin = this.plugin;
    const { item, lead, main } = this.row(row.id, `is-card ${row.read ? "is-read" : "is-unread"}`, row.read ? "read" : activitySection(row));
    item.dataset.kind = PROVIDED_KIND;
    if (!row.read) { const dot = node(lead, "span", undefined, "orbit-ui-dot orbit-notify-dot"); dot.setAttribute("aria-label", t("Unread")); dot.setAttribute("role", "img"); }
    lead.classList.add("is-slim");
    const error = node(main, "p", undefined, "orbit-notify-row-error"); error.setAttribute("role", "alert");
    const open = this.rowAction(actor, api, error, (_control, event) => plugin.openProvided(actor, row, api, event));
    const archive = this.rowAction(actor, api, error, () => plugin.markActivity([row.id], true)), unread = this.rowAction(actor, api, error, () => plugin.markActivity([row.id], false));
    const top = node(main, "div", undefined, "orbit-notify-card-top"); main.insertBefore(top, error);
    const [chip, tone] = providedChip(row);
    controls().chip(top, { text: t(chip), tone }).classList.add("orbit-notify-kind");
    const title = node(top, "span", plainTitle(row.title, 120) || t("Untitled"), "orbit-notify-card-title"); this.label(item, title);
    const meta = node(main, "div", undefined, "orbit-ui-meta orbit-notify-meta"); main.insertBefore(meta, error);
    if (row.reason) node(meta, "span", row.reason, "orbit-notify-phrase");
    this.time(meta, row.at);
    const bar = node(main, "div", undefined, "orbit-notify-todo-actions"); main.insertBefore(bar, error);
    if (!row.read) textButton(bar, "Archive", archive, "mod-primary").dataset.action = "archive";
    else bar.remove();
    this.overflow(main, [["Open", "arrow-up-right", () => open({}), "open"], row.read ? ["Mark as unread", "circle-dot", () => unread({}), "unread"] : ["Archive", "archive", () => archive({}), "archive"]], error);
    item.classList.add("has-overflow");
    this.clickable(item, open);
    return { node: item, fill: null };
  }
  messageRow(row, data) {
    const { actor, api } = data, plugin = this.plugin, notice = plugin.noticeOf(row)?.record || null, everyone = row.reason === "notice-everyone";
    const { item, lead, main } = this.row(row.id, `is-card ${row.read ? "is-read" : "is-unread"}`, row.read ? "read" : activitySection(row));
    item.dataset.kind = "message";
    if (!row.read) { const dot = node(lead, "span", undefined, "orbit-ui-dot orbit-notify-dot"); dot.setAttribute("aria-label", t("Unread")); dot.setAttribute("role", "img"); }
    lead.classList.add("is-slim");
    const error = node(main, "p", undefined, "orbit-notify-row-error"); error.setAttribute("role", "alert");
    const open = this.rowAction(actor, api, error, (_control, event) => plugin.openActivity(actor, row, api, event));
    const archive = this.rowAction(actor, api, error, () => plugin.markActivity([row.id], true)), unread = this.rowAction(actor, api, error, () => plugin.markActivity([row.id], false));
    const top = node(main, "div", undefined, "orbit-notify-card-top"); main.insertBefore(top, error);
    controls().chip(top, { text: t(everyone ? "Announcement" : "Message"), tone: everyone ? "accent" : "blue" }).classList.add("orbit-notify-kind");
    const title = node(top, "span", notice ? notice.title || plainTitle(notice.body, 120) : t("Notice"), "orbit-notify-card-title"); this.label(item, title);
    const meta = node(main, "div", undefined, "orbit-ui-meta orbit-notify-meta"); main.insertBefore(meta, error);
    const system = Boolean(notice) && require("../../orbit-core/collab/notices").systemNotice(notice), senders = notice && !system ? plugin.noticeSendersOf(notice) : [];
    let people = senders.length > 1 ? agentTags().renderSenders(meta, senders, { actor, members: data.roster }) : notice && !system ? agentTags().renderAgentTags(meta, { agent: notice.agent, authors: notice.authors, members: data.roster }) : null;
    if (!people) node(meta, "strong", system ? t("Orbit") : displayName(row.sender, data.roster), "orbit-notify-actor");
    if (notice) people = agentTags().renderRecipients(meta, plugin.noticeRecipientsOf(notice), { actor, members: data.roster }) || people;
    else node(meta, "span", everyone ? t("To everyone") : t("To you"), "orbit-notify-phrase");
    this.time(meta, row.at);
    if (people) glueTail(meta, people);
    const slot = node(main, "div", undefined, "orbit-notify-excerpt-slot"); main.insertBefore(slot, error);
    const bar = node(main, "div", undefined, "orbit-notify-todo-actions"); main.insertBefore(bar, error);
    if (!row.read) textButton(bar, "Archive", archive, "mod-primary").dataset.action = "archive";
    else bar.remove();
    this.overflow(main, [["Open the message board", "messages-square", () => open({}), "open"], row.read ? ["Mark as unread", "circle-dot", () => unread({}), "unread"] : ["Archive", "archive", () => archive({}), "archive"]], error);
    item.classList.add("has-overflow");
    this.clickable(item, open);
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
    const link = node(meta, "button", undefined, "orbit-notify-topic"); link.type = "button";
    glyph(link, KIND_ICONS.page, "");
    const parts = path.replace(/\.md$/i, "").split("/");
    parts.forEach((part, index) => { if (index) node(link, "span", "›", "orbit-notify-crumb-sep"); node(link, "span", part, index < parts.length - 1 ? "orbit-notify-crumb-folder" : "orbit-notify-crumb-page"); });
    link.title = path;
    link.addEventListener("click", event => { event.stopPropagation(); open(event); });
  }
  todoRow(row, data, facts = this.plugin.facts(row, false, data.api)) {
    const { actor, api } = data, plugin = this.plugin, archived = Boolean(row.archivedAt), ended = row.ended || "", read = archived || plugin.todoRead(row.id);
    const person = row.sender || facts.sender;
    const [chip, tone] = row.kind === PROVIDED_KIND ? providedChip(row) : todoKind(row), late = !ended && overdue(row), receipt = plugin.delivery?.receipt(actor, row.id), snoozed = !ended && !archived && receipt?.status === "snoozed" && receipt.until > Date.now();
    const { item, lead, main } = this.row(row.id, `is-card is-todo ${read ? "is-read" : "is-unread"}${snoozed ? " is-snoozed" : ""}${ended || archived ? " is-ended" : ""}`, archived ? "archived" : todoSection(row) || "tasks");
    item.dataset.kind = row.kind || "task";
    if (!read) { const dot = node(lead, "span", undefined, "orbit-ui-dot orbit-notify-dot"); dot.setAttribute("aria-label", t("Unread")); dot.setAttribute("role", "img"); }
    lead.classList.add("is-slim");
    const error = node(main, "p", undefined, "orbit-notify-row-error"); error.setAttribute("role", "alert");
    const menu = [];
    if (!archived) menu.push([read ? "Mark as unread" : "Mark as read", read ? "circle-dot" : "check", () => plugin.markTodos([row.id], !read), read ? "unread" : "read"]);
    if (!archived && !ended && row.kind !== "release" && row.kind !== PROVIDED_KIND) {
      menu.push(["Remind in 1 hour", "alarm-clock", () => this.rowAction(actor, api, error, () => plugin.snooze(row.id, HOUR, actor))({}), "remind-hour"]);
      menu.push(["Remind tomorrow", "alarm-clock", () => this.rowAction(actor, api, error, () => plugin.snooze(row.id, DAY, actor))({}), "remind-tomorrow"]);
    }
    const conflict = row.kind === "sync" && !ended && !archived ? plugin.syncApi() : null;
    if (typeof conflict?.renderConflict === "function") {
      const box = node(main, "div", undefined, "orbit-notify-conflict"); main.insertBefore(box, error);
      try { conflict.renderConflict(box, row.targetId, { compact: true }); }
      catch { box.replaceChildren(); }
      if (!box.childElementCount) box.remove();
      else {
        menu.push(["Archive", "archive", () => this.rowAction(actor, api, error, () => plugin.archiveTodos([row.id], data.todo))({}), "archive"]);
        this.overflow(main, menu, error);
        item.classList.add("is-conflict"); item.tabIndex = -1;
        return { node: item, fill: null };
      }
    }
    const top = node(main, "div", undefined, "orbit-notify-card-top"); main.insertBefore(top, error);
    const moved = row.kind === "page" && ended === "review", round = facts.review?.round || row.round || 1;
    const state = row.kind === "page" && (!ended || moved) ? facts.review?.state || (moved ? "" : row.review) || "" : "";
    if (state) reviewUi().stateChip(top, state);
    else { const pill = node(top, "span", row.category === "deadline" && row.due && !ended ? t("Due {date}", { date: dueText(row.due) }) : t(chip), "orbit-ui-chip orbit-notify-kind"); pill.dataset.tone = late ? "red" : tone; }
    const name = plainTitle(facts.item || row.title || t(chip), 120), title = node(top, "span", row.kind === "release" ? t("Update to {item}", { item: name }) : name, "orbit-notify-card-title");
    this.label(item, title);
    const meta = node(main, "div", undefined, "orbit-ui-meta orbit-notify-meta"); main.insertBefore(meta, error);
    const phrase = node(meta, "span", undefined, "orbit-notify-phrase");
    headline(phrase, moved && REVIEW_NOW[state] ? t(REVIEW_NOW[state], { n: round }) : reminderText(row, NAME, "", facts), displayName(person, data.roster, row.agent === true && !moved), "");
    if (ended && ENDED[ended]) { const pill = node(meta, "span", t(ENDED[ended][0]), "orbit-ui-chip"); pill.dataset.tone = ENDED[ended][1]; }
    if (state && !moved) { const chip$ = node(meta, "span", t("Round {n}", { n: round }), "orbit-ui-chip orbit-review-round"); chip$.dataset.tone = "gray"; }
    this.context(meta, facts.context.filter(part => !(state && part.round)));
    if (snoozed) node(meta, "span", t("Snoozed until {time}", { time: dueText(new Date(receipt.until).toISOString()) }));
    if (archived) this.time(meta, row.archivedAt, row.settled ? "Ended {time}" : "Archived {time}");
    if (row.held) { item.classList.add("is-held"); node(meta, "span", heldText(row.kind, row.held), "orbit-notify-warning"); }
    if (state && facts.review?.incomplete) node(meta, "span", t(reviewState().HELD_VERDICT_TEXT), "orbit-notify-warning");
    const path = this.taskNotePath(row);
    if (path) this.pageTopic(meta, path, !plugin.allowed(path, api) || !this.app.vault.getAbstractFileByPath(path),
      this.rowAction(actor, api, error, (_control, event) => plugin.openTopic(actor, null, { kind: "page", path, line: 0 }, api, event)));
    const slot = node(main, "div", undefined, "orbit-notify-excerpt-slot"); main.insertBefore(slot, error);
    const bar = node(main, "div", undefined, "orbit-notify-todo-actions"); main.insertBefore(bar, error);
    if (archived) {
      if (!row.acknowledged && !row.settled) textButton(bar, "Restore", () => plugin.restoreTodo(row.id), "mod-quiet").dataset.action = "restore";
    } else if (!row.held) this.todoActions(bar, row, data, facts, error, menu);
    if (!archived && !ended) menu.push(["Archive", "archive", () => this.rowAction(actor, api, error, () => plugin.archiveTodos([row.id], data.todo))({}), "archive"]);
    if (!bar.childElementCount) bar.remove();
    this.overflow(main, menu, error);
    item.classList.add("has-overflow");
    this.clickable(item, this.rowAction(actor, api, error, async (_control, event) => { const result = await plugin.openReminder(actor, row.id, api, row, event); plugin.markTodos([row.id], true, { quiet: true }); return result; }));
    return { node: item, fill: row.kind === "sync" || (row.sender && row.commentId) ? { row, todo: true } : null };
  }
  expose(bar, action, label, run) {
    const id = bar.closest?.(".orbit-notify-row")?.dataset.id || "";
    const menus = this.building || (this.menus ||= new Map());
    if (id) menus.set(id, [...(menus.get(id) || []), { action, label, run }]);
  }
  overflow(parent, entries, error) {
    if (!entries.length) return;
    const id = parent.closest?.(".orbit-notify-row")?.dataset.id || "";
    const safe = run => () => { try { run(); } catch (failure) { error.textContent = t(failure?.message || "Orbit notifications are unavailable."); } };
    const menus = this.building || (this.menus ||= new Map());
    if (id) menus.set(id, [...(menus.get(id) || []), ...entries.map(([label, , run, action]) => ({ action: action || "", label: t(label), run: safe(run) }))]);
    const button = iconButton(parent, "more-horizontal", "More actions", event => {
      const menu = new Menu(), rect = event.currentTarget.getBoundingClientRect();
      for (const [label, icon, run, action] of entries) menu.addItem(entry => { entry.setTitle(t(label)).setIcon(icon).onClick(safe(run)); try { if (action) entry.dom?.setAttribute("data-orbit-action", action); } catch {} });
      menu.showAtPosition({ x: rect.right, y: rect.bottom + 4 });
    }, "mod-small orbit-notify-overflow");
    button.dataset.action = "more"; button.setAttribute("aria-haspopup", "menu");
  }
  todoActions(bar, row, data, facts, error, menu) {
    const { actor, api } = data, plugin = this.plugin, category = row.category, path = row.kind === "page" ? plugin.pageTarget(row.targetId, api) : row.targetId;
    const add = (id, label, task, { primary = false, button = primary, quiet = false, icon = "", archive = false, text = "" } = {}) => {
      const run = this.rowAction(actor, api, error, async (control, event) => {
        const others = control ? [...bar.querySelectorAll("button")].filter(other => other !== control && !other.disabled) : [];
        for (const other of others) other.disabled = true;
        try {
          if ((await task(control, event)) === false) return;
          plugin.markTodos([row.id], true, { quiet: true });
          if (archive) plugin.archiveTodos([row.id], data.todo);
        } finally { for (const other of others) other.disabled = false; }
      });
      if (!button) { menu.push([label, icon || "arrow-right", () => run({}), id]); return null; }
      const control = textButton(bar, label, run, primary ? "mod-primary" : quiet ? "mod-quiet" : ""); control.dataset.action = id;
      if (text) { control.textContent = text; control.title = text; }
      this.expose(bar, id, text || t(label), () => run({}));
      return control;
    };
    if (row.kind === PROVIDED_KIND) add("open", "Open item", (_control, event) => plugin.openReminder(actor, row.id, api, row, event), { primary: true });
    else if (["page-review", "page-rereview", "page-revise"].includes(category)) {
      const review = facts.review, steps = Object.keys(REVIEW_ACTIONS).filter(to => review?.next?.includes(to));
      if (!review) error.textContent = t("Update and enable Orbit Identity first.");
      steps.forEach((to, index) => {
        const control = add(REVIEW_ACTIONS[to], reviewUi().REVIEW_STEPS[to].label, () => reviewUi().performStep(this.app, review, to),
          { primary: index === 0 && to !== "pending", button: true, quiet: to === "pending", archive: true });
        control?.classList.toggle("orbit-review-approve", to === "approved");
      });
      if (category === "page-revise" || (!steps.length && path)) add("open", "Open document", (_control, event) => plugin.openReminder(actor, row.id, api, row, event), { button: true, primary: !steps.length });
    } else if (category === "document-review") add("open", "Open document", (_control, event) => plugin.openReminder(actor, row.id, api, row, event), { primary: true });
    else if (["assignment", "deadline"].includes(category)) {
      const taskRecord = record(api, "task", row.targetId), sourcePath = row.sourcePath || taskRecord?.source?.path || "";
      if (typeof plugin.boardApi()?.updateTask === "function") {
        add("complete", "Complete", () => plugin.completeTask(actor, api, row.targetId), { primary: true, archive: true });
        if (taskRecord?.values?.status !== "in-review") add("submit", "Submit for acceptance", () => plugin.submitTask(actor, api, row.targetId), { button: true });
        if (!row.due) menu.push(["Set due date", "calendar", () => {
          const anchor = bar.querySelector('[data-action="complete"]') || bar;
          try {
            plugin.pickDue(anchor, row, due => this.rowAction(actor, api, error, async () => {
              await plugin.setDue(actor, api, row.targetId, due); plugin.markTodos([row.id], true, { quiet: true });
            })({}));
          } catch (failure) { error.textContent = t(failure?.message || "Orbit notifications are unavailable."); }
        }, "due"]);
      } else if (sourcePath) {
        add("open", "Open document", (_control, event) => plugin.openPath(sourcePath, 0, api, event), { primary: true });
      }
    } else if (["vote", "decision-edited"].includes(category)) {
      const decisions = plugin.decisionsApi();
      const decision = record(api, "decision", row.targetId), values = decision?.values, options = Array.isArray(values?.options) ? values.options : [];
      const docPath = values?.document || row.sourcePath || "";
      const own = record(api, "ballot", `${row.targetId}--${actor}`), clash = Object.keys(own?.conflicts || {}).length > 0;
      const plain = !clash && facts.vote?.phase === "voting" && decision && !decision.archived && values.mode === "single" && !values.allowOther && options.length >= 2 && options.length <= OPTION_MAX
        && options.every(option => typeof option?.id === "string" && option.id && option.id !== "other" && typeof option.label === "string") && typeof decisions?.vote === "function";
      if (plain) {
        const ballot = record(api, "ballot", `${row.targetId}--${actor}`)?.values, mine = ballot && !ballot.withdrawn ? ballot.choices || [] : [];
        for (const option of options) {
          const control = add(`vote:${option.id}`, "", () => plugin.castVote(actor, api, row.targetId, [option.id]), { button: true, archive: true, text: plainTitle(option.label, 40) || option.id });
          if (mine.includes(option.id)) { control.classList.add("is-current"); control.setAttribute("aria-pressed", "true"); }
        }
        add("vote", "Cast your vote", (_control, event) => plugin.openDecision(row.targetId, { ballot: true, sourcePath: docPath, event }), { icon: "vote", archive: true });
      } else if (decisions) {
        add("vote", "Cast your vote", (_control, event) => plugin.openDecision(row.targetId, { ballot: true, sourcePath: docPath, event }), { primary: true, archive: true });
      } else if (docPath) {
        add("open", "Open document", (_control, event) => plugin.openPath(docPath, 0, api, event), { primary: true });
      }
    }
    else if (category === "draft") {
      const docPath = record(api, "decision", row.targetId)?.values?.document || row.sourcePath || "";
      if (plugin.decisionsApi()) add("start", "Start voting", (_control, event) => plugin.openDecision(row.targetId, { sourcePath: docPath, event }), { primary: true });
      else if (docPath) add("open", "Open document", (_control, event) => plugin.openPath(docPath, 0, api, event), { primary: true });
    }
    else if (["expired", "decision-close"].includes(category) && !facts.archived) {
      const docPath = record(api, "decision", row.targetId)?.values?.document || row.sourcePath || "";
      if (plugin.decisionsApi()) add("close", "End voting", (_control, event) => plugin.openDecision(row.targetId, { sourcePath: docPath, event }), { primary: true, archive: category === "expired" });
      else if (docPath) add("open", "Open document", (_control, event) => plugin.openPath(docPath, 0, api, event), { primary: true });
    }
    else if (category === "sync-conflict" && typeof plugin.syncApi()?.openConflict === "function") add("resolve", "Resolve", () => plugin.openConflict(row.targetId), { primary: true });
    else if (category === "release-update") {
      const copy = !plugin.releaseOf(row.targetId)?.prompt ? null : add("copy", "Copy update prompt", async control => {
        const say = (label, title = "") => { if (!control) return; control.textContent = t(label); control.title = title; setTimeout(() => { if (control.isConnected) { control.textContent = t("Copy update prompt"); control.title = ""; } }, 3000); };
        try { await plugin.copyReleasePrompt(row.targetId); say("Copied"); }
        catch (failure) { say("Could not copy", t(failure?.message || "")); throw failure; }
        return false;
      }, { primary: true });
      if (copy) copy.dataset.action = "copy";
      textButton(bar, "View release notes", this.rowAction(actor, api, error, (_control, event) => plugin.openRelease(row.targetId, "notes", event)), "mod-quiet").dataset.action = "notes";
      if (plugin.releaseOf(row.targetId)?.guide) add("guide", "Open the update guide", (_control, event) => plugin.openRelease(row.targetId, "guide", event), { icon: "book-open" });
      add("restart", "Restart Obsidian", async () => { await plugin.restartObsidian(); return false; }, { icon: "rotate-ccw" });
    }
    else if (category === "comment-mention" || (row.sender && row.commentId)) add("reply", "Reply", (_control, event) => plugin.openReminder(actor, row.id, api, row, event), { primary: true });
    if (row.kind === "page" && path) {
      add("history", "Review trajectory", () => plugin.openHistory(path), { icon: "git-graph" });
      if (typeof plugin.boardApi()?.openReviews === "function") add("board", "View on the board", () => plugin.boardApi().openReviews(path), { icon: "kanban-square" });
    }
  }
  decorate(body, api) {
    if (body.querySelector(".orbit-mention") || typeof api?.renderPerson !== "function" || !body.textContent.includes("@")) return;
    const members = memberList(api), doc = body.ownerDocument, walker = doc.createTreeWalker(body, 4), texts = [];
    if (!members.length) return;
    for (let text = walker.nextNode(); text; text = walker.nextNode()) if (!text.parentElement?.closest("a, pre, code, button, .math, mjx-container, .orbit-person")) texts.push(text);
    for (const text of texts) {
      const value = text.textContent, spans = mentionSpans(value, members);
      if (!spans.length) continue;
      const fragment = doc.createDocumentFragment(); let offset = 0;
      for (const span of spans) {
        fragment.appendChild(doc.createTextNode(value.slice(offset, span.from)));
        const wrap = doc.createElement("span"); wrap.className = "orbit-mention";
        if (span.all) node(wrap, "span", t("@All"), "orbit-person orbit-person-mention orbit-mention-all");
        else { try { api.renderPerson(wrap, span.login, { mention: true }); } catch { wrap.textContent = value.slice(span.from, span.to); } }
        fragment.appendChild(wrap); offset = span.to;
      }
      fragment.appendChild(doc.createTextNode(value.slice(offset))); text.replaceWith(fragment);
    }
  }
  fill(item) {
    if (!item.fill || !item.slot?.isConnected || item.filling || !this.data) return;
    const data = this.data, { row, todo } = item.fill;
    item.filling = this.plugin.excerptOf(row, data.api, this.texts, { todo }).then(source => {
      if (!this.alive || !item.slot.isConnected || data.api !== this.shownApi) return;
      if (!source?.text) return;
      item.node.dataset.source = source.sourcePath || "";
      return this.mount(item.slot, `${row.id}\u0000${source.sourcePath || ""}\u0000${source.text}\u0000${source.removed || ""}`, source, item.id, data.api);
    }).catch(() => {}).finally(() => { item.filling = null; });
  }
  mount(slot, key, source, id, api) {
    let entry = this.excerpts.get(key);
    if (!entry) {
      const doc = slot.ownerDocument, box = doc.createElement("div"), body = doc.createElement("div"), more = doc.createElement("button"), component = new Component();
      box.className = "orbit-notify-excerpt orbit-ui-clamp"; body.className = "orbit-ui-markdown markdown-rendered"; box.appendChild(body);
      if (source.removed) { const gone = doc.createElement("p"), del = doc.createElement("del"); gone.className = "orbit-notify-removed"; del.textContent = source.removed; gone.appendChild(del); box.appendChild(gone); }
      body.textContent = plainText(source.text, 4000);
      more.type = "button"; more.className = "orbit-ui-more"; more.hidden = true;
      entry = { key, id, box, body, more, component, collapsed: 0, source: source.sourcePath || "" };
      more.addEventListener("click", event => { event.stopPropagation(); if (this.expanded.has(id)) this.expanded.delete(id); else this.expanded.add(id); entry.collapsed = 0; this.measure(entry); });
      this.excerpts.set(key, entry); this.addChild(component); this.bodies.set(body, entry); this.observer?.observe(body);
      const target = doc.createElement("div");
      const safeMarkdown = escapeHtmlOutsideCode(source.text);
      entry.ready = this.rendering(() => (this.excerpts.has(key) ? MarkdownRenderer.render(this.app, safeMarkdown, target, source.sourcePath || "", component) : null)).then(() => {
        if (!this.excerpts.has(key)) return;
        sanitizeRenderedDom(target);
        for (const box$ of target.querySelectorAll("input[type=checkbox]")) { box$.disabled = true; box$.tabIndex = -1; }
        body.replaceChildren(...target.childNodes); this.decorate(body, api); this.measure(entry);
      }).catch(() => {});
    }
    const previous = this.byRow.get(id);
    this.byRow.set(id, key);
    if (entry.box.parentNode !== slot || entry.more.parentNode !== slot) slot.replaceChildren(entry.box, entry.more);
    if (previous && previous !== key) this.dropExcerpt(previous);
    this.measure(entry);
    return entry.ready;
  }
  rendering(task) {
    const queue = this.renders;
    return new Promise((resolve, reject) => {
      const start = () => { queue.running++; Promise.resolve().then(task).then(resolve, reject).finally(() => { queue.running--; queue.waiting.shift()?.(); }); };
      if (queue.running < RENDERS) start(); else queue.waiting.push(start);
    });
  }
  cached(slot, id) {
    const entry = this.excerpts.get(this.byRow.get(id));
    if (!entry) return;
    slot.replaceChildren(entry.box, entry.more);
    const row = slot.closest(".orbit-notify-row"); if (row) row.dataset.source = entry.source;
  }
  measure(entry) { if (entry) { this.measuring.add(entry); this.measureFrame?.(); } }
  floor(pane) {
    if (!pane?.el?.isConnected) return;
    const first = [...pane.list.children].find(row => !row.classList.contains("is-leaving")), head = pane.el.firstElementChild;
    const height = (first ? first.getBoundingClientRect().height : 0) + (head && head !== pane.body ? head.getBoundingClientRect().height : 0) + 12;
    const value = `${Math.ceil(height)}px`;
    if (pane.el.style.getPropertyValue("--orbit-notify-pane-floor") !== value) pane.el.style.setProperty("--orbit-notify-pane-floor", value);
  }
  fitRow(line, group) {
    if (!group) return;
    const more = node(group, "span", "", "orbit-ui-recipients-more orbit-notify-fit-more"); more.hidden = true;
    this.sized?.set(line, () => this.fit(line, group, more)); this.sizes?.observe(line);
  }
  fit(line, group, more) {
    if (!line.isConnected) { this.sizes?.unobserve(line); return; }
    const chips = [...group.querySelectorAll("[data-participant]")];
    for (const chip of chips) chip.hidden = false;
    more.hidden = true;
    const gap = 4, others = [...line.children].filter(child => child !== group && !child.hidden).reduce((sum, child) => sum + child.getBoundingClientRect().width + 8, 0);
    const room = line.clientWidth - others, reserve = 56;
    let used = 0, shown = 0;
    for (const chip of chips) {
      const width = chip.getBoundingClientRect().width + gap, last = shown === chips.length - 1;
      if (shown && used + width > room - (last ? 0 : reserve)) break;
      used += width; shown++;
    }
    chips.forEach((chip, index) => { chip.hidden = index >= shown; });
    if (shown < chips.length) { more.textContent = t("+{count} more participants", { count: chips.length - shown }); more.hidden = false; }
  }
  measureAll() {
    const list = [...this.measuring].filter(entry => entry.box.isConnected); this.measuring.clear();
    for (const entry of list) if (!this.expanded.has(entry.id) || !entry.collapsed) entry.box.classList.remove("is-expanded");
    const sizes = list.map(entry => ({ entry, box: this.expanded.has(entry.id) && entry.collapsed ? entry.collapsed : entry.box.clientHeight, body: entry.body.offsetHeight }));
    for (const { entry, box, body } of sizes) {
      const expanded = this.expanded.has(entry.id), overflow = body > box + 2;
      entry.collapsed = box;
      entry.box.classList.toggle("is-expanded", expanded); entry.box.classList.toggle("is-clamped", overflow && !expanded);
      entry.more.hidden = !overflow; entry.more.textContent = t(expanded ? "Show less" : "Show more"); entry.more.setAttribute("aria-expanded", String(expanded));
    }
  }
  dropExcerpt(key) {
    const entry = this.excerpts.get(key);
    if (!entry) return;
    this.observer?.unobserve(entry.body); this.removeChild(entry.component); entry.box.remove(); entry.more.remove(); this.excerpts.delete(key); this.measuring.delete(entry);
    if (this.byRow.get(entry.id) === key) this.byRow.delete(entry.id);
  }
  sweep() {
    const allPanes = this.tabBoxes?.size
      ? [...this.tabBoxes.values()].flatMap(entry => [...entry.panes.values()])
      : [...this.panes.values()];
    const drawn = new Set(allPanes.flatMap(pane => [...pane.drawn.keys()]));
    for (const [key, entry] of [...this.excerpts]) if (!drawn.has(entry.id) || this.byRow.get(entry.id) !== key) this.dropExcerpt(key);
  }
  forget() {
    for (const key of [...this.excerpts.keys()]) this.dropExcerpt(key);
    this.resetPanes();
    this.excerpts.clear(); this.byRow.clear(); this.texts.clear(); this.expanded.clear(); this.viewError = ""; this.viewNote = "";
    this.shownApi = null; this.stalled = 0; this.menus = new Map(); this.data = null;
    this.todoViewMemo = null; this.activityUnreadMemo = null; this.groupsMemo = null;
  }
  async onClose() {
    this.alive = false; this.generation++; clearTimeout(this.timer); clearTimeout(this.retryTimer); this.sleep(); this.measureFrame?.cancel(); this.observer?.disconnect(); this.sizes?.disconnect(); this.sizes = null;
    this.stopDrag?.(); this.loads?.destroy(); this.loads = null; this.endStart(); this.snapshotStore?.store.dispose(); this.snapshotStore = null;
    this.forget(); this.banners.clear(); this.shell = null; this.contentEl.replaceChildren();
  }
}
module.exports = { ReminderView };
