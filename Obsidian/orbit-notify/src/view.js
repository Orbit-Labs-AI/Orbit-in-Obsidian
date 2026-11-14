"use strict";
// Orbit Notify: the inbox view (the right sidebar's Activity and To-do tabs). Its header, buttons and tab switch are the
// suite's UI kit (orbit-collab-core/ui-kit.js, 0.1.0-dev.6); its rows keep their cards.
const { ItemView, Menu, Component, MarkdownRenderer, Keymap } = require("obsidian");
const kit = require("../../orbit-collab-core/ui-kit");
const { sanitizeRenderedDom, escapeHtmlOutsideCode } = require("../../orbit-core/markdown/safe-markdown");
const { displayName, activityText, reminderText, quote, plainText, plainTitle } = require("../../orbit-collab-core/notifications");
const { MENTION_CATEGORIES, MENTION_REASONS, todoSection, activitySection } = require("../../orbit-collab-core/notify-sections");
const { mentionSpans } = require("../../orbit-collab-core/markdown");
const { inStore } = require("../../orbit-collab-core/store-layout");
const { isPersonalTaskPath } = require("../../orbit-collab-core/personal-tasks");
const { t, language } = require("../../orbit-core/runtime/i18n");
const { relativeTime } = kit;
const { frameBatched } = require("../../orbit-collab-core/schedule");
const { PAGE, nextCount, sentinel } = require("../../orbit-collab-core/windowed-list");
const { VIEW, HOUR, DAY, NAME, ITEM, SHARE_MIN, PANE_MIN, PANE_STEP, PANES, SETTINGS_URL, NEEDS, STEPS, FEED_STATUS, node, glyph, memberList, platform, record, reviewUi, dueText } = require("./common");
const PANE_LABELS = { tasks: ["Tasks", "blue"], decisions: ["Decisions", "purple"], reviews: ["Reviews", "accent"], system: ["Sync & updates", "orange"],
  mentions: ["Mentions", "cyan"], comments: ["Comments", "pink"], edits: ["Edits", "yellow"], updates: ["Updates", "blue"], read: ["Read", ""], archived: ["Archived", ""] };
// Activity cards: the kind chip of a row (its tone like To-do's), by reason first (mentions), then by kind.
const ACTIVITY_CHIPS = { comment: ["Comment", "pink"], edit: ["Changed", "yellow"], summary: ["Changed", "yellow"], assignment: ["Assigned", "blue"], task: ["Completed", "green"],
  decision: ["Decision", "purple"], agent: ["Agent", "accent"], release: ["Update", "accent"], notice: ["Notice", "gray"] };
function activityChip(row) {
  if (MENTION_CATEGORIES.includes(row.category) || MENTION_REASONS.includes(row.reason)) return row.reason === "decision-request" ? ["Request", "cyan"] : ["Mention", "cyan"];
  return ACTIVITY_CHIPS[row.kind] || ["Notice", "gray"];
}
// A row's `data-kind`, a stable hook for agents, tests and the members' guide (0.1.0-dev.6): an activity row's kind as its
// chip names it (mention, request, comment, edit, assignment, task, decision, agent, release, notice); a to-do's item kind
// (task, decision, page, document, sync, release).
function activityKind(row) {
  if (MENTION_CATEGORIES.includes(row.category) || MENTION_REASONS.includes(row.reason)) return row.reason === "decision-request" ? "request" : "mention";
  return row.kind === "summary" ? "edit" : Object.hasOwn(ACTIVITY_CHIPS, row.kind) ? row.kind : "notice";
}
// Rows fold away in LEAVE_MS when they change section; read marks of to-dos that are no longer listed fade after two weeks.
const LEAVE_MS = 200;
// Markdown renders of excerpts that run at the same time.
const RENDERS = 3;
// Refreshes wait until the member has not scrolled a list for SETTLE_MS; a same-identity outage (a Git checkout) keeps the
// list and retries every RETRY_MS, names itself in the header after STALL_MS and gives way to the error state after
// STALL_LIMIT (a lasting problem, such as a record no build can read, must be seen).
const SETTLE_MS = 400, RETRY_MS = 1500, STALL_MS = 4000, STALL_LIMIT = 30000;
const QUIET_HOURS = { mac: "Focus modes hide banners while they are on.", windows: "Do not disturb hides banners while it is on.", other: "" };
const BANNER_STATUS = { confirmed: ["bell", "Banners confirmed", "ok"], untested: ["bell", "Banners not tested yet", "warning"], pending: ["bell", "Banner test sent", "warning"],
  missed: ["bell-off", "Banners not appearing", "warning"], off: ["bell-off", "Banners off", ""],
  default: ["bell-off", "System notifications off", "warning"], denied: ["bell-off", "System notifications blocked", "warning"],
  unsupported: ["bell-off", "No system notifications on this device", ""], unavailable: ["bell-off", "Banners unavailable", "warning"] };
// To-do kinds: a highlighter chip per category (deadlines show their date, review pages their review state), and an order
// that puts deadlines and reviews first.
const TODO = { expired: ["Vote", "red", 0], deadline: ["Task", "orange", 1], "page-revise": ["Changes requested", "orange", 2], "page-review": ["Pending review", "accent", 2],
  "page-rereview": ["Revised", "blue", 2], "document-review": ["Page review", "green", 2], vote: ["Vote", "purple", 3], "decision-request-candidate": ["Mention", "cyan", 4],
  "comment-mention": ["Comment", "pink", 5], "mention-candidate": ["Mention", "cyan", 5], draft: ["Vote", "purple", 6], assignment: ["Task", "blue", 7],
  "sync-conflict": ["Sync conflict", "red", 0], "release-update": ["Update", "accent", 0] };
// A to-do whose work was completed or ended elsewhere stays listed with its state until the member archives it.
// `submitted`: the reader's task went to its owner for acceptance (in review), so the reader's part is handed in.
const ENDED = { completed: ["Completed", "green"], submitted: ["Submitted for acceptance", "purple"], ended: ["Ended", "gray"], unassigned: ["No longer assigned", "gray"], removed: ["Removed", "gray"] };
// A review to-do that left the list because its review moved on (a verdict, a revision, a new round) is never
// "completed": its card shows the review's state and round as they are now (endState "review").
const REVIEW_NOW = { pending: "Waiting for review in round {n}", "changes-requested": "Changes were requested in round {n}",
  revised: "Revised in round {n}, waiting for re-review", approved: "Approved in round {n}" };
// A plain vote (one choice, no Other) with at most this many options is answered on the card; others open the dialog.
const OPTION_MAX = 6;
// Review steps on a review to-do, in button order, with their action names for api.actions(id).
const REVIEW_ACTIONS = { revised: "revised", approved: "approve", "changes-requested": "request-changes", pending: "reopen" };
const KIND_ICONS = { task: "list-todo", decision: "vote", page: "file-text", document: "message-square", notice: "triangle-alert", agent: "bot", sync: "git-merge", release: "package" };
const INTERACTIVE = "a, button, input, textarea, select, .orbit-mention, .orbit-person, [contenteditable]";
// Whether the member selected text inside `element` (to copy it): then a click there is not a request to open. A selection
// elsewhere (in the note, which keeps its selection while the sidebar is clicked) does not count; before 0.1.0 it blocked
// every row's click.
function selectedIn(element) {
  try {
    const selection = element.ownerDocument.getSelection?.();
    if (!selection || selection.isCollapsed || !String(selection).trim()) return false;
    return element.contains(selection.anchorNode) || element.contains(selection.focusNode);
  } catch { return false; }
}
function selectionText(element) { try { return String(element.ownerDocument.getSelection?.() || ""); } catch { return ""; } }
// The kit's quiet icon buttons (named by aria-label, which Obsidian shows as the tooltip; "mod-small" in `className`
// asks for the 24 px size) and small buttons (the variant from a "mod-primary", "mod-quiet", … class). The label is
// translated here, and a click never reaches the row behind the button.
const VARIANTS = ["primary", "quiet", "soft", "danger", "link"];
function iconButton(parent, name, label, onClick, className = "") {
  const classes = className.split(/\s+/).filter(Boolean);
  const element = kit.iconButton(parent, { icon: name, label: t(label), size: classes.includes("mod-small") ? "small" : undefined, onClick: event => { event.stopPropagation(); onClick(event); } });
  element.classList.add(...classes.filter(item => item !== "mod-small"));
  return element;
}
function textButton(parent, label, onClick, className = "") {
  const classes = className.split(/\s+/).filter(Boolean), variant = VARIANTS.filter(name => classes.includes(`mod-${name}`)).join(" ");
  const element = kit.button(parent, { label: t(label), size: "small", variant, onClick: event => { event.stopPropagation(); onClick(event); } });
  element.classList.add(...classes.filter(item => !VARIANTS.some(name => item === `mod-${name}`)));
  // A button whose text the caller sets (a vote option) is no square icon button.
  if (!label) element.classList.remove("mod-icon");
  return element;
}
const reduced = element => Boolean(element.ownerDocument.defaultView?.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
function todoKind(row) {
  if (Object.hasOwn(TODO, row.category)) return TODO[row.category];
  return row.kind === "decision" ? TODO.vote : row.kind === "page" ? TODO["page-review"] : row.kind === "document" ? TODO["comment-mention"] : TODO.assignment;
}
const overdue = row => row.reason === "Overdue" || row.category === "expired";
const urgency = (a, b) => Number(overdue(b)) - Number(overdue(a)) || todoKind(a)[2] - todoKind(b)[2]
  || String(a.due || "9").localeCompare(String(b.due || "9")) || String(a.title).localeCompare(String(b.title));
// A headline: the actor's name in bold and the item (a quoted title) emphasized. The template is translated with markers
// in their places, so word order follows the language; onItem makes the item a link to its topic.
function headline(parent, text, name, item, onItem = null) {
  for (const part of String(text).split(/([\u0001\u0002])/)) {
    if (part === NAME) node(parent, "strong", name, "orbit-notify-actor");
    else if (part === ITEM) {
      const element = node(parent, onItem ? "button" : "span", quote(item), "orbit-notify-item");
      if (onItem) { element.type = "button"; element.addEventListener("click", event => { event.stopPropagation(); onItem(event); }); }
    } else if (part) parent.appendChild(parent.ownerDocument.createTextNode(part));
  }
}
function banner(parent, tone, lines, actions = [], dismiss = null) {
  const box = node(parent, "div", undefined, "orbit-ui-banner orbit-notify-banner"); box.dataset.tone = tone; box.setAttribute("role", tone === "error" ? "alert" : "status");
  glyph(box, tone === "error" ? "circle-alert" : tone === "warning" ? "triangle-alert" : tone === "success" ? "circle-check" : "info", "");
  const body = node(box, "div", undefined, "orbit-notify-banner-body");
  for (const line of lines.filter(Boolean)) node(body, "p", line);
  if (actions.length) { const row = node(body, "div", undefined, "orbit-notify-banner-actions"); for (const [label, run, primary] of actions) textButton(row, label, event => run(event), primary ? "mod-primary" : ""); }
  if (dismiss) iconButton(box, "x", "Dismiss", dismiss, "mod-small orbit-notify-dismiss");
  return box;
}

class ReminderView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf); this.plugin = plugin; this.alive = false; this.generation = 0; this.shell = null; this.viewError = "";
    // Element IDs for aria-labelledby: Obsidian shows any aria-label, including a container's, as a hover tooltip.
    this.uid = `orbit-notify-${Math.random().toString(36).slice(2, 8)}`;
    // Excerpts: rendered boxes by row, text and source (`byRow`: a row's latest key, moved into a rebuilt row at once).
    this.excerpts = new Map(); this.byRow = new Map(); this.bodies = new WeakMap(); this.texts = new Map(); this.expanded = new Set();
    // Panes of the shown tab by section id (0.1.0): their elements, how many rows each draws (a page, then a page more as
    // its end comes into view), the rows drawn by ID (kept between renders while they show the same) and its "new" count.
    this.panes = new Map(); this.tabBoxes = new Map(); this.slots = new WeakMap(); this.measuring = new Set(); this.renders = { running: 0, waiting: [] };
    // Motion between renders: the section each shown row was in and the fold-away in progress.
    this.shown = null; this.leaving = Promise.resolve(); this.viewNote = "";
    // When the member last scrolled the list, whether a pointer or finger holds it, and since when a same-identity refresh
    // has waited for Identity.
    this.scrolled = 0; this.gripping = false; this.stalled = 0;
  }
  getViewType() { return VIEW; }
  getDisplayText() { return t("Orbit notifications"); }
  getIcon() { return "bell"; }
  async onOpen() {
    this.alive = true; this.contentEl.classList.add("orbit-notify-inbox");
    // Clamps are measured from the rendered height, again whenever wrapping or math changes it: all of a frame's excerpts
    // are read first and written after, so one frame forces one layout (0.1.0).
    this.measureFrame = frameBatched(() => this.measureAll(), () => this.contentEl.ownerDocument?.defaultView);
    if (typeof ResizeObserver === "function") this.observer = new ResizeObserver(entries => { for (const entry of entries) this.measure(this.bodies.get(entry.target)); });
    for (const name of ["orbit-collab:changed", "orbit-workspace:changed", "orbit-identity:changed", "orbit-comments:changed", "orbit-reviews:changed", "orbit-notify:changed", "orbit-moves:changed"]) this.registerEvent(this.app.workspace.on(name, () => this.queue()));
    // A panel that is not shown (a collapsed sidebar, another tab in front, a hidden window) redraws once it shows (0.1.0):
    // `redrawWhenShown`. Never `dirty`, `isDirty()` or `semaphores.dirty`: Orbit Sync reads those as unsaved work and then
    // does not reload the plugin after an update (config-apply.js pluginBusy), so a hidden inbox kept Orbit Notify, and
    // Orbit Sync, which reloads itself last, on the previous build until Obsidian restarted (0.1.0-dev.5 and earlier).
    const shown = () => { if (this.redrawWhenShown && this.visible()) this.queue(); };
    for (const name of ["layout-change", "active-leaf-change", "resize"]) this.registerEvent(this.app.workspace.on(name, shown));
    const doc = this.contentEl.ownerDocument;
    if (doc) this.registerDomEvent(doc, "visibilitychange", shown);
    await this.render();
  }
  // Refreshes are batched, and wait while the member scrolls (wheel, scroll, touch or a held scrollbar) until it settles.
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
  // A hold whose release never arrived (the pointer left the window) stops counting after 10 seconds without movement.
  // A press on a row (until its click) holds a redraw back too: a redraw between press and release replaced the row, and
  // the click never arrived (0.1.0).
  busy() { const idle = Date.now() - this.scrolled; return (this.gripping || this.pressing) && idle < 10000 ? SETTLE_MS : Math.max(0, SETTLE_MS - idle); }
  // `immediate`: the member's own step (a tab, a fold, Show older) draws at once, even right after a scroll.
  async render(immediate = false) {
    const generation = ++this.generation;
    // Another identity's rows never stay visible, and nothing stays once Identity is gone. The same identity's rows stay
    // while Identity is briefly unhealthy (a Git pull reports diagnostics for a moment); the view retries instead.
    let live = null, liveActor = null, healthy = false;
    const read = () => { try { live = this.plugin.provider(); liveActor = live?.getActor() || null; } catch { live = null; liveActor = null; /* Unloading provider. */ } };
    const kept = () => { read(); return Boolean(live && liveActor && liveActor === this.actor && this.shell?.list.isConnected && this.data) && !(this.stalled && Date.now() - this.stalled > STALL_LIMIT); };
    read(); try { healthy = this.plugin.current(liveActor, live); } catch { healthy = false; }
    if (!healthy && kept()) return this.stall();
    if (!live || liveActor !== this.actor) this.wipe();
    let rows = [], error = "", actor, api;
    try { ({ rows, actor, api } = await this.plugin.snapshot()); }
    catch { error = "Enable matching Orbit Identity and resolve its diagnostics to read notifications."; }
    if (!this.alive || generation !== this.generation) return;
    if (error && kept()) return this.stall();
    if (actor !== this.actor) this.wipe();
    this.actor = actor; this.stalled = 0; clearTimeout(this.retryTimer);
    const shell = this.shell?.list.isConnected ? this.shell : (this.shell = this.build()), plugin = this.plugin, now = Date.now(), nowDate = new Date(now);
    const dayStamp = `${nowDate.getFullYear()}-${nowDate.getMonth()}-${nowDate.getDate()}`, rev = plugin.markRevision || 0;
    // Activity: the feed's entries and the mention reminders it has no row for, newest first.
    const activity = error ? [] : plugin.activityEntries(actor, api, rows);
    // Open to-dos (listed now, or finished elsewhere and not archived yet) newest first, by when this device first showed
    // them; archived ones by when they were archived.
    const lists = error ? { open: [], archived: [] } : plugin.todoList(rows, api, actor, now);
    const seen = error ? new Map() : plugin.arrivals(actor, lists.open);
    let todoModel = this.todoViewMemo;
    if (!todoModel || error || todoModel.lists !== lists || todoModel.seen !== seen || todoModel.actor !== actor || todoModel.rev !== rev) {
      // Overdue to-dos come first in their pane (the maintainer's choice, 2026-10-29); otherwise newest first.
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
    this.renderHeader(shell, data); this.renderStatus(shell, data);
    // A refresh that arrives while the member scrolls waits until the list settles (the header is already current).
    if (!immediate && this.busy() > 0) { this.queue(this.busy()); return; }
    await this.depart(shell.list, data);
    if (!this.alive || generation !== this.generation) return;
    // A press that began during the fold-away waits too: replacing its row would lose the click (0.1.0).
    if (!immediate && this.busy() > 0) { this.queue(this.busy()); return; }
    this.renderList(shell, data);
  }
  wipe() { this.contentEl.replaceChildren(); this.shell = null; this.forget(); }
  // The view is hidden: its clock stops (no timers while nothing is shown).
  sleep() { clearInterval(this.clock); this.clock = null; }
  // Identity is briefly unavailable for the identity shown: keep every row and its state, retry, and say so in the header
  // only when it lasts.
  stall() {
    this.stalled ||= Date.now(); clearTimeout(this.retryTimer); this.retryTimer = setTimeout(() => this.queue(), RETRY_MS);
    const status = this.shell?.status;
    if (!status || Date.now() - this.stalled < STALL_MS || status.querySelector(".is-stalled")) return;
    const item = node(status, "span", undefined, "orbit-notify-status-item is-warning is-stalled"); glyph(item, "loader", "");
    node(item, "span", t("Waiting for Orbit Identity. The list updates when it is ready.")); status.hidden = false;
  }
  // The header is one kit toolbar row (0.1.0-dev.6): the Activity / To-do switch with each tab's unread count, then the four
  // actions, which fold into the row's More menu when the sidebar is narrow (settings first, Mark all as read last).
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
    // Marks the open tab's items read: activity rows, or to-dos on this device.
    const readAll = action("check-check", "Mark all as read", () => (this.plugin.tab() === "todo" ? this.plugin.markAllTodosRead() : this.plugin.markAllRead()), "4");
    const refresh = action("refresh-cw", "Refresh", () => this.plugin.refresh({ force: true }), "3", "orbit-notify-refresh");
    // The team's activity (bulletin.js), in a main-area tab.
    action("megaphone", "Team activity", () => this.plugin.openBulletin({ focus: true }), "2", "orbit-notify-bulletin-button");
    action("settings", "Notification settings", () => this.plugin.openSettings(), "1");
    const status = node(header, "div", undefined, "orbit-notify-status"), attention = node(header, "div", undefined, "orbit-notify-attention");
    const list = node(root, "div", undefined, "orbit-notify-list"); list.id = `${this.uid}-list`; list.setAttribute("role", "region");
    this.wire(list);
    bar.fit();
    return { bar, readAll, refresh, tabs, status, attention, list };
  }
  // Links inside rendered excerpts open in the workspace (with hover previews); arrow keys move between rows.
  wire(list) {
    const source = target => target.closest?.(".orbit-notify-row")?.dataset.source || "";
    // Scrolling (wheel, momentum, touch, a held scrollbar) holds refreshes back until it settles (queue).
    const moved = () => { this.scrolled = Date.now(); };
    for (const name of ["wheel", "scroll", "touchmove"]) list.addEventListener(name, moved, { capture: true, passive: true });
    const release = () => { if (this.gripping) { this.gripping = false; moved(); } };
    list.addEventListener("touchstart", () => { this.gripping = true; moved(); }, { passive: true });
    for (const name of ["touchend", "touchcancel"]) list.addEventListener(name, release, { passive: true });
    // A middle press never starts the browser's autoscroll on a row: it opens the row in a new tab (auxclick).
    list.addEventListener("mousedown", event => { if (event.button === 1 && event.target.closest?.(".orbit-notify-row")) event.preventDefault(); });
    list.addEventListener("pointerdown", event => {
      // What was selected when this press began: a click ignores only a selection that the press itself made (0.1.0).
      try { this.pressSelection = String(list.ownerDocument.getSelection?.() || ""); } catch { this.pressSelection = ""; }
      this.pressing = true; moved();
      const doc = list.ownerDocument, up = () => { doc.removeEventListener("pointerup", up, true); doc.removeEventListener("pointercancel", up, true); setTimeout(() => { this.pressing = false; }, 0); };
      doc.addEventListener("pointerup", up, true); doc.addEventListener("pointercancel", up, true);
    }, { capture: true });
    list.addEventListener("pointerdown", event => {
      // A press on a scrollbar: the pointer is past the pane's content box (scrollbars are not part of clientWidth).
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
  // Each tab counts its own unread items (the sum is what the title counted before 0.1.0-dev.6).
  renderHeader(shell, data) {
    if (!shell.readAll.classList.contains("is-loading")) shell.readAll.disabled = !(data.tab === "todo" ? data.todoUnread : data.unread);
    shell.tabs.set(data.tab);
    shell.tabs.setCount("activity", data.unread || ""); shell.tabs.setCount("todo", data.todoUnread || "");
    shell.list.setAttribute("aria-labelledby", `${this.uid}-tab-${data.tab}`);
    shell.bar.fit();
  }
  // A calm header: the status line appears only when a state needs a look (banners not confirmed, Git activity not up
  // to date, history still loading); a kit banner only when something needs action.
  renderStatus(shell, data) {
    const { status, attention } = shell, plugin = this.plugin; status.replaceChildren(); attention.replaceChildren();
    const item = (icon, text, tone, title = "") => {
      const element = node(status, "span", undefined, `orbit-notify-status-item${tone ? ` is-${tone}` : ""}`); glyph(element, icon, "");
      node(element, "span", t(text)); if (title) element.title = title;
    };
    const state = plugin.bannerState(), [icon, text, tone] = BANNER_STATUS[state] || BANNER_STATUS.unavailable;
    if (tone === "warning") item(icon, text, tone);
    const feed = FEED_STATUS[plugin.feed?.status?.state] || FEED_STATUS.idle;
    // Account state that could not be written (or had to drop old entries) stays visible until a write succeeds.
    const accountError = plugin.account?.store?.lastError;
    if (accountError) item("cloud-off", "Your read marks could not be saved for your other devices", "warning", String(accountError?.message || accountError));
    if (plugin.feed?.status?.catchingUp) item("history", "Loading the last 30 days of activity…", "", plugin.feedDetails());
    else if (feed[1] !== "ok") item("git-branch", feed[0], feed[1], plugin.feedDetails());
    status.hidden = !status.childElementCount;
    for (const notice of this.notices(data, state)) banner(attention, notice.tone, notice.lines, notice.actions || [], notice.dismiss || null);
  }
  notices(data, state) {
    const plugin = this.plugin, os = platform(), list = [];
    const action = (label, task, primary = false) => [label, event => this.act(event.currentTarget, task), primary];
    const settings = (primary = false) => (SETTINGS_URL[os] ? [action("Open System Settings", () => plugin.openSystemSettings(), primary)] : []);
    if (data.error) return [{ tone: "error", lines: [t(data.error)] }];
    if (this.viewError) list.push({ tone: "error", lines: [t(this.viewError)], dismiss: () => { this.viewError = ""; this.queue(); } });
    // A navigation that could not land on the exact place says where it went instead, in one line.
    if (this.viewNote) list.push({ tone: "info", lines: [this.viewNote], dismiss: () => { this.viewNote = ""; this.queue(); } });
    if (plugin.lastError && plugin.lastError !== this.viewError) list.push({ tone: "error", lines: [t(plugin.lastError)], dismiss: () => { plugin.lastError = ""; this.queue(); } });
    if (state === "default") list.push({ tone: "info", lines: [t("System notifications are not on yet. Turn them on to get a banner when someone mentions or replies to you.")], actions: [action("Enable system notifications", () => plugin.permission(), true)] });
    else if (state === "denied") list.push({ tone: "warning", lines: [t("Obsidian is not allowed to send notifications."), t(STEPS[os])], actions: settings(true) });
    else if (state === "pending") list.push({ tone: "info", lines: [t("Test banner sent. Did you see it?")], actions: [action("I saw it", () => plugin.confirmBanner(true), true), action("I did not", () => plugin.confirmBanner(false))] });
    else if (state === "missed") list.push({ tone: "warning", lines: [t(STEPS[os]), QUIET_HOURS[os] && t(QUIET_HOURS[os])], actions: [...settings(true), action("Test again", () => plugin.sendTest())] });
    else if (state === "untested") list.push({ tone: "info", lines: [t(NEEDS[os]), t("Send a test banner once to check this device.")], actions: [action("Send test banner", () => plugin.sendTest(), true), ...settings()] });
    if (data.failed) list.push({ tone: "warning", lines: [t("{count} banners could not be sent. The notifications are still here.", { count: data.failed })], actions: [action("Retry", () => plugin.retry(), true)] });
    if (plugin.feed?.status?.state === "unavailable") list.push({ tone: "warning", lines: [t("Git activity is unavailable. Reminders still arrive."), t(plugin.feed.status.reason)], actions: [action("Retry", () => plugin.refresh({ force: true }))] });
    return list;
  }
  // Header and banner actions: the kit's spinner while running, errors in the view's own status area (never a corner toast).
  act(control, task) {
    if (control) { control.disabled = true; control.setAttribute("aria-busy", "true"); control.classList.add("is-loading"); }
    this.viewError = "";
    void (async () => {
      try { await task(); }
      catch (error) { if (this.alive) this.viewError = error?.message || "Orbit notifications are unavailable."; }
      finally {
        if (control) { control.disabled = false; control.removeAttribute("aria-busy"); control.classList.remove("is-loading"); }
        this.queue();
      }
    })();
  }
  // Row actions recheck the identity, show progress on their control and report failures inline, next to the row.
  // The identity must be the one the row was drawn for; a moment of Identity diagnostics (a Git pull) does not fail the
  // action (0.1.0): the steps that write check Identity themselves. The click event goes on (where a page opens).
  rowAction(actor, api, error, callback) {
    return event => {
      const control = event?.currentTarget; if (control) { control.setAttribute("aria-busy", "true"); if ("disabled" in control) control.disabled = true; }
      error.textContent = "";
      void (async () => {
        try {
          if (!this.plugin.sameIdentity(actor, api)) throw new Error("Identity changed. Refresh before acting on notifications.");
          const result = await callback(control, event?.type ? event : null);
          if (typeof result?.note === "string" && this.alive) this.viewNote = result.note;
          this.plugin.changed();
        } catch (failure) { if (this.alive) this.live(error, ".orbit-notify-row-error").textContent = t(failure?.message || "Orbit notifications are unavailable."); }
        finally { if (control) { control.removeAttribute("aria-busy"); if ("disabled" in control) control.disabled = false; } }
      })();
    };
  }
  // The same element in the row as it is now: a render may replace a row while a dialog or picker it opened is still open.
  live(element, selector) {
    if (element.isConnected) return element;
    const id = element.closest?.(".orbit-notify-row")?.dataset.id;
    const row = id && [...(this.shell?.list.querySelectorAll(".orbit-notify-row") || [])].find(item => item.dataset.id === id);
    return row?.querySelector(selector) || element;
  }
  // Rows that leave their pane (read, archived, restored) fold away before the list is replaced, so the rows below close
  // the gap instead of jumping. Nothing moves when reduced motion is preferred.
  async depart(list, data) {
    if (data.error || list.dataset.tab !== data.tab || reduced(list)) return this.leaving;
    const sections = this.sections(data), rows = [...list.querySelectorAll(".orbit-notify-row[data-section]")]
      .filter(row => !row.classList.contains("is-leaving") && row.getClientRects().length && sections.get(row.dataset.id) !== row.dataset.section);
    if (rows.length) {
      for (const row of rows) row.style.height = `${row.offsetHeight}px`;
      void list.offsetHeight;
      for (const row of rows) row.classList.add("is-leaving");
      this.leaving = new Promise(resolve => setTimeout(resolve, LEAVE_MS));
    }
    return this.leaving;
  }
  // The pane each row belongs to in this render. A to-do keeps its place when it is read; only archiving and restoring
  // move it. An activity row moves to Read when it is read or archived.
  sections(data) {
    const map = new Map();
    if (data.tab === "todo") { for (const row of data.todo) map.set(row.id, todoSection(row)); for (const row of data.archived) map.set(row.id, "archived"); }
    else for (const row of data.activity) map.set(row.id, row.read ? "read" : activitySection(row));
    return map;
  }
  // The list (0.1.0): each tab is a fixed stack of section panes, built once per tab and Identity API. An open pane draws
  // its first page of rows and the next page when its end comes into view (windowed-list.js); a folded pane computes
  // only its count. Rows are kept by ID: a row is built again only when what it shows may have changed (its data key:
  // the row, its marks and the epoch of records and reminders), and its node is replaced only when the rebuilt row
  // differs (its signature, without relative times, which update in place). So a sync that changed nothing touches no
  // row, and menus, pickers, excerpts and a press in progress survive. Excerpts are computed and rendered only near
  // the viewport. Every pane keeps its place by its first visible row; rows that arrive above it while the member reads
  // further down are counted in a "{n} new" chip instead of pushing the list.
  renderList(shell, data) {
    const list = shell.list, doc = list.ownerDocument;
    this.data = data;
    if (data.error) {
      this.resetPanes(); this.menus = new Map();
      list.replaceChildren(); node(list, "div", t("Notifications appear here once Orbit Identity is ready."), "orbit-ui-empty"); list.dataset.tab = "";
      return;
    }
    if (data.api !== this.shownApi) {
      this.resetPanes(); list.replaceChildren(); this.shownApi = data.api; list.dataset.tab = "";
    }
    const tabChanged = list.dataset.tab !== data.tab;
    let tabEntry = this.tabBoxes.get(data.tab);
    if (!tabEntry || !tabEntry.box) {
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
    const places = this.places(list), top = list.scrollTop, groups = this.groups(data);
    let opened = 0;
    for (const [id, rows] of groups) {
      const pane = this.panes.get(id), open = rows.length > 0 && this.plugin.paneOpen(data.tab, id, id === PANES[data.tab].last);
      this.paneState(pane, rows.length, open);
      if (open) { opened++; this.reconcile(pane, rows, data, places.get(id)); } else this.clearPane(pane);
    }
    this.menus = new Map([...this.panes.values()].flatMap(pane => [...pane.drawn].map(([id, item]) => [id, item.menus])));
    // With every pane folded, the free space says why.
    this.box.classList.toggle("is-collapsed", !opened);
    list.querySelector(":scope > .orbit-notify-panes-empty")?.remove();
    if (!opened) {
      const box = node(list, "div", undefined, "orbit-notify-panes-empty"), any = [...groups.values()].some(rows => rows.length);
      if (data.tab === "todo") this.empty(box, "circle-check", any ? "Nothing to do. Archived to-dos stay below for 30 days." : "Nothing to do: tasks assigned to you, votes and pages to review appear here.");
      else this.empty(box, "bell", any ? "No unread activity." : "No new activity: mentions, replies and edits to your text appear here.");
    }
    this.inert(this.box);
    if (top && Math.abs(list.scrollTop - top) > 0.5) list.scrollTop = top;
    this.restore(list, places);
    this.arrive(list, data.tab);
    if (focus) this.refocus(list, focus);
    this.times(list); this.tick();
    this.sweep();
    for (const pane of this.panes.values()) for (const item of pane.drawn.values()) if (item.near) this.fill(item);
  }
  // The rows of each pane of the tab, newest first: sections, then Read (Activity) or Archived (To-do).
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
  // A tab's panes: a header (chip, count, the "new" chip) and a body that scrolls by itself, with dividers between them.
  // Folds and shares are this device's (Notify's device settings).
  buildPanes(list, tab) {
    const { sections, last } = PANES[tab], box = node(list, "div", undefined, "orbit-ui-panes orbit-notify-panes");
    for (const id of [...sections, last]) {
      if (box.childElementCount) this.divider(box, id);
      const el = node(box, "section", undefined, "orbit-ui-pane orbit-notify-pane"); el.dataset.pane = id;
      const header = this.paneHeader(el, tab, id), body = node(el, "div", undefined, "orbit-ui-pane-body orbit-notify-pane-body");
      body.id = `${this.uid}-pane-${id}`; header.element.setAttribute("aria-controls", body.id);
      const rows = node(body, "div", undefined, "orbit-notify-rows"); rows.setAttribute("role", "list"); rows.setAttribute("aria-labelledby", `${this.uid}-pane-title-${id}`);
      const pane = { id, tab, el, header, body, list: rows, count: PAGE, drawn: new Map(), rows: [], fresh: 0, end: null, near: null };
      // Excerpts fill when their slot comes within 300 pixels of the pane's visible part.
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
    pane.open = open;
  }
  clearPane(pane) {
    for (const item of pane.drawn.values()) this.drop(pane, item);
    pane.drawn.clear(); pane.rows = []; pane.count = PAGE; pane.fresh = 0; this.chip(pane);
    pane.end?.disconnect(); pane.end = null;
  }
  drop(pane, item) { pane.near?.unobserve(item.slot); item.node.remove(); }
  resetPanes() {
    const seenPanes = new Set([...this.panes.values()]);
    if (this.tabBoxes) {
      for (const entry of this.tabBoxes.values()) {
        for (const pane of entry.panes.values()) seenPanes.add(pane);
        entry.box?.remove?.();
      }
      this.tabBoxes.clear();
    }
    for (const pane of seenPanes) { pane.near?.disconnect(); pane.end?.disconnect(); }
    this.panes = new Map(); this.box = null;
  }
  // What a row shows, as a key: when it is the same as at the row's last build, the row is not built again. Records and
  // reminders change only with the epoch (plugin.epoch: Identity, journal, comments, reviews, moves, sync events).
  dataKey(row, data) {
    const plugin = this.plugin, isTodo = data.tab === "todo";
    const receipt = isTodo ? plugin.delivery?.receipt(data.actor, row.id) : null;
    const nowMs = data.now || Date.now();
    const dayStamp = data.dayStamp || (() => { const d = new Date(nowMs); return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`; })();
    const readFlag = isTodo ? plugin.todoRead(row.id, data.actor) : Boolean(row.read);
    const snoozed = Boolean(receipt?.until > nowMs);
    if (isTodo) {
      return `${data.epoch}\u0001t\u0001${row.id}\u0001${row.kind || ""}\u0001${row.category || ""}\u0001${row.targetId || ""}\u0001${row.reason || ""}\u0001${row.title || ""}\u0001${row.sourcePath || ""}\u0001${row.due || ""}\u0001${row.round || ""}\u0001${row.review || ""}\u0001${row.sender || ""}\u0001${row.agent ? 1 : 0}\u0001${row.acknowledged ? 1 : 0}\u0001${row.archivedAt ?? ""}\u0001${row.ended || ""}\u0001${readFlag ? 1 : 0}\u0001${receipt?.status || ""}\u0001${snoozed ? 1 : 0}\u0001${dayStamp}`;
    }
    const senders = Array.isArray(row.senders) ? row.senders.join(",") : "";
    const rem = row.reminder;
    return `${data.epoch}\u0001a\u0001${row.id}\u0001${row.kind || ""}\u0001${row.reason || ""}\u0001${row.category || ""}\u0001${row.path || ""}\u0001${row.line || 0}\u0001${row.endLine || 0}\u0001${row.count || 1}\u0001${row.at || 0}\u0001${readFlag ? 1 : 0}\u0001${row.sender || ""}\u0001${senders}\u0001${row.agent ? 1 : 0}\u0001${row.request ? 1 : 0}\u0001${row.added || 0}\u0001${row.removed || 0}\u0001${row.summary || ""}\u0001${row.rows?.length || 0}\u0001${rem?.reason || ""}\u0001${rem?.title || ""}\u0001${dayStamp}`;
  }
  // One pane's rows: the first `count` of them, kept, rebuilt or added by ID, in order.
  reconcile(pane, rows, data, place = null) {
    const total = rows.length, before = new Set(pane.rows.map(row => row.id));
    // Rows that arrived above the row the member reads (the pane is scrolled) widen the window by as many, so the same
    // rows stay drawn, and show as a "{n} new" chip that scrolls back to the top.
    if (place?.id && before.size) {
      const index = rows.findIndex(row => row.id === place.id), added = index > 0 ? rows.slice(0, index).filter(row => !before.has(row.id)).length : 0;
      if (added) { pane.count += added; pane.fresh += added; }
    } else if (!pane.body.scrollTop) pane.fresh = 0;
    pane.rows = rows; pane.count = Math.min(Math.max(pane.count, Math.min(PAGE, total)), total);
    const next = new Map();
    for (const row of rows.slice(0, pane.count)) next.set(row.id, this.rowFor(pane, row, data));
    for (const [id, item] of pane.drawn) if (next.get(id) !== item) this.drop(pane, item);
    let at = pane.list.firstElementChild;
    for (const item of next.values()) { if (item.node === at) at = at.nextElementSibling; else pane.list.insertBefore(item.node, at); }
    pane.drawn = next;
    this.chip(pane);
    if (!pane.end) pane.end = sentinel(pane.body, { root: pane.body, more: () => this.grow(pane), label: left => t("Show {count} older", { count: left }) });
    pane.end.update(total - pane.count);
  }
  rowFor(pane, row, data) {
    const key = this.dataKey(row, data), old = pane.drawn.get(row.id);
    if (old && old.key === key) { this.settleRow(old); return old; }
    this.building = new Map();
    const built = data.tab === "todo" ? this.todoRow(row, data) : this.activityRow(row, data);
    const menus = this.building.get(row.id) || []; this.building = null;
    const signature = built.node.outerHTML;
    if (old && old.signature === signature) { old.key = key; old.fill = built.fill; this.settleRow(old); return old; }
    const item = { id: row.id, key, signature, node: built.node, slot: built.node.querySelector(".orbit-notify-excerpt-slot"), fill: built.fill, menus, near: false };
    if (item.slot) { this.slots.set(item.slot, item); this.cached(item.slot, row.id); pane.near?.observe(item.slot); }
    if (old) {
      // The new row takes the old one's place (and its excerpt, above), so the list does not move.
      item.near = old.near; pane.near?.unobserve(old.slot);
      if (old.node.isConnected) old.node.replaceWith(item.node);
    }
    return item;
  }
  // A row that a superseded refresh began to fold away (depart) and that stays: shown again.
  settleRow(item) { if (item.node.classList.contains("is-leaving")) { item.node.classList.remove("is-leaving"); item.node.style.height = ""; } }
  // The next page of a pane, drawn into it without a render of the rest.
  grow(pane) {
    if (!this.data || !pane.open || this.panes.get(pane.id) !== pane) return;
    pane.count = nextCount(pane.count, pane.rows.length);
    this.reconcile(pane, pane.rows, this.data);
    this.menus = new Map([...(this.menus || []), ...[...pane.drawn].map(([id, item]) => [id, item.menus])]);
    this.times(pane.list);
  }
  chip(pane) {
    const button = pane.header.fresh;
    button.hidden = !pane.fresh; button.textContent = pane.fresh ? t("{count} new", { count: pane.fresh }) : "";
  }
  // Relative times of the drawn rows, in place, and once a minute while the view shows (never while hidden).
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
  // Each scrolled pane's first visible row and its offset from the pane's top, with the raw scrollTop as the fallback.
  places(list) {
    const map = new Map();
    for (const pane of list.querySelectorAll(".orbit-ui-pane[data-pane]")) {
      const body = pane.querySelector(".orbit-ui-pane-body");
      if (!body?.scrollTop) continue;
      const edge = body.getBoundingClientRect().top;
      const row = [...body.querySelectorAll(".orbit-notify-row")].find(item => !item.classList.contains("is-leaving") && item.getBoundingClientRect().bottom > edge + 1);
      map.set(pane.dataset.pane, { top: body.scrollTop, id: row?.dataset.id || "", offset: row ? row.getBoundingClientRect().top - edge : 0 });
    }
    return map;
  }
  // Rows that arrive above (new activity at the top of Read) or leave there do not move what the member was reading.
  restore(list, places) {
    for (const pane of list.querySelectorAll(".orbit-ui-pane[data-pane]")) {
      const place = places.get(pane.dataset.pane), body = pane.querySelector(".orbit-ui-pane-body");
      if (!place || !body) continue;
      const row = place.id && [...body.querySelectorAll(".orbit-notify-row")].find(item => item.dataset.id === place.id);
      const targetTop = Math.max(0, row ? body.scrollTop + (row.getBoundingClientRect().top - body.getBoundingClientRect().top) - place.offset : place.top);
      if (Math.abs(targetTop - body.scrollTop) > 0.5) body.scrollTop = targetTop;
    }
  }
  // Rows new to their section (just marked unread, or new arrivals) fade in; a tab's first render shows all at once.
  arrive(list, tab) {
    const previous = this.shown?.tab === tab ? this.shown.sections : null, sections = new Map();
    for (const row of list.querySelectorAll(".orbit-notify-row[data-section]")) {
      sections.set(row.dataset.id, row.dataset.section);
      if (previous && previous.get(row.dataset.id) !== row.dataset.section && !reduced(list)) row.classList.add("is-arriving");
    }
    this.shown = { tab, sections };
  }
  // Where keyboard focus was: a row (or one of its controls) with its neighbors, a pane's header or a divider.
  focusPoint(list, active) {
    const row = active.closest?.(".orbit-notify-row");
    if (!row) return ["pane", "divider"].includes(active.dataset?.action) ? { pane: active.dataset.pane || "", action: active.dataset.action } : null;
    const rows = [...list.querySelectorAll(".orbit-notify-row")].filter(item => item.getClientRects().length), index = rows.indexOf(row);
    return { id: row.dataset.id, section: row.dataset.section, action: active === row ? "" : active.dataset?.action || "", near: [rows[index + 1], rows[index - 1]].filter(Boolean).map(item => item.dataset.id) };
  }
  // Focus stays in the list: on the same row, else on a neighbor of a row that moved away, else on its pane's header.
  refocus(list, focus) {
    const header = pane => [...list.querySelectorAll('[data-action="pane"]')].find(item => item.dataset.pane === pane && item.tabIndex >= 0);
    if (focus.pane !== undefined) {
      const same = [...list.querySelectorAll(`[data-action="${focus.action}"]`)].find(item => item.dataset.pane === focus.pane && item.tabIndex >= 0);
      (same || header(focus.pane) || list.querySelector('[data-action="pane"][tabindex="0"]'))?.focus({ preventScroll: true }); return;
    }
    const visible = id => [...list.querySelectorAll(".orbit-notify-row")].find(item => item.dataset.id === id && item.getClientRects().length);
    const row = visible(focus.id);
    if (row) { ((focus.action && row.querySelector(`[data-action="${focus.action}"]`)) || row).focus({ preventScroll: true }); return; }
    (focus.near.map(visible).find(Boolean) || header(focus.section) || list.querySelector('[data-action="pane"][tabindex="0"]'))?.focus({ preventScroll: true });
  }
  empty(parent, icon, text) { const box = node(parent, "div", undefined, "orbit-ui-empty orbit-notify-empty"); glyph(box, icon, ""); node(box, "p", t(text)); }
  // A pane's header folds or opens it (click, Enter or Space); an empty pane stays folded and is skipped by Tab. Its
  // "{n} new" chip scrolls the pane back to its newest rows.
  paneHeader(pane, tab, id) {
    const [label, tone] = PANE_LABELS[id] || [id, ""], element = node(pane, "div", undefined, "orbit-ui-pane-header orbit-notify-pane-header");
    element.dataset.action = "pane"; element.dataset.pane = id; element.setAttribute("role", "button");
    const title = node(element, "span", t(label), tone ? "orbit-ui-chip orbit-notify-pane-chip" : "orbit-ui-pane-title"); title.id = `${this.uid}-pane-title-${id}`;
    if (tone) title.dataset.tone = tone;
    const count = node(element, "span", "", "orbit-ui-count");
    const fresh = node(element, "button", "", "orbit-ui-chip orbit-notify-new"); fresh.type = "button"; fresh.hidden = true; fresh.dataset.tone = "accent";
    fresh.addEventListener("click", event => {
      event.stopPropagation();
      const state = this.panes.get(id); if (!state) return;
      state.fresh = 0; this.chip(state); state.body.scrollTo?.({ top: 0, behavior: reduced(state.body) ? "auto" : "smooth" });
    });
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
  // The nearest open panes above and below a divider, as the panes are now.
  pair(box, line) {
    const panes = [...box.querySelectorAll(":scope > .orbit-ui-pane")], open = pane => !pane.classList.contains("is-folded"), index = panes.indexOf(line.nextElementSibling);
    return { above: panes.slice(0, index).reverse().find(open), below: panes.slice(index).find(open) };
  }
  // A divider between two open panes can be used; others are inert. Runs after every render (folds change).
  inert(box) {
    for (const line of box.querySelectorAll(":scope > .orbit-ui-pane-divider")) {
      const { above, below } = this.pair(box, line), live = Boolean(above && below);
      line.classList.toggle("is-inert", !live); line.tabIndex = live ? 0 : -1;
      if (live) { line.removeAttribute("aria-hidden"); line.setAttribute("aria-valuenow", String(Math.round((100 * (Number(above.style.flexGrow) || 1)) / ((Number(above.style.flexGrow) || 1) + (Number(below.style.flexGrow) || 1))))); }
      else line.setAttribute("aria-hidden", "true");
    }
  }
  // A divider resizes the nearest open panes above and below it: drag it (Escape cancels), use the arrow keys, or
  // double-click it to share their height equally again. The new shares are saved when the drag ends.
  resizable(box, tab) {
    for (const line of box.querySelectorAll(":scope > .orbit-ui-pane-divider")) {
      line.setAttribute("aria-valuemin", "0"); line.setAttribute("aria-valuemax", "100");
      const share = pane => Number(pane.style.flexGrow) || 1;
      const value = (above, below) => line.setAttribute("aria-valuenow", String(Math.round((100 * share(above)) / (share(above) + share(below)))));
      // Heights follow the shares (flex-basis 0), so a new height for the upper pane gives its new share of the pair.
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
        try { line.setPointerCapture(event.pointerId); } catch { /* Moves still arrive while the pointer is over the line. */ }
        line.classList.add("is-dragging"); box.classList.add("is-resizing");
        const move = next => resize(start, next.clientY - y);
        const stop = commit => {
          line.removeEventListener("pointermove", move); line.removeEventListener("pointerup", up); line.removeEventListener("pointercancel", cancel); line.ownerDocument.removeEventListener("keydown", escape, true);
          line.classList.remove("is-dragging"); box.classList.remove("is-resizing");
          if (commit) save(start); else { start.above.style.flexGrow = String(start.sa); start.below.style.flexGrow = String(start.sb); value(start.above, start.below); }
        };
        const up = () => stop(true), cancel = () => stop(false);
        const escape = key => { if (key.key === "Escape") { key.preventDefault(); key.stopPropagation(); stop(false); } };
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
  // A row is built apart from the list (reconcile places it).
  row(id, className, section) {
    const item = node(this.contentEl.ownerDocument.createElement("div"), "div", undefined, `orbit-notify-row ${className}`.trim()); item.remove(); item.dataset.id = id; item.dataset.section = section; item.tabIndex = 0; item.setAttribute("role", "listitem");
    return { item, lead: node(item, "div", undefined, "orbit-notify-lead"), main: node(item, "div", undefined, "orbit-notify-main") };
  }
  // Rows are named by their headline; aria-labelledby, because Obsidian shows every aria-label as a hover tooltip.
  label(item, line) { line.id = `${this.uid}-${item.dataset.id.slice(0, 16)}`; item.setAttribute("aria-labelledby", line.id); }
  // A relative time, kept current in place (times): the signature of a row never holds it. `template` wraps it ("Archived {time}").
  time(parent, at, template = "") {
    const element = node(parent, "span", "", template ? "orbit-notify-time is-wrapped" : "orbit-notify-time"); element.dataset.at = String(at);
    if (template) element.dataset.template = template;
    element.title = new Date(at).toLocaleString(language());
    return element;
  }
  // Body click opens; clicks on links, pills, buttons and text selected by this press keep their own meaning. A selection
  // left from before (copied text) no longer blocks the row (0.1.0). The click event goes on: Cmd/Ctrl-click and a
  // middle click open a new tab, whatever the setting.
  clickable(item, open) {
    const go = event => {
      const hit = event.target.closest?.(INTERACTIVE);
      if ((hit && hit !== item && item.contains(hit)) || (selectedIn(item) && selectionText(item) !== (this.pressSelection || ""))) return;
      open(event);
    };
    item.addEventListener("click", event => { if (event.button === 0) go(event); });
    item.addEventListener("auxclick", event => { if (event.button === 1) { event.preventDefault(); go(event); } });
    item.addEventListener("keydown", event => { if (event.key === "Enter" && event.target === item) { event.preventDefault(); open(event); } });
  }
  // Context after the action: chips for priority, due dates and states; plain text for section, round and size.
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
  // An activity card, in To-do's anatomy: the kind chip and the item (《note》 › heading, a task or a decision) as its
  // title; one meta line with who did what and when, and context (size, due date); a live excerpt (two lines, changed
  // words highlighted); Archive as the one action (it marks the row read and moves it to Read); the overflow menu. A
  // click opens the row's place and marks it read. A folded entry stands for its rows: opening or archiving covers them
  // all. A mention reminder (one the Git feed has no row for) reads and opens like its to-do did.
  activityRow(row, data) {
    const { actor, api } = data, plugin = this.plugin, reminder = row.reminder || null, ids = (row.rows || [row]).map(item => item.id);
    const facts = reminder ? plugin.facts(reminder, false, api) : plugin.facts(row, true, api), target = facts.target || { kind: reminder?.kind || "none" }, gone = Boolean(target.gone);
    const { item, lead, main } = this.row(row.id, `is-card ${row.read ? "is-read" : "is-unread"}${gone ? " is-gone" : ""}`, row.read ? "read" : activitySection(row));
    item.dataset.kind = activityKind(row);
    if (!row.read) { const dot = node(lead, "span", undefined, "orbit-ui-dot orbit-notify-dot"); dot.setAttribute("aria-label", t("Unread")); dot.setAttribute("role", "img"); }
    lead.classList.add("is-slim");
    const error = node(main, "p", undefined, "orbit-notify-row-error"); error.setAttribute("role", "alert");
    // The row and its item go to the same place (the navigation matrix); a notice has nothing to open.
    // The entry opens where its card says (its headline row), not where its newest row is (0.1.0).
    const open = this.rowAction(actor, api, error, async (_control, event) => {
      if (reminder) return plugin.openMention(actor, row, api, event);
      return plugin.openActivity(actor, row, api, event);
    });
    const archive = this.rowAction(actor, api, error, () => plugin.markActivity(ids, true)), unread = this.rowAction(actor, api, error, () => plugin.markActivity(ids, false));
    // Line 1: the kind chip and the item; the overflow button at the end.
    const top = node(main, "div", undefined, "orbit-notify-card-top"); main.insertBefore(top, error);
    const [chip, tone] = activityChip(row), pill = node(top, "span", t(chip), "orbit-ui-chip orbit-notify-kind"); pill.dataset.tone = tone;
    const title = node(top, "span", this.activityTitle(row, facts, target), "orbit-notify-card-title"); this.label(item, title);
    if (target.path) title.title = target.path;
    // Line 2: who did what, when, then context.
    const meta = node(main, "div", undefined, "orbit-ui-meta orbit-notify-meta"); main.insertBefore(meta, error);
    if (row.kind !== "notice") {
      const phrase = node(meta, "span", undefined, "orbit-notify-phrase");
      if (reminder) headline(phrase, reminderText(reminder, NAME, "", facts), displayName(reminder.sender || facts.sender, data.roster, reminder.agent === true), "");
      else headline(phrase, activityText(row, NAME, "", facts), displayName(row.sender, data.roster, row.agent === true && row.kind !== "agent"), "");
    }
    this.time(meta, row.at);
    if (!reminder) this.context(meta, facts.context);
    if (row.count > 1 && row.kind !== "summary") node(meta, "span", t("+{count} more", { count: row.count - 1 }), "orbit-notify-more");
    if (gone) node(meta, "span", t("Content deleted"), "orbit-notify-gone");
    if (row.delivery === "failed") node(meta, "span", t("Banner not delivered"), "orbit-notify-warning");
    const slot = node(main, "div", undefined, "orbit-notify-excerpt-slot"); main.insertBefore(slot, error);
    const bar = node(main, "div", undefined, "orbit-notify-todo-actions"); main.insertBefore(bar, error);
    if (!row.read) textButton(bar, "Archive", archive, "mod-primary").dataset.action = "archive";
    else bar.remove();
    const menu = [];
    if (row.kind !== "notice") menu.push([reminder?.category === "comment-mention" || row.kind === "comment" ? "Reply" : "Open", reminder?.category === "comment-mention" || row.kind === "comment" ? "reply" : "arrow-up-right", () => open({}), "open"]);
    if (row.read) menu.push(["Mark as unread", "circle-dot", () => unread({}), "unread"]);
    else menu.push(["Archive", "archive", () => archive({}), "archive"]);
    this.overflow(main, menu, error);
    item.classList.add("has-overflow");
    if (row.kind !== "notice") this.clickable(item, open); else item.classList.add("is-static");
    return { node: item, fill: reminder ? { row: reminder, todo: true } : gone ? null : { row: row.rows ? this.plugin.headRow(row) : row, todo: false } };
  }
  // The card title of an activity row: the note (with the heading of the row's line), the task's or decision's title, a
  // release's title, or the notice itself.
  activityTitle(row, facts, target) {
    if (row.reminder) return plainTitle(facts.item || row.reminder.title || "", 120) || t("Untitled");
    if (row.kind === "notice") return activityText(row, "");
    if (target.unavailable && !target.gone) return t(target.kind === "task" ? "Task no longer available" : target.kind === "decision" ? "Decision no longer available" : "Page no longer available");
    const name = plainTitle(facts.note || facts.item || facts.title || "", 120);
    return (facts.section ? `${name} › ${facts.section}` : name) || t("Untitled");
  }
  // The meta line's page as a folder breadcrumb, or a note that the target is gone. It opens that target.
  topic(meta, target, open) {
    if (!target || target.kind === "none") return;
    if (target.unavailable) {
      if (!target.gone) node(meta, "span", t(target.kind === "task" ? "Task no longer available" : target.kind === "decision" ? "Decision no longer available" : "Page no longer available"), "orbit-notify-gone");
      return;
    }
    const link = node(meta, "button", undefined, "orbit-notify-topic"); link.type = "button";
    glyph(link, KIND_ICONS[target.kind] || "file-text", "");
    if (target.kind === "page") {
      const parts = target.path.replace(/\.md$/i, "").split("/");
      parts.forEach((part, index) => { if (index) node(link, "span", "›", "orbit-notify-crumb-sep"); node(link, "span", part, index < parts.length - 1 ? "orbit-notify-crumb-folder" : "orbit-notify-crumb-page"); });
      link.title = target.path;
    } else { node(link, "span", plainTitle(target.title, 120), "orbit-notify-crumb-page"); link.title = plainTitle(target.title, 300); }
    link.addEventListener("click", event => { event.stopPropagation(); open(event); });
  }
  // A to-do card: a kind chip (one tone per kind) and the item as its title, one meta line (who asked, due date, state),
  // one primary action, and an overflow menu for everything else. A sync conflict shows Orbit Sync's own conflict card.
  todoRow(row, data) {
    const { actor, api } = data, plugin = this.plugin, archived = Boolean(row.archivedAt), ended = row.ended || "", read = archived || plugin.todoRead(row.id);
    const facts = plugin.facts(row, false, api), person = row.sender || facts.sender;
    const [chip, tone] = todoKind(row), late = !ended && overdue(row), receipt = plugin.delivery?.receipt(actor, row.id), snoozed = !ended && !archived && receipt?.status === "snoozed" && receipt.until > Date.now();
    const { item, lead, main } = this.row(row.id, `is-card is-todo ${read ? "is-read" : "is-unread"}${snoozed ? " is-snoozed" : ""}${ended || archived ? " is-ended" : ""}`, archived ? "archived" : todoSection(row) || "tasks");
    item.dataset.kind = row.kind || "task";
    if (!read) { const dot = node(lead, "span", undefined, "orbit-ui-dot orbit-notify-dot"); dot.setAttribute("aria-label", t("Unread")); dot.setAttribute("role", "img"); }
    lead.classList.add("is-slim");
    const error = node(main, "p", undefined, "orbit-notify-row-error"); error.setAttribute("role", "alert");
    const menu = [];
    // Read, remind later and archive live in the overflow menu with the to-do's secondary steps.
    if (!archived) menu.push([read ? "Mark as unread" : "Mark as read", read ? "circle-dot" : "check", () => plugin.markTodos([row.id], !read), read ? "unread" : "read"]);
    if (!archived && !ended && row.kind !== "release") {
      menu.push(["Remind in 1 hour", "alarm-clock", () => this.rowAction(actor, api, error, () => plugin.snooze(row.id, HOUR, actor))({}), "remind-hour"]);
      menu.push(["Remind tomorrow", "alarm-clock", () => this.rowAction(actor, api, error, () => plugin.snooze(row.id, DAY, actor))({}), "remind-tomorrow"]);
    }
    const conflict = row.kind === "sync" && !ended && !archived ? plugin.syncApi() : null;
    if (typeof conflict?.renderConflict === "function") {
      // Orbit Sync's conflict card (title, both versions, the resolve actions); Notify adds only the dot and the menu.
      const box = node(main, "div", undefined, "orbit-notify-conflict"); main.insertBefore(box, error);
      try { conflict.renderConflict(box, row.targetId, { compact: true }); }
      catch { box.remove(); }
      if (box.isConnected && box.childElementCount) {
        menu.push(["Archive", "archive", () => this.rowAction(actor, api, error, () => plugin.archiveTodos([row.id], data.todo))({}), "archive"]);
        this.overflow(main, menu, error);
        item.classList.add("is-conflict"); item.tabIndex = -1;
        return { node: item, fill: null };
      }
    }
    // Line 1: the kind chip and the item; the overflow button at the end.
    const top = node(main, "div", undefined, "orbit-notify-card-top"); main.insertBefore(top, error);
    // A review card shows the page's review as it is now (also once its to-do ended), and its round.
    const moved = row.kind === "page" && ended === "review", round = facts.review?.round || row.round || 1;
    const state = row.kind === "page" && (!ended || moved) ? facts.review?.state || (moved ? "" : row.review) || "" : "";
    if (state) reviewUi().stateChip(top, state);
    else { const pill = node(top, "span", row.category === "deadline" && row.due && !ended ? t("Due {date}", { date: dueText(row.due) }) : t(chip), "orbit-ui-chip orbit-notify-kind"); pill.dataset.tone = late ? "red" : tone; }
    const name = plainTitle(facts.item || row.title || t(chip), 120), title = node(top, "span", row.kind === "release" ? t("Update to {item}", { item: name }) : name, "orbit-notify-card-title");
    this.label(item, title);
    // Line 2: who and why, then context (due date, priority, round, state).
    const meta = node(main, "div", undefined, "orbit-ui-meta orbit-notify-meta"); main.insertBefore(meta, error);
    const phrase = node(meta, "span", undefined, "orbit-notify-phrase");
    headline(phrase, moved && REVIEW_NOW[state] ? t(REVIEW_NOW[state], { n: round }) : reminderText(row, NAME, "", facts), displayName(person, data.roster, row.agent === true && !moved), "");
    if (ended && ENDED[ended]) { const pill = node(meta, "span", t(ENDED[ended][0]), "orbit-ui-chip"); pill.dataset.tone = ENDED[ended][1]; }
    // Every round is named, the first one too (Board names only later rounds); a moved card's line already says it.
    if (state && !moved) { const chip$ = node(meta, "span", t("Round {n}", { n: round }), "orbit-ui-chip orbit-review-round"); chip$.dataset.tone = "gray"; }
    this.context(meta, facts.context.filter(part => !(state && part.round)));
    if (snoozed) node(meta, "span", t("Snoozed until {time}", { time: dueText(new Date(receipt.until).toISOString()) }));
    if (archived) this.time(meta, row.archivedAt, "Archived {time}");
    // A task written in a note shows that note; other items already name their page.
    const path = row.kind === "task" && row.sourcePath && !isPersonalTaskPath(row.sourcePath) && !row.sourcePath.startsWith("Agent/") && !inStore(row.sourcePath) ? row.sourcePath : "";
    if (path) this.topic(meta, { kind: "page", path, line: 0, unavailable: !plugin.allowed(path, api) || !this.app.vault.getAbstractFileByPath(path) },
      this.rowAction(actor, api, error, (_control, event) => plugin.openTopic(actor, null, { kind: "page", path, line: 0 }, api, event)));
    const slot = node(main, "div", undefined, "orbit-notify-excerpt-slot"); main.insertBefore(slot, error);
    const bar = node(main, "div", undefined, "orbit-notify-todo-actions"); main.insertBefore(bar, error);
    if (archived) {
      // An acknowledged reminder (an earlier build's "Remove from To-do") is archived by Identity and has no Restore.
      if (!row.acknowledged) textButton(bar, "Restore", () => plugin.restoreTodo(row.id), "mod-quiet").dataset.action = "restore";
    } else if (ended) textButton(bar, "Archive", this.rowAction(actor, api, error, () => plugin.archiveTodos([row.id], data.todo)), "mod-primary").dataset.action = "archive";
    else this.todoActions(bar, row, data, facts, error, menu);
    if (!archived && !ended) menu.push(["Archive", "archive", () => this.rowAction(actor, api, error, () => plugin.archiveTodos([row.id], data.todo))({}), "archive"]);
    if (!bar.childElementCount) bar.remove();
    // The overflow button sits at the card's top end, outside the title line.
    this.overflow(main, menu, error);
    item.classList.add("has-overflow");
    // One click goes to the to-do's place (the navigation matrix) and clears its dot after it got there; the row stays.
    this.clickable(item, this.rowAction(actor, api, error, async (_control, event) => { const result = await plugin.openReminder(actor, row.id, api, row, event); plugin.markTodos([row.id], true, { quiet: true }); return result; }));
    return { node: item, fill: row.kind === "sync" || (row.sender && row.commentId) ? { row, todo: true } : null };
  }
  // A to-do's button as an api.actions(id) entry (before its menu entries), so agents and tests reach it like a click.
  expose(bar, action, label, run) {
    const id = bar.closest?.(".orbit-notify-row")?.dataset.id || "";
    const menus = this.building || (this.menus ||= new Map());
    if (id) menus.set(id, [...(menus.get(id) || []), { action, label, run }]);
  }
  // The overflow button: a menu of [label, icon, run, action] entries. Each menu item carries `data-orbit-action`, and
  // the entries of every shown to-do are kept for api.actions(id) / api.runAction(id, action) (menus need a visible window).
  overflow(parent, entries, error) {
    if (!entries.length) return;
    const id = parent.closest?.(".orbit-notify-row")?.dataset.id || "";
    const safe = run => () => { try { run(); } catch (failure) { error.textContent = t(failure?.message || "Orbit notifications are unavailable."); } };
    const menus = this.building || (this.menus ||= new Map());
    if (id) menus.set(id, [...(menus.get(id) || []), ...entries.map(([label, , run, action]) => ({ action: action || "", label: t(label), run: safe(run) }))]);
    const button = iconButton(parent, "more-horizontal", "More actions", event => {
      const menu = new Menu(), rect = event.currentTarget.getBoundingClientRect();
      for (const [label, icon, run, action] of entries) menu.addItem(entry => { entry.setTitle(t(label)).setIcon(icon).onClick(safe(run)); try { if (action) entry.dom?.setAttribute("data-orbit-action", action); } catch { /* Decoration. */ } });
      menu.showAtPosition({ x: rect.right, y: rect.bottom + 4 });
    }, "mod-small orbit-notify-overflow");
    button.dataset.action = "more"; button.setAttribute("aria-haspopup", "menu");
  }
  // Each to-do offers the actions that complete it, with their linked effect: a review verdict or "revised" (Identity
  // updates the review decision, the page's status and its "Agent 撰写" banner), a task set to done, submitted for
  // acceptance or given a due date, a vote, a reply, a sync conflict resolved, an update installed. Mentions are news,
  // not work: they live in Activity. The completing actions are the card's buttons, side by side; secondary steps go to
  // the overflow menu. Every button is also an api.actions(id) entry. While one runs, the card's other buttons wait;
  // progress shows on the button and errors on the row; an action that finishes the work archives the to-do.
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
      // A label that is the member's own text (a vote option) is shown as written, never translated.
      if (text) { control.textContent = text; control.title = text; }
      this.expose(bar, id, text || t(label), () => run({}));
      return control;
    };
    if (["page-review", "page-rereview", "page-revise"].includes(category)) {
      // The steps the reader may take now (Identity's next): a reviewer's Approve and Request changes side by side, the
      // author's Mark revised. Each updates the review decision, the page's status and its banner through the review
      // service (its permission and state checks), guarded by the state shown here. A step archives the to-do.
      const review = facts.review, steps = Object.keys(REVIEW_ACTIONS).filter(to => review?.next?.includes(to));
      if (!review) error.textContent = t("Update and enable Orbit Identity first.");
      steps.forEach((to, index) => {
        const control = add(REVIEW_ACTIONS[to], reviewUi().REVIEW_STEPS[to].label, () => reviewUi().performStep(this.app, review, to),
          { primary: index === 0 && to !== "pending", button: true, quiet: to === "pending", archive: true });
        control?.classList.toggle("orbit-review-approve", to === "approved");
      });
      // The author (or the member whose agent wrote the page) also opens the page to revise it.
      if (category === "page-revise" || (!steps.length && path)) add("open", "Open document", (_control, event) => plugin.openReminder(actor, row.id, api, row, event), { button: true, primary: !steps.length });
    } else if (category === "document-review") add("open", "Open document", (_control, event) => plugin.openReminder(actor, row.id, api, row, event), { primary: true });
    else if (["assignment", "deadline"].includes(category)) {
      const taskRecord = record(api, "task", row.targetId), sourcePath = row.sourcePath || taskRecord?.source?.path || "";
      if (typeof plugin.boardApi()?.updateTask === "function") {
        // Complete and Submit for acceptance side by side; a task already submitted shows that state and keeps Complete.
        add("complete", "Complete", () => plugin.completeTask(actor, api, row.targetId), { primary: true, archive: true });
        if (taskRecord?.values?.status !== "in-review") add("submit", "Submit for acceptance", () => plugin.submitTask(actor, api, row.targetId), { button: true });
        // The picker commits only an explicit choice; the save is guarded like completion and reports on the row as it is then.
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
      // A plain vote (one choice, no Other) is answered on the card: one button per option casts the ballot through
      // Decisions (its rules and the journal's); the dialog stays in the menu. Other votes open the dialog.
      const decisions = plugin.decisionsApi();
      const decision = record(api, "decision", row.targetId), values = decision?.values, options = Array.isArray(values?.options) ? values.options : [];
      const docPath = values?.document || row.sourcePath || "";
      // A conflicted own ballot is resolved in the dialog (Decisions refuses a ballot over it), so it keeps the dialog.
      const own = record(api, "ballot", `${row.targetId}--${actor}`), clash = Object.keys(own?.conflicts || {}).length > 0;
      const plain = !clash && facts.vote?.phase === "voting" && decision && !decision.archived && values.mode === "single" && !values.allowOther && options.length >= 2 && options.length <= OPTION_MAX
        && options.every(option => typeof option?.id === "string" && option.id && option.id !== "other" && typeof option.label === "string") && typeof decisions?.vote === "function";
      if (plain) {
        const ballot = record(api, "ballot", `${row.targetId}--${actor}`)?.values, mine = ballot && !ballot.withdrawn ? ballot.choices || [] : [];
        for (const option of options) {
          const control = add(`vote:${option.id}`, "", () => plugin.castVote(actor, api, row.targetId, [option.id]), { button: true, archive: true, text: plainTitle(option.label, 40) || option.id });
          // After an edit, the choice cast before it is marked: choosing it again confirms it.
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
    // Ending a vote happens in the dialog: decision-close stays until the vote is closed (opening the dialog is not the end).
    else if (["expired", "decision-close"].includes(category) && !facts.archived) {
      const docPath = record(api, "decision", row.targetId)?.values?.document || row.sourcePath || "";
      if (plugin.decisionsApi()) add("close", "End voting", (_control, event) => plugin.openDecision(row.targetId, { sourcePath: docPath, event }), { primary: true, archive: category === "expired" });
      else if (docPath) add("open", "Open document", (_control, event) => plugin.openPath(docPath, 0, api, event), { primary: true });
    }
    else if (category === "sync-conflict" && typeof plugin.syncApi()?.openConflict === "function") add("resolve", "Resolve", () => plugin.openConflict(row.targetId), { primary: true });
    else if (category === "release-update") {
      // Copying the prompt is the step that leads to the update; the button confirms in place.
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
  // Mention pills for excerpts whose source path Identity does not decorate (decision threads have no page).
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
  // A drawn row's excerpt, once its slot is near the viewport: resolved live (comment text, mentioned line, outcome; the
  // plugin keeps results per file version) and rendered once per row and text. One fill per row at a time.
  fill(item) {
    if (!item.fill || !item.slot?.isConnected || item.filling || !this.data) return;
    const data = this.data, { row, todo } = item.fill;
    item.filling = this.plugin.excerptOf(row, data.api, this.texts, { todo }).then(source => {
      if (!this.alive || !item.slot.isConnected || data.api !== this.shownApi) return;
      // No text right now (a Git checkout can hide the file or the record for a moment): the row keeps the excerpt it
      // shows. Deleted content never gets here; its row is `gone` and is built without an excerpt.
      if (!source?.text) return;
      item.node.dataset.source = source.sourcePath || "";
      return this.mount(item.slot, `${row.id}\u0000${source.sourcePath || ""}\u0000${source.text}\u0000${source.removed || ""}`, source, item.id, data.api);
    }).catch(() => { /* No excerpt: the row keeps its headline and meta line. */ }).finally(() => { item.filling = null; });
  }
  // Rendered Markdown is cached per row and text and moved between rows, so refreshes never re-render math or flicker.
  // Plain text shows at once; at most RENDERS Markdown renders run at the same time (each runs every post-processor).
  mount(slot, key, source, id, api) {
    let entry = this.excerpts.get(key);
    if (!entry) {
      const doc = slot.ownerDocument, box = doc.createElement("div"), body = doc.createElement("div"), more = doc.createElement("button"), component = new Component();
      box.className = "orbit-notify-excerpt orbit-ui-clamp"; body.className = "orbit-ui-markdown markdown-rendered"; box.appendChild(body);
      // An edit that only removed words shows them struck through under the block, as plain text.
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
        // Task checkboxes in an excerpt are pictures of the note, never controls: a click on them opens the row (0.1.0).
        for (const box$ of target.querySelectorAll("input[type=checkbox]")) { box$.disabled = true; box$.tabIndex = -1; }
        body.replaceChildren(...target.childNodes); this.decorate(body, api); this.measure(entry);
      }).catch(() => { /* The plain text stays. */ });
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
  // A row's last excerpt goes into its new slot when the row is built again, so the row has its final height at once.
  cached(slot, id) {
    const entry = this.excerpts.get(this.byRow.get(id));
    if (!entry) return;
    slot.replaceChildren(entry.box, entry.more);
    const row = slot.closest(".orbit-notify-row"); if (row) row.dataset.source = entry.source;
  }
  measure(entry) { if (entry) { this.measuring.add(entry); this.measureFrame?.(); } }
  // Every waiting excerpt in one pass: heights are read first, classes written after.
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
  // One excerpt leaves (its rendered component unloads). Not named `unload`: Obsidian's View.close calls the view's own
  // Component unload, which releases the events registered in onOpen.
  dropExcerpt(key) {
    const entry = this.excerpts.get(key);
    if (!entry) return;
    this.observer?.unobserve(entry.body); this.removeChild(entry.component); entry.box.remove(); entry.more.remove(); this.excerpts.delete(key); this.measuring.delete(entry);
    if (this.byRow.get(entry.id) === key) this.byRow.delete(entry.id);
  }
  // After each render: the excerpts of rows that are no longer drawn unload, and so does an excerpt that a newer text of
  // its row replaced (before 0.1.0 this waited until no render was running, which a busy sync could postpone for long).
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
    this.excerpts.clear(); this.byRow.clear(); this.texts.clear(); this.expanded.clear(); this.viewError = ""; this.viewNote = ""; this.shown = null;
    this.shownApi = null; this.stalled = 0; this.menus = new Map(); this.data = null;
    this.todoViewMemo = null; this.activityUnreadMemo = null; this.groupsMemo = null;
  }
  async onClose() { this.alive = false; this.generation++; clearTimeout(this.timer); clearTimeout(this.retryTimer); this.sleep(); this.measureFrame?.cancel(); this.observer?.disconnect(); this.forget(); this.shell = null; this.contentEl.replaceChildren(); }
}
module.exports = { ReminderView, iconButton, textButton, relativeTime };
