import { describe, it } from "node:test";
import assert from "node:assert/strict";

import loader from "../../orbit-testkit/loader.cjs";
import { createObsidian } from "../../orbit-testkit/obsidian.mjs";

describe("lifecycle records across builds", () => {
  it("the operation reader of 0.1.0-dev.18 and later skips the action logs beside the operations and reports no problem", async t => {
    const host = createObsidian(), { source } = host.sandbox(), layout = source("orbit-core/collab/store-layout.js"), { LifecycleService, ...ops } = source("orbit-collab-core/lifecycle-service.js"), issues = [];
    const op = ops.withState(ops.createOperation({ id: "22222222-2222-4222-8222-222222222222", action: "archive", actor: "maint", device: "dev-a", at: "2026-12-04T01:00:00.000Z", documents: [{ path: "P.md", to: "Archive/b/P.md" }] }), "applied");
    const entry = ops.createAction({ id: "a1", at: "2026-12-04T01:00:01.000Z", device: "dev-a", actor: "maint", action: "registry.update", target: "Attachments/清单.json", cause: "operation:" + op.id, summary: "s", undo: "u", changes: [] });
    layout.setStoreRoot("Collaboration");
    layout.setLayout(2);
    const root = layout.place("lifecycle");
    host.disk.outside.write(root + "/2026-12/" + op.id + ".json", ops.operationText(op));
    host.disk.outside.write(ops.actionFile(root, "dev-a", entry.at), ops.actionLine(entry));
    const service = new LifecycleService({ app: host.app, setIssue: (key, error) => { if (error) issues.push(error.message); } });
    t.after(async () => {
      service.dispose();
      await host.dispose();
    });
    await host.clock.until(service.load());
    assert.deepEqual([...service.records.keys()], [op.id]);
    assert.equal(service.problems.size, 0);
    assert.deepEqual(issues, []);
  });

  it("an operation record keeps exactly the keys of schema 1, so an older build reads what this build writes", () => {
    const ops = loader.createSandbox({}).source("orbit-collab-core/lifecycle-records.js");
    const op = ops.createOperation({ id: "33333333-3333-4333-8333-333333333333", action: "archive", actor: "maint", device: "dev-a", at: "2026-12-04T01:00:00.000Z", documents: [{ path: "P.md", to: "Archive/b/P.md" }], attachments: [{ path: "Attachments/x.png", to: "Archive/b/Attachments/x.png", choice: "archive" }] });
    assert.deepEqual(Object.keys(JSON.parse(ops.operationText(op))), [...ops.KEYS]);
  });
});
