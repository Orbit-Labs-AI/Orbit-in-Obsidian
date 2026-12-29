/** Columns of six on a wide page, of four on a narrower one and of two on a phone. A single number takes one of them on each. */
export const WIDTHS = [1, 2, 4, 6] as const;
export type Wide = typeof WIDTHS[number];
/** What somebody has changed about the tiles of a place. Whatever isn't named here stands as it began. */
export type Arrangement = {
  readonly order: readonly string[];
  readonly shown: Readonly<Record<string, boolean>>;
  readonly wide: Readonly<Record<string, Wide>>;
};
type Tile = { readonly id: string; readonly wide?: Wide | undefined; readonly starts?: "hidden" | undefined };

export const untouched: Arrangement = { order: [], shown: {}, wide: {} };

const only = <T>(from: unknown, is: (value: unknown) => value is T): Readonly<Record<string, T>> => Object.fromEntries(Object.entries(from ?? {}).filter((one): one is [string, T] => is(one[1])));
/** What the device has kept, without anything that is none of ours. */
export function arrangementOf(kept: unknown): Arrangement {
  if (typeof kept !== "object" || kept === null) return untouched;
  const { order, shown, wide } = kept as { readonly [part in keyof Arrangement]?: unknown };
  return {
    order: Array.isArray(order) ? [...new Set(order.filter(id => typeof id === "string"))] : [],
    shown: only(shown, value => typeof value === "boolean"), wide: only(wide, (value): value is Wide => WIDTHS.includes(value as Wide)),
  };
}

export const isShown = ({ id, starts }: Tile, { shown }: Arrangement) => shown[id] ?? starts !== "hidden";
export const wideOf = ({ id, wide = 2 }: Tile, arrangement: Arrangement): Wide => arrangement.wide[id] ?? wide;
/** One step narrower or wider, null at the end. Only what begins as a number gets as narrow as one. */
export function widened(tile: Tile, arrangement: Arrangement, by: -1 | 1): Wide | null {
  const next = WIDTHS[WIDTHS.indexOf(wideOf(tile, arrangement)) + by];
  return next === undefined || (next === 1 && tile.wide !== 1) ? null : next;
}

/** The IDs in the order of this device. One that it doesn't know yet stands behind the one it follows in the list; one that isn't there now keeps its place for when it comes back. */
function known(tiles: readonly Tile[], { order }: Arrangement): string[] {
  const ids = [...order];
  tiles.forEach(({ id }, at) => { if (!ids.includes(id)) ids.splice(at === 0 ? 0 : ids.indexOf(tiles[at - 1]!.id) + 1, 0, id); });
  return ids;
}
export function inOrder<T extends Tile>(tiles: readonly T[], arrangement: Arrangement): readonly T[] {
  const byId = new Map(tiles.map(tile => [tile.id, tile]));
  return known(tiles, arrangement).flatMap(id => byId.get(id) ?? []);
}
export function moved(tiles: readonly Tile[], arrangement: Arrangement, id: string, beside: string, after: boolean): Arrangement {
  if (id === beside) return arrangement;
  const order = known(tiles, arrangement).filter(one => one !== id);
  order.splice(order.indexOf(beside) + Number(after), 0, id);
  return { ...arrangement, order };
}
