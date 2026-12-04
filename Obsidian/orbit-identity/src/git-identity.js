"use strict";

const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");

const GIT_DIR_RE = /^gitdir:\s*(.+?)\s*$/m;

async function repoConfigs(base, files) {
  const dot = path.join(base, ".git");
  try {
    if ((await files.stat(dot)).isDirectory()) return [path.join(dot, "config")];
  } catch { return []; }
  try {
    const ptr = GIT_DIR_RE.exec(await files.readFile(dot, "utf8"))?.[1];
    if (!ptr) return [];
    const gitDir = path.resolve(base, ptr);
    const common = await files.readFile(path.join(gitDir, "commondir"), "utf8").then(s => s.trim(), () => "");
    const commonDir = common ? path.resolve(gitDir, common) : gitDir;
    return commonDir !== gitDir
      ? [path.join(commonDir, "config"), path.join(gitDir, "config.worktree")]
      : [path.join(gitDir, "config")];
  } catch { return []; }
}

function userConfigs(env) {
  let home = typeof env.HOME === "string" && env.HOME ? env.HOME : "";
  if (!home) { try { home = os.homedir(); } catch { home = ""; } }
  const noGlobal = env.GIT_CONFIG_NOGLOBAL === "1";
  const xdg = env.XDG_CONFIG_HOME || (home ? path.join(home, ".config") : "");
  return [
    env.GIT_CONFIG_GLOBAL || (noGlobal || !home ? "" : path.join(home, ".gitconfig")),
    noGlobal || !xdg ? "" : path.join(xdg, "git", "config"),
  ].filter(Boolean);
}

async function identityStamp(base, { files = fs.promises, env = process.env } = {}) {
  if (typeof base !== "string" || !base) return "";
  const configs = await repoConfigs(base, files);
  if (!configs.length) return "";
  const parts = await Promise.all([...configs, ...userConfigs(env)].map(file =>
    files.stat(file).then(s => `${s.ino || 0}:${s.mtimeMs}:${s.ctimeMs || 0}:${s.size}`, () => "-"),
  ));
  if (parts[0] === "-") return "";
  const prefix = [env.GIT_CONFIG_GLOBAL || "", env.XDG_CONFIG_HOME || "", env.GIT_CONFIG_NOGLOBAL || ""].join("\0");
  return `${prefix}|${parts.join("|")}`;
}

module.exports = { identityStamp };
