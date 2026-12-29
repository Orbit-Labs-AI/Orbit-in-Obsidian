import { guideOwnerFor, type GuideHelp, type GuideTarget, type GuideWhenEnv } from "../shared/guide/index.ts";
import { packedGuideOwners } from "./guide-pack.ts";

export type { GuideHelp };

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
