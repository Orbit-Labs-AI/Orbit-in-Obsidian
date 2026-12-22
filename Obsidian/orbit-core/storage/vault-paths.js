"use strict";

const PHYSICAL_TTL = 2000, PHYSICAL_BACKSTOP = 600000, PHYSICAL_MAX = 20000;
const PATH_CHECKS_REGISTRY_KEY = Symbol.for("orbit.vaultPaths.v1");
const BASE_REALPATHS_MAX = 256, DIR_REALPATHS_MAX = 4096;
const ARCHIVE_FOLDER_SEGMENT = /^(?:archive|archives|archived|归档)$/i;
const EXCLUDED_FOLDER_SEGMENT = /^(?:private|archive|archives|archived|私有|私人|归档)$/i;
const OUTSIDE_MSG = "Source resolves outside the vault or into a protected path.";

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
function renamedPath(path, to, from) {
  return from && typeof to === "string" && to && within(path, from) ? to + path.slice(from.length) : "";
}
function archivedPath(p, app = null) {
  if (typeof p !== "string" || !p) return false;
  if (p.split("/").some(part => ARCHIVE_FOLDER_SEGMENT.test(part))) return true;
  try { return app?.metadataCache?.isUserIgnored?.(p) === true; } catch { return false; }
}
const excludedFolderPath = p => typeof p === "string" && p.split("/").some(part => EXCLUDED_FOLDER_SEGMENT.test(part));
const hiddenPath = p => typeof p === "string" && p.split("/").some(part => part.startsWith("."));
const protectedPath = (p, { extraProtectedPrefixes = [], excludeSpecialFolders = true } = {}) =>
  typeof p !== "string" || hiddenPath(p) || (excludeSpecialFolders && excludedFolderPath(p)) || extraProtectedPrefixes.some(pref => within(p, pref));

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
  const reg = pathCheckRegistry(), list = typeof paths === "string" ? [paths] : Array.isArray(paths) ? paths : [];
  const rels = list.map(p => (typeof p === "string" ? vaultRelative(p) : ""));
  if (rels.length && rels.every(Boolean)) { for (const r of rels) reg.forgotten.add(r); return; }
  reg.forgotten.clear();
  reg.checks.clear();
  reg.bases.clear();
  reg.dirs.clear();
}
function coveredByForgotten(forgotten, relative) {
  if (forgotten.has(relative)) return true;
  for (let slash = relative.indexOf("/"); slash >= 0; slash = relative.indexOf("/", slash + 1)) if (forgotten.has(relative.slice(0, slash))) return true;
  return false;
}
const isOutside = (resolved, visible, paths) =>
  resolved === ".." || resolved.startsWith(`..${paths.sep}`) || paths.isAbsolute(resolved) || Boolean(resolved && !safePath(`${visible}/probe.md`));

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
  const fail = () => { throw Object.assign(new Error(OUTSIDE_MSG), { physical: true }); };
  let candidate = paths.join(base, relative);
  if (!allowHiddenRoots.length && typeof relative === "string" && relative && !relative.includes("\\")) {
    try {
      if (!fs.lstatSync(candidate).isSymbolicLink()) {
        const slash = relative.lastIndexOf("/");
        if (slash < 0) { if (!safePath(`${relative}/probe.md`)) fail(); return; }
        const relDir = relative.slice(0, slash), leaf = relative.slice(slash + 1), dKey = `${base}\0${relDir}`;
        let d = reg.dirs.get(dKey);
        if (!d || now - d.at >= PHYSICAL_TTL) {
          const resolved = paths.relative(root, fs.realpathSync(paths.join(base, relDir))), visible = resolved.split(paths.sep).join("/");
          d = { at: now, visible, outside: isOutside(resolved, visible, paths), relDir: vaultRelative(relDir) };
          if (reg.dirs.size >= DIR_REALPATHS_MAX) reg.dirs.clear();
          reg.dirs.set(dKey, d);
        }
        if (d.outside || !safePath(`${d.visible ? `${d.visible}/${leaf}` : leaf}/probe.md`)) fail();
        return;
      }
    } catch (error) { if (error?.physical === true || error.code !== "ENOENT") throw error; }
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
  if (isOutside(resolved, visible, paths)) fail();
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
    if (cached.outside) throw new Error(OUTSIDE_MSG);
    return;
  }
  let outside = false;
  try { checkPhysicalPath(base, relative, allowHiddenRoots); }
  catch (error) { if (error?.physical !== true) throw error; outside = true; }
  if (reg.checks.size >= PHYSICAL_MAX) reg.checks.clear();
  reg.checks.set(key, { at: now, outside, relative: vaultRelative(relative) });
  if (outside) throw new Error(OUTSIDE_MSG);
}

const safeNotePath = (p, excludedPattern = EXCLUDED_FOLDER_SEGMENT) => safePath(p, "md") && p.length > 3 && p.split("/").every(part => !excludedPattern.test(part));
const parentFolders = p => { const parts = String(p || "").split("/").slice(0, -1); return parts.map((_, i) => parts.slice(0, i + 1).join("/")); };
const WRITE_QUEUES = new Map();

function statMtimeMs(info) {
  if (!info || typeof info !== "object") return NaN;
  if (typeof info.mtimeMs === "number" && Number.isFinite(info.mtimeMs)) return info.mtimeMs;
  if (typeof info.mtime === "number" && Number.isFinite(info.mtime)) return info.mtime;
  return info.mtime instanceof Date && Number.isFinite(info.mtime.getTime()) ? info.mtime.getTime() : NaN;
}

async function ensureParentDirs(adapter, filePath) {
  const slash = filePath.lastIndexOf("/");
  if (slash <= 0 || typeof adapter?.mkdir !== "function") return;
  const folder = filePath.slice(0, slash);
  if (typeof adapter.exists === "function" && await adapter.exists(folder)) return;
  try { await adapter.mkdir(folder); return; } catch {}
  const parts = folder.split("/");
  for (let i = 1; i <= parts.length; i++) {
    const dir = parts.slice(0, i).join("/");
    if (typeof adapter.exists !== "function" || !(await adapter.exists(dir))) try { await adapter.mkdir(dir); } catch {}
  }
}

function queueFileChange(key, change) {
  const previous = WRITE_QUEUES.get(key);
  const next = (previous ? previous.catch(() => {}).then(change) : change())
    .finally(() => { if (WRITE_QUEUES.get(key) === next) WRITE_QUEUES.delete(key); });
  WRITE_QUEUES.set(key, next);
  return next;
}

async function flushFile(fs, file) {
  const handle = await fs.open(file, "r+");
  try { await handle.sync(); } finally { await handle.close(); }
}

function atomicWriteFile(adapter, filePath, content, { queueKey = "", allowHiddenRoots = [], current = () => true, flush = false } = {}) {
  if (!adapter) return Promise.reject(new Error("atomicWriteFile requires an adapter."));
  return queueFileChange(queueKey || filePath, async () => {
    const initial = current();
    if (initial !== true && !await initial) return false;
    const parts = String(filePath || "").split("/");
    const matchedRoot = allowHiddenRoots.find(r => within(filePath, r));
    const visibleParts = matchedRoot ? filePath.slice(matchedRoot.length).replace(/^\/+/, "").split("/").filter(Boolean) : parts;
    if (!parts.length || parts.some(seg => !seg || seg === "." || seg === ".." || seg.includes("\\"))
      || visibleParts.some(seg => seg.startsWith("."))) {
      throw new Error(OUTSIDE_MSG);
    }
    const base = typeof adapter.getBasePath === "function" ? adapter.getBasePath() : "";
    if (base) {
      assertPhysicalPath(base, filePath, { allowHiddenRoots });
      const fs = require("node:fs"), pathMod = require("node:path");
      if (fs.existsSync(base)) {
        const target = pathMod.join(base, ...filePath.split("/"));
        await fs.promises.mkdir(pathMod.dirname(target), { recursive: true });
        const tmp = `${target}.${process.pid}.${Math.random().toString(36).slice(2, 10)}.tmp`;
        let moved = false;
        try {
          await fs.promises.writeFile(tmp, content, "utf8");
          if (flush) await flushFile(fs.promises, tmp);
          const ready = current();
          if (ready !== true && !await ready) return false;
          await fs.promises.rename(tmp, target);
          moved = true;
        }
        finally { if (!moved) await fs.promises.rm(tmp, { force: true }).catch(() => {}); }
        return;
      }
    }
    const slash = filePath.lastIndexOf("/");
    if (slash > 0 && typeof adapter.mkdir === "function") {
      const folder = filePath.slice(0, slash);
      if (typeof adapter.exists !== "function" || !(await adapter.exists(folder))) {
        try { await adapter.mkdir(folder); }
        catch { await ensureParentDirs(adapter, filePath); }
      }
    }
    const ready = current();
    if (ready !== true && !await ready) return false;
    await adapter.write(filePath, content);
  });
}

module.exports = {
  ARCHIVE_FOLDER_SEGMENT, EXCLUDED_FOLDER_SEGMENT, PATH_CHECKS_REGISTRY_KEY, BASE_REALPATHS_MAX, DIR_REALPATHS_MAX,
  normalizePath, within, renamedPath, archivedPath, excludedFolderPath, hiddenPath, protectedPath, safePath, safeNotePath,
  forgetPhysicalPaths, assertPhysicalPath, parentFolders, statMtimeMs, ensureParentDirs, flushFile, atomicWriteFile, queueFileChange,
};
