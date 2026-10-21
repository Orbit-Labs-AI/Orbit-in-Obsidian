"use strict";
const { Plugin, ItemView, PluginSettingTab, Setting, Notice, Menu, Component, MarkdownRenderer, Keymap, Platform, setIcon, parseYaml } = require("obsidian");
const { createNotifier } = require("../../orbit-collab-core/native-notification");
const { NotificationDelivery, initialState, validRows, displayName, activityText, reminderText, plainText, plainTitle, rowId } = require("../../orbit-collab-core/notifications");
const { archivedPath, protectedPath, safePath, mentionSpans } = require("../../orbit-collab-core/markdown");
const { ROOT } = require("../../orbit-collab-core/core");
const { isPersonalTaskPath } = require("../../orbit-collab-core/personal-tasks");
const { t, language, configureI18n } = require("../../orbit-collab-core/i18n");
const { ActivityFeed } = require("./feed");
const VIEW = "orbit-notify-inbox", PAGE = 200, DEVICE = "orbit-notify-device", HOUR = 3600000, DAY = 86400000, NAME = "\u0001";
const PERMISSION = { granted: "System notifications: allowed", denied: "System notifications: blocked. Allow Obsidian in your system notification settings.",
  default: "System notifications: not enabled yet", unsupported: "System notifications are unavailable on this device." };
const KIND_SETTINGS = [
  ["mention", "Mentions and assignments", "Someone mentions you or @all, asks for your decision, or assigns a page to you."],
  ["comment", "Comments", "Comments on your text, pages, tasks or decisions, replies to you, and replies in threads you joined."],
  ["edit", "Edits", "Another member edits text you wrote or a page you own."],
  ["decision", "Decision results", "A decision you could vote on has an outcome."],
  ["review", "Agent pages waiting for review", "A page written by an agent names you in orbit_reviewers."],
  ["agent", "Agent notices", "Your own agent session finished a task and asks you to review it."],
];
const REVIEW_FIELDS = ["operation", "summary", "paths", "decisions", "tasks", "key"];
// macOS and Windows decide whether banners appear at all; these open their notification settings (never a shell command).
const SETTINGS_URL = { mac: "x-apple.systempreferences:com.apple.Notifications-Settings.extension", windows: "ms-settings:notifications" };
const NEEDS = { mac: "System banners need macOS to allow Obsidian to send notifications.", windows: "System banners need Windows to allow Obsidian to send notifications.",
  other: "System banners need your system to allow Obsidian to send notifications." };
const STEPS = { mac: "Open System Settings → Notifications → Obsidian, turn on Allow notifications and choose the Banners style.",
  windows: "Open Settings → System → Notifications and turn on notifications for Obsidian.", other: "Allow Obsidian in your system notification settings." };
const QUIET_HOURS = { mac: "Focus modes hide banners while they are on.", windows: "Do not disturb hides banners while it is on.", other: "" };
const BANNER_STATUS = { confirmed: ["bell", "Banners confirmed", "ok"], untested: ["bell", "Banners not tested yet", "warning"], pending: ["bell", "Banner test sent", "warning"],
  missed: ["bell-off", "Banners not appearing", "warning"], off: ["bell-off", "Banners off", ""],
  default: ["bell-off", "System notifications off", "warning"], denied: ["bell-off", "System notifications blocked", "warning"],
  unsupported: ["bell-off", "No system notifications on this device", ""], unavailable: ["bell-off", "Banners unavailable", "warning"] };
const FEED_STATUS = { idle: ["Checking Git activity…", ""], ok: ["Git activity up to date", "ok"], unavailable: ["Git activity unavailable", "warning"] };
// Inbox headlines name the page when it is known; banners keep the shorter sentences of notifications.js.
const HEADLINES = {
  mention: "{name} mentioned you in {title}", "mention-all": "{name} mentioned everyone in {title}", "decision-request": "{name} asked for your decision in {title}",
  "assigned-page": "{name} assigned {title} to you", "edited-your-text": "{name} edited your text in {title}", "edited-your-page": "{name} edited your page {title}",
  "commented-your-text": "{name} commented on your text in {title}", "comment-your-text": "{name} commented on your text in {title}",
  "commented-your-document": "{name} commented on your page {title}", "comment-your-page": "{name} commented on your page {title}",
};
// To-do rows: a highlighter chip per category, and an order that puts deadlines and reviews first.
const TODO = { expired: ["Decision", "red", 0], deadline: ["Task", "orange", 1], "page-review": ["Review", "green", 2], "document-review": ["Review", "green", 2],
  vote: ["Decision", "purple", 3], "decision-request-candidate": ["Request", "orange", 4], "comment-mention": ["Mention", "cyan", 5], "mention-candidate": ["Mention", "cyan", 5],
  draft: ["Decision", "purple", 6], assignment: ["Task", "blue", 7] };
const KIND_ICONS = { task: "list-todo", decision: "vote", page: "file-text", document: "message-square", notice: "triangle-alert", agent: "bot" };
const INTERACTIVE = "a, button, input, textarea, select, .orbit-mention, .orbit-person, [contenteditable]";
function node(parent, tag, text, className = "") {
  const element = parent.ownerDocument.createElement(tag); element.className = className;
  if (text !== undefined) element.textContent = text; parent.appendChild(element); return element;
}
function glyph(parent, name, className = "orbit-notify-glyph") {
  const element = node(parent, "span", undefined, className); element.setAttribute("aria-hidden", "true");
  try { setIcon(element, name); } catch { /* Icons are decoration. */ }
  return element;
}
// Quiet icon-only buttons: the label is the aria-label, which Obsidian also shows as the tooltip.
function iconButton(parent, name, label, onClick, className = "") {
  const element = node(parent, "button", undefined, `orbit-ui-icon-btn ${className}`.trim()); element.type = "button"; element.setAttribute("aria-label", t(label));
  try { setIcon(element, name); } catch { element.textContent = t(label); }
  element.addEventListener("click", event => { event.stopPropagation(); onClick(event); }); return element;
}
function textButton(parent, label, onClick, className = "") {
  const element = node(parent, "button", t(label), `orbit-ui-btn mod-small ${className}`.trim()); element.type = "button";
  element.addEventListener("click", event => { event.stopPropagation(); onClick(event); }); return element;
}
const memberList = api => { try { return api?.getMembers?.() || []; } catch { return []; } };
const basename = path => path.split("/").at(-1).replace(/\.md$/i, "");
const platform = () => (Platform?.isMacOS ? "mac" : Platform?.isWin ? "windows" : "other");
const record = (api, kind, id) => { try { return id ? api?.get?.(kind, id) || null : null; } catch { return null; } };
// Orbit markers stay out of excerpts: ^orbit-… block anchors and the orbit-id / orbit-status comments.
const cleanLine = text => String(text || "").replace(/<!--\s*orbit-[\s\S]*?-->/g, " ").replace(/\s\^orbit-[A-Za-z0-9-]+\s*$/, "").trimEnd();
function relativeTime(at, now = Date.now()) {
  const seconds = Math.round((at - now) / 1000), size = Math.abs(seconds);
  if (size < 45) return t("Just now");
  const [unit, span] = [["year", 31536000], ["month", 2592000], ["week", 604800], ["day", 86400], ["hour", 3600]].find(([, span]) => size >= span) || ["minute", 60];
  try { return new Intl.RelativeTimeFormat(language(), { numeric: "auto" }).format(Math.round(seconds / span), unit); }
  catch { return new Date(at).toLocaleString(language()); }
}
function dayGroup(at, now = Date.now()) {
  const today = new Date(now); today.setHours(0, 0, 0, 0);
  const yesterday = new Date(today); yesterday.setDate(yesterday.getDate() - 1);
  return at >= today.getTime() ? "Today" : at >= yesterday.getTime() ? "Yesterday" : "Earlier";
}
function dueText(value) {
  const date = /^\d{4}-\d\d-\d\d$/.test(value) ? new Date(`${value}T00:00:00`) : new Date(value);
  if (!value || Number.isNaN(date.getTime())) return value || "";
  try { return new Intl.DateTimeFormat(language(), value.length > 10 ? { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" } : { month: "short", day: "numeric" }).format(date); }
  catch { return value; }
}
function todoKind(row) {
  if (Object.hasOwn(TODO, row.category)) return TODO[row.category];
  return row.kind === "decision" ? TODO.vote : row.kind === "page" ? TODO["page-review"] : row.kind === "document" ? TODO["comment-mention"] : TODO.assignment;
}
const overdue = row => row.reason === "Overdue" || row.category === "expired";
// A headline with the actor's name in bold: the template is translated with a marker in place of the name.
function headline(parent, text, name) {
  text.split(NAME).forEach((part, index) => {
    if (index) node(parent, "strong", name, "orbit-notify-actor");
    if (part) parent.appendChild(parent.ownerDocument.createTextNode(part));
  });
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
    this.excerpts = new Map(); this.bodies = new WeakMap(); this.texts = new Map(); this.expanded = new Set(); this.limits = { activity: PAGE, todo: PAGE };
  }
  getViewType() { return VIEW; }
  getDisplayText() { return t("Orbit notifications"); }
  getIcon() { return "bell"; }
  async onOpen() {
    this.alive = true; this.contentEl.classList.add("orbit-notify-inbox");
    // Clamps are measured from the rendered height, again whenever wrapping or math changes it.
    if (typeof ResizeObserver === "function") this.observer = new ResizeObserver(entries => { for (const entry of entries) this.measure(this.bodies.get(entry.target)); });
    for (const name of ["orbit-collab:changed", "orbit-workspace:changed", "orbit-identity:changed", "orbit-comments:changed", "orbit-notify:changed"]) this.registerEvent(this.app.workspace.on(name, () => this.queue()));
    await this.render();
  }
  queue() { if (!this.alive) return; clearTimeout(this.timer); this.timer = setTimeout(() => { void this.render(); }, 60); }
  async render() {
    const generation = ++this.generation;
    // Do not leave the previous identity's rows visible during an async refresh.
    let liveActor = null, healthy = false;
    try { const live = this.plugin.provider(); liveActor = live?.getActor(); healthy = this.plugin.current(liveActor, live); } catch { /* Unloading provider. */ }
    if (!healthy || liveActor !== this.actor) { this.contentEl.replaceChildren(); this.shell = null; this.forget(); }
    let rows = [], error = "", actor, api;
    try { ({ rows, actor, api } = await this.plugin.snapshot()); }
    catch { error = "Enable matching Orbit Identity and resolve its diagnostics to read notifications."; }
    if (!this.alive || generation !== this.generation) return;
    this.actor = actor;
    const shell = this.shell?.list.isConnected ? this.shell : (this.shell = this.build()), plugin = this.plugin;
    const activity = error ? [] : (plugin.delivery?.inbox(actor) || []).sort((a, b) => b.at - a.at);
    const todo = error ? [] : rows.filter(row => !row.acknowledged).sort((a, b) => Number(overdue(b)) - Number(overdue(a)) || todoKind(a)[2] - todoKind(b)[2]
      || String(a.due || "9").localeCompare(String(b.due || "9")) || String(a.title).localeCompare(String(b.title)));
    const data = { actor, api, error, activity, todo, unread: activity.filter(row => !row.read).length, roster: memberList(api), failed: error ? 0 : plugin.failures(actor), generation };
    this.renderHeader(shell, data); this.renderStatus(shell, data); this.renderList(shell, data);
  }
  build() {
    const root = this.contentEl; root.replaceChildren();
    const header = node(root, "div", undefined, "orbit-notify-header"), bar = node(header, "div", undefined, "orbit-notify-titlebar");
    const title = node(bar, "h2", undefined, "orbit-notify-title"); node(title, "span", t("Notifications"));
    const count = node(title, "span", "", "orbit-ui-count mod-accent");
    node(bar, "span", undefined, "orbit-ui-spacer");
    const readAll = iconButton(bar, "check-check", "Mark all as read", event => this.act(event.currentTarget, () => this.plugin.markAllRead()));
    const refresh = iconButton(bar, "refresh-cw", "Refresh", event => this.act(event.currentTarget, () => this.plugin.refresh({ force: true })), "orbit-notify-refresh");
    iconButton(bar, "settings", "Notification settings", event => this.act(event.currentTarget, () => this.plugin.openSettings()));
    const strip = node(header, "div", undefined, "orbit-ui-segmented orbit-notify-tabs"); strip.setAttribute("role", "tablist");
    const tab = (id, label) => {
      const element = node(strip, "button"); element.type = "button"; element.dataset.tab = id; element.id = `${this.uid}-tab-${id}`;
      element.setAttribute("role", "tab"); element.setAttribute("aria-controls", `${this.uid}-list`);
      node(element, "span", t(label)); const badge = node(element, "span", "", "orbit-ui-count");
      element.addEventListener("click", () => this.select(id)); return { element, badge };
    };
    const tabs = { activity: tab("activity", "Activity"), todo: tab("todo", "To-do") };
    strip.addEventListener("keydown", event => {
      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
      event.preventDefault(); const next = this.plugin.device.tab === "todo" ? "activity" : "todo";
      this.select(next); tabs[next].element.focus();
    });
    const status = node(header, "div", undefined, "orbit-notify-status"), attention = node(header, "div", undefined, "orbit-notify-attention");
    const list = node(root, "div", undefined, "orbit-notify-list"); list.id = `${this.uid}-list`; list.setAttribute("role", "tabpanel");
    this.wire(list);
    return { count, readAll, refresh, tabs, status, attention, list };
  }
  // Links inside rendered excerpts open in the workspace (with hover previews); arrow keys move between rows.
  wire(list) {
    const source = target => target.closest?.(".orbit-notify-row")?.dataset.source || "";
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
      const rows = [...list.querySelectorAll(".orbit-notify-row")], index = rows.indexOf(row);
      const next = event.key === "Home" ? rows[0] : event.key === "End" ? rows.at(-1) : rows[index + (event.key === "ArrowDown" ? 1 : -1)];
      if (next) { event.preventDefault(); next.focus(); }
    });
  }
  select(id) {
    if (this.plugin.device.tab === id) return;
    this.plugin.saveDevice({ tab: id }); void this.render();
  }
  renderHeader(shell, data) {
    shell.count.textContent = data.unread ? String(data.unread) : ""; shell.count.hidden = !data.unread;
    shell.count.setAttribute("aria-label", t("{count} unread", { count: data.unread }));
    shell.readAll.disabled = !data.unread;
    const current = this.plugin.device.tab;
    for (const [id, { element, badge }] of Object.entries(shell.tabs)) {
      const selected = id === current, count = id === "todo" ? data.todo.length : data.unread;
      element.classList.toggle("is-active", selected); element.setAttribute("aria-selected", String(selected)); element.tabIndex = selected ? 0 : -1;
      badge.textContent = count ? String(count) : ""; badge.hidden = !count;
    }
    shell.list.setAttribute("aria-labelledby", `${this.uid}-tab-${current}`);
  }
  // One muted line for the banner and Git states; a kit banner only when something needs attention.
  renderStatus(shell, data) {
    const { status, attention } = shell, plugin = this.plugin; status.replaceChildren(); attention.replaceChildren();
    const item = (icon, text, tone, title = "") => {
      const element = node(status, "span", undefined, `orbit-notify-status-item${tone ? ` is-${tone}` : ""}`); glyph(element, icon, "");
      node(element, "span", t(text)); if (title) element.title = title;
    };
    const state = plugin.bannerState(), [icon, text, tone] = BANNER_STATUS[state] || BANNER_STATUS.unavailable;
    item(icon, text, tone);
    const feed = FEED_STATUS[plugin.feed?.status?.state] || FEED_STATUS.idle;
    item("git-branch", feed[0], feed[1], plugin.feedDetails());
    for (const notice of this.notices(data, state)) banner(attention, notice.tone, notice.lines, notice.actions || [], notice.dismiss || null);
  }
  notices(data, state) {
    const plugin = this.plugin, os = platform(), list = [];
    const action = (label, task, primary = false) => [label, event => this.act(event.currentTarget, task), primary];
    const settings = (primary = false) => (SETTINGS_URL[os] ? [action("Open System Settings", () => plugin.openSystemSettings(), primary)] : []);
    if (data.error) return [{ tone: "error", lines: [t(data.error)] }];
    if (this.viewError) list.push({ tone: "error", lines: [t(this.viewError)], dismiss: () => { this.viewError = ""; this.queue(); } });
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
  // Header and banner actions: busy while running, errors in the view's own status area (never a corner toast).
  act(control, task) {
    if (control) { control.disabled = true; control.setAttribute("aria-busy", "true"); control.classList.add("is-busy"); }
    this.viewError = "";
    void (async () => {
      try { await task(); }
      catch (error) { if (this.alive) this.viewError = error?.message || "Orbit notifications are unavailable."; }
      finally {
        if (control) { control.disabled = false; control.removeAttribute("aria-busy"); control.classList.remove("is-busy"); }
        this.queue();
      }
    })();
  }
  // Row actions recheck the identity and report failures inline, next to the row.
  rowAction(actor, api, error, callback) {
    return event => {
      const control = event?.currentTarget; if (control) { control.setAttribute("aria-busy", "true"); if ("disabled" in control) control.disabled = true; }
      error.textContent = "";
      void (async () => {
        try {
          if (!this.plugin.current(actor, api)) throw new Error("Identity changed. Refresh before acting on notifications.");
          await callback(); this.plugin.changed();
        } catch (failure) { if (this.alive) error.textContent = t(failure?.message || "Orbit notifications are unavailable."); }
        finally { if (control) { control.removeAttribute("aria-busy"); if ("disabled" in control) control.disabled = false; } }
      })();
    };
  }
  renderList(shell, data) {
    const list = shell.list, doc = list.ownerDocument, active = doc.activeElement;
    const focus = list.contains(active) ? { id: active.closest?.(".orbit-notify-row")?.dataset.id, action: active.dataset?.action || "" } : null;
    const fragment = doc.createDocumentFragment(), fills = [];
    if (data.error) node(fragment, "div", t("Notifications appear here once Orbit Identity is ready."), "orbit-ui-empty");
    else if (this.plugin.device.tab === "todo") this.renderTodo(fragment, data, fills);
    else this.renderActivity(fragment, data, fills);
    list.replaceChildren(fragment);
    if (focus?.id) {
      const row = [...list.querySelectorAll(".orbit-notify-row")].find(item => item.dataset.id === focus.id);
      (row && (focus.action ? row.querySelector(`[data-action="${focus.action}"]`) : row) || row)?.focus({ preventScroll: true });
    }
    // Excerpts of this render are kept; the rest unload once every excerpt of this render has settled.
    void Promise.allSettled(fills).then(() => { if (data.generation === this.generation) this.sweep(data.generation); });
  }
  empty(parent, icon, text) { const box = node(parent, "div", undefined, "orbit-ui-empty orbit-notify-empty"); glyph(box, icon, ""); node(box, "p", t(text)); }
  more(parent, hidden, key) {
    if (hidden <= 0) return;
    const footer = node(parent, "div", undefined, "orbit-notify-footer");
    textButton(footer, "Show {count} older", () => { this.limits[key] += PAGE; void this.render(); }, "mod-quiet").textContent = t("Show {count} older", { count: hidden });
  }
  renderActivity(parent, data, fills) {
    if (!data.activity.length) return this.empty(parent, "bell", "No new activity: mentions, replies and edits to your text appear here.");
    const shown = data.activity.slice(0, this.limits.activity), counts = new Map();
    for (const row of shown) counts.set(dayGroup(row.at), (counts.get(dayGroup(row.at)) || 0) + 1);
    let rows = null, current = "";
    for (const row of shown) {
      const group = dayGroup(row.at);
      if (group !== current) { current = group; rows = this.group(parent, group, counts.get(group)); }
      this.activityRow(rows, row, data, fills);
    }
    this.more(parent, data.activity.length - shown.length, "activity");
  }
  group(parent, label, count) {
    const section = node(parent, "section", undefined, "orbit-notify-group"), header = node(section, "h3", undefined, "orbit-notify-group-header");
    header.id = `${this.uid}-day-${label}`; node(header, "span", t(label)); node(header, "span", String(count), "orbit-ui-count");
    const rows = node(section, "div", undefined, "orbit-notify-rows"); rows.setAttribute("role", "list"); rows.setAttribute("aria-labelledby", header.id);
    return rows;
  }
  row(parent, id, className) {
    const item = node(parent, "div", undefined, `orbit-notify-row ${className}`.trim()); item.dataset.id = id; item.tabIndex = 0; item.setAttribute("role", "listitem");
    return { item, lead: node(item, "div", undefined, "orbit-notify-lead"), main: node(item, "div", undefined, "orbit-notify-main") };
  }
  // Rows are named by their headline; aria-labelledby, because Obsidian shows every aria-label as a hover tooltip.
  label(item, line) { line.id = `${this.uid}-${item.dataset.id.slice(0, 16)}`; item.setAttribute("aria-labelledby", line.id); }
  // Body click opens; clicks on links, pills, buttons and selected text keep their own meaning.
  clickable(item, open) {
    item.addEventListener("click", event => {
      const hit = event.target.closest?.(INTERACTIVE);
      if ((hit && hit !== item && item.contains(hit)) || String(item.ownerDocument.getSelection?.() || "").trim()) return;
      open({ currentTarget: item });
    });
    item.addEventListener("keydown", event => { if (event.key === "Enter" && event.target === item) { event.preventDefault(); open({ currentTarget: item }); } });
  }
  avatar(lead, login, api, icon) {
    if (login && typeof api?.renderPerson === "function") { try { api.renderPerson(lead, login); return; } catch { /* Falls back to the icon. */ } }
    glyph(lead, icon || "user");
  }
  activityRow(parent, row, data, fills) {
    const { actor, api } = data, plugin = this.plugin, target = this.target(row, api);
    const { item, lead, main } = this.row(parent, row.id, `${row.read ? "" : "is-unread"}${target.gone ? " is-gone" : ""}`);
    if (!row.read) { const dot = node(lead, "span", undefined, "orbit-ui-dot orbit-notify-dot"); dot.setAttribute("aria-label", t("Unread")); dot.setAttribute("role", "img"); }
    if (row.kind === "notice") glyph(lead, KIND_ICONS.notice); else this.avatar(lead, row.sender, api, KIND_ICONS[target.kind]);
    // Actions float at the end of the headline's first line, so only that line makes room for them.
    const head = node(main, "div", undefined, "orbit-notify-headline"), actions = node(head, "div", undefined, "orbit-notify-actions"), line = node(head, "span");
    const name = displayName(row.sender, data.roster, row.agent === true && row.kind !== "agent");
    if (row.kind === "notice") line.textContent = activityText(row, "");
    else headline(line, target.title && !target.unavailable && Object.hasOwn(HEADLINES, row.reason) ? t(HEADLINES[row.reason], { name: NAME, title: plainTitle(target.title, 80) })
      : row.kind === "decision" && row.sender ? t("{name} announced a decision outcome", { name: NAME }) : activityText(row, NAME), name);
    this.label(item, line);
    const slot = node(main, "div", undefined, "orbit-notify-excerpt-slot"), meta = node(main, "div", undefined, "orbit-ui-meta orbit-notify-meta");
    const error = node(main, "p", undefined, "orbit-notify-row-error"); error.setAttribute("role", "alert");
    this.topic(meta, target, this.rowAction(actor, api, error, () => plugin.openTopic(actor, row.id, target, api)));
    const time = node(meta, "span", relativeTime(row.at)); time.title = new Date(row.at).toLocaleString(language());
    if (row.count > 1 && row.kind !== "summary") node(meta, "span", t("+{count} more", { count: row.count - 1 }));
    if (target.gone) node(meta, "span", t("Content deleted"), "orbit-notify-gone");
    if (row.delivery === "failed") node(meta, "span", t("Banner not delivered"), "orbit-notify-warning");
    const toggle = iconButton(actions, "circle-dot", row.read ? "Mark as unread" : "Mark as read", this.rowAction(actor, api, error, () => (row.read ? plugin.delivery.markUnread(actor, [row.id], api) : plugin.delivery.markRead(actor, [row.id], api))), "mod-small");
    toggle.dataset.action = "read"; toggle.setAttribute("aria-pressed", String(!row.read));
    this.clickable(item, this.rowAction(actor, api, error, () => (plugin.openable(row) && !target.gone ? plugin.openActivity(actor, row.id, api) : plugin.delivery.markRead(actor, [row.id], api))));
    if (!target.gone) fills.push(this.fill(slot, row, data));
  }
  // What a row points at, live from the vault and records. gone: its comment or decision was deleted.
  target(row, api) {
    const plugin = this.plugin;
    const page = (path, line = 0) => ({ kind: "page", path, line, title: path ? basename(path) : "", unavailable: !path || !plugin.allowed(path, api) || !plugin.app.vault.getAbstractFileByPath(path) });
    const task = id => { const found = record(api, "task", id); return { kind: "task", id, title: found?.values?.title || "", path: found?.source?.path || "", unavailable: !found }; };
    const decision = id => { const found = record(api, "decision", id); return { kind: "decision", id, title: found?.values?.title || "", unavailable: !found }; };
    if (row.kind === "notice") return { kind: "none" };
    if (row.kind === "agent") return row.paths?.length ? page(row.paths[0]) : row.decisions?.length ? decision(row.decisions[0]) : row.tasks?.length ? task(row.tasks[0]) : { kind: "none" };
    if (row.kind === "decision") { const found = decision(row.decisionId || row.topicId); return { ...found, gone: found.unavailable && plugin.deleted(row.eventId) }; }
    if (row.kind === "comment") {
      const comment = record(api, "comment", row.commentId), gone = comment ? comment.values?.deleted === true : plugin.deleted(row.eventId);
      const topic = row.topicKind === "task" ? task(row.topicId) : row.topicKind === "decision" ? decision(row.topicId) : page(plugin.topicPath(row, api), row.line);
      return { ...topic, gone };
    }
    return page(row.path, row.line);
  }
  // The meta line's first item: the page as a folder breadcrumb, or the task or decision title. It opens that target.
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
  renderTodo(parent, data, fills) {
    if (!data.todo.length) return this.empty(parent, "circle-check", "Nothing to do: tasks assigned to you, votes and pages to review appear here.");
    const shown = data.todo.slice(0, this.limits.todo), rows = node(parent, "div", undefined, "orbit-notify-rows orbit-notify-todo"); rows.setAttribute("role", "list");
    for (const row of shown) this.todoRow(rows, row, data, fills);
    this.more(parent, data.todo.length - shown.length, "todo");
  }
  todoRow(parent, row, data, fills) {
    const { actor, api } = data, plugin = this.plugin, [chip, tone] = todoKind(row), late = overdue(row);
    const receipt = plugin.delivery?.receipt(actor, row.id), snoozed = receipt?.status === "snoozed" && receipt.until > Date.now();
    const mention = Boolean(row.sender && row.commentId);
    const { item, lead, main } = this.row(parent, row.id, `is-todo${snoozed ? " is-snoozed" : ""}`);
    if (mention) this.avatar(lead, row.sender, api, KIND_ICONS[row.kind]); else glyph(lead, KIND_ICONS[row.kind] || "list-todo");
    const head = node(main, "div", undefined, "orbit-notify-headline"), actions = node(head, "div", undefined, "orbit-notify-actions"), line = node(head, "div");
    // A mention or request candidate shows its original line, so the pill and formatting read as written.
    const candidate = ["mention-candidate", "decision-request-candidate"].includes(row.category) ? cleanLine(record(api, "task", row.targetId)?.source?.text).replace(/^\s*(?:[-*+]|\d+[.)])\s+(?:\[.\]\s+)?/, "") : "";
    const title = candidate.trim() || row.title;
    if (mention) headline(line, reminderText(row, NAME), displayName(row.sender, data.roster));
    else { head.classList.add("is-title"); fills.push(this.mount(line, `title\u0000${row.id}\u0000${title}`, { text: title, sourcePath: row.sourcePath || "" }, row.id, api, false)); }
    this.label(item, line);
    const slot = node(main, "div", undefined, "orbit-notify-excerpt-slot"), meta = node(main, "div", undefined, "orbit-ui-meta orbit-notify-meta");
    const error = node(main, "p", undefined, "orbit-notify-row-error"); error.setAttribute("role", "alert");
    const pill = node(meta, "span", t(chip), "orbit-ui-chip"); pill.dataset.tone = late ? "red" : row.reason === "Due soon" ? "orange" : tone;
    // The chip already says "mention"; a comment mention's due date belongs to its task, not to the mention.
    if (!mention && row.category !== "mention-candidate") node(meta, "span", t(row.reason), `orbit-notify-fluid${late ? " orbit-notify-late" : ""}`);
    if (row.due && !mention) node(meta, "span", t("Due {date}", { date: dueText(row.due) }), late ? "orbit-notify-late" : "");
    if (snoozed) node(meta, "span", t("Snoozed until {time}", { time: dueText(new Date(receipt.until).toISOString()) }));
    const target = mention ? { kind: row.kind === "decision" ? "decision" : row.kind === "document" ? "page" : "task", id: row.targetId, title: row.title,
      path: row.kind === "document" ? plugin.topicPath({ topicId: row.targetId, path: row.sourcePath }, api) : "" }
      : row.sourcePath && row.kind !== "decision" && !isPersonalTaskPath(row.sourcePath) && !row.sourcePath.startsWith("Agent/") ? { kind: "page", path: row.sourcePath, line: 0 } : null;
    if (target?.kind === "page" && !target.path) target.unavailable = true;
    // The page or topic joins a meta line that holds only the chip; otherwise it gets its own line.
    if (target) this.topic(meta.childElementCount > 1 ? node(main, "div", undefined, "orbit-ui-meta orbit-notify-meta") : meta, target, this.rowAction(actor, api, error, () => plugin.openTopic(actor, null, target, api)));
    main.appendChild(error);
    const later = iconButton(actions, "alarm-clock", "Remind me later", event => {
      const menu = new Menu(), rect = event.currentTarget.getBoundingClientRect();
      for (const [label, milliseconds] of [["Remind in 1 hour", HOUR], ["Remind tomorrow", DAY]]) menu.addItem(entry => entry.setTitle(t(label)).setIcon("alarm-clock").onClick(() => this.rowAction(actor, api, error, () => plugin.snooze(row.id, milliseconds, actor))({})));
      menu.showAtPosition({ x: rect.left, y: rect.bottom + 4 });
    }, "mod-small");
    later.dataset.action = "later"; later.setAttribute("aria-haspopup", "menu");
    iconButton(actions, "check", "Remove from To-do", this.rowAction(actor, api, error, () => api.request({ operation: "reminders.ack", id: row.id })), "mod-small").dataset.action = "done";
    this.clickable(item, this.rowAction(actor, api, error, () => plugin.openReminder(actor, row.id, api)));
    if (mention) fills.push(this.fill(slot, row, data, true));
  }
  // The excerpt resolves live (comment text, mentioned line, outcome) and renders once per row and text.
  fill(slot, row, data, todo = false) {
    const generation = this.generation;
    return this.plugin.excerptOf(row, data.api, this.texts, { todo }).then(source => {
      if (!source?.text || generation !== this.generation || !slot.isConnected) return;
      const row$ = slot.closest(".orbit-notify-row"); if (row$) row$.dataset.source = source.sourcePath || "";
      return this.mount(slot, `${row.id}\u0000${source.sourcePath || ""}\u0000${source.text}`, source, row.id, data.api, true);
    }).catch(() => { /* No excerpt: the row keeps its headline and meta line. */ });
  }
  // Rendered Markdown is cached per row and text and moved between renders, so refreshes never re-render math or flicker.
  mount(slot, key, source, id, api, clamp) {
    let entry = this.excerpts.get(key);
    if (!entry) {
      const doc = slot.ownerDocument, box = doc.createElement("div"), body = doc.createElement("div"), more = doc.createElement("button"), component = new Component();
      box.className = clamp ? "orbit-notify-excerpt orbit-ui-clamp" : "orbit-notify-rich-title"; body.className = "orbit-ui-markdown markdown-rendered"; box.appendChild(body);
      // Plain text shows at once; the rendered Markdown replaces it when ready.
      body.textContent = plainText(source.text, 4000);
      more.type = "button"; more.className = "orbit-ui-more"; more.hidden = true;
      entry = { key, id, box, body, more, component, clamp, used: 0, collapsed: 0 };
      more.addEventListener("click", event => { event.stopPropagation(); if (this.expanded.has(id)) this.expanded.delete(id); else this.expanded.add(id); this.measure(entry); });
      this.excerpts.set(key, entry); this.addChild(component); this.bodies.set(body, entry); this.observer?.observe(body);
      const target = doc.createElement("div");
      entry.ready = Promise.resolve(MarkdownRenderer.render(this.app, source.text, target, source.sourcePath || "", component)).then(() => {
        if (!this.excerpts.has(key)) return;
        body.replaceChildren(...target.childNodes); this.decorate(body, api); this.measure(entry);
      }).catch(() => { /* The plain text stays. */ });
    }
    entry.used = this.generation;
    if (clamp) slot.replaceChildren(entry.box, entry.more); else slot.replaceChildren(entry.box);
    this.measure(entry);
    return entry.ready;
  }
  measure(entry) {
    if (!entry?.clamp || !entry.box.isConnected) return;
    const { box, body, more } = entry, expanded = this.expanded.has(entry.id);
    if (expanded && !entry.collapsed) { box.classList.remove("is-expanded"); entry.collapsed = box.clientHeight; }
    box.classList.toggle("is-expanded", expanded);
    if (!expanded) entry.collapsed = box.clientHeight;
    const overflow = body.offsetHeight > entry.collapsed + 2;
    box.classList.toggle("is-clamped", overflow && !expanded);
    more.hidden = !overflow; more.textContent = t(expanded ? "Show less" : "Show more"); more.setAttribute("aria-expanded", String(expanded));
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
  sweep(generation) {
    for (const [key, entry] of this.excerpts) {
      if (entry.used === generation) continue;
      this.observer?.unobserve(entry.body); this.removeChild(entry.component); entry.box.remove(); entry.more.remove(); this.excerpts.delete(key);
    }
  }
  forget() {
    for (const entry of this.excerpts.values()) { this.observer?.unobserve(entry.body); this.removeChild(entry.component); }
    this.excerpts.clear(); this.texts.clear(); this.expanded.clear(); this.limits = { activity: PAGE, todo: PAGE }; this.viewError = "";
  }
  async onClose() { this.alive = false; this.generation++; clearTimeout(this.timer); this.observer?.disconnect(); this.forget(); this.shell = null; this.contentEl.replaceChildren(); }
}
class NotifySettings extends PluginSettingTab {
  constructor(app, plugin) { super(app, plugin); this.plugin = plugin; }
  // Settings errors show at the top of the tab, next to the controls that caused them.
  run(action) {
    this.errorEl.textContent = "";
    void (async () => { try { await action(); } catch (error) { this.errorEl.textContent = t(error?.message || "Orbit notifications are unavailable."); } })();
  }
  display() {
    const container = this.containerEl, plugin = this.plugin; container.replaceChildren(); container.classList.add("orbit-notify-settings");
    this.errorEl = node(container, "p", "", "orbit-notify-settings-error"); this.errorEl.setAttribute("role", "alert");
    if (!plugin.delivery) { this.errorEl.textContent = t(plugin.lastError || "Notification state is unavailable. Preserve local data and review it before restarting."); return; }
    const state = plugin.delivery.state, save = patch => this.run(async () => { await plugin.delivery.settings(patch); await plugin.refresh(); });
    const toggle = (name, description, value, onChange) => new Setting(container).setName(t(name)).setDesc(t(description)).addToggle(control => control.setValue(value).onChange(onChange));
    new Setting(container).setName(t("System banners")).setHeading();
    toggle("Show system banners", "On by default. Banners appear in the system notification center. When off, notifications still arrive here; new ones raise one banner when you turn this on again.", state.enabled, value => save({ enabled: value }));
    this.check = new Setting(container).setName(t("Banner test")); this.renderCheck();
    const permission = plugin.permissionState(), access = new Setting(container).setName(t("System notification permission")).setDesc(t(PERMISSION[permission]));
    if (permission === "default") access.addButton(control => control.setButtonText(t("Enable system notifications")).onClick(() => this.run(async () => { await plugin.permission(); this.display(); })));
    toggle("Show previews in banners", "Off by default. Adds the page or topic title and the start of the text, as plain text. Previews can appear on the lock screen.", state.previews, value => save({ previews: value }));
    new Setting(container).setName(t("Notify me about")).setHeading();
    for (const [kind, name, description] of KIND_SETTINGS) toggle(name, description, state.kinds[kind], value => save({ kinds: { [kind]: value } }));
    new Setting(container).setName(t("Grouping")).setHeading();
    new Setting(container).setName(t("Fold window (minutes)")).setDesc(t("Further updates from the same person on the same page within this window join the earlier notification instead of raising a new banner. Comment threads fold for five minutes."))
      .addSlider(slider => slider.setLimits(5, 240, 5).setValue(state.foldMinutes).setDynamicTooltip().onChange(value => { clearTimeout(this.foldTimer); this.foldTimer = setTimeout(() => save({ foldMinutes: value }), 400); }));
    new Setting(container).setName(t("Git activity")).setHeading();
    new Setting(container).setName(t((FEED_STATUS[plugin.feed?.status?.state] || FEED_STATUS.idle)[0])).setDesc(plugin.feedDetails())
      .addExtraButton(control => control.setIcon("refresh-cw").setTooltip(t("Refresh")).onClick(() => this.run(async () => { await plugin.refresh({ force: true }); this.display(); })));
    node(container, "p", t("The first use for each identity records existing reminders and the current Git commit quietly. Later commits from other members and reminders raise one grouped banner per refresh. Git is only read, never written. Keep this plugin's data.json on this device."), "setting-item-description orbit-notify-settings-note");
  }
  // The banner test: only a person can tell whether macOS or Windows showed the banner, so the answer is remembered per device.
  renderCheck() {
    const setting = this.check, plugin = this.plugin, os = platform(), check = plugin.device.check;
    setting.controlEl.replaceChildren();
    setting.setDesc(t(check === "seen" ? "You confirmed that banners appear on this device." : check === "pending" ? "Test banner sent. Did you see it?"
      : check === "missed" ? STEPS[os] : NEEDS[os]));
    const add = (label, action, cta = false) => setting.addButton(control => { control.setButtonText(t(label)).onClick(() => this.run(async () => { await action(); this.renderCheck(); })); if (cta) control.setCta(); });
    if (check === "pending") { add("I saw it", () => plugin.confirmBanner(true), true); add("I did not", () => plugin.confirmBanner(false)); }
    else add(check === "missed" ? "Test again" : "Send test banner", () => plugin.sendTest(), check !== "seen");
    if (SETTINGS_URL[os]) add("Open System Settings", () => plugin.openSystemSettings());
  }
}
module.exports = class OrbitNotifyPlugin extends Plugin {
  async onload() {
    this.active = true; this.lastError = ""; this.device = this.loadDevice();
    configureI18n(() => this.app.plugins?.plugins?.["orbit-identity"]?.settings?.language || "zh-CN");
    this.notifier = createNotifier({ Notification: globalThis.Notification, onError: result => { if (this.active) { this.lastError = result.message; this.changed(); } } });
    try {
      const saved = await this.loadData();
      this.delivery = new NotificationDelivery({ state: saved ?? initialState(), save: state => this.saveData(state),
        notify: input => this.notifier.notify(input), current: (actor, api) => this.current(actor, api), title: (row, api) => this.rowTitle(row, api),
        preview: (row, activity, api) => this.previewText(row, activity, api),
        open: (actor, id, api) => this.run(() => this.openTarget(actor, id, api)), report: text => { this.lastError = text; this.changed(); } });
      this.feed = new ActivityFeed({ app: this.app, delivery: this.delivery, current: (actor, api) => this.current(actor, api), parseYaml });
    } catch { this.lastError = "Notification state could not be loaded. Preserve data.json; no receipts were reset and no banners will be sent."; }
    this.registerView(VIEW, leaf => new ReminderView(leaf, this));
    this.registerHoverLinkSource?.(VIEW, { display: t("Orbit notifications"), defaultMod: true });
    this.addSettingTab(new NotifySettings(this.app, this));
    this.addRibbonIcon("bell", t("Orbit notifications"), () => { void this.run(() => this.openInbox()); });
    this.addCommand({ id: "open-inbox", name: t("Open notification inbox"), callback: () => { void this.run(() => this.openInbox()); } });
    this.addCommand({ id: "request-permission", name: t("Enable system notifications"), callback: () => { void this.run(() => this.permission()); } });
    this.addCommand({ id: "send-test-banner", name: t("Send test banner"), callback: () => { void this.run(() => this.sendTest()); } });
    this.addCommand({ id: "retry-banners", name: t("Retry failed banners"), callback: () => { void this.run(() => this.retry()); } });
    this.addCommand({ id: "mark-all-read", name: t("Mark all activity read"), callback: () => { void this.run(() => this.markAllRead()); } });
    for (const name of ["orbit-collab:changed", "orbit-workspace:changed", "orbit-identity:changed", "orbit-comments:changed"]) this.registerEvent(this.app.workspace.on(name, () => this.schedule()));
    // Review requests live in front matter, which can change before Identity rescans the page.
    this.registerEvent(this.app.metadataCache.on("changed", (file, _data, cache) => {
      if (typeof file?.path === "string" && !protectedPath(file.path) && !archivedPath(file.path, this.app) && cache?.frontmatter && Object.hasOwn(cache.frontmatter, "orbit_reviewers")) this.schedule();
    }));
    this.registerInterval(setInterval(() => this.schedule(), 60000));
    this.registerDomEvent(window, "focus", () => this.schedule());
    this.api = Object.freeze({ version: 1, open: () => this.openInbox(), query: async () => (await this.snapshot()).rows,
      snooze: (id, milliseconds) => this.snooze(id, milliseconds), refresh: () => this.refresh(), request: input => this.request(input) });
    this.app.workspace.onLayoutReady(() => {
      if (!this.active) return;
      this.stopWatch = this.feed?.watch(() => this.schedule());
      this.schedule();
    });
  }
  provider() { const api = this.app.plugins?.plugins?.["orbit-identity"]?.api; return this.active && api?.version === 1 ? api : null; }
  current(actor, api) { return this.active && this.provider() === api && api?.getActor() === actor && !api.errors().length && !api.workspace?.scopeError && !(api.workspace?.diagnostics || []).length; }
  async snapshot() {
    const api = this.provider(), actor = api?.getActor();
    if (!actor || !this.current(actor, api)) throw new Error("Enable Orbit Identity, refresh identity and resolve diagnostics first.");
    const rows = validRows(await api.request({ operation: "reminders.list" }));
    if (!this.current(actor, api)) throw new Error("Identity changed while reading reminders.");
    return { api, actor, rows };
  }
  changed() { if (this.active) this.app.workspace.trigger("orbit-notify:changed"); }
  schedule() { if (!this.active) return; clearTimeout(this.timer); this.timer = setTimeout(() => { void this.run(() => this.refresh(), false); }, 1000); }
  async run(action, showError = true) {
    try { return await action(); }
    catch (error) { if (this.active) { this.lastError = error?.message || "Orbit notifications are unavailable."; if (showError) new Notice(t(this.lastError)); this.changed(); } }
  }
  // Device preferences (the banner test answer and the open tab) live in this vault's local storage on this device:
  // data.json keeps its strict delivery schema, and nothing here is shared.
  loadDevice() {
    let value = null;
    try { value = typeof this.app.loadLocalStorage === "function" ? this.app.loadLocalStorage(DEVICE) : JSON.parse(globalThis.localStorage?.getItem(`${this.app.appId}-${DEVICE}`) || "null"); }
    catch { value = null; }
    return { check: ["untested", "pending", "seen", "missed"].includes(value?.check) ? value.check : "untested", at: Number.isSafeInteger(value?.at) ? value.at : 0, tab: value?.tab === "todo" ? "todo" : "activity" };
  }
  saveDevice(patch) {
    this.device = { ...this.device, ...patch };
    try {
      if (typeof this.app.saveLocalStorage === "function") this.app.saveLocalStorage(DEVICE, this.device);
      else globalThis.localStorage?.setItem(`${this.app.appId}-${DEVICE}`, JSON.stringify(this.device));
    } catch { /* The choice holds for this session. */ }
    this.changed();
  }
  // One cycle: the Git feed first, then reminder delivery, so a pull is analyzed before reminder banners are decided.
  async refresh({ force = false } = {}) {
    if (!this.delivery) throw new Error(this.lastError || "Notification receipts are unavailable.");
    if (force) this.forceFeed = true;
    if (this.refreshing) { this.refreshPending = true; return this.refreshing; }
    this.refreshing = (async () => {
      do {
        this.refreshPending = false;
        const api = this.provider(), actor = api?.getActor();
        if (!actor || !this.current(actor, api)) throw new Error("Enable Orbit Identity, refresh identity and resolve diagnostics first.");
        const forced = this.forceFeed; this.forceFeed = false;
        await this.feed.run(actor, api, { force: forced });
        const snapshot = await this.snapshot();
        if (snapshot.actor !== actor || snapshot.api !== api) { this.refreshPending = true; continue; }
        const result = await this.delivery.refresh(actor, { reminders: snapshot.rows, feedHealthy: this.feed.healthy(actor), analyzed: path => this.analyzed(path) }, api);
        if (["submitted", "baseline"].includes(result.status)) this.lastError = "";
      } while (this.refreshPending && this.active);
      this.changed();
    })().finally(() => { this.refreshing = null; });
    return this.refreshing;
  }
  permissionState() {
    const host = globalThis.Notification;
    return typeof host === "function" && ["granted", "denied", "default"].includes(host.permission) ? host.permission : "unsupported";
  }
  // The web permission can read "granted" while macOS or Windows still hides every banner, so a person confirms once per device.
  bannerState() {
    if (!this.delivery) return "unavailable";
    if (!this.delivery.state.enabled) return "off";
    const permission = this.permissionState(), check = this.device.check;
    return permission !== "granted" ? permission : check === "seen" ? "confirmed" : ["pending", "missed"].includes(check) ? check : "untested";
  }
  async permission() {
    const result = await this.notifier.requestPermission();
    if (!result.ok) throw new Error(result.message);
    this.lastError = ""; await this.retry();
  }
  async sendTest() {
    if (this.permissionState() === "default") { const granted = await this.notifier.requestPermission(); if (!granted.ok) throw new Error(granted.message); }
    const result = this.notifier.notify({ title: "Orbit", body: t("This is a test banner from Orbit. If you can read it, banners work on this device."), tag: "orbit-test" });
    if (!result.ok) throw new Error(result.message);
    this.saveDevice({ check: "pending", at: Date.now() });
  }
  confirmBanner(seen) { this.saveDevice({ check: seen ? "seen" : "missed", at: Date.now() }); }
  openSystemSettings() {
    const url = SETTINGS_URL[platform()];
    if (!url) throw new Error("Allow Obsidian in your system notification settings.");
    let shell = null;
    try { shell = require("electron")?.shell; } catch { shell = null; }
    if (typeof shell?.openExternal === "function") return shell.openExternal(url);
    window.open(url);
  }
  openSettings() {
    const settings = this.app.setting;
    if (typeof settings?.open !== "function") throw new Error("Open Settings → Orbit Notify.");
    settings.open(); settings.openTabById?.(this.manifest.id);
  }
  failures(actor) { const bucket = this.delivery?.state.actors[actor]; return bucket ? Object.values(bucket.receipts).filter(entry => entry.status === "failed").length : 0; }
  hasFailures(actor) { return this.failures(actor) > 0; }
  async retry() {
    if (!this.delivery) throw new Error("Notification receipts are unavailable.");
    const { actor, api, rows } = await this.snapshot(); await this.delivery.retry(actor, rows, api); await this.refresh();
  }
  async markAllRead() {
    if (!this.delivery) throw new Error("Notification receipts are unavailable.");
    const { actor, api } = await this.snapshot(); await this.delivery.markAllRead(actor, api); this.changed();
  }
  async snooze(id, milliseconds, expectedActor) {
    if (!this.delivery) throw new Error("Notification receipts are unavailable.");
    const { actor, api, rows } = await this.snapshot();
    if (expectedActor && actor !== expectedActor) throw new Error("Identity changed before snoozing.");
    await this.delivery.snooze(actor, id, milliseconds, rows, api); this.changed();
  }
  // Details under a label that already says "Git activity": the last run, the reason of a failure and the cursor.
  feedDetails() {
    const status = this.feed?.status, actor = this.provider()?.getActor?.(), cursor = actor ? this.delivery?.cursor(actor) : null;
    if (!status || !status.at) return t("Not run yet.");
    const time = new Date(status.at).toLocaleString(language()), sha = cursor?.head.slice(0, 7) || "—";
    if (status.state === "unavailable") return t("Unavailable since {time}: {reason} · cursor {sha}", { time, reason: t(status.reason), sha });
    return t("Last run {time} · cursor {sha}", { time, sha });
  }
  // The Git feed never reads Orbit store files or member task pages, so mention candidates there keep their banners.
  analyzed(path) {
    if (!path || path.startsWith("Agent/collaboration/") || isPersonalTaskPath(path)) return false;
    try { const file = this.app.vault.getAbstractFileByPath(path); return !["personal-tasks", "personal-board"].includes(file && this.app.metadataCache.getFileCache(file)?.frontmatter?.orbit_kind); }
    catch { return false; }
  }
  allowed(path, api = this.provider()) {
    try { return typeof path === "string" && safePath(path) && !protectedPath(path) && !archivedPath(path, this.app) && Boolean(api?.workspace?.allowedSource?.(path)); }
    catch { return false; }
  }
  // A comment or decision missing from the journal was deleted (Identity's purge removes its event files), unless its
  // event file is still in the vault and the journal has not loaded it yet.
  deleted(eventId) {
    try { return !(typeof eventId === "string" && eventId && this.app.vault.getAbstractFileByPath(`${ROOT}/${eventId}.json`)); }
    catch { return true; }
  }
  // The page of a comment thread: the task's source, the document's current location, or none for a decision.
  topicPath(row, api) {
    try {
      if (row.topicKind === "task") return record(api, "task", row.topicId)?.source?.path || row.path || "";
      if (row.topicKind === "decision") return "";
      return api?.comments?.location?.(row.topicId)?.path || row.path || "";
    } catch { return row.path || ""; }
  }
  // The original Markdown behind a row, read live: a comment, the mentioned or edited line, a decision outcome or an agent's
  // summary. Rows never store text, so a deleted target has no excerpt. To-do rows quote only comment mentions.
  async excerptOf(row, api, cache = null, { todo = false } = {}) {
    if (todo) {
      const comment = row.commentId ? record(api, "comment", row.commentId) : null;
      return comment && !comment.values.deleted && typeof comment.values.text === "string"
        ? { text: comment.values.text, sourcePath: this.topicPath({ topicKind: row.kind === "document" ? "document" : row.kind, topicId: row.targetId, path: row.sourcePath }, api) } : null;
    }
    if (row.kind === "agent") return row.summary ? { text: row.summary, sourcePath: row.paths?.[0] || "" } : null;
    if (row.kind === "comment") {
      const comment = record(api, "comment", row.commentId), values = comment ? comment.values : await this.eventPatch(row, "comment", row.commentId);
      return values && values.deleted !== true && typeof values.text === "string" ? { text: values.text, sourcePath: this.topicPath(row, api) } : null;
    }
    if (row.kind === "decision") {
      const id = row.decisionId || row.topicId, values = record(api, "decision", id)?.values, patch = values ? null : await this.eventPatch(row, "decision", id);
      const outcome = values ? values.outcome : patch?.outcome, rationale = values ? values.rationale : patch?.rationale;
      if (!outcome || typeof outcome !== "string") return null;
      const option = values?.options?.find(item => item.id === outcome)?.label || (outcome === "yes" ? t("Yes") : outcome === "no" ? t("No") : outcome === "other" ? t("Other") : values ? t("Unavailable outcome") : outcome);
      return { text: [t("Outcome: {option}", { option }), typeof rationale === "string" ? rationale : ""].filter(Boolean).join("\n\n"), sourcePath: "" };
    }
    if (!["mention", "edit"].includes(row.kind) || !row.line || !this.allowed(row.path, api)) return null;
    const file = this.app.vault.getAbstractFileByPath(row.path);
    if (!file || file.extension !== "md") return null;
    const lines = (await this.fileText(file, cache)).replace(/\r\n?/g, "\n").split("\n");
    const index = row.kind === "mention" ? this.mentionIndex(row, lines, api) : row.line - 1, text = index >= 0 ? cleanLine(lines[index]) : "";
    return text.trim() ? { text, sourcePath: row.path } : null;
  }
  // The event file a feed row came from: the Git feed can run ahead of Identity's journal, so a banner preview or a
  // fresh inbox row reads the event's own patch until the journal has loaded the record.
  async eventPatch(row, entity, entityId) {
    const file = typeof row.eventId === "string" && row.eventId ? this.app.vault.getAbstractFileByPath(`${ROOT}/${row.eventId}.json`) : null;
    if (!file || file.extension !== "json") return null;
    try {
      const event = JSON.parse(await this.app.vault.cachedRead(file));
      return event?.entity === entity && event.entityId === entityId && event.patch && typeof event.patch === "object" && !Array.isArray(event.patch) ? event.patch : null;
    } catch { return null; }
  }
  async fileText(file, cache) {
    const hit = cache?.get(file.path), stamp = `${file.stat?.mtime}:${file.stat?.size}`;
    if (hit?.stamp === stamp) return hit.text;
    const text = await this.app.vault.cachedRead(file);
    cache?.set(file.path, { stamp, text }); return text;
  }
  // The feed keys a mention row by its line's normalized text, so the line is found again after edits above it; otherwise
  // the stored line counts only while it still mentions the reader.
  mentionIndex(row, lines, api) {
    let lineKey = null;
    try { ({ lineKey } = require("../../orbit-collab-core/activity")); } catch { lineKey = null; }
    const actor = api?.getActor?.();
    if (typeof lineKey === "function") for (let index = 0; index < lines.length; index++) {
      if (!lines[index].includes("@")) continue;
      const key = lineKey(lines[index]);
      for (let occurrence = 0; occurrence < 5; occurrence++) if (rowId(actor, "mention", row.path, key, occurrence) === row.id) return index;
    }
    const index = row.line - 1;
    return lines[index] && mentionSpans(lines[index], memberList(api)).some(span => span.all || span.login === actor) ? index : -1;
  }
  // Banner previews read the same live text as the inbox; notifications.js turns it into plain text.
  async previewText(row, activity, api) { return (await this.excerptOf(row, api, null, { todo: !activity }))?.text || ""; }
  // Titles come from the live vault and records; rows themselves store no titles.
  rowTitle(row, api = this.provider()) {
    try {
      if (typeof row.title === "string") return row.title;
      const page = path => (this.allowed(path, api) ? basename(path) : t("Unavailable page"));
      const named = (kind, id) => (id ? api?.get?.(kind, id)?.values?.title || "" : "");
      if (row.kind === "agent") return row.paths?.length ? page(row.paths[0]) : named("decision", row.decisions?.[0]) || named("task", row.tasks?.[0]);
      if (row.kind === "decision") return named("decision", row.decisionId || row.topicId) || t("Unavailable decision");
      if (row.kind === "comment" && row.topicKind === "task") return named("task", row.topicId) || t("Unavailable task");
      if (row.kind === "comment" && row.topicKind === "decision") return named("decision", row.topicId) || t("Unavailable decision");
      return row.path ? page(row.path) : "";
    } catch { return ""; }
  }
  openable(row) { return row.kind === "agent" || (row.kind === "comment" ? Boolean(row.commentId) : row.kind === "decision" ? Boolean(row.decisionId || row.topicId) : Boolean(row.path)); }
  // A banner click: one row opens that row, several open the inbox. The identity is rechecked first.
  async openTarget(actor, id, api) {
    if (!this.current(actor, api)) throw new Error("Identity changed. Open the current reminder inbox instead.");
    if (!id) return this.openInbox();
    if (this.delivery?.inbox(actor).some(row => row.id === id)) return this.openActivity(actor, id, api);
    return this.openReminder(actor, id, api);
  }
  async openActivity(actor, id, api) {
    if (!this.current(actor, api)) throw new Error("Identity changed. Refresh before acting on notifications.");
    const row = this.delivery?.inbox(actor).find(item => item.id === id);
    if (!row) throw new Error("This notification is no longer in the inbox.");
    // A deleted comment or decision has nothing to open: the row is marked read and the inbox shows why.
    const comment = row.kind === "comment" ? record(api, "comment", row.commentId) : null;
    if ((row.kind === "comment" && (comment ? comment.values.deleted === true : this.deleted(row.eventId)))
      || (row.kind === "decision" && !record(api, "decision", row.decisionId || row.topicId) && this.deleted(row.eventId))) {
      await this.delivery.markRead(actor, [id], api); await this.openInbox(); return;
    }
    if (row.kind === "comment") {
      if (typeof api.comments?.open !== "function") throw new Error("Enable Orbit Comments to open this comment.");
      // Board opens a task thread only beside a card on screen; otherwise the task's or decision's own dialog shows it.
      try { await api.comments.open(row.commentId); }
      catch (error) {
        if (row.topicKind === "task") await this.openTask(row.topicId);
        else if (row.topicKind === "decision") await this.openDecision(row.topicId);
        else throw error;
      }
    } else if (row.kind === "decision") await this.openDecision(row.decisionId || row.topicId);
    else if (row.kind === "agent") {
      if (row.paths?.length) await this.openPath(row.paths[0], 0, api);
      else if (row.decisions?.length) await this.openDecision(row.decisions[0]);
      else if (row.tasks?.length) await this.openTask(row.tasks[0]);
      else await this.openInbox();
    } else if (row.path) await this.openPath(row.path, row.line || 0, api);
    else await this.openInbox();
    await this.delivery.markRead(actor, [id], api);
  }
  // The meta line's page, task or decision; an activity row it belongs to is marked read.
  async openTopic(actor, id, target, api) {
    if (!this.current(actor, api)) throw new Error("Identity changed. Refresh before acting on notifications.");
    if (target.kind === "task") await this.openTask(target.id);
    else if (target.kind === "decision") await this.openDecision(target.id);
    else if (target.kind === "page") await this.openPath(target.path, target.line || 0, api);
    if (id && this.delivery?.inbox(actor).some(row => row.id === id && !row.read)) await this.delivery.markRead(actor, [id], api);
  }
  async openPath(path, line, api) {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!file || file.extension !== "md" || file.path !== path || !this.allowed(path, api)) throw new Error("This page is no longer available.");
    const leaf = this.app.workspace.getLeavesOfType?.("markdown").find(item => item.view?.file === file) || this.app.workspace.getLeaf(false);
    await leaf.openFile(file, line > 0 ? { eState: { line: line - 1 } } : {});
  }
  async openDecision(id) {
    const decisions = this.app.plugins?.plugins?.["orbit-decisions"]?.api;
    if (decisions?.version !== 1 || typeof decisions.openDecision !== "function") throw new Error("Enable Orbit Decisions to open this decision.");
    await decisions.openDecision(id);
  }
  async openTask(id) {
    const board = this.app.plugins?.plugins?.["orbit-board"]?.api;
    if (board?.version !== 1 || typeof board.openTask !== "function") throw new Error("Enable Orbit Board to open this task.");
    await board.openTask(id);
  }
  async openReminder(actor, id, api) {
    if (!this.current(actor, api)) throw new Error("Identity changed. Open the current reminder inbox instead.");
    if (!id) return this.openInbox();
    const current = await this.snapshot();
    if (current.api !== api || current.actor !== actor || !current.rows.some(row => row.id === id && !row.acknowledged)) throw new Error("Reminder changed or was acknowledged; refresh the inbox.");
    await api.request({ operation: "reminders.open", id });
  }
  async openInbox() {
    if (!this.active) return;
    let leaf = this.app.workspace.getLeavesOfType(VIEW)[0];
    if (!leaf) { leaf = this.app.workspace.getRightLeaf(false); if (!leaf) throw new Error("The right sidebar is unavailable."); await leaf.setViewState({ type: VIEW, active: true }); }
    await this.app.workspace.revealLeaf(leaf); return leaf.view;
  }
  // JSON requests for agent sessions, routed here by agent.mjs for every notify.* operation.
  async request(input) {
    if (!input || typeof input !== "object" || Array.isArray(input) || typeof input.operation !== "string") throw new Error("Provide a JSON request object with an operation.");
    if (input.operation === "notify.review") return this.reviewRequest(input);
    if (input.operation === "notify.list") return this.listRequest();
    throw new Error(`Unknown Orbit Notify operation: ${input.operation}`);
  }
  async reviewRequest(input) {
    if (!this.delivery) throw new Error("Notification state is unavailable. Review Orbit Notify before requesting a review.");
    const api = this.provider(), actor = api?.getActor();
    if (!actor || !this.current(actor, api)) throw new Error("No current Orbit identity: enable Orbit Identity with the operator's Git identity and resolve its diagnostics before notify.review.");
    const unknown = Object.keys(input).filter(key => !REVIEW_FIELDS.includes(key));
    if (unknown.length) throw new Error(`Unknown notify.review fields: ${unknown.join(", ")}.`);
    const summary = typeof input.summary === "string" ? input.summary.replace(/[\u0000-\u001f\u007f-\u009f]/g, " ").trim() : "";
    if (!summary || summary.length > 200) throw new Error("summary must be 1–200 characters.");
    const list = (name, max) => {
      const value = input[name] ?? [];
      if (!Array.isArray(value) || value.length > 20 || value.some(item => typeof item !== "string" || !item || item.length > max) || new Set(value).size !== value.length) throw new Error(`${name} must be a list of at most 20 unique, non-empty strings.`);
      return [...value];
    };
    const paths = list("paths", 1024), decisions = list("decisions", 256), tasks = list("tasks", 256);
    for (const path of paths) {
      const file = this.app.vault.getAbstractFileByPath(path);
      if (!file || file.extension !== "md" || file.path !== path || !this.allowed(path, api)) throw new Error(`Page is missing or outside the allowed scope: ${path}`);
    }
    for (const id of decisions) if (!api.get("decision", id)) throw new Error(`Decision not found: ${id}`);
    for (const id of tasks) if (!api.get("task", id)) throw new Error(`Task not found: ${id}`);
    if (input.key !== undefined && (typeof input.key !== "string" || !/^[A-Za-z0-9._:-]{1,128}$/.test(input.key))) throw new Error("key must be 1–128 characters from A–Z, a–z, 0–9, '.', '_', ':' and '-'.");
    const id = rowId(actor, "agent", input.key || JSON.stringify([paths, decisions, tasks, summary]));
    const row = { id, group: `agent:${id}`, kind: "agent", reason: "agent-finished", sender: actor, senders: [actor], path: paths[0] || "", paths, decisions, tasks, summary, agent: true, request: true, at: Date.now(), count: 1 };
    const ingested = await this.delivery.ingest(actor, { rows: [row] }, api);
    if (ingested.status === "unavailable") throw new Error("Identity changed while recording the review request.");
    if (ingested.duplicates) return { id, status: "duplicate" };
    try { await this.refresh(); } catch { /* The row stays pending; the next refresh delivers it. */ }
    const status = this.delivery.receipt(actor, id)?.status;
    return { id, status: ["submitted", "folded", "failed"].includes(status) ? status : this.delivery.state.enabled ? "pending" : "disabled" };
  }
  // Rows without text: no titles, no summaries.
  async listRequest() {
    const { actor, rows } = await this.snapshot(), receipts = this.delivery?.state.actors[actor]?.receipts || {};
    const strip = ({ title, summary, ...row }) => row;
    const status = this.feed?.status || {};
    return { actor, feed: { state: status.state || "idle", reason: status.reason || "", at: status.at || 0, cursor: this.delivery?.cursor(actor)?.head || "" },
      activity: (this.delivery?.inbox(actor) || []).map(strip), todo: rows.filter(row => !row.acknowledged).map(row => ({ ...strip(row), delivery: receipts[row.id]?.status || "" })) };
  }
  onunload() {
    this.active = false; clearTimeout(this.timer); this.stopWatch?.(); this.feed?.dispose(); this.delivery?.dispose(); this.notifier?.dispose(); this.api = undefined;
    this.app.workspace.detachLeavesOfType(VIEW);
  }
};
