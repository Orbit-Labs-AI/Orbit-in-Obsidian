import { countDecision } from "./count.ts";
import { compareMoments, formatMoment, laterMoment, parseMoment, wakeDelay } from "./time.ts";
import {
  DEFAULT_WAKE_CAP_MS,
  LEGACY_DECISION_FORMAT,
  VOTE_GRACE_MS,
  type BallotEvent,
  type CountedDecision,
  type DecisionInput,
  type DecisionOption,
  type ExtensionAct,
  type LifecycleEvent,
  type TiebreakAct,
  type VoteMode,
} from "./types.ts";

export const HELD_VOTE_TEXT = "One vote cannot be read on this device; the result waits for it.";
export const TIEBREAK_IGNORED = "A tie-break record from someone other than the tie-breaker was ignored.";
export const LEGACY_DEFINITION = Object.freeze(["title", "options", "mode", "allowOther", "eligible", "quorum", "closesAt"] as const);
export const LEGACY_RECHECK_FIELDS = Object.freeze(["title", "options", "mode", "allowOther"] as const);
export const LEGACY_TALLY_FIELDS = Object.freeze(["options", "mode", "allowOther", "eligible", "quorum", "closesAt"] as const);

const VALID_LOGIN = /^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/;

export interface LegacyEvent {
  readonly id: string;
  readonly at: string;
  readonly actor?: string | undefined;
  readonly parents?: readonly string[] | undefined;
  readonly patch?: Readonly<Record<string, unknown>> | undefined;
}

export interface LegacyTiebreak {
  readonly choice: string;
  readonly actor: string;
  readonly at: string;
  readonly flag: string;
}

export interface LegacyExtension {
  readonly extensions: number;
  readonly deadline: string;
  readonly reason: "" | "empty" | "quorum";
  readonly since: string;
  readonly at?: string | undefined;
  readonly actor?: string | undefined;
  readonly flag?: string | undefined;
}

export interface LegacyDecisionValues {
  readonly owner: string;
  readonly title: string;
  readonly options: readonly DecisionOption[];
  readonly mode: VoteMode;
  readonly allowOther: boolean;
  readonly eligible: readonly string[];
  readonly quorum: number;
  readonly closesAt: string;
  readonly status: "draft" | "open" | "closed";
  readonly outcome?: string | undefined;
  readonly rationale?: string | undefined;
}

export interface LegacyDecisionRecord {
  readonly id: string;
  readonly kind?: string | undefined;
  readonly heads?: readonly string[] | undefined;
  readonly conflicts?: Readonly<Record<string, unknown>> | undefined;
  readonly history?: readonly LegacyEvent[] | undefined;
  readonly values: LegacyDecisionValues;
  readonly tiebreak?: LegacyTiebreak | null | undefined;
  readonly extension?: LegacyExtension | null | undefined;
}

export interface LegacyBallotValues {
  readonly decisionId: string;
  readonly owner: string;
  readonly choices: readonly string[];
  readonly otherText: string;
  readonly withdrawn: boolean;
}

export interface LegacyBallotRecord {
  readonly id: string;
  readonly kind?: string | undefined;
  readonly heads?: readonly string[] | undefined;
  readonly conflicts?: Readonly<Record<string, unknown>> | undefined;
  readonly history?: readonly LegacyEvent[] | undefined;
  readonly values: LegacyBallotValues;
}

export interface LegacyFlag {
  readonly id: string;
  readonly flag: string;
  readonly actor: string;
  readonly at: string;
  readonly choice?: string | undefined;
  readonly extensions?: number | undefined;
  readonly deadline?: string | undefined;
  readonly reason?: "" | "empty" | "quorum" | undefined;
  readonly since?: string | undefined;
}

export interface LegacyTeamSettings {
  readonly decisionFormat?: number | undefined;
  readonly tieBreaker?: string | undefined;
}

export interface LegacyDecisionState {
  readonly phase: "draft" | "voting" | "ended" | "closed";
  readonly deadline: string;
  readonly extensions: number;
  readonly unanswered: "" | "empty" | "quorum";
  readonly tally: {
    readonly counts: Readonly<Record<string, number>>;
    readonly voters: number;
    readonly quorumMet: boolean;
    readonly ballots: readonly {
      readonly actor: string;
      readonly choices: readonly string[];
      readonly otherText: string;
      readonly at: string;
      readonly preEdit: boolean;
      readonly late?: {
        readonly choices: readonly string[];
        readonly otherText: string;
        readonly withdrawn: boolean;
        readonly at: string;
      } | undefined;
    }[];
    readonly excluded: number;
    readonly closed: boolean;
    readonly void: readonly {
      readonly actor: string;
      readonly choices: readonly string[];
      readonly otherText: string;
      readonly at: string;
      readonly reason: string;
      readonly late?: {
        readonly choices: readonly string[];
        readonly otherText: string;
        readonly withdrawn: boolean;
        readonly at: string;
      } | undefined;
    }[];
    readonly editedAt: string;
    readonly held?: number | undefined;
    readonly result: CountedDecision["result"];
  };
  readonly result: CountedDecision["result"];
  readonly outcome: string;
  readonly decidedBy: "" | "votes" | "tiebreak" | "owner";
  readonly waiting: "" | "owner" | "tiebreak" | "held";
  readonly counting: boolean;
  readonly conflicted: boolean;
}

function stableJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map(stableJson).join(",") + "]";
  const keys = Object.keys(value as Record<string, unknown>).sort();
  return "{" + keys.map(k => JSON.stringify(k) + ":" + stableJson((value as Record<string, unknown>)[k])).join(",") + "}";
}

function causalOrderLegacy(events: readonly LegacyEvent[]): LegacyEvent[] {
  const index = new Map<string, LegacyEvent>();
  for (let i = 0; i < events.length; i++) index.set(events[i]!.id, events[i]!);
  const done = new Set<string>();
  const order: LegacyEvent[] = [];
  for (let i = 0; i < events.length; i++) {
    const start = events[i]!;
    if (done.has(start.id)) continue;
    done.add(start.id);
    const stack: { event: LegacyEvent; next: number }[] = [{ event: start, next: 0 }];
    while (stack.length > 0) {
      const top = stack[stack.length - 1]!;
      const parents = top.event.parents ?? [];
      if (top.next < parents.length) {
        const p = index.get(parents[top.next++]!);
        if (p && !done.has(p.id)) {
          done.add(p.id);
          stack.push({ event: p, next: 0 });
        }
      } else {
        order.push(top.event);
        stack.pop();
      }
    }
  }
  return order;
}

export function legacyDefinitionChangedAt(
  record: Pick<LegacyDecisionRecord, "history"> | null | undefined,
  fields: readonly string[] = LEGACY_RECHECK_FIELDS,
): string {
  const events = record?.history ?? [];
  if (events.length < 2) return "";
  const states = new Map<string, Record<string, string | symbol | undefined>>();
  const CONFLICT = Symbol("conflict");
  let latestMs = NaN;
  let latestIso = "";
  for (const ev of causalOrderLegacy(events)) {
    const parents = (ev.parents ?? []).map(id => states.get(id)).filter((p): p is Record<string, string | symbol | undefined> => Boolean(p));
    const state: Record<string, string | symbol | undefined> = {};
    let changed = false;
    const patch = ev.patch ?? {};
    for (let i = 0; i < fields.length; i++) {
      const f = fields[i]!;
      const before =
        parents.length === 0
          ? undefined
          : parents.every(p => p[f] === parents[0]![f])
            ? parents[0]![f]
            : CONFLICT;
      const hasPatch = Object.prototype.hasOwnProperty.call(patch, f);
      state[f] = hasPatch ? stableJson(patch[f]) : before;
      if (parents.length > 0 && hasPatch && state[f] !== before) changed = true;
    }
    states.set(ev.id, state);
    if (changed) {
      const evMs = parseMoment(ev.at);
      if (!latestIso || compareMoments(evMs, latestMs) > 0) {
        latestMs = evMs;
        latestIso = ev.at;
      }
    }
  }
  return latestIso;
}

export function legacyOpenedAt(record: Pick<LegacyDecisionRecord, "history">): string {
  let latestMs = NaN;
  let latestIso = "";
  const events = record.history ?? [];
  for (let i = 0; i < events.length; i++) {
    const ev = events[i]!;
    if (ev.patch?.status === "open") {
      const ms = parseMoment(ev.at);
      if (!latestIso || compareMoments(ms, latestMs) > 0) {
        latestMs = ms;
        latestIso = ev.at;
      }
    }
  }
  return latestIso;
}

export function legacyExtensionSince(record: Pick<LegacyDecisionRecord, "history">): string {
  const a = legacyOpenedAt(record);
  const b = legacyDefinitionChangedAt(record, LEGACY_TALLY_FIELDS);
  if (!a) return b;
  if (!b) return a;
  return compareMoments(parseMoment(a), parseMoment(b)) >= 0 ? a : b;
}

export function legacyTiebreakSince(record: Pick<LegacyDecisionRecord, "history">): string {
  const a = legacyOpenedAt(record);
  const b = legacyDefinitionChangedAt(record, LEGACY_DEFINITION);
  if (!a) return b;
  if (!b) return a;
  return compareMoments(parseMoment(a), parseMoment(b)) >= 0 ? a : b;
}

export function heldBallotsOf(
  held: { readonly records?: readonly { readonly kind?: string; readonly id?: string }[] } | null | undefined,
  decisionId: string,
  actor = "",
): number {
  const list = Array.isArray(held?.records) ? held.records : [];
  let count = 0;
  for (let i = 0; i < list.length; i++) {
    const e = list[i]!;
    if (e.kind === "decision" && e.id === decisionId) {
      count++;
    } else if (
      e.kind === "ballot" &&
      (actor ? e.id === `${decisionId}--${actor}` : String(e.id ?? "").startsWith(`${decisionId}--`))
    ) {
      count++;
    }
  }
  return count;
}

export function fromLegacyDecision(record: LegacyDecisionRecord): DecisionInput {
  const v = record.values;
  const conflictKeys = record.conflicts ? Object.keys(record.conflicts) : [];
  const events = record.history ?? [];
  const lifecycle: LifecycleEvent[] = [];

  for (let i = 0; i < events.length; i++) {
    const ev = events[i]!;
    const patch = ev.patch ?? {};
    const hasStatus = Object.prototype.hasOwnProperty.call(patch, "status");
    const kind: LifecycleEvent["kind"] =
      hasStatus && patch.status === "closed"
        ? "close"
        : hasStatus && patch.status === "open"
          ? "open"
          : "edit";
    const outcome = typeof patch.outcome === "string" ? patch.outcome : undefined;
    lifecycle.push({
      id: ev.id,
      at: ev.at,
      by: { person: ev.actor || v.owner },
      parents: ev.parents ?? [],
      kind,
      ...(outcome !== undefined ? { outcome } : {}),
    });
  }

  const recheckAt = legacyDefinitionChangedAt(record, LEGACY_RECHECK_FIELDS);
  const tallyAt = legacyDefinitionChangedAt(record, LEGACY_TALLY_FIELDS);
  const openedAt = legacyOpenedAt(record);

  const tiebreaks: TiebreakAct[] = record.tiebreak
    ? [
        {
          id: record.tiebreak.flag,
          at: record.tiebreak.at,
          by: { person: record.tiebreak.actor },
          choice: record.tiebreak.choice,
        },
      ]
    : [];

  const extensions: ExtensionAct[] =
    record.extension && record.extension.extensions > 0
      ? [
          {
            id: record.extension.flag ?? "ext",
            at: record.extension.at ?? record.extension.deadline,
            by: { person: record.extension.actor ?? v.owner },
            extensions: record.extension.extensions,
            deadline: record.extension.deadline,
            reason: record.extension.reason || "empty",
            since: record.extension.since,
          },
        ]
      : [];

  return {
    id: record.id,
    workspace: "team",
    owner: v.owner,
    status: v.status,
    conflicted: conflictKeys.length > 0,
    ...(conflictKeys.length > 0 ? { conflictFields: conflictKeys } : {}),
    title: v.title,
    options: v.options,
    mode: v.mode,
    allowOther: v.allowOther,
    eligible: v.eligible,
    quorum: v.quorum,
    closesAt: v.closesAt,
    outcome: v.outcome ?? "",
    ...(v.rationale !== undefined ? { rationale: v.rationale } : {}),
    wordingPolicy: "legacy-recheck",
    openedAt,
    tallyChangedAt: tallyAt,
    definitionChangedAt: recheckAt,
    ...(lifecycle.length > 0 && conflictKeys.length === 0 && v.status !== "draft" ? { lifecycle } : {}),
    ...(tiebreaks.length > 0 ? { tiebreaks } : {}),
    ...(extensions.length > 0 ? { extensions } : {}),
  };
}

function isLegacyBallotRecordValid(decisionId: string, ballot: LegacyBallotRecord): boolean {
  const v = ballot?.values;
  if (!v || typeof v !== "object") return false;
  if (typeof v.owner !== "string" || !VALID_LOGIN.test(v.owner)) return false;
  if (ballot.id !== `${decisionId}--${v.owner}`) return false;
  if (v.decisionId !== decisionId) return false;
  return true;
}

function latestLegacyAt(history: readonly LegacyEvent[] | undefined): string {
  let latestIso = "";
  let latestMs = NaN;
  if (!Array.isArray(history)) return "";
  for (let i = 0; i < history.length; i++) {
    const at = history[i]!.at;
    const ms = parseMoment(at);
    if (!latestIso || compareMoments(ms, latestMs) > 0) {
      latestIso = at;
      latestMs = ms;
    }
  }
  return latestIso;
}

export function fromLegacyBallots(decisionId: string, ballots: readonly LegacyBallotRecord[]): BallotEvent[] {
  const out: BallotEvent[] = [];
  for (let i = 0; i < ballots.length; i++) {
    const b = ballots[i];
    if (!b || !b.values) continue;
    const v = b.values;
    if (v.decisionId !== decisionId && !String(b.id ?? "").startsWith(`${decisionId}--`) ) continue;
    if (!isLegacyBallotRecordValid(decisionId, b)) continue;

    const history = b.history ?? [];
    const hasPatches = history.length > 0 && history.some(ev => ev.patch !== undefined);

    if (!hasPatches) {
      const hasConflicts = Boolean(b.conflicts && Object.keys(b.conflicts).length > 0);
      if (hasConflicts) {
        out.push(
          {
            id: `${b.id}-c1`,
            decisionId,
            voter: v.owner,
            at: latestLegacyAt(history),
            by: { person: v.owner },
            parents: [],
            choices: v.choices ?? [],
            otherText: v.otherText ?? "",
            withdrawn: v.withdrawn === true,
          },
          {
            id: `${b.id}-c2`,
            decisionId,
            voter: v.owner,
            at: latestLegacyAt(history),
            by: { person: v.owner },
            parents: [],
            choices: [],
            otherText: "",
            withdrawn: true,
          },
        );
      } else {
        out.push({
          id: history[0]?.id ?? `${b.id}-snap`,
          decisionId,
          voter: v.owner,
          at: latestLegacyAt(history),
          by: { person: v.owner },
          parents: [],
          choices: Array.isArray(v.choices) ? v.choices : [],
          otherText: typeof v.otherText === "string" ? v.otherText : "",
          withdrawn: v.withdrawn === true,
        });
      }
      continue;
    }

    const ordered = causalOrderLegacy(history);
    const resolved = new Map<string, { choices: readonly string[]; otherText: string; withdrawn: boolean }>();
    for (let j = 0; j < ordered.length; j++) {
      const ev = ordered[j]!;
      const patch = ev.patch ?? {};
      const parentId = ev.parents?.[0];
      const base = parentId ? resolved.get(parentId) : undefined;
      const choices = Array.isArray(patch.choices) ? (patch.choices as string[]) : (base?.choices ?? []);
      const otherText = typeof patch.otherText === "string" ? patch.otherText : (base?.otherText ?? "");
      const withdrawn = typeof patch.withdrawn === "boolean" ? patch.withdrawn : (base?.withdrawn ?? false);
      resolved.set(ev.id, { choices, otherText, withdrawn });
      out.push({
        id: ev.id,
        decisionId,
        voter: v.owner,
        at: ev.at,
        by: { person: ev.actor || v.owner },
        parents: ev.parents ?? [],
        choices,
        otherText,
        withdrawn,
      });
    }
  }
  return out;
}

export function legacyDecisionState(
  record: LegacyDecisionRecord,
  ballots: readonly LegacyBallotRecord[] = [],
  options: {
    readonly team?: LegacyTeamSettings | null | undefined;
    readonly now?: number | Date | string | undefined;
    readonly heldBallots?: ((id: string) => number) | null | undefined;
  } = {},
): LegacyDecisionState {
  const format = options.team?.decisionFormat === LEGACY_DECISION_FORMAT ? LEGACY_DECISION_FORMAT : 1;
  const tieBreaker =
    typeof options.team?.tieBreaker === "string" && VALID_LOGIN.test(options.team.tieBreaker)
      ? options.team.tieBreaker
      : "";
  let held = 0;
  try {
    held = Math.max(0, Number(options.heldBallots?.(record.id)) || 0);
  } catch {
    held = 0;
  }

  const input = fromLegacyDecision(record);
  const convertedBallots = fromLegacyBallots(record.id, ballots);
  const counted = countDecision(input, convertedBallots, {
    now: options.now ?? Date.now(),
    tieBreaker,
    heldBallots: held,
    allowExtensions: format >= LEGACY_DECISION_FORMAT,
    graceMs: VOTE_GRACE_MS,
    tiebreakAfterGrace: false,
  });

  const phase: LegacyDecisionState["phase"] =
    counted.phase === "draft"
      ? "draft"
      : counted.phase === "closed"
        ? "closed"
        : counted.phase === "ended"
          ? "ended"
          : "voting";

  const waiting: LegacyDecisionState["waiting"] =
    counted.waiting === "conflict"
      ? "owner"
      : counted.waiting === "held" || counted.waiting === "tiebreak" || counted.waiting === "owner"
        ? counted.waiting
        : "";

  const decidedBy: LegacyDecisionState["decidedBy"] =
    counted.decidedBy === "votes" || counted.decidedBy === "tiebreak" || counted.decidedBy === "owner"
      ? counted.decidedBy
      : "";

  const mappedBallots = counted.tally.ballots.map(b => ({
    actor: b.voter,
    choices: b.choices,
    otherText: b.otherText,
    at: b.at,
    preEdit: b.preEdit,
    ...(b.late
      ? {
          late: {
            choices: b.late.choices,
            otherText: b.late.otherText,
            withdrawn: b.late.withdrawn,
            at: b.late.at,
          },
        }
      : {}),
  }));

  const mappedVoid = counted.tally.void
    .filter(v => v.reason !== "conflict")
    .map(v => ({
      actor: v.voter,
      choices: v.choices,
      otherText: v.otherText,
      at: v.at,
      reason: v.reason,
      ...(v.late
        ? {
            late: {
              choices: v.late.choices,
              otherText: v.late.otherText,
              withdrawn: v.late.withdrawn,
              at: v.late.at,
            },
          }
        : {}),
    }));

  const editedAt = counted.conflicted ? "" : legacyDefinitionChangedAt(record, LEGACY_RECHECK_FIELDS);

  return {
    phase,
    deadline: counted.deadline,
    extensions: counted.extensions,
    unanswered: counted.unanswered,
    tally: {
      counts: counted.conflicted ? {} : counted.tally.counts,
      voters: counted.tally.voters,
      quorumMet: counted.tally.quorumMet,
      ballots: mappedBallots,
      excluded: counted.tally.excluded,
      closed: counted.tally.closed,
      void: mappedVoid,
      editedAt,
      ...(held > 0 ? { held } : {}),
      result: counted.result,
    },
    result: counted.result,
    outcome: counted.outcome,
    decidedBy,
    waiting,
    counting: counted.counting,
    conflicted: counted.conflicted,
  };
}

export function legacyTiebreakOf(
  record: LegacyDecisionRecord,
  flags: readonly LegacyFlag[],
  team: LegacyTeamSettings | null | undefined,
  notes: { path: string; message: string }[],
  ballots: readonly LegacyBallotRecord[] = [],
): LegacyTiebreak | null {
  if (record.kind && record.kind !== "decision") return null;
  const breaker =
    typeof team?.tieBreaker === "string" && VALID_LOGIN.test(team.tieBreaker)
      ? team.tieBreaker
      : record.values.owner;
  const since = legacyTiebreakSince(record);
  const sinceMs = parseMoment(since);
  let found: LegacyTiebreak | null = null;

  for (let i = 0; i < flags.length; i++) {
    const f = flags[i]!;
    if (f.flag !== "tiebreak") continue;
    const fMs = parseMoment(f.at);
    if (since && compareMoments(fMs, sinceMs) <= 0) continue;
    if (f.actor !== breaker) {
      if (record.values.status === "open") {
        notes.push({ path: `flags/${f.id}.json`, message: TIEBREAK_IGNORED });
      }
      continue;
    }
    const atState = legacyDecisionState({ ...record, tiebreak: null }, ballots, { team, now: fMs });
    const tied = !atState.result.other ? (atState.result.tied ?? []) : [];
    const deadlineMs = parseMoment(atState.deadline);
    if (f.choice && Number.isFinite(deadlineMs) && fMs >= deadlineMs && tied.includes(f.choice)) {
      found = { choice: f.choice, actor: f.actor, at: f.at, flag: f.id };
    }
  }
  return found;
}

export function legacyExtensionOf(
  record: LegacyDecisionRecord | null | undefined,
  flags: readonly LegacyFlag[] = [],
): LegacyExtension | null {
  if (!record || (record.kind && record.kind !== "decision") || !record.values?.closesAt) return null;
  const since = legacyExtensionSince(record);
  let best: LegacyExtension | null = null;
  let bestMs = NaN;
  for (let i = 0; i < flags.length; i++) {
    const f = flags[i]!;
    if (f.flag !== "extension" || (f.since || "") !== since) continue;
    const ext = f.extensions ?? 0;
    const fMs = parseMoment(f.at);
    if (!best || ext > best.extensions || (ext === best.extensions && compareMoments(fMs, bestMs) < 0)) {
      best = {
        extensions: ext,
        deadline: f.deadline ?? "",
        reason: f.reason ?? "",
        since,
        at: f.at,
        actor: f.actor,
        flag: f.id,
      };
      bestMs = fMs;
    }
  }
  return best;
}

export function legacyVoteWakeAt(state: Pick<LegacyDecisionState, "phase" | "deadline" | "counting"> | null | undefined): number {
  if (state?.phase !== "voting" && state?.phase !== "ended") return Infinity;
  const deadline = parseMoment(state.deadline);
  return Number.isFinite(deadline) ? deadline + (state.counting || state.phase === "ended" ? VOTE_GRACE_MS : 0) : Infinity;
}

export function legacyVoteWakeDelay(
  state: Pick<LegacyDecisionState, "phase" | "deadline" | "counting"> | null | undefined,
  now: number | Date | string = Date.now(),
): number | null {
  const at = legacyVoteWakeAt(state);
  if (!Number.isFinite(at)) return null;
  return wakeDelay(at, now, DEFAULT_WAKE_CAP_MS);
}

export { laterMoment };
