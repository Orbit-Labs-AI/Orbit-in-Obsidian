import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { createClock } from "../clock.mjs";
import { everyCrash } from "../crash.mjs";
import { createProgram } from "../program.mjs";

const failureOf = promise => promise.then(() => assert.fail("a crash should have been found"), error => error);
const pastedOptions = message => new Function(`return ({ ${/^replay: ".*",$/m.exec(message)[0]} });`)();

const saveInPlace = ({ fs, disk }, text) => fs.promises.writeFile(disk.at("state.json"), text);
const saveByRename = async ({ fs, disk }, text) => {
  await fs.promises.writeFile(disk.at("state.json.tmp"), text);
  await fs.promises.rename(disk.at("state.json.tmp"), disk.at("state.json"));
};
const files = { "state.json": "{\"version\":1}" };
const next = "{\"version\":2}";
const oldOrNew = async ({ disk }) => assert.ok([files["state.json"], next].includes(disk.text("state.json")), `the state is ${JSON.stringify(disk.text("state.json"))}`);

describe("ending the program at every write", () => {
  it("finds a file that is written in place and is half there after a crash", async () => {
    const error = await failureOf(everyCrash({ files, run: program => saveInPlace(program, next), check: oldOrNew }));
    assert.match(error.message, /ends inside "writeFile state\.json" \(write 1 of 1\)/);
    assert.match(error.message, /the state is/);
  });

  it("prints a replay that, pasted back as an option, fails with the same error", async () => {
    const scenario = { files, run: program => saveInPlace(program, next), check: oldOrNew };
    const error = await failureOf(everyCrash(scenario));
    const options = pastedOptions(error.message);
    assert.deepEqual(options, { replay: "inside writeFile state.json" });
    const again = await failureOf(everyCrash({ ...scenario, ...options }));
    assert.equal(again.cause.message, error.cause.message);
    assert.deepEqual(pastedOptions(again.message), options);
  });

  it("accepts a file that is written beside and renamed, at every point", async () => {
    const seen = [];
    const result = await everyCrash({ files, run: program => saveByRename(program, next), check: async (program, crash) => { seen.push(`${crash.stage} ${crash.operation}`); await oldOrNew(program); } });
    assert.deepEqual(result, { points: 4, writes: 2 });
    assert.deepEqual(seen, ["null null", "before writeFile state.json.tmp", "inside writeFile state.json.tmp", "after writeFile state.json.tmp", "after rename state.json.tmp -> state.json"]);
  });

  it("finds two files that belong together and are torn apart", async () => {
    const error = await failureOf(everyCrash({
      files: { "index.json": "[]" },
      run: async ({ fs, disk }) => {
        await fs.promises.writeFile(disk.at("index.json"), "[\"a\"]");
        await fs.promises.writeFile(disk.at("a.json"), "{}");
      },
      check: ({ disk }) => { for (const name of JSON.parse(disk.text("index.json") || "[]")) assert.ok(disk.exists(`${name}.json`), `the index names ${name}, which does not exist`); },
      stages: ["after"],
    }));
    assert.match(error.message, /ends after "writeFile index\.json" \(write 1 of 2\)[\s\S]*the index names a, which does not exist/);
  });

  it("fails a replay whose write the run no longer does, instead of testing nothing", async () => {
    const run = program => saveByRename(program, next);
    await assert.rejects(everyCrash({ files, run, check: oldOrNew, replay: "inside writeFile state.json" }), /no longer does "writeFile state\.json"[\s\S]*rename state\.json\.tmp -> state\.json/);
    await assert.rejects(everyCrash({ files, run, check: oldOrNew, replay: "inside rename state.json.tmp -> state.json" }), /happens in one step/);
    await assert.rejects(everyCrash({ files, run, check: oldOrNew, replay: "sometime" }), /names a stage and a write/);
  });

  it("checks a plain restart first, so a check that is wrong by itself is not blamed on a crash", async () => {
    const error = await failureOf(everyCrash({ files, run: program => saveByRename(program, next), check: () => assert.fail("wrong check") }));
    assert.match(error.message, /^Without a crash, after a plain restart,: wrong check/);
    assert.equal(error.replay, null);
  });

  it("refuses a run that writes nothing", async () => {
    await assert.rejects(everyCrash({ files, run: () => {}, check: () => {} }), /wrote nothing/);
  });

  it("reports an error of the run itself as it is", async () => {
    await assert.rejects(everyCrash({ files, run: () => { throw new Error("the run is broken"); }, check: () => {} }), /^Error: the run is broken$/);
  });
});

describe("a program that ends and starts again", () => {
  it("loses its modules, its registries on globalThis and its timers, and keeps the disk", async () => {
    const clock = createClock();
    const program = createProgram({ clock, files: { "a.md": "a" } });
    const layout = program.source("orbit-core/collab/store-layout.js");
    program.globalThis.orbitTestValue = 1;
    let fired = 0;
    program.time.setTimeout(() => { fired += 1; }, 1000);
    clock.setTimeout(() => { fired += 10; }, 1000);
    await program.fs.promises.writeFile(program.disk.at("b.md"), "b");
    program.restart();
    assert.notEqual(program.source("orbit-core/collab/store-layout.js"), layout);
    assert.equal(program.globalThis.orbitTestValue, undefined);
    await clock.advance(1000);
    assert.equal(fired, 10, "the old program's timer is gone, the test's own timer is not");
    assert.deepEqual(program.disk.tree(), { "a.md": "a", "b.md": "b" });
  });

  it("two programs over two disks share the clock and nothing else", () => {
    const clock = createClock();
    const [first, second] = [createProgram({ clock, offsetMs: 5000 }), createProgram({ clock })];
    first.globalThis.orbitTestValue = 1;
    assert.equal(second.globalThis.orbitTestValue, undefined);
    assert.equal(first.globalThis.Date.now() - second.globalThis.Date.now(), 5000);
  });
});
