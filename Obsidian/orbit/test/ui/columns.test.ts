import assert from "node:assert/strict";
import { test } from "node:test";
import { arrange, families, fitRoom, LEAST, pull, share, spread, STRIP, TRACK, type Card, type Want } from "../../src/ui/parts/columns/layout.ts";
import { ugly, type Task } from "./gallery/ugly.ts";

type Row = { readonly id: string; readonly lane: string; readonly of?: string };
const shape = (rows: readonly Row[]) => ({ rows, id: (row: Row) => row.id, name: (row: Row) => row.id, parent: (row: Row) => row.of ?? null });
const drawn = (cards: ReadonlyMap<string, readonly Card<Row>[]>, lane: string) => (cards.get(lane) ?? []).map(card => `${card.path.map(step => `${step.id} > `).join("")}${card.parts.map(part => ".".repeat(part.depth) + part.id).join(" ")}${card.apart ? " apart" : ""}`);

test("parts stand on the card of their whole in the same column; several whose whole stands elsewhere share a card under the path to it", () => {
  const cards = families(shape([{ id: "a", lane: "todo" }, { id: "b", lane: "todo", of: "a" }, { id: "c", lane: "doing", of: "a" }, { id: "d", lane: "todo", of: "c" }, { id: "e", lane: "doing" }, { id: "f", lane: "todo", of: "e" }, { id: "g", lane: "todo" }, { id: "h", lane: "todo", of: "e" }, { id: "i", lane: "todo", of: "b" }]), row => row.lane);
  assert.deepEqual(drawn(cards, "todo"), ["a .b ..i", "a > c > d", "e > f h", "g"]);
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
    const count = 1 + turn % 20, lanes = Array.from({ length: count }, (_, index) => lane(String(index), (turn * 7 + index * 13) % 60, { used: (turn + index) % 4 }));
    const room = fitRoom(count) + turn % 90, tracks = [...share(lanes, room, 40).values()];
    const need = tracks.reduce((sum, one) => sum + (one ? one * 17 : 4), -1);
    assert.ok(need <= room, `${count} lanes: ${tracks} need ${need} of ${room}`);
  }
  assert.ok(fitRoom(14) > 46, "14 lanes at 760 px switch to tabs instead of squeezing the open lane to zero");
});

const wide = (lanes: readonly Want[], room: number) => { const { widths, spare } = spread(lanes, share(lanes, room, 40), room); return { widths: Object.fromEntries([...widths].map(([id, width]) => [id, Math.round(width * 10) / 10])), spare: Math.round(spare * 10) / 10 }; };
const own = (widths: Readonly<Record<string, number>>, lanes = board) => lanes.map(one => ({ ...one, ...one.id in widths && { own: widths[one.id]! }, stood: one.open }));

test("a column that a person has sized keeps its width, and the others share the rest", () => {
  assert.deepEqual(wide(board, 85), { widths: { backlog: 18.5, todo: 18.5, doing: 18.5, review: 18.5 }, spare: 0 });
  assert.deepEqual(wide(own({ todo: 25 }), 85), { widths: { backlog: 16.3, todo: 25, doing: 16.3, review: 16.3 }, spare: 0 });
  assert.deepEqual(wide(own({ backlog: 14, todo: 23 }), 85), { widths: { backlog: 14, todo: 23, doing: 18.5, review: 18.5 }, spare: 0 });
  assert.deepEqual(wide(own({ todo: 40 }, [lane("todo", 3), lane("doing", 2)]), 100), { widths: { todo: 40, doing: 27 }, spare: 32 });
});

test("with less room the sized columns give way alike, the rest stays readable, and with more they have their width again", () => {
  const sized = own({ backlog: 24, todo: 32 });
  assert.deepEqual(wide(sized, 120).widths, { backlog: 24, todo: 32, doing: 35.3, review: 17.7 });
  const { widths, spare } = wide(sized, 80);
  assert.deepEqual([widths["doing"], widths["review"], spare], [16, 16, 0]);
  assert.ok(widths["todo"]! > widths["backlog"]! && widths["backlog"]! >= TRACK, JSON.stringify(widths));
});

test("a wide column shows its cards below each other as long as one of them could be read in full", () => {
  assert.equal(share(own({ todo: 44 }), 120, 40).get("todo"), 1);
  assert.equal(share(own({ todo: 55 }), 120, 40).get("todo"), 2);
  assert.equal(share(own({ doing: 55 }), 120, 100).get("doing"), 1, "what is seen whole needs no second track");
});

test("a strip that has no room does not take it from the one a person has sized, but one that he opens himself does", () => {
  const lanes = [lane("todo", 39, { stood: true, own: 34 }), lane("doing", 11, { stood: true }), lane("review", 4)];
  assert.deepEqual([...share(lanes, 60, 40)].map(([, tracks]) => tracks), [1, 1, 0]);
  assert.deepEqual([...share(lanes.map(one => one.id === "review" ? { ...one, used: 1 } : one), 60, 40)].map(([, tracks]) => tracks), [1, 1, 1]);
});

test("the line after a column stays under the pointer: what one side gains the other gives, the nearest first", () => {
  const pulled = (by: number, { at = 0, spare = 0, shuts = false } = {}) => pull([20, 20, 20], spare, at, by, shuts);
  assert.deepEqual(pulled(5), { widths: [25, 15, 20], shut: [] });
  assert.deepEqual(pulled(10), { widths: [30, LEAST, 18], shut: [] });
  assert.deepEqual(pulled(-5, { at: 1 }), { widths: [20, 15, 25], shut: [] });
  assert.deepEqual(pulled(-12, { at: 1 }), { widths: [16, LEAST, 32], shut: [] });
  assert.deepEqual(pulled(5, { spare: 3 }), { widths: [25, 18, 20], shut: [] }, "room that nobody has goes first");
  assert.deepEqual(pulled(5, { at: 2 }), { widths: [20, 20, 20], shut: [] }, "there is nothing beyond the last one");
  assert.deepEqual(pulled(-5, { at: 2 }), { widths: [20, 20, 15], shut: [] });
});

test("pulled far enough over a column, a pointer makes it a strip; a key never does, and one always stays open", () => {
  const most = 2 * (20 - LEAST);
  assert.deepEqual(pull([20, 20, 20], 0, 0, most + LEAST / 2 - 0.1, true), { widths: [20 + most, LEAST, LEAST], shut: [] });
  assert.deepEqual(pull([20, 20, 20], 0, 0, most + LEAST / 2, true), { widths: [20 + most + LEAST - STRIP, STRIP, LEAST], shut: [1] });
  assert.deepEqual(pull([20, 20, 20], 0, 0, 100, false).shut, []);
  assert.deepEqual(pull([20, 20], 0, 1, -100, true).shut, [1]);
});

test("whatever is pulled, the room stays the same and the line goes where the pointer is, unless a column shuts", () => {
  for (let turn = 0; turn < 3000; turn += 1) {
    const from = Array.from({ length: 1 + turn % 6 }, (_, index) => LEAST + (turn * 5 + index * 11) % 23), at = turn % from.length, by = turn % 71 - 35, spare = turn % 3 ? 0 : turn % 17, last = at === from.length - 1;
    const { widths, shut } = pull(from, spare, at, by, turn % 2 > 0), sum = (list: readonly number[]) => list.reduce((all, one) => all + one, 0), before = sum(from), after = sum(widths), moved = sum(widths.slice(0, at + 1)) - sum(from.slice(0, at + 1));
    assert.ok(widths.every((width, index) => shut.includes(index) ? width === STRIP : width >= LEAST), `${from} by ${by}: ${widths}`);
    assert.ok(shut.length < from.length && after <= before + spare + 1e-9 && (last && by < 0 || after >= before - 1e-9), `${from} by ${by}: ${widths}`);
    if (!shut.length) assert.ok(moved * by >= 0 && Math.abs(moved) <= Math.abs(by) + 1e-9, `${from} by ${by}: the line went ${moved}`);
  }
});

test("every row is counted in exactly one lane across random rows, unknown lanes, duplicates and explicit empty-ID lanes", () => {
  const other = { id: "" };
  const exact = arrange(shape([{ id: "1", lane: "a" }, { id: "2", lane: "b" }, { id: "3", lane: "lost" }]), [{ id: "a" }, { id: "b" }, { id: "" }], row => row.lane, other);
  assert.deepEqual(exact.lanes.map(one => one.id), ["a", "b", ""]);
  assert.deepEqual(exact.lanes.map(one => (exact.cards.get(one.id) ?? []).reduce((sum, card) => sum + card.parts.length, 0)), [1, 1, 1]);
  let seed = 0x51a7b3d;
  const next = (max: number) => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed % max; };
  const pool = ["", "a", "b", "c", "d", "lost", "gone", "p\nq"];
  for (let round = 0; round < 1000; round += 1) {
    const laneCount = next(8), declared = Array.from({ length: laneCount }, () => ({ id: pool[next(pool.length)]! }));
    const rowCount = next(40), rows: Row[] = Array.from({ length: rowCount }, (_, i) => ({
      id: next(6) === 0 && i > 0 ? `r${next(i)}` : `r${i}`,
      lane: pool[next(pool.length)]!,
      ...next(3) === 0 ? { of: next(4) === 0 ? "missing" : `r${next(Math.max(1, rowCount))}` } : {},
    }));
    const { lanes, cards } = arrange(shape(rows), declared, row => row.lane, other);
    assert.equal(new Set(lanes.map(one => one.id)).size, lanes.length, `round ${round}: duplicate lane`);
    const parts = lanes.flatMap(one => (cards.get(one.id) ?? []).flatMap(card => card.parts));
    assert.equal(parts.length, rows.length, `round ${round}: counted ${parts.length} of ${rows.length}`);
    assert.equal(new Set(parts.map(part => part.id)).size, rows.length, `round ${round}: lost or duplicated part ID`);
  }
});
