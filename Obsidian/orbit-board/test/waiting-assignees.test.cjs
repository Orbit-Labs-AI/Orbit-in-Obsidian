"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { tasksFixture } = require("./helpers/tasks-fixture.cjs");

const PLAN = "Notes/Plan.md", SENTENCE = /Assigned by an earlier owner, and may edit again once the owner confirms/;

async function board(t, actor = "alice") {
  const f = await tasksFixture({ actor });
  t.after(() => f.cleanup());
  f.identityApi.renderPerson = (parent, login) => {
    const node = parent.ownerDocument.createElement("span");
    node.className = "orbit-person";
    node.dataset.login = login;
    parent.appendChild(node);
    return node;
  };
  const record = (id, nativeKind, structure, extra = {}) => {
    const made = f.makeRecord("task", id, { title: "Plan", status: "todo", owner: "carol", permission: "participants" }, { heads: ["h-" + id] });
    return Object.assign(made, { nativeKind, assignees: [], waiting: ["alice"], source: { path: PLAN, line: 1, structure, stable: true, documentTask: structure === "document" && nativeKind === "document-task" } }, extra);
  };
  f.bumpRevision(state => { state.tasks = [record("page", "mention", "document", { ownMentions: ["alice"] }), record("work", "document-task", "document"), record("todo", "todo", "list")]; });
  const show = async (tab, member) => {
    f.view.selectTab(tab, member);
    await f.settle();
    for (const node of f.view.board.querySelectorAll('.orbit-ui-group-toggle[aria-expanded="false"]')) node.click();
    await f.settle();
  };
  const avatars = () => [...f.view.board.querySelectorAll(".orbit-person")].filter(node => node.dataset.login === "alice");
  return { ...f, show, avatars };
}

test("a page and its to-dos stay on the lists of the member who had been given it, marked as waiting for its new owner", async t => {
  const f = await board(t);
  for (const [tab, count] of [["mentions", 1], ["tasks", 2]]) for (const member of ["@me", "alice"]) {
    await f.show(tab, member);
    const shown = f.avatars();
    assert.equal(shown.length, count, tab + " of " + member);
    for (const node of shown) assert.ok(node.classList.contains("is-waiting") && SENTENCE.test(node.title), tab);
  }
  await f.show("tasks", "bob");
  assert.equal(f.avatars().length, 0);
});

test("the discussion of such a to-do is among those of the member who waits", async t => {
  const f = await board(t);
  const comment = { id: "c1", heads: ["c1"], conflicts: {}, values: { owner: "bob", text: "Done?", taskId: "todo" }, history: [{ at: "2026-12-20T08:00:00.000Z", actor: "bob" }] };
  f.identityApi.comments.topics = () => [{ topicKind: "task", kind: "task", id: "todo", title: "Plan", path: PLAN, record: f.state.tasks.find(task => task.id === "todo"), comments: [comment], roots: [{ id: "c1", owner: "bob", resolved: false }], resolved: false }];
  f.bumpRevision();
  const listed = member => f.view.postTopics(f.view.snapshot || f.plugin.snapshot(), member, "").map(topic => topic.id);
  assert.deepEqual(["@me", "alice", "erin"].map(listed), [["todo"], ["todo"], []]);
});

test("the details of such a page name who waits, and that the owner has to confirm them", async t => {
  const f = await board(t);
  const dialog = new f.taskModalsModule.TaskDetailModal(f.plugin, "work");
  dialog.open();
  t.after(() => dialog.close());
  await f.settle();
  assert.match(dialog.side.textContent, SENTENCE);
  assert.ok(dialog.side.querySelector(".orbit-board-person.is-waiting"));
});
