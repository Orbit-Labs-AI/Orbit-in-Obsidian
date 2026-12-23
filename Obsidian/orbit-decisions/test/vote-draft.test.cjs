"use strict";

const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const { createObsidian } = require("../../orbit-testkit/index.mjs");

let host, VoteDraft;
beforeEach(() => {
  host = createObsidian();
  ({ VoteDraft } = host.sandbox().source("orbit-decisions/src/vote-draft.js"));
});
afterEach(() => host.dispose());

const VOTE = {
  title: "Which approach?", options: [{ id: "a", label: "First" }, { id: "b", label: "Second" }], mode: "single", allowOther: true,
  eligible: ["alice", "bob"], quorum: 1, closesAt: "", rationale: "Saved",
};
const begin = (name, values = VOTE) => { const draft = new VoteDraft("vote", "alice"); return { draft, section: draft.begin(name, values) }; };
const own = (revision, choices, otherText = "", more = {}) => ({ heads: [revision], conflicts: {}, values: { choices, otherText, withdrawn: false }, ...more });
const over = (sent, outcome, record = null) => Object.assign(sent, { over: outcome, ...(record ? { revision: ballotOf(record).ballot.revision } : {}) });
const offering = (ids, more = {}) => ({ options: ids.filter(id => id !== "other").map(id => ({ id, label: id })), allowOther: ids.includes("other"), mode: "multiple", ...more });
const ballotOf = record => { const { draft, section } = begin("ballot", record); return { draft, ballot: section }; };

describe("what is written is what stood in the fields when Save was pressed", () => {
  it("words typed after the press are not in it and stay for the next Save", () => {
    const { draft, section } = begin("context");
    section.typed.rationale = "First";
    const sent = section.press();
    section.typed.rationale = "First and more";
    assert.deepEqual(sent.values, { rationale: "First" });
    over(sent, "saved");
    draft.meet({ ...VOTE, rationale: "First" });
    assert.deepEqual([draft.context?.typed.rationale, section.base.rationale, section.dirty], ["First and more", "First", true]);
    assert.deepEqual(section.press().values, { rationale: "First and more" });
  });

  it("it holds only the fields that the member changed, so a change of another field from elsewhere is not taken back", () => {
    const { draft, section } = begin("definition");
    section.typed.title = "Asked here";
    const sent = section.press();
    draft.meet({ ...VOTE, quorum: 2 });
    assert.deepEqual([sent.values, section.blocks(sent), section.typed.quorum], [{ title: "Asked here" }, false, "2"]);
  });

  it("a newer version of one of its fields blocks it, and taking that version takes the field out of it", () => {
    const { draft, section } = begin("definition"), newer = { ...VOTE, title: "Asked elsewhere" };
    Object.assign(section.typed, { title: "Asked here", quorum: "3" });
    const sent = section.press();
    draft.meet(newer);
    assert.equal(section.blocks(sent), true);
    section.takeNewer("title", newer);
    draft.meet(newer);
    assert.deepEqual([section.blocks(sent), sent.values, section.typed.title], [false, { quorum: "3" }, "Asked elsewhere"]);
  });

  it("a newer version of a field that was typed only after the press does not block it", () => {
    const { draft, section } = begin("definition");
    section.typed.title = "Asked here";
    const sent = section.press();
    section.typed.quorum = "3";
    draft.meet({ ...VOTE, quorum: 2 });
    assert.deepEqual([section.newer, section.blocks(sent)], [["quorum"], false]);
  });
});

describe("the base moves only when the write has succeeded, and to exactly what was sent", () => {
  for (const name of ["context", "definition"]) it(`the old wording typed while the ${name} is being saved is a new change, whichever is seen first, the record or the end of the write`, () => {
    const field = name === "context" ? "rationale" : "title", saved = { ...VOTE, [field]: "Changed" };
    for (const recordFirst of [true, false]) {
      const { draft, section } = begin(name), before = section.typed[field];
      section.typed[field] = "Changed";
      const sent = section.press();
      section.typed[field] = before;
      assert.equal(draft.unsaved, true, "the closing dialog still has something to keep");
      draft.meet(VOTE);
      assert.deepEqual([draft[name] === section, section.base[field], section.typed[field]], [true, before, before]);
      if (recordFirst) draft.meet(saved);
      over(sent, "saved");
      draft.meet(saved);
      assert.deepEqual([draft[name] === section, section.base[field], section.typed[field], section.newer], [true, "Changed", before, []]);
      assert.deepEqual(section.press().values, { [field]: before });
    }
  });

  it("a write that fails moves nothing: the typed words are still unsaved, and the old wording is no change", () => {
    for (const [later, unsaved] of [["Changed", true], ["Saved", false]]) {
      const { draft, section } = begin("context");
      section.typed.rationale = "Changed";
      const sent = section.press();
      section.typed.rationale = later;
      over(sent, "refused");
      draft.meet(VOTE);
      assert.deepEqual([draft.context === section, section.base.rationale, section.typed.rationale, draft.unsaved], [true, "Saved", later, unsaved]);
    }
  });

  it("a save is under way until it is over, also before the record has been looked at again", () => {
    for (const outcome of ["saved", "refused"]) {
      const { section } = begin("context");
      assert.equal(section.saving, false);
      section.typed.rationale = "Changed";
      const sent = section.press();
      assert.equal(section.saving, true);
      over(sent, outcome);
      assert.equal(section.saving, false, outcome);
    }
  });

  it("two saves in a row land one after the other", () => {
    const { draft, section } = begin("context");
    section.typed.rationale = "One";
    const first = section.press();
    section.typed.rationale = "Saved";
    const second = section.press();
    assert.deepEqual(second.values, { rationale: "Saved" });
    over(first, "saved");
    draft.meet({ ...VOTE, rationale: "One" });
    assert.deepEqual([section.base.rationale, section.dirty], ["One", true]);
    over(second, "saved");
    draft.meet(VOTE);
    assert.equal(draft.context, null);
  });
});

describe("a draft leaves only when it equals its base or its author throws it away", () => {
  it("a form ends with the save that leaves nothing different in it, and not by typing the saved words again", () => {
    const { draft, section } = begin("context");
    section.typed.rationale = "Sent";
    const sent = section.press();
    section.typed.rationale = "Sent and more";
    over(sent, "saved");
    draft.meet({ ...VOTE, rationale: "Sent" });
    section.typed.rationale = "Sent";
    draft.meet({ ...VOTE, rationale: "Sent" });
    assert.equal(draft.context, section, "taking the later words back does not close the form");
    assert.equal(draft.unsaved, false);
    section.typed.rationale = "Sent again";
    over(section.press(), "saved");
    draft.meet({ ...VOTE, rationale: "Sent again" });
    assert.equal(draft.context, null);
  });

  it("a field that only others changed follows them, and one that both changed keeps the typed text and is named", () => {
    const { draft, section } = begin("definition");
    section.typed.title = "Asked here";
    draft.meet({ ...VOTE, title: "Asked elsewhere", quorum: 2, closesAt: "2031-05-06T10:30:00.000Z" });
    assert.deepEqual(section.newer, ["title"]);
    assert.deepEqual([section.typed.title, section.typed.quorum], ["Asked here", "2"]);
    assert.match(section.typed.closesAt.date, /^2031-05-0/);
    assert.equal(section.dirty, true);
  });

  it("the same words from another device, another order of voters, other spaces in an option and an empty option are no difference", () => {
    const { draft, section } = begin("definition");
    Object.assign(section.typed, { title: " Which approach? ", eligible: ["bob", "alice"], options: [VOTE.options[0], { id: "b", label: " Second " }, { id: "", label: " " }] });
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

  it("a copy carries everything that is unsaved, leaves the rest behind and shares nothing with the draft it came from", () => {
    const { draft, section } = begin("context"), ballot = draft.begin("ballot", null);
    draft.begin("definition", VOTE);
    assert.equal(draft.unsaved, false);
    ballot.answer({ choices: ["other"], otherText: "Mine" });
    ballot.resolve = true;
    section.typed.rationale = "Here";
    const copy = draft.copy();
    assert.deepEqual([copy.id, copy.actor, copy.unsaved, copy.definition], ["vote", "alice", true, null]);
    assert.deepEqual([copy.ballot.otherText, copy.ballot.revision, copy.ballot.resolve], ["Mine", ballot.revision, false]);
    copy.context.typed.rationale = "There";
    copy.ballot.answer({ choices: ["other", "a"] });
    copy.context.meet({ ...VOTE, rationale: "Elsewhere" });
    assert.deepEqual([section.typed.rationale, section.newer, ballot.choices], ["Here", [], ["other"]]);
  });

  it("a copy made during a save learns how the save ended", () => {
    for (const [outcome, base] of [["saved", "Changed"], ["refused", "Saved"]]) {
      const { draft, section } = begin("context");
      section.typed.rationale = "Changed";
      const sent = section.press();
      section.typed.rationale = "Saved";
      const copy = draft.copy();
      over(sent, outcome);
      copy.meet({ ...VOTE, rationale: base });
      assert.deepEqual([copy.context.base.rationale, copy.unsaved, copy.context.newer], [base, outcome === "saved", []]);
    }
  });
});

describe("the ballot follows the same rules", () => {
  it("it is settled when the saved ballot says the same, whatever the order, and never while the saved one is in conflict", () => {
    const settled = (saved, choices, otherText = "") => { const { ballot } = ballotOf(saved); ballot.answer({ choices, otherText }); return ballot.settled; };
    assert.equal(settled(own("r1", ["a", "b"]), ["b", "a"]), true);
    assert.equal(settled(own("r1", ["other"], "Tea"), ["other"], "Tea"), true);
    assert.equal(settled(own("r1", ["other"], "Coffee"), ["other"], "Tea"), false);
    assert.equal(settled(own("r1", ["a"]), ["a"], "left over"), true);
    assert.equal(settled(null, ["a"]), false);
    assert.equal(settled(null, []), true);
    assert.equal(settled(own("r1", [], "", { values: { choices: [], otherText: "", withdrawn: true } }), []), true);
    assert.equal(settled(own("r1", ["a"], "", { conflicts: { choices: [] } }), ["a"]), false);
  });

  it("a choice made while another one is being saved is compared with that one once it is saved", () => {
    const { ballot } = ballotOf(own("r1", ["a"]));
    ballot.answer({ choices: ["b"] });
    const sent = ballot.press();
    assert.equal(ballot.settled, true, "what is typed is already on its way");
    ballot.answer({ choices: ["a"] });
    assert.deepEqual([ballot.settled, ballot.unsaved], [false, true]);
    const saved = own("r2", ["b"]);
    over(sent, "saved", saved);
    assert.equal(ballot.meet(saved), "");
    assert.deepEqual([ballot.base.answer.choices, ballot.choices, ballot.settled], [["b"], ["a"], false]);
  });

  it("a written answer waits until Save was pressed for exactly these words, also after that save has failed", () => {
    const { ballot } = ballotOf(own("r1", ["a"]));
    for (const [text, waits] of [["", true], ["Tea", true]]) { ballot.answer({ choices: ["a", "other"], otherText: text }); assert.equal(ballot.waits, waits); }
    over(ballot.press(), "refused");
    assert.equal(ballot.waits, false);
    ballot.answer({ choices: ["b", "other"] });
    assert.equal(ballot.waits, false, "another tick takes the words along that were already meant to be sent");
    ballot.answer({ otherText: "Tea, please" });
    assert.equal(ballot.waits, true);
  });

  it("a newer ballot from another device replaces ticks, keeps written words and says so once", () => {
    const newer = own("r2", ["b"]);
    for (const [change, told, choices] of [[{ choices: ["c"] }, "replaced", ["b"]], [{ choices: ["other"], otherText: "Tea" }, "kept", ["other"]], [{ choices: ["b"] }, "", ["b"]]]) {
      const { ballot } = ballotOf(own("r1", ["a"]));
      ballot.answer(change);
      assert.deepEqual([ballot.meet(newer), ballot.meet(newer), ballot.choices], [told, "", choices]);
      ballot.accept(newer);
      assert.equal(ballot.dirty, told === "kept");
    }
  });

  it("a tick that was not saved leaves with its option, and a ballot that was saved with that option stays as it was", () => {
    const offered = offering(["a", "c", "other"]);
    for (const [saved, ticked, left, unsaved] of [
      [null, ["b"], [], false],
      [null, ["b", "c"], ["c"], true],
      [own("r1", ["a"]), ["a", "b"], ["a"], false],
      [own("r1", ["b"]), ["b", "c"], ["c"], true],
      [own("r1", ["a"]), ["b"], ["a"], false],
      [own("r1", ["other"], "Tea"), ["b"], ["other"], false],
      [own("r1", ["b"]), null, ["b"], false],
      [own("r1", ["b"], "", { conflicts: { choices: [] } }), null, ["b"], false],
    ]) {
      const { ballot } = ballotOf(saved);
      if (ticked) ballot.answer({ choices: ticked });
      assert.equal(ballot.fit(offered), !!ticked, JSON.stringify([saved?.values.choices, ticked]));
      assert.deepEqual([ballot.choices, ballot.dirty], [left, unsaved]);
      assert.equal(ballot.fit(offered), false, "it is told once");
    }
  });

  it("a tick that is being saved waits for the end of that save before it leaves with its option", () => {
    const offered = offering(["a"]), { ballot } = ballotOf(null);
    ballot.answer({ choices: ["a", "b"] });
    const sent = ballot.press();
    assert.deepEqual([ballot.fit(offered), ballot.choices], [false, ["a", "b"]]);
    over(sent, "refused");
    assert.deepEqual([ballot.fit(offered), ballot.choices, ballot.dirty], [true, ["a"], true]);
  });

  it("words written for Other stay unsaved after the vote stopped taking them, whatever else is chosen, until they are deleted", () => {
    const { draft, ballot } = ballotOf(null);
    ballot.answer({ choices: ["b", "other"], otherText: "Three lines" });
    ballot.fit(offering(["a"]));
    assert.deepEqual(ballot.choices, ["other"]);
    ballot.answer({ choices: ["a"] });
    const saved = own("r1", ["a"]);
    over(ballot.press(), "saved", saved);
    ballot.meet(saved);
    assert.deepEqual([ballot.dirty, ballot.stranded, draft.unsaved, draft.copy().ballot.otherText], [false, true, true, "Three lines"]);
    ballot.answer({ otherText: "" });
    assert.deepEqual([ballot.stranded, draft.unsaved], [false, false]);
  });

  it("words that could not be sent while Other was closed are the unsaved answer again once it is open, and deleted ones are not", () => {
    for (const [mode, text, choices] of [["multiple", "Three lines", ["a", "other"]], ["single", "Three lines", ["other"]], ["multiple", "", ["a"]]]) {
      const { draft, ballot } = ballotOf(own("r1", ["a"]));
      ballot.answer({ choices: ["other"], otherText: "Three lines" });
      ballot.fit(offering(["a"], { mode }));
      ballot.answer({ choices: ["a"], otherText: text });
      for (const round of [1, 2]) {
        ballot.fit(offering(["a", "other"], { mode }));
        assert.deepEqual([ballot.choices, ballot.otherText, draft.unsaved], [choices, text, !!text], `${mode}, round ${round}`);
      }
      ballot.answer({ choices: ["a"] });
      ballot.fit(offering(["a", "other"], { mode }));
      assert.deepEqual(ballot.choices, ["a"], "whoever takes the tick off while Other is open has decided");
    }
  });

  it("words whose tick was taken off while Other was open stay in the field, and are no unsaved answer when Other is closed and opened again", () => {
    for (const mode of ["multiple", "single"]) for (const before of [null, own("r1", ["other"], "Three lines")]) {
      const { draft, ballot } = ballotOf(before), saved = own("r2", ["a"]);
      if (!before) ballot.answer({ choices: ["other"], otherText: "Three lines" });
      ballot.answer({ choices: ["a"] });
      over(ballot.press(), "saved", saved);
      ballot.meet(saved);
      for (const ids of [["a"], ["a", "other"]]) ballot.fit(offering(ids, { mode }));
      assert.deepEqual([ballot.choices, ballot.otherText, draft.unsaved], [["a"], "Three lines", false], mode);
    }
  });

  it("words that can no longer be sent also stay when the ballot returns to a written answer that was saved before", () => {
    for (const back of [ballot => ballot.fit(offering(["a"])), ballot => ballot.restore()]) {
      const { draft, ballot } = ballotOf(own("r1", ["other"], "Tea"));
      ballot.answer({ otherText: "Three lines" });
      ballot.fit(offering(["a", "b"]));
      ballot.answer({ choices: ["b"] });
      back(ballot);
      assert.deepEqual([ballot.choices, ballot.otherText, ballot.stranded, draft.unsaved], [["other"], "Three lines", true, true]);
      ballot.answer({ otherText: "" });
      ballot.restore();
      assert.deepEqual([ballot.otherText, draft.unsaved], ["Tea", false]);
    }
  });
});
