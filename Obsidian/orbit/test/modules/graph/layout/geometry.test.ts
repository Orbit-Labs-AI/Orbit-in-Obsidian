import assert from "node:assert/strict";
import { test } from "node:test";
import { layoutGraph, type LayoutTask, type Point, type Rect } from "../../../../src/modules/graph/layout/index.ts";

function hits(a: Point, b: Point, box: Rect) {
  let first = 0, last = 1;
  for (const axis of ["x", "y"] as const) {
    const delta = b[axis] - a[axis];
    const low = box[axis] - a[axis] + 1e-6;
    const high = low + box[axis === "x" ? "width" : "height"] - 2e-6;
    if (delta === 0) {
      if (low >= 0 || high <= 0) return false;
    } else {
      first = Math.max(first, (delta > 0 ? low : high) / delta);
      last = Math.min(last, (delta > 0 ? high : low) / delta);
    }
  }
  return first < last;
}

function contains(a: Rect, b: Rect) {
  return a.x <= b.x && a.y <= b.y && a.x + a.width >= b.x + b.width && a.y + a.height >= b.y + b.height;
}

function separate(a: Rect, b: Rect) {
  return a.x + a.width < b.x || b.x + b.width < a.x || a.y + a.height < b.y || b.y + b.height < a.y;
}

function check(tasks: LayoutTask[], down: boolean, seed: number) {
  const graph = layoutGraph(tasks, { width: down ? 370 : 1330, height: 790, direction: down ? "down" : "right" });
  const boxes = [...graph.cards, ...graph.frames];
  const byId = new Map(boxes.map(b => [b.id, b]));
  const bounds = { x: 0, y: 0, width: graph.width, height: graph.height };
  const context = "seed " + seed + (down ? " down" : " right");
  assert.equal(byId.size, boxes.length, context);
  for (const box of boxes) {
    assert.ok(contains(bounds, box) && box.width > 0 && box.height > 0, context + " bounds " + box.id);
    if (box.parent !== null) {
      const frame = byId.get(box.parent)!;
      assert.ok(contains(frame, box) && box.level === frame.level + 1, context + " frame " + box.id);
    }
    for (const other of boxes) {
      if (box !== other && box.parent === other.parent)
        assert.ok(separate(box, other), context + " collision " + box.id + "/" + other.id);
    }
    for (const frame of graph.frames) {
      if (frame.level < box.level) assert.ok(separate(frame.title, box), context + " title " + frame.id + "/" + box.id);
    }
  }
  const obstacles = [...graph.cards, ...graph.frames.map(f => ({ ...f.title, id: f.id }))];
  const axis = down ? "y" : "x";
  for (const line of graph.lines) {
    const a = byId.get(line.source)!, b = byId.get(line.target)!;
    const label = context + " " + line.source + " to " + line.target;
    const points = line.points;
    assert.ok(points.length >= 2, label);
    assert.equal(points[0]![axis], a[axis] + (down ? a.height : a.width), label);
    assert.equal(points.at(-1)![axis], b[axis], label);
    assert.ok(line.back || a.step < b.step, label);
    for (let i = 0; i < points.length; i++) {
      const p = points[i]!;
      assert.ok(contains(bounds, { ...p, width: 0, height: 0 }), label + " outside");
      if (!i) continue;
      const before = points[i - 1]!;
      assert.ok(line.back || before[axis] <= p[axis], label + " returned");
      for (const box of obstacles)
        if (hits(before, p, box)) assert.fail(label + " went through " + box.id);
    }
  }
}

function randomGraph(seed: number, count: number, corrupt: boolean) {
  let state = seed;
  const int = (n: number) => Math.floor(((state = Math.imul(state, 1664525) + 1013904223 >>> 0) / 2 ** 32) * n);
  return Array.from({ length: count }, (_, i): LayoutTask => ({
    id: String(i), width: 76 + int(170) / 2, height: 40 + int(150) / 2, titleHeight: 20 + int(40),
    ...(i && int(3) ? { parent: String(int(corrupt && !int(8) ? count : i)) } : {}),
    prerequisites: Array.from({ length: int(4) }, () => String(corrupt ? int(count + 2) : int(i + 1))),
    folded: corrupt && !int(7),
  }));
}

test("variable sizes, gaps, circles, folded and nested frames leave all cards, titles and arrowheads clear", () => {
  for (let seed = 1; seed <= 140; seed++) {
    const tasks = randomGraph(seed, 8 + seed % 47, seed % 2 === 0);
    check(tasks, true, seed);
    check(tasks, false, seed);
  }
});

test("a directed acyclic graph never needs a return; each step is one more than its latest prerequisite", () => {
  for (let seed = 1; seed <= 100; seed++) {
    const tasks = randomGraph(seed, 64, false).map(({ id, width, height, prerequisites }) =>
      ({ id, width, height, prerequisites: [...new Set(prerequisites)].filter(b => b !== id) }));
    const steps: number[] = [];
    for (const t of tasks) steps.push(Math.max(0, ...t.prerequisites.map(id => steps[Number(id)]! + 1)));
    const graph = layoutGraph(tasks, { width: 960, height: 720, direction: "right" });
    assert.equal(graph.lines.length, tasks.reduce((n, t) => n + t.prerequisites.length, 0));
    assert.ok(graph.lines.every(l => !l.back));
    for (const c of graph.cards) assert.equal(c.step, steps[Number(c.id)]);
  }
});

test("long chains and deep frames do not depend on the call stack", () => {
  const tasks = Array.from({ length: 2000 }, (_, i) => ({ id: String(i), width: 100, height: 40 }));
  const space = { width: 900, height: 700, direction: "right" } as const;
  const chain = layoutGraph(tasks.map((t, i) => ({ ...t, prerequisites: i ? [String(i - 1)] : [] })), space);
  assert.equal(chain.cards.find(c => c.id === "1999")?.step, 1999);
  const nested = layoutGraph(tasks.map((t, i) => ({ ...t, parent: i ? String(i - 1) : "" })), space);
  assert.equal(nested.cards[0]!.level, 1999);
  assert.ok(contains(nested.frames[0]!, nested.cards[0]!));
});
