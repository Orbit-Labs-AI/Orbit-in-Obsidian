import { randomUUID } from "node:crypto";
import { basename, relative } from "node:path";
import type { GitDesk } from "../../../contracts/git-backup.ts";
import { heldPage } from "../../../contracts/sync.ts";
import { Refusal } from "../../../kernel/index.ts";
import { GitError, type GitRepository } from "../git/index.ts";
import { historyBranch } from "./checkpoint.ts";

type Opened = { repo: GitRepository; binding: string | null };
type Tree = Awaited<ReturnType<GitDesk["worktrees"]>>["entries"][number];
type Heads = Map<string, { branch: string; confirmed: boolean }>;
type Position = { heads: Heads } | { trees: readonly Tree[]; start: number };
type Cursor = { root: string; common: string; binding: string | null; position: Position };

async function tips(repo: GitRepository, binding: string | null, signal: AbortSignal): Promise<Heads> {
  const heads: Heads = new Map();
  if (!binding || !/^[a-f0-9]{64}$/.test(binding)) return heads;
  const prefix = "refs/orbit/backup/" + binding + "/";
  for await (const { name, oid, target } of repo.refs(signal)) {
    if (target || !name.startsWith(prefix)) continue;
    const match = /^([a-zA-Z0-9][a-zA-Z0-9_-]{0,127})\/(pending|confirmed)$/.exec(name.slice(prefix.length));
    if (!match || heads.get(oid)?.confirmed) continue;
    const branch = match[1] === "history" ? historyBranch : "orbit/device/" + match[1];
    heads.set(oid, { branch, confirmed: match[2] === "confirmed" });
  }
  return heads;
}

export async function backupHeads(repo: GitRepository, binding: string | null, signal: AbortSignal): Promise<string[]> {
  return [...(await tips(repo, binding, signal)).keys()];
}

function stale(): never {
  throw new Refusal("stale", {
    en: "This page is no longer available. Open the list again.",
    zh: "这一页已失效，请重新打开列表。",
  });
}

async function folders(repo: GitRepository, signal: AbortSignal) {
  const trees: Tree[] = [];
  for await (const { path, branch, ...details } of repo.worktrees(signal)) {
    trees.push({
      ...details, folder: basename(path), here: relative(repo.root, path) === "",
      branch: branch?.replace(/^refs\/heads\//, "").slice(0, 1024) ?? null,
    });
  }
  return trees;
}

export function catalogue(open: (signal: AbortSignal) => Promise<Opened>): Pick<GitDesk, "worktrees" | "saves"> {
  const pages = new Map<string, Cursor>();
  async function read<T>(cursor: string | undefined, signal: AbortSignal,
    page: (source: Opened, position: Position | undefined, remember: (position: Position) => string) => Promise<T>,
  ): Promise<T> {
    signal.throwIfAborted();
    const saved = cursor === undefined ? undefined : pages.get(cursor);
    if (cursor !== undefined && !saved) stale();
    let source: Opened | undefined;
    try {
      source = await open(signal);
      const { repo: { root, common }, binding } = source;
      if (saved && (saved.root !== root || saved.common !== common || saved.binding !== binding)) stale();
      return await page(source, saved?.position, position => {
        const id = randomUUID();
        if (pages.size >= 8) pages.delete(pages.keys().next().value!);
        pages.set(id, { root, common, binding, position });
        return id;
      });
    } catch (error) {
      signal.throwIfAborted();
      if (error instanceof Refusal) throw error;
      if (error instanceof GitError && (error.kind === "no-git" || error.kind === "too-old")) {
        throw new Refusal("missing", { en: "Install a current version of Git on this computer.", zh: "请在这台电脑上安装新版 Git。" });
      }
      throw new Refusal("failed", {
        en: "Can’t read this repository. Check that the vault is a complete Git working copy.",
        zh: "无法读取这个 Git 仓库。请检查当前仓库是否是完整的 Git 工作副本。",
      });
    } finally {
      await source?.repo.dispose();
    }
  }

  return {
    worktrees: (cursor, signal) => read(cursor, signal, async ({ repo }, position, remember) => {
      if (position && !("trees" in position)) stale();
      const trees = position?.trees ?? await folders(repo, signal);
      const start = position?.start ?? 0, end = start + heldPage;
      return { entries: trees.slice(start, end), next: end < trees.length ? remember({ trees, start: end }) : null };
    }),
    saves: (cursor, signal) => read(cursor, signal, async ({ repo, binding }, position, remember) => {
      if (position && !("heads" in position)) stale();
      if (!binding) throw new Refusal("missing", {
        en: "Check the Git backup destination to see saved states for this vault.",
        zh: "请先核对 Git 备份位置，再查看这个仓库已保存的版本。",
      });
      const heads = position ? new Map(position.heads) : await tips(repo, binding, signal);
      const entries = [];
      for (const { commit, parent, title, at } of await repo.summaries([...heads.keys()], heldPage, signal)) {
        const source = heads.get(commit);
        if (!source) throw new GitError("damaged");
        heads.delete(commit);
        if (parent && source.confirmed) heads.set(parent, source);
        entries.push({ ...source, commit, at, title: title.slice(0, 500) });
      }
      return { entries, next: heads.size ? remember({ heads }) : null };
    }),
  };
}
