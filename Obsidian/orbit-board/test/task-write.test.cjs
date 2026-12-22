"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createGate } = require("../../orbit-testkit/gate.mjs");
const { realServiceFixture } = require("./helpers/real-service.cjs");

async function team(t) {
  const f = await realServiceFixture({ notes: { "Notes/Plan.md": "@alice prepare slides\n" } });
  const gate = createGate(), { mutate } = f.identityApi, busy = Promise.withResolvers();
  t.after(async () => {
    for (const modal of [...f.plugin.modals]) modal.discard?.();
    busy.resolve();
    gate.faults.release?.();
    await f.settle();
    await f.cleanup();
  });
  const create = async (title, values = {}) => (await f.createTask({ title, assignees: ["alice", "bob"], ...values })).id;
  const open = modal => { modal.open(); return modal; };
  const parent = await create("Launch"), other = await create("Poster", { rank: 1024 });
  const task = await create("Slides", { parentId: parent, labels: ["draft"], rank: 1024 }), sibling = await create("Handout", { parentId: parent, rank: 2048 });
  return Object.assign(f, {
    parent, other, task, sibling,
    mention: () => f.plugin.snapshot().tasks.find(record => record.nativeKind === "mention"),
    fire: (node, type) => { if (node.dispatchEvent) node.dispatchEvent(new f.win.Event(type, { bubbles: true, cancelable: true })); else node.emit(type); },
    now: field => { const { assignees, values } = f.stored(task), value = field === "assignees" ? assignees : values[field]; return Array.isArray(value) ? [...value] : value; },
    notes: () => (f.disk ? f.disk.paths().map(name => [name, f.disk.text(name)]) : [...f.memory.texts]).filter(([name]) => name.endsWith(".md")).map(String).sort(),
    details: id => open(new f.taskModalsModule.TaskDetailModal(f.plugin, id)),
    editor: (id, defaults) => open(new f.taskModalsModule.TaskEditorModal(f.plugin, id && f.shown(id), defaults)),
    save: editor => f.fire(editor.form, "submit"),
    said: () => [f.view.statusText, ...[...f.plugin.modals].map(modal => modal.live || modal.banner)].map(node => node?.textContent).concat(f.notices || f.host.Notice.messages).filter(Boolean).join(" | "),
    holdWrites: () => { f.identityApi.mutate = (...args) => gate.perform({ op: "mutate", write: true }, { whole: () => mutate(...args) }); return gate.faults.hold("mutate"); },
    keepStoreBusy: () => { void f.service.enqueue(() => busy.promise); return busy.resolve; },
    async linkTo(id) {
      const { Modal } = f.host, show = Modal.prototype.open, lists = [];
      Modal.prototype.open = function open() { lists.push(this); return show.call(this); };
      try { await f.plugin.linkMention(f.mention()); } finally { Modal.prototype.open = show; }
      return lists[0].options.onApply(id);
    },
  });
}

const of = (f, value) => (typeof value === "function" ? value(f) : value);
const answer = act => Promise.resolve().then(act).then(() => "", error => error.message);

const REPLACES = [
  { name: "a status chosen in the list", field: "status", mine: "done", theirs: "in-review", act: f => f.view.editTask(f.shown(f.task), { status: "done" }, null, "Change status") },
  { name: "a drag to another column", field: "status", mine: "done", theirs: "in-review", act: f => f.view.dropTask(f.shown(f.task), "done", null, false, "todo") },
  { name: "Make top-level task", field: "parentId", mine: "", theirs: f => f.other, act: f => f.view.unnestTask(f.shown(f.task)) },
  { name: "a property in the task's details", field: "project", mine: "Site", theirs: "Shop", act: f => f.details(f.task).saveField("project", "Site", null, f.shown(f.task)) },
  { name: "a tick on a subtask", field: "status", mine: "done", theirs: "in-review", act: f => { const box = f.details(f.parent).subtasks.querySelector("input"); box.checked = true; f.fire(box, "change"); } },
  { name: "the edit dialog", field: "project", mine: "Site", theirs: "Shop", words: /Changed elsewhere: Project/, act: f => { const editor = f.editor(f.task); editor.setField("project", "Site"); f.save(editor); } },
  { name: "a change that another plugin asks for", field: "project", mine: "Site", theirs: "Shop", act: f => f.plugin.api.updateTask(f.task, { project: "Site" }, { actor: "alice", shown: { project: "" } }) },
];
const MERGES = [
  { name: "a person chosen in the list", field: "assignees", mine: ["alice", "bob", "carol"], theirs: ["alice"], both: ["alice", "carol"], act: f => f.view.editAssignees(f.shown(f.task), [], null, { login: "carol", add: true }) },
  {
    name: "people chosen in the task's details", field: "assignees", mine: ["alice", "carol"], theirs: ["bob"], both: ["carol"],
    act: f => { f.identityApi.pickMembers = (_now, pick) => pick(["alice", "carol"]); f.details(f.task).side.querySelector(".orbit-board-person").click(); },
  },
  { name: "a label in the task's details", field: "labels", mine: ["draft", "final"], theirs: ["urgent"], both: ["urgent", "final"], act: f => f.details(f.task).saveField("labels", ["draft", "final"], null, f.shown(f.task)) },
  { name: "a new prerequisite", field: "blockedBy", mine: f => [f.other], theirs: f => [f.sibling], both: f => [f.sibling, f.other], act: f => f.modalsModule.addRelation(f.plugin, "blocks", f.other, f.task) },
];
const RELATES = [
  { name: "a drag onto another task", act: f => f.view.nestTask(f.shown(f.other), f.task) },
  { name: "the order of the subtasks", act: f => f.details(f.parent).pane.rankSubtask([f.task, f.sibling].map(f.shown), [f.sibling, f.task], f.task) },
  { name: "a related task", words: /Neither task can hold this relation/, act: f => f.modalsModule.addRelation(f.plugin, "related", f.task, f.other) },
  { name: "Link to task", act: f => f.linkTo(f.task) },
];
const CREATES = [
  { name: "Convert to task", act: f => { void f.plugin.promote(f.mention()); f.save([...f.plugin.modals].at(-1)); } },
  { name: "New task", act: f => f.save(f.editor(null, { title: "Badge" })) },
  { name: "a task that another plugin asks for", act: f => f.plugin.api.createTask({ title: "Badge" }) },
];

for (const { name, act } of [...REPLACES, ...MERGES, ...RELATES, ...CREATES]) {
  test(`${name} is written for nobody when the account changes while it waits`, async t => {
    const f = await team(t), before = f.notes(), free = f.keepStoreBusy();
    const first = f.view.editTask(f.shown(f.other), { status: "todo" }, null, "Change status"), asked = answer(() => act(f));
    await f.settle();
    await f.as("bob", async () => { free(); await first; await f.settle(); });
    assert.deepEqual(f.notes(), before);
    assert.match(`${await asked} | ${f.said()}`, /account changed|Identity changed/);
  });
}

for (const { name, field, mine, act } of [...REPLACES, ...MERGES]) {
  test(`${name} and what a colleague changes elsewhere in the task meanwhile are both saved`, async t => {
    const f = await team(t), hold = f.holdWrites(), asked = answer(() => act(f));
    await hold.reached;
    await f.change("bob", f.task, { due: "2027-03-03" });
    hold.release();
    assert.equal(await asked, "");
    await f.settle();
    assert.deepEqual([f.now(field), f.now("due")], [of(f, mine), "2027-03-03"], f.said());
  });
}

for (const { name, field, theirs, act, words = /The task changed since it was displayed\. Review it and try again\./ } of REPLACES) {
  test(`${name} never replaces a value that the member has not seen, and says so`, async t => {
    const f = await team(t), hold = f.holdWrites(), asked = answer(() => act(f));
    await hold.reached;
    await f.change("bob", f.task, { [field]: of(f, theirs) });
    hold.release();
    const said = await asked;
    await f.settle();
    assert.equal(f.now(field), of(f, theirs));
    assert.match(`${said} | ${f.said()}`, words);
  });
}

for (const { name, field, theirs, both, act } of MERGES) {
  test(`${name} keeps what a colleague adds to the same list and takes from it meanwhile`, async t => {
    const f = await team(t), hold = f.holdWrites(), asked = answer(() => act(f));
    await hold.reached;
    await f.change("bob", f.task, { [field]: of(f, theirs) });
    hold.release();
    assert.equal(await asked, "");
    await f.settle();
    assert.deepEqual(f.now(field), of(f, both), f.said());
  });
}

for (const { name, act, words = /Stored in a quarantined note: / } of [...REPLACES.map(way => ({ ...way, words: undefined })), ...MERGES, ...RELATES]) {
  test(`${name} leaves the tasks of a note alone that is set aside for repair, and says so`, async t => {
    const f = await team(t), before = f.notes();
    f.service.quarantined = () => [{ path: f.memberNote("alice") }];
    f.plugin.changed("workspace");
    const said = await answer(() => act(f));
    await f.settle();
    assert.deepEqual(f.notes(), before);
    assert.match(`${said} | ${f.said()}`, words);
  });
}

test("a task whose document was archived is not changed by a plugin that still shows it", async t => {
  const f = await team(t), before = f.notes();
  f.identityApi.references = { version: 1, recordState: (_kind, id) => (id === f.task ? { state: "archived", at: "2026-12-20T08:00:00.000Z", actor: "bob" } : null) };
  f.plugin.changed("lifecycle");
  await assert.rejects(f.plugin.api.updateTask(f.task, { status: "done" }, { actor: "alice", shown: { status: "todo" } }), /belongs to an archived or deleted document/);
  assert.deepEqual(f.notes(), before);
});

test("the linked document of an older task can be changed in its details after that document was renamed", async t => {
  const f = await team(t), id = "22222222-2222-4222-8222-222222222222";
  const { DEFAULT_TASK } = f.moduleOf("orbit-board/src/ui.js"), { journal } = f.identity, { get, list } = f.identityApi;
  await journal.mutate("task", id, { ...DEFAULT_TASK, title: "Older", note: "Notes/Old.md" }, { expectedHeads: [] });
  Object.assign(f.identityApi, {
    get: (kind, key) => get(kind, key) || journal.get(kind, key), list: kind => (kind === "task" ? [...list(kind), ...journal.list(kind)] : list(kind)),
    mutate: (...args) => journal.mutate(...args), moves: { version: 1, resolve: name => (name === "Notes/Old.md" ? "Notes/New.md" : name) },
  });
  for (const source of ["journal", "moves"]) f.plugin.changed(source);
  assert.equal(f.shown(id)?.values.note, "Notes/New.md");
  const details = f.details(id);
  details.saveField("note", "Notes/Plan.md", null, f.shown(id));
  await f.settle();
  assert.equal(journal.get("task", id).values.note, "Notes/Plan.md", f.said());
});

test("a change compares only the values it was shown, takes a value that is already there as done, and merges lists", async t => {
  const f = await team(t), { changedSince, patchOf, shownOf } = f.moduleOf("orbit-board/src/task-change.js");
  const task = { assignees: ["alice"], values: { status: "todo", priority: "", labels: ["a", "b"], rank: 4 } };
  const seen = { status: "todo", priority: "none", due: "", labels: ["a", "b"], archived: false, assignees: ["alice"], rank: 4 };
  assert.deepEqual({ ...shownOf(task, ["status", "due", "blockedBy", "archived", "assignees", "rank"]) }, { status: "todo", due: "", blockedBy: [], archived: false, assignees: ["alice"], rank: 4 });
  assert.deepEqual([...changedSince(task, { shown: seen, set: { due: "2027-01-01" } })], []);
  assert.deepEqual([...changedSince(task, { shown: { ...seen, status: "done", due: "2026-01-01" }, set: { due: "2027-01-01" } })], ["status", "due"]);
  assert.deepEqual([...changedSince(task, { shown: { status: "in-progress" }, set: { status: "todo" } })], [], "a colleague already did what the member asks for");
  assert.deepEqual(JSON.parse(JSON.stringify(patchOf(task, { set: { status: "todo", priority: "none", due: "2027-01-01" }, add: { labels: ["b", "c"] }, remove: { labels: ["a"], blockedBy: ["x"] } }))), { due: "2027-01-01", labels: ["b", "c"] });
  assert.deepEqual({ ...patchOf(task, { set: { status: "todo" }, conflicts: { status: [] } }) }, { status: "todo" }, "a resolved conflict is written even when the value stays");
});

test("only task-write.js writes a task, so that every way asks for the same rights and the same values", () => {
  const folder = path.resolve(__dirname, "../src"), writers = /\bmutate\("task"|\.toggleTask\(|\.pinTask\(|workspace\.(?:createTask|updateTask|promote|linkMention)\(/g;
  const handed = { "task-editor.js": ["workspace.promote(", 'mutate("task"'], "mentions-panel.js": ["workspace.linkMention("], "plugin.js": ["workspace.createTask("] };
  for (const name of fs.readdirSync(folder).filter(file => file !== "task-write.js")) {
    assert.deepEqual(fs.readFileSync(path.join(folder, name), "utf8").match(writers) || [], handed[name] || [], `${name} hands its change to task-write.js`);
  }
});
