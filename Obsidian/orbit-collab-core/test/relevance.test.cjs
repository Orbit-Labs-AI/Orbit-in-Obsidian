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

test("a vote's own @ line belongs to the vote: it is no mention of the people it names, while other mentions on the page are", () => {
  const voteLine = mention("v1", {}, { ownMentions: ["alice"], source: { path: "Notes/a.md", text: "@alice\n```orbit-decision\n{\"id\":\"d1\"}\n```" } });
  const quoted = mention("v2", {}, { ownMentions: ["alice"], source: { path: "Notes/a.md", text: "> @alice\n> ~~~~ orbit-decision\n> {\"id\":\"d2\"}\n> ~~~~" } });
  const plain = mention("p1", {}, { ownMentions: ["alice"], source: { path: "Notes/a.md", text: "@alice see the plan below" } });
  const other = mention("p2", {}, { ownMentions: ["alice"], source: { path: "Notes/a.md", text: "@alice\n```orbit-decision-old\n{}\n```" } });
  assert.equal(relevance.mentionRelated(voteLine, "alice"), false);
  assert.equal(relevance.mentionRelated(quoted, "alice"), false);
  assert.equal(relevance.mentionRelated(plain, "alice"), true);
  assert.equal(relevance.mentionRelated(other, "alice"), true);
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

const openDecision = (values = {}, extra = {}) => ({ id: "d1", conflicts: {}, values: { title: "Pick", status: "open", owner: "bob", eligible: ["alice", "bob"], ...values }, ...extra });
const vote = (state = {}) => ({ phase: "voting", deadline: "", counting: false, extensions: 0, unanswered: "", waiting: "", result: {}, tally: { ballots: [], void: [], editedAt: "" }, ...state });
const categories = (record, state, actor, options = {}) => relevance.decisionTodos(record, state, actor, options).map(todo => todo.category);

test("one rule says which decisions wait for a member, so Board and the reminders can never disagree", () => {
  const ballot = { id: "d1--alice", conflicts: {}, values: { decisionId: "d1", choices: ["a"] } };
  assert.deepEqual(categories(openDecision(), vote(), "alice"), ["vote"]);
  assert.deepEqual(categories(openDecision(), vote(), "alice", { ballot }), []);
  assert.deepEqual(categories(openDecision({ status: "draft" }), null, "bob"), ["draft"]);
  assert.deepEqual(categories(openDecision({ status: "draft" }), null, "alice"), []);
  assert.deepEqual(categories(openDecision({}, { archived: { by: "bob" } }), vote(), "alice"), []);
  assert.deepEqual(categories(openDecision({}, { conflicts: { title: ["a", "b"] } }), vote(), "alice"), []);
});

test("a vote edited after a member voted waits for that member again, as Identity's reminder says", () => {
  const ballot = { id: "d1--alice", conflicts: {}, values: { decisionId: "d1", choices: ["a"] } };
  const edited = vote({ tally: { ballots: [{ actor: "alice", preEdit: true }], void: [], editedAt: "2026-12-01T10:00:00.000Z" } });
  const todos = relevance.decisionTodos(openDecision(), edited, "alice", { ballot });
  assert.deepEqual(todos.map(todo => [todo.category, todo.variant, todo.key]), [["decision-edited", "edited", ["edited", "2026-12-01T10:00:00.000Z"]]]);
  const voided = vote({ tally: { ballots: [], void: [{ actor: "alice" }], editedAt: "2026-12-01T10:00:00.000Z" } });
  assert.equal(relevance.decisionTodos(openDecision(), voided, "alice", { ballot })[0].variant, "voided");
  assert.equal(relevance.decisionWaitsFor(openDecision(), edited, "alice", { ballot }), true);
});

test("when Other leads at the deadline the owner decides, also in a team with a tie-breaker", () => {
  const ended = vote({ phase: "ended", deadline: "2026-12-01T10:00:00.000Z", waiting: "owner", result: { other: true } });
  const team = { tieBreaker: "carol" };
  assert.deepEqual(categories(openDecision(), ended, "bob", { team }), ["decision-unanswered"]);
  assert.deepEqual(categories(openDecision(), ended, "carol", { team }), []);
  const tied = vote({ phase: "ended", deadline: "2026-12-01T10:00:00.000Z", waiting: "tiebreak", result: {} });
  assert.deepEqual(categories(openDecision(), tied, "carol", { team }), ["decision-tie"]);
  assert.deepEqual(categories(openDecision(), tied, "bob", { team }), ["decision-ended"]);
});

test("a vote that runs on for lack of answers waits for the tie-breaker, and its end is news, not work", () => {
  const extended = vote({ deadline: "2026-12-04T10:00:00.000Z", extensions: 1, unanswered: "empty" });
  assert.deepEqual(categories(openDecision(), extended, "carol", { team: { tieBreaker: "carol" } }), ["decision-unanswered"]);
  const ended = vote({ phase: "ended", deadline: "2026-12-01T10:00:00.000Z", result: {} });
  assert.deepEqual(categories(openDecision(), ended, "alice"), ["decision-ended"]);
  assert.equal(relevance.decisionWaitsFor(openDecision(), ended, "alice"), false);
});

test("an owner whose vote everyone answered is asked to end it, only while it has no deadline", () => {
  const all = vote({ tally: { ballots: [{ actor: "alice" }, { actor: "bob" }], void: [], editedAt: "" } });
  const ballot = { id: "d1--bob", conflicts: {}, values: { decisionId: "d1", choices: ["a"] } };
  assert.deepEqual(categories(openDecision(), all, "bob", { ballot }), ["decision-close"]);
  assert.deepEqual(categories(openDecision(), { ...all, deadline: "2026-12-09T10:00:00.000Z" }, "bob", { ballot }), []);
});

test("a task opens where it lives: a line in a note at that line, an earlier task note as a note, a task Orbit keeps as data in its details", () => {
  assert.equal(relevance.taskPlace({ source: { path: "Notes/a.md", line: 3 } }), "source");
  assert.equal(relevance.taskPlace({ source: { path: "团队/成员与分工/Bob (@bob)/任务与待办.md", managed: true } }), "details");
  assert.equal(relevance.taskPlace({ values: { note: "Collaboration/records/tasks/t1.md" } }), "note");
  assert.equal(relevance.taskPlace({ values: {} }), "details");
});
