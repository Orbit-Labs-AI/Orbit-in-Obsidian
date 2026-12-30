import { docmodelModule, managedNotes, noteEdit } from "./docmodel.ts";
import type { Filter } from "./board.ts";
import {
  collection, contract, either, fence, flag, give, json, key, list, maybe, moment, named, one, operation, orNull, point, shape, text, whole, writes,
} from "../kernel/index.ts";
import type { Done, Json, JsonSchema, Language, NotePress, Of, Operation, Plan, Revision, Signal, Stop, Watch, Words } from "../kernel/index.ts";

export type { Filter };
export type { JsonSchema, Language, NotePlace, NotePress, Type, Words } from "../kernel/index.ts";
/** `fields` and `typed` are one measure for what a form asks for, a draft keeps and a row takes: nothing can be typed that can't be kept and sent. */
export const blockLimits = { characters: 8_192, lines: 60, values: 50, rows: 50, numbers: 6, places: 120, series: 5, blocks: 500, answer: 200_000, fields: 100, typed: 5_000 } as const;
const limits = blockLimits;

export type FindingCode =
  | "nothing" | "kind" | "name" | "twice" | "value" | "line" | "needed" | "together" | "nested"
  | "size" | "unseen" | "unknown-here" | "several" | "operation" | "alone" | "loose";
export type Taken<T> =
  | { readonly value: T; readonly loose?: true }
  | { readonly wrong: Words; readonly part?: string; readonly propose?: string; readonly drop?: true };
export interface NamedChoice { readonly id: string; readonly words?: Words; readonly also?: readonly string[] }
/** A name stands for the key of what it names; a person for his ID, an agent for `person/agent`, as in the filters of the board. */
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
export type BlockLines = Readonly<Record<string, BlockLine>>;
export type Values = Readonly<Record<string, unknown>>;

/** New text of whole lines; null takes the line out. All of them together or none: half of an exchange would lose a line. */
export type Repair = Of<typeof repair>;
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
  | { readonly statistics: true };
/** The one table that was read. */
export interface TableTarget {
  /** Goes into an act as it is. */
  readonly table: TableAt & { readonly head: NonNullable<TableAt["head"]> };
  readonly columns: readonly string[];
  /** How a person knows it, in his language: the table under “Red”. `nameOf` says it for the place of the table, so it stands in the sentence of the act. */
  readonly called: string;
}
export interface BlockWorld {
  /** Null where this workspace doesn't know the space; then nothing is claimed about a name. */
  names(space: NameSpace, reading: Reading): readonly NamedChoice[] | null;
  act(id: string): NoteAct | null;
  /** `none`: this note has no such table. Null where nobody can know, as for text that stands in no note yet; then nothing is claimed. */
  table(source: TableSource): { readonly table: CellTable; readonly target: TableTarget | null } | "none" | null;
}
export interface Placed extends Reading { readonly table: CellTable | null; readonly bound: Bound | null; readonly target: TableTarget | null }

export interface Here {
  readonly note: string | null;
  /** This copy of the block stands in an archived or excluded note. The item that it shows may be alive all the same. */
  readonly archived: boolean;
  readonly workspace: "alone" | "team";
  readonly me: string;
  readonly myAgents: readonly string[];
  readonly today: string;
  readonly language: Language;
  nameOf(key: string): string;
}
/** `paper` says the same without words that hold only today or only for this reader. */
export type Said = string | { readonly now: string; readonly paper: string };

interface InputLine { readonly words: Words; readonly also?: readonly string[]; readonly teamOnly?: true }
export interface NoteAct {
  readonly operation: Operation;
  /** An input that is not named here cannot be written in a block. `as` makes what the operation takes from a name that was found. */
  readonly inputs: Readonly<Record<string, InputLine & { readonly names?: NameSpace; as?(name: string): unknown }>>;
  /** This input is the table that the block means. Only the frame fills it, from `TableTarget.table`. */
  readonly table?: string;
  /** Further lines go into this input under names of the space. */
  readonly rest?: { readonly into: string; readonly names: NameSpace };
}
type Needed<I> = { [K in keyof I]-?: Record<never, never> extends Pick<I, K> ? never : K }[keyof I];
type Taking<I, V> = { [K in keyof I]-?: NonNullable<I[K]> extends V ? K : never }[keyof I] & string;
type Single<T> = NonNullable<T> extends readonly (infer M)[] ? M : NonNullable<T>;
type LineFor<T> = [Single<T>] extends [string | number | boolean]
  ? NonNullable<T> extends readonly unknown[] | `${string}:${string}`
    ? InputLine & { readonly names: NameSpace; as?(name: string): Single<T> }
    : InputLine & { readonly names?: NameSpace; as?(name: string): Single<T> }
  : InputLine & { readonly names: NameSpace; as(name: string): Single<T> };
/** Opens an operation to notes. It doesn't compile without `inNotes`, when something needed is left out, when a list or a key has no names to be written by, or when a name isn't what the operation takes. */
export const noteAct = <I, O, P, const N extends { readonly [K in keyof I]?: LineFor<I[K]> }, const T extends Taking<I, TableAt> = never, const R extends Taking<I, Readonly<Record<string, string>>> = never>(act: {
  readonly operation: Operation<I, O, P> & { readonly inNotes: true };
  readonly inputs: NoteAct["inputs"] & N & Readonly<Record<Exclude<keyof N, keyof I>, never>>;
  readonly table?: T;
  readonly rest?: { readonly into: R; readonly names: NameSpace };
} & ([Exclude<Needed<I>, keyof N | T | R>] extends [never] ? unknown : { readonly missing: Exclude<Needed<I>, keyof N | T | R> })): NoteAct => act;

export interface Act {
  readonly does: string;
  readonly with: Values;
  readonly expect?: Revision;
  /** It names somebody else's agent, who may begin to work: that is asked first. One's own agents need no question. */
  readonly agent?: true;
}
export interface Asked {
  readonly name: string;
  readonly label: string;
  readonly needed: boolean;
  readonly start?: string;
  readonly as: "text" | "long" | "number" | "day" | "choice" | "yes";
  readonly choices?: readonly { readonly id: string; readonly text: string }[];
  /** So many characters at most, and never more than a draft keeps. */
  readonly most: number;
}
/** Each input stands in one place: given in the block, asked from the person, or left open. `says` is the operation's own sentence, with its table and everything that is given. */
export interface Bound { readonly act: Act; readonly name: Words; readonly asked: readonly Asked[]; readonly open: readonly string[]; readonly says: string }

export interface Want {
  /** `renews`: the question is asked again when this comes, for what changes without a record, such as the end of a vote. */
  readonly ask?: { readonly read: Operation; readonly with: Json; readonly renews?: Signal<never> };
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
export interface Kind extends KindData, KindCode {}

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
export interface VoteOption {
  readonly id: string;
  readonly text: string;
  readonly votes: number;
  readonly mine: boolean;
  readonly won: boolean;
  readonly out?: boolean;
  readonly voters?: readonly string[];
  readonly act?: Act;
  readonly undo?: Act;
}
export interface VotePart {
  readonly part: "vote";
  readonly question: string;
  readonly revision?: Revision;
  readonly votes: boolean;
  readonly several?: boolean;
  readonly tallyShown?: boolean;
  readonly ballotCount?: number;
  readonly archivedNote?: true;
  readonly options: readonly VoteOption[];
  readonly state: { readonly id: "draft" | "open" | "ended" | "decided" | "archived"; readonly text: Said };
  readonly facts: readonly Said[];
  readonly withdraw?: Act;
  readonly withdrawUndo?: Act;
  readonly open?: { readonly act: Act; readonly label: string; readonly first: boolean };
}
export type BlockPart = ListPart | ChartPart | NumbersPart | OutlinePart | ButtonPart | FormPart | VotePart;

/** Where a block stands in the note as it was read. */
export interface BlockTarget { readonly file: string; readonly since: string; readonly at: string; readonly text: string }
/** Sealed when it is drawn. A press works on this and on nothing else, or it is refused. */
export interface ReadyAct extends Act {
  readonly on: BlockTarget;
  readonly says: string;
  readonly blocked?: string;
}
/** `undo` takes the press on “Undo” itself, since only a person takes back what only a person does, such as a vote; it works also after the block was drawn anew. `pending`: it stands in the open note and not yet in the file, and settles by itself. `uncertain`: it may have been done, and only the person can tell. After every other `why` nothing was done. */
export type PressOutcome =
  | { readonly done: true; readonly says: string; undo?(event: unknown): Promise<PressOutcome> }
  | { readonly done: false; readonly why: "person-only" | "stale" | "left" | "not-allowed" | "pending" | "uncertain" | "failed"; readonly says: string };
export interface BlockDraft {
  /** Null in a block that is no form. A form has its own before anything is typed, so two presses on one drawing are one act. */
  readonly id: string | null;
  readonly values: Readonly<Record<string, string>>;
  /** `sending`: an attempt is under way, and the fields wait for it. `uncertain`: it may stand there already, and nothing is tried again before the person has said so. */
  readonly state: "typing" | "sending" | "uncertain";
  /** Typed into a form that has changed or is gone. It is offered, never put in by itself. */
  readonly lost?: { readonly id: string; readonly values: Readonly<Record<string, string>> };
}
/** What a drawn part gets from the frame. */
export interface BlockFrame {
  readonly here: Here;
  ready(act: Act): ReadyAct;
  /** `typed` is what stands in the fields, as it was typed. The frame alone clears the draft, and only when the outcome is `done`. */
  run(act: ReadyAct, event: Event, typed?: Readonly<Record<string, string>>): Promise<PressOutcome>;
  readonly draft: BlockDraft;
  /** With every input event. The next write goes when the last has answered, as for all drafts. After `uncertain` it says that nothing stands there, and the next press is a new attempt. */
  keep(values: Readonly<Record<string, string>>): void;
  /** A person's own choice: these words aren't wanted, or what was `uncertain` stands there already. */
  drop(id: string): void;
  /** Opens an item or a place in the note; changes nothing. */
  go(act: Act, event?: Event): void;
  jump(line: number): void;
}
/** What the way from a press to its effect needs. */
export interface PressHands {
  /** The block still reads the same, and its note has neither been archived nor taken out since. */
  stands(on: BlockTarget): Promise<boolean>;
  /** Asks the person, and only for what can't be taken back, leaves the vault or wakes somebody else's agent. A yes that is remembered answers by itself. */
  look(says: string, plan: Plan): Promise<boolean>;
}
/** A form as it was drawn, with its draft. */
export interface FormDraft extends Pick<BlockFrame, "draft" | "keep"> {
  readonly id: DraftKey;
  /** Gives the way back, or null where nothing was lost. */
  drop(id: string): Promise<(() => Promise<void>) | null>;
  readonly spot: { readonly note: string; readonly asks: string; readonly block: string; readonly table: string | null };
}
/** `act` is whole: what was `typed` into the `form` has joined it. */
export type PressAct = (act: ReadyAct, pressed: NotePress | undefined, form: { readonly at: FormDraft; readonly typed: Readonly<Record<string, string>> } | null, hands: PressHands) => Promise<PressOutcome>;
export type RowWritten = Done<Of<typeof addRow.output>>;
export type TableAt = Of<typeof tableAt>;
export type DraftKey = Of<typeof draftKey>;
/** An attempt of which it isn't known yet whether it was written. */
export type Attempt = Of<typeof attempt>;

export const kinds = point<KindData, KindCode>({
  id: "component.kind", feature: "component.kinds", name: { zh: "块的种类", en: "Kinds of blocks" }, eager: true,
});
export const acts = point<NoteAct, never>({
  id: "component.act", feature: "component.kinds", name: { zh: "笔记里可用的操作", en: "Operations open to notes" }, eager: true,
});
export const nameSources = point<{ readonly space: NameSpace }, (watch: Watch, show: (names: readonly NamedChoice[]) => void) => Stop>({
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
const repair = shape({
  lines: list(shape({ line, to: orNull(text(limits.characters)) }), limits.lines + 1),
}, { zh: "要一起改的各行；to 是整行的新写法，null 是删去这一行。要么全改，要么都不改", en: "Lines to change together, all of them or none; `to` is the whole new line, null takes it out" });
const finding = shape({
  line,
  level: one({ wrong: { zh: "看不懂，块不会画出来", en: "Not understood; the block isn't drawn" }, skipped: { zh: "看不懂，画的时候没有算上这一行", en: "Not understood; the block is drawn without this line" }, loose: { zh: "看得懂，建议换个写法", en: "Understood, better written otherwise" } }),
  code: one(findingCodes),
  says: text(1_000, { zh: "哪里不对，该怎么写", en: "What is wrong and what to write" }),
  repair: maybe(repair),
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

export const toText = operation({
  id: "component.to-text", feature: "component.to-text", does: "reach", stays: "here", agent: "may",
  name: { zh: "把交互块转成文字", en: "Turn a block into text" },
  what: { zh: "把笔记里一个交互块此刻显示的内容转成普通 Markdown 放回笔记，撤销一次即可恢复。已归档的笔记不会改动。", en: "Replaces an interactive block in a note with what it shows now as plain Markdown; one undo restores the block. Archived notes are not changed." },
  input: shape({
    file,
    at: place({ zh: "块的位置，照抄 component.check 或 docmodel.get 的结果", en: "Place of the block, as component.check or docmodel.get gave it" }),
    since: maybe(since),
  }),
  output: shape({
    path: text(1_100, { zh: "笔记路径", en: "Where the note is" }),
    since,
    markdown: text(limits.answer, { zh: "写进笔记的普通 Markdown", en: "The plain Markdown written into the note" }),
    saved: flag({ zh: "是否已存进文件；打开的笔记中尚未保存时为 false", en: "Whether it is saved to the file; false while standing only in an open note" }),
    back: list(noteEdit, 10, { zh: "恢复这个交互块所需的修改，交给 docmodel.patch；笔记后来又改过则为空", en: "What restores the block, for docmodel.patch; empty if the note was changed since" }),
  }),
  says: ({ file: note }, language, nameOf) => {
    const name = note.startsWith("file:") ? nameOf(note) : note;
    return language === "zh" ? `把“${name}”里的这个交互块转成普通文字` : `Turn this interactive block in "${name}" into plain text`;
  },
  refuses: {
    "no-note": noNote,
    archived: { zh: "这篇笔记已归档，不能修改。", en: "This note is archived and cannot be changed." },
    gone: { zh: "笔记中已没有这个块。", en: "The block is no longer in the note." },
    "no-block": { zh: "这个位置不是交互块。", en: "There is no interactive block at this place." },
    wrong: { zh: "这一块有错误，先改好再转成文字。", en: "This block has mistakes; fix them before turning it into text." },
    empty: { zh: "这一块现在没有可转成文字的内容。", en: "This block has no text to turn into Markdown right now." },
    changed: { zh: "这篇笔记刚刚改过，什么也没有写。", en: "This note changed meanwhile. Nothing was written." },
    unsure: { zh: "分不清是哪一块了，什么也没有写。", en: "Several blocks could be the one that was meant. Nothing was written." },
  },
  example: { input: { file: "Projects/Delta.md", at: "/k3f9x2ab" } },
});

const cells = named(text(limits.typed), limits.fields, text(500), { zh: "列名或项目名，以及填的内容", en: "Names of columns or inputs with what goes in" });
export const tableAt = shape({
  file, since,
  at: place({ zh: "表格的位置，照抄 docmodel.get 的结果", en: "Place of the table, as docmodel.get gave it" }),
  head: maybe(shape({ at: place({ zh: "表头行的位置", en: "Place of the row of heads" }), text: text(60_000, { zh: "读到的表头行原文", en: "The row of heads, word for word" }) })),
}, { zh: "哪篇笔记里的哪张表格", en: "Which table of which note" });
export const addRow = operation({
  id: "component.add-row", feature: "component.add-row", does: "reach", stays: "here", resumes: true, agent: "may", inNotes: true,
  name: { zh: "给表格加一行", en: "Add a row to a table" },
  what: { zh: "在笔记里一张表格的末尾加一行，其他内容不动，撤销一次即可撤回。成功表示这一行已经存进文件。表格的列改过，或分不清是哪张表时，什么也不写。", en: "Adds one row at the end of a table in a note and touches nothing else; one undo takes it back. When it succeeds, the row is in the file. If the columns have changed or the table can't be told apart, nothing is written." },
  input: shape({ table: tableAt, row: cells }),
  output: shape({
    path: text(1_100, { zh: "笔记路径", en: "Where the note is" }), since,
    back: list(noteEdit, 10, { zh: "撤回这一行所需的修改，交给 docmodel.patch；笔记后来又改过则为空", en: "What takes the row back, for docmodel.patch; empty if the note was changed since" }),
  }),
  says: ({ table: { file: note, at }, row }, language, nameOf) => {
    const zh = language === "zh", called = nameOf(at), name = note.startsWith("file:") ? nameOf(note) : note;
    const cells = Object.entries(row).filter(([, value]) => value.trim()).map(([column, value]) => zh ? `${column}：${value}` : `${column}: ${value}`);
    const filled = !cells.length ? "" : zh ? `（${cells.join("，")}）` : ` (${cells.join(", ")})`;
    if (called !== at) return zh ? `在${called}末尾加一行${filled}` : `Add a row to ${called}${filled}`;
    return zh ? `在“${name}”的一张表格末尾加一行${filled}` : `Add a row to a table in "${name}"${filled}`;
  },
  refuses: {
    "no-note": noNote,
    changed: { zh: "这张表改过了，什么也没有写。", en: "This table has changed. Nothing was written." },
    unsure: { zh: "分不清是哪一张表了，什么也没有写。", en: "Several tables could be the one that was meant. Nothing was written." },
    gone: { zh: "那张表已经不在了，什么也没有写。", en: "The table is gone. Nothing was written." },
    "no-column": { zh: "表格里没有这一列。", en: "The table has no such column." },
    empty: { zh: "先填一格再添加。", en: "Fill in at least one cell first." },
    pending: { zh: "这一行已经在打开的笔记里，还没有存进文件。它会随笔记一起保存，不要再加一次。", en: "The row stands in the open note and isn't in the file yet. It is saved with the note; don't add it again." },
    conflict: { zh: "这一行可能已经加过，请先看一下表格。", en: "This row may have been added already. Look at the table before you add it again." },
  },
  example: { input: { table: { file: "Birds/2026.md", since: "k3f9x2ab01", at: "/7mq2c1xd" }, row: { Species: "Dunlin", Count: "12" } } },
});

const draftKey = key("form", { zh: "哪一份没填完的表单", en: "Which half-filled form" });
const attempt = shape({
  key: text(80, { zh: "这一次的编号，由草稿和提交的内容算出", en: "The key of this attempt, made from the draft and what was sent" }),
  does: text(100, { zh: "哪个操作", en: "Which operation" }),
  with: json(2_000_000, { zh: "提交的内容，一字不差", en: "What was sent, word for word" }),
  asked: maybe(flag({ zh: "没人能确定写进去没有，已经问了本人；之后不再自动重试", en: "Nobody can tell whether it was written, and the person was asked; it isn't tried again by itself" })),
}, { zh: "已经提交、还不知道写进去没有的一次", en: "An attempt of which it isn't known yet whether it was written" });
export const blockDrafts = collection({
  id: "component.device", feature: "component.drafts", name: { zh: "没填完的表单", en: "Half-filled forms" }, place: "device", personOnly: true,
  key: { key: draftKey }, shownAs: "note",
  fields: {
    note: text(1_100, { zh: "表单在哪篇笔记", en: "The note of the form" }),
    asks: text(80, { zh: "表单问的是哪些问题", en: "Which questions the form asks" }),
    block: maybe(place({ zh: "表单的位置；找不到了就没有", en: "Place of the form; none once it can't be found" })),
    table: maybe(place({ zh: "要写入的表格的位置", en: "Place of the table it writes to" })),
    values: cells,
    sent: maybe(attempt),
    at: maybe(moment({ zh: "最后填写的时间", en: "When it was last typed into" })),
  },
});
export const keepDraft = operation({
  id: "component.keep-draft", feature: "component.drafts", does: "write", silent: true, agent: "never",
  name: { zh: "保留没填完的表单", en: "Keep a half-filled form" },
  what: { zh: "由模块自己把表单里填了一半的内容，以及正在提交的那一次，留在这台设备上。", en: "By the module itself: keeps on this device what was typed into a form, and the attempt that is under way." },
  input: shape({
    draft: maybe(draftKey, { zh: "不写就是新的一份", en: "Without it a new one begins" }),
    note: blockDrafts.fields.note, asks: blockDrafts.fields.asks,
    block: orNull(place({ zh: "表单的位置", en: "Place of the form" })), table: orNull(place({ zh: "表格的位置", en: "Place of the table" })),
    values: cells,
    sent: orNull(attempt, { zh: "没有正在提交的就写 null", en: "null when no attempt is under way" }),
  }),
  output: shape({ draft: draftKey }),
  writes: [writes(blockDrafts, { create: true, fields: ["note", "asks", "block", "table", "values", "sent", "at"] })],
});
export const dropDraft = operation({
  id: "component.drop-draft", feature: "component.drafts", does: "write", silent: true, agent: "never",
  name: { zh: "清掉没填完的表单", en: "Drop a half-filled form" },
  what: { zh: "由模块自己清掉一份表单：已经存进文件，或本人不要了。", en: "By the module itself: drops a form that is in the file, or that the person doesn't want." },
  input: shape({ draft: draftKey }),
  writes: [writes(blockDrafts, { delete: true })],
});

const surface = { icon: "blocks" } as const;
export const orbitFence = fence({ id: "component.orbit", feature: "component.block", fence: "orbit", name: { zh: "交互块", en: "Interactive block" }, ...surface });
export const accessFence = fence({ id: "component.old-access", feature: "component.old-blocks", fence: "orbit-access", name: { zh: "旧版权限块", en: "Legacy permissions block" }, replaces: ["team/orbit-identity/fence/orbit-access"], ...surface });
export const decisionFence = fence({ id: "component.old-decision", feature: "component.old-blocks", fence: "orbit-decision", name: { zh: "旧的投票块", en: "Old vote block" }, replaces: ["team/orbit-decisions/fence/orbit-decision"], ...surface });
export const choiceFence = fence({ id: "component.old-choice", feature: "component.old-blocks", fence: "orbit-choice", name: { zh: "旧的选择块", en: "Old choice block" }, replaces: ["personal/orbit-personal/fence/orbit-choice"], ...surface });

export const addRowAct = give(acts, { id: "component.add-row", feature: "component.add-row", data: noteAct({ operation: addRow, inputs: {}, table: "table", rest: { into: "row", names: "column" } }) });
/** The notes as this module reads them, for `check` and `get`. A row is written by `docmodel.patch`. */
export const ownNotes = give(managedNotes, { id: "component.notes", feature: "component.check", data: {} });

export const componentModule = contract({
  id: "component", fixed: true, alarms: true,
  name: { zh: "组件框架", en: "Component framework" },
  what: { zh: "把笔记里的几行文字变成能看、能点、能填的内容。", en: "Turns a few lines in a note into something to look at, press and fill in." },
  needs: [docmodelModule], collections: [blockDrafts],
  operations: { addRow, checkBlocks, dropDraft, getBlock, keepDraft, listKinds, toText },
  points: [kinds, acts, nameSources],
  gives: [addRowAct, ownNotes, accessFence, choiceFence, decisionFence, orbitFence],
  skill: {
    zh: "需要会自己更新、能勾选、能点或能填的内容时，在笔记里写一个 orbit 块：第一行是“种类: 标题”，其余每行一项“名称: 值”，不嵌套。先用 component.list-kinds 看有哪些种类和写法，写完用 component.check 检查。普通文字、表格和列表照常写 Markdown。",
    en: "Where a note needs something that stays up to date, is ticked, pressed or filled in, write an orbit block: the first line is `kind: title`, each further line one fact `name: value`, never nested. See component.list-kinds for the kinds and their lines, and run component.check afterwards. Prose, tables and lists stay plain Markdown.",
  },
});
