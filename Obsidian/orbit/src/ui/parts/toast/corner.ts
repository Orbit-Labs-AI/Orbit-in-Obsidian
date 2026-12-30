import type { Ground } from "../../component.ts";
import { inFront, isCovered, roomOf } from "../../layers.ts";
import { px, type Box } from "../../place.ts";

/** In this order they are tried. A window as narrow as the messages has only two of them. */
const CORNERS = ["below-end", "below-start", "above-start", "above-end"] as const;
/** A refusal or an Undo can use a non-blocking banner on a compact window. */
const BANNERS = ["above-start", "above-end", "below-start", "below-end"] as const;
const PRESSES = "a[href], button, input, select, textarea, summary, label, iframe, audio, video, [contenteditable]:not([contenteditable='false']), [tabindex]:not([tabindex='-1']), [role='button'], [role='link'], [role='switch'], [role='checkbox'], [role='radio'], [role='tab'], [role='option'], [role^='menuitem'], [role='slider'], [data-line], .orbit-composer, .orbit-writing-field, .cm-editor, .orbit-dialog-head, .orbit-dialog-title, .orbit-dialog-foot, .orbit-confirm-title, .orbit-confirm-foot, .modal-title, .modal-header, .modal-button-container, [data-decides], .orbit-popover, [data-kind='popover']";
/** So near to a message nothing begins that can be pressed. */
const NEAR_PX = 4, STEP_PX = 8, COMPACT_PX = 640, OPEN_CARD = ".orbit-margin-card[data-open]";

/** How many things that can be pressed lie below a message, found point by point: so whatever is cut off, covered or asleep there does not count. */
function crowd(card: Element, fronts: readonly Element[], presses: string): number {
  const view = card.ownerDocument, { left, top, right, bottom } = card.getBoundingClientRect(), looked = new Set<Element>(), found = new Set<Element>();
  for (let y = top - NEAR_PX; ; y = Math.min(y + STEP_PX, bottom + NEAR_PX)) {
    for (let x = left - NEAR_PX; ; x = Math.min(x + STEP_PX, right + NEAR_PX)) {
      const there = view.elementFromPoint(x, y);
      if (there && !looked.has(there)) {
        looked.add(there);
        const pressed = there.closest(presses);
        if (pressed && fronts.some(front => front.contains(pressed))) found.add(pressed);
      }
      if (x >= right + NEAR_PX) break;
    }
    if (y >= bottom + NEAR_PX) break;
  }
  return found.size;
}

/** The last lines of the views in this area, and the fields one writes a message in. */
function bottomFeet(ground: Ground, { left, top, width, height }: Box): readonly Element[] {
  if (isCovered(ground)) return [];
  const win = ground.win.peek();
  const last = (foot: Element, nearEnd: boolean) => {
    const rect = foot.getBoundingClientRect();
    return rect.height > 0 && rect.right > left && rect.left < left + width && rect.top > top + height / 2 && (!nearEnd || rect.bottom > win.innerHeight - 120);
  };
  const fields = [...win.document.querySelectorAll(".orbit-composer")].filter(field => !field.closest(OPEN_CARD)).map(field => field.getClientRects().length ? field : field.parentElement!);
  return [...[...win.document.querySelectorAll(".orbit-foot-line")].filter(foot => last(foot, true)), ...fields.filter(field => last(field, false))];
}

/** What lies over the views with a face of its own, without the shade around it. */
const facesOf = (fronts: readonly Element[]) => fronts.flatMap(front => front.matches(".modal, .prompt") ? [front] : [...front.querySelectorAll(".orbit-dialog, .orbit-confirm")]).map(face => face.getBoundingClientRect());

/** The views between the side panes, unless a dialog lies over all of them, a drawer of a phone has pushed them away or a message has no room there. */
function areaOf(stack: HTMLElement, ground: Ground, room: Box, main: Element | null | undefined, narrow: boolean): Box {
  const rect = main && !narrow && !isCovered(ground) ? main.getBoundingClientRect() : null;
  return rect && rect.width >= stack.offsetWidth + 2 * STEP_PX ? { left: Math.max(room.left, rect.left), top: room.top, width: Math.min(room.left + room.width, rect.right) - Math.max(room.left, rect.left), height: room.height } : room;
}

/** Above the keyboard, safe areas, the bars of a phone, and what stands last in the views of the area. */
function lift(stack: HTMLElement, ground: Ground, room: Box, bars: readonly Element[], feet: readonly Element[]) {
  const win = ground.win.peek();
  const below = Math.max(0, win.innerHeight - room.top - room.height);
  const right = Math.max(0, win.innerWidth - room.left - room.width);
  const own = parseFloat(win.getComputedStyle(stack).bottom) || 0;
  const tops = [...bars, ...feet].map(bar => bar.getBoundingClientRect()).filter(({ height }) => height > 0).map(({ top }) => top);
  stack.style.marginBlock = `${px(room.top)} ${px(Math.max(0, below + STEP_PX - own, win.innerHeight - Math.min(win.innerHeight, ...tops) + STEP_PX - own))}`;
  stack.style.marginInline = `${px(room.left)} ${px(right)}`;
}

/** Room at the bottom of every page as high as a standing notice reaches up from there. */
function reserveRoom(stack: HTMLElement, card: HTMLElement | null, shown: boolean, view: number) {
  const root = stack.ownerDocument.documentElement;
  const box = card && shown && stack.dataset.corner?.startsWith("below") ? card.getBoundingClientRect() : null;
  const high = box?.height ? Math.max(0, Math.round(view - box.top)) : 0;
  if (high > 0) root.style.setProperty("--orbit-toast-room", px(high));
  else root.style.removeProperty("--orbit-toast-room");
}

/** Orbit's first window and an Obsidian notice that asks a question stand alone; what arrives by itself waits for them. */
const held = (view: Document) =>
  !!view.querySelector(".orbit-dialog .orbit-setting-sheet")
  || [...view.querySelectorAll<HTMLElement>(".notice")].some(notice => !notice.hidden && !!notice.querySelector("button, [role='button']"));

/** Replies and failures may stand over a dialog where nothing can be pressed. Other notices wait for room beside it. */
export function settleIn(stack: HTMLElement, ground: Ground, { banner, insists, arrives = false }: { readonly banner: boolean; readonly insists: boolean; readonly arrives?: boolean }) {
  const win = ground.win.peek(), { elements, presses, bars, main } = ground.host.front(win), whole = roomOf(win);
  const narrow = whole.width <= COMPACT_PX || ["is-phone", "is-mobile"].some(name => win.document.body?.classList.contains(name)), room = areaOf(stack, ground, whole, main, narrow), feet = bottomFeet(ground, room);
  const cards = [...win.document.querySelectorAll<Element>(OPEN_CARD)].filter(card => card.getClientRects().length > 0);
  const fronts = [...inFront(ground), ...elements, ...cards];
  const card = stack.querySelector<HTMLElement>(":scope > .orbit-toast-card"), now = CORNERS.find(corner => corner === stack.dataset.corner);
  const all = presses ? `${PRESSES}, ${presses}` : PRESSES;
  stack.dataset.asks = "";
  stack.dataset.corner = CORNERS[0];
  delete stack.dataset.fallback;
  const over = !arrives || insists;
  if (!card || !over && held(win.document)) {
    delete stack.dataset.asks;
    reserveRoom(stack, card, false, win.innerHeight);
    return { fits: false, fronts, feet };
  }
  lift(stack, ground, room, bars, feet);
  /** A corner is kept only while something lies over the views; the bar of a phone is always there. */
  const order: string[] = now && fronts.some(front => !bars.includes(front)) ? [now, ...CORNERS.filter(one => one !== now)] : [...CORNERS];
  if (!narrow && !arrives && fronts.some(front => front.matches("[data-kind=dialog], .modal.mod-settings"))) order.push("side-end", "side-start");
  const faces = facesOf(fronts), free = (beside: boolean) => (corner: string) => {
    stack.dataset.corner = corner;
    const { left, top, right, bottom } = card.getBoundingClientRect();
    return top >= room.top && bottom <= room.top + room.height && !(beside && faces.some(face => left < face.right && right > face.left && top < face.bottom && bottom > face.top)) && (!fronts.length || crowd(card, fronts, all) === 0);
  };
  const fits = order.some(free(true)) || over && faces.length > 0 && order.some(free(false));
  if (!fits && banner && narrow) {
    let pick: string | undefined, least = Infinity;
    for (const corner of BANNERS) {
      stack.dataset.corner = corner;
      const { top, bottom } = card.getBoundingClientRect();
      if (top < room.top || bottom > room.top + room.height) continue;
      const under = crowd(card, fronts, all);
      if (under < least) { pick = corner; least = under; }
    }
    if (pick) {
      stack.dataset.corner = pick;
      stack.dataset.fallback = "";
      delete stack.dataset.asks;
      reserveRoom(stack, card, true, win.innerHeight);
      return { fits: true, fronts, feet };
    }
  }
  if (!fits) stack.dataset.corner = CORNERS[0];
  delete stack.dataset.asks;
  reserveRoom(stack, card, fits, win.innerHeight);
  return { fits, fronts, feet };
}
