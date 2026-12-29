import { Refusal } from "../../kernel/index.ts";
import { startWorker } from "../worker.ts";
import type { WorkerChannel, Workers } from "../../contracts/services.ts";

export interface RawWorker {
  postMessage(message: unknown, transfer?: Transferable[]): void;
  terminate(): void;
  addEventListener(type: string, listener: (event: any) => void): void;
  removeEventListener(type: string, listener: (event: any) => void): void;
}

export interface WorkersController {
  readonly service: Workers;
  readonly activeCount: number;
  dispose(): void;
}

export function createWorkersController(options: {
  readonly create?: (id: string) => RawWorker;
  readonly maxActive?: number;
  readonly desktop?: boolean;
  readonly signal: AbortSignal;
}): WorkersController {
  const create = options.create ?? startWorker;
  const maxActive = Math.max(1, options.maxActive ?? (options.desktop === false ? 2 : 4));
  const active = new Set<() => void>();

  const service: Workers = {
    start(id, callSignal): WorkerChannel {
      if (options.signal.aborted || callSignal.aborted) {
        throw new Refusal("stopped", {
          en: "The worker was stopped before starting.",
          zh: "后台工作线程在启动前已中止。",
        });
      }
      if (active.size >= maxActive) {
        throw new Refusal("too-large", {
          en: "Too many background workers are running.",
          zh: "正在运行的后台工作线程过多。",
        });
      }
      let worker: RawWorker;
      try { worker = create(id); }
      catch { throw new Refusal("failed", { en: "The background worker could not start.", zh: "无法启动后台工作线程。" }); }
      const scope = AbortSignal.any([options.signal, callSignal]);
      const queue: unknown[] = [];
      const waiters: { resolve: (result: IteratorResult<unknown>) => void; reject: (error: unknown) => void }[] = [];
      let closed = false;
      let failure: unknown;

      const finish = (error?: unknown) => {
        if (closed) return;
        closed = true;
        if (error !== undefined && failure === undefined) failure = error;
        active.delete(stop);
        scope.removeEventListener("abort", onAbort);
        worker.removeEventListener("message", onMessage);
        worker.removeEventListener("error", onError);
        worker.removeEventListener("messageerror", onMessageError);
        try { worker.terminate(); }
        catch { failure = new Refusal("failed", { en: "The background worker could not stop.", zh: "无法停止后台工作线程。" }); }
        while (waiters.length) {
          const waiter = waiters.shift()!;
          if (failure !== undefined) waiter.reject(failure);
          else waiter.resolve({ value: undefined, done: true });
        }
      };

      const stop = () => finish();
      const onAbort = () => finish();

      const onMessage = (event: { data?: unknown }) => {
        if (closed) return;
        const waiter = waiters.shift();
        if (waiter) waiter.resolve({ value: event.data, done: false });
        else queue.push(event.data);
      };

      const onError = (event: { preventDefault?(): void }) => {
        event.preventDefault?.();
        finish(new Refusal("failed", { en: "The background worker failed.", zh: "后台工作线程运行失败。" }));
      };

      const onMessageError = () => {
        finish(new Refusal("failed", { en: "Worker message could not be decoded.", zh: "无法解码后台工作线程消息。" }));
      };

      worker.addEventListener("message", onMessage);
      worker.addEventListener("error", onError);
      worker.addEventListener("messageerror", onMessageError);
      scope.addEventListener("abort", onAbort, { once: true });
      active.add(stop);

      const messages: AsyncIterable<unknown> = {
        [Symbol.asyncIterator]() {
          return {
            next(): Promise<IteratorResult<unknown>> {
              if (queue.length) return Promise.resolve({ value: queue.shift(), done: false });
              if (failure !== undefined) {
                const err = failure;
                failure = undefined;
                return Promise.reject(err);
              }
              if (closed) return Promise.resolve({ value: undefined, done: true });
              return new Promise((resolve, reject) => {
                waiters.push({ resolve, reject });
              });
            },
            return(): Promise<IteratorResult<unknown>> {
              finish();
              return Promise.resolve({ value: undefined, done: true });
            },
          };
        },
      };

      return {
        post(message, move) {
          if (closed || scope.aborted) {
            throw new Refusal("stopped", { en: "The worker is no longer running.", zh: "后台工作线程已停止。" });
          }
          try { worker.postMessage(message, move ? [...move] as Transferable[] : []); }
          catch { throw new Refusal("invalid", { en: "This message cannot be sent to a background worker.", zh: "这条消息无法发送给后台工作线程。" }); }
        },
        messages,
      };
    },
  };

  const dispose = () => {
    for (const stop of [...active]) stop();
  };
  options.signal.addEventListener("abort", dispose, { once: true });

  return {
    service,
    get activeCount() { return active.size; },
    dispose,
  };
}

export function createObsidianWorkers(options: { readonly desktop: boolean; readonly signal: AbortSignal }): WorkersController | undefined {
  if (typeof Worker !== "function" || typeof Blob !== "function" || typeof URL?.createObjectURL !== "function") {
    return undefined;
  }
  return createWorkersController({
    desktop: options.desktop,
    signal: options.signal,
  });
}
