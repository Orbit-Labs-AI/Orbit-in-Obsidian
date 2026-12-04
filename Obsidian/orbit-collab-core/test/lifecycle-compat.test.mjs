import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { LifecycleService } = require("../lifecycle-service.js");
const ops = require("../lifecycle-ops.js");
const actions = require("../lifecycle-actions.js");
const { place, setLayout, currentLayout } = require("../store-layout.js");

function fakeApp(files) {
  const store = new Map(files);
  const under = folder => [...store.keys()].filter(key => key.startsWith(folder + "/"));
  return {
    vault: {
      getAbstractFileByPath: () => null,
      adapter: {
        exists: async path => store.has(path) || under(path).length > 0,
        read: async path => store.get(path),
        list: async folder => {
          const files = [], folders = new Set();
          for (const key of under(folder)) { const rest = key.slice(folder.length + 1); if (rest.includes("/")) folders.add(folder + "/" + rest.split("/")[0]); else files.push(key); }
          return { files, folders: [...folders] };
        },
      },
    },
    workspace: { trigger: () => {} },
  };
}

describe("lifecycle records across builds", () => {
  it("the operation reader of 0.1.0-dev.18 and later skips the action logs beside the operations and reports no problem", async t => {
    const op = ops.withState(ops.createOperation({ id: "22222222-2222-4222-8222-222222222222", action: "archive", actor: "maint", device: "dev-a", at: "2026-12-04T01:00:00.000Z", documents: [{ path: "P.md", to: "Archive/b/P.md" }] }), "applied");
    const entry = actions.createAction({ id: "a1", at: "2026-12-04T01:00:01.000Z", device: "dev-a", actor: "maint", action: "registry.update", target: "Attachments/清单.json", cause: "operation:" + op.id, summary: "s", undo: "u", changes: [] });
    const layout = currentLayout();
    setLayout(2);
    t.after(() => setLayout(layout));
    const root = place("lifecycle");
    const app = fakeApp([[root + "/2026-12/" + op.id + ".json", ops.operationText(op)], [actions.actionFile(root, "dev-a", entry.at), actions.actionLine(entry)]]);
    const service = new LifecycleService({ app, setIssue: () => {} });
    try {
      await service.load();
      assert.deepEqual([...service.records.keys()], [op.id]);
      assert.equal(service.problems.size, 0);
    } finally { service.dispose(); }
  });

  it("an operation record keeps exactly the keys of schema 1, so an older build reads what this build writes", () => {
    const op = ops.createOperation({ id: "33333333-3333-4333-8333-333333333333", action: "archive", actor: "maint", device: "dev-a", at: "2026-12-04T01:00:00.000Z", documents: [{ path: "P.md", to: "Archive/b/P.md" }], attachments: [{ path: "Attachments/x.png", to: "Archive/b/Attachments/x.png", choice: "archive" }] });
    assert.deepEqual(Object.keys(JSON.parse(ops.operationText(op))), [...ops.KEYS]);
  });
});
