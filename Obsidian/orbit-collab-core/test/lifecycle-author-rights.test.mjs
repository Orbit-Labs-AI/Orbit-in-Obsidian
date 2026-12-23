import { test } from "node:test";
import assert from "node:assert/strict";

import { connect, createDevice, startDevice, uuid } from "./helpers/lifecycle-devices.mjs";

const PAGE = "Notes/plan.md", PICTURE = "Assets/plan.png", RULES = "Guides/Rules.md", ELSEWHERE = "Notes/Rules.md", DAY = 24 * 3600e3;
const SETTINGS = "Tools/obsidian/protection.json", PROTECTED = { schema: 1, paths: ["Tools/", "Guides/", "Assets/"], allow: [], topLevel: false, gitHook: false, privateFolder: "" };
const TEAM = { admins: ["maint"], members: ["maint", "bob"].map(id => ({ id, label: id })) };
const FILES = { [PAGE]: "plan ![[" + PICTURE + "]]\n", [PICTURE]: "picture\n" };

function laterBy(t, time) {
  const real = Date.now;
  Date.now = () => real() + time;
  t.after(() => { Date.now = real; });
}

async function look(device) { for (let turn = 0; turn < 3; turn += 1) await device.settle(); }

async function received(device, { actor, to }) {
  const { evidenceOf } = device.load("orbit-collab-core/file-evidence.js"), { createOperation, operationText, withState } = device.load("orbit-collab-core/lifecycle-records.js"), { recordAt } = device.load("orbit-core/collab/store-layout.js");
  const row = async (id, at) => ({ kind: "file", id, choice: "left", step: "none", done: true, ref: "words=" + (await evidenceOf(device.app, at)).words });
  const operation = withState(createOperation({
    id: uuid(77), action: "archive", actor, device: "bob-1", at: "2026-12-20T09:00:00.000Z", documents: [{ path: PAGE, to: "Archive/2026-12-20-plan/" + PAGE }],
    items: [await row(PAGE, PAGE), await row(ELSEWHERE, to)], attachments: [{ path: ELSEWHERE, to, choice: "archive", done: true }],
  }), "applied", []);
  device.put(recordAt("lifecycle", operation.id, operation.at), operationText(operation));
  await look(device);
}

test("a maintainer's device that finishes the undo of a member's archive leaves an attachment that the member may not move, says so, and brings it back when the maintainer asks", async t => {
  const [bob, maint] = ["bob", "maint"].map(login => createDevice({ login, files: FILES, ...TEAM }));
  t.after(() => { bob.dispose(); maint.dispose(); });
  await bob.start();
  await maint.start();
  const exchange = connect(bob, maint);
  const { operation } = await bob.service.apply({ action: "archive", paths: [PAGE], choices: { ["attachment:" + PICTURE]: "archive" } }), [{ to: page }] = operation.documents, [{ to: picture }] = operation.attachments;
  exchange();
  await look(maint);
  maint.put(SETTINGS, JSON.stringify(PROTECTED));
  await maint.vault.rename(maint.file(page), PAGE);
  await look(maint);
  assert.deepEqual([maint.has(PICTURE), maint.operations()], [false, ["archive:applied"]], "the member's own device has a day");

  laterBy(t, DAY + 3600e3);
  await look(maint);
  const [restore] = maint.service.operations().filter(({ action }) => action === "restore");
  assert.deepEqual([maint.has(picture), maint.has(PICTURE), restore.state, restore.errors.map(({ target }) => target)], [true, false, "partial", [PICTURE]]);
  assert.match(restore.errors[0].error, /^@bob may not restore .*plan\.png.*Try again/);
  assert.match(maint.issues.get("lifecycle-partial"), /ended with problems/);

  await maint.service.retry(restore.id);
  assert.deepEqual([maint.has(picture), maint.has(PICTURE)], [false, true]);
});

test("a maintainer's device brings back an attachment that the member who archived it may move", async t => {
  const [bob, maint] = ["bob", "maint"].map(login => createDevice({ login, files: FILES, ...TEAM }));
  t.after(() => { bob.dispose(); maint.dispose(); });
  await bob.start();
  await maint.start();
  const exchange = connect(bob, maint), { operation } = await bob.service.apply({ action: "archive", paths: [PAGE], choices: { ["attachment:" + PICTURE]: "archive" } });
  exchange();
  await look(maint);
  await maint.vault.rename(maint.file(operation.documents[0].to), PAGE);
  await look(maint);
  laterBy(t, DAY + 3600e3);
  await look(maint);
  assert.deepEqual([maint.has(PICTURE), maint.operations()], [true, ["archive:applied", "restore:applied"]]);
});

for (const actor of ["maint", "bob"]) test("a record by @" + actor + " that names a file outside the archive as an archived attachment never moves it", async t => {
  const device = await startDevice(t, { [PAGE]: "plan\n", [RULES]: "rules\n" }, { login: "maint", ...TEAM });
  await received(device, { actor, to: RULES });
  laterBy(t, DAY + 3600e3);
  await look(device);
  assert.deepEqual([device.textOf(RULES), device.has(ELSEWHERE)], ["rules\n", false]);
  const [restore] = device.service.operations().filter(({ action }) => action === "restore");
  assert.deepEqual([restore.state, restore.errors.map(({ target }) => target)], ["partial", [ELSEWHERE]]);
  await assert.rejects(device.service.retry(restore.id), /is not the file that was archived there/);
  assert.equal(device.has(RULES), true, "not even when a maintainer tries it again");
});
