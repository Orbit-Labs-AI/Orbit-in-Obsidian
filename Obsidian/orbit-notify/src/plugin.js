"use strict";
const { Plugin, PluginSettingTab, Setting, Notice, TFile, parseYaml } = require("obsidian");
const { createNotifier } = require("../../orbit-collab-core/native-notification");
const { documentLifecycle, boundDecision } = require("../../orbit-collab-core/notifications");
const { NotificationDelivery, initialState, validRows, quote, plainTitle, rowId, KINDS } = require("../../orbit-collab-core/notifications");
const { todoSection, activitySection, legacyPaneOf, sectionKeyOf, activityKeysOf, TODO_SECTIONS, ACTIVITY_SECTIONS } = require("../../orbit-collab-core/notify-sections");
const { archivedPath, hiddenPath, protectedPath, safePath, mentionSpans, splitFrontmatter, digest } = require("../../orbit-collab-core/markdown");
const { mayResend, mentionText } = require("../../orbit-collab-core/activity");
const { configurePermissions } = require("../../orbit-collab-core/permissions");
const { decisionState } = require("../../orbit-core/collab/decisions-tally");
const { validLogin } = require("../../orbit-core/runtime/login");
const { useSidebarTabs, revealSideView } = require("../../orbit-core/runtime/sidebar-tabs");
const requestErrors = () => require("../../orbit-core/runtime/request-errors");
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
const { ActivityFeed, FEED_BUSY_RETRY_MS } = require("./feed");
const { VIEW, DEVICE, SHARE_MIN, SHARE_MAX, PANE_ID, SEEN_MAX, PANES, isAcceptance, SNAPSHOT_MAX, HASH, SETTINGS_URL, NEEDS, STEPS, FEED_STATUS, CANDIDATES, REFRESH_EVENTS, REDRAW_EVENTS, EPOCH_EVENTS, workspaceQuiet, node, glyph, memberList, basename, platform, record, snapshotOf, shareable, dueText } = require("./common");
const { readGitHeadSignature } = require("./git-head");
const { DeliveryStore, deliveryFolder, UNREADABLE_STATE } = require("./delivery-store");
const { leadingEdge, cycleRunner, POLL_INTERVAL_MS, POLL_MAX_INTERVAL_MS, MORE_DELAY_MS, COUNT_DELAY_MS, COUNT_SOON_MS, FOCUS_REFRESH_AFTER_MS, HELD_RECHECK_MS, SNOOZE_SLACK_MS, SNOOZE_TIMER_MAX_MS, MAINTAINERS_MAX_AGE_MS, BALLOTS_MAX_AGE_MS } = require("./refresh-loop");
const { changeBus } = require("../../orbit-core/runtime/change-bus");
const { ProvidedRows, PROVIDED_KIND } = require("./providers");
const { startupScheduler } = require("../../orbit-core/runtime/startup");
const { ReminderView } = require("./view");
const { Lists } = require("./todos");
const { Navigation } = require("./navigate");
const { Releases } = require("./releases");
const noticesModule = () => require("./notices");
const agentBoardModule = () => require("./agent-board");
const { BulletinView, Bulletin, BULLETIN, bulletinState } = require("./bulletin");
const { Stats } = require("./stats-data");
const requestFields = () => require("./request-fields");
const identitiesModule = () => require("../../orbit-core/collab/identities");

const LOCAL_CATALOG = Object.freeze({
  "@All": "@所有人",
  "Admin": "管理员",
  "All identified members": "所有成员",
  "All members": "全部成员",
  "All votes are in: end the vote to record the result": "所有人都已投票：结束投票以记录结果",
  "Archive": "归档",
  "Assigned to you": "指派给你",
  "Authors": "作者",
  "Broke the tie: {option}": "拍板：{option}",
  "Change history": "变更历史",
  "Cleared": "已清空",
  "Closed decisions": "已结束的决策",
  "Counting": "计票中",
  "Deadline needs confirmation": "截止日期待确认",
  "Decision": "决策",
  "Decision requested": "请你做决定",
  "Dismiss": "关闭提示",
  "Document deleted": "文档已删除",
  "Document review pending": "文档待审阅",
  "Documents": "文档",
  "Draft decision needs owner action": "决策草稿待你处理",
  "Due soon": "即将到期",
  "Due {date}": "截止 {date}",
  "Edited after your vote: review it and vote again": "你投票后已修改，请重新查看并投票",
  "Enable the matching collaboration plugin to open this reminder.": "请启用对应的协作插件，再打开这条提醒。",
  "End voting": "结束投票",
  "Everyone": "所有人",
  "Folder": "文件夹",
  "Group by": "分组",
  "Just now": "刚刚",
  "Linked task unavailable": "关联任务不可用",
  "Local reminders are not ready.": "本机提醒尚未就绪。",
  "Member": "成员",
  "Members": "成员",
  "Mentioned in a comment": "评论中有人提及你",
  "Mentioned or assigned": "有人提及你或指派给你",
  "More": "更多",
  "More actions": "更多操作",
  "My reminders": "我的提醒",
  "Name": "名称",
  "No minimum": "不限",
  "No pending reminders.": "暂无待处理的提醒。",
  "No votes by the deadline: the vote now runs until {date}": "截止时无人投票，投票已延长到 {date}",
  "No votes by the deadline: the vote waits until decision editing is switched on": "截止时无人投票；团队开启决策编辑后才会自动延长",
  "No widgets on the board.": "面板上没有组件。",
  "Not set": "未设置",
  "Open item": "打开条目",
  "Orbit could not read the earlier reminder receipts in {path}, so they were not moved to your account; the file is kept as it is.": "Orbit 无法读取 {path} 中旧的提醒已读记录，因此没有迁移到你的账号；该文件保持原样。",
  "Orbit: {count} new reminder(s). Open Show my reminders to review them.": "Orbit：有 {count} 条新提醒。请运行“查看我的提醒”命令查看。",
  "Other leads at the deadline: decide the outcome": "截止时“其他”领先：请决定结果",
  "Other leads, waiting for the owner": "「其他」领先，等待发起人决定",
  "Overdue": "已逾期",
  "Reminder changed or disappeared; refresh before acknowledging it.": "提醒已更改或消失；请刷新后再标为已读。",
  "Reminder changed or disappeared; refresh before opening it.": "提醒已更改或消失；请刷新后再打开。",
  "Reminders unavailable": "提醒暂不可用",
  "Reminders: {count}": "提醒：{count}",
  "Remove {name}": "移除 {name}",
  "Resolve collaboration diagnostics before reading reminders.": "请先处理协作诊断中的问题，再查看提醒。",
  "Resolved": "已解决",
  "Restore": "恢复",
  "Set due date": "设置截止日期",
  "Show {count} more": "再显示 {count} 条",
  "Showing the first 200 reminders. Acknowledge reviewed items to see more.": "当前显示前 200 条提醒。把已查看的提醒标为已读后可查看更多。",
  "Start voting": "开始投票",
  "Team settings · managed by {maintainers}": "团队设置 · 由 {maintainers} 统一管理",
  "This decision was deleted.": "这项决策已被删除。",
  "This task is no longer available.": "此任务已不可用。",
  "Tied": "平票",
  "Tied at the deadline: break the tie": "截止时平票，请你拍板",
  "Tied at the deadline: you can break the tie once decision editing is switched on": "截止时平票；团队开启决策编辑后你才能拍板",
  "Tied, waiting for {name}": "平票，等待 {name} 拍板",
  "Too few voters by the deadline: the vote now runs until {date}": "截止时投票人数未达到最少人数，投票已延长到 {date}",
  "Too few voters by the deadline: the vote waits until decision editing is switched on": "截止时投票人数未达到最少人数；团队开启决策编辑后才会自动延长",
  "Unavailable outcome": "未知选项",
  "Untitled": "未命名",
  "Update and enable Orbit Identity first.": "请先更新并启用 Orbit Identity。",
  "Update Orbit": "更新 Orbit",
  "Vault root": "仓库根目录",
  "View on the board": "在看板中查看",
  "Vote": "投票",
  "Voting ended at the deadline": "投票已截止",
  "Voting has ended: open it to see the result": "投票已截止，点击查看结果",
  "Waiting for your acceptance": "等待你验收",
  "Your reminders. Acknowledging one archives it on all your devices after they sync; other members see only their own reminders.": "你的提醒。标为已读后，你的所有设备同步后都会归档它；其他成员只看到各自的提醒。",
  "Your vote is requested": "邀请你投票",
  "Your vote no longer counts after an edit: vote again": "修改后你的投票已失效，请重新投票",
  "{count} replies": "{count} 条回复",
  "{count} votes": "{count} 票",
  "{field}: {changes}": "{field}：{changes}",
  "{field}: {from} → {to}": "{field}：{from} → {to}",
  "{field}: {value}": "{field}：{value}",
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
const documentState = () => require("../../orbit-core/collab/document-state");
const NOTICE_REFERENCES = Object.freeze({ kind: "notice", category: "notifications", written: "person", follows: Object.freeze({
  rename: "A notice keeps the pages, tasks and decisions it was sent with; Notify and Board open each page at its current path.",
  archive: "A notice is a message, not part of a page: it stays when a page it names is archived.",
  restore: "A notice does not change when a page it names comes back.",
  delete: "As archive: the notice stays until it expires or its sender withdraws it.",
}) });
const IDENTITY_READY = "identity:reminders";
const RIBBON_TITLE = "Orbit Notify";
const QUIET_STORE_PLACES = new Set(["accounts", "devices", "anchors", "index", "conflicts", "boards", "diagnostics", "explorer", "history", "historyPacks", "reports", "catalog", "staging"]);
const notReady = (message, extra = {}) => Object.assign(new Error(message), { notReady: true, ...extra });
const OPEN_IN = ["reuse", "current", "tab"];
const OPEN_IN_LABELS = { reuse: "Go to the tab that shows it, else use the current tab", current: "Open in the current tab", tab: "Open in a new tab" };
const PERMISSION = { granted: "System notifications: allowed", denied: "System notifications: blocked. Allow Obsidian in your system notification settings.",
  default: "System notifications: not enabled yet", unsupported: "System notifications are unavailable on this device." };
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
const excerpts = () => require("./excerpts");
function memoryStore() {
  const values = new Map(), stamps = new Map();
  const put = (key, value, at = Date.now()) => { if (value === null) { values.delete(key); stamps.set(key, at); } else { values.set(key, value); stamps.set(key, at); } };
  return { memory: true, load: async () => {}, get: key => values.get(key), stamp: key => stamps.get(key) || 0,
    entries: (prefix = "") => new Map([...values].filter(([key]) => key.startsWith(prefix)).map(([key, value]) => [key, { value, at: stamps.get(key), device: "" }])),
    set: (key, value, at) => { put(key, value, at); return true; }, setMany: (object, at) => { for (const [key, value] of Object.entries(object)) put(key, value, at); return true; },
    touch: () => false, dispose: async () => {} };
}
function documentHidden() { try { return typeof document !== "undefined" && document.hidden === true; } catch { return false; } }
function headMoveOf(detail) {
  const lists = ["added", "modified", "deleted"].map(key => detail?.[key]);
  return { paths: lists.every(Array.isArray) ? lists.flat().filter(path => typeof path === "string") : null, pulled: detail?.own !== true, own: detail?.own === true };
}
function ballotsByDecision(list) {
  const index = new Map();
  for (const ballot of Array.isArray(list) ? list : []) {
    const keys = new Set([ballot?.values?.decisionId, typeof ballot?.id === "string" && ballot.id.includes("--") ? ballot.id.slice(0, ballot.id.lastIndexOf("--")) : ""].filter(key => typeof key === "string" && key));
    for (const key of keys) { if (!index.has(key)) index.set(key, []); index.get(key).push(ballot); }
  }
  return index;
}
function dueTone(value) {
  const day = String(value || "").slice(0, 10), key = date => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  if (!/^\d{4}-\d\d-\d\d$/.test(day)) return "gray";
  const today = new Date(), soon = new Date(today); soon.setDate(soon.getDate() + 3);
  return day < key(today) ? "red" : day <= key(soon) ? "orange" : "gray";
}
function outcomeLabel(values) {
  const outcome = values?.outcome;
  if (!outcome || typeof outcome !== "string") return "";
  return values.options?.find(item => item.id === outcome)?.label || (outcome === "yes" ? t("Yes") : outcome === "no" ? t("No") : outcome === "other" ? t("Other") : t("Unavailable outcome"));
}
class NotifySettings extends PluginSettingTab {
  constructor(app, plugin) { super(app, plugin); this.plugin = plugin; }
  run(action) {
    this.errorEl.textContent = "";
    void (async () => { try { await action(); } catch (error) { this.errorEl.textContent = t(error?.message || "Orbit notifications are unavailable."); } })();
  }
  display() {
    const container = this.containerEl, plugin = this.plugin; container.replaceChildren(); container.classList.add("orbit-notify-settings");
    this.errorEl = node(container, "p", "", "orbit-notify-settings-error"); this.errorEl.setAttribute("role", "alert");
    if (!plugin.delivery) { this.errorEl.textContent = t(plugin.lastError || "Notification state is unavailable. Preserve local data and review it before restarting."); return; }
    const state = plugin.delivery.state, save = patch => this.run(async () => { await plugin.delivery.settings(patch); plugin.publishSettings(); await plugin.refresh(); });
    const team = plugin.teamSettings(), locked = Boolean(team?.managed && team.editable === false);
    if (team?.managed) {
      const names = (Array.isArray(team.maintainers) ? team.maintainers : []).filter(validLogin).map(login => `@${login}`).join("、");
      const note = node(container, "div", undefined, "orbit-notify-team"); glyph(note, locked ? "lock" : "users", "");
      node(note, "span", locked ? t("Team settings · managed by {maintainers}", { maintainers: names || t("the maintainers") }) : t("Team settings: your changes here apply to every member."));
    }
    const toggle = (name, description, value, onChange, held = false) => new Setting(container).setName(t(name)).setDesc(t(description)).addToggle(control => control.setValue(value).setDisabled(locked || held).onChange(onChange));
    let waiting = [];
    try { waiting = this.app.plugins?.plugins?.["orbit-identity"]?.storeReadiness?.()?.waiting || []; } catch { waiting = []; }
    const held = kind => kind === "task" && state.kinds.task !== false && waiting.length > 0;
    new Setting(container).setName(t("System banners")).setHeading();
    toggle("Show system banners", "On by default. Banners appear in the system notification center. When off, notifications still arrive here; new ones raise one banner when you turn this on again.", state.enabled, value => save({ enabled: value }));
    this.check = new Setting(container).setName(t("Banner test")); this.renderCheck();
    const permission = plugin.permissionState(), access = new Setting(container).setName(t("System notification permission")).setDesc(t(PERMISSION[permission]));
    if (permission === "default") access.addButton(control => control.setButtonText(t("Enable system notifications")).onClick(() => this.run(async () => { await plugin.permission(); this.display(); })));
    new Setting(container).setName(t("When you click a notification")).setDesc(t("Cmd/Ctrl-click or a middle click always opens a new tab."))
      .addDropdown(control => {
        for (const value of OPEN_IN) control.addOption(value, t(OPEN_IN_LABELS[value]));
        control.setValue(plugin.device.openIn || "reuse").onChange(value => plugin.saveDevice({ openIn: OPEN_IN.includes(value) ? value : "reuse" }, { quiet: true }));
      });
    new Setting(container).setName(t("Show team activity on start")).setDesc(t("After the first sync of a session, team activity opens as a tab when it has something to show you since your last visit (with the filters you chose there)."))
      .addToggle(control => control.setValue(plugin.device.bulletinOnStart !== false).onChange(value => plugin.saveDevice({ bulletinOnStart: Boolean(value) }, { quiet: true })));
    toggle("Show previews in banners", "Off by default. Banners always name the item and who acted; this adds the start of the text (a comment, the line that mentions you) as plain text. Previews can appear on the lock screen.", state.previews, value => save({ previews: value }));
    new Setting(container).setName(t("Notify me about")).setHeading();
    for (const [kind, name, description] of KIND_SETTINGS.filter(([kind]) => KINDS.includes(kind))) {
      const setting = toggle(name, description, state.kinds[kind] !== false, value => save({ kinds: { [kind]: value } }), held(kind));
      if (held(kind)) setting.descEl.createDiv({ text: t("You can turn this off once every member runs Orbit Collab 0.0.6 or later (waiting: {members}).", { members: waiting.map(login => `@${login}`).join("、") }) });
    }
    new Setting(container).setName(t("Grouping")).setHeading();
    new Setting(container).setName(t("Fold window (minutes)")).setDesc(t("Further updates from the same person on the same page within this window join the earlier notification instead of raising a new banner. Comment threads fold for five minutes."))
      .addSlider(slider => slider.setLimits(5, 240, 5).setValue(state.foldMinutes).setDynamicTooltip().setDisabled(locked).onChange(value => { clearTimeout(this.foldTimer); this.foldTimer = setTimeout(() => save({ foldMinutes: value }), 400); }));
    new Setting(container).setName(t("Git activity")).setHeading();
    new Setting(container).setName(t((FEED_STATUS[plugin.feed?.status?.state] || FEED_STATUS.idle)[0])).setDesc(plugin.feedDetails())
      .addExtraButton(control => control.setIcon("refresh-cw").setTooltip(t("Refresh")).onClick(() => this.run(async () => { await plugin.refresh({ force: true }); this.display(); })));
    node(container, "p", t("Your read marks, archived to-dos and snoozes follow your account on every device. A new device loads the last 30 days of activity quietly. Changes someone is still editing arrive once, when the edit is finished. Git is only read, never written."), "setting-item-description orbit-notify-settings-note");
  }
  refreshTeam() { if (this.containerEl?.isConnected && this.containerEl.childElementCount) this.display(); }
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
    this.logger = createLogger(this.app, { plugin: this.manifest?.id || "orbit-notify", build: this.manifest?.version }); useGitLogger(this.logger);
    this.active = true; this.lastError = ""; this.device = this.loadDevice(); this.epoch = 0; this.markRevision = 0;
    this.lifetime = new AbortController();
    this.startup = startupScheduler(this.app);
    this.announce = frameBatched(() => { if (this.active) this.app.workspace.trigger("orbit-notify:changed"); });
    configurePermissions?.({ isAdmin: login => { try { return this.app.plugins?.plugins?.["orbit-identity"]?.api?.isAdmin?.(login) === true; } catch { return false; } } });
    configureI18n(languageResolver(this.app, { preferredBy: "orbit-identity" }));
    this.cycles = cycleRunner(() => this.cycle());
    this.edge = leadingEdge(() => { void this.run(() => this.cycles.request(), false); });
    this.provided = new ProvidedRows({ rowIdOf: (actor, provider, key) => rowId(actor, PROVIDED_KIND, provider, key), onChange: () => { this.epoch++; this.changed(); },
      report: (step, provider, error) => this.logger?.warn("notify.provider-failed", { step, provider, error: error?.message || "Error" }) });
    this.registerView(VIEW, leaf => new ReminderView(leaf, this));
    this.registerView(BULLETIN, leaf => new BulletinView(leaf, this));
    useSidebarTabs(this, { defaultTab: VIEW });
    require("../../orbit-collab-core/changes").registerChangesView(this);
    this.registerHoverLinkSource?.(VIEW, { display: t("Orbit notifications"), defaultMod: true });
    this.settingsTab = new NotifySettings(this.app, this); this.addSettingTab(this.settingsTab);
    this.ribbon = this.addRibbonIcon("bell", RIBBON_TITLE, () => { void this.run(async () => revealSideView(this.app, await this.openInbox())); });
    this.labelRibbon();
    this.registerCommands();
    this.registerEvent(this.app.workspace.on("file-menu", (menu, file) => {
      if (!this.active || !(file instanceof TFile) || file.extension !== "md") return;
      menu.addItem(item => item.setTitle(t("Send mentions again")).setIcon("bell-ring").onClick(() => { void this.run(() => this.resendMentions(file.path)); }));
    }));
    this.api = Object.freeze({ version: 1, open: () => this.openInbox(), query: async () => (await this.snapshot()).rows,
      snooze: (id, milliseconds) => this.snooze(id, milliseconds), refresh: () => this.refresh(), request: input => this.request(input),
      markRead: (ids, read = true) => this.markReadIds(ids, read), archive: ids => this.archiveIds(ids), restore: ids => this.restoreIds(ids),
      actions: id => this.menuActions(id), runAction: (id, action) => this.runMenuAction(id, action),
      mentionTimes: ids => this.mentionTimes(ids),
      heldPaths: () => { const actor = this.provider()?.getActor?.(); return actor && this.feed ? this.feed.heldPaths(actor) : []; },
      sections: () => this.sections(),
      reviewRequests: () => this.sections()?.reviewRequests || [],
      openReviewRequest: id => this.openReviewRequest(id),
      notices: () => this.noticeBoard(),
      openActivity: id => this.openActivity(this.provider()?.getActor?.(), id, this.provider()),
      openItem: id => this.openTarget(this.provider()?.getActor?.(), id, this.provider()),
      postNotice: input => this.postNotice({ to: input?.to, with: input?.with, title: input?.title, body: input?.body, paths: input?.paths, days: input?.days, key: input?.key }),
      postSystemNotice: input => this.postNotice({ to: input?.to, title: input?.title, body: input?.body, paths: input?.paths, days: input?.days, key: input?.key, system: true }),
      identities: () => this.knownIdentities(),
      withdrawNotice: id => this.withdrawNotice(id),
      testBanner: () => this.sendTest(),
      provide: (id, provider) => this.provided.provide(id, provider), withdraw: id => this.provided.withdraw(id) });
    this.startCount();
    this.deliveryStore = new DeliveryStore({
      folder: deliveryFolder({ basePath: this.app.vault?.adapter?.getBasePath?.(), pluginDir: this.manifest?.dir || `${this.app.vault?.configDir || ".obsidian"}/plugins/orbit-notify`, device: deviceIdOf(this.app) }),
      readData: () => this.loadData(), writeData: data => this.saveData(data), initial: initialState,
      onStripFailed: error => this.logger?.warn("notify.data-strip-failed", { error: error?.code || error?.name || "Error" }) });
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
      this.lastError = stored.reason?.code === UNREADABLE_STATE ? stored.reason.message : "Notification state could not be loaded. Preserve data.json; no receipts were reset and no banners will be sent.";
      return;
    }
    try {
      this.delivery = new NotificationDelivery({ state: stored.value, save: (state, change) => this.deliveryStore.save(state, change),
        notify: input => this.notifierFor().notify(input), current: (actor, api) => this.current(actor, api), clickable: (actor, api) => this.sameIdentity(actor, api), facts: (row, activity, api) => this.bannerFacts(activity ? this.liveRow(row, api) : row, activity, api),
        preview: (row, activity, api) => this.previewText(activity ? this.liveRow(row, api) : row, activity, api),
        open: (actor, id, api) => this.run(() => this.openTarget(actor, id, api)), report: text => { this.lastError = text; this.changed(); },
        shared: {
          seen: (id, activity) => { const store = this.store(); return store.get(`b:${id}`) === 1 || (activity ? store.get(`r:${id}`) === 1 : store.get(`t:${id}`) === 1); },
          snooze: id => { const store = this.store(), until = store.get(`z:${id}`); return Number.isSafeInteger(until) ? { until, at: store.stamp(`z:${id}`) } : null; },
          deliveredAt: id => (this.store().get(`b:${id}`) === 1 ? this.store().stamp(`b:${id}`) : 0),
          delivered: ids => { const values = {}; for (const id of ids) values[`b:${id}`] = 1; try { this.store().setMany(values); } catch {} },
          read: row => this.activityRead(row),
          readReminder: id => this.todoRead(id),
          archived: row => this.archivedAt(row, this.store()) !== undefined,
        } });
      this.feed = new ActivityFeed({ app: this.app, delivery: this.delivery, current: (actor, api) => this.current(actor, api), sameIdentity: (actor, api) => this.sameIdentity(actor, api), parseYaml, maintainers: () => this.maintainerLogins(),
        git: () => this.gitReader(), dropGit: () => this.dropReader(), headSignature: root => readGitHeadSignature(root),
        onStart: actor => {
          const store = this.store(actor);
          if (store.memory) { (this.pendingStart ||= {})[actor] ||= Date.now(); return; }
          if (!Number.isSafeInteger(store.get("feed:readBefore"))) store.set("feed:readBefore", Date.now());
        } });
    } catch {
      this.lastError = this.deliveryStore.source === "device" ? "Notification state could not be loaded. Preserve the files in Orbit Notify's delivery folder; no receipts were reset and no banners will be sent."
        : "Notification state could not be loaded. Preserve data.json; no receipts were reset and no banners will be sent.";
    }
  }
  registerCommands() {
    this.addCommand({ id: "open-bulletin", name: t("Open team activity"), callback: () => { void this.run(() => this.openBulletin({ focus: true })); } });
    this.addCommand({ id: "open-inbox", name: t("Open notification inbox"), callback: () => { void this.run(() => this.openInbox()); } });
    this.addCommand({ id: "request-permission", name: t("Enable system notifications"), callback: () => { void this.run(() => this.permission()); } });
    this.addCommand({ id: "send-test-banner", name: t("Send test banner"), callback: () => { void this.run(() => this.sendTest()); } });
    this.addCommand({ id: "retry-banners", name: t("Retry failed banners"), callback: () => { void this.run(() => this.retry()); } });
    this.addCommand({ id: "mark-all-read", name: t("Mark all activity read"), callback: () => { void this.run(() => this.markAllRead()); } });
    this.addCommand({ id: "resend-mentions", name: t("Send this page's mentions again"), checkCallback: checking => {
      const file = this.app.workspace.getActiveFile();
      if (!(file instanceof TFile) || file.extension !== "md") return false;
      if (!checking) void this.run(() => this.resendMentions(file.path));
      return true;
    } });
  }
  labelRibbon() { try { this.ribbon?.setAttribute?.("aria-label", t("Orbit notifications")); } catch (error) { this.logger?.warn("notify.ribbon-label-failed", { error: error?.name || "Error" }); } }
  registerWorkspaceEvents() {
    const workspace = this.app.workspace;
    for (const name of REFRESH_EVENTS) this.registerEvent(workspace.on(name, detail => { if (name === "orbit-workspace:changed" && !this.workspaceMoved(detail)) return; this.epoch++; this.schedule(); }));
    for (const name of REDRAW_EVENTS) this.registerEvent(workspace.on(name, () => { this.epoch++; }));
    this.registerEvent(workspace.on("orbit-language:changed", () => { this.labelRibbon(); this.registerCommands(); this.settingsTab?.refreshTeam?.(); }));
    this.registerEvent(workspace.on("orbit-sync:changed", info => this.onSyncChanged(info)));
    this.registerEvent(workspace.on("orbit-sync:pulled", info => { void this.onSyncPulled(info); }));
    this.register(changeBus(this.app).subscribe(["git.head"], detail => { void this.noteHeadMove(headMoveOf(detail)); }));
    this.registerEvent(workspace.on("orbit-sync:team-settings", () => this.settingsTab?.refreshTeam?.()));
    this.registerEvent(workspace.on("orbit-references:changed", () => this.registerNoticeReferences()));
    this.registerNoticeReferences();
    this.registerEvent(this.app.metadataCache.on("changed", (file, _data, cache) => {
      if (typeof file?.path !== "string" || protectedPath(file.path) || archivedPath(file.path, this.app) || !cache?.frontmatter) return;
      if (["origin", "orbit_kind", "Author"].some(key => Object.hasOwn(cache.frontmatter, key))) this.statsVersion = (this.statsVersion || 0) + 1;
      if (this.reviewFieldsMoved(file.path, cache.frontmatter)) { this.epoch++; this.schedule(); }
    }));
  }
  workspaceMoved(detail) {
    if (!detail || typeof detail !== "object") return true;
    if (workspaceQuiet(detail)) return false;
    const seen = this.workspaceSeen, next = { records: detail.recordsRevision, documents: detail.documentsRevision };
    if (!Number.isSafeInteger(next.records) || !Number.isSafeInteger(next.documents)) return true;
    this.workspaceSeen = next;
    return !seen || seen.records !== next.records || seen.documents !== next.documents;
  }
  reviewFieldsMoved(path, frontmatter) {
    const seen = (this.reviewDigests ||= new Map());
    const now = Object.hasOwn(frontmatter, "orbit_reviewers") || Object.hasOwn(frontmatter, "Reviewer") ? JSON.stringify(reviewersOf(frontmatter)) + JSON.stringify(reviewState(frontmatter) || {}) : "";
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
        const paths = [file?.path, oldPath].filter(path => typeof path === "string");
        if (name !== "modify" && (file?.extension === "md" || paths.some(path => path.endsWith(".md")))) this.statsVersion = (this.statsVersion || 0) + 1;
        if (paths.some(path => path === this.syncConfigPath())) this.maintainersMemo = null;
        const releasesPrefix = `${place("releases")}/`, noticesPrefix = `${place("notices")}/`;
        if (paths.some(path => path.startsWith(releasesPrefix))) {
          this.invalidateReleases?.();
          this.schedule({ releases: true });
        }
        if (paths.some(path => path.startsWith(noticesPrefix))) {
          this.invalidateNotices();
          this.schedule({ releases: true });
        }
      }));
    }
  }
  onFocus() {
    if (!this.active) return;
    this.resetPollBackoff();
    const actor = this.provider()?.getActor?.() || "", held = Boolean(actor && this.feed?.hasHeld?.(actor));
    if (held || this.hasSnoozeDue() || Date.now() - (this.lastCycleAt || 0) >= FOCUS_REFRESH_AFTER_MS) this.schedule({ feed: held });
  }
  async onExternalSettingsChange() {
    if (!this.active || !this.delivery) return;
    let saved = null;
    try { saved = await this.loadData(); } catch { return; }
    if (!saved || typeof saved !== "object") return;
    this.deliveryStore?.noteData(saved);
    const state = this.delivery.state, patch = {};
    for (const key of ["enabled", "previews", "foldMinutes", "threadFoldMinutes"]) if (Object.hasOwn(saved, key) && saved[key] !== state[key]) patch[key] = saved[key];
    if (saved.kinds && typeof saved.kinds === "object" && JSON.stringify({ ...state.kinds, ...saved.kinds }) !== JSON.stringify(state.kinds)) patch.kinds = saved.kinds;
    if (!Object.keys(patch).length) return;
    try { await this.delivery.settings(patch); this.publishSettings(); } catch (error) { this.lastError = error?.message || "Invalid notification preferences."; }
    this.settingsTab?.refreshTeam?.(); this.changed();
  }
  publishSettings() { try { changeBus(this.app).publish("settings", { plugin: this.manifest?.id || "orbit-notify" }); } catch (error) { this.logger?.warn("notify.settings-publish-failed", { error: error?.name || "Error" }); } }
  teamSettings() { try { const value = this.syncApi()?.teamSettings?.(this.manifest?.id || "orbit-notify"); return value && typeof value === "object" ? value : null; } catch { return null; } }
  provider() { const api = this.app.plugins?.plugins?.["orbit-identity"]?.api; return this.active && api?.version === 1 ? api : null; }
  boardApi() { const api = this.app.plugins?.plugins?.["orbit-board"]?.api; return api?.version === 1 ? api : null; }
  current(actor, api) { return this.active && this.provider() === api && api?.getActor() === actor && !api.errors().length && !api.workspace?.scopeError && !(api.workspace?.diagnostics || []).length; }
  snapshot({ fresh = false } = {}) {
    const api = this.provider(), actor = api?.getActor(), memo = this.snapshotMemo;
    if (!fresh && memo && memo.api === api && memo.actor === actor && memo.epoch === this.epoch && Date.now() - memo.at < SNAPSHOT_MS && this.current(actor, api)) return memo.promise;
    const entry = { api, actor, epoch: this.epoch, at: Date.now(), promise: null };
    entry.promise = this.takeSnapshot(api, actor).catch(error => { if (this.snapshotMemo === entry) this.snapshotMemo = null; throw error; });
    this.snapshotMemo = entry;
    return entry.promise;
  }
  async takeSnapshot(api, actor) {
    if (!actor || !this.current(actor, api)) throw notReady("Enable Orbit Identity, refresh identity and resolve diagnostics first.");
    await this.ensureAccount(actor, api);
    let listed;
    try { listed = await api.request({ operation: "reminders.list", accept: ["decision-close"] }); }
    catch (error) {
      if (error?.notReady === true || error?.name === "Error") error.notReady = true;
      throw error;
    }
    const rows = validRows(listed), conflicts = await this.syncRows(actor), releases = await this.releaseRows(actor);
    if (!this.current(actor, api)) throw notReady("Identity changed while reading reminders.", { transient: Boolean(actor === this.account?.login && this.sameIdentity(actor, api)) });
    const reminders = rows.filter(row => CANDIDATES.has(row.category) && typeof row.targetId === "string" && row.targetId), key = `${actor}\u0000${reminders.map(row => `${row.targetId}:${row.id}`).join(",")}`;
    if (this.reminderIds?.key !== key) { this.reminderIds = { key, actor, map: new Map(reminders.map(row => [row.targetId, row.id])) }; this.timesMemo = null; }
    const lifecycle = documentLifecycle(this.app);
    const frozen = row => {
      if (row.kind !== "decision") return false;
      const decision = record(api, "decision", row.targetId);
      if (decision?.archived && ["vote", "draft"].includes(row.category)) return true;
      return Boolean(lifecycle && decision && !decision.archived && boundDecision(this.app, decision, lifecycle));
    };
    const provided = this.provided ? this.provided.rows(actor) : { todo: [], activity: [] };
    const all = [...rows.filter(row => !frozen(row)), ...conflicts, ...releases, ...provided.todo];
    const signature = JSON.stringify(all.map(row => [row.id, row.acknowledged === true, row.title, row.reason, row.due || "", row.since || ""]));
    this.noteSince?.(all);
    (this.providedActivityOf ||= new WeakMap()).set(all, provided.activity);
    return { api, actor, rows: all, providedActivity: provided.activity, signature };
  }
  reminderRows(rows) { return rows.filter(row => row.kind !== PROVIDED_KIND); }
  accessManaged(api) {
    try { const access = api?.access; return access?.enforce?.() === true || Object.keys(access?.rules?.() || {}).length > 0; } catch { return true; }
  }
  syncApi() { const api = this.app.plugins?.plugins?.["orbit-sync"]?.api; return api?.version === 1 ? api : null; }
  conflicts({ fresh = false } = {}) {
    const memo = this.conflictMemo;
    if (!fresh && memo?.epoch === this.epoch && Date.now() - memo.at < SNAPSHOT_MS) return memo.promise;
    const promise = this.readConflicts();
    this.conflictMemo = { epoch: this.epoch, at: Date.now(), promise };
    return promise;
  }
  async readConflicts() {
    const sync = this.syncApi();
    if (typeof sync?.conflicts !== "function") return [];
    try { const list = await sync.conflicts(); return Array.isArray(list) ? list.filter(item => item && typeof item.id === "string" && item.id && item.id.length <= 256 && typeof item.path === "string" && safePath(item.path)) : []; }
    catch { return []; }
  }
  async syncRows(actor) {
    return (await this.conflicts({ fresh: true })).filter(item => Array.isArray(item.logins) && item.logins.includes(actor)).slice(0, 200).map(item => {
      const other = item.logins.find(login => login !== actor && validLogin(login));
      return { id: rowId(actor, "sync-conflict", item.id), kind: "sync", targetId: item.id, category: "sync-conflict", reason: "Sync conflict", title: basename(item.path), sourcePath: item.path, due: "",
        ...(other ? { sender: other } : {}) };
    });
  }
  changed() {
    this.markRevision = (this.markRevision || 0) + 1;
    this.timesMemo = null; this.activityMemo = null; this.activityEntriesMemo = null; this.todoListMemo = null; this.arrivalsMemo = null;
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
    const store = this.store?.(), ends = [];
    if (!store) return ends;
    for (const [, entry] of store.entries("z:")) if (Number.isSafeInteger(entry?.value)) ends.push(entry.value);
    return ends;
  }
  hasSnoozeDue(now = Date.now()) {
    const since = this.lastCycleAt || 0;
    return this.snoozeEnds().some(until => until <= now && until > since);
  }
  armSnooze(now = Date.now()) {
    clearTimeout(this.snoozeTimer);
    this.snoozeTimer = null;
    const next = Math.min(...this.snoozeEnds().filter(until => until > now));
    if (!this.active || !Number.isFinite(next)) return;
    this.snoozeTimer = setTimeout(() => { this.snoozeTimer = null; this.schedule(); }, Math.min(next - now + SNOOZE_SLACK_MS, SNOOZE_TIMER_MAX_MS));
    this.snoozeTimer?.unref?.();
  }
  feedPath(path) { return typeof path === "string" && (!inStore(path) || !QUIET_STORE_PLACES.has(placeOf(path)?.key || "")); }
  async noteHeadMove({ paths = null, pulled = false, own = false } = {}) {
    if (!this.active) return;
    const root = this.app?.vault?.adapter?.getBasePath?.() || "";
    const signature = root ? await readGitHeadSignature(root) : "";
    if (!this.active || (signature && signature === (pulled ? this.lastPulledSig : this.lastKnownHeadSig))) return;
    if (signature) { this.lastKnownHeadSig = signature; if (pulled) this.lastPulledSig = signature; }
    const releasesPrefix = `${place("releases")}/`, noticesPrefix = `${place("notices")}/`;
    const feed = !own && (paths === null || paths.some(path => this.feedPath(path)));
    const notices = paths === null || paths.some(path => typeof path === "string" && path.startsWith(noticesPrefix));
    const releases = notices || paths.some(path => typeof path === "string" && path.startsWith(releasesPrefix));
    if (releases) this.invalidateReleases?.();
    if (notices) this.invalidateNotices();
    if (pulled) this.epoch++;
    this.resetPollBackoff();
    if (feed || releases || pulled) this.schedule({ feed, releases });
  }
  onSyncPulled(info) {
    if (!this.active) return Promise.resolve();
    if (Number.isFinite(info?.at) && info.at > 0) this.lastSyncAt = info.at;
    const lists = ["added", "modified", "deleted"].filter(key => Array.isArray(info?.[key]));
    const paths = lists.length ? lists.flatMap(key => info[key]) : Array.isArray(info?.changed) ? info.changed : null;
    return this.noteHeadMove({ paths: paths && paths.filter(path => typeof path === "string"), pulled: true });
  }
  onSyncChanged(info) {
    if (!this.active) return;
    const actionableState = info && ["auth", "unavailable", "blocked", "error", "unsupported", "paused"].includes(info.state) ? info.state : "normal";
    const alertSig = info ? JSON.stringify([actionableState, info.conflicts || 0, info.heldDeletes?.count || 0, (info.heldAccess || []).length, (info.waitingMerge || []).length]) : "";
    const baseline = JSON.stringify(["normal", 0, 0, 0, 0]);
    const isNormalQuiet = Boolean(info && actionableState === "normal" && !(info.conflicts || 0) && !(info.heldDeletes?.count || 0) && !(info.heldAccess || []).length && !(info.waitingMerge || []).length);
    const prevAlertSig = this.lastSyncAlertSig ?? (isNormalQuiet ? baseline : "");
    this.lastSyncAlertSig = alertSig;
    if (Number.isFinite(info?.at) && info.at > 0) this.lastSyncAt = info.at;
    if (alertSig === prevAlertSig && info) return;
    this.epoch++;
    this.schedule();
  }
  async pollTick() {
    if (!this.active) return;
    const actor = this.provider()?.getActor?.() || "", hasHeld = Boolean(actor && this.feed?.hasHeld?.(actor));
    if (documentHidden() && !hasHeld) {
      this.pollDelay = POLL_MAX_INTERVAL_MS;
      this.schedulePoll(this.pollDelay);
      return;
    }
    const syncApi = this.syncApi?.(), syncOn = Boolean(syncApi && !syncApi.status?.()?.paused);
    const feedUnhealthy = Boolean(this.feed && this.feed.status?.state !== "ok");
    const needFeed = hasHeld || feedUnhealthy || (!syncOn && !this.watching);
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
    }
    catch (error) {
      if (!this.active) return;
      if (!showError && (error?.transient || this.awaitIdentity(error))) return;
      const message = error?.message || "Orbit notifications are unavailable.";
      if (message !== this.lastError) this.logger?.warn("notify.failed", { error: message });
      this.lastError = message; if (showError) new Notice(t(this.lastError)); this.changed();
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
    let value = null;
    try { value = typeof this.app.loadLocalStorage === "function" ? this.app.loadLocalStorage(DEVICE) : JSON.parse(globalThis.localStorage?.getItem(`${this.app.appId}-${DEVICE}`) || "null"); }
    catch { value = null; }
    const map = field => (value?.[field] && typeof value[field] === "object" && !Array.isArray(value[field]) ? value[field] : {});
    const titles = Object.entries(map("titles")).filter(([id, title]) => HASH.test(id) && typeof title === "string").slice(-SNAPSHOT_MAX).map(([id, title]) => [id, title.slice(0, 300)]);
    const panes = {};
    for (const tab of Object.keys(PANES)) {
      const item = value?.panes?.[tab], open = {}, shares = {}, fields = name => (item?.[name] && typeof item[name] === "object" && !Array.isArray(item[name]) ? item[name] : {});
      for (const [id, flag] of Object.entries(fields("open"))) if (PANE_ID.test(id) && typeof flag === "boolean") open[id] = flag;
      for (const [id, share] of Object.entries(fields("shares"))) if (PANE_ID.test(id) && Number.isFinite(share) && share >= SHARE_MIN && share <= SHARE_MAX) shares[id] = share;
      panes[tab] = { open, shares };
    }
    const seen = Object.entries(map("seen")).filter(([id, at]) => HASH.test(id) && Number.isSafeInteger(at) && at > 0).slice(-SEEN_MAX);
    return { check: ["untested", "pending", "seen", "missed"].includes(value?.check) ? value.check : "untested", at: Number.isSafeInteger(value?.at) ? value.at : 0,
      openIn: OPEN_IN.includes(value?.openIn) ? value.openIn : "reuse",
      bulletinOnStart: value?.bulletinOnStart !== false, bulletin: bulletinState(value?.bulletin),
      bulletinVisit: value?.bulletinVisit && typeof value.bulletinVisit.head === "string" && Number.isSafeInteger(value.bulletinVisit.at)
        ? { head: value.bulletinVisit.head, at: value.bulletinVisit.at } : null,
      migrated: Object.fromEntries(Object.entries(map("migrated")).filter(([login, done]) => validLogin(login) && done === true)), titles: Object.fromEntries(titles), panes, seen: Object.fromEntries(seen),
      legacy: { tab: value?.tab, readOpen: map("readOpen"), todoRead: map("todoRead"), archived: map("archived"), snapshots: map("snapshots") } };
  }
  saveDevice(patch, { quiet = false } = {}) {
    this.device = { ...this.device, ...patch };
    if ("titles" in patch) this.todoListMemo = null;
    if ("seen" in patch) this.arrivalsMemo = null;
    const { legacy: _legacy, ...kept } = this.device;
    try {
      if (typeof this.app.saveLocalStorage === "function") this.app.saveLocalStorage(DEVICE, kept);
      else globalThis.localStorage?.setItem(`${this.app.appId}-${DEVICE}`, JSON.stringify(kept));
    } catch {}
    if (!quiet) this.changed();
  }
  store(actor = this.account?.login) {
    if (this.account && this.account.login === actor && this.account.store) return this.account.store;
    return this.memoryStore || (this.memoryStore = memoryStore());
  }
  async ensureAccount(actor, api) {
    if (!validLogin(actor || "")) return null;
    let known = null;
    try { known = api?.deviceId?.() || null; } catch { known = null; }
    if (this.account?.login === actor && !(this.account.store.memory && (known || deviceIdOf(this.app)))) { const entry = this.account; await entry.ready; return entry.store; }
    const previous = this.account; this.account = null;
    if (previous?.store?.dispose) void previous.store.dispose();
    let device = null;
    try { device = api?.deviceId?.() || null; } catch { device = null; }
    device ||= deviceIdOf(this.app);
    let store = null;
    try { if (device) store = new AccountState(this.app, { login: actor, namespace: "notify", device, retentionDays: ACCOUNT_RETENTION, keep: ["feed:"],
      forever: ["visit:"],
      onChange: () => { this.changed(); this.schedule({ feed: false }); }, onError: () => this.changed() }); }
    catch (error) { console.error("Orbit Notify account state", error); store = null; }
    const entry = { login: actor, store: store || memoryStore(), ready: null };
    entry.ready = (async () => {
      try { await entry.store.load(); } catch {}
      if (entry.store.memory) return;
      this.migrate(actor, entry.store);
      const pending = this.pendingStart?.[actor];
      if (pending) { if (!Number.isSafeInteger(entry.store.get("feed:readBefore"))) entry.store.set("feed:readBefore", pending); delete this.pendingStart[actor]; }
    })();
    this.account = entry; await entry.ready;
    return entry.store;
  }
  migrate(actor, store) {
    this.device ||= this.loadDevice();
    if (this.device.migrated[actor] || !store?.setMany || store.memory) return;
    const legacy = this.device.legacy || {}, now = Date.now(), at = value => (Number.isSafeInteger(value) && value > 0 && value <= now ? value : now), stable = new Set(["mention", "comment", "decision"]);
    const writes = [];
    const put = (key, value, time = now) => { if (store.stamp(key) < time) writes.push([key, value, time]); };
    for (const [id, time] of Object.entries(legacy.todoRead || {})) if (HASH.test(id)) put(`t:${id}`, 1, at(time));
    for (const [id, time] of Object.entries(legacy.archived || {})) if (HASH.test(id)) put(`a:${id}`, at(time), at(time));
    for (const [id, item] of Object.entries(legacy.snapshots || {})) {
      const snap = snapshotOf(id, item);
      if (!snap) continue;
      put(`s:${id}`, shareable(snap), at(snap.at));
      if (snap.title && !this.device.titles[id]) this.device.titles[id] = snap.title;
      if (Number.isSafeInteger(snap.archivedAt)) put(`a:${id}`, snap.archivedAt, at(snap.archivedAt));
    }
    if (legacy.tab === "todo") put("ui:tab", "todo", 1);
    for (const group of ["activity", "archived"]) if (legacy.readOpen?.[group] === true) put(`ui:open:${group}`, true, 1);
    const bucket = this.delivery?.state?.actors?.[actor];
    for (const row of bucket?.inbox || []) if (row.read && (stable.has(row.kind) || row.reason === "assigned-task")) put(`r:${row.id}`, 1, at(row.at));
    for (const [id, entry] of Object.entries(bucket?.receipts || {})) if (entry.status === "snoozed" && entry.until > now) put(`z:${id}`, entry.until, at(entry.at));
    for (const [key, value, time] of writes) { try { store.set(key, value, time); } catch {} }
    this.saveDevice({ migrated: { ...this.device.migrated, [actor]: true } }, { quiet: true });
  }
  tab() { return this.store().get("ui:tab") === "todo" ? "todo" : "activity"; }
  setTab(id) { this.store().set("ui:tab", id === "todo" ? "todo" : "activity"); this.changed(); }
  paneOpen(tab, id, last = false) {
    const open = this.device.panes?.[tab]?.open || {}, value = Object.hasOwn(open, id) ? open[id] : open[legacyPaneOf(id)];
    return typeof value === "boolean" ? value : !last;
  }
  setPaneOpen(tab, id, open) { this.savePanes(tab, item => ({ ...item, open: { ...item.open, [id]: Boolean(open) } })); }
  paneShare(tab, id) {
    const shares = this.device.panes?.[tab]?.shares || {}, value = Object.hasOwn(shares, id) ? shares[id] : shares[legacyPaneOf(id)];
    return Number.isFinite(value) ? value : 1;
  }
  setPaneShares(tab, shares) {
    const clean = Object.fromEntries(Object.entries(shares).filter(([id, value]) => PANE_ID.test(id) && Number.isFinite(value)).map(([id, value]) => [id, Math.min(Math.max(value, SHARE_MIN), SHARE_MAX)]));
    this.savePanes(tab, item => ({ ...item, shares: { ...item.shares, ...clean } }));
  }
  savePanes(tab, change) {
    if (!Object.hasOwn(PANES, tab)) return;
    const panes = this.device.panes || {}, item = panes[tab] || { open: {}, shares: {} };
    this.saveDevice({ panes: { ...panes, [tab]: change(item) } }, { quiet: true });
  }
  startCount() {
    const el = this.countEl = this.addStatusBarItem();
    el.classList.add("orbit-notify-status", "mod-clickable"); el.hidden = true;
    el.setAttribute("role", "button"); el.setAttribute("tabindex", "0"); el.setAttribute("data-tooltip-position", "top");
    const open = () => { void this.run(async () => { if (this.tab() !== "todo") this.setTab("todo"); await this.openInbox(); }); };
    this.registerDomEvent(el, "click", open);
    this.registerDomEvent(el, "keydown", event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); open(); } });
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
    const el = this.countEl, generation = (this.countGeneration = (this.countGeneration || 0) + 1);
    let open = 0, unread = 0;
    try {
      const { rows, api, actor } = await this.snapshot();
      const lists = this.todoList(rows, api, actor, Date.now(), { record: false }), list = lists.open;
      open = list.length; unread = list.filter(row => !this.todoRead(row.id)).length; this.lastCount = { actor, open, unread };
      this.publishSections(actor, list, this.activityEntries(actor, api, rows, { record: false }), api);
    } catch {
      const actor = this.provider()?.getActor?.();
      if (actor && this.lastCount?.actor === actor) { ({ open, unread } = this.lastCount); } else { open = 0; unread = 0; }
    }
    if (!this.active || el !== this.countEl || generation !== this.countGeneration) return;
    el.hidden = !open; el.classList.toggle("is-unread", unread > 0);
    el.textContent = t("To-do {count}", { count: open });
    const tip = t("{open} open to-dos, {unread} unread", { open, unread });
    el.setAttribute("aria-label", tip);
  }
  publishSections(actor, todo, activity, api = null) {
    const todoCounts = Object.fromEntries(TODO_SECTIONS.map(id => [id, 0])), activityCounts = Object.fromEntries(ACTIVITY_SECTIONS.map(id => [id, 0]));
    const keys = Object.fromEntries([...TODO_SECTIONS, ...ACTIVITY_SECTIONS].map(id => [id, new Set()])), rows = Object.fromEntries(ACTIVITY_SECTIONS.map(id => [id, {}]));
    const entries = Object.fromEntries([...TODO_SECTIONS, ...ACTIVITY_SECTIONS].map(id => [id, []]));
    let roster = [];
    try { roster = api?.getMembers?.() || []; } catch { roster = []; }
    for (const row of todo) { const section = todoSection(row) || "tasks", key = sectionKeyOf(row); todoCounts[section] += 1; keys[section].add(key); entries[section].push(this.sectionEntry(row, false, api, [key], roster)); }
    for (const entry of activity) {
      if (entry.read) continue;
      const section = activitySection(entry), found = new Set();
      activityCounts[section] += 1;
      for (const row of entry.rows || [entry]) for (const key of activityKeysOf(row)) { keys[section].add(key); found.add(key); (rows[section][key] ||= []).push(row.id); }
      entries[section].push(this.sectionEntry(entry, true, api, [...found], roster));
    }
    const requests = Object.freeze(todo.filter(row => row.kind === PROVIDED_KIND && row.category === "review-request")
      .map(row => Object.freeze({ id: row.id, title: row.title || "", reason: row.reason || "", sender: row.sender || "" })));
    const next = Object.freeze({ actor, todo: Object.freeze(todoCounts), activity: Object.freeze(activityCounts), reviewRequests: requests,
      entries: Object.freeze(Object.fromEntries(Object.entries(entries).map(([id, list]) => [id, Object.freeze(list)]))),
      keys: Object.freeze(Object.fromEntries(Object.entries(keys).map(([id, set]) => [id, Object.freeze([...set].sort())]))),
      rows: Object.freeze(Object.fromEntries(Object.entries(rows).map(([id, map]) => [id, Object.freeze(Object.fromEntries(Object.entries(map).sort(([a], [b]) => a.localeCompare(b)).map(([key, ids]) => [key, Object.freeze([...new Set(ids)].sort())])))]))) });
    if (JSON.stringify(next) === JSON.stringify(this.sectionCounts || null)) return;
    this.sectionCounts = next;
    if (this.active) this.app.workspace.trigger("orbit-notify:counts", next);
  }
  sectionEntry(item, activity, api, keys, roster) {
    const { displayName, activityText, reminderText } = require("../../orbit-collab-core/notifications");
    const reminder = activity ? item.reminder || null : item, row = reminder || item, provided = row.kind === PROVIDED_KIND;
    let facts = {};
    if (!provided) { try { facts = (reminder ? this.facts(reminder, false, api) : this.facts(item, true, api)) || {}; } catch { facts = {}; } }
    const sender = row.sender || facts.sender || "";
    let text = "";
    try {
      text = provided ? row.reason || "" : reminder ? reminderText(reminder, displayName(sender, roster, reminder.agent === true), "", facts)
        : activityText(item, displayName(sender, roster, item.agent === true && item.kind !== "agent"), "", facts);
    } catch { text = ""; }
    return Object.freeze({ id: row.id, keys: Object.freeze([...new Set(keys)].sort()), kind: row.kind || "", title: plainTitle(facts.item || facts.title || row.title || item.title || "", 120),
      text: plainTitle(text, 200), sender, at: Number.isSafeInteger(item.at) ? item.at : 0 });
  }
  sections() {
    const actor = this.provider()?.getActor?.();
    if (actor && this.sectionCounts?.actor === actor) return this.sectionCounts;
    if (actor) this.queueCount?.(0);
    return null;
  }
  commentsPluginApi() {
    const api = this.app.plugins?.plugins?.["orbit-comments"]?.api;
    return api?.version === 1 && typeof api.thread === "function" ? api : null;
  }
  threadCacheFor(api) {
    let actor = "", revision = "";
    try { actor = this.provider()?.getActor?.() || ""; } catch { actor = ""; }
    try { revision = String(api.threadsRevision?.() ?? ""); } catch { revision = ""; }
    if (!this.threadCache || this.threadCache.actor !== actor || this.threadCache.api !== api) this.threadCache = { actor, api, models: new Map(), pending: new Map() };
    return { cache: this.threadCache, revision };
  }
  fetchThread(api, id) {
    const { cache, revision } = this.threadCacheFor(api), running = cache.pending.get(id);
    if (running) return running;
    const job = { quiet: false, done: null };
    job.done = Promise.resolve().then(() => api.thread(id)).then(model => model || null, () => null).then(model => {
      if (cache.pending.get(id) === job) cache.pending.delete(id);
      if (this.threadCache !== cache) return model;
      const before = cache.models.get(id)?.model ?? null;
      cache.models.delete(id); cache.models.set(id, { revision, model });
      if (cache.models.size > THREAD_CACHE_MAX) cache.models.delete(cache.models.keys().next().value);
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
    for (const row of rows) {
      if (ids.size >= limit) break;
      if (row?.kind === "comment" && row.topicKind === "document" && typeof row.topicId === "string" && row.topicId) ids.add(row.topicId);
      else if (row?.reminder?.kind === "document" && row.reminder.commentId && typeof row.reminder.targetId === "string" && row.reminder.targetId) ids.add(row.reminder.targetId);
    }
    const jobs = [...ids].filter(id => cache.models.get(id)?.revision !== revision).map(id => this.fetchThread(api, id));
    if (!jobs.length) return;
    for (const job of jobs) job.quiet = true;
    let timer = null;
    await Promise.race([Promise.all(jobs.map(job => job.done)), new Promise(resolve => { timer = setTimeout(resolve, waitMs); })]);
    clearTimeout(timer);
    for (const job of jobs) job.quiet = false;
  }
  async replyToComment(row, text) {
    const api = this.commentsPluginApi();
    if (!api || typeof api.add !== "function") throw new Error("Enable Orbit Comments to reply.");
    const thread = await api.thread(row.topicId), comment = thread?.comments?.find(item => item.id === row.commentId);
    if (!thread || thread.deleted || !comment || comment.deleted) throw new Error("This comment is no longer available.");
    let revision = null;
    try { revision = this.provider()?.comments?.revision?.("document", row.topicId) || null; } catch { revision = null; }
    let result;
    try {
      result = await api.add({ topicKind: "document", topicId: row.topicId, parentId: row.commentId, text, expectedTopicHeads: [...(revision?.expectedTopicHeads || thread.heads || [])], expectedParentHeads: [...(comment.heads || [])],
        ...(typeof revision?.expectedSourceHash === "string" ? { expectedSourceHash: revision.expectedSourceHash } : {}) });
    }
    catch (error) { throw new Error(t("The reply was not sent. {reason}", { reason: t(String(error?.message || "")) }).trim()); }
    this.markActivity((row.rows || [row]).map(item => item.id), true);
    return result;
  }
  async openCommentThread(actor, row, api, event = null) {
    const comments = this.commentsPluginApi();
    if (typeof comments?.openThread !== "function" && typeof comments?.open !== "function") return this.openActivity(actor, row, api, event);
    let result;
    if (typeof comments.openThread === "function") result = await comments.openThread({ topicId: row.topicId, path: row.path || "", commentId: row.commentId || "" });
    else {
      try { this.app.commands?.executeCommandById?.("orbit-comments:show-sidebar"); } catch {}
      result = await comments.open({ topicId: row.topicId, commentId: row.commentId });
    }
    this.markActivity((row.rows || [row]).map(item => item.id), true);
    return result;
  }
  async resolveCommentThread(row, resolved) {
    const api = this.commentsPluginApi();
    if (typeof api?.resolve !== "function") throw new Error("Enable Orbit Comments to resolve.");
    const thread = await api.thread(row.topicId);
    if (!thread || thread.deleted) throw new Error("This comment is no longer available.");
    let revision = null;
    try { revision = this.provider()?.comments?.revision?.("document", thread.id) || null; } catch { revision = null; }
    await api.resolve(thread.id, resolved, { expectedHeads: [...(thread.heads || [])], expectedTopicHeads: [...(revision?.expectedTopicHeads || thread.heads || [])],
      ...(typeof revision?.expectedSourceHash === "string" ? { expectedSourceHash: revision.expectedSourceHash } : {}) });
    if (resolved) this.markActivity((row.rows || [row]).map(item => item.id), true);
  }
  async openReviewRequest(id) {
    const { api, actor, rows } = await this.snapshot();
    const entry = rows.find(row => row.id === id && row.kind === PROVIDED_KIND && row.category === "review-request");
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
    const span = this.logger?.span("notify.refresh"), startedAt = Date.now();
    const state = this.delivery.state, status = JSON.stringify(this.feed?.status || {}), error = this.lastError;
    let changed = false;
    try {
      const forced = this.forceFeed, runFeed = this.feedPending || this.feed?.status?.actor !== actor, runReleases = this.releasesPending;
      this.forceFeed = false; this.feedPending = false; this.releasesPending = false;
      await this.ensureAccount(actor, api);
      if (runFeed) await this.runFeed(actor, api, forced);
      await this.ingestReleases(actor, api, { force: forced || runReleases });
      await this.ingestNotices(actor, api, { force: forced || runReleases });
      if (this.journalBehind(actor, api)) { try { await api.refresh(); } catch (failure) { this.logger?.warn("notify.journal-refresh-failed", { error: failure?.name || "Error" }); } }
      const snapshot = await this.snapshot({ fresh: forced || runReleases });
      if (snapshot.actor !== actor || snapshot.api !== api) { this.cycles.again(); return; }
      if (snapshot.signature !== this.lastSignature) {
        this.lastSignature = snapshot.signature; this.epoch++; changed = true;
        if (this.snapshotMemo?.api === api) this.snapshotMemo.epoch = this.epoch;
      }
      this.lastError = "";
      await this.delivery.refresh(actor, { reminders: this.reminderRows(snapshot.rows), feedHealthy: this.feed.healthy(actor), analyzed: path => this.analyzed(path), held: path => this.feed.held(actor, path) }, api);
      this.cycled = true; this.lastCycleAt = startedAt;
      this.armSnooze();
      if (this.feed.hasHeld(actor) && this.polling && (this.pollDelay || POLL_INTERVAL_MS) > HELD_RECHECK_MS) { this.pollDelay = HELD_RECHECK_MS; this.schedulePoll(HELD_RECHECK_MS); }
    } finally { span?.end(); }
    const { at: _at, ...now } = this.feed?.status || {}, { at: _before, ...before } = JSON.parse(status);
    if (changed || this.delivery.state !== state || JSON.stringify(now) !== JSON.stringify(before) || error !== this.lastError) this.changed();
  }
  async runFeed(actor, api, force) {
    const release = this.startup && !this.startup.reached("idle") ? await this.startup.gitSlot({ signal: this.lifetime?.signal }).catch(() => null) : null;
    let ran;
    try { ran = await this.feed.run(actor, api, { force }); }
    finally { release?.(); }
    this.bulletinCheck?.();
    if (ran?.more || ran?.retry) { clearTimeout(this.moreTimer); this.moreTimer = setTimeout(() => this.schedule({ feed: true }), ran.more ? MORE_DELAY_MS : FEED_BUSY_RETRY_MS); this.moreTimer?.unref?.(); }
  }
  journalBehind(actor, api) {
    const bucket = this.delivery?.state.actors[actor], asked = (this.journalAsked ||= new Set());
    const behind = (bucket?.inbox || []).filter(row => bucket.receipts[row.id]?.status === "pending" && ["comment", "decision"].includes(row.kind) && !asked.has(row.id)
      && !record(api, row.kind, row.kind === "comment" ? row.commentId : row.decisionId || row.topicId) && !this.gone(api, row.kind, row.kind === "comment" ? row.commentId : row.decisionId || row.topicId, true, row.eventId));
    for (const row of behind) asked.add(row.id);
    return behind.length > 0;
  }
  notifierFor() {
    const host = globalThis.Notification, notifiers = (this.notifiers ||= new Map());
    if (!notifiers.has(host)) notifiers.set(host, createNotifier({ Notification: host, onError: result => { if (this.active) { this.lastError = result.message; this.changed(); } } }));
    return notifiers.get(host);
  }
  permissionState() {
    const host = globalThis.Notification;
    return typeof host === "function" && ["granted", "denied", "default"].includes(host.permission) ? host.permission : "unsupported";
  }
  bannerState() {
    if (!this.delivery) return "unavailable";
    if (!this.delivery.state.enabled) return "off";
    const permission = this.permissionState(), check = this.device.check;
    return permission !== "granted" ? permission : check === "seen" ? "confirmed" : ["pending", "missed"].includes(check) ? check : "untested";
  }
  async permission() {
    const result = await this.notifierFor().requestPermission();
    if (!result.ok) throw new Error(result.message);
    this.lastError = ""; await this.retry();
  }
  async sendTest() {
    if (this.permissionState() === "default") { const granted = await this.notifierFor().requestPermission(); if (!granted.ok) throw new Error(granted.message); }
    const result = this.notifierFor().notify({ title: "Orbit", body: t("This is a test banner from Orbit. If you can read it, banners work on this device."), tag: "orbit-test" });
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
  async retry() {
    if (!this.delivery) throw new Error("Notification receipts are unavailable.");
    const { actor, api, rows } = await this.snapshot(); await this.delivery.retry(actor, this.reminderRows(rows), api); await this.refresh();
  }
  async markAllRead() {
    if (!this.delivery) throw new Error("Notification receipts are unavailable.");
    const { actor, api, rows } = await this.snapshot();
    const unreadIds = this.activityEntries(actor, api, rows).flatMap(entry => entry.rows).filter(row => !row.read).map(row => row.id);
    if (unreadIds.length) this.markActivity(unreadIds, true, actor);
  }
  async snooze(id, milliseconds, expectedActor) {
    if (!this.delivery) throw new Error("Notification receipts are unavailable.");
    const { actor, api, rows } = await this.snapshot();
    if (expectedActor && actor !== expectedActor) throw new Error("Identity changed before snoozing.");
    await this.delivery.snooze(actor, id, milliseconds, this.reminderRows(rows), api);
    this.store(actor).set(`z:${id}`, Date.now() + milliseconds); this.changed(); this.armSnooze();
  }
  feedDetails() {
    const status = this.feed?.status, actor = this.provider()?.getActor?.(), cursor = actor ? this.delivery?.cursor(actor) : null;
    if (!status || !status.at) return t("Not run yet.");
    const time = new Date(status.at).toLocaleString(language()), sha = cursor?.head.slice(0, 7) || "—";
    if (status.state === "unavailable") return t("Unavailable since {time}: {reason} · cursor {sha}", { time, reason: t(status.reason), sha });
    return t("Last run {time} · cursor {sha}", { time, sha });
  }
  analyzed(path) {
    if (!path || inStore(path) || isPersonalTaskPath(path)) return false;
    try { const file = this.app.vault.getAbstractFileByPath(path); return !boardKindOf(path, file && this.app.metadataCache.getFileCache(file)?.frontmatter); }
    catch { return false; }
  }
  syncConfigPath() { try { return teamConfigPath(rootNames(this.app), "sync.json"); } catch { return ""; } }
  maintainerLogins() {
    const memo = this.maintainersMemo;
    if (memo && Date.now() - memo.at < MAINTAINERS_MAX_AGE_MS) return memo.promise;
    const entry = { at: Date.now(), promise: null };
    entry.promise = (async () => {
      try { const config = JSON.parse(await this.app.vault.adapter.read(this.syncConfigPath())); return Array.isArray(config?.maintainers) ? config.maintainers.filter(validLogin) : []; }
      catch { if (this.maintainersMemo === entry) this.maintainersMemo = null; return []; }
    })();
    this.maintainersMemo = entry;
    return entry.promise;
  }
  async resendMentions(path, { notice = true } = {}) {
    const api = this.provider(), actor = api?.getActor();
    if (!actor || !this.current(actor, api)) throw new Error("Enable Orbit Identity, refresh identity and resolve diagnostics first.");
    const file = typeof path === "string" ? this.app.vault.getAbstractFileByPath(path) : null;
    if (!(file instanceof TFile) || file.extension !== "md" || !this.allowed(file.path, api)) throw new Error("Choose a Markdown page that Orbit may read.");
    let verdict = null;
    try { verdict = api.access?.can?.("edit", file.path) || null; } catch { verdict = null; }
    const refusal = require("../../orbit-core/collab/edit-refusal").editRefusal(verdict, { managed: this.accessManaged(api) });
    if (refusal?.pending) throw new Error(refusal.reason === "loading" ? "Access rules are still loading. Wait a moment and try again." : "Enable Orbit Identity, refresh identity and resolve diagnostics first.");
    if (refusal) {
      const members = memberList(api), owners = refusal.owners.map(login => `@${members.find(member => member.id === login)?.label || login}`);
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
    const record = await this.resendComment(api, file, spans, actor);
    if (notice) new Notice(t("This page's mentions go out again as a comment on the page."));
    return { path: file.path, commentId: record?.id || "" };
  }
  async resendComment(api, file, spans, actor) {
    const comments = api.comments, doc = api.workspace?.documents?.get?.(file.path);
    if (typeof comments?.capture !== "function" || typeof comments.add !== "function") throw new Error("Enable Orbit Identity, refresh identity and resolve diagnostics first.");
    if (!doc?.source?.documentHash) throw new Error("Wait until Orbit has read this page, then try again.");
    const anchor = await comments.capture({ path: file.path, expectedHash: doc.source.documentHash, from: 0, to: 0 });
    const logins = [...new Set(spans.filter(span => !span.all && span.login && span.login !== actor).map(span => span.login))];
    const names = spans.some(span => span.all) ? ["@所有人"] : logins.map(login => `@${login}`);
    if (!names.length) throw new Error("This page mentions nobody.");
    return comments.add({ topicKind: "document", text: `${names.join(" ")} ${t("Please read the mentions on this page again.")}`, anchor, expectedHeads: [] });
  }
  allowed(path, api = this.provider()) {
    try {
      if (typeof path !== "string" || !safePath(path) || protectedPath(path) || archivedPath(path, this.app)) return false;
      return api ? Boolean(api?.workspace?.allowedSource?.(path)) : (!inStore(path) && !hiddenPath(path) && !isPersonalTaskPath(path));
    } catch { return false; }
  }
  registerNoticeReferences() {
    if (!this.active) return;
    let references = null;
    try { references = this.app.plugins?.plugins?.["orbit-identity"]?.api?.references || null; } catch { references = null; }
    if (references?.version !== 1 || typeof references.register !== "function") return;
    try { if ((references.declarations?.() || []).some(entry => entry?.kind === NOTICE_REFERENCES.kind)) return; } catch { return; }
    try { this.noticeReferences = references.register({ ...NOTICE_REFERENCES, list: () => this.noticeReferenceRecords() }); } catch { this.noticeReferences = null; }
  }
  noticeReferenceRecords() {
    return (this.noticesMemo?.list || []).map(({ record }) => ({ kind: NOTICE_REFERENCES.kind, id: record.id, category: NOTICE_REFERENCES.category, title: record.title || "", owner: record.by,
      people: (record.to || []).filter(login => login !== "*"), state: "active", written: "person", may: { keep: true, archive: false },
      detail: { step: "none", paths: [...(record.paths || [])], tasks: [...(record.tasks || [])], decisions: [...(record.decisions || [])] } }));
  }
  heldHold(api, kind, id) {
    if (!id || typeof api?.held !== "function") return "";
    try { const entry = api.held(kind, id); return entry ? (entry.hold === "newer" ? "newer" : "held") : ""; } catch { return ""; }
  }
  documentStatesNow() {
    const now = Date.now(), key = String(this.epoch), memo = this.documentStatesMemo;
    if (memo?.key === key && now - memo.at < DOCUMENT_STATES_MS) return memo.states;
    let states = null;
    try { states = documentState().documentStates(this.app, { now }); } catch { states = null; }
    this.documentStatesMemo = { key, at: now, states };
    return states;
  }
  documentStateOf(path) {
    if (typeof path !== "string" || !path) return null;
    try {
      const info = this.documentStatesNow()?.stateOf(path) || null;
      return info && documentState().DOCUMENT_STATE_LOOKS[info.state] ? info : null;
    } catch { return null; }
  }
  gone(api, kind, id, missing, eventId) {
    if (this.heldHold(api, kind, id)) return false;
    try { if (id && typeof api?.hidden === "function" && api.hidden(kind, id)) return true; } catch {}
    if (missing && id) { try { if (api?.isCold?.(kind, id) === true) return false; } catch {} }
    return Boolean(missing && eventId && this.deleted(eventId));
  }
  deleted(eventId) {
    try { return !(typeof eventId === "string" && eventId && recordFile(this.app, "events", eventId)); }
    catch { return true; }
  }
  target(row, api) {
    const page = (path, line = 0) => ({ kind: "page", path, line, title: path ? basename(path) : "", unavailable: !path || !this.allowed(path, api) || !this.app.vault.getAbstractFileByPath(path), state: this.documentStateOf(path) });
    const task = id => { const found = record(api, "task", id), held = found ? "" : this.heldHold(api, "task", id); return { kind: "task", id, title: found?.values?.title || "", path: found?.source?.path || "", unavailable: !found && !held, held }; };
    const decision = id => { const found = record(api, "decision", id), held = found ? "" : this.heldHold(api, "decision", id); return { kind: "decision", id, title: found?.values?.title || "", unavailable: !found && !held, held }; };
    if (row.kind === "notice") return { kind: "none" };
    if (row.kind === "message") { const item = this.noticeOf(row); return { kind: "notice", id: item?.record.id || "", path: row.path, title: item ? item.record.title || plainTitle(item.record.body, 120) : "", unavailable: !item }; }
    if (row.kind === "release") { const record = this.releaseOf(row.path); return { kind: "release", path: row.path, title: record?.title || "", unavailable: !record }; }
    if (row.kind === "agent") return row.paths?.length ? page(row.paths[0]) : row.decisions?.length ? decision(row.decisions[0]) : row.tasks?.length ? task(row.tasks[0]) : { kind: "none" };
    if (row.kind === "assignment" && row.topicKind === "task") return task(row.topicId);
    if (row.kind === "decision") { const found = decision(row.decisionId || row.topicId); return { ...found, gone: this.gone(api, "decision", found.id, found.unavailable, row.eventId) }; }
    if (row.kind === "comment") {
      const comment = record(api, "comment", row.commentId), topic = row.topicKind === "task" ? task(row.topicId) : row.topicKind === "decision" ? decision(row.topicId) : page(this.topicPath(row, api), row.line);
      const gone = comment?.values?.deleted === true || this.gone(api, "comment", row.commentId, !comment, row.eventId) || (row.topicKind === "decision" && this.gone(api, "decision", row.topicId, false, ""));
      return { ...topic, gone };
    }
    return page(row.path, row.line);
  }
  section(path, line) {
    try {
      const file = this.app.vault.getAbstractFileByPath(path), headings = (file && this.app.metadataCache.getFileCache(file)?.headings) || [];
      let found = "";
      for (const heading of headings) { if (heading.position.start.line > line - 1) break; found = heading.heading; }
      const text = plainTitle(found, 60);
      return text.toLocaleLowerCase() === basename(path).toLocaleLowerCase() ? "" : text;
    } catch { return ""; }
  }
  located(path, line) { const section = line > 0 ? this.section(path, line) : ""; return section ? `${basename(path)} › ${section}` : basename(path); }
  trail(task) {
    const path = task.source.path, name = basename(path).toLocaleLowerCase();
    const headings = (Array.isArray(task.source.headings) ? task.source.headings : []).map(item => plainTitle(typeof item === "string" ? item : item?.text || "", 60)).filter(item => item && item.toLocaleLowerCase() !== name);
    return headings.length ? `${basename(path)} › ${headings.at(-1)}` : basename(path);
  }
  review(api, path) { try { const resolved = this.pageTarget ? this.pageTarget(path, api) : path; return resolved ? api?.reviews?.get?.(resolved) || null : null; } catch { return null; } }
  requester(api, review, actor) {
    if (!review) return "";
    const others = (review.reviewers || []).filter(login => login !== actor);
    const voted = review.decisionId ? others.find(login => record(api, "ballot", `${review.decisionId}--${login}`)?.values?.choices?.[0] === "revise") : "";
    return voted || (others.length === 1 ? others[0] : "");
  }
  voteOf(api, decision) {
    try {
      const now = Date.now();
      if (this.ballotCache?.api !== api || now - this.ballotCache.at > BALLOTS_MAX_AGE_MS) this.ballotCache = { api, at: now, byDecision: ballotsByDecision(api?.list?.("ballot") || []) };
      const ballots = this.ballotCache.byDecision.get(decision.id) || [];
      const state = decisionState(decision, ballots, { team: typeof api?.team === "function" ? api.team() : null, now });
      const eligible = decision.values?.eligible || [];
      return { ...state, total: eligible.length ? new Set(eligible).size : memberList(api).length };
    } catch { return null; }
  }
  priority(value, add) { if (Object.hasOwn(PRIORITY, value)) add({ text: t(PRIORITY[value][0]), tone: PRIORITY[value][1] }); }
  taskContext(values, add) {
    if (!values) return;
    if (values.due) add({ text: t("Due {date}", { date: dueText(values.due) }), tone: dueTone(values.due) });
    this.priority(values.priority, add);
  }
  facts(row, activity, api) {
    const facts = { target: null, item: "", note: "", section: "", title: "", sender: "", outcome: "", archived: false, review: null, context: [] }, add = part => facts.context.push(part);
    if (activity) {
      const target = facts.target = this.target(row, api);
      if (target.kind === "none") return facts;
      if (target.kind === "notice") { facts.item = facts.title = target.title; return facts; }
      if (target.kind === "release") {
        const record = this.releaseOf(row.path);
        facts.item = facts.title = record?.title || "";
        if (record?.summary) add({ text: plainTitle(record.summary, 80), fluid: true });
        return facts;
      }
      facts.item = target.kind === "page" && !target.unavailable && ["mention", "comment"].includes(row.kind) ? this.located(target.path, row.line) : target.title;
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
        let name = gone.by;
        try { name = api?.getMembers?.().find(member => member.id === gone.by)?.label || gone.by; } catch { name = gone.by; }
        add({ text: name ? t("Document deleted by {name}", { name }) : t("Document deleted"), tone: "gray" });
      }
      return facts;
    }
    const actor = api?.getActor?.(), task = row.kind === "task" ? record(api, "task", row.targetId) : null, decision = row.kind === "decision" ? record(api, "decision", row.targetId) : null;
    facts.item = CANDIDATES.has(row.category) && task?.source?.path ? this.trail(task) : row.title;
    if (row.kind === "page") {
      const review = facts.review = this.review(api, row.targetId), round = row.round || review?.round || 1;
      facts.sender = row.category === "page-revise" ? this.requester(api, review, actor) : (review?.authors || []).find(login => login !== actor) || "";
      if (round > 1) add({ text: t("Round {n}", { n: round }), round: true });
    }
    if (task && ["assignment", "document-review"].includes(row.category) && task.values?.owner && task.values.owner !== actor) facts.sender = task.values.owner;
    const live = !row.ended && !row.archivedAt, status = task?.values?.status;
    if (live && task && ["assignment", "deadline"].includes(row.category) && Object.hasOwn(TASK_STATUS, status)) add({ text: t(TASK_STATUS[status][0]), tone: TASK_STATUS[status][1], status: true });
    if (task && row.category === "assignment") { if (row.due) add({ text: t("Due {date}", { date: dueText(row.due) }), tone: dueTone(row.due) }); else if (!isAcceptance(row)) add({ text: t("Deadline needs confirmation") }); }
    if (task && ["assignment", "deadline"].includes(row.category)) this.priority(task.values?.priority, add);
    const vote = facts.vote = live && decision ? this.voteOf(api, decision) : null;
    if (vote && Object.hasOwn(VOTE_PHASE, vote.phase)) {
      add({ text: t(VOTE_PHASE[vote.phase][0]), tone: VOTE_PHASE[vote.phase][1], status: true });
      if (vote.phase === "voting") add({ text: t("{count}/{total} voted", { count: vote.tally?.voters || 0, total: vote.total }) });
      if (vote.deadline && ["voting", "ended"].includes(vote.phase)) add({ text: t(vote.phase === "ended" ? "Ended {date}" : "Closes {date}", { date: dueText(vote.deadline) }) });
    } else if (row.category === "vote" && row.due) add({ text: t("Due {date}", { date: dueText(row.due) }) });
    if (decision?.archived) { facts.archived = true; add({ text: t("Archived"), tone: "gray" }); }
    return facts;
  }
  async bannerFacts(row, activity, api) {
    const facts = this.facts(row, activity, api);
    if (activity && row.reason === "assigned-task" && !facts.item) {
      const data = await this.fileTask(row, api);
      if (data) { facts.item = data.title; this.taskContext(data, part => facts.context.push(part)); }
    }
    const context = row.kind === "edit" && facts.section ? [{ text: t("Section {title}", { title: quote(facts.section) }) }, ...facts.context] : facts.context;
    return { item: facts.item, title: facts.title, sender: facts.sender, outcome: facts.outcome, context };
  }
  async fileTask(row, api) {
    if (!row.path || !this.allowed(row.path, api)) return null;
    const file = this.app.vault.getAbstractFileByPath(row.path);
    if (!file || file.extension !== "md") return null;
    try { return parsePersonalTasks(await this.app.vault.cachedRead(file))?.tasks.find(task => task.data.id === row.topicId)?.data || null; } catch { return null; }
  }
  topicPath(row, api) {
    try {
      if (row.topicKind === "task") return record(api, "task", row.topicId)?.source?.path || row.path || "";
      if (row.topicKind === "decision") return "";
      return api?.comments?.location?.(row.topicId)?.path || row.path || "";
    } catch { return row.path || ""; }
  }
  async excerptOf(row, api, cache = null, { todo = false } = {}) {
    if (todo) {
      if (CANDIDATES.has(row.category)) {
        const source = record(api, "task", row.targetId)?.source, text = typeof source?.text === "string" ? excerpts().blockExcerpt(source.text) : null;
        return text?.trim() ? { text, sourcePath: source.path || "" } : null;
      }
      if (row.kind === "sync") {
        const item = (await this.conflicts()).find(entry => entry.id === row.targetId);
        if (!item || !this.allowed(item.path, api)) return null;
        const file = this.app.vault.getAbstractFileByPath(item.path);
        if (!file || file.extension !== "md") return null;
        const text = excerpts().lineExcerpt(await this.fileText(file, cache), { path: item.path, line: Number.isSafeInteger(item.line) ? item.line : undefined, from: item.from, to: item.to, quote: item.quote });
        return text?.trim() ? { text, sourcePath: item.path } : null;
      }
      const comment = row.commentId ? record(api, "comment", row.commentId) : null;
      return comment && !comment.values.deleted && typeof comment.values.text === "string"
        ? { text: comment.values.text, sourcePath: this.topicPath({ topicKind: row.kind === "document" ? "document" : row.kind, topicId: row.targetId, path: row.sourcePath }, api) } : null;
    }
    if (row.kind === "message") { const item = this.noticeOf(row); return item ? { text: item.record.body, sourcePath: "" } : null; }
    if (row.kind === "agent") return row.summary ? { text: row.summary, sourcePath: row.paths?.[0] || "" } : null;
    if (row.kind === "comment") await this.thawed(api, "comment", row.commentId);
    if (row.kind === "decision") await this.thawed(api, "decision", row.decisionId || row.topicId);
    if (["comment", "decision"].includes(row.kind) && this.target(row, api).gone) return null;
    if (row.kind === "comment") {
      const comment = record(api, "comment", row.commentId), values = comment ? comment.values : await this.eventPatch(row, "comment", row.commentId);
      return values && values.deleted !== true && typeof values.text === "string" ? { text: values.text, sourcePath: this.topicPath(row, api) } : null;
    }
    if (row.kind === "decision") {
      const id = row.decisionId || row.topicId, values = record(api, "decision", id)?.values;
      if (values) return typeof values.rationale === "string" && values.rationale.trim() ? { text: values.rationale, sourcePath: "" } : null;
      const patch = await this.eventPatch(row, "decision", id), outcome = patch?.outcome;
      if (!outcome || typeof outcome !== "string") return null;
      const option = outcome === "yes" ? t("Yes") : outcome === "no" ? t("No") : outcome === "other" ? t("Other") : outcome;
      return { text: [t("Outcome: {option}", { option }), typeof patch.rationale === "string" ? patch.rationale : ""].filter(Boolean).join("\n\n"), sourcePath: "" };
    }
    if (!["mention", "edit"].includes(row.kind) || !row.line || !this.allowed(row.path, api)) return null;
    const file = this.app.vault.getAbstractFileByPath(row.path);
    if (!file || file.extension !== "md") return null;
    const memo = (this.excerptMemo ||= new Map()), key = `${row.id}\0${row.path}\0${file.stat?.mtime}:${file.stat?.size}\0${row.base || ""}\0${row.lineKey || ""}`;
    if (!memo.has(key)) {
      memo.set(key, this.lineExcerptOf(row, file, api, cache).catch(() => null));
      if (memo.size > 300) memo.delete(memo.keys().next().value);
    }
    const result = await memo.get(key);
    if (result?.retry) memo.delete(key);
    return result?.value || null;
  }
  async lineExcerptOf(row, file, api, cache) {
    const wrap = value => ({ value });
    const text = await this.fileText(file, cache), target = await this.lineTarget(row, text, api);
    if (!target) return wrap(null);
    if (row.kind === "mention") { const markdown = excerpts().lineExcerpt(text, target); return wrap(markdown?.trim() ? { text: markdown, sourcePath: row.path } : null); }
    const base = await this.baseText(row), result = excerpts().editExcerpt(text, base, target);
    return { value: result?.markdown?.trim() ? { text: result.markdown, removed: result.removed || "", sourcePath: row.path } : null, retry: Boolean(row.base) && base === null && !this.bases?.has(`${row.base}:${row.origin || row.path}`) };
  }
  async lineTarget(row, text, api) {
    const line = row.line > 0 ? row.line - 1 : undefined, endLine = row.endLine > row.line ? row.endLine - 1 : undefined;
    if (row.kind !== "mention") return { path: row.path, line, endLine, lineKey: row.lineKey || "", blockKey: row.blockKey || "" };
    const lines = text.replace(/\r\n?/g, "\n").split("\n"), actor = api?.getActor?.(), members = memberList(api);
    if (row.lineKey || row.blockKey) {
      const target = { path: row.path, line, endLine, lineKey: row.lineKey || "", blockKey: row.blockKey || "" };
      const found = require("../../orbit-collab-core/reveal").resolveTarget(text, target);
      if (found.found === "key") {
        const slice = lines.slice(Math.max(0, found.line), Math.max(found.line, found.endLine) + 1);
        if (!actor || slice.some(item => mentionSpans(item, members).some(span => span.all || span.login === actor))) {
          return { ...target, line: found.line, endLine: found.endLine };
        }
      }
    }
    const index = this.mentionIndex(row, lines, api);
    return index >= 0 ? { path: row.path, line: index } : null;
  }
  baseText(row) {
    const origin = row.origin || row.path;
    if (!row.base || !origin) return Promise.resolve(null);
    const spec = `${row.base}:${origin}`, bases = (this.bases ||= new Map());
    if (!bases.has(spec)) {
      let names = [origin];
      try { const history = this.provider()?.moves?.history?.(origin); if (Array.isArray(history)) names = [...new Set([origin, ...history.map(move => move.from).reverse()])].slice(0, 8); } catch {}
      const specs = names.map(name => `${row.base}:${name}`);
      bases.set(spec, this.readBlobs(specs).then(blobs => {
        for (const item of specs) { const blob = blobs.get(item); if (typeof blob?.text === "string") return blob.text; }
        return null;
      }).catch(() => { bases.delete(spec); return null; }));
      if (bases.size > 200) bases.delete(bases.keys().next().value);
    }
    return bases.get(spec);
  }
  readBlobs(specs) {
    const batch = (this.blobBatch ||= { specs: new Set(), promise: null });
    for (const spec of specs) batch.specs.add(spec);
    return (batch.promise ||= new Promise(resolve => setTimeout(resolve, 0)).then(async () => {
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
      this.reader = git;
      return git;
    })().catch(error => { this.readerPromise = null; throw error; }));
  }
  dropReader() { const git = this.reader; this.reader = null; this.readerPromise = null; try { git?.dispose(); } catch {} }
  async eventPatch(row, entity, entityId) {
    const file = typeof row.eventId === "string" && row.eventId ? recordFile(this.app, "events", row.eventId) : null;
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
  mentionIndex(row, lines, api) {
    const actor = api?.getActor?.();
    const candidates = [row.origin, row.path].filter(Boolean);
    try {
      const history = api?.moves?.history?.(row.path);
      if (Array.isArray(history)) for (let i = history.length - 1; i >= 0; i--) if (history[i]?.from) candidates.push(history[i].from);
    } catch {}
    const seenPaths = [...new Set(candidates)];
    for (let index = 0; index < lines.length; index++) {
      if (!lines[index].includes("@")) continue;
      const key = mentionText(lines[index]);
      for (const path of seenPaths) {
        for (let occurrence = 0; occurrence < 5; occurrence++) {
          if (rowId(actor, "mention", path, key, occurrence) === row.id) return index;
          if (row.round && rowId(actor, "mention", path, key, occurrence, row.round) === row.id) return index;
        }
      }
    }
    const index = row.line - 1;
    return lines[index] && mentionSpans(lines[index], memberList(api)).some(span => span.all || span.login === actor) ? index : -1;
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
  decisionsApi() { const api = this.app.plugins?.plugins?.["orbit-decisions"]?.api; return api?.version === 1 ? api : null; }
  async castVote(actor, api, id, choices) {
    if (!this.current(actor, api)) throw new Error("Identity changed. Refresh before acting on notifications.");
    const decisions = this.decisionsApi();
    if (typeof decisions?.vote !== "function") throw new Error("Update and enable Orbit Decisions to vote here.");
    await decisions.vote(id, choices);
  }
  setDue(actor, api, id, due) { return this.updateTask(actor, api, id, { due }); }
  pickDue(anchor, row, onPick) { require("../../orbit-collab-core/date-picker").openDatePicker(anchor, { value: row.due || "", onPick }); }
  async openInbox() {
    if (!this.active) return;
    let leaf = this.app.workspace.getLeavesOfType(VIEW)[0];
    if (!leaf) { leaf = this.app.workspace.getRightLeaf(false); if (!leaf) throw new Error("The right sidebar is unavailable."); await leaf.setViewState({ type: VIEW, active: true }); }
    await this.app.workspace.revealLeaf(leaf); return leaf.view;
  }
  async request(input) {
    try { return await this.handleRequest(input); }
    catch (error) { throw requestErrors().requestError(error); }
  }
  async handleRequest(input) {
    if (!input || typeof input !== "object" || Array.isArray(input) || typeof input.operation !== "string") throw requestErrors().requestRefusal("Provide a JSON request object with an operation.", "INVALID_ARGUMENT");
    const { NOTIFY_REQUEST_FIELDS } = requestFields();
    const fields = Object.hasOwn(NOTIFY_REQUEST_FIELDS, input.operation) ? NOTIFY_REQUEST_FIELDS[input.operation] : null;
    if (!fields) throw requestErrors().requestRefusal(`Unknown Orbit Notify operation: ${input.operation}`, "UNKNOWN_OPERATION");
    const unknown = Object.keys(input).filter(key => !fields.includes(key));
    if (unknown.length) throw requestErrors().requestRefusal(`Unknown ${input.operation} fields: ${unknown.join(", ")}.`, "INVALID_ARGUMENT");
    if (input.read !== undefined && typeof input.read !== "boolean") throw requestErrors().requestRefusal("read must be true or false.", "INVALID_ARGUMENT");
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
    throw requestErrors().requestRefusal(`Unknown Orbit Notify operation: ${input.operation}`, "UNKNOWN_OPERATION");
  }
  checkIds(ids) {
    if (!Array.isArray(ids) || !ids.length || ids.length > 500 || ids.some(id => typeof id !== "string" || !HASH.test(id))) throw requestErrors().requestRefusal("Invalid notification IDs.", "INVALID_ARGUMENT");
    return [...new Set(ids)];
  }
  async markReadIds(ids, read = true) {
    const list = this.checkIds(ids);
    if (typeof read !== "boolean") throw requestErrors().requestRefusal("read must be true or false.", "INVALID_ARGUMENT");
    const { actor, api, rows: reminders } = await this.snapshot(), activity = this.activityMap(actor, api, reminders);
    const notices = new Map((this.noticeBoard(actor)?.items || []).filter(item => item.row).map(item => [item.row, item]));
    const rows = list.filter(id => (activity.has(id) ? activity.get(id).read !== read : notices.has(id) && notices.get(id).read !== read));
    const todos = list.filter(id => !activity.has(id) && !notices.has(id) && this.todoRead(id, actor) !== read);
    if (rows.length) this.markActivity(rows, read, actor);
    if (todos.length) this.markTodos(todos, read, { actor });
    return { updated: rows.length + todos.length };
  }
  activityMap(actor, api, reminders) { return new Map(this.activityEntries(actor, api, reminders, { record: false }).flatMap(entry => entry.rows).map(row => [row.id, row])); }
  async archiveIds(ids) {
    const list = this.checkIds(ids), { actor, api, rows } = await this.snapshot(), lists = this.todoList(rows, api, actor, Date.now(), { record: false }), activity = this.activityMap(actor, api, rows);
    const open = new Map(lists.open.map(row => [row.id, row])), wanted = list.filter(id => open.has(id)), news = list.filter(id => activity.has(id) && !activity.get(id).read);
    if (wanted.length) this.archiveTodos(wanted, [...open.values()], actor);
    if (news.length) this.markActivity(news, true, actor);
    return { updated: wanted.length + news.length };
  }
  async restoreIds(ids) {
    const list = this.checkIds(ids), { actor, api, rows } = await this.snapshot(), lists = this.todoList(rows, api, actor, Date.now(), { record: false }), activity = this.activityMap(actor, api, rows);
    const archivedById = new Map(lists.archived.filter(row => !row.acknowledged).map(row => [row.id, row]));
    const wanted = list.filter(id => archivedById.has(id)), news = list.filter(id => activity.get(id)?.read === true);
    for (const id of wanted) this.restoreTodo(id, archivedById.get(id), actor);
    if (news.length) this.markActivity(news, false, actor);
    return { updated: wanted.length + news.length };
  }
  menuView() { return this.app.workspace.getLeavesOfType?.(VIEW)?.[0]?.view || null; }
  menuActions(id) { return (this.menuView()?.menus?.get(id) || []).map(({ action, label }) => ({ action, label })); }
  runMenuAction(id, action) {
    const entry = this.menuView()?.menus?.get(id)?.find(item => item.action === action);
    if (!entry) throw requestErrors().requestRefusal("This action is not available for that to-do.", "CONFLICT");
    entry.run(); return { ran: action };
  }
  async reviewRequest(input) { return this.noticeRequest(input, { review: true }); }
  async noticeRequest(input, { review = false } = {}) {
    if (!this.delivery) throw requestErrors().requestRefusal("Notification state is unavailable. Review Orbit Notify before sending a notice.", "NOT_READY");
    const api = this.provider(), actor = api?.getActor();
    if (!actor || !this.current(actor, api)) throw requestErrors().requestRefusal(`No current Orbit identity: enable Orbit Identity with the operator's Git identity and resolve its diagnostics before ${input.operation}.`, "NOT_READY");
    const member = !review && input.agent === undefined && input.with !== undefined;
    if (!review && input.agent === undefined && !member) throw requestErrors().requestRefusal("agent is required: { harness, model } names the agent session that sends the notice.", "INVALID_ARGUMENT");
    if (!review && input.agent !== undefined && !require("../../orbit-core/collab/agent-identity").normalizeAgent(input.agent)) throw requestErrors().requestRefusal(require("../../orbit-core/collab/agent-identity").INVALID_AGENT, "INVALID_ARGUMENT");
    if (typeof input.key === "string" && input.key.startsWith("orbit:")) throw requestErrors().requestRefusal("Keys that start with orbit: belong to Orbit's own notices.", "INVALID_ARGUMENT");
    const summary = typeof input.summary === "string" ? input.summary.replace(/[\x00-\x1f\x7f-\x9f]/g, " ").trim() : "";
    if (review && (!summary || summary.length > 200)) throw requestErrors().requestRefusal("summary must be 1–200 characters.", "INVALID_ARGUMENT");
    const list = (name, max) => {
      const value = input[name] ?? [];
      if (!Array.isArray(value) || value.length > 20 || value.some(item => typeof item !== "string" || !item || item.length > max) || new Set(value).size !== value.length) throw requestErrors().requestRefusal(`${name} must be a list of at most 20 unique, non-empty strings.`, "INVALID_ARGUMENT");
      return [...value];
    };
    const paths = list("paths", 1024), decisions = list("decisions", 256), tasks = list("tasks", 256);
    if (input.key !== undefined && (typeof input.key !== "string" || !/^[A-Za-z0-9._:-]{1,128}$/.test(input.key))) throw requestErrors().requestRefusal("key must be 1–128 characters from A–Z, a–z, 0–9, '.', '_', ':' and '-'.", "INVALID_ARGUMENT");
    if (input.to !== undefined && input.to !== "*" && !Array.isArray(input.to)) throw requestErrors().requestRefusal('to must be "*" for everyone or a list of identities: member logins, agents of members or patterns.', "INVALID_ARGUMENT");
    const to = input.to === undefined ? [actor] : input.to === "*" ? ["*"] : input.to;
    const recipients = identitiesModule().parseIdentities(to);
    if (!recipients) throw requestErrors().requestRefusal(identitiesModule().INVALID_IDENTITY, "INVALID_ARGUMENT");
    const members = new Set(memberList(api).map(member => member.id));
    for (const { login } of recipients) if (login !== "*" && !members.has(login)) throw requestErrors().requestRefusal(`Not a member of the team: ${login}`, "INVALID_ARGUMENT");
    if (review) {
      for (const path of paths) {
        try { const page = this.review(api, path); if (page && page.state !== "approved" && typeof api.reviews?.ensureDecision === "function") await api.reviews.ensureDecision(path); }
        catch {}
      }
    }
    const key = input.key || (review ? `c-${digest(JSON.stringify([paths, decisions, tasks, summary])).slice(0, 32)}` : undefined);
    const body = typeof input.body === "string" && input.body.trim() ? input.body : summary;
    if (review && input.with !== undefined) throw requestErrors().requestRefusal("notify.review names no co-senders; use notify.notice.", "INVALID_ARGUMENT");
    const posted = await this.postNotice({ to, with: input.with, title: input.title, body, paths, tasks, decisions, key, days: input.days, agent: member ? null : input.agent ?? null, byAgent: !member });
    const local = this.noticeRowOf(actor, posted.path, posted.notice, posted.recipients || undefined);
    const addressed = posted.recipients ? { recipients: posted.recipients.map(identity => identitiesModule().identityKey(identity)), ...(posted.senders?.length > 1 ? { senders: posted.senders.map(identity => identitiesModule().identityKey(identity)) } : {}) } : {};
    if (!local) return { notice: posted.notice.id, status: posted.duplicate ? "duplicate" : "posted", ...addressed };
    const ingested = await this.delivery.ingest(actor, { rows: [local] }, api);
    if (ingested.status === "unavailable") throw requestErrors().requestRefusal("Identity changed while recording the notice.", "CONFLICT");
    if (ingested.duplicates || posted.duplicate) return { id: local.id, notice: posted.notice.id, status: "duplicate", ...addressed };
    try { await this.refresh(); } catch {}
    const status = this.delivery.receipt(actor, local.id)?.status;
    return { id: local.id, notice: posted.notice.id, status: ["submitted", "folded", "failed"].includes(status) ? status : this.delivery.state.enabled ? "pending" : "disabled", ...addressed };
  }
  async listRequest() {
    const { actor, api, rows } = await this.snapshot(), receipts = this.delivery?.state.actors[actor]?.receipts || {};
    const strip = ({ title: _title, summary: _summary, reminder: _reminder, rows: _rows, ...row }) => row;
    const status = this.feed?.status || {};
    const stateOf = row => {
      const thread = row.kind === "comment" && row.topicKind === "document" ? this.threadCache?.models.get(row.topicId)?.model : null;
      const info = thread?.document && documentState().DOCUMENT_STATE_LOOKS[thread.document.state] ? thread.document : this.documentStateOf(row.path || row.sourcePath || (row.kind === "page" ? row.targetId : ""));
      return info ? { state: info.state, ...(info.path && info.path !== row.path ? { statePath: info.path } : {}) } : {};
    };
    const activity = [...this.activityMap(actor, api, rows).values()].map(row => {
      const extra = row.reminder ? { targetId: row.reminder.targetId, sourcePath: row.reminder.sourcePath || "", ...(row.reminder.commentId ? { commentId: row.reminder.commentId } : {}) } : {};
      return { ...strip(row), ...extra, ...stateOf(row), section: activitySection(row) };
    });
    return { actor, feed: { state: status.state || "idle", reason: status.reason || "", at: status.at || 0, cursor: this.delivery?.cursor(actor)?.head || "" },
      activity, todo: this.todos(rows).map(row => ({ ...strip(row), ...stateOf(row), section: todoSection(row) || "tasks", delivery: receipts[row.id]?.status || "", read: this.todoRead(row.id), archived: this.archivedAt(row) !== undefined })) };
  }
  unload() { this.unloading = true; return super.unload(); }
  onunload() {
    try { this.noticeReferences?.(); } catch {}
    this.noticeReferences = null;
    void this.logger?.dispose().catch(() => {});
    this.active = false; this.edge?.dispose(); this.cycles?.dispose(); this.lifetime?.abort(); clearTimeout(this.pollTimer); clearTimeout(this.moreTimer); clearTimeout(this.countTimer); clearTimeout(this.snoozeTimer); this.countEl = null; this.stopWatch?.(); this.feed?.dispose(); this.delivery?.dispose();
    for (const notifier of this.notifiers?.values() || []) notifier.dispose();
    this.notifiers = null; this.provided?.dispose(); this.api = undefined; this.bases = null; this.dropStats(); this.dropReader(); this.announce?.cancel();
    void this.account?.store?.dispose?.(); this.account = null;
    this.app.workspace.trigger("orbit-notify:changed");
    require("../../orbit-core/ui/floating").closeOverlays(this);
    releaseKitStyles(this);
  }
};
for (const name of ["invalidateNotices", "notices", "readNotices", "noticeRecipientsOf", "noticeSendersOf", "noticeOf", "noticeRowOf", "noticeOfAgentRow", "noticeRows", "noticeShown", "ingestNotices", "pruneNotices", "postNotice", "ensureFolders", "withdrawNotice", "noticeBoard", "noticeItemOf"]) {
  Object.defineProperty(module.exports.prototype, name, { configurable: true, writable: true, value(...args) { return noticesModule().Notices.prototype[name].apply(this, args); } });
}
for (const name of ["requestIdentity", "identityHash", "agentReadKey", "rememberIdentity", "boardContext", "boardEntries", "boardRequest", "getRequest", "threadOut", "ackRequest", "knownIdentities", "identitiesRequest"]) {
  Object.defineProperty(module.exports.prototype, name, { configurable: true, writable: true, value(...args) { return agentBoardModule().AgentBoard.prototype[name].apply(this, args); } });
}
for (const part of [Lists, Navigation, Releases, Bulletin, Stats]) {
  for (const name of Object.getOwnPropertyNames(part.prototype)) if (name !== "constructor") Object.defineProperty(module.exports.prototype, name, Object.getOwnPropertyDescriptor(part.prototype, name));
}
module.exports.ACCOUNT_RETENTION = ACCOUNT_RETENTION;
