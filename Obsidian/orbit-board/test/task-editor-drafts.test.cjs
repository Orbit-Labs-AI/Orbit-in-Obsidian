"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { fire } = require("./helpers/board-test-env.cjs");
const { realServiceFixture } = require("./helpers/real-service.cjs");

const MENTION = "@alice @bob prepare slides ^orbit-11111111-1111-4111-8111-111111111111\n";

async function editorFixture(t) {
  const f = await realServiceFixture({ notes: { "Notes/Plan.md": MENTION } });
  t.after(async () => {
    for (const modal of [...f.plugin.modals]) modal.discard?.();
    await f.settle();
    await f.cleanup();
  });
  const last = () => [...f.plugin.modals].at(-1);
  const mention = () => f.plugin.snapshot().tasks.find(task => task.nativeKind === "mention");
  const type = (input, text) => { input.focus(); input.value = text; fire(input, "input"); };
  const childInput = editor => editor.childrenBox.querySelector(".orbit-board-new-child input");
  const richInput = (editor, field) => { editor.showMoreFields(); return editor.fields[field].el.querySelector("input"); };
  const save = async editor => { fire(editor.form, "submit"); await f.settle(); };
  const offers = () => [...f.doc.body.querySelectorAll('[data-action="toast-action"]')].filter(node => !node.closest(".is-leaving"));
  const undo = async (offer = offers().at(-1)) => { offer.click(); await f.settle(); };
  const titled = title => f.service.list().find(task => task.values.title === title);
  return { ...f, last, mention, type, childInput, richInput, save, offers, undo, titled };
}

test("a mention that two members converted leads each of them to the task of their own", async t => {
  const f = await editorFixture(t), { taskRelations } = f.moduleOf("orbit-board/src/task-parts.js"), id = f.mention().id;
  const tasks = ["alice", "bob"].map(createdBy => ({ id: `by-${createdBy}`, nativeKind: "task", source: { managed: true }, values: { sourceId: id, createdBy } }));
  const shown = actor => taskRelations({ actor, tasks }).converted.get(id).id;
  assert.deepEqual(["alice", "bob", "carol"].map(shown), ["by-alice", "by-bob", "by-alice"]);
});

async function conversionFixture(t) {
  const f = await editorFixture(t), read = new Set(), { id } = f.mention(), key = `task:${id}`;
  const counts = { actor: "alice", todo: {}, activity: { mentions: 1 }, keys: { mentions: [key] }, rows: { mentions: { [key]: ["row-1"] } } };
  f.app.plugins.plugins["orbit-notify"] = { api: { version: 1, sections: () => counts, markRead: async ids => { for (const row of ids) read.add(row); return { updated: ids.length }; } } };
  f.view.selectTab("mentions", "@me");
  await f.settle();
  const convert = async () => {
    const row = [...f.view.board.querySelectorAll(".orbit-board-mention")].find(node => node.dataset.focusKey === `${id}-row`);
    [...row.querySelectorAll("button")].find(node => node.dataset.action === "convert-to-task").click();
    await f.settle();
    return f.last();
  };
  const close = async editor => { editor.close(); await f.settle(); };
  const dialogs = () => [...f.plugin.modals].filter(modal => modal.candidate);
  return { ...f, id, read: () => [...read], convert, close, dialogs, converted: () => f.service.list().filter(task => task.values.sourceId === id) };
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

for (const [name, field, typed, before, after] of [["label", "labels", "design", [], ["design"]], ["interval", "cycle", "3", "every 2 weeks", "every 3 weeks"]]) {
  test(`Undo brings back the subtask and the ${name} that were still being typed, and saving then takes them`, async t => {
    const f = await editorFixture(t);
    f.plugin.openNewTask();
    const editor = f.last();
    editor.setField("title", "Launch");
    editor.setField("cycle", "every 2 weeks");
    f.type(f.childInput(editor), "Proofread");
    f.type(f.richInput(editor, field), typed);
    editor.close();
    await f.settle();
    await f.undo();
    const restored = f.last();
    assert.ok(restored !== editor);
    assert.deepEqual([f.childInput(restored).value, f.richInput(restored, field).value], ["Proofread", typed]);
    assert.deepEqual([restored.children.length, restored.rawField(field)], [0, before], "nothing is accepted before the member saves");
    await f.save(restored);
    assert.ok(restored.disposed, restored.live.textContent);
    const task = f.titled("Launch");
    assert.deepEqual(task.values[field], after);
    assert.equal(f.titled("Proofread").values.parentId, task.id);
  });
}

test("Undo puts the text into the Convert to task dialog that is open again, and saving it converts the mention once", async t => {
  const f = await conversionFixture(t);
  const first = await f.convert();
  first.setField("description", "Ten minutes of typing");
  await f.close(first);
  const second = await f.convert();
  await f.undo();
  assert.equal(f.dialogs().length, 1);
  assert.equal(second.rawField("description"), "Ten minutes of typing");
  assert.equal(f.offers().length, 0, "the text is back, so nothing is left to undo");
  await f.save(second);
  assert.equal(f.converted().length, 1);
  assert.match(f.converted()[0].values.description, /Ten minutes of typing/);
  assert.deepEqual(f.read(), ["row-1"]);
});

for (const [name, busy] of [["holds other text", editor => editor.setField("description", "A second thought")], ["is being saved", editor => { editor.saving = true; }]]) {
  test(`Undo leaves a Convert to task dialog alone that ${name}, says why and stays until the first text can come back`, async t => {
    const f = await conversionFixture(t);
    const first = await f.convert();
    first.setField("description", "Ten minutes of typing");
    await f.close(first);
    const second = await f.convert();
    busy(second);
    const shown = second.rawField("description");
    await f.undo();
    assert.equal(second.rawField("description"), shown);
    assert.match(f.view.statusText.textContent, /open in another dialog|另一个窗口/);
    assert.equal(f.offers().length, 1);
    second.saving = false;
    second.discard();
    await f.settle();
    await f.undo();
    assert.equal(f.last().rawField("description"), "Ten minutes of typing");
  });
}

test("A mention is marked read when it became a task, however often its dialog was closed on the way", async t => {
  const f = await conversionFixture(t);
  await f.close(await f.convert());
  assert.deepEqual(f.read(), []);
  let editor = await f.convert();
  for (const text of ["One", "Two"]) {
    editor.setField("description", text);
    await f.close(editor);
    await f.undo();
    editor = f.last();
    assert.equal(editor.rawField("description"), text);
  }
  assert.deepEqual(f.read(), []);
  await f.save(editor);
  assert.equal(f.converted().length, 1);
  assert.deepEqual(f.read(), ["row-1"]);
});

test("Closing Convert to task while it is being saved still marks the mention read and names the new task", async t => {
  const f = await conversionFixture(t);
  const editor = await f.convert(), { promote } = f.service;
  let release;
  const held = new Promise(resolve => { release = resolve; });
  f.service.promote = async (...args) => { await held; return promote.apply(f.service, args); };
  void f.save(editor);
  await f.settle();
  await f.close(editor);
  await f.convert();
  assert.equal(f.dialogs().length, 0, "the conversion that is being saved is not started twice");
  release();
  await f.settle();
  assert.equal(f.converted().length, 1);
  assert.deepEqual(f.read(), ["row-1"]);
  assert.equal(f.offers().length, 0);
  assert.match(f.view.statusText.textContent, /slides/);
});

test("Undo pressed while Identity names no account keeps the text until it does", async t => {
  const f = await conversionFixture(t);
  const editor = await f.convert();
  editor.setField("description", "Ten minutes of typing");
  await f.close(editor);
  await f.as("", () => f.undo());
  assert.equal(f.dialogs().length, 0);
  assert.ok(f.plugin.hasUnsavedWork(), "an update does not unload the Board while the text waits");
  await f.undo();
  assert.equal(f.last().rawField("description"), "Ten minutes of typing");
  assert.ok(!f.plugin.hasUnsavedWork());
});
