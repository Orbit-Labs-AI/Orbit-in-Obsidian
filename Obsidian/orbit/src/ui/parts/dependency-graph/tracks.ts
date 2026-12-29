/** Lengths are in letters, so everything grows with the text. Below the first the picture gives way to rows, from the second on the explanation stands beside it. */
export const NARROW = 32.5, BESIDE = 68.75;
/** How far the lanes of lines lie apart, and what an arrowhead needs in front of a card. */
export const LANE = 0.3125, HEAD = 0.8125;
const LEAST = 11, MOST = 20.625, MOST_OPEN = 6, SLIVERS = 0.42, MARKS = 8;

interface Sizes { readonly closed: number; readonly goal: number; readonly sliver: number; readonly slit: number; readonly side: number; readonly gap: number }
const sizesAt = (room: number): Sizes => room < 40 ? { closed: 2, goal: 5.25, sliver: 0.4375, slit: 0.125, side: 0.5, gap: 1.5 }
  : room < 53.75 ? { closed: 2.75, goal: 5.75, sliver: 1.125, slit: 0.375, side: 0.9375, gap: 2.25 } : { closed: 3.25, goal: 7, sliver: 1.375, slit: 0.375, side: 1.125, gap: 2.75 };

export interface Tracks {
  readonly open: ReadonlySet<number>;
  /** Where each step begins and ends, by its number; 0 is what has ended, the one after the last step holds the goals. */
  readonly left: readonly number[];
  readonly right: readonly number[];
  readonly css: string;
}

/** The space after a step: between two open ones there is room for an arrow, between two slivers for a line. */
const spaces = (steps: number, open: ReadonlySet<number>, sizes: Sizes, lanes: readonly number[]) => Array.from({ length: steps + 1 }, (_, at) => {
  const before = open.has(at), after = open.has(at + 1), many = lanes[at] ?? 0;
  if (at === 0) return sizes.side;
  return before && after ? Math.max(sizes.gap, many * LANE + HEAD + 0.625) : before || after || at === steps ? Math.max(sizes.side, many * LANE + (after ? HEAD : 0.375)) : Math.max(sizes.slit, many * 0.25);
});
const sum = (list: readonly number[]) => list.reduce((all, one) => all + one, 0);
const thin = (sizes: Sizes, room: number, count: number): Sizes => { const over = count * (sizes.sliver + sizes.slit) / (room * SLIVERS); return over > 1 ? { ...sizes, sliver: sizes.sliver / over, slit: sizes.slit / over } : sizes; };

/** As many steps stand open as have room for a name; of the wanted ones the first come first. */
export function openSteps(room: number, steps: number, wanted: readonly number[]): ReadonlySet<number> {
  const all = [...new Set(wanted)].filter(step => step >= 1 && step <= steps), sizes = sizesAt(room);
  for (let many = Math.min(all.length, MOST_OPEN); many > 1; many -= 1) {
    const open = new Set(all.slice(0, many)), fitted = thin(sizes, room, steps - many);
    if (room - sizes.closed - sizes.goal - (steps - many) * fitted.sliver - sum(spaces(steps, open, fitted, [])) >= many * LEAST) return open;
  }
  return new Set(all.slice(0, 1));
}

/** Where the columns stand. Lanes that need more room widen their space; what is left over lies in front of the goals, so the picture is always as wide as its place. */
export function tracksOf(room: number, steps: number, open: ReadonlySet<number>, lanes: readonly number[], onlyMarks = false): Tracks {
  const rest = steps - open.size, sizes = thin(sizesAt(room), room, rest), gaps = spaces(steps, open, sizes, lanes), free = room - sizes.closed - sizes.goal - sum(gaps);
  const wide = open.size ? Math.max(0, Math.min(MOST, (free - rest * sizes.sliver) / open.size)) : 0, sliver = rest && onlyMarks ? Math.max(sizes.sliver, Math.min(MARKS, (free - open.size * wide) / rest)) : sizes.sliver;
  const widths = Array.from({ length: steps }, (_, at) => open.has(at + 1) ? wide : sliver);
  gaps[steps] = Math.max(gaps[steps]!, gaps[steps]! + free - sum(widths));
  const all = [sizes.closed, ...widths, sizes.goal], left: number[] = [], right: number[] = [];
  let at = 0;
  all.forEach((width, index) => { left.push(at); at += width; right.push(at); at += gaps[index] ?? 0; });
  return { open, left, right, css: all.flatMap((width, index) => index < all.length - 1 ? [width, gaps[index]!] : [width]).map(width => `${Math.round(width * 1000) / 1000}em`).join(" ") };
}
