import type { HeldBack, Why } from "../../contracts/access.ts";
import type { Moving } from "../../contracts/guard.ts";

export function paired(files: readonly Moving[], moved: ReadonlyMap<string, string>) {
  const older = new Map<string, string[]>(), pairs = new Map<string, string>();
  for (const file of files) {
    const version = file.previous ?? (file.gone ? file.version : undefined);
    if (!version) continue;
    const found = older.get(version);
    if (found) found.push(file.path);
    else older.set(version, [file.path]);
  }
  for (const file of files) if (!file.gone) {
    const from = file.from ?? moved.get(file.path), prior = file.version && older.get(file.version);
    const source = from ?? (prior && prior.length === 1 ? prior[0] : undefined);
    if (source && source !== file.path) pairs.set(file.path, source);
  }
  return pairs;
}

export function together(pairs: ReadonlyMap<string, string>, refused: ReadonlyMap<string, Why>) {
  const edges = new Map<string, Set<string>>(), result = new Map<string, HeldBack>();
  const tie = (a: string, b: string) => {
    const next = edges.get(a);
    if (next) next.add(b);
    else edges.set(a, new Set([b]));
  };
  for (const [to, from] of pairs) { tie(to, from); tie(from, to); }
  for (const [path, why] of refused) result.set(path, { ...why, path, because: null });
  for (const row of result.values()) for (const path of edges.get(row.path) ?? []) if (!result.has(path))
    result.set(path, { ...row, path, because: row.because ?? row.path });
  return result;
}
