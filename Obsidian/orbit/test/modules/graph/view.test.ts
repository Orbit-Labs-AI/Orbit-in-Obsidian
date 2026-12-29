import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { boardLayouts, boardModule } from "../../../src/contracts/board.ts";
import { graphModule, openGraph } from "../../../src/contracts/graph.ts";
import { createTask, tasks as taskRecords, updateTask, type Assignee, type Task, type TaskKey } from "../../../src/contracts/task.ts";
import { switchModule, type Module } from "../../../src/kernel/index.ts";
import { arrangeMap, goalsOf } from "../../../src/modules/graph/map/arrange.ts";
import { describeTask, impactWords } from "../../../src/modules/graph/map/explain.ts";
import { looseCount, readKept, resolveOpen, stepBack, stepIntoGoal, writeKept } from "../../../src/modules/graph/map/open.ts";
import { emptyGraph } from "../../../src/modules/graph/map/sentence.ts";
import { wayOf } from "../../../src/shared/graph/way.ts";
import { taskReading } from "../../../src/shared/tasks.ts";
import type { Keep } from "../../../src/ui/index.ts";
import { assertSteps, countSteps } from "../../kit/count-steps.ts";
import { Device, World } from "../../kit/world/world.ts";
import { boardOn } from "../board/stand.ts";
import { taskModules } from "../task/fixture.ts";

interface FixtureTask {
  readonly id: string;
  readonly title: string;
  readonly status: string;
  readonly parent?: string;
  readonly project?: string;
  readonly owner?: string;
  readonly start?: string;
  readonly due?: string;
  readonly estimate?: number;
  readonly blockedBy?: readonly string[];
  readonly related?: readonly string[];
}
interface FixtureFile {
  readonly today: string;
  readonly workspace: { readonly me: string; readonly solo?: boolean };
  readonly agents: readonly { readonly id: string; readonly of: string }[];
  readonly projects: readonly { readonly id: string; readonly name: string }[];
  readonly tasks: readonly FixtureTask[];
}

function makeTask(id: string, me: string, fields: Record<string, unknown> = {}): Task {
  const stamp = { act: "a", n: 1, at: "2026-10-01T00:00:00Z", by: { person: me }, device: "d1" };
  return {
    key: `task:${id}`,
    title: id,
    description: { length: 0 },
    names: {},
    status: "todo",
    accepted: null,
    priority: "none",
    tags: [],
    parent: null,
    project: null,
    beforeMove: null,
    rank: id,
    prerequisites: [],
    related: [],
    files: [],
    home: null,
    start: null,
    due: null,
    estimate: null,
    repeat: null,
    repeatedFrom: null,
    assignees: [],
    askedBy: me,
    acceptor: null,
    editing: null,
    editors: [],
    archived: false,
    $: { revision: `r:${id}`, made: stamp, last: stamp, open: [], private: false },
    ...fields,
  } as unknown as Task;
}

function loadReading(name: "ugly" | "broken" | "solo") {
  const fixture = JSON.parse(readFileSync(new URL(`../../shared/graph/fixtures/${name}.json`, import.meta.url), "utf8")) as FixtureFile;
  const rows: Task[] = fixture.tasks.map(one => {
    const agent = fixture.agents.find(a => a.id === one.owner);
    const assignees: Assignee[] = !one.owner
      ? []
      : agent
        ? [{ to: "agent", person: agent.of, agent: agent.id }]
        : [{ to: "person", person: one.owner }];
    return makeTask(one.id, fixture.workspace.me, {
      title: one.title,
      status: one.status,
      accepted: one.status === "done" ? true : null,
      project: one.project ? `project:${one.project}` : null,
      parent: one.parent ? `task:${one.parent}` : null,
      assignees,
      start: one.start ?? null,
      due: one.due ?? null,
      estimate: one.estimate ?? null,
      prerequisites: (one.blockedBy ?? []).map(id => `task:${id}`),
      related: (one.related ?? []).map(id => `task:${id}`),
    });
  });
  const read = taskReading(rows, { today: fixture.today });
  return { fixture, read };
}

function memoryKeep(): Keep {
  const box = new Map<string, unknown>();
  return {
    read: key => box.get(key),
    write: (key, value) => { box.set(key, value); return true; },
  };
}

test("open state remembers goal, parent trail, and chosen task across unmounts and falls back cleanly", { tags: ["graph.map", "graph.collapse"] }, () => {
  const { read } = loadReading("ugly");
  const goals = goalsOf(read.graph, {
    shown: null,
    project: id => read.project(id as TaskKey),
    due: id => read.rows.get(id as TaskKey)?.due ?? null,
  });
  assert.deepEqual(goals.map(g => g.task), ["task:U-109", "task:U-001", "task:U-085", "task:U-051"]);

  const keep = memoryKeep();
  const first = resolveOpen(readKept(keep, "board/me/all/graph"), goals, read.graph);
  assert.deepEqual(first, { goal: "task:U-109", trail: [] });

  const picked = stepIntoGoal(first, "task:U-001", goals);
  assert.deepEqual(picked, { goal: "task:U-001", trail: [] });

  const inside = stepIntoGoal(picked, "task:U-015", goals);
  assert.deepEqual(inside, { goal: "task:U-015", trail: ["task:U-001"] });

  writeKept(keep, "board/me/all/graph", { ...inside, chosen: "task:U-017" });
  const restored = readKept(keep, "board/me/all/graph");
  assert.deepEqual(restored, { goal: "task:U-015", trail: ["task:U-001"], chosen: "task:U-017" });
  assert.deepEqual(resolveOpen(restored, goals, read.graph), { goal: "task:U-015", trail: ["task:U-001"] });

  const back = stepBack(inside, goals);
  assert.deepEqual(back, { goal: "task:U-001", trail: [] });

  assert.deepEqual(resolveOpen({ goal: "task:MISSING", trail: ["task:U-001"] }, goals, read.graph), { goal: "task:U-001", trail: [] });
  assert.deepEqual(resolveOpen({ goal: "task:U-001", trail: [] }, [], read.graph), { goal: null, trail: [] });
});

test("looseCount counts open standalone tasks without relations in ugly and solo workspaces", { tags: ["graph.map"] }, () => {
  const ugly = loadReading("ugly");
  const allLoose = looseCount(ugly.read, null);
  assert.ok(allLoose > 0);
  const subset = new Set<string>(["task:U-121", "task:U-001"]);
  assert.equal(looseCount(ugly.read, subset), 1);

  const solo = loadReading("solo");
  assert.ok(looseCount(solo.read, null) >= 0);
  const emptyNode = emptyGraph({ loose: 3, faults: [], onList: () => {} });
  assert.ok(emptyNode !== null);
});

test("describeTask reports three hold-up counts for U-006, separates parent vs part dependents, and surfaces contradictions", { tags: ["graph.explain", "graph.contradictions"] }, () => {
  const { read } = loadReading("ugly");
  const u006 = describeTask(read, "task:U-006");
  assert.ok(u006);
  assert.equal(u006.dependents.length, 2);
  assert.equal(u006.frees.length, 20);
  assert.equal(u006.affects, 27);
  assert.ok(u006.goals.some(g => g.key === "task:U-014" || g.key === "task:U-001"));

  const u001 = describeTask(read, "task:U-001");
  assert.ok(u001 && u001.isParent);
  assert.ok(u001.faults.some(f => f.fault.is === "parent-early"));
  assert.equal(u001.faults[0]!.first, true);

  const custom = taskReading([
    makeTask("P", "me"),
    makeTask("C1", "me", { parent: "task:P" }),
    makeTask("WAIT-PARENT", "me", { prerequisites: ["task:P"] }),
    makeTask("WAIT-PART", "me", { prerequisites: ["task:C1"] }),
  ], { today: "2026-12-29" });
  const parentDesc = describeTask(custom, "task:P");
  assert.ok(parentDesc);
  assert.deepEqual(parentDesc.dependents.map(d => d.key), ["task:WAIT-PARENT"]);
  assert.deepEqual(parentDesc.partDependents.map(d => d.key), ["task:WAIT-PART"]);
  assert.deepEqual(impactWords(1, 0, 1), ["1 项直接等它。", "1 waiting directly."]);
  assert.deepEqual(impactWords(2, 1, 5), ["2 项直接等它，完成后立刻可开始 1 项，最终影响 5 项。", "2 waiting directly, 1 free at once, 5 affected in the end."]);
  assert.equal(impactWords(0, 0, 0), null);
});

test("graphModule registers graph.map on boardLayouts, graph.open targets layout graph, and disabling graph falls back to list", { tags: ["graph.map", "graph.walk"] }, async () => {
  const boardMod: Module = { of: boardModule, load: () => import("../../../src/modules/board/index.ts") };
  const graphMod: Module = { of: graphModule, load: () => import("../../../src/modules/graph/index.ts") };
  const world = new World(7);
  const orbit = await new Device(world, [...taskModules, boardMod, graphMod], "ada").open();
  await world.finish(orbit.part("board").start());
  await world.finish(orbit.part("graph").start());

  const { me } = orbit;
  const make = async (title: string, parent?: TaskKey) =>
    (await world.finish(me.call(createTask, { title, ...parent && { parent } }))).out.tasks[0] as TaskKey;

  const goal = await make("Ship the map");
  const step1 = await make("Read relations", goal);
  const step2 = await make("Draw columns", goal);
  await world.finish(me.call(updateTask, { tasks: [step2], set: { prerequisites: { add: [step1] } } }));

  const end = new AbortController();
  const stops: (() => void)[] = [];
  const board = boardOn(orbit, me, end.signal, stops, { view: { layout: "graph" } });
  await world.run();

  assert.equal(openGraph.id, "graph.open");
  assert.equal(board.layout.value, "graph");
  assert.equal(board.guest.value?.id, "graph.map");
  assert.equal(board.guest.value?.data.layout, "graph");

  const foundLayouts: string[] = [];
  const stopItems = me.items(boardLayouts, all => { foundLayouts.push(...all.map(one => one.id)); });
  assert.ok(foundLayouts.includes("graph.map"));
  stopItems();

  const read = board.tasks.value!.index;
  const listedGoals = goalsOf(read.graph, {
    shown: [...read.rows.keys()],
    project: id => read.project(id as TaskKey),
    due: id => read.rows.get(id as TaskKey)?.due ?? null,
  });
  assert.deepEqual(listedGoals.map(g => g.task), [goal]);
  const map = arrangeMap(read.graph, {
    goal,
    shown: [...read.rows.keys()],
    project: id => read.project(id as TaskKey),
    due: id => read.rows.get(id as TaskKey)?.due ?? null,
  });
  assert.equal(map.goal.steps, 2);
  assert.deepEqual(wayOf(read.graph, goal).map(r => r.step), [1, 2]);

  await world.finish(me.call(switchModule, { module: "graph", on: false, for: "person" }, { press: orbit.press() }));
  await world.run();
  assert.equal(board.layout.value, "list");
  assert.equal(board.view.value.layout, "graph");

  for (const stop of stops) stop();
  end.abort();
  assert.ok(me.get(taskRecords, goal));
});

test("opening and arranging 2,000 tasks walks through them a few times only", { tags: ["graph.map", "graph.deciding-chain"] }, t => {
  const rows: Task[] = [];
  let seq = 0;
  for (let g = 0; g < 160; g += 1) {
    const rootId = `S-${String(++seq).padStart(4, "0")}`;
    const rootKey = `task:${rootId}` as TaskKey;
    const due = `2027-${String(1 + (g % 9)).padStart(2, "0")}-${String(1 + (g % 25)).padStart(2, "0")}`;
    rows.push(makeTask(rootId, "me", { title: `Goal ${g}`, project: `project:p-${g % 8}`, due }));
    let prev: TaskKey | undefined;
    for (let k = 0; k < 11; k += 1) {
      const id = `S-${String(++seq).padStart(4, "0")}`;
      const key = `task:${id}` as TaskKey;
      const done = k < 3;
      rows.push(makeTask(id, "me", {
        title: `Task ${seq}`,
        status: done ? "done" : "todo",
        accepted: done ? true : null,
        project: `project:p-${g % 8}`,
        parent: rootKey,
        due,
        estimate: 2,
        prerequisites: !done && prev && k % 3 !== 0 ? [prev] : [],
      }));
      if (!done) prev = key;
    }
  }
  while (rows.length < 2000) {
    const id = `S-${String(++seq).padStart(4, "0")}`;
    rows.push(makeTask(id, "me", { title: `Loose ${seq}` }));
  }

  const steps = countSteps();
  const read = taskReading(rows, { today: "2026-12-29" });
  const shown = rows.filter(r => r.status !== "done").map(r => r.key);
  const goals = goalsOf(read.graph, {
    shown,
    project: id => read.project(id as TaskKey),
    due: id => read.rows.get(id as TaskKey)?.due ?? null,
  });
  const loose = looseCount(read, new Set(shown));
  const map = arrangeMap(read.graph, {
    goal: goals[0]!.task,
    shown,
    project: id => read.project(id as TaskKey),
    due: id => read.rows.get(id as TaskKey)?.due ?? null,
  });
  const narrowSteps = wayOf(read.graph, map.goal.task);
  assertSteps(t, steps(), 1_500_000, "opening the graph of 2,000 tasks");

  assert.equal(goals.length, 160);
  assert.equal(loose, 80);
  assert.ok(map.items.length > 0 && narrowSteps.length > 0);
});
