"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { realServiceFixture } = require("./helpers/real-service.cjs");

async function dialogFixture(t, options) {
  const f = await realServiceFixture(options);
  t.after(() => f.cleanup());
  f.openEditor = id => {
    const editor = new f.taskModalsModule.TaskEditorModal(f.plugin, f.shown(id));
    editor.open();
    return editor;
  };
  f.pressSave = async editor => { editor.form.emit("submit"); await f.settle(); };
  f.pressLatest = async editor => { editor.reload.click(); await f.settle(); };
  return f;
}

const message = editor => editor.live.textContent.trim();

async function propertyFixture(t) {
  const f = await dialogFixture(t);
  await f.createTask({ title: "Launch", project: "Orbit" });
  const { id } = await f.createTask({ title: "Write the brief", assignees: ["alice"] });
  const modal = new f.taskModalsModule.TaskDetailModal(f.plugin, id);
  modal.open();
  t.after(() => modal.close());
  const side = modal.side, replace = side.replaceChildren;
  side.replaceChildren = function (...nodes) {
    const active = f.doc.activeElement;
    if (this.contains(active)) { active.blur(); active.emit("blur"); }
    return replace.apply(this, nodes);
  };
  return { f, id, modal };
}

test("Saving a label keeps the start of the next label in the focused field until Enter", async t => {
  const { f, id, modal } = await propertyFixture(t);
  const field = () => modal.side.querySelector(".orbit-picker-token-input");
  const type = text => { const input = field(); input.value += text; input.emit("input"); };
  field().focus();
  type("design");
  field().emit("keydown", { key: "Enter" });
  type("do");
  field().selectionStart = field().selectionEnd = 2;
  await f.settle();
  assert.deepEqual([...f.stored(id).values.labels], ["design"]);
  assert.equal(field().value, "do");
  assert.ok(f.doc.activeElement === field());
  assert.equal(field().selectionStart, 2);
  type("cs");
  field().emit("keydown", { key: "Enter" });
  await f.settle();
  assert.deepEqual([...f.stored(id).values.labels], ["design", "docs"]);
});

test("A colleague's edit confirms neither a half label nor a project prefix that matches a known name", async t => {
  const { f, id, modal } = await propertyFixture(t);
  for (const [selector, text, priority] of [[".orbit-picker-token-input", "des", "high"], [".orbit-picker-combo-input", "Orbit", "low"]]) {
    const input = modal.side.querySelector(selector);
    input.focus();
    input.value = text;
    input.emit("input");
    input.selectionStart = 1;
    input.selectionEnd = 3;
    await f.change("bob", id, { priority });
    await f.settle();
    const current = modal.side.querySelector(selector);
    assert.ok(f.doc.activeElement === current);
    assert.deepEqual([current.value, current.selectionStart, current.selectionEnd], [text, 1, 3]);
    const { values } = f.stored(id);
    assert.deepEqual([values.priority, values.project || "", [...values.labels || []]], [priority, "", []]);
  }
});


test("Edit task saves what was typed when a colleague changed another field meanwhile, and keeps the colleague's change", async t => {
  const f = await dialogFixture(t);
  const { id } = await f.createTask({ title: "Write the brief", assignees: ["alice"] });
  const editor = f.openEditor(id);
  editor.setField("description", "Ten minutes of typing.");
  await f.change("bob", id, { priority: "high", assignees: ["alice", "bob"] });
  assert.match(message(editor), /changed elsewhere/, "the dialog says that the task changed");
  await f.pressSave(editor);
  assert.equal(editor.disposed, true, `the dialog saves and closes, instead of saying: ${message(editor)}`);
  const { values, assignees } = f.stored(id);
  assert.equal(values.description, "Ten minutes of typing.");
  assert.equal(values.priority, "high");
  assert.deepEqual([...assignees], ["alice", "bob"]);
});

test("Reload keeps the full saved assignment when my replacement conflicts with an added member", async t => {
  const f = await dialogFixture(t);
  const { id } = await f.createTask({ title: "Plan", assignees: ["alice"] });
  const editor = f.openEditor(id);
  editor.setField("description", "保留说明");
  f.identityApi.pickMembers = (initial, choose) => choose(["carol"]);
  editor.form.querySelector(".orbit-board-person").click();
  assert.deepEqual(editor.rawField("assignees"), ["carol"]);
  await f.change("bob", id, { assignees: ["alice", "bob"] });
  await f.pressSave(editor);
  assert.match(message(editor), /Changed elsewhere: Assigned to/);
  await f.pressLatest(editor);
  assert.deepEqual(editor.rawField("assignees"), ["alice", "bob"]);
  await f.pressSave(editor);
  assert.ok(editor.disposed, message(editor));
  await f.service.scan();
  assert.deepEqual([...f.stored(id).assignees], ["alice", "bob"]);
  assert.equal(f.stored(id).values.description, "保留说明");
});

for (const { field, name, mine, theirs } of [
  { field: "priority", name: "Priority", mine: "low", theirs: () => ({ priority: "urgent" }) },
  { field: "assignees", name: "Assigned to", mine: ["alice", "carol"], theirs: () => ({ assignees: ["alice", "bob"] }) },
  { field: "links", name: "Related documents", mine: ["Notes/mine.md"], theirs: () => ({ links: ["Notes/theirs.md"] }) },
  { field: "related", name: "Related tasks", mine: other => [other], theirs: other => ({ related: [other] }) },
]) {
  test(`Edit task refuses a conflicting "${name}" by name, then saves only the other input after reload`, async t => {
    const f = await dialogFixture(t, { notes: { "Notes/mine.md": "Mine\n", "Notes/theirs.md": "Theirs\n" } });
    const { id } = await f.createTask({ title: "Write the brief", assignees: ["alice"] });
    const [first, second] = [await f.createTask({ title: "First" }), await f.createTask({ title: "Second" })];
    const editor = f.openEditor(id);
    editor.setField("description", "Ten minutes of typing.");
    editor.setField(field, typeof mine === "function" ? mine(first.id) : mine);
    await f.change("bob", id, theirs(second.id));
    const before = JSON.stringify(f.stored(id).values);
    await f.pressSave(editor);
    assert.ok(message(editor).includes(`Changed elsewhere: ${name}.`), message(editor));
    assert.equal(editor.disposed, false, "the dialog stays open");
    assert.equal(editor.rawField("description"), "Ten minutes of typing.");
    assert.equal(JSON.stringify(f.stored(id).values), before);
    await f.pressLatest(editor);
    assert.equal(editor.rawField("description"), "Ten minutes of typing.");
    assert.deepEqual(editor.rawField(field), theirs(second.id)[field]);
    await f.pressSave(editor);
    assert.ok(editor.disposed, message(editor));
    assert.equal(f.stored(id).values.description, "Ten minutes of typing.");
    assert.deepEqual(f.stored(id).values[field], theirs(second.id)[field]);
  });
}

test("Load the latest values takes over what a colleague changed, keeps every other input, and the task can be saved", async t => {
  const f = await dialogFixture(t, { notes: { "Notes/mine.md": "Mine\n" } });
  const { id } = await f.createTask({ title: "Write the brief", assignees: ["alice"] });
  const other = await f.createTask({ title: "Other" });
  const editor = f.openEditor(id);
  editor.setField("description", "Ten minutes of typing.");
  editor.setField("priority", "low");
  editor.setField("labels", ["docs"]);
  editor.setField("links", ["Notes/mine.md"]);
  editor.setField("related", [other.id]);
  editor.setField("assignees", ["alice", "carol"]);
  await f.change("bob", id, { priority: "urgent", title: "Write the brief today" });
  await f.pressLatest(editor);
  assert.equal(editor.rawField("priority"), "urgent", "the colleague's priority replaces the one chosen here");
  assert.equal(editor.rawField("title"), "Write the brief today");
  assert.equal(editor.rawField("description"), "Ten minutes of typing.");
  assert.equal(message(editor), "");
  await f.pressSave(editor);
  assert.equal(editor.disposed, true, message(editor));
  const { values, assignees } = f.stored(id);
  assert.deepEqual(
    [values.title, values.description, values.priority, [...values.labels], [...values.links], [...values.related], [...assignees]],
    ["Write the brief today", "Ten minutes of typing.", "urgent", ["docs"], ["Notes/mine.md"], [other.id], ["alice", "carol"]],
  );
});
