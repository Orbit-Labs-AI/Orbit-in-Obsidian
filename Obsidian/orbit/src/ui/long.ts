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
  readonly scroller: Live<HTMLElement | null>;
  drawn(focused: number): { readonly index: number; readonly away: number | null }[];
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
  go(index: number, part?: string, align?: "start" | "end"): void;
  release(): void;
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
export function long({ life, ground }: { readonly life: Life; readonly ground: Ground }, keys: Live<readonly string[]>, { guess, lid = () => 0, floor = () => 0, followEnd, more = MORE_ROWS, steers = () => true }: {
  /** How high a row is before it was drawn. */
  readonly guess: Live<number>;
  /** How much of the view is covered by what sticks to its top edge. */
  readonly lid?: () => number;
  /** How much of the view is covered by what sticks to its bottom edge. */
  readonly floor?: () => number;
  readonly followEnd?: (top: number, height: number, total: number) => boolean;
  readonly more?: number;
  /** Of several lists beside each other in one place only one may move it when heights change. */
  readonly steers?: () => boolean;
}): Long {
  const body = createRef<HTMLElement>(), above = createRef<HTMLElement>(), below = createRef<HTMLElement>();
  const scroller = state<HTMLElement | null>(null);
  const top = state(0), stuck = state(0), high = state(0), laid = state(0), first = state(0), rest = state(0), names = new WeakMap<Element, string>();
  let heights = new Heights<string>(guess.peek()), guessed = guess.peek(), places = new Map<string, number>(), elements = new Map<string, HTMLElement>();
  let kept: { key: string; part?: string | undefined; align?: "start" | "end" | undefined } | null = null;
  let around: readonly HTMLElement[] = [], mark: { readonly key: string; readonly y: number } | null = null, settled: readonly string[] | null = null, begun = false;
  let watchAround: Life | null = null, sizesAround: Life | null = null;

  const laidOut = computed(() => {
    const list = keys.value;
    if (guess.value !== guessed) { guessed = guess.value; heights = new Heights(guessed); }
    const next = new Map(list.map((key, index) => [key, index]));
    if (mark && !next.has(mark.key) && settled) {
      const start = places.get(mark.key) ?? -1;
      const index = settled.findIndex((key, i) => i > start && next.has(key));
      mark = index < 0 ? null : { key: settled[index]!, y: heights.top(index) - top.peek() };
    }
    heights.setKeys(list);
    places = next;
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
    const win = ground.win.peek();
    let from = 0, to = win.innerHeight;
    for (const one of around) {
      const start = one.getBoundingClientRect().top + one.clientTop;
      from = Math.max(from, start + (parseFloat(win.getComputedStyle(one).scrollPaddingTop) || 0));
      to = Math.min(to, start + one.clientHeight);
    }
    return { from, to };
  };
  const syncAround = () => {
    const element = body.current;
    if (!element?.isConnected || !watchAround) return;
    const win = ground.win.peek(), { documentElement, body: page } = win.document, cuts: HTMLElement[] = [];
    for (let up = element.parentElement; up && up !== documentElement && up !== page; up = up.parentElement) if (win.getComputedStyle(up).overflowY !== "visible") cuts.push(up);
    if (scroller.peek() && cuts.length === around.length && cuts.every((one, at) => one === around[at])) return;
    scroller.value = cuts.find(one => ["auto", "scroll"].includes(win.getComputedStyle(one).overflowY)) ?? documentElement;
    if (around.length) for (const one of cuts) left.set(one, one.scrollTop);
    around = cuts;
    sizesAround?.end();
    sizesAround = watchAround.child();
    for (const one of cuts) sizesAround.size(one, refresh);
  };
  const look = () => {
    const element = body.current;
    if (!element?.isConnected) return;
    syncAround();
    const win = ground.win.peek(), scrollEl = scroller.peek();
    const { from, to } = view(), box = element.getBoundingClientRect(), y = Math.max(0, Math.min(from - box.top, box.height)), { list } = laidOut.peek();
    const stick = scrollEl && scrollEl !== win.document.documentElement
      ? scrollEl.getBoundingClientRect().top + scrollEl.clientTop + (parseFloat(win.getComputedStyle(scrollEl).scrollPaddingTop) || 0)
      : from;
    const scrolled = Math.max(0, Math.min(stick - box.top, box.height));
    batch(() => {
      top.value = y;
      stuck.value = scrolled;
      high.value = Math.max(0, to - floor() - Math.max(from, box.top));
      first.value = heights.at(scrolled + lid());
      const end = y + high.peek(), last = heights.at(end);
      const start = heights.top(last), tall = heights.top(last + 1) - start;
      rest.value = last >= list.length - 1 && start + tall <= end + 1 ? list.length : last + (tall ? Math.round(Math.max(0, Math.min(end - start, tall)) / tall * 10) / 10 : 0);
    });
    const anchor = heights.at(scrolled + 1), key = list[anchor];
    mark = scrolled > 0 && key !== undefined ? { key, y: heights.top(anchor) - scrolled } : null;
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
  const restore = () => {
    if (!kept || !body.current) return;
    const { key, part, align } = kept, index = places.get(key);
    if (index === undefined) { kept = null; return; }
    const row = elements.get(key);
    if (row && !align) {
      hold(part === undefined ? row : row.querySelector<HTMLElement>(`[data-id="${ground.win.peek().CSS.escape(part)}"]`) ?? row);
      return;
    }
    const box = body.current.getBoundingClientRect(), measured = row?.getBoundingClientRect(), { from, to } = view();
    const start = (measured?.top ?? box.top + heights.top(index)) - from - lid();
    const end = (measured?.bottom ?? box.top + heights.top(index + 1)) - to + floor();
    if (align === "end") scroll(Math.max(0, end));
    else if (align === "start") scroll(Math.min(start, Math.max(0, box.bottom - to + floor())));
    else if (start < 0) scroll(start);
    else if (end > 0) scroll(Math.min(start, end));
  };
  const refresh = () => {
    look();
    if (kept) { restore(); look(); }
  };
  /** Takes the real heights of rows; what one sees stays where it is while those above it change. */
  const learn = (found: readonly (readonly [string, number])[]) => {
    const { changed, moved } = heights.measure(found, heights.at(stuck.peek() + 1));
    if (!changed) return false;
    laid.value += 1;
    if (moved && stuck.peek() > 0 && steers()) scroll(moved);
    return true;
  };
  const sizes = life.sizes(entries => {
    if (!learn(entries.flatMap(([element, size]) => { const key = names.get(element); return key === undefined ? [] : [[key, size.height] as const]; }))) return;
    refresh();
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
        look();
        if (place !== documentElement && !around.includes(place as HTMLElement)) return;
        const was = left.get(place), now = place.scrollTop;
        const shortened = was !== undefined && now < was && now >= place.scrollHeight - place.clientHeight - 1;
        if (was === now) return;
        if (shortened) { restore(); return; }
        left.delete(place);
        const last = laidOut.peek().list.at(-1);
        kept = followEnd?.(top.peek(), high.peek(), heights.total) && last !== undefined ? { key: last, align: "end" } : null;
      }, { capture: true, passive: true });
      here.on(win, "resize", refresh);
      return () => { watchAround = null; sizesAround = null; around = []; here.end(); };
    });
    for (const end of [above.current, below.current]) if (end) life.seen(end, seen => { if (seen) look(); });
  };
  return {
    body, above, below, span, first, rest, scroll, scroller,
    drawn(focused) {
      const { from, to } = span.value, count = laidOut.peek().list.length;
      const here = Array.from({ length: to - from }, (_, at) => ({ index: from + at, away: null as number | null }));
      if (focused >= 0 && focused < from) here.unshift({ index: focused, away: heights.top(focused) });
      if (focused >= to && focused < count) here.push({ index: focused, away: heights.top(focused) });
      return here;
    },
    reveal(element) { syncAround(); hold(element); look(); },
    under: computed(() => stuck.value > 0),
    index: key => { laidOut.peek(); return places.get(key) ?? -1; },
    top: index => { laidOut.value; laid.value; return heights.top(index); },
    page: (index, way) => { const next = heights.at(Math.max(0, heights.top(index) + way * Math.max(1, high.peek() - lid()))); return next === index ? index + way : next; },
    element: key => elements.get(key),
    release() { kept = null; },
    go(index, part, align) {
      const key = laidOut.peek().list[index];
      if (key === undefined) return;
      kept = { key, part, align };
      refresh();
    },
    settle() {
      if (!body.current) return;
      if (!begun) begin();
      const { list } = laidOut.peek(), was = mark, other = settled !== list;
      if (settled && other && was && steers()) {
        const index = places.get(was.key);
        if (index !== undefined) { const off = heights.top(index) - was.y - stuck.peek(); if (Math.abs(off) >= 1) scroll(off); }
      }
      settled = list;
      if (count() || other || kept) refresh();
    },
  };
}
