import { decisionLimits, updateDecision, type Decision } from "../../contracts/decision.ts";
import type { Of, Stay } from "../../kernel/index.ts";
import { EditableWord, fill, h, menu, pair, PickerList, PlainField, sentence, state, type Child, type PickerOption, type Words } from "../../ui/index.ts";
import type { People } from "./people.ts";
import { breakerOf, ownerOf, type Who } from "./poll.ts";

type Rules = NonNullable<Of<typeof updateDecision.input>["rules"]>;
const words = {
  everyone: ["所有人", "Everyone"], people: ["{n} 人", "{n} people"], voters: ["投票人", "Voters"], breaker: ["平票拍板人", "Tie-breaker"], quorum: ["至少几人投票", "Minimum voters"], answers: ["答法", "How to answer"], needs: ["得票要求", "What it takes"], own: ["自己写答案", "Answers in one’s own words"],
  one: ["每人选一个", "with one answer each"], several: ["每人可选几个", "with several answers each"], most: ["得票最多的胜出", "the most votes win"], half: ["须得到过半数选票", "it takes more than half of the votes"], may: ["可以", "may"], not: ["不能", "can’t"],
} satisfies Record<string, Words>;

/** How a draft will be voted on, as sentences whose words the owner changes; everybody else reads them. */
export function rulesOf(stay: Stay, people: People, change: (rules: Rules, event?: Event) => unknown, resolve?: Who) {
  const query = state(""), quorum = state("");
  const name = (person: string): Words => pair(people.name(person, stay)), listed = (person: string): Words => pair(people.listed(person, stay));
  const who = (label: Words, chosen: readonly string[], multiple: boolean, pick: (person: string, had: boolean, event: Event) => unknown) => (close: () => void): Child => h(PickerList, { spec: {
    label, kind: "generic", workspace: "team", wakeableOnly: false, multiple, showSearch: true, inline: false, query, selectedIds: () => chosen,
    options: (): readonly PickerOption[] => people.known(stay).map(id => ({ id, label: listed(id) })), onClose: () => { query.value = ""; close(); },
    onSelect: ({ id }: PickerOption, event: Event) => { void pick(id, chosen.includes(id), event); if (!multiple) close(); },
  } });
  return (row: Decision, writes: boolean): Child => {
    const owner = ownerOf(row, resolve), breaker = breakerOf(row, resolve), least = row.quorum ?? 1, word = (label: Words, value: Words, change: unknown): Child | Words => writes ? h(EditableWord, { name: label, value, change: change as never }) : value;
    const either = (on: boolean, yes: Words, no: Words, rules: (on: boolean) => Rules) => ({ turn: menu([false, true].map(to => ({ id: String(to), label: to ? yes : no, checked: to === on, onPress: ({ event }) => { void change(rules(to), event); } }))) });
    const all = row.voters.map(listed), voters: Words = !all.length ? words.everyone : all.length < 4 ? [all.map(([zh]) => zh).join("、"), all.map(([, en]) => en).join(", ")] : fill(words.people, { n: all.length });
    return [
      sentence(["{who}可以投票，{answers}。", "{who} can vote, {answers}."], {
        who: word(words.voters, voters, { slip: who(words.voters, row.voters, true, (id, had, event) => change({ voters: had ? row.voters.filter(one => one !== id) : [...row.voters, id] }, event)) }),
        answers: word(words.answers, row.several ? words.several : words.one, either(row.several, words.several, words.one, several => ({ several, ...several && { majority: false } }))),
      }),
      sentence(row.majority ? ["至少 {least} 投票才算数，平票由{breaker}拍板，不必过半数。", "At least {least} must vote, and a tie is settled by {breaker}, also without more than half."] : ["至少 {least} 投票才算数，平票由{breaker}拍板。", "At least {least} must vote, and a tie is settled by {breaker}."], {
        least: word(words.quorum, [`${least} 人`, least === 1 ? "1 person" : `${least} people`], { slip: (close: () => void) => {
          quorum.value = String(least);
          return h(PlainField, { label: words.quorum, kind: "number", place: "slip", min: 1, max: decisionLimits.atOnce, value: quorum, first: true, onCommit: async (typed: string, event: Event | undefined) => { await change({ quorum: Number(typed) || 1 }, event); close(); } });
        } }),
        breaker: word(words.breaker, name(breaker), { slip: who(words.breaker, [breaker], false, (id, _had, event) => change({ tieBreaker: id === owner ? null : id }, event)) }),
      }),
      sentence(["投票人{own}写别的答案，{needs}。", "Voters {own} write another answer, and {needs}."], {
        own: word(words.own, row.own ? words.may : words.not, either(row.own, words.may, words.not, own => ({ own }))),
        needs: row.several ? words.most : word(words.needs, row.majority ? words.half : words.most, either(row.majority, words.half, words.most, majority => ({ majority }))),
      }),
    ];
  };
}
