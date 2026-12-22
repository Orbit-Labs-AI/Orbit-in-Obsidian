"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createRandom } = require("../../orbit-testkit/random.mjs");
const { createBoardFixture } = require("./helpers/board-test-env.cjs");
const { realServiceFixture } = require("./helpers/real-service.cjs");

test("A drop between tied tasks changes only the tied run and leaves the other ranks alone", async t => {
  const f = await realServiceFixture();
  t.after(() => f.cleanup());
  for (const [title, rank] of [["Before", 0], ["Left", 100], ["Right", 100], ["After", 150], ["Moved", 200]]) {
    await f.createTask({ title, rank, assignees: ["alice"] });
  }
  f.view.setOpt("sort", "rank", "tasks");
  f.view.setOpt("groupBy", "status", "tasks");
  const visible = () => f.view.visibleTasks(f.plugin.snapshot());
  const [before, left, right, after, moved] = visible();
  await f.view.dropTask(moved, "todo", right.id);
  await f.settle();
  assert.deepEqual(visible().map(r => r.id), [before, left, moved, right, after].map(r => r.id));
  assert.equal(f.stored(before.id).values.rank, 0);
  assert.equal(f.stored(after.id).values.rank, 150);
  assert.equal(new Set(visible().map(r => r.values.rank)).size, 5);
});

test("A move among tied, neighbouring and extreme ranks always lands where it was dropped and reorders nobody else", async t => {
  const f = await createBoardFixture();
  t.after(() => f.cleanup());
  const { rankPlan } = f.moduleOf("orbit-board/src/task-order.js");
  const pool = [0, 1, 1, 1024, 1024, 2048, -1024, 5e-324, 1e15, 1e15 + 0.125, 1.7e308, -1.7e308, 3, 3.0000000000000004, 3.000000000000001];
  const { int } = createRandom(), below = n => int(0, n - 1);
  for (let round = 0; round < 1500; round++) {
    const ranks = Array.from({ length: 1 + below(9) }, () => pool[below(pool.length)]).sort((a, b) => a - b);
    const order = ranks.map((rank, i) => ({ id: `t${i}`, heads: [], values: { rank } })), at = below(ranks.length);
    order.splice(at, 0, ...order.splice(below(ranks.length), 1));
    const written = new Map(rankPlan(order, at).map(item => [item.id, item.value]));
    const after = order.map(task => written.get(task.id) ?? task.values.rank);
    const placed = after.every((rank, i) => Number.isFinite(rank) && (!i || (i === at || i - 1 === at ? after[i - 1] < rank : after[i - 1] <= rank)));
    assert.ok(placed, JSON.stringify({ ranks, at, after }));
  }
});

test("Two editors started on the same snapshot put new tasks first without giving them the same rank", async t => {
  const f = await realServiceFixture();
  t.after(() => f.cleanup());
  const base = await f.createTask({ title: "Earlier", rank: -2000000000000 });
  const make = id => {
    const editor = new f.taskModalsModule.TaskEditorModal(f.plugin);
    editor.id = id;
    editor.open();
    return editor.rawField("rank");
  };
  const first = make("11111111-1111-4111-8111-111111111111");
  const other = make("22222222-2222-4222-8222-222222222222");
  assert.ok(first < base.values.rank && other < base.values.rank);
  assert.notEqual(first, other);
});

test("A subtask reorder stops rather than overwriting a sibling changed after the first write", async t => {
  const f = await createBoardFixture({ actor: "alice" });
  t.after(() => f.cleanup());
  const make = (id, rank, parentId = "parent") => f.makeRecord("task", id, { title: id, status: "todo", owner: "alice", assignee: "alice", rank, parentId });
  f.bumpRevision(s => { s.tasks = [make("parent", 1, ""), make("A", 100), make("B", 100), make("Moved", 200)]; });
  const modal = new f.taskModalsModule.TaskDetailModal(f.plugin, "parent");
  modal.open();
  const rows = modal.subtasks.querySelectorAll(".orbit-ui-list-row"), peer = rows[1].dataset.id;
  assert.equal(rows[2].dataset.id, "Moved");
  let n = 0;
  const write = (id, patch, head) => {
    const cur = f.identityApi.get("task", id);
    const next = { ...cur, heads: [head], values: { ...cur.values, ...patch } };
    f.bumpRevision(s => { s.tasks = s.tasks.map(r => r.id === id ? next : r); });
    return next;
  };
  f.identityApi.mutate = async (kind, id, patch, { expectedHeads }) => {
    assert.equal(kind, "task");
    const cur = f.identityApi.get(kind, id);
    if (cur.heads.join("|") !== expectedHeads.join("|")) throw new Error("stale heads");
    const next = write(id, patch, "write-" + ++n);
    if (n === 1) {
      write(peer, { rank: 9000 }, "other-pane");
    }
    return next;
  };
  rows[2].emit("keydown", { key: "ArrowUp", altKey: true, target: rows[2] });
  for (let i = 0; i < 12; i++) await new Promise(resolve => setImmediate(resolve));
  const peerRank = f.identityApi.get("task", peer).values.rank;
  assert.equal(peerRank, 9000);
  assert.match(modal.banner.textContent, /Only part of the order/);
  modal.close();
});

test("A tied drop names a protected neighbour and writes nothing before every affected task is checked", async t => {
  const f = await createBoardFixture({ actor: "alice" });
  t.after(() => f.cleanup());
  const make = (id, rank, owner) => f.makeRecord("task", id, { title: id, status: "todo", owner, permission: "owner", rank });
  f.bumpRevision(s => { s.tasks = [make("A", 100, "alice"), make("Protected", 100, "bob"), make("Moved", 200, "alice")]; });
  f.view.selectTab("tasks", "");
  f.view.setOpt("sort", "rank", "tasks");
  f.view.setOpt("groupBy", "status", "tasks");
  const order = f.view.visibleTasks(f.plugin.snapshot());
  let writes = 0;
  f.identityApi.mutate = async () => { writes++; };
  await assert.rejects(f.view.dropTask(order[2], "todo", order[1].id), /Protected/);
  assert.equal(writes, 0);
});
