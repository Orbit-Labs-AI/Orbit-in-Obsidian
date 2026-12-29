import assert from "node:assert/strict";
import { test } from "node:test";
import { units } from "../../../src/contracts/metrics.ts";
import { runsOf } from "../../../src/modules/metrics/widgets/year.ts";
import { together } from "../../../src/modules/metrics/widget.ts";
import { amountOf, changeOf, lineOf, numberOf, spanOf } from "../../../src/modules/metrics/words.ts";

test("a change is told by how many while the numbers are small, by percent when they are large, and never against nothing", { tags: ["metrics.statistics"] }, () => {
  const month = { from: "2026-12-01", to: "2026-12-30" }, said = (now: number, before: number) => changeOf(now, before, month)[1].replace("in the 30 days before", "…");
  assert.deepEqual([said(7, 11), said(11, 7), said(5, 5), said(5, 0), said(0, 40)], ["4 fewer than …", "4 more than …", "as many as …", "none …", "40 fewer than …"]);
  assert.deepEqual([said(1_120, 1_000), said(720, 1_000), said(1_002, 1_000), said(4_200, 1_000)], ["12% more than …", "28% less than …", "almost as many as …", "4.2 times as many as …"]);
  assert.deepEqual(changeOf(720, 1_000, month), ["比前 30 天少 28%", "28% less than in the 30 days before"]);
  assert.deepEqual([changeOf(720, 1_000, { from: "2026-01-01", to: "2026-12-31" }), changeOf(5, 5, { from: "2026-12-30", to: "2026-12-30" })], [["比前一年少 28%", "28% less than in the year before"], ["与前一天相同", "as many as in the day before"]]);
  assert.deepEqual(lineOf([["之前没有", "none before"], ["新建 3 篇", "3 new"]]), ["之前没有，新建 3 篇", "None before, 3 new"]);
});

test("a number stands in full up to a million, with its unit in the right form", { tags: ["metrics.statistics"] }, () => {
  assert.deepEqual([numberOf(482_113)[0], numberOf(1_240_000)], ["482,113", ["124 万", "1.2M"]]);
  assert.deepEqual([amountOf(1, units.notes), amountOf(0, units.notes), amountOf(2, units.words)], [["1 篇", "1 note"], ["0 篇", "0 notes"], ["2 字", "2 words"]]);
  assert.deepEqual([spanOf(365)[1], spanOf(7)[1], spanOf(1)[1]], ["year", "7 days", "day"]);
});

test("today doesn't end a run before it is over, and yesterday's gap does", { tags: ["metrics.heatmap"] }, () => {
  const days = (text: string) => [...text].map(one => one === "x");
  assert.deepEqual(runsOf(days("xxx-xx")), { longest: 3, current: 2 });
  assert.deepEqual(runsOf(days("x-xxxx-")), { longest: 4, current: 4 });
  assert.deepEqual(runsOf(days("xxxx--")), { longest: 4, current: 0 });
  assert.deepEqual([runsOf(days("x")), runsOf([])], [{ longest: 1, current: 1 }, { longest: 0, current: 0 }]);
});

test("a sum of which one part wasn't measured isn't known", { tags: ["metrics.partial-results"] }, () => {
  assert.deepEqual([together([2, 3]), together([2, null]), together([0, 0])], [5, null, 0]);
});
