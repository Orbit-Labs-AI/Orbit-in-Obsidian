"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { createBoardFixture } = require("./helpers/board-test-env.cjs");
const { startupScheduler } = require(path.resolve(__dirname, "../../orbit-core/runtime/startup.js"));

const overlays = doc => {
  const found = [];
  const walk = node => { for (const child of node.children || []) { if (child.classList?.contains("orbit-ui-overlay")) found.push(child); walk(child); } };
  walk(doc.body);
  return found;
};

function chain(f, count) {
  return Array.from({ length: count }, (_, index) => f.makeRecord("task", `t${index}`, {
    title: `Task ${index}`, status: "todo", owner: "alice", assignee: "alice", parentId: index % 4 ? `t${index - 1}` : "",
  }));
}

test("A relation picker prepares the task graph once for all its rows and refuses exactly what the graph refuses", async t => {
  const f = await createBoardFixture({ snapshot: { tasks: [] } });
  t.after(() => f.cleanup());
  f.state.tasks = chain(f, 24);
  f.bumpRevision();
  const graph = f.moduleOf("orbit-collab-core/task-graph.js"), { prepare, refusal } = graph, calls = { prepare: 0, refusal: 0 };
  graph.prepare = records => { calls.prepare += 1; return prepare(records); };
  graph.refusal = (...args) => { calls.refusal += 1; return refusal(...args); };
  t.after(() => { graph.prepare = prepare; graph.refusal = refusal; });
  const snapshot = f.plugin.snapshot(), check = f.uiModule.relationRefuser(snapshot);
  const pairs = snapshot.tasks.flatMap(from => snapshot.tasks.map(to => [from.id, to.id]));
  const refused = pairs.map(([from, to]) => Boolean(check("parent", from, to)));
  assert.equal(calls.prepare, 1);
  assert.equal(calls.refusal, 0);
  assert.deepEqual(refused, pairs.map(([from, to]) => Boolean(refusal(snapshot.tasks, "parent", from, to))));
  assert.ok(refused.includes(true) && refused.includes(false));
});

test("Unloading the Board closes the popovers it opened", async t => {
  const f = await createBoardFixture();
  t.after(() => f.cleanup());
  f.view.openDisplay(f.view.displayButton);
  assert.equal(overlays(f.doc).length, 1);
  f.plugin.onunload();
  assert.equal(overlays(f.doc).length, 0);
});

test("Every catalog the Board registers is read on demand: a whiteboard, a loading and a kit text read in Chinese", async t => {
  const f = await createBoardFixture({ language: "zh-CN" });
  t.after(() => f.cleanup());
  const { t: text } = f.moduleOf("orbit-core/runtime/i18n.js");
  const whiteboard = Object.keys(require("../../orbit-core/locales/collab/board-whiteboard.js"))[0];
  const loading = Object.keys(require("../../orbit-core/locales/shared/loading.js"))[0];
  const controls = Object.keys(require("../../orbit-core/locales/shared/controls.js"))[0];
  for (const key of [whiteboard, loading, controls, "Orbit Board"]) assert.notEqual(text(key), key, key);
});

test("Without a language of Orbit Identity the Board follows Obsidian's interface language", async t => {
  const f = await createBoardFixture();
  t.after(() => f.cleanup());
  const { t: text } = f.moduleOf("orbit-core/runtime/i18n.js");
  delete f.app.plugins.plugins["orbit-identity"].settings?.language;
  f.app.vault.getConfig = key => (key === "language" ? "en" : undefined);
  assert.equal(text("Orbit Board"), "Orbit Board");
  f.app.vault.getConfig = key => (key === "language" ? "zh" : undefined);
  f.app.plugins.plugins["orbit-identity"].settings = { ...(f.app.plugins.plugins["orbit-identity"].settings || {}), language: "zh-CN" };
  assert.notEqual(text("Orbit Board"), "Orbit Board");
});

test("Identity's workspace milestone ends the Board's placeholder rows even when no change event follows it", async t => {
  const f = await createBoardFixture({ snapshot: { revision: 0, tasks: [] } });
  t.after(() => f.cleanup());
  const scheduler = startupScheduler(f.app);
  await f.view.onClose();
  await f.view.onOpen();
  assert.ok(f.view.board.querySelector(".orbit-ui-skeleton"), "the Board waits for Identity's first scan");
  scheduler.signal("identity:workspace");
  await new Promise(resolve => setImmediate(resolve));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.view.board.querySelector(".orbit-ui-skeleton"), null);
  assert.ok(f.view.board.querySelector(".orbit-ui-empty"), "an empty workspace says so");
});

test("After a language switch the header shows the diagnostics only when there are errors, and draws the tabs, layout and fit again", async t => {
  const f = await createBoardFixture();
  t.after(() => f.cleanup());
  f.app.workspace.getLeavesOfType = () => [{ view: f.view }];
  const header = f.view.diagnostics;
  assert.equal(header.hidden, true);
  f.app.plugins.plugins["orbit-identity"].settings.language = "zh-CN";
  f.app.workspace.trigger("orbit-language:changed", "zh-CN");
  assert.notEqual(f.view.diagnostics, header, "the header is built again");
  assert.equal(f.view.diagnostics.hidden, true, "no empty Diagnostics disclosure after the header is rebuilt");
  assert.equal(f.view.tabs.get("tasks").getAttribute("aria-checked"), "true");
});

test("A comment that arrives on a task updates the comment count on its row", async t => {
  const f = await createBoardFixture({ snapshot: { tasks: [] } });
  t.after(() => f.cleanup());
  let journal = 1;
  f.identityApi.journalRevision = () => `j${journal}`;
  f.state.tasks = [f.makeRecord("task", "t1", { title: "Discuss", status: "todo", owner: "alice", assignee: "alice" })];
  f.bumpRevision();
  journal += 1;
  f.app.workspace.trigger("orbit-collab:changed", { keys: ["ballot/b1"], places: ["events"] });
  f.view.renderData(false);
  const count = () => f.view.board.querySelector('[data-action="open-discussion"]')?.getAttribute("aria-label") || "";
  const before = count();
  f.state.comments.push(f.makeRecord("comment", "c1", { taskId: "t1", text: "First", owner: "bob" }));
  journal += 1;
  f.app.workspace.trigger("orbit-collab:changed", { keys: ["comment/c1"], places: ["events"] });
  f.view.renderData(false);
  assert.notEqual(count(), before, "the row shows the new comment count");
});
