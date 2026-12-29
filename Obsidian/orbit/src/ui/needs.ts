import type { RefObject } from "preact";
import { state, type Live } from "./component.ts";
import { assertFacts, type Fact, type Row } from "./entries.ts";
import type { Host } from "./host.ts";
import type { Life } from "./life.ts";
import type { NonEmptyWords } from "./words.ts";

/** The letters of a page where nobody has changed the size of the text: what is given in pixels is meant for them. */
export const TEXT_PX = 14;
export type Needs = {
  /** In letters: as wide as the widest entry that was seen, and never wider than the fact says. */
  widthOf(fact: Fact<Row>): number;
  /** Belongs into `drawn`: looks at the cells that are marked with `data-fact`. */
  measure(): void;
};

/** The facts as their owner wrote them, each with words that are not blank in either language. */
export type CheckedFacts<T, F extends readonly Fact<T>[]> = {
  readonly [I in keyof F]: F[I] extends Fact<T> ? Omit<F[I], "name"> & { readonly name: NonEmptyWords<F[I]["name"]> } : F[I];
};

/** Columns take no more than their entries need, so the name gets the rest. They only grow while one scrolls, and begin anew in another language. */
export function needing({ life, host }: { readonly life: Life; readonly host: Host }, root: RefObject<HTMLElement | null>, em: Live<number>, facts: () => readonly Fact<Row>[], more = 0): Needs {
  assertFacts(facts(), "needs.facts");
  const needs = state<Readonly<Record<string, number>>>({});
  life.effect(() => { host.language.value; needs.value = {}; });
  return {
    widthOf: fact => Math.min(fact.width / TEXT_PX, needs.value[fact.id] ?? Infinity),
    measure() {
      const found: Record<string, number> = { ...needs.peek() }, size = em.peek();
      for (const cell of root.current?.querySelectorAll<HTMLElement>("[data-fact]") ?? []) {
        const id = cell.dataset.fact!, range = cell.ownerDocument.createRange();
        range.selectNodeContents(cell);
        const { width, height } = range.getBoundingClientRect();
        /** A cell that has wrapped would like to be wider than it is; how much nobody knows, so its column gets all that it may have. */
        const need = height > size * 2.2 ? (facts().find(fact => fact.id === id)?.width ?? 0) / TEXT_PX : Math.ceil(width / size * 8 + 1) / 8 + more;
        if (width && need > (found[id] ?? 0)) found[id] = need;
      }
      if (Object.keys(found).some(id => found[id] !== needs.peek()[id])) needs.value = found;
    },
  };
}
