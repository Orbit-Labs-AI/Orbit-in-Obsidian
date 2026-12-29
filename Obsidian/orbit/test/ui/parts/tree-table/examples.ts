import { createElement } from "preact";
import { state, type Example } from "../../../../src/ui/component.ts";
import type { Words } from "../../../../src/ui/words.ts";
import { treeTable, type Column, type Move } from "../../../../src/ui/parts/tree-table/tree-table.ts";

export type Task = { readonly id: string; readonly parent: string | null; readonly title: string; readonly state: string; readonly who: string; readonly due: string };
const TITLES = ["统一插件的存储格式", "Migrate the old task pages without losing a single comment", "评论锚点在大段改写后仍然可靠", "Popout window keeps its focus", "导出 PDF 时保留脚注和交叉引用", "Inbox groups by project", "设置搜索支持拼音"];

export function tasks(count: number): readonly Task[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `t${index}`, parent: index % 10 === 0 ? null : index % 10 < 4 ? `t${index - index % 10}` : `t${index - index % 10 + 1 + index % 3}`,
    title: `${TITLES[index % TITLES.length]} ${index}`, state: ["待办", "进行中", "已完成"][index % 3]!, who: ["林", "Ada", "周"][index % 3]!, due: `2027-01-${String(1 + index % 28).padStart(2, "0")}`,
  }));
}

export const columns: readonly Column<Task>[] = [
  { id: "title", name: ["标题", "Title"], width: 320, least: 160, draw: task => task.title },
  { id: "state", name: ["状态", "State"], width: 96, draw: task => task.state },
  { id: "who", name: ["负责人", "Owner"], width: 96, draw: task => task.who },
  { id: "due", name: ["截止日期", "Due"], width: 112, draw: task => task.due },
];

/** What the owner of the rows does with a move: puts the row before another one or last below its parent. */
export function moved(rows: readonly Task[], { id, parent, before }: Move): readonly Task[] {
  const own = rows.find(row => row.id === id);
  if (!own) return rows;
  const rest = rows.filter(row => row.id !== id), at = before === null ? rest.length : rest.findIndex(row => row.id === before);
  return [...rest.slice(0, at), { ...own, parent }, ...rest.slice(at)];
}

const few = state(tasks(24)), many = state(tasks(2000)), none = state<readonly Task[]>([]);
const label: Words = ["任务", "Tasks"], empty: Words = ["还没有任务。", "No tasks yet."];
const table = (place: string, rows: typeof few, high: string, wide = "100%") => createElement("div", { class: "orbit", style: { height: high, width: wide } },
  treeTable<Task>({ label, empty, place, rows: rows.value, id: task => task.id, parent: task => task.parent, columns, onOpen: () => {}, onMove: move => { rows.value = moved(rows.peek(), move); } }));

export const examples: readonly Example[] = [
  { name: ["几行", "A few rows"], shows: ["rest"], draw: () => table("few", few, "320px") },
  { name: ["两千行", "Two thousand rows"], shows: ["long"], draw: () => table("many", many, "400px") },
  { name: ["窄处", "In a narrow place"], shows: ["narrow"], draw: () => table("narrow", few, "400px", "min(300px, 100%)") },
  { name: ["没有内容", "Nothing there"], shows: ["empty"], draw: () => table("none", none, "120px") },
];
