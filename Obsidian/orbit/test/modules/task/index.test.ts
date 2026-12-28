import assert from "node:assert/strict";
import { test } from "node:test";
import { TaskIndex } from "../../../src/shared/tasks.ts";

const today = "2026-12-20";
const task = (key: `task:${string}`) => ({
  key, title: key, parent: null, beforeMove: null, project: null, status: "todo" as const, rank: "", due: null, start: null, related: [], prerequisites: [],
});

test("one pass indexes ten thousand tasks, both ends of ties and the project through a deleted level", t => {
  const rows = Array.from({ length: 10_000 }, (_, i) => ({
    ...task(`task:${i}`), parent: i ? "task:gone" as const : null,
    related: i === 3 ? ["task:1" as const] : [], prerequisites: i === 2 ? ["task:1" as const] : [],
  }));
  let passes = 0, deleted = 0;
  const begin = performance.now();
  const index = new TaskIndex({ *[Symbol.iterator]() { passes++; yield* rows; } }, {
    today, deleted: () => { deleted++; return { key: "task:gone", parent: "task:0", project: "project:book", beforeMove: null }; },
  });
  assert.deepEqual(index.parents("task:2"), ["task:0"]);
  assert.equal(index.project("task:2"), "project:book");
  assert.equal(index.children.get("task:0")?.length, rows.length - 1);
  assert.deepEqual(index.dependents.get("task:1"), ["task:2"]);
  assert.deepEqual([...index.related.get("task:1")!], ["task:3"]);
  assert.deepEqual([passes, deleted], [1, 1]);
  const middle = performance.now();
  assert.equal(index.ready.has("task:0"), true);
  assert.equal(index.next.has("task:0"), false);
  assert.equal(index.next.has("task:1"), true);
  assert.equal(index.ready.has("task:2"), false);
  assert.deepEqual(index.waiting("task:2"), [{ on: "prerequisite", through: null, key: "task:1", title: "task:1" }]);
  t.diagnostic(`10,000 tasks: index ${(middle - begin).toFixed(1)} ms, graph and wait ${(performance.now() - middle).toFixed(1)} ms`);
});

test("offline parent circles cut at the smallest key, keep its old project and block readiness", () => {
  const index = new TaskIndex([
    { ...task("task:b"), parent: "task:a", beforeMove: "project:two" },
    { ...task("task:a"), parent: "task:b", beforeMove: "project:one" },
  ], { today });
  assert.deepEqual(index.parents("task:a"), []);
  assert.deepEqual(index.parents("task:b"), ["task:a"]);
  assert.equal(index.project("task:b"), "project:one");
  assert.equal(index.ready.size, 0);
  assert.deepEqual(index.waiting("task:b"), [{ on: "circle", tasks: ["task:a", "task:b"] }]);
});

test("a circle whose smallest key never moved takes the project it stood in through its parent, from whichever task it is read", () => {
  const rows = [
    { ...task("task:a"), parent: "task:b" as const },
    { ...task("task:b"), parent: "task:c" as const, beforeMove: "project:alpha" as const },
    { ...task("task:c"), parent: "task:a" as const, beforeMove: "project:beta" as const },
    { ...task("task:d"), parent: "task:c" as const },
  ];
  for (let from = 0; from < rows.length; from++) {
    const index = new TaskIndex([...rows.slice(from), ...rows.slice(0, from)], { today });
    assert.deepEqual(rows.map(row => index.project(row.key)), rows.map(() => "project:alpha"));
  }
});

test("a canceled or deleted prerequisite releases a task; an unknown one does not", () => {
  const index = new TaskIndex([
    { ...task("task:a"), prerequisites: ["task:b", "task:c"] },
    { ...task("task:b"), status: "canceled" },
    { ...task("task:d"), prerequisites: ["task:x"] },
  ], { today, deleted: key => key === "task:c" ? task(key) : undefined });
  assert.deepEqual([...index.ready], ["task:a"]);
  assert.deepEqual(index.waiting("task:d"), [{ on: "not-here", through: null }]);
});

test("two conflicting records for the same key never make a task ready or change its project when reordered", () => {
  const rows = [
    { ...task("task:collision"), project: "project:book" as const },
    { ...task("task:collision"), status: "done" as const, project: "project:art" as const },
  ];
  const first = new TaskIndex(rows, { today }), reverse = new TaskIndex([...rows].reverse(), { today });
  assert.equal(first.project("task:collision"), reverse.project("task:collision"));
  assert.equal(first.ready.size + reverse.ready.size + first.next.size + reverse.next.size, 0);
});
