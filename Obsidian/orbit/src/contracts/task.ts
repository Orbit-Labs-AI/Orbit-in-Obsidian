import { anchorModule, anchors, createAnchor, passages as anchorPassages, selection as anchorSelection, type AnchorKey, type Evidence, type FileKey, type PersonId } from "./anchor.ts";
import { ensureFile, fileRegister, registeredFiles, type FileRegister } from "./document.ts";
import { managedNotes, noteRegions } from "./docmodel.ts";
import { itemRules } from "./comment-items.ts";
import { itemSources } from "./search.ts";
import { at as boxAt, checkboxes, listCheckboxes, makeNoteTask, readSource, reconcileNote, takeLine, updateCheckbox, writeLine, writePage } from "./task-notes.ts";
import { followers, followWords } from "./compose-follow.ts";
import { dated } from "./calendar.ts";
import { noteMarks } from "./editor.ts";
import { eraseDependents } from "./erase.ts";
import { acts as componentActs, kinds as componentKinds, nameSources as componentNames, noteAct } from "./component.ts";
import { reference } from "./reference.ts";
import { createProject, noPerson, projects } from "./project.ts";
import { oldKinds, oldWriter } from "./old-records.ts";
import {
  collection, command, contract, dialog, digest, give, day, each, either, event, flag, key, list, long, maybe, moment, named, number, one, operation, orNull, patch, point, setting, shape, text, way, whole, writes,
} from "../kernel/index.ts";
import type { By, Eye, FieldOf, Item, Key, Language, Look, Name, Of, Patch, Rec, Revision, Stay, Stop, Tx, Type, Watch } from "../kernel/index.ts";
import { repeat, storedRepeat } from "./repeat.ts";
import { act, detailModule, itemKind, items, openNew, parts as itemParts, tabs, unitOf } from "./detail.ts";
import { clipboard } from "./services.ts";
import { progress as progressPoint, waiting as waitingPoint } from "./inbox.ts";
import { counted, units, type Metric } from "./metrics.ts";

export type TaskKey = Key<"task">;
export type { AnchorKey, FileKey };
export type ThreadKey = Key<"thread">;
export type RunKey = Key<"run">;

export const statuses = {
  backlog: { zh: "待规划", en: "Backlog" }, todo: { zh: "待处理", en: "Todo" }, "in-progress": { zh: "进行中", en: "In progress" },
  "in-review": { zh: "待验收", en: "Awaiting acceptance" }, done: { zh: "已完成", en: "Done" }, canceled: { zh: "已取消", en: "Canceled" },
} as const satisfies Record<string, Name>;
export type Status = keyof typeof statuses;
export const priorities = {
  none: { zh: "无", en: "None" }, low: { zh: "低", en: "Low" }, medium: { zh: "中", en: "Medium" }, high: { zh: "高", en: "High" }, urgent: { zh: "紧急", en: "Urgent" },
} as const satisfies Record<string, Name>;
export type Priority = keyof typeof priorities;

export const limits = { title: 300, description: 200_000, words: 20_000, passage: 2_000, members: 100, levels: 8, atOnce: 1_000, page: 10, trash: 5_000, places: 10_000, pageBytes: 4_000, firstWords: 4_000, profileBytes: 64_000 } as const;

const person = text<By["person"]>(80);
const agent = text<NonNullable<By["agent"]>["id"]>(80);
const task = key("task"), file = key("file");
const prerequisite = key(["task", "decision", "review", "github"]);
const relative = key(["task", "decision", "github"]);
export type Prerequisite = Of<typeof prerequisite>;
export type Related = Of<typeof relative>;

export const assignee = either(shape({ to: one(["person"]), person }), shape({ to: one(["agent"]), person, agent }));
export type Assignee = Of<typeof assignee>;

const device = maybe(text(100));
const stored = either(shape({ to: one(["person"]), person, device }), shape({ to: one(["agent"]), person, agent, device }));
export type StoredAssignee = Of<typeof stored>;
export const nameOfAssignee = (one: StoredAssignee): string => {
  const id = one.person === "me" ? `me:${one.device ?? ""}` : one.person;
  return `${id.length}:${id}${one.to === "agent" ? "/" + one.agent : ""}`;
};

export const target = either(
  shape({ to: one(["person"]), person }), shape({ to: one(["agent"]), person, agent }), shape({ to: one(["group"]), group: text(80) }), shape({ to: one(["everyone"]) }),
  shape({ to: one(["file"]), file }), shape({ to: one(["place"]), place: text(400) }), shape({ to: one(["item"]), item: text(200) }), shape({ to: one(["tool"]), tool: text(200) }),
);

const home = shape({
  file, as: one(["line", "note"]),
  at: text(400, { zh: "那一行的位置；写上编号之前靠它找到", en: "Place of the line, by which it is found until it carries its ID" }),
  words: text(limits.passage),
});
export type Home = Of<typeof home>;

export const passage = shape({ anchor: key("anchor"), words: text(limits.passage) });
export type Passage = Of<typeof passage>;
export const passageInput = either(passage, anchorSelection);
export type PassageInput = Of<typeof passageInput>;

export const tasks = collection({
  id: "task.tasks", feature: "task.record", name: { zh: "任务", en: "Tasks" },
  key: { key: task }, shownAs: "title",
  fields: {
    title: text(limits.title, { zh: "要做什么", en: "What is to be done" }),
    description: long(limits.description, { zh: "具体要求和完成的标准；其中的复选框就是清单", en: "What exactly, and how one knows that it is done; its checkboxes are the checklist" }),
    names: named(target, 200, text(200), { zh: "标题和说明里每个 @ 指谁；按文字和对象共同记名", en: "Append only, keyed by mention.meantKey(words, target)" }),
    status: one(statuses, { zh: "做到哪一步", en: "How far it is" }),
    oldFinish: maybe(shape({ at: moment(), person: orNull(text(80)) }, { zh: "旧记录里最后一次完成任务的时间和完成人", en: "When and by whom the task was last finished in the old store" })),
    accepted: maybe(flag({ zh: "已由人验收", en: "Accepted by a person" })),
    priority: one(priorities, { zh: "时间不够时先做哪个", en: "What comes first when there is not time for all" }),
    tags: each(text(100), limits.members, { zh: "便于查找的词", en: "Words by which it is found" }),
    parent: maybe(key("task", { zh: "它是哪项任务的一部分", en: "What it is a part of" })),
    project: maybe(key("project", { zh: "自己的项目；不写就随父任务", en: "Its own project; without one it is in that of its parent" })),
    beforeMove: maybe(key("project", { zh: "仅在离线移动成环时保留原项目", en: "Previous project, used only where concurrent moves close a circle" })),
    rank: text(200, { zh: "手动顺序", en: "Order by hand" }),
    prerequisites: each(prerequisite, limits.members, { zh: "要先完成什么", en: "What has to be finished before it can begin" }),
    related: each(relative, limits.members, { zh: "还值得了解什么，不必等它", en: "What else one should know, without waiting for it" }),
    files: each(file, limits.members, { zh: "涉及哪些笔记和附件，在哪里做", en: "Notes and files that it is about, or in which the work is done" }),
    home: maybe(home),
    passages: each(passage, limits.members, one => one.anchor, { zh: "由哪些原文而来", en: "Passages that it was made from or points to" }),

    start: maybe(day({ zh: "从哪天起可以做", en: "The day from which it can be done" })),
    due: maybe(day({ zh: "最晚哪天完成", en: "The day by which it should be done" })),
    estimate: maybe(number(0, 1_000, { zh: "预计几个工作日", en: "Working days that it will take" })),

    repeat: maybe(storedRepeat),
    repeatedFrom: maybe(shape({ task, maker: orNull(person) }, { zh: "上一项和原创建人", en: "Previous occurrence and original maker" })),
    assignees: each(stored, limits.members, nameOfAssignee, { zh: "交给谁做", en: "Who does it" }),
    askedBy: maybe(text<By["person"]>(80, { zh: "谁提出的；不能查证就留空", en: "Who asked; null when authorship is unknown" })),
    acceptor: maybe(text<By["person"]>(80, { zh: "由谁验收；不写就是提出人，不详时由创建人验收", en: "Without one: who asked, or the maker if unknown" })),
    editing: maybe(one(["participants", "asker"], { zh: "谁可以修改；不写就是整个团队", en: "Who may change it; without one the whole team" })),
    editors: each(person, limits.members, { zh: "“仅参与者”之外还可以修改的人", en: "Others who may change it when only participants may" }),
    archived: flag({ zh: "已收起", en: "Put out of sight" }),
  },
  countsFor: { accepted: ["title", "description", "due"] },
  oldRights: { askedBy: [], acceptor: [], accepted: [], editing: [null, "participants", "asker"], editors: "remove", assignees: "remove" },
  quiet: ["rank", "oldFinish"],
  replaces: [
    "team/orbit-board/record/Collaboration/records/tasks/<uuid>.md",
    "team/orbit-board/record/<member folder>/任务与待办.md",
    "personal/orbit-personal/record/Orbit/data/tasks/<YYYY-MM>/local--<device>.jsonl",
    "personal/orbit-personal/record/Orbit/任务.md",
  ],
});
export type Task = Rec<typeof tasks>;
export type TaskField = FieldOf<typeof tasks>;
const workingDays = { one: { zh: "个工作日", en: "working day" }, many: { zh: "个工作日", en: "working days" } };
export const estimateWords = (days: number): Name => { const { zh, en } = unitOf(days, workingDays); return { zh: `${days} ${zh}`, en: `${days} ${en}` }; };

export const taskFields = {
  title: { zh: "标题", en: "Title", shown: "always" }, description: { zh: "说明", en: "Description", shown: "always" }, names: { zh: "提及", en: "Mentions", shown: "apart" },
  status: { zh: "状态", en: "Status", shown: "always" }, accepted: { zh: "验收", en: "Acceptance", shown: "apart" }, priority: { zh: "优先级", en: "Priority", shown: "set" },
  tags: { zh: "标签", en: "Tags", shown: "set" }, parent: { zh: "父任务", en: "Parent task", shown: "always" }, project: { zh: "项目", en: "Project", shown: "always" },
  beforeMove: { zh: "移动前的项目", en: "Project before moving", shown: "apart" }, rank: { zh: "顺序", en: "Order", shown: "apart" }, prerequisites: { zh: "前置", en: "Prerequisites", shown: "set" }, related: { zh: "相关", en: "Related", shown: "set" },
  files: { zh: "笔记与附件", en: "Notes and files", shown: "set" }, home: { zh: "所在笔记", en: "Its note", shown: "set" },
  passages: { zh: "原文", en: "Passages", shown: "set" },

  start: { zh: "开始日期", en: "Start date", shown: "set" }, due: { zh: "截止日期", en: "Due date", shown: "set" }, estimate: { zh: "预计工作日", en: "Estimate (working days)", shown: "set" },
  repeat: { zh: "重复", en: "Repeat", shown: "set" }, repeatedFrom: { zh: "上一项", en: "Previous occurrence", shown: "apart" },
  assignees: { zh: "负责人", en: "Assignee", shown: "set" }, askedBy: { zh: "提出人", en: "Asked by", shown: "team" },
  acceptor: { zh: "验收人", en: "Acceptor", shown: "team" }, editing: { zh: "权限", en: "Permission", shown: "advanced" }, editors: { zh: "编辑者", en: "Can edit", shown: "advanced" },
  oldFinish: { zh: "旧版完成记录", en: "Earlier completion", shown: "apart" },
  archived: { zh: "已归档", en: "Archived", shown: "apart" },
} as const satisfies Record<TaskField, Name & { readonly shown: "always" | "set" | "team" | "advanced" | "apart" }>;

export const solo = {
  unavailable: { zh: "当前状态下不能执行此操作", en: "Not available in this state" },
  "parent-closed": { zh: "请先重新打开上级任务“{parent}”。", en: "Reopen the parent “{parent}” first." },
  "parent-archived": { zh: "上级任务“{parent}”已归档。请先取消归档。", en: "The parent “{parent}” is archived. Take it out of the archive first." },
  assignees: { zh: "Agent", en: "Agent" }, assign: { zh: "交给 Agent", en: "Give to an agent" },
  "waits-acceptance": { zh: "等待你验收", en: "Waiting for you to accept" }, "accepted-by": { zh: "你已验收", en: "You accepted" },
  "accepted-for": null, askedBy: null, acceptor: null, editing: null, editors: null,
} as const;
export type Remainder = Pick<Task, "key" | "parent" | "project" | "beforeMove">;

const count = shape({ done: whole(0, 1_000_000), all: whole(0, 1_000_000) });
export type Count = Of<typeof count>;

const through = orNull(task);
export const waiting = either(
  shape({ on: one(["prerequisite"]), key: prerequisite, title: text(limits.title), through }),
  shape({ on: one(["start"]), day: day(), through }),

  shape({ on: one(["not-here"]), through }),

  shape({ on: one(["circle"]), tasks: list(task, 20) }),
);
export type Waiting = Of<typeof waiting>;
export type RunState = "working" | "waiting" | "failed";

export type TaskRole = "member" | "asked" | "made" | "has" | "accepts" | "editor" | "maintains" | "edits" | "self" | "submitted" | "solo";
const open = ["backlog", "todo", "in-progress", "in-review"] as const, all = [...open, "done", "canceled"] as const;
const rule = <const K extends string>(id: K, agent: "may" | "asks" | "never", roles: readonly TaskRole[], from: readonly (Status | "deleted" | "archived")[] = all) => ({ id, agent, roles, from });
const owner = ["asked", "maintains"] as const, remove = [...owner, "made"] as const;
export const taskRights = {
  policy: { team: ["member"], participants: [...owner, "editor", "has", "accepts"], asker: owner },
  create: rule("task.create", "may", ["member"]),
  attach: rule("task.move", "may", ["edits"], open),
  split: rule("task.split", "may", ["edits"], open),
  move: rule("task.move", "may", ["edits"]),
  update: rule("task.update", "may", ["edits"]),
  editDescription: rule("task.edit-description", "may", ["edits"]),
  assign: rule("task.assign", "may", ["edits"]),
  giveBack: rule("task.assign", "may", ["self"], [...all, "archived"]),
  plan: rule("task.update", "may", ["edits"], ["backlog"]),
  pause: rule("task.update", "may", ["edits", "has"], ["in-progress"]),
  start: rule("task.update", "may", ["edits", "has"], ["backlog", "todo"]),
  submit: rule("task.submit", "may", ["edits", "has"], open),
  "send-back": rule("task.update", "may", ["accepts", "submitted", "solo"], ["in-review"]),
  "put-off": rule("task.update", "may", ["edits"], ["todo", "in-progress"]),
  finish: rule("task.finish", "never", ["edits", "accepts"], ["backlog", "todo", "in-progress"]),
  accept: rule("task.finish", "never", ["edits", "accepts"], ["in-review"]),
  "accept-again": rule("task.finish", "never", ["edits", "accepts"], ["done"]),
  cancel: rule("task.cancel", "may", ["edits"], open),
  repeat: rule("task.set-repeat", "may", ["edits"], open),
  reopen: rule("task.reopen", "may", ["edits"], ["done", "canceled"]),

  archive: rule("task.archive", "may", ["edits"]),
  unarchive: rule("task.restore", "may", ["edits"], ["archived"]),
  delete: rule("task.delete", "may", remove, [...all, "archived"]),
  restore: rule("task.restore", "may", remove, ["deleted"]),
  permission: rule("task.set-permission", "asks", owner),
  acceptor: rule("task.set-acceptor", "never", owner),
} as const;
export type TaskAction = Exclude<keyof typeof taskRights, "policy">;
const authority = <K extends TaskAction>(action: K) => ({ id: taskRights[action].id, agent: taskRights[action].agent });

const which = list(key("task"), limits.atOnce, { zh: "哪些任务；没有写出来的不会跟着变", en: "Which tasks; nothing goes along that isn't named" });
const reason = maybe(text(limits.words, { zh: "原因，留在历史里", en: "The reason, kept in the history" }));
const written = shape({ stillRelated: maybe(list(task, limits.atOnce, { zh: "这些任务的另一端仍有关系", en: "These ends still hold the tie" })), tasks: list(task, limits.atOnce * 2, { zh: "写入的任务，新建的在前", en: "The tasks that were written, new ones first" }) });
export type Written = Of<typeof written>;

type Said = { readonly tasks: readonly string[]; readonly reason?: string | undefined };
const personText = (id: string, language: Language, nameOf: (key: string) => string): string => {
  const who = nameOf(id);
  return who !== id ? who : (language === "zh" ? "一位成员" : "a person");
};
const words = (value: unknown, language: Language, nameOf: (key: string) => string, field?: string): string => {
  if (value === null) return "–";
  if (typeof value === "string") {
    if (field === "acceptor" || field === "editors" || field === "person") return personText(value, language, nameOf);
    return ({ ...statuses, ...priorities } as Record<string, Name>)[value]?.[language] ?? nameOf(value);
  }
  if (Array.isArray(value)) return value.map(one => words(one, language, nameOf, field)).join(", ");
  if (typeof value === "object") {
    if ("to" in value && (value as { to?: unknown }).to === "agent" && "agent" in value && typeof (value as { agent?: unknown }).agent === "string") {
      return (value as { agent: string }).agent.toLowerCase() === "alphaino" ? "AlphainO" : "Agent";
    }
    if ("to" in value && (value as { to?: unknown }).to === "person" && "person" in value && typeof (value as { person?: unknown }).person === "string") {
      return personText((value as { person: string }).person, language, nameOf);
    }
    return Object.entries(value).map(([name, one]) => `${label(name)[language]}: ${words(one, language, nameOf, name === "add" || name === "remove" ? field : name)}`).join("; ");
  }
  return String(value);
};
const says = (verb: Name) => <I extends Said>({ tasks: which, ...more }: I, language: Language, nameOf: (key: string) => string): string => {
  const rest = Object.entries(more).filter(([, value]) => value !== undefined).map(([name, value]) => `${label(name)[language]}: ${words(value, language, nameOf, name)}`);
  return [`${verb[language]}${language === "zh" ? "：" : ": "}${which.map(nameOf).join(language === "zh" ? "、" : ", ")}`, ...rest].join(language === "zh" ? "；" : "; ");
};
const other: Record<string, Name> = {
  set: { zh: "改为", en: "Set" }, reason: { zh: "原因", en: "Reason" }, report: { zh: "说明", en: "Report" }, add: { zh: "加入", en: "Add" }, remove: { zh: "移除", en: "Remove" },
  subtasks: { zh: "子任务", en: "Subtasks" }, into: { zh: "拆成", en: "Into" }, private: { zh: "仅自己可见", en: "Only for me" }, step: { zh: "清单中的一步", en: "Step" },
};
const label = (name: string): Name => (taskFields as Record<string, Name>)[name] ?? other[name] ?? { zh: name, en: name };

const { title, status: _status, description: _description, names, priority, tags, project, prerequisites, related, files, start, estimate, editing, editors } = tasks.fields;
const assignees = list(assignee, limits.members, tasks.fields.assignees.says);
const draft = {
  title, description: maybe(text(limits.description, _description.says)), names: maybe(names),
  private: maybe(flag({ zh: "仅自己可见，之后不能改", en: "Only for me, for good" })),
  status: maybe(one(["todo", "backlog", "in-progress", "done"], { zh: "不写就是待处理；直接写已完成的只能是人", en: "Without one it is Todo; only a person makes one that is done" })),
  priority: maybe(priority), tags: maybe(tags), project, prerequisites: maybe(prerequisites), related: maybe(related), files: maybe(files),
  start, due: maybe(orNull(day({ zh: "最晚哪天完成；留空按默认天数设置，null 表示不设截止日期", en: "The day by which it should be done; omitted uses the default, null sets none" }))), estimate, repeat: maybe(repeat), assignees: maybe(assignees),
  editing: maybe(one(["team", "participants", "asker"], editing.says)), editors: maybe(editors),
};
export const newTask = shape(draft);
export type NewTask = Of<typeof newTask>;

const circle: Name = { zh: "这样任务会等待自己", en: "The task would wait for itself" };
const deep: Name = { zh: "最多八层", en: "Eight levels at most" };
const closed: Name = { zh: "任务已结束，先重新打开", en: "The task is closed; reopen it first" };

const openBelow: Name = { zh: "请先查看还有哪些子任务未完成。", en: "Review the open subtasks before finishing." };
const stillWaits: Name = { zh: "任务还在等待", en: "The task still waits" };
const untitled: Name = { zh: "请写标题", en: "It needs a title" };
const hidden: Name = { zh: "仅自己可见的任务不能成为团队任务的一部分或前置", en: "A task that only you can see can't be part or prerequisite of one that the team sees" };

const unavailable: Name = { zh: "暂时不能保存私人任务，尚未写入。", en: "Private storage isn't available yet. Nothing was written." };
const privatePassage: Name = { zh: "私密笔记的原文不能放入共享任务。", en: "A passage from a private note can’t go into a shared task." };
const anchorsOff: Name = { zh: "现在不能读取或记下原文，尚未写入。", en: "Passages can’t be read or kept now. Nothing was written." };
const takenTask: Name = { zh: "这处提及已对应另一个你无法查看的任务。", en: "This mention already points to another task you can’t see." };
const mentionMissing: Name = { zh: "指定的提及必须包含在原文列表中。", en: "The mention anchor must be included in passages." };

const createdOutput = shape({ ...written.fields, due: orNull(day({ zh: "新任务的截止日期；没有就是 null", en: "Due date of the new task, or null when none" })) });
export const createTask = operation({
  ...authority("create"), feature: "task.create", does: "write", inNotes: true,
  with: [createAnchor],
  name: { zh: "创建任务", en: "Create a task" },
  what: { zh: "新建一个任务，可以连同子任务。提出人是新建的人；由提及或原文而来的，是写下第一处原文的人。", en: "Makes a task, with its subtasks if you like. Whoever makes it has asked for it; when it comes from a mention or passage, whoever wrote the first passage has." },
  input: shape({
    ...draft, parent: tasks.fields.parent, rank: maybe(tasks.fields.rank), home: tasks.fields.home,
    passages: maybe(list(passageInput, limits.members, { zh: "已有的原文编号或刚选中的位置和版本", en: "Existing passages or a selection and the version you saw" })),
    mention: maybe(key("anchor", { zh: "由同一处提及转换时传入其编号，使多端合并为同一任务", en: "Anchor key of the converted mention so two devices create one task and union passages" })),
    subtasks: maybe(list(newTask, limits.members, { zh: "权限不写就同这个任务", en: "Without a permission of their own they have that of this task" })),
  }),
  output: createdOutput,
  writes: [writes(tasks, { create: true, fields: ["passages"] })],
  refuses: { untitled, circle, "too-deep": deep, hidden, closed, off: unavailable, waiting: stillWaits, "unknown-person": noPerson, private: privatePassage, "anchors-off": anchorsOff, taken: takenTask, "mention-missing": mentionMissing },
  says: ({ title: name, ...more }, language, nameOf) => says({ zh: "新建任务", en: "Make a task" })({ tasks: [name], ...more }, language, nameOf),
  saysField: "title",
  replaces: ["team/orbit-identity/operation/task.create", "personal/orbit-personal/operation/task.create"],
  example: { input: { title: "Book the room", due: "2026-12-31" } },
});

export const promoteCheckbox = operation({
  id: "task.promote-checkbox", feature: "task.checkbox", does: "reach", stays: "here", agent: "may", resumes: true,
  name: { zh: "把复选框变成任务", en: "Turn a checkbox into a task" },
  what: { zh: "为普通复选框安排日期、优先级、负责人或子任务，把任务编号写回原来的那一行。", en: "Give a plain checkbox a date, priority, assignee or subtask. Mark its original line with the task ID." },
  input: shape({ file, at: boxAt, due: draft.due, priority: maybe(priority), assignees: maybe(assignees), subtasks: maybe(list(newTask, limits.members)) }),
  output: shape({ task, line: one(["written"]), undo: text(100) }),
  says: ({ file }, language, name) => (language === "zh" ? "在笔记中创建任务：" : "Make a task in ") + name(file),
});

export const addTaskPassages = operation({
  id: "task.add-passages", agent: "may", feature: "task.open-source", does: "write",
  with: [createAnchor],
  name: { zh: "为任务补充原文", en: "Add passages to a task" },
  what: { zh: "把选中的一处或多处原文加到已有任务上；新建锚点与更新任务在同一笔操作里完成，可一并撤销。", en: "Attach one or more selected or existing passages to an existing task; creating anchors and updating the task commit and undo together." },
  input: shape({
    task: key("task", { zh: "加到哪项任务", en: "Which task" }),
    passages: list(passageInput, limits.members, { zh: "已有的原文编号或刚选中的位置和版本", en: "Existing passages or a selection and the version you saw" }),
  }),
  output: shape({ task: key("task"), anchors: list(key("anchor"), limits.members) }),
  writes: [writes(tasks, { fields: ["passages"] })],
  refuses: { closed, private: privatePassage, "anchors-off": anchorsOff, invalid: { zh: "请至少选择一处原文", en: "Select at least one passage." } },
  says: ({ task: one }, language, nameOf) => language === "zh" ? `为“${nameOf(one)}”补充原文` : `Add passages to "${nameOf(one)}"`,
});

export const openFromSelection = operation({
  id: "task.from-selection", feature: "task.open-source", does: "read", agent: "may",
  name: { zh: "从所选原文新建任务", en: "Create a task from selection" },
  what: { zh: "打开窗口，把笔记里选中的一处或多处原文建为新任务，或补充到已有任务中。普通复选框请在看板上处理。", en: "Opens a dialog to make a task from selected passages or attach them to an existing task. Use the board for plain checkboxes." },
  input: shape({
    task: maybe(key("task", { zh: "补充到哪项任务", en: "Attach to this task" })),
    path: maybe(text(1_000, { zh: "当前笔记路径", en: "Path of the open note" })),
  }),
  output: shape({ shown: one(["here", "offered"]) }),
  refuses: {
    "no-note": { zh: "先打开一篇笔记", en: "Open a note first" },
    "no-selection": { zh: "先在笔记里选中一段文字", en: "Select a passage in the note first" },
    private: privatePassage,
    "anchors-off": anchorsOff,
    "checkbox-line": { zh: "这是普通复选框。请在看板的列表中展开“笔记中的复选框”，给这一行安排日期。", en: "This is a plain checkbox. In List on the board, expand “Checkboxes in notes” and give this line a date." },
  },
});

const noteHere = shape({ path: maybe(text(1_100)), line: maybe(whole(1, 10_000_000)) });
const reviewLine = { en: "Review changes to a task line", zh: "核对任务行的修改" };
const makeNoteDialog = dialog({
  id: "task.make-note-dialog", feature: makeNoteTask.feature, name: makeNoteTask.name, icon: "file-check", size: "small", main: makeNoteTask, input: noteHere,
});
const reviewLineDialog = dialog({
  id: "task.review-line-dialog", feature: takeLine.feature, name: reviewLine, icon: "list-checks", size: "small", main: takeLine, input: noteHere,
});
export const taskPassagesDialog = dialog({
  id: "task.passages-dialog",
  feature: "task.open-source",
  name: { zh: "由原文建任务", en: "Task from passages" },
  icon: "square-check-big",
  size: "medium",
  input: shape({
    file: key("file"),
    reads: text(100_000),
    task: maybe(key("task")),
    title: maybe(text(limits.title)),
  }),
});
class MentionCreation {
  readonly #keys = new WeakMap<Tx, TaskKey>();

  readonly key = (tx: Tx) => this.#keys.get(tx);

  readonly create = (tx: Tx, source: string, input: Of<typeof createTask.input>) => {
    let generation = 0;
    for (;;) {
      const task: TaskKey = `task:mention-${digest(JSON.stringify([source, tx.by.person, generation++]))}`;
      if (tx.visible.get(tasks, task)) return { task, reused: true };
      if (tx.visible.fate(tasks, task) === "deleted") continue;
      this.#keys.set(tx, task);
      try {
        return { task: tx.do(createTask, input).tasks[0]!, reused: false };
      } finally {
        this.#keys.delete(tx);
      }
    }
  };
}

const mentionCreation = new MentionCreation();
export const taskKeyForCreation = mentionCreation.key;
export const taskFromMention = mentionCreation.create;

export const splitTask = operation({
  ...authority("split"), feature: "task.split", does: "write",
  name: { zh: "拆成子任务", en: "Split into subtasks" },
  what: { zh: "一次建好多个子任务。只能移出说明中未勾选的清单行。优先级、权限和唯一的负责人不写就同父任务。", en: "Makes several subtasks in one step. Only unchecked checklist lines can be moved from the description. Priority, permission and a single assignee are those of the parent unless you say otherwise." },
  input: shape({
    task: key("task", { zh: "拆哪一个", en: "Which one" }),
    into: list(shape({ ...draft, step: maybe(text(limits.passage, { zh: "要转成子任务的未勾选清单行；这一行会从任务说明中移出", en: "The unchecked checklist line to move from the description into a subtask" })) }), limits.members, { zh: "子任务", en: "The subtasks" }),
  }),
  output: written,
  writes: [writes(tasks, { create: true }), writes(tasks, { fields: ["description"] })],
  refuses: { untitled, circle, hidden, "too-deep": deep, closed, waiting: stillWaits, "unknown-person": noPerson, "step-changed": { zh: "找不到唯一对应的清单行", en: "The checklist line is missing or ambiguous" } },
  says: ({ task: parent, into }, language, nameOf) => says({ zh: "拆分任务", en: "Split the task" })({ tasks: [parent], ...{ into } }, language, nameOf),
});

const change = patch(tasks, ["title", "description", "names", "priority", "tags", "prerequisites", "related", "files", "home", "passages",

      "start", "due", "estimate"], { zh: "只写要改的；列表写加入和移除", en: "Only what changes; of lists what is added and removed" });
const unreadDescription: Name = {
  zh: "说明超过了预览长度。替换全文前请先用 task.get-description 读取全文并传回 digest；添加或勾选步骤、修改一处文字请用 task.edit-description。",
  en: "The description is longer than the preview. Read it whole with task.get-description first and pass back its digest to replace it, or use task.edit-description to add/tick a step or change one passage.",
};
const passageNotFound: Name = { zh: "说明中没有恰好出现一次的对应文字", en: "The passage does not stand exactly once in the description" };
export const updateTask = operation({
  ...authority("update"), feature: "task.edit", does: "write",
  name: { zh: "修改任务", en: "Change a task" },
  what: { zh: "修改字段，或安排、开始、放回、退回。替换超过 4,000 字的说明时须附带 task.get-description 给出的 digest。Agent 不能开始还在等待的任务。", en: "Changes fields, or plans, starts, puts off or sends back. Replacing a description longer than 4,000 characters requires the digest from task.get-description. An agent can't start a task that still waits." },
  input: shape({
    tasks: which,
    set: maybe(change),
    attachPaths: maybe(list(text(1_100, { zh: "尚未登记编号的笔记或附件路径；在同一次操作中登记并关联到任务", en: "Paths of notes or attachments to register and link in one act" }), limits.members)),
    descriptionDigest: maybe(text(40, { zh: "task.get-description 返回的 digest；替换超过 4,000 字的说明时必须提供", en: "The digest returned by task.get-description; required when replacing a description longer than 4,000 characters" })),
    status: maybe(one(["backlog", "todo", "in-progress"])),
    reason,
  }),
  output: written,
  with: [ensureFile],
  writes: [writes(tasks, {
    fields: ["title", "description", "names", "priority", "tags", "prerequisites", "related", "files", "home", "passages",

      "start", "due", "estimate"],
    only: { status: ["backlog", "todo", "in-progress"] },
  })],
  refuses: { untitled, circle, closed, hidden, waiting: stillWaits, unread: unreadDescription },
  says: says({ zh: "修改任务", en: "Change" }),
  replaces: [
    "team/orbit-identity/operation/task.update", "team/orbit-identity/operation/task.link", "team/orbit-identity/operation/task.unlink",
    "personal/orbit-personal/operation/task.update", "personal/orbit-personal/operation/task.link", "personal/orbit-personal/operation/task.unlink",
  ],
});

const descriptionEdit = either(
  shape({
    do: one(["add-step"]),
    text: text(limits.passage, { zh: "新清单步骤的文字", en: "Words of the new checklist step" }),
    done: maybe(flag({ zh: "是否已勾选；不写为未勾选", en: "Whether it is ticked; false without it" })),
  }),
  shape({
    do: one(["tick-step"]),
    step: text(limits.passage, { zh: "要勾选或取消勾选的清单步骤", en: "The checklist step to tick or untick" }),
    done: maybe(flag({ zh: "true 勾选，false 取消；不写则切换", en: "true to tick, false to untick; toggles without it" })),
  }),
  shape({
    do: one(["replace"]),
    find: text(limits.passage, { zh: "说明中恰好出现一次的原文", en: "Exact passage that stands once in the description" }),
    text: text(limits.words, { zh: "替换后的文字", en: "Words to put in its place" }),
  }),
);
export type DescriptionEdit = Of<typeof descriptionEdit>;

export const editDescription = operation({
  ...authority("editDescription"), feature: "task.description", does: "write",
  name: { zh: "修改任务的说明", en: "Edit the description of a task" },
  what: { zh: "在不替换全文的情况下添加清单步骤、勾选步骤或修改一处文字；无需先读取长说明全文。", en: "Adds or ticks a checklist step or replaces one passage without replacing the whole description; needs no whole-text read." },
  input: shape({
    task: key("task", { zh: "哪一个任务", en: "Which task" }),
    edits: list(descriptionEdit, 50, { zh: "按顺序执行的说明修改", en: "Description edits applied in order" }),
    reason,
  }),
  output: written,
  writes: [writes(tasks, { fields: ["description"] })],
  refuses: { "step-changed": splitTask.refuses!["step-changed"]!, "passage-not-found": passageNotFound },
  says: ({ task: key, reason: words }, language, nameOf) => says({ zh: "修改任务说明", en: "Edit description of" })({ tasks: [key], ...(words !== undefined && { reason: words }) }, language, nameOf),
});

export const moveTask = operation({
  ...authority("move"), feature: "task.parent", does: "write",
  name: { zh: "移动任务", en: "Move a task" },
  what: { zh: "换父任务、项目或顺序，下面的一切随之移动。放到父任务下面就随它的项目，除非同时写出项目。", en: "Changes parent, project or order; everything below goes along. Below a parent it takes that one's project unless you name one as well." },
  input: shape({ tasks: which, parent: maybe(orNull(task)), project: maybe(orNull(key("project"))), rank: maybe(tasks.fields.rank) }),
  output: written,
  writes: [writes(tasks, { fields: ["parent", "project", "beforeMove", "rank"] })],
  refuses: { circle, "too-deep": deep, hidden, closed },
  says: says({ zh: "移动任务", en: "Move" }),
});

export const assignTask = operation({
  ...authority("assign"), feature: "task.people", does: "write",
  name: { zh: "交给谁做", en: "Give a task" },
  what: { zh: "可以同时加入和移除，不会唤醒 Agent。Agent 只能移除自己。", en: "Adds and removes in one step. An agent can remove only itself. No agent wakes." },
  input: shape({ tasks: which, add: maybe(list(assignee, limits.members)), remove: maybe(list(assignee, limits.members)), reason }),
  output: written,
  writes: [writes(tasks, { fields: ["assignees"] })],
  refuses: { "unknown-person": noPerson },
  says: says({ zh: "交给", en: "Give to" }),
});

export const submitTask = operation({
  ...authority("submit"), feature: "task.acceptance", does: "write",
  name: { zh: "提交验收", en: "Submit for acceptance" },
  what: { zh: "说明已经做完，等验收人确认。Agent 做完也只到这一步。", en: "Says that the work is finished and may be accepted. This is as far as an agent can take it." },
  with: [updateTask],
  input: shape({ tasks: which, title: maybe(tasks.fields.title), report: maybe(text(limits.words, { zh: "做了什么，怎么核对", en: "What was done and how to check it" })), files: maybe(list(file, limits.members, { zh: "成果", en: "The results" })) }),
  output: written,
  writes: [writes(tasks, { fields: ["files"], only: { status: ["in-review"] } })],
  refuses: { closed, "already-submitted": { zh: "任务已在等待验收，这份说明没有保存。请先退回，再重新提交。", en: "It already awaits acceptance, so this report wasn't saved. Send it back first, then submit it again." } },
  says: says({ zh: "提交验收", en: "Submit for acceptance" }),
});

export const finishSeen = (shown: readonly Pick<Task, "key" | "$">[]) => ({
  input: { tasks: shown.map(row => row.key) }, options: { expect: shown.map(row => row.$.revision) },
});
export const finishTask = operation({
  ...authority("finish"), feature: "task.acceptance", does: "write", inNotes: true,
  name: { zh: "完成 / 验收", en: "Done / Accept" },
  what: { zh: "只完成看过的任务，每项都要写明所见版本。还有未列出的子任务没完成就先列出来。", en: "Finish only the tasks shown, with expect for each. Other open subtasks are named for review first." },
  input: shape({ tasks: which, reason }),
  output: written,
  writes: [writes(tasks, { fields: ["accepted"], only: { status: ["done"] } }), writes(tasks, { create: true })],
  refuses: { closed, "open-below": openBelow },
  says: says({ zh: "完成并验收", en: "Done, accepted" }),
  replaces: ["team/orbit-identity/operation/task.toggle", "personal/orbit-personal/operation/task.toggle"],
});

export const cancelTask = operation({
  ...authority("cancel"), feature: "task.status", does: "write",
  name: { zh: "取消任务", en: "Cancel a task" },
  what: { zh: "取消会结束重复。只跳过一次用 task.skip。", en: "Canceling ends a repeat. To skip just one occurrence, use task.skip." },
  input: shape({ tasks: which, reason }),
  output: written,
  writes: [writes(tasks, { only: { status: ["canceled"], accepted: [null], repeat: [null] } })],
  refuses: { closed },
  says: says({ zh: "取消任务并结束重复", en: "Cancel and stop repeating" }),
});

export const skipTask = operation({
  ...authority("cancel"), id: "task.skip", feature: "task.repeat", does: "write",
  name: { zh: "跳过本次", en: "Skip this occurrence" },
  what: { zh: "取消这一次，生成下一项，重复继续。", en: "Cancels this occurrence and makes the next one. The repeat goes on." },
  input: shape({ tasks: which, reason }),
  output: written,
  writes: [writes(tasks, { only: { status: ["canceled"], accepted: [null] } }), writes(tasks, { create: true })],
  refuses: { closed, "not-repeating": { zh: "只有重复任务可以跳过一次。", en: "Only a repeating task can skip an occurrence." } },
  says: says({ zh: "跳过本次", en: "Skip this occurrence" }),
});

export const repeatTask = operation({
  ...authority("repeat"), feature: "task.repeat", does: "write",
  name: { zh: "设置任务的重复", en: "Set how a task repeats" },
  what: { zh: "完成或跳过后，按规则生成下一项。填空值可结束重复。", en: "Make one successor on completion or skip. Use null to stop repeating." },
  input: shape({ tasks: which, repeat: orNull(repeat) }),
  output: written,
  writes: [writes(tasks, { fields: ["repeat"] })],
  refuses: { closed },
  says: (input, language, names) => says(input.repeat ? { zh: "设置重复", en: "Set repeat" } : { zh: "结束重复", en: "Stop repeating" })(input, language, names),
});

export const reopenTask = operation({
  ...authority("reopen"), feature: "task.status", does: "write", inNotes: true,
  name: { zh: "重新打开任务", en: "Reopen a task" },
  what: { zh: "已完成或已取消的任务回到待处理，之前的完成留在历史里。已验收的任务只能由人重新打开。", en: "Returns a done or canceled task to Todo and keeps the earlier completion in history. Only a person can reopen accepted work." },
  with: [updateTask],
  input: shape({ tasks: which, reason, title: maybe(tasks.fields.title) }),
  output: written,
  writes: [writes(tasks, { only: { status: ["todo"], accepted: [null] }, takes: { status: ["done"] } })],
  says: says({ zh: "重新打开", en: "Reopen" }),
});

export const archiveTask = operation({
  ...authority("archive"), feature: "task.archive", does: "write",
  name: { zh: "归档任务", en: "Archive a task" },
  what: { zh: "收起任务，其他不变；子任务要一起收起就一起写出来。", en: "Puts tasks out of sight and changes nothing else; name the subtasks that are to go along." },
  input: shape({ tasks: which }),
  output: written,
  writes: [writes(tasks, { only: { archived: [true] } })],
  says: says({ zh: "归档任务", en: "Archive" }),
});

export const deleteTask = operation({
  ...authority("delete"), feature: "task.delete", does: "write",
  name: { zh: "删除任务", en: "Delete a task" },
  what: { zh: "只把列出的任务放进回收站，可以从那里恢复；写过的内容留在历史里。没有列出的子任务归到最近的上级，原记录不变。", en: "Moves only the named tasks to the trash, from where they can be restored; their words stay in the history. Subtasks that aren't named appear under the nearest remaining parent." },
  input: shape({ tasks: which, reason }),
  output: written,
  writes: [writes(tasks, { delete: true })],
  says: says({ zh: "删除任务", en: "Delete" }),
});

export const restoreTask = operation({
  ...authority("restore"), feature: "task.delete", does: "write",
  name: { zh: "恢复任务", en: "Restore a task" },
  what: { zh: "从回收站取回；不在回收站的，从归档取回。", en: "Brings tasks back out of the trash, or out of the archive when they aren't in the trash." },
  input: shape({ tasks: which }),
  output: written,
  writes: [writes(tasks, { delete: true, only: { archived: [false] } })],
  refuses: { "parent-closed": { zh: "请先重新打开上级任务“{parent}”，或请有权限的人恢复这项子任务。", en: "Reopen the parent “{parent}” first, or ask someone with access to restore this subtask." }, "parent-archived": { zh: "上级任务“{parent}”已归档。请先取消归档，或请有权限的人恢复这项子任务。", en: "The parent “{parent}” is archived. Take it out of the archive first, or ask someone with access to restore this subtask." } },
  says: says({ zh: "恢复任务", en: "Restore" }),
});

export const setPermission = operation({
  ...authority("permission"), feature: "task.permission", does: "write", when: { workspace: "team" },
  name: { zh: "设置任务的编辑权限", en: "Set who may change a task" },
  what: { zh: "整个团队、仅参与者或仅提出人。编辑者只在“仅参与者”时有效。", en: "The whole team, participants only, or only who asked for it. Named editors count only with participants." },
  input: shape({ tasks: which, editing: maybe(one(["team", "participants", "asker"])), add: maybe(list(person, limits.members)), remove: maybe(list(person, limits.members)) }),
  output: written,
  writes: [writes(tasks, { fields: ["editing", "editors"] })],
  refuses: { "unknown-person": noPerson },
  says: says({ zh: "设置编辑权限", en: "Set who may change" }),
});

export const setAcceptor = operation({
  ...authority("acceptor"), feature: "task.acceptance", does: "write", when: { workspace: "team" },
  name: { zh: "更换由谁验收", en: "Change who accepts" },
  what: { zh: "请另一位成员验收；提出人不变。", en: "Asks another member to accept it; who asked for it stays." },
  input: shape({ tasks: which, acceptor: orNull(person) }),
  output: written,
  writes: [writes(tasks, { fields: ["acceptor"] })],
  refuses: { "unknown-person": noPerson },
  says: says({ zh: "更换验收人", en: "Change the acceptor of" }),
});

const after = maybe(text(2_600, { zh: "从上次的回答继续", en: "Goes on from the last answer" }));
const more = orNull(text(2_600));

const page = <T>(row: Type<T>) => shape({ rows: list(row, limits.page), more });
const line = shape({ key: task, title: text(limits.title), status: one(statuses), due: orNull(day()), ready: flag() });
export type TaskLine = Of<typeof line>;
const tie = shape({ key: text(200), title: text(limits.title), state: one(["open", "finished", "canceled"]) });
export const parts = ["tags", "assignees", "subtasks", "waiting", "dependents", "related", "files", "passages", "threads", "runs"] as const;

export const getTask = operation({
  id: "task.get", feature: "task.profile", does: "read", agent: "may",
  name: { zh: "查看任务", en: "Get a task" },
  what: { zh: "一次给出任务的一切：字段、归属、关系、笔记、讨论，以及现在能做什么。笔记和讨论只给编号，用各自的操作读取。", en: "Everything about a task in one answer: fields, place, relations, notes, threads and what can be done now. Notes and threads come as keys, to be read with their own operations." },
  input: shape({
    task: key("task", { zh: "哪一个任务", en: "Which task" }),
    part: maybe(one(parts, { zh: "只继续这一部分", en: "Go on with this part only" })), after,
  }),
  output: shape({
    task, revision: text<Revision>(1_600, { zh: "看到的版本；修改时作为 expect 交回", en: "What was seen; give it back as expect with a change" }),

    fields: orNull(shape({
      title,
      description: orNull(text(limits.firstWords, { zh: "说明全文；超过 4,000 字时为 null，只给 descriptionPreview", en: "Whole description; null when longer than 4,000 characters, see descriptionPreview" })),
      descriptionPreview: orNull(shape({
        start: text(limits.firstWords, { zh: "说明的开头，不是全文；完整说明用 task.get-description 读取", en: "Only the beginning of the description, not the whole text; read the whole text with task.get-description" }),
        length: whole(0, limits.description, { zh: "说明全文的总字符数", en: "Total length of the whole description in characters" }),
      }, { zh: "仅在说明超过 4,000 字时给出开头和总长度", en: "Only the beginning and total length, given when the description exceeds 4,000 characters" })),
      status: one(statuses), priority,
      start: orNull(day()), due: orNull(day()), estimate: orNull(number(0, 1_000, tasks.fields.estimate.says)), repeat: orNull(repeat), archived: flag(), created: orNull(moment()), private: flag(),
    })),
    said: orNull(shape({ did: text(200), by: orNull(shape({ person, agent: orNull(agent) })), at: moment(), words: text(limits.words) },
      { zh: "当前状态附带的提交说明或原因。个人空间只标明 Agent。", en: "The report or reason for the current status. In a personal workspace only agents are named." })),
    project: orNull(shape({ key: key("project"), name: text(100), note: orNull(file) })),
    parents: list(shape({ key: task, title: text(limits.title) }), limits.levels),
    facts: orNull(shape({ ready: flag(), next: flag(), overdue: flag(), acceptance: orNull(one(["asked", "accepted", "again"])) })),
    tags: page(text(100)), assignees: page(assignee), subtasks: page(line), waiting: page(waiting), dependents: page(line), related: page(tie),
    files: page(shape({ key: file, name: text(1_100) })),
    passages: page(passage),

    threads: page(shape({ key: key("thread"), open: flag() })), runs: page(shape({ key: key("run"), state: one(["working", "waiting", "failed", "ended"]) })),
    people: orNull(shape({ askedBy: orNull(person), acceptor: person, editing: one(["team", "participants", "asker"]) }, { zh: "个人空间里没有", en: "null in a personal workspace" })),
    step: orNull(one(["start", "submit", "accept", "send-back"], { zh: "现在轮到调用者做的一步", en: "The step that is up to the caller now" })),
    mayNot: named(text(100), 30, text(50), { zh: "当前不可用的操作编号与原因；实际修改时仍会检查", en: "Unavailable operation IDs and reasons now; changes are checked again" }),
    partial: flag({ zh: "有内容没有给出：可能不在、不在这台设备上，或无权查看", en: "Something is left out: it is gone, not on this device or not for the caller" }),
  }),
  example: { input: { task: "task:it12bhwxblp5xmmv" } },
});
export type TaskProfile = Of<typeof getTask.output>;

export const getDescription = operation({
  id: "task.get-description", feature: "task.description", does: "read", agent: "may",
  name: { zh: "读取任务的说明", en: "Read the description of a task" },
  what: { zh: "给出说明全文；两人改了同一处时，两种写法都给出。", en: "The whole description; where two people changed the same words, both versions." },
  input: shape({ task: key("task", { zh: "哪一个任务", en: "Which task" }) }),
  output: shape({
    text: text(limits.description),
    digest: text(40, { zh: "说明全文的校验值；用 task.update 替换长说明时作为 descriptionDigest 交回", en: "Digest of the whole description; pass back as descriptionDigest when replacing a long description with task.update" }),
    revision: text<Revision>(1_600),
    clashes: list(shape({ mine: text(limits.description), theirs: text(limits.description) }), 100),
  }),
});

const value = either(text(300), number(-1e9, 1e9), flag(), orNull(text(0)));

export const filter = either(list(value, 200), shape({ not: list(value, 200) }), shape({ from: maybe(either(text(40), number(-1e9, 1e9))), to: maybe(either(text(40), number(-1e9, 1e9))) }));
export type Filter = Of<typeof filter>;
export const filterFields = [
  "title", "status", "priority", "tags", "parent", "project", "prerequisites", "related", "files", "start", "due", "estimate", "repeat", "assignees", "askedBy", "acceptor", "archived", "created", "finished",

  "ready", "next", "waits", "overdue",
  "acceptance", "concerns", "run",

  "parents", "file",
] as const;

export const listTasks = operation({
  id: "task.list", feature: "task.query", does: "read", agent: "may",
  name: { zh: "查询任务", en: "List tasks" },
  what: { zh: "按文字和任何字段查找任务。", en: "Finds tasks by words and by any field." },
  input: shape({
    search: maybe(text(200, { zh: "标题、标签或说明里的文字", en: "Words in title, tags or description" })),
    in: maybe(one(["open", "closed", "archive", "all"], { zh: "不写就是未完成的", en: "Without it: those that are open" })),
    filters: maybe(named<Filter, string>(filter, filterFields.length, one(filterFields), { zh: "每个字段要满足什么", en: "What each field has to be" })),
    limit: maybe(whole(1, 500)), after,
  }),
  output: shape({
    tasks: list(shape({
      key: task, title, status: one(statuses), priority, due: orNull(day()), assignees, project: orNull(shape({ key: key("project"), name: text(100) })), parents: list(text(limits.title), limits.levels),
      ready: flag(), next: flag(), overdue: flag(), acceptance: orNull(one(["asked", "accepted", "again"])), run: orNull(one(["working", "waiting", "failed"])),
    }), 500),
    more,
  }),
  replaces: ["team/orbit-identity/operation/workspace.query", "personal/orbit-personal/operation/workspace.query"],
  example: { input: { filters: { next: [true] } } },
});

const deletedBy = shape({ person, agent: orNull(agent) });
const inTrash = shape({
  key: task, title: text(limits.title), status: one(statuses), revision: text<Revision>(1_600, { zh: "恢复时作为 expect 交回", en: "Give it back as expect when you restore it" }), at: orNull(moment({ zh: "删除的时间", en: "When it was deleted" })),
  by: orNull(deletedBy, { zh: "谁删除的；个人空间里由本人删除的不写", en: "Who deleted it; null in a personal workspace unless it was an agent" }),
  parent: orNull(task, { zh: "同一次删除的父任务", en: "Its parent, if that was deleted in the same step" }),
  along: list(shape({ key: task, revision: text<Revision>(1_600) }), limits.atOnce, { zh: "同一次删除的子任务，可以一起恢复", en: "Subtasks deleted in the same step, which can come back with it" }),
  stays: list(shape({ key: task, title: text(limits.title) }), limits.atOnce, { zh: "同一次删除、但不能一起恢复的子任务", en: "Subtasks deleted in the same step that can’t come back with it" }),
  may: flag({ zh: "调用者可以恢复", en: "The caller may restore it" }),
});
export type InTrash = Of<typeof inTrash>;
export const listDeleted = operation({
  id: "task.list-deleted", feature: "task.delete", does: "read", agent: "may",
  name: { zh: "查看回收站", en: "List deleted tasks" },
  what: { zh: "列出已删除的任务，最近删除的在先，写明何时、由谁删除。一起删除的任务不会分到两页，所以一页可能多于或少于 limit。", en: "The deleted tasks, the latest first, with when and by whom. Tasks that were deleted together are never split between two pages, so a page may hold more or fewer than limit." },
  input: shape({ limit: maybe(whole(1, limits.trash)), after }),
  output: shape({ tasks: list(inTrash, limits.trash), more }),
});
const deletedPlace = shape({ key: task, title: text(limits.title), parent: orNull(task), project: orNull(key("project")), beforeMove: orNull(key("project")) });
export type DeletedPlace = Of<typeof deletedPlace>;
export const deletedPlaces = operation({
  id: "task.deleted-places", feature: "task.delete", does: "read", agent: "may",
  name: { zh: "已删除的任务原来在哪里", en: "Where deleted tasks stood" },
  what: { zh: "回收站里有多少项，以及现有任务仍然指向的那些原来在哪里。", en: "How many are in the trash, and where those stood to which a remaining task still points." },
  input: shape({}),
  output: shape({ all: whole(0, 1_000_000), places: list(deletedPlace, limits.places) }),
});

const about = { of: tasks } as const;
export const created = event({ id: "task.created", feature: "task.create", name: { zh: "新任务", en: "New task" }, ...about, is: "created" });
export const updated = event({ id: "task.updated", feature: "task.edit", name: { zh: "任务已修改", en: "Task changed" }, ...about, is: "changed" });
export const moved = event({ id: "task.moved", feature: "task.parent", name: { zh: "任务已移动", en: "Task moved" }, ...about, is: "changed", fields: ["parent"] });
export const submitted = event({ id: "task.submitted", feature: "task.acceptance", name: { zh: "任务待验收", en: "Task awaits acceptance" }, ...about, is: "changed", to: { status: ["in-review"] } });
export const finished = event({ id: "task.finished", feature: "task.status", name: { zh: "任务已完成", en: "Task finished" }, ...about, is: "changed", to: { status: ["done"] } });
export const deleted = event({ id: "task.deleted", feature: "task.delete", name: { zh: "任务已删除", en: "Task deleted" }, ...about, is: "deleted" });
export const restored = event({ id: "task.restored", feature: "task.delete", name: { zh: "任务已恢复", en: "Task restored" }, ...about, is: "restored" });

export class TieSources {
  readonly #sources = new Map<string, TieSource>();
  readonly #changes = new Set<() => void>();
  readonly #listed = Promise.withResolvers<void>();
  #entry: Item<Record<string, never>, FileRegister> | undefined;
  #register: FileRegister | undefined;
  async ready() {
    await this.#listed.promise;
    const item = this.#entry;
    if (item && !this.#register) {
      const register = item.code ?? await item.load();
      if (this.#entry === item) this.#setRegister(register);
    }
  }
  #setRegister(register?: FileRegister) {
    if (this.#register === register) return;
    this.#register = register;
    for (const changed of this.#changes) changed();
  }
  get register() { return this.#register; }
  present(row: Task, look: Look) { return !row.home || this.#register?.about(row.home.file, look).is !== "deleted"; }

  constructor(watch: Watch) {
    const stopRegister = watch.items(fileRegister, items => {
      this.#entry = items[0];
      this.#setRegister(this.#entry?.code);
      this.#listed.resolve();
    });
    const stopTies = watch.items(ties, items => {
      this.#sources.clear();
      for (const { data, code } of items) if (code) this.#sources.set(data.kind, code);
      for (const changed of this.#changes) changed();
    });
    const stop = () => {
      stopRegister();
      stopTies();
      this.#entry = undefined;
      this.#register = undefined;
      this.#sources.clear();
      this.#changes.clear();
      this.#listed.resolve();
    };
    if (watch.signal.aborted) stop();
    else watch.signal.addEventListener("abort", stop, { once: true });
  }

  address(key: string) { return this.#sources.get(key.split(":", 1)[0]!)?.address?.(key); }

  read(key: string, look: Look) { return this.#sources.get(key.split(":", 1)[0]!)?.read(key, look); }

  reader(look: Look) {
    const byKind = new Map([...this.#sources].map(([kind, source]) => [kind, source.forIndex?.(look) ?? ((key: string) => source.read(key, look))]));
    return (key: string) => byKind.get(key.split(":", 1)[0]!)?.(key);
  }

  related(task: TaskKey, look: Look, recorded: Iterable<Related> = []): Related[] {
    const all = new Set(recorded);
    for (const source of this.#sources.values()) for (const key of source.related?.(task, look) ?? []) all.add(key);
    return [...all];
  }

  watch(watch: Watch, refresh: () => void): Stop {
    let stops: Stop[] = [];
    const bind = () => {
      for (const stop of stops) stop();
      if (watch.signal.aborted) { this.#changes.delete(bind); return; }
      stops = [...this.#sources.values()].flatMap(source => source.watch?.(watch, refresh) ?? []);
      if (this.#register) stops.push(this.#register.watch(refresh));
      refresh();
    };
    this.#changes.add(bind);
    bind();
    return () => { this.#changes.delete(bind); for (const stop of stops) stop(); };
  }
}

export interface TieSource {
  address?(key: string): string | undefined;
  related?(task: TaskKey, look: Look): readonly Related[];
  read(key: string, look: Look): { readonly title: string; readonly state: "open" | "finished" | "canceled" } | undefined;
  forIndex?(look: Look): (key: string) => ReturnType<TieSource["read"]>;
  watch?(watch: Watch, refresh: () => void): Stop;
}
export const ties = point<{ readonly kind: "decision" | "review" | "github" }, TieSource>({ id: "task.ties", eager: true, feature: "task.prerequisites", name: { zh: "任务可以等待什么", en: "What a task can wait for" } });

export interface Beside {
  threads?(task: TaskKey, eye: Eye): Promise<readonly { readonly key: ThreadKey; readonly open: boolean }[]>;
  runs?(tasks: readonly TaskKey[], look: Look): ReadonlyMap<TaskKey, readonly { readonly key: RunKey; readonly state: RunState | "ended" }[]>;
  watchReadable?(changed: (items: readonly TaskKey[]) => void): Stop;
  readable?(tasks: readonly TaskKey[], eye: Eye): Promise<ReadonlyMap<TaskKey, string>>;
}
export const beside = point<{ readonly readable?: true }, Beside>({ id: "task.beside", eager: true, feature: "task.profile", name: { zh: "任务旁边有什么", en: "What stands beside a task" } });
export type Origin = AnchorKey | ({ readonly file: FileKey } & Pick<Evidence, "version" | "place">);
export interface Askers { who(origin: Origin, eye: Eye): Promise<PersonId | null> }
export const askers = point<Record<never, never>, Askers>({ id: "task.askers", feature: "task.create", name: { zh: "谁提出的", en: "Who asked" } });

export const steps = {
  plan: { zh: "安排", en: "Plan", from: taskRights["plan"].from, by: updateTask }, start: { zh: "开始", en: "Start", from: taskRights["start"].from, by: updateTask },
  pause: { zh: "暂停", en: "Pause", from: taskRights.pause.from, by: updateTask },
  submit: { zh: "提交验收", en: "Submit for acceptance", from: taskRights["submit"].from, by: submitTask }, finish: { zh: "完成", en: "Done", from: taskRights["finish"].from, by: finishTask },
  accept: { zh: "验收通过", en: "Accept", from: taskRights["accept"].from, by: finishTask }, "accept-again": { zh: "再次验收", en: "Accept again", from: taskRights["accept-again"].from, by: finishTask },
  "send-back": { zh: "退回", en: "Send back", from: taskRights["send-back"].from, by: updateTask }, "put-off": { zh: "放回待规划", en: "Put off", from: taskRights["put-off"].from, by: updateTask },
  cancel: { zh: "取消任务", en: "Cancel task", from: taskRights["cancel"].from, by: cancelTask }, reopen: { zh: "重新打开", en: "Reopen", from: taskRights["reopen"].from, by: reopenTask },
} as const satisfies Record<string, Name & { readonly from: readonly (Status | "archived" | "deleted")[]; readonly by: { readonly id: string } }>;
export type TaskStep = Exclude<keyof typeof steps, "accept-again">;

/** The one step from a state to another, for the operation, the rights and a card that is dropped. Null where it is there already, or closed the other way and has to be reopened first. */
export function stepBetween(from: Status, to: Status): TaskStep | null {
  const over = to === "done" || to === "canceled";
  if (from === to) return null;
  if (from === "done" || from === "canceled") return over ? null : "reopen";
  if (over) return to === "canceled" ? "cancel" : from === "in-review" ? "accept" : "finish";
  if (to === "in-review") return "submit";
  if (from === "in-review") return "send-back";
  return to === "in-progress" ? "start" : to === "backlog" ? "put-off" : from === "backlog" ? "plan" : "pause";
}

export const defaultDue = setting({
  id: "task.default-due", feature: "task.default-due", type: whole(0, 365), normal: 7, for: "person", level: "main", agent: "may", at: "general/basics", order: 30,
  name: { zh: "新任务的默认截止日期", en: "Default due date of new tasks" }, short: { zh: "新任务几天后截止", en: "New tasks are due after" },
  what: { zh: "新建任务未填写截止日期时，默认设为若干天之后，范围为 0 至 365 天。设为 0 则不设默认日期；子任务不使用此默认值。", en: "Sets how many days ahead a new task is due when no date is given, from 0 to 365. With 0 no date is set, and subtasks never take this default." },
  words: [
    { zh: "默认 截止 日期 到期 一周后", en: "default due date deadline in a week" },
    { zh: "新建任务时自动带上日期", en: "give every new task a date" },
  ],
  says: {
    none: { zh: "新任务{没有}截止日期，由你填写。", en: "A new task has {no due date} until you set one." },
    some: { zh: "新任务默认 {<n> 天}后截止。", en: "A new task is due after {<n|day|days>}." },
  },
});

const on = itemKind("task");
const f = tasks.fields, givenTo = each(assignee, limits.members, one => one.person + (one.to === "agent" ? "/" + one.agent : ""), f.assignees.says);
export const taskItem = on.item({
  name: { zh: "任务", en: "Task" }, icon: "circle-check",
  fields: {
    title: on.field(f.title, { name: taskFields.title, in: "title", write: ({ key, revision, names }, title) => act(updateTask, { tasks: [key], set: { title: title ?? "", ...names && { names } } }, [revision]) }),
    project: on.field(f.project, { name: taskFields.project, icon: "folder", in: "path", make: { act: name => act(createProject, { name }, []), made: ({ project }: Of<typeof createProject.output>) => project }, write: ({ key, revision }, project) => act(moveTask, { tasks: [key], project }, [revision]) }),
    parent: on.field(f.parent, { name: taskFields.parent, in: "path", write: ({ key, revision }, parent) => act(moveTask, { tasks: [key], parent }, [revision]) }),
    assignees: on.field(givenTo, { name: taskFields.assignees, alone: solo.assignees, in: "sentence", empty: { zh: "还没有人", en: "nobody assigned" }, fits: (all, workspace) => workspace === "team" || all.every(one => one.to === "agent"), write: ({ key }, { add, remove }) => act(assignTask, { tasks: [key], ...(add && { add }), ...(remove && { remove }) }, []) }),
    due: on.field(f.due, { name: taskFields.due, icon: "calendar", in: "sentence", empty: { zh: "没有截止日期", en: "no due date" }, write: ({ key, revision }, due) => act(updateTask, { tasks: [key], set: { due } }, [revision]) }),
    finished: on.field(maybe(day()), { name: { zh: "完成日期", en: "Finished" }, in: "sentence" }),
    canceled: on.field(maybe(day()), { name: { zh: "取消日期", en: "Canceled" }, in: "sentence" }),
    repeat: on.field(repeat, { name: taskFields.repeat, icon: "repeat", in: "facts", says: { zh: "{value}重复", en: "repeats {value}" }, write: ({ key, revision }, value) => act(repeatTask, { tasks: [key], repeat: value }, [revision]) }),
    priority: on.field(f.priority, { name: taskFields.priority, icon: "flag", in: "facts", says: { zh: "{value}优先级", en: "{value} priority" }, write: ({ key, revision }, priority) => act(updateTask, { tasks: [key], set: { priority: priority ?? "none" } }, [revision]) }),
    tags: on.field(f.tags, { name: taskFields.tags, icon: "tag", in: "facts", write: ({ key }, tags) => act(updateTask, { tasks: [key], set: { tags } }, []) }),
    start: on.field(f.start, { name: taskFields.start, in: "facts", write: ({ key, revision }, start) => act(updateTask, { tasks: [key], set: { start } }, [revision]) }),
    estimate: on.field(f.estimate, { name: taskFields.estimate, icon: "timer", in: "facts", unit: workingDays, write: ({ key, revision }, estimate) => act(updateTask, { tasks: [key], set: { estimate } }, [revision]) }),
    acceptor: on.field(f.acceptor, { name: taskFields.acceptor, in: "facts", for: "team", write: ({ key, revision }, acceptor) => act(setAcceptor, { tasks: [key], acceptor: acceptor ?? null }, [revision]) }),
    askedBy: on.field(f.askedBy, { name: taskFields.askedBy, in: "facts", for: "team", empty: { zh: "未知", en: "Unknown" } }),
    description: on.field(f.description, { name: taskFields.description, in: "text", write: ({ key, revision, was, names }, description) => act(updateTask, { tasks: [key], set: { description: String(description ?? ""), ...names && { names } }, ...(was !== undefined && { descriptionDigest: digest(was) }) }, [revision]) }),
    prerequisites: on.field(f.prerequisites, { name: taskFields.prerequisites, in: "rows" }),
    related: on.field(f.related, { name: taskFields.related, in: "rows" }),
    files: on.field(f.files, { name: taskFields.files, in: "rows" }),
    editing: on.field(f.editing, { name: taskFields.editing, in: "advanced", for: "team", empty: { zh: "整个团队", en: "The whole team" }, write: ({ key, revision }, editing) => act(setPermission, { tasks: [key], editing: editing ?? "team" }, [revision]) }),
    editors: on.field(f.editors, { name: taskFields.editors, in: "advanced", for: "team", chosen: true, write: ({ key }, { add, remove }) => act(setPermission, { tasks: [key], ...(add && { add }), ...(remove && { remove }) }, []) }),
  },
  sentences: [
    { for: "team", has: ["finished"], words: { zh: "{state}，{assignees}负责，完成于 {finished}。", en: "{state} on {finished}, assigned to {assignees}." } },
    { for: "team", has: ["canceled"], words: { zh: "{state}，{assignees}负责，取消于 {canceled}。", en: "{state} on {canceled}, assigned to {assignees}." } },
    { for: "team", has: ["closed"], words: { zh: "{state}，{assignees}负责。", en: "{state}, assigned to {assignees}." } },
    { for: "team", has: ["due"], words: { zh: "{state}，{assignees}负责，{due}截止。", en: "{state}, assigned to {assignees}, due {due}." } },
    { for: "team", words: { zh: "{state}，{assignees}负责，{due}。", en: "{state}, assigned to {assignees}, {due}." } },
    { has: ["assignees", "finished"], words: { zh: "{state}，交给 {assignees}，完成于 {finished}。", en: "{state} on {finished}, given to {assignees}." } },
    { has: ["assignees", "canceled"], words: { zh: "{state}，交给 {assignees}，取消于 {canceled}。", en: "{state} on {canceled}, given to {assignees}." } },
    { has: ["assignees", "closed"], words: { zh: "{state}，交给 {assignees}。", en: "{state}, given to {assignees}." } },
    { has: ["finished"], words: { zh: "{state}，完成于 {finished}。", en: "{state} on {finished}." } },
    { has: ["canceled"], words: { zh: "{state}，取消于 {canceled}。", en: "{state} on {canceled}." } },
    { has: ["closed"], words: { zh: "{state}。", en: "{state}." } },
    { has: ["assignees", "due"], words: { zh: "{state}，交给 {assignees}，{due}截止。", en: "{state}, given to {assignees}, due {due}." } },
    { has: ["assignees"], words: { zh: "{state}，交给 {assignees}，{due}。", en: "{state}, given to {assignees}, {due}." } },
    { has: ["due"], words: { zh: "{state}，{due}截止。", en: "{state}, due {due}." } },
    { words: { zh: "{state}，{due}。", en: "{state}, {due}." } },
  ],
  parts: {
    description: on.part({ name: taskFields.description, place: "centre", order: 100, as: "text", empty: { zh: "写下具体要求，以及怎样算完成", en: "Say what exactly, and how one knows that it is done" } }),
    subtasks: on.part({
      name: other["subtasks"]!, place: "folded", order: 100, as: "rows", waits: true, empty: { zh: "还没有子任务", en: "No subtasks yet" }, says: { one: { zh: "1 个子任务", en: "1 subtask" }, many: { zh: "{n} 个子任务", en: "{n} subtasks" } },
      add: {
        name: { zh: "添加子任务", en: "Add a subtask" }, typed: ({ key }, title, rank) => act(createTask, { title, parent: key, rank }, []),
        chosen: ({ key }, all, rank) => act(moveTask, { tasks: all.map(one => one.key), parent: key, rank }, all.map(one => one.revision)),
      },
      move: (_task, moved, { rank }) => act(moveTask, { tasks: [moved.key], rank }, [moved.revision]),
    }),
    prerequisites: on.part<Prerequisite extends Key<infer K> ? K : never>({
      name: { zh: "它在等", en: "It waits for" }, place: "folded", order: 200, tab: tabs.relations, as: "rows", says: { one: { zh: "在等 1 项", en: "waits for 1" }, many: { zh: "在等 {n} 项", en: "waits for {n}" } },
      add: { name: { zh: "添加前置", en: "Add a prerequisite" }, chosen: ({ key }, all) => act(updateTask, { tasks: [key], set: { prerequisites: { add: all.map(one => one.key) } } }, []) },
      move: ({ key, revision }, _moved, { order }) => act(updateTask, { tasks: [key], set: { prerequisites: { order: order as readonly Prerequisite[] } } }, [revision]),
    }),
    dependents: on.part({ name: { zh: "在等它", en: "Waiting for it" }, place: "folded", order: 210, tab: tabs.relations, as: "rows", says: { one: { zh: "1 项在等它", en: "1 waits for it" }, many: { zh: "{n} 项在等它", en: "{n} wait for it" } } }),
    related: on.part<Related extends Key<infer K> ? K : never>({
      name: taskFields.related, place: "folded", order: 220, tab: tabs.relations, as: "rows", says: { one: { zh: "1 项相关", en: "1 related" }, many: { zh: "{n} 项相关", en: "{n} related" } },
      add: { name: { zh: "添加相关任务", en: "Add a related task" }, chosen: ({ key }, all) => act(updateTask, { tasks: [key], set: { related: { add: all.map(one => one.key) } } }, []) },
    }),
    files: on.part<"file">({
      name: taskFields.files, place: "folded", order: 230, tab: tabs.relations, as: "rows",
      says: { one: { zh: "1 篇笔记", en: "1 note" }, many: { zh: "{n} 篇笔记", en: "{n} notes" } },
      add: {
        name: { zh: "关联笔记", en: "Link notes" },
        notes: ({ key, revision }, paths) => act(updateTask, { tasks: [key], attachPaths: paths }, [revision]),
      },
      move: ({ key, revision }, _moved, { order }) => act(updateTask, { tasks: [key], set: { files: { order: order as readonly FileKey[] } } }, [revision]),
    }),
  },
  creates: {
    by: createTask, name: { zh: "新建任务", en: "New task" }, needs: ["title"], asks: { zh: "要做什么？", en: "What needs doing?" }, missing: { zh: "写好标题就能新建。", en: "It can be created once it has a title." },
    states: { field: "status", options: { todo: statuses.todo, backlog: statuses.backlog, "in-progress": statuses["in-progress"] }, normal: "todo" },
    private: true,
    act: (values: Of<typeof createTask.input>) => act(createTask, values, []), made: ({ tasks }: Written) => tasks[0]!,
  },
});

/** On the page of a project: how far it is, and what is next. */
const ofProject = itemKind("project").part<"task">({
  name: { zh: "任务", en: "Tasks" }, place: "centre", order: 200, as: "rows",
  add: { name: { zh: "新建任务", en: "New task" }, typed: ({ key }, title) => act(createTask, { title, project: key }, []) },
});

const metrics: readonly Metric[] = [
  { id: "task.created", name: { zh: "新建的任务", en: "Tasks created" }, unit: units.tasks, how: { zh: "新建的任务，算在新建的那一天和新建它的人名下。归档的也算，删除的不算。", en: "Tasks that were made, on that day and for whoever made them. Archived ones count, deleted ones don’t." } },
  { id: "task.done", name: { zh: "完成的任务", en: "Tasks done" }, unit: units.tasks, how: { zh: "现在是“已完成”的任务，算在完成的那一天和完成它的人名下。重新打开的不再算，归档的仍然算。", en: "Tasks that are done now, on the day they were finished and for whoever finished them. One that is reopened no longer counts, an archived one still does." } },
  { id: "task.assigned", name: { zh: "分配的任务", en: "Assignments" }, unit: units.tasks, how: { zh: "把任务交给别人或 Agent 的次数，按任务现在的负责人计算。自己领取的不算。", en: "Tasks given to somebody else or to an agent, by who has them now. Taking one on oneself doesn’t count." },
    alone: { name: { zh: "交给 Agent 的任务", en: "Tasks given to agents" }, how: { zh: "交给 Agent 的任务，按任务现在的负责人计算。", en: "Tasks that agents were given, by who has them now." } } },
  { id: "task.open", name: { zh: "未完成的任务", en: "Open tasks" }, unit: units.tasks, now: true, how: { zh: "现在没有完成也没有取消的任务，归档的不算；另按状态列出全部任务。", en: "Tasks that are neither done nor canceled now, without archived ones. All tasks are listed by status beside it." } },
  { id: "task.overdue", name: { zh: "逾期的任务", en: "Overdue tasks" }, unit: units.tasks, now: true, how: { zh: "截止日期早于今天而仍未完成的任务。", en: "Open tasks whose due date is before today." } },
];

const parseNoteAssignee = (one: string): Assignee => {
  const [person = "", agent] = one.split("/");
  return agent ? { to: "agent", person, agent } : { to: "person", person };
};
export const createTaskAct = give(componentActs, {
  id: "task.note-create", feature: "component.kinds",
  data: noteAct({
    operation: createTask,
    inputs: {
      title: { words: { en: "Title", zh: "标题" }, also: ["name"] },
      description: { words: { en: "Description", zh: "说明" } },
      due: { words: { en: "Due", zh: "截止日期" }, also: ["deadline"] },
      start: { words: { en: "Start", zh: "开始日期" } },
      estimate: { words: { en: "Estimate", zh: "预计工作日" } },
      priority: { words: { en: "Priority", zh: "优先级" } },
      private: { words: { en: "Private", zh: "仅自己可见" } },
      status: { words: { en: "Status", zh: "状态" } },
      project: { words: { en: "Project", zh: "项目" }, names: "project" },
      tags: { words: { en: "Tags", zh: "标签" }, names: "label" },
      assignees: { words: { en: "Assignees", zh: "负责人" }, also: ["assignee"], names: "person", teamOnly: true, as: parseNoteAssignee },
    },
  }),
});
export const taskBlockKind = give(componentKinds, {
  id: "task.block", feature: "component.kinds", order: 50,
  data: {
    name: "task", icon: "circle-check", words: { zh: "一个任务", en: "Task" },
    when: { zh: "在正文里显示一个任务现在的样子。", en: "One task, shown in the text as it stands now." },
    examples: [{ zh: "task: 核对初稿\nid: task:it12bhwxblp5xmmv", en: "task: Check the first draft\nid: task:it12bhwxblp5xmmv" }],
  },
});
export const taskTagNames = give(componentNames, {
  id: "task.block-tags", feature: "component.kinds", data: { space: "label" },
});
export const oldTaskWriter = oldWriter(tasks, "task.legacy-records");
export const followTask = operation({
  ...followWords, id: "task.follow-move", feature: "task.follows-page",
  name: { zh: "随原文移动任务", en: "Move tasks with their passage" },
  writes: [writes(tasks, { fields: ["home"] })],
});

export const taskModule = contract({
  id: "task", name: { zh: "任务", en: "Tasks" }, what: { zh: "任务，以及它们的状态、日期、子任务和要等的事。", en: "Tasks with state, day, subtasks and what they wait for." },

  needs: [detailModule, anchorModule], uses: [clipboard], collections: [tasks], reads: [projects, anchorPassages, registeredFiles], settings: [defaultDue],
  operations: {
    addTaskPassages, archiveTask, assignTask, cancelTask, reconcileNote, checkboxes, createTask, deleteTask, deletedPlaces, editDescription, finishTask, followTask, openFromSelection,
    getTask, getDescription, importTeamTasks: oldTaskWriter.team, importSoloTasks: oldTaskWriter.solo,
    listTasks, listCheckboxes, listDeleted, makeNoteTask, moveTask, readSource, promoteCheckbox, reopenTask, restoreTask,
    setAcceptor, setPermission, repeatTask, skipTask, splitTask, submitTask, takeLine, updateTask, updateCheckbox, writeLine, writePage,
  },
  events: [created, deleted, finished, moved, restored, submitted, updated],
  follows: {
    markLine: { event: created, runs: "once", feature: "task.checkbox" },
    unmarkLine: { event: deleted, runs: "once", feature: "task.minimal-rewrite" },
  },
  points: [
    askers,
    beside, ties,
  ],
  gives: [
    give(itemParts, { id: "passages", feature: "task.open-source", data: { on: ["task"], name: taskFields.passages, place: "folded", order: 236, tab: tabs.relations, as: "own" } }),
    taskBlockKind,
    taskTagNames,
    give(counted, { id: "task.counted", feature: "metrics.completed", data: { metrics } }),
    give(dated, { id: "task.dated", feature: "task.due", data: {} }),
    give(eraseDependents, { id: "task.erase-staying", feature: "store.erase-dialog", data: { of: tasks.id } }),
    give(followers, { id: "task.follow-move", feature: "task.follows-page", data: { kind: "tasks" } }),
    give(itemSources, { id: "task.found", feature: "search.items", data: { kind: "task", name: taskItem.name, icon: taskItem.icon } }),
    command(openFromSelection, { needs: "note", icon: "square-check-big" }),
    way("menu", openFromSelection, { id: "task.from-selection-menu", at: "editor", group: "change", icon: "square-check-big", needs: "note" }),
    give(items, { id: "task.item", feature: "detail.item", data: taskItem }),
    command(makeNoteTask, { needs: "note", icon: makeNoteDialog.icon }),
    makeNoteDialog,
    way("menu", makeNoteTask, { id: "task.make-note-menu", at: "editor", group: "change", icon: makeNoteDialog.icon, needs: "note" }),
    give(noteMarks, { id: "task.marks", feature: "task.open-source", data: {} }),
    command(openNew, { id: "task.new", name: { zh: "新建任务", en: "New task" }, input: { by: createTask.id }, icon: "plus", replaces: ["team/orbit-board/command/new-task", "personal/orbit-board/command/new-task"] }),
    createTaskAct,
    give(managedNotes, { id: "task.notes", feature: "task.minimal-rewrite", data: {} }),
    give(itemParts, { id: "task.of-project", feature: "project.page", data: { ...ofProject, on: ["project"] } }),
    give(oldKinds, { id: "task.old", feature: oldTaskWriter.team.feature, data: { feature: oldTaskWriter.team.feature } }),
    taskPassagesDialog,
    give(progressPoint, { id: "task.progress", feature: "inbox.progress", data: {} }),
    give(noteRegions, { id: "task.readable", feature: "task.readable-copy", data: { use: "task.write-page" } }),
    give(reference, { id: "task.reference", feature: "task.follows-page", data: {} }),
    command(takeLine, { id: "task.review-line", input: {}, name: reviewLine, needs: "note", icon: reviewLineDialog.icon }),
    reviewLineDialog,
    way("menu", takeLine, { id: "task.review-line-menu", name: reviewLine, at: "editor", group: "change", icon: reviewLineDialog.icon, needs: "note" }),
    give(itemRules, { id: "task.talk", feature: "comment.in-item", data: { kind: "task" } }),
    give(waitingPoint, { id: "task.waiting", feature: "inbox.task-card", data: {} }),
  ],
  labels: {
    ...taskFields, ...other,
    askedBy: { ...taskFields.askedBy, feature: "task.permission" }, acceptor: { ...taskFields.acceptor, feature: "task.permission" },
    editing: { ...taskFields.editing, feature: "task.permission" }, editors: { ...taskFields.editors, feature: "task.permission" },
    assignees: solo.assignees, "team-assignees": { ...taskFields.assignees, feature: "task.permission" }, "solo-assign": solo.assign,
    ready: { zh: "可开始", en: "Ready" }, overdue: { zh: "逾期", en: "Overdue" }, dependents: { zh: "后续", en: "Dependents" }, checklist: { zh: "清单", en: "Checklist" }, belongs: { zh: "归属", en: "Belongs to" },
    "waits-for": { zh: "等待“{title}”完成", en: "Waits for {title}" }, "waits-until": { zh: "等到 {day}", en: "Waits until {day}" }, "waits-not-here": { zh: "等待还没到这台设备的内容", en: "Waits for something that isn't here yet" },
    "waits-circle": { zh: "互相放到了对方下面，请选择", en: "Each was put below the other: choose" }, "waits-acceptance": { zh: "等待 {person} 验收", en: "Waits for {person} to accept" },
    "accepted-by": { zh: "{person} 已验收", en: "Accepted by {person}" }, "accepted-for": { zh: "{person} 代 {other} 验收", en: "Accepted by {person} for {other}" },
    "changed-since": { zh: "验收后又改了{fields}", en: "Changed since it was accepted: {fields}" }, "undo-kept": { zh: "说明后来又改过，所以保留了子任务“{title}”，步骤没有丢。", en: "The description was changed since, so the subtask “{title}” stays and its step isn't lost." }, "made-task": { zh: "已转为任务", en: "Now a task" },
  },
  skill: {
    zh: "先用 task.get 看任务，修改时把 revision 作为 expect 交回。说明超过 4,000 字时 task.get 只给 descriptionPreview 开头：要替换全文须先用 task.get-description 读取并传回 digest，添加或勾选步骤、修改一处文字则用 task.edit-description。自己计划的步骤写成说明里的复选框，不要建成任务；只有需要别人单独负责或等待的部分才用 task.split。做完用 task.submit，由人验收。可以直接设置重复、取消、跳过、归档、删除、恢复和重新打开尚未验收的任务，所有修改均可撤销；已验收的任务只能由人重新打开，更改编辑权限需要先征得同意。",
    en: "Read a task with task.get and give its revision back as expect when you change it. When a description exceeds 4,000 characters, task.get returns only descriptionPreview: read it whole with task.get-description and pass back its digest to replace it, or use task.edit-description to add or tick a step or change one passage. Write the steps that you plan for yourself as checkboxes in the description, not as tasks; use task.split only for parts that somebody else does or something waits for. When you are finished use task.submit; a person accepts. You can set repeats, cancel, skip, archive, delete, restore and reopen unaccepted work directly with Undo. Only a person can reopen accepted work, and changing editing permissions needs a yes first.",
  },
});

export type TaskPatch = Patch<typeof tasks>;
