import assert from "node:assert/strict";
import { test } from "node:test";
import { arrange, narrow, startingWith, type Line } from "../../src/ui/parts/menu/lines.ts";

const line = (id: string, more: Partial<Line> = {}): Line => ({ id, label: [`${id} 做`, `Do ${id}`], onPress: () => {}, ...more });
const ids = (lines: readonly Line[]) => arrange(lines).map(section => section.map(({ id }) => id));
/** Every order in which these modules could start. */
const orders = <T>(all: readonly T[]): T[][] => all.length < 2 ? [[...all]] : all.flatMap((one, at) => orders([...all.slice(0, at), ...all.slice(at + 1)]).map(rest => [one, ...rest]));

test("the lines of several modules stand in one order, whichever module started first", () => {
  const modules = [
    [line("tasks.open", { section: "open" }), line("tasks.move", { section: "change" }), line("tasks.done", { section: "change" }), line("tasks.archive", { section: "danger" })],
    [line("talk.comment", { section: "talk" }), line("talk.follow")],
    [line("agent.ask", { section: "talk" }), line("agent.first", { section: "talk", order: -1 })],
    [line("share.link", { section: "share" })],
  ];
  const all = orders(modules).map(order => ids(order.flat()));
  assert.equal(all.length, 24);
  assert.deepEqual(all[0], [["tasks.open"], ["tasks.move", "tasks.done"], ["agent.first", "agent.ask", "talk.comment"], ["share.link"], ["talk.follow"], ["tasks.archive"]]);
  for (const one of all) assert.deepEqual(one, all[0]);
});

test("an entry that comes twice stands there once, and two entries of one operation with different input both stand there", () => {
  const create = () => {};
  assert.deepEqual(ids([line("split.new-note", { onPress: create }), line("split.new-folder", { onPress: create })]), [["split.new-note", "split.new-folder"]]);
  const mine = line("notes.archive", { section: "danger" }), theirs = line("notes.archive", { section: "danger", label: ["归档", "Archive"] });
  for (const lines of [[mine, theirs], [theirs, mine]]) assert.deepEqual(arrange(lines).flat().map(({ label }) => label[1]), ["Archive"]);
  assert.deepEqual(ids([line("a.x", { section: "danger" }), line("a.x", { section: "open" })]), [["a.x"]]);
});

test("lines without a module stay as they were written", () => {
  assert.deepEqual(ids([line("z"), line("b"), line("a")]), [["z", "b", "a"]]);
});

test("a search finds in both languages, by what stands below the name as well, and keeps the order", () => {
  const lines = arrange([line("one", { label: ["复制链接", "Copy link"] }), line("two", { label: ["归档", "Archive"], note: ["移到 Archive 文件夹", "Moves it to a folder"] }), line("three", { label: ["打开", "Open"] })]);
  const found = (asked: string) => narrow(lines, asked).flat().map(({ id }) => id);
  assert.deepEqual([found("链接"), found("COPY L"), found("folder"), found(" "), found("x")], [["one"], ["one"], ["two"], ["one", "two", "three"], []]);
});

test("typed letters go to the next line that begins with them, and the same letter again goes on", () => {
  const lines = [line("a", { label: ["归档", "Archive"] }), line("b", { label: ["询问", "Ask"] }), line("c", { label: ["复制", "Copy"] })];
  assert.deepEqual([startingWith(lines, "a", -1), startingWith(lines, "a", 0), startingWith(lines, "aa", 1), startingWith(lines, "as", 0), startingWith(lines, "复", 0), startingWith(lines, "q", 0)].map(one => one?.id), ["a", "b", "a", "b", "c", undefined]);
});
