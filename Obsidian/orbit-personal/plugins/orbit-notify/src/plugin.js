"use strict";
// Orbit Notify: the person's to-dos and the notices of their agents in a panel (the bell), one system banner for each new
// to-do or notice, and My activity with this device's change log. To-dos are the record service's reminders
// (its reminders.js): tasks of the task list that are due within three days or overdue, and pages that wait for review.
// Notices come from agents through notify.review. Delivery and the rules for banners are notifications.js; read
// marks, archived to-dos, snoozes and the last visit of My activity follow the person to their devices (Notify's state in
// Orbit/data/state, namespace "notify"). The statistics count daily numbers beside the change log (change-stats.js) and
// answer notify.stats (stats-data.js).
const { Plugin, PluginSettingTab, Setting, Notice, TFile } = require("obsidian");
const { createNotifier } = require("./native-notification");
const { NotificationDelivery, readData, stateFrom, validRows, noticeId, noticeGroup, KINDS, SUMMARY_CHARS, LIST_MAX, PATH_CHARS, ID_CHARS } = require("./notifications");
const { DeliveryFile, deliveryFile } = require("./delivery-file");
const { TABS, todoSection, noticeSection } = require("./notify-sections");
const { ReplicatedState } = require("../../../../orbit-core/storage/account-state");
const { validDeviceId } = require("../../../../orbit-core/storage/store-layout");
const { place } = require("../../../core/store-layout");
const { t, configureI18n, registerCatalogs } = require("../../../../orbit-core/runtime/i18n");
const { createLogger } = require("../../../../orbit-core/runtime/diagnostics");
const { frameBatched } = require("../../../../orbit-core/runtime/schedule");
const { getCapability } = require("../../../../orbit-core/runtime/capabilities");
const { VIEW, DEVICE, SHARE_MIN, SHARE_MAX, PANE_ID, HASH, SETTINGS_URL, OPEN_IN, node, basename, platform, record, dueText, priorityChip, bannerNeeds, bannerSteps, notifierText } = require("./common");
const { NotifyView } = require("./view");
const { Lists } = require("./todos");
const { Navigation } = require("./navigate");
const { ActivityView, Activity, ACTIVITY, activityState } = require("./activity-view");
const { open: openChangeLog } = require("./change-log");
const { open: openChangeStats } = require("./change-stats");
const { Stats } = require("./stats-data");

registerCatalogs([
  require("../../../../orbit-core/locales/personal/common"),
  require("../../../../orbit-core/locales/personal/notify"),
  require("../../../../orbit-core/locales/personal/stats"),
  require("../../../../orbit-core/locales/personal/tasks"),
  require("../../../../orbit-core/locales/personal/reviews"),
  require("../../../../orbit-core/locales/personal/ui-dialogs"),
  require("../../../../orbit-core/locales/personal/ui-widgets"),
  { "Link": "关联", "Open task": "打开任务" },
]);

function deviceIdOf(app) {
  let id = "";
  try { id = getCapability(app, "store")?.deviceId?.() || ""; } catch { id = ""; }
  if (validDeviceId(id)) return id;
  try { id = app?.plugins?.plugins?.["orbit-personal"]?.api?.deviceId?.() || ""; } catch { id = ""; }
  if (validDeviceId(id)) return id;
  try {
    const raw = typeof app?.loadLocalStorage === "function"
      ? app.loadLocalStorage("orbit-personal-device")
      : globalThis.localStorage?.getItem(`${app?.appId || ""}-orbit-personal-device`);
    id = typeof raw === "string" ? raw : "";
  } catch { id = ""; }
  return validDeviceId(id) ? id : "";
}

// A to-do snapshot serves its epoch for at most this long.
const SNAPSHOT_MS = 30000;
// A failure that passes by itself once the record service is ready.
const notReady = message => Object.assign(new Error(message), { notReady: true });
const REVIEW_FIELDS = Object.freeze(["operation", "summary", "paths", "tasks", "key"]);

// Notify's state over memory, for a moment without a device ID.
function memoryStore() {
  const values = new Map(), stamps = new Map();
  const put = (key, value, at = Date.now()) => { if (value === null) values.delete(key); else values.set(key, value); stamps.set(key, at); };
  return { memory: true, load: async () => {}, get: key => values.get(key), has: key => values.has(key), stamp: key => stamps.get(key) || 0,
    entries: (prefix = "") => new Map([...values].filter(([key]) => key.startsWith(prefix)).map(([key, value]) => [key, { value, at: stamps.get(key), device: "" }])),
    set: (key, value, at) => { put(key, value, at); return true; }, setMany: (object, at) => { for (const [key, value] of Object.entries(object)) put(key, value, at); return true; },
    delete: key => { put(key, null); return true; }, touch: () => false, flush: async () => {}, dispose: async () => {} };
}
// What the system answers about notifications, for the settings.
function accessText(status) {
  if (status === "granted") return t("Allowed. If no banner appears, check the notification settings of your system.");
  if (status === "denied") return t("Blocked. Allow Obsidian in your system notification settings.");
  if (status === "default") return t("Not on yet.");
  return t("System notifications are unavailable on this device.");
}

class NotifySettings extends PluginSettingTab {
  constructor(app, plugin) { super(app, plugin); this.plugin = plugin; }
  // Errors show at the top of the tab, next to the controls that caused them.
  run(action) {
    this.errorEl.textContent = "";
    void (async () => { try { await action(); } catch (error) { this.errorEl.textContent = error?.message ? t(error.message) : t("Orbit notifications are unavailable."); } })();
  }
  display() {
    const container = this.containerEl, plugin = this.plugin;
    container.replaceChildren(); container.classList.add("orbit-notify-settings");
    this.errorEl = node(container, "p", "", "orbit-notify-settings-error"); this.errorEl.setAttribute("role", "alert");
    if (!plugin.delivery) { this.errorEl.textContent = plugin.lastError || t("Notification state is unavailable."); return; }
    const state = plugin.delivery.config, save = patch => this.run(async () => { await plugin.delivery.settings(patch); plugin.changed(); plugin.schedule(); });
    const toggle = (name, description, value, onChange) => new Setting(container).setName(name).setDesc(description).addToggle(control => control.setValue(value).onChange(onChange));
    new Setting(container).setName(t("System banners")).setHeading();
    toggle(t("Show system banners"), t("On by default. Banners appear in the system notification center. When off, to-dos and notices still arrive in the panel; new ones raise one banner when you turn this on again."),
      state.enabled, value => save({ enabled: value }));
    this.check = new Setting(container).setName(t("Banner test")); this.renderCheck();
    const status = plugin.permissionState(), access = new Setting(container).setName(t("System notifications")).setDesc(accessText(status));
    if (status === "default") access.addButton(control => control.setButtonText(t("Enable system notifications")).onClick(() => this.run(async () => { await plugin.requestPermission(); this.display(); })));
    // Where a click opens a page is this device's choice (a laptop and a desktop may differ).
    new Setting(container).setName(t("When you click a notification")).setDesc(t("Cmd/Ctrl-click or a middle click always opens a new tab."))
      .addDropdown(control => {
        control.addOption("reuse", t("Go to the tab that shows it, else use the current tab")).addOption("current", t("Open in the current tab")).addOption("tab", t("Open in a new tab"));
        control.setValue(plugin.device.openIn || "reuse").onChange(value => plugin.saveDevice({ openIn: OPEN_IN.includes(value) ? value : "reuse" }, { quiet: true }));
      });
    toggle(t("Show previews in banners"), t("Off by default. Banners always name the task or page; this adds the start of an agent's notice as plain text. Previews can appear on the lock screen."),
      state.previews, value => save({ previews: value }));
    new Setting(container).setName(t("Notify me about")).setHeading();
    toggle(t("Page reviews"), t("A banner when a page starts to wait for your review, or waits again after a revision. The to-do shows in the panel either way."),
      state.kinds.review, value => save({ kinds: { review: value } }));
    toggle(t("Agent notices"), t("A banner when an agent finishes a task and asks you to look at it. The notice shows in the panel either way."),
      state.kinds.agent, value => save({ kinds: { agent: value } }));
    new Setting(container).setName(t("My activity")).setHeading();
    new Setting(container).setName(t("Show my activity on start"))
      .setDesc(t("Off by default. After Obsidian starts, My activity opens as a tab when the vault changed since your last visit (with the filters you chose there)."))
      .addToggle(control => control.setValue(plugin.device.activityOnStart === true).onChange(value => plugin.saveDevice({ activityOnStart: Boolean(value) }, { quiet: true })));
  }
  // An open tab shows settings that changed elsewhere (another device's data.json, a new language).
  refresh() { if (this.containerEl?.isConnected && this.containerEl.childElementCount) this.display(); }
  // The banner test: only the person can tell whether the system showed the banner, so the answer is kept per device.
  renderCheck() {
    const setting = this.check, plugin = this.plugin, os = platform(), check = plugin.device.check;
    setting.controlEl.replaceChildren();
    setting.setDesc(check === "seen" ? t("You confirmed that banners appear on this device.") : check === "pending" ? t("Test banner sent. Did you see it?") : check === "missed" ? bannerSteps(os) : bannerNeeds(os));
    const add = (label, action, cta = false) => setting.addButton(control => { control.setButtonText(label).onClick(() => this.run(async () => { await action(); this.renderCheck(); })); if (cta) control.setCta(); });
    if (check === "pending") { add(t("I saw it"), () => plugin.confirmBanner(true), true); add(t("I did not"), () => plugin.confirmBanner(false)); }
    else add(check === "missed" ? t("Test again") : t("Send test banner"), () => plugin.sendTest(), check !== "seen");
    if (SETTINGS_URL[os]) add(t("Open System Settings"), () => plugin.openSystemSettings());
  }
}

module.exports = class OrbitNotifyPlugin extends Plugin {
  async onload() {
    this.logger = createLogger(this.app, { plugin: this.manifest?.id || "orbit-notify", build: this.manifest?.version });
    this.active = true; this.lastError = ""; this.device = this.loadDevice(); this.epoch = 0; this.listedPages = new Set();
    // The change log and the statistics open once Obsidian has loaded the vault (layout ready); `logStart` settles then, or
    // when the plugin goes before that. A view restored at start, or a request that comes early, waits for it.
    this.logStart = new Promise(resolve => { this.logStarted = resolve; });
    // Several marks in one action (a row's read and archive) announce one change, in the next frame.
    this.announce = frameBatched(() => { if (this.active) this.app.workspace.trigger("orbit-notify:changed"); });
    configureI18n(() => getCapability(this.app, "store")?.preferences?.()?.language
      || this.app.plugins?.plugins?.["orbit-personal"]?.settings?.language
      || "zh-CN");
    this.notifier = createNotifier({ Notification: globalThis.Notification, onError: result => { if (this.active) { this.lastError = notifierText(result); this.changed(); } } });
    // Two files: the settings in data.json, which a sync tool may carry to the person's other devices, and this device's
    // delivery state in delivery/<device>.json (delivery-file.js), which no other device writes. Neither can stop the
    // start: a damaged data.json gives the default switches and is left as it is until the person changes one, and a
    // missing or damaged delivery file the initial state, which records the open to-dos quietly.
    let data = null;
    try { data = await this.loadData(); } catch (error) { this.logger?.warn("notify.settings-unreadable", { error: error?.message || "Error" }); }
    const { settings, state: carried, rewrite } = readData(data);
    try { this.deliveryFile = deliveryFile(this); } catch (error) { this.deliveryFile = new DeliveryFile(""); this.logger?.warn("notify.state-unplaced", { error: error?.message || "Error" }); }
    let stored, unreadable = false, keep = false;
    try { stored = await this.deliveryFile.read(); } catch (error) { unreadable = true; this.logger?.warn("notify.state-unreadable", { error: error?.code || error?.name || "Error" }); }
    let state = stateFrom(stored);
    // A data.json of an earlier build held the delivery state: it moves to this device's file once, before data.json is
    // written in the current shape, so a failed write loses nothing. A device that has its file keeps it. While the file
    // cannot be read or written, the state of data.json serves in memory and data.json stays as it is.
    if (carried && (stored === undefined || unreadable)) {
      state = carried;
      if (unreadable) keep = true;
      else try { await this.deliveryFile.write(state); } catch (error) { keep = true; this.logger?.warn("notify.state-unwritten", { error: error?.code || error?.name || "Error" }); }
    }
    if (rewrite && !keep) { try { await this.saveData(settings); } catch (error) { this.logger?.warn("notify.settings-unwritten", { error: error?.code || error?.name || "Error" }); } }
    this.delivery = new NotificationDelivery({ settings, state, saveSettings: value => this.saveData(value), saveState: value => this.deliveryFile.write(value),
      notify: input => this.notifier.notify(input), current: () => this.current(), facts: (row, notice) => this.bannerFacts(row, notice), preview: (row, notice) => (notice ? row.summary : ""),
      open: id => this.run(() => this.openTarget(id)), report: text => { this.lastError = text; this.changed(); },
      // The person's state tells what another device showed already (no second banner) and shares snoozes and archives.
      shared: {
        seen: (id, notice) => { const store = this.store(); return store.get(`b:${id}`) === 1 || store.get(`${notice ? "r" : "t"}:${id}`) === 1; },
        snooze: row => this.snoozeOf(row),
        deliveredAt: id => (this.store().get(`b:${id}`) === 1 ? this.store().stamp(`b:${id}`) : 0),
        delivered: ids => { try { this.store().setMany(Object.fromEntries(ids.map(id => [`b:${id}`, 1]))); } catch { /* The banners went out. */ } },
        archived: row => this.archivedAt(row) !== undefined,
      } });
    void this.ensureStore();
    this.registerView(VIEW, leaf => new NotifyView(leaf, this));
    this.registerView(ACTIVITY, leaf => new ActivityView(leaf, this));
    this.settingsTab = new NotifySettings(this.app, this); this.addSettingTab(this.settingsTab);
    this.addRibbonIcon("bell", t("Orbit notifications"), () => { void this.run(() => this.openInbox()); });
    this.registerCommands();
    // Each of these events can change the to-dos: a new epoch, so the next snapshot reads them again.
    for (const name of ["orbit-workspace:changed", "orbit-personal:changed", "orbit-personal:loaded", "orbit-reviews:changed"]) this.registerEvent(this.app.workspace.on(name, () => { this.epoch++; this.schedule(); }));
    this.registerEvent(this.app.workspace.on("orbit-language:changed", () => {
      this.epoch++; this.registerCommands(); this.settingsTab?.refresh(); this.changed();
      for (const leaf of this.app.workspace.getLeavesOfType(ACTIVITY)) if (leaf.view instanceof ActivityView) void leaf.view.relabel().catch(() => {});
    }));
    // Review properties edited by hand, and pages under review that went or moved, change the to-dos before any step fires.
    this.registerEvent(this.app.metadataCache.on("changed", (file, _data, cache) => { if (this.reviewRelevant(file?.path, cache?.frontmatter)) { this.epoch++; this.schedule(); } }));
    for (const name of ["delete", "rename"]) this.registerEvent(this.app.vault.on(name, (file, oldPath) => { if (this.listedPages.has(file?.path) || this.listedPages.has(oldPath)) { this.epoch++; this.schedule(); } }));
    this.registerInterval(window.setInterval(() => this.schedule(), 60000));
    this.registerDomEvent(window, "focus", () => this.schedule());
    this.api = Object.freeze({ version: 1, open: () => this.openInbox(), request: input => this.request(input), refresh: () => this.refresh() });
    this.startCount();
    // The record service hides its own reminder count while Notify runs; it listens for this.
    this.changed();
    this.app.workspace.onLayoutReady(() => {
      if (!this.active) { this.logStarted(); return; }
      try { this.changeLog = openChangeLog(this); }
      catch (error) { this.changeLogError = error; this.logger?.warn("notify.change-log", { error: error?.message || "Error" }); }
      if (this.changeLog) {
        try { this.changeStats = openChangeStats(this, this.changeLog); }
        catch (error) { this.changeStatsError = error; this.logger?.warn("notify.change-stats", { error: error?.message || "Error" }); }
      }
      this.logStarted();
      this.schedule();
      void this.adoptOldTabs();
      this.activityOnStart();
    });
  }
  // Registered again when the language changes, so their names follow it.
  registerCommands() {
    this.addCommand({ id: "open-inbox", name: t("Open notifications"), callback: () => { void this.run(() => this.openInbox()); } });
    this.addCommand({ id: "open-activity", name: t("Open my activity"), callback: () => { void this.run(() => this.openActivity({ focus: true })); } });
    this.addCommand({ id: "enable-system-notifications", name: t("Enable system notifications"), callback: () => { void this.run(() => this.requestPermission()); } });
    this.addCommand({ id: "send-test-banner", name: t("Send test banner"), callback: () => { void this.run(() => this.sendTest()); } });
    this.addCommand({ id: "retry-banners", name: t("Retry failed banners"), callback: () => { void this.run(() => this.retry()); } });
    this.addCommand({ id: "mark-notices-read", name: t("Mark all notices as read"), callback: () => { void this.run(() => this.markAllNoticesRead()); } });
  }
  // Obsidian calls this when data.json changed on disk (a sync tool brought another device's settings). The switches it
  // holds apply at once and are not written back; this device's delivery state is in its own file and stays as it is.
  async onExternalSettingsChange() {
    if (!this.active || !this.delivery) return;
    let saved = null;
    try { saved = await this.loadData(); } catch { return; }
    if (!saved || typeof saved !== "object" || Array.isArray(saved)) return;
    const config = this.delivery.config, patch = {}, kinds = {};
    for (const key of ["enabled", "previews"]) if (typeof saved[key] === "boolean" && saved[key] !== config[key]) patch[key] = saved[key];
    for (const kind of KINDS) if (typeof saved.kinds?.[kind] === "boolean" && saved.kinds[kind] !== config.kinds[kind]) kinds[kind] = saved.kinds[kind];
    if (Object.keys(kinds).length) patch.kinds = kinds;
    if (!Object.keys(patch).length) return;
    try { await this.delivery.settings(patch, { save: false }); } catch (error) { this.lastError = error?.message || t("Invalid notification preferences."); }
    this.settingsTab?.refresh(); this.changed(); this.schedule();
  }
  // The change log once Notify's start at layout ready has opened it: a view restored at start, or a request that comes
  // before that, waits for the start instead of failing. Rejects with the change log's own failure, or when the plugin went.
  async startedLog() {
    await this.logStart;
    if (!this.active) throw new Error(t("The change log is closed."));
    if (!this.changeLog) throw new Error(this.changeLogError?.message || t("The change log starts once Obsidian has loaded the vault."));
    return this.changeLog;
  }
  // The record service's API, read again on every use.
  provider() { const api = this.app.plugins?.plugins?.["orbit-personal"]?.api; return this.active && api?.version === 1 ? api : null; }
  current(api = this.provider()) { try { return Boolean(this.active && api && api === this.provider() && api.ready()); } catch { return false; } }
  // Whether a change of a page's properties may change the to-dos: the page was listed, or it holds review properties.
  reviewRelevant(path, frontmatter) {
    return this.listedPages.has(path) || Boolean(frontmatter && (frontmatter.status === "review" || Object.hasOwn(frontmatter, "orbit_review")));
  }
  // The to-dos (the record service's reminders). One snapshot serves every caller of an epoch (the panel, the status bar
  // count, requests): it is read again after an event that starts a new epoch, after SNAPSHOT_MS, or when `fresh` asks.
  // Callers at the same time share one read.
  snapshot({ fresh = false } = {}) {
    const api = this.provider(), memo = this.snapshotMemo;
    if (!fresh && memo && memo.api === api && memo.epoch === this.epoch && Date.now() - memo.at < SNAPSHOT_MS) return memo.promise;
    const entry = { api, epoch: this.epoch, at: Date.now(), promise: null };
    entry.promise = this.takeSnapshot(api).catch(error => { if (this.snapshotMemo === entry) this.snapshotMemo = null; throw error; });
    this.snapshotMemo = entry;
    return entry.promise;
  }
  async takeSnapshot(api) {
    if (!this.current(api)) throw notReady(t("Orbit Personal is still starting. Your to-dos appear once it is ready."));
    await this.ensureStore(api);
    let listed;
    // The record service refuses with a plain Error while it starts or while its scan reports problems, which passes; a
    // fault (a TypeError and the like) does not.
    try { listed = await api.request({ operation: "reminders.list" }); }
    catch (error) { if (error?.name === "Error") error.notReady = true; throw error; }
    const rows = validRows(listed);
    this.listedPages = new Set(rows.filter(row => row.kind === "page").map(row => row.targetId));
    // What a change of the rows would show: their IDs, states and titles (a refresh announces a change only then).
    const signature = JSON.stringify(rows.map(row => [row.id, row.acknowledged === true, row.title, row.reason, row.due || "", row.review || ""]));
    return { api, rows, signature };
  }
  // Every change of rows, marks or state ends here: the views redraw on `orbit-notify:changed`, which fires once per frame
  // however many marks one action set.
  changed() { if (this.active) this.announce(); }
  // A refresh in a second; the events in between join it.
  schedule() {
    if (!this.active) return;
    clearTimeout(this.timer); this.timer = setTimeout(() => { void this.run(() => this.refresh(), false); }, 1000);
  }
  // Runs an action. A failure the person caused shows as a notice; in the background a failure that passes by itself (the
  // record service still starting) is skipped, and the next event tries again. Any other failure is logged once.
  async run(action, showError = true) {
    try { return await action(); }
    catch (error) {
      if (!this.active) return;
      const message = error?.message || t("Orbit notifications are unavailable.");
      if (!showError && error?.notReady === true) return;
      if (message !== this.lastError) this.logger?.warn("notify.failed", { error: message });
      this.lastError = message; if (showError) new Notice(t(message)); this.changed();
    }
  }
  // This device's choices, in Obsidian's local storage for the vault (`orbit-notify-device`, never a synced file): the
  // banner test's answer, where a click opens a page (`openIn`), whether My activity opens on start, its filters, grouping
  // and folds (`activity`), and the panel's panes (which sections are folded, and their shares of the height).
  loadDevice() {
    let value = null;
    try { value = typeof this.app.loadLocalStorage === "function" ? this.app.loadLocalStorage(DEVICE) : JSON.parse(globalThis.localStorage?.getItem(`${this.app.appId}-${DEVICE}`) || "null"); }
    catch { value = null; }
    const panes = {};
    for (const tab of Object.keys(TABS)) {
      const item = value?.panes?.[tab], open = {}, shares = {}, fields = name => (item?.[name] && typeof item[name] === "object" && !Array.isArray(item[name]) ? item[name] : {});
      for (const [id, flag] of Object.entries(fields("open"))) if (PANE_ID.test(id) && typeof flag === "boolean") open[id] = flag;
      for (const [id, share] of Object.entries(fields("shares"))) if (PANE_ID.test(id) && Number.isFinite(share) && share >= SHARE_MIN && share <= SHARE_MAX) shares[id] = share;
      panes[tab] = { open, shares };
    }
    return { check: ["untested", "pending", "seen", "missed"].includes(value?.check) ? value.check : "untested", at: Number.isSafeInteger(value?.at) ? value.at : 0,
      openIn: OPEN_IN.includes(value?.openIn) ? value.openIn : "reuse", activityOnStart: value?.activityOnStart === true, activity: activityState(value?.activity), panes };
  }
  saveDevice(patch, { quiet = false } = {}) {
    this.device = { ...this.device, ...patch };
    try {
      if (typeof this.app.saveLocalStorage === "function") this.app.saveLocalStorage(DEVICE, this.device);
      else globalThis.localStorage?.setItem(`${this.app.appId}-${DEVICE}`, JSON.stringify(this.device));
    } catch { /* The choice holds for this session. */ }
    if (!quiet) this.changed();
  }
  // The person's state on all their devices (namespace "notify"): `t:<id>` a to-do's row read · `a:<key>` a to-do archived
  // at (ms) · `r:<id>` a notice read · `z:<key>` a to-do's banner snoozed until (ms) · `b:<id>` a banner delivered · `ui:tab` the
  // panel's tab · `visit:at` the last visit of My activity (ms). Until the record service gives a device ID, marks live in
  // memory for the session.
  store() { return this.stateStore?.store || (this.memory ||= memoryStore()); }
  ensureStore(api = this.provider()) {
    if (this.stateStore) return this.stateStore.ready;
    let device = null;
    try { device = api?.deviceId?.() || null; } catch { device = null; }
    device ||= deviceIdOf(this.app);
    if (!device) return Promise.resolve(this.store());
    let store;
    try {
      // Busy marks (read notices, delivered banners, snoozes) live 30 days, read to-dos 60; the rest 180, refreshed while
      // their to-do is listed. The last visit never expires.
      store = new ReplicatedState(this.app, { namespace: "notify", device, folder: () => place("state"),
        retentionDays: { default: 180, prefixes: { "r:": 30, "b:": 30, "z:": 31, "t:": 60 } }, forever: ["visit:"],
        onChange: () => { this.changed(); this.schedule(); }, onError: () => this.changed() });
    } catch (error) { this.logger?.warn("notify.state-failed", { error: error?.message || "Error" }); return Promise.resolve(this.store()); }
    // Once loaded, the views and the count show the marks.
    const entry = { store, ready: null };
    entry.ready = store.load().catch(() => {}).then(() => { this.changed(); return store; });
    this.stateStore = entry;
    return entry.ready;
  }
  // The panel's tab follows the person; its panes are this device's (a laptop and a desktop differ in height).
  tab() { return this.store().get("ui:tab") === "notices" ? "notices" : "todo"; }
  setTab(id) { this.store().set("ui:tab", id === "notices" ? "notices" : "todo"); this.changed(); }
  // A pane is open unless the person folded it; the last pane (Archived, Read) is folded unless the person opened it.
  paneOpen(tab, id, last = false) { const value = this.device.panes?.[tab]?.open?.[id]; return typeof value === "boolean" ? value : !last; }
  setPaneOpen(tab, id, open) { this.savePanes(tab, item => ({ ...item, open: { ...item.open, [id]: Boolean(open) } })); }
  paneShare(tab, id) { const value = this.device.panes?.[tab]?.shares?.[id]; return Number.isFinite(value) ? value : 1; }
  setPaneShares(tab, shares) {
    const clean = Object.fromEntries(Object.entries(shares).filter(([id, value]) => PANE_ID.test(id) && Number.isFinite(value)).map(([id, value]) => [id, Math.min(Math.max(value, SHARE_MIN), SHARE_MAX)]));
    this.savePanes(tab, item => ({ ...item, shares: { ...item.shares, ...clean } }));
  }
  savePanes(tab, change) {
    if (!Object.hasOwn(TABS, tab)) return;
    const panes = this.device.panes || {}, item = panes[tab] || { open: {}, shares: {} };
    this.saveDevice({ panes: { ...panes, [tab]: change(item) } }, { quiet: true });
  }
  // The status bar's to-do count: the To-do tab's open rows, accent while some are unread. Hidden while nothing is open;
  // the record service's own count stands in without Notify.
  startCount() {
    const el = this.countEl = this.addStatusBarItem();
    el.classList.add("orbit-notify-status", "mod-clickable"); el.hidden = true;
    el.setAttribute("role", "button"); el.setAttribute("tabindex", "0"); el.setAttribute("data-tooltip-position", "top");
    const open = () => { void this.run(async () => { if (this.tab() !== "todo") this.setTab("todo"); await this.openInbox(); }); };
    this.registerDomEvent(el, "click", open);
    this.registerDomEvent(el, "keydown", event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); open(); } });
    for (const name of ["orbit-notify:changed", "orbit-personal:changed", "orbit-workspace:changed", "orbit-language:changed"]) this.registerEvent(this.app.workspace.on(name, () => this.queueCount()));
  }
  queueCount() { if (!this.active || !this.countEl) return; clearTimeout(this.countTimer); this.countTimer = setTimeout(() => { void this.renderCount(); }, 250); }
  async renderCount() {
    const el = this.countEl, generation = (this.countGeneration = (this.countGeneration || 0) + 1);
    let open = 0, unread = 0;
    try {
      const { rows } = await this.snapshot(), list = this.todoList(rows).open;
      open = list.length; unread = list.filter(row => !this.todoRead(row.id)).length; this.lastCount = { open, unread };
    } catch {
      // The record service is busy for a moment: the count stays as it was instead of flickering.
      ({ open, unread } = this.provider() && this.lastCount ? this.lastCount : { open: 0, unread: 0 });
    }
    if (!this.active || el !== this.countEl || generation !== this.countGeneration) return;
    el.hidden = !open; el.classList.toggle("is-unread", unread > 0);
    el.textContent = t("To-do {count}", { count: open });
    el.setAttribute("aria-label", t("{open} open to-dos, {unread} unread", { open, unread }));
  }
  // One cycle: reads the to-dos, keeps the marks of listed to-dos alive and lets the delivery decide on banners. The views
  // and the status bar hear of a cycle only when it changed something they show.
  async refresh() {
    if (!this.delivery) throw new Error(this.lastError || t("Notification state is unavailable."));
    if (this.refreshing) { this.refreshPending = true; return this.refreshing; }
    const span = this.logger?.span("notify.refresh");
    this.refreshing = (async () => {
      const state = this.delivery.state, error = this.lastError;
      let changed = false;
      do {
        this.refreshPending = false;
        const snapshot = await this.snapshot({ fresh: true });
        // New or changed to-dos start a new epoch (the views draw their rows again); this snapshot serves it.
        if (snapshot.signature !== this.lastSignature) {
          this.lastSignature = snapshot.signature; this.epoch++; changed = true;
          if (this.snapshotMemo?.api === snapshot.api) this.snapshotMemo.epoch = this.epoch;
        }
        this.todoList(snapshot.rows, { record: true });
        // A cycle that got this far clears an earlier failure; a delivery failure in this cycle reports its own.
        this.lastError = "";
        await this.delivery.refresh({ reminders: snapshot.rows });
      } while (this.refreshPending && this.active);
      if (changed || this.delivery.state !== state || error !== this.lastError) this.changed();
    })().finally(() => { this.refreshing = null; span?.end(); });
    return this.refreshing;
  }
  // Banners that failed, of listed to-dos and of notices.
  failures(rows = []) {
    const receipts = this.delivery?.state.receipts || {};
    return [...rows.map(row => row.id), ...(this.delivery?.state.notices || []).map(notice => notice.id)].filter(id => receipts[id]?.status === "failed").length;
  }
  permissionState() {
    const host = globalThis.Notification;
    return typeof host === "function" && ["granted", "denied", "default"].includes(host.permission) ? host.permission : "unsupported";
  }
  // The system can say "granted" while it still hides every banner, so the person confirms once per device.
  bannerState() {
    if (!this.delivery) return "unavailable";
    if (!this.delivery.config.enabled) return "off";
    const access = this.permissionState(), check = this.device.check;
    return access !== "granted" ? access : check === "seen" ? "confirmed" : ["pending", "missed"].includes(check) ? check : "untested";
  }
  async requestPermission() {
    const result = await this.notifier.requestPermission();
    if (!result.ok) throw new Error(notifierText(result));
    this.lastError = "";
    try { await this.retry(); } catch { /* The next cycle tries again. */ }
  }
  async sendTest() {
    if (this.permissionState() === "default") { const granted = await this.notifier.requestPermission(); if (!granted.ok) throw new Error(notifierText(granted)); }
    const result = this.notifier.notify({ title: "Orbit", body: t("This is a test banner from Orbit. If you can read it, banners work on this device."), tag: "orbit-test" });
    if (!result.ok) throw new Error(notifierText(result));
    this.saveDevice({ check: "pending", at: Date.now() });
  }
  confirmBanner(seen) { this.saveDevice({ check: seen ? "seen" : "missed", at: Date.now() }); }
  openSystemSettings() {
    const url = SETTINGS_URL[platform()];
    if (!url) throw new Error(t("Allow Obsidian in your system notification settings."));
    let shell = null;
    try { shell = require("electron")?.shell; } catch { shell = null; }
    if (typeof shell?.openExternal === "function") return shell.openExternal(url);
    window.open(url);
  }
  openSettings() {
    const settings = this.app.setting;
    if (typeof settings?.open !== "function") throw new Error(t("Open Settings → Orbit Notify."));
    settings.open(); settings.openTabById?.(this.manifest.id);
  }
  async retry() {
    if (!this.delivery) throw new Error(this.lastError || t("Notification state is unavailable."));
    const { rows } = await this.snapshot();
    await this.delivery.retry(rows); await this.refresh();
  }
  async snooze(id, milliseconds) {
    if (!this.delivery) throw new Error(this.lastError || t("Notification state is unavailable."));
    const { rows } = await this.snapshot();
    const until = await this.delivery.snooze(id, milliseconds, rows), row = rows.find(item => item.id === id);
    // Every device of the person holds the to-do's banner until then, a task's row of the next day too.
    if (row) this.store().set(`z:${this.todoKey(row)}`, until);
    this.changed();
  }
  // Completes a task of the task list through the record service, guarded by the task as it is now.
  async completeTask(id) {
    const api = this.provider();
    if (!this.current(api)) throw new Error(t("Orbit Personal is still starting. Try again in a moment."));
    const task = record(api, "task", id);
    if (!task) throw new Error(t("This task is no longer available."));
    await api.request({ operation: "task.update", id, patch: { status: "done" }, expectedHeads: task.heads });
  }
  // What a banner names: the task's or the page's title, or the first page or task of a notice; and one line of context.
  bannerFacts(row, notice) {
    const api = this.provider();
    if (notice) {
      const first = row.paths[0], task = !first && row.tasks[0] ? record(api, "task", row.tasks[0]) : null, more = row.paths.length + row.tasks.length - 1;
      return { item: first ? basename(first) : task?.values?.title || "", context: more > 0 ? [{ text: t("+{count} more", { count: more }) }] : [] };
    }
    if (row.kind === "page") return { item: row.title, context: [] };
    const values = record(api, "task", row.targetId)?.values || {}, context = [];
    if (row.due) context.push({ text: t("Due {date}", { date: dueText(row.due) }) });
    const priority = priorityChip(values.priority);
    if (priority) context.push({ text: priority.text });
    return { item: values.title || row.title, context };
  }
  // The requests of agents, which agent.mjs routes here for every notify.* operation. Their messages are for agents and
  // stay in English.
  async request(input) {
    if (!input || typeof input !== "object" || Array.isArray(input) || typeof input.operation !== "string") throw new Error("Provide a JSON request object with an operation.");
    const fields = allowed => {
      const unknown = Object.keys(input).filter(key => !allowed.includes(key));
      if (unknown.length) throw new Error(`Unknown ${input.operation} fields: ${unknown.join(", ")}.`);
    };
    switch (input.operation) {
      case "notify.review": fields(REVIEW_FIELDS); return this.reviewRequest(input);
      case "notify.list": fields(["operation"]); return this.listRequest();
      case "notify.read":
        fields(["operation", "ids", "read"]);
        if (input.read !== undefined && typeof input.read !== "boolean") throw new Error("read must be true or false.");
        return this.markReadIds(input.ids, input.read !== false);
      case "notify.stats": fields(["operation", "days", "keywords"]); return this.statsRequest(input);
      default: throw new Error(`Unknown Orbit Notify operation: ${input.operation}`);
    }
  }
  // An agent's notice: what it did (`summary`, 1–200 characters) and the pages (`paths`) and tasks (`tasks`, task IDs) to
  // look at, up to 20 each. `key` names the notice, so a repeated request is recognized; without it the summary, pages
  // and tasks do. Resolves { id, status }: submitted (a banner went out), folded (an earlier banner covers it), pending (it
  // waits for the next cycle), disabled (banners are off), failed (the system showed no banner) or duplicate.
  async reviewRequest(input) {
    if (!this.delivery) throw new Error("Orbit Notify is not loaded, so no notice was recorded.");
    const api = this.provider();
    if (!this.current(api)) throw new Error("Orbit Personal is not ready yet, so no notice was recorded. Try again in a moment.");
    const summary = typeof input.summary === "string" ? input.summary.replace(/[\u0000-\u001f\u007f-\u009f]/g, " ").trim() : "";
    if (!summary || summary.length > SUMMARY_CHARS) throw new Error(`summary must be 1–${SUMMARY_CHARS} characters.`);
    const list = (name, max) => {
      const value = input[name] ?? [];
      if (!Array.isArray(value) || value.length > LIST_MAX || value.some(item => typeof item !== "string" || !item || item.length > max) || new Set(value).size !== value.length) {
        throw new Error(`${name} must be a list of at most ${LIST_MAX} unique, non-empty strings.`);
      }
      return [...value];
    };
    const paths = list("paths", PATH_CHARS), tasks = list("tasks", ID_CHARS);
    for (const path of paths) {
      const file = this.app.vault.getAbstractFileByPath(path);
      if (!(file instanceof TFile) || file.extension !== "md" || file.path !== path || !this.allowed(path)) throw new Error(`Page is missing or not a page Orbit opens: ${path}`);
    }
    for (const id of tasks) if (!api.get("task", id)) throw new Error(`Task not found: ${id}`);
    if (input.key !== undefined && (typeof input.key !== "string" || !/^[A-Za-z0-9._:-]{1,128}$/.test(input.key))) throw new Error("key must be 1–128 characters from A–Z, a–z, 0–9, '.', '_', ':' and '-'.");
    const id = noticeId(input.key !== undefined ? ["key", input.key] : [paths, tasks, summary]);
    const result = await this.delivery.ingest({ id, group: noticeGroup(id, paths), at: Date.now(), summary, paths, tasks });
    if (result.status === "duplicate") return { id, status: "duplicate" };
    this.changed();
    try { await this.refresh(); } catch { /* The notice waits; the next cycle delivers it. */ }
    const status = this.delivery.receipt(id)?.status;
    return { id, status: ["submitted", "folded", "failed"].includes(status) ? status : this.delivery.config.enabled ? "pending" : "disabled" };
  }
  // To-dos and notices without text (no titles, no summaries): each names its section, read and archive marks and its
  // banner's status. `error` says why the to-dos are missing while the record service cannot list them.
  async listRequest() {
    let rows = [], error = "";
    try { ({ rows } = await this.snapshot()); } catch (failure) { error = failure?.message || "The to-dos are unavailable."; }
    const receipts = this.delivery?.state.receipts || {}, lists = this.todoList(rows), now = Date.now();
    const todo = [...lists.open, ...lists.archived].map(row => {
      const receipt = receipts[row.id], archived = row.archivedAt !== undefined;
      return { id: row.id, kind: row.kind, targetId: row.targetId, category: row.category || "", reason: row.reason, due: row.due || "", ...(row.review ? { review: row.review } : {}),
        section: archived ? "archived" : todoSection(row), read: this.todoRead(row.id), archived, delivery: receipt?.status || "",
        ...(receipt?.status === "snoozed" && receipt.until > now ? { snoozedUntil: receipt.until } : {}) };
    });
    const notices = this.noticeList().map(notice => ({ id: notice.id, at: notice.at, paths: notice.paths, tasks: notice.tasks, section: noticeSection(notice), read: notice.read, delivery: notice.delivery }));
    return { todo, notices, ...(error ? { error } : {}) };
  }
  // Read marks of to-dos and notices (notify.read): { updated }, how many marks changed.
  async markReadIds(ids, read = true) {
    if (!Array.isArray(ids) || !ids.length || ids.length > 500 || ids.some(id => typeof id !== "string" || !HASH.test(id))) throw new Error("ids must be a list of 1–500 to-do or notice IDs.");
    let rows = [];
    try { ({ rows } = await this.snapshot()); } catch { rows = []; }
    const wanted = [...new Set(ids)], notices = new Map(this.noticeList().map(notice => [notice.id, notice])), lists = this.todoList(rows);
    const todos = new Set([...lists.open, ...lists.archived].map(row => row.id));
    const noticeIds = wanted.filter(id => notices.has(id) && notices.get(id).read !== read), todoIds = wanted.filter(id => todos.has(id) && this.todoRead(id) !== read);
    if (noticeIds.length) this.markNotices(noticeIds, read);
    if (todoIds.length) this.markTodos(todoIds, read);
    return { updated: noticeIds.length + todoIds.length };
  }
  // Obsidian's unload of a plugin (a reload, an update, the plugin switched off) first closes the plugin's views and calls
  // onunload only after that, so a closing view still sees `active`. `unloading` is set before anything closes: a reload
  // or an unload never marks My activity as seen. The statistics count the open batches before anything is released,
  // whatever order Obsidian releases the registrations in (the change log's own release comes after).
  unload() {
    this.unloading = true;
    try { this.changeStats?.finish(); } catch (error) { this.logger?.warn("notify.change-stats", { error: error?.name || "Error" }); }
    return super.unload();
  }
  onunload() {
    void this.logger?.dispose().catch(() => {});
    this.active = false; clearTimeout(this.timer); clearTimeout(this.countTimer); this.countEl = null;
    // A read that still waits for the change log's start ends now (startedLog rejects).
    this.logStarted?.();
    this.delivery?.dispose(); this.notifier?.dispose(); this.announce?.cancel(); this.api = undefined;
    // Pending marks are written before the plugin goes.
    void this.stateStore?.store?.dispose?.(); this.stateStore = null;
    // The panel's leaves stay where they are: Obsidian opens them again when the plugin loads again. The record service
    // shows its own reminder count again (the api is gone now).
    this.app.workspace.trigger("orbit-notify:changed");
  }
};
// The plugin's parts: the lists (todos.js), where rows open (navigate.js), My activity (activity-view.js) and the
// statistics (stats-data.js) are methods of the plugin, defined in their own files.
for (const part of [Lists, Navigation, Activity, Stats]) {
  for (const name of Object.getOwnPropertyNames(part.prototype)) if (name !== "constructor") Object.defineProperty(module.exports.prototype, name, Object.getOwnPropertyDescriptor(part.prototype, name));
}
