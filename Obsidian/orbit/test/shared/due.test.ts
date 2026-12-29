import assert from "node:assert/strict";
import { test } from "node:test";
import { beginningOf, nextStage, stageOf } from "../../src/shared/due.ts";

test("a day reminds from three days before, on the day and afterwards, and says when that changes by itself", { tags: ["calendar.due", "calendar.exact-moment"] }, () => {
  const seen = ["2026-12-27", "2026-12-28", "2026-12-29", "2026-12-31", "2027-01-01", "2027-01-02"].map(today => [stageOf("2026-12-31", today), nextStage("2026-12-31", today)]);
  assert.deepEqual(seen, [[null, "2026-12-28"], ["soon", "2026-12-31"], ["soon", "2026-12-31"], ["today", "2027-01-01"], ["overdue", null], ["overdue", null]]);
  assert.deepEqual([stageOf("0001-01-01", "2026-12-29"), nextStage("0001-01-01", "2026-12-29")], ["overdue", null]);
  assert.equal(new Date(beginningOf("2026-12-31")).getHours(), 0);
});

test("a due day rolls over a month end and a leap day in the pure date layer", { tags: ["calendar.due", "calendar.exact-moment"] }, () => {
  const monthEnd = ["2026-01-28", "2026-01-29", "2026-02-01", "2026-02-02"].map(today => [stageOf("2026-02-01", today), nextStage("2026-02-01", today)]);
  assert.deepEqual(monthEnd, [[null, "2026-01-29"], ["soon", "2026-02-01"], ["today", "2026-02-02"], ["overdue", null]]);
  const leap = ["2024-02-25", "2024-02-26", "2024-02-29", "2024-03-01"].map(today => [stageOf("2024-02-29", today), nextStage("2024-02-29", today)]);
  assert.deepEqual(leap, [[null, "2024-02-26"], ["soon", "2024-02-29"], ["today", "2024-03-01"], ["overdue", null]]);
  for (const day of ["2024-02-29", "2027-01-01"]) {
    const begins = new Date(beginningOf(day));
    assert.deepEqual(
      [begins.getFullYear(), begins.getMonth() + 1, begins.getDate(), begins.getHours(), begins.getMinutes()],
      [Number(day.slice(0, 4)), Number(day.slice(5, 7)), Number(day.slice(8, 10)), 0, 0],
    );
  }
});
