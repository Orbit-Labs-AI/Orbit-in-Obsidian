import assert from "node:assert/strict";
import { test } from "node:test";
import { readGraph, type GraphTask } from "../../../src/modules/graph/read.ts";

const days = [
  "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-04", "2027-01-05",
  "2027-01-07", "2027-01-08", "2027-01-09", "2027-01-11", "2027-01-12", "2027-01-13",
];
const today = "2026-12-31";
function calendar(day: string, offset: number) {
  const result = days[days.findIndex(other => other >= day) + offset];
  assert.ok(result, `outside test calendar: ${day} with offset ${offset}`);
  return result;
}

function task(id: string, fields: Partial<GraphTask> = {}): GraphTask {
  return { id, state: "open", ...fields };
}

test("without lengths and dates it is only the longest open chain and names what is missing", () => {
  const graph = readGraph([
    task("a"), task("b", { prerequisites: ["a"] }), task("c", { prerequisites: ["b"] }), task("d", { estimate: 12 }),
    task("finished", { state: "done", prerequisites: ["c"] }), task("dropped", { state: "dropped" }),
  ]);
  const plan = graph.plan();
  assert.equal(plan.kind, "longestOpenChain");
  assert.deepEqual(plan.chain, ["a", "b", "c"]);
  assert.deepEqual(plan.missing, [
    { code: "estimate", ids: ["a", "b", "c"] }, { code: "start", ids: ["a", "d"] }, { code: "calendar" },
  ]);
  assert.equal(plan.expectedEnd, undefined);
  assert.equal(plan.timing.size, 0);
  assert.deepEqual(graph.plan("b").chain, ["a", "b"]);
  assert.deepEqual(graph.plan("finished").chain, []);
  assert.deepEqual(readGraph([]).plan().chain, []);
});

test("the critical path and slack use working days, crossing a year and an extra day off", () => {
  const graph = readGraph([
    task("A", { estimate: 1 }), task("B", { estimate: 2, prerequisites: ["A"] }),
    task("C", { estimate: 1, prerequisites: ["A"] }), task("D", { estimate: 1, prerequisites: ["B", "C"], due: "2027-01-06" }),
  ], { today, calendar });
  const plan = graph.plan();
  assert.equal(plan.kind, "criticalPath");
  assert.deepEqual(plan.chain, ["A", "B", "D"]);
  assert.deepEqual(plan.deciding, ["A", "B", "D"]);
  assert.deepEqual(plan.missing, []);
  assert.equal(plan.expectedEnd, "2027-01-07");
  assert.equal(plan.due, "2027-01-06");
  assert.equal(plan.margin, -1);
  assert.deepEqual(plan.timing.get("B"), { start: "2027-01-04", end: "2027-01-05", slack: 0 });
  assert.deepEqual(plan.timing.get("C"), { start: "2027-01-04", end: "2027-01-04", slack: 1 });
  assert.deepEqual(graph.plan("C").chain, ["A", "C"]);
  assert.equal(graph.plan("C").timing.get("C")?.slack, 0);
});

test("a later start can decide the end by itself, including a start inherited from a frame", () => {
  const graph = readGraph([
    task("prior", { estimate: 1 }), task("parent", { start: "2027-01-06", prerequisites: ["prior"] }),
    task("part", { parent: "parent", estimate: 1 }), task("goal", { prerequisites: ["parent"], estimate: 1 }),
  ], { today, calendar, due: "2027-01-10" });
  const plan = graph.plan();
  assert.deepEqual(plan.chain, ["part", "goal"]);
  assert.equal(plan.timing.get("prior")?.slack, 2);
  assert.equal(plan.timing.get("part")?.start, "2027-01-07");
  assert.equal(plan.expectedEnd, "2027-01-08");
  assert.equal(plan.margin, 1);
  assert.equal(graph.plan("parent").expectedEnd, "2027-01-07");
});

test("quarter days can share the same workday; a non-working deadline is not rounded forward", () => {
  const plan = readGraph([
    task("a", { start: today, estimate: 0.25 }), task("b", { estimate: 0.5, prerequisites: ["a"] }),
    task("c", { estimate: 0.5, prerequisites: ["b"], due: "2027-01-03" }),
  ], { calendar }).plan();
  assert.equal(plan.kind, "criticalPath");
  assert.equal(plan.timing.get("b")?.end, today);
  assert.equal(plan.timing.get("c")?.start, today);
  assert.equal(plan.expectedEnd, "2027-01-04");
  assert.equal(plan.margin, -0.25);
});

test("a closed frame has no remaining plan even though its unfinished parts are still on the board", () => {
  const graph = readGraph([
    task("closed", { state: "dropped" }), task("part", { parent: "closed", estimate: 1 }),
  ], { today, calendar });
  assert.deepEqual(graph.plan("closed").chain, []);
  assert.deepEqual(graph.plan().chain, ["part"]);
});

test("all tied deciding branches are named; rank then ID choose one path on every device", () => {
  const records = [
    task("a", { estimate: 1, rank: "z" }), task("b", { estimate: 1, rank: "A" }),
    task("join", { estimate: 1, prerequisites: ["a", "b"] }),
  ];
  const plan = readGraph(records, { today, calendar }).plan();
  assert.deepEqual(plan.chain, ["b", "join"]);
  assert.deepEqual(plan.deciding, ["b", "a", "join"]);
  assert.deepEqual(readGraph(records.reverse(), { today, calendar }).plan(), plan);
});

test("an unresolved circle is never a forecast, and never suppresses a sound goal elsewhere", () => {
  const graph = readGraph([
    task("a", { prerequisites: ["b"], estimate: 2 }), task("b", { prerequisites: ["a"], estimate: 1 }),
    task("c", { estimate: 1 }), task("d", { estimate: 1, prerequisites: ["c"] }),
  ], { today, calendar });
  assert.equal(graph.plan().kind, "longestOpenChain");
  assert.deepEqual(graph.plan().chain, ["c", "d"]);
  assert.deepEqual(graph.plan().missing, [{ code: "cycle", ids: ["a", "b"] }]);
  assert.equal(graph.plan("d").kind, "criticalPath");
  assert.deepEqual(graph.plan("a").chain, []);
});

test("what comes next is ordered and explained once, then filtered for a person or an agent", () => {
  const graph = readGraph([
    task("A", { assignees: ["person:a", "agent:a"] }),
    ...["x", "y", "z", "w"].map(id => task(id, { prerequisites: ["A"] })),
    task("late", { due: "2026-12-30", assignees: ["person:a"] }),
    task("soon", { due: "2027-01-05", assignees: ["agent:a"] }),
    task("plain", { assignees: ["person:b"] }),
    task("running", { state: "running", assignees: ["person:a"] }),
  ], { today, calendar });
  assert.deepEqual(graph.next(), [
    { id: "late", reasons: [{ code: "late" }] },
    { id: "soon", reasons: [{ code: "dueSoon" }] },
    { id: "A", reasons: [{ code: "deciding" }, { code: "unlocks", count: 4 }] },
    { id: "plain", reasons: [{ code: "ready" }] },
  ]);
  assert.deepEqual(graph.next("person:a").map(x => x.id), ["late", "A"]);
  assert.deepEqual(graph.next("agent:a").map(x => x.id), ["soon", "A"]);
  assert.deepEqual(graph.next("unknown"), []);
});
