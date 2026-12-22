import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { SEED_VARIABLE, createRandom, defaultSeed, forAll, runStateMachine, seedOf, shrinkSequence } from "../random.mjs";

describe("random values from a seed", () => {
  it("gives the same values for the same seed and others for another", () => {
    const draw = seed => { const random = createRandom(seed); return [random.next(), random.int(1, 6), random.pick(["a", "b", "c"]), random.shuffle([1, 2, 3, 4, 5]), random.uuid()]; };
    assert.deepEqual(draw(7), draw(7));
    assert.notDeepEqual(draw(7), draw(8));
  });

  it("makes UUIDs of version 4 that differ within one run", () => {
    const random = createRandom(1);
    const ids = Array.from({ length: 50 }, () => random.uuid());
    assert.equal(new Set(ids).size, 50);
    for (const id of ids) assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  it("weighs its choices", () => {
    const random = createRandom(3);
    const counts = { often: 0, seldom: 0 };
    for (let index = 0; index < 1000; index += 1) counts[random.weighted([[9, "often"], [1, "seldom"]])] += 1;
    assert.ok(counts.often > 5 * counts.seldom && counts.seldom > 0, JSON.stringify(counts));
  });

  it("takes the seed of a run from the environment and ignores a value that is no number", t => {
    const before = process.env[SEED_VARIABLE];
    t.after(() => { if (before === undefined) delete process.env[SEED_VARIABLE]; else process.env[SEED_VARIABLE] = before; });
    process.env[SEED_VARIABLE] = "42";
    assert.equal(defaultSeed(1), 42);
    process.env[SEED_VARIABLE] = "nonsense";
    assert.equal(defaultSeed(1), 1);
  });

  it("turns a text into a seed that stays the same", () => {
    assert.equal(seedOf("orbit-core/test/a.test.mjs"), seedOf("orbit-core/test/a.test.mjs"));
    assert.notEqual(seedOf("a"), seedOf("b"));
  });
});

describe("properties and state machines", () => {
  it("forAll names the seed and the sample of the first trial that fails", async () => {
    const failing = forAll({ name: "small numbers", seed: 5, trials: 200, gen: random => ({ value: random.int(1, 100) }), check: ({ value }) => assert.ok(value < 90) });
    const error = await failing.then(() => null, caught => caught);
    const [, seed] = /ORBIT_SEED=(\d+)/.exec(error.message);
    const { value } = JSON.parse(/Sample: (.*)$/m.exec(error.message)[1]);
    assert.ok(value >= 90);
    assert.equal(createRandom(Number(seed)).int(1, 100), value);
  });

  it("shrinkSequence keeps only the commands a failure needs", async () => {
    const commands = Array.from({ length: 20 }, (_, index) => index);
    const smallest = await shrinkSequence(commands, async list => list.includes(3) && list.includes(17));
    assert.deepEqual(smallest, [3, 17]);
  });

  it("runStateMachine reports the shortest list of commands that breaks the invariant", async () => {
    let cleaned = 0;
    const failing = runStateMachine({
      name: "counter below five",
      seed: 9,
      steps: 40,
      setup: () => ({ count: 0 }),
      generateCommand: random => random.pick(["up", "up", "rest"]),
      execute: (env, command) => { if (command === "up") env.count += 1; },
      checkInvariant: env => assert.ok(env.count < 5, "the counter reached five"),
      cleanup: () => { cleaned += 1; },
    });
    await assert.rejects(failing, error => {
      assert.match(error.message, /the counter reached five/);
      assert.equal(error.message.match(/#\d+: "up"/g).length, 5);
      assert.doesNotMatch(error.message, /"rest"/);
      return true;
    });
    assert.ok(cleaned > 1, "every replay cleans up after itself");
  });
});
