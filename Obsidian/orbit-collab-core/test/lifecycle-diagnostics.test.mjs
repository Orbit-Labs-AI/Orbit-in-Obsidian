import { test } from "node:test";
import assert from "node:assert/strict";
import { decisionAbout, startDevice, uuid } from "./helpers/lifecycle-devices.mjs";

const page = "Notes/a.md", privateText = "the words of the page";
const remove = { action: "delete", paths: [page] };
const failure = () => Object.assign(new Error(privateText), { code: "EIO" });

async function observed(t, sync = null) {
  const device = await startDevice(t, { [page]: privateText }, { sync });
  const entries = [];
  device.plugin.logger = {
    info(event, data, options) { if (options?.keep === true) entries.push({ event, data }); },
    warn(event, data) { entries.push({ event, data }); },
  };
  t.after(() => assert.ok(!JSON.stringify(entries).includes(privateText), "no note contents or raw error messages"));
  return { device, logged: event => entries.filter(e => e.event === "lifecycle." + event).map(e => e.data) };
}

test("a sync guard that still has to keep an interrupted operation reports that it is waiting", async t => {
  const { device, logged } = await observed(t);
  t.mock.method(device.service, "withSync", async () => { throw Object.assign(failure(), { syncWaits: true }); });
  await assert.rejects(device.service.apply(remove), { syncWaits: true });
  assert.equal(logged("sync-waits")[0]?.error, "EIO");
});

test("a refused sync hold leaves a page untouched and reports the failure", async t => {
  const { device, logged } = await observed(t, { hold: async () => { throw failure(); } });
  await assert.rejects(device.service.apply(remove), { code: "EIO" });
  assert.ok(device.has(page));
  assert.deepEqual(device.operations(), []);
  assert.equal(logged("sync-hold-failed")[0]?.error, "EIO");
});

test("a hold covers the recorded operation even during a member's pause, and ends once with it", async t => {
  let held = "", releases = 0;
  const sync = { status: () => ({ paused: true }), async hold(reason, { operationId }) {
    held = operationId;
    return { async release() { releases++; }, leave: () => assert.fail("the operation is over") };
  } };
  const { device } = await observed(t, sync);
  const { operation } = await device.service.apply(remove);
  assert.deepEqual([operation.state, held, releases], ["applied", operation.id, 1]);
});

test("a hold that cannot be released after a deletion is reported, and does not turn the success into another deletion", async t => {
  const { device, logged } = await observed(t, { status: () => ({ state: "synced", holds: [] }), hold: async () => ({ async release() { throw failure(); }, leave() {} }) });
  const { operation } = await device.service.apply(remove);
  assert.equal(operation.state, "applied");
  assert.equal(logged("sync-release-failed")[0]?.operation, operation.id);
  assert.ok(device.issues.has("lifecycle-sync"));
});

test("a restore that is refused before anything has moved lets sync go on at once", async t => {
  const ends = [], sync = { status: () => ({ state: "synced", holds: [] }), hold: async () => ({ async release() { ends.push("release"); }, leave() { ends.push("leave"); } }) };
  const { device } = await observed(t, sync);
  await device.journal.mutate("decision", uuid(1), decisionAbout(page));
  const { operation } = await device.service.apply({ action: "archive", paths: [page] });
  t.mock.method(device.service, "held", () => ({}));
  ends.length = 0;
  await assert.rejects(device.service.restore({ operation: operation.id }), error => /cannot be read on this device/.test(error.message) && !error.syncWaits);
  assert.deepEqual([ends.length > 0, new Set(ends), device.has(page)], [true, new Set(["release"]), false]);
});

test("starting clears only a dead hold that has no unfinished local operation", async t => {
  const released = [], holds = [], sync = {
    status: () => ({ holds }),
    releaseHold: async id => released.push(id),
  };
  const { device } = await observed(t, sync);
  const { operation } = await device.service.apply({ ...remove, dryRun: true });
  await device.service.writeOp(operation);
  const reason = "archiving, deleting or restoring documents";
  holds.push({ reason, operationId: operation.id, dead: true }, { reason, operationId: uuid(1), dead: false },
    { reason: "store move", operationId: uuid(2), dead: true }, { reason, operationId: uuid(3), dead: true });
  await device.service.settleHolds();
  assert.deepEqual(released, [uuid(3)]);
});

test("a repeated resume failure becomes a status issue and a successful retry clears it", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  let blocked = true;
  const { device, logged } = await observed(t, { async hold() {
    if (blocked) throw failure();
    return { async release() {} };
  } });
  const { operation } = await device.service.apply({ ...remove, dryRun: true });
  await device.service.writeFirst(operation);
  const nextMinute = () => { device.service.triedAt.clear(); return device.service.reconcile(); };
  for (let i = 0; i < 3; i++) await nextMinute();
  assert.equal(logged("resume-failed").length, 3);
  assert.ok(device.issues.has("lifecycle-recovery"));
  assert.ok(device.has(page));
  blocked = false;
  await nextMinute();
  assert.ok(!device.issues.has("lifecycle-recovery"));
  assert.ok(!device.has(page));
});

test("a failed restore, registry finalizer, provider and impact computation leave a diagnostic even when the native flow continues", async t => {
  const { device, logged } = await observed(t);
  await device.journal.mutate("decision", uuid(1), decisionAbout(page));
  const monitor = device.service.monitor();
  t.mock.method(monitor, "settleRegistries", async () => { throw failure(); });
  const { operation } = await device.service.apply({ action: "archive", paths: [page] });
  assert.equal(logged("finalize-failed")[0]?.operation, operation.id);
  await device.vault.rename(device.file(operation.documents[0].to), page);
  t.mock.method(device.plugin.api, "unarchive", async () => { throw failure(); });
  await device.settle();
  assert.equal(logged("restore-partial")[0]?.operation, operation.id);
  device.service.registry.register({ ...device.service.registry.get("task"), kind: "broken", list: () => { throw failure(); } });
  await device.service.graph();
  assert.equal(logged("provider-failed")[0]?.kind, "broken");
  t.mock.method(device.service, "impact", async () => { throw new Error(privateText); });
  assert.equal(await device.service.intercept("delete", [device.file(page)]), "native");
  assert.deepEqual(logged("impact-failed")[0]?.paths, [page]);
});

test("health, scan, collect and the daily summary reach persistent diagnostics, without page text", async t => {
  const { device, logged } = await observed(t);
  device.put("Attachments/orphan.png", "bytes");
  await device.service.monitor().health({ refresh: true });
  await device.service.backgroundScan();
  for (const event of ["health", "scan", "collect", "summary"]) assert.ok(logged(event).length > 0, event);
  assert.deepEqual(logged("scan")[0].paths, ["Attachments/orphan.png"]);
  assert.equal(logged("health")[0].findings, 1);
});
