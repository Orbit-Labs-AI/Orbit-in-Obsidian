import type { MapLine } from "../../../shared/graph/map.ts";
import type { Piece, Sheet } from "./sheet.ts";

/** A height on the sheet: `row` is where the names of this row stand, `row + 0.5` the space below it. */
type Level = number;
/** Up or down in the space after a column, on a lane of its own. */
export interface Turn { readonly gap: number; readonly from: Level; readonly to: Level; lane: number; of: number }
export interface Way {
  readonly key: string;
  readonly source: Piece;
  readonly target: Piece;
  /** The relations for which it stands: more than one where it begins or ends at a word. */
  readonly lines: readonly MapLine[];
  readonly deciding: boolean;
  readonly late: boolean;
  readonly turns: readonly Turn[];
  /** At which height it goes past other columns, and on which lane when that is below a row. */
  readonly run: { readonly level: Level; lane: number; of: number } | null;
  /** Where the sign of a late line stands that goes straight on: a lane of its own in the first space, behind the lines that part before it and in front of those that join it. */
  readonly sign: Turn | null;
}
export interface Ways {
  readonly ways: readonly Way[];
  /** How many lanes the space after each column has to hold, and the one below each row. */
  readonly beside: readonly number[];
  readonly below: ReadonlyMap<number, number>;
}

const DETOUR = 8, NEVER = 1000, CROWD = 20, SIGN = 3.5, ROUNDS = 12;
const within = (at: number, a: number, b: number) => at > Math.min(a, b) && at < Math.max(a, b);
/** What goes up and down in one space belongs together by its source or by its target, whichever joins more lines there: so lines part from one trunk or meet at one arrow, and few lanes hold many lines. One that is too late goes alone, since its sign speaks of no other. */
interface Trunk { readonly turns: readonly Turn[]; readonly ways: readonly Way[]; readonly low: number; readonly high: number; readonly wide: number }

/**
 * Finds the way of every line before the page is laid out. Up and down it goes only in the space after a column, across only through free places of a row
 * or in the space below one, and no two lines of different tasks share a lane. So whatever the heights will be, no line crosses a card.
 */
export function waysOf({ tracks, places, pieces, rows }: Sheet, lines: readonly MapLine[]): Ways {
  const wide = tracks.length, full = new Set(pieces.map(({ row, track }) => row * wide + track)), taken = new Map<number, Way[]>();
  const joined = new Map<string, { readonly key: string; readonly source: Piece; readonly target: Piece; readonly lines: MapLine[] }>();
  for (const line of lines) {
    const source = places.get(line.source), target = places.get(line.target);
    if (!source || !target || source.track >= target.track) continue;
    const key = `${source.key}\n${target.key}`, one = joined.get(key) ?? { key, source, target, lines: [] };
    one.lines.push(line);
    joined.set(key, one);
  }

  /** A late line shares no row with another one, since its sign stands on it. */
  const free = (level: Level, { source, target, late }: Pick<Way, "source" | "target" | "late">) => {
    if (level % 1) return true;
    for (let track = source.track + 1; track < target.track; track += 1) { const cell = level * wide + track; if (full.has(cell) || taken.get(cell)?.some(way => way.late || late || way.source !== source && way.target !== target)) return false; }
    return true;
  };
  const price = (level: Level, { source, target }: Pick<Way, "source" | "target">) => Math.abs(level - source.row) + Math.abs(level - target.row) + (level === source.row || level === target.row ? 0 : 0.6);
  const wanted = [...joined.values()].map(one => ({ ...one, deciding: one.lines.some(line => line.deciding), late: one.lines.some(line => line.late) }))
    .sort((a, b) => Number(b.deciding) - Number(a.deciding) || a.target.track - a.source.track - (b.target.track - b.source.track));
  const signOf = ({ late, source, target }: Pick<Way, "late" | "source" | "target">, level: Level): Turn | null => late && source.row === target.row && level === source.row ? { gap: source.track, from: level, to: level, lane: 0, of: 1 } : null;
  /** Loose lines never go along the names of a row, so that they can part from their source and meet their target on two lanes. */
  const route = (loose: ReadonlySet<string>): Way[] => {
    taken.clear();
    return wanted.map((one): Way => {
      const { key, source, target } = one, turn = (gap: number, from: Level, to: Level): Turn[] => from === to ? [] : [{ gap, from, to, lane: 0, of: 1 }], bound = !loose.has(key), next = target.track - source.track === 1;
      if (next && (bound || source.row === target.row)) return { ...one, turns: turn(source.track, source.row, target.row), run: null, sign: signOf(one, source.row) };
      const low = Math.min(source.row, target.row), high = Math.max(source.row, target.row), tries = bound ? [source.row, target.row] : [];
      let level = next ? target.row + (target.row > source.row ? -0.5 : 0.5) : high + 0.5, best = NEVER;
      if (!next) for (let row = Math.max(0, low - DETOUR); row <= Math.min(rows.length - 1, high + DETOUR); row += 1) tries.push(row + 0.5);
      for (const at of new Set(tries)) { const cost = price(at, one); if (cost < best && free(at, one)) { best = cost; level = at; } }
      const way: Way = { ...one, turns: [...turn(source.track, source.row, level), ...turn(target.track - 1, level, target.row)], run: { level, lane: 0, of: 1 }, sign: signOf(one, level) };
      if (level % 1 === 0) for (let track = source.track + 1; track < target.track; track += 1) { const cell = level * wide + track; taken.set(cell, [...taken.get(cell) ?? [], way]); }
      return way;
    });
  };
  const loose = new Set<string>();
  let ways = route(loose), trunks = trunksOf(ways);
  for (let round = 0; round < ROUNDS; round += 1) {
    const found = [...trunks.values()].flatMap(circles);
    if (!found.length) break;
    for (const way of found) loose.add(way.key);
    ways = route(loose);
    trunks = trunksOf(ways);
  }

  const beside = Array.from({ length: Math.max(0, wide - 1) }, () => 0), below = new Map<number, number>(), byRow = new Map<number, Map<string, Way[]>>();
  for (const [gap, list] of trunks) beside[gap] = layLanes(inOrder(list));
  for (const way of ways) if (way.run && way.run.level % 1) { const row = Math.floor(way.run.level), runs = byRow.get(row) ?? new Map<string, Way[]>(); byRow.set(row, runs.set(way.source.key, [...runs.get(way.source.key) ?? [], way])); }
  for (const [row, runs] of byRow) {
    const lanes: number[] = [], all = [...runs.values()].map(list => ({ list, from: list[0]!.source.track, to: Math.max(...list.map(way => way.target.track)), high: list.reduce((sum, way) => sum + way.source.row + way.target.row, 0) / list.length })).sort((a, b) => a.high - b.high || a.from - b.from);
    for (const { list, from, to } of all) { let lane = lanes.findIndex(end => end <= from); if (lane < 0) lane = lanes.length; lanes[lane] = to; for (const way of list) way.run!.lane = lane; }
    for (const { list } of all) for (const way of list) way.run!.of = lanes.length;
    below.set(row, lanes.length);
  }
  return { ways, beside, below };
}

function trunksOf(ways: readonly Way[]): ReadonlyMap<number, readonly Trunk[]> {
  type One = { readonly turn: Turn; readonly way: Way; readonly signed: boolean; readonly names: readonly string[] };
  const found = new Map<number, One[]>();
  for (const way of ways) (way.sign ? [way.sign] : way.turns).forEach((turn, at, all) => {
    const from = turn.gap === way.source.track && at === 0, names = way.late ? [`${at} ${way.key}`] : [...from ? [`from ${way.source.key}`] : [], ...!from || turn.to === way.target.row ? [`to ${way.target.key}`] : []];
    found.set(turn.gap, [...found.get(turn.gap) ?? [], { turn, way, signed: way.late && at === all.length - 1, names }]);
  });
  const gaps = new Map([...found].map(([gap, all]) => {
    const list = new Map<string, One[]>();
    for (let left: readonly One[] = all; left.length;) {
      const many = new Map<string, number>();
      for (const { names } of left) for (const name of names) many.set(name, (many.get(name) ?? 0) + 1);
      const [most] = left.flatMap(one => one.names).reduce<readonly [string, number]>((best, name) => many.get(name)! > best[1] ? [name, many.get(name)!] : best, ["", 0]);
      list.set(most, left.filter(one => one.names.includes(most)));
      left = left.filter(one => !one.names.includes(most));
    }
    return [gap, list] as const;
  }));
  return new Map([...gaps].map(([gap, list]) => [gap, [...list.values()].map((all): Trunk => {
    const turns = all.map(one => one.turn), ends = turns.flatMap(turn => [turn.from, turn.to]);
    return { turns, ways: all.map(one => one.way), low: Math.min(...ends), high: Math.max(...ends), wide: all.some(one => one.signed) ? SIGN : 1 };
  })]));
}
/** Where one trunk comes from a card at the height at which another one goes into the next card, the first has to lie on the left: else the two would look like one line. */
const leads = (a: Trunk, b: Trunk) => a !== b && a.turns.some(one => one.from % 1 === 0 && b.turns.some(other => other.to === one.from));
/** Trunks that ask this of each other in a circle; of each circle one line gives way, a deciding one last. */
function circles(trunks: readonly Trunk[]): readonly Way[] {
  const next = new Map(trunks.map(trunk => [trunk, trunks.filter(other => leads(trunk, other))])), done = new Set<Trunk>(), found: Way[] = [];
  const visit = (trunk: Trunk, path: readonly Trunk[]) => {
    const at = path.indexOf(trunk);
    if (at >= 0) {
      const ways = path.slice(at).flatMap(({ ways, turns }) => ways.filter((_, index) => turns[index]!.from % 1 === 0 && turns[index]!.to % 1 === 0 && turns[index]!.from !== turns[index]!.to));
      const way = ways.sort((a, b) => Number(a.deciding) - Number(b.deciding))[0];
      if (way) found.push(way);
      return;
    }
    if (done.has(trunk)) return;
    for (const other of next.get(trunk)!) visit(other, [...path, trunk]);
    done.add(trunk);
  };
  for (const trunk of trunks) visit(trunk, []);
  return found;
}

/** How often two trunks cross when the first one lies on the left. */
const crossings = (a: Trunk, b: Trunk) => {
  let count = leads(b, a) ? CROWD : 0;
  for (const one of a.turns) for (const other of b.turns) count += Number(within(other.from, one.from, one.to)) + Number(within(one.to, other.from, other.to));
  return count;
};
const meet = (a: Trunk, b: Trunk) => a.low <= b.high && b.low <= a.high;
/** Neighbours change places as long as that saves a crossing; then whoever has to lie on the left of another one goes before it. */
function inOrder(trunks: readonly Trunk[]): Trunk[] {
  const up = (trunk: Trunk) => trunk.turns[0]!.to < trunk.turns[0]!.from, list = [...trunks].sort((a, b) => Number(up(b)) - Number(up(a)) || (up(a) ? a.low - b.low : b.low - a.low));
  for (let round = 0, moved = true; moved && round < list.length; round += 1) {
    moved = false;
    for (let at = 1; at < list.length; at += 1) {
      const a = list[at - 1]!, b = list[at]!;
      if (meet(a, b) && crossings(b, a) < crossings(a, b)) { list[at - 1] = b; list[at] = a; moved = true; }
    }
  }
  const placed: Trunk[] = [];
  while (list.length) placed.push(...list.splice(Math.max(0, list.findIndex(trunk => !list.some(other => leads(other, trunk)))), 1));
  return placed;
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
