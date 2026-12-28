import { randomUUID } from "node:crypto";
import { readFile, rename, rm, stat, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Clock } from "../../../kernel/index.ts";

const shared = Symbol.for("orbit-sync.locks"), beat = 20_000, silent = 60_000;
const tokens = (): Map<string, unknown> => (globalThis as unknown as Record<symbol, Map<string, unknown>>)[shared] ??= new Map();

function runs(pid: unknown, token: unknown): boolean {
  if (!Number.isInteger(pid) || (pid as number) <= 0) return false;
  if (pid === process.pid) return tokens().has(String(token));
  try { process.kill(pid as number, 0); return true; }
  catch (error) { return (error as NodeJS.ErrnoException).code === "EPERM"; }
}

export async function takeLock(gitDir: string, clock: Clock, signal: AbortSignal): Promise<(() => Promise<void>) | null> {
  const file = join(gitDir, "orbit-sync.lock"), token = randomUUID(), text = JSON.stringify({ pid: process.pid, token });
  const look = async () => {
    const [words, { mtimeMs }] = await Promise.all([readFile(file, "utf8"), stat(file)]);
    let owner: { pid?: unknown; token?: unknown } = {};
    try { owner = JSON.parse(words) ?? {}; } catch {}
    return { words, mtimeMs, alive: runs(owner.pid, owner.token) };
  };
  tokens().set(token, true);
  for (let tries = 0; tries < 3; tries++) {
    try {
      await writeFile(file, text, { flag: "wx" });
      const over = new AbortController();
      void (async () => {
        while (!over.signal.aborted) {
          await clock.wait(beat, over.signal);
          if (!over.signal.aborted) await utimes(file, new Date(), new Date()).catch(() => {});
        }
      })();
      return async () => {
        over.abort();
        if (await readFile(file, "utf8").catch(() => "") === text) await rm(file, { force: true });
        tokens().delete(token);
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") { tokens().delete(token); throw error; }
    }
    const first = await look().catch(() => null);
    if (!first) continue;
    if (first.alive) {
      if (Date.now() - first.mtimeMs < silent) break;
      await clock.wait(beat + 5_000, signal);
      const again = await look().catch(() => null);
      if (signal.aborted || !again || again.words !== first.words || again.mtimeMs !== first.mtimeMs) break;
    }
    const aside = file + "." + token;
    await rename(file, aside).catch(() => {});
    await rm(aside, { force: true });
  }
  tokens().delete(token);
  return null;
}
