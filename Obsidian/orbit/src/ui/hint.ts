import { untracked } from "@preact/signals";
import type { Ground, Live } from "./component.ts";
import { openLayer, type Layer } from "./layers.ts";
import type { End, Life } from "./life.ts";
import type { Turn } from "./names.ts";
import type { Side } from "./place.ts";

const REST_MS = 450;

export type Hint = {
  /** The part of the element that the hint is about; without it the element itself. */
  readonly at?: (target: Element) => HTMLElement | null;
  /** Asked when the hint is due; null means there is nothing to tell. */
  readonly text: (part: HTMLElement) => string | null;
  readonly side?: () => Side;
  /** For an action that takes turns with others: it says nothing while another one has the turn, and speaks again when that is over. */
  readonly turn?: Live<Turn>;
};

/** Tells more when a pointer rests on a part, a finger is held on it or the keyboard comes to it. */
export function hint(ground: Ground, owner: Life, element: HTMLElement, { at = () => element, text, side = () => "below", turn }: Hint): End {
  const life = owner.child();
  let layer: Layer | null = null, waits: End | null = null, near: HTMLElement | null = null;
  const stop = () => { waits?.(); waits = null; near = null; layer?.close(); layer = null; };
  const show = (part: HTMLElement) => {
    const words = text(part);
    if (words) layer = openLayer(ground, life, { kind: "hint", anchor: part, side: side(), draw: () => words });
  };
  const come = (target: EventTarget | null, wait: boolean) => {
    const part = target ? at(target as Element) : null;
    if (part === near) return;
    stop();
    near = part;
    if (part) { if (wait) waits = life.after(REST_MS, () => show(part)); else show(part); }
  };
  const focused = () => { const { activeElement } = element.ownerDocument; return activeElement && element.contains(activeElement) && activeElement.matches(":focus-visible") ? activeElement : null; };
  /** The pointer is gone; what the keyboard has reached still speaks. */
  const leave = () => { const still = focused(); if (still && layer?.open && at(still) === near) return; stop(); if (still) come(still, false); };
  life.own(stop);
  if (turn) life.effect(() => { const now = turn.value; untracked(() => { if (now === "taken") stop(); if (now === "mine") come(element, !focused()); }); });
  life.on(element, "pointerover", event => { if (event.pointerType === "mouse") come(event.target, true); });
  life.on(element, "pointerleave", leave);
  life.on(element, "pointerdown", event => { stop(); if (event.pointerType !== "mouse") come(event.target, true); });
  life.on(element, "pointercancel", stop);
  life.on(element, "focusin", event => { if ((event.target as Element).matches(":focus-visible")) come(event.target, false); });
  life.on(element, "focusout", stop);
  return () => life.end();
}

export const isCut = (part: HTMLElement) => part.scrollWidth > part.clientWidth + 1 || part.scrollHeight > part.clientHeight + 1;
