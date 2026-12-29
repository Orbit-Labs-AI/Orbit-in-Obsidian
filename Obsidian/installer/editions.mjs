import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { PLUGIN_IDS, PLUGIN_FOLDERS } from "../orbit-collab-core/plugins.mjs";

const dir = path.dirname(fileURLToPath(import.meta.url));
const suite = JSON.parse(readFileSync(path.join(dir, "../orbit-collab-core/suite.json"), "utf8"));
const unifiedPath = path.join(dir, "../orbit/manifest.json");
const unified = existsSync(unifiedPath)
  ? JSON.parse(readFileSync(unifiedPath, "utf8"))
  : { id: "orbit", name: "Orbit in Obsidian", version: "" };
const PERSONAL_CORE = Object.freeze(["orbit-personal", "orbit-board", "orbit-notify", "orbit-split-explorer", "orbit-diagrams", "orbit-pdf"]);
const PERSONAL_OPTIONAL = Object.freeze(["orbit-projects", "orbit-tweet-card"]);
const PERSONAL_PLUGINS = Object.freeze([...PERSONAL_CORE, ...PERSONAL_OPTIONAL]);
const LEGACY_PLUGINS = Object.freeze([...new Set([...PLUGIN_IDS, ...PERSONAL_PLUGINS, "orbit-collab"])]);
const REPO = "Orbit-Labs-AI/Orbit-in-Obsidian";

export const EDITIONS = Object.freeze({
  orbit: Object.freeze({
    repository: REPO,
    product: unified.name,
    tagPrefix: "orbit-v",
    plugins: Object.freeze([unified.id]),
    folders: Object.freeze({ [unified.id]: "orbit/dist" }),
    version: unified.version,
    refuses: LEGACY_PLUGINS,
    refusesEnabled: LEGACY_PLUGINS,
    refusesEnabledPrefixes: Object.freeze(["orbit-collab-"]),
    other: "",
  }),
  team: Object.freeze({
    repository: REPO,
    product: suite.name,
    tagPrefix: "orbit-collab-v",
    plugins: PLUGIN_IDS,
    folders: PLUGIN_FOLDERS,
    version: suite.version,
    refuses: Object.freeze(["orbit-personal", "orbit-pdf"]),
    refusesEnabled: Object.freeze([unified.id]),
    other: "personal",
  }),
  personal: Object.freeze({
    repository: REPO,
    product: "Orbit in Obsidian Personal",
    tagPrefix: "orbit-personal-v",
    corePlugins: PERSONAL_CORE,
    defaultPlugins: PERSONAL_CORE,
    optionalPlugins: PERSONAL_OPTIONAL,
    plugins: PERSONAL_PLUGINS,
    folders: Object.freeze(Object.fromEntries(PERSONAL_PLUGINS.map(id => [id, `orbit-personal/dist/${id}`]))),
    version: "",
    refuses: Object.freeze(["orbit-identity", "orbit-sync", "orbit-decisions", "orbit-comments"]),
    refusesEnabled: Object.freeze([unified.id]),
    other: "team",
  }),
});

export function enabledConflict(editionName, enabledIds) {
  const edition = EDITIONS[editionName];
  if (!edition) return null;
  const blocked = edition.refusesEnabled ?? [];
  const prefixes = edition.refusesEnabledPrefixes ?? [];
  return enabledIds.find(id => blocked.includes(id) || prefixes.some(prefix => id.startsWith(prefix))) ?? null;
}

export const DEFAULT_EDITION = "orbit";
export const CHECKSUMS_FILE = "SHA256SUMS";
export const RELEASE_DESCRIPTOR_FILE = "release.json";
export const BUILD_FILES = Object.freeze(["main.js", "manifest.json", "styles.css"]);
export const INSTALLER_FILES = Object.freeze(["install.sh", "install.ps1", "Install-Orbit.command", "Install-Orbit.cmd"]);
export const OFFLINE_INSTALLER = "orbit-installer.zip";
export const NOTICES_FILE = "THIRD_PARTY_NOTICES.txt";
export const LEGACY_INSTALLER_BUNDLES = Object.freeze({
  "orbit-installer-macos-linux.zip": Object.freeze(["Install-Orbit.command", "install.sh"]),
  "orbit-installer-windows.zip": Object.freeze(["Install-Orbit.cmd", "install.ps1"]),
});
export const EXECUTABLE_FILES = Object.freeze(["install.sh", "Install-Orbit.command"]);
export const CRLF_FILES = Object.freeze(["Install-Orbit.cmd", "install.ps1"]);
