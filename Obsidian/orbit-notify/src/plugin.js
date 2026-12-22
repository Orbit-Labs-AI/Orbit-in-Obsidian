"use strict";
const { Plugin, Notice, TFile, parseYaml } = require("obsidian");
const {
  documentLifecycle, boundDecision, NotificationDelivery, initialState, validRows,
  plainTitle, rowId, displayName, activityText, reminderText,
} = require("../../orbit-collab-core/notifications");
const { todoSection, activitySection, legacyPaneOf, sectionKeyOf, activityKeysOf, TODO_SECTIONS, ACTIVITY_SECTIONS } = require("../../orbit-collab-core/notify-sections");
const { configurePermissions } = require("../../orbit-core/collab/permissions");
const { validLogin } = require("../../orbit-core/runtime/login");
const { useSidebarTabs, revealSideView } = require("../../orbit-core/runtime/sidebar-tabs");
const { inStore, place, followLayout } = require("../../orbit-collab-core/store-layout");
const { AccountState, deviceIdOf, reloadAccountStates } = require("../../orbit-collab-core/account-state");
const { t, language, configureI18n, registerCatalogs, languageResolver } = require("../../orbit-core/runtime/i18n");
const { createLogger } = require("../../orbit-collab-core/diagnostics");
const { useGitLogger } = require("../../orbit-collab-core/git-history");
const { frameBatched } = require("../../orbit-core/runtime/schedule");
const { changeBus } = require("../../orbit-core/runtime/change-bus");
const { startupScheduler } = require("../../orbit-core/runtime/startup");
const {
  VIEW, BULLETIN, DAY, SHARE_MIN, SEEN_MAX, READ_MARK_DAYS, PANES, COLLAB_SECTIONS, SNAPSHOT_MAX, HASH,
  SETTINGS_URL, OPEN_IN, CANDIDATES, IDENTITY_READY, REFRESH_EVENTS, REDRAW_EVENTS, EPOCH_EVENTS, ERR, COUNT_SOON_MS,
  memberList, basename, fileOf, platform, record, isObj, safely, errCode, pluginApi, sameDeps, pickEntries,
  attrs, activityRows, headSigOf, readLocal, writeLocal, commentRef, bulletinState, BoundedMap,
} = require("./common");
const { DeliveryStore, deliveryFolder, UNREADABLE_STATE, STATE_UNREADABLE, DEVICE_UNREADABLE } = require("./delivery-store");
const { ProvidedRows, PROVIDED_KIND } = require("./providers");

const DEVICE = "orbit-notify-device", SHARE_MAX = 20, PANE_ID = /^[a-z]{1,16}$/, COUNT_DELAY_MS = 250;

const mdMod = () => require("../../orbit-core/collab/markdown");
const ptMod = () => require("../../orbit-core/collab/task-note-format");
const actMod = () => require("../../orbit-core/collab/activity");
const reqErr = () => require("../../orbit-core/runtime/request-errors");
const refuse = (m, c = "INVALID_ARGUMENT") => reqErr().requestRefusal(m, c);
const feedMod = () => require("./feed");
const cycleMod = () => require("./refresh-cycle");
const viewMod = () => require("./view");
const todosMod = () => require("./todos");
const navMod = () => require("./navigate");
const releasesMod = () => require("./releases");
const statsMod = () => require("./stats-data");
const noticesMod = () => require("./notices");
const agentBoardMod = () => require("./agent-board");
const bulletinMod = () => require("./bulletin");
const reqFields = () => require("./request-fields");
const idsMod = () => require("../../orbit-core/collab/identities");
const docState = () => require("../../orbit-core/collab/document-state");

const LOCAL_CATALOG = Object.freeze({
  "@All": "@所有人", "All members": "全部成员", "All votes are in: end the vote to record the result": "所有人都已投票：结束投票以记录结果",
  "Assigned to you": "指派给你", "Authors": "作者", "Closed decisions": "已结束的决策", "Deadline needs confirmation": "截止日期待确认",
  "Decision": "决策", "Decision requested": "请你做决定", "Document deleted": "文档已删除", "Document review pending": "文档待审阅",
  "Documents": "文档", "Draft decision needs owner action": "决策草稿待你处理", "Due soon": "即将到期", "Due {date}": "截止 {date}",
  "Edited after your vote: review it and vote again": "你投票后已修改，请重新查看并投票",
  "Enable the matching collaboration plugin to open this reminder.": "请启用对应的协作插件，再打开这条提醒。",
  "End voting": "结束投票", "Group by": "分组",
  "Local reminders are not ready.": "本机提醒尚未就绪。", "Member": "成员", "Mentioned in a comment": "评论中有人提及你",
  "Mentioned or assigned": "有人提及你或指派给你", "More actions": "更多操作",
  "No votes by the deadline: the vote now runs until {date}": "截止时无人投票，投票已延长到 {date}",
  "No votes by the deadline: the vote waits until decision editing is switched on": "截止时无人投票；团队开启决策编辑后才会自动延长",
  "Open item": "打开条目", "Other leads at the deadline: decide the outcome": "截止时“其他”领先：请决定结果", "Overdue": "已逾期",
  "Restore": "恢复", "Set due date": "设置截止日期", "Show {count} more": "再显示 {count} 条", "Start voting": "开始投票",
  "Team settings · managed by {maintainers}": "团队设置 · 由 {maintainers} 统一管理",
  "This decision was deleted.": "这项决策已被删除。", "This task is no longer available.": "此任务已不可用。",
  "Tied at the deadline: break the tie": "截止时平票，请你拍板",
  "Tied at the deadline: you can break the tie once decision editing is switched on": "截止时平票；团队开启决策编辑后你才能拍板",
  "Too few voters by the deadline: the vote now runs until {date}": "截止时投票人数未达到最少人数，投票已延长到 {date}",
  "Too few voters by the deadline: the vote waits until decision editing is switched on": "截止时投票人数未达到最少人数；团队开启决策编辑后才会自动延长",
  "Unavailable outcome": "未知选项", "Untitled": "未命名", "Update Orbit": "更新 Orbit", "View on the board": "在看板中查看", "Vote": "投票",
  "Voting has ended: open it to see the result": "投票已截止，点击查看结果", "Waiting for your acceptance": "等待你验收",
  "Your vote is requested": "邀请你投票", "Your vote no longer counts after an edit: vote again": "修改后你的投票已失效，请重新投票",
  "{count} replies": "{count} 条回复", "{count} votes": "{count} 票",
  "Not set": "未设置", "All identified members": "所有成员", "No minimum": "不限", "Linked task unavailable": "关联任务不可用",
  "{field}: {changes}": "{field}：{changes}", "{field}: {from} → {to}": "{field}：{from} → {to}",
  "Broke the tie: {option}": "拍板：{option}", "Voting ended at the deadline": "投票已截止",
  "Tied": "平票",
  "Admin": "管理员", "Cleared": "已清空", "Change history": "变更历史",
});

registerCatalogs([
  () => require("../../orbit-core/locales/collab/notify"),
  () => require("../../orbit-core/locales/collab/notify-sections"),
  () => require("../../orbit-core/locales/collab/stats"),
  () => require("../../orbit-core/locales/collab/changes"),
  () => require("../../orbit-core/locales/collab/reviews"),
  () => require("../../orbit-core/locales/collab/common"),
  () => require("../../orbit-core/locales/collab/ui-dialogs"),
  () => require("../../orbit-core/locales/collab/ui-widgets"),
  () => require("../../orbit-core/locales/shared/controls"),
  () => require("../../orbit-core/locales/shared/overlay"),
  () => require("../../orbit-core/locales/shared/loading"),
  () => require("../../orbit-core/locales/shared/plugin-data"),
  LOCAL_CATALOG,
  () => require("../../orbit-core/locales/shared/comment-copy"),
]);

const ACCOUNT_RETENTION = Object.freeze({ default: 180, prefixes: Object.freeze({ "r:": READ_MARK_DAYS, "b:": 30, "z:": 31, "ia:": READ_MARK_DAYS, "ix:": READ_MARK_DAYS }) });
const NOTICE_REFERENCES = Object.freeze({
  kind: "notice", category: "notifications", written: "person",
  follows: Object.freeze({
    rename: "A notice keeps the pages, tasks and decisions it was sent with; Notify and Board open each page at its current path.",
    archive: "A notice is a message, not part of a page: it stays when a page it names is archived.",
    restore: "A notice does not change when a page it names comes back.",
    delete: "As archive: the notice stays until it expires or its sender withdraws it.",
  }),
});
const COMMANDS = [
  ["open-bulletin", "Open team activity", p => p.openBulletin({ focus: true })],
  ["open-inbox", "Open notification inbox", p => p.openInbox()],
  ["request-permission", "Enable system notifications", p => p.permission()],
  ["send-test-banner", "Send test banner", p => p.sendTest()],
  ["retry-banners", "Retry failed banners", p => p.retry()],
  ["mark-all-read", "Mark all activity read", p => p.markAllRead()],
];
const isInt = Number.isSafeInteger, isArr = Array.isArray, fromEnt = Object.fromEntries, hasOwn = Object.hasOwn;
const notReady = (msg, extra = {}) => Object.assign(new Error(msg), { notReady: true, ...extra });
const freezeMap = (obj, fn) => Object.freeze(fromEnt(Object.entries(obj).map(([k, v]) => [k, Object.freeze(fn(v, k))])));

function memoryStore() {
  const vals = new Map(), stamps = new Map();
  const put = (k, v, at = Date.now()) => { if (v === null) vals.delete(k); else vals.set(k, v); stamps.set(k, at); };
  return {
    memory: true, load: async () => {}, get: k => vals.get(k), stamp: k => stamps.get(k) || 0,
    entries: (pre = "") => new Map([...vals].filter(([k]) => k.startsWith(pre)).map(([k, v]) => [k, { value: v, at: stamps.get(k), device: "" }])),
    set: (k, v, at) => (put(k, v, at), true),
    setMany: (obj, at) => { for (const [k, v] of Object.entries(obj)) put(k, v, at); return true; },
    touch: () => false, dispose: async () => {},
  };
}

module.exports = class OrbitNotifyPlugin extends Plugin {
  pluginId() { return this.manifest?.id || "orbit-notify"; }
  get feed() { return this._feed !== undefined ? this._feed : (this.delivery ? (this._feed = this.createFeed()) : null); }
  set feed(v) { this._feed = v; }
  createFeed() {
    const { ActivityFeed } = feedMod();
    return new ActivityFeed({
      app: this.app, delivery: this.delivery, current: (a, api) => this.current(a, api), sameIdentity: (a, api) => this.sameIdentity(a, api),
      parseYaml, maintainers: () => this.maintainerLogins(), git: () => this.gitReader(), dropGit: () => this.git.drop(),
      headSignature: headSigOf, legacyBefore: actor => this.store(actor).get("feed:parts") || 0,
      readHead: (actor, id, head) => require("../../orbit-core/collab/activity-parts").headMark(this.store(actor), id, head) === 1,
      markAliases: (actor, ids) => {
        const store = this.store(actor), keys = ids.map(id => `r:${id}`).filter(key => store.get(key) === undefined);
        if (keys.length) { store.setMany(Object.fromEntries(keys.map(key => [key, 1]))); this.changed(); }
      },
      onStart: actor => {
        const s = this.store(actor);
        if (s.memory) { (this.pendingStart ||= {})[actor] ||= Date.now(); return; }
        if (!isInt(s.get("feed:readBefore"))) s.set("feed:readBefore", Date.now());
      },
    });
  }
  get git() { return (this._git ||= new (require("./git-reader").GitReader)({ app: this.app, active: () => this.active })); }
  gitReader() { return this.git.open(); }
  readBlobs(specs) { return this.git.blobs(specs); }
  get itemFacts() {
    return (this._itemFacts ||= new (require("./item-facts").ItemFacts)({
      app: this.app, provider: () => this.provider(), epoch: () => this.epoch, noticeOf: row => this.noticeOf(row), releaseOf: path => this.releaseOf(path),
      deletedSubject: (row, api) => this.deletedSubject(row, api), pageTarget: (path, api) => this.pageTarget(path, api), thawed: (api, kind, id) => this.thawed(api, kind, id),
      conflicts: () => this.conflicts(), readBlobs: specs => this.readBlobs(specs),
    }));
  }
  allowed(path, api) { return this.itemFacts.allowed(path, api); }
  heldHold(api, kind, id) { return this.itemFacts.heldHold(api, kind, id); }
  gone(api, kind, id, missing, eventId) { return this.itemFacts.gone(api, kind, id, missing, eventId); }
  target(row, api) { return this.itemFacts.target(row, api); }
  review(api, path) { return this.itemFacts.review(api, path); }
  facts(row, activity, api) { return this.itemFacts.facts(row, activity, api); }
  topicPath(row, api) { return this.itemFacts.topicPath(row, api); }
  excerptOf(row, api, cache, options) { return this.itemFacts.excerptOf(row, api, cache, options); }
  lineTarget(row, text, api) { return this.itemFacts.lineTarget(row, text, api); }
  get refreshCycle() {
    return (this._refreshCycle ||= new (cycleMod().RefreshCycle)({
      active: () => this.active, identity: () => this.identityNow(), actorNow: () => this.actorNow(), ensureAccount: (actor, api) => this.ensureAccount(actor, api),
      delivery: () => this.delivery, feed: () => this.feed, syncApi: () => this.syncApi(), startup: this.startup, signal: this.lifetime?.signal, logger: this.logger,
      headSignature: async () => { const root = this.app?.vault?.adapter?.getBasePath?.() || ""; return root ? headSigOf(root) : ""; },
      invalidateStorePaths: paths => this.invalidateStorePaths(paths), snoozeEnds: () => this.snoozeEnds(),
      ingestStores: async (actor, api, options) => { await this.ingestReleases(actor, api, options); await this.ingestNotices(actor, api, options); },
      gone: (...args) => this.gone(...args), snapshot: options => this.snapshot(options), keepSnapshot: api => this.keepSnapshot(api), deliver: snap => this.deliver(snap),
      afterFeed: () => this.bulletinCheck?.(), newEpoch: () => { this.epoch++; }, changed: () => this.changed(),
      lastError: () => this.lastError, clearError: () => { this.lastError = ""; }, fail: e => this.fail(e),
    }));
  }
  async onload() {
    this.logger = createLogger(this.app, { plugin: this.pluginId(), build: this.manifest?.version });
    useGitLogger(this.logger);
    Object.assign(this, {
      active: true, lastError: "", device: this.loadDevice(), epoch: 0, markRevision: 0,
      lifetime: new AbortController(), startup: startupScheduler(this.app),
    });
    this.announce = frameBatched(() => { if (this.active) this.app.workspace.trigger("orbit-notify:changed"); });
    configurePermissions?.({ isAdmin: l => safely(() => pluginApi(this.app, "orbit-identity")?.isAdmin?.(l) === true, false) });
    configureI18n(languageResolver(this.app, { preferredBy: "orbit-identity" }));
    this.provided = new ProvidedRows({
      rowIdOf: (actor, provider, key) => rowId(actor, PROVIDED_KIND, provider, key),
      onChange: () => { this.epoch++; this.changed(); },
      report: (step, provider, e) => this.logger?.warn("notify.provider-failed", { step, provider, error: e?.message || "Error" }),
    });
    this.registerView(VIEW, leaf => new (viewMod().ReminderView)(leaf, this));
    this.registerView(BULLETIN, leaf => new (bulletinMod().BulletinView)(leaf, this));
    useSidebarTabs(this, { defaultTab: VIEW });
    require("../../orbit-core/collab/changes").registerChangesView(this);
    this.registerHoverLinkSource?.(VIEW, { display: t("Orbit notifications"), defaultMod: true });
    this.addSettingTab(this.settingsTab = new (require("./settings-tab").NotifySettings)(this.app, this));
    this.ribbon = this.addRibbonIcon("bell", "Orbit Notify", () => { void this.run(async () => revealSideView(this.app, await this.openInbox())); });
    this.labelRibbon();
    this.registerCommands();
    this.registerEvent(this.app.workspace.on("file-menu", (menu, file) => {
      if (this.active && file instanceof TFile && file.extension === "md") {
        menu.addItem(i => i.setTitle(t("Send mentions again")).setIcon("bell-ring").onClick(() => { void this.run(() => this.resendMentions(file.path)); }));
      }
    }));
    this.api = Object.freeze({
      version: 1, open: () => this.openInbox(), query: async () => (await this.snapshot()).rows,
      ribbonElement: () => this.ribbon || null,
      snooze: (id, ms, { actor } = {}) => this.snooze(id, ms, actor), refresh: () => this.refresh(), request: i => this.request(i),
      markRead: (ids, read = true, { actor } = {}) => this.markReadIds(ids, read, actor),
      archive: (ids, { actor } = {}) => this.archiveIds(ids, actor), restore: (ids, { actor } = {}) => this.restoreIds(ids, actor),
      actions: id => this.menuActions(id), runAction: (id, a) => this.runMenuAction(id, a), mentionTimes: ids => this.mentionTimes(ids),
      heldPaths: () => (this.actorNow() && this.feed ? this.feed.heldPaths(this.actorNow()) : []),
      sections: () => this.sections(), reviewRequests: () => this.sections()?.reviewRequests || [], openReviewRequest: id => this.openReviewRequest(id),
      notices: () => this.noticeBoard(), openActivity: id => this.openActivity(this.actorNow(), id, this.provider()), openItem: id => this.openTarget(this.actorNow(), id, this.provider()),
      postNotice: i => this.postNotice({ to: i?.to, with: i?.with, title: i?.title, body: i?.body, paths: i?.paths, days: i?.days, key: i?.key }),
      postSystemNotice: i => this.postNotice({ to: i?.to, title: i?.title, body: i?.body, paths: i?.paths, days: i?.days, key: i?.key, system: true }),
      identities: () => this.knownIdentities(), withdrawNotice: id => this.withdrawNotice(id), testBanner: () => this.sendTest(),
      provide: (id, prov) => this.provided.provide(id, prov), withdraw: id => this.provided.withdraw(id),
    });
    this.startCount();
    const { readPluginData, savePluginData } = require("../../orbit-core/runtime/plugin-data");
    this.deliveryStore = new DeliveryStore({
      folder: deliveryFolder({
        basePath: this.app.vault?.adapter?.getBasePath?.(),
        pluginDir: this.manifest?.dir || `${this.app.vault?.configDir || ".obsidian"}/plugins/orbit-notify`,
        device: deviceIdOf(this.app),
      }),
      initial: initialState,
      readData: async () => {
        const { state, data } = await readPluginData(this);
        return state === "unreadable" ? undefined : data;
      },
      writeData: async data => {
        if (await savePluginData(this, data) === "changed") void this.run(() => this.onExternalSettingsChange(), false);
      },
      onStripFailed: e => this.logger?.warn("notify.data-strip-failed", { error: errCode(e) }),
      onEmptyState: file => this.logger?.warn("notify.state-empty", { file }),
    });
    const [layout, stored] = await Promise.allSettled([
      followLayout(this, async () => {
        this.releaseCache?.clear();
        this.releasesMemo = this.releasesRun = null;
        this.statsVersion = (this.statsVersion || 0) + 1;
        await reloadAccountStates();
        this.changed();
      }),
      this.deliveryStore.load(),
    ]);
    if (layout.status === "rejected") this.logger?.warn("notify.layout-failed", { error: layout.reason?.message || "Error" });
    this.startDelivery(stored);
    this.registerWorkspaceEvents();
    this.changed();
    const signal = this.lifetime.signal;
    void this.startup.schedule(() => this.layoutReady(), { priority: "visible", label: "notify:layout", signal });
    void this.startup.schedule(() => this.run(() => this.refresh({ feed: true, releases: true }), false), { priority: "background", after: [IDENTITY_READY], label: "notify:first-cycle", signal });
  }
  startDelivery(stored) {
    if (stored.status === "rejected") {
      this.lastError = stored.reason?.code === UNREADABLE_STATE ? stored.reason.message : STATE_UNREADABLE;
      return;
    }
    try {
      this.delivery = new NotificationDelivery({
        state: stored.value, save: (s, c) => this.deliveryStore.save(s, c),
        notify: i => this.notifierFor().notify(i), current: (a, api) => this.current(a, api), clickable: (a, api) => this.sameIdentity(a, api),
        facts: (r, act, api) => this.itemFacts.bannerFacts(act ? this.liveRow(r, api) : r, act, api),
        preview: (r, act, api) => this.itemFacts.previewText(act ? this.liveRow(r, api) : r, act, api),
        open: (a, id, api) => { safely(() => globalThis.window?.focus?.()); return this.run(() => this.openTarget(a, id, api)); },
        report: text => { this.lastError = text; this.changed(); },
        shared: {
          seen: (id, act) => { const s = this.store(); return s.get(`b:${id}`) === 1 || s.get(`${act ? "r" : "t"}:${id}`) === 1; },
          snooze: id => { const s = this.store(), u = s.get(`z:${id}`); return Number.isSafeInteger(u) ? { until: u, at: s.stamp(`z:${id}`) } : null; },
          deliveredAt: id => (this.store().get(`b:${id}`) === 1 ? this.store().stamp(`b:${id}`) : 0),
          delivered: ids => safely(() => this.markDelivered(ids)),
          read: row => this.activityRead(row), readReminder: (id, since) => this.todoRead(id, undefined, since),
          archived: row => this.archivedAt(row, this.store()) !== undefined,
        },
      });
    } catch { this.lastError = this.deliveryStore.source === "device" ? DEVICE_UNREADABLE : STATE_UNREADABLE; }
  }
  deliver({ actor, api, rows }) {
    return this.delivery.refresh(actor, {
      reminders: this.reminderRows(rows), teller: this.tellerOf(actor, api), told: r => this.toldByReminder(actor, api, rows, r),
    }, api);
  }
  async ingestAged(actor, rows, api, now = Date.now()) {
    if (!rows.length) return;
    const fresh = rows.filter(r => now - r.at < 7 * DAY), old = rows.filter(r => now - r.at >= 7 * DAY);
    if (fresh.length) await this.delivery.ingest(actor, { rows: fresh }, api);
    if (old.length) await this.delivery.ingest(actor, { rows: old, quiet: true }, api);
  }
  registerCommands() {
    if (this.commands) { for (const [cmd, label] of this.commands) if (cmd) cmd.name = t(label); return; }
    this.commands = COMMANDS.map(([id, label, fn]) => [this.addCommand({ id, name: t(label), callback: () => { void this.run(() => fn(this)); } }), label]);
    const label = "Send this page's mentions again";
    this.commands.push([this.addCommand({
      id: "resend-mentions", name: t(label),
      checkCallback: checking => {
        const f = this.app.workspace.getActiveFile();
        if (!(f instanceof TFile) || f.extension !== "md") return false;
        if (!checking) void this.run(() => this.resendMentions(f.path));
        return true;
      },
    }), label]);
  }
  labelRibbon() {
    try { this.ribbon?.setAttribute?.("aria-label", t("Orbit notifications")); }
    catch (e) { this.logger?.warn("notify.ribbon-label-failed", { error: e?.name || "Error" }); }
  }
  registerWorkspaceEvents() {
    const ws = this.app.workspace, on = (ev, fn) => this.registerEvent(ws.on(ev, fn));
    for (const n of REFRESH_EVENTS) on(n, d => { if (n === "orbit-workspace:changed" && !this.refreshCycle.workspaceMoved(d)) return; this.epoch++; this.refreshCycle.schedule(); });
    for (const n of REDRAW_EVENTS) on(n, () => { this.epoch++; });
    on("orbit-language:changed", () => { this.labelRibbon(); this.registerCommands(); this.settingsTab?.refreshTeam?.(); });
    on("orbit-sync:changed", i => this.refreshCycle.onSyncChanged(i));
    on("orbit-sync:pulled", i => { void this.refreshCycle.onSyncPulled(i); });
    this.register(changeBus(this.app).subscribe(["git.head"], d => { void this.refreshCycle.onHeadMoved(d); }));
    on("orbit-sync:team-settings", () => { this.settingsTab?.refreshTeam?.(); this.refreshCycle.schedule({ releases: true }); });
    on("orbit-references:changed", () => this.registerNoticeReferences());
    this.registerNoticeReferences();
    this.registerEvent(this.app.metadataCache.on("changed", (file, _d, cache) => {
      if (typeof file?.path !== "string" || mdMod().protectedPath(file.path) || mdMod().archivedPath(file.path, this.app) || !cache?.frontmatter) return;
      if (["origin", "orbit_kind", "Author"].some(k => hasOwn(cache.frontmatter, k))) this.statsVersion = (this.statsVersion || 0) + 1;
      if (this.refreshCycle.reviewFieldsMoved(file.path, cache.frontmatter)) { this.epoch++; this.refreshCycle.schedule(); }
    }));
  }
  layoutReady() {
    if (!this.active) return;
    this.watchVault();
    this.refreshCycle.watch();
    this.registerDomEvent(window, "focus", () => this.refreshCycle.onFocus());
    this.bulletinStart();
  }
  invalidateStorePaths(paths) {
    const has = key => paths === null || paths.some(p => typeof p === "string" && p.startsWith(`${place(key)}/`));
    const notices = has("notices"), releases = notices || has("releases");
    if (releases) this.invalidateReleases?.();
    if (notices) this.invalidateNotices();
    return releases;
  }
  watchVault() {
    if (typeof this.app.vault?.on !== "function") return;
    for (const name of ["create", "modify", "delete", "rename"]) {
      this.registerEvent(this.app.vault.on(name, (file, oldPath) => {
        const paths = [file?.path, oldPath].filter(p => typeof p === "string");
        if (name !== "modify" && (file?.extension === "md" || paths.some(p => p.endsWith(".md")))) this.statsVersion = (this.statsVersion || 0) + 1;
        if (this.invalidateStorePaths(paths)) this.refreshCycle.schedule({ releases: true });
      }));
    }
  }
  async onExternalSettingsChange() {
    if (!this.active || !this.delivery) return;
    const saved = await this.delivery.serial(() => this.deliveryStore.readData());
    if (!this.active) return;
    this.deliveryStore.noteData(saved);
    if (!isObj(saved)) return;
    const st = this.delivery.state, patch = {};
    for (const k of ["enabled", "previews", "foldMinutes", "threadFoldMinutes"]) if (hasOwn(saved, k) && saved[k] !== st[k]) patch[k] = saved[k];
    if (isObj(saved.kinds) && JSON.stringify({ ...st.kinds, ...saved.kinds }) !== JSON.stringify(st.kinds)) patch.kinds = saved.kinds;
    if (!Object.keys(patch).length) return;
    try { await this.delivery.settings(patch); this.publishSettings(); }
    catch (e) { this.lastError = e?.message || "Invalid notification preferences."; }
    this.settingsTab?.refreshTeam?.();
    this.changed();
  }
  publishSettings() {
    try { changeBus(this.app).publish("settings", { plugin: this.pluginId() }); }
    catch (e) { this.logger?.warn("notify.settings-publish-failed", { error: e?.name || "Error" }); }
  }
  teamSettings() { return safely(() => { const v = this.syncApi()?.teamSettings?.(this.pluginId()); return isObj(v) ? v : null; }); }
  actorNow() { return this.provider()?.getActor?.(); }
  provider() { return this.active ? pluginApi(this.app, "orbit-identity") : null; }
  boardApi() { return pluginApi(this.app, "orbit-board"); }
  syncApi() { return pluginApi(this.app, "orbit-sync"); }
  decisionsApi() { return pluginApi(this.app, "orbit-decisions"); }
  commentsPluginApi() { const api = pluginApi(this.app, "orbit-comments"); return typeof api?.thread === "function" ? api : null; }
  current(actor, api) { return this.active && this.provider() === api && api?.getActor() === actor && !api.errors().length && !api.workspace?.scopeError && !(api.workspace?.diagnostics || []).length; }
  identityNow() {
    const api = this.provider(), actor = api?.getActor();
    if (!actor || !this.current(actor, api)) throw notReady(ERR.identity, { transient: Boolean(actor && actor === this.account?.login) });
    return { actor, api };
  }
  snapshot({ fresh = false } = {}) {
    const api = this.provider(), actor = api?.getActor(), memo = this.snapshotMemo;
    if (!fresh && memo && sameDeps(memo.deps, [api, actor, this.epoch]) && Date.now() - memo.at < 30000 && this.current(actor, api)) return memo.promise;
    const entry = { deps: [api, actor, this.epoch], at: Date.now(), promise: null };
    entry.promise = this.takeSnapshot(api, actor).catch(e => { if (this.snapshotMemo === entry) this.snapshotMemo = null; throw e; });
    return (this.snapshotMemo = entry).promise;
  }
  keepSnapshot(api) {
    this.epoch++;
    if (this.snapshotMemo?.deps[0] === api) this.snapshotMemo.deps[2] = this.epoch;
  }
  async takeSnapshot(api, actor) {
    if (!actor || !this.current(actor, api)) throw notReady(ERR.identity);
    await this.ensureAccount(actor, api);
    let listed;
    try { listed = await api.request({ operation: "reminders.list", accept: ["decision-close"] }); }
    catch (e) { if (e?.notReady === true || e?.name === "Error") e.notReady = true; throw e; }
    const rows = validRows(listed), conflicts = await this.syncRows(actor), releases = await this.releaseRows(actor);
    if (!this.current(actor, api)) throw notReady("Identity changed while reading reminders.", { transient: Boolean(actor === this.account?.login && this.sameIdentity(actor, api)) });
    const cands = rows.filter(r => CANDIDATES.has(r.category) && typeof r.targetId === "string" && r.targetId);
    const key = `${actor}\u0000${cands.map(r => `${r.targetId}:${r.id}`).join(",")}`;
    if (this.reminderIds?.key !== key) { this.reminderIds = { key, actor, map: new Map(cands.map(r => [r.targetId, r.id])) }; this.timesMemo = null; }
    const lc = documentLifecycle(this.app);
    const frozen = row => {
      if (row.kind !== "decision") return false;
      const dec = record(api, "decision", row.targetId);
      return (dec?.archived && ["vote", "draft"].includes(row.category)) || Boolean(lc && dec && !dec.archived && boundDecision(this.app, dec, lc));
    };
    const provided = this.provided ? this.provided.rows(actor) : { todo: [], activity: [] };
    const all = [...rows.filter(r => !frozen(r)), ...conflicts, ...releases, ...provided.todo];
    this.noteSince?.(all);
    (this.providedActivityOf ||= new WeakMap()).set(all, provided.activity);
    return {
      api, actor, rows: all, providedActivity: provided.activity,
      signature: JSON.stringify(all.map(r => [r.id, r.acknowledged === true, r.title, r.reason, r.due || "", r.since || ""])),
    };
  }
  reminderRows(rows) { return rows.filter(r => r.kind !== PROVIDED_KIND); }
  accessManaged(api) { return safely(() => api?.access?.enforce?.() === true || Object.keys(api?.access?.rules?.() || {}).length > 0, true); }
  conflicts({ fresh = false } = {}) {
    const m = this.conflictMemo;
    if (!fresh && m?.epoch === this.epoch && Date.now() - m.at < 30000) return m.promise;
    return (this.conflictMemo = { epoch: this.epoch, at: Date.now(), promise: this.readConflicts() }).promise;
  }
  async readConflicts() {
    const sync = this.syncApi();
    if (typeof sync?.conflicts !== "function") return [];
    try {
      const list = await sync.conflicts();
      return Array.isArray(list) ? list.filter(i => i && typeof i.id === "string" && i.id && i.id.length <= 256 && typeof i.path === "string" && mdMod().safePath(i.path)) : [];
    } catch { return []; }
  }
  async syncRows(actor) {
    return (await this.conflicts({ fresh: true })).filter(i => isArr(i.logins) && i.logins.includes(actor)).slice(0, 200).map(i => {
      const other = i.logins.find(l => l !== actor && validLogin(l));
      return {
        id: rowId(actor, "sync-conflict", i.id), kind: "sync", targetId: i.id, category: "sync-conflict",
        reason: "Sync conflict", title: basename(i.path), sourcePath: i.path, due: "", ...(other ? { sender: other } : {}),
      };
    });
  }
  changed() {
    this.markRevision = (this.markRevision || 0) + 1;
    this.timesMemo = this.activityMemo = this.activityEntriesMemo = this.todoListMemo = this.arrivalsMemo = this.sectionMemo = null;
    if (this.active) { this.queueCount?.(COUNT_SOON_MS); if (this.announce) this.announce(); else this.app.workspace.trigger("orbit-notify:changed"); }
  }
  refresh(options) { return this.refreshCycle.refresh(options); }
  async run(action, showError = true) {
    if (!showError) return this.refreshCycle.attempt(action);
    try { return await action(); }
    catch (e) { if (this.active) new Notice(t(this.fail(e))); }
  }
  fail(e) {
    const msg = e?.message || ERR.unavailable;
    if (msg !== this.lastError) this.logger?.warn("notify.failed", { error: msg });
    this.lastError = msg;
    this.changed();
    return msg;
  }
  loadDevice() {
    const val = readLocal(this.app, DEVICE);
    const panes = fromEnt(Object.keys(PANES).map(tab => [tab, {
      open: pickEntries(val?.panes?.[tab]?.open, (id, f) => PANE_ID.test(id) && typeof f === "boolean"),
      shares: pickEntries(val?.panes?.[tab]?.shares, (id, s) => PANE_ID.test(id) && Number.isFinite(s) && s >= SHARE_MIN && s <= SHARE_MAX),
    }]));
    return {
      check: ["untested", "pending", "seen", "missed"].includes(val?.check) ? val.check : "untested",
      at: isInt(val?.at) ? val.at : 0, openIn: OPEN_IN.includes(val?.openIn) ? val.openIn : "reuse",
      bulletinOnStart: val?.bulletinOnStart !== false, bulletin: bulletinState(val?.bulletin),
      bulletinVisit: val?.bulletinVisit && typeof val.bulletinVisit.head === "string" && isInt(val.bulletinVisit.at)
        ? { head: val.bulletinVisit.head, at: val.bulletinVisit.at } : null,
      titles: pickEntries(val?.titles, (id, s) => HASH.test(id) && typeof s === "string", SNAPSHOT_MAX, s => s.slice(0, 300)),
      panes, seen: pickEntries(val?.seen, (id, at) => HASH.test(id) && isInt(at) && at > 0, SEEN_MAX),
    };
  }
  saveDevice(patch, { quiet = false } = {}) {
    this.device = { ...this.device, ...patch };
    if ("titles" in patch) this.todoListMemo = null;
    if ("seen" in patch) this.arrivalsMemo = null;
    writeLocal(this.app, DEVICE, this.device);
    if (!quiet) this.changed();
  }
  store(actor = this.account?.login) { return this.account && this.account.login === actor && this.account.store ? this.account.store : (this.memoryStore ||= memoryStore()); }
  async ensureAccount(actor, api) {
    if (!validLogin(actor || "")) return null;
    const device = safely(() => api?.deviceId?.()) || deviceIdOf(this.app);
    if (this.account?.login === actor && !(this.account.store.memory && device)) return this.loadAccount(this.account);
    const prev = this.account;
    this.account = null;
    if (prev?.store?.dispose) void prev.store.dispose();
    let store = null;
    if (device) {
      try {
        store = new AccountState(this.app, {
          login: actor, namespace: "notify", device, retentionDays: ACCOUNT_RETENTION,
          onChange: () => { this.changed(); this.refreshCycle.schedule(); }, onError: () => this.changed(),
          onReadRecovery: () => { if (this.account?.store === store) { this.changed(); this.refreshCycle.schedule({ feed: true, releases: true }); } },
        });
      } catch (e) { console.error("Orbit Notify account state", e); }
    }
    this.account = { login: actor, store: store || memoryStore() };
    return this.loadAccount(this.account);
  }
  async loadAccount(entry) {
    await entry.store.load();
    if (entry !== this.account) throw notReady(ERR.identity, { transient: true });
    if (!entry.store.memory) {
      const actor = entry.login;
      if (!isInt(entry.store.get("feed:parts"))) entry.store.set("feed:parts", isInt(entry.store.get("feed:readBefore")) ? Date.now() : 0);
      const pending = this.pendingStart?.[actor];
      if (pending) { if (!isInt(entry.store.get("feed:readBefore"))) entry.store.set("feed:readBefore", pending); delete this.pendingStart[actor]; }
    }
    return entry.store;
  }
  tab() { return this.store().get("ui:tab") === "todo" ? "todo" : "activity"; }
  setTab(id) { this.store().set("ui:tab", id === "todo" ? "todo" : "activity"); this.changed(); }
  paneOpen(tab, id, last = false) { const o = this.device.panes?.[tab]?.open || {}, v = hasOwn(o, id) ? o[id] : o[legacyPaneOf(id)]; return typeof v === "boolean" ? v : !last; }
  setPaneOpen(tab, id, open) { this.savePanes(tab, i => ({ ...i, open: { ...i.open, [id]: Boolean(open) } })); }
  paneShare(tab, id) { const s = this.device.panes?.[tab]?.shares || {}, v = hasOwn(s, id) ? s[id] : s[legacyPaneOf(id)]; return Number.isFinite(v) ? v : 1; }
  setPaneShares(tab, shares) {
    const clean = pickEntries(shares, (id, v) => PANE_ID.test(id) && Number.isFinite(v), 0, v => Math.min(Math.max(v, SHARE_MIN), SHARE_MAX));
    this.savePanes(tab, i => ({ ...i, shares: { ...i.shares, ...clean } }));
  }
  savePanes(tab, fn) { if (hasOwn(PANES, tab)) { const p = this.device.panes || {}; this.saveDevice({ panes: { ...p, [tab]: fn(p[tab] || { open: {}, shares: {} }) } }, { quiet: true }); } }
  startCount() {
    const el = this.countEl = this.addStatusBarItem();
    el.classList.add("orbit-notify-status", "mod-clickable");
    el.hidden = true;
    attrs(el, { role: "button", tabindex: 0, "data-tooltip-position": "top" });
    const open = () => { void this.run(async () => { if (this.tab() !== "todo") this.setTab("todo"); await this.openInbox(); }); };
    this.registerDomEvent(el, "click", open);
    this.registerDomEvent(el, "keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); } });
    for (const n of ["orbit-notify:changed", ...EPOCH_EVENTS]) this.registerEvent(this.app.workspace.on(n, () => this.queueCount()));
  }
  queueCount(delay = COUNT_DELAY_MS) {
    if (!this.active || !this.countEl) return;
    const due = Date.now() + delay;
    if (this.countTimer && this.countDue <= due) return;
    this.countDue = due;
    require("../../orbit-core/runtime/timers").armTimer(this, "countTimer", delay, () => { void this.renderCount(); });
  }
  async renderCount() {
    const el = this.countEl, gen = (this.countGeneration = (this.countGeneration || 0) + 1);
    let open = 0, unread = 0;
    try {
      const { rows, api, actor } = await this.snapshot();
      const list = this.todoList(rows, api, actor, Date.now(), { record: false }).open;
      open = list.length;
      unread = list.filter(r => !this.todoRead(r.id)).length;
      this.lastCount = { actor, open, unread };
      this.publishSections(actor, list, this.activityEntries(actor, api, rows, { record: false }), api);
    } catch {
      const actor = this.provider()?.getActor?.();
      if (actor && this.lastCount?.actor === actor) ({ open, unread } = this.lastCount);
    }
    if (!this.active || el !== this.countEl || gen !== this.countGeneration) return;
    el.hidden = !open;
    el.classList.toggle("is-unread", unread > 0);
    el.textContent = t("To-do {count}", { count: open });
    el.setAttribute("aria-label", t("{open} open to-dos, {unread} unread", { open, unread }));
  }
  publishSections(actor, todo, activity, api = null) {
    const rApi = api || (this.provider?.()?.getActor?.() === actor ? this.provider() : null);
    const deps = [actor, rApi, todo, activity, this.epoch, this.markRevision || 0];
    if (this.sectionMemo && sameDeps(this.sectionMemo, deps)) return;
    const allSecs = [...TODO_SECTIONS, ...ACTIVITY_SECTIONS];
    const todoCounts = fromEnt(TODO_SECTIONS.map(id => [id, 0])), actCounts = fromEnt(ACTIVITY_SECTIONS.map(id => [id, 0]));
    const keys = fromEnt(allSecs.map(id => [id, new Set()])), rows = fromEnt(ACTIVITY_SECTIONS.map(id => [id, {}]));
    const entries = fromEnt(allSecs.map(id => [id, []])), roster = memberList(rApi);
    for (const r of todo) {
      const sec = todoSection(r) || "tasks", k = sectionKeyOf(r);
      todoCounts[sec]++;
      keys[sec].add(k);
      entries[sec].push(this.sectionEntry(r, false, rApi, [k], roster));
    }
    for (const e of activity) {
      if (e.read) continue;
      const sec = activitySection(e), found = new Set();
      actCounts[sec]++;
      for (const r of activityRows(e)) {
        for (const k of activityKeysOf(r)) { keys[sec].add(k); found.add(k); (rows[sec][k] ||= []).push(r.id); }
      }
      entries[sec].push(this.sectionEntry(e, true, rApi, [...found], roster));
    }
    const requests = Object.freeze(
      todo.filter(r => r.kind === PROVIDED_KIND && r.category === "review-request")
        .map(r => Object.freeze({ id: r.id, title: r.title || "", reason: r.reason || "", sender: r.sender || "" })),
    );
    const next = Object.freeze({
      actor, collabSections: COLLAB_SECTIONS, todo: Object.freeze(todoCounts), activity: Object.freeze(actCounts), reviewRequests: requests,
      entries: freezeMap(entries, l => l),
      keys: freezeMap(keys, s => [...s].sort()),
      rows: freezeMap(rows, m => fromEnt(Object.entries(m).sort(([a], [b]) => a.localeCompare(b)).map(([k, ids]) => [k, Object.freeze([...new Set(ids)].sort())]))),
    });
    this.sectionMemo = deps;
    const sig = JSON.stringify(next);
    if (sig === this.sectionSig) return;
    this.sectionSig = sig;
    this.sectionCounts = next;
    if (this.active) this.app.workspace.trigger("orbit-notify:counts", next);
  }
  sectionEntry(item, activity, api, keys, roster) {
    const rem = activity ? item.reminder || null : item, row = rem || item, prov = row.kind === PROVIDED_KIND;
    const facts = prov ? {} : safely(() => (rem ? this.facts(rem, false, api) : this.facts(item, true, api)) || {}, {});
    const sender = row.sender || facts.sender || "";
    const text = prov ? row.reason || "" : safely(() => (rem
      ? reminderText(rem, displayName(sender, roster, rem.agent === true), "", facts)
      : activityText(item, displayName(sender, roster, item.agent === true && item.kind !== "agent"), "", facts)), "");
    return Object.freeze({
      id: row.id, keys: Object.freeze([...new Set(keys)].sort()), kind: row.kind || "",
      title: plainTitle(facts.item || facts.title || row.title || item.title || "", 120),
      text: plainTitle(text, 200), sender, at: isInt(item.at) ? item.at : 0,
    });
  }
  sections() {
    const actor = this.actorNow();
    if (actor && this.sectionCounts?.actor === actor) return this.sectionCounts;
    if (actor) this.queueCount?.(0);
    return null;
  }
  threadCacheFor(api) {
    const actor = safely(() => this.provider()?.getActor?.() || "", ""), revision = safely(() => String(api.threadsRevision?.() ?? ""), "");
    if (!this.threadCache || this.threadCache.actor !== actor || this.threadCache.api !== api) {
      this.threadCache = { actor, api, models: new BoundedMap(200), pending: new Map() };
    }
    return { cache: this.threadCache, revision };
  }
  fetchThread(api, id) {
    const { cache, revision } = this.threadCacheFor(api), running = cache.pending.get(id);
    if (running) return running;
    const job = { quiet: false, done: null };
    job.done = Promise.resolve().then(() => api.thread(id)).then(m => m || null, () => null).then(model => {
      if (cache.pending.get(id) === job) cache.pending.delete(id);
      if (this.threadCache !== cache) return model;
      const before = cache.models.get(id)?.model ?? null;
      cache.models.set(id, { revision, model });
      if (!job.quiet && JSON.stringify(before) !== JSON.stringify(model)) this.changed();
      return model;
    });
    cache.pending.set(id, job);
    return job;
  }
  commentThread(id) {
    const api = this.commentsPluginApi();
    if (!api || typeof id !== "string" || !id) return null;
    const { cache, revision } = this.threadCacheFor(api), entry = cache.models.get(id);
    if (!entry || entry.revision !== revision) this.fetchThread(api, id);
    return entry?.model || null;
  }
  async warmCommentThreads(rows, { limit = 40, waitMs = 300 } = {}) {
    const api = this.commentsPluginApi();
    if (!api || !isArr(rows)) return;
    const { cache, revision } = this.threadCacheFor(api), ids = new Set();
    for (const r of rows) {
      if (ids.size >= limit) break;
      const ref = commentRef(r);
      if (ref) ids.add(ref.topicId);
    }
    const jobs = [...ids].filter(id => cache.models.get(id)?.revision !== revision).map(id => this.fetchThread(api, id));
    if (!jobs.length) return;
    for (const j of jobs) j.quiet = true;
    let timer = null;
    await Promise.race([Promise.all(jobs.map(j => j.done)), new Promise(res => { timer = setTimeout(res, waitMs); })]);
    clearTimeout(timer);
    for (const j of jobs) j.quiet = false;
  }
  async withCommentTarget(row, method, needMsg, act) {
    const identity = this.provider(), actor = identity?.getActor(), api = this.commentsPluginApi();
    if (typeof api?.[method] !== "function") throw new Error(needMsg);
    const thread = await api.thread(row.topicId);
    if (!thread || thread.deleted) throw new Error("This comment is no longer available.");
    const rev = safely(() => identity?.comments?.revision?.("document", thread.id) || null);
    const meta = {
      expectedTopicHeads: [...(rev?.expectedTopicHeads || thread.heads || [])],
      ...(typeof rev?.expectedSourceHash === "string" ? { expectedSourceHash: rev.expectedSourceHash } : {}),
    };
    if (!actor || !this.current(actor, identity) || api !== this.commentsPluginApi()) throw new Error("Identity or Comments changed; nothing was sent or changed, and your draft is safe.");
    return act(api, thread, meta, () => this.markThreadRead(actor, identity, row));
  }
  markThreadRead(actor, api, row) {
    if (this.sameIdentity(actor, api)) this.markActivity(activityRows(row), true, actor);
  }
  replyToComment(row, text) {
    return this.withCommentTarget(row, "add", "Enable Orbit Comments to reply.", async (api, thread, meta, mark) => {
      const comment = thread.comments?.find(i => i.id === row.commentId);
      if (!comment || comment.deleted) throw new Error("This comment is no longer available.");
      let res;
      try { res = await api.add({ topicKind: "document", topicId: row.topicId, parentId: row.commentId, text, expectedParentHeads: [...(comment.heads || [])], ...meta }); }
      catch (e) { throw new Error(t("The reply was not sent. {reason}", { reason: t(String(e?.message || "")) }).trim()); }
      mark();
      return res;
    });
  }
  async openCommentThread(actor, row, api, event = null) {
    const c = this.commentsPluginApi();
    if (typeof c?.openThread !== "function" && typeof c?.open !== "function") return this.openActivity(actor, row, api, event);
    const res = typeof c.openThread === "function"
      ? await c.openThread({ topicId: row.topicId, path: row.path || "", commentId: row.commentId || "" })
      : (safely(() => this.app.commands?.executeCommandById?.("orbit-comments:show-sidebar")), await c.open({ topicId: row.topicId, commentId: row.commentId }));
    this.markThreadRead(actor, api, row);
    return res;
  }
  resolveCommentThread(row, resolved) {
    return this.withCommentTarget(row, "resolve", "Enable Orbit Comments to resolve.", async (api, thread, meta, mark) => {
      await api.resolve(thread.id, resolved, { expectedHeads: [...(thread.heads || [])], ...meta });
      if (resolved) mark();
    });
  }
  async openReviewRequest(id) {
    const { api, actor, rows } = await this.snapshot();
    const entry = rows.find(r => r.id === id && r.kind === PROVIDED_KIND && r.category === "review-request");
    if (!entry) throw new Error("This review request is no longer waiting for you.");
    return this.openProvided(actor, entry, api);
  }
  notifierFor() {
    const host = globalThis.Notification, map = (this.notifiers ||= new Map());
    if (!map.has(host)) {
      const { createNotifier } = require("../../orbit-collab-core/native-notification");
      map.set(host, createNotifier({ Notification: host, onError: r => { if (this.active) { this.lastError = r.message; this.changed(); } } }));
    }
    return map.get(host);
  }
  permissionState() { const h = globalThis.Notification; return typeof h === "function" && ["granted", "denied", "default"].includes(h.permission) ? h.permission : "unsupported"; }
  bannerState() {
    if (!this.delivery) return "unavailable";
    if (!this.delivery.state.enabled) return "off";
    const p = this.permissionState(), c = this.device.check;
    return p !== "granted" ? p : c === "seen" ? "confirmed" : ["pending", "missed"].includes(c) ? c : "untested";
  }
  async permission() { const r = await this.notifierFor().requestPermission(); if (!r.ok) throw new Error(r.message); this.lastError = ""; await this.retry(); }
  async sendTest() {
    if (this.permissionState() === "default") { const g = await this.notifierFor().requestPermission(); if (!g.ok) throw new Error(g.message); }
    const r = this.notifierFor().notify({ title: "Orbit", body: t("This is a test banner from Orbit. If you can read it, banners work on this device."), tag: "orbit-test" });
    if (!r.ok) throw new Error(r.message);
    this.saveDevice({ check: "pending", at: Date.now() });
  }
  confirmBanner(seen) { this.saveDevice({ check: seen ? "seen" : "missed", at: Date.now() }); }
  openSystemSettings() {
    const url = SETTINGS_URL[platform()];
    if (!url) throw new Error("Allow Obsidian in your system notification settings.");
    const shell = safely(() => require("electron")?.shell);
    return typeof shell?.openExternal === "function" ? shell.openExternal(url) : window.open(url);
  }
  openSettings() {
    const s = this.app.setting;
    if (typeof s?.open !== "function") throw new Error("Open Settings → Orbit Notify.");
    s.open();
    s.openTabById?.(this.manifest.id);
  }
  failures(actor) { const b = this.delivery?.state.actors[actor]; return b ? Object.values(b.receipts).filter(e => e.status === "failed").length : 0; }
  async snapshotOf(member) {
    const snap = await this.snapshot();
    if (snap.actor !== member) throw refuse(ERR.changed, "CONFLICT");
    return snap;
  }
  async needSnapshot(member = this.actorNow()) {
    if (!this.delivery) throw new Error(ERR.receipts);
    return this.snapshotOf(member);
  }
  async retry() {
    const { actor, api, rows } = await this.needSnapshot();
    await this.delivery.retry(actor, this.reminderRows(rows), api);
    await this.refresh();
  }
  async markAllRead(member) {
    const { actor, api, rows } = await this.needSnapshot(member);
    const unread = this.activityEntries(actor, api, rows).flatMap(activityRows).filter(r => !r.read);
    if (unread.length) this.markActivity(unread, true, actor);
  }
  async snooze(id, ms, member) {
    const { actor, api, rows } = await this.needSnapshot(member);
    await this.delivery.snooze(actor, id, ms, this.reminderRows(rows), api);
    this.accountOf(actor)?.set(`z:${id}`, Date.now() + ms);
    this.changed();
    this.refreshCycle.armSnooze();
  }
  snoozeEnds() { return [...this.store().entries("z:").values()].map(e => e?.value).filter(isInt); }
  feedDetails() {
    const st = this.feed?.status, actor = this.actorNow(), sha = (actor ? this.delivery?.cursor(actor) : null)?.head.slice(0, 7) || "—";
    if (!st?.at) return t("Not run yet.");
    const time = new Date(st.at).toLocaleString(language());
    return st.state === "unavailable"
      ? t("Unavailable since {time}: {reason} · cursor {sha}", { time, reason: t(st.reason), sha })
      : t("Last run {time} · cursor {sha}", { time, sha });
  }
  analyzed(path) {
    if (!path || inStore(path) || ptMod().isPersonalTaskPath(path)) return false;
    return safely(() => { const f = fileOf(this.app, path); return !require("../../orbit-core/collab/properties").boardKindOf(path, f && this.app.metadataCache.getFileCache(f)?.frontmatter); }, false);
  }
  verifiedMaintainers() { const list = this.teamSettings()?.maintainers; return isArr(list) ? list.filter(validLogin) : null; }
  async maintainerLogins() { return this.verifiedMaintainers() || (safely(() => this.provider()?.admins?.(), null) || []).filter(validLogin); }
  async resendMentions(path, { notice = true } = {}) {
    const api = this.provider(), actor = api?.getActor();
    if (!actor || !this.current(actor, api)) throw new Error(ERR.identity);
    const file = fileOf(this.app, path);
    if (!(file instanceof TFile) || file.extension !== "md" || !this.allowed(file.path, api)) throw new Error("Choose a Markdown page that Orbit may read.");
    const refusal = require("../../orbit-core/collab/edit-refusal").editRefusal(safely(() => api.access?.can?.("edit", file.path) || null), { managed: this.accessManaged(api) });
    if (refusal?.pending) throw new Error(refusal.reason === "loading" ? "Access rules are still loading. Wait a moment and try again." : ERR.identity);
    if (refusal) {
      const members = memberList(api), owners = refusal.owners.map(l => `@${members.find(m => m.id === l)?.label || l}`);
      throw new Error(owners.length
        ? t("{owners} in charge of this page: only they can send its mentions again.", { owners: owners.join("、") })
        : t("You may not edit this page, so you cannot send its mentions again."));
    }
    const raw = await this.app.vault.read(file);
    let properties = {}, body = raw;
    try { ({ properties, body } = mdMod().splitFrontmatter(raw, parseYaml)); } catch { throw new Error("Fix this page's properties first."); }
    if (!actMod().mayResend(actor, properties || {}, await this.maintainerLogins())) {
      throw new Error("Only the page's owner and contributors, the team's maintainers and the members its orbit_notify_senders lists can send its mentions again.");
    }
    const spans = mdMod().mentionSpans(body, api.getMembers());
    if (!spans.length) throw new Error("This page mentions nobody.");
    const comments = api.comments;
    if (typeof comments?.capture !== "function" || typeof comments.add !== "function") throw new Error(ERR.identity);
    const names = spans.some(s => s.all) ? ["@所有人"] : [...new Set(spans.filter(s => !s.all && s.login && s.login !== actor).map(s => s.login))].map(l => `@${l}`);
    if (!names.length) throw new Error("This page mentions nobody.");
    const anchor = await comments.capture({ path: file.path, expectedHash: mdMod().digest(raw), from: 0, to: 0 });
    if (!this.current(actor, api)) throw new Error(ERR.changed);
    const rec = await comments.add({ topicKind: "document", text: `${names.join(" ")} ${t("Please read the mentions on this page again.")}`, anchor, expectedSourceHash: anchor.documentHash });
    if (notice) new Notice(t("This page's mentions go out again as a comment on the page."));
    return { path: file.path, commentId: rec?.id || "" };
  }
  registerNoticeReferences() {
    if (!this.active) return;
    const refs = safely(() => pluginApi(this.app, "orbit-identity")?.references || null);
    if (refs?.version !== 1 || typeof refs.register !== "function") return;
    if (safely(() => (refs.declarations?.() || []).some(e => e?.kind === NOTICE_REFERENCES.kind), true)) return;
    this.noticeReferences = safely(() => refs.register({ ...NOTICE_REFERENCES, list: () => this.noticeReferenceRecords() }));
  }
  noticeReferenceRecords() {
    return (this.noticesMemo?.list || []).map(({ record: r }) => ({
      kind: NOTICE_REFERENCES.kind, id: r.id, category: NOTICE_REFERENCES.category, title: r.title || "", owner: r.by,
      people: (r.to || []).filter(l => l !== "*"), state: "active", written: "person", may: { keep: true, archive: false },
      detail: { step: "none", paths: [...(r.paths || [])], tasks: [...(r.tasks || [])], decisions: [...(r.decisions || [])] },
    }));
  }
  async updateTask(actor, api, id, patch, shown) {
    if (!this.current(actor, api)) throw new Error(ERR.changed);
    const board = this.boardApi();
    if (typeof board?.updateTask !== "function") throw new Error("Enable Orbit Board to change this task.");
    await board.updateTask(id, patch, { actor, shown });
  }
  completeTask(a, api, id, { status }) { return this.updateTask(a, api, id, { status: "done" }, { status }); }
  submitTask(a, api, id, { status }) { return this.updateTask(a, api, id, { status: "in-review" }, { status }); }
  setDue(a, api, id, due, { due: from }) { return this.updateTask(a, api, id, { due }, { due: from }); }
  async castVote(actor, api, id, choices, shown) {
    if (!this.current(actor, api)) throw new Error(ERR.changed);
    const dec = this.decisionsApi();
    if (typeof dec?.vote !== "function") throw new Error("Update and enable Orbit Decisions to vote here.");
    try { await dec.vote(id, choices, { shown }); }
    catch (error) { this.changed(); throw error; }
  }
  async openInbox() {
    if (!this.active) return;
    const leaves = this.app.workspace.getLeavesOfType(VIEW);
    let leaf = leaves[0];
    for (const extra of leaves.slice(1)) safely(() => extra.detach?.());
    if (!leaf) {
      leaf = this.app.workspace.getRightLeaf(false);
      if (!leaf) throw new Error("The right sidebar is unavailable.");
      await leaf.setViewState({ type: VIEW, active: true });
    }
    await this.app.workspace.revealLeaf(leaf);
    return leaf.view;
  }
  async request(input) {
    try { return await this.handleRequest(input); }
    catch (e) { throw reqErr().requestError(e); }
  }
  async handleRequest(input) {
    if (!isObj(input) || typeof input.operation !== "string") throw refuse("Provide a JSON request object with an operation.");
    const op = input.operation, fields = hasOwn(reqFields().NOTIFY_REQUEST_FIELDS, op) ? reqFields().NOTIFY_REQUEST_FIELDS[op] : null;
    if (!fields) throw refuse(`Unknown Orbit Notify operation: ${op}`, "UNKNOWN_OPERATION");
    const unknown = Object.keys(input).filter(k => !fields.includes(k));
    if (unknown.length) throw refuse(`Unknown ${op} fields: ${unknown.join(", ")}.`);
    if (input.read !== undefined && typeof input.read !== "boolean") throw refuse("read must be true or false.");
    switch (input.operation) {
      case "notify.review": return this.reviewRequest(input);
      case "notify.notice": return this.noticeRequest(input);
      case "notify.withdraw": return this.withdrawNotice(input.notice);
      case "notify.list": return this.listRequest();
      case "notify.stats": return this.statsRequest(input);
      case "notify.resend": return this.resendMentions(input.path, { notice: false });
      case "notify.read": return this.markReadIds(input.ids, input.read !== false);
      case "notify.archive": return this.archiveIds(input.ids);
      case "notify.restore": return this.restoreIds(input.ids);
      case "notify.board": return this.boardRequest(input);
      case "notify.get": return this.getRequest(input);
      case "notify.ack": return this.ackRequest(input);
      case "notify.identities": return this.identitiesRequest(input);
      default: throw refuse(`Unknown Orbit Notify operation: ${op}`, "UNKNOWN_OPERATION");
    }
  }
  checkIds(ids) {
    if (!isArr(ids) || !ids.length || ids.length > 500 || ids.some(id => typeof id !== "string" || !HASH.test(id))) {
      throw refuse("Invalid notification IDs.");
    }
    return [...new Set(ids)];
  }
  activityMap(actor, api, rem) { return new Map(this.activityEntries(actor, api, rem, { record: false }).flatMap(activityRows).map(r => [r.id, r])); }
  async batchIds(ids, member, fn) {
    const list = this.checkIds(ids), { actor, api, rows } = await this.snapshotOf(member);
    return { updated: fn(list, actor, api, rows, this.activityMap(actor, api, rows)) };
  }
  markReadIds(ids, read = true, member = this.actorNow()) {
    if (typeof read !== "boolean") return Promise.reject(refuse("read must be true or false."));
    return this.batchIds(ids, member, (list, actor, _api, _rows, act) => {
      const notices = new Map((this.noticeBoard(actor)?.items || []).filter(i => i.row).map(i => [i.row, i]));
      const rows = list.filter(id => (act.has(id) ? act.get(id).read !== read : notices.has(id) && notices.get(id).read !== read));
      const todos = list.filter(id => !act.has(id) && !notices.has(id) && this.todoRead(id, actor) !== read);
      if (rows.length) this.markActivity(rows, read, actor);
      if (todos.length) this.markTodos(todos, read, { actor });
      return rows.length + todos.length;
    });
  }
  archiveIds(ids, member = this.actorNow()) {
    return this.batchIds(ids, member, (list, actor, api, rows, act) => {
      const open = new Map(this.todoList(rows, api, actor, Date.now(), { record: false }).open.map(r => [r.id, r]));
      const wanted = list.filter(id => open.has(id)), news = list.filter(id => act.has(id) && !act.get(id).read);
      if (wanted.length) this.archiveTodos(wanted, [...open.values()], actor);
      if (news.length) this.markActivity(news, true, actor);
      return wanted.length + news.length;
    });
  }
  restoreIds(ids, member = this.actorNow()) {
    return this.batchIds(ids, member, (list, actor, api, rows, act) => {
      const arch = new Map(this.todoList(rows, api, actor, Date.now(), { record: false }).archived.filter(r => !r.acknowledged).map(r => [r.id, r]));
      const wanted = list.filter(id => arch.has(id)), news = list.filter(id => act.get(id)?.read === true);
      for (const id of wanted) this.restoreTodo(id, arch.get(id), actor);
      if (news.length) this.markActivity(news, false, actor);
      return wanted.length + news.length;
    });
  }
  menuView() { return this.app.workspace.getLeavesOfType?.(VIEW)?.[0]?.view || null; }
  menuActions(id) { return (this.menuView()?.menus?.get(id) || []).map(({ action, label }) => ({ action, label })); }
  runMenuAction(id, action) {
    const entry = this.menuView()?.menus?.get(id)?.find(i => i.action === action);
    if (!entry) throw refuse("This action is not available for that to-do.", "CONFLICT");
    entry.run();
    return { ran: action };
  }
  async reviewRequest(input) { return this.noticeRequest(input, { review: true }); }
  async noticeRequest(input, { review = false } = {}) {
    if (!this.delivery) throw refuse("Notification state is unavailable. Review Orbit Notify before sending a notice.", "NOT_READY");
    const api = this.provider(), actor = api?.getActor();
    if (!actor || !this.current(actor, api)) {
      throw refuse(`No current Orbit identity: enable Orbit Identity with the operator's Git identity and resolve its diagnostics before ${input.operation}.`, "NOT_READY");
    }
    const agentId = require("../../orbit-core/collab/agent-identity");
    if (!review && input.agent === undefined) throw refuse("agent is required: name the agent that sends the notice as { harness, model }, with or without co-senders.");
    if (!review && !agentId.normalizeAgent(input.agent)) throw refuse(agentId.INVALID_AGENT);
    if (typeof input.key === "string" && input.key.startsWith("orbit:")) throw refuse("Keys that start with orbit: belong to Orbit's own notices.");
    const summary = typeof input.summary === "string" ? input.summary.replace(/[\x00-\x1f\x7f-\x9f]/g, " ").trim() : "";
    if (review && (!summary || summary.length > 200)) throw refuse("summary must be 1–200 characters.");
    const list = (name, max) => {
      const v = input[name] ?? [];
      if (!isArr(v) || v.length > 20 || v.some(i => typeof i !== "string" || !i || i.length > max) || new Set(v).size !== v.length) {
        throw refuse(`${name} must be a list of at most 20 unique, non-empty strings.`);
      }
      return [...v];
    };
    const paths = list("paths", 1024), decisions = list("decisions", 256), tasks = list("tasks", 256);
    if (input.key !== undefined && (typeof input.key !== "string" || !/^[A-Za-z0-9._:-]{1,128}$/.test(input.key))) {
      throw refuse("key must be 1–128 characters from A–Z, a–z, 0–9, '.', '_', ':' and '-'.");
    }
    if (input.to !== undefined && input.to !== "*" && !isArr(input.to)) {
      throw refuse('to must be "*" for everyone or a list of identities: member logins, agents of members or patterns.');
    }
    const to = input.to === undefined ? [actor] : input.to === "*" ? ["*"] : input.to, I = idsMod(), recipients = I.parseIdentities(to);
    if (!recipients) throw refuse(I.INVALID_IDENTITY);
    const members = new Set(memberList(api).map(m => m.id));
    for (const { login } of recipients) if (login !== "*" && !members.has(login)) throw refuse(`Not a member of the team: ${login}`);
    const skipped = [];
    if (review) {
      if (input.with !== undefined) throw refuse("notify.review names no co-senders; use notify.notice.");
      for (const path of paths) {
        try {
          const pg = api.reviews?.check ? await api.reviews.check(path) : this.review(api, path);
          if (pg && pg.state !== "none" && pg.state !== "approved") await api.reviews?.ensureDecision?.(path);
        } catch (error) { skipped.push({ path, reason: error.message }); }
      }
    }
    if (!this.current(actor, api)) throw refuse(ERR.changed, "CONFLICT");
    const body = typeof input.body === "string" && input.body.trim() ? input.body : summary;
    const key = input.key || (review ? `c-${mdMod().digest(JSON.stringify([paths, decisions, tasks, summary, recipients.map(I.identityId).sort(), input.title || "", body])).slice(0, 32)}` : undefined);
    const posted = await this.postNotice({ to, with: input.with, title: input.title, body, paths, tasks, decisions, key, days: input.days, agent: input.agent ?? null, byAgent: true });
    const local = this.noticeRowOf(actor, posted.path, posted.notice, posted.recipients || undefined);
    const addressed = posted.recipients
      ? { recipients: posted.recipients.map(i => I.identityKey(i)), ...(posted.senders?.length > 1 ? { senders: posted.senders.map(i => I.identityKey(i)) } : {}) }
      : {};
    if (skipped.length) addressed.skipped = skipped;
    if (!local) return { notice: posted.notice.id, status: posted.duplicate ? "duplicate" : "posted", ...addressed };
    let ingested;
    try { ingested = await this.delivery.ingest(actor, { rows: [local] }, api); }
    catch (error) { this.logger?.warn?.("notify.notice-delivery-failed", { error: error?.name || "Error" }); }
    if (!ingested || ingested.status === "unavailable") return { id: local.id, notice: posted.notice.id, status: "pending", ...addressed };
    if (ingested.duplicates || posted.duplicate) return { id: local.id, notice: posted.notice.id, status: "duplicate", ...addressed };
    try { await this.refresh(); } catch {}
    const st = this.delivery.receipt(actor, local.id)?.status;
    return {
      id: local.id, notice: posted.notice.id,
      status: ["submitted", "folded", "failed"].includes(st) ? st : this.delivery.state.enabled ? "pending" : "disabled",
      ...addressed,
    };
  }
  async listRequest() {
    const { actor, api, rows } = await this.snapshot(), receipts = this.delivery?.state.actors[actor]?.receipts || {}, st = this.feed?.status || {};
    const strip = ({ title: _t, summary: _s, reminder: _r, rows: _w, parts: _parts, mentionChange: _change, editHeads: _heads, ...r }) => r;
    const stateOf = r => {
      const th = r.kind === "comment" && r.topicKind === "document" ? this.threadCache?.models.get(r.topicId)?.model : null;
      const info = th?.document && docState().DOCUMENT_STATE_LOOKS[th.document.state]
        ? th.document : this.itemFacts.documentStateOf(r.path || r.sourcePath || (r.kind === "page" ? r.targetId : ""));
      return info ? { state: info.state, ...(info.path && info.path !== r.path ? { statePath: info.path } : {}) } : {};
    };
    const activity = [...this.activityMap(actor, api, rows).values()].map(r => {
      const extra = r.reminder ? { targetId: r.reminder.targetId, sourcePath: r.reminder.sourcePath || "", ...(r.reminder.commentId ? { commentId: r.reminder.commentId } : {}) } : {};
      return { ...strip(r), ...extra, ...stateOf(r), section: activitySection(r) };
    });
    return {
      actor, feed: { state: st.state || "idle", reason: st.reason || "", at: st.at || 0, cursor: this.delivery?.cursor(actor)?.head || "" },
      activity,
      todo: this.todos(rows).map(r => ({
        ...strip(r), ...stateOf(r), section: todoSection(r) || "tasks",
        delivery: receipts[r.id]?.status || "", read: this.todoRead(r.id), archived: this.archivedAt(r) !== undefined,
      })),
    };
  }
  hasUnsavedWork() { return Boolean(this.active && this.replies?.unsaved()); }
  unload() { this.unloading = true; return super.unload(); }
  onunload() {
    safely(() => this.noticeReferences?.());
    this.noticeReferences = null;
    void this.logger?.dispose().catch(() => {});
    this.active = false;
    this.lifetime?.abort();
    for (const k of ["_refreshCycle", "_feed", "delivery", "provided"]) this[k]?.dispose();
    clearTimeout(this.countTimer);
    clearTimeout(this.settingsTab?.foldTimer);
    this.countEl = null;
    for (const n of this.notifiers?.values() || []) n.dispose();
    this.notifiers = this.api = this._itemFacts = null;
    if (this.statsRuntime) this.dropStats();
    this._git?.drop();
    this.announce?.cancel();
    void this.account?.store?.dispose?.();
    this.account = null;
    this.app.workspace.trigger("orbit-notify:changed");
    require("../../orbit-core/ui/floating").closeOverlays(this);
    require("../../orbit-core/ui/kit-styles-runtime").releaseKitStyles(this);
  }
};

for (const [load, prop, names] of [
  [noticesMod, "Notices", "invalidateNotices notices readNotices noticeRecipientsOf noticeSendersOf noticeOf noticeRowOf noticeOfAgentRow"
    + " noticeRows noticeShown visibleNotices ingestNotices pruneNotices postNotice ensureFolders withdrawNotice noticeBoard noticeItemOf"],
  [agentBoardMod, "AgentBoard", "requestIdentity identityHash agentReadKey rememberIdentity boardContext boardEntries boardRequest getRequest"
    + " threadOut ackRequest collectAgents knownIdentities identitiesRequest"],
  [bulletinMod, "Bulletin", "bulletinState saveBulletin bulletinChecks requireActor bulletinData readBulletin bulletinEvents bulletinRecords"
    + " bulletinPending checkBulletinRows settleBulletinRow bulletinShows markVisit openBulletinItem openBulletinChanges openBulletin bulletinStart"],
  [todosMod, "Lists", "actorOf arrivals activityRead deletedSubject activity activityEntries providedEntries mentionRows coveredBy tellerOf toldByReminder mentionEntries"
    + " mentionTimes livePath liveRow accountOf marksOf markActivity noteSince todoRead markTodos settleTodo markDelivered markAllTodosRead archiveTodos restoreTodo"
    + " pageTarget priorPageIds archivedAt snapshotRow todoList deleteConfirmed endState todos"],
  [navMod, "Navigation", "routeBoard sameIdentity requireSame openMode headRow nearNote noted openHistory landed openConflict openTarget"
    + " openMention openProvided requirePage editSpan openActivity thawed goActivity openNotice openEditHistory openTopic"
    + " openPath openPlaceRecord openRecord openDecision openTask openReminder"],
  [releasesMod, "Releases", "invalidateReleases releases readReleases trustedReleases upToDate releaseRows ingestReleases releaseOf openRelease"
    + " releasePrompt copyReleasePrompt restartObsidian"],
  [statsMod, "Stats", "statsEngine statsData statsBackfill dropStats statsRequest"],
]) {
  for (const name of names.split(" ")) {
    Object.defineProperty(module.exports.prototype, name, {
      configurable: true, writable: true,
      value(...args) { return load()[prop].prototype[name].apply(this, args); },
    });
  }
}
module.exports.ACCOUNT_RETENTION = ACCOUNT_RETENTION;
module.exports.COLLAB_SECTIONS = COLLAB_SECTIONS;
