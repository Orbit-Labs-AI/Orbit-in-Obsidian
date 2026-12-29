import type { TargetedMouseEvent, TargetedPointerEvent } from "preact";
import { clamp } from "./charts.ts";
import { state } from "./component.ts";
import { composing } from "./layers.ts";

type Plot<T> = {
  readonly items: readonly T[];
  readonly frozen: boolean;
  start(): number;
  hit(el: Element, clientX: number): number;
  readonly pick: ((item: T, index: number) => void) | undefined;
};

export class ChartCursor {
  readonly #active = state<number | null>(null);

  index(count: number) {
    const index = this.#active.value;
    return index !== null && index < count ? index : null;
  }

  move(index: number | null) { this.#active.value = index; }

  controls<T>({ items, frozen, start, hit, pick }: Plot<T>) {
    if (frozen || !items.length) return {};
    const last = items.length - 1;
    const current = () => this.#active.peek() ?? start();
    const select = (index: number) => {
      this.move(index);
      const item = items[index];
      if (item !== undefined) pick?.(item, index);
    };
    const scrub = (event: TargetedPointerEvent<Element>) => {
      if (event.type === "pointermove" && event.pointerType !== "mouse" && event.buttons === 0 && event.pointerType !== "touch") return;
      this.move(hit(event.currentTarget, event.clientX));
    };
    return {
      tabIndex: 0,
      onFocus: () => this.move(current()),
      onBlur: () => this.move(null),
      onPointerMove: scrub,
      onPointerDown: scrub,
      onPointerLeave: (event: PointerEvent) => { if (event.pointerType === "mouse") this.move(null); },
      onClick: (event: TargetedMouseEvent<Element>) => select(event.detail > 0 ? hit(event.currentTarget, event.clientX) : current()),
      onKeyDown: (event: KeyboardEvent) => {
        if (composing(event) || event.altKey || event.ctrlKey || event.metaKey) return;
        const index = current();
        if (event.key === "ArrowLeft") this.move(clamp(index - 1, 0, last));
        else if (event.key === "ArrowRight") this.move(clamp(index + 1, 0, last));
        else if (event.key === "Home") this.move(0);
        else if (event.key === "End") this.move(last);
        else if (event.key === "Enter") { event.preventDefault(); select(index); return; }
        else return;
        event.preventDefault();
      },
    };
  }
}
