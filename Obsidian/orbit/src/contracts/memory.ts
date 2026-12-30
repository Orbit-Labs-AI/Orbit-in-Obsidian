import { act, detailModule, itemKind, items, openNew as openBlank, parts } from "./detail.ts";
import { belowAnswer, requests } from "./agent.ts";
import { beside } from "./context.ts";
import { chats, turns } from "./alphaino.ts";
import { below, comments, threads } from "./comment.ts";
import { decisions } from "./decision.ts";
import { tasks } from "./task.ts";
import { registeredFiles } from "./document.ts";
import { projects } from "./project.ts";
import {
  collection, command, contract, day, digest, each, flag, give, key, list, long, maybe, one, operation, orNull, patch, setting, shape, text, view, way, whole, writes,
} from "../kernel/index.ts";
import type { By, Key, Language, Name, Of, Rec, Revision } from "../kernel/index.ts";

export type MemoryKey = Key<"memory">;
/** `along`: entries that go with one question. `each` and `day`: what agents may remember with one answer and in one day. */
export const memoryLimits = { words: 300, details: 4_000, about: 8, subject: 120, sources: 20, address: 2_000, title: 200, quote: 400, atOnce: 500, page: 200, each: 5, day: 20, along: 12, near: 200, question: 20_000 } as const;
const limits = memoryLimits;

/**
 * What an entry is about. `person:ID` is a member and `person:me` the owner of a private entry, `project:ID` a project, `people/NAME` somebody without an account,
 * `time/2026-12`, `time/2026-W52` or `time/2026-12-29` a stretch of time; all else is a dimension of one's own, alone or with a name in it: `Suppliers`, `Suppliers/North Press`.
 */
const subject = text(limits.subject, {
  zh: "归在哪里：person:编号 是成员，person:me 是本人；project:编号 是项目；people/名字 是没有账号的人；time/2026-12、time/2026-W52 或 time/2026-12-29 是一段时间；其余是自己的维度，如 供应商 或 供应商/北方印刷",
  en: "What it is about: person:ID for a member, person:me for the owner; project:ID; people/NAME for somebody without an account; time/2026-12, time/2026-W52 or time/2026-12-29 for a stretch of time; anything else is a dimension of one's own, such as Suppliers or Suppliers/North Press",
});
export const dimensions = {
  people: { zh: "人员", en: "People" }, projects: { zh: "项目", en: "Projects" }, time: { zh: "时间", en: "Time" },
} as const satisfies Record<string, Name>;
export type Dimension = keyof typeof dimensions;
/** `in`: one of `dimensions` or a dimension of one's own. `key`: the member or project whose own name is shown. */
export interface Subject { readonly in: string; readonly name: string | null; readonly key: Key<"person" | "project"> | null }
export const plainWords = (words: string): string => words.normalize("NFC").trim().replace(/\s+/gu, " ");
export function subjectOf(about: string): Subject {
  const words = plainWords(about);
  if (/^person:./.test(words)) return { in: "people", name: null, key: words as Key<"person"> };
  if (/^project:./.test(words)) return { in: "projects", name: null, key: words as Key<"project"> };
  const at = words.indexOf("/"), own = plainWords(at < 0 ? words : words.slice(0, at)), name = at < 0 ? "" : plainWords(words.slice(at + 1));
  return { in: own, name: name || null, key: null };
}

/** How a source stands on this device. The quoted words decide it: `same` while they still stand at their place. `unchecked` says that nobody has looked, and is no reason to doubt an entry. */
export const standings = {
  unchecked: { zh: "还没有核对过", en: "Not looked at yet" },
  same: { zh: "原话还在那里", en: "The words still stand there" }, changed: { zh: "那里的原话已经改过", en: "The words there have changed" },
  gone: { zh: "那个位置已经不在了", en: "That place is gone" }, "not-here": { zh: "还没有同步到这台设备", en: "Not on this device yet" },
} as const satisfies Record<string, Name>;
export type Standing = keyof typeof standings;

const at = text(limits.address, {
  zh: "来源的位置：笔记或其中的块（读取笔记时返回的位置）、评论、任务、决策、消息、对话中的一条，另一条记忆，或网址",
  en: "Where it comes from: a note or a block of it as docmodel.get names it, a comment, task, decision, message, an entry of a chat, another memory, or a web address",
});
const quote = text(limits.quote, { zh: "那里的原话，照抄", en: "The exact words that stand there" });
const source = shape({ at, title: text(limits.title, { zh: "那个位置当时叫什么", en: "What that place was called then" }), words: maybe(quote), gone: maybe(flag({ zh: "位置已不在，本人确认过仍然成立", en: "The place is gone, and the person has said that it still holds" })) });
export type Source = Of<typeof source>;

const sentence = text(limits.words, { zh: "一件事，用一两句完整的话写清楚", en: "One thing, in a plain sentence or two" });
const details = text(limits.details, { zh: "更多说明，Markdown；总结写在这里", en: "More about it, in Markdown; a summary stands here" });
const about = each(subject, limits.about, { zh: "归在哪里", en: "What it is about" });
const since = day({ zh: "从哪天起成立；不知道就不写", en: "The first day on which it holds; left out if nobody knows" }), until = day({ zh: "到哪天为止，含当天", en: "The last day on which it holds" });
export const lookOf = ({ at, words }: Pick<Source, "at" | "words">): Key<"look"> => `look:${digest(JSON.stringify([at, words ?? ""]))}`;
/** One place can be quoted twice in one entry, so a source is its place together with the words that stood there. */
const sources = each(source, limits.sources, lookOf, { zh: "来源", en: "Where it comes from" });
const always = flag({ zh: "只要问到它所归的人或事就一定带上；没有归类的，每次提问都带上", en: "Goes along with every question about its people or things; without any, with every question" });

/**
 * What is remembered. Always made with `{ private: true }`, alone as well, so that nobody gets it by joining the workspace later; `memory.share` alone makes one that all can read.
 * An agent that its person has asked writes here at once (briefs/few-asks.md): its stamp names it and the run that was answering, and Undo takes it back.
 * An entry with another one among its `sources` rests on it, as a summary does. `merged` names those that were made one with it, so that whatever rests on them or follows them finds it.
 * `lent` is the field of core/lent-rows: a run may use the entry where others read the answer.
 */
export const entries = collection({
  id: "memory.entries", feature: "memory.browse", name: { zh: "记忆", en: "Memories" }, key: { key: key("memory") }, shownAs: "text",
  fields: {
    text: sentence, details: long(limits.details, details.says), about, since: maybe(since), until: maybe(until), sources,
    replaces: each(key("memory"), limits.sources, { zh: "之前的情况是哪几条", en: "The entries that held before it" }), merged: each(key("memory"), limits.atOnce, { zh: "并进来的是哪几条", en: "The entries that became one with it" }),
    always, lent: flag({ zh: "也可以用在别人能看到的回答里", en: "May also be used where others read the answer" }),
  },
  lends: "lent", fromShared: { perRun: limits.each, perDay: limits.day },
  quiet: ["always"], furthest: { lent: [true, false] }, authorOnly: ["$gone", "merged"],
});
export type Memory = Rec<typeof entries>;
export const holdsOn = ({ since, until }: Pick<Memory, "since" | "until">, today: string): boolean => (!since || since <= today) && (!until || until >= today);
/** An entry and those that became one with it: whatever names one of these keys means this entry. */
export const keysOf = ({ key, merged }: Pick<Memory, "key" | "merged">): readonly MemoryKey[] => [key, ...merged];
/** The entries that this one was made from, one of the `keysOf` each. When one of them is forgotten, this one goes too. */
export const restsOn = ({ sources }: Pick<Memory, "sources">): readonly MemoryKey[] => sources.flatMap(({ at }) => at.startsWith("memory:") ? [at as MemoryKey] : []);

/**
 * What was forgotten, as digests only, because the words themselves are erased: of the sentence, and of each place with the words quoted there. No agent remembers it again until the person himself writes it down (`lifted`).
 * What he took back with Undo needs no trace: its words still stand among the deleted entries.
 * The digest is a field and no key: a key can't be used a second time, but the same thing can be forgotten a second time.
 */
export const forgotten = collection({
  id: "memory.forgotten", feature: "memory.forget", name: { zh: "不再记下的事", en: "Not to be remembered again" }, key: { key: key("forgotten") },
  fields: { trace: text(40), lifted: flag({ zh: "本人后来又写下了它", en: "The person has written it down again since" }) },
});
export const traceOf = (words: string, at = ""): string => digest(JSON.stringify([at, plainWords(words).toLowerCase()]));

/** How a quoted place stood when this device last looked. A file is read again only once it is newer than `read`. */
export const looks = collection({
  id: "memory.looks", feature: "memory.sources", name: { zh: "来源在本机的状态", en: "Sources as this device sees them" }, place: "device", most: 20_000,
  key: { key: key("look") }, fields: { is: one(standings), read: whole(0, Number.MAX_SAFE_INTEGER) },
});

export const memoryRefusals = {
  empty: { zh: "请写下要记住的事", en: "Write down what should be remembered" },
  backwards: { zh: "结束的日子不能早于开始的日子", en: "It can't end before it begins" },
  "not-before": { zh: "原来的一条在这一天或之后才开始，没有更早的情况可留。请用更正", en: "The old entry begins on that day or later, so nothing held before it. Correct it instead" },
  "two-versions": { zh: "这条记忆有两个版本，请先选定一个", en: "There are two versions of this memory. Choose one first" },
  unread: { zh: "这里有还没读过的说明。请先用 memory.get 读完，再交回它的 detailsDigest", en: "There are details here that weren't read. Read them with memory.get first and pass its detailsDigest back" },
  "details-changed": { zh: "说明在读过之后又改了，请重新读一遍", en: "The details have changed since they were read. Read them again" },
  "no-name": { zh: "请写下归在哪里", en: "Say what it is about" },
  "no-person": { zh: "找不到这个人。没有账号的人写成 people/名字", en: "Nobody is known by that ID. For somebody without an account write people/NAME" },
  "no-project": { zh: "找不到这个项目", en: "This project can't be found" },
  "no-time": { zh: "时间请写成年月、年和周次或年月日，例如 time/2026-12、time/2026-W52 或 time/2026-12-29", en: "Write a stretch of time as time/2026-12, time/2026-W52 or time/2026-12-29" },
  secret: { zh: "这像是密码或密钥。记忆会随提问发给模型，所以没有记下", en: "This looks like a password or key. Memories go to a model with your questions, so it was not kept" },
  "not-author": { zh: "只有作者本人可以忘掉、合并或收回共享记忆。", en: "Only the author can forget, merge or take back a shared memory." },
  "private-source": { zh: "共享的记忆只能引用大家都能看到的来源。", en: "A shared memory can only cite sources that everybody can read." },
  "own-act": { zh: "共享由本人来做", en: "Sharing is up to the person himself" },
  alone: { zh: "这个工作空间里只有你一个人，没有人可以共享", en: "You are alone in this workspace, so there is nobody to share it with" },
  "own-page": { zh: "成员和项目请在各自的页面改名", en: "Members and projects are renamed on their own pages" },
  "own-name": { zh: "人员、项目和时间这三个维度不能改名", en: "People, projects and time keep their names" },
  "names-inside": { zh: "这个维度里还有名字，只能整个换成另一个维度", en: "There are names in this dimension, so it can only become another dimension" },
  "not-several": { zh: "请选两条以上，并且都是只给自己的，或都是共享的", en: "Choose two or more, all of them private or all of them shared" },
  "too-much": { zh: "合起来超过了一条记忆能放下的归类、来源或说明，请少合几条，或先用 memory.get 读完再把说明写短", en: "Together they have more subjects, sources or details than one memory can hold. Merge fewer, or read them with memory.get and write shorter details" },
  "no-source": { zh: "请写明来源，并照抄那里的原话", en: "Say where it comes from, with the exact words that stand there" },
  "not-there": { zh: "来源那里没有这些原话", en: "These words don't stand at that place" },
  forgotten: { zh: "本人撤销过它，或让它被忘掉了", en: "The person took this back or let it be forgotten" },
  enough: { zh: "这次回答或者今天已经记下够多了", en: "Enough was remembered with this answer or today" },
  "not-asked": { zh: "这是别人提的问题，不往本人的记忆里写", en: "Somebody else asked this, so nothing goes into the person's memory" },
  "not-wanted": { zh: "本人关闭了 Agent 自动记忆。可以把这句话告诉他，由他自己记下", en: "The person has switched off that agents remember. Tell him the sentence, and he can keep it himself" },
  "not-moved": { zh: "另一份还没有写好，这一份先留着", en: "The other copy isn't written yet, so this one stays" },
} as const satisfies Record<string, Name>;
const refuses = <const K extends keyof typeof memoryRefusals>(...codes: K[]) => Object.fromEntries(codes.map(code => [code, memoryRefusals[code]])) as Pick<typeof memoryRefusals, K>;

export const sharedRights = {
  correct: ["member"], forget: ["author"], merge: ["author"], unshare: ["author"],
} as const;
export const canRemoveEntry = (row: Memory, by: By) => row.$.private || !by.agent && row.$.made.by?.person === by.person;

const it = key("memory", { zh: "哪一条记忆", en: "Which memory" });
const which = list(key("memory"), limits.atOnce, { zh: "哪些记忆", en: "Which memories" });
const made = shape({ entry: key("memory") });
const given = { details: maybe(details), about: maybe(about), since: maybe(since), until: maybe(until), sources: maybe(sources) };
const readDetails = text(40, { zh: "memory.get 给出的 detailsDigest，说明全文已经读过", en: "The detailsDigest from memory.get, which shows that all of its details were read" });
/** What an agent has to keep to when it writes a new entry. */
const agentRules = ["no-source", "not-there", "forgotten", "enough", "not-asked", "not-wanted"] as const;
const namesOf = ["no-name", "no-person", "no-project", "no-time"] as const;
const quoted = (words: string, language: Language): string => language === "zh" ? `“${words}”` : `"${words}"`;
type Said = { readonly entries: readonly string[] };
const says = (verb: Name) => ({ entries }: Said, language: Language, nameOf: (key: string) => string): string =>
  `${verb[language]}${language === "zh" ? "：" : ": "}${entries.map(nameOf).join(language === "zh" ? "；" : "; ")}`;
const saysOf = (verb: Name) => ({ entry }: { readonly entry: string }, language: Language, nameOf: (key: string) => string): string => says(verb)({ entries: [entry] }, language, nameOf);
const example = "memory:k7m2q9xd4p", another = "memory:t4w8zc2n6h";

export const createEntry = operation({
  id: "memory.create", feature: "memory.write", does: "write", agent: "may",
  name: { zh: "写下一条记忆", en: "Write down a memory" },
  what: {
    zh: "记下一件以后还用得上的事，只有本人能看到；同一句话不会记两遍。Agent 必须写明来源并照抄那里的原话；本人撤销或忘掉过的不再记，一次回答最多 5 条，一天最多 20 条。",
    en: "Keeps one thing that will still matter later, for this person alone; the same sentence is never kept twice. An agent has to name each source with the exact words that stand there. It never writes again what the person took back or let be forgotten, and keeps at most 5 with one answer and 20 in a day.",
  },
  input: shape({ text: sentence, ...given, always: maybe(always), shared: maybe(flag({ zh: "让这个工作空间里的每个人都能看到；不写就只有本人", en: "Lets everybody in this workspace read it; without it only the person himself" })) }),
  output: shape({ entry: key("memory"), already: flag({ zh: "之前已经记下，这次什么都没改", en: "It was there before, and nothing was changed" }) }),
  writes: [writes(entries, { create: true }), writes(forgotten, { fields: ["lifted"] })],
  refuses: refuses("empty", "backwards", "secret", "alone", "own-act", "private-source", ...namesOf, ...agentRules),
  says: ({ text }, language) => language === "zh" ? `记住${quoted(text, language)}` : `Remember ${quoted(text, language)}`,
  saysField: "text",
  example: { input: { text: "Lin is away until 4 January.", about: ["people/Lin"], until: "2027-01-04", sources: [{ at: "comment:72a294ccff2e740bb22a", title: "Comment on Harbour plan", words: "I'm away until the 4th" }] } },
});

export const updateEntry = operation({
  id: "memory.update", feature: "memory.correct", does: "write", agent: "may",
  name: { zh: "更正记忆", en: "Correct a memory" },
  what: {
    zh: "改写内容、归类、起止日期或来源；以前的写法留在历史里。more 为真时，要替换说明须先用 memory.get 读完，并交回 detailsDigest；改其他几项不需要，说明也会留着。事情本身变了用 memory.replace。",
    en: "Changes the words, what it is about, its days or sources; the earlier wording stays in the history. Where more is true, read the entry whole with memory.get and pass its detailsDigest back before you replace the details; nothing else needs it, and the details stay. If the matter itself has changed, use memory.replace.",
  },
  input: shape({ entry: it, set: patch(entries, ["text", "details", "about", "since", "until", "sources", "always"]), detailsDigest: maybe(readDetails) }),
  writes: [writes(entries, { fields: ["text", "details", "about", "since", "until", "sources", "always"] })],
  refuses: refuses("empty", "backwards", "two-versions", "unread", "details-changed", "secret", "forgotten", "private-source", ...namesOf),
  says: saysOf({ zh: "更正记忆", en: "Correct" }),
  example: { input: { entry: example, set: { until: "2027-01-04" } } },
});

export const replaceEntry = operation({
  id: "memory.replace", feature: "memory.now", does: "write", agent: "may",
  name: { zh: "记下现在的情况", en: "Say what holds now" },
  what: {
    zh: "事情变了时使用：原来的一条到前一天为止，新的一条从这一天起，不写日子就是今天；归类不写就沿用，前后都还看得到。原来就记错了用 memory.update。Agent 必须写明来源并照抄原话。",
    en: "For something that has changed: the old entry ends the day before, the new one begins on this day, today unless said otherwise, and is about the same if nothing else is given. Both can be read in their order. If it was wrong from the start, use memory.update. An agent has to name each source with its exact words.",
  },
  input: shape({ entry: it, text: sentence, ...given }), output: made,
  writes: [writes(entries, { create: true, fields: ["until", "replaces", "about", "sources"] }), writes(forgotten, { fields: ["lifted"] })],
  refuses: refuses("empty", "backwards", "not-before", "two-versions", "secret", "private-source", ...namesOf, ...agentRules),
  says: ({ entry, text }, language, nameOf) => language === "zh" ? `把${quoted(nameOf(entry), language)}改为现在的情况${quoted(text, language)}` : `Instead of ${quoted(nameOf(entry), language)} it now holds that ${quoted(text, language)}`,
  saysField: "text",
  example: { input: { entry: example, text: "Ann leads Atlas.", since: "2027-01-01" } },
});

export const mergeEntries = operation({
  id: "memory.merge", feature: "memory.merge", does: "write", agent: "may",
  name: { zh: "合并记忆", en: "Merge memories" },
  what: {
    zh: "把几条合成一条，留下第一条：归类、来源和说明都保留，原来的几条移走；可以撤销。调用时带上每一条看到的 revision。要另写说明，须先用 memory.get 读完每一条的说明，并交回各自的 detailsDigest。",
    en: "Makes one of several and keeps the first: what they are about, their sources and their details stay, the others go. It can be undone. Pass the revision that was seen of each. To write other details, read those of each with memory.get first and pass every detailsDigest back.",
  },
  input: shape({ entries: which, text: sentence, details: maybe(details), detailsDigests: maybe(list(readDetails, limits.atOnce)) }), output: made,
  writes: [writes(entries, { delete: true, fields: ["text", "details", "about", "since", "until", "sources", "replaces", "merged", "always"], only: { lent: [false] } })],
  refuses: refuses("empty", "two-versions", "secret", "not-several", "not-author", "unread", "details-changed", "too-much", "forgotten"),
  says: says({ zh: "合并记忆", en: "Merge" }),
  example: { input: { entries: [example, another], text: "Lin reviews on Mondays and answers by phone." } },
});

export const confirmEntries = operation({
  id: "memory.confirm", feature: "memory.sources", does: "write", agent: "may",
  name: { zh: "确认仍然成立", en: "Say that it still holds" },
  what: { zh: "来源改过或不在了，但内容仍然对时使用：记下那里现在的原话，标记随之消失。", en: "For an entry that is still true although its source was changed or is gone: keeps the words that stand there now, and the mark goes away." },
  input: shape({ entries: which }), writes: [writes(entries, { fields: ["sources"] })],
  refuses: refuses("two-versions", "secret", "forgotten", "private-source"),
  says: says({ zh: "确认仍然成立", en: "Still true" }),
  example: { input: { entries: [example] } },
});

export const renameSubject = operation({
  id: "memory.rename-subject", feature: "memory.dimensions", does: "write", agent: "may",
  name: { zh: "改维度或名字", en: "Rename a dimension or a name in it" },
  what: { zh: "一次改掉所有归在这里的记忆；新名字已经存在时两处合在一起。Agent 须带上每一条看到的 revision。", en: "Changes every entry that is about it at once; if the new name is there already, the two become one. An agent passes the revision that it saw of each." },
  input: shape({ from: subject, to: subject }), output: shape({ entries: whole(0, 1_000_000, { zh: "改了几条", en: "How many entries were changed" }) }),
  writes: [writes(entries, { fields: ["about"] })],
  refuses: refuses(...namesOf, "own-page", "own-name", "names-inside", "secret"),
  says: ({ from, to }, language) => language === "zh" ? `把归类“${from}”改为“${to}”` : `Rename "${from}" to "${to}"`,
  example: { input: { from: "Suppliers", to: "Printers" } },
});

/** What goes along. The person forgets exactly this, with the revisions that were read here. */
const tooMany = { zh: "派生的记忆太多。请先选中其中一部分总结，分次忘掉。", en: "Too many memories depend on this one. Forget some of the summaries first." };
export const checkForget = operation({
  id: "memory.check-forget", feature: "memory.forget", does: "read", agent: "may",
  name: { zh: "查看会一起忘掉什么", en: "See what would be forgotten" },
  what: { zh: "列出这些记忆和由它们总结出来的全部记忆；什么都不改。", en: "Lists these memories with all that was made from them. It changes nothing." },
  input: shape({ entries: which }),
  refuses: { "too-many": tooMany },
  output: shape({
    goes: list(shape({
      entry: key("memory"), revision: text<Revision>(20_000), text: sentence, more: flag({ zh: "还有更多说明，也会一起忘掉", en: "There is more about it, which goes too" }),
      shared: flag({ zh: "共享的记忆", en: "A shared memory" }), chosen: flag({ zh: "是选中的，不是由它总结出来的", en: "Chosen, not made from one that was" }),
    }), limits.atOnce),
    stays: list(shape({ entry: key("memory"), text: sentence, by: orNull(text(80)) }), limits.atOnce, { zh: "由它总结、但属于别人的：留下并加上标记", en: "Made from it but somebody else's: they stay and are marked" }),
  }),
  example: { input: { entries: [example] } },
});
export const forgetEntries = operation({
  id: "memory.forget", feature: "memory.forget", does: "write", agent: "asks",
  name: { zh: "忘掉", en: "Forget" },
  what: {
    zh: "移走 memory.check-forget 的 goes 列出的全部记忆，调用时带上每一条的 revision；Agent 以后不会再记下它们。做不到的地方（Git 历史、离线的设备、备份）由界面说明。",
    en: "Takes away all that `goes` of memory.check-forget lists, with the revision of each. No agent remembers it again. The interface says what can't be reached: the history of Git, devices that are offline, backups.",
  },
  input: shape({ entries: which }),
  writes: [writes(entries, { delete: true }), writes(forgotten, { create: true })],
  refuses: { ...refuses("not-author", "not-several"), "too-many": tooMany, more: { zh: "又有记忆是由它总结出来的，请重新看过再忘掉", en: "Something more was made from it meanwhile. Look at it again before you forget it" } },
  says: says({ zh: "忘掉", en: "Forget" }),
  example: { input: { entries: [example] } },
});

export const shareEntry = operation({
  id: "memory.share", feature: "memory.share", does: "reach", resumes: true, agent: "never", when: { workspace: "team" },
  name: { zh: "共享给团队空间", en: "Share with the team workspace" },
  what: { zh: "按本人看过的文字写一条大家都能看到的记忆，再移走只给自己的那条。私密的来源不会写进去。", en: "Writes an entry that everybody can read, in the words the person has seen, and then takes his private one away. Private sources are left out." },
  input: shape({ entry: it, text: sentence, details: maybe(details), about }), output: made,
  refuses: refuses("empty", "two-versions", "alone", "not-moved", "own-act"),
  says: ({ text }, language) => language === "zh" ? `与大家共享${quoted(text, language)}` : `Share ${quoted(text, language)} with everybody`,
  example: { input: { entry: example, text: "Lin reviews on Mondays.", about: ["person:gh-lin"] } },
});
export const unshareEntry = operation({
  id: "memory.unshare", feature: "memory.share", does: "reach", resumes: true, agent: "never", when: { workspace: "team" },
  name: { zh: "收回，只留给自己", en: "Keep to myself again" },
  what: { zh: "写一条只有本人能看到的记忆，再移走共享的那条。别人已经读过的收不回。", en: "Writes an entry that only the person can read and then takes the shared one away. What others have read can't be taken back." },
  input: shape({ entry: it }), output: made, refuses: refuses("two-versions", "not-moved", "not-author", "own-act"),
  says: saysOf({ zh: "收回，只留给自己", en: "Keep to myself again" }),
  example: { input: { entry: example } },
});
export const endCopy = operation({
  id: "memory.end-copy", feature: "memory.share", does: "write", agent: "asks",
  name: { zh: "移走已换地方的一份", en: "Take away the copy that moved" },
  what: { zh: "由共享和收回自己调用：另一份确实已经写好，才移走这一份。", en: "Called by sharing and taking back: this copy goes only once the other one is written." },
  input: shape({ entry: it, copy: key("memory", { zh: "已经写好的另一份", en: "The other copy, which is written" }) }),
  writes: [writes(entries, { delete: true })], refuses: refuses("not-moved"),
  says: (_, language) => language === "zh" ? "移走已换地方的一份" : "Take away the copy that moved",
  example: { input: { entry: example, copy: another } },
});
export const lendEntries = operation({
  id: "memory.lend", feature: "memory.lend", does: "write", agent: "never", when: { workspace: "team" },
  name: { zh: "允许用在别人能看到的回答里", en: "Let answers that others read use it" },
  what: { zh: "记忆仍然只有本人能看到，但在共享的笔记和评论里提问时，Agent 也可以用它；随时可以收回。", en: "The entry stays readable for its person alone, but his agent may use it for a question in a shared note or comment. He can take that back at any time." },
  input: shape({ entries: which, lent: entries.fields.lent }), writes: [writes(entries, { fields: ["lent"] })],
  says: ({ entries, lent }, language, nameOf) => says(lent ? { zh: "也可用在别人能看到的回答里", en: "Use also where others read" } : { zh: "只用在自己的提问里", en: "Use only where nobody else reads" })({ entries }, language, nameOf),
  example: { input: { entries: [example], lent: true } },
});

const onDay = maybe(day({ zh: "按哪一天算是否成立；不写就是今天", en: "The day for which it is asked; without it today" }));
const named = shape({ about: subject, in: text(limits.subject, { zh: "哪个维度", en: "The dimension" }), name: text(limits.title, { zh: "显示的名称", en: "The name that is shown" }) });
export const entryShown = shape({
  entry: key("memory"), revision: text<Revision>(20_000), text: sentence, about: list(named, limits.about), since: orNull(since), until: orNull(until),
  holds: flag({ zh: "这一天成立", en: "It holds on that day" }), always, shared: flag({ zh: "工作空间里的人都能看到", en: "Everybody in the workspace can read it" }), lent: entries.fields.lent,
  by: orNull(text(80, { zh: "谁记下的", en: "Who wrote it down" })), agent: flag({ zh: "由 Agent 记下，不是本人写的", en: "An agent remembered it, not the person himself" }),
  at: orNull(text(40, { zh: "什么时候记下的", en: "When it was written down" })),
  sources: list(shape({ at, title: source.fields.title, words: orNull(quote), state: one(standings) }), limits.sources),
  look: flag({ zh: "来源改过或不在了，需要看一眼", en: "A source was changed or is gone, so somebody should look" }), more: flag({ zh: "还有说明没有放在这里；要读或要替换它，先用 memory.get", en: "It has details that aren't shown here; read them with memory.get, also before replacing them" }),
});
export type EntryShown = Of<typeof entryShown>;

export const listEntries = operation({
  id: "memory.list", feature: "memory.look-up", does: "read", agent: "may",
  name: { zh: "查阅记忆", en: "Look things up in memory" },
  what: { zh: "按文字、归类和日期查找记忆，每条带有来源、起止日期和记下它的人；先是总结，再是一定带上的，然后新的在前。", en: "Finds memories by words, by what they are about and by day, each with its source, its days and who wrote it down; summaries come first, then what always goes along, then the latest." },
  input: shape({
    search: maybe(text(200, { zh: "内容、归类或来源里的文字", en: "Words in the entry, in what it is about or in its source" })), about: maybe(subject), on: onDay,
    only: maybe(one({
      holds: { zh: "当天成立的", en: "What holds on that day" }, ended: { zh: "已经结束的", en: "What has ended" },
      coming: { zh: "以后才开始的", en: "What begins later" }, look: { zh: "来源有变化的", en: "What has a changed source" },
      agents: { zh: "成立的，由 Agent 记下的", en: "What holds and was remembered by an agent" }, all: { zh: "全部", en: "All of it" },
    }, { zh: "不写就是当天成立的", en: "Without it: what holds on that day" })),
    scope: maybe(one({ mine: { zh: "仅自己", en: "Only mine" }, shared: { zh: "已共享", en: "Shared" } })),
    limit: maybe(whole(1, limits.page, { zh: "最多几条，默认 50", en: "How many at most, 50 unless said otherwise" })), after: maybe(text(400, { zh: "上一次回答中的 more", en: "`more` of the answer before" })),
  }),
  output: shape({ entries: list(entryShown, limits.page), more: orNull(text(400)) }),
  example: { input: { about: "people/Lin" } },
});
export const listSubjects = operation({
  id: "memory.list-subjects", feature: "memory.look-up", does: "read", agent: "may",
  name: { zh: "查看记忆涉及哪些方面", en: "See what memory is about" },
  what: {
    zh: "列出所有维度和其中的名字，以及各有几条；维度本身算上其中的全部，月份算上在那时开始或结束的。查阅之前先看这里，新的内容尽量归到已有的名字下。",
    en: "Lists the dimensions and the names in them, with how many entries each has. A dimension counts all in it, a month also what began or ended then. Read it before looking something up, and put new things under a name that is there already.",
  },
  input: shape({ on: onDay }),
  output: shape({
    subjects: list(shape({ ...named.fields, holds: whole(0, 1_000_000, { zh: "成立的有几条", en: "How many hold" }), ended: whole(0, 1_000_000, { zh: "已经结束的有几条", en: "How many have ended" }), coming: whole(0, 1_000_000, { zh: "以后才开始的有几条", en: "How many begin later" }) }), 20_000),
    holds: whole(0, 1_000_000), ended: whole(0, 1_000_000), coming: whole(0, 1_000_000), look: whole(0, 1_000_000, { zh: "来源有变化的有几条", en: "How many have a changed source" }),
  }),
  example: { input: {} },
});
export const getEntry = operation({
  id: "memory.get", feature: "memory.look-up", does: "read", agent: "may",
  name: { zh: "读取一条记忆", en: "Read one memory" },
  what: { zh: "给出一条记忆的全部内容和说明、之前与之后的情况，以及由它总结出来的记忆。", en: "Gives one entry whole with its details, what held before and after it, and what was made from it." },
  input: shape({ entry: it, on: onDay }),
  output: shape({
    ...entryShown.fields, details, detailsDigest: readDetails, before: list(entryShown, limits.sources), next: list(key("memory"), limits.sources, { zh: "之后的情况", en: "What held after it" }),
    after: list(key("memory"), limits.atOnce, { zh: "由它总结出来的", en: "What was made from it" }),
  }),
  refuses: { missing: { zh: "找不到这条记忆", en: "This memory can't be found" } },
  example: { input: { entry: example } },
});
export const listFitting = operation({
  id: "memory.list-fitting", feature: "memory.along", does: "read", agent: "may",
  name: { zh: "找出与提问相关的记忆", en: "Find what fits a question" },
  what: { zh: "只在本机按规则挑选，不调用模型：先是一定带上的，再是同一项目、同一个人、同一位置的，最后是文字相近的。", en: "Chosen on this device by rule, without a model: first what always goes along, then what is about the same project, person or place, then what shares its words." },
  input: shape({
    words: text(limits.question, { zh: "提问的文字", en: "The words of the question" }),
    chosen: maybe(list(key("memory"), 1_000, { zh: "只按指定的顺序取这些记忆，不再自动匹配", en: "Use only these entries in the given order instead of matching automatically" })),
    near: list(text(limits.address), limits.near, { zh: "为它读取的位置和条目，以及提到的人，如 project:编号、person:编号", en: "The places and items that are read for it and the people it names, such as project:ID and person:ID" }),
    on: onDay, most: maybe(whole(1, 40, { zh: "最多几条，默认 12", en: "How many at most, 12 unless said otherwise" })),
  }),
  output: shape({ entries: list(entryShown, 40), left: whole(0, 1_000_000, { zh: "也相关、但没有放下的有几条", en: "How many more would fit but had no room" }) }),
  example: { input: { words: "Who prints the labels for Atlas?", near: ["project:p4h8rs2k"] } },
});

const shownNow = shape({ shown: one({ here: { zh: "已显示", en: "Shown" }, offered: { zh: "已提示，等本人打开", en: "Offered; the person opens it" } }) });
export const openMemory = operation({
  id: "memory.open", feature: "memory.browse", does: "read", agent: "may",
  name: { zh: "打开记忆", en: "Open Memory" },
  what: { zh: "打开记忆页面，可以停在一个人、一个项目、一段时间或自己的维度上。", en: "Opens the page Memory, at a person, a project, a stretch of time or a dimension of one's own if wanted." },
  input: shape({ about: maybe(subject), only: maybe(one(["ended", "look", "agents"], { zh: "已经结束的、来源有变化的，或 Agent 记下的", en: "What has ended, what has a changed source, or what agents have remembered" })) }), output: shownNow,
  example: { input: { about: "project:p4h8rs2k" } },
});
export const rememberThis = operation({
  id: "memory.open-new", feature: "memory.write", does: "read", agent: "may",
  name: { zh: "记住这个", en: "Remember this" },
  what: { zh: "打开一条空白记忆，填好选中的文字和它的来源；本人看过并按下之前什么都不写入。", en: "Opens an empty memory with the selected words and their source filled in. Nothing is written before the person has read it and pressed the button." },
  input: shape({
    path: maybe(text(1_100, { zh: "哪篇笔记；选中了文字就取选中的", en: "Which note; what is selected in it is taken" })),
    item: maybe(text<Key>(400, { zh: "或哪条评论、任务、决策、消息、回答", en: "Or which comment, task, decision, message or answer" })), about: maybe(about),
  }), output: shownNow,
  refuses: { nothing: { zh: "这里没有可以记住的文字", en: "There are no words here to remember" } },
  example: { input: { path: "Projects/Delta.md" } },
});
export const setLook = operation({
  id: "memory.set-look", feature: "memory.sources", does: "write", silent: true, agent: "may",
  name: { zh: "记下来源的状态", en: "Keep how a source stands" },
  what: { zh: "由 Orbit 自己调用，只留在这台设备：来源的文件改过之后重新核对一次。", en: "Called by Orbit itself and kept on this device: looks at a source again once its file has changed." },
  input: shape({ looks: list(shape({ look: key("look"), ...looks.fields }), limits.atOnce) }),
  writes: [writes(looks, { create: true, fields: ["is", "read"] })],
  refuses: { "not-allowed": { zh: "只能由本机核对来源", en: "Only this device can record source checks" } },
});

const settingPlace = { for: "person", agent: "asks", at: "agents/answers" } as const;
export const goesAlong = setting({
  id: "memory.along", feature: "memory.along", ...settingPlace, level: "main", order: 50, type: flag(), normal: true,
  name: { zh: "提问附带的记忆", en: "Memories sent with questions" },
  what: { zh: "向 Agent 提问时，带上几条相关的记忆；回答下方会列出用到了哪些。", en: "A few memories that fit go along when you ask an agent; below the answer you see which." },
  words: [{ zh: "记住 了解我 偏好 上下文", en: "remember knows me preferences context" }],
  says: { on: { zh: "提问时{带上相关记忆}。", en: "Fitting memories {go along} with a question." }, off: { zh: "提问时{不带记忆}。", en: "Questions go out {without memories}." } },
});
export const remembersItself = setting({
  id: "memory.by-itself", feature: "memory.by-itself", ...settingPlace, level: "main", order: 60, type: flag(), normal: true,
  name: { zh: "Agent 的自动记忆", en: "Automatic memories of agents" },
  what: { zh: "回答你的问题时，Agent 会记下以后还用得上的事，只有你能看到；回答下方会说明，随时可以撤销。", en: "Agents can privately remember useful details as they answer; you can see and undo each addition below the answer." },
  words: [{ zh: "自动记住 学习", en: "automatic memory learn" }],
  says: { on: { zh: "Agent {会自动记下}以后用得上的事。", en: "Agents {remember by themselves} what will matter later." }, off: { zh: "Agent {不自动记忆}。", en: "Agents {remember nothing} by themselves." } },
});
export const mostAlong = setting({
  id: "memory.most-along", feature: "memory.along", ...settingPlace, at: "agents/chat", level: "advanced", order: 20, type: whole(1, 40), normal: limits.along,
  name: { zh: "附带记忆的数量上限", en: "Most memories per question" },
  what: { zh: "设置一次提问最多附带的记忆条数。条数越多，内容越完整，费用也越高。", en: "Sets how many memories may go along with one question. More of them give more context and cost more." },
  words: [{ zh: "记忆 数量 上限 提问", en: "memories per question maximum limit" }],
  says: { some: { zh: "一次提问最多带上{<n> 条记忆}。", en: "At most {<n|memory|memories>} can go along with one question." } },
});

const on = itemKind("memory"), f = entries.fields;
type Seen = { readonly key: MemoryKey; readonly revision: Revision };
const set = ({ key, revision }: Seen, values: Of<typeof updateEntry.input>["set"]) => act(updateEntry, { entry: key, set: values }, [revision]);
export const memoryItem = on.item({
  name: { zh: "记忆", en: "Memory" }, icon: "brain", addLabel: { zh: "补充信息", en: "Add details" },
  fields: {
    text: on.field(f.text, { name: { zh: "记住什么", en: "What to remember" }, in: "title", write: (one, text) => set(one, { text: text ?? "" }) }),
    since: on.field(f.since, { name: { zh: "从哪天起", en: "Since" }, in: "sentence", write: (one, since) => set(one, { since }) }),
    until: on.field(f.until, { name: { zh: "到哪天为止", en: "Until" }, in: "sentence", write: (one, until) => set(one, { until }) }),
    about: on.field(f.about, { name: { zh: "归类", en: "About" }, in: "facts", write: (one, about) => set(one, { about: about ?? {} }) }),
    always: on.field(f.always, { name: { zh: "一定带上", en: "Always goes along" }, in: "facts", shown: "set", write: (one, always) => set(one, { always: always ?? false }) }),
    lent: on.field(f.lent, { name: { zh: "可用于共享的回答", en: "Used where others read" }, in: "facts", for: "team", write: ({ key, revision }, lent) => act(lendEntries, { entries: [key], lent: lent ?? false }, [revision]) }),
    details: on.field(f.details, {
      name: { zh: "说明", en: "Details" }, in: "text", shown: "set",
      write: ({ key, revision, was }, details) => act(updateEntry, { entry: key, set: { details: String(details ?? "") }, ...(was !== undefined && { detailsDigest: digest(was) }) }, [revision]),
    }),
    sources: on.field(f.sources, { name: { zh: "来源", en: "Source" }, in: "rows" }),
    replaces: on.field(f.replaces, { name: { zh: "之前的情况", en: "Before that" }, in: "rows" }),
  },
  sentences: [
    { has: ["since", "until"], words: { zh: "从{since}起，到{until}为止。", en: "Starts on {since}, ends on {until}." } },
    { has: ["since"], words: { zh: "从{since}起。", en: "Starts on {since}." } },
    { has: ["until"], words: { zh: "到{until}为止。", en: "Ends on {until}." } },
    { words: { zh: "", en: "" } },
  ],
  parts: {
    details: on.part({ name: { zh: "说明", en: "Details" }, place: "centre", order: 100, as: "text", empty: { zh: "补充说明（可选）", en: "Details (optional)" } }),
    sources: on.part({ name: { zh: "来源", en: "Source" }, place: "centre", order: 110, as: "own", empty: { zh: "本人写下的", en: "Written down by the person himself" } }),
    replaces: on.part({ name: { zh: "之前的情况", en: "Before that" }, place: "folded", order: 120, as: "rows" }),
    made: on.part({ name: { zh: "由它总结出来的", en: "Made from it" }, place: "folded", order: 130, as: "rows" }),
  },
  creates: {
    by: createEntry, name: { zh: "写下一条记忆", en: "Write down a memory" }, needs: ["text"], asks: { zh: "要记住什么？", en: "What should be remembered?" }, missing: { zh: "写下一句话就能记住。", en: "One sentence is enough." },
    act: (values: Of<typeof createEntry.input>) => act(createEntry, values, []), made: ({ entry }: Of<typeof createEntry.output>) => entry,
  },
});

export const memoryPage = view({
  id: "memory.page", feature: "memory.browse", name: { zh: "记忆", en: "Memory" }, icon: "brain", place: "main", rank: 70, input: openMemory.input,
});

export const memoryModule = contract({
  id: "memory", name: { zh: "记忆", en: "Memory" },
  what: { zh: "记住关于人、项目、时间和其他方面值得知道的事，每条都有来源，提问时交给你的 Agent。", en: "Keeps what is worth knowing about people, projects, times and more, each with its source, and hands it to your agent when you ask." },
  needs: [detailModule], reads: [projects, registeredFiles, comments, threads, chats, turns, tasks, decisions, requests],
  collections: [entries, forgotten, looks],
  operations: { checkForget, confirmEntries, createEntry, endCopy, forgetEntries, getEntry, lendEntries, listEntries, listFitting, listSubjects, mergeEntries, openMemory, rememberThis, renameSubject, replaceEntry, setLook, shareEntry, unshareEntry, updateEntry },
  settings: [goesAlong, remembersItself, mostAlong],
  gives: [
    give(beside, { id: "memory.along", feature: "memory.along", data: {} }),
    give(belowAnswer, { id: "memory.below", feature: "memory.by-itself", data: { order: 20 } }),
    give(below, { id: "memory.comment", feature: "memory.write", data: {} }),
    command(openBlank, { id: "memory.create", name: { zh: "新建记忆", en: "New memory" }, input: { by: createEntry.id }, icon: "brain" }),
    give(items, { id: "memory.item", feature: "detail.item", data: memoryItem }),
    give(parts, { id: "memory.on-item", feature: "memory.in-item", data: { on: ["task", "project"], name: memoryPage.name, place: "folded", order: 170, as: "own" } }),
    command(openMemory, { icon: "brain" }),
    command(rememberThis, { needs: "note", icon: "brain" }),
    memoryPage,
    way("menu", rememberThis, { id: "memory.remember-here", at: "editor", group: "change", icon: "brain" }),
  ],
  labels: dimensions,
  skill: {
    zh: "回答涉及某个人、项目或以前的约定时，先用 memory.list-subjects 看看记得什么，再用 memory.list 查阅，不要让本人重复说过的事。已经结束的记忆只说明过去；look 为真时，先去来源核对；more 为真时，用 memory.get 读完再改说明。本人说出以后还用得上的事（偏好、约定、谁负责什么、为什么这样定）时，用 memory.create 记下，一次一件，写完整的一句话，归到已有的名字下，注明来源并照抄原话，再在回答里接着说正事。事情变了用 memory.replace，原来记错了用 memory.update。不要记猜测、一时的状态、健康和家庭等私事，也不要记密码；本人撤销过的不再记。",
    en: "When an answer touches a person, a project or an earlier arrangement, first see with memory.list-subjects what is remembered and look it up with memory.list, so that the person needn't say things twice. An entry that has ended only tells the past; where look is true, check its source first; where more is true, read it whole with memory.get before you change its details. When the person says something that will still matter later (a preference, an arrangement, who does what, why something was settled so), keep it with memory.create: one thing at a time, as a whole sentence, under a name that is there already, with the source and its exact words; then go on with the answer. If the matter has changed use memory.replace, and if it was wrong from the start memory.update. Never keep guesses, passing states, private matters such as health or family, or passwords, nor again what the person took back.",
  },
});
