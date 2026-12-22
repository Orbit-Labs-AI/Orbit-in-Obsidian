import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { buildGraph, plan, scan, evaluate, keyOf, pathKey } = require("../reference-providers.js");

const doc = (path, state = "live", extra = {}) => ({ path, state, ...extra });
const task = (id, extra = {}) => ({ kind: "task", id, category: "tasks", title: id, ...extra });
const byKey = (result, key) => result.items.find(item => item.key === key);
const sharedOf = (result, key) => result.shared.find(item => item.key === key);

describe("the reference graph", () => {
  it("counts a task linked to two documents down by one and collects it with the second", () => {
    const records = [task("t", { home: { path: "Tasks.md", subject: false }, refs: ["A.md", "B.md"] })];
    const graph = buildGraph({ documents: [doc("Tasks.md"), doc("A.md"), doc("B.md")], records });
    const first = plan(graph, { paths: ["A.md"] });
    assert.equal(first.affected, false);
    assert.deepEqual(sharedOf(first, "task:t"), { key: "task:t", kind: "task", id: "t", category: "tasks", before: 2, after: 1, documents: ["A.md"] });
    const later = buildGraph({ documents: [doc("Tasks.md"), doc("A.md", "archived"), doc("B.md")], records });
    const second = plan(later, { paths: ["B.md"] });
    assert.equal(second.affected, true);
    assert.equal(byKey(second, "task:t").reason, "documents");
    assert.equal(byKey(second, "task:t").before, 1);
    assert.equal(byKey(second, "task:t").after, 0);
    assert.equal(byKey(second, "task:t").choice, "archive");
  });

  it("archives a parent with the last of its subtasks that live in different documents", () => {
    const records = [
      task("p", { home: { path: "Tasks.md", subject: false } }),
      task("s1", { home: { path: "Tasks.md", subject: false }, refs: ["A.md"] }),
      task("s2", { home: { path: "Tasks.md", subject: false }, refs: ["B.md"] }),
    ];
    records[0].chain = [keyOf("task", "s1"), keyOf("task", "s2")];
    const graph = buildGraph({ documents: [doc("Tasks.md"), doc("A.md"), doc("B.md")], records });
    const first = plan(graph, { paths: ["A.md"] });
    assert.deepEqual(first.items.map(item => item.key), ["task:s1"]);
    const second = plan(graph, { paths: ["A.md", "B.md"] });
    const parent = byKey(second, "task:p");
    assert.equal(parent.reason, "chain");
    assert.equal(parent.category, "chain");
    assert.deepEqual([...parent.via].sort(), ["task:s1", "task:s2"]);
  });

  it("collects three levels of chain at once and keeps them all when the leaf is kept", () => {
    const records = [
      task("g", { chain: ["task:p"] }),
      task("p", { chain: ["task:s"] }),
      task("s", { refs: ["A.md"] }),
    ];
    const graph = buildGraph({ documents: [doc("A.md")], records });
    const result = plan(graph, { paths: ["A.md"] });
    assert.deepEqual(result.items.map(item => [item.key, item.reason]).sort(), [["task:g", "chain"], ["task:p", "chain"], ["task:s", "documents"]]);
    const kept = plan(graph, { paths: ["A.md"], choices: new Map([["task:s", "keep"]]) });
    assert.deepEqual(kept.items.map(item => [item.key, item.choice, item.kept]).sort(), [["task:g", "keep", true], ["task:p", "keep", true], ["task:s", "keep", true]]);
  });

  it("honours an explicit archive of a parent whose kept subtask would otherwise keep it", () => {
    const records = [task("p", { chain: ["task:s"] }), task("q", { chain: ["task:p"] }), task("s", { refs: ["A.md"] })];
    const graph = buildGraph({ documents: [doc("A.md")], records });
    const result = plan(graph, { paths: ["A.md"], choices: new Map([["task:s", "keep"], ["task:p", "archive"]]) });
    assert.equal(byKey(result, "task:s").choice, "keep");
    assert.equal(byKey(result, "task:p").choice, "archive");
    assert.equal(byKey(result, "task:q").choice, "archive");
  });

  it("collects a cycle of task references with the document its only exit depends on", () => {
    const records = [task("a", { chain: ["task:b"] }), task("b", { chain: ["task:a", "task:c"] }), task("c", { refs: ["A.md"] })];
    const graph = buildGraph({ documents: [doc("A.md")], records });
    const result = plan(graph, { paths: ["A.md"] });
    assert.deepEqual(result.items.map(item => item.key).sort(), ["task:a", "task:b", "task:c"]);
    const cycles = scan(buildGraph({ documents: [doc("A.md", "archived")], records })).filter(finding => finding.type === "cycle");
    assert.deepEqual(cycles.map(finding => finding.keys), [["task:a", "task:b"]]);
  });

  it("lets a family without pages of its own follow its last page: a parent and a typed subtask go with the only page of their family", () => {
    const records = [task("p", { chain: ["task:s1", "task:s2"] }), task("s1", { refs: ["A.md"] }), task("s2", { home: { path: "Tasks.md", subject: false } })];
    const graph = buildGraph({ documents: [doc("A.md"), doc("Tasks.md")], records });
    const result = plan(graph, { paths: ["A.md"] });
    assert.deepEqual(result.items.map(item => item.key).sort(), ["task:p", "task:s1", "task:s2"]);
    assert.deepEqual(result.items.filter(item => item.reason === "chain").map(item => item.key).sort(), ["task:p", "task:s2"]);
    assert.equal(evaluate(graph, { removed: new Set(["A.md"]) }).dead.get("task:p"), "chain");
  });

  it("archive chain: a parent whose only page goes takes its subtasks without pages, and none of them is shared", () => {
    const records = [task("p", { refs: ["P.md"], chain: ["task:a", "task:b"] }), task("a"), task("b")];
    const graph = buildGraph({ documents: [doc("P.md")], records });
    const result = plan(graph, { paths: ["P.md"], action: "delete" });
    assert.deepEqual(result.items.map(item => [item.key, item.reason]).sort(), [["task:a", "chain"], ["task:b", "chain"], ["task:p", "documents"]]);
    assert.deepEqual(result.shared, []);
    assert.equal(result.counts.chain.items, 2);
    assert.deepEqual(byKey(result, "task:a").via, ["task:p"]);
  });

  it("archive chain: subtasks with pages and a parent without one; the parent stays while one subtask keeps a page", () => {
    const records = [task("p", { chain: ["task:a", "task:b"] }), task("a", { refs: ["A.md"] }), task("b", { refs: ["B.md"] })];
    const graph = buildGraph({ documents: [doc("A.md"), doc("B.md")], records });
    assert.deepEqual(plan(graph, { paths: ["A.md"] }).items.map(item => item.key), ["task:a"]);
    assert.deepEqual(plan(graph, { paths: ["A.md", "B.md"] }).items.map(item => item.key).sort(), ["task:a", "task:b", "task:p"]);
  });

  it("archive chain: a prerequisite chain and a ring of related tasks go with the one page they hang on", () => {
    const chain = buildGraph({ documents: [doc("C.md")], records: [task("x", { chain: ["task:y"] }), task("y", { chain: ["task:z"] }), task("z", { refs: ["C.md"] })] });
    assert.deepEqual(plan(chain, { paths: ["C.md"] }).items.map(item => item.key).sort(), ["task:x", "task:y", "task:z"]);
    const ring = buildGraph({ documents: [doc("R.md")], records: [task("r1", { refs: ["R.md"], chain: ["task:r2"] }), task("r2", { chain: ["task:r3"] }), task("r3", { chain: ["task:r1"] })] });
    assert.deepEqual(plan(ring, { paths: ["R.md"] }).items.map(item => item.key).sort(), ["task:r1", "task:r2", "task:r3"]);
  });

  it("archive chain: an item with two pages keeps the one that stays and is shared; a family with no page at all is left alone", () => {
    const graph = buildGraph({ documents: [doc("A.md"), doc("B.md"), doc("Other.md")], records: [task("t", { refs: ["A.md", "B.md"], chain: ["task:u"] }), task("u"), task("free1", { chain: ["task:free2"] }), task("free2")] });
    const result = plan(graph, { paths: ["A.md"] });
    assert.deepEqual(result.items, []);
    assert.deepEqual(result.shared.map(item => [item.key, item.before, item.after]), [["task:t", 2, 1]]);
    assert.equal(evaluate(graph, { removed: new Set(["A.md", "B.md"]) }).live.get("task:free1"), "independent");
  });

  it("marks a decision with a home and a linked page as shared, and collects it with both", () => {
    const records = [{ kind: "decision", id: "d", category: "decisions", refs: ["Home.md", "Linked.md"], may: { archive: true, delete: true } }];
    const graph = buildGraph({ documents: [doc("Home.md"), doc("Linked.md")], records });
    assert.equal(sharedOf(plan(graph, { paths: ["Home.md"] }), "decision:d").after, 1);
    const both = plan(graph, { paths: ["Home.md", "Linked.md"], action: "delete", choices: { "decision:d": "delete" } });
    assert.equal(byKey(both, "decision:d").choice, "delete");
    assert.equal(both.counts.decisions.delete, 1);
  });

  it("settles a review in flight, mentions, threads and their to-dos with the page", () => {
    const records = [
      { kind: "review", id: "Page.md", category: "reviews", home: { path: "Page.md" }, written: "derived", may: { keep: false } },
      { kind: "mention", id: "m", category: "mentions", home: { path: "Page.md" }, people: ["bob"], may: { keep: false, rescue: true } },
      { kind: "comment", id: "c", category: "comments", home: { path: "Page.md" }, may: { keep: true, rescue: true, delete: true } },
      { kind: "comment", id: "r", category: "comments", of: "comment:c" },
      { kind: "todo", id: "mention:m>bob", category: "notifications", of: "mention:m", written: "derived" },
    ];
    const graph = buildGraph({ documents: [doc("Page.md")], records });
    const result = plan(graph, { paths: ["Page.md"], choices: { "mention:m": "keep" } });
    assert.equal(byKey(result, "review:Page.md").fixed, true);
    assert.equal(byKey(result, "review:Page.md").reason, "home");
    assert.equal(byKey(result, "mention:m").choice, "keep");
    assert.equal(byKey(result, "mention:m").fixed, false);
    assert.equal(byKey(result, "comment:r").reason, "owner");
    assert.equal(byKey(result, "todo:mention:m>bob").reason, "owner");
    assert.equal(result.counts.comments.items, 1, "a reply is folded under its thread");
  });

  it("collects an attachment with its only user and marks one with two users or a canvas", () => {
    const graph = buildGraph({
      documents: [doc("A.md"), doc("B.md"), doc("Board.canvas"), doc("a.png", "live", { attachment: true }), doc("b.png", "live", { attachment: true }), doc("c.png", "live", { attachment: true })],
      uses: [{ from: "A.md", to: "a.png" }, { from: "A.md", to: "b.png" }, { from: "B.md", to: "b.png" }, { from: "A.md", to: "c.png" }, { from: "Board.canvas", to: "c.png" }],
    });
    const result = plan(graph, { paths: ["A.md"], action: "delete", choices: { "attachment:a.png": "delete" } });
    assert.deepEqual(result.attachments.collected.map(item => [item.path, item.choice]), [["a.png", "delete"]]);
    assert.deepEqual(result.attachments.shared.map(item => [item.path, item.before, item.after]).sort(), [["b.png", 2, 1], ["c.png", 2, 1]]);
  });

  it("lists the live notes whose links will show the Archive chip, never as pointers", () => {
    const graph = buildGraph({ documents: [doc("A.md"), doc("B.md"), doc("C.md", "archived")], links: [{ from: "B.md", to: "A.md" }, { from: "C.md", to: "A.md" }] });
    const result = plan(graph, { paths: ["A.md"] });
    assert.deepEqual(result.links, [{ from: "B.md", to: "A.md" }]);
    assert.equal(result.affected, false);
  });

  it("leaves an item that the actor may not change kept and names the person in charge", () => {
    const graph = buildGraph({ documents: [doc("A.md")], records: [task("t", { refs: ["A.md"], owner: "carol", incharge: "carol", may: { archive: false } })] });
    const item = byKey(plan(graph, { paths: ["A.md"], choices: { "task:t": "archive" } }), "task:t");
    assert.deepEqual([item.choice, item.locked, item.fixed, item.incharge], ["keep", true, true, "carol"]);
  });

  it("expands a folder to every document below it and treats Unicode spellings as one path", () => {
    const composed = "Caf\u{e9}.md", decomposed = "Cafe\u{301}.md";
    const graph = buildGraph({ documents: [doc("F/one.md"), doc("F/sub/two.md"), doc("G/three.md"), doc(composed)],
      records: [task("t", { refs: ["F/sub/two.md"] }), task("u", { refs: [decomposed] })] });
    const result = plan(graph, { paths: ["F"] });
    assert.deepEqual(result.documents.map(item => item.path).sort(), ["F/one.md", "F/sub/two.md"]);
    assert.ok(byKey(result, "task:t"));
    assert.equal(pathKey(decomposed), composed);
    assert.ok(byKey(plan(graph, { paths: [composed] }), "task:u"));
  });

  it("applies earlier choices: a kept pin keeps an item, an archived fact keeps it out of every count", () => {
    const records = [task("t", { refs: ["A.md"] }), task("p", { chain: ["task:t"] })];
    const graph = buildGraph({ documents: [doc("A.md", "archived")], records });
    assert.equal(evaluate(graph, { pins: new Set(["task:t"]) }).live.get("task:p"), "downstream");
    const findings = scan(graph, { facts: { archived: ["task:t", "task:p"] } });
    assert.deepEqual(findings.filter(item => item.type === "leak"), []);
    assert.deepEqual(scan(graph).filter(item => item.type === "leak").map(item => item.key).sort(), ["task:p", "task:t"]);
  });

  it("finds dangling pointers, orphans and unused attachments", () => {
    const graph = buildGraph({
      documents: [doc("Gone.md", "missing"), doc("x.png", "live", { attachment: true }), doc("Store/y.png", "live", { attachment: true, managed: true })],
      records: [task("t", { refs: ["Gone.md"] }), { kind: "position", id: "z", of: "task:z", written: "derived" }, { kind: "comment", id: "r", of: "comment:root" }],
    });
    const types = scan(graph).map(item => [item.type, item.key || item.path]).sort();
    assert.deepEqual(types, [["dangling", "task:t"], ["orphan", "comment:r"], ["orphan", "position:z"], ["orphan-attachment", "x.png"]]);
  });

  it("plans a folder of five hundred documents with a bounded number of passes over its records", () => {
    const documents = [], records = [];
    for (let i = 0; i < 500; i++) {
      documents.push(doc("Big/" + i + ".md"));
      records.push(task("t" + i, { refs: ["Big/" + i + ".md", "Other.md"] }));
      records.push({ kind: "mention", id: "m" + i, category: "mentions", home: { path: "Big/" + i + ".md" } });
    }
    documents.push(doc("Other.md"));
    const graph = buildGraph({ documents, records });
    let visits = 0;
    const values = graph.nodes.values.bind(graph.nodes);
    graph.nodes.values = function* () {
      for (const node of values()) { visits++; yield node; }
    };
    const result = plan(graph, { paths: ["Big"] });
    assert.equal(result.items.length, 500);
    assert.equal(result.shared.length, 500);
    assert.ok(visits <= 9 * records.length, `planning visited ${visits} nodes for ${records.length} records`);
  });
});
