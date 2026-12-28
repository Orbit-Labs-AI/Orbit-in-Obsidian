import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { readTaskLogs, type OldTask } from "../../../../src/modules/task/old/index.ts";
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
  assert.deepEqual(remarks.map(one => [one.is, one.field, one.words]), [["version", "title", "From A"]]);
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
