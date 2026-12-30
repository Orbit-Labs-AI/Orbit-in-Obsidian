import { effect, Signal, untracked, type ReadonlySignal } from "@preact/signals";
import type { Clock } from "./draft.ts";
import type { Size } from "./place.ts";

export type Win = Window & typeof globalThis;
export type End = () => void;

type Movable = {
  readonly parentNode?: ParentNode | null;
  readonly ownerDocument?: { readonly defaultView?: unknown } | null;
  onWindowMigrated?(run: () => void): End | void;
};

const windowOf = (element: Movable) => element.ownerDocument?.defaultView as Win | null | undefined;

/** Moving a whole leaf can skip the root's migration hook. Watch only the links to its ancestors, not edits inside the view. */
function watchWindow(element: Movable, wake: () => void): End {
  let observer: MutationObserver | undefined;
  const follow = () => {
    observer?.disconnect();
    const win = windowOf(element);
    if (!element.parentNode || !win?.MutationObserver) return;
    const path = new Set<Node>();
    observer = new win.MutationObserver(records => {
      for (const record of records) for (const node of record.removedNodes) if (path.has(node)) return moved();
    });
    for (let node = element as Node; node.parentNode; node = node.parentNode) {
      path.add(node);
      observer.observe(node.parentNode, { childList: true });
    }
  };
  const moved = () => { follow(); wake(); };
  const release = element.onWindowMigrated?.(moved);
  follow();
  return () => { observer?.disconnect(); release?.(); };
}

export class ElementWindow extends Signal<Win> {
  readonly #element: Movable;

  constructor(element: Movable) {
    const win = windowOf(element);
    if (!win) throw new Error("Expected an element in a window");
    let release: End | undefined;
    super(win, {
      watched() { release = watchWindow(element, () => this.peek()); },
      unwatched() { release?.(); release = undefined; },
    });
    this.#element = element;
  }

  override get value() {
    const win = windowOf(this.#element);
    if (win) super.value = win;
    return super.value;
  }
}

/** Where something lives: the window it is in now, the clock, and who hears of errors. */
export type Around = { readonly win: ReadonlySignal<Win>; readonly clock: Clock; report(error: unknown): void };

type Events<T> = T extends Window ? WindowEventMap : T extends Document ? DocumentEventMap : T extends HTMLElement ? HTMLElementEventMap : Record<string, Event>;
const nothing = () => {};

/**
 * Owns everything that was started and ends it in one place, newest first and each thing once.
 * What is handed to a life that has ended is ended at once, so a late answer leaves nothing behind.
 * Observers and frames belong to the window the element is in and move with it.
 */
export class Life {
  readonly #around: Around;
  #ends: Set<End> | null = new Set();
  #abort: AbortController | null = null;

  constructor(around: Around) {
    this.#around = around;
  }

  get ended() { return this.#ends === null; }

  /** Aborted at the end: for a request that nobody waits for any more. */
  get signal() {
    this.#abort ??= new AbortController();
    if (this.ended) this.#abort.abort();
    return this.#abort.signal;
  }

  own(end: End): End {
    const ends = this.#ends;
    if (!ends) { this.#safely(end); return nothing; }
    const once = () => { if (ends.delete(once)) this.#safely(end); };
    ends.add(once);
    return once;
  }

  child(): Life {
    const child = new Life(this.#around);
    child.own(this.own(() => child.end()));
    return child;
  }

  on<T extends EventTarget, K extends keyof Events<T> & string>(target: T, type: K, run: (event: Events<T>[K]) => void, options?: AddEventListenerOptions): End {
    if (this.ended) return nothing;
    const listener = (event: Event) => this.#safely(() => run(event as Events<T>[K]));
    target.addEventListener(type, listener, options);
    return this.own(() => target.removeEventListener(type, listener, options));
  }

  /** Once, after this time. A clock is no window's: it goes on when the window is hidden or closed. */
  after(ms: number, run: () => void): End {
    if (this.ended) return nothing;
    const end = this.own(this.#around.clock.after(ms, () => { end(); this.#safely(run); }));
    return end;
  }

  /** Runs now and again whenever a signal it read has changed. An error in it never reaches the writer of the signal. */
  effect(run: () => void | End): End {
    if (this.ended) return nothing;
    return this.own(effect(() => {
      let end: void | End;
      this.#safely(() => { end = run(); });
      return () => { if (end) untracked(() => this.#safely(end as End)); };
    }));
  }

  /** Before the next picture of the window the element is in. */
  frame(run: () => void): End {
    const end = this.#inWindow(win => {
      const doc = win.document;
      let raf = 0, listening = false;
      const stopListen = () => {
        if (!listening) return;
        listening = false;
        doc.removeEventListener("visibilitychange", check);
      };
      const schedule = () => {
        stopListen();
        raf = win.requestAnimationFrame(() => { raf = 0; end(); this.#safely(run); });
      };
      const check = () => {
        if (!doc.hidden && !raf) schedule();
      };
      if (doc?.hidden && typeof doc.addEventListener === "function") {
        listening = true;
        doc.addEventListener("visibilitychange", check);
      } else schedule();
      return () => {
        stopListen();
        if (raf) { win.cancelAnimationFrame(raf); raf = 0; }
      };
    });
    return end;
  }

  /** The size of the element, now and whenever it changes. */
  size(element: Element, run: (size: Size) => void): End {
    const sizes = this.sizes(entries => { const last = entries.at(-1); if (last) run(last[1]); });
    sizes.add(element);
    return sizes.end;
  }

  /** The sizes of many elements that come and go, told together. */
  sizes(run: (sizes: readonly (readonly [Element, Size])[]) => void): { add(element: Element): void; delete(element: Element): void; readonly end: End } {
    const watched = new Set<Element>();
    let watch: ResizeObserver | null = null;
    const end = this.#inWindow(win => {
      if (typeof win.ResizeObserver !== "function") return nothing;
      watch = new win.ResizeObserver(entries => this.#safely(() => run(entries.map(entry => {
        const box = entry.borderBoxSize[0];
        return [entry.target, { width: box?.inlineSize ?? 0, height: box?.blockSize ?? 0 }] as const;
      }))));
      for (const element of watched) watch.observe(element);
      return () => { watch?.disconnect(); watch = null; };
    });
    return {
      add(element) { if (!watched.has(element)) { watched.add(element); watch?.observe(element); } },
      delete(element) { if (watched.delete(element)) watch?.unobserve(element); },
      end,
    };
  }

  /** Watches one node for DOM mutations, ending with this life. */
  observe(target: Node, options: MutationObserverInit, run: (records: readonly MutationRecord[]) => void): End {
    if (this.ended) return nothing;
    const view = ((target.ownerDocument ?? (target as Document)).defaultView ?? this.#around.win.peek()) as Win | null;
    const Observer = view?.MutationObserver;
    if (typeof Observer !== "function") return nothing;
    const observer = new Observer(records => this.#safely(() => run(records)));
    observer.observe(target, options);
    return this.own(() => observer.disconnect());
  }

  /** Tells of what comes, goes or changes in these elements, and of what is added to the page itself. `watch` names the elements anew. */
  changes(run: () => void): { watch(elements: readonly Element[]): void; readonly end: End } {
    let watched: readonly Element[] = [], begin = nothing;
    const end = this.#inWindow(win => {
      const observer = new win.MutationObserver(() => this.#safely(run));
      begin = () => {
        observer.disconnect();
        observer.observe(win.document.body, { childList: true });
        for (const element of watched) observer.observe(element, { childList: true, subtree: true, attributes: true, characterData: true });
      };
      begin();
      return () => { begin = nothing; observer.disconnect(); };
    });
    return {
      watch(elements) {
        if (elements.length === watched.length && elements.every((element, index) => element === watched[index])) return;
        watched = elements;
        begin();
      },
      end,
    };
  }

  /** Whether any part of the element can be seen, also behind the edge of a list that scrolls. `within` names that list and/or how near its edge counts as seen. */
  seen(element: Element, run: (seen: boolean) => void, within?: number | string | { readonly root?: Element | null; readonly rootMargin?: string }): End {
    return this.#inWindow(win => {
      const options = typeof within === "number" ? { rootMargin: `${within}px` } : typeof within === "string" ? { rootMargin: within } : within;
      const watch = new win.IntersectionObserver(entries => {
        const last = entries.at(-1);
        if (last && !this.ended && this.#around.win.peek() === win) this.#safely(() => run(last.isIntersecting));
      }, options);
      watch.observe(element);
      return () => watch.disconnect();
    });
  }

  /** Watches an element for position shifts that happen without resizing or scrolling. */
  moved(element: Element, run: () => void): { rearm(): void; readonly end: End } {
    let current: Win | null = null, stop: End = nothing;
    const clear = () => { stop(); stop = nothing; };
    const arm = () => {
      clear();
      if (this.ended || !current || !element.isConnected || element.ownerDocument.defaultView !== current) return;
      const win = current, root = win.document.documentElement;
      if (!root) return;
      const rect = element.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const rw = root.clientWidth, rh = root.clientHeight;
      const insetTop = Math.floor(rect.top), insetLeft = Math.floor(rect.left);
      const insetRight = Math.floor(rw - (rect.left + rect.width)), insetBottom = Math.floor(rh - (rect.top + rect.height));
      const rootMargin = `${-insetTop}px ${-insetRight}px ${-insetBottom}px ${-insetLeft}px`;
      const shifted = () => {
        const now = element.getBoundingClientRect();
        return Math.abs(now.left - rect.left) >= 0.5 || Math.abs(now.top - rect.top) >= 0.5
          || Math.abs(now.width - rect.width) >= 0.5 || Math.abs(now.height - rect.height) >= 0.5;
      };
      let first = true;
      const watch = new win.IntersectionObserver(entries => {
        if (this.ended) return;
        const ratio = entries.at(-1)?.intersectionRatio ?? 0;
        if (first) {
          first = false;
          if (shifted()) { this.#safely(run); arm(); return; }
          if (ratio > 0 && ratio < 1) {
            clear();
            const low = Math.max(0, ratio - 0.01), high = Math.min(1, ratio + 0.01);
            const clipped = new win.IntersectionObserver(() => {
              if (this.ended) return;
              if (shifted()) { this.#safely(run); arm(); }
            }, { root: null, rootMargin, threshold: [0, low, high, 1] });
            clipped.observe(element);
            stop = () => clipped.disconnect();
          }
          return;
        }
        if (shifted()) { this.#safely(run); arm(); }
        else arm();
      }, { root: null, rootMargin, threshold: 1 });
      watch.observe(element);
      stop = () => watch.disconnect();
    };
    const end = this.#inWindow(win => {
      current = win;
      arm();
      return () => { clear(); current = null; };
    });
    return { rearm: arm, end };
  }

  end() {
    const ends = this.#ends;
    if (!ends) return;
    this.#ends = null;
    for (const end of [...ends].reverse()) end();
    this.#abort?.abort();
  }

  #inWindow(start: (win: Win) => End): End {
    return this.effect(() => {
      const win = this.#around.win.value;
      return untracked(() => start(win));
    });
  }

  #safely(run: () => void) {
    try { run(); } catch (error) { this.#around.report(error); }
  }
}
