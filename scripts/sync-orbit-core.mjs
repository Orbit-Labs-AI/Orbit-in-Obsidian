#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SHARED_CORE_PATH = "Obsidian/orbit-core";

export function syncOrbitCore({ from = "orbit-collab", check = false, cwd = process.cwd() } = {}) {
  const git = (...args) =>
    execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  cwd = git("rev-parse", "--show-toplevel").replace(/\r?\n$/, "");
  const sourceCommit = git("rev-parse", "--verify", "--end-of-options", `${from}^{commit}`).trim();
  const paths = (...args) => git(...args, "-z", "--", SHARED_CORE_PATH).split("\0").filter(Boolean);
  const targetFiles = new Set(git("ls-tree", "-rz", "--name-only", sourceCommit, "--", SHARED_CORE_PATH + "/").split("\0").filter(Boolean));
  if (!targetFiles.size) throw new Error(`${from} has no shared core; no files were changed.`);

  if (check) {
    const diff = git("diff", "--name-status", sourceCommit, "--", SHARED_CORE_PATH).trimEnd();
    const untracked = paths("ls-files", "--others", "--exclude-standard").map(file => `?\t${JSON.stringify(file)}`);
    const changes = [diff, ...untracked].filter(Boolean);
    if (changes.length > 0) {
      throw new Error(
        `${SHARED_CORE_PATH} drifted from ${from} (${sourceCommit.slice(0, 7)}):\n${changes.join("\n")}`,
      );
    }
    return { ok: true, from, commit: sourceCommit, changed: [] };
  }

  const tracked = paths("ls-files", "-v");
  const hidden = tracked.filter(entry => !entry.startsWith("H "));
  const dirty = paths("--no-optional-locks", "status", "--porcelain=v1", "--no-renames", "--untracked-files=all", "--ignored=matching");
  if (hidden.length || dirty.length) {
    const files = [...hidden, ...dirty].map(entry => JSON.stringify(entry)).join("\n");
    throw new Error(`Cannot sync ${SHARED_CORE_PATH}: local changes or unchecked files found; nothing was overwritten.\n${files}`);
  }
  const removed = tracked.map(entry => entry.slice(2)).filter(file => !targetFiles.has(file));
  git("restore", `--source=${sourceCommit}`, "--staged", "--worktree", "--", SHARED_CORE_PATH);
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
