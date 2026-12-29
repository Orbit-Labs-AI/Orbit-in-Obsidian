import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { readTaskLogs, type OldTask } from "../../../../src/modules/task/old/index.ts";
import { timeOf } from "../../../../src/shared/old.ts";
import { seeded } from "../../../kit/world/world.ts";
import { old, oldDbVault, oldTaskDb, uuid } from "./old-build.ts";

type Story = { readonly files: Record<string, string>; readonly tasks: Record<string, Record<string, unknown>> };
const { stories }: { readonly stories: readonly Story[] } = JSON.parse(readFileSync(process.env.ORBIT_OLD_STORIES ?? new URL("./personal-0.0.12.json", import.meta.url), "utf8"));
const logsOf = (files: Record<string, string>) => Object.entries(files).map(([path, text]) => ({ path, text }));
const live = (tasks: readonly OldTask[], like: Story["tasks"]) => Object.fromEntries(tasks.filter(one => one.deletedAt === undefined).map(one => [one.id, Object.fromEntries(Object.keys(like[one.id] ?? {}).map(name => [name, one[name as keyof OldTask]]))]));

const base = { title: "Print", description: "", status: "todo", priority: "none", due: "", labels: [], project: "", cycle: "", parentId: "", related: [], blockedBy: [], links: [], note: "", rank: 0, archived: false, createdAt: "2026-09-01T00:00:00.000Z", updatedAt: "2026-09-01T00:00:00.000Z" };
const event = (day: number, rev: number, op: string, change: Record<string, unknown> = {}, more: Record<string, unknown> = {}) => {
  const at = `2026-09-${String(day).padStart(2, "0")}T00:00:00.000Z`;
  return JSON.stringify({ schema: 1, op, id: uuid(1), at, rev, ...(op !== "delete" && { values: { ...base, updatedAt: at, ...change } }), ...(op === "update" && { changed: Object.keys(change) }), ...more });
};
const read = (a: readonly string[], b: readonly string[] = []) => readTaskLogs([{ path: "Orbit/data/tasks/2026-09/local--a.jsonl", text: a.join("\n") }, { path: "Orbit/data/tasks/2026-09/local--b.jsonl", text: b.join("\n") }]);

test("the logs of Personal give the tasks that Personal 0.0.12 itself gives", () => {
  for (const [n, story] of stories.entries()) assert.deepEqual(live(readTaskLogs(logsOf(story.files)).tasks, story.tasks), story.tasks, `story ${n + 1}`);
});

test("files in any order, and every file twice, give the same tasks and remarks", () => {
  for (const [n, story] of stories.entries()) {
    const random = seeded(n + 1), logs = logsOf(story.files), first = readTaskLogs(logs), doubled = [...logs, ...logs].sort(() => random() - 0.5);
    assert.deepEqual(readTaskLogs(doubled), first);
  }
});

test("a deletion stays when an older change arrives later, and an edit made afterwards brings the task back", () => {
  const late = event(5, 3, "update", { title: "Late", updatedAt: "2026-09-02T00:00:00.000Z" }), gone = read([event(1, 1, "create"), event(3, 2, "delete")], [late]);
  assert.deepEqual([gone.tasks[0]!.title, gone.tasks[0]!.deletedAt], ["Print", "2026-09-03T00:00:00.000Z"]);
  assert.deepEqual(gone.remarks.map(one => [one.is, one.words]), [["version", late]]);
  const back = read([event(1, 1, "create"), event(3, 2, "delete")], [event(5, 3, "update", { title: "Meant" })]);
  assert.deepEqual([back.tasks[0]!.title, back.tasks[0]!.deletedAt], ["Meant", undefined]);
});

test("one field written on two devices keeps the later value and offers the other", () => {
  const { tasks, remarks } = read([event(1, 1, "create"), event(2, 2, "update", { title: "From A" })], [event(3, 2, "update", { title: "From B" }), event(4, 3, "update", { priority: "high" })]);
  assert.deepEqual([tasks[0]!.title, tasks[0]!.priority], ["From B", "high"]);
  assert.deepEqual(remarks.map(one => [one.is, one.field, one.words, one.path, one.line]), [["version", "title", "From A", "Orbit/data/tasks/2026-09/local--a.jsonl", 1]]);
  assert.deepEqual(read([event(1, 1, "create"), event(2, 2, "update", { title: "From A" })], [event(3, 3, "update", { title: "Seen, then changed" })]).remarks, []);
});

test("a damaged line, a newer one and conflict marks leave the other lines readable", () => {
  const create = event(1, 1, "create"), cut = event(2, 2, "update", { title: "Lost" }).slice(0, 90), newer = JSON.stringify({ schema: 2, id: uuid(1) });
  const { tasks, remarks } = read(["\uFEFF" + create, "<<<<<<< HEAD", event(3, 3, "update", { priority: "low" }), "=======", newer, ">>>>>>> origin", cut]);
  assert.deepEqual([tasks[0]!.title, tasks[0]!.priority], ["Print", "low"]);
  assert.deepEqual(remarks.map(one => [one.is, one.words, one.line]), [["version", undefined, undefined], ["damaged", newer, 4], ["damaged", cut, 6]]);
});

test("an event with an unknown status moves the task to Backlog and still counts for the rest of it", () => {
  const { tasks, remarks } = read([event(1, 1, "create"), event(2, 2, "update", { status: "blocked", title: "New" })]);
  assert.deepEqual([tasks[0]!.status, tasks[0]!.title], ["backlog", "New"]);
  assert.deepEqual(remarks.map(one => [one.field, one.words]), [["status", "blocked"]]);
});

test("a change whose beginning hasn't arrived shows the task it carries, a deletion alone is kept for it", () => {
  assert.equal(read([], [event(2, 2, "update", { title: "Here first" })]).tasks[0]!.title, "Here first");
  assert.deepEqual(read([event(2, 2, "delete")]).gone?.map(one => [one.id, one.at]), [[uuid(1), "2026-09-02T00:00:00.000Z"]]);
});

test("two devices that wrote without seeing each other: the later counts as in Personal, the other is offered whatever its revision", () => {
  const { tasks, remarks } = read([event(1, 1, "create"), event(2, 2, "update", { title: "To the lab" })], [event(3, 2, "update", { description: "Notes" }), event(4, 3, "update", { title: "To the house", description: "Notes" }, { changed: ["title"] })]);
  assert.deepEqual([tasks[0]!.title, tasks[0]!.description, remarks.map(one => [one.is, one.field, one.words])], ["To the house", "Notes", [["version", "title", "To the lab"]]]);
});

test("both sides of a Git conflict in one log are read, and the one that loses is offered", () => {
  const { tasks, remarks } = read([event(1, 1, "create"), "<<<<<<< HEAD", event(2, 2, "update", { title: "Ours" }), "=======", event(3, 2, "update", { title: "Theirs" }), ">>>>>>> branch"]);
  assert.deepEqual([tasks[0]!.title, remarks.map(one => [one.is, one.field, one.words])], ["Theirs", [["version", undefined, undefined], ["version", "title", "Ours"]]]);
});

test("an operation, a time or a list of changes that can't be read changes nothing and stands there word for word", () => {
  const made = event(1, 1, "create"), gone = event(3, 2, "delete"), sibling = event(1, 1, "create", { title: "Sibling" }, { id: uuid(2) }), late = { updatedAt: "2026-09-02T00:00:00.000Z", title: "Zombie" };
  for (const more of [{ op: "updat" }, { op: undefined }, { op: { toString: 11 } }, { op: "corrupted", rev: 9 }, { at: "n/a" }, { at: 7 }]) {
    const hurt = event(5, 3, "update", late, more), { tasks, remarks } = read([made, gone, hurt, sibling]);
    assert.deepEqual([tasks.map(one => [one.title, one.deletedAt !== undefined]), remarks.map(one => [one.is, one.words])], [[["Print", true], ["Sibling", false]], [["damaged", hurt]]], JSON.stringify(more));
  }
  const halfDeleted = event(4, 3, "delete", {}, { op: "delet" });
  assert.deepEqual([read([made, halfDeleted]).tasks[0]!.deletedAt, read([made, halfDeleted]).remarks[0]!.words], [undefined, halfDeleted]);
  for (const changed of [["tile"], [null, 7], "title"]) { const hurt = event(2, 2, "update", { title: "We sent it" }, { changed }); assert.deepEqual(read([made, hurt]).remarks.map(one => [one.is, one.words]), [["damaged", hurt]]); }
});

test("a strict time uses UTC unless an explicit offset says otherwise", () => {
  const midnight = Date.UTC(2024, 1, 29);
  for (const time of ["2024-02-29", "2024-02-29 00:00", "2024-02-29T00:00Z", "2024-02-29 00:00 UTC", " 2024-02-29T00:00:00 GMT ", "2024-02-29T08:00+0800", "2024-02-28 19:00:00-05:00"]) assert.equal(timeOf(time), midnight, time);
  assert.equal(timeOf("2024-02-29T00:00:00.1234Z"), midnight + 123);
});

test("an impossible day or malformed time cannot delete, edit or revive a task", () => {
  const made = event(1, 1, "create"), gone = event(2, 2, "delete"), sibling = event(4, 1, "create", { title: "Sibling" }, { id: uuid(2) });
  for (const day of ["2026-09-31T00:00:00+08:00", "2026-02-29T23:00:00Z", "2026-09-31", "2026-09-30T24:00:00Z", "2026-09-30 24:00", "2026-09-30 (2027-01-01)", "2026-09-30T00:60:00Z", "2026-09-30T18:00:60Z", "2026-09-30T12:00:00+24:00", "2026-09-30 01:00:00+0060"]) {
    const edit = event(4, 3, "update", { updatedAt: day, title: "Wrong" });
    for (const [bad, deleted] of [[event(3, 2, "delete", {}, { at: day }), false], [edit, false], [edit, true]] as const) {
      const { tasks, remarks } = read([made, ...(deleted ? [gone] : []), bad, sibling]);
      assert.deepEqual(tasks.map(one => [one.title, !!one.deletedAt]), [["Print", deleted], ["Sibling", false]]);
      assert.deepEqual(remarks.map(one => [one.is, one.words, one.line]), [["damaged", bad, deleted ? 2 : 1]]);
    }
  }
});

test("a diff3 ancestor stays in the conflict report and is never replayed", () => {
  const gone = event(3, 2, "delete"), sibling = event(1, 1, "create", { title: "Sibling" }, { id: uuid(2) });
  const { tasks, remarks } = read(["<<<<<<< ours", event(1, 1, "create"), "||||||| base", gone, "=======", sibling, ">>>>>>> theirs"]);
  assert.deepEqual(tasks.map(one => [one.title, one.deletedAt]), [["Print", undefined], ["Sibling", undefined]]);
  assert.ok(remarks.some(one => one.is === "version" && one.words?.includes(gone)));
});

test("old Board migrate copies give orphaned tasks the fields and status of readDbRecords and fromDbTask without remarks", async () => {
  const db = oldTaskDb(), root = "Collaboration/tasks-db/2026-12/";
  const recA = { ...db.toDbTask({ data: old(101, { title: "Copy A", description: "Body A", priority: "high", labels: ["alpha", "beta"], due: "2026-10-05", rank: 7 }) }, "Old/One.md"), boardStatus: "in-review", status: "doing" };
  const recB = db.toDbTask({ data: old(102, { title: "Copy B" }) }, "Old/Two.md");
  delete recB.boardStatus;
  recB.status = "doing";
  const recC = db.toDbTask({ data: old(103, { title: "Copy C" }) }, "Old/Three.md");
  delete recC.boardStatus;
  recC.status = "cancelled";
  const line = (at: string, record: Record<string, unknown>, device = "board") => JSON.stringify({ schema: 1, op: "migrate", actor: "linwei", device, at, record });
  const textA = [line("2026-12-02T00:00:00.000Z", recA), line("2026-12-02T00:00:00.000Z", recB), line("2026-12-02T00:00:00.000Z", recC)].join("\n") + "\n";
  const textB = line("2026-12-02T01:00:00.000Z", recA, "second") + "\n";
  const { app } = oldDbVault(new Map(), new Map([[root + "linwei--board.jsonl", textA], [root + "linwei--second.jsonl", textB]]));
  const expected = new Map((await db.readDbRecords(app, {})).records.map(record => [record.id as string, db.fromDbTask(record)]));
  const logs = [{ path: root + "linwei--board.jsonl", text: textA }, { path: root + "linwei--second.jsonl", text: textB }];
  const first = readTaskLogs(logs);
  assert.deepEqual(readTaskLogs([...logs].reverse()), first);
  assert.deepEqual(first.remarks, []);
  assert.deepEqual(first.tasks.map(task => task.id).sort(), [...expected.keys()].sort());
  for (const [id, view] of expected) {
    const task = first.tasks.find(one => one.id === id)!;
    for (const [field, value] of Object.entries(view.values)) {
      if (field === "assignee") continue;
      assert.deepEqual(task[field as keyof OldTask], value, id + " " + field);
    }
    assert.deepEqual(task.assignees, [...view.assignees]);
  }
  assert.equal(first.tasks.find(task => task.id === uuid(101))!.status, "in-review");
  assert.equal(first.tasks.find(task => task.id === uuid(102))!.status, "in-progress");
  assert.equal(first.tasks.find(task => task.id === uuid(103))!.status, "canceled");
});

test("a Board copy yields to pages and later log lines and deletions, and unreadable copies alone are damaged", () => {
  const db = oldTaskDb(), path = "Collaboration/tasks-db/2026-12/linwei--board.jsonl";
  const at = "2026-12-02T00:00:00.000Z", later = "2026-12-03T00:00:00.000Z";
  const copy = (n: number, title: string) => JSON.stringify({ schema: 1, op: "migrate", actor: "linwei", device: "board", at, record: db.toDbTask({ data: old(n, { title }) }, "Old.md") });
  const update = JSON.stringify({ schema: 1, op: "update", id: uuid(202), at: later, rev: 2, changed: ["title"], values: { title: "From later log", updatedAt: later } });
  const gone = JSON.stringify({ schema: 1, op: "delete", id: uuid(203), at: later, rev: 2 });
  const badId = JSON.stringify({ schema: 1, op: "migrate", actor: "linwei", device: "board", at, record: { title: "No id" } });
  const badAt = JSON.stringify({ schema: 1, op: "migrate", actor: "linwei", device: "board", at: "never", record: { id: uuid(209), title: "Bad time" } });
  const noRecord = JSON.stringify({ schema: 1, op: "migrate", actor: "linwei", device: "board", at });
  const { tasks, remarks, gone: goneIds } = readTaskLogs([{ path, text: [copy(201, "On page"), copy(202, "Copy 202"), update, copy(203, "Copy 203"), gone, copy(204, "Survives"), badId, badAt, noRecord].join("\n") }], new Set([uuid(201)]));
  assert.deepEqual(tasks.map(task => [task.id, task.title]), [[uuid(202), "From later log"], [uuid(204), "Survives"]]);
  assert.deepEqual(goneIds?.map(one => one.id), [uuid(203)]);
  assert.deepEqual(remarks.map(one => [one.is, one.line, one.words]), [["damaged", 6, badId], ["damaged", 7, badAt], ["damaged", 8, noRecord]]);
});

test("a time without a zone is UTC on every device, and is named where it decides", () => {
  const rows = [event(1, 1, "create"), event(8, 3, "delete", {}, { at: "2026-09-08T05:00:00Z" }), event(9, 4, "update", { title: "Edited", updatedAt: "2026-09-08T08:00:00" })], zone = process.env.TZ;
  try {
    const all = ["America/New_York", "Asia/Shanghai"].map(name => { process.env.TZ = name; return read(rows); });
    assert.deepEqual(all[0], all[1]);
    assert.deepEqual([all[0]!.tasks[0]!.deletedAt, all[0]!.remarks.map(one => one.is)], [undefined, ["guess"]]);
  } finally { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; }
});
