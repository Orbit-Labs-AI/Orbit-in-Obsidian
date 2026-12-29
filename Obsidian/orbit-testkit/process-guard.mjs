import { writeSync } from "node:fs";
import { afterEach, beforeEach } from "node:test";
import { Worker } from "node:worker_threads";

export const MEMORY_LIMIT_VARIABLE = "ORBIT_TEST_MEMORY_MB";
export const DEFAULT_MEMORY_LIMIT_MB = 1536;
export const WATCH_EVERY_MS = 50;
export const GUARD_EXIT_SIGNAL = "SIGKILL";
const NAME_BYTES = 1024;
const MEGABYTE = 1024 * 1024;

const WATCHER = `
const { writeSync } = require("node:fs");
const { workerData } = require("node:worker_threads");
const { file, limitMb, everyMs, stillMs, parent, signal, shared } = workerData;
const [length, moves] = [new Int32Array(shared, 0, 1), new Int32Array(shared, 4, 1)];
const bytes = new Uint8Array(shared, 8);
let seen = 0, still = 0;
const standsStill = () => {
  const now = Atomics.load(moves, 0);
  still = now === seen ? still + everyMs : 0;
  seen = now;
  return stillMs !== null && still > stillMs + 1000;
};
const running = () => {
  const text = Buffer.from(bytes.slice(0, Atomics.load(length, 0))).toString("utf8");
  return text ? 'while the test "' + text + '" ran' : "outside every test";
};
const parentLives = () => {
  if (parent <= 1) return true;
  if (process.ppid !== parent) return false;
  try { process.kill(parent, 0); return true; } catch (error) { return error.code === "EPERM"; }
};
const end = reason => {
  try { writeSync(2, "\\nThe process guard ended " + file + ": " + reason + " " + running() + ".\\n"); } catch {}
  process.kill(process.pid, signal);
};
setInterval(() => {
  const usedMb = Math.round(process.memoryUsage.rss() / ${MEGABYTE});
  if (usedMb > limitMb) end("it used " + usedMb + " MB, more than the " + limitMb + " MB a test process may use,");
  else if (!parentLives()) end("the process that started it is gone, so nobody waits for its result; it was stopped");
  else if (standsStill()) end("nothing has moved for " + stillMs / 1000 + " s");
}, everyMs);
`;

export function memoryLimitMb(env = process.env) {
  const wanted = Number(env[MEMORY_LIMIT_VARIABLE]);
  return Number.isFinite(wanted) && wanted > 0 ? wanted : DEFAULT_MEMORY_LIMIT_MB;
}

/** With `stillMs` it also ends a process in which no case has begun or ended for so long: one that a case blocks, or that something keeps alive. */
export function guardProcess({ file = process.argv[1] ?? "this process", limitMb = memoryLimitMb(), everyMs = WATCH_EVERY_MS, stillMs = null } = {}) {
  const shared = new SharedArrayBuffer(8 + NAME_BYTES);
  const [length, moves] = [new Int32Array(shared, 0, 1), new Int32Array(shared, 4, 1)];
  const bytes = new Uint8Array(shared, 8);
  const encoder = new TextEncoder();
  const moved = name => {
    Atomics.store(length, 0, encoder.encodeInto(name, bytes).written);
    Atomics.add(moves, 0, 1);
    alarm?.refresh();
  };
  const alarm = stillMs === null ? undefined : setTimeout(() => {
    const running = Atomics.load(length, 0), text = new TextDecoder().decode(bytes.slice(0, running));
    const open = [...new Set(process.getActiveResourcesInfo())].join(", ") || "nothing";
    writeSync(2, `\nThe process guard ended ${file}: nothing has moved for ${stillMs / 1000} s, still open: ${open} ${running ? `while the test "${text}" ran` : "outside every test"}.\n`);
    process.kill(process.pid, GUARD_EXIT_SIGNAL);
  }, stillMs).unref();
  beforeEach(context => moved(String(context?.fullName ?? context?.name ?? "")));
  afterEach(() => moved(""));
  const watcher = new Worker(WATCHER, { eval: true, workerData: { file, limitMb, everyMs, stillMs, parent: process.ppid, signal: GUARD_EXIT_SIGNAL, shared }, execArgv: [], stdin: false });
  watcher.on("error", error => writeSync(2, `The process guard of ${file} stopped watching: ${error.message}\n`));
  watcher.unref();
  return watcher;
}
