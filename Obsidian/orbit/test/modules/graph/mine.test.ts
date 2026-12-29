import assert from "node:assert/strict";
import { test } from "node:test";
import { listNext } from "../../../src/contracts/graph.ts";
import { assignTask, createTask, nameOfAssignee, tasks, type Assignee, type TaskKey } from "../../../src/contracts/task.ts";
import { modules } from "../../../src/modules/index.ts";
import { Device, World } from "../../kit/world/world.ts";

const wanted = ["graph", "board", "detail", "task", "editor", "project"];

test("graph.list-next with mine=true in a solo workspace lists what I and my agents hold, and nothing that is assigned to nobody", { tags: ["graph.next"] }, async t => {
  const world = new World(31);
  const device = new Device(world, modules.filter(one => one.of.id === "access" || wanted.includes(one.of.id)), "me");
  const setup = device.setup();
  device.setup = () => ({ ...setup, workspace: { kind: "solo", name: "Solo" } });
  const orbit = await device.open();
  t.after(() => device.close());
  await world.finish(orbit.part("graph").start());
  await world.run();
  const make = async (title: string, add: readonly Assignee[] = []) => {
    const { out } = await world.finish(orbit.me.call(createTask, { title }));
    if (add.length) await world.finish(orbit.me.call(assignTask, { tasks: out.tasks, add }));
    return out.tasks[0]!;
  };
  const mine = await make("Mine", [{ to: "person", person: "me" }]);
  const agents = await make("My agent's", [{ to: "agent", person: "me", agent: "alphaino.field" }]);
  const nobody = await make("Nobody's");
  await world.run();
  const out = (await world.finish(orbit.me.call(listNext, { mine: true }))).out;
  const keys = out.tasks.map(one => one.task);
  assert.deepEqual([...keys].sort(), [mine, agents].sort());
  assert.ok(!keys.includes(nobody));
  assert.equal(out.all, 2);
});

test("quality-60: graph.list-next with mine=true includes imported dev.23 team tasks assigned to the caller and ignores team me", { tags: ["graph.next"] }, async t => {
  const world = new World(37);
  const device = new Device(world, modules.filter(one => one.of.id === "access" || wanted.includes(one.of.id)), "gh-bob");
  const setup = device.setup();
  device.setup = () => ({ ...setup, workspace: { kind: "team", name: "Team" } });
  const orbit = await device.open();
  t.after(() => device.close());
  await world.finish(orbit.part("graph").start());
  await world.run();
  const putOld = async (key: TaskKey, title: string, person: string) => {
    const one = { to: "person" as const, person };
    const set = { title, status: "todo", priority: "none", rank: "m", archived: false, askedBy: "gh-alice", [`assignees/${nameOfAssignee(one)}`]: one };
    const sum = await orbit.store.hash(["old.md", "2026-09-01T10:00:00.000Z", { person: "gh-alice" }, null, set]);
    await world.finish(orbit.store.commit({
      by: { person: "gh-alice" }, via: "window", op: "task.import",
      do: [{ in: tasks.id, id: key, made: true, seen: [], set, old: { from: "dev23", place: "old.md", at: "2026-09-01T10:00:00.000Z", by: { person: "gh-alice" }, sum } }],
    }));
  };
  const bobKey = "task:old-bob" as TaskKey, aliceKey = "task:old-alice" as TaskKey, meKey = "task:old-me" as TaskKey;
  await putOld(bobKey, "Bob old task", "gh-bob");
  await putOld(aliceKey, "Alice old task", "gh-alice");
  await putOld(meKey, "Spoofed me old task", "me");
  await world.run();
  const out = (await world.finish(orbit.me.call(listNext, { mine: true }))).out;
  assert.deepEqual(out.tasks.map(one => one.task), [bobKey]);
  assert.equal(out.all, 1);
});
