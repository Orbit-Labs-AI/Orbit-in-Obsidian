import type { VaultHistory } from "../../../contracts/services.ts";
import { Refusal } from "../../../kernel/index.ts";
import { openGit } from "./index.ts";

export function createVaultHistory(root: string, lifetime: AbortSignal): VaultHistory {
  async function open(call: AbortSignal) {
    const signal = AbortSignal.any([lifetime, call]);
    signal.throwIfAborted();
    return { repo: await openGit(root, signal, { historyOnly: true }), signal };
  }
  return {
    async head(call) {
      const { repo, signal } = await open(call);
      try { return await repo.head(signal); }
      finally { await repo.dispose(); }
    },
    async self(call) {
      const { repo, signal } = await open(call);
      try { return (await repo.settings(signal)).author ?? null; }
      finally { await repo.dispose(); }
    },
    async *commits(head, after, call) {
      const { repo, signal } = await open(call);
      try {
        if (after !== null && (!await repo.known(after, signal) || await repo.mergeBase(head, after, signal) !== after)) {
          throw new Refusal("rewritten", { en: "Git history changed. Read it again from the start.", zh: "Git 历史已改写，请从头重新读取。" });
        }
        const configured = (await repo.settings(signal)).author;
        for await (const commit of repo.history(head, { signal, ...(after !== null && { after }) })) {
          signal.throwIfAborted();
          const { name, email, at, unusual } = commit.author;
          const local = !unusual && configured?.name === name && configured.email === email;
          yield {
            id: commit.oid, at, message: commit.message, author: { name, email, local },
            changes: commit.parents.length > 1 ? [] : commit.diffs[0]!.changes.map(({ path, oldPath, before, after, status }) => ({
              path, was: status === "R" ? oldPath : null, before: status === "C" ? null : before, after,
            })),
          };
        }
      } finally { await repo.dispose(); }
    },
    async *contents(ids, call) {
      if (!ids.length) return;
      const { repo, signal } = await open(call);
      try {
        for await (const row of repo.objects(ids.map(oid => ({ oid })), { signal, allowMissing: true })) {
          signal.throwIfAborted();
          yield row?.type === "blob" ? row.bytes : null;
        }
      } finally { await repo.dispose(); }
    },
  };
}
