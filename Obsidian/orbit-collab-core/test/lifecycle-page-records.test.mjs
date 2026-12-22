import { test } from "node:test";
import assert from "node:assert/strict";

import { connect, createDevice, cutAt, decisionAbout, pageWithId, startDevice, uuid } from "./helpers/lifecycle-devices.mjs";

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

const OWNED = "---\norbit_owner: alice\n---\nplan text\n", RENAMED = "Notes/better name.md";
function deleteInObsidian(t, device, path = PLAN) {
  const { installIntercept } = device.load("orbit-collab-core/lifecycle-intercept.js");
  t.after(device.plugin.lifecycleIntercept ||= installIntercept(device.app, { intercept: (...args) => device.service.intercept(...args) }));
  return device.app.fileManager.promptForDeletion(device.file(path));
}
const rightsAt = (device, path) => {
  const page = device.documents.readDocument(device.app, path), { canEdit } = device.load("orbit-core/collab/permissions.js");
  return { permission: page.permission, priority: page.priority, daveMayEdit: canEdit(page, "dave") };
};
const OPEN = { permission: "team", priority: "none", daveMayEdit: true };

async function aliceAndCarol(t) {
  const members = ["alice", "carol", "dave", "maint"].map(id => ({ id, label: id }));
  const devices = ["alice", "carol"].map(login => createDevice({ login, admins: ["maint"], members, files: { [PLAN]: OWNED } })), [alice, carol] = devices;
  t.after(() => devices.forEach(device => device.dispose()));
  for (const device of devices) await device.start();
  const exchange = connect(alice, carol), sync = async () => { exchange(); for (const device of devices) { await storeOf(device).reload(); await device.settle(); } };
  await storeOf(alice).saveDocument(PLAN, { permission: "participants", editors: ["carol"], priority: "high" });
  await sync();
  return { alice, carol, sync };
}

test("a page that had only settings is offered with them once when a colleague's edit survives its deletion, and has them again on both devices once the member says that it is the same page", async t => {
  const { alice, carol, sync } = await aliceAndCarol(t);
  await deleteInObsidian(t, alice);
  carol.put(PLAN, OWNED + "a sentence of carol\n");
  await sync();
  await sync();
  assert.equal(alice.textOf(PLAN), OWNED + "a sentence of carol\n");
  assert.deepEqual([alice.notices.filter(text => text.includes(PLAN)).length, carol.notices, alice.service.restorable(PLAN)], [1, [], true]);
  const shown = await alice.service.restoreOffer({ path: PLAN });
  assert.deepEqual([shown.here, shown.settings, shown.items], [[PLAN], [PLAN], []]);
  await alice.service.restore({ path: PLAN, shown });
  await sync();
  for (const device of [alice, carol]) assert.deepEqual(rightsAt(device, PLAN), { permission: "participants", priority: "high", daveMayEdit: false }, device.login);
  assert.deepEqual([alice.service.restorable(PLAN), alice.notices.length], [false, 1]);
});

test("an earlier version of a deleted page that had only settings is offered with them", async t => {
  const device = await startDevice(t, { [PLAN]: OWNED });
  await storeOf(device).saveDocument(PLAN, { permission: "owner", priority: "high" });
  await deleteInObsidian(t, device);
  device.put(PLAN, OWNED.replace("plan text", "an earlier plan"));
  await device.settle();
  await device.settle();
  assert.deepEqual([rightsAt(device, PLAN), device.notices.length, device.service.restorable(PLAN)], [OPEN, 1, true]);
  await device.service.restore({ path: PLAN, shown: await device.service.restoreOffer({ path: PLAN }) });
  assert.deepEqual(rightsAt(device, PLAN), { permission: "owner", priority: "high", daveMayEdit: false });
});

for (const order of ["right before", "right after"]) test("a page that a colleague renamed " + order + " it was deleted under its old name keeps its settings, and a new page at the old name starts without them", async t => {
  const { alice, carol, sync } = await aliceAndCarol(t), steps = [() => carol.vault.rename(carol.file(PLAN), RENAMED), () => deleteInObsidian(t, alice)];
  for (const step of order === "right before" ? steps : steps.reverse()) { await step(); await carol.settle(); await new Promise(resolve => setTimeout(resolve, 5)); }
  await sync();
  await sync();
  for (const device of [alice, carol]) {
    assert.deepEqual([device.has(PLAN), rightsAt(device, RENAMED)], [false, { permission: "participants", priority: "high", daveMayEdit: false }], device.login);
  }
  alice.put(PLAN, "# Another plan\n");
  await sync();
  for (const device of [alice, carol]) assert.deepEqual(rightsAt(device, PLAN), OPEN, device.login);
});

const OTHER = "Notes/other.md", OF_OTHER = uuid(2);
const deleteBoth = (device, paths) => device.service.apply({ action: "delete", paths, choices: { ["decision:" + DECISION]: "delete", ["decision:" + OF_OTHER]: "delete" } });
const settingsOf = device => {
  const page = device.documents.readDocument(device.app, PLAN), { canEdit } = device.load("orbit-core/collab/permissions.js");
  return { permission: page.permission, priority: page.priority, bobMayEdit: canEdit(page, "bob") };
};
const ownerOnly = { permission: "owner", priority: "high", bobMayEdit: false };

async function twoPages(t) {
  const device = await startDevice(t, { [PLAN]: FIRST, [OTHER]: SECOND }, { admins: ["alice"] });
  await pin(device, 8, "owner", "high");
  await device.journal.mutate("decision", DECISION, decisionAbout(PLAN));
  await device.journal.mutate("decision", OF_OTHER, decisionAbout(OTHER));
  return device;
}

test("retrying a locked deletion leaves the permission and priority of a page already restored from the same batch intact", async t => {
  const device = await twoPages(t);
  device.gate.faults.fail("trash", { path: OTHER, code: "EBUSY" });
  const { operation } = await deleteBoth(device, [PLAN, OTHER]);
  assert.equal(operation.state, "partial");
  device.put(PLAN, FIRST);
  await device.settle();
  assert.deepEqual([settingsOf(device), device.shows("decision", DECISION)], [ownerOnly, true]);
  await device.service.retry(operation.id);
  assert.deepEqual([device.has(OTHER), device.shows("decision", OF_OTHER), device.shows("decision", DECISION)], [false, false, true]);
  assert.deepEqual(settingsOf(device), ownerOnly);
});

test("retrying an interrupted deletion keeps the settings of a page put back while Obsidian was closed", async t => {
  const device = await twoPages(t);
  await cutAt(device, { op: "trash", path: OTHER, stage: "after" }, () => deleteBoth(device, [PLAN, OTHER]));
  device.stop();
  device.gate.restart();
  device.put(PLAN, FIRST);
  await device.start();
  await device.settle();
  assert.deepEqual([settingsOf(device), device.shows("decision", DECISION)], [ownerOnly, true]);
  const [open] = device.service.partials();
  assert.equal(open.action, "delete");
  await device.service.retry(open.id);
  assert.deepEqual(settingsOf(device), ownerOnly);
});

test("restoring a deleted folder from its menu leaves a missing page's decision and settings closed", async t => {
  const device = await twoPages(t);
  const { operation } = await deleteBoth(device, ["Notes"]);
  device.put(OTHER, SECOND);
  await device.settle();
  assert.deepEqual([device.shows("decision", DECISION), device.shows("decision", OF_OTHER)], [false, true]);
  if (device.service.restorable("Notes")) {
    const shown = await device.service.restoreOffer({ path: "Notes" }).catch(error => { assert.match(error.message, /Restore Notes\/plan\.md from the trash or from Git first/); });
    if (shown) await device.service.restore({ path: "Notes", shown });
  }
  device.put(PLAN, pageWithId(7, "a new page\n"));
  assert.deepEqual([device.shows("decision", DECISION), settingsOf(device)], [false, { permission: "team", priority: "none", bobMayEdit: true }]);
  assert.equal(device.service.facts().reverted.has(operation.id), false);
});

test("restoring an incomplete archive folder brings back only the listed decision and names the missing page", async t => {
  const device = await twoPages(t);
  const { operation } = await device.service.apply({ action: "archive", paths: ["Notes"] }), path = operation.documents[0].to;
  device.drop(path + "/plan.md");
  await device.settle();
  const shown = await device.service.restoreOffer({ path });
  const { left } = await device.service.restore({ path, shown });
  assert.deepEqual(shown.items.map(item => item.id), [OF_OTHER]);
  assert.deepEqual([device.has(OTHER), device.shows("decision", OF_OTHER), device.shows("decision", DECISION)], [true, true, false]);
  assert.deepEqual(shown.missing, [PLAN]);
  assert.deepEqual(left.map(row => row.path), [PLAN]);
  assert.equal(device.service.facts().reverted.has(operation.id), false);
});
