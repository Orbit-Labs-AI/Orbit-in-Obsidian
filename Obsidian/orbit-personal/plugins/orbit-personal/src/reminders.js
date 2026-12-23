"use strict";
const { Modal } = require("obsidian");
const { digest } = require("../../../../orbit-core/markdown/markdown");
const { t } = require("../../../../orbit-core/runtime/i18n");
const kit = require("../../../../orbit-core/ui/ui-kit");
const { revealInNote } = require("../../../core/reveal");
const { ReplicatedState } = require("../../../../orbit-core/storage/account-state");
const { place } = require("../../../core/store-layout");
const { WAITING } = require("../../../core/review-state");

const DAY = 86400000, NAMESPACE = "personal", SINCE = "review.since:", TOUCH_AFTER = 60 * DAY, LOAD_WAIT_MS = 5000, PENDING = Symbol("pending");
const RECEIPT = Object.freeze({ shown: "reminder.shown:", acknowledged: "reminder.ack:" });
const dateKey = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const titleOf = p => String(p).split("/").at(-1).replace(/\.md$/i, "");
const pluginApi = (app, id) => { const api = app.plugins?.plugins?.[id]?.api; return api?.version === 1 ? api : null; };
const sharedRouter = app => app?.[Symbol.for("orbit.shared.v1")]?.router || null;

function collectReminders({ tasks = [], pages = [], choices = [], now = new Date() } = {}) {
  const today = dateKey(now), soon = new Date(now);
  soon.setDate(soon.getDate() + 3);
  const last = dateKey(soon), rows = [];
  for (const r of tasks) {
    const v = r?.values || {};
    if (r?.nativeKind !== "task" || v.archived || v.status === "done" || v.status === "canceled") continue;
    const due = typeof v.due === "string" ? v.due : "";
    if (!due || due > last) continue;
    const reason = due < today ? "Overdue" : "Due soon";
    rows.push({ id: digest(JSON.stringify(["deadline", r.id, reason, due, today])), kind: "task", targetId: r.id, reason, category: "deadline",
      title: v.title || t("Untitled"), sourcePath: r.source?.path || v.note || "", due });
  }
  for (const p of pages) {
    if (typeof p?.path !== "string" || !WAITING.includes(p.state)) continue;
    rows.push({ id: digest(JSON.stringify(["page-review", p.path, p.state, p.since || 0])), kind: "page", targetId: p.path,
      reason: p.state === "revised" ? "Revised page waits for review" : "Page waits for review", category: "page-review", title: titleOf(p.path),
      sourcePath: p.path, due: "", review: p.state });
  }
  for (const c of choices) {
    if (!c || c.deleted || c.status === "archived" || !c.revisitAt || c.revisitAt > last) continue;
    const reason = c.revisitAt < today ? "Overdue" : "Due soon";
    rows.push({ id: digest(JSON.stringify(["choice-revisit", c.id, c.revisitAt, today])), kind: "choice", targetId: c.id, reason,
      category: "choice-revisit", title: c.title || t("Untitled"), sourcePath: c.links?.notes?.[0] || "", due: c.revisitAt });
  }
  return rows;
}
const revealPage = (app, p, opts) => revealInNote(app, { path: p }, opts);
async function openBoardItem(app, route, method, id) {
  const router = sharedRouter(app);
  if (router?.has?.(route)) return router.open(route, { id });
  const board = pluginApi(app, "orbit-board");
  if (typeof board?.[method] !== "function") throw new Error(t("Enable Orbit Board to open this task."));
  return board[method](id);
}
async function openReminderTarget(app, row, { newLeaf, leaf } = {}, options = undefined) {
  const reveal = options ?? (newLeaf !== undefined || leaf ? { ...(newLeaf !== undefined ? { newLeaf } : {}), ...(leaf ? { leaf } : {}) } : undefined);
  if (row?.kind === "page") return revealPage(app, row.targetId, reveal);
  if (row?.kind === "task") return openBoardItem(app, "board.openTask", "openTask", row.targetId);
  if (row?.kind === "choice") return openBoardItem(app, "board.openChoice", "openChoice", row.targetId);
  throw new Error(t("Orbit cannot open this reminder."));
}

class ReminderService {
  constructor(plugin) {
    Object.assign(this, { plugin, app: plugin.app, disposed: false, started: false, modals: new Set(), store: null, storeOpened: false,
      storeReady: false, storeLoad: null, marks: new Map(), listedPages: new Set(), fallback: { shown: {}, acknowledged: {} } });
  }
  async start() {
    if (this.started || this.disposed) return;
    this.stateStore();
    if (this.storeLoad) {
      let timer;
      await Promise.race([this.storeLoad, new Promise(r => { timer = setTimeout(r, LOAD_WAIT_MS); })]);
      clearTimeout(timer);
    }
    if (this.disposed) return;
    this.started = true;
    for (const ev of ["orbit-workspace:changed", "orbit-personal:changed", "orbit-reviews:changed", "orbit-choices:changed"]) {
      this.plugin.registerEvent(this.app.workspace.on(ev, () => { for (const m of this.modals) m.render(); this.schedule(); }));
    }
    this.plugin.registerEvent(this.app.workspace.on("orbit-notify:changed", () => { this.syncVisibility(); this.schedule(); }));
    this.plugin.registerInterval(setInterval(() => this.schedule(), 60000));
    this.status = this.plugin.addStatusBarItem();
    this.status.addClass?.("orbit-personal-reminders");
    this.syncVisibility();
    this.status.setAttribute("role", "button");
    this.status.setAttribute("tabindex", "0");
    const open = () => { void this.show().catch(e => this.plugin.notifyError?.(e)); };
    this.plugin.registerDomEvent(this.status, "click", open);
    this.plugin.registerDomEvent(this.status, "keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); } });
    this.schedule();
  }
  notifyRunning() {
    const plugins = this.app?.plugins, notify = plugins?.plugins?.["orbit-notify"];
    return Boolean(notify?.api?.version === 1 && (!plugins.enabledPlugins?.has || plugins.enabledPlugins.has("orbit-notify")));
  }
  syncVisibility() { if (this.status) this.status.hidden = this.notifyRunning(); }
  assertAvailable() {
    if (this.disposed || !this.started || this.stateStore() === PENDING) throw new Error(t("Local reminders are not ready."));
    const scan = this.plugin.workspaceService;
    if (this.plugin.settingsTrusted === false || scan?.scopeError
      || scan?.diagnostics?.length) throw new Error(t("Resolve the problems shown in Orbit's status before reading reminders."));
  }
  list() {
    this.assertAvailable();
    const tasks = this.plugin.api.list("task"), choices = this.plugin.choiceService?.revisitDue?.() || [];
    let reviews = [], ok = true;
    try { reviews = this.plugin.reviewService?.list?.() || []; } catch { ok = false; }
    const waiting = new Set(reviews.filter(r => r.waiting).map(r => r.path));
    if (ok) for (const p of this.listedPages) if (!waiting.has(p)) this.reviewStarted(p);
    if (ok) this.listedPages = waiting;
    const pages = reviews.filter(r => r.waiting).map(r => ({ path: r.path, state: r.state, since: this.since(r.path) }));
    return collectReminders({ tasks, pages, choices }).map(r => ({ ...r, acknowledged: Boolean(this.receipt("acknowledged", r.id)) }));
  }
  schedule() {
    if (this.disposed || !this.started) return;
    if (this.notifyRunning() && !this.modals.size) { clearTimeout(this.timer); this.syncVisibility(); return; }
    clearTimeout(this.timer);
    this.timer = setTimeout(() => { void this.refresh().catch(e => { this.syncVisibility(); this.status?.setText(t("Reminders unavailable")); this.status?.setAttribute("title",
      t(e.message)); for (const m of this.modals) m.render(); }); }, 500);
  }
  stateStore() {
    if (this.disposed) return null;
    if (!this.storeOpened) {
      this.storeOpened = true;
      let device = null; try { device = this.plugin.deviceId?.() || null; } catch {}
      if (device && this.app?.vault) {
        try {
          const s = new ReplicatedState(this.app, { namespace: NAMESPACE, device, folder: () => place("state"), forever: ["onboarding.v1"],
            onChange: () => this.remoteChanged(), onError: error => this.plugin.logger?.warn?.("reminders.store-failed", { error: error.code || error.name }),
            onReadRecovery: () => { if (this.store === s && !this.storeReady && !this.disposed) this.loadStore(s); } });
          this.store = s;
          this.loadStore(s);
        } catch {}
      }
    }
    return this.store ? (this.storeReady ? this.store : PENDING) : null;
  }
  loadStore(store) {
    this.storeLoad = store.load().then(() => {
      if (this.store !== store || this.disposed) return;
      this.plugin.setIssue?.("reminder-state", null);
      this.storeReady = true;
      this.remoteChanged();
    }, error => {
      if (this.store !== store || this.disposed) return;
      this.plugin.setIssue?.("reminder-state", new Error(t(error.message)));
    });
  }
  remoteChanged() { if (this.disposed) return; for (const m of this.modals) m.render(); this.schedule(); this.plugin.changed?.(true); }
  receipt(k, id) {
    const s = this.storeReady ? this.store : null;
    if (s) {
      const v = s.get(RECEIPT[k] + id);
      return Number.isFinite(v) ? v : 0;
    } return this.fallback[k][id] || 0;
    }
  since(p) { const k = SINCE + digest(p), s = this.storeReady ? this.store.get(k) : undefined;
  return Math.max(Number.isSafeInteger(s) && s > 0 ? s : 0, this.marks.get(k) || 0);
  }
  reviewStarted(p) {
    if (this.disposed || typeof p !== "string" || !p) return;
    const k = SINCE + digest(p), at = Date.now(), write = s => { try { s.setMany({ [k]: at }); } catch {} };
    this.marks.set(k, at);
    const s = this.stateStore();
    if (s === PENDING) {
      const loading = this.store;
      void this.storeLoad?.then(() => { if (this.store === loading && this.storeReady) write(loading); });
      }
    else if (s) write(s);
  }
  async record(k, ids, { wait = false } = {}) {
    let s = this.stateStore();
    if (s === PENDING) { if (!wait) return false; await this.store.load(); s = this.storeReady ? this.store : null; }
    const now = Date.now();
    if (s) { s.setMany(Object.fromEntries(ids.map(id => [RECEIPT[k] + id, now]))); if (wait) await s.flush(); return true; }
    for (const id of ids) this.fallback[k][id] = now;
    return true;
  }
  keepAlive(rows) {
    const s = this.storeReady ? this.store : null, now = Date.now();
    if (!s?.writable) return;
    for (const r of rows || []) for (const k of [RECEIPT.shown + r.id, RECEIPT.acknowledged + r.id, ...(r.kind === "page"
      ? [SINCE + digest(r.targetId)] : [])]) if (s.has(k) && now - s.stamp(k) > TOUCH_AFTER) s.touch(k);
  }
  async refresh() {
    const rows = this.list(), pending = rows.filter(r => !r.acknowledged);
    this.keepAlive(rows); this.syncVisibility(); this.status?.setText(t("Reminders: {count}", { count: pending.length }));
    for (const m of this.modals) m.render();
    if (!this.plugin.settings?.remindersEnabled) return;
    const unseen = pending.filter(r => !this.receipt("shown", r.id));
    if (unseen.length) {
      this.status?.setAttribute("title", t("Orbit: {count} new reminder(s). Open Show my reminders to review them.", { count: unseen.length }));
      try { await this.record("shown", unseen.map(r => r.id)); }
      catch (error) { this.plugin.logger?.warn?.("reminders.shown-failed", { error: error?.code || error?.name }); }
    }
  }
  async acknowledge(id) {
    if (!this.list().some(x => x.id === id)) throw new Error(t("Reminder changed or disappeared; refresh before acknowledging it."));
    await this.record("acknowledged", [id], { wait: true }); this.schedule();
    return { id, acknowledged: true, deviceLocal: !this.store };
  }
  async open(row) {
    const cur = this.list().find(x => x.id === row?.id);
    if (!cur) throw new Error(t("Reminder changed or disappeared; refresh before opening it."));
    await openReminderTarget(this.app, cur);
  }
  async show() {
    if (this.disposed || !this.started) throw new Error(t("Local reminders are not ready."));
    const notify = pluginApi(this.app, "orbit-notify");
    if (typeof notify?.open === "function") { await notify.open(); return; }
    const modal = new ReminderModal(this); this.modals.add(modal); modal.open();
  }
  dispose() {
    this.disposed = true; clearTimeout(this.timer);
    if (this.store) { void this.store.dispose(); this.store = null; this.storeReady = false; }
    for (const m of [...this.modals]) m.close();
    this.status?.remove();
  }
}
class ReminderModal extends Modal {
  constructor(service) { super(service.app); this.service = service; }
  onOpen() { this.render(); }
  render() {
    this.contentEl.replaceChildren();
    this.contentEl.createEl("h2", { text: t("My reminders") });
    let rows;
    try { rows = this.service.list().filter(r => !r.acknowledged).sort((a, b) => Number(b.reason === "Overdue") - Number(a.reason === "Overdue")
      || String(a.due || "9").localeCompare(String(b.due || "9")));
    }
    catch (e) { this.contentEl.createEl("p", { cls: "orbit-personal-inline-error", text: t(e.message) }); return; }
    if (!rows.length) { this.contentEl.createEl("p", { text: t("No pending reminders.") }); return; }
    for (const row of rows.slice(0, 200)) {
      const item = this.contentEl.createDiv({ cls: "orbit-reminder" });
      item.createEl("h3", { text: row.title });
      item.createEl("p", { text: `${t(row.reason)}${row.due ? ` · ${row.due}` : ""}` });
      const err = item.createDiv({ cls: "orbit-personal-inline-error", attr: { role: "alert" } });
      const actions = item.createDiv({ cls: "orbit-ui-toolbar orbit-reminder-actions" });
      for (const [label, fn, variant] of [["Open item", () => this.service.open(row), ""], ["Acknowledge", () => this.service.acknowledge(row.id), "quiet"]]) {
        const btn = kit.button(actions, { label: t(label), variant, size: "small" });
        btn.addEventListener("click",
          () => { btn.disabled = true; err.setText(""); void fn().then(() => this.render()).catch(f => { btn.disabled = false; err.setText(t(f.message)); }); });
      }
    }
  }
  onClose() { this.service.modals.delete(this); this.contentEl.replaceChildren(); }
}
module.exports = { ReminderService, collectReminders, openReminderTarget, revealPage };
