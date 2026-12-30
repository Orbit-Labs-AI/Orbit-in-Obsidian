import {
  collection, command, contract, day, dialog, either, event, flag, give, key, list, maybe, moment, one, operation, orNull, point, property, service, setting, settingsPart, shape, signal, text, whole, writes,
} from "../kernel/index.ts";
import type { Language, Of, Solid } from "../kernel/index.ts";
import { accessModule, recordRule } from "./access.ts";
import { startsWithOrbit } from "./config.ts";
import { docmodelModule, managedNotes, noteRegions } from "./docmodel.ts";
import { documentModule } from "./document.ts";
import { deviceTakers, oldDevice, taken } from "./transfer.ts";

const NOTES = 1_000_000;
export const PATH = 1_100;
/** The longest head that a run can keep, the longest list, and how many runs stay. */
export const HEAD = 200_000, MOST = 500, RUNS = 50;

const notePath = text(PATH, { zh: "哪篇笔记：在仓库中的路径，如 Projects/Delta.md，或持久编号（file:…）", en: "The note: its path in the vault, such as Projects/Delta.md, or its lasting key (file:…)" });
const person = text(80), agentName = text(200), tag = text(200), propertyName = text(200);

export const pageTypes = {
  Guide: { zh: "指南", en: "Guide" }, Plan: { zh: "方案", en: "Plan" }, Design: { zh: "设计", en: "Design" }, Meeting: { zh: "会议", en: "Meeting" },
  Report: { zh: "报告", en: "Report" }, Content: { zh: "内容", en: "Content" }, Board: { zh: "看板", en: "Board" }, Note: { zh: "笔记", en: "Note" },
  Changelog: { zh: "更新日志", en: "Changelog" }, Log: { zh: "日志", en: "Log" }, Research: { zh: "调研", en: "Research" }, Summary: { zh: "摘要", en: "Summary" },
} as const;
const pageType = one(pageTypes);
export type PageType = Of<typeof pageType>;

const dates = { feature: "property.model", type: maybe(day()) } as const;
export const added = property({ id: "added", ...dates, name: { zh: "创建日期", en: "Added" }, replaces: ["team/orbit-identity/property/added", "personal/orbit-personal/property/added", "team/orbit-identity/property/created"] });
export const updated = property({ id: "updated", ...dates, name: { zh: "更新日期", en: "Updated" }, replaces: ["team/orbit-identity/property/updated", "personal/orbit-personal/property/updated"] });
export const agents = property({ id: "Agent", feature: "property.model", type: list(agentName, MOST), name: { zh: "参与的 Agent", en: "Agents that worked on it" }, replaces: ["team/orbit-identity/property/Agent", "personal/orbit-personal/property/Agent"] });
export const types = property({ id: "Types", feature: "property.model", type: list(pageType, 12), name: { zh: "笔记类型", en: "Kinds of note" }, replaces: ["team/orbit-identity/property/Types", "personal/orbit-personal/property/Types", "team/orbit-core/property/type"] });
const inTeam = { when: { workspace: "team" } } as const;
/** How agents stand among the authors of a note, as in dev.23: one word for all of them. Which ones they were says `Agent`. */
export const agentAuthor = "agent";
export const authors = property({ id: "Author", feature: "property.change-authors", ...inTeam, type: list(person, MOST), name: { zh: "作者", en: "Authors" }, replaces: ["team/orbit-identity/property/Author", "team/orbit-core/property/orbit_author"] });
export const owner = property({ id: "Owner", feature: "property.transfer-owner", ...inTeam, type: maybe(person), name: { zh: "所有者", en: "Owner" }, replaces: ["team/orbit-identity/property/Owner", "team/orbit-identity/property/orbit_owner"] });
export const reviewers = property({ id: "Reviewer", feature: "property.change-reviewers", ...inTeam, type: list(person, MOST), name: { zh: "审阅人", en: "Reviewers" }, replaces: ["team/orbit-identity/property/Reviewer", "team/orbit-identity/property/orbit_reviewers"] });

/** What a note says about itself. What it lacks is null, never empty. What stands there and can't be read is null too, and named in `unclear`: an owner who can't be read is not "nobody". */
export const about = shape({
  path: text(PATH), added: orNull(day()), updated: orNull(day()), agents: orNull(list(agentName, MOST)), types: orNull(list(pageType, 12)),
  people: orNull(shape({ authors: orNull(list(person, MOST)), owner: orNull(person), reviewers: orNull(list(person, MOST)) }), {
    zh: "作者、所有者和审阅人；工作空间不在笔记里记录人员时为 null", en: "Authors, owner and reviewers; null where the workspace keeps no people in its notes",
  }),
  unclear: list(propertyName, MOST, { zh: "写了但读不懂的属性", en: "Properties that stand there and can't be read" }),
});
export type About = Of<typeof about>;
export interface PropertyReads {
  /** From what Obsidian has read already, at once. Null: no such note, or not read yet. */
  of(path: string): About | null;
}
export const propertyReads = point<Record<string, never>, PropertyReads>({ id: "property.reads", feature: "property.model", name: { zh: "笔记的属性", en: "Properties of notes" }, eager: true });
export const changed = signal<{ readonly paths: readonly string[] }>({ id: "property.updated", feature: "property.model", name: { zh: "笔记的属性有变化", en: "Properties of notes changed" } });

export type PropertyKind = "date" | "multitext" | "text";
/** The values as Obsidian reads them, by the names that stand in the note. */
export type PropertyValues = Readonly<Record<string, unknown>>;
/** One property of an open note, or the end of its title bar, for as long as it is shown. */
export interface PropertyPlace {
  readonly el: HTMLElement;
  readonly path: string;
  readonly signal: AbortSignal;
  /** What stands in the open note at this moment, also before it is saved. */
  values(): PropertyValues;
  /** Hears it at once and after every change. A change by Orbit may be heard late: whoever has written asks for `values`. */
  follow(hear: (values: PropertyValues) => void): void;
  /** Gives the keyboard back to the row, as after Escape; from the title bar, to the note. */
  leave(): void;
}
/** Asked anew whenever the values change. False leaves the place to Obsidian. */
export type PropertyTakes = (path: string, values: PropertyValues, name: string) => boolean;
/** Obsidian's side of properties. Everything ends with the signal that is passed. */
export interface PropertyHost {
  /** From the saved note. Null: not read yet. */
  values(path: string): PropertyValues | null;
  changed(tell: (path: string) => void, signal: AbortSignal): void;
  /** Tells Obsidian the kinds until Orbit is unloaded; writes nothing into the vault. */
  kinds(of: Readonly<Record<string, PropertyKind>>, signal: AbortSignal): void;
  /** Draws the value of a property in place of Obsidian's own field, in every open note. */
  draw(names: readonly string[], takes: PropertyTakes, show: (place: PropertyPlace, name: string) => void, signal: AbortSignal): void;
  /** Draws at the end of the title bar, while the note doesn't show this property itself and there is room. */
  drawTitle(name: string, takes: PropertyTakes, show: (place: PropertyPlace) => void, signal: AbortSignal): void;
  /** Whether the person is writing in the properties of this note. */
  isEditing(path: string): boolean;
  /** Folders from which Templates and Templater take their notes. */
  templates(): readonly string[];
}
export const propertyHost = service<PropertyHost>("host.properties", { zh: "当前无法读取笔记属性。", en: "Properties cannot be read here." }, ["property"]);

export const refusals = {
  "no-note": { zh: "没有这篇笔记", en: "There is no such note" },
  left: { zh: "Orbit 不改这个文件的属性：它不是笔记，或是模板、绘图、归档笔记", en: "Orbit leaves the properties of this file alone: it is no note, or a template, a drawing or in the archive" },
  unclear: { zh: "这篇笔记的属性有写法无法确定，已保持原样", en: "It is not certain how the properties of this note are meant, so they stay as they are" },
  changed: { zh: "这篇笔记刚有修改，请再试一次", en: "This note changed a moment ago. Try again" },
  "no-properties": { zh: "这个工作空间设为不写笔记属性", en: "This workspace writes no properties into notes" },
  nothing: { zh: "没有说明要改什么", en: "Nothing was named that should change" },
} as const;
const peopleRefusals = { ...refusals, "no-person": { zh: "找不到这个人，请选择一位成员", en: "Nobody is known by that name. Choose a member" } } as const;

/** Whom or what to add and take out, counted from the list as it is when it is written; or exactly this list, if the note still has the one that was read. */
const listChange = <T extends string>(of: Solid<T>) => either(
  shape({ add: list(of, MOST, { zh: "加入，以写入时的名单为准", en: "Goes into the list as it is then" }), remove: maybe(list(of, MOST)) }),
  shape({ remove: list(of, MOST, { zh: "去掉", en: "Goes out of it" }) }),
  shape({
    set: list(of, MOST, { zh: "正好是这些；空列表表示清空", en: "Exactly these; an empty list clears it" }),
    was: list(of, MOST, { zh: "读到时的名单；已经不同就拒绝并说明 changed", en: "The list as it was read; refused as `changed` if it is another one by now" }),
  }),
);
const dryRun = maybe(flag({ zh: "只检查，不写入", en: "Check everything and write nothing" }));

export const getProperties = operation({
  id: "property.get", feature: "property.model", does: "read", agent: "may",
  name: { zh: "查看笔记属性", en: "Read the properties of a note" },
  what: { zh: "给出 Orbit 维护的属性；null 表示没有或读不懂。", en: "Gives the properties that Orbit keeps; null means that one is missing or can't be read." },
  input: shape({ path: notePath }), output: about, refuses: { "no-note": refusals["no-note"] },
  example: { input: { path: "Projects/Delta.md" } },
});
const inNote = { does: "reach", stays: "here", output: about } as const;
export const updateProperties = operation({
  id: "property.update", feature: "property.safe-edit", ...inNote, agent: "may", properties: [added, updated, agents, types],
  name: { zh: "修改笔记属性", en: "Change properties of a note" },
  what: { zh: "修改日期、参与的 Agent 和笔记类型。只写要改的；其余各行和正文保持不变。", en: "Changes the dates, the agents that worked on it and the kinds of note. Name only what changes; every other line and the text stay as they are." },
  input: shape({ path: notePath, added: maybe(day()), updated: maybe(day()), agents: maybe(listChange(agentName)), types: maybe(list(pageType, 12)), dryRun }),
  refuses: refusals,
  says: ({ path }, language) => language === "zh" ? `修改“${path}”的属性` : `Change the properties of "${path}"`,
  saysField: "path",
  example: { input: { path: "Projects/Delta.md", types: ["Plan"] } },
});
export const updatePeople = operation({
  id: "property.update-people", feature: "property.change-reviewers", ...inNote, ...inTeam, agent: "may", properties: [authors, reviewers, updated],
  name: { zh: "修改作者和审阅人", en: "Change authors and reviewers" },
  what: { zh: "加入或去掉作者、审阅人，或改成指定的名单。Agent 可以是作者，写作 agent；不能是审阅人。", en: "Adds or takes out authors and reviewers, or sets exactly this list. An agent can be an author, written as agent, never a reviewer." },
  input: shape({ path: notePath, authors: maybe(listChange(person)), reviewers: maybe(listChange(person)) }),
  refuses: { ...peopleRefusals, "not-yours": { zh: "这篇笔记没有所有者，不能把自己加为作者并获得转交权限", en: "You cannot give yourself the right to hand over an unowned note by adding yourself as an author" } },
  says: ({ path }, language) => language === "zh" ? `修改“${path}”的作者或审阅人` : `Change the authors or reviewers of "${path}"`,
  saysField: "path",
  replaces: ["team/orbit-identity/operation/document.author", "team/orbit-identity/operation/document.authors", "team/orbit-identity/operation/document.reviewers"],
});
export const handOver = operation({
  id: "property.hand-over", feature: "property.transfer-owner", ...inNote, ...inTeam, agent: "asks", resumes: true, properties: [owner, updated],
  name: { zh: "转交笔记", en: "Hand over a note" },
  what: { zh: "把笔记交给另一位成员。只有所有者或维护者可以转交；没有所有者时，作者也可以。Agent 不能成为所有者。", en: "Gives the note to another member. Only its owner or a maintainer can; without an owner an author can too. An agent never becomes the owner." },
  input: shape({ path: notePath, to: person, from: orNull(person, { zh: "读到的所有者；null 表示没有。读不懂时不要写 null，会被拒绝并说明 unclear", en: "The owner as it was read; null for nobody. One who can't be read isn't nobody: refused as `unclear`" }) }),
  refuses: { ...peopleRefusals, "not-yours": { zh: "只有所有者或维护者可以转交这篇笔记", en: "Only the owner of this note or a maintainer can hand it over" } },
  says: ({ path, to }, language, nameOf) => language === "zh" ? `把“${path}”转交给 ${nameOf(to)}` : `Hand "${path}" over to ${nameOf(to)}`,
  saysField: "path",
  replaces: ["team/orbit-identity/operation/document.owner"],
});

/** Who gave which note to whom. Shared, because rights hang on it. It is written before the note, and "done" once the note says so; one that stays open did not happen. */
export const handovers = collection({
  id: "property.handovers", feature: "property.transfer-owner", name: { zh: "转交记录", en: "Handovers" },
  key: { key: key("handover") },
  fields: {
    file: maybe(key("file", { zh: "哪篇笔记", en: "Which note" })), from: maybe(person), to: person,
    done: flag({ zh: "笔记里已经写好", en: "The note says so" }),
  },
});
export const handedOver = event({ id: "property.handed-over", feature: "property.transfer-owner", name: { zh: "转交了笔记", en: "Handed a note over" }, of: handovers, is: "changed", fields: ["done"], to: { done: [true] } });
/** Orbit calls it by itself. It only names the handover, and what is written comes from the memory of the module: whoever else calls it can put nothing in. */
export const saveHandover = operation({
  id: "property.save-handover", feature: "property.transfer-owner", does: "write", ...inTeam, agent: "may",
  name: { zh: "记下一次转交", en: "Keep a handover" }, what: { zh: "转交笔记时由 Orbit 自己调用，只说是哪一次。", en: "Called by Orbit itself while it hands a note over; it only names which handover." },
  input: shape({ handover: key("handover", { zh: "哪一次转交", en: "Which handover" }) }), refuses: { "not-prepared": { zh: "只能由 Orbit 自己调用", en: "Only Orbit itself calls this" } },
  writes: [writes(handovers, { create: true, fields: ["done"] })],
  says: (_, language) => language === "zh" ? "记下笔记的转交" : "Keep the handover of a note",
});
export const creditNote = operation({
  id: "property.credit", feature: "property.edit-credit", ...inNote, agent: "may", properties: [authors, owner, reviewers, added, updated, agents, types],
  name: { zh: "记下作者和日期", en: "Record author and date" },
  what: { zh: "本人停笔后由 Orbit 自己调用：按他刚写下的内容更新作者和日期；改动已撤回时恢复原样。没有这样的改动就什么都不写。", en: "Called by Orbit itself once the person has stopped writing: brings author and date up to what he has just typed, or back when he took it back. Without such an edit it writes nothing." },
  input: shape({ path: notePath }), refuses: refusals,
  says: ({ path }, language) => language === "zh" ? `记下“${path}”的作者和日期` : `Record author and date of "${path}"`,
  saysField: "path",
});

const noteChange = shape({
  what: one(["renamed", "removed", "filled", "set", "format", "tag", "order"]),
  name: propertyName, to: maybe(propertyName),
}, { zh: "一处修改；tag 表示去掉一个标签", en: "One change; tag means that a tag goes" });
export type NoteChange = Of<typeof noteChange>;
export const reasons = {
  duplicate: { zh: "有属性重复", en: "a property stands there twice" }, unclear: { zh: "有写法无法确定", en: "it is not certain how a line is meant" },
  unreadable: { zh: "Obsidian 读不了这些属性", en: "Obsidian can't read these properties" }, locked: { zh: "文件读不了", en: "the file can't be read" },
  changed: { zh: "之后又有修改", en: "it was changed since" }, gone: { zh: "找不到这篇笔记", en: "the note is no longer there" },
  empty: { zh: "整理后笔记会变成空白", en: "nothing would be left of the note" }, right: { zh: "没有编辑权限", en: "you may not edit it" },
  alone: { zh: "按现在的设置，Orbit 不改这篇笔记", en: "Orbit leaves this note alone by the settings of now" },
  newer: { zh: "之后又整理过", en: "The note was tidied again since" },
} as const;
const reason = one(reasons);
const rowFields = {
  path: text(PATH), changes: list(noteChange, MOST),
  kept: list(propertyName, MOST, { zh: "值不明确而保留的属性", en: "Properties that stay because their value is not clear" }),
  missing: list(propertyName, MOST, { zh: "方案里有而笔记里没有的属性；只说明，不猜测", en: "Properties that the note lacks; they are told, never guessed" }),
  refused: orNull(reason),
  stands: maybe(shape({ says: shape({ zh: text(500), en: text(500) }), line: orNull(whole(1, NOTES)) }, { zh: "具体是什么写法、在笔记的第几行", en: "What exactly is in the way, and in which line of the note" })),
};
const noteRow = shape(rowFields);
export type NoteRow = Of<typeof noteRow>;

const count = (zh: string, en: string) => whole(0, NOTES, { zh, en });
const removals = {
  removeTags: list(tag, MOST, { zh: "去掉哪些标签；空列表表示都保留", en: "Tags that go; an empty list keeps all" }),
  removeProperties: list(propertyName, MOST, { zh: "去掉哪些自设属性；空列表表示都保留", en: "Properties of the person's own that go; an empty list keeps all" }),
};
const folder = maybe(text(PATH, { zh: "只限这个文件夹；不写就是整个仓库", en: "Only this folder; without it the whole vault" }));
const lookId = { zh: "哪一次查看", en: "Which look" };
/** One look stands for one reading of the notes, one scheme and one choice, so for exactly one set of changes. property.tidy-all takes this as it is; another choice is another look. */
const choice = shape({
  look: text(40, lookId), notes: count("会修改几篇笔记", "How many notes change"), folder, ...removals,
});
export type Choice = Of<typeof choice>;
const quoted = (names: readonly string[], language: Language) => names.map(name => language === "zh" ? `“${name}”` : `"${name}"`).join(language === "zh" ? "" : ", ");
/** Names whatever goes, all of it: this sentence says what was done, and what Undo brings back. */
function removing({ removeTags = [], removeProperties = [] }: Partial<Pick<Choice, keyof typeof removals>>, language: Language): string {
  const zh = language === "zh", parts = [
    ...(removeTags.length ? [`${zh ? "标签" : removeTags.length === 1 ? "the tag " : "the tags "}${quoted(removeTags, language)}`] : []),
    ...(removeProperties.length ? [`${zh ? "属性" : removeProperties.length === 1 ? "the property " : "the properties "}${quoted(removeProperties, language)}`] : []),
  ];
  return parts.length ? zh ? `，并去掉${parts.join("和")}` : ` and remove ${parts.join(" and ")}` : "";
}

export const look = shape({
  choice, notes: count("看了几篇笔记", "How many notes were looked through"),
  tags: list(shape({ tag, notes: count("用在几篇笔记里", "Notes that have it"), suggested: flag({ zh: "标题、文件夹或其他属性已经说明，且正文、查询和数据库没有用到", en: "The title, a folder or another property says the same, and no text, query or base uses it" }) }), 5_000),
  properties: list(shape({ name: propertyName, notes: count("用在几篇笔记里", "Notes that have it"), examples: list(text(200), 3) }), 5_000),
  rows: list(noteRow, MOST), next: orNull(count("继续查看时作为 after 传入", "Pass it as after to read on")),
});
export type Look = Of<typeof look>;
const lookAgain = { "look-again": { zh: "这次查看已失效，或传入的选择与它不同，请重新查看", en: "This look is over, or the choice is another one than it showed. Look again" } } as const;
export const listChanges = operation({
  id: "property.list-changes", feature: "property.normalize-all", does: "read", agent: "may",
  name: { zh: "查看整理会改什么", en: "See what tidying would change" },
  what: { zh: "看一遍笔记的属性，列出整理会带来的修改，以及可以去掉的标签和自设属性。什么都不写入。整理时把回答里的 choice 原样传给 property.tidy-all。", en: "Looks through the properties of all notes and lists what tidying would change, with the tags and own properties that could go. Writes nothing. To tidy, pass the choice of the answer to property.tidy-all as it is." },
  input: shape({
    folder,
    removeTags: maybe(list(tag, MOST, { zh: "去掉哪些标签；不写就用建议的", en: "Tags that go; without it those that are suggested" })),
    removeProperties: maybe(removals.removeProperties),
    look: maybe(text(40, { zh: "沿用这次查看，不再重读笔记；换了选择，回答就是另一次查看", en: "Go on with this look instead of reading the notes again; another choice makes another look" })),
    after: maybe(count("上一次回答里的 next", "next of the answer before")),
  }),
  output: look, progress: shape({ done: count("已看几篇", "Notes looked through"), of: count("共几篇", "Of how many") }),
  refuses: lookAgain, example: { input: { folder: "Projects" } },
});

const runKey = key("run", { zh: "哪一次整理，取自当时的回答或 property.list-runs", en: "Which tidying, from its answer or from property.list-runs" });
export type RunKey = Of<typeof runKey>;
/**
 * A note in a run: its head before and after with the fences, and a digest of everything below. So both whole notes are known,
 * and Orbit touches a note only while it reads, with every word in it, as one of the two. Anything else is \`left\`.
 */
const schemes = {
  seven: { zh: "日期、人员、Agent 和类型", en: "dates, people, agents and kinds" },
  four: { zh: "日期、Agent 和类型", en: "dates, agents and kinds" },
  none: { zh: "不写属性", en: "none" },
} as const;
const stepScheme = one({ ...schemes, dates: { zh: "日期", en: "dates" } });
const step = shape({ path: text(PATH), before: text(HEAD), after: text(HEAD), below: text(40), scheme: maybe(stepScheme), left: maybe(reason) });
export type Step = Of<typeof step>;
/** The way back. One record is one run with all its notes, on the disk before the first note is changed; the oldest goes as a whole. */
export const runs = collection({
  id: "property.runs", feature: "property.undo", name: { zh: "整理记录", en: "Tidying runs" }, place: "device", most: RUNS,
  key: { key: runKey }, shownAs: "name",
  fields: {
    name: text(PATH + 30, { zh: "何时、在哪里，如 2026-12-29 10:31 · 项目", en: "When and where, such as 2026-12-29 10:31 · Projects" }),
    original: maybe(moment({ zh: "个人版的整理时间", en: "When Personal tidied these notes" })),
    state: one({ writing: { zh: "进行中或中途停下", en: "At work, or stopped halfway" }, done: { zh: "已完成", en: "Done" }, undoing: { zh: "正在撤销，或撤销中途停下", en: "Being taken back, or stopped at it" }, undone: { zh: "已撤销", en: "Taken back" } }),
    steps: list(step, NOTES),
    stopped: flag({ zh: "由人停下，或自动继续过一次：不再自己继续", en: "Stopped by a person, or tried once by Orbit itself: it doesn't go on by itself" }),
    single: maybe(flag({ zh: "只整理当前笔记", en: "Only the active note was tidied" })),
  },
});
/** Only for `context.own`: no agent is offered it, and no tool, note or automatic step can call it. */
export const saveRun = operation({
  id: "property.save-run", feature: "property.undo", does: "write", silent: true, agent: "never",
  name: { zh: "记下一次整理", en: "Keep a run" }, what: { zh: "由 Orbit 自己调用。", en: "Called by Orbit itself." },
  input: shape({ run: runKey, ...runs.fields }), writes: [writes(runs, { create: true, fields: ["state", "steps", "stopped"] })],
});

export type SavedRun = Omit<Of<typeof saveRun.input>, "run">;
const ran = {
  run: runKey, name: runs.fields.name, at: moment({ zh: "开始时间", en: "When it began" }), state: runs.fields.state,
  notes: count("涉及几篇笔记", "How many notes it is about"), left: count("其中几篇保持原样", "How many of them were left as they are"),
};
const tidied = shape({
  ...ran, rows: list(shape({ path: text(PATH), why: reason }), MOST, { zh: "保持原样的笔记和原因", en: "The notes that were left, and why" }),
  next: orNull(count("还有更多：作为 after 传给 property.get-run", "There are more: pass it as after to property.get-run")),
});
export type Tidied = Of<typeof tidied>;
const noRun = { "no-run": { zh: "这台设备上没有这次整理的记录", en: "This device doesn't know of this tidying" } } as const;
export const listRuns = operation({
  id: "property.list-runs", feature: "property.undo", does: "read", agent: "may",
  name: { zh: "列出整理记录", en: "List the tidying runs" },
  what: { zh: `列出这台设备上最近 ${RUNS} 次属性整理，最新的在前。继续或撤销时从这里取编号。`, en: `Lists the last ${RUNS} tidyings of properties on this device, the newest first. Whoever goes on with one or takes it back finds it here.` },
  input: shape({}), output: shape({ runs: list(shape(ran), RUNS) }), example: { input: {} },
});
export const getRun = operation({
  id: "property.get-run", feature: "property.undo", does: "read", agent: "may",
  name: { zh: "查看一次整理", en: "Read a tidying run" },
  what: { zh: "说明一次整理到了哪一步，以及哪些笔记保持原样、为什么。", en: "Says how far a tidying got, and which notes it left as they are and why." },
  input: shape({ run: runKey, after: maybe(count("上一次回答里的 next", "next of the answer before")) }), output: tidied, refuses: noRun,
});

const seven = [agents, authors, owner, reviewers, types, added, updated] as const;
const running = {
  running: { zh: "正在整理，请稍候", en: "Orbit is tidying already" },
  "no-way-back": { zh: "没能保存撤销所需的内容，因此没有修改任何笔记", en: "The way back could not be saved, so no note was changed" },
  "no-properties": refusals["no-properties"],
  "not-yours": { zh: "只有维护者可以整理所有笔记", en: "Only a maintainer can tidy all notes" },
} as const;
export const tidyNote = operation({
  id: "property.tidy", feature: "property.normalize-note", does: "reach", stays: "here", agent: "may", properties: seven,
  name: { zh: "整理这篇笔记的属性", en: "Tidy the properties of this note" },
  what: { zh: "把旧名称、顺序和写法改成 Orbit 的方案。不猜测缺少的值，看不明白的保持原样。", en: "Brings old names, order and form into the workspace's own scheme. Missing values are never guessed, and what isn't clear stays." },
  input: shape({
    path: notePath, dryRun,
    removeTags: maybe(list(tag, MOST, { zh: "去掉哪些标签；不写就都保留", en: "Tags that go; without it all stay" })),
    removeProperties: maybe(list(propertyName, MOST, { zh: "去掉哪些自设属性；不写就都保留", en: "Properties of the person's own that go; without it all stay" })),
  }),
  output: shape({ ...rowFields, run: maybe(key("run", { zh: "撤销时传给 property.undo-tidy；没有修改时不给出", en: "For property.undo-tidy; missing when nothing was changed" })) }), refuses: {
    ...refusals, running: running.running, "no-way-back": running["no-way-back"],
    "not-yours": { zh: "整理会改变笔记的转交权限，请让维护者亲自整理。", en: "Tidying would change who can hand over the note. Ask a maintainer to tidy it in person." },
  },
  says: ({ path, ...more }, language) => (language === "zh" ? `整理“${path}”的属性` : `Tidy the properties of "${path}"`) + removing(more, language),
  saysField: "path",
  replaces: ["team/orbit-identity/operation/document.normalize", "personal/orbit-personal/operation/document.normalize"],
});
const ofMany = { does: "reach", stays: "here", agent: "may", resumes: true, output: tidied, progress: listChanges.progress, properties: seven } as const;
export const tidyAll = operation({
  id: "property.tidy-all", feature: "property.normalize-all", ...ofMany,
  name: { zh: "整理所有笔记的属性", en: "Tidy the properties of all notes" },
  what: { zh: "按 property.list-changes 给出的 choice 整理，不多也不少。之后有修改的笔记保持原样并列出；可以用 property.undo-tidy 撤销。同一次查看只整理一次，再次调用就接着做完。团队中由维护者进行。", en: "Does what the choice of property.list-changes says, no more and no less. A note that was changed since is left and named; property.undo-tidy takes it back. One look is tidied once: asked again, it is finished. In a team a maintainer does it." },
  input: choice, refuses: { ...running, ...lookAgain },
  says: ({ notes, folder, ...more }, language) => (language === "zh" ? `整理${folder ? `“${folder}”中` : ""} ${notes} 篇笔记的属性` : `Tidy the properties of ${notes} ${notes === 1 ? "note" : "notes"}${folder ? ` in "${folder}"` : ""}`) + removing(more, language),
  replaces: ["team/orbit-identity/operation/document.normalizeAll", "personal/orbit-personal/operation/document.normalizeAll"],
});
const ofRun = { ...ofMany, input: shape({ run: runKey }), refuses: { ...running, ...noRun } } as const;
export const continueTidy = operation({
  id: "property.continue-tidy", feature: "property.normalize-all", ...ofRun,
  name: { zh: "继续整理", en: "Go on tidying" }, what: { zh: "接着做中途停下的整理；已改的不再改。", en: "Goes on with a tidying that was stopped; what is done isn't done again." },
  says: ({ run }, language, nameOf) => language === "zh" ? `继续整理笔记属性（${nameOf(run)}）` : `Go on with the tidying of ${nameOf(run)}`,
});
export const undoTidy = operation({
  id: "property.undo-tidy", feature: "property.undo", ...ofRun,
  name: { zh: "撤销整理", en: "Take back a tidying" },
  what: { zh: `恢复一次整理之前的属性，最多可追溯最近 ${RUNS} 次。每次都要说明是哪一次；之后又有修改的笔记保持原样并列出。`, en: `Gives notes the properties that they had before one of the last ${RUNS} tidyings, which has to be named. A note that was changed since is left and named.` },
  says: ({ run }, language, nameOf) => language === "zh" ? `撤销笔记属性的整理（${nameOf(run)}）` : `Take back the tidying of ${nameOf(run)}`,
  replaces: ["personal/orbit-personal/operation/document.undoNormalize"],
});
/** Personal 0.0.12 kept its way back in a file of its own. A run comes over with the notes that still have the properties it gave them; it is read and never changed. */
export const takeOver = operation({
  id: "property.take-over", feature: "property.undo", does: "reach", stays: "here", agent: "may", uses: [oldDevice],
  name: { zh: "接管旧版的整理记录", en: "Take over the tidying runs of the old version" },
  what: { zh: "切换之后由 Orbit 调用一次：个人版最近的整理仍可撤销。之后改过的笔记会列出。", en: "Called by Orbit once after the switch: the last tidyings of Personal can still be taken back. Notes that were changed since are named." },
  input: shape({}), output: taken, says: (_, language) => language === "zh" ? "接管旧版的属性整理记录" : "Take over the tidying runs of the old version",
});
const openOptions = shape({ history: maybe(flag({ zh: "从最近一次整理开始", en: "Start with the most recent run" })) });
export const tidySettingsName = { zh: "整理笔记属性…", en: "Tidy the properties of notes…" };
export const openTidy = operation({
  id: "property.open", feature: "property.normalize-all", does: "read", agent: "may", opens: "page",
  name: { zh: "撤销笔记属性整理…", en: "Undo property tidying…" }, what: { zh: "打开整理窗口。将 history 设为 true 可查看之前的整理并选择撤销。", en: "Opens the tidying window. Set history to true to review past runs and choose one to undo." },
  input: openOptions,
});

export const auto = setting({
  id: "property.auto-author", feature: "property.edit-credit", type: flag(), normal: true, for: "team", agent: "may", level: "advanced", at: "files/into-notes", order: 30, when: { workspace: "team" },
  name: { zh: "自动记录笔记作者", en: "Auto-record note authors" }, what: { zh: "新建或修改笔记时，自动在笔记属性中记录作者姓名与更新日期。执行撤销操作时，自动写入的作者与日期信息也会一并撤销。", en: "Automatically records the author and date in note properties when notes are created or edited. Undoing the edit reverts these property updates as well." },
  says: {
    on: { zh: "修改正文后，Orbit 在停笔后{记下作者和日期}。", en: "When the body changes, Orbit {records the author and date} after you stop typing." },
    off: { zh: "修改正文后，Orbit {不记作者和日期}。", en: "When the body changes, Orbit {doesn't record the author or date}." },
  },
  words: [{ zh: "作者 署名 属性 自动写入 更新时间", en: "author attribution property metadata updated timestamp" }, { zh: "笔记顶部自动多出作者属性", en: "notes automatically get author properties" }],
  replaces: [{ key: "team/orbit-identity/setting/autoAttributeNewNotes", read: old => (typeof old === "boolean" ? old : undefined) }],
});
const scheme = { feature: "property.model", level: "advanced", at: "files/into-notes", order: 20 } as const;
const words = [{ zh: "属性 元数据 日期 类型 不写属性 更新时间", en: "properties frontmatter metadata dates types updated" }, { zh: "不想让插件改我的笔记", en: "stop the plugin from writing into my notes" }];
export const ownScheme = setting({
  id: "property.own-scheme", ...scheme, name: { zh: "笔记的属性", en: "Properties of notes" }, for: "person", agent: "may", when: { workspace: "solo" }, words,
  type: one({ four: schemes.four, none: schemes.none }), normal: "four",
  what: { zh: "选择 Orbit 自动在笔记属性中维护日期、Agent 与类型信息，或完全不写入属性。停用后，Orbit 的其他功能仍正常使用。", en: "Choose whether Orbit maintains dates, agents, and note kinds in note properties, or writes no properties at all. All other Orbit features keep working if disabled." },
  says: {
    four: { zh: "Orbit 维护笔记的{日期、Agent 和类型}。", en: "Orbit keeps {the dates, the agents and the kinds} of a note." },
    none: { zh: "Orbit {不在笔记里写属性}。", en: "Orbit {writes no properties into notes}." },
  },
});
export const teamScheme = setting({
  id: "property.team-scheme", ...scheme, name: { zh: "共享笔记的属性", en: "Properties of shared notes" }, for: "team", agent: "may", when: { workspace: "team" }, words,
  type: one(schemes), normal: "seven",
  what: { zh: "对整个团队生效，决定 Orbit 自动在共享笔记属性中维护人员、日期、Agent 与类型等字段，或不写入属性。不写入属性时，其他功能不受影响。", en: "Applies to the whole team and controls which properties Orbit maintains in shared notes, or disables writing them. All other features keep working without these properties." },
  says: {
    seven: { zh: "Orbit 维护笔记的{日期、作者、所有者、审阅人、Agent 和类型}。", en: "Orbit keeps {the dates, authors, owner, reviewers, agents and kinds} of a note." },
    four: { zh: "Orbit 维护笔记的{日期、Agent 和类型}。", en: "Orbit keeps {the dates, the agents and the kinds} of a note." },
    none: { zh: "Orbit {不在笔记里写属性}。", en: "Orbit {writes no properties into notes}." },
  },
});

export const tidyDialog = dialog({ id: "property.tidy-window", feature: "property.normalize-all", name: { zh: "整理笔记属性", en: "Tidy the properties of notes" }, icon: "list-checks", size: "medium", input: openOptions });

export const propertyModule = contract({
  id: "property", name: { zh: "属性", en: "Properties" },
  what: { zh: "按工作空间自己的方案读写和整理笔记开头的属性。", en: "Reads, writes and tidies the properties at the head of a note after the workspace's own scheme." },
  needs: [docmodelModule, documentModule, accessModule], collections: [handovers, runs],
  operations: {
    continueTidy, creditNote, getProperties, getRun, handOver, listChanges, listRuns, openTidy, saveHandover, saveRun, takeOver, tidyNote, tidyAll, undoTidy, updateProperties, updatePeople,
  },
  events: [handedOver], signals: [changed],
  settings: [auto, ownScheme, teamScheme],
  properties: seven,
  points: [propertyReads],
  gives: [
    give(startsWithOrbit, { id: "property.credit", feature: "property.edit-credit", data: null }),
    recordRule(handovers, (change, by) => {
      if (!by.restores && !by.solo) {
        if (change.is === "create" && change.set.file && change.set.to && change.set.done === false) return { yes: true };
        if (change.is === "change" && change.field === "done" && !change.old && change.new &&
          change.before.$.made.device === by.device && change.before.$.made.by?.person === by.person) return { yes: true };
      }
      return { yes: false, code: "not-allowed", says: { zh: "转交记录只能随笔记的转交更新。", en: "Only handing over the note can change its history." } };
    }),
    settingsPart({ id: "property.maintenance", feature: "property.normalize-all", name: tidySettingsName, icon: "list-checks", at: "maintenance", order: 20 }),
    give(managedNotes, { id: "property.notes", feature: "property.safe-edit", data: {} }),
    command(openTidy, { input: { history: true }, icon: "history", replaces: ["personal/orbit-personal/command/undo-normalize-document-properties"] }),
    give(noteRegions, { id: "property.owner", feature: "property.transfer-owner", data: { use: handOver.id, sealed: true }, ...inTeam }),
    give(propertyReads, { id: "property.reads", feature: "property.model", data: {} }),
    give(deviceTakers, { id: "property.take-over", feature: "property.undo", data: { name: runs.name!, take: takeOver } }),
    command(tidyNote, { icon: "list-checks", needs: "note", replaces: ["team/orbit-identity/command/normalize-document-properties", "personal/orbit-personal/command/normalize-document-properties"] }),
    tidyDialog,
  ],
  skill: {
    zh: "修改属性用 property.update，不要用 docmodel.patch。批量整理前，先用 property.list-changes 展示预览，再把返回的 choice 原样提交给 property.tidy-all，等本人在 Orbit 中确认。完成后，用一句话说明改了几篇、可以撤销，再列出跳过的笔记。除非本人要求，否则不要移除建议之外的标签和属性。撤销前先用 property.list-runs 确定要撤销哪一次。",
    en: "Change properties with property.update, not docmodel.patch. For a batch, show the preview from property.list-changes. Submit its exact choice to property.tidy-all and wait for the person to confirm in Orbit. Then say in one sentence how many notes changed and that the changes can be undone. List the skipped notes. Remove only the suggested tags and properties unless the person asks otherwise. Before undoing a batch, identify it with property.list-runs.",
  },
});
