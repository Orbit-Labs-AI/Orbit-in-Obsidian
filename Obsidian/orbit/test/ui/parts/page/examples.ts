import { createElement } from "preact";
import type { Child, Example } from "../../../../src/ui/component.ts";
import { state } from "../../../../src/ui/component.ts";
import { fill } from "../../../../src/ui/words.ts";
import { Button } from "../../../../src/ui/parts/button/button.ts";
import { FootLine } from "../../../../src/ui/parts/foot-line/foot-line.ts";
import { entries, TASKS } from "../list/examples.ts";
import { list } from "../../../../src/ui/parts/list/list.ts";
import { Segmented } from "../../../../src/ui/parts/segmented/segmented.ts";
import { sentence } from "../../../../src/ui/parts/sentence-pattern/sentence-pattern.ts";
import { Toolbar } from "../../../../src/ui/parts/toolbar/toolbar.ts";
import { Page } from "../../../../src/ui/parts/page/page.ts";

const layout = state("list"), many = Array.from({ length: 40 }, (_, round) => TASKS.map(task => ({ ...task, id: `${task.id}.${round}`, ...task.parent ? { parent: `${task.parent}.${round}` } : {} }))).flat();
const tools = () => [
  createElement(Toolbar, { label: ["看板的操作", "Actions of the board"], actions: [{ id: "filter", icon: "list-filter", label: ["筛选", "Filter"], onPress: () => {} }, { id: "more", icon: "settings-2", label: ["显示", "Display"], onPress: () => {} }] }),
  createElement(Button, { label: ["新建任务", "New task"], icon: "plus", tone: "main", onPress: () => {} }),
];
const views = () => createElement(Segmented, { label: ["布局", "Layout"], value: layout, options: [{ id: "today", label: ["今天", "Today"] }, { id: "list", label: ["列表", "List"] }, { id: "columns", label: ["分列", "Columns"] }] });
const foot = (count: number) => createElement(FootLine, null, sentence(fill(["共 {count} 项", "{count} in all"], { count }), {}));
const box = (high: string, wide: string, draw: Child) => createElement("div", { class: "orbit", style: { blockSize: high, inlineSize: wide, containerType: "inline-size", containerName: "orbit" } }, draw);
const search = { label: ["搜索任务", "Search tasks"], value: state("") } as const, people = { label: ["3 人", "3 people"], icon: "users", draw: () => sentence(["林澈、顾书贤、周牧远", "Lin Che, Gu Shuxian, Zhou Muyuan"], {}) } as const;
const page = (place: string, rows: typeof TASKS, more: object = {}) => createElement(Page, { title: ["全部任务", "All tasks"], beside: ["12月29日 周二", "Tue 29 Dec"], tools: tools(), controls: [views()], foot: foot(rows.length), ...more }, list(entries(place, rows)));

export const examples: readonly Example[] = [
  { name: ["一个视图", "A view"], shows: ["rest", "long"], draw: () => box("460px", "100%", page("page-list", many)) },
  { name: ["旁边还有一栏", "With a margin"], shows: ["margin"], draw: () => box("460px", "100%", page("page-margin", TASKS, { says: sentence(["今天有 {n} 件事等你处理。", "{n} things wait for you today."], { n: ["3", "3"] }), margin: sentence(["AlphainO 正在写第三章。", "AlphainO is writing chapter three."], {}) })) },
  { name: ["在窄处", "In a narrow place"], shows: ["narrow", "finding"], draw: () => box("460px", "min(360px, 100%)", page("page-narrow", TASKS, { find: search, gathers: people })) },
];
