"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createPageHost, page } = require("./helpers/page-host.cjs");

const path = "Notes/Plan.md";

async function host(t) {
  const h = await createPageHost(t, { actor: "bob", files: { [path]: page({ Owner: "alice", Author: ["alice"] }) } });
  h.load("orbit-collab-core/store-layout.js").setLayout(1);
  const { migrateStoreLayout } = h.load("orbit-identity/src/store-ops.js");
  h.plugin.migrateStore = args => migrateStoreLayout(h.plugin, args);
  h.plugin.refresh = async () => {};
  h.plugin.team = () => ({ tieBreaker: "carol" });
  await h.plugin.access.ready();
  return h;
}

test("the bridge distinguishes a refusal before a write from a write whose outcome is unknown", async t => {
  const h = await host(t), wrong = [];
  for (const [operation, args, expected] of [
    ["document.owner", { path, to: "bob" }, "FORBIDDEN"],
    ["document.normalizeAll", { dryRun: false }, "FORBIDDEN"],
    ["maintenance.clean", { dryRun: false, shared: true }, "FORBIDDEN"],
    ["store.migrate", { force: true }, "FORBIDDEN"],
    ["history.compact", {}, "FORBIDDEN"],
    ["document.author", { path: "Notes/Gone.md", member: "bob" }, "NOT_FOUND"],
    ["document.authors", { path, set: "bob" }, "INVALID_ARGUMENT"],
    ["document.reviewers", { path, set: ["absent"] }, "INVALID_ARGUMENT"],
    ["document.normalizeAll", { limit: 0 }, "INVALID_ARGUMENT"],
    ["document.normalizeAll", { final: "yes" }, "INVALID_ARGUMENT"],
    ["maintenance.clean", { shared: "no" }, "INVALID_ARGUMENT"],
    ["store.migrate", { force: "yes" }, "INVALID_ARGUMENT"],
  ]) {
    const code = await h.request(operation, args).then(() => "accepted", error => error.code);
    if (code !== expected) wrong.push({ operation, expected, code });
  }
  assert.deepEqual(wrong, []);
  assert.deepEqual(h.writes(), []);
  h.disk.faults.fail("writeFile", { path });
  await assert.rejects(h.request("document.author", { path, member: "bob" }), { code: "FAILED" });
});

test("a page path that climbs out of the vault, starts at its root or is missing is refused as a wrong path, never as a missing account", async t => {
  const h = await host(t), reached = [];
  Object.assign(h.plugin.workspaceService, { createDocument: p => reached.push(p), updateDocument: p => reached.push(p) });
  for (const operation of ["document.create", "document.update"]) {
    for (const wrong of ["../outside.md", "/absolute.md", "Notes//Plan.md", undefined]) {
      const error = await h.request(operation, { path: wrong }).then(() => ({ code: "accepted" }), refused => refused);
      assert.equal(error.code, "INVALID_ARGUMENT", `${operation} ${wrong}: ${error.message}`);
    }
  }
  assert.deepEqual(reached, []);
});

test("an unavailable account, an ongoing operation and a waiting team return actionable errors", async t => {
  const h = await host(t);
  h.state.actor = null;
  for (const operation of ["document.normalizeAll", "maintenance.clean", "store.migrate"]) {
    await assert.rejects(h.request(operation), { code: "NOT_READY" }, operation);
  }
  h.state.actor = "carol";
  h.extension.pagePeople.normalizing = h.plugin.cleaning = h.plugin.storeClaimed = true;
  for (const operation of ["document.normalizeAll", "maintenance.clean", "store.migrate"]) {
    await assert.rejects(h.request(operation, operation === "store.migrate" ? {} : { dryRun: false }), { code: "CONFLICT" }, operation);
  }
  h.plugin.storeClaimed = false;
  h.plugin.storeReadiness = () => ({ waiting: ["bob"] });
  await assert.rejects(h.request("store.migrate"), { code: "NOT_READY" });
  assert.deepEqual(h.writes(), []);
});

test("document.update forwards the reviewed document hash and fails clearly on older workspace providers", async t => {
  const { plugin } = await host(t), request = { operation: "document.update", path, patch: { priority: "high" }, expectedHash: "hash" };
  await assert.rejects(plugin.request(request), /unavailable/);
  let received;
  plugin.workspaceService.updateDocument = (...args) => { received = args; return "saved"; };
  assert.equal(await plugin.request(request), "saved");
  assert.deepEqual(received, [path, request.patch, "hash"]);
  for (const policyRevision of ["", "0123456789abcdef"]) {
    assert.equal(await plugin.request({ ...request, policyRevision }), "saved");
    assert.deepEqual(received, [path, request.patch, "hash", { policyRevision }]);
  }
});
