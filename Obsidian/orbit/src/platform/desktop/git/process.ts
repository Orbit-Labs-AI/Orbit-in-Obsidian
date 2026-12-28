import { spawn, spawnSync } from "node:child_process";
import { stat } from "node:fs/promises";
import { devNull } from "node:os";
import { setTimeout as delay } from "node:timers/promises";

export type FailureKind =
  | "no-git" | "too-old" | "offline" | "authentication" | "rejected" | "locked" | "hook-refused"
  | "not-repository" | "damaged" | "cancelled" | "disposed" | "output-limit"
  | "forbidden" | "branch-missing" | "ownership" | "no-space" | "checked-out" | "submodule"
  | "timeout" | "invalid-input" | "unsupported" | "shallow" | "failed";

export class GitError extends Error {
  readonly kind: FailureKind;
  constructor(kind: FailureKind, detail = "") {
    super("Git: " + kind + detail);
    this.name = "GitError";
    this.kind = kind;
  }
}

export function failure(message: string, args: string[] = [], code?: number | null) {
  const command = args.find(arg => /^(?:fetch|push|rev-parse|log|cat-file|ls-tree|update-ref|check-ignore|worktree|fast-import|init|diff|for-each-ref|merge-base)$/.test(arg));
  const kind =
    /^fatal: (?:not a git repository|.* does not appear to be a git repository)/im.test(message) ? "not-repository"
    : /detected dubious ownership/i.test(message) ? "ownership"
    : /no space left on device|disk quota exceeded/i.test(message) ? "no-space"
    : /fatal: Pathspec .* is in submodule /i.test(message) ? "submodule"
    : /^fatal: couldn't find remote ref refs\/heads\//im.test(message) ? "branch-missing"
    : /^fatal: Unable to create '.+\.lock': File exists|cannot lock ref .*\.lock.*File exists|cannot lock references|another git process|unable to lock .*\.lock/im.test(message) ? "locked"
    : /^(?:fatal|error): (?:unable to|cannot|could not|failed to) (?:unlink|open|l?stat|remove|write|read file|create file) /im.test(message) ? "failed"
    : /hook declined|pre-receive hook|protected branch|GH006|GH013/i.test(message) ? "hook-refused"
    : /permission to .* denied to|write access .*not granted|not allowed to push|not permitted to push/i.test(message)
      || (command === "push" && /(?:HTTP |returned error: )403\b/i.test(message)) ? "forbidden"
    : /invalid credentials|HTTP Basic: Access denied|returned error: 40[13]|repository not found|authentication failed|could not read (?:Username|Password)|terminal prompts disabled|permission denied \(publickey|host key verification failed|HTTP (?:401|403)\b/i.test(message) ? "authentication"
    : /non-fast-forward|fetch first|\[(?:remote )?rejected\]|stale info|cannot lock ref .*is at .*expected/i.test(message) ? "rejected"
    : /operation timed out|early EOF|SSL_|gnutls|schannel|unexpected disconnect|remote end hung up|could not read from remote repository|returned error: (?:5\d\d|429)|expected flush after ref listing|could not resolve (?:host|proxy|hostname)|failed to connect|connection (?:timed out|reset|refused|closed)|network is unreachable|no route to host|HTTP\/2 stream|curl (?:6|7|16|18|28|35|52|55|56|92)\b|HTTP (?:408|429|5\d\d)\b|operation too slow/i.test(message) ? "offline"
    : /no such ref: HEAD|corrupt|bad (?:object|tree|config|revision|ref)|invalid object|unable to read (?:tree|object)|broken ref|missing (?:blob|tree|commit)|not a valid object/i.test(message) ? "damaged"
    : "failed";
  return new GitError(kind, code === undefined ? "" : " (" + (command ?? "git") + ", exit " + (code ?? "signal") + ")");
}

const safeConfig = [
  "core.hooksPath=" + devNull, "core.fsmonitor=false", "core.untrackedCache=false",
  "core.attributesFile=" + devNull, "core.precomposeUnicode=false", "core.pager=",
  "color.ui=false", "log.showSignature=false", "commit.gpgSign=false", "push.gpgSign=false",
  "credential.interactive=false", "protocol.ext.allow=never",
  "fetch.recurseSubmodules=false", "push.recurseSubmodules=no", "submodule.recurse=false",
  "gc.auto=0", "maintenance.auto=false", "core.filesRefLockTimeout=1000", "core.packedRefsTimeout=1000",
];

const prefix = ["--no-pager", "--no-replace-objects", "--no-optional-locks",
  ...safeConfig.flatMap(value => ["-c", value])];

function environment(network = false) {
  const env: NodeJS.ProcessEnv = {};
  for (const key of ["PATH", "HOME", "USERPROFILE", "SystemRoot", "TEMP", "TMP", "TMPDIR", "SSH_AUTH_SOCK"]) {
    if (process.env[key]) env[key] = process.env[key];
  }
  if (network) {
    for (const key of ["XDG_CONFIG_HOME", "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "ALL_PROXY", "http_proxy", "https_proxy", "no_proxy", "all_proxy"]) {
      if (process.env[key]) env[key] = process.env[key];
    }
  } else {
    env.GIT_CONFIG_GLOBAL = devNull;
    env.GIT_CONFIG_NOSYSTEM = "1";
  }
  return {
    ...env, LC_ALL: "C", LANG: "C",
    GIT_NO_LAZY_FETCH: "1", GIT_TERMINAL_PROMPT: "0", GIT_ASKPASS: "", SSH_ASKPASS_REQUIRE: "never",
    GIT_SSH_COMMAND: "ssh -oBatchMode=yes -oStrictHostKeyChecking=yes",
    GIT_ALLOW_PROTOCOL: "file:https:ssh", GIT_ATTR_NOSYSTEM: "1",
  };
}

export interface Run {
  signal?: AbortSignal | undefined;
  walk?: boolean;
  batch?: boolean;
  network?: boolean;
  input?: string | Uint8Array | undefined;
  limit?: number;
  timeout?: number;
  idleTimeout?: number;
  ok?: number[];
  env?: NodeJS.ProcessEnv;
  progress?: ((percent: number) => void) | undefined;
}

interface Options {
  binary?: string;
  prefix?: string[];
  concurrency?: number;
}

const groups = new Set<number>();
class Slots {
  active = 0;
  queue = new Set<() => void>();
}

function signalGroup(pid: number, signal: NodeJS.Signals | 0) {
  try { return process.kill(-pid, signal); }
  catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ESRCH" || (process.platform === "darwin" && code === "EPERM")) return false;
    throw new GitError("failed");
  }
}

async function finishGroup(pid: number) {
  if (process.platform === "win32" || !signalGroup(pid, "SIGKILL")) return;
  for (const ms of [1, 2, 4, 8, 16, 32, 64, 128]) {
    await delay(ms);
    if (!signalGroup(pid, 0)) return;
  }
  throw new GitError("failed");
}

function stop(pid: number, force: boolean) {
  if (process.platform === "win32") {
    spawnSync("taskkill.exe", ["/PID", String(pid), "/T", "/F"], { windowsHide: true, timeout: 2000 });
    return;
  }
  signalGroup(pid, force ? "SIGKILL" : "SIGTERM");
}

function endGroups() {
  for (const pid of groups) stop(pid, true);
}

export class GitProcess {
  readonly stats = { starts: 0, active: 0, peak: 0, bytesIn: 0, bytesOut: 0 };
  readonly root: string;
  readonly #options: Options;
  readonly #lifetime = new AbortController();
  readonly #walks = new Slots();
  readonly #commands = new Slots();
  readonly #batches = new Slots();
  readonly #running = new Set<Promise<void>>();

  constructor(root: string, options: Options = {}) {
    this.root = root;
    this.#options = options;
  }

  async dispose() {
    this.#lifetime.abort();
    await Promise.all(this.#running);
  }

  check(signal?: AbortSignal) {
    if (this.#lifetime.signal.aborted) throw new GitError("disposed");
    if (signal?.aborted) throw new GitError("cancelled");
  }

  async #acquire(signal: AbortSignal, slots: Slots) {
    this.check(signal);
    if (slots.active >= (slots === this.#walks ? 3 : this.#options.concurrency ?? 1)) {
      await new Promise<void>((resolve, reject) => {
        const enter = () => {
          signal.removeEventListener("abort", cancel);
          slots.queue.delete(enter);
          resolve();
        };
        const cancel = () => {
          slots.queue.delete(enter);
          reject(new GitError(this.#lifetime.signal.aborted ? "disposed" : "cancelled"));
        };
        slots.queue.add(enter);
        signal.addEventListener("abort", cancel, { once: true });
      });
    } else {
      slots.active++;
      this.stats.active++;
      this.stats.peak = Math.max(this.stats.peak, this.stats.active);
    }
  }

  #release(slots: Slots) {
    const enter = slots.queue.values().next().value;
    if (enter) enter();
    else { slots.active--; this.stats.active--; }
  }

  async *stream(args: string[], options: Run = {}): AsyncGenerator<Buffer> {
    const signal = options.signal ? AbortSignal.any([this.#lifetime.signal, options.signal]) : this.#lifetime.signal;
    const slots = options.walk ? this.#walks : options.batch ? this.#batches : this.#commands;
    await this.#acquire(signal, slots);
    let child;
    try {
      this.check(signal);
      const cmd = this.#options.binary ?? "git";
      child = spawn(cmd, [...(this.#options.prefix ?? prefix), ...args], {
        cwd: options.network ? options.env?.GIT_DIR : this.root, env: { ...environment(options.network), ...options.env },
        detached: process.platform !== "win32", windowsHide: true, stdio: "pipe",
      });
    } catch (error) {
      this.#release(slots);
      throw error instanceof GitError ? error : new GitError("failed");
    }
    this.stats.starts++;
    const pid = child.pid;
    if (pid) {
      if (!groups.size) process.once("exit", endGroups);
      groups.add(pid);
    }
    let error: GitError | undefined, closed = false, inputFailed = false, stderr = "", bytes = 0;
    let grace: ReturnType<typeof setTimeout> | undefined;
    const end = (kind: FailureKind) => {
      if (closed || error) return;
      error = new GitError(kind);
      if (pid) {
        stop(pid, false);
        grace = setTimeout(() => stop(pid, true), 400);
      }
      child.stdout.destroy();
    };
    const cancel = () => end(this.#lifetime.signal.aborted ? "disposed" : "cancelled");
    const expire = () => end("timeout");
    const timer = setTimeout(expire, options.timeout ?? 60_000);
    let idle: ReturnType<typeof setTimeout> | undefined;
    const activity = () => {
      if (options.idleTimeout === undefined) return;
      clearTimeout(idle);
      idle = setTimeout(expire, options.idleTimeout);
    };
    activity();
    const count = (chunk: Buffer) => {
      bytes += chunk.length;
      this.stats.bytesOut += chunk.length;
      if (bytes > (options.limit ?? 256 * 1024 * 1024)) end("output-limit");
    };
    const done = new Promise<void>(resolve => {
      child.on("error", cause => end((cause as NodeJS.ErrnoException).code === "ENOENT" ? "no-git" : "failed"));
      const reapAfterOutput = () => {
        if (pid && process.platform !== "win32" && child.stdout.readableEnded &&
          (child.exitCode !== null || child.signalCode !== null)) stop(pid, true);
      };
      child.once("exit", reapAfterOutput);
      child.stdout.once("end", reapAfterOutput);
      child.once("close", async code => {
        closed = true;
        clearTimeout(timer);
        clearTimeout(idle);
        clearTimeout(grace);
        if (pid) {
          try { await finishGroup(pid); }
          catch { error = new GitError("failed"); }
          groups.delete(pid);
          if (!groups.size) process.off("exit", endGroups);
        }
        signal.removeEventListener("abort", cancel);
        if (code === null || !(options.ok ?? [0]).includes(code)) error ??= failure(stderr, args, code);
        if (error?.kind === "no-git" && !await stat(this.root).then(s => s.isDirectory(), () => false)) error = new GitError("not-repository");
        if (/^warning: ignoring broken ref|^error: (?:inflate|object .* is corrupt)/im.test(stderr)) error ??= new GitError("damaged");
        if (inputFailed) error ??= new GitError("failed");
        this.#release(slots);
        resolve();
      });
    });
    this.#running.add(done);
    void done.then(() => this.#running.delete(done));
    signal.addEventListener("abort", cancel, { once: true });
    child.stderr.on("data", (chunk: Buffer) => {
      count(chunk);
      const text = chunk.toString();
      stderr = (stderr + text).slice(-65536);
      if (options.progress || options.idleTimeout) {
        try {
          for (const match of text.matchAll(/\b(\d{1,3})%/g)) {
            activity();
            options.progress?.(Math.min(100, Number(match[1])));
          }
        } catch { end("failed"); }
      }
    });
    child.stderr.on("error", () => end("failed"));
    child.stdin.on("error", () => { inputFailed = true; });
    if (options.input !== undefined) this.stats.bytesIn += Buffer.byteLength(options.input);
    child.stdin.end(options.input);
    try {
      for await (const chunk of child.stdout) {
        count(chunk);
        if (error) break;
        yield chunk;
      }
      await done;
      if (error) throw error;
      this.check(signal);
    } catch (cause) {
      if (error?.kind === "no-git") await done;
      throw error ?? (cause instanceof GitError ? cause : new GitError("failed"));
    } finally {
      if (!closed) end("cancelled");
      await done;
    }
  }

  async read(args: string[], options: Run = {}) {
    const chunks: Buffer[] = [];
    for await (const chunk of this.stream(args, options)) chunks.push(chunk);
    return Buffer.concat(chunks);
  }

  async text(args: string[], options: Run = {}) {
    return (await this.read(args, options)).toString().replace(/\n$/, "");
  }
}
