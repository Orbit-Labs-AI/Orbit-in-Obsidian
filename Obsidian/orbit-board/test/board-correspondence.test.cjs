"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createBoardFixture } = require("./helpers/board-test-env.cjs");

const countOf = (f, tab) => f.view.tabs.get(tab)?.querySelector(".orbit-ui-count")?.textContent || "";
const sections = (todo = {}, activity = {}) => ({ actor: "alice", todo: { tasks: 0, decisions: 0, reviews: 0, system: 0, ...todo }, activity: { mentions: 0, discussions: 0, progress: 0, edits: 0, notices: 0, ...activity } });

async function tasksFixture(t) {
  const f = await createBoardFixture();
  t.after(() => f.cleanup());
  f.bumpRevision(state => {
    state.tasks = [
      f.makeRecord("task", "t1", { title: "Write the plan", status: "todo", owner: "alice", assignee: "alice" }),
      f.makeRecord("task", "t2", { title: "Review the plan", status: "todo", owner: "bob", assignee: "alice" }),
      f.makeRecord("task", "t3", { title: "Own idea", status: "todo", owner: "alice" }),
    ];
  });
  return f;
}

test("on Related to me, a tab's number is the number Orbit Notify shows in its matching section, and it follows Notify's changes", async t => {
  const f = await tasksFixture(t);
  f.view.drawStaleCounts();
  assert.equal(countOf(f, "tasks"), "3", "without Orbit Notify the tab counts the open tasks it lists");
  let shown = sections({ tasks: 2 }, { mentions: 4, discussions: 1 });
  f.app.plugins.plugins["orbit-notify"] = { api: { version: 1, sections: () => shown } };
  f.app.workspace.trigger("orbit-notify:counts", shown);
  f.view.drawStaleCounts();
  assert.equal(countOf(f, "tasks"), "2");
  assert.equal(countOf(f, "mentions"), "4");
  assert.equal(countOf(f, "posts"), "1");
  assert.match(f.view.tabs.get("tasks").title, /2/);
  shown = sections({ tasks: 1 }, { mentions: 0, discussions: 1 });
  f.app.workspace.trigger("orbit-notify:counts", shown);
  f.view.drawStaleCounts();
  assert.equal(countOf(f, "tasks"), "1");
  assert.equal(countOf(f, "mentions"), "");
});

test("another member, All, a search or a filter shows the tab's own listing count, never Notify's", async t => {
  const f = await tasksFixture(t);
  f.app.plugins.plugins["orbit-notify"] = { api: { version: 1, sections: () => sections({ tasks: 1 }) } };
  f.view.drawStaleCounts();
  assert.equal(countOf(f, "tasks"), "1");
  f.view.selectTab("tasks", "");
  f.view.drawStaleCounts();
  assert.equal(countOf(f, "tasks"), "3");
  assert.equal(f.view.tabs.get("tasks").hasAttribute("title"), false);
  f.view.selectTab("tasks", "@me");
  f.view.setSearch("plan");
  f.view.drawStaleCounts();
  assert.equal(countOf(f, "tasks"), "2");
});

test("Notify's counts of another account are never shown", async t => {
  const f = await tasksFixture(t);
  f.app.plugins.plugins["orbit-notify"] = { api: { version: 1, sections: () => ({ ...sections({ tasks: 9 }), actor: "bob" }) } };
  f.view.drawStaleCounts();
  assert.equal(countOf(f, "tasks"), "3");
});

test("the Discussions count counts the discussions the tab shows: resolved ones only when its state filter shows them", async t => {
  const f = await createBoardFixture();
  t.after(() => f.cleanup());
  const task = f.makeRecord("task", "t1", { title: "Write the plan", status: "todo", owner: "alice", assignee: "alice" });
  const comment = (id, resolved) => ({ id, heads: [`h${id}`], conflicts: {}, values: { owner: "alice", text: "Note", taskId: "t1", resolved }, history: [{ at: "2026-11-20T10:00:00.000Z", actor: "alice" }] });
  f.identityApi.comments.topics = () => [
    { topicKind: "task", kind: "task", id: "t1", title: "Open topic", record: task, comments: [comment("c1", false)], roots: [{ id: "c1", owner: "alice", resolved: false }], resolved: false },
    { topicKind: "task", kind: "task", id: "t2", title: "Closed topic", record: task, comments: [comment("c2", true)], roots: [{ id: "c2", owner: "alice", resolved: true }], resolved: true },
  ];
  f.bumpRevision(state => { state.tasks = [task]; });
  f.view.drawStaleCounts();
  assert.equal(countOf(f, "posts"), "1");
  f.view.setOpt("state", "all", "posts");
  f.view.drawStaleCounts();
  assert.equal(countOf(f, "posts"), "2");
});
