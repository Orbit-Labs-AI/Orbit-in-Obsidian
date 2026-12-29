import { setTimeout as delay } from "node:timers/promises";
import type { Clock } from "../../kernel/index.ts";

export interface Retry {
  readonly signal?: AbortSignal;
  readonly wait?: Clock["wait"];
}

const delays = [50, 150, 400, 900];

export function held(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | null)?.code;
  return code === "EBUSY" || code === "EPERM" || code === "EACCES";
}

export async function retryBusy<T>(attempt: () => Promise<T>, signal = new AbortController().signal, wait?: Clock["wait"]): Promise<T> {
  for (let index = 0; ; index++) {
    signal.throwIfAborted();
    try { return await attempt(); }
    catch (error) {
      const ms = delays[index];
      if (ms === undefined || !held(error)) throw error;
      if (wait) await wait(ms, signal);
      else await delay(ms, undefined, { signal });
    }
  }
}
