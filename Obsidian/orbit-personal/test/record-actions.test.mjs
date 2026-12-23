import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { requireWithObsidian } from "./helpers/obsidian.mjs";
import { DEVICE_ID, memoryApp, recordPlugin } from "./helpers/memory-vault.mjs";

const require = requireWithObsidian(import.meta.url);
const { WorkspaceService } = require("../plugins/orbit-personal/src/workspace.js");
const OrbitPersonalPlugin = require("../plugins/orbit-personal/src/plugin.js");
const { rebuild } = require("../plugins/orbit-personal/src/maintenance.js");
const { ensureStore } = require("../plugins/orbit-personal/src/store-start.js");
const { canvasData } = require("../plugins/orbit-personal/src/canvas.js");
const { place } = require("../core/store-layout.js");

const TASK = "33333333-3333-4333-8333-333333333333", OTHER = "44444444-4444-4444-8444-444444444444", OTHER_DEVICE = "22222222-2222-4222-8222-222222222222";
const AT = "2026-12-20T10:00:00.000Z";
const busy = () => Object.assign(new Error("EBUSY: resource busy"), { code: "EBUSY" });
const createLine = title => `${JSON.stringify({ schema: 1, op: "create", id: TASK, at: AT, rev: 1, values: { title } })}\n`;
const otherFile = `${place("tasksDb")}/2026-12/local--${OTHER_DEVICE}.jsonl`;

async function started(app = memoryApp()) {
  const plugin = recordPlugin(app), service = new WorkspaceService(plugin);
  await service.start();
  return { app, plugin, service };
}
async function host(app = memoryApp()) {
  const { service } = await started(app), plugin = Object.create(OrbitPersonalPlugin.prototype);
  Object.assign(plugin, { app, disposed: false, started: true, layoutReady: true, workspaceStarted: true, issues: {}, listeners: new Set(), dialogs: new Set(), renderStatus() {}, workspaceService: service });
  return plugin;
}

describe("reading everything again", () => {
  it("a refresh reads the stored tasks too, not only the notes", async () => {
    const plugin = await host();
    plugin.app.put(otherFile, createLine("Arrived"));
    await plugin.refresh();
    assert.equal(plugin.workspaceService.get(TASK)?.values.title, "Arrived");
  });

  it("a scan that an agent asks for reads the stored tasks too", async () => {
    const plugin = await host();
    plugin.app.put(otherFile, createLine("Arrived"));
    assert.equal((await plugin.request({ operation: "workspace.scan" })).items, 1);
  });

  it("rebuilding the caches reads a note again even when its size and time are the same", async () => {
    const app = memoryApp(), file = app.put("Notes/a.md", "- [ ] One\n"), plugin = await host(app);
    app.files.set("Notes/a.md", "- [ ] Two\n");
    assert.equal(file.stat.size, 10);
    await rebuild(plugin);
    assert.deepEqual(plugin.workspaceService.list().map(record => record.values.title), ["Two"]);
  });
});

describe("the first step of the getting started guide", () => {
  it("is open while the vault holds only checkboxes, and done with the first task", async () => {
    const app = memoryApp();
    app.put("Notes/a.md", "- [ ] One\n");
    const { service } = await started(app);
    assert.equal(service.hasAny(), false);
    await service.createTask({ title: "Mine" });
    assert.equal(service.hasAny(), true);
  });
});

describe("the store at the start", () => {
  it("is not created anew over a marker that Obsidian cannot find for a moment", async () => {
    const app = memoryApp(), marker = "{\"schema\":1,\"store\":\"orbit-personal\",\"layout\":1,\"migratedSchema\":1}\n";
    app.put(place("marker"), marker);
    app.vault.adapter.exists = async () => false;
    assert.equal(await ensureStore(app), false);
    assert.equal(app.files.get(place("marker")), marker);
  });
});

describe("whiteboard positions", () => {
  it("stay while the file of their task cannot be read", async () => {
    const app = memoryApp(), { read } = app.vault.adapter, own = `${place("state")}/whiteboard--${DEVICE_ID}.jsonl`;
    app.put(otherFile, createLine("Placed"));
    app.put(own, `${JSON.stringify({ id: TASK, x: 10, y: 20, at: AT })}\n`);
    app.vault.adapter.read = async path => { if (path === otherFile) throw busy(); return read(path); };
    const { service } = await started(app);
    await service.setBoardLayout({ nodes: [{ id: OTHER, x: 1, y: 2, at: AT }] });
    assert.ok(app.files.get(own).includes(TASK));
    app.vault.adapter.read = read;
    await service.reloadDb();
    await service.setBoardLayout({ nodes: [] });
    assert.ok(app.files.get(own).includes(TASK));
    assert.equal(app.files.get(own).includes(OTHER), false, "a position without a task goes once everything was read");
    service.dispose();
  });
});

describe("an export to Canvas", () => {
  it("of an empty list is refused instead of exporting every task", async () => {
    const { app, service } = await started();
    await service.createTask({ title: "Not shown" }, TASK);
    await assert.rejects(service.exportCanvas([]));
    assert.equal([...app.files.keys()].some(path => path.endsWith(".canvas")), false);
  });

  it("writes its captions in the language of the interface", async () => {
    const { service } = await started(), record = await service.createTask({ title: "Read", status: "in-progress" }, TASK);
    const { nodes } = canvasData([record]), group = nodes.find(node => node.type === "group");
    assert.equal(group.label, "进行中");
    assert.equal(nodes.filter(node => node.type === "text").some(node => /Snapshot|Linked source|in-progress/.test(node.text)), false);
  });

  it("keeps an earlier export of the same second", async t => {
    t.mock.timers.enable({ apis: ["Date"], now: Date.parse(AT) });
    const { service } = await started();
    await service.createTask({ title: "Read" }, TASK);
    const first = await service.exportCanvas([TASK]), second = await service.exportCanvas([TASK]);
    assert.notEqual(first.path, second.path);
  });
});

describe("a task that is a note", () => {
  it("is not deleted from Board without a word", async () => {
    const app = memoryApp();
    app.put("Notes/task.md", "---\norbit_kind: document-task\norbit_status: todo\n---\nText\n");
    const { service } = await started(app), [record] = service.list();
    await assert.rejects(service.removeTask(record.id));
    assert.equal(service.list().length, 1);
  });
});

describe("a request of an agent", () => {
  it("with a field that no task has, a title that is too long or a bad place in the order is refused, so nothing is lost silently", async () => {
    const plugin = await host();
    await assert.rejects(plugin.request({ operation: "task.create", values: { title: "Read", dueDate: "2026-12-31" } }));
    await assert.rejects(plugin.request({ operation: "task.create", values: { title: "x".repeat(301) } }));
    const task = await plugin.request({ operation: "task.create", values: { title: "Read", due: "2026-12-31" } });
    await assert.rejects(plugin.request({ operation: "task.update", id: task.id, patch: { state: "done" }, expectedHeads: task.heads }));
    await assert.rejects(plugin.request({ operation: "task.update", id: task.id, patch: { rank: "first" }, expectedHeads: task.heads }));
    await assert.rejects(plugin.request({ operation: "task.link", taskId: task.id, expectedHeads: task.heads }));
    assert.deepEqual(plugin.workspaceService.get(task.id).heads, task.heads);
  });
});
