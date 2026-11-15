#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SHARED_CORE_PATH = "Obsidian/orbit-core";

export function syncOrbitCore({ from = "orbit-collab", check = false, cwd = process.cwd() } = {}) {
  const git = (...args) =>
    execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trimEnd();

  const sourceCommit = git("rev-parse", "--verify", "--end-of-options", `${from}^{commit}`);

  if (check) {
    const diff = git("diff", "--name-status", sourceCommit, "--", SHARED_CORE_PATH)
      .split("\n")
      .filter(Boolean);
    const untracked = git("ls-files", "--others", "--exclude-standard", "--", SHARED_CORE_PATH)
      .split("\n")
      .filter(Boolean)
      .map((file) => `?\t${file}`);
    const changes = [...diff, ...untracked];
    if (changes.length > 0) {
      throw new Error(
        `${SHARED_CORE_PATH} drifted from ${from} (${sourceCommit.slice(0, 7)}):\n${changes.join("\n")}`,
      );
    }
    return { ok: true, from, commit: sourceCommit, changed: [] };
  }

  const targetFiles = new Set(
    git("ls-tree", "-r", "--name-only", sourceCommit, "--", SHARED_CORE_PATH)
      .split("\n")
      .filter(Boolean),
  );
  const currentTracked = git("ls-files", "--", SHARED_CORE_PATH)
    .split("\n")
    .filter(Boolean);
  const removed = [];
  for (const file of currentTracked) {
    if (!targetFiles.has(file)) {
      rmSync(path.join(cwd, file), { force: true });
      git("rm", "--quiet", "--ignore-unmatch", "--", file);
      removed.push(file);
    }
  }

  execFileSync("git", ["checkout", sourceCommit, "--", SHARED_CORE_PATH], {
    cwd,
    stdio: ["ignore", "pipe", "pipe"],
  });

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
