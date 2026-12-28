import { batch } from "@preact/signals";
import type { RefObject } from "preact";
import { state, type Ground, type Live } from "./component.ts";
import type { Life } from "./life.ts";

export type Filling = {
  /** The size of the text here, in pixels. */
  readonly em: Live<number>;
  /** How wide the place is, in letters. */
  readonly room: Live<number>;
  /** In pixels. */
  readonly high: Live<number>;
  /** Begins to measure; belongs into the first `drawn`. */
  watch(): void;
  /** Measures again, for whoever sees the text change its size: the place itself stays as wide then. */
  measure(): void;
};

/**
 * For what scrolls inside itself: as high as what can be seen from its place on, so that the page around it does not scroll as well.
 * Far down on a page it takes most of a view.
 */
export function filling({ life, ground }: { readonly life: Life; readonly ground: Ground }, root: RefObject<HTMLElement | null>, least: number): Filling {
  const em = state(16), room = state(0), high = state(0);
  const measure = () => {
    const at = root.current, win = ground.win.peek(), { body, documentElement } = win.document;
    if (!at) return;
    let around: HTMLElement | null = at.parentElement;
    while (around && around !== body && around !== documentElement && win.getComputedStyle(around).overflowY === "visible") around = around.parentElement;
    const place = around === body || around === documentElement ? null : around, size = parseFloat(win.getComputedStyle(at).fontSize), box = at.getBoundingClientRect();
    const view = place?.clientHeight ?? win.innerHeight, offset = place ? box.top - place.getBoundingClientRect().top + place.scrollTop : box.top + win.scrollY;
    const left = view - offset - (place ? parseFloat(win.getComputedStyle(place).paddingBlockEnd) || 0 : 0);
    batch(() => { em.value = size; room.value = Math.floor(box.width / size * 10) / 10; high.value = Math.round(Math.max(least * size, left >= view * 0.4 ? left : view * 0.8)); });
  };
  return {
    em, room, high, measure,
    watch() {
      if (!root.current) return;
      life.size(root.current, measure);
      life.effect(() => { const win = ground.win.value; measure(); return life.on(win, "resize", measure); });
      life.moved(root.current, measure);
    },
  };
}
