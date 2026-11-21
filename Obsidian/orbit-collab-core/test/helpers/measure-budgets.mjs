#!/usr/bin/env node
import nodeFs from "node:fs";
import nodePath from "node:path";
import { fileURLToPath } from "node:url";

import { COLLAB_PLUGIN_FOLDERS, OBSIDIAN_ROOT } from "./bundle-host.mjs";
import {
  KIT_BUDGET_NAME,
  LEFTOVER_RESOURCES,
  RENDER_BUDGET_OWNERS,
  budgetPath,
  currentEngine,
  fastestTiming,
  flattenNumbers,
  lowerNumbers,
  probeCounters,
  probeRender,
  readBudget,
  renderMetrics,
  resourceMetrics,
  roundedRatio,
  startupMetrics,
  targetOf,
  writeBudget,
} from "./budgets.mjs";

export const CORE_STYLE_BLOCK_BEGIN = "/* === orbit-core-styles:begin === */";
export const CORE_STYLE_BLOCK_END = "/* === orbit-core-styles:end === */";

const ONLOAD_TARGETS = Object.freeze({ awaitedIoRounds: 1, timerWaits: 0, processes: 0, networkRequests: 0, synchronousFileCalls: 0, fileWrites: 0, mermaidLoads: 0 });
const RENDER_TARGETS = Object.freeze({
  board: {
    open: { layoutReads: 0, threadsMounted: 0 },
    scopeAll: { elements: 1000, layoutReads: 0, threadsMounted: 0 },
    unchangedRefresh: { elements: 0, layoutReads: 0, threadsMounted: 0, threadRefreshes: 0 },
  },
  inbox: {
    open: { layoutReads: 0 },
    unchangedEpoch: { elements: 0, layoutReads: 0, rowsBuilt: 0 },
  },
  dashboard: {
    open: { layoutReads: 0 },
    unchangedRefresh: { elements: 0, layoutReads: 0 },
  },
});

export function ownStyleBytes(stylesheetPath) {
  let css = "";
  try {
    css = nodeFs.readFileSync(stylesheetPath, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return 0;
    throw error;
  }
  const begin = css.indexOf(CORE_STYLE_BLOCK_BEGIN);
  const end = begin < 0 ? -1 : css.indexOf(CORE_STYLE_BLOCK_END, begin);
  const own = end < 0 ? css : css.slice(0, begin) + css.slice(end + CORE_STYLE_BLOCK_END.length).replace(/^\r?\n/, "");
  return Buffer.byteLength(own);
}

export const OBSIDIAN_LOAD_DATA_ROUNDS_WITH_HOOK = 2;

function pluginTargets(folder, obsidianRoot, counters) {
  const afterUnload = Object.fromEntries(LEFTOVER_RESOURCES.map(name => [name, 0]));
  const onload = { ...ONLOAD_TARGETS };
  if (counters.onload.externalSettingsHook) onload.awaitedIoRounds = OBSIDIAN_LOAD_DATA_ROUNDS_WITH_HOOK;
  const targets = {
    startup: { bytes: { styles: ownStyleBytes(nodePath.join(obsidianRoot, folder, "styles.css")) }, onload },
    resources: { afterUnload },
  };
  const render = {};
  for (const [surface, owner] of Object.entries(RENDER_BUDGET_OWNERS)) if (owner === folder && RENDER_TARGETS[surface]) render[surface] = structuredClone(RENDER_TARGETS[surface]);
  if (Object.keys(render).length) targets.render = render;
  return targets;
}

function kitTargets(kitMeasure) {
  return { render: { kit: Object.fromEntries(Object.keys(kitMeasure).map(name => [name, { layoutReads: 0 }])) } };
}

function readExisting(name) {
  return nodeFs.existsSync(budgetPath(name)) ? readBudget(name) : null;
}

async function measurePlugin(folder, { timing, obsidianRoot }) {
  const counters = await probeCounters(folder, { obsidianRoot });
  if (counters.evaluationError || counters.constructionError || counters.onload?.state !== "resolved") {
    throw new Error(`${folder} does not load on the budget host: ${counters.evaluationError || counters.constructionError || counters.onload?.error || counters.onload?.state}`);
  }
  const evaluation = timing ? (await fastestTiming(folder, { obsidianRoot })).fastest : null;
  return { counters, evaluation };
}

function pluginBudget(folder, { counters, evaluation }, renders, existing, obsidianRoot) {
  const { bytes, onload } = startupMetrics(counters);
  const budget = {
    startup: {
      bytes,
      evaluation: evaluation ? { ratio: roundedRatio(evaluation.ratio), ...currentEngine() } : existing?.startup?.evaluation ?? null,
      onload,
      bootModules: [...counters.bootModules].sort(),
    },
    resources: resourceMetrics(counters),
  };
  const render = {};
  for (const [surface, owner] of Object.entries(RENDER_BUDGET_OWNERS)) if (owner === folder && renders[surface]) render[surface] = renderMetrics(surface, renders[surface]);
  if (Object.keys(render).length) budget.render = render;
  budget.targets = existing?.targets ?? pluginTargets(folder, obsidianRoot, counters);
  return budget;
}

function lowered(existing, measuredBudget) {
  const next = lowerNumbers(existing, { startup: { bytes: measuredBudget.startup.bytes, onload: measuredBudget.startup.onload }, resources: measuredBudget.resources, render: measuredBudget.render });
  if (Array.isArray(existing.startup?.bootModules)) {
    const booted = new Set(measuredBudget.startup.bootModules);
    next.startup.bootModules = existing.startup.bootModules.filter(name => booted.has(name));
  }
  const fresh = measuredBudget.startup.evaluation;
  const kept = existing.startup?.evaluation;
  if (fresh && kept && fresh.nodeMajor === kept.nodeMajor && fresh.arch === kept.arch && fresh.ratio < kept.ratio) next.startup.evaluation = fresh;
  return next;
}

function reportLines(name, measuredBudget, existing, { timed = true } = {}) {
  const lines = [];
  const measuredEvaluation = timed && measuredBudget.startup?.evaluation ? { ratio: measuredBudget.startup.evaluation.ratio } : undefined;
  const measuredNumbers = flattenNumbers({ startup: { bytes: measuredBudget.startup?.bytes, onload: measuredBudget.startup?.onload, evaluation: measuredEvaluation }, resources: measuredBudget.resources, render: measuredBudget.render });
  const budgetNumbers = flattenNumbers({ startup: { bytes: existing?.startup?.bytes, onload: existing?.startup?.onload, evaluation: existing?.startup?.evaluation ? { ratio: existing.startup.evaluation.ratio } : undefined }, resources: existing?.resources, render: existing?.render });
  for (const [path, value] of measuredNumbers) {
    const ceiling = budgetNumbers.get(path);
    const target = targetOf(existing?.targets ?? measuredBudget.targets, path);
    lines.push(`${name}\t${path}\t${value}\t${ceiling ?? "-"}\t${target ?? "-"}`);
  }
  if (measuredBudget.startup?.bootModules) {
    const allowed = new Set(existing?.startup?.bootModules ?? []);
    const extra = measuredBudget.startup.bootModules.filter(module => !allowed.has(module));
    lines.push(`${name}\tstartup.bootModules\t${measuredBudget.startup.bootModules.length}\t${existing?.startup?.bootModules?.length ?? "-"}\t-${extra.length ? `\tnot in the list: ${extra.join(", ")}` : ""}`);
  }
  return lines;
}

async function main(argv) {
  const mode = argv.includes("--rebase") ? "rebase" : argv.includes("--lower") ? "lower" : "report";
  const timing = !argv.includes("--skip-timing");
  const rootIndex = argv.indexOf("--root");
  const obsidianRoot = rootIndex >= 0 ? nodePath.resolve(argv[rootIndex + 1]) : OBSIDIAN_ROOT;
  const named = argv.filter((argument, index) => !argument.startsWith("--") && argv[index - 1] !== "--root");
  const plugins = named.length ? COLLAB_PLUGIN_FOLDERS.filter(folder => named.includes(folder)) : [...COLLAB_PLUGIN_FOLDERS];
  const wantKit = !named.length || named.includes(KIT_BUDGET_NAME);
  const surfaces = Object.entries(RENDER_BUDGET_OWNERS).filter(([, owner]) => (owner === KIT_BUDGET_NAME ? wantKit : plugins.includes(owner))).map(([surface]) => surface);
  const renders = Object.fromEntries(await Promise.all(surfaces.map(async surface => [surface, await probeRender(surface, { obsidianRoot })])));
  const lines = ["budget\tmetric\tmeasured\tbudget\ttarget"];
  for (const folder of plugins) {
    const measured = await measurePlugin(folder, { timing, obsidianRoot });
    const existing = readExisting(folder);
    const measuredBudget = pluginBudget(folder, measured, renders, existing, obsidianRoot);
    lines.push(...reportLines(folder, measuredBudget, existing, { timed: timing }));
    if (mode === "rebase") writeBudget(folder, measuredBudget);
    else if (mode === "lower" && existing) writeBudget(folder, lowered(existing, measuredBudget));
  }
  if (wantKit && renders.kit) {
    const existing = readExisting(KIT_BUDGET_NAME);
    const measuredBudget = { render: { kit: renderMetrics("kit", renders.kit) }, targets: existing?.targets ?? kitTargets(renders.kit) };
    lines.push(...reportLines(KIT_BUDGET_NAME, measuredBudget, existing));
    if (mode === "rebase") writeBudget(KIT_BUDGET_NAME, measuredBudget);
    else if (mode === "lower" && existing) writeBudget(KIT_BUDGET_NAME, lowerNumbers(existing, { render: measuredBudget.render }));
  }
  process.stdout.write(`${lines.join("\n")}\n`);
  if (mode !== "report") process.stdout.write(`Wrote the budget files (${mode}).\n`);
}

if (process.argv[1] && nodePath.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch(error => {
    process.stderr.write(`${error?.stack ?? error}\n`);
    process.exit(1);
  });
}

