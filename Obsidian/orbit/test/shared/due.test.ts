import assert from "node:assert/strict";
import { test } from "node:test";
import { beginningOf, nextStage, stageOf } from "../../src/shared/due.ts";

test("a day reminds from three days before, on the day and afterwards, and says when that changes by itself", { tags: ["calendar.due", "calendar.exact-moment"] }, () => {
  const seen = ["2026-12-27", "2026-12-28", "2026-12-29", "2026-12-31", "2027-01-01", "2027-01-02"].map(today => [stageOf("2026-12-31", today), nextStage("2026-12-31", today)]);
  assert.deepEqual(seen, [[null, "2026-12-28"], ["soon", "2026-12-31"], ["soon", "2026-12-31"], ["today", "2027-01-01"], ["overdue", null], ["overdue", null]]);
  assert.deepEqual([stageOf("0001-01-01", "2026-12-29"), nextStage("0001-01-01", "2026-12-29")], ["overdue", null]);
  assert.equal(new Date(beginningOf("2026-12-31")).getHours(), 0);
});
