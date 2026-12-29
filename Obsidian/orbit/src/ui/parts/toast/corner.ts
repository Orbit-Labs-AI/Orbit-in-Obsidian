import type { Ground } from "../../component.ts";
import { inFront, isCovered, roomOf } from "../../layers.ts";
import { px } from "../../place.ts";

/** In this order they are tried. A window as narrow as the messages has only two of them. */
const CORNERS = ["below-end", "below-start", "above-start", "above-end"] as const;
const PRESSES = "a[href], button, input, select, textarea, summary, label, iframe, audio, video, [contenteditable]:not([contenteditable='false']), [tabindex]:not([tabindex='-1']), [role='button'], [role='link'], [role='switch'], [role='checkbox'], [role='radio'], [role='tab'], [role='option'], [role^='menuitem'], [role='slider'], [data-line]";
/** So near to a message nothing begins that can be pressed. */
const NEAR_PX = 4, STEP_PX = 8;

/** What lies below a message is found by looking at it point by point: so whatever is cut off, covered or asleep there does not count. */
function covers(card: Element, fronts: readonly Element[], presses: string): boolean {
  const view = card.ownerDocument, { left, top, right, bottom } = card.getBoundingClientRect(), looked = new Set<Element>();
  for (let y = top - NEAR_PX; ; y = Math.min(y + STEP_PX, bottom + NEAR_PX)) {
    for (let x = left - NEAR_PX; ; x = Math.min(x + STEP_PX, right + NEAR_PX)) {
      const there = view.elementFromPoint(x, y);
      if (there && !looked.has(there)) {
        looked.add(there);
        const pressed = there.closest(presses);
        if (pressed && fronts.some(front => front.contains(pressed))) return true;
      }
      if (x >= right + NEAR_PX) break;
    }
    if (y >= bottom + NEAR_PX) return false;
  }
}

function bottomFeet(ground: Ground, room: { readonly top: number; readonly height: number }): readonly Element[] {
  if (isCovered(ground)) return [];
  const win = ground.win.peek();
  return [...win.document.querySelectorAll<HTMLElement>(".orbit-foot-line")].filter(foot => {
    const rect = foot.getBoundingClientRect();
    return rect.height > 0 && rect.bottom > win.innerHeight - 120 && rect.top > room.top + room.height / 2;
  });
}

/** Above the keyboard, safe areas, the bars of a phone, and any visible foot line at the bottom of the window. */
function lift(stack: HTMLElement, ground: Ground, bars: readonly Element[], feet: readonly Element[]) {
  const win = ground.win.peek(), room = roomOf(win);
  const below = Math.max(0, win.innerHeight - room.top - room.height);
  const right = Math.max(0, win.innerWidth - room.left - room.width);
  const own = parseFloat(win.getComputedStyle(stack).bottom) || 0;
  const tops = [...bars, ...feet].map(bar => bar.getBoundingClientRect()).filter(({ height }) => height > 0).map(({ top }) => top);
  stack.style.marginBlock = `${px(room.top)} ${px(Math.max(0, below + STEP_PX - own, win.innerHeight - Math.min(win.innerHeight, ...tops) + STEP_PX - own))}`;
  stack.style.marginInline = `${px(room.left)} ${px(right)}`;
}

/**
 * Puts the messages into the first corner in which the newest one covers nothing that can be pressed in front of the views, and tells
 * how many have room there; none, where no corner is free. While its corner is free it stays there, so that it does not wander.
 */
export function settleIn(stack: HTMLElement, ground: Ground): { readonly fits: number; readonly fronts: readonly Element[]; readonly bars: readonly Element[]; readonly feet: readonly Element[] } {
  const win = ground.win.peek(), room = roomOf(win), feet = bottomFeet(ground, room);
  const { elements, presses, bars } = ground.host.front(win), fronts = [...inFront(ground), ...elements], roomBottom = room.top + room.height;
  const cards = [...stack.querySelectorAll<HTMLElement>(":scope > .orbit-toast-card")].reverse(), all = presses ? `${PRESSES}, ${presses}` : PRESSES, now = CORNERS.find(corner => corner === stack.dataset.corner);
  const roomFor = (corner: string) => {
    stack.dataset.corner = corner;
    const last = cards.findIndex((card, index) => { const { top, bottom } = card.getBoundingClientRect(); return index > 0 && (top < room.top || bottom > roomBottom) || fronts.length > 0 && covers(card, fronts, all); });
    return last < 0 ? cards.length : last;
  };
  stack.dataset.asks = "";
  stack.dataset.corner = CORNERS[0];
  lift(stack, ground, bars, feet);
  let fits = 0;
  for (const corner of fronts.length && now ? [now, ...CORNERS.filter(one => one !== now)] : CORNERS) if ((fits = roomFor(corner))) break;
  if (!fits) stack.dataset.corner = CORNERS[0];
  delete stack.dataset.asks;
  return { fits, fronts, bars, feet };
}
