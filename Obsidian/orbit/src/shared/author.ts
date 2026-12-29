export interface Author {
  readonly person: string;
  readonly agent?: { readonly id: string; readonly model?: string; readonly session?: string };
}

export interface Stamped {
  readonly by?: Author | undefined;
  readonly at?: string | undefined;
  readonly device?: string | null | undefined;
  readonly old?: unknown;
}

export function authorOf(stamp: Stamped | null | undefined): Author | null {
  const by = stamp?.by;
  if (!by || !by.person.trim()) return null;
  if (by.agent && !by.agent.id.trim()) return null;
  return by;
}

export const writtenAt = (stamp: Stamped | null | undefined): string | null => stamp?.at ?? null;

export function samePerson(stamp: Stamped | null | undefined, person: string): boolean {
  const known = authorOf(stamp);
  return Boolean(known && person.trim() && known.person === person);
}

export function sameAuthor(stamp: Stamped | null | undefined, by: Pick<Author, "person" | "agent">): boolean {
  const known = authorOf(stamp);
  if (!known || !by.person.trim() || known.person !== by.person) return false;
  return !by.agent || known.agent?.id === by.agent.id;
}
