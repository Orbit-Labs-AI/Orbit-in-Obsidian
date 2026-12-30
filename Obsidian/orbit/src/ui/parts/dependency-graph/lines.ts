import { createElement } from "preact";
import type { Tie } from "../../../shared/graph/map.ts";
import { component, type Live, type Ui } from "../../component.ts";
import type { Span } from "../../long.ts";
import { s } from "../../schema.ts";
import { LANE, laneAt, type Tracks } from "./tracks.ts";
import type { Way } from "./ways.ts";

/** In letters: from the top of a row to the middle of its first line of text, and the space below a row. */
export const PORT = 1.4, SPACE = 1.25;
const ROUND = 0.4375, TIP = [0.5, 0.28] as const, SIGN = 0.5625, STEP = 2;

/** Where the rows and columns lie on the page. Rows are in pixels, since the text decides about them, columns in letters. */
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

/** The corners of a line, found on rows and columns, in their places on the page. */
function cornersOf({ source, target, turns, run }: Way, { em, tracks, top, below }: Geometry): Point[] {
  const height = (level: number) => {
    if (level % 1 === 0) return top(level) + PORT * em;
    const row = Math.floor(level), space = below(row), { lane, of } = run!;
    return top(row + 1) + (-space / 2 + (lane - (of - 1) / 2) * LANE) * em;
  };
  const all: Point[] = [[tracks.right[source.track]! * em, height(source.row)]];
  for (const { gap, lane, of, from, to } of turns) { const x = laneAt(tracks, gap, lane, of) * em; all.push([x, height(from)], [x, height(to)]); }
  return [...all, [tracks.left[target.track]! * em, height(target.row)]];
}
type Part = { readonly a: Point; readonly b: Point; readonly long: number };
/** Ways that share a source, a goal or a lane are drawn as one line there; a sign may stand on that shared line. */
const kin = (a: Way, b: Way) => a.source.key === b.source.key || a.target.key === b.target.key
  || a.turns.some(t => b.turns.some(u => t.gap === u.gap && t.lane === u.lane))
  || Boolean(a.run && b.run && a.run.level === b.run.level && a.run.level % 1 !== 0 && a.run.lane === b.run.lane);
const partsOf = (points: readonly Point[]): Part[] => points.slice(1).map((b, at) => ({ a: points[at]!, b, long: Math.abs(b[0] - points[at]![0]) + Math.abs(b[1] - points[at]![1]) }));

/** Turns the way of a line into a path. A line that is too late carries a sign where it touches no other line that does not run on the same stretch. */
export function drawWay(way: Way, geometry: Geometry, all: readonly Way[]): Drawn {
  const { em } = geometry, points = cornersOf(way, geometry), parts = partsOf(points), last = parts.at(-1)!, to = last.b, tip = way.target.is === "card" && last.long >= 0.75 * em, middle = parts.reduce((best, part) => part.long > best.long ? part : best);
  const spotOf = (): Point | null => {
    if (!way.late) return null;
    const [low, high] = reach(way), others = all.filter(other => {
      if (other === way || kin(way, other)) return false;
      const [from, to] = reach(other);
      return from <= high && to >= low;
    }).flatMap(other => partsOf(cornersOf(other, geometry)));
    const search = (clear: number): Point | null => {
      const free = ([x, y]: Point) => !others.some(({ a, b }) => Math.max(a[0], b[0]) > x - clear && Math.min(a[0], b[0]) < x + clear && Math.max(a[1], b[1]) > y - clear && Math.min(a[1], b[1]) < y + clear);
      if (way.sign) {
        const x = laneAt(geometry.tracks, way.sign.gap, way.sign.lane, way.sign.of) * em, y = last.b[1];
        if (free([x, y])) return [x, y];
      }
      for (const part of [...parts].sort((a, b) => b.long - a.long)) {
        const { a, b, long } = part, { left, right } = geometry.tracks, gap = right.findLastIndex(edge => edge * em <= a[0] + 0.1);
        if (a[0] === b[0] && (a[0] - right[gap]! * em < clear || left[gap + 1]! * em - a[0] < clear)) continue;
        const end = long - clear - (part === last && tip ? TIP[0] * em : 0), spot = (at: number): Point => [a[0] + (b[0] - a[0]) * at / long, a[1] + (b[1] - a[1]) * at / long];
        if (end < clear) continue;
        const mid = (clear + end) / 2, half = (end - clear) / 2, ats: number[] = [mid];
        for (let away = STEP; away <= half; away += STEP) ats.push(mid - away, mid + away);
        if (half > 0) ats.push(clear, end);
        for (const at of ats) if (free(spot(at))) return spot(at);
      }
      return null;
    };
    return search(SIGN * em + 1.5) ?? search(SIGN * em) ?? search(SIGN * em - 1);
  };
  return {
    path: rounded(tip ? [...points.slice(0, -1), [to[0] - TIP[0] * em * 0.7, to[1]]] : points, ROUND * em),
    tip: tip ? to : null,
    sign: spotOf(),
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

/** All lines lie in one picture below the cards. It is drawn again by itself when rows have got another height, without any of the cards. */
export const Lines = component({
  id: "dependency-graph-lines", name: ["依赖图的线", "Lines of the dependency graph"], purpose: ["谁等谁：粗线决定完成时间，带记号的虚线日期前后矛盾，红色的先处理。", "What waits for what: a thick line decides the end, a dashed one with a sign contradicts its dates, and the red one comes first."], role: "none", keys: [], words: {}, states: {},
  props: { ways: s.own<readonly Way[]>(), geometry: s.own<Live<Geometry>>(), span: s.own<Live<Span>>(), on: s.own<(way: Way) => boolean | null>(), /** The card whose contradiction has to be settled first. */ first: s.own<string | null>(), /** What a line stands for, where somebody may ask to take it away. */ tie: s.own<(way: Way) => Tie | null>(), /** The way somebody points at: it is drawn last and stands out with all its bends. */ pointed: s.own<Live<string | null>>(), point: s.own<(key: string | null) => void>(), at: s.own<Ui<{}, {}>["at"]>() },
}, ui => {
  const e = (tag: string, props: Record<string, unknown>, ...kids: unknown[]) => createElement(tag, props as object, ...kids as never[]);
  return ({ ways, geometry, span, on, first, tie: tieOf, pointed, point, at }) => {
    const { from, to } = span.value, place = geometry.value, { em } = place, size = SIGN * em, now = pointed.value;
    const shown = ways.filter(way => { const [low, high] = reach(way); return low < to && high >= from; }).sort((a, b) => Number(a.key === now) - Number(b.key === now) || weight(a) - weight(b));
    return e("svg", { ...at("lines"), "aria-hidden": "true" }, shown.map(way => {
      const { path, tip, sign, middle } = drawWay(way, place, ways), tie = tieOf(way), near = on(way), here = way.key === now;
      return e("g", { ...at("line", { deciding: way.deciding, late: way.late, first: way.lines.some(line => line.late && line.target === first), off: near === false, near: near === true, pointed: here }), key: way.key, ...tie && { "data-line": tie.kind, "data-from": tie.from, "data-to": tie.to },
        onPointerEnter: () => point(way.key), onPointerLeave: () => { if (pointed.peek() === way.key) point(null); } },
        e("path", { ...at(tie ? "hit" : "hover"), d: path }),
        e("path", { ...at("way"), d: path }),
        tip && e("path", { ...at("tip"), d: `M${short(tip[0])} ${short(tip[1])}l${-TIP[0] * em} ${-TIP[1] * em}v${2 * TIP[1] * em}z` }),
        sign && e("g", { ...at("wrong"), transform: `translate(${short(sign[0])} ${short(sign[1])})` }, e("circle", { class: "orbit", r: short(size) }), e("path", { class: "orbit", d: `M0 ${short(-size * 0.5)}v${short(size * 0.55)}M0 ${short(size * 0.48)}v.1` })),
        tie && e("circle", { ...at("middle"), cx: short(middle[0]), cy: short(middle[1]), r: 1 }));
    }));
  };
});
