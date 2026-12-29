import { followers } from "./compose-follow.ts";
import { docmodelModule, managedNotes } from "./docmodel.ts";
import { documentModule } from "./document.ts";
import { startsWithOrbit } from "./config.ts";
import { noteLinks } from "./lifecycle.ts";
import {
  collection, command, contract, dialog, event, files, flag, give, key, list, maybe, moment, one, operation, setting, shape, text, way, whole, writes,
} from "../kernel/index.ts";
import type { Key, Of, Words } from "../kernel/index.ts";

export const limits = { blocks: 500, notes: 100, parts: 200, steps: 400 } as const;
export type WorkKey = Key<"work">;
export type MoveKey = Key<"move">;

const file = (says: Words) => text(1_100, says);
const place = (says: Words) => text(2_000, says);
const since = (says: Words) => text(40, says);
const from = {
  file: file({ zh: "从哪篇笔记：在仓库中的路径或持久编号（file:…）", en: "The note they come from: its path in the vault or its lasting key (file:…)" }),
  since: maybe(since({ zh: "读这些块时笔记的版本，照抄 docmodel.get 的 version", en: "The `version` returned by docmodel.get when these blocks were read" })),
  blocks: list(place({ zh: "块的位置，照抄 docmodel.get；一个小标题带上它下面的整个章节", en: "Place of a block, as docmodel.get gave it; the place of a section takes all of it" }), limits.blocks, { zh: "哪些块，按原来的顺序放在一起", en: "Which blocks; they keep their order" }),
};
const target = {
  to: file({ zh: "到哪篇笔记", en: "The note they go to" }),
  at: maybe(place({ zh: "放在这篇笔记的哪个块旁边；不写就在末尾", en: "The block beside which they go; without it the end of the note" })),
  where: maybe(one({ before: { zh: "块之前", en: "Before the block" }, after: { zh: "块之后", en: "After the block" }, end: { zh: "放进这个章节或列表，成为最后一部分", en: "Into this section or list, as its last part" } })),
  toSince: maybe(since({ zh: "读 at 时那篇笔记的版本", en: "The version of that note in which `at` was read" })),
};
export const leaves = {
  nothing: { zh: "什么也不留", en: "Nothing" },
  link: { zh: "一个链接", en: "A link" },
  live: { zh: "原文照样显示", en: "The text itself, shown from the other note" },
} as const satisfies Record<string, Words>;
export type Leave = keyof typeof leaves;
const leave = maybe(one(leaves, { zh: "原处留下什么；不写就按设置。别处有改不了的链接时总会留下一个链接", en: "What stays in the old place; without it as in the settings. Where a link elsewhere can't be changed, a link always stays" }));
const folder = maybe(text(1_000, { zh: "新笔记放在哪个文件夹；不写就和原笔记在一起", en: "The folder of the new notes; without it beside the old one" }));

const count = (says: Words) => whole(0, 100_000, says);
export const along = shape({
  footnotes: count({ zh: "一起带走的脚注", en: "Footnotes that went along" }),
  links: count({ zh: "改到新位置的链接", en: "Links that lead to the new place now" }),
  comments: count({ zh: "一起过去的讨论", en: "Threads that went along" }),
  tasks: count({ zh: "一起过去的任务", en: "Tasks that went along" }),
}, { zh: "什么跟着一起走了", en: "What went along" });
export type Along = Of<typeof along>;
const work = key("work", { zh: "这一次整理的编号，用来撤回", en: "The key of this piece of work, to take it back" });
const done = {
  work, along,
  stayed: list(text(500), 50, { zh: "什么没有跟着走，为什么", en: "What stayed behind, and why" }),
  twice: flag({ zh: "原笔记同时被别人改过，这些块现在两边都有", en: "Somebody changed the old note meanwhile, so the blocks stand in both notes" }),
};
const noNote = { zh: "没有这篇笔记。", en: "There is no such note." };
const refuses = {
  "no-note": noNote,
  busy: { zh: "请等这次移动结束。", en: "Wait for the current move to finish." },
  overlap: { zh: "所选内容有重叠。", en: "Some of the selected blocks overlap." },
  empty: { zh: "请选择要移动的块。", en: "Choose blocks to move." },
  changed: { zh: "这些块刚被改过，什么也没有动。", en: "These blocks have just been changed. Nothing was moved." },
  unsure: { zh: "分不清是哪个块，什么也没有动。", en: "It isn't certain which block is meant. Nothing was moved." },
  gone: { zh: "这些块已经不在笔记里，什么也没有动。", en: "The blocks are no longer in the note. Nothing was moved." },
  managed: { zh: "其中有 Orbit 自己维护的内容，请在它自己的页面里移动。", en: "Orbit keeps part of this by itself. Move it on its own page." },
  same: { zh: "它们已经在那里了。", en: "They stand there already." },
  private: { zh: "这次运行读过私密内容，不能写进别人能看到的笔记。", en: "This run has read something private and can't write it into a note that others read." },
} as const satisfies Record<string, Words>;
const nameIn = (nameOf: (key: string) => string, note: string) => note.startsWith("file:") ? nameOf(note) : note.replace(/^.*\//, "").replace(/\.md$/, "");

export const moveBlocks = operation({
  id: "compose.move", feature: "compose.move", does: "reach", resumes: true, agent: "may", uses: [files, noteLinks],
  name: { zh: "把块移到另一篇笔记", en: "Move blocks to another note" },
  what: { zh: "把一篇笔记里的块移到另一篇。脚注、链接、讨论和任务跟着走，每篇笔记撤销一次即可撤回。先写进新笔记，再从原笔记删去，所以中途断开也不会丢字。", en: "Moves blocks from one note to another. Their footnotes, links, threads and tasks go along, and one undo in each note takes it back. They are written into the new note before they leave the old one, so nothing is lost if it breaks off." },
  input: shape({ ...from, ...target, leave }),
  output: shape(done),
  says: ({ file: old, blocks, to }, language, nameOf) => language === "zh"
    ? `把 ${blocks.length} 个块从“${nameIn(nameOf, old)}”移到“${nameIn(nameOf, to)}”`
    : `Move ${blocks.length} ${blocks.length === 1 ? "block" : "blocks"} from "${nameIn(nameOf, old)}" to "${nameIn(nameOf, to)}"`,
  refuses,
  example: { input: { file: "Projects/Delta.md", since: "k3f9x2ab01", blocks: ["/7mq2c1xd"], to: "Projects/Estuary.md" } },
});

const made = list(shape({ path: file({ zh: "新笔记的路径", en: "Where the new note is" }), title: text(500) }), limits.parts, { zh: "新建的笔记", en: "The notes that were made" });
export const takeOut = operation({
  id: "compose.take-out", feature: "compose.take-out", does: "reach", resumes: true, agent: "may", uses: [files, noteLinks],
  name: { zh: "把块变成新笔记", en: "Make a new note of blocks" },
  what: { zh: "把一篇笔记里的块取出来，成为一篇新笔记，并按设置在原处留下链接。", en: "Takes blocks out of a note into a new one and leaves a link in their place, or what the settings say." },
  input: shape({ ...from, title: maybe(text(500, { zh: "新笔记的标题；不写就用第一个小标题或开头几个字", en: "Title of the new note; without it its first heading or its first words" })), folder, leave }),
  output: shape({ ...done, made }),
  says: ({ file: old, title }, language, nameOf) => language === "zh"
    ? `从“${nameIn(nameOf, old)}”取出${title ? `“${title}”` : "几个块"}，成为新笔记`
    : `Make a new note${title ? ` "${title}"` : ""} of blocks from "${nameIn(nameOf, old)}"`,
  refuses,
  example: { input: { file: "Projects/Delta.md", since: "k3f9x2ab01", blocks: ["/7mq2c1xd"], title: "Sediment cores" } },
});

export const splitNote = operation({
  id: "compose.split", feature: "compose.split", does: "reach", resumes: true, agent: "may", uses: [files, noteLinks],
  name: { zh: "拆分笔记", en: "Split a note" },
  what: { zh: "按小标题把一篇笔记拆成几篇，原笔记留下开头和指向各篇的链接。", en: "Makes a note of each section of one level. The old note keeps its beginning and a link to each of them." },
  input: shape({
    file: from.file, since: from.since,
    level: maybe(whole(1, 6, { zh: "按第几级小标题拆；不写就用出现两次以上的最高一级", en: "The level of heading at which it is split; without it the highest that stands there more than once" })),
    only: maybe(list(place({ zh: "只拆出这些章节", en: "Only these sections" }), limits.parts)),
    folder, leave,
  }),
  output: shape({ ...done, made }),
  says: ({ file: old }, language, nameOf) => language === "zh" ? `拆分“${nameIn(nameOf, old)}”` : `Split "${nameIn(nameOf, old)}"`,
  refuses: { ...refuses, "no-headings": { zh: "这篇笔记没有可以拆分的小标题。", en: "This note has no headings to split at." } },
  example: { input: { file: "Projects/Delta.md", level: 2 } },
});

export const joinNotes = operation({
  id: "compose.join", feature: "compose.join", does: "reach", resumes: true, agent: "may", uses: [files, noteLinks],
  name: { zh: "合并笔记", en: "Join notes" },
  what: { zh: "把几篇笔记依次接成一篇，指向它们的链接改到新位置，被并入的笔记进回收站，可以撤回。", en: "Puts notes one after the other into one. Links to them lead to the new place, and the notes that were joined go to the trash, from where they can be taken back." },
  input: shape({
    files: list(file({ zh: "一篇笔记", en: "One note" }), limits.notes, { zh: "哪些笔记，按合并后的顺序", en: "Which notes, in the order in which they are to stand" }),
    into: maybe(file({ zh: "并入哪一篇；不写就是第一篇", en: "The note that takes the others; without it the first" })),
    headings: maybe(flag({ zh: "每篇的标题是否成为一个小标题；不写就是", en: "Whether the title of each note becomes a heading; it does unless said otherwise" })),
    keep: maybe(flag({ zh: "是否留下被并入的笔记", en: "Whether the joined notes stay as they are" })),
  }),
  output: shape({ ...done, path: file({ zh: "合并后的笔记", en: "The joined note" }) }),
  says: ({ files, into }, language, nameOf) => language === "zh"
    ? `把 ${files.length} 篇笔记合并到“${nameIn(nameOf, into ?? files[0] ?? "")}”`
    : `Join ${files.length} notes into "${nameIn(nameOf, into ?? files[0] ?? "")}"`,
  refuses: {
    ...refuses, few: { zh: "至少要两篇笔记。", en: "It takes two notes at least." },
    broken: { zh: "有一篇笔记的格式无法原样恢复。请修正后再合并，或保留原笔记。", en: "A source note cannot be restored in its current form. Fix its formatting or keep the originals." },
  },
  example: { input: { files: ["Projects/Delta.md", "Projects/Estuary.md"] } },
});

export const showElsewhere = operation({
  id: "compose.show", feature: "compose.show", does: "reach", resumes: true, agent: "may", uses: [files, noteLinks],
  name: { zh: "在另一篇笔记里显示这个块", en: "Show a block in another note" },
  what: { zh: "让一个块也出现在另一篇笔记里：live 随原文更新，copy 是现在的文字，注明出处和日期。", en: "Lets a block stand in another note too: `live` follows the original, `copy` is its present text with its source and day." },
  input: shape({
    file: from.file, since: from.since, block: place({ zh: "哪个块", en: "Which block" }), ...target,
    as: maybe(one({ live: { zh: "随原文更新", en: "Follows the original" }, copy: { zh: "现在的文字，注明出处", en: "Its present text, with its source" } })),
  }),
  output: shape({ work, since: since({ zh: "写入后的版本", en: "The version after it was written" }) }),
  says: ({ file: old, to }, language, nameOf) => language === "zh"
    ? `在“${nameIn(nameOf, to)}”里显示“${nameIn(nameOf, old)}”的一个块`
    : `Show a block of "${nameIn(nameOf, old)}" in "${nameIn(nameOf, to)}"`,
  refuses,
  example: { input: { file: "Projects/Delta.md", since: "k3f9x2ab01", block: "/7mq2c1xd", to: "Projects/Estuary.md" } },
});

export const editThrough = operation({
  id: "compose.edit-through", feature: "compose.edit-through", does: "reach", resumes: true, agent: "may", uses: [files, noteLinks],
  name: { zh: "在引用处修改原文", en: "Edit the original at an embed" },
  what: { zh: "修改独占一段的实时引用所指的原文，保留块编号。副本不能这样修改。", en: "Changes the one original of a standalone live embed, keeping its block ID. Copies cannot be edited this way." },
  input: shape({ file: from.file, at: place({ zh: "引用的位置", en: "Place of the embed" }), since: since({ zh: "引用所在笔记的版本", en: "Version of the note containing the embed" }), sourceSince: from.since, text: text(200_000, { zh: "新的原文，不含块编号", en: "Replacement Markdown without the block ID" }) }),
  output: showElsewhere.output,
  says: ({ file }, language, nameOf) => language === "zh" ? `修改“${nameIn(nameOf, file)}”中引用的原文` : `Edit the original embedded in “${nameIn(nameOf, file)}”`,
  refuses,
  example: { input: { file: "Report.md", at: "/7mq2c1xd", since: "k3f9x2ab01", text: "High water." } },
});

export const undoWork = operation({
  id: "compose.undo", feature: "compose.undo", does: "reach", resumes: true, agent: "may", uses: [files, noteLinks],
  name: { zh: "撤回整理", en: "Take a piece of work back" },
  what: { zh: "把移动、拆分或合并整个撤回：内容、讨论、任务和链接都回到原处。之后有人改过的部分留着，并说明是哪些。", en: "Takes a move, a split or a join back as a whole: the text, threads, tasks and links go back to where they were. What somebody has changed since stays, and is named." },
  input: shape({ work }),
  output: shape({ stayed: done.stayed }),
  says: ({ work: which }, language, nameOf) => language === "zh" ? `撤回：${nameOf(which)}` : `Take back: ${nameOf(which)}`,
  refuses: { "no-work": { zh: "这台设备上没有这一次的记录。", en: "This device knows nothing of this piece of work." } },
});

const states = one({
  begun: { zh: "正在进行", en: "Under way" },
  undoing: { zh: "正在撤回", en: "Being taken back" },
  twice: { zh: "两边都有", en: "Stands in both notes" },
  done: { zh: "已完成", en: "Done" },
  undone: { zh: "已撤回", en: "Taken back" },
  stopped: { zh: "没有动过任何笔记", en: "No note was touched" },
});
const acts = one({ edit: { zh: "修改原文", en: "Edit original" }, move: { zh: "移动", en: "Move" }, "take-out": { zh: "取出", en: "Take out" }, split: { zh: "拆分", en: "Split" }, join: { zh: "合并", en: "Join" }, show: { zh: "引用", en: "Show elsewhere" } });
/** Each step is one write into one note under a key of its own. It is kept before it runs, so that after a crash one knows what may have happened. */
const change = shape({ from: whole(0, 50_000_000), to: whole(0, 50_000_000), insert: text(5_000_000) });
const changes = list(change, 5_000);
export const workStep = shape({
  does: one({ write: { zh: "写入", en: "Write" }, make: { zh: "新建", en: "Make" }, trash: { zh: "进回收站", en: "To the trash" } }),
  path: file({ zh: "笔记路径", en: "Where the note is" }),
  file: maybe(text(200, { zh: "笔记的持久编号", en: "Its lasting key" })),
  key: text(200, { zh: "这一次写入的名称", en: "The key of this write" }),
  before: text(40), after: text(40), edits: changes, back: changes, rawBack: maybe(list(change, 50_000)),
  text: maybe(text(5_000_000, { zh: "新笔记的全文，或进回收站的笔记原来的全文", en: "The whole text of a new note, or of one that goes to the trash" })),
  is: one({ reverted: { zh: "已撤回", en: "Taken back" }, meant: { zh: "还没有写", en: "Not written yet" }, done: { zh: "已写入", en: "Written" }, refused: { zh: "没有写入", en: "Refused" } }),
});
export type WorkStep = Of<typeof workStep>;
/** What this device has under way or has done. The words of the notes stay on this device. */
const position = whole(0, 50_000_000);
const pair = shape({ was: text(400), is: text(400), start: maybe(position), end: maybe(position), now: maybe(position), until: maybe(position) });
const pairs = list(pair, limits.blocks);
const route = shape({ source: position, target: position, version: text(80), blocks: pairs });
export type Route = Of<typeof route>;
export const works = collection({
  id: "compose.device", feature: "compose.recover", name: { zh: "笔记整理", en: "Work on notes" }, place: "device", most: 200, shownAs: "title",
  key: { work: key("work") },
  fields: {
    does: acts, title: text(500, { zh: "一句话说明", en: "What it is, in one sentence" }),
    state: states, steps: list(workStep, limits.steps), routes: maybe(list(route, limits.parts)), release: maybe(position), at: maybe(moment({ zh: "开始的时间", en: "When it began" })),
    version: text(80), selection: from.blocks, leave: one(leaves), pairs, along, stayed: done.stayed,
    tracked: maybe(list(shape({ move: key("move"), kind: one(["tasks", "comments"]), prior: text(1_000_000) }), limits.steps)),
    agent: flag(), receipt: text(40), shared: flag(), asked: text(1_200_000), anchors: list(text(2_000), limits.blocks),
  },
});
export type Work = Of<typeof keepWork.input>;
export const keepWork = operation({
  id: "compose.set-work", feature: "compose.recover", does: "write", silent: true, agent: "never",
  name: { zh: "记下整理的进度", en: "Keep how far a piece of work is" },
  what: { zh: "由模块自己在写每篇笔记前后记下进度，断开后接着做完或说明现状。", en: "By the module itself, before and after each note is written, so that it can go on after a crash or say how things stand." },
  input: shape({ work, ...works.fields }),
  refuses: { "not-prepared": { zh: "只能记录正在进行的整理。", en: "Only work in progress can be recorded." } },
  writes: [writes(works, { create: true, fields: ["state", "steps", "pairs", "along", "stayed", "agent", "tracked"] })],
});


/** Where blocks went, for everything that hangs on them: comments and tasks follow it on each device, and so does a link to the block. It holds places and no words. */
export const moves = collection({
  id: "compose.moves", feature: "compose.follow", name: { zh: "移动过的块", en: "Blocks that moved" },
  key: { move: key("move") },
  fields: {
    from: maybe(key("file", { zh: "原来的笔记", en: "The old note" })), to: maybe(key("file", { zh: "现在的笔记", en: "The note where they are" })),
    version: text(80), blocks: pairs, back: maybe(flag({ zh: "已经撤回", en: "It was taken back" })),
  },
  quiet: ["back"],
});
export const tellMoved = operation({
  id: "compose.tell-moved", feature: "compose.follow", does: "write", agent: "may",
  name: { zh: "说明块移到了哪里", en: "Tell where blocks went" },
  what: { zh: "由模块自己在两篇笔记都写好之后调用，让讨论、任务和链接跟过去。", en: "By the module itself once both notes are written, so that threads, tasks and links follow." },
  input: shape({ move: key("move"), from: key("file", { zh: "原来的笔记", en: "The old note" }), to: key("file", { zh: "现在的笔记", en: "The note where they are" }), version: moves.fields.version, blocks: moves.fields.blocks, back: moves.fields.back }),
  writes: [writes(moves, { create: true, fields: ["back"] })],
  refuses: { "not-prepared": { zh: "只有两篇笔记中的改动都已核实才能记录移动。", en: "A move can be recorded only once the changes in both notes are verified." } },
  says: ({ from: old, to, back }, language, nameOf) => {
    const [a, b] = back ? [to, old] : [old, to];
    return language === "zh" ? `块从“${nameOf(a)}”移到“${nameOf(b)}”` : `Blocks went from "${nameOf(a)}" to "${nameOf(b)}"`;
  },
});
export const moved = event({ id: "compose.moved", feature: "compose.follow", name: { zh: "块移到了另一篇笔记", en: "Blocks went to another note" }, of: moves, is: "created" });
export const movedBack = event({ id: "compose.moved-back", feature: "compose.follow", name: { zh: "移动已撤回", en: "A move was taken back" }, of: moves, is: "changed", fields: ["back"], to: { back: [true] } });

export const resumeWork = operation({
  id: "compose.recover", feature: "compose.recover", does: "reach", resumes: true, agent: "may", uses: [files, noteLinks],
  name: { zh: "检查中断的整理", en: "Check interrupted work" },
  what: { zh: "由 Orbit 在启动时检查两篇笔记，只有原文没有变化时才继续。", en: "Orbit checks both notes at startup and continues only if the original is unchanged." },
  input: shape({ work }), says: (_, language) => language === "zh" ? "检查中断的整理" : "Check interrupted work",
});

export const listWorks = operation({
  id: "compose.list", feature: "compose.recover", does: "read", agent: "may",
  name: { zh: "列出最近的整理", en: "List recent work on notes" },
  what: { zh: "列出这台设备上最近的移动、拆分与合并，以及哪些没有做完。", en: "Lists what was moved, split and joined on this device lately, and what isn't finished." },
  input: shape({ open: maybe(flag({ zh: "只看没有做完的", en: "Only what isn't finished" })) }),
  output: shape({ works: list(shape({ work, does: acts, title: works.fields.title, state: states, paths: list(file({ zh: "涉及的笔记", en: "The notes that it touched" }), limits.steps) }), 200) }),
  example: { input: { open: true } },
});

export const leaveSetting = setting({
  id: "compose.leave", feature: "compose.take-out", agent: "may", for: "person", level: "advanced", at: "general/window", order: 40, normal: "link",
  type: one(leaves),
  name: { zh: "取出内容后，原处留下", en: "After taking text out, leave" }, short: { zh: "原处留下", en: "Left in place" },
  what: { zh: "把内容变成新笔记或移走以后，原来的地方留下什么。", en: "What stays in the old place when text becomes a note of its own." },
  words: [
    { zh: "拆分 提取 移动 链接 嵌入 笔记重组", en: "split extract move link embed note composer" },
    { zh: "取出一段后原来的地方空了", en: "nothing is left where I took a passage out" },
  ],
  says: {
    nothing: { zh: "取出内容后，原处{什么也不留}。", en: "After text is taken out, {nothing} stays in its place." },
    link: { zh: "取出内容后，原处留下{一个链接}。", en: "After text is taken out, {a link} stays in its place." },
    live: { zh: "取出内容后，原处{照样显示原文}。", en: "After text is taken out, {the text itself} is still shown in its place." },
  },
});

const openAs = one({ move: { zh: "移到另一篇笔记", en: "Move to another note" }, split: { zh: "拆分笔记", en: "Split the note" }, join: { zh: "合并笔记", en: "Join notes" }, show: { zh: "在另一篇笔记里显示", en: "Show in another note" } });
export const openCompose = operation({
  id: "compose.open", feature: "compose.choose", does: "read", agent: "may",
  name: { zh: "整理笔记", en: "Rearrange notes" },
  what: { zh: "打开选择：移到哪里、拆成哪几篇，或合并哪几篇。", en: "Opens the choice: where to move, what to split, or what to join." },
  input: shape({ as: openAs, path: maybe(text(1_100, { zh: "哪篇笔记", en: "Which note" })), paths: maybe(list(text(1_100), limits.notes, { zh: "哪些笔记", en: "Which notes" })) }),
});
const icon = { move: "corner-up-right", split: "scissors", join: "combine", show: "copy-plus" } as const;
export const composeDialog = dialog({ id: "compose.window", feature: "compose.choose", name: { zh: "整理笔记", en: "Rearrange notes" }, icon: "scissors", size: "medium", input: openCompose.input });

const splitName = { zh: "按小标题拆分…", en: "Split at headings…" }, joinName = { zh: "合并笔记…", en: "Join notes…" };
export const composeModule = contract({
  id: "compose",
  name: { zh: "块复用", en: "Block reuse" },
  what: { zh: "在笔记之间移动、拆分、合并和复用内容，脚注、链接、讨论和任务跟着走。", en: "Moves, splits, joins and reuses text across notes; footnotes, links, threads and tasks go along." },
  needs: [docmodelModule, documentModule],
  points: [followers],
  follows: {
    followMove: { event: moved, runs: "once", feature: "compose.follow" },
    followUndo: { event: movedBack, runs: "once", feature: "compose.follow" },
  },
  collections: [works, moves], settings: [leaveSetting], events: [moved, movedBack],
  operations: { editThrough, joinNotes, listWorks, moveBlocks, openCompose, resumeWork, keepWork, showElsewhere, splitNote, takeOut, tellMoved, undoWork },
  gives: [
    way("menu", openCompose, { id: "compose.join-files", at: "files", only: ["note"], group: "change", icon: icon.join, input: { as: "join" }, name: joinName }),
    command(openCompose, { id: "compose.join-notes", input: { as: "join" }, name: joinName, needs: "note", icon: icon.join }),
    command(openCompose, { id: "compose.move-blocks", input: { as: "move" }, name: { zh: "把所选内容移到另一篇笔记…", en: "Move the selection to another note…" }, needs: "note", icon: icon.move }),
    way("menu", openCompose, { id: "compose.move-here", at: "editor", group: "change", icon: icon.move, input: { as: "move" }, name: { zh: "移到另一篇笔记…", en: "Move to another note…" } }),
    give(managedNotes, { id: "compose.notes", feature: "compose.move", data: {} }),
    give(startsWithOrbit, { id: "compose.recover", feature: "compose.recover", data: null }),
    way("menu", openCompose, { id: "compose.show-here", at: "editor", group: "copy", icon: icon.show, input: { as: "show" }, name: { zh: "在另一篇笔记里显示…", en: "Show in another note…" } }),
    way("menu", openCompose, { id: "compose.split-file", at: "file", only: ["note"], group: "change", icon: icon.split, input: { as: "split" }, name: splitName }),
    command(openCompose, { id: "compose.split-note", input: { as: "split" }, name: splitName, needs: "note", icon: icon.split }),
    composeDialog,
  ],
  skill: {
    zh: "要把内容从一篇笔记搬到另一篇时，用 compose.move、compose.take-out、compose.split 或 compose.join，不要自己复制再删除：那样脚注、链接、讨论和任务会留在原处。做完把 along 和 stayed 用一句话告诉使用者；需要撤回时用 compose.undo。",
    en: "To bring text from one note to another use compose.move, compose.take-out, compose.split or compose.join. Never copy and delete by hand: footnotes, links, threads and tasks would stay behind. Tell the person in one sentence what `along` and `stayed` say; compose.undo takes it back.",
  },
});
