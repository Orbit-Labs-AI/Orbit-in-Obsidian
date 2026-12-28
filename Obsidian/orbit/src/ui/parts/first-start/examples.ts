import { createElement } from "preact";
import type { Example } from "../../component.ts";
import { FirstStart } from "./first-start.ts";

const nothing = () => {};

export const examples: readonly Example[] = [
  {
    name: ["从旧版 10 个团队插件一步接管", "One-step takeover from 10 old Team plugins"],
    shows: ["takeover"],
    draw: () => createElement(FirstStart, {
      detected: "takeover",
      oldPluginCount: 10,
      oldEdition: "team",
      onComplete: nothing,
      onSkip: nothing,
    }),
  },
  {
    name: ["全新个人空间（两步，无团队与 Git 术语）", "Fresh personal workspace (2 steps, zero team jargon)"],
    shows: ["personal"],
    draw: () => createElement(FirstStart, {
      detected: "personal",
      platform: "computer",
      onComplete: nothing,
      onSkip: nothing,
    }),
  },
  {
    name: ["团队空间接入：确认身份与别名", "Team workspace setup: confirm identity and alias"],
    shows: ["team"],
    draw: () => createElement(FirstStart, {
      detected: "team",
      detectedAccount: "linche-orbit",
      onTestBanner: nothing,
      onComplete: nothing,
      onSkip: nothing,
    }),
  },
  {
    name: ["手机端 360 px：自动隐藏电脑专属 Git 选项", "Phone 360 px hiding computer-only Git options"],
    shows: ["phone"],
    draw: () => createElement("div", { class: "orbit", style: { maxWidth: "360px" } },
      createElement(FirstStart, {
        detected: "personal",
        platform: "phone",
        onComplete: nothing,
        onSkip: nothing,
      })),
  },
];
