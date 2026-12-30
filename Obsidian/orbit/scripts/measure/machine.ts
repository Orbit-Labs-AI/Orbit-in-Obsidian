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

export class Background {
  readonly usage = { samples: 0, cpuMs: 0, peakMs: 0, systemMs: 0 };
  #baseline: Set<number>;
  #previous: Map<number, number>;
  #profile: string;
  #pid: number;

  constructor(rows: ProcessRow[], profile: string, pid = process.pid) {
    this.#baseline = new Set(rows.map(row => row.pid));
    this.#previous = new Map(rows.map(row => [row.pid, row.cpuSeconds]));
    this.#profile = profile;
    this.#pid = pid;
  }

  observe(rows: ProcessRow[]) {
    const mine = new Set([this.#pid]), harness = new Set<number>();
    const parent = new Map(rows.map(row => [row.pid, row.ppid]));
    for (let p = parent.get(this.#pid); p && !harness.has(p); p = parent.get(p)) harness.add(p);
    for (const row of rows) if (ownsProcess(row.command, this.#profile)) mine.add(row.pid);
    for (const pid of this.#baseline) if (!parent.has(pid)) this.#baseline.delete(pid);
    const busy: number[] = [];
    this.usage.samples++;
    for (const { pid, ppid, command, cpuSeconds } of rows) {
      if (harness.has(pid) || mine.has(pid) || mine.has(ppid)) continue;
      const before = this.#previous.get(pid);
      if (before !== undefined && cpuSeconds < before) this.#baseline.delete(pid);
      const ms = Math.round(1000 * (cpuSeconds - (before !== undefined && before <= cpuSeconds ? before : 0)));
      if (/^\/(?:System|usr|sbin|Library\/Apple)\//.test(command)) {
        this.usage.systemMs += ms;
        continue;
      }
      this.usage.cpuMs += ms;
      this.usage.peakMs = Math.max(this.usage.peakMs, ms);
      if (before === undefined && cpuSeconds < 0.05 && command.includes("node -e console.log(JSON.stringify((function probe(")) continue;
      const job = /^(?:\S*\/)?(?:node|npm|esbuild)(?:\s|$)|\/MacOS\/Obsidian(?:\s|$)/.test(command);
      if (ms > 150 || job && !this.#baseline.has(pid)) busy.push(pid);
    }
    this.#previous = new Map(rows.map(row => [row.pid, row.cpuSeconds]));
    return busy;
  }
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

export async function exclusive<T extends object>(profile: string, work: () => Promise<T>) {
  const other = new Background(await listProcesses(), profile);
  const started = Date.now(), interference = new Set<number>();
  let stop = false;
  async function watch() {
    do {
      await delay(750);
      for (const pid of other.observe(await listProcesses())) interference.add(pid);
    } while (!stop);
  }
  const [sample, monitor] = await Promise.allSettled([work().finally(() => { stop = true; }), watch()]);
  if (sample.status === "rejected") throw sample.reason;
  if (monitor.status === "rejected") throw monitor.reason;
  const background = { ...other.usage, elapsedMs: Date.now() - started };
  if (interference.size) throw new BusySample("Discarding run; other jobs: " + [...interference].join() + "; background: " + JSON.stringify(background));
  return { ...sample.value, background };
}

export async function memory(host: Host, meter: Meter) {
  await host.cdp!.send("HeapProfiler.collectGarbage");
  const { usedSize } = await host.cdp!.send("Runtime.getHeapUsage");
  if (typeof usedSize !== "number") throw new Error("Missing renderer heap");
  return { heap: usedSize, footprint: (await meter(host)).footprint };
}
