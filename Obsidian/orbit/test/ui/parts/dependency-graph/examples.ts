import { createElement } from "preact";
import type { Example } from "../../../../src/ui/component.ts";
import { dependencyGraph } from "../../../../src/ui/parts/dependency-graph/dependency-graph.ts";
import { causes, looped, tied, type Stand } from "../../gallery/causes.ts";
import type { Task } from "../../gallery/ugly.ts";

const box = (place: string, high: string, wide: string, stand?: Stand) => { const { props } = causes(place, stand); return () => createElement("div", { class: "orbit", style: { blockSize: high, inlineSize: wide, overflow: "auto" } }, dependencyGraph<Task>(props())); };

export const examples: readonly Example[] = [
  { name: ["九步到交付手册：两项现在能做，中间的步骤收成一个词", "Nine steps to the handbook: two can be done now, the steps between have become a word"], shows: ["way"], draw: box("graph-way", "640px", "100%") },
  { name: ["选中一项：旁边说明它在等什么、谁在等它", "One is chosen: what it waits for and what waits for it"], shows: ["chosen"], draw: box("graph-chosen", "640px", "100%", { chosen: "U-008", ties: tied() }) },
  { name: ["走进“审校第三章”：它的十九个子任务不分先后", "Inside a parent: its nineteen subtasks in any order"], shows: ["inside"], draw: box("graph-inside", "520px", "100%", { goal: "U-015", back: "U-001" }) },
  { name: ["互相等待的任务，和解开它们的办法", "Tasks that wait for each other, and what settles it"], shows: ["loop"], draw: box("graph-loop", "560px", "100%", { map: looped, ties: tied() }) },
  { name: ["窄处改成一行行的步骤", "Rows in a narrow place"], shows: ["narrow"], draw: box("graph-narrow", "480px", "min(360px, 100%)") },
  { name: ["还没有终点", "No goal yet"], shows: ["empty"], draw: box("graph-empty", "120px", "100%", { map: null, goals: [], rows: [] }) },
];
