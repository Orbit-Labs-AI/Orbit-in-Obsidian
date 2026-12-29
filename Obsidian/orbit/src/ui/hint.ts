import { untracked } from "@preact/signals";
import type { Ground, Live } from "./component.ts";
import { openLayer, type Layer } from "./layers.ts";
import type { End, Life } from "./life.ts";
import type { Turn } from "./names.ts";
import type { Side } from "./place.ts";

const REST_MS = 450;
/** Long enough that a pointer on its way past brings up nothing. */
const SOON_MS = 120;
/** Over the gap between a part and its hint a pointer is still on its way. */
const NEAR_PX = 6;

export type Hint = {
  /** The part of the element that the hint is about; without it the element itself. */
  readonly at?: (target: Element) => HTMLElement | null;
  /** Asked when the hint is due; null means there is nothing to tell. */
  readonly text: (part: HTMLElement) => string | null;
  readonly side?: () => Side;
  /** It is the name of a sign that has no word beside it, so a pointer need not wait for it. */
  readonly soon?: true;
  /** A press shows it at once. For what cannot be used now this is always so, because the press itself does nothing. */
  readonly press?: true;
  /** For an action that takes turns with others: it says nothing while another one has the turn, and speaks again when that is over. */
  readonly turn?: Live<Turn>;
};

/**
 * Tells more when a pointer rests on a part, a finger is held on it or the keyboard comes to it. It stays while the pointer is on it,
 * but never takes a press from what lies below, and after a finger it stays until the next press.
 */
export function hint(ground: Ground, owner: Life, element: HTMLElement, { at = () => element, text, side = () => "below", soon, press, turn }: Hint): End {
  const life = owner.child(), pointed = soon ? SOON_MS : REST_MS;
  let layer: Layer | null = null, waits: End | null = null, follows: End | null = null, near: HTMLElement | null = null;
  const stop = () => {
    waits?.();
    follows?.();
    layer?.close();
    waits = follows = layer = near = null;
  };
  const show = (part: HTMLElement) => {
    const words = text(part);
    if (words) layer = openLayer(ground, life, { kind: "hint", anchor: part, side: side(), draw: () => text(part) ?? words });
  };
  const come = (target: Element | null, wait: number) => {
    const part = target && at(target);
    if (part === near) return;
    stop();
    near = part;
    if (part) { if (wait) waits = life.after(wait, () => show(part)); else show(part); }
  };
  const over = ({ clientX, clientY }: PointerEvent) => {
    if (!layer?.open) return false;
    const { left, right, top, bottom } = layer.element.getBoundingClientRect();
    return clientX > left - NEAR_PX && clientX < right + NEAR_PX && clientY > top - NEAR_PX && clientY < bottom + NEAR_PX;
  };
  const follow = () => {
    const win = ground.win.peek(), ends = [
      life.on(win, "pointermove", event => { if (over(event)) return; stop(); if (element.contains(event.target as Node)) come(event.target as Element, pointed); }, { capture: true, passive: true }),
      life.on(win.document.documentElement, "pointerleave", stop),
    ];
    return () => { for (const end of ends) end(); };
  };
  const focused = () => { const { activeElement } = element.ownerDocument; return activeElement && element.contains(activeElement) && activeElement.matches(":focus-visible") ? activeElement : null; };
  /** The pointer is gone; what the keyboard has reached still speaks. */
  const leave = () => { const still = focused(); if (still && layer?.open && at(still) === near) return; stop(); if (still) come(still, 0); };
  life.own(stop);
  if (turn) life.effect(() => { const now = turn.value; untracked(() => { if (now === "taken") stop(); if (now === "mine") come(element, focused() ? 0 : pointed); }); });
  life.on(element, "pointerover", event => { if (event.pointerType !== "mouse") return; if (over(event)) follows ??= follow(); else come(event.target as Element, pointed); });
  life.on(element, "pointerleave", event => { if (event.pointerType !== "mouse" && layer?.open) return; if (over(event)) follows ??= follow(); else leave(); });
  life.on(element, "pointerdown", event => { stop(); if (event.pointerType !== "mouse") come(event.target as Element, REST_MS); });
  life.on(element, "pointercancel", stop);
  life.on(element, "click", event => {
    const part = at(event.target as Element);
    if (!part || !press && part.getAttribute("aria-disabled") !== "true") return;
    stop();
    come(part, 0);
  });
  life.on(element, "focusin", event => { if ((event.target as Element).matches(":focus-visible")) come(event.target as Element, 0); });
  life.on(element, "focusout", stop);
  return () => life.end();
}

/** A single line is cut at its end alone: the ground of a word that can be changed is higher than the line and says nothing. */
export const isCut = (part: HTMLElement) => part.scrollWidth > part.clientWidth + 1 || part.scrollHeight > part.clientHeight + 1 && part.ownerDocument.defaultView!.getComputedStyle(part).whiteSpace !== "nowrap";
