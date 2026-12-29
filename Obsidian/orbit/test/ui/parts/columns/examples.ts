import { createElement } from "preact";
import { state, type Example } from "../../../../src/ui/component.ts";
import { Button } from "../../../../src/ui/parts/button/button.ts";
import { TASKS, entries, type Task } from "../list/examples.ts";
import type { Verdict } from "../../../../src/ui/entries.ts";
import { StateMark } from "../../../../src/ui/parts/state-mark/state-mark.ts";
import { columns, type ColumnsProps, type Lane, type Widths } from "../../../../src/ui/parts/columns/columns.ts";

export const lanes: readonly Lane[] = [
  { id: "backlog", name: ["待规划", "Backlog"] }, { id: "todo", name: ["待处理", "Planned"] }, { id: "in-progress", name: ["进行中", "In progress"] }, { id: "in-review", name: ["待验收", "To accept"] }, { id: "done", name: ["已完成", "Done"], folded: true },
].map(lane => ({ ...lane, name: lane.name as unknown as Lane["name"], sign: createElement(StateMark, { state: lane.id as Task["state"], words: "none" }) }));
const laneOf = (task: Task) => task.state;
/** What a move means, before it is made; or the reason why it cannot be. */
const means = (task: Task, lane: string): Verdict => {
  const open = TASKS.filter(one => one.parent === task.id && one.state !== "done").length;
  if (lane === "done" && open) return { refused: [`还有 ${open} 项子任务没有完成`, `${open} of its subtasks are not done yet`] };
  return lane === "in-review" ? ["提交，请负责人验收", "Hands it in to be accepted"] : lane === "done" ? ["标为已完成", "Marks it as done"] : [`改成“${lanes.find(one => one.id === lane)!.name[0]}”`, `Changes it to “${lanes.find(one => one.id === lane)!.name[1]}”`];
};
/** The same rows as in the list, and four things more: the columns, which one a row stands in, and what a move means and does. */
const board = (place: string, start: readonly Task[] = TASKS): (() => ColumnsProps<Task>) => {
  const rows = state(start), onMove = (task: Task, lane: string) => { rows.value = rows.peek().map(one => one.id === task.id ? { ...one, state: lane as Task["state"] } : one); }, shared = entries(place, start);
  return () => ({ ...shared, rows: rows.value, lanes, lane: laneOf, by: "state", means, onMove });
};
const late = (task: Task) => !task.due ? "none" : task.due < "2026-12-30" ? "late" : task.due < "2027-01-08" ? "soon" : "later";
const parts = [{ id: "late", name: ["逾期或明天", "Overdue or tomorrow"] }, { id: "soon", name: ["一周内", "Within a week"] }, { id: "later", name: ["以后", "Later"] }] as const;
const many = Array.from({ length: 3000 }, (_, index): Task => { const task = TASKS[index % TASKS.length]!, round = Math.floor(index / TASKS.length); return { ...task, id: `${task.id}.${round}`, title: `${round + 1} · ${task.title}`, ...task.parent ? { parent: `${task.parent}.${round}` } : {} }; });
const tasks = board("columns"), dense = board("columns-dense"), narrow = board("columns-narrow"), long = board("columns-long", many), refused = board("columns-refused"), sized = board("columns-sized"), widths = state<Widths>({ todo: 30 });
const box = (high: string, wide: string, draw: ReturnType<typeof columns>) => createElement("div", { class: "orbit", style: { blockSize: high, inlineSize: wide, overflow: "auto" } }, draw);

export const examples: readonly Example[] = [
  { name: ["一块看板：已完成的是窄条，一家在一张卡片上", "A board: what is done is a strip, a family is one card"], shows: ["rest", "strips", "family"], draw: () => box("600px", "100%", columns<Task>(tasks())) },
  { name: ["紧凑，只有名字、人和日期", "Dense: names, people and dates only"], shows: ["dense"], draw: () => box("440px", "100%", columns<Task>({ ...dense(), dense: true })) },
  { name: ["三千项，列里有小标题", "Three thousand items, with headings in the columns"], shows: ["long", "headed"], draw: () => box("520px", "100%", columns<Task>({ ...long(), part: late, parts })) },
  { name: ["在手机上一次一列；子任务没有完成，不能移到“已完成”", "One column at a time on a phone; with open subtasks it cannot go to Done"], shows: ["narrow", "refused"], draw: () => box("560px", "min(340px, 100%)", columns<Task>(narrow())) },
  { name: ["拖动两列之间的线改变列宽；双击又平分位置", "Pull the line between two columns to size them; a double click shares the room again"], shows: ["sized"], draw: () => box("600px", "100%", columns<Task>({ ...sized(), widths })) },
  { name: ["还没有内容", "Nothing there yet"], shows: ["empty"], draw: () => columns<Task>({ ...refused(), rows: [], empty: createElement(Button, { label: ["新建第一项任务", "Create the first task"], icon: "plus", onPress: () => {} }) }) },
];
