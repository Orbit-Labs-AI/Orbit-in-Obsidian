import { rmSync } from "node:fs";
import { copyFile, lstat, mkdtemp, rename, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { finishGroup, groupFailure, spawnProgram, stopPid, trackGroup, untrackGroup } from "../processes.ts";

export type FailureKind =
  | "no-git" | "too-old" | "offline" | "authentication" | "rejected" | "locked" | "hook-refused"
  | "not-repository" | "subfolder" | "damaged" | "cancelled" | "disposed" | "output-limit"
  | "forbidden" | "branch-missing" | "ownership" | "no-space" | "checked-out" | "submodule"
  | "timeout" | "invalid-input" | "unsupported" | "shallow" | "failed";

export class GitError extends Error {
  readonly kind: FailureKind;
  readonly detail: string;
  constructor(kind: FailureKind, detail = "") {
    super("Git: " + kind + detail);
    this.name = "GitError";
    this.kind = kind;
    this.detail = detail;
  }
}

const secrets = /\b(?:gh[pousr]_[A-Za-z0-9]+|github_pat_[A-Za-z0-9_]+|glpat-[A-Za-z0-9_-]+|Bearer\s+\S+)\b/gi;

function safeWords(text: string): string {
  return text.replace(secrets, " ").replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+|\b[\w.-]+@[^\s:]+:\S+|\S*[\\/]\S*/gi, " ")
    .replace(/[\\/"'`@]+/g, " ").replace(/[^A-Za-z0-9 .,_=:()+-]/g, " ").replace(/\s+/g, " ").trim().slice(0, 120);
}

function describe(error: unknown): string {
  if (error instanceof GitError) return safeWords(error.detail || error.kind);
  if (error instanceof Error) {
    const code = (error as { code?: unknown }).code;
    const detail = (error as { detail?: unknown }).detail;
    return safeWords([typeof code === "string" ? code : "", typeof detail === "string" ? detail : ""].filter(Boolean).join(" "));
  }
  return "";
}

const causes: readonly (readonly [RegExp, string])[] = [
  [/file name too long|filename too long|path too long/i, "path too long"],
  [/unable to create directory|cannot create directory/i, "folder not created"],
  [/cannot lock ref|unable to create '[^']*\.lock'|unable to create lock file/i, "reference not locked"],
  [/permission denied|access is denied/i, "permission denied"],
];

export function failure(message: string, args: string[] = [], code?: number | null) {
  const command = args.find(arg => /^(?:fetch|push|rev-parse|log|cat-file|ls-tree|update-ref|check-ignore|worktree|fast-import|init|diff|for-each-ref|merge-base)$/.test(arg));
  const existing = command === "fetch" && /^error: fetching ref (refs\/remotes\/\S+) failed: reference already exists$/im.exec(message)?.[1];
  const kind =
    /^fatal: (?:not a git repository|.* does not appear to be a git repository)/im.test(message) ? "not-repository"
    : /detected dubious ownership/i.test(message) ? "ownership"
    : /no space left on device|disk quota exceeded/i.test(message) ? "no-space"
    : /fatal: Pathspec .* is in submodule /i.test(message) ? "submodule"
    : /^fatal: couldn't find remote ref refs\/heads\//im.test(message) ? "branch-missing"
    : /^fatal: Unable to create '.+\.lock': File exists|cannot lock ref .*\.lock.*File exists|cannot lock references|another git process|unable to lock .*\.lock/im.test(message)
      || (existing && args.some(arg => arg.endsWith(":" + existing))) ? "locked"
    : /^(?:fatal|error): (?:unable to|cannot|could not|failed to) (?:unlink|open|l?stat|remove|write|read file|create file) /im.test(message) ? "failed"
    : /hook declined|pre-receive hook|protected branch|GH006|GH013/i.test(message) ? "hook-refused"
    : /permission to .* denied to|write access .*not granted|not allowed to push|not permitted to push/i.test(message)
      || (command === "push" && /(?:HTTP |returned error: )403\b/i.test(message)) ? "forbidden"
    : /invalid credentials|HTTP Basic: Access denied|returned error: 40[13]|repository not found|authentication failed|could not read (?:Username|Password)|terminal prompts disabled|permission denied \(publickey|host key verification failed|HTTP (?:401|403)\b/i.test(message) ? "authentication"
    : /non-fast-forward|fetch first|\[(?:remote )?rejected\]|stale info|cannot lock ref .*is at .*expected/i.test(message) ? "rejected"
    : /operation timed out|early EOF|TLS connect error|SSL_|gnutls|schannel|unexpected disconnect|remote end hung up|could not read from remote repository|returned error: (?:5\d\d|429)|expected flush after ref listing|could not resolve (?:host|proxy|hostname)|failed to connect|connection (?:timed out|reset|refused|closed)|network is unreachable|no route to host|HTTP\/2 stream|curl (?:6|7|16|18|28|35|52|55|56|92)\b|HTTP (?:408|429|5\d\d)\b|operation too slow/i.test(message) ? "offline"
    : /no such ref: HEAD|corrupt|bad (?:object|tree|config|revision|ref)|invalid object|unable to read (?:tree|object|[a-f0-9]{40,64})|inflate:|unable to unpack|broken ref|missing (?:blob|tree|commit)|not a valid object/i.test(message) ? "damaged"
    : "failed";
  const detail = code === undefined ? "" : (command ?? "git") + ", exit " + (code ?? "signal");
  const cause = kind === "failed" ? causes.find(([pattern]) => pattern.test(message))?.[1] : undefined;
  const text = [detail, cause].filter(Boolean).join(": ");
  return new GitError(kind, text ? " (" + text + ")" : "");
}

export const gitNull = (platform: NodeJS.Platform = process.platform) => platform === "win32" ? "NUL" : "/dev/null";

export function gitPrefix(platform: NodeJS.Platform = process.platform) {
  const safeConfig = [
    "core.hooksPath=" + gitNull(platform), "core.fsmonitor=false", "core.precomposeUnicode=false", "credential.interactive=false",
    "gc.auto=0", "maintenance.auto=false", "core.filesRefLockTimeout=1000", "core.packedRefsTimeout=1000",
    ...(platform === "win32" ? ["core.longpaths=true"] : []),
  ];
  return ["--no-pager", "--no-replace-objects", "--no-optional-locks", ...safeConfig.flatMap(value => ["-c", value])];
}

export function gitEnvironment(profile = false, platform: NodeJS.Platform = process.platform, source: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const key of ["PATH", "HOME", "USERPROFILE", "SystemRoot", "TEMP", "TMP", "TMPDIR", "SSH_AUTH_SOCK",
    "XDG_CONFIG_HOME", "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "ALL_PROXY", "http_proxy", "https_proxy", "no_proxy", "all_proxy"]) {
    if (source[key]) env[key] = source[key];
  }
  if (!profile) {
    env.GIT_CONFIG_GLOBAL = gitNull(platform);
    env.GIT_CONFIG_NOSYSTEM = "1";
  }
  return {
    ...env, LC_ALL: "C", LANG: "C",
    GIT_NO_LAZY_FETCH: "1", GIT_TERMINAL_PROMPT: "0", GIT_ASKPASS: "", SSH_ASKPASS_REQUIRE: "never",
    GIT_ALLOW_PROTOCOL: "file:https:ssh", GIT_ATTR_NOSYSTEM: "1",
  };
}

export interface Run {
  signal?: AbortSignal | undefined;
  profile?: boolean;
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

const views = new Set<string>();
function removeViews() {
  for (const view of views) rmSync(view, { recursive: true, force: true });
}

export class GitProcess {
  readonly stats = { starts: 0, active: 0, peak: 0, bytesIn: 0, bytesOut: 0 };
  readonly root: string;
  readonly #options: Options;
  #view?: { GIT_DIR: string; GIT_COMMON_DIR: string; GIT_WORK_TREE: string };
  #shallow = false;
  #refresh: (() => Promise<void>) | undefined;
  readonly #lifetime = new AbortController();

  get shallow() { return this.#shallow; }
  requireFull() { if (this.#shallow) throw new GitError("shallow"); }
  readonly #queue = new Set<() => void>();
  readonly #running = new Set<Promise<void>>();

  constructor(root: string, options: Options = {}) {
    this.root = root;
    this.#options = options;
  }

  get commonView() {
    if (!this.#view) throw new GitError("disposed");
    return this.#view.GIT_COMMON_DIR;
  }

  async bind(gitDir: string, common: string, format: string, storage: string, shallow = false) {
    this.#shallow = shallow;
    const view = await mkdtemp(join(tmpdir(), "orbit-refs-")).catch(() => { throw new GitError("failed"); });
    if (!views.size) process.once("exit", removeViews);
    views.add(view);
    this.#view = { GIT_DIR: gitDir, GIT_COMMON_DIR: view, GIT_WORK_TREE: this.root };
    try {
      const windows = process.platform === "win32";
      const config = "[core]\nrepositoryformatversion=1\n" + (windows ? "longpaths=true\n" : "") + "[extensions]\nobjectformat=" + format + "\nrefstorage=" + storage + "\n";
      await writeFile(join(view, "config"), config);
      for (const name of ["objects", "refs", "reftable", "logs", "info", "worktrees"]) {
        await symlink(join(common, name), join(view, name), windows ? "junction" : "dir");
      }
      const files = ["HEAD", "packed-refs", ...shallow ? ["shallow"] : []];
      if (windows) {
        const stamps = new Map<string, string>();
        let active: Promise<void> | undefined;
        const refresh = async () => {
          for (const name of files) {
            const from = join(common, name), to = join(view, name);
            const info = await lstat(from, { bigint: true }).catch(error => {
              if (error.code !== "ENOENT") throw error;
              return null;
            });
            if (!info) {
              if (stamps.delete(name)) await rm(to, { force: true });
              continue;
            }
            if (!info.isFile()) throw new GitError("unsupported");
            const stamp = [info.dev, info.ino, info.size, info.ctimeNs, info.mtimeNs].join(":");
            if (stamps.get(name) === stamp) continue;
            await copyFile(from, to + ".new");
            await rename(to + ".new", to);
            stamps.set(name, stamp);
          }
        };
        this.#refresh = () => active ??= refresh().finally(() => { active = undefined; });
        await this.#refresh();
      } else for (const name of files) await symlink(join(common, name), join(view, name), "file");
    } catch {
      await this.dispose();
      throw new GitError("unsupported");
    }
  }

  async dispose() {
    this.#lifetime.abort();
    await Promise.all(this.#running);
    if (this.#view) {
      await rm(this.#view.GIT_COMMON_DIR, { recursive: true, force: true });
      views.delete(this.#view.GIT_COMMON_DIR);
      if (!views.size) process.off("exit", removeViews);
    }
  }

  check(signal?: AbortSignal) {
    if (this.#lifetime.signal.aborted) throw new GitError("disposed");
    if (signal?.aborted) throw new GitError("cancelled");
  }

  lifetime(signal?: AbortSignal) {
    this.check(signal);
    return signal ? AbortSignal.any([this.#lifetime.signal, signal]) : this.#lifetime.signal;
  }

  async #acquire(signal: AbortSignal) {
    if (this.stats.active >= (this.#options.concurrency ?? 4)) {
      await new Promise<void>((resolve, reject) => {
        const enter = () => {
          signal.removeEventListener("abort", cancel);
          this.#queue.delete(enter);
          resolve();
        };
        const cancel = () => {
          this.#queue.delete(enter);
          reject(new GitError(this.#lifetime.signal.aborted ? "disposed" : "cancelled"));
        };
        this.#queue.add(enter);
        signal.addEventListener("abort", cancel, { once: true });
      });
    } else {
      this.stats.active++;
      this.stats.peak = Math.max(this.stats.peak, this.stats.active);
    }
  }

  #release() {
    const enter = this.#queue.values().next().value;
    if (enter) enter();
    else this.stats.active--;
  }

  async *stream(args: string[], options: Run = {}): AsyncGenerator<Buffer> {
    const signal = this.lifetime(options.signal);
    await this.#acquire(signal);
    let child;
    try {
      this.check(signal);
      if (!options.env?.GIT_DIR) await this.#refresh?.();
      const cmd = this.#options.binary ?? "git";
      child = await spawnProgram(cmd, [...(this.#options.prefix ?? gitPrefix()), ...args], {
        cwd: options.env?.GIT_DIR ?? this.root,
        env: { ...gitEnvironment(options.profile), ...(!options.env?.GIT_DIR && this.#view), ...options.env },
        signal,
      });
    } catch (error) {
      this.#release();
      this.check(signal);
      const why = describe(error);
      throw error instanceof GitError ? new GitError(error.kind, safeWords(error.detail) ? " (" + safeWords(error.detail.replace(/^\s*\(|\)\s*$/g, "")) + ")" : "") : new GitError("failed", why ? " (" + why + ")" : "");
    }
    this.stats.starts++;
    const pid = child.pid;
    if (pid) trackGroup(pid, child);
    let error: GitError | undefined, closed = false, inputFailed = false, stderr = "", bytes = 0;
    let grace: ReturnType<typeof setTimeout> | undefined;
    const end = (kind: FailureKind) => {
      if (closed || error) return;
      error = new GitError(kind);
      if (pid) {
        stopPid(pid, false);
        grace = setTimeout(() => stopPid(pid, true), 400);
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
          (child.exitCode !== null || child.signalCode !== null)) stopPid(pid, true);
      };
      child.once("exit", reapAfterOutput);
      child.stdout.once("end", reapAfterOutput);
      child.once("close", async code => {
        closed = true;
        clearTimeout(timer);
        clearTimeout(idle);
        clearTimeout(grace);
        if (pid) {
          if (!await finishGroup(pid, Boolean(error))) {
            const why = groupFailure(pid);
            error ??= new GitError("failed", why ? " (" + safeWords(why) + ")" : " (process group did not end)");
          }
          untrackGroup(pid);
        }
        signal.removeEventListener("abort", cancel);
        if (code === null || !(options.ok ?? [0]).includes(code)) error ??= failure(stderr, args, code);
        if (error?.kind === "no-git" && !await stat(this.root).then(s => s.isDirectory(), () => false)) error = new GitError("not-repository");
        if (/^warning: ignoring broken ref|^error: (?:inflate|object .* is corrupt)/im.test(stderr)) error ??= new GitError("damaged");
        if (inputFailed || (stderr && (args.includes("check-ignore") || args.includes("check-attr")))) error ??= new GitError("failed");
        this.#release();
        resolve();
      });
    });
    this.#running.add(done);
    void done.then(() => this.#running.delete(done));
    signal.addEventListener("abort", cancel, { once: true });
    if (signal.aborted) cancel();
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
