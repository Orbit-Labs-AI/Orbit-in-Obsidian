import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { link, lstat, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { inspectWindows } from "../windows-job.ts";

const age = 10 * 60 * 1000;
const absent = (error: NodeJS.ErrnoException) => { if (error.code !== "ENOENT") throw error; return null; };

async function idle(file: string, signal: AbortSignal) {
  if (process.platform === "win32") return await inspectWindows("--index", [file], signal) === "free";
  const { stdout } = await promisify(execFile)("/bin/ps", ["-A", "-o", "comm="], {
    signal, timeout: 5000, env: { LC_ALL: "C" }, maxBuffer: 4 * 1024 * 1024,
  });
  return !!stdout.trim() && !stdout.split("\n").some(line => /(?:^|\/)git(?:-.+)?$/i.test(line.trim()));
}

async function identity(file: string) {
  const s = await lstat(file, { bigint: true }).catch(absent);
  if (!s?.isFile() || !s.ino || s.nlink !== 1n || Number(s.mtimeMs) + age >= Date.now()) return null;
  if (process.platform !== "win32" && Number(s.uid) !== process.geteuid?.()) return null;
  const stamp = [s.dev, s.ino, s.size, s.mode, s.uid, s.mtimeNs, s.birthtimeNs].join(":");
  return { stamp, version: createHash("sha256").update(stamp + ":" + s.ctimeNs).digest("hex") };
}

export class IndexLock {
  readonly #path: string;
  readonly #idle: typeof idle;
  constructor(folder: string, check = idle) {
    this.#path = join(folder, "index.lock");
    this.#idle = check;
  }

  async #inspect(signal: AbortSignal) {
    signal.throwIfAborted();
    const first = await identity(this.#path);
    if (!first || !await this.#idle(this.#path, signal)) return null;
    signal.throwIfAborted();
    return (await identity(this.#path))?.version === first.version ? first : null;
  }

  async offer(signal: AbortSignal) { return (await this.#inspect(signal))?.version ?? null; }

  async clear(version: string, signal: AbortSignal) {
    const old = await this.#inspect(signal);
    if (!old || old.version !== version) return false;
    signal.throwIfAborted();
    const aside = this.#path + ".orbit-" + randomUUID();
    if (await rename(this.#path, aside).catch(absent) === null) return false;
    let confirmed = false;
    try {
      if ((await identity(aside))?.stamp !== old.stamp || !await this.#idle(aside, signal)) return false;
      signal.throwIfAborted();
      confirmed = true;
    } finally {
      if (!confirmed) await link(aside, this.#path);
      await rm(aside);
    }
    return true;
  }
}
