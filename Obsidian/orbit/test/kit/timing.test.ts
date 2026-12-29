import assert from "node:assert/strict";
import { test } from "node:test";
import { assertLocalBudget, isSharedRunner } from "./timing.ts";

test("assertLocalBudget enforces exact thresholds locally and logs diagnostics on shared CI runners", () => {
  const saved = process.env.GITHUB_ACTIONS;
  try {
    delete process.env.GITHUB_ACTIONS;
    assert.equal(isSharedRunner(), false);
    const localNotes: string[] = [];
    const localTarget = { diagnostic: (message: string) => localNotes.push(message) };
    assertLocalBudget(localTarget, 19.99, 20, "document start");
    assertLocalBudget(localTarget, 50, 50, "median key", { inclusive: true });
    assert.deepEqual(localNotes, []);
    assert.throws(() => assertLocalBudget(localTarget, 20, 20, "document start"), /under 20 ms, got 20\.00 ms/);
    assert.throws(() => assertLocalBudget(localTarget, 50.01, 50, "median key", { inclusive: true }), /at most 50 ms/);

    process.env.GITHUB_ACTIONS = "true";
    assert.equal(isSharedRunner(), true);
    const sharedNotes: string[] = [];
    const sharedTarget = { diagnostic: (message: string) => sharedNotes.push(message) };
    assertLocalBudget(sharedTarget, 422.5, 20, "document start");
    assertLocalBudget(sharedTarget, 85, 50, "median key", { inclusive: true });
    assert.equal(sharedNotes.length, 2);
    assert.match(sharedNotes[0]!, /shared runner: document start took 422\.50 ms \(local budget < 20 ms\)/);
    assert.match(sharedNotes[1]!, /shared runner: median key took 85\.00 ms \(local budget <= 50 ms\)/);
  } finally {
    if (saved === undefined) delete process.env.GITHUB_ACTIONS;
    else process.env.GITHUB_ACTIONS = saved;
  }
});
