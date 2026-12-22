import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { createAdapter } from "../../orbit-testkit/adapter.mjs";
import { createComponentClasses } from "../../orbit-testkit/obsidian/components.mjs";
import { describeApp, printsAs } from "../../orbit-testkit/print.mjs";
import { createProgram } from "../../orbit-testkit/program.mjs";

const device = "11111111-1111-4111-8111-111111111111";
const path = `state/notify--${device}.json`;
const saved = (now, entries = {}) => JSON.stringify({ schema: 1, namespace: "notify", device, entries: { read: [1, now], snooze: [now + 60000, now], ...entries } });

function deviceState(t) {
  const program = createProgram(), { disk, clock } = program;
  const { ReplicatedState } = program.source("orbit-core/storage/account-state.js");
  const adapter = createAdapter(disk, { clock: program.time }), changes = [], recoveries = [];
  const { Events } = createComponentClasses(clock);
  const app = printsAs({ vault: Object.assign(new Events(), { adapter }), workspace: new Events() }, describeApp);
  const emit = (name, value) => app.vault.trigger(name, value);
  const quit = () => {
    const waits = [];
    app.workspace.trigger("quit", { add: run => waits.push(run()) });
    return waits;
  };
  const now = clock.now(), errors = [], folder = { name: "state" };
  disk.outside.write(path, saved(now));
  const stores = [];
  const open = () => {
    const store = new ReplicatedState(app, { namespace: "notify", device, folder: () => folder.name,
      onError: error => errors.push(error), onChange: keys => changes.push([...keys]), onReadRecovery: () => recoveries.push(clock.now()) });
    stores.push(store);
    return store;
  };
  t.after(async () => { for (const store of stores) await store.dispose(); program.end(); });
  return { store: open(), open, quit, folder, disk, clock, adapter, errors, changes, recoveries, emit, now, entries: (p = path) => JSON.parse(disk.text(p)).entries };
}

const laptop = "22222222-2222-4222-8222-222222222222";
const laptopPath = `state/notify--${laptop}.json`;
const elsewhere = now => JSON.stringify({ schema: 1, namespace: "notify", device: laptop, entries: { archived: [true, now] } });

describe("busy state files", () => {
  it("repeats a failed load by itself, sharing one error with readers until the file is free", async t => {
    const { store, clock, disk, errors, recoveries } = deviceState(t);
    const reads = () => disk.gate.log.filter(entry => entry.op === "readFile" && entry.path === path).length;
    disk.faults.fail("readFile", { path, code: "EBUSY", times: 3 });
    await assert.rejects(store.load(), { code: "EBUSY" });
    for (const delay of [2000, 10000, 60000]) {
      const before = reads();
      await clock.advance(delay - 1);
      await assert.rejects(store.load(), e => e === errors[0]);
      assert.equal(reads(), before);
      await clock.advance(1);
      assert.equal(reads(), before + 1);
    }
    assert.equal(errors.length, 1);
    assert.equal(recoveries.length, 1);
    assert.equal(store.get("read"), 1);
    assert.equal(store.lastError, null);
    await store.load();
    clock.assertIdle();
  });

  for (const when of ["at startup", "during a pull"]) it(`keeps a local change and restores a laptop's marks after a read fails ${when}`, async t => {
    const { store, clock, disk, now, errors, changes, entries, emit } = deviceState(t);
    if (when === "during a pull") await store.load();
    disk.outside.write(laptopPath, elsewhere(now));
    disk.faults.fail("readFile", { path: laptopPath, code: "EPERM", times: 2 });
    if (when === "at startup") await store.load();
    else { emit("create", { path: laptopPath }); await clock.advance(50); }
    assert.equal(store.get("archived"), undefined);
    store.set("new", true);
    await store.flush();
    assert.equal(entries().new[0], true);
    assert.equal(store.lastError?.code, "EPERM");
    await clock.advance(11999);
    assert.equal(store.get("archived"), undefined);
    await clock.advance(1);
    assert.equal(store.get("archived"), true);
    assert.equal(store.get("new"), true);
    assert.deepEqual(changes, [["archived"]]);
    assert.equal(errors.length, 1);
    assert.equal(store.lastError, null);
    disk.faults.assertUsed();
    clock.assertIdle();
  });

  it("does not mistake a failed access check for the loss of a laptop's marks", async t => {
    const { store, disk, now } = deviceState(t);
    disk.outside.write(laptopPath, elsewhere(now));
    disk.faults.fail("access", { path: "state", code: "EPERM" });
    await store.load();
    assert.equal(store.get("archived"), true);
  });

  it("forgets a warning from the previous folder when switching to a readable one", async t => {
    const { store, disk, now, folder, clock } = deviceState(t);
    disk.outside.write(laptopPath, elsewhere(now));
    disk.faults.fail("readFile", { path: laptopPath, code: "EBUSY" });
    await store.load();
    assert.ok(store.lastError);
    folder.name = "moved";
    await store.reload();
    assert.equal(store.lastError, null);
    clock.assertIdle();
  });

  it("an older read that finishes after a newer failure cannot cancel the retry", async t => {
    const { store, disk, now, clock, adapter } = deviceState(t);
    await store.load();
    disk.outside.write(laptopPath, elsewhere(now));
    const read = adapter.read, seen = Promise.withResolvers(), go = Promise.withResolvers();
    adapter.read = async p => { const text = await read(p); seen.resolve(); await go.promise; return text; };
    const earlier = store.read(laptopPath);
    await seen.promise;
    adapter.read = read;
    disk.faults.fail("readFile", { path: laptopPath, code: "EBUSY" });
    await store.read(laptopPath);
    go.resolve();
    await earlier;
    await clock.advance(2000);
    assert.equal(store.get("archived"), true);
    assert.equal(store.lastError, null);
    clock.assertIdle();
  });

  it("keeps the last marks through a failed pull and stops retrying a removed file", async t => {
    const { store, clock, disk, now, emit } = deviceState(t);
    disk.outside.write(laptopPath, elsewhere(now));
    await store.load();
    disk.faults.fail("readFile", { path: laptopPath, code: "EBUSY", times: Infinity });
    emit("modify", { path: laptopPath });
    await clock.advance(50);
    assert.equal(store.get("archived"), true);
    assert.equal(store.lastError?.code, "EBUSY");
    disk.outside.remove(laptopPath);
    emit("delete", { path: laptopPath });
    assert.equal(store.get("archived"), undefined);
    assert.equal(store.lastError, null);
    clock.assertIdle();
  });

  it("reads a changed file on this device again even if no other change follows", async t => {
    const { store, clock, disk, now, emit } = deviceState(t);
    await store.load();
    disk.outside.write(path, saved(now, { more: [1, now] }));
    disk.faults.fail("readFile", { path, code: "EBUSY" });
    emit("modify", { path });
    await clock.advance(50);
    assert.equal(store.lastError?.code, "EBUSY");
    await clock.advance(2000);
    assert.equal(store.get("more"), 1);
    assert.equal(store.lastError, null);
    clock.assertIdle();
  });

  for (const [step, reading] of [["reads this device's file", path], ["reads another device's file", laptopPath]]) {
    it(`a first load that a reload overtakes while it ${step} ends with everything the reload read`, async t => {
      const { store, disk, now, errors } = deviceState(t);
      disk.outside.write(laptopPath, elsewhere(now));
      const held = disk.faults.hold("readFile", { path: reading, times: 1 }), first = store.load();
      await held.reached;
      const reloaded = store.reload();
      held.release();
      assert.ok(await first === store);
      assert.deepEqual([store.get("read"), store.get("archived")], [1, true]);
      await reloaded;
      assert.deepEqual([errors.length, store.lastError], [0, null]);
    });
  }

  it("a first load that a failing reload overtakes fails with its reason, and one retry later both are over it", async t => {
    const { store, disk, clock, errors, recoveries } = deviceState(t);
    const held = disk.faults.hold("readFile", { path, times: 1 }), first = store.load();
    await held.reached;
    disk.faults.fail("readFile", { path, code: "EBUSY", times: 1 });
    const reloaded = store.reload();
    held.release();
    await assert.rejects(first, { code: "EBUSY" });
    await assert.rejects(reloaded, { code: "EBUSY" });
    assert.deepEqual([errors.length, recoveries.length], [1, 0]);
    await clock.advance(2000);
    assert.equal(recoveries.length, 1);
    assert.equal(store.get("read"), 1);
    clock.assertIdle();
  });

  it("cancels the retry when the device closes", async t => {
    const { store, disk, clock } = deviceState(t);
    disk.faults.fail("readFile", { path, code: "EBUSY" });
    await assert.rejects(store.load());
    await store.dispose();
    clock.assertIdle();
  });
});

describe("when Obsidian quits without unloading the plugins", () => {
  it("saves the last read, archive and snooze immediately, with no wait for a clean store", async t => {
    const { store, clock, entries, quit } = deviceState(t);
    await store.load();
    assert.equal(quit().length, 0);
    store.setMany({ "r:item": 1, "ia:task": 1, "z:task": 42 });
    await clock.advance(1400);
    assert.equal(entries()["r:item"], undefined);
    const waits = quit();
    assert.equal(waits.length, 1);
    await Promise.all(waits);
    assert.deepEqual(["r:item", "ia:task", "z:task"].map(k => entries()[k]?.[0]), [1, 1, 42]);
    assert.equal(quit().length, 0);
    clock.assertIdle();
  });

  it("waits for a rename already in flight and saves new marks queued behind it", async t => {
    const { store, disk, clock, entries, quit } = deviceState(t);
    await store.load();
    const hold = disk.faults.hold("rename");
    store.set("early", true);
    const writing = store.flush();
    await hold.reached;
    const first = quit();
    store.set("late", true);
    const next = quit();
    await clock.settle();
    hold.release();
    assert.equal(first.length, 1);
    assert.equal(next.length, 1);
    await Promise.all([writing, ...first, ...next]);
    assert.equal(entries().early?.[0], true);
    assert.equal(entries().late?.[0], true);
    clock.assertIdle();
  });
});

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
