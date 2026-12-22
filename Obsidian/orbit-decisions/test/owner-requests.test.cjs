"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

const { voteTeam, refusalOf, MINUTE } = require("./helpers/vote-team.cjs");

const { reviewState } = require(path.resolve(__dirname, "../../orbit-core/collab/review-state.js"));

const REVIEW = {
  title: "审阅：Agent page", options: [{ id: "approve", label: "通过" }, { id: "revise", label: "需修改" }], eligible: ["bob"],
  rationale: "审阅 [[Notes/Agent page|Agent page]] · @alice",
};
const GONE = "Notes/Gone.md";

const pageOf = (device, id) => {
  const ballots = device.journal.list("ballot").filter(ballot => ballot.values.decisionId === id);
  const { state, round } = reviewState({ Author: ["agent"], Reviewer: ["bob"], Owner: "alice" }, { decision: device.get(id), ballots });
  return `${state}, round ${round}`;
};

function deletePageOf(screen, id) {
  screen.host.api.documentLifecycle = { version: 1, status: file => ({ state: file === GONE ? "deleted" : "unknown", path: file, at: Date.now(), by: "bob", commit: "c1" }), history: () => [], deletedPaths: () => [GONE] };
  screen.app.plugins.plugins["orbit-decisions"] = { api: { version: 1, documentBound: key => (key === id ? { path: GONE, at: Date.now(), by: "bob", commit: "c1" } : null) } };
}

describe("what an agent may do with a decision in its owner's name", () => {
  it("a page review is decided on its page: its owner's agent can neither conclude it as approved nor reopen it, and the page keeps waiting for its reviewer", async t => {
    const team = voteTeam(t), alice = await team.device("alice"), bob = await team.device("bob");
    const id = await alice.decide(REVIEW);
    await team.sync();
    const { request } = await alice.screen();
    team.pass(MINUTE);
    for (const outcome of ["approve", "revise"]) {
      assert.equal(await refusalOf(() => request({ operation: "decision.conclude", id, expectedHeads: alice.heads(id), outcome })), "review");
    }
    await team.sync();
    assert.equal(pageOf(bob, id), "pending, round 1");

    await bob.vote(id, ["approve"]);
    await bob.api.mutate("decision", id, { status: "closed", outcome: "approve" });
    await team.sync();
    assert.equal(pageOf(alice, id), "approved, round 1");
    assert.equal(await refusalOf(() => request({ operation: "decision.open", id, expectedHeads: alice.heads(id) })), "review");
    await team.sync();
    assert.equal(pageOf(bob, id), "approved, round 1");
  });

  it("a decision whose page was deleted refuses a conclusion, a reopening, its application to a task and its deletion, as it refuses an edit", async t => {
    const team = voteTeam(t), alice = await team.device("alice");
    const id = await alice.decide({ status: "closed", outcome: "a" });
    const screen = await alice.screen(), { request } = screen, before = alice.heads(id);
    deletePageOf(screen, id);
    for (const message of [
      { operation: "decision.conclude", outcome: "b" }, { operation: "decision.open" }, { operation: "decision.edit", patch: { title: "Other" } },
      { operation: "decision.delete" }, { operation: "decision.apply", confirmed: true, expectedTaskHeads: [], patch: { status: "done" } },
    ]) {
      assert.equal(await refusalOf(() => request({ id, expectedHeads: before, ...message })), "archived", message.operation);
    }
    assert.deepEqual(alice.heads(id), before);
  });

  it("an archived decision is deleted only after it is unarchived, by an agent as in the dialog", async t => {
    const team = voteTeam(t), alice = await team.device("alice");
    const id = await alice.decide();
    const { request } = await alice.screen();
    await alice.api.archive("decision", id, { expectedHeads: alice.heads(id) });
    assert.equal(await refusalOf(() => request({ operation: "decision.delete", id, expectedHeads: alice.heads(id) })), "archived");
    assert.ok(alice.get(id), "the archived decision is still there");
    await alice.api.unarchive("decision", id);
    assert.equal(await refusalOf(() => request({ operation: "decision.delete", id, expectedHeads: alice.heads(id) })), "accepted");
    assert.equal(alice.get(id), null);
  });

  it("an owner's agent still opens a draft, concludes a vote and reopens it, and a stale or foreign request names its reason", async t => {
    const team = voteTeam(t), alice = await team.device("alice"), bob = await team.device("bob");
    const id = await alice.decide({ status: "draft" });
    const { request } = await alice.screen(), old = alice.heads(id);
    team.pass(MINUTE);
    await request({ operation: "decision.open", id, expectedHeads: old });
    assert.equal(alice.get(id).values.status, "open");
    assert.equal(await refusalOf(() => request({ operation: "decision.conclude", id, expectedHeads: old, outcome: "a" })), "stale");
    await request({ operation: "decision.conclude", id, expectedHeads: alice.heads(id), outcome: "a", rationale: "Cheaper" });
    assert.deepEqual([alice.get(id).values.status, alice.get(id).values.outcome, alice.get(id).values.rationale], ["closed", "a", "Cheaper"]);
    await request({ operation: "decision.open", id, expectedHeads: alice.heads(id) });
    assert.deepEqual([alice.get(id).values.status, alice.get(id).values.outcome], ["open", ""]);
    await team.sync();
    const other = await bob.screen();
    assert.equal(await refusalOf(() => other.request({ operation: "decision.conclude", id, expectedHeads: bob.heads(id), outcome: "b" })), "not-owner");
  });
});

describe("the dialog of a page review whose page is not listed", () => {
  it("offers its owner neither a reopening nor an edit of its context, so a review never moves on outside its page", async t => {
    const team = voteTeam(t, { format: 2 }), alice = await team.device("alice"), bob = await team.device("bob");
    const id = await alice.decide(REVIEW);
    await team.sync();
    await bob.vote(id, ["approve"]);
    await bob.api.mutate("decision", id, { status: "closed", outcome: "approve" });
    await team.sync();
    const { host } = await alice.screen(), modal = host.openDialog(id), dialog = modal.child;
    await host.settle();
    assert.equal(dialog.closeButton.hidden, true, "no reopening");
    assert.equal(dialog.contextButton.hidden, true, "no edit of the context, which names the page");
    assert.equal(dialog.editButton.hidden, true, "no edit of the question, options or reviewers");
    assert.equal(dialog.deleteButton.hidden, false, "its owner can still delete it");
    modal.close();
  });
});
