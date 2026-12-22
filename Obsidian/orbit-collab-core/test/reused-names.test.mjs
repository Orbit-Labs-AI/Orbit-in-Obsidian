import { test } from "node:test";
import assert from "node:assert/strict";

import { createHistory, decisionAbout, pageWithId, startDevice, uuid } from "./helpers/lifecycle-devices.mjs";

const PLAN = "Notes/plan.md", LATER = "Notes/later.md", DECISION = uuid(1), TEXT = pageWithId(8, "plan\n"), OTHER = "# Another plan\n";
const OWNER_ONLY = ["owner", "high", false], OPEN = ["team", "none", true], members = ["alice", "bob"].map(id => ({ id, label: id }));
const storeOf = device => device.documents.taskStoreOf(device.app);
const settingsOf = (device, path) => { const page = device.documents.readDocument(device.app, path), { canEdit } = device.load("orbit-core/collab/permissions.js"); return [page.permission, page.priority, canEdit(page, "bob")]; };
const settle = async device => { for (let round = 0; round < 3; round += 1) await device.settle(); };

async function putBackAfterAnotherPage(t, { isRestricted }) {
  const { git, commit } = createHistory();
  commit([["A", PLAN, TEXT]]);
  const device = await startDevice(t, { [PLAN]: TEXT }, { admins: ["alice"], members, git });
  if (isRestricted) await storeOf(device).saveDocument(PLAN, { permission: "owner", priority: "high" });
  await device.journal.mutate("decision", DECISION, decisionAbout(PLAN));
  await device.service.apply({ action: "delete", paths: [PLAN], choices: { ["decision:" + DECISION]: "delete" } });
  commit([["D", PLAN, TEXT]]);
  await settle(device);
  device.put(PLAN, OTHER);
  commit([["A", PLAN, OTHER]]);
  await settle(device);
  await device.vault.rename(device.file(PLAN), LATER);
  commit([["R", LATER, OTHER, PLAN]]);
  await settle(device);
  device.put(PLAN, TEXT);
  commit([["A", PLAN, TEXT]]);
  await settle(device);
  return device;
}

test("a restricted page that is put back is restricted again, and not the page that had its name in between and was renamed", async t => {
  const device = await putBackAfterAnotherPage(t, { isRestricted: true });
  assert.deepEqual([device.shows("decision", DECISION), device.operations()], [true, ["delete:applied", "restore:applied"]]);
  assert.deepEqual([settingsOf(device, PLAN), settingsOf(device, LATER)], [OWNER_ONLY, OPEN]);
});

test("what its owner sets on a page that was put back applies to it, and not to the page that had its name in between", async t => {
  const device = await putBackAfterAnotherPage(t, { isRestricted: false });
  await storeOf(device).saveDocument(PLAN, { permission: "owner", priority: "high" });
  assert.deepEqual([settingsOf(device, PLAN), settingsOf(device, LATER)], [OWNER_ONLY, OPEN]);
});
