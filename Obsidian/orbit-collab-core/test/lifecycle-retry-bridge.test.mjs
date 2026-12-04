import { describe, it } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const { loadLocal } = require("./load.cjs");
const { host } = require("./comment-dom.cjs");
const { dispatchRequest } = loadLocal(path.join(here, "../../orbit-identity/src/request-router.js"), host);
const { LifecycleService } = require("../lifecycle-service.js");
const ops = require("../lifecycle-ops.js");

const OP = "00000000-0000-4000-8000-000000000071";
const partial = () => ops.withState(ops.createOperation({ id: OP, action: "archive", actor: "alice", device: "d1", at: "2026-12-03T10:00:00.000Z",
  documents: [{ path: "Notes/a.md", to: "Archive/Notes/a.md" }], attachments: [{ path: "Pictures/a.png", to: "Archive/Pictures/a.png", choice: "archive" }] }), "partial", [{ target: "Pictures/a.png", error: "Destination file already exists!" }]);

function bridgeFor(actor, admins = []) {
  const ran = [];
  const plugin = { assertActive() {}, getActor: () => actor, isAdmin: login => admins.includes(login), setIssue() {}, logger: null, workspaceService: { assertWrite() {} } };
  const service = new LifecycleService(plugin);
  service.records.set(OP, partial());
  service.run = async op => { ran.push(op.id); return ops.withState(op, "applied", []); };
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
