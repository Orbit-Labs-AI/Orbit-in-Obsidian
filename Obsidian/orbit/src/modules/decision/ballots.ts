import { decisionRefusals, decisions, vote, withdraw, wordingOf, type Decision } from "../../contracts/decision.ts";
import { act, type Act, type Send } from "../../contracts/detail.ts";
import { Refusal, type Stay } from "../../kernel/index.ts";

/** What somebody answers: options, words of his own, or nothing. */
export interface Ballot { readonly options: readonly string[]; readonly words: string }
export const nothing: Ballot = { options: [], words: "" };
export const isEmpty = ({ options, words }: Ballot): boolean => !options.length && !words;
const same = (a: Ballot, b: Ballot) => a.words === b.words && a.options.join() === b.options.join();

/** A ballot stays in the history. So what takes one back is the next one: the answer that stood before, or none. */
export const cast = (row: Decision, ballot: Ballot): Act => isEmpty(ballot)
  ? act(withdraw, { decision: row.key, wording: wordingOf(row) }, [row.$.revision])
  : act(vote, { decision: row.key, wording: wordingOf(row), options: ballot.options, ...ballot.words && { words: ballot.words } }, [row.$.revision]);

type Pick = { readonly row: Decision; readonly ballot: Ballot; readonly event: unknown };
/** Of presses that follow each other quickly the last one is written after the first. True for the call that wrote them. */
export function ballotWriter(stay: Stay, send: Send) {
  let writing = false, waiting: Pick | undefined;
  const save = async ({ row, ballot, event }: Pick): Promise<void> => {
    const done = await send(cast(row, ballot), event), next = waiting;
    waiting = undefined;
    if (!next || same(next.ballot, ballot)) return;
    const after = stay.get(decisions, row.key);
    if (!after || !done.act || stay.wrote(decisions, row.key, "ballots", stay.me)?.act !== done.act || wordingOf(after) !== wordingOf(next.row)) {
      throw new Refusal("changed", decisionRefusals.changed);
    }
    await save({ ...next, row: after });
  };
  return async (row: Decision, ballot: Ballot, event: unknown): Promise<boolean> => {
    if (writing) { waiting = { row, ballot, event }; return false; }
    writing = true;
    try { await save({ row, ballot, event }); return true; }
    finally { writing = false; waiting = undefined; }
  };
}
