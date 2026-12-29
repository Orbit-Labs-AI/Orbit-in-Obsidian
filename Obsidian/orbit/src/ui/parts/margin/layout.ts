export type Standing = { readonly id: string; /** Where its words stand; null for what speaks of the whole note. */ readonly line: number | null; readonly height: number };
export type Room = "free" | "moves" | "none";

/** Where the words of each card stand while the text changes: what is given again unchanged stays where the typing has taken it. */
export class Places {
  readonly #all = new Map<string, { given: number | null; now: number | null }>();
  give(cards: readonly { readonly id: string; readonly at: number | null }[]) {
    const ids = new Set(cards.map(one => one.id));
    for (const id of this.#all.keys()) if (!ids.has(id)) this.#all.delete(id);
    for (const { id, at } of cards) if (this.#all.get(id)?.given !== at || !this.#all.has(id)) this.#all.set(id, { given: at, now: at });
  }
  move(to: (at: number) => number) { for (const one of this.#all.values()) if (one.now !== null) one.now = to(one.now); }
  at(id: string) { return this.#all.get(id)?.now ?? null; }
  within(from: number, to: number) { return [...this.#all.values()].some(({ now }) => now !== null && now >= from && now <= to); }
}

export const GAP = 8, GUTTER = 16, LEAST_WIDTH = 220, MOST_WIDTH = 400;
/** Below it a pane keeps too little of the text once cards stand beside it. */
const LEAST_PANE = 640;

/** The text stands in the middle of the pane, `text` wide; null where it fills the pane. */
export function roomFor(pane: number, text: number | null, width: number): Room {
  const need = width + 2 * GUTTER;
  if (text !== null && (pane - text) / 2 >= need) return "free";
  return pane >= Math.max(LEAST_PANE, need * 2) ? "moves" : "none";
}

/** Each stands at its line or below the one before; `first` stands exactly at its line and those above it make room upwards, as far as `top` allows. */
export function standApart(items: readonly Standing[], { first = null, gap = GAP, top = 0 }: { readonly first?: string | null; readonly gap?: number; readonly top?: number } = {}): ReadonlyMap<string, number> {
  const all = items.map((item, order) => ({ ...item, order, at: item.line === null ? top : Math.max(top, item.line), to: 0 }))
    .sort((a, b) => a.at - b.at || Number(a.line !== null) - Number(b.line !== null) || a.order - b.order);
  const down = (some: typeof all, from: number) => { let end = from; for (const one of some) { one.to = Math.max(one.at, end); end = one.to + one.height + gap; } };
  const index = all.findIndex(one => one.id === first);
  if (index < 0) down(all, top);
  else {
    const above = all.slice(0, index), own = all[index]!;
    down(above, top);
    own.to = own.at;
    let limit = own.to - gap;
    for (const one of above.toReversed()) { if (one.to + one.height <= limit) break; one.to = limit - one.height; limit = one.to - gap; }
    const over = Math.max(0, top - Math.min(own.to, ...above.map(one => one.to)));
    for (const one of [...above, own]) one.to += over;
    down(all.slice(index + 1), own.to + own.height + gap);
  }
  return new Map(all.map(one => [one.id, one.to]));
}
