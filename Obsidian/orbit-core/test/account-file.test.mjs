import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { createAdapter } from "../../orbit-testkit/adapter.mjs";
import { createProgram } from "../../orbit-testkit/program.mjs";

const device = "11111111-1111-4111-8111-111111111111";
const path = `state/notify--${device}.json`;
const saved = (now, entries = {}) => JSON.stringify({ schema: 1, namespace: "notify", device, entries: { read: [1, now], snooze: [now + 60000, now], ...entries } });

function deviceState(t) {
  const program = createProgram(), { disk, clock } = program;
  const { ReplicatedState } = program.source("orbit-core/storage/account-state.js");
  const adapter = createAdapter(disk, { clock: program.time }), app = { vault: { adapter } };
  const now = clock.now(), errors = [], folder = { name: "state" };
  disk.outside.write(path, saved(now));
  const stores = [];
  const open = () => {
    const store = new ReplicatedState(app, { namespace: "notify", device, folder: () => folder.name, onError: error => errors.push(error) });
    stores.push(store);
    return store;
  };
  t.after(async () => { for (const store of stores) await store.dispose(); program.end(); });
  return { store: open(), open, folder, disk, clock, adapter, errors, now, entries: (p = path) => JSON.parse(disk.text(p)).entries };
}

describe("the marks saved by this device", () => {
  it("survive a failed first read and a new mark before the next load", async t => {
    const { store, disk, errors, entries, now } = deviceState(t);
    disk.faults.fail("readFile", { path, code: "EBUSY" });
    await store.load().catch(() => {});
    store.set("new", true);
    await store.flush();
    assert.deepEqual(entries(), { read: [1, now], snooze: [now + 60000, now], new: [true, now] });
    assert.equal(errors.length, 1);
    assert.equal(store.get("read"), 1);
    assert.equal(store.lastError, null);
    disk.faults.assertUsed();
  });

  it("are read even when a failed access check makes the folder and file seem absent", async t => {
    const { store, disk, entries } = deviceState(t);
    disk.faults.fail("access", { code: "EACCES", times: 10 });
    await store.load();
    assert.equal(store.get("read"), 1);
    store.set("more", true);
    await store.flush();
    assert.deepEqual(Object.keys(entries()), ["more", "read", "snooze"]);
    disk.faults.assertUsed();
  });

  it("still save on an adapter without modification times", async t => {
    const { store, adapter, entries } = deviceState(t);
    const stat = adapter.stat;
    adapter.stat = async p => ({ size: (await stat(p))?.size });
    await store.load();
    store.set("more", true);
    await store.flush();
    assert.deepEqual(Object.keys(entries()), ["more", "read", "snooze"]);
  });

  it("are not overwritten while the file stays locked and join the pending mark on retry", async t => {
    const { store, disk, clock, entries, now } = deviceState(t);
    disk.faults.fail("readFile", { path, code: "EPERM", times: 2 });
    await assert.rejects(store.load(), { code: "EPERM" });
    store.set("new", true);
    await assert.rejects(store.flush(), { code: "EPERM" });
    await clock.advance(4999);
    assert.equal(disk.text(path), saved(now));
    await clock.advance(1);
    assert.deepEqual(Object.keys(entries()), ["new", "read", "snooze"]);
    assert.equal(store.retrying, false);
    await store.load();
    assert.equal(store.get("new"), true);
    disk.faults.assertUsed();
  });

  for (const action of ["flush", "dispose"]) it(`stay intact if a ${action} starts before the first read finishes`, async t => {
    const { store, adapter, clock, entries } = deviceState(t);
    const seen = Promise.withResolvers(), go = Promise.withResolvers(), read = adapter.read;
    adapter.read = async p => { const text = await read(p); seen.resolve(); await go.promise; return text; };
    const loading = store.load();
    await seen.promise;
    store.set("new", true);
    const saving = store[action]();
    await clock.settle();
    const during = entries();
    go.resolve();
    await Promise.all([loading, saving]);
    assert.equal(during.read?.[0], 1);
    assert.deepEqual(Object.keys(entries()), ["new", "read", "snooze"]);
  });

  it("are merged again after another writer or a switch of folders, even when that folder's read failed", async t => {
    const { store, disk, now, folder, entries } = deviceState(t);
    await store.load();
    disk.outside.write(path, saved(now, { other: [1, now + 1] }));
    store.set("new", true);
    await store.flush();
    assert.equal(entries().other?.[0], 1);
    folder.name = "moved";
    const target = store.path;
    disk.outside.write(target, saved(now, { moved: [1, now + 1] }));
    disk.faults.fail("readFile", { path: target });
    await assert.rejects(store.reload());
    store.set("later", true);
    await store.flush();
    assert.deepEqual(Object.keys(entries(target)), ["later", "moved", "new", "other", "read", "snooze"]);
  });

  it("survive overlapping saves as one instance hands over to the next", async t => {
    const { store, open, disk, clock, entries } = deviceState(t);
    const next = open();
    await Promise.all([store.load(), next.load()]);
    const hold = disk.faults.hold("rename");
    store.set("before", 1);
    const retiring = store.dispose();
    await hold.reached;
    next.set("after", 2);
    const saving = next.flush();
    await clock.settle();
    hold.release();
    await Promise.all([retiring, saving]);
    assert.deepEqual(Object.keys(entries()), ["after", "before", "read", "snooze"]);
  });

  it("rechecks a replacement that arrives while new marks are being staged", async t => {
    const { store, disk, now, entries } = deviceState(t);
    await store.load();
    disk.faults.after("writeFile", { path: /\.tmp$/ }, () => disk.outside.write(path, saved(now, { outside: [1, now] })));
    store.set("new", true);
    await assert.rejects(store.flush());
    assert.equal(entries().outside?.[0], 1);
    await store.flush();
    assert.deepEqual(Object.keys(entries()), ["new", "outside", "read", "snooze"]);
    disk.faults.assertUsed();
  });

  it("move with the store when its folder switches while they are being saved, and the old file stays as it is", async t => {
    const { store, disk, clock, now, folder, entries } = deviceState(t);
    await store.load();
    const moved = `moved/notify--${device}.json`;
    disk.outside.write(moved, saved(now, { there: [1, now] }));
    disk.faults.after("writeFile", { path: /\.tmp$/ }, () => { folder.name = "moved"; });
    store.set("new", true);
    await assert.rejects(store.flush());
    assert.equal(disk.text(path), saved(now));
    await clock.advance(5000);
    assert.deepEqual(Object.keys(entries(moved)), ["new", "read", "snooze", "there"]);
    assert.equal(disk.text(path), saved(now));
    assert.deepEqual([...disk.paths("state"), ...disk.paths("moved")], [path, moved]);
    disk.faults.assertUsed();
  });

  it("can replace invalid text but leaves an oversized file read-only, even before load", async t => {
    const { store, disk, entries } = deviceState(t);
    disk.outside.write(path, "{");
    store.set("new", true);
    await store.flush();
    assert.deepEqual(Object.keys(entries()), ["new"]);
    const size = 1048577;
    disk.outside.write(path, "x".repeat(size));
    store.set("later", true);
    await assert.rejects(store.flush(), /read-only/);
    assert.equal(store.writable, false);
    assert.equal(disk.text(path).length, size);
  });

  for (const step of ["writeFile", "rename"]) it(`remain untouched after a failed ${step}, with no temporary copy left`, async t => {
    const { store, disk, now } = deviceState(t);
    await store.load();
    if (step === "writeFile") disk.faults.tear(step, { keep: 0.5, code: "ENOSPC" });
    else disk.faults.fail(step, { code: "EPERM" });
    store.set("new", true);
    await assert.rejects(store.flush());
    assert.equal(disk.text(path), saved(now));
    assert.deepEqual(disk.paths("state"), [path]);
    disk.faults.assertUsed();
  });
});
