"use strict";

const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");

const GIT_DIR_RE = /^gitdir:\s*(.+?)\s*$/m;
const ABSENT = Object.freeze(["ENOENT", "ENOTDIR"]);
const unlessAbsent = otherwise => error => { if (ABSENT.includes(error?.code)) return otherwise; throw error; };
const stampOf = s => `${s.ino || 0}:${s.mtimeMs}:${s.ctimeMs || 0}:${s.size}`;

async function repoConfigs(base, files) {
  const dot = path.join(base, ".git"), found = await files.stat(dot).catch(unlessAbsent(null));
  if (!found) return [];
  if (found.isDirectory()) return [path.join(dot, "config"), path.join(dot, "config.worktree")];
  const ptr = GIT_DIR_RE.exec(await files.readFile(dot, "utf8").catch(unlessAbsent("")))?.[1];
  if (!ptr) return [];
  const gitDir = path.resolve(base, ptr);
  const common = (await files.readFile(path.join(gitDir, "commondir"), "utf8").catch(unlessAbsent(""))).trim();
  const commonDir = common ? path.resolve(gitDir, common) : gitDir;
  return [path.join(commonDir, "config"), path.join(gitDir, "config.worktree")];
}

const inputs = new Map();

function userConfigs(env, home) {
  const noGlobal = env.GIT_CONFIG_NOGLOBAL === "1";
  const xdg = env.XDG_CONFIG_HOME || (home ? path.join(home, ".config") : "");
  const system = env.GIT_CONFIG_SYSTEM ? [env.GIT_CONFIG_SYSTEM] : process.platform === "win32"
    ? [path.join(env.ProgramData || "C:\\ProgramData", "Git", "config"), path.join(env.ProgramFiles || "C:\\Program Files", "Git", "etc", "gitconfig")]
    : ["/etc/gitconfig", "/usr/local/etc/gitconfig", "/opt/homebrew/etc/gitconfig"];
  return [
    env.GIT_CONFIG_GLOBAL || (noGlobal || !home ? "" : path.join(home, ".gitconfig")),
    noGlobal || !xdg ? "" : path.join(xdg, "git", "config"),
    ...(/^(?:1|yes|true|on)$/i.test(env.GIT_CONFIG_NOSYSTEM || "") ? [] : system),
  ].filter(Boolean);
}

function includePaths(text) {
  const paths = [];
  let include = false, branch = false;
  for (let line of text.replace(/\\\r?\n/g, "").split(/\r?\n/)) {
    line = line.trim();
    if (line.startsWith("[")) {
      include = /^\[include(?:\]|if[.\s])/i.test(line);
      if (/^\[includeif[.\s]+"?onbranch:/i.test(line)) branch = true;
      line = line.slice(line.indexOf("]") + 1).trim();
    }
    if (!include || !/^path\s*=/i.test(line)) continue;
    const value = line.slice(line.indexOf("=") + 1).trim();
    const match = /^("(?:\\.|[^"\\])*"|[^#;"]+?)\s*(?:[#;].*)?$/.exec(value);
    if (!match) return null;
    const target = match[1].startsWith('"') ? JSON.parse(match[1]) : match[1];
    if (/^(?:~[^/]|%\(prefix\))/.test(target)) return null;
    paths.push(target);
  }
  return { paths, branch };
}

async function dependencies(files, file, stat) {
  const stamp = stampOf(stat), known = inputs.get(file);
  if (known?.stamp === stamp) return known.value;
  if (stat.size > 1048576 || !stat.isFile()) return null;
  const value = includePaths(await files.readFile(file, "utf8"));
  if (inputs.size >= 64) inputs.clear();
  inputs.set(file, { stamp, value });
  return value;
}

async function identityStamp(base, { files = fs.promises, env = process.env } = {}) {
  if (typeof base !== "string" || !base) return "";
  const repository = await repoConfigs(base, files);
  if (!repository.length) return "";
  const home = env.HOME || env.USERPROFILE || os.homedir();
  const seen = new Set(), parts = ["config-v2", env.GIT_CONFIG_GLOBAL || "", env.GIT_CONFIG_SYSTEM || "", env.XDG_CONFIG_HOME || "", home];
  let pending = [...repository, ...userConfigs(env, home)], branch = false;
  while (pending.length) {
    const batch = [...new Set(pending)].filter(file => !seen.has(file));
    for (const file of batch) seen.add(file);
    if (seen.size > 64) return "";
    const results = await Promise.all(batch.map(async file => {
      const stat = await files.stat(file).catch(file === repository[0] ? unlessAbsent(null) : () => null);
      if (!stat) return null;
      return { stamp: stampOf(stat), includes: await dependencies(files, file, stat) };
    }));
    pending = [];
    for (const [i, item] of results.entries()) {
      const file = batch[i];
      if (!item && file === repository[0]) return "";
      parts.push(item?.stamp || "-");
      if (!item) continue;
      if (!item.includes) return "";
      branch ||= item.includes.branch;
      for (const target of item.includes.paths) {
        pending.push(target.startsWith("~/") ? path.resolve(home, target.slice(2)) : path.resolve(path.dirname(file), target));
      }
    }
  }
  if (branch) parts.push(await files.stat(path.join(path.dirname(repository[1]), "HEAD")).then(stampOf, unlessAbsent("-")));
  return parts.join("\0");
}

module.exports = { identityStamp };
