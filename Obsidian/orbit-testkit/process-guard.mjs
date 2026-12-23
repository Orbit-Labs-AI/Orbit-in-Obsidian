import { writeSync } from "node:fs";
import { beforeEach } from "node:test";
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
const { file, limitMb, everyMs, parent, signal, name } = workerData;
const length = new Int32Array(name, 0, 1);
const bytes = new Uint8Array(name, 4);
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
}, everyMs);
`;

export function memoryLimitMb(env = process.env) {
  const wanted = Number(env[MEMORY_LIMIT_VARIABLE]);
  return Number.isFinite(wanted) && wanted > 0 ? wanted : DEFAULT_MEMORY_LIMIT_MB;
}

export function guardProcess({ file = process.argv[1] ?? "this process", limitMb = memoryLimitMb(), everyMs = WATCH_EVERY_MS } = {}) {
  const name = new SharedArrayBuffer(4 + NAME_BYTES);
  const length = new Int32Array(name, 0, 1);
  const bytes = new Uint8Array(name, 4);
  const encoder = new TextEncoder();
  beforeEach(context => {
    const { written } = encoder.encodeInto(String(context?.fullName ?? context?.name ?? ""), bytes);
    Atomics.store(length, 0, written);
  });
  const watcher = new Worker(WATCHER, { eval: true, workerData: { file, limitMb, everyMs, parent: process.ppid, signal: GUARD_EXIT_SIGNAL, name }, execArgv: [], stdin: false });
  watcher.on("error", error => writeSync(2, `The process guard of ${file} stopped watching: ${error.message}\n`));
  watcher.unref();
  return watcher;
}
