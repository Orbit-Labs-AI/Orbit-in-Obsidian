/** Lengths are in letters, so everything grows with the text. Below the first the picture gives way to rows, from the second on the explanation stands beside it. */
export const NARROW = 37.1, BESIDE = 64.2;
/** How far the lanes of lines lie apart, what an arrowhead needs in front of a card, and the room a sign on a lane needs beside it. */
export const LANE = 0.375, HEAD = 0.8125, SIGN_ROOM = 1.5;
const LEAST = 11, MOST = 20.625;

/** Where the middle of a lane stands in the space before a column. */
export const laneAt = ({ all, left, right }: Tracks, gap: number, lane: number, of: number) => {
  const end = left[gap + 1]! - (all[gap + 1]!.open ? HEAD : 0.25), start = Math.max(right[gap]!, end - (of + 1) * LANE - 1.25);
  return (start + end) / 2 + (lane - (of - 1) / 2) * Math.min(LANE, (end - start) / (of + 0.5));
};

/** One column of the page: a column of the map, or all those between two others that have no room and share one word. */
export interface Track { readonly from: number; readonly to: number; readonly open: boolean }
export interface Tracks {
  readonly all: readonly Track[];
  readonly left: readonly number[];
  readonly right: readonly number[];
  readonly css: string;
}

const sizesAt = (room: number) => room < 40 ? { gap: 1.5, word: 3 } : room < 54 ? { gap: 1.75, word: 3.25 } : { gap: 2.25, word: 3.75 };
const sum = (list: readonly number[]) => list.reduce((all, one) => all + one, 0);
const between = (least: number, value: number, most: number) => Math.max(least, Math.min(value, most));

export function tracksOf(columns: number, open: ReadonlySet<number>): readonly Track[] {
  const all: Track[] = [];
  for (let at = 0; at < columns; at += 1) {
    const last = all.at(-1);
    if (last && !last.open && !open.has(at)) all[all.length - 1] = { ...last, to: at }; else all.push({ from: at, to: at, open: open.has(at) });
  }
  return all;
}

/** As many columns stand open as have room for a name; of the wanted ones the first come first. */
export function openColumns(room: number, columns: number, wanted: readonly number[]): ReadonlySet<number> {
  const all = [...new Set(wanted)].filter(at => at >= 0 && at < columns), { gap, word } = sizesAt(room);
  for (let many = all.length; many > 1; many -= 1) {
    const open = new Set(all.slice(0, many)), tracks = tracksOf(columns, open).length;
    if (many * LEAST + (tracks - many) * word + (tracks - 1) * gap <= room) return open;
  }
  return new Set(all.slice(0, 1));
}

/** Where the columns stand. Lanes that need more room widen the space before a column; no column is wider than a name can be read well. */
export function layTracks(room: number, all: readonly Track[], lanes: readonly number[], words: number): Tracks {
  const sizes = sizesAt(room), gaps = all.slice(1).map((_, at) => { const many = lanes[at] ?? 0; return Math.max(sizes.gap, Math.max(many * LANE, many ? SIGN_ROOM : 0) + HEAD + 0.625); }), free = room - sum(gaps), open = all.filter(track => track.open).length, folded = all.length - open;
  const word = folded ? between(sizes.word, (free - open * LEAST) / folded, words) : 0, wide = open ? between(0, (free - folded * word) / open, MOST) : 0, widths = all.map(track => track.open ? wide : word), left: number[] = [], right: number[] = [];
  widths.forEach((width, at) => { left.push(at ? right[at - 1]! + gaps[at - 1]! : 0); right.push(left[at]! + width); });
  return { all, left, right, css: widths.flatMap((width, at) => at ? [gaps[at - 1]!, width] : [width]).map(width => `${Math.round(width * 1000) / 1000}em`).join(" ") };
}
