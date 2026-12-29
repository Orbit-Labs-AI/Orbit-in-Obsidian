import { command, maybe, operation, point, settingsPart, shape, text, view, type Draw, type Name, type Of, type When } from "../kernel/index.ts";

export type { When };

export const guideFeature = "system.guide-reader" as const;

export const guideTarget = shape({
  page: maybe(text(80, { zh: "指南页面", en: "Guide page" })),
  section: maybe(text(80, { zh: "章节", en: "Section" })),
});
export type GuideOpenInput = Of<typeof guideTarget>;

export interface GuideTopData {
  readonly id: string;
  readonly name?: Name;
  readonly order?: number;
}

export const guideTop = point<GuideTopData, Draw, "guide-top">({
  id: "system.guide-top",
  feature: guideFeature,
  name: { zh: "指南首页顶部", en: "Top of the guide home" },
  gives: "guide-top",
});

export const guideView = view({
  id: "system.guide-view",
  feature: guideFeature,
  name: { zh: "指南", en: "Guide" },
  icon: "book-open",
  place: "main",
  input: guideTarget,
});

export const openGuide = operation({
  id: "system.open-guide",
  feature: guideFeature,
  does: "read",
  agent: "may",
  name: { zh: "打开指南", en: "Open the guide" },
  what: { zh: "离线打开 Orbit 指南，或直接跳到指定页面和章节。", en: "Open the offline Orbit guide, or jump to a page and section." },
  input: guideTarget,
  output: shape({
    page: maybe(text(80)),
    section: maybe(text(80)),
  }),
  example: { input: {} },
});

export const guideCommand = command(openGuide, {
  icon: "book-open",
  replaces: [
    "team/orbit-identity/command/open-guide",
    "team/orbit-identity/command/start-tour",
    "personal/orbit-personal/command/open-guide",
  ],
});

export const readerPart = settingsPart({
  id: "system.guide",
  feature: guideFeature,
  at: "general/basics",
  name: { zh: "指南", en: "Guide" },
  icon: "book-open",
});

export const readerContract = {
  operations: { openGuide },
  gives: [guideView, guideCommand, readerPart],
} as const;
