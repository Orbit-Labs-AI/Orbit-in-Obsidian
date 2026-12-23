import { test } from "node:test";
import assert from "node:assert/strict";

import { connect, decisionAbout, pageWithId, startDevice, threadOn, uuid, whileWaitingForSync } from "./helpers/lifecycle-devices.mjs";

const PLAN = "Notes/plan.md", RENAMED = "Notes/better name.md", MOVED = "Drafts/plan.md", FIRST = uuid(1), SECOND = uuid(2), TEMPLATE = "# Meeting notes\n";
const OWNER_ONLY = ["owner", "high", false], OPEN = ["team", "none", true], MORE_THAN_ONE = /more than one page/;
const storeOf = device => device.documents.taskStoreOf(device.app);
const settingsOf = (device, path = PLAN) => { const page = device.documents.readDocument(device.app, path), { canEdit } = device.load("orbit-core/collab/permissions.js"); return [page.permission, page.priority, canEdit(page, "bob")]; };
const pin = (device, number, permission, priority, path = PLAN) => storeOf(device).saveDocument(path, { documentId: uuid(number), permission, priority });
const remove = async (device, decision, paths = [PLAN]) => (await device.service.apply({ action: "delete", paths, choices: { ["decision:" + decision]: "delete" } })).operation;
const shown = device => [FIRST, SECOND].map(id => device.shows("decision", id));
const settle = async (device, times = 3) => { for (let round = 0; round < times; round += 1) await device.settle(); };
const wentWithIt = async (device, path = PLAN) => { const offer = await device.service.restoreOffer({ path }); await device.service.restore({ path, shown: offer }); return offer; };

async function ownerOnlyPage(t, text, files = {}) {
  const device = await startDevice(t, { [PLAN]: text, "Drafts/x.md": "x\n", ...files }, { admins: ["alice"] });
  await pin(device, 8, "owner", "high");
  await device.journal.mutate("decision", FIRST, decisionAbout(PLAN));
  await remove(device, FIRST);
  return device;
}

const moments = {
  "at once": (device, rename) => rename(),
  "while Orbit reads it": async (device, rename) => { const { readBinary } = device.vault.adapter; device.vault.adapter.readBinary = async file => { device.vault.adapter.readBinary = readBinary; if (device.has(PLAN)) await rename(); return readBinary(file); }; },
  "while Orbit waits for Orbit Sync": async (device, rename) => { await device.service.recognize(); whileWaitingForSync(device, async () => { if (device.has(PLAN)) await rename(); }); },
  "while its decision is brought back": (device, rename) => { const { restore } = device.plugin.api; device.plugin.api.restore = async receipt => { if (device.has(PLAN)) await rename(); return restore(receipt); }; },
  "right before its settings are opened": (device, rename) => { const { giveBack } = device.service; device.service.giveBack = async (...args) => { if (device.has(PLAN)) await rename(); return giveBack.apply(device.service, args); }; },
};
for (const [moment, prepare] of Object.entries(moments)) for (const place of [RENAMED, MOVED]) test("a page that comes back from the trash and is moved to " + place + " " + moment + " has its decision and its owner-only settings again", async t => {
  for (const text of [pageWithId(8, "plan\n"), "plan\n"]) {
    const device = await ownerOnlyPage(t, text), rename = () => device.vault.rename(device.file(PLAN), place);
    device.put(PLAN, text);
    await prepare(device, rename);
    await settle(device);
    assert.deepEqual([device.has(place), shown(device)[0], settingsOf(device, place), device.notices, device.operations()], [true, true, OWNER_ONLY, [], ["delete:applied", "restore:applied"]]);
    assert.deepEqual(device.service.operations()[1].documents.map(({ path, to }) => [path, to]), [[PLAN, place]], "other devices read where the page is");
    device.put(place, text + "edited\n");
    await settle(device);
    await storeOf(device).reload();
    assert.deepEqual([shown(device)[0], settingsOf(device, place)], [true, OWNER_ONLY]);
  }
});

test("a deleted folder that comes back and is renamed at once has everything of its pages again", async t => {
  const files = { "Old/a.md": "a ![[Attachments/a.png]]\n", "Old/b.md": "b\n", "Attachments/a.png": "picture" }, device = await startDevice(t, { ...files, "Notes/x.md": "x\n" }, { admins: ["alice"] });
  await pin(device, 8, "owner", "high", "Old/a.md");
  await device.journal.mutate("decision", FIRST, decisionAbout("Old/a.md"));
  await device.journal.mutate("decision", SECOND, decisionAbout("Old/b.md"));
  const { id } = (await device.service.apply({ action: "delete", paths: ["Old"], choices: { ["decision:" + FIRST]: "delete", ["decision:" + SECOND]: "delete" } })).operation;
  for (const file of ["Old/a.md", "Old/b.md"]) device.put(file, files[file]);
  await device.vault.rename(device.file("Old"), "New");
  await settle(device);
  assert.deepEqual([shown(device), device.has("Attachments/a.png"), settingsOf(device, "New/a.md"), device.service.facts().reverted.has(id), device.notices], [[true, true], true, OWNER_ONLY, true, []]);
});

test("a new page that was only passing through the name of a deleted one is not taken for it, and nobody is told", async t => {
  const device = await ownerOnlyPage(t, "plan\n");
  device.put(PLAN, "# Another plan\n");
  await device.vault.rename(device.file(PLAN), RENAMED);
  await settle(device);
  assert.deepEqual([shown(device)[0], settingsOf(device, RENAMED), device.notices, device.operations()], [false, OPEN, [], ["delete:applied"]]);
});

test("a page that was recognized and then renamed is not mistaken for the next page of its old name", async t => {
  const device = await ownerOnlyPage(t, "plan\n");
  device.put(PLAN, "plan\n");
  await device.service.recognize();
  await device.vault.rename(device.file(PLAN), RENAMED);
  device.put(PLAN, "# Another plan\n");
  await settle(device);
  assert.deepEqual([shown(device)[0], settingsOf(device, RENAMED), settingsOf(device)], [true, OWNER_ONLY, OPEN]);
});

async function twoOfOneTemplate(t) {
  const device = await ownerOnlyPage(t, TEMPLATE);
  device.put(PLAN, TEMPLATE);
  await pin(device, 9, "team", "low");
  await device.journal.mutate("decision", SECOND, decisionAbout(PLAN));
  await remove(device, SECOND);
  assert.deepEqual(shown(device), [false, false]);
  device.put(PLAN, TEMPLATE);
  await settle(device);
  return device;
}

test("of two pages with the same words that were deleted at one place, the one that comes back gets nothing until a member says which it is", async t => {
  const device = await twoOfOneTemplate(t);
  assert.deepEqual([shown(device), settingsOf(device), device.operations()], [[false, false], OPEN, ["delete:applied", "delete:applied"]]);
  assert.equal(device.notices.length, 1, "told once, not once for each of them");
  assert.match(device.notices[0], MORE_THAN_ONE);
  assert.match(device.notices[0], /Until then its earlier permission and priority do not apply\./);
  await device.restart();
  assert.equal(device.notices.length, 1);
});

test("the menu of a page that several deletions fit brings back what went with the last one, and leaves the others for a person to choose", async t => {
  const device = await twoOfOneTemplate(t), [first] = device.service.operations();
  await assert.rejects(device.service.restore({ path: PLAN }), MORE_THAN_ONE);
  const offer = await wentWithIt(device);
  assert.deepEqual([offer.items.map(item => item.id), offer.unsure.map(({ path, why }) => [path, why])], [[SECOND], [[PLAN, "several"]]]);
  await settle(device);
  assert.deepEqual([shown(device), settingsOf(device).slice(0, 2), device.notices.length], [[false, true], ["team", "low"], 1], "one page undoes one deletion");
  await device.restart();
  assert.deepEqual([shown(device), device.notices.length], [[false, true], 1]);
  assert.deepEqual((await device.service.restoreOffer({ operation: first.id })).items.map(item => item.id), [FIRST]);
  await device.service.restore({ operation: first.id, accept: [PLAN] });
  assert.deepEqual(shown(device), [true, true]);
});

test("a page that came back with one deletion is not taken for an earlier one of the same words, not even without settings of its own", async t => {
  const device = await startDevice(t, { [PLAN]: TEMPLATE });
  await device.journal.mutate("decision", FIRST, decisionAbout(PLAN));
  await remove(device, FIRST);
  device.put(PLAN, "# Something else\n");
  await device.journal.mutate("decision", SECOND, decisionAbout(PLAN));
  await remove(device, SECOND);
  device.put(PLAN, "# Something else\n");
  await settle(device);
  assert.deepEqual(shown(device), [false, true]);
  device.put(PLAN, TEMPLATE);
  await settle(device);
  assert.deepEqual([shown(device), device.notices], [[false, true], []]);
});

test("two deletions of the same document are both undone by the page that comes back", async t => {
  const text = pageWithId(8, "plan\n"), device = await startDevice(t, { [PLAN]: text });
  await device.journal.mutate("decision", FIRST, decisionAbout(PLAN));
  device.service.recognize = async () => {};
  await remove(device, FIRST);
  device.put(PLAN, text);
  await device.journal.mutate("decision", SECOND, decisionAbout(PLAN));
  await remove(device, SECOND);
  delete device.service.recognize;
  device.put(PLAN, text);
  await settle(device);
  assert.deepEqual([shown(device), device.notices], [[true, true], []]);
});

const team = { members: [{ id: "alice" }, { id: "bob" }] };
async function archivedByAlice(t) {
  const files = { [PLAN]: "original\n" }, alice = await startDevice(t, files, team), bob = await startDevice(t, files, { ...team, login: "bob" }), sync = connect(alice, bob);
  await alice.journal.mutate("decision", FIRST, decisionAbout(PLAN));
  const { operation } = await alice.service.apply({ action: "archive", paths: [PLAN] });
  sync();
  await bob.settle();
  return { alice, bob, sync, operation };
}

for (const [what, step] of [["a clock that steps back an hour", -3600000], ["two steps in one millisecond", 0]]) test("a deletion closes the open restore before it, also with " + what, async t => {
  const { alice, bob, sync, operation } = await archivedByAlice(t);
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 5000 });
  const { operations: [restore] } = await bob.service.restore({ operation: operation.id });
  assert.equal(restore.state, "partial");
  t.mock.timers.setTime(Date.now() + step);
  const { operation: deletion } = await bob.service.apply({ action: "delete", paths: [PLAN] });
  assert.ok(deletion.at > restore.at, "every operation is later than the ones its device knew");
  bob.put(PLAN, "unrelated\n");
  sync();
  await alice.restart();
  assert.deepEqual([alice.textOf(PLAN), shown(alice)[0]], ["unrelated\n", false]);
});

test("a restore is finished although the clock of the device that archived the page is ahead", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const now = Date.now();
  t.mock.timers.setTime(now + 180000);
  const { alice, bob, sync, operation } = await archivedByAlice(t);
  t.mock.timers.setTime(now);
  const { operations: [restore] } = await bob.service.restore({ operation: operation.id });
  assert.ok(restore.at > operation.at);
  sync();
  await alice.settle();
  assert.equal(shown(alice)[0], true);
});

test("an open restore that an earlier build stamped before its own archive is finished as well", async t => {
  const { alice, bob, sync, operation } = await archivedByAlice(t), { operations: [restore] } = await bob.service.restore({ operation: operation.id });
  const { recordAt } = bob.load("orbit-core/collab/store-layout.js"), early = { ...restore, at: new Date(Date.parse(operation.at) - 60000).toISOString() };
  bob.drop(recordAt("lifecycle", restore.id, restore.at));
  bob.put(recordAt("lifecycle", early.id, early.at), JSON.stringify(early));
  sync();
  await alice.settle();
  assert.equal(shown(alice)[0], true);
});

test("one device with a clock far ahead does not move the time of later operations", async t => {
  const device = await startDevice(t, { [PLAN]: "plan\n", "Notes/x.md": "x\n" });
  const { operation } = await device.service.apply({ action: "archive", paths: [PLAN] }), before = Date.now();
  await device.service.writeOp({ ...operation, id: uuid(7), at: new Date(before + 3 * 864e5).toISOString() });
  device.put(PLAN, "the next plan\n");
  const next = (await device.service.apply({ action: "delete", paths: [PLAN] })).operation, other = (await device.service.apply({ action: "delete", paths: ["Notes/x.md"] })).operation;
  for (const { at } of [next, other]) assert.ok(Date.parse(at) - before < 60000, at);
});

test("a deletion whose settings record is locked says what it waits for, and goes on by itself once the file is free", async t => {
  const text = pageWithId(8, "plan\n"), device = await startDevice(t, { [PLAN]: text }, { admins: ["alice"] });
  await pin(device, 8, "owner", "high");
  await device.journal.mutate("decision", FIRST, decisionAbout(PLAN));
  device.gate.faults.fail("append", { path: /tasks-db/, code: "EBUSY", times: Infinity });
  await assert.rejects(remove(device, FIRST), error => /settings of Notes\/plan\.md/.test(error.message) && !/stopped or reloaded/.test(error.message));
  const nextMinute = () => { device.service.triedAt.clear(); return device.settle(); };
  for (let round = 0; round < 3; round += 1) {
    await nextMinute();
    assert.deepEqual([device.has(PLAN), shown(device)[0], device.operations(), Boolean(device.service.tm)], [false, true, ["delete:planned"], true], "a next look is planned");
  }
  device.gate.faults.clear();
  await nextMinute();
  assert.deepEqual([shown(device)[0], device.operations()], [false, ["delete:applied"]]);
  device.put(PLAN, text);
  await settle(device);
  assert.deepEqual([shown(device)[0], settingsOf(device)], [true, OWNER_ONLY]);
});

test("a page that two members deleted at the same time has everything again once one of them puts it back, although its text has no ID", async t => {
  const both = { admins: ["alice", "bob"], members: ["alice", "bob", "dave"].map(id => ({ id })) }, alice = await startDevice(t, { [PLAN]: "plan\n" }, both), bob = await startDevice(t, { [PLAN]: "plan\n" }, { ...both, login: "bob" }), devices = [alice, bob], exchange = connect(...devices);
  const sync = async () => { for (let round = 0; round < 3; round += 1) { exchange(); for (const device of devices) { await storeOf(device).reload(); await device.settle(); } } };
  await storeOf(alice).saveDocument(PLAN, { permission: "participants", editors: ["bob"], priority: "high" });
  await alice.journal.mutate("decision", FIRST, decisionAbout(PLAN));
  await sync();
  for (const device of devices) await remove(device, FIRST);
  await sync();
  alice.put(PLAN, "plan\n");
  await sync();
  for (const device of devices) {
    const { permission, priority } = device.documents.readDocument(device.app, PLAN);
    assert.deepEqual([shown(device)[0], permission, priority, device.notices], [true, "participants", "high", []], device.login);
  }
});
