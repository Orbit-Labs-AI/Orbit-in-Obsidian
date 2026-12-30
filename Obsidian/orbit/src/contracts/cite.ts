import { touching } from "./access-touches.ts";
import { docmodelModule, managedNotes, noteEdit } from "./docmodel.ts";
import { noteMarks, triggers } from "./editor.ts";
import { registeredFiles } from "./document.ts";
import { exportNotes } from "./export.ts";
import { lintRules } from "./lint.ts";
import { clipboard, net, web } from "./services.ts";
import {
  collection, command, contract, day, dialog, either, event, files, flag, give, json, key, list, maybe, moment, named, one, operation, orNull, patch, setting,
  settingsPart, shape, text, view, whole, writes,
} from "../kernel/index.ts";
import type { Of, Words } from "../kernel/index.ts";

export const citeLimits = { label: 80, title: 2_000, names: 500, words: 300, link: 2_000, abstract: 20_000, more: 80, atOnce: 100, entry: 8_000, inNote: 5_000 } as const;
const limits = citeLimits;

export const referenceKinds = {
  article: { zh: "期刊文章", en: "Journal article" },
  preprint: { zh: "预印本", en: "Preprint" },
  paper: { zh: "会议论文", en: "Conference paper" },
  book: { zh: "图书", en: "Book" },
  chapter: { zh: "图书中的一章", en: "Book chapter" },
  thesis: { zh: "学位论文", en: "Thesis" },
  report: { zh: "报告", en: "Report" },
  standard: { zh: "标准", en: "Standard" },
  patent: { zh: "专利", en: "Patent" },
  page: { zh: "网页", en: "Web page" },
  news: { zh: "新闻", en: "News" },
  dataset: { zh: "数据集", en: "Dataset" },
  software: { zh: "软件", en: "Software" },
  media: { zh: "音频或视频", en: "Audio or video" },
  other: { zh: "其他", en: "Other" },
} as const satisfies Record<string, Words>;
export type ReferenceKind = keyof typeof referenceKinds;

export const citeStyles = {
  plain: { zh: "Orbit 简明", en: "Orbit plain" },
  gbt: { zh: "GB/T 7714—2025 顺序编码制", en: "GB/T 7714—2025, numbered" },
  apa: { zh: "APA 第 7 版", en: "APA, 7th edition" },
  ieee: { zh: "IEEE", en: "IEEE" },
} as const satisfies Record<string, Words>;
export type CiteStyle = keyof typeof citeStyles;

const short = (says: Words) => maybe(text(limits.words, says));
const reference = (says: Words = { zh: "哪一条文献", en: "Which reference" }) => key("reference", says);
const author = shape({
  family: short({ zh: "姓", en: "Family name" }),
  given: short({ zh: "名", en: "Given names" }),
  whole: short({ zh: "机构名称，或不分姓和名的写法", en: "An organization, or a name that isn't divided" }),
}, { zh: "一位作者", en: "One author" });
export type Author = Of<typeof author>;

export const referenceFacts = {
  kind: one(referenceKinds, { zh: "文献类型", en: "Kind of reference" }),
  title: text(limits.title, { zh: "标题", en: "Title" }),
  authors: list(author, limits.names, { zh: "作者，按原来的顺序", en: "Authors in their order" }),
  issued: maybe(text(10, { zh: "出版日期：2025、2025-08 或 2025-08-05", en: "When it appeared: 2025, 2025-08 or 2025-08-05" })),
  container: maybe(text(limits.title, { zh: "所在的期刊、图书、会议或网站", en: "The journal, book, conference or site it belongs to" })),
  editors: maybe(list(author, limits.names, { zh: "编者", en: "Editors" })),
  publisher: short({ zh: "出版者", en: "Publisher" }),
  place: short({ zh: "出版地", en: "Place" }),
  volume: short({ zh: "卷", en: "Volume" }),
  issue: short({ zh: "期", en: "Issue" }),
  pages: short({ zh: "页码", en: "Pages" }),
  edition: short({ zh: "版次", en: "Edition" }),
  version: short({ zh: "版本，如预印本的第五版", en: "Version, such as v5 of a preprint" }),
  doi: short({ zh: "DOI", en: "DOI" }),
  arxiv: short({ zh: "arXiv 编号", en: "arXiv number" }),
  pmid: short({ zh: "PubMed 编号", en: "PubMed number" }),
  isbn: short({ zh: "ISBN", en: "ISBN" }),
  url: maybe(text(limits.link, { zh: "网址", en: "Address on the web" })),
  language: short({ zh: "文献的语言代码", en: "Its language, such as zh or en" }),
  seen: maybe(day({ zh: "访问日期", en: "The day on which it was read on the web" })),
  abstract: maybe(text(limits.abstract, { zh: "摘要", en: "Abstract" })),
  more: maybe(named(text(5_000), limits.more, text(60), { zh: "其他 CSL 字段，按原名保留", en: "Other CSL variables under their own names" })),
} as const;
export const factNames = [
  "kind", "title", "authors", "issued", "container", "editors", "publisher", "place", "volume", "issue", "pages", "edition", "version",
  "doi", "arxiv", "pmid", "isbn", "url", "language", "seen", "abstract", "more",
] as const satisfies readonly (keyof typeof referenceFacts)[];
const facts = shape(referenceFacts);
export type ReferenceFacts = Of<typeof facts>;

const labelText = text(limits.label, { zh: "正文 [^…] 里的写法，小写英文、数字和连字符", en: "What stands between [^ and ] in a note: small letters, digits and hyphens" });
const origins = {
  register: { zh: "登记机构", en: "A register" },
  page: { zh: "网页自己的说明", en: "What the page says about itself" },
  zotero: { zh: "Zotero", en: "Zotero" },
  file: { zh: "仓库里的文献文件", en: "A reference file in the vault" },
  person: { zh: "手工填写", en: "Typed in" },
} as const satisfies Record<string, Words>;
export type Origin = keyof typeof origins;
const origin = one(origins, { zh: "这些信息从哪里来", en: "Where these facts come from" });
const notices = {
  retracted: { zh: "已撤稿", en: "Retracted" },
  doubted: { zh: "期刊表示关注", en: "Expression of concern" },
  corrected: { zh: "有更正", en: "Corrected" },
} as const satisfies Record<string, Words>;
const register = short({ zh: "哪家登记机构或哪个文件", en: "Which register or file" });

export const references = collection({
  id: "cite.references", feature: "cite.library", name: { zh: "文献", en: "References" }, key: { key: key("reference") }, shownAs: "title",
  fields: {
    ...referenceFacts,
    label: labelText,
    also: maybe(list(labelText, 50, { zh: "以前或合并前的写法，仍然认得", en: "Earlier labels and those of merged references; they are still understood" })),
    origin, register,
    confirmed: maybe(moment({ zh: "登记机构最近一次证实的时间；没有就是待核实", en: "When a register last confirmed it; without it the reference isn't confirmed" })),
    notice: maybe(one(notices, { zh: "登记机构的提示", en: "What the register warns of" })),
    noticeLink: maybe(text(limits.link, { zh: "提示的出处", en: "Where the warning stands" })),
    published: short({ zh: "预印本正式发表后的 DOI", en: "DOI of the published version of a preprint" }),
    unreachable: maybe(day({ zh: "从哪天起网址打不开", en: "Since when its address no longer answers" })),
    into: maybe(reference({ zh: "已并入哪一条", en: "The reference it was merged into" })),
    zotero: short({ zh: "在 Zotero 里的位置", en: "Its place in Zotero" }),
    files: maybe(list(key("file"), 20, { zh: "仓库里的原文，如 PDF", en: "The work itself in the vault, such as a PDF" })),

    made: maybe(list(text(40), 400, { zh: "Orbit 为它写过的条目的长度和指纹", en: "Length and fingerprint of each entry that Orbit made for it" })),
  },
  quiet: ["confirmed", "made", "notice", "noticeLink", "origin", "published", "register", "unreachable", "zotero"],
});

export const states = {
  confirmed: { zh: "已核实", en: "Confirmed" },
  unconfirmed: { zh: "待核实", en: "Not confirmed" },
  ...notices,
  unreachable: { zh: "网址打不开", en: "Address doesn't answer" },
} as const;
const state = one(states, { zh: "核实到什么程度", en: "How far it is confirmed" });
const noteAt = text(1_100, { zh: "哪篇笔记：在仓库中的路径或持久编号（file:…）", en: "The note: its path in the vault or its lasting key (file:…)" });
const version = (says: Words = { zh: "读到的笔记版本", en: "The version of the note that was read" }) => text(40, says);
const style = one(citeStyles, { zh: "引用样式", en: "Style of the entries" });
const back = list(noteEdit, 1_000, { zh: "撤回所需的修改，交给 docmodel.patch", en: "What takes it back, for docmodel.patch" });
const saved = flag({ zh: "是否已存入文件；false 表示随打开的笔记一起保存", en: "Whether it is in the file; false: it is saved with the open note" });
const noReference = { zh: "没有这条文献。", en: "There is no such reference." };
const noNote = { zh: "没有这篇笔记。", en: "There is no such note." };
const moved = { zh: "笔记在读取之后有修改，什么也没有写。", en: "The note has changed since it was read. Nothing was written." };
const busy = { zh: "暂时无法修改这篇笔记。", en: "The note can't be changed at this moment." };
const many = (count: number, zh: string, en: string, language: keyof Words) => language === "zh" ? `${count} ${zh}` : `${count} ${en}${count === 1 ? "" : "s"}`;

const footnote = text(5_000, { zh: "笔记里的哪个脚注：[^…] 里的写法；行内脚注写它的全文", en: "Which footnote of the note: what stands in [^…], or the whole words of an inline one" });
const row = shape({
  reference: reference(), label: labelText, kind: referenceFacts.kind, title: referenceFacts.title,
  authors: text(limits.words, { zh: "作者的简短写法", en: "Its authors in short" }), issued: referenceFacts.issued, container: referenceFacts.container,
  state, cited: whole(0, 1_000_000, { zh: "有几篇笔记引用", en: "How many notes cite it" }),
});
export type ReferenceRow = Of<typeof row>;
export const listReferences = operation({
  id: "cite.list-references", feature: "cite.library", does: "read", agent: "may",
  name: { zh: "查找文献", en: "Search the references" },
  what: { zh: "在已收录的文献里按标题、作者、年份或引用写法查找，也可以只看待核实、没有笔记引用或疑似重复的。", en: "Searches the references that are kept by title, author, year or label, or lists those that aren't confirmed, cited nowhere or kept twice." },
  input: shape({
    words: maybe(text(limits.words, { zh: "要找的文字，支持拼音", en: "Words to look for" })),
    only: maybe(one({
      unconfirmed: { zh: "待核实", en: "Not confirmed" }, warned: { zh: "有撤稿、关注或更正", en: "Retracted, doubted or corrected" },
      uncited: { zh: "没有笔记引用", en: "Cited in no note" }, double: { zh: "疑似同一文献", en: "Perhaps the same work twice" },
    }, { zh: "只看哪一类", en: "Only these" })),
    kind: maybe(referenceFacts.kind),
    after: maybe(text(200, { zh: "上一次回答中的 next", en: "`next` of the answer before" })),
    limit: maybe(whole(1, 200, { zh: "最多几条，默认 50", en: "How many at most, 50 unless said otherwise" })),
  }),
  output: shape({ references: list(row, 200), all: whole(0, 1_000_000, { zh: "一共几条", en: "How many there are" }), next: orNull(text(200)) }),
  example: { input: { words: "whales 2024" } },
});

export const getReference = operation({
  id: "cite.get-reference", feature: "cite.library", does: "read", agent: "may",
  name: { zh: "读取一条文献", en: "Read a reference" },
  what: { zh: "给出一条文献的全部信息、排好的条目、核实情况，以及哪些笔记引用了它。", en: "Gives all that is known about a reference, its entry in a style, how far it is confirmed and which notes cite it." },
  input: either(shape({ reference: reference(), style: maybe(style) }), shape({ label: labelText, style: maybe(style) })),
  output: shape({
    ...referenceFacts, reference: reference(), label: labelText, also: list(labelText, 50), origin, register, state,
    confirmed: orNull(moment()), noticeLink: maybe(text(limits.link)), published: maybe(text(limits.words)), files: list(key("file"), 20),
    entry: text(limits.entry, { zh: "按样式排好的条目", en: "Its entry in the style" }),
    notes: list(shape({ path: text(1_100), times: whole(1, 100_000) }), 200, { zh: "引用它的笔记", en: "The notes that cite it" }),
  }),
  refuses: { "no-reference": noReference },
  example: { input: { label: "tyack2024deep" } },
});

const candidate = shape({
  id: text(limits.link, { zh: "编号，交给 cite.create-reference", en: "Its number, for cite.create-reference" }),
  kind: referenceFacts.kind, title: referenceFacts.title, authors: text(limits.words), issued: referenceFacts.issued, container: referenceFacts.container,
  origin, register, state,
  sure: flag({ zh: "是否就是所问的那一条：编号相同，或标题、第一作者和年份都对得上", en: "Whether it is what was asked for: the same number, or title, first author and year agree" }),
  kept: orNull(reference({ zh: "已收录为哪一条", en: "The reference it is kept as already" })),
});
export type Candidate = Of<typeof candidate>;
const asked = { registers: { zh: "登记机构", en: "Registers" }, zotero: { zh: "这台电脑上的 Zotero", en: "Zotero on this computer" }, files: { zh: "仓库里的文献文件", en: "Reference files in the vault" } } as const satisfies Record<string, Words>;
export const listCandidates = operation({
  id: "cite.list-candidates", feature: "cite.look-up", does: "reach", agent: "never", uses: [net, web, files],
  name: { zh: "查询文献信息", en: "Look a work up" },
  what: { zh: "按 DOI、arXiv 编号、ISBN、PubMed 编号或标题，向登记机构、这台电脑上的 Zotero 和仓库里的文献文件查询。只发出编号或这些文字，不写入任何内容。", en: "Asks registers, Zotero on this computer and reference files in the vault for a work, by DOI, arXiv number, ISBN, PubMed number or title. Only the number or these words are sent, and nothing is written." },
  input: shape({
    text: text(limits.link, { zh: "编号、网址，或标题和作者", en: "A number, an address, or title and author" }),
    from: maybe(list(one(asked), 3, { zh: "只问这些；不写就是全部", en: "Ask only these; all unless said otherwise" })),
  }),
  output: shape({
    candidates: list(candidate, 50),
    silent: list(shape({ who: text(60), says: text(500) }), 10, { zh: "没有回答的，以及原因", en: "Who didn't answer, and why" }),
  }),
  says: ({ text: words, from }, language) => {
    const who = (from ?? ["registers", "zotero", "files"] as const).map(one => asked[one][language]).join(language === "zh" ? "、" : ", ");
    return language === "zh" ? `向${who}查询“${words}”` : `Look up "${words}" (${who})`;
  },
  refuses: {
    nothing: { zh: "没有查到。请核对编号，或手工填写。", en: "Nothing was found. Check the number, or type the facts in." },
    off: { zh: "设置里关闭了联网查询。", en: "Asking registers is switched off in the settings." },
    wait: { zh: "对方要求稍后再查。", en: "The register asks to wait before the next question." },
  },
  example: { input: { text: "10.1038/nature14539" } },
});

const citingNote = maybe(noteAt, { zh: "哪篇笔记要引用它；私人笔记的文献只有本人看得到", en: "The note that is going to cite it; what a private note cites is seen by nobody else" });
export const createReference = operation({
  id: "cite.create-reference", feature: "cite.library", does: "write", agent: "may",
  name: { zh: "收录文献", en: "Keep a reference" },
  what: { zh: "收录查到的文献，或手工填写的一条。同一文献只收录一次：已有时只补上缺少的信息，并更新核实时间。手工填写的标为待核实。Agent 应先查询再收录，不凭记忆填写。", en: "Keeps a work that was looked up, or one that is typed in. The same work is kept once: if it is there already, only what was missing is added and the day of the check renewed. What is typed in counts as not confirmed. An agent looks a work up first and never fills in facts from memory." },
  input: either(
    shape({ id: text(limits.link, { zh: "cite.list-candidates 给出的编号", en: "The number that cite.list-candidates gave" }), label: maybe(labelText), note: citingNote }),
    shape({ ...referenceFacts, label: maybe(labelText), note: citingNote }),
  ),
  output: shape({ reference: reference(), label: labelText, was: flag({ zh: "是否早已收录", en: "Whether it was kept before" }) }),
  writes: [writes(references, { create: true, fields: [...factNames, "also", "label", "made", "origin", "register", "confirmed", "notice", "noticeLink", "published", "unreachable", "zotero"] })],
  says: (input, language) => {
    const what = "id" in input ? input.id : input.title;
    return language === "zh" ? `收录文献“${what}”` : `Keep the reference "${what}"`;
  },
  refuses: {
    "no-note": noNote,
    "look-up": { zh: "先用 cite.list-candidates 查询这个编号；查到的信息只保留到 Obsidian 关闭。", en: "Look this number up with cite.list-candidates first; an answer is remembered until Obsidian closes." },
    untitled: { zh: "请写标题。", en: "It needs a title." },
    label: { zh: "这个写法已属于另一条文献。", en: "This label belongs to another reference." },
  },
  example: { input: { id: "doi:10.1038/nature14539" } },
});

export const updateReference = operation({
  id: "cite.update-reference", feature: "cite.correct", does: "write", agent: "asks",
  name: { zh: "修改文献", en: "Correct a reference" },
  what: { zh: "修改一条文献的信息。修改标题、作者、年份或编号后，它重新变为待核实。笔记里已写的条目不会自动修改。", en: "Corrects what is known about a reference. When title, authors, year or number change, it has to be confirmed again. Entries that stand in notes don't change by themselves." },
  input: shape({
    reference: reference(),
    set: patch(references, [...factNames, "label", "files"], { zh: "只写要改的", en: "Only what changes" }),
  }),
  output: shape({ reference: reference(), label: labelText, notes: whole(0, 1_000_000, { zh: "有几篇笔记里的条目因此过时", en: "In how many notes the entry is now out of date" }) }),
  writes: [writes(references, { fields: [...factNames, "label", "also", "made", "confirmed", "files"] })],
  says: ({ reference: which }, language, nameOf) => language === "zh" ? `修改文献“${nameOf(which)}”` : `Correct the reference "${nameOf(which)}"`,
  refuses: {
    "no-reference": noReference, untitled: { zh: "请写标题。", en: "It needs a title." },
    label: { zh: "这个写法已属于另一条文献。", en: "This label belongs to another reference." },
  },
  example: { input: { reference: "reference:9c1d4e7a", set: { pages: "436-444" } } },
});

export const deleteReference = operation({
  id: "cite.delete-reference", feature: "cite.library", does: "write", agent: "asks",
  name: { zh: "删除文献", en: "Delete a reference" },
  what: { zh: "不再收录这条文献。笔记里的引用和条目仍是普通脚注，不会修改。", en: "Deletes a reference. Citations and entries in notes stay as ordinary footnotes." },
  input: shape({ reference: reference(), cited: maybe(flag({ zh: "仍有笔记引用时也删除", en: "Also when notes still cite it" })) }),
  writes: [writes(references, { delete: true })],
  says: ({ reference: which }, language, nameOf) => language === "zh" ? `删除文献“${nameOf(which)}”` : `Delete the reference "${nameOf(which)}"`,
  refuses: { "no-reference": noReference, cited: { zh: "还有笔记引用它。", en: "Notes still cite it." } },
  example: { input: { reference: "reference:9c1d4e7a" } },
});

export const mergeReferences = operation({
  id: "cite.merge-references", feature: "cite.same-work", does: "write", agent: "asks",
  name: { zh: "合并重复的文献", en: "Merge two references" },
  what: { zh: "两条其实是同一文献时并成一条，缺少的信息互相补上。两种写法在笔记里都继续有效。", en: "Makes one reference of two that are the same work and fills in what one of them lacked. Both labels go on working in notes." },
  input: shape({ keep: reference({ zh: "保留哪一条", en: "The one that stays" }), drop: reference({ zh: "并入哪一条", en: "The one that goes into it" }) }),
  output: shape({ reference: reference(), label: labelText }),
  writes: [writes(references, { fields: [...factNames, "also", "made", "into", "confirmed", "notice", "noticeLink", "published", "zotero", "files"] })],
  says: ({ keep, drop }, language, nameOf) => language === "zh" ? `把文献“${nameOf(drop)}”并入“${nameOf(keep)}”` : `Merge the reference "${nameOf(drop)}" into "${nameOf(keep)}"`,
  refuses: { "no-reference": noReference, same: { zh: "请选两条不同的文献。", en: "Choose two different references." } },
  example: { input: { keep: "reference:9c1d4e7a", drop: "reference:b27f03aa" } },
});

export const checkReferences = operation({
  id: "cite.check-references", feature: "cite.check-online", does: "reach", agent: "never", uses: [net, web],
  name: { zh: "联网核实文献", en: "Check references online" },
  what: { zh: "向登记机构核实文献是否存在、是否撤稿或更正、预印本是否已正式发表、网址能否打开，并把结果记在文献上。只发送编号或标题。", en: "Asks registers whether references exist, were retracted or corrected, whether a preprint has been published and whether addresses answer, and keeps the result with each reference. Only the number or title is sent." },
  input: shape({ references: list(reference(), limits.atOnce, { zh: "核实哪些", en: "Which ones" }) }),
  output: shape({
    checked: list(shape({ reference: reference(), state, published: maybe(text(limits.words)) }), limits.atOnce),
    silent: list(shape({ who: text(60), says: text(500) }), 10),
  }),
  says: ({ references: which }, language, nameOf) => which.length === 1 ? language === "zh" ? `核实文献“${nameOf(which[0]!)}”` : `Check the reference "${nameOf(which[0]!)}"` : language === "zh" ? `核实 ${many(which.length, "条文献", "reference", language)}` : `Check ${many(which.length, "条文献", "reference", language)}`,
  refuses: { off: { zh: "设置里关闭了联网查询。", en: "Asking registers is switched off in the settings." } },
  example: { input: { references: ["reference:9c1d4e7a"] } },
});

export const addCitation = operation({
  id: "cite.add-citation", feature: "cite.set", does: "reach", agent: "may",
  name: { zh: "插入文献引用", en: "Cite a reference" },
  what: { zh: "在一句话后面写上引用，并在笔记末尾的参考文献里写好条目，撤销一次即可一起撤回。已有的条目不会重复。", en: "Puts a citation behind the words that are named and its entry into the bibliography at the end of the note, as one step of undo. An entry that is there isn't written again." },
  input: shape({
    file: noteAt, since: version(),
    offset: maybe(whole(0, 5_000_000, { zh: "当前版本中光标的位置", en: "Cursor offset in this version" })),
    at: text(2_000, { zh: "哪个块，照抄 docmodel.get 给出的位置", en: "The block, as docmodel.get named it" }),
    after: maybe(text(5_000, { zh: "写在块中的哪段文字之后，须恰好出现一次；不写就是块的末尾", en: "The words in the block behind which it goes; they stand there once. Without them it goes to the end of the block" })),
    instead: maybe(text(5_000, { zh: "换掉块中的哪段文字，例如刚粘贴的网址，须恰好出现一次", en: "The words in the block that it replaces, such as an address that was pasted; they stand there once" })),
    references: list(reference(), 20, { zh: "引用哪些文献，按顺序", en: "Which references, in order" }),
    pages: maybe(text(60, { zh: "页码或章节，写在引用后的括号里，如第 7 页", en: "Page or section, written in brackets behind the citation, such as p. 7" })),
  }),
  output: shape({ path: text(1_100), version: version(), labels: list(labelText, 20), back, saved }),
  says: ({ file, references: which }, language, nameOf) => {
    const names = which.map(nameOf).join(language === "zh" ? "、" : ", "), note = file.startsWith("file:") ? nameOf(file) : file;
    return language === "zh" ? `在“${note}”中引用“${names}”` : `Cite "${names}" in "${note}"`;
  },
  refuses: {
    "no-note": noNote, "no-reference": noReference, changed: moved, busy,
    words: { zh: "这段文字在块中没有恰好出现一次。", en: "These words don't stand exactly once in the block." },
    here: { zh: "代码、公式和属性里不能插入引用。", en: "Code, formulas and properties can't hold a citation." },
  },
  example: { input: { file: "Whales/Dives.md", since: "k3f9x2ab01", at: "/7mq2c1xd", after: "for more than two hours", references: ["reference:9c1d4e7a"] } },
});

export const updateCitation = operation({
  id: "cite.update-citation", feature: "cite.adopt", does: "reach", agent: "may",
  name: { zh: "让脚注引用文献", en: "Let a footnote cite a reference" },
  what: { zh: "让笔记里的一个脚注引用指定的文献：全文用到它的地方都换成这条文献的写法，条目按样式写好，撤销一次即可撤回。脚注原来的文字保留在条目后面，除非要求去掉。", en: "Makes a footnote of a note cite the reference that is named: every place that uses it gets the label of the reference and the entry is written in the style, as one step of undo. The old words of the footnote stay behind the entry unless they are to be dropped." },
  input: shape({
    file: noteAt, since: version(), footnote, reference: reference(),
    drop: maybe(flag({ zh: "去掉脚注原来的文字", en: "Drop the old words of the footnote" })),
  }),
  output: shape({ path: text(1_100), version: version(), label: labelText, places: whole(0, limits.inNote, { zh: "换了几处", en: "How many places changed" }), back, saved }),
  says: ({ file, footnote: which, reference: to }, language, nameOf) => {
    const note = file.startsWith("file:") ? nameOf(file) : file;
    return language === "zh" ? `“${note}”的脚注“${which}”改为引用“${nameOf(to)}”` : `Let the footnote "${which}" of "${note}" cite "${nameOf(to)}"`;
  },
  refuses: { "no-note": noNote, "no-reference": noReference, changed: moved, busy, "no-footnote": { zh: "笔记里没有这个脚注。", en: "The note has no such footnote." } },
  example: { input: { file: "Whales/Dives.md", since: "k3f9x2ab01", footnote: "1", reference: "reference:9c1d4e7a" } },
});

export const updateBibliography = operation({
  id: "cite.update-bibliography", feature: "cite.bibliography", does: "reach", agent: "may",
  name: { zh: "整理参考文献", en: "Tidy the bibliography" },
  what: { zh: "按样式重写笔记末尾的参考文献：补上缺少的条目，按首次引用排序。条目后面自己写的话会保留；自己改过的条目不动，并列出来。", en: "Writes the bibliography at the end of a note again in its style: missing entries are added and all stand in the order of first use. Words that somebody added behind an entry stay. An entry that somebody reworded isn't touched, and is named." },
  input: shape({
    file: maybe(noteAt), path: maybe(noteAt), since: maybe(version()), style: maybe(style),
    anyway: maybe(list(labelText, 1_000, { zh: "这些改过的条目也重写", en: "Reworded entries to write again all the same" })),
  }),
  output: shape({
    path: text(1_100), version: version(), written: whole(0, limits.inNote, { zh: "写了几条", en: "How many entries were written" }),
    left: list(labelText, 1_000, { zh: "自己改过、没有动的条目", en: "Reworded entries that were left alone" }), back, saved,
  }),
  says: ({ file, path, style: which }, language, nameOf) => {
    const target = file ?? path ?? (language === "zh" ? "当前笔记" : "the current note");
    const note = target.startsWith("file:") ? nameOf(target) : target, as = which ? citeStyles[which][language] : "";
    return language === "zh" ? `整理“${note}”的参考文献${as && `（${as}）`}` : `Tidy the bibliography of "${note}"${as && ` (${as})`}`;
  },
  refuses: { "no-note": noNote, changed: moved, busy, none: { zh: "这篇笔记没有引用。", en: "This note cites nothing." } },
  example: { input: { file: "Whales/Dives.md", style: "gbt" } },
});

export const listCitations = operation({
  id: "cite.list-citations", feature: "cite.in-files", does: "reach", agent: "may",
  says: (_, language) => language === "zh" ? "列出笔记引用的文献" : "List the sources cited in this note",
  name: { zh: "列出笔记的文献引用", en: "List the citations of a note" },
  what: { zh: "按首次出现的顺序列出一篇笔记引用的文献、编号、排好的条目和核实情况。", en: "Lists what a note cites in the order of first use, with numbers, entries in a style and how far each is confirmed." },
  input: shape({ file: noteAt, style: maybe(style) }),
  output: shape({
    path: text(1_100), version: version(), style,
    citations: list(shape({
      label: labelText, reference: orNull(reference({ zh: "哪一条文献；没有收录时为空", en: "Which reference; null if it isn't kept" })),
      number: whole(1, limits.inNote, { zh: "在参考文献中的序号", en: "Its number in the bibliography" }),
      shown: whole(1, limits.inNote, { zh: "屏幕上的脚注序号，普通脚注也算在内", en: "Its number on the screen, where ordinary footnotes count too" }),
      times: whole(1, 100_000, { zh: "引用了几次", en: "How often it is cited" }),
      entry: text(limits.entry, { zh: "排好的条目，Markdown", en: "Its entry as Markdown" }),
      state: maybe(state),
    }), limits.inNote),
    notes: whole(0, limits.inNote, { zh: "普通脚注有几条", en: "How many ordinary footnotes there are" }),
  }),
  refuses: { "no-note": noNote },
  example: { input: { file: "Whales/Dives.md" } },
});

export const exportReferences = operation({
  id: "cite.export-references", feature: "cite.files", does: "reach", agent: "asks", uses: [files],
  name: { zh: "导出文献文件", en: "Write a reference file" },
  what: { zh: "把文献写成仓库里的 .bib 或 CSL JSON 文件，供 Zotero、LaTeX 和 Pandoc 使用。", en: "Writes references into the vault as a .bib or CSL JSON file, for Zotero, LaTeX and Pandoc." },
  input: shape({
    path: text(1_000, { zh: "写到哪里，以 .bib 或 .json 结尾", en: "Where to, ending in .bib or .json" }),
    of: maybe(either(shape({ file: noteAt }), shape({ references: list(reference(), 10_000) })), { zh: "只写这篇笔记引用的，或这些文献；不写就是全部", en: "Only what this note cites, or these; all unless said otherwise" }),
    replace: maybe(flag({ zh: "已有同名文件时换掉", en: "Replace a file of that name" })),
  }),
  output: shape({ path: text(1_000), count: whole(0, 1_000_000) }),
  says: ({ path }, language) => language === "zh" ? `把文献导出到“${path}”` : `Write references to "${path}"`,
  saysField: "path",
  refuses: {
    exists: { zh: "已有同名文件。", en: "A file of that name exists." },
    ending: { zh: "文件名须以 .bib 或 .json 结尾。", en: "The name has to end in .bib or .json." },
    none: { zh: "没有可导出的文献。", en: "There are no references to write." },
    "no-note": noNote,
  },
  example: { input: { path: "References.bib" } },
});

export const copyReference = operation({
  id: "cite.copy-reference", feature: "cite.on-screen", does: "reach", agent: "never", uses: [clipboard],
  name: { zh: "复制条目", en: "Copy entry" },
  what: { zh: "按指定样式将条目复制到剪贴板。", en: "Copies the formatted reference to the clipboard." },
  input: shape({ reference: reference(), style: maybe(style) }),
  says: (_, language) => language === "zh" ? "复制文献条目" : "Copy a reference",
  example: { input: { reference: "reference:9c1d4e7a" } },
});

export const checkZotero = operation({
  id: "cite.check-zotero", feature: "cite.zotero", does: "reach", agent: "never", uses: [net], when: { device: "computer" },
  name: { zh: "检查 Zotero 连接", en: "Check the connection to Zotero" },
  what: { zh: "看看这台电脑上的 Zotero 是否已打开并允许读取。只在这台电脑上询问，只读取。", en: "Sees whether Zotero runs on this computer and lets itself be read. It asks on this computer only, and only reads." },
  input: shape({}),
  output: shape({
    state: one({
      ready: { zh: "可以读取", en: "Ready" }, closed: { zh: "Zotero 没有打开", en: "Zotero isn't running" },
      locked: { zh: "Zotero 设置里没有允许其他程序读取", en: "Zotero's settings don't let other programs read it" }, stranger: { zh: "这个端口上是别的程序", en: "Another program answers at this port" },
    }),
    version: maybe(text(40)),
  }),
  says: (_, language) => language === "zh" ? "检查这台电脑上的 Zotero" : "Check Zotero on this computer",
  example: { input: {} },
});

const shown = shape({ shown: one({ here: { zh: "已显示", en: "Shown" }, offered: { zh: "已提示，等本人打开", en: "Offered; the person opens it" } }) });
export const openReferences = operation({
  id: "cite.open", feature: "cite.library", does: "read", agent: "may",
  name: { zh: "打开文献", en: "Open the references" },
  what: { zh: "打开收录的文献，或其中的一条。使用者正在看别的内容时只给出提示。", en: "Shows the references, or one of them. While the person looks at something else it is only offered." },
  input: shape({ reference: maybe(reference()) }),
  output: shown,
  refuses: { "no-reference": noReference },
  example: { input: {} },
});
export const openCite = operation({
  id: "cite.open-cite", feature: "cite.find", does: "read", agent: "may",
  name: { zh: "插入文献引用…", en: "Cite…" },
  what: { zh: "打开弹窗，选择要在光标处引用的文献；可以粘贴编号或网址查询。此时还没有写入任何内容。", en: "Opens the dialog in which somebody chooses what to cite at the cursor; a number or an address can be pasted to look it up. Nothing is written yet." },
  input: shape({
    path: maybe(noteAt), from: maybe(whole(0, 5_000_000, { zh: "粘贴的位置", en: "Paste position" })),
    text: maybe(text(limits.link, { zh: "先查这段文字", en: "What to look for at first" })),
    instead: maybe(text(5_000, { zh: "引用写在哪段文字的位置，例如刚粘贴的网址", en: "The words in whose place the citation goes, such as an address that was pasted" })),
    footnote: maybe(footnote),
  }),
  output: shown,
  refuses: { "no-note": noNote },
  example: { input: {} },
});

export const citeRules = [
  { id: "cite.double", level: "hint", name: { zh: "同一文献用了两种写法", en: "One work under two labels" }, why: { zh: "参考文献里会出现两条相同的文献。", en: "The bibliography lists the same work twice." } },
  { id: "cite.inline", level: "hint", name: { zh: "行内脚注", en: "Inline footnotes" }, why: { zh: "GitHub 和实时预览不显示这种脚注。", en: "GitHub and Live Preview don't show them." } },
  { id: "cite.label", level: "hint", name: { zh: "看不出文献的写法", en: "Labels that say nothing" }, why: { zh: "数字、大写、中文或冒号会让 GitHub 上的跳转失效，也看不出引用了什么。", en: "Digits, capitals, Chinese or colons break the way back on GitHub and don't say what is cited." } },
  { id: "cite.lacking", level: "hint", name: { zh: "缺少必要信息的文献", en: "References that lack a fact" }, why: { zh: "所选样式需要的作者、年份或出处没有填写。", en: "The author, year or container that the style asks for is missing." } },
  { id: "cite.no-entry", level: "wrong", name: { zh: "没有条目的脚注", en: "Footnotes without an entry" }, why: { zh: "读者只看到方括号，不知道引用了什么。", en: "Readers see bare brackets and can't tell what is cited." } },
  { id: "cite.order", level: "hint", name: { zh: "参考文献的位置或顺序不对", en: "Bibliography out of place or order" }, why: { zh: "条目应在笔记末尾，按首次引用排列。", en: "Entries belong at the end of the note, in the order of first use." } },
  { id: "cite.outdated", level: "hint", name: { zh: "条目与文献不一致", en: "Entries that no longer match" }, why: { zh: "文献信息或样式改过，笔记里仍是旧的条目。", en: "The reference or the style has changed, and the note still has the old entry." } },
  { id: "cite.published", level: "hint", name: { zh: "预印本已正式发表", en: "Preprints that have been published" }, why: { zh: "正式版本可能有修改，通常应引用它。", en: "The published version may differ and is usually the one to cite." } },
  { id: "cite.seen", level: "hint", name: { zh: "网页缺少访问日期", en: "Web pages without the day they were read" }, why: { zh: "网页会变，读者需要知道你看到的是哪天的内容。", en: "Pages change, and readers need to know which day you saw." } },
  { id: "cite.unconfirmed", level: "hint", name: { zh: "待核实的文献", en: "References that aren't confirmed" }, why: { zh: "还没有登记机构证实这条文献存在。", en: "No register has confirmed yet that this work exists." } },
  { id: "cite.unreachable", level: "wrong", name: { zh: "打不开的文献网址", en: "Addresses of references that don't answer" }, why: { zh: "读者点开链接后找不到原文。", en: "Readers who follow the link won't find the work." } },
  { id: "cite.unused", level: "hint", name: { zh: "正文没有引用的条目", en: "Entries nobody refers to" }, why: { zh: "Obsidian 和 GitHub 会把它隐藏起来。", en: "Obsidian and GitHub hide them." } },
  { id: "cite.warned", level: "wrong", name: { zh: "已撤稿或受到质疑的文献", en: "Retracted or doubted references" }, why: { zh: "登记机构提示这项工作已撤稿、受到关注或有更正。", en: "A register says that the work was retracted, doubted or corrected." } },
] as const satisfies readonly { readonly id: string; readonly level: "wrong" | "hint"; readonly name: Words; readonly why: Words }[];

export const referenceCreated = event({ id: "cite.reference-created", feature: "cite.library", name: { zh: "文献已收录", en: "Reference kept" }, of: references, is: "created" });
export const referenceWarned = event({ id: "cite.reference-warned", feature: "cite.check-online", name: { zh: "文献有撤稿、关注或更正", en: "A reference was retracted, doubted or corrected" }, of: references, is: "changed", fields: ["notice"] });

export const styleSetting = setting({
  id: "cite.style", feature: "cite.styles", type: one(citeStyles), normal: "plain", for: "team", level: "advanced", agent: "may", at: "writing/citations", order: 5,
  name: {"zh":"文献引用样式","en":"Citation style"},
  what: {"zh":"设置新增条目的样式，已有条目仅在整理参考文献时更新。","en":"Choose a style for new entries and for existing entries when you tidy a bibliography."},
  words: [{"zh":"参考文献 引文 国标 脚注","en":"footnotes bibliography APA IEEE GB/T"}],
  says: {"plain":{"zh":"文献引用使用{Orbit 简明}。","en":"Citations use {Orbit plain}."},"gbt":{"zh":"文献引用使用{GB/T 7714—2025 顺序编码制}。","en":"Citations use {the GB/T 7714—2025, numbered}."},"apa":{"zh":"文献引用使用{APA 第 7 版}。","en":"Citations use {the APA, 7th edition}."},"ieee":{"zh":"文献引用使用{IEEE}。","en":"Citations use {the IEEE style}."}},
});

export const folderStyles = setting({
  id: "cite.folder-styles", feature: "cite.styles", type: list(text(1050), 100), normal: [], for: "team", level: "advanced", agent: "may", at: "writing/citations", order: 10,
  name: {"zh":"文件夹样式","en":"Folder styles"},
  what: {"zh":"每行填写文件夹、等号和样式代码，优先使用最近一级的设置。","en":"Enter one folder and style per row (Reports = gbt), using plain, gbt, apa or ieee; the nearest folder takes precedence."},
  words: [{"zh":"报告 文件夹 样式","en":"reports folder style override"}],
  says: {"none":{"zh":"所有文件夹{沿用默认样式}。","en":"Folders {use the default style}."},"one":{"zh":"一个文件夹使用指定样式：{<first>}。","en":"One folder has its own style: {<first>}."},"some":{"zh":"已为 {<n> 个文件夹}指定样式。","en":"Specific styles apply to {<n> folders}."}},
});

export const headingSetting = setting({
  id: "cite.heading", feature: "cite.bibliography", type: { ...text(100), placeholder: {"zh":"参考文献","en":"References"} }, normal: "", for: "team", level: "advanced", agent: "may", at: "writing/citations", order: 20,
  name: {"zh":"参考文献小标题","en":"Bibliography heading"},
  what: {"zh":"留空时，根据笔记语言自动选择标题。","en":"Leave blank to choose a heading based on the note language."},
  words: [{"zh":"文献 标题 书目","en":"references title heading"}],
  says: {"none":{"zh":"标题{随笔记语言变化}。","en":"The heading {follows the note language}."},"some":{"zh":"参考文献标题为{<text>}。","en":"The bibliography heading is {<text>}."}},
});

export const askRegisters = setting({
  id: "cite.ask-registers", feature: "cite.look-up", type: flag(), normal: false, for: "device", level: "advanced", agent: "asks", at: "writing/citations", order: 30,
  name: {"zh":"联网查询文献","en":"Online reference lookup"},
  what: {"zh":"开启后，仅在手动查询时向 Crossref、DataCite、Europe PMC 或 Open Library 发送文献编号或标题。","en":"When you request a lookup, this device sends only an identifier or title to Crossref, DataCite, Europe PMC or Open Library."},
  words: [{"zh":"文献核对 联网 隐私","en":"DOI ISBN look up privacy"}],
  says: {"on":{"zh":"这台设备{允许联网查询文献}。","en":"This device {allows online reference lookup}."},"off":{"zh":"这台设备{仅离线查找文献}。","en":"This device {keeps reference lookup offline}."}},
});

export const referenceFiles = setting({
  id: "cite.files", feature: "cite.files", type: list(text(1000), 20), normal: [], for: "person", level: "advanced", agent: "may", at: "writing/citations", order: 62,
  name: {"zh":"仓库里的文献文件","en":"Reference files in the vault"},
  what: {"zh":"指定要搜索的 BibTeX 或 CSL JSON 文件，包括 Zotero 导出的文件，手机也可查找。","en":"List BibTeX or CSL JSON files to search on any device, including exports from Zotero."},
  words: [{"zh":"导入 文献 文件 手机","en":"bibtex import JSON Zotero"}],
  says: {"none":{"zh":"查找时{不搜索文献文件}。","en":"Search {skips reference files}."},"one":{"zh":"查找时也搜索{<first>}。","en":"Search includes {<first>}."},"some":{"zh":"查找时也搜索 {<n> 个文献文件}。","en":"Search includes {<n> reference files}."}},
});

export const zoteroSetting = setting({
  id: "cite.zotero", feature: "cite.zotero", type: flag(), normal: false, for: "device", level: "advanced", agent: "asks", at: "writing/citations", order: 63, when: { device: "computer" },
  name: {"zh":"在 Zotero 里查找","en":"Search in Zotero"},
  what: {"zh":"手动查询时搜索这台电脑上的 Zotero，不修改其中的文献。","en":"Look up references in Zotero on this computer without changing its library."},
  words: [{"zh":"Zotero 本机 连接","en":"local Zotero library connection"}],
  says: {"on":{"zh":"这台设备{也查找 Zotero}。","en":"This device {searches Zotero}."},"off":{"zh":"这台设备{不查找 Zotero}。","en":"This device {skips Zotero}."}},
});

export const referencesView = view({ id: "cite.references", feature: "cite.library", name: { zh: "文献", en: "References" }, icon: "library", place: "main", input: openReferences.input, type: "orbit-references" });
export const referenceDialog = dialog({ id: "cite.reference", feature: "cite.correct", name: { zh: "文献", en: "Reference" }, icon: "book-marked", size: "medium", input: shape({ reference: maybe(reference()), title: maybe(referenceFacts.title), path: maybe(noteAt) }), main: updateReference });
export const citeDialog = dialog({ id: "cite.cite", feature: "cite.find", name: { zh: "插入文献引用", en: "Cite" }, icon: "quote", size: "small", input: openCite.input, main: addCitation });
export const zoteroState = settingsPart({ id: "cite.zotero-state", feature: "cite.zotero", name: { zh: "Zotero 连接", en: "Connection to Zotero" }, icon: "plug", at: "writing/citations", order: 25, when: { device: "computer" } });
export const citeTyping = give(triggers, { id: "cite.typing", feature: "cite.find", data: { opens: "[^", where: ["note"], blanks: true, order: 50 } });
export const citeInsert = give(triggers, { id: "cite.insert", feature: "cite.find", data: { opens: "/", where: ["note"], order: 210 } });
export const citeMarks = give(noteMarks, { id: "cite.marks", feature: "cite.on-screen", data: { order: 60, modes: ["live"] } });

export const printed = give(exportNotes, { id: "cite.print", feature: "cite.in-files", data: null });
export const citing = give(managedNotes, { id: "cite.notes", feature: "cite.set", data: {} });
export const checking = give(lintRules, { id: "cite.check", feature: "cite.rules", data: { rules: citeRules } });
export const citeModule = contract({
  id: "cite", needs: [docmodelModule], uses: [files], reads: [registeredFiles],
  name: { zh: "文献引用", en: "Citations" },
  what: { zh: "文献只收录一次，输入几个字就能引用，笔记末尾自动写好参考文献，离开 Orbit 也能阅读。", en: "References are kept once, cited after a few letters, and listed at the end of the note in a way that reads well without Orbit." },
  collections: [references],
  operations: {
    addCitation, checkReferences, checkZotero, copyReference, createReference, deleteReference, exportReferences, getReference,
    listCandidates, listCitations, listReferences, mergeReferences, openReferences, openCite, updateBibliography, updateCitation, updateReference,
  },
  events: [referenceCreated, referenceWarned],
  settings: [askRegisters, referenceFiles, folderStyles, headingSetting, styleSetting, zoteroSetting],
  gives: [
    checking, citeDialog,
    touching(exportReferences, ({ path, replace }) => replace
      ? [{ does: "edit", path }]
      : [{ does: "create", path: path.slice(0, Math.max(0, path.lastIndexOf("/"))) }]),
    citeInsert, citeMarks, citing,
    command(openReferences, { icon: "library" }),
    command(openCite, { icon: "quote", needs: "note" }),
    printed, referenceDialog, referencesView,
    command(updateBibliography, { id: "cite.tidy", name: { zh: "整理当前笔记的参考文献", en: "Tidy the bibliography of this note" }, input: {}, icon: "list-ordered", needs: "note" }),
    citeTyping, zoteroState,
  ],
  skill: {
    zh: "引用文献时：用 cite.list-references 查找已收录的文献，再用 cite.add-citation 写到那句话后面。未收录时请用户手动查询。作者、标题、年份只能来自查询结果，不凭记忆填写；查不到就告诉用户，不要编造。正文里的写法是普通脚注 [^引用写法]，条目在末尾的“参考文献”下，不要手工排版条目，用 cite.update-bibliography 整理；用户手写的脚注用 cite.update-citation 改为引用。",
    en: "To cite: see with cite.list-references whether the work is kept. If not, ask the user to look it up. Use cite.add-citation to put the reference behind the sentence. Authors, titles and years come from the answer, never from memory; if nothing is found, say so and invent nothing. In the note a citation is an ordinary footnote [^label] with its entry below “References” at the end. Don't format entries by hand: cite.update-bibliography does that, and cite.update-citation turns a footnote that somebody wrote into a citation.",
  },
});
