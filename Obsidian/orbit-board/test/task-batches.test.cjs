"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { fire } = require("./helpers/board-test-env.cjs");
const { realServiceFixture } = require("./helpers/real-service.cjs");

const turns = async (f, isDone) => { for (let turn = 0; turn < 40 && !isDone(); turn++) await f.settle(); };

async function board(t) {
  const f = await realServiceFixture(), { mutate } = f.identityApi, writers = [];
  t.after(async () => { for (const modal of [...f.plugin.modals]) modal.close(); await f.settle(); await f.cleanup(); });
  return {
    f, writers,
    create: async (title, values = {}) => (await f.createTask({ title, assignees: ["alice"], ...values })).id,
    pausedAfter(count) {
      const reached = Promise.withResolvers(), going = Promise.withResolvers();
      f.identityApi.mutate = async (...args) => {
        writers.push(f.identityApi.getActor());
        const saved = await mutate(...args);
        if (writers.length === count) { reached.resolve(); await going.promise; }
        return saved;
      };
      return { reached: reached.promise, go: going.resolve };
    },
    async choose(details, section, focus, ids) {
      const { Modal } = f.host, show = Modal.prototype.open, lists = [];
      Modal.prototype.open = function open() { lists.push(this); return show.call(this); };
      try { [...details[section].querySelectorAll("button")].find(node => node.dataset.focusKey === focus).click(); } finally { Modal.prototype.open = show; }
      lists[0].options.onApply(ids);
    },
  };
}

for (const [name, section, focus, linked] of [
  ["Add existing tasks", "subtasks", "subtasks-adopt", (f, parent, id) => f.stored(id).values.parentId === parent],
  ["Add related tasks", "relatedSection", "related-add", (f, parent, id) => (f.stored(parent).values.related || []).includes(id)],
]) {
  test(`${name} stops when the account changes between two of the chosen tasks, writes none in the next account's name and names the rest`, async t => {
    const { f, writers, create, pausedAfter, choose } = await board(t);
    const parent = await create("Launch"), chosen = [await create("One"), await create("Two"), await create("Three")];
    const details = new f.taskModalsModule.TaskDetailModal(f.plugin, parent);
    details.open();
    const pause = pausedAfter(1);
    await choose(details, section, focus, chosen);
    await pause.reached;
    await f.as("bob", async () => { pause.go(); await turns(f, () => details.pane.error); });
    assert.deepEqual(writers, ["alice"]);
    assert.deepEqual(chosen.map(id => linked(f, parent, id)), [true, false, false]);
    assert.match(details.pane.error, /The account changed, so these tasks were left as they are: Two, Three/);
  });
}

test("Add existing tasks goes on after a task that cannot be a subtask, and names it beside those that the change of account left out", async t => {
  const { f, create, pausedAfter, choose } = await board(t);
  const parent = await create("Launch"), above = await create("Above"), chosen = [above, await create("One"), await create("Two")];
  await f.change("alice", parent, { parentId: above });
  const details = new f.taskModalsModule.TaskDetailModal(f.plugin, parent);
  details.open();
  const pause = pausedAfter(1);
  await choose(details, "subtasks", "subtasks-adopt", chosen);
  await pause.reached;
  await f.as("bob", async () => { pause.go(); await turns(f, () => details.pane.error); });
  assert.deepEqual(chosen.map(id => f.stored(id).values.parentId === parent), [false, true, false]);
  assert.match(details.pane.error, /could not become subtasks: Above: .+ The account changed, so these tasks were left as they are: Two/);
});

test("a relation that only the next account may remove is not removed in its name when it signs in while the edit dialog saves", async t => {
  const { f, writers, create, pausedAfter } = await board(t), others = [];
  for (const title of ["One", "Two"]) await f.as("bob", async () => { others.push(await create(title, { assignees: ["bob"], permission: "owner" })); });
  const task = await create("Launch", { related: others });
  for (const id of others) await f.change("bob", id, { related: [task] });
  const editor = new f.taskModalsModule.TaskEditorModal(f.plugin, f.shown(task));
  editor.open();
  editor.related = [];
  editor.touch("related");
  const pause = pausedAfter(1);
  fire(editor.form, "submit");
  await pause.reached;
  await f.as("bob", async () => { pause.go(); await turns(f, () => editor.disposed); });
  assert.deepEqual([task, ...others].map(id => (f.stored(id).values.related || []).length), [0, 1, 1]);
  assert.deepEqual(writers, ["alice"]);
  assert.match([...f.notices, f.view.statusText.textContent].join(), /The account changed, so these tasks were left as they are: One, Two/);
});
