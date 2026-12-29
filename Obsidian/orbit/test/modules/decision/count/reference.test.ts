import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  DAY_MS,
  EXTENSION_DAYS,
  MAX_EXTENSIONS,
  VOTE_GRACE_MS,
  countDecision,
  type Actor,
  type ApplyAct,
  type BallotEvent,
  type CountOptions,
  type CountedDecision,
  type DecisionInput,
  type DecisionOption,
  type ExtensionAct,
  type LifecycleEvent,
  type RevisitAct,
  type TiebreakAct,
  type WordingRevision,
} from "../../../../src/modules/decision/count/index.ts";

function makeRng(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function shuffle<T>(items: readonly T[], rng: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = out[i]!;
    out[i] = out[j]!;
    out[j] = tmp;
  }
  return out;
}

const BASE = Date.UTC(2026, 11, 1, 0, 0, 0);
const HOUR = 3_600_000;
const iso = (ms: number) => new Date(ms).toISOString();
const human = (person: string): Actor => ({ person });
const bot = (person: string): Actor => ({ person, agent: { id: "alphaino" } });

function ancestorsOf<T extends { readonly id: string; readonly parents?: readonly string[] | undefined }>(
  start: T,
  all: readonly T[],
): Set<string> {
  const byId = new Map(all.map(x => [x.id, x]));
  const seen = new Set<string>();
  const queue = [...(start.parents ?? [])];
  while (queue.length > 0) {
    const pid = queue.shift()!;
    if (seen.has(pid) || pid === start.id) continue;
    const p = byId.get(pid);
    if (!p) continue;
    seen.add(pid);
    queue.push(...(p.parents ?? []));
  }
  return seen;
}

function slowReferenceCount(
  decision: DecisionInput,
  ballots: readonly BallotEvent[],
  options: CountOptions,
): {
  readonly phase: CountedDecision["phase"];
  readonly conflicted: boolean;
  readonly counts: Readonly<Record<string, number>>;
  readonly voters: number;
  readonly outcome: string;
  readonly decidedBy: CountedDecision["decidedBy"];
  readonly waiting: CountedDecision["waiting"];
  readonly extensions: number;
  readonly deadline: string;
  readonly needsRevote: readonly string[];
  readonly proposalIds: readonly string[];
  readonly appliedId: string | null;
  readonly revisitStatus: CountedDecision["revisit"]["status"];
} {
  const nowMs = typeof options.now === "number" ? options.now : Date.parse(String(options.now));
  const workspace = decision.workspace ?? "team";
  const allowExtensions = options.allowExtensions ?? true;
  const graceMs = options.graceMs ?? VOTE_GRACE_MS;
  const extensionMs = (options.extensionDays ?? EXTENSION_DAYS) * DAY_MS;
  const maxExtensions = options.maxExtensions ?? MAX_EXTENSIONS;
  const held = Math.max(0, Number(options.heldBallots) || 0);
  const tiebreakAfterGrace = options.tiebreakAfterGrace ?? true;
  const revisitLeadMs = Math.max(0, options.revisitLeadMs ?? 0);

  const wordings = decision.wordings ?? [];
  let wordingConflicted = false;
  let currentOptions = decision.options;
  let currentMode = decision.mode ?? "single";
  let currentAllowOther = decision.allowOther ?? false;
  const acceptedWordings = new Set<string>();
  let wordingEpochAtMs = NaN;
  let wordingDefChangedMs = NaN;
  let wordingTallyChangedMs = NaN;
  const policy = decision.wordingPolicy ?? (wordings.length > 0 ? "strict" : "legacy-recheck");

  if (wordings.length > 0) {
    const remaining = [...wordings];
    const ordered: WordingRevision[] = [];
    const done = new Set<string>();
    while (remaining.length > 0) {
      const ready = remaining.filter(r => (r.parents ?? []).every(pid => !wordings.some(w => w.id === pid) || done.has(pid)));
      ready.sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      const pick = ready[0] ?? remaining[0]!;
      ordered.push(pick);
      done.add(pick.id);
      remaining.splice(remaining.indexOf(pick), 1);
    }

    const epochMap = new Map<string, { epochId: string; epochAtMs: number; accepted: Set<string> }>();
    for (const r of ordered) {
      const ps = (r.parents ?? []).map(pid => ordered.find(x => x.id === pid)).filter((x): x is WordingRevision => Boolean(x));
      if (ps.length === 0) {
        epochMap.set(r.id, { epochId: r.id, epochAtMs: Date.parse(r.at), accepted: new Set([r.id]) });
      } else {
        const sameStruct = ps.every(
          p =>
            p.mode === r.mode &&
            p.allowOther === r.allowOther &&
            p.options.length === r.options.length &&
            p.options.every(po => r.options.some(ro => ro.id === po.id)),
        );
        const sameEpoch = ps.every(p => epochMap.get(p.id)!.epochId === epochMap.get(ps[0]!.id)!.epochId);
        const validTypo = r.kind === "typo" && r.by.agent === undefined && sameStruct && sameEpoch;
        if (validTypo) {
          const base = epochMap.get(ps[0]!.id)!;
          const acc = new Set<string>([r.id]);
          for (const p of ps) for (const id of epochMap.get(p.id)!.accepted) acc.add(id);
          epochMap.set(r.id, { epochId: base.epochId, epochAtMs: base.epochAtMs, accepted: acc });
        } else {
          epochMap.set(r.id, { epochId: r.id, epochAtMs: Date.parse(r.at), accepted: new Set([r.id]) });
          const ms = Date.parse(r.at);
          wordingDefChangedMs = Number.isFinite(wordingDefChangedMs) ? Math.max(wordingDefChangedMs, ms) : ms;
          if (!sameStruct || policy === "strict") {
            wordingTallyChangedMs = Number.isFinite(wordingTallyChangedMs) ? Math.max(wordingTallyChangedMs, ms) : ms;
          }
        }
      }
    }

    const heads = ordered.filter(r => !ordered.some(other => (other.parents ?? []).includes(r.id)));
    heads.sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const sig = (w: WordingRevision) => JSON.stringify({ t: w.title, m: w.mode, o: w.allowOther, opts: w.options.map(x => [x.id, x.label, x.description ?? "", x.pros ?? [], x.cons ?? []]) });
    if (new Set(heads.map(sig)).size > 1) wordingConflicted = true;
    const cur = heads[heads.length - 1]!;
    currentOptions = cur.options;
    currentMode = cur.mode;
    currentAllowOther = cur.allowOther;
    const ep = epochMap.get(cur.id)!;
    wordingEpochAtMs = ep.epochAtMs;
    for (const id of ep.accepted) acceptedWordings.add(id);
  }

  const lifecycle = decision.lifecycle ?? [];
  let status: "draft" | "open" | "closed" = decision.status;
  let closedOutcome = decision.outcome ?? "";
  let closedAtMs = status === "closed" ? Date.parse(decision.closedAt ?? "") : NaN;
  let openedAtMs = Date.parse(decision.openedAt ?? "");
  let tallyChangedMs = Number.isFinite(Date.parse(decision.tallyChangedAt ?? ""))
    ? Math.max(Date.parse(decision.tallyChangedAt ?? ""), Number.isFinite(wordingTallyChangedMs) ? wordingTallyChangedMs : -Infinity)
    : wordingTallyChangedMs;
  let defChangedMs = Number.isFinite(Date.parse(decision.definitionChangedAt ?? ""))
    ? Math.max(Date.parse(decision.definitionChangedAt ?? ""), Number.isFinite(wordingDefChangedMs) ? wordingDefChangedMs : -Infinity)
    : wordingDefChangedMs;
  let lifecycleConflicted = false;
  const proposals: { id: string; at: number }[] = [];

  if (lifecycle.length > 0) {
    const isStatusEv = (e: LifecycleEvent) => e.kind === "open" || e.kind === "reopen" || (e.kind === "close" && e.by.agent === undefined);
    const standingOf = (set: readonly LifecycleEvent[]) =>
      set.filter(e => {
        if (!isStatusEv(e)) return false;
        return !set.some(other => isStatusEv(other) && ancestorsOf(other, set).has(e.id));
      });

    const orderedLc: LifecycleEvent[] = [];
    const rem = [...lifecycle];
    const doneLc = new Set<string>();
    while (rem.length > 0) {
      const rdy = rem.filter(e => (e.parents ?? []).every(pid => !lifecycle.some(x => x.id === pid) || doneLc.has(pid)));
      rdy.sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      const p = rdy[0] ?? rem[0]!;
      orderedLc.push(p);
      doneLc.add(p.id);
      rem.splice(rem.indexOf(p), 1);
    }

    const sinceMap = new Map<string, number>();
    for (const e of orderedLc) {
      const ms = Date.parse(e.at);
      if (e.kind === "open" || e.kind === "reopen") openedAtMs = Number.isFinite(openedAtMs) ? Math.max(openedAtMs, ms) : ms;
      if (e.tallyFieldsChanged) tallyChangedMs = Number.isFinite(tallyChangedMs) ? Math.max(tallyChangedMs, ms) : ms;
      if (e.definitionChanged) defChangedMs = Number.isFinite(defChangedMs) ? Math.max(defChangedMs, ms) : ms;
      if (e.kind === "close" && e.by.agent === undefined) {
        const ancIds = ancestorsOf(e, orderedLc);
        const ancStanding = standingOf(orderedLc.filter(x => ancIds.has(x.id)));
        if (ancStanding.length > 0 && ancStanding.every(x => x.kind === "close")) {
          sinceMap.set(e.id, Math.max(...ancStanding.map(x => sinceMap.get(x.id)!)));
        } else {
          sinceMap.set(e.id, ms);
        }
      }
    }

    const standing = standingOf(orderedLc);
    if (standing.length === 0) {
      status = decision.status === "draft" ? "draft" : "open";
    } else {
      const kinds = new Set(standing.map(e => (e.kind === "close" ? "closed" : "open")));
      if (kinds.size > 1) {
        lifecycleConflicted = true;
        status = "open";
      } else if (kinds.has("closed")) {
        status = "closed";
        closedAtMs = Math.max(...standing.map(e => sinceMap.get(e.id)!));
        const outs = new Set(standing.map(e => e.outcome ?? ""));
        if (outs.size > 1) lifecycleConflicted = true;
        else closedOutcome = standing[0]!.outcome ?? "";
      } else {
        status = "open";
      }
    }

    if (status !== "closed") {
      const roundStart = Math.max(Number.isFinite(openedAtMs) ? openedAtMs : -Infinity, Number.isFinite(wordingEpochAtMs) ? wordingEpochAtMs : -Infinity);
      const agentCloses = orderedLc.filter(e => e.kind === "close" && e.by.agent !== undefined && Date.parse(e.at) >= roundStart);
      agentCloses.sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      for (const a of agentCloses) proposals.push({ id: a.id, at: Date.parse(a.at) });
    }
  } else if (status === "closed" && decision.closedBy?.agent !== undefined) {
    proposals.push({ id: "close", at: Date.parse(decision.closedAt ?? "") });
    status = "open";
    closedOutcome = "";
    closedAtMs = NaN;
  }

  const validOutcome = !closedOutcome || closedOutcome === "other" ? (!closedOutcome || currentAllowOther) : currentOptions.some(o => o.id === closedOutcome);
  const conflicted = decision.conflicted === true || wordingConflicted || lifecycleConflicted || (status === "closed" && !validOutcome);

  const rawRevisit = decision.revisitAt ?? "";
  const revisitAtMs = /^\d{4}-\d{2}-\d{2}$/.test(rawRevisit) ? Date.parse(rawRevisit + "T00:00:00Z") : Date.parse(rawRevisit);
  const computeRevisitStatus = (active: boolean): CountedDecision["revisit"]["status"] => {
    if (!active || !rawRevisit || !Number.isFinite(revisitAtMs)) return "none";
    const reviewed = (decision.revisits ?? []).some(r => r.by.agent === undefined && Date.parse(r.at) >= revisitAtMs);
    if (reviewed) return "reviewed";
    if (nowMs >= revisitAtMs) return "due";
    if (revisitLeadMs > 0 && nowMs >= revisitAtMs - revisitLeadMs) return "soon";
    return "scheduled";
  };

  if (workspace === "solo") {
    const counts: Record<string, number> = Object.fromEntries(currentOptions.map(o => [o.id, 0]));
    if (currentAllowOther) counts.other = 0;
    const revStatus = computeRevisitStatus(!decision.archived && status !== "draft" && !conflicted);
    if (conflicted) {
      return {
        phase: status === "draft" ? "draft" : status === "closed" ? "chosen" : "open",
        conflicted: true,
        counts,
        voters: 0,
        outcome: "",
        decidedBy: null,
        waiting: "conflict",
        extensions: 0,
        deadline: "",
        needsRevote: [],
        proposalIds: proposals.map(p => p.id),
        appliedId: null,
        revisitStatus: revStatus,
      };
    }
    if (status === "draft") {
      return { phase: "draft", conflicted: false, counts, voters: 0, outcome: "", decidedBy: null, waiting: null, extensions: 0, deadline: "", needsRevote: [], proposalIds: proposals.map(p => p.id), appliedId: null, revisitStatus: revStatus };
    }
    if (status === "closed" && closedOutcome) {
      const since = Math.max(Number.isFinite(openedAtMs) ? openedAtMs : -Infinity, Number.isFinite(wordingEpochAtMs) ? wordingEpochAtMs : -Infinity, Number.isFinite(closedAtMs) ? closedAtMs : -Infinity);
      const validApps = (decision.applications ?? []).filter(a => Date.parse(a.at) >= since);
      const humanApps = validApps.filter(a => a.by.agent === undefined).sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || (a.id < b.id ? -1 : 1));
      const applied = humanApps[humanApps.length - 1] ?? null;
      if (!applied) {
        const agentApps = validApps.filter(a => a.by.agent !== undefined).sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || (a.id < b.id ? -1 : 1));
        for (const a of agentApps) proposals.push({ id: a.id, at: Date.parse(a.at) });
      }
      return {
        phase: applied ? "applied" : "chosen",
        conflicted: false,
        counts,
        voters: 0,
        outcome: closedOutcome,
        decidedBy: "person",
        waiting: revStatus === "due" ? "revisit" : null,
        extensions: 0,
        deadline: "",
        needsRevote: [],
        proposalIds: proposals.map(p => p.id),
        appliedId: applied?.id ?? null,
        revisitStatus: revStatus,
      };
    }
    return {
      phase: "open",
      conflicted: false,
      counts,
      voters: 0,
      outcome: "",
      decidedBy: null,
      waiting: revStatus === "due" ? "revisit" : "owner",
      extensions: 0,
      deadline: "",
      needsRevote: [],
      proposalIds: proposals.map(p => p.id),
      appliedId: null,
      revisitStatus: revStatus,
    };
  }

  const eligible = decision.eligible ?? [];
  const quorum = Math.max(0, decision.quorum ?? 0);

  const tallyAt = (cutoffMs: number | null, openForVoting: boolean) => {
    const counts: Record<string, number> = Object.fromEntries(currentOptions.map(o => [o.id, 0]));
    if (currentAllowOther) counts.other = 0;
    const votersList = [...new Set(ballots.filter(b => b.decisionId === decision.id).map(b => b.voter))].sort();
    let voters = 0;
    const needsRevote: string[] = [];
    const countedOthers: string[] = [];

    for (const voter of votersList) {
      const humanEvs = ballots.filter(b => b.decisionId === decision.id && b.voter === voter && b.by.agent === undefined);
      if (humanEvs.length === 0) continue;
      let subset: BallotEvent[];
      if (cutoffMs === null) {
        subset = humanEvs;
      } else {
        const direct = humanEvs.filter(e => Date.parse(e.at) <= cutoffMs);
        const keptIds = new Set<string>();
        for (const d of direct) {
          keptIds.add(d.id);
          for (const aid of ancestorsOf(d, humanEvs)) keptIds.add(aid);
        }
        subset = humanEvs.filter(e => keptIds.has(e.id));
      }
      if (subset.length === 0) continue;
      const heads = subset.filter(e => !subset.some(other => (other.parents ?? []).includes(e.id)));
      const ansKey = (e: BallotEvent) => JSON.stringify([e.withdrawn === true, e.otherText ?? "", e.wordingId ?? "", e.choices]);
      if (new Set(heads.map(ansKey)).size !== 1) {
        if (
          policy === "strict" &&
          openForVoting &&
          (eligible.length === 0 || eligible.includes(voter)) &&
          heads.every(h => !h.wordingId || !acceptedWordings.has(h.wordingId))
        ) {
          needsRevote.push(voter);
        }
        continue;
      }
      const b = heads[0]!;
      const otherText = b.otherText ?? "";
      if (b.withdrawn || b.choices.length === 0) continue;
      if (b.choices.includes("other") ? !otherText.trim() : otherText !== "") continue;
      if (eligible.length > 0 && !eligible.includes(voter)) continue;
      if (policy === "strict" && (!b.wordingId || !acceptedWordings.has(b.wordingId))) {
        if (openForVoting) needsRevote.push(voter);
        continue;
      }
      if (b.choices.some(c => c !== "other" && !currentOptions.some(o => o.id === c))) continue;
      if (b.choices.includes("other") && !currentAllowOther) continue;
      if (currentMode !== "multiple" && b.choices.length > 1) continue;
      voters++;
      for (const c of b.choices) counts[c] = (counts[c] ?? 0) + 1;
      if (b.choices.includes("other")) countedOthers.push(otherText.trim().replace(/\s+/g, " "));
    }

    let winner: string | undefined;
    let tied: string[] | undefined;
    let otherConflict = false;
    if (held === 0 && currentMode === "single" && voters > 0 && voters >= quorum) {
      const order = [...currentOptions.map(o => o.id), ...(currentAllowOther ? ["other"] : [])];
      const top = Math.max(...order.map(id => counts[id] ?? 0));
      const leaders = order.filter(id => (counts[id] ?? 0) === top);
      const distinctOther = new Set(countedOthers);
      if (leaders.length === 1 && leaders[0] === "other") {
        if (distinctOther.size === 1) winner = "other";
        else otherConflict = true;
      } else if (leaders.length === 1) {
        winner = leaders[0];
      } else if (leaders.length > 1) {
        tied = leaders;
        if (leaders.includes("other") && distinctOther.size > 1) otherConflict = true;
      }
    }

    return { counts, voters, winner, tied, otherConflict, needsRevote };
  };

  if (conflicted || status === "draft") {
    const counts: Record<string, number> = Object.fromEntries(currentOptions.map(o => [o.id, 0]));
    if (currentAllowOther) counts.other = 0;
    const rawClose = Date.parse(decision.closesAt ?? "");
    const phase = status === "draft" ? "draft" : status === "closed" ? "closed" : Number.isFinite(rawClose) && nowMs >= rawClose ? "ended" : "open";
    return {
      phase,
      conflicted,
      counts,
      voters: 0,
      outcome: "",
      decidedBy: null,
      waiting: conflicted ? "conflict" : null,
      extensions: 0,
      deadline: Number.isFinite(rawClose) ? iso(rawClose) : "",
      needsRevote: [],
      proposalIds: [],
      appliedId: null,
      revisitStatus: "none",
    };
  }

  const startAt = Date.parse(decision.closesAt ?? "");
  let effDeadlineMs: number | null = Number.isFinite(startAt) ? startAt : null;
  let extensions = 0;
  const evalNow = status === "closed" && Number.isFinite(closedAtMs) ? closedAtMs : nowMs;
  if (effDeadlineMs !== null && allowExtensions) {
    const sinceMs = Math.max(Number.isFinite(openedAtMs) ? openedAtMs : -Infinity, Number.isFinite(tallyChangedMs) ? tallyChangedMs : -Infinity);
    const sinceIso = Number.isFinite(sinceMs) ? iso(sinceMs) : "";
    const matchingExt = (decision.extensions ?? [])
      .filter(e => (e.since || "") === sinceIso)
      .sort((a, b) => b.extensions - a.extensions || Date.parse(a.at) - Date.parse(b.at) || (a.id < b.id ? -1 : 1));
    let atMs = startAt;
    const persisted = matchingExt[0];
    if (persisted && persisted.extensions > 0 && startAt + graceMs <= evalNow && Number.isFinite(Date.parse(persisted.deadline))) {
      const capped = Math.min(persisted.extensions, maxExtensions);
      const floorAt = Math.max(startAt + capped * extensionMs, Date.parse(persisted.deadline));
      if (floorAt > atMs) {
        atMs = floorAt;
        extensions = capped;
      }
    }
    while (held === 0 && atMs + graceMs <= evalNow) {
      const v = tallyAt(atMs, false).voters;
      if (v > 0 && v >= quorum) break;
      if (extensions >= maxExtensions) break;
      atMs += extensionMs;
      extensions++;
    }
    effDeadlineMs = Number.isFinite(tallyChangedMs) && tallyChangedMs > atMs ? tallyChangedMs : atMs;
  }

  let cutoffMs = effDeadlineMs;
  if (status === "closed" && Number.isFinite(closedAtMs)) {
    cutoffMs = cutoffMs === null ? closedAtMs : Math.min(cutoffMs, closedAtMs);
  }
  const pastDeadline = effDeadlineMs !== null && nowMs >= effDeadlineMs;
  const inGrace = status !== "closed" && allowExtensions && graceMs > 0 && effDeadlineMs !== null && nowMs >= effDeadlineMs && nowMs < effDeadlineMs + graceMs;
  const t = tallyAt(cutoffMs, status !== "closed" && !pastDeadline && !decision.archived);

  let phase: CountedDecision["phase"] = "open";
  let outcome = "";
  let decidedBy: CountedDecision["decidedBy"] = null;
  let waiting: CountedDecision["waiting"] = null;
  let decidedSince = Math.max(Number.isFinite(openedAtMs) ? openedAtMs : -Infinity, Number.isFinite(wordingEpochAtMs) ? wordingEpochAtMs : -Infinity);

  if (status === "closed") {
    phase = "closed";
    outcome = closedOutcome;
    decidedBy = "owner";
    if (Number.isFinite(closedAtMs)) decidedSince = Math.max(decidedSince, closedAtMs);
  } else if (inGrace) {
    phase = "counting";
  } else if (pastDeadline && effDeadlineMs !== null) {
    phase = "ended";
    if (held > 0) waiting = "held";
    else if (t.voters === 0 || t.voters < quorum || t.otherConflict) waiting = "owner";
    else if (currentMode === "multiple") {
      decidedBy = "votes";
      decidedSince = Math.max(decidedSince, effDeadlineMs);
    } else if (t.winner) {
      outcome = t.winner;
      decidedBy = "votes";
      decidedSince = Math.max(decidedSince, effDeadlineMs);
    } else if (t.tied && t.tied.length > 1) {
      const tieBreaker = decision.decider || options.tieBreaker || decision.owner;
      const tbSince = Math.max(
        Number.isFinite(openedAtMs) ? openedAtMs : -Infinity,
        Number.isFinite(defChangedMs) ? defChangedMs : -Infinity,
        Number.isFinite(tallyChangedMs) ? tallyChangedMs : -Infinity,
      );
      const minTb = effDeadlineMs + (tiebreakAfterGrace ? graceMs : 0);
      const validTbs = (decision.tiebreaks ?? []).filter(
        tb => tb.by.person === tieBreaker && Date.parse(tb.at) > tbSince && Date.parse(tb.at) >= minTb && t.tied!.includes(tb.choice),
      );
      const humanTbs = validTbs.filter(tb => tb.by.agent === undefined).sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || (a.id < b.id ? -1 : 1));
      const winTb = humanTbs[humanTbs.length - 1];
      if (winTb && (!tiebreakAfterGrace || nowMs >= effDeadlineMs + graceMs)) {
        outcome = winTb.choice;
        decidedBy = "tiebreak";
        decidedSince = Math.max(decidedSince, Date.parse(winTb.at));
      } else {
        waiting = "tiebreak";
        const agentTbs = validTbs.filter(tb => tb.by.agent !== undefined).sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || (a.id < b.id ? -1 : 1));
        for (const a of agentTbs) proposals.push({ id: a.id, at: Date.parse(a.at) });
      }
    }
  }

  const hasDecision = Boolean(outcome) || (currentMode === "multiple" && (phase === "ended" || phase === "closed") && t.voters > 0 && t.voters >= quorum && held === 0);
  let appliedId: string | null = null;
  if (hasDecision) {
    const validApps = (decision.applications ?? []).filter(a => Date.parse(a.at) >= decidedSince);
    const humanApps = validApps.filter(a => a.by.agent === undefined).sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || (a.id < b.id ? -1 : 1));
    const winApp = humanApps[humanApps.length - 1];
    if (winApp) {
      appliedId = winApp.id;
      phase = "applied";
    } else {
      const agentApps = validApps.filter(a => a.by.agent !== undefined).sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || (a.id < b.id ? -1 : 1));
      for (const a of agentApps) proposals.push({ id: a.id, at: Date.parse(a.at) });
    }
  }

  const revStatus = computeRevisitStatus(!decision.archived);
  if (revStatus === "due" && waiting === null && (phase === "closed" || phase === "ended" || phase === "applied")) {
    waiting = "revisit";
  }

  return {
    phase,
    conflicted: false,
    counts: t.counts,
    voters: t.voters,
    outcome,
    decidedBy,
    waiting,
    extensions,
    deadline: effDeadlineMs !== null ? iso(effDeadlineMs) : "",
    needsRevote: t.needsRevote,
    proposalIds: proposals.map(p => p.id),
    appliedId,
    revisitStatus: revStatus,
  };
}

function generateCase(seed: number): { decision: DecisionInput; ballots: BallotEvent[]; options: CountOptions } {
  const rng = makeRng(seed);
  const solo = rng() < 0.2;
  const id = `d-${seed}`;
  const owner = "alice";
  const allPeople = ["alice", "bob", "carol", "dave", "eve"];
  const mode = rng() < 0.75 ? "single" : "multiple";
  const allowOther = rng() < 0.35;

  const opts1: DecisionOption[] = [
    { id: "a", label: "Option A", pros: ["Fast"], cons: ["Costly"] },
    { id: "b", label: "Option B", pros: ["Cheap"], cons: ["Slow"] },
  ];
  const opts2: DecisionOption[] = [
    { id: "a", label: "Option A revised", pros: ["Faster"], cons: ["Costlier"] },
    { id: "b", label: "Option B", pros: ["Cheap"], cons: ["Slow"] },
    ...(rng() < 0.5 ? [{ id: "c", label: "Option C" }] : []),
  ];

  const wordings: WordingRevision[] = [
    { id: "w1", at: iso(BASE), by: human(owner), kind: "initial", title: "Question 1", options: opts1, mode, allowOther },
  ];
  if (rng() < 0.6) {
    const isTypo = rng() < 0.5;
    wordings.push({
      id: "w2",
      at: iso(BASE + 2 * HOUR),
      by: rng() < 0.85 ? human(owner) : bot(owner),
      parents: ["w1"],
      kind: isTypo ? "typo" : "substantive",
      title: isTypo ? "Question 1." : "Question 2",
      options: isTypo ? opts1 : opts2,
      mode,
      allowOther,
    });
  }
  if (wordings.length === 2 && rng() < 0.3) {
    wordings.push({
      id: "w3",
      at: iso(BASE + 4 * HOUR),
      by: human(owner),
      parents: ["w2"],
      kind: "typo",
      title: wordings[1]!.title + "!",
      options: wordings[1]!.options,
      mode,
      allowOther,
    });
  }

  const hasDeadline = !solo && rng() < 0.75;
  const closesAt = hasDeadline ? iso(BASE + (6 + Math.floor(rng() * 12)) * HOUR) : "";
  const lifecycle: LifecycleEvent[] = [{ id: "l0", at: iso(BASE), by: human(owner), kind: "open" }];
  if (rng() < 0.35) {
    const isAgent = rng() < 0.4;
    const targetOpts = wordings[wordings.length - 1]!.options;
    const outcome = rng() < 0.8 ? targetOpts[Math.floor(rng() * targetOpts.length)]!.id : "";
    lifecycle.push({
      id: "l1",
      at: iso(BASE + (5 + Math.floor(rng() * 20)) * HOUR),
      by: isAgent ? bot(owner) : human(owner),
      parents: ["l0"],
      kind: "close",
      outcome,
    });
    if (!isAgent && rng() < 0.3) {
      lifecycle.push({
        id: "l2",
        at: iso(BASE + 30 * HOUR),
        by: human(owner),
        parents: ["l1"],
        kind: "reopen",
      });
    }
  }

  const ballots: BallotEvent[] = [];
  if (!solo) {
    const activeWordingIds = wordings.map(w => w.id);
    for (const person of allPeople) {
      if (rng() < 0.25) continue;
      const count = 1 + Math.floor(rng() * 3);
      const ids: string[] = [];
      for (let k = 0; k < count; k++) {
        const wId = activeWordingIds[Math.floor(rng() * activeWordingIds.length)]!;
        const w = wordings.find(x => x.id === wId)!;
        const optIds = w.options.map(o => o.id);
        const pickOther = w.allowOther && rng() < 0.25;
        const withdrawn = rng() < 0.15;
        const choices = withdrawn
          ? []
          : pickOther
            ? ["other"]
            : w.mode === "multiple" && rng() < 0.4
              ? optIds.slice(0, 2)
              : [optIds[Math.floor(rng() * optIds.length)]!];
        const otherText = !withdrawn && pickOther ? (rng() < 0.5 ? "Custom  X" : "Custom Y") : "";
        const parents = k === 0 ? [] : rng() < 0.7 ? [ids[k - 1]!] : [];
        const bId = `b-${person}-${k}`;
        ids.push(bId);
        ballots.push({
          id: bId,
          decisionId: id,
          voter: person,
          at: iso(BASE + Math.floor(rng() * 40) * HOUR),
          by: rng() < 0.9 ? human(person) : bot(person),
          parents,
          wordingId: wId,
          choices,
          otherText,
          withdrawn,
        });
      }
    }
  }

  const tiebreaks: TiebreakAct[] = [];
  if (!solo && rng() < 0.4) {
    tiebreaks.push({
      id: "tb1",
      at: iso(BASE + (20 + Math.floor(rng() * 40)) * HOUR),
      by: rng() < 0.6 ? human(owner) : bot(owner),
      choice: rng() < 0.5 ? "a" : "b",
    });
  }

  const extensions: ExtensionAct[] = [];
  if (hasDeadline && rng() < 0.25) {
    const startMs = Date.parse(closesAt);
    extensions.push({
      id: "ext1",
      at: iso(startMs + 4 * HOUR),
      by: human("bob"),
      extensions: 1,
      deadline: iso(startMs + 3 * DAY_MS),
      reason: "quorum",
      since: iso(BASE),
    });
  }

  const applications: ApplyAct[] = [];
  if (rng() < 0.35) {
    applications.push({
      id: "ap1",
      at: iso(BASE + (45 + Math.floor(rng() * 20)) * HOUR),
      by: rng() < 0.6 ? human(owner) : bot(owner),
    });
  }

  const hasRevisit = rng() < 0.4;
  const revisitAt = hasRevisit ? (rng() < 0.5 ? "2026-12-05" : iso(BASE + 80 * HOUR)) : "";
  const revisits: RevisitAct[] = [];
  if (hasRevisit && rng() < 0.3) {
    revisits.push({
      id: "rv1",
      at: iso(BASE + 120 * HOUR),
      by: rng() < 0.8 ? human(owner) : bot(owner),
    });
  }

  const eligible = !solo && rng() < 0.4 ? ["alice", "bob", "carol", "dave"] : [];
  const quorum = solo ? 0 : Math.floor(rng() * 3);
  const nowMs = BASE + Math.floor(rng() * 14 * DAY_MS);

  const decision: DecisionInput = {
    id,
    workspace: solo ? "solo" : "team",
    owner,
    status: rng() < 0.08 ? "draft" : "open",
    title: wordings[wordings.length - 1]!.title,
    options: wordings[wordings.length - 1]!.options,
    mode,
    allowOther,
    eligible,
    quorum,
    closesAt,
    revisitAt,
    wordings,
    lifecycle,
    tiebreaks,
    extensions,
    applications,
    revisits,
  };

  const options: CountOptions = {
    now: nowMs,
    tieBreaker: rng() < 0.3 ? "dave" : "",
    heldBallots: !solo && rng() < 0.1 ? 1 : 0,
    allowExtensions: rng() < 0.85,
    revisitLeadMs: rng() < 0.4 ? 2 * DAY_MS : 0,
  };

  return { decision, ballots, options };
}

function projectForCompare(s: CountedDecision) {
  return {
    phase: s.phase,
    conflicted: s.conflicted,
    counts: s.tally.counts,
    voters: s.tally.voters,
    outcome: s.outcome,
    decidedBy: s.decidedBy,
    waiting: s.waiting,
    extensions: s.extensions,
    deadline: s.deadline,
    needsRevote: s.needsRevote,
    proposalIds: s.proposals.map(p => p.id),
    appliedId: s.applied?.id ?? null,
    revisitStatus: s.revisit.status,
  };
}

describe("randomized reference oracle, order independence, and nextChangeAt invariants", () => {
  it("matches the slow reference oracle across 300 random histories and any arrival order", () => {
    for (let seed = 1; seed <= 300; seed++) {
      const { decision, ballots, options } = generateCase(seed);
      const expected = slowReferenceCount(decision, ballots, options);
      const actual = countDecision(decision, ballots, options);
      assert.deepEqual(projectForCompare(actual), expected, `seed ${seed} mismatch against reference oracle`);

      const rng = makeRng(seed * 7919 + 17);
      for (let trial = 0; trial < 3; trial++) {
        const shuffledDecision: DecisionInput = {
          ...decision,
          wordings: shuffle(decision.wordings ?? [], rng),
          lifecycle: shuffle(decision.lifecycle ?? [], rng),
          tiebreaks: shuffle(decision.tiebreaks ?? [], rng),
          extensions: shuffle(decision.extensions ?? [], rng),
          applications: shuffle(decision.applications ?? [], rng),
          revisits: shuffle(decision.revisits ?? [], rng),
        };
        const shuffledBallots = shuffle(ballots, rng);
        const permuted = countDecision(shuffledDecision, shuffledBallots, options);
        assert.deepEqual(permuted, actual, `seed ${seed} trial ${trial} depended on arrival order`);
      }
    }
  });

  it("satisfies exact nextChangeAt invariants across 250 random histories from start to steady state", () => {
    for (let seed = 1001; seed <= 1250; seed++) {
      const { decision, ballots, options } = generateCase(seed);
      let cursor = BASE - HOUR;
      let steps = 0;

      while (steps < 25) {
        const cur = countDecision(decision, ballots, { ...options, now: cursor });
        const next = cur.nextChangeAt;
        if (next === null) {
          const farFuture = countDecision(decision, ballots, { ...options, now: cursor + 365 * DAY_MS });
          assert.deepEqual(farFuture, cur, `seed ${seed}: state changed after nextChangeAt=null`);
          break;
        }
        assert.ok(next > cursor, `seed ${seed}: nextChangeAt must be strictly greater than now`);
        const justBefore = countDecision(decision, ballots, { ...options, now: next - 1 });
        assert.deepEqual(justBefore, cur, `seed ${seed}: state changed before nextChangeAt (${next})`);

        if (next - cursor > 2) {
          const mid = cursor + Math.floor((next - cursor) / 2);
          const atMid = countDecision(decision, ballots, { ...options, now: mid });
          assert.deepEqual(atMid, cur, `seed ${seed}: state changed at midpoint before nextChangeAt`);
        }

        const atNext = countDecision(decision, ballots, { ...options, now: next });
        assert.notDeepEqual(atNext, cur, `seed ${seed}: state did NOT change at nextChangeAt (${next}, reason=${cur.nextChangeReason})`);

        cursor = next;
        steps++;
      }
      assert.ok(steps < 25, `seed ${seed}: too many transitions`);
    }
  });
});
