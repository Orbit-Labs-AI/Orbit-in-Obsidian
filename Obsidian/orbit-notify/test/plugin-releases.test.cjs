"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const { createSyncFake } = require("../../orbit-testkit/index.mjs");
const { createMembers, notifyHost } = require("./helpers/notify.cjs");

const record = { schema: 1, tool: "orbit-collab", version: "0.1.0", build: "0.1.0+2026.11.22", plugins: { "orbit-notify": "0.1.0" }, at: "2026-11-22T00:00:00Z", by: "yhyfhgs", title: "Orbit in Obsidian Team 0.1.0", summary: "", notes: "", guide: "" };

test("a release record is trusted only when its author is a maintainer, every commit that added it is the author's and every commit that changed it is a maintainer's; no history is no trust", t => {
  const { trustedRelease } = notifyHost(t).source("orbit-notify/src/releases.js");
  const maintainers = ["yhyfhgs", "amy"];
  assert.equal(trustedRelease(record, [{ status: "A", login: "yhyfhgs" }], maintainers), true);
  assert.equal(trustedRelease(record, [{ status: "A", login: "yhyfhgs" }, { status: "M", login: "amy" }], maintainers), true);
  assert.equal(trustedRelease(record, [{ status: "A", login: "amy" }], maintainers), false);
  assert.equal(trustedRelease(record, [{ status: "A", login: "yhyfhgs" }, { status: "M", login: "bob" }], maintainers), false);
  assert.equal(trustedRelease({ ...record, by: "bob" }, [{ status: "A", login: "bob" }], maintainers), false);
  assert.equal(trustedRelease(record, [], maintainers), false);
});

test("a release record with a field it may not hold, or whose name disagrees with its tool and version, is refused", t => {
  const { validRelease } = notifyHost(t).source("orbit-notify/src/releases.js");
  assert.ok(validRelease(record, "orbit-collab-v0.1.0.json"));
  assert.equal(validRelease({ ...record, extra: 1 }, "orbit-collab-v0.1.0.json"), null);
  assert.equal(validRelease(record, "orbit-collab-v0.2.0.json"), null);
});

test("release records are listed once and read again only after the folder or HEAD invalidated them, never per HEAD signature", async t => {
  const members = createMembers(t), { plugin, app, source } = await members.device("bob");
  const folder = source("orbit-collab-core/store-layout.js").place("releases"), path = folder + "/orbit-collab-v0.1.0.json", text = JSON.stringify(record), head = "a".repeat(40);
  members.disk.outside.write(path, text);
  app.plugins.plugins["orbit-sync"] = { api: { ...createSyncFake(), teamSettings: () => ({ managed: true, editable: false, maintainers: ["yhyfhgs"], local: [] }) } };
  plugin.gitReader = async () => ({ head: async () => head, blobs: async () => new Map([[head + ":" + path, { text }]]), folderHistory: async () => new Map([[path, [{ status: "A", login: "yhyfhgs" }]]]), dispose() {} });
  const calls = op => members.disk.gate.log.filter(entry => entry.op === op && entry.path === (op === "readdir" ? folder : path)).length;
  const titles = async () => (await plugin.releases()).map(release => release.title);
  assert.deepEqual([await titles(), await titles()], [[record.title], [record.title]]);
  assert.equal(calls("readdir"), 1);
  plugin.invalidateReleases();
  assert.deepEqual(await titles(), [record.title]);
  assert.equal(calls("readdir"), 2);
  assert.equal(calls("readFile"), 1, "an unchanged record is parsed once");
});
