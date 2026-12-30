import { collection, contract, flag, give, list, maybe, one, operation, orNull, pages, point, shape, signal, text, whole, writes } from "../kernel/index.ts";
import type { Caller, Eye, Of, Operation, Origin, Words } from "../kernel/index.ts";

import { touching } from "./access-touches.ts";

const PLACE = 2_000;
const TEXT = 1_000_000;
export const absentNote: Words = { en: "There is no such note.", zh: "没有这篇笔记。" };

const noteAt = text(1_100, {
  en: "The note: its path in the vault, such as Projects/Delta.md, or its lasting key (file:…)",
  zh: "哪篇笔记：在仓库中的路径，如 Projects/Delta.md，或持久编号（file:…）",
});
/** The path that a name of a note stands for: without the brackets of a link, and with its ending. A lasting key stays as it is. */
export function notePath(asked: string): string {
  if (asked.startsWith("file:")) return asked;
  const path = asked.trim().replace(/^\[\[|\]\]$/g, "").replaceAll("\\", "/").replace(/^\.?\/+/, "").normalize("NFC");
  return /\.md$/i.test(path) ? path : path + ".md";
}
const place = (says: Words) => text(PLACE, says);
const version = (says: Words = { en: "Which text of the note this answer was made from; pass it on as `since`", zh: "这次回答依据的笔记版本，写入时作为 `since` 传回" }) => text(40, says);

export const noteEdit = shape({
  do: one({
    pin: { en: "Only when requested: give this block the unique ID in text, without the caret", zh: "仅按要求为这个块写入唯一 ID，text 填 ID，不带脱字符" },
    unpin: { en: "Remove only the matching block ID in text", zh: "只移除和 text 一致的块 ID" },
    replace: { en: "Put `text` in place of the whole block", zh: "用 `text` 换掉整个块" },
    remove: { en: "Take the block out", zh: "删去这个块" },
    words: { en: "Change only the words `find` inside the block into `text`; an empty `text` deletes them", zh: "只把块中的 `find` 改成 `text`；`text` 为空就是删去这些字" },
    insert: { en: "Put `text` beside the block; without `at` at the end of the note", zh: "在块旁边加入 `text`；不写 `at` 就加在笔记末尾" },
    move: { en: "Move the block beside the block `to`", zh: "把这个块移到 `to` 旁边" },
  }, { en: "What happens", zh: "做什么" }),
  at: maybe(place({ en: "The block, exactly as docmodel.get or docmodel.get-outline named it, such as /k3f9x2ab. To replace or remove a section, use section from a complete read", zh: "目标块，照抄 docmodel.get 或 docmodel.get-outline 给出的位置，如 /k3f9x2ab；替换或删除整节时，用完整读取后返回的 section" })),
  text: maybe(text(TEXT, { en: "Markdown as if the block stood alone: no `> ` of a quote around it, no indent of a list around it", zh: "按这个块单独存在来写 Markdown，不带外层引用的 `> `和外层列表的缩进" })),
  find: maybe(text(TEXT, { en: "For `words`: exact text that appears in the block once", zh: "用于 `words`：在块中恰好出现一次的原文" })),
  to: maybe(place({ en: "For `move`: the block beside which it goes", zh: "用于 `move`：移到哪个块旁边" })),
  where: maybe(one({
    before: { en: "Before the block", zh: "块之前" },
    after: { en: "After the block", zh: "块之后" },
    end: { en: "Inside, as the last part: of a section, a list, an item, a quote, a table or the note", zh: "放进去，成为最后一部分：章节、列表、列表项、引用、表格或整篇笔记" },
  }, { en: "For `insert` and `move`; `after` unless said otherwise", zh: "用于 `insert` 和 `move`；不写就是 `after`" })),
}, { en: "One change", zh: "一处修改" });
export type NoteEdit = Of<typeof noteEdit>;

const heading = shape({
  at: place({ en: "The section under this heading", zh: "这个标题下的整个章节" }),
  level: whole(1, 6, { en: "Level of the heading", zh: "标题级别" }),
  title: text(TEXT, { en: "Words of the heading", zh: "标题文字" }),
  blocks: whole(0, 1_000_000, { en: "Blocks below it, with those of its subsections", zh: "其下的块数，含下级章节" }),
  characters: whole(0, 100_000_000, { en: "Characters of the section", zh: "章节字数" }),
});

export const getOutline = operation({
  id: "docmodel.get-outline",
  feature: "docmodel.read-by-places",
  does: "read",
  agent: "may",
  uses: [pages],
  name: { en: "Read the outline of a note", zh: "读取笔记大纲" },
  what: {
    en: "Gives the headings of a note with the size of each section. Read it first when a note may be long, then read the sections you need with docmodel.get.",
    zh: "列出笔记的标题和各章节的长短。笔记可能很长时先读大纲，再用 docmodel.get 读需要的章节。",
  },
  input: shape({ file: noteAt }),
  output: shape({
    path: text(1_100, { en: "Where the note is", zh: "笔记路径" }),
    version: version(),
    characters: whole(0, 100_000_000, { en: "Characters of the whole note", zh: "整篇字数" }),
    headings: list(heading, 100_000, { en: "Headings in order", zh: "按顺序排列的标题" }),
  }),
  refuses: { "no-note": absentNote },
  example: { input: { file: "Projects/Delta.md" } },
});

const lineNumber = whole(0, 100_000_000, { en: "Line number, counting from zero", zh: "行号，从零开始" });
export const getExcerpt = operation({
  id: "docmodel.excerpt",
  feature: "docmodel.excerpt",
  does: "read",
  agent: "may",
  uses: [pages],
  name: { en: "Quote a passage of a note", zh: "摘录笔记片段" },
  what: {
    en: "Quote the whole blocks touching the requested lines. A shortened quotation closes its code and formulas. Read with docmodel.get before editing.",
    zh: "摘录指定行涉及的完整块。缩短摘录时会闭合代码和公式。要修改原文，请先用 docmodel.get 读取。",
  },
  input: shape({
    file: noteAt,
    line: lineNumber,
    endLine: maybe(lineNumber),
    budget: maybe(whole(32, 200_000, { en: "Characters in the quotation, normally 4,000", zh: "摘录字数上限，默认为 4000" })),
  }),
  output: shape({
    path: text(1_100, { en: "Where the note is", zh: "笔记路径" }),
    version: version(),
    passage: orNull(shape({
      line: lineNumber, endLine: lineNumber,
      from: whole(0, 100_000_000, { en: "Start in the editor text", zh: "在编辑器原文中的起点" }),
      to: whole(0, 100_000_000, { en: "End in the editor text, exclusive", zh: "在编辑器原文中的终点，不含该处" }),
      markdown: text(200_000, { en: "The passage without Orbit markers", zh: "去掉 Orbit 标记的摘录" }),
      cut: flag({ en: "Only part fits", zh: "只显示了部分原文" }),
    })),
  }),
  refuses: { "no-note": absentNote },
  example: { input: { file: "Projects/Delta.md", line: 2, endLine: 4 } },
});

export const getBlocks = operation({
  id: "docmodel.get",
  feature: "docmodel.read-by-places",
  does: "read",
  agent: "may",
  uses: [pages],
  name: { en: "Read blocks of a note", zh: "按块读取笔记" },
  what: {
    en: "Gives the blocks of a note or of one section, each with the place by which docmodel.patch changes it. What is open in the editor counts, also when it is not saved yet. If more is left, call again with `next` as `after`.",
    zh: "读取整篇笔记或一个章节的块，每个块都带有位置，供 docmodel.patch 修改时使用。编辑器中尚未保存的文字也算在内。没有读完时，把 `next` 作为 `after` 再次调用。",
  },
  input: shape({
    file: noteAt,
    at: maybe(place({ en: "Only this section or block; left out: the whole note", zh: "只读这个章节或块；不写就是整篇笔记" })),
    since: maybe(version({ en: "The version in which `at` was named", zh: "给出 `at` 时的版本" })),
    words: maybe(text(1_000, { en: "Only blocks in which these letters stand", zh: "只要含有这些文字的块" })),
    budget: maybe(whole(200, 200_000, { en: "Characters in one answer, 12,000 unless said otherwise", zh: "一次最多返回的字数，默认 12000" })),
    after: maybe(text(PLACE + 80, { en: "`next` of the answer before", zh: "上一次回答中的 `next`" })),
  }),
  output: shape({
    path: text(1_100, { en: "Where the note is", zh: "笔记路径" }),
    version: version(),
    section: maybe(place({ en: "Use this place for the whole section. Only given when all of it was shown.", zh: "修改整个章节时用这个位置。只在完整显示该章节时提供。" })),
    blocks: list(shape({
      at: place({ en: "The place of the block in this version", zh: "块在这个版本中的位置" }),
      kind: text(40, { en: "Kind of block, such as `paragraph`, `item`, `table`", zh: "块的类型，如 `paragraph`、`item`、`table`" }),
      text: text(TEXT, { en: "Its Markdown, as if it stood alone", zh: "块的 Markdown，按单独存在来写" }),
      cut: maybe(whole(1, 100_000_000, { en: "Characters that did not fit", zh: "没有放下的字数" })),
    }), 100_000, { en: "The blocks in order", zh: "按顺序排列的块" }),
    left: shape({
      blocks: whole(0, 1_000_000, { en: "Blocks not given yet", zh: "还没返回的块数" }),
      characters: whole(0, 100_000_000, { en: "Characters not given yet", zh: "还没返回的字数" }),
    }),
    next: orNull(text(PLACE + 80, { en: "Pass it as `after` to read on; null at the end", zh: "作为 `after` 传入以继续读取；读完时为 null" })),
  }),
  refuses: {
    "no-note": absentNote,
    stale: { en: "The note has changed since the first page of this reading.", zh: "读第一页之后笔记已有修改。" },
    unsure: { en: "The place can no longer be told apart from others.", zh: "无法确定是哪个位置。" },
    gone: { en: "The place is no longer in the note.", zh: "笔记中已没有这个位置。" },
    busy: { en: "The note cannot be read at this moment.", zh: "暂时无法读取这篇笔记。" },
  },
  example: { input: { file: "Projects/Delta.md", words: "sediment" } },
});

const receipt = one({
  meant: { en: "About to be written", zh: "即将写入" },
  pending: { en: "Written into the text, not known to be in the file", zh: "已写入正文，尚未确认存入文件" },
  saved: { en: "Known to have been in the file", zh: "已确认存入文件" },
}, { en: "How far it got", zh: "写到哪一步" });

export const notePatched = signal<{
  readonly file: string;
  readonly version: string;
  readonly ranges: readonly { readonly from: number; readonly to: number }[];
}>("docmodel.patched");

export const incompleteRead = {
  en: "only part of this block or section was shown. Read it alone with docmodel.get and a larger budget, or use words for text you have seen.",
  zh: "只显示了这个块或章节的一部分。请用 docmodel.get 单独读取并调大 budget，或用 words 只修改已读到的文字。",
};

export const inConflict = {
  en: "this note contains a merge conflict. Choose which version to keep before making other edits.",
  zh: "这篇笔记有合并冲突。请先选择要保留的版本，再做其他修改。",
};

export const idRefusals = {
  "bad-id": { en: "use 1 to 128 English letters, digits or hyphens for a block ID, without ^.", zh: "块 ID 请用 1 到 128 个英文字母、数字或连字符，不带 ^。" },
  "duplicate-id": { en: "this ID occurs more than once, already belongs to another block, or the block already has a different ID. Check the existing IDs before choosing a new one.", zh: "这个 ID 重复、已属于另一个块，或该块已有其他 ID。请先核对现有 ID 再选择。" },
  "no-id-place": { en: "the ID cannot be added or removed here without changing the Markdown. Read one complete block and check its existing ID.", zh: "在这里增删 ID 会改变 Markdown 结构。请读取单个完整块并核对已有的 ID。" },
};

export const patchNote = operation({
  id: "docmodel.patch",
  feature: "docmodel.patch",
  does: "reach",
  stays: "here",
  agent: "may",
  uses: [pages],
  name: { en: "Change blocks of a note", zh: "修改笔记中的块" },
  what: {
    en: "Changes, adds, removes or moves only the blocks that are named, all of them or none, as one step of undo. Read the note with docmodel.get first, and pass its `version` as `since` and the places it gave as `at`. If a block may be another one than was read, nothing is written, and the refusal says what stands there now and what to pass next.",
    zh: "只修改、加入、删除或移动指定的块，要么全部写入，要么都不写，撤销一次即可全部撤回。先用 docmodel.get 读笔记，把得到的 `version` 作为 `since`，把块的位置作为 `at`。无法确定目标仍是读到的那个块时不会写入，并会说明现在的内容和接下来应传入的值。",
  },
  input: shape({
    file: noteAt,
    since: maybe(version({ en: "`version` of the reading from which the places come. Only blocks with an author's ^id can do without it", zh: "给出这些位置的那次读取的 `version`；只有作者写了 ^id 的块可以不带" })),
    edits: list(noteEdit, 200, { en: "The changes; all places count from the note as it was read", zh: "各处修改，位置都以读到的笔记为准" }),
    key: maybe(text(200, { en: "A name for this piece of work, if it may be asked twice: the same call with the same key never writes twice", zh: "这次写入的名称；同一次调用用同一名称再次请求，也只写一次" })),
    dryRun: maybe(flag({ en: "Check everything and write nothing. With a `key` it also tells what became of the write that had this key", zh: "只检查，不写入。带 `key` 时还会说明使用这个 key 的那次写入结果如何" })),
  }),
  output: shape({
    path: text(1_100, { en: "Where the note is", zh: "笔记路径" }),
    version: version({ en: "The note as it is now; pass it as `since` of the next change", zh: "写入后的版本，下次修改时作为 `since`" }),
    back: list(noteEdit, 1_000, { en: "The edits that take this change back; new blocks are named here. Empty if the note was changed after an earlier write", zh: "撤回这次修改所需的 edits，新块的位置也在其中；如果先前写入之后笔记又有修改，则为空" }),
    saved: flag({ en: "Whether it got into the file; false: it stands in the open note and is saved with it", zh: "是否已写入文件；false 表示已在打开的笔记中，随笔记一起保存" }),
    already: flag({ en: "Whether it was written before this call. It was written once; somebody may have changed or undone it since", zh: "调用之前是否已经写入。只写入过一次，之后可能有人修改或撤销" }),
    wrote: maybe(version({ en: "With `already`: the version right after that write. Another one than `version` means that the note has changed since", zh: "与 `already` 一起给出：那次写入后的版本；与 `version` 不同，说明之后笔记又有修改" })),
    kept: maybe(receipt),
  }),
  says: ({ file, edits }, language, nameOf) => {
    const name = file.startsWith("file:") ? nameOf(file) : file;
    return language === "zh" ? `修改笔记“${name}”（${edits.length} 处）` : `Change "${name}" (${edits.length} ${edits.length === 1 ? "edit" : "edits"})`;
  },
  refuses: {
    invalid: { en: "An edit lacks something or says too much.", zh: "有一处修改缺少内容或写错。" },
    cut: incompleteRead,
    ...idRefusals,
    changed: { en: "The block was changed after it was read.", zh: "读取之后这个块已有修改。" },
    unsure: { en: "It is not certain which block is meant.", zh: "无法确定是哪个块。" },
    gone: { en: "The block is no longer in the note.", zh: "笔记中已没有这个块。" },
    words: { en: "The letters to change do not stand exactly once in the block.", zh: "要改的文字在块中没有恰好出现一次。" },
    overlap: { en: "Two edits touch the same text.", zh: "两处修改有重叠。" },
    spills: { en: "The change would alter blocks that were not named.", zh: "这样修改会影响没有指定的块。" },
    broken: { en: "The text would break the note.", zh: "这段文字会破坏笔记的结构。" },
    managed: { en: "Orbit keeps this part of the note by itself.", zh: "这一部分由 Orbit 自行维护。" },
    "in-conflict": inConflict,
    conflict: { en: "It cannot be told whether an earlier attempt was written.", zh: "无法确定之前那次是否已经写入。" },
    reused: { en: "The key belongs to another call.", zh: "这个请求编号已用于另一次调用。" },
    busy: { en: "The note cannot be changed at this moment.", zh: "暂时无法修改这篇笔记。" },
    private: { en: "This run has read something private, so it can only write into notes that the same person alone reads.", zh: "本次运行读取过私密内容，只能写入仅本人可见的笔记。" },
    "no-note": absentNote,
  },
  example: { input: { file: "Projects/Delta.md", since: "k3f9x2ab01", edits: [{ do: "words", at: "/7mq2c1xd", find: "120 million", text: "about 118 million" }, { do: "insert", at: "/p0s8wz4e", where: "after", text: "Checked against the survey of 2025." }] } },
});

export const rawBackLimit = 1_000_000;
const originalChanges = maybe(text(rawBackLimit, {
  en: "Original line endings for undo, omitted if the inverse exceeds 1,000,000 JSON characters.",
  zh: "撤销时使用的原始换行符；逆向修改的 JSON 超过 1,000,000 个字符时省略。",
}));

export const intents = collection({
  id: "docmodel.intents",
  feature: "docmodel.patch",
  name: { en: "Writes into notes", zh: "对笔记的写入" },
  place: "device",
  most: 300,
  key: { key: text(80, { en: "Whose key for which work", zh: "谁的哪项工作" }) },
  shownAs: "path",
  fields: {
    path: text(1_100, { en: "The note", zh: "笔记" }),
    file: maybe(text(200, { en: "Its lasting key", zh: "笔记的持久编号" })),
    request: text(40, { en: "What was asked for", zh: "请求的内容" }),
    was: text(40, { en: "Version before", zh: "写入前的版本" }),
    version: text(40, { en: "Version after", zh: "写入后的版本" }),
    back: text(5_000_000, { en: "What takes it back", zh: "撤回所需的修改" }),
    rawBack: originalChanges,
    state: receipt,
  },
});

export const keepIntent = operation({
  id: "docmodel.set-intent",
  feature: "docmodel.patch",
  does: "write",
  silent: true,
  agent: "never",
  name: { en: "Keep what is about to be written", zh: "记下即将写入的内容" },
  what: { en: "Notes on this device which text a write into a note begins from and ends in, so that it never happens twice.", zh: "在这台设备上记下一次笔记写入前后的版本，避免重复写入。" },
  input: shape({
    key: text(80, { en: "Whose key for which work", zh: "谁的哪项工作" }),
    path: text(1_100, { en: "The note", zh: "笔记" }),
    file: orNull(text(200, { en: "Its lasting key", zh: "笔记的持久编号" })),
    request: text(40, { en: "What was asked for", zh: "请求的内容" }),
    was: text(40, { en: "Version before", zh: "写入前的版本" }),
    version: text(40, { en: "Version after", zh: "写入后的版本" }),
    back: text(5_000_000, { en: "What takes it back", zh: "撤回所需的修改" }),
    rawBack: originalChanges,
    state: receipt,
  }),
  writes: [writes(intents, { create: true, fields: ["path", "file", "request", "was", "version", "back", "rawBack", "state"] })],
});

export const dropIntent = operation({
  id: "docmodel.drop-intent",
  feature: "docmodel.patch",
  does: "write",
  silent: true,
  agent: "never",
  name: { en: "Forget a write that never happened", zh: "清除没有发生的写入记录" },
  what: { en: "Takes back what was noted about a write into a note once it is certain that nothing was written.", zh: "确定没有写入笔记后，清除为这次写入留下的记录。" },
  input: shape({ key: text(80, { en: "Whose key for which work", zh: "谁的哪项工作" }) }),
  writes: [writes(intents, { delete: true })],
});

export type NoteWhy =
  | keyof typeof idRefusals | "cut" | "changed" | "unsure" | "gone" | "words" | "overlap" | "spills" | "broken" | "managed"
  | "in-conflict" | "conflict" | "reused" | "busy" | "stopped" | "no-note" | "exists" | "homeless" | "closed";
export interface NoteCandidate { readonly at: string; readonly text: string }
export interface NoteRefusal {
  readonly edit: number;
  readonly why: NoteWhy;
  /** The block that was meant, as it stands now. */
  readonly now?: NoteCandidate;
  /** Blocks that may be meant, those with the same words first. */
  readonly candidates?: readonly NoteCandidate[];
  /** The operation that may change this part. */
  readonly use?: string;
}

export type NoteWritten = Of<NonNullable<typeof patchNote["output"]>>;
export interface NoteRefused { readonly refused: readonly NoteRefusal[]; readonly version: string | null }

export interface GrowingRequest {
  /** Path of the note or its lasting key. */
  readonly file: string;
  /** The block it belongs to, as docmodel.get named it; empty for the end of the note. */
  readonly at: string;
  /** The version in which `at` was named. */
  readonly since?: string | undefined;
  /** `instead` puts the answer in place of the block, and only if nobody has changed the block meanwhile. */
  readonly where: "before" | "after" | "end" | "instead";
  /** One answer has one key and one owner: while it grows, the key is refused as `busy`. Afterwards the same request with the same text is `already` written, and any other is `reused`. */
  readonly key: string;
}
/** An answer that is shown in the note while it grows, and is no part of the note before `finish`. Once it has ended, every call does nothing. */
export interface GrowingAnswer {
  readonly text: string;
  /** `homeless`: its block is gone or can't be told apart any more; it stays visible, and `finish` is refused with the places that may be meant. `dropped` also tells that its caller may no longer know the note. */
  readonly state: "open" | "homeless" | "written" | "dropped";
  /** Takes the next piece of Markdown. It is drawn once a frame, however many pieces come. */
  push(more: string): void;
  /** Writes the whole answer in one step of undo, also if the caller ends meanwhile. After a refusal nothing is written, and `text` still has the answer. Throws `private` if its run has read something private and others read the note. */
  finish(): Promise<NoteWritten | NoteRefused>;
  /** Takes it away; the note stays as it is. */
  drop(): void;
}
export interface GrowingAnswers {
  /** `caller` is the one that a callback was given; its end drops an answer for which `finish` was not called. */
  begin(request: GrowingRequest, caller: Caller): Promise<GrowingAnswer | NoteRefused>;
}
export const growingAnswers = point<Record<never, never>, GrowingAnswers>({
  id: "docmodel.growing",
  feature: "docmodel.drafts",
  name: { en: "Answers that grow in a note", zh: "在笔记中逐步显示的回答" },
  eager: true,
});

/** A note as it reads at this moment, with what is typed and not saved yet. Line ends are LF, and every offset counts in `text`. */
export interface NoteText {
  readonly raw?: string;
  readonly path: string;
  readonly version: string;
  readonly text: string;
  /** The headings in order; `from` to `to` is the whole section. */
  readonly headings: readonly { readonly level: number; readonly title: string; readonly from: number; readonly to: number }[];
}
export interface NoteChange { readonly from: number; readonly to: number; readonly insert: string }
/** For what a module writes: its own operation that is running, what it was asked for, and the caller that it got. */
export interface ManagedWork<Input = unknown> {
  readonly operation: Operation<Input, unknown, unknown>;
  readonly input: Input;
  readonly turn: Caller;
}
export type ManagedReceipt = NoteWritten & { readonly rawBack?: readonly NoteChange[] | undefined };
export interface ManagedWrite {
  readonly dryRun?: boolean;
  readonly rawBack?: ManagedReceipt["rawBack"];
  /** Path of the note or its lasting key. */
  readonly file: string;
  /** As in docmodel.patch: written once under one key. The same key with another operation, input or note is refused as `reused`. A call that writes several times needs a key for each. */
  readonly key?: string | undefined;
  /** `none` for upkeep that a person hasn't asked for: it is no step of his undo. */
  readonly undo: "own step" | "none";
  /** Works the changes out from the note of the moment, at once and without waiting. It may run again if the note changes before it is written. None: the note stays as it is. What it throws ends the call. */
  make(now: NoteText): readonly NoteChange[];
  /** Recheck dependencies outside the edited note, including at the last synchronous check before the file change. Throw to cancel. */
  confirm?(): void;
}
export interface ManagedCreate {
  readonly raw?: string;
  /** Path in the vault, with `.md`. Missing folders are made. */
  readonly path: string;
  readonly key?: string | undefined;
  readonly text: string;
}
/**
 * Notes for one module, which works out by itself what to write. Each call is refused with a Refusal, as docmodel.patch is.
 * The caller has to be alive, may read the note, and may call the operation: this is asked before a text is handed out and again when it is written.
 * A run that has read something private writes only into notes that the same person alone reads, and is refused with `private` otherwise.
 * Within the module's own regions that is enough. What it changes outside them is asked for as the same edits of docmodel.patch, and refused if they can't say it.
 * Regions of other modules can be neither changed nor made.
 */
export interface ManagedNotes {
  read(request: { readonly file: string; readonly snapshot?: boolean }, turn: Caller): Promise<NoteText>;
  write<Input>(request: ManagedWrite, work: ManagedWork<Input>): Promise<ManagedReceipt>;
  /** Refused with `exists` if a note stands there by now. The whole text is asked for as an `insert` of docmodel.patch. `back` is empty: nothing here deletes a note. */
  create<Input>(request: ManagedCreate, work: ManagedWork<Input>): Promise<NoteWritten>;
}
/** A module gives a function and gets its notes through it. With `needs: [docmodelModule]` in its contract they come soon after its start. They are its own: they end with it, and only its regions are open in them. */
export const managedNotes = point<Record<never, never>, (notes: ManagedNotes) => void>({
  id: "docmodel.managed",
  feature: "docmodel.managed-regions",
  name: { en: "Modules that write into notes", zh: "可写入笔记的模块" },
  eager: true,
});

export interface NoteRegion { readonly from: number; readonly to: number }
/** Parts of a note that a module writes by itself. Whoever else would touch them is told which operation to use. `sealed`: nobody else may make one either, because it says what only this module may say. */
export const noteRegions = point<{ readonly use: string; readonly sealed?: true }, (text: string) => Iterable<NoteRegion>>({
  id: "docmodel.region",
  feature: "docmodel.managed-regions",
  name: { en: "Part of a note that a module keeps", zh: "由模块维护的笔记区域" },
  eager: true,
});

/** What a note is at this moment, as something to compare with `===`: every edit, seen in an editor or in the file, gives another. Answers at once. */
export interface NoteMoments {
  /** Another value as soon as the note is another one. */
  of(path: string): unknown;
  /** The whole text as this caller may read it, with what isn't saved yet. */
  readonly read: ManagedNotes["read"];
  readAs(request: { readonly file: string }, eye: Eye): Promise<Pick<NoteText, "path" | "version" | "text">>;
}
export const noteMoments = point<Record<never, never>, NoteMoments>({
  id: "docmodel.moments", feature: "docmodel.read-by-places", name: { zh: "笔记此刻的状态", en: "What a note is at this moment" },
});

export interface BlockAt { readonly index: number; readonly kind: string; readonly from: number; readonly to: number }
export type BlockChange =
  | { readonly is: "added"; readonly now: BlockAt }
  | { readonly is: "removed"; readonly was: BlockAt }
  | { readonly is: "changed" | "moved"; readonly was: BlockAt; readonly now: BlockAt; readonly moved: boolean };
export interface BlocksChanged {
  readonly path: string;
  readonly origin: Origin;
  readonly saved: boolean;
  readonly changes: readonly BlockChange[];
}
export const blocksChanged = signal<BlocksChanged>({
  id: "docmodel.blocks-changed", feature: "docmodel.told-once",
  name: { en: "Blocks changed in a note", zh: "笔记中的块已变化" },
});

export const docmodelModule = contract({
  id: "docmodel",
  fixed: true,
  guards: "shared",
  name: { en: "Document model", zh: "文档模型" },
  what: { en: "Reads notes as blocks and is the only one that writes into them, exactly where it was meant.", zh: "按块读取笔记，并作为唯一的写入途径，只改指定的位置。" },
  collections: [intents],
  signals: [blocksChanged],
  operations: { dropIntent, getExcerpt, getBlocks, getOutline, patchNote, keepIntent },
  points: [growingAnswers, managedNotes, noteMoments, noteRegions],
  gives: [
    give(growingAnswers, { id: "docmodel.growing", feature: "docmodel.drafts", data: {} }),
    give(noteMoments, { id: "docmodel.moment", feature: "docmodel.read-by-places", data: {} }),
    touching(patchNote, ({ file, edits }) => {
      const puts = edits?.flatMap(edit => edit.do === "insert" ? [edit.text ?? ""] : []);
      return [{ does: "edit", path: notePath(file), ...(puts?.length && puts.length === edits.length && { puts }) }];
    }),
  ],
  skill: {
    en: "To change a note: docmodel.get-outline if it is long, docmodel.get for the part you need, then docmodel.patch with `since` = the version you read and `at` = the places you were given. Copy places, never make them up. Prefer `words` for a small change. If it is refused, nothing was written: the refusal gives the fresh version, place and text, so decide again with these and call once more. Never retype a whole note to change a part of it.",
    zh: "修改笔记时：笔记较长先用 docmodel.get-outline，再用 docmodel.get 读需要的部分，然后调用 docmodel.patch，`since` 填读到的 version，`at` 照抄得到的位置，不要自己编造。小幅修改优先用 `words`。被拒绝表示什么都没有写入，提示中会给出最新的版本、位置和文字，据此重新判断后再调用一次。不要为了改一处而重写整篇笔记。",
  },
});
