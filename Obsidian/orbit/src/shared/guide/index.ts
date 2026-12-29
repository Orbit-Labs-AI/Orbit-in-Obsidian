export { audienceWhen, guideAccess, guideOwnerFor, headingAnchor, matchesGuideWhen, type GuideAccess, type GuideWhenEnv } from "./audience.ts";
export { guideOwners } from "./book.ts";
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
  PackedGuide,
} from "./book.ts";
