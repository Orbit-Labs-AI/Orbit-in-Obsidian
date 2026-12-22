import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { project, freeze } = require("../collab/core-constants.js");
const { decisionState, tiebreakOf } = require("../collab/decisions-tally.js");

const ID = "11111111-1111-4111-8111-111111111111";
const HOUR = 3600000;
const eventId = n => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const at = hours => new Date(Date.UTC(2026, 11, 1, 8) + hours * HOUR).toISOString();
const event = (n, parents, hours, patch) => ({ schema: 1, id: eventId(n), entity: "decision", entityId: ID, actor: "alice", at: at(hours), parents: parents.map(eventId), patch });
const created = (values = {}) => event(1, [], 0, {
  owner: "alice", title: "Which?", options: [{ id: "a", label: "A" }, { id: "b", label: "B" }], mode: "multiple", allowOther: false,
  eligible: [], quorum: 1, closesAt: "", status: "open", outcome: "", rationale: "", taskId: "", ...values,
});
const cast = (login, n, parents, hours, choices) => ({
  schema: 1, id: eventId(100 + login.charCodeAt(0) + n), entity: "ballot", entityId: `${ID}--${login}`, actor: login, at: at(hours),
  parents: parents.map(parent => eventId(100 + login.charCodeAt(0) + parent)),
  patch: { ...(parents.length ? {} : { owner: login }), decisionId: ID, choices, otherText: "", withdrawn: !choices.length },
});
const ballotOf = (login, ...changes) => project("ballot", `${ID}--${login}`, changes.map(([n, parents, hours, choices]) => cast(login, n, parents, hours, choices)));
const ballot = (login, hours, choices) => ballotOf(login, [0, [], hours, choices]);
const stateOf = (events, ballots, { format = 1, now = 200 } = {}) => {
  const options = { team: { decisionFormat: format, tieBreaker: "" }, now: Date.parse(at(now)) };
  const record = project("decision", ID, events), state = decisionState(record, ballots, options);
  assert.deepEqual(decisionState(freeze(project("decision", ID, events)), ballots.map(entry => freeze(structuredClone(entry))), options), state, "a frozen record has the same state");
  return state;
};
const voided = state => state.tally.void.map(entry => `${entry.actor} ${entry.reason}`);
const counted = state => state.tally.ballots.map(entry => `${entry.actor} ${entry.choices.join("+")}${entry.late ? ` not ${entry.late.withdrawn ? "withdrawn" : entry.late.choices.join("+")}` : ""}`);

function* everyOrder(list) {
  if (list.length < 2) { yield list; return; }
  for (let index = 0; index < list.length; index++) for (const rest of everyOrder([...list.slice(0, index), ...list.slice(index + 1)])) yield [list[index], ...rest];
}
function arrived(events, options) {
  const groups = new Map();
  for (const entry of events) { const key = `${entry.entity}/${entry.entityId}`; groups.set(key, [...(groups.get(key) || []), entry]); }
  const records = [];
  for (const [key, group] of groups) try { records.push(project(...key.split("/"), group)); } catch (error) { assert.match(error.message, /Missing/); }
  const decision = records.find(record => record.kind === "decision");
  return decision ? decisionState(decision, records.filter(record => record.kind === "ballot"), options) : null;
}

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

  it("the history of each multiple-choice close uses the options, voters and effective deadline of that round", async () => {
    const { source } = require("../../orbit-testkit/loader.cjs").createSandbox({ Modal: class {} });
    const { decisionTimeline } = source("orbit-core/collab/trajectory.js");
    const options = [{ id: "a", label: "A" }, { id: "b", label: "B" }, { id: "c", label: "C" }];
    const events = [
      created({ options, closesAt: at(2) }),
      event(2, [1], 1.5, { options: options.slice(0, 2), eligible: ["bob", "carol", "dave"] }),
      event(3, [2], 5, { status: "closed", outcome: "" }),
      event(4, [3], 6, { status: "open", closesAt: at(8), quorum: 3 }),
      event(5, [4], 11, { status: "closed", outcome: "" }),
    ];
    const votes = [
      ballot("bob", 1, ["a", "c"]), ballot("carol", 1, ["a"]), ballot("eve", 1, ["b"]),
      ballotOf("dave", [0, [], 3, ["a"]], [1, [0], 9, ["b"]]),
    ];
    const record = project("decision", ID, events);
    const api = { get: () => record, list: kind => kind === "ballot" ? votes : [], team: () => ({ decisionFormat: 2 }) };
    const timeline = await decisionTimeline(api, ID);
    const counts = timeline.events.filter(e => e.type === "ended").map(e => Object.fromEntries(e.counts.map(o => [o.label, o.count])));
    assert.deepEqual(counts, [{ A: 1, B: 0 }, { A: 1, B: 1 }]);
    assert.deepEqual(timeline.state.tally.counts, { a: 1, b: 1 });
  });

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

  it("two devices of its owner that ended it apart count until the later of the two, whatever else either of them changed before", () => {
    const [early, late] = [{ status: "closed", outcome: "" }, { status: "closed", outcome: "" }], priority = { priority: "high" };
    for (const [name, events] of Object.entries({
      "the two ends alone": [event(2, [1], 2, early), event(3, [1], 4.5, late)],
      "a priority before the earlier end": [event(4, [1], 1.5, priority), event(2, [4], 2, early), event(3, [1], 4.5, late)],
      "a priority before the later end": [event(2, [1], 2, early), event(4, [1], 1.5, priority), event(3, [4], 4.5, late)],
      "a priority after the earlier end": [event(2, [1], 2, early), event(4, [2], 2.5, priority), event(3, [1], 4.5, late)],
      "the conclusion recorded again once both had arrived": [event(2, [1], 2, early), event(3, [1], 4.5, late), event(4, [2, 3], 9, { status: "closed", outcome: "", rationale: "Cheaper" })],
    })) {
      const both = stateOf([created(), ...events], ballots);
      assert.deepEqual([both.conflicted, both.tally.counts, voided(both)], [false, { a: 1, b: 1 }, ["dave deadline"]], name);
    }
  });

  it("ends when its owner settles an end on one device against a reopening on another with an end, for until then it was open somewhere", () => {
    const apart = [created(), event(2, [1], 2, { status: "closed", outcome: "" }), event(3, [2], 3, { status: "open" }), event(4, [2], 3.5, { status: "closed", outcome: "a" })];
    assert.equal(stateOf(apart, ballots).conflicted, true);
    assert.deepEqual(stateOf([...apart, event(5, [3, 4], 4.5, { status: "closed", outcome: "" })], ballots).tally.counts, { a: 1, b: 1 });
  });

  it("a vote that had already ended at its deadline keeps that end when its owner records the result later", () => {
    const state = stateOf([created({ closesAt: at(3) }), event(2, [1], 10, { status: "closed", outcome: "a" })], ballots);
    assert.deepEqual([state.tally.counts, voided(state)], [{ a: 1, b: 0 }, ["carol deadline", "dave deadline"]]);
  });
});

describe("a ballot that changed after the vote had ended", () => {
  const end = event(2, [1], 2, { status: "closed", outcome: "" }), reopening = event(3, [2], 5, { status: "open" });

  for (const format of [1, 2]) for (const closesAt of ["", at(48)]) {
    it(`counts as it stood at the end, names the change that came too late, and counts as it stands now once the vote is open again (${closesAt ? "with" : "without"} a deadline, decision format ${format})`, () => {
      for (const [change, now] of [[["b"], { a: 0, b: 1 }], [[], { a: 0, b: 0 }]]) {
        const bob = [ballotOf("bob", [0, [], 1, ["a"]], [1, [0], 4, change])];
        const ended = stateOf([created({ closesAt }), end], bob, { format, now: 6 });
        assert.deepEqual([ended.tally.counts, counted(ended), voided(ended), ended.tally.excluded], [{ a: 1, b: 0 }, [`bob a not ${change[0] || "withdrawn"}`], [], 0]);
        assert.equal(ended.tally.ballots[0].at, at(1));
        assert.equal(ended.tally.ballots[0].late.at, at(4));
        assert.deepEqual(stateOf([created({ closesAt }), end, reopening], bob, { format, now: 6 }).tally.counts, now);
      }
    });
  }

  it("names no late change when the voter only saved the same choice again", () => {
    const state = stateOf([created(), end], [ballotOf("bob", [0, [], 1, ["a"]], [1, [0], 4, ["a"]])]);
    assert.deepEqual(counted(state), ["bob a"]);
    assert.equal(state.tally.ballots[0].at, at(1), "the time of the counted ballot stays the same");
  });

  it("a second device of the voter that voted differently after the end puts no conflict into the ballot that was counted", () => {
    const apart = ballotOf("bob", [0, [], 1, ["a"]], [1, [], 4, ["b"]]);
    assert.deepEqual(Object.keys(apart.conflicts), ["choices"]);
    assert.deepEqual(counted(stateOf([created(), end], [apart])), ["bob a not "]);
    assert.deepEqual(stateOf([created(), end, reopening], [apart]).tally.counts, { a: 0, b: 0 });
  });

  it("a vote withdrawn, or in conflict, when voting ended is not counted, and the vote that came later is void", () => {
    for (const bob of [
      ballotOf("bob", [0, [], 1, ["a"]], [1, [0], 1.5, []], [2, [1], 4, ["b"]]),
      ballotOf("bob", [0, [], 1, ["a"]], [1, [], 1.5, ["b"]], [2, [0, 1], 4, ["b"]]),
    ]) {
      const state = stateOf([created(), end], [bob]);
      assert.deepEqual([state.tally.counts, voided(state), state.tally.void[0].choices], [{ a: 0, b: 0 }, ["bob deadline"], ["b"]]);
    }
  });

  it("a vote for an option that was removed stays void for that reason, whatever its voter chose after the end", () => {
    const options = [{ id: "a", label: "A" }, { id: "c", label: "C" }];
    const state = stateOf([created(), end, event(3, [1], 1.5, { options })], [ballotOf("bob", [0, [], 1, ["b"]], [1, [0], 4, ["a"]])]);
    assert.deepEqual([state.tally.counts, voided(state), state.tally.void[0].choices, state.tally.void[0].late.choices], [{ a: 0, c: 0 }, ["bob option-removed"], ["b"], ["a"]]);
  });

  it("a change made in time counts even when an earlier one carries the time of a clock that ran ahead", () => {
    assert.deepEqual(counted(stateOf([created(), end], [ballotOf("bob", [0, [], 5, ["b"]], [1, [0], 1.5, ["a"]])])), ["bob a"]);
  });

  for (const format of [1, 2]) {
    it(`neither changes the result of a vote that ended at its deadline nor sets it running again (decision format ${format})`, () => {
      for (const change of [["b"], []]) {
        const state = stateOf([created({ mode: "single", closesAt: at(3) })], [ballotOf("bob", [0, [], 1, ["a"]], [1, [0], 4, change])], { format, now: 5 });
        assert.deepEqual([state.phase, state.deadline, state.extensions, state.outcome, state.decidedBy], ["ended", at(3), 0, "a", "votes"]);
      }
    });
  }

  it("leaves a tie at the deadline tied, so the choice of the tie-breaker stands", () => {
    const team = { decisionFormat: 2, tieBreaker: "dave" }, flag = { id: eventId(900), flag: "tiebreak", actor: "dave", at: at(3.5), choice: "b" };
    const record = project("decision", ID, [created({ mode: "single", closesAt: at(3) })]), votes = [ballot("bob", 1, ["a"]), ballotOf("carol", [0, [], 1, ["b"]], [1, [0], 3.2, ["a"]])];
    assert.equal(tiebreakOf(record, [flag], team, [], votes)?.choice, "b");
    const state = decisionState({ ...record, tiebreak: tiebreakOf(record, [flag], team, [], votes) }, votes, { team, now: Date.parse(at(4)) });
    assert.deepEqual([state.outcome, state.decidedBy], ["b", "tiebreak"]);
  });
});

describe("the result of a vote on every device", () => {
  const stories = {
    "two ends apart, an edit before one of them, and a vote between the two": {
      events: [
        created(), event(2, [1], 1.5, { priority: "high" }), event(3, [2], 2, { status: "closed", outcome: "" }), event(4, [1], 2.5, { status: "closed", outcome: "" }),
        cast("bob", 0, [], 1, ["a"]), cast("carol", 0, [], 2.2, ["b"]),
      ],
      result: ["closed", { a: 1, b: 1 }, ["bob a", "carol b"], []],
    },
    "an end, a reopening, a second end, and a second device of a voter after it": {
      events: [
        created(), event(2, [1], 2, { status: "closed", outcome: "" }), event(3, [2], 3, { status: "open" }), event(4, [3], 5, { status: "closed", outcome: "" }),
        cast("bob", 0, [], 4, ["a"]), cast("bob", 1, [], 6, ["b"]),
      ],
      result: ["closed", { a: 1, b: 0 }, ["bob a not "], []],
    },
    "a vote that ended at its deadline, with a change and a first vote after it": {
      events: [created({ mode: "single", closesAt: at(3) }), event(2, [1], 1, { priority: "low" }), cast("bob", 0, [], 1, ["a"]), cast("bob", 1, [0], 4, ["b"]), cast("carol", 0, [], 5, ["b"])],
      result: ["ended", { a: 1, b: 0 }, ["bob a not b"], ["carol deadline"]],
    },
  };
  for (const [name, { events, result }] of Object.entries(stories)) {
    it(`is the same whatever order the changes arrive in: ${name}`, () => {
      const options = { team: { decisionFormat: 2, tieBreaker: "" }, now: Date.parse(at(6.5)) };
      let orders = 0;
      for (const order of everyOrder(events)) {
        let state = null;
        for (let count = 1; count <= order.length; count++) state = arrived(order.slice(0, count), options);
        assert.deepEqual([state.phase, state.tally.counts, counted(state), voided(state)], result, order.map(entry => entry.id.slice(-3)).join(" "));
        orders++;
      }
      assert.equal(orders, events.reduce((product, _, index) => product * (index + 1), 1));
    });
  }
});
