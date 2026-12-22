import { test } from "node:test";
import assert from "node:assert/strict";
import { startDevice, uuid } from "./helpers/lifecycle-devices.mjs";

const day = "2026-12-01T12:00:00.000Z";
const path = n => "Collaboration/log/lifecycle/2026-12/" + uuid(n) + ".json";
function archive(device, n) {
  const { createOperation, withState } = device.load("orbit-collab-core/lifecycle-records.js");
  return withState(createOperation({
    id: uuid(n), actor: "alice", device: device.device, action: "archive", at: day,
    documents: [{ path: n + ".md", to: "Archive/" + n + ".md" }],
  }), "applied");
}

test("a vault without a layout marker reads its own archives after a refresh and after the layout changes", async t => {
  const d = await startDevice(t, { "Notes/a.md": "one" });
  const layout = d.load("orbit-core/collab/store-layout.js");
  layout.setLayout(1);
  const { operation } = await d.service.apply({ action: "archive", paths: ["Notes/a.md"] });
  const source = layout.recordAt("lifecycle", operation.id, operation.at);
  assert.ok(d.has(source));
  await d.service.load();
  assert.ok(d.service.restorable(operation.documents[0].to));
  layout.setLayout(2);
  d.put(layout.recordAt("lifecycle", operation.id, operation.at), d.textOf(source));
  d.service.layoutSwitched();
  await d.service.ensureLoaded();
  assert.ok(d.service.restorable(operation.documents[0].to));
  assert.ok(!d.service.files.has(source));
});

test("a failed folder check does not hide the last readable receipts", async t => {
  const d = await startDevice(t, {});
  d.put(path(1), JSON.stringify(archive(d, 1)));
  await d.service.load();
  const { adapter } = d.vault;
  t.mock.method(adapter, "exists", async () => false);
  t.mock.method(adapter, "stat", async () => { throw Object.assign(new Error("busy"), { code: "EBUSY" }); });
  await d.service.load();
  assert.deepEqual(d.service.operations().map(o => o.id), [uuid(1)]);
});

test("the next load sees receipts on disk even when Obsidian still lists the previous files", async t => {
  const d = await startDevice(t, {});
  d.put(path(1), JSON.stringify(archive(d, 1)));
  await d.service.load();
  d.put(path(2), JSON.stringify(archive(d, 2)), { indexed: false });
  d.drop(path(1), { indexed: false });
  await d.service.load();
  assert.deepEqual(d.service.operations().map(o => o.id), [uuid(2)]);
});

test("callers of a superseded load wait for the refresh that replaces it", async t => {
  const d = await startDevice(t, {});
  d.put(path(1), JSON.stringify(archive(d, 1)));
  const waiting = d.gate.faults.hold("read", { path: path(2) });
  let later;
  d.gate.faults.after("read", { path: path(1) }, async () => {
    d.put(path(2), JSON.stringify(archive(d, 2)));
    later = d.service.load();
    await waiting.reached;
  });
  const visible = d.service.load().then(() => d.service.operations().map(o => o.id));
  await waiting.reached;
  await new Promise(resolve => setImmediate(resolve));
  waiting.release();
  await later;
  assert.deepEqual(await visible, [uuid(1), uuid(2)]);
});

test("an older listing finishing late cannot hide a pulled archive or roll back its receipt", async t => {
  const d = await startDevice(t, {});
  d.put(path(1), JSON.stringify({ ...archive(d, 1), state: "planned" }));
  d.gate.faults.after("read", { path: path(1) }, async () => {
    d.put(path(1), JSON.stringify(archive(d, 1)));
    d.put(path(2), JSON.stringify(archive(d, 2)));
    await d.service.load();
  });
  await d.service.load();
  assert.deepEqual(d.service.operations().map(o => o.state), ["applied", "applied"]);
});

test("an archive written during a directory read survives that read, including a new receipt at a known path", async t => {
  const d = await startDevice(t, {});
  d.put(path(1), JSON.stringify({ ...archive(d, 1), state: "planned" }));
  d.gate.faults.after("read", { path: path(1) }, async () => {
    await d.service.writeOp(archive(d, 1));
    await d.service.writeOp(archive(d, 2));
  });
  await d.service.load();
  assert.deepEqual(d.service.operations().map(o => o.state), ["applied", "applied"]);
});
