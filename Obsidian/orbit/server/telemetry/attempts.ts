import { markOf, opens, traceOf, type Settings } from "./settings.ts";

const line = 4;

/**
 * Lets the right phrase through at once, however many others are tried, without knowing who tries them. Nearly every wrong phrase fails at the mark, which
 * costs microseconds. One that has the mark by chance is hashed once and then remembered, so it can't be sent again to keep the line full. Only the few that
 * are left, and the right one, wait for the slow hash.
 */
export class Attempts {
  readonly #wrong = new Set<string>();
  readonly #most: number;
  #last: Promise<unknown> = Promise.resolve();
  #waiting = 0;
  /** To make room for one phrase that has the mark, a stranger has to try 4,096 others, so ten thousand are never pushed out. */
  constructor(most = 10_000) { this.#most = most; }

  async judge(given: string, wanted: NonNullable<Settings["phrase"]>, gone: () => boolean): Promise<"right" | "wrong" | "busy"> {
    const trace = traceOf(given, wanted.salt), known = (): boolean => markOf(trace) !== wanted.mark || this.#wrong.has(trace);
    if (known()) return "wrong";
    if (this.#waiting >= line) return "busy";
    this.#waiting++;
    const run = this.#last.then(async () => {
      if (gone() || known()) return "wrong";
      if (await opens(given, wanted)) return "right";
      this.#wrong.add(trace);
      for (const oldest of this.#wrong) {
        if (this.#wrong.size <= this.#most) break;
        this.#wrong.delete(oldest);
      }
      return "wrong";
    }).finally(() => { this.#waiting--; });
    this.#last = run.catch(() => undefined);
    return await run;
  }
}
