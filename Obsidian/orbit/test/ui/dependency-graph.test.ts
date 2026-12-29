import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { depths, type CausesMap, type Depth, type MapFlow, type MapItem, type MapLine } from "../../src/shared/graph/map.ts";
import { drawWay, padOf, PORT, SPACE } from "../../src/ui/parts/dependency-graph/lines.ts";
import { namedSteps, sheetOf, type Piece, type Sheet } from "../../src/ui/parts/dependency-graph/sheet.ts";
import { LANE, openSteps, tracksOf, type Tracks } from "../../src/ui/parts/dependency-graph/tracks.ts";
import { headRun, waysOf, type Ways } from "../../src/ui/parts/dependency-graph/ways.ts";

const uglyMaps = JSON.parse(readFileSync(new URL("../shared/graph/fixtures/ugly-map.json", import.meta.url), "utf8")) as Record<Depth, CausesMap>, tag = { tags: ["graph.map"] };
const parents = new Map((JSON.parse(readFileSync(new URL("../shared/graph/fixtures/ugly.json", import.meta.url), "utf8")).tasks as { id: string; parent?: string }[]).map(task => [task.id, task.parent ?? null])), parentOf = (id: string) => parents.get(id) ?? null;
const EM = 16, ROOMS = [33, 38, 46, 53, 60, 68, 88, 120];
/** 1, 2, 3 and so on in an order that looks like chance and is the same every time. */
const dice = (seed: number) => { let now = seed * 7919 + 17; return (sides: number) => { now = (now * 1103515245 + 12345) % 2147483648; return Math.floor(now / 65536) % sides; }; };
const every = (steps: number) => Array.from({ length: steps }, (_, at) => at + 1);

type Shown = { readonly sheet: Sheet; readonly ways: Ways; readonly tracks: Tracks };
const show = (map: CausesMap, room: number, wanted = namedSteps(map)): Shown => {
  const open = openSteps(room, map.steps, wanted), sheet = sheetOf(map, open), ways = waysOf(sheet, map, parentOf);
  return { sheet, ways, tracks: tracksOf(room, sheet.steps, open, ways.beside, namedSteps(map).length === 1 && map.steps > 1) };
};
type Box = { readonly name: string; readonly left: number; readonly right: number; readonly top: number; readonly bottom: number };
/** Lays the sheet out as a page would, with rows whose heights come from chance, and gives what may not be crossed and every line as its corners. */
const layOut = ({ sheet, ways, tracks }: Shown, roll: (sides: number) => number) => {
  const below = (row: number) => { const lanes = ways.below.get(row); return SPACE + Math.max(0, (lanes ?? 1) - 1) * LANE; }, high = sheet.rows.map((_, row) => 3 + roll(9) + below(row)), tops = [0];
  for (const one of high) tops.push(tops.at(-1)! + one * EM);
  const boxes = sheet.pieces.flatMap((piece): Box[] => {
    if (piece.is === "goal" || piece.is === "ended" || piece.is === "bundle") return [];
    const run = piece.is === "frame" ? headRun(piece, ways, tracks) : piece, left = tracks.left[run.from]!, right = tracks.right[run.to]!, slim = !tracks.open.has(piece.from) && piece.is !== "frame" && piece.is !== "project" && piece.is !== "band" && piece.is !== "fault", middle = (left + right) / 2, half = Math.min(0.5, (right - left) / 2);
    return [{ name: piece.key, left: (slim ? middle - half : left + (run.from === piece.from ? piece.start * padOf(tracks, run.from) : 0)) * EM, right: (slim ? middle + half : piece.is === "band" ? left + 5 : right - (run.to === piece.to ? piece.end * padOf(tracks, run.to) : 0)) * EM, top: tops[piece.row]! + (piece.is === "project" ? 0 : (PORT - 0.8) * EM), bottom: tops[piece.row + 1]! - (below(piece.row) + piece.under * 0.5) * EM }];
  });
  const lines = ways.ways.map(way => ({ way, points: corners(drawWay(way, { em: EM, tracks, top: row => tops[row]!, below }).path) }));
  return { boxes, lines };
};
const corners = (path: string) => [...path.matchAll(/([MLQ])([\d.-]+) ([\d.-]+)/g)].map(([, , x, y]) => [Number(x), Number(y)] as const);
type Side = { readonly a: readonly [number, number]; readonly b: readonly [number, number] };
const sides = (points: readonly (readonly [number, number])[]): Side[] => points.slice(1).map((b, at) => ({ a: points[at]!, b }));
const hits = ({ a, b }: Side, box: Box) => Math.max(a[0], b[0]) > box.left + 1.5 && Math.min(a[0], b[0]) < box.right - 1.5 && Math.max(a[1], b[1]) > box.top + 1 && Math.min(a[1], b[1]) < box.bottom - 1;
/** How long two sides lie on each other. */
const along = (one: Side, other: Side) => [0, 1].reduce((most, axis) => {
  const across = 1 - axis, flat = [one.a[across], one.b[across], other.a[across], other.b[across]] as number[];
  return Math.max(...flat) - Math.min(...flat) > 1.5 ? most : Math.max(most, Math.min(Math.max(one.a[axis]!, one.b[axis]!), Math.max(other.a[axis]!, other.b[axis]!)) - Math.max(Math.min(one.a[axis]!, one.b[axis]!), Math.min(other.a[axis]!, other.b[axis]!)));
}, 0);
const wrong = (shown: Shown, roll: (sides: number) => number) => {
  const { boxes, lines } = layOut(shown, roll), found: string[] = [];
  for (const { way, points } of lines) for (const side of sides(points)) for (const box of boxes) if (hits(side, box)) found.push(`${way.key.replace("\n", " > ")} crosses ${box.name}`);
  lines.forEach(({ way, points }, at) => { for (const other of lines.slice(at + 1)) if (way.source !== other.way.source && way.target !== other.way.target) for (const one of sides(points)) for (const two of sides(other.points)) if (along(one, two) > 8) found.push(`${way.key.replace("\n", " > ")} lies on ${other.way.key.replace("\n", " > ")}`); });
  return found;
};

/** A map of chance: cards, bundles and frames in frames on free places, and lines from earlier steps to later ones. */
const chance = (seed: number): CausesMap => {
  const roll = dice(seed), steps = 3 + roll(7), ends: { key: string; from: number; to: number }[] = [];
  let count = 0;
  const flow = (from: number, to: number, depth: number): MapFlow => {
    const items: MapItem[] = [], taken: boolean[][] = [], free = (row: number, rows: number, a: number, b: number) => Array.from({ length: rows }, (_, at) => taken[row + at] ?? []).every(line => !line.slice(a, b + 1).some(Boolean));
    let high = 0;
    for (let one = 0, many = 2 + roll(5); one < many; one += 1) {
      const a = from + roll(to - from + 1), kind = roll(6), key = `t${count += 1}`, b = kind < 2 && depth < 3 ? Math.min(to, a + 1 + roll(4)) : kind === 2 && a < to ? to : a;
      const inner = kind < 2 && depth < 3 && b > a ? flow(a, b, depth + 1) : null, rows = inner ? 1 + inner.rows + (inner.anyTime.length ? 1 : 0) : kind === 2 && a < to ? 1 + roll(2) : 1;
      let row = 0;
      while (!free(row, rows, a, b)) row += 1;
      for (let at = row; at < row + rows; at += 1) { taken[at] ??= []; for (let step = a; step <= b; step += 1) taken[at]![step] = true; }
      high = Math.max(high, row + rows);
      const place = { key, from: a, to: b, row, rows };
      items.push(inner ? { ...place, is: "frame", task: key, collapsed: false, flow: inner, closed: [] } : kind === 2 && a < to ? { ...place, is: "bundle", tasks: Array.from({ length: 3 + roll(6) }, (_, at) => `${key}.${at}`) } : { ...place, is: "task", task: key });
      ends.push({ key, from: a, to: b });
    }
    return { rows: high, items, anyTime: roll(3) ? [] : Array.from({ length: 1 + roll(4) }, (_, at) => ({ task: `any${count += 1}`, collapsed: false, parts: [], closed: [] })) };
  };
  const whole = flow(1, steps, 0), lines: MapLine[] = [];
  for (let one = 0; one < ends.length * 2; one += 1) { const a = ends[roll(ends.length)]!, b = ends[roll(ends.length)]!; if (a.to < b.from) lines.push({ from: a.key, to: b.key, source: a.key, target: b.key, deciding: roll(5) === 0, late: roll(6) === 0 }); }
  return { steps, faults: [], lines, projects: [{ project: "p", anyTime: [], closed: [], groups: [{ key: "g", goals: [{ task: ends[0]!.key, row: 0, parts: { done: 0, all: 0 }, chain: [], days: null }], flow: whole }] }] };
};

test("on the hard data no line crosses a card or a name and no two lines lie on each other, at every depth and width", tag, () => {
  for (const depth of depths) for (const room of ROOMS) for (let first = 1; first <= 9; first += 1) assert.deepEqual(wrong(show(uglyMaps[depth], room, [first, 1, ...every(9)].filter(step => namedSteps(uglyMaps[depth]).includes(step))), dice(first)), [], `${depth} at ${room} from step ${first}`);
});

test("on 300 maps of chance no line crosses a card or a name and no two lines lie on each other", tag, () => {
  for (let seed = 1; seed <= 300; seed += 1) { const map = chance(seed); assert.deepEqual(wrong(show(map, ROOMS[seed % ROOMS.length]!), dice(seed)), [], `map ${seed}`); }
});

const holds = (piece: Piece): readonly string[] => piece.is === "card" ? [piece.task] : piece.is === "marks" ? piece.tasks : [];
const wanted = (flow: MapFlow): string[] => [...flow.anyTime.flatMap(function all({ task, parts }): string[] { return parts.length ? parts.flatMap(all) : [task]; }), ...flow.items.flatMap(item => item.is === "frame" ? wanted(item.flow) : item.is === "task" ? [item.task] : item.is === "outside" ? [] : [...item.tasks])];
test("the sheet holds every open task once, and no two things stand in one place", tag, () => {
  const maps = [...depths.map(depth => uglyMaps[depth]), ...Array.from({ length: 60 }, (_, seed) => chance(seed + 1))];
  for (const map of maps) for (const room of ROOMS) {
    const { sheet } = show(map, room), all = map.projects.flatMap(({ groups, anyTime }) => [...groups.flatMap(({ flow }) => wanted(flow)), ...wanted({ rows: 0, items: [], anyTime })]);
    assert.deepEqual(sheet.pieces.flatMap(holds).sort(), all.sort());
    assert.equal(sheet.counts.reduce((sum, count) => sum + count, 0), all.length);
    const taken = new Map<string, string>();
    for (const piece of sheet.pieces) if (piece.is !== "bundle" && piece.is !== "band") for (let step = piece.from; step <= piece.to; step += 1) { const cell: string = `${piece.row} ${step}`; assert.equal(taken.get(cell), undefined, `${piece.key} and ${taken.get(cell)}`); taken.set(cell, piece.key); }
    assert.equal(new Set(sheet.rows).size, sheet.rows.length);
  }
});

test("as many steps stand open as have room for a name, what can be done now among them, and the picture is as wide as its place", tag, () => {
  const wide = (room: number, first = 1, steps = 9) => { const open = openSteps(room, steps, [first, 1, ...every(steps)]), tracks = tracksOf(room, steps, open, []); return { open: [...open].sort((a, b) => a - b), tracks }; };
  assert.deepEqual([wide(90).open, wide(68).open, wide(47.5).open, wide(33).open], [[1, 2, 3, 4, 5], [1, 2, 3], [1, 2], [1]]);
  assert.deepEqual([wide(90, 7).open, wide(47.5, 9).open, wide(33, 9).open], [[1, 2, 3, 4, 7], [1, 9], [9]]);
  for (const room of ROOMS) for (const steps of [1, 2, 4, 9, 37]) {
    const { open, tracks } = wide(room, 1, steps), widths = tracks.left.map((left, at) => tracks.right[at]! - left), slim = widths.filter((_, at) => at > 0 && at <= steps && !open.includes(at)).reduce((sum, one) => sum + one, 0);
    assert.ok(Math.abs(tracks.right.at(-1)! - room) < 0.01, `${steps} steps at ${room} end at ${tracks.right.at(-1)}`);
    assert.ok(slim <= room * 0.42 + 0.01);
    for (const step of open) assert.ok(widths[step]! <= 20.63 && (open.length === 1 || widths[step]! >= 10.99), `step ${step} of ${steps} is ${widths[step]} wide at ${room}`);
  }
});
