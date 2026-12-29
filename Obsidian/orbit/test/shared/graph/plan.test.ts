import assert from "node:assert/strict";
import { test } from "node:test";
import { readGraph, type GraphTask } from "../../../src/shared/graph/read.ts";

const days = [
  "2026-12-25", "2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-04", "2027-01-05",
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
  ], { today });
  const plan = graph.plan();
  assert.equal(plan.kind, "longestOpenChain");
  assert.deepEqual(plan.chain, ["a", "b", "c"]);
  assert.deepEqual(plan.missing, [
    { code: "estimate", ids: ["a", "b", "c"] }, { code: "calendar" },
  ]);
  assert.equal(plan.expectedEnd, undefined);
  assert.equal(plan.timing.size, 0);
  assert.deepEqual(graph.plan("b").chain, ["a", "b"]);
  assert.deepEqual(graph.plan("finished").chain, []);
  assert.deepEqual(readGraph([], { today }).plan().chain, []);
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
  ], { today, calendar }).plan();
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
    task("review", { state: "running", accept: true, assignees: ["person:b"] }),
  ], { today, calendar });
  assert.deepEqual(graph.next(), [
    { id: "late", reasons: [{ code: "late" }] },
    { id: "soon", reasons: [{ code: "dueSoon" }] },
    { id: "A", reasons: [{ code: "deciding" }, { code: "unlocks", count: 4 }] },
    { id: "running", reasons: [{ code: "going" }] },
    { id: "review", reasons: [{ code: "accept" }] },
    { id: "plain", reasons: [{ code: "ready" }] },
  ]);
  assert.deepEqual(graph.next("person:a").map(x => x.id), ["late", "A", "running"]);
  assert.deepEqual(graph.next("agent:a").map(x => x.id), ["soon", "A"]);
  assert.deepEqual(graph.next("unknown"), []);
});

test("every positive finite estimate counts and critical-path results stay independent of float rounding", () => {
  const fractional = readGraph([
    task("a", { estimate: 0.125 }),
    task("b", { estimate: 0.2, prerequisites: ["a"] }),
    task("c", { estimate: 1.2, prerequisites: ["b"] }),
  ], { today, calendar }).plan();
  assert.equal(fractional.kind, "criticalPath");
  assert.deepEqual(fractional.missing, []);
  assert.equal(fractional.expectedEnd, "2027-01-04");

  const tied = readGraph([
    task("a1", { estimate: 0.1 }),
    task("a2", { estimate: 0.2, prerequisites: ["a1"] }),
    task("b", { estimate: 0.3 }),
  ], { today, calendar, due: today }).plan();
  assert.equal(tied.kind, "criticalPath");
  assert.deepEqual(tied.deciding, ["a1", "a2", "b"]);
  assert.equal(tied.timing.get("a1")?.slack, 0);
  assert.equal(tied.timing.get("a2")?.slack, 0);
  assert.equal(tied.timing.get("b")?.slack, 0);
  assert.equal(tied.margin, 0.7);

  const tenths = Array.from({ length: 10 }, (_, i) =>
    task(`s${i}`, { estimate: 0.1, prerequisites: i ? [`s${i - 1}`] : [] }),
  );
  const fullDay = readGraph([
    ...tenths,
    task("next", { estimate: 1, prerequisites: ["s9"] }),
  ], { today, calendar, due: "2027-01-04" }).plan();
  assert.equal(fullDay.timing.get("s9")?.end, today);
  assert.equal(fullDay.timing.get("next")?.start, "2027-01-04");
  assert.equal(fullDay.expectedEnd, "2027-01-04");
  assert.equal(fullDay.margin, 0);
  assert.equal(fullDay.deciding.length, 11);

  const thirds = readGraph([
    task("t1", { estimate: 1 / 3 }),
    task("t2", { estimate: 1 / 3, prerequisites: ["t1"] }),
    task("t3", { estimate: 1 / 3, prerequisites: ["t2"] }),
  ], { today, calendar, due: today }).plan();
  assert.equal(thirds.expectedEnd, today);
  assert.equal(thirds.margin, 0);
  assert.deepEqual(thirds.deciding, ["t1", "t2", "t3"]);

  const tiny = readGraph([task("tiny", { estimate: 1e-10 })], { today, calendar }).plan();
  assert.equal(tiny.kind, "criticalPath");
  assert.equal(tiny.expectedEnd, today);
  assert.equal(tiny.timing.get("tiny")?.end, today);

  const slackClean = readGraph([
    task("short", { estimate: 0.1 }),
    task("long", { estimate: 0.3 }),
  ], { today, calendar }).plan();
  assert.equal(slackClean.timing.get("short")?.slack, 0.2);

  const invalid = readGraph([
    task("zero", { estimate: 0 }),
    task("neg", { estimate: -1 }),
    task("nan", { estimate: Number.NaN }),
    task("inf", { estimate: Number.POSITIVE_INFINITY }),
  ], { today, calendar }).plan();
  assert.equal(invalid.kind, "longestOpenChain");
  assert.deepEqual(invalid.missing, [{ code: "estimate", ids: ["inf", "nan", "neg", "zero"] }]);
});

test("a done task with a missing prerequisite does not poison plan(); running tasks and dropped parents ignore future starts", () => {
  const doneMissing = readGraph([
    task("done", { state: "done", prerequisites: ["ghost"] }),
    task("open", { estimate: 1 }),
  ], { today, calendar });
  assert.equal(doneMissing.plan().kind, "criticalPath");
  assert.deepEqual(doneMissing.plan().missing, []);

  const running = readGraph([
    task("run", { state: "running", start: "2027-01-11", estimate: 1 }),
  ], { today, calendar }).plan();
  assert.equal(running.timing.get("run")?.start, today);
  assert.equal(running.expectedEnd, today);

  const runningParent = readGraph([
    task("rp", { state: "running", start: "2027-01-11" }),
    task("part", { parent: "rp", estimate: 1 }),
  ], { today, calendar }).plan();
  assert.equal(runningParent.kind, "criticalPath");
  assert.equal(runningParent.timing.get("part")?.start, today);
  assert.equal(runningParent.expectedEnd, today);

  const droppedParent = readGraph([
    task("dp", { state: "dropped", start: "2027-01-11", prerequisites: ["ghost"] }),
    task("part", { parent: "dp", estimate: 1 }),
  ], { today, calendar }).plan();
  assert.equal(droppedParent.kind, "criticalPath");
  assert.equal(droppedParent.timing.get("part")?.start, today);
  assert.equal(droppedParent.expectedEnd, today);
});

test("overdue deadlines before today compute exact negative working-day margins", () => {
  const overdueOrigin = "2027-01-04";
  const threeBack = readGraph([task("a", { estimate: 1, due: "2026-12-29" })], { today: overdueOrigin, calendar }).plan();
  assert.equal(threeBack.margin, -3);
  const oneBack = readGraph([task("a", { estimate: 1, due: "2026-12-31" })], { today: overdueOrigin, calendar }).plan();
  assert.equal(oneBack.margin, -1);
  const weekendDue = readGraph([task("a", { estimate: 1, due: "2027-01-02" })], { today: overdueOrigin, calendar }).plan();
  assert.equal(weekendDue.margin, -1);
});

test("next() breaks ties by earlier due date within the same urgency band and by higher unlocks count", () => {
  const graph = readGraph([
    task("a-late-later", { due: "2026-12-30" }),
    task("z-late-earlier", { due: "2026-12-29" }),
    task("a-soon-later", { due: "2027-01-05" }),
    task("z-soon-earlier", { due: "2027-01-04" }),
    task("a-few"),
    task("f1", { prerequisites: ["a-few"] }),
    task("z-many"),
    task("m1", { prerequisites: ["z-many"] }),
    task("m2", { prerequisites: ["z-many"] }),
    task("m3", { prerequisites: ["z-many"] }),
    task("long1"),
    task("long2", { prerequisites: ["long1"] }),
    task("long3", { prerequisites: ["long2"] }),
  ], { today, calendar });
  assert.deepEqual(
    graph.next().map(x => x.id),
    ["z-late-earlier", "a-late-later", "z-soon-earlier", "a-soon-later", "long1", "z-many", "a-few"],
  );
});

test("reaching a year without holiday tables says so and calls no calendar day certain", () => {
  const graph = readGraph([
    task("a", { estimate: 2 }),
    task("b", { prerequisites: ["a"], estimate: 2 }),
  ], {
    today: "2027-12-30",
    calendar: (day, offset) => new Date(Date.parse(day + "T00:00:00Z") + offset * 86_400_000).toISOString().slice(0, 10),
    missingYears: (_, offset) => offset >= 2 ? [2028] : [],
  });
  const plan = graph.plan();
  assert.equal(plan.kind, "longestOpenChain");
  assert.equal(plan.expectedEnd, undefined);
  assert.equal(plan.margin, undefined);
  assert.equal(plan.timing.size, 0);
  assert.deepEqual(plan.missing, [{ code: "holidays", years: [2028] }]);
  assert.deepEqual(graph.chain(), { tasks: ["a", "b"], days: 4 });
});
