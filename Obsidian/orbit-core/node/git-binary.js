"use strict";

const fs = require("node:fs");
const paths = require("node:path");

const INHERITED_GIT_ENV = Object.freeze(["GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_NAMESPACE"]);

function gitEnv() {
  const env = { ...process.env, GIT_OPTIONAL_LOCKS: "0", GIT_TERMINAL_PROMPT: "0", GIT_NO_LAZY_FETCH: "1", LANG: "C" };
  for (const name of INHERITED_GIT_ENV) delete env[name];
  return env;
}

function inside(folder, target) {
  const relative = paths.relative(paths.resolve(folder).toLowerCase(), paths.resolve(target).toLowerCase());
  return !relative || (relative !== ".." && !relative.startsWith(`..${paths.sep}`) && !paths.isAbsolute(relative));
}

const POSIX_GIT_PREFIXES = [
  "/usr/bin/",
  "/usr/local/bin/",
  "/bin/",
  "/opt/homebrew/bin/",
  "/opt/homebrew/cellar/git/",
  "/usr/local/cellar/git/",
  "/opt/local/bin/",
  "/library/developer/commandlinetools/",
  "/applications/xcode.app/",
  "/run/current-system/sw/bin/",
  "/nix/store/",
  "/home/linuxbrew/.linuxbrew/",
];

const WIN_GIT_PREFIXES = [
  /^[a-z]:\/program files\/git\//i,
  /^[a-z]:\/program files \(x86\)\/git\//i,
  /^[a-z]:\/programdata\/chocolatey\/bin\//i,
  /^[a-z]:\/windows\/system32\//i,
];

function isStandardGitLocation(target) {
  const normalized = String(target || "").replace(/\\/g, "/");
  if (/^(?:\/\/|\\\\\?\\UNC\/)/i.test(normalized)) return false;
  if (/(?:^|\/)\.\.(?:$|\/)/.test(normalized)) return false;
  if (/^[a-z]:\//i.test(normalized)) return WIN_GIT_PREFIXES.some(re => re.test(normalized));
  if (!normalized.startsWith("/")) return false;
  const lower = normalized.toLowerCase();
  return POSIX_GIT_PREFIXES.some(prefix => lower.startsWith(prefix));
}

function trustedGit(value, app) {
  if (typeof value !== "string" || !value.trim() || /[\0\r\n]/.test(value)) return null;
  const candidate = value.trim();
  if (/^(?:\\\\|\/\/)/.test(candidate) || /^\\\\\?\\UNC\\/i.test(candidate)) return null;
  if (!/^git(?:\.exe)?$/i.test(candidate.split(/[\\/]/).at(-1))) return null;
  if (/^git(?:\.exe)?$/i.test(candidate)) return candidate;
  const isAbs = paths.posix.isAbsolute(candidate) || paths.win32.isAbsolute(candidate);
  if (!isAbs) return null;
  if (!isStandardGitLocation(candidate)) return null;
  let resolved = null;
  try {
    if (fs.existsSync(candidate)) {
      resolved = fs.realpathSync(candidate);
      if (!isStandardGitLocation(resolved)) return null;
    }
  } catch { return null; }
  try {
    const base = app?.vault?.adapter?.getBasePath?.();
    if (typeof base === "string" && base) {
      const real = entry => { try { return fs.realpathSync(entry); } catch { return entry; } };
      const targets = resolved ? [candidate, resolved] : [candidate];
      if (targets.some(target => [base, real(base)].some(folder => inside(folder, target)))) return null;
    }
  } catch { return null; }
  return candidate;
}

const GIT_BINARY_MEMO_MS = 60000;
const GIT_SHIM_PATH = "/usr/bin/git";
const XCODE_SELECT_LINK = "/var/db/xcode_select_link";
const DARWIN_DEVELOPER_DIRS = Object.freeze(["/Applications/Xcode.app/Contents/Developer", "/Library/Developer/CommandLineTools"]);
const GIT_SHIM_KEY = Symbol.for("orbit.gitHistory.gitShim.v1");
const gitBinaryMemo = new WeakMap();

function executable(files, file) {
  try { files.accessSync(file, files.constants?.X_OK ?? 1); return true; } catch { return false; }
}

function pathGit(env, files) {
  for (const folder of String(env.PATH || "").split(":")) {
    if (!folder || !paths.posix.isAbsolute(folder)) continue;
    const candidate = paths.posix.join(folder, "git");
    if (executable(files, candidate)) return candidate;
  }
  return null;
}

function developerGit(env, files) {
  let folders;
  if (typeof env.DEVELOPER_DIR === "string" && env.DEVELOPER_DIR) folders = [env.DEVELOPER_DIR];
  else {
    try { folders = [files.readlinkSync(XCODE_SELECT_LINK)]; } catch { folders = DARWIN_DEVELOPER_DIRS; }
  }
  for (const folder of folders) {
    const candidate = paths.posix.join(folder, "usr", "bin", "git");
    if (isStandardGitLocation(candidate) && executable(files, candidate)) return candidate;
  }
  return null;
}

function resolveGitShim(value, { platform = process.platform, env = process.env, files = fs, memo = (globalThis[GIT_SHIM_KEY] ||= new Map()) } = {}) {
  if (platform !== "darwin" || (value !== "git" && value !== GIT_SHIM_PATH)) return value;
  const once = (key, find) => {
    if (!memo.has(key)) { let found = null; try { found = find(); } catch { found = null; } memo.set(key, found); }
    return memo.get(key);
  };
  const shim = value === GIT_SHIM_PATH || once("path", () => pathGit(env, files)) === GIT_SHIM_PATH;
  return (shim && once("developer", () => developerGit(env, files))) || value;
}

async function configuredGit(app) {
  let value = null;
  try { value = app?.loadLocalStorage?.("obsidian-git:gitPath"); } catch { value = null; }
  if (typeof value !== "string" || !value.trim()) {
    const dir = app?.vault?.configDir, adapter = app?.vault?.adapter;
    if (typeof dir === "string" && dir && typeof adapter?.read === "function") {
      try { value = JSON.parse(await adapter.read(`${dir}/plugins/obsidian-git/data.json`))?.gitPath; } catch { value = null; }
    }
  }
  if (typeof value !== "string" || !value.trim()) return "git";
  return trustedGit(value, app) || "git";
}

async function gitBinary(app, { now = Date.now, resolve = resolveGitShim } = {}) {
  const memoKey = app && typeof app === "object" ? app : null;
  const cached = memoKey ? gitBinaryMemo.get(memoKey) : null;
  if (cached && now() - cached.at <= GIT_BINARY_MEMO_MS) return cached.value;
  const value = (async () => {
    try { return resolve(await configuredGit(app)); } catch { return "git"; }
  })();
  if (memoKey) gitBinaryMemo.set(memoKey, { value, at: now() });
  return value;
}

module.exports = {
  GIT_BINARY_MEMO_MS,
  INHERITED_GIT_ENV,
  gitBinary,
  gitEnv,
  isStandardGitLocation,
  resolveGitShim,
  trustedGit,
};
