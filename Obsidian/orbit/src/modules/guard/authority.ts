import { Refusal, type Key, type May, type Words } from "../../kernel/index.ts";
import { personOfLogin } from "../../contracts/identity.ts";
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
  readonly pinned?: ReadonlySet<string>;
  readonly acts?: Readonly<Record<string, number>>;
}

export interface ResolvedRoster {
  readonly needsAppointment?: boolean;
  readonly waitingForRoster?: "team" | "takeover";
  readonly earlierMaintainers?: readonly string[];
  readonly founders?: readonly string[];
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

function extractTerms(record: MaintainerRoster): readonly RosterTerm[] {
  const out: RosterTerm[] = [], seen = new Set<string>();
  const push = (id: string, value: unknown): void => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return;
    const { at, before: b, after: a, pinned: p, acts } = value as Record<string, unknown>;
    const atMs = typeof at === "string" ? Date.parse(at) : NaN;
    const before = parseWrittenList(b), after = parseWrittenList(a);
    if (!Number.isFinite(atMs) || (!before.length && !after.length) || samePeople(before, after)) return;
    const pinned = Array.isArray(p) && p.every(sum => typeof sum === "string") ? new Set(p as string[]) : undefined;
    const dedup = `${atMs}|${before}=>${after}|${pinned ? [...pinned].sort().join(",") : "-"}`;
    if (!seen.has(dedup)) { seen.add(dedup); out.push({ id, at: at as string, atMs, before, after, ...pinned && { pinned }, ...acts != null && typeof acts === "object" && { acts: acts as Record<string, number> } }); }
  };
  for (const [id, entry] of Object.entries(record.terms ?? {})) push(id, entry);
  for (const open of record.$.open) if (open.is === "other-value" && open.field.startsWith("terms/")) push(open.field.slice(6), open.value);
  return Object.freeze(out.sort((a, b) => a.atMs - b.atMs || +(a.id > b.id) - +(a.id < b.id)));
}

const computeDisputed = (sides: readonly (readonly string[])[]): ReadonlySet<string> =>
  sides.length < 2 ? new Set() : new Set(sides.flat().filter(p => !sides.every(s => s.includes(p))));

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
const emptyRoster = (genesis: string | null = null, reason?: Words): ResolvedRoster => ({
  verified: null, administrator: null, maintainers: [], logins: {}, terms: [], disputed: new Set(), diverged: false, genesis, source: null,
  ...(reason ? { reason } : {}),
});

export function foundingChoices(record: MaintainerRoster) {
  const choices = new Map<string, string>();
  if (record.founding) choices.set(record.founding.person, record.founding.folder);
  for (const other of record.$.open) {
    if (other.is !== "other-value" || other.field !== "founding") continue;
    const value = maintainerRoster.fields.founding.check(other.value);
    if (value.ok && value.value) choices.set(value.value.person, value.value.folder);
  }
  return choices;
}

const rosterSides = (record: MaintainerRoster) =>
  [parseWrittenList(record.written), ...record.$.open.flatMap(open => open.is === "other-value" && open.field === "written" ? [parseWrittenList(open.value)] : [])].filter(side => side.length > 0);

/** Only the first import or appointment needs the roster as it stood before the switch. */
export function legacyRoster(gitSnapshot?: GitMaintainerSnapshot | null): ResolvedRoster {
  if (gitSnapshot?.verified !== true || !gitSnapshot.maintainers.length) return emptyRoster(gitSnapshot?.genesis ?? null, gitSnapshot?.reason);
  return {
    ...emptyRoster(gitSnapshot.genesis),
    verified: true,
    administrator: !gitSnapshot.diverged && gitSnapshot.maintainers.length === 1 ? gitSnapshot.maintainers[0]! : null,
    needsAppointment: !gitSnapshot.diverged && gitSnapshot.maintainers.length > 1,
    maintainers: uniqueSorted(gitSnapshot.maintainers), diverged: gitSnapshot.diverged, source: "git",
  };
}

export function resolveRoster(
  record: MaintainerRoster | undefined,
  gitSnapshot?: GitMaintainerSnapshot | null,
): ResolvedRoster {
  if (!record) {
    const roster: ResolvedRoster = gitSnapshot?.orbit
      ? { ...emptyRoster(), waitingForRoster: gitSnapshot.orbit === "mixed" ? "takeover" : "team" }
      : legacyRoster(gitSnapshot);
    return gitSnapshot?.earlierMaintainers ? { ...roster, earlierMaintainers: gitSnapshot.earlierMaintainers } : roster;
  }
  if (record.$.open.some(item => item.is === "incomplete" || item.is === "unreadable" || item.is === "too-many")) {
    return emptyRoster(record.genesis ?? null, {
      zh: "维护者名单尚未同步完整或存在无法读取的字段，暂按未验证处理。",
      en: "The maintainer list is incomplete or unreadable; treating this device as unverified.",
    });
  }

  if (record.$.open.some(item => (item.is === "other-value" || item.is === "in-question") && item.field === "administrator")) {
    const founders = [...foundingChoices(record).keys()].sort();
    if (founders.length > 1) return {
      ...emptyRoster(record.genesis ?? null), verified: true, diverged: true, founders, source: "store",
      maintainers: uniqueSorted(record.members.filter(person => !founders.includes(person) && rosterSides(record).every(side => side.includes(person)))),
      disputed: new Set(founders), terms: extractTerms(record),
    };
    return { ...emptyRoster(record.genesis ?? null, handOverMaintainers.refuses.unverified), diverged: true };
  }

  const logins: Record<string, string> = {};
  for (const [rawLogin, rawPerson] of Object.entries(record.logins ?? {})) {
    const login = normalizeLogin(rawLogin), person = normalizePerson(rawPerson);
    if (login && isValidPersonId(person)) logins[login] = person;
  }

  const terms = extractTerms(record), members = uniqueSorted(record.members ?? []), writtenHead = parseWrittenList(record.written);
  const writtenSides = rosterSides(record), writtenConflicts = writtenSides.slice(writtenHead.length ? 1 : 0);
  const memberConflicts = record.$.open.some(item => item.is === "other-value" && (item.field === "members" || item.field.startsWith("members/")));
  let effective = members, diverged = false;

  if (!effective.length) {
    if (writtenSides.length) { effective = uniqueSorted(writtenSides.flat()); diverged = true; }

  } else if (writtenConflicts.length || memberConflicts || (writtenHead.length && !samePeople(writtenHead, effective))) {
    diverged = true;
  }

  if (effective.length) {
    const candidate = record.administrator ?? (!diverged && effective.length === 1 ? effective[0] : undefined);
    return {
      ...emptyRoster(record.genesis ?? null),
      verified: true,
      administrator: candidate && effective.includes(candidate) ? candidate : null,
      needsAppointment: !record.administrator && !record.$.open.length && !diverged && effective.length > 1 && record.source !== "store",
      maintainers: effective, logins, terms, disputed: diverged ? computeDisputed(writtenSides) : new Set(), diverged, source: record.source,
    };
  }
  return emptyRoster(record.genesis ?? null);
}

export function appointsOnly(change: { readonly made?: true; readonly set: Readonly<Record<string, unknown>> }, before: ResolvedRoster, actor: string): boolean {
  const { set } = change, paths = Object.keys(set);
  if (!appointsFirst(before, actor, set.administrator)) return false;
  if (!change.made) return paths.every(path => path === "administrator" || path === "source" && set.source === "store");
  const members = paths.filter(path => path.startsWith("members/")).map(path => path.slice("members/".length));
  return paths.every(path => ["administrator", "written", "genesis", "source", "$order/members"].includes(path) || path.startsWith("members/") && set[path] === true
      || (path === "founding" || path === "terms" || path === "logins") && (set[path] == null || typeof set[path] === "object" && !Object.keys(set[path] as object).length))
    && set.source === "store" && set.genesis === before.genesis && samePeople(members, before.maintainers)
    && Array.isArray(set.written) && samePeople(set.written as string[], before.maintainers);
}

function mayAppoint(roster: ResolvedRoster, actor: string): boolean {
  return !!roster.needsAppointment && roster.verified === true && !roster.administrator && roster.maintainers.includes(actor);
}

function appointsFirst(roster: ResolvedRoster, actor: string, successor: unknown): successor is string {
  return mayAppoint(roster, actor) && typeof successor === "string" && roster.maintainers.includes(successor);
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
    const person = isValidPersonId(raw) ? normalizePerson(raw) : "";
    if (!person || knownPerson?.(person) === false) throw new Refusal("unknown-person", handOverMaintainers.refuses["unknown-person"]);
    next.add(person);
  }
  for (const raw of input.remove ?? []) if (isValidPersonId(raw)) next.delete(normalizePerson(raw));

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
  readonly beginning?: boolean;
}

export type MaintainerRecordChange =
  | { readonly is: "create"; readonly key: Key<"roster">; readonly set: Partial<Pick<MaintainerRoster, "administrator" | "members" | "written" | "terms" | "logins" | "genesis" | "source">> }
  | { readonly is: "delete" | "restore"; readonly key: Key<"roster">; readonly before: MaintainerRoster }
  | { readonly is: "change"; readonly key: Key<"roster">; readonly field: string; readonly old: unknown; readonly new: unknown; readonly before: MaintainerRoster };

export function checkTeamRule(_change: unknown, by: MaintainerRecordActor): May {
  return by.solo || by.maintains && !by.agent ? { yes: true } : {
    yes: false, code: "maintainers",
    says: { zh: "只有维护者可以修改团队保护规则。", en: "Only a verified maintainer can change team protection rules." },
  };
}

/**
 * Structural match for access.record-rules (MayChange<typeof maintainerRoster>).
 * Enforces that undo, conflict choice and synced edits follow the same maintainer and non-empty rules (#4301).
 */
const matchesLogin = (p: string, login: string): boolean =>
  !!p && (normalizeLogin(p) === login || p === personOfLogin(login) || p === `old:team:${login}`);

function importsLegacyRoster(
  set: Extract<MaintainerRecordChange, { readonly is: "create" }>["set"],
  actorPerson: string,
  founding?: ResolvedRoster,
): boolean {
  if (set.source !== "old" || set.administrator != null || Object.keys(set.terms ?? {}).length || founding?.diverged) return false;
  const raw = set.members ?? [], written = set.written, members = uniqueSorted(raw);
  if (!members.length || !written || members.length !== raw.length || written.length !== members.length || !samePeople(members, uniqueSorted(written))) return false;
  const logins = new Map<string, string>();
  for (const [k, v] of Object.entries(set.logins ?? {})) {
    const login = normalizeLogin(k), person = typeof v === "string" ? normalizePerson(v) : "";
    if (!login || !members.includes(person) || !matchesLogin(person, login)) return false;
    logins.set(login, person);
  }
  const actor = normalizePerson(actorPerson), actorLogin = normalizeLogin(actor);
  if (!members.includes(actor) && !logins.has(actorLogin) && !members.some(m => matchesLogin(actor, normalizeLogin(m)) || matchesLogin(m, actorLogin))) return false;
  if (founding?.verified !== true) return true;
  if (founding.genesis && set.genesis && set.genesis !== founding.genesis) return false;
  const expected = uniqueSorted(founding.maintainers.map(m => {
    const login = normalizeLogin(m);
    return logins.get(login) ?? members.find(p => matchesLogin(p, login)) ?? "";
  }));
  return expected.length === founding.maintainers.length && samePeople(expected, members);
}

function validAttestTerm(value: unknown, maintainers: readonly string[]): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const { at, before, after, erased } = value as Record<string, unknown>;
  if (typeof at !== "string" || !Number.isFinite(Date.parse(at))) return false;
  if (!samePeople(parseWrittenList(before), maintainers) || !samePeople(parseWrittenList(after), maintainers)) return false;
  if (!Array.isArray(erased) || !erased.length) return false;
  return erased.every(item => !!item && typeof item === "object" && !Array.isArray(item)
    && typeof (item as { act?: unknown }).act === "string"
    && typeof (item as { sum?: unknown }).sum === "string"
    && /^[0-9a-f]{64}$/.test((item as { sum: string }).sum));
}

function sameLogins(a: Readonly<Record<string, string>> | undefined, b: Readonly<Record<string, string>>): boolean {
  const left = Object.entries(a ?? {}), right = Object.entries(b);
  return left.length === right.length && left.every(([k, v]) => b[k] === v);
}

const entriesOf = (set: Readonly<Record<string, unknown>>, field: string): [string, unknown][] =>
  Object.entries(set).flatMap(([path, value]) => path.startsWith(field + "/") && value !== null ? [[path.slice(field.length + 1), value] as [string, unknown]] : []);
const isEmpty = (value: unknown) => value == null || typeof value === "object" && !Object.keys(value).length;

/** An import of the old list counts on every device once it says the same as the verified Git history. */
export function importsVerified({ made, set }: { readonly made?: true; readonly set: Readonly<Record<string, unknown>> }, actor: string, git: ResolvedRoster): boolean {
  if (!made || git.verified !== true || git.source !== "git" || (set.genesis ?? null) !== git.genesis) return false;
  return importsLegacyRoster({
    administrator: set.administrator as null, members: entriesOf(set, "members").map(([person]) => person), written: Array.isArray(set.written) ? set.written as string[] : [],
    logins: Object.fromEntries(entriesOf(set, "logins")) as Record<string, string>, terms: Object.fromEntries(entriesOf(set, "terms")) as {}, genesis: set.genesis as string | null, source: set.source as "old",
  }, actor, git);
}

/** Only adds signed lists of erases. Where there is no record yet, it writes down the whole roster as it stood and nothing else. */
export function keepsErases(change: { readonly made?: true; readonly set: Readonly<Record<string, unknown>> }, before: ResolvedRoster, actor: string): boolean {
  const { set } = change, paths = Object.keys(set);
  if (before.verified !== true || !before.maintainers.includes(actor) || !paths.some(path => path.startsWith("terms/erased:") && set[path] !== null)) return false;
  const people = (value: unknown): boolean => Array.isArray(value) && new Set(value).size === value.length && samePeople(value as string[], before.maintainers);
  if (change.made) {
    const plain = ["administrator", "written", "genesis", "source", "$order/members"], empty = ["founding", "terms", "logins"], named = ["members/", "logins/", "terms/erased:"];
    return paths.every(path => plain.includes(path) || empty.includes(path) && isEmpty(set[path]) || named.some(field => path.startsWith(field)) && set[path] !== null)
      && (set.administrator ?? null) === before.administrator && (set.genesis ?? null) === before.genesis && set.source === (before.source ?? "store")
      && people(set.written) && (set["$order/members"] == null || people(set["$order/members"]))
      && entriesOf(set, "members").every(([, value]) => value === true) && people(entriesOf(set, "members").map(([person]) => person))
      && sameLogins(Object.fromEntries(entriesOf(set, "logins")) as Record<string, string>, before.logins)
      && entriesOf(set, "terms").every(([, value]) => validAttestTerm(value, before.maintainers));
  }
  return paths.every(path => path.startsWith("terms/erased:") ? set[path] === null || validAttestTerm(set[path], before.maintainers)
    : path.startsWith("terms/") && set[path] === null && before.administrator === actor);
}

function attestsErases(change: MaintainerRecordChange, roster: ResolvedRoster | undefined): boolean {
  if (roster?.verified !== true || !roster.maintainers.length) return false;
  if (change.is === "change") {
    if (change.field !== "terms" || !change.new || typeof change.new !== "object" || Array.isArray(change.new)) return false;
    const oldTerms = (change.old && typeof change.old === "object" && !Array.isArray(change.old) ? change.old : {}) as Record<string, unknown>;
    const newTerms = change.new as Record<string, unknown>;
    for (const [k, v] of Object.entries(oldTerms)) {
      if (!k.startsWith("erased:") && JSON.stringify(newTerms[k]) !== JSON.stringify(v)) return false;
    }
    let added = false;
    for (const [k, v] of Object.entries(newTerms)) {
      if (JSON.stringify(oldTerms[k]) === JSON.stringify(v)) continue;
      if (!k.startsWith("erased:") || !validAttestTerm(v, roster.maintainers)) return false;
      added = true;
    }
    return added;
  }
  if (change.is === "create") {
    const { administrator, members, written, terms, logins, genesis, source } = change.set;
    if ((administrator ?? null) !== roster.administrator) return false;
    if (!samePeople(roster.maintainers, members ?? []) || !samePeople(roster.maintainers, written ?? [])) return false;
    if ((genesis ?? null) !== roster.genesis || source !== (roster.source ?? "store")) return false;
    if (!sameLogins(logins, roster.logins)) return false;
    const entries = Object.entries(terms ?? {});
    return entries.length > 0 && entries.every(([k, v]) => k.startsWith("erased:") && validAttestTerm(v, roster.maintainers));
  }
  return false;
}

export function checkMaintainerRecord(change: MaintainerRecordChange, by: MaintainerRecordActor, founding?: ResolvedRoster): May {
  if (by.solo) return { yes: true };
  if (by.beginning && !by.agent && change.is === "create" && change.key === TEAM_ROSTER_KEY &&
      founding?.source === null && !founding.diverged && !founding.verified && isValidPersonId(by.person)) {
    const { administrator, members, written, terms, logins, genesis, source } = change.set;
    if (source === "store" && !genesis && administrator === by.person && members?.length === 1 && members[0] === by.person &&
      written?.length === 1 && written[0] === by.person && !Object.keys(terms ?? {}).length && !Object.keys(logins ?? {}).length) return { yes: true };
  }
  const roster = change.is === "create" ? founding : resolveRoster(change.before);
  if (by.beginning && !by.agent && change.is === "change" && change.key === TEAM_ROSTER_KEY &&
      roster?.founders?.length === 2 && roster.founders.includes(by.person) && ["administrator", "members", "written", "founding"].includes(change.field)) {
    if (change.field !== "administrator" || change.new === roster.founders.find(person => person !== by.person)) return { yes: true };
  }
  const initial = roster && (change.is === "create"
    ? appointsFirst(roster, by.person, change.set.administrator) && samePeople(roster.maintainers, change.set.members ?? [])
      && samePeople(roster.maintainers, change.set.written ?? [])
    : change.is === "change" && (change.field === "administrator" ? appointsFirst(roster, by.person, change.new)
      : change.field === "source" && change.new === "store" && mayAppoint(roster, by.person)));
  const legacy = change.is === "create" && importsLegacyRoster(change.set, by.person, founding);
  const attest = attestsErases(change, roster);
  if (by.agent || !by.maintains || by.person !== roster?.administrator && !initial && !legacy && !attest || change.key !== TEAM_ROSTER_KEY) {
    return { yes: false, code: "maintainers", says: handOverMaintainers.refuses.denied };
  }
  const empty: May = { yes: false, code: "empty", says: handOverMaintainers.refuses.empty };
  if (change.is === "delete") return empty;
  if (change.is === "create") {
    return !uniqueSorted(change.set.members ?? []).length || (change.set.written !== undefined && !uniqueSorted(change.set.written).length) ? empty : { yes: true };
  }
  if (change.is === "change" && (change.field === "members" || change.field === "written")) {
    return !parseWrittenList(change.new).length ? empty : { yes: true };
  }
  return { yes: true };
}

export { maintainerRoster };
