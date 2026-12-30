import {
  collection, command, contract, either, files, flag, give, json, key, list, maybe, one, operation, orNull, point, setting, shape, text, view, way, whole, writes,
} from "../kernel/index.ts";
import type { Eye, Key, Of, Press, Stop, Words } from "../kernel/index.ts";
import { docmodelModule, noteEdit } from "./docmodel.ts";
import { noteMarks } from "./editor.ts";
import { noteLinks } from "./lifecycle.ts";

export const findingLevels = {
  hint: { zh: "内容都在，改一改更好读", en: "Nothing is lost; it would read better otherwise" },
  wrong: { zh: "有内容丢失、找不到或没有显示", en: "Something is lost, leads nowhere or isn't shown" },
} as const satisfies Readonly<Record<string, Words>>;
export type FindingLevel = keyof typeof findingLevels;

export interface NoteRule {
  readonly id: string;
  readonly level: FindingLevel;
  readonly name: Words;
  /** Why it matters, for the list of rules. */
  readonly why: Words;
}
/** What every rule gets. `parse(text)` of `src/shared/markdown/parser.ts` is its tree, and all rules that look at this text share it. */
export interface CheckedNote {
  /** Null for text that stands in no note yet. */
  readonly path: string | null;
  readonly text: string;
  readonly task?: Key<"task">;
}
/** One way to mend a finding: changes of this text that are one step of undo, or something else that a press does. */
export type NoteRepair = { readonly says: Words } & (
  | { readonly changes: readonly { readonly from: number; readonly to: number; readonly insert: string }[] }
  | { readonly press: Press }
);
export interface NoteFinding {
  readonly rule: string;
  /** The letters that are meant, counted in `text`. They are marked, and a press on the finding leads there. */
  readonly from: number;
  readonly to: number;
  /** What is wrong, in one sentence that names the thing. What to do about it stands in `repairs`. */
  readonly says: Words;
  /** Only where it differs from the level of the rule. */
  readonly level?: FindingLevel;
  /** The best first. None where only the author can know what belongs here. */
  readonly repairs?: readonly NoteRepair[];
}
export interface NoteRulesCode {
  /** Looks at one note and changes nothing. It may wait for records or other notes; `eye` sees what whoever asked may see, a person or an agent, and its signal ends once nobody waits for the answer. */
  check(note: CheckedNote, eye: Eye): readonly NoteFinding[] | Promise<readonly NoteFinding[]>;
  /** Tells when earlier answers may no longer hold: for these notes, or with null for all. Those that are open are looked at again. */
  changed?(tell: (paths: readonly string[] | null) => void): Stop;
}
/** One module gives all its rules at once, so that it reads its records once for each note. */
export const lintRules = point<{ readonly rules: readonly NoteRule[] }, NoteRulesCode>({
  id: "lint.rule", feature: "lint.rules", name: { zh: "笔记检查的规则", en: "Rules of the note checks" },
});

/** The rules that every note has. Others come from the modules that know their part: references, interactive blocks, mentions, properties. */
export const noteRules = [
  { id: "lint.conflict", level: "wrong", name: { zh: "合并冲突的标记", en: "Merge conflict markers" }, why: { zh: "两个版本叠在同一处。选定之前，Orbit 不读取这篇笔记里的任务，也不写入。", en: "Two versions overlap in one place. Until one is chosen, Orbit reads no tasks from this note and writes nothing to it." } },
  { id: "lint.dead-embed", level: "wrong", name: { zh: "无法显示的图片和嵌入", en: "Pictures and embeds that show nothing" }, why: { zh: "找不到文件、小标题或块，读者只看到空框。", en: "The file, heading or block can't be found, so readers see an empty frame." } },
  { id: "lint.dead-link", level: "wrong", name: { zh: "无法打开的链接", en: "Links that lead nowhere" }, why: { zh: "它们指向的文件、小标题、块或网址不存在。", en: "The file, heading, block or address they name isn't there." } },
  { id: "lint.duplicate-id", level: "wrong", name: { zh: "重复的块 ID", en: "Block IDs used twice" }, why: { zh: "链接只会打开第一处，到不了第二处。", en: "Links open the first place; the second can't be reached." } },
  { id: "lint.heading-skip", level: "hint", name: { zh: "跳级的小标题", en: "Skipped heading levels" }, why: { zh: "大纲和目录里会缺一层，读屏软件也会读错结构。", en: "The outline misses a level, and screen readers announce the wrong structure." } },
  { id: "lint.no-note", level: "hint", name: { zh: "指向尚未新建的笔记", en: "Links to notes that don't exist yet" }, why: { zh: "点开链接会新建一篇笔记；也可能是名称写错了。", en: "Opening this link creates a new note, or the note name may be misspelled." } },
  { id: "lint.open-end", level: "wrong", name: { zh: "没有结束的代码、公式或注释", en: "Code, formulas and comments that never end" }, why: { zh: "后面的正文会跟着变成代码或公式，或者不再显示。", en: "The text behind them turns into code or a formula, or disappears." } },
  { id: "lint.picture-words", level: "hint", name: { zh: "没有文字说明的图片", en: "Pictures without words" }, why: { zh: "读屏软件、搜索和导出的 Markdown 都要靠文字说明图片。", en: "Screen readers, search and exported Markdown need words for a picture." } },
  { id: "lint.table-cells", level: "wrong", name: { zh: "单元格数量不对的表格", en: "Tables with missing or extra cells" }, why: { zh: "比表头多出的单元格不会显示。", en: "Cells beyond those of the head aren't shown." } },
] as const satisfies readonly NoteRule[];

const notePath = text(1_100, { zh: "笔记在仓库中的路径", en: "Path of the note in the vault" });
const position = (says: Words) => whole(0, 100_000_000, says);
const only = maybe(list(text(80), 200, { zh: "只看这些规则，如 lint.dead-link；不写就是所有启用的规则", en: "Only these rules, such as lint.dead-link; left out, all that are switched on" }));
const noNote = { zh: "没有这篇笔记。", en: "There is no such note." };

export const noteFinding = shape({
  rule: text(80, { zh: "哪条规则", en: "Which rule" }),
  level: one(findingLevels, { zh: "有多要紧", en: "How much it matters" }),
  says: text(1_000, { zh: "哪里不对", en: "What is wrong" }),
  line: whole(1, 10_000_000, { zh: "在笔记的第几行，从 1 数起", en: "In which line of the note, from 1" }),
  words: text(500, { zh: "有问题的原文，过长时只有开头", en: "The words that are meant; if they are long, their beginning" }),
  from: position({ zh: "原文从第几个字符开始", en: "Where these words begin, in characters" }),
  to: position({ zh: "原文到第几个字符结束", en: "Where they end" }),
  at: maybe(text(2_000, { zh: "所在的块，可交给 docmodel.get 和 docmodel.patch", en: "The block they appear in, for docmodel.get and docmodel.patch" })),
  aside: maybe(flag({ zh: "本人已设为不再提示；不要修改", en: "The person doesn't want to be told of it; leave it as it is" })),
  repairs: maybe(list(shape({
    says: text(500, { zh: "这样改会怎样", en: "What this repair does" }),
    edits: maybe(list(noteEdit, 200, { zh: "照原样交给 docmodel.patch，since 填这次的 version", en: "Hand them to docmodel.patch as they are, with `version` as `since`" })),
    call: maybe(shape({
      operation: text(100, { zh: "要调用的操作", en: "The operation to call" }),
      input: json(20_000, { zh: "它的输入", en: "Its input" }),
    }, { zh: "不改这篇笔记，而是调用一个操作", en: "Calls an operation instead of changing this note" })),
  }), 10, { zh: "可选的改法，最合适的在前；没有就要由作者决定", en: "Ways to mend it, the best first; none where the author has to decide" })),
}, { zh: "一处问题", en: "One finding" });
export type FoundInNote = Of<typeof noteFinding>;

export const checkNotes = operation({
  id: "lint.check", feature: "lint.check", does: "read", agent: "may", uses: [files, noteLinks],
  name: { zh: "检查笔记", en: "Check notes" },
  what: {
    zh: "找出笔记里损坏的地方：无法打开的链接、重复的块 ID、没有结束的代码、缺单元格的表格、写错的交互块等，并给出改法。只读取，不修改。写完或改完一篇笔记后用它检查一次；检查文件夹时只列出问题，改法要再按笔记检查一次。",
    en: "Finds what is broken in notes, such as links that lead nowhere, block IDs used twice, code that never ends, tables that lack cells and mistakes in interactive blocks, and gives the repairs. It reads and changes nothing. Run it once after writing or changing a note. For a folder it lists the findings alone; check a note by itself to get its repairs.",
  },
  input: either(
    shape({ file: text(1_100, { zh: "哪篇笔记：在仓库中的路径或持久编号（file:…）", en: "The note: its path in the vault or its lasting key (file:…)" }), rules: only }),
    shape({
      folder: text(1_000, { zh: "这个文件夹里的全部笔记；空白是整个仓库", en: "All notes of this folder; empty is the whole vault" }),
      after: maybe(text(1_100, { zh: "上一次回答中的 next", en: "`next` of the answer before" })),
      rules: only,
    }),
    shape({ text: text(1_000_000, { zh: "笔记、评论或任务中的 Markdown", en: "Markdown from a note, comment or task" }), task: maybe(key("task", { zh: "使用这条任务中已选定的名字", en: "Use the names chosen in this task" })), from: maybe(notePath, { zh: "按放在这篇笔记里来查找链接", en: "Follow its links as if it stood in this note" }), rules: only }),
  ),
  output: shape({
    notes: list(shape({
      path: orNull(notePath, { zh: "哪篇笔记；检查的是一段文字时为 null", en: "Which note; null for a text of its own" }),
      version: maybe(text(40, { zh: "检查的是笔记的哪个版本，修改时作为 since 传回", en: "Which text of the note was checked; pass it on as `since`" })),
      findings: list(noteFinding, 5_000, { zh: "按在笔记中的顺序", en: "In the order of the note" }),
    }), 10_000, { zh: "有问题的笔记", en: "The notes in which something was found" }),
    looked: whole(0, 10_000_000, { zh: "这次检查了多少篇", en: "How many notes were checked" }),
    left: whole(0, 10_000_000, { zh: "还有多少篇没有检查", en: "How many are left" }),
    unread: list(notePath, 10_000, { zh: "暂时无法读取的笔记", en: "Notes that couldn't be read just now" }),
    next: orNull(text(1_100, { zh: "作为 after 传入以继续；全部检查完时为 null", en: "Pass it as `after` to go on; null at the end" })),
  }),
  refuses: { "no-folder": { zh: "没有这个文件夹。", en: "There is no such folder." }, "no-note": noNote },
  example: { input: { file: "Projects/Delta.md" } },
});

export const openChecks = operation({
  id: "lint.open", feature: "lint.list", does: "read", agent: "may",
  name: { zh: "打开笔记检查", en: "Open the note checks" },
  what: { zh: "打开问题列表，看一篇笔记、一个文件夹或整个仓库里有什么损坏的地方。不修改任何内容。", en: "Opens the list of what is broken in a note, a folder or the whole vault. It changes nothing." },
  input: shape({ path: maybe(text(1_100, { zh: "一篇笔记或一个文件夹；空白是整个仓库，不写就是当前笔记", en: "A note or a folder; empty is the whole vault, left out the note that is open" })) }),
  output: shape({ shown: one({ here: { zh: "已显示", en: "Shown" }, offered: { zh: "已提示，等本人打开", en: "Offered; the person opens it" } }) }),
  refuses: { "no-note": noNote },
  example: { input: { path: "Projects/Delta.md" } },
});

export const setAside = collection({
  id: "lint.aside", feature: "lint.set-aside", name: { zh: "不再提示的问题", en: "Findings that aren't shown" }, place: "device", most: 2_000,
  key: { key: text(40, { zh: "规则和原文的摘要", en: "Digest of the rule and the words" }) }, shownAs: "words",
  fields: {
    rule: text(80, { zh: "哪条规则", en: "Which rule" }),
    words: text(500, { zh: "有问题的原文", en: "The words that are meant" }),
    aside: flag({ zh: "现在是否不提示", en: "Whether it is kept quiet now" }),
  },
});
export const putAside = operation({
  id: "lint.set-aside", feature: "lint.set-aside", does: "write", silent: true, agent: "never",
  name: { zh: "不再提示这处问题", en: "Stop showing this finding" },
  what: { zh: "在这台设备上不再提示同一处原文，或重新提示。笔记不变。", en: "Stops telling about these words on this device, or tells again. The note stays as it is." },
  input: shape({
    rule: text(80, { zh: "哪条规则", en: "Which rule" }), words: text(500, { zh: "有问题的原文", en: "The words that are meant" }),
    aside: flag({ zh: "true 是不再提示，false 是重新提示", en: "True keeps it quiet, false shows it again" }),
  }),
  writes: [writes(setAside, { create: true, fields: ["rule", "words", "aside"] })],
});

export const markInNotes = setting({
  id: "lint.mark-in-notes", feature: "lint.in-text", agent: "may", type: flag(), normal: true, for: "person", level: "main", at: "writing/everyday", order: 60,
  name: { zh: "笔记中的问题标记", en: "Mark problems in notes" },
  what: { zh: "在编辑器中为无法打开的链接、未结束的代码块等问题加下划线；一般性建议只显示在检查列表中。", en: "Underlines broken links, unclosed code blocks and similar problems in the note; mere suggestions appear only in the list." },
  says: {
    on: { zh: "编辑笔记时，Orbit {在原处标出问题}。", en: "While you edit a note, Orbit {marks problems where they stand}." },
    off: { zh: "编辑笔记时，Orbit {不标出问题}。", en: "While you edit a note, Orbit {marks no problems}." },
  },
  words: [
    { zh: "检查 断开的链接 死链 下划线 语法 错误", en: "check lint broken links underline errors markdown" },
    { zh: "笔记里有链接打不开 代码后面的正文全变成代码", en: "links in my note do not work everything turned into code" },
  ],
});
/** Chosen in the list itself, where every rule stands with its name, so it has no place on a settings page. */
export const quietRules = setting({
  id: "lint.quiet-rules", feature: "lint.rules", agent: "may", type: list(text(80), 200), normal: [], for: "person", level: "advanced",
  name: { zh: "不检查的规则", en: "Rules that are switched off" },
  what: { zh: "笔记检查跳过这些规则。合并冲突总会检查。", en: "The note checks pass over these rules. Merge conflicts are always looked for." },
});

const icon = "clipboard-check";
export const findingsView = view({ id: "lint.findings", feature: "lint.list", name: { zh: "笔记检查", en: "Note checks" }, icon, place: "side", input: openChecks.input });

export const lintModule = contract({
  id: "lint",
  name: { zh: "笔记检查", en: "Note checks" },
  what: { zh: "列出笔记中的问题，并按你的要求修复。", en: "Lists what is broken in a note and repairs it when you ask." },
  needs: [docmodelModule],
  collections: [setAside],
  operations: { checkNotes, openChecks, putAside },
  settings: [markInNotes, quietRules],
  points: [lintRules],
  gives: [
    findingsView,
    give(noteMarks, { id: "lint.marks", feature: "lint.in-text", data: { order: 90 } }),
    way("menu", openChecks, { id: "lint.open-file", at: "file", only: ["note", "folder"], group: "open", icon, name: { zh: "检查有没有问题", en: "Check for problems" }, menuGroup: 1, menuOrder: 30 }),
    command(openChecks, { id: "lint.open-note", input: {}, icon, needs: "note", name: { zh: "检查这篇笔记", en: "Check this note" } }),
    command(openChecks, { id: "lint.open-vault", input: { path: "" }, icon, name: { zh: "检查整个仓库", en: "Check the whole vault" } }),
    give(lintRules, { id: "lint.rules", feature: "lint.rules", data: { rules: noteRules } }),
  ],
  skill: {
    zh: "写完或改完一篇笔记后，用 lint.check 检查一次。把合适的 edits 原样交给 docmodel.patch，since 填得到的 version，一次改一处；没有改法的问题说给本人听，不要猜。hint 只在本人要求时才改，aside 的不要动。",
    en: "After writing or changing a note, run lint.check once. Hand the fitting `edits` to docmodel.patch as they are, with the `version` you got as `since`, one finding at a time. Tell the person about findings without a repair instead of guessing. Mend a hint only if the person asked for it, and leave alone what is set aside.",
  },
});
