import { oldKinds, oldWriter } from "./old-records.ts";
import {
  collection, command, contract, day, flag, give, key, list, maybe, moment, named, number, one, operation, orNull, point, setting, shape, signal, text, view, way, whole, writes,
} from "../kernel/index.ts";
import type { About, By, Day, Eye, Key, Moment, Name, Of, Rec, Stamp } from "../kernel/index.ts";
import { digest, settings } from "../kernel/index.ts";
import { recordAccess, recordRule } from "./access-records.ts";
import { startsWithOrbit } from "./config.ts";
import { devices } from "./identity.ts";
import { vaultHistory, workers } from "./services.ts";

export const limits = { days: 400, notes: 500, atOnce: 400, folders: 12, keywords: 60, pairs: 200, metrics: 200, people: 1_000, bulk: 200 } as const;
const most = 1_000_000_000_000;

// What can be counted

export interface Unit extends Name { readonly one: string }
export const units = {
  words: { zh: "字", en: "words", one: "word" }, notes: { zh: "篇", en: "notes", one: "note" }, files: { zh: "个", en: "files", one: "file" },
  times: { zh: "次", en: "times", one: "time" }, days: { zh: "天", en: "days", one: "day" }, tasks: { zh: "项", en: "tasks", one: "task" },
  comments: { zh: "条", en: "comments", one: "comment" }, threads: { zh: "段", en: "threads", one: "thread" }, decisions: { zh: "项", en: "decisions", one: "decision" },
  votes: { zh: "票", en: "votes", one: "vote" }, reviews: { zh: "次", en: "reviews", one: "review" }, points: { zh: "分", en: "points", one: "point" },
} as const satisfies Record<string, Unit>;

export type MetricId = `${string}.${string}`;
/** One number of the statistics with its definition. Whoever owns the thing that is counted declares it, so that the two change together. */
export interface Metric {
  readonly id: MetricId;
  readonly name: Name;
  readonly unit: Unit;
  /** What is counted and on which day it counts: the words that a person reads beside the number. */
  readonly how: Name;
  /** Other words where somebody works alone. */
  readonly alone?: { readonly name?: Name; readonly how?: Name };
  /** It says how things stand today, not what happened on a day. */
  readonly now?: true;
  readonly when?: "solo" | "team";
}

/** What ties two people together in a team, and how much each tie weighs. */
export const bonds = {
  mention: { zh: "提及", en: "Mentions", weight: 1 }, reply: { zh: "回复", en: "Replies", weight: 2 }, review: { zh: "审阅", en: "Reviews", weight: 3 },
  assign: { zh: "分配", en: "Assignments", weight: 2 }, vote: { zh: "投票", en: "Votes", weight: 1 }, together: { zh: "共同编辑", en: "Edited together", weight: 1 },
} as const satisfies Record<string, Name & { readonly weight: number }>;
export type Bond = keyof typeof bonds;

/** Something that somebody did once. */
export interface Counted {
  readonly metric: MetricId;
  readonly at: Moment;
  /** Null where the record can't say it. What an agent did stands under the person it worked for, with the agent named. */
  readonly by: By | null;
  /** It comes from a private record, so it belongs into the person's own numbers and never into those of a team. */
  readonly private?: true;
  /** The record says this from before the move to this Orbit, where only the last change of a thing kept its day. */
  readonly old?: true;
  /** The people it was meant for: asked, named or answered; `everyone` stands for all. Its author isn't among them, unless his agent did it for him. */
  readonly to?: readonly string[];
  readonly bond?: Exclude<Bond, "together">;
}
/** How things stand today. */
export interface Standing { readonly metric: MetricId; readonly n: number; readonly parts?: readonly { readonly id: string; readonly name: Name; readonly n: number }[] }

export interface CountedSource {
  /** Everything that the records of this module tell, each thing once, also what is private: whoever asks sees his own. Writes nothing and starts nothing. */
  read(look: Eye): readonly Counted[] | Promise<readonly Counted[]>;
  now?(look: Eye, today: Day): readonly Standing[];
}
/** Declares its metrics as data and gives the source as code. Switched off, a module takes its numbers along. */
export const counted = point<{ readonly metrics: readonly Metric[] }, CountedSource>({ id: "metrics.counted", feature: "metrics.team-facts", name: { zh: "可以统计的内容", en: "What can be counted" } });

/** Who did something and when, as the stamp of a record tells it. `about` is the `$` of that record. */
export const did = (metric: MetricId, stamp: Stamp | null | undefined, about: Pick<About, "private">): Counted | null =>
  stamp?.at ? { metric, at: stamp.at, by: stamp.by?.person.trim() ? stamp.by : null, ...(about.private && { private: true as const }), ...(stamp.old && { old: true as const }) } : null;

// Writing

/** Where written words come from. A large change from outside stands apart, so that an import never looks like a busy day. */
export const writers = {
  own: { zh: "成员写入", en: "Member-written", alone: { zh: "我写的", en: "Me" } },
  agent: { zh: "Agent 写入", en: "Agent-written", alone: { zh: "Agent 写入", en: "Agent-written" } },
  outside: { zh: "外部写入", en: "From outside", alone: { zh: "外部写入", en: "From outside" } },
  bulk: { zh: "批量写入", en: "Bulk-written", alone: { zh: "批量写入", en: "Bulk-written" } },
} as const satisfies Record<string, Name & { readonly alone: Name }>;
export type Writer = keyof typeof writers;

const words = maybe(whole(0, 1_000_000_000));
/** One note on one day. A writer that is named here changed the text, also with 0 words; `…Cut` are the words taken away. */
const noteDay = shape({
  own: words, ownCut: words, agent: words, agentCut: words, outside: words, outsideCut: words, bulk: words, bulkCut: words,
  is: maybe(one({ new: { zh: "这天新建", en: "Made on this day" }, deleted: { zh: "这天删除", en: "Deleted on this day" }, passing: { zh: "当天建了又删", en: "Made and deleted on this day" } })),
});
export type NoteDay = Of<typeof noteDay>;
/** The name of a note in the numbers. They hold no path and no title, and whoever has the note finds it again. */
export const noteKey = (path: string): string => digest(path.normalize("NFC")).slice(0, 12);
const noteKeyText = text(20, { zh: "笔记的编号，不含路径", en: "The key of the note, without its path" });
const count = whole(0, 1_000_000_000);

export const sources = {
  counted: { zh: "写作时在设备上统计", en: "Counted on a device while writing" },
  git: { zh: "由电脑从 Git 历史统计", en: "Counted by a computer from Git’s history" },
  old: { zh: "来自旧版 Orbit", en: "From an older Orbit" },
} as const satisfies Record<string, Name>;
export type Source = keyof typeof sources;

const theDay = day({ zh: "哪一天，按写作设备当时的时区", en: "Which day, in the time zone that the device had then" });
const dayFields = {
  day: maybe(theDay),
  from: one(sources, { zh: "这些数字从哪里来", en: "Where these numbers come from" }),
  since: maybe(moment({ zh: "统计从这一刻开始或重新开始；之前到上一条记录为止，这台设备没有统计", en: "Counting began or began again at this moment; from the record before up to it this device knows nothing" })),
  estimated: maybe(flag({ zh: "旧版按文件时间估计，没有字数", en: "Estimated by an older Orbit from the times of files, without words" })),
  notes: named(noteDay, limits.notes, noteKeyText, { zh: "每篇笔记写入和删除的字数", en: "Words written and taken away, note by note" }),
  rest: maybe(shape({ notes: count, ...noteDay.fields }, { zh: "超出 500 篇的部分合计", en: "What lies beyond 500 notes, in one sum" })),
  arrived: maybe(shape({ notes: count, words: count, cut: count }, { zh: "这天同步过来的修改；只有当天没有别的设备统计时才算作外部写入", en: "Changes that arrived by sync; they count as from outside only on days that no other device has counted" })),
  changes: maybe(count), attachments: maybe(count), commits: maybe(count),
  mentions: named(count, limits.people, text(80), { zh: "写下的文字提到了谁、几次", en: "Whom the written text names, and how often" }),
  counts: named(count, limits.metrics, text(100), { zh: "旧版记录中的任务、评论等数量，按指标编号", en: "Tasks, comments and the like from old records, by metric" }),
} as const;
/**
 * What one person wrote on one day, as one device or Git knows it. Its author is that person, so nobody can write for somebody else.
 * The devices of a person add up. Git, and a device that saw a note arrive, tell of the same writing once more: see `writingOf` in modules/metrics/writing.ts.
 */
export const days = collection({
  oldRights: {},
  id: "metrics.days", feature: "metrics.incremental", name: { zh: "每日统计", en: "Counts of a day" },
  key: { count: key("count") }, fields: { ...dayFields, batch: maybe(text(80)) },
  quiet: ["batch", "day", "from", "since", "estimated", "notes", "rest", "arrived", "changes", "attachments", "commits", "mentions", "counts"],
});
export const oldCountWriter = oldWriter(days, "metrics.incremental");
export type DayCount = Rec<typeof days>;
export type CountKey = Key<"count">;
/** The same for whoever counts the same: one record for each day, person and device. Git says the same on every computer, so its part of a day has one. `apart` is what stays private. */
export const countKey = (day: Day, from: Source, person: string, device: string, apart = false): CountKey =>
  `count:${day}-${digest(JSON.stringify([from, person, from === "git" ? "" : device, apart]))}`;

const { counts: _, estimated: __, ...told } = dayFields;
export const updateDays = operation({
  id: "metrics.update-days", feature: "metrics.incremental", does: "write", agent: "may",
  name: { zh: "记下每日统计", en: "Keep the counts of days" },
  what: { zh: "写入本人在这台设备上或 Git 历史中的每日数字，供本人的其他设备读取；在团队中也计入合计。只含数字，不含路径、标题和文字。", en: "Keeps the person’s own numbers of a day, from this device or from Git’s history, for his other devices and, in a team, for its sums. Numbers only: no path, title or text." },
  input: shape({
    days: list(shape({ ...told, mentions: maybe(told.mentions), notes: named(noteDay, 10_000, noteKeyText), day: theDay, from: one(["counted", "git"]) }), limits.atOnce),
    complete: maybe(flag({ zh: "替换这天此前的统计", en: "Replace the previous count of this entire day" })),
    private: maybe(flag({ zh: "只留在本人的设备上", en: "Stays on the person’s own devices" })),
  }),
  writes: [writes(days, { create: true, fields: ["batch", "day", "from", "since", "notes", "rest", "arrived", "changes", "attachments", "commits", "mentions"] })],
  says: ({ days }, language) => language === "zh" ? `记下 ${days.length} 天的统计` : `Keep the counts of ${days.length} ${days.length === 1 ? "day" : "days"}`,
  example: { input: { days: [{ day: "2026-12-29", from: "counted", notes: { "3k9x1m2p7qwe": { own: 120, ownCut: 4, is: "new" } }, changes: 3 }] } },
});


export interface Observation {
  readonly note: string;
  readonly title: string;
  readonly bytes: number;
  readonly changed: number;
  readonly text: string | null;
  readonly day: Day;
  readonly hour: number;
  readonly by: "typed" | "agent" | "orbit" | "carrier" | "other";
  readonly apart: boolean;
}

export type Daily = Of<typeof updateDays.input>["days"][number] & { readonly apart: boolean };
export interface DeviceDay {
  readonly hours: readonly number[];
  readonly terms: readonly { readonly word: string; readonly notes: readonly string[]; readonly titled: boolean }[];
  readonly sharedTerms: DeviceDay["terms"];
}
export interface GitChange {
  readonly note: string;
  readonly was: string | null;
  readonly title: string;
  readonly apart: boolean;
  readonly typed: boolean;
  readonly before: string | null;
  readonly after: string | null;
  readonly attachment?: boolean;
}
export interface GitCommit {
  readonly id: string;
  readonly day: Day;
  readonly at: number;
  readonly hour: number;
  readonly person: string | null;
  readonly author: string;
  readonly assisted: boolean;
  readonly changes: readonly GitChange[];
}
export interface PastDay {
  readonly day: Day;
  readonly first?: number;
  readonly person: string | null;
  readonly notes: Readonly<Record<string, NoteDay>>;
  readonly commits: number;
  readonly attachments?: number;
}
export interface DeviceReading {
  readonly vault: { readonly notes: number; readonly words: number } | null;
  readonly days: Map<Day, DeviceDay>;
  readonly open: readonly Daily[];
  readonly past: readonly PastDay[];
}
export type Memory = Map<string, unknown>;
export type Inventory = readonly (readonly [note: string, bytes: number, changed: number])[];
export interface MetricsRequests {
  open: [{ store: string; memory?: Memory; bulk: number; keywords: number }, { memory: boolean; fresh: boolean }];
  compare: [{ notes: Inventory }, { wants: string[]; gone: string[] }];
  observe: [{ seen: readonly Observation[]; baseline?: boolean }, boolean];
  move: [{ from: string; to: string; title: string; day: Day; apart: boolean }, boolean];
  attach: [{ day: Day; apart: boolean; count: number }, boolean];
  begin: [{ day: Day; at: Moment; apart: boolean }, void];
  sharing: [{ shared: boolean; at: number; cutoff?: number }, boolean];
  pending: [{}, { rows: Daily[]; mark: number }];
  kept: [{ mark: number; shared: boolean }, void];
  read: [{ from: Day; to: Day }, DeviceReading];
  sleep: [{}, Memory | undefined];
  past: [{ rules: string; again: boolean }, string | null];
  commits: [{ commits: readonly GitCommit[]; reset: boolean; head: string; me: string }, { ids: string[]; count: number }];
  contents: [{ contents: readonly (readonly [string, ArrayBuffer | null])[] }, number];
  finish: [{}, { rows: Daily[]; done: number; from: Day | null }];
  publish: [{ head: string }, void];
}
export type MetricsCommand = { [K in keyof MetricsRequests]: { do: K } & MetricsRequests[K][0] }[keyof MetricsRequests];

/** The metrics of this module: what is written into notes, and what follows from all others. */
export const written: readonly Metric[] = [
  { id: "metrics.words", name: { zh: "成员写入的字数", en: "Words by members" }, unit: units.words, alone: { name: { zh: "我写的字数", en: "My words" } },
    how: { zh: "在 Obsidian 里输入或粘贴的字，以及点按 Orbit 的按钮写进笔记的字。中文按字计，其他文字按词计；属性、标记符号和隐藏的注释不算。Git 历史里没有标明来源、不超过 200 字的修改也算在内。", en: "Words typed or pasted in Obsidian, or written into a note by a press in Orbit. Chinese counts by character, other scripts by word; properties, markup and hidden comments don’t count. From Git’s history, changes of up to 200 words without a named source count as well." } },
  { id: "metrics.words-cut", name: { zh: "成员删除的字数", en: "Words removed by members" }, unit: units.words, alone: { name: { zh: "我删除的字数", en: "Words I removed" } },
    how: { zh: "从笔记里删去的字，包括改写时被换掉的。整段移动不算。", en: "Words taken out of notes, also those that a rewording replaced. Moving a passage doesn’t count." } },
  { id: "metrics.agent-words", name: { zh: "Agent 写入的字数", en: "Words by agents" }, unit: units.words,
    how: { zh: "Agent 通过 Orbit 写进笔记的字。从 Git 历史统计时，是标明由 Agent 协助的提交，以及在 Agent 笔记里的修改。", en: "Words that agents wrote into notes through Orbit. From Git’s history: commits marked as assisted, and changes in the notes of agents." } },
  { id: "metrics.agent-words-cut", name: { zh: "Agent 删除的字数", en: "Words removed by agents" }, unit: units.words, how: { zh: "Agent 从笔记里删去的字，包括改写时换掉的。", en: "Words that agents took out of notes, also those that a rewording replaced." } },
  { id: "metrics.outside-words", name: { zh: "外部写入的字数", en: "Words from outside" }, unit: units.words,
    how: { zh: "其他程序直接写进文件的字、Obsidian 关闭期间出现的修改，以及从没有统计的设备同步来的修改。无法确定由谁写下，因此不算作 Agent 写入。", en: "Words that other programs wrote into the files, changes from while Obsidian was closed, and changes synced from a device that doesn’t count. Nobody can say who wrote them, so they aren’t called the work of agents." } },
  { id: "metrics.outside-words-cut", name: { zh: "外部删除的字数", en: "Words removed from outside" }, unit: units.words, how: { zh: "其他程序从文件里删去的字，和 Obsidian 关闭期间消失的字。", en: "Words that other programs took out of the files, or that went while Obsidian was closed." } },
  { id: "metrics.bulk-words", name: { zh: "批量写入的字数", en: "Words in bulk" }, unit: units.words,
    how: { zh: "来自外部、一次在一篇笔记里增加或删除超过 200 字的修改，例如导入的文件和脚本的输出。它们单独列出，不计入写作。", en: "Changes from outside that add or remove more than 200 words of a note at once, such as imports and the output of scripts. They stand apart and don’t count as writing." } },
  { id: "metrics.bulk-words-cut", name: { zh: "批量删除的字数", en: "Words removed in bulk" }, unit: units.words, how: { zh: "来自外部、一次修改超过 200 字时删去的字。", en: "Words that went in a change from outside of more than 200 words." } },
  { id: "metrics.notes", name: { zh: "修改的笔记", en: "Notes edited" }, unit: units.notes, how: { zh: "正文有修改的笔记，同一篇在一个时段里只算一次。只改属性不算。", en: "Notes whose text was changed. Each counts once in a period, and a change of properties alone doesn’t count." } },
  { id: "metrics.new-notes", name: { zh: "新建的笔记", en: "New notes" }, unit: units.notes, how: { zh: "新建的笔记。移动、改名，或当天建了又删的不算。", en: "Notes that were made. Moved and renamed ones don’t count, nor those deleted on the same day." } },
  { id: "metrics.deleted-notes", name: { zh: "删除的笔记", en: "Deleted notes" }, unit: units.notes, how: { zh: "删除的笔记。移动、改名，或当天建了又删的不算。", en: "Notes that were deleted. Moved and renamed ones don’t count, nor those made on the same day." } },
  { id: "metrics.agent-notes", name: { zh: "Agent 修改的笔记", en: "Notes edited by agents" }, unit: units.notes, how: { zh: "Agent 修改过正文的笔记，每篇只算一次。", en: "Notes whose text an agent changed, each once." } },
  { id: "metrics.outside-notes", name: { zh: "外部修改的笔记", en: "Notes edited from outside" }, unit: units.notes, how: { zh: "被其他程序修改过，或在 Obsidian 关闭期间变化的笔记，每篇只算一次。", en: "Notes that another program changed, or that changed while Obsidian was closed, each once." } },
  { id: "metrics.bulk-notes", name: { zh: "批量修改的笔记", en: "Notes edited in bulk" }, unit: units.notes, how: { zh: "有批量写入的笔记，每篇只算一次。", en: "Notes with a change in bulk, each once." } },
  { id: "metrics.changes", name: { zh: "修改次数", en: "Note changes" }, unit: units.times, how: { zh: "笔记被修改的次数，不论来源；同一篇笔记在同一小时内只算一次。Git 历史中的日子没有这个数字。", en: "How often notes were changed, whoever did it. The same note counts once an hour. Days from Git’s history don’t have this number." } },
  { id: "metrics.attachments", name: { zh: "附件", en: "Attachments" }, unit: units.files, how: { zh: "新增的非笔记文件，例如图片和 PDF。", en: "Files other than notes that were added, such as pictures and PDFs." } },
  { id: "metrics.commits", name: { zh: "提交", en: "Commits" }, unit: units.times, how: { zh: "修改过笔记的 Git 提交，每个提交算一次，同一秒的也分别计算。", en: "Git commits that changed notes. Each counts, also two in the same second." } },
  { id: "metrics.mentions", name: { zh: "提及", en: "Mentions" }, unit: units.times, when: "team", how: { zh: "在笔记、评论和任务里提到成员或 Agent 的次数。提到自己不算。", en: "How often members or agents were named in notes, comments and tasks. Naming oneself doesn’t count." } },
  { id: "metrics.requests", name: { zh: "收到的请求", en: "Requests received" }, unit: units.times,
    how: { zh: "收到的提及、分配、审阅请求、投票邀请、回复和审阅结论。按这些事本身计算，不是弹出过多少条通知。", en: "Mentions, assignments, review requests, invitations to vote, replies and verdicts that somebody received. The things themselves are counted, not the notices that appeared." },
    alone: { how: { zh: "Agent 交给你的事：提到你、回复你、请你审阅或决定。按这些事本身计算，不是弹出过多少条通知。", en: "What agents handed to you: mentions, replies, and requests to review or decide. The things themselves are counted, not the notices that appeared." } } },
  { id: "metrics.vault-notes", name: { zh: "笔记总数", en: "Notes in all" }, unit: units.notes, now: true, how: { zh: "仓库里现在有多少篇笔记。Obsidian 设为忽略的文件不算。", en: "How many notes there are now. Files that Obsidian is told to ignore don’t count." } },
  { id: "metrics.vault-words", name: { zh: "总字数", en: "Words in all" }, unit: units.words, now: true, how: { zh: "仓库里所有笔记现在的正文字数。中文按字计，其他文字按词计；属性、标记符号和隐藏的注释不算。", en: "The words of all notes as they stand now. Chinese counts by character, other scripts by word; properties, markup and hidden comments don’t count." } },
  { id: "metrics.active-days", name: { zh: "活跃天数", en: "Active days" }, unit: units.days, how: { zh: "本人写过笔记，或处理过任务、评论、决策、审阅的天数。只有 Agent 做过事的日子不算。", en: "Days on which the person wrote or did something with a task, a comment, a decision or a review. Days on which only an agent worked don’t count." } },
];

// The score

export interface ScorePart {
  readonly id: string; readonly name: Name; readonly weight: number;
  /** So much in a week earns the whole weight; a quarter of it earns half. */
  readonly full: number;
  /** More than this on one day doesn’t count. */
  readonly daily?: number;
  readonly of: Readonly<Record<MetricId, number>>;
}
/** How much somebody took part, from 0 to 100. A part earns weight × √(amount of a week ÷ full), at most its weight. The days of a score leave out the rhythm and spread its weight over the others, a fifth of `full` being full. */
export const scores = {
  solo: [
    { id: "writing", name: { zh: "写作", en: "Writing" }, weight: 40, full: 5_000, daily: 3_000, of: { "metrics.words": 1 } },
    { id: "outside", name: { zh: "Agent 与外部", en: "Agents and outside" }, weight: 10, full: 30_000, daily: 10_000, of: { "metrics.agent-words": 1, "metrics.outside-words": 1, "metrics.bulk-words": 1 } },
    { id: "reviews", name: { zh: "审阅", en: "Reviews" }, weight: 15, full: 5, of: { "review.approved": 1, "review.sent-back": 1 } },
    { id: "tasks", name: { zh: "任务", en: "Tasks" }, weight: 20, full: 8, of: { "task.done": 1, "task.created": 0.5 } },
    { id: "rhythm", name: { zh: "节奏", en: "Rhythm" }, weight: 15, full: 5, of: { "metrics.active-days": 1 } },
  ],
  team: [
    { id: "writing", name: { zh: "写作", en: "Writing" }, weight: 30, full: 5_000, daily: 3_000, of: { "metrics.words": 1 } },
    { id: "agents", name: { zh: "Agent", en: "Agents" }, weight: 10, full: 30_000, daily: 10_000, of: { "metrics.agent-words": 1 } },
    { id: "discussion", name: { zh: "讨论", en: "Thread" }, weight: 15, full: 10, daily: 8, of: { "comment.written": 1, "comment.resolved": 0.5, "metrics.mentions": 0.25 } },
    { id: "decisions", name: { zh: "决策", en: "Decisions" }, weight: 15, full: 12, daily: 6, of: { "decision.voted": 1, "review.approved": 1.5, "review.sent-back": 1.5, "decision.started": 1.5, "decision.decided": 0.5, "review.requested": 0.5 } },
    { id: "tasks", name: { zh: "任务", en: "Tasks" }, weight: 15, full: 8, daily: 10, of: { "task.done": 1, "task.created": 0.5, "task.assigned": 0.25 } },
    { id: "rhythm", name: { zh: "节奏", en: "Rhythm" }, weight: 15, full: 5, of: { "metrics.active-days": 1 } },
  ],
} as const satisfies Record<"solo" | "team", readonly ScorePart[]>;

// Reading

const metricId = text<MetricId>(100, { zh: "指标编号，来自 metrics.list-definitions，如 task.done", en: "The metric, from metrics.list-definitions, such as task.done" });
const amount = orNull(number(-most, most), { zh: "null 表示没有统计到，从不写成 0", en: "null where nothing was measured, never 0 in its place" });
const points = orNull(whole(0, 100)), saying = shape({ zh: text(1_000), en: text(1_000) });
const parts = {
  days: { zh: "每天的数字", en: "The numbers of each day" }, now: { zh: "当前状态：按状态的任务、逾期、待审阅、笔记总数和字数", en: "How things stand: tasks by status, overdue, waiting reviews, notes and words in all" },
  score: { zh: "活跃度及其算法", en: "The activity score with its formula" }, folders: { zh: "修改最多的文件夹", en: "The folders with most changes" }, keywords: { zh: "关键词", en: "Keywords" },
  hours: { zh: "按星期和钟点的分布", en: "Spread over weekdays and hours" }, pairs: { zh: "协作关系；个人空间里是同一天修改的文件夹", en: "Who works with whom; alone, folders changed on the same days" },
  people: { zh: "每位成员的数字；团队允许按成员查看时才有", en: "The numbers of each member, if the team allows statistics by member" },
} as const satisfies Record<string, Name>;
export type Part = keyof typeof parts;

const figure = shape({
  metric: metricId, value: amount, before: amount,
  agents: amount, days: maybe(list(amount, limits.days, { zh: "与 days 逐日对应", en: "One for each of days" })),
});
export type Figure = Of<typeof figure>;
const standing = shape({ metric: metricId, n: count, parts: list(shape({ id: text(100), name: saying, n: count }), 50) });
const scoreShown = shape({
  total: whole(0, 100), before: points, parts: list(shape({ id: text(40), amount: number(0, most), counted: number(0, most, { zh: "扣除每日上限之后", en: "After the daily limit" }), week: number(0, most), points: number(0, 100) }), 10),
  days: list(points, limits.days), rolling: list(points, limits.days, { zh: "每天往前七天的活跃度", en: "The score of the seven days up to each day" }),
});
const folder = shape({ folder: text(1_000), notes: count, own: count, agent: count, outside: count, bulk: count });
const keyword = shape({ word: text(64), notes: count });
const pair = shape({ a: text(1_000), b: text(1_000), weight: count, by: named(count, 10, text(20)) });
const personRow = shape({
  parts: list(shape({ id: text(40), points: number(0, 100) }), 10),
  person: text(80), counted: flag({ zh: "计入成员平均", en: "Counts in the average of members" }), since: orNull(day()), score: points, before: points, figures: named(amount, limits.metrics, metricId),
});

export const histories = {
  none: { zh: "没有 Git 历史", en: "No history in Git" }, unread: { zh: "还没有从 Git 统计", en: "Git’s history hasn’t been counted" }, reading: { zh: "正在从 Git 统计", en: "Git’s history is being counted" },
  read: { zh: "已从 Git 统计", en: "Git’s history has been counted" }, elsewhere: { zh: "由电脑统计", en: "Counted by a computer" }, failed: { zh: "暂时无法读取 Git 历史，已有统计数据保持不变。", en: "Git history cannot be read right now. The existing figures stay unchanged." },
} as const satisfies Record<string, Name>;
export type History = keyof typeof histories;
const coverage = shape({
  from: orNull(day({ zh: "从哪天起有写作数字", en: "The first day with numbers of writing" })),
  missing: list(day(), limits.days, { zh: "这个时段里没有写作数字的日子", en: "Days of the period without numbers of writing" }),
  estimated: list(day(), limits.days, { zh: "按文件时间估计的日子", en: "Days estimated from the times of files" }),
  history: one(histories), here: list(one(["keywords", "hours"]), 2, { zh: "这些只含本机统计到的", en: "These hold only what this device has counted" }),
  people: orNull(shape({ of: count, counted: count }, { zh: "团队有几人，几人的写作计入", en: "How many people there are, and whose writing is counted" })),
  says: list(saying, 10, { zh: "给人看的说明", en: "What a person reads about it" }),
});
export type Coverage = Of<typeof coverage>;

const who = text(80, { zh: "me 是本人；everyone 是整个团队；或成员名", en: "`me`, `everyone` in the team, or the name of a member" });

// The metric dictionary: one definition for every number

export const metricStates = {
  known: { zh: "已知", en: "Known" },
  "no-denominator": { zh: "没有可除的分母", en: "Nothing to divide by" },
  incomplete: { zh: "不完整，附上下界", en: "Incomplete, with bounds" },
  "module-off": { zh: "来源模块未开启", en: "Source module is off" },
  unknown: { zh: "尚不能计算", en: "Unknown" },
} as const satisfies Record<string, Name>;
export type MetricState = keyof typeof metricStates;

export const metricDomains = {
  writing: { zh: "文档与写作", en: "Writing and documents" },
  collab: { zh: "讨论与协作", en: "Discussion and collaboration" },
  delivery: { zh: "交付与排程", en: "Delivery and scheduling" },
  flow: { zh: "任务流动", en: "Task flow" },
  review: { zh: "审阅与决策", en: "Review and decisions" },
  agent: { zh: "智能体与成本", en: "Agents and cost" },
  system: { zh: "系统与同步", en: "System and sync" },
} as const satisfies Record<string, Name>;
export type MetricDomain = keyof typeof metricDomains;

/** One number of the 36-metric dictionary, declared once. `needs` says why a number that today's records cannot give waits. */
export interface MetricDefinition {
  readonly code: string;
  readonly metric: MetricId;
  readonly name: Name;
  readonly version: number;
  readonly domain: MetricDomain;
  readonly aggregation: Name;
  readonly unit: Name;
  readonly grain: Name;
  readonly dimensions: readonly Name[];
  readonly sources: readonly Name[];
  readonly visibility: Name;
  readonly formula: Name;
  readonly how: Name;
  readonly module: string;
  readonly available: boolean;
  readonly needs?: Name;
}

export const minTeamPeople = 4;
const layerStates = one(["known", "no-denominator", "incomplete", "module-off", "unknown"]);
const layerBounds = shape({ min: orNull(number(-most, most)), max: orNull(number(-most, most)) });
const layerPercentiles = shape({
  p50: orNull(number(0, most)), p85: orNull(number(0, most)), p90: orNull(number(0, most)),
  samples: count, max: orNull(number(0, most)), waiting: maybe(count), unit: saying,
});
const catalogEntry = shape({
  code: text(4), metric: metricId, name: saying, version: whole(1, 100),
  domain: saying, aggregation: saying, unit: saying, grain: saying,
  dimensions: list(saying, 24), sources: list(saying, 12), visibility: saying,
  formula: saying, how: saying, available: flag(), needs: maybe(saying),
});
const queryInput = shape({
  metric: metricId,
  metricVersion: maybe(whole(1, 100, { zh: "口径版本；不写就是当前版本", en: "Metric version; the current one unless given" })),
  days: maybe(whole(1, limits.days, { zh: "几天，默认 30", en: "How many days, 30 unless said otherwise" })),
  to: maybe(day({ zh: "到哪一天为止，默认今天", en: "The last day; today unless said otherwise" })),
  who: maybe(text(80, { zh: "me 是本人；everyone 是整个团队", en: "`me` for oneself, `everyone` for the whole team" })),
});
const queryRefuses = {
  "no-metric": { zh: "指标字典里没有这个指标，请先用 metrics.list-definitions 查看。", en: "There is no such metric. See metrics.list-definitions." },
  "no-version": { zh: "这个指标没有这个口径版本。", en: "This metric has no such version." },
  "only-self": { zh: "个人的指标只有本人可以查看；团队合计请用“全体”。", en: "Individual metrics are visible only to that person; ask for everyone for a team total." },
} as const;
const layerHead = {
  metric: metricId, version: whole(1, 100), state: layerStates, from: day(), to: day(), who: text(80),
  numerator: amount, denominator: amount, bounds: maybe(layerBounds), percentiles: maybe(layerPercentiles), samples: maybe(count), missing: list(saying, 20),
};
export const queryMetric = operation({
  id: "metrics.query", feature: "metrics.measure", does: "read", agent: "may",
  name: { zh: "查询一个指标", en: "Query a metric" },
  what: { zh: "按指标字典中的一个指标取值，并明确说出状态：已知、没有可除的分母、不完整（附上下界）、来源模块未开启，或尚不能计算。后四种的 value 永远是 null，绝不是 0。团队合计在可计入者少于四人时不给数字，以免用两次提问相减算出某一个人的份额。", en: "Returns one metric from the dictionary with its state: known, nothing to divide by, incomplete with bounds, source module off, or unknown. In the last four states value is always null, never 0. A team total gives no number while fewer than four people count, so that two questions cannot be subtracted into one person's share." },
  input: queryInput,
  output: shape({ ...layerHead, value: amount, unit: saying }),
  refuses: queryRefuses,
  example: { input: { metric: "writing.memberWords", days: 7 }, output: { metric: "writing.memberWords", version: 1, state: "known", from: "2026-12-23", to: "2026-12-29", who: "me", value: 1200, unit: { zh: "字", en: "words" }, numerator: 1200, denominator: null, missing: [] } },
});
export const explainMetric = operation({
  id: "metrics.explain", feature: "metrics.measure", does: "read", agent: "may",
  name: { zh: "说明一个指标", en: "Explain a metric" },
  what: { zh: "给出指标的算法、口径版本、定义、实际计入的分子与分母、样本和缺少的部分。只列提问者能看到的数字，不列出其他人的标题或名字。", en: "Gives a metric's formula, version, definition, the numerator and denominator counted, samples and what is missing. It lists only numbers the caller may see, never another person's titles or names." },
  input: queryInput,
  output: shape({
    ...layerHead, value: amount, name: saying, domain: saying, aggregation: saying, formula: saying, how: saying, unit: saying,
    visibility: saying, sources: list(saying, 12),
  }),
  refuses: queryRefuses,
  example: { input: { metric: "flow.throughput", days: 7 }, output: { metric: "flow.throughput", version: 1, state: "known", from: "2026-12-23", to: "2026-12-29", who: "me", value: 4, numerator: 4, denominator: null, name: { zh: "交付吞吐量", en: "Delivery throughput" }, domain: { zh: "任务流动", en: "Task flow" }, aggregation: { zh: "按主实体去重计数", en: "Distinct count by grain" }, formula: { zh: "期内进入 done 的末级正式任务数", en: "Leaf tasks that entered done in the period" }, how: { zh: "单位窗口内进入 done 的末级正式任务数。", en: "Leaf tasks that entered done in the window." }, unit: { zh: "项/期", en: "tasks per period" }, visibility: { zh: "项目与团队面板", en: "Project and team panels" }, sources: [{ zh: "任务记录", en: "Task records" }], missing: [] } },
});
export const forecastMetric = operation({
  id: "metrics.forecast", feature: "metrics.measure", does: "read", agent: "may",
  name: { zh: "预测完工时间", en: "Forecast completion" },
  what: { zh: "用最近 28 或 56 天每天的交付吞吐量，按给定种子做确定性的重采样模拟，给出剩余事项的 50 分位与 85 分位完工日，以及截止日前的完成概率。没有正的吞吐样本时明确拒绝，不编造日期。团队样本同样要求至少四人计入。", en: "Resamples daily delivery throughput of the last 28 or 56 days with the given seed and returns the P50 and P85 completion days for the remaining work, plus the chance of finishing by a milestone. Without positive throughput samples it refuses instead of inventing dates. Team samples also require at least four people." },
  input: shape({
    metric: maybe(metricId, { zh: "默认 flow.throughput", en: "flow.throughput unless given" }),
    remaining: whole(1, 1_000, { zh: "还剩多少项", en: "How many items remain" }),
    days: whole(28, 56, { zh: "采样窗 28 或 56 天", en: "Sample window of 28 or 56 days" }),
    seed: whole(0, 2_147_483_647, { zh: "随机种子", en: "Random seed" }),
    draws: maybe(whole(100, 50_000)), to: maybe(day()), milestone: maybe(day()),
    who: maybe(text(80, { zh: "me 是本人；everyone 是整个团队", en: "`me` for oneself, `everyone` for the whole team" })),
  }),
  output: shape({
    metric: metricId, state: one(["known", "unknown"]), remaining: whole(1, 1_000), days: whole(28, 56), seed: whole(0, 2_147_483_647),
    draws: whole(100, 50_000), completed: count, samples: count, from: day(), to: day(), who: text(80),
    p50: orNull(day()), p85: orNull(day()), chance: orNull(number(0, 1)),
    histogram: list(shape({ day: day(), count }), 1_000), missing: list(saying, 20),
  }),
  refuses: {
    "no-metric": queryRefuses["no-metric"], "only-self": queryRefuses["only-self"],
    "no-samples": { zh: "没有可供预测的完工记录。", en: "There are no positive throughput samples to forecast from." },
    "no-window": { zh: "采样窗只能是 28 天或 56 天。", en: "The sample window must be 28 or 56 days." },
  },
  example: { input: { remaining: 14, days: 28, seed: 7 }, output: { metric: "flow.throughput", state: "known", remaining: 14, days: 28, seed: 7, draws: 5_000, completed: 5_000, samples: 28, from: "2026-12-02", to: "2026-12-29", who: "me", p50: "2027-01-05", p85: "2027-01-12", chance: null, histogram: [], missing: [] } },
});

// Composable metric pages: questions and places only, never results

export const pageItem = shape({
  widget: one(["figure", "trend", "table"]), metric: metricId, version: whole(1, 100), days: whole(1, limits.days),
  col: whole(1, 12), row: whole(0, 200), span: whole(1, 12),
});
export type PageItem = Of<typeof pageItem>;
const pageKey = key("page", { zh: "页面编号（page:…）", en: "Page key (page:…)" });
const pageName = text(80, { zh: "页面名称", en: "Page name" });
const pageItems = list(pageItem, 40, { zh: "页面上的问题与位置；不存结果", en: "The questions and places on the page; never results" });
export const pages = collection({
  id: "metrics.pages", feature: "metrics.metric-pages", name: { zh: "共享指标页面", en: "Shared metric pages" },
  key: { page: pageKey }, shownAs: "name", fields: { name: pageName, items: pageItems },
});
export const myPages = collection({
  id: "metrics.own-pages", feature: "metrics.metric-pages", name: { zh: "个人指标页面", en: "Personal metric pages" }, place: "device", most: 100,
  key: { page: pageKey }, shownAs: "name", fields: { name: pageName, owner: text(80, { zh: "页面属于谁", en: "Whose page it is" }), items: pageItems },
});
export type MetricPage = Rec<typeof pages>;
export type OwnMetricPage = Rec<typeof myPages>;
const pageSummary = shape({ page: text(120), name: pageName, scope: one(["mine", "shared"]), mine: flag(), owner: maybe(text(80)), items: count });
const pageBody = shape({ page: text(120), name: pageName, scope: one(["mine", "shared"]), mine: flag(), owner: maybe(text(80)), items: list(pageItem, 40) });
const pageRefuses = {
  "no-page": { zh: "找不到这个指标页面。", en: "There is no such metric page." },
  denied: { zh: "个人的指标页面只有本人可以查看。", en: "A personal metric page is visible only to its owner." },
  unnamed: { zh: "请写页面名称。", en: "It needs a name." },
  "not-shared": { zh: "个人空间没有共享指标页面。", en: "A personal workspace has no shared metric pages." },
  "not-maintainer": { zh: "共享页面由维护者发布。", en: "Shared pages are published by a maintainer." },
  "not-yours": { zh: "这个个人页面属于别人。", en: "That personal page belongs to somebody else." },
  stale: { zh: "这个页面刚被别人改过，请重新打开后再保存。", en: "Somebody changed this page; open it again before saving." },
} as const;
export const listPages = operation({
  id: "metrics.page-list", feature: "metrics.metric-pages", does: "read", agent: "may",
  name: { zh: "查看指标页面", en: "List metric pages" }, what: { zh: "列出本人的个人页面和团队共享页面；只含问题与布局，不含任何计算结果。", en: "Lists one's own personal pages and the team's shared pages; only questions and layout, never computed results." },
  input: shape({ scope: maybe(one(["all", "mine", "shared"]), { zh: "默认全部", en: "All unless given" }) }),
  output: shape({ pages: list(pageSummary, 200) }),
  example: { input: {}, output: { pages: [] } },
});
export const getPage = operation({
  id: "metrics.page-get", feature: "metrics.metric-pages", does: "read", agent: "may",
  name: { zh: "打开一个指标页面", en: "Open a metric page" }, what: { zh: "给出页面上每个问题绑定的指标、口径版本、时段和位置。个人页面只给本人。", en: "Gives each question's metric, version, period and place. A personal page is given only to its owner." },
  input: shape({ page: text(120) }), output: pageBody, refuses: { "no-page": pageRefuses["no-page"], denied: pageRefuses.denied },
  example: { input: { page: "page:abc" }, output: { page: "page:abc", name: "Delivery", scope: "mine", mine: true, items: [] } },
});
export const setPage = operation({
  id: "metrics.page-set", feature: "metrics.metric-pages", does: "write", agent: "asks",
  name: { zh: "保存指标页面", en: "Save a metric page" }, what: { zh: "新建或修改一个指标页面：只保存查询声明和摆放位置，从不保存计算后的结果。个人页面只在这台设备上，属于本人；共享页面由维护者发布，并用 if 核对所改版本。", en: "Creates or changes a metric page: stores only query declarations and layout, never computed results. Personal pages stay on this device and belong to their maker; shared pages are published by a maintainer, checked against the revision given in if." },
  input: shape({ page: maybe(text(120)), name: pageName, scope: one(["mine", "shared"]), items: list(pageItem, 40), if: maybe(text(300, { zh: "所改页面的版本；对不上就拒绝", en: "The page revision being changed; a mismatch is refused" })) }),
  output: shape({ page: text(120) }),
  writes: [writes(pages, { create: true, fields: ["name", "items"] }), writes(myPages, { create: true, fields: ["name", "items", "owner"] })],
  says: ({ name, scope }, language) => language === "zh" ? `${scope === "shared" ? "发布共享指标页面" : "保存个人指标页面"}“${name}”` : `${scope === "shared" ? "Publish shared metric page" : "Save personal metric page"} ${name}`,
  refuses: pageRefuses,
  example: { input: { name: "Delivery", scope: "mine", items: [{ widget: "figure", metric: "flow.throughput", version: 1, days: 30, col: 1, row: 0, span: 4 }] }, output: { page: "page:abc" } },
});
export const listMetrics = operation({
  id: "metrics.list", feature: "metrics.agent-read", does: "read", agent: "may",
  name: { zh: "读取统计", en: "Read the statistics" },
  what: { zh: "给出一个时段内写作、任务、评论、决策和审阅的数字，与前一个同样长的时段对比，并说明哪些没有统计到。默认只给合计，其他内容用 also 指定。", en: "Numbers of writing, tasks, comments, decisions and reviews over a period, compared with the one before, and what isn’t covered. Sums only unless `also` asks for more." },
  input: shape({
    days: maybe(whole(1, limits.days, { zh: "几天，默认 30", en: "How many days, 30 unless said otherwise" })),
    to: maybe(day({ zh: "到哪一天为止，默认今天", en: "The last day; today unless said otherwise" })),
    who: maybe(who, { zh: "谁的；个人空间里总是本人，团队里默认整个团队", en: "Whose; alone always one’s own, in a team everyone unless said otherwise" }),
    metrics: maybe(list(metricId, limits.metrics, { zh: "只要这些指标，now 里的也一样", en: "Only these metrics, also among those of now" })),
    also: maybe(list(one(parts), 8, { zh: "还要什么", en: "What else" })),
  }),
  output: shape({
    from: day(), to: day(), before: orNull(shape({ from: day(), to: day() }), { zh: "对比的时段；没有完整数字时为 null", en: "The period compared with; null where its numbers aren’t complete" }), who,
    figures: list(figure, limits.metrics), days: maybe(list(day(), limits.days)), now: maybe(list(standing, limits.metrics)), score: maybe(scoreShown),
    folders: maybe(list(folder, limits.folders)), keywords: maybe(list(keyword, limits.keywords)), hours: maybe(list(list(count, 24), 7, { zh: "从星期一开始，每天 24 个数", en: "From Monday on, 24 numbers for each" })),
    pairs: maybe(list(pair, limits.pairs)), people: maybe(list(personRow, limits.people)), coverage,
  }),
  refuses: {
    "no-metric": { zh: "没有这个指标，请先用 metrics.list-definitions 查看。", en: "There is no such metric. See metrics.list-definitions." },
    "no-person": { zh: "团队里没有这个人。", en: "Nobody in the team has this name." },
    "not-by-member": { zh: "这个团队只统计合计。维护者可以在设置里允许按成员查看。", en: "This team counts sums only. A maintainer can allow statistics by member in the settings." },
  },
  replaces: ["team/orbit-notify/operation/notify.stats", "personal/orbit-notify/operation/notify.stats"],
  example: { input: { days: 7, metrics: ["task.done", "metrics.words"], also: ["days"] } },
});
export type Asked = Of<typeof listMetrics.input>;
export type Answer = Of<typeof listMetrics.output>;

export const listDefinitions = operation({
  id: "metrics.list-definitions", feature: "metrics.agent-read", does: "read", agent: "may",
  name: { zh: "查看指标的算法", en: "List how metrics are counted" },
  what: { zh: "列出这里能统计的每个指标：编号、名称、单位和算法。引用数字前先看清它算了什么。", en: "Every metric that can be counted here, with its name, unit and definition. Read what a number counts before quoting it." },
  input: shape({}),
  output: shape({ metrics: list(shape({ metric: metricId, name: saying, unit: saying, how: saying, now: flag({ zh: "是当前状态，不是某天发生的事", en: "How things stand, not what happened on a day" }) }), limits.metrics), catalog: list(catalogEntry, 40, { zh: "36 个标准指标的唯一定义", en: "The single definition of each of the 36 standard metrics" }) }),
  example: { input: {} },
});

// Git's past

export const runCount = operation({
  id: "metrics.run-count", feature: "metrics.git-word-delta", does: "reach", stays: "here", agent: "may", uses: [vaultHistory, workers], when: { device: "computer" },
  name: { zh: "从 Git 补齐统计", en: "Count what Git remembers" },
  what: { zh: "在后台读取 Git 历史中还没统计过的提交，算出每天的写作数字并保存。打开统计时会自动进行；again 会清空已有结果，从头再算。", en: "Reads the commits of Git’s history that haven’t been counted yet and keeps their numbers day by day. Opening the statistics does this by itself; `again` forgets what was counted and begins anew." },
  input: shape({ again: maybe(flag({ zh: "从头再算", en: "Begin anew" })) }),
  progress: shape({ done: count, all: count }),
  output: shape({ commits: count, days: count, from: orNull(day()) }),
  refuses: { unread: { zh: "暂时读不了 Git 历史，已有的数字保持不变。请稍后重试。", en: "Git’s history can’t be read right now. The numbers stay as they are; try again later." } },
  says: ({ again }, language) => language === "zh" ? again ? "从头统计 Git 历史" : "从 Git 补齐统计" : again ? "Count Git’s history anew" : "Count what Git remembers",
  example: { input: {} },
});
/** The numbers of this device have changed although no record did: Git was read, or keywords and hours were counted. */
export const recounted = signal<{ readonly from: Day | null }>({ id: "metrics.recounted", feature: "metrics.incremental", name: { zh: "统计已更新", en: "Numbers were counted again" } });

// Settings

export const byMember = setting({
  id: "metrics.by-member", feature: "metrics.ranking", type: flag(), normal: false, for: "team", level: "advanced", agent: "asks", at: "team/team-ways", order: 40, when: { workspace: "team", role: "maintainer" },
  name: { zh: "按成员统计", en: "Statistics by member" }, what: { zh: "允许在团队统计中查看和对比单个成员的数据。停用时仅显示团队合计，每位成员仍可查看自己的统计数据。", en: "Allows viewing and comparing individual member statistics across the team. When disabled, statistics show the team total while each member can still see their own." },
  says: { on: { zh: "统计里{可以按成员查看和对比}。", en: "The statistics {show and compare single members}." }, off: { zh: "统计里{只显示团队合计}。", en: "The statistics {show only the team as a whole}." } },
  words: [{ zh: "排名 成员对比 活跃度 按人统计", en: "ranking leaderboard compare members per person activity" }],
});
export const shareWriting = setting({
  id: "metrics.share-writing", feature: "metrics.member-scope", type: flag(), normal: true, for: "person", level: "advanced", agent: "asks", at: "general/work", order: 50, when: { workspace: "team" },
  name: { zh: "写作计入团队统计", en: "Include my writing in team stats" }, what: { zh: "将每天的写作字数计入团队合计，不包含笔记路径、标题、正文内容或具体时段。停用后，已保存和尚未发送的字数都会从团队合计中撤回，你自己的统计仍然保留；重新启用后只计入之后的写作。", en: "Adds your daily word counts to the team total without sharing note paths, titles, text, or active hours. Disabling withdraws your already stored and unsent counts from team totals while keeping your own view; enabling it again counts only later writing." },
  says: { on: { zh: "我的写作字数{计入团队合计}。", en: "My words {count for the team}." }, off: { zh: "我的写作字数{只有自己能看到}。", en: "My words {are seen by nobody else}." } },
  words: [{ zh: "隐私 字数 写作统计 不公开", en: "privacy word count hide my writing" }],
});

// The page

export const periods = [7, 30, 90, 365] as const;
export const openStatistics = operation({
  id: "metrics.open", feature: "metrics.statistics", does: "read", agent: "may",
  name: { zh: "打开统计", en: "Open statistics" },
  what: { zh: "打开统计页，可以指定时段、日期和看谁的；只影响这一次打开。", en: "Opens the statistics, with a period, a day and whose they are if you like, for this visit only." },
  input: shape({ days: maybe(whole(1, limits.days, { zh: "最近几天", en: "The last so many days" })), day: maybe(day({ zh: "只看这一天", en: "Only this day" })), who: maybe(who) }),
  output: shape({ shown: one({ here: { zh: "已显示", en: "Shown" }, offered: { zh: "已提示，等本人打开", en: "Offered; the person opens it" } }) }),
  example: { input: { days: 7 }, output: { shown: "here" } },
});
export const statisticsMain = view({ id: "metrics.main", feature: "metrics.statistics", name: { zh: "统计", en: "Statistics" }, icon: "chart-column", place: "main", rank: 60, input: openStatistics.input });

export const metricsModule = contract({
  id: "metrics", name: { zh: "统计", en: "Statistics" }, what: { zh: "统计写作、任务、评论、决策和审阅，每个数字都说明算法。", en: "Counts writing, tasks, comments, decisions and reviews, each number with its definition." },
  collections: [days, myPages, pages], reads: [devices, settings], settings: [byMember, shareWriting],
  signals: [recounted], uses: [workers], operations: {
    explainMetric, forecastMetric, importTeam: oldCountWriter.team, importSolo: oldCountWriter.solo,
    listMetrics, listDefinitions, openStatistics, getPage, listPages, setPage, queryMetric, runCount, updateDays,
  }, points: [counted],
  gives: [way("link", openStatistics, { id: "metrics.link" }), statisticsMain, give(oldKinds, { id: "metrics.old", feature: "metrics.incremental", data: { feature: "metrics.incremental" } }), command(openStatistics, { icon: "chart-column" }), recordRule(pages, (_change, by) => recordAccess(by.maintains)), give(startsWithOrbit, { id: "metrics.start", feature: "metrics.personal-changes", data: null })],
  skill: {
    zh: "使用者问“这周写了多少、完成了什么”时用 metrics.list。引用数字时带上时段；coverage.says 里的说明要一起转达，null 是没有统计到，不是 0。活跃度只反映参与多少，不要拿来评价人。写周报时用 days: 7，任务的具体内容用 task.list 查。",
    en: "Use metrics.list when the person asks how much was written or finished in a time. Quote a number with its period, pass on what coverage.says tells, and never call null zero. The score tells how much somebody took part; don’t judge people by it. For a weekly report ask for 7 days, and take what the tasks were from task.list.",
  },
});
