import { status, type Terms, type Work } from "../../contracts/model.ts";
import type { Asking } from "../../contracts/search.ts";
import type { Context, Eye, Point } from "../../kernel/index.ts";
import { onStop } from "./line.ts";

export interface Choice<Code> { readonly terms: Terms; readonly code: Code }

/** The model that the person has chosen and agreed to for one work of search, as it stands now. Nothing is asked before the first search. */
export class Chosen<Code> {
  readonly #context: Context;
  readonly #work: Exclude<Work, "answers">;
  readonly #point: Point<Record<never, never>, Code>;
  readonly #changed: (now: Choice<Code> | undefined, isCleared: boolean) => void;
  readonly #settled = Promise.withResolvers<void>();
  #begun = false;
  #terms: Terms | null | undefined;
  #code: Code | null | undefined;
  #isCleared = false;
  #serial = 0;
  #now: Choice<Code> | undefined;

  constructor(context: Context, work: Exclude<Work, "answers">, point: Point<Record<never, never>, Code>, changed: (now: Choice<Code> | undefined, isCleared: boolean) => void = () => undefined) {
    this.#context = context;
    this.#work = work;
    this.#point = point;
    this.#changed = changed;
    onStop(context.signal, () => this.#settled.resolve());
  }

  get now() { return this.#now; }
  /** Ends when it is known what has been chosen, or that nothing has. */
  get settled() { return this.#settled.promise; }

  begin() {
    if (this.#begun || this.#context.signal.aborted) return;
    this.#begun = true;
    let ticket = 0;
    this.#context.defer(this.#context.items(this.#point, items => {
      const own = ++ticket, [one, more] = items;
      const say = (code: Code | null) => { if (own === ticket) { this.#code = code; this.#tell(); } };
      if (!one || more) say(null); else void one.load().then(say, () => say(null));
    }));
    this.#context.defer(this.#context.answer(status, { work: this.#work }, ({ choice, terms, blocked }) => {
      this.#isCleared = !choice;
      this.#terms = blocked ? null : terms;
      this.#tell();
    }, () => { this.#terms = null; this.#tell(); }));
  }

  #tell() {
    if (this.#terms === undefined || this.#code === undefined) return;
    const before = this.#now;
    if (before && this.#terms?.seal === before.terms.seal && this.#code === before.code) return;
    this.#now = this.#terms && this.#code ? { terms: this.#terms, code: this.#code } : undefined;
    this.#settled.resolve();
    if (before?.terms.seal !== this.#now?.terms.seal || before?.code !== this.#now?.code || this.#isCleared) this.#changed(this.#now, this.#isCleared);
  }

  /**
   * The person's own searches may go wherever he agreed. What an agent looks for may repeat something private that its run has read, and nobody here can tell,
   * so it only goes to a program on this computer.
   */
  for({ by }: Pick<Eye, "by">): Choice<Code> | undefined {
    const isMine = !by.agent && by.person === this.#context.me;
    return isMine || this.#now?.terms.here ? this.#now : undefined;
  }

  /** Asks the model within `ms`. The words leave only while the choice still stands as it was, and `leaves` agrees. */
  async within<T>(ms: number, { terms, code }: Choice<Code>, signal: AbortSignal, ask: (code: Code, asking: Asking) => Promise<T>, leaves: () => boolean = () => true): Promise<T> {
    const late = new AbortController(), timer = `search:${this.#work}:${++this.#serial}`, { work } = this.#context;
    work.after(ms, timer, () => late.abort());
    try {
      const stop = AbortSignal.any([signal, late.signal]);
      return await ask(code, { seal: terms.seal, signal: stop, leaves: () => this.#now?.terms.seal === terms.seal && this.#now?.code === code && !stop.aborted && leaves() });
    } finally { work.forget(timer); }
  }

  /** Somebody who types gets no request for each letter. */
  pause(ms: number, signal: AbortSignal): Promise<void> {
    const timer = `search:${this.#work}:${++this.#serial}`, { work } = this.#context;
    return new Promise(resolve => {
      const unwatch = onStop(signal, () => { work.forget(timer); resolve(); });
      work.after(ms, timer, () => { unwatch(); resolve(); });
    });
  }
}

/** The last few answers of a model, so that going back, paging or a refresh asks nothing twice. */
export class Remembered<T> {
  readonly #most: number;
  readonly #all = new Map<string, T>();
  constructor(most: number) { this.#most = most; }
  get(key: string) { return this.#all.get(key); }
  set(key: string, value: T) {
    this.#all.delete(key);
    this.#all.set(key, value);
    if (this.#all.size > this.#most) this.#all.delete(this.#all.keys().next().value!);
    return value;
  }
  clear() { this.#all.clear(); }
}
