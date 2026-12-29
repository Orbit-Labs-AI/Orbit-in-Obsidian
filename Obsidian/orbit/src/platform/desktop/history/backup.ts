import type { GitRepository } from "../git/index.ts";

type Approval = (repo: GitRepository, signal: AbortSignal) => Promise<string | null>;

export class BackupHistory {
  #current: { root: string; approved: Approval } | undefined;

  bind(root: string, approved: Approval) {
    const current = this.#current = { root, approved };
    return () => {
      if (this.#current === current) this.#current = undefined;
    };
  }

  async binding(root: string, repo: GitRepository, signal: AbortSignal) {
    const current = this.#current;
    if (!current || current.root !== root) return null;
    const binding = await current.approved(repo, signal);
    signal.throwIfAborted();
    return this.#current === current ? binding : null;
  }
}
