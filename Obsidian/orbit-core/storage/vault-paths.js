"use strict";

const PHYSICAL_TTL = 2000;
const PHYSICAL_BACKSTOP = 600000;
const PHYSICAL_MAX = 20000;
const PATH_CHECKS_REGISTRY_KEY = Symbol.for("orbit.vaultPaths.v1");
const BASE_REALPATHS_MAX = 256;
const DIR_REALPATHS_MAX = 4096;

function isPathCheckRegistry(value) {
  return Boolean(value) && typeof value === "object"
    && [value.checks, value.bases, value.dirs].every(map => map && typeof map.get === "function" && typeof map.delete === "function")
    && Boolean(value.forgotten) && typeof value.forgotten.has === "function" && typeof value.forgotten.add === "function";
}

function pathCheckRegistry() {
  const existing = globalThis[PATH_CHECKS_REGISTRY_KEY];
  if (isPathCheckRegistry(existing)) return existing;
  const registry = { checks: new Map(), bases: new Map(), dirs: new Map(), forgotten: new Set() };
  try {
    Object.defineProperty(globalThis, PATH_CHECKS_REGISTRY_KEY, { value: registry, configurable: true, enumerable: false, writable: false });
  } catch {
    globalThis[PATH_CHECKS_REGISTRY_KEY] = registry;
  }
  return registry;
}

function normalizePath(value) {
  return String(value ?? "").replace(/\\/g, "/");
}

function within(target, folder) {
  if (typeof target !== "string" || typeof folder !== "string") return false;
  if (folder === "") return true;
  return target === folder || target.startsWith(`${folder}/`);
}

const ARCHIVE_FOLDER_SEGMENT = /^(?:archive|archives|archived|归档)$/i;
const EXCLUDED_FOLDER_SEGMENT = /^(?:private|archive|archives|archived|私有|私人|归档)$/i;

function archivedPath(path, app = null) {
  if (typeof path !== "string" || !path) return false;
  if (path.split("/").some(part => ARCHIVE_FOLDER_SEGMENT.test(part))) return true;
  try { return app?.metadataCache?.isUserIgnored?.(path) === true; } catch { return false; }
}

function excludedFolderPath(path) {
  return typeof path === "string" && path.split("/").some(part => EXCLUDED_FOLDER_SEGMENT.test(part));
}

function hiddenPath(path) {
  return typeof path === "string" && path.split("/").some(part => part.startsWith("."));
}

function protectedPath(path, { extraProtectedPrefixes = [] } = {}) {
  if (typeof path !== "string" || hiddenPath(path)) return true;
  if (path.split("/").some(part => EXCLUDED_FOLDER_SEGMENT.test(part))) return true;
  return extraProtectedPrefixes.some(prefix => within(path, prefix));
}

function safePath(path, extension = "md", { excluded } = {}) {
  return typeof path === "string" && path.length > 0 && path.length <= 1024 && path === path.trim()
    && (!extension || path.toLowerCase().endsWith(`.${extension}`))
    && !/[\\:*?"<>|\u0000-\u001f\u007f#]/.test(path)
    && path.split("/").every(part => part && part === part.trim() && !part.startsWith(".") && !part.endsWith(".")
      && (excluded !== undefined || !EXCLUDED_FOLDER_SEGMENT.test(part)))
    && !(typeof excluded === "function" && excluded(path));
}

function vaultRelative(path) {
  return normalizePath(path).replace(/^\/+|\/+$/g, "");
}

function namedRelatives(paths) {
  const list = typeof paths === "string" ? [paths] : Array.isArray(paths) ? paths : [];
  const relatives = list.map(path => (typeof path === "string" ? vaultRelative(path) : ""));
  return relatives.length && relatives.every(Boolean) ? relatives : null;
}

function forgetPhysicalPaths(paths) {
  const registry = pathCheckRegistry();
  const relatives = namedRelatives(paths);
  if (relatives) {
    for (const relative of relatives) registry.forgotten.add(relative);
    return;
  }
  registry.forgotten.clear();
  registry.checks.clear();
  registry.bases.clear();
  registry.dirs.clear();
}

function coveredByForgotten(forgotten, relative) {
  if (forgotten.has(relative)) return true;
  for (let slash = relative.indexOf("/"); slash >= 0; slash = relative.indexOf("/", slash + 1)) {
    if (forgotten.has(relative.slice(0, slash))) return true;
  }
  return false;
}

function applyForgotten(registry) {
  const { forgotten } = registry;
  if (!forgotten.size) return;
  for (const [key, entry] of registry.checks) {
    if (coveredByForgotten(forgotten, entry.relative)) registry.checks.delete(key);
  }
  for (const [key, entry] of registry.dirs) {
    if (coveredByForgotten(forgotten, entry.relDir)) registry.dirs.delete(key);
  }
  forgotten.clear();
}

function resolveBaseRealpath(fs, base, now) {
  const { bases } = pathCheckRegistry();
  const cached = bases.get(base);
  if (cached && now - cached.at < PHYSICAL_TTL) return cached.root;
  if (!fs.existsSync(base)) return null;
  const root = fs.realpathSync(base);
  if (bases.size >= BASE_REALPATHS_MAX) bases.clear();
  bases.set(base, { at: now, root });
  return root;
}

function resolveDirEntry(fs, paths, base, root, relDir, now) {
  const { dirs } = pathCheckRegistry();
  const key = `${base}\0${relDir}`;
  const cached = dirs.get(key);
  if (cached && now - cached.at < PHYSICAL_TTL) return cached;
  const dirTarget = fs.realpathSync(paths.join(base, relDir));
  const resolved = paths.relative(root, dirTarget);
  const visible = resolved.split(paths.sep).join("/");
  const outside = resolved === ".." || resolved.startsWith(`..${paths.sep}`) || paths.isAbsolute(resolved)
    || Boolean(resolved && !safePath(`${visible}/probe.md`));
  const entry = { at: now, visible, outside, relDir: vaultRelative(relDir) };
  if (dirs.size >= DIR_REALPATHS_MAX) dirs.clear();
  dirs.set(key, entry);
  return entry;
}

function checkPhysicalPath(base, relative, allowHiddenRoots = []) {
  let fs;
  let paths;
  try {
    fs = require("node:fs");
    paths = require("node:path");
  } catch {
    return;
  }
  if (!base) return;
  const now = Date.now();
  const root = resolveBaseRealpath(fs, base, now);
  if (!root) return;
  let candidate = paths.join(base, relative);
  if (!allowHiddenRoots.length && typeof relative === "string" && relative && !relative.includes("\\")) {
    try {
      const stat = fs.lstatSync(candidate);
      if (!stat.isSymbolicLink()) {
        const slash = relative.lastIndexOf("/");
        if (slash < 0) {
          if (!safePath(`${relative}/probe.md`)) {
            throw Object.assign(new Error("Source resolves outside the vault or into a protected path."), { physical: true });
          }
          return;
        }
        const relDir = relative.slice(0, slash);
        const leaf = relative.slice(slash + 1);
        const dirEntry = resolveDirEntry(fs, paths, base, root, relDir, now);
        const fullVisible = dirEntry.visible ? `${dirEntry.visible}/${leaf}` : leaf;
        if (dirEntry.outside || !safePath(`${fullVisible}/probe.md`)) {
          throw Object.assign(new Error("Source resolves outside the vault or into a protected path."), { physical: true });
        }
        return;
      }
    } catch (error) {
      if (error?.physical === true) throw error;
      if (error.code !== "ENOENT") throw error;
    }
  }
  while (true) {
    try {
      fs.lstatSync(candidate);
      break;
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      const parent = paths.dirname(candidate);
      if (parent === candidate) break;
      candidate = parent;
    }
  }
  const target = fs.realpathSync(candidate);
  const resolved = paths.relative(root, target);
  let visible = resolved.split(paths.sep).join("/");
  for (const prefix of allowHiddenRoots) {
    if (within(visible, prefix)) {
      visible = `Hidden${visible.slice(prefix.length)}`;
      break;
    }
  }
  if (resolved === ".." || resolved.startsWith(`..${paths.sep}`) || paths.isAbsolute(resolved)
    || (resolved && !safePath(`${visible}/probe.md`))) {
    throw Object.assign(new Error("Source resolves outside the vault or into a protected path."), { physical: true });
  }
}

function assertPhysicalPath(base, relative, { allowHiddenRoots = [] } = {}) {
  const registry = pathCheckRegistry();
  applyForgotten(registry);
  const { checks } = registry;
  const key = `${base}\0${relative}\0${allowHiddenRoots.join("\0")}`;
  const now = Date.now();
  const cached = checks.get(key);
  if (cached && now - cached.at < (hiddenPath(relative) ? PHYSICAL_TTL : PHYSICAL_BACKSTOP)) {
    if (cached.outside) throw new Error("Source resolves outside the vault or into a protected path.");
    return;
  }
  let outside = false;
  try {
    checkPhysicalPath(base, relative, allowHiddenRoots);
  } catch (error) {
    if (error?.physical !== true) throw error;
    outside = true;
  }
  if (checks.size >= PHYSICAL_MAX) checks.clear();
  checks.set(key, { at: now, outside, relative: vaultRelative(relative) });
  if (outside) throw new Error("Source resolves outside the vault or into a protected path.");
}

function safeNotePath(path, excludedPattern = EXCLUDED_FOLDER_SEGMENT) {
  return safePath(path, "md") && path.length > 3
    && path.split("/").every(part => !excludedPattern.test(part));
}

function parentFolders(path) {
  const parts = String(path || "").split("/").slice(0, -1);
  const out = [];
  for (let i = 0; i < parts.length; i++) {
    out.push(parts.slice(0, i + 1).join("/"));
  }
  return out;
}

module.exports = {
  ARCHIVE_FOLDER_SEGMENT,
  EXCLUDED_FOLDER_SEGMENT,
  PATH_CHECKS_REGISTRY_KEY,
  BASE_REALPATHS_MAX,
  DIR_REALPATHS_MAX,
  normalizePath,
  within,
  archivedPath,
  excludedFolderPath,
  hiddenPath,
  protectedPath,
  safePath,
  safeNotePath,
  forgetPhysicalPaths,
  assertPhysicalPath,
  parentFolders,
};
