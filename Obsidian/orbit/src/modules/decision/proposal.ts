import { proposals, standing, wordingOf, type Decision, type DecisionKey } from "../../contracts/decision.ts";
import { digest, type Key, type Look, type Rec } from "../../kernel/index.ts";
import { authorOf, writtenAt } from "../../shared/author.ts";
import { blocked, type Poll } from "./poll.ts";

export const proposalKey = (decision: DecisionKey, person: string): Key<"proposal"> => `proposal:${digest(JSON.stringify([decision, person]))}`;

export function countSeen(row: Decision, current: Poll | null) {
  const ballots = current?.count.tally.ballots.map(({ voter, at, choices, otherText }) => [voter, at, choices, otherText] as const);
  return digest(JSON.stringify([row.asked, ballots?.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)]));
}

export function turn(row: Decision, current: Poll | null, person: string) {
  if (row.archived || blocked(row)) return false;
  return !current ? !standing(row) : current.state === "tie" ? current.tieBreaker === person : current.state === "unanswered" && current.owner === person;
}

export function suggestion(row: Decision, current: Poll | null, person: string, draft: Rec<typeof proposals> | undefined) {
  if (!draft?.$.private || draft.$.open.length || draft.decision !== row.key || !turn(row, current, person)) return;
  const author = authorOf(draft.$.last);
  if (author?.person !== person || draft.wording !== wordingOf(row) || draft.count !== countSeen(row, current)) return;
  const { outcome = [], words } = draft.answer;
  if (current?.state === "tie") {
    const { tied, otherText } = current.count.result;
    if (words ? !tied?.includes("other") || words !== otherText : outcome.length !== 1 || !tied?.includes(outcome[0]!)) return;
  }
  return { ...draft.answer, by: { person, agent: author.agent?.id ?? null, at: writtenAt(draft.$.last) } };
}

export function preparedFor(row: Decision, current: Poll | null, eye: Look) {
  if (eye.by.agent || !turn(row, current, eye.by.person)) return;
  return suggestion(row, current, eye.by.person, eye.get(proposals, proposalKey(row.key, eye.by.person)));
}
