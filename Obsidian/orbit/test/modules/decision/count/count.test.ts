import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  DAY_MS,
  VOTE_GRACE_MS,
  canAct,
  checkEarlyCloseClock,
  countDecision,
  countDecisions,
  parseMoment,
  parseRevisitMoment,
  validateBallot,
  wakeDelay,
  type Actor,
  type BallotEvent,
  type DecisionInput,
  type WordingRevision,
} from "../../../../src/modules/decision/count/index.ts";

const DECISION_ID = "11111111-1111-4111-8111-111111111111";
const HOUR = 3_600_000;
const BASE = Date.UTC(2026, 11, 1, 8, 0, 0);
const at = (hours: number) => new Date(BASE + hours * HOUR).toISOString();
const ms = (hours: number) => BASE + hours * HOUR;

const human = (person: string): Actor => ({ person });
const agentOf = (person: string, id = "alphaino"): Actor => ({ person, agent: { id } });

const baseOptions = [
  { id: "a", label: "Spend 5,000", pros: ["Low risk"], cons: ["Slower"] },
  { id: "b", label: "Wait", pros: ["Zero cost"], cons: ["Delayed"] },
] as const;

function baseWording(overrides: Partial<WordingRevision> = {}): WordingRevision {
  return {
    id: "w1",
    at: at(0),
    by: human("alice"),
    kind: "initial",
    title: "Budget plan?",
    options: baseOptions,
    mode: "single",
    allowOther: false,
    ...overrides,
  };
}

function baseDecision(overrides: Partial<DecisionInput> = {}): DecisionInput {
  return {
    id: DECISION_ID,
    workspace: "team",
    owner: "alice",
    status: "open",
    title: "Budget plan?",
    options: baseOptions,
    mode: "single",
    allowOther: false,
    eligible: [],
    quorum: 1,
    closesAt: "",
    wordings: [baseWording()],
    openedAt: at(0),
    ...overrides,
  };
}

function ballot(
  voter: string,
  hours: number,
  choices: readonly string[],
  extra: Partial<BallotEvent> = {},
): BallotEvent {
  return {
    id: `b-${voter}-${hours}-${choices.join("+")}`,
    decisionId: DECISION_ID,
    voter,
    at: at(hours),
    by: human(voter),
    wordingId: "w1",
    choices,
    otherText: "",
    withdrawn: choices.length === 0,
    ...extra,
  };
}

describe("wording versions and decisions-41", () => {
  it("does not count or display another person's ballot under my name, even before validation", () => {
    const fake = ballot("alice", 1, ["a"], { by: human("bob") });
    const count = countDecision(baseDecision(), [fake], { now: ms(2) });
    assert.equal(count.tally.voters, 0);
    assert.deepEqual(count.tally.ballots, []);
  });
  it("starts the count anew on a real wording change and names voters who must answer again, even when an offline ballot has a later clock time", () => {
    const w1 = baseWording();
    const w2: WordingRevision = {
      id: "w2",
      at: at(2),
      by: human("alice"),
      parents: ["w1"],
      kind: "substantive",
      title: "Budget plan?",
      options: [
        { id: "a", label: "Spend 80,000" },
        { id: "b", label: "Wait" },
      ],
      mode: "single",
      allowOther: false,
    };
    const decision = baseDecision({
      wordings: [w2, w1],
      options: w2.options,
    });
    const ballots = [
      ballot("carol", 1, ["a"], { wordingId: "w1" }),
      ballot("bob", 2.5, ["a"], { wordingId: "w1" }),
      ballot("dave", 3, ["b"], { wordingId: "w2" }),
    ];

    const state = countDecision(decision, ballots, { now: ms(4) });
    assert.deepEqual(state.tally.counts, { a: 0, b: 1 });
    assert.equal(state.tally.voters, 1);
    assert.equal(state.result.winner, "b");
    assert.deepEqual(state.needsRevote, ["bob", "carol"]);
    assert.deepEqual(
      state.tally.void.map(v => [v.voter, v.reason]),
      [["bob", "wording-changed"], ["carol", "wording-changed"]],
    );
  });

  it("keeps ballots when a person marks a text-only correction as a typo, and leaves needsRevote empty", () => {
    const w1 = baseWording({ title: "Budegt plan?" });
    const w2: WordingRevision = {
      id: "w2",
      at: at(2),
      by: human("alice"),
      parents: ["w1"],
      kind: "typo",
      title: "Budget plan?",
      options: baseOptions,
      mode: "single",
      allowOther: false,
    };
    const decision = baseDecision({ wordings: [w1, w2] });
    const ballots = [
      ballot("bob", 1, ["a"], { wordingId: "w1" }),
      ballot("carol", 3, ["a"], { wordingId: "w2" }),
    ];

    const state = countDecision(decision, ballots, { now: ms(4) });
    assert.deepEqual(state.tally.counts, { a: 2, b: 0 });
    assert.deepEqual(state.needsRevote, []);
    assert.equal(state.wording.id, "w2");
    assert.equal(state.wording.epochId, "w1");
  });

  it("treats structural changes or agent typo edits as substantive so ballots never silently carry over", () => {
    const w1 = baseWording();
    const addedOption: WordingRevision = {
      id: "w2",
      at: at(2),
      by: human("alice"),
      parents: ["w1"],
      kind: "typo",
      title: "Budget plan?",
      options: [...baseOptions, { id: "c", label: "Hybrid" }],
      mode: "single",
      allowOther: false,
    };
    const s1 = countDecision(baseDecision({ wordings: [w1, addedOption] }), [ballot("bob", 1, ["a"])], { now: ms(3) });
    assert.equal(s1.tally.voters, 0);
    assert.deepEqual(s1.needsRevote, ["bob"]);

    const agentTypo: WordingRevision = {
      id: "w2",
      at: at(2),
      by: agentOf("alice"),
      parents: ["w1"],
      kind: "typo",
      title: "Budget plan!",
      options: baseOptions,
      mode: "single",
      allowOther: false,
    };
    const s2 = countDecision(baseDecision({ wordings: [w1, agentTypo] }), [ballot("bob", 1, ["a"])], { now: ms(3) });
    assert.equal(s2.tally.voters, 0);
    assert.deepEqual(s2.needsRevote, ["bob"]);
  });

  it("refuses a ballot submitted against a stale wording", () => {
    const w1 = baseWording();
    const w2: WordingRevision = {
      id: "w2",
      at: at(2),
      by: human("alice"),
      parents: ["w1"],
      kind: "substantive",
      title: "Revised budget plan?",
      options: baseOptions,
      mode: "single",
      allowOther: false,
    };
    const decision = baseDecision({ wordings: [w1, w2] });
    const stale = validateBallot(decision, {
      decisionId: DECISION_ID,
      voter: "bob",
      by: human("bob"),
      at: at(3),
      wordingId: "w1",
      choices: ["a"],
    }, { now: ms(3) });
    assert.equal(stale.valid, false);
    assert.equal(stale.code, "stale-wording");

    const fresh = validateBallot(decision, {
      decisionId: DECISION_ID,
      voter: "bob",
      by: human("bob"),
      at: at(3),
      wordingId: "w2",
      choices: ["a"],
    }, { now: ms(3) });
    assert.equal(fresh.valid, true);
  });
});

describe("one time scale, conflicts, grace, and extensions", () => {
  it("handles two devices of one voter voting differently as a conflict until resolved, and ignores a post-end concurrent vote for the count", () => {
    const decision = baseDecision({ closesAt: at(3) });
    const conflictBallots = [
      ballot("bob", 1, ["a"], { id: "b1", parents: [] }),
      ballot("bob", 1.5, ["b"], { id: "b2", parents: [] }),
    ];
    const conflicted = countDecision(decision, conflictBallots, { now: ms(2) });
    assert.equal(conflicted.tally.voters, 0);
    assert.deepEqual(conflicted.tally.void.map(v => [v.voter, v.reason]), [["bob", "conflict"]]);

    const resolved = countDecision(decision, [
      ...conflictBallots,
      ballot("bob", 2, ["b"], { id: "b3", parents: ["b1", "b2"] }),
    ], { now: ms(2.5) });
    assert.deepEqual(resolved.tally.counts, { a: 0, b: 1 });

    const lateConflict = countDecision(decision, [
      ballot("bob", 1, ["a"], { id: "b1", parents: [] }),
      ballot("bob", 4, ["b"], { id: "b2", parents: [] }),
    ], { now: ms(5) });
    assert.deepEqual(lateConflict.tally.counts, { a: 1, b: 0 });
    assert.equal(lateConflict.tally.ballots[0]?.late?.conflicted, true);
  });

  it("uses the 2-minute counting grace, extends up to 3 times by 3 days when below quorum, and ends waiting on owner afterward", () => {
    const decision = baseDecision({ closesAt: at(10), quorum: 2 });
    const t0 = ms(10);
    const before = countDecision(decision, [], { now: t0 - 1 });
    assert.equal(before.phase, "open");
    assert.equal(before.nextChangeAt, t0);

    const duringGrace = countDecision(decision, [], { now: t0 });
    assert.equal(duringGrace.phase, "counting");
    assert.equal(duringGrace.counting, true);
    assert.equal(duringGrace.nextChangeAt, t0 + VOTE_GRACE_MS);

    const ext1 = countDecision(decision, [], { now: t0 + VOTE_GRACE_MS });
    assert.equal(ext1.phase, "open");
    assert.equal(ext1.extensions, 1);
    assert.equal(ext1.unanswered, "empty");
    assert.equal(ext1.deadlineMs, t0 + 3 * DAY_MS);
    assert.equal(ext1.nextChangeAt, t0 + 3 * DAY_MS);

    const afterMax = countDecision(decision, [], { now: t0 + 9 * DAY_MS + VOTE_GRACE_MS });
    assert.equal(afterMax.phase, "ended");
    assert.equal(afterMax.extensions, 3);
    assert.equal(afterMax.waiting, "owner");
    assert.equal(afterMax.nextChangeAt, null);
  });

  it("guards early closes against clocks more than 1 day ahead", () => {
    const slight = checkEarlyCloseClock([ballot("bob", 2, ["a"])], ms(1.5));
    assert.equal(slight.ok, true);
    assert.equal(slight.closeAtMs, ms(2) + 1);

    const tooFar = checkEarlyCloseClock([ballot("bob", 30, ["a"])], ms(1));
    assert.equal(tooFar.ok, false);
    assert.equal(tooFar.reason, "clock-ahead");
  });
});

describe("final acts come from a person (TS-08 B)", () => {
  it("treats agent close, tiebreak, and apply records as proposals and ignores agent ballots", () => {
    const decision = baseDecision({
      closesAt: at(3),
      lifecycle: [
        { id: "l1", at: at(0), by: human("alice"), kind: "open" },
        { id: "l2", at: at(2), by: agentOf("alice"), parents: ["l1"], kind: "close", outcome: "b", rationale: "Agent pick" },
      ],
      tiebreaks: [
        { id: "tb1", at: at(4), by: agentOf("alice"), choice: "a" },
      ],
      applications: [
        { id: "ap1", at: at(5), by: agentOf("alice"), note: "Apply to task" },
      ],
    });
    const ballots = [
      ballot("bob", 1, ["a"]),
      ballot("carol", 1, ["b"]),
      ballot("dave", 1, ["a"], { by: agentOf("dave") }),
    ];

    const state = countDecision(decision, ballots, { now: ms(6) });
    assert.equal(state.phase, "ended");
    assert.equal(state.waiting, "tiebreak");
    assert.equal(state.outcome, "");
    assert.equal(state.applied, null);
    assert.deepEqual(state.tally.counts, { a: 1, b: 1 });
    assert.deepEqual(state.tally.void.map(v => [v.voter, v.reason]), [["dave", "agent"]]);
    assert.deepEqual(state.proposals.map(p => p.kind), ["conclude", "tiebreak"]);
    assert.equal(canAct(state, "tiebreak", human("alice")).allowed, true);
    const agentCheck = canAct(state, "tiebreak", agentOf("alice"));
    assert.equal(agentCheck.allowed, false);
    assert.equal(agentCheck.asProposal, true);
    const agentVote = canAct(state, "vote", agentOf("bob"));
    assert.equal(agentVote.allowed, false);
    assert.equal(agentVote.asProposal, false);
  });

  it("finalizes when a person breaks the tie and applies the outcome", () => {
    const decision = baseDecision({
      closesAt: at(3),
      tiebreaks: [
        { id: "tb-agent", at: at(4), by: agentOf("alice"), choice: "b" },
        { id: "tb-human", at: at(4.5), by: human("alice"), choice: "a" },
      ],
      applications: [
        { id: "ap-human", at: at(5), by: human("alice"), note: "Updated task" },
      ],
    });
    const state = countDecision(decision, [ballot("bob", 1, ["a"]), ballot("carol", 1, ["b"])], { now: ms(6) });
    assert.equal(state.phase, "applied");
    assert.equal(state.outcome, "a");
    assert.equal(state.decidedBy, "tiebreak");
    assert.deepEqual(state.decidedByActor, human("alice"));
    assert.equal(state.applied?.id, "ap-human");
    assert.deepEqual(state.proposals, []);
  });
});

describe("one person alone (solo workspace)", () => {
  it("moves through open, chosen, applied, and due to be looked at again with pros and cons on options", () => {
    const soloBase: DecisionInput = {
      id: DECISION_ID,
      workspace: "solo",
      owner: "me",
      status: "open",
      title: "Which database?",
      options: [
        { id: "sqlite", label: "SQLite", pros: ["Single file", "Fast"], cons: ["Local only"] },
        { id: "jsonl", label: "JSONL", pros: ["Append-only", "Sync-friendly"], cons: ["Linear scan"] },
      ],
      revisitAt: "2026-12-10",
    };

    const openState = countDecision(soloBase, [], { now: Date.parse("2026-12-01T08:00:00.000Z") });
    assert.equal(openState.phase, "open");
    assert.equal(openState.allowed.vote.allowed, false);
    assert.equal(openState.allowed.conclude.allowed, true);
    assert.deepEqual(openState.wording.options[0]?.pros, ["Single file", "Fast"]);
    assert.equal(openState.revisit.status, "scheduled");
    assert.equal(openState.nextChangeAt, Date.parse("2026-12-10T00:00:00.000Z"));

    const agentChosen = countDecision({
      ...soloBase,
      lifecycle: [{ id: "l1", at: at(1), by: agentOf("me"), kind: "close", outcome: "jsonl" }],
    }, [], { now: Date.parse("2026-12-02T08:00:00.000Z") });
    assert.equal(agentChosen.phase, "open");
    assert.equal(agentChosen.proposals.length, 1);
    assert.equal(agentChosen.proposals[0]?.outcome, "jsonl");

    const chosen = countDecision({
      ...soloBase,
      status: "closed",
      outcome: "jsonl",
      closedAt: at(1),
      closedBy: human("me"),
    }, [], { now: Date.parse("2026-12-02T08:00:00.000Z") });
    assert.equal(chosen.phase, "chosen");
    assert.equal(chosen.outcome, "jsonl");
    assert.equal(chosen.decidedBy, "person");
    assert.equal(chosen.allowed.apply.allowed, true);

    const applied = countDecision({
      ...soloBase,
      status: "closed",
      outcome: "jsonl",
      closedAt: at(1),
      closedBy: human("me"),
      applications: [{ id: "ap1", at: at(2), by: human("me") }],
    }, [], { now: Date.parse("2026-12-10T00:00:00.000Z") });
    assert.equal(applied.phase, "applied");
    assert.equal(applied.revisit.status, "due");
    assert.equal(applied.revisit.due, true);
    assert.equal(applied.waiting, "revisit");
    assert.equal(applied.nextChangeAt, null);

    const reviewed = countDecision({
      ...soloBase,
      status: "closed",
      outcome: "jsonl",
      closedAt: at(1),
      closedBy: human("me"),
      applications: [{ id: "ap1", at: at(2), by: human("me") }],
      revisits: [{ id: "rv1", at: "2026-12-10T09:00:00.000Z", by: human("me"), note: "Still good" }],
    }, [], { now: Date.parse("2026-12-11T00:00:00.000Z") });
    assert.equal(reviewed.revisit.status, "reviewed");
    assert.equal(reviewed.revisit.due, false);
    assert.equal(reviewed.waiting, null);
  });
});

describe("batch counting and wake delay", () => {
  it("counts multiple decisions in one call and caps wake delays at 15 minutes", () => {
    const d1 = baseDecision({ id: "d1", closesAt: at(5) });
    const d2 = baseDecision({ id: "d2", closesAt: at(10) });
    const results = countDecisions([d1, d2], [
      ballot("bob", 1, ["a"], { decisionId: "d1" }),
      ballot("carol", 2, ["b"], { decisionId: "d2" }),
    ], { now: ms(1) });
    assert.equal(results.length, 2);
    assert.equal(results[0]?.tally.counts.a, 1);
    assert.equal(results[1]?.tally.counts.b, 1);
    assert.equal(wakeDelay(results[0]!.nextChangeAt, ms(1)), 15 * 60_000);
    assert.equal(wakeDelay(results[0]!.nextChangeAt, ms(5) - 5_000), 5_000);
  });
});

describe("adversarial edge cases", () => {
  it("parses real ISO timestamps and calendar days strictly without guessing or rolling over", () => {
    for (const invalid of [
      "2027-02-29",
      "2027-02-31T10:00Z",
      "2028-04-31T23:00:00-08:00",
      "2027-10-21T10:00",
      "2027-10-21T24:00Z",
      "2027-10-21T12:00:00+12:60",
      "2027-10-21 10:00Z",
      "3/4/2027",
      "",
    ]) {
      assert.equal(Number.isNaN(parseMoment(invalid)), true, invalid);
      assert.equal(Number.isNaN(parseRevisitMoment(invalid)), true, invalid);
    }
    assert.equal(parseRevisitMoment("2028-02-29"), Date.UTC(2028, 1, 29));
    assert.equal(parseMoment("2027-01-05T10:00:00+08:00"), Date.UTC(2027, 0, 5, 2, 0, 0));
    assert.equal(parseMoment("2028-02-29T23:30-02:00"), Date.UTC(2028, 2, 1, 1, 30, 0));
    assert.equal(parseMoment("2028-02-29T23:30:12.5Z"), Date.UTC(2028, 1, 29, 23, 30, 12, 500));
    assert.equal(new Date(parseMoment("0050-03-04T05:06:07Z")).getUTCFullYear(), 50);
  });

  it("prevents duplicate choices in one ballot from double-counting and handles Object.prototype option IDs", () => {
    const decision = baseDecision({
      mode: "multiple",
      wordings: [
        baseWording({
          mode: "multiple",
          options: [
            { id: "toString", label: "First" },
            { id: "constructor", label: "Second" },
          ],
        }),
      ],
    });
    const dupCheck = validateBallot(
      decision,
      { decisionId: DECISION_ID, voter: "bob", by: human("bob"), at: at(1), wordingId: "w1", choices: ["toString", "toString"] },
      { now: ms(1) },
    );
    assert.equal(dupCheck.valid, false);
    assert.equal(dupCheck.code, "duplicate-choice");

    const state = countDecision(
      decision,
      [ballot("bob", 1, ["toString", "toString", "constructor"])],
      { now: ms(2) },
    );
    assert.equal(state.tally.counts.toString, 1);
    assert.equal(state.tally.counts.constructor, 1);
  });

  it("turns an outdated-wording ballot conflict into wording-changed and asks the voter to revote", () => {
    const w1 = baseWording();
    const w2: WordingRevision = {
      id: "w2",
      at: at(3),
      by: human("alice"),
      parents: ["w1"],
      kind: "substantive",
      title: "New question?",
      options: baseOptions,
      mode: "single",
      allowOther: false,
    };
    const state = countDecision(
      baseDecision({ wordings: [w1, w2] }),
      [
        ballot("bob", 1, ["a"], { id: "b1", parents: [], wordingId: "w1" }),
        ballot("bob", 1.5, ["b"], { id: "b2", parents: [], wordingId: "w1" }),
      ],
      { now: ms(4) },
    );
    assert.deepEqual(state.needsRevote, ["bob"]);
    assert.deepEqual(state.tally.void.map(v => [v.voter, v.reason]), [["bob", "wording-changed"]]);
  });

  it("marks concurrent differing wording edits as conflicted", () => {
    const w1 = baseWording();
    const w2a: WordingRevision = { ...w1, id: "w2a", at: at(2), parents: ["w1"], kind: "substantive", title: "Plan A?" };
    const w2b: WordingRevision = { ...w1, id: "w2b", at: at(2.5), parents: ["w1"], kind: "substantive", title: "Plan B?" };
    const state = countDecision(baseDecision({ wordings: [w1, w2a, w2b] }), [], { now: ms(3) });
    assert.equal(state.wording.conflicted, true);
    assert.equal(state.conflicted, true);
    assert.equal(state.waiting, "conflict");
  });

  it("locks tiebreak during 2-minute grace in non-extending mode and wakes at tiebreak-unlock", () => {
    const decision = baseDecision({ closesAt: at(3) });
    const tiedBallots = [ballot("bob", 1, ["a"]), ballot("carol", 1, ["b"])];
    const duringGrace = countDecision(decision, tiedBallots, { now: ms(3) + 30_000, allowExtensions: false });
    assert.equal(duringGrace.phase, "ended");
    assert.equal(duringGrace.waiting, "tiebreak");
    assert.equal(duringGrace.allowed.tiebreak.allowed, false);
    assert.equal(duringGrace.allowed.tiebreak.reason, "grace-period");
    assert.equal(duringGrace.nextChangeAt, ms(3) + VOTE_GRACE_MS);
    assert.equal(duringGrace.nextChangeReason, "tiebreak-unlock");

    const unlocked = countDecision(decision, tiedBallots, { now: ms(3) + VOTE_GRACE_MS, allowExtensions: false });
    assert.equal(unlocked.allowed.tiebreak.allowed, true);
    assert.equal(unlocked.nextChangeAt, null);
  });

  it("validates ballots against counting grace, extended windows, agents, archived, and solo decisions", () => {
    const decision = baseDecision({ closesAt: at(3), quorum: 2 });
    const duringGrace = validateBallot(
      decision,
      { decisionId: DECISION_ID, voter: "bob", by: human("bob"), at: at(3), wordingId: "w1", choices: ["a"] },
      { now: ms(3) + 10_000 },
    );
    assert.equal(duringGrace.valid, false);
    assert.equal(duringGrace.code, "counting");

    const duringExtension = validateBallot(
      decision,
      { decisionId: DECISION_ID, voter: "bob", by: human("bob"), at: at(4), wordingId: "w1", choices: ["a"] },
      { now: ms(4) },
    );
    assert.equal(duringExtension.valid, true);

    assert.equal(
      validateBallot(decision, { decisionId: DECISION_ID, voter: "bob", by: agentOf("bob"), at: at(1), wordingId: "w1", choices: ["a"] }, { now: ms(1) }).code,
      "agent",
    );
    assert.equal(
      validateBallot({ ...decision, archived: true }, { decisionId: DECISION_ID, voter: "bob", by: human("bob"), at: at(1), wordingId: "w1", choices: ["a"] }, { now: ms(1) }).code,
      "archived",
    );
    assert.equal(
      validateBallot({ ...decision, workspace: "solo" }, { decisionId: DECISION_ID, voter: "me", by: human("me"), at: at(1), wordingId: "w1", choices: ["a"] }, { now: ms(1) }).code,
      "solo",
    );
  });

  it("emits exact revisit-soon and revisit-due transitions with revisitLeadMs and ignores agent close on draft", () => {
    const solo: DecisionInput = {
      id: DECISION_ID,
      workspace: "solo",
      owner: "me",
      status: "closed",
      outcome: "a",
      closedAt: at(0),
      closedBy: human("me"),
      title: "Pick tool",
      options: baseOptions,
      revisitAt: "2026-12-10",
    };
    const lead = 3 * DAY_MS;
    const dueMs = Date.UTC(2026, 11, 10);
    const s1 = countDecision(solo, [], { now: Date.UTC(2026, 11, 5), revisitLeadMs: lead });
    assert.equal(s1.revisit.status, "scheduled");
    assert.equal(s1.nextChangeAt, dueMs - lead);
    assert.equal(s1.nextChangeReason, "revisit-soon");

    const s2 = countDecision(solo, [], { now: dueMs - lead, revisitLeadMs: lead });
    assert.equal(s2.revisit.status, "soon");
    assert.equal(s2.nextChangeAt, dueMs);
    assert.equal(s2.nextChangeReason, "revisit-due");

    const draftWithAgentClose = countDecision(
      {
        ...baseDecision({ status: "draft", workspace: "solo" }),
        lifecycle: [{ id: "l1", at: at(1), by: agentOf("alice"), kind: "close", outcome: "a" }],
      },
      [],
      { now: ms(2) },
    );
    assert.equal(draftWithAgentClose.phase, "draft");
    assert.deepEqual(draftWithAgentClose.proposals, []);
  });
});
