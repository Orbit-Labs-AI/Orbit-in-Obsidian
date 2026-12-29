import { happened } from "./activity.ts";
import { decisions as tellDecisions } from "./notify.ts";
import { kinds as boardKinds, type KindData } from "./board.ts";
import { dated } from "./calendar.ts";
import { kinds } from "./component.ts";
import { decisionDrafts, discardDecisionDraft, importLegacyDecisionDrafts, keepDecisionDraft, listDecisionDrafts, purgeDecisionDraft, restoreDecisionDraft } from "./decision-drafts.ts";
import { decisionHistory } from "./decision-history.ts";
export { DECISION_DRAFT_UNDO_MS, decisionDrafts, discardDecisionDraft, draftSources, importLegacyDecisionDrafts, keepDecisionDraft, listDecisionDrafts, purgeDecisionDraft, restoreDecisionDraft, type DecisionDraftKey } from "./decision-drafts.ts";
export { decisionHistory, decisionHistoryKinds, decisionHistoryStates } from "./decision-history.ts";
import { act, detailModule, itemKind, items, openNew, parts } from "./detail.ts";
import { reference } from "./reference.ts";
import { progress, waiting } from "./inbox.ts";
import { ensureFile, fileKey, registeredFiles } from "./document.ts";
import { managedNotes } from "./docmodel.ts";
import { triggers } from "./editor.ts";
import { projects } from "./project.ts";
import { clipboard } from "./services.ts";
import { counted, units, type Metric } from "./metrics.ts";
import { assignee, assignTask, cancelTask, createTask, priorities, taskModule, tasks, ties, updateTask } from "./task.ts";
import {
  byPerson, signal, collection, command, contract, day, digest, each, either, event, flag, give, key, list, long, maybe, moment, one, operation, orNull, patch, shape, text, view, way, whole, writes,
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
const wordingChange = shape({ was: text(limits.question), now: text(limits.question) });
const optionChange = shape({ id: optionId, was: text(limits.option), now: text(limits.option) });
const correction = shape({ from: text(40), to: text(40), question: maybe(wordingChange), options: maybe(list(optionChange, limits.options)) });
export type Correction = Of<typeof correction>;
const preparedBy = maybe(shape({ agent: orNull(text(80)) }, { zh: "由本人拟好时，agent 为空；由自己的 Agent 拟好时，写它的名称", en: "Names the decider’s agent when it prepared the answer, or null for the decider in person" }));
const outcome = shape({ tie: maybe(flag()), preparedBy, options: list(optionId, limits.options), chosen: maybe(list(option.fields.words, limits.options)), words: maybe(text(limits.option)), wording: text(40) });
export type Outcome = Of<typeof outcome>;

const person = text<string>(80), review = text<Revision>(100_000, { zh: "确认时看到的决策版本", en: "The decision revision shown for confirmation" });
const cast = shape({ at: moment(), wording: text(40), options: list(optionId, limits.options), words: maybe(text(limits.option)), labels: list(text(limits.option), limits.options), extension: maybe(shape({ since: moment(), base: moment(), deadline: moment(), count: whole(1, 3) })) });
export type Cast = Of<typeof cast>;
export const CASTS_KEPT = 20;

const objection = shape({ words: text(limits.point), answer: text(40) });
const voteFields = {
  asked: maybe(moment({ zh: "投票从什么时候开始；没有就是草稿", en: "When the vote began; without it, it is a draft" })),
  several: flag({ zh: "可以选几个", en: "Several answers allowed" }),
  own: flag({ zh: "可以写自己的答案", en: "An answer in one's own words is allowed" }),
  voters: each(person, limits.links, { zh: "谁可以投票；不写就是所有成员", en: "Who may vote; without one every member" }),
  quorum: maybe(whole(1, 1_000, { zh: "至少几个人投票才算数", en: "How many people have to vote for it to count" })),
  ballots: byPerson(list(cast, CASTS_KEPT), { zh: "每个人的选票，只有本人能写", en: "Each person's ballot, writable only by them" }),
  majority: flag({ zh: "单选须获过半数选票", en: "Require more than half of the ballots for a single winner" }),
  tieBreaker: maybe(person, { zh: "平票拍板人，留空由发起人拍板", en: "Tie-breaker; defaults to the owner if left empty" }),
  applied: maybe(text(40, { zh: "已落实的结果", en: "The outcome that was carried out" })),
  objections: byPerson(objection, { zh: "成员对结果的异议", en: "Each person's objection to the outcome" }),
};
export const decisions = collection({
  id: "decision.decisions", feature: "decision.record", name: { zh: "决策", en: "Decisions" },
  key: { key: decision }, shownAs: "question",
  fields: {
    ...voteFields,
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
  quiet: ["same"], countsFor: { ballots: [], objections: [] },
  replaces: ["team/orbit-decisions/record/Collaboration/records/decisions/<uuid>.md", "personal/orbit-personal/record/Orbit/data/choices/<uuid>.json"],
});
export type Decision = Rec<typeof decisions>;

export const decisionFields = {
  question: { zh: "问题", en: "Question" }, options: { zh: "选项", en: "Options" }, points: { zh: "优缺点", en: "For and against" }, background: { zh: "背景", en: "Background" },
  closes: { zh: "截止时间", en: "Deadline" }, outcome: { zh: "结果", en: "Outcome" }, reason: { zh: "理由", en: "Reason" }, again: { zh: "复盘日期", en: "Day to look again" },
  priority: { zh: "优先级", en: "Priority" }, related: { zh: "相关", en: "Related" }, follows: { zh: "源自决策", en: "Follows from" }, replaces: { zh: "取代", en: "Replaces" }, archived: { zh: "已归档", en: "Archived" },
} as const satisfies Record<string, Name>;

type Wording = Pick<Decision, "question" | "options" | "same"> & Partial<Pick<Decision, "several" | "own">>;
export const plain = (words: string): string => words.normalize("NFC").trim().replace(/\s+/gu, " ");
/** The wording that an answer belongs to: the question and its options, whatever their order. */
type NormalizedWording = { readonly question: string; readonly options: readonly (readonly [string, string])[] };
const normalizeWording = ({ question, options }: Pick<Wording, "question" | "options">): NormalizedWording => ({
  question: plain(question),
  options: options.map(({ id, words }) => [id, plain(words)] as const).sort(([a], [b]) => a < b ? -1 : 1),
});
const hashWording = (state: NormalizedWording, several?: boolean, own?: boolean): string =>
  digest(JSON.stringify([state.question, state.options, ...several ? ["several"] : [], ...own ? ["own"] : []]));
export const wordingOf = ({ question, options, several, own }: Omit<Wording, "same">): string =>
  hashWording(normalizeWording({ question, options }), several, own);
export function correctionBetween(before: Pick<Wording, "question" | "options">, after: Pick<Wording, "question" | "options">, from: string, to: string): Correction {
  const question = plain(before.question) !== plain(after.question) ? { was: before.question, now: after.question } : undefined;
  const prior = new Map(before.options.map(one => [one.id, one.words]));
  const options = after.options.flatMap(({ id, words }) => {
    const was = prior.get(id);
    return was !== undefined && plain(was) !== plain(words) ? [{ id, was, now: words }] : [];
  });
  return { from, to, ...question && { question }, ...options.length && { options } };
}
const addEdge = (map: Map<string, Set<string>>, from: string, to: string) => {
  if (from === to) return;
  let set = map.get(from);
  if (!set) map.set(from, set = new Set());
  set.add(to);
};
const reachable = (start: string, edges?: ReadonlyMap<string, ReadonlySet<string>>): string[] => {
  const seen = new Set([start]);
  if (edges) for (const value of seen) for (const next of edges.get(value) ?? []) seen.add(next);
  return [...seen];
};
const rootsOf = (start: string, back?: ReadonlyMap<string, ReadonlySet<string>>): string[] => {
  const seen = reachable(start, back);
  const roots = seen.filter(value => !(back?.get(value)?.size));
  return roots.length ? roots : seen;
};
const combineWordings = (questions: readonly string[], options: readonly (readonly [string, readonly string[]])[], cap: number): NormalizedWording[] => {
  let states: NormalizedWording[] = questions.slice(0, cap).map(question => ({ question, options: [] }));
  for (const [id, values] of options) {
    const next: NormalizedWording[] = [];
    for (const state of states) {
      for (const words of values) {
        next.push({ question: state.question, options: [...state.options, [id, words]] });
        if (next.length >= cap) break;
      }
      if (next.length >= cap) break;
    }
    states = next;
  }
  return states;
};
/** Every wording that means the same as the one that stands, by the corrections that people marked as such. */
export function sameWordings(row: Wording): ReadonlySet<string> {
  const initial = normalizeWording(row), current = hashWording(initial, row.several, row.own);
  const found = new Set([current]);
  if (!row.same.length) return found;
  const incident = new Map<string, number[]>();
  const link = (hash: string, index: number) => {
    let list = incident.get(hash);
    if (!list) incident.set(hash, list = []);
    list.push(index);
  };
  for (let i = 0; i < row.same.length; i++) {
    const { from, to } = row.same[i]!;
    link(from, i);
    link(to, i);
  }
  const visited = new Uint8Array(row.same.length);
  const components: {
    hashes: Set<string>;
    edges: Correction[];
    qBack: Map<string, Set<string>>;
    oBack: Map<string, Map<string, Set<string>>>;
  }[] = [];
  for (let i = 0; i < row.same.length; i++) {
    if (visited[i]) continue;
    const hashes = new Set<string>(), edges: Correction[] = [];
    const qBack = new Map<string, Set<string>>(), oBack = new Map<string, Map<string, Set<string>>>();
    const queue = [i];
    visited[i] = 1;
    while (queue.length) {
      const edge = row.same[queue.pop()!]!;
      edges.push(edge);
      hashes.add(edge.from);
      hashes.add(edge.to);
      if (edge.question) addEdge(qBack, plain(edge.question.now), plain(edge.question.was));
      for (const opt of edge.options ?? []) {
        let map = oBack.get(opt.id);
        if (!map) oBack.set(opt.id, map = new Map());
        addEdge(map, plain(opt.now), plain(opt.was));
      }
      for (const hash of [edge.from, edge.to]) {
        for (const next of incident.get(hash) ?? []) if (!visited[next]) { visited[next] = 1; queue.push(next); }
      }
    }
    components.push({ hashes, edges, qBack, oBack });
  }
  const rewind = (state: NormalizedWording, qBack: ReadonlyMap<string, ReadonlySet<string>>, oBack: ReadonlyMap<string, ReadonlyMap<string, ReadonlySet<string>>>) =>
    combineWordings(rootsOf(state.question, qBack), state.options.map(([id, words]) => [id, rootsOf(words, oBack.get(id))] as const), 64);
  const matched = new Set<number>();
  const known = new Map<string, NormalizedWording>([[current, initial]]);
  let grew = true;
  while (grew) {
    grew = false;
    for (let i = 0; i < components.length; i++) {
      if (matched.has(i)) continue;
      const comp = components[i]!;
      let hits = false;
      for (const hash of found) if (comp.hashes.has(hash)) { hits = true; break; }
      const discovered: [string, NormalizedWording][] = [];
      for (const state of known.values()) {
        for (const cand of rewind(state, comp.qBack, comp.oBack)) {
          const hash = hashWording(cand, row.several, row.own);
          if (comp.hashes.has(hash)) {
            hits = true;
            discovered.push([hash, cand]);
          }
        }
      }
      if (!hits) continue;
      matched.add(i);
      grew = true;
      for (const hash of comp.hashes) found.add(hash);
      for (const [hash, state] of discovered) if (!known.has(hash)) known.set(hash, state);
    }
  }
  if (matched.size) {
    const qAdj = new Map<string, Set<string>>(), oAdj = new Map<string, Map<string, Set<string>>>();
    for (const i of matched) {
      for (const edge of components[i]!.edges) {
        if (edge.question) {
          const was = plain(edge.question.was), now = plain(edge.question.now);
          addEdge(qAdj, was, now);
          addEdge(qAdj, now, was);
        }
        for (const opt of edge.options ?? []) {
          let map = oAdj.get(opt.id);
          if (!map) oAdj.set(opt.id, map = new Map());
          const was = plain(opt.was), now = plain(opt.now);
          addEdge(map, was, now);
          addEdge(map, now, was);
        }
      }
    }
    const qVals = reachable(initial.question, qAdj);
    const oVals = initial.options.map(([id, words]) => [id, reachable(words, oAdj.get(id))] as const);
    let total = qVals.length;
    for (const [, values] of oVals) total *= values.length;
    if (total > 1 && total <= 512) {
      for (const combo of combineWordings(qVals, oVals, 512)) found.add(hashWording(combo, row.several, row.own));
    }
  }
  return found;
}
/** The outcome, as long as it answers the wording that stands. */
export const standing = (row: Wording & Pick<Decision, "outcome">): Outcome | null =>
  row.outcome && sameWordings(row).has(row.outcome.wording) && row.outcome.options.every(id => row.options.some(one => one.id === id)) ? row.outcome : null;

export const decisionStates = {
  applied: { zh: "已落实", en: "Carried out" }, draft: { zh: "草稿", en: "Draft" }, counting: { zh: "计票中", en: "Counting" }, tie: { zh: "平票", en: "Tie" },
  unanswered: { zh: "等待发起人决定", en: "Waiting for the owner" }, incomplete: { zh: "等待完整记录", en: "Waiting for complete records" },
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
  "not-voting": { zh: "现在不能投票", en: "It isn't open for votes" }, "not-a-voter": { zh: "这次投票没有请你参加", en: "You aren't among the voters" },
  "one-answer": { zh: "只能选一个", en: "Only one answer is allowed" }, "no-own-words": { zh: "这次投票不能写别的答案", en: "Answers in one's own words aren't allowed here" },
  "ballots-cast": { zh: "已经有人投票。请说明只是更正，还是换了问题重新投。", en: "People have voted. Say whether this is only a correction, or a new question that everybody answers again." },
  "too-few": { zh: "投票的人还不够，不能现在结束。可以改设截止时间。", en: "Too few have voted to end it now. You can set a deadline instead." }, tied: { zh: "平票，由平票拍板人选定", en: "It is a tie; the tie-breaker chooses" },
  "not-tied": { zh: "只能在票数相同的选项中选", en: "Only one of the tied options can be chosen" }, "two-options": { zh: "投票至少要有两个选项", en: "A vote needs two options" },
  "draft-first": { zh: "请先创建草稿，再开始投票", en: "Create a draft before starting a vote" }, "past": { zh: "截止时间已过", en: "The deadline has passed" },
  deadline: { zh: "请给出新的截止时间，或写明不设截止时间。", en: "Say until when people can vote, or that there is no deadline." },
  "task-changed": { zh: "相关任务已变化或无法查看，请按最新内容再决定。", en: "A related task changed or is no longer available. Check the updated effects before deciding." },
  unrelated: { zh: "请选择关联或等待这项决策的任务。", en: "Choose a task related to this decision or waiting for it." },
  "unknown-person": { zh: "请先确认你的身份。", en: "Confirm your identity first." },
  "not-owner": { zh: "请由发起人操作。", en: "Only the owner can do that." },
  changed: { zh: "记录已变，请核对后再确认。", en: "The record changed. Check it before confirming." },
  "clock-ahead": { zh: "一张选票的时间过早，请检查设备时间。", en: "A voter's clock is too far ahead. Check the time before closing." },
  "voting-rules": { zh: "请检查投票人和投票规则。", en: "Check the voters and voting rules." },
  untitled: { zh: "请写下要决定的问题", en: "It needs a question" },
  "same-option": { zh: "已经有这个选项", en: "This option is there already" },
  decided: { zh: "已经决定了。请先重新打开，再修改。", en: "This decision has been made. Reopen it before making changes." },
  "ballot-stays": { zh: "投出的选票会保留，不能撤销。投票进行中可以改投或撤回。", en: "A ballot stays as it was cast and can't be undone. While the vote is open, you can vote again or withdraw it." },
  over: { zh: "投票已经结束。要修改，请由发起人重新决定。", en: "The vote is over. Its owner can decide again to change it." },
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

const rules = {
  several: maybe(f.several), own: maybe(f.own), majority: maybe(f.majority), quorum: f.quorum, voters: maybe(f.voters), tieBreaker: f.tieBreaker,
};
const draftRules = maybe(shape({ ...rules, quorum: maybe(orNull(whole(1, 1_000))), tieBreaker: maybe(orNull(person)) }), { zh: "草稿的投票规则", en: "The voting rules for a draft" });
const sourceNote = maybe(text(1_100, { zh: "来源笔记，在新建决策时才登记", en: "Source note, registered only when the decision is created" }));
export const createDecision = operation({
  id: "decision.create", feature: "decision.create", does: "write", agent: "may",
  name: { zh: "记录问题", en: "Record a question" },
  what: { zh: "写下一个要决定的问题，可带选项、优缺点、背景和相关条目。只记录问题，不替人决定。", en: "Writes down a question with its options, what speaks for and against them, background and relations. It never decides." },
  input: shape({
    ...rules,
    question: f.question, options: maybe(list(newOption, limits.options, f.options.says)), background: maybe(text(limits.words, f.background.says)),
    closes: maybe(until, { zh: "日期或时刻；写日期就到那天结束", en: "A day or a moment; a day means its end" }), again: f.again, priority: maybe(f.priority),
    related: maybe(f.related), sourceNote, follows: maybe(f.follows), replaces: maybe(f.replaces),
    waiting: maybe(list(key("task"), limits.links, { zh: "哪些任务要等它决定", en: "Tasks that have to wait for it" })),
    open: maybe(flag({ zh: "创建后立即开放", en: "Open right away after creation" })),
  }),
  output: written,
  writes: [writes(decisions, { create: true })], with: [ensureFile, updateTask],
  refuses: refuses("untitled", "same-option", "decided", "not-voting", "two-options", "past", "voting-rules"),
  says: ({ question }, language) => language === "zh" ? `新建决策“${question}”` : `New decision "${question}"`,
  replaces: ["team/orbit-decisions/operation/decision.create", "team/orbit-decisions/operation/decision.propose", "personal/orbit-personal/operation/choice.create"],
  example: { input: { question: "Which printer do we order from?", options: [{ words: "North Press", for: ["Two days faster"] }, { words: "Lotus Print" }] } },
});

export const updateDecision = operation({
  id: "decision.update", feature: "decision.edit", does: "write", agent: "may",
  name: { zh: "修改决策", en: "Change a decision" },
  what: {
    zh: "修改问题、选项、优缺点、背景、理由、日期和关联；列表写加入和移除。投票进行中，发起人可以改截止时间，Agent 只补充优缺点、背景、优先级和关联。作出决定后，独自使用时本人还能更正问题或选项；在团队里，要先由发起人重新打开。Agent 要请本人重新打开后才能修改。",
    en: "Changes question, options, points, background, reason, days and relations; of lists what is added and removed. While people vote, the owner can move the deadline, and an agent only adds points, background, priority and relations. After deciding, somebody who works alone can still correct the question or its options; in a team its owner has to reopen it first. An agent must ask the person to reopen it before editing.",
  },
  input: shape({
    decision: it,
    rules: draftRules,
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
  writes: [writes(decisions, { fields: ["voters", "tieBreaker", "quorum", "several", "own", "majority", "question", "options", "points", "same", "background", "reason", "closes", "again", "priority", "related", "follows", "replaces"] })],
  refuses: refuses("untitled", "same-option", "no-option", "decided", "circle", "archived", "competing", "not-voting", "past"),
  says: saysOf({ zh: "修改决策", en: "Change the decision" }),
  replaces: ["team/orbit-decisions/operation/decision.edit", "team/orbit-decisions/operation/decision.link", "personal/orbit-personal/operation/choice.update"],
});

const words = { question: maybe(f.question), options: maybe(list(shape({ id: optionId, words: text(limits.option) }), limits.options, { zh: "改写哪些选项", en: "Options with new words" })) };
export const correctWording = operation({
  id: "decision.correct", feature: "decision.wording", does: "write", when: { workspace: "team" }, agent: "may",
  name: { zh: "更正措辞", en: "Correct the wording" },
  what: { zh: "改正错字或说法，意思不变：已投的票照样算数。只有人能保留已投的票。Agent 可在投票前更正，投票后请用 decision.reword 重新提问。", en: "Corrects a slip without changing the meaning. Only a person can keep existing votes. An agent can correct before a ballot is cast or use decision.reword to ask anew." },
  input: shape({ decision: it, wording: seen, ...words }), output: written,
  writes: [writes(decisions, { fields: ["question", "options", "same"] })],
  refuses: refuses("reworded", "competing", "untitled", "no-option", "same-option", "decided", "ballots-cast"),
  says: saysOf({ zh: "更正措辞", en: "Correct the wording" }),
});
export const reword = operation({
  id: "decision.reword", feature: "decision.wording", does: "write", when: { workspace: "team" }, agent: "may",
  name: { zh: "换个问题重新投", en: "Ask anew" },
  what: { zh: "真正改变问题、选项或答法，所有人重新投票；原来的票保留在历史里。", en: "Really changes the question, the options or how one answers. Everybody votes again; the old votes stay in the history." },
  input: shape({
    decision: it, wording: seen, ...words, add: maybe(list(option.fields.words, limits.options)), remove: maybe(list(optionId, limits.options)),
    several: rules.several, own: rules.own, closes: maybe(orNull(either(day(), moment()))),
  }),
  output: written,
  writes: [writes(decisions, { fields: ["question", "options", "several", "own", "closes", "asked", "points"], only: { outcome: [null] } })],
  refuses: refuses("reworded", "competing", "untitled", "no-option", "same-option", "two-options", "past", "decided", "not-voting"),
  says: saysOf({ zh: "换个问题重新投", en: "Ask anew" }),
});
export const startVote = operation({
  id: "decision.start", feature: "decision.start-end", does: "write", when: { workspace: "team" }, agent: "may",
  name: { zh: "开始投票", en: "Start the vote" }, what: { zh: "把草稿交给大家投票，投票人随即看到。", en: "Opens a draft for votes. The voters see it at once." },
  input: shape({ decision: it, review: maybe(review), rules: draftRules, closes: maybe(orNull(either(day(), moment()))) }), output: written,
  writes: [writes(decisions, { fields: ["asked", "closes", "voters", "quorum", "tieBreaker", "several", "own", "majority"] })],
  refuses: refuses("two-options", "past"), says: saysOf({ zh: "开始投票", en: "Start the vote" }),
});
export const vote = operation({
  id: "decision.vote", feature: "decision.vote", does: "write", when: { workspace: "team" }, agent: "never", inNotes: true,
  name: { zh: "投票", en: "Vote" },
  what: { zh: "投下自己的一票，或改投。只有本人能投，回答的是当时看到的措辞；之后投的票取代之前的。", en: "Casts one's own ballot, or changes it. It answers the wording that was shown, and a later vote takes the place of the earlier one." },
  input: shape({ decision: it, wording: seen, options: list(optionId, limits.options, { zh: "选哪些；写自己的答案时可以为空", en: "Which options; empty when the answer is in one's own words" }), words: maybe(text(limits.option, { zh: "自己的答案", en: "An answer in one's own words" })) }),
  output: written,
  writes: [writes(decisions, { fields: ["ballots"] })],
  refuses: refuses("not-voting", "not-a-voter", "reworded", "competing", "one-answer", "no-own-words", "no-option", "nothing-chosen"),
  says: saysOf({ zh: "投票", en: "Vote" }),
});
export const withdraw = operation({
  id: "decision.withdraw-vote", feature: "decision.withdraw", does: "write", when: { workspace: "team" }, agent: "never", inNotes: true,
  name: { zh: "撤回选票", en: "Withdraw the vote" }, what: { zh: "投票进行中收回自己的一票。", en: "Takes one's own ballot back while the vote runs." },
  input: shape({ decision: it, wording: seen }), output: written,
  writes: [writes(decisions, { fields: ["ballots"] })], refuses: refuses("not-voting"), says: saysOf({ zh: "撤回选票", en: "Withdraw the vote" }),
});
export const objectToDecision = operation({
  id: "decision.object", feature: "decision.discussion", does: "write", agent: "never", when: { workspace: "team" },
  name: { zh: "提出异议", en: "Raise an objection" },
  what: { zh: "为看到的结果写下自己的异议。留空撤回。", en: "Record your objection to this outcome. Leave it empty to withdraw it." },
  input: shape({ decision: it, wording: seen, review, words: text(limits.point, { zh: "异议", en: "Objection" }) }), output: written,
  writes: [writes(decisions, { fields: ["objections"] })], refuses: refuses("not-voting", "reworded", "changed"),
  says: saysOf({ zh: "提出异议", en: "Raise an objection" }),
});

const stamp = shape({ person: orNull(text(80)), agent: orNull(text(80)), at: orNull(moment()) });
const taskRead = shape({ task: key("task"), title: tasks.fields.title, status: tasks.fields.status, assignees: text(40), repeat: text(40) });
export type TaskRead = Of<typeof taskRead>;
const checks = list(taskRead, limits.links * 3, { zh: "操作前看到的任务名称、状态和相关字段", en: "Task title, state and affected fields as seen before acting" });
const steps = {
  checks: maybe(checks),
  start: maybe(list(key("task"), limits.links)), cancel: maybe(list(key("task"), limits.links)),
  assign: maybe(list(shape({ task: key("task"), add: list(assignee, limits.links) }), limits.links)), create: maybe(list(text(300), 20)),
};
const choice = {
  outcome: maybe(list(optionId, limits.options, { zh: "选定的选项", en: "The options that were chosen" })), words: maybe(text(limits.option, { zh: "选项之外的决定", en: "A decision that is none of the options" })),
  apply: maybe(shape(steps, { zh: "随决定一起落实：开始、取消或交办相关任务，新建后续任务", en: "What is carried out with it: related tasks to start, cancel or give out, and new ones" })),
};
const proposal = shape({
  ...choice, reason: text(limits.words, { zh: "提出这个答案的理由", en: "Why to choose this answer" }),
});

export const proposals = collection({
  id: "decision.proposals", feature: "decision.outcome", name: { zh: "拟好的决策", en: "Prepared decisions" },
  key: { key: key("proposal") },
  fields: { decision: maybe(decision), wording: seen, count: text(40), answer: shape({
    ...proposal.fields, by: stamp, checks,
  }) },
});

export const propose = operation({
  id: "decision.propose", feature: "decision.outcome", does: "write", agent: "may",
  name: { zh: "拟好决策", en: "Prepare a decision" },
  what: { zh: "为自己私下拟好答案、理由和随之落实的修改，轮到自己决定时才显示。不会投票、作决定或更改任务。问题或选票变动后不再显示。", en: "Privately prepares an answer, reason, and task changes, shown only when it is your turn to decide. Does not vote, decide, or change a task. The suggestion expires when the question or counted ballots change." },
  input: shape({ decision: it, wording: seen, review, ...proposal.fields }), output: written,
  writes: [writes(proposals, { create: true, fields: ["wording", "count", "answer"] })],
  refuses: refuses("reworded", "changed", "competing", "nothing-chosen", "no-option", "archived", "decided", "replaced", "unrelated", "task-changed"),
  says: saysOf({ zh: "拟好决策", en: "Prepare a decision" }),
});

export const conclude = operation({
  id: "decision.conclude", feature: "decision.outcome", does: "write", agent: "never", inNotes: true,
  name: { zh: "作出决定", en: "Decide" },
  what: { zh: "选定一个或几个选项，或写下自己的决定，并说明理由。等它的任务随即可以开始。apply 写明随之落实的修改，与决定一起写入，撤销一次即可全部收回。只能由人做。", en: "Settles on one option, on several, or on words of one's own, with the reason. Tasks that waited for it can begin. What follows from it goes along in apply and is written in the same act; one undo takes both back. Only a person does this." },
  input: shape({
    decision: it, wording: seen, review: maybe(review),
    ...choice, preparedBy, preparedVersion: maybe(text(40)), reason: why, again: maybe(orNull(day()), f.again.says),
  }),
  output: written,
  writes: [writes(decisions, { fields: ["outcome", "reason", "again", "points", "closes", "applied"] })], with: [updateTask, cancelTask, assignTask, createTask],
  refuses: refuses("reworded", "competing", "nothing-chosen", "no-option", "archived", "decided", "replaced", "unrelated", "task-changed"),
  says: saysOf({ zh: "作出决定", en: "Decide" }),
  replaces: ["team/orbit-decisions/operation/decision.conclude", "personal/orbit-personal/operation/choice.conclude"],
});

export const applyDecision = operation({
  id: "decision.apply", feature: "decision.apply", does: "write", agent: "may", when: { workspace: "team" },
  name: { zh: "落实结果", en: "Carry it out" },
  what: { zh: "一次完成结果带来的修改：开始、取消或交办相关任务，新建后续任务。按看到的决策版本执行，可撤销。笔记不变，其中的卡片会显示结果。", en: "Makes the changes that follow in one step: starts, cancels, or assigns tasks and creates new ones. Uses the decision revision you saw and offers Undo. Notes stay as they are; their card shows the outcome." },
  input: shape({ decision: it, review, ...steps }),
  output: written,
  writes: [writes(decisions, { fields: ["applied"] })], with: [updateTask, cancelTask, assignTask, createTask],
  refuses: refuses("unrelated", "task-changed", "decided", "changed", "not-owner", "not-voting"),
  says: saysOf({ zh: "落实结果", en: "Carry out" }),
  replaces: ["team/orbit-decisions/operation/decision.apply"],
});
export const reopenDecision = operation({
  id: "decision.reopen", feature: "decision.outcome", does: "write", agent: "never",
  name: { zh: "重新决定", en: "Decide again" },
  what: { zh: "只有本人能撤回结果。上次的理由可以修改或清空，历史保留。等它的任务重新等待。投过票的会重新开放投票，没有投过票的回到草稿。", en: "Only a person can reopen a decision. The previous reason can be changed or cleared. History stays and dependent tasks wait again. A vote opens again; what was never voted on goes back to a draft." },
  input: shape({ decision: it, closes: maybe(orNull(until), { zh: "新的截止时间，null 表示不设。原来的还没到时可以省略", en: "The new deadline, or null for none. It can be left out while the present one lies ahead" }) }),
  output: written,
  writes: [writes(decisions, { fields: ["points", "asked", "closes"], only: { outcome: [null] } })],
  refuses: refuses("not-voting", "deadline", "past", "two-options", "archived", "competing", "replaced"),
  says: saysOf({ zh: "重新决定", en: "Decide again" }),
});

export const archiveDecision = operation({
  id: "decision.archive", feature: "decision.archive", does: "write", agent: "may",
  name: { zh: "归档决策", en: "Archive a decision" },
  what: { zh: "收起决策，仍可查看；不再提醒，也不再让任务等待。", en: "Puts decisions out of sight. They stay readable, remind nobody and hold up no task." },
  input: shape({ decisions: which }), output: written,
  writes: [writes(decisions, { fields: ["points"], only: { archived: [true] } })],
  says: says({ zh: "归档决策", en: "Archive" }),
  replaces: ["personal/orbit-personal/operation/choice.archive"],
});
export const deleteDecision = operation({
  id: "decision.delete", feature: "decision.delete", does: "write", agent: "may",
  name: { zh: "删除决策", en: "Delete a decision" },
  what: { zh: "放进回收站，可以恢复；等它的任务不再等待。", en: "Moves decisions to the trash, from where they can be restored. Tasks no longer wait for them." },
  input: shape({ decisions: which }), output: written,
  writes: [writes(decisions, { delete: true })],
  says: says({ zh: "删除决策", en: "Delete" }),
  replaces: ["team/orbit-decisions/operation/decision.delete", "personal/orbit-personal/operation/choice.delete"],
});
export const restoreDecision = operation({
  id: "decision.restore", feature: "decision.delete", does: "write", agent: "may",
  name: { zh: "恢复决策", en: "Restore a decision" },
  what: { zh: "从回收站取回；不在回收站的，从归档取回。", en: "Brings decisions back out of the trash, or out of the archive when they aren't in the trash." },
  input: shape({ decisions: which }), output: written,
  writes: [writes(decisions, { delete: true, fields: ["points"], only: { archived: [false] } })],
  says: says({ zh: "恢复决策", en: "Restore" }),
  replaces: ["personal/orbit-personal/operation/choice.restore"],
});

const named = shape({ key: text<Key>(400), title: text(limits.question) });
const pointShown = list(shape({ id: text(40), words: text(limits.point) }), limits.points);
export const optionShown = shape({ id: optionId, words: text(limits.option), for: pointShown, against: pointShown });
const answerShown = { options: list(optionId, limits.options), words: text(limits.option), at: moment() };
const ballotShown = shape({ ...answerShown, voter: person, labels: list(text(limits.option), limits.options), reason: maybe(text(40)), late: maybe(shape(answerShown)) });
export const pollShown = shape({
  owner: person, voters: list(person, limits.links), tieBreaker: person, several: flag(), own: flag(), quorum: whole(1, 1_000), majority: flag(),
  ballots: list(ballotShown, 1_000), excluded: list(ballotShown, 1_000), missing: orNull(list(person, limits.links)), revote: list(person, 1_000),
  extensions: whole(0, 3), tied: list(optionId, limits.options + 1), other: text(limits.option), canVote: flag(),
  reminder: orNull(one(["start", "vote", "revote", "tie", "decide", "again"])),
  objections: list(shape({ person, words: text(limits.point) }), 1_000),
});
export const decisionShown = shape({
  proposal: maybe(shape({ ...proposal.fields, by: stamp, version: text(40) })),
  poll: maybe(pollShown), decision, revision: review, wording: seen, question: text(limits.question), state: one(decisionStates), archived: flag(), options: list(optionShown, limits.options),
  background: text(limits.words), reason: text(limits.words), closes: orNull(moment()), again: orNull(day()), due: flag({ zh: "该再看一次了", en: "It is time to look again" }), priority: one(priorities),
  outcome: orNull(shape({ options: list(optionId, limits.options), words: orNull(text(limits.option)), by: stamp, preparedBy })),
  earlier: orNull(shape({ words: list(text(limits.option), limits.options), by: stamp }), { zh: "回答旧措辞的结果，已不算数", en: "An outcome that answered an older wording and no longer counts" }),
  waiting: list(named, limits.links), related: list(named, 2 * limits.links), follows: list(named, limits.links), replaces: list(named, limits.links), replacedBy: list(named, limits.links),
  step: orNull(text(80), { zh: "下一步可以调用的操作", en: "The operation that comes next" }),
});
export const decisionRow = shape({
  key: decision, revision: review, question: text(limits.question), state: one(decisionStates), outcome: list(text(limits.option), limits.options), closes: orNull(moment()), again: orNull(day()), due: flag(),
  priority: one(priorities), archived: flag(), waiting: whole(0, 100_000, { zh: "有几个任务在等", en: "How many tasks wait for it" }),
  reminder: maybe(pollShown.fields.reminder, { zh: "在等询问的人做什么", en: "What it waits for from whoever asks" }),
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

export const applied = event({ id: "decision.applied", feature: "decision.apply", name: { zh: "结果已落实", en: "Outcome carried out" }, of: decisions, is: "changed", fields: ["applied"] });
export const voteCast = event({ id: "decision.vote-cast", feature: "decision.vote", name: { zh: "有人投票", en: "Vote cast" }, of: decisions, is: "changed", fields: ["ballots"] });
export const started = event({ id: "decision.started", feature: "decision.start-end", name: { zh: "投票开始", en: "Vote started" }, of: decisions, is: "changed", fields: ["asked"] });
export const turned = signal<{ readonly decision: DecisionKey; readonly state: DecisionState }>({ id: "decision.turned", feature: "decision.state", name: { zh: "到时间，状态变了", en: "Its time came and the state changed" } });
const on = itemKind("decision"), relationsTab = { id: "relations", name: { zh: "关联", en: "Relations" }, order: 200 } as const;
export const decisionItem = on.item({
  name: { zh: "决策", en: "Decision" }, icon: "scale", addLabel: { zh: "补充信息", en: "Add details" },
  fields: {
    question: on.field(f.question, { name: decisionFields.question, in: "title", write: ({ key, revision }, question) => act(updateDecision, { decision: key, set: { question: question ?? "" } }, [revision]) }),
    closes: on.field(maybe(day()), { name: decisionFields.closes, icon: "calendar", in: "sentence", empty: { zh: "没有截止时间", en: "no deadline" }, write: ({ key, revision }, closes) => act(updateDecision, { decision: key, closes: closes ?? null }, [revision]) }),
    owner: on.field(maybe(person), { name: { zh: "发起人", en: "Owner" }, in: "sentence", for: "team" }),
    decider: on.field(maybe(person), { name: { zh: "作决定的人", en: "Who decides" }, in: "sentence", for: "team" }),
    preparedBy: on.field(maybe(text(300)), { name: { zh: "拟定人", en: "Prepared by" }, in: "sentence" }),
    hour: on.field(maybe(text(5)), { name: { zh: "截止时刻", en: "Hour of the deadline" }, in: "sentence", for: "team" }),
    voted: on.field(maybe(whole(0, 1_000)), { name: { zh: "投票人数", en: "How many voted" }, in: "sentence", for: "team", unit: { one: { zh: "人", en: "person" }, many: { zh: "人", en: "people" } } }),
    closed: on.field(maybe(day()), { name: { zh: "哪天结束", en: "The day it ended" }, in: "sentence" }),
    again: on.field(f.again, { name: decisionFields.again, icon: "repeat", in: "facts", write: ({ key, revision }, again) => act(updateDecision, { decision: key, set: { again: again ?? null } }, [revision]) }),
    related: on.field(f.related, { name: decisionFields.related, in: "facts" }),
    sourceNote: on.field(sourceNote, { name: { zh: "来源笔记", en: "Source note" }, in: "facts" }),
    voters: on.field(f.voters, { name: { zh: "投票人", en: "Voters" }, in: "facts", for: "team" }),
    priority: on.field(f.priority, { name: decisionFields.priority, icon: "flag", in: "facts", says: { zh: "{value}优先级", en: "{value} priority" }, write: ({ key, revision }, priority) => act(updateDecision, { decision: key, set: { priority: priority ?? "none" } }, [revision]) }),
    options: on.field(f.options, { name: decisionFields.options, in: "rows" }),
    reason: on.field(f.reason, { name: decisionFields.reason, in: "text", shown: "set", write: ({ key, revision }, reason) => act(updateDecision, { decision: key, set: { reason: String(reason ?? "") } }, [revision]) }),
    background: on.field(f.background, { name: decisionFields.background, in: "text", shown: "set", write: ({ key, revision }, background) => act(updateDecision, { decision: key, set: { background: String(background ?? "") } }, [revision]) }),
  },
  sentences: [
    { for: "team", has: ["choosing", "tie", "anyway"], words: { zh: "{state}，请你在票数相同的选项中选定一个，不必过半数。", en: "{state}: you choose among the answers that are tied, also without more than half." } },
    { for: "team", has: ["choosing", "tie"], words: { zh: "{state}，请你在票数相同的选项中选定一个。", en: "{state}: you choose among the answers that are tied." } },
    { for: "team", has: ["choosing"], words: { zh: "{state}，请你来决定。", en: "{state}: you decide." } },
    { for: "team", has: ["decider", "anyway"], words: { zh: "{state}，由{decider}决定，不必过半数。", en: "{state}: {decider} decides, also without more than half." } },
    { for: "team", has: ["decider", "preparedBy", "closed"], words: { zh: "{state}，{preparedBy}拟好，{decider}在{closed}作出决定。", en: "{state} by {decider} on {closed}, prepared by {preparedBy}." } },
    { for: "team", has: ["decider", "closed"], words: { zh: "{state}，{decider}在{closed}作出决定。", en: "{state} by {decider} on {closed}." } },
    { for: "team", has: ["decider"], words: { zh: "{state}，由{decider}决定。", en: "{state}: {decider} decides." } },
    { for: "team", has: ["voted", "closed"], words: { zh: "{state}，{voted}投票，{closed}截止。", en: "{state}, {voted} voted until {closed}." } },
    { for: "team", has: ["owner", "closes", "hour"], words: { zh: "{state}，{owner}发起，{closes} {hour} 截止。", en: "{state}, asked by {owner}, open until {hour} on {closes}." } },
    { for: "team", has: ["owner", "closes"], words: { zh: "{state}，{owner}发起，{closes}截止。", en: "{state}, asked by {owner}, open until {closes}." } },
    { for: "team", has: ["owner"], words: { zh: "{state}，{owner}发起，{closes}。", en: "{state}, asked by {owner}, {closes}." } },
    { for: "team", has: ["counting"], words: { zh: "{state}，约两分钟后有结果。", en: "{state}, with the result in about two minutes." } },
    { has: ["preparedBy", "closed"], words: { zh: "{state}，{preparedBy}拟好，{closed}决定。", en: "{state} on {closed}, prepared by {preparedBy}." } },
    { has: ["closed"], words: { zh: "{state}，{closed}。", en: "{state} on {closed}." } },
    { has: ["over"], words: { zh: "{state}。", en: "{state}." } },
    { has: ["closes"], words: { zh: "{state}，{closes}截止。", en: "{state}, by {closes}." } },
    { words: { zh: "{state}，{closes}。", en: "{state}, {closes}." } },
  ],
  parts: {
    options: on.part({ name: decisionFields.options, place: "centre", order: 100, as: "own", empty: { zh: "写下可以选的办法，每行一个", en: "Write down what can be chosen, one in each line" }, edit: { zh: "编辑选项和优缺点", en: "Edit options and points" } }),
    reason: on.part({ name: decisionFields.reason, place: "centre", order: 150, as: "text", empty: { zh: "为什么这样决定，以后回头看时用得着", en: "Why it was decided so, for the day you look at it again" } }),
    background: on.part({ name: decisionFields.background, place: "centre", order: 50, as: "text", empty: { zh: "为什么现在要决定，有哪些限制", en: "Why it has to be decided now, and what limits there are" } }),
    votes: on.part({ name: { zh: "投票", en: "Votes" }, place: "folded", order: 140, as: "own", for: "team" }),
    objections: on.part({ name: { zh: "异议", en: "Objections" }, place: "folded", order: 150, as: "rows", for: "team", says: { one: { zh: "1 条异议", en: "1 objection" }, many: { zh: "{n} 条异议", en: "{n} objections" } } }),
    waiting: on.part<"task">({
      name: { zh: "后续任务", en: "Dependent tasks" }, place: "folded", order: 200, tab: relationsTab, as: "rows", says: { one: { zh: "1 项后续任务", en: "1 dependent task" }, many: { zh: "{n} 项后续任务", en: "{n} dependent tasks" } },
      add: {
        name: { zh: "添加后续任务", en: "Add a task that follows" }, typed: ({ key }, title) => act(createTask, { title, prerequisites: [key] }, []),
        chosen: ({ key, revision }, all) => act(updateTask, { tasks: all.map(one => one.key), set: { prerequisites: { add: [key] } } }, [revision, ...all.map(one => one.revision)]),
      },
    }),
    places: on.part({ name: { zh: "所在笔记", en: "Source notes" }, place: "folded", order: 205, as: "rows" }),
    related: on.part<Related extends Key<infer K> ? K : never>({
      name: decisionFields.related, place: "folded", order: 210, tab: relationsTab, as: "rows",
      add: { name: { zh: "添加相关条目", en: "Add a related item" }, chosen: ({ key, revision }, all) => act(updateDecision, { decision: key, set: { related: { add: all.map(one => one.key) } } }, [revision]) },
    }),
    follows: on.part<"decision">({ name: decisionFields.follows, place: "folded", order: 215, tab: relationsTab, as: "rows",
      add: { name: { zh: "添加前一条决策", en: "Add an earlier decision" }, chosen: ({ key, revision }, all) => act(updateDecision, { decision: key, set: { follows: { add: all.map(one => one.key) } } }, [revision]) },
    }),
    replaces: on.part<"decision">({ name: decisionFields.replaces, place: "folded", order: 220, tab: relationsTab, as: "rows",
      add: { name: { zh: "取代之前的决策", en: "Replace an earlier decision" }, chosen: ({ key, revision }, all) => act(updateDecision, { decision: key, set: { replaces: { add: all.map(one => one.key) } } }, [revision]) },
    }),
    history: on.part({ name: { zh: "历史", en: "History" }, place: "folded", order: 400, as: "own" }),
  },
  creates: {
    by: createDecision, stays: true, name: { zh: "新决策", en: "New decision" }, needs: ["question"], asks: { zh: "要决定什么？", en: "What has to be decided?" }, missing: { zh: "写好问题就能新建。", en: "It can be created once it has a question." },
    act: (values: Of<typeof createDecision.input>) => act(createDecision, values, []), made: ({ decisions }: Of<typeof written>) => decisions[0]!,
  },
});

export const openDecisions = operation({
  id: "decision.open", feature: "decision.browse", does: "read", agent: "may",
  name: { zh: "打开决策", en: "Open decisions" },
  what: { zh: "打开可搜索的决策列表。", en: "Opens the searchable list of decisions." },
  input: shape({}), output: shape({ shown: one(["here", "offered"]) }),
});

export const decisionList = view({ id: "decision.list", feature: "decision.browse", name: { zh: "决策", en: "Decisions" }, icon: "scale", place: "main", rank: 30, picture: true, type: "orbit-decisions" });

export const decisionBoardKind: KindData = {
  of: "decision",
  name: { zh: "决策", en: "Decisions" },
  icon: "scale",
  fields: {
    state: { name: { zh: "状态", en: "State" }, can: ["column", "group", "order", "filter"], width: 130 },
    votes: { name: { zh: "投票", en: "Votes" }, for: "team", can: ["column"], width: 96 },
    closes: { name: decisionFields.closes, none: { zh: "无截止时间", en: "No deadline" }, can: ["column", "order", "filter"], width: 136 },
    outcome: { name: decisionFields.outcome, none: { zh: "未定", en: "Undecided" }, can: ["column"], width: 180 },
    priority: { name: decisionFields.priority, can: ["column", "group", "order", "filter"], width: 84 },
    owner: { name: { zh: "发起人", en: "Owner" }, for: "team", can: ["column", "group", "filter"], width: 124 },
    again: { name: decisionFields.again, can: ["column", "order", "filter"], width: 120, rare: true },
    waitingMe: { name: { zh: "待我处理", en: "Needs me" }, for: "team", can: ["filter"] },
    due: { name: { zh: "该再看一次", en: "Look again" }, can: ["filter"] },
    older: { name: { zh: "较早结束", en: "Older closed" }, can: ["filter"] },
    archived: { name: decisionFields.archived, can: ["filter"] },
  },
  chips: {
    open: { name: { zh: "待决定", en: "Open" }, filters: { state: ["open", "draft", "counting", "tie", "unanswered", "incomplete"] } },
    mine: { name: { zh: "待我处理", en: "Needs me" }, for: "team", tone: "warn", filters: { waitingMe: [true] } },
    due: { name: { zh: "该再看一次", en: "Look again" }, filters: { due: [true] } },
  },
  views: {
    list: { layout: "list", group: "state", order: [{ field: "state" }, { field: "closes" }], fields: ["state", "votes", "closes", "outcome"], done: 0 },
    table: { layout: "table", group: "state", order: [{ field: "state" }, { field: "closes" }], fields: ["state", "votes", "closes", "outcome", "priority", "owner"], done: 0 },
    columns: { layout: "columns", group: "state", order: [{ field: "closes" }], fields: ["votes", "closes", "outcome"], done: "all" },
  },
  states: { done: { older: [true] }, archived: { archived: [true] } },
};

export const decisionBlockKind = give(kinds, {
  id: "decision.block", feature: "component.decision-block", order: 60,
  data: {
    name: "decision", icon: "scale", words: { zh: "决策", en: "Decision" },
    when: { zh: "一个决策或投票，在讨论它的地方直接回答。", en: "One decision or vote, answered where it is discussed." },
    examples: [{ zh: "decision: 第一版印多少册？\nid: decision:7d4e2a90-4c1b-4e8f-9a21-5f8b3c10d2e4", en: "decision: How many copies for the first print?\nid: decision:7d4e2a90-4c1b-4e8f-9a21-5f8b3c10d2e4" }],
  },
});
export const decisionsBlockKind = give(kinds, {
  id: "decision.list-block", feature: "decision.card", order: 65,
  data: {
    name: "decisions", icon: "scale", words: { zh: "决策列表", en: "Decisions" },
    when: { zh: "还没定的，或者已经定下的事，每件都能点开。", en: "What is still open, or what was decided, with the way to each." },
    examples: [
      { zh: "decisions: 待处理的决策\nstatus: open", en: "decisions: Open decisions\nstatus: open" },
      { zh: "decisions: 已决定的事项\nstatus: decided", en: "decisions: Settled decisions\nstatus: decided" },
    ],
  },
});

const metrics: readonly Metric[] = [
  { id: "decision.started", name: { zh: "提出的决策", en: "Decisions started" }, unit: units.decisions, how: { zh: "记下的待决定问题，算在记下的那一天和记下它的人名下。删除的不算。", en: "Questions that were written down, on that day and for whoever wrote them. Deleted ones don’t count." } },
  { id: "decision.decided", name: { zh: "作出的决定", en: "Decisions made" }, unit: units.decisions, how: { zh: "现在有结果的决策，算在作出决定的那一天。重新决定的，只算最后一次。", en: "Decisions that have an outcome now, on the day it was settled. One that was decided again counts once, on the last day." } },
  { id: "decision.voted", name: { zh: "投出的票", en: "Votes cast" }, unit: units.votes, when: "team",
    how: { zh: "只计算当前有效的选票。改投后按最后一次投票的日期计一票，撤回的不算。", en: "Only valid ballots count. A changed vote counts once on its latest date. Withdrawn ballots don’t count." } },
  { id: "decision.open", name: { zh: "待决定的问题", en: "Open decisions" }, unit: units.decisions, now: true, how: { zh: "现在还没有结果的问题，归档的和已被取代的不算。", en: "Questions without an outcome now, except archived and replaced ones." } },
];

const path = text(1_100, { zh: "笔记在仓库中的路径", en: "Path of the note in the vault" });
const since = text(40, { zh: "读取笔记时的版本", en: "Note version that was read" });
const at = whole(0, 100_000_000, { zh: "正文的位置，按换行符计数", en: "Offset in the note with LF line endings" });
const location = { path: maybe(path), since: maybe(since), at: maybe(at) };
const receipt = text(200, { zh: "这次插入的撤销密钥", en: "Receipt for undoing this insertion" });
const placedNote = { decision, block: text(8_192), path: orNull(path), version: orNull(since), receipt: orNull(receipt) };
const place = shape({ file: fileKey, path: orNull(path), state: one(["here", "archived", "deleted", "pending"]), at: list(at, 500) });

export const placeDecision = operation({
  id: "decision.place", feature: "decision.place", does: "reach", agent: "may", resumes: true,
  name: { zh: "把决策放进笔记", en: "Put the decision in a note" },
  what: { zh: "插入引用同一决策的交互块。指定位置时请带上看到的笔记版本。", en: "Inserts a block referring to this decision. Supply the note version with an explicit offset." },
  input: shape({ decision, ...location }), output: shape(placedNote),
  says: ({ decision }, language, name) => language === "zh" ? `插入“${name(decision)}”` : `Insert “${name(decision)}”`,
});

export const copyDecision = operation({
  id: "decision.copy-block", feature: "decision.place", does: "reach", agent: "may", uses: [clipboard],
  name: { zh: "复制决策块", en: "Copy decision block" },
  what: { zh: "返回可粘贴到其他笔记的决策块，仅本人操作时复制到剪贴板。", en: "Returns the block for another note. Only a person’s press also copies it to the clipboard." },
  input: shape({ decision }), output: shape({ block: placedNote.block, copied: flag() }),
  says: (_, language) => language === "zh" ? "复制决策块" : "Copy decision block",
});

export const decisionPlaces = operation({
  id: "decision.places", feature: "decision.places", does: "read", agent: "may",
  name: { zh: "决策所在的笔记", en: "Notes containing a decision" },
  what: { zh: "列出当前可见的引用位置，包含归档、移动和已删除的笔记。", en: "Lists visible references to a decision, including renamed, archived and deleted notes." },
  input: shape({ decision }), output: shape({ places: list(place, 10_000), archived: flag() }),
});

export const quickDecision = operation({
  id: "decision.quick", feature: "decision.quick", does: "reach", agent: "may", resumes: true,
  name: { zh: "把列表变成决策", en: "Turn a list into a decision" },
  what: { zh: "以列表上方的文字为问题，把选中的列表变成选项。团队投票默认三天后截止。", en: "Uses the line above a selection as the question and the list as options. Team votes end in three days by default." },
  input: shape({ ...location, end: maybe(at), question: maybe(text(300)), options: maybe(list(text(200), 20)), closes: maybe(day()) }),
  output: shape({ shown: one(["dialog", "placed"]), ...placedNote, decision: orNull(decision) }),
  says: (_, language) => language === "zh" ? "从笔记新建决策" : "Create a decision from the note",
});

export const requestDecision = operation({
  id: "decision.request", feature: "decision.request", does: "reach", agent: "may",
  name: { zh: "提议决策", en: "Propose a decision" },
  what: { zh: "从带有 #决策 的段落打开新决策，保留来源，不写入笔记。", en: "Opens a new decision from a #decision paragraph with a link back to the source, without writing to the note." },
  input: shape({ ...location, file: maybe(fileKey), paragraph: maybe(text(10_000)), task: maybe(key("task")) }),
  output: shape({ shown: one(["dialog", "offered"]) }),
  says: (_, language) => language === "zh" ? "提议决策" : "Propose a decision",
});

export const undoPlacement = operation({
  id: "decision.undo-placement", feature: "decision.quick", does: "reach", agent: "may",
  name: { zh: "撤销插入决策", en: "Undo decision insertion" },
  what: { zh: "恢复原文。由这次插入创建的决策也一起撤销，已有决策保留。", en: "Restores the original text and undoes only the decision created by that insertion." },
  input: shape({ receipt }), output: shape({ path }),
  says: (_, language) => language === "zh" ? "撤销插入决策" : "Undo decision insertion",
});

const cards = list(shape({ decision, at }), 500);
export const placementIndex = collection({
  id: "decision.placements", feature: "decision.places", name: { zh: "本机的决策位置", en: "Decision positions on this device" }, place: "device",
  key: { key: key("placement") }, fields: { file: maybe(fileKey), cards },
});
export const keepPlacements = operation({
  id: "decision.keep-placements", feature: "decision.places", does: "write", agent: "never", silent: true,
  name: { zh: "记下决策位置", en: "Remember decision positions" },
  what: { zh: "仅由决策模块在笔记发生变化时更新本机索引。", en: "Only the decision module updates this device’s index when a note changes." },
  input: shape({ file: fileKey, cards }), writes: [writes(placementIndex, { create: true, fields: ["cards"] })],
});
export type NoteOperation = "placeDecision" | "copyDecision" | "decisionPlaces" | "quickDecision" | "requestDecision" | "undoPlacement" | "keepPlacements";

export const decisionModule = contract({
  id: "decision", name: { zh: "决策", en: "Decisions" }, what: { zh: "记下要决定的问题、选项、结果和理由，以后还能查到。", en: "Keeps questions to decide with their options, outcome and reason, so that they can be looked up later." },
  alarms: true, needs: [detailModule, taskModule],
  collections: [decisions, decisionDrafts, placementIndex, proposals], reads: [registeredFiles, projects, tasks],
  operations: { applyDecision, archiveDecision, conclude, copyDecision, correctWording, createDecision, deleteDecision, discardDecisionDraft, getDecision, decisionHistory, importLegacyDecisionDrafts, keepDecisionDraft, keepPlacements, listDecisions, listDecisionDrafts, objectToDecision, openDecisions, placeDecision, decisionPlaces, propose, purgeDecisionDraft, quickDecision, reopenDecision, requestDecision, restoreDecision, restoreDecisionDraft, reword, startVote, undoPlacement, updateDecision, vote, withdraw },
  events: [applied, concluded, created, deleted, restored, started, updated, voteCast], signals: [turned],
  gives: [
    decisionBlockKind,
    give(boardKinds, { id: "decision.board", feature: "board.kinds", data: decisionBoardKind }),
    give(counted, { id: "decision.counted", feature: "metrics.decisions", data: { metrics } }),
    command(openNew, { id: "decision.create", name: { zh: "新建决策", en: "New decision" }, input: { by: createDecision.id }, icon: "scale", replaces: ["team/orbit-decisions/command/insert-decision", "team/orbit-decisions/command/start-vote", "personal/orbit-board/command/new-choice", "personal/orbit-personal/command/insert-choice"] }),
    give(dated, { id: "decision.dated", feature: "decision.again", data: {} }),
    way("menu", quickDecision, { id: "decision.from-list", at: "editor", group: "change", icon: "scale", when: { workspace: "solo" }, name: { zh: "把列表变成决策", en: "Turn into a decision" } }),
    give(happened, { id: "decision.happened", feature: "decision.start-end", data: { name: { zh: "投票结果", en: "Vote results" }, tells: tellDecisions }, when: { workspace: "team" } }),
    give(items, { id: "decision.item", feature: "detail.item", data: decisionItem }),
    way("link", openDecisions, { id: "decision.link" }),
    decisionList,
    decisionsBlockKind,
    give(managedNotes, { id: "decision.notes", feature: "decision.place", data: {} }),
    give(parts, { id: "decision.of-project", feature: "project.page", data: { on: ["project"], name: { zh: "决策", en: "Decisions" }, place: "folded", order: 200, as: "rows" } }),
    command(openDecisions, { icon: "scale", replaces: ["team/orbit-decisions/command/open-decision"] }),
    give(progress, { id: "decision.progress", feature: "inbox.progress", data: {} }),
    give(reference, { id: "decision.reference", feature: "lifecycle.reference-registry", data: {} }),
    way("menu", requestDecision, { at: "editor", group: "open", icon: "scale" }),
    give(triggers, { id: "decision.slash", feature: "decision.quick", data: { opens: "/", where: ["note"], order: 160 } }),
    give(ties, { id: "decision.ties", feature: "decision.waits", data: { kind: "decision" } }),
    { ...way("menu", quickDecision, { id: "decision.turn-into", at: "editor", group: "change", icon: "vote", when: { workspace: "team" }, name: { zh: "把列表变成投票", en: "Turn into a vote" } }), feature: "decision.start-end" },
    give(waiting, { id: "decision.waiting", feature: "decision.reminders", data: {} }),
  ],
  labels: { ...decisionFields, ...sides },
  skill: {
    zh: "使用者在几个办法之间犹豫时，用 decision.create 写下问题、选项和各自的优缺点，再用 decision.update 补充。不要代为决定：decision.conclude 只接受人的按键。要回答“当初为什么这样定”，用 decision.list 和 decision.get。任务要等决定时，把决策加为任务的前置。",
    en: "When somebody hesitates between several ways, write the question, the options, and what speaks for and against them with decision.create, and add to it with decision.update. Never decide for them: decision.conclude takes only a person's press. To answer why something was settled so, use decision.list and decision.get. When a task has to wait for a decision, add the decision to its prerequisites.",
  },
});
