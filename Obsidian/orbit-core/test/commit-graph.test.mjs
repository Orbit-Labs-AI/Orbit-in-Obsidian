import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { forAll } from "../../orbit-testkit/random.mjs";

const require = createRequire(import.meta.url);
const { CommitGraph, sees } = require("../node/commit-graph.js");

describe("the graph of commits", () => {
  it("knows for every two commits whether one is part of the other's past, in any order of reading and after a restart", async () => {
    await forAll({
      name: "commit-graph", trials: 60,
      gen: rng => Array.from({ length: 40 }, (_, n) => (n ? [...new Set(Array.from({ length: rng.pick([1, 1, 1, 2]) }, () => Math.max(0, n - rng.pick([1, 1, 2, 3, 7]))))] : [])),
      check(parents) {
        const past = parents.map(() => new Set()), graph = new CommitGraph(), late = new CommitGraph(), name = n => `commit ${n}`;
        parents.forEach((from, n) => { past[n].add(n); for (const parent of from) for (const at of past[parent]) past[n].add(at); graph.add(name(n), from.map(name)); });
        const visit = n => { if (late.of(name(n))) return; [...parents[n]].reverse().forEach(visit); late.add(name(n), parents[n].map(name)); };
        parents.forEach((_, n) => visit(parents.length - 1 - n));
        for (const known of [graph, late, CommitGraph.from(JSON.parse(JSON.stringify(graph.rows())))]) {
          parents.forEach((_, n) => parents.forEach((__, at) => assert.equal(sees(known.of(name(n)), known.of(name(at))), past[n].has(at), `${n} and ${at}`)));
          assert.deepEqual(parents.map((_, n) => known.of(name(n)).depth), parents.map((_, n) => graph.of(name(n)).depth));
        }
      },
    });
  });

  it("keeps one line for a history without branches, and leaves out a parent that was never read", () => {
    const graph = new CommitGraph();
    for (let n = 0; n < 5000; n += 1) graph.add(`c${n}`, [n ? `c${n - 1}` : "outside"]);
    assert.deepEqual([graph.tips.length, graph.of("c4999").place, graph.of("c0").parents], [1, 4999, []]);
    assert.ok(graph.of("c4999").seen === graph.of("c1").seen, "one list serves the whole line");
  });
});
