import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { requireWithObsidian } from "./helpers/obsidian.mjs";
import { memoryApp, recordPlugin } from "./helpers/memory-vault.mjs";

const require = requireWithObsidian(import.meta.url);
const { WorkspaceService } = require("../plugins/orbit-personal/src/workspace.js");
const OrbitPersonalPlugin = require("../plugins/orbit-personal/src/plugin.js");
const OrbitNotifyPlugin = require("../plugins/orbit-notify/src/plugin.js");
const OrbitBoardPlugin = require("../plugins/orbit-board/src/plugin.js");

const SCOPE_NOTES = 5001;
const uuid = index => `00000000-0000-4000-8000-${index.toString(16).padStart(12, "0")}`;
const settle = () => new Promise(resolve => setImmediate(resolve));

function largeVault({ cached }) {
  const app = memoryApp({ fileCache: file => (!cached ? null : { listItems: file.path === "Notes/with-task.md" ? [{ task: " " }] : [] }) });
  for (let index = 0; index < SCOPE_NOTES; index++) app.put(`Notes/note-${index}.md`, `Plain note ${index}\n`);
  app.put("Notes/with-task.md", "- [ ] Buy milk\n");
  return app;
}

function personalPlugin(app, { workspaceStart, reminderStart = async () => {} }) {
  const plugin = Object.create(OrbitPersonalPlugin.prototype), events = [];
  Object.assign(plugin, {
    app, disposed: false, started: false, storeReady: true, workspaceStarted: false, migrated: true, layoutReady: true,
    starting: null, startFailure: "", issues: {}, listeners: new Set(), dialogs: new Set(),
    logger: { error() {}, warn() {}, info() {} },
    workspaceService: { start: workspaceStart, scan: async () => {} },
    reminderService: { start: reminderStart },
    renderStatus() {}, localValue: () => true, saveLocalValue() {},
  });
  app.workspace.trigger = name => events.push({ name, status: plugin.status() });
  return { plugin, events };
}

describe("the record service in a vault of more than 5,000 notes", () => {
  it("starts, reads every note that may hold a checkbox, and accepts a new task", async () => {
    const app = largeVault({ cached: true }), plugin = recordPlugin(app), service = new WorkspaceService(plugin);
    await service.start();
    assert.ok(service.list().some(record => record.values.title === "Buy milk"));
    assert.equal(plugin.issues.has("scope-size"), false, "no note that may hold a checkbox was left out");
    assert.ok(app.counts.reads < 10, `${app.counts.reads} notes were read`);
    const created = await service.createTask({ title: "Plan the week" }, uuid(1));
    assert.equal(created.values.title, "Plan the week");
    service.dispose();
  });

  it("starts with the newest notes when Obsidian cannot tell which notes hold checkboxes, and names the limit as a status issue", async () => {
    const app = largeVault({ cached: false }), plugin = recordPlugin(app), service = new WorkspaceService(plugin);
    await service.start();
    assert.ok(service.list().some(record => record.values.title === "Buy milk"), "the newest note was read");
    assert.match(plugin.issues.get("scope-size") || "", /5000/);
    assert.deepEqual(service.diagnostics, []);
    service.dispose();
  });
});

describe("the record service's start", () => {
  it("ends in a failed state with its reason, and Notify shows that reason instead of waiting", async () => {
    const message = "The scan scope in Orbit/data/scope.json cannot be used: bad JSON";
    const app = memoryApp(), { plugin, events } = personalPlugin(app, { workspaceStart: async () => { throw new Error(message); } });
    await plugin.start();
    assert.deepEqual(plugin.status(), { state: "failed", message });
    assert.ok(events.some(event => event.name === "orbit-personal:changed" && event.status.state === "failed"), "consumers hear of the failure");
    const api = plugin.createApi();
    assert.deepEqual(api.status(), { state: "failed", message });
    const notify = Object.create(OrbitNotifyPlugin.prototype);
    Object.assign(notify, { active: true, app: { plugins: { plugins: { "orbit-personal": { api } } } } });
    await assert.rejects(() => notify.takeSnapshot(api), error => error.message === message && error.notReady !== true);
  });

  it("tells the views that it is ready before the reminder state has loaded", async () => {
    let finishReminders;
    const app = memoryApp(), reminders = new Promise(resolve => { finishReminders = resolve; });
    const { plugin, events } = personalPlugin(app, { workspaceStart: async () => {}, reminderStart: () => reminders });
    const starting = plugin.start();
    await settle();
    assert.ok(events.some(event => event.name === "orbit-personal:changed" && event.status.state === "ready"), "ready was announced while the reminders load");
    finishReminders();
    await starting;
  });
});

describe("the record service's path checks", () => {
  it("a file that appears, goes or moves forgets only its own path checks, so the next scan does not check every path again", () => {
    const { forgetPhysicalPaths, PATH_CHECKS_REGISTRY_KEY } = require("../../orbit-core/storage/vault-paths.js");
    forgetPhysicalPaths();
    const registry = globalThis[PATH_CHECKS_REGISTRY_KEY];
    registry.checks.set("Other/kept.md", { ok: true });
    const plugin = Object.create(OrbitPersonalPlugin.prototype);
    plugin.forgetPathChecks("Notes/new name.md", "Notes/old name.md");
    assert.ok(registry.checks.has("Other/kept.md"), "the checks of other paths stay");
    assert.ok(registry.forgotten.has("Notes/new name.md") && registry.forgotten.has("Notes/old name.md"));
    registry.checks.delete("Other/kept.md");
  });
});

describe("Board actions and the record service's scan", () => {
  it("a Board action settles a scan that is due instead of reading the whole vault again", async () => {
    const calls = { settle: 0, refresh: 0 };
    const api = { version: 1, workspace: { version: 1 }, ready: () => true, errors: () => [], settle: async () => { calls.settle++; }, refresh: async () => { calls.refresh++; } };
    const board = Object.create(OrbitBoardPlugin.prototype);
    Object.assign(board, { active: true, app: { plugins: { plugins: { "orbit-personal": { api } } } } });
    assert.equal(await board.readyProvider(true), api);
    assert.deepEqual(calls, { settle: 1, refresh: 0 });
    await board.rescanProvider();
    assert.deepEqual(calls, { settle: 1, refresh: 1 }, "only an explicit refresh reads the vault again");
  });

  it("settling runs the scan that is due at once and runs no scan when none is due", async () => {
    const app = memoryApp();
    app.put("Notes/a.md", "- [ ] One\n");
    const service = new WorkspaceService(recordPlugin(app));
    await service.start();
    const listings = app.counts.listings;
    await service.settle();
    assert.equal(app.counts.listings, listings, "nothing was due");
    app.put("Notes/a.md", "- [ ] One\n- [ ] Two\n");
    service.schedule();
    await service.settle();
    assert.equal(app.counts.listings, listings + 1, "the due scan ran once");
    assert.equal(service.timer, null);
    assert.equal(service.list().length, 2);
    service.dispose();
  });
});
