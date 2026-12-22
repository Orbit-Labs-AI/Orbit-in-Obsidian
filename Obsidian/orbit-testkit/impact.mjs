import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

export const TEST_FILE_PATTERN = /\.test\.[cm]?js$/;
const CACHE = ".orbit-test-impact";
const preload = new URL("./record-inputs.mjs", import.meta.url);
const hash = value => createHash("sha256").update(value).digest("hex");
const stat = statSync;
const VERSION = [process.version, stamp(new URL(import.meta.url)), stamp(preload)].join("/");

export function inputName(root, file) {
  const name = path.relative(root, file).split(path.sep).join("/");
  if (path.isAbsolute(name) || name.split("/").some(part => ["..", "node_modules", ".git", CACHE].includes(part))) return null;
  return name || ".";
}

export function stamp(file) {
  try {
    const info = stat(file, { bigint: true, throwIfNoEntry: false });
    return info ? [info.ino, info.size, info.mtimeNs, info.ctimeNs].join(":") : "missing";
  } catch {
    return null;
  }
}

function cachePath(root, test) {
  return path.join(root, CACHE, hash(test) + ".json");
}

export function previousInputs(root, test) {
  try {
    const { version, inputs, digest } = JSON.parse(readFileSync(cachePath(root, test), "utf8"));
    if (version === VERSION && Object.hasOwn(inputs, test) && hash(JSON.stringify(inputs)) === digest) return inputs;
  } catch {}
  return null;
}

export function recordingEnvironment(run = process.env.ORBIT_TEST_RUN, nodeOptions = "") {
  if (!run) return {};
  return {
    ORBIT_TEST_RUN: run,
    NODE_OPTIONS: [nodeOptions, "--import=" + preload.href].filter(Boolean).join(" "),
  };
}

export function startRecording(root, { alone, passThrough }) {
  const filtered = passThrough.some(arg => /^--test-(name-pattern|skip-pattern|only|rerun-failures|shard)\b|tag-filter/.test(arg));
  const dir = mkdtempSync(path.join(os.tmpdir(), "orbit-tests-"));
  const env = recordingEnvironment(JSON.stringify({ root, dir, alone }), process.env.NODE_OPTIONS);
  function finish(passed) {
    const records = new Map();
    for (const file of readdirSync(dir)) {
      if (!file.endsWith(".json")) continue;
      const { test, inputs, ms } = JSON.parse(readFileSync(path.join(dir, file), "utf8"));
      if (!records.has(test)) records.set(test, { test, inputs: Object.create(null) });
      const record = records.get(test);
      for (const [name, value] of Object.entries(inputs)) {
        record.inputs[name] = Object.hasOwn(record.inputs, name) && record.inputs[name] !== value ? null : value;
      }
      if (ms != null) record.ms = ms;
    }
    const results = [...records.values()].filter(record => record.ms != null);
    if (passed && !filtered && results.length) {
      mkdirSync(path.join(root, CACHE), { recursive: true });
      for (const record of results) {
        const file = cachePath(root, record.test);
        const temporary = file + "." + process.pid + ".tmp";
        try {
          writeFileSync(temporary, JSON.stringify({ ...record, version: VERSION, digest: hash(JSON.stringify(record.inputs)) }));
          renameSync(temporary, file);
        } finally {
          rmSync(temporary, { force: true });
        }
      }
    }
    return results.sort((a, b) => b.ms - a.ms || a.test.localeCompare(b.test));
  }
  return { env, finish, dispose: () => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }) };
}
