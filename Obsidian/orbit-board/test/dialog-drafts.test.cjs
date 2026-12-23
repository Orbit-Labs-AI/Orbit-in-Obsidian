"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { fire } = require("./helpers/board-test-env.cjs");
const { realServiceFixture } = require("./helpers/real-service.cjs");

async function dialogs(t) {
  const f = await realServiceFixture();
  t.after(() => f.cleanup());
  const sent = [];
  f.app.plugins.plugins["orbit-notify"] = { api: {
    version: 1, notices: () => ({ actor: "alice", items: [] }),
    postNotice: async payload => { sent.push(payload); },
  } };
  const last = () => [...f.plugin.modals].at(-1);
  const undo = () => f.doc.body.querySelector('[data-action="toast-action"]');
  return { ...f, last, undo, sent };
}

test("Undo after closing a new task restores the edited fields and subtasks without saving them", async t => {
  const f = await dialogs(t);
  f.plugin.openNewTask();
  const editor = f.last();
  editor.setField("title", "Launch");
  editor.setField("description", "A long Markdown draft.\n".repeat(30));
  editor.setField("priority", "high");
  editor.setField("assignees", ["carol", "bob"]);
  editor.children = [{ title: "Proofread" }];
  editor.close();
  await f.settle();
  assert.ok(f.undo());
  f.undo().click();
  await f.settle();
  const restored = f.last();
  assert.equal(restored.rawField("title"), "Launch");
  assert.equal(restored.rawField("description"), "A long Markdown draft.\n".repeat(30));
  assert.equal(restored.rawField("priority"), "high");
  assert.deepEqual([...restored.rawField("assignees")], ["carol", "bob"]);
  assert.equal(restored.children[0].title, "Proofread");
  assert.equal(f.service.list().length, 0);
  fire(restored.form, "submit");
  await f.settle();
  assert.ok(restored.disposed);
  assert.ok(!f.undo(), "a saved task does not offer to restore the sent draft");
});

test("Undo restores the notice body and its audience, never sends it and disappears after a successful send", async t => {
  const f = await dialogs(t);
  f.view.composeNotice();
  const notice = f.last();
  notice.title.value = "Notes";
  notice.body.value = "For Bob only";
  for (const [id, box] of notice.addressing.boxes.recipients) box.checked = id === "bob";
  notice.close();
  await f.settle();
  assert.ok(f.undo());
  f.undo().click();
  await f.settle();
  const restored = f.last();
  assert.equal(restored.title.value, "Notes");
  assert.equal(restored.body.value, "For Bob only");
  assert.deepEqual([...restored.recipients()], ["bob"]);
  assert.equal(f.sent.length, 0);
  await restored.send();
  await f.settle();
  assert.equal(f.sent.length, 1);
  assert.ok(!f.undo());
});

test("Undo cannot expose a closed task draft to a different account", async t => {
  const f = await dialogs(t);
  f.plugin.openNewTask();
  f.last().setField("title", "Private");
  f.last().close();
  await f.settle();
  assert.ok(f.undo());
  await f.as("bob", async () => { f.undo().click(); await f.settle(); });
  assert.equal(f.plugin.modals.size, 0);
});

test("A closed edit offers Undo only after a refusal and retains the original conflict baseline", async t => {
  const f = await dialogs(t);
  const task = await f.createTask({ title: "Initial" });
  const editor = new f.taskModalsModule.TaskEditorModal(f.plugin, f.shown(task.id));
  editor.open();
  editor.setField("title", "My edit");
  let refuse;
  const mutate = f.identityApi.mutate;
  f.identityApi.mutate = () => new Promise((_, reject) => { refuse = reject; });
  fire(editor.form, "submit");
  await f.settle();
  editor.close();
  await f.settle();
  assert.ok(!f.undo());
  refuse(new Error("Unwritable"));
  f.identityApi.mutate = mutate;
  await f.settle();
  assert.ok(f.undo());
  await f.change("bob", task.id, { title: "Their edit" });
  f.undo().click();
  await f.settle();
  const restored = f.last();
  assert.equal(restored.rawField("title"), "My edit");
  fire(restored.form, "submit");
  await f.settle();
  assert.ok(!restored.disposed);
  assert.equal(f.stored(task.id).values.title, "Their edit");
});

test("Undo after a colleague changed the task meanwhile saves only the field I had edited", async t => {
  const f = await dialogs(t);
  const task = await f.createTask({ title: "Initial", description: "Old text" });
  const editor = new f.taskModalsModule.TaskEditorModal(f.plugin, f.shown(task.id));
  editor.open();
  editor.setField("title", "My title");
  editor.close();
  await f.settle();
  await f.change("bob", task.id, { description: "同事补充的说明", due: "2027-01-01" });
  f.undo().click();
  await f.settle();
  const restored = f.last();
  fire(restored.form, "submit");
  await f.settle();
  assert.ok(restored.disposed, restored.live.textContent);
  const { title, description, due } = f.stored(task.id).values;
  assert.deepEqual([title, description, due], ["My title", "同事补充的说明", "2027-01-01"]);
});

test("Closing a dialog in which nothing was typed offers no Undo", async t => {
  const f = await dialogs(t);
  const task = await f.createTask({ title: "Parent", assignees: ["alice"], description: "一\r\n二  \r\n", labels: ["b", "a"], due: "2027-01-01", project: "Site" });
  const Editor = f.taskModalsModule.TaskEditorModal;
  for (const [name, open] of [
    ["new task", () => f.plugin.openNewTask()],
    ["edit", () => new Editor(f.plugin, f.shown(task.id)).open()],
    ["subtask", () => new Editor(f.plugin, null, { parentId: task.id, assignee: "alice", assignees: ["alice"] }).open()],
    ["notice", () => f.view.composeNotice()],
  ]) {
    open();
    await f.settle();
    f.last().close();
    await f.settle();
    assert.ok(!f.undo(), name);
  }
});

test("Undo preserves a subtask title and project name still being typed without accepting either", async t => {
  const f = await dialogs(t);
  f.plugin.openNewTask();
  const editor = f.last(), more = editor.contentEl.querySelector(".orbit-board-more");
  more.open = true;
  fire(more, "toggle");
  editor.contentEl.querySelector(".orbit-board-new-child").querySelector("input").value = "Pending child";
  editor.contentEl.querySelector(".orbit-picker-combo-input").value = "Pending project";
  editor.close();
  await f.settle();
  assert.ok(f.undo());
  f.undo().click();
  await f.settle();
  const restored = f.last(), child = restored.contentEl.querySelector(".orbit-board-new-child");
  assert.equal(child.querySelector("input").value, "Pending child");
  assert.equal(child.querySelector("button").disabled, false);
  assert.equal(restored.contentEl.querySelector(".orbit-picker-combo-input").value, "Pending project");
  assert.equal(restored.children.length, 0);
  assert.equal(restored.rawField("project"), "");
});

test("A new project name brought back by Undo is asked about, not dropped, when the task is created", async t => {
  const f = await dialogs(t);
  f.plugin.openNewTask();
  const input = () => f.last().fields.project.el.querySelector("input");
  f.last().setField("title", "Launch");
  f.last().showMoreFields();
  input().value = "Winter camp";
  f.last().close();
  await f.settle();
  f.undo().click();
  await f.settle();
  const restored = f.last();
  fire(restored.form, "submit");
  await f.settle();
  assert.ok(!restored.disposed);
  assert.equal(input().value, "Winter camp");
  fire(input(), "keydown", { key: "Enter" });
  fire(restored.form, "submit");
  await f.settle();
  assert.deepEqual(f.service.list().map(r => [r.values.title, r.values.project]), [["Launch", "Winter camp"]]);
});

test("Closing a notice while a successful send is pending never offers to send it again", async t => {
  const f = await dialogs(t);
  let sent;
  f.app.plugins.plugins["orbit-notify"].api.postNotice = () => new Promise(resolve => { sent = resolve; });
  f.view.composeNotice();
  const notice = f.last();
  notice.body.value = "One copy";
  const pending = notice.send();
  notice.close();
  await f.settle();
  assert.ok(!f.undo());
  sent();
  await pending;
  await f.settle();
  assert.ok(!f.undo());
});
