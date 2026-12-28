/** Lengths in letters. */
export type Part = { readonly need: number; readonly least: number };

/** With less room than they need all parts give way alike, each down to what can still be read of it; null when even that is not enough. */
export function giveWay(parts: readonly Part[], room: number): readonly number[] | null {
  const lack = parts.reduce((sum, part) => sum + part.need, 0) - room, give = parts.reduce((sum, part) => sum + part.need - part.least, 0);
  if (lack <= 0) return parts.map(part => part.need);
  return lack > give ? null : parts.map(part => part.need - lack / give * (part.need - part.least));
}
