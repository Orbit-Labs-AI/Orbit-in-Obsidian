import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { DAY_MS, VOTE_GRACE_MS } from "../../../../src/modules/decision/count/index.ts";
import {
  heldBallotsOf,
  legacyDecisionState,
  legacyTiebreakOf,
  legacyVoteWakeAt,
  legacyVoteWakeDelay,
  type LegacyBallotRecord,
  type LegacyDecisionRecord,
  type LegacyEvent,
  type LegacyFlag,
  type LegacyTeamSettings,
} from "./legacy.ts";

const require = createRequire(import.meta.url);
const oldCore = require("../../../../../orbit-core/collab/core-constants.js") as {
  project: (kind: string, id: string, events: readonly unknown[]) => LegacyDecisionRecord | LegacyBallotRecord;
  freeze: <T>(v: T) => T;
};
const oldTally = require("../../../../../orbit-core/collab/decisions-tally.js") as {
  decisionState: (record: LegacyDecisionRecord, ballots: readonly LegacyBallotRecord[], opts?: unknown) => unknown;
  tiebreakOf: (record: LegacyDecisionRecord, flags: readonly LegacyFlag[], team: LegacyTeamSettings, notes: unknown[], ballots: readonly LegacyBallotRecord[]) => unknown;
};

const DECISION = "3f2b8c1e-5a6d-4e7f-9a1b-2c3d4e5f6a7b";
const OTHER = "11111111-2222-4333-8444-555555555555";
const AT = "2026-11-20T10:00:00.000Z";
const TEAM: LegacyTeamSettings = { decisionFormat: 2, tieBreaker: "" };

const simpleDecision: LegacyDecisionRecord = {
  id: DECISION,
  kind: "decision",
  heads: ["h"],
  conflicts: {},
  history: [{ id: "e1", at: AT, parents: [], patch: { status: "open" } }],
  values: {
    title: "Q",
    options: [{ id: "a", label: "A" }, { id: "b", label: "B" }],
    mode: "single",
    allowOther: false,
    eligible: [],
    quorum: 1,
    closesAt: "",
    status: "open",
    outcome: "",
    owner: "alice",
  },
};

function simpleBallot(login: string, choice: string, target = DECISION, at = AT): LegacyBallotRecord {
  return {
    id: `${target}--${login}`,
    kind: "ballot",
    heads: [`${login}-${choice}`],
    conflicts: {},
    history: [{ id: `b-${login}-${choice}`, at, parents: [] }],
    values: { decisionId: target, owner: login, choices: [choice], otherText: "", withdrawn: false },
  };
}

function manyBallots(): LegacyBallotRecord[] {
  return Array.from({ length: 100 }, (_, index) =>
    index < 3 ? simpleBallot(`voter${index}`, "a") : simpleBallot(`user${index}`, "a", OTHER),
  );
}

describe("randomized comparison with dev.23", () => {
  it("matches dev.23 for 500 seeded polls across quorum, deadline, grace, extension and write-in boundaries", () => {
    let seed = 271;
    const draw = (n: number) => (seed = Math.imul(1664525, seed) + 1013904223 >>> 0) % n;
    const time = Date.parse(AT), at = (delta: number) => new Date(time + delta).toISOString();
    for (let i = 0; i < 500; i++) {
      const values = { ...simpleDecision.values, mode: draw(5) ? "single" as const : "multiple" as const,
        allowOther: !!draw(3), eligible: draw(5) ? [] : ["user0", "user1"], quorum: draw(5) + 1, closesAt: at(DAY_MS) };
      const poll = { ...simpleDecision, heads: ["poll" + i], values };
      const ballots = Array.from({ length: draw(11) }, (_, n) => {
        const choice = ["a", "b", "other"][draw(3)]!;
        const ballot = simpleBallot("user" + n, choice, DECISION, at(draw(2 * DAY_MS)));
        const choices = values.mode === "multiple" && choice !== "b" && draw(2) ? [choice, "b"] : [choice];
        return { ...ballot, values: { ...ballot.values, choices, otherText: choice === "other" ? "answer " + draw(2) : "" } };
      });
      const now = time + [DAY_MS - 1, DAY_MS, DAY_MS + VOTE_GRACE_MS, 5 * DAY_MS, 20 * DAY_MS][draw(5)]!;
      const opts = { team: TEAM, now };
      assert.deepEqual(legacyDecisionState(poll, ballots, opts), oldTally.decisionState(poll, ballots, opts), "poll " + i);
    }
  });
});

describe("ported decisions-tally.test.mjs", () => {
  it("counts held ballots, keeps the result open while one waits, and matches dev.23", () => {
    const ballots = [simpleBallot("voter0", "a"), simpleBallot("voter1", "a")];
    const counted = legacyDecisionState(simpleDecision, ballots, { team: TEAM, now: AT });
    assert.equal(counted.tally.result.winner, "a");
    assert.deepEqual(counted, oldTally.decisionState(simpleDecision, ballots, { team: TEAM, now: Date.parse(AT) }));

    const waiting = legacyDecisionState(simpleDecision, ballots, {
      team: TEAM,
      now: AT,
      heldBallots: id => (id === DECISION ? 1 : 0),
    });
    assert.equal(waiting.tally.held, 1);
    assert.equal(waiting.tally.result.incomplete, true);
    assert.equal(waiting.tally.result.winner, undefined);
    assert.deepEqual(
      waiting,
      oldTally.decisionState(simpleDecision, ballots, {
        team: TEAM,
        now: Date.parse(AT),
        heldBallots: (id: string) => (id === DECISION ? 1 : 0),
      }),
    );

    assert.equal(legacyDecisionState(simpleDecision, ballots, { team: TEAM, now: AT, heldBallots: () => 0 }).tally.result.winner, "a");
    assert.equal(
      legacyDecisionState(simpleDecision, ballots, {
        team: TEAM,
        now: AT,
        heldBallots: () => {
          throw new Error("boom");
        },
      }).tally.result.winner,
      "a",
    );
    assert.equal(
      heldBallotsOf(
        { records: [{ kind: "ballot", id: `${DECISION}--bob` }, { kind: "ballot", id: `${OTHER}--bob` }, { kind: "task", id: "t" }] },
        DECISION,
      ),
      1,
    );
    assert.equal(heldBallotsOf(null, DECISION), 0);
  });

  it("vote wake-ups follow the effective deadline, then the grace period, and stop at the last boundary", () => {
    const end = Date.parse(AT);
    const active = { phase: "voting" as const, deadline: AT, counting: false };
    const counting = { phase: "voting" as const, deadline: AT, counting: true };
    const ended = { phase: "ended" as const, deadline: AT, counting: false };
    assert.equal(legacyVoteWakeAt(active), end);
    assert.equal(legacyVoteWakeDelay(active, end - 3_600_000), 15 * 60_000);
    assert.equal(legacyVoteWakeDelay(active, end - 1), 1);
    for (const vote of [counting, ended]) {
      assert.equal(legacyVoteWakeAt(vote), end + VOTE_GRACE_MS);
      assert.equal(legacyVoteWakeDelay(vote, end), VOTE_GRACE_MS);
      assert.equal(legacyVoteWakeDelay(vote, end + VOTE_GRACE_MS), null);
      assert.equal(legacyVoteWakeDelay(vote, end + VOTE_GRACE_MS + 1), null);
    }
    for (const vote of [
      null,
      { phase: "draft" as const, deadline: AT, counting: false },
      { phase: "closed" as const, deadline: AT, counting: false },
      { phase: "voting" as const, deadline: "", counting: false },
    ]) {
      assert.equal(legacyVoteWakeAt(vote), Infinity);
      assert.equal(legacyVoteWakeDelay(vote, end), null);
    }
  });

  it("follows a ballot changed in place in a long list and handles frozen lists identically without caches", () => {
    const ballots = manyBallots();
    assert.deepEqual(legacyDecisionState(simpleDecision, ballots, { team: TEAM, now: AT }).tally.counts, { a: 3, b: 0 });
    ballots[1] = simpleBallot("voter1", "b", DECISION, "2026-11-20T11:00:00.000Z");
    assert.deepEqual(legacyDecisionState(simpleDecision, ballots, { team: TEAM, now: AT }).tally.counts, { a: 2, b: 1 });
    assert.deepEqual(legacyDecisionState(simpleDecision, [...ballots], { team: TEAM, now: AT }).tally.counts, { a: 2, b: 1 });

    const frozen = Object.freeze(manyBallots());
    const first = legacyDecisionState(simpleDecision, frozen, { team: TEAM, now: AT }).tally.counts;
    assert.deepEqual(first, legacyDecisionState(simpleDecision, [...frozen], { team: TEAM, now: AT }).tally.counts);
  });
});

const ID = "11111111-1111-4111-8111-111111111111";
const HOUR = 3_600_000;
const eventId = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const at = (hours: number) => new Date(Date.UTC(2026, 11, 1, 8) + hours * HOUR).toISOString();

interface ProjectedEvent extends LegacyEvent {
  readonly schema: 1;
  readonly entity: "decision" | "ballot";
  readonly entityId: string;
  readonly actor: string;
  readonly parents: readonly string[];
  readonly patch: Record<string, unknown>;
}

const dEvent = (n: number, parents: readonly number[], hours: number, patch: Record<string, unknown>): ProjectedEvent => ({
  schema: 1,
  id: eventId(n),
  entity: "decision",
  entityId: ID,
  actor: "alice",
  at: at(hours),
  parents: parents.map(eventId),
  patch,
});

const created = (values: Record<string, unknown> = {}) =>
  dEvent(1, [], 0, {
    owner: "alice",
    title: "Which?",
    options: [{ id: "a", label: "A" }, { id: "b", label: "B" }],
    mode: "multiple",
    allowOther: false,
    eligible: [],
    quorum: 1,
    closesAt: "",
    status: "open",
    outcome: "",
    rationale: "",
    taskId: "",
    ...values,
  });

const cast = (login: string, n: number, parents: readonly number[], hours: number, choices: readonly string[]): ProjectedEvent => ({
  schema: 1,
  id: eventId(100 + login.charCodeAt(0) + n),
  entity: "ballot",
  entityId: `${ID}--${login}`,
  actor: login,
  at: at(hours),
  parents: parents.map(parent => eventId(100 + login.charCodeAt(0) + parent)),
  patch: { ...(parents.length ? {} : { owner: login }), decisionId: ID, choices, otherText: "", withdrawn: choices.length === 0 },
});

const ballotOf = (login: string, ...changes: readonly [number, readonly number[], number, readonly string[]][]): LegacyBallotRecord =>
  oldCore.project(
    "ballot",
    `${ID}--${login}`,
    changes.map(([n, parents, hours, choices]) => cast(login, n, parents, hours, choices)),
  ) as LegacyBallotRecord;

const ballot = (login: string, hours: number, choices: readonly string[]) => ballotOf(login, [0, [], hours, choices]);

const stateOf = (events: readonly ProjectedEvent[], ballots: readonly LegacyBallotRecord[], { format = 1, now = 200 } = {}) => {
  const options = { team: { decisionFormat: format, tieBreaker: "" }, now: Date.parse(at(now)) };
  const record = oldCore.project("decision", ID, events) as LegacyDecisionRecord;
  const state = legacyDecisionState(record, ballots, options);
  const oldState = oldTally.decisionState(record, ballots, options);
  assert.deepEqual(state, oldState, "new engine matches legacy decisions-tally.js exactly");
  return state;
};

const voided = (state: ReturnType<typeof legacyDecisionState>) => state.tally.void.map(entry => `${entry.actor} ${entry.reason}`);
const counted = (state: ReturnType<typeof legacyDecisionState>) =>
  state.tally.ballots.map(entry => `${entry.actor} ${entry.choices.join("+")}${entry.late ? ` not ${entry.late.withdrawn ? "withdrawn" : entry.late.choices.join("+")}` : ""}`);

function* everyOrder<T>(list: readonly T[]): Generator<T[]> {
  if (list.length < 2) {
    yield [...list];
    return;
  }
  for (let i = 0; i < list.length; i++) {
    for (const rest of everyOrder([...list.slice(0, i), ...list.slice(i + 1)])) {
      yield [list[i]!, ...rest];
    }
  }
}

function arrived(events: readonly ProjectedEvent[], options: { team: LegacyTeamSettings; now: number }) {
  const groups = new Map<string, ProjectedEvent[]>();
  for (const entry of events) {
    const key = `${entry.entity}/${entry.entityId}`;
    groups.set(key, [...(groups.get(key) ?? []), entry]);
  }
  const records: (LegacyDecisionRecord | LegacyBallotRecord)[] = [];
  for (const [key, group] of groups) {
    const [entity, entityId] = key.split("/");
    try {
      records.push(oldCore.project(entity!, entityId!, group));
    } catch (error) {
      assert.match((error as Error).message, /Missing/);
    }
  }
  const decision = records.find(r => r.kind === "decision") as LegacyDecisionRecord | undefined;
  return decision ? legacyDecisionState(decision, records.filter(r => r.kind === "ballot") as LegacyBallotRecord[], options) : null;
}

describe("ported vote-closing.test.mjs", () => {
  const ballots = [ballot("bob", 1, ["a"]), ballot("carol", 4, ["b"]), ballot("dave", 5, ["b"])];

  for (const format of [1, 2]) {
    for (const closesAt of ["", at(48)]) {
      it(`counts ballots cast until owner end (${closesAt ? "with" : "without"} deadline, format ${format})`, () => {
        const several = stateOf([created({ closesAt }), dEvent(2, [1], 2, { status: "closed", outcome: "" })], ballots, { format });
        assert.deepEqual([several.phase, several.tally.counts, voided(several)], ["closed", { a: 1, b: 0 }, ["carol deadline", "dave deadline"]]);
        assert.equal(several.deadline, closesAt);
        const single = stateOf([created({ closesAt, mode: "single" }), dEvent(2, [1], 2, { status: "closed", outcome: "a" })], ballots, { format });
        assert.deepEqual([single.outcome, single.tally.counts, single.result.winner], ["a", { a: 1, b: 0 }, "a"]);
      });
    }
  }

  it("counts ballots cast before end whenever they arrive", () => {
    const events = [created(), dEvent(2, [1], 6, { status: "closed", outcome: "" })];
    assert.deepEqual(stateOf(events, ballots.slice(0, 1)).tally.counts, { a: 1, b: 0 });
    assert.deepEqual(stateOf(events, ballots).tally.counts, { a: 1, b: 2 });
  });

  it("keeps the first end on re-conclusion until reopened", () => {
    const again = stateOf(
      [created(), dEvent(2, [1], 2, { status: "closed", outcome: "" }), dEvent(3, [2], 9, { status: "closed", outcome: "a", rationale: "Cheaper" })],
      ballots,
    );
    assert.deepEqual(again.tally.counts, { a: 1, b: 0 });
    const reopened = stateOf(
      [created(), dEvent(2, [1], 2, { status: "closed", outcome: "" }), dEvent(3, [2], 3, { status: "open" }), dEvent(4, [3], 9, { status: "closed", outcome: "" })],
      ballots,
    );
    assert.deepEqual(reopened.tally.counts, { a: 1, b: 2 });
  });

  it("two owner devices closing apart count until the later close, whatever else changed", () => {
    const early = { status: "closed", outcome: "" };
    const late = { status: "closed", outcome: "" };
    const priority = { priority: "high" };
    const cases: Record<string, ProjectedEvent[]> = {
      "the two ends alone": [dEvent(2, [1], 2, early), dEvent(3, [1], 4.5, late)],
      "a priority before the earlier end": [dEvent(4, [1], 1.5, priority), dEvent(2, [4], 2, early), dEvent(3, [1], 4.5, late)],
      "a priority before the later end": [dEvent(2, [1], 2, early), dEvent(4, [1], 1.5, priority), dEvent(3, [4], 4.5, late)],
      "a priority after the earlier end": [dEvent(2, [1], 2, early), dEvent(4, [2], 2.5, priority), dEvent(3, [1], 4.5, late)],
      "re-concluded after both arrived": [dEvent(2, [1], 2, early), dEvent(3, [1], 4.5, late), dEvent(4, [2, 3], 9, { status: "closed", outcome: "", rationale: "Cheaper" })],
    };
    for (const [name, events] of Object.entries(cases)) {
      const both = stateOf([created(), ...events], ballots);
      assert.deepEqual([both.conflicted, both.tally.counts, voided(both)], [false, { a: 1, b: 1 }, ["dave deadline"]], name);
    }
  });

  it("conflicts close vs reopen and settles when closed again", () => {
    const apart = [
      created(),
      dEvent(2, [1], 2, { status: "closed", outcome: "" }),
      dEvent(3, [2], 3, { status: "open" }),
      dEvent(4, [2], 3.5, { status: "closed", outcome: "a" }),
    ];
    assert.equal(stateOf(apart, ballots).conflicted, true);
    assert.deepEqual(stateOf([...apart, dEvent(5, [3, 4], 4.5, { status: "closed", outcome: "" })], ballots).tally.counts, { a: 1, b: 1 });
  });

  it("keeps deadline end when owner records result later", () => {
    const state = stateOf([created({ closesAt: at(3) }), dEvent(2, [1], 10, { status: "closed", outcome: "a" })], ballots);
    assert.deepEqual([state.tally.counts, voided(state)], [{ a: 1, b: 0 }, ["carol deadline", "dave deadline"]]);
  });

  it("handles late ballot changes, no-op saves, late conflicts, withdrawn/conflicted at end, removed options, and fast-clock ancestors", () => {
    const end = dEvent(2, [1], 2, { status: "closed", outcome: "" });
    const reopening = dEvent(3, [2], 5, { status: "open" });

    for (const format of [1, 2]) {
      for (const closesAt of ["", at(48)]) {
        for (const [change, expected] of [[["b"], { a: 0, b: 1 }], [[], { a: 0, b: 0 }]] as const) {
          const bob = [ballotOf("bob", [0, [], 1, ["a"]], [1, [0], 4, change])];
          const ended = stateOf([created({ closesAt }), end], bob, { format, now: 6 });
          assert.deepEqual(
            [ended.tally.counts, counted(ended), voided(ended), ended.tally.excluded],
            [{ a: 1, b: 0 }, [`bob a not ${change[0] || "withdrawn"}`], [], 0],
          );
          assert.equal(ended.tally.ballots[0]?.at, at(1));
          assert.equal(ended.tally.ballots[0]?.late?.at, at(4));
          assert.deepEqual(stateOf([created({ closesAt }), end, reopening], bob, { format, now: 6 }).tally.counts, expected);
        }
      }
    }

    const sameAgain = stateOf([created(), end], [ballotOf("bob", [0, [], 1, ["a"]], [1, [0], 4, ["a"]])]);
    assert.deepEqual(counted(sameAgain), ["bob a"]);

    const apart = ballotOf("bob", [0, [], 1, ["a"]], [1, [], 4, ["b"]]);
    assert.deepEqual(counted(stateOf([created(), end], [apart])), ["bob a not "]);
    assert.deepEqual(stateOf([created(), end, reopening], [apart]).tally.counts, { a: 0, b: 0 });

    for (const bob of [
      ballotOf("bob", [0, [], 1, ["a"]], [1, [0], 1.5, []], [2, [1], 4, ["b"]]),
      ballotOf("bob", [0, [], 1, ["a"]], [1, [], 1.5, ["b"]], [2, [0, 1], 4, ["b"]]),
    ]) {
      const state = stateOf([created(), end], [bob]);
      assert.deepEqual([state.tally.counts, voided(state), state.tally.void[0]?.choices], [{ a: 0, b: 0 }, ["bob deadline"], ["b"]]);
    }

    const options = [{ id: "a", label: "A" }, { id: "c", label: "C" }];
    const removed = stateOf([created(), end, dEvent(3, [1], 1.5, { options })], [ballotOf("bob", [0, [], 1, ["b"]], [1, [0], 4, ["a"]])]);
    assert.deepEqual(
      [removed.tally.counts, voided(removed), removed.tally.void[0]?.choices, removed.tally.void[0]?.late?.choices],
      [{ a: 0, c: 0 }, ["bob option-removed"], ["b"], ["a"]],
    );

    const fastRec = oldCore.project("decision", ID, [created(), end]) as LegacyDecisionRecord;
    const fastBallots = [ballotOf("bob", [0, [], 5, ["b"]], [1, [0], 1.5, ["a"]])];
    const fastAncestor = legacyDecisionState(fastRec, fastBallots, { team: { decisionFormat: 1, tieBreaker: "" }, now: Date.parse(at(200)) });
    assert.deepEqual(counted(fastAncestor), ["bob a"]);
    assert.equal(fastAncestor.tally.ballots[0]?.at, at(1.5));

    for (const format of [1, 2]) {
      for (const change of [["b"], []] as const) {
        const state = stateOf([created({ mode: "single", closesAt: at(3) })], [ballotOf("bob", [0, [], 1, ["a"]], [1, [0], 4, change])], { format, now: 5 });
        assert.deepEqual([state.phase, state.deadline, state.extensions, state.outcome, state.decidedBy], ["ended", at(3), 0, "a", "votes"]);
      }
    }

    const team: LegacyTeamSettings = { decisionFormat: 2, tieBreaker: "dave" };
    const flag: LegacyFlag = { id: eventId(900), flag: "tiebreak", actor: "dave", at: at(3.5), choice: "b" };
    const record = oldCore.project("decision", ID, [created({ mode: "single", closesAt: at(3) })]) as LegacyDecisionRecord;
    const votes = [ballot("bob", 1, ["a"]), ballotOf("carol", [0, [], 1, ["b"]], [1, [0], 3.2, ["a"]])];
    const tb = legacyTiebreakOf(record, [flag], team, [], votes);
    assert.equal(tb?.choice, "b");
    assert.deepEqual(tb, oldTally.tiebreakOf(record, [flag], team, [], votes));
    const tiedState = legacyDecisionState({ ...record, tiebreak: tb }, votes, { team, now: Date.parse(at(4)) });
    assert.deepEqual([tiedState.outcome, tiedState.decidedBy], ["b", "tiebreak"]);
  });

  it("gives the exact same result in every arrival permutation", () => {
    const stories: Record<string, { events: ProjectedEvent[]; result: unknown }> = {
      "two ends apart, an edit before one, and a vote between": {
        events: [
          created(),
          dEvent(2, [1], 1.5, { priority: "high" }),
          dEvent(3, [2], 2, { status: "closed", outcome: "" }),
          dEvent(4, [1], 2.5, { status: "closed", outcome: "" }),
          cast("bob", 0, [], 1, ["a"]),
          cast("carol", 0, [], 2.2, ["b"]),
        ],
        result: ["closed", { a: 1, b: 1 }, ["bob a", "carol b"], []],
      },
      "end, reopen, second end, and concurrent device after end": {
        events: [
          created(),
          dEvent(2, [1], 2, { status: "closed", outcome: "" }),
          dEvent(3, [2], 3, { status: "open" }),
          dEvent(4, [3], 5, { status: "closed", outcome: "" }),
          cast("bob", 0, [], 4, ["a"]),
          cast("bob", 1, [], 6, ["b"]),
        ],
        result: ["closed", { a: 1, b: 0 }, ["bob a not "], []],
      },
      "deadline end with late change and late first vote": {
        events: [
          created({ mode: "single", closesAt: at(3) }),
          dEvent(2, [1], 1, { priority: "low" }),
          cast("bob", 0, [], 1, ["a"]),
          cast("bob", 1, [0], 4, ["b"]),
          cast("carol", 0, [], 5, ["b"]),
        ],
        result: ["ended", { a: 1, b: 0 }, ["bob a not b"], ["carol deadline"]],
      },
    };
    const options = { team: { decisionFormat: 2, tieBreaker: "" }, now: Date.parse(at(6.5)) };
    for (const [name, { events, result }] of Object.entries(stories)) {
      let orders = 0;
      for (const order of everyOrder(events)) {
        const state = arrived(order, options);
        assert.ok(state);
        assert.deepEqual([state.phase, state.tally.counts, counted(state), voided(state)], result, name);
        orders++;
      }
      assert.equal(orders, events.reduce((p, _, idx) => p * (idx + 1), 1));
    }
  });
});

describe("ported decision-merge.test.mjs and Other/extension rules", () => {
  it("marks outcome in conflict when winning option was removed concurrently", () => {
    const history = [
      created({ mode: "single" }),
      dEvent(2, [1], 2, { status: "closed", outcome: "b" }),
      dEvent(3, [1], 3, { options: [{ id: "a", label: "A" }, { id: "option-1", label: "C" }] }),
    ];
    for (const events of [history, [...history].reverse()]) {
      const record = oldCore.project("decision", ID, events) as LegacyDecisionRecord;
      const state = legacyDecisionState(record, [], { now: Date.parse(at(60)) });
      assert.deepEqual([state.conflicted, state.waiting, state.outcome], [true, "owner", ""]);
      assert.deepEqual(state, oldTally.decisionState(record, [], { now: Date.parse(at(60)) }));
    }
  });

  it("handles Other normalization, differing Other answers, tie with Other, and persisted extension floors", () => {
    const record = oldCore.project("decision", ID, [created({ mode: "single", allowOther: true, closesAt: at(1) })]) as LegacyDecisionRecord;
    const mkOther = (login: string, text: string): LegacyBallotRecord => ({
      id: `${ID}--${login}`,
      kind: "ballot",
      heads: [login],
      conflicts: {},
      history: [{ id: `b-${login}`, at: at(0.5), parents: [] }],
      values: { decisionId: ID, owner: login, choices: ["other"], otherText: text, withdrawn: false },
    });

    const sameOther = legacyDecisionState(record, [mkOther("alice", " Route   C "), mkOther("bob", "Route C")], { team: TEAM, now: Date.parse(at(5)) });
    assert.deepEqual([sameOther.result.winner, sameOther.result.otherText, sameOther.outcome, sameOther.decidedBy], ["other", "Route C", "other", "votes"]);

    const diffOther = legacyDecisionState(record, [mkOther("alice", "Route C"), mkOther("bob", "Route D")], { team: TEAM, now: Date.parse(at(5)) });
    assert.deepEqual([diffOther.result.other, diffOther.waiting], [true, "owner"]);

    const tieOther = legacyDecisionState(record, [ballot("alice", 0.5, ["a"]), mkOther("bob", "Alternative")], { team: TEAM, now: Date.parse(at(5)) });
    assert.deepEqual([tieOther.result.tied, tieOther.waiting], [["a", "other"], "tiebreak"]);

    const extRecord: LegacyDecisionRecord = {
      ...(oldCore.project("decision", ID, [created({ mode: "single", eligible: ["alice", "bob"], closesAt: at(1) })]) as LegacyDecisionRecord),
      extension: { extensions: 1, deadline: new Date(Date.parse(at(1)) + 3 * DAY_MS).toISOString(), reason: "empty", since: at(0) },
    };
    const extended = legacyDecisionState(extRecord, [ballot("alice", 0.9, ["a"]), ballot("bob", 2, ["b"])], {
      team: TEAM,
      now: Date.parse(at(1)) + 4 * DAY_MS,
    });
    assert.deepEqual([extended.extensions, extended.tally.voters, extended.tally.void.length, extended.result.tied], [1, 2, 0, ["a", "b"]]);
    assert.deepEqual(extended, oldTally.decisionState(extRecord, [ballot("alice", 0.9, ["a"]), ballot("bob", 2, ["b"])], { team: TEAM, now: Date.parse(at(1)) + 4 * DAY_MS }));
  });
});
