import assert from "node:assert/strict";
import { test } from "node:test";
import { families, share, type Card, type Want } from "../../src/ui/parts/columns/layout.ts";
import { ugly, type Task } from "./gallery/ugly.ts";

type Row = { readonly id: string; readonly lane: string; readonly of?: string };
const shape = (rows: readonly Row[]) => ({ rows, id: (row: Row) => row.id, name: (row: Row) => row.id, parent: (row: Row) => row.of ?? null });
const drawn = (cards: ReadonlyMap<string, readonly Card<Row>[]>, lane: string) => (cards.get(lane) ?? []).map(card => `${card.path.map(step => `${step.id} > `).join("")}${card.whole ? `(${card.whole.id}) ` : ""}${card.parts.map(part => ".".repeat(part.depth) + part.id).join(" ")}${card.apart ? " apart" : ""}`);

test("parts stand on the card of their whole in the same column; several whose whole stands elsewhere share a card under its name; one alone carries its path", () => {
  const cards = families(shape([{ id: "a", lane: "todo" }, { id: "b", lane: "todo", of: "a" }, { id: "c", lane: "doing", of: "a" }, { id: "d", lane: "todo", of: "c" }, { id: "e", lane: "doing" }, { id: "f", lane: "todo", of: "e" }, { id: "g", lane: "todo" }, { id: "h", lane: "todo", of: "e" }, { id: "i", lane: "todo", of: "b" }]), row => row.lane);
  assert.deepEqual(drawn(cards, "todo"), ["a .b ..i", "a > c > d", "(e) f h", "g"]);
  assert.deepEqual(drawn(cards, "doing"), ["a > c", "e"]);
});

test("circles, a whole that is not here, a row that is its own whole and two rows with one ID lose nothing", () => {
  const rows: Row[] = [{ id: "a", lane: "x", of: "b" }, { id: "b", lane: "x", of: "a" }, { id: "c", lane: "x", of: "gone" }, { id: "d", lane: "x", of: "d" }, { id: "e", lane: "x" }, { id: "e", lane: "x" }, { id: "p", lane: "y", of: "q" }, { id: "q", lane: "x", of: "r" }, { id: "r", lane: "y", of: "p" }];
  const cards = families(shape(rows), row => row.lane), parts = [...cards.values()].flat().flatMap(card => card.parts);
  assert.equal(parts.length, rows.length);
  assert.equal(new Set(parts.map(part => part.id)).size, rows.length);
  assert.ok(drawn(cards, "x").includes("c apart"));
});

test("a card that has not changed is the same object", () => {
  const rows: readonly Row[] = Array.from({ length: 300 }, (_, index) => ({ id: String(index), lane: index % 3 ? "a" : "b", ...index % 5 ? { of: String(index - index % 5) } : {} }));
  const first = [...families(shape(rows), row => row.lane).values()].flat(), next = [...families(shape(rows.map(row => row.id === "7" ? { ...row } : row)), row => row.lane, new Map(first.map(card => [card.id, card]))).values()].flat();
  assert.deepEqual(next.filter(card => !first.includes(card)).map(card => card.parts.some(part => part.id === "7")), [true]);
});

test("the workspace that is hard on purpose keeps its 200 tasks, and 39 planned ones become a few families", () => {
  const cards = families<Task>({ rows: ugly().tasks, id: task => task.id, name: task => task.title, parent: task => task.parent ?? null }, task => task.status), all = [...cards.values()].flat();
  assert.equal(new Set(all.flatMap(card => card.parts.map(part => part.id))).size, 200);
  const todo = cards.get("todo")!;
  assert.equal(todo.reduce((sum, card) => sum + card.parts.length, 0), ugly().tasks.filter(task => task.status === "todo").length);
  assert.ok(todo.length < 15, `${todo.length} cards`);
});

const lane = (id: string, rows: number, more: Partial<Want> = {}): Want => ({ id, open: rows > 0, used: 0, stood: false, rows, cards: rows, high: rows * 8, ...more });
const board = [lane("backlog", 4), lane("todo", 39), lane("doing", 11), lane("review", 4), lane("done", 121, { open: false }), lane("canceled", 21, { open: false })];
const shared = (lanes: readonly Want[], room: number) => [...share(lanes, room, 40)].map(([id, tracks]) => `${id} ${tracks}`).join(", ");

test("columns without room become strips, the emptiest first, and spare room goes to the highest column", () => {
  assert.equal(shared(board, 85), "backlog 1, todo 1, doing 1, review 1, done 0, canceled 0");
  assert.equal(shared(board, 112), "backlog 1, todo 3, doing 1, review 1, done 0, canceled 0");
  assert.equal(shared(board, 160), "backlog 1, todo 5, doing 2, review 1, done 0, canceled 0");
  assert.equal(shared(board, 50), "backlog 0, todo 1, doing 1, review 0, done 0, canceled 0");
  assert.equal(shared(board.map(one => one.id === "review" ? { ...one, used: 2 } : one.id === "doing" ? { ...one, used: 1 } : one), 50), "backlog 0, todo 0, doing 1, review 1, done 0, canceled 0");
  assert.equal(shared([lane("a", 3)], 10), "a 1", "one always stays open");
});

test("whatever the columns are, they never need more room than there is", () => {
  for (let turn = 0; turn < 2000; turn += 1) {
    const lanes = Array.from({ length: 1 + turn % 9 }, (_, index) => lane(String(index), (turn * 7 + index * 13) % 60, { used: (turn + index) % 4 })), room = 34 + turn % 130, tracks = [...share(lanes, room, 40).values()];
    const need = tracks.reduce((sum, count) => sum + (count ? count * 17 : 4), -1);
    if (tracks.filter(Boolean).length > 1) assert.ok(need <= room, `${tracks} need ${need} of ${room}`);
  }
});
