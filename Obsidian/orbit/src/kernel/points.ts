import type { Given, Point } from "./declare.ts";
import type { Item } from "./orbit.ts";
import { slot } from "./slot.ts";
import { freeze } from "./store/table.ts";

const sizes = (all: Iterable<{ size: number }>): number => [...all].reduce((sum, one) => sum + one.size, 0);

/** What the modules that are on give to each point, who lists it, and which of it stands on a screen. */
export class Points {
  readonly #given = new Map<Point, Map<Given, Item<any, any>>>();
  readonly #watching = new Map<Point, Set<() => void>>();
  readonly #shown = new Map<Given, Set<AbortController>>();

  get gifts(): number { return sizes(this.#given.values()); }
  get watching(): number { return sizes(this.#watching.values()); }
  has(gift: Given): boolean { return this.#given.get(gift.to)?.has(gift) ?? false; }
  watched(point: Point): boolean { return this.#watching.has(point); }

  items(point: Point): readonly Item<any, any>[] {
    return freeze([...this.#given.get(point)?.values() ?? []].sort((a, b) =>
      (a.order ?? Infinity) !== (b.order ?? Infinity) ? (a.order ?? Infinity) - (b.order ?? Infinity) : a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }

  place(gift: Given, item: Item<any, any>): void {
    slot(this.#given, gift.to, () => new Map()).set(gift, item);
    this.#tell(gift.to);
  }

  /** Takes a gift back and closes every screen it stands on. */
  take(gift: Given): void {
    const all = this.#given.get(gift.to);
    if (!all?.delete(gift)) return;
    if (!all.size) this.#given.delete(gift.to);
    const open = this.#shown.get(gift);
    this.#shown.delete(gift);
    for (const end of open ?? []) end.abort();
    this.#tell(gift.to);
  }

  /** The life of a screen that shows a gift: it also ends when the gift is taken back. */
  screen(gift: Given, until: AbortSignal): AbortSignal {
    const end = new AbortController(), life = AbortSignal.any([until, end.signal]), open = slot(this.#shown, gift, () => new Set());
    open.add(end);
    life.addEventListener("abort", () => { open.delete(end); if (!open.size) this.#shown.delete(gift); }, { once: true });
    return life;
  }

  watch(point: Point, tell: () => void, signal: AbortSignal): void {
    const all = slot(this.#watching, point, () => new Set());
    all.add(tell);
    signal.addEventListener("abort", () => { all.delete(tell); if (!all.size) this.#watching.delete(point); }, { once: true });
  }

  #tell(point: Point): void { for (const tell of this.#watching.get(point) ?? []) tell(); }
  tellAll(): void { for (const point of this.#watching.keys()) this.#tell(point); }
}
