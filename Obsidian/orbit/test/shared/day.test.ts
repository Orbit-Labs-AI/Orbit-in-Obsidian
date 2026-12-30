import { strict as assert } from "node:assert"
import { test } from "node:test"
import { addDays, addMonths, compare, daysBetween, isDay, stampText, stampWords, weekday } from "../../src/shared/day.ts"

test("timestamps in milliseconds and ISO share the local day and minute in both languages", () => {
  const at = new Date(2026, 11, 29, 9, 5, 37)
  const base = "2026-12-30"
  assert.deepEqual(stampWords(at.getTime(), base), ["12月29日 09:05", "29 Dec 09:05"])
  assert.deepEqual(stampWords(at.toISOString(), base), [stampText(at.toISOString(), "zh", base), stampText(at.toISOString(), "en", base)])
})

test("A day is a real Gregorian date written as YYYY-MM-DD, including leap centuries and years below 100", () => {
  for (const date of ["0001-01-01", "0096-02-29", "2000-02-29", "2024-02-29", "9999-12-31"]) assert.ok(isDay(date))
  for (const value of [null, 0, "0000-01-01", "2025-2-01", "2025-02-31", "1900-02-29", "2026-01-00", "2026-13-01", "2026-01-01T00:00Z"]) {
    assert.equal(isDay(value), false)
  }
})

test("Date differences are signed calendar days, independent of daylight-saving transitions", () => {
  assert.equal(daysBetween("2024-03-09", "2024-03-11"), 2)
  assert.equal(daysBetween("2024-11-04", "2024-11-02"), -2)
  assert.equal(addDays("2024-03-01", -1), "2024-02-29")
  assert.equal(addDays("0099-12-31", 1), "0100-01-01")
  assert.equal(daysBetween("2000-01-01", "2400-01-01"), 146097)
  assert.equal(compare("2026-01-01", "2025-12-31"), 1)
  assert.equal(compare("2025-01-01", "2025-01-01"), 0)
  assert.equal(compare("2024-02-29", "2025-01-01"), -1)
  assert.equal(weekday("2024-01-01"), 1)
  assert.equal(weekday("2024-01-07"), 7)
  assert.throws(() => compare("missing", "2024-01-01"), RangeError)
  assert.throws(() => addDays("9999-12-31", 1), RangeError)
  assert.throws(() => addDays("2024-01-01", 0.5), RangeError)
})

test("Calendar months keep the day when possible and clamp at the end of shorter months", () => {
  assert.equal(addMonths("2024-01-31", 1), "2024-02-29")
  assert.equal(addMonths("2024-03-31", -1), "2024-02-29")
  assert.equal(addMonths("2024-02-29", 12), "2025-02-28")
  assert.equal(addMonths("0100-01-31", -1), "0099-12-31")
  assert.throws(() => addMonths("0001-01-01", -1), RangeError)
})
