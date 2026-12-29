import {
  decisions, pollShown, sameWordings, standing, turned, wordingOf,
  type Decision, type DecisionKey, type DecisionState, type Outcome,
} from "../../contracts/decision.ts";
import { localRights } from "../../contracts/access.ts";
import { identityChanged, identityReads, type IdentityReads } from "../../contracts/identity.ts";
import { digest, type By, type Watch, type Context, type FieldOf, type Of, type Stamp } from "../../kernel/index.ts";
import { authorOf } from "../../shared/author.ts";
import { localDay } from "../../shared/day.ts";
import { stageOf } from "../../shared/due.ts";
import { watchPoint } from "../../shared/points.ts";
import { countDecision, type BallotEvent, type CountedBallot, type ExtensionAct, type VoidBallot } from "./count/index.ts";

export type Who = (id: string, written: { readonly device: string | null; readonly old?: unknown }) => string | null;

export function whoOf(context: Context): Who {
  let identity: IdentityReads | undefined;
  context.defer(watchPoint(context, identityReads, code => { identity = code; }).dispose);
  return (id, written) => identity?.who(id, written) ?? null;
}

export const personOf = (stamp: Stamp | null | undefined, who?: Who): string => {
  const person = authorOf(stamp)?.person ?? "";
  if (person !== "me") return person;
  return (stamp && who?.(person, stamp)) ?? "";
};

export const ownerOf = (row: Decision, who?: Who) => personOf(row.$.made, who);
export const managesDecision = (owner: string, here: Pick<Watch, "workspace" | "me" | "role">, by: By = { person: here.me }) =>
  !!owner && (owner === by.person || !by.agent && localRights(here, by).maintains);
export const breakerOf = (row: Decision, who?: Who) => {
  const owner = ownerOf(row, who);
  if (!owner) return "";
  return row.tieBreaker && row.tieBreaker !== "me" ? row.tieBreaker : owner;
};
export const known = (person: string) => !!person.trim() && person !== "unknown";
export const eligible = (row: Decision, person: string) => known(person) && (!row.voters.length || row.voters.includes(person));
export const answerId = (row: Decision, outcome: Outcome) => digest(JSON.stringify([row.asked, outcome.options, outcome.words]));
export const blocked = (row: Decision) => row.$.open.some(one => !("field" in one) || !["points", "background", "related", "follows", "priority"].includes(one.field.split("/")[0]!));
type Evidence = { readonly wrote: (of: typeof decisions, key: DecisionKey, field: FieldOf<typeof decisions>, member?: string) => Stamp | null };

export function poll(row: Decision, look: Evidence, now: number, who?: Who) {
  const wording = wordingOf(row), same = sameWordings(row), owner = ownerOf(row, who), tieBreaker = breakerOf(row, who);
  const options = row.options.map(({ id, words }) => ({ id, label: words }));
  const mode = row.several ? "multiple" : "single", quorum = row.quorum ?? 1;
  const ballots: BallotEvent[] = [], extensions: ExtensionAct[] = [];
  let incomplete = blocked(row) || !owner || Boolean(row.missingPack);
  for (const [voter, casts] of Object.entries(row.ballots)) {
    const by = authorOf(look.wrote(decisions, row.key, "ballots", voter));
    if (!by || by.agent || by.person !== voter) { incomplete = true; continue; }
    for (const [n, cast] of casts.entries()) {
      const id = `${voter}#${n}`, { at, words, extension } = cast;
      ballots.push({
        id, decisionId: row.key, voter, by, at, wordingId: same.has(cast.wording) ? wording : cast.wording,
        choices: words ? [...cast.options, "other"] : cast.options, otherText: words ?? "",
        withdrawn: !cast.options.length && !words, parents: n ? [`${voter}#${n - 1}`] : [],
      });
      if (extension && extension.since === row.asked && extension.base === row.closes) extensions.push({ id, at, by, ...extension, extensions: extension.count, reason: "quorum" });
    }
  }
  const chosen = standing(row), stamp = chosen && look.wrote(decisions, row.key, "outcome"), by = authorOf(stamp);
  const decider = by ? personOf(stamp, who) : "";
  if (chosen && (!by || by.agent || !decider)) incomplete = true;
  const count = countDecision({
    id: row.key, owner, title: row.question, options, mode, allowOther: row.own, status: row.asked ? "open" : "draft",
    eligible: row.voters, quorum, closesAt: row.closes ?? "", openedAt: row.asked ?? "", extensions,
    wordings: [{ id: wording, at: row.asked ?? row.$.made.at!, by: { person: owner }, kind: "initial", title: row.question, options, mode, allowOther: row.own }],
    tiebreaks: chosen?.tie && stamp?.at && by && decider ? [{ id: "tie", at: stamp.at, by: { ...by, person: decider }, choice: chosen.words ? "other" : chosen.options[0]! }] : [],
  }, ballots, { now, tieBreaker, heldBallots: incomplete ? 1 : 0 });
  const { result, tally, phase } = count;
  const required = row.majority && tally.voters / 2 >= (tally.counts[count.outcome] ?? 0);
  let state: DecisionState, outcome: Outcome | null = null;
  if (incomplete) state = "incomplete";
  else if (!row.asked && chosen) { state = "decided"; outcome = chosen; }
  else if (phase === "draft" || phase === "open" || phase === "counting") state = phase;
  else if (count.waiting === "tiebreak") state = "tie";
  else if (count.decidedBy === "tiebreak") { state = "decided"; outcome = chosen; }
  else if (count.decidedBy === "votes" && result.kind === "single" && !required) {
    state = "decided";
    outcome = count.outcome === "other" ? { wording, options: [], words: count.outcomeOtherText } : { wording, options: [count.outcome] };
  } else if (chosen && !chosen.tie && decider === owner) { state = "decided"; outcome = chosen; }
  else state = "unanswered";
  if (outcome && row.applied === answerId(row, outcome)) state = "applied";
  const closes = count.deadline || row.closes;
  return { state, outcome, owner, tieBreaker, quorum, ballots, count, closes, now };
}

export type Poll = ReturnType<typeof poll>;
/** What was decided. An answer that the ballots gave stands in no field, so a team asks the count. */
export const settled = (row: Decision, look: Evidence, now: number, team: boolean, who?: Who) => team ? poll(row, look, now, who).outcome : standing(row);

export function showPoll(row: Decision, current: Poll, me: string, active: boolean): Of<typeof pollShown> {
  const { state, owner, tieBreaker, quorum, outcome, count: { tally, needsRevote, extensions, result }, now } = current;
  const voted = new Set(tally.ballots.map(b => b.voter));
  const canVote = active && state === "open" && eligible(row, me);
  const reminder = !active ? null : canVote && !voted.has(me) ? needsRevote.includes(me) ? "revote" : "vote"
    : state === "tie" && me === tieBreaker ? "tie" : me !== owner ? null : state === "draft" ? "start"
    : state === "unanswered" ? "decide" : outcome && row.again && stageOf(row.again, localDay(now)) ? "again" : null;
  const answer = (b: Pick<CountedBallot, "at" | "choices" | "otherText">) => ({ at: b.at, options: b.choices.filter(id => id !== "other"), words: b.otherText });
  const show = (b: CountedBallot | VoidBallot) => ({
    voter: b.voter, ...answer(b), labels: row.ballots[b.voter]?.findLast(c => c.at === b.at)?.labels ?? [],
    ..."reason" in b && { reason: b.reason }, ...b.late && { late: answer(b.late) },
  });
  const id = outcome && answerId(row, outcome);
  return {
    owner, tieBreaker, quorum, voters: row.voters, several: row.several, own: row.own, majority: row.majority,
    ballots: tally.ballots.map(show).sort((a, b) => a.at < b.at ? -1 : a.at > b.at ? 1 : 0), excluded: tally.void.map(show), missing: row.voters.length && state !== "incomplete" ? row.voters.filter(v => !voted.has(v)) : null,
    revote: needsRevote, extensions, tied: result.tied ?? [], other: result.otherText ?? "", canVote, reminder,
    objections: Object.entries(row.objections).flatMap(([person, o]) => o.answer === id ? [{ person, words: o.words }] : []),
  };
}

export function alarms(context: Context, who?: Who) {
  let watching = false;
  const states = new Map<DecisionKey, DecisionState>();
  const update = (key: DecisionKey, ring = false, fromIdentity = false) => {
    const row = context.get(decisions, key);
    if (!row || row.archived) {
      states.delete(key);
      context.work.forget(key);
      return;
    }
    const soloAuthored = authorOf(row.$.made)?.person === "me"
      || Boolean(row.outcome && authorOf(context.wrote(decisions, key, "outcome"))?.person === "me");
    const current = row.asked || soloAuthored ? poll(row, context, context.now(), who) : null;
    const at = row.asked ? current?.count.nextChangeAt : undefined;
    if (at) context.work.at(new Date(at).toISOString(), key, () => update(key, true));
    else context.work.forget(key);
    const prev = states.get(key);
    if (current) states.set(key, current.state);
    else states.delete(key);
    if (current && (ring || (fromIdentity && prev !== undefined && prev !== current.state))) {
      context.emit(turned, { decision: key, state: current.state });
    }
  };
  return () => {
    if (watching || context.workspace.kind !== "team") return;
    context.defer(context.live(decisions, {}, (rows, change) => {
      if (change.all) for (const row of rows) update(row.key);
      else for (const key of [...change.came, ...change.changed, ...change.went]) update(key);
    }));
    context.hear(identityChanged, () => { for (const row of context.all(decisions)) update(row.key, false, true); });
    watching = true;
  };
}
