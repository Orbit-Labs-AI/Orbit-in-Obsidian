import { gitDesk } from "../../contracts/git-backup.ts";
import type { Context, Eye } from "../../kernel/index.ts";

export function gitCatalogue(context: Context) {
  return {
    listWorktrees: ({ cursor }: { cursor?: string }, eye: Eye) => context.use(gitDesk).worktrees(cursor, eye.signal),
    listSavedStates: ({ cursor }: { cursor?: string }, eye: Eye) => context.use(gitDesk).saves(cursor, eye.signal),
  };
}
