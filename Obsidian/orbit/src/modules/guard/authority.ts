import { Refusal, type Key, type May, type Words } from "../../kernel/index.ts";
import {
  handOverMaintainers, maintainerRoster,
  type GitMaintainerSnapshot, type MaintainerRoster,
} from "../../contracts/guard-team.ts";
import { samePeople } from "./replay.ts";

export const TEAM_ROSTER_KEY = "roster:team" as Key<"roster">;

const MAX_MAINTAINERS = 100;
const CONTROL_RE = /[\u0000-\u001f\u007f]/;

export function normalizePerson(value: string): string {
  return value.trim();
}

export function normalizeLogin(value: string): string {
  return value.trim().toLowerCase();
}

export function isValidPersonId(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  return trimmed.length > 0 && trimmed.length <= 120 && !CONTROL_RE.test(trimmed);
}

const uniqueSorted = (values: readonly string[]): readonly string[] =>
  Object.freeze([...new Set(values.map(normalizePerson).filter(isValidPersonId))].sort());

export interface RosterTerm {
  readonly id: string;
  readonly at: string;
  readonly atMs: number;
  readonly before: readonly string[];
  readonly after: readonly string[];
}

export interface ResolvedRoster {
  readonly needsAppointment?: boolean;
  readonly administrator: string | null;
  readonly verified: boolean | null;
  readonly maintainers: readonly string[];
  readonly logins: Readonly<Record<string, string>>;
  readonly terms: readonly RosterTerm[];
  readonly disputed: ReadonlySet<string>;
  readonly diverged: boolean;
  readonly genesis: string | null;
  readonly source: "store" | "git" | "old" | null;
  readonly reason?: Words;
}

export interface HandoverInput {
  readonly successor?: string | undefined;
  readonly add?: readonly string[] | undefined;
  readonly remove?: readonly string[] | undefined;
  readonly confirmDiverged?: boolean | undefined;
}

export interface HandoverPlan {
  readonly administrator: string;
  readonly members: readonly string[];
  readonly written: readonly string[];
  readonly diverged: false;
}

const parseWrittenList = (value: unknown): readonly string[] =>
  Array.isArray(value) ? uniqueSorted(value.filter((x): x is string => typeof x === "string")) : [];

function parseTermEntry(id: string, value: unknown): RosterTerm | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  if (typeof raw.at !== "string") return null;
  const atMs = Date.parse(raw.at);
  if (!Number.isFinite(atMs)) return null;
  const before = parseWrittenList(raw.before);
  const after = parseWrittenList(raw.after);
  if (!before.length && !after.length) return null;
  return { id, at: raw.at, atMs, before, after };
}

function extractTerms(record: MaintainerRoster): readonly RosterTerm[] {
  const out: RosterTerm[] = [];
  const seen = new Set<string>();
  const push = (id: string, value: unknown): void => {
    const parsed = parseTermEntry(id, value);
    if (!parsed) return;
    const dedup = `${parsed.atMs}|${parsed.before.join(",")}=>${parsed.after.join(",")}`;
    if (seen.has(dedup)) return;
    seen.add(dedup);
    out.push(parsed);
  };
  for (const [id, entry] of Object.entries(record.terms ?? {})) push(id, entry);
  for (const open of record.$.open) {
    if (open.is === "other-value" && open.field.startsWith("terms/")) {
      push(open.field.slice("terms/".length), open.value);
    }
  }
  out.sort((a, b) => (a.atMs - b.atMs) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return Object.freeze(out);
}

function computeDisputed(sides: readonly (readonly string[])[]): ReadonlySet<string> {
  if (sides.length < 2) return new Set();
  const all = new Set(sides.flat());
  const disputed = new Set<string>();
  for (const person of all) {
    if (!sides.every(side => side.includes(person))) disputed.add(person);
  }
  return disputed;
}

/**
 * Resolves effective team maintainers synchronously from the persisted Orbit store record and optional
 * verified Git snapshot.
 *
 * Fail-closed rules:
 * - Missing, incomplete, unreadable or empty unrecoverable roster -> verified: null (never counts as yes).
 * - Concurrent mutual removals in Orbit CRDT store (where members becomes [] while concurrent written
 *   snapshots hold each side remaining maintainers) union all non-empty written sides and flag diverged: true,
 *   so the list is never empty even on a cold device after restart.
 */
export function resolveRoster(
  record: MaintainerRoster | undefined,
  gitSnapshot?: GitMaintainerSnapshot | null,
): ResolvedRoster {
  if (record) {
    const fatalOpen = record.$.open.some(
      item => item.is === "incomplete" || item.is === "unreadable" || item.is === "too-many",
    );
    if (fatalOpen) {
      return {
        verified: null,
        administrator: null,
        maintainers: [],
        logins: {},
        terms: [],
        disputed: new Set(),
        diverged: false,
        genesis: record.genesis ?? null,
        source: null,
        reason: {
          zh: "维护者名单尚未同步完整或存在无法读取的字段，暂按未验证处理。",
          en: "The maintainer list is incomplete or unreadable; treating this device as unverified.",
        },
      };
    }

    const logins: Record<string, string> = {};
    for (const [rawLogin, rawPerson] of Object.entries(record.logins ?? {})) {
      const login = normalizeLogin(rawLogin);
      const person = normalizePerson(rawPerson);
      if (login && isValidPersonId(person)) logins[login] = person;
    }

    const terms = extractTerms(record);
    const members = uniqueSorted(record.members ?? []);
    const writtenHead = parseWrittenList(record.written);
    const writtenConflicts = record.$.open
      .filter((item): item is Extract<typeof item, { is: "other-value" }> =>
        item.is === "other-value" && item.field === "written")
      .map(item => parseWrittenList(item.value))
      .filter(side => side.length > 0);
    const memberConflicts = record.$.open.some(
      item => item.is === "other-value" && (item.field === "members" || item.field.startsWith("members/")),
    );

    const writtenSides = [writtenHead, ...writtenConflicts].filter(side => side.length > 0);
    let effective = members;
    let diverged = false;

    if (effective.length === 0) {
      if (writtenSides.length > 0) {
        effective = uniqueSorted(writtenSides.flat());
        diverged = true;
      } else if (gitSnapshot?.verified === true && gitSnapshot.maintainers.length > 0) {
        effective = uniqueSorted(gitSnapshot.maintainers);
        diverged = true;
      }
    } else if (writtenConflicts.length > 0 || memberConflicts) {
      diverged = true;
    } else if (writtenHead.length > 0 && !samePeople(writtenHead, effective)) {
      diverged = true;
    }

    if (effective.length > 0) {
      const disputedAdmin = record.$.open.some(item => item.is === "other-value" && item.field === "administrator");
      const candidate = record.administrator ?? (!diverged && effective.length === 1 ? effective[0] : undefined);
      return {
        verified: true,
        administrator: !disputedAdmin && candidate && effective.includes(candidate) ? candidate : null,
        needsAppointment: !record.administrator && !record.$.open.length && !diverged && effective.length > 1 && record.source !== "store",
        maintainers: effective,
        logins,
        terms,
        disputed: diverged ? computeDisputed(writtenSides) : new Set(),
        diverged,
        genesis: record.genesis ?? gitSnapshot?.genesis ?? null,
        source: record.source,
      };
    }
  }

  if (gitSnapshot?.verified === true && gitSnapshot.maintainers.length > 0) {
    return {
      verified: true,
      administrator: !gitSnapshot.diverged && gitSnapshot.maintainers.length === 1 ? gitSnapshot.maintainers[0]! : null,
      needsAppointment: !gitSnapshot.diverged && gitSnapshot.maintainers.length > 1,
      maintainers: uniqueSorted(gitSnapshot.maintainers),
      logins: {},
      terms: [],
      disputed: new Set(),
      diverged: gitSnapshot.diverged,
      genesis: gitSnapshot.genesis,
      source: "git",
    };
  }

  return {
    verified: null,
    administrator: null,
    maintainers: [],
    logins: {},
    terms: [],
    disputed: new Set(),
    diverged: false,
    genesis: gitSnapshot?.genesis ?? null,
    source: null,
    ...(gitSnapshot?.reason ? { reason: gitSnapshot.reason } : {}),
  };
}

function appointsFirst(roster: ResolvedRoster, actor: string, successor: unknown): successor is string {
  return !!roster.needsAppointment && roster.verified === true && !roster.administrator && roster.maintainers.includes(actor)
    && typeof successor === "string" && roster.maintainers.includes(successor);
}

export function applyHandover(
  current: ResolvedRoster,
  input: HandoverInput,
  actorPerson: string,
  knownPerson?: (person: string) => boolean,
): HandoverPlan {
  if (current.verified !== true) {
    throw new Refusal("unverified", handOverMaintainers.refuses.unverified);
  }
  const actor = normalizePerson(actorPerson);
  if (!input.add?.length && !input.remove?.length && appointsFirst(current, actor, input.successor)) {
    return { administrator: input.successor, members: current.maintainers, written: current.maintainers, diverged: false };
  }
  if (current.administrator !== actor) throw new Refusal("denied", handOverMaintainers.refuses.denied);

  const next = new Set(current.maintainers);
  for (const raw of input.add ?? []) {
    if (!isValidPersonId(raw)) {
      throw new Refusal("unknown-person", handOverMaintainers.refuses["unknown-person"]);
    }
    const person = normalizePerson(raw);
    if (knownPerson && !knownPerson(person)) {
      throw new Refusal("unknown-person", handOverMaintainers.refuses["unknown-person"]);
    }
    next.add(person);
  }
  for (const raw of input.remove ?? []) {
    if (!isValidPersonId(raw)) continue;
    next.delete(normalizePerson(raw));
  }

  const sorted = uniqueSorted([...next]);
  if (sorted.length === 0) {
    throw new Refusal("empty", handOverMaintainers.refuses.empty);
  }
  if (sorted.length > MAX_MAINTAINERS) {
    throw new Refusal("invalid", {
      zh: "团队维护者人数超过限额。",
      en: "Too many team maintainers.",
    });
  }

  const administrator = input.successor === undefined
    ? next.has(actor) ? actor : sorted.length === 1 ? sorted[0] : undefined
    : normalizePerson(input.successor);
  if (!administrator || !next.has(administrator)) throw new Refusal("successor", handOverMaintainers.refuses.successor);
  return { administrator, members: sorted, written: sorted, diverged: false };
}

export interface MaintainerRecordActor {
  readonly agent?: unknown;
  readonly person: string;
  readonly maintains: boolean;
  readonly solo: boolean;
}

export type MaintainerRecordChange =
  | { readonly is: "create"; readonly key: Key<"roster">; readonly set: Partial<Pick<MaintainerRoster, "administrator" | "members" | "written" | "terms" | "logins" | "genesis" | "source">> }
  | { readonly is: "delete" | "restore"; readonly key: Key<"roster">; readonly before: MaintainerRoster }
  | { readonly is: "change"; readonly key: Key<"roster">; readonly field: string; readonly old: unknown; readonly new: unknown; readonly before: MaintainerRoster };

export function checkTeamRule(_change: unknown, by: MaintainerRecordActor): May {
  return by.solo || by.maintains ? { yes: true } : {
    yes: false, code: "maintainers",
    says: { zh: "只有维护者可以修改团队保护规则。", en: "Only a verified maintainer can change team protection rules." },
  };
}

/**
 * Structural match for access.record-rules (MayChange<typeof maintainerRoster>).
 * Enforces that undo, conflict choice and synced edits follow the same maintainer and non-empty rules (#4301).
 */
export function checkMaintainerRecord(change: MaintainerRecordChange, by: MaintainerRecordActor, founding?: ResolvedRoster): May {
  if (by.solo) return { yes: true };
  const roster = change.is === "create" ? founding : resolveRoster(change.before);
  const initial = roster && (change.is === "create"
    ? appointsFirst(roster, by.person, change.set.administrator) && samePeople(roster.maintainers, change.set.members ?? [])
      && samePeople(roster.maintainers, change.set.written ?? [])
    : change.is === "change" && change.field === "administrator" && appointsFirst(roster, by.person, change.new));
  if (by.agent || !by.maintains || by.person !== roster?.administrator && !initial || change.key !== TEAM_ROSTER_KEY) {
    return { yes: false, code: "maintainers", says: handOverMaintainers.refuses.denied };
  }
  if (change.is === "delete") {
    return {
      yes: false,
      code: "empty",
      says: handOverMaintainers.refuses.empty,
    };
  }
  if (change.is === "create") {
    const members = uniqueSorted(change.set.members ?? []);
    if (members.length === 0) {
      return { yes: false, code: "empty", says: handOverMaintainers.refuses.empty };
    }
    if (change.set.written !== undefined && uniqueSorted(change.set.written).length === 0) {
      return { yes: false, code: "empty", says: handOverMaintainers.refuses.empty };
    }
    return { yes: true };
  }
  if (change.is === "change" && (change.field === "members" || change.field === "written")) {
    const next = Array.isArray(change.new) ? uniqueSorted(change.new.filter((x): x is string => typeof x === "string")) : [];
    if (next.length === 0) {
      return { yes: false, code: "empty", says: handOverMaintainers.refuses.empty };
    }
  }
  return { yes: true };
}

export { maintainerRoster };
