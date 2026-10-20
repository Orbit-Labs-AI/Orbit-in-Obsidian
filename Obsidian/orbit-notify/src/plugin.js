"use strict";
const { Plugin, ItemView, PluginSettingTab, Setting, Notice, parseYaml } = require("obsidian");
const { createNotifier } = require("../../orbit-collab-core/native-notification");
const { NotificationDelivery, initialState, validRows, displayName, activityText, reminderText, rowId } = require("../../orbit-collab-core/notifications");
const { archivedPath, protectedPath, safePath } = require("../../orbit-collab-core/markdown");
const { isPersonalTaskPath } = require("../../orbit-collab-core/personal-tasks");
const { t, language, configureI18n } = require("../../orbit-collab-core/i18n");
const { ActivityFeed } = require("./feed");
const VIEW = "orbit-notify-inbox", SHOWN = 200;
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
function node(parent, tag, text, className = "") {
  const element = parent.ownerDocument.createElement(tag); element.className = className;
  if (text !== undefined) element.textContent = text; parent.appendChild(element); return element;
}
function button(parent, label, callback) {
  const element = node(parent, "button", label); element.type = "button"; element.addEventListener("click", callback); return element;
}
const memberList = api => { try { return api?.getMembers?.() || []; } catch { return []; } };
const basename = path => path.split("/").at(-1).replace(/\.md$/i, "");
function relativeTime(at, now = Date.now()) {
  const seconds = Math.round((at - now) / 1000), size = Math.abs(seconds);
  if (size < 45) return t("Just now");
  const [unit, span] = [["year", 31536000], ["month", 2592000], ["week", 604800], ["day", 86400], ["hour", 3600]].find(([, span]) => size >= span) || ["minute", 60];
  try { return new Intl.RelativeTimeFormat(language(), { numeric: "auto" }).format(Math.round(seconds / span), unit); }
  catch { return new Date(at).toLocaleString(); }
}
class ReminderView extends ItemView {
  constructor(leaf, plugin) { super(leaf); this.plugin = plugin; this.alive = false; this.generation = 0; }
  getViewType() { return VIEW; }
  getDisplayText() { return t("Orbit notifications"); }
  getIcon() { return "bell"; }
  async onOpen() {
    this.alive = true; this.contentEl.classList.add("orbit-notify-inbox");
    for (const name of ["orbit-collab:changed", "orbit-workspace:changed", "orbit-identity:changed", "orbit-comments:changed", "orbit-notify:changed"]) this.registerEvent(this.app.workspace.on(name, () => { void this.render(); }));
    await this.render();
  }
  async render() {
    const generation = ++this.generation;
    // Do not leave the previous identity's rows visible during an async refresh.
    let liveActor = null, healthy = false;
    try { const live = this.plugin.provider(); liveActor = live?.getActor(); healthy = this.plugin.current(liveActor, live); } catch { /* Unloading provider. */ }
    if (!healthy || liveActor !== this.actor) this.contentEl.replaceChildren();
    let rows = [], error = "", actor, api;
    try { ({ rows, actor, api } = await this.plugin.snapshot()); }
    catch { error = "Enable matching Orbit Identity and resolve its diagnostics to read notifications."; }
    if (!this.alive || generation !== this.generation) return;
    this.actor = actor;
    const root = this.contentEl; root.replaceChildren(); node(root, "h3", t("Orbit notifications"));
    node(root, "p", error ? t(error) : t("@{actor} · inbox on this device", { actor }), "orbit-notify-muted");
    this.renderStatus(root, actor);
    if (error) return;
    this.renderActivity(root, actor, api);
    this.renderTodo(root, actor, api, rows);
  }
  renderStatus(root, actor) {
    const plugin = this.plugin, permission = plugin.permissionState(), box = node(root, "div", undefined, "orbit-notify-status");
    node(box, "p", t(PERMISSION[permission]), permission === "granted" ? "orbit-notify-muted" : "orbit-notify-warning");
    node(box, "p", plugin.feedText(), plugin.feed?.status.state === "unavailable" ? "orbit-notify-warning" : "orbit-notify-muted");
    const actions = node(root, "div", undefined, "orbit-notify-actions");
    if (permission === "default" || permission === "denied") button(actions, t("Enable system notifications"), () => { void plugin.run(() => plugin.permission()); });
    button(actions, t("Refresh"), () => { void plugin.run(() => plugin.refresh({ force: true })); });
    if (actor && plugin.hasFailures(actor)) button(actions, t("Retry failed banners"), () => { void plugin.run(() => plugin.retry()); });
    if (plugin.lastError) node(root, "p", t(plugin.lastError), "orbit-notify-error");
  }
  // Row actions recheck the identity and report failures inline, next to the row.
  rowAction(actor, api, error, callback) {
    return event => {
      const control = event?.currentTarget; if (control) control.disabled = true;
      error.textContent = "";
      void (async () => {
        try {
          if (!this.plugin.current(actor, api)) throw new Error("Identity changed. Refresh before acting on notifications.");
          await callback(); this.plugin.changed();
        } catch (failure) { if (this.alive) error.textContent = t(failure?.message || "Orbit notifications are unavailable."); }
        finally { if (control) control.disabled = false; }
      })();
    };
  }
  renderSection(root, title, count, label) {
    const section = node(root, "section", undefined, "orbit-notify-section"), head = node(section, "div", undefined, "orbit-notify-section-head");
    node(head, "h4", count ? `${t(title)} · ${t(label, { count })}` : t(title));
    return { section, head };
  }
  renderActivity(root, actor, api) {
    const rows = this.plugin.delivery?.inbox(actor) || [], unread = rows.filter(row => !row.read).length, roster = memberList(api);
    const { section, head } = this.renderSection(root, "Activity", unread, "{count} unread");
    if (unread) { const error = node(section, "p", undefined, "orbit-notify-error"); error.setAttribute("role", "alert"); button(head, t("Mark all read"), this.rowAction(actor, api, error, () => this.plugin.delivery.markAllRead(actor, api))); }
    if (!rows.length) node(section, "p", t("No activity yet."), "orbit-notify-muted");
    for (const row of rows.slice(0, SHOWN)) {
      const item = node(section, "article", undefined, `orbit-notify-item${row.read ? "" : " is-unread"}`), line = node(item, "div", undefined, "orbit-notify-line");
      if (!row.read) { const dot = node(line, "span", undefined, "orbit-notify-dot"); dot.setAttribute("aria-label", t("Unread")); dot.title = t("Unread"); }
      if (row.kind !== "notice") {
        if (row.sender && typeof api?.renderPerson === "function") api.renderPerson(line, row.sender);
        else node(line, "span", "?", "orbit-notify-someone");
      }
      node(line, "span", activityText(row, displayName(row.sender, roster, row.agent === true && row.kind !== "agent")), "orbit-notify-action");
      node(item, "p", [this.plugin.rowTitle(row, api), relativeTime(row.at), row.count > 1 ? t("×{count}", { count: row.count }) : ""].filter(Boolean).join(" · "), "orbit-notify-muted");
      // The agent wrote this summary for its operator; it is the only text an inbox row keeps.
      if (row.kind === "agent" && row.summary) node(item, "p", row.summary, "orbit-notify-summary");
      if (row.delivery === "failed") node(item, "p", t("The banner failed. Use Retry failed banners."), "orbit-notify-muted");
      const error = node(item, "p", undefined, "orbit-notify-error"); error.setAttribute("role", "alert");
      const controls = node(item, "div", undefined, "orbit-notify-actions");
      if (this.plugin.openable(row)) button(controls, t("Open item"), this.rowAction(actor, api, error, () => this.plugin.openActivity(actor, row.id, api)));
      if (!row.read) button(controls, t("Mark read"), this.rowAction(actor, api, error, () => this.plugin.delivery.markRead(actor, [row.id], api)));
    }
    if (rows.length > SHOWN) node(section, "p", t("Showing the newest {shown} of {count}.", { shown: SHOWN, count: rows.length }), "orbit-notify-muted");
  }
  renderTodo(root, actor, api, rows) {
    const pending = rows.filter(row => !row.acknowledged), roster = memberList(api);
    const { section } = this.renderSection(root, "To do", pending.length, "{count} open");
    if (!pending.length) node(section, "p", t("Nothing to do."), "orbit-notify-muted");
    for (const row of pending.slice(0, SHOWN)) {
      const item = node(section, "article", undefined, "orbit-notify-item");
      node(item, "h5", row.title);
      node(item, "p", [reminderText(row, displayName(row.sender, roster)), row.due].filter(Boolean).join(" · "));
      const receipt = this.plugin.delivery?.receipt(actor, row.id);
      if (receipt?.status === "snoozed" && receipt.until > Date.now()) node(item, "p", t("Snoozed until {time}", { time: new Date(receipt.until).toLocaleString() }), "orbit-notify-muted");
      const error = node(item, "p", undefined, "orbit-notify-error"); error.setAttribute("role", "alert");
      const controls = node(item, "div", undefined, "orbit-notify-actions");
      button(controls, t("Open item"), this.rowAction(actor, api, error, () => this.plugin.openReminder(actor, row.id, api)));
      button(controls, t("Acknowledge"), this.rowAction(actor, api, error, () => api.request({ operation: "reminders.ack", id: row.id })));
      button(controls, t("Remind in 1 hour"), this.rowAction(actor, api, error, () => this.plugin.snooze(row.id, 3600000, actor)));
      button(controls, t("Remind tomorrow"), this.rowAction(actor, api, error, () => this.plugin.snooze(row.id, 86400000, actor)));
    }
    if (pending.length > SHOWN) node(section, "p", t("Showing {shown} reminders. Acknowledge reviewed items to see more.", { shown: SHOWN }), "orbit-notify-muted");
  }
  async onClose() { this.alive = false; this.generation++; this.contentEl.replaceChildren(); }
}
class NotifySettings extends PluginSettingTab {
  constructor(app, plugin) { super(app, plugin); this.plugin = plugin; }
  display() {
    const container = this.containerEl, plugin = this.plugin; container.replaceChildren(); node(container, "h3", "Orbit Notify");
    node(container, "p", t("Uses pi-notify's shared native notification adapter. macOS and Windows control delivery, placement, sound and Focus or Do Not Disturb. There is no centered popup fallback."));
    if (!plugin.delivery) { node(container, "p", t(plugin.lastError || "Notification state is unavailable. Preserve local data and review it before restarting.")); return; }
    const state = plugin.delivery.state, save = patch => { void plugin.run(async () => { await plugin.delivery.settings(patch); await plugin.refresh(); }); };
    const toggle = (name, description, value, onChange) => new Setting(container).setName(t(name)).setDesc(t(description)).addToggle(control => control.setValue(value).onChange(onChange));
    toggle("System notification banners", "On by default. Turning banners off keeps the inbox and receipts; new items wait until banners are on again.", state.enabled, value => save({ enabled: value }));
    toggle("Show titles in banners", "Off by default. Titles may contain team-only information and can appear on the lock screen.", state.previews, value => save({ previews: value }));
    new Setting(container).setName(t("Notify me about")).setHeading();
    for (const [kind, name, description] of KIND_SETTINGS) toggle(name, description, state.kinds[kind], value => save({ kinds: { [kind]: value } }));
    new Setting(container).setName(t("Fold window (minutes)")).setDesc(t("Further updates from the same person on the same page within this window join the earlier notification instead of raising a new banner. Comment threads fold for five minutes."))
      .addSlider(slider => slider.setLimits(5, 240, 5).setValue(state.foldMinutes).setDynamicTooltip().onChange(value => { clearTimeout(this.foldTimer); this.foldTimer = setTimeout(() => save({ foldMinutes: value }), 400); }));
    const actions = node(container, "div", undefined, "orbit-notify-actions");
    button(actions, t("Request system notification permission"), () => { void plugin.run(() => plugin.permission()); });
    button(actions, t("Send a test banner"), () => { void plugin.run(() => plugin.testNotification()); });
    node(container, "p", plugin.feedDetails(), "orbit-notify-muted");
    node(container, "p", t("The first use for each identity records existing reminders and the current Git commit quietly. Later commits from other members and reminders raise one grouped banner per refresh. Git is only read, never written. Keep this plugin's data.json on this device."), "orbit-notify-muted");
  }
}
module.exports = class OrbitNotifyPlugin extends Plugin {
  async onload() {
    this.active = true; this.lastError = "";
    configureI18n(() => this.app.plugins?.plugins?.["orbit-identity"]?.settings?.language || "zh-CN");
    this.notifier = createNotifier({ Notification: globalThis.Notification, onError: result => { if (this.active) { this.lastError = result.message; this.changed(); } } });
    try {
      const saved = await this.loadData();
      this.delivery = new NotificationDelivery({ state: saved ?? initialState(), save: state => this.saveData(state),
        notify: input => this.notifier.notify(input), current: (actor, api) => this.current(actor, api), title: (row, api) => this.rowTitle(row, api),
        open: (actor, id, api) => this.run(() => this.openTarget(actor, id, api)), report: text => { this.lastError = text; this.changed(); } });
      this.feed = new ActivityFeed({ app: this.app, delivery: this.delivery, current: (actor, api) => this.current(actor, api), parseYaml });
    } catch { this.lastError = "Notification state could not be loaded. Preserve data.json; no receipts were reset and no banners will be sent."; }
    this.registerView(VIEW, leaf => new ReminderView(leaf, this));
    this.addSettingTab(new NotifySettings(this.app, this));
    this.addRibbonIcon("bell", t("Orbit notifications"), () => { void this.run(() => this.openInbox()); });
    this.addCommand({ id: "open-inbox", name: t("Open notification inbox"), callback: () => { void this.run(() => this.openInbox()); } });
    this.addCommand({ id: "request-permission", name: t("Enable system notifications"), callback: () => { void this.run(() => this.permission()); } });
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
  async permission() {
    const result = await this.notifier.requestPermission();
    if (!result.ok) throw new Error(result.message);
    this.lastError = ""; await this.retry();
  }
  testNotification() {
    const result = this.notifier.notify({ title: "Orbit", body: t("System notification test. Placement is controlled by your OS."), tag: "orbit-test" });
    if (!result.ok) throw new Error(result.message);
  }
  hasFailures(actor) { const bucket = this.delivery?.state.actors[actor]; return Boolean(bucket && Object.values(bucket.receipts).some(entry => entry.status === "failed")); }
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
  feedText() {
    const status = this.feed?.status;
    if (!status || status.state === "idle") return t("Git activity: checking…");
    if (status.state === "ok") return t("Git activity: up to date");
    return t("Git activity unavailable: {reason}", { reason: t(status.reason) });
  }
  feedDetails() {
    const status = this.feed?.status, actor = this.provider()?.getActor?.(), cursor = actor ? this.delivery?.cursor(actor) : null;
    if (!status || !status.at) return t("Git activity: not run yet.");
    const time = new Date(status.at).toLocaleString(), sha = cursor?.head.slice(0, 7) || "—";
    if (status.state === "unavailable") return t("Git activity unavailable since {time}: {reason} · cursor {sha}", { time, reason: t(status.reason), sha });
    return t("Git activity: last run {time} · cursor {sha}", { time, sha });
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
  // Titles come from the live vault and records; rows themselves store no titles.
  rowTitle(row, api = this.provider()) {
    try {
      if (typeof row.title === "string") return row.title;
      const page = path => (this.allowed(path, api) ? basename(path) : t("Unavailable page"));
      const record = (kind, id) => (id ? api?.get?.(kind, id)?.values?.title || "" : "");
      if (row.kind === "agent") return row.paths?.length ? page(row.paths[0]) : record("decision", row.decisions?.[0]) || record("task", row.tasks?.[0]);
      if (row.kind === "decision") return record("decision", row.decisionId || row.topicId) || t("Unavailable decision");
      if (row.kind === "comment" && row.topicKind === "task") return record("task", row.topicId) || t("Unavailable task");
      if (row.kind === "comment" && row.topicKind === "decision") return record("decision", row.topicId) || t("Unavailable decision");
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
    if (row.kind === "comment") {
      if (typeof api.comments?.open !== "function") throw new Error("Enable Orbit Comments to open this comment.");
      await api.comments.open(row.commentId);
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
