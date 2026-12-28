import childProcess from "node:child_process";
import nodeCrypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { createClock } from "../../clock.mjs";
import { createMemoryDisk } from "../../disk.mjs";
import loader from "../../loader.cjs";
import { createObsidian } from "../../obsidian.mjs";
import quietGit from "../../quiet-git.cjs";

export const REPO_ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../../../..");

export const BUILD_TAGS = Object.freeze({
  "team-dev20": "orbit-collab-v0.1.0-dev.20",
  "team-dev21": "orbit-collab-v0.1.0-dev.21",
  "team-dev22": "orbit-collab-v0.1.0-dev.22",
  "team-dev23": "orbit-collab-v0.1.0-dev.23",
  "personal-0.0.11": "orbit-personal-v0.0.11",
  "personal-0.0.12": "orbit-personal-v0.0.12",
});

export function createDeterministicIds(prefix = 1) {
  let seq = 0;
  const p = (prefix >>> 0).toString(16).padStart(8, "0");
  const nextUuid = () => {
    seq += 1;
    const tail = seq.toString(16).padStart(12, "0");
    return `${p}-0000-4000-8000-${tail}`;
  };
  const nextBytes = size => {
    const out = Buffer.alloc(size);
    for (let i = 0; i < size; i += 1) {
      seq += 1;
      out[i] = (prefix * 31 + seq * 17) & 0xff;
    }
    return out;
  };
  const cryptoBuiltin = new Proxy(nodeCrypto, {
    get(target, prop) {
      if (prop === "randomUUID") return nextUuid;
      if (prop === "randomBytes") return nextBytes;
      const value = target[prop];
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  const webCrypto = {
    randomUUID: nextUuid,
    getRandomValues(array) {
      const bytes = nextBytes(array.byteLength);
      new Uint8Array(array.buffer, array.byteOffset, array.byteLength).set(bytes);
      return array;
    },
  };
  return { nextUuid, nextBytes, cryptoBuiltin, webCrypto };
}

export const TAGS_MARKER = ".orbit-old-stores-tags.json";
const TAGS_MARKER_OWNER = "orbit-testkit/old-stores";
const ALLOWED_TAG_ENTRIES = new Set([TAGS_MARKER, ...Object.keys(BUILD_TAGS)]);

export function isMarkedTagsDir(dir) {
  const markerPath = path.join(dir, TAGS_MARKER);
  if (!fs.existsSync(markerPath)) return false;
  try {
    const parsed = JSON.parse(fs.readFileSync(markerPath, "utf8"));
    return parsed?.owner === TAGS_MARKER_OWNER && parsed?.schema === 1;
  } catch {
    return false;
  }
}

export function listStrangerEntries(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter(entry => !ALLOWED_TAG_ENTRIES.has(entry)).sort();
}

export function markTagsDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, TAGS_MARKER), `${JSON.stringify({ owner: TAGS_MARKER_OWNER, schema: 1 })}\n`, "utf8");
}

export function assertSafeTagsDir(dir) {
  if (!fs.existsSync(dir)) return;
  if (!fs.statSync(dir).isDirectory()) {
    throw new Error(`Refusing to use non-directory tags path "${dir}".`);
  }
  const entries = fs.readdirSync(dir);
  if (entries.length === 0) return;
  if (!isMarkedTagsDir(dir)) {
    throw new Error(`Refusing to overwrite or delete existing folder "${dir}": it was not created and marked by old-stores.`);
  }
  const strangers = listStrangerEntries(dir);
  if (strangers.length > 0) {
    throw new Error(`Refusing to modify marked tags folder "${dir}": contains unrelated entries (${strangers.join(", ")}).`);
  }
}

export function removeMarkedTagsDir(dir) {
  if (!dir || !fs.existsSync(dir)) return;
  if (!isMarkedTagsDir(dir)) {
    throw new Error(`Refusing to remove unmarked folder "${dir}".`);
  }
  const strangers = listStrangerEntries(dir);
  if (strangers.length > 0) {
    throw new Error(`Refusing to remove folder "${dir}": contains unrelated entries (${strangers.join(", ")}).`);
  }
  fs.rmSync(dir, { recursive: true, force: true });
}

export function extractBuildTags(destRoot, names = Object.keys(BUILD_TAGS)) {
  assertSafeTagsDir(destRoot);
  markTagsDir(destRoot);
  const env = quietGit.gitEnvironment();
  for (const name of names) {
    const tag = BUILD_TAGS[name];
    if (!tag) throw new Error(`Unknown build name: ${name}`);
    const target = path.join(destRoot, name);
    if (fs.existsSync(target)) {
      if (!isMarkedTagsDir(destRoot) || listStrangerEntries(destRoot).length > 0) {
        throw new Error(`Refusing to replace existing folder "${target}".`);
      }
      fs.rmSync(target, { recursive: true, force: true });
    }
    fs.mkdirSync(target, { recursive: true });
    const tar = childProcess.execFileSync("git", ["archive", tag], {
      cwd: REPO_ROOT,
      env,
      maxBuffer: 128 * 1024 * 1024,
    });
    childProcess.execFileSync("tar", ["-x", "-C", target], {
      input: tar,
      env,
      maxBuffer: 128 * 1024 * 1024,
    });
  }
  return destRoot;
}

export function createBuildHost({ obsidianRoot, now, seed = 1, platform = "linux", disk = null, clock = null, appId = "orbit-build" }) {
  const hostClock = clock ?? createClock({ now, platform });
  const hostDisk = disk ?? createMemoryDisk({}, { clock: hostClock, platform, ignoresCase: platform !== "linux" });
  const ids = createDeterministicIds(seed);
  let randState = (seed * 2654435761) >>> 0;
  const detRandom = () => {
    randState = (randState + 0x6d2b79f5) >>> 0;
    let t = Math.imul(randState ^ (randState >>> 15), 1 | randState);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const detMath = Object.create(Math, { random: { value: detRandom, enumerable: false, configurable: true } });
  const host = createObsidian({
    clock: hostClock,
    disk: hostDisk,
    appId,
    builtins: { crypto: ids.cryptoBuiltin },
    globals: { crypto: ids.webCrypto, Math: detMath },
  });
  Object.defineProperty(host.dom.window, "crypto", { value: ids.webCrypto, configurable: true });
  Object.defineProperty(host.dom.window, "Math", { value: detMath, configurable: true });
  const baseSandbox = host.sandbox();
  const requireFromBuild = relativePath => baseSandbox.require(path.resolve(obsidianRoot, relativePath));
  return { host, clock: hostClock, disk: hostDisk, ids, sandbox: baseSandbox, requireFromBuild };
}

export function createStandaloneSandbox({ obsidianRoot, host, ids }) {
  const sb = loader.createSandbox(host.obsidian, {
    builtins: {
      ...host.disk.builtins(),
      crypto: ids.cryptoBuiltin,
      os: {
        homedir: () => host.disk.base,
        tmpdir: () => host.disk.base,
        platform: () => host.disk.platform,
        hostname: () => host.app.appId,
        EOL: "\n",
      },
    },
    globals: loader.mergeGlobals(host.dom.globals(), { app: host.app, crypto: ids.webCrypto }),
  });
  return {
    sandbox: sb,
    requireFromBuild: relativePath => sb.require(path.resolve(obsidianRoot, relativePath)),
  };
}

export function collectDiskFiles(disk, { excludePrefixes = [] } = {}) {
  const out = new Map();
  for (const rel of disk.paths().sort()) {
    if (excludePrefixes.some(prefix => rel === prefix || rel.startsWith(prefix))) continue;
    out.set(rel, disk.bytes(rel));
  }
  return out;
}

function isPlainRecord(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (isPlainRecord(value)) {
    return `{${Object.keys(value).sort().map(k => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

function checkSubsetEqual(raw, validated, prefix) {
  if (!isPlainRecord(raw) || !isPlainRecord(validated)) {
    throw new Error(`Plugin settings for ${prefix} did not survive build reader as an object`);
  }
  for (const [key, value] of Object.entries(raw)) {
    const field = `${prefix}.${key}`;
    if (!Object.hasOwn(validated, key)) {
      throw new Error(`Plugin setting ${field} was dropped by build reader`);
    }
    if (isPlainRecord(value)) {
      checkSubsetEqual(value, validated[key], field);
    } else if (canonicalJson(validated[key]) !== canonicalJson(value)) {
      throw new Error(`Plugin setting ${field} changed from ${canonicalJson(value)} to ${canonicalJson(validated[key])}`);
    }
  }
}

export function assertPluginSettingsSurvive(pluginId, rawValues, validated, { board = false } = {}) {
  if (!isPlainRecord(rawValues)) {
    throw new Error(`Plugin settings for ${pluginId} must be a JSON object`);
  }
  if (board) {
    for (const [key, value] of Object.entries(rawValues)) {
      const target = key === "projectRoot" ? validated?.projectRoot : validated?.tabs?.tasks?.[key];
      const hasKey = key === "projectRoot"
        ? Object.hasOwn(validated || {}, "projectRoot")
        : Object.hasOwn(validated?.tabs?.tasks || {}, key);
      if (!hasKey || canonicalJson(target) !== canonicalJson(value)) {
        throw new Error(`Plugin setting ${pluginId}.${key} did not survive build reader`);
      }
    }
    return;
  }
  checkSubsetEqual(rawValues, validated, pluginId);
}
