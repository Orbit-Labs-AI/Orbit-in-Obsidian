import { collection, flag, give, list, one, operation, service, shape, signal, text, way, whole, writes, type Of } from "../kernel/index.ts";
import { guideTop, openGuide } from "./system-reader.ts";

const steps = "system.getting-started-guide", tour = "system.interface-tour";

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
/** Said when a tour begins and when it ends, so that nothing restarts Orbit in between. */
export const touring = signal<Pick<TourStatus, "active">>({ id: "system.touring", feature: tour, name: { zh: "导览开始或结束", en: "The tour begins or ends" } });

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
  signals: [touring],
  gives: [firstSteps, startWay],
} as const;
