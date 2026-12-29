import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { assertLocalBudget } from "../../../kit/timing.ts";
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
  it("counts 1,000 decisions with 10 ballots each in under 20 ms without caches", t => {
    const { decisions, grouped } = buildWorkload(1000, 10);
    const opts = { now: BASE + 6 * HOUR };

    for (let i = 0; i < decisions.length; i++) countDecision(decisions[i]!, grouped[i]!, opts);

    const directWall: number[] = [];
    const directCpu: number[] = [];
    let totalVoters = 0;

    for (let run = 0; run < 5; run++) {
      const cpuD0 = process.cpuUsage();
      const wallD0 = performance.now();
      let voters = 0;
      for (let i = 0; i < decisions.length; i++) {
        voters += countDecision(decisions[i]!, grouped[i]!, opts).tally.voters;
      }
      directWall.push(performance.now() - wallD0);
      const cpuD = process.cpuUsage(cpuD0);
      directCpu.push((cpuD.user + cpuD.system) / 1000);
      totalVoters = voters;
    }

    directWall.sort((a, b) => a - b);
    directCpu.sort((a, b) => a - b);

    assert.ok(totalVoters > 0);
    t.diagnostic(
      `1,000 decisions x 10 ballots (no cache, median of 5): direct wall=${directWall[2]!.toFixed(2)} ms / cpu=${directCpu[2]!.toFixed(2)} ms`,
    );
    assertLocalBudget(t, directCpu[2]!, 20, "1,000 decisions x 10 ballots CPU median");
  });
});
