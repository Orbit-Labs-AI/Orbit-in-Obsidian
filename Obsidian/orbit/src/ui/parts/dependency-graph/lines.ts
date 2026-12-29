import { createElement } from "preact";
import { component, type Live, type Ui } from "../../component.ts";
import type { Span } from "../../long.ts";
import { s } from "../../schema.ts";
import type { Piece } from "./sheet.ts";
import { HEAD, LANE, type Tracks } from "./tracks.ts";
import type { Way } from "./ways.ts";

/** In letters: from the top of a row to the middle of its first line of text, the space below a row, and how far each frame keeps what stands in it from its edge. */
export const PORT = 1.3, SPACE = 0.875, padOf = (tracks: Tracks, step: number) => tracks.open.has(step) ? 0.5 : 0.1875;
const MARK = 0.5, ROUND = 0.4375, TIP = [0.5, 0.28] as const, SIGN = 0.5625;

/** Where the rows and steps lie on the page. Rows are in pixels, since the text decides about them, steps in letters. */
export interface Geometry {
  readonly em: number;
  readonly tracks: Tracks;
  top(row: number): number;
  /** The space below a row, in letters. */
  below(row: number): number;
}
type Point = readonly [x: number, y: number];
export interface Drawn {
  readonly path: string;
  /** Only where it can be whole. */
  readonly tip: Point | null;
  readonly sign: Point | null;
  readonly middle: Point;
}

const edgeOf = (piece: Piece, out: boolean, tracks: Tracks) => {
  const step = out ? piece.to : piece.from, left = tracks.left[step]!, right = tracks.right[step]!;
  if (piece.is === "goal") return left;
  if (piece.is === "frame" || piece.is === "bundle" || tracks.open.has(step)) return out ? right - piece.end * padOf(tracks, step) : left + piece.start * padOf(tracks, step);
  const middle = (left + right) / 2, half = Math.min(MARK, (right - left) / 2);
  return out ? middle + half : middle - half;
};

/** Turns the way of a line, found on rows and steps, into a path on the page. */
export function drawWay({ source, target, turns, run, late }: Way, { em, tracks, top, below }: Geometry): Drawn {
  const height = (level: number) => {
    if (level % 1 === 0) return top(level) + PORT * em;
    const row = Math.floor(level), space = below(row), { lane, of } = run!;
    return top(row + 1) + (-space / 2 + (lane - (of - 1) / 2) * LANE) * em;
  };
  const from: Point = [edgeOf(source, true, tracks) * em, height(source.row)], to: Point = [edgeOf(target, false, tracks) * em, height(target.row)], points: Point[] = [from];
  for (const turn of turns) {
    const end = tracks.left[turn.gap + 1]! - (tracks.open.has(turn.gap + 1) ? HEAD : turn.gap + 2 === tracks.left.length ? 0.25 : 0), start = Math.max(tracks.right[turn.gap]!, end - (turn.of + 1) * LANE - 1.25);
    const x = ((start + end) / 2 + (turn.lane - (turn.of - 1) / 2) * Math.min(LANE, (end - start) / (turn.of + 0.5))) * em;
    points.push([x, height(turn.from)], [x, height(turn.to)]);
  }
  points.push(to);
  const parts = points.slice(1).map((point, at) => { const before = points[at]!; return { a: before, b: point, long: Math.hypot(point[0] - before[0], point[1] - before[1]), flat: point[1] === before[1] }; }), last = parts.at(-1)!, tip = target.is !== "goal" && last.long >= 0.75 * em;
  const middle = parts.reduce((best, part) => part.long > best.long ? part : best), upright = turns.length ? parts[parts.length - 2]! : null;
  const room = turns.length ? tracks.left[turns.at(-1)!.gap + 1]! - tracks.right[turns.at(-1)!.gap]! : 0;
  /** The sign needs a place of its own: on the upright part where the space is wide enough, else on a level one. */
  const signed = !late ? null : upright && upright.long >= 2.5 * SIGN * em && room >= 2 ? upright : parts.filter(part => part.flat && part.long >= (2 * SIGN + HEAD + 0.25) * em).sort((a, b) => b.long - a.long)[0] ?? null;
  return {
    path: rounded(tip ? [...points.slice(0, -1), [to[0] - TIP[0] * em * 0.7, to[1]]] : points, ROUND * em),
    tip: tip ? to : null,
    sign: signed && [(signed.a[0] + signed.b[0] - (signed === last && tip ? TIP[0] * em : 0)) / 2, (signed.a[1] + signed.b[1]) / 2],
    middle: [(middle.a[0] + middle.b[0]) / 2, (middle.a[1] + middle.b[1]) / 2],
  };
}

const short = (value: number) => Math.round(value * 10) / 10;
function rounded(all: readonly Point[], round: number): string {
  const points = all.filter((point, at) => at === 0 || Math.hypot(point[0] - all[at - 1]![0], point[1] - all[at - 1]![1]) > 0.4), [first, ...rest] = points;
  let path = `M${short(first![0])} ${short(first![1])}`;
  rest.forEach((point, at) => {
    const next = rest[at + 1], before = points[at]!;
    if (!next) { path += `L${short(point[0])} ${short(point[1])}`; return; }
    const into = Math.hypot(point[0] - before[0], point[1] - before[1]), out = Math.hypot(next[0] - point[0], next[1] - point[1]), r = Math.min(round, into / 2, out / 2);
    const start = [point[0] - (point[0] - before[0]) / into * r, point[1] - (point[1] - before[1]) / into * r] as const, end = [point[0] + (next[0] - point[0]) / out * r, point[1] + (next[1] - point[1]) / out * r] as const;
    path += `L${short(start[0])} ${short(start[1])}Q${short(point[0])} ${short(point[1])} ${short(end[0])} ${short(end[1])}`;
  });
  return path;
}

const reach = ({ source, target, run }: Way) => { const levels = [source.row, target.row, run?.level ?? source.row]; return [Math.min(...levels), Math.max(...levels)] as const; };
const weight = (way: Way) => (way.deciding ? 2 : 0) + (way.late ? 1 : 0);

/** All lines lie in one picture between the frames and the cards. It is drawn again by itself when rows have got another height, without any of the cards. */
export const Lines = component({
  id: "dependency-graph-lines", name: ["依赖图的线", "Lines of the dependency graph"], purpose: ["谁等谁：粗线决定完成时间，红色虚线日期前后矛盾，点线通向终点。", "What waits for what: a thick line decides the end, a red dashed one contradicts its dates, dots lead to the goal."], role: "none", keys: [], words: {}, states: {},
  props: { ways: s.own<readonly Way[]>(), geometry: s.own<Live<Geometry>>(), span: s.own<Live<Span>>(), on: s.own<(way: Way) => boolean | null>(), ties: s.flag(), at: s.own<Ui<{}, {}>["at"]>() },
}, ui => {
  const e = (tag: string, props: Record<string, unknown>, ...kids: unknown[]) => createElement(tag, props as object, ...kids as never[]);
  return ({ ways, geometry, span, on, ties, at }) => {
    const { from, to } = span.value, place = geometry.value, { em } = place, size = SIGN * em;
    const shown = ways.filter(way => { const [low, high] = reach(way); return low < to && high >= from; }).sort((a, b) => weight(a) - weight(b));
    return e("svg", { ...at("lines"), "aria-hidden": "true" }, shown.map(way => {
      const { path, tip, sign, middle } = drawWay(way, place), only = ties && way.lines.length === 1 ? way.lines[0]! : null, near = on(way);
      return e("g", { ...at("line", { deciding: way.deciding, late: way.late, goal: way.target.is === "goal", off: near === false, near: near === true }), key: way.key, ...only && { "data-line": "blocks", "data-from": only.from, "data-to": only.to } },
        only && e("path", { ...at("hit"), d: path }),
        e("path", { ...at("way"), d: path }),
        tip && e("path", { ...at("tip"), d: `M${short(tip[0])} ${short(tip[1])}l${-TIP[0] * em} ${-TIP[1] * em}v${2 * TIP[1] * em}z` }),
        sign && e("g", { ...at("wrong"), transform: `translate(${short(sign[0])} ${short(sign[1])})` }, e("circle", { class: "orbit", r: short(size) }), e("path", { class: "orbit", d: `M0 ${short(-size * 0.5)}v${short(size * 0.55)}M0 ${short(size * 0.48)}v.1` })),
        only && e("circle", { ...at("middle"), cx: short(middle[0]), cy: short(middle[1]), r: 1 }));
    }));
  };
});
