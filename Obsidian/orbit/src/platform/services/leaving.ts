import type { App, EventRef } from "obsidian";
import type { Clock, Moment } from "../../kernel/index.ts";
import { leaving, type Leaving } from "./contract.ts";

export const LEAVING_BUDGET_MS = 2000;

export interface LeavingResult {
  readonly until: Moment;
  readonly timedOut: boolean;
}

export type LeavingListener = (event: Leaving) => void | Promise<void>;

export interface LeavingController {
  listen(listener: LeavingListener, signal: AbortSignal): void;
  trigger(): Promise<LeavingResult>;
  readonly count: number;
  dispose(): void;
}

export function createLeavingController(options: {
  readonly clock: Clock;
  readonly emit?: (signal: typeof leaving, event: Leaving) => void;
  readonly drain?: () => Promise<void>;
  readonly onError?: (error: unknown) => void;
  readonly signal: AbortSignal;
  readonly budgetMs?: number;
}): LeavingController {
  const budgetMs = options.budgetMs ?? LEAVING_BUDGET_MS;
  const listeners = new Set<LeavingListener>();
  let active: Promise<LeavingResult> | undefined;

  const listen = (listener: LeavingListener, listenerSignal: AbortSignal) => {
    if (options.signal.aborted || listenerSignal.aborted) return;
    listeners.add(listener);
    const scope = AbortSignal.any([options.signal, listenerSignal]);
    scope.addEventListener("abort", () => { listeners.delete(listener); }, { once: true });
  };

  const trigger = (): Promise<LeavingResult> => {
    if (active) return active;
    const until = new Date(options.clock.now() + budgetMs).toISOString();
    const payload: Leaving = { until };
    const run = async (): Promise<LeavingResult> => {
      try {
        options.emit?.(leaving, payload);
      } catch (error) {
        options.onError?.(error);
      }
      const runs = [...listeners].map(listener =>
        Promise.resolve().then(() => listener(payload)).catch(error => {
          options.onError?.(error);
        }));
      const work = Promise.resolve().then(async () => {
        await Promise.all(runs);
        if (options.drain) await options.drain();
      });
      const timerStop = new AbortController();
      let timedOut = false;
      const deadline = options.clock.wait(budgetMs, timerStop.signal).then(() => {
        if (!timerStop.signal.aborted) timedOut = true;
      });
      try {
        await Promise.race([work, deadline]);
      } finally {
        timerStop.abort();
      }
      return { until, timedOut };
    };
    active = run().finally(() => { active = undefined; });
    return active;
  };

  const dispose = () => {
    listeners.clear();
  };
  options.signal.addEventListener("abort", dispose, { once: true });

  return {
    listen,
    trigger,
    get count() { return listeners.size; },
    dispose,
  };
}

export function bindObsidianLeaving(app: App, controller: LeavingController, signal: AbortSignal): () => void {
  const refs: EventRef[] = [
    app.workspace.on("quit", tasks => {
      tasks.add(async () => {
        await controller.trigger();
      });
    }),
    app.workspace.on("window-close", () => {
      void controller.trigger();
    }),
  ];
  const trigger = () => { void controller.trigger(); };
  const onVisibility = () => {
    if (typeof document !== "undefined" && document.hidden) void controller.trigger();
  };
  if (typeof window !== "undefined") {
    window.addEventListener("pagehide", trigger, { signal });
  }
  if (typeof document !== "undefined") {
    document.addEventListener("freeze", trigger, { signal });
    document.addEventListener("visibilitychange", onVisibility, { signal });
  }
  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    for (const ref of refs) app.workspace.offref(ref);
  };
  signal.addEventListener("abort", dispose, { once: true });
  return dispose;
}
