import type { GitRepository } from "../git/index.ts";

type Approval = (repo: GitRepository, signal: AbortSignal) => Promise<string | null>;

const approvals = new Map<string, Approval>();

export function bindBackupHistory(root: string, approved: Approval) {
  approvals.set(root, approved);
  return () => {
    if (approvals.get(root) === approved) approvals.delete(root);
  };
}

export async function backupBinding(root: string, repo: GitRepository, signal: AbortSignal) {
  const approved = approvals.get(root);
  if (!approved) return null;
  const binding = await approved(repo, signal);
  signal.throwIfAborted();
  return approvals.get(root) === approved ? binding : null;
}
