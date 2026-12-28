import assert from "node:assert/strict";
import { test } from "node:test";
import { Relations, type GraphTask } from "../../../src/modules/graph/relations.ts";

function task(id: string, fields: Partial<GraphTask> = {}): GraphTask {
  return { id, state: "open", ...fields };
}

test("a parent points to its part, a prerequisite to its follower, related appears once on both sides", () => {
  const graph = new Relations([
    task("a"), task("b", { parent: "a", prerequisites: ["c", "c"], related: ["d", "b", "d"] }),
    task("c"), task("d", { related: ["b"] }), task("e", { related: ["b"] }),
  ]);
  assert.deepEqual(graph.edges.map(({kind, from, to}) => [kind, from, to]), [
    ["parent", "a", "b"], ["blocks", "c", "b"], ["related", "b", "d"], ["related", "b", "e"],
  ]);
  assert.deepEqual(graph.related("b"), ["d", "e"]);
  assert.deepEqual(graph.related("e"), ["b"]);
});

test("the picker and the write guard share all seven refusals, including inline and existing links", () => {
  const graph = new Relations([
    task("p"), task("c", { parent: "p" }), task("g", { parent: "c" }), task("w", { prerequisites: ["p"] }),
    task("x", { conflicted: true }), task("i", { inline: true }), task("m", { kind: "other" }),
    task("free"), task("other"), task("inlinePart", { parent: "p", inline: true, prerequisites: ["w"] }),
  ]);
  assert.equal(graph.refusal("related", "p", "p")?.code, "self");
  assert.equal(graph.refusal("related", "p", "gone")?.code, "missing");
  assert.equal(graph.refusal("related", "p", "m")?.code, "notTask");
  assert.equal(graph.refusal("related", "x", "p")?.code, "conflicted");
  assert.equal(graph.refusal("parent", "free", "i")?.code, "inline");
  assert.equal(graph.refusal("blocks", "free", "i")?.code, "inline");
  assert.equal(graph.refusal("parent", "g", "p")?.code, "cycle");
  assert.equal(graph.refusal("blocks", "p", "g")?.code, "family");
  assert.equal(graph.refusal("blocks", "g", "p")?.code, "family");
  assert.equal(graph.refusal("parent", "w", "p")?.code, "cycle");
  assert.equal(graph.refusal("parent", "p", "inlinePart"), undefined);
  assert.equal(graph.refusal("blocks", "w", "inlinePart"), undefined);
  assert.equal(graph.refusal("related", "free", "i"), undefined);
  assert.equal(graph.refusal("blocks", "i", "free"), undefined);
  assert.equal(graph.refusal("parent", "p", "c"), undefined);
  assert.equal(graph.refusal("blocks", "p", "w"), undefined);
  assert.equal(graph.refusal("blocks", "free", "other"), undefined);
});

test("a refusal explains A waits for B, B for C, C for A, in the order a person reads it", () => {
  const graph = new Relations([task("A"), task("B", { prerequisites: ["C"] }), task("C", { prerequisites: ["A"] })]);
  assert.deepEqual(graph.refusal("blocks", "B", "A"), {
    code: "cycle", path: ["A", "B", "C", "A"], via: ["waitsFor", "waitsFor", "waitsFor"],
  });
});

test("moving a subtree cannot make a prerequisite a relative or close a loop through a frame", () => {
  const graph = new Relations([
    task("p"), task("q", { parent: "p" }), task("s"), task("c", { parent: "s", prerequisites: ["p"] }),
    task("x", { prerequisites: ["s"] }), task("y", { prerequisites: ["x"] }),
  ]);
  assert.equal(graph.refusal("parent", "q", "s")?.code, "family");
  assert.equal(graph.refusal("parent", "s", "y")?.code, "cycle");
  assert.deepEqual(graph.refusal("blocks", "y", "c"), {
    code: "cycle", path: ["c", "y", "x", "s", "c"], via: ["waitsFor", "waitsFor", "waitsFor", "contains"],
  });
  assert.equal(graph.refusal("parent", "p", "s")?.code, "family");
});

test("both insertion orders and a mutual wait between two frames are refused before they deadlock", () => {
  const partFirst = new Relations([task("p"), task("a", { parent: "p", prerequisites: ["x"] }), task("x")]);
  assert.equal(partFirst.refusal("blocks", "p", "x")?.code, "cycle");
  const frameFirst = new Relations([task("p"), task("a", { parent: "p" }), task("x", { prerequisites: ["p"] })]);
  assert.equal(frameFirst.refusal("blocks", "x", "a")?.code, "cycle");
  const mutual = new Relations([
    task("p"), task("a", { parent: "p", prerequisites: ["q"] }), task("q"), task("b", { parent: "q" }),
  ]);
  assert.equal(mutual.refusal("blocks", "p", "b")?.code, "cycle");
});

test("moving a part drops both inherited waits and membership of the old frame before checking the new one", () => {
  const graph = new Relations([
    task("old", { prerequisites: ["first"] }), task("part", { parent: "old" }),
    task("first"), task("last", { prerequisites: ["old"] }),
  ]);
  assert.equal(graph.refusal("parent", "first", "part"), undefined);
  assert.equal(graph.refusal("parent", "last", "part"), undefined);
});

test("a merge marks exactly the directed relations on a circle, never a related line", () => {
  const graph = new Relations([
    task("a", { prerequisites: ["c"] }), task("b", { parent: "a" }),
    task("c", { prerequisites: ["b"], related: ["a"] }), task("d", { parent: "a" }),
  ]);
  assert.deepEqual(graph.edges.filter(edge => edge.cycle).map(edge => [edge.kind, edge.from, edge.to]), [
    ["blocks", "c", "a"], ["parent", "a", "b"], ["blocks", "b", "c"],
  ]);
  assert.deepEqual(graph.cycles.map(c => c.path), [["a", "c", "b", "a"]]);
});

test("preparing once reads no records again; re-reading sees in-place edits and replacements", () => {
  const before = "11111111-2222-3333-4444-555555555555", after = "11111111-2922-3333-4444-555555555555";
  const prerequisites: string[] = [], related: string[] = [];
  const child = { ...task("child"), prerequisites, related, parent: before };
  const records = [task(before), task(after), child, task("x"), task("y")];
  const first = new Relations(records);
  child.parent = after;
  prerequisites.push("x");
  related.push("y");
  records[0] = task(before, { conflicted: true });
  const second = new Relations(records);
  assert.equal(first.refusal("blocks", before, "child")?.code, "family");
  assert.equal(first.refusal("related", before, "x"), undefined);
  assert.deepEqual(first.related("y"), []);
  assert.equal(second.refusal("blocks", after, "child")?.code, "family");
  assert.equal(second.refusal("related", before, "x")?.code, "conflicted");
  assert.deepEqual(second.related("y"), ["child"]);
  assert.equal(second.refusal("blocks", "child", "x")?.code, "cycle");
  records[0] = task(before, { kind: "other" });
  assert.equal(new Relations(records).refusal("related", before, "x")?.code, "notTask");
});

test("moving a clean task under a parent in an existing cycle is refused with the cycle, while unrelated links stay allowed", () => {
  const graph = new Relations([
    task("A", { prerequisites: ["B"] }),
    task("B", { prerequisites: ["A"] }),
    task("C"),
    task("P", { parent: "Q" }),
    task("Q", { parent: "P" }),
  ]);
  assert.deepEqual(graph.refusal("parent", "A", "C"), {
    code: "cycle",
    path: ["C", "A", "B", "A", "C"],
    via: ["partOf", "waitsFor", "waitsFor", "contains"],
  });
  assert.equal(graph.refusal("parent", "C", "A"), undefined);
  assert.equal(graph.refusal("blocks", "A", "C"), undefined);
  assert.equal(graph.refusal("blocks", "C", "A"), undefined);
  assert.equal(graph.refusal("parent", "P", "C"), undefined);
});

test("one ID shared by a formal task and another kind of record is flagged as a duplicate regardless of order", () => {
  const pair: GraphTask[] = [task("mix"), task("mix", { kind: "other" }), task("other")];
  for (const list of [pair, [...pair].reverse()]) {
    const graph = new Relations(list);
    assert.deepEqual([...graph.duplicates], ["mix"]);
    assert.equal(graph.refusal("blocks", "mix", "other")?.code, "conflicted");
  }
});
