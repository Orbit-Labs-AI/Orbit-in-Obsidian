import { batch, computed } from "@preact/signals";
import { createRef, type RefObject } from "preact";
import { state, type Ground, type Live } from "./component.ts";
import type { Life } from "./life.ts";
import { Heights, seen } from "./rows.ts";
import { steady } from "./steady.ts";

/** Which rows are drawn, and the space that the others take. */
export type Span = { readonly from: number; readonly to: number; readonly above: number; readonly below: number };
export type Long = {
  readonly body: RefObject<HTMLElement | null>;
  /** The first and the last child of the body: they are as high as the rows that are not drawn. */
  readonly above: RefObject<HTMLElement | null>;
  readonly below: RefObject<HTMLElement | null>;
  readonly span: Live<Span>;
  /** The first row that nothing covers. */
  readonly first: Live<number>;
  /** Whether rows lie above what can be seen. */
  readonly under: Live<boolean>;
  index(key: string): number;
  top(index: number): number;
  /** The row that lies one view further down or up. */
  page(index: number, way: 1 | -1): number;
  element(key: string): HTMLElement | undefined;
  /** Scrolls until the row can be seen, also when it is not drawn yet, and keeps it there until a person scrolls. */
  go(index: number): void;
  scroll(by: number): void;
  /** Belongs into `drawn`: measures what is there and keeps in sight what was in sight. */
  settle(): void;
};

const MORE_ROWS = 6;

/**
 * Draws of a long list only what can be seen. It has no scroll bar of its own: it follows whatever scrolls around it,
 * a tab, a dialog or a column, so a page never gets a second place to scroll in.
 */
export function long({ life, ground }: { readonly life: Life; readonly ground: Ground }, keys: Live<readonly string[]>, { guess, lid = () => 0, more = MORE_ROWS }: {
  /** How high a row is before it was drawn. */
  readonly guess: Live<number>;
  /** How much of the view is covered by what sticks to its edge. */
  readonly lid?: () => number;
  readonly more?: number;
}): Long {
  const body = createRef<HTMLElement>(), above = createRef<HTMLElement>(), below = createRef<HTMLElement>();
  const top = state(0), high = state(0), laid = state(0), first = state(0), names = new WeakMap<Element, string>();
  let heights = new Heights<string>(guess.peek()), guessed = guess.peek(), places = new Map<string, number>(), elements = new Map<string, HTMLElement>();
  let around: readonly HTMLElement[] = [], kept: string | null = null, mark: { readonly key: string; readonly y: number } | null = null, settled: readonly string[] | null = null, begun = false;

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
  const look = () => {
    const element = body.current;
    if (!element?.isConnected) return;
    const { from, to } = view(), box = element.getBoundingClientRect(), y = Math.max(0, Math.min(from - box.top, box.height)), { list } = laidOut.peek();
    batch(() => {
      top.value = y;
      high.value = Math.max(0, to - Math.max(from, box.top));
      first.value = heights.at(y + lid());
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
      rest -= one.scrollTop - before;
    }
  };
  /** Moves the view by what the page really shows; heights that were only guessed cannot tell. */
  const reveal = (row: HTMLElement) => {
    const { from, to } = view(), box = row.getBoundingClientRect(), under = from + lid() - box.top, over = box.bottom - to;
    if (under > 0) scroll(-under); else if (over > 0) scroll(Math.min(over, -under));
  };
  /** Takes the real heights of rows; what one sees stays where it is while those above it change. */
  const learn = (found: readonly (readonly [string, number])[]) => {
    const { changed, moved } = heights.measure(found, heights.at(top.peek()));
    if (!changed) return false;
    laid.value += 1;
    if (moved && top.peek() > 0) scroll(moved);
    return true;
  };
  const sizes = life.sizes(entries => {
    if (!learn(entries.flatMap(([element, size]) => { const key = names.get(element); return key === undefined ? [] : [[key, size.height] as const]; }))) return;
    look();
    const row = elements.get(kept ?? "");
    if (row) reveal(row);
  });
  /** Which rows are in the page now. A new one is measured at once: with a guess, the end of the list would move with every drawing and ask for the next one. */
  const count = () => {
    const now = new Map<string, HTMLElement>(), fresh: (readonly [string, number])[] = [];
    for (const row of body.current!.children as Iterable<HTMLElement> & HTMLCollection) {
      const { id } = row.dataset;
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
      const win = ground.win.value, here = life.child(), cuts: HTMLElement[] = [], { documentElement, body: page } = win.document;
      for (let up = body.current?.parentElement; up && up !== documentElement && up !== page; up = up.parentElement) if (win.getComputedStyle(up).overflowY !== "visible") cuts.push(up);
      around = cuts;
      here.on(win, "scroll", event => { if ((event.target as Node).contains(body.current)) look(); }, { capture: true, passive: true });
      here.on(win, "resize", look);
      for (const type of ["wheel", "pointerdown", "touchmove"] as const) here.on(win, type, () => { kept = null; }, { capture: true, passive: true });
      for (const one of cuts) here.size(one, look);
      return () => here.end();
    });
    for (const end of [above.current, below.current]) if (end) life.seen(end, seen => { if (seen) look(); });
  };
  return {
    body, above, below, span, first, scroll,
    under: computed(() => top.value > 0),
    index: key => { laidOut.peek(); return places.get(key) ?? -1; },
    top: index => { laidOut.value; laid.value; return heights.top(index); },
    page: (index, way) => { const next = heights.at(Math.max(0, heights.top(index) + way * (high.peek() - lid()))); return next === index ? index + way : next; },
    element: key => elements.get(key),
    go(index) {
      const key = laidOut.peek().list[index];
      if (key === undefined) return;
      kept = key;
      look();
      const from = top.peek() + lid(), to = top.peek() + high.peek(), y = heights.top(index), end = heights.top(index + 1);
      if (y < from) scroll(y - from); else if (end > to) scroll(Math.min(end - to, y - from));
      look();
      laid.value += 1;
    },
    settle() {
      if (!body.current) return;
      if (!begun) begin();
      const { list } = laidOut.peek(), was = mark, other = settled !== list;
      if (settled && other && was) {
        const index = places.get(was.key);
        if (index !== undefined) { const off = heights.top(index) - was.y - top.peek(); if (Math.abs(off) >= 1) scroll(off); }
      }
      settled = list;
      if (count() || other) look();
      const row = elements.get(kept ?? "");
      if (row) reveal(row);
    },
  };
}
