import { markOf, opens, traceOf, type Settings } from "./settings.ts";

const line = 4, remembered = 10_000;

/**
 * Lets the right phrase through at once, however many others are tried, without knowing who tries them. Nearly every wrong phrase fails at the mark, which
 * costs microseconds. One that has the mark by chance is hashed once and then remembered, so it can't be sent again to keep the line full. Only the few that
 * are left, and the right one, wait for the slow hash.
 */
export class Attempts {
  readonly #wrong = new Set<string>();
  #last: Promise<unknown> = Promise.resolve();
  #waiting = 0;

  async judge(given: string, wanted: NonNullable<Settings["phrase"]>, gone: () => boolean): Promise<"right" | "wrong" | "busy"> {
    const trace = traceOf(given, wanted.salt), known = (): boolean => markOf(trace) !== wanted.mark || this.#wrong.has(trace);
    if (known()) return "wrong";
    if (this.#waiting >= line) return "busy";
    this.#waiting++;
    const run = this.#last.then(async () => {
      if (gone() || known()) return "wrong";
      if (await opens(given, wanted)) return "right";
      if (this.#wrong.size >= remembered) this.#wrong.clear();
      this.#wrong.add(trace);
      return "wrong";
    }).finally(() => { this.#waiting--; });
    this.#last = run.catch(() => undefined);
    return await run;
  }
}
