import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const GRAPH_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../tasks/task-graph.js");
const taskGraphModule = require(GRAPH_PATH);
const { createTaskGraph } = taskGraphModule;

const INLINE = "Indent it in its note.";
const task = (id, values = {}, extra = {}) => ({ id, nativeKind: "task", conflicts: {}, values: { parentId: "", blockedBy: [], related: [], ...values }, ...extra });
const graphFor = options => createTaskGraph({ inlineReason: INLINE, ...options });

describe("task graph: edges and the checks of a new edge", () => {
  it("parent runs from a parent to its subtask, blocks from a prerequisite to the task that waits, and related is stored once on either side", () => {
    const graph = graphFor();
    const records = [task("a"), task("b", { parentId: "a", blockedBy: ["c"], related: ["d"] }), task("c"), task("d"), task("e", {}, { relatedIds: ["b"] })];
    const edges = graph.edgesOf(records).map(({ kind, from, to, key }) => ({ kind, from, to, key }));
    assert.deepEqual(edges, [
      { kind: "parent", from: "a", to: "b", key: "parent:a:b" },
      { kind: "blocks", from: "c", to: "b", key: "blocks:c:b" },
      { kind: "related", from: "b", to: "d", key: "related:b:d" },
      { kind: "related", from: "b", to: "e", key: "related:b:e" },
    ]);
    const twice = [task("x", { related: ["y"] }), task("y", { related: ["x"] }, { relatedIds: ["x"] })];
    assert.deepEqual(graph.edgesOf(twice).map(edge => edge.key), ["related:x:y"]);
  });

  it("refusal names why an edge of each kind cannot be added, or gives an empty reason when it can", () => {
    const graph = graphFor({ nonFormalKinds: ["mention"] });
    const { REASONS } = graph;
    const records = [
      task("p"), task("c", { parentId: "p" }), task("g", { parentId: "c" }), task("w", { blockedBy: ["p"] }),
      task("x", {}, { conflicts: { title: ["a", "b"] } }), task("i", {}, { source: { path: "Note.md" } }),
      { id: "m", nativeKind: "mention", values: {} }, task("free"), task("other"),
    ];
    assert.equal(graph.refusal(records, "related", "p", "p"), REASONS.self);
    assert.equal(graph.refusal(records, "related", "p", "gone"), REASONS.missing);
    assert.equal(graph.refusal(records, "related", "p", "m"), REASONS.notTask);
    assert.equal(graph.refusal(records, "related", "p", "x"), REASONS.conflicted);
    assert.equal(graph.refusal(records, "parent", "free", "i"), REASONS.inline);
    assert.equal(graph.refusal(records, "parent", "g", "p"), REASONS.cycle);
    assert.equal(graph.refusal(records, "blocks", "p", "c"), REASONS.family);
    assert.equal(graph.refusal(records, "parent", "w", "p"), REASONS.cycle);
    assert.equal(graph.refusal(records, "parent", "p", "c"), "", "an edge that exists is no refusal");
    assert.equal(graph.refusal(records, "blocks", "p", "w"), "");
    assert.equal(graph.refusal(records, "blocks", "free", "other"), "");
    assert.equal(graph.refusal(records, "unknown", "free", "other"), REASONS.missing);
  });

  it("cycleKeys holds the directed edges on a cycle and no related edge", () => {
    const graph = graphFor();
    const records = [task("a", { blockedBy: ["c"] }), task("b", { parentId: "a" }), task("c", { blockedBy: ["b"], related: ["a"] }), task("d", { parentId: "a" })];
    assert.deepEqual([...graph.cycleKeys(records)].sort(), ["blocks:b:c", "blocks:c:a", "parent:a:b"]);
  });

  it("relatedOf unions both directions, without the task itself or a repeat", () => {
    const graph = graphFor();
    assert.deepEqual(graph.relatedOf(task("a", { related: ["b", "a", "c", "b", ""] }, { relatedIds: ["c", "d", 7] })), ["b", "c", "d"]);
    assert.deepEqual(graph.relatedOf(null), []);
  });

  it("layered places prerequisites and parents in earlier columns and spreads related clusters", () => {
    const graph = graphFor();
    const records = [task("a"), task("b", { parentId: "a" }), task("c", { blockedBy: ["b"] }), task("r1", { related: ["r2"] }), task("r2")];
    const places = graph.layered(records, ["a", "b", "c", "r1", "r2"], { width: 100, gapX: 20, grid: 1 });
    assert.deepEqual([places.get("a").x, places.get("b").x, places.get("c").x], [0, 120, 240]);
    assert.equal(places.get("r2").x, 120);
  });
});

describe("task graph: the cache follows every field a caller can change", () => {
  it("a task reparented in place is seen, also when the old and new parent look alike to a sampled signature", () => {
    const graph = graphFor();
    const oldParent = "11111111-2222-3333-4444-555555555555", newParent = "11111111-2922-3333-4444-555555555555";
    const records = [task(oldParent), task(newParent), task("child", { parentId: oldParent })];
    assert.deepEqual(graph.edgesOf(records).map(edge => edge.key), [`parent:${oldParent}:child`]);
    records[2].values.parentId = newParent;
    assert.deepEqual(graph.edgesOf(records).map(edge => edge.key), [`parent:${newParent}:child`]);
  });

  it("an element replaced by a new record with the same dependencies is seen", () => {
    const graph = graphFor();
    const records = [task("a"), task("b")];
    assert.equal(graph.refusal(records, "related", "a", "b"), "");
    records[1] = task("b", {}, { conflicts: { title: ["x", "y"] } });
    assert.equal(graph.refusal(records, "related", "a", "b"), graph.REASONS.conflicted);
  });

  it("in-place changes of related, relatedIds, blockedBy and the kind are seen", () => {
    const graph = graphFor({ nonFormalKinds: ["request"] });
    const records = [task("a"), task("b")];
    assert.equal(graph.edgesOf(records).length, 0);
    records[0].values.related.push("b");
    assert.deepEqual(graph.edgesOf(records).map(edge => edge.key), ["related:a:b"]);
    records[0].values.related.length = 0;
    records[1].relatedIds = ["a"];
    assert.deepEqual(graph.edgesOf(records).map(edge => edge.key), ["related:a:b"]);
    records[1].values.blockedBy = ["a"];
    assert.deepEqual(graph.edgesOf(records).map(edge => edge.key).sort(), ["blocks:a:b", "related:a:b"]);
    records[1].nativeKind = "request";
    assert.equal(graph.refusal(records, "related", "a", "b"), graph.REASONS.notTask);
  });

  it("prepare() builds one graph for many checks of one picker", () => {
    const graph = graphFor();
    const records = Array.from({ length: 50 }, (_, index) => task(`t${index}`, { parentId: index ? `t${index - 1}` : "" }));
    let reads = 0;
    const counted = new Proxy(records, { get(target, property, receiver) { if (typeof property === "string" && /^\d+$/.test(property)) reads += 1; return Reflect.get(target, property, receiver); } });
    const prepared = graph.prepare(counted);
    const afterPrepare = reads;
    const reasons = records.map(record => prepared.refusal("parent", record.id, "t0"));
    assert.equal(reads, afterPrepare, "the prepared checks read no record again");
    assert.equal(reasons[0], graph.REASONS.self);
    assert.equal(reasons[49], graph.REASONS.cycle);
    assert.deepEqual(prepared.edges().length, 49);
    assert.equal(prepared.cycleKeys().size, 0);
    const before = reads;
    graph.refusal(counted, "parent", "t1", "t0");
    assert.ok(reads - before >= records.length, "an unprepared check reads the records to validate its cache");
  });
});

describe("task graph: suite semantics", () => {
  it("the graph is pure: records in, plain values out; it loads without any module, so it reads no vault, imports no Obsidian and translates nothing", () => {
    const module = { exports: {} };
    new Function("require", "module", "exports", fs.readFileSync(GRAPH_PATH, "utf8"))(specifier => { throw new Error(`task-graph.js requires ${specifier}`); }, module, module.exports);
    const graph = module.exports.createTaskGraph({ inlineReason: INLINE });
    assert.equal(graph.refusal([task("a"), task("b")], "blocks", "a", "b"), "");
  });

  it("the module carries no default graph of one suite: a graph needs the suite's inline reason", () => {
    assert.deepEqual(Object.keys(taskGraphModule).sort(), ["TASK_GRAPH_MAX_INTERNED_STRINGS", "createTaskGraph", "relatedOf"]);
    assert.throws(() => createTaskGraph(), TypeError);
    assert.equal(graphFor().REASONS.inline, INLINE);
  });
});
