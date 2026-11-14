"use strict";

/**
 * Shared vault path validation and physical symlink-containment guards (`V2-ARCH-07`).
 */

const PHYSICAL_TTL = 2000;
const PHYSICAL_BACKSTOP = 600000;
const PHYSICAL_MAX = 20000;
const physicalChecks = new Map();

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

function hiddenPath(path) {
  return typeof path === "string" && path.split("/").some(part => part.startsWith("."));
}

function protectedPath(path, { extraProtectedPrefixes = [] } = {}) {
  if (typeof path !== "string" || hiddenPath(path)) return true;
  if (path.split("/").some(part => EXCLUDED_FOLDER_SEGMENT.test(part))) return true;
  return extraProtectedPrefixes.some(prefix => within(path, prefix));
}

function safePath(path, extension = "md") {
  return typeof path === "string" && path.length > 0 && path.length <= 1024 && path === path.trim()
    && (!extension || path.toLowerCase().endsWith(`.${extension}`))
    && !/[\\:*?"<>|\u0000-\u001f\u007f#]/.test(path)
    && path.split("/").every(part => part && part === part.trim() && !part.startsWith(".") && !part.endsWith(".")
      && !EXCLUDED_FOLDER_SEGMENT.test(part));
}

function forgetPhysicalPaths() {
  physicalChecks.clear();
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
  if (!base || !fs.existsSync(base)) return;
  const root = fs.realpathSync(base);
  let candidate = paths.join(base, relative);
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
  const key = `${base}\0${relative}\0${allowHiddenRoots.join("\0")}`;
  const now = Date.now();
  const cached = physicalChecks.get(key);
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
  if (physicalChecks.size >= PHYSICAL_MAX) physicalChecks.clear();
  physicalChecks.set(key, { at: now, outside });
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
  normalizePath,
  within,
  archivedPath,
  hiddenPath,
  protectedPath,
  safePath,
  safeNotePath,
  forgetPhysicalPaths,
  assertPhysicalPath,
  parentFolders,
};
