import { ok, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { layoutGraph } from "../../../src/modules/graph/layout/index.ts";

test("layoutGraph untangles avoidable crossings, keeps duplicate card widths, and breaks parent cycles at smallest ID", { tags: ["graph.whiteboard"] }, () => {
  const untangled = layoutGraph([
    { id: "a", width: 120, height: 60 },
    { id: "b", width: 120, height: 60 },
    { id: "c", width: 120, height: 60, prerequisites: ["b"] },
    { id: "d", width: 120, height: 60, prerequisites: ["a"] },
  ], { width: 800, height: 600, direction: "right" });
  const pos = new Map(untangled.cards.map(card => [card.id, card]));
  const aY = pos.get("a")!.y, bY = pos.get("b")!.y, cY = pos.get("c")!.y, dY = pos.get("d")!.y;
  ok((aY < bY) === (dY < cY), "avoidable crossing untangles");

  const dup = layoutGraph([
    { id: "d", width: 300, height: 80 },
    { id: "d", width: 200, height: 60 },
  ], { width: 800, height: 600, direction: "right" });
  strictEqual(dup.cards.find(c => c.id === "d")?.width, 300);

  const cyclic = layoutGraph([
    { id: "a", width: 100, height: 50, parent: "c" },
    { id: "b", width: 100, height: 50, parent: "c" },
    { id: "c", width: 100, height: 50, parent: "b" },
  ], { width: 800, height: 600, direction: "right" });
  ok(cyclic.issues.some(issue => issue.kind === "parent-circle" && issue.id === "b"));
});

test("layoutGraph preserves anchors by any group member, respects direction, and ignores collapsed on leaf cards", { tags: ["graph.whiteboard"] }, () => {
  const first = layoutGraph([
    { id: "m1", width: 120, height: 60 },
    { id: "m2", width: 120, height: 60, prerequisites: ["m1"] },
  ], { width: 800, height: 600, direction: "right" });
  const second = layoutGraph([
    { id: "a0", width: 120, height: 60 },
    { id: "m1", width: 120, height: 60, prerequisites: ["a0"] },
    { id: "m2", width: 120, height: 60, prerequisites: ["m1"] },
  ], { width: 800, height: 600, direction: "right", anchors: first.anchors });
  strictEqual(second.anchors[0]?.direction, "right");

  const leaf = layoutGraph([{ id: "solo", width: 120, height: 60, collapsed: true }], { width: 0, height: 0, direction: "down", anchors: first.anchors });
  strictEqual(leaf.cards[0]?.collapsed, false);
  ok(Number.isFinite(leaf.width) && Number.isFinite(leaf.height));
});
