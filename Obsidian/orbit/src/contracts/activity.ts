import {
  collection, command, contract, day, files, flag, give, key, list, maybe, moment, named, one, operation, orNull, setting, shape, text, view, way, whole, writes,
} from "../kernel/index.ts";
import type { Key, Name, Of } from "../kernel/index.ts";
import { places } from "./access.ts";
import { comments, threads } from "./comment.ts";
import { conflicts } from "./conflict.ts";
import { decisions } from "./decision.ts";
import { registeredFiles } from "./document.ts";
import { agent, happened, has, limits, person } from "./happened.ts";
import { moves } from "./lifecycle.ts";
import { projects } from "./project.ts";
import { reviews } from "./review.ts";
import { vaultHistory } from "./services.ts";
import { tasks } from "./task.ts";
import { oldKinds, oldWriter } from "./old-records.ts";
import { deviceTakers, oldDevice, runs, taken } from "./transfer.ts";

export { happened, limits, origins } from "./happened.ts";
export type { Ask, Found, Happened, HappenedSource, Origin } from "./happened.ts";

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
export const taskChanges = collection({
  id: "activity.task-changes", feature: "activity.partial-history", name: { zh: "旧版任务动态", en: "Earlier task activity" },
  key: { change: key("task-change") }, oldRights: {},
  replaces: [
    "personal/orbit-personal/record/Orbit/data/history/<YYYY-MM>/<device>.jsonl",
    "team/orbit-identity/record/Collaboration/log/history/<uuid>.json",
    "team/orbit-identity/record/Collaboration/log/packs/history/<uuid>.json",
  ],
  fields: { task: maybe(tasks.key.key), event: one(["task.created", "task.updated", "task.finished", "task.submitted", "task.deleted", "task.restored", "task.moved"]) },
});
export const taskChangeWriter = oldWriter(taskChanges, "activity.partial-history");

export const takeOver = operation({
  id: "activity.take-over", feature: "activity.personal-log", does: "write", silent: true, agent: "never", uses: [oldDevice],
  name: { zh: "接管本机的笔记动态", en: "Import this device’s note activity" },
  what: { zh: "读取本机个人版的修改日志，保留原日期和已有动态，不修改旧文件。", en: "Read this device’s Personal change log, keeping original dates, current activity and the source file." },
  input: shape({}), output: taken, writes: noteChanged.writes,
  says: (_, language) => language === "zh" ? "接管本机的笔记动态" : "Import this device’s note activity",
});

export const markSeen = operation({
  id: "activity.mark-seen", feature: "activity.visit", does: "write", silent: true, agent: "may",
  name: { zh: "全部标为已看", en: "Mark everything as seen" },
  what: { zh: "记住这台设备上看到了哪里；之后到达的才算新的。", en: "Remembers on this device what has been seen. Only what comes later counts as new." },
  input: shape({ arrived: text(limits.arrived, { zh: "activity.list 给出的位置", en: "The position that activity.list gave" }) }),
  writes: [writes(here, { create: true, fields: ["arrived", "visited"] })],
  refuses: { "not-looked": { zh: "只有本人看过的才算已看", en: "Only what the person has looked at themselves counts as seen" } },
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
  who: maybe(list(text(170), limits.sources, { zh: "谁做的：本人、自己的其他设备、Agent、其他人、外部来源，或上次查询返回的人员编号", en: "Who did it: me (the person himself), mine (his other devices), agents, others, outside, or an id from `who` in the answer" })),
  what: maybe(list(text(100), limits.sources, { zh: "哪些模块或哪种事，如任务、任务完成、笔记", en: "Which modules or kinds, such as task, task.finished or document" })),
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
  what: { zh: "从新到旧列出笔记、任务、评论和决策上发生过的事：谁、什么时候、做了什么。想知道某一处怎么改的，用 history 读取那篇笔记的版本。", en: "Lists what has happened to notes, tasks, comments and decisions, newest first: who, when and what. To see how a text was changed, read the versions of that note with `history`." },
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

export const openOnStart = setting({
  id: "activity.open-on-start", feature: "activity.startup", for: "device", level: "advanced", agent: "may", at: "notify/tuning", order: 40, type: flag(), normal: false,
  name: { zh: "启动时打开新动态", en: "Open new activity on start" },
  what: { zh: "在这台设备启动同步后，有上次查看之后的新变化时打开动态页。", en: "Opens Activity on this device after startup sync when there is something new since your last visit." },
  says: {
    on: { zh: "这台设备启动后有新动态时，{打开动态页}。", en: "When this device starts with new activity, {open Activity}." },
    off: { zh: "这台设备启动时，{不自动打开动态页}。", en: "When this device starts, {don’t open Activity automatically}." },
  },
  words: [
    { zh: "动态 启动 自动打开 新动态", en: "activity startup auto open new activity" },
    { zh: "打开软件就看最近变化", en: "open recent changes on launch" },
  ],
});

export const activityModule = contract({
  id: "activity", name: { zh: "动态", en: "Activity" }, what: { zh: "按时间列出仓库里发生过的事，标出你上次查看之后的新变化。", en: "Shows what has happened in the vault, one thing after the other, and marks what is new since your last visit." },
  /** Notes change while nobody has opened Activity. */
  alarms: true, uses: [files, vaultHistory],
  collections: [here, noteDays, taskChanges],
  operations: { importTeam: taskChangeWriter.team, importSolo: taskChangeWriter.solo, listActivity, markSeen, noteChanged, openActivity, takeOver },
  settings: [openOnStart],
  /** What its lines are about. Whoever brings old records over has to stand here, or they can't be told of. */
  reads: [comments, conflicts, decisions, moves, places, projects, registeredFiles, reviews, runs, tasks, threads],
  points: [happened],
  gives: [
    give(happened, { id: "activity.acts", feature: "activity.timeline", data: { name: { zh: "Orbit 里的操作", en: "What was done in Orbit" } } }),
    give(happened, { id: "activity.commits", feature: "activity.history-catchup", data: { name: { zh: "Git 历史", en: "The history of Git" } } }),
    way("link", openActivity, { id: "activity.link" }),
    activityMain,
    give(happened, { id: "activity.notes", feature: "activity.personal-log", data: { name: { zh: "笔记的修改", en: "Changes of notes" } } }),
    give(oldKinds, { id: "activity.old", feature: "activity.partial-history", data: { feature: "activity.partial-history" } }),
    command(openActivity, { icon: "activity", replaces: ["team/orbit-notify/command/open-bulletin", "personal/orbit-notify/command/open-activity"] }),
    give(happened, { id: "activity.records", feature: "activity.partial-history", data: { name: { zh: "从旧版带来的记录", en: "Records brought over from the old version" } } }),
    give(deviceTakers, { id: takeOver.id, feature: "activity.personal-log", data: { name: takeOver.name, take: takeOver } }),
  ],
  skill: {
    zh: "使用者问“最近有什么变化”“我不在时发生了什么”“这个 Agent 今天做了什么”时用 activity.list。它只说明发生过什么；待处理的事项用 inbox.list，某天的安排用 calendar.list。答案里 since 有值或 missing 不为空时，要告知记录从什么时候起完整以及缺少哪一部分。",
    en: "Use activity.list when the person asks what has changed, what happened while they were away, or what an agent has done today. It says only what has happened: what waits for them is in inbox.list, what a day holds in calendar.list. If the answer has `since` or anything in `missing`, tell them from when the record is complete or which part of it is missing.",
  },
});
