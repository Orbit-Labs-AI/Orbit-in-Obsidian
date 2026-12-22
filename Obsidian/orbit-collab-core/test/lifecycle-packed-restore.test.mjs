import { it } from "node:test";
import assert from "node:assert/strict";

import { startDevice, decisionAbout, uuid } from "./helpers/lifecycle-devices.mjs";

const PLAN = "Notes/plan.md", OTHER = "Notes/other.md", DECISION = uuid(1), SECOND = uuid(2);

async function packedBatch(t) {
  const device = await startDevice(t, { [PLAN]: "Plan\n", [OTHER]: "Other\n" });
  for (const [id, path] of [[DECISION, PLAN], [SECOND, OTHER]]) {
    await device.journal.mutate("decision", id, decisionAbout(path));
    await device.journal.mutate("ballot", id + "--alice", { decisionId: id, choices: ["a"], otherText: "", withdrawn: false });
    await device.plugin.api.mutate("decision", id, { status: "closed", outcome: "a" });
  }
  const { operation } = await device.service.apply({ action: "archive", paths: [PLAN, OTHER] });
  await device.journal.compact({ now: Date.now() + 9 * 86400000, force: true });
  await device.restart();
  assert.ok(device.journal.isCold("decision", DECISION));
  return { device, operation, path: operation.documents.find(d => d.path === PLAN).to };
}

it("restoring the entire batch removes both archive flags even after the journal packs the votes", async t => {
  const { device, operation } = await packedBatch(t);
  await device.service.restore({ operation: operation.id });
  await device.journal.thaw({ keys: ["decision/" + DECISION, "decision/" + SECOND] });
  assert.deepEqual([device.shows("decision", DECISION), device.shows("decision", SECOND)], [true, true]);
});

it("a preview and restore of one page find its closed decision even after the journal packs it", async t => {
  const { device, path } = await packedBatch(t);
  const preview = await device.service.restore({ path, dryRun: true });
  assert.deepEqual(preview.items.filter(i => i.kind === "decision").map(i => i.id), [DECISION]);
  assert.equal(device.has(PLAN), false);
  await device.restart();
  const result = await device.service.restore({ path });
  assert.deepEqual(result.operations[0].items.map(i => [i.id, i.done]), [[DECISION, true]]);
  assert.deepEqual([device.shows("decision", DECISION), device.shows("decision", SECOND)], [true, false]);
});

it("a single page moved out of the archive revives its packed decision without a dialog", async t => {
  const { device, path } = await packedBatch(t);
  await device.app.fileManager.renameFile(device.file(path), PLAN);
  await device.settle();
  await device.journal.thaw({ keys: ["decision/" + DECISION, "decision/" + SECOND] });
  assert.deepEqual([device.shows("decision", DECISION), device.shows("decision", SECOND)], [true, false]);
});

it("a pack read failure does not remove the page from the archive or record an empty restore", async t => {
  const { device, path } = await packedBatch(t);
  device.plugin.api.thaw = async () => { throw new Error("Pack unavailable"); };
  await assert.rejects(device.service.restore({ path }), /cannot be read/);
  assert.deepEqual([device.has(path), device.has(PLAN), device.operations()], [true, false, ["archive:applied"]]);
});
