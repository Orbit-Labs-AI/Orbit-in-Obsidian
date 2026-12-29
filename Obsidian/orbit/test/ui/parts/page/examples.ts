import { createElement } from "preact";
import type { Child, Example } from "../../../../src/ui/component.ts";
import { state } from "../../../../src/ui/component.ts";
import { fill } from "../../../../src/ui/words.ts";
import { FilterChip } from "../../../../src/ui/parts/filter-chip/filter-chip.ts";
import { FootLine } from "../../../../src/ui/parts/foot-line/foot-line.ts";
import { entries, TASKS } from "../list/examples.ts";
import { list } from "../../../../src/ui/parts/list/list.ts";
import { sentence } from "../../../../src/ui/parts/sentence-pattern/sentence-pattern.ts";
import { Page } from "../../../../src/ui/parts/page/page.ts";

const layout = state("list"), many = Array.from({ length: 40 }, (_, round) => TASKS.map(task => ({ ...task, id: `${task.id}.${round}`, ...task.parent ? { parent: `${task.parent}.${round}` } : {} }))).flat();
const views = { label: ["布局", "Layout"], value: layout, options: [{ id: "today", label: ["今天", "Today"] }, { id: "list", label: ["列表", "List"] }, { id: "columns", label: ["分列", "Columns"] }] } as const;
const foot = (count: number) => createElement(FootLine, null, sentence(fill(["共 {count} 项", "{count} in all"], { count }), {}));
const box = (high: string, wide: string, draw: Child) => createElement("div", { class: "orbit", style: { blockSize: high, inlineSize: wide, containerType: "inline-size", containerName: "orbit" } }, draw);
const search = state(""), late = state(false), waits = state(false), urgent = state(true);
const page = (place: string, rows: typeof TASKS, filtered = false, margin?: Child) => createElement(Page, {
  title: ["全部任务", "All tasks"], views,
  turns: [{ id: "board", label: ["看板", "Board"], icon: "square-kanban", current: true, onPress: () => {} }, { id: "decision", label: ["决策", "Decisions"], icon: "scale", onPress: () => {} }],
  act: { label: ["新建任务", "New task"], icon: "plus", tone: "main", onPress: () => {} },
  tools: [{ id: "filter", icon: "list-filter", label: ["筛选", "Filter"], onPress: () => {} }, { id: "display", icon: "sliders-horizontal", label: ["显示", "Display"], onPress: () => {} }, { id: "inbox", icon: "inbox", label: ["收件箱", "Inbox"], count: 3, onPress: () => {} }],
  more: [{ id: "trash", icon: "trash-2", label: ["回收站", "Trash"], onPress: () => {} }],
  find: { label: ["搜索任务", "Search tasks"], value: search },
  counts: [
    filtered && createElement(FilterChip, { key: "in-effect", label: ["优先级：高", "Priority: High"], onRemove: () => {} }),
    createElement(FilterChip, { key: "late", label: ["逾期", "Overdue"], count: 2, tone: "crit", on: filtered ? urgent : late }), createElement(FilterChip, { key: "waits", label: ["在等待", "Waiting"], count: 5, on: waits }),
  ],
  foot: foot(rows.length), ...margin && { margin },
}, list(entries(place, rows)));
export const examples: readonly Example[] = [
  { name: ["一个视图", "A view"], shows: ["rest", "long"], draw: () => box("460px", "100%", page("page-list", many)) },
  { name: ["正在筛选", "A filter in effect"], shows: ["narrowed"], draw: () => box("460px", "100%", page("page-filtered", TASKS, true)) },
  { name: ["旁边还有一栏", "With a second column"], shows: ["margin"], draw: () => box("460px", "100%", page("page-margin", TASKS, false, sentence(["AlphainO 建议先整理第三篇。", "AlphainO suggests to begin with part three."], {}))) },
  { name: ["在窄处", "In a narrow place"], shows: ["narrow", "finding"], draw: () => box("460px", "min(360px, 100%)", page("page-narrow", TASKS)) },
];
