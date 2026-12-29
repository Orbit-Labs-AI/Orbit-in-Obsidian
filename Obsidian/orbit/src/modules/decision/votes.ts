import { correctWording, decisionFields, decisions, decisionRefusals, reword, turned, updateDecision, wordingOf, type Decision, type DecisionKey, type pollShown } from "../../contracts/decision.ts";
import { sends } from "../../contracts/detail.ts";
import { digest, type Context, type Draw, type Name, type Of, type Stay } from "../../kernel/index.ts";
import { createElement, Fragment } from "preact";
import {
  keepWords, ActionRow, AlertBar, asWritten, Button, fill, h, mount, Native, pair, Segmented, sentence, state, UnfoldingAction, WritingField, written, type Child, type From, type Keep, type Life, type State, type Words,
} from "../../ui/index.ts";
import { why } from "./list.ts";
import type { People } from "./people.ts";
import { managesDecision, poll, showPoll, type Poll, type Who } from "./poll.ts";
import { rulesOf } from "./rules.ts";

type Shown = Of<typeof pollShown>;
/** Why a ballot doesn’t count, in words. */
const notCounted = {
  agent: ["不是本人投的", "it wasn’t cast by the person"], eligibility: ["不在投票人之列", "not among the voters"], deadline: ["截止以后才投", "cast after the deadline"], conflict: ["同时有两张不同的选票", "two different votes at once"],
  "wording-changed": ["问题后来变了", "the question has changed since"], "option-removed": ["这个选项已经移除", "the option was removed"], "other-disabled": ["现在不能自己写答案", "answers in one’s own words are no longer allowed"],
  mode: ["现在只能选一个", "only one answer is allowed now"], invalid: ["无法识别", "it can’t be read"],
} satisfies Record<string, Words>;
const list = (all: readonly Name[]): Name => ({ zh: all.map(({ zh }) => zh).join("、"), en: all.map(({ en }) => en).join(", ") });

/** What the folded line says about a vote. Two who are missing are named, more are counted; that one's own vote is missing the page itself shows. */
export function votesSay(row: Decision, { state }: Poll, { ballots, missing, excluded }: Shown, me: string, name: (person: string) => Name): Name | null {
  const all = row.voters.length, n = ballots.length, open = state === "open", others = open ? missing?.filter(one => one !== me) ?? [] : [];
  if (state === "draft") return all ? { zh: `${all} 人可以投票`, en: all === 1 ? "1 person can vote" : `${all} people can vote` } : { zh: "所有人都可以投票", en: "Everyone can vote" };
  const said: Name = all ? { zh: `${all} 人中 ${n} 人${open ? "已投票" : "投了票"}`, en: `${n} of ${all} ${open ? "have voted" : "voted"}` }
    : n ? { zh: `${n} 人已投票`, en: `${n} ${n === 1 ? "person" : "people"} ${open ? n === 1 ? "has voted" : "have voted" : "voted"}` } : { zh: open ? "还没有人投票" : "没有人投票", en: open ? "Nobody has voted yet" : "Nobody voted" };
  const left = !others.length ? null : others.length < 3 ? list(others.map(name)) : { zh: `${others.length} 人`, en: String(others.length) };
  return {
    zh: [said.zh, ...left ? [`还差${/^[\w]/.test(left.zh) ? " " : ""}${left.zh}`] : [], ...excluded.length ? [`${excluded.length} 票没有算入`] : []].join("，"),
    en: [said.en, ...left ? [`${left.en} ${others.length === 1 ? "hasn’t" : "haven’t"}`] : [], ...excluded.length ? [`${excluded.length} ${excluded.length === 1 ? "doesn’t" : "don’t"} count`] : []].join(", "),
  };
}

export const votes = (context: Context, people: People, who?: Who): Draw => (screen, stay) => {
  mount(screen, stay, surface => {
    const { item } = screen.input as { item: DecisionKey }, send = sends(stay, screen.pressed), error = state<Words | null>(null), tick = state(0);
    const prefix = digest(JSON.stringify([stay.me, stay.workspace.name, item, "wording"]));
    const keep = (id: string): Keep => keepWords(surface.ground.host, ["decision", "wording", prefix, id], { legacy: `${prefix}:${id}:draft:plain` });
    const nearby = surface.live<Decision>(decisions, { where: (row: Decision) => row.key === item || row.replaces.includes(item) });
    stay.on(turned, ({ decision }) => { if (decision === item) tick.value++; });
    surface.life.own(people.follow(stay, () => { tick.value++; }));
    const run = async (work: () => PromiseLike<unknown>) => { try { error.value = null; await work(); return true; } catch (failure) { error.value = why(failure); return false; } };
    const rules = rulesOf(stay, people, (rules, event) => { const row = nearby.peek().find(one => one.key === item); return row && run(() => send({ by: updateDecision, input: { decision: item, rules }, expect: [row.$.revision] }, event)); }, who);
    /** The question as the owner found it when he began to change it, with his words. */
    const draft = state<{ readonly from: Decision; readonly question: State<string>; readonly options: readonly { readonly id: string; readonly words: State<string> }[]; readonly removed: State<readonly string[]>; readonly added: State<string>; readonly kind: State<string> } | null>(null);
    const begin = (row: Decision) => { draft.value = { from: row, question: state(row.question), options: row.options.map(({ id, words }) => ({ id, words: state(words) })), removed: state([]), added: state(""), kind: state("") }; };

    const wording = (row: Decision, count: number): Child => {
      const { from, question, options, removed, added, kind } = draft.value!, gone = removed.value, more = added.value.trim(), other = gone.length > 0 || more !== "", stale = wordingOf(from) !== wordingOf(row);
      const changed = options.filter(one => !gone.includes(one.id) && one.words.value.trim() !== from.options.find(old => old.id === one.id)!.words), touched = other || changed.length > 0 || question.value.trim() !== from.question;
      const save = ({ event }: From) => run(async () => {
        const sent = new Map([["question", question.peek()], ["added", added.peek()], ...options.map(({ id, words }) => [id, words.peek()] as const)]);
        const change = { decision: item, wording: wordingOf(from), question: question.peek().trim(), options: changed.map(({ id, words }) => ({ id, words: words.peek().trim() })) };
        await (count && kind.peek() === "anew" || !count && other ? send({ by: reword, input: { ...change, remove: gone, add: more ? [more] : [] }, expect: [row.$.revision] }, event) : send({ by: correctWording, input: change, expect: [row.$.revision] }, event));
        let newer = false;
        for (const [id, text] of sent) {
          const device = keep(id), held = device.read("draft:plain") as { values: { value: string } } | null;
          if (held && held.values.value !== text) newer = true;
          else if (held) device.write("draft:plain", null);
        }
        if (!newer && draft.peek()?.from === from) draft.value = null;
      });
      return [
        stale && h(AlertBar, { tone: "warn", text: pair(decisionRefusals.reworded), exits: [{ label: ["从现在的措辞重新改", "Begin again from the new words"], onPress: () => { begin(row); } }] }),
        h(WritingField, { key: "question", lines: "one", label: pair(decisionFields.question), value: question, keep: keep("question"), first: true }),
        h(Native, { key: "begin", mount: (_: HTMLElement, life: Life) => { life.frame(() => screen.el.querySelector<HTMLElement>("[data-first]")?.focus()); } }),
        ...options.filter(one => !gone.includes(one.id)).map(({ id, words }) => h(ActionRow, { key: id, label: pair(decisionFields.options), end: options.length - gone.length + (more ? 1 : 0) > 2 && h(UnfoldingAction, { label: ["移除", "Remove"], icon: "minus", onPress: () => { removed.value = [...gone, id]; } }) },
          h(WritingField, { lines: "one", label: pair(decisionFields.options), value: words, keep: keep(id) }))),
        h(WritingField, { key: "added", lines: "one", label: ["再加一个选项", "One more option"], value: added, keep: keep("added") }),
        count > 0 && touched && h(Segmented, { label: ["这次修改", "This change"], along: "column", value: kind, options: [
          { id: "slip", label: ["只是更正", "Only a correction"], note: [`意思不变，${count} 张选票继续有效。`, count === 1 ? "It means the same; the vote that was cast goes on counting." : `It means the same; the ${count} votes that were cast go on counting.`], ...other && { blocked: ["选项有增减，只能重新投票", "Options were added or removed, so people have to vote again"] as const } },
          { id: "anew", label: ["换个问题重新投", "A new question"], note: [`${count} 人要重新投票，原来的选票留在历史里。`, count === 1 ? "One person has to vote again; the old vote stays in the history." : `${count} people have to vote again; the old votes stay in the history.`] },
        ] }),
        h(ActionRow, { label: ["修改问题", "Change the question"] },
          h(Button, { tone: "main", label: ["保存", "Save"], onPress: save, ...stale || !touched || count > 0 && (!kind.value || other && kind.value === "slip") ? { blocked: !touched ? ["还没有修改", "Nothing has changed yet"] : ["请先说明这次修改属于哪一种", "Choose the type of change first"] } : {} }),
          h(Button, { label: ["取消", "Cancel"], onPress: () => { draft.value = null; } })),
      ];
    };

    return () => {
      const row = nearby.value.find(one => one.key === item);
      void tick.value;
      if (!row) return null;
      const frozen = row.archived || Boolean(row.missingPack) || nearby.value.length > 1 || row.$.open.length > 0, now = poll(row, stay, context.now(), who), info = showPoll(row, now, stay.me, !frozen), writes = !frozen && managesDecision(info.owner, stay);
      const name = (person: string): Words => pair(people.name(person, stay)), said = ({ labels = [], words }: { readonly labels?: readonly string[]; readonly words: string }): Child => {
        const all = [...labels, ...words ? [words] : []], between = surface.ground.host.language.value === "zh" ? "、" : ", ";
        return createElement(Fragment, null, ...all.flatMap((text, at) => [at > 0 && between, createElement(Fragment, { key: at }, written(text, surface.ground.host))]));
      };
      const label = (id: string) => row.options.find(one => one.id === id)?.words ?? "";
      if (now.state === "draft") return [error.value && h(AlertBar, { tone: "crit", text: error.value }), rules(row, writes)];
      if (draft.value && writes && now.state === "open") return [error.value && h(AlertBar, { tone: "crit", text: error.value }), wording(row, info.ballots.length)];
      const { missing, excluded, extensions, quorum, tieBreaker } = info, needs = now.state === "open" && info.ballots.length < quorum, left = missing && list(missing.map(one => people.listed(one, stay)));
      return [
        error.value && h(AlertBar, { tone: "crit", text: error.value }),
        left !== null && left.zh !== "" && sentence(now.state === "open" ? ["还没有投票：{who}。", "Not yet: {who}."] : ["没有投票：{who}。", "Didn’t vote: {who}."], { who: pair(left) }),
        needs && sentence(["至少要有 {n} 人投票才算数。", "It counts once {n} people have voted."], { n: asWritten(String(quorum)) }),
        sentence(row.majority ? ["须得到过半数选票。平票由{who}拍板，不必过半数。", "It takes more than half of the votes. A tie is settled by {who}, also without more than half."] : ["平票由{who}拍板。", "A tie is settled by {who}."], { who: name(tieBreaker) }, "side"),
        extensions > 0 && sentence(["投票的人还不够，已自动延长 {n} 次，每次三天。", "Too few had voted, so it was extended by three days, {n} so far."], { n: [String(extensions), extensions === 1 ? "once" : `${extensions} times`] }, "side"),
        ...excluded.map((one, at) => sentence(["没有算入：{who}选了{answer}（{why}）。", "Doesn’t count: {who}, {answer} ({why})."], { who: name(one.voter), answer: said(one), why: notCounted[one.reason as keyof typeof notCounted] ?? notCounted.invalid }, "side")),
        ...info.ballots.flatMap(one => one.late ? [sentence(["{who}在截止后改选{answer}，仍按原来的票计算。", "{who} changed to {answer} after the deadline; the earlier vote counts."], { who: name(one.voter), answer: said({ labels: one.late.options.map(label), words: one.late.words }) }, "side")] : []),
        writes && now.state === "open" && h(ActionRow, { label: ["修改问题", "Change the question"] }, h(Button, { icon: "pencil", label: ["修改问题或选项", "Change the question or options"], onPress: () => { begin(row); } })),
      ];
    };
  });
};
