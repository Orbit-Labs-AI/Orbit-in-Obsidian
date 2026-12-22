"use strict";
const { Modal } = require("obsidian");
const { digest } = require("../../../../orbit-core/markdown/markdown");
const { t } = require("../../../../orbit-core/runtime/i18n");
const kit = require("../../../../orbit-core/ui/ui-kit");
const { revealInNote } = require("../../../core/reveal");
const { ReplicatedState } = require("../../../../orbit-core/storage/account-state");
const { place } = require("../../../core/store-layout");
const { WAITING } = require("../../../core/review-state");

const DAY = 86400000;
const dateKey = date => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
const titleOf = path => String(path).split("/").at(-1).replace(/\.md$/i, "");
const NAMESPACE = "personal";
const RECEIPT = Object.freeze({ shown: "reminder.shown:", acknowledged: "reminder.ack:" });
const SINCE = "review.since:";
const TOUCH_AFTER = 60 * DAY, MIGRATE_MAX = 5000, LEGACY_DAYS = 90;
const LOAD_WAIT_MS = 5000;
const PENDING = Symbol("pending");

function collectReminders({ tasks = [], pages = [], now = new Date() } = {}) {
  const today = dateKey(now), soon = new Date(now);
  soon.setDate(soon.getDate() + 3);
  const last = dateKey(soon), rows = [];
  for (const record of tasks) {
    const values = record?.values || {};
    if (record?.nativeKind !== "task" || values.archived || values.status === "done" || values.status === "canceled") continue;
    const due = typeof values.due === "string" ? values.due : "";
    if (!due || due > last) continue;
    const reason = due < today ? "Overdue" : "Due soon";
    rows.push({ id: digest(JSON.stringify(["deadline", record.id, reason, due, today])), kind: "task", targetId: record.id, reason, category: "deadline",
      title: values.title || t("Untitled"), sourcePath: record.source?.path || values.note || "", due });
  }
  for (const page of pages) {
    if (typeof page?.path !== "string" || !WAITING.includes(page.state)) continue;
    rows.push({ id: digest(JSON.stringify(["page-review", page.path, page.state, page.since || 0])), kind: "page", targetId: page.path,
      reason: page.state === "revised" ? "Revised page waits for review" : "Page waits for review", category: "page-review",
      title: titleOf(page.path), sourcePath: page.path, due: "", review: page.state });
  }
  return rows;
}

const pluginApi = (app, id) => { const api = app.plugins?.plugins?.[id]?.api; return api?.version === 1 ? api : null; };
async function revealPage(app, path, options) {
  return revealInNote(app, { path }, options);
}
async function openTask(app, id) {
  const board = pluginApi(app, "orbit-board");
  if (typeof board?.openTask !== "function") throw new Error(t("Enable Orbit Board to open this task."));
  return board.openTask(id);
}
async function openReminderTarget(app, row, { newLeaf, leaf } = {}, options = undefined) {
  const reveal = options ?? (newLeaf !== undefined || leaf ? { ...(newLeaf !== undefined ? { newLeaf } : {}), ...(leaf ? { leaf } : {}) } : undefined);
  if (row?.kind === "page") return revealPage(app, row.targetId, reveal);
  if (row?.kind === "task") return openTask(app, row.targetId);
  throw new Error(t("Orbit cannot open this reminder."));
}

class ReminderService {
  constructor(plugin) {
    this.plugin = plugin; this.app = plugin.app; this.disposed = false; this.started = false;
    this.state = { schema: 1, shown: {}, acknowledged: {} }; this.queue = Promise.resolve(); this.modals = new Set();
    this.store = null; this.storeOpened = false; this.storeReady = false; this.storeLoad = null; this.legacyBlocked = false;
    this.marks = new Map();
    this.listedPages = new Set();
  }
  get path() { return `${this.app.vault.configDir}/plugins/orbit-personal/reminders.json`; }
  async readLegacy() {
    const adapter = this.app.vault.adapter;
    try {
      if (!await adapter.exists(this.path)) return;
      const state = JSON.parse(await adapter.read(this.path));
      if (state.schema !== 1 || ![state.shown, state.acknowledged].every(map => map && typeof map === "object" && !Array.isArray(map)
        && Object.entries(map).every(([id, time]) => /^[a-f0-9]{64}$/.test(id) && Number.isFinite(time)))) throw new Error("invalid");
      this.state = state;
      this.plugin.setIssue?.("reminder-receipts", null);
    } catch {
      this.legacyBlocked = true;
      this.plugin.setIssue?.("reminder-receipts", new Error(t("Orbit could not read the earlier reminder receipts in {path}; the file is kept as it is.", { path: this.path })));
    }
  }
  async start() {
    if (this.started || this.disposed) return;
    await this.readLegacy();
    this.stateStore();
    if (this.storeLoad) {
      let timer;
      await Promise.race([this.storeLoad, new Promise(resolve => { timer = setTimeout(resolve, LOAD_WAIT_MS); })]);
      clearTimeout(timer);
    }
    if (this.disposed) return;
    this.started = true;
    for (const event of ["orbit-workspace:changed", "orbit-personal:changed", "orbit-reviews:changed"]) this.plugin.registerEvent(this.app.workspace.on(event, () => {
      for (const modal of this.modals) modal.render();
      this.schedule();
    }));
    this.plugin.registerEvent(this.app.workspace.on("orbit-notify:changed", () => { this.syncVisibility(); this.schedule(); }));
    const properties = this.app.metadataCache?.on?.("changed", (file, _data, cache) => { if (this.reviewRelevant(file?.path, cache?.frontmatter)) this.schedule(); });
    if (properties) this.plugin.registerEvent(properties);
    for (const name of ["delete", "rename"]) this.plugin.registerEvent(this.app.vault.on(name, (file, oldPath) => { if (this.listedPages.has(file?.path) || this.listedPages.has(oldPath)) this.schedule(); }));
    this.plugin.registerInterval(setInterval(() => this.schedule(), 60000));
    this.status = this.plugin.addStatusBarItem();
    this.status.addClass?.("orbit-personal-reminders"); this.syncVisibility();
    this.status.setAttribute("role", "button"); this.status.setAttribute("tabindex", "0");
    this.plugin.registerDomEvent(this.status, "click", () => { void this.show().catch(error => this.failed(error)); });
    this.plugin.registerDomEvent(this.status, "keydown", event => {
      if (["Enter", " "].includes(event.key)) { event.preventDefault(); void this.show().catch(error => this.failed(error)); }
    });
    this.schedule();
  }
  failed(error) {
    if (typeof this.plugin.notifyError === "function") this.plugin.notifyError(error);
    else console.error("Orbit reminders", error);
  }
  reviewRelevant(path, frontmatter) {
    return this.listedPages.has(path) || Boolean(frontmatter && (frontmatter.status === "review" || Object.hasOwn(frontmatter, "orbit_review")));
  }
  notifyRunning() {
    const plugins = this.app?.plugins, notify = plugins?.plugins?.["orbit-notify"];
    return Boolean(notify?.api?.version === 1 && (!plugins.enabledPlugins?.has || plugins.enabledPlugins.has("orbit-notify")));
  }
  syncVisibility() {
    if (!this.status) return;
    const hidden = this.notifyRunning();
    if (this.status.hidden !== hidden) this.status.hidden = hidden;
  }
  assertAvailable() {
    if (this.disposed || !this.started || this.stateStore() === PENDING) throw new Error(t("Local reminders are not ready."));
    const scan = this.plugin.workspaceService;
    if (this.plugin.settingsTrusted === false || scan?.scopeError || scan?.diagnostics?.length) throw new Error(t("Resolve the problems shown in Orbit's status before reading reminders."));
  }
  list() {
    this.assertAvailable();
    const tasks = this.plugin.api.list("task");
    let reviews = [], read = true;
    try { reviews = this.plugin.reviewService?.list?.() || []; } catch { reviews = []; read = false; }
    const waiting = new Set(reviews.filter(row => row.waiting).map(row => row.path));
    if (read) for (const path of this.listedPages || []) if (!waiting.has(path)) this.reviewStarted(path);
    const pages = reviews.filter(row => row.waiting).map(row => ({ path: row.path, state: row.state, since: this.since(row.path) }));
    if (read) this.listedPages = waiting;
    return collectReminders({ tasks, pages }).map(row => ({ ...row, acknowledged: Boolean(this.receipt("acknowledged", row.id)) }));
  }
  schedule() {
    if (this.disposed || !this.started) return;
    if (this.notifyRunning() && !this.modals.size) { clearTimeout(this.timer); this.syncVisibility(); return; }
    clearTimeout(this.timer); this.timer = setTimeout(() => { void this.refresh().catch(error => {
      this.lastError = error.message;
      this.syncVisibility(); this.status?.setText(t("Reminders unavailable"));
      this.status?.setAttribute("title", t(error.message));
      for (const modal of this.modals) modal.render();
    }); }, 500);
  }

  stateStore() {
    if (this.disposed) return null;
    if (!this.storeOpened) this.openStore();
    return this.store ? (this.storeReady ? this.store : PENDING) : null;
  }
  openStore() {
    this.storeOpened = true;
    let device = null;
    try { device = this.plugin.deviceId?.() || null; } catch { device = null; }
    if (!device || !this.app?.vault) return;
    let store;
    try {
      store = new ReplicatedState(this.app, {
        namespace: NAMESPACE, device, folder: () => place("state"), forever: ["onboarding.v1"], onChange: () => this.remoteChanged(),
        onError: error => this.plugin.logger?.warn?.("reminders.store-failed", { error: error.code || error.name }),
        onReadRecovery: () => { if (this.store === store && !this.storeReady && !this.disposed) this.loadStore(store, device); },
      });
    }
    catch (error) { console.error("Orbit reminders", error); return; }
    this.store = store;
    this.loadStore(store, device);
  }
  loadStore(store, device) {
    this.storeLoad = store.load().then(() => {
      if (this.store !== store || this.disposed) return;
      this.plugin.setIssue?.("reminder-state", null);
      this.migrate(store, device);
      this.storeReady = true;
      this.remoteChanged();
    }, error => {
      if (this.store !== store || this.disposed) return;
      this.plugin.setIssue?.("reminder-state", new Error(t(error.message)));
    });
  }
  migrate(store, device) {
    const marker = `reminders.migrated:${device}`;
    if (this.legacyBlocked || store.has(marker)) return;
    const values = {}, oldest = Date.now() - LEGACY_DAYS * DAY;
    for (const kind of ["shown", "acknowledged"]) {
      const entries = Object.entries(this.state[kind] || {}).filter(([, time]) => time > oldest).sort((a, b) => b[1] - a[1]).slice(0, MIGRATE_MAX);
      for (const [id, time] of entries) if (!store.has(RECEIPT[kind] + id)) values[RECEIPT[kind] + id] = Math.floor(time);
    }
    values[marker] = Date.now();
    try { store.setMany(values); } catch (error) { console.error("Orbit reminders", error); }
  }
  remoteChanged() {
    if (this.disposed) return;
    for (const modal of this.modals) modal.render();
    this.schedule();
    this.plugin.changed?.(true);
  }
  receipt(kind, id) {
    const store = this.storeReady ? this.store : null;
    if (store) { const value = store.get(RECEIPT[kind] + id); return Number.isFinite(value) ? value : 0; }
    return this.state[kind]?.[id] || 0;
  }
  legacyRetired() {
    let device = null;
    try { device = this.plugin.deviceId?.() || null; } catch { device = null; }
    return Boolean(device && this.storeReady && this.store?.has(`reminders.migrated:${device}`));
  }
  since(path) {
    const key = SINCE + digest(path), stored = this.storeReady ? this.store.get(key) : undefined, own = this.marks.get(key);
    return Math.max(Number.isSafeInteger(stored) && stored > 0 ? stored : 0, own || 0);
  }
  reviewStarted(path) {
    if (this.disposed || typeof path !== "string" || !path) return;
    const key = SINCE + digest(path), at = Date.now(), write = store => { try { store.setMany({ [key]: at }); } catch (error) { console.error("Orbit reminders", error); } };
    this.marks.set(key, at);
    const store = this.stateStore();
    if (store === PENDING) { const loading = this.store; void this.storeLoad?.then(() => { if (this.store === loading && this.storeReady) write(loading); }); }
    else if (store) write(store);
  }
  async record(kind, ids, { wait = false } = {}) {
    let store = this.stateStore();
    if (store === PENDING) {
      if (!wait) return false;
      const pending = this.store;
      await pending.retryLoad();
      await this.storeLoad;
      store = this.store === pending && this.storeReady ? pending : this.stateStore();
      if (store === PENDING) throw new Error(t("Local reminders are not ready."));
    }
    const time = Date.now();
    if (store) {
      store.setMany(Object.fromEntries(ids.map(id => [RECEIPT[kind] + id, time])));
      if (wait) await store.flush();
      return true;
    }
    for (const id of ids) this.state[kind][id] = time;
    await this.save();
    return true;
  }
  keepAlive(rows) {
    const store = this.storeReady ? this.store : null, now = Date.now();
    if (!store) return;
    for (const row of rows || []) {
      const keys = [RECEIPT.shown + row.id, RECEIPT.acknowledged + row.id, ...(row.kind === "page" && typeof row.targetId === "string" ? [SINCE + digest(row.targetId)] : [])];
      for (const key of keys) if (store.has(key) && now - store.stamp(key) > TOUCH_AFTER) store.touch(key);
    }
  }
  save() {
    if (this.legacyBlocked) return Promise.resolve();
    const operation = this.queue.then(async () => {
      for (const name of ["shown", "acknowledged"]) this.state[name] = Object.fromEntries(Object.entries(this.state[name])
        .filter(([, time]) => Date.now() - time < 90 * DAY).sort((a, b) => b[1] - a[1]).slice(0, 10000));
      await this.app.vault.adapter.write(this.path, `${JSON.stringify(this.state, null, 2)}\n`);
    });
    this.queue = operation.catch(() => {}); return operation;
  }
  async refresh() {
    const rows = this.list(), pending = rows.filter(row => !row.acknowledged); this.lastError = "";
    this.keepAlive(rows);
    this.syncVisibility(); this.status?.setText(t("Reminders: {count}", { count: pending.length }));
    for (const modal of this.modals) modal.render();
    if (!this.plugin.settings?.remindersEnabled) return;
    const unseen = pending.filter(row => !this.receipt("shown", row.id));
    if (!unseen.length) return;
    this.status?.setAttribute("title", t("Orbit: {count} new reminder(s). Open Show my reminders to review them.", { count: unseen.length }));
    await this.record("shown", unseen.map(row => row.id));
  }
  async acknowledge(id) {
    const row = this.list().find(item => item.id === id);
    if (!row) throw new Error(t("Reminder changed or disappeared; refresh before acknowledging it."));
    await this.record("acknowledged", [id], { wait: true }); this.schedule();
    return { id, acknowledged: true, deviceLocal: !this.store };
  }
  async open(row) {
    const current = this.list().find(item => item.id === row?.id);
    if (!current) throw new Error(t("Reminder changed or disappeared; refresh before opening it."));
    await openReminderTarget(this.app, current);
  }
  async show() {
    if (this.disposed || !this.started) throw new Error(t("Local reminders are not ready."));
    const notify = this.app.plugins?.plugins?.["orbit-notify"]?.api;
    if (notify?.version === 1 && typeof notify.open === "function") { await notify.open(); return; }
    const modal = new ReminderModal(this); this.modals.add(modal); modal.open();
  }
  dispose() {
    this.disposed = true; clearTimeout(this.timer);
    if (this.store) { void this.store.dispose(); this.store = null; this.storeReady = false; }
    for (const modal of [...this.modals]) modal.close(); this.status?.remove();
  }
}
class ReminderModal extends Modal {
  constructor(service) { super(service.app); this.service = service; }
  onOpen() { this.render(); }
  render() {
    this.contentEl.replaceChildren(); this.contentEl.createEl("h2", { text: t("My reminders") });
    this.contentEl.createEl("p", { text: t("Your reminders. Acknowledging one archives it on all your devices after they sync.") });
    let rows;
    const late = row => row.reason === "Overdue";
    try {
      rows = this.service.list().filter(row => !row.acknowledged)
        .sort((a, b) => Number(late(b)) - Number(late(a)) || String(a.due || "9").localeCompare(String(b.due || "9")) || String(a.title).localeCompare(String(b.title)));
    }
    catch (error) { this.contentEl.createEl("p", { cls: "orbit-personal-inline-error", text: t(error.message) }); return; }
    if (!rows.length) this.contentEl.createEl("p", { text: t("No pending reminders.") });
    for (const row of rows.slice(0, 200)) {
      const item = this.contentEl.createDiv({ cls: "orbit-reminder" });
      item.createEl("h3", { text: row.title });
      item.createEl("p", { text: `${t(row.reason)}${row.due ? ` · ${row.due}` : ""}` });
      const error = item.createDiv({ cls: "orbit-personal-inline-error", attr: { role: "alert" } });
      const actions = item.createDiv({ cls: "orbit-ui-toolbar orbit-reminder-actions" });
      for (const [label, action, variant] of [["Open item", () => this.service.open(row), ""], ["Acknowledge", () => this.service.acknowledge(row.id), "quiet"]]) {
        const button = kit.button(actions, { label: t(label), variant, size: "small" });
        button.addEventListener("click", () => { button.disabled = true; error.setText(""); void action().then(() => this.render()).catch(failure => { button.disabled = false; error.setText(t(failure.message)); }); });
      }
    }
    if (rows.length > 200) this.contentEl.createEl("p", { text: t("Showing the first 200 reminders. Acknowledge reviewed items to see more.") });
  }
  onClose() { this.service.modals.delete(this); this.contentEl.replaceChildren(); }
}

module.exports = { ReminderService, collectReminders, openReminderTarget, revealPage };
