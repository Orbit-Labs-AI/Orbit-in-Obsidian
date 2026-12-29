import { computeAllowedActions, resolveTieBreaker } from "./actions.ts";
import { computeTally, countVotersAt, prepareBallots, type PreparedBallots } from "./ballots.ts";
import { compareMoments, formatMoment, laterMoment, parseMoment, parseRevisitMoment } from "./time.ts";
import {
  DAY_MS,
  EXTENSION_DAYS,
  MAX_EXTENSIONS,
  VOTE_GRACE_MS,
  isHumanActor,
  type Actor,
  type AppliedState,
  type BallotEvent,
  type BallotValidationInput,
  type BallotValidationResult,
  type CountOptions,
  type CountedDecision,
  type DecidedByKind,
  type DecisionInput,
  type DecisionPhase,
  type DecisionProposal,
  type ExtensionAct,
  type LifecycleEvent,
  type NextChangeReason,
  type RevisitState,
  type Tally,
  type TallyResult,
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
  readonly agentCloseProposals: readonly DecisionProposal[];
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
    const proposals: DecisionProposal[] = [];

    if (status === "closed" && decision.closedBy && !isHumanActor(decision.closedBy)) {
      proposals.push({
        kind: outcome ? "conclude" : "end",
        id: "close",
        at: decision.closedAt ?? "",
        by: decision.closedBy,
        ...(outcome ? { outcome } : {}),
        ...(outcomeOtherText ? { outcomeOtherText } : {}),
        ...(decision.rationale ? { rationale: decision.rationale } : {}),
      });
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
      agentCloseProposals: proposals,
    };
  }

  const byId = new Map<string, LifecycleEvent>();
  const times = new Map<string, number>();
  for (let i = 0; i < events.length; i++) {
    const ev = events[i]!;
    byId.set(ev.id, ev);
    times.set(ev.id, parseMoment(ev.at));
  }

  const children = new Map<string, LifecycleEvent[]>();
  const inDegree = new Map<string, number>();
  for (const ev of byId.values()) {
    let deg = 0;
    const parents = ev.parents ?? [];
    for (let i = 0; i < parents.length; i++) {
      const pid = parents[i]!;
      if (!byId.has(pid) || pid === ev.id) continue;
      deg++;
      let list = children.get(pid);
      if (!list) {
        list = [];
        children.set(pid, list);
      }
      list.push(ev);
    }
    inDegree.set(ev.id, deg);
  }

  const ready: LifecycleEvent[] = [];
  for (const ev of byId.values()) {
    if ((inDegree.get(ev.id) ?? 0) === 0) ready.push(ev);
  }
  const ordered: LifecycleEvent[] = [];
  while (ready.length > 0) {
    ready.sort((a, b) => compareMoments(times.get(a.id) ?? NaN, times.get(b.id) ?? NaN, a.id, b.id));
    const cur = ready.shift()!;
    ordered.push(cur);
    const ch = children.get(cur.id);
    if (ch) {
      for (let i = 0; i < ch.length; i++) {
        const next = ch[i]!;
        const left = (inDegree.get(next.id) ?? 1) - 1;
        inDegree.set(next.id, left);
        if (left === 0) ready.push(next);
      }
    }
  }
  if (ordered.length < byId.size) {
    const rest = [...byId.values()].filter(ev => !ordered.includes(ev));
    rest.sort((a, b) => compareMoments(times.get(a.id) ?? NaN, times.get(b.id) ?? NaN, a.id, b.id));
    ordered.push(...rest);
  }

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
        const parents = ev.parents ?? [];
        for (let p = 0; p < parents.length; p++) replaced.add(parents[p]!);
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
      const pp = p.parents ?? [];
      for (let i = 0; i < pp.length; i++) stack.push(pp[i]!);
    }
    return ordered.filter(item => seen.has(item.id));
  };

  const closedSinceByEvent = new Map<string, number>();
  let openedAtMs = baseOpenedMs;
  let tallyChangedAtMs = baseTallyMs;
  let definitionChangedAtMs = baseDefMs;
  const agentCloses: LifecycleEvent[] = [];

  for (let i = 0; i < ordered.length; i++) {
    const ev = ordered[i]!;
    const evMs = times.get(ev.id) ?? NaN;
    if (ev.kind === "open" || ev.kind === "reopen") {
      openedAtMs = laterMoment(openedAtMs, evMs);
      closedSinceByEvent.set(ev.id, NaN);
    } else if (ev.kind === "close") {
      if (!isHumanActor(ev.by)) {
        agentCloses.push(ev);
      } else {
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
      for (let i = 0; i < standing.length; i++) {
        const w = standing[i]!;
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

  const proposals: DecisionProposal[] = [];
  if (status === "open") {
    const roundStartMs = laterMoment(openedAtMs, wording.epochAtMs);
    const validAgentCloses = agentCloses.filter(ev => {
      const evMs = times.get(ev.id) ?? NaN;
      return !Number.isFinite(roundStartMs) || !Number.isFinite(evMs) || evMs >= roundStartMs;
    });
    validAgentCloses.sort((a, b) => compareMoments(times.get(a.id) ?? NaN, times.get(b.id) ?? NaN, a.id, b.id));
    for (let i = 0; i < validAgentCloses.length; i++) {
      const ev = validAgentCloses[i]!;
      proposals.push({
        kind: ev.outcome ? "conclude" : "end",
        id: ev.id,
        at: ev.at,
        by: ev.by,
        ...(ev.outcome ? { outcome: ev.outcome } : {}),
        ...(ev.outcomeOtherText ? { outcomeOtherText: ev.outcomeOtherText } : {}),
        ...(ev.rationale ? { rationale: ev.rationale } : {}),
      });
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
    agentCloseProposals: proposals,
  };
}

function outcomeIsValid(outcome: string, wording: ResolvedWording): boolean {
  if (!outcome) return true;
  if (outcome === "other") return wording.state.allowOther;
  for (let i = 0; i < wording.state.options.length; i++) {
    if (wording.state.options[i]!.id === outcome) return true;
  }
  return false;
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
  if (!closesAt || !Number.isFinite(startAt)) {
    return { deadline: "", deadlineMs: null, extensions: 0, unanswered: "", earlyExtensionAtMs: null };
  }
  if (!options.allowExtensions) {
    return { deadline: formatMoment(startAt), deadlineMs: startAt, extensions: 0, unanswered: "", earlyExtensionAtMs: null };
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

function resolveRevisit(
  decision: DecisionInput,
  nowMs: number,
  revisitLeadMs: number,
  active: boolean,
): RevisitState {
  const raw = decision.revisitAt ?? "";
  const atMs = parseRevisitMoment(raw);
  if (!active || !raw || !Number.isFinite(atMs)) {
    return { at: null, atMs: null, status: "none", due: false, reviewedAt: null, reviewedBy: null };
  }

  let latestReview: { readonly at: string; readonly atMs: number; readonly by: Actor; readonly id: string } | null = null;
  const revisits = decision.revisits ?? [];
  for (let i = 0; i < revisits.length; i++) {
    const rv = revisits[i]!;
    if (!isHumanActor(rv.by)) continue;
    const rvMs = parseMoment(rv.at);
    if (!Number.isFinite(rvMs) || rvMs < atMs) continue;
    if (!latestReview || compareMoments(rvMs, latestReview.atMs, rv.id, latestReview.id) > 0) {
      latestReview = { at: rv.at, atMs: rvMs, by: rv.by, id: rv.id };
    }
  }

  if (latestReview) {
    return {
      at: raw,
      atMs,
      status: "reviewed",
      due: false,
      reviewedAt: latestReview.at,
      reviewedBy: latestReview.by,
    };
  }

  if (nowMs >= atMs) {
    return { at: raw, atMs, status: "due", due: true, reviewedAt: null, reviewedBy: null };
  }

  if (revisitLeadMs > 0 && nowMs >= atMs - revisitLeadMs) {
    return { at: raw, atMs, status: "soon", due: false, reviewedAt: null, reviewedBy: null };
  }

  return { at: raw, atMs, status: "scheduled", due: false, reviewedAt: null, reviewedBy: null };
}

function resolveApplied(
  decision: DecisionInput,
  decidedSinceMs: number,
  hasDecision: boolean,
): { readonly applied: AppliedState | null; readonly agentProposals: readonly DecisionProposal[] } {
  const apps = decision.applications;
  if (!apps || apps.length === 0 || !hasDecision) {
    return { applied: null, agentProposals: [] };
  }

  let latestHuman: { readonly act: NonNullable<DecisionInput["applications"]>[number]; readonly atMs: number } | null = null;
  const agentActs: { readonly act: NonNullable<DecisionInput["applications"]>[number]; readonly atMs: number }[] = [];

  for (let i = 0; i < apps.length; i++) {
    const act = apps[i]!;
    const actMs = parseMoment(act.at);
    if (Number.isFinite(decidedSinceMs) && Number.isFinite(actMs) && actMs < decidedSinceMs) continue;
    if (isHumanActor(act.by)) {
      if (!latestHuman || compareMoments(actMs, latestHuman.atMs, act.id, latestHuman.act.id) > 0) {
        latestHuman = { act, atMs: actMs };
      }
    } else {
      agentActs.push({ act, atMs: actMs });
    }
  }

  if (latestHuman) {
    const a = latestHuman.act;
    return {
      applied: {
        id: a.id,
        at: a.at,
        by: a.by,
        ...(a.note !== undefined ? { note: a.note } : {}),
        ...(a.targetIds !== undefined ? { targetIds: a.targetIds } : {}),
      },
      agentProposals: [],
    };
  }

  agentActs.sort((a, b) => compareMoments(a.atMs, b.atMs, a.act.id, b.act.id));
  const proposals: DecisionProposal[] = agentActs.map(({ act }) => ({
    kind: "apply",
    id: act.id,
    at: act.at,
    by: act.by,
    ...(act.note !== undefined ? { note: act.note } : {}),
  }));
  return { applied: null, agentProposals: proposals };
}

function pickNextTransition(
  candidates: readonly { readonly atMs: number; readonly reason: Exclude<NextChangeReason, null> }[],
  nowMs: number,
): { readonly nextChangeAt: number | null; readonly nextChangeReason: NextChangeReason } {
  let bestAt = Infinity;
  let bestReason: NextChangeReason = null;
  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i]!;
    if (Number.isFinite(c.atMs) && c.atMs > nowMs && c.atMs < bestAt) {
      bestAt = c.atMs;
      bestReason = c.reason;
    }
  }
  return Number.isFinite(bestAt)
    ? { nextChangeAt: bestAt, nextChangeReason: bestReason }
    : { nextChangeAt: null, nextChangeReason: null };
}

export function countDecision(
  decision: DecisionInput,
  ballots: readonly BallotEvent[] = [],
  options: CountOptions,
): CountedDecision {
  const nowMs = parseMoment(options.now);
  const workspace = decision.workspace ?? "team";
  const archived = decision.archived === true;
  const held = Math.max(0, Number(options.heldBallots) || 0);
  const allowExtensions = options.allowExtensions ?? true;
  const graceMs = options.graceMs ?? VOTE_GRACE_MS;
  const extensionMs = (options.extensionDays ?? EXTENSION_DAYS) * DAY_MS;
  const maxExtensions = options.maxExtensions ?? MAX_EXTENSIONS;
  const tiebreakAfterGrace = options.tiebreakAfterGrace ?? true;
  const revisitLeadMs = Math.max(0, options.revisitLeadMs ?? 0);

  const wording = resolveWording(decision);
  const lifecycle = resolveLifecycle(decision, wording);
  const outcomeInvalid = lifecycle.status === "closed" && !outcomeIsValid(lifecycle.outcome, wording);
  const conflicted =
    decision.conflicted === true ||
    wording.state.conflicted ||
    lifecycle.conflicted ||
    outcomeInvalid;

  const tieBreaker = resolveTieBreaker(decision, options.tieBreaker);
  const eligible = workspace === "solo" ? [] : (decision.eligible ?? []);
  const quorum = workspace === "solo" ? 0 : Math.max(0, decision.quorum ?? 0);

  if (workspace === "solo") {
    const emptyCounts: Record<string, number> = {};
    for (let i = 0; i < wording.state.options.length; i++) emptyCounts[wording.state.options[i]!.id] = 0;
    if (wording.state.allowOther) emptyCounts.other = 0;
    const emptyResult: TallyResult = {
      kind: wording.state.mode,
      empty: true,
      belowQuorum: false,
    };
    const emptyTally: Tally = {
      counts: emptyCounts,
      voters: 0,
      quorumMet: true,
      ballots: [],
      void: [],
      excluded: 0,
      closed: lifecycle.status !== "open",
      editedAt: wording.state.lastEditedAt,
      held: 0,
      result: emptyResult,
    };

    const isDraft = lifecycle.status === "draft";
    const revisit = resolveRevisit(decision, nowMs, revisitLeadMs, !archived && !isDraft && !conflicted);
    let phase: DecisionPhase = isDraft ? "draft" : "open";
    let outcome = "";
    let outcomeOtherText = "";
    let decidedBy: DecidedByKind = null;
    let decidedByActor: Actor | null = null;
    let waiting: WaitingFor = null;
    let applied: AppliedState | null = null;
    const proposals: DecisionProposal[] = [...lifecycle.agentCloseProposals];

    if (conflicted) {
      phase = isDraft ? "draft" : lifecycle.status === "closed" ? "chosen" : "open";
      waiting = "conflict";
    } else if (!isDraft && lifecycle.status === "closed" && lifecycle.outcome) {
      phase = "chosen";
      outcome = lifecycle.outcome;
      outcomeOtherText = lifecycle.outcomeOtherText;
      decidedBy = "person";
      decidedByActor = lifecycle.closedBy ?? { person: decision.owner };
      const sinceMs = laterMoment(lifecycle.openedAtMs, wording.epochAtMs);
      const appRes = resolveApplied(decision, laterMoment(sinceMs, lifecycle.closedAtMs), true);
      applied = appRes.applied;
      proposals.push(...appRes.agentProposals);
      if (applied) phase = "applied";
      if (revisit.due) waiting = "revisit";
    } else if (!isDraft) {
      waiting = revisit.due ? "revisit" : "owner";
    }

    const transitions: { readonly atMs: number; readonly reason: Exclude<NextChangeReason, null> }[] = [];
    if (revisit.atMs !== null && revisit.status !== "reviewed") {
      if (revisitLeadMs > 0 && revisit.status === "scheduled") {
        transitions.push({ atMs: revisit.atMs - revisitLeadMs, reason: "revisit-soon" });
      }
      if (revisit.status === "scheduled" || revisit.status === "soon") {
        transitions.push({ atMs: revisit.atMs, reason: "revisit-due" });
      }
    }
    const { nextChangeAt, nextChangeReason } = pickNextTransition(transitions, nowMs);
    const allowed = computeAllowedActions({
      decision,
      workspace: "solo",
      phase,
      counting: false,
      conflicted,
      archived,
      waiting,
      result: emptyResult,
      outcome,
      hasApplied: applied !== null,
      tieBreaker,
      tiebreakUnlocked: false,
      eligible: [],
      revisit,
    });

    return {
      id: decision.id,
      workspace: "solo",
      phase,
      counting: false,
      conflicted,
      archived,
      wording: wording.state,
      deadline: "",
      deadlineMs: null,
      extensions: 0,
      unanswered: "",
      tally: emptyTally,
      result: emptyResult,
      outcome,
      outcomeOtherText,
      decidedBy,
      decidedByActor,
      waiting,
      needsRevote: [],
      applied,
      revisit,
      proposals,
      allowed,
      nextChangeAt,
      nextChangeReason,
    };
  }

  const prepared = prepareBallots(decision.id, ballots);
  const isDraft = lifecycle.status === "draft";

  if (conflicted || isDraft) {
    const rawDeadlineMs = parseMoment(decision.closesAt);
    const hasRawDeadline = Number.isFinite(rawDeadlineMs);
    const closedFlag = lifecycle.status !== "open" || (hasRawDeadline && nowMs >= rawDeadlineMs);
    const { tally } = computeTally(prepared, {
      wording,
      eligible,
      quorum,
      cutoffMs: hasRawDeadline ? rawDeadlineMs : null,
      closedFlag,
      conflicted,
      held,
      openForVoting: false,
    });
    let phase: DecisionPhase = "open";
    if (isDraft) phase = "draft";
    else if (lifecycle.status === "closed") phase = "closed";
    else if (hasRawDeadline && nowMs >= rawDeadlineMs) phase = "ended";
    const waiting: WaitingFor = conflicted ? "conflict" : null;
    const revisit = resolveRevisit(decision, nowMs, revisitLeadMs, false);
    const transitions: { readonly atMs: number; readonly reason: Exclude<NextChangeReason, null> }[] = [];
    if (conflicted && !isDraft && lifecycle.status === "open" && hasRawDeadline && rawDeadlineMs > nowMs) {
      transitions.push({ atMs: rawDeadlineMs, reason: "deadline" });
    }
    const { nextChangeAt, nextChangeReason } = pickNextTransition(transitions, nowMs);
    const allowed = computeAllowedActions({
      decision,
      workspace: "team",
      phase,
      counting: false,
      conflicted,
      archived,
      waiting,
      result: tally.result,
      outcome: "",
      hasApplied: false,
      tieBreaker,
      tiebreakUnlocked: false,
      eligible,
      revisit,
    });

    return {
      id: decision.id,
      workspace: "team",
      phase,
      counting: false,
      conflicted,
      archived,
      wording: wording.state,
      deadline: hasRawDeadline ? formatMoment(rawDeadlineMs) : "",
      deadlineMs: hasRawDeadline ? rawDeadlineMs : null,
      extensions: 0,
      unanswered: "",
      tally,
      result: tally.result,
      outcome: "",
      outcomeOtherText: "",
      decidedBy: null,
      decidedByActor: null,
      waiting,
      needsRevote: [],
      applied: null,
      revisit,
      proposals: [],
      allowed,
      nextChangeAt,
      nextChangeReason,
    };
  }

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
    { allowExtensions, graceMs, extensionMs, maxExtensions, held },
  );

  let cutoffMs: number | null = deadlineInfo.deadlineMs;
  if (isClosed && Number.isFinite(lifecycle.closedAtMs)) {
    if (cutoffMs === null || lifecycle.closedAtMs < cutoffMs) {
      cutoffMs = lifecycle.closedAtMs;
    }
  }

  const hasDeadline = deadlineInfo.deadlineMs !== null;
  const pastDeadline = hasDeadline && nowMs >= deadlineInfo.deadlineMs;
  const inCountingGrace =
    !isClosed &&
    allowExtensions &&
    graceMs > 0 &&
    hasDeadline &&
    nowMs >= deadlineInfo.deadlineMs &&
    nowMs < deadlineInfo.deadlineMs + graceMs;

  const closedFlag = isClosed || pastDeadline;
  const openForVoting = !isClosed && !pastDeadline && !archived;

  const { tally, needsRevote } = computeTally(prepared, {
    wording,
    eligible,
    quorum,
    cutoffMs,
    closedFlag,
    conflicted: false,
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
  let decidedSinceMs = laterMoment(lifecycle.openedAtMs, wording.epochAtMs);
  const proposals: DecisionProposal[] = [...lifecycle.agentCloseProposals];
  let tiebreakUnlocked = false;

  if (isClosed) {
    phase = "closed";
    outcome = lifecycle.outcome;
    outcomeOtherText = lifecycle.outcomeOtherText;
    decidedBy = "owner";
    decidedByActor = lifecycle.closedBy ?? { person: decision.owner };
    decidedSinceMs = laterMoment(decidedSinceMs, lifecycle.closedAtMs);
  } else if (inCountingGrace) {
    phase = "counting";
  } else if (pastDeadline && deadlineInfo.deadlineMs !== null) {
    phase = "ended";
    const tiebreakReadyAtMs = deadlineInfo.deadlineMs + (tiebreakAfterGrace ? graceMs : 0);
    const tiebreakUnlockAtMs = deadlineInfo.deadlineMs + graceMs;
    tiebreakUnlocked = nowMs >= tiebreakUnlockAtMs;

    if (result.incomplete) {
      waiting = "held";
    } else if (result.empty || result.belowQuorum || result.other) {
      waiting = "owner";
    } else if (result.kind === "multiple") {
      decidedBy = "votes";
      decidedSinceMs = laterMoment(decidedSinceMs, deadlineInfo.deadlineMs);
    } else if (result.winner) {
      outcome = result.winner;
      outcomeOtherText = result.otherText ?? "";
      decidedBy = "votes";
      decidedSinceMs = laterMoment(decidedSinceMs, deadlineInfo.deadlineMs);
    } else if (result.tied && result.tied.length > 1) {
      const tbSinceMs = laterMoment(lifecycle.openedAtMs, laterMoment(lifecycle.definitionChangedAtMs, lifecycle.tallyChangedAtMs));
      const minTbMs = tiebreakAfterGrace ? tiebreakReadyAtMs : deadlineInfo.deadlineMs;
      let winningTiebreak: { readonly act: NonNullable<DecisionInput["tiebreaks"]>[number]; readonly atMs: number } | null = null;
      const agentTiebreaks: { readonly act: NonNullable<DecisionInput["tiebreaks"]>[number]; readonly atMs: number }[] = [];

      const tiebreaks = decision.tiebreaks ?? [];
      for (let i = 0; i < tiebreaks.length; i++) {
        const tb = tiebreaks[i]!;
        const tbMs = parseMoment(tb.at);
        if (!Number.isFinite(tbMs)) continue;
        if (Number.isFinite(tbSinceMs) && tbMs <= tbSinceMs) continue;
        if (tbMs < minTbMs) continue;
        if (tb.by.person !== tieBreaker) continue;
        if (!result.tied.includes(tb.choice)) continue;
        if (isHumanActor(tb.by)) {
          if (!winningTiebreak || compareMoments(tbMs, winningTiebreak.atMs, tb.id, winningTiebreak.act.id) > 0) {
            winningTiebreak = { act: tb, atMs: tbMs };
          }
        } else {
          agentTiebreaks.push({ act: tb, atMs: tbMs });
        }
      }

      if (winningTiebreak && (!tiebreakAfterGrace || tiebreakUnlocked)) {
        outcome = winningTiebreak.act.choice;
        if (outcome === "other" && result.otherText) outcomeOtherText = result.otherText;
        decidedBy = "tiebreak";
        decidedByActor = winningTiebreak.act.by;
        decidedSinceMs = laterMoment(decidedSinceMs, winningTiebreak.atMs);
      } else {
        waiting = "tiebreak";
        agentTiebreaks.sort((a, b) => compareMoments(a.atMs, b.atMs, a.act.id, b.act.id));
        for (let i = 0; i < agentTiebreaks.length; i++) {
          const tb = agentTiebreaks[i]!.act;
          proposals.push({
            kind: "tiebreak",
            id: tb.id,
            at: tb.at,
            by: tb.by,
            choice: tb.choice,
          });
        }
      }
    }
  }

  const hasDecision =
    Boolean(outcome) ||
    (result.kind === "multiple" && (phase === "ended" || phase === "closed") && !result.empty && !result.belowQuorum && !result.incomplete);

  const appRes = resolveApplied(decision, decidedSinceMs, hasDecision);
  const applied = appRes.applied;
  if (applied) {
    phase = "applied";
  } else {
    proposals.push(...appRes.agentProposals);
  }

  const revisit = resolveRevisit(decision, nowMs, revisitLeadMs, !archived);
  if (revisit.due && waiting === null && (phase === "closed" || phase === "ended" || phase === "applied")) {
    waiting = "revisit";
  }

  const transitions: { readonly atMs: number; readonly reason: Exclude<NextChangeReason, null> }[] = [];
  if (!isClosed && hasDeadline && deadlineInfo.deadlineMs !== null) {
    if (deadlineInfo.earlyExtensionAtMs !== null && deadlineInfo.earlyExtensionAtMs > nowMs) {
      transitions.push({ atMs: deadlineInfo.earlyExtensionAtMs, reason: "grace-end" });
    }
    if (phase === "open" && deadlineInfo.deadlineMs > nowMs) {
      transitions.push({ atMs: deadlineInfo.deadlineMs, reason: "deadline" });
    } else if (phase === "counting" && deadlineInfo.deadlineMs + graceMs > nowMs) {
      transitions.push({ atMs: deadlineInfo.deadlineMs + graceMs, reason: "grace-end" });
    } else if (phase === "ended" && waiting === "tiebreak" && !tiebreakUnlocked && deadlineInfo.deadlineMs + graceMs > nowMs) {
      transitions.push({ atMs: deadlineInfo.deadlineMs + graceMs, reason: "tiebreak-unlock" });
    }
  }
  if (revisit.atMs !== null && revisit.status !== "reviewed") {
    if (revisitLeadMs > 0 && revisit.status === "scheduled") {
      transitions.push({ atMs: revisit.atMs - revisitLeadMs, reason: "revisit-soon" });
    }
    if (revisit.status === "scheduled" || revisit.status === "soon") {
      transitions.push({ atMs: revisit.atMs, reason: "revisit-due" });
    }
  }
  const { nextChangeAt, nextChangeReason } = pickNextTransition(transitions, nowMs);

  const allowed = computeAllowedActions({
    decision,
    workspace: "team",
    phase,
    counting: inCountingGrace,
    conflicted: false,
    archived,
    waiting,
    result,
    outcome,
    hasApplied: applied !== null,
    tieBreaker,
    tiebreakUnlocked,
    eligible,
    revisit,
  });

  return {
    id: decision.id,
    workspace: "team",
    phase,
    counting: inCountingGrace,
    conflicted: false,
    archived,
    wording: wording.state,
    deadline: deadlineInfo.deadline,
    deadlineMs: deadlineInfo.deadlineMs,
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
    applied,
    revisit,
    proposals,
    allowed,
    nextChangeAt,
    nextChangeReason,
  };
}

export function countDecisions(
  decisions: readonly DecisionInput[],
  ballots: readonly BallotEvent[],
  options: CountOptions,
): CountedDecision[] {
  const byDecision = new Map<string, BallotEvent[]>();
  for (let i = 0; i < ballots.length; i++) {
    const b = ballots[i]!;
    let list = byDecision.get(b.decisionId);
    if (!list) {
      list = [];
      byDecision.set(b.decisionId, list);
    }
    list.push(b);
  }
  const out = new Array<CountedDecision>(decisions.length);
  for (let i = 0; i < decisions.length; i++) {
    const d = decisions[i]!;
    out[i] = countDecision(d, byDecision.get(d.id) ?? [], options);
  }
  return out;
}

export function validateBallot(
  decision: DecisionInput,
  ballot: BallotValidationInput,
  options: {
    readonly now: number | Date | string;
    readonly deadline?: string | undefined;
    readonly heldBallots?: number | undefined;
    readonly existingBallots?: readonly BallotEvent[] | undefined;
    readonly allowExtensions?: boolean | undefined;
  },
): BallotValidationResult {
  if ((decision.workspace ?? "team") === "solo") {
    return { valid: false, code: "solo", reason: "Solo decisions do not accept ballots." };
  }
  if (decision.archived) {
    return { valid: false, code: "archived", reason: "Decision is archived." };
  }
  if (!isHumanActor(ballot.by)) {
    return { valid: false, code: "agent", reason: "An agent cannot cast a ballot." };
  }
  if (ballot.decisionId !== decision.id) {
    return { valid: false, code: "wrong-decision", reason: "Ballot references another decision." };
  }
  if (ballot.voter !== ballot.by.person) {
    return { valid: false, code: "voter-mismatch", reason: "Ballot voter must match its author." };
  }

  const wording = resolveWording(decision);
  const state = countDecision(decision, options.existingBallots ?? [], {
    now: options.now,
    heldBallots: options.heldBallots,
    allowExtensions: options.allowExtensions,
  });

  if (state.conflicted) {
    return { valid: false, code: "conflicted", reason: "Decision has unresolved conflicts." };
  }

  const eligible = decision.eligible ?? [];
  if (eligible.length > 0 && !eligible.includes(ballot.voter)) {
    return { valid: false, code: "not-eligible", reason: "This person is not eligible for this decision." };
  }

  const deadlineRaw = options.deadline !== undefined ? options.deadline : state.deadline;
  const deadlineMs = parseMoment(deadlineRaw);
  const atMs = parseMoment(ballot.at);
  if (!Number.isFinite(atMs)) {
    return { valid: false, code: "invalid-time", reason: "Ballot timestamp is invalid." };
  }
  if (state.phase === "counting" && options.deadline === undefined) {
    return { valid: false, code: "counting", reason: "The deadline has passed and votes are being counted." };
  }
  if (state.phase !== "open" && options.deadline === undefined) {
    if (state.phase === "ended") {
      if ((options.heldBallots ?? 0) > 0) {
        return { valid: false, code: "held", reason: "One vote cannot be read on this device; the result waits for it." };
      }
      return { valid: false, code: "deadline", reason: "The decision deadline has passed." };
    }
    return { valid: false, code: "not-open", reason: "Decision is not open for voting." };
  }
  if (deadlineRaw && (!Number.isFinite(deadlineMs) || atMs > deadlineMs)) {
    if ((options.heldBallots ?? 0) > 0) {
      return { valid: false, code: "held", reason: "One vote cannot be read on this device; the result waits for it." };
    }
    return { valid: false, code: "deadline", reason: "The decision deadline has passed." };
  }

  if (wording.state.policy === "strict") {
    if (!ballot.wordingId || !wording.acceptedSet.has(ballot.wordingId)) {
      return { valid: false, code: "stale-wording", reason: "The wording changed since this ballot was shown." };
    }
  }

  const otherText = ballot.otherText ?? "";
  if (ballot.withdrawn) {
    if (ballot.choices.length > 0 || otherText !== "") {
      return { valid: false, code: "invalid-withdrawn", reason: "A withdrawn ballot must have no choices or text." };
    }
    return { valid: true };
  }

  if (ballot.choices.length === 0 || (wording.state.mode !== "multiple" && ballot.choices.length > 1)) {
    return { valid: false, code: "invalid-choices", reason: "Choose the required number of options." };
  }

  const seenChoices = new Set<string>();
  const allowed = new Set<string>();
  for (let i = 0; i < wording.state.options.length; i++) allowed.add(wording.state.options[i]!.id);
  if (wording.state.allowOther) allowed.add("other");
  for (let i = 0; i < ballot.choices.length; i++) {
    const choice = ballot.choices[i]!;
    if (seenChoices.has(choice)) {
      return { valid: false, code: "duplicate-choice", reason: "Duplicate ballot option." };
    }
    seenChoices.add(choice);
    if (!allowed.has(choice)) {
      return { valid: false, code: "unknown-option", reason: "Unknown ballot option." };
    }
  }

  const hasOther = ballot.choices.includes("other");
  if (hasOther ? otherText.trim().length === 0 : otherText !== "") {
    return { valid: false, code: "invalid-other", reason: "Other requires text; remove it when not selected." };
  }

  return { valid: true };
}
