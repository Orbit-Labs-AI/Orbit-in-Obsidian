import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { assertSteps, countSteps } from "../../../kit/count-steps.ts";
import {
  DAY_MS,
  countDecision,
  type BallotEvent,
  type DecisionInput,
} from "../../../../src/modules/decision/count/index.ts";

const BASE = Date.UTC(2026, 11, 1, 8, 0, 0);
const HOUR = 3_600_000;
const iso = (ms: number) => new Date(ms).toISOString();

function buildWorkload(decisionCount: number, ballotsPerDecision: number) {
  const decisions: DecisionInput[] = [];
  const allBallots: BallotEvent[] = [];
  const grouped: BallotEvent[][] = [];
  const options = [
    { id: "a", label: "Alpha", pros: ["Fast"], cons: ["Risk"] },
    { id: "b", label: "Beta", pros: ["Safe"], cons: ["Slow"] },
    { id: "c", label: "Gamma", pros: ["Balanced"], cons: ["Complex"] },
  ] as const;

  for (let d = 0; d < decisionCount; d++) {
    const id = `dec-${d}`;
    const hasWordingEdit = d % 5 === 0;
    const closesAt = iso(BASE + ((d % 10) - 2) * DAY_MS);
    const wordings = hasWordingEdit
      ? [
          { id: "w1", at: iso(BASE - 2 * DAY_MS), by: { person: "alice" }, kind: "initial" as const, title: `Question ${d}`, options, mode: "single" as const, allowOther: true },
          { id: "w2", at: iso(BASE - DAY_MS), by: { person: "alice" }, parents: ["w1"], kind: (d % 10 === 0 ? "substantive" : "typo") as "substantive" | "typo", title: `Question ${d}?`, options, mode: "single" as const, allowOther: true },
        ]
      : [
          { id: "w1", at: iso(BASE - 2 * DAY_MS), by: { person: "alice" }, kind: "initial" as const, title: `Question ${d}`, options, mode: "single" as const, allowOther: true },
        ];

    decisions.push({
      id,
      owner: "alice",
      status: d % 7 === 0 ? "closed" : "open",
      title: `Question ${d}?`,
      options,
      mode: d % 4 === 0 ? "multiple" : "single",
      allowOther: true,
      eligible: [],
      quorum: 2,
      closesAt,
      outcome: d % 7 === 0 ? "a" : "",
      closedAt: d % 7 === 0 ? iso(BASE + HOUR) : "",
      wordings,
      openedAt: iso(BASE - 2 * DAY_MS),
    });

    const local: BallotEvent[] = [];
    {
      for (let b = 0; b < ballotsPerDecision; b++) {
        const voter = `member${b}`;
        const choice = options[b % options.length]!.id;
        const ev: BallotEvent = {
          id: `b-${d}-${b}`,
          decisionId: id,
          voter,
          at: iso(BASE - (12 - b) * HOUR),
          by: { person: voter },
          wordingId: hasWordingEdit && b % 2 === 0 ? "w2" : "w1",
          choices: [choice],
          otherText: "",
          withdrawn: false,
        };
        allBallots.push(ev);
        local.push(ev);
      }
    }
    grouped.push(local);
  }
  return { decisions, allBallots, grouped };
}

describe("scale benchmark without caches", () => {
  it("counts 1,000 decisions with 10 ballots each by looking at every ballot a few times only, without caches", t => {
    const { decisions, grouped } = buildWorkload(1000, 10);
    const opts = { now: BASE + 6 * HOUR };

    const steps = countSteps();
    let voters = 0;
    for (let i = 0; i < decisions.length; i++) voters += countDecision(decisions[i]!, grouped[i]!, opts).tally.voters;
    assertSteps(t, steps() / 10_000, 200, "counting, for each ballot");
    assert.ok(voters > 0);
  });
});
