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

    await assert.rejects(() => ws.createTask({ title: "Bad due", due: "not-a-date" }), /due date|截止日期/);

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
    const intervals = [];
    plugin.registerDomEvent = () => {};
    plugin.registerInterval = id => { intervals.push(id); return id; };
    plugin.addChild = child => child;
    await plugin.onload();
    assert.equal(loadedTriggers, 1);
    assert.equal(fileMenuRegistrations, 1);
    plugin.applySettings({ ...plugin.settings, language: "en" });
    plugin.applySettings({ ...plugin.settings, language: "zh-CN" });
    assert.equal(fileMenuRegistrations, 1);
    plugin.onunload();
    for (const id of intervals) clearInterval(id);
  });

  it("classifies DB tasks as personal tasks, checkboxes as todos edited in-place, clears pure-legacy migration, and serializes startup/choice reload", async () => {
    const boardUi = require("../plugins/orbit-board/src/ui.js");
    const { ChoiceService } = require("../plugins/orbit-personal/src/choice-service.js");
    const app = memoryApp();
    const onlyLegacyBlock = tasks.taskBlock(tasks.taskData({ id: UUID1, title: "Only migrated", status: "todo" }), "");
    const pureLegacy = tasks.taskListText().replace("<!-- orbit-status-section:todo -->\n\n", `<!-- orbit-status-section:todo -->\n\n${onlyLegacyBlock}\n`);
    app.put(place("tasks"), pureLegacy);
    app.put("Notes/box.md", "- [ ] Buy milk\n");
    const plugin = recordPlugin(app);
    const ws = new WorkspaceService(plugin);
    await ws.start();

    const cb = ws.list().find(r => r.values.title === "Buy milk");
    assert.equal(cb.nativeKind, "todo");
    assert.equal(boardUi.isTodo(cb), true);
    assert.equal(boardUi.holdsRel(cb), false);
    await ws.updateTask(cb.id, { title: "Buy oat milk", status: "done" });
    assert.equal(app.files.get("Notes/box.md"), "- [x] Buy oat milk\n");
    assert.equal(ws.dbRecords.has(cb.id), false, "checkbox edit must stay in note, never shadow into Task DB");

    const dbTask = await ws.createTask({ title: "DB task with link", links: ["Notes/box.md"] }, UUID2);
    assert.equal(dbTask.nativeKind, "task");
    assert.equal(dbTask.source.personal, true);
    assert.equal(boardUi.holdsRel(dbTask), true);
    assert.deepEqual(boardUi.docLinks(dbTask), ["Notes/box.md"]);

    const mig = await ws.migrateFromMarkdown(place("tasks"), { dryRun: false });
    assert.equal(mig.applied, true);
    assert.equal(await ws.removeTask(UUID1), true);
    await ws.scan();
    assert.equal(ws.get(UUID1), null, "deleted migrated task must not resurrect from Orbit/任务.md");
    ws.dispose();

    const cs = new ChoiceService(plugin);
    const pReload = cs.reload();
    const pCreate = cs.create({ title: "Concurrent choice", options: [{ label: "A" }, { label: "B" }] });
    const [, createdChoice] = await Promise.all([pReload, pCreate]);
    assert.equal(cs.get(createdChoice.id)?.title, "Concurrent choice", "reload must serialize with create");
    cs.dispose();

    const rApp = {};
    const router = boardUi.getRouter(rApp);
    const owner = {};
    router.register("changes.open", () => {}, owner);
    assert.equal(router.has("changes.open"), true);
    router.releaseOwner(owner);
    assert.equal(router.has("changes.open"), false);
  });

  it("generates valid 36-char UUIDv4 for checkboxes/document-tasks, handles CRLF & shifted lines, rejects unsupported checkbox patches, opens sources, serializes DB reloads, migrates quarters, filters Canvas files, and queries multi-device history", async () => {
    const boardUi = require("../plugins/orbit-board/src/ui.js");
    const { canvasData } = require("../plugins/orbit-personal/src/canvas.js");
    const { HistoryStore } = require("../plugins/orbit-personal/src/history-store.js");
    const { markerSchema } = require("../plugins/orbit-personal/src/store-start.js");
    const STRICT_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

    const app = memoryApp();
    app.put("Notes/crlf.md", "- [ ] First item\r\n- [ ] Second item\r\n");
    app.put("Notes/doc-task.md", "---\norbit_kind: document-task\norbit_status: todo\n---\n# Doc task\n");
    const qBlock = tasks.taskBlock(tasks.taskData({ id: UUID1, title: "Quarter migrated task", status: "done" }), "");
    const qPage = tasks.quarterPageText("2026-Q1").replace("<!-- orbit-status-section:done -->\n\n", `<!-- orbit-status-section:done -->\n\n${qBlock}\n`);
    app.put("Orbit/已完成任务 2026 Q1.md", qPage);

    const plugin = recordPlugin(app);
    const ws = new WorkspaceService(plugin);
    await ws.start();

    const firstCb = ws.list().find(r => r.values.title === "First item");
    const docTask = ws.list().find(r => r.source.kind === "document-task");
    assert.match(firstCb.id, STRICT_UUID, "P0-1: checkbox generates strict 36-char UUIDv4");
    assert.match(docTask.id, STRICT_UUID, "P0-1: document-task generates strict 36-char UUIDv4");

    await ws.updateTask(docTask.id, { priority: "high" });
    await ws.loadDb();
    assert.equal(ws.dbRecords.get(docTask.id)?.values?.priority, "high", "P0-1: document-task DB update survives reload");
    const layoutRes = await ws.setBoardLayout({ nodes: [{ id: docTask.id, x: 120, y: 240, at: "2026-12-04T12:00:00.000Z" }] });
    assert.equal(layoutRes.nodes.length, 1, "P0-1: board-layout accepts generated UUID");

    await assert.rejects(() => ws.updateTask(firstCb.id, { priority: "urgent" }), /title or status|标题或状态/i, "P2-6: checkbox refuses unsupported field edit");
    await ws.updateTask(firstCb.id, { status: "done" });
    assert.equal(app.files.get("Notes/crlf.md"), "- [x] First item\r\n- [ ] Second item\r\n", "P0-4: CRLF checkbox toggled while preserving \\r\\n");

    const secondCb = ws.list().find(r => r.values.title === "Second item");
    app.put("Notes/crlf.md", "Inserted header\r\n\r\n- [x] First item\r\n- [ ] Second item\r\n");
    await ws.updateTask(secondCb.id, { status: "done" });
    assert.equal(app.files.get("Notes/crlf.md"), "Inserted header\r\n\r\n- [x] First item\r\n- [x] Second item\r\n", "P0-4: shifted checkbox relocated by title instead of clobbering wrong line");

    const goneCb = ws.list().find(r => r.values.title === "Second item");
    app.put("Notes/crlf.md", "No checkboxes left\r\n");
    await assert.rejects(() => ws.updateTask(goneCb.id, { status: "todo" }), e => e?.code === "CONFLICT", "P0-4: missing checkbox throws CONFLICT");

    const dbOnly = await ws.createTask({ title: "Pure DB task" }, UUID2);
    const dbWithNote = await ws.createTask({ title: "DB task with note", note: "Notes/doc-task.md" });
    assert.equal(boardUi.hasSourceNote(dbOnly), false, "P0-7: pure DB task has no .md source note");
    assert.equal(boardUi.hasSourceNote(dbWithNote), true, "P0-7: DB task with note has .md source note");
    assert.equal(boardUi.holdsRel({ source: { kind: "personal" } }), true, "P0-7: legacy personal task holds relations");
    await assert.rejects(() => ws.openSource(dbOnly.id), /no source note|源笔记/i, "P0-7: openSource rejects pure DB task cleanly");

    let openedFile = null;
    app.workspace.getLeaf = () => ({ openFile: async f => { openedFile = f.path; }, view: null });
    await ws.openSource(dbWithNote.id);
    assert.equal(openedFile, "Notes/doc-task.md", "P0-7: openSource reveals note path");

    const canvas = canvasData([dbOnly, dbWithNote]);
    const fileNodes = canvas.nodes.filter(n => n.type === "file");
    assert.equal(fileNodes.length, 1, "P2-4: Canvas skips .jsonl file nodes and only attaches .md note");
    assert.equal(fileNodes[0].file, "Notes/doc-task.md");

    const migAll = await ws.migrateAllLegacy();
    assert.equal(migAll.applied, true, "P0-9: migrateAllLegacy migrates quarter task pages");
    assert.equal(ws.dbRecords.get(UUID1)?.values?.title, "Quarter migrated task");

    const [t1, t2] = await Promise.all([
      ws.createTask({ title: "Burst task 1" }),
      ws.createTask({ title: "Burst task 2" }),
    ]);
    ws.scheduleDbReload(5);
    await ws.settle();
    assert.ok(ws.get(t1.id) && ws.get(t2.id), "P0-9: serialized DB reload preserves rapid concurrent writes");

    const hist = new HistoryStore(app.vault.adapter, { device: () => "aaa-dev" });
    const histId = "55555555-5555-4555-8555-555555555555";
    const month = "2026-12";
    app.put(`${place("history")}/${month}/aaa-dev.jsonl`, `${JSON.stringify({ v: 1, at: "2026-12-04T12:00:00.000Z", id: histId, event: "changed", after: { title: "Newest" } })}\n`);
    app.put(`${place("history")}/${month}/zzz-dev.jsonl`, [
      JSON.stringify({ v: 1, at: "2026-12-01T10:00:00.000Z", id: histId, event: "changed", after: { title: "Old 1" } }),
      JSON.stringify({ v: 1, at: "2026-12-01T11:00:00.000Z", id: histId, event: "changed", after: { title: "Old 2" } }),
    ].join("\n") + "\n");
    const top1 = await hist.query(histId, 1);
    assert.equal(top1.length, 1);
    assert.equal(top1[0].after?.title, "Newest", "P2-5: HistoryStore reads all devices in month before truncating to limit");
    ws.dispose();

    const failApp = memoryApp();
    failApp.put(place("marker"), `${JSON.stringify({ schema: 1, migratedSchema: 1 })}\n`);
    failApp.workspace.onLayoutReady = () => {};
    failApp.workspace.getLeavesOfType = () => [];
    const failPlugin = new OrbitPersonalPlugin(failApp, { id: "orbit-personal", version: "0.0.10" });
    failPlugin.loadData = async () => ({ language: "en" });
    failPlugin.saveData = async () => {};
    failPlugin.addCommand = () => {};
    failPlugin.addSettingTab = () => {};
    const mkEl = () => ({ addClass() {}, setAttribute() {}, setText() {}, remove() {}, addEventListener() {}, createSpan: () => mkEl(), createEl: () => mkEl(), dataset: {}, style: { setProperty() {}, removeProperty() {} } });
    failPlugin.addStatusBarItem = () => mkEl();
    const failIntervals = [];
    failPlugin.registerDomEvent = () => {};
    failPlugin.registerInterval = id => { failIntervals.push(id); return id; };
    failPlugin.addChild = child => child;
    try {
      await failPlugin.onload();
      failPlugin.workspaceService.migrateAllLegacy = async () => { throw new Error("disk error"); };
      await failPlugin.start();
      assert.equal(await markerSchema(failApp), 1, "P0-9: migration failure must not bump store schema version");
      assert.ok(failPlugin.issues.migration, "P0-9: migration failure records issue");
    } finally {
      failPlugin.onunload();
      for (const id of failIntervals) clearInterval(id);
    }
  });
});
