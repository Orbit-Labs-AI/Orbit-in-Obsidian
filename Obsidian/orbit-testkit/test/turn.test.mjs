import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

import { createClock } from "../clock.mjs";
import { nextTurn } from "../turn.mjs";

const immediate = () => new Promise(resolve => setImmediate(resolve));

test("turns come in the order they were asked for, each after all promises that were ready", async () => {
  const seen = [];
  const first = nextTurn().then(() => seen.push("first turn")), second = nextTurn().then(() => seen.push("second turn"));
  let ready = Promise.resolve();
  for (let step = 0; step < 50; step += 1) ready = ready.then(() => {});
  void ready.then(() => seen.push("promises"));
  await Promise.all([first, second]);
  assert.deepEqual(seen, ["promises", "first turn", "second turn"]);
});

test("a turn takes its place behind a real immediate that waits already, and before a later one", async () => {
  const seen = [];
  const earlier = immediate().then(() => seen.push("earlier immediate")), turn = nextTurn().then(() => seen.push("turn")), later = immediate().then(() => seen.push("later immediate"));
  await Promise.all([earlier, turn, later]);
  assert.deepEqual(seen, ["earlier immediate", "turn", "later immediate"]);
});

test("thousands of turns in a row leave room for real work, and nothing keeps the process alive afterwards", async () => {
  let isDone = false;
  const work = readFile(new URL(import.meta.url)).then(() => { isDone = true; });
  for (let count = 0; !isDone; count += 1) {
    assert.ok(count < 1_000_000, "real work never finished between the turns");
    await nextTurn();
  }
  await work;
  assert.deepEqual(process.getActiveResourcesInfo().filter(name => /MessagePort|Immediate/.test(name)), []);
});

test("a step of the clock waits for real file work, so it reaches a timer that is planned only after many reads", async () => {
  const clock = createClock(), seen = [];
  const work = async () => {
    for (let count = 0; count < 20; count += 1) await readFile(new URL(import.meta.url));
    clock.setTimeout(() => seen.push("timer"), 1000);
  };
  void work();
  await clock.advance(1000);
  assert.deepEqual(seen, ["timer"]);
});
