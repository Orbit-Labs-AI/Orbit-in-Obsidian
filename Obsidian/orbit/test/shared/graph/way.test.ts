import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { assertSteps, countSteps } from "../../kit/count-steps.ts";
import { test } from "node:test";
import { readGraph, type GraphTask } from "../../../src/shared/graph/read.ts";
import { wayOf } from "../../../src/shared/graph/way.ts";

const today = "2027-01-02";

type FixtureTask = {
  readonly id: string;
  readonly parent?: string;
  readonly blockedBy?: readonly string[];
  readonly related?: readonly string[];
  readonly status: string;
  readonly owner?: string;
  readonly start?: string;
  readonly due?: string;
  readonly estimate?: number;
  readonly project?: string;
};

type FixtureWorkspace = {
  readonly today: string;
  readonly tasks: readonly FixtureTask[];
};

const statuses: Readonly<Record<string, GraphTask["state"]>> = {
  todo: "open",
  backlog: "open",
  "in-progress": "running",
  "in-review": "running",
  done: "done",
  canceled: "dropped",
};

function load(name: "ugly" | "broken" | "solo"): { today: string; tasks: GraphTask[]; raw: FixtureWorkspace } {
  const raw = JSON.parse(
    readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), "utf8"),
  ) as FixtureWorkspace;
  const tasks: GraphTask[] = raw.tasks.map(t => ({
    id: t.id,
    state: (statuses[t.status] ?? t.status) as GraphTask["state"],
    ...(t.parent !== undefined ? { parent: t.parent } : {}),
    ...(t.blockedBy !== undefined ? { prerequisites: t.blockedBy } : {}),
    ...(t.related !== undefined ? { related: t.related } : {}),
    ...(t.status === "backlog" ? { planned: false } : {}),
    ...(t.status === "in-review" ? { accept: true } : {}),
    ...(t.owner !== undefined ? { assignees: [t.owner] } : {}),
    ...(t.start !== undefined ? { start: t.start } : {}),
    ...(t.due !== undefined ? { due: t.due } : {}),
    ...(t.estimate !== undefined ? { estimate: t.estimate } : {}),
  }));
  return { today: raw.today, tasks, raw };
}

function task(id: string, fields: Partial<GraphTask> = {}): GraphTask {
  return { id, state: "open", ...fields };
}

test("ugly.json without a task reads as nine rows U-006..U-014 with U-015 standing for its 19 parts beside step 2", { tags: ["graph.path-rows"] }, () => {
  const { today: day, tasks } = load("ugly");
  const read = readGraph(tasks, { today: day });
  const reversed = readGraph([...tasks].reverse(), { today: day });
  const rows = wayOf(read, null);
  assert.deepEqual(rows, wayOf(reversed, null));
  assert.deepEqual(rows, [
    { step: 1, tasks: ["U-006"], side: "here", meets: false },
    { step: 2, tasks: ["U-007", "U-015"], side: "after", meets: false },
    { step: 3, tasks: ["U-008"], side: "after", meets: false },
    { step: 4, tasks: ["U-009"], side: "after", meets: false },
    { step: 5, tasks: ["U-010"], side: "after", meets: false },
    { step: 6, tasks: ["U-011"], side: "after", meets: false },
    { step: 7, tasks: ["U-012"], side: "after", meets: false },
    { step: 8, tasks: ["U-013"], side: "after", meets: false },
    { step: 9, tasks: ["U-014"], side: "after", meets: false },
  ]);
});

test("with a focused task, wayOf shows what comes before, it, and what waits for it with exact sides", { tags: ["graph.path-rows"] }, () => {
  const { today: day, tasks } = load("ugly");
  const read = readGraph(tasks, { today: day });

  assert.deepEqual(wayOf(read, "U-009"), [
    { step: 1, tasks: ["U-006"], side: "before", meets: false },
    { step: 2, tasks: ["U-007"], side: "before", meets: false },
    { step: 3, tasks: ["U-008"], side: "before", meets: false },
    { step: 4, tasks: ["U-009"], side: "here", meets: false },
    { step: 5, tasks: ["U-010"], side: "after", meets: false },
    { step: 6, tasks: ["U-011"], side: "after", meets: false },
    { step: 7, tasks: ["U-012"], side: "after", meets: false },
    { step: 8, tasks: ["U-013"], side: "after", meets: false },
    { step: 9, tasks: ["U-014"], side: "after", meets: false },
  ]);

  assert.deepEqual(wayOf(read, "U-006")[1], { step: 2, tasks: ["U-007", "U-015"], side: "after", meets: false });

  assert.deepEqual(wayOf(read, "U-015"), [
    { step: 1, tasks: ["U-006"], side: "before", meets: false },
    { step: 2, tasks: ["U-015"], side: "here", meets: false },
  ]);

  assert.deepEqual(wayOf(read, "U-017"), [
    { step: 1, tasks: ["U-006"], side: "before", meets: false },
    { step: 2, tasks: ["U-017"], side: "here", meets: false },
  ]);

  assert.deepEqual(wayOf(read, "U-005"), [
    { step: 1, tasks: ["U-005"], side: "here", meets: false },
  ]);

  const fanout = wayOf(read, "U-056");
  assert.equal(fanout.length, 2);
  assert.deepEqual(fanout[0], { step: 1, tasks: ["U-056"], side: "here", meets: false });
  assert.equal(fanout[1]!.step, 2);
  assert.equal(fanout[1]!.tasks.length, 8);
  assert.equal(fanout[1]!.meets, false);
});

test("diamonds set meets where the next row waits for every task of this one, and parallel tracks do not", { tags: ["graph.path-rows"] }, () => {
  const { today: day, tasks } = load("ugly");
  const read = readGraph(tasks, { today: day });
  assert.deepEqual(wayOf(read, "U-093"), [
    { step: 1, tasks: ["U-090"], side: "before", meets: false },
    { step: 2, tasks: ["U-091", "U-092"], side: "before", meets: true },
    { step: 3, tasks: ["U-093"], side: "here", meets: false },
  ]);
  assert.deepEqual(wayOf(read, "U-090"), [
    { step: 1, tasks: ["U-090"], side: "here", meets: false },
    { step: 2, tasks: ["U-091", "U-092"], side: "after", meets: true },
    { step: 3, tasks: ["U-093"], side: "after", meets: false },
  ]);

  const threeWay = readGraph([
    task("a"),
    task("b", { prerequisites: ["a"] }),
    task("c", { prerequisites: ["a"] }),
    task("d", { prerequisites: ["a"] }),
    task("e", { prerequisites: ["b", "c", "d"] }),
  ], { today });
  assert.deepEqual(wayOf(threeWay, "e"), [
    { step: 1, tasks: ["a"], side: "before", meets: false },
    { step: 2, tasks: ["b", "c", "d"], side: "before", meets: true },
    { step: 3, tasks: ["e"], side: "here", meets: false },
  ]);

  const partial = readGraph([
    task("a"),
    task("b", { prerequisites: ["a"] }),
    task("c", { prerequisites: ["a"] }),
    task("d", { prerequisites: ["a"] }),
    task("e", { prerequisites: ["b", "c"] }),
  ], { today });
  assert.equal(wayOf(partial, "a")[1]!.meets, false);

  const tracks = readGraph([
    task("root"),
    task("b1", { prerequisites: ["root"] }),
    task("b2", { prerequisites: ["root"] }),
    task("c1", { prerequisites: ["b1"] }),
    task("c2", { prerequisites: ["b2"] }),
    task("end", { prerequisites: ["c1", "c2"] }),
  ], { today });
  const trackRows = wayOf(tracks, "end");
  assert.equal(trackRows[1]!.meets, false);
  assert.equal(trackRows[2]!.meets, true);

  const parentJoin = readGraph([
    task("a"),
    task("b", { prerequisites: ["a"] }),
    task("p", { prerequisites: ["a"] }),
    task("p1", { parent: "p" }),
    task("p2", { parent: "p" }),
    task("end", { prerequisites: ["b", "p"] }),
  ], { today });
  assert.deepEqual(wayOf(parentJoin, "end"), [
    { step: 1, tasks: ["a"], side: "before", meets: false },
    { step: 2, tasks: ["b", "p"], side: "before", meets: true },
    { step: 3, tasks: ["end"], side: "here", meets: false },
  ]);
});

test("loops have no row and never leak across into tasks behind or ahead of them", { tags: ["graph.path-rows"] }, () => {
  const { today: day, tasks } = load("broken");
  const read = readGraph(tasks, { today: day });
  for (const id of ["B-001", "B-002", "B-003", "B-023", "B-054", "B-055", "B-056"]) {
    assert.deepEqual(wayOf(read, id), [], id);
  }

  const onlyLoop = readGraph([
    task("l1", { prerequisites: ["l2"] }),
    task("l2", { prerequisites: ["l1"] }),
  ], { today });
  assert.deepEqual(wayOf(onlyLoop, null), []);
  assert.deepEqual(wayOf(onlyLoop, "l1"), []);

  const sandwiched = readGraph([
    task("pre"),
    task("l1", { prerequisites: ["pre", "l2"] }),
    task("l2", { prerequisites: ["l1"] }),
    task("post", { prerequisites: ["l2"] }),
  ], { today });
  assert.deepEqual(wayOf(sandwiched, "l1"), []);
  assert.deepEqual(wayOf(sandwiched, "post"), [{ step: 1, tasks: ["post"], side: "here", meets: false }]);
  assert.deepEqual(wayOf(sandwiched, "pre"), [{ step: 1, tasks: ["pre"], side: "here", meets: false }]);
});

test("shown restricts rows to visible tasks, picks the longest visible way for null, and avoids partial parent collapse", { tags: ["graph.path-rows"] }, () => {
  const { today: day, tasks, raw } = load("ugly");
  const read = readGraph(tasks, { today: day });
  const diamondShown = new Set(["U-085", "U-090", "U-091", "U-092", "U-093"]);
  assert.deepEqual(wayOf(read, null, diamondShown), [
    { step: 1, tasks: ["U-090"], side: "here", meets: false },
    { step: 2, tasks: ["U-091", "U-092"], side: "after", meets: true },
    { step: 3, tasks: ["U-093"], side: "after", meets: false },
  ]);

  const waterLabOwn = new Set(raw.tasks.filter(t => t.project === "water-lab").map(t => t.id));
  assert.deepEqual(wayOf(read, null, waterLabOwn), [
    { step: 1, tasks: ["U-090"], side: "here", meets: false },
    { step: 2, tasks: ["U-091"], side: "after", meets: false },
    { step: 3, tasks: ["U-093"], side: "after", meets: false },
  ]);

  assert.deepEqual(wayOf(read, "U-093", new Set(["U-090", "U-091", "U-093"])), [
    { step: 1, tasks: ["U-090"], side: "before", meets: false },
    { step: 2, tasks: ["U-091"], side: "before", meets: false },
    { step: 3, tasks: ["U-093"], side: "here", meets: false },
  ]);

  assert.deepEqual(wayOf(read, "U-008", new Set(["U-006", "U-008"])), [
    { step: 1, tasks: ["U-006"], side: "before", meets: false },
    { step: 3, tasks: ["U-008"], side: "here", meets: false },
  ]);

  const partialParent = new Set(["U-006", "U-007", "U-015", "U-017", "U-018"]);
  assert.deepEqual(wayOf(read, "U-006", partialParent), [
    { step: 1, tasks: ["U-006"], side: "here", meets: false },
    { step: 2, tasks: ["U-007", "U-017", "U-018"], side: "after", meets: false },
  ]);

  const partsWithoutParent = new Set(["U-006", "U-007", ...raw.tasks.filter(t => t.parent === "U-015").map(t => t.id)]);
  const withoutParentRows = wayOf(read, "U-006", partsWithoutParent);
  assert.equal(withoutParentRows[1]!.tasks.includes("U-015"), false);
  assert.equal(withoutParentRows[1]!.tasks.length, 20);

  assert.deepEqual(wayOf(read, null, new Set()), []);
  assert.deepEqual(wayOf(read, "U-006", new Set()), []);
});

test("closed parents, partially looped parents, empty graphs, and closed focus tasks are handled cleanly", { tags: ["graph.path-rows"] }, () => {
  const closedParent = readGraph([
    task("a"),
    task("p", { state: "done", prerequisites: ["a"] }),
    task("p1", { parent: "p" }),
    task("p2", { parent: "p" }),
  ], { today });
  assert.deepEqual(wayOf(closedParent, "a"), [
    { step: 1, tasks: ["a"], side: "here", meets: false },
    { step: 2, tasks: ["p1", "p2"], side: "after", meets: false },
  ]);

  const loopedSibling = readGraph([
    task("a"),
    task("p", { prerequisites: ["a"] }),
    task("p1", { parent: "p" }),
    task("p2", { parent: "p", prerequisites: ["p3"] }),
    task("p3", { parent: "p", prerequisites: ["p2"] }),
  ], { today });
  assert.deepEqual(wayOf(loopedSibling, "a"), [
    { step: 1, tasks: ["a"], side: "here", meets: false },
    { step: 2, tasks: ["p1"], side: "after", meets: false },
  ]);

  const nested = readGraph([
    task("a"),
    task("gp", { prerequisites: ["a"] }),
    task("p1", { parent: "gp" }),
    task("p2", { parent: "gp" }),
    task("c1", { parent: "p1" }),
    task("c2", { parent: "p2" }),
  ], { today });
  assert.deepEqual(wayOf(nested, "a"), [
    { step: 1, tasks: ["a"], side: "here", meets: false },
    { step: 2, tasks: ["gp"], side: "after", meets: false },
  ]);

  assert.deepEqual(wayOf(readGraph([], { today }), null), []);
  assert.deepEqual(wayOf(readGraph([task("done", { state: "done" })], { today }), "done"), []);
  assert.deepEqual(wayOf(readGraph([task("a")], { today }), "missing"), []);
});

test("wayOf walks once through 2,000 tasks", { tags: ["graph.path-rows"] }, t => {
  const tasks: GraphTask[] = [];
  for (let i = 0; i < 2000; i += 1) {
    tasks.push(task(`T-${String(i).padStart(4, "0")}`, i % 20 === 0 ? {} : { prerequisites: [`T-${String(i - 1).padStart(4, "0")}`] }));
  }
  const read = readGraph(tasks, { today });
  const steps = countSteps(), rows = wayOf(read, null);
  assertSteps(t, steps() / tasks.length, 100, "the way through 2,000 tasks, for each task");
  assert.equal(rows.length, 20);
});
