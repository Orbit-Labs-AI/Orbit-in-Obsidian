import { collection, contract, flag, json, key, list, maybe, one, operation, point, shape, signal, text, writes } from "../kernel/index.ts";
import { editorModule } from "./editor.ts";
import type { AnyOperation, Day, Done, Draw, Each, Gesture, Key, ListChange, Name, Of, Open, Operation, Options, Revision, Speaker, Stay, Stop, Type } from "../kernel/index.ts";

export interface Seen<K extends Key = Key> { readonly key: K; readonly title: string; readonly revision: Revision }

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

export type Change<T> = T extends Each<infer M> ? ListChange<M> : Of<T> | null;
export type Workspace = "solo" | "team";
export type Values = Readonly<Record<string, unknown>>;

export interface FieldData {
  readonly name: Name;
  readonly alone?: Name;
  readonly type: Type<any>;
  readonly in: "title" | "path" | "sentence" | "facts" | "text" | "rows" | "advanced";
  readonly shown?: "always" | "set";
  readonly literal?: true;
  readonly for?: Workspace;
  readonly empty?: Name;
  readonly fits?: (value: never, workspace: Workspace) => boolean;
  readonly write?: (item: never, change: never) => Act;
  readonly make?: { readonly act: (words: string) => Act; readonly made: (out: never) => unknown };
}
export interface Sentence { readonly has?: readonly string[]; readonly for?: Workspace; readonly words: Name }

export interface PartData {
  readonly name: Name;
  readonly place: "main" | "beside";
  readonly order: number;
  readonly as: "text" | "rows" | "own";
  readonly for?: Workspace;
  readonly empty?: Name;
  readonly add?: { readonly name: Name; readonly typed?: (item: never, words: string, rank: string) => Act; readonly chosen?: (item: never, one: Seen<never>, rank: string) => Act };
  readonly move?: (item: never, moved: Seen<never>, to: Moved) => Act;
}
export interface Moved { readonly rank: string; readonly order: readonly string[] }

export interface ItemData {
  readonly kind: string;
  readonly name: Name;
  readonly icon: string;
  readonly fields: Readonly<Record<string, FieldData>>;
  readonly sentences: readonly Sentence[];
  readonly parts: Readonly<Record<string, PartData>>;
  readonly addLabel?: Name;
  readonly creates?: {
    readonly by: AnyOperation;
    readonly name: Name;
    readonly needs: readonly string[];
    readonly stays?: true;
    readonly missing: Name;
    readonly states?: { readonly field: string; readonly options: Readonly<Record<string, Name>>; readonly normal: string };
    readonly act: (values: never) => Act;
    readonly made: (out: never) => Key;
  };
}

export const placesOf = (words: string): readonly string[] => [...words.matchAll(/\{([a-zA-Z-]+)\}/g)].map(found => found[1]!);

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
  }
  for (const workspace of ["solo", "team"] as const) if (!sentences.some(one => (one.for ?? workspace) === workspace && !one.has?.length)) wrong(`${workspace}: no sentence without values`);
  for (const name of creates?.needs ?? []) if (!fields[name]) wrong(`a new one needs ${name}, which is no field`);
  return data;
}

export const itemKind = <const K extends string>(kind: K) => ({
  field: <const T extends Type<any>>(type: T, more: Omit<FieldData, "type" | "write" | "fits"> & { readonly fits?: (value: Of<T>, workspace: Workspace) => boolean; readonly write?: (item: Seen<Key<K>>, change: Change<T>) => Act }) => ({ type, ...more }) as FieldData,
  part: <const C extends string = K>(more: Omit<PartData, "add" | "move"> & {
    readonly add?: { readonly name: Name; readonly typed?: (item: Seen<Key<K>>, words: string, rank: string) => Act; readonly chosen?: (item: Seen<Key<K>>, one: Seen<Key<C>>, rank: string) => Act };
    readonly move?: (item: Seen<Key<K>>, moved: Seen<Key<C>>, to: Moved) => Act;
  }) => more as PartData,
  item: (data: Omit<ItemData, "kind">) => sound({ kind, ...data }),
});

export type Mark = "backlog" | "todo" | "in-progress" | "in-review" | "done" | "canceled" | "waiting" | "overdue" | "failed" | "running";
export type Said = string | number | { readonly item: Key; readonly title: string } | { readonly person: string } | { readonly day: Day };
export interface Line { readonly words: Name; readonly with?: Readonly<Record<string, Said>>; readonly tone?: "crit" | "warn" | "ai"; readonly acts?: readonly Step[] }

export interface Answer { readonly words: string; readonly along: readonly Seen[] }
export interface Told { readonly words: Name; readonly with?: Readonly<Record<string, string | number>> }
export interface Step {
  readonly id: string;
  readonly name: Name;
  readonly after: Name;
  readonly icon: string;
  readonly item: Seen;
  readonly rare?: true;
  readonly destroys?: true;
  readonly says?: readonly Told[];
  readonly words?: { readonly name: Name; readonly needed?: true };
  readonly along?: { readonly name: Name; readonly items: readonly Seen[]; readonly whole?: true };
  readonly act: (answer: Answer) => Act;
}

export interface Text { readonly text: string; readonly revision: Revision }
export interface ItemTool { readonly id: string; readonly icon: string; readonly name: Name; run(event: unknown): unknown }
interface Shown {
  readonly tools?: readonly ItemTool[];
  readonly item: Seen;
  readonly values: Values;
  readonly texts: Readonly<Record<string, Text>>;
  readonly path: readonly { readonly title: string; readonly item?: Key }[];
  readonly state: { readonly words: Name; readonly mark: Mark };
  readonly lines: readonly Line[];
}
export type ItemNow =
  | Shown & { readonly fate: "here"; readonly steps: readonly Step[]; readonly next?: string; readonly mayNot: readonly string[]; readonly open: readonly Open[] }
  | Shown & { readonly fate: "damaged" }
  | Shown & { readonly fate: "deleted"; readonly steps: readonly Step[] }
  | { readonly fate: "on-its-way" | "unknown" };

export interface Row {
  readonly key: string;
  readonly title: string;
  readonly item?: Seen;
  readonly to?: Key;
  readonly mark?: Mark;
  readonly under?: Line;
  readonly rank?: string;
  readonly over?: true;
  readonly tick?: { readonly done: boolean; readonly step?: Step };
  readonly remove?: { readonly name: Name; readonly act: Act };
}
export interface PartCode {
  readonly rows?: (item: Key, stay: Stay, show: (rows: readonly Row[]) => void) => Stop;
  readonly draw?: Draw;
}
export interface Choice { readonly value: unknown; readonly title: string; readonly under?: string; readonly mark?: Mark }
export interface ItemCode {
  readonly version?: (item: Key, path: string, value: unknown, stay: Stay) => string | undefined;
  readonly watch: (item: Key, stay: Stay, show: (now: ItemNow) => void) => Stop;
  readonly now?: (item: Key, stay: Stay) => ItemNow;
  readonly parts: Readonly<Record<string, PartCode>>;
  readonly choices: (of: string, item: Key | null, stay: Stay) => readonly Choice[];
  readonly nameOf: (of: string, value: unknown, stay: Stay) => string;
}

export const items = point<ItemData, ItemCode>({ id: "detail.items", feature: "detail.item", name: { zh: "能打开的条目", en: "Items that open" } });
export const parts = point<PartData & { readonly on: readonly string[] | "every" }, PartCode>({ id: "detail.parts", feature: "detail.item", name: { zh: "详情里的部分", en: "Parts of the details" } });

const item = text<Key>(400, { zh: "哪一条，例如 task:it12bhwxblp5xmmv", en: "Which one, such as task:it12bhwxblp5xmmv" });
const inPlace = { item, at: maybe(text(400, { zh: "打开后停在哪里：某个部分，或其中的一条，例如 comments 或 comments/comment:7f3k", en: "Where in it: a part, or one thing in a part, such as comments or comments/comment:7f3k" })) };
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
  input: shape({ ...inPlace, among: maybe(list(item, 2 * NEIGHBOURS + 1, { zh: "它在列表里的前后各条，按列表的顺序，供上一条、下一条使用", en: "Its neighbours in the list it was opened from, in that order, for previous and next" })) }),
  output: shape({ shown: one({ dialog: { zh: "在弹窗里", en: "In the dialog" }, offered: { zh: "已提示，等本人打开", en: "Offered; the person opens it" } }) }),
  refuses: { "no-view": { zh: "没有启用能打开它的模块", en: "No module that shows it is on" } },
  example: { input: { item: "task:it12bhwxblp5xmmv", at: "subtasks" }, output: { shown: "dialog" } },
});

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

export const showing = signal<{ readonly item: Key; readonly open: boolean }>({ id: "detail.showing", feature: "detail.next", name: { zh: "正在显示的条目", en: "The item that is shown" } });

export const detailModule = contract({
  id: "detail", name: { zh: "详情", en: "Details" }, what: { zh: "不论从哪里点开，条目都在同一个弹窗里打开。", en: "Opens any item in one dialog, the same from everywhere." },
  collections: [blanks],
  operations: { dropBlank, keepBlank, openItem, openNew },
  signals: [showing],
  needs: [editorModule],
  points: [items, parts],
  skill: {
    zh: "只有在使用者想看某一条时才用 detail.open；回答里提到条目时写链接就够了。需要他自己填写时用 detail.open-new 带上已知内容，不要替他新建。",
    en: "Use detail.open only when the person wants to see an item; in an answer a link is enough. When he should fill something in himself, use detail.open-new with what you know instead of creating it.",
  },
});
