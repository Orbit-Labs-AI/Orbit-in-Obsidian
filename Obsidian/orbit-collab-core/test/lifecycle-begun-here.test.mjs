import { test } from "node:test";
import assert from "node:assert/strict";

import { cutAt, decisionAbout, startDevice, uuid } from "./helpers/lifecycle-devices.mjs";

const PAGE = "Notes/old.md", COPY = "Archive/2026-12-20-old/" + PAGE, OTHER = "Notes/other.md", VOTE = uuid(5), BEGUN = "orbit-lifecycle-retries";
const FILES = { [PAGE]: "old\n", [OTHER]: "other\n" };
const HOLD = { reason: "archiving, deleting or restoring documents", dead: true };

async function plannedFor(device, step, choice) {
  const { evidenceOf } = device.load("orbit-collab-core/file-evidence.js"), { createOperation, operationText } = device.load("orbit-collab-core/lifecycle-records.js"), { recordAt } = device.load("orbit-core/collab/store-layout.js");
  const { words, bytes } = await evidenceOf(device.app, PAGE), ref = device.service.headOf(step, { kind: "decision", id: VOTE });
  const operation = createOperation({
    id: uuid(77), action: "archive", actor: device.plugin.getActor(), device: device.device, at: "2026-12-20T09:00:00.000Z", documents: [{ path: PAGE, to: COPY }],
    items: [{ kind: "decision", id: VOTE, choice, step, done: false, ref }, { kind: "file", id: PAGE, choice: "left", step: "none", done: false, ref: "words=" + words + " bytes=" + bytes }],
  });
  return { path: recordAt("lifecycle", operation.id, operation.at), text: operationText(operation) };
}

for (const [step, choice] of [["purge", "delete"], ["flag", "archive"]]) test("an unfinished archive that names this device and that it never began " + choice + "s nobody's vote", async t => {
  const device = await startDevice(t, FILES, { login: "carol", device: "maint-1", admins: ["maint"], members: ["maint", "carol"].map(id => ({ id, label: id })) });
  await device.journal.mutate("decision", VOTE, decisionAbout(PAGE, { permission: "owner" }), { expectedHeads: [] });
  device.as("maint");
  await device.settle();
  const { path, text } = await plannedFor(device, step, choice);
  device.drop(PAGE);
  device.put(COPY, FILES[PAGE]);
  device.put(path, text);
  await device.settle();
  await device.restart();
  await device.settle();
  assert.deepEqual([device.shows("decision", VOTE), device.operations(), device.notices, device.textOf(path)], [true, ["archive:planned"], [], text]);
});

const LOSSES = {
  "the first start of a build that keeps the list": [storage => storage.clear(), false, true],
  "a loss of the last entry, while sync still waits for the archive": [storage => storage.set(BEGUN, {}), true, true],
  "a loss of the last entry, when nothing on this device shows that it began the archive": [storage => storage.set(BEGUN, {}), false, false],
  "the crash alone": [() => {}, false, true],
};
for (const [loss, [lose, isHeld, goesOn]] of Object.entries(LOSSES)) test("an archive that a crash cut off " + (goesOn ? "goes on" : "is left as it is") + " after " + loss, async t => {
  const holds = [], sync = { status: () => ({ state: holds.length ? "paused" : "synced", holds }), hold: async () => ({ release: async () => {} }), releaseHold: async () => { holds.length = 0; } };
  const device = await startDevice(t, FILES, { sync });
  await cutAt(device, { op: "move", path: PAGE, stage: "after" }, () => device.service.apply({ action: "archive", paths: [PAGE, OTHER] }));
  const [record] = device.paths("Collaboration/log/lifecycle/"), { id, state } = JSON.parse(device.textOf(record));
  assert.deepEqual([state, device.storage.get(BEGUN)], ["planned", { [id]: "alice" }]);
  lose(device.storage);
  if (isHeld) holds.push({ ...HOLD, operationId: id });
  await device.restart();
  assert.deepEqual([device.operations(), device.has(OTHER)], goesOn ? [["archive:applied"], false] : [["archive:planned"], true]);
  if (goesOn) assert.deepEqual(device.storage.get(BEGUN), {});
});

test("a restore that ended with something left open is not begun again at the next start", async t => {
  const device = await startDevice(t, FILES);
  await device.journal.mutate("decision", VOTE, decisionAbout(PAGE), { expectedHeads: [] });
  const { operation } = await device.service.apply({ action: "archive", paths: [PAGE], choices: { ["decision:" + VOTE]: "archive" } });
  t.mock.method(device.plugin.api, "unarchive", async () => { throw new Error("no answer"); });
  const { operations: [{ id, state }] } = await device.service.restore({ operation: operation.id });
  assert.deepEqual([state, device.storage.get(BEGUN)], ["partial", {}]);
  device.storage.set(BEGUN, { [id]: "alice" });
  device.stop();
  device.boot();
  t.mock.method(device.plugin.api, "unarchive", async () => { throw new Error("no answer"); });
  await device.start();
  assert.deepEqual([device.operations(), device.has(PAGE), device.storage.get(BEGUN)], [["archive:applied", "restore:partial"], true, {}]);
});
