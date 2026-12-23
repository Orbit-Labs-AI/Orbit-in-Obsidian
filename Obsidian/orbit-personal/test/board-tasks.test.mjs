import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";

import { boardApp, deferred, settle } from "./helpers/board-view.mjs";
import { requireWithObsidian } from "./helpers/obsidian.mjs";

const require = requireWithObsidian(import.meta.url);
const { day } = require("../plugins/orbit-board/src/ui.js");

let board = null;
const start = async options => (board = await boardApp(options));
afterEach(() => { board?.dispose(); board = null; });

const groups = view => [...view.board.querySelectorAll(".orbit-ui-group")].map(node => node.dataset.key);
const rows = view => [...view.board.querySelectorAll(".ob-row,.ob-card")].map(node => node.querySelector(".ob-title,.ob-card-t").textContent);

const order = workspace => workspace.list().map(task => [task.values.title, task.values.rank]).sort((a, b) => a[1] - b[1]).map(([title]) => title);
const drop = (box, clientY) => {
  const { dragged } = board.plugin, event = Object.assign(board.env.event("drop", { bubbles: true }), { clientY, dataTransfer: { getData: () => dragged } });
  box.dispatchEvent(event);
};

describe("Board's lists while tasks change", () => {
  it("a group that loses its last task goes away and the rest stays, in the list and in the board layout", async () => {
    const { workspace, openView } = await start(), view = await openView();
    const first = await workspace.createTask({ title: "Order seeds", status: "todo", project: "A" });
    await workspace.createTask({ title: "Water the plants", status: "in-progress", project: "B" });
    await board.draw();
    assert.deepEqual(groups(view), ["todo", "in-progress"]);
    await workspace.updateTask(first.id, { status: "in-review" });
    await board.draw();
    assert.equal(view.banner.hidden, true, view.banner.textContent);
    assert.deepEqual(groups(view), ["in-progress", "in-review"]);
    view.setLayout("board");
    view.setOpt("groupBy", "project", "tasks");
    view.renderData();
    await workspace.updateTask(first.id, { project: "C" });
    await board.draw();
    assert.equal(view.banner.hidden, true, view.banner.textContent);
    assert.deepEqual([...view.board.querySelectorAll(".ob-lane")].map(node => node.dataset.group), ["B", "C", ""]);
    assert.deepEqual(rows(view), ["Water the plants", "Order seeds"]);
  });
});

describe("Dates in Board", () => {
  it("move on at midnight, although no task changed", async t => {
    t.mock.timers.enable({ apis: ["Date"], now: new Date(2026, 11, 1, 23, 50) });
    const { workspace, openView, env } = await start(), view = await openView();
    await workspace.createTask({ title: "Order seeds", due: "2026-12-01" });
    await workspace.createTask({ title: "Water the plants", due: "2026-12-02" });
    view.setFilter("due", ["today"], "tasks");
    await board.draw();
    assert.deepEqual(rows(view), ["Order seeds"]);
    assert.match(view.board.textContent, /Today/);
    t.mock.timers.setTime(new Date(2026, 11, 2, 7, 0).getTime());
    env.win.dispatchEvent(env.event("focus"));
    assert.deepEqual(rows(view), ["Water the plants"]);
    assert.match(view.board.textContent, /Today/);
  });

  it("tomorrow is the next calendar day also when a day is 25 hours long", t => {
    const zone = process.env.TZ;
    process.env.TZ = "Europe/Berlin";
    t.after(() => { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; });
    t.mock.timers.enable({ apis: ["Date"], now: new Date(2026, 9, 25, 0, 30) });
    assert.deepEqual([day(0), day(1), day(-1)], ["2026-10-25", "2026-10-26", "2026-10-24"]);
  });
});

describe("Putting a task into place by hand", () => {
  it("works between tasks that have the same rank, as tasks from an agent do, and writes no more tasks than needed", async () => {
    const { workspace, openView } = await start(), view = await openView(), tasks = [];
    for (const title of ["A", "B", "C", "D", "E"]) tasks.push(await workspace.createTask({ title, createdAt: `2026-12-0${6 - tasks.length}T00:00:00.000Z` }));
    view.setOpt("sort", "rank", "tasks");
    await board.draw();
    const before = new Map(workspace.list().map(task => [task.id, task.heads[0]]));
    await view.reorder(tasks[4].id, { key: "todo", before: tasks[1].id, heads: tasks[4].heads });
    assert.deepEqual(order(workspace), ["A", "E", "B", "C", "D"]);
    assert.equal(workspace.list().filter(task => task.heads[0] !== before.get(task.id)).length, 2);
    await view.reorder(tasks[0].id, { key: "todo", heads: workspace.get(tasks[0].id).heads });
    assert.deepEqual(order(workspace), ["E", "B", "C", "D", "A"]);
  });

  it("stops at a neighbour that changed meanwhile and says that only part of the order was saved", async () => {
    const { workspace, openView } = await start(), view = await openView(), tasks = [];
    for (const title of ["A", "B", "C"]) tasks.push(await workspace.createTask({ title, createdAt: `2026-12-0${6 - tasks.length}T00:00:00.000Z` }));
    view.setOpt("sort", "rank", "tasks");
    await board.draw();
    const update = workspace.updateTask.bind(workspace);
    let first = true;
    workspace.updateTask = async (id, ...rest) => { const done = await update(id, ...rest); if (first) { first = false; await update(tasks[0].id, { rank: 9000 }); } return done; };
    await assert.rejects(view.reorder(tasks[2].id, { key: "todo", before: tasks[1].id, heads: tasks[2].heads }), /Only part of the order was saved/);
    assert.equal(workspace.get(tasks[0].id).values.rank, 9000);
  });

  it("a drop below the last row that is drawn goes there, not to the end of a long group", async () => {
    const { workspace, openView } = await start(), view = await openView(), ids = [];
    for (let index = 0; index < 40; index++) ids.push((await workspace.createTask({ title: `Task ${index}`, rank: (index + 1) * 1024 })).id);
    const moved = await workspace.createTask({ title: "Moved", status: "in-progress", rank: 5 });
    view.setOpt("sort", "rank", "tasks");
    await board.draw();
    for (const layout of ["list", "board"]) {
      view.setLayout(layout);
      await workspace.updateTask(moved.id, { status: "in-progress", rank: 5 });
      await board.draw();
      const box = layout === "list" ? view.taskList.groups.get("todo").el : view.laneList.lanes.get("todo").el;
      assert.equal(box.querySelectorAll(".ob-row,.ob-card").length, 30);
      Object.assign(board.plugin, { dragged: moved.id, dragHeads: workspace.get(moved.id).heads });
      drop(box, 1e9);
      await settle(20);
      const names = order(workspace);
      assert.equal(names.indexOf("Moved"), 30, layout);
    }
  });
});

describe("Related tasks", () => {
  it("show on both ends whichever task keeps the relation, and go away on both", async () => {
    const { workspace, openView, field, click, button } = await start(), view = await openView();
    const [a, b, c] = [await workspace.createTask({ title: "A" }), await workspace.createTask({ title: "B" }), await workspace.createTask({ title: "C" })];
    await workspace.updateTask(a.id, { related: [b.id] });
    await workspace.updateTask(b.id, { related: [a.id] });
    await workspace.updateTask(c.id, { related: [a.id] });
    await board.draw();
    view.openTaskPane(a.id);
    const related = () => [...view.detailEl.querySelectorAll(".ob-sec")].find(node => node.querySelector("h4")?.textContent === "Related tasks");
    const names = () => [...related().querySelectorAll(".ob-rel-b")].map(node => node.textContent).sort();
    assert.deepEqual(names(), ["B", "C"]);
    click(button(related().querySelectorAll(".ob-rel").find(node => node.textContent.includes("B")), "Remove"));
    await settle(20);
    await board.draw();
    assert.deepEqual(names(), ["C"]);
    assert.deepEqual([workspace.get(a.id).values.related, workspace.get(b.id).values.related], [[], []]);
    assert.ok(field);
  });
});

describe("An action that fails", () => {
  it("is told in a notice when its Board tab was closed meanwhile", async () => {
    const { workspace, openView, closeView, notices } = await start(), view = await openView(), gate = deferred();
    const task = await workspace.createTask({ title: "Order seeds" });
    workspace.updateTask = async () => { await gate.promise; throw new Error("Task title is required."); };
    const done = view.editTask(task, { status: "done" }, "Change status");
    await settle();
    await closeView(view);
    gate.resolve();
    await done;
    assert.deepEqual(notices, ["Change status: Task title is required."]);
  });

  it("never shows a message of the system or a path of this computer, and leaves the details in the diagnostics", async () => {
    const { workspace, openView, plugin } = await start(), view = await openView(), logged = [];
    plugin.logger = { ...plugin.logger, error: (event, error) => logged.push([event, error.message]) };
    const task = await workspace.createTask({ title: "Order seeds" });
    workspace.updateTask = async () => { throw Object.assign(new Error("EACCES: permission denied, open '/Users/me/Vault/x.jsonl'"), { code: "EACCES", syscall: "open" }); };
    await view.editTask(task, { status: "done" }, "Change status");
    assert.equal(view.banner.textContent, "Change status: The action could not be completed.");
    assert.deepEqual(logged, [["board.action-failed", "EACCES: permission denied, open '/Users/me/Vault/x.jsonl'"]]);
  });

  it("has Chinese words for every refusal that Board itself writes", async () => {
    const { plugin } = await start(), i18n = require("../../orbit-core/runtime/i18n.js"), missing = [];
    const folder = new URL("../plugins/orbit-board/src/", import.meta.url);
    for (const name of await readdir(folder)) {
      const source = await readFile(new URL(name, folder), "utf8");
      for (const [, text] of source.matchAll(/(?:new Error\(|const (?:NO_\w+|STARTING) = |, NO_\w+ = )"([^"]+)"/g)) if (!i18n.hasTranslation(text)) missing.push(`${name}: ${text}`);
    }
    assert.deepEqual(missing, []);
    assert.ok(plugin);
  });

  it("exports nothing to Canvas when no task is shown, instead of every task", async () => {
    const { workspace, openView, app } = await start(), view = await openView();
    await workspace.createTask({ title: "Order seeds" });
    view.setSearch("no such task");
    await assert.rejects(view.exportCanvas(), /No tasks match these filters/);
    assert.equal([...app.files.keys()].some(path => path.endsWith(".canvas")), false);
  });
});

describe("The scan scope in Board", () => {
  const open = view => { view.openScopeModal(); board.env.frame(); return board.env.doc.querySelector(".orbit-ui-popover"); };
  const submit = async form => { form.dispatchEvent(board.env.event("submit", { bubbles: true })); await settle(20); };

  it("changes only the folders the person changed, closes when it is saved, and keeps what an agent excluded meanwhile", async () => {
    const { workspace, openView, type, env } = await start(), view = await openView();
    await workspace.configure({ watchedFolders: ["Notes"], excludedFolders: ["Notes/Old"] });
    const form = open(view).querySelector("form"), [include, exclude] = form.querySelectorAll("textarea");
    await workspace.configure({ excludedFolders: ["Notes/Old", "Notes/Private"] });
    type(include, "Notes\nProjects");
    type(exclude, "");
    await submit(form);
    assert.deepEqual([...workspace.scope.watchedFolders], ["Notes", "Projects"]);
    assert.deepEqual([...workspace.scope.excludedFolders], ["Notes/Private"]);
    assert.equal(env.doc.querySelector(".orbit-ui-popover"), null);
    assert.equal(board.toasts().length, 0);
  });

  it("offers folders that were typed and not saved again", async () => {
    const { openView, type, env, click, button } = await start(), view = await openView();
    type(open(view).querySelector("textarea"), "Projects");
    env.key(env.doc.querySelector(".orbit-ui-popover textarea"), "Escape");
    assert.equal(env.doc.querySelector(".orbit-ui-popover"), null);
    click(button(board.toasts().at(-1), "Undo"));
    await settle(20);
    assert.equal(env.doc.querySelector(".orbit-ui-popover textarea").value, "Projects");
  });
});

describe("The other tabs of Board", () => {
  it("name what the search field searches", async () => {
    const { openView } = await start(), view = await openView(), shown = [];
    for (const tab of ["tasks", "choices", "reviews", "comments"]) { view.selectTab(tab); shown.push(view.search.placeholder); }
    assert.deepEqual(shown, ["Search tasks…", "Search choices…", "Search…", "Search comments…"]);
  });

  it("say that the comments cannot be read, instead of staying empty", async () => {
    const { openView, api } = await start(), view = await openView();
    api.comments = { threads: async () => { throw new Error("locked"); } };
    view.selectTab("comments");
    await settle();
    assert.match(view.board.textContent, /Could not load/);
  });

  it("keep the comments on screen while they are read again", async () => {
    const { openView, api, plugin } = await start(), view = await openView();
    const threads = [{ id: "t", path: "Notes/A.md", state: "open", comments: [{ id: "c", body: "Check this", createdAt: "2026-12-01T00:00:00.000Z" }] }];
    let gate = null;
    api.comments = { threads: async () => { await gate?.promise; return { threads }; } };
    view.selectTab("comments");
    await settle();
    gate = deferred();
    plugin.changed("comments");
    view.refreshSafely();
    await settle();
    assert.match(view.board.textContent, /Check this/);
    gate.resolve();
    await settle();
    assert.match(view.board.textContent, /Check this/);
  });
});

describe("A Board tab that moves to another window", () => {
  it("is built again there with its tab, its search and the text being typed", async () => {
    const { workspace, openView, type } = await start(), task = await workspace.createTask({ title: "Order seeds" });
    let migrated = null;
    const view = await openView({ onWindowMigrated: run => { migrated ||= []; migrated.push(run); return () => {}; } });
    view.setSearch("seeds");
    view.openTaskPane(task.id);
    type(view.detailEl.querySelector("textarea"), "Typed before the move");
    let state = null;
    view.leaf.rebuildView = async () => { state = view.getEphemeralState(); await board.closeView(view); };
    for (const run of migrated) run();
    await settle();
    assert.equal(board.toasts().length, 0, "the text moves along, so no Undo is needed");
    const next = await openView();
    next.setEphemeralState(structuredClone(state));
    assert.equal(next.search.value, "seeds");
    assert.equal(next.detail.id, task.id);
    assert.equal(next.detailEl.querySelector("textarea").value, "Typed before the move");
  });
});

describe("The project of a task", () => {
  it("is chosen from the projects in use and the folders that --projects names, or typed", async () => {
    const { workspace, openView, app, plugin, field, env } = await start(), view = await openView();
    plugin.loadData = async () => ({ projectRoot: "Projects" });
    await plugin.loadProjectRoot();
    const folder = (name, children) => ({ name, path: name, children });
    app.vault.getAbstractFileByPath = path => (path === "Projects" ? folder("Projects", [folder("Garden", []), folder(".hidden", []), { name: "note.md" }]) : null);
    const task = await workspace.createTask({ title: "Order seeds", project: "House" });
    view.openTaskPane(task.id);
    const input = field(view.detailEl, "Project").querySelector("input");
    input.focus();
    const offered = [...env.doc.querySelectorAll(".orbit-picker-suggest-row")].map(node => node.textContent);
    assert.deepEqual(offered, ["Garden", "House"]);
    board.type(input, "Balcony");
    board.click(board.button(view.detailEl, "Save"));
    await settle(20);
    assert.equal(workspace.get(task.id).values.project, "Balcony");
  });
});

describe("The routes that the plugins share", () => {
  it("all stay, whichever plugin starts first", async () => {
    const OrbitPersonalPlugin = require("../plugins/orbit-personal/src/plugin.js"), { getRouter } = require("../../orbit-core/runtime/router.js");
    const { app } = await start(), shared = Symbol.for("orbit.shared.v1");
    board.plugin.onunload();
    delete app[shared];
    const node = () => ({ addClass() {}, setAttribute() {}, setText() {}, remove() {}, addEventListener() {}, createSpan: node, createEl: node, dataset: {}, style: { setProperty() {}, removeProperty() {} } });
    app.workspace.onLayoutReady = () => {};
    const personal = Object.assign(new OrbitPersonalPlugin(app, { id: "orbit-personal", version: "0.0.0" }), {
      loadData: async () => null, saveData: async () => {}, addCommand() {}, addSettingTab() {}, addStatusBarItem: node, registerDomEvent() {}, addChild: child => child,
    });
    await personal.onload();
    await board.plugin.onload();
    const router = getRouter(app);
    assert.deepEqual(["changes.open", "board.openTask", "board.openChoice"].map(route => router.has(route)), [true, true, true]);
    assert.equal(app[shared].router.has("changes.open"), true);
    personal.onunload();
    assert.deepEqual([router.has("changes.open"), router.has("board.openTask")], [false, true]);
  });
});

