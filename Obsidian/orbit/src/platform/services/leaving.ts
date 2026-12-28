import type { App, EventRef } from "obsidian";
import type { Clock, Moment } from "../../kernel/index.ts";
import type { Leaving } from "./contract.ts";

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
  readonly notify?: LeavingListener;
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
    const end = options.clock.now() + budgetMs;
    const until = new Date(end).toISOString();
    const payload: Leaving = { until };
    const run = async (): Promise<LeavingResult> => {
      const timerStop = new AbortController();
      const scope = AbortSignal.any([timerStop.signal, options.signal]);
      let timedOut = false;
      const deadline = options.clock.wait(budgetMs, scope).then(() => {
        if (!scope.aborted) timedOut = true;
      });
      const invoke = async (listener?: LeavingListener) => {
        try { await listener?.(payload); }
        catch (error) { options.onError?.(error); }
      };
      const work = Promise.all([
        ...[...listeners].map(invoke),
        invoke(options.notify),
        invoke(options.drain),
      ]).then(() => {
        if (!scope.aborted) return invoke(options.drain);
      });
      try {
        await Promise.race([work, deadline]);
      } finally {
        timerStop.abort();
      }
      return { until, timedOut: timedOut || options.clock.now() >= end };
    };
    active = Promise.resolve().then(run).finally(() => { active = undefined; });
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
