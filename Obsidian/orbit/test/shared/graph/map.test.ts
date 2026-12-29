import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { CausesMap, MapGoal } from "../../../src/shared/graph/map.ts";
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

test("the three fixtures of the hard workspace hold every item in its step and every line strictly to the right", { tags: ["graph.map"] }, () => {
  const ugly = json("ugly"), fixture = json("ugly-map") as { goals: MapGoal[]; maps: Record<string, CausesMap> };
  const state = { done: "done", canceled: "dropped", "in-progress": "running", "in-review": "running" } as const;
  const read = readGraph(ugly.tasks.map((one: { id: string; status: string; parent?: string; blockedBy?: string[]; estimate?: number; due?: string }) => ({
    id: one.id, state: state[one.status as keyof typeof state] ?? "open", ...one.parent && { parent: one.parent },
    prerequisites: one.blockedBy ?? [], ...one.estimate && { estimate: one.estimate }, ...one.due && { due: one.due },
  })), { today });
  assert.deepEqual(fixture.goals.map(goal => goal.task), ["U-109", "U-001", "U-085", "U-051"]);
  assert.deepEqual(Object.keys(fixture.maps).sort(), ["U-001", "U-015", "U-109"]);
  for (const [goalId, map] of Object.entries(fixture.maps)) {
    assert.equal(map.goal.task, goalId);
    const chain = read.chain(goalId);
    assert.deepEqual([map.chain, map.goal.days, map.goal.steps], [chain.tasks, chain.days, read.steps(goalId)!.to], goalId);
    const byKey = new Map(map.items.map(item => [item.key, item]));
    assert.equal(byKey.size, map.items.length);
    const cells = new Set<string>();
    const stepsUsed = [...new Set(map.items.map(item => item.step))].sort((a, b) => a - b);
    for (const item of map.items) {
      const cell = `${item.column},${item.row}`;
      assert.ok(!cells.has(cell), `${goalId} overlap at ${cell}`);
      cells.add(cell);
      assert.equal(item.column, stepsUsed.indexOf(item.step), `${goalId} ${item.key}`);
      if (item.is === "task") assert.equal(item.step, read.steps(item.task)!.to, item.key);
      if (item.is === "parent") assert.equal(item.step, read.steps(item.task)!.to, item.key);
      if (item.is === "more") for (const id of item.tasks) assert.equal(item.step, read.steps(id)!.to, id);
      if (item.is === "goal") assert.equal(item.step, read.steps(item.task)!.to + 1, item.key);
    }
    for (const line of map.lines) {
      const source = byKey.get(line.source), target = byKey.get(line.target);
      assert.ok(source && target && source.step < target.step && source.column < target.column, `${goalId} ${line.source} -> ${line.target}`);
    }
  }
  assert.equal(fixture.maps["U-001"]!.lines.some(line => line.from === "U-014" && line.to === "U-001" && line.late && line.deciding), true);
  assert.equal(fixture.maps["U-109"]!.lines.some(line => line.from === "U-114" && line.to === "U-109" && line.late && line.deciding), true);
  assert.equal(fixture.maps["U-015"]!.goal.late, false);
});

test("the way to a goal stays whole when a late start day decides its end, and is counted in days only where every task before it has an estimate", { tags: ["graph.deciding-chain"] }, () => {
  const days = (day: string, offset: number) => new Date(Date.parse(day) + offset * 86_400_000).toISOString().slice(0, 10);
  const long = [{ ...task("a"), estimate: 1 }, { ...task("b", ["a"]), estimate: 2 }, { ...task("c", ["b"]), estimate: 1, start: "2027-02-01" }, { ...task("x"), estimate: 3 }, task("y", ["x"])];
  const read = readGraph(long, { today, calendar: days });
  assert.deepEqual([read.plan("c").chain, read.chain("c")], [["c"], { tasks: ["a", "b", "c"], days: 4 }]);
  assert.deepEqual([read.chain("y"), read.chain(), read.chain("nowhere")], [{ tasks: ["x", "y"], days: null }, { tasks: ["a", "b", "c"], days: null }, { tasks: [], days: null }]);
  assert.deepEqual(readGraph([{ ...task("a", ["b"]), estimate: 1 }, { ...task("b", ["a"]), estimate: 1 }, { ...task("c", ["a"]), estimate: 1 }], { today }).chain(), { tasks: [], days: null });
});
