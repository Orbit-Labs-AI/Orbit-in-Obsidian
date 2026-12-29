import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { link, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import type { Clock } from "../../../kernel/index.ts";
import { Trouble } from "./trouble.ts";

const run = async (file: string, ...args: string[]) => (await promisify(execFile)(file, args, {
  timeout: 5000, windowsHide: true, env: { ...process.env, LC_ALL: "C", TZ: "UTC" },
})).stdout.trim();

async function identity(pid: number) {
  if (process.platform === "linux") {
    const stat = await readFile("/proc/" + pid + "/stat", "utf8");
    return { boot: await readFile("/proc/sys/kernel/random/boot_id", "utf8"), start: stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19] };
  }
  if (process.platform === "win32") {
    const ps = join(process.env.SystemRoot ?? "C:\\Windows", "System32/WindowsPowerShell/v1.0/powershell.exe");
    const [boot, start] = (await run(ps, "-NoProfile", "-NonInteractive", "-Command",
      "(Get-CimInstance Win32_OperatingSystem).LastBootUpTime.ToUniversalTime().Ticks; (Get-Process -Id " + pid + ").StartTime.ToUniversalTime().Ticks")).split(/\s+/);
    return { boot, start };
  }
  return { boot: await run("/usr/sbin/sysctl", "-n", "kern.bootsessionuuid"), start: await run("/bin/ps", "-p", String(pid), "-o", "lstart=") };
}

let own: Awaited<ReturnType<typeof identity>> | undefined;
function gone(pid: number) {
  try { process.kill(pid, 0); return false; }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ESRCH") return true;
    throw new Trouble("owner");
  }
}

async function dead(text: string) {
  const { pid, boot, start } = JSON.parse(text);
  if (!Number.isSafeInteger(pid) || pid <= 0) throw new Trouble("owner");
  if (boot && boot !== own!.boot) return true;
  if (gone(pid)) return true;
  if (!boot || !start) {
    if (process.platform === "darwin" && pid === 1) return true;
    throw new Trouble("owner");
  }
  const other = pid === process.pid ? own! : await identity(pid).catch(error => {
    if (gone(pid)) return null;
    throw error;
  });
  if (!other) return true;
  if (!other.start) throw new Trouble("owner");
  return start !== other.start;
}

export async function takeLock(gitDir: string, _clock: Clock, signal: AbortSignal, name = "orbit-sync.lock") {
  const file = join(gitDir, name), part = file + "." + randomUUID();
  const claim = (path: string) => link(part, path).then(() => true, error => { if (error.code === "EEXIST") return false; throw error; });
  const ownerOf = (path: string) => readFile(path, "utf8").catch(error => { if (error.code !== "ENOENT") throw error; return null; });
  const release = async (path: string, owner: string) => {
    if (await ownerOf(path) === owner) await rm(path);
  };
  try {
    signal.throwIfAborted();
    own ??= await identity(process.pid);
    if (!own.boot || !own.start) throw new Trouble("owner");
    const text = JSON.stringify({ pid: process.pid, token: randomUUID(), ...own });
    await writeFile(part, text, { flag: "wx" });
    signal.throwIfAborted();
    if (!await claim(file)) {
      const old = await readFile(file, "utf8"), reaping = file + ".reaping";
      if (!await dead(old)) return null;
      if (!await claim(reaping)) {
        const prior = await readFile(reaping, "utf8");
        if (!await dead(prior)) return null;
        await release(reaping, prior);
        if (!await claim(reaping)) return null;
      }
      try { await release(file, old); } finally { await release(reaping, text); }
      if (!await claim(file)) return null;
    }
    return Object.assign(() => release(file, text), {
      async verify() { if (await ownerOf(file) !== text) throw new Trouble("owner"); },
    });
  } catch (error) {
    signal.throwIfAborted();
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    if (error instanceof SyntaxError) throw new Trouble("owner");
    throw error;
  } finally { await rm(part, { force: true }); }
}
