import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const tally = require("../collab/decisions-tally.js");

const DECISION = "3f2b8c1e-5a6d-4e7f-9a1b-2c3d4e5f6a7b", OTHER = "11111111-2222-4333-8444-555555555555", AT = "2026-11-20T10:00:00.000Z";
const TEAM = { decisionFormat: 2, tieBreaker: "" };
const decision = { id: DECISION, kind: "decision", heads: ["h"], conflicts: {}, history: [{ id: "e1", at: AT, parents: [], patch: { status: "open" } }],
  values: { title: "Q", options: [{ id: "a", label: "A" }, { id: "b", label: "B" }], mode: "single", allowOther: false, eligible: [], quorum: 1, closesAt: "", status: "open", outcome: "", owner: "alice" } };
function ballot(login, choice, target = DECISION, at = AT) {
  return { id: `${target}--${login}`, kind: "ballot", heads: [`${login}-${choice}`], conflicts: {}, history: [{ id: `b-${login}-${choice}`, at, parents: [] }],
    values: { decisionId: target, owner: login, choices: [choice], otherText: "", withdrawn: false } };
}
function manyBallots() {
  return Array.from({ length: 100 }, (_, index) => (index < 3 ? ballot(`voter${index}`, "a") : ballot(`user${index}`, "a", OTHER)));
}

describe("decision tallies", () => {
  it("a decision's state counts the held ballots it is given, keeps the result open while one waits, and never answers from a state cached without them", () => {
    const ballots = [ballot("voter0", "a"), ballot("voter1", "a")];
    const counted = tally.decisionState(decision, ballots, { team: TEAM });
    assert.equal(counted.tally.result.winner, "a");
    const waiting = tally.decisionState(decision, ballots, { team: TEAM, heldBallots: id => (id === DECISION ? 1 : 0) });
    assert.equal(waiting.tally.held, 1);
    assert.equal(waiting.tally.result.incomplete, true);
    assert.equal(waiting.tally.result.winner, undefined);
    assert.equal(tally.decisionState(decision, ballots, { team: TEAM, heldBallots: () => 0 }).tally.result.winner, "a");
    assert.equal(tally.decisionState(decision, ballots, { team: TEAM, heldBallots: () => { throw new Error("boom"); } }).tally.result.winner, "a");
    assert.equal(tally.heldBallotsOf({ records: [{ kind: "ballot", id: `${DECISION}--bob` }, { kind: "ballot", id: `${OTHER}--bob` }, { kind: "task", id: "t" }] }, DECISION), 1);
    assert.equal(tally.heldBallotsOf(null, DECISION), 0);
  });

  it("vote wake-ups follow the effective deadline, then the grace period, and stop at the last boundary", () => {
    const end = Date.parse(AT), grace = 120000;
    const active = { phase: "voting", deadline: AT }, counting = { ...active, counting: true }, ended = { ...active, phase: "ended" };
    assert.equal(tally.voteWakeAt(active), end);
    assert.equal(tally.voteWakeDelay(active, end - 3600000), 15 * 60000);
    assert.equal(tally.voteWakeDelay(active, end - 1), 1);
    for (const vote of [counting, ended]) {
      assert.equal(tally.voteWakeAt(vote), end + grace);
      assert.equal(tally.voteWakeDelay(vote, end), grace);
      assert.equal(tally.voteWakeDelay(vote, end + grace), null);
      assert.equal(tally.voteWakeDelay(vote, end + grace + 1), null);
    }
    for (const vote of [null, { ...active, phase: "draft" }, { ...active, phase: "closed" }, { ...active, deadline: "" }]) {
      assert.equal(tally.voteWakeAt(vote), Infinity);
      assert.equal(tally.voteWakeDelay(vote, end), null);
    }
  });

  it("a cached tally follows a ballot that changed in place in a long list", () => {
    const ballots = manyBallots();
    assert.deepEqual(tally.decisionState(decision, ballots, { team: TEAM }).tally.counts, { a: 3, b: 0 });
    ballots[1] = ballot("voter1", "b", DECISION, "2026-11-20T11:00:00.000Z");
    assert.deepEqual(tally.decisionState(decision, ballots, { team: TEAM }).tally.counts, { a: 2, b: 1 });
    assert.deepEqual(tally.decisionState(decision, [...ballots], { team: TEAM }).tally.counts, { a: 2, b: 1 });
  });

  it("a frozen list of ballots is indexed once and gives the same tally as a copy", () => {
    const ballots = Object.freeze(manyBallots());
    const first = tally.decisionState(decision, ballots, { team: TEAM }).tally.counts;
    assert.deepEqual(first, tally.decisionState(decision, [...ballots], { team: TEAM }).tally.counts);
    assert.deepEqual(tally.decisionState(decision, ballots, { team: TEAM }).tally.counts, first);
  });
});
