import type { PersonId } from "../../../contracts/identity.ts";

const HUES = [212, 28, 140, 280, 352, 180, 45, 320, 100, 248] as const;
const at = (index: number): number => HUES[index % HUES.length]!;

/** By the ID alone, for whoever has no entry that keeps a colour: it is the same on every device, whoever else is there. */
export const hueOf = (id: PersonId): number => {
  let sum = 0;
  for (let index = 0; index < id.length;) {
    const point = id.codePointAt(index)!;
    sum = (sum * 31 + point) % 997;
    index += point > 0xffff ? 2 : 1;
  }
  return at(sum);
};

/** Given once, with the entry, and never changed: the first that nobody has yet, afterwards by the ID, the same on every device. */
export const hueFor = (id: PersonId, taken: ReadonlySet<number>): number => HUES.find(hue => !taken.has(hue)) ?? hueOf(id);

/** The colours that dev.23 showed: by the place of a username among all, sorted. */
export const oldHues = (usernames: readonly string[]): ReadonlyMap<string, number> =>
  new Map([...new Set(usernames.map(name => name.toLowerCase()).filter(Boolean))].sort().map((name, index) => [name, at(index)]));
