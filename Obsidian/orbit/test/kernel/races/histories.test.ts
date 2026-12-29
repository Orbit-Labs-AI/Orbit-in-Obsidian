import assert from "node:assert/strict";
import test from "node:test";
import { queryObjects } from "node:v8";
import { Orbit } from "../../../src/kernel/index.ts";
import { explore, history, shorten, sweep } from "./history.ts";

for (const [fault, rule, length] of [
  ["torn publication", "lost task", 1],
  ["last text wins", "lost note", 2],
  ["other account", "wrong author", 1],
] as const) {
  test(`a planted ${fault} has a short, reproducible witness`, async () => {
    const plan = history(7);
    const found = await explore(plan, fault);
    assert.equal(found.failure, rule);
    const witness = await shorten(plan, rule, fault);
    assert.equal(witness.steps.length, length, JSON.stringify(witness));
    assert.equal((await explore(witness, fault)).failure, rule);
    assert.equal((await explore(witness)).failure, undefined);
  });
}

test("after late, partial and duplicate deliveries, every word survives with its author", async t => {
  const count = Number(process.env.ORBIT_RACE_COUNT ?? (process.env.GITHUB_EVENT_NAME === "schedule" ? 2_000 : 24));
  const start = Number(process.env.ORBIT_RACE_SEED ?? 0);
  assert.ok(Number.isSafeInteger(count) && count > 0 && Number.isSafeInteger(start));
  const live = () => queryObjects(Orbit, { format: "count" });
  const before = live();
  const boundaries = { killed: new Set<number>(), power: new Set<number>() };
  let writes = 0;
  const stats = { typed: 0, arrived: 0, cut: 0, partial: 0, duplicate: 0 };
  for (let n = 0; n < count; n++) {
    const plan = history(start + n);
    const result = await explore(plan);
    if (result.boundary) boundaries[result.boundary.cut].add(result.boundary.after);
    else writes = Math.max(writes, result.writes);
    if (result.failure) assert.fail(`${result.failure}: ${JSON.stringify(await shorten(plan, result.failure))}`);
    assert.ok(result.typed >= 6 && result.arrived >= 2, `empty seed ${plan.seed}`);
    for (const key of Object.keys(stats) as (keyof typeof stats)[]) stats[key] += result[key];
  }
  assert.ok(live() <= before, "a crashed app retained its kernel and memory disks");
  if (count >= 24) assert.ok(stats.cut && stats.partial && stats.duplicate);
  t.diagnostic(JSON.stringify({ start, count, ...stats, writes, power: boundaries.power.size, killed: boundaries.killed.size }));
  if (count >= 2_000) {
    assert.ok(writes > 0 && writes < sweep, "the sweep must include an uninterrupted publication");
    for (const [mode, seen] of Object.entries(boundaries)) {
      for (let i = 0; i < writes; i++) assert.ok(seen.has(i), `missed ${mode} at write ${i}`);
    }
  }
});
