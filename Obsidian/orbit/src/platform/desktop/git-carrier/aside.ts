import { extname } from "node:path";
import type { GitRepository } from "../git/index.ts";

export const isKeptCopy = (path: string) => / \(Orbit kept [0-9a-f-]{36}\)(?:\.[^/]*)?$/.test(path);

export function keptName(path: string, id: string) {
  const ext = extname(path);
  return path.slice(0, path.length - ext.length) + " (Orbit kept " + id + ")" + ext;
}

export async function untracked(repo: GitRepository, head: string, paths: string[], signal: AbortSignal) {
  const free = new Set<string>();
  if (!paths.length || !head || await repo.staged(head, signal)) return free;
  let i = 0;
  for await (const object of repo.objects(paths.map(path => ({ oid: head, path })), { signal, check: true })) {
    if (object === null) free.add(paths[i]!);
    i++;
  }
  return free;
}
