import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { Refusal } from "../../kernel/index.ts";
import type { ProcessCommand, ProcessHandle, ProcessOpenCommand, ProcessResult, Processes } from "../services/contract.ts";
import type { ProcessesController, ProcessStats } from "../services/processes.ts";

const DEFAULT_MAX_CONCURRENT = 4;
const DEFAULT_MAX_OUTPUT = 64 * 1024 * 1024;
const DEFAULT_STDERR_LIMIT = 256 * 1024;
const GRACE_MS = 300;

const groups = new Set<number>();

function signalGroup(pid: number, sig: NodeJS.Signals | 0): boolean {
  try {
    return process.kill(-pid, sig);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ESRCH" || (process.platform === "darwin" && code === "EPERM")) return false;
    return false;
  }
}

function stopPid(pid: number, force: boolean): void {
  if (process.platform === "win32") {
    try {
      spawnSync("taskkill.exe", ["/PID", String(pid), "/T", "/F"], { windowsHide: true, timeout: 2000 });
    } catch {}
    return;
  }
  signalGroup(pid, force ? "SIGKILL" : "SIGTERM");
}

async function finishGroup(pid: number): Promise<void> {
  if (process.platform === "win32") return;
  signalGroup(pid, "SIGKILL");
  for (const ms of [1, 2, 4, 8, 16, 32, 64, 128, 256]) {
    if (!signalGroup(pid, 0)) return;
    signalGroup(pid, "SIGKILL");
    await delay(ms);
  }
}

function endAllGroups(): void {
  for (const pid of groups) stopPid(pid, true);
}

function trackGroup(pid: number): void {
  if (!groups.size) process.once("exit", endAllGroups);
  groups.add(pid);
}

function untrackGroup(pid: number): void {
  groups.delete(pid);
  if (!groups.size) process.off("exit", endAllGroups);
}

function stoppedRefusal(): Refusal {
  return new Refusal("stopped", { en: "The external process was stopped.", zh: "外部进程已中止。" });
}

function missingProgramRefusal(program: string): Refusal {
  return new Refusal("missing", {
    en: `Program not found: ${program}`,
    zh: `找不到程序：${program}`,
  });
}

function validateProgram(program: string): void {
  if (!program || /[\0\r\n]/.test(program)) {
    throw new Refusal("invalid", { en: "Invalid program name.", zh: "无效的程序名称。" });
  }
}

export function createDesktopProcesses(options: {
  readonly signal: AbortSignal;
  readonly maxConcurrent?: number;
  readonly maxOutputBytes?: number;
  readonly defaultCwd?: string;
}): ProcessesController {
  const maxConcurrent = Math.max(1, options.maxConcurrent ?? DEFAULT_MAX_CONCURRENT);
  const maxOutputBytes = Math.max(1024, options.maxOutputBytes ?? DEFAULT_MAX_OUTPUT);
  const lifetime = new AbortController();
  const stats = { starts: 0, active: 0, peak: 0, bytesIn: 0, bytesOut: 0 };
  const queue = new Set<() => void>();
  const running = new Set<Promise<void>>();

  const onOuterAbort = () => { lifetime.abort(); };
  options.signal.addEventListener("abort", onOuterAbort, { once: true });

  const acquire = async (scope: AbortSignal): Promise<void> => {
    if (scope.aborted) throw stoppedRefusal();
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
        reject(stoppedRefusal());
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

  const spawnChild = (command: { readonly program: string; readonly args: readonly string[]; readonly cwd?: string; readonly env?: Readonly<Record<string, string>> }): ChildProcessWithoutNullStreams => {
    validateProgram(command.program);
    const cwd = command.cwd ?? options.defaultCwd;
    const env = command.env ? { ...process.env, ...command.env } : process.env;
    return spawn(command.program, [...command.args], {
      ...(cwd !== undefined ? { cwd } : {}),
      env,
      detached: process.platform !== "win32",
      windowsHide: true,
      stdio: "pipe",
    });
  };

  const service: Processes = {
    async run(command: ProcessCommand, callSignal: AbortSignal): Promise<ProcessResult> {
      const scope = AbortSignal.any([lifetime.signal, callSignal]);
      await acquire(scope);
      let child: ChildProcessWithoutNullStreams;
      try {
        if (scope.aborted) throw stoppedRefusal();
        child = spawnChild(command);
      } catch (error) {
        release();
        if (error instanceof Refusal) throw error;
        throw new Refusal("failed", { en: "Could not start the external process.", zh: "无法启动外部进程。" });
      }
      stats.starts++;
      const pid = child.pid;
      if (pid) trackGroup(pid);

      let failure: Refusal | undefined;
      let closed = false;
      let grace: ReturnType<typeof setTimeout> | undefined;
      let totalOut = 0;
      const stdoutChunks: Buffer[] = [];
      let stderrText = "";

      const killChild = (reason: Refusal) => {
        if (closed || failure) return;
        failure = reason;
        if (pid) {
          stopPid(pid, false);
          grace = setTimeout(() => stopPid(pid, true), GRACE_MS);
        }
        child.stdout.destroy();
        child.stderr.destroy();
      };

      const onAbort = () => killChild(stoppedRefusal());
      scope.addEventListener("abort", onAbort, { once: true });

      const lifecycle = new Promise<number>(resolve => {
        child.on("error", (err: NodeJS.ErrnoException) => {
          killChild(err.code === "ENOENT"
            ? missingProgramRefusal(command.program)
            : new Refusal("failed", { en: "External process failed to start.", zh: "外部进程启动失败。" }));
        });
        child.stdout.on("data", (chunk: Buffer) => {
          totalOut += chunk.length;
          stats.bytesOut += chunk.length;
          if (totalOut > maxOutputBytes) {
            killChild(new Refusal("too-large", { en: "Process output exceeded the size limit.", zh: "进程输出超出大小限制。" }));
            return;
          }
          stdoutChunks.push(chunk);
        });
        child.stderr.on("data", (chunk: Buffer) => {
          stats.bytesOut += chunk.length;
          stderrText = (stderrText + chunk.toString("utf8")).slice(-DEFAULT_STDERR_LIMIT);
        });
        child.stdin.on("error", () => {});
        const reap = () => {
          if (pid && process.platform !== "win32" && child.stdout.readableEnded && (child.exitCode !== null || child.signalCode !== null)) {
            stopPid(pid, true);
          }
        };
        child.once("exit", reap);
        child.stdout.once("end", reap);
        child.once("close", async code => {
          closed = true;
          clearTimeout(grace);
          scope.removeEventListener("abort", onAbort);
          if (pid) {
            await finishGroup(pid);
            untrackGroup(pid);
          }
          release();
          resolve(code ?? -1);
        });
      });

      const tracked = lifecycle.then(() => undefined);
      running.add(tracked);
      void tracked.finally(() => running.delete(tracked));

      if (command.input !== undefined) {
        stats.bytesIn += Buffer.byteLength(command.input);
        child.stdin.end(command.input);
      } else {
        child.stdin.end();
      }

      const code = await lifecycle;
      if (failure) throw failure;
      if (scope.aborted) throw stoppedRefusal();
      const joined = Buffer.concat(stdoutChunks, totalOut);
      return {
        code,
        out: new Uint8Array(joined.buffer, joined.byteOffset, joined.byteLength),
        err: stderrText,
      };
    },

    open(command: ProcessOpenCommand, callSignal: AbortSignal): ProcessHandle {
      const scope = AbortSignal.any([lifetime.signal, callSignal]);
      if (scope.aborted) throw stoppedRefusal();
      validateProgram(command.program);

      const outQueue: Uint8Array[] = [];
      const waiters: { resolve: (result: IteratorResult<Uint8Array>) => void; reject: (error: unknown) => void }[] = [];
      let streamClosed = false;
      let streamError: unknown;
      let child: ChildProcessWithoutNullStreams | undefined;
      let pid: number | undefined;
      let grace: ReturnType<typeof setTimeout> | undefined;
      let started = false;
      let closed = false;

      const closeStream = (error?: unknown) => {
        if (streamClosed) return;
        streamClosed = true;
        if (error !== undefined && streamError === undefined) streamError = error;
        while (waiters.length) {
          const waiter = waiters.shift()!;
          if (streamError !== undefined) waiter.reject(streamError);
          else waiter.resolve({ value: undefined, done: true });
        }
      };

      const pushChunk = (chunk: Uint8Array) => {
        if (streamClosed) return;
        const waiter = waiters.shift();
        if (waiter) waiter.resolve({ value: chunk, done: false });
        else outQueue.push(chunk);
      };

      const killActive = (reason?: Refusal) => {
        if (closed) return;
        if (pid) {
          stopPid(pid, false);
          grace = setTimeout(() => stopPid(pid!, true), GRACE_MS);
        }
        child?.stdout.destroy();
        child?.stdin.destroy();
        if (reason) closeStream(reason);
      };

      const ready = Promise.withResolvers<ChildProcessWithoutNullStreams>();
      const ended = (async (): Promise<number> => {
        try {
          await acquire(scope);
        } catch (error) {
          ready.reject(error);
          closeStream(error);
          throw error;
        }
        try {
          if (scope.aborted) throw stoppedRefusal();
          child = spawnChild(command);
        } catch (error) {
          release();
          const refusal = error instanceof Refusal
            ? error
            : new Refusal("failed", { en: "Could not start the external process.", zh: "无法启动外部进程。" });
          ready.reject(refusal);
          closeStream(refusal);
          throw refusal;
        }
        started = true;
        stats.starts++;
        pid = child.pid;
        if (pid) trackGroup(pid);
        ready.resolve(child);

        const onAbort = () => killActive(stoppedRefusal());
        scope.addEventListener("abort", onAbort, { once: true });

        let spawnFailure: Refusal | undefined;
        return await new Promise<number>((resolve, reject) => {
          child!.on("error", (err: NodeJS.ErrnoException) => {
            spawnFailure = err.code === "ENOENT"
              ? missingProgramRefusal(command.program)
              : new Refusal("failed", { en: "External process failed to start.", zh: "外部进程启动失败。" });
            killActive(spawnFailure);
          });
          child!.stdout.on("data", (chunk: Buffer) => {
            stats.bytesOut += chunk.length;
            pushChunk(new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength));
          });
          child!.stderr.on("data", (chunk: Buffer) => {
            stats.bytesOut += chunk.length;
          });
          child!.stdin.on("error", () => {});
          child!.once("close", async code => {
            closed = true;
            clearTimeout(grace);
            scope.removeEventListener("abort", onAbort);
            if (pid) {
              await finishGroup(pid);
              untrackGroup(pid);
            }
            release();
            if (spawnFailure) {
              closeStream(spawnFailure);
              reject(spawnFailure);
            } else if (scope.aborted) {
              const stop = stoppedRefusal();
              closeStream(stop);
              reject(stop);
            } else {
              closeStream();
              resolve(code ?? -1);
            }
          });
        });
      })();

      const tracked = ended.then(() => undefined, () => undefined);
      running.add(tracked);
      void tracked.finally(() => running.delete(tracked));
      void ready.promise.catch(() => undefined);

      const out: AsyncIterable<Uint8Array> = {
        [Symbol.asyncIterator]() {
          return {
            next(): Promise<IteratorResult<Uint8Array>> {
              if (outQueue.length) return Promise.resolve({ value: outQueue.shift()!, done: false });
              if (streamError !== undefined) {
                const err = streamError;
                streamError = undefined;
                return Promise.reject(err);
              }
              if (streamClosed) return Promise.resolve({ value: undefined, done: true });
              return new Promise((resolve, reject) => {
                waiters.push({ resolve, reject });
              });
            },
            return(): Promise<IteratorResult<Uint8Array>> {
              if (started && !closed) killActive();
              closeStream();
              return Promise.resolve({ value: undefined, done: true });
            },
          };
        },
      };

      return {
        async write(data) {
          if (scope.aborted || closed) throw stoppedRefusal();
          const activeChild = await ready.promise;
          if (scope.aborted || closed) throw stoppedRefusal();
          stats.bytesIn += Buffer.byteLength(data);
          await new Promise<void>((resolve, reject) => {
            activeChild.stdin.write(data, error => {
              if (error) reject(stoppedRefusal());
              else resolve();
            });
          });
        },
        out,
        ended,
      };
    },
  };

  async function dispose(): Promise<void> {
    options.signal.removeEventListener("abort", onOuterAbort);
    lifetime.abort();
    await Promise.all([...running]);
  }

  return {
    service,
    get stats(): ProcessStats {
      return { ...stats };
    },
    dispose,
  };
}
