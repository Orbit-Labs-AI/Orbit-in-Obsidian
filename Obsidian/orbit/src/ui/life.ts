import { effect, untracked, type ReadonlySignal } from "@preact/signals";
import type { Clock } from "./draft.ts";
import type { Size } from "./place.ts";

export type Win = Window & typeof globalThis;
export type End = () => void;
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
      const id = win.requestAnimationFrame(() => { end(); this.#safely(run); });
      return () => win.cancelAnimationFrame(id);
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

  /** Whether any part of the element can be seen, also behind the edge of a list that scrolls. */
  seen(element: Element, run: (seen: boolean) => void): End {
    return this.#inWindow(win => {
      const watch = new win.IntersectionObserver(entries => { const last = entries.at(-1); if (last) this.#safely(() => run(last.isIntersecting)); });
      watch.observe(element);
      return () => watch.disconnect();
    });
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
