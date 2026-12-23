import { test } from "node:test";
import assert from "node:assert/strict";
import { TASK_PAGE, periodPage, taskId, taskPages } from "./helpers/task-pages.mjs";

const HOUR = 3600000, DAY = 24 * HOUR;
const filesOf = f => new (f.source("orbit-collab-core/task-files.js").TaskFiles)(f.service);

test("finished tasks go once a day into the page of the quarter in which they last changed in UTC+08:00, also around midnight of the last night of a year", async t => {
  const f = await taskPages(t, { now: "2026-12-31T15:59:00Z", pages: { [TASK_PAGE]: [
    { id: 1, title: "last second of Q2", status: "done", at: "2026-06-30T15:59:59Z" }, { id: 2, title: "first second of Q3", status: "canceled", at: "2026-06-30T16:00:00Z" },
    { id: 3, title: "a minute short of 30 days", status: "done", at: "2026-12-01T16:00:00Z" }, { id: 4, title: "open", at: "2026-01-01T00:00:00Z" },
  ] } });
  const files = filesOf(f), kept = ["a minute short of 30 days", "open"];
  const night = await files.tidyTaskFiles();
  assert.deepEqual([night.rolled, night.failed, night.pages.sort()], [2, 0, [periodPage("2026 Q2"), periodPage("2026 Q3")]]);
  assert.deepEqual([periodPage("2026 Q2"), periodPage("2026 Q3"), TASK_PAGE].map(f.titles), [["last second of Q2"], ["first second of Q3"], kept]);
  await f.clock.advance(2 * 60000);
  assert.equal((await files.tidyTaskFiles()).skipped, "nothing-due", "it is 2027 now, but the last look was two minutes ago");
  assert.deepEqual(f.titles(TASK_PAGE), kept);
  await f.clock.advance(DAY);
  assert.equal((await files.tidyTaskFiles()).skipped, "nothing-due", "no task has been closed for 90 days");
  await f.clock.advance(57 * DAY);
  assert.equal((await files.tidyTaskFiles()).skipped, "nothing-due", "88 days are not enough");
  await f.clock.advance(3 * DAY);
  assert.deepEqual((await files.tidyTaskFiles()).pages, [periodPage("2026 Q4")]);
  assert.deepEqual([f.titles(periodPage("2026 Q4")), f.titles(TASK_PAGE)], [["a minute short of 30 days"], ["open"]]);
  assert.deepEqual([f.told.audits, f.told.explained.sort()], [["tasks-rolled", "tasks-rolled", "tasks-rolled"], [1, 2, 3].map(taskId)]);
  assert.deepEqual(f.told.admitted.sort(), ["2026 Q2", "2026 Q3", "2026 Q4"].map(periodPage), "each page counts as a task page from its first moment");
});

test("a finished task stays where it is while a note or an exported canvas links to its block", async t => {
  const at = "2026-06-01T00:00:00Z", block = n => `orbit-${taskId(n)}`, nodes = [{ id: "a", type: "file", file: TASK_PAGE, subpath: `#^${block(2)}`, x: 0, y: 0, width: 9, height: 9 }];
  const f = await taskPages(t, { now: "2026-12-23T00:00:00Z", pages: { [TASK_PAGE]: [1, 2, 3].map(id => ({ id, status: "done", at })) }, files: {
    "Notes/plan.md": `See [[任务与待办#^${block(1)}|the first one]].\n`, "Collaboration/records/canvases/plan.canvas": JSON.stringify({ nodes, edges: [] }),
  } });
  assert.equal((await filesOf(f).tidyTaskFiles()).rolled, 1);
  assert.deepEqual([f.titles(TASK_PAGE), f.titles(periodPage("2026 Q2"))], [["Task 1", "Task 2"], ["Task 3"]]);
});

const linkTo = n => `See [[任务与待办#^orbit-${taskId(n)}|a finished one]].\n`;
const finished = (...ids) => ({ [TASK_PAGE]: ids.map(id => ({ id, status: "done", at: "2026-06-01T00:00:00Z" })) });

test("no finished task leaves the page before Obsidian has read the links of every note, and then the look is made up for", async t => {
  const f = await taskPages(t, { now: "2026-12-23T00:00:00Z", metadataDelay: 60000, pages: finished(1, 2), files: { "Notes/plan.md": linkTo(1) } }), files = filesOf(f);
  for (let look = 0; look < 2; look++) {
    const { skipped, rolled } = await files.tidyTaskFiles();
    assert.deepEqual([skipped, rolled, f.titles(TASK_PAGE)], ["links-unread", 0, ["Task 1", "Task 2"]]);
    f.service.app.metadataCache.trigger("resolved");
  }
  await f.clock.advance(65000);
  assert.deepEqual([f.titles(TASK_PAGE), f.titles(periodPage("2026 Q2"))], [["Task 1"], ["Task 2"]]);
});

test("a note that arrives while finished tasks are about to move is read first", async t => {
  const f = await taskPages(t, { now: "2026-12-23T00:00:00Z", metadataDelay: 1000, pages: finished(1, 2), files: { "Notes/other.md": "Nothing.\n" } }), { service, vault } = f, { scan } = service;
  await f.clock.advance(1000);
  service.scan = async () => { service.scan = scan; await vault.create("Notes/plan.md", linkTo(1)); return scan(); };
  const { skipped, rolled } = await filesOf(f).tidyTaskFiles();
  assert.deepEqual([skipped, rolled, f.titles(TASK_PAGE)], ["links-unread", 0, ["Task 1", "Task 2"]]);
  await f.clock.advance(5000);
  assert.deepEqual([f.titles(TASK_PAGE), f.titles(periodPage("2026 Q2"))], [["Task 1"], ["Task 2"]]);
});

test("an exported canvas that cannot be read keeps the finished tasks and does not use up the day", async t => {
  const canvas = "Collaboration/records/canvases/plan.canvas", f = await taskPages(t, { now: "2026-12-23T00:00:00Z", pages: finished(1), files: { [canvas]: "{" } }), files = filesOf(f);
  assert.deepEqual([(await files.tidyTaskFiles()).skipped, files.repairTimer], ["links-unread", null]);
  f.disk.outside.write(canvas, JSON.stringify({ nodes: [], edges: [] }));
  assert.equal((await files.tidyTaskFiles()).rolled, 1);
});

test("the day of the last look survives a restart", async t => {
  const f = await taskPages(t, { now: "2026-12-31T15:59:00Z", pages: { [TASK_PAGE]: [{ id: 1, status: "done", at: "2026-06-01T00:00:00Z" }] } });
  assert.equal((await filesOf(f).tidyTaskFiles()).rolled, 1);
  f.disk.outside.write(TASK_PAGE, f.disk.text(periodPage("2026 Q2")).replaceAll(taskId(1), taskId(2)));
  await f.clock.advance(23 * HOUR);
  await f.service.scan();
  assert.equal((await filesOf(f).tidyTaskFiles()).skipped, "nothing-due");
  await f.clock.advance(HOUR);
  assert.equal((await filesOf(f).tidyTaskFiles()).rolled, 1);
  assert.deepEqual(f.titles(periodPage("2026 Q2")), ["Task 1", "Task 1"]);
});

test("when the task page cannot be written, the period page is as it was before: gone if it was new, with its old text if not", async t => {
  const old = { id: 1, title: "old", status: "done", at: "2026-06-01T00:00:00Z" }, earlier = { id: 2, title: "moved long ago", status: "done", at: "2026-05-01T00:00:00Z" };
  for (const pages of [{ [TASK_PAGE]: [old] }, { [TASK_PAGE]: [old], [periodPage("2026 Q2")]: [earlier] }]) {
    const f = await taskPages(t, { now: "2026-12-23T00:00:00Z", pages }), files = filesOf(f), before = [TASK_PAGE, periodPage("2026 Q2")].map(path => (f.disk.exists(path) ? f.disk.text(path) : null));
    f.disk.faults.fail("writes", { path: TASK_PAGE, times: 1, code: "ENOSPC" });
    const result = await files.tidyTaskFiles();
    f.disk.faults.assertUsed();
    assert.deepEqual([result.rolled, result.failed, f.told.warnings, f.told.audits], [0, 1, ["tasks.rollover-failed"], []]);
    assert.deepEqual([TASK_PAGE, periodPage("2026 Q2")].map(path => (f.disk.exists(path) ? f.disk.text(path) : null)), before);
    assert.equal(await files.tidyTaskFiles(), null, "the next try waits ten minutes");
  }
});

test("a task that is opened again comes back with the whole tree it stands in", async t => {
  const at = "2026-06-01T00:00:00Z", now = "2026-12-23T00:00:00Z", f = await taskPages(t, { now, pages: {
    [TASK_PAGE]: [{ id: 9, title: "open", at }],
    [periodPage("2026 Q2")]: [{ id: 1, title: "parent", status: "done", at }, { id: 2, title: "child", parentId: taskId(1), at }, { id: 3, title: "sibling", status: "done", parentId: taskId(1), at }, { id: 4, title: "other", status: "done", at }],
  } });
  f.disk.outside.write(f.service.localFile("rollover.json"), JSON.stringify({ schema: 1, last: { alice: Date.parse(now) } }));
  assert.equal((await filesOf(f).tidyTaskFiles()).returned, 3);
  assert.deepEqual([f.titles(TASK_PAGE), f.titles(periodPage("2026 Q2"))], [["child", "open", "parent", "sibling"], ["other"]]);
});

test("a stale line in a member's own page is repaired 2.5 seconds after the last reason to look, and never after the end", async t => {
  const at = "2026-12-01T00:00:00Z", f = await taskPages(t, { now: "2026-12-23T00:00:00Z", pages: { [TASK_PAGE]: [{ id: 1, title: "linked", links: ["Notes/old.md"], at }, { id: 2, status: "done", at }] } });
  f.service.staleRelations = data => (data.links?.includes("Notes/old.md") ? { links: ["Notes/new.md"] } : null);
  const files = filesOf(f), links = () => f.service.records.get(taskId(1)).values.links, look = () => files.maybeScheduleRepair(f.service.records, f.service.documents, new Map(), f.service.files.get(TASK_PAGE));
  look();
  await f.clock.advance(2000);
  files.scheduleRepair();
  await f.clock.advance(2000);
  assert.deepEqual(links(), ["Notes/old.md"]);
  await f.clock.advance(600);
  assert.deepEqual(links(), ["Notes/new.md"]);
  look();
  assert.equal(files.repairTimer, null, "a later scan with nothing new to repair gives no reason");
  files.scheduleRepair();
  files.dispose();
  let scans = 0;
  f.service.scan = async () => { scans++; };
  await f.clock.advance(5000);
  assert.equal(scans, 0);
});
