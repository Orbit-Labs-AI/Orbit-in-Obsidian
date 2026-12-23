import { test } from "node:test";
import assert from "node:assert/strict";
import { TASK_PAGE, periodPage, taskId, taskPages } from "./helpers/task-pages.mjs";

const AT = "2026-12-01T00:00:00Z", MINUTE = 60000;

async function observed(t, files = {}) {
  const f = await taskPages(t, { now: "2026-12-23T00:00:00Z", pages: { [TASK_PAGE]: [1, 2].map(id => ({ id, at: AT })) }, files }), published = [], { service } = f;
  const { TaskObservation } = f.source("orbit-collab-core/task-observation.js"), { updatePersonalTask } = f.source("orbit-core/collab/personal-tasks.js");
  Object.assign(service, {
    journal: { errors: () => [] }, scopeLoad: 1, scopeError: "", stateKey: "indexed", assertWrite() {}, ensureStore: async () => {},
    movedToArchive: () => false, placesKey: () => "", follow: path => path, publish: change => published.push(change ?? {}),
    quiet: async () => { while (observation.underWay) await observation.underWay.catch(() => {}); },
  });
  const observation = new TaskObservation(service);
  const look = async () => { await service.scan(); await observation.schedulePersist(); };
  const change = async (id, values) => { f.disk.outside.write(TASK_PAGE, updatePersonalTask(f.disk.text(TASK_PAGE), taskId(id), values)); await look(); };
  const recorded = async () => (await observation.history(undefined, 50)).filter(record => record.action === "source-observation").map(({ before, after }) => [before[0]?.values?.title, after[0]?.values?.title]);
  await look();
  return { ...f, observation, published, look, change, recorded };
}

test("a change is recorded after a minute without another one, and at the latest ten minutes after the first", async t => {
  const f = await observed(t);
  await f.change(1, { title: "Once" });
  assert.equal(f.observation.isBehind, true);
  await f.clock.advance(MINUTE - 1000);
  assert.deepEqual(await f.recorded(), []);
  await f.clock.advance(1000);
  assert.deepEqual(await f.recorded(), [["Task 1", "Once"]]);
  for (let step = 1; step <= 12; step++) { await f.change(2, { title: `Typing ${step}` }); await f.clock.advance(50000); }
  assert.deepEqual(await f.recorded(), [["Task 2", "Typing 12"], ["Task 1", "Once"]]);
  assert.equal(f.observation.isBehind, false);
});

test("a history file that cannot be written is told to the member and tried again until it is there, once", async t => {
  const f = await observed(t);
  await f.change(1, { title: "Changed" });
  f.disk.faults.fail("writes", { path: /history\/.*\.tmp$/, times: 1, code: "EBUSY" });
  await f.clock.advance(MINUTE);
  f.disk.faults.assertUsed();
  assert.match(f.observation.persistenceIssue, /EBUSY/);
  assert.deepEqual([f.published.length, f.told.warnings], [1, ["workspace.persist-failed"]]);
  await f.clock.advance(MINUTE / 2);
  assert.equal(f.observation.persistenceIssue, "");
  await f.clock.advance(MINUTE);
  assert.deepEqual(await f.recorded(), [["Task 1", "Changed"]]);
});

test("what still waits when Obsidian quits is written then, and the next start has nothing to add", async t => {
  const f = await observed(t);
  await f.change(1, { title: "Just before the end" });
  f.service.disposed = true;
  f.observation.dispose();
  await f.clock.advance(1);
  assert.equal(f.disk.paths("Collaboration/log/history").length, 1, "written at the end, not at the next start");
  const next = await observed(t, f.disk.tree(""));
  await next.clock.advance(2 * MINUTE);
  assert.deepEqual(await next.recorded(), [["Task 1", "Just before the end"]]);
});

test("a change that Orbit made is told by its own record only; so is one that explain() names", async t => {
  const f = await observed(t);
  await f.observation.audit({ action: "task-update-completed", actor: "alice", taskId: taskId(1) });
  f.observation.explain([taskId(2)]);
  await f.change(1, { title: "By Orbit" });
  await f.change(2, { title: "Moved" });
  await f.clock.advance(MINUTE);
  assert.deepEqual(await f.recorded(), []);
  await f.change(1, { title: "By hand" });
  await f.clock.advance(MINUTE);
  assert.deepEqual(await f.recorded(), [["By Orbit", "By hand"]]);
});

test("a question for no records or for more than 500 is refused as an invalid argument", async t => {
  const f = await observed(t);
  for (const limit of [0, 501, 2.5, "10"]) await assert.rejects(f.observation.history(undefined, limit), { code: "INVALID_ARGUMENT", message: /1–500/ });
});

test("a request to write what waits first lets a look that is under way finish", async t => {
  const f = await observed(t);
  f.disk.outside.write(TASK_PAGE, f.disk.text(TASK_PAGE).replaceAll("Task 1", "Renamed"));
  await f.service.scan();
  f.observation.forgetBaseline();
  void f.observation.schedulePersist();
  await f.observation.flushHistory();
  assert.deepEqual(await f.recorded(), [["Task 1", "Renamed"]]);
});

test("a task that another device moved into a period page is no change of the task", async t => {
  const f = await observed(t), { insertBlocks, removeBlocks } = f.source("orbit-core/collab/personal-tasks.js"), page = f.disk.text(TASK_PAGE), taken = removeBlocks(page, [taskId(1)]);
  f.disk.outside.write(TASK_PAGE, taken.raw);
  await f.vault.create(periodPage("2026 Q4"), insertBlocks(removeBlocks(page, [1, 2].map(taskId)).raw, taken.blocks));
  await f.look();
  assert.equal(f.service.records.get(taskId(1)).source.path, periodPage("2026 Q4"));
  await f.clock.advance(MINUTE);
  assert.deepEqual([await f.recorded(), f.observation.isBehind], [[], false]);
});

test("tasks that go with a deleted page are recorded as deleted once and count as gone until they are back", async t => {
  const f = await observed(t), page = f.disk.text(TASK_PAGE), both = [1, 2].map(taskId);
  f.service.plugin.lifecycle = { status: () => ({ state: "deleted" }) };
  await f.vault.adapter.remove(TASK_PAGE);
  const known = () => [...f.observation.knownIn(new Set([TASK_PAGE]))].sort();
  assert.deepEqual(known(), both, "the last look still names them");
  f.observation.forgetBaseline();
  assert.deepEqual(known(), []);
  await f.look();
  f.observation.forgetBaseline();
  await f.look();
  const records = async () => (await f.observation.history(undefined, 50)).map(({ action, ids }) => [action, ids?.sort()]);
  assert.deepEqual(await records(), [["source-deleted", both]], "also when the state of before the deletion is read again from this device's file");
  assert.deepEqual([[...f.observation.archivedIds].sort(), f.published], [both, [{ archived: true }]]);
  await f.vault.create(TASK_PAGE, page);
  await f.look();
  f.observation.noteReturned(f.service.records);
  assert.deepEqual([...f.observation.archivedIds, ...f.observation.deletedIds], []);
  await f.clock.advance(2 * MINUTE);
  await f.vault.adapter.remove(TASK_PAGE);
  await f.look();
  assert.equal((await records()).filter(([action]) => action === "source-deleted").length, 2, "a second deletion is news again");
});
