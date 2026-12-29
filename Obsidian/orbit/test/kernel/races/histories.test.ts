import assert from "node:assert/strict";
import test from "node:test";
import { explore, history, shorten } from "./history.ts";

for (const [fault, rule] of [
  ["torn publication", "lost task"],
  ["last text wins", "lost note"],
  ["other account", "wrong author"],
] as const) {
  test(`a planted ${fault} has a short, reproducible witness`, async () => {
    const plan = history(7);
    const found = await explore(plan, fault);
    assert.equal(found.failure, rule);
    const witness = await shorten(plan, rule, fault);
    assert.ok(witness.steps.length < plan.steps.length && witness.steps.length <= 10);
    assert.equal((await explore(witness, fault)).failure, rule);
    assert.equal((await explore(witness)).failure, undefined);
  });
}

test("after late, partial and duplicate deliveries, every word survives with its author", async t => {
  const count = Number(process.env.ORBIT_RACE_COUNT ?? (process.env.GITHUB_EVENT_NAME === "schedule" ? 2_000 : 24));
  const start = Number(process.env.ORBIT_RACE_SEED ?? 0);
  assert.ok(Number.isSafeInteger(count) && count > 0 && Number.isSafeInteger(start));
  const stats = { typed: 0, arrived: 0, cut: 0, partial: 0, duplicate: 0 };
  for (let n = 0; n < count; n++) {
    const plan = history(start + n);
    const result = await explore(plan);
    if (result.failure) assert.fail(`${result.failure}: ${JSON.stringify(await shorten(plan, result.failure))}`);
    assert.ok(result.typed >= 6 && result.arrived >= 2, `empty seed ${plan.seed}`);
    for (const key of Object.keys(stats) as (keyof typeof stats)[]) stats[key] += result[key];
  }
  if (count >= 24) assert.ok(stats.cut && stats.partial && stats.duplicate);
  t.diagnostic(JSON.stringify({ start, count, ...stats }));
});
