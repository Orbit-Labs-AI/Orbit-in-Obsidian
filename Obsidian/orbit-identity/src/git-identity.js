"use strict";

const fs = require("node:fs");
const nodePath = require("node:path");
const os = require("node:os");

const GIT_DIR_POINTER = /^gitdir:\s*(.+?)\s*$/m;

function homeOf(env) {
  if (typeof env.HOME === "string" && env.HOME) return env.HOME;
  try { return os.homedir(); } catch { return ""; }
}

async function repositoryConfig(basePath, files) {
  const dot = nodePath.join(basePath, ".git");
  try {
    const info = await files.stat(dot);
    if (info.isDirectory()) return nodePath.join(dot, "config");
  } catch { return ""; }
  try {
    const pointer = GIT_DIR_POINTER.exec(await files.readFile(dot, "utf8"))?.[1];
    return pointer ? nodePath.join(nodePath.resolve(basePath, pointer), "config") : "";
  } catch { return ""; }
}

function userConfigs(env) {
  const home = homeOf(env);
  const ignoresUser = env.GIT_CONFIG_NOGLOBAL === "1";
  const globalConfig = env.GIT_CONFIG_GLOBAL || (ignoresUser || !home ? "" : nodePath.join(home, ".gitconfig"));
  const xdgBase = env.XDG_CONFIG_HOME || (home ? nodePath.join(home, ".config") : "");
  const xdgConfig = ignoresUser || !xdgBase ? "" : nodePath.join(xdgBase, "git", "config");
  return [globalConfig, xdgConfig].filter(Boolean);
}

async function identityStamp(basePath, { files = fs.promises, env = process.env } = {}) {
  if (typeof basePath !== "string" || !basePath) return "";
  const repository = await repositoryConfig(basePath, files);
  if (!repository) return "";
  const parts = [];
  for (const file of [repository, ...userConfigs(env)]) {
    try {
      const info = await files.stat(file);
      parts.push(`${info.ino || 0}:${info.mtimeMs}:${info.ctimeMs || 0}:${info.size}`);
    } catch {
      parts.push("-");
    }
  }
  return parts[0] === "-" ? "" : `${[env.GIT_CONFIG_GLOBAL || "", env.XDG_CONFIG_HOME || "", env.GIT_CONFIG_NOGLOBAL || ""].join("\0")}|${parts.join("|")}`;
}

module.exports = { identityStamp };
