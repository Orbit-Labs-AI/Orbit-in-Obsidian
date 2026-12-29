#!/usr/bin/env node
"use strict";

import { lstat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { BUILD_FILES, EDITIONS, enabledConflict } from "../installer/editions.mjs";
import { installPlugins } from "../orbit-core/build/install-lib.mjs";
import { PLUGIN_FOLDERS, PLUGIN_IDS, pluginIdOf } from "./plugins.mjs";

const coreDir = path.dirname(fileURLToPath(import.meta.url));
const obsidianRoot = path.resolve(coreDir, "..");

const USAGE = "Usage: node install.mjs <vault> [--from <dir>] [--config <name>] [--plugin <id-or-folder>]... [--replace] [--enable]";

function fail(message) {
  console.error(`Orbit in Obsidian Team installer: ${message}`);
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
const requested = [];

for (let i = 0; i < args.length; i++) {
  const arg = args[i];
  if (arg === "--replace") { replace = true; continue; }
  if (arg === "--enable") { enable = true; continue; }
  if (arg === "--from" || arg === "--config" || arg === "--plugin") {
    const val = args[++i];
    if (!val) fail(USAGE);
    if (arg === "--from") fromDir = val;
    else if (arg === "--config") configDirName = val;
    else requested.push(val);
    continue;
  }
  if (arg.startsWith("--") || vaultPath !== null) fail(USAGE);
  vaultPath = arg;
}

if (!vaultPath) fail(USAGE);

const unknown = requested.filter(name => !pluginIdOf(name));
if (unknown.length) fail(`${unknown.join(", ")} ${unknown.length === 1 ? "is" : "are"} not a plugin of Orbit in Obsidian Team. Name one of: ${PLUGIN_IDS.join(", ")}.`);
const targets = requested.length ? [...new Set(requested.map(pluginIdOf))] : PLUGIN_IDS;

async function sourceDirOf(id) {
  if (!fromDir) return path.join(obsidianRoot, PLUGIN_FOLDERS[id]);
  const base = path.resolve(fromDir);
  for (const name of [id, PLUGIN_FOLDERS[id]]) {
    if (await statOrNull(path.join(base, name, "manifest.json"))) return path.join(base, name);
  }
  return null;
}

const sources = [];
const missing = [];
for (const id of targets) {
  const dir = await sourceDirOf(id);
  if (!dir) { missing.push(id); continue; }
  sources.push({ sourceDir: dir, id });
}
if (missing.length) fail(`No build of ${missing.join(", ")} in ${fromDir ? path.resolve(fromDir) : obsidianRoot}. Nothing was installed. Build them first, or name the plugins to install with --plugin.`);

async function refuseOtherEdition() {
  const { product, refuses, other } = EDITIONS.team, theirs = EDITIONS[other].product;
  for (const id of refuses) for (const name of BUILD_FILES) {
    if (!await statOrNull(path.join(vaultPath, configDirName, "plugins", id, name))) continue;
    throw new Error(`This vault runs ${theirs}: it has the plugin ${id}. ${product} is never installed beside it, because it would replace the plugins that both editions share. Nothing was installed. Keep ${theirs} in this vault, or remove it first with the installer in Obsidian/installer (--edition ${other} --uninstall).`);
  }
}

const cancellation = new AbortController();
const cancel = () => cancellation.abort(new Error("Installation interrupted."));
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, cancel);
try {
  await refuseOtherEdition();
  const orbitRefusal = {
    match: id => Boolean(enabledConflict("team", [id])),
    message: id => `This vault has ${EDITIONS.orbit.product} (${id}) enabled. ${EDITIONS.team.product} is never installed alongside it. Nothing was installed. Remove ${EDITIONS.orbit.product} first with the installer in Obsidian/installer (--edition orbit --uninstall).`,
  };
  const installed = await installPlugins({ sources, vaultPath, configDirName, replace, enable, refuseEnabled: orbitRefusal, signal: cancellation.signal });
  for (const result of installed) console.log(`Installed ${result.id}${result.version ? ` (${result.version})` : ""} in ${result.target}`);
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
}
