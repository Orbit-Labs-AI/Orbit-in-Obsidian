import assert from "node:assert/strict";
import { test } from "node:test";
import { listProjects } from "../../../src/contracts/project.ts";
import { createTask, finishSeen, finishTask, getTask, listTasks, stepBetween, statuses, taskRights, tasks, updateTask, type Status } from "../../../src/contracts/task.ts";
import { modules } from "../../../src/modules/index.ts";
import { undo } from "../../../src/kernel/index.ts";
import { Device, World } from "../../kit/world/world.ts";

test("both editions' aliases register together; ordinary creation never needs an anchor", async () => {
  const world = new World();
  const device = new Device(world, modules.filter(m => ["project", "task", "detail", "editor", "access", "anchor"].includes(m.of.id)), "ada");
  const orbit = await device.open();
  const rows: string[][] = [];
  const stop = orbit.me.live(tasks, {}, live => { rows.push(live.map(task => task.status)); });
  const { out } = await world.finish(orbit.me.call(createTask, { title: "Book the room" }));
  const row = orbit.me.get(tasks, out.tasks[0]!)!;
  assert.equal(row.askedBy, orbit.me.by.person);
  const shown = finishSeen([row]);
  const { act } = await world.finish(orbit.me.call(finishTask, shown.input, { ...shown.options, press: orbit.press() }));
  assert.equal(orbit.me.get(tasks, row.key)?.status, "done");
  await world.finish(orbit.me.call(undo, { act: act! }, { press: orbit.press() }));
  stop();
  assert.deepEqual(rows.slice(-3), [["todo"], ["done"], ["todo"]]);
  await world.finish(orbit.me.call(updateTask, { tasks: [row.key], set: { due: "2027-01-10" } }));
  await device.close();
  const reopened = await device.open();
  await world.finish(reopened.part("task").start());
  assert.deepEqual([reopened.me.get(tasks, row.key)?.status, reopened.me.get(tasks, row.key)?.due], ["todo", "2027-01-10"]);
  await device.close();
});

test("unavailable note, history and trash reads are not advertised or accepted", () => {
  assert.equal(createTask.input.check({ title: "Book", passages: [] }).ok, true);
  assert.equal(createTask.input.check({ title: "Book", repeat: { rule: "FREQ=DAILY", from: "done" } }).ok, false);
  assert.equal(getTask.input.check({ task: "task:book", part: "history" }).ok, false);
  assert.equal(listTasks.input.check({ checkboxes: "all" }).ok, false);
  assert.equal(listTasks.input.check({ in: "trash" }).ok, false);
  assert.equal(listProjects.input.check({ in: "trash" }).ok, false);
  assert.ok(!Object.hasOwn(listTasks.output.fields!, "checkboxes"));
});

test("one table says which step leads from a state to another: each is allowed from there, and only what is closed has no way to the other end", () => {
  const all = Object.keys(statuses) as Status[], ends = ["done", "canceled"];
  for (const from of all) for (const to of all) {
    const step = stepBetween(from, to);
    if (!step) assert.ok(from === to || ends.includes(from) && ends.includes(to), `${from} to ${to}`);
    else assert.ok((taskRights[step].from as readonly string[]).includes(from), `${step} from ${from} to ${to}`);
  }
  assert.deepEqual([stepBetween("in-progress", "todo"), stepBetween("backlog", "todo"), stepBetween("todo", "backlog"), stepBetween("in-review", "todo"), stepBetween("done", "in-progress")], ["pause", "plan", "put-off", "send-back", "reopen"]);
});
