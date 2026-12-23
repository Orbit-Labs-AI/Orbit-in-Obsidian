import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { requireWithObsidian } from "./helpers/obsidian.mjs";
import { memoryApp, recordPlugin } from "./helpers/memory-vault.mjs";

const require = requireWithObsidian(import.meta.url);
const { WorkspaceService } = require("../plugins/orbit-personal/src/workspace.js");
const { hasTranslation } = require("../../orbit-core/runtime/i18n.js");
const { REASONS } = require("../core/task-graph.js");
require("../plugins/orbit-personal/src/plugin.js");

async function tasks() {
  const service = new WorkspaceService(recordPlugin(memoryApp()));
  await service.start();
  return service;
}

describe("relations between tasks", () => {
  it("a new task can be a subtask and wait for another task", async () => {
    const service = await tasks(), parent = await service.createTask({ title: "Move house" }), first = await service.createTask({ title: "Find a van" });
    const child = await service.createTask({ title: "Pack", parentId: parent.id, blockedBy: [first.id] });
    assert.equal(child.values.parentId, parent.id);
    assert.deepEqual([...child.values.blockedBy], [first.id]);
  });

  it("an existing task can get a parent, a prerequisite and a related task", async () => {
    const service = await tasks(), [a, b, c, d] = await Promise.all(["A", "B", "C", "D"].map(title => service.createTask({ title })));
    const { values } = await service.updateTask(a.id, { parentId: b.id, blockedBy: [c.id], related: [d.id] });
    assert.deepEqual([values.parentId, ...values.blockedBy, ...values.related], [b.id, c.id, d.id]);
  });

  it("a subtask stays editable after its parent and its prerequisite were deleted", async () => {
    const service = await tasks(), parent = await service.createTask({ title: "Parent" }), first = await service.createTask({ title: "First" });
    const child = await service.createTask({ title: "Child", parentId: parent.id, blockedBy: [first.id] });
    await service.removeTask(parent.id);
    await service.removeTask(first.id);
    assert.equal((await service.updateTask(child.id, { status: "done" })).values.status, "done");
    assert.equal((await service.updateTask(child.id, { parentId: "", blockedBy: [] })).values.parentId, "");
  });

  it("a relation that closes a circle or names no task is refused with a reason", async () => {
    const service = await tasks(), a = await service.createTask({ title: "A" }), b = await service.createTask({ title: "B", parentId: a.id });
    await assert.rejects(service.updateTask(a.id, { parentId: b.id }));
    await assert.rejects(service.updateTask(a.id, { parentId: a.id }));
    await assert.rejects(service.updateTask(b.id, { blockedBy: [a.id] }));
    await assert.rejects(service.createTask({ title: "C", parentId: "99999999-9999-4999-8999-999999999999" }));
    assert.equal(service.get(a.id).values.parentId, "");
    for (const reason of Object.values(REASONS)) assert.ok(hasTranslation(reason), reason);
  });
});
