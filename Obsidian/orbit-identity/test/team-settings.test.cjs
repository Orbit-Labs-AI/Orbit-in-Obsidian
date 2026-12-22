"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createIdentityHost, deferred } = require("./helpers/identity-host.cjs");

const OLD = "Agent/collaboration", OLD_TEAM = `${OLD}/team.json`, TEAM = "Collaboration/team/team.json";
const teamFile = tieBreaker => JSON.stringify({ schema: 1, tieBreaker, decisionFormat: 1 });
const EVENT = "0be1c180-e617-4bbc-ae89-a89372c03e0f";
const LAYOUT_1 = {
  [OLD_TEAM]: teamFile("alice"),
  [`${OLD}/events/${EVENT}.json`]: JSON.stringify({ schema: 1, id: EVENT, entity: "member", entityId: "alice", actor: "alice", at: "2026-11-01T08:00:00.000Z", parents: [], patch: { label: "Alice" } }),
};
const LAYOUT_2 = { "Collaboration/store.json": "{\"schema\":1}\n", [TEAM]: teamFile("alice") };

async function signedIn(t, files) {
  const sync = { paused: null };
  const api = { status: () => ({ paused: sync.paused }), pause: async () => { sync.paused = { until: 0 }; }, resume: async () => { sync.paused = null; } };
  const host = await createIdentityHost({ login: "alice", files, plugins: { enabledPlugins: new Set(), plugins: { "orbit-sync": { api } }, manifests: {} } });
  t.after(() => { if (!host.plugin.disposed) host.plugin.unload(); });
  const { files: disk, adapter } = host.vault;
  adapter.rename = async (from, to) => { disk.set(to, disk.get(from)); disk.delete(from); };
  adapter.remove = async path => { disk.delete(path); };
  adapter.rmdir = async () => {};
  await host.plugin.onload();
  await host.layout();
  host.plugin.getMembers = () => [{ id: "alice", label: "Alice" }, { id: "bob", label: "Bob" }];
  host.plugin.storeReadiness = () => ({ ready: ["alice", "bob"], waiting: [], members: [], devices: [] });
  return { ...host, disk, adapter, teamFiles: () => [...disk.keys()].filter(path => /team\.json$/.test(path)) };
}
function holdOnce(adapter, operation, path, { after = false } = {}) {
  const run = adapter[operation], reached = deferred(), go = deferred();
  adapter[operation] = async (...args) => {
    if (args[0] !== path) return run(...args);
    adapter[operation] = run;
    const result = after ? await run(...args) : null;
    reached.resolve();
    await go.promise;
    return after ? result : run(...args);
  };
  return { reached: reached.promise, go: go.resolve };
}

test("a tie-breaker chosen while the store moves is written once the move has ended, where the team now reads it", async t => {
  const host = await signedIn(t, LAYOUT_1), hold = holdOnce(host.adapter, "rename", OLD_TEAM, { after: true });
  const move = host.plugin.migrateStore();
  await hold.reached;
  const saved = host.plugin.request({ operation: "team.set", tieBreaker: "bob" });
  await host.settle();
  assert.deepEqual(host.teamFiles(), [TEAM], "nothing is written behind the move");
  hold.go();
  assert.equal((await move).layout, 2);
  assert.equal((await saved).tieBreaker, "bob");
  assert.deepEqual(host.teamFiles(), [TEAM]);
  assert.equal(JSON.parse(host.disk.get(TEAM)).tieBreaker, "bob");
  assert.equal(host.plugin.team().tieBreaker, "bob");
});

test("a store move waits for team settings that are being written: it takes them along, and asks the tie-breaker they name", async t => {
  const whileSaving = async patch => {
    const host = await signedIn(t, LAYOUT_1), hold = holdOnce(host.adapter, "write", OLD_TEAM), saved = host.plugin.setTeam(patch);
    await hold.reached;
    const move = host.plugin.migrateStore().then(() => "moved", error => error.message);
    await host.settle();
    assert.deepEqual(host.teamFiles(), [OLD_TEAM]);
    hold.go();
    await saved;
    return { host, outcome: await move };
  };
  const format = await whileSaving({ decisionFormat: 2, force: true });
  assert.equal(format.outcome, "moved");
  assert.deepEqual(format.host.teamFiles(), [TEAM]);
  assert.equal(JSON.parse(format.host.disk.get(TEAM)).decisionFormat, 2);
  assert.equal(format.host.plugin.team().decisionFormat, 2);
  const successor = await whileSaving({ tieBreaker: "bob" });
  assert.match(successor.outcome, /Only the tie-breaker @bob can move the store/);
  assert.deepEqual(successor.host.teamFiles(), [OLD_TEAM]);
});

test("a tie-breaker who was replaced while the settings waited to be written changes nothing", async t => {
  const host = await signedIn(t, LAYOUT_2), other = deferred();
  void host.plugin.withJournal(() => other.promise);
  const saved = host.plugin.setTeam({ tieBreaker: "bob" });
  await host.settle();
  host.disk.set(TEAM, teamFile("carol"));
  other.resolve();
  await assert.rejects(saved, { code: "FORBIDDEN" });
  assert.equal(host.disk.get(TEAM), teamFile("carol"));
});

test("team settings whose file moves or changes while they are being saved are refused and leave the file alone", async t => {
  const host = await signedIn(t, LAYOUT_1), layout = host.resolveModule("../../orbit-collab-core/store-layout");
  const moved = holdOnce(host.adapter, "read", OLD_TEAM, { after: true }), first = host.plugin.setTeam({ tieBreaker: "bob" });
  await moved.reached;
  layout.setLayout(2);
  moved.go();
  await assert.rejects(first, { code: "CONFLICT" });
  assert.equal(host.disk.get(OLD_TEAM), LAYOUT_1[OLD_TEAM]);
  assert.deepEqual(host.teamFiles(), [OLD_TEAM]);

  const other = await signedIn(t, LAYOUT_2), changed = holdOnce(other.adapter, "read", TEAM, { after: true }), second = other.plugin.setTeam({ tieBreaker: "bob" });
  await changed.reached;
  other.disk.set(TEAM, teamFile("carol"));
  changed.go();
  await assert.rejects(second, { code: "CONFLICT" });
  assert.equal(other.disk.get(TEAM), teamFile("carol"));
  assert.equal(other.plugin.hasUnsavedWork(), false);
});
