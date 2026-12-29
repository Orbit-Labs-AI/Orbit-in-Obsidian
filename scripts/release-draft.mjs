import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { orbitVersion } from "../Obsidian/orbit/scripts/release.ts";
import { validateOrbitRelease } from "./release-policy.mjs";
import {
  BUILD_FILES,
  CHECKSUMS_FILE,
  EDITIONS,
  INSTALLER_FILES,
  NOTICES_FILE,
  OFFLINE_INSTALLER,
  RELEASE_DESCRIPTOR_FILE,
} from "../Obsidian/installer/editions.mjs";

import { offlineInstaller, pluginArchive } from "../Obsidian/installer/package-release.mjs";

const git = (...args) => execFileSync("git", args, { encoding: "utf8", timeout: 30000 }).trim();
const ORBIT_TAG_PREFIX = EDITIONS.orbit.tagPrefix;
const ORBIT_ID = EDITIONS.orbit.plugins[0];
const DESCRIPTOR_KEYS = Object.freeze([
  "archive", "assets", "id", "minAppVersion", "name", "pluginFiles", "prerelease", "schema", "tag", "version",
]);
const FILE_RECORD_KEYS = Object.freeze(["sha256", "size"]);

export function isOrbitVersion(version) {
  if (typeof version !== "string") return false;
  try {
    orbitVersion(version);
    return true;
  } catch {
    return false;
  }
}

export function releaseVersion(tag) {
  if (typeof tag !== "string" || !tag.startsWith(ORBIT_TAG_PREFIX)) {
    throw new Error(`Expected a unified Orbit tag starting with ${ORBIT_TAG_PREFIX}`);
  }
  const version = tag.slice(ORBIT_TAG_PREFIX.length);
  if (!isOrbitVersion(version)) {
    throw new Error(`Expected a unified Orbit version tag like ${ORBIT_TAG_PREFIX}0.1.0 or ${ORBIT_TAG_PREFIX}0.1.0-dev.24`);
  }
  return version;
}

export function releaseLine(tag) {
  return releaseVersion(tag).includes("-dev.") ? "next" : "main";
}

export function verifySource(tag, read = git) {
  const branch = releaseLine(tag);
  const head = read("rev-parse", "HEAD");
  if (read("rev-parse", "--verify", `refs/tags/${tag}^{commit}`) !== head) throw new Error("Tag differs from checkout");
  const history = read("rev-list", "--first-parent", "refs/remotes/origin/" + branch);
  if (!history.split("\n").includes(head)) throw new Error(`Not on the first-parent history of ${branch}`);
  if (branch === "main" && read("show", "-s", "--format=%P", head).split(" ").length !== 2) {
    throw new Error("A stable release requires a merge commit on main");
  }
  validateOrbitRelease(read, head, tag, releaseVersion(tag));
}

const sha256Hex = data => createHash("sha256").update(data).digest("hex");

function verifyFileMap(expected, actual, label) {
  if (!expected || typeof expected !== "object" || Array.isArray(expected)) throw new Error(`Invalid ${label} in release.json`);
  const keys = Object.keys(expected).sort();
  const actualKeys = Object.keys(actual).sort();
  if (JSON.stringify(keys) !== JSON.stringify(actualKeys)) throw new Error(`Mismatched ${label} entries in release.json`);
  for (const key of keys) {
    const item = expected[key];
    if (
      !item || typeof item !== "object" || Array.isArray(item)
      || JSON.stringify(Object.keys(item).sort()) !== JSON.stringify(FILE_RECORD_KEYS)
      || item.size !== actual[key].size || item.sha256 !== actual[key].sha256
    ) {
      throw new Error(`Mismatched ${label} digest for ${key} in release.json`);
    }
  }
}

function verifyChecksums(text, digests, exact = false) {
  const sumLines = text.trimEnd().split(/\r?\n/);
  const listed = new Map();
  for (const line of sumLines) {
    const match = /^([0-9a-f]{64})  ([^\s/]+)$/.exec(line);
    if (!match || listed.has(match[2])) throw new Error(`Invalid ${CHECKSUMS_FILE} line: ${line}`);
    listed.set(match[2], match[1]);
  }
  if (exact && listed.size !== Object.keys(digests).length) throw new Error(`${CHECKSUMS_FILE} file count mismatch`);
  for (const [file, info] of Object.entries(digests)) {
    if (listed.get(file) !== info.sha256) throw new Error(`${CHECKSUMS_FILE} mismatch for ${file}`);
  }
  return listed;
}

function verifyDescriptor(descriptor, manifest, tag, version, archive, digests) {
  if (!descriptor || typeof descriptor !== "object" || Array.isArray(descriptor)) {
    throw new Error("Invalid release.json object");
  }
  if (JSON.stringify(Object.keys(descriptor).sort()) !== JSON.stringify(DESCRIPTOR_KEYS)) {
    throw new Error("Invalid release.json keys");
  }
  if (descriptor.schema !== 1) throw new Error("Invalid schema in release.json");
  if (descriptor.id !== manifest.id) throw new Error("Invalid id in release.json");
  if (descriptor.name !== manifest.name) throw new Error("Mismatched name in release.json");
  if (descriptor.version !== version) throw new Error("Invalid version in release.json");
  if (descriptor.tag !== tag) throw new Error("Invalid tag in release.json");
  if (descriptor.minAppVersion !== manifest.minAppVersion) throw new Error("Mismatched minAppVersion in release.json");
  if (descriptor.prerelease !== version.includes("-")) throw new Error("Invalid prerelease in release.json");
  if (descriptor.archive !== archive) throw new Error("Invalid archive in release.json");
  verifyFileMap(descriptor.pluginFiles, Object.fromEntries(BUILD_FILES.map(n => [n, digests[n]])), "pluginFiles");
}

export function verifyInstallSource(folder, built) {
  const sidecar = name => {
    const file = join(folder, name);
    const stat = lstatSync(file, { throwIfNoEntry: false });
    if (!stat) return null;
    if (!stat.isFile() || !stat.size) throw new Error(`Empty or linked ${name}`);
    return readFileSync(file);
  };
  const sums = sidecar(CHECKSUMS_FILE);
  const descriptor = sidecar(RELEASE_DESCRIPTOR_FILE);
  if (!sums && !descriptor) return;
  if (!sums) throw new Error(`Missing ${CHECKSUMS_FILE}`);
  const manifest = JSON.parse(built["manifest.json"]);
  const archive = `${ORBIT_ID}-${manifest.version}.zip`;
  const files = descriptor ? { ...built, [RELEASE_DESCRIPTOR_FILE]: descriptor } : built;
  const digests = Object.fromEntries(Object.entries(files).map(([name, data]) => [name, { size: data.length, sha256: sha256Hex(data) }]));
  const listed = verifyChecksums(sums.toString("utf8"), digests);
  if (!descriptor) {
    if (listed.has(RELEASE_DESCRIPTOR_FILE) || listed.has(archive)) throw new Error(`Missing ${RELEASE_DESCRIPTOR_FILE}`);
    return;
  }
  const tag = ORBIT_TAG_PREFIX + manifest.version;
  verifyDescriptor(JSON.parse(descriptor), manifest, tag, releaseVersion(tag), archive, digests);
}

export function verifyFiles(tag, folder) {
  const version = releaseVersion(tag);
  if (!lstatSync(folder).isDirectory()) throw new Error("Expected a release directory");
  const entries = readdirSync(folder).sort();
  const archive = `${ORBIT_ID}-${version}.zip`;
  const required = new Set([
    ...BUILD_FILES,
    archive,
    RELEASE_DESCRIPTOR_FILE,
    CHECKSUMS_FILE,
    ...INSTALLER_FILES,
    NOTICES_FILE,
    OFFLINE_INSTALLER,
  ]);
  for (const file of entries) {
    const stat = lstatSync(join(folder, file));
    if (!required.delete(file) || !stat.isFile() || !stat.size) {
      throw new Error(`Unexpected, empty or linked asset: ${file}`);
    }
  }
  if (required.size) throw new Error(`Missing ${[...required].join(", ")}`);
  const manifest = JSON.parse(readFileSync(join(folder, "manifest.json"), "utf8"));
  if (
    !manifest || typeof manifest !== "object" || Array.isArray(manifest)
    || manifest.id !== ORBIT_ID || manifest.version !== version
    || typeof manifest.name !== "string" || !manifest.name
    || typeof manifest.minAppVersion !== "string" || !manifest.minAppVersion
  ) {
    throw new Error("Wrong plugin, version or metadata in manifest");
  }
  const digests = Object.fromEntries(
    entries.filter(file => file !== CHECKSUMS_FILE).map(file => {
      const data = readFileSync(join(folder, file));
      return [file, { size: data.length, sha256: sha256Hex(data) }];
    }),
  );
  verifyChecksums(readFileSync(join(folder, CHECKSUMS_FILE), "utf8"), digests, true);
  const descriptor = JSON.parse(readFileSync(join(folder, RELEASE_DESCRIPTOR_FILE), "utf8"));
  verifyDescriptor(descriptor, manifest, tag, version, archive, digests);
  verifyFileMap(descriptor.assets, Object.fromEntries(Object.entries(digests).filter(([n]) => n !== RELEASE_DESCRIPTOR_FILE)), "assets");
  const built = Object.fromEntries(BUILD_FILES.map(name => [name, readFileSync(join(folder, name))]));
  const plugin = pluginArchive(ORBIT_ID, built);
  if (sha256Hex(plugin) !== digests[archive].sha256) throw new Error("Plugin archive differs from built files");
  const notices = readFileSync(join(folder, NOTICES_FILE));
  const bundle = offlineInstaller({ manifest, archive, pluginFiles: descriptor.pluginFiles }, plugin, notices);
  if (sha256Hex(bundle) !== digests[OFFLINE_INSTALLER].sha256) throw new Error("Offline installer differs from the verified release");
}

if (import.meta.main) {
  const [mode, tag, folder] = process.argv.slice(2);
  if (mode === "source" && tag && !folder) verifySource(tag);
  else if (mode === "files" && tag && folder) verifyFiles(tag, folder);
  else throw new Error("Usage: node scripts/release-draft.mjs source TAG | files TAG DIRECTORY");
}
