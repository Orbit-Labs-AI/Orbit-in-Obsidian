import assert from "node:assert/strict";
import { test } from "node:test";
import { readGraph, type GraphTask } from "../../../src/modules/graph/read.ts";

const id = (i: number) => "t-" + String(i).padStart(5, "0");

test("read 10,000 dated tasks and 20,000 prerequisites, then re-read after one task finishes", t => {
  const tasks: GraphTask[] = Array.from({ length: 10_000 }, (_, i) => ({
    id: id(i), state: "open", estimate: 1, assignees: [i % 3 ? "a" : "b"],
    prerequisites: i < 1000 ? [] : [
      id(i - 1000), id(i - 1000 + (i % 10 === 9 ? -9 : 1)),
      ...(i < 3000 ? [id(i - 1000 + (i % 10 < 8 ? 2 : -8))] : []),
    ],
  }));
  const options = {
    today: "2026-12-29", due: "2027-01-12",
    calendar: (day: string, offset: number) => new Date(Date.parse(day) + offset * 86_400_000).toISOString().slice(0, 10),
  };
  for (const changed of [false, true]) {
    if (changed) tasks[123] = { ...tasks[123]!, state: "done" };
    const cpu = process.threadCpuUsage(), start = performance.now();
    const graph = readGraph(tasks, options), plan = graph.plan(), next = graph.next();
    const wall = performance.now() - start, { user, system } = process.threadCpuUsage(cpu);
    t.diagnostic(`${changed ? "one change" : "first read"}: ${wall.toFixed(2)} ms wall, ${((user + system) / 1000).toFixed(2)} ms CPU`);
    assert.equal(graph.relations.edges.length, 20_000);
    assert.equal(graph.ready.length, 1000 - Number(changed));
    assert.equal(graph.ends.length, 1000);
    assert.equal(plan.chain.length, 10);
    assert.equal(plan.expectedEnd, "2027-01-07");
    assert.equal(next.length, 1000 - Number(changed));
    assert.ok(graph.task(id(1234))!.goals.length > 0);
    assert.equal(graph.task(id(1123))!.waitingFor.some(w => w.id === id(123)), !changed);
  }
});

test("a 10,000-task chain and the same chain closed by a merge need no recursive traversal", () => {
  const tasks: GraphTask[] = Array.from({ length: 10_000 }, (_, i) => ({
    id: id(i), state: "open", prerequisites: i ? [id(i - 1)] : [],
  }));
  const graph = readGraph(tasks, { today: "2026-12-29" });
  assert.equal(graph.plan().chain.length, 10_000);
  assert.deepEqual(graph.task(id(9999))?.roots, [id(0)]);
  assert.deepEqual(graph.task(id(0))?.goals, [id(9999)]);
  assert.equal(graph.relations.refusal("blocks", id(9999), id(0))?.path.length, 10_001);
  tasks[0] = { ...tasks[0]!, prerequisites: [id(9999)] };
  const merged = readGraph(tasks, { today: "2026-12-29" });
  assert.equal(merged.ready.length, 0);
  assert.equal(merged.relations.cycles.length, 1);
  assert.equal(merged.relations.cycles[0]!.path.length, 10_001);
  assert.equal(merged.plan().chain.length, 0);
});

test("looking up task(id).issues across 10,000 tasks with 5,000 issues uses an index, not a linear scan", t => {
  const tasks: GraphTask[] = Array.from({ length: 10_000 }, (_, i) => ({
    id: id(i),
    state: "open",
    due: i % 2 === 0 ? "2027-01-10" : "2027-01-05",
    prerequisites: i % 2 === 1 ? [id(i - 1)] : [],
  }));
  const graph = readGraph(tasks, { today: "2026-12-29" });
  assert.equal(graph.issues.length, 5000);
  const start = performance.now();
  let totalIssues = 0;
  for (let i = 0; i < tasks.length; i++) {
    totalIssues += graph.task(id(i))!.issues.length;
  }
  const elapsed = performance.now() - start;
  t.diagnostic(`10,000 task(id) lookups with 5,000 issues: ${elapsed.toFixed(2)} ms`);
  assert.equal(totalIssues, 10_000);
  assert.ok(elapsed < 250, `expected indexed task() lookup under 250 ms, got ${elapsed.toFixed(2)} ms`);
});
