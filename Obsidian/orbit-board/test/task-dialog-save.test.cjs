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

test("Popping task details out of the Board keeps an unfinished project name without saving it", async t => {
  const f = await dialogFixture(t);
  const { id } = await f.createTask({ title: "Plan the release" });
  f.view.openDetail("task", id);
  const panel = f.view.detailEl, field = ".orbit-picker-combo-input";
  const input = panel.querySelector(field);
  input.focus();
  input.value = "Winter launch";
  input.emit("input");
  input.blur();
  input.emit("blur");
  panel.querySelector(".orbit-board-detail-head").querySelector("button").click();
  await f.settle();
  const modal = [...f.plugin.modals].find(m => m.id === id);
  assert.ok(modal);
  t.after(() => modal.close());
  assert.ok(!f.view.activeDetail);
  const project = modal.side.querySelector(field);
  assert.equal(project.value, "Winter launch");
  assert.equal(f.stored(id).values.project || "", "");
  project.emit("keydown", { key: "Enter" });
  await f.settle();
  assert.equal(f.stored(id).values.project, "Winter launch");
});

test("Task details keep a new project name that is still being typed when a colleague's change redraws them, and save it only on Enter", async t => {
  const f = await dialogFixture(t);
  await f.createTask({ title: "Plan the release", project: "Orbit" });
  const { id } = await f.createTask({ title: "Write the brief", assignees: ["alice"] });
  const details = new f.taskModalsModule.TaskDetailModal(f.plugin, id);
  details.open();
  t.after(() => details.close());
  await f.settle();
  const field = () => details.side.querySelector(".orbit-picker-combo-input"), typed = field();
  typed.focus();
  typed.value = "Winter camp";
  typed.emit("input");
  await f.change("bob", id, { priority: "high" });
  await f.settle();
  assert.ok(field() !== typed, "the change draws the properties again");
  assert.equal(field().value, "Winter camp");
  assert.equal(f.stored(id).values.project || "", "");
  field().emit("keydown", { key: "Enter" });
  await f.settle();
  assert.deepEqual([f.stored(id).values.project, f.stored(id).values.priority], ["Winter camp", "high"]);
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

test("Edit task leaves the people and relations a colleague changed alone when I changed none of them", async t => {
  const f = await realServiceFixture();
  t.after(() => f.cleanup());
  const { id: other } = await f.createTask({ title: "Other", assignees: ["alice"] });
  for (const [field, value] of [["assignees", ["alice", "bob"]], ["related", [other]], ["blockedBy", [other]], ["parentId", other]]) {
    const { id } = await f.createTask({ title: "Plan", assignees: ["alice"] });
    const editor = new f.taskModalsModule.TaskEditorModal(f.plugin, f.shown(id));
    editor.open();
    editor.setField("description", "保留说明");
    await f.change("bob", id, { [field]: value });
    editor.form.emit("submit");
    await f.settle();
    assert.ok(editor.disposed, field + ": " + editor.live.textContent);
    await f.service.scan();
    const saved = f.stored(id);
    assert.deepEqual([field === "assignees" ? saved.assignees : saved.values[field]].flat(), [value].flat(), field);
    assert.equal(saved.values.description, "保留说明");
  }
});

for (const timing of ["while editing", "while queued"]) {
  test(`When another conversion wins ${timing}, Mod+Enter keeps the draft open and opening the task offers Undo`, async t => {
    const f = await dialogFixture(t, { notes: { "Notes/Plan.md": "@alice @bob prepare slides ^orbit-11111111-1111-4111-8111-111111111111\n" } });
    const mention = f.plugin.snapshot().tasks.find(r => r.nativeKind === "mention");
    const proto = f.taskModalsModule.TaskEditorModal.prototype, open = proto.open;
    let modEnter;
    t.mock.method(proto, "open", function() {
      this.scope.register = (mods, key, run) => { if (mods.join() === "Mod" && key === "Enter") modEnter = run; };
      open.call(this);
    }, { times: 1 });
    const result = f.taskModalsModule.openConvertTask(f.plugin, mention);
    const editor = [...f.plugin.modals].at(-1);
    editor.setField("title", "My title");
    editor.setField("description", "My instructions");
    const first = () => f.service.promote(mention.id, { title: "Slides" });
    if (timing === "while editing") {
      await f.as("bob", first);
      assert.match(message(editor), /already.*task/);
    } else {
      const create = f.service.createOne.bind(f.service);
      f.service.createOne = (...args) => {
        f.service.createOne = create;
        void first();
        return create(...args);
      };
    }
    await f.pressSave(editor);
    assert.ok(!editor.disposed);
    assert.equal(editor.rawField("title"), "My title");
    assert.equal(editor.rawField("description"), "My instructions");
    assert.match(message(editor), /already.*task/);
    let opened;
    f.plugin.openTask = id => { opened = id; };
    modEnter();
    await f.settle();
    assert.ok(!editor.disposed, "the shortcut never opens a different task");
    assert.equal(opened, undefined);
    assert.equal(editor.rawField("description"), "My instructions");
    editor.openExisting.click();
    await f.settle();
    assert.ok(editor.disposed);
    assert.equal((await result).id, opened);
    assert.equal(f.stored(opened).values.title, "Slides");
    const undo = f.doc.body.querySelector('[data-action="toast-action"]');
    assert.ok(undo);
    undo.click();
    await f.settle();
    const restored = [...f.plugin.modals].at(-1);
    assert.equal(restored.rawField("title"), "My title");
    assert.equal(restored.rawField("description"), "My instructions");
    assert.match(message(restored), /already.*task/);
    assert.equal(f.service.list().filter(r => r.nativeKind === "task").length, 1);
  });
}

test("A refused change restores just the task properties and subtask checkbox that failed", async t => {
  const f = await dialogFixture(t);
  const parent = await f.createTask({ title: "Parent", assignees: ["alice"] });
  const child = await f.createTask({ title: "Child", assignees: ["alice"], parentId: parent.id });
  const modal = new f.taskModalsModule.TaskDetailModal(f.plugin, parent.id);
  modal.open();
  const select = field => modal.side.querySelectorAll("dd").find(n => n.dataset.field === field).querySelector("select");
  const checkbox = () => modal.subtasks.querySelector("input");
  f.app.vault.process = async () => { throw new Error("EACCES"); };
  for (const [field, next] of [["status", "done"], ["priority", "urgent"], ["permission", "owner"]]) {
    const control = select(field);
    control.value = next;
    control.emit("change");
    await f.settle();
    assert.match(modal.banner.textContent, /EACCES/);
    assert.equal(select(field).value, f.stored(parent.id).values[field]);
  }
  const box = checkbox();
  box.checked = true;
  box.emit("change");
  await f.settle();
  modal.update();
  assert.equal(f.stored(child.id).values.status, "todo");
  assert.equal(checkbox().checked, false);
});

test("A refused due date, label or project goes back to the saved value on screen", async t => {
  const f = await dialogFixture(t);
  const task = await f.createTask({ title: "Plan", due: "2027-02-02", labels: ["one"], project: "Site" });
  const modal = new f.taskModalsModule.TaskDetailModal(f.plugin, task.id);
  modal.open();
  f.app.vault.process = async () => { throw new Error("EACCES"); };
  const picker = field => [...modal.side.querySelectorAll("dd").find(n => n.dataset.field === field).children].find(n => "value" in n);
  for (const [field, next] of [["due", "2027-03-03"], ["labels", ["one", "two"]], ["project", "Other"]]) {
    const control = picker(field);
    control.value = next;
    modal.pane.saveField(field, next, null, f.shown(task.id), "", control);
    await f.settle();
    assert.match(modal.banner.textContent, /EACCES/);
    assert.deepEqual([picker(field).value].flat(), [f.stored(task.id).values[field]].flat(), field);
  }
});

test("A late refusal does not replace newer input or move the focus", async t => {
  const f = await dialogFixture(t);
  const task = await f.createTask({ title: "Parent" });
  const modal = new f.taskModalsModule.TaskDetailModal(f.plugin, task.id);
  modal.open();
  let refuse;
  f.app.vault.process = () => new Promise((_, reject) => { refuse = reject; });
  const status = modal.side.querySelectorAll("dd").find(n => n.dataset.field === "status").querySelector("select");
  status.value = "done";
  status.emit("change");
  await f.settle();
  const input = modal.side.querySelector(".orbit-picker-combo-input");
  input.focus();
  input.value = "Still typing";
  status.value = "in-progress";
  refuse(new Error("EACCES"));
  await f.settle();
  assert.equal(status.value, "in-progress");
  assert.ok(f.doc.activeElement === input);
  assert.equal(input.value, "Still typing");
});
