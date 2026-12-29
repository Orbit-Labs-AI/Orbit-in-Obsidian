import { docmodelModule, managedNotes, noteEdit } from "./docmodel.ts";
import type { Filter } from "./board.ts";
import {
  collection, contract, either, fence, flag, give, list, maybe, moment, named, one, operation, orNull, point, shape, text, whole, writes,
} from "../kernel/index.ts";
import type { Caller, Done, Gesture, Json, JsonSchema, Language, Of, Operation, Plan, Revision, Stay, Stop, Words } from "../kernel/index.ts";

export type { Filter };
export const blockLimits = { characters: 8_192, lines: 60, values: 50, rows: 50, numbers: 6, places: 120, series: 5, blocks: 500, answer: 200_000 } as const;
const limits = blockLimits;

export type FindingCode =
  | "nothing" | "kind" | "name" | "twice" | "value" | "line" | "needed" | "together" | "nested"
  | "size" | "unseen" | "unknown-here" | "several" | "operation" | "alone" | "loose";
export type Taken<T> =
  | { readonly value: T; readonly loose?: true }
  | { readonly wrong: Words; readonly part?: string; readonly propose?: string; readonly drop?: true };
export interface NamedChoice { readonly id: string; readonly words?: Words; readonly also?: readonly string[] }
export type NameSpace = "project" | "person" | "label" | "note" | "column" | "metric" | "template" | "folder" | "field" | "blank";

/** How the value of one line is read and written. Every way that `says` teaches between backticks is read back by a test. */
export interface ValueType<T> {
  readonly name: string;
  readonly says: Words;
  readonly schema: JsonSchema;
  readonly options?: readonly NamedChoice[];
  readonly names?: { readonly in: NameSpace; of(value: T): readonly string[]; with(value: T, to: (name: string) => string): T };
  read(raw: string): Taken<T>;
  write(value: T): string;
}
export interface BlockLine<T = unknown> {
  readonly words: Words;
  /** Names that mean exactly this. One that only resembles is proposed, never taken. */
  readonly also?: readonly string[];
  readonly takes: ValueType<T>;
  readonly needed?: true;
  readonly without?: Words;
  readonly teamOnly?: true;
  /** Changes only how the block looks. A mistake here is named, and the block is drawn as if the line were missing. */
  readonly look?: true;
}
export type BlockLines = Readonly<Record<string, BlockLine<any>>>;
export type Values = Readonly<Record<string, unknown>>;

/** New text of whole lines; null takes the line out. */
export interface Repair { readonly lines: readonly { readonly line: number; readonly to: string | null }[] }
export interface Finding {
  /** Lines count from 1 inside the block, columns from 0. */
  readonly line: number;
  readonly from: number;
  readonly to: number;
  readonly code: FindingCode;
  /** `wrong`: the block is not drawn. `skipped`: it is drawn without this line. `loose`: understood for certain, written differently. */
  readonly level: "wrong" | "skipped" | "loose";
  readonly says: Words;
  readonly repair?: Repair;
}
export interface LineSpot { readonly line: number; readonly from: number; readonly to: number }
export interface Reading {
  readonly kind: Kind | null;
  readonly title: string;
  readonly values: Values;
  readonly inputs: Values;
  readonly at: Readonly<Record<string, LineSpot>>;
  readonly written: Readonly<Record<string, string>>;
  readonly findings: readonly Finding[];
  /** How many lines are complete while somebody still writes. */
  readonly complete: number;
}

export interface CellTable { readonly columns: readonly string[]; readonly rows: readonly (readonly string[])[] }
export type TableSource =
  | { readonly table: "above" | "below" }
  | { readonly link: string }
  | { readonly notes: "in" | "tagged"; readonly name: string }
  | { readonly statistics: true };
/** The one table that was read. `called` is how a person knows it: the table under “Red”. */
export interface TableTarget {
  readonly file: string;
  readonly since: string;
  readonly at: string;
  readonly head: { readonly at: string; readonly text: string };
  readonly columns: readonly string[];
  readonly called: string;
}
export interface BlockWorld {
  /** Null where this workspace doesn't know the space; then nothing is claimed about a name. */
  names(space: NameSpace, reading: Reading): readonly NamedChoice[] | null;
  act(id: string): NoteAct | null;
  table(source: TableSource): { readonly table: CellTable; readonly target: TableTarget | null } | null;
}
export interface Placed extends Reading { readonly table: CellTable | null; readonly bound: Bound | null; readonly target: TableTarget | null }

export interface Here {
  readonly note: string | null;
  readonly workspace: "alone" | "team";
  readonly me: string;
  readonly myAgents: readonly string[];
  readonly today: string;
  readonly language: Language;
  nameOf(key: string): string;
}
/** `paper` says the same without words that hold only today or only for this reader. */
export type Said = string | { readonly now: string; readonly paper: string };

export interface NoteAct {
  readonly operation: Operation;
  /** An input that is not named here cannot be written in a block. */
  readonly inputs: Readonly<Record<string, { readonly words: Words; readonly also?: readonly string[]; readonly teamOnly?: true; readonly names?: NameSpace }>>;
  /** Further lines go into this input under names of the space. */
  readonly rest?: { readonly into: string; readonly names: NameSpace };
  /** Inputs that may name an agent. If one does, the plan is shown before anything runs. */
  readonly wakes?: readonly string[];
}
export interface Act { readonly does: string; readonly with: Values; readonly expect?: Revision }
export interface Asked {
  readonly name: string;
  readonly label: string;
  readonly needed: boolean;
  readonly start?: string;
  readonly as: "text" | "long" | "number" | "day" | "choice" | "yes";
  readonly choices?: readonly { readonly id: string; readonly text: string }[];
}
/** Each input stands in one place: given in the block, asked from the person, or left open. */
export interface Bound { readonly act: Act; readonly name: Words; readonly asked: readonly Asked[]; readonly open: readonly string[]; readonly says: string }

export interface Want {
  readonly ask?: { readonly read: Operation; readonly with: Json };
  readonly table?: TableSource;
  /** The headings of this note. */
  readonly headings?: true;
}
export interface NoteHeading { readonly text: string; readonly level: number; readonly line: number }
export interface Got<D> { readonly answer: D; readonly table: CellTable | null; readonly headings?: readonly NoteHeading[]; readonly bound?: Bound | null }

export interface KindData {
  readonly name: string;
  readonly words: Words;
  /** One sentence for the menu and the skill page: when one takes it. */
  readonly when: Words;
  readonly icon: string;
  readonly examples: readonly [Words, ...Words[]];
  readonly teamOnly?: true;
}
/** What a kind means. Pure: no document, clock, network or store. */
export interface KindCode<V extends Values = Values, D = unknown> {
  readonly lines: BlockLines;
  readonly linesAlone?: BlockLines;
  readonly inputs?: { readonly usual?: string };
  check?(values: V, table: CellTable | null): readonly { readonly at: string; readonly says: Words; readonly to?: string | null }[];
  /** The question in words, from the lines alone. */
  asks?(values: V, here: Here): Said;
  wants(values: V, here: Here): Want;
  shows(values: V, got: Got<D>, here: Here, title: string): Shown;
}
export interface Kind extends KindData, KindCode<any, any> {}

export interface Shown {
  readonly title: string;
  readonly says: string;
  readonly parts: readonly BlockPart[];
  readonly notes?: readonly Said[];
  readonly empty?: string;
  /** Its data can change without the note, so the frozen form carries its day. */
  readonly alive?: true;
}
export interface ListPart {
  readonly part: "list";
  readonly head: string;
  readonly facts: readonly string[];
  readonly statusSaid: boolean;
  readonly groups: readonly { readonly name: string | null; readonly count: number; readonly rows: readonly ListRow[] }[];
  readonly more?: { readonly count: number; readonly act: Act };
}
export interface ListRow {
  readonly id: string;
  readonly text: string;
  readonly level: number;
  readonly state: "open" | "done" | null;
  readonly status: string;
  readonly facts: readonly { readonly text: Said; readonly tone?: "late" | "blocked" }[];
  readonly context?: true;
  readonly open?: Act;
  readonly tick?: Act;
}
export interface ChartPart {
  readonly part: "chart";
  readonly as: "bars" | "lines" | "heatmap";
  readonly unit: string;
  readonly across: readonly string[];
  readonly series: readonly { readonly name: string; readonly values: readonly (number | null)[] }[];
  readonly scale?: readonly [number, number];
  /** Its numbers stand as a table in this note already. */
  readonly inNote?: true;
}
export interface Figure {
  readonly label: Said;
  readonly value: Said;
  readonly means: string;
  readonly change?: string;
  readonly goal?: { readonly says: string; readonly share: number; readonly met: boolean };
}
export interface NumbersPart { readonly part: "numbers"; readonly items: readonly Figure[] }
export interface OutlinePart { readonly part: "outline"; readonly items: readonly { readonly id: string; readonly text: string; readonly level: number; readonly line: number }[] }
export interface ButtonPart { readonly part: "button"; readonly label: string; readonly act: Act; readonly says: string }
export interface FormPart { readonly part: "form"; readonly fields: readonly Asked[]; readonly label: string; readonly act: Act; readonly says: string }
export interface VotePart {
  readonly part: "vote";
  readonly question: string;
  /** Alone nobody votes: no counts, one press settles it. */
  readonly votes: boolean;
  readonly options: readonly { readonly id: string; readonly text: string; readonly votes: number; readonly mine: boolean; readonly won: boolean; readonly act?: Act }[];
  readonly state: { readonly id: "draft" | "open" | "ended" | "decided" | "archived"; readonly text: Said };
  readonly facts: readonly Said[];
  readonly withdraw?: Act;
  readonly open: { readonly act: Act; readonly label: string; readonly first: boolean };
}
export type BlockPart = ListPart | ChartPart | NumbersPart | OutlinePart | ButtonPart | FormPart | VotePart;

/** Where a block stands in the note as it was read. */
export interface BlockTarget { readonly file: string; readonly since: string; readonly at: string; readonly text: string }
/** Sealed when it is drawn. A press works on this and on nothing else, or it is refused. */
export interface ReadyAct extends Act {
  readonly on: BlockTarget;
  readonly table?: TableTarget;
  readonly says: string;
  readonly blocked?: string;
}
export type PressOutcome =
  | { readonly done: true; readonly says: string; undo?(): Promise<PressOutcome> }
  | { readonly done: false; readonly why: "person-only" | "stale" | "left" | "not-allowed" | "failed"; readonly says: string };
export interface BlockDraft {
  readonly id: string;
  readonly values: Readonly<Record<string, string>>;
  readonly lost?: { readonly id: string; readonly values: Readonly<Record<string, string>> };
}
/** What a drawn part gets from the frame. */
export interface BlockFrame {
  readonly here: Here;
  ready(act: Act): ReadyAct;
  run(act: ReadyAct, event: Event, filled?: Values): Promise<PressOutcome>;
  readonly draft: BlockDraft;
  keep(values: Readonly<Record<string, string>>): void;
  drop(id: string): void;
  /** Opens an item or a place in the note; changes nothing. */
  go(act: Act, event: Event): void;
  jump(line: number): void;
}
/** One press that a person really made in a note. `by` speaks as a note: the kernel then takes only this press and operations with `inNotes`. */
export interface NotePress { readonly by: Caller; readonly press: Gesture }
/** What the way from a press to its effect needs. */
export interface PressHands {
  readonly stay: Stay;
  stands(on: BlockTarget): Promise<boolean>;
  look(says: string, plan: Plan): Promise<boolean>;
}
export type PressAct = (act: ReadyAct, pressed: NotePress | undefined, filled: Values | null, draft: string, hands: PressHands) => Promise<PressOutcome>;
/** What the shell adds to the screen of a fence, as `stands`: where the block stands in its note. */
export interface NotePlace {
  readonly path: string;
  /** The whole text around the block and its lines, counted from 0; null where Obsidian draws text that is no note. */
  around(): { readonly text: string; readonly from: number; readonly to: number } | null;
  /** Nothing without a person's own event: a block that is only drawn, scrolled to or updated has no caller that could act. */
  pressed(event: unknown): NotePress | undefined;
}
export type RowWritten = Done<Of<typeof addRow.output>>;

export const kinds = point<KindData, KindCode>({
  id: "component.kind", feature: "component.kinds", name: { zh: "块的种类", en: "Kinds of blocks" }, eager: true,
});
export const acts = point<NoteAct, never>({
  id: "component.act", feature: "component.kinds", name: { zh: "笔记里可用的操作", en: "Operations open to notes" }, eager: true,
});
export const nameSources = point<{ readonly space: NameSpace }, (stay: Stay, show: (names: readonly NamedChoice[]) => void) => Stop>({
  id: "component.names", feature: "component.kinds", name: { zh: "块里能写的名称", en: "Names a block may use" }, eager: true,
});

const file = text(1_100, { zh: "哪篇笔记：在仓库中的路径或持久编号（file:…）", en: "The note: its path in the vault or its lasting key (file:…)" });
const place = (says: Words) => text(2_000, says);
const since = text(40, { zh: "读到的笔记版本", en: "The version of the note that was read" });
const blockText = text(limits.characters, { zh: "块里的各行，不含围栏", en: "The lines of the block, without its fence" });
const line = whole(0, limits.lines + 1, { zh: "块里的第几行，从 1 数起；0 指整个块", en: "Which line of the block, from 1; 0 is the whole block" });
const findingCodes = [
  "nothing", "kind", "name", "twice", "value", "line", "needed", "together", "nested", "size", "unseen", "unknown-here", "several", "operation", "alone", "loose",
] as const satisfies readonly [FindingCode, ...FindingCode[]];
const finding = shape({
  line,
  level: one({ wrong: { zh: "看不懂，块不会画出来", en: "Not understood; the block isn't drawn" }, skipped: { zh: "看不懂，画的时候没有算上这一行", en: "Not understood; the block is drawn without this line" }, loose: { zh: "看得懂，建议换个写法", en: "Understood, better written otherwise" } }),
  code: one(findingCodes),
  says: text(1_000, { zh: "哪里不对，该怎么写", en: "What is wrong and what to write" }),
  to: maybe(orNull(text(limits.characters)), { zh: "建议换成的整行；null 是删去这一行", en: "The whole line to write instead; null takes it out" }),
});
const noNote = { zh: "没有这篇笔记。", en: "There is no such note." };

export const listKinds = operation({
  id: "component.list-kinds", feature: "component.kinds", does: "read", agent: "may",
  name: { zh: "列出块的种类", en: "List the kinds of blocks" },
  what: { zh: "列出笔记里能用的交互块：每种块什么时候用、有哪些行、每行怎么写，以及例子。", en: "Lists the interactive blocks that a note can hold: when to use each, its lines, how to write them, and examples." },
  input: shape({ kind: maybe(text(60, { zh: "只看这一种", en: "Only this kind" })) }),
  output: shape({
    kinds: list(shape({
      name: text(60), words: text(100), when: text(500), examples: list(text(limits.characters), 20),
      lines: list(shape({ name: text(60), takes: text(1_000), needed: flag(), without: maybe(text(300)) }), limits.lines),
    }), 100),
    acts: list(shape({ does: text(100), says: text(500), inputs: list(shape({ name: text(60), words: text(100), needed: flag() }), limits.lines) }), 100, { zh: "按钮和表单能用的操作", en: "Operations that a button or a form may use" }),
  }),
  example: { input: { kind: "chart" } },
});

export const checkBlocks = operation({
  id: "component.check", feature: "component.check", does: "read", agent: "may",
  name: { zh: "检查交互块", en: "Check interactive blocks" },
  what: { zh: "检查一篇笔记里的全部交互块，或还没写进笔记的一个块，指出看不懂的行和正确写法。写完带块的笔记后用它检查一次。", en: "Checks all interactive blocks of a note, or one that isn't in a note yet, and names each line that can't be understood with the right way to write it. Run it once after writing a note with blocks." },
  input: either(shape({ file }), shape({ text: blockText, file: maybe(file) })),
  output: shape({
    blocks: list(shape({ at: maybe(place({ zh: "块在笔记中的位置", en: "Place of the block in the note" })), kind: orNull(text(60)), title: text(limits.characters), findings: list(finding, 200) }), limits.blocks),
    since: maybe(since),
  }),
  refuses: { "no-note": noNote },
  example: { input: { text: "tasks: This week\ndue: this week" } },
});

export const getBlock = operation({
  id: "component.get", feature: "component.frozen", does: "read", agent: "may",
  name: { zh: "读取一个交互块", en: "Read an interactive block" },
  what: { zh: "给出一个交互块现在显示的内容，写成普通 Markdown，并注明日期。", en: "Gives what an interactive block shows now, as plain Markdown with its day." },
  input: shape({ file, at: place({ zh: "块的位置，照抄 component.check 或 docmodel.get 的结果", en: "Place of the block, as component.check or docmodel.get gave it" }), since: maybe(since) }),
  output: shape({
    kind: text(60), title: text(limits.characters),
    says: text(10_000, { zh: "一句话说明块里有什么", en: "What stands there, in one sentence" }),
    markdown: text(limits.answer, { zh: "同样内容的普通 Markdown", en: "The same as plain Markdown" }),
    since, findings: list(finding, 200),
  }),
  refuses: {
    "no-note": noNote,
    gone: { zh: "笔记中已没有这个块。", en: "The block is no longer in the note." },
    "no-block": { zh: "这个位置不是交互块。", en: "There is no interactive block at this place." },
  },
  example: { input: { file: "Projects/Delta.md", at: "/k3f9x2ab" } },
});

export const addRow = operation({
  id: "component.add-row", feature: "component.add-row", does: "reach", agent: "may", inNotes: true,
  name: { zh: "给表格加一行", en: "Add a row to a table" },
  what: { zh: "在笔记里一张表格的末尾加一行，其他内容不动，撤销一次即可撤回。表格的列改过，或分不清是哪张表时，什么也不写。", en: "Adds one row at the end of a table in a note and touches nothing else; one undo takes it back. If the columns have changed or the table can't be told apart, nothing is written." },
  input: shape({
    file, since,
    table: place({ zh: "表格的位置，照抄 docmodel.get 的结果", en: "Place of the table, as docmodel.get gave it" }),
    head: maybe(shape({ at: place({ zh: "表头行的位置", en: "Place of the row of heads" }), text: text(20_000, { zh: "读到的表头行原文", en: "The row of heads, word for word" }) })),
    row: named(text(20_000), 100, text(500), { zh: "列名和要填的内容；没写的列留空", en: "Names of columns with what goes in; a column left out stays empty" }),
  }),
  output: shape({
    path: text(1_100, { zh: "笔记路径", en: "Where the note is" }), since,
    back: list(noteEdit, 10, { zh: "撤回这一行所需的修改，交给 docmodel.patch", en: "What takes the row back, for docmodel.patch" }),
  }),
  says: ({ file: note, row }, language, nameOf) => {
    const name = note.startsWith("file:") ? nameOf(note) : note, zh = language === "zh";
    const cells = Object.entries(row).filter(([, value]) => value.trim()).map(([column, value]) => zh ? `${column}：${value}` : `${column}: ${value}`).join(zh ? "，" : ", ");
    return zh ? `在“${name}”的表格里加一行（${cells}）` : `Add a row to a table in "${name}" (${cells})`;
  },
  refuses: {
    "no-note": noNote,
    changed: { zh: "这张表的列改过了，什么也没有写。", en: "The columns of this table have changed. Nothing was written." },
    unsure: { zh: "分不清是哪一张表了，什么也没有写。", en: "Several tables could be the one that was meant. Nothing was written." },
    gone: { zh: "那张表已经不在了，什么也没有写。", en: "The table is gone. Nothing was written." },
    "no-column": { zh: "表格里没有这一列。", en: "The table has no such column." },
    empty: { zh: "先填一格再添加。", en: "Fill in at least one cell first." },
  },
  example: { input: { file: "Birds/2026.md", since: "k3f9x2ab01", table: "/7mq2c1xd", row: { Species: "Dunlin", Count: "12" } } },
});

const filled = named(text(20_000), limits.lines, text(500), { zh: "每一格填了什么", en: "What was typed into each field" });
export const blockDrafts = collection({
  id: "component.device", feature: "component.drafts", name: { zh: "没填完的表单", en: "Half-filled forms" }, place: "device", most: 200,
  key: { key: text(80, { zh: "哪一份", en: "Which one" }) }, shownAs: "note",
  fields: {
    note: text(1_100, { zh: "表单在哪篇笔记", en: "The note of the form" }),
    asks: text(80, { zh: "表单问的是哪些问题", en: "Which questions the form asks" }),
    block: maybe(place({ zh: "表单的位置；找不到了就没有", en: "Place of the form; none once it can't be found" })),
    table: maybe(place({ zh: "要写入的表格的位置", en: "Place of the table it writes to" })),
    values: filled,
    at: maybe(moment({ zh: "最后填写的时间", en: "When it was last typed into" })),
  },
});
export const keepDraft = operation({
  id: "component.keep-draft", feature: "component.drafts", does: "write", silent: true, agent: "may",
  name: { zh: "保留没填完的表单", en: "Keep a half-filled form" },
  what: { zh: "把笔记里一张表单填了一半的内容留在这台设备上。", en: "Keeps on this device what was typed into a form of a note." },
  input: shape({
    draft: text(80, { zh: "哪一份", en: "Which one" }), note: text(1_100, { zh: "表单在哪篇笔记", en: "The note of the form" }), asks: text(80, { zh: "表单问的是哪些问题", en: "Which questions the form asks" }),
    block: orNull(place({ zh: "表单的位置", en: "Place of the form" })), table: orNull(place({ zh: "表格的位置", en: "Place of the table" })), values: filled,
  }),
  writes: [writes(blockDrafts, { create: true, fields: ["note", "asks", "block", "table", "values", "at"] })],
});
export const dropDraft = operation({
  id: "component.drop-draft", feature: "component.drafts", does: "write", silent: true, agent: "may",
  name: { zh: "清掉没填完的表单", en: "Drop a half-filled form" },
  what: { zh: "从这台设备上清掉一份没填完的表单。", en: "Drops a half-filled form from this device." },
  input: shape({ draft: text(80, { zh: "哪一份", en: "Which one" }) }),
  writes: [writes(blockDrafts, { delete: true })],
});

const surface = { icon: "blocks" } as const;
export const orbitFence = fence({ id: "component.orbit", feature: "component.block", fence: "orbit", name: { zh: "交互块", en: "Interactive block" }, ...surface });
export const decisionFence = fence({ id: "component.old-decision", feature: "component.old-blocks", fence: "orbit-decision", name: { zh: "旧的投票块", en: "Old vote block" }, replaces: ["team/orbit-decisions/fence/orbit-decision"], ...surface });
export const choiceFence = fence({ id: "component.old-choice", feature: "component.old-blocks", fence: "orbit-choice", name: { zh: "旧的选择块", en: "Old choice block" }, replaces: ["personal/orbit-personal/fence/orbit-choice"], ...surface });

export const addRowAct = give(acts, { id: "component.add-row", feature: "component.add-row", data: { operation: addRow, inputs: {}, rest: { into: "row", names: "column" } } });

export const componentModule = contract({
  id: "component", fixed: true, alarms: true,
  name: { zh: "组件框架", en: "Component framework" },
  what: { zh: "把笔记里的几行文字变成能看、能点、能填的内容。", en: "Turns a few lines in a note into something to look at, press and fill in." },
  needs: [docmodelModule], collections: [blockDrafts],
  operations: { addRow, checkBlocks, dropDraft, getBlock, keepDraft, listKinds },
  points: [kinds, acts, nameSources],
  gives: [addRowAct, choiceFence, decisionFence, orbitFence, give(managedNotes, { id: "component.notes", feature: "component.add-row", data: {} })],
  skill: {
    zh: "需要会自己更新、能勾选、能点或能填的内容时，在笔记里写一个 orbit 块：第一行是“种类: 标题”，其余每行一项“名称: 值”，不嵌套。先用 component.list-kinds 看有哪些种类和写法，写完用 component.check 检查。普通文字、表格和列表照常写 Markdown。",
    en: "Where a note needs something that stays up to date, is ticked, pressed or filled in, write an orbit block: the first line is `kind: title`, each further line one fact `name: value`, never nested. See component.list-kinds for the kinds and their lines, and run component.check afterwards. Prose, tables and lists stay plain Markdown.",
  },
});
