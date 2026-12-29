import { createElement } from "preact";
import type { Example } from "../../../../src/ui/component.ts";
import { Path, type Step } from "../../../../src/ui/parts/path/path.ts";

const onOpen = () => {};
const project: Step = { id: "p", name: ["候鸟手册", "Guide to migratory birds"], onOpen };
const steps: readonly Step[] = [project, { id: "1", name: ["交付候鸟手册第一版给印厂", "Hand the first edition to the printer"], onOpen }, { id: "2", name: ["定稿第三章：鸻鹬类 28 个物种页", "Finish chapter three: 28 species pages"], onOpen }];
const deep: readonly Step[] = [...steps, { id: "3", name: ["勺嘴鹬物种页文字与形态图重编", "Rework text and plates of the spoon-billed sandpiper"], onOpen }, { id: "4", name: ["补齐繁殖羽与冬羽的翅长对比表", "Complete the table of wing lengths"], onOpen }];
const gone: readonly Step[] = [project, { id: "1", name: ["第二版的排期", "Schedule of the second edition"], missing: ["这项任务已归档，可以在归档里恢复。", "This task is archived and can be restored there."] }];

export const examples: readonly Example[] = [
  { name: ["写在几行子任务上面", "Above some subtasks"], shows: ["rest"], draw: () => createElement(Path, { steps }) },
  { name: ["卡片上只写项目和直接上级", "On a card only the project and the last step"], shows: ["folded"], draw: () => createElement(Path, { steps: deep, most: 1 }) },
  { name: ["窄处换行", "It wraps in a narrow place"], shows: ["long"], draw: () => createElement("div", { class: "orbit", style: { maxInlineSize: "260px" } }, createElement(Path, { steps: deep })) },
  { name: ["上级已归档", "What it belongs to is archived"], shows: ["missing"], draw: () => createElement(Path, { steps: gone }) },
];
