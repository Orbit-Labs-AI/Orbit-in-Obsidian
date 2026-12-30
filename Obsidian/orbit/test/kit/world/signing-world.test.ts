import assert from "node:assert/strict";
import { test } from "node:test";
import { TooLate } from "../timing.ts";
import { SigningWorld } from "./signing-world.ts";

test("a pending startup alarm does not move the clock while a signature waits to schedule disk work", async () => {
  const world = new SigningWorld(), signed = Promise.withResolvers<void>();
  const cancel = world.later(10_000, () => assert.fail("startup expired while waiting for the signature"));
  const change = world.finish(signed.promise.then(() => world.pause(20)));
  await new Promise(setImmediate);
  const idle = world.now;
  await new Promise(setImmediate);
  const waiting = world.now;
  signed.resolve();
  await change;
  cancel();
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
