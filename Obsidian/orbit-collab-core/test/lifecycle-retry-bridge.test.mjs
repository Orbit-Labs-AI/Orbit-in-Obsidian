import { after, describe, it } from "node:test";
import assert from "node:assert/strict";

import { createObsidian } from "../../orbit-testkit/obsidian.mjs";

const host = createObsidian(), { source } = host.sandbox();
after(() => host.dispose());
const { dispatchRequest } = source("orbit-identity/src/request-router.js"), { LifecycleService, ...ops } = source("orbit-collab-core/lifecycle-service.js");

const OP = "00000000-0000-4000-8000-000000000071";
const partial = () => ops.withState(ops.createOperation({ id: OP, action: "archive", actor: "alice", device: "d1", at: "2026-12-03T10:00:00.000Z",
  documents: [{ path: "Notes/a.md", to: "Archive/Notes/a.md" }], attachments: [{ path: "Pictures/a.png", to: "Archive/Pictures/a.png", choice: "archive" }] }), "partial", [{ target: "Pictures/a.png", error: "Destination file already exists!" }]);

function bridgeFor(actor, admins = []) {
  const ran = [];
  const plugin = { app: host.app, assertActive() {}, getActor: () => actor, isAdmin: login => admins.includes(login), setIssue() {}, logger: null, workspaceService: { assertWrite() {} } };
  const service = new LifecycleService(plugin);
  service.records.set(OP, partial());
  service.again = async op => { ran.push(op.id); return ops.withState(op, "applied", []); };
  plugin.referencesService = () => service;
  return { plugin, ran };
}

describe("lifecycle.retry through the request router", () => {
  it("reaches the service with the operation's ID for the member who ran it and for a maintainer, and refuses another member", async () => {
    const own = bridgeFor("alice");
    const result = await dispatchRequest(own.plugin, { operation: "lifecycle.retry", operationId: OP }, {});
    assert.deepEqual(own.ran, [OP]);
    assert.equal(result.state, "applied");
    const maintainer = bridgeFor("maint", ["maint"]);
    await dispatchRequest(maintainer.plugin, { operation: "lifecycle.retry", operationId: OP }, {});
    assert.deepEqual(maintainer.ran, [OP]);
    const other = bridgeFor("bob");
    await assert.rejects(() => dispatchRequest(other.plugin, { operation: "lifecycle.retry", operationId: OP }, {}), /member who ran it or a maintainer/);
    assert.deepEqual(other.ran, []);
  });
});

describe("lifecycle.health and lifecycle.log after the lifecycle service shut down", () => {
  it("answer with the bridge's refusal for a service that is not running, not with a TypeError", async () => {
    const { plugin } = bridgeFor("maint", ["maint"]);
    const service = plugin.referencesService();
    service.disposed = true; service.monitorValue = null;
    for (const operation of ["lifecycle.health", "lifecycle.log"]) {
      await assert.rejects(() => dispatchRequest(plugin, { operation }, {}), error => error?.code === "NOT_READY" && /lifecycle service is not running/.test(error.message), operation);
    }
  });
});
