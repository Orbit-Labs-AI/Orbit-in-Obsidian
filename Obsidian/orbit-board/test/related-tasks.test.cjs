"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { fire } = require("./helpers/board-test-env.cjs");
const { realServiceFixture } = require("./helpers/real-service.cjs");

const PLAN = "Notes/计划.md", PLAN_ID = "00000002-0000-4000-8000-000000000002";
const planPage = `---\norbit_kind: document-task\norbit_document_id: ${PLAN_ID}\norbit_author: alice\norbit_assignees: [alice]\n---\n# 计划\n`;

async function twoMembers(t, theirs = {}) {
  const f = await realServiceFixture({ notes: { [PLAN]: planPage } });
  t.after(() => f.cleanup());
  const mine = await f.createTask({ title: "Mine", permission: "owner" }), third = await f.createTask({ title: "Third" });
  const other = await f.as("bob", () => f.service.createTask({ title: "Theirs", assignees: ["bob"], ...theirs }));
  const { addRelation, removeRelation } = f.modalsModule;
  return Object.assign(f, {
    mine: mine.id, third: third.id, theirs: other.id,
    relate: (from, to) => addRelation(f.plugin, "related", from, to),
    unrelate: (from, to) => removeRelation(f.plugin, "related", from, to),
    holds: id => [...(f.stored(id).values.related || [])],
    shows: id => [...f.stored(id).relatedIds].sort(),
    noteOf: login => f.disk.text(f.memberNote(login)),
    async heldTwice() {
      await f.change("bob", other.id, { related: [mine.id] });
      await f.change("alice", mine.id, { related: [other.id] });
      assert.deepEqual([f.holds(mine.id), f.holds(other.id)], [[other.id], [mine.id]]);
    },
  });
}

test("two tasks that are each other's parent both stand on the board, one below the other, and either can be made a top-level task", async t => {
  const f = await twoMembers(t), { updatePersonalTask } = f.moduleOf("orbit-core/collab/personal-tasks.js");
  for (const [login, id, parentId] of [["alice", f.mine, f.theirs], ["bob", f.theirs, f.mine]]) await f.pull(f.memberNote(login), updatePersonalTask(f.noteOf(login), id, { parentId }));
  await f.service.scan();
  await f.settle();
  const drawn = () => f.view.taskGroups(f.plugin.snapshot().tasks, f.plugin.snapshot()).flatMap(group => group.items).filter(item => [f.mine, f.theirs].includes(item.record.id)).map(item => [item.record.id, item.depth, item.children]);
  const [top, below] = [f.mine, f.theirs].sort();
  assert.deepEqual(drawn(), [[top, 0, 1], [below, 1, 0]]);
  await f.view.unnestTask(f.shown(f.mine));
  await f.settle();
  assert.deepEqual([f.stored(f.mine).values.parentId, drawn()], ["", [[f.mine, 0, 1], [f.theirs, 1, 0]]]);
});

test("relating a task to a third one keeps the relation that a colleague wrote on their own task", async t => {
  const f = await twoMembers(t);
  await f.as("bob", () => f.relate(f.theirs, f.mine));
  const note = f.noteOf("bob");
  assert.deepEqual(f.shows(f.mine), [f.theirs]);
  await f.relate(f.mine, f.third);
  assert.ok(f.noteOf("bob") === note, "bob's note is not touched");
  assert.deepEqual(f.shows(f.mine), [f.theirs, f.third].sort());
});

for (const [way, relate] of [
  ["Add related tasks", f => f.relate(f.mine, f.theirs)],
  ["the edit dialog", async f => {
    const editor = new f.taskModalsModule.TaskEditorModal(f.plugin, f.shown(f.mine));
    editor.open();
    editor.setField("related", [f.theirs]);
    fire(editor.form, "submit");
    await f.settle();
    assert.ok(editor.disposed, editor.live.textContent);
  }],
  ["a new task", async f => { f.mine = (await f.createTask({ title: "New", related: [f.theirs] })).id; }],
]) test(`a relation made with ${way} is written into the note of that task alone, and both tasks show it`, async t => {
  const f = await twoMembers(t), note = f.noteOf("bob");
  await relate(f);
  assert.ok(f.noteOf("bob") === note, "the colleague's note stays byte for byte");
  assert.deepEqual([f.holds(f.mine), f.shows(f.mine), f.shows(f.theirs)], [[f.theirs], [f.theirs], [f.mine]]);
});

test("a relation that the other task holds already is not stored a second time", async t => {
  const f = await twoMembers(t);
  await f.as("bob", () => f.relate(f.theirs, f.mine));
  const before = f.noteOf("alice") + f.noteOf("bob");
  await f.relate(f.mine, f.theirs);
  assert.ok(f.noteOf("alice") + f.noteOf("bob") === before, "neither note is written");
});

test("a page that is a task shows a relation that another task holds, and is not written when the relation is made again from there", async t => {
  const f = await twoMembers(t);
  await f.relate(f.mine, PLAN_ID);
  assert.deepEqual([f.shows(f.mine), f.shows(PLAN_ID)], [[PLAN_ID], [f.mine]]);
  await f.relate(PLAN_ID, f.mine);
  assert.deepEqual([f.holds(PLAN_ID), f.disk.text(PLAN) === planPage], [[], true]);
});

async function removeInEditor(f) {
  const editor = new f.taskModalsModule.TaskEditorModal(f.plugin, f.shown(f.mine));
  editor.open();
  editor.setField("related", []);
  fire(editor.form, "submit");
  await f.settle();
  assert.ok(editor.disposed, editor.live.textContent);
}

test("the edit dialog reports a second copy it cannot remove while the other task note has unsaved text", async t => {
  const f = await twoMembers(t);
  await f.heldTwice();
  const note = f.noteOf("bob"), file = f.app.vault.getAbstractFileByPath(f.memberNote("bob")), said = [];
  const leaves = f.app.workspace.getLeavesOfType;
  f.app.workspace.getLeavesOfType = type => type === "markdown" ? [{ view: { file, getViewData: () => note + "未保存的文字\n" } }] : leaves(type);
  f.view.showStatus = text => said.push(text);
  await removeInEditor(f);
  assert.ok(f.noteOf("bob") === note, "the open note is not rewritten");
  assert.deepEqual([f.holds(f.mine), f.holds(f.theirs), f.shows(f.mine)], [[], [f.mine], [f.theirs]]);
  assert.match([...said, ...f.notices].join(" "), /unsaved or newer text/);
  f.app.workspace.getLeavesOfType = leaves;
  await f.unrelate(f.mine, f.theirs);
  assert.deepEqual(f.shows(f.mine), []);
});

for (const [way, remove] of [
  ["the task's details", f => f.unrelate(f.mine, f.theirs)],
  ["the edit dialog", removeInEditor],
]) {
  test(`a relation that an earlier build stored on both tasks goes from both when it is removed in ${way}`, async t => {
    const f = await twoMembers(t);
    await f.heldTwice();
    await remove(f);
    assert.deepEqual([f.holds(f.mine), f.holds(f.theirs), f.shows(f.mine)], [[], [], []]);
  });

  test(`a relation removed in ${way} that a protected task holds too leaves my task, and Board says where it is still stored`, async t => {
    const f = await twoMembers(t, { permission: "owner" });
    await f.heldTwice();
    const note = f.noteOf("bob"), said = [];
    f.view.showStatus = text => said.push(text);
    await remove(f).catch(error => said.push(error.message));
    assert.deepEqual([f.holds(f.mine), f.shows(f.mine), f.noteOf("bob") === note], [[], [f.theirs], true]);
    assert.deepEqual([...said, ...f.notices], ["Stored on “Theirs” and cannot be removed: You do not have permission to edit this item."]);
  });
}

test("a relation removed in the edit dialog of a page that is a task is reported too when a protected task holds it", async t => {
  const f = await twoMembers(t, { permission: "owner" });
  f.mine = PLAN_ID;
  await f.change("bob", f.theirs, { related: [PLAN_ID] });
  await f.change("alice", PLAN_ID, { related: [f.theirs] });
  const said = [];
  f.view.showStatus = text => said.push(text);
  await removeInEditor(f);
  assert.deepEqual([f.holds(PLAN_ID), f.shows(PLAN_ID), f.holds(f.theirs)], [[], [f.theirs], [PLAN_ID]]);
  assert.deepEqual([...said, ...f.notices], ["Stored on “Theirs” and cannot be removed: You do not have permission to edit this item."]);
});
