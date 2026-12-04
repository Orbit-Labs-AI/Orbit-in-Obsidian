"use strict";

const PHYSICAL_TTL = 2000;
const PHYSICAL_BACKSTOP = 600000;
const PHYSICAL_MAX = 20000;
const PATH_CHECKS_REGISTRY_KEY = Symbol.for("orbit.vaultPaths.v1");
const BASE_REALPATHS_MAX = 256;
const DIR_REALPATHS_MAX = 4096;
const ARCHIVE_FOLDER_SEGMENT = /^(?:archive|archives|archived|归档)$/i;
const EXCLUDED_FOLDER_SEGMENT = /^(?:private|archive|archives|archived|私有|私人|归档)$/i;

function pathCheckRegistry() {
  const existing = globalThis[PATH_CHECKS_REGISTRY_KEY];
  if (existing && typeof existing === "object" && existing.checks?.get && existing.bases?.get && existing.dirs?.get && existing.forgotten?.has) return existing;
  const reg = { checks: new Map(), bases: new Map(), dirs: new Map(), forgotten: new Set() };
  try { Object.defineProperty(globalThis, PATH_CHECKS_REGISTRY_KEY, { value: reg, configurable: true, enumerable: false, writable: false }); }
  catch { globalThis[PATH_CHECKS_REGISTRY_KEY] = reg; }
  return reg;
}

const normalizePath = value => String(value ?? "").replace(/\\/g, "/");
const within = (target, folder) => typeof target === "string" && typeof folder === "string" && (folder === "" || target === folder || target.startsWith(`${folder}/`));

function archivedPath(p, app = null) {
  if (typeof p !== "string" || !p) return false;
  if (p.split("/").some(part => ARCHIVE_FOLDER_SEGMENT.test(part))) return true;
  try { return app?.metadataCache?.isUserIgnored?.(p) === true; } catch { return false; }
}

const excludedFolderPath = p => typeof p === "string" && p.split("/").some(part => EXCLUDED_FOLDER_SEGMENT.test(part));
const hiddenPath = p => typeof p === "string" && p.split("/").some(part => part.startsWith("."));
const protectedPath = (p, { extraProtectedPrefixes = [], excludeSpecialFolders = true } = {}) => typeof p !== "string" || hiddenPath(p) || (excludeSpecialFolders && excludedFolderPath(p)) || extraProtectedPrefixes.some(pref => within(p, pref));

function safePath(p, extension = "md", { excluded, excludeSpecialFolders = true } = {}) {
  return typeof p === "string" && p.length > 0 && p.length <= 1024 && p === p.trim()
    && (!extension || p.toLowerCase().endsWith(`.${extension}`))
    && !/[\\:*?"<>|\u0000-\u001f\u007f#]/.test(p)
    && p.split("/").every(part => part && part === part.trim() && !part.startsWith(".") && !part.endsWith(".")
      && (!excludeSpecialFolders || excluded !== undefined || !EXCLUDED_FOLDER_SEGMENT.test(part)))
    && !(typeof excluded === "function" && excluded(p));
}

const vaultRelative = p => normalizePath(p).replace(/^\/+|\/+$/g, "");

function forgetPhysicalPaths(paths) {
  const reg = pathCheckRegistry();
  const list = typeof paths === "string" ? [paths] : Array.isArray(paths) ? paths : [];
  const rels = list.map(p => (typeof p === "string" ? vaultRelative(p) : ""));
  if (rels.length && rels.every(Boolean)) { for (const r of rels) reg.forgotten.add(r); return; }
  reg.forgotten.clear(); reg.checks.clear(); reg.bases.clear(); reg.dirs.clear();
}

function coveredByForgotten(forgotten, relative) {
  if (forgotten.has(relative)) return true;
  for (let slash = relative.indexOf("/"); slash >= 0; slash = relative.indexOf("/", slash + 1)) if (forgotten.has(relative.slice(0, slash))) return true;
  return false;
}

function checkPhysicalPath(base, relative, allowHiddenRoots = []) {
  let fs, paths;
  try { fs = require("node:fs"); paths = require("node:path"); } catch { return; }
  if (!base) return;
  const now = Date.now(), reg = pathCheckRegistry();
  let root = reg.bases.get(base);
  if (root && now - root.at < PHYSICAL_TTL) root = root.root;
  else {
    if (!fs.existsSync(base)) return;
    root = fs.realpathSync(base);
    if (reg.bases.size >= BASE_REALPATHS_MAX) reg.bases.clear();
    reg.bases.set(base, { at: now, root });
  }
  const fail = () => { throw Object.assign(new Error("Source resolves outside the vault or into a protected path."), { physical: true }); };
  let candidate = paths.join(base, relative);
  if (!allowHiddenRoots.length && typeof relative === "string" && relative && !relative.includes("\\")) {
    try {
      if (!fs.lstatSync(candidate).isSymbolicLink()) {
        const slash = relative.lastIndexOf("/");
        if (slash < 0) { if (!safePath(`${relative}/probe.md`)) fail(); return; }
        const relDir = relative.slice(0, slash), leaf = relative.slice(slash + 1), dKey = `${base}\0${relDir}`;
        let d = reg.dirs.get(dKey);
        if (!d || now - d.at >= PHYSICAL_TTL) {
          const resolved = paths.relative(root, fs.realpathSync(paths.join(base, relDir)));
          const visible = resolved.split(paths.sep).join("/");
          const outside = resolved === ".." || resolved.startsWith(`..${paths.sep}`) || paths.isAbsolute(resolved) || Boolean(resolved && !safePath(`${visible}/probe.md`));
          d = { at: now, visible, outside, relDir: vaultRelative(relDir) };
          if (reg.dirs.size >= DIR_REALPATHS_MAX) reg.dirs.clear();
          reg.dirs.set(dKey, d);
        }
        if (d.outside || !safePath(`${d.visible ? `${d.visible}/${leaf}` : leaf}/probe.md`)) fail();
        return;
      }
    } catch (error) { if (error?.physical === true) throw error; if (error.code !== "ENOENT") throw error; }
  }
  while (true) {
    try { fs.lstatSync(candidate); break; }
    catch (error) {
      if (error.code !== "ENOENT") throw error;
      const parent = paths.dirname(candidate);
      if (parent === candidate) break;
      candidate = parent;
    }
  }
  const resolved = paths.relative(root, fs.realpathSync(candidate));
  let visible = resolved.split(paths.sep).join("/");
  for (const prefix of allowHiddenRoots) if (within(visible, prefix)) { visible = `Hidden${visible.slice(prefix.length)}`; break; }
  if (resolved === ".." || resolved.startsWith(`..${paths.sep}`) || paths.isAbsolute(resolved) || (resolved && !safePath(`${visible}/probe.md`))) fail();
}

function assertPhysicalPath(base, relative, { allowHiddenRoots = [] } = {}) {
  const reg = pathCheckRegistry();
  if (reg.forgotten.size) {
    for (const [k, e] of reg.checks) if (coveredByForgotten(reg.forgotten, e.relative)) reg.checks.delete(k);
    for (const [k, e] of reg.dirs) if (coveredByForgotten(reg.forgotten, e.relDir)) reg.dirs.delete(k);
    reg.forgotten.clear();
  }
  const key = `${base}\0${relative}\0${allowHiddenRoots.join("\0")}`, now = Date.now(), cached = reg.checks.get(key);
  if (cached && now - cached.at < (hiddenPath(relative) ? PHYSICAL_TTL : PHYSICAL_BACKSTOP)) {
    if (cached.outside) throw new Error("Source resolves outside the vault or into a protected path.");
    return;
  }
  let outside = false;
  try { checkPhysicalPath(base, relative, allowHiddenRoots); }
  catch (error) { if (error?.physical !== true) throw error; outside = true; }
  if (reg.checks.size >= PHYSICAL_MAX) reg.checks.clear();
  reg.checks.set(key, { at: now, outside, relative: vaultRelative(relative) });
  if (outside) throw new Error("Source resolves outside the vault or into a protected path.");
}

const safeNotePath = (p, excludedPattern = EXCLUDED_FOLDER_SEGMENT) => safePath(p, "md") && p.length > 3 && p.split("/").every(part => !excludedPattern.test(part));
const parentFolders = p => { const parts = String(p || "").split("/").slice(0, -1); return parts.map((_, i) => parts.slice(0, i + 1).join("/")); };

module.exports = {
  ARCHIVE_FOLDER_SEGMENT, EXCLUDED_FOLDER_SEGMENT, PATH_CHECKS_REGISTRY_KEY, BASE_REALPATHS_MAX, DIR_REALPATHS_MAX,
  normalizePath, within, archivedPath, excludedFolderPath, hiddenPath, protectedPath, safePath, safeNotePath,
  forgetPhysicalPaths, assertPhysicalPath, parentFolders,
};
