import { lstat, mkdir, readFile, realpath } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, sep } from "node:path";
import { GitError, type GitProcess } from "./process.ts";
import { decode, Frames, oid } from "./format.ts";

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

export async function addWorktree(git: GitProcess, common: string, folder: string, commit: string, signal?: AbortSignal) {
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
  await mkdir(join(common, "worktrees"), { recursive: true });
  await git.read(["worktree", "add", "--detach", "--no-checkout", "--", path, commit], { signal });
  const file = await readFile(join(path, ".git"), "utf8");
  if (!file.startsWith("gitdir: ")) throw new GitError("damaged");
  const env = { GIT_DIR: file.slice(8).trimEnd(), GIT_COMMON_DIR: git.commonView, GIT_WORK_TREE: path };
  await git.read(["-C", path, "read-tree", commit], { env, signal });
  await git.read(["-C", path, "checkout-index", "--all"], { env, signal });
}
