import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { createClock } from "../clock.mjs";
import { createMemoryDisk } from "../disk.mjs";
import { createObsidian } from "../obsidian.mjs";
import { parseStoreBundle, serializeStoreBundle, unpackParsedStore, unpackParsedStoreToDisk, manifestHash } from "./lib/bundle.mjs";

export const OLD_STORES_ROOT = path.dirname(fileURLToPath(import.meta.url));
export const STORES_DIR = path.join(OLD_STORES_ROOT, "stores");
export const EXPECTED_DIR = path.join(OLD_STORES_ROOT, "expected");
export const BLOBS_DIR = path.join(OLD_STORES_ROOT, "blobs");

export const FIXTURE_CLOCK = "2026-09-15T12:00:00.000Z";

export const TEAM_STORES = Object.freeze(["team-dev20", "team-dev21", "team-dev22", "team-dev23"]);
export const PERSONAL_STORES = Object.freeze(["personal-0.0.11", "personal-0.0.12"]);
export const MIXED_STORES = Object.freeze(["team-mixed-dev20-dev23"]);
export const AGED_STORES = Object.freeze(["team-dev23-aged"]);
export const OVERLAY_STORES = Object.freeze(["team-dev23-device-overlay", "personal-0.0.12-device-overlay"]);
export const ACCIDENT_STORES = Object.freeze([
  "accident-cut-file",
  "accident-empty-file",
  "accident-git-conflict-markers",
  "accident-cloud-conflict-copies",
  "accident-case-unicode-names",
  "accident-unknown-version",
  "accident-concurrent-same-field",
  "accident-clocks-year-apart",
  "accident-pack-beside-events",
  "accident-pack-without-index",
  "accident-pack-deletions-first",
  "accident-pack-deletions-first-stage2",
  "accident-notice-missing-address",
  "accident-notice-missing-address-stage2",
  "accident-zeroed-file",
  "accident-mangled-task-page",
]);

export function listAvailableStores() {
  if (!fs.existsSync(STORES_DIR)) return [];
  return fs.readdirSync(STORES_DIR)
    .filter(name => name.endsWith(".store"))
    .map(name => name.slice(0, -".store".length))
    .sort();
}

export function readStore(name) {
  const file = path.join(STORES_DIR, `${name}.store`);
  return parseStoreBundle(fs.readFileSync(file, "utf8"), OLD_STORES_ROOT);
}

export function readExpected(name) {
  const file = path.join(EXPECTED_DIR, `${name}.json`);
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

export function unpackStore(name, targetDir, options = {}) {
  return unpackParsedStore(readStore(name), targetDir, options);
}

export function unpackStoreToDisk(name, disk, options = {}) {
  return unpackParsedStoreToDisk(readStore(name), disk, options);
}

export async function openUnpackedObsidian(name, { now = null, platform = "linux", appId = "orbit-old-store", ...options } = {}) {
  const bundle = readStore(name);
  const resolvedNow = now ?? bundle.meta?.referenceClock ?? FIXTURE_CLOCK;
  const clock = options.clock ?? createClock({ now: resolvedNow, platform });
  const disk = options.disk ?? createMemoryDisk({}, { clock, platform, ignoresCase: platform !== "linux" });
  unpackParsedStoreToDisk(bundle, disk);
  const host = createObsidian({ clock, disk, appId, ...options });
  for (const [key, value] of Object.entries(bundle.localStorage)) {
    host.app.saveLocalStorage(key, value);
  }
  const secrets = new Map(Object.entries(bundle.secretStorage));
  host.app.secretStorage = {
    getSecret: id => secrets.get(id) ?? null,
    setSecret: (id, value) => { secrets.set(id, String(value)); },
    listSecrets: () => [...secrets.keys()].sort(),
  };
  await host.start();
  await host.metadataCache.flush();
  return { host, bundle };
}

export { parseStoreBundle, serializeStoreBundle, unpackParsedStore, unpackParsedStoreToDisk, manifestHash };
