import { collection, contract, flag, give, json, key, list, maybe, moment, one, operation, orNull, point, Refusal, setting, shape, signal, text, view, way, whole, writes } from "../kernel/index.ts";
import { draftPlaces, editorModule } from "./editor.ts";
import { clipboard } from "./services.ts";
import type { Meant } from "./mention.ts";
import type { Face } from "./ui.ts";
import type { AnyOperation, Day, Done, Draw, Each, Gesture, Json, Key, ListChange, Name, Of, Open, Operation, Options, Revision, Speaker, Stay, Stop, Type } from "../kernel/index.ts";

export interface Seen<K extends Key = Key> { readonly key: K; readonly title: string; readonly revision: Revision; readonly was?: string; readonly names?: Meant }

declare const made: unique symbol;
export interface Act { readonly [made]: true; readonly by: AnyOperation; readonly input: unknown; readonly expect: readonly Revision[] }
export const act = <I>(by: Operation<I, any, any>, input: NoInfer<I>, expect: readonly Revision[]) => ({ by, input, expect }) as unknown as Act;

export type Send = <O>(act: { readonly by: Operation<any, O, any>; readonly input: unknown; readonly expect?: readonly Revision[] }, event: unknown, options?: Omit<Options, "press" | "expect">) => PromiseLike<Done<O>>;
/** The press of a person goes with every act that is made of it. The gate takes a press only once, so of several acts it goes with the first. */
export function sends(speaker: Pick<Speaker, "call">, pressed: (event: unknown) => Gesture | undefined): Send {
  const spent = new WeakSet<Gesture>();
  return ({ by, input, expect }, event, options) => {
    const press = pressed(event), first = press && !spent.has(press);
    if (first) spent.add(press);
    return speaker.call(by, input, { ...options, ...expect && { expect }, ...first && { press } });
  };
}

export interface Left<T> { readonly one: T; readonly why: Name }
/**
 * Of several that were chosen, those that may go into one act, and those that stay out, each with the reason that its refusal would give.
 * Each is tried by itself and writes nothing, so rights, circles and what somebody has just changed are judged where they always are.
 */
export async function sift<T>(speaker: Pick<Speaker, "call">, all: readonly T[], actOf: (one: T) => Act): Promise<{ readonly goes: readonly T[]; readonly left: readonly Left<T>[] }> {
  const tried = await Promise.all(all.map(async one => {
    const { by, input, expect } = actOf(one);
    try { await speaker.call(by, input, { expect, dry: true }); } catch (error) { if (error instanceof Refusal) return { one, why: error.says }; throw error; }
    return { one };
  }));
  return { goes: tried.filter(one => !("why" in one)).map(({ one }) => one), left: tried.filter(one => "why" in one) as Left<T>[] };
}
export const severalWords = {
  some: { zh: "{done} 项已改，{left} 项没有改", en: "{done} changed, {left} not" }, none: { zh: "{left} 项都没有改", en: "None of the {left} changed" }, why: { zh: "看看原因", en: "See why" },
} as const satisfies Record<string, Name>;
export const noRoom: Name = { zh: "两项的顺序相同，请先移动其中一项", en: "The two have the same place; move one of them first" };

export type Change<T> = T extends Each<infer M> ? ListChange<M> : Of<T> | null;
export type Workspace = "solo" | "team";
export type Values = Readonly<Record<string, unknown>>;

export interface FieldData {
  readonly name: Name;
  readonly alone?: Name;
  readonly type: Type<any>;
  readonly icon?: string;
  readonly in: "title" | "path" | "sentence" | "facts" | "text" | "rows" | "advanced";
  readonly shown?: "always" | "set";
  readonly literal?: true;
  readonly for?: Workspace;
  readonly empty?: Name;
  readonly unit?: { readonly one: Name; readonly many: Name };
  /** A fact with it stands in the sentence once it is set, as one more clause around its {value}. One without it is folded away with the others. */
  readonly says?: Name;
  readonly fits?: (value: never, workspace: Workspace) => boolean;
  /** Only what its list offers: words that a person types there find something and make nothing. */
  readonly chosen?: true;
  readonly write?: (item: never, change: never) => Act;
  /** Makes what the field then holds, from words that were typed or from a choice that has no key yet. `made` gives the change. */
  readonly make?: { readonly act: (words: string) => Act; readonly made: (out: never) => unknown };
}
/** The unit that goes with a number: one working day, two working days. */
export const unitOf = (value: number, { one, many }: NonNullable<FieldData["unit"]>): Name => value === 1 ? one : many;
export interface Sentence { readonly has?: readonly string[]; readonly for?: Workspace; readonly words: Name }

export interface PartData {
  readonly name: Name;
  /** What the item is about stands open in the middle, below its sentence, and to add to it is the one act while no step is the next. Everything else is a word in the one folded line. */
  readonly place: "centre" | "folded";
  readonly order: number;
  readonly tab?: { readonly id: string; readonly name: Name; readonly order?: number };
  readonly as: "text" | "rows" | "own";
  readonly for?: Workspace;
  readonly empty?: Name;
  /** The word of rows in the folded line, with their number as {n}: "3 subtasks". Without it stand the name and the number. */
  readonly says?: { readonly one: Name; readonly many: Name };
  /** It stands open while one of its rows can still be ticked, until the person has folded it. */
  readonly waits?: true;
  readonly add?: { readonly name: Name; readonly typed?: (item: never, words: string, rank: string) => Act; readonly chosen?: (item: never, all: readonly Seen<never>[], rank: string) => Act; readonly notes?: (item: never, paths: readonly string[]) => Act };
  readonly move?: (item: never, moved: Seen<never>, to: Moved) => Act;
  /** What Add calls changing a part that draws itself. It is then drawn at "options/edit", with the name of the part in front. */
  readonly edit?: Name;
}
export interface Moved { readonly rank: string; readonly order: readonly string[] }
/** What an item is tied to and where notes name it, of whatever module, stand below one word; so does all that has happened to it. */
export const tabs = {
  relations: { id: "relations", name: { zh: "关联", en: "Relations" }, order: 165 },
  history: { id: "detail.history", name: { zh: "历史", en: "History" }, order: 10_000 },
} as const satisfies Readonly<Record<string, NonNullable<PartData["tab"]>>>;

export interface ItemData {
  readonly kind: string;
  readonly name: Name;
  readonly icon: string;
  readonly fields: Readonly<Record<string, FieldData>>;
  readonly sentences: readonly Sentence[];
  readonly parts: Readonly<Record<string, PartData>>;
  readonly addLabel?: Name;
  /** The part of its centre that needs the width while it stands there, such as two versions side by side. */
  readonly wide?: string;
  readonly creates?: {
    readonly by: AnyOperation;
    readonly name: Name;
    readonly needs: readonly string[];
    /** What the empty title asks: "What needs doing?" */
    readonly asks: Name;
    readonly stays?: true;
    readonly missing: Name;
    readonly states?: { readonly field: string; readonly options: Readonly<Record<string, Name>>; readonly normal: string };
    readonly private?: true;
    readonly act: (values: never) => Act;
    readonly made: (out: never) => Key;
    /** A refusal that a person may overrule, and what goes along then. */
    readonly anyway?: { readonly code: string; readonly name: Name; readonly with: Values };
  };
}

export const placesOf = (words: string): readonly string[] => [...words.matchAll(/\{([a-zA-Z-]+)\}/g)].map(found => found[1]!);

export function clausesOf(words: string, language: "zh" | "en"): { readonly state: boolean; readonly rest: readonly string[] } {
  const clean = words.trim().replace(/[。.]$/, "");
  if (!clean) return { state: false, rest: [] };
  const sep = language === "zh" ? "，" : ", ";
  const state = clean.startsWith("{state}");
  const tail = state ? clean.slice("{state}".length).replace(/^(?:[，,：:]\s*|\s+)/, "") : clean;
  const rest = tail ? tail.split(sep).map(one => one.trim()).filter(Boolean) : [];
  return { state, rest };
}

function sound(data: ItemData): ItemData {
  const wrong = (why: string): never => { throw new TypeError(`${data.kind}: ${why}`); };
  const { fields, parts, sentences, creates } = data, titles = Object.values(fields).filter(field => field.in === "title");
  if (titles.length !== 1) wrong("a page has one title");
  for (const [name, part] of Object.entries(parts)) if (part.as === "text" && fields[name]?.in !== "text") wrong(`the part ${name} is no text among the fields`);
  for (const [name, field] of Object.entries(fields)) if ((field.in === "text" || field.in === "rows") && !parts[name]) wrong(`the field ${name} has no part`);
  for (const { words } of sentences) {
    const zh = placesOf(words.zh).toSorted(), en = placesOf(words.en).toSorted();
    if (zh.join() !== en.join()) wrong(`"${words.en}" has other places in Chinese`);
    for (const place of en) if (place !== "state" && fields[place]?.in !== "sentence") wrong(`"${words.en}" names ${place}, which is no word of a sentence`);
    for (const language of ["zh", "en"] as const) {
      for (const clause of clausesOf(words[language], language).rest) {
        if (placesOf(clause).filter(place => Boolean(fields[place]?.write)).length > 1) wrong(`"${words[language]}" has more than one editable place in "${clause}"`);
      }
    }
  }
  for (const workspace of ["solo", "team"] as const) if (!sentences.some(one => (one.for ?? workspace) === workspace && !one.has?.length)) wrong(`${workspace}: no sentence without values`);
  for (const name of creates?.needs ?? []) if (!fields[name]) wrong(`a new one needs ${name}, which is no field`);
  return data;
}

export const itemKind = <const K extends string>(kind: K) => ({
  field: <const T extends Type<any>>(type: T, more: Omit<FieldData, "type" | "write" | "fits"> & { readonly fits?: (value: Of<T>, workspace: Workspace) => boolean; readonly write?: (item: Seen<Key<K>>, change: Change<T>) => Act }) => ({ type, ...more }) as FieldData,
  part: <const C extends string = K>(more: Omit<PartData, "add" | "move"> & {
    readonly add?: { readonly name: Name; readonly typed?: (item: Seen<Key<K>>, words: string, rank: string) => Act; readonly chosen?: (item: Seen<Key<K>>, all: readonly Seen<Key<C>>[], rank: string) => Act; readonly notes?: (item: Seen<Key<K>>, paths: readonly string[]) => Act };
    readonly move?: (item: Seen<Key<K>>, moved: Seen<Key<C>>, to: Moved) => Act;
  }) => more as PartData,
  item: (data: Omit<ItemData, "kind">) => sound({ kind, ...data }),
});

export type Mark = "backlog" | "todo" | "in-progress" | "in-review" | "done" | "canceled" | "waiting" | "overdue" | "failed" | "running";
/** A name says the same in both languages, such as several people or a part of a sentence. */
export type Said = string | number | Name | { readonly item: Key; readonly title: string } | { readonly person: string; readonly agent?: string } | { readonly day: Day } | { readonly at: string };
export interface Line { readonly of?: string; readonly words: Name; readonly read?: string; readonly with?: Readonly<Record<string, Said>>; readonly tone?: "crit" | "warn" | "ai"; readonly acts?: readonly Step[]; /** The field with which a person puts it right, opened from the line. */ readonly mends?: { readonly field: string; readonly name: Name } }

export interface Answer { readonly words: string; readonly along: readonly Seen[] }
export interface Told { readonly words: Name; readonly with?: Readonly<Record<string, string | number | Name>> }
export interface Step {
  readonly id: string;
  readonly name: Name;
  readonly after: Name;
  readonly icon: string;
  readonly item: Seen;
  readonly rare?: true;
  readonly destroys?: true;
  /** What else came of it, for the line that says it is done: what stayed, and why. */
  readonly says?: readonly Told[];
  /** Words that go with it. Needed, they are the act itself and are asked for; else they can be given with it. */
  readonly words?: { readonly name: Name; readonly needed?: true };
  /** What goes along, always all of it, and its words behind what came of it: "with 12 subtasks". */
  readonly along?: { readonly name: Name; readonly items: readonly Seen[] };
  readonly act: (answer: Answer) => Act;
  /** What takes it back where the history keeps it and nothing can be undone: a ballot that was withdrawn is cast again. */
  readonly back?: () => Act;
}
const told = ({ words, with: values = {} }: Told, language: "zh" | "en") => words[language].replace(/\{(\w+)\}/g, (place, name: string) => String(values[name] ?? place));
/** The one line that says a step is done, with everything that went along and what stayed. Nothing is asked before what this line can undo. */
export const cameOf = ({ after, along, says = [] }: Pick<Step, "after" | "along" | "says">): Name => ({
  zh: [[after.zh, ...along ? [along.name.zh] : []].join("，"), ...says.map(one => told(one, "zh"))].join("；"),
  en: [[after.en, ...along ? [along.name.en] : []].join(", "), ...says.map(one => told(one, "en"))].join("; "),
});

export interface Text { readonly text: string; readonly revision: Revision }
export interface ItemTool { readonly id: string; readonly icon: string; readonly name: Name; run(event: unknown): unknown }
export interface PrivateCopy { readonly act: () => Act; readonly made: (out: unknown) => Key }
interface Shown {
  readonly tools?: readonly ItemTool[];
  readonly private?: true;
  readonly privateCopy?: PrivateCopy;
  readonly item: Seen;
  readonly values: Values;
  readonly texts: Readonly<Record<string, Text>>;
  readonly path: readonly { readonly title: string; readonly item?: Key }[];
  /** `whole`: the words are a sentence of their own, not one word that a step changes. */
  readonly state: { readonly words: Name; readonly mark: Mark; readonly whole?: true };
  readonly lines: readonly Line[];
}
export type ItemNow =
  | Shown & { readonly fate: "here"; readonly steps: readonly Step[]; readonly next?: string; /** Fields and parts that this person can't change now; "every" for an item that is over. */ readonly mayNot: readonly string[] | "every"; readonly whyNot?: Readonly<Record<string, Name>>; readonly open: readonly Open[]; readonly settles?: boolean }
  | Shown & { readonly fate: "damaged" }
  | Shown & { readonly fate: "deleted"; readonly steps: readonly Step[] }
  | { readonly fate: "on-its-way" | "unknown" };

export interface Row {
  readonly key: string;
  readonly title: string;
  readonly item?: Seen;
  readonly to?: Key;
  readonly path?: string;
  readonly mark?: Mark;
  readonly under?: Line;
  readonly rank?: string;
  readonly over?: true;
  readonly tick?: { readonly done: boolean; readonly step?: Step };
  readonly remove?: { readonly name: Name; readonly act: Act };
}
/** From the few rows that stand here to all of them, at the place where they are at home. It leaves the dialog. */
export interface Whole { readonly name: Name; readonly act: Act }
export interface PartCode {
  readonly rows?: (item: Key, stay: Stay, show: (rows: readonly Row[], whole?: Whole) => void) => Stop;
  readonly draw?: Draw;
  /** What it says about itself, complete by itself, such as "3 of 4 have voted": its word in the folded line, or in the centre one more clause of the sentence. Null: there is nothing to say, and a part that draws itself isn't there. */
  readonly says?: (item: Key, stay: Stay, show: (words: Name | null, count?: string | number | null) => void) => Stop;
  /** What becomes of it when the item goes into the trash, for the line that says so. */
  readonly stays?: (item: Key, stay: Stay) => Told | null;
  /** Live per-item counts for list badges (e.g. comments on a task or decision row), without coupling list modules to the part's module. */
  readonly counts?: (stay: Stay, show: (counts: ReadonlyMap<Key, number>) => void) => Stop;
  /** Supplies the already-linked paths and archive predicate when a part adds notes via the shared notes picker. */
  readonly notes?: (item: Key, stay: Stay) => { readonly linked: () => readonly string[]; readonly archived?: (path: string) => boolean; readonly most?: number };
}
/** `refused` locks it and says why, with the way that would close a circle; it stands there all the same. `make`: it has no key yet, and `make` of its field gives it one from these words. */
export interface Choice { readonly value: unknown; readonly title: string; readonly under?: string; readonly mark?: Mark; readonly face?: Face; readonly refused?: Name; readonly make?: string }
export interface ItemCode {
  readonly report?: (item: Key, stay: Stay) => Promise<Line | null>;
  readonly version?: (item: Key, path: string, value: unknown, stay: Stay) => string | undefined;
  readonly watch: (item: Key, stay: Stay, show: (now: ItemNow) => void) => Stop;
  readonly now?: (item: Key, stay: Stay) => ItemNow;
  readonly parts: Readonly<Record<string, PartCode>>;
  readonly choices: (of: string, item: Key | null, stay: Stay, values?: Values) => readonly Choice[];
  readonly hasPrivate?: (stay: Stay) => boolean;
  readonly isPrivate?: (item: Key, stay: Stay) => boolean;
  readonly nameOf: (of: string, value: unknown, stay: Stay) => string;
  /** What the empty page of a new one begins with, from the settings of its module. What is known already comes before it. */
  readonly begins?: (stay: Stay, known?: Values) => Values;
}

export const items = point<ItemData, ItemCode>({ id: "detail.items", feature: "detail.item", name: { zh: "能打开的条目", en: "Items that open" } });
export const parts = point<PartData & { readonly on: readonly string[] | "every" }, PartCode>({ id: "detail.parts", feature: "detail.item", name: { zh: "详情里的部分", en: "Parts of the details" } });

const item = text<Key>(400, { zh: "哪一条，例如 task:it12bhwxblp5xmmv", en: "Which one, such as task:it12bhwxblp5xmmv" });
const inPlace = { item, at: maybe(text(400, { zh: "打开后停在哪里：某个部分，或其中的一条，例如 comments 或 comments/comment:7f3k", en: "Where in it: a part, or one thing in a part, such as `comments` or `comments/comment:7f3k`" })) };
export const place = shape(inPlace);
export type Place = Of<typeof place>;

const NEIGHBOURS = 200;
export const amongOf = (all: readonly Key[], item: Key): readonly Key[] => {
  const at = all.indexOf(item);
  return at < 0 ? [] : all.slice(Math.max(0, at - NEIGHBOURS), at + NEIGHBOURS + 1);
};

export const openItem = operation({
  id: "detail.open", feature: "detail.item", does: "read", agent: "may",
  name: { zh: "打开条目", en: "Open an item" },
  what: { zh: "在弹窗里打开一个条目，并停在指定的位置。使用者正在看别的内容时只给出提示，由他自己打开。", en: "Shows an item in the dialog, at the place that is named. While the person looks at something else it is only offered, and he opens it himself." },
  input: shape({ ...inPlace, beside: maybe(flag({ zh: "在已打开的条目旁边再开一个；放不下时在同一处打开，并可返回", en: "In a second dialog beside the one that is open; without room it opens in its place, with the way back" })), among: maybe(list(item, 2 * NEIGHBOURS + 1, { zh: "它在列表里的前后各条，按列表的顺序，供上一条、下一条使用", en: "Its neighbours in the list it was opened from, in that order, for previous and next" })) }),
  output: shape({ shown: one({ dialog: { zh: "在弹窗里", en: "In the dialog" }, side: { zh: "在侧边栏里", en: "At the side" }, offered: { zh: "已提示，等本人打开", en: "Offered; the person opens it" } }) }),
  refuses: { "no-view": { zh: "没有启用能打开它的模块", en: "No module that shows it is on" } },
  example: { input: { item: "task:it12bhwxblp5xmmv", at: "subtasks" }, output: { shown: "dialog" } },
});

export const itemLink = way("link", openItem, { id: "item.link" });

export const openNew = operation({
  id: "detail.open-new", feature: "detail.new", does: "read", agent: "may",
  name: { zh: "打开空白详情", en: "Open an empty page" },
  what: { zh: "打开空白的详情，填好后新建；此时还没有写入任何内容。", en: "Shows the empty page of a new item. Nothing is written before the person creates it." },
  input: shape({
    by: text(200, { zh: "用哪个操作新建，例如 task.create", en: "The operation that creates it, such as task.create" }),
    with: maybe(json(1_000_000, { zh: "已经知道的内容，与该操作的输入相同；只能写空白页会显示的内容", en: "What is known already, as in the input of that operation; only what the empty page shows" })),
  }),
  output: shape({ shown: one(["dialog", "offered"]) }),
  refuses: { "no-page": { zh: "这个操作没有对应的详情页", en: "No page belongs to this operation" }, "no-place": { zh: "空白页上没有地方显示这些内容", en: "The empty page has no place for this" } },
  example: { input: { by: "task.create", with: { title: "Order the labels" } }, output: { shown: "dialog" } },
});

export const blanks = collection({
  id: "detail.blanks", feature: "detail.new", name: { zh: "还没有新建的条目", en: "New items that aren’t created yet" }, place: "device", most: 100,
  key: { key: key("blank") },
  fields: { by: text(200), workspace: text(400), values: json(1_000_000), sent: flag() },
});
export type BlankKey = Key<"blank">;

export const keepBlank = operation({
  id: "detail.keep-blank", feature: "detail.new", does: "write", silent: true, agent: "may",
  name: { zh: "保留还没有新建的条目", en: "Keep a new item that isn’t created yet" },
  what: { zh: "在这台设备上记住空白页里已经填写的内容。", en: "Remembers on this device what has been filled in on an empty page." },
  input: shape({
    blank: key("blank", { zh: "哪一张空白页", en: "Which empty page" }), by: text(200, { zh: "用哪个操作新建", en: "The operation that creates it" }),
    values: json(1_000_000, { zh: "已经填写的内容", en: "What has been filled in" }), sent: flag({ zh: "已经按下新建", en: "Create has been pressed" }),
  }),
  writes: [writes(blanks, { create: true, fields: ["values", "sent"] })],
});
export const dropBlank = operation({
  id: "detail.drop-blank", feature: "detail.new", does: "write", silent: true, agent: "may",
  name: { zh: "放弃还没有新建的条目", en: "Throw away a new item that isn’t created yet" },
  what: { zh: "从这台设备上去掉一张空白页。", en: "Takes an empty page off this device." },
  input: shape({ blank: key("blank", { zh: "哪一张空白页", en: "Which empty page" }) }),
  writes: [writes(blanks, { delete: true })],
});

export const copyLink = operation({
  id: "detail.copy-link", feature: "detail.link", does: "reach", agent: "may", uses: [clipboard],
  name: { zh: "复制链接", en: "Copy link" },
  what: { zh: "返回条目的链接，本人调用时也放进剪贴板；写了位置，打开后就停在那里。", en: "Returns a link to the item and puts it in the clipboard for a person; with a place it opens there." },
  input: place,
  output: shape({ link: text(100_000, { zh: "条目的链接", en: "The link to the item" }) }),
  says: ({ item }, language, nameOf) => language === "zh" ? `复制“${nameOf(item)}”的链接` : `Copy a link to ${nameOf(item)}`,
});
export const copyLinkMenu = way("menu", copyLink, { id: "detail.copy-link-menu", at: "item", group: "copy", icon: "link" });

const file = key("file", { zh: "笔记的持久编号", en: "The lasting key of the note" });
export const openNote = operation({
  id: "detail.open-note", feature: "detail.place", does: "read", agent: "may",
  name: { zh: "打开笔记的原处", en: "Show a place in a note" },
  what: { zh: "打开笔记，展开并标出那一处；文字移动过也会找到。找不到时说明原因，不当作已看过。", en: "Opens a note, unfolds and marks the place, also when its words have moved. When it is gone, that is said and doesn't count as seen." },
  input: shape({
    file, line: maybe(whole(0, 10_000_000, { zh: "第几行，从 0 数起", en: "Its line, counted from 0" })), block: maybe(text(100, { zh: "块编号，不带 ^", en: "The ID of its block, without ^" })),
    words: maybe(text(2_000, { zh: "那里原来的文字；行变了就靠它找", en: "What stood there; by it the place is found when the line is another one" })), beside: maybe(flag({ zh: "一定用新标签页", en: "Always in a new tab" })),
  }),
  output: shape({ shown: one({ place: { zh: "已停在原处", en: "At the place" }, note: { zh: "笔记已打开，但那一处不在了", en: "The note is open, but the place is gone" }, offered: { zh: "已提示，等本人打开", en: "Offered; the person opens it" } }) }),
  refuses: { missing: { zh: "这篇笔记不在这台设备上", en: "This note isn't on this device" } },
});
export const openNotes = setting({
  id: "detail.open-notes", feature: "detail.open-mode", for: "device", level: "advanced", agent: "may", at: "general/work", order: 20, normal: "known",
  type: one({ known: { zh: "已打开它的标签页", en: "The tab that shows it" }, current: { zh: "当前标签页", en: "The current tab" }, new: { zh: "新标签页", en: "A new tab" } }),
  replaces: ["team/orbit-notify", "personal/orbit-notify"].map(plugin => ({ key: `${plugin}/setting/openIn`, read: (old: Json) => old === "current" ? "current" as const : old === "tab" ? "new" as const : old === "reuse" ? "known" as const : undefined })),
  name: { zh: "从条目打开笔记的方式", en: "How notes open from items" }, short: { zh: "笔记打开在", en: "Notes open in" },
  what: { zh: "设置在这台设备上点击任务、评论或通知中的笔记链接时使用的标签页。按住 Ctrl 或 ⌘ 点击时始终在新标签页中打开。", en: "Sets which tab opens a note when clicked from a task, comment, or notification on this device. Holding Ctrl or ⌘ always opens the note in a new tab." },
  words: [
    { zh: "标签页 打开方式 新标签 当前", en: "tab open mode new current reuse" },
    { zh: "点消息时把正在看的笔记换掉了", en: "a click on a message replaces the note I am reading" },
  ],
  says: {
    known: { zh: "在这台设备上，从条目和消息打开的笔记，用{已打开它的标签页}。", en: "On this device, a note opened from an item or a message uses {the tab that shows it already}." },
    current: { zh: "在这台设备上，从条目和消息打开的笔记，用{当前标签页}。", en: "On this device, a note opened from an item or a message uses {the current tab}." },
    new: { zh: "在这台设备上，从条目和消息打开的笔记，用{新标签页}。", en: "On this device, a note opened from an item or a message uses {a new tab}." },
  },
});

export const sideView = view({ id: "detail.side", feature: "detail.side", name: { zh: "详情", en: "Details" }, icon: "panel-right", place: "side", input: shape({ item: maybe(item), at: inPlace.at }) });

export const history = give(parts, {
  id: "detail.history", feature: "task.history",
  data: { on: "every", name: { zh: "修改记录", en: "Changes" }, place: "folded", order: 10_000, tab: tabs.history, as: "own" },
});
const by = shape({ person: text(80), agent: orNull(text(80)) }), value = json(1_200_010);
export const listChanges = operation({
  id: "detail.list-changes", feature: "detail.item", does: "read", agent: "may",
  name: { zh: "查看条目的历史", en: "List the changes of an item" },
  what: { zh: "谁在什么时候把哪个字段从什么改成了什么，以及附上的理由；新的在前。", en: "Who changed which field from what to what, when, and the reason that was given; the latest first." },
  input: shape({ item, act: maybe(text(80, { zh: "只看这一次修改", en: "Only this change" })), after: maybe(text(200, { zh: "上一次回答的 more", en: "`more` of the answer before" })), limit: maybe(whole(1, 100)) }),
  output: shape({
    changes: list(shape({
      act: text(80), source: one(["here", "away", "import"]), what: one(["created", "changed", "deleted", "restored"]), at: orNull(moment()), by: orNull(by, { zh: "不能查证时为 null", en: "Null where it can't be verified" }), did: text(200, { zh: "做了什么，例如 task.submit", en: "What was done, such as task.submit" }), reason: text(20_000),
      fields: list(shape({ field: text(60), name: text(200), from: value, to: value, known: flag({ zh: "能查证原来的值", en: "The old value can be verified" }) }), 60),
    }), 100),
    more: orNull(text(200)), partial: flag({ zh: "有一部分历史还无法读取", en: "Some history is unavailable" }),
  }),
  refuses: { missing: { zh: "找不到这一条", en: "This item can't be found" } },
  example: { input: { item: "task:it12bhwxblp5xmmv", limit: 10 } },
});

export const showing = signal<{ readonly item: Key; readonly open: boolean }>({ id: "detail.showing", feature: "detail.next", name: { zh: "正在显示的条目", en: "The item that is shown" } });

// A declaration without its handler does not compile, so what is still to build stands apart. Each piece moves its own into the module; the last one removes this. `takes` are inputs of an operation that is there already.

export const toBuild = {} as const;

export const detailModule = contract({
  id: "detail", name: { zh: "详情", en: "Details" }, what: { zh: "不论从哪里点开，条目都在同一个弹窗里打开。", en: "Opens any item in one dialog, the same from everywhere." },
  collections: [blanks],
  operations: { copyLink, dropBlank, keepBlank, listChanges, openItem, openNew, openNote },
  settings: [openNotes],
  signals: [showing],
  gives: [copyLinkMenu, give(draftPlaces, { id: "detail.draft-place", feature: "editor.find-drafts", data: { module: "detail" } }), history, sideView, itemLink],
  needs: [editorModule],
  points: [items, parts],
  skill: {
    zh: "只有在使用者想看某一条时才用 detail.open；回答里提到条目时写链接就够了。需要他自己填写时用 detail.open-new 带上已知内容，不要替他新建。",
    en: "Use detail.open only when the person wants to see an item; in an answer a link is enough. When he should fill something in himself, use detail.open-new with what you know instead of creating it.",
  },
});
