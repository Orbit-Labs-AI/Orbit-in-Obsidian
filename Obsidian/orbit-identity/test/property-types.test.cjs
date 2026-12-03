"use strict";

const assert = require("node:assert/strict");
const path = require("node:path");
const { test } = require("node:test");
const { loadLocal } = require("../../orbit-collab-core/test/load.cjs");

const obsidian = new Proxy({ Platform: { isDesktopApp: true } }, { get: (stubs, name) => (name in stubs ? stubs[name] : (stubs[name] = function Stub() {})) });
const { writeMissingPropertyTypes } = loadLocal(path.resolve(__dirname, "../src/store-ops.js"), obsidian);

function vaultWith(types) {
  const files = new Map(types ? [[".obsidian/types.json", JSON.stringify({ types }, null, 2)]] : []);
  const adapter = {
    exists: async file => files.has(file),
    read: async file => files.get(file),
    write: async (file, text) => { files.set(file, text); },
  };
  return { files, app: { vault: { adapter, configDir: ".obsidian" } } };
}

const pluginFor = (app, admin = true) => ({ app, disposed: false, getActor: () => "maint", isAdmin: () => admin });
const written = files => JSON.parse(files.get(".obsidian/types.json")).types;

test("the page properties are registered with their own spelling, so Obsidian suggests Author, Owner, Agent, Reviewer and Types and never author", async () => {
  const { files, app } = vaultWith(null);
  assert.ok(await writeMissingPropertyTypes(pluginFor(app)) > 0);
  const types = written(files);
  for (const key of ["Author", "Owner", "Agent", "Reviewer", "Types"]) assert.ok(Object.hasOwn(types, key), key);
  for (const key of ["author", "owner", "agent", "reviewer", "types"]) assert.equal(Object.hasOwn(types, key), false, key);
  assert.equal(types.Owner, "text");
  assert.equal(types.Author, "multitext");
});

test("a lowercase page property that an earlier build registered takes its own spelling once and keeps its type", async () => {
  const { files, app } = vaultWith({ author: "multitext", owner: "text", reviewer: "multitext", agent: "multitext", types: "tags", added: "date", Status: "text", orbit_reviewers: "multitext" });
  const plugin = pluginFor(app);
  assert.ok(await writeMissingPropertyTypes(plugin) >= 5);
  const types = written(files);
  assert.equal(types.Types, "tags", "a type the team chose stays");
  assert.equal(types.Author, "multitext");
  assert.equal(Object.hasOwn(types, "author"), false);
  assert.equal(types.Status, "text", "a key outside the page properties keeps the spelling the team gave it");
  assert.equal(types.orbit_reviewers, "multitext");
  const again = vaultWith(types);
  assert.equal(await writeMissingPropertyTypes(pluginFor(again.app)), 0, "a second pass finds nothing to change");
  assert.equal(await writeMissingPropertyTypes(plugin), 0, "a device checks once per session");
});

test("only a maintainer writes the shared property types", async () => {
  const { files, app } = vaultWith({ author: "multitext" });
  assert.equal(await writeMissingPropertyTypes(pluginFor(app, false)), 0);
  assert.deepEqual(written(files), { author: "multitext" });
});
