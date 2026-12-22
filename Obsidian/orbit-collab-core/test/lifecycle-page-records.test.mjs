import { test } from "node:test";
import assert from "node:assert/strict";

import { cutAt, decisionAbout, pageWithId, startDevice, uuid } from "./helpers/lifecycle-devices.mjs";

const PLAN = "Notes/plan.md", DECISION = uuid(1), FIRST = pageWithId(8, "original\n"), SECOND = pageWithId(9, "另一页\r\n");
const remove = device => device.service.apply({ action: "delete", paths: [PLAN], choices: { ["decision:" + DECISION]: "delete" } });

const deviceWith = (t, text) => startDevice(t, { [PLAN]: text }, { admins: ["alice"] });
const storeOf = device => device.documents.taskStoreOf(device.app);
const recordOf = device => { const { permission, priority, documentId } = device.documents.readDocument(device.app, PLAN); return [permission, priority, documentId]; };
const pin = (device, number, permission, priority) => storeOf(device).saveDocument(PLAN, { documentId: uuid(number), permission, priority });

test("a page that comes back has its own permission and priority again, not those of a later page that was deleted at the same place", async t => {
  const device = await deviceWith(t, FIRST), { canEdit } = device.load("orbit-core/collab/permissions.js");
  await pin(device, 8, "owner", "high");
  await remove(device);
  device.put(PLAN, SECOND);
  assert.deepEqual(recordOf(device).slice(0, 2), ["team", "none"], "a new page starts without the settings of the deleted one");
  await pin(device, 9, "team", "low");
  await remove(device);
  device.put(PLAN, FIRST);
  await device.settle();
  await storeOf(device).reload();
  assert.deepEqual(recordOf(device), ["owner", "high", uuid(8)]);
  assert.equal(canEdit(device.documents.readDocument(device.app, PLAN), "bob"), false);
});

test("the settings of a page whose deletion was cut short are closed once the member settled it, so the next page of that name is free", async t => {
  const device = await deviceWith(t, FIRST);
  await pin(device, 8, "owner", "high");
  await cutAt(device, { op: "trash", path: PLAN, stage: "after" }, () => remove(device));
  await device.restart();
  const [operation] = device.service.operations();
  assert.equal(operation.state, "partial");
  assert.equal((await device.service.retry(operation.id)).state, "applied");
  device.put(PLAN, SECOND);
  await storeOf(device).reload();
  assert.deepEqual(recordOf(device).slice(0, 2), ["team", "none"]);
});

test("a new page with the words of a deleted one, but with settings of its own, brings back nothing", async t => {
  const template = "# Meeting notes\n", device = await deviceWith(t, template);
  await pin(device, 8, "owner", "high");
  await device.journal.mutate("decision", DECISION, decisionAbout(PLAN));
  await remove(device);
  device.put(PLAN, template);
  await pin(device, 9, "team", "none");
  await device.settle();
  assert.equal(device.shows("decision", DECISION), false);
});
