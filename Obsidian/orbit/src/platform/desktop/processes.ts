import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { Refusal } from "../../kernel/index.ts";
import type { ProcessOpenCommand } from "../../contracts/services.ts";
import { manageProcesses, outputLimit, stoppedProcess, type ProcessesController } from "../services/processes.ts";

import { entry, environment } from "./program.ts";
import { jobFailed, windowsJob } from "./windows-job.ts";

const DEFAULT_STDERR_LIMIT = 256 * 1024;
const GRACE_MS = 300;

interface Group {
  readonly child: ChildProcessWithoutNullStreams;
  force: boolean;
  failed: boolean;
  finishing?: Promise<boolean>;
}

function signalGroup(pid: number, signal: NodeJS.Signals | 0) {
  try { process.kill(-pid, signal); return "live"; }
  catch (error) { return (error as NodeJS.ErrnoException).code === "ESRCH" ? "gone" : "unknown"; }
}

class ProcessGroups {
  readonly #groups = new Map<number, Group>();
  readonly #windowsCleanup = new WeakMap<ChildProcessWithoutNullStreams, Promise<boolean>>();

  readonly spawnProgram = async (program: string, args: readonly string[], options: {
    cwd?: string;
    env: NodeJS.ProcessEnv;
    signal?: AbortSignal;
  }): Promise<ChildProcessWithoutNullStreams> => {
    const job = process.platform === "win32" ? await windowsJob() : undefined;
    try {
      if (options.signal?.aborted) throw stoppedProcess();
      const child = spawn(job?.file ?? program, job ? [program, ...args] : args, {
        ...(options.cwd !== undefined ? { cwd: options.cwd } : {}),
        env: options.env, shell: false, detached: !job, windowsHide: true, stdio: "pipe",
      });
      if (job) {
        const clean = new Promise<boolean>(resolve => {
          child.once("close", code => {
            void job.close().then(() => resolve(code !== jobFailed), () => resolve(false));
          });
        });
        this.#windowsCleanup.set(child, clean);
      }
      return child;
    } catch (error) {
      await job?.close();
      throw error;
    }
  };

  readonly stopPid = (pid: number, force: boolean): void => {
    const group = this.#groups.get(pid);
    if (!group || group.finishing || group.force) return;
    if (process.platform === "win32") {
      if (group.child.exitCode !== null || group.child.signalCode !== null) return;
      if (!group.child.kill("SIGKILL")) group.failed = true;
      else group.force = true;
    } else {
      const result = signalGroup(pid, force ? "SIGKILL" : "SIGTERM");
      group.force = force || result === "gone";
    }
  };

  async #reap(pid: number, group: Group) {
    if (process.platform === "win32") return await this.#windowsCleanup.get(group.child) === true && !group.failed;
    this.stopPid(pid, true);
    for (const ms of [4, 8, 16, 32, 64, 128, 256]) {
      if (this.#groups.get(pid) !== group) return false;
      const state = signalGroup(pid, 0);
      if (state === "gone") return true;
      await delay(ms);
    }
    return signalGroup(pid, 0) === "gone";
  }

  readonly finishGroup = (pid: number, _interrupted: boolean): Promise<boolean> => {
    const group = this.#groups.get(pid);
    if (!group) return Promise.resolve(false);
    return group.finishing ??= this.#reap(pid, group);
  };

  readonly #endAllGroups = (): void => {
    for (const pid of this.#groups.keys()) this.stopPid(pid, true);
  };

  readonly trackGroup = (pid: number, child: ChildProcessWithoutNullStreams): void => {
    if (pid !== child.pid || pid <= 0 || this.#groups.has(pid)) throw new Error("Invalid process group owner");
    if (!this.#groups.size) process.once("exit", this.#endAllGroups);
    this.#groups.set(pid, { child, force: false, failed: false });
  };

  readonly untrackGroup = (pid: number): void => {
    this.#groups.delete(pid);
    if (!this.#groups.size) process.off("exit", this.#endAllGroups);
  };
}

export const { spawnProgram, stopPid, finishGroup, trackGroup, untrackGroup } = new ProcessGroups();

function startFailure(command: ProcessOpenCommand, error: unknown): Refusal {
  if (error instanceof Refusal) return error;
  if ((error as NodeJS.ErrnoException).code === "ENOENT") {
    return new Refusal("missing", { en: `Program not found: ${command.program}`, zh: `找不到程序：${command.program}` });
  }
  return new Refusal("failed", { en: "Could not start the external process.", zh: "无法启动外部进程。" });
}

export function createDesktopProcesses(options: {
  readonly signal: AbortSignal;
  readonly maxConcurrent?: number;
  readonly maxOutputBytes?: number;
  readonly defaultCwd?: string;
}): ProcessesController {
  async function launch(command: ProcessOpenCommand, signal: AbortSignal, receive: (chunk: Buffer) => void, stderr?: (chunk: Buffer) => void) {
    const cwd = command.cwd ?? options.defaultCwd;
    let child: ChildProcessWithoutNullStreams;
    try {
      const { path, args } = await entry(command, options.defaultCwd);
      child = await spawnProgram(path, args, {
        ...(cwd !== undefined ? { cwd } : {}), env: environment(command.env), signal,
      });
    } catch (error) {
      throw startFailure(command, error);
    }

    const pid = child.pid;
    if (pid) trackGroup(pid, child);
    let failure: Refusal | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let reaping: Promise<boolean> | undefined;
    const closePipes = () => {
      child.stdin.destroy();
      child.stdout.destroy();
      child.stderr.destroy();
    };
    const stop = (reason: Refusal) => {
      if (failure) return;
      failure = reason;
      if (pid && !reaping) {
        stopPid(pid, false);
        timer = setTimeout(() => stopPid(pid, true), GRACE_MS);
      }
      closePipes();
    };
    const onAbort = () => stop(stoppedProcess());
    signal.addEventListener("abort", onAbort, { once: true });

    const ended = new Promise<number>((resolve, reject) => {
      child.once("error", error => stop(startFailure(command, error)));
      child.stdin.on("error", (error: NodeJS.ErrnoException) => {
        if (error.code !== "EPIPE") stop(stoppedProcess());
      });
      child.stdout.on("error", onAbort);
      child.stderr.on("error", onAbort);
      child.stdout.on("data", (chunk: Buffer) => {
        if (failure) return;
        try { receive(chunk); }
        catch (error) { stop(error instanceof Refusal ? error : stoppedProcess()); }
      });
      if (stderr) child.stderr.on("data", stderr);
      else child.stderr.resume();
      child.once("exit", () => {
        clearTimeout(timer);
        if (pid) reaping = finishGroup(pid, Boolean(failure));
        timer = setTimeout(closePipes, GRACE_MS);
      });
      child.once("close", async code => {
        clearTimeout(timer);
        signal.removeEventListener("abort", onAbort);
        if (pid) {
          if (!await (reaping ?? finishGroup(pid, Boolean(failure)))) {
            failure = new Refusal("failed", { en: "A helper process did not stop.", zh: "子进程未能停止。" });
          }
          untrackGroup(pid);
        }
        if (failure) reject(failure);
        else resolve(code ?? -1);
      });
    });
    if (signal.aborted) onAbort();
    return { child, ended };
  }

  return manageProcesses({ ...options, windows: process.platform === "win32" }, {
    async run(command, signal, limit) {
      const chunks: Buffer[] = [];
      let total = 0;
      let err = "";
      const { child, ended } = await launch(command, signal, chunk => {
        total += chunk.byteLength;
        if (total > limit) throw outputLimit();
        chunks.push(chunk);
      }, chunk => { err = (err + chunk.toString("utf8")).slice(-DEFAULT_STDERR_LIMIT); });
      child.stdin.end(command.input);
      const code = await ended;
      const out = Buffer.concat(chunks, total);
      return { code, out: new Uint8Array(out.buffer, out.byteOffset, out.byteLength), err };
    },
    async open(command, signal, receive) {
      let errText = "";
      const { child, ended } = await launch(
        command,
        signal,
        chunk => receive(new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength)),
        chunk => { errText = (errText + chunk.toString("utf8")).slice(-DEFAULT_STDERR_LIMIT); },
      );
      const err = ended.then(() => errText, () => errText);
      return {
        ended,
        err,
        async write(data) {
          if (signal.aborted || !child.stdin.writable) throw stoppedProcess();
          await new Promise<void>((resolve, reject) => {
            child.stdin.write(data, error => error ? reject(stoppedProcess()) : resolve());
          });
        },
        async closeInput() {
          if (signal.aborted) throw stoppedProcess();
          if (child.stdin.writableEnded || child.stdin.destroyed) return;
          await new Promise<void>(resolve => { child.stdin.end(() => resolve()); });
        },
      };
    },
  });
}
