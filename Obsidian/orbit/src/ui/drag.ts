import type { Ground } from "./component.ts";
import { claimKeys } from "./layers.ts";
import type { End, Life } from "./life.ts";

export type Drag = {
  move(dx: number, dy: number, event: PointerEvent): void;
  /** With the event that let go: it proves that a person did it. */
  drop(event: PointerEvent): void;
  /** Escape, a lost pointer or the end of the owner: everything goes back. */
  cancel(): void;
};

const SLACK_PX = 4, HOLD_MS = 350;

/**
 * One gesture for mouse, pen and finger. A finger that should also scroll has to rest first (`hold`).
 * `start` is asked when the pointer has really moved; null leaves the event to others.
 */
export function drag(ground: Ground, life: Life, handle: HTMLElement, start: (event: PointerEvent, life: Life, direction: { dx: number; dy: number }) => Drag | null, { hold = false } = {}): End {
  let running: Life | null = null;
  const own = life.child();
  own.own(() => running?.end());
  let pulling = false;
  own.on(handle, "touchmove", event => { if (pulling && event.cancelable) event.preventDefault(); }, { passive: false });
  own.on(handle, "pointerdown", down => {
    if (running || down.button !== 0 || !down.isPrimary) return;
    const waits = hold && down.pointerType === "touch", startWin = ground.win.peek();
    let drag: Drag | null = null;
    const one = running = own.child();
    one.own(() => { running = null; pulling = false; if (drag) { const ended = drag; drag = null; ended.cancel(); } });
    one.effect(() => { if (ground.win.value !== startWin) one.end(); });
    one.on(startWin, "pagehide", () => one.end());
    const begin = (dx = 0, dy = 0) => {
      if (!handle.isConnected || ground.win.peek() !== startWin) return one.end();
      drag = start(down, one, { dx, dy });
      if (!drag) return one.end();
      pulling = down.pointerType === "touch";
      handle.setPointerCapture(down.pointerId);
      one.on(view, "dragstart", event => event.preventDefault());
      /** A finger is held by the part it came down on: that one losing it to the handle bubbles up to here as well. */
      one.on(handle, "lostpointercapture", event => { if (event.target === handle && event.pointerId === down.pointerId) one.end(); });
      one.own(() => { if (handle.hasPointerCapture(down.pointerId)) handle.releasePointerCapture(down.pointerId); });
      claimKeys(ground, one, event => { if (event.key === "Escape") one.end(); return event.key === "Escape"; });
    };
    if (waits) one.after(HOLD_MS, begin);
    const view = handle.ownerDocument;
    one.on(view, "pointermove", event => {
      if (event.pointerId !== down.pointerId) return;
      const dx = event.clientX - down.clientX, dy = event.clientY - down.clientY;
      if (!drag) {
        if (Math.hypot(dx, dy) < SLACK_PX) return;
        if (waits) return one.end();
        begin(dx, dy);
      }
      drag?.move(dx, dy, event);
    });
    one.on(view, "pointerup", event => {
      if (event.pointerId !== down.pointerId) return;
      const ended = drag;
      drag = null;
      one.end();
      if (!ended) return;
      swallowClick(own, view);
      ended.drop(event);
    });
    one.on(view, "pointercancel", event => { if (event.pointerId === down.pointerId) one.end(); });
  });
  return () => own.end();
}

/** A drag that ends above its own handle would count as a click as well. */
function swallowClick(life: Life, view: Document) {
  const once = life.child();
  once.on(view, "click", event => { event.preventDefault(); event.stopPropagation(); once.end(); }, { capture: true });
  once.after(0, () => once.end());
}
