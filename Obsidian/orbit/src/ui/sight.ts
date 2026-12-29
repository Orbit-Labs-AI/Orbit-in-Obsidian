import { signal } from "@preact/signals";
import type { Host } from "./host.ts";
import { caretRectOf, isScrollableY, keyboardPx, keyboardRaised, roomOf, watchRoom } from "./layers.ts";
import { Life, type End, type Win } from "./life.ts";
import type { Box } from "./place.ts";

const FIELD = "input:not([type='hidden']):not([type='checkbox']):not([type='radio']):not([type='button']):not([type='submit']):not([type='reset']), textarea, select, [contenteditable='true'], [contenteditable='']";

function isField(el: Element | null): el is HTMLElement {
  return Boolean(el && el.matches?.(FIELD));
}

function insideCoveringLayer(el: Element): boolean {
  return Boolean(el.closest(".orbit-layer[data-covers-native-chrome='true']"));
}

function insideOrbit(el: Element): boolean {
  return Boolean(el.closest(".orbit-root"));
}

function canScrollY(win: Win, el: HTMLElement): boolean {
  if (isScrollableY(win, el)) return true;
  try {
    const cs = win.getComputedStyle(el);
    const oy = cs.overflowY || cs.overflow;
    return oy === "auto" || oy === "scroll" || oy === "overlay";
  } catch {
    const oy = el.style?.overflowY || el.style?.overflow;
    return oy === "auto" || oy === "scroll" || oy === "overlay";
  }
}

function scrollContainers(win: Win, from: Element): HTMLElement[] {
  const out: HTMLElement[] = [];
  const root = win.document.documentElement;
  for (let el: Element | null = from.parentElement; el; el = el.parentElement) {
    const html = el as HTMLElement;
    if (typeof html.scrollHeight === "number" && canScrollY(win, html)) out.push(html);
    if (el === root) break;
  }
  return out;
}

interface SavedScroll {
  readonly scroller: HTMLElement;
  readonly before: number;
  readonly beforePad: string;
  readonly basePad: number;
  readonly baseHeight: number;
  userScrolled: boolean;
}

class WindowSight {
  readonly win: Win;
  readonly #life: Life;
  users = 0;
  #room: Box;
  #saved: SavedScroll | null = null;
  #pendingRestore: SavedScroll | null = null;
  #wait: End | null = null;

  constructor(host: Host, win: Win) {
    this.win = win;
    this.#room = roomOf(win);
    this.#life = new Life({ win: signal(win), clock: host.clock, report: error => host.report(error) });
    this.#life.on(win.document, "focusin", event => this.#onFocusIn(event.target as Element | null));
    this.#life.on(win, "wheel", event => this.#markUserScroll(event.target as Element | null), { capture: true, passive: true });
    this.#life.on(win, "touchmove", event => this.#markUserScroll(event.target as Element | null), { capture: true, passive: true });
    watchRoom(win, this.#life, () => this.#onRoom());
  }

  dispose() {
    this.#wait?.();
    this.#wait = null;
    if (this.#saved) {
      this.#restore(this.#saved);
      this.#saved = null;
    }
    this.#pendingRestore = null;
    this.#life.end();
  }

  #activeField(): HTMLElement | null {
    const active = this.win.document.activeElement;
    if (!isField(active) || !insideOrbit(active) || insideCoveringLayer(active)) return null;
    return active;
  }

  #ensureSaved(active: HTMLElement, baseHeight: number): SavedScroll | null {
    if (this.#saved && this.#saved.scroller.isConnected && this.#saved.scroller.contains(active)) return this.#saved;
    if (this.#saved) {
      this.#restore(this.#saved);
      this.#saved = null;
    }
    const scroller = scrollContainers(this.win, active)[0];
    if (!scroller) return null;
    let basePad = 0;
    try { basePad = parseFloat(this.win.getComputedStyle(scroller).paddingBottom) || 0; } catch {}
    this.#saved = {
      scroller,
      before: scroller.scrollTop,
      beforePad: scroller.style.paddingBottom,
      basePad,
      baseHeight,
      userScrolled: false,
    };
    return this.#saved;
  }

  #restore(saved: SavedScroll) {
    if (!saved.scroller.isConnected) return;
    saved.scroller.style.paddingBottom = saved.beforePad;
    if (!saved.userScrolled) saved.scroller.scrollTop = saved.before;
  }

  #onFocusIn(target: Element | null) {
    if (!isField(target) || !insideOrbit(target) || insideCoveringLayer(target)) return;
    if (!keyboardRaised(this.win) && !this.win.document.querySelector(".mobile-toolbar")) return;
    const room = roomOf(this.win);
    const baseHeight = Math.max(this.#room.height, this.win.innerHeight - room.top);
    if (this.#ensureSaved(target, baseHeight)) this.#schedule();
  }

  #markUserScroll(target: Element | null) {
    if (!target || !this.#saved) return;
    if (this.#saved.scroller === target || this.#saved.scroller.contains(target)) this.#saved.userScrolled = true;
  }

  #onRoom() {
    const prev = this.#room;
    const next = roomOf(this.win);
    this.#room = next;
    const active = this.#activeField();
    const kb = keyboardPx(this.win);
    const toolbar = Boolean(this.win.document.querySelector(".mobile-toolbar"));
    if (next.height < prev.height) {
      if (active) {
        this.#ensureSaved(active, Math.max(prev.height, this.#saved?.baseHeight ?? 0));
        this.#schedule();
      }
    } else if (next.height > prev.height && this.#saved) {
      if (kb === 0 && !toolbar && next.height >= this.#saved.baseHeight - 2) {
        this.#pendingRestore = this.#saved;
        this.#saved = null;
        this.#schedule();
      } else if (active) {
        this.#schedule();
      }
    }
  }

  #schedule() {
    this.#wait ??= this.#life.frame(() => {
      this.#wait = null;
      if (this.#pendingRestore) {
        const saved = this.#pendingRestore;
        this.#pendingRestore = null;
        this.#restore(saved);
      }
      const active = this.#activeField();
      if (!active || !this.#saved) return;
      const room = roomOf(this.win);
      const roomBottom = room.top + room.height;
      const containers = scrollContainers(this.win, active);
      for (const scroller of containers) {
        const sRect = scroller.getBoundingClientRect();
        if (scroller === this.#saved.scroller) {
          const cover = Math.max(0, Math.ceil(sRect.bottom - roomBottom));
          scroller.style.paddingBottom = cover > 0 ? `${this.#saved.basePad + cover}px` : this.#saved.beforePad;
        }
        const caret = caretRectOf(this.win, active);
        const visTop = Math.max(sRect.top, room.top);
        const visBottom = Math.min(sRect.bottom, roomBottom);
        if (visBottom <= visTop) continue;
        const pad = Math.min(12, Math.max(0, (visBottom - visTop - (caret.bottom - caret.top)) / 2));
        if (caret.bottom > visBottom - pad) {
          scroller.scrollTop += caret.bottom - (visBottom - pad);
        } else if (caret.top < visTop + pad) {
          scroller.scrollTop -= (visTop + pad) - caret.top;
        }
      }
    });
  }
}

class Sights {
  readonly #byHost = new WeakMap<Host, WeakMap<Win, WindowSight>>();

  watch(host: Host, win: Win): End {
    let map = this.#byHost.get(host);
    if (!map) {
      map = new WeakMap();
      this.#byHost.set(host, map);
    }
    let entry = map.get(win);
    if (!entry) {
      entry = new WindowSight(host, win);
      map.set(win, entry);
    }
    entry.users += 1;
    let ended = false;
    return () => {
      if (ended) return;
      ended = true;
      entry.users -= 1;
      if (entry.users <= 0) {
        entry.dispose();
        if (map.get(win) === entry) map.delete(win);
      }
    };
  }
}

const sights = new Sights();

export function watchSight(host: Host, win: Win): End {
  return sights.watch(host, win);
}
