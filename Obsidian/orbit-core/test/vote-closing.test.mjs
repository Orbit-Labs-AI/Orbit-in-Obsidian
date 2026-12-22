import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { project, freeze } = require("../collab/core-constants.js");
const { decisionState } = require("../collab/decisions-tally.js");

const ID = "11111111-1111-4111-8111-111111111111";
const HOUR = 3600000;
const eventId = n => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const at = hours => new Date(Date.UTC(2026, 11, 1, 8) + hours * HOUR).toISOString();
const event = (n, parents, hours, patch) => ({ schema: 1, id: eventId(n), entity: "decision", entityId: ID, actor: "alice", at: at(hours), parents: parents.map(eventId), patch });
const created = (values = {}) => event(1, [], 0, {
  owner: "alice", title: "Which?", options: [{ id: "a", label: "A" }, { id: "b", label: "B" }], mode: "multiple", allowOther: false,
  eligible: [], quorum: 1, closesAt: "", status: "open", outcome: "", rationale: "", taskId: "", ...values,
});
const ballot = (login, hours, choices) => project("ballot", `${ID}--${login}`, [{
  schema: 1, id: eventId(100 + login.charCodeAt(0)), entity: "ballot", entityId: `${ID}--${login}`, actor: login, at: at(hours), parents: [],
  patch: { owner: login, decisionId: ID, choices, otherText: "", withdrawn: false },
}]);
const stateOf = (events, ballots, { format = 1, now = 200 } = {}) => {
  const options = { team: { decisionFormat: format, tieBreaker: "" }, now: Date.parse(at(now)) };
  const record = project("decision", ID, events), state = decisionState(record, ballots, options);
  assert.deepEqual(decisionState(freeze(project("decision", ID, events)), ballots.map(entry => freeze(structuredClone(entry))), options), state, "a frozen record has the same state");
  return state;
};
const voided = state => state.tally.void.map(entry => `${entry.actor} ${entry.reason}`);

describe("a vote its owner ended", () => {
  const ballots = [ballot("bob", 1, ["a"]), ballot("carol", 4, ["b"]), ballot("dave", 5, ["b"])];

  for (const format of [1, 2]) for (const closesAt of ["", at(48)]) {
    it(`counts the ballots cast until then: a ballot from a device that had not heard of the end is void (${closesAt ? "with" : "without"} a deadline, decision format ${format})`, () => {
      const several = stateOf([created({ closesAt }), event(2, [1], 2, { status: "closed", outcome: "" })], ballots, { format });
      assert.deepEqual([several.phase, several.tally.counts, voided(several)], ["closed", { a: 1, b: 0 }, ["carol deadline", "dave deadline"]]);
      assert.equal(several.deadline, closesAt, "the planned deadline stays as it was");
      const single = stateOf([created({ closesAt, mode: "single" }), event(2, [1], 2, { status: "closed", outcome: "a" })], ballots, { format });
      assert.deepEqual([single.outcome, single.tally.counts, single.result.winner], ["a", { a: 1, b: 0 }, "a"]);
    });
  }

  it("a ballot cast before the end counts whenever it arrives", () => {
    const events = [created(), event(2, [1], 6, { status: "closed", outcome: "" })];
    assert.deepEqual(stateOf(events, ballots.slice(0, 1)).tally.counts, { a: 1, b: 0 });
    assert.deepEqual(stateOf(events, ballots).tally.counts, { a: 1, b: 2 });
  });

  it("recording a conclusion again later lets no further ballot in: the first end stands until the vote is reopened", () => {
    const again = stateOf([created(), event(2, [1], 2, { status: "closed", outcome: "" }), event(3, [2], 9, { status: "closed", outcome: "a", rationale: "Cheaper" })], ballots);
    assert.deepEqual(again.tally.counts, { a: 1, b: 0 });
    const reopened = stateOf([created(), event(2, [1], 2, { status: "closed", outcome: "" }), event(3, [2], 3, { status: "open" }), event(4, [3], 9, { status: "closed", outcome: "" })], ballots);
    assert.deepEqual(reopened.tally.counts, { a: 1, b: 2 });
  });

  it("two devices of its owner that ended it apart count until the later of the two", () => {
    const both = stateOf([created(), event(2, [1], 2, { status: "closed", outcome: "" }), event(3, [1], 4.5, { status: "closed", outcome: "" })], ballots);
    assert.deepEqual([both.conflicted, both.tally.counts, voided(both)], [false, { a: 1, b: 1 }, ["dave deadline"]]);
  });

  it("a vote that had already ended at its deadline keeps that end when its owner records the result later", () => {
    const state = stateOf([created({ closesAt: at(3) }), event(2, [1], 10, { status: "closed", outcome: "a" })], ballots);
    assert.deepEqual([state.tally.counts, voided(state)], [{ a: 1, b: 0 }, ["carol deadline", "dave deadline"]]);
  });
});
