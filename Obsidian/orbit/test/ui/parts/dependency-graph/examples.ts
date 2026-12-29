import { createElement } from "preact";
import type { Example } from "../../../../src/ui/component.ts";
import { dependencyGraph } from "../../../../src/ui/parts/dependency-graph/dependency-graph.ts";
import { causes, few, looped, nothing, tied, type Stand } from "../../gallery/causes.ts";
import type { Task } from "../../gallery/ugly.ts";

const box = (place: string, high: string, wide: string, stand?: Stand) => { const { props } = causes(place, stand); return () => createElement("div", { class: "orbit", style: { blockSize: high, inlineSize: wide, overflow: "auto" } }, dependencyGraph<Task>(props())); };

export const examples: readonly Example[] = [
  { name: ["两百项任务里还没做完的五十八项，从现在到终点", "The 58 open ones of two hundred tasks, from now to the goals"], shows: ["tasks"], draw: box("graph-tasks", "860px", "100%") },
  { name: ["选中一项：旁边说明它在等什么、谁在等它", "One is chosen: what it waits for and what waits for it"], shows: ["chosen"], draw: box("graph-chosen", "760px", "100%", { chosen: "U-008", ties: tied() }) },
  { name: ["大的父任务收起来", "Large parents collapsed"], shows: ["parts"], draw: box("graph-parts", "760px", "100%", { depth: "parts" }) },
  { name: ["每个终点一行", "A line for each goal"], shows: ["goals"], draw: box("graph-goals", "760px", "100%", { depth: "goals" }) },
  { name: ["每个项目一行", "A line for each project"], shows: ["projects"], draw: box("graph-projects", "640px", "100%", { depth: "projects" }) },
  { name: ["十二项任务，视图之外的事是路标", "Twelve tasks; what lies outside of the view is a signpost"], shows: ["few"], draw: box("graph-few", "760px", "100%", { map: few, ties: tied() }) },
  { name: ["互相等待的任务单独写在上面", "Tasks that wait for each other stand apart on top"], shows: ["loop"], draw: box("graph-loop", "760px", "100%", { map: looped, ties: tied() }) },
  { name: ["窄处改成一行行的步骤", "Rows in a narrow place"], shows: ["narrow"], draw: box("graph-narrow", "480px", "min(360px, 100%)") },
  { name: ["还没有内容", "Nothing there yet"], shows: ["empty"], draw: box("graph-empty", "120px", "100%", { map: nothing, rows: [] }) },
];
