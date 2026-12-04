"use strict";

const fs = require("node:fs");
const paths = require("node:path");

const INHERITED_GIT_ENV = Object.freeze(["GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_NAMESPACE"]);
const POSIX_PREFIXES = [
  "/usr/bin/", "/usr/local/bin/", "/bin/", "/opt/homebrew/bin/", "/opt/homebrew/cellar/git/",
  "/usr/local/cellar/git/", "/opt/local/bin/", "/library/developer/commandlinetools/",
  "/applications/xcode.app/", "/run/current-system/sw/bin/", "/nix/store/", "/home/linuxbrew/.linuxbrew/",
];
const WIN_PREFIXES = [
  /^[a-z]:\/program files(?: \(x86\))?\/git\//i,
  /^[a-z]:\/programdata\/chocolatey\/bin\//i,
  /^[a-z]:\/windows\/system32\//i,
];
const GIT_BINARY_MEMO_MS = 60000;
const GIT_SHIM_PATH = "/usr/bin/git";
const DARWIN_DEV_DIRS = Object.freeze(["/Applications/Xcode.app/Contents/Developer", "/Library/Developer/CommandLineTools"]);
const GIT_SHIM_KEY = Symbol.for("orbit.gitHistory.gitShim.v1");
const gitBinaryMemo = new WeakMap();

function gitEnv() {
  const env = { ...process.env, GIT_OPTIONAL_LOCKS: "0", GIT_TERMINAL_PROMPT: "0", GIT_NO_LAZY_FETCH: "1", LANG: "C" };
  for (const name of INHERITED_GIT_ENV) delete env[name];
  return env;
}

function inside(folder, target) {
  const rel = paths.relative(paths.resolve(folder).toLowerCase(), paths.resolve(target).toLowerCase());
  return !rel || (rel !== ".." && !rel.startsWith(`..${paths.sep}`) && !paths.isAbsolute(rel));
}

function isStandardGitLocation(target) {
  const norm = String(target || "").replace(/\\/g, "/");
  if (/^(?:\/\/|\\\\\?\\UNC\/)/i.test(norm) || /(?:^|\/)\.\.(?:$|\/)/.test(norm)) return false;
  if (/^[a-z]:\//i.test(norm)) return WIN_PREFIXES.some(re => re.test(norm));
  if (!norm.startsWith("/")) return false;
  const lower = norm.toLowerCase();
  return POSIX_PREFIXES.some(p => lower.startsWith(p));
}

function trustedGit(value, app) {
  if (typeof value !== "string" || !value.trim() || /[\0\r\n]/.test(value)) return null;
  const cand = value.trim();
  if (/^(?:\\\\|\/\/)/.test(cand) || /^\\\\\?\\UNC\\/i.test(cand)) return null;
  if (!/^git(?:\.exe)?$/i.test(cand.split(/[\\/]/).at(-1))) return null;
  if (/^git(?:\.exe)?$/i.test(cand)) return cand;
  if (!(paths.posix.isAbsolute(cand) || paths.win32.isAbsolute(cand)) || !isStandardGitLocation(cand)) return null;
  let resolved = null;
  try {
    if (fs.existsSync(cand)) {
      resolved = fs.realpathSync(cand);
      if (!isStandardGitLocation(resolved)) return null;
    }
  } catch { return null; }
  try {
    const base = app?.vault?.adapter?.getBasePath?.();
    if (typeof base === "string" && base) {
      const real = e => { try { return fs.realpathSync(e); } catch { return e; } };
      const targets = resolved ? [cand, resolved] : [cand];
      if (targets.some(t => [base, real(base)].some(f => inside(f, t)))) return null;
    }
  } catch { return null; }
  return cand;
}

const executable = (files, file) => { try { files.accessSync(file, files.constants?.X_OK ?? 1); return true; } catch { return false; } };

function resolveGitShim(value, { platform = process.platform, env = process.env, files = fs, memo = (globalThis[GIT_SHIM_KEY] ||= new Map()) } = {}) {
  if (platform !== "darwin" || (value !== "git" && value !== GIT_SHIM_PATH)) return value;
  const once = (k, fn) => {
    if (!memo.has(k)) { let f = null; try { f = fn(); } catch {} memo.set(k, f); }
    return memo.get(k);
  };
  const pathHit = () => {
    for (const f of String(env.PATH || "").split(":")) {
      if (f && paths.posix.isAbsolute(f) && executable(files, paths.posix.join(f, "git"))) return paths.posix.join(f, "git");
    }
    return null;
  };
  const devHit = () => {
    let dirs = typeof env.DEVELOPER_DIR === "string" && env.DEVELOPER_DIR ? [env.DEVELOPER_DIR] : null;
    if (!dirs) try { dirs = [files.readlinkSync("/var/db/xcode_select_link")]; } catch { dirs = DARWIN_DEV_DIRS; }
    for (const d of dirs) {
      const c = paths.posix.join(d, "usr", "bin", "git");
      if (isStandardGitLocation(c) && executable(files, c)) return c;
    }
    return null;
  };
  const shim = value === GIT_SHIM_PATH || once("path", pathHit) === GIT_SHIM_PATH;
  return (shim && once("developer", devHit)) || value;
}

async function gitBinary(app, { now = Date.now, resolve = resolveGitShim } = {}) {
  const key = app && typeof app === "object" ? app : null;
  const cached = key ? gitBinaryMemo.get(key) : null;
  if (cached && now() - cached.at <= GIT_BINARY_MEMO_MS) return cached.value;
  const value = (async () => {
    try {
      let v = null;
      try { v = app?.loadLocalStorage?.("obsidian-git:gitPath"); } catch {}
      if (typeof v !== "string" || !v.trim()) {
        const dir = app?.vault?.configDir, adapter = app?.vault?.adapter;
        if (typeof dir === "string" && dir && typeof adapter?.read === "function") {
          try { v = JSON.parse(await adapter.read(`${dir}/plugins/obsidian-git/data.json`))?.gitPath; } catch {}
        }
      }
      return resolve((typeof v === "string" && v.trim() && trustedGit(v, app)) || "git");
    } catch { return "git"; }
  })();
  if (key) gitBinaryMemo.set(key, { value, at: now() });
  return value;
}

module.exports = { GIT_BINARY_MEMO_MS, INHERITED_GIT_ENV, gitBinary, gitEnv, isStandardGitLocation, resolveGitShim, trustedGit };
