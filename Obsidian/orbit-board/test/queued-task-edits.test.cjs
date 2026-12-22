"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createGate } = require("../../orbit-testkit/gate.mjs");
const { realServiceFixture } = require("./helpers/real-service.cjs");

async function queueFixture(t) {
  const f = await realServiceFixture();
  const gate = createGate(), mutate = f.identityApi.mutate;
  f.identityApi.mutate = (...args) => gate.perform({ op: "mutate", write: true }, { whole: () => mutate(...args) });
  const hold = gate.faults.hold("mutate");
  t.after(async () => { hold.release(); await f.cleanup(); });
  const create = async (title, values = {}) => (await f.createTask({ title, assignees: ["alice"], ...values })).id;
  const finish = async () => { hold.release(); await f.settle(); await f.view.editQueue; await f.settle(); };
  return { f, gate, hold, create, finish };
}

async function cardFixture(t) {
  const fixture = await queueFixture(t);
  const { f, create } = fixture;
  const id = await create("Launch");
  f.view.setLayout("board");
  const lane = status => f.view.board.querySelectorAll(".orbit-board-lane").find(el => el.dataset.group === status);
  const card = () => f.view.board.querySelectorAll(".orbit-board-card").find(el => el.dataset.taskId === id);
  const drag = status => {
    const data = new Map(), dataTransfer = { setData: (k, v) => data.set(k, v), getData: k => data.get(k) };
    card().emit("dragstart", { dataTransfer });
    lane(status).emit("drop", { dataTransfer, clientX: 900, clientY: 900 });
    f.plugin.notifySoon.flush();
  };
  return { ...fixture, id, drag, inLane: status => lane(status).contains(card()) };
}

for (const target of ["in-review", "todo"]) {
  test(`A second drag to ${target} follows the first move's own revision, even back to the starting lane`, async t => {
    const { f, id, hold, drag, inLane, finish } = await cardFixture(t);
    drag("in-progress");
    await hold.reached;
    assert.ok(inLane("in-progress"));
    drag(target);
    await finish();
    assert.equal(f.stored(id).values.status, target);
    assert.ok(inLane(target));
    assert.doesNotMatch(f.view.statusText.textContent, /changed since/);
  });
}

test("A drag based on a refused preview cannot move the task", async t => {
  const { f, gate, id, hold, drag, finish } = await cardFixture(t);
  gate.faults.fail("mutate");
  drag("in-progress");
  await hold.reached;
  drag("in-review");
  await finish();
  assert.equal(f.stored(id).values.status, "todo");
  assert.equal(gate.log.length, 1);
  assert.match(f.view.statusText.textContent, /Move task/);
});

test("A colleague's revision after the first drag still blocks a queued second move", async t => {
  const { f, gate, id, hold, drag, finish } = await cardFixture(t);
  gate.faults.after("mutate", {}, () => f.change("bob", id, { status: "done" }));
  drag("in-progress");
  await hold.reached;
  drag("in-review");
  await finish();
  assert.equal(f.stored(id).values.status, "done");
  assert.equal(gate.log.length, 1);
  assert.match(f.view.statusText.textContent, /changed since/);
});

test("Two Alt+Down presses advance two places before the first rank write finishes", async t => {
  const { f, hold, create, finish } = await queueFixture(t);
  const ids = [];
  for (const title of ["First", "Second", "Third"]) ids.push(await create(title, { rank: 1024 * (ids.length + 1) }));
  f.view.setLayout("list");
  f.view.setSort("tasks", "rank");
  const rows = () => f.view.board.querySelectorAll(".orbit-board-task-row");
  const down = () => rows().find(el => el.dataset.taskId === ids[0]).emit("keydown", { key: "ArrowDown", altKey: true });
  down();
  await hold.reached;
  await f.settle();
  down();
  await finish();
  assert.deepEqual([...ids].sort((a, b) => f.stored(a).values.rank - f.stored(b).values.rank), [ids[1], ids[2], ids[0]]);
  assert.deepEqual(rows().map(el => el.dataset.taskId), [ids[1], ids[2], ids[0]]);
});

test("Quick label edits apply only each token change, keeping a colleague's addition and removal", async t => {
  const { f, gate, create, hold, finish } = await queueFixture(t);
  const id = await create("Launch", { labels: ["old"] });
  const modal = new f.taskModalsModule.TaskDetailModal(f.plugin, id);
  modal.open();
  t.after(() => modal.close());
  gate.faults.after("mutate", {}, () => f.change("bob", id, { labels: ["alpha", "colleague"] }));
  const input = modal.side.querySelector(".orbit-picker-token-input");
  const enter = text => { input.value = text; input.emit("input"); input.emit("keydown", { key: "Enter" }); };
  enter("alpha");
  await hold.reached;
  enter("beta");
  input.emit("keydown", { key: "Backspace" });
  enter("gamma");
  await finish();
  await modal.pane.saveQueue;
  assert.deepEqual([...f.stored(id).values.labels], ["alpha", "colleague", "gamma"]);
  assert.doesNotMatch(modal.banner.textContent, /changed since/);
});

for (const [field, selector] of [["labels", ".orbit-picker-token-input"], ["project", ".orbit-picker-combo-input"]]) {
  test(`A refused change to ${field} can be entered again after the control rolls back`, async t => {
    const { f, gate, create, hold, finish } = await queueFixture(t);
    const id = await create("Launch");
    gate.faults.fail("mutate");
    const modal = new f.taskModalsModule.TaskDetailModal(f.plugin, id);
    modal.open();
    t.after(() => modal.close());
    const enter = () => {
      const input = modal.side.querySelector(selector);
      input.value = "Design";
      input.emit("input");
      input.emit("keydown", { key: "Enter" });
    };
    enter();
    await hold.reached;
    await finish();
    const selected = () => modal.side.querySelector(selector).parentNode.value;
    assert.deepEqual(selected(), field === "labels" ? [] : "");
    enter();
    await f.settle();
    await modal.pane.saveQueue;
    assert.deepEqual(f.stored(id).values[field], field === "labels" ? ["Design"] : "Design");
  });
}

test("Two refused label changes leave only the last saved labels, not the first failed attempt", async t => {
  const { f, gate, create, hold, finish } = await queueFixture(t);
  const id = await create("Launch", { labels: ["saved"] });
  gate.faults.fail("mutate", { times: 2 });
  const modal = new f.taskModalsModule.TaskDetailModal(f.plugin, id);
  modal.open();
  t.after(() => modal.close());
  const input = modal.side.querySelector(".orbit-picker-token-input");
  const enter = text => { input.value = text; input.emit("input"); input.emit("keydown", { key: "Enter" }); };
  enter("a");
  await hold.reached;
  enter("b");
  await finish();
  await modal.pane.saveQueue;
  await f.settle();
  assert.deepEqual(input.parentNode.value, ["saved"]);
  assert.deepEqual([...f.stored(id).values.labels], ["saved"]);
});

test("Two prerequisite removals do not restore one another or discard a newly added prerequisite", async t => {
  const { f, gate, create, hold, finish } = await queueFixture(t);
  const a = await create("A"), b = await create("B"), c = await create("C");
  const id = await create("Launch", { blockedBy: [a, b] });
  const modal = new f.taskModalsModule.TaskDetailModal(f.plugin, id);
  modal.open();
  t.after(() => modal.close());
  gate.faults.after("mutate", {}, () => f.change("bob", id, { blockedBy: [b, c] }));
  const remove = modal.pane.prerequisites.querySelectorAll(".orbit-ui-list-remove");
  remove[0].click();
  await hold.reached;
  remove[1].click();
  await finish();
  await modal.pane.saveQueue;
  assert.deepEqual([...f.stored(id).values.blockedBy], [c]);
});
