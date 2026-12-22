"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const path = require("node:path");
const { loadLocal } = require("../../orbit-collab-core/test/load.cjs");
const { Releases, trustedRelease, validRelease } = loadLocal(path.resolve(__dirname, "../src/releases.js"), { Modal: class {}, ButtonComponent: class {} });

const record = { schema: 1, tool: "orbit-collab", version: "0.1.0", build: "0.1.0+2026.11.22", plugins: { "orbit-notify": "0.1.0" }, at: "2026-11-22T00:00:00Z", by: "yhyfhgs", title: "Orbit in Obsidian Team 0.1.0", summary: "", notes: "", guide: "" };

test("a release record is trusted only when its author is a maintainer, every commit that added it is the author's and every commit that changed it is a maintainer's; no history is no trust", () => {
  const maintainers = ["yhyfhgs", "amy"];
  assert.equal(trustedRelease(record, [{ status: "A", login: "yhyfhgs" }], maintainers), true);
  assert.equal(trustedRelease(record, [{ status: "A", login: "yhyfhgs" }, { status: "M", login: "amy" }], maintainers), true);
  assert.equal(trustedRelease(record, [{ status: "A", login: "amy" }], maintainers), false);
  assert.equal(trustedRelease(record, [{ status: "A", login: "yhyfhgs" }, { status: "M", login: "bob" }], maintainers), false);
  assert.equal(trustedRelease({ ...record, by: "bob" }, [{ status: "A", login: "bob" }], maintainers), false);
  assert.equal(trustedRelease(record, [], maintainers), false);
});

test("a release record with a field it may not hold, or whose name disagrees with its tool and version, is refused", () => {
  assert.ok(validRelease(record, "orbit-collab-v0.1.0.json"));
  assert.equal(validRelease({ ...record, extra: 1 }, "orbit-collab-v0.1.0.json"), null);
  assert.equal(validRelease(record, "orbit-collab-v0.2.0.json"), null);
});

test("release records are listed once and read again only after the folder or HEAD invalidated them, never per HEAD signature", async () => {
  const calls = { exists: 0, list: 0, stat: 0, read: 0 };
  const text = JSON.stringify(record);
  const checker = new Releases();
  checker.app = { vault: { adapter: {
    getBasePath: () => "/vault",
    exists: async () => { calls.exists++; return true; },
    list: async folder => { calls.list++; return { files: [`${folder}/orbit-collab-v0.1.0.json`], folders: [] }; },
    stat: async () => { calls.stat++; return { mtime: 1, size: text.length }; },
    read: async () => { calls.read++; return text; },
  } } };
  checker.verifiedMaintainers = () => ["yhyfhgs"];
  checker.trusted = new Set();
  checker.saveTrustedReleases = () => {};
  checker.gitReader = async () => ({ head: async () => "a".repeat(40), blobs: async () => new Map(), folderHistory: async () => new Map() });
  await checker.releases();
  await checker.releases();
  assert.equal(calls.list, 1);
  checker.invalidateReleases();
  await checker.releases();
  assert.equal(calls.list, 2);
  assert.equal(calls.read, 1, "an unchanged record is parsed once");
});
