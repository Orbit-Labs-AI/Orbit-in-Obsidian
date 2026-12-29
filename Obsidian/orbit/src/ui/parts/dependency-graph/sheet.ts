import type { CausesMap, MapBranch, MapFault, MapFlow, MapGoal, MapItem } from "../../../shared/graph/map.ts";

/** Rows and steps that something takes, the last ones included. */
export interface Area { readonly row: number; readonly last: number; readonly from: number; readonly to: number }
/** How many frames end at the same edge: so far does it stay away from it. */
export interface Inset { readonly start: number; readonly end: number; readonly under: number }

export type Piece = Area & Inset & { readonly key: string; readonly within: string | null; readonly depth: number } & (
  | { readonly is: "fault"; readonly fault: MapFault }
  | { readonly is: "project"; readonly project: string | null; readonly count: number }
  /** What has ended, in front of the first step: of a project, or below a parent. */
  | { readonly is: "ended"; readonly of: string | null; readonly count: number }
  | { readonly is: "band"; readonly count: number }
  | { readonly is: "frame"; readonly task: string; readonly collapsed: boolean; readonly closed: readonly string[] }
  | { readonly is: "bundle" }
  /** `box` is the bundle around it, for which its line stands. */
  | { readonly is: "card"; readonly task: string; readonly box: string | null }
  | { readonly is: "marks"; readonly tasks: readonly string[] }
  | { readonly is: "outside"; readonly task: string; readonly side: "before" | "after" }
  | { readonly is: "goal"; readonly goal: MapGoal }
);
export type PieceOf<K extends Piece["is"]> = Extract<Piece, { readonly is: K }>;

/** The whole map on one sheet of numbered rows, so that it is one grid and only the rows in sight have to be drawn. */
export interface Sheet {
  readonly steps: number;
  /** The name of each row; it stays with what begins there, so a row that moves keeps its height. */
  readonly rows: readonly string[];
  readonly pieces: readonly Piece[];
  /** By the key of the item in the map. */
  readonly places: ReadonlyMap<string, Piece>;
  /** Where a task stands, also as one mark among others. */
  readonly tasks: ReadonlyMap<string, Piece>;
  /** The parents whose ended parts are told in front of the first step. */
  readonly told: ReadonlySet<string>;
  /** How many tasks each step holds; step 1 is what can be done now. */
  readonly counts: readonly number[];
}

type Frame = PieceOf<"frame">;
/** What a piece says of itself; where it lies in its frames follows from them. */
type Bare = { [K in Piece["is"]]: Omit<PieceOf<K>, keyof Inset | "within" | "depth"> }[Piece["is"]];
const sum = (list: readonly number[]) => list.reduce((all, one) => all + one, 0);
const leaves = (branch: MapBranch): readonly string[] => branch.parts.length ? branch.parts.flatMap(leaves) : [branch.task];

export function sheetOf(map: CausesMap, open: ReadonlySet<number>): Sheet {
  const steps = Math.max(1, map.steps), rows: string[] = [], pieces: Piece[] = [], places = new Map<string, Piece>(), tasks = new Map<string, Piece>(), told = new Set<string>(), counts = Array.from({ length: steps + 2 }, () => 0);
  const columns = [...open].sort((a, b) => a - b), cells = (from: number, to: number) => columns.filter(step => step >= from && step <= to);

  const put = (piece: Bare, around: readonly Frame[], box?: Area) => {
    const edges: readonly Area[] = box ? [...around, box] : around, whole = { ...piece, within: around.at(-1)?.task ?? null, depth: around.length,
      start: edges.filter(edge => edge.from === piece.from).length, end: edges.filter(edge => edge.to === piece.to).length, under: edges.filter(edge => edge.last === piece.last).length } as Piece;
    pieces.push(whole);
    places.set(whole.key, whole);
    if (whole.is === "card" || whole.is === "frame") tasks.set(whole.task, whole);
    if (whole.is === "marks") for (const task of whole.tasks) tasks.set(task, whole);
    return whole;
  };

  /** A band fills its open steps like a line of text; a parent in it takes lines of its own. */
  const bandRows = (branches: readonly MapBranch[], wide: number): number => {
    let used = 0, at = 0;
    for (const { parts } of branches) if (parts.length) { used += (at ? 1 : 0) + 1 + bandRows(parts, wide); at = 0; } else { at += 1; if (at === wide) { used += 1; at = 0; } }
    return used + (at ? 1 : 0);
  };
  const placeBand = (branches: readonly MapBranch[], start: number, last: number, step: number, inside: readonly number[], around: readonly Frame[]) => {
    let row = start, at = 0;
    for (const { task, parts, closed } of branches) {
      if (!parts.length) {
        const cell = inside[at]!;
        put({ is: "card", key: task, task, box: null, row, last: row, from: cell, to: cell }, around);
        counts[step]! += 1;
        at += 1;
        if (at === inside.length) { row += 1; at = 0; }
        continue;
      }
      if (at) { row += 1; at = 0; }
      const high = 1 + bandRows(parts, inside.length), frame = put({ is: "frame", key: task, task, collapsed: false, closed, row, last: row + high - 1, from: inside[0]!, to: inside.at(-1)! }, around) as Frame;
      placeBand(parts, row + 1, frame.last, step, inside, [...around, frame]);
      row += high;
    }
  };
  /** The words above a band are left out where a frame holds nothing else. */
  const bandHigh = (branches: readonly MapBranch[], from: number, to: number, headed: boolean) => { const inside = cells(from, to); return !branches.length ? 0 : inside.length ? bandRows(branches, inside.length) + (headed ? 1 : 0) : 1; };
  const band = (key: string, branches: readonly MapBranch[], row: number, last: number, from: number, to: number, headed: boolean, around: readonly Frame[]) => {
    const inside = cells(from, to), all = branches.flatMap(leaves);
    if (!branches.length) return;
    if (!inside.length) { put({ is: "marks", key: `${key} any time`, tasks: all, row, last: row, from, to: from }, around); counts[from]! += all.length; return; }
    if (headed) put({ is: "band", key: `${key} any time`, count: all.length, row, last: row, from: inside[0]!, to: inside.at(-1)! }, around);
    placeBand(branches, row + (headed ? 1 : 0), last, from, inside, around);
  };

  /** How many rows of the sheet each row of an item needs; of a frame its head, its rows and its band. */
  const need = (item: MapItem): readonly number[] => {
    const spread = (count: number) => Array.from({ length: item.rows }, (_, at) => at < item.rows - 1 ? 1 : Math.max(1, count - item.rows + 1));
    if (item.is === "bundle") return spread(Math.ceil(item.tasks.length / (cells(item.from, item.to).length || item.tasks.length)));
    if (item.is !== "frame") return spread(1);
    const inner = insideOf(item);
    return inner.length === item.rows ? inner : spread(sum(inner));
  };
  const insideOf = ({ flow, from, to }: Extract<MapItem, { is: "frame" }>) => [1, ...flowRows(flow), ...flow.anyTime.length ? [bandHigh(flow.anyTime, from, to, flow.rows > 0)] : []];
  const flowRows = (flow: MapFlow): readonly number[] => {
    const sizes = Array.from({ length: flow.rows }, () => 1);
    for (const item of flow.items) need(item).forEach((count, at) => { sizes[item.row + at] = Math.max(sizes[item.row + at] ?? 1, count); });
    return sizes;
  };

  /** `starts` says at which row of the sheet each row of the flow begins, with one more for its end. */
  const placeFlow = (flow: MapFlow, starts: readonly number[], around: readonly Frame[]) => {
    for (const item of flow.items) {
      const { key, from, to } = item, row = starts[item.row]!, last = starts[item.row + item.rows]! - 1, area = { key, row, last, from, to };
      if (item.is === "task") { put({ is: "card", ...area, last: row, task: item.task, box: null }, around); counts[from]! += 1; }
      else if (item.is === "outside") put({ is: "outside", ...area, last: row, task: item.task, side: item.side }, around);
      else if (item.is === "marks") { put({ is: "marks", ...area, tasks: item.tasks }, around); counts[from]! += item.tasks.length; }
      else if (item.is === "bundle") {
        const inside = cells(from, to);
        counts[from]! += item.tasks.length;
        if (!inside.length) { put({ is: "marks", ...area, to: from, tasks: item.tasks }, around); continue; }
        const box = put({ is: "bundle", ...area }, around);
        item.tasks.forEach((task, at) => { const cell = inside[at % inside.length]!, here = row + Math.floor(at / inside.length); put({ is: "card", key: task, task, box: key, row: here, last: here, from: cell, to: cell }, around, box); });
      } else {
        const frame = put({ is: "frame", ...area, task: item.task, collapsed: item.collapsed, closed: item.closed }, around) as Frame, inner = insideOf(item), own = [row];
        if (!around.length && item.closed.length && !ended.has(row)) { ended.add(row); told.add(item.task); put({ is: "ended", key: `ended ${key}`, of: item.task, count: item.closed.length, row, last: row, from: 0, to: 0 }, []); }
        for (const [at, count] of inner.entries()) own.push(inner.length === item.rows ? starts[item.row + at + 1]! : own.at(-1)! + count);
        placeFlow(item.flow, own.slice(1, item.flow.rows + 2), [...around, frame]);
        band(key, item.flow.anyTime, own[item.flow.rows + 1]!, last, from, to, item.flow.rows > 0, [...around, frame]);
      }
    }
  };

  const ended = new Set<number>();
  let next = 0;
  const line = (count = 1) => { const row = next; next += count; return row; }, across = { from: 1, to: steps };
  map.faults.forEach((fault, at) => { const row = line(); put({ is: "fault", key: `fault ${fault.is === "loop" ? fault.path.join(" ") : `${fault.is} ${fault.task}`} ${at}`, fault, row, last: row, ...across }, []); });
  for (const { project, groups, anyTime, closed } of map.projects) {
    const row = line(), at = pieces.length;
    for (const { key, goals, flow } of groups) {
      const starts = [next];
      for (const count of flowRows(flow)) starts.push(starts.at(-1)! + count);
      next = starts.at(-1)!;
      placeFlow(flow, starts, []);
      const ends = [...goals].sort((a, b) => a.row - b.row);
      ends.forEach((goal, index) => { put({ is: "goal", key: `goal ${goal.task}`, goal, row: starts[goal.row] ?? starts[0]!, last: Math.max(starts[goal.row] ?? starts[0]!, (starts[ends[index + 1]?.row ?? flow.rows] ?? next) - 1), from: steps + 1, to: steps + 1 }, []); });
      band(key, flow.anyTime, next, next + bandHigh(flow.anyTime, 1, steps, true) - 1, 1, steps, true, []);
      next += bandHigh(flow.anyTime, 1, steps, true);
    }
    const key = `project ${project ?? ""}`, high = bandHigh(anyTime, 1, steps, true);
    band(key, anyTime, next, next + high - 1, 1, steps, true, []);
    next += high;
    const inside = pieces.slice(at), count = inside.reduce((all, piece) => all + (piece.is === "card" ? 1 : piece.is === "marks" ? piece.tasks.length : 0), 0);
    put({ is: "project", key, project, count, row, last: row, ...across }, []);
    if (closed.length) put({ is: "ended", key: `ended ${key}`, of: project, count: closed.length, row, last: row, from: 0, to: 0 }, []);
  }

  const begins = new Map<number, string>();
  for (const { row, key } of pieces) if (!begins.has(row)) begins.set(row, key);
  for (let row = 0; row < next; row += 1) rows.push(begins.get(row) ?? `${rows[row - 1] ?? ""}+`);
  return { steps, rows, pieces, places, tasks, told, counts };
}

/** The steps in which something has a name of its own: only those are worth to stand open. What can be done now always is. */
export function namedSteps(map: CausesMap): readonly number[] {
  const found = new Set([1]);
  const look = (flow: MapFlow) => { for (const item of flow.items) if (item.is === "frame") { if (item.flow.anyTime.length) found.add(item.from); look(item.flow); } else if (item.is !== "marks") found.add(item.from); };
  for (const { groups } of map.projects) for (const { flow } of groups) look(flow);
  return [...found].sort((a, b) => a - b);
}
