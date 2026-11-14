"use strict";

// Ignored files into the vault's private folder (Orbit Collab 0.1.0, TeamHub Feature 10). Git moves only the files that it
// tracks: when the team moves or renames a folder, a file that a device ignores stays at its old path and keeps the old
// folder on that device, also at the top level (a Finder .DS_Store alone is enough). protection.json names the vault's
// private top-level folder (`privateFolder`; TeamHub: 私有), which Git ignores as a whole and no Orbit plugin scans. The
// engine (engine.js sortPrivate) moves a member's ignored files there under their old paths and removes the folders that
// only system files kept.
//
// The rules mirror TeamHub's `python3 Tools/teamhub.py private` (Tools/teamhub/commands/private.py); change both together.
// Pure rules here: no Obsidian imports, no Git, no file system.

// System files: deleted only together with a folder that holds nothing else (compared in lower case).
const SYSTEM_NAMES = new Set([".ds_store", "thumbs.db", "desktop.ini", "icon\r"]);
const SYSTEM_FOLDER = "__pycache__";
// Editor swap and temp files and Office/LibreOffice lock files stay where they are.
const EDITOR = /^(?:~\$.*|\.~lock\..*#|.*\.(?:swp|swo|swx|tmp))$/i;
// Credentials are reported, never moved: they do not belong in the vault at all.
const SECRET = /^(?:\.env(?:\..+)?|.+\.(?:pem|key))$/i;
const SECRET_EXAMPLE = ".env.example";
// Hidden folders that hold a member's private originals move like other files; every other hidden folder is tool state.
const PRIVATE_HIDDEN = new Set([".private-originals"]);
// Dependency, build and virtualenv trees stay intact: moving files out of them breaks the tools that created them.
const DEPENDENCIES = new Set([
  "node_modules", "bower_components", "jspm_packages", "vendor",
  "venv", "virtualenv",
  "target", "dist", "build", "out",
  "pods", "carthage",
]);
// Files in a directory root that mark it as a virtualenv, cache dir, nested Git checkout or Rust workspace.
const ENV_MARKERS = new Set([".git", "pyvenv.cfg", "cachedir.tag", "cargo.toml"]);
// A *.key file at least this large is a Keynote document; a smaller one is read to tell a key from a document, so an
// evicted cloud copy of a large file is never downloaded for the check.
const KEYNOTE_MIN_BYTES = 65536;
// Obsidian Git's list of conflicted files, at the vault root.
const CONFLICT_LIST = "conflict-files-obsidian-git.md";
const ARCHIVE = "archive";
// TeamHub's private folder. The engine never commits a path inside a top-level folder of this name, or of the name that
// protection.json gives, whatever the ignore rules say: one broken .gitignore line must not publish every member's
// private files.
const PRIVATE_FALLBACK = "私有";
// The local record of every move and removal, inside the Git folder, so it never syncs.
const MOVES_LOG = "orbit-sync/private-moves.jsonl";
// Files open in a tab wait this long before the next try; runs that failed wait longer each time (RETRY_STEPS), so a
// file that can never move (locked, read-only, on another volume) costs one run a day, not one every few minutes.
const RETRY_MS = 5 * 60000;
const RETRY_STEPS = [5 * 60000, 15 * 60000, 60 * 60000, 24 * 60 * 60000];

const nfc = value => String(value).normalize("NFC");
// The key that identifies a path on any disk: NFC (macOS may keep NFD names) and lower case (macOS and Windows ignore it).
const pathKey = value => nfc(value).toLowerCase();

// move, secret, system or stay for an ignored path. A trailing / marks a folder that Git lists as a whole: a nested
// repository or a linked worktree, which stays (moving it would break its Git data and the tools that use it).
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

// The first bytes of a *.key file that make it a Keynote document (a ZIP archive), not a private key.
function isZip(bytes) { return Boolean(bytes) && bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04; }

// The top-level entries that Git is asked about: not hidden, not Archive (any case), not the private folder itself.
function topLevelNames(names, privateFolder) {
  const own = pathKey(privateFolder);
  return names.filter(name => typeof name === "string" && name && !name.startsWith(".") && name.toLowerCase() !== ARCHIVE && pathKey(name) !== own);
}

// <privateFolder>/<path>, or "<stem> (n)<suffix>" beside it for n = 2, 3, …; `taken(candidate)` (may be async) says
// whether a path is in use on disk or already planned.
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

// Every folder that holds an ignored path (each ancestor, the top level included), deepest first.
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

// The folders of `folders` whose parent is not among them, in name order.
function topmost(folders) {
  const chosen = new Set(folders);
  return folders.filter(folder => !chosen.has(folder.slice(0, Math.max(0, folder.lastIndexOf("/"))))).sort();
}

module.exports = { SYSTEM_NAMES, SYSTEM_FOLDER, KEYNOTE_MIN_BYTES, MOVES_LOG, PRIVATE_FALLBACK, RETRY_MS, RETRY_STEPS, nfc, pathKey, kindOf, isProtectedDir, hasEnvMarker, companionLocked, isZip, topLevelNames, destination, candidateFolders, topmost };
