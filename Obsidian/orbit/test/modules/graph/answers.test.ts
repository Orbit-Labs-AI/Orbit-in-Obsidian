import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { boardModule } from "../../../src/contracts/board.ts";
import { checkRelations, explainTask, graphModule, listNext, listSteps } from "../../../src/contracts/graph.ts";
import { createProject, type ProjectKey } from "../../../src/contracts/project.ts";
import {
  cancelTask, createTask, deleteTask, finishSeen, finishTask, moveTask, submitTask, tasks as taskRecords, updateTask,
  type Assignee, type DeletedPlace, type Task, type TaskKey,
} from "../../../src/contracts/task.ts";
import { contract, implement, type Module, type Setup } from "../../../src/kernel/index.ts";
import { Tasks } from "../../../src/modules/board/tasks.ts";
import { check, explain, nextTasks, stepsTo } from "../../../src/modules/graph/answers.ts";
import { cutOf, faultsOf, sayIssue } from "../../../src/modules/graph/says.ts";
import { untied } from "../../../src/modules/graph/ties.ts";
import { taskReading } from "../../../src/shared/tasks.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { Device as SoloDevice, World } from "../../kit/world/world.ts";
import { Device as TeamDevice, taskModules } from "../task/fixture.ts";

const boardMod: Module = { of: boardModule, load: () => import("../../../src/modules/board/index.ts") };
const graphMod: Module = { of: graphModule, load: () => import("../../../src/modules/graph/index.ts") };
const allModules: readonly Module[] = [...taskModules, boardMod, graphMod];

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

function loadFixture(name: "ugly" | "broken" | "solo"): FixtureFile {
  return JSON.parse(readFileSync(new URL(`../../shared/graph/fixtures/${name}.json`, import.meta.url), "utf8")) as FixtureFile;
}

function makeTaskRows(fixture: FixtureFile): Task[] {
  const stamp = { act: "a", n: 1, at: "2026-10-01T00:00:00Z", by: { person: fixture.workspace.me }, device: "d1" };
  return fixture.tasks.map(one => {
    const agent = fixture.agents.find(a => a.id === one.owner);
    const assignees: Assignee[] = !one.owner
      ? []
      : agent
        ? [{ to: "agent", person: agent.of, agent: agent.id }]
        : [{ to: "person", person: one.owner }];
    return {
      key: `task:${one.id}`,
      title: one.title,
      description: { length: 0 },
      names: {},
      status: one.status,
      accepted: one.status === "done" ? true : null,
      priority: "none",
      tags: [],
      parent: one.parent ? `task:${one.parent}` : null,
      project: one.project ? `project:${one.project}` : null,
      beforeMove: null,
      rank: "",
      prerequisites: (one.blockedBy ?? []).map(id => `task:${id}`),
      related: (one.related ?? []).map(id => `task:${id}`),
      files: [],
      home: null,
      start: one.start ?? null,
      due: one.due ?? null,
      estimate: one.estimate ?? null,
      repeat: null,
      repeatedFrom: null,
      assignees,
      askedBy: fixture.workspace.me,
      acceptor: null,
      editing: null,
      editors: [],
      archived: false,
      $: { revision: `r:${one.id}`, made: stamp, last: stamp, open: [], private: false },
    } as unknown as Task;
  });
}

async function seedFixture(fixture: FixtureFile) {
  const world = new World(11);
  world.now = Date.UTC(2026, 11, 29, 4, 0, 0);
  const solo = !!fixture.workspace.solo;
  const Base = solo ? SoloDevice : TeamDevice;
  class FixtureDevice extends Base {
    override setup(): Setup {
      return {
        ...super.setup(),
        workspace: { kind: solo ? "solo" : "team", name: solo ? "Solo" : "Coastal birds" },
      };
    }
  }
  const device = new FixtureDevice(world, [...allModules], fixture.workspace.me);
  const orbit = await device.open();
  await world.finish(orbit.part("task").start());
  await world.finish(orbit.part("graph").start());
  const me = orbit.me;
  const projectKeys = new Map<string, ProjectKey>();
  for (const project of fixture.projects) {
    const { out } = await world.finish(me.call(createProject, { name: project.name }));
    projectKeys.set(project.id, out.project);
  }
  const taskKeys = new Map<string, TaskKey>();
  const pending = [...fixture.tasks];
  while (pending.length) {
    const idx = pending.findIndex(one => !one.parent || taskKeys.has(one.parent));
    const one = pending.splice(idx >= 0 ? idx : 0, 1)[0]!;
    const agent = fixture.agents.find(a => a.id === one.owner);
    const assignees: Assignee[] = !one.owner
      ? []
      : agent
        ? [{ to: "agent", person: agent.of, agent: agent.id }]
        : solo
          ? []
          : [{ to: "person", person: one.owner }];
    const initialStatus = one.status === "backlog" ? "backlog" : "todo";
    const projectKey = one.project ? projectKeys.get(one.project) : undefined;
    const parentKey = one.parent ? taskKeys.get(one.parent) : undefined;
    type Day = NonNullable<Task["start"]>;
    const { out } = await world.finish(me.call(createTask, {
      title: one.title || "Untitled",
      status: initialStatus,
      ...(projectKey && { project: projectKey }),
      ...(parentKey && { parent: parentKey }),
      ...(one.start && { start: one.start as Day }),
      ...(one.due && { due: one.due as Day }),
      ...(one.estimate !== undefined && { estimate: one.estimate }),
      ...(assignees.length && { assignees }),
    }));
    taskKeys.set(one.id, out.tasks[0]!);
  }
  for (const one of fixture.tasks) {
    const key = taskKeys.get(one.id)!;
    if (one.status === "in-progress") {
      await world.finish(me.call(updateTask, { tasks: [key], status: "in-progress" }));
    } else if (one.status === "in-review") {
      await world.finish(me.call(submitTask, { tasks: [key], report: "Ready for review" }));
    }
  }
  const toFinish = fixture.tasks.filter(one => one.status === "done").map(one => taskKeys.get(one.id)!);
  const doneLeft = new Set(toFinish);
  while (doneLeft.size) {
    const readyToFinish = [...doneLeft].filter(key => {
      for (const row of me.all(taskRecords)) {
        if (row.parent === key && row.status !== "done" && row.status !== "canceled") return false;
      }
      return true;
    });
    if (!readyToFinish.length) break;
    const seen = finishSeen(readyToFinish.map(key => me.get(taskRecords, key)!));
    await world.finish(me.call(finishTask, seen.input, { ...seen.options, press: orbit.press() }));
    for (const key of readyToFinish) doneLeft.delete(key);
  }
  const toCancel = fixture.tasks.filter(one => one.status === "canceled").map(one => taskKeys.get(one.id)!);
  if (toCancel.length) {
    await world.finish(me.call(cancelTask, { tasks: toCancel }));
  }
  for (const one of fixture.tasks) {
    const key = taskKeys.get(one.id)!;
    const prereqs = (one.blockedBy ?? []).map(id => taskKeys.get(id)).filter((k): k is TaskKey => !!k);
    const rels = (one.related ?? []).map(id => taskKeys.get(id)).filter((k): k is TaskKey => !!k);
    if (prereqs.length || rels.length) {
      await world.finish(me.call(updateTask, {
        tasks: [key],
        set: {
          ...(prereqs.length && { prerequisites: { add: prereqs } }),
          ...(rels.length && { related: { add: rels } }),
        },
      }));
    }
  }
  const idOf = new Map([...taskKeys.entries()].map(([id, key]) => [key, id]));
  return { world, device, orbit, me, taskKeys, projectKeys, idOf };
}

test("ugly.json on the real kernel gives nine tasks now, three ready, 2/20/27 for U-006, 9 steps and 18 days held by U-014 for U-001, and no days for U-093", {
  tags: ["graph.engine", "graph.next", "graph.explain", "graph.deciding-chain", "graph.contradictions"],
}, async () => {
  const fixture = loadFixture("ugly");
  const { world, device, orbit, me, taskKeys, projectKeys, idOf } = await seedFixture(fixture);
  try {
    const next = (await world.finish(me.call(listNext, {}))).out;
    assert.equal(next.all, 9);
    assert.deepEqual(
      next.tasks.map(t => idOf.get(t.task)!).sort(),
      ["U-005", "U-006", "U-056", "U-090", "U-111", "U-121", "U-123", "U-125", "U-131"],
    );
    assert.equal(next.tasks.filter(t => t.reasons.includes("going")).length, 5);
    assert.equal(next.tasks.filter(t => t.reasons.includes("accept")).length, 2);
    assert.equal(next.tasks.filter(t => !t.reasons.includes("going") && !t.reasons.includes("accept")).length, 2);

    const boardTasks = new Tasks([...me.all(taskRecords)], {
      look: me, me: fixture.workspace.me, device: orbit.store.device, workspace: "team", today: fixture.today,
    });
    assert.deepEqual(
      boardTasks.items.filter(item => item.ready).map(item => idOf.get(item.key)!).sort(),
      ["U-003", "U-125", "U-131"],
    );

    const limited = (await world.finish(me.call(listNext, { limit: 3 }))).out;
    assert.equal(limited.all, 9);
    assert.equal(limited.tasks.length, 3);
    const mine = (await world.finish(me.call(listNext, { mine: true }))).out;
    assert.deepEqual(mine.tasks.map(t => idOf.get(t.task)!).sort(), ["U-121", "U-123"]);
    const guideNext = (await world.finish(me.call(listNext, { project: projectKeys.get("guide")! }))).out;
    assert.ok(guideNext.all > 0 && guideNext.all < next.all);

    const u006 = (await world.finish(me.call(explainTask, { task: taskKeys.get("U-006")! }))).out;
    assert.equal(u006.dependents.length, 2);
    assert.deepEqual(u006.dependents.map(d => idOf.get(d.key as TaskKey)!).sort(), ["U-007", "U-015"]);
    assert.equal(u006.frees.length, 20);
    assert.equal(u006.affects, 27);
    assert.equal(u006.chain, "critical-path");
    assert.deepEqual(u006.steps, { from: 1, to: 1 });
    assert.equal(u006.partial, false);
    assert.deepEqual(u006, explain(boardTasks.index, taskKeys.get("U-006")!));

    const u001 = (await world.finish(me.call(listSteps, { to: taskKeys.get("U-001")! }))).out;
    assert.equal(u001.chain, "critical-path");
    assert.equal(u001.steps.length, 9);
    assert.equal(u001.days, 18);
    assert.deepEqual(u001.steps.map(s => idOf.get(s.task)!), ["U-006", "U-007", "U-008", "U-009", "U-010", "U-011", "U-012", "U-013", "U-014"]);
    assert.deepEqual(u001.steps.map(s => s.step), [1, 2, 3, 4, 5, 6, 7, 8, 9]);
    assert.deepEqual(u001.held, {
      task: taskKeys.get("U-014")!,
      title: me.get(taskRecords, taskKeys.get("U-014")!)!.title,
      from: "2027-01-28",
    });
    assert.deepEqual(u001.lacks, []);

    const u093 = (await world.finish(me.call(listSteps, { to: taskKeys.get("U-093")! }))).out;
    assert.equal(u093.chain, "longest-chain");
    assert.deepEqual(u093.steps.map(s => idOf.get(s.task)!), ["U-090", "U-091", "U-093"]);
    assert.equal(u093.days, null);
    assert.equal(u093.held, null);
    assert.deepEqual(u093.lacks, ["estimate"]);

    const checked = (await world.finish(me.call(checkRelations, {}))).out;
    assert.equal(checked.faults.some(f => f.is === "loop"), false);
    const late = checked.faults.find(f => f.is === "late" && idOf.get(f.items[0]!.key as TaskKey) === "U-008");
    assert.ok(late && late.days !== null && late.days > 0 && late.cut !== null);
    const parentEarly = checked.faults.find(f => f.is === "parent-early" && idOf.get(f.items[0]!.key as TaskKey) === "U-002");
    assert.ok(parentEarly && parentEarly.days !== null && parentEarly.days > 0);
  } finally {
    await device.close();
  }
});

test("every loop of broken.json has a cut that really ends it, and every issue code maps to its own fault word", {
  tags: ["graph.contradictions", "graph.cycle-mark", "graph.engine"],
}, () => {
  const fixture = loadFixture("broken");
  const rows = makeTaskRows(fixture);
  const read = taskReading(rows, { today: fixture.today });
  const result = check(read);
  const loops = result.faults.filter(f => f.is === "loop");
  assert.equal(loops.length, 9);

  for (const loop of loops) {
    assert.ok(loop.cut, `missing cut for loop ${JSON.stringify(loop.items.map(i => i.key))}`);
    const cut = loop.cut!;
    const afterRows = rows.map(row => {
      if (row.key !== cut.to) return row;
      if (cut.kind === "blocks") return { ...row, prerequisites: row.prerequisites.filter(k => k !== cut.from) };
      if (cut.kind === "parent") return { ...row, parent: null };
      return row;
    });
    const afterRead = taskReading(afterRows, { today: fixture.today });
    const afterLoops = check(afterRead).faults.filter(f => f.is === "loop");
    assert.equal(afterLoops.length, loops.length - 1, `cut ${JSON.stringify(cut)} should end its loop`);
  }

  const kinds = new Set(result.faults.map(f => f.is));
  for (const expected of ["loop", "late", "missing", "missing-parent", "canceled", "done-with-open", "duplicate", "damaged"] as const) {
    assert.ok(kinds.has(expected), `expected fault kind ${expected}`);
  }

  for (const fault of result.faults.filter(f => f.is === "missing" || f.is === "missing-parent")) {
    assert.equal(fault.items.length, 1);
    assert.equal(fault.cut, null);
  }

  const cycleIssue = read.graph.issues.find(i => i.code === "cycle")!;
  const said = sayIssue(cycleIssue, read);
  assert.ok(said.zh.includes("互相等待") && said.en.includes("wait for each other"));
  assert.ok(cutOf(cycleIssue as Extract<typeof cycleIssue, { code: "cycle" }>, read));

  const extraRead = taskReading([
    ...rows.slice(0, 1),
    { ...rows[0]!, key: "task:C-1" as TaskKey, title: "Canceled parent", status: "canceled", parent: null, prerequisites: [], due: null },
    { ...rows[0]!, key: "task:C-2" as TaskKey, title: "Open child", status: "todo", parent: "task:C-1" as TaskKey, prerequisites: ["task:DEL-1" as TaskKey], due: null },
  ], {
    today: fixture.today,
    deleted: new Map<string, DeletedPlace>([["task:DEL-1", { key: "task:DEL-1" as TaskKey, title: "Deleted prereq", parent: null, project: null, beforeMove: null }]]),
  });
  const extraFaults = faultsOf(extraRead.graph.issues, extraRead);
  assert.ok(extraFaults.some(f => f.is === "canceled-with-open"));
  const delFault = extraFaults.find(f => f.is === "deleted");
  assert.ok(delFault && delFault.items[1]?.title === "Deleted prereq" && delFault.cut?.kind === "blocks");
});

test("two-device offline cycle is detected by graph.check on the real kernel and ended by applying its cut", {
  tags: ["graph.contradictions", "graph.cycle-mark"],
}, async () => {
  const world = new World(29), hub = new Hub(world);
  const alice = new TeamDevice(world, [...allModules], "alice");
  const bob = new TeamDevice(world, [...allModules], "bob");
  await alice.open();
  await bob.open();
  await world.finish(alice.orbit.part("task").start());
  await world.finish(alice.orbit.part("graph").start());
  await world.finish(bob.orbit.part("task").start());
  await world.finish(bob.orbit.part("graph").start());
  const meet = async () => {
    for (let r = 0; r < 2; r++) {
      await world.finish(hub.meet(alice, "git"));
      await world.run();
      await world.finish(hub.meet(bob, "git"));
      await world.run();
    }
  };
  try {
    const a = (await world.finish(alice.orbit.me.call(createTask, { title: "Draft" }))).out.tasks[0]!;
    const b = (await world.finish(alice.orbit.me.call(createTask, { title: "Review" }))).out.tasks[0]!;
    const gone = (await world.finish(alice.orbit.me.call(createTask, { title: "Old prereq" }))).out.tasks[0]!;
    const afterGone = (await world.finish(alice.orbit.me.call(createTask, { title: "After old", prerequisites: [gone] }))).out.tasks[0]!;
    await meet();
    await world.finish(alice.orbit.me.call(updateTask, { tasks: [a], set: { prerequisites: { add: [b] } } }));
    await world.finish(bob.orbit.me.call(updateTask, { tasks: [b], set: { prerequisites: { add: [a] } } }));
    await world.finish(alice.orbit.me.call(deleteTask, { tasks: [gone] }, { expect: alice.orbit.me.get(taskRecords, gone)!.$.revision }));
    await meet();

    const checked = (await world.finish(alice.orbit.me.call(checkRelations, {}))).out;
    const loop = checked.faults.find(f => f.is === "loop");
    assert.ok(loop && loop.cut);
    const del = checked.faults.find(f => f.is === "deleted" && f.items[0]?.key === afterGone);
    assert.ok(del && del.items[1]?.title === "Old prereq" && del.cut?.from === gone);

    const read = taskReading([...alice.orbit.me.all(taskRecords)], { today: "2026-12-29" });
    const act = untied(loop.cut!, read, ({ by, input }) => alice.orbit.me.may(by, input).yes);
    await world.finish(alice.orbit.me.call(act.by, act.input, { expect: act.expect }));

    const after = (await world.finish(alice.orbit.me.call(checkRelations, {}))).out;
    assert.equal(after.faults.some(f => f.is === "loop"), false);
  } finally {
    await alice.close();
    await bob.close();
  }
});

test("solo.json works on the real kernel with no word about colleagues or other people", {
  tags: ["graph.engine", "graph.next", "graph.explain"],
}, async () => {
  const fixture = loadFixture("solo");
  const { world, device, me, taskKeys, idOf } = await seedFixture(fixture);
  try {
    const next = (await world.finish(me.call(listNext, {}))).out;
    const mine = (await world.finish(me.call(listNext, { mine: true }))).out;
    const held = new Set([...me.all(taskRecords)].filter(row => row.assignees.some(one => one.person === "me" || one.person === fixture.workspace.me)).map(row => row.key));
    assert.ok(mine.all > 0 && mine.all < next.all);
    assert.ok(mine.tasks.every(one => held.has(one.task)));
    assert.ok(next.all > 0);
    const s019 = (await world.finish(me.call(explainTask, { task: taskKeys.get("S-019")! }))).out;
    assert.deepEqual(s019.roots.map(r => idOf.get(r.key as TaskKey)!).sort(), ["S-017", "S-018"]);
    const steps = (await world.finish(me.call(listSteps, {}))).out;
    assert.ok(steps.steps.length > 0);
    const checked = (await world.finish(me.call(checkRelations, {}))).out;
    assert.equal(checked.faults.some(f => f.is === "loop"), false);
    const serialized = JSON.stringify({ next, s019, steps, checked });
    assert.doesNotMatch(serialized, /assignee|colleague|teammate|team member|同事|团队成员/i);
  } finally {
    await device.close();
  }
});

test("a chain reaching into 2028 without a holiday table says so in lacks and calls no calendar day certain", {
  tags: ["graph.deciding-chain", "graph.engine"],
}, async () => {
  const world = new World(31);
  world.now = Date.UTC(2027, 11, 28, 4, 0, 0);
  const device = new TeamDevice(world, [...allModules], "alice");
  const orbit = await device.open();
  await world.finish(orbit.part("task").start());
  await world.finish(orbit.part("graph").start());
  try {
    const a = (await world.finish(orbit.me.call(createTask, { title: "Prep", estimate: 5 }))).out.tasks[0]!;
    const b = (await world.finish(orbit.me.call(createTask, { title: "Ship", prerequisites: [a], estimate: 5, start: "2028-02-01" }))).out.tasks[0]!;
    const out = (await world.finish(orbit.me.call(listSteps, { to: b }))).out;
    assert.equal(out.days, 10);
    assert.equal(out.held, null);
    assert.deepEqual(out.lacks, ["holidays"]);

    const read = taskReading([...orbit.me.all(taskRecords)], { today: "2027-12-28" });
    const plan = read.graph.plan(b);
    assert.equal(plan.expectedEnd, undefined);
    assert.equal(plan.timing.size, 0);
    assert.ok(plan.missing.some(m => m.code === "holidays" && m.years.includes(2028)));
  } finally {
    await device.close();
  }
});

test("an agent of somebody else gets nothing private: no key, no title, no deleted clue, and partial is set", {
  tags: ["graph.engine", "graph.explain", "graph.next", "graph.deciding-chain", "graph.contradictions"],
}, async () => {
  const world = new World(41), hidden = new Set<string>();
  const of = contract({ id: "access", name: { en: "Access", zh: "权限" }, guards: true });
  const guard: Module = {
    of,
    load: async () => ({
      default: implement(of, () => ({
        guard: {
          sees: (by, _, key) => by.person !== "bob" || !hidden.has(key),
          may: () => ({ yes: true }),
        },
      })),
    }),
  };
  const device = new TeamDevice(world, [...allModules.filter(module => module.of.id !== of.id), guard], "alice");
  const orbit = await device.open();
  await world.finish(orbit.part("task").start());
  await world.finish(orbit.part("graph").start());
  const bobAgent = orbit.as({ person: "bob", agent: { id: "alpha" } }, "agent");
  try {
    const privProject = (await world.finish(orbit.me.call(createProject, { name: "Secret Project" }))).out.project;
    const secretPrereq = (await world.finish(orbit.me.call(createTask, { title: "Secret Prereq", project: privProject }))).out.tasks[0]!;
    const secretParent = (await world.finish(orbit.me.call(createTask, { title: "Secret Parent", project: privProject }))).out.tasks[0]!;
    const secretDeleted = (await world.finish(orbit.me.call(createTask, { title: "Secret Deleted" }))).out.tasks[0]!;
    const sharedBlocked = (await world.finish(orbit.me.call(createTask, { title: "Shared Blocked", prerequisites: [secretPrereq, secretDeleted] }))).out.tasks[0]!;
    const sharedChild = (await world.finish(orbit.me.call(createTask, { title: "Shared Child", parent: secretParent }))).out.tasks[0]!;
    const sharedReady = (await world.finish(orbit.me.call(createTask, { title: "Shared Ready" }))).out.tasks[0]!;
    await world.finish(orbit.me.call(deleteTask, { tasks: [secretDeleted] }, { expect: orbit.me.get(taskRecords, secretDeleted)!.$.revision }));

    hidden.add(privProject);
    hidden.add(secretPrereq);
    hidden.add(secretParent);
    hidden.add(secretDeleted);

    await assert.rejects(world.finish(bobAgent.call(explainTask, { task: secretPrereq })), { code: "missing" });
    const explainedBlocked = (await world.finish(bobAgent.call(explainTask, { task: sharedBlocked }))).out;
    const explainedChild = (await world.finish(bobAgent.call(explainTask, { task: sharedChild }))).out;
    const next = (await world.finish(bobAgent.call(listNext, {}))).out;
    const nextPrivProj = (await world.finish(bobAgent.call(listNext, { project: privProject }))).out;
    const stepsBlocked = (await world.finish(bobAgent.call(listSteps, { to: sharedBlocked }))).out;
    const stepsSecret = (await world.finish(bobAgent.call(listSteps, { to: secretPrereq }))).out;
    const checked = (await world.finish(bobAgent.call(checkRelations, {}))).out;
    const checkedPrivProj = (await world.finish(bobAgent.call(checkRelations, { project: privProject }))).out;

    assert.equal(explainedBlocked.partial, true);
    assert.deepEqual(explainedBlocked.waits, []);
    assert.deepEqual(explainedBlocked.roots, []);
    assert.ok(explainedBlocked.faults.every(f => f.is === "missing" && f.items.length === 1 && f.cut === null));
    assert.equal(explainedChild.partial, true);
    assert.ok(explainedChild.faults.some(f => f.is === "missing-parent" && f.items.length === 1 && f.cut === null));
    assert.deepEqual(next.tasks.map(t => t.task), [sharedReady]);
    assert.equal(nextPrivProj.all, 0);
    assert.ok(stepsBlocked.lacks.includes("unread"));
    assert.deepEqual([stepsSecret.goal, stepsSecret.steps, stepsSecret.lacks], [null, [], ["unread"]]);
    assert.equal(checkedPrivProj.all, 0);
    assert.equal(checked.faults.some(f => f.is === "deleted"), false);

    const dump = JSON.stringify({ explainedBlocked, explainedChild, next, nextPrivProj, stepsBlocked, stepsSecret, checked, checkedPrivProj });
    for (const secret of [privProject, secretPrereq, secretParent, secretDeleted, "Secret Project", "Secret Prereq", "Secret Parent", "Secret Deleted"]) {
      assert.equal(dump.includes(secret), false, `leaked ${secret}`);
    }
  } finally {
    await device.close();
  }
});

test("graphModule skill names all four operations and matches their behavior in both languages", {
  tags: ["graph.engine"],
}, () => {
  const skill = graphModule.skill as { readonly zh: string; readonly en: string };
  for (const lang of ["zh", "en"] as const) {
    for (const op of ["graph.list-next", "graph.explain", "graph.list-steps", "graph.check", "task.update", "task.move", "holidays"]) {
      assert.ok(skill[lang].includes(op), `skill.${lang} missing ${op}`);
    }
  }
  assert.equal(nextTasks(taskReading([], { today: "2026-12-29" })).all, 0);
  assert.equal(stepsTo(taskReading([], { today: "2026-12-29" })).goal, null);
});
