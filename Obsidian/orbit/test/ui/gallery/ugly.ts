import { createElement } from "preact";
import type { Entries, Fact } from "../../../src/ui/entries.ts";
import { Chip, ItemLink, PersonMark, StateMark, Time, asWritten, type ColumnsProps, type Lane, type ScheduleGroup, type ScheduleItem, type Words } from "../../../src/ui/index.ts";
import data from "./ugly.json" with { type: "json" };

export type Task = {
  readonly id: string; readonly title: string; readonly status: "backlog" | "todo" | "in-progress" | "in-review" | "done" | "canceled"; readonly priority?: "urgent" | "high" | "medium" | "low";
  readonly due?: string; readonly completed?: string; readonly project?: string; readonly parent?: string; readonly owner?: string; readonly page?: string;
  readonly comments?: number; readonly blockedBy?: readonly string[]; readonly progress?: readonly [number, number]; readonly note?: string; readonly labels?: readonly string[];
};
type Named = { readonly id: string; readonly name: string };
type Workspace = { readonly today: string; readonly workspace: { readonly me: string }; readonly people: readonly Named[]; readonly agents: readonly (Named & { readonly of: string })[]; readonly projects: readonly Named[]; readonly tasks: readonly Task[] };

/** The workspace of zone work that is hard on purpose: 200 tasks of three teams, five levels, 142 finished, names of 250 characters. */
export const ugly = () => data as unknown as Workspace;

const all = ugly(), tasks = new Map(all.tasks.map(task => [task.id, task])), who = new Map([...all.people, ...all.agents].map(one => [one.id, one.name])), agents = new Set(all.agents.map(one => one.id));
export const STATES = { backlog: ["待规划", "Backlog"], todo: ["待处理", "Planned"], "in-progress": ["进行中", "In progress"], "in-review": ["待验收", "To accept"], done: ["已完成", "Done"], canceled: ["已取消", "Canceled"] } as const satisfies Record<Task["status"], Words>;
const PRIORITY = { urgent: ["紧急", "Urgent"], high: ["高", "High"], medium: ["中", "Medium"], low: ["低", "Low"] } as const satisfies Record<NonNullable<Task["priority"]>, Words>;
const closed = (task: Task) => task.status === "done" || task.status === "canceled";
const facts: readonly Fact<Task>[] = [
  { id: "labels", name: ["标签", "Labels"], width: 120, draw: task => task.labels?.join(", ") },
  { id: "waits", name: ["等", "Waits for"], width: 200, named: true, draw: task => task.blockedBy?.map(id => tasks.get(id)!.title).join("; ") },
  { id: "page", name: ["笔记", "Note"], width: 200, draw: task => task.page && createElement(ItemLink, { title: task.page.replace(/^.*\/|\.md$/g, ""), to: "note", onOpen: () => {} }) },
  { id: "priority", name: ["优先级", "Priority"], width: 72, draw: task => task.priority && PRIORITY[task.priority] },
  { id: "state", name: ["状态", "Status"], width: 92, draw: task => STATES[task.status] },
  { id: "who", name: ["负责人", "Assignee"], width: 128, draw: task => task.owner && createElement(PersonMark, { name: who.get(task.owner)!, kind: agents.has(task.owner) ? "agent" : "person" }) },
  { id: "due", name: ["截止", "Due"], width: 168, end: true, draw: task => task.due && createElement(Time, { at: task.due, as: "due", closed: closed(task) }) },
];
const groups = [...all.projects.map(({ id, name }) => ({ id, name: asWritten(name) })), { id: "", name: ["没有项目", "No project"] as Words }];
/** All of it, declared once, for List, Table and Columns. */
export const uglyEntries = (place: string, rows: readonly Task[] = all.tasks): Entries<Task> => ({
  label: ["任务", "Tasks"], empty: ["还没有任务。", "No tasks yet."], place, rows, id: idOf, name: nameOf, facts, parent: parentOf, group: groupOf, groups, done: closed, sign: signOf, after: afterOf, belongs: belongsOf, onOpen: () => {},
});
const idOf = (task: Task) => task.id, nameOf = (task: Task) => task.title, parentOf = (task: Task) => task.parent ?? null, groupOf = (task: Task) => task.project ?? null;
const signOf = (task: Task) => createElement(StateMark, { state: task.status, share: task.progress && task.progress[0] / task.progress[1], words: "none" });
const afterOf = (task: Task) => task.comments !== undefined && createElement(Chip, { label: ["条评论", "comments"], icon: "message-square", words: "hidden", count: task.comments });
const belongsOf = (task: Task, apart: boolean): Words | null => !apart ? null : [`属于《${tasks.get(task.parent!)!.title}》`, `Part of “${tasks.get(task.parent!)!.title}”`];
const lanes: readonly Lane[] = Object.entries(STATES).map(([id, name]) => ({ id, name, sign: createElement(StateMark, { state: id as Task["status"], words: "none" }), folded: id === "done" || id === "canceled" }));
const laneOf = (task: Task) => task.status;
/** The same rows in columns: what List has, and how they are divided. */
export const uglyColumns = (place: string, rows: readonly Task[] = all.tasks): ColumnsProps<Task> => ({ ...uglyEntries(place, rows), lanes, lane: laneOf, by: "state" });

/** The 200 ugly tasks mapped directly into Schedule items and project groups. */
export const uglySchedule = (rows: readonly Task[] = all.tasks): { readonly today: string; readonly groups: readonly ScheduleGroup[]; readonly items: readonly ScheduleItem[] } => {
  const projectNames = new Map(all.projects.map(p => [p.id, p.name]));
  return {
    today: all.today,
    groups: all.projects.map(({ id, name }) => ({ id, name: asWritten(name) })),
    items: rows.map(task => ({
      id: task.id,
      number: task.id,
      title: task.title,
      due: task.due ?? null,
      state: task.status,
      done: closed(task),
      share: task.progress ? task.progress[0] / task.progress[1] : undefined,
      group: task.project,
      parent: task.parent,
      under: task.project ? projectNames.get(task.project) : undefined,
      dependsOn: task.blockedBy,
      owner: task.owner && who.has(task.owner)
        ? { name: who.get(task.owner)!, kind: task.owner === all.workspace.me ? "me" : agents.has(task.owner) ? "agent" : "person" }
        : undefined,
    })),
  };
};
