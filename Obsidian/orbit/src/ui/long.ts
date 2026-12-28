import { batch, computed } from "@preact/signals";
import { createRef, type RefObject } from "preact";
import { state, type Ground, type Live } from "./component.ts";
import type { Life } from "./life.ts";
import { Heights, seen } from "./rows.ts";
import { steady } from "./steady.ts";

/** Which rows are drawn, and the space that the others take. */
export type Span = { readonly from: number; readonly to: number; readonly above: number; readonly below: number };
export type Long = {
  /** Holds the rows, each with its key as `data-id`, or as `data-card` when it holds rows of its own. */
  readonly body: RefObject<HTMLElement | null>;
  /** The first and the last child of the body: they are as high as the rows that are not drawn. */
  readonly above: RefObject<HTMLElement | null>;
  readonly below: RefObject<HTMLElement | null>;
  readonly span: Live<Span>;
  /** The first row that nothing covers. */
  readonly first: Live<number>;
  /** How many rows can be seen or lie above, with the part of the last one: 3.4 when six tenths of the fourth are cut off. */
  readonly rest: Live<number>;
  /** Whether rows lie above what can be seen. */
  readonly under: Live<boolean>;
  index(key: string): number;
  top(index: number): number;
  /** The row that lies one view further down or up. */
  page(index: number, way: 1 | -1): number;
  element(key: string): HTMLElement | undefined;
  /** Scrolls until the row can be seen, also when it is not drawn yet, and keeps it there until a person scrolls. */
  go(index: number, part?: string): void;
  /** Brings an already-drawn element inside the unobstructed view. */
  reveal(element: HTMLElement): void;
  scroll(by: number): void;
  /** Belongs into `drawn`: measures what is there and keeps in sight what was in sight. */
  settle(): void;
};

const MORE_ROWS = 6;
/** Where our own scrolling has left each place, whichever list did it: any other movement is a person's, and nothing holds him then. */
const left = new WeakMap<Element, number>();

/**
 * Draws of a long list only what can be seen. It has no scroll bar of its own: it follows whatever scrolls around it,
 * a tab, a dialog or a column, so a page never gets a second place to scroll in.
 */
export function long({ life, ground }: { readonly life: Life; readonly ground: Ground }, keys: Live<readonly string[]>, { guess, lid = () => 0, floor = () => 0, more = MORE_ROWS, steers = () => true }: {
  /** How high a row is before it was drawn. */
  readonly guess: Live<number>;
  /** How much of the view is covered by what sticks to its top edge. */
  readonly lid?: () => number;
  /** How much of the view is covered by what sticks to its bottom edge. */
  readonly floor?: () => number;
  readonly more?: number;
  /** Of several lists beside each other in one place only one may move it when heights change. */
  readonly steers?: () => boolean;
}): Long {
  const body = createRef<HTMLElement>(), above = createRef<HTMLElement>(), below = createRef<HTMLElement>();
  const top = state(0), high = state(0), laid = state(0), first = state(0), rest = state(0), names = new WeakMap<Element, string>();
  let heights = new Heights<string>(guess.peek()), guessed = guess.peek(), places = new Map<string, number>(), elements = new Map<string, HTMLElement>();
  let around: readonly HTMLElement[] = [], kept: string | null = null, keptPart: string | null = null, mark: { readonly key: string; readonly y: number } | null = null, settled: readonly string[] | null = null, begun = false;
  let watchAround: Life | null = null, sizesAround: Life | null = null;

  const laidOut = computed(() => {
    const list = keys.value;
    if (guess.value !== guessed) { guessed = guess.value; heights = new Heights(guessed); }
    heights.setKeys(list);
    places = new Map(list.map((key, index) => [key, index]));
    return { list };
  });
  const span = steady<Span>(() => {
    laidOut.value;
    laid.value;
    const [from, to] = seen(heights, top.value, high.value, more);
    return { from, to, above: heights.top(from), below: heights.total - heights.top(to) };
  });

  /** The part of the window in which the body can be seen: every element around it that cuts off takes its share. */
  const view = () => {
    let from = 0, to = ground.win.peek().innerHeight;
    for (const one of around) { const start = one.getBoundingClientRect().top + one.clientTop; from = Math.max(from, start); to = Math.min(to, start + one.clientHeight); }
    return { from, to };
  };
  const syncAround = () => {
    const element = body.current;
    if (!element?.isConnected || !watchAround) return;
    const win = ground.win.peek(), { documentElement, body: page } = win.document, cuts: HTMLElement[] = [];
    for (let up = element.parentElement; up && up !== documentElement && up !== page; up = up.parentElement) if (win.getComputedStyle(up).overflowY !== "visible") cuts.push(up);
    if (cuts.length === around.length && cuts.every((one, at) => one === around[at])) return;
    around = cuts;
    sizesAround?.end();
    sizesAround = watchAround.child();
    for (const one of cuts) sizesAround.size(one, look);
  };
  const look = () => {
    const element = body.current;
    if (!element?.isConnected) return;
    syncAround();
    const { from, to } = view(), box = element.getBoundingClientRect(), y = Math.max(0, Math.min(from - box.top, box.height)), { list } = laidOut.peek();
    batch(() => {
      top.value = y;
      high.value = Math.max(0, to - floor() - Math.max(from, box.top));
      first.value = heights.at(y + lid());
      const end = y + high.peek(), last = heights.at(end);
      const start = heights.top(last), tall = heights.top(last + 1) - start;
      rest.value = last >= list.length - 1 && start + tall <= end + 1 ? list.length : last + (tall ? Math.round(Math.max(0, Math.min(end - start, tall)) / tall * 10) / 10 : 0);
    });
    const key = list[heights.at(y)];
    mark = y > 0 && key !== undefined ? { key, y: heights.top(heights.at(y)) - y } : null;
  };
  /** The nearest place that can scroll takes what it can, the one around it the rest. */
  const scroll = (by: number) => {
    const root = body.current?.ownerDocument.scrollingElement;
    let rest = by;
    for (const one of [...around, ...root ? [root] : []]) {
      if (Math.abs(rest) < 0.5) return;
      const before = one.scrollTop;
      one.scrollTo({ top: before + rest, behavior: "instant" });
      left.set(one, one.scrollTop);
      rest -= one.scrollTop - before;
    }
  };
  /** Moves the view by what the page really shows; heights that were only guessed cannot tell. */
  const reveal = (row: HTMLElement) => {
    const { from, to } = view(), box = row.getBoundingClientRect(), under = from + lid() - box.top, over = box.bottom - (to - floor());
    if (under > 0) scroll(-under); else if (over > 0) scroll(Math.min(over, -under));
  };
  /** Keeps the row in sight. Where the places stand after our own drawing is no movement of a person either. */
  const hold = (row: HTMLElement) => {
    reveal(row);
    for (const one of [...around, row.ownerDocument.scrollingElement]) if (one) left.set(one, one.scrollTop);
  };
  const targetOf = (row: HTMLElement) => keptPart === null ? row : row.querySelector<HTMLElement>(`[data-id="${ground.win.peek().CSS.escape(keptPart)}"]`) ?? row;
  /** Takes the real heights of rows; what one sees stays where it is while those above it change. */
  const learn = (found: readonly (readonly [string, number])[]) => {
    const { changed, moved } = heights.measure(found, heights.at(top.peek()));
    if (!changed) return false;
    laid.value += 1;
    if (moved && top.peek() > 0 && steers()) scroll(moved);
    return true;
  };
  const sizes = life.sizes(entries => {
    if (!learn(entries.flatMap(([element, size]) => { const key = names.get(element); return key === undefined ? [] : [[key, size.height] as const]; }))) return;
    look();
    const row = elements.get(kept ?? "");
    if (row) hold(targetOf(row));
  });
  /** Which rows are in the page now. A new one is measured at once: with a guess, the end of the list would move with every drawing and ask for the next one. */
  const count = () => {
    const now = new Map<string, HTMLElement>(), fresh: (readonly [string, number])[] = [];
    for (const row of body.current!.children as Iterable<HTMLElement> & HTMLCollection) {
      const id = row.dataset.card ?? row.dataset.id;
      if (id === undefined) continue;
      now.set(id, row);
      if (elements.get(id) === row) continue;
      names.set(row, id);
      sizes.add(row);
      fresh.push([id, row.getBoundingClientRect().height]);
    }
    for (const [key, row] of elements) if (now.get(key) !== row) sizes.delete(row);
    elements = now;
    return learn(fresh);
  };
  const begin = () => {
    begun = true;
    life.effect(() => {
      const win = ground.win.value, here = life.child(), { documentElement } = win.document;
      watchAround = here;
      sizesAround = null;
      around = [];
      syncAround();
      here.on(win, "scroll", event => {
        const place = event.target === win.document ? documentElement : event.target as Element;
        if (!place.contains(body.current)) return;
        const was = left.get(place) ?? 0, now = place.scrollTop, shortened = now < was && now >= place.scrollHeight - place.clientHeight - 1;
        if (was !== now && !shortened) { kept = null; keptPart = null; }
        look();
        const row = elements.get(kept ?? "");
        if (row && was !== now) hold(targetOf(row));
      }, { capture: true, passive: true });
      here.on(win, "resize", look);
      return () => { watchAround = null; sizesAround = null; around = []; here.end(); };
    });
    for (const end of [above.current, below.current]) if (end) life.seen(end, seen => { if (seen) look(); });
  };
  return {
    body, above, below, span, first, rest, scroll,
    reveal(element) { syncAround(); hold(element); look(); },
    under: computed(() => top.value > 0),
    index: key => { laidOut.peek(); return places.get(key) ?? -1; },
    top: index => { laidOut.value; laid.value; return heights.top(index); },
    page: (index, way) => { const next = heights.at(Math.max(0, heights.top(index) + way * Math.max(1, high.peek() - lid()))); return next === index ? index + way : next; },
    element: key => elements.get(key),
    go(index, part) {
      const key = laidOut.peek().list[index];
      if (key === undefined) return;
      kept = key;
      keptPart = part ?? null;
      look();
      const row = elements.get(key);
      if (row) { hold(targetOf(row)); look(); return; }
      const from = top.peek() + lid(), to = top.peek() + high.peek(), y = heights.top(index), end = heights.top(index + 1);
      if (y < from) scroll(y - from); else if (end > to) scroll(Math.min(end - to, y - from));
      look();
      laid.value += 1;
    },
    settle() {
      if (!body.current) return;
      if (!begun) begin();
      const { list } = laidOut.peek(), was = mark, other = settled !== list;
      if (settled && other && was && steers()) {
        const index = places.get(was.key);
        if (index !== undefined) { const off = heights.top(index) - was.y - top.peek(); if (Math.abs(off) >= 1) scroll(off); }
      }
      settled = list;
      if (count() || other) look();
      const row = elements.get(kept ?? "");
      if (row) hold(targetOf(row));
    },
  };
}
