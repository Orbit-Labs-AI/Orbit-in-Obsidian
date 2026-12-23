"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { canvasData } = require("../canvas");

function task(id, status = "todo") { return { id, values: { title: "Work", status, blockedBy: [] }, assignees: ["alice"], source: { path: "Notes/work.md", blockId: `orbit-${id}`, linkId: `orbit-${id}` } }; }

test("Canvas uses native file cards, block references, groups and unique dependency edges", () => {
  const first = task("first"), second = task("second", "in-progress"); second.values.blockedBy = ["first", "first", "outside-filter"];
  const data = canvasData([first, second], { actor: "alice" });
  assert.deepEqual(data.nodes.filter(node => node.type === "file").map(node => [node.file, node.subpath]), [["Notes/work.md", "#^orbit-first"], ["Notes/work.md", "#^orbit-second"]]);
  assert.equal(data.edges.length, 1); assert.equal(data.edges[0].fromNode, "task-first");
  assert.equal(new Set(data.nodes.map(node => node.id)).size, data.nodes.length);
  for (const node of data.nodes) for (const field of ["x", "y", "width", "height"]) assert.equal(Number.isInteger(node[field]), true);
});

test("Canvas groups inline to-dos by the status shown on their cards and defaults only an empty status", () => {
  const items = ["done", "canceled", ""].map((status, i) => ({ ...task("item" + i, status), nativeKind: "todo" }));
  const { nodes } = canvasData(items);
  for (const [i, status] of ["done", "canceled", "todo"].entries()) {
    const card = nodes.find(n => n.id === "task-item" + i);
    assert.ok(card.text.includes("@alice · " + status));
    assert.equal(card.x, nodes.find(n => n.label === status).x + 20);
  }
});

test("Canvas escapes task captions, refuses duplicate IDs and has a bounded size", () => {
  const record = task("one"); record.values.title = "![remote](https://example.invalid/image) <img>";
  const caption = canvasData([record]).nodes.find(node => node.id === "task-one").text;
  assert.match(caption, /\\!\\\[/); assert.match(caption, /\\<img\\>/);
  assert.throws(() => canvasData([record, record]), /unique/);
  assert.throws(() => canvasData(Array(201).fill(record)), /1–200/);
});
