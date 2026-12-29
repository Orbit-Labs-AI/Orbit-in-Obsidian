import { decisions, proposals, standing, wordingOf, type Decision, type DecisionKey } from "../../contracts/decision.ts";
import { digest, type Key, type Look, type Rec } from "../../kernel/index.ts";
import { authorOf, writtenAt } from "../../shared/author.ts";
import { blocked, type Poll } from "./poll.ts";

export const proposalKey = (decision: DecisionKey, person: string): Key<"proposal"> => `proposal:${digest(JSON.stringify([decision, person]))}`;

export function countSeen(row: Decision, current: Poll | null, look: Pick<Look, "wrote">) {
  const ballots = current?.count.tally.ballots.map(({ voter, at, choices, otherText }) => [voter, at, choices, otherText] as const);
  return digest(JSON.stringify([row.asked, look.wrote(decisions, row.key, "outcome")?.act, ballots?.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)]));
}

export function turn(row: Decision, current: Poll | null, person: string) {
  if (row.archived || blocked(row)) return false;
  return !current ? !standing(row) : current.state === "tie" ? current.tieBreaker === person : current.state === "unanswered" && current.owner === person;
}

export function isTied(current: Poll, options: readonly string[], words?: string) {
  const { tied, otherText } = current.count.result;
  return words?.trim() ? tied?.includes("other") && words.trim() === otherText : options.length === 1 && tied?.includes(options[0]!);
}

export function suggestion(row: Decision, current: Poll | null, eye: Look, source?: Rec<typeof proposals>) {
  const { person, agent } = eye.by;
  if (agent || !turn(row, current, person)) return;
  const draft = source ?? eye.get(proposals, proposalKey(row.key, person));
  if (!draft?.$.private || draft.$.open.length || draft.decision !== row.key) return;
  const author = authorOf(draft.$.last);
  if (author?.person !== person || draft.wording !== wordingOf(row) || draft.count !== countSeen(row, current, eye)) return;
  const { outcome = [], words } = draft.answer;
  if (current?.state === "tie" && !isTied(current, outcome, words)) return;
  return { ...draft.answer, by: { person, agent: author.agent?.id ?? null, at: writtenAt(draft.$.last) } };
}
