import type { MayChange } from "../../contracts/access.ts";
import type { Task } from "../../contracts/task.ts";
import { decisions, proposals, standing, wordingOf, type Decision, type DecisionKey } from "../../contracts/decision.ts";
import { digest, type Context, type Key, type Look, type Rec } from "../../kernel/index.ts";
import { authorOf } from "../../shared/author.ts";
import { blocked, type Poll } from "./poll.ts";

export const taskRead = (row: Task) => ({
  task: row.key, title: digest(row.title), status: row.status,
  assignees: digest(JSON.stringify(row.assignees)), repeat: digest(JSON.stringify(row.repeat)),
});

export const proposalKey = (decision: DecisionKey, person: string): Key<"proposal"> => `proposal:${digest(JSON.stringify([decision, person]))}`;

export const mayChangeProposal: MayChange<typeof proposals> = (change, by) => {
  const decision = change.is === "create" ? change.set.decision : change.before.decision;
  const mine = decision && proposalKey(decision, by.person) === change.key;
  if (mine && (change.is === "create" || change.before.$.private && authorOf(change.before.$.made)?.person === by.person &&
    !(change.is === "change" && change.field === "decision" && change.new !== decision))) return { yes: true };
  return { yes: false, code: "not-owner", says: { zh: "只有拟定人可以改这份草稿。", en: "Only the writer can change this draft." } };
};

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

type Receipt = Pick<Rec<typeof proposals>, "wording" | "count"> & Pick<Rec<typeof proposals>["answer"], "checks"> & {
  readonly key: Key<"proposal">; readonly agent: string | null;
};
const shown = new WeakMap<Context, Map<string, Receipt>>();

export function reviewed(context: Context, row: Decision, current: Poll | null, look: Pick<Look, "by" | "wrote">, version?: string) {
  const key = proposalKey(row.key, look.by.person), reads = shown.get(context);
  const receipt = version ? reads?.get(version) : reads?.get(key);
  if (receipt?.key === key && receipt.wording === wordingOf(row) && receipt.count === countSeen(row, current, look) && turn(row, current, look.by.person)) return receipt;
  return undefined;
}

export function suggestion(context: Context, row: Decision, current: Poll | null, eye: Look, source?: Rec<typeof proposals>) {
  const { person, agent } = eye.by;
  if (agent || !turn(row, current, person)) return;
  const draft = source ?? eye.get(proposals, proposalKey(row.key, person));
  if (!draft?.$.private || draft.$.open.length || draft.decision !== row.key) return;
  const { by, outcome = [], words } = draft.answer;
  if (by.person !== person || draft.wording !== wordingOf(row) || draft.count !== countSeen(row, current, eye)) return;
  if (current?.state === "tie" && !isTied(current, outcome, words)) return;
  const { checks, ...answer } = draft.answer, version = digest(draft.$.revision);
  let reads = shown.get(context);
  if (!reads) { reads = new Map(); shown.set(context, reads); }
  const receipt = { key: draft.key, wording: draft.wording, count: draft.count, agent: by.agent, checks };
  for (const id of [version, draft.key]) {
    reads.delete(id);
    reads.set(id, receipt);
    if (reads.size > 128) reads.delete(reads.keys().next().value!);
  }
  return { ...answer, version };
}
