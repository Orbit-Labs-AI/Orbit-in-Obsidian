#!/usr/bin/env node
import nodeFs from "node:fs";
import nodePath from "node:path";
import { performance as realPerformance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

import { FIXTURE_NOW_MS } from "./teamhub-fixtures.mjs";
import {
  OBSIDIAN_ROOT,
  createBundleHost,
  drainBackground,
  evaluateBundle,
  freezeDate,
  evaluatedModules,
  installHostGlobals,
  obsidianWrapper,
  resourceSnapshot,
  runStartupToIdle,
  settle,
} from "./bundle-host.mjs";

export const CALIBRATION_PAYLOAD_BYTES = 4 * 1024 * 1024;
export const CALIBRATION_REPEATS = 5;

const collectGarbage = typeof globalThis.gc === "function" ? globalThis.gc.bind(globalThis) : () => {};

function bundlePaths(folder, obsidianRoot) {
  return {
    main: nodePath.join(obsidianRoot, folder, "main.js"),
    styles: nodePath.join(obsidianRoot, folder, "styles.css"),
  };
}

function fileBytes(file) {
  try {
    return nodeFs.statSync(file).size;
  } catch (error) {
    if (error.code === "ENOENT") return 0;
    throw error;
  }
}

export function calibrationPayload() {
  const records = [];
  let bytes = 2;
  for (let index = 0; bytes < CALIBRATION_PAYLOAD_BYTES; index += 1) {
    const record = { id: index, key: `record-${index}`, title: `Calibration record ${index} of the startup budget`, tags: ["alpha", "beta", "gamma"], score: index * 1.5, open: index % 2 === 0, nested: { depth: index % 7, label: `n${index}` } };
    records.push(record);
    bytes += JSON.stringify(record).length + 1;
  }
  return JSON.stringify(records);
}

function calibrationMs(payload) {
  let fastest = Infinity;
  for (let repeat = 0; repeat < CALIBRATION_REPEATS; repeat += 1) {
    collectGarbage();
    const started = realPerformance.now();
    JSON.parse(payload);
    fastest = Math.min(fastest, realPerformance.now() - started);
  }
  return fastest;
}

export function measureEvaluationCost(folder, { obsidianRoot = OBSIDIAN_ROOT } = {}) {
  const host = createBundleHost({ folder, obsidianRoot });
  installHostGlobals(host);
  const source = nodeFs.readFileSync(bundlePaths(folder, obsidianRoot).main, "utf8");
  const payload = calibrationPayload();
  const calibrationBeforeMs = calibrationMs(payload);
  collectGarbage();
  const compileStarted = realPerformance.now();
  const script = new vm.Script(obsidianWrapper(source, host.manifest.id), { filename: `plugin:${host.manifest.id}` });
  const compileMs = realPerformance.now() - compileStarted;
  const wrapper = script.runInThisContext();
  const pluginModule = { exports: {} };
  let evaluationError = null;
  const evaluateStarted = realPerformance.now();
  try {
    wrapper(host.require, pluginModule, pluginModule.exports);
  } catch (error) {
    evaluationError = String(error?.message ?? error);
  }
  const evaluateMs = realPerformance.now() - evaluateStarted;
  const calibrationAfterMs = calibrationMs(payload);
  const referenceMs = Math.min(calibrationBeforeMs, calibrationAfterMs);
  return { folder, compileMs, evaluateMs, calibrationMs: referenceMs, ratio: (compileMs + evaluateMs) / referenceMs, evaluationError };
}

function counterMarks(host) {
  const { record, io } = host;
  return {
    operations: io.log.length,
    processes: record.processes.length,
    network: record.network.length,
    syncFileSystem: record.syncFileSystem.length,
    fileWrites: record.fileWrites.length,
    mermaidLoads: record.mermaidLoads,
    electronCalls: record.electronCalls.length,
  };
}

function since(list, mark) {
  return list.slice(mark);
}

function errorText(error) {
  if (!error) return null;
  return String(error?.stack ?? error).split("\n").slice(0, 4).join(" | ").slice(0, 600);
}

export async function measureLoadCounters(folder, { obsidianRoot = OBSIDIAN_ROOT } = {}) {
  const unhandledRejections = [];
  const recordRejection = reason => { unhandledRejections.push(errorText(reason)); };
  process.on("unhandledRejection", recordRejection);
  try {
    return Object.assign(await measureLoadCountersOnce(folder, { obsidianRoot }), { unhandledRejections });
  } finally {
    process.off("unhandledRejection", recordRejection);
  }
}

async function measureLoadCountersOnce(folder, { obsidianRoot }) {
  const paths = bundlePaths(folder, obsidianRoot);
  const host = createBundleHost({ folder, obsidianRoot });
  installHostGlobals(host);
  freezeDate(FIXTURE_NOW_MS, () => host.clock.nowMs);
  const source = nodeFs.readFileSync(paths.main, "utf8");
  const result = {
    folder,
    id: host.manifest.id,
    mainBytes: fileBytes(paths.main),
    stylesBytes: fileBytes(paths.styles),
  };
  const evaluated = evaluateBundle(host, source);
  result.bundledModules = evaluated.bundledModules?.length ?? null;
  result.bootModules = evaluated.bootModules ?? [];
  result.evaluationError = errorText(evaluated.error);
  if (evaluated.error) return result;
  const PluginClass = evaluated.exports?.default ?? evaluated.exports;
  let plugin = null;
  try {
    plugin = new PluginClass(host.app, host.manifest);
  } catch (error) {
    result.constructionError = errorText(error);
    return result;
  }
  host.app.plugins.plugins[host.manifest.id] = plugin;
  const mark = counterMarks(host);
  const onload = await settle(host, plugin.load());
  result.onload = {
    state: onload.state,
    error: errorText(onload.failure),
    awaitedIoRounds: onload.rounds,
    timerWaits: onload.timerWaits,
    externalSettingsHook: typeof plugin.onExternalSettingsChange === "function",
    operations: since(host.io.log, mark.operations).map(entry => `${entry.kind} ${entry.detail}`),
    processes: since(host.record.processes, mark.processes),
    network: since(host.record.network, mark.network),
    syncFileSystem: since(host.record.syncFileSystem, mark.syncFileSystem),
    fileWrites: since(host.record.fileWrites, mark.fileWrites),
    mermaidLoads: host.record.mermaidLoads - mark.mermaidLoads,
    electronCalls: since(host.record.electronCalls, mark.electronCalls),
    modulesEvaluated: evaluatedModules()?.length ?? null,
  };
  const loadDrain = await drainBackground(host);
  result.loaded = { ...resourceSnapshot(host), backgroundIoRounds: loadDrain.rounds, backgroundExhausted: loadDrain.exhausted };
  const workspace = host.app.workspace;
  workspace.layoutReady = true;
  const callbacks = workspace.layoutReadyCallbacks.splice(0);
  const layoutErrors = [];
  const layoutMark = counterMarks(host);
  try {
    workspace.trigger("layout-ready");
  } catch (error) {
    layoutErrors.push(errorText(error));
  }
  for (const callback of callbacks) {
    try {
      const outcome = callback();
      if (outcome && typeof outcome.then === "function") outcome.then(undefined, error => layoutErrors.push(errorText(error)));
    } catch (error) {
      layoutErrors.push(errorText(error));
    }
  }
  const readyDrain = await runStartupToIdle(host);
  result.layoutReady = {
    ...resourceSnapshot(host),
    callbacks: callbacks.length,
    errors: layoutErrors,
    backgroundIoRounds: readyDrain.rounds,
    backgroundExhausted: host.io.pending.length > 0,
    timerWaits: readyDrain.timerWaits,
    startupIdle: readyDrain.idle,
    processes: since(host.record.processes, layoutMark.processes),
    network: since(host.record.network, layoutMark.network),
  };
  let unloadError = null;
  try {
    plugin.unload();
  } catch (error) {
    unloadError = errorText(error);
  }
  const unloadDrain = await drainBackground(host);
  result.unloaded = { ...resourceSnapshot(host), error: unloadError, backgroundIoRounds: unloadDrain.rounds };
  result.hostGaps = { app: [...host.record.unknownHostProperties].sort(), obsidian: [...host.record.unknownObsidianExports].sort() };
  result.listenerErrors = host.registry.errors.map(errorText);
  return result;
}

async function main(argv) {
  const folder = argv.find(argument => !argument.startsWith("--"));
  if (!folder) throw new Error("Usage: bundle-probe.mjs <plugin folder> [--timing] [--root <Obsidian folder>]");
  const rootIndex = argv.indexOf("--root");
  const obsidianRoot = rootIndex >= 0 ? nodePath.resolve(argv[rootIndex + 1]) : OBSIDIAN_ROOT;
  const output = argv.includes("--timing")
    ? measureEvaluationCost(folder, { obsidianRoot })
    : await measureLoadCounters(folder, { obsidianRoot });
  process.stdout.write(`${JSON.stringify(output)}\n`);
  process.exit(0);
}

if (process.argv[1] && nodePath.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch(error => {
    process.stderr.write(`${error?.stack ?? error}\n`);
    process.exit(1);
  });
}
