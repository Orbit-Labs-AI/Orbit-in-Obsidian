import { ok } from "node:assert/strict";
import type { Profiler } from "node:inspector";

/** What the engine counted in our own sources: how often each function and each block of it ran. */
export const stepsIn = (coverage: readonly Profiler.ScriptCoverage[]) => {
  let sum = 0;
  for (const { url, functions } of coverage) if (url.includes("/src/")) for (const { ranges } of functions) for (const { count } of ranges) sum += count;
  return sum;
};

/**
 * Steps say what a limit in milliseconds only guesses: the number is the same on every machine, however busy it is, and grows with the work.
 * What the engine does by itself, such as sorting or a regular expression, isn't in it.
 */
export function assertSteps(t: { diagnostic(message: string): void }, steps: number, most: number, what: string) {
  t.diagnostic(`${what}: ${Math.round(steps)} steps of at most ${most}`);
  ok(steps <= most, `${what} took ${Math.round(steps)} steps, at most ${most}`);
}
