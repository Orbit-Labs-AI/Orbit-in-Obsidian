import { test } from "node:test";
import assert from "node:assert/strict";
import { open } from "./adapter.ts";
import { turn } from "./disk.ts";

test("a quiet device has no pending work five minutes after a task", async () => {
  const a = await open(1);
  await a.create("first");
  await a.still();
  for (let minute = 0; minute < 5; minute++) {
    a.clock.advance(60_000);
    await turn();
    await a.still();
  }
  const timers = a.counts().timers;
  a.local.reset();
  a.clock.advance(60_000);
  await turn();
  await a.still();
  assert.deepEqual([timers, a.local.counts.write], [0, 0], "pending at five minutes, files written in minute six");
});
