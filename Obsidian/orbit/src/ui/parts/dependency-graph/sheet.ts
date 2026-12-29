import type { CausesMap, MapItem } from "../../../shared/graph/map.ts";
import { tracksOf, type Track } from "./tracks.ts";

/** What stands on the page: a card, or one word for the columns that have no room. */
export type Piece = { readonly key: string; readonly row: number; readonly track: number } & (
  | { readonly is: "card"; readonly item: MapItem }
  /** `late` when a day contradicts another one and neither stands outside of the word. */
  | { readonly is: "word"; readonly items: readonly MapItem[]; readonly steps: number; readonly late: boolean }
);

/** The way as far as it has room, on numbered rows without an empty one between them. */
export interface Sheet {
  readonly tracks: readonly Track[];
  /** The name of each row; it stays with what begins there, so a row that moves keeps its height. */
  readonly rows: readonly string[];
  readonly pieces: readonly Piece[];
  /** By the key of an item, also of one for which a word stands. */
  readonly places: ReadonlyMap<string, Piece>;
}

/** The days that contradict another one without a line that says so: that of a parent and one of its own parts. */
export const unsaid = (items: readonly MapItem[], lines: CausesMap["lines"]): ReadonlySet<string> => new Set(items.filter(item => item.late && !lines.some(line => line.late && line.target === item.key)).map(item => item.key));
export const columnsOf = (items: readonly MapItem[]) => items.reduce((most, item) => Math.max(most, item.column + 1), 0);

export function sheetOf({ items, lines }: Pick<CausesMap, "items" | "lines">, open: ReadonlySet<number>): Sheet {
  const tracks = tracksOf(columnsOf(items), open), steps = new Map(items.filter(item => item.is !== "goal").map(item => [item.column, item.step])), deciding = new Set(lines.filter(line => line.deciding).flatMap(line => [line.source, line.target])), wrong = lines.filter(line => line.late), alone = unsaid(items, lines);
  const found = tracks.flatMap(({ from, to, open }, track): Piece[] => {
    const here = items.filter(item => item.column >= from && item.column <= to), first = here.find(item => deciding.has(item.key)) ?? here[0];
    if (open || !first) return here.map(item => ({ is: "card", key: item.key, row: item.row, track, item }));
    const last = Math.max(0, ...here.map(item => steps.get(item.column) ?? 0));
    return [{ is: "word", key: `\nword ${from}`, row: first.row, track, items: here, steps: Math.max(0, last - (steps.get(from - 1) ?? 0)), late: here.some(item => alone.has(item.key)) || wrong.some(line => here.some(item => item.key === line.source) && here.some(item => item.key === line.target)) }];
  });
  const used = [...new Set(found.map(piece => piece.row))].sort((a, b) => a - b), at = new Map(used.map((row, index) => [row, index])), pieces = found.map((piece): Piece => ({ ...piece, row: at.get(piece.row)! })), names = new Map<number, string>(), places = new Map<string, Piece>();
  for (const piece of pieces) {
    if (!names.has(piece.row)) names.set(piece.row, piece.key);
    for (const { key } of piece.is === "card" ? [piece.item] : piece.items) places.set(key, piece);
  }
  return { tracks, rows: used.map((_, row) => names.get(row)!), pieces, places };
}
