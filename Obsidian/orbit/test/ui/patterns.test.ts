import assert from "node:assert/strict";
import { test } from "node:test";
import { formatFailureDetails } from "../../src/ui/parts/failed-state/failed-state.ts";
import { isNearBottom, openingTarget } from "../../src/ui/parts/thread/thread.ts";
import {
  LOAD_DEADLINE_MS,
  LOADING_DELAY_MS,
  LOADING_SLOW_MS,
  SKELETON_MAX_ITEMS,
  clampSkeletonCount,
  progressPercent,
  stageAt,
} from "../../src/ui/parts/loading-state/phase.ts";

test("loading stage stays silent within 300 ms, shows active, slows after 3 s, and times out at deadline", () => {
  assert.equal(LOADING_DELAY_MS, 300);
  assert.equal(LOADING_SLOW_MS, 3000);
  assert.equal(LOAD_DEADLINE_MS, 15_000);
  assert.equal(stageAt(0, LOADING_DELAY_MS, LOADING_SLOW_MS, LOAD_DEADLINE_MS), "grace");
  assert.equal(stageAt(299, LOADING_DELAY_MS, LOADING_SLOW_MS, LOAD_DEADLINE_MS), "grace");
  assert.equal(stageAt(300, LOADING_DELAY_MS, LOADING_SLOW_MS, LOAD_DEADLINE_MS), "active");
  assert.equal(stageAt(2999, LOADING_DELAY_MS, LOADING_SLOW_MS, LOAD_DEADLINE_MS), "active");
  assert.equal(stageAt(3000, LOADING_DELAY_MS, LOADING_SLOW_MS, LOAD_DEADLINE_MS), "slow");
  assert.equal(stageAt(15_000, LOADING_DELAY_MS, LOADING_SLOW_MS, LOAD_DEADLINE_MS), "timed-out");
  assert.equal(stageAt(90_000, LOADING_DELAY_MS, LOADING_SLOW_MS, 0), "slow");
});

test("skeleton row count clamps cleanly between 1 and SKELETON_MAX_ITEMS", () => {
  assert.equal(clampSkeletonCount(0), 1);
  assert.equal(clampSkeletonCount(-5), 1);
  assert.equal(clampSkeletonCount(4.9), 4);
  assert.equal(clampSkeletonCount(100), SKELETON_MAX_ITEMS);
  assert.equal(clampSkeletonCount(Number.NaN), 3);
});

test("progressPercent computes determinate percentages and ignores invalid bounds", () => {
  assert.equal(progressPercent(120, 480, undefined), 25);
  assert.equal(progressPercent(500, 480, undefined), 100);
  assert.equal(progressPercent(-4, 100, undefined), 0);
  assert.equal(progressPercent(undefined, undefined, 0.42), 42);
  assert.equal(progressPercent(10, 0, undefined), null);
  assert.equal(progressPercent(undefined, undefined, undefined), null);
});

test("formatFailureDetails structures diagnostic fields without dropping raw details", () => {
  assert.equal(
    formatFailureDetails({ code: "ORBIT_NET", module: "sync", at: "2026-12-29T00:00:00Z", raw: "offline" }),
    "code: ORBIT_NET\nmodule: sync\nat: 2026-12-29T00:00:00Z\noffline",
  );
  assert.equal(formatFailureDetails({ raw: "plain" }), "plain");
});

test("thread near-bottom detection keeps streaming sticky near bottom and pauses when scrolled up", () => {
  assert.equal(isNearBottom(360, 400, 800), true);
  assert.equal(isNearBottom(200, 400, 800), false);
});

test("thread opens at firstUnread when present and at the end otherwise", () => {
  const entries = [{ id: "m0" }, { id: "m1" }, { id: "m2" }];
  assert.deepEqual(openingTarget(entries, undefined), { kind: "end" });
  assert.deepEqual(openingTarget(entries, "missing"), { kind: "end" });
  assert.deepEqual(openingTarget(entries, "m1"), { kind: "unread", index: 1, id: "m1" });
  assert.deepEqual(openingTarget(entries, "m1", "m0"), { kind: "at", index: 0, id: "m0" });
});
