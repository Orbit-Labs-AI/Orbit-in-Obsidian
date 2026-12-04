"use strict";
const { Plugin, PluginSettingTab, Setting, Notice, TFile, parseYaml } = require("obsidian");
const { createNotifier } = require("../../orbit-collab-core/native-notification");
const { documentLifecycle, boundDecision, NotificationDelivery, initialState, validRows, quote, plainTitle, rowId, KINDS } = require("../../orbit-collab-core/notifications");
const { todoSection, activitySection, legacyPaneOf, sectionKeyOf, activityKeysOf, TODO_SECTIONS, ACTIVITY_SECTIONS } = require("../../orbit-collab-core/notify-sections");
const { archivedPath, hiddenPath, protectedPath, safePath, mentionSpans, splitFrontmatter, digest } = require("../../orbit-collab-core/markdown");
const { mayResend, mentionText } = require("../../orbit-collab-core/activity");
const { configurePermissions } = require("../../orbit-collab-core/permissions");
const { decisionState } = require("../../orbit-core/collab/decisions-tally");
const { validLogin } = require("../../orbit-core/runtime/login");
const { useSidebarTabs, revealSideView } = require("../../orbit-core/runtime/sidebar-tabs");
const { inStore, place, placeOf, recordFile, followLayout } = require("../../orbit-collab-core/store-layout");
const { teamConfigPath, rootNames } = require("../../orbit-collab-core/vault-paths");
const { AccountState, deviceIdOf, reloadAccountStates } = require("../../orbit-collab-core/account-state");
const { isPersonalTaskPath, parsePersonalTasks } = require("../../orbit-collab-core/personal-tasks");
const { reviewState, reviewersOf } = require("../../orbit-collab-core/review-state");
const { boardKindOf } = require("../../orbit-collab-core/properties");
const { t, language, configureI18n, registerCatalogs, languageResolver } = require("../../orbit-core/runtime/i18n");
const { releaseKitStyles } = require("../../orbit-core/ui/kit-styles");
const { createLogger } = require("../../orbit-collab-core/diagnostics");
const { useGitLogger, GitHistory, gitBinary } = require("../../orbit-collab-core/git-history");
const { frameBatched } = require("../../orbit-collab-core/schedule");
const { changeBus } = require("../../orbit-core/runtime/change-bus");
const { startupScheduler } = require("../../orbit-core/runtime/startup");
const { ActivityFeed, FEED_BUSY_RETRY_MS } = require("./feed");
const {
  VIEW, DEVICE, SHARE_MIN, SHARE_MAX, PANE_ID, SEEN_MAX, PANES, COLLAB_SECTIONS, isAcceptance, SNAPSHOT_MAX, HASH,
  SETTINGS_URL, NEEDS, STEPS, FEED_STATUS, CANDIDATES, REFRESH_EVENTS, REDRAW_EVENTS, EPOCH_EVENTS, workspaceQuiet,
  node, glyph, memberList, basename, platform, record, dueText, isObj, safely, errCode, pluginApi, BoundedMap,
} = require("./common");
const { readGitHeadSignature } = require("./git-head");
const { DeliveryStore, deliveryFolder, UNREADABLE_STATE } = require("./delivery-store");
const {
  leadingEdge, cycleRunner, POLL_INTERVAL_MS, POLL_MAX_INTERVAL_MS, MORE_DELAY_MS, COUNT_DELAY_MS, COUNT_SOON_MS,
  FOCUS_REFRESH_AFTER_MS, HELD_RECHECK_MS, SNOOZE_SLACK_MS, SNOOZE_TIMER_MAX_MS, MAINTAINERS_MAX_AGE_MS, BALLOTS_MAX_AGE_MS,
} = require("./refresh-loop");
const { ProvidedRows, PROVIDED_KIND } = require("./providers");
const { ReminderView } = require("./view");
const { Lists } = require("./todos");
const { Navigation } = require("./navigate");
const { Releases } = require("./releases");
const { BulletinView, Bulletin, BULLETIN, bulletinState } = require("./bulletin");
const { Stats } = require("./stats-data");

const requestErrors = () => require("../../orbit-core/runtime/request-errors");
const noticesModule = () => require("./notices");
const agentBoardModule = () => require("./agent-board");
const requestFields = () => require("./request-fields");
const identitiesModule = () => require("../../orbit-core/collab/identities");
const documentState = () => require("../../orbit-core/collab/document-state");
const excerpts = () => require("./excerpts");

const LOCAL_CATALOG = Object.freeze({
  "@All": "@所有人", "All members": "全部成员", "All votes are in: end the vote to record the result": "所有人都已投票：结束投票以记录结果",
  "Assigned to you": "指派给你", "Authors": "作者", "Closed decisions": "已结束的决策", "Deadline needs confirmation": "截止日期待确认",
  "Decision": "决策", "Decision requested": "请你做决定", "Document deleted": "文档已删除", "Document review pending": "文档待审阅",
  "Documents": "文档", "Draft decision needs owner action": "决策草稿待你处理", "Due soon": "即将到期", "Due {date}": "截止 {date}",
  "Edited after your vote: review it and vote again": "你投票后已修改，请重新查看并投票", "Enable the matching collaboration plugin to open this reminder.": "请启用对应的协作插件，再打开这条提醒。",
  "End voting": "结束投票", "Group by": "分组", "Local reminders are not ready.": "本机提醒尚未就绪。", "Member": "成员",
  "Mentioned in a comment": "评论中有人提及你", "Mentioned or assigned": "有人提及你或指派给你", "More actions": "更多操作", "My reminders": "我的提醒",
  "No pending reminders.": "暂无待处理的提醒。", "No votes by the deadline: the vote now runs until {date}": "截止时无人投票，投票已延长到 {date}",
  "No votes by the deadline: the vote waits until decision editing is switched on": "截止时无人投票；团队开启决策编辑后才会自动延长",
  "Open item": "打开条目",
  "Orbit could not read the earlier reminder receipts in {path}, so they were not moved to your account; the file is kept as it is.": "Orbit 无法读取 {path} 中旧的提醒已读记录，因此没有迁移到你的账号；该文件保持原样。",
  "Orbit: {count} new reminder(s). Open Show my reminders to review them.": "Orbit：有 {count} 条新提醒。请运行“查看我的提醒”命令查看。",
  "Other leads at the deadline: decide the outcome": "截止时“其他”领先：请决定结果", "Overdue": "已逾期",
  "Reminder changed or disappeared; refresh before acknowledging it.": "提醒已更改或消失；请刷新后再标为已读。",
  "Reminder changed or disappeared; refresh before opening it.": "提醒已更改或消失；请刷新后再打开。", "Reminders unavailable": "提醒暂不可用",
  "Reminders: {count}": "提醒：{count}", "Resolve collaboration diagnostics before reading reminders.": "请先处理协作诊断中的问题，再查看提醒。",
  "Restore": "恢复", "Set due date": "设置截止日期", "Show {count} more": "再显示 {count} 条",
  "Showing the first 200 reminders. Acknowledge reviewed items to see more.": "当前显示前 200 条提醒。把已查看的提醒标为已读后可查看更多。",
  "Start voting": "开始投票", "Team settings · managed by {maintainers}": "团队设置 · 由 {maintainers} 统一管理",
  "This decision was deleted.": "这项决策已被删除。", "This task is no longer available.": "此任务已不可用。",
  "Tied at the deadline: break the tie": "截止时平票，请你拍板",
  "Tied at the deadline: you can break the tie once decision editing is switched on": "截止时平票；团队开启决策编辑后你才能拍板",
  "Too few voters by the deadline: the vote now runs until {date}": "截止时投票人数未达到最少人数，投票已延长到 {date}",
  "Too few voters by the deadline: the vote waits until decision editing is switched on": "截止时投票人数未达到最少人数；团队开启决策编辑后才会自动延长",
  "Unavailable outcome": "未知选项", "Untitled": "未命名", "Update Orbit": "更新 Orbit", "View on the board": "在看板中查看", "Vote": "投票",
  "Voting has ended: open it to see the result": "投票已截止，点击查看结果", "Waiting for your acceptance": "等待你验收",
  "Your reminders. Acknowledging one archives it on all your devices after they sync; other members see only their own reminders.": "你的提醒。标为已读后，你的所有设备同步后都会归档它；其他成员只看到各自的提醒。",
  "Your vote is requested": "邀请你投票", "Your vote no longer counts after an edit: vote again": "修改后你的投票已失效，请重新投票",
  "{count} replies": "{count} 条回复", "{count} votes": "{count} 票",
  "Not set": "未设置", "All identified members": "所有成员", "No minimum": "不限", "Linked task unavailable": "关联任务不可用",
  "{field}: {changes}": "{field}：{changes}", "{field}: {from} → {to}": "{field}：{from} → {to}",
  "Broke the tie: {option}": "拍板：{option}", "Voting ended at the deadline": "投票已截止",
  "Tied, waiting for {name}": "平票，等待 {name} 拍板", "Tied": "平票", "Other leads, waiting for the owner": "「其他」领先，等待发起人决定",
  "Admin": "管理员", "Cleared": "已清空", "Counting": "计票中", "Change history": "变更历史",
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
  () => require("../../orbit-core/locales/shared/loading"),
  LOCAL_CATALOG,
]);

const SNAPSHOT_MS = 30000;
const ACCOUNT_RETENTION = Object.freeze({ default: 180, prefixes: Object.freeze({ "r:": 30, "b:": 30, "z:": 31, "ia:": 30, "ix:": 30 }) });
const THREAD_CACHE_MAX = 200, THREAD_WARM_MAX = 40, THREAD_WARM_MS = 300, DOCUMENT_STATES_MS = 60000;
const NOTICE_REFERENCES = Object.freeze({
  kind: "notice", category: "notifications", written: "person",
  follows: Object.freeze({
    rename: "A notice keeps the pages, tasks and decisions it was sent with; Notify and Board open each page at its current path.",
    archive: "A notice is a message, not part of a page: it stays when a page it names is archived.",
    restore: "A notice does not change when a page it names comes back.",
    delete: "As archive: the notice stays until it expires or its sender withdraws it.",
  }),
});
const IDENTITY_READY = "identity:reminders", RIBBON_TITLE = "Orbit Notify";
const QUIET_STORE_PLACES = new Set(["accounts", "devices", "anchors", "index", "conflicts", "boards", "diagnostics", "explorer", "history", "historyPacks", "reports", "catalog", "staging"]);
const notReady = (message, extra = {}) => Object.assign(new Error(message), { notReady: true, ...extra });
const OPEN_IN = ["reuse", "current", "tab"];
const OPEN_IN_LABELS = { reuse: "Go to the tab that shows it, else use the current tab", current: "Open in the current tab", tab: "Open in a new tab" };
const PERMISSION = {
  granted: "System notifications: allowed",
  denied: "System notifications: blocked. Allow Obsidian in your system notification settings.",
  default: "System notifications: not enabled yet",
  unsupported: "System notifications are unavailable on this device.",
};
const KIND_SETTINGS = [
  ["mention", "Mentions and assignments", "Someone mentions you or @all, asks for your decision, or assigns a page or task to you."],
  ["task", "Task updates", "A task you created or assigned was completed."],
  ["comment", "Discussions", "Comments on your text, pages, tasks or decisions, replies to you, and replies in threads you joined."],
  ["edit", "Edits", "Another member edits text you wrote or a page you own."],
  ["decision", "Decision results", "A decision you could vote on has an outcome."],
  ["review", "Agent page reviews", "An agent page waits for your review or re-review, or a reviewer asks for changes to your page."],
  ["agent", "Notices", "Announcements to everyone, messages to you, and your own agents' reports."],
];
const PRIORITY = { urgent: ["Urgent", "red"], high: ["High", "orange"], medium: ["Medium", "yellow"], low: ["Low", "gray"] };
const TASK_STATUS = { backlog: ["Backlog", "gray"], todo: ["To do", "gray"], "in-progress": ["In progress", "yellow"], "in-review": ["In review", "purple"], done: ["Done", "green"], canceled: ["Canceled", "gray"] };
const VOTE_PHASE = { draft: ["Draft", "gray"], voting: ["Voting", "purple"], ended: ["Ended", "gray"], closed: ["Closed", "gray"] };
const COMMAND_SPECS = [
  ["open-bulletin", "Open team activity", p => p.openBulletin({ focus: true })],
  ["open-inbox", "Open notification inbox", p => p.openInbox()],
  ["request-permission", "Enable system notifications", p => p.permission()],
  ["send-test-banner", "Send test banner", p => p.sendTest()],
  ["retry-banners", "Retry failed banners", p => p.retry()],
  ["mark-all-read", "Mark all activity read", p => p.markAllRead()],
];
const STATE_UNREADABLE = "Notification state could not be loaded. Preserve data.json; no receipts were reset and no banners will be sent.";
const DEVICE_UNREADABLE = "Notification state could not be loaded. Preserve the files in Orbit Notify's delivery folder; no receipts were reset and no banners will be sent.";

function memoryStore() {
  const values = new Map(), stamps = new Map();
  const put = (k, v, at = Date.now()) => { if (v === null) values.delete(k); else values.set(k, v); stamps.set(k, at); };
  return {
    memory: true, load: async () => {}, get: k => values.get(k), stamp: k => stamps.get(k) || 0,
    entries: (prefix = "") => new Map([...values].filter(([k]) => k.startsWith(prefix)).map(([k, v]) => [k, { value: v, at: stamps.get(k), device: "" }])),
    set: (k, v, at) => { put(k, v, at); return true; },
    setMany: (obj, at) => { for (const [k, v] of Object.entries(obj)) put(k, v, at); return true; },
    touch: () => false, dispose: async () => {},
  };
}
const documentHidden = () => safely(() => typeof document !== "undefined" && document.hidden === true, false);
const headMoveOf = detail => {
  const lists = ["added", "modified", "deleted"].map(k => detail?.[k]);
  return { paths: lists.every(Array.isArray) ? lists.flat().filter(p => typeof p === "string") : null, pulled: detail?.own !== true, own: detail?.own === true };
};
function ballotsByDecision(list) {
  const index = new Map();
  for (const b of Array.isArray(list) ? list : []) {
    const keys = new Set([b?.values?.decisionId, typeof b?.id === "string" && b.id.includes("--") ? b.id.slice(0, b.id.lastIndexOf("--")) : ""].filter(k => typeof k === "string" && k));
    for (const k of keys) (index.get(k) || index.set(k, []).get(k)).push(b);
  }
  return index;
}
function dueTone(value) {
  const day = String(value || "").slice(0, 10);
  if (!/^\d{4}-\d\d-\d\d$/.test(day)) return "gray";
  const fmt = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const today = new Date(), soon = new Date(today);
  soon.setDate(soon.getDate() + 3);
  return day < fmt(today) ? "red" : day <= fmt(soon) ? "orange" : "gray";
}
function outcomeLabel(values) {
  const o = values?.outcome;
  if (!o || typeof o !== "string") return "";
  return values.options?.find(i => i.id === o)?.label || ({ yes: t("Yes"), no: t("No"), other: t("Other") }[o] || t("Unavailable outcome"));
}

class NotifySettings extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }
  hide() {
    clearTimeout(this.foldTimer);
    this.foldTimer = null;
  }
  run(action) {
    this.errorEl.textContent = "";
    void Promise.resolve().then(action).catch(e => { this.errorEl.textContent = t(e?.message || "Orbit notifications are unavailable."); });
  }
  display() {
    const c = this.containerEl, p = this.plugin;
    c.replaceChildren();
    c.classList.add("orbit-notify-settings");
    this.errorEl = node(c, "p", "", "orbit-notify-settings-error");
    this.errorEl.setAttribute("role", "alert");
    if (!p.delivery) { this.errorEl.textContent = t(p.lastError || "Notification state is unavailable. Preserve local data and review it before restarting."); return; }
    const state = p.delivery.state;
    const save = patch => this.run(async () => { await p.delivery.settings(patch); p.publishSettings(); await p.refresh(); });
    const team = p.teamSettings(), locked = Boolean(team?.managed && team.editable === false);
    if (team?.managed) {
      const names = (Array.isArray(team.maintainers) ? team.maintainers : []).filter(validLogin).map(l => `@${l}`).join("、");
      const note = node(c, "div", undefined, "orbit-notify-team");
      glyph(note, locked ? "lock" : "users", "");
      node(note, "span", locked ? t("Team settings · managed by {maintainers}", { maintainers: names || t("the maintainers") }) : t("Team settings: your changes here apply to every member."));
    }
    const toggle = (name, desc, val, onChange, held = false) => new Setting(c).setName(t(name)).setDesc(t(desc)).addToggle(ctrl => ctrl.setValue(val).setDisabled(locked || held).onChange(onChange));
    const waiting = safely(() => this.app.plugins?.plugins?.["orbit-identity"]?.storeReadiness?.()?.waiting || [], []);
    const held = kind => kind === "task" && state.kinds.task !== false && waiting.length > 0;
    new Setting(c).setName(t("System banners")).setHeading();
    toggle("Show system banners", "On by default. Banners appear in the system notification center. When off, notifications still arrive here; new ones raise one banner when you turn this on again.", state.enabled, v => save({ enabled: v }));
    this.check = new Setting(c).setName(t("Banner test"));
    this.renderCheck();
    const perm = p.permissionState(), access = new Setting(c).setName(t("System notification permission")).setDesc(t(PERMISSION[perm]));
    if (perm === "default") access.addButton(ctrl => ctrl.setButtonText(t("Enable system notifications")).onClick(() => this.run(async () => { await p.permission(); this.display(); })));
    new Setting(c).setName(t("When you click a notification")).setDesc(t("Cmd/Ctrl-click or a middle click always opens a new tab.")).addDropdown(ctrl => {
      for (const v of OPEN_IN) ctrl.addOption(v, t(OPEN_IN_LABELS[v]));
      ctrl.setValue(p.device.openIn || "reuse").onChange(v => p.saveDevice({ openIn: OPEN_IN.includes(v) ? v : "reuse" }, { quiet: true }));
    });
    new Setting(c).setName(t("Show team activity on start")).setDesc(t("After the first sync of a session, team activity opens as a tab when it has something to show you since your last visit (with the filters you chose there)."))
      .addToggle(ctrl => ctrl.setValue(p.device.bulletinOnStart !== false).onChange(v => p.saveDevice({ bulletinOnStart: Boolean(v) }, { quiet: true })));
    toggle("Show previews in banners", "Off by default. Banners always name the item and who acted; this adds the start of the text (a comment, the line that mentions you) as plain text. Previews can appear on the lock screen.", state.previews, v => save({ previews: v }));
    new Setting(c).setName(t("Notify me about")).setHeading();
    for (const [kind, name, desc] of KIND_SETTINGS.filter(([k]) => KINDS.includes(k))) {
      const s = toggle(name, desc, state.kinds[kind] !== false, v => save({ kinds: { [kind]: v } }), held(kind));
      if (held(kind)) s.descEl.createDiv({ text: t("You can turn this off once every member runs Orbit Collab 0.0.6 or later (waiting: {members}).", { members: waiting.map(l => `@${l}`).join("、") }) });
    }
    new Setting(c).setName(t("Grouping")).setHeading();
    new Setting(c).setName(t("Fold window (minutes)")).setDesc(t("Further updates from the same person on the same page within this window join the earlier notification instead of raising a new banner. Comment threads fold for five minutes."))
      .addSlider(sl => sl.setLimits(5, 240, 5).setValue(state.foldMinutes).setDynamicTooltip().setDisabled(locked).onChange(v => { clearTimeout(this.foldTimer); this.foldTimer = setTimeout(() => save({ foldMinutes: v }), 400); }));
    new Setting(c).setName(t("Git activity")).setHeading();
    new Setting(c).setName(t((FEED_STATUS[p.feed?.status?.state] || FEED_STATUS.idle)[0])).setDesc(p.feedDetails())
      .addExtraButton(ctrl => ctrl.setIcon("refresh-cw").setTooltip(t("Refresh")).onClick(() => this.run(async () => { await p.refresh({ force: true }); this.display(); })));
    node(c, "p", t("Your read marks, archived to-dos and snoozes follow your account on every device. A new device loads the last 30 days of activity quietly. Changes someone is still editing arrive once, when the edit is finished. Git is only read, never written."), "setting-item-description orbit-notify-settings-note");
  }
  refreshTeam() { if (this.containerEl?.isConnected && this.containerEl.childElementCount) this.display(); }
  renderCheck() {
    const s = this.check, p = this.plugin, os = platform(), check = p.device.check;
    s.controlEl.replaceChildren();
    s.setDesc(t(check === "seen" ? "You confirmed that banners appear on this device." : check === "pending" ? "Test banner sent. Did you see it?" : check === "missed" ? STEPS[os] : NEEDS[os]));
    const add = (label, action, cta = false) => s.addButton(ctrl => { ctrl.setButtonText(t(label)).onClick(() => this.run(async () => { await action(); this.renderCheck(); })); if (cta) ctrl.setCta(); });
    if (check === "pending") { add("I saw it", () => p.confirmBanner(true), true); add("I did not", () => p.confirmBanner(false)); }
    else add(check === "missed" ? "Test again" : "Send test banner", () => p.sendTest(), check !== "seen");
    if (SETTINGS_URL[os]) add("Open System Settings", () => p.openSystemSettings());
  }
}

module.exports = class OrbitNotifyPlugin extends Plugin {
  async onload() {
    this.logger = createLogger(this.app, { plugin: this.manifest?.id || "orbit-notify", build: this.manifest?.version });
    useGitLogger(this.logger);
    Object.assign(this, { active: true, lastError: "", device: this.loadDevice(), epoch: 0, markRevision: 0, lifetime: new AbortController(), startup: startupScheduler(this.app) });
    this.announce = frameBatched(() => { if (this.active) this.app.workspace.trigger("orbit-notify:changed"); });
    configurePermissions?.({ isAdmin: l => safely(() => this.app.plugins?.plugins?.["orbit-identity"]?.api?.isAdmin?.(l) === true, false) });
    configureI18n(languageResolver(this.app, { preferredBy: "orbit-identity" }));
    this.cycles = cycleRunner(() => this.cycle());
    this.edge = leadingEdge(() => { void this.run(() => this.cycles.request(), false); });
    this.provided = new ProvidedRows({
      rowIdOf: (actor, provider, key) => rowId(actor, PROVIDED_KIND, provider, key),
      onChange: () => { this.epoch++; this.changed(); },
      report: (step, provider, e) => this.logger?.warn("notify.provider-failed", { step, provider, error: e?.message || "Error" }),
    });
    this.registerView(VIEW, leaf => new ReminderView(leaf, this));
    this.registerView(BULLETIN, leaf => new BulletinView(leaf, this));
    useSidebarTabs(this, { defaultTab: VIEW });
    require("../../orbit-collab-core/changes").registerChangesView(this);
    this.registerHoverLinkSource?.(VIEW, { display: t("Orbit notifications"), defaultMod: true });
    this.settingsTab = new NotifySettings(this.app, this);
    this.addSettingTab(this.settingsTab);
    this.ribbon = this.addRibbonIcon("bell", RIBBON_TITLE, () => { void this.run(async () => revealSideView(this.app, await this.openInbox())); });
    this.labelRibbon();
    this.registerCommands();
    this.registerEvent(this.app.workspace.on("file-menu", (menu, file) => {
      if (this.active && file instanceof TFile && file.extension === "md") {
        menu.addItem(i => i.setTitle(t("Send mentions again")).setIcon("bell-ring").onClick(() => { void this.run(() => this.resendMentions(file.path)); }));
      }
    }));
    const actorNow = () => this.provider()?.getActor?.();
    this.api = Object.freeze({
      version: 1, open: () => this.openInbox(), query: async () => (await this.snapshot()).rows,
      snooze: (id, ms) => this.snooze(id, ms), refresh: () => this.refresh(), request: i => this.request(i),
      markRead: (ids, read = true) => this.markReadIds(ids, read), archive: ids => this.archiveIds(ids), restore: ids => this.restoreIds(ids),
      actions: id => this.menuActions(id), runAction: (id, action) => this.runMenuAction(id, action), mentionTimes: ids => this.mentionTimes(ids),
      heldPaths: () => (actorNow() && this.feed ? this.feed.heldPaths(actorNow()) : []),
      sections: () => this.sections(), reviewRequests: () => this.sections()?.reviewRequests || [], openReviewRequest: id => this.openReviewRequest(id),
      notices: () => this.noticeBoard(), openActivity: id => this.openActivity(actorNow(), id, this.provider()), openItem: id => this.openTarget(actorNow(), id, this.provider()),
      postNotice: i => this.postNotice({ to: i?.to, with: i?.with, title: i?.title, body: i?.body, paths: i?.paths, days: i?.days, key: i?.key }),
      postSystemNotice: i => this.postNotice({ to: i?.to, title: i?.title, body: i?.body, paths: i?.paths, days: i?.days, key: i?.key, system: true }),
      identities: () => this.knownIdentities(), withdrawNotice: id => this.withdrawNotice(id), testBanner: () => this.sendTest(),
      provide: (id, prov) => this.provided.provide(id, prov), withdraw: id => this.provided.withdraw(id),
    });
    this.startCount();
    this.deliveryStore = new DeliveryStore({
      folder: deliveryFolder({ basePath: this.app.vault?.adapter?.getBasePath?.(), pluginDir: this.manifest?.dir || `${this.app.vault?.configDir || ".obsidian"}/plugins/orbit-notify`, device: deviceIdOf(this.app) }),
      readData: () => this.loadData(), writeData: d => this.saveData(d), initial: initialState,
      onStripFailed: e => this.logger?.warn("notify.data-strip-failed", { error: errCode(e) }),
    });
    const [layout, stored] = await Promise.allSettled([
      followLayout(this, async () => { this.releaseCache?.clear(); this.invalidateReleases?.(); await reloadAccountStates(); this.changed(); }),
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
        facts: (r, act, api) => this.bannerFacts(act ? this.liveRow(r, api) : r, act, api),
        preview: (r, act, api) => this.previewText(act ? this.liveRow(r, api) : r, act, api),
        open: (a, id, api) => { safely(() => globalThis.window?.focus?.()); return this.run(() => this.openTarget(a, id, api)); },
        report: text => { this.lastError = text; this.changed(); },
        shared: {
          seen: (id, act) => { const s = this.store(); return s.get(`b:${id}`) === 1 || s.get(`${act ? "r" : "t"}:${id}`) === 1; },
          snooze: id => { const s = this.store(), until = s.get(`z:${id}`); return Number.isSafeInteger(until) ? { until, at: s.stamp(`z:${id}`) } : null; },
          deliveredAt: id => (this.store().get(`b:${id}`) === 1 ? this.store().stamp(`b:${id}`) : 0),
          delivered: ids => safely(() => this.store().setMany(Object.fromEntries(ids.map(id => [`b:${id}`, 1])))),
          read: row => this.activityRead(row),
          readReminder: id => this.todoRead(id),
          archived: row => this.archivedAt(row, this.store()) !== undefined,
        },
      });
      this.feed = new ActivityFeed({
        app: this.app, delivery: this.delivery, current: (a, api) => this.current(a, api), sameIdentity: (a, api) => this.sameIdentity(a, api),
        parseYaml, maintainers: () => this.maintainerLogins(), git: () => this.gitReader(), dropGit: () => this.dropReader(),
        headSignature: root => readGitHeadSignature(root),
        onStart: actor => {
          const store = this.store(actor);
          if (store.memory) { (this.pendingStart ||= {})[actor] ||= Date.now(); return; }
          if (!Number.isSafeInteger(store.get("feed:readBefore"))) store.set("feed:readBefore", Date.now());
        },
      });
    } catch {
      this.lastError = this.deliveryStore.source === "device" ? DEVICE_UNREADABLE : STATE_UNREADABLE;
    }
  }

  registerCommands() {
    if (this.commands) {
      for (const [cmd, label] of this.commands) if (cmd) cmd.name = t(label);
      return;
    }
    this.commands = COMMAND_SPECS.map(([id, label, run]) => [this.addCommand({ id, name: t(label), callback: () => { void this.run(() => run(this)); } }), label]);
    const resendLabel = "Send this page's mentions again";
    const resendCmd = this.addCommand({
      id: "resend-mentions", name: t(resendLabel),
      checkCallback: checking => {
        const file = this.app.workspace.getActiveFile();
        if (!(file instanceof TFile) || file.extension !== "md") return false;
        if (!checking) void this.run(() => this.resendMentions(file.path));
        return true;
      },
    });
    this.commands.push([resendCmd, resendLabel]);
  }

  labelRibbon() {
    try { this.ribbon?.setAttribute?.("aria-label", t("Orbit notifications")); }
    catch (e) { this.logger?.warn("notify.ribbon-label-failed", { error: e?.name || "Error" }); }
  }

  registerWorkspaceEvents() {
    const ws = this.app.workspace;
    for (const name of REFRESH_EVENTS) this.registerEvent(ws.on(name, d => { if (name === "orbit-workspace:changed" && !this.workspaceMoved(d)) return; this.epoch++; this.schedule(); }));
    for (const name of REDRAW_EVENTS) this.registerEvent(ws.on(name, () => { this.epoch++; }));
    this.registerEvent(ws.on("orbit-language:changed", () => { this.labelRibbon(); this.registerCommands(); this.settingsTab?.refreshTeam?.(); }));
    this.registerEvent(ws.on("orbit-sync:changed", info => this.onSyncChanged(info)));
    this.registerEvent(ws.on("orbit-sync:pulled", info => { void this.onSyncPulled(info); }));
    this.register(changeBus(this.app).subscribe(["git.head"], d => { void this.noteHeadMove(headMoveOf(d)); }));
    this.registerEvent(ws.on("orbit-sync:team-settings", () => this.settingsTab?.refreshTeam?.()));
    this.registerEvent(ws.on("orbit-references:changed", () => this.registerNoticeReferences()));
    this.registerNoticeReferences();
    this.registerEvent(this.app.metadataCache.on("changed", (file, _d, cache) => {
      if (typeof file?.path !== "string" || protectedPath(file.path) || archivedPath(file.path, this.app) || !cache?.frontmatter) return;
      if (["origin", "orbit_kind", "Author"].some(k => Object.hasOwn(cache.frontmatter, k))) this.statsVersion = (this.statsVersion || 0) + 1;
      if (this.reviewFieldsMoved(file.path, cache.frontmatter)) { this.epoch++; this.schedule(); }
    }));
  }

  workspaceMoved(detail) {
    if (!isObj(detail)) return true;
    if (workspaceQuiet(detail)) return false;
    const next = { records: detail.recordsRevision, documents: detail.documentsRevision };
    if (!Number.isSafeInteger(next.records) || !Number.isSafeInteger(next.documents)) return true;
    const prev = this.workspaceSeen;
    this.workspaceSeen = next;
    return !prev || prev.records !== next.records || prev.documents !== next.documents;
  }

  reviewFieldsMoved(path, fm) {
    const seen = (this.reviewDigests ||= new Map());
    const now = Object.hasOwn(fm, "orbit_reviewers") || Object.hasOwn(fm, "Reviewer") ? JSON.stringify([reviewersOf(fm), reviewState(fm) || {}]) : "";
    const before = seen.get(path) ?? "";
    if (now) seen.set(path, now); else seen.delete(path);
    return now !== before;
  }

  layoutReady() {
    if (!this.active) return;
    this.watchVault();
    this.stopWatch = this.feed?.watch(() => { void this.noteHeadMove({ paths: null }); }) || null;
    this.watching = Boolean(this.stopWatch && this.feed?.root?.());
    this.schedulePoll(POLL_INTERVAL_MS);
    this.registerDomEvent(window, "focus", () => this.onFocus());
    this.bulletinStart();
  }

  watchVault() {
    if (typeof this.app.vault?.on !== "function") return;
    for (const name of ["create", "modify", "delete", "rename"]) {
      this.registerEvent(this.app.vault.on(name, (file, oldPath) => {
        const paths = [file?.path, oldPath].filter(p => typeof p === "string");
        if (name !== "modify" && (file?.extension === "md" || paths.some(p => p.endsWith(".md")))) this.statsVersion = (this.statsVersion || 0) + 1;
        if (paths.some(p => p === this.syncConfigPath())) this.maintainersMemo = null;
        if (paths.some(p => p.startsWith(`${place("releases")}/`))) { this.invalidateReleases?.(); this.schedule({ releases: true }); }
        if (paths.some(p => p.startsWith(`${place("notices")}/`))) { this.invalidateNotices(); this.schedule({ releases: true }); }
      }));
    }
  }

  onFocus() {
    if (!this.active) return;
    this.resetPollBackoff();
    const actor = this.provider()?.getActor?.() || "";
    const held = Boolean(actor && this.feed?.hasHeld?.(actor));
    if (held || this.hasSnoozeDue() || Date.now() - (this.lastCycleAt || 0) >= FOCUS_REFRESH_AFTER_MS) this.schedule({ feed: held });
  }

  async onExternalSettingsChange() {
    if (!this.active || !this.delivery) return;
    const saved = await this.loadData().catch(() => null);
    if (!isObj(saved)) return;
    this.deliveryStore?.noteData(saved);
    const state = this.delivery.state, patch = {};
    for (const k of ["enabled", "previews", "foldMinutes", "threadFoldMinutes"]) if (Object.hasOwn(saved, k) && saved[k] !== state[k]) patch[k] = saved[k];
    if (isObj(saved.kinds) && JSON.stringify({ ...state.kinds, ...saved.kinds }) !== JSON.stringify(state.kinds)) patch.kinds = saved.kinds;
    if (!Object.keys(patch).length) return;
    try { await this.delivery.settings(patch); this.publishSettings(); }
    catch (e) { this.lastError = e?.message || "Invalid notification preferences."; }
    this.settingsTab?.refreshTeam?.();
    this.changed();
  }

  publishSettings() {
    try { changeBus(this.app).publish("settings", { plugin: this.manifest?.id || "orbit-notify" }); }
    catch (e) { this.logger?.warn("notify.settings-publish-failed", { error: e?.name || "Error" }); }
  }
  teamSettings() { return safely(() => { const v = this.syncApi()?.teamSettings?.(this.manifest?.id || "orbit-notify"); return isObj(v) ? v : null; }); }
  provider() { return this.active ? pluginApi(this.app, "orbit-identity") : null; }
  boardApi() { return pluginApi(this.app, "orbit-board"); }
  syncApi() { return pluginApi(this.app, "orbit-sync"); }
  decisionsApi() { return pluginApi(this.app, "orbit-decisions"); }
  commentsPluginApi() { const api = pluginApi(this.app, "orbit-comments"); return typeof api?.thread === "function" ? api : null; }
  current(actor, api) { return this.active && this.provider() === api && api?.getActor() === actor && !api.errors().length && !api.workspace?.scopeError && !(api.workspace?.diagnostics || []).length; }

  snapshot({ fresh = false } = {}) {
    const api = this.provider(), actor = api?.getActor(), memo = this.snapshotMemo;
    if (!fresh && memo && memo.api === api && memo.actor === actor && memo.epoch === this.epoch && Date.now() - memo.at < SNAPSHOT_MS && this.current(actor, api)) return memo.promise;
    const entry = { api, actor, epoch: this.epoch, at: Date.now(), promise: null };
    entry.promise = this.takeSnapshot(api, actor).catch(e => { if (this.snapshotMemo === entry) this.snapshotMemo = null; throw e; });
    return (this.snapshotMemo = entry).promise;
  }

  async takeSnapshot(api, actor) {
    if (!actor || !this.current(actor, api)) throw notReady("Enable Orbit Identity, refresh identity and resolve diagnostics first.");
    await this.ensureAccount(actor, api);
    let listed;
    try { listed = await api.request({ operation: "reminders.list", accept: ["decision-close"] }); }
    catch (e) { if (e?.notReady === true || e?.name === "Error") e.notReady = true; throw e; }
    const rows = validRows(listed), conflicts = await this.syncRows(actor), releases = await this.releaseRows(actor);
    if (!this.current(actor, api)) throw notReady("Identity changed while reading reminders.", { transient: Boolean(actor === this.account?.login && this.sameIdentity(actor, api)) });
    const cands = rows.filter(r => CANDIDATES.has(r.category) && typeof r.targetId === "string" && r.targetId);
    const key = `${actor}\u0000${cands.map(r => `${r.targetId}:${r.id}`).join(",")}`;
    if (this.reminderIds?.key !== key) { this.reminderIds = { key, actor, map: new Map(cands.map(r => [r.targetId, r.id])) }; this.timesMemo = null; }
    const lifecycle = documentLifecycle(this.app);
    const frozen = row => {
      if (row.kind !== "decision") return false;
      const dec = record(api, "decision", row.targetId);
      return (dec?.archived && ["vote", "draft"].includes(row.category)) || Boolean(lifecycle && dec && !dec.archived && boundDecision(this.app, dec, lifecycle));
    };
    const provided = this.provided ? this.provided.rows(actor) : { todo: [], activity: [] };
    const all = [...rows.filter(r => !frozen(r)), ...conflicts, ...releases, ...provided.todo];
    const signature = JSON.stringify(all.map(r => [r.id, r.acknowledged === true, r.title, r.reason, r.due || "", r.since || ""]));
    this.noteSince?.(all);
    (this.providedActivityOf ||= new WeakMap()).set(all, provided.activity);
    return { api, actor, rows: all, providedActivity: provided.activity, signature };
  }

  reminderRows(rows) { return rows.filter(r => r.kind !== PROVIDED_KIND); }
  accessManaged(api) { return safely(() => api?.access?.enforce?.() === true || Object.keys(api?.access?.rules?.() || {}).length > 0, true); }

  conflicts({ fresh = false } = {}) {
    const memo = this.conflictMemo;
    if (!fresh && memo?.epoch === this.epoch && Date.now() - memo.at < SNAPSHOT_MS) return memo.promise;
    return (this.conflictMemo = { epoch: this.epoch, at: Date.now(), promise: this.readConflicts() }).promise;
  }

  async readConflicts() {
    const sync = this.syncApi();
    if (typeof sync?.conflicts !== "function") return [];
    try {
      const list = await sync.conflicts();
      return Array.isArray(list) ? list.filter(i => i && typeof i.id === "string" && i.id && i.id.length <= 256 && typeof i.path === "string" && safePath(i.path)) : [];
    } catch { return []; }
  }

  async syncRows(actor) {
    return (await this.conflicts({ fresh: true })).filter(i => Array.isArray(i.logins) && i.logins.includes(actor)).slice(0, 200).map(i => {
      const other = i.logins.find(l => l !== actor && validLogin(l));
      return { id: rowId(actor, "sync-conflict", i.id), kind: "sync", targetId: i.id, category: "sync-conflict", reason: "Sync conflict", title: basename(i.path), sourcePath: i.path, due: "", ...(other ? { sender: other } : {}) };
    });
  }

  changed() {
    this.markRevision = (this.markRevision || 0) + 1;
    this.timesMemo = this.activityMemo = this.activityEntriesMemo = this.todoListMemo = this.arrivalsMemo = this.sectionMemo = null;
    if (this.active) { this.queueCount?.(COUNT_SOON_MS); if (this.announce) this.announce(); else this.app.workspace.trigger("orbit-notify:changed"); }
  }

  schedule({ feed = false, releases = false } = {}) {
    if (!this.active || !this.edge) return;
    if (feed) this.feedPending = true;
    if (releases) this.releasesPending = true;
    this.edge.arm();
  }

  resetPollBackoff() {
    this.pollDelay = POLL_INTERVAL_MS;
    if (this.active && this.polling) this.schedulePoll(POLL_INTERVAL_MS);
  }

  schedulePoll(delay = this.pollDelay || POLL_INTERVAL_MS) {
    clearTimeout(this.pollTimer);
    if (!this.active) return;
    this.polling = true;
    this.pollTimer = setTimeout(() => { void this.pollTick(); }, delay);
    this.pollTimer?.unref?.();
  }

  snoozeEnds() {
    const store = this.store?.();
    return store ? [...store.entries("z:").values()].map(e => e?.value).filter(Number.isSafeInteger) : [];
  }
  hasSnoozeDue(now = Date.now()) { const since = this.lastCycleAt || 0; return this.snoozeEnds().some(u => u <= now && u > since); }
  armSnooze(now = Date.now()) {
    clearTimeout(this.snoozeTimer);
    this.snoozeTimer = null;
    const next = Math.min(...this.snoozeEnds().filter(u => u > now));
    if (!this.active || !Number.isFinite(next)) return;
    this.snoozeTimer = setTimeout(() => { this.snoozeTimer = null; this.schedule(); }, Math.min(next - now + SNOOZE_SLACK_MS, SNOOZE_TIMER_MAX_MS));
    this.snoozeTimer?.unref?.();
  }

  feedPath(path) { return typeof path === "string" && (!inStore(path) || !QUIET_STORE_PLACES.has(placeOf(path)?.key || "")); }
  async noteHeadMove({ paths = null, pulled = false, own = false } = {}) {
    if (!this.active) return;
    const root = this.app?.vault?.adapter?.getBasePath?.() || "";
    const sig = root ? await readGitHeadSignature(root) : "";
    if (!this.active || (sig && sig === (pulled ? this.lastPulledSig : this.lastKnownHeadSig))) return;
    if (sig) { this.lastKnownHeadSig = sig; if (pulled) this.lastPulledSig = sig; }
    const feed = !own && (paths === null || paths.some(p => this.feedPath(p)));
    const notices = paths === null || paths.some(p => typeof p === "string" && p.startsWith(`${place("notices")}/`));
    const releases = notices || paths.some(p => typeof p === "string" && p.startsWith(`${place("releases")}/`));
    if (releases) this.invalidateReleases?.();
    if (notices) this.invalidateNotices();
    if (pulled) this.epoch++;
    this.resetPollBackoff();
    if (feed || releases || pulled) this.schedule({ feed, releases });
  }

  onSyncPulled(info) {
    if (!this.active) return Promise.resolve();
    if (Number.isFinite(info?.at) && info.at > 0) this.lastSyncAt = info.at;
    const lists = ["added", "modified", "deleted"].filter(k => Array.isArray(info?.[k]));
    const paths = lists.length ? lists.flatMap(k => info[k]) : Array.isArray(info?.changed) ? info.changed : null;
    return this.noteHeadMove({ paths: paths?.filter(p => typeof p === "string") || null, pulled: true });
  }

  onSyncChanged(info) {
    if (!this.active) return;
    const state = info && ["auth", "unavailable", "blocked", "error", "unsupported", "paused"].includes(info.state) ? info.state : "normal";
    const sig = info ? JSON.stringify([state, info.conflicts || 0, info.heldDeletes?.count || 0, (info.heldAccess || []).length, (info.waitingMerge || []).length]) : "";
    const base = '["normal",0,0,0,0]';
    const prev = this.lastSyncAlertSig ?? (sig === base ? base : "");
    this.lastSyncAlertSig = sig;
    if (Number.isFinite(info?.at) && info.at > 0) this.lastSyncAt = info.at;
    if (sig === prev && info) return;
    this.epoch++;
    this.schedule();
  }

  async pollTick() {
    if (!this.active) return;
    const actor = this.provider()?.getActor?.() || "", hasHeld = Boolean(actor && this.feed?.hasHeld?.(actor));
    if (documentHidden() && !hasHeld) { this.pollDelay = POLL_MAX_INTERVAL_MS; this.schedulePoll(this.pollDelay); return; }
    const syncOn = Boolean(this.syncApi?.() && !this.syncApi().status?.()?.paused);
    const needFeed = hasHeld || Boolean(this.feed && this.feed.status?.state !== "ok") || (!syncOn && !this.watching);
    if (needFeed || this.hasSnoozeDue()) {
      this.pollDelay = hasHeld ? HELD_RECHECK_MS : POLL_INTERVAL_MS;
      this.schedule({ feed: needFeed });
    } else {
      this.pollDelay = Math.min(POLL_MAX_INTERVAL_MS, Math.round((this.pollDelay || POLL_INTERVAL_MS) * 2));
    }
    this.schedulePoll(this.pollDelay);
  }

  async run(action, showError = true) {
    try {
      const result = await action();
      if (!showError) this.identityGaveUp = false;
      return result;
    } catch (error) {
      if (!this.active) return;
      if (!showError && (error?.transient || this.awaitIdentity(error))) return;
      const msg = error?.message || "Orbit notifications are unavailable.";
      if (msg !== this.lastError) this.logger?.warn("notify.failed", { error: msg });
      this.lastError = msg;
      if (showError) new Notice(t(msg));
      this.changed();
    }
  }

  awaitIdentity(error) {
    if (error?.notReady !== true || !this.startup || this.startup.reached(IDENTITY_READY)) return false;
    if (this.identityWait) return true;
    if (this.identityGaveUp) return false;
    const wait = this.startup.schedule(({ missed } = {}) => {
      if (this.identityWait === wait) this.identityWait = null;
      if (Array.isArray(missed) && missed.includes(IDENTITY_READY)) this.identityGaveUp = true;
      if (this.active) this.schedule({ feed: true });
    }, { priority: "user", after: [IDENTITY_READY], label: "notify:identity-ready", signal: this.lifetime?.signal });
    this.identityWait = wait;
    wait.catch(() => { if (this.identityWait === wait) this.identityWait = null; });
    return true;
  }

  identityStarting() { return Boolean(this.startup && !this.startup.reached(IDENTITY_READY) && !this.identityGaveUp); }

  loadDevice() {
    const val = safely(() => (typeof this.app.loadLocalStorage === "function"
      ? this.app.loadLocalStorage(DEVICE)
      : JSON.parse(globalThis.localStorage?.getItem(`${this.app.appId}-${DEVICE}`) || "null")));
    const map = f => (isObj(val?.[f]) ? val[f] : {});
    const panes = {};
    for (const tab of Object.keys(PANES)) {
      const item = val?.panes?.[tab], open = {}, shares = {};
      for (const [id, flag] of Object.entries(isObj(item?.open) ? item.open : {})) if (PANE_ID.test(id) && typeof flag === "boolean") open[id] = flag;
      for (const [id, share] of Object.entries(isObj(item?.shares) ? item.shares : {})) if (PANE_ID.test(id) && Number.isFinite(share) && share >= SHARE_MIN && share <= SHARE_MAX) shares[id] = share;
      panes[tab] = { open, shares };
    }
    return {
      check: ["untested", "pending", "seen", "missed"].includes(val?.check) ? val.check : "untested",
      at: Number.isSafeInteger(val?.at) ? val.at : 0,
      openIn: OPEN_IN.includes(val?.openIn) ? val.openIn : "reuse",
      bulletinOnStart: val?.bulletinOnStart !== false,
      bulletin: bulletinState(val?.bulletin),
      bulletinVisit: val?.bulletinVisit && typeof val.bulletinVisit.head === "string" && Number.isSafeInteger(val.bulletinVisit.at) ? { head: val.bulletinVisit.head, at: val.bulletinVisit.at } : null,
      titles: Object.fromEntries(Object.entries(map("titles")).filter(([id, s]) => HASH.test(id) && typeof s === "string").slice(-SNAPSHOT_MAX).map(([id, s]) => [id, s.slice(0, 300)])),
      panes,
      seen: Object.fromEntries(Object.entries(map("seen")).filter(([id, at]) => HASH.test(id) && Number.isSafeInteger(at) && at > 0).slice(-SEEN_MAX)),
    };
  }

  saveDevice(patch, { quiet = false } = {}) {
    this.device = { ...this.device, ...patch };
    if ("titles" in patch) this.todoListMemo = null;
    if ("seen" in patch) this.arrivalsMemo = null;
    safely(() => (typeof this.app.saveLocalStorage === "function"
      ? this.app.saveLocalStorage(DEVICE, this.device)
      : globalThis.localStorage?.setItem(`${this.app.appId}-${DEVICE}`, JSON.stringify(this.device))));
    if (!quiet) this.changed();
  }

  store(actor = this.account?.login) {
    return this.account && this.account.login === actor && this.account.store ? this.account.store : (this.memoryStore ||= memoryStore());
  }

  async ensureAccount(actor, api) {
    if (!validLogin(actor || "")) return null;
    const device = safely(() => api?.deviceId?.()) || deviceIdOf(this.app);
    if (this.account?.login === actor && !(this.account.store.memory && device)) { await this.account.ready; return this.account.store; }
    const prev = this.account;
    this.account = null;
    if (prev?.store?.dispose) void prev.store.dispose();
    let store = null;
    if (device) {
      try {
        store = new AccountState(this.app, {
          login: actor, namespace: "notify", device, retentionDays: ACCOUNT_RETENTION, keep: ["feed:"], forever: ["visit:"],
          onChange: () => { this.changed(); this.schedule({ feed: false }); }, onError: () => this.changed(),
        });
      } catch (e) { console.error("Orbit Notify account state", e); }
    }
    const entry = { login: actor, store: store || memoryStore(), ready: null };
    entry.ready = (async () => {
      try { await entry.store.load(); } catch {}
      if (entry.store.memory) return;
      const pending = this.pendingStart?.[actor];
      if (pending) { if (!Number.isSafeInteger(entry.store.get("feed:readBefore"))) entry.store.set("feed:readBefore", pending); delete this.pendingStart[actor]; }
    })();
    this.account = entry;
    await entry.ready;
    return entry.store;
  }

  tab() { return this.store().get("ui:tab") === "todo" ? "todo" : "activity"; }
  setTab(id) { this.store().set("ui:tab", id === "todo" ? "todo" : "activity"); this.changed(); }
  paneOpen(tab, id, last = false) {
    const open = this.device.panes?.[tab]?.open || {}, v = Object.hasOwn(open, id) ? open[id] : open[legacyPaneOf(id)];
    return typeof v === "boolean" ? v : !last;
  }
  setPaneOpen(tab, id, open) { this.savePanes(tab, i => ({ ...i, open: { ...i.open, [id]: Boolean(open) } })); }
  paneShare(tab, id) {
    const s = this.device.panes?.[tab]?.shares || {}, v = Object.hasOwn(s, id) ? s[id] : s[legacyPaneOf(id)];
    return Number.isFinite(v) ? v : 1;
  }
  setPaneShares(tab, shares) {
    const clean = Object.fromEntries(Object.entries(shares).filter(([id, v]) => PANE_ID.test(id) && Number.isFinite(v)).map(([id, v]) => [id, Math.min(Math.max(v, SHARE_MIN), SHARE_MAX)]));
    this.savePanes(tab, i => ({ ...i, shares: { ...i.shares, ...clean } }));
  }
  savePanes(tab, change) {
    if (!Object.hasOwn(PANES, tab)) return;
    const panes = this.device.panes || {};
    this.saveDevice({ panes: { ...panes, [tab]: change(panes[tab] || { open: {}, shares: {} }) } }, { quiet: true });
  }

  startCount() {
    const el = this.countEl = this.addStatusBarItem();
    el.classList.add("orbit-notify-status", "mod-clickable");
    el.hidden = true;
    el.setAttribute("role", "button");
    el.setAttribute("tabindex", "0");
    el.setAttribute("data-tooltip-position", "top");
    const open = () => { void this.run(async () => { if (this.tab() !== "todo") this.setTab("todo"); await this.openInbox(); }); };
    this.registerDomEvent(el, "click", open);
    this.registerDomEvent(el, "keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); } });
    for (const name of ["orbit-notify:changed", ...EPOCH_EVENTS]) this.registerEvent(this.app.workspace.on(name, () => this.queueCount()));
  }

  queueCount(delay = COUNT_DELAY_MS) {
    if (!this.active || !this.countEl) return;
    const due = Date.now() + delay;
    if (this.countTimer && this.countDue <= due) return;
    clearTimeout(this.countTimer);
    this.countDue = due;
    this.countTimer = setTimeout(() => { this.countTimer = null; void this.renderCount(); }, delay);
    this.countTimer?.unref?.();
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
    const resolvedApi = api || (this.provider?.()?.getActor?.() === actor ? this.provider() : null);
    const memo = this.sectionMemo;
    if (memo && memo.actor === actor && memo.api === resolvedApi && memo.todo === todo && memo.activity === activity && memo.epoch === this.epoch && memo.rev === (this.markRevision || 0)) return;
    const todoCounts = Object.fromEntries(TODO_SECTIONS.map(id => [id, 0]));
    const activityCounts = Object.fromEntries(ACTIVITY_SECTIONS.map(id => [id, 0]));
    const keys = Object.fromEntries([...TODO_SECTIONS, ...ACTIVITY_SECTIONS].map(id => [id, new Set()]));
    const rows = Object.fromEntries(ACTIVITY_SECTIONS.map(id => [id, {}]));
    const entries = Object.fromEntries([...TODO_SECTIONS, ...ACTIVITY_SECTIONS].map(id => [id, []]));
    const roster = memberList(resolvedApi);
    for (const row of todo) {
      const sec = todoSection(row) || "tasks", key = sectionKeyOf(row);
      todoCounts[sec] += 1;
      keys[sec].add(key);
      entries[sec].push(this.sectionEntry(row, false, resolvedApi, [key], roster));
    }
    for (const entry of activity) {
      if (entry.read) continue;
      const sec = activitySection(entry), found = new Set();
      activityCounts[sec] += 1;
      for (const row of entry.rows || [entry]) for (const key of activityKeysOf(row)) { keys[sec].add(key); found.add(key); (rows[sec][key] ||= []).push(row.id); }
      entries[sec].push(this.sectionEntry(entry, true, resolvedApi, [...found], roster));
    }
    const requests = Object.freeze(todo.filter(r => r.kind === PROVIDED_KIND && r.category === "review-request")
      .map(r => Object.freeze({ id: r.id, title: r.title || "", reason: r.reason || "", sender: r.sender || "" })));
    const next = Object.freeze({
      actor, collabSections: COLLAB_SECTIONS,
      todo: Object.freeze(todoCounts), activity: Object.freeze(activityCounts), reviewRequests: requests,
      entries: Object.freeze(Object.fromEntries(Object.entries(entries).map(([id, l]) => [id, Object.freeze(l)]))),
      keys: Object.freeze(Object.fromEntries(Object.entries(keys).map(([id, s]) => [id, Object.freeze([...s].sort())]))),
      rows: Object.freeze(Object.fromEntries(Object.entries(rows).map(([id, m]) => [id, Object.freeze(Object.fromEntries(Object.entries(m).sort(([a], [b]) => a.localeCompare(b)).map(([k, ids]) => [k, Object.freeze([...new Set(ids)].sort())])))]))),
    });
    this.sectionMemo = { actor, api: resolvedApi, todo, activity, epoch: this.epoch, rev: this.markRevision || 0 };
    const sig = JSON.stringify(next);
    if (sig === this.sectionSig) return;
    this.sectionSig = sig;
    this.sectionCounts = next;
    if (this.active) this.app.workspace.trigger("orbit-notify:counts", next);
  }

  sectionEntry(item, activity, api, keys, roster) {
    const { displayName, activityText, reminderText } = require("../../orbit-collab-core/notifications");
    const rem = activity ? item.reminder || null : item, row = rem || item, provided = row.kind === PROVIDED_KIND;
    const facts = provided ? {} : safely(() => (rem ? this.facts(rem, false, api) : this.facts(item, true, api)) || {}, {});
    const sender = row.sender || facts.sender || "";
    const text = provided ? row.reason || "" : safely(() => (rem
      ? reminderText(rem, displayName(sender, roster, rem.agent === true), "", facts)
      : activityText(item, displayName(sender, roster, item.agent === true && item.kind !== "agent"), "", facts)), "");
    return Object.freeze({ id: row.id, keys: Object.freeze([...new Set(keys)].sort()), kind: row.kind || "", title: plainTitle(facts.item || facts.title || row.title || item.title || "", 120), text: plainTitle(text, 200), sender, at: Number.isSafeInteger(item.at) ? item.at : 0 });
  }

  sections() {
    const actor = this.provider()?.getActor?.();
    if (actor && this.sectionCounts?.actor === actor) return this.sectionCounts;
    if (actor) this.queueCount?.(0);
    return null;
  }

  threadCacheFor(api) {
    const actor = safely(() => this.provider()?.getActor?.() || "", "");
    const revision = safely(() => String(api.threadsRevision?.() ?? ""), "");
    if (!this.threadCache || this.threadCache.actor !== actor || this.threadCache.api !== api) {
      this.threadCache = { actor, api, models: new BoundedMap(THREAD_CACHE_MAX), pending: new Map() };
    }
    return { cache: this.threadCache, revision };
  }

  fetchThread(api, id) {
    const { cache, revision } = this.threadCacheFor(api);
    const running = cache.pending.get(id);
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

  async warmCommentThreads(rows, { limit = THREAD_WARM_MAX, waitMs = THREAD_WARM_MS } = {}) {
    const api = this.commentsPluginApi();
    if (!api || !Array.isArray(rows)) return;
    const { cache, revision } = this.threadCacheFor(api), ids = new Set();
    for (const r of rows) {
      if (ids.size >= limit) break;
      if (r?.kind === "comment" && r.topicKind === "document" && typeof r.topicId === "string" && r.topicId) ids.add(r.topicId);
      else if (r?.reminder?.kind === "document" && r.reminder.commentId && typeof r.reminder.targetId === "string" && r.reminder.targetId) ids.add(r.reminder.targetId);
    }
    const jobs = [...ids].filter(id => cache.models.get(id)?.revision !== revision).map(id => this.fetchThread(api, id));
    if (!jobs.length) return;
    for (const j of jobs) j.quiet = true;
    let timer = null;
    await Promise.race([Promise.all(jobs.map(j => j.done)), new Promise(res => { timer = setTimeout(res, waitMs); })]);
    clearTimeout(timer);
    for (const j of jobs) j.quiet = false;
  }

  commentRev(topicId) { return safely(() => this.provider()?.comments?.revision?.("document", topicId) || null); }

  async replyToComment(row, text) {
    const api = this.commentsPluginApi();
    if (typeof api?.add !== "function") throw new Error("Enable Orbit Comments to reply.");
    const thread = await api.thread(row.topicId), comment = thread?.comments?.find(i => i.id === row.commentId);
    if (!thread || thread.deleted || !comment || comment.deleted) throw new Error("This comment is no longer available.");
    const rev = this.commentRev(row.topicId);
    let result;
    try {
      result = await api.add({
        topicKind: "document", topicId: row.topicId, parentId: row.commentId, text,
        expectedTopicHeads: [...(rev?.expectedTopicHeads || thread.heads || [])], expectedParentHeads: [...(comment.heads || [])],
        ...(typeof rev?.expectedSourceHash === "string" ? { expectedSourceHash: rev.expectedSourceHash } : {}),
      });
    } catch (e) { throw new Error(t("The reply was not sent. {reason}", { reason: t(String(e?.message || "")) }).trim()); }
    this.markActivity((row.rows || [row]).map(i => i.id), true);
    return result;
  }

  async openCommentThread(actor, row, api, event = null) {
    const c = this.commentsPluginApi();
    if (typeof c?.openThread !== "function" && typeof c?.open !== "function") return this.openActivity(actor, row, api, event);
    const result = typeof c.openThread === "function"
      ? await c.openThread({ topicId: row.topicId, path: row.path || "", commentId: row.commentId || "" })
      : (safely(() => this.app.commands?.executeCommandById?.("orbit-comments:show-sidebar")), await c.open({ topicId: row.topicId, commentId: row.commentId }));
    this.markActivity((row.rows || [row]).map(i => i.id), true);
    return result;
  }

  async resolveCommentThread(row, resolved) {
    const api = this.commentsPluginApi();
    if (typeof api?.resolve !== "function") throw new Error("Enable Orbit Comments to resolve.");
    const thread = await api.thread(row.topicId);
    if (!thread || thread.deleted) throw new Error("This comment is no longer available.");
    const rev = this.commentRev(thread.id);
    await api.resolve(thread.id, resolved, {
      expectedHeads: [...(thread.heads || [])], expectedTopicHeads: [...(rev?.expectedTopicHeads || thread.heads || [])],
      ...(typeof rev?.expectedSourceHash === "string" ? { expectedSourceHash: rev.expectedSourceHash } : {}),
    });
    if (resolved) this.markActivity((row.rows || [row]).map(i => i.id), true);
  }

  async openReviewRequest(id) {
    const { api, actor, rows } = await this.snapshot();
    const entry = rows.find(r => r.id === id && r.kind === PROVIDED_KIND && r.category === "review-request");
    if (!entry) throw new Error("This review request is no longer waiting for you.");
    return this.openProvided(actor, entry, api);
  }

  async refresh({ force = false, feed = true, releases = force } = {}) {
    if (!this.delivery) throw new Error(this.lastError || "Notification receipts are unavailable.");
    if (force) this.forceFeed = true;
    if (feed || force) this.feedPending = true;
    if (releases || force) this.releasesPending = true;
    return (this.cycles ||= cycleRunner(() => this.cycle())).request();
  }

  get refreshing() { return this.cycles?.running || null; }

  async cycle() {
    if (!this.active) return;
    if (!this.delivery) throw new Error(this.lastError || "Notification receipts are unavailable.");
    const api = this.provider(), actor = api?.getActor();
    if (!actor || !this.current(actor, api)) throw notReady("Enable Orbit Identity, refresh identity and resolve diagnostics first.", { transient: Boolean(actor && actor === this.account?.login) });
    const span = this.logger?.span("notify.refresh"), startedAt = Date.now(), state = this.delivery.state, error = this.lastError;
    const { at: _bAt, ...before } = this.feed?.status || {};
    let changed = false;
    try {
      const forced = this.forceFeed, runFeed = this.feedPending || this.feed?.status?.actor !== actor, runReleases = this.releasesPending;
      this.forceFeed = this.feedPending = this.releasesPending = false;
      await this.ensureAccount(actor, api);
      if (runFeed) await this.runFeed(actor, api, forced);
      await this.ingestReleases(actor, api, { force: forced || runReleases });
      await this.ingestNotices(actor, api, { force: forced || runReleases });
      if (this.journalBehind(actor, api)) { try { await api.refresh(); } catch (e) { this.logger?.warn("notify.journal-refresh-failed", { error: e?.name || "Error" }); } }
      const snap = await this.snapshot({ fresh: forced || runReleases });
      if (snap.actor !== actor || snap.api !== api) { this.cycles.again(); return; }
      if (snap.signature !== this.lastSignature) {
        this.lastSignature = snap.signature;
        this.epoch++;
        changed = true;
        if (this.snapshotMemo?.api === api) this.snapshotMemo.epoch = this.epoch;
      }
      this.lastError = "";
      await this.delivery.refresh(actor, { reminders: this.reminderRows(snap.rows), feedHealthy: this.feed.healthy(actor), analyzed: p => this.analyzed(p), held: p => this.feed.held(actor, p) }, api);
      this.cycled = true;
      this.lastCycleAt = startedAt;
      this.armSnooze();
      if (this.feed.hasHeld(actor) && this.polling && (this.pollDelay || POLL_INTERVAL_MS) > HELD_RECHECK_MS) { this.pollDelay = HELD_RECHECK_MS; this.schedulePoll(HELD_RECHECK_MS); }
    } finally { span?.end(); }
    const { at: _nAt, ...now } = this.feed?.status || {};
    if (changed || this.delivery.state !== state || JSON.stringify(now) !== JSON.stringify(before) || error !== this.lastError) this.changed();
  }

  async runFeed(actor, api, force) {
    const release = this.startup && !this.startup.reached("idle") ? await this.startup.gitSlot({ signal: this.lifetime?.signal }).catch(() => null) : null;
    let ran;
    try { ran = await this.feed.run(actor, api, { force }); } finally { release?.(); }
    this.bulletinCheck?.();
    if (ran?.more || ran?.retry) {
      clearTimeout(this.moreTimer);
      this.moreTimer = setTimeout(() => this.schedule({ feed: true }), ran.more ? MORE_DELAY_MS : FEED_BUSY_RETRY_MS);
      this.moreTimer?.unref?.();
    }
  }

  journalBehind(actor, api) {
    const bucket = this.delivery?.state.actors[actor], asked = (this.journalAsked ||= new Set());
    const behind = (bucket?.inbox || []).filter(r => {
      const id = r.kind === "comment" ? r.commentId : r.decisionId || r.topicId;
      return bucket.receipts[r.id]?.status === "pending" && (r.kind === "comment" || r.kind === "decision") && !asked.has(r.id) && !record(api, r.kind, id) && !this.gone(api, r.kind, id, true, r.eventId);
    });
    for (const r of behind) asked.add(r.id);
    return behind.length > 0;
  }

  notifierFor() {
    const host = globalThis.Notification, map = (this.notifiers ||= new Map());
    if (!map.has(host)) map.set(host, createNotifier({ Notification: host, onError: r => { if (this.active) { this.lastError = r.message; this.changed(); } } }));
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
  async retry() {
    if (!this.delivery) throw new Error("Notification receipts are unavailable.");
    const { actor, api, rows } = await this.snapshot();
    await this.delivery.retry(actor, this.reminderRows(rows), api);
    await this.refresh();
  }
  async markAllRead() {
    if (!this.delivery) throw new Error("Notification receipts are unavailable.");
    const { actor, api, rows } = await this.snapshot();
    const ids = this.activityEntries(actor, api, rows).flatMap(e => e.rows).filter(r => !r.read).map(r => r.id);
    if (ids.length) this.markActivity(ids, true, actor);
  }
  async snooze(id, ms, expectedActor) {
    if (!this.delivery) throw new Error("Notification receipts are unavailable.");
    const { actor, api, rows } = await this.snapshot();
    if (expectedActor && actor !== expectedActor) throw new Error("Identity changed before snoozing.");
    await this.delivery.snooze(actor, id, ms, this.reminderRows(rows), api);
    this.store(actor).set(`z:${id}`, Date.now() + ms);
    this.changed();
    this.armSnooze();
  }
  feedDetails() {
    const st = this.feed?.status, actor = this.provider()?.getActor?.(), sha = (actor ? this.delivery?.cursor(actor) : null)?.head.slice(0, 7) || "—";
    if (!st?.at) return t("Not run yet.");
    const time = new Date(st.at).toLocaleString(language());
    return st.state === "unavailable" ? t("Unavailable since {time}: {reason} · cursor {sha}", { time, reason: t(st.reason), sha }) : t("Last run {time} · cursor {sha}", { time, sha });
  }
  analyzed(path) {
    if (!path || inStore(path) || isPersonalTaskPath(path)) return false;
    return safely(() => { const f = this.app.vault.getAbstractFileByPath(path); return !boardKindOf(path, f && this.app.metadataCache.getFileCache(f)?.frontmatter); }, false);
  }
  syncConfigPath() { return safely(() => teamConfigPath(rootNames(this.app), "sync.json"), ""); }
  maintainerLogins() {
    const memo = this.maintainersMemo;
    if (memo && Date.now() - memo.at < MAINTAINERS_MAX_AGE_MS) return memo.promise;
    const entry = { at: Date.now(), promise: null };
    entry.promise = (async () => {
      try { const cfg = JSON.parse(await this.app.vault.adapter.read(this.syncConfigPath())); return Array.isArray(cfg?.maintainers) ? cfg.maintainers.filter(validLogin) : []; }
      catch { if (this.maintainersMemo === entry) this.maintainersMemo = null; return []; }
    })();
    return (this.maintainersMemo = entry).promise;
  }

  async resendMentions(path, { notice = true } = {}) {
    const api = this.provider(), actor = api?.getActor();
    if (!actor || !this.current(actor, api)) throw new Error("Enable Orbit Identity, refresh identity and resolve diagnostics first.");
    const file = typeof path === "string" ? this.app.vault.getAbstractFileByPath(path) : null;
    if (!(file instanceof TFile) || file.extension !== "md" || !this.allowed(file.path, api)) throw new Error("Choose a Markdown page that Orbit may read.");
    const verdict = safely(() => api.access?.can?.("edit", file.path) || null);
    const refusal = require("../../orbit-core/collab/edit-refusal").editRefusal(verdict, { managed: this.accessManaged(api) });
    if (refusal?.pending) throw new Error(refusal.reason === "loading" ? "Access rules are still loading. Wait a moment and try again." : "Enable Orbit Identity, refresh identity and resolve diagnostics first.");
    if (refusal) {
      const members = memberList(api), owners = refusal.owners.map(l => `@${members.find(m => m.id === l)?.label || l}`);
      throw new Error(owners.length ? t("{owners} in charge of this page: only they can send its mentions again.", { owners: owners.join("、") }) : t("You may not edit this page, so you cannot send its mentions again."));
    }
    const raw = await this.app.vault.read(file);
    let properties = {}, body = raw;
    try { ({ properties, body } = splitFrontmatter(raw, parseYaml)); } catch { throw new Error("Fix this page's properties first."); }
    if (!mayResend(actor, properties || {}, await this.maintainerLogins())) {
      throw new Error("Only the page's owner and contributors, the team's maintainers and the members its orbit_notify_senders lists can send its mentions again.");
    }
    const spans = mentionSpans(body, api.getMembers());
    if (!spans.length) throw new Error("This page mentions nobody.");
    const comments = api.comments, doc = api.workspace?.documents?.get?.(file.path);
    if (typeof comments?.capture !== "function" || typeof comments.add !== "function") throw new Error("Enable Orbit Identity, refresh identity and resolve diagnostics first.");
    if (!doc?.source?.documentHash) throw new Error("Wait until Orbit has read this page, then try again.");
    const names = spans.some(s => s.all) ? ["@所有人"] : [...new Set(spans.filter(s => !s.all && s.login && s.login !== actor).map(s => s.login))].map(l => `@${l}`);
    if (!names.length) throw new Error("This page mentions nobody.");
    const anchor = await comments.capture({ path: file.path, expectedHash: doc.source.documentHash, from: 0, to: 0 });
    const rec = await comments.add({ topicKind: "document", text: `${names.join(" ")} ${t("Please read the mentions on this page again.")}`, anchor, expectedHeads: [] });
    if (notice) new Notice(t("This page's mentions go out again as a comment on the page."));
    return { path: file.path, commentId: rec?.id || "" };
  }

  allowed(path, api = this.provider()) {
    return safely(() => {
      if (typeof path !== "string" || !safePath(path) || protectedPath(path) || archivedPath(path, this.app)) return false;
      return api ? Boolean(api?.workspace?.allowedSource?.(path)) : (!inStore(path) && !hiddenPath(path) && !isPersonalTaskPath(path));
    }, false);
  }

  registerNoticeReferences() {
    if (!this.active) return;
    const refs = safely(() => this.app.plugins?.plugins?.["orbit-identity"]?.api?.references || null);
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

  heldHold(api, kind, id) {
    if (!id || typeof api?.held !== "function") return "";
    return safely(() => { const e = api.held(kind, id); return e ? (e.hold === "newer" ? "newer" : "held") : ""; }, "");
  }
  documentStatesNow() {
    const now = Date.now(), key = String(this.epoch), memo = this.documentStatesMemo;
    if (memo?.key === key && now - memo.at < DOCUMENT_STATES_MS) return memo.states;
    const states = safely(() => documentState().documentStates(this.app, { now }));
    this.documentStatesMemo = { key, at: now, states };
    return states;
  }
  documentStateOf(path) {
    if (typeof path !== "string" || !path) return null;
    return safely(() => { const info = this.documentStatesNow()?.stateOf(path) || null; return info && documentState().DOCUMENT_STATE_LOOKS[info.state] ? info : null; });
  }
  gone(api, kind, id, missing, eventId) {
    if (this.heldHold(api, kind, id)) return false;
    if (id && safely(() => typeof api?.hidden === "function" && api.hidden(kind, id), false)) return true;
    if (missing && id && safely(() => api?.isCold?.(kind, id) === true, false)) return false;
    return Boolean(missing && eventId && safely(() => !(typeof eventId === "string" && eventId && recordFile(this.app, "events", eventId)), true));
  }

  target(row, api) {
    const page = (path, line = 0) => ({ kind: "page", path, line, title: path ? basename(path) : "", unavailable: !path || !this.allowed(path, api) || !this.app.vault.getAbstractFileByPath(path), state: this.documentStateOf(path) });
    const item = (kind, id) => { const found = record(api, kind, id), held = found ? "" : this.heldHold(api, kind, id); return { kind, id, title: found?.values?.title || "", ...(kind === "task" ? { path: found?.source?.path || "" } : {}), unavailable: !found && !held, held }; };
    if (row.kind === "notice") return { kind: "none" };
    if (row.kind === "message") { const m = this.noticeOf(row); return { kind: "notice", id: m?.record.id || "", path: row.path, title: m ? m.record.title || plainTitle(m.record.body, 120) : "", unavailable: !m }; }
    if (row.kind === "release") { const r = this.releaseOf(row.path); return { kind: "release", path: row.path, title: r?.title || "", unavailable: !r }; }
    if (row.kind === "agent") return row.paths?.length ? page(row.paths[0]) : row.decisions?.length ? item("decision", row.decisions[0]) : row.tasks?.length ? item("task", row.tasks[0]) : { kind: "none" };
    if (row.kind === "assignment" && row.topicKind === "task") return item("task", row.topicId);
    if (row.kind === "decision") { const d = item("decision", row.decisionId || row.topicId); return { ...d, gone: this.gone(api, "decision", d.id, d.unavailable, row.eventId) }; }
    if (row.kind === "comment") {
      const c = record(api, "comment", row.commentId), topic = row.topicKind === "task" || row.topicKind === "decision" ? item(row.topicKind, row.topicId) : page(this.topicPath(row, api), row.line);
      return { ...topic, gone: c?.values?.deleted === true || this.gone(api, "comment", row.commentId, !c, row.eventId) || (row.topicKind === "decision" && this.gone(api, "decision", row.topicId, false, "")) };
    }
    return page(row.path, row.line);
  }

  section(path, line) {
    return safely(() => {
      const file = this.app.vault.getAbstractFileByPath(path), headings = (file && this.app.metadataCache.getFileCache(file)?.headings) || [];
      let found = "";
      for (const h of headings) { if (h.position.start.line > line - 1) break; found = h.heading; }
      const text = plainTitle(found, 60);
      return text.toLocaleLowerCase() === basename(path).toLocaleLowerCase() ? "" : text;
    }, "");
  }
  located(path, line) { const s = line > 0 ? this.section(path, line) : ""; return s ? `${basename(path)} › ${s}` : basename(path); }
  trail(task) {
    const p = task.source.path, name = basename(p).toLocaleLowerCase();
    const h = (Array.isArray(task.source.headings) ? task.source.headings : []).map(i => plainTitle(typeof i === "string" ? i : i?.text || "", 60)).filter(i => i && i.toLocaleLowerCase() !== name);
    return h.length ? `${basename(p)} › ${h.at(-1)}` : basename(p);
  }
  review(api, path) { return safely(() => { const r = this.pageTarget ? this.pageTarget(path, api) : path; return r ? api?.reviews?.get?.(r) || null : null; }); }
  requester(api, review, actor) {
    if (!review) return "";
    const others = (review.reviewers || []).filter(l => l !== actor);
    return (review.decisionId && others.find(l => record(api, "ballot", `${review.decisionId}--${l}`)?.values?.choices?.[0] === "revise")) || (others.length === 1 ? others[0] : "");
  }
  voteOf(api, decision) {
    return safely(() => {
      const now = Date.now();
      if (this.ballotCache?.api !== api || now - this.ballotCache.at > BALLOTS_MAX_AGE_MS) this.ballotCache = { api, at: now, byDecision: ballotsByDecision(api?.list?.("ballot") || []) };
      const state = decisionState(decision, this.ballotCache.byDecision.get(decision.id) || [], { team: typeof api?.team === "function" ? api.team() : null, now });
      const eligible = decision.values?.eligible || [];
      return { ...state, total: eligible.length ? new Set(eligible).size : memberList(api).filter(m => m?.agent !== true).length };
    });
  }
  priority(v, add) { if (Object.hasOwn(PRIORITY, v)) add({ text: t(PRIORITY[v][0]), tone: PRIORITY[v][1] }); }
  taskContext(v, add) { if (!v) return; if (v.due) add({ text: t("Due {date}", { date: dueText(v.due) }), tone: dueTone(v.due) }); this.priority(v.priority, add); }

  facts(row, activity, api) {
    const facts = { target: null, item: "", note: "", section: "", title: "", sender: "", outcome: "", archived: false, review: null, context: [] };
    const add = part => facts.context.push(part);
    if (activity) {
      const target = facts.target = this.target(row, api);
      if (target.kind === "none") return facts;
      if (target.kind === "notice") { facts.item = facts.title = target.title; return facts; }
      if (target.kind === "release") {
        const rec = this.releaseOf(row.path);
        facts.item = facts.title = rec?.title || "";
        if (rec?.summary) add({ text: plainTitle(rec.summary, 80), fluid: true });
        return facts;
      }
      facts.item = target.kind === "page" && !target.unavailable && (row.kind === "mention" || row.kind === "comment") ? this.located(target.path, row.line) : target.title;
      facts.note = target.title;
      if (target.kind === "page" && !target.unavailable && ["mention", "comment", "edit"].includes(row.kind) && row.line > 0) facts.section = this.section(target.path, row.line);
      if (row.added || row.removed) add({ size: [row.added || 0, row.removed || 0] });
      if (row.reason === "assigned-task") this.taskContext(record(api, "task", row.topicId)?.values, add);
      if (target.kind === "decision" && !target.gone) {
        const found = record(api, "decision", target.id);
        if (row.kind === "decision") facts.outcome = outcomeLabel(found?.values);
        if (found?.archived) { facts.archived = true; add({ text: t("Archived"), tone: "gray" }); }
      }
      if (row.kind === "agent") { const more = (row.paths?.length || 0) + (row.decisions?.length || 0) + (row.tasks?.length || 0) - 1; if (more > 0) add({ text: t("+{count} more", { count: more }) }); }
      const gone = this.deletedSubject(row, api);
      if (gone) {
        facts.archived = true;
        const name = safely(() => api?.getMembers?.().find(m => m.id === gone.by)?.label || gone.by, gone.by);
        add({ text: name ? t("Document deleted by {name}", { name }) : t("Document deleted"), tone: "gray" });
      }
      return facts;
    }
    const actor = api?.getActor?.(), task = row.kind === "task" ? record(api, "task", row.targetId) : null, dec = row.kind === "decision" ? record(api, "decision", row.targetId) : null;
    facts.item = CANDIDATES.has(row.category) && task?.source?.path ? this.trail(task) : row.title;
    if (row.kind === "page") {
      const review = facts.review = this.review(api, row.targetId), round = row.round || review?.round || 1;
      facts.sender = row.category === "page-revise" ? this.requester(api, review, actor) : (review?.authors || []).find(l => l !== actor) || "";
      if (round > 1) add({ text: t("Round {n}", { n: round }), round: true });
    }
    if (task && (row.category === "assignment" || row.category === "document-review") && task.values?.owner && task.values.owner !== actor) facts.sender = task.values.owner;
    const live = !row.ended && !row.archivedAt, st = task?.values?.status;
    if (live && task && (row.category === "assignment" || row.category === "deadline") && Object.hasOwn(TASK_STATUS, st)) add({ text: t(TASK_STATUS[st][0]), tone: TASK_STATUS[st][1], status: true });
    if (task && row.category === "assignment") { if (row.due) add({ text: t("Due {date}", { date: dueText(row.due) }), tone: dueTone(row.due) }); else if (!isAcceptance(row)) add({ text: t("Deadline needs confirmation") }); }
    if (task && (row.category === "assignment" || row.category === "deadline")) this.priority(task.values?.priority, add);
    const vote = facts.vote = live && dec ? this.voteOf(api, dec) : null;
    if (vote && Object.hasOwn(VOTE_PHASE, vote.phase)) {
      add({ text: t(VOTE_PHASE[vote.phase][0]), tone: VOTE_PHASE[vote.phase][1], status: true });
      if (vote.phase === "voting") add({ text: t("{count}/{total} voted", { count: vote.tally?.voters || 0, total: vote.total }) });
      if (vote.deadline && (vote.phase === "voting" || vote.phase === "ended")) add({ text: t(vote.phase === "ended" ? "Ended {date}" : "Closes {date}", { date: dueText(vote.deadline) }) });
    } else if (row.category === "vote" && row.due) add({ text: t("Due {date}", { date: dueText(row.due) }) });
    if (dec?.archived) { facts.archived = true; add({ text: t("Archived"), tone: "gray" }); }
    return facts;
  }

  async bannerFacts(row, activity, api) {
    const facts = this.facts(row, activity, api);
    if (activity && row.reason === "assigned-task" && !facts.item) {
      const file = row.path && this.allowed(row.path, api) ? this.app.vault.getAbstractFileByPath(row.path) : null;
      const data = file?.extension === "md" ? await this.app.vault.cachedRead(file).then(s => parsePersonalTasks(s)?.tasks.find(tk => tk.data.id === row.topicId)?.data || null).catch(() => null) : null;
      if (data) { facts.item = data.title; this.taskContext(data, p => facts.context.push(p)); }
    }
    const context = row.kind === "edit" && facts.section ? [{ text: t("Section {title}", { title: quote(facts.section) }) }, ...facts.context] : facts.context;
    return { item: facts.item, title: facts.title, sender: facts.sender, outcome: facts.outcome, context };
  }

  topicPath(row, api) {
    return safely(() => (row.topicKind === "task" ? record(api, "task", row.topicId)?.source?.path || row.path || ""
      : row.topicKind === "decision" ? ""
      : api?.comments?.location?.(row.topicId)?.path || row.path || ""), row.path || "");
  }

  async excerptOf(row, api, cache = null, { todo = false } = {}) {
    if (todo) {
      if (CANDIDATES.has(row.category)) {
        const src = record(api, "task", row.targetId)?.source, text = typeof src?.text === "string" ? excerpts().blockExcerpt(src.text) : null;
        return text?.trim() ? { text, sourcePath: src.path || "" } : null;
      }
      if (row.kind === "sync") {
        const item = (await this.conflicts()).find(e => e.id === row.targetId);
        const file = item && this.allowed(item.path, api) ? this.app.vault.getAbstractFileByPath(item.path) : null;
        if (!file || file.extension !== "md") return null;
        const text = excerpts().lineExcerpt(await this.fileText(file, cache), { path: item.path, line: Number.isSafeInteger(item.line) ? item.line : undefined, from: item.from, to: item.to, quote: item.quote });
        return text?.trim() ? { text, sourcePath: item.path } : null;
      }
      const c = row.commentId ? record(api, "comment", row.commentId) : null;
      return c && !c.values.deleted && typeof c.values.text === "string"
        ? { text: c.values.text, sourcePath: this.topicPath({ topicKind: row.kind === "document" ? "document" : row.kind, topicId: row.targetId, path: row.sourcePath }, api) } : null;
    }
    if (row.kind === "message") { const m = this.noticeOf(row); return m ? { text: m.record.body, sourcePath: "" } : null; }
    if (row.kind === "agent") return row.summary ? { text: row.summary, sourcePath: row.paths?.[0] || "" } : null;
    if (row.kind === "comment") await this.thawed(api, "comment", row.commentId);
    if (row.kind === "decision") await this.thawed(api, "decision", row.decisionId || row.topicId);
    if ((row.kind === "comment" || row.kind === "decision") && this.target(row, api).gone) return null;
    if (row.kind === "comment") {
      const c = record(api, "comment", row.commentId), v = c ? c.values : await this.eventPatch(row, "comment", row.commentId);
      return v && v.deleted !== true && typeof v.text === "string" ? { text: v.text, sourcePath: this.topicPath(row, api) } : null;
    }
    if (row.kind === "decision") {
      const id = row.decisionId || row.topicId, v = record(api, "decision", id)?.values;
      if (v) return typeof v.rationale === "string" && v.rationale.trim() ? { text: v.rationale, sourcePath: "" } : null;
      const patch = await this.eventPatch(row, "decision", id), o = patch?.outcome;
      if (!o || typeof o !== "string") return null;
      const opt = { yes: t("Yes"), no: t("No"), other: t("Other") }[o] || o;
      return { text: [t("Outcome: {option}", { option: opt }), typeof patch.rationale === "string" ? patch.rationale : ""].filter(Boolean).join("\n\n"), sourcePath: "" };
    }
    if ((row.kind !== "mention" && row.kind !== "edit") || !row.line || !this.allowed(row.path, api)) return null;
    const file = this.app.vault.getAbstractFileByPath(row.path);
    if (!file || file.extension !== "md") return null;
    const memo = (this.excerptMemo ||= new BoundedMap(300));
    const key = `${row.id}\0${row.path}\0${file.stat?.mtime}:${file.stat?.size}\0${row.base || ""}\0${row.lineKey || ""}`;
    if (!memo.has(key)) memo.set(key, this.lineExcerptOf(row, file, api, cache).catch(() => null));
    const res = await memo.get(key);
    if (res?.retry) memo.delete(key);
    return res?.value || null;
  }

  async lineExcerptOf(row, file, api, cache) {
    const text = await this.fileText(file, cache), target = await this.lineTarget(row, text, api);
    if (!target) return { value: null };
    if (row.kind === "mention") { const md = excerpts().lineExcerpt(text, target); return { value: md?.trim() ? { text: md, sourcePath: row.path } : null }; }
    const base = await this.baseText(row), res = excerpts().editExcerpt(text, base, target);
    return { value: res?.markdown?.trim() ? { text: res.markdown, removed: res.removed || "", sourcePath: row.path } : null, retry: Boolean(row.base) && base === null && !this.bases?.has(`${row.base}:${row.origin || row.path}`) };
  }

  async lineTarget(row, text, api) {
    const line = row.line > 0 ? row.line - 1 : undefined, endLine = row.endLine > row.line ? row.endLine - 1 : undefined;
    const target = { path: row.path, line, endLine, lineKey: row.lineKey || "", blockKey: row.blockKey || "" };
    if (row.kind !== "mention") return target;
    const lines = text.replace(/\r\n?/g, "\n").split("\n"), actor = api?.getActor?.(), members = memberList(api);
    if (row.lineKey || row.blockKey) {
      const found = require("../../orbit-collab-core/reveal").resolveTarget(text, target);
      if (found.found === "key") {
        const slice = lines.slice(Math.max(0, found.line), Math.max(found.line, found.endLine) + 1);
        if (!actor || slice.some(s => mentionSpans(s, members).some(sp => sp.all || sp.login === actor))) return { ...target, line: found.line, endLine: found.endLine };
      }
    }
    const idx = this.mentionIndex(row, lines, api);
    return idx >= 0 ? { path: row.path, line: idx } : null;
  }

  baseText(row) {
    const origin = row.origin || row.path;
    if (!row.base || !origin) return Promise.resolve(null);
    const spec = `${row.base}:${origin}`, bases = (this.bases ||= new BoundedMap(200));
    if (!bases.has(spec)) {
      const hist = safely(() => this.provider()?.moves?.history?.(origin));
      const names = Array.isArray(hist) ? [...new Set([origin, ...hist.map(m => m.from).reverse()])].slice(0, 8) : [origin];
      const specs = names.map(n => `${row.base}:${n}`);
      bases.set(spec, this.readBlobs(specs).then(blobs => {
        for (const s of specs) { const b = blobs.get(s); if (typeof b?.text === "string") return b.text; }
        return null;
      }).catch(() => { bases.delete(spec); return null; }));
    }
    return bases.get(spec);
  }

  readBlobs(specs) {
    const batch = (this.blobBatch ||= { specs: new Set(), promise: null });
    for (const s of specs) batch.specs.add(s);
    return (batch.promise ||= new Promise(r => setTimeout(r, 0)).then(async () => {
      if (this.blobBatch === batch) this.blobBatch = null;
      return (await this.gitReader()).blobs([...batch.specs]);
    }));
  }

  gitReader() {
    return (this.readerPromise ||= (async () => {
      const root = this.app.vault.adapter?.getBasePath?.();
      if (!root) throw new Error("Git activity needs a desktop vault folder.");
      const git = new GitHistory({ root, gitPath: await gitBinary(this.app), remember: true });
      if (!this.active) { git.dispose(); throw new Error("Orbit Notify is unloading."); }
      return (this.reader = git);
    })().catch(e => { this.readerPromise = null; throw e; }));
  }

  dropReader() { const git = this.reader; this.reader = this.readerPromise = null; safely(() => git?.dispose()); }

  async eventPatch(row, entity, entityId) {
    const file = typeof row.eventId === "string" && row.eventId ? recordFile(this.app, "events", row.eventId) : null;
    if (!file || file.extension !== "json") return null;
    try {
      const ev = JSON.parse(await this.app.vault.cachedRead(file));
      return ev?.entity === entity && ev.entityId === entityId && isObj(ev.patch) ? ev.patch : null;
    } catch { return null; }
  }

  async fileText(file, cache) {
    const hit = cache?.get(file.path), stamp = `${file.stat?.mtime}:${file.stat?.size}`;
    if (hit?.stamp === stamp) return hit.text;
    const text = await this.app.vault.cachedRead(file);
    cache?.set(file.path, { stamp, text });
    return text;
  }

  mentionIndex(row, lines, api) {
    const actor = api?.getActor?.(), members = memberList(api);
    const hasMention = s => typeof s === "string" && s.includes("@") && mentionSpans(s, members).some(sp => sp.all || sp.login === actor);
    const hist = safely(() => api?.moves?.history?.(row.path));
    const paths = [...new Set([row.origin, row.path, ...(Array.isArray(hist) ? hist.map(m => m?.from).reverse() : [])].filter(Boolean))];
    const matchLine = i => {
      const key = mentionText(lines[i]);
      for (const p of paths) {
        for (let k = 0; k < 5; k++) {
          if (rowId(actor, "mention", p, key, k) === row.id || (row.round && rowId(actor, "mention", p, key, k, row.round) === row.id)) return true;
        }
      }
      return false;
    };
    const hinted = row.line - 1;
    if (hinted >= 0 && hinted < lines.length && hasMention(lines[hinted]) && matchLine(hinted)) return hinted;
    for (let i = 0; i < lines.length; i++) if (i !== hinted && lines[i].includes("@") && (!members.length || hasMention(lines[i])) && matchLine(i)) return i;
    return hinted >= 0 && hasMention(lines[hinted]) ? hinted : -1;
  }

  async previewText(row, activity, api) { return (await this.excerptOf(row, api, null, { todo: !activity }))?.text || ""; }

  async updateTask(actor, api, id, patch) {
    if (!this.current(actor, api)) throw new Error("Identity changed. Refresh before acting on notifications.");
    const board = this.boardApi(), task = record(api, "task", id);
    if (typeof board?.updateTask !== "function") throw new Error("Enable Orbit Board to change this task.");
    if (!task) throw new Error("This task is no longer available.");
    await board.updateTask(id, patch, { expectedHeads: task.heads });
  }
  completeTask(actor, api, id) { return this.updateTask(actor, api, id, { status: "done" }); }
  submitTask(actor, api, id) { return this.updateTask(actor, api, id, { status: "in-review" }); }
  setDue(actor, api, id, due) { return this.updateTask(actor, api, id, { due }); }
  pickDue(anchor, row, onPick) { require("../../orbit-collab-core/date-picker").openDatePicker(anchor, { value: row.due || "", onPick }); }
  async castVote(actor, api, id, choices) {
    if (!this.current(actor, api)) throw new Error("Identity changed. Refresh before acting on notifications.");
    const dec = this.decisionsApi();
    if (typeof dec?.vote !== "function") throw new Error("Update and enable Orbit Decisions to vote here.");
    await dec.vote(id, choices);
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
    catch (e) { throw requestErrors().requestError(e); }
  }

  async handleRequest(input) {
    const refuse = (m, c = "INVALID_ARGUMENT") => requestErrors().requestRefusal(m, c);
    if (!isObj(input) || typeof input.operation !== "string") throw refuse("Provide a JSON request object with an operation.");
    const { NOTIFY_REQUEST_FIELDS } = requestFields();
    const fields = Object.hasOwn(NOTIFY_REQUEST_FIELDS, input.operation) ? NOTIFY_REQUEST_FIELDS[input.operation] : null;
    if (!fields) throw refuse(`Unknown Orbit Notify operation: ${input.operation}`, "UNKNOWN_OPERATION");
    const unknown = Object.keys(input).filter(k => !fields.includes(k));
    if (unknown.length) throw refuse(`Unknown ${input.operation} fields: ${unknown.join(", ")}.`);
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
    }
  }

  checkIds(ids) {
    if (!Array.isArray(ids) || !ids.length || ids.length > 500 || ids.some(id => typeof id !== "string" || !HASH.test(id))) {
      throw requestErrors().requestRefusal("Invalid notification IDs.", "INVALID_ARGUMENT");
    }
    return [...new Set(ids)];
  }
  activityMap(actor, api, rem) { return new Map(this.activityEntries(actor, api, rem, { record: false }).flatMap(e => e.rows).map(r => [r.id, r])); }

  async markReadIds(ids, read = true) {
    const list = this.checkIds(ids);
    if (typeof read !== "boolean") throw requestErrors().requestRefusal("read must be true or false.", "INVALID_ARGUMENT");
    const { actor, api, rows: rem } = await this.snapshot(), act = this.activityMap(actor, api, rem);
    const notices = new Map((this.noticeBoard(actor)?.items || []).filter(i => i.row).map(i => [i.row, i]));
    const rows = list.filter(id => (act.has(id) ? act.get(id).read !== read : notices.has(id) && notices.get(id).read !== read));
    const todos = list.filter(id => !act.has(id) && !notices.has(id) && this.todoRead(id, actor) !== read);
    if (rows.length) this.markActivity(rows, read, actor);
    if (todos.length) this.markTodos(todos, read, { actor });
    return { updated: rows.length + todos.length };
  }

  async archiveIds(ids) {
    const list = this.checkIds(ids), { actor, api, rows } = await this.snapshot(), act = this.activityMap(actor, api, rows);
    const open = new Map(this.todoList(rows, api, actor, Date.now(), { record: false }).open.map(r => [r.id, r]));
    const wanted = list.filter(id => open.has(id)), news = list.filter(id => act.has(id) && !act.get(id).read);
    if (wanted.length) this.archiveTodos(wanted, [...open.values()], actor);
    if (news.length) this.markActivity(news, true, actor);
    return { updated: wanted.length + news.length };
  }

  async restoreIds(ids) {
    const list = this.checkIds(ids), { actor, api, rows } = await this.snapshot(), act = this.activityMap(actor, api, rows);
    const archived = new Map(this.todoList(rows, api, actor, Date.now(), { record: false }).archived.filter(r => !r.acknowledged).map(r => [r.id, r]));
    const wanted = list.filter(id => archived.has(id)), news = list.filter(id => act.get(id)?.read === true);
    for (const id of wanted) this.restoreTodo(id, archived.get(id), actor);
    if (news.length) this.markActivity(news, false, actor);
    return { updated: wanted.length + news.length };
  }

  menuView() { return this.app.workspace.getLeavesOfType?.(VIEW)?.[0]?.view || null; }
  menuActions(id) { return (this.menuView()?.menus?.get(id) || []).map(({ action, label }) => ({ action, label })); }
  runMenuAction(id, action) {
    const entry = this.menuView()?.menus?.get(id)?.find(i => i.action === action);
    if (!entry) throw requestErrors().requestRefusal("This action is not available for that to-do.", "CONFLICT");
    entry.run();
    return { ran: action };
  }

  async reviewRequest(input) { return this.noticeRequest(input, { review: true }); }
  async noticeRequest(input, { review = false } = {}) {
    const refuse = (m, c = "INVALID_ARGUMENT") => requestErrors().requestRefusal(m, c);
    if (!this.delivery) throw refuse("Notification state is unavailable. Review Orbit Notify before sending a notice.", "NOT_READY");
    const api = this.provider(), actor = api?.getActor();
    if (!actor || !this.current(actor, api)) throw refuse(`No current Orbit identity: enable Orbit Identity with the operator's Git identity and resolve its diagnostics before ${input.operation}.`, "NOT_READY");
    if (!review && input.agent === undefined) throw refuse("agent is required: name the agent that sends the notice as { harness, model }, with or without co-senders.");
    if (!review && !require("../../orbit-core/collab/agent-identity").normalizeAgent(input.agent)) throw refuse(require("../../orbit-core/collab/agent-identity").INVALID_AGENT);
    if (typeof input.key === "string" && input.key.startsWith("orbit:")) throw refuse("Keys that start with orbit: belong to Orbit's own notices.");
    const summary = typeof input.summary === "string" ? input.summary.replace(/[\x00-\x1f\x7f-\x9f]/g, " ").trim() : "";
    if (review && (!summary || summary.length > 200)) throw refuse("summary must be 1–200 characters.");
    const list = (name, max) => {
      const v = input[name] ?? [];
      if (!Array.isArray(v) || v.length > 20 || v.some(i => typeof i !== "string" || !i || i.length > max) || new Set(v).size !== v.length) throw refuse(`${name} must be a list of at most 20 unique, non-empty strings.`);
      return [...v];
    };
    const paths = list("paths", 1024), decisions = list("decisions", 256), tasks = list("tasks", 256);
    if (input.key !== undefined && (typeof input.key !== "string" || !/^[A-Za-z0-9._:-]{1,128}$/.test(input.key))) throw refuse("key must be 1–128 characters from A–Z, a–z, 0–9, '.', '_', ':' and '-'.");
    if (input.to !== undefined && input.to !== "*" && !Array.isArray(input.to)) throw refuse('to must be "*" for everyone or a list of identities: member logins, agents of members or patterns.');
    const to = input.to === undefined ? [actor] : input.to === "*" ? ["*"] : input.to;
    const I = identitiesModule(), recipients = I.parseIdentities(to);
    if (!recipients) throw refuse(I.INVALID_IDENTITY);
    const members = new Set(memberList(api).map(m => m.id));
    for (const { login } of recipients) if (login !== "*" && !members.has(login)) throw refuse(`Not a member of the team: ${login}`);
    if (review) {
      if (input.with !== undefined) throw refuse("notify.review names no co-senders; use notify.notice.");
      for (const p of paths) {
        try { const pg = this.review(api, p); if (pg && pg.state !== "approved" && typeof api.reviews?.ensureDecision === "function") await api.reviews.ensureDecision(p); } catch {}
      }
    }
    const key = input.key || (review ? `c-${digest(JSON.stringify([paths, decisions, tasks, summary])).slice(0, 32)}` : undefined);
    const body = typeof input.body === "string" && input.body.trim() ? input.body : summary;
    const posted = await this.postNotice({ to, with: input.with, title: input.title, body, paths, tasks, decisions, key, days: input.days, agent: input.agent ?? null, byAgent: true });
    const local = this.noticeRowOf(actor, posted.path, posted.notice, posted.recipients || undefined);
    const addressed = posted.recipients ? { recipients: posted.recipients.map(i => I.identityKey(i)), ...(posted.senders?.length > 1 ? { senders: posted.senders.map(i => I.identityKey(i)) } : {}) } : {};
    if (!local) return { notice: posted.notice.id, status: posted.duplicate ? "duplicate" : "posted", ...addressed };
    const ingested = await this.delivery.ingest(actor, { rows: [local] }, api);
    if (ingested.status === "unavailable") throw refuse("Identity changed while recording the notice.", "CONFLICT");
    if (ingested.duplicates || posted.duplicate) return { id: local.id, notice: posted.notice.id, status: "duplicate", ...addressed };
    try { await this.refresh(); } catch {}
    const st = this.delivery.receipt(actor, local.id)?.status;
    return { id: local.id, notice: posted.notice.id, status: ["submitted", "folded", "failed"].includes(st) ? st : this.delivery.state.enabled ? "pending" : "disabled", ...addressed };
  }

  async listRequest() {
    const { actor, api, rows } = await this.snapshot(), receipts = this.delivery?.state.actors[actor]?.receipts || {}, st = this.feed?.status || {};
    const strip = ({ title: _t, summary: _s, reminder: _r, rows: _w, ...r }) => r;
    const stateOf = r => {
      const th = r.kind === "comment" && r.topicKind === "document" ? this.threadCache?.models.get(r.topicId)?.model : null;
      const info = th?.document && documentState().DOCUMENT_STATE_LOOKS[th.document.state] ? th.document : this.documentStateOf(r.path || r.sourcePath || (r.kind === "page" ? r.targetId : ""));
      return info ? { state: info.state, ...(info.path && info.path !== r.path ? { statePath: info.path } : {}) } : {};
    };
    const activity = [...this.activityMap(actor, api, rows).values()].map(r => {
      const extra = r.reminder ? { targetId: r.reminder.targetId, sourcePath: r.reminder.sourcePath || "", ...(r.reminder.commentId ? { commentId: r.reminder.commentId } : {}) } : {};
      return { ...strip(r), ...extra, ...stateOf(r), section: activitySection(r) };
    });
    return {
      actor, feed: { state: st.state || "idle", reason: st.reason || "", at: st.at || 0, cursor: this.delivery?.cursor(actor)?.head || "" },
      activity, todo: this.todos(rows).map(r => ({ ...strip(r), ...stateOf(r), section: todoSection(r) || "tasks", delivery: receipts[r.id]?.status || "", read: this.todoRead(r.id), archived: this.archivedAt(r) !== undefined })),
    };
  }

  unload() { this.unloading = true; return super.unload(); }
  onunload() {
    safely(() => this.noticeReferences?.());
    this.noticeReferences = null;
    void this.logger?.dispose().catch(() => {});
    this.active = false;
    this.edge?.dispose();
    this.cycles?.dispose();
    this.lifetime?.abort();
    clearTimeout(this.pollTimer);
    clearTimeout(this.moreTimer);
    clearTimeout(this.countTimer);
    clearTimeout(this.snoozeTimer);
    clearTimeout(this.settingsTab?.foldTimer);
    this.countEl = null;
    this.stopWatch?.();
    this.feed?.dispose();
    this.delivery?.dispose();
    for (const n of this.notifiers?.values() || []) n.dispose();
    this.notifiers = this.api = this.bases = null;
    this.provided?.dispose();
    this.dropStats();
    this.dropReader();
    this.announce?.cancel();
    void this.account?.store?.dispose?.();
    this.account = null;
    this.app.workspace.trigger("orbit-notify:changed");
    require("../../orbit-core/ui/floating").closeOverlays(this);
    releaseKitStyles(this);
  }
};

const lazyMix = (load, prop, names) => {
  for (const name of names) {
    Object.defineProperty(module.exports.prototype, name, {
      configurable: true, writable: true,
      value(...args) { return load()[prop].prototype[name].apply(this, args); },
    });
  }
};
lazyMix(noticesModule, "Notices", ["invalidateNotices", "notices", "readNotices", "noticeRecipientsOf", "noticeSendersOf", "noticeOf", "noticeRowOf", "noticeOfAgentRow", "noticeRows", "noticeShown", "ingestNotices", "pruneNotices", "postNotice", "ensureFolders", "withdrawNotice", "noticeBoard", "noticeItemOf"]);
lazyMix(agentBoardModule, "AgentBoard", ["requestIdentity", "identityHash", "agentReadKey", "rememberIdentity", "boardContext", "boardEntries", "boardRequest", "getRequest", "threadOut", "ackRequest", "knownIdentities", "identitiesRequest"]);
for (const part of [Lists, Navigation, Releases, Bulletin, Stats]) {
  for (const name of Object.getOwnPropertyNames(part.prototype)) if (name !== "constructor") Object.defineProperty(module.exports.prototype, name, Object.getOwnPropertyDescriptor(part.prototype, name));
}
module.exports.ACCOUNT_RETENTION = ACCOUNT_RETENTION;
module.exports.COLLAB_SECTIONS = COLLAB_SECTIONS;
