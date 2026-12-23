import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { requireWithObsidian } from "./helpers/obsidian.mjs";
import { DEVICE_ID, memoryApp, recordPlugin } from "./helpers/memory-vault.mjs";

const require = requireWithObsidian(import.meta.url);
const { WorkspaceService } = require("../plugins/orbit-personal/src/workspace.js");
const { place } = require("../core/store-layout.js");
require("../plugins/orbit-personal/src/plugin.js");

const OTHER_DEVICE = "22222222-2222-4222-8222-222222222222";
const TASK = "33333333-3333-4333-8333-333333333333", PARENT = "44444444-4444-4444-8444-444444444444";
const HOUR = 3600000;
const { t: translated } = require("../../orbit-core/runtime/i18n.js"), hint = translated("Use a valid YYYY-MM-DD due date.");
const storedFiles = app => [...app.files.keys()].filter(path => path.startsWith(`${place("tasksDb")}/`));
const fileOf = (app, device) => storedFiles(app).find(path => path.includes(device));
const linesOf = (app, path) => app.files.get(path).split("\n").filter(Boolean);

async function device(app, id = DEVICE_ID) {
  const plugin = Object.assign(recordPlugin(app), { deviceId: () => id }), service = new WorkspaceService(plugin);
  await service.start();
  return { plugin, service };
}
async function reopened(app, id = DEVICE_ID) {
  const { service } = await device(app, id);
  return service;
}

describe("a task file on this device", () => {
  it("whose last line was cut off keeps the task saved after it", async () => {
    const app = memoryApp(), { service } = await device(app);
    await service.createTask({ title: "First" }, TASK);
    const path = fileOf(app, DEVICE_ID);
    app.put(path, `${app.files.get(path)}{"schema":1,"op":"create","id":"`);
    const later = await reopened(app);
    await later.createTask({ title: "Second" }, PARENT);
    const again = await reopened(app);
    assert.deepEqual(again.list().map(task => task.values.title).sort(), ["First", "Second"]);
  });

  it("that another program holds keeps its tasks on the list, says so, and is read again by itself", async t => {
    const app = memoryApp(), { service, plugin } = await device(app);
    await service.createTask({ title: "Kept" }, TASK);
    await service.loadDb();
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const { read } = app.vault.adapter;
    app.vault.adapter.read = async path => {
      if (path.startsWith(place("tasksDb"))) throw Object.assign(new Error("EBUSY: resource busy"), { code: "EBUSY" });
      return read(path);
    };
    service.scheduleDbReload(0);
    t.mock.timers.tick(0);
    await service.queue;
    assert.equal(service.get(TASK)?.values.title, "Kept");
    assert.ok(plugin.issues.has("tasks-db"));
    app.vault.adapter.read = read;
    t.mock.timers.tick(2000);
    await service.queue;
    assert.equal(plugin.issues.has("tasks-db"), false);
    assert.equal(service.get(TASK)?.values.title, "Kept");
    service.dispose();
  });

  it("that cannot be written refuses the task in one plain sentence and leaves the list as it was", async () => {
    const app = memoryApp(), { service } = await device(app);
    app.vault.adapter.write = async () => { throw Object.assign(new Error("ENOSPC: no space left on device, write"), { code: "ENOSPC" }); };
    await assert.rejects(service.createTask({ title: "Lost" }, TASK), error => !error.message.includes("ENOSPC") && error.cause?.code === "ENOSPC");
    assert.equal(service.get(TASK), null);
  });
});

describe("one task on two devices", () => {
  it("takes the change of a device whose clock is behind", async t => {
    const app = memoryApp(), now = Date.parse("2026-12-20T12:00:00Z");
    t.mock.timers.enable({ apis: ["Date"], now });
    const ahead = await device(app, OTHER_DEVICE);
    await ahead.service.createTask({ title: "Shared", status: "todo" }, TASK);
    t.mock.timers.setTime(now - HOUR);
    const behind = await device(app);
    const saved = await behind.service.updateTask(TASK, { status: "done" });
    assert.equal(saved.values.status, "done");
    assert.equal((await reopened(app)).get(TASK).values.status, "done");
    await behind.service.removeTask(TASK);
    assert.equal((await reopened(app)).get(TASK), null, "a deletion holds as well");
  });

  it("keeps both changes when the devices changed different fields", async () => {
    const app = memoryApp(), first = await device(app);
    await first.service.createTask({ title: "Shared" }, TASK);
    const second = await device(app, OTHER_DEVICE);
    await first.service.updateTask(TASK, { priority: "high" });
    await second.service.updateTask(TASK, { due: "2026-12-31" });
    const { values } = (await reopened(app)).get(TASK);
    assert.equal(values.priority, "high");
    assert.equal(values.due, "2026-12-31");
  });

  it("refuses a change that was made before the other device's change was seen", async () => {
    const app = memoryApp(), first = await device(app);
    await first.service.createTask({ title: "Shared" }, TASK);
    const second = await device(app, OTHER_DEVICE);
    const shown = await first.service.updateTask(TASK, { title: "Mine" });
    await second.service.updateTask(TASK, { title: "Theirs" });
    await first.service.loadDb();
    first.service.rebuild();
    await assert.rejects(first.service.updateTask(TASK, { title: "Again" }, { expectedHeads: shown.heads }), { code: "CONFLICT" });
  });

  it("writes only to the file of its own device", async () => {
    const app = memoryApp(), first = await device(app);
    await first.service.createTask({ title: "Shared" }, TASK);
    const second = await device(app, OTHER_DEVICE);
    await second.service.updateTask(TASK, { status: "done" });
    assert.equal(linesOf(app, fileOf(app, DEVICE_ID)).length, 1);
    assert.equal(linesOf(app, fileOf(app, OTHER_DEVICE)).length, 1);
  });
});

describe("a task that was deleted on one device", () => {
  it("does not come back because another device followed a renamed note, but does when a person went on editing it", async t => {
    t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-20T12:00:00Z") });
    const app = memoryApp(), first = await device(app);
    await first.service.createTask({ title: "Shared", links: ["Notes/a.md"] }, TASK);
    const second = await device(app, OTHER_DEVICE);
    t.mock.timers.tick(HOUR);
    await first.service.removeTask(TASK);
    t.mock.timers.tick(HOUR);
    await second.service.followRename("Notes/b.md", "Notes/a.md");
    assert.equal((await reopened(app)).get(TASK), null);
    t.mock.timers.tick(HOUR);
    await second.service.updateTask(TASK, { title: "Still needed" });
    const { values } = (await reopened(app)).get(TASK);
    assert.deepEqual([values.title, ...values.links], ["Still needed", "Notes/b.md"]);
  });
});

describe("a due date that no calendar has", () => {
  it("is refused, but a task that an earlier version stored with one stays on the list and can be edited", async () => {
    const app = memoryApp(), stored = { title: "Old", due: "2027-02-31" };
    app.put(`${place("tasksDb")}/2026-12/local--${OTHER_DEVICE}.jsonl`, `${JSON.stringify({ schema: 1, op: "create", id: TASK, at: "2026-12-20T10:00:00.000Z", rev: 1, values: stored })}\n`);
    const { service } = await device(app);
    assert.equal(service.get(TASK).values.due, "2027-02-31");
    assert.equal((await service.updateTask(TASK, { ...stored, status: "done" })).values.status, "done");
    await assert.rejects(service.updateTask(TASK, { due: "2027-04-31" }), { message: hint });
    await assert.rejects(service.createTask({ title: "New", due: "2027-02-31" }), { message: hint });
    assert.equal((await service.updateTask(TASK, { due: "2028-02-29" })).values.due, "2028-02-29");
  });
});

describe("saving a task without a change", () => {
  it("writes nothing", async () => {
    const app = memoryApp(), { service } = await device(app);
    const created = await service.createTask({ title: "Same", labels: ["a"] }, TASK);
    const again = await service.updateTask(TASK, { title: "Same", labels: ["a"], status: "todo" }, { expectedHeads: created.heads });
    assert.deepEqual(again.heads, created.heads);
    assert.equal(linesOf(app, fileOf(app, DEVICE_ID)).length, 1);
  });
});

describe("two changes at once", () => {
  it("both stay when two notes are linked to a task at the same time", async () => {
    const app = memoryApp(), { service } = await device(app);
    await service.createTask({ title: "Linked" }, TASK);
    await Promise.all([service.linkDocument(TASK, "Notes/a.md"), service.linkDocument(TASK, "Notes/b.md")]);
    assert.deepEqual([...service.get(TASK).values.links], ["Notes/a.md", "Notes/b.md"]);
  });
});
