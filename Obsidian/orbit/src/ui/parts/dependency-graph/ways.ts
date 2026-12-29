import type { CausesMap, MapLine } from "../../../shared/graph/map.ts";
import type { Area, Piece, Sheet } from "./sheet.ts";

/** A height on the sheet: `row` is where the names of this row stand, `row + 0.5` the space below it. */
type Level = number;
/** Up or down in the space after a step, on a lane of its own. */
export interface Turn { readonly gap: number; readonly from: Level; readonly to: Level; lane: number; of: number }
export interface Way {
  readonly key: string;
  readonly source: Piece;
  readonly target: Piece;
  /** The relations for which it stands: a bundle and what is collapsed share one line, and on a chain through marks there is none. */
  readonly lines: readonly MapLine[];
  readonly deciding: boolean;
  readonly late: boolean;
  readonly turns: readonly Turn[];
  /** Below which row it goes past other steps, and on which lane there. */
  readonly run: { readonly level: Level; lane: number; of: number } | null;
}
export interface Ways {
  readonly ways: readonly Way[];
  /** How many lanes the space after each step has to hold, and the one below each row. */
  readonly beside: readonly number[];
  readonly below: ReadonlyMap<number, number>;
  /** After which steps lines go up or down across a row: a name there has to end before them. */
  readonly crossed: ReadonlyMap<number, ReadonlySet<number>>;
}

const DETOUR = 8, NEVER = 1000, CROWD = 20, SIGN = 3;
const inside = (area: Area, row: number, step: number) => area.row <= row && area.last >= row && area.from <= step && area.to >= step;
const within = (at: number, a: number, b: number) => at > Math.min(a, b) && at < Math.max(a, b);
/** The space of what goes up and down belongs to its source where it begins, else to its target: so lines part from one trunk and meet at one arrow. */
interface Trunk { readonly turns: Turn[]; readonly low: number; readonly high: number; readonly wide: number }

/**
 * Finds the way of every line before the page is laid out. Up and down it goes only in the space after a step, across only through free places of a row
 * or in the space below one, and no two lines of different tasks share a lane. So whatever the heights will be, no line crosses a card or a name.
 */
export function waysOf(sheet: Sheet, map: CausesMap, parentOf: (task: string) => string | null): Ways {
  const { steps, places, tasks, pieces, rows } = sheet, wide = steps + 2, full = new Uint8Array(rows.length * wide), tight = new Uint8Array(rows.length * wide), taken = new Map<number, Way[]>();
  for (const piece of pieces) {
    if (piece.is === "goal") continue;
    const high = piece.is === "frame" ? piece.row : piece.last;
    for (let row = piece.row; row <= high; row += 1) for (let step = piece.from; step <= piece.to; step += 1) {
      full[row * wide + step] = 1;
      if (piece.is === "bundle" && step < piece.to) tight[row * wide + step] = 1;
    }
  }
  const frames = pieces.filter(piece => piece.is === "frame"), boxes = pieces.filter(piece => piece.is === "bundle");

  const holder = (piece: Piece | undefined) => piece?.is === "card" && piece.box !== null ? places.get(piece.box) : piece;
  /** What is collapsed is met where the task stands among its marks, or a part of it. */
  const endOf = (key: string, task: string) => {
    const piece = holder(places.get(key));
    if (piece?.is !== "frame" || !piece.collapsed) return piece;
    const mark = tasks.get(task);
    if (mark?.is === "marks") return mark;
    const partOf = (id: string) => { const seen = new Set<string>(); for (let up = parentOf(id); up !== null && !seen.has(up); up = parentOf(up)) { if (up === task) return true; seen.add(up); } return false; };
    return pieces.find(one => one.is === "marks" && one.within === piece.task && one.tasks.some(partOf)) ?? piece;
  };
  const joined = new Map<string, { readonly source: Piece; readonly target: Piece; readonly lines: MapLine[]; chain: boolean }>();
  const join = (source: Piece | undefined, target: Piece | undefined, line: MapLine | null) => {
    if (!source || !target || source.to >= target.from) return;
    const key = `${source.key}\n${target.key}`, one = joined.get(key) ?? { source, target, lines: [], chain: false };
    joined.set(key, one);
    if (line) one.lines.push(line); else one.chain = true;
  };
  for (const line of map.lines) join(endOf(line.source, line.from), endOf(line.target, line.to), line);
  for (const { goal, ...end } of pieces.filter(piece => piece.is === "goal")) {
    for (const [at, task] of goal.chain.entries()) if (at > 0) join(holder(tasks.get(goal.chain[at - 1]!)), holder(tasks.get(task)), null);
    join(holder((goal.chain.length > 1 ? tasks.get(goal.chain.at(-1)!) : undefined) ?? tasks.get(goal.task)), { goal, ...end }, null);
  }

  const free = (level: Level, one: { readonly source: Piece; readonly target: Piece }) => {
    const { source, target } = one, row = Math.floor(level), between = row !== level;
    for (let step = source.to + 1; step < target.from; step += 1) {
      const cell = row * wide + step;
      if (between ? boxes.some(box => inside(box, row, step) && inside(box, row + 1, step)) : full[cell] || taken.get(cell)?.some(way => way.source !== source && way.target !== target)) return false;
    }
    return true;
  };
  const price = (level: Level, { source, target }: { readonly source: Piece; readonly target: Piece }) => {
    let sum = Math.abs(level - source.row) + Math.abs(level - target.row) + (level === source.row || level === target.row ? 0 : 0.6);
    for (const [gap, end] of [[source.to, source.row], [target.from - 1, target.row]] as const) for (let row = Math.ceil(Math.min(level, end)); row <= Math.max(level, end); row += 1) if (row !== end && tight[row * wide + gap]) sum += CROWD;
    if (level % 1) for (const frame of frames) if (frame.row <= level && frame.last > level && frame.from < target.from && frame.to > source.to && !inside(frame, source.row, source.from) && !inside(frame, target.row, target.from)) sum += 1.5;
    return sum;
  };
  const ways = [...joined.values()].map(({ source, target, lines, chain }) => ({ source, target, lines, deciding: chain || lines.some(line => line.deciding), late: lines.length > 0 && lines.every(line => line.late) }))
    .sort((a, b) => Number(b.deciding) - Number(a.deciding) || a.target.from - a.source.to - (b.target.from - b.source.to))
    .map((one): Way => {
      const { source, target } = one, turn = (gap: number, from: Level, to: Level): Turn[] => from === to ? [] : [{ gap, from, to, lane: 0, of: 1 }], key = `${source.key}\n${target.key}`;
      if (target.from - source.to === 1) return { ...one, key, turns: turn(source.to, source.row, target.row), run: null };
      const low = Math.min(source.row, target.row), high = Math.max(source.row, target.row), tries = [source.row, target.row];
      for (let row = Math.max(0, low - DETOUR); row <= Math.min(rows.length - 1, high + DETOUR); row += 1) tries.push(row + 0.5);
      let level = high + 0.5, best = NEVER;
      for (const at of new Set(tries)) { const cost = price(at, one); if (cost < best && free(at, one)) { best = cost; level = at; } }
      const way: Way = { ...one, key, turns: [...turn(source.to, source.row, level), ...turn(target.from - 1, level, target.row)], run: { level, lane: 0, of: 1 } };
      if (level % 1 === 0) for (let step = source.to + 1; step < target.from; step += 1) { const cell = level * wide + step; taken.set(cell, [...taken.get(cell) ?? [], way]); }
      return way;
    });

  const beside = Array.from({ length: steps + 1 }, () => 0), below = new Map<number, number>(), crossed = new Map<number, Set<number>>();
  const byGap = new Map<number, Map<string, Turn[]>>(), signed = new Set<Turn>();
  for (const way of ways) for (const [at, turn] of way.turns.entries()) {
    const trunks = byGap.get(turn.gap) ?? new Map<string, Turn[]>(), name = at === 0 && turn.gap === way.source.to ? `from ${way.source.key}` : `to ${way.target.key}`;
    byGap.set(turn.gap, trunks.set(name, [...trunks.get(name) ?? [], turn]));
    if (way.late && at === way.turns.length - 1) signed.add(turn);
    for (let row = Math.floor(Math.min(turn.from, turn.to)) + 1; row < Math.max(turn.from, turn.to); row += 1) crossed.set(row, (crossed.get(row) ?? new Set()).add(turn.gap));
  }
  for (const [gap, trunks] of byGap) {
    const all = [...trunks.values()].map((turns): Trunk => ({ turns, low: Math.min(...turns.map(turn => Math.min(turn.from, turn.to))), high: Math.max(...turns.map(turn => Math.max(turn.from, turn.to))), wide: turns.some(turn => signed.has(turn)) ? SIGN : 1 }));
    beside[gap] = layLanes(inOrder(all));
  }
  const byRow = new Map<number, Map<string, Way[]>>();
  for (const way of ways) if (way.run && way.run.level % 1) { const row = Math.floor(way.run.level), runs = byRow.get(row) ?? new Map<string, Way[]>(); byRow.set(row, runs.set(way.source.key, [...runs.get(way.source.key) ?? [], way])); }
  for (const [row, runs] of byRow) {
    const lanes: number[] = [], all = [...runs.values()].map(list => ({ list, from: list[0]!.source.to, to: Math.max(...list.map(way => way.target.from)), from_: list.reduce((sum, way) => sum + way.source.row + way.target.row, 0) / list.length })).sort((a, b) => a.from_ - b.from_ || a.from - b.from);
    for (const { list, from, to } of all) { let lane = lanes.findIndex(end => end <= from); if (lane < 0) lane = lanes.length; lanes[lane] = to; for (const way of list) way.run!.lane = lane; }
    for (const { list } of all) for (const way of list) way.run!.of = lanes.length;
    below.set(row, lanes.length);
  }
  return { ways, beside, below, crossed };
}

/** How often two trunks cross when the first one lies on the left. Where one ends at the height at which the other begins, they would look like one line: that never stands. */
const crossings = (a: Trunk, b: Trunk) => {
  let count = 0;
  for (const one of a.turns) for (const other of b.turns) {
    if (within(other.from, one.from, one.to)) count += 1;
    if (within(one.to, other.from, other.to)) count += 1;
    if (one.to === other.from) count += CROWD;
  }
  return count;
};
const meet = (a: Trunk, b: Trunk) => a.low <= b.high && b.low <= a.high;
/** Neighbours change places as long as that saves a crossing. */
function inOrder(trunks: Trunk[]): Trunk[] {
  const up = (trunk: Trunk) => trunk.turns[0]!.to < trunk.turns[0]!.from, list = trunks.sort((a, b) => Number(up(b)) - Number(up(a)) || (up(a) ? a.low - b.low : b.low - a.low));
  for (let round = 0, moved = true; moved && round < list.length; round += 1) {
    moved = false;
    for (let at = 1; at < list.length; at += 1) {
      const a = list[at - 1]!, b = list[at]!;
      if (meet(a, b) && crossings(b, a) < crossings(a, b)) { list[at - 1] = b; list[at] = a; moved = true; }
    }
  }
  return list;
}
/** Every trunk lies right of all that it meets before it; those that lie together stand in the middle of the space. Gives how many lanes that takes. */
function layLanes(list: readonly Trunk[]): number {
  const ends: number[] = [];
  list.forEach((trunk, at) => { ends[at] = list.slice(0, at).reduce((most, other, index) => meet(other, trunk) ? Math.max(most, ends[index]!) : most, 0) + trunk.wide; });
  let high = -1, together: Trunk[] = [];
  const center = () => { const of = Math.max(...together.map(trunk => ends[list.indexOf(trunk)]!)); for (const trunk of together) for (const turn of trunk.turns) { turn.lane = ends[list.indexOf(trunk)]! - (trunk.wide + 1) / 2; turn.of = of; } };
  for (const trunk of [...list].sort((a, b) => a.low - b.low)) {
    if (together.length && trunk.low > high) { center(); together = []; }
    together.push(trunk);
    high = Math.max(high, trunk.high);
  }
  if (together.length) center();
  return Math.max(0, ...ends);
}
