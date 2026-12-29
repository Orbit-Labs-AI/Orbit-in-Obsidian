import assert from "node:assert/strict";
import { test } from "node:test";
import { scores } from "../../../src/contracts/metrics.ts";
import { dayScoreOf, scoreOf, scoreSeries } from "../../../src/modules/metrics/score.ts";

test("dev.23 caps each day before summing and awards half the points at one quarter of the target", () => {
  const table = [{ ...scores.solo[0], weight: 30, daily: 100, full: 700 }];
  const result = scoreOf([{ "metrics.words": 500 }, { "metrics.words": 50 }], table);
  assert.deepEqual(result.parts[0], { id: "writing", amount: 550, counted: 150, week: 525, points: 30 * Math.sqrt(0.75) });
  assert.equal(dayScoreOf({ "metrics.words": 35 }, table), 50);
  assert.equal(dayScoreOf({ "metrics.words": 1000 }, table), 85);
});

test("daily scores redistribute rhythm points and rolling scores include six days before the first day shown", () => {
  const work = { "metrics.words": 1250, "metrics.active-days": 1 };
  assert.equal(dayScoreOf(work, scores.solo), 47);
  assert.equal(dayScoreOf({ "metrics.active-days": 1 }, scores.team), 0);
  const result = scoreSeries([work, {}, {}, {}, {}, {}, {}, {}, null], scores.team, 6);
  assert.deepEqual(result.days, [0, 0, null]);
  assert.deepEqual(result.rolling, [22, 0, null]);
  assert.equal(scoreOf([work, {}, {}, {}, {}, {}, {}], scores.solo).total, 27);
});
