import { gitDesk, gitRunner, gitTeamDestination, updateIgnoreBlock, type GitDesk } from "../../contracts/git-backup.ts";
import { Refusal, updateSettings, type Context, type Eye, type Speaker } from "../../kernel/index.ts";

export function gitSetup(context: Context) {
  const approve = (action: Parameters<GitDesk["confirm"]>[0]) => ({
    async run({ version }: { version: string }, turn: Speaker) {
      const authorize = async (team: string) => {
        if (context.workspace.kind !== "team" || !turn.may(updateIgnoreBlock).yes) {
          throw new Refusal("forbidden", { en: "A maintainer needs to approve the team repository.", zh: "请维护者批准团队 Git 仓库。" });
        }
        await turn.call(updateSettings, { for: "team", set: { [gitTeamDestination.id]: team } });
      };
      const handback = async () => {
        await turn.call(updateSettings, { for: "device", set: { [gitRunner.id]: "obsidian-git" } });
      };
      return { accepted: await context.use(gitDesk).confirm(action, version, turn.signal, authorize, handback) };
    },
  });
  return {
    reviewGit: (_: unknown, eye: Eye) => context.use(gitDesk).review(eye.signal, eye.may(updateIgnoreBlock).yes),
    confirmBackup: approve("backup"), clearGitLock: approve("lock"),
    restoreGitTimers: approve("restore"), updateIgnoreBlock: approve("ignore"),
  };
}
