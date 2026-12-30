#!/usr/bin/env node
"use strict";

import { lstat, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { verifyInstallSource } from "../../scripts/release-draft.mjs";
import { BUILD_FILES } from "../installer/editions.mjs";
import { applyInstallPlan, planInstallPlugins } from "../orbit-core/build/install-lib.mjs";

const orbitDir = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN_ID = "orbit";
const USAGE = "Usage: node install.mjs <vault> [--from <dir>] [--config <name>] [--replace] [--enable] [--dry-run]";
const NEXT_STEP = "Next: open the vault in Obsidian; if old Orbit plugins are enabled, choose Switch in the status bar.";
const NEXT_STEP_ENABLE = "Next: open the vault in Obsidian, then enable Orbit in Settings > Community plugins (or re-run this installer with --enable); if old Orbit plugins are enabled, choose Switch in the status bar.";

function fail(message) {
  console.error(`Orbit in Obsidian installer: ${message}`);
  process.exit(1);
}

async function statOrNull(target) {
  try { return await lstat(target); }
  catch (error) { if (error.code === "ENOENT" || error.code === "ENOTDIR") return null; throw error; }
}

const args = process.argv.slice(2);
if (args.includes("--help") || args.includes("-h")) {
  console.log(USAGE);
  process.exit(0);
}

let vaultPath = null;
let fromDir = "";
let configDirName = ".obsidian";
let replace = false;
let enable = false;
let dryRun = false;

for (let i = 0; i < args.length; i++) {
  const arg = args[i];
  if (arg === "--replace") { replace = true; continue; }
  if (arg === "--enable") { enable = true; continue; }
  if (arg === "--dry-run") { dryRun = true; continue; }
  if (arg === "--from" || arg === "--config") {
    const val = args[++i];
    if (!val) fail(USAGE);
    if (arg === "--from") fromDir = val;
    else configDirName = val;
    continue;
  }
  if (arg.startsWith("--") || vaultPath !== null) fail(USAGE);
  vaultPath = arg;
}

if (!vaultPath) fail(USAGE);

async function resolveSource() {
  const candidates = fromDir
    ? [path.resolve(fromDir), path.join(path.resolve(fromDir), PLUGIN_ID), path.join(path.resolve(fromDir), "orbit", "dist")]
    : [path.join(orbitDir, "dist")];
  for (const dir of candidates) {
    const st = await statOrNull(path.join(dir, "manifest.json"));
    if (st?.isFile() && !st.isSymbolicLink()) return dir;
  }
  return null;
}

const cancellation = new AbortController();
const cancel = () => cancellation.abort(new Error("Installation interrupted."));
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, cancel);

try {
  const sourceDir = await resolveSource();
  if (!sourceDir) fail(`No build of ${PLUGIN_ID} in ${fromDir ? path.resolve(fromDir) : path.join(orbitDir, "dist")}. Build with npm run build first.`);
  const plan = await planInstallPlugins({
    sources: [{ sourceDir, id: PLUGIN_ID }],
    vaultPath,
    configDirName,
    replace,
    files: BUILD_FILES,
    enable,
    refuseV001: true,
    sharedListGuard: true,
  });

  const [result] = plan.results;
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(result.version)) fail(`${sourceDir}/manifest.json has an invalid version (${result.version}).`);
  verifyInstallSource(sourceDir, Object.fromEntries(plan.changes.filter(change => change.source).map(change => [path.basename(change.source), change.next])));
  if (dryRun) {
    console.log(`Orbit in Obsidian (${result.version}) into ${path.resolve(vaultPath)}:`);
    for (const name of result.files) console.log(`  file    ${result.id}/${name}`);
    const list = plan.sharedList ? "no change (this team shares its plugin list through Orbit Sync)"
      : plan.enableAdded.length ? `enable ${plan.enableAdded.join(" ")}` : "no change";
    console.log(`  community-plugins.json: ${list}`);
    console.log("Dry run: nothing was changed.");
    process.exit(0);
  }

  const installed = await applyInstallPlan(plan, { signal: cancellation.signal });
  for (const result of installed) console.log(`Installed ${result.id}${result.version ? ` (${result.version})` : ""} in ${result.target}`);
  const listPath = path.join(plan.config, "community-plugins.json");
  const listStat = await statOrNull(listPath);
  let orbitEnabled = false;
  if (listStat?.isFile() && !listStat.isSymbolicLink()) {
    try {
      const enabledList = JSON.parse(await readFile(listPath, "utf8"));
      orbitEnabled = Array.isArray(enabledList) && enabledList.includes(PLUGIN_ID);
    } catch {
      orbitEnabled = false;
    }
  }
  if (plan.sharedList) {
    console.log("community-plugins.json was left unchanged because this team shares its plugin list through Orbit Sync.");
    console.log(orbitEnabled ? NEXT_STEP
      : "Next: stop sharing the active plugin list (or let a maintainer roll Orbit out), then enable Orbit in Settings > Community plugins; if old Orbit plugins are enabled, choose Switch in the status bar.");
  } else {
    console.log(orbitEnabled ? NEXT_STEP : NEXT_STEP_ENABLE);
  }
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
}
