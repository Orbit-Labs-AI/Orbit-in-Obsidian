import { createElement } from "preact";
import type { Child, Example } from "../../../../src/ui/component.ts";
import { state } from "../../../../src/ui/component.ts";
import { fill } from "../../../../src/ui/words.ts";
import { FootLine } from "../../../../src/ui/parts/foot-line/foot-line.ts";
import { entries, TASKS } from "../list/examples.ts";
import { list } from "../../../../src/ui/parts/list/list.ts";
import { sentence } from "../../../../src/ui/parts/sentence-pattern/sentence-pattern.ts";
import { Page } from "../../../../src/ui/parts/page/page.ts";

const layout = state("list"), many = Array.from({ length: 40 }, (_, round) => TASKS.map(task => ({ ...task, id: `${task.id}.${round}`, ...task.parent ? { parent: `${task.parent}.${round}` } : {} }))).flat();
const views = { label: ["布局", "Layout"], value: layout, options: [{ id: "today", label: ["今天", "Today"] }, { id: "list", label: ["列表", "List"] }, { id: "columns", label: ["分列", "Columns"] }] } as const;
const foot = (count: number) => createElement(FootLine, null, sentence(fill(["共 {count} 项", "{count} in all"], { count }), {}));
const box = (high: string, wide: string, draw: Child) => createElement("div", { class: "orbit", style: { blockSize: high, inlineSize: wide, containerType: "inline-size", containerName: "orbit" } }, draw);
const search = state("");
const page = (place: string, rows: typeof TASKS, filtered = false) => createElement(Page, {
  title: ["全部任务", "All tasks"], views,
  turns: [{ id: "board", label: ["看板", "Board"], icon: "check", onPress: () => {} }, { id: "decision", label: ["决策", "Decisions"], icon: "scale", onPress: () => {} }],
  act: { label: ["新建任务", "New task"], icon: "plus", tone: "main", onPress: () => {} },
  more: [{ id: "filter", icon: "list-filter", label: ["筛选", "Filter"], onPress: () => {} }],
  find: { label: ["搜索任务", "Search tasks"], value: search },
  ...filtered && { narrowed: { text: ["等我处理", "Waiting for me"], clear: { label: ["清除", "Clear"], onPress: () => {} } } },
  foot: foot(rows.length),
}, list(entries(place, rows)));
export const examples: readonly Example[] = [
  { name: ["一个视图", "A view"], shows: ["rest", "long"], draw: () => box("460px", "100%", page("page-list", many)) },
  { name: ["正在筛选", "A filter in effect"], shows: ["narrowed"], draw: () => box("460px", "100%", page("page-filtered", TASKS, true)) },
  { name: ["在窄处", "In a narrow place"], shows: ["narrow", "finding"], draw: () => box("460px", "min(360px, 100%)", page("page-narrow", TASKS)) },
];
