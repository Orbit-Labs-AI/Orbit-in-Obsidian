"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createBoardFixture } = require("./helpers/board-test-env.cjs");
const { countingProto, ticks } = require("./helpers/board-b-dom.cjs");

test("A background redraw that changes nothing in the header reads no layout", async t => {
  const { counts, reset } = countingProto(t);
  const f = await createBoardFixture();
  t.after(() => f.cleanup());
  f.state.tasks = [f.makeRecord("task", "t1", { title: "One", status: "todo", owner: "alice", assignee: "alice" })];
  f.bumpRevision();
  f.flushRaf();
  reset(); f.doc.rectReads = 0;
  f.bumpRevision(state => { state.tasks[0].values.title = "One, renamed"; });
  f.flushRaf();
  assert.equal(counts.widthReads + counts.heightReads + f.doc.rectReads, 0);
  f.view.setFilter("priority", ["high"], "tasks");
  f.view.renderData();
  f.flushRaf();
  assert.ok(counts.widthReads + f.doc.rectReads > 0, "a changed Filter label fits the row again");
});

test("The diagnostics text is built only when the errors change", async t => {
  const f = await createBoardFixture({ canWrite: false });
  t.after(() => f.cleanup());
  let writes = 0;
  const body = f.view.diagnosticBody, proto = Object.getPrototypeOf(body);
  const descriptor = Object.getOwnPropertyDescriptor(proto, "textContent");
  Object.defineProperty(body, "textContent", { configurable: true, get() { return descriptor.get.call(this); }, set(value) { writes += 1; descriptor.set.call(this, value); } });
  f.view.diagnosticErrors = null;
  f.view.renderData();
  const first = writes;
  for (let i = 0; i < 3; i += 1) f.view.renderData();
  assert.equal(writes, first);
  assert.match(body.textContent, /Read-only in test/);
});

test("Refresh in the Board menu shows the More button busy until the scan ends", async t => {
  const f = await createBoardFixture();
  t.after(() => f.cleanup());
  let release = null;
  f.identityApi.refresh = async () => {};
  f.identityApi.workspace.scan = () => new Promise(resolve => { release = resolve; });
  f.view.openBoardMenu({ clientX: 10, clientY: 10, detail: 1 });
  const refresh = f.host.Menu.last.items.find(item => item.title === "Refresh");
  const more = f.view.moreButton.classList.contains("is-folded") ? f.view.bar.el.querySelector(".orbit-ui-toolbar-more") : f.view.moreButton;
  refresh.click();
  await ticks();
  assert.equal(more.getAttribute("aria-disabled"), "true");
  release();
  await ticks();
  assert.notEqual(more.getAttribute("aria-disabled"), "true");
});

test("Save as team default shows its row busy until the team's default is saved", async t => {
  const f = await createBoardFixture();
  t.after(() => f.cleanup());
  let release = null;
  f.plugin.teamEditable = () => true;
  f.plugin.saveTeamPrefs = () => new Promise(resolve => { release = resolve; });
  const panel = f.doc.createElement("div");
  f.view.buildDisplay(panel, "tasks", () => {});
  const save = panel.querySelector('[data-action="save-team-default"]');
  assert.ok(save);
  save.click();
  await ticks();
  assert.equal(save.getAttribute("aria-disabled"), "true");
  release();
  await ticks();
  assert.notEqual(save.getAttribute("aria-disabled"), "true");
  assert.match(f.view.statusText.textContent, /team's default view/);
});

test("Applying and saving a shared view uses only the Tasks tab's member filter", async t => {
  const f = await createBoardFixture();
  t.after(() => f.cleanup());
  const { plugin, view } = f;
  const snapshot = plugin.snapshot();
  plugin.snapshot = () => ({ ...snapshot, views: [f.makeRecord("view", "v1", { name: "Bob's tasks", filters: { assignee: "bob" } })] });
  view.selectTab("mentions", "@me");
  view.applySavedView("v1");
  assert.deepEqual([view.mode, view.tabMember("tasks"), view.tabMember("mentions")], ["tasks", "bob", "@me"]);
  view.selectTab("reviews", "@involved");
  assert.equal(view.viewState().filters.assignee, "bob");
  view.selectTab("mentions");
  assert.equal(view.state.filters.assignee, "@me");
});

test("This device's view choices are kept per account: another account reads its own", async t => {
  const f = await createBoardFixture();
  t.after(() => f.cleanup());
  f.view.setOpt("density", "compact", "tasks");
  f.state.actor = "bob";
  assert.equal(f.view.device().actor, "bob");
  assert.equal(f.view.opt("density", "tasks"), "comfortable");
  f.view.setOpt("density", "comfortable", "tasks");
  f.state.actor = "alice";
  assert.equal(f.view.opt("density", "tasks"), "compact");
  assert.equal(f.localStore.get("orbit-board-view:bob")?.tabs?.tasks?.density, "comfortable");
});

test("A group's fold comes from this visit, else this device, else the team's default, else the group's own start", async t => {
  const f = await createBoardFixture();
  t.after(() => f.cleanup());
  const key = "decisions:archived";
  assert.equal(f.view.isFolded(key, "decisions", true), true);
  f.plugin.data = { ...f.plugin.data, archivedOpen: true };
  assert.equal(f.view.isFolded(key, "decisions", true), false);
  f.view.setFolded(key, true, "decisions");
  assert.equal(f.view.isFolded(key, "decisions", true), true);
  f.view.unfoldForVisit(key, "decisions");
  assert.equal(f.view.isFolded(key, "decisions", true), false);
  f.view.endVisit("decisions");
  assert.equal(f.view.isFolded(key, "decisions", true), true);
});
