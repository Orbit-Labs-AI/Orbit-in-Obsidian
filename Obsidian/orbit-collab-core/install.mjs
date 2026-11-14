#!/usr/bin/env node
"use strict";

import { lstat, readFile, realpath, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { installPlugin } from "../orbit-core/build/install-lib.mjs";

const coreDir = path.dirname(fileURLToPath(import.meta.url));
const obsidianRoot = path.resolve(coreDir, "..");

const DEFAULT_FOLDERS = Object.freeze({
  "orbit-identity": "orbit-identity",
  "orbit-board": "orbit-board",
  "orbit-decisions": "orbit-decisions",
  "orbit-comments": "orbit-comments",
  "orbit-notify": "orbit-notify",
  "orbit-sync": "orbit-sync",
  "orbit-projects": "orbit-projects",
  "orbit-tweet-card": "tweet-card",
  "split-explorer": "split-explorer",
  "orbit-diagrams": "diagrams",
});

const USAGE = "Usage: node install.mjs <vault> [--from <dir>] [--config <name>] [--plugin <id-or-folder>]... [--replace] [--enable]";

function fail(message) {
  console.error(`Orbit Collab installer: ${message}`);
  process.exit(1);
}

async function statOrNull(target) {
  try { return await lstat(target); }
  catch (error) { if (error.code === "ENOENT") return null; throw error; }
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

const resolveSourceDir = async target => {
  if (fromDir) {
    const base = path.resolve(fromDir);
    const byId = path.join(base, target);
    if (await statOrNull(path.join(byId, "manifest.json"))) return byId;
    const mappedId = Object.entries(DEFAULT_FOLDERS).find(([, folder]) => folder === target)?.[0];
    if (mappedId && await statOrNull(path.join(base, mappedId, "manifest.json"))) {
      return path.join(base, mappedId);
    }
    return byId;
  }
  const folder = DEFAULT_FOLDERS[target] || target;
  return path.join(obsidianRoot, folder);
};

const targets = requested.length ? requested : Object.keys(DEFAULT_FOLDERS);
const resolvedSources = [];
for (const target of targets) {
  const dir = await resolveSourceDir(target);
  const manifestPath = path.join(dir, "manifest.json");
  if (!requested.length && !(await statOrNull(manifestPath))) continue;
  resolvedSources.push(dir);
}

if (!resolvedSources.length) {
  fail("No built Orbit Collab plugins were found to install.");
}

// Validate community-plugins.json upfront before writing any plugin files when --enable is requested.
let enabledFile = "";
let enabledList = null;
if (enable) {
  const vaultReal = await realpath(path.resolve(vaultPath)).catch(() => null);
  if (!vaultReal) fail("The vault must already exist as a real non-symlink directory.");
  enabledFile = path.join(vaultReal, configDirName, "community-plugins.json");
  const st = await statOrNull(enabledFile);
  if (st) {
    if (st.isSymbolicLink() || !st.isFile()) {
      fail("Refusing symlinked or non-regular community-plugins.json.");
    }
    const parsed = JSON.parse(await readFile(enabledFile, "utf8"));
    if (!Array.isArray(parsed) || parsed.some(item => typeof item !== "string")) {
      fail("community-plugins.json must be a JSON array of plugin IDs.");
    }
    enabledList = parsed;
  } else {
    enabledList = [];
  }
}

const installed = [];
try {
  for (const sourceDir of resolvedSources) {
    const result = await installPlugin({
      sourceDir,
      vaultPath,
      configDirName,
      replace,
    });
    installed.push(result);
    console.log(`Installed ${result.id}${result.version ? ` (${result.version})` : ""} in ${result.target}`);
  }
  if (enable && enabledList !== null) {
    const next = [...enabledList];
    for (const item of installed) {
      if (!next.includes(item.id)) next.push(item.id);
    }
    await writeFile(enabledFile, `${JSON.stringify(next, null, 2)}\n`);
  }
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
}
