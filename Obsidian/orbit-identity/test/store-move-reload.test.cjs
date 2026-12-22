"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createIdentityHost, deferred } = require("./helpers/identity-host.cjs");

const OLD = "Agent/collaboration";
const EVENT = id => JSON.stringify({ schema: 1, id, entity: "member", entityId: "alice", actor: "alice", at: "2026-11-01T08:00:00.000Z", parents: [], patch: { label: "Alice" } });
const FILES = {
  [`${OLD}/team.json`]: JSON.stringify({ schema: 1, tieBreaker: "alice", decisionFormat: 1 }),
  [`${OLD}/events/0be1c180-e617-4bbc-ae89-a89372c03e0f.json`]: EVENT("0be1c180-e617-4bbc-ae89-a89372c03e0f"),
  [`${OLD}/events/1be1c180-e617-4bbc-ae89-a89372c03e0f.json`]: EVENT("1be1c180-e617-4bbc-ae89-a89372c03e0f"),
  "Notes/a.md": "x",
};
const isNew = path => path.toLowerCase().startsWith("collaboration/");

async function vaultInLayout1(t, files = FILES, { leftBehind = false, list = null } = {}) {
  const calls = [], sync = { holds: leftBehind ? [{ operationId: "store-move", dead: true }] : [], ready: true };
  sync.api = {
    status: () => ({ state: sync.holds.length ? "paused" : "synced", paused: null, holds: sync.holds }),
    hold: async (reason, { operationId }) => {
      const hold = { reason, operationId, dead: false };
      calls.push("hold");
      sync.holds = [...sync.holds.filter(other => other.operationId !== operationId), hold];
      return { release: async () => { calls.push("release"); sync.holds = sync.holds.filter(other => other !== hold); }, leave: () => { calls.push("leave"); hold.dead = true; } };
    },
    releaseHold: async id => {
      if (!sync.ready) throw new Error("Orbit Sync has not started yet.");
      sync.holds = sync.holds.filter(hold => hold.operationId !== id || !hold.dead);
    },
  };
  const host = await createIdentityHost({ login: "alice", files, plugins: { enabledPlugins: new Set(), plugins: { "orbit-sync": { api: sync.api } }, manifests: {} } });
  t.after(() => { if (!host.plugin.disposed) host.plugin.unload(); });
  const { files: disk } = host.vault, adapter = host.vault.adapter;
  adapter.rename = async (from, to) => { disk.set(to, disk.get(from)); disk.delete(from); };
  adapter.remove = async path => { disk.delete(path); };
  adapter.rmdir = async () => {};
  if (list) adapter.list = list(adapter.list);
  await host.plugin.onload();
  await host.layout();
  host.plugin.getMembers = () => [{ id: "alice", label: "Alice" }];
  host.plugin.storeReadiness = () => ({ ready: ["alice"], waiting: [], members: [], devices: [] });
  const moved = () => [...disk.keys()].filter(isNew);
  return { host, sync, calls, disk, adapter, moved, marker: () => moved().some(path => /store\.json$/.test(path)) };
}

test("a store move that ends says so with Orbit Sync running again", async t => {
  const { host, calls, marker } = await vaultInLayout1(t);
  const status = await host.plugin.migrateStore();
  assert.equal(marker(), true);
  assert.equal(status.layout, 2);
  assert.equal(status.moving, false);
  assert.deepEqual(calls, ["hold", "release"]);
});

test("a reload waits while Identity moves the store, writes a record or answers a request", async t => {
  const { host, adapter } = await vaultInLayout1(t), { plugin } = host;
  assert.equal(plugin.hasUnsavedWork(), false);

  const write = deferred(), write$ = plugin.withWritableJournal(() => write.promise);
  assert.equal(plugin.hasUnsavedWork(), true);
  write.resolve();
  await write$;
  assert.equal(plugin.hasUnsavedWork(), false);

  const answer = deferred();
  plugin.storeStatus = () => answer.promise;
  const request = plugin.request({ operation: "store.status" });
  assert.equal(plugin.hasUnsavedWork(), true);
  answer.reject(new Error("no answer"));
  await assert.rejects(request, /no answer/);
  assert.equal(plugin.hasUnsavedWork(), false);
  delete plugin.storeStatus;

  const file = deferred(), rename = adapter.rename;
  adapter.rename = async (from, to) => { await file.promise; await rename(from, to); };
  const move = plugin.migrateStore();
  assert.equal(plugin.hasUnsavedWork(), true);
  await assert.rejects(plugin.migrateStore(), /already moving/);
  file.resolve();
  await move;
  assert.equal(plugin.hasUnsavedWork(), false);
});

test("a request that never ends does not keep updates away for good", async t => {
  const { host } = await vaultInLayout1(t), now = Date.now;
  t.after(() => { Date.now = now; });
  host.plugin.storeStatus = () => new Promise(() => {});
  void host.plugin.request({ operation: "store.status" });
  assert.equal(host.plugin.hasUnsavedWork(), true);
  Date.now = () => now() + 11 * 60000;
  assert.equal(host.plugin.hasUnsavedWork(), false);
});

test("a store move whose Identity is unloaded stops at the next file, names no new layout and leaves Orbit Sync paused", async t => {
  const { host, sync, calls, adapter, moved, marker } = await vaultInLayout1(t);
  const first = deferred(), go = deferred(), rename = adapter.rename;
  let renamed = 0;
  adapter.rename = async (from, to) => { await rename(from, to); renamed += 1; if (renamed === 1) { first.resolve(); await go.promise; } };
  const move = host.plugin.migrateStore();
  const outcome = move.then(() => "ended", error => error.message);
  await first.promise;
  host.plugin.unload();
  go.resolve();
  assert.match(await outcome, /was reloaded while it moved the store.* Move the store again to finish it\. Sync stays paused until this is finished/);
  assert.equal(renamed, 1);
  assert.equal(moved().length, 1);
  assert.equal(marker(), false);
  assert.deepEqual(calls, ["hold", "leave"]);
  assert.equal(sync.holds.length, 1);
});

test("a store move whose Identity is unloaded before the first file moved leaves nothing behind, no pause either", async t => {
  const { host, sync, calls, moved } = await vaultInLayout1(t), { plugin } = host, withJournal = plugin.withJournal.bind(plugin);
  plugin.withJournal = work => withJournal(() => { if (calls.includes("hold")) plugin.unload(); return work(); });
  await assert.rejects(plugin.migrateStore(), /was reloaded while it moved the store.* Move the store again to finish it\.$/);
  assert.deepEqual(moved(), []);
  assert.deepEqual([calls, sync.holds], [["hold", "release"], []]);
});

test("a store move that ends just before its marker names no new layout", async t => {
  const { host, sync, adapter, marker } = await vaultInLayout1(t), { exists } = adapter;
  adapter.exists = async path => {
    if (path.toLowerCase() === "collaboration" && !host.plugin.disposed && !await exists(`${OLD}/team.json`)) host.plugin.unload();
    return exists(path);
  };
  await assert.rejects(host.plugin.migrateStore(), /was reloaded while it moved the store.* Sync stays paused/);
  assert.equal(marker(), false);
  assert.equal(sync.holds.length, 1);
});

test("files that cannot be moved leave the store as it was with sync running, or sync waiting when one cannot be moved back", async t => {
  for (const stuck of [false, true]) {
    const { host, sync, adapter, moved } = await vaultInLayout1(t), rename = adapter.rename;
    adapter.rename = async (from, to) => { if (from.endsWith("team.json") || (stuck && isNew(from))) throw new Error("The file is locked"); await rename(from, to); };
    await assert.rejects(host.plugin.migrateStore(), stuck ? /keeps its old layout: .*team\.json.*then move the store again\. Sync stays paused/ : /keeps its old layout: .*team\.json.*then move the store again\.$/);
    assert.equal(moved().length > 0, stuck);
    assert.equal(sync.holds.length, stuck ? 1 : 0);
    host.plugin.unload();
  }
});

test("the notice that the store is moving goes away with the move, also when the disk is full before its last file", async t => {
  for (const full of [false, true]) {
    const { host, sync, adapter, marker } = await vaultInLayout1(t), { write } = adapter;
    adapter.write = async (file, text) => { if (full && /store\.json$/.test(file)) throw Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" }); await write(file, text); };
    const answer = await host.plugin.migrateStore().then(() => "", error => error.message);
    assert.match(answer, full ? /no space left on device\. Sync stays paused until this is finished/ : /^$/);
    assert.deepEqual(host.state.lasting.map(notice => notice.hidden), [true]);
    assert.deepEqual([marker(), sync.holds.length], full ? [false, 1] : [true, 0]);
    host.plugin.unload();
  }
});

test("a page that a member keeps in the new store folder is no interrupted move, and a hold that a crash left before the first file ends at the start", async t => {
  const { host, sync } = await vaultInLayout1(t, { ...FILES, "Collaboration/Notes.md": "mine", "Collaboration/README.md": "mine" }, { leftBehind: true });
  await host.clock.advance(30000);
  assert.doesNotMatch(host.plugin.problems().join(" "), /store move stopped/);
  assert.deepEqual(sync.holds, []);
});

const HALF = { ...FILES, "collaboration/log/events/2026-11/2be1c180-e617-4bbc-ae89-a89372c03e0f.json": EVENT("2be1c180-e617-4bbc-ae89-a89372c03e0f") };
const locked = state => list => async path => {
  if (state.locked && /^collaboration\/log$/i.test(path)) throw Object.assign(new Error("EBUSY: resource busy or locked"), { code: "EBUSY" });
  return list(path);
};

test("a new store folder that cannot be read is no proof that nothing moved: sync keeps waiting, and Identity looks again every minute until it knows", async t => {
  for (const [files, holds] of [[HALF, 1], [{ ...FILES, "collaboration/log/Notes.md": "mine" }, 0]]) {
    const state = { locked: true }, { host, sync } = await vaultInLayout1(t, files, { leftBehind: true, list: locked(state) });
    await host.clock.advance(10 * 60000);
    assert.equal(sync.holds.length, 1);
    state.locked = false;
    await host.clock.advance(60000);
    assert.equal(sync.holds.length, holds);
    assert.equal(/store move stopped before it finished/.test(host.plugin.problems().join(" ")), holds === 1);
    host.plugin.unload();
  }
});

test("a store move that failed and cannot see what it left behind keeps sync waiting; once it sees that nothing moved, sync goes on", async t => {
  const state = { locked: false }, { host, sync, adapter, moved } = await vaultInLayout1(t, { ...FILES, "collaboration/log/Notes.md": "mine" }, { list: locked(state) }), rename = adapter.rename;
  adapter.rename = async (from, to) => { if (from.endsWith("team.json")) { state.locked = true; throw new Error("The file is locked"); } await rename(from, to); };
  await assert.rejects(host.plugin.migrateStore(), /Sync stays paused until this is finished/);
  assert.equal(moved().length, 1);
  assert.equal(sync.holds.length, 1);
  state.locked = false;
  await host.clock.advance(60000);
  assert.deepEqual(sync.holds, []);
});

test("a store move whose new folder cannot be read is refused before anything changes", async t => {
  const state = { locked: false }, { host, calls, moved } = await vaultInLayout1(t, { ...FILES, "collaboration/log/Notes.md": "mine" }, { list: locked(state) });
  state.locked = true;
  await assert.rejects(host.plugin.migrateStore(), /EBUSY/);
  assert.deepEqual([calls, moved().length], [[], 1]);
});

test("a hold that Orbit Sync cannot end yet, because it still starts, is ended a minute later", async t => {
  const { host, sync } = await vaultInLayout1(t, FILES, { leftBehind: true });
  sync.ready = false;
  await host.clock.advance(90000);
  assert.equal(sync.holds.length, 1);
  sync.ready = true;
  await host.clock.advance(60000);
  assert.deepEqual(sync.holds, []);
});

test("after a restart Identity tells of a store move that was interrupted, and no longer once it has ended", async t => {
  const { host } = await vaultInLayout1(t, HALF);
  await host.clock.advance(30000);
  assert.match(host.plugin.problems().join(" "), /store move stopped before it finished/);
  await host.plugin.migrateStore();
  assert.doesNotMatch(host.plugin.problems().join(" "), /store move stopped/);
  const { host: whole } = await vaultInLayout1(t);
  await whole.clock.advance(30000);
  assert.doesNotMatch(whole.plugin.problems().join(" "), /store move stopped/);
});
