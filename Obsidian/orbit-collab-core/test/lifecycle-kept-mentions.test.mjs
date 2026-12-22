import { it } from "node:test";
import assert from "node:assert/strict";

import { startDevice, uuid } from "./helpers/lifecycle-devices.mjs";

const PLAN = "Notes/plan.md", OTHER = "Notes/other.md";
const files = { [PLAN]: "# Plan\n\n@bob check these numbers\n", [OTHER]: "Other\n" };
const members = [{ id: "alice" }, { id: "bob" }];

async function keepMention(t, action) {
  const device = await startDevice(t, files, { members });
  const paths = [PLAN, OTHER], shown = await device.service.impact({ action, paths });
  const mention = shown.items.find(i => i.kind === "mention");
  const { operation } = await device.service.apply({ action, paths, choices: { [mention.key]: "keep" }, shown });
  assert.equal(operation.state, "applied");
  await device.workspace.scan();
  const task = device.workspace.list().find(r => r.values.sourceId === mention.id);
  assert.ok(task, "the kept mention became a task");
  return { device, operation, taskId: task.id };
}

for (const action of ["archive", "delete"]) {
  it(`Keep during ${action} keeps the task made from a mention out of the maintenance queue`, async t => {
    const { device, operation, taskId } = await keepMention(t, action);
    const saved = operation.items.find(i => i.step === "promote");
    assert.deepEqual([saved.done, saved.ref], [true, taskId]);
    await device.restart();
    assert.equal(device.service.recordState("task", taskId)?.state, "kept");
    assert.equal((await device.service.scan()).counts.leak || 0, 0);
    assert.equal((await device.service.settleImpact()).items.some(i => i.id === taskId), false);
  });
}

it("a task that already names its kept mention stays kept when the older operation has no task ID", async t => {
  const { device, operation, taskId } = await keepMention(t, "archive");
  const older = { ...operation, items: operation.items.map(i => i.step === "promote" ? { ...i, ref: "" } : i) };
  await device.service.writeOp(older);
  await device.restart();
  assert.equal(device.service.recordState("task", taskId)?.state, "kept");
});

it("returning only the promoted task's page ends the keep even while another page stays archived", async t => {
  const { device, operation, taskId } = await keepMention(t, "archive");
  assert.equal(device.service.recordState("task", taskId)?.state, "kept");
  await device.service.restore({ path: operation.documents.find(d => d.path === PLAN).to });
  assert.deepEqual([device.has(PLAN), device.has(OTHER), Boolean(device.service.recordState("task", taskId))], [true, false, false]);
});

it("an explicit later choice for the new task supersedes the keep, but a concurrent one does not", async t => {
  const { device, operation, taskId } = await keepMention(t, "archive");
  const { resolveFacts } = device.load("orbit-collab-core/lifecycle-service.js");
  const archive = { ...operation, id: uuid(1), items: [{ kind: "task", id: taskId, choice: "archive", step: "fact", done: true, ref: "" }] };
  const state = other => resolveFacts([other, operation]).states.get("task:" + taskId)?.state;
  assert.equal(state(archive), "kept");
  assert.equal(state({ ...archive, supersedes: [operation.id] }), "archived");
});
