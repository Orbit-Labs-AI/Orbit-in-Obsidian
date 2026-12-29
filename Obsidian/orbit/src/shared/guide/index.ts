export { audienceWhen, guideAccess, guideOwnerFor, guideOwners, headingAnchor, matchesGuideWhen, type GuideAccess } from "./audience.ts";
export { createGuideSearcher, searchGuide } from "./search.ts";
export { adaptGuideMarkdown, formatDeviceKey, parseGuideLink, type AdaptGuideOptions } from "./shortcuts.ts";
export type {
  GuideAudience,
  GuideBilingual,
  GuideBody,
  GuideDeviceHotkeys,
  GuideGroup,
  GuideHelp,
  GuideLanguage,
  GuideMeta,
  GuideOwnerLink,
  GuideOwners,
  GuidePageMeta,
  GuidePageText,
  GuidePlatform,
  GuideReadablePage,
  GuideResolution,
  GuideSearchHit,
  GuideSection,
  GuideTarget,
  GuideWhenEnv,
  PackedGuide,
} from "./types.ts";
