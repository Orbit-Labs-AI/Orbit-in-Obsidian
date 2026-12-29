import type { Given, Point } from "./declare.ts";
import type { Caller } from "./gate.ts";
import type { Item } from "./orbit.ts";
import { slot } from "./slot.ts";
import { freeze } from "./store/table.ts";

type Token = Pick<Given, "to">;
const sizes = (all: Iterable<{ size: number }>): number => [...all].reduce((sum, one) => sum + one.size, 0);

/** What the modules that are on give to each point, and who lists it. */
export class Points {
  readonly #given = new Map<Point, Map<Token, Item<any, any>>>();
  readonly #watching = new Map<Point, Set<(from?: Caller) => void>>();

  get gifts(): number { return sizes(this.#given.values()); }
  get watching(): number { return sizes(this.#watching.values()); }
  has(gift: Given): boolean { return this.#given.get(gift.to)?.has(gift) ?? false; }
  watched(point: Point): boolean { return this.#watching.has(point); }

  items(point: Point): readonly Item<any, any>[] {
    return freeze([...this.#given.get(point)?.values() ?? []].sort((a, b) =>
      (a.order ?? Infinity) !== (b.order ?? Infinity) ? (a.order ?? Infinity) - (b.order ?? Infinity) : a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }

  place(gift: Token, item: Item<any, any>, from?: Caller): void {
    slot(this.#given, gift.to, () => new Map()).set(gift, item);
    this.#tell(gift.to, from);
  }

  take(gift: Token): void {
    const all = this.#given.get(gift.to);
    if (!all?.delete(gift)) return;
    if (!all.size) this.#given.delete(gift.to);
    this.#tell(gift.to);
  }

  watch(point: Point, tell: (from?: Caller) => void, signal: AbortSignal): void {
    const all = slot(this.#watching, point, () => new Set());
    all.add(tell);
    signal.addEventListener("abort", () => { all.delete(tell); if (!all.size) this.#watching.delete(point); }, { once: true });
  }

  #tell(point: Point, from?: Caller): void { for (const tell of this.#watching.get(point) ?? []) tell(from); }
  tellAll(): void { for (const point of this.#watching.keys()) this.#tell(point); }
}
