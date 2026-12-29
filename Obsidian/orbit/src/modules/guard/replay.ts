export interface ReplayGraph {
  readonly order: readonly string[];
  readonly parents: ReadonlyMap<string, readonly string[]>;
}

export interface MaintainerWrite {
  readonly author: string;
  readonly names: readonly string[] | null | undefined;
  readonly isSigned: boolean;
  readonly isMerge: boolean;
}

export interface ReplayChange {
  readonly sha: string;
  readonly maintainers: readonly string[];
  readonly before: readonly (readonly string[])[];
}

export interface ReplayResult {
  readonly lists: ReadonlyMap<string, readonly string[]>;
  readonly entitled: ReadonlyMap<string, readonly string[]>;
  readonly changes: readonly ReplayChange[];
}

export interface MaintainerTermChange {
  readonly commit: string;
  readonly roles: Readonly<Record<string, boolean | null>>;
}

interface ChangeEvent {
  readonly added: readonly string[];
  readonly removed: readonly string[];
  readonly known: ReadonlySet<ChangeEvent>;
}

const OID_RE = /^[0-9a-f]{40,64}$/i;

const together = (lists: readonly (readonly string[])[]): string[] => [...new Set(lists.flat())];
const without = (list: readonly string[], others: readonly string[]): string[] =>
  list.filter(name => !others.includes(name));

export const samePeople = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && !without(a, b).length;

const sameText = (
  a: readonly string[] | null | undefined,
  b: readonly string[] | null | undefined,
): boolean => a === b || Boolean(a && b && samePeople(a, b));

function allOf(sets: readonly ReadonlySet<ChangeEvent>[]): ReadonlySet<ChangeEvent> {
  const largest = sets.reduce<ReadonlySet<ChangeEvent>>((a, b) => (b.size > a.size ? b : a), new Set());
  return sets.every(set => [...set].every(change => largest.has(change)))
    ? largest
    : new Set(sets.flatMap(set => [...set]));
}

function listAfter(changes: ReadonlySet<ChangeEvent>): string[] {
  const all = [...changes];
  const isBack = (name: string, removal: ChangeEvent): boolean =>
    all.some(({ added, known }) => added.includes(name) && known.has(removal));
  return together(all.map(({ added }) => added)).filter(name =>
    all.every(change => !change.removed.includes(name) || isBack(name, change)),
  );
}

function changedBy(
  names: readonly string[],
  found: readonly (readonly string[] | null | undefined)[],
  list: readonly string[],
): string[] {
  if (found.includes(null)) return [...list];
  const present = found.filter((side): side is readonly string[] => Array.isArray(side));
  const sides = present.length ? present : [list];
  const everywhere = sides.reduce<readonly string[]>((some, side) => some.filter(name => side.includes(name)), sides[0]!);
  return together([without(list, without(everywhere, names)), without(names, together(sides))]);
}

/**
 * Deterministic DAG replay of maintainer handovers (faithful port of dev.23 maintainer-list.js).
 * Preserves non-emptiness, concurrent mutual-removal preservation, removal-over-unaware-branch
 * precedence, unauthorized-edit immunity, and topological-order invariance.
 */
export function replay(
  { order, parents }: ReplayGraph,
  first: string,
  writeAt: (sha: string) => MaintainerWrite | null,
): ReplayResult {
  const texts = new Map<string, readonly string[] | null | undefined>();
  const compared = new Map<string, readonly string[] | null | undefined>();
  const known = new Map<string, ReadonlySet<ChangeEvent>>();
  const lists = new Map<string, readonly string[]>();
  const entitled = new Map<string, readonly string[]>();
  const listOf = new Map<ReadonlySet<ChangeEvent>, readonly string[]>();
  const changes: ReplayChange[] = [];

  const adopt = (from: readonly string[], list: readonly string[]): void => {
    const left = [...from];
    while (left.length) {
      const sha = left.pop()!;
      if (!entitled.has(sha)) {
        entitled.set(sha, list);
        left.push(...(parents.get(sha) ?? []));
      }
    }
  };

  for (const sha of order) {
    const from = parents.get(sha) ?? [];
    const write = writeAt(sha);
    const text = write ? write.names : (from[0] !== undefined ? texts.get(from[0]) : undefined);
    const sides = from.map(p => lists.get(p)).filter((x): x is readonly string[] => Boolean(x));
    const twin = from.find(p => sameText(texts.get(p), text));
    texts.set(sha, text);
    compared.set(sha, twin !== undefined ? compared.get(twin) : text);
    if (!sides.length && sha !== first) continue;

    const seen = allOf(from.map(p => known.get(p)).filter((x): x is ReadonlySet<ChangeEvent> => Boolean(x)));
    if (!listOf.has(seen)) listOf.set(seen, listAfter(seen));
    const given = listOf.get(seen)!;
    const before = given.length ? given : sides.length ? together(sides) : (text ?? []);
    let list = before;

    if (sha !== first && write && before.includes(write.author)) {
      const base = write.isMerge
        ? from.map(p => texts.get(p))
        : [from[0] !== undefined ? compared.get(from[0]) : undefined];
      const wanted = write.isSigned && text ? changedBy(text, base, before) : [];
      if (wanted.length) list = wanted;
      if (!write.isMerge) compared.set(sha, wanted.length ? text : (from[0] !== undefined ? compared.get(from[0]) : undefined));
    }

    const change: ChangeEvent = {
      added: without(list, given),
      removed: without(before, list),
      known: seen,
    };
    const isChange = change.added.length + change.removed.length > 0;
    const nextSeen = isChange ? new Set<ChangeEvent>([...seen, change]) : seen;
    known.set(sha, nextSeen);
    listOf.set(nextSeen, list);
    lists.set(sha, list);
    entitled.set(sha, before);
    adopt(from, before);
    if (isChange || !from.some(p => known.get(p) === seen)) {
      changes.push({ sha, maintainers: list, before: sides });
    }
  }

  return { lists, entitled, changes };
}

/**
 * Extracts commit boundaries where maintainer membership changed, recording each affected person's
 * role prior to that commit (true if on all parent branches, false if on none, null if conflicting).
 */
export function changesIn(versions: readonly ReplayChange[]): MaintainerTermChange[] {
  const out: MaintainerTermChange[] = [];
  for (const { sha, maintainers, before } of versions) {
    if (!before.length) continue;
    const roles: Record<string, boolean | null> = {};
    for (const login of new Set([...maintainers, ...before.flat()])) {
      const sides = before.map(list => list.includes(login));
      const role: boolean | null = sides.every(Boolean) ? true : sides.some(Boolean) ? null : false;
      if (role !== true || !maintainers.includes(login)) roles[login] = role;
    }
    if (Object.keys(roles).length) out.push({ commit: sha, roles });
  }
  return out;
}

export function changesFrom(value: unknown): MaintainerTermChange[] | null {
  if (!Array.isArray(value)) return null;
  const out: MaintainerTermChange[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return null;
    const commit = (entry as Record<string, unknown>).commit;
    const roles = (entry as Record<string, unknown>).roles;
    if (typeof commit !== "string" || !OID_RE.test(commit)) return null;
    if (!roles || typeof roles !== "object" || Array.isArray(roles)) return null;
    const cleanRoles: Record<string, boolean | null> = {};
    for (const [k, v] of Object.entries(roles)) {
      if (v !== null && typeof v !== "boolean") return null;
      cleanRoles[k] = v;
    }
    out.push({ commit, roles: cleanRoles });
  }
  return out;
}

/**
 * Three-valued historical check (faithful port of dev.23 MaintainerTerms.wrote).
 * Never guesses true when a person's role changed and historical records are unread or ambiguous.
 */
export function judgeTermRole(
  changes: readonly MaintainerTermChange[] | null,
  lines: ReadonlyMap<string, ReadonlyMap<string, boolean | null>>,
  currentMaintainers: readonly string[],
  isRead: boolean,
  person: string,
  mark: string,
): boolean | null {
  const recorded = lines.get(person)?.get(mark);
  if (typeof recorded === "boolean") return recorded;
  const hasChanged = changes?.some(({ roles }) => Object.hasOwn(roles, person)) ?? false;
  if (currentMaintainers.includes(person)) return hasChanged && !isRead ? null : true;
  return changes !== null && !hasChanged ? false : null;
}
