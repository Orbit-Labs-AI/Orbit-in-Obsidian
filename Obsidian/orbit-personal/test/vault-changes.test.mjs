import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { requireWithObsidian } from "./helpers/obsidian.mjs";
import { DEVICE_ID, memoryApp, recordPlugin } from "./helpers/memory-vault.mjs";

const require = requireWithObsidian(import.meta.url);
const { WorkspaceService } = require("../plugins/orbit-personal/src/workspace.js");
const OrbitPersonalPlugin = require("../plugins/orbit-personal/src/plugin.js");
const { place } = require("../core/store-layout.js");

const TASK = "33333333-3333-4333-8333-333333333333", OTHER_DEVICE = "22222222-2222-4222-8222-222222222222";
const busy = () => Object.assign(new Error("EBUSY: resource busy"), { code: "EBUSY" });
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise(resolve => setImmediate(resolve)); };

function vault(options) {
  const app = memoryApp(options), handlers = new Map(), events = [];
  const listen = source => (name, run) => { handlers.set(`${source}:${name}`, [...(handlers.get(`${source}:${name}`) || []), run]); return {}; };
  app.vault.on = listen("vault");
  app.metadataCache.on = listen("index");
  app.workspace.on = listen("workspace");
  app.workspace.trigger = name => { events.push(name); };
  const fire = (name, ...given) => { for (const run of handlers.get(name) || []) run(...given); };
  const move = (from, to) => { const text = app.files.get(from); void app.vault.delete({ path: from }); fire("vault:rename", app.put(to, text), from); };
  return { app, fire, move, events };
}
async function started(app) {
  const plugin = recordPlugin(app), service = new WorkspaceService(plugin);
  await service.start();
  return { plugin, service };
}
const titles = service => service.list().map(record => record.values.title).sort();
const createLine = title => `${JSON.stringify({ schema: 1, op: "create", id: TASK, at: "2026-12-20T10:00:00.000Z", rev: 1, values: { title } })}\n`;
const otherFile = `${place("tasksDb")}/2026-12/local--${OTHER_DEVICE}.jsonl`;

describe("a note that is renamed or moved in Obsidian", () => {
  it("keeps the tasks that link to it, and the task does not count as edited", async () => {
    const { app, move } = vault(), { service } = await started(app);
    app.put("Notes/a.md", "A\n");
    const task = await service.createTask({ title: "Read", note: "Notes/a.md", links: ["Notes/a.md", "Notes/b.md"] }, TASK);
    move("Notes/a.md", "Archive/a.md");
    await service.queue;
    const { values } = service.get(TASK);
    assert.equal(values.note, "Archive/a.md");
    assert.deepEqual([...values.links], ["Archive/a.md", "Notes/b.md"]);
    assert.equal(values.updatedAt, task.values.updatedAt);
    const again = (await started(app)).service.get(TASK);
    assert.deepEqual([...again.values.links], ["Archive/a.md", "Notes/b.md"]);
  });

  it("is followed when its folder is renamed", async () => {
    const { app, fire } = vault(), { service } = await started(app);
    await service.createTask({ title: "Read", links: ["Old/a.md", "Older/a.md"] }, TASK);
    fire("vault:rename", { path: "New", children: [] }, "Old");
    await service.queue;
    assert.deepEqual([...service.get(TASK).values.links], ["New/a.md", "Older/a.md"]);
  });
});

describe("a change that arrives at an awkward moment", () => {
  it("is on the list when another device's tasks arrive while the start still reads", async () => {
    const { app, fire } = vault(), plugin = recordPlugin(app), service = new WorkspaceService(plugin), { cachedRead } = app.vault;
    app.put("Notes/a.md", "- [ ] Note\n");
    app.vault.cachedRead = async file => {
      if (!app.files.has(otherFile)) fire("vault:create", app.put(otherFile, createLine("Arrived")));
      return cachedRead(file);
    };
    await service.start();
    await service.settle();
    assert.deepEqual(titles(service), ["Arrived", "Note"]);
    service.dispose();
  });

  it("is read after a scan that was already past the note", async t => {
    const { app, fire } = vault(), { service } = await started(app), { cachedRead } = app.vault;
    t.mock.timers.enable({ apis: ["setTimeout"] });
    app.put("Notes/a.md", "- [ ] One\n");
    let finish;
    app.vault.cachedRead = file => new Promise(resolve => { finish = () => resolve(cachedRead(file)); });
    const scan = service.scan();
    await settle();
    fire("vault:create", app.put("Notes/b.md", "- [ ] Two\n"));
    t.mock.timers.tick(250);
    app.vault.cachedRead = cachedRead;
    finish();
    await scan;
    await settle();
    t.mock.timers.tick(250);
    await settle();
    assert.deepEqual(titles(service), ["One", "Two"]);
    service.dispose();
  });

  it("shows the first checkbox of a note as soon as Obsidian's index knows it", async t => {
    let indexed = false;
    const { app, fire } = vault({ fileCache: () => ({ listItems: indexed ? [{ task: " " }] : [] }) }), file = app.put("Notes/a.md", "Text\n"), { service } = await started(app);
    t.mock.timers.enable({ apis: ["setTimeout"] });
    fire("vault:modify", app.put("Notes/a.md", "- [ ] First\n"));
    t.mock.timers.tick(250);
    await settle();
    assert.deepEqual(titles(service), []);
    indexed = true;
    fire("index:changed", file);
    t.mock.timers.tick(250);
    await settle();
    assert.deepEqual(titles(service), ["First"]);
    service.dispose();
  });
});

describe("a file that another program holds for a moment", () => {
  it("is a note: its checkboxes stay, and it is read again by itself", async t => {
    const { app, fire } = vault(), { cachedRead } = app.vault;
    app.put("Notes/a.md", "- [ ] One\n");
    const { service } = await started(app);
    t.mock.timers.enable({ apis: ["setTimeout"] });
    app.vault.cachedRead = async () => { throw busy(); };
    fire("vault:modify", app.put("Notes/a.md", "- [ ] One\n- [ ] Two\n"));
    t.mock.timers.tick(250);
    await settle();
    assert.deepEqual(titles(service), ["One"]);
    assert.equal(service.quarantined().length, 1);
    app.vault.cachedRead = cachedRead;
    t.mock.timers.tick(2000);
    await settle();
    assert.deepEqual(titles(service), ["One", "Two"]);
    assert.equal(service.quarantined().length, 0);
    service.dispose();
  });

  it("is the scan scope: the scope in use stays, the status says so, and the repaired file counts at once", async t => {
    const { app, fire } = vault(), { plugin, service } = await started(app);
    app.put("Private/a.md", "- [ ] Private\n");
    fire("vault:create", app.put(place("scope"), "{\"excludedFolders\": ["));
    await new Promise(resolve => setTimeout(resolve, 260));
    await settle();
    assert.ok(plugin.issues.has("scope"));
    fire("vault:modify", app.put(place("scope"), JSON.stringify({ schema: 1, watchedFolders: [], excludedFolders: ["Private"] })));
    await settle();
    await service.settle();
    assert.equal(plugin.issues.has("scope"), false);
    assert.deepEqual(titles(service), []);
    service.dispose();
  });
});

describe("a start that failed", () => {
  function plugin(app) {
    const host = Object.create(OrbitPersonalPlugin.prototype);
    Object.assign(host, recordPlugin(app), {
      app, started: false, storeReady: true, workspaceStarted: false, migrated: true, layoutReady: true, starting: null, startFailure: "", issues: {},
      listeners: new Set(), dialogs: new Set(), renderStatus() {}, localValue: () => true, saveLocalValue() {}, deviceId: () => DEVICE_ID,
      setIssue: OrbitPersonalPlugin.prototype.setIssue, reminderService: { start: async () => {} },
    });
    host.workspaceService = new WorkspaceService(host);
    return host;
  }
  const taskFile = `${place("tasksDb")}/2026-12/local--${DEVICE_ID}.jsonl`;

  it("reads the tasks and follows the vault when a refresh starts it again", async () => {
    const { app, fire } = vault(), host = plugin(app);
    app.put(taskFile, createLine("Stored"));
    app.put(place("scope"), "[]");
    await host.start();
    assert.equal(host.status().state, "failed");
    app.put(place("scope"), "{}");
    await host.refresh();
    assert.deepEqual(titles(host.workspaceService), ["Stored"]);
    fire("vault:create", app.put("Notes/a.md", "- [ ] Later\n"));
    await host.settle();
    assert.deepEqual(titles(host.workspaceService), ["Later", "Stored"]);
    host.workspaceService.dispose();
  });

  it("because of a broken scan scope is repaired by saving a new scope", async () => {
    const { app } = vault(), host = plugin(app);
    app.put(taskFile, createLine("Stored"));
    app.put(place("scope"), "{");
    await host.start();
    assert.equal(host.status().state, "failed");
    await host.request({ operation: "scope.set", watchedFolders: [], excludedFolders: ["Private"] });
    assert.equal(host.status().state, "ready");
    assert.deepEqual(titles(host.workspaceService), ["Stored"]);
    host.workspaceService.dispose();
  });
});

describe("a task that is being saved", () => {
  it("is saved when the plugin is turned off in the same moment", async () => {
    const { app } = vault(), { service } = await started(app), saved = service.createTask({ title: "Last words" }, TASK);
    service.dispose();
    await saved;
    assert.deepEqual(titles((await started(app)).service), ["Last words"]);
    await assert.rejects(service.createTask({ title: "Too late" }));
  });

  it("is waited for when Obsidian quits", async () => {
    const { app, fire } = vault(), { service } = await started(app), { write } = app.vault.adapter;
    let release, waited = null;
    app.vault.adapter.write = (path, text) => new Promise(resolve => { release = () => resolve(write(path, text)); });
    const saved = service.createTask({ title: "Last words" }, TASK);
    await settle();
    fire("workspace:quit", { addPromise: promise => { waited = promise; } });
    let isDone = false;
    void waited.then(() => { isDone = true; });
    await settle();
    assert.equal(isDone, false);
    release();
    await saved;
    await waited;
    assert.ok([...app.files.values()].some(text => text.includes("Last words")));
    service.dispose();
  });
});

describe("the whiteboard positions of another device", () => {
  it("reach the open Board when their file arrives, and this device's own file announces nothing", async () => {
    const { app, fire, events } = vault(), { service } = await started(app);
    fire("vault:modify", { path: `${place("state")}/whiteboard--${DEVICE_ID}.jsonl` });
    assert.equal(events.includes("orbit-board-layout:changed"), false);
    fire("vault:modify", { path: `${place("state")}/whiteboard--${OTHER_DEVICE}.jsonl` });
    assert.equal(events.includes("orbit-board-layout:changed"), true);
    service.dispose();
  });
});
