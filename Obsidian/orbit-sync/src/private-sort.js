"use strict";

const SYSTEM_NAMES = new Set([".ds_store", "thumbs.db", "desktop.ini", "icon\r"]);
const SYSTEM_FOLDER = "__pycache__";
const EDITOR = /^(?:~\$.*|\.~lock\..*#|.*\.(?:swp|swo|swx|tmp))$/i;
const SECRET = /^(?:\.env(?:\..+)?|.+\.(?:pem|key))$/i;
const SECRET_EXAMPLE = ".env.example";
const PRIVATE_HIDDEN = new Set([".private-originals"]);
const DEPENDENCIES = new Set([
  "node_modules", "bower_components", "jspm_packages", "vendor",
  "venv", "virtualenv",
  "target", "dist", "build", "out",
  "pods", "carthage",
]);
const ENV_MARKERS = new Set([".git", "pyvenv.cfg", "cachedir.tag", "cargo.toml"]);
const KEYNOTE_MIN_BYTES = 65536;
const CONFLICT_LIST = "conflict-files-obsidian-git.md";
const ARCHIVE = "archive";
const PRIVATE_FALLBACK = "私有";
const MOVES_LOG = "orbit-sync/private-moves.jsonl";
const RETRY_MS = 5 * 60000;
const RETRY_STEPS = [5 * 60000, 15 * 60000, 60 * 60000, 24 * 60 * 60000];

const nfc = value => String(value).normalize("NFC");
const pathKey = value => nfc(value).toLowerCase();

function kindOf(path) {
  if (String(path).endsWith("/")) return "stay";
  const parts = String(path).split("/"), name = parts.pop(), folders = parts;
  const lower = name.toLowerCase();
  if (folders.some(part => DEPENDENCIES.has(part.toLowerCase()))) return "stay";
  if (folders.some(part => part.startsWith(".") && !PRIVATE_HIDDEN.has(part))) return "stay";
  if (folders.includes(SYSTEM_FOLDER) || SYSTEM_NAMES.has(lower) || lower.endsWith(".pyc")) return "system";
  if (path === CONFLICT_LIST || EDITOR.test(name)) return "stay";
  if (SECRET.test(name) && lower !== SECRET_EXAMPLE) return "secret";
  if (name.startsWith(".") && !PRIVATE_HIDDEN.has(name)) return "stay";
  return "move";
}

function isProtectedDir(relDir) {
  const parts = String(relDir).replace(/\/+$/, "").split("/").filter(Boolean);
  return parts.some(part => DEPENDENCIES.has(part.toLowerCase()) || (part.startsWith(".") && !PRIVATE_HIDDEN.has(part)));
}

function hasEnvMarker(names) {
  return Array.isArray(names) && names.some(name => ENV_MARKERS.has(String(name).toLowerCase()));
}

function companionLocked(fileName, siblingNames) {
  const lower = String(fileName).toLowerCase();
  const dot = lower.lastIndexOf(".");
  const ext = dot > 0 ? lower.slice(dot) : "";
  for (const raw of siblingNames || []) {
    const sibling = String(raw).toLowerCase();
    if (sibling === `.~lock.${lower}#`) return true;
    if (sibling === `.${lower}.swp` || sibling === `.${lower}.swo` || sibling === `.${lower}.swx`) return true;
    if (sibling.startsWith("~$")) {
      const rest = sibling.slice(2);
      if (rest === lower) return true;
      if (ext && rest.endsWith(ext) && rest.length >= ext.length + 3 && lower.endsWith(rest)) return true;
    }
  }
  return false;
}

function isZip(bytes) { return Boolean(bytes) && bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04; }

function topLevelNames(names, privateFolder) {
  const own = pathKey(privateFolder);
  return names.filter(name => typeof name === "string" && name && !name.startsWith(".") && name.toLowerCase() !== ARCHIVE && pathKey(name) !== own);
}

async function destination(path, privateFolder, taken) {
  const rel = String(path).replace(/\/$/, ""), cut = rel.lastIndexOf("/");
  const folder = cut >= 0 ? rel.slice(0, cut) : "", name = rel.slice(cut + 1), dot = name.lastIndexOf(".");
  const [stem, suffix] = path.endsWith("/") || name.startsWith(".") || dot <= 0 ? [name, ""] : [name.slice(0, dot), name.slice(dot)];
  const base = folder ? `${privateFolder}/${folder}/` : `${privateFolder}/`;
  for (let number = 1; number < 10000; number += 1) {
    const candidate = base + (number === 1 ? name : `${stem} (${number})${suffix}`);
    if (!(await taken(candidate))) return candidate;
  }
  throw Object.assign(new Error("no free name"), { code: "ENAMES" });
}

function candidateFolders(paths) {
  const folders = new Set();
  for (const path of paths) {
    const parts = String(path).replace(/\/$/, "").split("/");
    if (!String(path).endsWith("/")) parts.pop();
    for (let depth = 1; depth <= parts.length; depth += 1) folders.add(parts.slice(0, depth).join("/"));
  }
  const depth = folder => folder.split("/").length;
  return [...folders].sort((a, b) => depth(b) - depth(a) || (a < b ? -1 : a > b ? 1 : 0));
}

function topmost(folders) {
  const chosen = new Set(folders);
  return folders.filter(folder => !chosen.has(folder.slice(0, Math.max(0, folder.lastIndexOf("/"))))).sort();
}

module.exports = { SYSTEM_NAMES, SYSTEM_FOLDER, KEYNOTE_MIN_BYTES, MOVES_LOG, PRIVATE_FALLBACK, RETRY_MS, RETRY_STEPS, nfc, pathKey, kindOf, isProtectedDir, hasEnvMarker, companionLocked, isZip, topLevelNames, destination, candidateFolders, topmost };
