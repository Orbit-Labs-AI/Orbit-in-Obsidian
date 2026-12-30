import { act, detailModule, parts as detailParts, tabs, type Act, type Line, type Mark, type Said, type Step } from "./detail.ts";
import { docmodelModule, managedNotes } from "./docmodel.ts";
import { noteMarks } from "./editor.ts";
import { exportNotes } from "./export.ts";
import { lintRules } from "./lint.ts";
import { command, contract, dialog, flag, give, list, maybe, one, operation, orNull, point, shape, text, whole } from "../kernel/index.ts";
import type { Key, Name, Of, Stay, Stop, Words } from "../kernel/index.ts";

export { act };
export type { Act, Line, Mark, Said, Step };

export interface LinkedKind {
  readonly kind: string;
  readonly name: Name;
  readonly icon: string;
  readonly opens: (item: Key) => Act;
}
export type LinkedNow =
  | {
      readonly is: "here";
      readonly title: string;
      readonly state?: { readonly words: Name; readonly mark: Mark };
      readonly says?: Line;
      readonly steps: readonly Step[];
      readonly next?: string;
    }
  | { readonly is: "deleted"; readonly title: string }
  | { readonly is: "on-its-way" | "unknown" };
export interface LinkedCode {
  watch(item: Key, stay: Stay, show: (now: LinkedNow) => void): Stop;
}
export const linkedKinds = point<LinkedKind, LinkedCode>({
  id: "embed.kinds", feature: "embed.link", name: { zh: "能写进笔记的条目", en: "Items that a note can name" }, eager: true,
});

export const forms = {
  link: { zh: "句子里的链接：现在的标题和状态", en: "A link in the sentence, with its present title and state" },
  card: { zh: "单独一行的卡片：再加一句说明和下一步", en: "A card on a line of its own, with one sentence and the next step" },
  block: { zh: "实时块：可以直接投票、勾选", en: "A live block in which you can vote or check items" },
} as const satisfies Record<string, Words>;
export type LinkForm = keyof typeof forms;

const item = text<Key>(400, { zh: "哪一条，例如 task:it12bhwxblp5xmmv", en: "Which one, such as task:it12bhwxblp5xmmv" });
const file = text(1_100, { zh: "哪篇笔记：在仓库中的路径或持久编号（file:…）", en: "The note: its path in the vault or its lasting key (file:…)" });
const since = text(40, { zh: "读到的笔记版本", en: "The version of the note that was read" });
const place = text(2_000, { zh: "条目所在的块，照抄 embed.list 或 docmodel.get 的结果", en: "The block in which the item stands, as embed.list or docmodel.get gave it" });
const form = one(forms, { zh: "显示成什么样", en: "How it stands there" });
const noNote = { zh: "没有这篇笔记。", en: "There is no such note." };
const known = {
  item,
  title: text(1_000, { zh: "现在的标题；看不到时为空", en: "Its present title; empty if it can't be seen" }),
  state: orNull(text(200, { zh: "现在的状态", en: "Its present state" })),
  says: orNull(text(2_000, { zh: "一句话说明，例如负责人和截止日期", en: "One sentence, such as who has it and when it is due" })),
  is: one({ here: { zh: "在", en: "There" }, deleted: { zh: "已删除", en: "Deleted" }, "on-its-way": { zh: "还没有同步到这台设备", en: "Not on this device yet" }, unknown: { zh: "找不到，或无权查看", en: "Not found, or not open to this reader" } }),
};

export const listItems = operation({
  id: "embed.list", feature: "embed.read", does: "read", agent: "may",
  name: { zh: "列出笔记里的条目", en: "List the items in a note" },
  what: { zh: "列出一篇笔记里提到的任务、决策、讨论等条目，连同它们现在的标题和状态，不必逐个再查。", en: "Lists the tasks, decisions, threads and other items that a note names, each with its present title and state, so that none has to be looked up by itself." },
  input: shape({ file, at: maybe(place) }),
  output: shape({
    since,
    items: list(shape({
      ...known, at: place, as: form,
      words: text(1_000, { zh: "笔记里写的字", en: "The text shown in the note" }),
      old: flag({ zh: "笔记里写的不是现在的标题", en: "The words in the note are no longer its title" }),
    }), 500),
    left: whole(0, 1_000_000, { zh: "没有列出的条数", en: "How many aren't listed" }),
  }),
  refuses: { "no-note": noNote },
  example: { input: { file: "Projects/Delta.md" } },
});

export const getLink = operation({
  id: "embed.get", feature: "embed.read", does: "read", agent: "may",
  name: { zh: "取条目的写法", en: "Get what to write for an item" },
  what: { zh: "给出把一个条目写进笔记的 Markdown。没有 Orbit 的读者看到的是标题。", en: "Gives the Markdown that puts an item into a note. A reader without Orbit sees its title." },
  input: shape({ item, as: maybe(form) }),
  output: shape({ ...known, markdown: text(8_192, { zh: "照抄进笔记；卡片和实时块要单独成行", en: "Copy it into the note; a card and a live block need a line of their own" }) }),
  refuses: { "no-block": { zh: "这种条目没有实时块。", en: "This kind of item has no live block." } },
  example: { input: { item: "task:it12bhwxblp5xmmv", as: "card" } },
});

export const updateLink = operation({
  id: "embed.update", feature: "embed.form", does: "reach", stays: "here", agent: "may",
  name: { zh: "改变条目的显示", en: "Change how an item stands in a note" },
  what: { zh: "把笔记里的一个条目换成链接、卡片或实时块，其他文字不动，撤销一次即可撤回。", en: "Turns an item in a note into a link, a card or a live block. Nothing else in the note changes, and one undo reverts it." },
  input: shape({ file, since: maybe(since), at: place, item, as: form }),
  output: shape({ since, at: place }),
  says: ({ item: which, as }, language, nameOf) => language === "zh"
    ? `把“${nameOf(which)}”显示为${{ link: "链接", card: "卡片", block: "实时块" }[as]}`
    : `Show "${nameOf(which)}" as a ${{ link: "link", card: "card", block: "live block" }[as]}`,
  refuses: {
    "no-note": noNote,
    "no-block": { zh: "这种条目没有实时块。", en: "This kind of item has no live block." },
    "not-alone": { zh: "它在句子、标题或表格里，只能是链接。", en: "It stands in a sentence, a heading or a table, where it can only be a link." },
    moved: { zh: "这个条目已不在原处，未作任何修改。", en: "The item no longer stands there. Nothing was changed." },
  },
  example: { input: { file: "Projects/Delta.md", at: "/k3f9x2ab", item: "task:it12bhwxblp5xmmv", as: "card" } },
});

export const updateTitles = operation({
  id: "embed.update-titles", feature: "embed.titles", does: "reach", stays: "here", agent: "may",
  name: { zh: "更新条目的标题", en: "Bring the titles of items up to date" },
  what: { zh: "条目改名以后，把笔记里写的旧标题换成现在的标题，供没有 Orbit 的读者阅读。自己写的说法不动。", en: "After items were renamed, puts their present titles in place of the old ones in a note, for readers without Orbit. Words of your own stay." },
  input: shape({ file }),
  output: shape({ changed: whole(0, 10_000, { zh: "改了几处", en: "How many were changed" }) }),
  says: ({ file: note }, language, nameOf) => {
    const name = note.startsWith("file:") ? nameOf(note) : note;
    return language === "zh" ? `更新“${name}”里条目的标题` : `Bring the titles of items in "${name}" up to date`;
  },
  refuses: { "no-note": noNote },
  example: { input: { file: "Projects/Delta.md" } },
});

export const listPlaces = operation({
  id: "embed.list-places", feature: "embed.places", does: "read", agent: "may",
  name: { zh: "条目出现在哪些笔记里", en: "List the notes that name an item" },
  what: { zh: "列出哪些笔记提到了一个条目，连同那一行文字。归档或删除前先看一眼。", en: "Lists the notes that name an item, each with its line. Look here before an item is archived or deleted." },
  input: shape({ item }),
  output: shape({
    places: list(shape({ file, path: text(1_100, { zh: "笔记路径", en: "Where the note is" }), at: place, line: text(2_000, { zh: "那一行的文字", en: "The words of that line" }) }), 500),
    left: whole(0, 1_000_000, { zh: "没有列出的条数", en: "How many aren't listed" }),
  }),
  example: { input: { item: "decision:d2m9qa1x7k3p" } },
});

export const openPicker = operation({
  id: "embed.open-picker", feature: "embed.insert", does: "read", agent: "may", opens: "page",
  name: { zh: "插入任务、决策或讨论…", en: "Insert a task, decision or thread…" },
  what: { zh: "在光标处选一个条目，写成链接。", en: "Chooses an item at the cursor and writes it as a link." },
  input: shape({ path: maybe(text(1_100, { zh: "哪篇笔记", en: "Which note" })) }),
  refuses: {
    "no-cursor": { zh: "请先在可编辑的笔记里点出光标位置。", en: "Place the cursor in an open editable note first." },
    "no-item": { zh: "这个条目现在不能插入这篇笔记。", en: "This item cannot be inserted into this note." },
  },
});
export const openHere = operation({
  id: "embed.open-here", feature: "embed.act", does: "read", agent: "may", opens: "page",
  name: { zh: "打开光标处的条目", en: "Open the item at the cursor" },
  what: { zh: "不用鼠标，打开光标所在的任务、决策或讨论。", en: "Opens the task, decision or thread at the cursor without a mouse." },
  input: shape({ path: maybe(text(1_100, { zh: "哪篇笔记", en: "Which note" })) }),
  refuses: { "no-item": { zh: "光标处没有条目。", en: "There is no item at the cursor." } },
});
export type ItemInNote = Of<typeof listItems.output>["items"][number];

export const embedRules = [
  {
    id: "embed.stale-title",
    level: "hint" as const,
    name: { zh: "过时的条目标题", en: "Outdated item titles" },
    why: { zh: "条目改名后，更新笔记里写的旧标题，便于不带 Orbit 阅读。", en: "Updates old item titles in a note after the item was renamed, for readers without Orbit." },
  },
] as const;

export const pickerDialog = dialog({
  id: "embed.picker",
  feature: "embed.insert",
  name: { zh: "插入条目", en: "Insert an item" },
  icon: "list-plus",
  size: "small",
  input: openPicker.input,
});

export const paper = give(exportNotes, { id: "embed.paper", feature: "embed.paper", data: null });

export const embedModule = contract({
  id: "embed",
  name: { zh: "嵌入条目", en: "Embedded items" },
  what: { zh: "让任务、决策和讨论直接出现在正文里，标题和状态随时更新。", en: "Lets tasks, decisions, and threads appear directly in a note, with their title and state kept up to date." },
  needs: [detailModule, docmodelModule],
  operations: { getLink, listItems, listPlaces, openHere, openPicker, updateLink, updateTitles },
  points: [linkedKinds],
  gives: [
    give(noteMarks, { id: "embed.marks", feature: "embed.link", data: { order: 70 } }),
    give(managedNotes, { id: "embed.notes", feature: "embed.read", data: {} }),
    command(openHere, { needs: "note", icon: "square-arrow-out-up-right" }),
    command(openPicker, { needs: "note", icon: "list-plus" }),
    paper,
    pickerDialog,
    give(lintRules, { id: "embed.rules", feature: "embed.titles", data: { rules: embedRules } }),
    give(detailParts, {
      id: "embed.where",
      feature: "embed.places",
      data: {
        on: "every",
        name: { zh: "提到它的笔记", en: "Notes that name it" },
        place: "folded",
        order: 240,
        tab: tabs.relations,
        as: "own",
      },
    }),
  ],
  skill: {
    zh: "笔记里提到任务、决策或讨论时，用 embed.get 取它的 Markdown 照抄进去，不要自己抄标题和状态，它们会过时。读到一篇有很多条目的笔记时，用 embed.list 一次看完它们现在的状态。",
    en: "When a note names a task, a decision or a thread, take its Markdown from embed.get and copy it in; never type its title and state yourself, since they grow old. For a note with many items, embed.list tells the present state of all of them at once.",
  },
});
