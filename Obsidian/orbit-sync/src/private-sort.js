"use strict";

const SYSTEM_NAMES = new Set([".ds_store", "thumbs.db", "desktop.ini", "icon\r"]), SYSTEM_FOLDER = "__pycache__";
const EDITOR = /^(?:~\$.*|\.~lock\..*#|.*\.(?:swp|swo|swx|tmp))$/i, SECRET = /^(?:\.env(?:\..+)?|.+\.(?:pem|key))$/i;
const PRIVATE_HIDDEN = new Set([".private-originals"]);
const DEPENDENCIES = new Set(["node_modules", "bower_components", "jspm_packages", "vendor", "venv", "virtualenv", "target", "dist", "build", "out", "pods", "carthage"]);
const ENV_MARKERS = new Set([".git", "pyvenv.cfg", "cachedir.tag", "cargo.toml"]);
const KEYNOTE_MIN_BYTES = 65536, MOVES_LOG = "orbit-sync/private-moves.jsonl", PRIVATE_FALLBACK = "私有";
const RETRY_MS = 5 * 60000, RETRY_STEPS = [5 * 60000, 15 * 60000, 60 * 60000, 24 * 60 * 60000];
const nfc = v => String(v).normalize("NFC"), pathKey = v => nfc(v).toLowerCase();
const blockedPart = p => DEPENDENCIES.has(p.toLowerCase()) || (p.startsWith(".") && !PRIVATE_HIDDEN.has(p));

function kindOf(path) {
  if (String(path).endsWith("/")) return "stay";
  const parts = String(path).split("/"), name = parts.pop(), lower = name.toLowerCase();
  if (parts.some(blockedPart)) return "stay";
  if (parts.includes(SYSTEM_FOLDER) || SYSTEM_NAMES.has(lower) || lower.endsWith(".pyc")) return "system";
  if (path === "conflict-files-obsidian-git.md" || EDITOR.test(name)) return "stay";
  if (SECRET.test(name) && lower !== ".env.example") return "secret";
  return name.startsWith(".") && !PRIVATE_HIDDEN.has(name) ? "stay" : "move";
}

const isProtectedDir = dir => String(dir).replace(/\/+$/, "").split("/").filter(Boolean).some(blockedPart);
const hasEnvMarker = names => Array.isArray(names) && names.some(n => ENV_MARKERS.has(String(n).toLowerCase()));

function companionLocked(fileName, siblingNames) {
  const lower = String(fileName).toLowerCase(), dot = lower.lastIndexOf("."), ext = dot > 0 ? lower.slice(dot) : "";
  for (const raw of siblingNames || []) {
    const s = String(raw).toLowerCase();
    if (s === `.~lock.${lower}#` || s === `.${lower}.swp` || s === `.${lower}.swo` || s === `.${lower}.swx`) return true;
    if (s.startsWith("~$")) {
      const rest = s.slice(2);
      if (rest === lower || (ext && rest.endsWith(ext) && rest.length >= ext.length + 3 && lower.endsWith(rest))) return true;
    }
  }
  return false;
}

const isZip = b => Boolean(b) && b.length >= 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04;
const topLevelNames = (names, pf) => { const own = pathKey(pf); return names.filter(n => typeof n === "string" && n && !n.startsWith(".") && n.toLowerCase() !== "archive" && pathKey(n) !== own); };

async function destination(path, pf, taken) {
  const rel = String(path).replace(/\/$/, ""), cut = rel.lastIndexOf("/");
  const folder = cut >= 0 ? rel.slice(0, cut) : "", name = rel.slice(cut + 1), dot = name.lastIndexOf(".");
  const [stem, suffix] = path.endsWith("/") || name.startsWith(".") || dot <= 0 ? [name, ""] : [name.slice(0, dot), name.slice(dot)];
  const base = folder ? `${pf}/${folder}/` : `${pf}/`;
  for (let n = 1; n < 10000; n++) { const c = base + (n === 1 ? name : `${stem} (${n})${suffix}`); if (!(await taken(c))) return c; }
  throw Object.assign(new Error("no free name"), { code: "ENAMES" });
}

function candidateFolders(paths) {
  const folders = new Set();
  for (const p of paths) {
    const parts = String(p).replace(/\/$/, "").split("/");
    if (!String(p).endsWith("/")) parts.pop();
    for (let d = 1; d <= parts.length; d++) folders.add(parts.slice(0, d).join("/"));
  }
  const depth = f => f.split("/").length;
  return [...folders].sort((a, b) => depth(b) - depth(a) || (a < b ? -1 : a > b ? 1 : 0));
}

const topmost = folders => { const s = new Set(folders); return folders.filter(f => !s.has(f.slice(0, Math.max(0, f.lastIndexOf("/"))))).sort(); };
module.exports = { SYSTEM_NAMES, SYSTEM_FOLDER, KEYNOTE_MIN_BYTES, MOVES_LOG, PRIVATE_FALLBACK, RETRY_MS, RETRY_STEPS, nfc, pathKey, kindOf, isProtectedDir, hasEnvMarker, companionLocked, isZip, topLevelNames, destination, candidateFolders, topmost };
