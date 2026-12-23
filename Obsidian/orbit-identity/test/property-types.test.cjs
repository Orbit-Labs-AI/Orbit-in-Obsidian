"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { compose } = require("../../orbit-testkit/compose.mjs");

const file = ".obsidian/types.json";

async function vaultWith(t, types, admin = true) {
  const host = await compose({ files: types ? { [file]: JSON.stringify({ types }, null, 2) } : {} });
  t.after(() => host.dispose());
  const { writeMissingPropertyTypes } = host.sandbox().source("orbit-identity/src/store-ops.js");
  const plugin = { app: host.app, disposed: false, getActor: () => "maint", isAdmin: () => admin };
  return { write: () => writeMissingPropertyTypes(plugin), written: () => JSON.parse(host.disk.text(file)).types };
}

test("the page properties are registered with their own spelling, so Obsidian suggests Author, Owner, Agent, Reviewer and Types and never author", async t => {
  const { write, written } = await vaultWith(t, null);
  assert.ok(await write() > 0);
  const types = written();
  for (const key of ["Author", "Owner", "Agent", "Reviewer", "Types"]) assert.ok(Object.hasOwn(types, key), key);
  for (const key of ["author", "owner", "agent", "reviewer", "types"]) assert.equal(Object.hasOwn(types, key), false, key);
  assert.equal(types.Owner, "text");
  assert.equal(types.Author, "multitext");
});

test("a lowercase page property that an earlier build registered takes its own spelling once and keeps its type", async t => {
  const { write, written } = await vaultWith(t, { author: "multitext", owner: "text", reviewer: "multitext", agent: "multitext", types: "tags", added: "date", Status: "text", orbit_reviewers: "multitext" });
  assert.ok(await write() >= 5);
  const types = written();
  assert.equal(types.Types, "tags", "a type the team chose stays");
  assert.equal(types.Author, "multitext");
  assert.equal(Object.hasOwn(types, "author"), false);
  assert.equal(types.Status, "text", "a key outside the page properties keeps the spelling the team gave it");
  assert.equal(types.orbit_reviewers, "multitext");
  const again = await vaultWith(t, types);
  assert.equal(await again.write(), 0, "a second pass finds nothing to change");
  assert.equal(await write(), 0, "a device checks once per session");
});

test("only a maintainer writes the shared property types", async t => {
  const { write, written } = await vaultWith(t, { author: "multitext" }, false);
  assert.equal(await write(), 0);
  assert.deepEqual(written(), { author: "multitext" });
});
