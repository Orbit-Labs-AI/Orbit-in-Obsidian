import { test } from "node:test";
import assert from "node:assert/strict";

import { decisionAbout, pageWithId, startDevice, uuid } from "./helpers/lifecycle-devices.mjs";

const PLAN = "Notes/plan.md", DECISION = uuid(1), PAGES = 60;
const looksOf = ({ service }) => { const { view } = service, seen = { count: 0 }; service.view = function () { seen.count += 1; return view.call(this); }; return seen; };

async function withADeletedPage(t) {
  const files = Object.fromEntries(Array.from({ length: PAGES }, (_, number) => [`Big/${number}.md`, `page ${number}\n`]));
  const device = await startDevice(t, { ...files, [PLAN]: pageWithId(8, "plan\n") });
  await device.journal.mutate("decision", DECISION, decisionAbout(PLAN));
  await device.service.apply({ action: "delete", paths: [PLAN], choices: { ["decision:" + DECISION]: "delete" } });
  return device;
}

test("pages that arrive and a folder that is renamed do not make Orbit go through all its archive and deletion records", async t => {
  const device = await withADeletedPage(t), looks = looksOf(device);
  await device.vault.rename(device.file("Big"), "Bigger");
  for (let number = 0; number < PAGES; number += 1) device.put(`New/${number}.md`, "new\n");
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(looks.count, 0, `${looks.count} looks for ${2 * PAGES} files that no record names`);
});

test("a page that comes back and is renamed among many others is still recognized, and its decision returns", async t => {
  const device = await withADeletedPage(t);
  await device.vault.rename(device.file("Big"), "Bigger");
  device.put(PLAN, pageWithId(8, "plan\n"));
  await device.vault.rename(device.file(PLAN), "Bigger/plan.md");
  for (let round = 0; round < 3; round += 1) await device.settle();
  assert.deepEqual([device.shows("decision", DECISION), device.operations()], [true, ["delete:applied", "restore:applied"]]);
});
