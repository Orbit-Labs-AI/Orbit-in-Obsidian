import { dated } from "./calendar.ts";
import { act, detailModule, itemKind, items, openNew } from "./detail.ts";
import { counted, units, type Metric } from "./metrics.ts";
import { createTask, priorities, taskModule, tasks, ties, updateTask } from "./task.ts";
import {
  collection, command, contract, day, digest, each, either, event, flag, give, key, list, long, maybe, moment, one, operation, orNull, patch, shape, text, view, way, whole, writes,
} from "../kernel/index.ts";
import type { Key, Language, Name, Of, Rec, Revision } from "../kernel/index.ts";

export type DecisionKey = Key<"decision">;
export const decisionLimits = { question: 300, option: 200, options: 20, point: 1_000, points: 200, words: 10_000, links: 100, corrections: 200, atOnce: 1_000 } as const;
const limits = decisionLimits;

const decision = key("decision"), relative = key(["task", "file", "decision", "github"]);
export type Related = Of<typeof relative>;
const optionId = text(40), option = shape({ id: optionId, words: text(limits.option) });
export type Option = Of<typeof option>;
export const sides = { for: { zh: "优点", en: "For" }, against: { zh: "缺点", en: "Against" } } as const satisfies Record<string, Name>;
const point = shape({ id: text(40), option: optionId, side: one(sides), words: text(limits.point) });
export type Point = Of<typeof point>;
const correction = shape({ from: text(40), to: text(40) });
const outcome = shape({ options: list(optionId, limits.options), chosen: maybe(list(option.fields.words, limits.options)), words: maybe(text(limits.option)), wording: text(40) });
export type Outcome = Of<typeof outcome>;

export const decisions = collection({
  id: "decision.decisions", feature: "decision.record", name: { zh: "决策", en: "Decisions" },
  key: { key: decision }, shownAs: "question",
  fields: {
    question: text(limits.question, { zh: "要决定什么", en: "What has to be decided" }),
    options: each(option, limits.options, one => one.id, { zh: "可以选什么", en: "What can be chosen" }),
    points: each(point, limits.points, one => one.id, { zh: "每个选项的优点和缺点", en: "What speaks for and against each option" }),
    same: each(correction, limits.corrections, ({ from, to }) => `${from}>${to}`, { zh: "哪些措辞只差一处更正，意思相同", en: "Wordings that differ by a correction only and mean the same" }),
    background: long(limits.words, { zh: "作决定前应当了解的情况", en: "What one should know before deciding" }),
    closes: maybe(moment({ zh: "最晚什么时候决定", en: "The moment by which it has to be decided" })),
    outcome: maybe(outcome, { zh: "决定了什么，回答的是哪一版措辞", en: "What was decided, and which wording it answers" }),
    reason: long(limits.words, { zh: "为什么这样决定", en: "Why it was decided so" }),
    again: maybe(day({ zh: "哪天再看一次这个决定还对不对", en: "The day on which to look again whether it still holds" })),
    priority: one(priorities, { zh: "先决定哪一个", en: "Which one comes first" }),
    related: each(relative, limits.links, { zh: "还涉及哪些任务、笔记和决策", en: "Tasks, notes and decisions that it is about" }),
    follows: each(decision, limits.links, { zh: "由哪些决策引出", en: "Decisions from which it follows" }),
    replaces: each(decision, limits.links, { zh: "取代哪些决策", en: "Decisions that it replaces" }),
    archived: flag({ zh: "已收起", en: "Put out of sight" }),
  },
  quiet: ["same"],
  replaces: ["team/orbit-decisions/record/Collaboration/records/decisions/<uuid>.md", "personal/orbit-personal/record/Orbit/data/choices/<uuid>.json"],
});
export type Decision = Rec<typeof decisions>;

export const decisionFields = {
  question: { zh: "问题", en: "Question" }, options: { zh: "选项", en: "Options" }, points: { zh: "优缺点", en: "For and against" }, background: { zh: "背景", en: "Background" },
  closes: { zh: "截止时间", en: "Deadline" }, outcome: { zh: "结果", en: "Outcome" }, reason: { zh: "理由", en: "Reason" }, again: { zh: "复盘日期", en: "Day to look again" },
  priority: { zh: "优先级", en: "Priority" }, related: { zh: "相关", en: "Related" }, follows: { zh: "源自决策", en: "Follows from" }, replaces: { zh: "取代", en: "Replaces" }, archived: { zh: "已归档", en: "Archived" },
} as const satisfies Record<string, Name>;

type Wording = Pick<Decision, "question" | "options" | "same">;
export const plain = (words: string): string => words.normalize("NFC").trim().replace(/\s+/gu, " ");
/** The wording that an answer belongs to: the question and its options, whatever their order. */
export const wordingOf = ({ question, options }: Pick<Decision, "question" | "options">): string =>
  digest(JSON.stringify([plain(question), options.map(({ id, words }) => [id, plain(words)]).sort(([a], [b]) => a! < b! ? -1 : 1)]));
/** Every wording that means the same as the one that stands, by the corrections that people marked as such. */
export function sameWordings(row: Wording): ReadonlySet<string> {
  const found = new Set([wordingOf(row)]);
  for (const one of found) for (const { from, to } of row.same) { if (from === one) found.add(to); if (to === one) found.add(from); }
  return found;
}
/** The outcome, as long as it answers the wording that stands. */
export const standing = (row: Wording & Pick<Decision, "outcome">): Outcome | null =>
  row.outcome && sameWordings(row).has(row.outcome.wording) && row.outcome.options.every(id => row.options.some(one => one.id === id)) ? row.outcome : null;

export const decisionStates = {
  open: { zh: "待决定", en: "To decide" }, decided: { zh: "已决定", en: "Decided" }, replaced: { zh: "已被取代", en: "Replaced" },
} as const satisfies Record<string, Name>;
export type DecisionState = keyof typeof decisionStates;

const which = list(key("decision"), limits.atOnce, { zh: "哪些决策", en: "Which decisions" });
const it = key("decision", { zh: "哪个决策", en: "Which decision" });
const seen = text(40, { zh: "看到的是哪一版措辞，由 decision.get 给出", en: "The wording that was shown, as decision.get gives it" });
const why = maybe(text(limits.words, { zh: "理由", en: "The reason" }));
const until = either(day(), moment());
const written = shape({ decisions: list(decision, limits.atOnce, { zh: "写入的决策", en: "The decisions that were written" }) });

type Said = { readonly decisions: readonly string[] };
const says = (verb: Name) => ({ decisions: which }: Said, language: Language, nameOf: (key: string) => string): string =>
  `${verb[language]}${language === "zh" ? "：" : ": "}${which.map(nameOf).join(language === "zh" ? "、" : ", ")}`;
const saysOf = (verb: Name) => ({ decision }: { readonly decision: string }, language: Language, nameOf: (key: string) => string): string => says(verb)({ decisions: [decision] }, language, nameOf);

export const decisionRefusals = {
  untitled: { zh: "请写下要决定的问题", en: "It needs a question" },
  "same-option": { zh: "已经有这个选项", en: "This option is there already" },
  decided: { zh: "已经决定了。请先重新打开，再修改。", en: "This decision has been made. Reopen it before making changes." },
  reworded: { zh: "问题或选项刚刚变了，请看过再选。", en: "The question or an option has changed. Read it before you choose." },
  competing: { zh: "问题或选项有两个版本，请先选定一个。", en: "There are two versions of the question or an option. Choose one first." },
  "nothing-chosen": { zh: "请选一个选项，或写下你的决定", en: "Choose an option or write what you decided" },
  "no-option": { zh: "找不到这个选项", en: "There is no such option" },
  replaced: { zh: "这条决策已被取代，请打开后续决策。", en: "This decision has been replaced. Open its successor instead." },
  archived: { zh: "请先从归档恢复这条决策。", en: "Restore this decision from the archive first." },
  circle: { zh: "决策不能取代自己", en: "A decision can't replace itself" },
} as const satisfies Record<string, Name>;
const refuses = <const K extends keyof typeof decisionRefusals>(...codes: K[]) => Object.fromEntries(codes.map(code => [code, decisionRefusals[code]])) as Pick<typeof decisionRefusals, K>;

const f = decisions.fields;
const newOption = shape({
  words: option.fields.words, for: maybe(list(text(limits.point), 20, sides.for)), against: maybe(list(text(limits.point), 20, sides.against)),
}, { zh: "一个选项，可带优缺点", en: "An option, with what speaks for and against it" });

export const createDecision = operation({
  id: "decision.create", feature: "decision.create", does: "write", agent: "may",
  name: { zh: "记录问题", en: "Record a question" },
  what: { zh: "写下一个要决定的问题，可带选项、优缺点、背景和相关条目。只记录问题，不替人决定。", en: "Writes down a question with its options, what speaks for and against them, background and relations. It never decides." },
  input: shape({
    question: f.question, options: maybe(list(newOption, limits.options, f.options.says)), background: maybe(text(limits.words, f.background.says)),
    closes: maybe(until, { zh: "日期或时刻；写日期就到那天结束", en: "A day or a moment; a day means its end" }), again: f.again, priority: maybe(f.priority),
    related: maybe(f.related), follows: maybe(f.follows), replaces: maybe(f.replaces),
    waiting: maybe(list(key("task"), limits.links, { zh: "哪些任务要等它决定", en: "Tasks that have to wait for it" })),
  }),
  output: written,
  writes: [writes(decisions, { create: true })], with: [updateTask],
  refuses: refuses("untitled", "same-option", "decided"),
  says: ({ question }, language) => language === "zh" ? `新建决策“${question}”` : `New decision "${question}"`,
  replaces: ["team/orbit-decisions/operation/decision.create", "team/orbit-decisions/operation/decision.propose", "personal/orbit-personal/operation/choice.create"],
  example: { input: { question: "Which printer do we order from?", options: [{ words: "North Press", for: ["Two days faster"] }, { words: "Lotus Print" }] } },
});

export const updateDecision = operation({
  id: "decision.update", feature: "decision.edit", does: "write", agent: "may",
  name: { zh: "修改决策", en: "Change a decision" },
  what: {
    zh: "修改问题、选项、优缺点、背景、理由、日期和关联；列表写加入和移除。作出决定后，只有本人能更正问题或选项。Agent 要请本人重新打开后才能修改。",
    en: "Changes question, options, points, background, reason, days and relations; of lists what is added and removed. Only the person can correct a question or its options after deciding. An agent must ask the person to reopen it before editing.",
  },
  input: shape({
    decision: it,
    set: maybe(patch(decisions, ["question", "background", "reason", "again", "priority", "related", "follows", "replaces"])),
    closes: maybe(orNull(until), { zh: "日期或时刻；null 去掉截止时间", en: "A day or a moment; null takes the deadline away" }),
    options: maybe(shape({
      add: maybe(list(newOption, limits.options)), words: maybe(list(option, limits.options, { zh: "改写哪些选项", en: "Options with new words" })),
      remove: maybe(list(optionId, limits.options)), order: maybe(list(optionId, limits.options)),
    })),
    points: maybe(shape({
      add: maybe(list(shape({ option: optionId, side: one(sides), words: text(limits.point) }), limits.points)),
      words: maybe(list(shape({ id: text(40), words: text(limits.point) }), limits.points)), remove: maybe(list(text(40), limits.points)),
    })),
  }),
  output: written,
  writes: [writes(decisions, { fields: ["question", "options", "points", "same", "background", "reason", "closes", "again", "priority", "related", "follows", "replaces"] })],
  refuses: refuses("untitled", "same-option", "no-option", "decided", "circle", "archived", "competing"),
  says: saysOf({ zh: "修改决策", en: "Change the decision" }),
  replaces: ["team/orbit-decisions/operation/decision.edit", "team/orbit-decisions/operation/decision.link", "personal/orbit-personal/operation/choice.update"],
});

export const conclude = operation({
  id: "decision.conclude", feature: "decision.outcome", does: "write", agent: "never",
  name: { zh: "作出决定", en: "Decide" },
  what: { zh: "选定一个或几个选项，或写下自己的决定，并说明理由。等它的任务随即可以开始。只能由人做。", en: "Settles on one option, on several or on words of one's own, with the reason. Tasks that waited for it can begin. Only a person does this." },
  input: shape({
    decision: it, wording: seen,
    outcome: maybe(list(optionId, limits.options, { zh: "选定的选项", en: "The options that were chosen" })), words: maybe(text(limits.option, { zh: "选项之外的决定", en: "A decision that is none of the options" })),
    reason: why, again: maybe(orNull(day()), f.again.says),
  }),
  output: written,
  writes: [writes(decisions, { fields: ["outcome", "reason", "again", "points"] })],
  refuses: refuses("reworded", "competing", "nothing-chosen", "no-option", "archived", "decided", "replaced"),
  says: saysOf({ zh: "作出决定", en: "Decide" }),
  replaces: ["team/orbit-decisions/operation/decision.conclude", "personal/orbit-personal/operation/choice.conclude"],
});

export const reopenDecision = operation({
  id: "decision.reopen", feature: "decision.outcome", does: "write", agent: "never",
  name: { zh: "重新决定", en: "Decide again" },
  what: { zh: "只有本人能撤回结果。上次的理由可以修改或清空，历史保留。等它的任务重新等待。", en: "Only a person can reopen a decision. The previous reason can be changed or cleared. History stays and dependent tasks wait again." },
  input: shape({ decision: it }),
  output: written,
  writes: [writes(decisions, { fields: ["points"], only: { outcome: [null] } })],
  says: saysOf({ zh: "重新决定", en: "Decide again" }),
});

export const archiveDecision = operation({
  id: "decision.archive", feature: "decision.archive", does: "write", agent: "asks",
  name: { zh: "归档决策", en: "Archive a decision" },
  what: { zh: "收起决策，仍可查看；不再提醒，也不再让任务等待。", en: "Puts decisions out of sight. They stay readable, remind nobody and hold up no task." },
  input: shape({ decisions: which }), output: written,
  writes: [writes(decisions, { fields: ["points"], only: { archived: [true] } })],
  says: says({ zh: "归档决策", en: "Archive" }),
  replaces: ["personal/orbit-personal/operation/choice.archive"],
});
export const deleteDecision = operation({
  id: "decision.delete", feature: "decision.delete", does: "write", agent: "asks",
  name: { zh: "删除决策", en: "Delete a decision" },
  what: { zh: "放进回收站，可以恢复；等它的任务不再等待。", en: "Moves decisions to the trash, from where they can be restored. Tasks no longer wait for them." },
  input: shape({ decisions: which }), output: written,
  writes: [writes(decisions, { delete: true })],
  says: says({ zh: "删除决策", en: "Delete" }),
  replaces: ["team/orbit-decisions/operation/decision.delete", "personal/orbit-personal/operation/choice.delete"],
});
export const restoreDecision = operation({
  id: "decision.restore", feature: "decision.delete", does: "write", agent: "asks",
  name: { zh: "恢复决策", en: "Restore a decision" },
  what: { zh: "从回收站取回；不在回收站的，从归档取回。", en: "Brings decisions back out of the trash, or out of the archive when they aren't in the trash." },
  input: shape({ decisions: which }), output: written,
  writes: [writes(decisions, { delete: true, fields: ["points"], only: { archived: [false] } })],
  says: says({ zh: "恢复决策", en: "Restore" }),
  replaces: ["personal/orbit-personal/operation/choice.restore"],
});

const named = shape({ key: text<Key>(400), title: text(limits.question) }), stamp = shape({ person: orNull(text(80)), agent: orNull(text(80)), at: orNull(moment()) });
const pointShown = list(shape({ id: text(40), words: text(limits.point) }), limits.points);
export const optionShown = shape({ id: optionId, words: text(limits.option), for: pointShown, against: pointShown });
export const decisionShown = shape({
  decision, revision: text(20_000), wording: seen, question: text(limits.question), state: one(decisionStates), archived: flag(), options: list(optionShown, limits.options),
  background: text(limits.words), reason: text(limits.words), closes: orNull(moment()), again: orNull(day()), due: flag({ zh: "该再看一次了", en: "It is time to look again" }), priority: one(priorities),
  outcome: orNull(shape({ options: list(optionId, limits.options), words: orNull(text(limits.option)), by: stamp })),
  earlier: orNull(shape({ words: list(text(limits.option), limits.options), by: stamp }), { zh: "回答旧措辞的结果，已不算数", en: "An outcome that answered an older wording and no longer counts" }),
  waiting: list(named, limits.links), related: list(named, 2 * limits.links), follows: list(named, limits.links), replaces: list(named, limits.links), replacedBy: list(named, limits.links),
  step: orNull(text(80), { zh: "下一步可以调用的操作", en: "The operation that comes next" }),
});
export const decisionRow = shape({
  key: decision, revision: text<Revision>(20_000), question: text(limits.question), state: one(decisionStates), outcome: list(text(limits.option), limits.options), closes: orNull(moment()), again: orNull(day()), due: flag(),
  priority: one(priorities), archived: flag(), waiting: whole(0, 100_000, { zh: "有几个任务在等", en: "How many tasks wait for it" }),
});
export const getDecision = operation({
  id: "decision.get", feature: "decision.query", does: "read", agent: "may",
  name: { zh: "查看决策", en: "Read a decision" },
  what: { zh: "给出问题、选项和优缺点、背景、结果和理由，以及谁在等它。", en: "The question, its options with their points, background, outcome and reason, and what waits for it." },
  input: shape({ decision: it }),
  output: decisionShown,
  refuses: { missing: { zh: "找不到这个决策", en: "Decision not found" } },
  replaces: ["team/orbit-decisions/operation/decision.get", "personal/orbit-personal/operation/choice.get"],
});
export const listDecisions = operation({
  id: "decision.list", feature: "decision.query", does: "read", agent: "may",
  name: { zh: "查询决策", en: "List decisions" },
  what: { zh: "按文字、状态和关联查找。不写状态时，待决定的在前，然后是该再看的和已决定的。", en: "Finds decisions by words, state and relation. Without a state: those to decide first, then those to look at again, then the decided ones." },
  input: shape({
    search: maybe(text(200, { zh: "问题、选项、背景或理由中的文字", en: "Words in question, options, background or reason" })),
    states: maybe(list(one(decisionStates), 10)), archived: maybe(flag({ zh: "也列出已归档的", en: "Archived ones as well" })), due: maybe(flag({ zh: "只列该再看一次的", en: "Only those to look at again" })),
    archiveOnly: maybe(flag({ zh: "只看归档", en: "Only archived decisions" })),
    trash: maybe(flag({ zh: "只看回收站", en: "Only decisions in the trash" })),
    about: maybe(relative, { zh: "涉及或等待它的条目", en: "An item that it is about or that waits for it" }), limit: maybe(whole(1, 500)), after: maybe(text(400)),
  }),
  output: shape({ decisions: list(decisionRow, 500), more: orNull(text(400)) }),
  replaces: ["team/orbit-decisions/operation/decision.query", "personal/orbit-personal/operation/choice.list"],
  example: { input: { states: ["open"] } },
});

const of = { of: decisions } as const;
export const created = event({ id: "decision.created", feature: "decision.create", name: { zh: "新决策", en: "New decision" }, ...of, is: "created" });
export const updated = event({ id: "decision.updated", feature: "decision.edit", name: { zh: "决策已修改", en: "Decision changed" }, ...of, is: "changed", fields: ["question", "options", "points", "background", "reason", "closes", "again", "priority", "related", "follows", "replaces"] });
export const concluded = event({ id: "decision.concluded", feature: "decision.outcome", name: { zh: "作出了决定或撤回了结果", en: "Decided, or outcome taken back" }, ...of, is: "changed", fields: ["outcome"] });
export const deleted = event({ id: "decision.deleted", feature: "decision.delete", name: { zh: "决策已删除", en: "Decision deleted" }, ...of, is: "deleted" });
export const restored = event({ id: "decision.restored", feature: "decision.delete", name: { zh: "决策已恢复", en: "Decision restored" }, ...of, is: "restored" });

const on = itemKind("decision");
export const decisionItem = on.item({
  name: { zh: "决策", en: "Decision" }, icon: "scale", addLabel: { zh: "补充信息", en: "Add details" },
  fields: {
    question: on.field(f.question, { name: decisionFields.question, in: "title", write: ({ key, revision }, question) => act(updateDecision, { decision: key, set: { question: question ?? "" } }, [revision]) }),
    closes: on.field(maybe(day()), { name: decisionFields.closes, in: "sentence", empty: { zh: "没有截止时间", en: "no deadline" }, write: ({ key, revision }, closes) => act(updateDecision, { decision: key, closes: closes ?? null }, [revision]) }),
    again: on.field(f.again, { name: decisionFields.again, in: "facts", write: ({ key, revision }, again) => act(updateDecision, { decision: key, set: { again: again ?? null } }, [revision]) }),
    priority: on.field(f.priority, { name: decisionFields.priority, in: "facts", says: { zh: "{value}优先级", en: "{value} priority" }, write: ({ key, revision }, priority) => act(updateDecision, { decision: key, set: { priority: priority ?? "none" } }, [revision]) }),
    options: on.field(f.options, { name: decisionFields.options, in: "rows" }),
    reason: on.field(f.reason, { name: decisionFields.reason, in: "text", shown: "set", write: ({ key, revision }, reason) => act(updateDecision, { decision: key, set: { reason: String(reason ?? "") } }, [revision]) }),
    background: on.field(f.background, { name: decisionFields.background, in: "text", write: ({ key, revision }, background) => act(updateDecision, { decision: key, set: { background: String(background ?? "") } }, [revision]) }),
  },
  sentences: [
    { has: ["closes"], words: { zh: "{state}，{closes}截止。", en: "{state}, by {closes}." } },
    { words: { zh: "{state}，{closes}。", en: "{state}, {closes}." } },
  ],
  parts: {
    options: on.part({ name: decisionFields.options, place: "centre", order: 100, as: "own", empty: { zh: "写下可以选的办法，每行一个", en: "Write down what can be chosen, one in each line" } }),
    reason: on.part({ name: decisionFields.reason, place: "centre", order: 150, as: "text", empty: { zh: "为什么这样决定，以后回头看时用得着", en: "Why it was decided so, for the day you look at it again" } }),
    background: on.part({ name: decisionFields.background, place: "folded", order: 90, as: "text", empty: { zh: "为什么现在要决定，有哪些限制", en: "Why it has to be decided now, and what limits there are" } }),
    waiting: on.part<"task">({
      name: { zh: "后续任务", en: "Dependent tasks" }, place: "folded", order: 200, as: "rows", says: { one: { zh: "1 项任务在等它", en: "1 task waits for it" }, many: { zh: "{n} 项任务在等它", en: "{n} tasks wait for it" } },
      add: {
        name: { zh: "添加后续任务", en: "Add a task that follows" }, typed: ({ key }, title) => act(createTask, { title, prerequisites: [key] }, []),
        chosen: ({ key, revision }, all) => act(updateTask, { tasks: all.map(one => one.key), set: { prerequisites: { add: [key] } } }, [revision, ...all.map(one => one.revision)]),
      },
    }),
    related: on.part<Related extends Key<infer K> ? K : never>({
      name: decisionFields.related, place: "folded", order: 210, as: "rows",
      add: { name: { zh: "添加相关条目", en: "Add a related item" }, chosen: ({ key, revision }, all) => act(updateDecision, { decision: key, set: { related: { add: all.map(one => one.key) } } }, [revision]) },
    }),
    follows: on.part<"decision">({ name: decisionFields.follows, place: "folded", order: 215, as: "rows",
      add: { name: { zh: "添加前一条决策", en: "Add an earlier decision" }, chosen: ({ key, revision }, all) => act(updateDecision, { decision: key, set: { follows: { add: all.map(one => one.key) } } }, [revision]) },
    }),
    replaces: on.part<"decision">({ name: decisionFields.replaces, place: "folded", order: 220, as: "rows",
      add: { name: { zh: "取代之前的决策", en: "Replace an earlier decision" }, chosen: ({ key, revision }, all) => act(updateDecision, { decision: key, set: { replaces: { add: all.map(one => one.key) } } }, [revision]) },
    }),
  },
  creates: {
    by: createDecision, stays: true, name: { zh: "新决策", en: "New decision" }, needs: ["question"], missing: { zh: "写好问题就能新建。", en: "It can be created once it has a question." },
    act: (values: Of<typeof createDecision.input>) => act(createDecision, values, []), made: ({ decisions }: Of<typeof written>) => decisions[0]!,
  },
});

export const openDecisions = operation({
  id: "decision.open", feature: "decision.browse", does: "read", agent: "may",
  name: { zh: "打开决策", en: "Open decisions" },
  what: { zh: "打开可搜索的决策列表。", en: "Opens the searchable list of decisions." },
  input: shape({}), output: shape({ shown: one(["here", "offered"]) }),
});

export const decisionList = view({ id: "decision.list", feature: "decision.browse", name: { zh: "决策", en: "Decisions" }, icon: "scale", place: "main", rank: 30, type: "orbit-decisions" });

const metrics: readonly Metric[] = [
  { id: "decision.started", name: { zh: "提出的决策", en: "Decisions started" }, unit: units.decisions, how: { zh: "记下的待决定问题，算在记下的那一天和记下它的人名下。删除的不算。", en: "Questions that were written down, on that day and for whoever wrote them. Deleted ones don’t count." } },
  { id: "decision.decided", name: { zh: "作出的决定", en: "Decisions made" }, unit: units.decisions, how: { zh: "现在有结果的决策，算在作出决定的那一天。重新决定的，只算最后一次。", en: "Decisions that have an outcome now, on the day it was settled. One that was decided again counts once, on the last day." } },
  { id: "decision.open", name: { zh: "待决定的问题", en: "Open decisions" }, unit: units.decisions, now: true, how: { zh: "现在还没有结果的问题，归档的和已被取代的不算。", en: "Questions without an outcome now, except archived and replaced ones." } },
];

export const decisionModule = contract({
  id: "decision", name: { zh: "决策", en: "Decisions" }, what: { zh: "记下要决定的问题、选项、结果和理由，以后还能查到。", en: "Keeps questions to decide with their options, outcome and reason, so that they can be looked up later." },
  when: { workspace: "solo" }, needs: [detailModule, taskModule],
  collections: [decisions], reads: [tasks],
  operations: { archiveDecision, conclude, createDecision, deleteDecision, getDecision, listDecisions, openDecisions, reopenDecision, restoreDecision, updateDecision },
  events: [concluded, created, deleted, restored, updated],
  gives: [
    give(counted, { id: "decision.counted", feature: "metrics.decisions", data: { metrics } }),
    command(openNew, { id: "decision.create", name: { zh: "新建决策", en: "New decision" }, input: { by: createDecision.id }, icon: "scale", replaces: ["team/orbit-decisions/command/insert-decision", "team/orbit-decisions/command/start-vote", "personal/orbit-board/command/new-choice", "personal/orbit-personal/command/insert-choice"] }),
    give(dated, { id: "decision.dated", feature: "decision.again", data: {} }),
    give(items, { id: "decision.item", feature: "detail.item", data: decisionItem }),
    way("link", openDecisions, { id: "decision.link" }),
    decisionList,
    command(openDecisions, { icon: "scale", replaces: ["team/orbit-decisions/command/open-decision"] }),
    give(ties, { id: "decision.ties", feature: "decision.waits", data: { kind: "decision" } }),
  ],
  labels: { ...decisionFields, ...sides },
  skill: {
    zh: "用户在几个办法之间犹豫时，用 decision.create 写下问题、选项和各自的优缺点，再用 decision.update 补充。不要替他决定：decision.conclude 只接受人的按键。要回答“当初为什么这样定”，用 decision.list 和 decision.get。任务要等决定时，把决策加为任务的前置。",
    en: "When somebody hesitates between several ways, write the question, the options and what speaks for and against them with decision.create, and add to it with decision.update. Never decide for him: decision.conclude takes only a person's press. To answer why something was settled so, use decision.list and decision.get. When a task has to wait for a decision, add the decision to its prerequisites.",
  },
});
