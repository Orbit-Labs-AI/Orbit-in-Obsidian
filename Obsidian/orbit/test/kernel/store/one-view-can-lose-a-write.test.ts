import { test } from "node:test";
import assert from "node:assert/strict";
import { open } from "./adapter.ts";

test("a rejected display filter cannot put a refused, unlogged task in the next snapshot", async () => {
  const a = await open(1);
  const view = new AbortController();
  a.watch(() => { throw new Error("bad filter"); }, () => {}, view.signal);
  const outcome = await Promise.resolve(a.create("orphan")).then(() => "accepted", () => "refused");
  view.abort();
  await a.still();
  await a.save();
  const warm = await open(2, { disk: a.disk.fork(), local: a.local.fork() });
  const cold = await open(3, { disk: a.disk.fork() });
  const expected = outcome === "accepted" ? 1 : 0;
  assert.deepEqual([a.tasks().length, warm.tasks().length, cold.tasks().length],
    [expected, expected, expected], "task counts after " + outcome + ": live, warm, fresh");
});
