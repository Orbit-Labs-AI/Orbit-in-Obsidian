import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { depths, type CausesMap, type Depth, type MapBranch, type MapFlow, type MapItem } from "../../../src/shared/graph/map.ts";
import { readGraph, type GraphTask } from "../../../src/shared/graph/read.ts";

const today = "2026-12-29", json = (name: string) => JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), "utf8"));
const task = (id: string, prerequisites: string[] = [], parent?: string, state: GraphTask["state"] = "open"): GraphTask => ({ id, state, prerequisites, ...parent && { parent } });
const steps = (tasks: GraphTask[], ...ids: string[]) => { const read = readGraph(tasks, { today }); return ids.map(id => { const at = read.steps(id); return at && [at.from, at.to]; }); };

test("a step is one more than the longest open way before it, a parent spans its open parts, and what has ended counts for nothing", { tags: ["graph.engine"] }, () => {
  const tasks = [task("a"), task("b", ["a"]), task("p"), task("c", ["b"], "p"), task("d", [], "p"), task("e", ["p"]), task("z", [], undefined, "done"), task("f", ["z", "gone"])];
  assert.deepEqual(steps(tasks, "a", "b", "c", "d", "p", "e", "f", "z", "nowhere"), [[1, 1], [2, 2], [3, 3], [1, 1], [1, 3], [4, 4], [1, 1], undefined, undefined]);
});

test("a parent that waits holds back every part, and a part of another branch may still come first", { tags: ["graph.engine"] }, () => {
  assert.deepEqual(steps([task("a"), task("p", ["a"]), task("b", [], "p"), task("c", ["b"], "p"), task("x")], "p", "b", "c", "x"), [[2, 3], [2, 2], [3, 3], [1, 1]]);
});

test("what lies on a loop has no step, and what waits for it is counted as if the loop weren't there", { tags: ["graph.cycle-mark"] }, () => {
  assert.deepEqual(steps([task("a", ["b"]), task("b", ["a"]), task("c", ["b"]), task("d", ["c"]), task("e")], "a", "b", "c", "d", "e"), [undefined, undefined, [1, 1], [2, 2], [1, 1]]);
  const tasks = [task("p"), task("q", ["x"], "p"), task("r", [], "p"), task("x", ["p"]), task("y", ["r"])];
  assert.deepEqual(steps(tasks, "q", "x", "r", "p", "y"), [undefined, undefined, [1, 1], [1, 1], [2, 2]]);
});

const items = (flow: MapFlow): MapItem[] => flow.items.flatMap(item => item.is === "frame" ? [item, ...items(item.flow)] : [item]);
const ends = ({ task, parts }: MapBranch): string[] => parts.length ? parts.flatMap(ends) : [task];
const named = (flow: MapFlow): string[] => [...flow.anyTime.flatMap(ends), ...flow.items.flatMap(item => item.is === "frame" ? named(item.flow) : item.is === "task" ? [item.task] : item.is === "outside" ? [] : item.tasks)];

test("the finished structure of the hard workspace, with which the drawing begins, holds every open task once and in the step that the reading gives it", { tags: ["graph.map"] }, () => {
  const ugly = json("ugly"), maps = json("ugly-map") as Record<Depth, CausesMap>, state = { done: "done", canceled: "dropped", "in-progress": "running", "in-review": "running" } as const;
  const read = readGraph(ugly.tasks.map((one: { id: string; status: string; parent?: string; blockedBy?: string[]; estimate?: number }) => ({ id: one.id, state: state[one.status as keyof typeof state] ?? "open", ...one.parent && { parent: one.parent }, prerequisites: one.blockedBy ?? [], ...one.estimate && { estimate: one.estimate } })), { today });
  const leaves = read.relations.tasks.filter(({ id }) => { const one = read.task(id)!; return read.steps(id) && !(one.frame && read.relations.edges.some(edge => edge.kind === "parent" && edge.from === id && read.steps(edge.to))); }).map(one => one.id).sort();
  assert.deepEqual(Object.keys(maps).sort(), [...depths].sort());
  for (const map of Object.values(maps)) {
    const flows = map.projects.flatMap(one => one.groups.map(group => group.flow)), all = flows.flatMap(items), at = new Map(all.map(item => [item.key, item]));
    assert.deepEqual([...map.projects.flatMap(one => one.anyTime.flatMap(ends)), ...flows.flatMap(named)].sort(), leaves);
    assert.equal(at.size, all.length);
    for (const item of all) {
      if (item.is === "task" || item.is === "frame") assert.equal(item.from, read.steps(item.task)!.from, item.key);
      if (item.is === "marks" || item.is === "bundle") for (const id of item.tasks) assert.equal(item.from, read.steps(id)!.from, id);
    }
    for (const { source, target, from, to } of map.lines) assert.ok(at.has(source) && at.has(target) && read.steps(from)!.to < read.steps(to)!.from, `${from} before ${to}`);
  }
  const goals = maps.tasks.projects.flatMap(one => one.groups.flatMap(group => group.goals));
  assert.deepEqual([maps.tasks.steps, goals.map(goal => [goal.task, goal.chain.length, goal.days]).sort()], [9, [["U-001", 9, 18], ["U-051", 2, 6], ["U-085", 3, null], ["U-109", 3, null]]]);
  for (const { task, chain, days } of goals) assert.deepEqual([read.chain(task).tasks.length, read.chain(task).days], [chain.length, days], task);
});

test("the way to a goal stays whole when a late start day decides its end, and is counted in days only where every task before it has an estimate", { tags: ["graph.deciding-chain"] }, () => {
  const days = (day: string, offset: number) => new Date(Date.parse(day) + offset * 86_400_000).toISOString().slice(0, 10);
  const long = [{ ...task("a"), estimate: 1 }, { ...task("b", ["a"]), estimate: 2 }, { ...task("c", ["b"]), estimate: 1, start: "2027-02-01" }, { ...task("x"), estimate: 3 }, task("y", ["x"])];
  const read = readGraph(long, { today, calendar: days });
  assert.deepEqual([read.plan("c").chain, read.chain("c")], [["c"], { tasks: ["a", "b", "c"], days: 4 }]);
  assert.deepEqual([read.chain("y"), read.chain(), read.chain("nowhere")], [{ tasks: ["x", "y"], days: null }, { tasks: ["a", "b", "c"], days: null }, { tasks: [], days: null }]);
  assert.deepEqual(readGraph([{ ...task("a", ["b"]), estimate: 1 }, { ...task("b", ["a"]), estimate: 1 }, { ...task("c", ["a"]), estimate: 1 }], { today }).chain(), { tasks: [], days: null });
});
