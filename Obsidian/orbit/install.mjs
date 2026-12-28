#!/usr/bin/env node
"use strict";

import { lstat, readdir, readFile, realpath } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { BUILD_FILES, EDITIONS } from "../installer/editions.mjs";
import { installPlugins } from "../orbit-core/build/install-lib.mjs";

const orbitDir = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN_ID = "orbit";
const USAGE = "Usage: node install.mjs <vault> [--from <dir>] [--config <name>] [--replace] [--enable] [--takeover] [--dry-run]";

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
let takeover = false;
let dryRun = false;

for (let i = 0; i < args.length; i++) {
  const arg = args[i];
  if (arg === "--replace") { replace = true; continue; }
  if (arg === "--enable") { enable = true; continue; }
  if (arg === "--takeover") { takeover = true; continue; }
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

async function detectLegacyPlugins(configPath) {
  const pluginsPath = path.join(configPath, "plugins");
  const enabledFile = path.join(configPath, "community-plugins.json");
  let enabled = [];
  const enabledStat = await statOrNull(enabledFile);
  if (enabledStat) {
    if (enabledStat.isSymbolicLink() || !enabledStat.isFile()) throw new Error(`Refusing symlinked or non-regular ${enabledFile}.`);
    const parsed = JSON.parse(await readFile(enabledFile, "utf8"));
    if (!Array.isArray(parsed) || parsed.some(item => typeof item !== "string")) throw new Error("community-plugins.json must be a JSON array of plugin IDs. Nothing was installed.");
    enabled = parsed;
  }
  const candidates = new Set(EDITIONS.orbit.refuses);
  for (const id of enabled) if (id.startsWith("orbit-collab-")) candidates.add(id);
  const pluginsStat = await statOrNull(pluginsPath);
  if (pluginsStat?.isDirectory() && !pluginsStat.isSymbolicLink()) {
    for (const entry of await readdir(pluginsPath)) if (entry.startsWith("orbit-collab-")) candidates.add(entry);
  }
  const found = [];
  for (const id of candidates) {
    const dir = path.join(pluginsPath, id);
    const st = await statOrNull(dir);
    if (st && (st.isSymbolicLink() || !st.isDirectory())) throw new Error(`Refusing symlinked or non-directory plugin folder: ${dir}.`);
    let hasBuild = false;
    if (st) {
      for (const name of BUILD_FILES) {
        if (await statOrNull(path.join(dir, name))) { hasBuild = true; break; }
      }
    }
    if (hasBuild || enabled.includes(id)) found.push(id);
  }
  return { found, enabled };
}

const cancellation = new AbortController();
const cancel = () => cancellation.abort(new Error("Installation interrupted."));
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, cancel);

try {
  const sourceDir = await resolveSource();
  if (!sourceDir) fail(`No build of ${PLUGIN_ID} in ${fromDir ? path.resolve(fromDir) : path.join(orbitDir, "dist")}. Build with npm run build first.`);
  const manifest = JSON.parse(await readFile(path.join(sourceDir, "manifest.json"), "utf8"));
  if (manifest.id !== PLUGIN_ID) fail(`${sourceDir} holds ${manifest.id}, not ${PLUGIN_ID}.`);
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(manifest.version || "")) fail(`${sourceDir}/manifest.json has an invalid version (${manifest.version || ""}).`);
  for (const name of BUILD_FILES) {
    const st = await statOrNull(path.join(sourceDir, name));
    if (!st?.isFile() || st.isSymbolicLink()) fail(`Missing regular build file: ${name}.`);
  }

  if (!configDirName || configDirName === "." || configDirName === ".." || /[\\/\0\r\n]/.test(configDirName)) fail("The config directory must be a single directory name.");
  const vaultStat = await statOrNull(path.resolve(vaultPath));
  if (!vaultStat || vaultStat.isSymbolicLink() || !vaultStat.isDirectory()) fail("The vault must already exist as a real non-symlink directory. Nothing was installed.");
  const vaultReal = await realpath(path.resolve(vaultPath));
  const configPath = path.join(vaultReal, configDirName);
  const configStat = await statOrNull(configPath);
  if (!configStat || configStat.isSymbolicLink() || !configStat.isDirectory()) fail(`The vault config directory ${configDirName} must already exist and must not be a symlink.`);
  const { found: legacyIds, enabled } = await detectLegacyPlugins(configPath);
  if (legacyIds.length && !takeover) {
    fail(`This vault has legacy Orbit plugin ${legacyIds[0]}. Orbit in Obsidian is never installed mixed alongside legacy Team or Personal plugins. Nothing was installed. Pass --takeover to perform a clean single-plugin takeover (preserving all data.json settings and vault records), or uninstall the legacy edition first.`);
  }

  if (dryRun) {
    console.log(`Orbit in Obsidian (${manifest.version}) into ${path.resolve(vaultPath)}:`);
    for (const name of BUILD_FILES) console.log(`  file    ${PLUGIN_ID}/${name}`);
    for (const id of legacyIds) {
      for (const name of BUILD_FILES) {
        if (await statOrNull(path.join(configPath, "plugins", id, name))) console.log(`  remove  ${id}/${name} (takeover; data.json kept)`);
      }
    }
    const disableList = legacyIds.filter(id => enabled.includes(id));
    const enableList = enable && !enabled.includes(PLUGIN_ID) ? [PLUGIN_ID] : [];
    const changes = [];
    if (disableList.length) changes.push(`disable ${disableList.join(" ")}`);
    if (enableList.length) changes.push(`enable ${enableList.join(" ")}`);
    console.log(`  community-plugins.json: ${changes.length ? changes.join("; ") : "no change"}`);
    console.log("Dry run: nothing was changed.");
    process.exit(0);
  }

  const installed = await installPlugins({
    sources: [{ sourceDir, id: PLUGIN_ID }],
    vaultPath,
    configDirName,
    replace,
    enable,
    remove: legacyIds,
    signal: cancellation.signal,
  });
  if (legacyIds.length) {
    console.log(`Took over from ${legacyIds.length} legacy plugins (program files removed; data.json settings and vault records kept).`);
  }
  for (const result of installed) console.log(`Installed ${result.id}${result.version ? ` (${result.version})` : ""} in ${result.target}`);
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
}
