import { existsSync, mkdirSync, readFileSync, renameSync, rmdirSync, rmSync, writeFileSync } from "node:fs";

export const RATCHET_MODE_VARIABLE = "ORBIT_RATCHET";
export const RATCHET_LOWER_MODE = "lower";
export const RATCHET_LOCK_TIMEOUT_MS = 30_000;
export const RATCHET_LOCK_RETRY_MS = 5;
export const LOWER_RATCHETS_COMMAND = "node Obsidian/orbit-collab-core/test/run-suites.mjs --lower-ratchets";

const lockSleeper = new Int32Array(new SharedArrayBuffer(4));

export function lowersRatchets(env = process.env) {
  return env[RATCHET_MODE_VARIABLE] === RATCHET_LOWER_MODE;
}

export function withFileLock(file, update, { timeoutMs = RATCHET_LOCK_TIMEOUT_MS, now = Date.now } = {}) {
  const lock = `${file}.lock`;
  const deadline = now() + timeoutMs;
  for (;;) {
    try {
      mkdirSync(lock);
      break;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      if (now() > deadline) throw new Error(`${file} stayed locked; remove ${lock} if no run holds it`);
      Atomics.wait(lockSleeper, 0, 0, RATCHET_LOCK_RETRY_MS);
    }
  }
  try {
    return update();
  } finally {
    rmdirSync(lock);
  }
}

function writeAtomically(file, text) {
  const temporary = `${file}.${process.pid}.tmp`;
  writeFileSync(temporary, text);
  renameSync(temporary, file);
}

const elementKey = value => JSON.stringify(value);

export function raisedParts(before, after, at = "") {
  const where = at || "(root)";
  if (after === undefined) return [];
  if (before === undefined) return [`${where} is new`];
  if (typeof after === "number") {
    if (typeof before !== "number") return [`${where} changed its type`];
    return after > before ? [`${where} rose from ${before} to ${after}`] : [];
  }
  if (Array.isArray(after)) {
    if (!Array.isArray(before)) return [`${where} changed its type`];
    const available = new Map();
    for (const item of before) available.set(elementKey(item), (available.get(elementKey(item)) ?? 0) + 1);
    const problems = [];
    for (const item of after) {
      const left = available.get(elementKey(item)) ?? 0;
      if (left === 0) problems.push(`${where} gained ${elementKey(item)}`);
      else available.set(elementKey(item), left - 1);
    }
    return problems;
  }
  if (after && typeof after === "object") {
    if (!before || typeof before !== "object" || Array.isArray(before)) return [`${where} changed its type`];
    return Object.keys(after).flatMap(key => raisedParts(before[key], after[key], at ? `${at}.${key}` : key));
  }
  return Object.is(before, after) ? [] : [`${where} changed from ${elementKey(before)} to ${elementKey(after)}`];
}

export function lowerJsonFile(file, lower, { format = value => `${JSON.stringify(value, null, 2)}\n` } = {}) {
  return withFileLock(file, () => {
    if (!existsSync(file)) return false;
    const text = readFileSync(file, "utf8");
    const current = JSON.parse(text);
    const next = lower(structuredClone(current));
    const raised = raisedParts(current, next ?? undefined);
    if (raised.length) throw new Error(`A ratchet only falls; refusing to write ${file}:\n${raised.join("\n")}`);
    if (next === null || next === undefined) {
      rmSync(file);
      return true;
    }
    const nextText = format(next);
    if (nextText === text) return false;
    writeAtomically(file, nextText);
    return true;
  });
}

export function lowerTextFile(file, lower) {
  return withFileLock(file, () => {
    const text = readFileSync(file, "utf8");
    const next = lower(text);
    if (next === text) return false;
    writeAtomically(file, next);
    return true;
  });
}

export function withoutStringEntries(source, constantName, entries) {
  const drop = new Set(entries);
  const lines = source.split("\n");
  const start = lines.findIndex(line => line.startsWith(`const ${constantName} = `));
  if (start < 0) throw new Error(`No constant ${constantName} in the source`);
  if (lines[start].trimEnd().endsWith("]);")) return source;
  const end = lines.findIndex((line, index) => index > start && line.startsWith("]"));
  if (end < 0) throw new Error(`The list ${constantName} has no end`);
  const kept = lines.slice(start + 1, end).filter(line => {
    const match = /^\s*("(?:[^"\\]|\\.)*"),?\s*$/.exec(line);
    return !match || !drop.has(JSON.parse(match[1]));
  });
  if (!kept.length) return [...lines.slice(0, start), `${lines[start]}${lines[end].trim()}`, ...lines.slice(end + 1)].join("\n");
  return [...lines.slice(0, start + 1), ...kept, ...lines.slice(end)].join("\n");
}

export function withLowerNumber(source, constantName, value) {
  const pattern = new RegExp(`^(const ${constantName} = )([0-9_]+)(;)$`, "m");
  const match = pattern.exec(source);
  if (!match) throw new Error(`No numeric constant ${constantName} in the source`);
  const current = Number(match[2].replaceAll("_", ""));
  if (!(value < current)) return source;
  const grouped = String(value).replace(/\B(?=(\d{3})+(?!\d))/g, "_");
  return source.replace(pattern, `$1${grouped}$3`);
}
