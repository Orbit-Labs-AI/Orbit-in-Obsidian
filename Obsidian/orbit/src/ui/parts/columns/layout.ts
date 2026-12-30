import type { Entries } from "../../entries.ts";
import { keysOf } from "../../outline.ts";
import { giveWay } from "../../widths.ts";

/** Lengths in letters, so that larger type behaves like a narrower board. Down to LEAST a person can make a column by hand. */
export const TRACK = 16, WIDEST = 27, GAP = 1, STRIP = 3, SINGLE = 34, LEAST = 12;
/** Room needed for one readable column beside the rest as strips. */
export const fitRoom = (lanes: number) => Math.max(SINGLE, TRACK + Math.max(0, lanes - 1) * (STRIP + GAP));
/** So many parts of one card are drawn before somebody asks for the others. */
export const PARTS = 6;

export type Part<T> = { readonly id: string; readonly row: T; readonly depth: number };
/** One family: a task with those of its parts that stand in the same column, or several parts whose whole stands elsewhere. */
export type Card<T> = {
  readonly id: string;
  readonly band?: string;
  readonly parts: readonly Part<T>[];
  /** What the card is a part of, from the outermost on. It is a way there, not a row of this column. */
  readonly path: readonly Part<T>[];
  /** It is a part of something that is not among the rows. */
  readonly apart: boolean;
  /** About how high it is, before it was drawn. */
  readonly high: number;
};

type Shape<T> = Pick<Entries<T>, "rows" | "id" | "name" | "parent"> & { readonly band?: ((row: T) => string) | undefined };

const wide = (text: string) => { let sum = 0; for (const sign of text) sum += sign.codePointAt(0)! > 0x2e7f ? 1 : 0.54; return sum; };
const lines = (text: string, most: number) => Math.min(most, Math.max(1, Math.ceil(wide(text) / (TRACK - 2))));
const same = <T>(a: readonly Part<T>[], b: readonly Part<T>[]) => a.length === b.length && a.every((part, at) => part.row === b[at]!.row && part.id === b[at]!.id && part.depth === b[at]!.depth);

/** The columns with their cards. Every row stands on exactly one card; a card that has not changed is the same object as before. */
export function families<T>({ rows, id, name, parent, band }: Shape<T>, laneOf: (row: T) => string, before: ReadonlyMap<string, Card<T>> = new Map()): ReadonlyMap<string, readonly Card<T>[]> {
  const keys = keysOf(rows, id), at = new Map(keys.map((key, index) => [key, index])), lanes = rows.map(laneOf), bands = band && rows.map(band), above = rows.map(row => parent?.(row) ?? null), below = new Map<number, number[]>();
  /** The index of what a row is a part of, if that is among the rows and leads out of the circle. */
  const over = above.map((whole, index) => { const found = whole === null ? undefined : at.get(whole); return found === undefined || found === index ? -1 : found; });
  const rooted = new Uint8Array(rows.length);
  for (let index = 0; index < rows.length; index += 1) {
    const way: number[] = [];
    let up = index;
    while (up >= 0 && rooted[up] === 0) { rooted[up] = 1; way.push(up); up = over[up]!; }
    if (up >= 0 && rooted[up] === 1) over[way.at(-1)!] = -1;
    for (const one of way) rooted[one] = 2;
  }
  const together = (index: number, whole: number) => whole >= 0 && lanes[whole] === lanes[index] && bands?.[whole] === bands?.[index];
  over.forEach((whole, index) => { if (together(index, whole)) { const list = below.get(whole); if (list) list.push(index); else below.set(whole, [index]); } });

  const part = (index: number, depth: number): Part<T> => ({ id: keys[index]!, row: rows[index]!, depth });
  const result = new Map<string, Card<T>[]>(), cards = new Map<string, number[]>(), order: (readonly [key: string, lane: string])[] = [];
  for (let index = 0; index < rows.length; index += 1) {
    const whole = over[index]!, lane = lanes[index]!;
    if (together(index, whole)) continue;
    const key = above[index] === null || above[index] === keys[index] ? `${lane}\n\n${keys[index]}` : `${lane}\n${above[index]}\n${bands?.[index] ?? ""}`, tops = cards.get(key);
    if (tops) tops.push(index); else { cards.set(key, [index]); order.push([key, lane]); }
  }
  for (const [key, lane] of order) {
    const tops = cards.get(key)!, parts: Part<T>[] = [], open: (readonly [index: number, depth: number])[] = tops.map(index => [index, 0] as const).reverse();
    for (let next = open.pop(); next; next = open.pop()) { const [index, depth] = next; parts.push(part(index, depth)); for (const kid of [...below.get(index) ?? []].reverse()) open.push([kid, depth + 1]); }
    const first = tops[0]!, path: Part<T>[] = [];
    for (let up = over[first]!; up >= 0; up = over[up]!) path.unshift(part(up, 0));
    const card: Card<T> = {
      id: `${lane}\n${keys[first]}`, parts, path, ...bands && { band: bands[first]! }, apart: above[first] !== null && over[first]! < 0 && above[first] !== keys[first],
      high: 3 + (path.length ? 1.4 : 0) + parts.slice(0, PARTS).reduce((sum, { row }) => sum + lines(name(row), 5) * 1.5 + 1.6, 0),
    };
    const old = before.get(card.id), list = result.get(lane), shown = old && old.band === card.band && old.apart === card.apart && same(old.parts, parts) && same(old.path, path) ? old : card;
    if (list) list.push(shown); else result.set(lane, [shown]);
  }
  return result;
}

/** Deduplicates declared lanes, sends rows with unknown lanes to the catch-all lane, and appends `other` if needed. */
export function arrange<T, L extends { readonly id: string }>(
  shape: Shape<T>,
  declared: readonly L[],
  laneOf: (row: T) => string,
  other: L,
  before: ReadonlyMap<string, Card<T>> = new Map(),
): { readonly lanes: readonly L[]; readonly cards: ReadonlyMap<string, readonly Card<T>[]> } {
  const seen = new Set<string>(), unique: L[] = [];
  for (const lane of declared) if (!seen.has(lane.id)) { seen.add(lane.id); unique.push(lane); }
  let lost = false;
  const cards = families(shape, row => {
    const id = laneOf(row);
    if (seen.has(id)) return id;
    lost = true;
    return other.id;
  }, before);
  return { lanes: lost && !seen.has(other.id) ? [...unique, other] : unique, cards };
}

export type Want = {
  readonly id: string;
  readonly open: boolean;
  /** When a person last opened it himself: later is higher, 0 is never. */
  readonly used: number;
  /** It stands open now. */
  readonly stood: boolean;
  readonly rows: number;
  readonly cards: number;
  /** In letters. */
  readonly high: number;
  /** The width that a person has given it, in letters. */
  readonly own?: number;
};

/** Whether one column has more right to stand open than the other: what a person opened last, then what stands open, then what holds more. */
export const first = (a: Want, b: Want) => a.used !== b.used ? a.used > b.used : a.stood !== b.stood ? a.stood : a.rows > b.rows;

type Sized = Pick<Want, "id" | "own">;
/** What the open columns have, without the strips. */
const placeOf = (lanes: readonly Sized[], open: readonly Sized[], room: number) => room - (lanes.length - open.length) * (STRIP + GAP);
const isSized = <T extends Sized>(lane: T): lane is T & { readonly own: number } => lane.own !== undefined;
/** The columns that a person has sized: as wide as he left them; where the others would have no room to be read, they give way alike. */
function kept(open: readonly Sized[], place: number): ReadonlyMap<string, number> {
  const sized = open.filter(isSized), parts = sized.map(({ own }) => ({ need: own, least: Math.min(own, TRACK) }));
  const widths = giveWay(parts, place - (open.length - 1) * GAP - (open.length - sized.length) * TRACK) ?? parts.map(part => part.least);
  return new Map(sized.map((lane, index) => [lane.id, widths[index]!]));
}

/**
 * How many tracks each column gets; 0 is a strip. Nothing ever lies outside of the place: columns that have no room become strips,
 * first those that nobody has opened and that hold least. What room is left goes to the columns that are higher than the view.
 * A strip takes no room by itself from a column that a person has sized, and such a column has a second track only when both can be as wide as any.
 */
export function share(lanes: readonly Want[], room: number, tall: number): ReadonlyMap<string, number> {
  let open = lanes.filter(lane => lane.open);
  const shut = (some: readonly Want[]) => { const goes = some.reduce((least, lane) => first(least, lane) ? lane : least); open = open.filter(lane => lane !== goes); };
  while (open.length > 1 && open.length * (TRACK + GAP) - GAP > placeOf(lanes, open, room)) shut(open);
  while (open.some(isSized) && open.reduce((sum, lane) => sum + (lane.own ?? TRACK) + GAP, -GAP) > placeOf(lanes, open, room)) {
    const coming = open.filter(lane => !isSized(lane) && !lane.stood && !lane.used);
    if (!coming.length) break;
    shut(coming);
  }
  const shares = new Map(lanes.map(lane => [lane.id, open.includes(lane) ? 1 : 0])), widths = kept(open, placeOf(lanes, open, room)), free = open.filter(lane => !isSized(lane));
  const more = (some: readonly Want[]) => some.filter(lane => lane.high / shares.get(lane.id)! > tall && shares.get(lane.id)! < lane.cards).sort((a, b) => b.high / shares.get(b.id)! - a.high / shares.get(a.id)!)[0];
  const give = (some: readonly Want[], tracks: number) => {
    for (let next = more(some); next && tracks > 0; next = more(some), tracks -= 1) shares.set(next.id, shares.get(next.id)! + 1);
  };
  give(free, Math.floor(([...widths.values()].reduce((rest, width) => rest - width - GAP, placeOf(lanes, open, room)) + GAP) / (TRACK + GAP)) - free.length);
  for (const lane of open) if (isSized(lane)) give([lane], Math.floor((widths.get(lane.id)! + GAP) / (WIDEST + GAP)) - 1);
  return shares;
}

export const widestOf = (tracks: number) => tracks * (WIDEST + GAP) - GAP;
/** How wide each open column is with its tracks, and the room beside them that no column takes. */
export function spread(lanes: readonly Sized[], tracks: ReadonlyMap<string, number>, room: number): { readonly widths: ReadonlyMap<string, number>; readonly spare: number } {
  const countOf = (lane: Sized) => tracks.get(lane.id) ?? 0, open = lanes.filter(countOf), place = placeOf(lanes, open, room), widths = new Map(kept(open, place));
  let rest = [...widths.values()].reduce((left, width) => left - width, place - (open.length - 1) * GAP), some = open.filter(lane => !isSized(lane));
  while (some.length) {
    const each = rest / some.reduce((sum, lane) => sum + countOf(lane), 0), full = some.filter(lane => each * countOf(lane) >= widestOf(countOf(lane)));
    for (const lane of full.length ? full : some) { const width = Math.min(each * countOf(lane), widestOf(countOf(lane))); widths.set(lane.id, width); rest -= width; }
    some = full.length ? some.filter(lane => !full.includes(lane)) : [];
  }
  return { widths, spare: Math.max(0, rest) };
}

/**
 * The line after column `at` goes by so many letters: what one side gains the other gives, room that nobody has first, then the nearest column.
 * With `shuts`, a column that has nothing left to give becomes a strip when it is pulled half over.
 */
export function pull(from: readonly number[], spare: number, at: number, by: number, shuts: boolean): { readonly widths: readonly number[]; readonly shut: readonly number[] } {
  const widths = [...from], shut: number[] = [], right = by > 0, order = [...from.keys()], givers = right ? order.slice(at + 1) : order.slice(0, at + 1).reverse(), takes = right ? at : at + 1;
  let lack = Math.abs(by), taken = right ? Math.min(spare, lack) : 0;
  const give = (one: number, much: number) => { widths[one]! -= much; lack -= much; taken += much; };
  lack -= taken;
  for (const one of givers) give(one, Math.min(lack, Math.max(0, widths[one]! - LEAST)));
  if (shuts) for (const one of givers) if (lack >= LEAST / 2 && shut.length < from.length - 1) { shut.push(one); give(one, widths[one]! - STRIP); }
  if (takes < widths.length) widths[takes]! += taken;
  return { widths, shut };
}
