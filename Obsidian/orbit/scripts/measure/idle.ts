import { setTimeout as delay } from "node:timers/promises";
import type { Host } from "../../../orbit-collab-core/e2e/host.mjs";
import { memory, settled, type Meter } from "./machine.ts";

function instrument() {
  const w = window as any;
  if (w.orbitCost) return;
  const counts = w.orbitCost = {
    ready: false, active: false, reads: 0, programs: 0,
    sites: {} as Record<string, number>, timers: {} as Record<string, number>,
  };
  const site = () => new Error().stack?.match(/(?:plugin:|\/plugins\/|\/_plugin\/[^/]+\/)(orbit[-\w]*)(?::\d+:\d+)?/)?.[0] ?? "host";
  const log = (map: Record<string, number>, key: string) => { map[key] = (map[key] ?? 0) + 1; };
  const wrapped = new WeakSet();
  function count(api: any, name: string, kind: "reads" | "programs") {
    if (typeof api[name] !== "function" || wrapped.has(api[name])) return;
    api[name] = new Proxy(api[name], {
      apply(method, self, args) {
        if (counts.active) { counts[kind]++; log(counts.sites, site() + " " + name); }
        return Reflect.apply(method, self, args);
      },
    });
    wrapped.add(api[name]);
  }
  for (const name of ["fs", "original-fs"]) {
    const fs = w.require(name);
    for (const method of ["readFile", "readFileSync", "createReadStream"]) count(fs, method, "reads");
    count(fs.promises, "readFile", "reads");
  }
  const children = w.require("child_process");
  count(children.ChildProcess.prototype, "spawn", "programs");
  if (!wrapped.has(children.ChildProcess.prototype.spawn) || !wrapped.has(w.require("fs").readFileSync)) {
    throw new Error("Missing process or file counter");
  }
  for (const method of ["spawnSync", "execFileSync", "execSync"]) count(children, method, "programs");
  for (const method of ["setInterval", "setTimeout"]) {
    const original = w[method];
    w[method] = function (action: unknown, ms: number, ...args: unknown[]) {
      if (typeof action !== "function") return original.call(w, action, ms, ...args);
      const key = site() + " " + method + " " + Math.round(ms || 0);
      return original.call(w, function (this: unknown, ...values: unknown[]) {
        if (counts.active) log(counts.timers, key);
        return Reflect.apply(action, this, values);
      }, ms, ...args);
    };
  }
  counts.ready = true;
}

export const probe = "(" + instrument.toString() + ")();";

export async function idle(host: Host, meter: Meter, board: boolean, ms: number) {
  await settled(host, meter);
  const before = await memory(host, meter);
  await settled(host, meter);
  const start = await meter(host);
  await host.eval(board => {
    if (!!document.querySelector(".orbit-page, .orbit-board-task-row") !== board) throw new Error("Wrong board state at idle start");
    if (!(window as any).orbitCost?.ready) throw new Error("Idle counters did not install");
    (window as any).orbitCost.active = true;
  }, board);
  await delay(ms);
  const end = await meter(host);
  const counts = await host.eval(board => {
    const counter = (window as any).orbitCost;
    if (!counter.active || !!document.querySelector(".orbit-page, .orbit-board-task-row") !== board) throw new Error("Window or board changed during idle");
    counter.active = false;
    return { reads: Number(counter.reads), programs: Number(counter.programs), sites: counter.sites, timers: counter.timers };
  }, board);
  const used = { elapsedMs: end.at - start.at, cpuMs: end.cpuMs - start.cpuMs, childMs: end.childMs - start.childMs,
    wakeups: end.wakeups - start.wakeups, interrupts: end.interrupts - start.interrupts };
  if (Object.values(used).some(n => !Number.isFinite(n) || n < 0) || Math.abs(used.elapsedMs - ms) > 1000) throw new Error("Inconsistent idle counters or duration");
  const after = await memory(host, meter);
  return { board, before, after, ...counts, ...used };
}
