import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { createObsidian } from "../../orbit-testkit/obsidian.mjs";

const SERVICE = "orbit-personal/plugins/orbit-personal", SETTINGS = ".obsidian/plugins/orbit-personal/data.json";

async function vault(t, files, { disk, clock } = {}) {
  const host = createObsidian({ ...(disk ? { disk, clock } : { files: { [SETTINGS]: "{\"language\":\"en\",\"guide\":\"dismissed\"}", ...files } }) });
  t.after(() => host.dispose());
  await host.clock.until(host.start([SERVICE]));
  await host.clock.advance(5000);
  const { api } = host.app.plugins.plugins["orbit-personal"];
  return { host, api, wait: promise => host.clock.until(promise), text: path => host.disk.text(path) };
}
const titles = api => api.list("task").map(({ values }) => values.title).sort();

describe("the record service in a vault", () => {
  it("starts, stores a task, follows its note and reads both again after a restart", async t => {
    const { host, api, wait, text } = await vault(t, { "Notes/plan.md": "- [ ] Call\n" });
    assert.equal(api.status().state, "ready");
    assert.deepEqual(titles(api), ["Call"]);
    const parent = await wait(api.workspace.createTask({ title: "Trip" })), child = await wait(api.workspace.createTask({ title: "Tickets", parentId: parent.id, links: ["Notes/plan.md"] }));
    await wait(host.fileManager.renameFile(host.vault.getFileByPath("Notes/plan.md"), "Travel plan.md"));
    await host.clock.advance(1000);
    assert.deepEqual([...api.get("task", child.id).values.links], ["Travel plan.md"]);
    const note = api.list("task").find(({ values }) => values.title === "Call");
    await wait(api.workspace.updateTask(note.id, { status: "done" }, { expectedHeads: note.heads }));
    assert.equal(text("Travel plan.md"), "- [x] Call\n");
    await wait(host.unload("orbit-personal"));
    await wait(host.load(SERVICE));
    await host.clock.advance(5000);
    const again = host.app.plugins.plugins["orbit-personal"].api;
    assert.deepEqual(titles(again), ["Call", "Tickets", "Trip"]);
    assert.equal(again.get("task", child.id).values.parentId, parent.id);
  });

  it("ticks a checkbox in a note that is being written, and the typed words and their undo stay", async t => {
    const { host, api, wait, text } = await vault(t, { "day.md": "- [ ] Ship\n" }), leaf = host.workspace.getLeaf("tab");
    await wait(leaf.openFile(host.vault.getFileByPath("day.md")));
    const { editor } = leaf.view;
    editor.replaceRange("Typed\n", editor.offsetToPos(editor.getValue().length));
    await wait(api.workspace.updateTask(api.list("task")[0].id, { status: "done" }));
    assert.equal(editor.getValue(), "- [x] Ship\nTyped\n");
    await host.clock.advance(3000);
    assert.equal(text("day.md"), "- [x] Ship\nTyped\n");
    editor.undo();
    assert.equal(editor.getValue(), "- [x] Ship\n");
  });

  it("shows what another program writes: tasks of another device, a new checkbox and a changed scope", async t => {
    const { host, api } = await vault(t, {}), device = "22222222-2222-4222-8222-222222222222", id = "33333333-3333-4333-8333-333333333333";
    host.disk.outside.write(`Orbit/data/tasks/2026-12/local--${device}.jsonl`, `${JSON.stringify({ schema: 1, op: "create", id, at: "2026-12-20T10:00:00.000Z", rev: 1, values: { title: "Phone" } })}\n`);
    host.disk.outside.write("Private/a.md", "- [ ] Private\n");
    await host.clock.advance(5000);
    assert.deepEqual(titles(api), ["Phone", "Private"]);
    host.disk.outside.write("Orbit/data/scope.json", JSON.stringify({ schema: 1, watchedFolders: [], excludedFolders: ["Private"] }));
    await host.clock.advance(5000);
    assert.deepEqual(titles(api), ["Phone"]);
  });
});
