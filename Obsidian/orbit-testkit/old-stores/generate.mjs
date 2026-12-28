import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  ACCIDENT_STORES,
  AGED_STORES,
  BLOBS_DIR,
  EXPECTED_DIR,
  MIXED_STORES,
  OLD_STORES_ROOT,
  OVERLAY_STORES,
  PERSONAL_STORES,
  STORES_DIR,
  TEAM_STORES,
  serializeStoreBundle,
} from "./index.mjs";
import { buildAccidentStore } from "./lib/build-accidents.mjs";
import { buildAgedTeamStore, buildPersonalDeviceOverlayStore, buildTeamDeviceOverlayStore } from "./lib/build-extras.mjs";
import { buildPersonalStore } from "./lib/build-personal.mjs";
import { buildTeamStore } from "./lib/build-team.mjs";
import { assertSafeTagsDir, extractBuildTags, markTagsDir, removeMarkedTagsDir } from "./lib/env.mjs";

export const ALL_STORE_NAMES = Object.freeze([
  ...TEAM_STORES,
  ...MIXED_STORES,
  ...AGED_STORES,
  ...OVERLAY_STORES,
  ...PERSONAL_STORES,
  ...ACCIDENT_STORES,
]);

const TEAM_SET = new Set(TEAM_STORES);
const PERSONAL_SET = new Set(PERSONAL_STORES);
const ACCIDENT_SET = new Set(ACCIDENT_STORES);

export function requiredTagsFor(names) {
  const tags = new Set();
  for (const name of names) {
    if (TEAM_SET.has(name) || PERSONAL_SET.has(name)) {
      tags.add(name);
    } else if (name === "team-mixed-dev20-dev23") {
      tags.add("team-dev20");
      tags.add("team-dev23");
    } else if (name === "team-dev23-aged" || name === "team-dev23-device-overlay" || ACCIDENT_SET.has(name)) {
      tags.add("team-dev23");
    } else if (name === "personal-0.0.12-device-overlay") {
      tags.add("personal-0.0.12");
    } else {
      throw new Error(`Unknown store name: ${name}`);
    }
  }
  return [...tags].sort();
}

export async function buildStoreByName(name, tagsDir) {
  if (TEAM_SET.has(name)) {
    return buildTeamStore({ name, obsidianRoot: path.join(tagsDir, name, "Obsidian") });
  }
  if (name === "team-mixed-dev20-dev23") {
    return buildTeamStore({
      name,
      obsidianRoot: path.join(tagsDir, "team-dev23", "Obsidian"),
      peerObsidianRoot: path.join(tagsDir, "team-dev20", "Obsidian"),
    });
  }
  if (name === "team-dev23-aged") {
    return buildAgedTeamStore({ obsidianRoot: path.join(tagsDir, "team-dev23", "Obsidian") });
  }
  if (name === "team-dev23-device-overlay") {
    return buildTeamDeviceOverlayStore({ obsidianRoot: path.join(tagsDir, "team-dev23", "Obsidian") });
  }
  if (name === "personal-0.0.12-device-overlay") {
    return buildPersonalDeviceOverlayStore({ obsidianRoot: path.join(tagsDir, "personal-0.0.12", "Obsidian") });
  }
  if (PERSONAL_SET.has(name)) {
    return buildPersonalStore({ name, obsidianRoot: path.join(tagsDir, name, "Obsidian") });
  }
  if (ACCIDENT_SET.has(name)) {
    return buildAccidentStore({ name, obsidianRoot: path.join(tagsDir, "team-dev23", "Obsidian") });
  }
  throw new Error(`Unknown store name: ${name}`);
}

export async function generateStores({
  names = ALL_STORE_NAMES,
  tagsDir = null,
  keepTags = false,
  skipExtract = false,
  check = false,
  onStore = null,
} = {}) {
  let workTagsDir = null;
  let cleanupTagsDir = null;
  if (skipExtract) {
    if (!tagsDir) throw new Error("--skip-extract requires --tags-dir");
    workTagsDir = path.resolve(tagsDir);
  } else if (!tagsDir) {
    workTagsDir = fs.mkdtempSync(path.join(os.tmpdir(), "orbit-old-stores-tags-"));
    markTagsDir(workTagsDir);
    if (!keepTags) cleanupTagsDir = workTagsDir;
  } else {
    const resolved = path.resolve(tagsDir);
    const existed = fs.existsSync(resolved);
    if (existed) {
      assertSafeTagsDir(resolved);
      if (keepTags) {
        workTagsDir = resolved;
      } else {
        workTagsDir = fs.mkdtempSync(path.join(resolved, ".orbit-old-stores-tags-"));
        markTagsDir(workTagsDir);
        cleanupTagsDir = workTagsDir;
      }
    } else {
      fs.mkdirSync(resolved, { recursive: true });
      markTagsDir(resolved);
      workTagsDir = resolved;
      if (!keepTags) cleanupTagsDir = resolved;
    }
  }
  const checkBlobRoot = check ? fs.mkdtempSync(path.join(os.tmpdir(), "orbit-old-stores-check-")) : null;
  const checkBlobDir = checkBlobRoot ? path.join(checkBlobRoot, "blobs") : null;
  const results = [];
  const mismatches = [];

  try {
    if (!skipExtract) {
      extractBuildTags(workTagsDir, requiredTagsFor(names));
    }
    if (!check) {
      fs.mkdirSync(STORES_DIR, { recursive: true });
      fs.mkdirSync(EXPECTED_DIR, { recursive: true });
      fs.mkdirSync(BLOBS_DIR, { recursive: true });
    }

    for (const name of names) {
      const { bundle, expected } = await buildStoreByName(name, workTagsDir);
      const serialized = serializeStoreBundle(bundle, { blobDir: check ? checkBlobDir : BLOBS_DIR });
      const expectedText = `${JSON.stringify(expected, null, 2)}\n`;
      const storeFile = path.join(STORES_DIR, `${name}.store`);
      const expectedFile = path.join(EXPECTED_DIR, `${name}.json`);

      if (check) {
        if (!fs.existsSync(storeFile) || fs.readFileSync(storeFile, "utf8") !== serialized.text) {
          mismatches.push(`stores/${name}.store`);
        }
        if (!fs.existsSync(expectedFile) || fs.readFileSync(expectedFile, "utf8") !== expectedText) {
          mismatches.push(`expected/${name}.json`);
        }
        for (const [rel, buffer] of serialized.blobs) {
          const committedBlob = path.join(OLD_STORES_ROOT, rel);
          if (!fs.existsSync(committedBlob) || Buffer.compare(fs.readFileSync(committedBlob), buffer) !== 0) {
            mismatches.push(rel);
          }
        }
      } else {
        fs.writeFileSync(storeFile, serialized.text, "utf8");
        fs.writeFileSync(expectedFile, expectedText, "utf8");
      }

      const entry = {
        name,
        files: bundle.files.size,
        bytes: Buffer.byteLength(serialized.text, "utf8"),
        sha256: serialized.sha256,
      };
      results.push(entry);
      if (onStore) onStore(entry);
    }
    return { results, mismatches: [...new Set(mismatches)].sort() };
  } finally {
    if (checkBlobRoot) fs.rmSync(checkBlobRoot, { recursive: true, force: true });
    if (cleanupTagsDir) removeMarkedTagsDir(cleanupTagsDir);
  }
}

function parseArgs(argv) {
  const options = {
    names: [...ALL_STORE_NAMES],
    tagsDir: null,
    keepTags: false,
    skipExtract: false,
    check: false,
    quiet: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--check") {
      options.check = true;
    } else if (arg === "--keep-tags") {
      options.keepTags = true;
    } else if (arg === "--skip-extract") {
      options.skipExtract = true;
    } else if (arg === "--quiet") {
      options.quiet = true;
    } else if (arg === "--tags-dir") {
      const value = argv[i + 1];
      if (!value) throw new Error("--tags-dir requires a path");
      options.tagsDir = value;
      i += 1;
    } else if (arg === "--only") {
      const value = argv[i + 1];
      if (!value) throw new Error("--only requires a comma-separated list of store names");
      options.names = value.split(",").map(s => s.trim()).filter(Boolean);
      i += 1;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return options;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const options = parseArgs(process.argv.slice(2));
  const { results, mismatches } = await generateStores({
    ...options,
    onStore: entry => {
      if (!options.quiet) {
        console.log(`${entry.name}  files=${entry.files}  bytes=${entry.bytes}  sha256=${entry.sha256.slice(0, 16)}`);
      }
    },
  });
  if (options.check && mismatches.length) {
    console.error(`Mismatch in ${mismatches.length} file(s):\n${mismatches.join("\n")}`);
    process.exitCode = 1;
  } else if (!options.quiet) {
    console.log(`${options.check ? "Verified" : "Generated"} ${results.length} store(s).`);
  }
}
