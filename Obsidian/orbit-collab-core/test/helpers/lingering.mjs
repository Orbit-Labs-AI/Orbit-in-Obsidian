import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const helperFolder = path.dirname(fileURLToPath(import.meta.url));

export const OBSIDIAN_ROOT = path.resolve(helperFolder, "../../..");
export const LINGERING_BUDGET_VARIABLE = "ORBIT_LINGERING_BUDGET";
export const LINGERING_BUDGET_PATH = path.resolve(helperFolder, "../budgets/lingering-handles.json");
export const LINGERING_RESOURCE_KINDS = Object.freeze([
  "Timeout",
  "ProcessWrap",
  "FSEventWrap",
  "StatWatcher",
  "TCPServerWrap",
  "TCPWrap",
  "UDPWrap",
  "PipeServerWrap",
]);
export const CALLBACK_EXCERPT_CHARS = 80;
export const LINGERING_TIMER_MIN_DELAY_MS = 100;

export function lingeringBudgetPath(env = process.env) {
  return env[LINGERING_BUDGET_VARIABLE] || LINGERING_BUDGET_PATH;
}

export function testFileKey(file, root = OBSIDIAN_ROOT) {
  return path.relative(root, path.resolve(file)).split(path.sep).join("/");
}

export function resourceCounts(resources) {
  const counts = Object.fromEntries(LINGERING_RESOURCE_KINDS.map(kind => [kind, 0]));
  for (const resource of resources) if (Object.hasOwn(counts, resource)) counts[resource] += 1;
  return counts;
}

export function lingeringTimers(entries) {
  return entries.filter(entry => !entry.timer._destroyed && entry.timer.hasRef() && Number(entry.delayMs) >= LINGERING_TIMER_MIN_DELAY_MS);
}

export function lingeringCounts({ baseline, resources, timers }) {
  const now = resourceCounts(resources);
  const measured = {};
  for (const kind of LINGERING_RESOURCE_KINDS) {
    const count = kind === "Timeout" ? timers.length : Math.max(0, now[kind] - (baseline[kind] ?? 0));
    if (count > 0) measured[kind] = count;
  }
  return measured;
}

export function compareLingering(measured, allowed = {}) {
  const over = [];
  const under = [];
  for (const kind of LINGERING_RESOURCE_KINDS) {
    const value = measured[kind] ?? 0;
    const budget = allowed[kind] ?? 0;
    if (value > budget) over.push({ kind, measured: value, allowed: budget });
    else if (value < budget) under.push({ kind, measured: value, allowed: budget });
  }
  return { over, under };
}

export function lowerLingering(budget, file, measured) {
  const entry = budget[file];
  if (!entry) return budget;
  for (const kind of Object.keys(entry)) {
    const value = measured[kind] ?? 0;
    if (value < entry[kind]) entry[kind] = value;
    if (entry[kind] === 0) delete entry[kind];
  }
  if (!Object.keys(entry).length) delete budget[file];
  return budget;
}

export function formatLingeringBudget(budget) {
  const sorted = {};
  for (const file of Object.keys(budget).sort()) {
    sorted[file] = Object.fromEntries(Object.keys(budget[file]).sort().map(kind => [kind, budget[file][kind]]));
  }
  return `${JSON.stringify(sorted, null, 2)}\n`;
}

export function readLingeringBudget(file = lingeringBudgetPath()) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return {};
    throw error;
  }
}

function callbackExcerpt(callback) {
  const text = String(callback).replace(/\s+/g, " ").trim();
  return text.length > CALLBACK_EXCERPT_CHARS ? `${text.slice(0, CALLBACK_EXCERPT_CHARS)}...` : text;
}

export function lingeringReport(file, over, timers) {
  const lines = [`${file} leaves handles armed after its last test; they keep the test process alive and fire against fixtures that are gone:`];
  for (const { kind, measured, allowed } of over) lines.push(`  ${kind}: ${measured}, budget ${allowed}`);
  for (const entry of timers) lines.push(`  ${entry.kind} of ${entry.delayMs} ms: ${callbackExcerpt(entry.callback)}`);
  lines.push("Dispose what each test creates in t.after(), or give the code under test a fake clock.");
  return lines.join("\n");
}
