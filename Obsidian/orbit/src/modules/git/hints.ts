import type { GitChoice } from "../../contracts/git-backup.ts";
import type { Context, Operation } from "../../kernel/index.ts";

type Head = Operation<{ repository: string; branch: string }, { head: string | null }, never>;

export function gitHint(context: Pick<Context, "work">, getHead: Head): NonNullable<GitChoice["probe"]> {
  return (repository, branch, signal) => context.work.run({ lane: "soon", signal }, async caller => {
    const { out } = await caller.call(getHead, { repository, branch }, { signal });
    return out.head;
  });
}
