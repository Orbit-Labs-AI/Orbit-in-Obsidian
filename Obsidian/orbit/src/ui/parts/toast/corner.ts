import type { Ground } from "../../component.ts";
import { inFront, isCovered, roomOf } from "../../layers.ts";
import { px } from "../../place.ts";

/** In this order they are tried. A window as narrow as the messages has only two of them. */
const CORNERS = ["below-end", "below-start", "above-start", "above-end"] as const;
const PRESSES = "a[href], button, input, select, textarea, summary, label, iframe, audio, video, [contenteditable]:not([contenteditable='false']), [tabindex]:not([tabindex='-1']), [role='button'], [role='link'], [role='switch'], [role='checkbox'], [role='radio'], [role='tab'], [role='option'], [role^='menuitem'], [role='slider'], [data-line], .orbit-dialog-head, .orbit-dialog-title, .orbit-dialog-foot, .orbit-confirm-title, .orbit-confirm-foot, .modal-title, .modal-header, .modal-button-container, [data-decides]";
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

export function settleIn(stack: HTMLElement, ground: Ground) {
  const win = ground.win.peek(), room = roomOf(win), feet = bottomFeet(ground, room);
  const { elements, presses, bars } = ground.host.front(win), fronts = [...inFront(ground), ...elements];
  const card = stack.querySelector<HTMLElement>(":scope > .orbit-toast-card"), now = CORNERS.find(corner => corner === stack.dataset.corner);
  const all = presses ? `${PRESSES}, ${presses}` : PRESSES;
  stack.dataset.asks = "";
  stack.dataset.corner = CORNERS[0];
  lift(stack, ground, bars, feet);
  const order = fronts.length && now ? [now, ...CORNERS.filter(one => one !== now)] : CORNERS;
  const fits = !!card && order.some(corner => {
    stack.dataset.corner = corner;
    const { top, bottom } = card.getBoundingClientRect();
    return top >= room.top && bottom <= room.top + room.height && (!fronts.length || !covers(card, fronts, all));
  });
  if (!fits) stack.dataset.corner = CORNERS[0];
  delete stack.dataset.asks;
  return { fits, fronts, feet };
}
