#!/usr/bin/env node
import { spawn } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { RATCHET_LOWER_MODE, RATCHET_MODE_VARIABLE } from "./helpers/ratchet.mjs";

const testFolder = path.dirname(fileURLToPath(import.meta.url));

export const OBSIDIAN_ROOT = path.resolve(testFolder, "../..");
export const LEAK_GUARD_PATH = path.join(testFolder, "helpers/leak-guard.mjs");
export const TEST_TIMEOUT_MS = 60_000;
export const TEST_FILE_PATTERN = /\.test\.[cm]?js$/;
export const SUITE_FOLDERS = Object.freeze([
  "orbit-testkit",
  "orbit-core",
  "orbit-collab-core",
  "orbit-identity",
  "orbit-board",
  "orbit-decisions",
  "orbit-comments",
  "orbit-notify",
  "orbit-sync",
  "orbit-projects",
  "split-explorer",
  "diagrams",
  "tweet-card",
]);
export const FOLDERS_OUTSIDE_THE_SUITE = Object.freeze(["orbit-personal"]);
const SKIPPED_FOLDER_NAMES = new Set(["node_modules"]);

function filesUnder(folder) {
  if (!existsSync(folder)) return [];
  return readdirSync(folder, { withFileTypes: true }).flatMap(entry => {
    const child = path.join(folder, entry.name);
    if (entry.isDirectory()) return SKIPPED_FOLDER_NAMES.has(entry.name) ? [] : filesUnder(child);
    return entry.isFile() && TEST_FILE_PATTERN.test(entry.name) ? [child] : [];
  });
}

export function suiteTestFiles(folders = SUITE_FOLDERS, root = OBSIDIAN_ROOT) {
  const files = folders.flatMap(folder => filesUnder(path.join(root, folder, "test")));
  const sizes = new Map(files.map(file => [file, statSync(file).size]));
  return files.sort((left, right) => sizes.get(right) - sizes.get(left) || left.localeCompare(right));
}

export function nodeTestArguments(files, passThrough = []) {
  return ["--test", `--test-timeout=${TEST_TIMEOUT_MS}`, "--import", pathToFileURL(LEAK_GUARD_PATH).href, ...passThrough, ...files];
}

export function parseRunnerArguments(argv) {
  const folders = argv.filter(argument => !argument.startsWith("--"));
  const unknown = folders.filter(folder => !SUITE_FOLDERS.includes(folder));
  if (unknown.length) throw new Error(`Unknown test folder ${unknown.join(", ")}; the suite folders are ${SUITE_FOLDERS.join(", ")}`);
  return {
    folders: folders.length ? folders : [...SUITE_FOLDERS],
    list: argv.includes("--list"),
    lowerRatchets: argv.includes("--lower-ratchets"),
    passThrough: argv.filter(argument => argument.startsWith("--") && !["--list", "--lower-ratchets"].includes(argument)),
  };
}

function main(argv) {
  const options = parseRunnerArguments(argv);
  const files = suiteTestFiles(options.folders);
  if (options.list) {
    process.stdout.write(`${files.map(file => path.relative(OBSIDIAN_ROOT, file)).join("\n")}\n`);
    return;
  }
  const env = options.lowerRatchets ? { ...process.env, [RATCHET_MODE_VARIABLE]: RATCHET_LOWER_MODE } : process.env;
  const child = spawn(process.execPath, nodeTestArguments(files, options.passThrough), { cwd: OBSIDIAN_ROOT, stdio: "inherit", env });
  child.on("exit", (code, signal) => {
    process.exitCode = code ?? (signal ? 1 : 0);
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
