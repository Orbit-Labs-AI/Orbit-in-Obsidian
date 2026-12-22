"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createBoardFixture, createHost } = require("./helpers/board-test-env.cjs");
const { ACTION_DEADLINE_MS, DATA_WAIT_MS } = require("../src/read-model.js");

const never = () => new Promise(() => {});
const settle = () => new Promise(resolve => setImmediate(resolve));
const tasksOf = makeRecord => [
  makeRecord("task", "t1", { title: "First", status: "todo", priority: "low", owner: "alice", assignee: "alice", rank: 1000 }),
  makeRecord("task", "t2", { title: "Second", status: "todo", priority: "high", owner: "alice", assignee: "alice", rank: 2000 }),
  makeRecord("task", "t3", { title: "Third", status: "in-progress", owner: "alice", assignee: "alice", rank: 3000 }),
];
const closeModals = plugin => { for (const modal of [...plugin.modals]) modal.close(); };
const countCalls = (object, name) => {
  const original = object[name], counter = { calls: 0, args: [] };
  object[name] = function counted(...args) { counter.calls += 1; counter.args.push(args); return original.apply(this, args); };
  return counter;
};

test("the Board exposes its ribbon target for the tour", async t => {
  const f = await createBoardFixture();
  t.after(() => f.cleanup());
  assert.ok(f.plugin.api.ribbonElement() === f.plugin.ribbon);
});

test("A view never waits for Identity's refresh: onOpen paints the header and the list at once", async t => {
  const f = await createBoardFixture({ refresh: never, snapshot: { tasks: [] } });
  t.after(() => f.cleanup());
  f.state.tasks = tasksOf(f.makeRecord);
  f.bumpRevision();
  const second = f.plugin._views.get(f.VIEW_TYPE)({ app: f.app });
  let opened = false;
  const opening = second.onOpen().then(() => { opened = true; });
  assert.ok(second.contentEl.querySelector(".orbit-board-bar"), "the header is drawn in the same task");
  assert.ok(second.board.querySelector(".orbit-board-task-row"), "the rows are drawn in the same task");
  await Promise.resolve();
  assert.equal(opened, true);
  await opening;
  assert.equal(f.calls.refresh, 0);
  await second.onClose();
});

test("Opening a task reads the shared records at once, also while Identity's refresh hangs or fails", async () => {
  for (const refresh of [never, () => Promise.reject(new Error("The collaboration journal has 1 diagnostic(s)."))]) {
    const f = await createBoardFixture({ refresh, snapshot: { tasks: [] } });
    f.state.tasks = tasksOf(f.makeRecord);
    f.bumpRevision();
    const result = f.plugin.api.openTask("t1");
    assert.equal(f.plugin.modals.size, 1, "the details dialog opens in the same task");
    assert.equal([...f.plugin.modals][0].constructor.name, "TaskDetailModal");
    assert.equal(await result, true);
    assert.equal(f.calls.refresh, 0);
    assert.equal(f.view.statusLine.hidden, true);
    closeModals(f.plugin);
    await f.cleanup();
  }
});

test("New task opens its dialog without waiting for a refresh", async t => {
  const f = await createBoardFixture({ refresh: never });
  t.after(() => f.cleanup());
  f.plugin._commands.find(command => command.id === "new-task").callback();
  await Promise.resolve();
  assert.equal(f.plugin.modals.size, 1);
  assert.equal([...f.plugin.modals][0].constructor.name, "TaskEditorModal");
  assert.equal(f.calls.refresh, 0);
  closeModals(f.plugin);
});

test("Refresh shared tasks reads Identity again even right after another refresh", async t => {
  const f = await createBoardFixture();
  t.after(() => f.cleanup());
  await f.plugin.readyProvider(true);
  const command = f.plugin._commands.find(item => item.id === "refresh-board");
  command.callback();
  await settle();
  assert.equal(f.calls.refresh, 2);
});

test("Writes reuse a refresh younger than the freshness window instead of reading the journal again", async t => {
  const f = await createBoardFixture();
  t.after(() => f.cleanup());
  await f.plugin.readyProvider(true);
  await f.plugin.readyProvider(true);
  await f.plugin.readyProvider();
  assert.equal(f.calls.refresh, 1);
  f.identityApi.currentRefresh = async () => { f.calls.current = (f.calls.current || 0) + 1; };
  await f.plugin.readyProvider(true);
  assert.equal(f.calls.current, 1, "Identity's own freshness rule wins where Identity offers it");
  assert.equal(f.calls.refresh, 1);
});

test("A task that is not indexed yet waits for the first scan, then opens", async t => {
  const f = await createBoardFixture({ snapshot: { revision: 0, tasks: [] } });
  t.after(() => f.cleanup());
  const result = f.plugin.api.openTask("t1");
  await settle();
  assert.equal(f.plugin.modals.size, 0);
  f.state.tasks = tasksOf(f.makeRecord);
  f.bumpRevision();
  assert.equal(await result, true);
  assert.equal(f.plugin.modals.size, 1);
  closeModals(f.plugin);
});

test("Before Identity's first scan the Board shows a skeleton, no empty list and no read-only banner, and the list replaces it", async t => {
  const f = await createBoardFixture({ actor: null, snapshot: { revision: 0, tasks: [] } });
  t.after(() => f.cleanup());
  assert.ok(f.view.board.querySelector(".orbit-ui-skeleton"));
  assert.equal(f.view.board.textContent.includes("No tasks match"), false);
  assert.equal(f.view.banner.hidden, true);
  assert.equal(f.plugin.snapshot().canWrite, false);
  f.state.actor = "alice";
  f.state.tasks = tasksOf(f.makeRecord);
  f.bumpRevision();
  assert.equal(f.view.board.querySelector(".orbit-ui-skeleton"), null);
  assert.equal(f.view.board.querySelectorAll(".orbit-board-task-row").length, 3);
});

test("A first scan that never comes ends in an error with Retry, and records that arrive later still show", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const f = await createBoardFixture({ snapshot: { revision: 0, tasks: [] } });
  t.after(() => f.cleanup());
  assert.ok(f.view.board.querySelector(".orbit-ui-skeleton"));
  t.mock.timers.tick(DATA_WAIT_MS);
  await Promise.resolve(); await Promise.resolve();
  assert.ok(f.view.board.querySelector(".orbit-ui-error-state"), "the load ends in an error state");
  assert.ok(f.view.board.querySelector('[data-action="retry"]'));
  f.view.board.querySelector('[data-action="retry"]').click();
  assert.ok(f.view.board.querySelector(".orbit-ui-skeleton"), "Retry shows the skeleton again");
  f.state.tasks = tasksOf(f.makeRecord);
  f.bumpRevision();
  assert.equal(f.view.board.querySelectorAll(".orbit-board-task-row").length, 3);
});

test("Events that change no record re-list nothing and keep the same snapshot", async t => {
  const f = await createBoardFixture({ snapshot: { tasks: [] } });
  t.after(() => f.cleanup());
  f.state.tasks = tasksOf(f.makeRecord);
  f.bumpRevision();
  const snapshot = f.plugin.snapshot(), before = { ...f.calls.list };
  for (const name of ["orbit-comments:changed", "orbit-board-layout:changed", "orbit-access:changed", "orbit-reviews:changed", "orbit-notify:changed"]) {
    f.app.workspace.trigger(name);
  }
  assert.equal(f.plugin.snapshot(), snapshot);
  f.plugin.revisions();
  assert.deepEqual(f.calls.list, before);
});

test("A journal change that names its kinds re-lists only those kinds; one without names re-lists every kind", async t => {
  const f = await createBoardFixture({ snapshot: { tasks: [] } });
  t.after(() => f.cleanup());
  let journal = 1;
  f.identityApi.journalRevision = () => `j${journal}`;
  f.state.tasks = tasksOf(f.makeRecord);
  f.bumpRevision();
  const announce = detail => { journal += 1; f.app.workspace.trigger("orbit-collab:changed", detail); return f.plugin.snapshot(); };
  announce({ keys: ["comment/c1"], places: ["events"] });
  const before = { ...f.calls.list }, tasks = f.plugin.snapshot().tasks;
  const after = announce({ keys: ["comment/c2"], places: ["events"] });
  assert.equal(f.calls.list.comment - before.comment, 1);
  for (const kind of ["task", "decision", "view"]) assert.equal(f.calls.list[kind], before[kind], `${kind} is not listed again`);
  assert.equal(after.tasks, tasks);
  announce();
  assert.equal(f.calls.list.task, before.task + 1, "an event without a payload lists the tasks again");
});

test("A workspace event with a record delta replaces only the named tasks and keeps the others' objects", async t => {
  const f = await createBoardFixture({ snapshot: { tasks: [] } });
  t.after(() => f.cleanup());
  let records = 10, revision = 10;
  Object.defineProperty(f.workspace, "recordsRevision", { configurable: true, get: () => records });
  Object.defineProperty(f.workspace, "revision", { configurable: true, get: () => revision });
  f.state.tasks = tasksOf(f.makeRecord);
  const publish = delta => { records += 1; revision += 1; f.app.workspace.trigger("orbit-workspace:changed", { revision, recordsRevision: records, documentsRevision: 0, records: delta, documents: null, quarantine: [], diagnostics: [] }); return f.plugin.snapshot(); };
  const first = publish(null);
  assert.equal(first.tasks.length, 3);
  const listed = f.calls.list.task, gets = f.calls.get;
  f.state.tasks[1] = f.makeRecord("task", "t2", { title: "Second, renamed", status: "todo", owner: "alice", assignee: "alice", rank: 2000 });
  const second = publish({ changed: ["t2"], removed: [], headsOnly: [] });
  assert.equal(f.calls.list.task, listed, "no full listing");
  assert.equal(f.calls.get - gets, 1, "one read for the changed task");
  assert.equal(second.tasks.find(task => task.id === "t2").values.title, "Second, renamed");
  assert.equal(second.tasks.find(task => task.id === "t1"), first.tasks.find(task => task.id === "t1"));
  f.state.tasks.splice(2, 1);
  const third = publish({ changed: [], removed: ["t3"], headsOnly: [] });
  assert.deepEqual(third.tasks.map(task => task.id).sort(), ["t1", "t2"]);
  assert.equal(f.calls.list.task, listed);
  revision += 1;
  f.app.workspace.trigger("orbit-workspace:changed", { revision, recordsRevision: records, records: null });
  assert.equal(f.plugin.snapshot().tasks, third.tasks, "a note saved without record changes keeps the task list");
  publish(null);
  assert.equal(f.calls.list.task, listed + 1, "a change the workspace cannot name lists the tasks again");
});

test("A review state that arrives from another device redraws the Reviews tab", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const f = await createBoardFixture();
  t.after(() => f.cleanup());
  f.view.selectTab("reviews");
  const bodies = countCalls(f.view, "renderBody");
  f.plugin.reviewPageChanged("Docs/Plan.md", { origin: "agent", orbit_reviewers: ["alice"], status: "review" });
  t.mock.timers.tick(250);
  f.view.renderData(false);
  assert.equal(bodies.calls, 1);
});

test("Mentions redraws when folder rules change, so Convert and Link follow the loaded rules", async t => {
  const f = await createBoardFixture();
  t.after(() => f.cleanup());
  f.view.selectTab("mentions");
  const bodies = countCalls(f.view, "renderBody");
  f.app.workspace.trigger("orbit-access:changed");
  f.view.renderData(false);
  assert.equal(bodies.calls, 1);
});

test("A tab redraws exactly when the data it draws changes", async t => {
  const f = await createBoardFixture({ snapshot: { tasks: [] } });
  t.after(() => f.cleanup());
  f.state.tasks = tasksOf(f.makeRecord);
  f.bumpRevision();
  const cases = [
    ["tasks", "orbit-comments:changed", 0], ["tasks", "orbit-reviews:changed", 0], ["tasks", "orbit-access:changed", 1],
    ["reviews", "orbit-reviews:changed", 1], ["reviews", "orbit-access:changed", 0],
    ["posts", "orbit-comments:changed", 1], ["posts", "orbit-board-layout:changed", 0],
    ["decisions", "orbit-identity:lifecycle", 1], ["decisions", "orbit-access:changed", 0],
  ];
  for (const [tab, event, expected] of cases) {
    f.view.selectTab(tab, "");
    const bodies = countCalls(f.view, "renderBody");
    f.app.workspace.trigger(event);
    f.view.renderData(false);
    assert.equal(bodies.calls, expected, `${event} on ${tab}`);
    delete f.view.renderBody;
  }
});

test("A refresh that redraws nothing refreshes no mounted thread", async t => {
  const f = await createBoardFixture({ snapshot: { tasks: [] } });
  t.after(() => f.cleanup());
  let refreshes = 0;
  f.identityApi.comments.renderDiscussion = () => { const cleanup = () => {}; cleanup.refresh = () => { refreshes += 1; }; return cleanup; };
  f.state.tasks = tasksOf(f.makeRecord);
  f.bumpRevision();
  refreshes = 0;
  f.view.renderData(false);
  f.app.workspace.trigger("orbit-board-layout:changed");
  f.app.workspace.trigger("orbit-access:changed");
  f.view.renderData(false);
  assert.equal(refreshes, 0);
});

test("Folding a group draws nothing again on the next refresh", async t => {
  const f = await createBoardFixture({ snapshot: { tasks: [] } });
  t.after(() => f.cleanup());
  f.state.tasks = tasksOf(f.makeRecord);
  f.bumpRevision();
  f.view.selectTab("tasks", "");
  const toggle = f.view.board.querySelector(".orbit-ui-group-toggle");
  toggle.click();
  const bodies = countCalls(f.view, "renderBody"), headers = countCalls(f.view, "renderHeader");
  f.view.renderData(false);
  assert.equal(bodies.calls + headers.calls, 0);
});

test("The active tab's count is drawn at once and the other tabs' after the first paint; a comment recounts only what it touches", async t => {
  const f = await createBoardFixture({ snapshot: { tasks: [] } });
  t.after(() => f.cleanup());
  const drawn = [];
  const draw = f.view.drawCount.bind(f.view);
  f.view.drawCount = (tab, ...args) => { drawn.push(tab); return draw(tab, ...args); };
  f.state.tasks = tasksOf(f.makeRecord);
  f.bumpRevision();
  assert.deepEqual(drawn, ["tasks"]);
  f.flushRaf(); await settle();
  assert.deepEqual(drawn.slice(1).sort(), ["decisions", "mentions", "notices", "posts", "reviews"]);
  assert.equal(f.view.tabs.get("tasks").querySelector(".orbit-ui-count")?.textContent, "3");
  drawn.length = 0;
  f.app.workspace.trigger("orbit-comments:changed");
  f.view.renderData(false);
  f.flushRaf(); await settle();
  assert.deepEqual(drawn.sort(), ["posts", "reviews"]);
});

test("A busy action marks its control through the kit, refuses a second start and leaves the control's disabled state to the render", async t => {
  const f = await createBoardFixture();
  t.after(() => f.cleanup());
  const button = f.doc.createElement("button");
  f.view.contentEl.appendChild(button);
  let finish = null;
  const running = f.plugin.run("Save view", () => new Promise(resolve => { finish = resolve; }), button, f.view);
  assert.equal(button.classList.contains("is-pressed"), true);
  assert.equal(button.getAttribute("aria-disabled"), "true");
  assert.equal(button.disabled, false, "keyboard focus stays on the control");
  button.disabled = true;
  let second = 0;
  assert.equal(await f.plugin.run("Save view", () => { second += 1; }, button, f.view), false);
  assert.equal(second, 0);
  finish();
  assert.equal(await running, true);
  assert.equal(button.disabled, true, "the state a render set during the action stays");
  assert.equal(button.classList.contains("is-pressed"), false);
  assert.equal(button.hasAttribute("aria-busy"), false);
});

test("An action that outlives its deadline releases its control, still refuses a second start and reports its late failure", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const f = await createBoardFixture();
  t.after(() => f.cleanup());
  const button = f.doc.createElement("button");
  f.view.contentEl.appendChild(button);
  let fail = null;
  const running = f.plugin.run("Save view", () => new Promise((resolve, reject) => { fail = reject; }), button, f.view);
  t.mock.timers.tick(ACTION_DEADLINE_MS);
  assert.equal(await running, false);
  assert.equal(button.classList.contains("is-pressed"), false);
  assert.match(f.view.statusText.textContent, /Still working/);
  let second = 0;
  assert.equal(await f.plugin.run("Save view", () => { second += 1; }, button, f.view), false);
  assert.equal(second, 0);
  fail(new Error("Write failed"));
  await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
  assert.match(f.view.statusText.textContent, /Write failed/);
  assert.equal(f.view.statusLine.dataset.tone, "error");
});

test("A failed action shows its error in the view's status line, never as a toast", async t => {
  const f = await createBoardFixture();
  t.after(() => f.cleanup());
  assert.equal(await f.plugin.run("Save view", () => { throw new Error("Boom"); }, null, f.view), false);
  assert.equal(f.view.statusLine.hidden, false);
  assert.match(f.view.statusText.textContent, /Boom/);
  assert.equal(f.host.Notice.messages.length, 0);
});

test("The ribbon item's id does not depend on the interface language; its tooltip, the commands and the tabs follow a language switch", async t => {
  const f = await createBoardFixture({ language: "zh-CN" });
  t.after(() => f.cleanup());
  f.app.workspace.getLeavesOfType = () => [{ view: f.view }];
  assert.equal(f.plugin.ribbon.title, "Orbit Board");
  assert.equal(f.plugin.ribbon.attributes["aria-label"], "打开 Orbit 看板");
  assert.equal(f.plugin._commands.find(command => command.id === "open-board").name, "打开看板");
  assert.equal(f.view.tabs.get("tasks").textContent.includes("Tasks"), false);
  f.app.plugins.plugins["orbit-identity"].settings.language = "en";
  f.app.workspace.trigger("orbit-language:changed", "en");
  assert.equal(f.plugin.ribbon.title, "Orbit Board");
  assert.equal(f.plugin.ribbon.attributes["aria-label"], "Open Orbit Board");
  assert.equal(f.plugin._commands.find(command => command.id === "open-board").name, "Open board");
  assert.ok(f.view.tabs.get("tasks").textContent.includes("Tasks"));
  assert.equal(f.view.contentEl.querySelectorAll(".orbit-board-bar").length, 1);
});

test("Loading the plugin evaluates no view panel, dialog or view option until a view or dialog needs it", async () => {
  const srcDir = path.resolve(__dirname, "../src"), evaluated = new Set();
  const host = createHost();
  const core = require("../../orbit-collab-core/core.js");
  const cache = new Map();
  const load = filename => {
    filename = path.resolve(filename);
    if (cache.has(filename)) return cache.get(filename).exports;
    const module = { exports: {} };
    cache.set(filename, module);
    evaluated.add(filename);
    const localRequire = name => {
      if (name === "obsidian") return host;
      if (name === "./core") return core;
      if (!name.startsWith(".")) return require(name);
      let target = path.resolve(path.dirname(filename), name);
      if (!path.extname(target)) target += ".js";
      return load(target);
    };
    new Function("require", "module", "exports", "__filename", "__dirname", fs.readFileSync(filename, "utf8"))(localRequire, module, module.exports, filename, path.dirname(filename));
    return module.exports;
  };
  const Plugin = load(path.join(srcDir, "plugin.js"));
  const lazy = ["task-modals", "tasks-panel", "rows", "view-options", "whiteboard-panel", "decisions-panel", "posts-panel", "reviews-panel", "mentions-panel", "task-activity", "modals"]
    .map(name => path.join(srcDir, `${name}.js`));
  const app = { workspace: { on: () => ({}), getLeavesOfType: () => [], getActiveFile: () => null }, vault: { adapter: { exists: async () => false }, on: () => ({}), getName: () => "Vault" },
    metadataCache: { on: () => ({}) }, plugins: { plugins: {} } };
  const plugin = new Plugin(app, { id: "orbit-board", version: "test" });
  await plugin.onload();
  assert.deepEqual(lazy.filter(file => evaluated.has(file)).map(file => path.basename(file)), []);
  plugin.onunload();
});

test("View choices never go to data.json, and only a maintainer saves the team's default view", async t => {
  const f = await createBoardFixture();
  t.after(() => f.cleanup());
  let saves = 0;
  f.plugin.saveData = async () => { saves += 1; };
  f.view.setOpt("density", "compact");
  f.view.setFolded("tasks:todo", true);
  f.view.setFilter("priority", ["high"]);
  assert.equal(saves, 0);
  await assert.rejects(() => f.plugin.saveTeamPrefs({ tabs: {} }), /maintainer/);
  assert.equal(saves, 0);
});

async function teamFixture(t) {
  const f = await createBoardFixture({ initialData: { layout: "table", projectRoot: "产品与研发", future: "keep" } });
  t.after(() => f.cleanup());
  f.plugin.teamEditable = () => true;
  f.app.vault.adapter.read = async () => JSON.stringify(f.plugin._saved);
  return f;
}

test("Unreadable team defaults keep the project folder and cannot be overwritten with built-in defaults", async t => {
  const { plugin, view } = await teamFixture(t);
  const read = plugin.loadData;
  const saves = countCalls(plugin, "saveData");
  plugin.loadData = async () => undefined;
  await plugin.onExternalSettingsChange();
  assert.deepEqual([plugin.teamPrefs.tabs.tasks.layout, plugin.prefs.projectRoot], ["table", "产品与研发"]);
  await assert.rejects(plugin.saveTeamPrefs(view.teamData()), /cannot be read/);
  assert.equal(saves.calls, 0);
  plugin.loadData = read;
  await plugin.onExternalSettingsChange();
  await plugin.saveTeamPrefs({ ...view.teamData(), layout: "board" });
  assert.deepEqual([plugin._saved.layout, plugin._saved.projectRoot, plugin._saved.future], ["board", "产品与研发", "keep"]);
});

test("A team default save reports a dropped write and reloads a competing write instead of claiming success", async t => {
  const { plugin, view } = await teamFixture(t);
  plugin.saveData = async () => {};
  const save = () => plugin.saveTeamPrefs({ ...view.teamData(), layout: "board" });
  assert.equal(await plugin.run("Save as team default", save, null, view), false);
  assert.match(view.statusText.textContent, /not saved/);
  assert.equal(plugin.teamPrefs.tabs.tasks.layout, "table");
  plugin.saveData = async () => { plugin._saved = { layout: "list", projectRoot: "New project folder" }; };
  await assert.rejects(save(), /changed/);
  assert.deepEqual([plugin.teamPrefs.tabs.tasks.layout, plugin.prefs.projectRoot], ["list", "New project folder"]);
});

test("A team default save checks the maintainer again after reading the file", async t => {
  const { plugin, app, view } = await teamFixture(t);
  const saves = countCalls(plugin, "saveData");
  app.vault.adapter.read = async () => { plugin.teamEditable = () => false; return JSON.stringify(plugin._saved); };
  await assert.rejects(plugin.saveTeamPrefs(view.teamData()), /maintainer/);
  assert.equal(saves.calls, 0);
});

test("An open Board stays open across a plugin reload: unloading detaches no Board tab", async () => {
  const f = await createBoardFixture();
  let detached = 0;
  f.app.workspace.detachLeavesOfType = () => { detached += 1; };
  await f.cleanup();
  assert.equal(detached, 0);
});

test("A discussion link that falls back to the task's details leaves no focus target behind", async t => {
  const f = await createBoardFixture({ snapshot: { tasks: [] } });
  t.after(() => f.cleanup());
  f.state.tasks = tasksOf(f.makeRecord);
  f.bumpRevision();
  f.app.workspace.getLeavesOfType = () => [{ view: f.view }];
  f.app.workspace.revealLeaf = async () => {};
  assert.equal(await f.plugin.api.openThread({ topicKind: "task", topicId: "t1" }), true);
  assert.equal(f.view.focusPost, null);
  assert.equal(f.plugin.modals.size, 1);
  closeModals(f.plugin);
});

test("Converting a mention opens from the displayed record without a refresh, and a second press joins the open conversion", async t => {
  const f = await createBoardFixture({ refresh: never, snapshot: { tasks: [] } });
  t.after(() => f.cleanup());
  const mention = f.makeRecord("task", "m1", { title: "Please review @alice", status: "open", owner: "bob", assignee: "alice" },
    { nativeKind: "mention", source: { path: "Notes/Plan.md", line: 3, blockId: "b1", structure: "paragraph", headings: [] } });
  f.state.tasks = [mention];
  f.bumpRevision();
  void f.plugin.promote(mention);
  void f.plugin.promote(mention);
  await settle();
  assert.equal(f.plugin.modals.size, 1);
  assert.equal(f.calls.refresh, 0);
  closeModals(f.plugin);
});

test("Comments announcing readiness keeps the threads its own instance drew; a new instance remounts them", async t => {
  const f = await createBoardFixture({ snapshot: { tasks: [] } });
  t.after(() => f.cleanup());
  f.app.workspace.getLeavesOfType = () => [{ view: f.view }];
  f.state.tasks = tasksOf(f.makeRecord);
  f.bumpRevision();
  const invalidations = countCalls(f.view, "invalidate");
  f.app.workspace.trigger("orbit-comments:ready");
  assert.equal(invalidations.calls, 0);
  const next = { ...f.identityApi.comments };
  f.app.plugins.plugins["orbit-comments"].api = next;
  f.app.workspace.trigger("orbit-comments:ready");
  assert.equal(invalidations.calls, 1);
});

test("Checking whether the workspace blocks writes never builds the quarantine list", async t => {
  const f = await createBoardFixture();
  t.after(() => f.cleanup());
  let built = 0;
  f.workspace.quarantined = () => { built += 1; return []; };
  f.workspace.diagnostics = ["A note could not be read."];
  assert.equal(f.plugin.canWrite(), true);
  assert.equal(built, 0);
});

test("A tab count that fails shows no number and reaches diagnostics once per error", async t => {
  const f = await createBoardFixture({ snapshot: { tasks: [] } });
  t.after(() => f.cleanup());
  const warnings = [];
  f.plugin.logger = { ...f.plugin.logger, warn: (event, data) => { warnings.push([event, data.tab]); }, error() {}, span: () => ({ end() {} }) };
  f.view.reviewCount = () => { throw new Error("Reviews are unavailable."); };
  f.view.selectTab("reviews", "");
  f.app.workspace.trigger("orbit-reviews:changed");
  f.view.renderData(false);
  assert.equal(f.view.tabs.get("reviews").querySelector(".orbit-ui-count")?.textContent || "", "");
  assert.deepEqual(warnings, [["board.count-failed", "reviews"]]);
});

test("A provider that reloads shows the skeleton again with its own deadline, never an endless one", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const f = await createBoardFixture({ snapshot: { tasks: [] } });
  t.after(() => f.cleanup());
  f.state.tasks = tasksOf(f.makeRecord);
  f.bumpRevision();
  const fresh = { ...f.identityApi, workspace: { ...f.workspace, version: 1, revision: 0 } };
  f.app.plugins.plugins["orbit-identity"].api = fresh;
  f.app.workspace.trigger("orbit-identity:changed");
  f.view.renderData(false);
  assert.ok(f.view.board.querySelector(".orbit-ui-skeleton"));
  t.mock.timers.tick(DATA_WAIT_MS);
  await Promise.resolve(); await Promise.resolve();
  assert.ok(f.view.board.querySelector(".orbit-ui-error-state"));
});

test("A Board tab that is not shown redraws nothing on changes, and redraws once when it shows again", async t => {
  const f = await createBoardFixture({ snapshot: { tasks: [] } });
  t.after(() => f.cleanup());
  let shown = false;
  f.view.containerEl.isShown = () => shown;
  let revision = 5;
  Object.defineProperty(f.workspace, "revision", { configurable: true, get: () => revision });
  const draws = countCalls(f.view, "renderData");
  f.state.tasks = tasksOf(f.makeRecord);
  for (let index = 0; index < 3; index++) { revision += 1; f.app.workspace.trigger("orbit-workspace:changed"); f.plugin.notifyNow(); }
  assert.equal(draws.calls, 0);
  shown = true;
  f.app.workspace.trigger("layout-change");
  assert.equal(draws.calls, 1);
  assert.equal(f.view.board.querySelectorAll(".orbit-board-task-row").length, 3);
});

test("A journal payload counts only when it names known record kinds; store paths or anything else mean a full read", () => {
  const { journalKindsOf } = require("../src/read-model.js");
  assert.deepEqual([...journalKindsOf({ keys: ["comment/c1", "task/t1"], places: ["events"] })].sort(), ["comment", "task"]);
  assert.deepEqual([...journalKindsOf({ kinds: ["ballot"] })], ["ballot"]);
  assert.equal(journalKindsOf({ keys: ["Collaboration/log/events/2026-11/e1.json"] }), null);
  assert.equal(journalKindsOf({ keys: ["comment/c1", "c2"] }), null);
  assert.equal(journalKindsOf({ type: "orbit-collab:changed" }), null);
  assert.equal(journalKindsOf(undefined), null);
});

test("A workspace delta is applied only when every event since the last read named its records", () => {
  const { ReadModel, recordDeltaOf } = require("../src/read-model.js");
  assert.deepEqual(recordDeltaOf({ recordsRevision: 4, records: { changed: ["a"], removed: ["b"], headsOnly: true } }), { revision: 4, ids: ["a", "b"] });
  assert.deepEqual(recordDeltaOf({ recordsRevision: 4, records: { changed: ["a"], removed: [], headsOnly: ["c"] } }), { revision: 4, ids: ["a", "c"] });
  assert.deepEqual(recordDeltaOf({ recordsRevision: 4, records: null }), { revision: 4, ids: null });
  assert.equal(recordDeltaOf({ revision: 4 }), null);
  const model = new ReadModel(), workspace = { recordsRevision: 1 };
  model.workspaceEvent(7, { recordsRevision: 1, records: null });
  assert.equal(model.workspaceBuilt(7, workspace), 1);
  workspace.recordsRevision = 2;
  model.workspaceEvent(7, { recordsRevision: 2, records: { changed: ["t1"], removed: [] } });
  assert.deepEqual([...model.workspaceDelta(7, workspace, 1)], ["t1"]);
  assert.equal(model.workspaceDelta(7, workspace, 0), null, "a part built at another revision is read in full");
  assert.equal(model.workspaceDelta(8, workspace, 1), null, "another provider is read in full");
  workspace.recordsRevision = 3;
  assert.equal(model.workspaceDelta(7, workspace, 1), null, "a revision no event announced yet is read in full");
  model.workspaceEvent(7, { recordsRevision: 3, records: null });
  assert.equal(model.workspaceDelta(7, workspace, 1), null, "an event that cannot name its records forces a full read");
  model.workspaceEvent(7, undefined);
  assert.equal(model.workspaceDelta(7, workspace, 1), null);
});

test("Only frozen records prove a re-listed part unchanged", () => {
  const { frozenSameList } = require("../src/read-model.js");
  const a = Object.freeze({ id: "a" }), b = Object.freeze({ id: "b" }), loose = { id: "c" };
  assert.equal(frozenSameList([a, b], [a, b]), true);
  assert.equal(frozenSameList([a, loose], [a, loose]), false);
  const same = [a, b];
  assert.equal(frozenSameList(same, same), false, "the same array may have been changed in place");
  assert.equal(frozenSameList([a, b], [b, a]), false);
  assert.equal(frozenSameList([a], [a, b]), false);
});

test("A drag whose end never reaches the Board stops blocking redraws at the next pointer move without a pressed button", async t => {
  const f = await createBoardFixture({ snapshot: { tasks: [] } });
  t.after(() => f.cleanup());
  f.state.tasks = tasksOf(f.makeRecord);
  f.plugin.dragged = "t1";
  f.bumpRevision();
  assert.equal(f.view.board.querySelectorAll(".orbit-board-task-row").length, 0, "no redraw while the drag lasts");
  f.doc.emit("pointermove", { buttons: 1 });
  assert.equal(f.plugin.dragged, "t1");
  f.doc.emit("pointermove", { buttons: 0 });
  assert.equal(f.plugin.dragged, null);
  assert.equal(f.view.board.querySelectorAll(".orbit-board-task-row").length, 3);
});

test("A drop the panel handles keeps its own guard; a dragend the panel never saw clears it after the event", async t => {
  const f = await createBoardFixture({ snapshot: { tasks: [] } });
  t.after(() => f.cleanup());
  f.state.tasks = tasksOf(f.makeRecord);
  f.plugin.dragged = "t2";
  f.bumpRevision();
  f.doc.emit("dragend");
  assert.equal(f.plugin.dragged, "t2", "a panel's drop handler still reads the dragged task during the event");
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(f.plugin.dragged, null);
  assert.equal(f.view.board.querySelectorAll(".orbit-board-task-row").length, 3);
});

test("A drag holds back the redraws of the Board view it started in, never those of another Board view", async t => {
  const f = await createBoardFixture({ snapshot: { tasks: [] } });
  t.after(() => f.cleanup());
  const second = f.plugin._views.get(f.VIEW_TYPE)({ app: f.app });
  await second.onOpen();
  t.after(() => second.onClose());
  f.plugin.holdDrag(f.view, "t1");
  f.state.tasks = tasksOf(f.makeRecord);
  f.bumpRevision();
  second.renderData(false);
  assert.equal(f.view.board.querySelectorAll(".orbit-board-task-row").length, 0, "the view that started the drag keeps its rows");
  assert.equal(second.board.querySelectorAll(".orbit-board-task-row").length, 3, "another Board view draws the change");
  f.doc.emit("pointermove", { buttons: 0 });
  assert.equal(f.plugin.dragged, null);
  assert.equal(f.view.board.querySelectorAll(".orbit-board-task-row").length, 3);
});

test("Closing the Board view that started a drag releases the drag", async t => {
  const f = await createBoardFixture({ snapshot: { tasks: [] } });
  t.after(() => f.cleanup());
  const second = f.plugin._views.get(f.VIEW_TYPE)({ app: f.app });
  await second.onOpen();
  f.plugin.holdDrag(second, "t2");
  await second.onClose();
  assert.equal(f.plugin.dragged, null);
  assert.equal(f.plugin.dragView, null);
});

test("Task History shows placeholder rows while it reads, an error with Retry when the read fails, and the rows once Retry reads them", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const f = await createBoardFixture({ snapshot: { tasks: [] } });
  t.after(() => f.cleanup());
  f.state.tasks = tasksOf(f.makeRecord);
  f.bumpRevision();
  const { renderActivity } = f.activityModule;
  const list = f.doc.createElement("div");
  let generation = 1;
  f.workspace.history = never;
  void renderActivity(f.plugin, f.app, "t1", list, () => generation === 1);
  assert.ok(list.querySelector(".orbit-ui-skeleton"), "the read shows placeholder rows at once");
  t.mock.timers.tick(DATA_WAIT_MS);
  await Promise.resolve(); await Promise.resolve();
  assert.ok(list.querySelector('[data-action="retry"]'), "a read that never ends turns into an error with Retry");
  let reads = 0;
  f.workspace.history = async () => { reads += 1; if (reads === 1) throw new Error("History could not be read."); return []; };
  generation = 2;
  const failed = await renderActivity(f.plugin, f.app, "t1", list, () => generation === 2);
  assert.equal(failed.phase, "error");
  assert.ok(list.textContent.includes("History could not be read."));
  list.querySelector('[data-action="retry"]').click();
  await settle();
  assert.equal(reads, 2);
  assert.equal(list.querySelectorAll(".orbit-board-activity-row").length, 1);
  assert.ok(list.textContent.includes("Created the task"));
  const empty = f.doc.createElement("div");
  f.workspace.history = async () => [];
  await renderActivity(f.plugin, f.app, "missing", empty, () => true);
  assert.ok(empty.textContent.includes("No recorded activity yet."));
});

test("Task History lists a completion seen again after the task was reopened on the Board, and joins what several devices saw of one", async t => {
  const f = await createBoardFixture({ snapshot: { tasks: [] } });
  t.after(() => f.cleanup());
  f.state.tasks = tasksOf(f.makeRecord);
  f.bumpRevision();
  const at = hour => new Date(Date.UTC(2026, 10, 1, hour)).toISOString();
  const seen = (hour, observedBy) => ({ id: `o${hour}`, at: at(hour), action: "source-observation", observedBy, changes: "fields", before: [{ id: "t1", values: { status: "todo" } }], after: [{ id: "t1", values: { status: "done" } }] });
  const onBoard = { actor: "alice", observedBy: "alice", taskId: "t1" };
  f.workspace.history = async () => [
    seen(1, "alice"), seen(2, "bob"), { ...onBoard, id: "i3", at: at(3), action: "source-edit-intent", patch: { status: "todo" } },
    { ...onBoard, id: "c4", at: at(4), action: "source-edit-completed", intent: "i3" }, seen(5, "alice"), seen(6, "bob"),
  ].reverse();
  const list = f.doc.createElement("div");
  await f.activityModule.renderActivity(f.plugin, f.app, "t1", list, () => true);
  assert.deepEqual([...list.querySelectorAll(".orbit-board-activity-row")].map(row => row.classList.contains("is-observed")), [true, false, true]);
});

test("Due today, overdue badges and counts follow local midnight and a sleeping window without a task change", async t => {
  const midnight = new Date(2026, 2, 8).getTime();
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: midnight - 100 });
  const f = await createBoardFixture();
  t.after(() => f.cleanup());
  const { view } = f;
  f.state.tasks = tasksOf(f.makeRecord);
  for (const [i, r] of f.state.tasks.entries()) r.values.due = ["2026-03-07", "2026-03-08", "2026-03-08"][i];
  f.bumpRevision();
  view.setFilter("due", ["today"], "tasks");
  view.renderData(true);
  const rows = () => view.board.querySelectorAll(".orbit-board-task-row").map(r => r.orbitItem.record.id).sort();
  assert.deepEqual(rows(), ["t1"]);
  const counts = countCalls(view, "drawCount");
  t.mock.timers.tick(100);
  assert.deepEqual(rows(), ["t2", "t3"]);
  assert.ok(counts.args.some(([tab]) => tab === "tasks"));
  view.renderData(true);
  assert.deepEqual(rows(), ["t2", "t3"]);
  view.setFilter("due", ["overdue"], "tasks");
  view.renderData(true);
  assert.deepEqual(rows(), ["t1"]);
  t.mock.timers.setTime(new Date(2026, 2, 9, 8).getTime());
  f.doc.emit("visibilitychange");
  assert.deepEqual(rows(), ["t1", "t2", "t3"]);
  assert.ok(view.board.querySelector(".is-overdue"));
  await f.cleanup();
  const refresh = countCalls(view, "refreshVisible");
  t.mock.timers.setTime(new Date(2026, 2, 10, 8).getTime());
  f.win.emit("focus");
  t.mock.timers.tick(15 * 60000);
  assert.equal(refresh.calls, 0);
});

test("A closed dialog reports its late refusal once, even after the busy deadline", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const f = await createBoardFixture();
  t.after(() => f.cleanup());
  const editor = new f.taskModalsModule.TaskEditorModal(f.plugin);
  editor.open();
  let refuse;
  const attempt = editor.attempt("Save task", () => new Promise((_, reject) => { refuse = reject; }), editor.save);
  editor.close();
  t.mock.timers.tick(ACTION_DEADLINE_MS);
  await attempt;
  refuse(new Error("Save refused"));
  await settle();
  assert.equal(f.host.Notice.messages.length, 1);
  assert.match(f.host.Notice.messages[0], /Save refused/);
});

for (const state of ["closed", "hidden"]) {
  test(`A move refused after the Board is ${state} raises one notice instead of refreshing the old view`, async t => {
    const f = await createBoardFixture();
    t.after(() => f.cleanup());
    let refuse;
    const move = f.plugin.run("Move task", () => new Promise((_, reject) => { refuse = reject; }), null, f.view);
    if (state === "closed") await f.view.onClose();
    else f.view.contentEl.isShown = () => false;
    const refresh = countCalls(f.view, "refreshSafely");
    refuse(new Error("Move refused"));
    assert.equal(await move, false);
    assert.equal(f.host.Notice.messages.length, 1);
    assert.match(f.host.Notice.messages[0], /Move refused/);
    assert.equal(refresh.calls, 0);
  });
}

test("Task History offers Retry in the member's language and sends a failed read's local path only to diagnostics", async t => {
  for (const [language, message] of [["en", "History could not be read."], ["zh-CN", "无法读取任务历史记录。"]]) {
    const f = await createBoardFixture({ language });
    t.after(() => f.cleanup());
    const list = f.doc.createElement("div"), records = [];
    f.win.app = { orbitDiagnostics: records };
    const reason = "Read failed at /private/客户/history.json";
    f.workspace.history = async () => { throw new Error(reason); };
    await f.activityModule.renderActivity(f.plugin, f.app, "t1", list, () => true);
    assert.ok(list.textContent.includes(message));
    assert.ok(!list.textContent.includes("/private/"));
    assert.equal(list.querySelector('[data-action="retry"]')?.textContent, language === "en" ? "Retry" : "重试");
    assert.deepEqual(records.map(r => [r.event, r.data.error.message]), [["load.failed", reason]]);
  }
});
