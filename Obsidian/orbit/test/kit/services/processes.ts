import { Refusal } from "../../../src/kernel/index.ts";
import type {
  ProcessCommand,
  ProcessHandle,
  ProcessOpenCommand,
  ProcessResult,
  Processes,
  ProcessesController,
  ProcessStats,
} from "../../../src/platform/services/index.ts";

export type FakeProcessRunHandler = (command: ProcessCommand, signal: AbortSignal) => Promise<ProcessResult>;
export type FakeProcessOpenHandler = (command: ProcessOpenCommand, signal: AbortSignal) => ProcessHandle;

export interface FakeProcesses extends ProcessesController {
  readonly calls: (ProcessCommand | ProcessOpenCommand)[];
  setRun(handler: FakeProcessRunHandler): void;
  setOpen(handler: FakeProcessOpenHandler): void;
}

export function createFakeProcesses(options: {
  readonly signal: AbortSignal;
  readonly maxConcurrent?: number;
  readonly run?: FakeProcessRunHandler;
  readonly open?: FakeProcessOpenHandler;
}): FakeProcesses {
  const maxConcurrent = Math.max(1, options.maxConcurrent ?? 4);
  const lifetime = new AbortController();
  const stats = { starts: 0, active: 0, peak: 0, bytesIn: 0, bytesOut: 0 };
  const calls: (ProcessCommand | ProcessOpenCommand)[] = [];
  const queue = new Set<() => void>();
  const running = new Set<Promise<void>>();
  const onOuterAbort = () => lifetime.abort();
  options.signal.addEventListener("abort", onOuterAbort, { once: true });

  let runHandler: FakeProcessRunHandler = options.run ?? (async command => ({
    code: 0,
    out: new TextEncoder().encode([command.program, ...command.args].join(" ")),
    err: "",
  }));

  let openHandler: FakeProcessOpenHandler = options.open ?? ((_command, scope) => {
    const items: Uint8Array[] = [];
    const waiters: ((r: IteratorResult<Uint8Array>) => void)[] = [];
    let closed = false;
    const ended = Promise.withResolvers<number>();
    const close = (code: number) => {
      if (closed) return;
      closed = true;
      while (waiters.length) waiters.shift()!({ value: undefined, done: true });
      ended.resolve(code);
    };
    scope.addEventListener("abort", () => close(-1), { once: true });
    return {
      async write(data) {
        if (closed || scope.aborted) throw new Refusal("stopped", { en: "Process stopped.", zh: "进程已中止。" });
        const bytes = typeof data === "string" ? new TextEncoder().encode(data) : new Uint8Array(data);
        const waiter = waiters.shift();
        if (waiter) waiter({ value: bytes, done: false });
        else items.push(bytes);
      },
      out: {
        [Symbol.asyncIterator]() {
          return {
            next() {
              if (items.length) return Promise.resolve({ value: items.shift()!, done: false });
              if (closed) return Promise.resolve({ value: undefined, done: true });
              return new Promise(resolve => waiters.push(resolve));
            },
            return() {
              close(0);
              return Promise.resolve({ value: undefined, done: true });
            },
          };
        },
      },
      ended: ended.promise,
    };
  });

  const acquire = async (scope: AbortSignal) => {
    if (scope.aborted) throw new Refusal("stopped", { en: "Process stopped.", zh: "进程已中止。" });
    if (stats.active < maxConcurrent) {
      stats.active++;
      stats.peak = Math.max(stats.peak, stats.active);
      return;
    }
    await new Promise<void>((resolve, reject) => {
      const enter = () => {
        scope.removeEventListener("abort", cancel);
        queue.delete(enter);
        stats.active++;
        stats.peak = Math.max(stats.peak, stats.active);
        resolve();
      };
      const cancel = () => {
        queue.delete(enter);
        reject(new Refusal("stopped", { en: "Process stopped.", zh: "进程已中止。" }));
      };
      queue.add(enter);
      scope.addEventListener("abort", cancel, { once: true });
    });
  };

  const release = () => {
    stats.active = Math.max(0, stats.active - 1);
    const next = queue.values().next().value;
    if (next) next();
  };

  const service: Processes = {
    async run(command, callSignal) {
      const scope = AbortSignal.any([lifetime.signal, callSignal]);
      await acquire(scope);
      const task = (async () => {
        stats.starts++;
        calls.push(command);
        if (typeof command.input === "string") stats.bytesIn += new TextEncoder().encode(command.input).byteLength;
        else if (command.input instanceof Uint8Array) stats.bytesIn += command.input.byteLength;
        const result = await runHandler(command, scope);
        stats.bytesOut += result.out.byteLength;
        return result;
      })();
      const tracked = task.then(() => undefined, () => undefined);
      running.add(tracked);
      try {
        return await task;
      } finally {
        running.delete(tracked);
        release();
      }
    },
    open(command, callSignal) {
      const scope = AbortSignal.any([lifetime.signal, callSignal]);
      if (scope.aborted) throw new Refusal("stopped", { en: "Process stopped.", zh: "进程已中止。" });
      stats.starts++;
      stats.active++;
      stats.peak = Math.max(stats.peak, stats.active);
      calls.push(command);
      const handle = openHandler(command, scope);
      const tracked = handle.ended.then(() => undefined, () => undefined).finally(() => {
        running.delete(tracked);
        release();
      });
      running.add(tracked);
      return handle;
    },
  };

  async function dispose() {
    options.signal.removeEventListener("abort", onOuterAbort);
    lifetime.abort();
    await Promise.all([...running]);
  }

  return {
    service,
    calls,
    get stats(): ProcessStats { return { ...stats }; },
    setRun(next) { runHandler = next; },
    setOpen(next) { openHandler = next; },
    dispose,
  };
}
