import { checksum, type ConflictVersion, type Divergence } from "../../../contracts/conflict.ts";
import { GitError, type GitRepository } from "../git/index.ts";
import { most } from "./left-out.ts";

async function version(bytes: Uint8Array | null): Promise<ConflictVersion> {
  const by = { person: null, device: null, at: null };
  return bytes ? { bytes, sum: await checksum(bytes), by } : { bytes: null, sum: null, by };
}

export async function versions(repo: GitRepository, path: string, ours: Uint8Array | null, base: string | null, peer: string | null, signal: AbortSignal): Promise<Divergence | null> {
  const objects = new Map<string, Uint8Array>();
  const ids = [base, peer].flatMap(oid => oid ? [{ oid }] : []);
  for await (const item of repo.objects(ids, { signal, maxBytes: most })) {
    if (!item || item.type !== "blob") throw new GitError("damaged");
    if (item.truncated) return null;
    objects.set(item.oid, item.bytes);
  }
  const before = base ? objects.get(base)! : null;
  const incoming = peer ? objects.get(peer)! : null;
  if (before === undefined || incoming === undefined) throw new GitError("damaged");
  return {
    path, base: before, generation: before ? await checksum(before) : "absent",
    ours: await version(ours), theirs: await version(incoming),
  };
}
