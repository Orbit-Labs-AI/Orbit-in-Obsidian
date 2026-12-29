import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { Refusal } from "../../kernel/index.ts";
import type { ProcessOpenCommand } from "../../contracts/services.ts";
import { manageProcesses, outputLimit, stoppedProcess, type ProcessesController } from "../services/processes.ts";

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

export function stopPid(pid: number, force: boolean): void {
  if (process.platform === "win32") {
    spawnSync("taskkill.exe", ["/PID", String(pid), "/T", "/F"], { windowsHide: true, timeout: 2000 });
    return;
  }
  signalGroup(pid, force ? "SIGKILL" : "SIGTERM");
}

export async function finishGroup(pid: number, interrupted: boolean): Promise<boolean> {
  if (process.platform === "win32") return true;
  if (!signalGroup(pid, "SIGKILL") && !interrupted) return true;
  for (const ms of [4, 8, 16, 32, 64, 128, 256]) {
    await delay(ms);
    if (!signalGroup(pid, 0)) return true;
    signalGroup(pid, "SIGKILL");
  }
  return !signalGroup(pid, 0);
}

function endAllGroups(): void {
  for (const pid of groups) stopPid(pid, true);
}

export function trackGroup(pid: number): void {
  if (!groups.size) process.once("exit", endAllGroups);
  groups.add(pid);
}

export function untrackGroup(pid: number): void {
  groups.delete(pid);
  if (!groups.size) process.off("exit", endAllGroups);
}

function environment(command: ProcessOpenCommand): NodeJS.ProcessEnv {
  if (command.env) return { ...command.env };
  const env: NodeJS.ProcessEnv = {};
  for (const name of ["PATH", "HOME", "USERPROFILE", "SystemRoot", "PATHEXT", "TEMP", "TMP", "TMPDIR", "LANG", "LC_ALL"]) {
    const value = process.env[name];
    if (value !== undefined) env[name] = value;
  }
  return env;
}

function startFailure(command: ProcessOpenCommand, error: unknown): Refusal {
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
  function launch(command: ProcessOpenCommand, signal: AbortSignal, receive: (chunk: Buffer) => void, stderr?: (chunk: Buffer) => void) {
    const cwd = command.cwd ?? options.defaultCwd;
    let child: ChildProcessWithoutNullStreams;
    try {
      child = spawn(command.program, [...command.args], {
        ...(cwd !== undefined ? { cwd } : {}),
        env: environment(command),
        detached: process.platform !== "win32",
        windowsHide: true,
        stdio: "pipe",
      });
    } catch (error) {
      throw startFailure(command, error);
    }
    const pid = child.pid;
    if (pid) trackGroup(pid);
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
    return { child, ended };
  }

  return manageProcesses(options, {
    async run(command, signal, limit) {
      const chunks: Buffer[] = [];
      let total = 0;
      let err = "";
      const { child, ended } = launch(command, signal, chunk => {
        total += chunk.byteLength;
        if (total > limit) throw outputLimit();
        chunks.push(chunk);
      }, chunk => { err = (err + chunk.toString("utf8")).slice(-DEFAULT_STDERR_LIMIT); });
      child.stdin.end(command.input);
      const code = await ended;
      const out = Buffer.concat(chunks, total);
      return { code, out: new Uint8Array(out.buffer, out.byteOffset, out.byteLength), err };
    },
    open(command, signal, receive) {
      let errText = "";
      const { child, ended } = launch(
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
