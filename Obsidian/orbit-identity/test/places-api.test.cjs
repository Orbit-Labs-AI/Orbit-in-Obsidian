"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createIdentityHost } = require("./helpers/identity-host.cjs");

test("another plugin asks Identity which places stay on this device: at once for the folder 私有, after learn for the others", async t => {
  const host = await createIdentityHost(t);
  await host.plugin.load();
  const { api: { places }, places: rule } = host.plugin;
  assert.deepEqual(["私有/a.md", "Notes/Plan.md"].map(path => places.has(path)), [true, false]);
  rule.ready = async () => {};
  rule.folder = () => "Local";
  rule.ignored = async paths => paths.filter(path => path.startsWith("Notes/scratch/"));
  assert.equal(places.has("Notes/scratch/b.md"), false, "nobody has asked Git yet");
  await places.learn(["Notes/scratch/b.md", "Notes/Plan.md"]);
  assert.deepEqual(["Local/a.md", "Notes/scratch/b.md", "Notes/Plan.md"].map(path => places.has(path)), [true, true, false]);
  rule.ignored = async () => { throw new Error("Git is busy."); };
  await assert.rejects(places.learn(["Notes/Plan.md"]), { code: "NOT_READY" });
});
