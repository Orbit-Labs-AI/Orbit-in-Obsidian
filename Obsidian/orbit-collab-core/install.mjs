#!/usr/bin/env node
"use strict";

import { lstat, readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { installPlugin } from "../orbit-core/build/install-lib.mjs";
import { PLUGIN_FOLDERS, PLUGIN_IDS, pluginIdOf } from "./plugins.mjs";

const coreDir = path.dirname(fileURLToPath(import.meta.url));
const obsidianRoot = path.resolve(coreDir, "..");

const USAGE = "Usage: node install.mjs <vault> [--from <dir>] [--config <name>] [--plugin <id-or-folder>]... [--replace] [--enable]";
const ENABLED_LIST_FILE = "community-plugins.json";

function fail(message) {
  console.error(`Orbit in Obsidian Team installer: ${message}`);
  process.exit(1);
}

async function statOrNull(target) {
  try { return await lstat(target); }
  catch (error) { if (error.code === "ENOENT") return null; throw error; }
}

const singleFolderName = name => typeof name === "string" && name !== "" && name !== "." && name !== ".." && !/[/\\\0\r\n]/.test(name);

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
if (!singleFolderName(configDirName)) fail("The config directory must be a single directory name.");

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
  let manifest = null;
  try { manifest = JSON.parse(await readFile(path.join(dir, "manifest.json"), "utf8")); }
  catch { fail(`${path.join(dir, "manifest.json")} is not a readable plugin manifest.`); }
  if (manifest?.id !== id) fail(`${dir} holds ${manifest?.id || "no plugin ID"}, not ${id}.`);
  sources.push(dir);
}
if (missing.length) fail(`No build of ${missing.join(", ")} in ${fromDir ? path.resolve(fromDir) : obsidianRoot}. Nothing was installed. Build them first, or name the plugins to install with --plugin.`);

let enabledFile = "";
let enabledList = null;
if (enable) {
  const vaultReal = await realpath(path.resolve(vaultPath)).catch(() => null);
  if (!vaultReal) fail("The vault must already exist as a real non-symlink directory.");
  const configStat = await statOrNull(path.join(vaultReal, configDirName));
  if (configStat && (configStat.isSymbolicLink() || !configStat.isDirectory())) fail(`The vault config directory ${configDirName} must not be a symlink.`);
  enabledFile = path.join(vaultReal, configDirName, ENABLED_LIST_FILE);
  const st = await statOrNull(enabledFile);
  if (st) {
    if (st.isSymbolicLink() || !st.isFile()) fail(`Refusing symlinked or non-regular ${ENABLED_LIST_FILE}.`);
    let parsed = null;
    try { parsed = JSON.parse(await readFile(enabledFile, "utf8")); }
    catch { parsed = null; }
    if (!Array.isArray(parsed) || parsed.some(item => typeof item !== "string")) fail(`${ENABLED_LIST_FILE} must be a JSON array of plugin IDs. Nothing was installed.`);
    enabledList = parsed;
  } else {
    enabledList = [];
  }
}

async function writeEnabledList(list) {
  const staged = `${enabledFile}.${process.pid}.tmp`;
  try {
    await writeFile(staged, `${JSON.stringify(list, null, 2)}\n`, { flag: "wx" });
    await rename(staged, enabledFile);
  } catch (error) {
    await rm(staged, { force: true });
    throw error;
  }
}

const installed = [];
try {
  for (const sourceDir of sources) {
    const result = await installPlugin({ sourceDir, vaultPath, configDirName, replace });
    installed.push(result);
    console.log(`Installed ${result.id}${result.version ? ` (${result.version})` : ""} in ${result.target}`);
  }
  if (enable) {
    const next = [...enabledList];
    for (const item of installed) if (!next.includes(item.id)) next.push(item.id);
    await writeEnabledList(next);
  }
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
}
