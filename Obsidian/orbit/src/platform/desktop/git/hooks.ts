import { randomUUID } from "node:crypto";
import { link, lstat, mkdir, readFile, realpath, rename, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { GuardGit } from "../../../contracts/guard-team.ts";
import { digest } from "../../../kernel/index.ts";
import { GitError } from "./process.ts";

function marked(text: string) {
  const start = "#!/bin/sh\n# Orbit managed pre-commit v2 ";
  if (!text.startsWith(start) || text.includes("\r")) return false;
  const at = text.indexOf("\n", start.length);
  return at > 0 && digest(text.slice(at + 1)) === text.slice(start.length, at);
}

const exists = (file: string) => lstat(file).catch((error: NodeJS.ErrnoException) => {
  if (error.code === "ENOENT") return null;
  throw error;
});

export async function managedHook(file: string) {
  const entry = await exists(file);
  if (!entry) return null;
  if (!entry.isFile() || entry.nlink !== 1 || entry.size > 1_048_576 || await realpath(file) !== file) return false;
  const text = await readFile(file, "utf8");
  return marked(text) ? text : false;
}

export async function syncHook(common: string, script: string | null, signal: AbortSignal): ReturnType<GuardGit["syncPreCommitHook"]> {
  const folder = join(common, "hooks"), file = join(folder, "pre-commit");
  const skipped = { status: "skipped", reason: { en: "Your existing Git hook was left unchanged.", zh: "现有 Git 钩子未作修改。" } } as const;
  signal.throwIfAborted();
  const dir = await exists(folder);
  if (dir && (!dir.isDirectory() || await realpath(folder) !== folder)) return skipped;
  const previous = await managedHook(file);
  if (previous === false) return skipped;
  if (script === null) {
    if (previous && await managedHook(file) === previous) {
      signal.throwIfAborted();
      await unlink(file);
    }
    return { status: "removed" };
  }
  if (!marked(script)) throw new GitError("invalid-input");
  if (previous === script) return { status: "installed" };
  if (!dir) await mkdir(folder);
  const part = join(folder, "orbit-" + randomUUID());
  await writeFile(part, script, { mode: 0o700, flag: "wx", flush: true });
  let consumed = false;
  try {
    if (await realpath(folder) !== folder || await managedHook(file) !== previous) return skipped;
    signal.throwIfAborted();
    if (previous === null) await link(part, file);
    else { await rename(part, file); consumed = true; }
    return { status: "installed" };
  } finally { if (!consumed) await unlink(part); }
}
