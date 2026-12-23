import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import nodeFs from "node:fs";
import nodePath from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { recordingEnvironment } from "../../../orbit-testkit/impact.mjs";
import { LOWER_RATCHETS_COMMAND, lowerJsonFile, lowersRatchets } from "./ratchet.mjs";

const helperDir = nodePath.dirname(fileURLToPath(import.meta.url));
const execFileAsync = promisify(execFile);

export const BUDGET_DIR = nodePath.resolve(helperDir, "../budgets");
export const BUNDLE_PROBE_PATH = nodePath.join(helperDir, "bundle-probe.mjs");
export const RENDER_PROBE_PATH = nodePath.join(helperDir, "render-probe.mjs");
export const PROBE_TIMEOUT_MS = 120_000;
export const PROBE_OUTPUT_LIMIT_BYTES = 32 * 1024 * 1024;
export const PROBE_TIME_ZONE = "UTC";
export const EVALUATION_TIMING_ATTEMPTS = 7;
export const EVALUATION_RATIO_DECIMALS = 2;
export const KIT_BUDGET_NAME = "orbit-core";
export const RENDER_BUDGET_OWNERS = Object.freeze({ board: "orbit-board", inbox: "orbit-notify", dashboard: "orbit-notify", kit: KIT_BUDGET_NAME });
export const LEFTOVER_RESOURCES = Object.freeze([
  "intervals", "timeouts", "animationFrames", "idleCallbacks",
  "windowListeners", "documentListeners", "elementListeners", "mediaQueryListeners", "appEventListeners",
  "observers", "fileWatchers", "documentNodesAdded",
]);
export const LOWER_COMMAND = "node Obsidian/orbit-collab-core/test/helpers/measure-budgets.mjs --lower";

export function currentEngine() {
  return { nodeMajor: Number(process.versions.node.split(".")[0]), arch: process.arch };
}

async function runProbe(script, args, { nodeFlags = [], obsidianRoot } = {}) {
  const rootArgs = obsidianRoot ? ["--root", obsidianRoot] : [];
  const { stdout } = await execFileAsync(process.execPath, [...nodeFlags, script, ...args, ...rootArgs], {
    env: { PATH: process.env.PATH ?? "", TZ: PROBE_TIME_ZONE, ...recordingEnvironment() },
    maxBuffer: PROBE_OUTPUT_LIMIT_BYTES,
    timeout: PROBE_TIMEOUT_MS,
  });
  return JSON.parse(stdout.trim().split("\n").at(-1));
}

function sampleOnce(measure) {
  let pending;
  return async () => {
    pending ??= measure();
    return structuredClone(await pending);
  };
}

export function counterSample(folder) {
  return sampleOnce(() => probeCounters(folder).catch(error => ({ probeError: String(error?.message ?? error).slice(0, 600) })));
}

export function renderSample(surface) {
  return sampleOnce(() => probeRender(surface));
}

export function probeCounters(folder, options) {
  return runProbe(BUNDLE_PROBE_PATH, [folder], options);
}

export function probeTiming(folder, options) {
  return runProbe(BUNDLE_PROBE_PATH, [folder, "--timing"], { ...options, nodeFlags: ["--expose-gc"] });
}

export function probeRender(surface, options) {
  return runProbe(RENDER_PROBE_PATH, [surface], options);
}

export async function fastestTiming(folder, { attempts = EVALUATION_TIMING_ATTEMPTS, ...options } = {}) {
  const runs = [];
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const run = await probeTiming(folder, options);
    runs.push(run);
    if (run.evaluationError) break;
  }
  const fastest = runs.reduce((best, run) => (run.ratio < best.ratio ? run : best), runs[0]);
  return { fastest, runs };
}

export function budgetPath(name) {
  return nodePath.join(BUDGET_DIR, `${name}.json`);
}

export function readBudget(name) {
  let text = null;
  try {
    text = nodeFs.readFileSync(budgetPath(name), "utf8");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    throw new Error(`There is no budget file test/budgets/${name}.json; write it with node Obsidian/orbit-collab-core/test/helpers/measure-budgets.mjs --rebase ${name}`);
  }
  return JSON.parse(text);
}

export function writeBudget(name, budget) {
  nodeFs.mkdirSync(BUDGET_DIR, { recursive: true });
  nodeFs.writeFileSync(budgetPath(name), `${JSON.stringify(budget, null, 2)}\n`);
}

export function onloadMetrics(onload) {
  return {
    awaitedIoRounds: onload.awaitedIoRounds,
    timerWaits: onload.timerWaits,
    processes: onload.processes.length,
    networkRequests: onload.network.length,
    synchronousFileCalls: onload.syncFileSystem.length,
    fileWrites: onload.fileWrites.length,
    mermaidLoads: onload.mermaidLoads,
    modulesEvaluated: onload.modulesEvaluated,
  };
}

export function startupMetrics(counters) {
  return {
    bytes: { main: counters.mainBytes, styles: counters.stylesBytes },
    onload: onloadMetrics(counters.onload),
  };
}

export function resourceMetrics(counters) {
  const afterUnload = {};
  for (const name of LEFTOVER_RESOURCES) afterUnload[name] = counters.unloaded[name];
  return {
    loaded: { intervals: counters.loaded.intervals },
    layoutReady: { intervals: counters.layoutReady.intervals },
    afterUnload,
  };
}

export function renderMetrics(surface, probe) {
  if (surface === "board") {
    return {
      open: pick(probe.open, ["elements", "layoutReads", "threadsMounted"]),
      scopeAll: pick(probe.scopeAll, ["elements", "layoutReads", "threadsMounted"]),
      unchangedRefresh: pick(probe.unchangedRefresh, ["elements", "layoutReads", "threadsMounted", "threadRefreshes"]),
    };
  }
  if (surface === "inbox") {
    return {
      open: pick(probe.open, ["elements", "layoutReads", "rowsBuilt"]),
      unchangedEpoch: pick(probe.unchangedEpoch, ["elements", "layoutReads", "rowsBuilt"]),
    };
  }
  if (surface === "dashboard") {
    return {
      open: pick(probe.open, ["elements", "layoutReads", "tilesBeforeFirstYield"]),
      unchangedRefresh: pick(probe.unchangedRefresh, ["elements", "layoutReads"]),
    };
  }
  if (surface === "kit") {
    return Object.fromEntries(Object.entries(probe).map(([name, entry]) => [name, { layoutReads: entry.layoutReads }]));
  }
  throw new Error(`Unknown render surface ${surface}`);
}

function pick(source, names) {
  return Object.fromEntries(names.map(name => [name, source?.[name]]));
}

export function flattenNumbers(value, prefix = "") {
  const out = new Map();
  if (typeof value === "number") {
    out.set(prefix, value);
    return out;
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return out;
  for (const [key, child] of Object.entries(value)) {
    for (const [path, number] of flattenNumbers(child, prefix ? `${prefix}.${key}` : key)) out.set(path, number);
  }
  return out;
}

export function compareCeilings(measured, ceilings) {
  const measuredNumbers = flattenNumbers(measured);
  const over = [];
  const under = [];
  for (const [path, ceiling] of flattenNumbers(ceilings)) {
    const value = measuredNumbers.get(path);
    if (typeof value !== "number" || !Number.isFinite(value)) over.push({ path, measured: value ?? null, ceiling });
    else if (value > ceiling) over.push({ path, measured: value, ceiling });
    else if (value < ceiling) under.push({ path, measured: value, ceiling });
  }
  return { over, under };
}

export function targetOf(targets, path) {
  let node = targets;
  for (const part of path.split(".")) {
    if (!node || typeof node !== "object") return undefined;
    node = node[part];
  }
  return typeof node === "number" ? node : undefined;
}

export function describeEntries(label, entries, targets) {
  return entries.map(({ path, measured, ceiling }) => {
    const target = targetOf(targets, path);
    return `${label} ${path}: measured ${measured}, budget ${ceiling}${target === undefined ? "" : `, target ${target}`}`;
  }).join("\n");
}

export function lowerNumbers(budget, measured) {
  const next = structuredClone(budget);
  const measuredNumbers = flattenNumbers(measured);
  const visit = (node, prefix) => {
    for (const [key, value] of Object.entries(node)) {
      const path = prefix ? `${prefix}.${key}` : key;
      if (typeof value === "number") {
        const current = measuredNumbers.get(path);
        if (typeof current === "number" && current < value) node[key] = current;
      } else if (value && typeof value === "object" && !Array.isArray(value)) visit(value, path);
    }
  };
  visit(next, "");
  return next;
}

export function roundedRatio(ratio) {
  const scale = 10 ** EVALUATION_RATIO_DECIMALS;
  return Math.ceil(ratio * scale) / scale;
}

export function lowerBudgetFile(name, measured) {
  return lowerJsonFile(budgetPath(name), budget => lowerNumbers(budget, measured));
}

export function lowerBootList(name, booted) {
  const keep = new Set(booted);
  return lowerJsonFile(budgetPath(name), budget => {
    if (Array.isArray(budget.startup?.bootModules)) budget.startup.bootModules = budget.startup.bootModules.filter(module => keep.has(module));
    return budget;
  });
}

export function assertWithinBudget(context, label, measured, ceilings, targets) {
  assert.ok(ceilings && typeof ceilings === "object", `${label} has no budget; write one with node Obsidian/orbit-collab-core/test/helpers/measure-budgets.mjs --rebase`);
  const { over, under } = compareCeilings(measured, ceilings);
  if (under.length && lowersRatchets()) {
    lowerBudgetFile(label, measured);
    context.diagnostic(`Lowered test/budgets/${label}.json:\n${describeEntries(label, under, targets)}`);
  } else if (under.length) {
    context.diagnostic(`${describeEntries(label, under, targets)}\nLower the budget with ${LOWER_COMMAND} or ${LOWER_RATCHETS_COMMAND}`);
  }
  assert.deepEqual(over, [], `${describeEntries(label, over, targets)}\nA budget only falls; a number that must grow needs a reasoned edit of test/budgets/ in its own commit.`);
}
