import { arrange, padding, passage } from "./arrange.ts";
import { isCollapsed, prepare, type Item, type LayoutTask, type Rect, type Space, type Wire } from "./model.ts";

export type { Anchor, LayoutTask, Point, Rect, Space } from "./model.ts";

function lane(sortedRoots: readonly Item[], u: number, end: number, desired: number) {
  const low = Math.min(u, end), high = Math.max(u, end);
  let start = -Infinity, finish = -Infinity;
  for (const box of sortedRoots) {
    if (!(box.u < high && low < box.u + box.length)) continue;
    const top = box.v - 10;
    if (top > finish) {
      if (finish >= desired) break;
      start = top;
    }
    finish = Math.max(finish, box.v + box.breadth + 10);
  }
  if (desired <= start || desired >= finish) return desired;
  return desired - start < finish - desired ? start : finish;
}

function route({ a, b, from, to, back }: Wire, sortedRoots: readonly Item[], down: boolean) {
  const point = (u: number, v: number) => down ? { x: v, y: u } : { x: u, y: v };
  const middle = (t: Item) => t.v + (t.breadth + (down ? 0 : t.titleHeight)) / 2;
  const start = a.u + a.length, exit = start + a.trail, entry = b.u - b.lead;
  let v = middle(b);
  const target = [point(b.u, v)];
  if (down) for (let child = b; child.lead; child = child.parent!) {
    const u = child.u - padding / 2;
    target.push(point(u, v));
    v = child.parent!.v + padding / 2;
    target.push(point(u, v));
  }
  const source = middle(a);
  const points = [point(start, source)];
  if (back || entry - exit > passage + 1) {
    const left = exit + 14, right = entry - 14;
    const y = lane(sortedRoots, left, right, source);
    if (source !== y) points.push(point(left, source), point(left, y));
    if (v !== y) points.push(point(right, y), point(right, v));
  } else if (source !== v) {
    const fan = a.next.length >= 3 && b.previous.length === 1;
    const join = b.previous.length >= 3 && a.next.length === 1;
    if (fan || join) {
      const trunk = fan ? exit + 24 : entry - 24;
      points.push(point(trunk, source), point(trunk, v));
    } else {
      points.push(point(exit + 12, source), point(entry - 12, v));
    }
  }
  points.push(...target.reverse());
  return { from, to, source: a.task.id, target: b.task.id, back, points };
}

function place(t: Item, down: boolean) {
  const rect: Rect = down
    ? { x: t.v, y: t.u, width: t.breadth, height: t.length }
    : { x: t.u, y: t.v, width: t.length, height: t.breadth };
  return { ...rect, id: t.task.id, parent: t.parent?.task.id ?? null, level: t.level, step: t.start.step };
}

export function layoutGraph(tasks: readonly LayoutTask[], space: Space) {
  const { visible, roots, issues } = prepare(tasks);
  const down = space.direction === "down";
  const { anchors, flows, width, height } = arrange(visible, roots, space);
  const cards = [], frames = [];
  for (const item of visible) {
    const box = place(item, down);
    if (!item.children.length) {
      const collapsed = isCollapsed(item.task) && item.count > 1;
      cards.push({ ...box, collapsed, folded: collapsed, hidden: item.count - 1 });
    } else {
      const title = { x: box.x + padding, y: box.y + 4, width: item.task.width, height: item.titleHeight };
      frames.push({ ...box, title });
    }
  }
  const sortedByRoots = new Map<Item[], readonly Item[]>();
  const lines = flows.flatMap(flow => {
    let sorted = sortedByRoots.get(flow.roots);
    if (!sorted) {
      sorted = flow.roots.slice().sort((a, b) => a.v - b.v);
      sortedByRoots.set(flow.roots, sorted);
    }
    return flow.wires.map(wire => route(wire, sorted!, down));
  });
  return { width, height, cards, frames, lines, issues, anchors };
}

