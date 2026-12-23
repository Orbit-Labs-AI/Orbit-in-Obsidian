import { test } from "node:test";
import assert from "node:assert/strict";

import { cutAt, startDevice, taskAbout, uuid } from "./helpers/lifecycle-devices.mjs";

const PLAN = "Notes/plan.md", TASK = uuid(1), files = { [PLAN]: "Plan\n" };
const team = { login: "alice", admins: ["maint"], members: ["alice", "bob", "carol", "maint"].map(id => ({ id, label: id })) };
const KINDS = ["a shared record", "a member's task note"];

async function taskOfAlice(t, kind, values) {
  const device = await startDevice(t, files, team), { workspace, journal } = device;
  if (kind === KINDS[0]) await journal.mutate("task", TASK, { ...taskAbout(PLAN), ...values });
  const id = kind === KINDS[0] ? TASK : (await workspace.createTask({ title: "Prepare it", assignees: values.assignee ? [values.assignee] : ["alice"], links: [PLAN], permission: values.permission })).id;
  return { device, key: "task:" + id, isOpen: () => (kind === KINDS[0] ? !journal.get("task", id).values.archived : device.service.recordState("task", id) === null) };
}
const planned = async (device, action, choices = {}) => (await device.service.impact({ action, paths: [PLAN], choices })).items.map(({ key, locked, choice, incharge }) => ({ key, locked, choice, incharge }));

for (const kind of KINDS) for (const action of ["archive", "delete"]) test("a task in " + kind + " that only its owner may change stays when a colleague's " + action + " takes its page, and the dialog names the owner", async t => {
  const { device, key, isOpen } = await taskOfAlice(t, kind, { permission: "owner", assignee: "carol" });
  device.as("bob");
  assert.deepEqual(await planned(device, action, { [key]: "archive" }), [{ key, locked: true, choice: "keep", incharge: "alice" }]);
  const { operation } = await device.service.apply({ action, paths: [PLAN], choices: { [key]: "archive" } });
  assert.deepEqual([operation.state, operation.items.find(item => item.kind === "task").choice, device.has(PLAN), isOpen()], ["applied", "left", false, true]);
});

for (const kind of KINDS) test("a task in " + kind + " goes with its page for everybody whom its permission lets in", async t => {
  for (const [permission, login] of [["team", "bob"], ["participants", "carol"], ["owner", "alice"], ["owner", "maint"]]) {
    const { device, key, isOpen } = await taskOfAlice(t, kind, { permission, assignee: "carol" });
    device.as(login);
    assert.deepEqual((await planned(device, "archive")).map(({ locked, choice }) => [locked, choice]), [[false, "archive"]], permission + " " + login);
    await device.service.apply({ action: "archive", paths: [PLAN], choices: { [key]: "archive" } });
    assert.equal(isOpen(), false, permission + " " + login);
  }
});

for (const action of ["archive", "delete"]) test("a colleague's " + action + " takes a task without the subtask that only its owner may change, and leaves both when only the owner may change the task", async t => {
  for (const [parent, child, stays] of [["team", "owner", [false, true]], ["owner", "team", [true, true]]]) {
    const device = await startDevice(t, files, team), { workspace } = device;
    const task = await workspace.createTask({ title: "Prepare it", assignees: ["alice"], links: [PLAN], permission: parent }), part = await workspace.createTask({ title: "A part of it", assignees: ["alice"], parentId: task.id, permission: child });
    device.as("bob");
    await device.service.apply({ action, paths: [PLAN] });
    const isActive = ({ id }) => device.service.recordState("task", id)?.state !== "archived";
    assert.deepEqual([task, part].map(isActive), stays, parent + " " + child);
    if (action === "delete") device.put(PLAN, files[PLAN]); else await device.service.restore({ path: PLAN });
    await device.settle();
    assert.deepEqual([task, part].map(isActive), [true, true], "both are there once the page is back");
  }
});

test("a task whose owner is the only one to change it is left among the items without a page, for the owner to settle", async t => {
  const { device, key, isOpen } = await taskOfAlice(t, KINDS[1], { permission: "owner" });
  device.as("bob");
  await device.service.apply({ action: "archive", paths: [PLAN] });
  const offered = async () => (await device.service.settleImpact()).items.map(item => [item.key, item.locked, item.incharge]);
  assert.deepEqual(await offered(), [[key, true, "alice"]]);
  device.as("alice");
  assert.deepEqual(await offered(), [[key, false, ""]]);
  await device.service.settle({ dryRun: false });
  assert.equal(isOpen(), false);
});

async function cutOffArchive(t) {
  const task = await taskOfAlice(t, KINDS[1], { permission: "team" });
  task.device.as("bob");
  await cutAt(task.device, { op: "move", path: PLAN, stage: "after" }, () => task.device.service.apply({ action: "archive", paths: [PLAN] }));
  return task;
}

test("an archive that was cut off leaves a task that its owner has closed to others since then", async t => {
  const { device, key, isOpen } = await cutOffArchive(t);
  device.as("alice");
  await device.restart({ service: false });
  await device.workspace.updateTask(key.slice(5), { permission: "owner" });
  device.as("bob");
  await device.restart();
  assert.deepEqual([device.operations(), device.service.operations()[0].items.find(item => item.kind === "task").choice, isOpen()], [["archive:applied"], "left", true]);
});

test("an archive that was cut off waits for the access rules instead of leaving out the tasks whose pages they are about", async t => {
  const { device, isOpen } = await cutOffArchive(t);
  await device.restart({ service: false });
  const { access } = device.plugin, load = access.load.bind(access);
  Object.assign(access, { loaded: false, load: async () => {} });
  await device.service.start();
  assert.deepEqual(device.operations(), ["archive:planned"]);
  await load();
  device.service.triedAt.clear();
  await device.settle();
  assert.deepEqual([device.operations(), device.service.operations()[0].items.find(item => item.kind === "task").choice, isOpen()], [["archive:applied"], "archive", false]);
});
