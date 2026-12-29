import { compareMoments, parseMoment, sameStringList } from "./time.ts";
import {
  isHumanActor,
  type BallotEvent,
  type CountedBallot,
  type LateBallotChange,
  type Tally,
  type TallyResult,
  type VoidBallot,
  type VoidReason,
} from "./types.ts";
import type { ResolvedWording } from "./wording.ts";

export interface PreparedBallotEvent {
  readonly event: BallotEvent;
  readonly atMs: number;
  readonly otherText: string;
  readonly withdrawn: boolean;
}

export interface VoterBucket {
  readonly voter: string;
  readonly human: PreparedBallotEvent[];
  agent: PreparedBallotEvent[] | null;
}

export interface PreparedBallots {
  readonly buckets: readonly VoterBucket[];
}

interface ReducedState {
  readonly status: "none" | "single" | "conflict";
  readonly entry?: PreparedBallotEvent | undefined;
  readonly heads?: readonly PreparedBallotEvent[] | undefined;
}

export function prepareBallots(decisionId: string, ballots: readonly BallotEvent[]): PreparedBallots {
  if (ballots.length === 0) return { buckets: [] };
  const byVoter = new Map<string, VoterBucket>();
  for (const ev of ballots) {
    if (ev.decisionId !== decisionId || ev.by?.person !== ev.voter) continue;
    let bucket = byVoter.get(ev.voter);
    if (!bucket) {
      bucket = { voter: ev.voter, human: [], agent: null };
      byVoter.set(ev.voter, bucket);
    }
    const prepared: PreparedBallotEvent = {
      event: ev,
      atMs: parseMoment(ev.at),
      otherText: ev.otherText ?? "",
      withdrawn: ev.withdrawn === true,
    };
    if (isHumanActor(ev.by)) {
      bucket.human.push(prepared);
    } else {
      if (!bucket.agent) bucket.agent = [];
      bucket.agent.push(prepared);
    }
  }
  const buckets = [...byVoter.values()];
  buckets.sort((a, b) => (a.voter < b.voter ? -1 : a.voter > b.voter ? 1 : 0));
  return { buckets };
}

function samePreparedAnswer(a: PreparedBallotEvent, b: PreparedBallotEvent): boolean {
  return (
    a.withdrawn === b.withdrawn &&
    a.otherText === b.otherText &&
    (a.event.wordingId ?? "") === (b.event.wordingId ?? "") &&
    sameStringList(a.event.choices, b.event.choices)
  );
}

function isCastableShape(item: PreparedBallotEvent): boolean {
  if (item.withdrawn) return false;
  const choices = item.event.choices;
  if (choices.length === 0) return false;
  const hasOther = choices.includes("other");
  if (hasOther) return item.otherText.trim().length > 0;
  return item.otherText === "";
}

function latestEntry(list: readonly PreparedBallotEvent[]): PreparedBallotEvent {
  let best = list[0]!;
  for (let i = 1; i < list.length; i++) {
    const cur = list[i]!;
    if (compareMoments(cur.atMs, best.atMs, cur.event.id, best.event.id) > 0) best = cur;
  }
  return best;
}

const none: ReducedState = { status: "none" };

function reduceHeads(subset: readonly PreparedBallotEvent[]): ReducedState {
  if (!subset.length) return none;
  if (subset.length === 1) return { status: "single", entry: subset[0] };
  const parents = new Set<string>();
  for (const { event } of subset) for (const id of event.parents ?? []) parents.add(id);
  const heads = subset.filter(item => !parents.has(item.event.id));
  if (!heads.length) return { status: "single", entry: latestEntry(subset) };
  const conflict = heads.some(head => !samePreparedAnswer(heads[0]!, head));
  return { status: conflict ? "conflict" : "single", entry: latestEntry(heads), heads };
}

function reduceAsOf(events: readonly PreparedBallotEvent[], cutoffMs: number | null): { timely: ReducedState; latest: ReducedState } {
  const latest = reduceHeads(events);
  if (cutoffMs === null) return { timely: latest, latest };
  const timely = (item: PreparedBallotEvent) => Number.isFinite(item.atMs) && item.atMs <= cutoffMs;
  if (events.every(timely)) return { timely: latest, latest };
  const kept = new Set(events.filter(timely));
  if (!kept.size) return { timely: none, latest };
  const byId = new Map(events.map(item => [item.event.id, item]));
  const stack = [...kept];
  while (stack.length) {
    for (const id of stack.pop()!.event.parents ?? []) {
      const parent = byId.get(id);
      if (parent && !kept.has(parent)) {
        kept.add(parent);
        stack.push(parent);
      }
    }
  }
  return { timely: kept.size === events.length ? latest : reduceHeads([...kept]), latest };
}

function cast(state: ReducedState) {
  return state.status === "single" && state.entry && isCastableShape(state.entry) ? state.entry : null;
}

function normalizeOtherText(raw: string): string {
  return raw.trim().replace(/\s+/g, " ");
}

export interface TallyComputation {
  readonly tally: Tally;
  readonly needsRevote: readonly string[];
}

export interface TallyParams {
  readonly wording: ResolvedWording;
  readonly eligible: readonly string[];
  readonly quorum: number;
  readonly cutoffMs: number | null;
  readonly closedFlag: boolean;
  readonly conflicted: boolean;
  readonly held: number;
  readonly openForVoting: boolean;
}

export function hasOptionId(options: readonly { readonly id: string }[], id: string): boolean {
  for (let i = 0; i < options.length; i++) {
    if (options[i]!.id === id) return true;
  }
  return false;
}

function initCountKey(counts: Record<string, number>, id: string): void {
  if (id === "__proto__") {
    Object.defineProperty(counts, id, { value: 0, writable: true, enumerable: true, configurable: true });
  } else {
    counts[id] = 0;
  }
}

function voidReasonOf(
  voter: string,
  event: BallotEvent,
  wording: ResolvedWording,
  eligibleSet: ReadonlySet<string> | null,
  allowedOptions: ReadonlySet<string> | null,
): VoidReason | null {
  if (eligibleSet && !eligibleSet.has(voter)) return "eligibility";
  const wState = wording.state;
  if (wState.policy === "strict" && (!event.wordingId || !wording.acceptedSet.has(event.wordingId))) {
    return "wording-changed";
  }
  const { choices } = event;
  for (let i = 0; i < choices.length; i++) {
    const c = choices[i]!;
    if (c !== "other" && (allowedOptions ? !allowedOptions.has(c) : !hasOptionId(wState.options, c))) return "option-removed";
  }
  if (choices.includes("other") && !wState.allowOther) return "other-disabled";
  if (wState.mode !== "multiple" && choices.length > 1) return "mode";
  return null;
}

function answerOf({ event: { choices, at, wordingId }, otherText }: PreparedBallotEvent) {
  return { choices, otherText, at, ...(wordingId !== undefined && { wordingId }) };
}

function toVoidBallot(voter: string, item: PreparedBallotEvent, reason: VoidReason, late?: LateBallotChange): VoidBallot {
  return { voter, ...answerOf(item), reason, ...(late && { late }) };
}

export function countVotersAt(
  prepared: PreparedBallots,
  wording: ResolvedWording,
  eligible: readonly string[],
  cutoffMs: number | null,
): number {
  const eligibleSet = eligible.length > 0 ? new Set(eligible) : null;
  const options = wording.state.options;
  const allowedSet = options.length > 8 ? new Set(options.map(o => o.id)) : null;
  let voters = 0;

  for (const bucket of prepared.buckets) {
    if (bucket.human.length === 0) continue;
    if (eligibleSet && !eligibleSet.has(bucket.voter)) continue;
    const { timely } = reduceAsOf(bucket.human, cutoffMs);
    const entry = cast(timely);
    if (entry && !voidReasonOf(bucket.voter, entry.event, wording, eligibleSet, allowedSet)) voters++;
  }
  return voters;
}

export function computeTally(prepared: PreparedBallots, params: TallyParams): TallyComputation {
  const { wording, eligible, quorum, cutoffMs, closedFlag, conflicted, held, openForVoting } = params;
  const wState = wording.state;
  const options = wState.options;
  const counts: Record<string, number> = {};
  const useOptionSet = options.length > 8;
  const allowedOptions = useOptionSet ? new Set<string>() : null;
  for (let i = 0; i < options.length; i++) {
    const id = options[i]!.id;
    initCountKey(counts, id);
    if (allowedOptions) allowedOptions.add(id);
  }
  if (wState.allowOther) counts.other = 0;

  if (conflicted) {
    const emptyResult: TallyResult = {
      kind: wState.mode,
      empty: true,
      belowQuorum: false,
    };
    return {
      tally: {
        counts,
        voters: 0,
        quorumMet: false,
        ballots: [],
        void: [],
        excluded: 0,
        closed: true,
        editedAt: wState.lastEditedAt,
        held,
        result: emptyResult,
      },
      needsRevote: [],
    };
  }

  const eligibleSet = eligible.length > 0 ? new Set(eligible) : null;
  const ballotsOut: CountedBallot[] = [];
  const voidOut: VoidBallot[] = [];
  const needsRevote: string[] = [];
  let voters = 0;
  let excluded = 0;

  for (const bucket of prepared.buckets) {
    if (bucket.human.length === 0) {
      if (bucket.agent && bucket.agent.length > 0) {
        excluded++;
        voidOut.push(toVoidBallot(bucket.voter, latestEntry(bucket.agent), "agent"));
      }
      continue;
    }

    const { timely, latest } = reduceAsOf(bucket.human, cutoffMs);
    const timelyCast = cast(timely), latestCast = cast(latest);

    if (timelyCast) {
      let late: LateBallotChange | undefined;
      if (latest.status === "conflict" && latest.entry) {
        late = {
          choices: [],
          otherText: "",
          withdrawn: false,
          at: latest.entry.event.at,
          conflicted: true,
        };
      } else if (latest.status === "single" && latest.entry && !samePreparedAnswer(timelyCast, latest.entry)) {
        late = { ...answerOf(latest.entry), withdrawn: latest.entry.withdrawn };
      }

      const reason = voidReasonOf(bucket.voter, timelyCast.event, wording, eligibleSet, allowedOptions);
      if (reason) {
        excluded++;
        voidOut.push(toVoidBallot(bucket.voter, timelyCast, reason, late));
        if (reason === "wording-changed" && openForVoting) needsRevote.push(bucket.voter);
        continue;
      }

      voters++;
      const choices = timelyCast.event.choices;
      for (let c = 0; c < choices.length; c++) {
        const optId = choices[c]!;
        if (c > 0 && choices.indexOf(optId) < c) continue;
        counts[optId] = (Object.prototype.hasOwnProperty.call(counts, optId) ? counts[optId]! : 0) + 1;
      }
      const preEdit =
        wState.policy === "legacy-recheck" &&
        Number.isFinite(wording.lastEditedAtMs) &&
        Number.isFinite(timelyCast.atMs) &&
        timelyCast.atMs < wording.lastEditedAtMs;

      ballotsOut.push({
        voter: bucket.voter,
        ...answerOf(timelyCast),
        preEdit,
        ...(late ? { late } : {}),
      });
      continue;
    }

    if (latestCast) {
      const reason: VoidReason = eligibleSet && !eligibleSet.has(bucket.voter) ? "eligibility" : "deadline";
      excluded++;
      voidOut.push(toVoidBallot(bucket.voter, latestCast, reason));
      continue;
    }

    if (timely.status === "conflict" && timely.entry) {
      const allOutdatedWording =
        wState.policy === "strict" &&
        Boolean(timely.heads?.length) &&
        timely.heads!.every(h => !h.event.wordingId || !wording.acceptedSet.has(h.event.wordingId));
      const reason: VoidReason =
        eligibleSet && !eligibleSet.has(bucket.voter)
          ? "eligibility"
          : allOutdatedWording
            ? "wording-changed"
            : "conflict";
      excluded++;
      voidOut.push(toVoidBallot(bucket.voter, timely.entry, reason));
      if (reason === "wording-changed" && openForVoting) needsRevote.push(bucket.voter);
      continue;
    }

    if (latest.status === "conflict" && latest.entry) {
      excluded++;
      voidOut.push(toVoidBallot(bucket.voter, latest.entry, "conflict"));
      continue;
    }

    excluded++;
  }

  const empty = voters === 0;
  const belowQuorum = voters < quorum;
  let winner: string | undefined;
  let tied: readonly string[] | undefined;
  let other: boolean | undefined;
  let otherText: string | undefined;
  let incomplete: boolean | undefined;

  if (held > 0) {
    incomplete = true;
  } else if (wState.mode === "single" && !empty && !belowQuorum) {
    const order = options.map(option => option.id);
    if (wState.allowOther) order.push("other");
    const top = order.reduce((best, id) => Math.max(best, counts[id] ?? 0), -1);
    const leaders = order.filter(id => (counts[id] ?? 0) === top);

    let otherAnswers: Set<string> | null = null;
    if (leaders.includes("other")) {
      otherAnswers = new Set<string>();
      for (let i = 0; i < ballotsOut.length; i++) {
        const b = ballotsOut[i]!;
        if (b.choices.includes("other")) otherAnswers.add(normalizeOtherText(b.otherText));
      }
    }

    if (leaders.length === 1 && leaders[0] === "other") {
      if (otherAnswers && otherAnswers.size === 1) {
        winner = "other";
        otherText = otherAnswers.values().next().value;
      } else {
        other = true;
      }
    } else if (leaders.length === 1) {
      winner = leaders[0];
    } else if (leaders.length > 1) {
      tied = leaders;
      if (otherAnswers && otherAnswers.size > 1) {
        other = true;
      } else if (otherAnswers && otherAnswers.size === 1) {
        otherText = otherAnswers.values().next().value;
      }
    }
  }

  const result: TallyResult = {
    kind: wState.mode,
    empty,
    belowQuorum,
    ...(winner !== undefined ? { winner } : {}),
    ...(tied !== undefined ? { tied } : {}),
    ...(other !== undefined ? { other } : {}),
    ...(otherText !== undefined ? { otherText } : {}),
    ...(incomplete !== undefined ? { incomplete } : {}),
  };

  const tally: Tally = {
    counts,
    voters,
    quorumMet: held > 0 ? false : voters >= quorum,
    ballots: ballotsOut,
    void: voidOut,
    excluded,
    closed: closedFlag,
    editedAt: wState.lastEditedAt,
    held,
    result,
  };

  return { tally, needsRevote };
}
