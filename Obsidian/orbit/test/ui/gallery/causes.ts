import { createElement } from "preact";
import type { CausesMap, MapFault, MapGoal, MapItem, MapLine } from "../../../src/shared/graph/map.ts";
import type { DependencyGraphProps, Ties } from "../../../src/ui/causes.ts";
import { derived, popover, state, StateMark, type Child, type State, type Words } from "../../../src/ui/index.ts";
import fixture from "../../shared/graph/fixtures/ugly-map.json" with { type: "json" };
import { ugly, uglyEntries, type Task } from "./ugly.ts";

const all = ugly(), tasks = new Map(all.tasks.map(task => [task.id, task])), finished = fixture as unknown as { readonly goals: readonly MapGoal[]; readonly maps: Readonly<Record<string, CausesMap>> };
/** The way to each goal of the hard workspace that stands ready made: the goal of nine steps, the one that is due first, and a parent on the way to the first. */
export const uglyMaps = finished.maps, uglyGoals = finished.goals;

const after = new Map<string, string[]>();
for (const { id, blockedBy = [] } of all.tasks) for (const before of blockedBy) after.set(before, [...after.get(before) ?? [], id]);
const reach = (id: string, next: (id: string) => readonly string[]) => { const found = new Set<string>(), queue = [...next(id)]; for (const one of queue) if (!found.has(one)) { found.add(one); queue.push(...next(one)); } return found; };
const before = (id: string) => tasks.get(id)?.blockedBy ?? [], behind = (id: string) => after.get(id) ?? [];

const quiet = (words: Words, language: 0 | 1) => createElement("p", { class: "orbit", style: { color: "var(--orbit-soft)" } }, words[language]);
/** Stands in for the words of the module: the name, what it waits for and what waits for it. */
const explains = (language: () => 0 | 1) => (id: string): Child => createElement("div", { class: "orbit" },
  createElement("p", { class: "orbit", style: { fontWeight: 600 } }, tasks.get(id)?.title ?? id),
  ([[["它在等", "Waits for"], before(id)], [["等它的", "Waits for this"], behind(id)]] as const).map(([name, ids]) => [quiet(name, language()), ids.length ? ids.map(one => createElement("p", { class: "orbit" }, tasks.get(one)?.title)) : createElement("p", { class: "orbit" }, language() ? "Nothing" : "没有")]));

/** Stands in for the rows of a narrow place: step by step the names, who and when on what can be done now. */
const rowsOf = (map: CausesMap, rows: readonly Task[], language: 0 | 1): Child => {
  const { sign, facts } = uglyEntries("rows"), by = new Map(rows.map(row => [row.id, row])), columns = new Map<number, MapItem[]>();
  for (const item of [...map.items].sort((a, b) => a.column - b.column || a.row - b.row)) columns.set(item.column, [...columns.get(item.column) ?? [], item]);
  return createElement("ol", { class: "orbit", style: { display: "grid", rowGap: "14px", margin: 0, padding: 0, listStyle: "none" } }, [...columns.values()].map((items, at) => createElement("li", { class: "orbit", key: at, style: { display: "grid", gridTemplateColumns: "2.75em minmax(0, 1fr)", rowGap: "8px" } }, items.flatMap((item, index) => {
    const task = item.is === "more" ? undefined : by.get(item.task), parts = item.is === "parent" ? item.parts.all - item.parts.done : 0, shown = facts.filter(fact => fact.id === "due" && item.late || at === 0 && (fact.id === "who" || fact.id === "due"));
    return [createElement("span", { class: "orbit", style: { color: "var(--orbit-soft)", fontSize: "0.875em" } }, index ? "" : at === 0 ? ["现在", "Now"][language] : item.is === "goal" ? ["终点", "Goal"][language] : item.step), createElement("div", { class: "orbit" },
      createElement("div", { class: "orbit", style: { display: "flex", gap: "0.4375em", fontWeight: at === 0 || item.is === "goal" ? 600 : 400 } }, createElement("span", { class: "orbit", style: { flex: "none" } }, task && sign?.(task)), createElement("span", { class: "orbit" }, task?.title ?? (item.is === "more" ? [`另有 ${item.tasks.length} 项，不分先后`, `${item.tasks.length} more, in any order`][language] : ""))),
      createElement("div", { class: "orbit", style: { display: "flex", gap: "0.75em", paddingInlineStart: "1.4375em", color: "var(--orbit-soft)", fontSize: "0.875em" } }, task && shown.map(fact => createElement("span", { class: "orbit", key: fact.id, style: item.late && fact.id === "due" ? { color: "var(--orbit-crit)" } : {} }, fact.draw(task) as Child)), parts > 0 && [`${parts} 个子任务`, `${parts} subtask${parts === 1 ? "" : "s"}`][language]))];
  }))));
};

export type Stand = { readonly goal?: string; readonly map?: CausesMap | null; readonly goals?: readonly MapGoal[]; readonly rows?: readonly Task[]; readonly chosen?: string; readonly back?: string; readonly ties?: Ties; readonly calls?: unknown[][] };
/** The hard workspace as causes: everything that the component asks of its caller, and what a person changes is kept. */
export const causes = (place: string, { goal: first = "U-001", map: own, goals = uglyGoals, rows = all.tasks, chosen: start, back, ties, calls = [] }: Stand = {}) => {
  const goal = state(first), trail = state<readonly string[]>(back === undefined ? [] : [back]), chosen: State<string | null> = state(start ?? null), kept = state(rows), language = state<0 | 1>(0);
  const near = derived(() => { const id = chosen.value; return id === null ? new Set<string>() : new Set([...reach(id, before), ...reach(id, behind)]); }), map = derived(() => own === undefined ? uglyMaps[goal.value]! : own), entries = uglyEntries(place, rows);
  const facts = entries.facts.filter(fact => fact.id === "who" || fact.id === "due");
  const props = (): DependencyGraphProps<Task> => ({
    ...entries, facts, day: "due", rows: kept.value, map: map.value, goals, chosen, near, ...ties && { ties }, ...trail.value.length && { back: trail.value.at(-1)! }, loose: { count: 41, onOpen: () => { calls.push(["loose"]); } },
    other: id => { const task = tasks.get(id); return { name: task?.title ?? id, ...task && { sign: createElement(StateMark, { state: task.status, words: "none" }) }, onOpen: beside => { calls.push(["open", id, beside]); } }; },
    explains: explains(() => language.value), narrow: () => map.value && rowsOf(map.value, kept.value, language.value), empty: entries.empty,
    actions: task => [{ id: "graph.open", icon: "square-arrow-out-up-right", label: ["打开", "Open"], onPress: () => { calls.push(["open", task.id, false]); } }, { id: "graph.archive", icon: "archive", label: ["归档这项任务", "Archive this task"], onPress: () => { calls.push(["archive", task.id]); } }],
    onOpen: (task, beside) => { calls.push(["open", task.id, beside]); },
    onGoal: id => { calls.push(["goal", id]); if (own !== undefined || !uglyMaps[id]) return; if (!goals.some(goal => goal.task === id)) trail.value = [...trail.peek(), goal.peek()]; else trail.value = []; chosen.value = null; goal.value = id; },
    onBack: () => { calls.push(["back"]); const last = trail.peek().at(-1); trail.value = trail.peek().slice(0, -1); chosen.value = null; if (last !== undefined) goal.value = last; },
  });
  return { props, chosen, rows: kept, goal, calls, language };
};

const flat = { outside: false, late: false } as const;
const item = ([id, column, row]: readonly [id: string, column: number, row: number]): MapItem => ({ ...flat, is: "task", key: id, task: id, step: column + 1, column, row });
export const line = (from: string, to: string, more: Partial<MapLine> = {}): MapLine => ({ from, to, source: from, target: to, deciding: false, late: false, ...more });
const unfinished = all.tasks.filter(task => task.status !== "done" && task.status !== "canceled");
/** So many open tasks on 37 steps before one goal, each waiting for one or two of the step before: the most that a way is asked to show. */
export const crowd = (count: number, steps = 37): { readonly map: CausesMap; readonly goals: readonly MapGoal[]; readonly rows: readonly Task[] } => {
  const id = (at: number) => `C-${at}`, rows = Array.from({ length: count + 1 }, (_, at): Task => { const { parent, blockedBy, ...task } = unfinished[at % unfinished.length]!; return { ...task, id: id(at), title: `${at + 1} · ${task.title}` }; }), goal: MapGoal = { task: id(count), project: null, due: null, steps, now: Math.ceil(count / steps), parts: { done: 0, all: 0 }, days: null, late: false };
  const lines = rows.slice(0, count).flatMap((_, at) => [...at % steps === 0 ? [] : [line(id(at - 1), id(at), { deciding: at < steps, late: at % 11 === 0 }), ...at > steps && at % 3 === 0 ? [line(id(at - steps - 1), id(at))] : []], ...at % steps === steps - 1 || at === count - 1 ? [line(id(at), goal.task, { deciding: at === steps - 1 })] : []]);
  return { rows, goals: [goal], map: { goal, lines, closed: [], faults: [], chain: rows.slice(0, steps).map(task => task.id), items: [...rows.slice(0, count).map((_, at) => item([id(at), at % steps, Math.floor(at / steps)])), { ...flat, is: "goal", key: goal.task, task: goal.task, step: steps + 1, column: steps, row: 0 }] } };
};
const loop: readonly MapFault[] = [{ is: "loop", path: ["U-051", "U-131", "U-125", "U-051"], via: ["waitsFor", "partOf", "waitsFor"], cut: { kind: "blocks", from: "U-131", to: "U-051" } }];
export const looped: CausesMap = { ...uglyMaps["U-109"]!, faults: loop };
/** Who may do everything; what is drawn or taken away is only noted. */
export const tied = (calls: unknown[][] = []): Ties => ({
  kinds: [{ kind: "blocks", label: ["先完成它", "Finish this first"], icon: "arrow-right" }, { kind: "parent", label: ["作为子任务", "As subtask"], icon: "list-tree" }, { kind: "related", label: ["关联", "Relate"], icon: "link" }],
  may: () => true, mayRemove: () => true, draw: async tie => { calls.push(["draw", tie]); return true; }, remove: async tie => { calls.push(["remove", tie]); return true; },
  choose: to => popover({ title: ["等哪一项…", "Wait for…"], draw: () => createElement("p", { class: "orbit" }, tasks.get(to)?.title) }),
});
