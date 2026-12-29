import {
  collection, command, contract, day, files, flag, give, key, list, maybe, moment, named, one, operation, orNull, point, shape, text, view, way, whole, writes,
} from "../kernel/index.ts";
import type { Eye, Key, Name, Of, Setting, Stay } from "../kernel/index.ts";
import { comments, threads } from "./comment.ts";
import { decisions } from "./decision.ts";
import type { Act as Press } from "./detail.ts";
import { registeredFiles } from "./document.ts";
import { projects } from "./project.ts";
import { reviews } from "./review.ts";
import { vaultHistory } from "./services.ts";
import { tasks } from "./task.ts";
import { runs } from "./transfer.ts";

export const limits = { page: 50, most: 500, title: 300, path: 1_000, days: 120, notes: 5_000, entries: 10_000, arrived: 1_000_000, sources: 50 } as const;

// What has happened: the one place where it is read

/** Where a change was made. An agent stands in `by`. An edit of a note is no act of Orbit, so only its way into the vault is known: in a team that is `away` for what came by sync. */
export const origins = {
  here: { zh: "这台设备", en: "This device" }, mine: { zh: "你的其他设备", en: "Your other devices" },
  others: { zh: "其他人", en: "Other people" }, away: { zh: "另一台设备", en: "Another device" }, outside: { zh: "Orbit 之外", en: "Outside Orbit" },
} as const satisfies Record<string, Name>;
export type Origin = keyof typeof origins;

const person = text(80), agent = orNull(text(80));
const has = {
  line: text(300, { zh: "这一条的编号，所有来源中只有一条用它", en: "The key of this line, which no other source uses for another one" }),
  at: moment({ zh: "什么时候，按当时那台设备的时钟", en: "When, by the clock of the device where it was done" }),
  by: orNull(shape({ person, agent }), { zh: "谁做的；Agent 与它代表的人写在一起，不知道时为空。Orbit 还不认识的提交作者写成 git: 加上他在 Git 中的名字", en: "Who did it, an agent together with the person he works for; empty if it isn’t known. An author of a commit whom Orbit doesn’t know stands as git: and the name he gave Git" }),
  from: one(origins),
  event: text(100, { zh: "哪一种事，如 task.finished、comment.created；点号前是模块", en: "What kind of thing it is, such as task.finished or comment.created; the part before the dot is the module" }),
  says: shape({ zh: text(300), en: text(300) }, { zh: "发生了什么", en: "What happened" }),
  item: orNull(text<Key>(400, { zh: "哪个条目", en: "The item" })), part: orNull(text<Key>(400, { zh: "条目中的哪一处，如讨论中的一条评论", en: "Which part of the item, such as one comment of a thread" })),
  path: orNull(text(limits.path, { zh: "哪篇笔记或哪个文件", en: "The note or file" })),
  title: text(limits.title), under: orNull(text(limits.title, { zh: "所在的项目、笔记、条目或文件夹", en: "The project, note, item or folder that it is in" })),
  place: orNull(text(limits.path, { zh: "属于哪个项目（编号）或文件夹；可以用作 where", en: "The key of the project or the folder that it belongs to, as `where` takes it" })),
  times: whole(1, 1_000_000, { zh: "这一条代表几次：同一天里对同一条目的连续几次，或同一人一口气改动的五篇以上笔记，这时 path 是它们共同的文件夹", en: "How many this line stands for: several in a row on one item on the same day, or five and more notes that one person or agent changed in one go; `path` is then the folder they share" }),
  first: orNull(moment({ zh: "其中的第一次", en: "The first of them" })),
  concerns: flag({ zh: "别人或 Agent 动了与使用者有关的东西：由他新建，或写着他的名字", en: "Somebody else or an agent did it to something of the person: he made it, or it names him" }),
  fresh: flag({ zh: "上次查看之后才到这台设备", en: "It has come to this device since the last visit" }),
  private: flag({ zh: "只有本人能看到", en: "Only the person can see it" }),
};
const happenedLine = shape(has);
export type Happened = Of<typeof happenedLine>;

export interface Ask {
  /** Only what stands after this place in the order: later `at` first, then `line` from z to a. */
  readonly before: { readonly at: string; readonly line: string } | null;
  /** Nothing from before this moment. */
  readonly until: string | null;
  readonly record: Key | null;
  /** The last visit of this person on this device. */
  readonly visit: { readonly arrived: string; readonly at: string } | null;
  /** Somebody looks, so that the commits of Git may be read. Without it no program starts. */
  readonly git: boolean;
  readonly most: number;
}
export interface Found {
  /** In that order, without a gap, at most `most`. */
  readonly lines: readonly Happened[];
  /** It has nothing older. */
  readonly end: boolean;
  /** How far it has read where that is further than its last line: it knows of nothing between the two. */
  readonly reached?: { readonly at: string; readonly line: string };
  /** Everything since this moment is here; null if nothing is missing. */
  readonly since: string | null;
}
/** Whoever knows of something that has happened reads it here when somebody asks, and not before. It writes nothing. An agent gets no line that is private. */
export interface HappenedSource {
  read(look: Eye, ask: Ask): Found | Promise<Found>;
  /** What a press does where it isn’t the item or the note that opens. */
  opens?(one: Happened, stay: Stay): Press | null;
}
/** `name` stands above the list where it can't be read. `tells`: the setting that decides whether notify tells of its lines that concern the person. Without it none of them is told. */
export const happened = point<{ readonly name: Name; readonly tells?: Setting<boolean> }, HappenedSource>({ id: "activity.happened", feature: "activity.timeline", name: { zh: "发生过的事", en: "What has happened" } });

// What this device keeps

/** One record: what was here when the person last looked. */
export const here = collection({
  id: "activity.here", feature: "activity.visit", name: { zh: "上次查看动态", en: "The last visit to Activity" }, place: "device",
  key: { here: key("here") }, fields: { arrived: maybe(text(limits.arrived)), visited: maybe(moment()) },
});
export const thisDevice = "here:activity" satisfies Key<"here">;

export const noteChanges = {
  created: { zh: "新建了笔记", en: "Created" }, changed: { zh: "修改了笔记", en: "Edited" }, moved: { zh: "移动或改名", en: "Moved or renamed" }, deleted: { zh: "删除了笔记", en: "Deleted" },
  attached: { zh: "添加了附件", en: "Added a file" },
} as const satisfies Record<string, Name>;
/**
 * Edits of notes are no acts of Orbit, so nobody else keeps them. One record for each day, one member for each note and hand: `here Projects/Delta.md`, `here/alphaino Projects/Delta.md`.
 * `began` stands only where the whole record begins, `noted` on the day up to which everything is noted. Both stand here because one change can write only one collection of a device.
 * A day without `date` is forgotten. The device writes the whole collection anew each time, so it holds only what can't be told from the key.
 */
export const noteDays = collection({
  id: "activity.notes", feature: "activity.personal-log", name: { zh: "笔记修改日志", en: "Changes of notes" }, place: "device", most: limits.days,
  key: { day: key("day") },
  fields: {
    date: maybe(day()), began: maybe(moment()), noted: maybe(moment()),
    notes: named(shape({
      is: one(noteChanges), last: moment(), arrived: moment(), first: maybe(moment()), times: maybe(whole(2, 1_000_000)),
      was: maybe(text(limits.path, { zh: "原来的路径", en: "Its path before" })),
    }), limits.notes, text(limits.path + 750)),
  },
});

export const noteChanged = operation({
  id: "activity.note-changes", feature: "activity.personal-log", does: "write", silent: true, agent: "never",
  name: { zh: "记下笔记的修改", en: "Note which notes have changed" },
  what: { zh: "在这台设备上按天记下哪些笔记改过、改动从哪里来；不记内容，只保留最近 120 个使用日，总共不超过 10,000 条。", en: "Notes on this device, day by day, which notes have changed and where the change came from. It keeps no text, and only the last 120 days on which Obsidian was open, with no more than 10,000 entries in all." },
  input: shape({
    changes: list(shape({ path: text(limits.path), is: one(noteChanges), from: one(["here", "mine", "away", "outside"]), at: moment(), was: maybe(text(limits.path)), agent: maybe(text(80, { zh: "这台设备上的哪个 Agent", en: "Which agent on this device" })) }), limits.notes),
    noted: moment({ zh: "到什么时候为止都已记下", en: "Everything up to this moment is noted" }),
    began: maybe(moment({ zh: "带来更早的日志时：它从什么时候开始", en: "When a record from before is brought over: where it begins" })),
  }),
  writes: [writes(noteDays, { create: true, fields: ["date", "began", "noted", "notes"] })],
});
export const markSeen = operation({
  id: "activity.mark-seen", feature: "activity.visit", does: "write", silent: true, agent: "may",
  name: { zh: "全部标为已看", en: "Mark everything as seen" },
  what: { zh: "记住这台设备上看到了哪里；之后到达的才算新的。", en: "Remembers on this device what has been seen. Only what comes later counts as new." },
  input: shape({ arrived: text(limits.arrived, { zh: "activity.list 给出的位置", en: "The position that activity.list gave" }) }),
  writes: [writes(here, { create: true, fields: ["arrived", "visited"] })],
  refuses: { "not-looked": { zh: "只有本人看过的才算已看", en: "Only what the person has looked at himself counts as seen" } },
});

// Reading it

export const periods = {
  fresh: { zh: "上次查看之后", en: "Since your last visit" }, today: { zh: "今天", en: "Today" }, week: { zh: "最近 7 天", en: "The last 7 days" }, month: { zh: "最近 30 天", en: "The last 30 days" }, all: { zh: "全部", en: "Everything" },
} as const satisfies Record<string, Name>;
export type Period = keyof typeof periods;
export const groupings = { day: { zh: "按日期", en: "By day" }, who: { zh: "按来源", en: "By who did it" }, where: { zh: "按文件夹或项目", en: "By folder or project" } } as const satisfies Record<string, Name>;
export type Grouping = keyof typeof groupings;

const filters = {
  period: maybe(one(periods, { zh: "哪段时间；不写就是全部", en: "Which time; everything without it" })),
  who: maybe(list(text(170), limits.sources, { zh: "谁做的：me（本人亲自）、mine（本人的其他设备）、agents、others、outside，或答案中 who 给出的 id", en: "Who did it: me (the person himself), mine (his other devices), agents, others, outside, or an id from `who` in the answer" })),
  what: maybe(list(text(100), limits.sources, { zh: "哪些模块或哪种事，如 task、task.finished、document", en: "Which modules or kinds, such as task, task.finished or document" })),
  where: maybe(text(limits.path, { zh: "哪个文件夹，或哪个项目的编号", en: "A folder, or the key of a project" })),
  search: maybe(text(200, { zh: "标题、位置或名字里的文字", en: "Words in the title, the place or the name" })),
  concerns: maybe(flag({ zh: "只看与使用者有关的", en: "Only what concerns the person" })),
  own: maybe(flag({ zh: "false 时不列使用者亲手做的；不写则都列出", en: "false leaves out what the person did with his own hands; without it that is listed too" })),
};
const listed = shape({ ...has, source: text(100, { zh: "由谁给出", en: "What gave it" }) });
export type Listed = Of<typeof listed>;

export const listActivity = operation({
  id: "activity.list", feature: "activity.timeline", does: "read", agent: "may",
  name: { zh: "查看动态", en: "List what has happened" },
  what: { zh: "从新到旧列出笔记、任务、评论和决策上发生过的事：谁、什么时候、做了什么。想知道某一处怎么改的，用 history 读取那篇笔记的版本。", en: "Lists what has happened to notes, tasks, comments and decisions, newest first: who, when and what. To see how a text was changed, read the versions of that note with history." },
  input: shape({
    ...filters, record: maybe(text<Key>(400, { zh: "只看这个条目", en: "Only this item" })), since: maybe(moment({ zh: "只看这之后的", en: "Only what came after this" })),
    before: maybe(text(400, { zh: "上一次答案的 next，接着往前读", en: "`next` of the last answer, to read on from there" })), limit: maybe(whole(1, limits.most, { zh: "最多几条，不写是 50", en: "How many at most, 50 without it" })),
    each: maybe(flag({ zh: "同一条目的连续几次也逐条列出，不合并", en: "Every single one, also where several in a row would make one line" })),
    soon: maybe(flag({ zh: "不等慢的来源，它们列在 missing 里", en: "Don't wait for slow sources; they are named in `missing`" })),
    git: maybe(flag({ zh: "也读 Git 的提交，会启动程序；有人在看时才用。Agent 不写时为 true，其他情况为 false", en: "Read the commits of Git too, which starts a program: only while somebody looks. Without it true for an agent, false for everybody else" })),
  }),
  output: shape({
    lines: list(listed, limits.most), next: orNull(text(400)),
    who: list(shape({ id: text(170), person: orNull(person), agent }), 1_000, { zh: "这段时间里都有谁", en: "Everybody who did something in this time" }),
    what: list(shape({ event: text(100), name: shape({ zh: text(300), en: text(300) }) }), 300, { zh: "这段时间里有哪几种事", en: "The kinds of things that happened in this time" }),
    since: orNull(moment({ zh: "这之后的记录完整；为空时没有缺失", en: "Everything after this is here; empty if nothing is missing" })),
    partial: flag({ zh: "有些改动还没到达这台设备，或无法读取", en: "Some changes haven't reached this device or can't be read" }),
    arrived: text(limits.arrived), missing: list(shape({ source: text(100), why: text(2_000), late: flag({ zh: "还在读取", en: "It is still being read" }) }), limits.sources, { zh: "没能读取的来源；列表因此不完整", en: "Sources that could not be read, so the list is not complete" }),
  }),
  example: { input: { period: "today", limit: 20 } },
});

export const openActivity = operation({
  id: "activity.open", feature: "activity.timeline", does: "read", agent: "may",
  name: { zh: "打开动态", en: "Open Activity" },
  what: { zh: "打开动态页，可以指定时间、人、内容和位置；只影响这一次打开。", en: "Opens Activity, for a time, a person, a kind or a place if you like, for this visit only." },
  input: shape(filters),
  output: shape({ shown: one({ here: { zh: "已显示", en: "Shown" }, offered: { zh: "已提示，等本人打开", en: "Offered; the person opens it" } }) }),
  example: { input: { period: "fresh" }, output: { shown: "here" } },
});
export const activityMain = view({
  id: "activity.main", feature: "activity.timeline", name: { zh: "动态", en: "Activity" }, icon: "activity", place: "main", type: "orbit-notify-bulletin", rank: 50, input: openActivity.input,
  replaces: ["team/orbit-notify/view/orbit-notify-bulletin", "personal/orbit-notify/view/orbit-notify-activity"],
});

export const activityModule = contract({
  id: "activity", name: { zh: "动态", en: "Activity" }, what: { zh: "按时间列出仓库里发生过的事，标出你上次查看之后的新变化。", en: "Shows what has happened in the vault, one thing after the other, and marks what is new since your last visit." },
  /** Notes change while nobody has opened Activity. */
  alarms: true, uses: [files, vaultHistory],
  collections: [here, noteDays],
  operations: { listActivity, markSeen, noteChanged, openActivity },
  /** What its lines are about. Whoever brings old records over has to stand here, or they can't be told of. */
  reads: [comments, decisions, projects, registeredFiles, reviews, runs, tasks, threads],
  points: [happened],
  gives: [
    give(happened, { id: "activity.acts", feature: "activity.timeline", data: { name: { zh: "Orbit 里的操作", en: "What was done in Orbit" } } }),
    give(happened, { id: "activity.commits", feature: "activity.history-catchup", data: { name: { zh: "Git 历史", en: "The history of Git" } } }),
    way("link", openActivity, { id: "activity.link" }),
    activityMain,
    give(happened, { id: "activity.notes", feature: "activity.personal-log", data: { name: { zh: "笔记的修改", en: "Changes of notes" } } }),
    command(openActivity, { icon: "activity", replaces: ["team/orbit-notify/command/open-bulletin", "personal/orbit-notify/command/open-activity"] }),
    give(happened, { id: "activity.records", feature: "activity.partial-history", data: { name: { zh: "从旧版带来的记录", en: "Records brought over from the old version" } } }),
  ],
  skill: {
    zh: "使用者问“最近有什么变化”“我不在时发生了什么”“这个 Agent 今天做了什么”时用 activity.list。它只说发生过什么；等他处理的事用 inbox.list，某天有什么安排用 calendar.list。答案里 since 有值或 missing 不为空时，要告诉他记录从什么时候起才完整、缺了哪一部分。",
    en: "Use activity.list when the person asks what has changed, what happened while he was away, or what an agent has done today. It says only what has happened: what waits for him is in inbox.list, what a day holds in calendar.list. If the answer has `since` or anything in `missing`, tell him from when on the record is complete, or which part of it is missing.",
  },
});
