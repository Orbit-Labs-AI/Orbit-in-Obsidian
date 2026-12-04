import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { PLUGIN_IDS, PLUGIN_FOLDERS } from "../orbit-collab-core/plugins.mjs";

const installerDir = path.dirname(fileURLToPath(import.meta.url));
const suite = JSON.parse(readFileSync(path.join(installerDir, "../orbit-collab-core/suite.json"), "utf8"));
const PERSONAL_PLUGINS = Object.freeze(["orbit-personal", "orbit-board", "orbit-notify", "orbit-split-explorer", "orbit-pdf"]);

export const EDITIONS = Object.freeze({
  team: Object.freeze({
    repository: "Orbit-Labs-AI/Orbit-in-Obsidian",
    product: suite.name,
    tagPrefix: "orbit-collab-v",
    plugins: PLUGIN_IDS,
    folders: PLUGIN_FOLDERS,
    version: suite.version,
    refuses: Object.freeze(["orbit-personal", "orbit-pdf"]),
    other: "personal",
  }),
  personal: Object.freeze({
    repository: "Orbit-Labs-AI/Orbit-in-Obsidian",
    product: "Orbit in Obsidian Personal",
    tagPrefix: "orbit-personal-v",
    plugins: PERSONAL_PLUGINS,
    folders: Object.freeze(Object.fromEntries(PERSONAL_PLUGINS.map(id => [id, `orbit-personal/dist/${id}`]))),
    version: "",
    refuses: Object.freeze(["orbit-identity", "orbit-sync", "orbit-decisions", "orbit-comments", "orbit-projects"]),
    other: "team",
  }),
});

export const DEFAULT_EDITION = "team";
export const CHECKSUMS_FILE = "SHA256SUMS";
export const BUILD_FILES = Object.freeze(["main.js", "manifest.json", "styles.css"]);
export const INSTALLER_FILES = Object.freeze(["install.sh", "install.ps1", "Install-Orbit.command", "Install-Orbit.cmd"]);
export const INSTALLER_BUNDLES = Object.freeze({
  "orbit-installer-macos-linux.zip": Object.freeze(["Install-Orbit.command", "install.sh"]),
  "orbit-installer-windows.zip": Object.freeze(["Install-Orbit.cmd", "install.ps1"]),
});
export const EXECUTABLE_FILES = Object.freeze(["install.sh", "Install-Orbit.command"]);
export const CRLF_FILES = Object.freeze(["Install-Orbit.cmd"]);
