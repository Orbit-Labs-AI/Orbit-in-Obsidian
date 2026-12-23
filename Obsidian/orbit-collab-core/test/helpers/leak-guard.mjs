import { after } from "node:test";
import { promisify } from "node:util";

import {
  compareLingering,
  formatLingeringBudget,
  lingeringBudgetPath,
  lingeringCounts,
  lingeringReport,
  lingeringTimers,
  lowerLingering,
  readLingeringBudget,
  resourceCounts,
  testFileKey,
} from "./lingering.mjs";
import { lowerJsonFile, lowersRatchets } from "./ratchet.mjs";
import "../../../orbit-testkit/comparisons.mjs";
import { guardProcess } from "../../../orbit-testkit/process-guard.mjs";

export const TRACKED_TIMER_PRUNE_SIZE = 1024;
const TURNS_TO_CLOSE_HANDLES = 2;

const originalSetTimeout = globalThis.setTimeout;
guardProcess({ file: testFileKey(process.argv[1] ?? "") });
const baseline = resourceCounts(process.getActiveResourcesInfo());
const trackedTimers = new Set();
let pruneAtSize = TRACKED_TIMER_PRUNE_SIZE;

function pruneSettledTimers() {
  for (const entry of trackedTimers) if (entry.timer._destroyed) trackedTimers.delete(entry);
  pruneAtSize = Math.max(TRACKED_TIMER_PRUNE_SIZE, trackedTimers.size * 2);
}

function trackTimers(name, kind) {
  const original = globalThis[name];
  const tracking = function (callback, delayMs, ...args) {
    const timer = original(callback, delayMs, ...args);
    if (timer && typeof timer === "object" && typeof timer.hasRef === "function") {
      if (trackedTimers.size >= pruneAtSize) pruneSettledTimers();
      trackedTimers.add({ timer, kind, delayMs, callback });
    }
    return timer;
  };
  if (original[promisify.custom]) tracking[promisify.custom] = original[promisify.custom];
  globalThis[name] = tracking;
}

trackTimers("setTimeout", "timeout");
trackTimers("setInterval", "interval");

after(async () => {
  await new Promise(resolve => originalSetTimeout(resolve, 0));
  for (let turn = 0; turn < TURNS_TO_CLOSE_HANDLES; turn++) await new Promise(resolve => setImmediate(resolve));
  const timers = lingeringTimers([...trackedTimers]);
  for (const entry of timers) entry.timer.unref();
  const measured = lingeringCounts({ baseline, resources: process.getActiveResourcesInfo(), timers });
  const file = testFileKey(process.argv[1]);
  const budgetPath = lingeringBudgetPath();
  const { over, under } = compareLingering(measured, readLingeringBudget(budgetPath)[file]);
  if (under.length && lowersRatchets()) lowerJsonFile(budgetPath, budget => lowerLingering(budget, file, measured), { format: formatLingeringBudget });
  if (over.length) throw new Error(lingeringReport(file, over, timers));
});
