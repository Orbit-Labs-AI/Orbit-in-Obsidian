import assert from "node:assert/strict";
import { test } from "node:test";
import { layoutGraph, type LayoutTask } from "../../../../src/modules/graph/layout/index.ts";

const space = { width: 1280, height: 800, direction: "right" } as const;

function task(id: string, parent?: string, ...prerequisites: string[]): LayoutTask {
  return { id, width: 170, height: 65, ...(parent && { parent }), prerequisites };
}

test("a parent is a frame, not a step; waits on a frame enter and leave the whole group", () => {
  const graph = layoutGraph([
    task("start"), task("p", "", "start"), task("q", "p"), task("a", "q"),
    task("b", "q", "a"), task("c", "p"), task("end", "", "p"),
  ], space);
  assert.deepEqual(graph.frames.map(f => f.id), ["p", "q"]);
  const cards = new Map(graph.cards.map(c => [c.id, c]));
  assert.deepEqual(["start", "a", "b", "c", "end"].map(id => cards.get(id)?.step), [0, 1, 2, 1, 3]);
  assert.equal(cards.get("a")?.level, 2);
  assert.equal(cards.get("a")?.parent, "q");
  assert.equal(graph.frames[1]!.parent, "p");
  assert.equal(graph.lines.length, 3);
  assert.ok(graph.lines.every(l => !l.back));
});

test("a chain may leave a frame and return without making a circle", () => {
  const graph = layoutGraph([
    task("p"), task("a", "p"), task("middle", "", "a"), task("b", "p", "middle"),
  ], space);
  assert.ok(graph.lines.every(l => !l.back));
  const xs = ["a", "middle", "b"].map(id => graph.cards.find(c => c.id === id)!.x);
  assert.ok(xs[0]! < xs[1]! && xs[1]! < xs[2]!);
});

test("folding hides internal lines, preserving the identity and direction of every external wait", () => {
  const graph = layoutGraph([
    { ...task("p"), folded: true }, task("q", "p"), task("a", "q", "start"),
    task("b", "p", "a"), task("start"), task("end", "", "a", "b"),
  ], space);
  assert.equal(graph.frames.length, 0);
  assert.equal(graph.cards.length, 3);
  assert.ok(graph.cards.find(c => c.id === "p")?.folded);
  assert.deepEqual(graph.lines.map(l => [l.from, l.to, l.source, l.target].join(":")).sort(), [
    "a:end:p:end", "b:end:p:end", "start:a:start:p",
  ]);
});

test("a fan of eleven waits has one trunk and a separate arrow into every card", () => {
  const tasks = [task("a"), ...Array.from({ length: 11 }, (_, i) => task(String(i), "", "a"))];
  const graph = layoutGraph(tasks, space);
  assert.equal(graph.lines.length, 11);
  const trunks = new Set<number>(), ends = new Set<number>();
  for (const l of graph.lines) {
    ends.add(l.points.at(-1)!.y);
    for (let i = 1; i < l.points.length; i++) {
      const p = l.points[i]!, q = l.points[i - 1]!;
      if (p.y === q.y) continue;
      assert.equal(p.x, q.x);
      trunks.add(p.x);
    }
  }
  assert.equal(trunks.size, 1);
  assert.equal(ends.size, 11);
});

test("a circle keeps its arrowheads; only the return needs to bend back", () => {
  const graph = layoutGraph([task("a", "", "c"), task("b", "", "a"), task("c", "", "b")], space);
  assert.equal(graph.lines.filter(l => l.back).length, 1);
  assert.deepEqual(graph.lines.map(l => l.from + l.to).sort(), ["ab", "bc", "ca"]);
});

test("duplicates, missing relations, parent circles and waits on oneself survive a device merge", () => {
  const tasks = [
    task("d", "a"), { ...task("d", "c"), width: 300 }, task("a", "b"), task("b", "a", "a"),
    task("c", "missing", "d", "missing", "d"), task("e", "", "e"),
  ];
  const graph = layoutGraph(tasks, space);
  assert.equal(graph.cards.length + graph.frames.length, 5);
  assert.ok(graph.frames.some(f => f.id === "a" && f.parent === null));
  assert.equal(graph.lines.length, 3);
  assert.deepEqual(graph.lines.filter(l => l.back).map(l => l.to).sort(), ["b", "e"]);
  assert.deepEqual(graph.issues.map(i => i.kind).sort(), [
    "duplicate", "missing-parent", "missing-prerequisite", "parent-circle",
  ]);
  assert.ok(JSON.stringify(graph) === JSON.stringify(layoutGraph(tasks.reverse(), space)));
});

test("31 independent parts fill a frame, not a single column; the space sets its proportions", () => {
  const parts = [task("p"), ...Array.from({ length: 31 }, (_, i) => task(String(i), "p"))];
  const wide = layoutGraph(parts, space);
  const tall = layoutGraph(parts, { width: 390, height: 850, direction: "down" });
  assert.equal(wide.lines.length, 0);
  assert.ok(wide.cards.every(c => c.step === 0));
  assert.ok(wide.height < 12 * parts[0]!.height);
  assert.ok(wide.width > wide.height && tall.width < tall.height);
  const extra = layoutGraph([...parts, task("z", "p")], space);
  for (const c of wide.cards) {
    const next = extra.cards.find(n => n.id === c.id)!;
    assert.deepEqual([next.x, next.y], [c.x, c.y]);
  }
});

test("the largest group comes first and the independent cards do not stretch its layers", () => {
  const chain = [task("x"), task("y", "", "x"), task("z", "", "y")];
  const rest = [task("a"), task("b", "", "a"), ...Array.from({ length: 41 }, (_, i) => task(String(i)))];
  const graph = layoutGraph([...rest, ...chain], space);
  for (const c of layoutGraph(chain, space).cards) {
    const next = graph.cards.find(n => n.id === c.id)!;
    assert.deepEqual([next.x, next.y], [c.x, c.y]);
  }
});

test("a tall fan, a chain and loose cards together use the width of a landscape view", () => {
  const tasks = [
    task("p"), ...Array.from({ length: 31 }, (_, i) => task("g" + i, "p")),
    task("a"), ...Array.from({ length: 11 }, (_, i) => task("f" + i, "", "a")),
    task("w"), task("x", "", "w"), task("y", "", "x"), task("z", "", "y"),
    ...Array.from({ length: 45 }, (_, i) => task("l" + i)),
  ];
  const graph = layoutGraph(tasks, space);
  const scales = [space.width / graph.width, space.height / graph.height];
  assert.ok(Math.min(...scales) >= 0.85 * Math.max(...scales));
});

test("an edit can keep the other groups in place; a fresh fit closes the space left by folding", () => {
  const parts = [task("p"), ...Array.from({ length: 31 }, (_, i) => task(String(i), "p"))];
  const others = Array.from({ length: 23 }, (_, i) => task("t" + i));
  const tasks = [...parts, ...others];
  const before = layoutGraph(tasks, space);
  const edited = tasks.map(t => ({ ...t, folded: t.id === "p" }));
  const folded = layoutGraph(edited, { ...space, anchors: structuredClone(before.anchors) });
  const fit = layoutGraph(edited, space);
  assert.ok(fit.height * fit.width < folded.height * folded.width);
  for (const other of others) {
    const a = before.cards.find(c => c.id === other.id)!;
    const b = folded.cards.find(c => c.id === other.id)!;
    assert.deepEqual([a.x, a.y], [b.x, b.y]);
  }
});

test("permutation, finishing a task, and a worker round trip do not change positions or routes", () => {
  const records = [task("A"), task("中", "A"), task("a", "", "中"), task("Å", "", "a", "中")];
  const initial = layoutGraph(records, space);
  const edit = records.reverse().map(t => ({ ...t, state: "done", prerequisites: [...t.prerequisites!].reverse() }));
  assert.ok(JSON.stringify(structuredClone(initial)) === JSON.stringify(layoutGraph(edit, space)));
});
