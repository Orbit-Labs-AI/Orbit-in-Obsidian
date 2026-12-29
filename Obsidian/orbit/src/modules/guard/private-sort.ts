import {
  autoSortPrivate, fallbackProtection, guardGit, maintainerRoster, privateMoves,
  protectedRules, sortPrivateNow, type GuardGit, type Maintainers,
} from "../../contracts/guard-team.ts";
import { privateFolder, validFolder } from "../../contracts/guard.ts";
import { privateFolder as privateRoot } from "../../shared/orbit-root.ts";
import { gitCarries } from "../../contracts/sync.ts";
import { Refusal, type Context, type Eye, type Of, type Speaker, type Tx } from "../../kernel/index.ts";
import { TEAM_ROSTER_KEY } from "./authority.ts";
import { preCommitHook } from "./git-hook.ts";
import { GUARD_PROTECTED_KEY } from "./old.ts";

type Remember = (apply: (tx: Tx) => void) => Promise<void>;

export function privateSorting(context: Context, roles: Maintainers, remember: Remember) {
  let hookStatus: "installed" | "removed" | "skipped" | "off" | "unavailable" = "unavailable";
  const rules = () => context.get(protectedRules, GUARD_PROTECTED_KEY);
  const folder = () => {
    const policy = rules();
    const extra = context.setting(privateFolder);
    if (policy?.unproven || extra === null) return "";
    const value = extra || policy?.privateFolder || "";
    return validFolder(value) ? value || privateRoot.slice(0, -1) : "";
  };
  const sort = async (service: GuardGit, dryRun: boolean, signal: AbortSignal) => {
    const to = folder();
    if (!to) throw new Refusal("folder-unset", sortPrivateNow.refuses["folder-unset"]);
    const result = await service.sortPrivate(to, { dryRun, openPaths: [] }, signal);
    if (!dryRun && (result.moved.length || result.removed.length || result.failed)) {
      await remember(tx => {
        const prior = [...tx.all(privateMoves)].sort((a, b) => (a.at ?? "").localeCompare(b.at ?? ""));
        const fields = { folder: to, at: tx.now, ...result };
        if (prior.length >= 200) {
          tx.expect(prior[0]!.$.revision);
          tx.change(privateMoves, prior[0]!.pass, fields);
        } else tx.create(privateMoves, fields);
      });
    }
    return { dryRun, ...result };
  };

  if (context.workspace.kind === "team" && context.has(guardGit)) {
    const service = context.use(guardGit);
    const hook = () => {
      if (!context.setting(gitCarries)) { hookStatus = "off"; return; }
      context.work.once("git-hook", "soon", async turn => {
        const policy = rules();
        if (!policy || !context.setting(gitCarries)) return;
        const verified = roles.maintains(context.me);
        const login = Object.entries(context.get(maintainerRoster, TEAM_ROSTER_KEY)?.logins ?? {}).find(([, id]) => id === context.me)?.[0] ?? "";
        const script = !policy.gitHook || verified === true ? null : preCommitHook(
          policy.unproven || verified === null ? { paths: [...new Set([...fallbackProtection.paths, ...policy.paths])], allow: [], topLevel: true } : policy,
          { person: context.me, login },
        );
        hookStatus = (await service.syncPreCommitHook(script, turn.signal)).status;
      });
    };
    context.defer(context.live(protectedRules, {}, hook));
    context.defer(context.settings([gitCarries], hook));
    context.defer(roles.watch(hook));
    service.onPass?.(async signal => {
      if (context.setting(autoSortPrivate) && folder()) await sort(service, false, AbortSignal.any([signal, context.signal]));
    }, context.signal);
  }

  return { status: () => hookStatus, async run({ dryRun }: Of<typeof sortPrivateNow.input>, turn: Speaker & Eye) {
    if (!turn.readPrivate()) throw new Refusal("not-allowed", { en: "Private file names stay on this device.", zh: "私有文件名只保留在这台设备。" });
    return sort(context.use(guardGit, turn), dryRun === true, turn.signal);
  } };
}
