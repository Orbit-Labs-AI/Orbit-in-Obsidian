import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const { armTimer, clearTimers } = createRequire(import.meta.url)("../runtime/timers.js");

test("a timer that is set again runs once, after the later delay, and finds its field empty", t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const owner = {}, ran = [];
  armTimer(owner, "look", 100, () => ran.push(["early", owner.look]));
  t.mock.timers.tick(60);
  armTimer(owner, "look", 100, () => ran.push(["late", owner.look]));
  t.mock.timers.tick(99);
  assert.deepEqual(ran, []);
  t.mock.timers.tick(1);
  assert.deepEqual(ran, [["late", null]]);
  armTimer(owner, "look", -5, () => ran.push(["now", owner.look]));
  armTimer(owner, "other", 10, () => ran.push(["other", owner.other]));
  clearTimers(owner, "look", "never");
  t.mock.timers.tick(10);
  assert.deepEqual([ran.slice(1), owner], [[["other", null]], { look: null, never: null, other: null }]);
});

test("a waiting timer keeps no program alive", () => {
  const owner = {};
  armTimer(owner, "look", 60000, () => {});
  assert.equal(owner.look.hasRef(), false);
  clearTimers(owner, "look");
});
