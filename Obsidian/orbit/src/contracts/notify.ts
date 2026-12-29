import {
  collection, command, contract, flag, give, key, list, maybe, moment, one, operation, setting, settingsPart, shape, text, whole, writes,
} from "../kernel/index.ts";
import type { Json, Key, Name, Setting } from "../kernel/index.ts";
import type { Kind } from "./inbox.ts";
import { reportSources } from "./old-records.ts";
import { banners } from "./services.ts";

export const limits = { remembered: 5_000, atOnce: 500, sources: 100, title: 120, line: 500, gatherSeconds: 3, reviewSeconds: 120, threadMinutes: 5 } as const;

// What is told

export const systemBanners = setting({
  id: "notify.system-banners", feature: "notify.system-banners", for: "device", agent: "asks", level: "main", at: "notify/banners", order: 10, normal: "plain", when: { device: "computer" },
  type: one({ off: { zh: "不弹出横幅", en: "No banners" }, plain: { zh: "横幅不显示内容", en: "Banners without the text" }, text: { zh: "横幅显示内容", en: "Banners with the text" } }),
  name: { zh: "系统通知横幅", en: "System banners" }, what: { zh: "控制这台设备收到新通知时是否弹出操作系统横幅，以及横幅中是否显示具体内容。横幅可能在锁屏界面被旁人看到，注重隐私时可选择“不显示内容”或“不弹出”。", en: "Controls whether this device displays OS notification banners and whether banner text is shown. Because banners may appear on a locked screen, choose “Banners without text” or “No banners” for greater privacy." },
  says: { off: { zh: "有新通知时，这台设备{不弹出横幅}。", en: "For a new notification, this device {shows no banner}." }, plain: { zh: "有新通知时，这台设备{弹出横幅，不显示内容}。", en: "For a new notification, this device {shows a banner without the text}." }, text: { zh: "有新通知时，这台设备{弹出横幅，并显示内容}。", en: "For a new notification, this device {shows a banner with the text}." } },
  words: [{ zh: "横幅 弹窗 系统通知 锁屏 预览 隐私 免打扰", en: "banner popup system notification lock screen preview privacy mute" }, { zh: "没有收到横幅 横幅不弹出 锁屏能看到内容", en: "banner not showing no system notification text visible on lock screen" }],
  replaces: [
    ...["team", "personal"].map(edition => ({ key: `${edition}/orbit-notify/setting/enabled`, read: (old: Json) => old === false ? "off" as const : undefined })),
    ...["team", "personal"].map(edition => ({ key: `${edition}/orbit-notify/setting/previews`, read: (old: Json) => old === true ? "text" as const : undefined })),
  ],
});

const oldKind = (kind: string, ...editions: readonly ("team" | "personal")[]) =>
  editions.map(edition => ({ key: `${edition}/orbit-notify/setting/kinds.${kind}`, read: (old: Json) => typeof old === "boolean" ? old : undefined }));
export const mentions = setting({
  id: "notify.mentions", feature: "notify.kind-settings", type: flag(), locks: [true, false], normal: true, for: "person", agent: "may", level: "main", at: "notify/kinds", order: 20, when: { workspace: "team" },
  name: { zh: "提及通知", en: "Mentions" }, what: { zh: "当其他成员在笔记、评论或任务中通过 @ 提及你时发送通知。仅在团队工作空间中生效。", en: "Notifies you when another member mentions you in a note, comment, or task. Applies to team workspaces only." },
  says: { on: { zh: "有人提到我时，{通知我}。", en: "When somebody mentions me, {tell me}." }, off: { zh: "有人提到我时，{不通知我}。", en: "When somebody mentions me, {don't tell me}." } },
  words: [{ zh: "通知 提及 被@ 点名", en: "notification mention named at me" }, { zh: "被 @ 了没有通知", en: "mentioned but not notified" }],
  replaces: oldKind("mention", "team"),
});
export const tasks = setting({
  id: "notify.tasks", feature: "notify.kind-settings", type: flag(), locks: [true, false], normal: true, for: "person", agent: "may", level: "main", at: "notify/kinds", order: 30,
  name: { zh: "任务变化通知", en: "Task updates" }, what: { zh: "当有新任务分配给你，或你负责的任务发生状态、截止日期或内容变化时发送通知。", en: "Notifies you when a task is assigned to you or when one of your tasks changes status, due date, or content." },
  says: { on: { zh: "我的任务有变化时，{通知我}。", en: "When one of my tasks changes, {tell me}." }, off: { zh: "我的任务有变化时，{不通知我}。", en: "When one of my tasks changes, {don't tell me}." } },
  words: [{ zh: "通知 任务 指派 分配 变更", en: "notification task assigned changed" }, { zh: "任务改了没有通知", en: "task changed without notice" }],
  replaces: oldKind("task", "team"),
});
export const comments = setting({
  id: "notify.comments", feature: "notify.kind-settings", type: flag(), locks: [true, false], normal: true, for: "person", agent: "may", level: "main", at: "notify/kinds", order: 40,
  name: { zh: "新评论通知", en: "New comments" }, what: { zh: "当你的笔记、任务或参与的讨论中出现新评论与回复时发送通知。", en: "Notifies you when a new comment or reply is posted on your notes, tasks, or threads you participate in." },
  says: { on: { zh: "有新评论时，{通知我}。", en: "When there is a new comment, {tell me}." }, off: { zh: "有新评论时，{不通知我}。", en: "When there is a new comment, {don't tell me}." } },
  words: [{ zh: "通知 评论 回复 讨论", en: "notification comment reply discussion" }, { zh: "有人评论了我不知道", en: "missed a comment" }],
  replaces: oldKind("comment", "team"),
});
export const reviews = setting({
  id: "notify.reviews", feature: "notify.kind-settings", type: flag(), locks: [true, false], normal: true, for: "person", agent: "may", level: "main", at: "notify/kinds", order: 50,
  name: { zh: "待审阅通知", en: "Review requests" }, what: { zh: "当有人请求你审阅笔记，或某篇笔记到达设定的定期审阅日期时发送通知。", en: "Notifies you when someone requests your review on a note or when a note reaches its scheduled review date." },
  says: { on: { zh: "有笔记等我审阅时，{通知我}。", en: "When a note waits for my review, {tell me}." }, off: { zh: "有笔记等我审阅时，{不通知我}。", en: "When a note waits for my review, {don't tell me}." } },
  words: [{ zh: "通知 审阅 复查 审核", en: "notification review approve recheck" }, { zh: "错过了审阅", en: "missed a review" }],
  replaces: oldKind("review", "team", "personal"),
});
export const decisions = setting({
  id: "notify.decisions", feature: "notify.vote-end", type: flag(), locks: [true, false], normal: true, for: "person", agent: "may", level: "main", at: "notify/kinds", order: 60, when: { workspace: "team" },
  name: { zh: "决策与投票通知", en: "Decisions and votes" }, what: { zh: "当有团队投票等待你参与，或决策需要你作出答复时发送通知。仅在团队工作空间中生效。", en: "Notifies you when a team vote awaits your ballot or a decision requires your response. Applies to team workspaces only." },
  says: { on: { zh: "有决策或投票等我时，{通知我}。", en: "When a decision or a vote waits for me, {tell me}." }, off: { zh: "有决策或投票等我时，{不通知我}。", en: "When a decision or a vote waits for me, {don't tell me}." } },
  words: [{ zh: "通知 决策 投票 表决", en: "notification decision vote ballot" }, { zh: "错过了投票", en: "missed a vote" }],
  replaces: oldKind("decision", "team"),
});
export const edits = setting({
  id: "notify.edits", feature: "notify.kind-settings", type: flag(), locks: [true, false], normal: true, for: "person", agent: "may", level: "main", at: "notify/kinds", order: 70, when: { workspace: "team" },
  name: { zh: "笔记修改通知", en: "Note edits by others" }, what: { zh: "当你撰写或关注的笔记被其他成员修改时发送通知。连续修改会按合并间隔汇总，仅在团队工作空间中生效。", en: "Notifies you when another member edits a note you authored or follow. Rapid consecutive edits are grouped according to the grouping interval." },
  says: { on: { zh: "别人修改了我的笔记时，{通知我}。", en: "When somebody edits one of my notes, {tell me}." }, off: { zh: "别人修改了我的笔记时，{不通知我}。", en: "When somebody edits one of my notes, {don't tell me}." } },
  words: [{ zh: "通知 笔记修改 编辑 变动 关注", en: "notification note edited changed followed" }, { zh: "笔记被改了没有通知", en: "note changed without notice" }],
  replaces: oldKind("edit", "team"),
});
export const agents = setting({
  id: "notify.agents", feature: "notify.kind-settings", type: flag(), locks: [true, false], normal: true, for: "person", agent: "may", level: "main", at: "notify/kinds", order: 80,
  name: { zh: "Agent 状态通知", en: "Agent status alerts" }, what: { zh: "当 Agent 完成请求、提出问题或等待操作批准时发送通知。", en: "Notifies you when an agent completes a request, asks a follow-up question, or waits for your approval." },
  says: { on: { zh: "Agent 做完了或需要我时，{通知我}。", en: "When an agent has finished or needs me, {tell me}." }, off: { zh: "Agent 做完了或需要我时，{不通知我}。", en: "When an agent has finished or needs me, {don't tell me}." } },
  words: [{ zh: "通知 Agent AI 完成 批准 进度", en: "notification agent ai finished approval progress" }, { zh: "Agent 做完了没有通知", en: "agent finished without notice" }],
  replaces: oldKind("agent", "team", "personal"),
});
export type KindSetting = typeof mentions | typeof tasks | typeof comments | typeof reviews | typeof decisions | typeof edits | typeof agents;

interface Telling {
  /** The setting that can silence it; "always" for what no setting silences. */
  readonly team: KindSetting | "always";
  readonly alone: KindSetting | "always";
  /** Whether the title of the entry names an item, or holds what somebody wrote. */
  readonly title: "name" | "words";
  readonly says: Name;
}
/** How each kind of the inbox is told, or that it is not: what is due comes from the calendar once a day, and an update can wait. A new kind of the inbox does not compile before it stands here. */
export const tells = {
  settle: { team: "always", alone: "always", title: "name", says: { zh: "“{title}”有两个版本，等你选定", en: "“{title}” has two versions and waits for your choice" } },
  accept: { team: tasks, alone: agents, title: "name", says: { zh: "{who} 做完了“{title}”，等你验收", en: "{who} finished “{title}” and waits for you to accept it" } },
  review: { team: reviews, alone: reviews, title: "name", says: { zh: "“{title}”等你审阅", en: "“{title}” waits for your review" } },
  revise: { team: reviews, alone: reviews, title: "name", says: { zh: "“{title}”等你修改", en: "“{title}” needs your changes" } },
  decide: { team: decisions, alone: agents, title: "name", says: { zh: "“{title}”等你决定", en: "“{title}” waits for your decision" } },
  mention: { team: mentions, alone: comments, title: "words", says: { zh: "{who} 在“{where}”里提到了你", en: "{who} mentioned you in “{where}”" } },
  answer: { team: comments, alone: comments, title: "words", says: { zh: "{who} 在“{where}”的评论里回复了", en: "{who} replied in a comment on “{where}”" } },
  message: { team: agents, alone: agents, title: "words", says: { zh: "{who} 给你留了言", en: "{who} left you a message" } },
  assigned: { team: tasks, alone: tasks, title: "name", says: { zh: "{who} 把“{title}”交给了你", en: "{who} gave you “{title}”" } },
  due: null,
  update: null,
} as const satisfies Record<Kind, Telling | null>;

export const words = {
  who: { zh: "有人", en: "Somebody" }, where: { zh: "一篇笔记", en: "a note" }, open: { zh: "打开", en: "Open" },
  private: { zh: "有一条私密内容等你处理", en: "Something private waits for you" },
  more: { zh: "{first}，另有 {n} 件事", en: "{first}, and {n} more" },
  reminders: { zh: "今天的提醒", en: "Today’s reminders" },
  refused: { zh: "系统没有显示 Orbit 的横幅。没说出来的事都在收件箱里。", en: "The system showed no banner of Orbit. What it couldn’t say is in the Inbox." },
} as const satisfies Record<string, Name>;

export type MatterKey = Key<"matter">;
/** One thing to tell: an entry of the inbox, the reminders of a day, or a piece of news. */
export interface Matter {
  /** `matter:` and a digest of where it comes from, its entry, its round and, if it was put off, until when. So what is kept of it names nothing. */
  readonly matter: MatterKey;
  /** The gift that it comes from, such as `comment.waiting`. When a gift appears that `here` doesn’t know, all that it has counts as told. */
  readonly source: string;
  readonly kind: Setting<boolean> | "always";
  /** What makes one banner together and is quiet for a while after it: the item or note, and who acted. */
  readonly group: string;
  /** A mention or something given to him always gets a banner of its own. */
  readonly single: boolean;
  readonly agent?: string;
  readonly report?: boolean;
  /** Without an item, a press opens the inbox. */
  readonly item: Key | null;
  readonly title: string;
  readonly says: string;
  /** What somebody wrote, as plain text: in a banner only with "text". */
  readonly words: string | null;
  /** Then a banner says neither title nor sentence, only `words.private`. */
  readonly private: boolean;
  /** Not before this moment. */
  readonly from: string | null;
}
/** What to do with what is new. It decides by its arguments alone. `told`: when a group was last told; `minutes`: how long it is quiet after that; `rest`: when the quiet hours end that run now, else null. */
export interface Pace {
  (fresh: readonly Matter[], told: (group: string) => string | undefined, now: string, chosen: { readonly minutes: number; readonly rest: string | null }): {
    /** One banner for each. */
    readonly banners: readonly (readonly Matter[])[];
    /** Counts as told without a word, because its group has just been told. */
    readonly quiet: readonly Matter[];
    /** When to ask again about the rest. */
    readonly next: string | null;
  };
}

// What this device remembers

export const told = collection({
  id: "notify.told", feature: "notify.receipts", name: { zh: "已经通知过的事", en: "What has been told" }, place: "device", most: limits.remembered,
  key: { matter: key("matter") }, fields: { group: text(40), inboxItem: maybe(text(40)), at: maybe(moment()) },
});
/** One record. While it is missing, this device has never told anything: everything that waits then counts as told. `sources` are the gifts it knows, also those that have nothing. */
export const here = collection({
  id: "notify.here", feature: "notify.initial-baseline", name: { zh: "这台设备上的通知", en: "Notifications on this device" }, place: "device",
  key: { here: key("here") },
  fields: { sources: maybe(list(text(100), limits.sources)), test: maybe(one(["sent", "seen", "missed"])), refused: maybe(moment()), receipts: maybe(flag()) },
});
export const thisDevice = "here:notify" satisfies Key<"here">;

const matter = key("matter", { zh: "哪一件事的编号", en: "The key of the matter" });
export const rememberTold = operation({
  id: "notify.keep-told", feature: "notify.receipts", does: "write", silent: true, agent: "never",
  name: { zh: "记住通知过什么", en: "Remember what was told" },
  what: { zh: "在这台设备上记住哪些事已经通知过。先记住再弹出横幅；系统没有接收时，再把它们去掉。", en: "Remembers on this device what has been told. It is noted before the banner is shown, and taken back if the system refuses it." },
  input: shape({
    told: list(shape({ matter, group: text(40), inboxItem: maybe(text(40)), quiet: maybe(flag()) }), limits.remembered),
    test: maybe(one(["seen", "sent"])),
    sources: maybe(list(text(100), limits.sources, { zh: "第一次见到的来源", en: "Sources that are seen for the first time" })), refused: maybe(flag({ zh: "系统没有接收；横幅恢复后写 false", en: "The system refused it; false once a banner works again" })),
    receipts: maybe(flag()),
  }),
  writes: [writes(told, { create: true, fields: ["group", "inboxItem", "at"] }), writes(here, { create: true, fields: ["sources", "refused", "test", "receipts"] })],
});

export const withdrawTold = operation({
  id: "notify.withdraw-told", feature: "notify.receipts", does: "write", silent: true, agent: "never",
  name: { zh: "撤回没能发出的通知记录", en: "Withdraw receipts for a refused banner" },
  what: { zh: "系统拒绝横幅时，让其中的事能在下次重新通知。", en: "When the system refuses a banner, make those matters eligible for another try." },
  input: shape({ back: list(matter, limits.atOnce) }),
  writes: [writes(told, { delete: true })],
});

// Whether banners work here

export const states = {
  seen: { zh: "你确认过，这台设备能显示横幅。", en: "You confirmed that banners appear on this device." },
  untried: { zh: "还没有在这台设备上试过横幅。", en: "Banners haven’t been tried on this device yet." },
  sent: { zh: "测试横幅已发出，你看到了吗？", en: "A test banner was sent. Did you see it?" },
  missed: { zh: "你没有看到测试横幅。", en: "You didn’t see the test banner." },
  undecided: { zh: "系统还没有询问是否允许 Obsidian 发送通知。", en: "The system hasn’t asked yet whether Obsidian may send notifications." },
  blocked: { zh: "系统不允许 Obsidian 发送通知。", en: "The system doesn’t let Obsidian send notifications." },
  refused: { zh: "系统没有接收上一条横幅。", en: "The system refused the last banner." },
  none: banners.missing,
} as const satisfies Record<string, Name>;
export const steps = {
  mac: { zh: "打开“系统设置 → 通知 → Obsidian”，开启“允许通知”，样式选“横幅”，并检查专注模式。", en: "Open System Settings → Notifications → Obsidian, turn on Allow notifications and choose Banners. Check Focus as well." },
  windows: { zh: "打开“设置 → 系统 → 通知”，为 Obsidian 开启通知，并检查“请勿打扰”。", en: "Open Settings → System → Notifications and enable Obsidian. Check Do not disturb as well." },
  linux: { zh: "在系统的通知设置中允许 Obsidian，并检查免打扰模式。", en: "Allow Obsidian in system notification settings and check Do not disturb." },
} as const satisfies Record<string, Name>;

export const checkBanners = operation({
  id: "notify.check", feature: "notify.banner-test", does: "read", agent: "may",
  name: { zh: "检查系统横幅", en: "Check the banners of the system" },
  what: { zh: "说明这台设备能不能弹出横幅；不能时说明原因和办法。", en: "Says whether this device can show banners, and if not, why and what helps." },
  input: shape({}),
  output: shape({ state: one(states), says: text(500), helps: maybe(text(500)), inbox: flag({ zh: "收件箱已开启；关闭时只有当天的提醒会通知", en: "The Inbox is on; without it only the reminders of the day are told" }) }),
  example: { input: {} },
});
export const testBanner = operation({
  id: "notify.send-test", feature: "notify.banner-test", does: "reach", agent: "never", uses: [banners], when: { device: "computer" },
  name: { zh: "发送测试横幅", en: "Send a test banner" },
  what: { zh: "弹出一条测试横幅；系统还没有允许时先请求允许。成功后，之前没能弹出的事会再通知一次。", en: "Shows a test banner, and asks the system for permission first if it hasn’t been given. Once it works, what couldn’t be shown before is told again." },
  input: shape({}), output: shape({ state: one(states) }),
  says: (_, language) => language === "zh" ? "发送测试横幅" : "Send a test banner",
});
export const confirmTest = operation({
  id: "notify.confirm-test", feature: "notify.banner-test", does: "write", silent: true, agent: "never",
  name: { zh: "说明是否看到测试横幅", en: "Say whether the test banner appeared" },
  what: { zh: "系统不会告诉 Orbit 横幅是否真的显示了，只有本人知道。", en: "The system doesn’t tell Orbit whether a banner really appeared. Only the person knows." },
  input: shape({ seen: flag({ zh: "看到了吗", en: "Whether it was seen" }) }),
  writes: [writes(here, { create: true, fields: ["test"] })],
});
export const openSystemSettings = operation({
  id: "notify.open-system-settings", feature: "notify.enable-native", does: "reach", agent: "never", uses: [banners],
  name: { zh: "打开系统的通知设置", en: "Open the notification settings of the system" },
  what: { zh: "打开系统设置中允许 Obsidian 发送通知的那一页。", en: "Opens the page of the system’s settings where Obsidian is allowed to send notifications." },
  input: shape({}), says: (_, language) => language === "zh" ? "打开系统的通知设置" : "Open the notification settings of the system",
});
export const mobileBanners = settingsPart({ id: "notify.mobile-banners", feature: "notify.system-banners", name: { zh: "系统横幅", en: "System banners" }, icon: "bell", at: "notify/banners", order: 10, when: { device: "phone" } });
export const checkLine = settingsPart({ id: "notify.test", feature: "notify.banner-test", name: { zh: "试一试横幅", en: "Try a banner" }, icon: "bell-ring", at: "notify/banners", order: 20, when: { device: "computer" } });

// How often

export const groupMinutes = setting({
  id: "notify.group-minutes", feature: "notify.folding", type: whole(5, 240), normal: 30, for: "person", agent: "may", level: "advanced", at: "notify/tuning", order: 10, when: { workspace: "team" },
  name: { zh: "同类通知合并间隔", en: "Group repeated notifications" }, what: { zh: "将同一成员在设定时间窗口内（5 至 240 分钟）对同一篇笔记的连续修改合并为一条通知，避免高频编辑产生过多提醒。", en: "Combines repeated edits by the same member on one note within this time window (5 to 240 minutes) into a single notification." },
  says: { some: { zh: "同一篇笔记在 {<n> 分钟}内的多次修改，只通知我一次。", en: "Several edits of one note within {<n> minutes} make one notification." } },
  words: [{ zh: "合并 折叠 防打扰 连续通知 刷屏", en: "group fold coalesce minutes spam repeated alerts" }, { zh: "别人改一次弹十条通知", en: "getting too many notifications for rapid edits" }],
  replaces: [
    { key: "team/orbit-notify/setting/foldMinutes", read: old => typeof old === "number" ? Math.min(240, Math.max(5, Math.round(old))) : undefined },
    { key: "personal/orbit-notify/setting/foldMinutes", read: old => typeof old === "number" ? Math.min(240, Math.max(5, Math.round(old))) : undefined },
  ],
});

export const quietHours = setting({
  id: "notify.quiet-hours", feature: "notify.quiet-hours", for: "person", agent: "may", level: "advanced", at: "notify/tuning", order: 20, normal: "none",
  type: one({ none: { zh: "不设", en: "None" }, night: { zh: "晚上 10 点到早上 8 点", en: "From 10 pm to 8 am" }, free: { zh: "晚上 7 点到早上 9 点和周末", en: "From 7 pm to 9 am and on weekends" } }),
  name: { zh: "免打扰时段", en: "Quiet hours" }, what: { zh: "在设定时段内暂停弹出系统通知横幅，时段结束后汇总为一条提示发出。收件箱仍会照常记录所有条目。", en: "Pauses system notification banners during these hours and delivers a single summary banner afterward. All items still arrive in the Inbox as usual." },
  says: { none: { zh: "有事随时告诉我，{不设免打扰时段}。", en: "Tell me at any time, {without quiet hours}." }, night: { zh: "{晚上 10 点到早上 8 点}不打扰我。", en: "Don’t disturb me {from 10 pm to 8 am}." }, free: { zh: "{晚上 7 点到早上 9 点和周末}不打扰我。", en: "Don’t disturb me {from 7 pm to 9 am and on weekends}." } },
  words: [{ zh: "免打扰 勿扰 静音 夜间 周末 下班", en: "do not disturb quiet mute night weekend after work" }, { zh: "晚上别弹通知", en: "no notifications at night" }],
});

export const notifyModule = contract({
  id: "notify", name: { zh: "通知", en: "Notifications" }, what: { zh: "你不在看 Obsidian 时，把等你处理的事用系统横幅告诉你；每件事只说一次。", en: "Tells you with a banner of the system what waits for you while you aren’t looking at Obsidian, and each thing only once." },
  /** Nobody opens notify, so only its alarms start it. */
  alarms: true, uses: [banners],
  collections: [here, told],
  operations: { checkBanners, confirmTest, rememberTold, openSystemSettings, testBanner, withdrawTold },
  settings: [agents, comments, decisions, edits, groupMinutes, mentions, quietHours, reviews, systemBanners, tasks],
  gives: [mobileBanners, give(reportSources, { id: "notify.personal-reports", feature: "notify.personal-device-migration", data: {} }), command(testBanner, { icon: "bell-ring", replaces: [
    "team/orbit-notify/command/send-test-banner", "personal/orbit-notify/command/send-test-banner", "team/orbit-notify/command/request-permission", "team/orbit-notify/command/retry-banners",
  ] }), checkLine],
  skill: {
    zh: "使用者没有收到横幅时，用 notify.check 查明原因，再把解决办法告诉对方。不要代为发送测试横幅。通知不会启动 Agent；要让对方知道一件事，请使用评论、消息或任务，它会进入收件箱，再由 Orbit 通知对方。",
    en: "If a banner is missing, use notify.check and explain what can help. Only the person can send a test. A notification never starts an agent. To let somebody know something, write a comment, a message, or a task; it goes to their Inbox and Orbit notifies them.",
  },
});
