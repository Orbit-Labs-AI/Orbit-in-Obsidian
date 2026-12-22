"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createIdentityHost } = require("./helpers/identity-host.cjs");

const MARKER = { "Collaboration/store.json": "{\"schema\":1}\n" };
const syncFile = maintainers => ({ "Tools/obsidian/sync.json": JSON.stringify({ maintainers }) });

async function started(t, options) {
  const host = await createIdentityHost(options);
  t.after(() => { if (!host.plugin.disposed) host.plugin.unload(); });
  await host.plugin.onload();
  await host.layout();
  return host;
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
});
