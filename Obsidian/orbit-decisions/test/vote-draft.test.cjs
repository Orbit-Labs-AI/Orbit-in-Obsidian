"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { createMockObsidian, loadDecisionModule } = require("./helpers/mock-env.cjs");

const { VoteDraft, answered } = loadDecisionModule("vote-draft.js", createMockObsidian());
const VOTE = {
  title: "Which approach?", options: [{ id: "a", label: "First" }, { id: "b", label: "Second" }], mode: "single", allowOther: true,
  eligible: ["alice", "bob"], quorum: 1, closesAt: "", rationale: "Saved",
};
const begin = (name, values = VOTE) => { const draft = new VoteDraft("vote", "alice"); return { draft, section: draft.begin(name, values) }; };

describe("what a member has not saved in a vote", () => {
  it("a field that only others changed follows them, and one that both changed keeps the typed text and is named", () => {
    const { draft, section } = begin("definition");
    section.typed.title = "Asked here";
    draft.meet({ ...VOTE, title: "Asked elsewhere", quorum: 2, closesAt: "2031-05-06T10:30:00.000Z" });
    assert.deepEqual(section.newer, ["title"]);
    assert.deepEqual([section.typed.title, section.typed.quorum], ["Asked here", "2"]);
    assert.match(section.typed.closesAt.date, /^2031-05-0/);
    assert.equal(section.dirty, true);
  });

  it("the same words from another device, another order of voters, spaces around a text and an empty option are no difference", () => {
    const { draft, section } = begin("definition");
    Object.assign(section.typed, { title: " Which approach? ", eligible: ["bob", "alice"], options: [...VOTE.options, { id: "", label: " " }] });
    assert.equal(section.dirty, false);
    section.typed.title = "Asked by both";
    draft.meet({ ...VOTE, title: "Asked by both" });
    assert.deepEqual([section.newer, section.dirty], [[], false]);
  });

  it("a newer version stays named until its author keeps the own text or takes the newer one", () => {
    for (const choice of ["keepTyped", "takeNewer"]) {
      const { draft, section } = begin("context"), values = { ...VOTE, rationale: "Elsewhere" };
      section.typed.rationale = "Here";
      for (const round of [1, 2]) { draft.meet(values); assert.deepEqual(section.newer, ["rationale"], `round ${round}`); }
      section[choice]("rationale", values);
      assert.deepEqual(section.newer, []);
      draft.meet(values);
      assert.deepEqual([section.newer, section.typed.rationale, section.dirty], [[], choice === "keepTyped" ? "Here" : "Elsewhere", choice === "keepTyped"]);
      draft.meet({ ...VOTE, rationale: "Elsewhere again" });
      assert.deepEqual([section.newer, section.typed.rationale], choice === "keepTyped" ? [["rationale"], "Here"] : [[], "Elsewhere again"]);
    }
  });

  it("what was sent is the author's own once it is recorded: words typed after it stay, and without any the section is done", () => {
    for (const later of ["", " and more"]) {
      const { draft, section } = begin("context");
      section.typed.rationale = "Sent";
      section.send();
      section.typed.rationale = `Sent${later}`;
      draft.meet(VOTE);
      assert.equal(draft.context, section, "a write that has not landed ends nothing");
      draft.meet({ ...VOTE, rationale: "Sent" });
      assert.deepEqual([section.newer, section.typed.rationale], [[], `Sent${later}`]);
      assert.equal(draft.context, later ? section : null);
      section.typed.rationale = "Sent";
      draft.meet({ ...VOTE, rationale: "Sent" });
      assert.equal(draft.context, later ? section : null, "taking the later words back does not close the form");
    }
  });

  it("a copy carries everything that is unsaved, leaves the rest behind and shares nothing with the draft it came from", () => {
    const { draft, section } = begin("context");
    draft.begin("definition", VOTE);
    draft.ballot = { choices: new Set(["other"]), otherText: "Mine", dirty: true, resolve: true, saving: 3, revision: "r1" };
    assert.equal(new VoteDraft("vote", "alice").unsaved, false);
    section.typed.rationale = "Here";
    const copy = draft.copy();
    assert.deepEqual([copy.id, copy.actor, copy.unsaved, copy.definition], ["vote", "alice", true, null]);
    assert.deepEqual([copy.ballot.otherText, copy.ballot.revision, copy.ballot.resolve, copy.ballot.saving], ["Mine", "r1", false, null]);
    copy.context.typed.rationale = "There";
    copy.ballot.choices.add("a");
    copy.context.meet({ ...VOTE, rationale: "Elsewhere" });
    assert.deepEqual([section.typed.rationale, section.newer, [...draft.ballot.choices]], ["Here", [], ["other"]]);
  });

  it("a ballot is answered when the saved one says the same, whatever the order, and never while the saved one is in conflict", () => {
    const ballot = (choices, otherText = "") => ({ choices: new Set(choices), otherText });
    const saved = (choices, otherText = "", more = {}) => ({ values: { choices, otherText, withdrawn: false, ...more }, conflicts: {} });
    assert.equal(answered(ballot(["b", "a"]), saved(["a", "b"])), true);
    assert.equal(answered(ballot(["other"], "Tea"), saved(["other"], "Tea")), true);
    assert.equal(answered(ballot(["other"], "Tea"), saved(["other"], "Coffee")), false);
    assert.equal(answered(ballot(["a"], "left over"), saved(["a"])), true);
    assert.equal(answered(ballot(["a"]), null), false);
    assert.equal(answered(ballot([]), null), true);
    assert.equal(answered(ballot([]), saved([], "", { withdrawn: true })), true);
    assert.equal(answered(ballot(["a"]), { ...saved(["a"]), conflicts: { choices: [] } }), false);
  });
});
