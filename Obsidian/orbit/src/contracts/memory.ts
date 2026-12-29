import { act, detailModule, itemKind, items, openNew as openBlank } from "./detail.ts";
import { projects } from "./project.ts";
import {
  collection, command, contract, day, digest, each, flag, give, key, list, long, maybe, one, operation, orNull, patch, setting, shape, text, view, way, whole, writes,
} from "../kernel/index.ts";
import type { Contract, Key, Language, Name, Of, Rec, Revision } from "../kernel/index.ts";

export type MemoryKey = Key<"memory">;
export type ProposalKey = Key<"proposal">;
/** `along`: entries that go with one question; `waiting`: proposals that may wait at once, at most `each` from one answer and `day` in a day. */
export const memoryLimits = { words: 300, details: 4_000, about: 8, subject: 120, sources: 20, address: 2_000, title: 200, quote: 400, atOnce: 500, page: 200, waiting: 50, each: 5, day: 20, along: 12, near: 200, question: 20_000 } as const;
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

/** How a source stands on this device. The quoted words decide it: `same` while they still stand at their place. */
export const standings = {
  same: { zh: "原话还在那里", en: "The words still stand there" }, changed: { zh: "那里的原话已经改过", en: "The words there have changed" },
  gone: { zh: "那个位置已经不在了", en: "That place is gone" }, "not-here": { zh: "还没有同步到这台设备", en: "Not on this device yet" },
} as const satisfies Record<string, Name>;
export type Standing = keyof typeof standings;

const at = text(limits.address, {
  zh: "来源的位置：笔记或其中的块（docmodel.get 给出的 at）、评论、任务、决策、消息、对话中的一条，另一条记忆，或网址",
  en: "Where it comes from: a note or a block of it as docmodel.get names it, a comment, task, decision, message, an entry of a chat, another memory, or a web address",
});
const quote = text(limits.quote, { zh: "那里的原话，照抄", en: "The exact words that stand there" });
const source = shape({ at, title: text(limits.title, { zh: "那个位置当时叫什么", en: "What that place was called then" }), words: maybe(quote), gone: maybe(flag({ zh: "位置已不在，本人确认过仍然成立", en: "The place is gone, and the person has said that it still holds" })) });
export type Source = Of<typeof source>;

const sentence = text(limits.words, { zh: "一件事，用一两句完整的话写清楚", en: "One thing, in a plain sentence or two" });
const details = text(limits.details, { zh: "更多说明，Markdown；总结写在这里", en: "More about it, in Markdown; a summary stands here" });
const about = each(subject, limits.about, { zh: "归在哪里", en: "What it is about" });
const since = day({ zh: "从哪天起成立", en: "The first day on which it holds" }), until = day({ zh: "到哪天为止，含当天", en: "The last day on which it holds" });
const sources = each(source, limits.sources, one => one.at, { zh: "来源", en: "Where it comes from" });
const always = flag({ zh: "只要问到它所归的人或事就一定带上；没有归类的，每次提问都带上", en: "Goes along with every question about its people or things; without any, with every question" });

/**
 * What a person has confirmed. Always made with `{ private: true }`, alone as well, so that nobody gets it by joining the workspace later; `memory.share` alone makes one that all can read.
 * An entry with another one among its `sources` rests on it, as a summary does. `lent` is the field of core/lent-rows: a run may use the entry where others read the answer.
 */
export const entries = collection({
  id: "memory.entries", feature: "memory.browse", name: { zh: "记忆", en: "Memories" }, key: { key: key("memory") }, shownAs: "text",
  fields: {
    text: sentence, details: long(limits.details, details.says), about, since: maybe(since), until: maybe(until), sources,
    replaces: each(key("memory"), limits.sources, { zh: "之前的情况是哪几条", en: "The entries that held before it" }), always, lent: flag({ zh: "也可以用在别人能看到的回答里", en: "May also be used where others read the answer" }),
  },
  quiet: ["always"], furthest: { lent: [true, false] },
});
export type Memory = Rec<typeof entries>;
export const holdsOn = ({ since, until }: Pick<Memory, "since" | "until">, today: string): boolean => (!since || since <= today) && (!until || until >= today);
/** The entries that this one was made from. When one of them is forgotten, this one goes too. */
export const restsOn = ({ sources }: Pick<Memory, "sources">): readonly MemoryKey[] => sources.flatMap(({ at }) => at.startsWith("memory:") ? [at as MemoryKey] : []);

/**
 * What an agent would remember. Private, in a collection of its own, so that nothing that reads `entries` can take one for a fact. It waits until it is `closed`, which empties its words too.
 * It is never deleted: an operation that may delete needs a revision that was seen in each of its collections, and forgetting an entry may find no proposal.
 * A run whose answer others read may put something here, alone in its act, and always hears `waiting` (core/lent-rows, which gets `each` and `day` as its bounds). So the key is random, and doubles are found when the person looks.
 */
export const proposals = collection({
  id: "memory.proposals", feature: "memory.propose", name: { zh: "建议记住的事", en: "Proposed memories" }, key: { key: key("proposal") }, shownAs: "text",
  fields: {
    text: sentence, details: long(limits.details, details.says), about, since: maybe(since), until: maybe(until), sources,
    instead: maybe(key("memory", { zh: "要更正或结束哪一条", en: "The entry that it would correct or end" })), request: maybe(key("request", { zh: "来自哪个请求的回答", en: "The request whose answer it came with" })),
    asker: maybe(text(80, { zh: "那次是谁问的；取自请求，不取自 Agent；不写就是本人", en: "Who asked then: taken from the request, never from the agent; without it the person himself" })),
    closed: maybe(one({ kept: { zh: "已记住", en: "Kept" }, declined: { zh: "不用记", en: "Declined" }, dropped: { zh: "来源已被忘掉", en: "Its source was forgotten" } })),
  },
});
export type Proposal = Rec<typeof proposals>;

/**
 * What was forgotten or declined, as digests only: of the words, and of each place with the words quoted there. Whatever has such a trace isn't proposed again, until the person himself writes it down (`lifted`).
 * The digest is a field and no key: a key can't be used a second time, but the same thing can be forgotten a second time.
 */
export const forgotten = collection({
  id: "memory.forgotten", feature: "memory.forget", name: { zh: "不再建议的事", en: "Not to be proposed again" }, key: { key: key("forgotten") },
  fields: { trace: text(40), declined: flag({ zh: "只是不用记，并没有记过", en: "Declined, never remembered" }), lifted: flag({ zh: "本人后来又写下了它", en: "The person has written it down again since" }) },
});
export const traceOf = (words: string, at = ""): string => digest(JSON.stringify([at, plainWords(words).toLowerCase()]));

/** How a quoted place stood when this device last looked. A file is read again only once it is newer than `read`. */
export const looks = collection({
  id: "memory.looks", feature: "memory.sources", name: { zh: "来源在本机的状态", en: "Sources as this device sees them" }, place: "device", most: 20_000,
  key: { key: key("look") }, fields: { is: one(standings), read: whole(0, Number.MAX_SAFE_INTEGER) },
});
export const lookOf = ({ at, words }: Pick<Source, "at" | "words">): Key<"look"> => `look:${digest(JSON.stringify([at, words ?? ""]))}`;

export const memoryRefusals = {
  empty: { zh: "请写下要记住的事", en: "Write down what should be remembered" },
  backwards: { zh: "结束的日子不能早于开始的日子", en: "It can't end before it begins" },
  "two-versions": { zh: "这条记忆有两个版本，请先选定一个", en: "There are two versions of this memory. Choose one first" },
  secret: { zh: "这像是密码或密钥。记忆会随提问发给模型，所以没有记下", en: "This looks like a password or key. Memories go to a model with your questions, so it was not kept" },
  alone: { zh: "这个工作空间里只有你一个人，没有人可以共享", en: "You are alone in this workspace, so there is nobody to share it with" },
  "own-page": { zh: "成员和项目请在各自的页面改名", en: "Members and projects are renamed on their own pages" },
  "no-source": { zh: "请写明来源，并照抄那里的原话", en: "Say where it comes from, with the exact words that stand there" },
  "not-there": { zh: "来源那里没有这些原话", en: "These words don't stand at that place" },
  forgotten: { zh: "本人已经让它被忘掉，或说过不用记", en: "The person let this be forgotten, or said that it needn't be remembered" },
  full: { zh: "已有 50 条建议在等本人处理", en: "Fifty proposals wait for the person already" },
  enough: { zh: "这次回答或者今天的建议已经够多了", en: "This answer or this day has brought enough proposals" },
  "not-wanted": { zh: "本人关闭了 Agent 的建议", en: "The person has switched proposals off" },
  "not-moved": { zh: "另一份还没有写好，这一份先留着", en: "The other copy isn't written yet, so this one stays" },
} as const satisfies Record<string, Name>;
const refuses = <const K extends keyof typeof memoryRefusals>(...codes: K[]) => Object.fromEntries(codes.map(code => [code, memoryRefusals[code]])) as Pick<typeof memoryRefusals, K>;

/** Who may do what to an entry that the workspace shares. `about`: the member that it is about. A private entry is its owner's alone; the kernel sees to that. */
export const sharedRights = {
  correct: ["member"], forget: ["author", "about", "maintainer"], unshare: ["author"],
} as const satisfies Record<string, readonly ("member" | "author" | "about" | "maintainer")[]>;

const it = key("memory", { zh: "哪一条记忆", en: "Which memory" });
const which = list(key("memory"), limits.atOnce, { zh: "哪些记忆", en: "Which memories" });
const proposal = key("proposal", { zh: "哪一条建议", en: "Which proposal" });
const made = shape({ entry: key("memory") });
const given = { details: maybe(details), about: maybe(about), since: maybe(since, { zh: "从哪天起成立；不写就是今天", en: "The first day on which it holds; without it today" }), until: maybe(until), sources: maybe(sources) };
const quoted = (words: string, language: Language): string => language === "zh" ? `“${words}”` : `"${words}"`;
type Said = { readonly entries: readonly string[] };
const says = (verb: Name) => ({ entries }: Said, language: Language, nameOf: (key: string) => string): string =>
  `${verb[language]}${language === "zh" ? "：" : ": "}${entries.map(nameOf).join(language === "zh" ? "；" : "; ")}`;
const saysOf = (verb: Name) => ({ entry }: { readonly entry: string }, language: Language, nameOf: (key: string) => string): string => says(verb)({ entries: [entry] }, language, nameOf);
const example = "memory:k7m2q9xd4p", another = "memory:t4w8zc2n6h";

export const createEntry = operation({
  id: "memory.create", feature: "memory.write", does: "write", agent: "asks",
  name: { zh: "写下一条记忆", en: "Write down a memory" },
  what: {
    zh: "记下一件值得知道的事，只有本人能看到；同一句话不会记两遍。Agent 只在本人明确要求记住时使用，自己注意到的用 memory.propose。",
    en: "Keeps one thing that is worth knowing, for this person alone; the same sentence is never kept twice. An agent uses it only when the person asks to have something remembered; what it noticed itself it proposes with memory.propose.",
  },
  input: shape({ text: sentence, ...given, always: maybe(always), shared: maybe(flag({ zh: "让这个工作空间里的每个人都能看到；不写就只有本人", en: "Lets everybody in this workspace read it; without it only the person himself" })) }),
  output: shape({ entry: key("memory"), already: flag({ zh: "之前已经记下", en: "It was there before" }) }),
  writes: [writes(entries, { create: true }), writes(forgotten, { fields: ["lifted"] })],
  refuses: refuses("empty", "backwards", "secret", "alone"),
  says: ({ text }, language) => language === "zh" ? `记住${quoted(text, language)}` : `Remember ${quoted(text, language)}`,
  example: { input: { text: "North Press prints the labels, because Lotus Print can't deliver before April.", about: ["project:p4h8rs2k", "Suppliers/North Press"] } },
});

export const updateEntry = operation({
  id: "memory.update", feature: "memory.correct", does: "write", agent: "asks",
  name: { zh: "更正记忆", en: "Correct a memory" },
  what: { zh: "改写内容、归类、起止日期或来源；以前的写法留在历史里。事情本身变了用 memory.replace。", en: "Changes the words, what it is about, its days or sources; the earlier wording stays in the history. If the matter itself has changed, use memory.replace." },
  input: shape({ entry: it, set: patch(entries, ["text", "details", "about", "since", "until", "sources", "always"]) }),
  writes: [writes(entries, { fields: ["text", "details", "about", "since", "until", "sources", "always"] })],
  refuses: refuses("empty", "backwards", "two-versions", "secret"),
  says: saysOf({ zh: "更正记忆", en: "Correct" }),
  example: { input: { entry: example, set: { until: "2027-01-04" } } },
});

export const replaceEntry = operation({
  id: "memory.replace", feature: "memory.now", does: "write", agent: "asks",
  name: { zh: "记下现在的情况", en: "Say what holds now" },
  what: { zh: "事情变了时使用：原来的一条到前一天为止，新的一条从这一天起，前后都还看得到。原来就记错了用 memory.update。", en: "For something that has changed: the old entry ends the day before, the new one begins on this day, and both can be read in their order. If it was wrong from the start, use memory.update." },
  input: shape({ entry: it, text: sentence, ...given }), output: made,
  writes: [writes(entries, { create: true, fields: ["until"] })],
  refuses: refuses("empty", "backwards", "two-versions", "secret"),
  says: ({ entry, text }, language, nameOf) => language === "zh" ? `把${quoted(nameOf(entry), language)}改为现在的情况${quoted(text, language)}` : `Instead of ${quoted(nameOf(entry), language)} it now holds that ${quoted(text, language)}`,
  example: { input: { entry: example, text: "Ann leads Atlas.", since: "2027-01-01" } },
});

export const mergeEntries = operation({
  id: "memory.merge", feature: "memory.merge", does: "write", agent: "asks",
  name: { zh: "合并记忆", en: "Merge memories" },
  what: { zh: "把几条合成一条：归类和来源都保留，原来的几条移走；可以撤销。调用时带上每一条看到的 revision。", en: "Makes one of several: what they are about and their sources stay, the others go. It can be undone. Pass the revision that was seen of each." },
  input: shape({ entries: which, text: sentence, details: maybe(details) }), output: made,
  writes: [writes(entries, { delete: true, fields: ["text", "details", "about", "since", "until", "sources", "replaces", "always"] })],
  refuses: { ...refuses("empty", "two-versions", "secret"), "not-several": { zh: "请选两条以上，并且都是只给自己的，或都是共享的", en: "Choose two or more, all of them private or all of them shared" } },
  says: says({ zh: "合并记忆", en: "Merge" }),
  example: { input: { entries: [example, another], text: "Lin reviews on Mondays and answers by phone." } },
});

export const confirmEntries = operation({
  id: "memory.confirm", feature: "memory.sources", does: "write", agent: "asks",
  name: { zh: "确认仍然成立", en: "Say that it still holds" },
  what: { zh: "来源改过或不在了，但内容仍然对时使用：记下那里现在的原话，标记随之消失。", en: "For an entry that is still true although its source was changed or is gone: keeps the words that stand there now, and the mark goes away." },
  input: shape({ entries: which }), writes: [writes(entries, { fields: ["sources"] })],
  refuses: refuses("two-versions"),
  says: says({ zh: "确认仍然成立", en: "Still true" }),
  example: { input: { entries: [example] } },
});

export const renameSubject = operation({
  id: "memory.rename-subject", feature: "memory.dimensions", does: "write", agent: "asks",
  name: { zh: "改维度或名字", en: "Rename a dimension or a name in it" },
  what: { zh: "一次改掉所有归在这里的记忆；新名字已经存在时两处合在一起。", en: "Changes every entry that is about it at once; if the new name is there already, the two become one." },
  input: shape({ from: subject, to: subject }), output: shape({ entries: whole(0, limits.atOnce, { zh: "改了几条", en: "How many entries were changed" }) }),
  writes: [writes(entries, { fields: ["about"] })],
  refuses: refuses("empty", "own-page"),
  says: ({ from, to }, language) => language === "zh" ? `把归类“${from}”改为“${to}”` : `Rename "${from}" to "${to}"`,
  example: { input: { from: "Suppliers", to: "Printers" } },
});

/** What the dialog shows. The person forgets exactly this, with the revisions that he saw. */
export const checkForget = operation({
  id: "memory.check-forget", feature: "memory.forget", does: "read", agent: "may",
  name: { zh: "查看会一起忘掉什么", en: "See what would be forgotten" },
  what: { zh: "列出这些记忆和由它们总结出来的全部记忆，以及同一来源的建议有几条；什么都不改。", en: "Lists these memories with all that was made from them, and how many proposals share their source. It changes nothing." },
  input: shape({ entries: which }),
  output: shape({
    goes: list(shape({ entry: key("memory"), revision: text<Revision>(20_000), text: sentence, chosen: flag({ zh: "是选中的，不是由它总结出来的", en: "Chosen, not made from one that was" }) }), limits.atOnce),
    proposals: whole(0, limits.waiting, { zh: "一起放弃几条建议", en: "Proposals that go too" }),
    stays: list(shape({ entry: key("memory"), text: sentence, by: orNull(text(80)) }), limits.atOnce, { zh: "由它总结、但属于别人的：留下并加上标记", en: "Made from it but somebody else's: they stay and are marked" }),
  }),
  example: { input: { entries: [example] } },
});
export const forgetEntries = operation({
  id: "memory.forget", feature: "memory.forget", does: "write", agent: "asks",
  name: { zh: "忘掉", en: "Forget" },
  what: {
    zh: "移走 memory.check-forget 的 goes 列出的全部记忆，调用时带上每一条的 revision；同一来源的建议一起放弃，以后不再建议。做不到的地方（Git 历史、离线的设备、备份）由界面说明。",
    en: "Takes away all that `goes` of memory.check-forget lists, with the revision of each. Proposals from the same source go too, and nothing of it is proposed again. The interface says what can't be reached: the history of Git, devices that are offline, backups.",
  },
  input: shape({ entries: which }),
  writes: [writes(entries, { delete: true }), writes(proposals, { fields: ["text", "details", "sources", "closed"] }), writes(forgotten, { create: true })],
  refuses: { more: { zh: "又有记忆是由它总结出来的，请重新看过再忘掉", en: "Something more was made from it meanwhile. Look at it again before you forget it" } },
  says: says({ zh: "忘掉", en: "Forget" }),
  example: { input: { entries: [example] } },
});

export const shareEntry = operation({
  id: "memory.share", feature: "memory.share", does: "reach", agent: "never", when: { workspace: "team" },
  name: { zh: "共享给团队空间", en: "Share with the team workspace" },
  what: { zh: "按本人看过的文字写一条大家都能看到的记忆，再移走只给自己的那条。私密的来源不会写进去。", en: "Writes an entry that everybody can read, in the words the person has seen, and then takes his private one away. Private sources are left out." },
  input: shape({ entry: it, text: sentence, details: maybe(details), about }), output: made,
  refuses: refuses("empty", "two-versions", "alone"),
  says: ({ text }, language) => language === "zh" ? `与大家共享${quoted(text, language)}` : `Share ${quoted(text, language)} with everybody`,
  example: { input: { entry: example, text: "Lin reviews on Mondays.", about: ["person:gh-lin"] } },
});
export const unshareEntry = operation({
  id: "memory.unshare", feature: "memory.share", does: "reach", agent: "never", when: { workspace: "team" },
  name: { zh: "收回，只留给自己", en: "Keep to myself again" },
  what: { zh: "写一条只有本人能看到的记忆，再移走共享的那条。别人已经读过的收不回。", en: "Writes an entry that only the person can read and then takes the shared one away. What others have read can't be taken back." },
  input: shape({ entry: it }), output: made, refuses: refuses("two-versions"),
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

export const proposeEntry = operation({
  id: "memory.propose", feature: "memory.propose", does: "write", agent: "may",
  name: { zh: "建议记住", en: "Propose to remember" },
  what: {
    zh: "提出一件以后还用得上的事，等本人按一次才算数。必须写明来源并照抄原话；内容要更正或已经结束时，用 instead 指明是哪一条。",
    en: "Proposes one thing that will still matter later; it counts only once the person has pressed Remember. The source and its exact words are required. To correct an entry or to say that it has ended, name it in instead.",
  },
  input: shape({ text: sentence, ...given, sources, instead: proposals.fields.instead, request: proposals.fields.request }),
  output: shape({
    proposal: orNull(key("proposal")),
    is: one({ waiting: { zh: "等本人决定", en: "It waits for the person" }, known: { zh: "已经记着，或已经建议过", en: "It is remembered or proposed already" } }),
  }),
  writes: [writes(proposals, { create: true, fields: ["text", "details", "about", "since", "until", "sources", "instead", "request", "asker"] })],
  refuses: refuses("empty", "backwards", "secret", "no-source", "not-there", "forgotten", "full", "enough", "not-wanted"),
  says: ({ text }, language) => language === "zh" ? `建议记住${quoted(text, language)}` : `Propose to remember ${quoted(text, language)}`,
  example: {
    input: { text: "Lin is away until 4 January.", about: ["people/Lin"], until: "2027-01-04", sources: [{ at: "comment:72a294ccff2e740bb22a", title: "Comment on Harbour plan", words: "I'm away until the 4th" }] },
  },
});
export const keepProposal = operation({
  id: "memory.keep", feature: "memory.propose", does: "write", agent: "never",
  name: { zh: "记住", en: "Remember" },
  what: { zh: "把一条建议记下来，可以先改几个字；它说的是更正时，改的就是原来那条。只能由本人按。", en: "Makes a proposal a memory, with other words if the person changes them first; a correction changes the entry that it names. Only the person's own press does it." },
  input: shape({ proposal, set: maybe(shape({ text: maybe(sentence), details: maybe(details), about: maybe(about), since: maybe(orNull(since)), until: maybe(orNull(until)) })) }), output: made,
  writes: [writes(entries, { create: true, fields: ["text", "details", "about", "since", "until", "sources"] }), writes(proposals, { fields: ["text", "details", "sources", "closed"] })],
  refuses: refuses("empty", "backwards", "two-versions", "secret"),
  says: ({ proposal }, language, nameOf) => language === "zh" ? `记住${quoted(nameOf(proposal), language)}` : `Remember ${quoted(nameOf(proposal), language)}`,
  example: { input: { proposal: "proposal:h2k9v5mw3q" } },
});
export const dismissProposals = operation({
  id: "memory.dismiss", feature: "memory.propose", does: "write", agent: "never",
  name: { zh: "不用记", en: "Don't remember" },
  what: { zh: "放弃这些建议，以后不再提出同样的内容。", en: "Drops these proposals; the same isn't proposed again." },
  input: shape({ proposals: list(key("proposal"), limits.waiting, { zh: "哪些建议", en: "Which proposals" }) }),
  writes: [writes(proposals, { fields: ["text", "details", "sources", "closed"] }), writes(forgotten, { create: true })],
  says: ({ proposals }, language, nameOf) => says({ zh: "不用记", en: "Don't remember" })({ entries: proposals }, language, nameOf),
  example: { input: { proposals: ["proposal:h2k9v5mw3q"] } },
});

const onDay = maybe(day({ zh: "按哪一天算是否成立；不写就是今天", en: "The day for which it is asked; without it today" }));
const named = shape({ about: subject, in: text(limits.subject, { zh: "哪个维度", en: "The dimension" }), name: text(limits.title, { zh: "显示的名称", en: "The name that is shown" }) });
export const entryShown = shape({
  entry: key("memory"), revision: text<Revision>(20_000), text: sentence, about: list(named, limits.about), since: orNull(since), until: orNull(until),
  holds: flag({ zh: "这一天成立", en: "It holds on that day" }), always, shared: flag({ zh: "工作空间里的人都能看到", en: "Everybody in the workspace can read it" }), lent: entries.fields.lent,
  by: orNull(text(80, { zh: "谁记下的", en: "Who wrote it down" })), at: orNull(text(40, { zh: "什么时候记下的", en: "When it was written down" })),
  sources: list(shape({ at, title: source.fields.title, words: orNull(quote), state: one(standings) }), limits.sources),
  look: flag({ zh: "来源改过或不在了，需要看一眼", en: "A source was changed or is gone, so somebody should look" }), more: flag({ zh: "还有更多说明，用 memory.get 读", en: "There is more about it; read it with memory.get" }),
});
export type EntryShown = Of<typeof entryShown>;

export const listEntries = operation({
  id: "memory.list", feature: "memory.look-up", does: "read", agent: "may",
  name: { zh: "查阅记忆", en: "Look things up in memory" },
  what: { zh: "按文字、归类和日期查找本人确认过的事；每条带有来源和起止日期。还没有确认的建议不会出现。", en: "Finds what the person has confirmed, by words, by what it is about and by day; each with its source and its days. Proposals that he hasn't confirmed are never among it." },
  input: shape({
    search: maybe(text(200, { zh: "内容、归类或来源里的文字", en: "Words in the entry, in what it is about or in its source" })), about: maybe(subject), on: onDay,
    only: maybe(one({
      holds: { zh: "当天成立的", en: "What holds on that day" }, ended: { zh: "已经结束的", en: "What has ended" }, look: { zh: "来源有变化的", en: "What has a changed source" }, all: { zh: "全部", en: "All of it" },
    }, { zh: "不写就是当天成立的", en: "Without it: what holds on that day" })),
    limit: maybe(whole(1, limits.page, { zh: "最多几条，默认 50", en: "How many at most, 50 unless said otherwise" })), after: maybe(text(400, { zh: "上一次回答中的 more", en: "`more` of the answer before" })),
  }),
  output: shape({ entries: list(entryShown, limits.page), more: orNull(text(400)) }),
  example: { input: { about: "people/Lin" } },
});
export const listSubjects = operation({
  id: "memory.list-subjects", feature: "memory.look-up", does: "read", agent: "may",
  name: { zh: "查看记忆涉及哪些方面", en: "See what memory is about" },
  what: { zh: "列出所有维度和其中的名字，以及各有几条。查阅之前先看这里，新的内容尽量归到已有的名字下。", en: "Lists the dimensions and the names in them, with how many entries each has. Read it before looking something up, and put new things under a name that is there already." },
  input: shape({ on: onDay }),
  output: shape({
    subjects: list(shape({ ...named.fields, holds: whole(0, 1_000_000, { zh: "成立的有几条", en: "How many hold" }), ended: whole(0, 1_000_000, { zh: "已经结束的有几条", en: "How many have ended" }) }), 10_000),
    holds: whole(0, 1_000_000), ended: whole(0, 1_000_000), look: whole(0, 1_000_000, { zh: "来源有变化的有几条", en: "How many have a changed source" }),
  }),
  example: { input: {} },
});
export const getEntry = operation({
  id: "memory.get", feature: "memory.look-up", does: "read", agent: "may",
  name: { zh: "读取一条记忆", en: "Read one memory" },
  what: { zh: "给出一条记忆的全部内容、之前的情况，以及由它总结出来的记忆。", en: "Gives one entry whole, what held before it, and what was made from it." },
  input: shape({ entry: it, on: onDay }),
  output: shape({ ...entryShown.fields, details, before: list(entryShown, limits.sources), after: list(key("memory"), limits.atOnce, { zh: "由它总结出来的", en: "What was made from it" }) }),
  refuses: { missing: { zh: "找不到这条记忆", en: "This memory can't be found" } },
  example: { input: { entry: example } },
});
export const listFitting = operation({
  id: "memory.list-fitting", feature: "memory.along", does: "read", agent: "may",
  name: { zh: "找出与提问相关的记忆", en: "Find what fits a question" },
  what: { zh: "只在本机按规则挑选，不调用模型：先是一定带上的，再是同一项目、同一个人、同一位置的，最后是文字相近的。", en: "Chosen on this device by rule, without a model: first what always goes along, then what is about the same project, person or place, then what shares its words." },
  input: shape({
    words: text(limits.question, { zh: "提问的文字", en: "The words of the question" }),
    near: list(text(limits.address), limits.near, { zh: "为它读取的位置和条目，以及提到的人，如 project:编号、person:编号", en: "The places and items that are read for it and the people it names, such as project:ID and person:ID" }),
    on: onDay, most: maybe(whole(1, 40, { zh: "最多几条，默认 12", en: "How many at most, 12 unless said otherwise" })),
  }),
  output: shape({ entries: list(entryShown, 40), left: whole(0, 1_000_000, { zh: "也相关、但没有放下的有几条", en: "How many more would fit but had no room" }) }),
  example: { input: { words: "Who prints the labels for Atlas?", near: ["project:p4h8rs2k"] } },
});
export const listProposals = operation({
  id: "memory.list-proposals", feature: "memory.propose", does: "read", agent: "asks",
  name: { zh: "查看建议记住的事", en: "List what was proposed" },
  what: { zh: "列出等本人决定的建议；内容相同的合为一条，已经忘掉或说过不用记的不再出现。", en: "Lists the proposals that wait for the person: the same one once, and none that he has declined or let be forgotten." },
  input: shape({ request: maybe(key("request", { zh: "只要这个回答带来的", en: "Only those that came with this answer" })) }),
  output: shape({
    proposals: list(shape({
      proposal: key("proposal"), revision: text<Revision>(20_000), text: sentence, more: flag(), about: list(shape({ ...named.fields, new: flag({ zh: "还没有这个归类", en: "Nothing is about this yet" }) }), limits.about),
      since: orNull(since), until: orNull(until), sources: entryShown.fields.sources, instead: orNull(entryShown), asker: orNull(text(80, { zh: "谁问的；null 是本人", en: "Who asked; null: the person himself" })),
    }), limits.waiting),
  }),
  example: { input: {} },
});

const shownNow = shape({ shown: one({ here: { zh: "已显示", en: "Shown" }, offered: { zh: "已提示，等本人打开", en: "Offered; the person opens it" } }) });
export const openMemory = operation({
  id: "memory.open", feature: "memory.browse", does: "read", agent: "may",
  name: { zh: "打开记忆", en: "Open Memory" },
  what: { zh: "打开记忆页面，可以停在一个人、一个项目、一段时间或自己的维度上。", en: "Opens the page Memory, at a person, a project, a stretch of time or a dimension of one's own if wanted." },
  input: shape({ about: maybe(subject), only: maybe(one(["ended", "look", "proposed"], { zh: "已经结束的、来源有变化的，或建议记住的", en: "What has ended, what has a changed source, or what was proposed" })) }), output: shownNow,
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
});

const settingPlace = { for: "person", at: "agents/answers" } as const;
export const goesAlong = setting({
  id: "memory.along", feature: "memory.along", ...settingPlace, level: "main", order: 50, type: flag(), normal: true,
  name: { zh: "提问时带上相关记忆", en: "Let fitting memories go along" },
  what: { zh: "向 Agent 提问时，带上几条相关的记忆；回答下方会列出用到了哪些。", en: "A few memories that fit go along when you ask an agent; below the answer you see which." },
  words: [{ zh: "记住 了解我 偏好 上下文", en: "remember knows me preferences context" }],
  says: { on: { zh: "提问时{带上相关记忆}。", en: "Fitting memories {go along} with a question." }, off: { zh: "提问时{不带记忆}。", en: "Questions go out {without memories}." } },
});
export const proposesItself = setting({
  id: "memory.propose-by-itself", feature: "memory.propose", ...settingPlace, level: "main", order: 60, type: flag(), normal: true,
  name: { zh: "让 Agent 建议要记住的事", en: "Let agents propose what to remember" },
  what: { zh: "回答之后，Agent 可以提出值得记住的事，等你按一下才算数。", en: "After an answer an agent may propose something worth remembering; it counts only once you press Remember." },
  words: [{ zh: "自动记忆 学习", en: "automatic memory learn" }],
  says: { on: { zh: "Agent {可以建议}要记住的事。", en: "Agents {may propose} what to remember." }, off: { zh: "Agent {不建议}要记住的事。", en: "Agents {propose nothing} to remember." } },
});
export const mostAlong = setting({
  id: "memory.most-along", feature: "memory.along", ...settingPlace, level: "advanced", order: 70, type: whole(1, 40), normal: limits.along,
  name: { zh: "一次最多带上几条记忆", en: "Memories with one question" },
  what: { zh: "越多越完整，也越贵、越容易分散注意。", en: "More of them say more, cost more and distract more." },
  says: { some: { zh: "一次提问最多带上{<n> 条记忆}。", en: "At most {<n|memory|memories>} can go along with one question." } },
});

const on = itemKind("memory"), f = entries.fields;
type Seen = { readonly key: MemoryKey; readonly revision: Revision };
const set = ({ key, revision }: Seen, values: Of<typeof updateEntry.input>["set"]) => act(updateEntry, { entry: key, set: values }, [revision]);
export const memoryItem = on.item({
  name: { zh: "记忆", en: "Memory" }, icon: "brain", addLabel: { zh: "补充信息", en: "Add details" },
  fields: {
    text: on.field(f.text, { name: { zh: "记住什么", en: "What to remember" }, in: "title", write: (one, text) => set(one, { text: text ?? "" }) }),
    since: on.field(f.since, { name: { zh: "从哪天起", en: "Since" }, in: "sentence", empty: { zh: "不知道哪天", en: "an unknown day" }, write: (one, since) => set(one, { since }) }),
    until: on.field(f.until, { name: { zh: "到哪天为止", en: "Until" }, in: "sentence", empty: { zh: "没有结束的日子", en: "no last day" }, write: (one, until) => set(one, { until }) }),
    about: on.field(f.about, { name: { zh: "归类", en: "About" }, in: "facts", write: (one, about) => set(one, { about: about ?? {} }) }),
    always: on.field(f.always, { name: { zh: "一定带上", en: "Always goes along" }, in: "facts", shown: "set", write: (one, always) => set(one, { always: always ?? false }) }),
    lent: on.field(f.lent, { name: { zh: "可用于共享的回答", en: "Used where others read" }, in: "facts", for: "team", write: ({ key, revision }, lent) => act(lendEntries, { entries: [key], lent: lent ?? false }, [revision]) }),
    details: on.field(f.details, { name: { zh: "说明", en: "Details" }, in: "text", shown: "set", write: (one, details) => set(one, { details: String(details ?? "") }) }),
    sources: on.field(f.sources, { name: { zh: "来源", en: "Source" }, in: "rows" }),
    replaces: on.field(f.replaces, { name: { zh: "之前的情况", en: "Before that" }, in: "rows" }),
  },
  sentences: [
    { has: ["until"], words: { zh: "从{since}起，到{until}为止。", en: "Holds from {since} until {until}." } },
    { words: { zh: "从{since}起，{until}。", en: "Holds from {since}, with {until}." } },
  ],
  parts: {
    details: on.part({ name: { zh: "说明", en: "Details" }, place: "main", order: 100, as: "text", empty: { zh: "一句话说不完的写在这里", en: "What doesn't fit into one sentence" } }),
    sources: on.part({ name: { zh: "来源", en: "Source" }, place: "main", order: 110, as: "own", empty: { zh: "本人写下的", en: "Written down by the person himself" } }),
    replaces: on.part({ name: { zh: "之前的情况", en: "Before that" }, place: "main", order: 120, as: "rows" }),
    made: on.part({ name: { zh: "由它总结出来的", en: "Made from it" }, place: "beside", order: 100, as: "rows" }),
  },
  creates: {
    by: createEntry, name: { zh: "写下一条记忆", en: "Write down a memory" }, needs: ["text"], missing: { zh: "写下一句话就能记住。", en: "One sentence is enough." },
    act: (values: Of<typeof createEntry.input>) => act(createEntry, values, []), made: ({ entry }: Of<typeof createEntry.output>) => entry,
  },
});

export const memoryPage = view({
  id: "memory.page", feature: "memory.browse", name: { zh: "记忆", en: "Memory" }, icon: "brain", place: "main", rank: 70, input: openMemory.input,
});

export const memoryModule = contract({
  id: "memory", name: { zh: "记忆", en: "Memory" },
  what: { zh: "记住关于人、项目、时间和其他方面值得知道的事，每条都有来源，提问时交给你的 Agent。", en: "Keeps what is worth knowing about people, projects, times and more, each with its source, and hands it to your agent when you ask." },
  when: { workspace: "solo" }, needs: [detailModule], reads: [projects],
  collections: [entries, forgotten, proposals],
  operations: { createEntry, getEntry, listEntries, listSubjects, mergeEntries, renameSubject, replaceEntry, updateEntry },
  labels: dimensions,
  skill: {
    zh: "回答涉及某个人、项目或以前的约定时，先用 memory.list-subjects 看看记得什么，再用 memory.list 查阅，不要让本人重复说过的事。已经结束的记忆只说明过去；look 为真时，先去来源核对。",
    en: "When an answer touches a person, a project or an earlier arrangement, first see with memory.list-subjects what is remembered and look it up with memory.list, so that the person needn't say things twice. An entry that has ended only tells the past; where look is true, check its source first.",
  },
});

/**
 * What the other pieces bring (library/agent/design/memory.md). A declaration without its handler doesn't compile, so each piece moves its own part from here into memoryModule
 * and adds its handlers in modules/memory/index.ts; the last one removes this. `team` also takes `when` out of memoryModule.
 */
export const toBuild = {
  page: { operations: { openMemory }, gives: [command(openMemory, { icon: "brain" }), memoryPage] },
  item: {
    operations: { rememberThis },
    gives: [
      command(openBlank, { id: "memory.create", name: { zh: "新建记忆", en: "New memory" }, input: { by: createEntry.id }, icon: "brain" }),
      give(items, { id: "memory.item", feature: "detail.item", data: memoryItem }), command(rememberThis, { needs: "note", icon: "brain" }),
      way("menu", rememberThis, { id: "memory.remember-here", at: "editor", group: "change", icon: "brain" }),
    ],
  },
  sources: { collections: [looks], operations: { confirmEntries, setLook } },
  forget: { operations: { checkForget, forgetEntries } },
  team: { operations: { endCopy, lendEntries, shareEntry, unshareEntry } },
  proposals: {
    operations: { dismissProposals, keepProposal, listProposals, proposeEntry }, settings: [proposesItself],
    skill: {
      zh: "本人说出以后还用得上的事（偏好、约定、谁负责什么、为什么这样定）时，用 memory.propose 提出，一次一件，写完整的一句话，归到已有的名字下，注明来源并照抄原话。本人明确要求记住时用 memory.create；在别人能看到回答的地方只能建议。不要提出猜测、一时的状态、健康和家庭等私事，也不要提出密码。",
      en: "When the person says something that will still matter later (a preference, an arrangement, who does what, why something was settled so), propose it with memory.propose: one thing at a time, as a whole sentence, under a name that is there already, with the source and its exact words. When he asks you to remember something, use memory.create; where others read your answer you can only propose it. Never propose guesses, passing states, private matters such as health or family, or passwords.",
    },
  },
  along: { operations: { listFitting }, settings: [goesAlong, mostAlong] },
} as const satisfies Readonly<Record<string, Partial<Contract>>>;
