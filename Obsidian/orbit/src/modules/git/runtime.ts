import {
  askGitHubFirst, backupChanged, gitBackup, gitBranch, gitDesk, gitInterval, gitProgram, gitRunner, gitTeamDestination, recordReceipt, type GitChoice,
} from "../../contracts/git-backup.ts";
import { deletionDecided, policyChanged, transferGuard, type Guard } from "../../contracts/guard.ts";
import { gitCarries } from "../../contracts/sync.ts";
import { Refusal, type Context, type Speaker } from "../../kernel/index.ts";
import { gitHint } from "./hints.ts";

function choice(context: Context, probe: GitChoice["probe"]): GitChoice {
  try {
    return {
      backup: context.workspace.kind === "solo" && context.setting(gitBackup), sync: context.setting(gitCarries),
      ...(context.workspace.kind === "team" && { team: context.setting(gitTeamDestination) }),
      branch: context.setting(gitBranch), program: context.setting(gitProgram), runner: context.setting(gitRunner),
      interval: context.setting(gitInterval), probe: context.setting(askGitHubFirst) ? probe : null,
    };
  } catch (error) {
    if (!(error instanceof Refusal && error.reason === "invalid")) throw error;
    return { backup: true, sync: true, branch: "", program: "", runner: "orbit", interval: gitInterval.normal, probe: null };
  }
}

export function gitRuntime(context: Context, getHead?: Parameters<typeof gitHint>[1]) {
  if (context.has(gitDesk)) {
    const desk = context.use(gitDesk), probe = getHead ? gitHint(context, getHead) : null;
    let guard: Guard | null = null, recorded: string | undefined;
    const changed = () => {
      if (context.signal.aborted) return;
      context.emit(backupChanged, null);
      const proof = desk.latest();
      if (!proof || proof.signature === recorded) return;
      context.work.once("backup-receipt", "soon", async caller => {
        const next = desk.latest();
        if (!next || next.signature === recorded) return;
        await caller.call(recordReceipt, {});
        recorded = next.signature;
      });
    };
    const use = () => desk.use(choice(context, probe), guard, changed, context.signal);
    context.defer(context.settings([gitBackup, gitCarries, gitBranch, gitProgram, gitRunner, gitInterval, askGitHubFirst, gitTeamDestination], use));
    context.defer(context.items(transferGuard, items => {
      const next = items.find(item => item.module === "guard")?.code ?? null;
      if (next !== guard) { guard = next; use(); }
    }));
    const recheck = async (_: unknown, caller: Speaker) => { await desk.now(caller.signal); };
    context.hear(policyChanged, recheck);
    context.hear(deletionDecided, recheck);
  }
  return {
    backUpNow: { run: (_: unknown, turn: Speaker) => context.use(gitDesk).now(turn.signal) },
    listBackupHolds: ({ cursor }: { cursor?: string }, turn: { signal: AbortSignal }) => context.use(gitDesk).excluded(cursor, turn.signal),
  };
}
