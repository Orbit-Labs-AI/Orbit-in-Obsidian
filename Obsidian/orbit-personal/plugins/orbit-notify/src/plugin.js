"use strict";

const paths = require("node:path");
const { Plugin, PluginSettingTab, Setting, Notice } = require("obsidian");
const { createNotifier } = require("./native-notification");
const { Lists, Delivery, isObj, validRows, noticeId, HASH, DAY } = require("./todos");
const { TABS, todoSection, noticeSection } = require("./notify-sections");
const { readDeviceJson } = require("./device-file");
const { readPluginData } = require("../../../../orbit-core/runtime/plugin-data");
const { ReplicatedState, DEVICE } = require("../../../../orbit-core/storage/account-state");
const { validDeviceId } = require("../../../../orbit-core/storage/store-layout");
const { newId } = require("../../../core/constants");
const { place } = require("../../../core/store-layout");
const { openPlace, clickMode } = require("../../../core/reveal");
const { t, configureI18n, registerCatalogs } = require("../../../../orbit-core/runtime/i18n");
const { frameBatched } = require("../../../../orbit-core/runtime/schedule");
const { startupScheduler } = require("../../../../orbit-core/runtime/startup");
const { releaseKitStyles } = require("../../../../orbit-core/ui/kit-styles");
const { getCapability } = require("../../../../orbit-core/runtime/capabilities");
const { useSidebarTabs, revealSideView } = require("../../../../orbit-core/runtime/sidebar-tabs");
const { NotifyView, VIEW, recOf } = require("./view");
const { ActivityView, Activity, ACTIVITY, activityState } = require("./activity-view");
const { open: openChangeLog, openStats: openChangeStats, safePath } = require("./change-log");
const { Stats } = require("./stats-data");

registerCatalogs([
  () => require("./catalog"),
  () => require("../../../../orbit-core/locales/personal/common"),
  () => require("../../../../orbit-core/locales/personal/notify"),
  () => require("../../../../orbit-core/locales/shared/comment-copy"),
  () => require("../../../../orbit-core/locales/personal/comments"),
  () => require("../../../../orbit-core/locales/shared/controls"),
  () => require("../../../../orbit-core/locales/shared/loading"),
  () => require("../../../../orbit-core/locales/shared/plugin-data"),
  () => require("../../../../orbit-core/locales/personal/stats"),
  () => require("../../../../orbit-core/locales/personal/tasks"),
  () => require("../../../../orbit-core/locales/personal/reviews"),
  () => require("../../../../orbit-core/locales/personal/ui-dialogs"),
  () => require("../../../../orbit-core/locales/personal/ui-widgets"),
]);

const RENAME_MS = 60000, REVIEW_MARKS = ["t", "a", "b", "z"];
const DEV = "orbit-notify-device", DEV_ID = "orbit-notify-device-id", plug = (a, id) => a?.plugins?.plugins?.[id];
const OPEN_OPTS = [["reuse", "Go to the tab that shows it, else use the current tab"], ["current", "Open in the current tab"], ["tab", "Open in a new tab"]];
const EV_SYNC = ["orbit-workspace:changed", "orbit-personal:changed", "orbit-personal:loaded", "orbit-reviews:changed", "orbit-choices:changed", "orbit-personal:comments"];
const WAIT = () => t("Orbit in Obsidian Personal is still starting. Try again in a moment.");
const BAN_ERR = () => t("The system could not show the banner. Check the notification settings of Obsidian and of your system.");
const normTab = x => (x === "notices" || x === "comments" ? x : "todo");

function memStore() {
  const m = new Map(), set = (k, v) => (v === null ? m.delete(k) : m.set(k, { v, at: Date.now() }), true);
  return { memory: true, touch: () => false, get: k => m.get(k)?.v, has: k => m.has(k), stamp: k => m.get(k)?.at || 0, set, setMany: o => {
    for (const [k, v] of Object.entries(o)) set(k, v);
    return true;
  } };
}

class NotifySettings extends PluginSettingTab {
  display() {
    const c = this.containerEl, p = this.plugin, st = p.delivery?.config; c.replaceChildren();
    if (!st) return;
    const sv = pt => void p.run(async () => { await p.delivery.settings(pt).catch(e => { this.display(); throw e; }); p.changed(); p.schedule(); });
    for (const [n, v, k, sub] of [["Show system banners", st.enabled, "enabled"], ["Show previews in banners", st.previews, "previews"],
      ["Page reviews", st.kinds.review, "review", 1], ["Agent notices", st.kinds.agent, "agent",
      1]]) new Setting(c).setName(t(n)).addToggle(x => x.setValue(v).onChange(val => sv(sub ? { kinds: { [k]: val } } : { [k]: val })));
    new Setting(c).setName(t("Banner test")).addButton(b => b.setButtonText(t("Send test banner")).setCta().onClick(() => void p.run(() => p.sendTest())));
    new Setting(c).setName(t("When you click a notification")).addDropdown(d => {
      for (const [k, l] of OPEN_OPTS) d.addOption(k, t(l));
      d.setValue(p.device.openIn || "reuse").onChange(v => p.saveDevice({ openIn: OPEN_OPTS.some(([k]) => k === v) ? v : "reuse" }, true));
    });
  }
}

class Navigation {
  openMode(ev = null) { return clickMode(ev, this.device?.openIn || "reuse"); }
  allowed(p) {
    try {
      return typeof p === "string" && safePath(p, "md", { excluded: false }) && !this.app?.metadataCache?.isUserIgnored?.(p);
    } catch {
      return false;
    } }
  async openPage(p, ev = null) {
    if (!this.allowed(p) || this.app.vault.getAbstractFileByPath(p)?.extension !== "md") throw new Error(t("This page is no longer available."));
    return openPlace(this.app, { path: p }, { mode: this.openMode(ev) });
  }
  async openBoard(fn, id, fb, msg) {
    const rt = this.app?.[Symbol.for("orbit.shared.v1")]?.router, bd = plug(this.app, "orbit-board")?.api;
    if (rt?.open && (await rt.open(`board.${fn}`, { id }))) return true;
    if (bd?.version === 1 && bd[fn]) return bd[fn](id);
    if (fb) return fb();
    throw new Error(t(msg));
  }
  openTask(id) {
    const a = this.provider();
    return this.openBoard("openTask", id, a?.workspace?.openSource && a.get?.("task", id) ? () => a.workspace.openSource(id) : null, "Enable Orbit Board to open this task.");
    }
  openChoice(id) { return this.openBoard("openChoice", id, null, "Enable Orbit Board to open this choice."); }
  async openTodo(r, ev = null) {
    const res = await (r.kind === "provided" ? r.open?.({ app: this.app, event: ev }) : r.kind === "choice"
      ? this.openChoice(r.targetId) : r.kind === "page" ? this.openPage(r.targetId, ev) : this.openTask(r.targetId));
    return (this.markTodos([r.id], true), res);
  }
  noticeTarget(n) {
    const page = n.paths.find(p => this.allowed(p) && this.app.vault.getAbstractFileByPath(p)), a = this.provider();
    if (page) return { kind: "page", id: page };
    const id = n.tasks.find(x => recOf(a, "task", x));
    return id ? { kind: "task", id } : null;
  }
  async openNotice(n, tg = null, ev = null) {
    const g = tg || this.noticeTarget(n);
    if (!g) return this.openInbox("notices");
    const res = await (g.kind === "page" ? this.openPage(g.id, ev) : this.openTask(g.id));
    return (this.markNotices([n.id], true), res);
  }
  needComments() { const a = this.commentsApi(); if (!a) throw new Error(WAIT()); return a; }
  async openComment(r) {
    const res = await this.needComments().reveal({ topicId: r.threadId, commentId: r.id });
    return (this.markComments([r.id], true), res);
    }
  async openTarget(id) {
    const n = id && this.noticeList().find(x => x.id === id);
    if (n) return this.openNotice(n);
    const r = id && this.todoList(await this.todoRows()).open.find(x => x.id === id);
    return r ? this.openTodo(r) : this.openInbox();
  }
  async openInbox(tab = null) {
    if (!this.active) return null;
    if (tab && TABS[tab]) this.setTab(tab);
    const ws = this.app.workspace;
    let lf = ws.getLeavesOfType(VIEW)[0];
    if (!lf) { lf = ws.getRightLeaf(false);
    if (!lf) throw new Error(t("The right sidebar is unavailable."));
    await lf.setViewState({ type: VIEW, active: true });
    }
    return (await ws.revealLeaf(lf), lf.view);
  }
}

module.exports = class OrbitNotifyPlugin extends Plugin {
  async onload() {
    Object.assign(this, { active: true, lastError: "", device: this.loadDevice(), epoch: 0, listedPages: new Set(), providers: new Map() });
    this.logStart = new Promise(r => { this.logStarted = r; });
    this.announce = frameBatched(() => { if (this.active) this.app.workspace.trigger("orbit-notify:changed"); });
    configureI18n(() => getCapability(this.app, "store")?.preferences?.()?.language || plug(this.app, "orbit-personal")?.settings?.language || "zh-CN");
    this.notifier = createNotifier({ Notification: globalThis.Notification, onError: () => { if (this.active) { this.lastError = BAN_ERR(); this.changed(); } } });
    await this.openDelivery();
    void this.run(() => this.ensureStore(), false);
    this.registerView(VIEW, lf => new NotifyView(lf, this));
    this.registerView(ACTIVITY, lf => new ActivityView(lf, this));
    useSidebarTabs(this, { defaultTab: VIEW });
    this.addSettingTab((this.settingsTab = new NotifySettings(this.app, this)));
    this.addRibbonIcon("bell", t("Orbit notifications"), () => void this.run(async () => revealSideView(this.app, await this.openInbox())));
    this.registerCommands();
    const { workspace: ws, metadataCache: mc, vault } = this.app, bump = () => { this.epoch++; this.changed(); this.schedule(); };
    for (const n of EV_SYNC) this.registerEvent(ws.on(n, bump));
    this.registerEvent(ws.on("orbit-language:changed", () => {
      this.epoch++; this.registerCommands(); this.settingsTab?.containerEl?.isConnected && this.settingsTab.display(); this.changed();
      for (const l of ws.getLeavesOfType(ACTIVITY)) l.view instanceof ActivityView && void l.view.relabel().catch(() => {});
    }));
    this.registerEvent(mc.on("changed", (fl, _d, c) => { const fm = c?.frontmatter; if (this.listedPages.has(fl?.path) || fm?.status === "review"
      || (fm && "orbit_review" in fm)) bump(); }));
    this.registerEvent(vault.on("delete", fl => this.listedPages.has(fl?.path) && bump()));
    this.registerEvent(vault.on("rename", (fl, old) => { this.pageRenamed(fl.path, old); if (this.listedPages.has(fl.path) || this.listedPages.has(old)) bump(); }));
    this.registerInterval(window.setInterval(() => this.schedule(), 60000));
    this.registerDomEvent(window, "focus", () => this.schedule());
    this.api = Object.freeze({
      version: 1, open: tab => this.openInbox(tab), openActivity: tab => this.openActivity({ focus: true, tab }),
      request: x => this.request(x), refresh: () => this.refresh(),
      unreadCount: () => (this.lastCount?.unread || 0) + this.noticeList().filter(n => !n.read).length + (this._commentUnread || 0),
      markRead: (ids, read = true) => this.markReadIds(ids, read), provide: (id, prov) => this.provide(id, prov), withdraw: id => this.withdraw(id),
    });
    const el = this.countEl = this.addStatusBarItem();
    el.classList.add("orbit-notify-status", "mod-clickable"); el.hidden = true;
    this.registerDomEvent(el, "click", () => void this.run(() => this.openInbox("todo")));
    this.changed(); ws.trigger("orbit-notify:loaded"); ws.onLayoutReady(() => this.layoutReady());
  }

  layoutReady() {
    if (!this.active) { this.logStarted(); return; }
    void this.openActivityLog().finally(() => this.logStarted());
    this.schedule();
  }

  openActivityLog() {
    const st = startupScheduler(this.app);
    const bg = (label, fn) => st.schedule(fn, { priority: "background", label });
    return bg("notify:change-log", async () => {
      if (!this.active) return;
      try {
        this.changeLog = openChangeLog(this);
        await this.changeLog.ready;
      } catch (e) {
        this.changeLogError = e;
      }
    }).then(() => bg("notify:change-stats", () => {
      if (!this.active || !this.changeLog || this.changeLog.disposed) return;
      try {
        this.changeStats = openChangeStats(this, this.changeLog);
      } catch (e) {
        this.changeStatsError = e;
      }
    })).catch(e => {
      this.changeLogError ||= e;
    });
  }

  registerCommands() {
    for (const [id, name, fn] of [
      ["open-inbox", "Open notifications", () => this.openInbox()], ["open-activity", "Open my activity", () => this.openActivity({ focus: true })],
      ["send-test-banner", "Send test banner", () => this.sendTest()], ["mark-notices-read", "Mark all notices as read", () => this.markAll("notices")],
    ]) this.addCommand({ id, name: t(name), callback: () => void this.run(fn) });
  }

  async startedLog() {
    await this.logStart;
    if (!this.active) throw new Error(t("The change log is closed."));
    if (!this.changeLog) throw new Error(this.changeLogError?.message || t("The change log starts once Obsidian has loaded the vault."));
    return this.changeLog;
  }

  provider() { const a = plug(this.app, "orbit-personal")?.api; return this.active && a?.version === 1 ? a : null; }
  current(a = this.provider()) { try { return Boolean(this.active && a && a === this.provider() && a.ready()); } catch { return false; } }
  snoozedUntil(r) { const v = this.store().get(`z:${this.todoKey(r)}`); return Number.isSafeInteger(v) ? v : 0; }

  snapshot(fresh = false) {
    const api = this.provider(), m = this.snapshotMemo;
    if (!fresh && m && m.api === api && m.epoch === this.epoch && Date.now() - m.at < 30000) return m.promise;
    const e = { api, epoch: this.epoch, at: Date.now() };
    e.promise = this.takeSnapshot(api).catch(err => { if (this.snapshotMemo === e) this.snapshotMemo = null; throw err; });
    return (this.snapshotMemo = e).promise;
  }

  async takeSnapshot(api) {
    if (!this.current(api)) {
      let s = null; try { s = api?.status?.(); } catch {}
      if (s?.state === "failed" && typeof s.message === "string") throw new Error(s.message);
      throw Object.assign(new Error(t("Orbit in Obsidian Personal is still starting. Your to-dos appear once it is ready.")), { notReady: true });
    }
    await this.ensureStore(api);
    let listed;
    try { listed = await api.request({ operation: "reminders.list" }); } catch (e) { if (e?.name === "Error") e.notReady = true; throw e; }
    const rows = validRows(listed);
    const pages = rows.filter(r => r.kind === "page");
    this.listedPages = new Set(pages.map(r => r.targetId));
    this.keepMarks(pages);
    this.listedReviews = new Map(pages.map(r => [r.targetId, { id: r.id, review: r.review }]));
    return { api, rows };
  }
  pageRenamed(path, old) {
    const moved = (this.movedReviews ||= new Map()), before = moved.get(old) || this.listedReviews?.get(old);
    moved.delete(old);
    if (before) moved.set(path, { ...before, at: Date.now() });
    void this.run(() => this.delivery?.pageRenamed(path, old), false);
  }
  keepMarks(pages) {
    const st = this.store(), vals = {};
    for (const r of pages) {
      const before = this.movedReviews?.get(r.targetId);
      if (!before) continue;
      this.movedReviews.delete(r.targetId);
      if (before.id === r.id || before.review !== r.review || Date.now() - before.at > RENAME_MS) continue;
      for (const k of REVIEW_MARKS) if (st.has(`${k}:${before.id}`) && !st.has(`${k}:${r.id}`)) vals[`${k}:${r.id}`] = st.get(`${k}:${before.id}`);
    }
    if (Object.keys(vals).length) st.setMany(vals);
  }

  changed() { this.active && this.announce(); }
  schedule() {
    if (this.active) {
      clearTimeout(this.timer);
      this.timer = setTimeout(() => void this.run(() => this.refresh(), false), 1000);
    } }
  async run(fn, show = true) {
    try { return await fn(); }
    catch (e) { if (this.active && (show || e?.notReady !== true)) {
      this.lastError = e?.message || t("Orbit notifications are unavailable.");
      if (show) new Notice(t(this.lastError));
      this.changed();
    } }
  }

  loadDevice() {
    let v = null;
    try { v = this.app.loadLocalStorage?.(DEV); } catch {}
    return {
      openIn: OPEN_OPTS.some(([k]) => k === v?.openIn) ? v.openIn : "reuse",
      activity: activityState(v?.activity),
      panes: isObj(v?.panes) ? { ...v.panes } : {},
      visitAt: Number.isSafeInteger(v?.visitAt) && v.visitAt > 0 ? v.visitAt : 0,
    };
  }
  saveDevice(p, quiet = false) {
    this.device = { ...this.device, ...p };
    try {
      this.app.saveLocalStorage?.(DEV, this.device);
    } catch {}
    if (!quiet) this.changed();
  }
  localDeviceId() {
    let id = null;
    try { id = this.app?.loadLocalStorage?.(DEV_ID); } catch {}
    if (typeof id === "string" && validDeviceId(id) && DEVICE.test(id)) return id;
    if (typeof this.app?.saveLocalStorage !== "function") return null;
    try {
      id = newId();
      this.app.saveLocalStorage(DEV_ID, id);
      const saved = this.app?.loadLocalStorage?.(DEV_ID);
      if (typeof saved === "string" && validDeviceId(saved) && DEVICE.test(saved)) return saved;
      return validDeviceId(id) && DEVICE.test(id) ? id : null;
    } catch {
      return null;
    }
  }
  async openDelivery() {
    const root = this.app.vault.adapter?.getBasePath?.(), device = root && this.localDeviceId();
    const file = device ? paths.join(root, this.app.vault.configDir, "plugins", this.manifest?.id || "orbit-notify", "delivery", `${device}.json`) : "";
    const [{ state, data }, stored] = await Promise.all([readPluginData(this), file ? readDeviceJson(file).catch(() => undefined) : null]);
    this.delivery = new Delivery(this, { settings: data, settingsUnread: state === "unreadable", file, stored, unread: stored === undefined });
  }
  store() { return this.stateStore?.store || (this.memory ||= memStore()); }
  ensureStore(api = this.provider()) {
    if (this.stateStore) return this.stateStore.store.load();
    let stored = null;
    try { stored = this.app?.loadLocalStorage?.("orbit-personal-device"); } catch {}
    const dev = [
      api?.deviceId?.(),
      getCapability(this.app, "store")?.deviceId?.(),
      stored,
    ].find(v => validDeviceId(v) && DEVICE.test(v)) || this.localDeviceId();
    if (!dev) return Promise.resolve(this.store());
    try {
      const st = new ReplicatedState(this.app, {
        namespace: "notify",
        device: dev,
        folder: () => place("state"),
        retentionDays: { default: 180, prefixes: { "r:": 30, "b:": 30, "z:": 31, "t:": 60 } },
        forever: ["visit:"],
        onChange: () => { this.changed(); this.schedule(); },
        onError: error => { if (this.lastError !== error.message) { this.lastError = error.message; this.changed(); } },
        onReadRecovery: () => { this.changed(); this.schedule(); },
      });
      this.stateStore = { store: st };
      return st.load().then(() => { this.changed(); return st; });
    } catch {
      return Promise.resolve(this.store());
    }
  }

  tab() { return normTab(this.store().get("ui:tab")); }
  setTab(id) { this.store().set("ui:tab", normTab(id)); this.changed(); }
  paneOpen(tb, id, last = false) { const v = this.device.panes?.[`${tb}:${id}`]; return typeof v === "boolean" ? v : !last; }
  setPaneOpen(tb, id, op) { if (TABS[tb]) this.saveDevice({ panes: { ...this.device.panes, [`${tb}:${id}`]: Boolean(op) } }, true); }
  updateCount(open, unread) {
    this.lastCount = {
      open, unread };
      if (this.countEl && this.active) {
        this.countEl.hidden = !open;
        this.countEl.textContent = t("To-do {count}", { count: open });
      } }

  async refresh() {
    if (!this.delivery) throw new Error(this.lastError || t("Notification state is unavailable."));
    return (this.refreshing ||= (async () => {
      await this.commentList().catch(() => {});
      const rows = await this.todoRows(true);
      const open = this.todoList(rows, true).open;
      this.updateCount(open.length, open.filter(r => !this.todoRead(r.id)).length);
      this.lastError = "";
      await this.delivery.refresh(rows);
      this.changed();
    })().finally(() => { this.refreshing = null; }));
  }

  failures(rows = []) {
    const rc = this.delivery?.receipts || {};
    return [...rows, ...(this.delivery?.list || [])].filter(x => rc[x.id] === "failed").length;
    }
  async requestPermission() {
    if (!(await this.notifier.requestPermission()).ok) throw new Error(BAN_ERR());
    this.lastError = "";
    try {
      await this.delivery?.retry();
      await this.refresh();
    } catch {
  } }
  async sendTest() {
    if (globalThis.Notification?.permission === "default") await this.requestPermission();
    if (!this.notifier.notify({ title: "Orbit", body: t("This is a test banner from Orbit. If you can read it, banners work on this device."),
      tag: "orbit-test" }).ok) throw new Error(BAN_ERR());
    }
  openSettings() { const s = this.app.setting; s?.open?.(); s?.openTabById?.(this.manifest.id); }
  async snooze(r, ms = DAY) { this.store().set(`z:${this.todoKey(r)}`, Date.now() + ms); this.changed(); }
  async completeTask(id) {
    const a = this.provider(), tk = this.current(a) ? recOf(a, "task", id) : null;
    if (!this.current(a)) throw new Error(WAIT());
    if (!tk) throw new Error(t("This task is no longer available."));
    await a.request({ operation: "task.update", id, patch: { status: "done" }, expectedHeads: tk.heads });
  }

  async request(x) {
    const op = isObj(x) ? x.operation : "";
    if (op === "notify.review") return this.reviewRequest(x);
    if (op === "notify.read") return this.markReadIds(x.ids, x.read !== false);
    if (op === "notify.stats") return this.statsRequest(x);
    if (op !== "notify.list") throw new Error(`Unknown operation: ${op}`);
    let rows = [], error = ""; try { ({ rows } = await this.snapshot()); } catch (e) { error = e?.message || "Unavailable"; }
    const rc = this.delivery?.receipts || {}, ls = this.todoList(rows);
    return {
      todo: [...ls.open, ...ls.archived].map(r => { const a = r.archivedAt !== undefined; return { ...r, section: a ? "archived" : todoSection(r),
        read: this.todoRead(r.id), archived: a, delivery: rc[r.id] || "" }; }),
      notices: this.noticeList().map(n => ({ ...n, section: noticeSection(n) })), ...(error ? { error } : {}),
    };
  }

  async reviewRequest(x) {
    const a = this.provider(), s = typeof x.summary === "string" ? x.summary.replace(/[\u0000-\u001f\u007f-\u009f]/g, " ").trim() : "", bad = () => {
      throw new Error(t("Invalid notice."));
      };
    if (!this.delivery || !this.current(a)) throw new Error(WAIT());
    if (!s || s.length > 200) bad();
    const ls = (k, m) => {
      const v = x[k] ?? [];
      if (!Array.isArray(v) || v.length > 20 || v.some(i => typeof i !== "string" || !i || i.length > m)) bad();
      return [...new Set(v)];
      };
    const ps = ls("paths", 1024), ts = ls("tasks", 256);
    for (const p of ps) if (this.app.vault.getAbstractFileByPath(p)?.extension !== "md" || !this.allowed(p)) throw new Error(`Page not found: ${p}`);
    for (const id of ts) if (!a.get("task", id)) throw new Error(`Task not found: ${id}`);
    const id = noticeId(x.key ? ["key", String(x.key)] : [ps, ts, s]);
    if ((await this.delivery.ingest({ id, at: Date.now(), summary: s, paths: ps, tasks: ts })) === "duplicate") return {
      id, status: "duplicate" };
    this.changed(); try { await this.refresh(); } catch {}
    return { id, status: this.delivery.receipt(id) || "pending" };
  }

  async markReadIds(ids, read = true) {
    if (!Array.isArray(ids) || !ids.length || ids.length > 500 || ids.some(id => !HASH.test(String(id)))) throw new Error("Invalid ids.");
    let rows = []; try { ({ rows } = await this.snapshot()); } catch {}
    const w = [...new Set(ids)], ls = this.todoList(rows), hit = xs => {
      const s = new Set(xs.map(x => x.id));
      return w.filter(id => s.has(id));
      };
    const nIds = hit(this.noticeList()), tIds = hit([...ls.open, ...ls.archived]);
    nIds.length && this.markNotices(nIds, read);
    tIds.length && this.markTodos(tIds, read);
    return { updated: nIds.length + tIds.length };
  }

  unload() { this.unloading = true; try { void this.changeStats?.finish(); } catch {} return super.unload(); }
  onunload() {
    this.active = false;
    clearTimeout(this.timer);
    this.countEl = null;
    this.logStarted?.();
    for (const id of [...(this.providers?.keys() || [])]) this.withdraw(id);
    void this.changeStats?.dispose?.();
    void this.changeLog?.dispose?.();
    this.delivery?.dispose();
    this.notifier?.dispose();
    this.announce?.cancel();
    this.api = undefined;
    void this.stateStore?.store?.dispose?.();
    this.stateStore = null;
    require("../../../../orbit-core/ui/floating").closeOverlays(this);
    releaseKitStyles(this);
    this.app.workspace.trigger("orbit-notify:changed");
  }
};

for (const part of [Lists,
  Navigation, Activity,
  Stats]) for (const k of Object.getOwnPropertyNames(part.prototype)) if (k !== "constructor") Object.defineProperty(module.exports.prototype, k,
  Object.getOwnPropertyDescriptor(part.prototype, k));
