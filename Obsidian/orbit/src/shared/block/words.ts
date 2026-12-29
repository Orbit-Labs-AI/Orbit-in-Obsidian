import type { NamedChoice, Words } from "../../contracts/component.ts";

export const words = (en: string, zh: string): Words => ({ en, zh });

/** Width, case, blanks and dashes don't tell two names apart. */
export const same = (name: string): string => name.normalize("NFKC").trim().toLowerCase().replace(/[\s_-]+/gu, "");

export type Sought<T> = { readonly hit: T; readonly exact: boolean } | { readonly several: readonly T[] } | null;

const otherNames = ({ words, also = [] }: NamedChoice): readonly string[] => words ? [words.en, words.zh, ...also] : also;

/** The one way to find a name: exactly so, or by one clear likeness. Of two that fit equally well neither is taken. */
export function seek<T extends NamedChoice>(name: string, among: readonly T[]): Sought<T> {
  const key = same(name);
  const tiers: readonly ((one: T) => boolean)[] = [
    one => one.id === name,
    one => otherNames(one).includes(name),
    one => key !== "" && [one.id, ...otherNames(one)].some(other => same(other) === key),
  ];
  for (const [tier, fits] of tiers.entries()) {
    const hits = among.filter(fits);
    if (hits.length) return hits.length === 1 ? { hit: hits[0]!, exact: tier === 0 } : { several: hits };
  }
  return null;
}
export function find<T extends NamedChoice>(name: string, among: readonly T[]): { readonly hit: T; readonly exact: boolean } | null {
  const got = seek(name, among);
  return got && "hit" in got ? got : null;
}

/** Letters to change, add, leave out or swap until one name is the other; it stops counting beyond `most`. */
function distance(a: string, b: string, most: number): number {
  if (Math.abs(a.length - b.length) > most) return most + 1;
  let before: number[] = [], row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      const changed = row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1);
      const swapped = i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1] ? before[j - 2]! + 1 : Infinity;
      next[j] = Math.min(row[j]! + 1, next[j - 1]! + 1, changed, swapped);
    }
    if (Math.min(...next) > most) return most + 1;
    [before, row] = [row, next];
  }
  return row[b.length]!;
}

/** What a misspelt name most likely meant. It is proposed, never taken. */
export function nearest<T extends NamedChoice>(name: string, among: readonly T[]): T | undefined {
  const key = same(name).slice(0, 60);
  if (!key) return undefined;
  let best: T | undefined, least = Infinity;
  for (const one of among) for (const other of [one.id, ...otherNames(one)]) {
    const target = same(other), most = /[^\x00-\x7f]/.test(key) ? 1 : Math.min(2, Math.floor(target.length / 3));
    const far = key.length > 2 && target.startsWith(key) ? 0.5 : distance(key, target, most);
    if (far <= most && far < least) [best, least] = [one, far];
  }
  return best;
}
