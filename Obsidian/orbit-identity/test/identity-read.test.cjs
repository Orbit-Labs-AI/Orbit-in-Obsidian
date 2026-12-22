"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createIdentityHost } = require("./helpers/identity-host.cjs");

const FILES = {
  "Collaboration/store.json": "{\"schema\":1}\n",
  "Tools/obsidian/sync.json": JSON.stringify({ maintainers: ["carol"] }),
  "Notes/Plan.md": "Text\n",
};
const NO_GIT = "Cannot read this vault's Git repository. Git must be installed and the vault must be a repository.";

async function signedIn(t, options = {}) {
  const host = await createIdentityHost({ login: "alice", files: FILES, ...options });
  t.after(() => host.plugin.unload());
  host.warnings = [];
  await host.plugin.onload();
  host.plugin.logger.warn = (event, data) => host.warnings.push([event, data]);
  await host.layout();
  await host.plugin.access.ready();
  await host.clock.advance(2000);
  assert.equal(host.plugin.getActor(), options.signedOut ? null : "alice");
  return host;
}
const locked = host => host.plugin.access.editRefusal("Notes/Plan.md") !== null;

test("Identity carries the decision's final page check through to the tie-break write", async t => {
  const { plugin } = await signedIn(t);
  plugin.journal.tiebreak = (id, choice, options) => options?.beforeWrite?.();
  await assert.rejects(plugin.api.tiebreak("vote", "b", { beforeWrite() { throw new Error("Page deleted"); } }), /Page deleted/);
});

test("a Git call that fails leaves the member signed in and the notes editable while the Git configuration is the same", async t => {
  const host = await signedIn(t);
  host.state.identityFailure = NO_GIT;
  await host.plugin.refresh({ identity: true, journal: false });
  assert.equal(host.plugin.getActor(), "alice");
  assert.equal(locked(host), false);
  assert.deepEqual(host.plugin.problems(), []);
  await host.clock.advance(3600000);
  assert.equal(host.plugin.getActor(), "alice");
  assert.deepEqual(host.warnings.filter(([event]) => event === "identity.read-failed").map(([, data]) => data.kept), [true], "an hour of failures is reported once");
});

test("a changed Git configuration that cannot be read signs the member out, and Orbit reads it again by itself until it can", async t => {
  const host = await signedIn(t), before = host.state.identityReads, reads = () => host.state.identityReads - before;
  Object.assign(host.state, { stamp: "stamp-2", login: "alice-at-work", identityFailure: NO_GIT });
  host.windowHandlers.get("focus")();
  await host.plugin.identityCheck;
  assert.equal(host.plugin.getActor(), null);
  assert.equal(locked(host), true);
  assert.match(host.plugin.problems().join(" "), /Git must be installed/);
  assert.equal(reads(), 1);
  await host.clock.advance(5000);
  await host.settle();
  assert.equal(reads(), 2);
  host.state.identityFailure = null;
  await host.clock.advance(30000);
  await host.settle();
  assert.equal(reads(), 3);
  assert.equal(host.plugin.getActor(), "alice-at-work");
  assert.equal(locked(host), false);
  assert.deepEqual(host.plugin.problems(), []);
  await host.clock.advance(3600000);
  assert.equal(reads(), 3);
});

test("an answer of Git without a GitHub address signs the member out, whatever was known before", async t => {
  const host = await signedIn(t);
  host.state.login = null;
  await host.plugin.refresh({ identity: true, journal: false });
  assert.equal(host.plugin.getActor(), null);
});

test("a vault that is no Git repository is not asked again and again", async t => {
  const host = await signedIn(t, { stamp: "", signedOut: true, login: null }), before = host.state.identityReads;
  host.state.identityFailure = NO_GIT;
  await host.plugin.refresh({ identity: true, journal: false }).catch(() => {});
  await host.clock.advance(3600000);
  assert.equal(host.state.identityReads - before, 1);
});
