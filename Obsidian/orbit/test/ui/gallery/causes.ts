import { createElement } from "preact";
import type { CausesMap, Depth, MapFault, MapFlow, MapItem, MapLine } from "../../../src/shared/graph/map.ts";
import type { DependencyGraphProps, Ties } from "../../../src/ui/causes.ts";
import { asWritten, derived, list, state, StateMark, type Child, type State, type Words } from "../../../src/ui/index.ts";
import maps from "../../shared/graph/fixtures/ugly-map.json" with { type: "json" };
import { ugly, uglyEntries, type Task } from "./ugly.ts";

const all = ugly(), tasks = new Map(all.tasks.map(task => [task.id, task])), projects = new Map(all.projects.map(({ id, name }) => [id, name]));
export const uglyMaps = maps as unknown as Record<Depth, CausesMap>;
const DEPTHS: readonly Depth[] = ["projects", "goals", "parts", "tasks"];

const after = new Map<string, string[]>();
for (const { id, blockedBy = [] } of all.tasks) for (const before of blockedBy) after.set(before, [...after.get(before) ?? [], id]);
const reach = (id: string, next: (id: string) => readonly string[]) => { const found = new Set<string>(), queue = [...next(id)]; for (const one of queue) if (!found.has(one)) { found.add(one); queue.push(...next(one)); } return found; };
const before = (id: string) => tasks.get(id)?.blockedBy ?? [], behind = (id: string) => after.get(id) ?? [];

const quiet = (words: Words, language: 0 | 1) => createElement("p", { class: "orbit", style: { color: "var(--orbit-soft)" } }, words[language]);
/** Stands in for the words of the module: the name, what it waits for and what waits for it. */
const explains = (language: () => 0 | 1) => (id: string): Child => createElement("div", { class: "orbit" },
  createElement("p", { class: "orbit", style: { fontWeight: 600 } }, tasks.get(id)?.title ?? id),
  ([[["它在等", "Waits for"], before(id)], [["等它的", "Waits for this"], behind(id)]] as const).map(([name, ids]) => [quiet(name, language()), ids.length ? ids.map(one => createElement("p", { class: "orbit" }, tasks.get(one)?.title)) : createElement("p", { class: "orbit" }, language() ? "Nothing" : "没有")]));

/** What the arrangement does with a parent that somebody collapses, just enough for the gallery. */
const collapse = (map: CausesMap, shut: ReadonlySet<string>): CausesMap => {
  if (!shut.size) return map;
  const hidden = new Map<string, string>();
  const marks = (flow: MapFlow, key: string): MapItem[] => {
    const steps = new Map<number, string[]>(), add = (step: number, id: string) => steps.set(step, [...steps.get(step) ?? [], id]);
    const look = (flow: MapFlow, from: number) => { for (const item of flow.items) { hidden.set(item.key, key); if (item.is === "task") add(item.from, item.task); else if (item.is === "bundle" || item.is === "marks") for (const id of item.tasks) add(item.from, id); else if (item.is === "frame") look(item.flow, item.from); } for (const { task } of flow.anyTime) add(from, task); };
    look(flow, 1);
    return [...steps].sort(([a], [b]) => a - b).map(([step, tasks]) => ({ is: "marks", key: `${key}:${step}`, from: step, to: step, row: 0, rows: 1, tasks }));
  };
  const walk = (flow: MapFlow): MapFlow => ({ ...flow, items: flow.items.map(item => item.is !== "frame" ? item : shut.has(item.task) && !item.collapsed ? { ...item, collapsed: true, flow: { rows: 1, items: marks(item.flow, item.key), anyTime: [] } } : { ...item, flow: walk(item.flow) }) });
  const projects = map.projects.map(project => ({ ...project, groups: project.groups.map(group => ({ ...group, flow: walk(group.flow) })) })), at = (key: string) => hidden.get(key) ?? key;
  return { ...map, projects, lines: map.lines.map(line => ({ ...line, source: at(line.source), target: at(line.target) })).filter(line => line.source !== line.target) };
};

export type Stand = { readonly depth?: Depth; readonly map?: CausesMap; readonly rows?: readonly Task[]; readonly chosen?: string; readonly ties?: Ties; readonly calls?: unknown[][] };
/** The hard workspace as causes: everything that the component asks of its caller, and what a person changes is kept. */
export const causes = (place: string, { depth = "tasks", map: own, rows = all.tasks, chosen: start, ties, calls = [] }: Stand = {}) => {
  const at = state(DEPTHS.indexOf(depth)), shut = state<ReadonlySet<string>>(new Set()), chosen: State<string | null> = state(start ?? null), kept = state(rows), language = state<0 | 1>(0);
  const near = derived(() => { const id = chosen.value; return id === null ? new Set<string>() : new Set([...reach(id, before), ...reach(id, behind)]); }), map = derived(() => collapse(own ?? uglyMaps[DEPTHS[at.value]!], shut.value)), entries = uglyEntries(place, rows);
  const facts = entries.facts.filter(fact => fact.id === "who" || fact.id === "due");
  const props = (): DependencyGraphProps<Task> => ({
    ...entries, facts, rows: kept.value, map: map.value, chosen, near, ...ties && { ties },
    project: id => id === null ? ["没有项目", "No project"] : asWritten(projects.get(id) ?? id), other: id => { const task = tasks.get(id); return { name: task?.title ?? id, ...task && { sign: createElement(StateMark, { state: task.status, words: "none" }) }, onOpen: beside => { calls.push(["open", id, beside]); } }; },
    explains: explains(() => language.value), narrow: () => list(uglyEntries(`${place}-narrow`, rows.filter(task => task.status !== "done").slice(0, 12))),
    actions: task => [{ id: "graph.open", icon: "square-arrow-out-up-right", label: ["打开", "Open"], onPress: () => { calls.push(["open", task.id, false]); } }, { id: "graph.archive", icon: "archive", label: ["归档这项任务", "Archive this task"], onPress: () => { calls.push(["archive", task.id]); } }],
    onOpen: (task, beside) => { calls.push(["open", task.id, beside]); }, onClosed: within => { calls.push(["closed", within]); },
    onCollapse: (parent, collapsed) => { calls.push(["collapse", parent, collapsed]); const next = new Set(shut.peek()); if (collapsed) next.add(parent); else next.delete(parent); shut.value = next; },
    onDepth: way => { calls.push(["depth", way]); at.value = Math.max(0, Math.min(at.peek() + way, DEPTHS.length - 1)); },
  });
  return { props, chosen, rows: kept, depth: at, calls, language };
};

type Spot = readonly [id: string, step: number, row: number];
const item = ([id, step, row]: Spot): MapItem => ({ is: "task", key: id, task: id, from: step, to: step, row, rows: 1 });
export const line = (from: string, to: string, more: Partial<MapLine> = {}): MapLine => ({ from, to, source: from, target: to, deciding: false, late: false, ...more });
/** Twelve tasks of one project: a parent as the goal, one thing outside of the view on both sides, and two that can be done at any time. */
export const few: CausesMap = {
  steps: 4, faults: [],
  projects: [{ project: "guide", closed: ["U-097", "U-098"], anyTime: [{ task: "U-123", collapsed: false, parts: [], closed: [] }, { task: "U-121", collapsed: false, parts: [], closed: [] }], groups: [{ key: "few", goals: [{ task: "U-001", row: 0, parts: { done: 3, all: 11 }, chain: ["U-006", "U-007", "U-008", "U-009"], days: 9 }], flow: { rows: 5, anyTime: [], items: [
    { is: "frame", key: "U-001", task: "U-001", collapsed: false, closed: ["U-099", "U-100", "U-101"], from: 1, to: 4, row: 0, rows: 5, flow: { rows: 4, anyTime: [], items: [
      ...([["U-006", 1, 0], ["U-007", 2, 0], ["U-008", 3, 0], ["U-009", 4, 0], ["U-010", 1, 1], ["U-011", 2, 1], ["U-012", 3, 1], ["U-013", 2, 2]] as const).map(item),
      { is: "outside", key: "before U-111", task: "U-111", side: "before", from: 1, to: 1, row: 3, rows: 1 }, { is: "outside", key: "after U-090", task: "U-090", side: "after", from: 4, to: 4, row: 2, rows: 1 }] } }] } }] }],
  lines: [line("U-006", "U-007", { deciding: true }), line("U-007", "U-008", { deciding: true }), line("U-008", "U-009", { deciding: true, late: true }), line("U-010", "U-011"), line("U-011", "U-012"), line("U-012", "U-009"), line("U-006", "U-013"), line("U-111", "U-013", { source: "before U-111" }), line("U-013", "U-090", { target: "after U-090" }), line("U-010", "U-008")],
};
const unfinished = all.tasks.filter(task => task.status !== "done" && task.status !== "canceled");
/** So many open tasks in one project and 37 steps, each waiting for one or two of the step before: the most that a map is asked to show. */
export const crowd = (count: number, steps = 37): { readonly map: CausesMap; readonly rows: readonly Task[] } => {
  const id = (at: number) => `C-${at}`, rows = Array.from({ length: count }, (_, at): Task => { const { parent, blockedBy, ...task } = unfinished[at % unfinished.length]!; return { ...task, id: id(at), title: `${at + 1} · ${task.title}` }; });
  const lines = rows.flatMap((_, at) => at % steps === 0 ? [] : [line(id(at - 1), id(at), { deciding: at < steps, late: at % 11 === 0 }), ...at > steps && at % 3 === 0 ? [line(id(at - steps - 1), id(at))] : []]);
  return { rows, map: { steps, faults: [], lines, projects: [{ project: "guide", anyTime: [], closed: [], groups: [{ key: "crowd", goals: [{ task: id(steps - 1), row: 0, parts: { done: 0, all: 0 }, chain: rows.slice(0, steps).map(task => task.id), days: null }], flow: { rows: Math.ceil(count / steps), anyTime: [], items: rows.map((_, at) => item([id(at), at % steps + 1, Math.floor(at / steps)])) } }] }] } };
};
const loop: readonly MapFault[] = [
  { is: "loop", path: ["U-051", "U-131", "U-125", "U-051"], via: ["waitsFor", "partOf", "waitsFor"], cut: { kind: "blocks", from: "U-131", to: "U-051" } }, { is: "duplicate", task: "U-109" },
];
export const looped: CausesMap = { ...few, faults: loop };
export const nothing: CausesMap = { steps: 0, projects: [], lines: [], faults: [] };
/** Who may do everything; what is drawn or taken away is only noted. */
export const tied = (calls: unknown[][] = []): Ties => ({
  kinds: [{ kind: "blocks", label: ["先完成它", "Finish this first"], icon: "arrow-right" }, { kind: "parent", label: ["作为子任务", "As subtask"], icon: "list-tree" }, { kind: "related", label: ["关联", "Relate"], icon: "link" }],
  may: () => true, mayRemove: () => true, draw: async tie => { calls.push(["draw", tie]); return true; }, remove: async tie => { calls.push(["remove", tie]); return true; },
});
