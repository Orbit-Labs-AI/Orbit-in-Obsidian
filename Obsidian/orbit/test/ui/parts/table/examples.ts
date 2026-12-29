import { createElement } from "preact";
import { state, type Example } from "../../../../src/ui/component.ts";
import type { Fact } from "../../../../src/ui/entries.ts";
import { Button } from "../../../../src/ui/parts/button/button.ts";
import { PROJECTS, TASKS, entries, facts, type Task } from "../list/examples.ts";
import { table, type Sort } from "../../../../src/ui/parts/table/table.ts";

const more: readonly Fact<Task>[] = [
  { id: "number", name: ["编号", "Number"], width: 80, draw: task => task.id },
  { id: "waits", name: ["前置", "Waits for"], width: 260, draw: task => task.id === "T-102" ? TASKS[0]!.title : task.id === "T-108" ? TASKS[3]!.title : null },
  { id: "comments", name: ["评论", "Comments"], width: 84, end: true, draw: task => task.comments ?? null },
  { id: "part", name: ["属于", "Part of"], width: 220, draw: task => TASKS.find(one => one.id === task.parent)?.title },
  { id: "project", name: ["项目", "Project"], width: 160, draw: task => PROJECTS.find(one => one.id === task.project)?.name ?? "" },
];
const eight = [facts[1]!, more[0]!, facts[2]!, more[1]!, more[4]!, more[3]!, more[2]!, facts[3]!];
/** The owner of the rows orders them; the table only says by what. */
const ordered = (sort: Sort): readonly Task[] => { if (!sort) return TASKS; const by = (task: Task) => sort.id === "due" ? task.due ?? "9" : sort.id === "who" ? task.who ?? "" : sort.id === "state" ? task.state : task.title; return [...TASKS].sort((a, b) => by(a).localeCompare(by(b), "zh") * (sort.down ? -1 : 1)); };
const sort = state<Sort>({ id: "due", down: false }), chosen = state<ReadonlySet<string>>(new Set(["T-101", "T-108"]));
const many = Array.from({ length: 10_000 }, (_, index): Task => { const task = TASKS[index % TASKS.length]!, round = Math.floor(index / TASKS.length), of = (id: string) => `${id}.${round}`; return { ...task, id: of(task.id), title: `${round + 1} · ${task.title}`, ...task.parent ? { parent: of(task.parent) } : {} }; });
const tasks = entries("table"), wide = { ...entries("table-wide"), facts: eight }, long = { ...entries("table-long", many), facts: facts.filter(fact => fact.id !== "page") }, narrow = entries("table-narrow"), picked = entries("table-chosen", TASKS.filter(task => task.project === "guide" && task.state !== "done"));
const box = (high: string, inline: string, draw: ReturnType<typeof table>) => createElement("div", { class: "orbit", style: { maxBlockSize: high, inlineSize: inline, overflow: "auto" } }, draw);

export const examples: readonly Example[] = [
  { name: ["一张任务表，按截止日期排序", "Tasks in a table, ordered by their due date"], shows: ["rest", "sorted"], draw: () => table<Task>({ ...tasks, rows: ordered(sort.value), sort }) },
  { name: ["八列放不下，横向滚动，标题不动", "Eight columns need more room: it scrolls sideways, the title stays"], shows: ["wide", "cut"], draw: () => table<Task>(wide) },
  { name: ["可以多选", "Several can be chosen"], shows: ["chosen"], draw: () => table<Task>({ ...picked, chosen }) },
  { name: ["一万行，在 400 像素高的地方", "Ten thousand rows in a place 400 pixels high"], shows: ["long"], draw: () => box("400px", "100%", table<Task>(long)) },
  { name: ["在侧边栏里是列表", "In a sidebar it is a list"], shows: ["narrow"], draw: () => box("420px", "min(340px, 100%)", table<Task>(narrow)) },
  { name: ["还没有内容", "Nothing there yet"], shows: ["empty"], draw: () => table<Task>({ ...entries("table-none", []), empty: createElement(Button, { label: ["新建第一项任务", "Create the first task"], icon: "plus", onPress: () => {} }) }) },
];
