import type { GitRepository } from "../git/index.ts";
import { isNote } from "./left-out.ts";

interface Change { mode: string; before: string | null; after: string | null }
export interface Rename { readonly from: string; readonly to: string; readonly seen: string }

export async function differences(repo: GitRepository, base: string, head: string, renames: Map<string, string> | undefined, signal: AbortSignal) {
  const changes = new Map<string, Change>();
  for await (const { path, oldPath, status, before, after, mode } of repo.diff(base, head, signal)) {
    if (status === "R") {
      renames?.set(oldPath, path);
      const target = changes.get(oldPath);
      if (target) target.before = before;
      else changes.set(oldPath, { mode, before, after: null });
    }
    changes.set(path, { mode, before: status === "R" || status === "C" ? changes.get(path)?.before ?? null : before, after });
  }
  return changes;
}

export function caseRenames(apart: ReadonlyMap<string, string | null>, there: ReadonlyMap<string, string>, known: readonly Rename[]) {
  const paired = new Set(known.flatMap(({ from, to }) => [from, to]));
  const targets = new Map<string, string>();
  for (const [path, before] of apart) if (!before && there.has(path) && !paired.has(path)) targets.set(path.normalize("NFC").toLowerCase(), path);
  const pairs: Rename[] = [];
  for (const [from, seen] of apart) {
    if (!seen || there.has(from) || paired.has(from)) continue;
    const to = targets.get(from.normalize("NFC").toLowerCase());
    if (to && to !== from) pairs.push({ from, to, seen });
  }
  return pairs;
}

export function noteRenames(apart: ReadonlyMap<string, string | null>, there: ReadonlyMap<string, string>, renames: Map<string, string>): Rename[] {
  const sources = new Map<string, string | null>(), targets = new Map<string, string | null>();
  const add = (index: Map<string, string | null>, oid: string, path: string) => index.set(oid, index.has(oid) ? null : path);
  for (const [path, before] of apart) {
    if (!isNote(path)) continue;
    const after = there.get(path);
    if (before === after) continue;
    if (before) add(sources, before, path);
    if (after) add(targets, after, path);
  }
  const pairs = new Map<string, Rename>(), claimed = new Set<string>();
  for (const [from, to] of renames) {
    const seen = apart.get(from);
    if (!seen || !apart.has(to) || !there.has(to) || !isNote(from) || !isNote(to)) { renames.delete(from); continue; }
    pairs.set(from, { from, to, seen });
    claimed.add(to);
  }
  for (const [seen, from] of sources) {
    const to = targets.get(seen);
    if (from && to && !pairs.has(from) && !claimed.has(to)) pairs.set(from, { from, to, seen });
  }
  return [...pairs.values()].filter(({ to }) => !apart.get(to) || pairs.has(to));
}
