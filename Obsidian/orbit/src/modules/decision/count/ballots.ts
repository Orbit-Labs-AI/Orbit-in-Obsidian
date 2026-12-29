import { compareMoments, parseMoment } from "./time.ts";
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
  readonly atMs: number;
}

export function prepareBallots(decisionId: string, ballots: readonly BallotEvent[]): PreparedBallots {
  if (ballots.length === 0) return { buckets: [] };
  const byVoter = new Map<string, VoterBucket>();
  for (let i = 0; i < ballots.length; i++) {
    const ev = ballots[i]!;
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

function sameChoices(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function samePreparedAnswer(a: PreparedBallotEvent, b: PreparedBallotEvent): boolean {
  return (
    a.withdrawn === b.withdrawn &&
    a.otherText === b.otherText &&
    (a.event.wordingId ?? "") === (b.event.wordingId ?? "") &&
    sameChoices(a.event.choices, b.event.choices)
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

function reduceHeads(subset: readonly PreparedBallotEvent[]): ReducedState {
  if (subset.length === 0) return { status: "none", atMs: NaN };
  if (subset.length === 1) {
    const only = subset[0]!;
    return { status: "single", entry: only, atMs: only.atMs };
  }
  const parentIds = new Set<string>();
  for (let i = 0; i < subset.length; i++) {
    const parents = subset[i]!.event.parents;
    if (!parents) continue;
    for (let p = 0; p < parents.length; p++) parentIds.add(parents[p]!);
  }
  const heads: PreparedBallotEvent[] = [];
  for (let i = 0; i < subset.length; i++) {
    const item = subset[i]!;
    if (!parentIds.has(item.event.id)) heads.push(item);
  }
  if (heads.length === 0) {
    const fallback = latestEntry(subset);
    return { status: "single", entry: fallback, atMs: fallback.atMs };
  }
  const first = heads[0]!;
  let conflicted = false;
  let best = first;
  for (let i = 1; i < heads.length; i++) {
    const h = heads[i]!;
    if (!samePreparedAnswer(first, h)) conflicted = true;
    if (compareMoments(h.atMs, best.atMs, h.event.id, best.event.id) > 0) best = h;
  }
  if (conflicted) return { status: "conflict", entry: best, heads, atMs: best.atMs };
  return { status: "single", entry: best, heads, atMs: best.atMs };
}

function reduceAsOf(events: readonly PreparedBallotEvent[], cutoffMs: number | null): { timely: ReducedState; latest: ReducedState } {
  if (events.length === 0) {
    const none: ReducedState = { status: "none", atMs: NaN };
    return { timely: none, latest: none };
  }
  if (events.length === 1) {
    const only = events[0]!;
    const single: ReducedState = { status: "single", entry: only, atMs: only.atMs };
    if (cutoffMs === null || (Number.isFinite(only.atMs) && only.atMs <= cutoffMs)) {
      return { timely: single, latest: single };
    }
    return { timely: { status: "none", atMs: NaN }, latest: single };
  }

  const latest = reduceHeads(events);
  if (cutoffMs === null) return { timely: latest, latest };

  const inTime: PreparedBallotEvent[] = [];
  for (let i = 0; i < events.length; i++) {
    const item = events[i]!;
    if (Number.isFinite(item.atMs) && item.atMs <= cutoffMs) inTime.push(item);
  }
  if (inTime.length === 0) return { timely: { status: "none", atMs: NaN }, latest };
  if (inTime.length === events.length) return { timely: latest, latest };

  const byId = new Map<string, PreparedBallotEvent>();
  for (let i = 0; i < events.length; i++) byId.set(events[i]!.event.id, events[i]!);

  const keptSet = new Set<PreparedBallotEvent>();
  const stack: PreparedBallotEvent[] = [];
  for (let i = 0; i < inTime.length; i++) {
    const item = inTime[i]!;
    if (!keptSet.has(item)) {
      keptSet.add(item);
      stack.push(item);
    }
  }
  while (stack.length > 0) {
    const cur = stack.pop()!;
    const parents = cur.event.parents;
    if (!parents) continue;
    for (let p = 0; p < parents.length; p++) {
      const parent = byId.get(parents[p]!);
      if (parent && !keptSet.has(parent)) {
        keptSet.add(parent);
        stack.push(parent);
      }
    }
  }
  if (keptSet.size === events.length) return { timely: latest, latest };
  const kept = [...keptSet];
  return { timely: reduceHeads(kept), latest };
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

function hasOptionId(options: readonly { readonly id: string }[], id: string): boolean {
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

export function countVotersAt(
  prepared: PreparedBallots,
  wording: ResolvedWording,
  eligible: readonly string[],
  cutoffMs: number | null,
): number {
  const wState = wording.state;
  const eligibleSet = eligible.length > 0 ? new Set(eligible) : null;
  const options = wState.options;
  const useSet = options.length > 8;
  const allowedSet = useSet ? new Set(options.map(o => o.id)) : null;
  let voters = 0;

  for (let i = 0; i < prepared.buckets.length; i++) {
    const bucket = prepared.buckets[i]!;
    if (bucket.human.length === 0) continue;
    if (eligibleSet && !eligibleSet.has(bucket.voter)) continue;
    const { timely } = reduceAsOf(bucket.human, cutoffMs);
    if (timely.status !== "single" || !timely.entry || !isCastableShape(timely.entry)) continue;
    const ev = timely.entry.event;
    if (wState.policy === "strict" && (!ev.wordingId || !wording.acceptedSet.has(ev.wordingId))) continue;
    const choices = ev.choices;
    if (wState.mode !== "multiple" && choices.length > 1) continue;
    let ok = true;
    for (let c = 0; c < choices.length; c++) {
      const ch = choices[c]!;
      if (ch === "other") {
        if (!wState.allowOther) {
          ok = false;
          break;
        }
      } else if (allowedSet ? !allowedSet.has(ch) : !hasOptionId(options, ch)) {
        ok = false;
        break;
      }
    }
    if (ok) voters++;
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

  const checkOptionsRefusal = (choices: readonly string[]): VoidReason | null => {
    for (let i = 0; i < choices.length; i++) {
      const c = choices[i]!;
      if (c !== "other" && (allowedOptions ? !allowedOptions.has(c) : !hasOptionId(options, c))) return "option-removed";
    }
    if (choices.includes("other") && !wState.allowOther) return "other-disabled";
    if (wState.mode !== "multiple" && choices.length > 1) return "mode";
    return null;
  };

  for (let i = 0; i < prepared.buckets.length; i++) {
    const bucket = prepared.buckets[i]!;
    if (bucket.human.length === 0) {
      if (bucket.agent && bucket.agent.length > 0) {
        const lastAgent = latestEntry(bucket.agent);
        excluded++;
        voidOut.push({
          voter: bucket.voter,
          choices: lastAgent.event.choices,
          otherText: lastAgent.otherText,
          at: lastAgent.event.at,
          ...(lastAgent.event.wordingId !== undefined ? { wordingId: lastAgent.event.wordingId } : {}),
          reason: "agent",
        });
      }
      continue;
    }

    const { timely, latest } = reduceAsOf(bucket.human, cutoffMs);
    const timelyCast = timely.status === "single" && timely.entry && isCastableShape(timely.entry) ? timely.entry : null;
    const latestCast = latest.status === "single" && latest.entry && isCastableShape(latest.entry) ? latest.entry : null;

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
        late = {
          choices: latest.entry.event.choices,
          otherText: latest.entry.otherText,
          withdrawn: latest.entry.withdrawn,
          at: latest.entry.event.at,
          ...(latest.entry.event.wordingId !== undefined ? { wordingId: latest.entry.event.wordingId } : {}),
        };
      }

      let reason: VoidReason | null = null;
      if (eligibleSet && !eligibleSet.has(bucket.voter)) {
        reason = "eligibility";
      } else if (
        wState.policy === "strict" &&
        (!timelyCast.event.wordingId || !wording.acceptedSet.has(timelyCast.event.wordingId))
      ) {
        reason = "wording-changed";
      } else {
        reason = checkOptionsRefusal(timelyCast.event.choices);
      }

      if (reason) {
        excluded++;
        voidOut.push({
          voter: bucket.voter,
          choices: timelyCast.event.choices,
          otherText: timelyCast.otherText,
          at: timelyCast.event.at,
          ...(timelyCast.event.wordingId !== undefined ? { wordingId: timelyCast.event.wordingId } : {}),
          reason,
          ...(late ? { late } : {}),
        });
        if (reason === "wording-changed" && openForVoting) {
          needsRevote.push(bucket.voter);
        }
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
        choices: timelyCast.event.choices,
        otherText: timelyCast.otherText,
        at: timelyCast.event.at,
        ...(timelyCast.event.wordingId !== undefined ? { wordingId: timelyCast.event.wordingId } : {}),
        preEdit,
        ...(late ? { late } : {}),
      });
      continue;
    }

    if (latestCast) {
      const reason: VoidReason = eligibleSet && !eligibleSet.has(bucket.voter) ? "eligibility" : "deadline";
      excluded++;
      voidOut.push({
        voter: bucket.voter,
        choices: latestCast.event.choices,
        otherText: latestCast.otherText,
        at: latestCast.event.at,
        ...(latestCast.event.wordingId !== undefined ? { wordingId: latestCast.event.wordingId } : {}),
        reason,
      });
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
      voidOut.push({
        voter: bucket.voter,
        choices: timely.entry.event.choices,
        otherText: timely.entry.otherText,
        at: timely.entry.event.at,
        ...(timely.entry.event.wordingId !== undefined ? { wordingId: timely.entry.event.wordingId } : {}),
        reason,
      });
      if (reason === "wording-changed" && openForVoting) {
        needsRevote.push(bucket.voter);
      }
      continue;
    }

    if (latest.status === "conflict" && latest.entry) {
      excluded++;
      voidOut.push({
        voter: bucket.voter,
        choices: latest.entry.event.choices,
        otherText: latest.entry.otherText,
        at: latest.entry.event.at,
        ...(latest.entry.event.wordingId !== undefined ? { wordingId: latest.entry.event.wordingId } : {}),
        reason: "conflict",
      });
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
    const order: string[] = [];
    for (let i = 0; i < wState.options.length; i++) order.push(wState.options[i]!.id);
    if (wState.allowOther) order.push("other");

    let top = -1;
    for (let i = 0; i < order.length; i++) {
      const c = counts[order[i]!] ?? 0;
      if (c > top) top = c;
    }
    const leaders: string[] = [];
    for (let i = 0; i < order.length; i++) {
      const id = order[i]!;
      if ((counts[id] ?? 0) === top) leaders.push(id);
    }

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
