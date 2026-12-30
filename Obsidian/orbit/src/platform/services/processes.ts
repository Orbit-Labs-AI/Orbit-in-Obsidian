import { Refusal } from "../../kernel/index.ts";
import type { ProcessCommand, ProcessHandle, ProcessOpenCommand, ProcessResult, Processes } from "../../contracts/services.ts";

export const forgePrompt = Object.freeze({
  GH_PROMPT_DISABLED: "1", NO_COLOR: "1",
  GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never", GIT_ASKPASS: "", SSH_ASKPASS: "",
});

export function isForgeCredentialProbe({ program, args, env, cwd, input }: ProcessCommand): boolean {
  if (cwd !== undefined || !env) return false;
  const exact = (...keys: (keyof typeof forgePrompt)[]) => Object.keys(env).length === keys.length &&
    keys.every(key => Object.hasOwn(env, key) && env[key] === forgePrompt[key]);
  if (program === "gh" || program === "gh.exe") {
    return input === undefined && (exact("GH_PROMPT_DISABLED", "NO_COLOR") || exact("GH_PROMPT_DISABLED")) &&
      args[0] === "auth" && args[1] === "token" && args[2] === "--hostname" && args[3] === "github.com" &&
      (args.length === 4 || (args.length === 6 && args[4] === "--user" && typeof args[5] === "string" && /^[a-z0-9][a-z0-9-]{0,38}$/i.test(args[5])));
  }
  return (program === "git" || program === "git.exe") && args.length === 2 && args[0] === "credential" && args[1] === "fill" &&
    exact("GIT_TERMINAL_PROMPT", "GCM_INTERACTIVE", "GIT_ASKPASS", "SSH_ASKPASS") &&
    typeof input === "string" && /^protocol=https\nhost=github\.com\n(?:username=[a-zA-Z0-9][a-zA-Z0-9-]{0,38}\n)?\n$/.test(input);
}

export interface ProcessStats {
  readonly starts: number;
  readonly active: number;
  readonly peak: number;
  readonly bytesIn: number;
  readonly bytesOut: number;
}

export interface ProcessesController {
  readonly service: Processes;
  readonly stats: ProcessStats;
  reap?(): Promise<void>;
  dispose(): Promise<void>;
}

export function stoppedProcess(): Refusal {
  return new Refusal("stopped", { en: "The external process was stopped.", zh: "外部进程已中止。" });
}

export function outputLimit(): Refusal {
  return new Refusal("too-large", { en: "Process output exceeded the size limit.", zh: "进程输出超出大小限制。" });
}

interface Driver {
  run(command: ProcessCommand, signal: AbortSignal, limit: number): Promise<ProcessResult>;
  open(command: ProcessOpenCommand, signal: AbortSignal, receive: (bytes: Uint8Array) => void): Omit<ProcessHandle, "out"> | Promise<Omit<ProcessHandle, "out">>;
}

function size(data: string | Uint8Array) {
  return typeof data === "string" ? new TextEncoder().encode(data).byteLength : data.byteLength;
}

export function manageProcesses(options: {
  readonly windows?: boolean;
  readonly signal: AbortSignal;
  readonly maxConcurrent?: number;
  readonly maxOutputBytes?: number;
}, driver: Driver): ProcessesController {
  const limit = Math.max(1, options.maxOutputBytes ?? 64 * 1024 * 1024);
  const slots = Math.max(1, options.maxConcurrent ?? 4);
  const lifetime = new AbortController();
  const stats = { starts: 0, active: 0, peak: 0, bytesIn: 0, bytesOut: 0 };
  const running = new Set<Promise<unknown>>();
  const waiting = new Set<() => void>();

  async function start<T>(command: ProcessOpenCommand, signal: AbortSignal, work: () => T | Promise<T>): Promise<T> {
    if (signal.aborted) throw stoppedProcess();
    if (!command.program || /[\0\r\n]/.test(command.program)) {
      throw new Refusal("invalid", { en: "Invalid program name.", zh: "无效的程序名称。" });
    }
    if (stats.active >= slots) {
      await new Promise<void>((resolve, reject) => {
        const enter = () => {
          waiting.delete(enter);
          signal.removeEventListener("abort", cancel);
          resolve();
        };
        const cancel = () => {
          waiting.delete(enter);
          reject(stoppedProcess());
        };
        waiting.add(enter);
        signal.addEventListener("abort", cancel, { once: true });
      });
    } else {
      stats.active++;
      stats.peak = Math.max(stats.peak, stats.active);
    }
    try {
      if (signal.aborted) throw stoppedProcess();
      stats.starts++;
      return work();
    } catch (error) {
      release();
      throw error;
    }
  }

  function release() {
    const next = waiting.values().next().value;
    if (next) next();
    else stats.active--;
  }

  function snapshot<T extends ProcessOpenCommand>(command: T): T {
    return { ...command, args: [...command.args], ...(command.env && { env: { ...command.env } }) };
  }

  function track<T>(task: Promise<T>): Promise<T> {
    running.add(task);
    const forget = () => { running.delete(task); };
    void task.then(forget, forget);
    return task;
  }

  const service: Processes = {
    windows: options.windows ?? false,
    run(request, callSignal) {
      const command = snapshot(request);
      const signal = AbortSignal.any([options.signal, lifetime.signal, callSignal]);
      return track(start(command, signal, () => {
        if (command.input !== undefined) stats.bytesIn += size(command.input);
        return driver.run(command, signal, limit).then(result => {
          if (signal.aborted) throw stoppedProcess();
          stats.bytesOut += result.out.byteLength + size(result.err);
          if (result.out.byteLength > limit) throw outputLimit();
          return result;
        }).finally(release);
      }));
    },
    open(request, callSignal) {
      const command = snapshot(request);
      const stop = new AbortController();
      const signal = AbortSignal.any([options.signal, lifetime.signal, callSignal, stop.signal]);
      if (signal.aborted) throw stoppedProcess();
      let controller: ReadableStreamDefaultController<Uint8Array>;
      let failure: Refusal | undefined;
      const stream = new ReadableStream<Uint8Array>({
        start(value) { controller = value; },
        cancel() { stop.abort(); },
      }, { highWaterMark: limit, size: chunk => chunk.byteLength });
      const receive = (chunk: Uint8Array) => {
        if (signal.aborted) return;
        stats.bytesOut += chunk.byteLength;
        if (chunk.byteLength > (controller.desiredSize ?? 0)) {
          failure = outputLimit();
          stop.abort();
        } else {
          controller.enqueue(chunk);
        }
      };
      const opened = start(command, signal, async () => {
        try { return await driver.open(command, signal, receive); }
        catch (error) { release(); throw error; }
      });
      const ended = track(opened.then(handle => handle.ended.finally(release)).then(code => {
        if (signal.aborted) throw stoppedProcess();
        controller.close();
        return code;
      }).catch(error => {
        controller.error(failure ?? error);
        throw failure ?? error;
      }));
      const err = opened.then(handle => handle.err ?? handle.ended.then(() => "", () => "")).catch(() => "");
      const folder = opened.then(handle => handle.folder ?? "");
      const errStream: AsyncIterable<Uint8Array> = {
        async *[Symbol.asyncIterator]() {
          const handle = await opened;
          if (!handle.errStream) return;
          const it = handle.errStream[Symbol.asyncIterator]();
          try {
            for (;;) {
              const next = await it.next();
              if (next.done) return;
              yield next.value;
            }
          } finally { await it.return?.(); }
        },
      };
      void folder.catch(() => undefined);
      return {
        ended,
        err,
        errStream,
        folder,
        async write(data) {
          const handle = await opened;
          if (signal.aborted) throw stoppedProcess();
          await handle.write(data);
          stats.bytesIn += size(data);
        },
        async closeInput() {
          const handle = await opened;
          if (signal.aborted) throw stoppedProcess();
          await handle.closeInput?.();
        },
        out: {
          async *[Symbol.asyncIterator]() {
            const reader = stream.getReader();
            try {
              while (true) {
                const item = await reader.read();
                if (item.done) return;
                yield item.value;
              }
            } finally {
              reader.releaseLock();
              stop.abort();
            }
          },
        },
      };
    },
  };
  return {
    service,
    get stats() { return { ...stats }; },
    async dispose() {
      lifetime.abort();
      await Promise.allSettled(running);
    },
  };
}

export async function createObsidianProcesses(options: {
  readonly desktop: boolean;
  readonly signal: AbortSignal;
  readonly maxConcurrent?: number;
  readonly maxOutputBytes?: number;
  readonly vault?: string;
  readonly told?: (words: { readonly en: string; readonly zh: string }) => void;
}) {
  if (!options.desktop) return undefined;
  const mod = await import("../desktop/processes.ts");
  return mod.createDesktopProcesses({
    signal: options.signal,
    ...(options.maxConcurrent !== undefined ? { maxConcurrent: options.maxConcurrent } : {}),
    ...(options.maxOutputBytes !== undefined ? { maxOutputBytes: options.maxOutputBytes } : {}),
    ...(options.vault !== undefined ? { vault: options.vault } : {}),
    ...(options.told !== undefined ? { told: options.told } : {}),
  });
}
