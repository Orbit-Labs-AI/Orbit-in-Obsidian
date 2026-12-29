#!/usr/bin/env node
import { spawn } from "node:child_process";
import { randomInt } from "node:crypto";
import { once } from "node:events";
import { existsSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { startRecording, TEST_FILE_PATTERN } from "../../orbit-testkit/impact.mjs";
import { createRandom } from "../../orbit-testkit/random.mjs";
import { affectedTests } from "./helpers/affected.mjs";
import { RATCHET_LOWER_MODE, RATCHET_MODE_VARIABLE } from "./helpers/ratchet.mjs";

const testFolder = path.dirname(fileURLToPath(import.meta.url));

export const OBSIDIAN_ROOT = path.resolve(testFolder, "../..");
export const LEAK_GUARD_PATH = path.join(testFolder, "helpers/leak-guard.mjs");
export const TEST_TIMEOUT_MS = 60_000;
export { TEST_FILE_PATTERN };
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
export const FOLDERS_OUTSIDE_THE_SUITE = Object.freeze(["orbit", "orbit-personal"]);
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
  const options = { folders: [], list: false, lowerRatchets: false, passThrough: [] };
  for (let i = 0; i < argv.length; i++) {
    const argument = argv[i];
    const value = argv[i + 1];
    const optional = () => value && !value.startsWith("--") && !SUITE_FOLDERS.includes(value) ? argv[++i] : undefined;
    if (argument === "--list") options.list = true;
    else if (argument === "--lower-ratchets") options.lowerRatchets = true;
    else if (argument === "--alone") options.alone = true;
    else if (argument === "--changed") options.changed = optional() ?? "HEAD";
    else if (argument === "--module") {
      if (!value || value.startsWith("--")) throw new Error("--module needs a file or folder");
      (options.modules ??= []).push(argv[++i]);
    } else if (argument === "--shuffle") {
      options.shuffle = Number(optional() ?? randomInt(2 ** 32));
      if (!Number.isInteger(options.shuffle) || options.shuffle < 0 || options.shuffle >= 2 ** 32) throw new Error("--shuffle needs a 32-bit unsigned seed");
    } else if (argument === "--slowest") {
      options.slowest = Number(optional() ?? 10);
      if (!Number.isSafeInteger(options.slowest) || options.slowest < 1) throw new Error("--slowest needs a positive count");
    } else if (argument.startsWith("--")) options.passThrough.push(argument);
    else options.folders.push(argument);
  }
  const unknown = options.folders.filter(folder => !SUITE_FOLDERS.includes(folder));
  if (unknown.length) throw new Error(`Unknown test folder ${unknown.join(", ")}; the suite folders are ${SUITE_FOLDERS.join(", ")}`);
  if (!options.folders.length) options.folders = [...SUITE_FOLDERS];
  return options;
}

export async function runSuite(argv, obsidian = OBSIDIAN_ROOT) {
  const options = parseRunnerArguments(argv);
  return runTestFiles(suiteTestFiles(options.folders, obsidian), options, obsidian);
}

export async function runTestFiles(candidates, options, obsidian = OBSIDIAN_ROOT) {
  const root = path.dirname(obsidian);
  let files = affectedTests(root, candidates, options);
  const passThrough = [...options.passThrough];
  if (options.shuffle != null) {
    if (!process.allowedNodeEnvironmentFlags.has("--test-random-seed")) throw new Error("--shuffle requires a Node version with --test-random-seed");
    process.stderr.write(`Replay with --shuffle ${options.shuffle}\n`);
    files = createRandom(options.shuffle).shuffle(files);
    passThrough.push("--test-random-seed=" + options.shuffle);
  }
  if (options.list) {
    for (const file of files) process.stdout.write(path.relative(obsidian, file) + "\n");
    return 0;
  }
  if (!files.length) {
    process.stdout.write("No affected test files.\n");
    return 0;
  }
  if (options.passThrough.some(arg => /--(experimental-)?test-isolation=none/.test(arg))) throw new Error("The suite needs Node's per-file process isolation");
  const capture = startRecording(root, options);
  try {
    const env = { ...process.env, ...capture.env };
    delete env.NODE_TEST_CONTEXT;
    if (options.lowerRatchets) env[RATCHET_MODE_VARIABLE] = RATCHET_LOWER_MODE;
    const args = nodeTestArguments(files.map(file => path.relative(obsidian, file)), passThrough);
    const child = spawn(process.execPath, args, { cwd: obsidian, stdio: "inherit", env });
    const [code] = await once(child, "exit");
    const timings = capture.finish(code === 0);
    if (options.slowest) {
      for (const { test, ms } of timings.slice(0, options.slowest)) {
        process.stderr.write(`${ms} ms  ${path.relative(obsidian, path.join(root, test)).split(path.sep).join("/")}\n`);
      }
    }
    return code ?? 1;
  } finally {
    capture.dispose();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = await runSuite(process.argv.slice(2));
