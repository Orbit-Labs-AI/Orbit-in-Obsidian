import { guideAccess, type GuideHelp, type GuideTarget, type GuideWhenEnv } from "../shared/guide/index.ts";
import { guideMetaVersion, loadGuideMeta, peekGuideMeta } from "./guide-pack.ts";

export type { GuideHelp };

export function createGuideHelp(
  readEnv: () => GuideWhenEnv | null,
  open: (target: GuideTarget, event?: unknown) => Promise<void>,
): GuideHelp {
  return {
    find(features) {
      guideMetaVersion.value;
      if (!features.length) return null;
      const env = readEnv();
      if (!env) return null;
      const meta = peekGuideMeta();
      if (!meta) {
        void loadGuideMeta().catch(() => {});
        return null;
      }
      return guideAccess(meta, env).ownerFor(features);
    },
    async resolve(features) {
      if (!features.length) return null;
      const env = readEnv();
      if (!env) return null;
      const meta = await loadGuideMeta();
      return guideAccess(meta, env).ownerFor(features);
    },
    open,
  };
}
