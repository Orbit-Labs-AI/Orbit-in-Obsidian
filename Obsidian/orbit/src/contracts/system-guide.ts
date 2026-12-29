import { checked, collection, flag, give, list, one, operation, Refusal, service, setting, shape, text, way, whole, writes, type Json, type Of } from "../kernel/index.ts";
import { canRegisterPath } from "./document.ts";
import { guideTop, openGuide } from "./system-reader.ts";

const steps = "system.getting-started-guide", tour = "system.interface-tour";

const noteText = text(512);
const guidePath = checked(noteText.json, (raw, at) => {
  const path = noteText.check(raw, at);
  if (path && (!/\.md$/i.test(path) || /[\\:\u0000-\u001f]/.test(path) || !canRegisterPath(path))) {
    throw new Refusal("invalid", { zh: "请填写仓库内 Markdown 笔记的相对路径。", en: "Enter the path of a Markdown note relative to the vault." });
  }
  return path;
});

export const guideNote = setting({
  id: "system.guide-note",
  feature: steps,
  at: "team/team-ways",
  order: 50,
  for: "team",
  level: "advanced",
  agent: "may",
  normal: "",
  name: {"zh":"团队指南笔记","en":"Team guide note"},
  what: {"zh":"指定仓库中团队自建的完整协作指南笔记路径，Orbit 内置指南中将提供直达链接。留空则仅展示内置指南。","en":"Vault note containing your team's custom guide, linked directly from Orbit's built-in guide. Leave blank to show the built-in guide only."},
  says: {"none":{"zh":"团队{没有自己的指南}，只用内置指南。","en":"The team {has no guide of its own}, only the built-in one."},"some":{"zh":"团队自己的指南是{<text>}。","en":"The team's own guide is {<text>}."}},
  words: [{"zh":"指南 手册 新手 引导 帮助 入门","en":"guide handbook onboarding help manual team docs"},{"zh":"怎么给新人加团队手册链接","en":"link team onboarding manual"}],
  when: {"workspace":"team"},
  replaces: [{ key: "team/orbit-identity/setting/guidePage", read: (old: Json) => {
    const result = guidePath.check(old);
    return result.ok ? result.value : undefined;
  } }],
  type: { ...guidePath, placeholder: { zh: "留空则只显示内置指南", en: "Leave blank to use the built-in guide" } },
});

export interface GuidePlace {
  /** Where the card stands, and on which side of it as long as there is room. */
  readonly at: HTMLElement;
  readonly side: "after" | "above" | "below";
  /** What is marked: the sign itself, or what opens the menu or the sidebar in which it lies. */
  readonly sign: HTMLElement | null;
  /** In what the sign lies, where it can't be seen itself. */
  readonly inside?: "menu" | "sidebar";
}
export interface GuideHost {
  /** Where a card about the sign with this name can stand in the first window: only what can be seen now, the best place first. */
  places(name: string): readonly GuidePlace[];
  /** The note that was open last and is still there, else the first one at the top of the vault. */
  lastNote(): string | null;
  hasNote(path: string): boolean;
  previousGuide(person: string): Promise<string | undefined>;
}
export const guideHost = service<GuideHost>("system.guide-host", {
  zh: "这里没有可以介绍的窗口。", en: "There is no window here to show around.",
}, ["system"]);

const passed = text(40, { zh: "哪一步或哪一站", en: "Which step or stop" });
export const guideProgress = collection({
  id: "system.guide-progress", feature: tour, name: { zh: "指南进度", en: "Progress in the guide" },
  place: "device", most: 1, key: { of: one(["here"]) }, fields: { seen: list(passed, 40) },
});
export const noteSeen = operation({
  id: "system.note-seen", feature: tour, does: "write", silent: true, agent: "may",
  name: { zh: "记下看过的一站", en: "Note what was seen" },
  what: { zh: "只记在这台设备上，导览下次从停下的地方继续。", en: "Kept on this device only, so that the tour goes on where it stopped." },
  input: shape({ seen: passed }), writes: [writes(guideProgress, { create: true, fields: ["seen"] })], example: { input: { seen: "board" } },
});

export const tourStatus = shape({
  active: flag({ zh: "导览是否正在进行", en: "Whether the tour is under way" }),
  seen: whole(0, 40, { zh: "看过几站", en: "How many stops were seen" }),
  total: whole(0, 40, { zh: "这里共有几站", en: "How many stops there are here" }),
});
export type TourStatus = Of<typeof tourStatus>;
export const startTour = operation({
  id: "system.start-tour", feature: tour, does: "read", agent: "may",
  name: { zh: "开始界面导览", en: "Start the tour" },
  what: { zh: "逐站介绍界面，每一站都可以试一试；从上次停下的地方继续。", en: "Points at one place after another, each of which can be tried, and goes on where it stopped." },
  input: shape({}), output: tourStatus, example: { input: {}, output: { active: true, seen: 1, total: 4 } },
});
export const firstSteps = give(guideTop, {
  id: "system.first-steps", feature: steps, order: 10,
  data: { id: "system.first-steps", name: { zh: "上手步骤", en: "First steps" }, order: 10 },
});
/** Offered on the page with which Orbit starts for the first time. */
export const startWay = way("menu", openGuide, {
  id: "system.start-guide", at: "config.start", icon: "book-open", name: { zh: "看看第一步怎么走", en: "Take the first steps" },
});

export const guideContract = {
  collections: [guideProgress],
  operations: { noteSeen, startTour },
  gives: [firstSteps, startWay],
} as const;
