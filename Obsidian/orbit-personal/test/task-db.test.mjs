import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { requireWithObsidian } from "./helpers/obsidian.mjs";
import { memoryApp, recordPlugin } from "./helpers/memory-vault.mjs";

const require = requireWithObsidian(import.meta.url);
const { WorkspaceService } = require("../plugins/orbit-personal/src/workspace.js");
const { ReviewService } = require("../plugins/orbit-personal/src/review.js");
const { storeReadme } = require("../plugins/orbit-personal/src/store-pages.js");
const tasks = require("../core/personal-tasks.js");
const { place } = require("../core/store-layout.js");
const OrbitPersonalPlugin = require("../plugins/orbit-personal/src/plugin.js");

const UUID1 = "11111111-1111-4111-8111-111111111111";
const UUID2 = "22222222-2222-4222-8222-222222222222";

describe("Personal structured Task DB, migration, reviews and bug regressions", () => {
  it("stores new tasks in Orbit/data/tasks JSONL DB, preserves frozen records, and migrates legacy Orbit/任务.md losslessly", async () => {
    const app = memoryApp();
    const rawBlock = tasks.taskBlock(tasks.taskData({ id: UUID1, title: "Legacy task", status: "todo", priority: "high", due: "2026-12-20" }), "Details");
    const legacy = `Intro note.\n\n${tasks.taskListText()}\nOutro prose.\n`;
    const seeded = legacy.replace("<!-- orbit-status-section:todo -->\n\n", `<!-- orbit-status-section:todo -->\n\n${rawBlock}\n`);
    app.put(place("tasks"), seeded);
    app.put("Private/journal.md", "- [ ] Personal private note task\n");

    const plugin = recordPlugin(app);
    const ws = new WorkspaceService(plugin);
    await ws.start();

    assert.ok(ws.list().some(r => r.values.title === "Personal private note task"), "BUG-101: Private/ notes are not blocked in Personal");
    assert.ok(Object.isFrozen(ws.list()), "task list is frozen with zero deep clones");

    const dry = await ws.migrateFromMarkdown(place("tasks"), { dryRun: true });
    assert.equal(dry.stats.imported, 1);
    assert.equal(dry.applied, false);

    const applied = await ws.migrateFromMarkdown(place("tasks"), { dryRun: false });
    assert.equal(applied.stats.imported, 1);
    assert.equal(applied.applied, true);
    assert.ok(app.files.get(place("tasks")).includes("Intro note.") && app.files.get(place("tasks")).includes("Outro prose."));

    const again = await ws.migrateFromMarkdown(place("tasks"), { dryRun: false });
    assert.equal(again.stats.imported, 0);
    assert.equal(again.applied, false);

    const created = await ws.createTask({ title: "DB native task", due: "2026-12-31", priority: "urgent" }, UUID2);
    assert.equal(created.source.kind, "db");
    assert.ok(created.source.path.startsWith(`${place("tasksDb")}/`));
    assert.equal(ws.hasAny(), true);

    await assert.rejects(() => ws.createTask({ title: "Bad due", due: "not-a-date" }), /due/);

    const updated = await ws.updateTask(UUID2, { status: "done" }, { expectedHeads: created.heads });
    assert.equal(updated.values.status, "done");
    assert.equal(await ws.removeTask(UUID2), true);
    assert.equal(ws.get(UUID2), null);
    ws.dispose();
  });

  it("ReviewService indexes incrementally and does not mutate reminder state when frontmatter write fails (BUG-294)", async () => {
    const app = memoryApp({ fileCache: file => (file.path === "Note.md" ? { frontmatter: {} } : null) });
    app.put("Note.md", "# Note\n");
    let startedCalled = 0;
    app.fileManager = { processFrontMatter: async () => { throw new Error("read-only"); } };
    const plugin = { ...recordPlugin(app), reminderService: { reviewStarted: () => { startedCalled++; } } };
    const reviews = new ReviewService(plugin);
    reviews.start();
    await assert.rejects(() => reviews.request("Note.md"), /read-only/);
    assert.equal(startedCalled, 0);
    reviews.dispose();
  });

  it("storeReadme lists comments, tasks, choices, publications and attachments (BUG-296)", () => {
    const readme = storeReadme();
    for (const token of ["comments/", "tasks/", "choices/", "publications/", "attachments.json", "projects.json"]) {
      assert.ok(readme.includes(token), `Orbit/README.md includes ${token}`);
    }
  });

  it("does not duplicate file-menu listeners on language switch and triggers orbit-personal:loaded once (BUG-283, BUG-297)", async () => {
    const app = memoryApp();
    let fileMenuRegistrations = 0, loadedTriggers = 0;
    app.workspace.on = (ev, cb) => { if (ev === "file-menu") fileMenuRegistrations++; return [ev, cb]; };
    app.workspace.trigger = ev => { if (ev === "orbit-personal:loaded") loadedTriggers++; };
    app.workspace.onLayoutReady = cb => cb();
    app.workspace.getLeavesOfType = () => [];
    const plugin = new OrbitPersonalPlugin(app, { id: "orbit-personal", version: "0.0.10" });
    plugin.loadData = async () => ({ language: "zh-CN" });
    plugin.saveData = async () => {};
    plugin.addCommand = () => {};
    plugin.addSettingTab = () => {};
    const mkEl = () => ({ addClass() {}, setAttribute() {}, setText() {}, remove() {}, addEventListener() {}, createSpan: () => mkEl(), createEl: () => mkEl(), dataset: {}, style: { setProperty() {}, removeProperty() {} } });
    plugin.addStatusBarItem = () => mkEl();
    plugin.registerDomEvent = () => {};
    plugin.registerInterval = () => {};
    plugin.addChild = child => child;
    await plugin.onload();
    assert.equal(loadedTriggers, 1);
    assert.equal(fileMenuRegistrations, 1);
    plugin.applySettings({ ...plugin.settings, language: "en" });
    plugin.applySettings({ ...plugin.settings, language: "zh-CN" });
    assert.equal(fileMenuRegistrations, 1);
    plugin.onunload();
  });
});
