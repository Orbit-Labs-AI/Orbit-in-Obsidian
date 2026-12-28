import assert from "node:assert/strict";
import { test } from "node:test";
import { indexTasks } from "../../../src/modules/graph/input.ts";

type Item = { id: string; parent?: string; rank?: number };
const quarantine = (id: string): Item => ({ id });

test("the same hierarchy survives reordered duplicate IDs, absent parents, self-links and parent circles", () => {
  const tasks: Item[] = [
    { id: "a", parent: "b" }, { id: "b", parent: "c", rank: -1 }, { id: "c", parent: "a" },
    { id: "d", parent: "c" }, { id: "d", parent: "missing" }, { id: "e", parent: "absent" },
    { id: "x", parent: "x" }, { id: "y", parent: "d" }, { id: "" },
  ];
  const read = (rows: Item[]) => indexTasks(rows, quarantine, (a, b) => (a.rank ?? 0) - (b.rank ?? 0));
  const result = read(tasks);
  assert.deepEqual(result, read(tasks.reverse()));
  assert.deepEqual(result.tasks.map(t => t.id), ["b", "a", "c", "d", "e", "x", "y"]);
  assert.deepEqual(result.tasks[result.index.get("d")!], { id: "d" });
  assert.deepEqual([...result.parents], [2, -1, 1, -1, -1, -1, 3]);
  assert.deepEqual([...result.detached], [1, 5]);
  assert.deepEqual([...result.duplicates], ["d"]);
  assert.deepEqual([...result.missing], [[4, "absent"]]);
  assert.deepEqual(result.circles, [["a", "b", "c", "a"], ["x", "x"]]);
});

test("the smallest ID breaks a 10,000-part parent loop without recursion", () => {
  const tasks = Array.from({ length: 10_000 }, (_, i) => ({ id: String(i), parent: String((i + 1) % 10_000) }));
  const graph = indexTasks<Item>(tasks, quarantine);
  assert.equal(graph.parents[graph.index.get("0")!], -1);
  assert.equal(graph.circles[0]!.length, tasks.length + 1);
});
