import { execFileSync, spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, readlinkSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { StringDecoder } from "node:string_decoder";
import { setTimeout as delay } from "node:timers/promises";
import { Refusal } from "../../kernel/index.ts";
import type { ProcessOpenCommand } from "../../contracts/services.ts";
import { manageProcesses, outputLimit, stoppedProcess, type ProcessesController } from "../services/processes.ts";

import { fetchedBuilds } from "./local-embeddings.ts";
import { EmbeddingPrograms, entry, OcrPrograms } from "./program.ts";
import { jobFailureReason, jobsAvailable, windowsJob } from "./windows-job.ts";

const DEFAULT_STDERR_LIMIT = 256 * 1024;
const GRACE_MS = 300;
const wholly = { recursive: true, force: true, maxRetries: 3, retryDelay: 50 } as const;

interface Group {
  readonly child: ChildProcessWithoutNullStreams;
  readonly folder: string | undefined;
  force: boolean;
  failed: boolean;
  finishing?: Promise<boolean>;
  readonly descendants: Set<number>;
  reason?: string;
}

function signalGroup(pid: number, signal: NodeJS.Signals | 0) {
  try { process.kill(-pid, signal); return "live"; }
  catch (error) { return (error as NodeJS.ErrnoException).code === "ESRCH" ? "gone" : "unknown"; }
}

function signalPid(pid: number, signal: NodeJS.Signals | 0): boolean {
  try { process.kill(pid, signal); return true; }
  catch (error) { return (error as NodeJS.ErrnoException).code !== "ESRCH"; }
}

interface Kept {
  readonly pid: number;
  readonly start: string;
  readonly folder: string;
  readonly owner: { readonly pid: number; readonly start: string };
}
type Words = { readonly en: string; readonly zh: string };

const tidy = (text: string): string => text.trim().replace(/\s+/g, " ");
const psEnv = { ...process.env, LC_ALL: "C", LANG: "C", TZ: "UTC" };

function psField(pid: number, field: string): string | undefined {
  try {
    const out = execFileSync("ps", ["-o", field + "=", "-p", String(pid)], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 2000, env: psEnv });
    return tidy(out) || undefined;
  } catch { return undefined; }
}
const startOf = (pid: number): string | undefined => psField(pid, "lstart");

function commandOf(pid: number): string {
  try { return execFileSync("ps", ["-o", "command=", "-p", String(pid)], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 2000, env: psEnv }); }
  catch { return ""; }
}

function cwdOf(pid: number): string | undefined {
  if (process.platform === "linux") {
    try { return realpathSync(readlinkSync("/proc/" + pid + "/cwd")); } catch { return undefined; }
  }
  try {
    const out = execFileSync("lsof", ["-a", "-p", String(pid), "-d", "cwd", "-Fn"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 3000 });
    const line = out.split("\n").find(one => one.startsWith("n"));
    return line ? realpathSync(line.slice(1)) : undefined;
  } catch { return undefined; }
}

function isOwnFolder(folder: unknown): folder is string {
  if (typeof folder !== "string" || !folder || basename(folder).indexOf("orbit-program-") !== 0) return false;
  try { return join(dirname(folder), basename(folder)) === folder && realpathSync(dirname(folder)) === realpathSync(tmpdir()); }
  catch { return false; }
}

class Running {
  readonly #file: string | undefined;
  readonly #kept: Map<number, Kept>;
  constructor(file: string | undefined) {
    this.#file = file;
    this.#kept = new Map(file ? Running.#read(file).map(one => [one.pid, one]) : []);
  }
  static #read(file: string): Kept[] {
    let raw: unknown;
    try { raw = JSON.parse(readFileSync(file, "utf8")); } catch { return []; }
    if (!Array.isArray(raw)) return [];
    return raw.flatMap(one => {
      if (one === null || typeof one !== "object") return [];
      const item = one as Record<string, unknown>, owner = item.owner as Record<string, unknown> | undefined;
      if (typeof item.pid !== "number" || !Number.isInteger(item.pid) || item.pid <= 0) return [];
      if (!isOwnFolder(item.folder) || typeof item.start !== "string" || !item.start) return [];
      if (!owner || typeof owner.pid !== "number" || !Number.isInteger(owner.pid) || owner.pid <= 0 || typeof owner.start !== "string" || !owner.start) return [];
      return [{ pid: item.pid, start: item.start, folder: item.folder, owner: { pid: owner.pid, start: owner.start } }];
    });
  }
  get file(): string | undefined { return this.#file; }
  all(): readonly Kept[] { return [...this.#kept.values()]; }
  #write(): void {
    if (!this.#file) return;
    if (!this.#kept.size) { rmSync(this.#file, { force: true }); return; }
    mkdirSync(dirname(this.#file), { recursive: true });
    const temp = this.#file + ".part";
    writeFileSync(temp, JSON.stringify([...this.#kept.values()]), { mode: 0o600 });
    renameSync(temp, this.#file);
  }
  keep(one: Kept): void { this.#kept.set(one.pid, one); this.#write(); }
  drop(pid: number): void { if (this.#kept.delete(pid)) this.#write(); }
}

function removeOwnFolder(folder: string): void {
  if (!isOwnFolder(folder)) return;
  try { rmSync(folder, wholly); } catch { return; }
}

function leftoverWords(pid: number, why: "owner" | "unsure"): Words {
  return why === "owner"
    ? {
      en: `Orbit left process ${pid} running because the Obsidian that started it is still open.`,
      zh: `启动进程 ${pid} 的 Obsidian 仍开着，Orbit 没有结束它。`,
    }
    : {
      en: `Orbit found process ${pid}, which it started in an earlier session, but it can no longer be sure it is the same process. It left it running.`,
      zh: `Orbit 找到了它在之前的会话中启动的进程 ${pid}，但已无法确认现在还是同一个进程，因此没有结束它。`,
    };
}

async function reapAll(running: Running, told: ((words: Words) => void) | undefined): Promise<void> {
  for (const one of running.all()) {
    const { pid, folder, owner } = one;
    if (pid === process.pid || pid === process.ppid) { running.drop(pid); continue; }
    if (!signalPid(pid, 0)) { running.drop(pid); removeOwnFolder(folder); continue; }
    if (pid === owner.pid || owner.pid === process.ppid) { running.drop(pid); continue; }
    if (signalPid(owner.pid, 0) && startOf(owner.pid) === owner.start) {
      told?.(leftoverWords(pid, "owner"));
      running.drop(pid);
      continue;
    }
    const start = startOf(pid), group = Number(psField(pid, "pgid"));
    let real: string | undefined;
    try { real = realpathSync(folder); } catch { real = undefined; }
    const inFolder = real !== undefined && (cwdOf(pid) === real || commandOf(pid).includes(folder) || commandOf(pid).includes(real));
    const sure = start !== undefined && start === one.start && group === pid && inFolder;
    if (!sure) { told?.(leftoverWords(pid, "unsure")); running.drop(pid); continue; }
    signalGroup(pid, "SIGTERM");
    signalPid(pid, "SIGTERM");
    for (const ms of [4, 8, 16, 32, 64, 128, 256]) {
      if (!signalPid(pid, 0) && signalGroup(pid, 0) === "gone") break;
      await delay(ms);
    }
    if (signalPid(pid, 0) || signalGroup(pid, 0) !== "gone") {
      signalGroup(pid, "SIGKILL");
      signalPid(pid, "SIGKILL");
      await delay(32);
    }
    if (signalPid(pid, 0)) { running.keep(one); told?.(leftoverWords(pid, "unsure")); continue; }
    running.drop(pid);
    removeOwnFolder(folder);
  }
}

function descendantsOf(roots: Iterable<number>): number[] {
  let lines: string[];
  try { lines = execFileSync("ps", ["-eo", "pid=,ppid="], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 2000 }).split("\n"); }
  catch { return []; }
  const children = new Map<number, number[]>();
  for (const line of lines) {
    const [pid, ppid] = line.trim().split(/\s+/).map(Number);
    if (!Number.isInteger(pid) || !Number.isInteger(ppid)) continue;
    const list = children.get(ppid!);
    if (list) list.push(pid!); else children.set(ppid!, [pid!]);
  }
  const found = new Set<number>(), queue = [...roots];
  for (let root; (root = queue.pop()) !== undefined;) {
    for (const child of children.get(root) ?? []) if (!found.has(child)) { found.add(child); queue.push(child); }
  }
  return [...found];
}

class ProcessGroups {
  readonly #groups = new Map<number, Group>();
  readonly #windowsCleanup = new WeakMap<ChildProcessWithoutNullStreams, Promise<{ code: number | null; reason?: string }>>();
  readonly #taskkill = new WeakMap<ChildProcessWithoutNullStreams, Promise<boolean>>();

  #killTree(child: ChildProcessWithoutNullStreams, pid: number): Promise<boolean> {
    const existing = this.#taskkill.get(child);
    if (existing) return existing;
    const task = new Promise<boolean>(resolve => {
      try {
        const killer = spawn("taskkill.exe", ["/PID", String(pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
        killer.once("error", () => resolve(false));
        killer.once("close", code => resolve(code === 0));
      } catch { resolve(false); }
    });
    this.#taskkill.set(child, task);
    return task;
  }

  readonly spawnProgram = async (program: string, args: readonly string[], options: {
    cwd?: string;
    env: NodeJS.ProcessEnv;
    signal?: AbortSignal;
  }): Promise<ChildProcessWithoutNullStreams> => {
    let job: Awaited<ReturnType<typeof windowsJob>> | undefined;
    if (process.platform === "win32" && await jobsAvailable()) {
      try { job = await windowsJob(); } catch { job = undefined; }
    }
    try {
      if (options.signal?.aborted) throw stoppedProcess();
      const child = spawn(job?.file ?? program, job ? [program, ...args] : args, {
        ...(options.cwd !== undefined ? { cwd: options.cwd } : {}),
        env: options.env, shell: false, detached: !job, windowsHide: true, stdio: "pipe",
      });
      if (job) {
        const clean = new Promise<{ code: number | null; reason?: string }>(resolve => {
          child.once("close", code => {
            const reason = code === null ? undefined : jobFailureReason(code) ?? undefined;
            void job.close().then(
              () => resolve({ code, ...(reason ? { reason } : {}) }),
              error => resolve({ code, reason: reason ?? "Windows job folder could not be removed (" + ((error as NodeJS.ErrnoException).code ?? "error") + ")" }),
            );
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
      if (this.#windowsCleanup.has(group.child)) {
        if (!group.child.kill("SIGKILL")) group.failed = true;
        else group.force = true;
      } else {
        void this.#killTree(group.child, pid);
        group.force = true;
      }
    } else {
      for (const child of descendantsOf([pid])) group.descendants.add(child);
      for (const child of group.descendants) signalPid(child, force ? "SIGKILL" : "SIGTERM");
      signalGroup(pid, force ? "SIGKILL" : "SIGTERM");
      group.force = force;
    }
  };

  async #reap(pid: number, group: Group) {
    if (process.platform === "win32") {
      const clean = this.#windowsCleanup.get(group.child);
      if (clean) {
        const { code, reason } = await clean;
        if (reason) { group.reason ??= reason; return false; }
        if (code === null && (group.force || group.child.signalCode !== null)) return !group.failed;
        return code !== null && !group.failed;
      }
      const killer = this.#taskkill.get(group.child);
      if (killer) return await killer && !group.failed;
      return !group.failed && (group.child.exitCode !== null || group.child.signalCode !== null);
    }
    this.stopPid(pid, true);
    const left = () => [...group.descendants].some(child => signalPid(child, 0));
    for (const ms of [4, 8, 16, 32, 64, 128, 256]) {
      if (this.#groups.get(pid) !== group) return false;
      if (signalGroup(pid, 0) === "gone" && !left()) return true;
      await delay(ms);
    }
    return signalGroup(pid, 0) === "gone" && !left();
  }

  readonly failure = (pid: number): string | undefined => this.#groups.get(pid)?.reason;

  readonly finishGroup = (pid: number, _interrupted: boolean): Promise<boolean> => {
    const group = this.#groups.get(pid);
    if (!group) return Promise.resolve(false);
    return group.finishing ??= this.#reap(pid, group);
  };

  readonly #endAllGroups = (): void => {
    for (const [pid, { folder }] of this.#groups) {
      this.stopPid(pid, true);
      if (folder) rmSync(folder, wholly);
    }
  };

  readonly trackGroup = (pid: number, child: ChildProcessWithoutNullStreams, folder?: string): void => {
    if (pid !== child.pid || pid <= 0 || this.#groups.has(pid)) throw new Error("Invalid process group owner");
    if (!this.#groups.size) process.once("exit", this.#endAllGroups);
    this.#groups.set(pid, { child, folder, force: false, failed: false, descendants: new Set() });
  };

  readonly untrackGroup = (pid: number): void => {
    this.#groups.delete(pid);
    if (!this.#groups.size) process.off("exit", this.#endAllGroups);
  };
}

export const { spawnProgram, stopPid, finishGroup, trackGroup, untrackGroup, failure: groupFailure } = new ProcessGroups();

function startFailure(command: ProcessOpenCommand, error: unknown): Refusal {
  if (error instanceof Refusal) return error;
  if ((error as NodeJS.ErrnoException).code === "ENOENT") {
    return new Refusal("missing", { en: `Program not found: ${command.program}`, zh: `找不到程序：${command.program}` });
  }
  return new Refusal("failed", { en: "Could not start the external process.", zh: "无法启动外部进程。" });
}

async function ownFolder(files: ProcessOpenCommand["files"] = {}): Promise<string> {
  const folder = await realpath(await mkdtemp(join(tmpdir(), "orbit-program-")));
  try {
    for (const [name, text] of Object.entries(files)) {
      if (basename(name) !== name) throw new Error("A file of a program has a plain name");
      await writeFile(join(folder, name), text, { mode: 0o600, flag: "wx" });
    }
    return folder;
  } catch (error) {
    await rm(folder, wholly);
    throw error;
  }
}


/** The end of what a program says beside its answer. A character that arrives in two pieces stays whole. */
function lastWords() {
  const decoder = new StringDecoder("utf8");
  let text = "";
  const add = (more: string): string => text = (text + more).slice(-DEFAULT_STDERR_LIMIT);
  return { take: (chunk: Buffer): void => { add(decoder.write(chunk)); }, end: (): string => add(decoder.end()).toWellFormed() };
}

export function createDesktopProcesses(options: {
  readonly signal: AbortSignal;
  readonly maxConcurrent?: number;
  readonly maxOutputBytes?: number;
  readonly vault?: string;
  readonly home?: string;
  readonly state?: string;
  readonly told?: (words: Words) => void;
}): ProcessesController & { programs: EmbeddingPrograms; reap(): Promise<void>; ocrCommand: OcrPrograms["command"]; ocrBinary: string } {
  const end = new AbortController(), embeddings = new EmbeddingPrograms(AbortSignal.any([options.signal, end.signal]), undefined, options.vault ? () => fetchedBuilds(options.vault!) : undefined);
  const ocr = new OcrPrograms(AbortSignal.any([options.signal, end.signal]));
  const record = process.platform === "win32" ? undefined
    : options.state !== undefined ? join(options.state, "processes.json")
    : options.vault !== undefined ? join(homedir(), ".cache", "orbit", "processes", createHash("sha256").update(options.vault).digest("hex").slice(0, 16) + ".json")
    : undefined;
  const running = new Running(record);
  let reaping: Promise<void> | undefined;
  const ownStart = record ? startOf(process.pid) ?? "" : "";
  async function launch(mode: "run" | "open", command: ProcessOpenCommand, signal: AbortSignal, receive: (chunk: Buffer) => void, stderr?: (chunk: Buffer) => void) {
    let child: ChildProcessWithoutNullStreams, own: string | undefined, folder: string, at: string;
    try {
      const start = await entry(command, options.vault, mode, options.home, embeddings, ocr);
      at = start.at;
      start.check?.();
      folder = command.cwd ?? (own = await ownFolder(command.files));
      start.check?.();
      child = await spawnProgram(start.path, start.args, { cwd: folder, env: start.env, signal });
    } catch (error) {
      if (own) await rm(own, wholly);
      throw startFailure(command, error);
    }

    const pid = child.pid;
    if (pid) {
      trackGroup(pid, child, own);
      if (record && own) {
        const start = startOf(pid);
        if (child.exitCode === null && child.signalCode === null && start && ownStart) running.keep({ pid, start, folder: own, owner: { pid: process.pid, start: ownStart } });
      }
    }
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
          if (!await (reaping ?? finishGroup(pid, Boolean(failure))) && !failure) {
            const why = groupFailure(pid);
            const winError = why?.match(/error (\d+)\)/)?.[1];
            failure = winError === "2" || winError === "3"
              ? new Refusal("missing", { en: "Program not found: " + command.program, zh: "找不到程序：" + command.program })
              : new Refusal("failed", { en: "Could not start the external process.", zh: "无法启动外部进程。" }, why ?? null);
          }
          untrackGroup(pid);
          running.drop(pid);
        }
        // What can't be removed now goes when the system clears its temporary files; the answer of the program counts all the same.
        if (own) await rm(own, wholly).catch(() => undefined);
        if (failure) reject(failure);
        else resolve(code ?? -1);
      });
    });
    if (signal.aborted) onAbort();
    return { child, ended, folder, at };
  }

  const controller = manageProcesses({ ...options, windows: process.platform === "win32" }, {
    async run(command, signal, limit) {
      const chunks: Buffer[] = [];
      let total = 0;
      const err = lastWords();
      const { child, ended, at } = await launch("run", command, signal, chunk => {
        total += chunk.byteLength;
        if (total > limit) throw outputLimit();
        chunks.push(chunk);
      }, err.take);
      child.stdin.end(command.input);
      const code = await ended;
      const out = Buffer.concat(chunks, total);
      return { code, out: new Uint8Array(out.buffer, out.byteOffset, out.byteLength), err: err.end(), program: at };
    },
    async open(command, signal, receive) {
      const words = lastWords(), chunks: Buffer[] = [], waiting: (() => void)[] = [];
      let closed = false, readers = 0;
      const wake = () => { for (const run of waiting.splice(0)) run(); };
      const stderr = (chunk: Buffer) => {
        words.take(chunk);
        if (!readers) return;
        chunks.push(Buffer.from(chunk));
        wake();
      };
      const { child, ended, folder } = await launch("open", command, signal, chunk => receive(new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength)), stderr);
      const finish = () => { closed = true; chunks.length = 0; wake(); };
      const errStream: AsyncIterable<Uint8Array> = {
        async *[Symbol.asyncIterator]() {
          readers++;
          try {
            for (;;) {
              while (chunks.length) yield chunks.shift()!;
              if (closed) return;
              await new Promise<void>(resolve => waiting.push(resolve));
            }
          } finally {
            readers--;
            if (!readers) chunks.length = 0;
          }
        },
      };
      return {
        ended,
        folder: Promise.resolve(folder),
        err: ended.then(() => { finish(); return words.end(); }, () => { finish(); return words.end(); }),
        errStream,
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
  const dispose = controller.dispose;
  const result = Object.assign(controller, {
    programs: embeddings,
    reap() { return reaping ??= record ? reapAll(running, options.told).catch(() => undefined) : Promise.resolve(); },
    ocrCommand: ocr.command,
    ocrBinary: ocr.binary,
    dispose() { end.abort(); return dispose(); },
  });
  return result;
}
