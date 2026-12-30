import {
  collection, command, contract, day, either, files, flag, key, list, maybe, moment, one, operation, orNull, point, setting, settingsPart, shape, signal, text, view, way, whole, writes,
} from "../kernel/index.ts";
import type { About, AnyCollection, Context, Eye, Key, Moment, Name, Of, Stop } from "../kernel/index.ts";
import { clipboard, ocr, pdf, workers } from "./services.ts";

export const limits = {
  words: 2_000, kinds: 20, found: 200, usualFound: 20, places: 200, usualPlaces: 3, excerpt: 400, marks: 40, title: 300, path: 1_100, place: 2_000, folders: 200, recent: 50, name: 100,
  budget: 200_000, usualBudget: 12_000, excerpts: 2_000, reached: 30,
} as const;

/** What can be found in files. Other modules add kinds of their own through `itemSources`, such as task and comment. */
export const fileKinds = {
  note: { zh: "笔记", en: "Notes" },
  heading: { zh: "标题", en: "Headings" },
  text: { zh: "正文", en: "Text" },
  table: { zh: "表格", en: "Tables" },
  file: { zh: "附件", en: "Attachments" },
} as const satisfies Record<string, Name>;
export type FileKind = keyof typeof fileKinds;

/** Why something was not searched, in the words that people read. */
export const leftOut = {
  "names-only": { zh: "只查了名称，未搜索文件内容", en: "Searched filenames only" },
  "no-text": { zh: "没有找到可搜索的文字", en: "No searchable text found" },
  "inside-on-computer": { zh: "手机和平板上只查名称，里面的文字请在电脑上搜索", en: "On a phone or tablet only their names are searched; search inside them on a computer" },
  "meaning-on-computer": { zh: "按意思查找要在电脑上进行，这里按文字、名称和拼音查找", en: "Finding by meaning runs on a computer; here words, names and pinyin are searched" },
  closed: { zh: "在不搜索的文件夹里", en: "They are in folders that search leaves out" },
  private: { zh: "没有查找私密内容", en: "Private things were not looked through" },
  "too-large": { zh: "太大，没有查找", en: "They are too large to search" },
  "meaning-off": { zh: "只按文字查找，没有按意思查找", en: "Searched by words only, not by meaning" },
  "meaning-partly": { zh: "还没有准备好按意思查找，只按文字查找了", en: "Not ready to be found by meaning yet, so only their words were searched" },
  "meaning-silent": { zh: "负责按意思查找的模型没有回应，这次只按文字查找", en: "The model that finds by meaning didn't answer, so only words were searched this time" },
  "order-silent": { zh: "负责排序的模型没有及时回应，保留原来的顺序", en: "The model that orders the finds didn't answer in time, so they keep their usual order" },
  unread: { zh: "暂时读不到", en: "They can't be read at the moment" },
  off: { zh: "所属模块没有启用，或者没有回应", en: "The module they belong to is off or didn't answer" },
} as const satisfies Record<string, Name>;
export type LeftOut = keyof typeof leftOut;

const path = (says: Name) => text(limits.path, says);
const count = (says: Name) => whole(0, 1_000_000_000, says);

const asked = {
  words: text(limits.words, {
    zh: "要找的内容。写法与 Obsidian 的搜索相同：空格表示都要有，OR、-、括号、\"原文\"、/正则/，path:、file:、tag:、content:、line:、block:、section:、task:、task-todo:、task-done:、match-case:、ignore-case:、[属性:值]；另有 heading:、links:、linked-from:。只用筛选条件时可以为空",
    en: "What to look for, written as in Obsidian's search: a space means both, `OR`, -, brackets, \"exact words\", /regular expression/, path:, file:, `tag`:, `content`:, `line`:, `block`:, `section`:, `task`:, `task-todo`:, `task-done`:, `match-case`:, `ignore-case`:, [property:value]; also heading:, links:, `linked-from`:. May be empty when a filter says enough",
  }),
  kinds: maybe(list(text(60), limits.kinds, {
    zh: "只要这些类型：note（名称）、heading、text、table、file，以及其他模块的 task、comment、project、decision 等；不写就是全部",
    en: "Only these kinds: note (by name), heading, text, table, file, and those of other modules such as `task`, `comment`, `project`, `decision`; without it all",
  })),
  path: maybe(path({ zh: "只在这个文件夹或文件里找，从仓库顶层写起，如 项目 或 项目/三角洲.md", en: "Only in this folder or file, from the top of the vault, such as Projects or Projects/Delta.md" })),
  changed: maybe(either(
    shape({ from: day(), to: maybe(day()) }), shape({ from: maybe(day()), to: day() }),
    shape({ ref: one(["today", "yesterday", "this-week", "this-month", "this-year"]) }), shape({ ref: one(["last-days"]), days: whole(1, 1_000) }),
  ), { zh: "什么时候修改过，如 { ref: \"last-days\", days: 7 } 或 { from: \"2026-12-01\" }", en: "When it was changed, such as { ref: \"last-days\", days: 7 } or { from: \"2026-12-01\" }" }),
  matchCase: maybe(flag({ zh: "区分大小写", en: "Tell capitals from small letters" })),
  order: maybe(one({
    fit: { zh: "最相关的在前", en: "Best match first" },
    changed: { zh: "最近修改的在前", en: "Last changed first" },
    created: { zh: "最近创建的在前", en: "Newest first" },
    name: { zh: "按名称", en: "By name" },
  }, { zh: "怎样排列，不写就是最相关的在前", en: "The order; without it the best match first" })),
  reverse: maybe(flag({ zh: "倒过来排", en: "The other way round" })),
  hops: maybe(whole(0, 2, {
    zh: "从找到的笔记再往外走几步：0 不走（不写也一样），1 走一步，2 走两步。走出来的笔记与问题没有相同的词，但与找到的笔记相连：两者之间有链接、有相同的标签、一方的标题出现在另一方的标题里，或者意思相近。走出来的笔记最多 30 篇，排在直接找到的之后，不计入 `limit`",
    en: "How many steps to go on from the notes that were found: 0 for none (the same when it is not given), 1 or 2. What is reached shares no word with the question, but is bound to a note that was found: by a link between them, a tag they share, a heading of one that names the other, or by nearness in meaning. At most 30 notes are reached; they stand behind what was found directly and don't count toward limit",
  })),
};
/** One search as a person made it. It is kept, opened again and handed to agents in this form. */
export const question = shape(asked);
export type Question = Of<typeof question>;

const place = shape({
  at: orNull(text(limits.place, { zh: "在哪里：笔记中的块，照抄给 docmodel.get；附件中的页，如 page=3；条目中的部分，照抄给 detail.open。null 表示名称本身", en: "Where: a block of a note, to be copied into docmodel.get; a page of an attachment, such as page=3; a part of an item, to be copied into detail.open. null: the name itself" })),
  in: one({ name: { zh: "名称", en: "Name" }, heading: fileKinds.heading, text: fileKinds.text, table: fileKinds.table }, { zh: "匹配的是什么", en: "What matched" }),
  under: list(text(limits.title), 6, { zh: "它上面的各级标题", en: "The headings above it" }),
  excerpt: text(limits.excerpt, { zh: "匹配处的文字，不带 Markdown 符号", en: "The words around the match, without the signs of Markdown" }),
  marks: list(shape({ from: whole(0, limits.excerpt), to: whole(0, limits.excerpt) }), limits.marks, { zh: "片段中匹配的几处", en: "Where in the excerpt the match stands" }),
});
export type Place = Of<typeof place>;

const found = shape({
  kind: text(60, { zh: "类型：`note`、`file`，或其他模块的 `task`、`comment` 等", en: "Its kind: `note`, `file`, or one of another module such as `task` or `comment`" }),
  file: orNull(path({ zh: "笔记或附件的路径，供 docmodel.get 或 search.list-excerpts 使用", en: "The path of a note or attachment, for docmodel.get or search.list-excerpts" })),
  item: orNull(text<Key>(400, { zh: "条目的编号，供 detail.open 使用", en: "The key of an item, for detail.open" })),
  title: text(limits.title, { zh: "名称", en: "Its name" }),
  where: orNull(text(limits.path, { zh: "所在的文件夹、笔记或条目", en: "The folder, note or item in which it is" })),
  state: orNull(shape({ zh: text(60), en: text(60) }), { zh: "它现在怎样，如“已完成”“已解决”“已过期”；没有什么要说明时为 null", en: "How it stands now, such as Done, Resolved or No longer valid; null if there is nothing to say" }),
  version: orNull(text(80, { zh: "找到时笔记的版本，作为 docmodel.get 的 `since` 传入", en: "The version of the note in which it was found; pass it to docmodel.get as `since`" })),
  changed: orNull(moment({ zh: "最后修改时间", en: "When it was last changed" })),
  matches: count({ zh: "文字一共匹配几处；0 表示是按意思找到的", en: "How many places match by their words; 0: it was found by its meaning" }),
  reached: orNull(shape({ zh: text(200), en: text(200) }), { zh: "是怎么找到的，如“由「三角洲」链接而来”；问题本身找到的为 null", en: "How it was reached, such as “Linked from Delta”; null when the question found it itself" }),
  places: list(place, limits.places, { zh: "其中的几处", en: "Some of these places" }),
});
export type Found = Of<typeof found>;

const left = list(shape({
  why: one(leftOut, { zh: "为什么没有搜索", en: "Why it was not searched" }),
  count: orNull(count({ zh: "有多少；不便说明时为 null", en: "How many; null where that isn't told" })),
  what: orNull(text(200, { zh: "是什么，如 pdf、picture 或模块的名称", en: "What they are, such as pdf, picture or the name of a module" })),
}), 30, { zh: "哪些内容没有搜索", en: "What was not searched" });

const answer = shape({
  found: list(found, limits.found + limits.reached, { zh: "找到的笔记、附件和条目，按顺序排列；直接找到的最多 `limit` 条，走出来的在其后", en: "The notes, attachments and items that were found, in order; at most `limit` were found directly, and what a walk reached stands behind them" }),
  all: shape({ found: count({ zh: "一共有多少篇和多少条符合", en: "How many notes, attachments and items match" }), matches: count({ zh: "一共匹配多少处", en: "How many places match" }) }),
  looked: shape({ notes: count({ zh: "已经查过几篇笔记", en: "Notes that have been looked through" }), of: count({ zh: "一共几篇", en: "Of how many" }) }),
  complete: flag({ zh: "可以搜索的都查过了；为 false 时不能说“没有”", en: "Everything that may be searched has been looked through; while false, nobody may say that there is nothing" }),
  left,
  next: orNull(text(200, { zh: "还有更多时，作为 after 再次传入", en: "If there is more: pass it as after" })),
});
export type Answer = Of<typeof answer>;

const badWords: Name = { zh: "这条搜索写得不完整，或者其中的写法无法识别", en: "This search is incomplete or holds something that can't be read" };

export const find = operation({
  id: "search.find", feature: "search.find", does: "read", agent: "may", uses: [files, workers],
  name: { zh: "查找笔记和条目", en: "Find notes and items" },
  what: {
    zh: "按文字、名称、属性、链接和时间查找笔记、附件、任务、评论等，返回每处匹配的位置和片段。只返回调用者可以读取的内容，并说明哪些没有搜索。",
    en: "Finds notes, attachments, tasks, comments and more by words, names, properties, links and time, and gives the place and an excerpt of each match. Gives only what the caller may read, and says what was not searched.",
  },
  input: shape({
    ...asked,
    limit: maybe(whole(1, limits.found, { zh: "最多几篇和几条，不写就是 20", en: "How many notes and items at most, 20 without it" })),
    places: maybe(whole(1, limits.places, { zh: "每篇最多给出几处，不写就是 3", en: "How many places of each at most, 3 without it" })),
    after: maybe(text(200, { zh: "上一次回答中的 next", en: "next of the answer before" })),
    meaning: maybe(flag({ zh: "也按意思查找，措辞不同也能找到。不写时，已经为此选好模型就会用；false 表示只按文字", en: "Also find what means the same in other words. Without it, this is done where a model has been chosen for it; false: only by words" })),
    private: maybe(flag({ zh: "也查找私密条目。读到之后，本次运行不能再向他人写入或发送内容；不写则完全不碰私密条目", en: "Also look through private items. A run that has read one can no longer write or send anything to others; without it private items are not touched at all" })),
  }),
  progress: answer,
  output: answer,
  refuses: {
    "bad-words": badWords,
    "unknown-kind": { zh: "没有这种类型，或者它的模块没有启用", en: "There is no such kind, or its module is off" },
    "too-slow": { zh: "这个正则表达式算得太久，已经停止", en: "This regular expression took too long and was stopped" },
  },
  example: { input: { words: "\"sediment core\" -draft", path: "Projects", changed: { ref: "last-days", days: 30 } } },
});
export type FindInput = Of<typeof find.input>;

export const listExcerpts = operation({
  id: "search.list-excerpts", feature: "search.files", does: "read", agent: "may", uses: [files],
  name: { zh: "读取附件里的文字", en: "Read the words of an attachment" },
  what: {
    zh: "按需读取 PDF、Word 文档、白板或文本文件中的文字，无需事先建立索引。在支持本机文字识别的电脑上，还能读取图片和扫描页中的文字。笔记用 docmodel.get 读取。",
    en: "Reads text from a PDF, DOCX, Canvas or text file on demand, even before indexing. On computers with local text recognition, it also reads words in supported pictures and scanned pages. Use docmodel.get for notes.",
  },
  input: shape({
    file: path({ zh: "附件在仓库中的路径，或持久编号（file:…）", en: "The attachment: its path in the vault, or its lasting key (file:…)" }),
    page: maybe(whole(1, 100_000, { zh: "从第几页开始", en: "The page to begin with" })),
    budget: maybe(whole(200, limits.budget, { zh: "一次最多几个字，不写就是 12000", en: "Characters in one answer, 12,000 without it" })),
    after: maybe(text(200, { zh: "上一次回答中的 next", en: "next of the answer before" })),
  }),
  output: shape({
    path: path({ zh: "附件的路径", en: "Where the attachment is" }),
    version: text(80, { zh: "这些文字出自文件的哪个版本", en: "The version of the file from which these words come" }),
    pages: orNull(count({ zh: "一共几页；不分页时为 null", en: "How many pages there are; null if it has none" })),
    excerpts: list(shape({
      at: text(limits.place, { zh: "在文件中的位置，如 page=3", en: "Where it stands in the file, such as page=3" }),
      page: orNull(whole(1, 100_000)),
      text: text(limits.budget),
    }), limits.excerpts, { zh: "按顺序排列的文字", en: "The words in order" }),
    unread: list(shape({ page: orNull(whole(1, 100_000)), why: one(leftOut) }), limits.excerpts, { zh: "没有读出文字的页", en: "Pages from which no words could be read" }),
    next: orNull(text(200, { zh: "还有更多时，作为 after 再次传入", en: "If there is more: pass it as after" })),
  }),
  refuses: {
    "no-file": { zh: "没有这个文件", en: "There is no such file" },
    "no-reader": { zh: "Orbit 还不能读取这种文件", en: "Orbit can't read this kind of file yet" },
    "no-text": { zh: "这个文件中没有找到可搜索的文字。", en: "No searchable text was found in this file." },
    locked: { zh: "这个文件有密码，无法读取", en: "This file is locked with a password" },
    damaged: { zh: "这个文件已损坏，无法读取", en: "This file is damaged and can't be read" },
    "too-large": { zh: "这个文件太大，无法读取", en: "This file is too large to read" },
    closed: { zh: "这个文件在不搜索的文件夹里", en: "This file is in a folder that search leaves out" },
  },
  example: { input: { file: "Attachments/Survey 2025.pdf", page: 3 } },
});

const shown = shape({ shown: one({ here: { zh: "已显示", en: "Shown" }, offered: { zh: "已提示，等本人打开", en: "Offered; the person opens it" } }) });

export const openSearch = operation({
  id: "search.open", feature: "search.magnifier", does: "read", agent: "may",
  name: { zh: "打开搜索", en: "Open search" },
  what: { zh: "打开搜索，可以带上要找的内容。也可以改用 Obsidian 自带的搜索打开。", en: "Opens the search, with what to look for if it is named. It can open Obsidian's own search instead." },
  input: shape({
    ...asked, words: maybe(asked.words),
    with: maybe(one({ orbit: { zh: "Orbit 的搜索", en: "Orbit's search" }, obsidian: { zh: "Obsidian 自带的搜索", en: "Obsidian's own search" } }, { zh: "用哪一个，不写就是 Orbit 的", en: "Which one; without it Orbit's" })),
  }),
  output: shown,
  example: { input: { words: "sediment core" }, output: { shown: "here" } },
});

export const openPlace = operation({
  id: "search.open-place", feature: "search.open-place", does: "read", agent: "may", uses: [files],
  name: { zh: "在原处打开", en: "Open at its place" },
  what: { zh: "打开笔记或附件，停在指定的位置，并标出要找的文字。", en: "Opens a note or an attachment at a place in it and marks the words that were looked for." },
  input: shape({
    file: path({ zh: "笔记或附件的路径", en: "The path of the note or attachment" }),
    at: maybe(text(limits.place, { zh: "停在哪里，照抄 search.find 给出的 at", en: "The place, copied from at of search.find" })),
    version: maybe(text(80, { zh: "search.find 给出的 version", en: "version as search.find gave it" })),
    mark: maybe(text(limits.excerpt, { zh: "在那里标出哪些文字", en: "The words to mark there" })),
    beside: maybe(one({
      here: { zh: "当前标签页", en: "In the present tab" }, tab: { zh: "新标签页", en: "In a new tab" }, split: { zh: "并排", en: "Side by side" }, window: { zh: "新窗口", en: "In a new window" },
    }, { zh: "在哪里打开，不写就是当前标签页", en: "Where to open it; without it in the present tab" })),
  }),
  output: shape({ ...shown.fields, exact: flag({ zh: "是否停在了原处；false 表示那段文字已被修改，只打开了文件", en: "Whether it stopped at the place; false: the words have changed, so only the file was opened" }) }),
  refuses: { "no-file": { zh: "没有这个文件", en: "There is no such file" } },
  example: { input: { file: "Projects/Delta.md", at: "/k3f9x2ab", mark: "sediment core" }, output: { shown: "here", exact: true } },
});

export const copyFound = operation({
  id: "search.copy", feature: "search.copy", does: "reach", stays: "here", agent: "may", uses: [files, workers, clipboard],
  name: { zh: "复制搜索结果", en: "Copy what was found" },
  what: { zh: "在本人窗口中，把找到的笔记和条目复制为链接。Agent 只能拿到有权查看的链接，不会修改剪贴板。", en: "Copies links in the person's window. Agents receive only links they may see, without changing the clipboard." },
  input: shape({ ...asked, after: find.input.fields.after }),
  output: shape({
    copied: count({ zh: "复制了几条", en: "How many were copied" }),
    links: maybe(list(text(20_000), limits.found, { zh: "未使用剪贴板时返回的链接", en: "Links returned without using the clipboard" })),
    next: find.input.fields.after,
  }),
  refuses: { "bad-words": badWords },
  says: ({ words }, language) => language === "zh" ? `复制“${words}”的搜索结果` : `Copy what was found for "${words}"`,
  saysField: "words",
  example: { input: { words: "sediment core" } },
});

export const savedSearches = collection({
  id: "search.saved", feature: "search.saved", name: { zh: "已存搜索", en: "Saved searches" },
  key: { search: key("search") }, shownAs: "name",
  fields: { name: text(limits.name), question },
});
export type SavedSearch = Key<"search">;

export const saveSearch = operation({
  id: "search.save", feature: "search.saved", does: "write", agent: "may",
  name: { zh: "保存搜索", en: "Save a search" },
  what: { zh: "给一次搜索起名并保存，以后点一下就能再用；也可以修改已存的搜索。在团队里只有本人能看到。", en: "Keeps a search under a name, to be used again with one click, or changes one that is kept. In a team only the person sees it." },
  input: shape({
    search: maybe(key("search", { zh: "修改哪一个；不写就新存一个", en: "Which one to change; without it a new one is kept" })),
    name: text(limits.name, { zh: "名称", en: "Its name" }),
    question,
  }),
  output: shape({ search: key("search") }),
  writes: [writes(savedSearches, { create: true, fields: ["name", "question"] })],
  refuses: { "no-name": { zh: "请填写搜索名称。", en: "Give this search a name." } },
  says: ({ name }, language) => language === "zh" ? `保存搜索“${name}”` : `Save the search "${name}"`,
  saysField: "name",
  example: { input: { name: "Cores of this month", question: { words: "sediment core", changed: { ref: "this-month" } } } },
});

export const deleteSearch = operation({
  id: "search.delete", feature: "search.saved", does: "write", agent: "may",
  name: { zh: "删除已存搜索", en: "Delete a saved search" },
  what: { zh: "删除一个已存的搜索，笔记和条目不受影响。", en: "Deletes a search that was kept. Notes and items stay as they are." },
  input: shape({ search: key("search", { zh: "哪一个", en: "Which one" }) }),
  writes: [writes(savedSearches, { delete: true })],
  says: ({ search }, language, nameOf) => language === "zh" ? `删除已存搜索“${nameOf(search)}”` : `Delete the saved search "${nameOf(search)}"`,
});

export const recentSearches = collection({
  id: "search.recent", feature: "search.recent", name: { zh: "最近的搜索", en: "Recent searches" }, place: "device", most: limits.recent,
  key: { recent: key("recent") }, fields: { question, asked: maybe(moment()) },
});

export const rememberSearch = operation({
  id: "search.remember", feature: "search.recent", does: "write", silent: true, agent: "never",
  name: { zh: "记住这次搜索", en: "Remember this search" },
  what: { zh: "打开一处结果后，在这台设备上记住这次搜索。Agent 的搜索不会记入。", en: "Remembers a search on this device once something that it found was opened. What agents look for is not remembered." },
  input: shape({ question }),
  writes: [writes(recentSearches, { create: true, fields: ["question", "asked"] })],
});

export const forgetSearches = operation({
  id: "search.forget", feature: "search.recent", does: "write", silent: true, agent: "never",
  name: { zh: "清除最近的搜索", en: "Forget recent searches" },
  what: { zh: "从这台设备上去掉一条或全部最近的搜索。", en: "Takes one or all recent searches off this device." },
  input: shape({ recent: maybe(key("recent", { zh: "哪一条；不写就是全部", en: "Which one; without it all of them" })) }),
  writes: [writes(recentSearches, { delete: true })],
});

const reading = {
  notes: shape({ read: count({ zh: "已经读入几篇", en: "Notes that have been read" }), all: count({ zh: "一共几篇", en: "Of how many" }) }),
};
export const searchStatus = operation({
  id: "search.status", feature: "search.status", does: "read", agent: "may",
  name: { zh: "查看索引状态", en: "See how the index is doing" },
  what: { zh: "说明索引准备到哪一步、占用多少，以及哪些内容不能搜索。", en: "Says how far the index has come, how much room it takes and what can't be searched." },
  input: shape({}),
  output: shape({
    state: one({
      resting: { zh: "还没有开始，第一次搜索时准备", en: "Not begun; it is prepared at the first search" },
      reading: { zh: "正在读入笔记", en: "Notes are being read" },
      ready: { zh: "已经准备好", en: "Ready" },
      failed: { zh: "没能准备好", en: "It could not be prepared" },
    }),
    ...reading,
    meaning: orNull(shape({
      model: text(200, { zh: "用哪个模型", en: "The model that is used" }),
      here: flag({ zh: "是否由这台电脑上的程序处理", en: "Whether a program on this computer does it" }),
      ready: count({ zh: "几篇笔记已经能按意思找到", en: "Notes that can be found by meaning" }), all: count({ zh: "一共几篇", en: "Of how many" }),
      waits: orNull(shape({ zh: text(400), en: text(400) }), { zh: "为什么停下了；正常时为 null", en: "Why it has stopped; null while all is well" }),
    }), { zh: "按意思查找准备得怎样；没有启用时为 null", en: "How far finding by meaning has come; null while it is off" }),
    characters: count({ zh: "内存中有多少字", en: "Characters that are held in memory" }),
    room: count({ zh: "这台设备最多放多少字，其余的在搜索时再读", en: "Characters for which this device has room; the rest is read during a search" }),
    left,
  }),
  example: { input: {} },
});

export const rebuildIndex = operation({
  id: "search.rebuild", feature: "search.status", does: "reach", stays: "here", agent: "may", uses: [files, workers],
  name: { zh: "重建索引", en: "Build the index again" },
  what: { zh: "丢掉这台设备上的索引，重新读入。笔记和条目不受影响，期间仍可搜索。", en: "Throws away the index on this device and reads everything again. Notes and items stay as they are, and searching goes on meanwhile." },
  input: shape({}),
  says: (_, language) => language === "zh" ? "重建搜索索引" : "Build the search index again",
  example: { input: {} },
});

/** Something that can be found has changed, or more notes have been read: whoever shows an answer may ask again. */
export const searchMoved = signal<Of<(typeof reading)["notes"]>>({ id: "search.moved", feature: "search.keep-up", name: { zh: "可搜索的内容已更新", en: "What can be searched has changed" } });

export const replaceMagnifier = setting({
  id: "search.replace-magnifier", feature: "search.magnifier", type: flag(), normal: true, for: "device", level: "main", agent: "may", at: "files/search", order: 10,
  name: { zh: "放大镜中的 Orbit 搜索", en: "Orbit search in the magnifier" },
  what: { zh: "放大镜打开 Orbit 搜索，除笔记外还能找到任务和评论；停用后打开 Obsidian 自带的搜索。要更换快捷键，请在 Obsidian 的快捷键设置中搜索“打开搜索”。", en: "The magnifier opens Orbit's search, which finds tasks and comments besides notes; when off, it opens Obsidian's own. To change the shortcut, find “Open search” in Obsidian’s Hotkeys settings." },
  words: [{ zh: "放大镜 搜索 替换 自带 恢复 原来的搜索", en: "magnifier search replace builtin native restore obsidian search" }],
  says: {
    on: { zh: "在这台设备上，放大镜打开 {Orbit 的搜索}。", en: "On this device, the magnifier opens {Orbit's search}." },
    off: { zh: "在这台设备上，放大镜打开 {Obsidian 自带的搜索}。", en: "On this device, the magnifier opens {Obsidian's own search}." },
  },
});

export const closedFolders = setting({
  id: "search.closed-folders", feature: "search.closed-folders", type: list(text(limits.path), limits.folders), normal: [], for: "person", level: "advanced", agent: "asks", at: "files/search-more", order: 20,
  name: { zh: "不搜索的文件夹", en: "Folders left out of search" },
  what: { zh: "这些文件夹中的内容不会出现在你或 Agent 的搜索结果中；Obsidian 排除的文件同样不搜索。", en: "Leaves these folders out of every search by you or your agents. Files that Obsidian excludes are left out as well." },
  words: [{ zh: "排除 忽略 隐藏 文件夹 搜不到 隐私", en: "exclude ignore hide folder private not found" }],
  says: {
    none: { zh: "搜索 {所有文件夹}。", en: "Search looks through {all folders}." },
    one: { zh: "搜索不包括{一个文件夹}。", en: "Search leaves out {one folder}." },
    some: { zh: "搜索不包括{这些文件夹}。", en: "Search leaves out {these folders}." },
  },
});

export const keepRecent = setting({
  id: "search.keep-recent", feature: "search.recent", type: flag(), normal: true, for: "device", level: "advanced", agent: "may", at: "files/search-more", order: 30,
  name: { zh: "最近的搜索记录", en: "Remember recent searches" },
  what: { zh: "保存最近的搜索词以便再次使用。记录只保存在这台设备上，可以随时清除。", en: "Keeps recent searches so that you can use them again. They stay on this device and can be cleared at any time." },
  words: [{ zh: "搜索 历史 记录 清除", en: "search history recent clear" }],
  says: {
    on: { zh: "这台设备 {记住} 最近的搜索。", en: "This device {remembers} recent searches." },
    off: { zh: "这台设备 {不记住} 最近的搜索。", en: "This device {doesn't remember} recent searches." },
  },
});

/** Something of another module that can be found, as it is now. */
export interface Findable {
  readonly item: Key;
  readonly title: string;
  readonly where?: string;
  readonly texts?: readonly { readonly at: string | null; readonly text: string }[];
  /** One or two words beside its title when it no longer holds or is over, such as Done or No longer valid. */
  readonly state?: Name;
  readonly changed?: Moment;
  readonly created?: Moment;
  /** Looked through as the properties of a note are, such as [status:done]. */
  readonly properties?: Readonly<Record<string, readonly string[]>>;
}
export interface ItemSource {
  /** Where its items lie as records, so that whoever draws a find can tell whether somebody has proven it. */
  readonly tables: readonly AnyCollection[];
  /**
   * Everything that `eye` may see. With `shared`, private records must not even be read, as in `eye.all(tasks, "shared")`:
   * a run of an agent that has read one can't write or send anything to others afterwards.
   */
  entries(eye: Eye, scope: "all" | "shared", closed?: (path: string) => boolean): Iterable<Findable> | AsyncIterable<Findable>;
  watch(changed: () => void): Stop;
}
export function itemSource(context: Pick<Context, "live" | "newest">, tables: readonly AnyCollection[], entries: ItemSource["entries"]): ItemSource {
  return {
    tables, entries,
    watch(changed) {
      const stop = tables.map(table => {
        const before = context.newest(table);
        let first = true;
        return context.live(table, {}, () => {
          if (!first) return changed();
          first = false;
          const now = context.newest(table);
          if (before?.act !== now?.act || before?.read !== now?.read) changed();
        });
      });
      return () => { for (const end of stop) end(); };
    },
  };
}

export function itemTimes(about: About) {
  return {
    ...(about.made.at && { created: about.made.at }),
    ...(about.last.at && { changed: about.last.at }),
  };
}

export const itemSources = point<{ readonly kind: string; readonly name: Name; readonly icon: string }, ItemSource>({ id: "search.items", feature: "search.items", name: { zh: "可以搜到的条目", en: "Items that can be found" } });

export interface FilePart { readonly at: string; readonly page: number | null; readonly text: string }
export interface FileReader {
  /** Gives the words in reading order. Refuses with a code of `search.list-excerpts`, such as locked. */
  read(file: { readonly path: string; readonly bytes: Uint8Array }, signal: AbortSignal): AsyncIterable<FilePart>;
}
/** Who draws words out of a kind of attachment. A picture is such a kind too. */
export const fileReaders = point<{ readonly what: "pdf" | "word" | "canvas" | "text" | "picture"; readonly endings: readonly string[] }, FileReader>({ id: "search.files", feature: "search.files", name: { zh: "读取附件文字的方式", en: "Ways to read the words of attachments" } });

/** Under which terms words go to a model: those of `model.status` with this seal, and no others. */
export interface Asking {
  readonly seal: string;
  readonly signal: AbortSignal;
  /** Asked when nothing is left to wait for, right before the words leave. False: they stay here. */
  leaves(): boolean;
}
export interface VectorMaker {
  /** Vectors may be compared only if their fingerprints are equal: it names address, model, prompt and form. */
  fingerprint(terms: { readonly model: string; readonly destination: string }): string;
  /** One for each text and in the same order. Refused with the reason of the model door, such as unreachable. */
  make(texts: readonly string[], of: "passages" | "question", asking: Asking): Promise<readonly Int8Array[]>;
}
/** Who turns words into vectors. */
export const vectorMakers = point<Record<never, never>, VectorMaker>({ id: "search.vectors", feature: "search.meaning", name: { zh: "生成向量的方式", en: "Ways to make vectors" } });

export interface Ranker {
  /** How well each find answers the question, the higher the better and in the same order. It may only reorder what was found, never add or hide. */
  rank(question: string, finds: readonly string[], asking: Asking): Promise<readonly number[]>;
}
/** Who can put the best finds in order, such as a decision model. */
export const rankers = point<Record<never, never>, Ranker>({ id: "search.rankers", feature: "search.rerank", name: { zh: "重新排列结果的方式", en: "Ways to put finds in a better order" } });

export const searchView = view({ id: "search.main", feature: "search.find", name: { zh: "搜索", en: "Search" }, icon: "search", place: "left", type: "orbit-search", input: openSearch.input, localInput: true, instead: { type: "search", when: replaceMagnifier } });

export const searchModule = contract({
  id: "search", name: { zh: "搜索", en: "Search" },
  what: { zh: "在笔记、附件、任务和评论里查找，你和 Agent 用的是同一个搜索。", en: "Finds things in notes, attachments, tasks and comments. You and your agents use the same search." },
  uses: [pdf, ocr],
  collections: [recentSearches, savedSearches],
  operations: { copyFound, deleteSearch, find, forgetSearches, listExcerpts, openSearch, openPlace, rebuildIndex, rememberSearch, saveSearch, searchStatus },
  signals: [searchMoved],
  settings: [closedFolders, keepRecent, replaceMagnifier],
  points: [fileReaders, itemSources, rankers, vectorMakers],
  gives: [
    way("menu", openSearch, { id: "search.folder", at: "file", only: ["folder"], group: "open", icon: "search", name: { zh: "在文件夹中搜索", en: "Search in this folder" } }),
    settingsPart({ id: "search.index", feature: "search.status", name: { zh: "搜索索引", en: "Search index" }, icon: "search", at: "files/search-more", order: 40 }),
    way("link", openSearch, { id: "search.link" }),
    searchView,
    command(openSearch, { id: "search.obsidian", name: { zh: "用 Obsidian 搜索", en: "Search in Obsidian" }, icon: "search", input: { with: "obsidian" } }),
    command(openSearch, { icon: "search" }),
    way("menu", openSearch, { id: "search.selection", at: "editor", group: "open", icon: "search", name: { zh: "搜索选中的文字", en: "Search selected text" } }),
  ],
  skill: {
    zh: "找资料先用 search.find：`words` 按 Obsidian 的写法，能确定文件夹、类型或时间时一并给出。结果只是线索：引用或修改之前，用 docmodel.get 传入 `file`、`at` 和 `since`（即 `version`）读原文，附件用 search.list-excerpts。被拒绝为 `unsure` 说明笔记已被修改，重新搜索即可。`complete` 为 false 或 `left` 不为空时，不要说“没有”，要说明哪些没有查。没找到就换个说法或去掉一个条件再查，不要重复同一次搜索。想找与结果有关、用词却不同的笔记时，加上 `hops: 1` 或 `2`：走出来的笔记在 `reached` 里说明是怎么找到的。",
    en: "Begin with search.find: write `words` as in Obsidian, and add folder, kind or time where you know them. A result is a lead: before you quote or change it, read the note with docmodel.get, passing `file`, `at`, and `version` as `since`; read attachments with search.list-excerpts. If that is refused as `unsure`, the note has changed since: search again. While `complete` is false or `left` isn't empty, don't say that there is nothing; say what was not searched. If nothing is found, use other words or drop a condition instead of asking the same again. To find notes that are bound to the results but use other words, add `hops: 1` or `2`: `reached` says how each of them was reached.",
  },
});
