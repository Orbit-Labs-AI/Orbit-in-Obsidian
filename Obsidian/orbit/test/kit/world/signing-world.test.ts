import assert from "node:assert/strict";
import { test } from "node:test";
import { TooLate } from "../timing.ts";
import { SigningWorld } from "./signing-world.ts";

test("a signature can schedule disk work after the simulated clock has gone idle", async () => {
  const world = new SigningWorld(), signed = Promise.withResolvers<void>();
  const change = world.finish(signed.promise.then(() => world.pause(20)));
  await new Promise(setImmediate);
  const idle = world.now;
  await new Promise(setImmediate);
  const waiting = world.now;
  signed.resolve();
  await change;
  assert.equal(waiting, idle);
  assert.ok(world.now >= idle + 20);
});

test("a signed change that never finishes reaches the real deadline even with no disk work", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const world = new SigningWorld();
  const change = world.finish(new Promise<never>(() => {}));
  t.mock.timers.tick(10_000);
  await assert.rejects(change, TooLate);
});
