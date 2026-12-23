#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SHARED_CORE_PATH = "Obsidian/orbit-core";
const SHARED_PATHS = [SHARED_CORE_PATH, "Obsidian/orbit-testkit"];
const SHARED_NAMES = SHARED_PATHS.join(" and ");

export function syncOrbitCore({ from = "orbit-collab", check = false, cwd = process.cwd() } = {}) {
  const git = (...args) =>
    execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  cwd = git("rev-parse", "--show-toplevel").replace(/\r?\n$/, "");
  const sourceCommit = git("rev-parse", "--verify", "--end-of-options", `${from}^{commit}`).trim();
  const paths = (...args) => git(...args, "-z", "--", ...SHARED_PATHS).split("\0").filter(Boolean);
  const targetFiles = new Set(git("ls-tree", "-rz", "--name-only", sourceCommit, "--", ...SHARED_PATHS.map(folder => `${folder}/`)).split("\0").filter(Boolean));
  const inFolder = (files, folder) => files.some(file => file.startsWith(`${folder}/`));
  if (!inFolder([...targetFiles], SHARED_CORE_PATH)) throw new Error(`${from} has no shared core; no files were changed.`);

  if (check) {
    const diff = git("diff", "--name-status", sourceCommit, "--", ...SHARED_PATHS).trimEnd();
    const untracked = paths("ls-files", "--others", "--exclude-standard").map(file => `?\t${JSON.stringify(file)}`);
    const changes = [diff, ...untracked].filter(Boolean);
    if (changes.length > 0) {
      throw new Error(
        `${SHARED_NAMES} drifted from ${from} (${sourceCommit.slice(0, 7)}):\n${changes.join("\n")}`,
      );
    }
    return { ok: true, from, commit: sourceCommit, changed: [] };
  }

  const tracked = paths("ls-files", "-v");
  const hidden = tracked.filter(entry => !entry.startsWith("H "));
  const dirty = paths("--no-optional-locks", "status", "--porcelain=v1", "--no-renames", "--untracked-files=all", "--ignored=matching");
  if (hidden.length || dirty.length) {
    const files = [...hidden, ...dirty].map(entry => JSON.stringify(entry)).join("\n");
    throw new Error(`Cannot sync ${SHARED_NAMES}: local changes or unchecked files found; nothing was overwritten.\n${files}`);
  }
  const current = tracked.map(entry => entry.slice(2));
  const removed = current.filter(file => !targetFiles.has(file));
  const present = SHARED_PATHS.filter(folder => inFolder([...targetFiles, ...current], folder));
  git("restore", `--source=${sourceCommit}`, "--staged", "--worktree", "--", ...present);
  return { ok: true, from, commit: sourceCommit, synced: targetFiles.size, removed };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2);
    let from = "orbit-collab";
    let check = false;
    for (let i = 0; i < args.length; i += 1) {
      const arg = args[i];
      if (arg === "--check") {
        check = true;
      } else if (arg === "--from" && args[i + 1]) {
        from = args[i + 1];
        i += 1;
      } else {
        throw new Error("Usage: node scripts/sync-orbit-core.mjs [--from <git-ref>] [--check]");
      }
    }
    const result = syncOrbitCore({ from, check });
    console.log(JSON.stringify(result, null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
