import { randomUUID } from "node:crypto";
import { link, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Clock } from "../../../kernel/index.ts";

function dead(text: string): boolean {
  let pid: unknown;
  try { pid = JSON.parse(text)?.pid; } catch { return false; }
  if (typeof pid !== "number" || !Number.isSafeInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return false; }
  catch (error) { return (error as NodeJS.ErrnoException).code === "ESRCH"; }
}

export async function takeLock(gitDir: string, _clock: Clock, signal: AbortSignal, name = "orbit-sync.lock") {
  const file = join(gitDir, name), token = randomUUID(), part = file + "." + token;
  const text = JSON.stringify({ pid: process.pid, token });
  const claim = async (path: string) => link(part, path).then(() => true, error => {
    if (error.code === "EEXIST") return false;
    throw error;
  });
  const release = async (path: string, owner: string) => {
    if (await readFile(path, "utf8") === owner) await rm(path);
  };
  await writeFile(part, text, { flag: "wx" });
  try {
    signal.throwIfAborted();
    if (!await claim(file)) {
      const old = await readFile(file, "utf8").catch(error => { if (error.code !== "ENOENT") throw error; return ""; });
      const reaping = file + ".reaping";
      if (!dead(old) || !await claim(reaping)) return null;
      try { await release(file, old); } finally { await release(reaping, text); }
      if (!await claim(file)) return null;
    }
    return () => release(file, text);
  } finally { await rm(part); }
}
