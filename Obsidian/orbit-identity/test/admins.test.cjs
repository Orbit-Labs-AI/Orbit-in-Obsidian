"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createIdentityHost, deferred, TFile } = require("./helpers/identity-host.cjs");

const MARKER = { "Collaboration/store.json": "{\"schema\":1}\n" }, SYNC_FILE = "Tools/obsidian/sync.json";
const syncFile = maintainers => ({ [SYNC_FILE]: JSON.stringify({ maintainers }) });

async function started(t, options, prepare = () => {}) {
  const host = await createIdentityHost(options);
  t.after(() => { if (!host.plugin.disposed) host.plugin.unload(); });
  prepare(host);
  await host.plugin.onload();
  await host.layout();
  return host;
}
function withSync(team = { managed: false, maintainers: [] }) {
  return { team, plugins: { enabledPlugins: new Set(), plugins: { "orbit-sync": { api: { teamSettings: () => ({ ...team }) } } }, manifests: {} } };
}
function holdReads(host) {
  const { adapter } = host.vault, read = adapter.read, held = [];
  adapter.read = async file => {
    const text = await read(file);
    if (file !== SYNC_FILE) return text;
    const gate = deferred();
    held.push(gate);
    await gate.promise;
    return text;
  };
  return held;
}

test("a member who names himself tie-breaker does not become an admin, not even after a restart", async t => {
  for (const files of [{ ...MARKER, ...syncFile([]) }, MARKER]) {
    const host = await started(t, { login: "bob", files });
    await host.plugin.setTeam({ tieBreaker: "bob" });
    assert.deepEqual(host.plugin.admins(), []);
    const again = await started(t, { login: "bob", files: Object.fromEntries(host.vault.files), storage: Object.fromEntries(host.state.storage) });
    assert.equal(again.plugin.team().tieBreaker, "bob");
    assert.deepEqual(again.plugin.admins(), []);
    assert.equal(again.plugin.isAdmin("bob"), false);
  }
});

test("the maintainers that the team file names are the admins, whoever breaks the ties", async t => {
  const team = { "Collaboration/team/team.json": JSON.stringify({ schema: 1, tieBreaker: "bob", decisionFormat: 1 }) };
  const host = await started(t, { login: "bob", files: { ...MARKER, ...team, ...syncFile(["Carol", "alice", "not a login"]) } });
  assert.deepEqual(host.plugin.admins(), ["alice", "carol"]);
  host.vault.files.set(SYNC_FILE, syncFile([])[SYNC_FILE]);
  host.vault.emit("modify", new TFile(SYNC_FILE));
  await host.clock.advance(1000);
  assert.deepEqual(host.plugin.admins(), [], "removing the last maintainer does not put the tie-breaker in charge");
});

test("the maintainers that Orbit Sync has verified stay the admins when an older reading of the team file ends after them", async t => {
  for (const announced of [true, false]) {
    const { team, plugins } = withSync();
    let held;
    const host = await started(t, { login: "bob", files: { ...MARKER, ...syncFile(["bob"]) }, plugins }, made => { held = holdReads(made); });
    assert.equal(held.length, 1);
    Object.assign(team, { managed: true, maintainers: ["carol"] });
    if (announced) host.workspace.trigger("orbit-sync:team-settings");
    await host.settle();
    if (announced) assert.deepEqual(host.plugin.admins(), ["carol"]);
    held[0].resolve();
    await host.clock.advance(60000);
    assert.deepEqual(host.plugin.admins(), ["carol"], announced ? "announced" : "not announced");
    assert.equal(host.plugin.isAdmin("bob"), false);
  }
});

test("a team file that changes while it is being read makes nobody an admin whom it no longer names", async t => {
  let held;
  const host = await started(t, { login: "bob", files: { ...MARKER, ...syncFile(["bob"]) } }, made => { held = holdReads(made); });
  host.vault.files.set(SYNC_FILE, syncFile(["carol"])[SYNC_FILE]);
  host.vault.emit("modify", new TFile(SYNC_FILE));
  held[0].resolve();
  await host.settle();
  assert.equal(host.plugin.isAdmin("bob"), false);
  await host.clock.advance(300);
  held[1].resolve();
  await host.settle();
  assert.deepEqual(host.plugin.admins(), ["carol"]);
  await host.clock.advance(60000);
  assert.deepEqual(host.plugin.admins(), ["carol"]);
});

test("a team file that cannot be read for a moment leaves the admins as they were, and Identity reads it again by itself", async t => {
  let failing = true;
  const host = await started(t, { login: "bob", files: { ...MARKER, ...syncFile(["carol"]) } }, made => {
    const { adapter } = made.vault, read = adapter.read;
    adapter.read = async file => { if (failing && file === SYNC_FILE) throw Object.assign(new Error("EBUSY"), { code: "EBUSY" }); return read(file); };
  });
  assert.equal(host.plugin.adminsKnown(), false);
  assert.deepEqual(host.plugin.admins(), []);
  failing = false;
  const told = host.count("orbit-identity:changed");
  await host.clock.advance(5000);
  assert.deepEqual([host.plugin.adminsKnown(), host.plugin.admins()], [true, ["carol"]]);
  assert.ok(host.count("orbit-identity:changed") > told);
  failing = true;
  host.vault.emit("modify", new TFile(SYNC_FILE));
  await host.clock.advance(1000);
  assert.deepEqual(host.plugin.admins(), ["carol"]);
});

test("a vault whose team file names no maintainers is known to have no admins", async t => {
  for (const files of [MARKER, { ...MARKER, ...syncFile([]) }]) {
    const host = await started(t, { login: "bob", files });
    assert.deepEqual([host.plugin.adminsKnown(), host.plugin.admins()], [true, []]);
    assert.ok(host.count("orbit-identity:changed") > 0);
  }
});

test("even when Identity settings are local, only maintainers verified by Orbit Sync are admins", async t => {
  for (const text of [syncFile(["bob"])[SYNC_FILE], "{ not json"]) {
    const { plugins } = withSync({ managed: false, maintainers: ["carol"] });
    const host = await started(t, { login: "bob", plugins, files: { ...MARKER, [SYNC_FILE]: text } });
    assert.deepEqual(host.plugin.admins(), ["carol"]);
    assert.equal(host.plugin.isAdmin("bob"), false);
    assert.equal(host.state.io.some(([op, path]) => op === "read" && path === SYNC_FILE), false);
  }
});

test("a damaged team file leaves the admins unknown until a good read and never erases a known list", async t => {
  const host = await started(t, { login: "bob", files: { ...MARKER, [SYNC_FILE]: "{ not json" } });
  await host.clock.advance(1000);
  assert.equal(host.plugin.adminsKnown(), false);
  assert.ok(host.plugin.problems().some(problem => problem.includes(SYNC_FILE) && problem.includes("invalid")));
  host.vault.files.set(SYNC_FILE, syncFile(["carol"])[SYNC_FILE]);
  await host.clock.advance(5000);
  assert.deepEqual([host.plugin.adminsKnown(), host.plugin.admins()], [true, ["carol"]]);
  host.vault.files.set(SYNC_FILE, '{"maintainers":');
  host.vault.emit("modify", new TFile(SYNC_FILE));
  await host.clock.advance(1000);
  assert.deepEqual(host.plugin.admins(), ["carol"]);
  host.vault.files.set(SYNC_FILE, syncFile(["dave"])[SYNC_FILE]);
  await host.clock.advance(5000);
  assert.deepEqual(host.plugin.admins(), ["dave"]);
  assert.ok(!host.plugin.problems().some(problem => problem.includes(SYNC_FILE)));
});
