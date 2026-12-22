"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createGate } = require("../../orbit-testkit/gate.mjs");
const { realServiceFixture } = require("./helpers/real-service.cjs");

async function waiting(t) {
  const f = await realServiceFixture();
  const gate = createGate(), { mutate, access } = f.identityApi;
  f.identityApi.mutate = (...args) => gate.perform({ op: "mutate", write: true }, { whole: () => mutate(...args) });
  t.after(async () => { gate.faults.release?.(); await f.cleanup(); });
  const task = await f.createTask({ title: "Launch", assignees: ["alice", "bob"] });
  return { f, task, access, hold: gate.faults.hold("mutate") };
}

test("a task change that another plugin asks for is saved for nobody when the account changes while it waits", async t => {
  const { f, task, hold } = await waiting(t);
  for (const asked of [{ actor: "alice", shown: { status: "todo" }, expectedHeads: task.heads }, { expectedHeads: task.heads }]) {
    const write = f.plugin.api.updateTask(task.id, { status: "done" }, asked).then(() => "saved", error => error.message);
    await hold.reached;
    await f.as("bob", async () => { hold.release(); assert.match(await write, /account changed/); });
    assert.equal(f.stored(task.id).values.status, "todo");
  }
});

test("a task change that another plugin asks for is refused when a value it showed has changed, before and while it waits", async t => {
  const { f, task, hold } = await waiting(t);
  const change = () => f.plugin.api.updateTask(task.id, { due: "2026-12-01" }, { actor: "alice", shown: { due: "" } });
  const write = change().then(() => "saved", error => error.message);
  await hold.reached;
  await f.change("bob", task.id, { due: "2026-11-25" });
  hold.release();
  assert.match(await write, /changed since it was displayed/);
  assert.throws(change, /changed since it was displayed/);
  assert.equal(f.stored(task.id).values.due, "2026-11-25");
});

test("an edit in the task list that waits behind another one is not saved in the name of the next account", async t => {
  const { f, task, hold } = await waiting(t);
  const first = f.view.editTask(task, { priority: "high" }, null, "Change priority");
  await hold.reached;
  const second = f.view.editTask(task, { due: "2026-12-01" }, null, "Change due date");
  await f.as("bob", async () => { hold.release(); await Promise.allSettled([first, second]); await f.settle(); });
  assert.deepEqual([f.stored(task.id).values.priority, f.stored(task.id).values.due], ["none", ""]);
  assert.match(f.view.statusText.textContent, /account changed/);
});

test("a save that waits for Identity to refresh is given up when the account changes meanwhile", async t => {
  const f = await realServiceFixture();
  t.after(() => f.cleanup());
  let done;
  f.identityApi.currentRefresh = () => new Promise(resolve => { done = resolve; });
  const ask = () => f.plugin.readyProvider(true).then(() => "ready", error => error.message);
  const same = ask();
  done();
  assert.equal(await same, "ready");
  const other = ask();
  await f.as("bob", async () => { done(); assert.match(await other, /account changed/); });
});

test("a task that another plugin asks for is created for nobody when the account changes first", async t => {
  const f = await realServiceFixture();
  t.after(() => f.cleanup());
  let open;
  const ready = new Promise(done => { open = done; });
  let loading = true;
  f.identityApi.access = { can: () => (loading ? { ok: false, enforced: true, reason: "loading" } : { ok: true, owners: [] }), ready: () => ready };
  const before = f.service.list().length, created = f.plugin.api.createTask({ title: "Book the room" }).then(() => "created", error => error.message);
  await f.as("bob", async () => { loading = false; open(); assert.match(await created, /account changed/); });
  assert.equal(f.service.list().length, before);
});

test("a task change with the values its caller showed is saved in every kind of task, also where it is written in two parts", async t => {
  const id = "11111111-1111-4111-8111-111111111111", managed = JSON.stringify({ orbit_kind: "task", orbit_id: id, orbit_author: "alice", orbit_title: "Managed", orbit_status: "todo", orbit_assignees: ["alice"] });
  const f = await realServiceFixture({ notes: {
    "Notes/行内.md": "# 行内\r\n\r\n- [ ] 检查报告 @alice\r\n",
    "Notes/Weekly.md": "- [ ] Send 🔁 every week 📅 2026-12-24 @alice\n",
    ["Notes/Tasks/" + id + ".md"]: "---\n" + managed + "\n---\n\n- [ ] Managed ^orbit-" + id + "\n",
    "Notes/文档任务.md": "---\norbit_kind: document-task\norbit_document_id: 22222222-2222-4222-8222-222222222222\norbit_author: alice\norbit_assignees: [alice]\n---\n# 计划\n",
  } });
  t.after(() => f.cleanup());
  f.app.plugins.plugins["obsidian-tasks-plugin"] = { apiV1: { executeToggleTaskDoneCommand: line => (line.includes("🔁") ? line.replace("[ ]", "[x]") + "\n" + line : line.replace("[ ]", "[x]")) } };
  await f.createTask({ title: "成员任务", assignees: ["alice"] });
  const save = (task, patch, shown) => f.plugin.api.updateTask(task.id, patch, { actor: "alice", shown, expectedHeads: task.heads });
  const page = f.service.list().find(task => task.source.documentTask);
  await save(page, { priority: "high", due: "2026-12-30" }, { priority: "none", due: "" });
  assert.deepEqual([f.stored(page.id).values.priority, f.stored(page.id).values.due], ["high", "2026-12-30"]);
  const tasks = f.service.list();
  assert.equal(tasks.length, 5);
  for (const task of tasks) {
    await save(task, { status: "done" }, { status: task.values.status });
    assert.equal(f.stored(task.id).values.status, "done", task.source.path);
  }
});
