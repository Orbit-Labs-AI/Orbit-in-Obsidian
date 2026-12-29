import {
  collection, command, contract, day, dialog, flag, give, list, maybe, one, operation, orNull, point, property, service, setting, shape, signal, text, whole, writes,
} from "../kernel/index.ts";
import type { Day, Key, Of } from "../kernel/index.ts";

const PATH = 1_100, HEADING = 200_000, MOST = 500;
export const RUNS = 50, STEPS = 100;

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
export const added = property({ id: "added", ...dates, name: { zh: "创建日期", en: "Added" }, replaces: ["team/orbit-identity/property/added", "personal/orbit-personal/property/added"] });
export const updated = property({ id: "updated", ...dates, name: { zh: "更新日期", en: "Updated" }, replaces: ["team/orbit-identity/property/updated", "personal/orbit-personal/property/updated"] });
export const agents = property({ id: "Agent", feature: "property.model", type: list(agentName, MOST), name: { zh: "参与的 Agent", en: "Agents that worked on it" }, replaces: ["team/orbit-identity/property/Agent", "personal/orbit-personal/property/Agent"] });
export const types = property({ id: "Types", feature: "property.model", type: list(pageType, 12), name: { zh: "笔记类型", en: "Kinds of note" }, replaces: ["team/orbit-identity/property/Types", "personal/orbit-personal/property/Types"] });
const team = { when: { workspace: "team" } } as const;
export const authors = property({ id: "Author", feature: "property.change-authors", ...team, type: list(person, MOST), name: { zh: "作者", en: "Authors" }, replaces: ["team/orbit-identity/property/Author"] });
export const owner = property({ id: "Owner", feature: "property.transfer-owner", ...team, type: maybe(person), name: { zh: "所有者", en: "Owner" }, replaces: ["team/orbit-identity/property/Owner"] });
export const reviewers = property({ id: "Reviewer", feature: "property.change-reviewers", ...team, type: list(person, MOST), name: { zh: "审阅人", en: "Reviewers" }, replaces: ["team/orbit-identity/property/Reviewer"] });

/** What a note says about itself. A property that the note lacks, or whose value can't be read, is null, never empty. */
export const about = shape({
  path: text(PATH), added: orNull(day()), updated: orNull(day()), agents: orNull(list(agentName, MOST)), types: orNull(list(pageType, 12)),
  authors: orNull(list(person, MOST)), owner: orNull(person), reviewers: orNull(list(person, MOST)),
});
export type About = Of<typeof about>;
export interface PropertyReads {
  /** From what Obsidian has read already, at once. Null: no such note, or not read yet. */
  of(path: string): About | null;
}
export const propertyReads = point<Record<string, never>, PropertyReads>({ id: "property.reads", feature: "property.model", name: { zh: "笔记的属性", en: "Properties of notes" }, eager: true });
export const changed = signal<{ readonly paths: readonly string[] }>({ id: "property.updated", feature: "property.model", name: { zh: "笔记的属性有变化", en: "Properties of notes changed" } });

export type PropertyKind = "date" | "multitext" | "text";
/** One property of an open note, or the end of its title bar, for as long as it is shown. */
export interface PropertyPlace {
  readonly el: HTMLElement;
  readonly path: string;
  readonly signal: AbortSignal;
  /** Gives the keyboard back to the row, as after Escape. */
  leave(): void;
}
/** Obsidian's side of properties. Everything ends with the signal that is passed. */
export interface PropertyHost {
  /** The values as Obsidian reads them, by the names that stand in the note. Null: not read yet. */
  values(path: string): Readonly<Record<string, unknown>> | null;
  changed(tell: (path: string) => void, signal: AbortSignal): void;
  /** Tells Obsidian the kinds while Orbit runs; writes nothing into the vault. */
  kinds(of: Readonly<Record<string, PropertyKind>>, signal: AbortSignal): void;
  /** Draws the value of a property in place of Obsidian's own field, in every open note. */
  draw(names: readonly string[], show: (place: PropertyPlace, name: string) => void, signal: AbortSignal): void;
  drawTitle(show: (place: PropertyPlace) => void, signal: AbortSignal): void;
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
} as const;
const peopleRefusals = { ...refusals, "no-person": { zh: "找不到这个人，请选择一位成员", en: "Nobody is known by that name. Choose a member" } } as const;

const listChange = <T extends string>(of: ReturnType<typeof text<T>>) => shape({ add: maybe(list(of, MOST)), remove: maybe(list(of, MOST)) });
const dryRun = maybe(flag({ zh: "只检查，不写入", en: "Check everything and write nothing" }));

export const getProperties = operation({
  id: "property.get", feature: "property.model", does: "read", agent: "may",
  name: { zh: "查看笔记属性", en: "Read the properties of a note" },
  what: { zh: "给出 Orbit 维护的属性；null 表示没有或读不懂。", en: "Gives the properties that Orbit keeps; null means that one is missing or can't be read." },
  input: shape({ path: notePath }), output: about, refuses: { "no-note": refusals["no-note"] },
  example: { input: { path: "Projects/Delta.md" } },
});
const inNote = { does: "reach", output: about } as const;
export const updateProperties = operation({
  id: "property.update", feature: "property.safe-edit", ...inNote, agent: "may", properties: [added, updated, agents, types],
  name: { zh: "修改笔记属性", en: "Change properties of a note" },
  what: { zh: "修改日期、参与的 Agent 和笔记类型。只写要改的；其余各行和正文保持不变。", en: "Changes the dates, the agents that worked on it and the kinds of note. Name only what changes; every other line and the text stay as they are." },
  input: shape({ path: notePath, added: maybe(day()), updated: maybe(day()), agents: maybe(listChange(agentName)), types: maybe(list(pageType, 12)), dryRun }),
  refuses: refusals,
  says: ({ path }, language) => language === "zh" ? `修改“${path}”的属性` : `Change the properties of "${path}"`,
  example: { input: { path: "Projects/Delta.md", types: ["Plan"] } },
});
export const updatePeople = operation({
  id: "property.update-people", feature: "property.change-reviewers", ...inNote, agent: "may", when: { workspace: "team" }, properties: [authors, reviewers, updated],
  name: { zh: "修改作者和审阅人", en: "Change authors and reviewers" },
  what: { zh: "加入或去掉作者、审阅人，以笔记当时的名单为准。Agent 可以是作者，不能是审阅人。", en: "Adds or takes out authors and reviewers, counted from the list as it is then. An agent can be an author, never a reviewer." },
  input: shape({ path: notePath, authors: maybe(listChange(person)), reviewers: maybe(listChange(person)) }),
  refuses: peopleRefusals,
  says: ({ path }, language) => language === "zh" ? `修改“${path}”的作者或审阅人` : `Change the authors or reviewers of "${path}"`,
  replaces: ["team/orbit-identity/operation/document.author", "team/orbit-identity/operation/document.authors", "team/orbit-identity/operation/document.reviewers"],
});
export const handOver = operation({
  id: "property.hand-over", feature: "property.transfer-owner", ...inNote, agent: "asks", when: { workspace: "team" }, properties: [owner, updated],
  name: { zh: "转交笔记", en: "Hand over a note" },
  what: { zh: "把笔记交给另一位成员。只有所有者或维护者可以转交；没有所有者时，作者也可以。Agent 不能成为所有者。", en: "Gives the note to another member. Only its owner or a maintainer can; without an owner an author can too. An agent never becomes the owner." },
  input: shape({ path: notePath, to: person, from: orNull(person) }),
  refuses: { ...peopleRefusals, "not-yours": { zh: "只有所有者或维护者可以转交这篇笔记", en: "Only the owner of this note or a maintainer can hand it over" } },
  says: ({ path, to }, language) => language === "zh" ? `把“${path}”转交给 ${to}` : `Hand "${path}" over to ${to}`,
  replaces: ["team/orbit-identity/operation/document.owner"],
});

const noteChange = shape({
  what: one(["renamed", "removed", "filled", "set", "format", "tag", "order"]),
  name: propertyName, to: maybe(propertyName),
}, { zh: "一处修改；tag 表示去掉一个标签", en: "One change; tag means that a tag goes" });
export type NoteChange = Of<typeof noteChange>;
export const reasons = {
  duplicate: { zh: "有属性重复", en: "a property stands there twice" }, unclear: { zh: "有写法无法确定", en: "it is not certain how a line is meant" },
  unreadable: { zh: "Obsidian 读不了这些属性", en: "Obsidian can't read these properties" }, locked: { zh: "文件读不了", en: "the file can't be read" },
  changed: { zh: "查看之后又有修改", en: "it changed after the look" }, right: { zh: "没有编辑权限", en: "you may not edit it" },
} as const;
const reason = one(reasons);
const noteRow = shape({ path: text(PATH), changes: list(noteChange, MOST), kept: list(propertyName, MOST, { zh: "值不明确而保留的属性", en: "Properties that stay because their value is not clear" }), refused: orNull(reason) });
export type NoteRow = Of<typeof noteRow>;

const choices = {
  folder: maybe(text(PATH, { zh: "只看这个文件夹；不写就是整个仓库", en: "Only this folder; without it the whole vault" })),
  removeTags: maybe(list(tag, MOST, { zh: "去掉哪些标签；不写就用建议的，空列表表示都保留", en: "Tags that go; without it those that are suggested, an empty list keeps all" })),
  removeProperties: maybe(list(propertyName, MOST, { zh: "去掉哪些自设属性；不写就都保留", en: "Properties of the person's own that go; without it all stay" })),
};
const count = whole(0, 1_000_000);
export const look = shape({
  look: text(40, { zh: "这次查看的编号，整理时原样传入", en: "Names this look; pass it on to property.tidy-all" }),
  notes: count, changing: count,
  tags: list(shape({ tag, notes: count, suggested: flag({ zh: "标题、文件夹或其他属性已经说明，且正文、查询和数据库没有用到", en: "The title, a folder or another property says the same, and no text, query or base uses it" }) }), 5_000),
  properties: list(shape({ name: propertyName, notes: count, examples: list(text(200), 3) }), 5_000),
  rows: list(noteRow, MOST), next: orNull(count),
});
export type Look = Of<typeof look>;
export const listChanges = operation({
  id: "property.list-changes", feature: "property.normalize-all", does: "read", agent: "may",
  name: { zh: "查看整理会改什么", en: "See what tidying would change" },
  what: { zh: "看一遍笔记的属性，列出整理会带来的修改，以及可以去掉的标签和自设属性。什么都不写入。", en: "Looks through the properties of all notes and lists what tidying would change, with the tags and own properties that could go. Writes nothing." },
  input: shape({ ...choices, look: maybe(text(40, { zh: "沿用上次查看，不再重读笔记", en: "Go on with an earlier look instead of reading the notes again" })), after: maybe(count) }),
  output: look, progress: shape({ done: count, of: count }),
  refuses: { "look-again": { zh: "这次查看已失效，请重新查看", en: "This look is over. Look again" } },
  example: { input: { folder: "Projects" } },
});
export const tidyNote = operation({
  id: "property.tidy", feature: "property.normalize-note", does: "reach", agent: "may", properties: [added, updated, agents, types],
  name: { zh: "整理这篇笔记的属性", en: "Tidy the properties of this note" },
  what: { zh: "把旧名称、顺序和写法改成 Orbit 的方案。不猜测缺少的值，看不明白的保持原样。", en: "Brings old names, order and form into the workspace's own scheme. Missing values are never guessed, and what isn't clear stays." },
  input: shape({ path: notePath, removeTags: choices.removeTags, removeProperties: choices.removeProperties, dryRun }),
  output: noteRow, refuses: refusals,
  says: ({ path }, language) => language === "zh" ? `整理“${path}”的属性` : `Tidy the properties of "${path}"`,
  replaces: ["team/orbit-identity/operation/document.normalize", "personal/orbit-personal/operation/document.normalize"],
});
export type RunKey = Key<"run">;
const runId = text<RunKey>(80, { zh: "哪一次整理，如 run:…", en: "Which run, such as run:…" });
const tidied = shape({ run: runId, written: count, left: list(shape({ path: text(PATH), why: reason }), MOST), more: count });
export const tidyAll = operation({
  id: "property.tidy-all", feature: "property.normalize-all", does: "reach", resumes: true, agent: "may", properties: [added, updated, agents, types],
  name: { zh: "整理所有笔记的属性", en: "Tidy the properties of all notes" },
  what: { zh: "按 property.list-changes 的结果整理。之后有修改的笔记保持原样并列出；可以用 property.undo-tidy 撤销。团队中由维护者进行。", en: "Tidies what property.list-changes has shown. A note that changed since is left and named; property.undo-tidy takes it back. In a team a maintainer does it." },
  input: shape({ ...choices, look: text(40, { zh: "property.list-changes 给出的编号", en: "As property.list-changes gave it" }) }),
  output: tidied, progress: shape({ done: count, of: count }),
  refuses: { ...refusals, "look-again": listChanges.refuses["look-again"], running: { zh: "正在整理，请稍候", en: "Orbit is tidying already" }, "no-way-back": { zh: "没能保存撤销所需的内容，因此没有修改任何笔记", en: "The way back could not be saved, so no note was changed" } },
  says: ({ folder }, language) => language === "zh" ? `整理${folder ? `“${folder}”中` : "所有"}笔记的属性` : `Tidy the properties of ${folder ? `the notes in "${folder}"` : "all notes"}`,
  replaces: ["team/orbit-identity/operation/document.normalizeAll", "personal/orbit-personal/operation/document.normalizeAll"],
});
const again = { does: "reach", agent: "may", output: tidied, progress: tidyAll.progress, properties: tidyAll.properties, resumes: true } as const;
export const continueTidy = operation({
  id: "property.continue-tidy", feature: "property.normalize-all", ...again,
  name: { zh: "继续整理", en: "Go on tidying" }, what: { zh: "接着做中途停下的整理；已改的不再改。", en: "Goes on with a run that was stopped; what is done isn't done again." },
  input: shape({ run: runId }), refuses: tidyAll.refuses,
  says: (_, language) => language === "zh" ? "继续整理笔记属性" : "Go on tidying properties",
});
export const undoTidy = operation({
  id: "property.undo-tidy", feature: "property.undo", ...again,
  name: { zh: "撤销整理", en: "Take back a tidying" },
  what: { zh: `恢复一次整理之前的属性，最多可追溯最近 ${RUNS} 次；之后又改过属性的笔记保持原样并列出。`, en: `Gives notes the properties that they had before a run, one of the last ${RUNS}. A note whose properties changed since is left and named.` },
  input: shape({ run: maybe(runId) }),
  refuses: { ...tidyAll.refuses, "nothing-to-undo": { zh: "没有可以撤销的整理", en: "There is no tidying to take back" } },
  says: (_, language) => language === "zh" ? "撤销整理笔记属性" : "Take back a tidying of properties",
  replaces: ["personal/orbit-personal/operation/document.undoNormalize"],
});

export const runs = collection({
  id: "property.runs", feature: "property.undo", name: { zh: "整理记录", en: "Tidying runs" }, place: "device", most: RUNS,
  key: { key: runId },
  fields: { state: one({ writing: { zh: "进行中或中途停下", en: "At work, or stopped halfway" }, done: { zh: "已完成", en: "Done" }, undoing: { zh: "正在撤销，或撤销中途停下", en: "Being taken back, or stopped at it" }, undone: { zh: "已撤销", en: "Taken back" } }), notes: count },
});
const step = shape({ path: text(PATH), before: text(HEADING), after: text(HEADING), is: one(["meant", "written", "left", "undone"]) });
export type Step = Of<typeof step>;
/** The way back: the head of each note before and after, in parts of `STEPS` notes. Kept whole before the first note is changed. */
export const parts = collection({
  id: "property.steps", feature: "property.undo", name: { zh: "整理前后的属性", en: "Properties before and after" }, place: "device",
  key: { key: text(100) }, fields: { run: runId, steps: list(step, STEPS) },
});
const upkeep = { does: "write", silent: true, agent: "may" } as const;
export const keepRun = operation({
  id: "property.save-run", feature: "property.undo", ...upkeep,
  name: { zh: "记下一次整理", en: "Keep a run" }, what: { zh: "由 Orbit 自己调用。", en: "Called by Orbit itself." },
  input: shape({ run: runId, state: runs.fields.state, notes: count, parts: list(shape({ part: whole(0, 100_000), steps: list(step, STEPS) }), 1_000) }),
  writes: [writes(runs, { create: true, fields: ["state", "notes"] }), writes(parts, { create: true, fields: ["run", "steps"] })],
});
export const dropRun = operation({
  id: "property.delete-run", feature: "property.undo", ...upkeep,
  name: { zh: "去掉一次整理的记录", en: "Drop a run" }, what: { zh: "由 Orbit 自己调用。", en: "Called by Orbit itself." },
  input: shape({ run: runId }), writes: [writes(runs, { delete: true }), writes(parts, { delete: true })],
});
export const openTidy = operation({
  id: "property.open", feature: "property.normalize-all", does: "read", agent: "may",
  name: { zh: "整理笔记属性…", en: "Tidy the properties of notes…" }, what: { zh: "打开整理窗口：先查看，再选择，然后修改。", en: "Opens the window for tidying: look first, then choose, then change." },
  input: shape({}),
});

export const auto = setting({
  id: "property.auto-author", feature: "property.edit-credit", type: flag(), normal: true, for: "team", agent: "may", level: "advanced", at: "files/into-notes", order: 30, when: { workspace: "team" },
  name: { zh: "自动记录笔记作者", en: "Auto-record note authors" }, what: { zh: "新建或修改笔记时，自动在笔记属性中记录作者姓名与更新日期。执行撤销操作时，自动写入的作者与日期信息也会一并撤销。", en: "Automatically records the author and date in note properties when notes are created or edited. Undoing the edit reverts these property updates as well." },
  says: {
    on: { zh: "新建或修改笔记时，Orbit 在属性里{记下作者和日期}。", en: "When a note is created or edited, Orbit {records the author and the date} in its properties." },
    off: { zh: "新建或修改笔记时，Orbit {不记作者和日期}。", en: "When a note is created or edited, Orbit {doesn't record the author or the date}." },
  },
  words: [{ zh: "作者 署名 属性 自动写入 更新时间", en: "author attribution property metadata updated timestamp" }, { zh: "笔记顶部自动多出作者属性", en: "notes automatically get author properties" }],
  replaces: [{ key: "team/orbit-identity/setting/autoAttributeNewNotes", read: old => (typeof old === "boolean" ? old : undefined) }],
});
const scheme = { feature: "property.model", level: "advanced", at: "files/into-notes", order: 20 } as const;
const words = [{ zh: "属性 元数据 日期 类型 不写属性 更新时间", en: "properties frontmatter metadata dates types updated" }, { zh: "不想让插件改我的笔记", en: "stop the plugin from writing into my notes" }];
export const ownScheme = setting({
  id: "property.own-scheme", ...scheme, name: { zh: "笔记属性写入范围", en: "Note properties to maintain" }, for: "person", agent: "may", when: { workspace: "solo" }, words,
  type: one({ four: { zh: "日期、Agent 和类型", en: "dates, agents and kinds" }, none: { zh: "不写属性", en: "none" } }), normal: "four",
  what: { zh: "选择 Orbit 自动在笔记属性中维护日期、Agent 与类型信息，或完全不写入属性。停用后，Orbit 的其他功能仍正常使用。", en: "Choose whether Orbit maintains dates, agents, and note kinds in note properties, or writes no properties at all. All other Orbit features keep working if disabled." },
  says: {
    four: { zh: "Orbit 维护笔记的{日期、Agent 和类型}。", en: "Orbit keeps {the dates, the agents and the kinds} of a note." },
    none: { zh: "Orbit {不在笔记里写属性}。", en: "Orbit {writes no properties into notes}." },
  },
});
export const teamScheme = setting({
  id: "property.team-scheme", ...scheme, name: { zh: "共享笔记属性写入范围", en: "Shared note properties" }, for: "team", agent: "may", when: { workspace: "team" }, words,
  type: one({ seven: { zh: "日期、人员、Agent 和类型", en: "dates, people, agents and kinds" }, four: { zh: "日期、Agent 和类型", en: "dates, agents and kinds" }, none: { zh: "不写属性", en: "none" } }), normal: "seven",
  what: { zh: "对整个团队生效，决定 Orbit 自动在共享笔记属性中维护人员、日期、Agent 与类型等字段，或不写入属性。不写入属性时，其他功能不受影响。", en: "Applies to the whole team and controls which properties Orbit maintains in shared notes, or disables writing them. All other features keep working without these properties." },
  says: {
    seven: { zh: "Orbit 维护笔记的{日期、作者、所有者、审阅人、Agent 和类型}。", en: "Orbit keeps {the dates, authors, owner, reviewers, agents and kinds} of a note." },
    four: { zh: "Orbit 维护笔记的{日期、Agent 和类型}。", en: "Orbit keeps {the dates, the agents and the kinds} of a note." },
    none: { zh: "Orbit {不在笔记里写属性}。", en: "Orbit {writes no properties into notes}." },
  },
});

export const tidyDialog = dialog({ id: "property.tidy-window", feature: "property.normalize-all", name: { zh: "整理笔记属性", en: "Tidy the properties of notes" }, icon: "list-checks", size: "medium" });

export const propertyModule = contract({
  id: "property", name: { zh: "属性", en: "Properties" },
  what: { zh: "按工作空间自己的方案读写和整理笔记开头的属性。", en: "Reads, writes and tidies the properties at the head of a note after the workspace's own scheme." },
  collections: [runs, parts],
  operations: {
    continueTidy, dropRun, getProperties, handOver, listChanges, openTidy, keepRun, tidyNote, tidyAll, undoTidy, updateProperties, updatePeople,
  },
  signals: [changed],
  settings: [auto, ownScheme, teamScheme],
  properties: [agents, authors, owner, reviewers, types, added, updated],
  points: [propertyReads],
  gives: [
    give(propertyReads, { id: "property.reads", feature: "property.model", data: {} }),
    command(tidyNote, { icon: "list-checks", needs: "note", replaces: ["team/orbit-identity/command/normalize-document-properties", "personal/orbit-personal/command/normalize-document-properties"] }),
    tidyDialog,
  ],
  skill: {
    zh: "改属性用 property.update，不要用 docmodel.patch。整理多篇时先用 property.list-changes 给使用者看，得到同意再用 property.tidy-all，并传入 look。被保留的笔记要逐一告诉他。",
    en: "Change properties with property.update, not with docmodel.patch. For many notes show the person property.list-changes first, and only with his consent call property.tidy-all with its look. Name the notes that were left.",
  },
});
