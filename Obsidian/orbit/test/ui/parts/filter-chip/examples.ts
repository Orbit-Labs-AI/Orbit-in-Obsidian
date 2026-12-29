import { createElement } from "preact";
import { state, type Child, type Example } from "../../../../src/ui/component.ts";
import { FilterChip } from "../../../../src/ui/parts/filter-chip/filter-chip.ts";

const overdue = state(true), waiting = state(false), accept = state(false), left = state(["project", "person"]);
const line = (...kids: Child[]) => createElement("div", { class: "orbit", style: { display: "flex", flexWrap: "wrap", gap: "2px 6px" } }, kids);
const words = { project: ["项目：候鸟手册", "Project: Shorebird guide"], person: ["负责人：我", "Assignee: you"] } as const;

export const examples: readonly Example[] = [
  { name: ["看板上方：一眼看到要处理的，按一下只看它们", "Above the board: what needs somebody, and a press shows only that"], shows: ["on", "rest"], draw: () => line(
    createElement(FilterChip, { label: ["逾期", "Overdue"], count: 1, on: overdue, tone: "crit" }),
    createElement(FilterChip, { label: ["等待", "Waiting"], count: 5, on: waiting, tone: "warn" }),
    createElement(FilterChip, { label: ["待验收", "To accept"], count: 2, on: accept })) },
  { name: ["正在起作用的条件", "Filters in effect"], shows: ["removable"], draw: () => line(
    ...left.value.map(id => createElement(FilterChip, { key: id, label: words[id as "project"], onRemove: () => { left.value = left.peek().filter(other => other !== id); } })),
    left.value.length === 0 && createElement(FilterChip, { label: ["按一下，再放回来", "Press to bring them back"], onRemove: () => { left.value = ["project", "person"]; } })) },
];
