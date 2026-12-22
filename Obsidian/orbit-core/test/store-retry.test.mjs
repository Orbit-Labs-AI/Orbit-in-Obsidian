import assert from "node:assert/strict";
import { it } from "node:test";

import { createProgram } from "../../orbit-testkit/program.mjs";

it("a busy store retries after 2, 10 and then every 60 seconds until reset, with one alarm at a time", async t => {
  const program = createProgram(), { clock } = program;
  t.after(() => program.end());
  const { storeRetry } = program.source("orbit-core/storage/store-retry.js");
  let calls = 0;
  const retry = storeRetry(() => { calls++; });
  for (const wait of [2000, 10000, 60000, 60000]) {
    const before = calls;
    assert.equal(retry.schedule(), !before);
    await clock.advance(wait - 1);
    assert.equal(retry.schedule(), false);
    assert.equal(calls, before);
    await clock.advance(1);
    assert.equal(calls, before + 1);
  }
  retry.schedule();
  retry.reset();
  clock.assertIdle();
  assert.equal(retry.schedule(), true);
  await clock.advance(2000);
  assert.equal(calls, 5);
  clock.assertIdle();
});
