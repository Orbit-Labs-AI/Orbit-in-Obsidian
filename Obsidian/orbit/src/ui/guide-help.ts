import type { Watch } from "../kernel/index.ts";
import { guideOwnerFor, type GuideHelp, type GuideTarget, type GuideWhenEnv } from "../shared/guide/index.ts";
import { packedGuideOwners } from "./guide-pack.ts";

export type { GuideHelp };

export function guideEnvFor(me: Pick<Watch, "workspace" | "role">): GuideWhenEnv {
  const workspace = me.workspace.kind;
  return { workspace, role: workspace === "team" && me.role() === "maintainer" ? "maintainer" : undefined };
}

export function createGuideHelp(
  readEnv: () => GuideWhenEnv | null,
  open: (target: GuideTarget, event?: unknown) => Promise<void>,
): GuideHelp {
  return {
    find(features) {
      const owners = packedGuideOwners();
      const env = readEnv();
      return owners && env ? guideOwnerFor(owners, env, features) : null;
    },
    open,
  };
}
