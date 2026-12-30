import assert from "node:assert/strict";
import { test } from "node:test";
import type { Group } from "../../src/ui/entries.ts";
import { state } from "../../src/ui/component.ts";
import { folding, foldingAt, headings } from "../../src/ui/folds.ts";
import type { Host } from "../../src/ui/host.ts";
import { groupKey, outline, pathOf, standing, type Folds, type Line, type Shape } from "../../src/ui/outline.ts";
import { ugly, type Task } from "./gallery/ugly.ts";

type Row = { readonly id: string; readonly parent?: string; readonly project?: string; readonly done?: true };
const shape = (rows: readonly Row[], more: Partial<Shape<Row>> = {}): Shape<Row> => ({ rows, id: row => row.id, parent: row => row.parent ?? null, ...more });
const open: Folds = new Map();
const drawn = (lines: readonly Line<Row>[]) => lines.map(line => `${"  ".repeat(line.depth)}${line.kind === "group" ? `# ${line.group!.id} ${line.count}/${line.done}` : line.kind === "rest" ? `+${line.count}` : line.row!.id}${line.apart ? " (apart)" : ""}`);
const groups: readonly Group[] = [{ id: "b", name: ["乙", "B"] }, { id: "a", name: ["甲", "A"] }, { id: "none", name: ["空", "None"] }];

test("when all populated headings start folded, show the first group the reader has not closed", () => {
  const rows = [{ id: "1", project: "a" }, { id: "2", project: "b" }];
  const page = shape(rows, { group: row => row.project!, groups: groups.map(one => ({ ...one, folded: one.id !== "none" })) });
  const closed = new Map<string, boolean>();
  assert.deepEqual(drawn(outline(page, closed)), ["# b 1/0", "2", "# a 1/0"]);
  closed.set(groupKey("b"), false);
  assert.deepEqual(drawn(outline(page, closed)), ["# b 1/0", "# a 1/0", "1"]);
  closed.set(groupKey("a"), false);
  assert.deepEqual(drawn(outline(page, closed)), ["# b 1/0", "# a 1/0"]);
});

test("rows stand below their headings in the order of the headings, parts below their whole whatever project they name", () => {
  const rows: Row[] = [{ id: "1", project: "a" }, { id: "2", project: "b" }, { id: "3", project: "b", parent: "1" }, { id: "4", project: "gone" }, { id: "5" }];
  assert.deepEqual(drawn(outline(shape(rows, { group: row => row.project ?? null, groups }), open)), ["# b 1/0", "2", "# a 2/0", "1", "  3", "#  2/0", "4", "5"]);
});

test("a whole that is shut keeps its parts to itself until somebody opens it, and says that there are some", () => {
  const rows: Row[] = [{ id: "1" }, { id: "2", parent: "1" }, { id: "3" }, { id: "4", parent: "3" }], shut = (row: Row) => row.id === "1";
  const lines = outline(shape(rows, { shut }), open);
  assert.deepEqual([drawn(lines), lines[0]!.open], [["1", "3", "  4"], false]);
  assert.deepEqual(drawn(outline(shape(rows, { shut }), new Map([["1", true], ["3", false]]))), ["1", "  2", "3"], "what somebody has opened or closed himself stands above that");
});

test("a part whose whole is not here is kept and says that it stands apart", () => {
  assert.deepEqual(drawn(outline(shape([{ id: "1", parent: "gone" }, { id: "2", parent: "1" }]), open)), ["1 (apart)", "  2"]);
});

test("more than two finished rows of a level collapse into one line at its end; one with something open below it stays", () => {
  const rows: Row[] = [{ id: "p" }, { id: "1", parent: "p", done: true }, { id: "2", parent: "p", done: true }, { id: "3", parent: "p" }, { id: "4", parent: "p", done: true }, { id: "5", parent: "p", done: true }, { id: "6", parent: "5" }, { id: "x", done: true }, { id: "y", done: true }];
  const done = (row: Row) => row.done === true;
  assert.deepEqual(drawn(outline(shape(rows, { done }), open)), ["p", "  3", "  5", "    6", "  +3", "x", "y"]);
  const lines = outline(shape(rows, { done }), new Map([["rest\np", true]]));
  assert.deepEqual(drawn(lines), ["p", "  3", "  5", "    6", "  +3", "  1", "  2", "  4", "x", "y"]);
  assert.deepEqual(drawn(outline(shape(rows.filter(done), { done }), open)), ["1 (apart)", "2 (apart)", "4 (apart)", "5 (apart)", "x", "y"], "a list of finished rows alone shows them");
});

test("what is closed in another way folds by itself, with its own words and its own number, and counts as nothing finished", () => {
  const canceled = ["{count} 项已取消", "{count} canceled"] as const, closed = (row: Row) => row.id.startsWith("c") ? canceled : row.done === true;
  const rows: Row[] = [{ id: "1" }, ...["c1", "c2", "c3", "c4"].map(id => ({ id })), ...["d1", "d2", "d3"].map(id => ({ id, done: true as const }))], lines = outline(shape(rows, { done: closed }), open);
  assert.deepEqual(lines.map(line => [line.kind, line.count, line.done, line.said?.[1] ?? null]), [["row", 0, 0, null], ["rest", 3, 3, null], ["rest", 4, 0, "{count} canceled"]]);
  const opened = outline(shape(rows, { done: closed }), new Map(lines.map(line => [line.id, true])));
  assert.deepEqual(opened.filter(line => line.kind === "row").map(line => [line.row!.id, line.quiet, line.done]), [["1", false, 0], ["d1", true, 1], ["d2", true, 1], ["d3", true, 1], ...["c1", "c2", "c3", "c4"].map(id => [id, true, 0])]);
  assert.equal(new Set(lines.map(line => line.id)).size, 3);
});

test("finished rows of a project collapse below its heading", () => {
  const rows: Row[] = [...["1", "2", "3"].map(id => ({ id, project: "a", done: true as const })), { id: "4", project: "b" }];
  assert.deepEqual(drawn(outline(shape(rows, { group: row => row.project ?? null, groups, done: row => row.done === true }), open)), ["# b 1/0", "4", "# a 3/3", "+3"]);
});

test("no row is lost: circles, a row that is its own whole, and two rows with one ID", () => {
  const rows: Row[] = [{ id: "1", parent: "2" }, { id: "2", parent: "1" }, { id: "3", parent: "3" }, { id: "4" }, { id: "4" }];
  for (const more of [{}, { group: (row: Row) => row.project ?? null, groups }]) {
    const rowsDrawn = outline(shape(rows, more), open).filter(line => line.kind === "row");
    assert.equal(rowsDrawn.length, 5);
    assert.equal(new Set(rowsDrawn.map(line => line.id)).size, 5);
  }
});

test("a line that has not changed is the same object, so one changed row is one changed line", () => {
  const rows: readonly Row[] = Array.from({ length: 500 }, (_, index) => ({ id: String(index), project: index % 2 ? "a" : "b" })), more = { group: (row: Row) => row.project ?? null, groups };
  const first = outline(shape(rows, more), open), next = outline(shape(rows.map(row => row.id === "7" ? { ...row } : row), more), open, new Map(first.map(line => [line.id, line])));
  assert.deepEqual(next.filter((line, index) => line !== first[index]).map(line => line.id), ["7"]);
});

test("the workspace that is hard on purpose keeps all of its 200 tasks, five levels and projects", () => {
  const data = ugly(), task: Shape<Task> = { rows: data.tasks, id: one => one.id, parent: one => one.parent ?? null, group: one => one.project ?? null, groups: data.projects.map(({ id, name }) => ({ id, name: [name, name] })), done: one => one.status === "done" || one.status === "canceled" };
  const all = outline(task, new Map(outline(task, open).filter(line => line.kind === "rest").map(line => [line.id, true]))), rows = all.filter(line => line.kind === "row");
  const everything = outline(task, new Map([...all, ...outline({ ...task, done: undefined }, open)].map(line => [line.id, true])));
  assert.equal(new Set(everything.filter(line => line.kind === "row").map(line => line.row!.id)).size, 200);
  assert.equal(Math.max(...rows.map(line => line.depth)), 4);
  assert.equal(all.filter(line => line.kind === "group").reduce((sum, line) => sum + line.count, 0), 200);
  const deep = rows.find(line => line.row!.id === "U-005")!, places = new Map(all.map((line, index) => [line.id, index]));
  assert.deepEqual(pathOf(all, id => places.get(id) ?? -1, deep).map(line => line.row?.id ?? line.group!.id), ["guide", "U-001", "U-002", "U-003", "U-004"]);
});

test("ten thousand rows are laid out in the time of a few frames", () => {
  const rows: Row[] = Array.from({ length: 10_000 }, (_, index) => ({ id: String(index), project: "ab"[index % 2]!, ...index % 7 ? { parent: String(index - index % 7) } : {}, ...index % 3 ? {} : { done: true as const } }));
  const more = { group: (row: Row) => row.project ?? null, groups, done: (row: Row) => row.done === true };
  let best = Infinity;
  for (let turn = 0; turn < 5; turn += 1) { const began = performance.now(); outline(shape(rows, more), open); best = Math.min(best, performance.now() - began); }
  assert.ok(best < 120, `${best.toFixed(1)} ms`);
});

test("random rows with cycles, duplicates, missing parents and explicit empty-ID groups lose no row", () => {
  let seed = 0x13579bdf;
  const next = (max: number) => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed % max; };
  const pool = ["", "a", "b", "c", "lost"];
  for (let round = 0; round < 500; round += 1) {
    const declared: Group[] = Array.from({ length: next(6) }, () => { const id = pool[next(pool.length)]!; return { id, name: [id || "无", id || "None"] }; });
    const rowCount = next(35), rows: Row[] = Array.from({ length: rowCount }, (_, i) => ({
      id: next(6) === 0 && i > 0 ? `r${next(i)}` : `r${i}`,
      project: pool[next(pool.length)]!,
      ...next(3) === 0 ? { parent: next(4) === 0 ? "missing" : `r${next(Math.max(1, rowCount))}` } : {},
      ...next(4) === 0 ? { done: true as const } : {},
    }));
    const lines = outline(shape(rows, { group: row => row.project ?? null, groups: declared, done: row => row.done === true }), open);
    const total = lines.filter(line => line.kind === "group").reduce((sum, line) => sum + line.count, 0);
    assert.equal(total, rows.length, `round ${round}: headings counted ${total} of ${rows.length}`);
  }
});

test("the last facts keep their column longest, and the name keeps what it needs", () => {
  const widths = [180, 96, 128, 112];
  assert.deepEqual([1200, 800, 700, 560, 480, 400].map(room => standing(widths, room, 330, 16)), [4, 3, 2, 1, 1, 0]);
  assert.equal(standing([], 1000, 330, 16), 0);
});

function device() {
  const kept = new Map<string, unknown>();
  return { kept, host: { keep: { read: (key: string) => kept.get(key), write: (key: string, value: unknown) => { kept.set(key, value); return true; } } } as unknown as Host };
}
test("whoever shares a place folds together, also all headings at once, and a visit keeps to itself", () => {
  const { kept, host } = device();
  const list = folding(host, "tasks"), rows: Row[] = [{ id: "1", project: "a" }, { id: "2", project: "b" }];
  const seen = () => outline(shape(rows, { group: row => row.project ?? null, groups }), list.folds.peek()).filter(line => line.kind === "row").map(line => line.id);
  assert.equal(headings(host, "tasks", ["a", "b"]).shut, false);
  headings(host, "tasks", ["a", "b"]).turn(false);
  assert.deepEqual([seen(), headings(host, "tasks", ["a", "b"]).shut], [[], true]);
  list.set("group\na", true);
  assert.deepEqual([seen(), headings(host, "tasks", ["a", "b"]).shut], [["1"], false]);
  headings(host, "tasks", ["a", "b"]).turn(true);
  assert.deepEqual([seen(), headings(host, "tasks", []).shut], [["2", "1"], false]);
  const visit = folding(host, "visit:x");
  visit.set("group\na", false);
  assert.deepEqual([folding(host, "visit:x").folds.peek().size, [...kept.keys()]], [0, ["rows:tasks"]]);
});

test("a list that is grouped anew takes up what was collapsed in its new place, and a visit loses nothing while it stands", () => {
  const { host } = device(), place = state("tasks.day"), list = foldingAt(host, () => place.value), shut = () => [...list.folds.peek()].filter(([, open]) => !open).map(([id]) => id);
  headings(host, "tasks.day", ["today"]).turn(false);
  assert.deepEqual(shut(), ["group\ntoday"]);
  place.value = "tasks.who";
  assert.deepEqual(shut(), []);
  list.set("group\nada", false);
  assert.deepEqual([shut(), headings(host, "tasks.who", ["ada"]).shut], [["group\nada"], true]);
  place.value = "tasks.day";
  assert.deepEqual(shut(), ["group\ntoday"]);
  place.value = "visit:x";
  list.set("group\na", false);
  assert.deepEqual(shut(), ["group\na"]);
});
