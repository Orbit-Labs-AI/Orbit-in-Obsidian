"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { realServiceFixture } = require("./helpers/real-service.cjs");

const MENTION = "@alice @bob prepare slides ^orbit-11111111-1111-4111-8111-111111111111\n";

async function editorFixture(t) {
  const f = await realServiceFixture({ notes: { "Notes/Plan.md": MENTION } });
  t.after(() => f.cleanup());
  const fire = (node, type) => { if (node.dispatchEvent) node.dispatchEvent(new f.win.Event(type, { bubbles: true, cancelable: true })); else node.emit(type); };
  const last = () => [...f.plugin.modals].at(-1);
  const mention = () => f.plugin.snapshot().tasks.find(task => task.nativeKind === "mention");
  const type = (input, text) => { input.focus(); input.value = text; fire(input, "input"); };
  const childInput = editor => editor.childrenBox.querySelector(".orbit-board-new-child input");
  const richInput = (editor, field) => { editor.showMoreFields(); return editor.fields[field].el.querySelector("input"); };
  const save = async editor => { fire(editor.form, "submit"); await f.settle(); };
  const undo = async () => { [...f.doc.body.querySelectorAll('[data-action="toast-action"]')].at(-1).click(); await f.settle(); };
  const titled = title => f.service.list().find(task => task.values.title === title);
  return { ...f, last, mention, type, childInput, richInput, save, undo, titled };
}

test("Create task adds the subtask whose title is still in its field, also after another subtask was removed", async t => {
  const f = await editorFixture(t);
  f.plugin.openNewTask();
  const editor = f.last();
  editor.setField("title", "Publish");
  editor.children = [{ title: "Print" }];
  editor.renderChildren();
  f.type(f.childInput(editor), "Proofread");
  editor.childrenBox.querySelector(".orbit-ui-list-remove").click();
  await f.settle();
  assert.deepEqual([...editor.children], []);
  assert.equal(f.childInput(editor).value, "Proofread", "a redraw of the list keeps the title that is being typed");
  await f.save(editor);
  assert.ok(editor.disposed, editor.live.textContent);
  const parent = f.titled("Publish");
  assert.deepEqual(f.service.list().filter(task => task.values.parentId === parent.id).map(task => task.values.title), ["Proofread"]);
});

for (const [name, open] of [
  ["Edit task", async f => { const { id } = await f.createTask({ title: "prepare slides", cycle: "every 2 weeks" }); new f.taskModalsModule.TaskEditorModal(f.plugin, f.shown(id)).open(); }],
  ["Convert to task", async f => { void f.plugin.promote(f.mention()); }],
]) {
  test(`${name} saves the label and the interval that are still being typed`, async t => {
    const f = await editorFixture(t);
    await open(f);
    const editor = f.last();
    editor.setField("title", "Slides");
    editor.showMoreFields();
    editor.setField("cycle", "every 2 weeks");
    f.type(f.richInput(editor, "cycle"), "3");
    f.type(f.richInput(editor, "labels"), "design");
    await f.save(editor);
    assert.ok(editor.disposed, editor.live.textContent);
    const { labels, cycle } = f.titled("Slides").values;
    assert.deepEqual([[...labels], cycle], [["design"], "every 3 weeks"]);
  });
}

test("A new project name that is still being typed keeps the dialog open until the member confirms it", async t => {
  const f = await editorFixture(t);
  f.plugin.openNewTask();
  const editor = f.last();
  editor.setField("title", "Launch");
  f.type(f.childInput(editor), "Proofread");
  const project = f.richInput(editor, "project");
  f.type(project, "Winter launch");
  await f.save(editor);
  assert.ok(!editor.disposed);
  assert.ok(f.doc.activeElement === project, "the field that needs an answer has the focus");
  assert.equal(f.titled("Launch"), undefined);
  assert.deepEqual(editor.children.map(child => child.title), ["Proofread"], "the subtask waits in the list");
  editor.setField("project", "Winter launch");
  await f.save(editor);
  assert.ok(editor.disposed, editor.live.textContent);
  assert.equal(f.titled("Launch").values.project, "Winter launch");
});

test("Undo brings back what was still being typed, and saving then takes it", async t => {
  const f = await editorFixture(t);
  f.plugin.openNewTask();
  const editor = f.last();
  editor.setField("title", "Launch");
  editor.setField("cycle", "every 2 weeks");
  f.type(f.childInput(editor), "Proofread");
  f.type(f.richInput(editor, "labels"), "design");
  f.type(f.richInput(editor, "cycle"), "3");
  editor.close();
  await f.settle();
  await f.undo();
  const restored = f.last();
  assert.ok(restored !== editor);
  assert.deepEqual([f.childInput(restored).value, f.richInput(restored, "labels").value, f.richInput(restored, "cycle").value], ["Proofread", "design", "3"]);
  assert.deepEqual([restored.children.length, [...restored.rawField("labels")], restored.rawField("cycle")], [0, [], "every 2 weeks"], "nothing is accepted before the member saves");
  await f.save(restored);
  assert.ok(restored.disposed, restored.live.textContent);
  const task = f.titled("Launch");
  assert.deepEqual([[...task.values.labels], task.values.cycle], [["design"], "every 3 weeks"]);
  assert.equal(f.titled("Proofread").values.parentId, task.id);
});
