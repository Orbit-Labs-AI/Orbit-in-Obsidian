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

const DETOUR = 8, NEVER = 1000, CROWD = 20, ROUNDS = 12, MAX_LANES = 3;
const within = (at: number, a: number, b: number) => at > Math.min(a, b) && at < Math.max(a, b);
const turning = (gap: number, from: Level, to: Level): Turn[] => from === to ? [] : [{ gap, from, to, lane: 0, of: 1 }];

interface Trunk { readonly turns: readonly Turn[]; readonly ways: readonly Way[]; readonly low: number; readonly high: number }
interface Raw { readonly key: string; readonly source: Piece; readonly target: Piece; readonly lines: MapLine[]; readonly deciding: boolean; readonly late: boolean }
interface Placed { readonly raw: Raw; readonly level: Level | null }
type Trace = Pick<Raw, "source" | "target" | "late">

/**
 * Finds the way of every line before the page is laid out. Up and down it goes only in the space after a column, across only through free places of a row
 * or in the space below one. Lines to the same goal share one height and one lane as early as they can, and at most three lanes stand between two columns:
 * whatever needs a fourth shares a lane with another line; pointing at a line lifts its whole way out.
 */
export function waysOf({ tracks, places, pieces, rows }: Sheet, lines: readonly MapLine[]): Ways {
  const wide = tracks.length, full = new Set(pieces.map(({ row, track }) => row * wide + track)), taken = new Map<number, Trace[]>();
  const joined = new Map<string, { readonly key: string; readonly source: Piece; readonly target: Piece; readonly lines: MapLine[] }>();
  for (const line of lines) {
    const source = places.get(line.source), target = places.get(line.target);
    if (!source || !target || source.track >= target.track) continue;
    const key = `${source.key}\n${target.key}`, one = joined.get(key) ?? { key, source, target, lines: [] };
    one.lines.push(line);
    joined.set(key, one);
  }
  const sorted: Raw[] = [...joined.values()].map(one => ({ ...one, deciding: one.lines.some(line => line.deciding), late: one.lines.some(line => line.late) }))
    .sort((a, b) => Number(b.deciding) - Number(a.deciding) || a.target.track - a.source.track - (b.target.track - b.source.track));

  /** A late line shares no row with another one, since its sign stands on it. */
  const free = (level: Level, { source, target, late }: Trace) => {
    if (level % 1) return true;
    for (let track = source.track + 1; track < target.track; track += 1) { const cell = level * wide + track; if (full.has(cell) || taken.get(cell)?.some(way => way.late || late || way.source !== source && way.target !== target)) return false; }
    return true;
  };
  const price = (level: Level, { source, target }: Pick<Trace, "source" | "target">) => Math.abs(level - source.row) + Math.abs(level - target.row) + (level % 1 ? 0.6 : 0);
  const halves = (sources: readonly Piece[], target: Piece): Level[] => {
    let low = target.row, high = target.row;
    for (const source of sources) { if (source.row < low) low = source.row; if (source.row > high) high = source.row; }
    const out: Level[] = [];
    for (let row = Math.max(0, low - DETOUR); row <= Math.min(rows.length - 1, high + DETOUR); row += 1) out.push(row + 0.5);
    return out;
  };
  const fit = (group: readonly Raw[], at: Level): number => {
    let cost = 0;
    for (const one of group) { if (!free(at, one)) return -1; cost += price(at, one); }
    return cost;
  };
  const remember = (way: Trace, level: Level | null) => {
    if (level === null || level % 1) return;
    for (let track = way.source.track + 1; track < way.target.track; track += 1) { const cell = level * wide + track; taken.set(cell, [...taken.get(cell) ?? [], way]); }
  };

  /** Lines that lead to one card pick one height together, so that they run as one line and part only at their sources. */
  const route = (loose: ReadonlySet<string>): Placed[] => {
    taken.clear();
    const placed: Placed[] = [], groups = new Map<string, Raw[]>();
    for (const one of sorted) {
      const direct = one.target.track - one.source.track === 1;
      if (direct || loose.has(one.key)) { placed.push({ raw: one, level: direct ? null : choose(one) }); continue; }
      groups.set(one.target.key, [...groups.get(one.target.key) ?? [], one]);
    }
    for (const group of groups.values()) {
      const target = group[0]!.target, sources = group.map(raw => raw.source);
      let best: { readonly level: Level; readonly cost: number } | null = null;
      for (const level of [target.row, ...sources.map(source => source.row)]) {
        if (best && best.level === level) continue;
        const cost = fit(group, level);
        if (cost >= 0 && (best === null || cost < best.cost)) best = { level, cost };
      }
      if (best === null) for (const level of halves(sources, target)) {
        const cost = fit(group, level);
        if (cost >= 0 && (best === null || cost < best.cost)) best = { level, cost };
      }
      if (best === null) { for (const raw of group) placed.push({ raw, level: choose(raw) }); continue; }
      for (const raw of group) { remember(raw, best.level); placed.push({ raw, level: best.level }); }
    }
    return placed;
  };
  const choose = (one: Raw): Level => {
    let level = -1, best = NEVER;
    for (const at of [one.target.row, one.source.row]) {
      if (at < 0 || (level === at && best < NEVER)) continue;
      const cost = price(at, one);
      if (cost < best && free(at, one)) { best = cost; level = at; }
    }
    if (level < 0) {
      level = one.target.row;
      for (const at of halves([one.source], one.target)) { const cost = price(at, one); if (cost < best && free(at, one)) { best = cost; level = at; } }
    }
    remember(one, level);
    return level;
  };

  const build = (placed: readonly Placed[]): Way[] => placed.map(({ raw, level }): Way => {
    const { source, target, key, lines: of, deciding, late } = raw, direct = target.track - source.track === 1;
    const turns = direct ? turning(source.track, source.row, target.row) : [...turning(source.track, source.row, level!), ...turning(target.track - 1, level!, target.row)];
    const run = direct ? null : { level: level!, lane: 0, of: 1 };
    const straight = source.row === target.row && (run === null || run.level === source.row);
    const sign = late && straight ? { gap: source.track, from: source.row, to: source.row, lane: 0, of: 1 } : null;
    return { ...raw, key, lines: of, deciding, late, turns, run, sign };
  });

  const loose = new Set<string>();
  let ways = build(route(loose)), trunks = trunksOf(ways);
  for (let round = 0; round < ROUNDS; round += 1) {
    const found = [...trunks.values()].flatMap(circles);
    if (!found.length) break;
    for (const way of found) loose.add(way.key);
    ways = build(route(loose));
    trunks = trunksOf(ways);
  }

  const beside = Array.from({ length: Math.max(0, wide - 1) }, () => 0), below = new Map<number, number>(), byRow = new Map<number, Map<string, Way[]>>();
  for (const [gap, list] of trunks) beside[gap] = layLanes(inOrder(list));
  for (const way of ways) if (way.run && way.run.level % 1) { const row = Math.floor(way.run.level), runs = byRow.get(row) ?? new Map<string, Way[]>(); byRow.set(row, runs.set(way.source.key, [...runs.get(way.source.key) ?? [], way])); }
  for (const [row, runs] of byRow) {
    const lanes: number[] = [], all = [...runs.values()].map(list => ({ list, from: list[0]!.source.track, to: Math.max(...list.map(way => way.target.track)) - 1, high: list.reduce((sum, way) => sum + way.source.row + way.target.row, 0) / list.length })).sort((a, b) => a.high - b.high || a.from - b.from);
    for (const { list, from, to } of all) {
      let lane = lanes.findIndex(end => end < from);
      if (lane < 0) lane = lanes.length < MAX_LANES ? lanes.length : lanes.indexOf(Math.min(...lanes));
      lanes[lane] = to;
      for (const way of list) way.run!.lane = lane;
    }
    for (const { list } of all) for (const way of list) way.run!.of = lanes.length;
    below.set(row, lanes.length);
  }
  return { ways, beside, below };
}

/** Turns of one gap belong together when their lines share a source or a goal: they part from one trunk or meet at one arrow. */
function trunksOf(ways: readonly Way[]): ReadonlyMap<number, readonly Trunk[]> {
  const gaps = new Map<number, { readonly turn: Turn; readonly way: Way }[]>();
  for (const way of ways) (way.sign ? [way.sign] : way.turns).forEach(turn => gaps.set(turn.gap, [...gaps.get(turn.gap) ?? [], { turn, way }]));
  const out = new Map<number, Trunk[]>();
  for (const [gap, all] of gaps) {
    const parent = all.map((_, at) => at), find = (at: number): number => parent[at] === at ? at : (parent[at] = find(parent[at]!));
    const join = (a: number, b: number) => { const [x, y] = [find(a), find(b)]; if (x !== y) parent[y] = x; };
    const owners = new Map<string, number>();
    all.forEach(({ way }, at) => { for (const name of [`from ${way.source.key}`, `to ${way.target.key}`]) { const first = owners.get(name); if (first === undefined) owners.set(name, at); else join(first, at); } });
    const parts = new Map<number, { turn: Turn; way: Way }[]>();
    all.forEach((one, at) => parts.set(find(at), [...parts.get(find(at)) ?? [], one]));
    out.set(gap, [...parts.values()].map(part => {
      const turns = part.map(({ turn }) => turn), ends = turns.flatMap(turn => [turn.from, turn.to]);
      return { turns, ways: [...new Set(part.map(({ way }) => way))], low: Math.min(...ends), high: Math.max(...ends) };
    }));
  }
  return out;
}

/** Where one trunk comes from a card at the height at which another one goes into the next card, the first has to lie on the left: else the two would look like one line. */
const leads = (a: Trunk, b: Trunk) => a !== b && a.turns.some(one => one.from % 1 === 0 && b.turns.some(other => other.to === one.from));
/** Trunks that ask this of each other in a circle; of each circle one line gives way, a deciding one last. */
function circles(trunks: readonly Trunk[]): readonly Way[] {
  const next = new Map(trunks.map(trunk => [trunk, trunks.filter(other => leads(trunk, other))])), done = new Set<Trunk>(), found: Way[] = [];
  const visit = (trunk: Trunk, path: readonly Trunk[]) => {
    const at = path.indexOf(trunk);
    if (at >= 0) {
      const ways = path.slice(at).flatMap(({ ways, turns }) => ways.filter(way => way.turns.some(turn => turns.includes(turn) && turn.from % 1 === 0 && turn.to % 1 === 0 && turn.from !== turn.to)));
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
/** Trunks that meet stand on different lanes as long as there are three; whoever comes later shares the lane that frees first. */
function layLanes(list: readonly Trunk[]): number {
  const ends: number[] = [];
  for (const trunk of list) {
    let lane = ends.findIndex(end => end < trunk.low);
    if (lane < 0) lane = ends.length < MAX_LANES ? ends.length : ends.indexOf(Math.min(...ends));
    ends[lane] = Math.max(ends[lane] ?? -Infinity, trunk.high);
    for (const turn of trunk.turns) turn.lane = lane;
  }
  for (const trunk of list) for (const turn of trunk.turns) turn.of = ends.length;
  return ends.length;
}
