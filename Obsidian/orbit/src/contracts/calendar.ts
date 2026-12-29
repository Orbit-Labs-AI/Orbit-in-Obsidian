import {
  collection, command, contract, day, dialog, files, flag, give, key, list, maybe, named, one, operation, orNull, point, setting, shape, signal, statusItems, text, view, way, whole, writes,
} from "../kernel/index.ts";
import type { Day, Eye, Key, Name, Of, Revision, Stay } from "../kernel/index.ts";
import type { Act, Mark } from "./detail.ts";
import { projects } from "./project.ts";
import { storedRepeat } from "./repeat.ts";
import { saveAs, surroundings } from "./services.ts";

export const limits = { entries: 10_000, undated: 200, days: 400, title: 300, read: 10_000 } as const;

/** What a date means for the thing that has it. `reminds`: a person is told of it from three days before. */
export const sorts = {
  due: { zh: "截止", en: "Due", reminds: true },
  start: { zh: "可以开始", en: "Can begin", reminds: false },
  closes: { zh: "决策截止", en: "Decide by", reminds: true },
  again: { zh: "再看一次", en: "Look again", reminds: true },
} as const satisfies Record<string, Name & { readonly reminds: boolean }>;
export type Sort = keyof typeof sorts;
const sort = one(Object.fromEntries(Object.entries(sorts).map(([id, { zh, en }]) => [id, { zh, en }])) as Record<Sort, Name>, { zh: "这个日期是什么意思", en: "What the date means" });

const has = {
  item: text<Key>(400, { zh: "哪个条目", en: "The item" }), sort,
  day: orNull(day({ zh: "在哪一天；没有日期时为空", en: "On which day; empty without a date" })),
  time: orNull(text(5, { zh: "几点几分，按这台设备的时间", en: "Hour and minute, as on this device" })),
  title: text(limits.title), under: orNull(text(limits.title, { zh: "所在的项目或父任务", en: "The project or the parent task that it is in" })),
  project: orNull(key("project")), mark: orNull(text<Mark>(20, { zh: "状态", en: "Its state" })),
  over: flag({ zh: "已经结束", en: "It is over" }), mine: flag({ zh: "由使用者处理", en: "It is up to the person" }),
  private: maybe(flag({ zh: "仅自己可见，不发送通知", en: "Private; never included in a notification" })),
  repeat: maybe(storedRepeat),
  revision: orNull(text<Revision>(1_600)),
};
const datedEntry = shape(has);
export type Dated = Of<typeof datedEntry>;

/** `late`: today lies between the two days, so what is still open from before belongs to it as well. */
export interface Span { readonly from: Day; readonly to: Day; readonly today: Day; readonly late: boolean; readonly undated: boolean; readonly visibility?: "shared" | undefined }
export interface DatedSource {
  /** What this module has on a day of the span, one date once; with `undated` also what is open and has none. Writes nothing. */
  read(look: Eye, span: Span): readonly Dated[] | Promise<readonly Dated[]>;
  /** The owner's act that puts it on another day, made when it is dropped there, or why that is not possible here. */
  move?(one: Dated, to: Day, stay: Stay): Act | Name;
}
export const dated = point<Record<never, never>, DatedSource>({ id: "calendar.dated", feature: "calendar.agent-list", name: { zh: "有日期的条目", en: "What has a date" } });

const entry = { entry: text(500, { zh: "日期和条目合在一起的编号", en: "The key of this date of this item" }), source: text(100, { zh: "由谁给出", en: "What gave it" }), ...has };
const listed = shape(entry);
export type Listed = Of<typeof listed>;
const missing = list(shape({ source: text(100), why: text(2_000) }), 50, { zh: "没能读取的来源；列表因此不完整", en: "Sources that could not be read, so the list is not complete" });
export type Missing = Of<typeof missing>;

export const listDated = operation({
  id: "calendar.list", feature: "calendar.agent-list", does: "read", agent: "may",
  name: { zh: "查看日程", en: "List what has a date" },
  what: { zh: "列出两天之间有日期的任务和决策。今天在其中时，更早而仍未完成的也会列出。", en: "Lists tasks and decisions with a date between two days. When today lies between them, what is still open from before is listed too." },
  input: shape({
    from: day({ zh: "从哪一天起", en: "The first day" }), to: day({ zh: "到哪一天为止", en: "The last day" }),
    mine: maybe(flag({ zh: "只列出由使用者处理的", en: "Only what is up to the person" })),
    project: maybe(key("project", { zh: "只列出这个项目的", en: "Only those of this project" })),
    undated: maybe(flag({ zh: "也列出没有日期的未完成任务，最多 200 项", en: "Open tasks without a date as well, 200 at most" })),
  }),
  output: shape({ today: day({ zh: "这台设备上的今天", en: "Today on this device" }), entries: list(listed, limits.entries), all: whole(0, 10_000_000, { zh: "一共有多少条", en: "How many there are in all" }), missing }),
  refuses: { span: { zh: "结束日期不能早于开始日期，一次最多查看 400 天。", en: "The last day can't come before the first, and 400 days are listed at most." } },
  example: { input: { from: "2026-12-28", to: "2027-01-03", mine: true } },
});

// Reminders

export const stages = {
  overdue: { zh: "已逾期", en: "Overdue" }, today: { zh: "今天", en: "Today" }, soon: { zh: "三天内", en: "Within three days" },
} as const satisfies Record<string, Name>;
export type Stage = keyof typeof stages;

const reminder = text(80, { zh: "提醒的编号，来自 calendar.list-reminders；只在当天有效", en: "The key of a reminder, from calendar.list-reminders; it holds for one day" });
const reminding = shape({ reminder, stage: one(stages), read: flag({ zh: "今天已读", en: "Read today" }), ...entry });
export type Reminding = Of<typeof reminding>;
const howMany = { overdue: whole(0, limits.entries), today: whole(0, limits.entries), soon: whole(0, limits.entries), again: whole(0, limits.entries, { zh: "该再看一次的决策", en: "Decisions to look at again" }) };
const counts = shape(howMany);
export type Counts = Of<typeof counts>;

export const listReminders = operation({
  id: "calendar.list-reminders", feature: "calendar.due", does: "read", agent: "may",
  name: { zh: "查看我的提醒", en: "List my reminders" },
  what: { zh: "列出由使用者处理的条目：逾期的在前，然后是今天和三天内的。其他等待处理的事用 inbox.list 查看。", en: "Lists what is up to the person: overdue first, then today and the next three days. Everything else that waits is in inbox.list." },
  input: shape({ day: maybe(day({ zh: "当作哪一天来看；不写就是今天", en: "As it would be on this day; today without it" })) }),
  output: shape({ day: day(), reminders: list(reminding, limits.entries), counts, unread: whole(0, limits.entries, { zh: "今天还没有读的", en: "Those that have not been read today" }), missing }),
  example: { input: {} },
});

/** One record for each person under a digest of who it is. Every name in `read` is a digest of day, item and stage, so nobody else learns from it what somebody has seen. */
export const readReminders = collection({
  id: "calendar.read-reminders", feature: "calendar.acknowledge", name: { zh: "已读的提醒", en: "Reminders that were read" },
  key: { reader: key("reader") },
  fields: { person: text(80), read: named(day(), limits.read, text(80), { zh: "哪条提醒在哪一天读过", en: "Which reminder was read on which day" }) },
  quiet: ["person", "read"],
});
export type ReaderKey = Key<"reader">;

export const markRead = operation({
  id: "calendar.mark-read", feature: "calendar.acknowledge", does: "write", agent: "may",
  name: { zh: "把提醒标为已读", en: "Mark reminders as read" },
  what: { zh: "今天不再提醒这些条目，在使用者的所有设备上都一样。条目本身不变；仍未处理时，明天再提醒。", en: "Says no more about these today, on all devices of the person. The items stay as they are, and what is still open reminds again tomorrow." },
  input: shape({ reminders: list(reminder, limits.read, { zh: "哪些提醒", en: "Which reminders" }) }),
  writes: [writes(readReminders, { create: true, fields: ["read"] })],
  says: ({ reminders }, language) => language === "zh" ? `把 ${reminders.length} 条提醒标为已读` : `Mark ${reminders.length} ${reminders.length === 1 ? "reminder" : "reminders"} as read`,
});

/** What the message of the day says: the name of the thing if there is only one, else how many of each sort. */
export const tells = {
  one: {
    overdue: { zh: "“{title}”已经逾期", en: "“{title}” is overdue" }, today: { zh: "“{title}”今天截止", en: "“{title}” is due today" },
    soon: { zh: "“{title}”{day}截止", en: "“{title}” is due {day}" }, again: { zh: "该再看一次“{title}”了", en: "It is time to look at “{title}” again" },
  },
  many: {
    overdue: { zh: "逾期 {n} 项", en: "{n} overdue" }, today: { zh: "今天截止 {n} 项", en: "{n} due today" },
    soon: { zh: "三天内截止 {n} 项", en: "{n} due within three days" }, again: { zh: "{n} 项决策该再看一次", en: "{n} to look at again" },
  },
} as const satisfies Record<string, Record<keyof Counts, Name>>;

/** Told once for each day on which something reminds. The window says it itself; whoever hears this can say it outside of the window. It carries no title. */
export interface Reminded { readonly day: Day; readonly counts: Counts; readonly only?: Key }
export const reminded = signal<Reminded>({ id: "calendar.reminded", feature: "calendar.reminders", name: { zh: "今天的提醒", en: "The reminders of the day" }, replaces: ["team/orbit-identity/event/orbit-reminders:changed"] });

export const announced = collection({
  id: "calendar.announced", feature: "calendar.reminders", name: { zh: "本机已通知的日期", en: "Day announced on this device" }, place: "device",
  key: { speaker: key("speaker") }, fields: { day: maybe(day()) },
});
export const announce = operation({
  id: "calendar.announce", feature: "calendar.reminders", does: "write", agent: "never", silent: true,
  name: { zh: "记录今天已通知", en: "Remember today's notification" },
  what: { zh: "避免在同一台设备上重复发送当天的通知。", en: "Prevents a second notification on this device today." },
  input: shape({}), output: shape({ first: flag() }), writes: [writes(announced, { create: true, fields: ["day"] })],
});

export const remind = setting({
  id: "calendar.reminders", feature: "calendar.reminders", type: flag(), normal: true, for: "person", level: "main", agent: "may", at: "notify/kinds", order: 10,
  name: { zh: "任务到期提醒", en: "Task due reminders" }, what: { zh: "任务临近截止日期时发送提醒，从截止前三天起每日提醒一次，直至任务完成、取消或调整日期。", en: "Sends daily reminders starting three days before a task's due date until the task is completed, canceled, or rescheduled." },
  says: { on: { zh: "任务到期时，{通知我}。", en: "When a task is due, {tell me}." }, off: { zh: "任务到期时，{不通知我}。", en: "When a task is due, {don't tell me}." } },
  words: [{ zh: "提醒 截止日期 到期 待办 闹钟", en: "reminders due date deadline overdue alerts" }, { zh: "任务快到期了没有提醒我", en: "no reminder for overdue tasks" }],
  replaces: [{ key: "team/orbit-identity/setting/remindersEnabled" }, { key: "personal/orbit-personal/setting/remindersEnabled" }],
});
export const reminderCount = setting({
  id: "calendar.reminder-count", feature: "calendar.dialog", for: "person", level: "advanced", agent: "may", at: "notify/tuning", order: 30, normal: true,
  type: flag(), name: { zh: "状态栏中的提醒数量", en: "Reminder count in the status bar" }, what: { zh: "在电脑的状态栏显示今天未读的提醒数量，点击即可打开收件箱。", en: "Shows the number of unread reminders in the desktop status bar, where you can select it to open the Inbox." },
  says: { on: { zh: "在状态栏{显示提醒数量}。", en: "{Show the reminder count} in the status bar." }, off: { zh: "在状态栏{隐藏提醒数量}。", en: "{Hide the reminder count} in the status bar." } },
  words: [{ zh: "提醒数量 状态栏 我的提醒", en: "number of reminders status bar my reminders" }],
});

const shown = { here: { zh: "已显示", en: "Shown" }, offered: { zh: "已提示，等本人打开", en: "Offered; the person opens it" } } as const;
export const openReminders = operation({
  id: "calendar.open-reminders", feature: "calendar.dialog", does: "read", agent: "may",
  name: { zh: "打开我的提醒", en: "Open my reminders" },
  what: { zh: "打开收件箱，有日期的条目排在前面。关闭收件箱时打开今天的日历。", en: "Opens the Inbox with dated items first, or today in the Calendar if the Inbox is off." },
  input: shape({}), output: shape({ shown: one(shown) }), example: { input: {}, output: { shown: "here" } },
});
const myReminders = command(openReminders, { icon: "bell", replaces: ["team/orbit-identity/command/show-my-reminders", "personal/orbit-personal/command/show-my-reminders"] });
export const reminderStatus = give(statusItems, {
  id: "calendar.reminders", feature: "calendar.dialog", when: { device: "computer" },
  data: { id: "calendar.reminders", feature: "calendar.dialog", name: { zh: "我的提醒", en: "My reminders" }, icon: "bell", opens: myReminders },
});

// The page

export const modes = { month: { zh: "月", en: "Month" }, week: { zh: "周", en: "Week" } } as const satisfies Record<string, Name>;
export const openCalendar = operation({
  id: "calendar.open", feature: "calendar.page", does: "read", agent: "may",
  name: { zh: "打开日历", en: "Open the calendar" },
  what: { zh: "打开日历，可以指定日期、月或周、项目；只影响这一次打开。", en: "Opens the calendar, at a day, as a month or a week and for one project if you like, for this visit only." },
  input: shape({
    day: maybe(day({ zh: "先看到哪一天", en: "The day that is seen first" })), mode: maybe(one(modes, { zh: "一个月或一周", en: "A month or a week" })),
    mine: maybe(flag({ zh: "只看由使用者处理的", en: "Only what is up to the person" })), project: maybe(key("project", { zh: "只看这个项目", en: "Only this project" })),
  }),
  output: shape({ shown: one(shown) }), example: { input: { day: "2026-12-31", mode: "week" }, output: { shown: "here" } },
});
export const calendarMain = view({ id: "calendar.main", feature: "calendar.page", name: { zh: "日历", en: "Calendar" }, icon: "calendar-days", place: "main", rank: 20, input: openCalendar.input });

export const holidays = setting({
  id: "calendar.holidays", feature: "calendar.holidays", type: flag(), normal: true, for: "person", level: "advanced", agent: "may", at: "general/window", order: 40,
  name: { zh: "法定节假日", en: "Chinese holidays" }, what: { zh: "在日历视图中标出中国法定节假日与调休上班日期。仅影响日历显示，不修改任何任务或日程数据。", en: "Marks Chinese public holidays and adjusted workdays in the calendar view. Affects display only and does not alter any tasks or schedules." },
  says: { on: { zh: "日历{标出法定节假日和调休}。", en: "The calendar {marks Chinese holidays and the days worked instead}." }, off: { zh: "日历{不标出法定节假日}。", en: "The calendar {doesn't mark Chinese holidays}." } },
  words: [{ zh: "节假日 放假 调休 补班 休 班", en: "public holidays days off adjusted workdays China" }],
});

// A declaration without its handler does not compile, so what is still to build stands apart. Each piece moves its own into calendarModule; the last one removes this.

export const toBuild = {
  page: {
    operations: { openCalendar }, settings: [holidays],
    gives: [calendarMain, command(openCalendar, { icon: "calendar-days" }), way("link", openCalendar, { id: "calendar.link" })],
  },
} as const;

export const exportScopes = {
  all: { zh: "全部日程", en: "All dates" },
  mine: { zh: "只导出我的", en: "Only mine" },
  project: { zh: "单个项目", en: "One project" },
} as const satisfies Record<string, Name>;
export type ExportScope = keyof typeof exportScopes;

export const exportPlaces = {
  disk: { zh: "另存为文件", en: "Saved via Save as" },
  vault: { zh: "保存到仓库", en: "Saved in the vault" },
} as const satisfies Record<string, Name>;
export type ExportPlace = keyof typeof exportPlaces;

export const exportCalendar = operation({
  id: "calendar.export", feature: "calendar.file", does: "reach", agent: "may",
  name: { zh: "把日程存为 .ics 文件", en: "Save the calendar as an .ics file" },
  what: {
    zh: "把最近 30 天起有日期的任务和决策存为 .ics 文件，可选全部、仅自己处理或单个项目；私密条目从不写入，结果会说明排除了多少项。",
    en: "Saves tasks and decisions with a date from 30 days ago on as an .ics file: all, only mine or one project. Private items are never included, and the answer says how many stayed out.",
  },
  input: shape({
    scope: one(exportScopes, { zh: "导出范围", en: "What to include" }),
    project: maybe(key("project", { zh: "只导出这个项目（scope 为 project 时必填）", en: "Only this project (required when scope is project)" })),
  }),
  output: shape({
    saved: flag({ zh: "是否已写出文件；取消另存为时为否", en: "Whether a file was written; false when Save as was cancelled" }),
    place: one(exportPlaces, { zh: "文件保存的位置类型", en: "Where the file was saved" }),
    path: orNull(text(4_000, { zh: "保存后的文件路径；取消时为空", en: "Saved file path, or null if cancelled" })),
    count: whole(0, limits.entries, { zh: "写入文件的日程条数", en: "Number of dated items written" }),
    excluded: whole(0, limits.entries, { zh: "因仅自己可见而未写入的条数", en: "Number of private items left out" }),
    missing,
  }),
  refuses: {
    "no-project": { zh: "请选择一个项目。", en: "Choose a project." },
    "no-destination": { zh: "这台设备无法保存日程文件。", en: "This device cannot save a calendar file." },
    "not-written": { zh: "无法写入日程文件，请再试一次。", en: "Could not save the calendar file. Try again." },
  },
  says: ({ scope }, language) => {
    if (language === "zh") return scope === "mine" ? "把我的日程存为 .ics 文件" : scope === "project" ? "把项目日程存为 .ics 文件" : "把日程存为 .ics 文件";
    return scope === "mine" ? "Save my calendar as an .ics file" : scope === "project" ? "Save the project calendar as an .ics file" : "Save the calendar as an .ics file";
  },
  example: { input: { scope: "all" } },
});

export const exportDialog = dialog({
  id: "calendar.export-dialog", feature: "calendar.file", name: exportCalendar.name, icon: "download", size: "small",
  main: exportCalendar,
  input: shape({
    scope: maybe(one(exportScopes)),
    project: maybe(key("project")),
  }),
});
const exportCommand = command(exportCalendar, { icon: "download" });

export const calendarModule = contract({
  id: "calendar", name: { zh: "日历与提醒", en: "Calendar and reminders" }, what: { zh: "把有日期的任务和决策放到各自的日子上，到时提醒你。", en: "Puts what has a date on its day, and reminds you in time." },
  uses: [files, saveAs, surroundings], reads: [projects],
  operations: { announce, exportCalendar, listDated, listReminders, markRead, openReminders }, collections: [announced, readReminders], points: [dated],
  alarms: true, signals: [reminded], settings: [reminderCount, remind], gives: [exportCommand, exportDialog, myReminders, reminderStatus],
  skill: {
    zh: "使用者问某天、某周有什么安排时用 calendar.list；只问“我有什么要处理”时用 inbox.list。改日期用条目自己的操作，例如 task.update。",
    en: "Use calendar.list when the person asks what a day or a week holds, and inbox.list when he only asks what there is to do. Change a date with the operation of the item, such as task.update.",
  },
});
