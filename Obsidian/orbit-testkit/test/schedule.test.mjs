import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as realDelay } from "node:timers/promises";

import { createMemoryDisk } from "../disk.mjs";
import { explore, oneSwapCases } from "../schedule.mjs";

const failureOf = promise => promise.then(() => assert.fail("the exploration should have failed"), error => error);
const pastedOptions = message => new Function(`return ({ ${/^replay: \[[\s\S]*?^\],|^replay: \[\],/m.exec(message)[0]} });`)();

const addLine = async (disk, line) => {
  const at = disk.at("log.md");
  const text = await disk.fs.promises.readFile(at, "utf8");
  await disk.fs.promises.writeFile(at, `${text}${line}\n`);
};

const bothLinesStay = add => async ({ disk, run }) => {
  const vault = disk({ "log.md": "" });
  await Promise.all([run("A", () => add(vault, "from A")), run("B", () => add(vault, "from B"))]);
  assert.deepEqual(vault.text("log.md").split("\n").filter(Boolean).sort(), ["from A", "from B"], "a line is lost");
};

const inTurn = add => {
  const queues = new WeakMap();
  return (disk, line) => {
    const turn = (queues.get(disk) ?? Promise.resolve()).then(() => add(disk, line));
    queues.set(disk, turn.catch(() => {}));
    return turn;
  };
};

describe("exploring the orders of pending operations", () => {
  it("finds an update that another activity overwrites, although the usual order hides it", async () => {
    const scenario = bothLinesStay(addLine);
    let usual = Promise.resolve();
    await bothLinesStay(addLine)({ disk: files => createMemoryDisk(files), run: async (name, work) => { usual = usual.then(work); return usual; } });
    const error = await failureOf(explore(scenario));
    assert.match(error.message, /a line is lost/);
    assert.ok(error.cause instanceof assert.AssertionError);
  });

  it("prints a replay that, pasted back as an option, fails with the same error and the same order", async () => {
    const scenario = bothLinesStay(addLine);
    const error = await failureOf(explore(scenario));
    const options = pastedOptions(error.message);
    assert.deepEqual(options.replay, error.replay);
    const again = await failureOf(explore(scenario, options));
    assert.equal(again.cause.message, error.cause.message);
    const orderOf = message => /The order of the operations:\n([\s\S]*?)\n\n/.exec(message)[1];
    assert.equal(orderOf(again.message), orderOf(error.message));
    assert.equal(again.cause.actual.length, 1);
  });

  it("passes the same replay once the code takes turns, and says that this order can no longer happen", async () => {
    const { replay } = await failureOf(explore(bothLinesStay(addLine)));
    const repaired = bothLinesStay(inTurn(addLine));
    const result = await explore(repaired, { replay });
    assert.equal(result.followed, false);
    assert.ok(result.missed.length > 0);
    assert.equal((await explore(repaired)).complete, true);
  });

  it("walks every order within its bound exactly once", async () => {
    const seen = [];
    const result = await explore(async ({ step, run }) => {
      const order = [];
      const go = name => run(name, async () => { for (const part of [1, 2]) await step(`part ${part}`, () => order.push(`${name}${part}`)); });
      await Promise.all([go("A"), go("B")]);
      seen.push(order.join(" "));
    }, { swaps: 6 });
    assert.equal(result.complete, true);
    const orders = [...new Set(seen)].sort();
    assert.deepEqual(orders, ["A1 A2 B1 B2", "A1 B1 A2 B2", "A1 B1 B2 A2", "B1 A1 A2 B2", "B1 A1 B2 A2", "B1 B2 A1 A2"]);
  });

  it("stops at its number of runs and says that orders are left", async () => {
    const result = await explore(async ({ step, run }) => {
      const go = name => run(name, async () => { for (let part = 0; part < 6; part += 1) await step(`part ${part}`); });
      await Promise.all([go("A"), go("B"), go("C")]);
    }, { runs: 50 });
    assert.deepEqual([result.runs, result.complete], [50, false]);
  });

  it("independent cases cover the same seeded swaps even when one runs alone or first", async () => {
    const seen = [];
    const scenario = async ({ run, step }) => {
      const order = [];
      const go = name => run(name, async () => {
        for (const part of [1, 2, 3]) await step("part " + part, () => order.push(name + part));
      });
      await Promise.all([go("A"), go("B"), go("C")]);
      seen.push(order.join(" "));
    };
    const options = { runs: 8, seed: 17 };
    await explore(scenario, { ...options, swaps: 1 });
    const expected = seen.splice(0);
    const cases = oneSwapCases(scenario, options);
    assert.equal(cases.length, 8);
    for (const [, run] of cases.toReversed()) await run();
    assert.deepEqual(seen.splice(0).sort(), [...expected].sort());
    await oneSwapCases(scenario, options)[4][1]();
    assert.deepEqual(seen, [expected[0], expected[4]]);
  });

  it("an isolated swap cannot silently pass if that order no longer exists", async () => {
    const cases = oneSwapCases(({ step }) => step("only"), { runs: 3 });
    await assert.rejects(cases[2][1](), /no swap/i);
  });

  it("explores random orders from a seed, names the seed, and shrinks the failing order to the pairs that matter", async () => {
    const scenario = bothLinesStay(addLine);
    const prepared = async context => scenario({ ...context, run: (name, work) => context.run(name, async () => { if (name === "B") for (const part of [1, 2, 3]) await context.step(`prepare ${part}`); return work(); }) });
    const error = await failureOf(explore(prepared, { orders: "random", seed: 11 }));
    assert.match(error.message, /ORBIT_SEED=11/);
    assert.ok(error.replay.length <= 2, JSON.stringify(error.replay));
    const again = await failureOf(explore(prepared, pastedOptions(error.message)));
    assert.equal(again.cause.message, error.cause.message);
  });

  it("prints an empty replay when even the usual order fails", async () => {
    const scenario = async ({ step }) => { await step("only"); assert.fail("always"); };
    const error = await failureOf(explore(scenario));
    assert.deepEqual(error.replay, []);
    assert.match((await failureOf(explore(scenario, pastedOptions(error.message)))).message, /always/);
  });
});

describe("time and other work inside a scenario", () => {
  const lockWithTimeout = ({ clock, step }) => {
    let holder = null;
    return async (name, ms) => {
      if (holder) await Promise.race([holder.freed, new Promise(resolve => clock.setTimeout(resolve, ms))]);
      let free;
      holder = { name, freed: new Promise(resolve => { free = resolve; }) };
      await step("work", () => assert.equal(holder?.name, name, "two hold the lock at once"));
      free();
      holder = null;
    };
  };

  it("lets a timer overtake a slow operation, which finds a lock that is given up while its holder still works", async () => {
    const scenario = async context => {
      const withLock = lockWithTimeout(context);
      await Promise.all([context.run("A", () => withLock("A", 5000)), context.run("B", () => withLock("B", 5000))]);
    };
    const error = await failureOf(explore(scenario));
    assert.match(error.message, /two hold the lock at once/);
    assert.ok(error.replay.some(([first]) => first.startsWith("time: timeout after 5000 ms")), JSON.stringify(error.replay));
    assert.equal((await explore(scenario, { timers: false })).complete, true);
  });

  it("names a standstill and the activities that wait for ever", async () => {
    const scenario = async ({ run, step }) => {
      const held = new Map();
      const take = async lock => { while (held.has(lock)) await held.get(lock); let free; held.set(lock, new Promise(resolve => { free = resolve; })); return () => { held.delete(lock); free(); }; };
      const both = (first, second) => async () => {
        const freeFirst = await take(first);
        await step(`hold ${first}`);
        const freeSecond = await take(second);
        freeSecond();
        freeFirst();
      };
      await Promise.all([run("A", both("x", "y")), run("B", both("y", "x"))]);
    };
    const error = await failureOf(explore(scenario));
    assert.match(error.message, /stands still[\s\S]*unfinished: A, B/);
  });

  it("refuses a scenario that is not repeatable and names where two runs differ", async () => {
    let run = 0;
    const scenario = async ({ step, run: activity }) => {
      run += 1;
      const mine = run;
      await Promise.all([activity("A", () => step(`take ${mine}`)), activity("B", () => step("take"))]);
    };
    await assert.rejects(explore(scenario), /not repeatable[\s\S]*Take the time, the timers and random values/);
  });

  it("gives each run its own clock and the same random values", async () => {
    const starts = new Set();
    const values = new Set();
    await explore(async ({ clock, random, step, run }) => {
      starts.add(clock.now());
      values.add(random.next());
      await Promise.all([run("A", () => step("a")), run("B", () => step("b"))]);
    });
    assert.deepEqual([starts.size, values.size], [1, 1]);
  });

  it("applies faults to the scenario's own steps, and cleans up after every run", async () => {
    let open = 0;
    const result = await explore(async ({ faults, step, run, after }) => {
      open += 1;
      after(() => { open -= 1; });
      faults.fail("push", { code: "EIO" });
      const [first] = await Promise.allSettled([run("A", () => step("push")), run("B", () => step("rest"))]);
      assert.equal(first.reason.code, "EIO");
    });
    assert.ok(result.runs > 1);
    assert.equal(open, 0);
  });

  it("runs a real program over a controlled disk, each with its own modules", async () => {
    const registries = new Set();
    await explore(async ({ program, run }) => {
      const app = program({ files: { "a.md": "a" } });
      registries.add(app.globalThis);
      const read = () => app.fs.promises.readFile(app.disk.at("a.md"), "utf8");
      assert.deepEqual(await Promise.all([run("A", read), run("B", read)]), ["a", "a"]);
    }, { swaps: 1 });
    assert.ok(registries.size > 1);
    await realDelay(0);
  });
});
