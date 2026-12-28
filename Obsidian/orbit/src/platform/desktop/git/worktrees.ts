import { lstat, mkdir, realpath } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, sep } from "node:path";
import { GitError, type GitProcess } from "./process.ts";
import { decode, Frames, oid } from "./format.ts";
import type { Recorder } from "./record.ts";

export interface Worktree {
  path: string;
  head: string | null;
  branch: string | null;
  bare: boolean;
  locked: boolean;
  prunable: boolean;
}

export async function* worktrees(git: GitProcess, common: string, signal?: AbortSignal) {
  const frames = new Frames(await git.read(["worktree", "list", "--porcelain", "-z"], { signal }));
  let current: Worktree | undefined, first = true;
  for (let field; (field = frames.field());) {
    git.check(signal);
    const record = decode(field);
    if (record.startsWith("worktree ")) {
      current = { path: first ? dirname(common) : record.slice(9), head: null, branch: null, bare: false, locked: false, prunable: false };
      first = false;
    } else if (!current) throw new GitError("damaged");
    else if (!record) { yield current; current = undefined; }
    else if (record.startsWith("HEAD ")) current.head = /^0+$/.test(record.slice(5)) ? null : oid(record.slice(5));
    else if (record.startsWith("branch ")) current.branch = record.slice(7);
    else if (record === "bare") current.bare = true;
    else if (record.startsWith("locked")) current.locked = true;
    else if (record.startsWith("prunable")) current.prunable = true;
  }
  if (current) throw new GitError("damaged");
}

export async function addWorktree(git: GitProcess, recorder: Recorder, common: string, folder: string, commit: string, signal?: AbortSignal) {
  git.check(signal);
  if (!isAbsolute(folder) || folder.includes("\0")) throw new GitError("invalid-input");
  const parent = await realpath(dirname(folder)).catch(() => { throw new GitError("invalid-input"); });
  const path = join(parent, basename(folder));
  const rel = relative(git.root, path);
  if (!isAbsolute(rel) && !rel.startsWith(".." + sep)) throw new GitError("invalid-input");
  try {
    await lstat(path);
    throw new GitError("invalid-input");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw new GitError("invalid-input");
  }
  const isolated = await recorder.isolated(signal);
  await mkdir(join(common, "worktrees"), { recursive: true });
  await git.read(["worktree", "add", "--detach", "--no-checkout", "--", path, commit], { signal });
  const admin = await git.text(["-C", path, "rev-parse", "--absolute-git-dir"], { signal, env: { GIT_DIR: undefined, GIT_WORK_TREE: undefined } });
  const env = { ...isolated, GIT_WORK_TREE: path, GIT_INDEX_FILE: join(admin, "index") };
  await git.read(["-c", "core.bare=false", "read-tree", commit], { env, signal });
  await git.read(["-C", path, "-c", "core.bare=false", "checkout-index", "--all"], { env, signal });
}
