import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { readTaskLogs, type OldTask } from "../../../../src/modules/task/old/index.ts";
import { timeOf } from "../../../../src/shared/old.ts";
import { seeded } from "../../../kit/world/world.ts";
import { uuid } from "./old-build.ts";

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

test("a time without a zone is UTC on every device, and is named where it decides", () => {
  const rows = [event(1, 1, "create"), event(8, 3, "delete", {}, { at: "2026-09-08T05:00:00Z" }), event(9, 4, "update", { title: "Edited", updatedAt: "2026-09-08T08:00:00" })], zone = process.env.TZ;
  try {
    const all = ["America/New_York", "Asia/Shanghai"].map(name => { process.env.TZ = name; return read(rows); });
    assert.deepEqual(all[0], all[1]);
    assert.deepEqual([all[0]!.tasks[0]!.deletedAt, all[0]!.remarks.map(one => one.is)], [undefined, ["guess"]]);
  } finally { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; }
});

test("legacy migrate lines carrying record instead of values are imported without damaged remarks", () => {
  const at = "2026-09-01T00:00:00.000Z";
  const migrateLine = JSON.stringify({ schema: 1, op: "migrate", id: uuid(9), at, rev: 1, record: { ...base, title: "From migrate record", updatedAt: at } });
  const badCreateLine = JSON.stringify({ schema: 1, op: "create", id: uuid(10), at, rev: 1, record: { ...base, title: "Not migrate", updatedAt: at } });
  const { tasks, remarks } = read([migrateLine, badCreateLine]);
  assert.deepEqual(tasks.map(one => [one.id, one.title]), [[uuid(9), "From migrate record"]]);
  assert.deepEqual(remarks.map(one => [one.is, one.words]), [["damaged", badCreateLine]]);
});
