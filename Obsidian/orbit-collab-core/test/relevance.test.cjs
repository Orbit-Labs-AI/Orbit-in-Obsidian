"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const relevance = require("../relevance");

const mention = (id, values = {}, extra = {}) => ({ id, nativeKind: "mention", conflicts: {}, source: { path: "Notes/a.md", structure: "paragraph" }, values: { title: "Ping", ...values }, ...extra });
const formal = (id, values = {}, extra = {}) => ({ id, nativeKind: "task", conflicts: {}, values: { title: "Work", status: "todo", owner: "bob", ...values }, ...extra });

test("converted mentions and assigned documents follow a record changed in place, even when the changed IDs look alike", () => {
  const records = [
    formal("t1", { sourceId: "a1111111-1111-4111-8111-11111111115b" }),
    formal("d1", {}, { assignees: ["alice"], source: { path: "Docs/one.md", structure: "document" } }),
  ];
  assert.equal(relevance.convertedMentions(records).has("a1111111-1111-4111-8111-11111111115b"), true);
  assert.deepEqual([...relevance.assignedDocuments(records, "alice")], ["Docs/one.md"]);
  records[0].values.sourceId = "a9999999-9999-4999-8999-99999999997b";
  assert.deepEqual([...relevance.convertedMentions(records)], ["a9999999-9999-4999-8999-99999999997b"]);
  records[1].source.path = "Docs/two.md";
  records[1].assignees = ["carol"];
  assert.deepEqual([...relevance.assignedDocuments(records, "alice")], []);
  assert.deepEqual([...relevance.assignedDocuments(records, "carol")], ["Docs/two.md"]);
});

test("each call hands out its own set", () => {
  const records = [formal("t1", { mentions: ["m1"] }), formal("d1", {}, { assignees: ["alice"], source: { path: "Docs/one.md", structure: "document" } })];
  relevance.convertedMentions(records).add("x");
  relevance.assignedDocuments(records, "alice").add("Docs/x.md");
  assert.deepEqual([...relevance.convertedMentions(records)], ["m1"]);
  assert.deepEqual([...relevance.assignedDocuments(records, "alice")], ["Docs/one.md"]);
  assert.deepEqual([...relevance.assignedDocuments(records, "")], []);
});

test("a formal task is related to its assignees, and to its owner while it waits for the owner", () => {
  assert.equal(relevance.taskRelated(formal("t", {}, { assignees: ["alice"] }), "alice"), true);
  assert.equal(relevance.taskRelated(formal("t", {}, { assignees: ["alice"] }), "bob"), false);
  assert.equal(relevance.taskRelated(formal("t", { status: "in-review" }, { assignees: ["alice"] }), "bob"), true);
  assert.equal(relevance.taskRelated(formal("t", {}, { assignees: [] }), "bob"), true);
  assert.equal(relevance.taskRelated(formal("t", { assignee: "alice" }), "alice"), true);
  assert.equal(relevance.taskRelated(formal("t", { archived: true }, { assignees: ["alice"] }), "alice"), false);
  assert.equal(relevance.taskRelated(formal("t", {}, { assignees: ["alice"], conflicts: { title: [] } }), "alice"), false);
  assert.equal(relevance.taskRelated({ id: "i", nativeKind: "todo", values: { owner: "bob" }, assignees: ["alice"] }, "bob"), false);
  assert.equal(relevance.taskRelated({ id: "i", nativeKind: "todo", values: {}, assignees: ["alice"] }, "alice"), true);
});

test("a mention is related to the people its own lines name, unless it became a task or repeats an assignment of its document", () => {
  const named = mention("m1", {}, { ownMentions: ["alice"], assignees: ["alice", "bob"] });
  assert.equal(relevance.mentionRelated(named, "alice"), true);
  assert.equal(relevance.mentionRelated(named, "bob"), false);
  assert.equal(relevance.mentionRelated(named, "alice", { converted: new Set(["m1"]) }), false);
  const inherited = mention("m2", {}, { ownMentions: [], broadcast: true });
  assert.equal(relevance.mentionRelated(inherited, "alice"), false);
  assert.equal(relevance.mentionRelated(inherited, "alice", { broadcast: true }), true);
  assert.equal(relevance.mentionRelated(inherited, "alice", { broadcast: true, assignedDocuments: new Set(["Notes/a.md"]) }), false);
  assert.equal(relevance.mentionRelated(mention("m3", {}, { assignees: ["alice"] }), "alice"), true);
  assert.equal(relevance.relatedTo(named, "alice"), true);
  assert.equal(relevance.relatedTo(formal("t", {}, { assignees: ["alice"] }), "alice"), true);
});
