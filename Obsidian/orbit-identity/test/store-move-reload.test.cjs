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

async function vaultInLayout1(t, files = FILES) {
  const calls = [], sync = { paused: null };
  sync.api = {
    status: () => ({ paused: sync.paused }),
    pause: async () => { calls.push("pause"); sync.paused = { until: 0 }; },
    resume: async () => { calls.push("resume"); sync.paused = null; },
  };
  const host = await createIdentityHost({ login: "alice", files, plugins: { enabledPlugins: new Set(), plugins: { "orbit-sync": { api: sync.api } }, manifests: {} } });
  t.after(() => { if (!host.plugin.disposed) host.plugin.unload(); });
  const { files: disk } = host.vault, adapter = host.vault.adapter;
  adapter.rename = async (from, to) => { disk.set(to, disk.get(from)); disk.delete(from); };
  adapter.remove = async path => { disk.delete(path); };
  adapter.rmdir = async () => {};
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
  assert.deepEqual(calls, ["pause", "resume"]);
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
  assert.match(await outcome, /was reloaded while it moved the store/);
  assert.equal(renamed, 1);
  assert.equal(moved().length, 1);
  assert.equal(marker(), false);
  assert.deepEqual(calls, ["pause"]);
  assert.notEqual(sync.paused, null);
});

test("after a restart Identity tells of a store move that was interrupted, and no longer once it has ended", async t => {
  const half = { ...FILES, "collaboration/log/events/2026-11/2be1c180-e617-4bbc-ae89-a89372c03e0f.json": EVENT("2be1c180-e617-4bbc-ae89-a89372c03e0f") };
  const { host } = await vaultInLayout1(t, half);
  await host.clock.advance(30000);
  assert.match(host.plugin.problems().join(" "), /store move stopped before it finished/);
  await host.plugin.migrateStore();
  assert.doesNotMatch(host.plugin.problems().join(" "), /store move stopped/);
  const { host: whole } = await vaultInLayout1(t);
  await whole.clock.advance(30000);
  assert.doesNotMatch(whole.plugin.problems().join(" "), /store move stopped/);
});
