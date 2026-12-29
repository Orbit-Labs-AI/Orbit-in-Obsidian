import { computeTally, countVotersAt, hasOptionId, prepareBallots, type PreparedBallots } from "./ballots.ts";
import { compareMoments, formatMoment, laterMoment, orderDag, parseMoment } from "./time.ts";
import {
  DAY_MS,
  EXTENSION_DAYS,
  MAX_EXTENSIONS,
  VOTE_GRACE_MS,
  isHumanActor,
  type Actor,
  type BallotEvent,
  type CountOptions,
  type CountedDecision,
  type DecidedByKind,
  type DecisionInput,
  type DecisionPhase,
  type ExtensionAct,
  type LifecycleEvent,
  type NextChangeReason,
  type WaitingFor,
} from "./types.ts";
import { resolveWording, type ResolvedWording } from "./wording.ts";

interface ResolvedLifecycle {
  readonly status: "draft" | "open" | "closed";
  readonly outcome: string;
  readonly outcomeOtherText: string;
  readonly closedAtMs: number;
  readonly closedBy: Actor | null;
  readonly openedAtMs: number;
  readonly tallyChangedAtMs: number;
  readonly definitionChangedAtMs: number;
  readonly conflicted: boolean;
}

function resolveLifecycle(decision: DecisionInput, wording: ResolvedWording): ResolvedLifecycle {
  const baseOpenedMs = parseMoment(decision.openedAt);
  const baseTallyMs = laterMoment(parseMoment(decision.tallyChangedAt), wording.tallyChangedAtMs);
  const baseDefMs = laterMoment(parseMoment(decision.definitionChangedAt), wording.definitionChangedAtMs);
  const events = decision.lifecycle;

  if (!events || events.length === 0) {
    let status = decision.status;
    let outcome = decision.outcome ?? "";
    let outcomeOtherText = decision.outcomeOtherText ?? "";
    let closedAtMs = status === "closed" ? parseMoment(decision.closedAt) : NaN;
    let closedBy: Actor | null = status === "closed" ? (decision.closedBy ?? { person: decision.owner }) : null;

    if (status === "closed" && decision.closedBy && !isHumanActor(decision.closedBy)) {
      status = "open";
      outcome = "";
      outcomeOtherText = "";
      closedAtMs = NaN;
      closedBy = null;
    }

    return {
      status,
      outcome,
      outcomeOtherText,
      closedAtMs,
      closedBy,
      openedAtMs: baseOpenedMs,
      tallyChangedAtMs: baseTallyMs,
      definitionChangedAtMs: baseDefMs,
      conflicted: false,
    };
  }

  const { ordered, byId, times } = orderDag(events);

  const isStatusWrite = (ev: LifecycleEvent): boolean => {
    if (ev.kind === "open" || ev.kind === "reopen") return true;
    if (ev.kind === "close" && isHumanActor(ev.by)) return true;
    return false;
  };
  const statusOf = (ev: LifecycleEvent): "open" | "closed" => (ev.kind === "close" ? "closed" : "open");

  const standingFor = (subset: readonly LifecycleEvent[]): LifecycleEvent[] => {
    const replaced = new Set<string>();
    const standing: LifecycleEvent[] = [];
    for (let i = subset.length - 1; i >= 0; i--) {
      const ev = subset[i]!;
      const writes = isStatusWrite(ev);
      if (writes && !replaced.has(ev.id)) standing.push(ev);
      if (writes || replaced.has(ev.id)) {
        for (const parent of ev.parents ?? []) replaced.add(parent);
      }
    }
    return standing;
  };

  const ancestorsOf = (ev: LifecycleEvent): LifecycleEvent[] => {
    const seen = new Set<string>();
    const stack = [...(ev.parents ?? [])];
    while (stack.length > 0) {
      const pid = stack.pop()!;
      if (seen.has(pid)) continue;
      const p = byId.get(pid);
      if (!p) continue;
      seen.add(pid);
      for (const parent of p.parents ?? []) stack.push(parent);
    }
    return ordered.filter(item => seen.has(item.id));
  };

  const closedSinceByEvent = new Map<string, number>();
  let openedAtMs = baseOpenedMs;
  let tallyChangedAtMs = baseTallyMs;
  let definitionChangedAtMs = baseDefMs;

  for (const ev of ordered) {
    const evMs = times.get(ev.id) ?? NaN;
    if (ev.kind === "open" || ev.kind === "reopen") {
      openedAtMs = laterMoment(openedAtMs, evMs);
      closedSinceByEvent.set(ev.id, NaN);
    } else if (ev.kind === "close" && isHumanActor(ev.by)) {
      const anc = ancestorsOf(ev);
      const ancStanding = standingFor(anc);
      if (ancStanding.length > 0 && ancStanding.every(w => statusOf(w) === "closed" && Number.isFinite(closedSinceByEvent.get(w.id)))) {
        let maxMs = NaN;
        for (let a = 0; a < ancStanding.length; a++) {
          maxMs = laterMoment(maxMs, closedSinceByEvent.get(ancStanding[a]!.id) ?? NaN);
        }
        closedSinceByEvent.set(ev.id, maxMs);
      } else {
        closedSinceByEvent.set(ev.id, evMs);
      }
    }
    if (ev.tallyFieldsChanged) tallyChangedAtMs = laterMoment(tallyChangedAtMs, evMs);
    if (ev.definitionChanged) definitionChangedAtMs = laterMoment(definitionChangedAtMs, evMs);
  }

  const standing = standingFor(ordered);
  let status: "draft" | "open" | "closed" = decision.status === "draft" && standing.length === 0 ? "draft" : "open";
  let conflicted = false;
  let closedAtMs = NaN;
  let closedBy: Actor | null = null;
  let outcome = "";
  let outcomeOtherText = "";

  if (standing.length > 0) {
    const statuses = new Set(standing.map(statusOf));
    if (statuses.size > 1) {
      conflicted = true;
      status = "open";
    } else if (statuses.has("closed")) {
      status = "closed";
      const outcomes = new Set<string>();
      let latestWriter = standing[0]!;
      for (const w of standing) {
        closedAtMs = laterMoment(closedAtMs, closedSinceByEvent.get(w.id) ?? NaN);
        outcomes.add(w.outcome ?? "");
        if (compareMoments(times.get(w.id) ?? NaN, times.get(latestWriter.id) ?? NaN, w.id, latestWriter.id) > 0) {
          latestWriter = w;
        }
      }
      if (outcomes.size > 1) {
        conflicted = true;
      } else {
        outcome = latestWriter.outcome ?? "";
        outcomeOtherText = latestWriter.outcomeOtherText ?? "";
      }
      closedBy = latestWriter.by;
    } else {
      status = "open";
    }
  }

  return {
    status,
    outcome,
    outcomeOtherText,
    closedAtMs,
    closedBy,
    openedAtMs,
    tallyChangedAtMs,
    definitionChangedAtMs,
    conflicted,
  };
}

function outcomeIsValid(outcome: string, wording: ResolvedWording): boolean {
  if (!outcome) return true;
  if (outcome === "other") return wording.state.allowOther;
  return hasOptionId(wording.state.options, outcome);
}

export interface DeadlineInfo {
  readonly deadline: string;
  readonly deadlineMs: number | null;
  readonly extensions: number;
  readonly unanswered: "" | "empty" | "quorum";
  readonly earlyExtensionAtMs: number | null;
}

function pickPersistedExtension(
  extensions: readonly ExtensionAct[] | undefined,
  sinceIso: string,
): ExtensionAct | null {
  if (!extensions || extensions.length === 0) return null;
  let best: ExtensionAct | null = null;
  let bestMs = NaN;
  for (let i = 0; i < extensions.length; i++) {
    const ext = extensions[i]!;
    if ((ext.since || "") !== sinceIso) continue;
    const extMs = parseMoment(ext.at);
    if (
      !best ||
      ext.extensions > best.extensions ||
      (ext.extensions === best.extensions && compareMoments(extMs, bestMs, ext.id, best.id) < 0)
    ) {
      best = ext;
      bestMs = extMs;
    }
  }
  return best;
}

function resolveDeadline(
  decision: DecisionInput,
  wording: ResolvedWording,
  prepared: PreparedBallots,
  eligible: readonly string[],
  quorum: number,
  evalNowMs: number,
  openedAtMs: number,
  tallyChangedAtMs: number,
  options: {
    readonly allowExtensions: boolean;
    readonly graceMs: number;
    readonly extensionMs: number;
    readonly maxExtensions: number;
    readonly held: number;
  },
): DeadlineInfo {
  const closesAt = decision.closesAt ?? "";
  const startAt = parseMoment(closesAt);
  if (!Number.isFinite(startAt) || !options.allowExtensions) {
    return { deadline: formatMoment(startAt), deadlineMs: Number.isFinite(startAt) ? startAt : null, extensions: 0, unanswered: "", earlyExtensionAtMs: null };
  }

  const sinceMs = laterMoment(openedAtMs, tallyChangedAtMs);
  const sinceIso = Number.isFinite(sinceMs) ? formatMoment(sinceMs) : "";
  const persisted = pickPersistedExtension(decision.extensions, sinceIso);

  const votersAt = (cutoffMs: number): number => countVotersAt(prepared, wording, eligible, cutoffMs);

  let atMs = startAt;
  let extensions = 0;
  let unanswered: "" | "empty" | "quorum" = "";

  if (persisted && persisted.extensions > 0 && startAt + options.graceMs <= evalNowMs) {
    const persistedDeadlineMs = parseMoment(persisted.deadline);
    if (Number.isFinite(persistedDeadlineMs)) {
      const capped = Math.min(persisted.extensions, options.maxExtensions);
      const floorAt = Math.max(startAt + capped * options.extensionMs, persistedDeadlineMs);
      if (floorAt > atMs) {
        atMs = floorAt;
        extensions = capped;
        unanswered = persisted.reason || (votersAt(startAt + (extensions - 1) * options.extensionMs) ? "quorum" : "empty");
      }
    }
  }

  while (!options.held && atMs + options.graceMs <= evalNowMs) {
    const voters = votersAt(atMs);
    if (voters > 0 && voters >= quorum) break;
    unanswered = voters > 0 ? "quorum" : "empty";
    if (extensions >= options.maxExtensions) break;
    atMs += options.extensionMs;
    extensions++;
  }

  const finalMs = Number.isFinite(tallyChangedAtMs) && tallyChangedAtMs > atMs ? tallyChangedAtMs : atMs;
  let earlyExtensionAtMs: number | null = null;
  if (!options.held && atMs + options.graceMs > evalNowMs && atMs + options.graceMs < finalMs && extensions < options.maxExtensions) {
    const voters = votersAt(atMs);
    if (voters === 0 || voters < quorum) {
      earlyExtensionAtMs = atMs + options.graceMs;
    }
  }
  return {
    deadline: formatMoment(finalMs),
    deadlineMs: finalMs,
    extensions,
    unanswered,
    earlyExtensionAtMs,
  };
}

export function countDecision(
  decision: DecisionInput,
  ballots: readonly BallotEvent[] = [],
  options: CountOptions,
): CountedDecision {
  const nowMs = parseMoment(options.now);
  const archived = decision.archived === true;
  const held = Math.max(0, Number(options.heldBallots) || 0);
  const allowExtensions = options.allowExtensions ?? true;
  const graceMs = options.graceMs ?? VOTE_GRACE_MS;
  const extensionMs = (options.extensionDays ?? EXTENSION_DAYS) * DAY_MS;
  const maxExtensions = options.maxExtensions ?? MAX_EXTENSIONS;
  const tiebreakAfterGrace = options.tiebreakAfterGrace ?? true;

  const wording = resolveWording(decision);
  const lifecycle = resolveLifecycle(decision, wording);
  const outcomeInvalid = lifecycle.status === "closed" && !outcomeIsValid(lifecycle.outcome, wording);
  const conflicted =
    decision.conflicted === true ||
    wording.state.conflicted ||
    lifecycle.conflicted ||
    outcomeInvalid;

  const tieBreaker = decision.decider || options.tieBreaker || decision.owner;
  const eligible = decision.eligible ?? [];
  const quorum = Math.max(0, decision.quorum ?? 0);

  const prepared = prepareBallots(decision.id, ballots);
  const isDraft = lifecycle.status === "draft";

  const inactive = conflicted || isDraft;
  const isClosed = lifecycle.status === "closed";
  const deadlineEvalNow = isClosed && Number.isFinite(lifecycle.closedAtMs)
    ? lifecycle.closedAtMs
    : nowMs;

  const deadlineInfo = resolveDeadline(
    decision,
    wording,
    prepared,
    eligible,
    quorum,
    deadlineEvalNow,
    lifecycle.openedAtMs,
    lifecycle.tallyChangedAtMs,
    { allowExtensions: !inactive && allowExtensions, graceMs, extensionMs, maxExtensions, held },
  );

  let cutoffMs: number | null = deadlineInfo.deadlineMs;
  if (!inactive && isClosed && Number.isFinite(lifecycle.closedAtMs)) {
    if (cutoffMs === null || lifecycle.closedAtMs < cutoffMs) {
      cutoffMs = lifecycle.closedAtMs;
    }
  }

  const { deadlineMs, earlyExtensionAtMs } = deadlineInfo;
  const pastDeadline = deadlineMs !== null && nowMs >= deadlineMs;
  const inCountingGrace = !inactive && !isClosed && allowExtensions && graceMs > 0 && pastDeadline && nowMs < deadlineMs + graceMs;
  const closedFlag = isDraft || isClosed || pastDeadline;
  const openForVoting = !conflicted && !closedFlag && !archived;

  const { tally, needsRevote } = computeTally(prepared, {
    wording,
    eligible,
    quorum,
    cutoffMs,
    closedFlag,
    conflicted,
    held,
    openForVoting,
  });
  const result = tally.result;

  let phase: DecisionPhase = "open";
  let outcome = "";
  let outcomeOtherText = "";
  let decidedBy: DecidedByKind = null;
  let decidedByActor: Actor | null = null;
  let waiting: WaitingFor = null;
  let tiebreakUnlocked = false;

  if (inactive) {
    phase = isDraft ? "draft" : isClosed ? "closed" : pastDeadline ? "ended" : "open";
    if (conflicted) waiting = "conflict";
  } else if (isClosed) {
    phase = "closed";
    outcome = lifecycle.outcome;
    outcomeOtherText = lifecycle.outcomeOtherText;
    decidedBy = "owner";
    decidedByActor = lifecycle.closedBy ?? { person: decision.owner };
  } else if (inCountingGrace) {
    phase = "counting";
  } else if (pastDeadline && deadlineMs !== null) {
    phase = "ended";
    const tiebreakReadyAtMs = deadlineMs + (tiebreakAfterGrace ? graceMs : 0);
    const tiebreakUnlockAtMs = deadlineMs + graceMs;
    tiebreakUnlocked = nowMs >= tiebreakUnlockAtMs;

    if (result.incomplete) {
      waiting = "held";
    } else if (result.empty || result.belowQuorum || result.other) {
      waiting = "owner";
    } else if (result.kind === "multiple") {
      decidedBy = "votes";
    } else if (result.winner) {
      outcome = result.winner;
      outcomeOtherText = result.otherText ?? "";
      decidedBy = "votes";
    } else if (result.tied && result.tied.length > 1) {
      const tbSinceMs = laterMoment(lifecycle.openedAtMs, laterMoment(lifecycle.definitionChangedAtMs, lifecycle.tallyChangedAtMs));
      let winningTiebreak: { readonly act: NonNullable<DecisionInput["tiebreaks"]>[number]; readonly atMs: number } | null = null;

      for (const tb of decision.tiebreaks ?? []) {
        const tbMs = parseMoment(tb.at);
        if (!Number.isFinite(tbMs)) continue;
        if (Number.isFinite(tbSinceMs) && tbMs <= tbSinceMs) continue;
        if (tbMs < tiebreakReadyAtMs) continue;
        if (tb.by.person !== tieBreaker) continue;
        if (!result.tied.includes(tb.choice)) continue;
        if (isHumanActor(tb.by)) {
          if (!winningTiebreak || compareMoments(tbMs, winningTiebreak.atMs, tb.id, winningTiebreak.act.id) > 0) {
            winningTiebreak = { act: tb, atMs: tbMs };
          }
        }
      }

      if (winningTiebreak && (!tiebreakAfterGrace || tiebreakUnlocked)) {
        outcome = winningTiebreak.act.choice;
        if (outcome === "other" && result.otherText) outcomeOtherText = result.otherText;
        decidedBy = "tiebreak";
        decidedByActor = winningTiebreak.act.by;
      } else {
        waiting = "tiebreak";
      }
    }
  }

  let nextChangeAt: number | null = null;
  let nextChangeReason: NextChangeReason = null;
  const consider = (at: number, reason: NextChangeReason) => {
    if (Number.isFinite(at) && at > nowMs && (nextChangeAt === null || at < nextChangeAt)) {
      nextChangeAt = at;
      nextChangeReason = reason;
    }
  };
  if (!isClosed && deadlineMs !== null) {
    if (earlyExtensionAtMs !== null) consider(earlyExtensionAtMs, "grace-end");
    if (phase === "open") consider(deadlineMs, "deadline");
    else if (phase === "counting") consider(deadlineMs + graceMs, "grace-end");
    else if (waiting === "tiebreak" && !tiebreakUnlocked) consider(deadlineMs + graceMs, "tiebreak-unlock");
  }

  return {
    id: decision.id,
    phase,
    counting: inCountingGrace,
    conflicted,
    archived,
    wording: wording.state,
    deadline: deadlineInfo.deadline,
    deadlineMs,
    extensions: deadlineInfo.extensions,
    unanswered: deadlineInfo.unanswered,
    tally,
    result,
    outcome,
    outcomeOtherText,
    decidedBy,
    decidedByActor,
    waiting,
    needsRevote,
    nextChangeAt,
    nextChangeReason,
  };
}
