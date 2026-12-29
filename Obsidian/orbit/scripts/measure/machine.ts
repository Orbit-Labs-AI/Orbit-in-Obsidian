import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { listProcesses, ownsProcess, profileProcesses, type Host, type ProcessRow } from "../../../orbit-collab-core/e2e/host.mjs";
import { Quiet } from "./sample.ts";

interface Use { cpuMs: number; childMs: number; wakeups: number; interrupts: number; footprint: number }

export function compileMeter(root: string) {
  if (process.platform !== "darwin") throw new Error("App measurement needs macOS proc_pid_rusage");
  const tool = join(root, "usage");
  execFileSync("clang", ["-O2", "-o", tool, join(import.meta.dirname, "usage.c")], { timeout: 30_000 });
  return async (host: Host) => {
    const ids = (await profileProcesses(host.device.userdata)).map(row => row.pid);
    if (!ids.includes(host.pid)) throw new Error("Lost the measured Obsidian process");
    const used: Use = JSON.parse(execFileSync(tool, ids.map(String), { encoding: "utf8", timeout: 2000 }));
    return { ...used, at: Date.now() };
  };
}
export type Meter = ReturnType<typeof compileMeter>;

export async function settled(host: Host, meter: Meter) {
  const quiet = new Quiet();
  let before = await meter(host);
  const end = before.at + 90_000;
  quiet.observe({ at: before.at, busyMs: 0, childMs: 0 });
  while (before.at < end) {
    await delay(500);
    const now = await meter(host);
    const busyMs = now.cpuMs - before.cpuMs, childMs = now.childMs - before.childMs;
    if (busyMs < 0 || childMs < 0) throw new Error("Process counters went backwards");
    const start = quiet.observe({ at: now.at, busyMs, childMs });
    if (start !== undefined) return { start, observedUntil: now.at };
    before = now;
  }
  throw new Error("No sustained quiet window within 90 seconds");
}

export function competitors(rows: ProcessRow[], previous: ProcessRow[], profile: string, pid = process.pid) {
  const mine = new Set([pid]), harness = new Set<number>();
  const parent = new Map(rows.map(row => [row.pid, row.ppid]));
  for (let p = parent.get(pid); p && !harness.has(p); p = parent.get(p)) harness.add(p);
  for (const row of rows) if (ownsProcess(row.command, profile)) mine.add(row.pid);
  const used = new Map(previous.map(row => [row.pid, row.cpuSeconds]));
  return rows.filter(row => {
    if (harness.has(row.pid) || mine.has(row.pid) || mine.has(row.ppid)) return false;
    if (!used.has(row.pid) && row.cpuSeconds < 0.05 && row.command.includes("node -e console.log(JSON.stringify((function probe(")) return false;
    if (/^(?:\S*\/)?(?:node|npm|esbuild)(?:\s|$)|\/MacOS\/Obsidian(?:\s|$)/.test(row.command)) return true;
    if (/^\/(?:System|usr|sbin|Library\/Apple)\//.test(row.command)) return false;
    return row.cpuSeconds - (used.get(row.pid) ?? row.cpuSeconds) > 0.15;
  }).map(row => row.pid);
}

export class BusySample extends Error {}

export async function untilBusy(run: () => Promise<void>) {
  try { await run(); }
  catch (error) {
    if (error instanceof BusySample) return error.message;
    throw error;
  }
  return undefined;
}

export async function exclusive<T>(profile: string, work: () => Promise<T>) {
  let previous = await listProcesses(), stop = false;
  const interference = new Set(competitors(previous, [], profile));
  if (interference.size) throw new BusySample("Other jobs before start: " + [...interference].join());
  async function watch() {
    do {
      await delay(750);
      const rows = await listProcesses();
      for (const pid of competitors(rows, previous, profile)) interference.add(pid);
      previous = rows;
    } while (!stop);
  }
  const [sample, monitor] = await Promise.allSettled([work().finally(() => { stop = true; }), watch()]);
  if (sample.status === "rejected") throw sample.reason;
  if (monitor.status === "rejected") throw monitor.reason;
  if (interference.size) throw new BusySample("Discarding run; other jobs: " + [...interference].join());
  return sample.value;
}

export async function memory(host: Host, meter: Meter) {
  await host.cdp!.send("HeapProfiler.collectGarbage");
  const { usedSize } = await host.cdp!.send("Runtime.getHeapUsage");
  if (typeof usedSize !== "number") throw new Error("Missing renderer heap");
  return { heap: usedSize, footprint: (await meter(host)).footprint };
}
