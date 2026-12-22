import { test } from "node:test";
import assert from "node:assert/strict";

import { cutAt, decisionAbout, pageWithId, startDevice, uuid } from "./helpers/lifecycle-devices.mjs";

const PLAN = "Notes/plan.md", DECISION = uuid(1), FIRST = pageWithId(8, "original\n"), SECOND = pageWithId(9, "另一页\r\n");
const remove = device => device.service.apply({ action: "delete", paths: [PLAN], choices: { ["decision:" + DECISION]: "delete" } });

const deviceWith = (t, text) => startDevice(t, { [PLAN]: text }, { admins: ["alice"] });
const storeOf = device => device.documents.taskStoreOf(device.app);
const recordOf = device => { const { permission, priority, documentId } = device.documents.readDocument(device.app, PLAN); return [permission, priority, documentId]; };
const pin = (device, number, permission, priority) => storeOf(device).saveDocument(PLAN, { documentId: uuid(number), permission, priority });

for (const mode of ["prompt", "folder", "script"]) test("deleting a plain page through the " + mode + " closes only its own settings and putting it back reopens them", async t => {
  const text = "First page\n", device = await deviceWith(t, text);
  const { installIntercept } = device.load("orbit-collab-core/lifecycle-intercept.js");
  const manager = device.app.fileManager;
  t.after(device.plugin.lifecycleIntercept = installIntercept(device.app, { intercept: (...args) => device.service.intercept(...args) }));
  await pin(device, 8, "owner", "high");
  if (mode === "script") await manager.trashFile(device.file(PLAN));
  else await manager.promptForDeletion(device.file(mode === "folder" ? "Notes" : PLAN));
  assert.equal(device.prompts.length, mode === "script" ? 0 : 1);
  assert.equal(device.modals.length, 0);
  assert.ok(!device.has(PLAN));
  device.put(PLAN, "Different work\n");
  await device.settle();
  assert.deepEqual(recordOf(device).slice(0, 2), ["team", "none"]);
  device.drop(PLAN);
  device.put(PLAN, text);
  await device.settle();
  assert.deepEqual(recordOf(device), ["owner", "high", uuid(8)]);
});

test("confirming Obsidian's prompt cannot delete a page replaced while it was open", async t => {
  const device = await deviceWith(t, FIRST);
  const { installIntercept } = device.load("orbit-collab-core/lifecycle-intercept.js");
  await pin(device, 8, "owner", "high");
  const manager = device.app.fileManager;
  manager.promptForDeletion = async file => { device.put(PLAN, SECOND); return manager.trashFile(file); };
  t.after(device.plugin.lifecycleIntercept = installIntercept(device.app, { intercept: (...args) => device.service.intercept(...args) }));
  await assert.rejects(manager.promptForDeletion(device.file(PLAN)), /changed in the meantime/);
  assert.deepEqual(device.operations(), []);
  assert.equal(device.textOf(PLAN), SECOND);
});

test("cancelling Obsidian's prompt leaves the shared page settings untouched", async t => {
  const device = await deviceWith(t, FIRST);
  const { installIntercept } = device.load("orbit-collab-core/lifecycle-intercept.js");
  await pin(device, 8, "owner", "high");
  device.app.fileManager.promptForDeletion = async () => false;
  t.after(device.plugin.lifecycleIntercept = installIntercept(device.app, { intercept: (...args) => device.service.intercept(...args) }));
  await device.app.fileManager.promptForDeletion(device.file(PLAN));
  assert.deepEqual(device.operations(), []);
  assert.deepEqual(recordOf(device), ["owner", "high", uuid(8)]);
});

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
