import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { CausesMap, MapItem, MapLine } from "../../src/shared/graph/map.ts";
import { drawWay, PORT, SPACE, type Drawn } from "../../src/ui/parts/dependency-graph/lines.ts";
import { columnsOf, sheetOf, unsaid, type Sheet } from "../../src/ui/parts/dependency-graph/sheet.ts";
import { LANE, layTracks, openColumns, type Tracks } from "../../src/ui/parts/dependency-graph/tracks.ts";
import { waysOf, type Way, type Ways } from "../../src/ui/parts/dependency-graph/ways.ts";

const hard = (JSON.parse(readFileSync(new URL("../shared/graph/fixtures/ugly-map.json", import.meta.url), "utf8")) as { readonly maps: Readonly<Record<string, CausesMap>> }).maps, handbook = hard["U-001"]!, tag = { tags: ["graph.map"] };
const EM = 16, ROOMS = [32.5, 36, 41, 47.5, 54, 68, 88, 130], WORD = 6;
/** 1, 2, 3 and so on in an order that looks like chance and is the same every time. */
const dice = (seed: number) => { let now = seed * 7919 + 17; return (sides: number) => { now = (now * 1103515245 + 12345) % 2147483648; return Math.floor(now / 65536) % sides; }; };

type Shown = { readonly open: ReadonlySet<number>; readonly sheet: Sheet; readonly ways: Ways; readonly tracks: Tracks };
/** What stands on the page when somebody looks at this column. */
const show = (map: CausesMap, room: number, at = 0): Shown => {
  const last = columnsOf(map.items) - 1, near = Array.from({ length: last + 1 }, (_, column) => column).sort((a, b) => Math.abs(a - at) - Math.abs(b - at) || b - a), open = openColumns(room, last + 1, [at, 0, last, ...near]), sheet = sheetOf(map, open), ways = waysOf(sheet, map.lines);
  return { open, sheet, ways, tracks: layTracks(room, sheet.tracks, ways.beside, WORD) };
};
type Box = { readonly name: string; readonly left: number; readonly right: number; readonly top: number; readonly bottom: number };
/** Lays the sheet out as a page would, with rows whose heights come from chance. */
const layOut = ({ sheet, ways, tracks }: Shown, roll: (sides: number) => number) => {
  const below = (row: number) => SPACE + Math.max(0, (ways.below.get(row) ?? 1) - 1) * LANE, tops = [0];
  for (const row of sheet.rows.keys()) tops.push(tops.at(-1)! + (3 + roll(9) + below(row)) * EM);
  const boxes = sheet.pieces.map(({ key, is, row, track }): Box => ({ name: key, left: tracks.left[track]! * EM, right: tracks.right[track]! * EM, top: tops[row]! + (is === "word" ? (PORT - 0.8) * EM : 0), bottom: is === "word" ? tops[row]! + (PORT + 0.8) * EM : tops[row + 1]! - below(row) * EM }));
  return { boxes, lines: ways.ways.map(way => { const drawn = drawWay(way, { em: EM, tracks, top: row => tops[row]!, below }, ways.ways); return { way, drawn, sides: sides(corners(drawn.path)) }; }) };
};
const corners = (path: string) => [...path.matchAll(/([MLQ])([\d.-]+) ([\d.-]+)/g)].map(([, , x, y]) => [Number(x), Number(y)] as const);
type Side = { readonly a: readonly [number, number]; readonly b: readonly [number, number] };
const sides = (points: readonly (readonly [number, number])[]): Side[] => points.slice(1).map((b, at) => ({ a: points[at]!, b }));
const hits = ({ a, b }: Side, box: Omit<Box, "name">) => Math.max(a[0], b[0]) > box.left + 1.5 && Math.min(a[0], b[0]) < box.right - 1.5 && Math.max(a[1], b[1]) > box.top + 1 && Math.min(a[1], b[1]) < box.bottom - 1;
/** How long two sides lie on each other. */
const along = (one: Side, other: Side) => [0, 1].reduce((most, axis) => {
  const across = 1 - axis, flat = [one.a[across], one.b[across], other.a[across], other.b[across]] as number[];
  return Math.max(...flat) - Math.min(...flat) > 1.5 ? most : Math.max(most, Math.min(Math.max(one.a[axis]!, one.b[axis]!), Math.max(other.a[axis]!, other.b[axis]!)) - Math.max(Math.min(one.a[axis]!, one.b[axis]!), Math.min(other.a[axis]!, other.b[axis]!)));
}, 0);
const signBox = ({ sign }: Drawn): Omit<Box, "name"> | null => sign && { left: sign[0] - 9, right: sign[0] + 9, top: sign[1] - 9, bottom: sign[1] + 9 };
const said = (way: Way) => way.key.replaceAll("\n", " > ");
/** Lines that share a source, a goal or a lane are drawn as one line there; they may lie on each other. */
const kin = (a: Way, b: Way) => a.source.key === b.source.key || a.target.key === b.target.key
  || a.turns.some(t => b.turns.some(u => t.gap === u.gap && t.lane === u.lane))
  || Boolean(a.run && b.run && a.run.level === b.run.level && a.run.level % 1 !== 0 && a.run.lane === b.run.lane);
const wrong = (shown: Shown, roll: (sides: number) => number) => {
  const { boxes, lines } = layOut(shown, roll), found: string[] = [];
  if (Math.max(0, ...shown.ways.beside, ...shown.ways.below.values()) > 3) found.push(`more than three lanes: ${Math.max(0, ...shown.ways.beside, ...shown.ways.below.values())}`);
  lines.forEach(({ way, drawn, sides }, at) => {
    const sign = signBox(drawn);
    for (const side of sides) {
      if (Math.abs(side.a[0] - side.b[0]) > 0.5 && Math.abs(side.a[1] - side.b[1]) > 0.5) found.push(`${said(way)} bends at no right angle`);
      for (const box of boxes) if (hits(side, box)) found.push(`${said(way)} crosses ${box.name}`);
    }
    for (const other of lines.slice(at + 1)) if (!kin(way, other.way)) for (const one of sides) for (const two of other.sides) if (along(one, two) > 8) found.push(`${said(way)} lies on ${said(other.way)}`);
    if (way.late && !sign) found.push(`${said(way)} is late without a sign`);
    if (sign) for (const box of boxes) if (sign.right > box.left + 1 && sign.left < box.right - 1 && sign.bottom > box.top + 1 && sign.top < box.bottom - 1) found.push(`the sign of ${said(way)} lies on ${box.name}`);
    if (sign) for (const other of lines) if (other.way !== way && !kin(way, other.way) && other.sides.some(side => hits(side, sign))) found.push(`the sign of ${said(way)} lies on ${said(other.way)}`);
  });
  return found;
};

/** A way of chance: cards on free places of each step, lines to later steps, and whatever leads nowhere leads to the goal. */
const chance = (seed: number): CausesMap => {
  const roll = dice(seed), columns = 2 + roll(8), items: MapItem[] = [], lines: MapLine[] = [];
  for (let column = 0; column < columns; column += 1) {
    const taken = new Set<number>();
    for (let one = 0, many = 1 + roll(4); one < many; one += 1) {
      let row = roll(5);
      while (taken.has(row)) row += 1;
      taken.add(row);
      const key = `t${column}.${row}`, kind = roll(6), place = { key, step: column + 1, column, row, outside: false, late: roll(7) === 0 };
      items.push(kind === 0 ? { ...place, is: "parent", task: key, parts: { done: 0, all: 3 } } : kind === 1 ? { ...place, is: "more", tasks: [`${key}.a`, `${key}.b`, `${key}.c`] } : { ...place, is: "task", task: key });
    }
  }
  const goal = { key: "goal", step: columns + 1, column: columns, row: roll(3), outside: false, late: false, is: "goal", task: "goal" } as const;
  for (const item of items) for (let one = 0, many = 1 + roll(3); one < many; one += 1) {
    const later = items.filter(other => other.column > item.column), target = later.length && roll(5) ? later[roll(later.length)]! : goal;
    if (!lines.some(line => line.source === item.key && line.target === target.key)) lines.push({ from: item.key, to: target.key, source: item.key, target: target.key, deciding: roll(5) === 0, late: roll(5) === 0 });
  }
  return { goal: { task: "goal", project: null, due: null, steps: columns, now: 1, parts: { done: 0, all: 0 }, days: null, late: false }, items: [...items, goal], lines, chain: [], closed: [], faults: [] };
};

test("on the hard data no line crosses a card or a word, no two lie on each other and every sign stands free, at every width and wherever one looks", tag, () => {
  for (const [name, map] of Object.entries(hard)) for (const room of ROOMS) for (let at = 0; at < columnsOf(map.items); at += 1) assert.deepEqual(wrong(show(map, room, at), dice(at + 1)), [], `${name} at ${room} from column ${at}`);
});

test("on 300 ways of chance no line crosses a card or a word, no two lie on each other and every sign stands free", tag, () => {
  for (let seed = 1; seed <= 300; seed += 1) { const map = chance(seed), roll = dice(seed); assert.deepEqual(wrong(show(map, ROOMS[seed % ROOMS.length]!, roll(columnsOf(map.items))), roll), [], `way ${seed}`); }
});

test("lines that lead to the same card share one lane and height, and never more than three lanes stand between two columns", tag, () => {
  const item = (key: string, column: number, row: number, is: "task" | "goal" = "task"): MapItem => ({ is, task: key, key, step: column + 1, column, row, outside: false, late: false }), line = (source: string, target: string): MapLine => ({ source, target, from: source, to: target, deciding: false, late: false });
  const many = Array.from({ length: 7 }, (_, row) => item(`a${row}`, 0, row)), sheet = sheetOf({ items: [...many, item("goal", 1, 0, "goal")], lines: [] }, new Set([0, 1]));
  assert.deepEqual(waysOf(sheet, many.map(({ key }) => line(key, "goal"))).beside, [1]);
  const both = sheetOf({ items: [...many, item("b", 1, 1), item("goal", 1, 0, "goal")], lines: [] }, new Set([0, 1]));
  assert.deepEqual(waysOf(both, many.flatMap(({ key }) => [line(key, "goal"), line(key, "b")])).beside, [1], "one bus for both cards, branching only where the lines part");
  const far = sheetOf({ items: [...many, { is: "goal", task: "goal", key: "goal", step: 3, column: 2, row: 0, outside: false, late: false }], lines: [] }, new Set([0, 1, 2]));
  const merged = waysOf(far, many.map(({ key }) => line(key, "goal")));
  assert.deepEqual(merged.beside, [1, 0], "lines to one goal share one lane where they part, and come in on the goal's row");
  assert.equal(new Set(merged.ways.map(way => way.run!.level)).size, 1, "and one height on the way to it");
  const targets = Array.from({ length: 6 }, (_, row) => item(`t${row}`, 2, row)), sheet2 = sheetOf({ items: [...many, ...targets, item("goal", 3, 0, "goal")], lines: [] }, new Set([0, 1, 2, 3]));
  const bundled = waysOf(sheet2, many.flatMap(({ key }) => targets.map(target => line(key, target.key))));
  assert.ok(Math.max(...bundled.beside) <= 3, `six goals between two columns still stand on at most three lanes: ${bundled.beside}`);
});

test("every item of the way stands there once, as a card or behind one word, and no two things in one place", tag, () => {
  for (const map of [...Object.values(hard), ...Array.from({ length: 60 }, (_, seed) => chance(seed + 1))]) for (const room of ROOMS) {
    const { sheet, open } = show(map, room), held = sheet.pieces.flatMap(piece => piece.is === "card" ? [piece.item.key] : piece.items.map(item => item.key));
    assert.deepEqual(held.sort(), map.items.map(item => item.key).sort());
    assert.equal(new Set(sheet.pieces.map(({ row, track }) => `${row} ${track}`)).size, sheet.pieces.length);
    assert.equal(new Set(sheet.rows).size, sheet.rows.length);
    for (const [key, piece] of sheet.places) assert.equal(piece.is === "card", open.has(map.items.find(item => item.key === key)!.column), key);
  }
});

test("what can be done now and the goal stand there at every width, the columns farthest from what one looks at give way first, and what gave way says how many steps it is", tag, () => {
  const at = (room: number, look = 0) => { const { open, sheet } = show(handbook, room, look); return [[...open].sort((a, b) => a - b), sheet.pieces.flatMap(piece => piece.is === "word" ? [piece.steps] : [])]; };
  assert.deepEqual([at(140), at(88), at(47.5), at(32.5)], [[[0, 1, 2, 3, 4, 5, 6, 7, 8, 9], []], [[0, 1, 2, 3, 4, 9], [4]], [[0, 1, 9], [7]], [[0, 9], [8]]]);
  assert.deepEqual([at(88, 5), at(48, 5), at(88, 9)], [[[0, 4, 5, 6, 9], [3, 2]], [[0, 5, 9], [4, 3]], [[0, 5, 6, 7, 8, 9], [4]]]);
  assert.deepEqual(at(32.5, 5), [[0, 5], [4, 3]], "with room for two names the title still says the goal");
});

test("each contradiction is said once: on the line between the two, else on the word that hides both, else on the day itself", tag, () => {
  const said = (room: number, look = 0) => { const { sheet, ways } = show(handbook, room, look); return { lines: ways.ways.filter(way => way.late).map(way => way.lines.filter(line => line.late).map(line => line.to).join()).sort(), words: sheet.pieces.flatMap(piece => piece.is === "word" ? [piece.late] : []) }; };
  assert.deepEqual([...unsaid(handbook.items, handbook.lines)], ["U-002"], "a parent that is due before its own part has no line that says so");
  assert.deepEqual([said(88), said(47.5), said(32.5)], [{ lines: ["U-001", "U-008"], words: [false] }, { lines: ["U-001", "U-008"], words: [false] }, { lines: ["U-001"], words: [true] }]);
});

test("the way is never wider than its place, and an open column has room for a name", tag, () => {
  for (const map of [...Object.values(hard), ...Array.from({ length: 60 }, (_, seed) => chance(seed + 1))]) for (const room of ROOMS) {
    const { tracks, open, ways } = show(map, room), lanes = Math.max(0, ...ways.beside);
    assert.ok(tracks.right.at(-1)! <= room + 0.01, `${tracks.right.at(-1)} of ${room}`);
    for (const [at, track] of tracks.all.entries()) if (track.open) { const wide = tracks.right[at]! - tracks.left[at]!; assert.ok(wide <= 20.63 && (open.size === 1 || lanes > 3 || wide >= 9.5), `column ${track.from} is ${wide} wide at ${room}`); }
  }
});
