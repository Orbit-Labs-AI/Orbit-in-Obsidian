import {
  collection, command, contract, digest, either, flag, give, key, list, maybe, moment, one, operation, orNull, point, shape, signal, text, view, way, whole, writes,
} from "../kernel/index.ts";
import type { By, Eye, Key, Name, Of, Open, Rec, Revision, Stay } from "../kernel/index.ts";
import type { Act, Step } from "./detail.ts";
import type { ComposerOptions } from "./editor.ts";
import { eraseCopies } from "./erase.ts";
import { deviceTakers, oldDevice, oldVersion, taken } from "./transfer.ts";

export const kinds = {
  settle: { zh: "需要你选定的", en: "To settle" },
  accept: { zh: "等你验收", en: "To accept" },
  review: { zh: "等你审阅", en: "To review" },
  revise: { zh: "等你修改", en: "To revise" },
  decide: { zh: "等你决定", en: "To decide" },
  mention: { zh: "提到了你", en: "Mentions" },
  answer: { zh: "等你回复", en: "To answer" },
  message: { zh: "给你的消息", en: "Messages" },
  assigned: { zh: "交给你的", en: "Given to you" },
  due: { zh: "快到期的", en: "Due soon" },
  update: { zh: "可以更新", en: "Updates" },
} as const satisfies Record<string, Name>;
export type Kind = keyof typeof kinds;

export const boardPanels = {
  task: ["accept", "assigned", "due"],
  decision: ["decide"],
  review: ["review", "revise"],
  mentions: ["mention"],
  discussions: ["answer"],
  notices: ["message"],
} as const satisfies Record<string, readonly Kind[]>;
export type BoardPanel = keyof typeof boardPanels;
export interface PanelCount {
  readonly waiting: number;
  readonly unread: number;
}
export type BoardPanelCounts = Record<BoardPanel, PanelCount>;

const panelByKind = new Map<Kind, BoardPanel>(
  (Object.entries(boardPanels) as [BoardPanel, readonly Kind[]][]).flatMap(([panel, all]) => all.map(one => [one, panel] as const)),
);

export function countForBoard(entries: readonly { readonly kind: Kind; readonly read?: boolean }[]): BoardPanelCounts {
  const counts: Record<BoardPanel, { waiting: number; unread: number }> = {
    task: { waiting: 0, unread: 0 },
    decision: { waiting: 0, unread: 0 },
    review: { waiting: 0, unread: 0 },
    mentions: { waiting: 0, unread: 0 },
    discussions: { waiting: 0, unread: 0 },
    notices: { waiting: 0, unread: 0 },
  };
  for (const one of entries) {
    const panel = panelByKind.get(one.kind);
    if (!panel) continue;
    counts[panel].waiting += 1;
    if (!one.read) counts[panel].unread += 1;
  }
  return counts;
}

export const limits = { entry: 400, round: 400, title: 300, line: 400, page: 100, most: 10_000, atOnce: 500, laterDays: 30 } as const;

const entryKey = text(limits.entry, { zh: "哪一条，来自 inbox.list", en: "Which entry, from inbox.list" });
const round = text(limits.round, { zh: "这一条的哪一轮，来自 inbox.list；有新的回复或再次提交就是新的一轮", en: "Which round of it, from inbox.list; a new reply or another submission begins a new one" });
const kind = one(Object.fromEntries(Object.entries(kinds).map(([id, { zh, en }]) => [id, { zh, en }])) as Record<Kind, Name>);

export const mentionFailure = signal<{ entry: string; round: string; why: Name }>({
  id: "mention.failed", feature: "mention.convert", name: { zh: "未能处理提及", en: "Could not act on a mention" },
});


export const holds = {
  newer: { zh: "需要更新 Orbit 才能读取", en: "Update Orbit to read this item" },
  pending: { zh: "仍在同步中", en: "Still syncing" },
  damaged: { zh: "暂时无法读取", en: "Could not be read" },
  conflict: { zh: "有两个版本等待选择", en: "Two versions wait for a choice" },
} as const satisfies Record<string, Name>;
export type Hold = keyof typeof holds;

const soloHoldLines: Record<Hold, Name> = {
  newer: { zh: "此本地记录由较新版本写入，暂时无法读取，原样保留。", en: "This local item was written by a newer build and cannot be read yet; it is kept intact." },
  pending: { zh: "此本地记录仍在同步中，完整内容到达前先保留占位。", en: "This local item is still syncing and stays held until its full data arrives." },
  damaged: { zh: "此本地记录暂时无法读取，原样保留以避免误结清。", en: "This local item could not be read right now and stays held so it is not lost." },
  conflict: { zh: "此本地记录存在两个版本等待选择，原样保留。", en: "This local item has two versions waiting for your choice." },
};

const teamHoldLines: Record<Hold, Name> = {
  newer: { zh: "当前版本无法读取此记录，请更新 Orbit 后查看；条目保持占位不结清。", en: "This build cannot read this record; update Orbit to view it. Kept held without closing." },
  pending: { zh: "这条记录的前序修改尚未同步到这台设备，完整到达前保持占位。", en: "Earlier changes for this record have not arrived yet; kept held until sync completes." },
  damaged: { zh: "这条记录暂时损坏或无法解析，已保留占位不会静默消失。", en: "This record is damaged or unreadable and stays held instead of silently vanishing." },
  conflict: { zh: "这条记录有并存版本或冲突修改，需要选择保留哪一版。", en: "This record has competing versions that wait for a choice." },
};

export function classifyHold(open: readonly Open[]): Hold | null {
  if (!open.length) return null;
  if (open.some(one => one.is === "unreadable")) return "damaged";
  if (open.some(one => one.is === "incomplete")) return "pending";
  if (open.some(one => one.is === "other-value" || one.is === "in-question" || one.is === "deleted-unseen" || one.is === "too-many")) return "conflict";
  return null;
}

export const holdLine = (hold: Hold, alone: boolean): Name => (alone ? soloHoldLines : teamHoldLines)[hold] ?? holds[hold];

export const settledReasons = {
  done: { zh: "已完成", en: "Completed" },
  resolved: { zh: "已解决", en: "Resolved" },
  voted: { zh: "已投票", en: "Voted" },
  removed: { zh: "已移除", en: "Removed" },
} as const satisfies Record<string, Name>;
export type SettledReason = keyof typeof settledReasons;

const fromWhom = shape({ person: text(80), agent: orNull(text(80)), model: maybe(orNull(text(80))) });
const reportLinks = shape({ paths: list(text(1_024), 20), tasks: list(text<Key>(256), 20) });
const found = {
  broadcast: maybe(flag()),
  passage: maybe(text(4_000)),
  entry: entryKey, round, kind,
  item: text<Key>(400, { zh: "它是哪个条目", en: "The item that it is about" }),
  title: text(limits.title), line: orNull(text(limits.line, { zh: "其中的一句话", en: "One line of what it says" })), where: orNull(text(limits.title, { zh: "在哪篇笔记或哪个条目里", en: "The note or item in which it stands" })),
  since: orNull(moment({ zh: "从什么时候开始等", en: "Since when it has waited" })), due: orNull(text(10, { zh: "截止日期", en: "The due date" })),
  from: orNull(fromWhom, { zh: "谁在等；个人空间里只写 Agent", en: "Who waits; alone only an agent is named" }),
  revision: orNull(text<Revision>(1_600)),
  private: flag({ zh: "只有本人能看到", en: "Only the person can see it" }),
  hold: maybe(orNull(one(holds, { zh: "暂不可读时的占位原因", en: "Why an unavailable item is held as a placeholder" }))),
  links: maybe(reportLinks),
};
const foundEntry = shape(found);
export type Found = Of<typeof foundEntry>;
const listed = shape({
  ...found, source: text(100, { zh: "由谁给出", en: "What gave it" }), read: flag({ zh: "调用者已读", en: "The caller has read it" }),
  until: orNull(moment({ zh: "稍后提醒到什么时候", en: "Snooze until then" })),
});
export type Listed = Of<typeof listed>;

export const countWaitingEntries = (entries: readonly Listed[]): number => entries.length;

export interface DeadlineChange {
  readonly value: string;
  readonly today?: string;
  readonly clearable?: boolean;
  readonly set: (due: string) => PromiseLike<unknown>;
}

export interface MarkTarget { readonly entry: string; readonly round: string }
export interface Markable extends MarkTarget { readonly private: boolean }

/** All that waits now, one matter once. `next`: when the clock alone will change it, such as a day that begins. */
export interface Waiting { readonly entries: readonly Found[]; readonly next?: string | null }
export interface WaitingSource {
  read(look: Eye): Waiting | Promise<Waiting>;
  resolve?(look: Eye, wanted: readonly MarkTarget[]): readonly Markable[] | Promise<readonly Markable[]>;
  opens?(one: Listed, beside?: boolean): Act;
  steps?(one: Listed, stay: Stay): readonly Step[];
  reply?(one: Listed, stay: Stay): Pick<ComposerOptions, "draft" | "send">;
  deadline?(one: Listed, stay: Stay): DeadlineChange | null;
}
export const waiting = point<Record<never, never>, WaitingSource>({ id: "inbox.waiting", feature: "inbox.open", name: { zh: "等人处理的事", en: "What waits for a person" } });
export const progress = point<Record<never, never>, WaitingSource>({ id: "inbox.progress", feature: "inbox.progress", name: { zh: "进度动态", en: "Work progress" } });

export const markOf = (person: string, agent: string | null, entry: string, alone = false, personal = false): Key<"mark"> =>
  `mark:${digest(JSON.stringify(personal ? [alone ? "" : person, agent, entry, "private"] : [alone ? "" : person, agent, entry]))}`;

const readMark = shape({ round: text(limits.round), on: flag() });
const awayMark = shape({ round: text(limits.round), away: flag(), until: orNull(moment()) });
export const marks = collection({
  id: "inbox.marks", feature: "inbox.account-marks", name: { zh: "收件箱的标记", en: "Marks of the inbox" },
  key: { mark: key("mark") },
  fields: {
    person: text(80),
    round: maybe(text(limits.round)), read: maybe(flag()), away: maybe(flag()), until: maybe(moment()),
    readMark: maybe(readMark), awayMark: maybe(awayMark),
  },
  quiet: ["person", "round", "read", "away", "until", "readMark", "awayMark"],
  replaces: ["team/orbit-notify/record/<config>/plugins/orbit-notify/delivery/<device>/state.json", "personal/orbit-notify/record/<config>/plugins/orbit-notify/delivery/<device>/state.json"],
});
export type MarkRecord = Rec<typeof marks>;
export type MarkState = { readonly read: boolean; readonly away: boolean; readonly until: string | null };

const readValue = (record: MarkRecord | undefined, round: string): boolean | undefined =>
  record?.readMark ? (record.readMark.round === round ? record.readMark.on : undefined)
    : record && record.round === round && record.read !== null ? record.read : undefined;

const awayValue = (record: MarkRecord | undefined, round: string): { readonly away: boolean; readonly until: string | null } | undefined =>
  record?.awayMark ? (record.awayMark.round === round ? { away: record.awayMark.away, until: record.awayMark.until } : undefined)
    : record && record.round === round && (record.away !== null || record.until !== null) ? { away: Boolean(record.away), until: record.until ?? null } : undefined;

export function readMarkState(
  look: Pick<Eye, "get">,
  entry: string,
  round: string,
  by: By,
  alone: boolean,
  personal = false,
  previouslyRead = false,
): MarkState {
  const get = (agent: string | null, asAlone: boolean) => {
    const found = look.get(marks, markOf(by.person, agent, entry, asAlone, personal));
    return found && (!personal || found.$.private) ? found : undefined;
  };
  const personNow = get(null, alone);
  const personOld = alone && !personal && by.person ? get(null, false) : undefined;
  const state = awayValue(personNow, round) ?? awayValue(personOld, round) ?? { away: false, until: null };
  const ownNow = by.agent ? get(by.agent.id, alone) : personNow;
  const ownOld = by.agent ? (alone && !personal && by.person ? get(by.agent.id, false) : undefined) : personOld;
  const read = readValue(ownNow, round) ?? readValue(ownOld, round) ?? previouslyRead;
  return { read, away: state.away, until: state.until };
}

export const clock = collection({
  id: "inbox.clock", feature: "inbox.snooze", name: { zh: "收件箱的时钟", en: "Clock of the inbox" }, place: "device",
  key: { clock: key("clock") }, fields: { rang: maybe(moment()) },
});

export const SNAPSHOT_VERSION = 1;
const snapshotCounts = shape({ waiting: whole(0, 10_000_000), unread: whole(0, 10_000_000), away: whole(0, 10_000_000) });
const listKinds = {
  waiting: { zh: "正在等的", en: "What waits now" },
  progress: { zh: "动态进度", en: "Work progress" },
  away: { zh: "已收起和稍后提醒", en: "Put away or snoozed" },
} as const;
const listOf = one(listKinds);
const settledEntry = shape({
  entry: entryKey, round, kind,
  item: text<Key>(400),
  title: text(limits.title),
  where: orNull(text(limits.title)),
  reason: one(settledReasons),
  at: moment(),
});
export type SettledEntry = Of<typeof settledEntry>;

export const reports = collection({
  id: "inbox.reports", feature: "inbox.agent-report", name: { zh: "Agent 完成报告", en: "Agent completion reports" }, place: "device",
  key: { report: key("report") },
  fields: {
    summary: text(200),
    paths: list(text(1_024), 20),
    tasks: list(text<Key>(256), 20),
    at: maybe(moment()),
    person: text(80),
    agent: maybe(text(80)),
    model: maybe(text(80)),
  },
});

export const reportWork = operation({
  id: "inbox.report", feature: "inbox.agent-report", does: "write", agent: "may",
  name: { zh: "提交本地汇总报告", en: "Post a local agent completion report" },
  what: { zh: "向这台设备的收件箱提交去重的 Agent 完成汇总，附带关联笔记和任务链接，不需要团队名单。", en: "Posts a deduplicated local completion summary with linked notes and tasks to the inbox without requiring a team roster." },
  input: shape({
    summary: text(200, { zh: "本次完成工作的摘要", en: "Short summary of what was finished" }),
    paths: maybe(list(text(1_024), 20, { zh: "相关笔记路径", en: "Related note paths" })),
    tasks: maybe(list(text<Key>(256), 20, { zh: "相关任务编号", en: "Related task keys" })),
    key: maybe(text(200, { zh: "可选去重键", en: "Optional deduplication key" })),
  }),
  output: shape({
    report: key("report"),
    status: one({ created: { zh: "已记录", en: "Created" }, duplicate: { zh: "已去重", en: "Duplicate" } }),
  }),
  writes: [writes(reports, { create: true, fields: ["summary", "paths", "tasks", "at", "person", "agent", "model"] })],
  refuses: { empty: { zh: "请写明汇总内容", en: "Write a summary for the report" } },
  example: { input: { summary: "Updated harbour fee table", paths: ["Harbour guide.md"] } },
});

export const snapshots = collection({
  id: "inbox.snapshots", feature: "inbox.cached-view", name: { zh: "收件箱的缓存视图", en: "Cached inbox view" }, place: "device",
  key: { snapshot: key("snapshot") },
  fields: {
    version: whole(1, 1000),
    person: text(80),
    workspace: one({ solo: { zh: "个人", en: "Personal" }, team: { zh: "团队", en: "Team" } }),
    savedAt: maybe(moment()),
    entries: list(listed, limits.page),
    all: whole(0, 10_000_000),
    counts: snapshotCounts,
    settled: maybe(list(settledEntry, limits.page)),
  },
});
export const snapshotOf = (workspace: "solo" | "team", person: string, of: "waiting" | "progress" | "away"): Key<"snapshot"> =>
  `snapshot:${digest(JSON.stringify([SNAPSHOT_VERSION, workspace, workspace === "solo" ? "" : person, of]))}`;

export const saveSnapshot = operation({
  id: "inbox.save-snapshot", feature: "inbox.cached-view", does: "write", silent: true, agent: "may",
  name: { zh: "保存收件箱缓存", en: "Save cached inbox view" },
  what: { zh: "在这台设备上保存最近一次读取的收件箱列表，以便下次打开时立即显示。", en: "Keeps the last inbox list on this device so reopening shows it immediately while fresh data loads." },
  input: shape({
    of: listOf,
    entries: list(listed, limits.page),
    all: whole(0, 10_000_000),
    counts: snapshotCounts,
    settled: maybe(list(settledEntry, limits.page)),
  }),
  writes: [writes(snapshots, { create: true, fields: ["version", "person", "workspace", "savedAt", "entries", "all", "counts", "settled"] })],
});

export const scrubSnapshots = operation({
  id: "inbox.scrub-snapshots",
  feature: "inbox.cached-view",
  does: "write",
  silent: true,
  agent: "never",
  name: { zh: "清理已抹除记录的收件箱缓存", en: "Remove erased records from cached inbox views" },
  what: { zh: "由 Orbit 在彻底抹除记录时清理这台设备上缓存的收件箱条目，并保持计数与总数一致。", en: "Removes erased records from cached inbox views on this device and keeps counts and totals consistent." },
  input: shape({ snapshots: list(key("snapshot"), 10_000), targets: list(shape({ in: text(160), id: text(200) }), 500) }),
  output: shape({ scrubbed: whole(0, 10_000) }),
  writes: [writes(snapshots, { delete: true, fields: ["entries", "settled", "all", "counts"] })],
  refuses: { "not-allowed": { zh: "只有 Orbit 程序本身可以清理收件箱缓存。", en: "Only Orbit itself cleans cached inbox views." } },
});

export const scrubReports = operation({
  id: "inbox.scrub-reports",
  feature: "inbox.agent-report",
  does: "write",
  silent: true,
  agent: "never",
  name: { zh: "清理已抹除记录的完成报告", en: "Remove erased records from completion reports" },
  what: { zh: "由 Orbit 在彻底抹除记录时移除这台设备上引用已抹除条目的 Agent 完成报告。", en: "Removes local agent completion reports that reference permanently erased records." },
  input: shape({ reports: list(key("report"), 10_000), targets: list(shape({ in: text(160), id: text(200) }), 500) }),
  output: shape({ scrubbed: whole(0, 10_000) }),
  writes: [writes(reports, { delete: true })],
  refuses: { "not-allowed": { zh: "只有 Orbit 程序本身可以清理完成报告。", en: "Only Orbit itself removes completion reports." } },
});

export const ring = operation({
  id: "inbox.ring", feature: "inbox.snooze", does: "write", silent: true, agent: "may",
  name: { zh: "收件箱到点", en: "The hour has come" },
  what: { zh: "稍后提醒的条目到点或新的一天开始时，在这台设备上重新读取收件箱。", en: "Reads the inbox of this device again when a snoozed entry is due or a new day begins." },
  input: shape({ at: moment({ zh: "到点的时间", en: "The hour that has come" }) }),
  writes: [writes(clock, { create: true, fields: ["rang"] })],
});

export const listWaiting = operation({
  id: "inbox.list", feature: "inbox.agent-list", does: "read", agent: "may",
  name: { zh: "查看收件箱", en: "List what waits" },
  what: { zh: "列出等使用者处理的事；已收起和稍后提醒的另外列出。", en: "Lists what waits for the person. Put-away and snoozed entries are listed separately." },
  input: shape({
    mentions: maybe(flag({ zh: "只列出提及和待决定的事", en: "Only mentions and decisions awaiting action" })),
    includeAll: maybe(flag({ zh: "提及中也列出通知所有人的条目", en: "Also show broadcasts in Mentions" })),
    of: maybe(one(listKinds, { zh: "不写就是正在等的", en: "Without it: what waits now" })),
    search: maybe(text(200, { zh: "标题、内容、位置或名字里的文字", en: "Words in the title, the line, the place or the name" })),
    limit: maybe(whole(1, limits.most, { zh: "最多几条", en: "How many at most" })),
  }),
  output: shape({
    entries: list(listed, limits.most), all: whole(0, 10_000_000, { zh: "一共有多少条符合", en: "How many there are in all" }),
    counts: snapshotCounts,
    missing: list(shape({ source: text(100), why: text(2_000) }), 50, { zh: "没能读取的来源；列表因此不完整", en: "Sources that could not be read, so the list is not complete" }),
    settled: maybe(list(settledEntry, limits.page)),
  }),
  replaces: ["team/orbit-notify/operation/notify.list", "personal/orbit-notify/operation/notify.list", "team/orbit-identity/operation/reminders.list", "personal/orbit-personal/operation/reminders.list"],
  example: { input: { limit: 20 } },
});

export const countWaiting = operation({
  id: "inbox.count-waiting", feature: "inbox.badge", does: "read", agent: "may",
  name: { zh: "有多少事等处理", en: "Count what waits" },
  what: { zh: "数出等你处理里现在的全部条目；已收起、稍后提醒、已完成或看不到的不算，功能区、收件箱和看板按钮都用这个数。", en: "Counts every entry that waits in the Inbox now; put-away, snoozed, finished and unseen entries count nowhere. The ribbon, the Inbox and the board button all use this number." },
  input: shape({}),
  output: shape({ count: whole(0, 10_000_000) }),
  example: { input: {} },
});

const panelCount = shape({ waiting: whole(0, 10_000_000), unread: whole(0, 10_000_000) });
export const countPanels = operation({
  id: "inbox.count-panels", feature: "inbox.board-counts", does: "read", agent: "may",
  name: { zh: "按分类统计收件箱", en: "Count inbox by category" },
  what: { zh: "按任务、决策、审阅、提及、讨论和消息统计等待处理与未读条目，与看板使用同一规则。", en: "Counts waiting and unread inbox entries across tasks, decisions, reviews, mentions, threads, and messages using the same rule as the board." },
  input: shape({}),
  output: shape({
    task: panelCount,
    decision: panelCount,
    review: panelCount,
    mentions: panelCount,
    discussions: panelCount,
    notices: panelCount,
  }),
  example: { input: {} },
});

export const updateEntries = operation({
  id: "inbox.update", feature: "inbox.todo-read", does: "write", agent: "may",
  name: { zh: "整理收件箱", en: "Sort the inbox" },
  what: { zh: "把条目标为已读或未读、收起、放回或设为稍后提醒。事情本身不变；有新的一轮时会再次出现。Agent 的已读与使用者的分开。", en: "Marks entries as read or unread, puts them away or back, or snoozes them. The matter itself stays as it is, and a new round shows it again. What an agent has read is kept apart from what the person has read." },
  input: shape({
    entries: list(shape({ entry: entryKey, round }), limits.atOnce, { zh: "哪些条目", en: "Which entries" }),
    set: either(
      shape({ read: flag({ zh: "是否已读", en: "Whether it has been read" }) }),
      shape({ away: flag({ zh: "收起，或放回列表", en: "Put away, or back into the list" }) }),
      shape({ until: moment({ zh: "稍后提醒到什么时候，最多 30 天", en: "Snooze until then, 30 days at most" }) }),
    ),
    private: maybe(flag({ zh: "只允许写入私密日志。私密条目始终写入私密日志。", en: "Require private storage. Private entries always use it." })),
    ifUnmarked: maybe(flag({ zh: "仅在所有条目都没有标记时写入", en: "Write only if none of the entries have a mark" })),
  }),
  writes: [writes(marks, { create: true, fields: ["readMark", "awayMark"] })],
  refuses: {
    "wrong-time": { zh: "稍后提醒时间不能超过 30 天后", en: "Entries can be snoozed for up to 30 days" },
    changed: { zh: "收件箱已变化，请刷新后再试。", en: "The inbox changed. Refresh it and try again." },
    private: { zh: "请分开整理私密条目和共享条目。", en: "Mark private and shared entries separately." },
  },
  says: ({ entries, set }, language) => {
    const [zh, en] = "read" in set ? set.read ? ["标为已读", "Mark as read"] : ["标为未读", "Mark as unread"] : "away" in set ? set.away ? ["收起", "Put away"] : ["放回收件箱", "Put back"] : ["稍后提醒", "Snooze"];
    return language === "zh" ? `${zh} ${entries.length} 条` : `${en}: ${entries.length} ${entries.length === 1 ? "entry" : "entries"}`;
  },
  replaces: [
    "team/orbit-notify/operation/notify.read", "personal/orbit-notify/operation/notify.read", "team/orbit-notify/operation/notify.ack", "team/orbit-notify/operation/notify.archive",
    "team/orbit-notify/operation/notify.restore", "team/orbit-identity/operation/reminders.ack",
  ],
  example: { input: { entries: [{ entry: "accept/task:it12bhwxblp5xmmv", round: "1" }], set: { read: true } } },
});

export const takeOver = operation({
  id: "inbox.take-over", feature: "inbox.reminder-import", does: "reach", resumes: true, agent: "never", uses: [oldVersion, oldDevice],
  name: { zh: "接管旧版的收件箱标记", en: "Take over the marks of the old inbox" },
  what: { zh: "这台设备切换时读一次旧版的已读、收起和稍后提醒标记，只写给现在还在的条目。旧文件保持原样，读不出的会说出在哪里。", en: "At the switch of this device, reads the read, put away, and snoozed marks of the old version once and writes them only for the entries that exist now. The old files stay as they are, and what could not be read is named." },
  input: shape({}), output: taken,
  says: (_, language) => language === "zh" ? "接管旧版的收件箱标记" : "Take over the marks of the old inbox",
});

export const openInbox = operation({
  id: "inbox.open", feature: "inbox.open", does: "read", agent: "may",
  name: { zh: "打开收件箱", en: "Open the inbox" },
  what: { zh: "在右侧边栏打开收件箱。", en: "Opens the inbox in the right sidebar." },
  input: shape({}),
  output: shape({ shown: one({ here: { zh: "已显示", en: "Shown" }, offered: { zh: "已提示，等本人打开", en: "Offered; the person opens it" } }) }),
  example: { input: {}, output: { shown: "here" } },
});

export const inboxView = view({
  id: "inbox.main", feature: "inbox.open", name: { zh: "收件箱", en: "Inbox" }, icon: "inbox", place: "side", type: "orbit-notify-inbox", rank: 10, picture: true,
  replaces: ["team/orbit-notify/view/orbit-notify-inbox", "personal/orbit-notify/view/orbit-notify-inbox"],
});

export const inboxModule = contract({
  id: "inbox", name: { zh: "收件箱", en: "Inbox" }, what: { zh: "列出等你处理的事，记住你看过、收起和设为稍后提醒的条目。", en: "Lists what waits for you, and remembers what you have read, put away, or snoozed." },
  collections: [clock, marks, reports, snapshots],
  operations: { countPanels, countWaiting, listWaiting, openInbox, reportWork, ring, saveSnapshot, scrubReports, scrubSnapshots, takeOver, updateEntries },
  points: [waiting, progress],
  gives: [
    give(eraseCopies, { id: "inbox.erase-copies", feature: "store.erase-copies", data: { collections: [snapshots.id, reports.id], label: { en: "Cached inbox views and completion reports", zh: "收件箱缓存视图与完成报告" } } }),
    way("link", openInbox, { id: "inbox.link" }),
    inboxView,
    command(openInbox, { icon: "inbox", replaces: ["team/orbit-notify/command/open-inbox", "personal/orbit-notify/command/open-inbox", "team/orbit-notify/command/mark-all-read", "personal/orbit-notify/command/mark-notices-read"] }),
    give(waiting, { id: "inbox.reports", feature: "inbox.agent-report", data: {} }),
    way("ribbon", openInbox, { id: "inbox.ribbon", icon: "inbox" }),
    give(deviceTakers, { id: "inbox.take-over", feature: "inbox.reminder-import", data: { name: takeOver.name, take: takeOver } }),
  ],
  skill: {
    zh: "使用者问“有什么要处理”时用 inbox.list。读过不等于做完：收起或标为已读不会完成任务、也不会回复评论。只有使用者要求时才收起或设为稍后提醒，entry 和 round 原样取自 inbox.list。",
    en: "Use inbox.list when the person asks what there is to do. Reading is not doing: putting an entry away or marking it as read neither finishes a task nor answers a comment. Put entries away or snooze them only when the person asks for it, with entry and round as inbox.list gave them.",
  },
});
