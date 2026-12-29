import { strict as assert } from "node:assert";
import { test } from "node:test";
import { addDays, daysBetween, weekday } from "../../../src/shared/day.ts";
import {
  dayAt,
  dayToIndex,
  daysInMonth,
  formatMoment,
  indexToDay,
  isDayOverdue,
  isMoment,
  isTimeZone,
  localMoment,
  localPartsAt,
  parseMoment,
  startOfDay,
  weekdayFromIndex,
} from "../../../src/shared/days/time.ts";

test("Civil day index round-trips across leap centuries and matches shared day arithmetic", () => {
  const samples = [
    "0001-01-01",
    "0096-02-29",
    "1900-02-28",
    "1969-12-31",
    "1970-01-01",
    "2000-02-29",
    "2024-02-29",
    "2027-01-09",
    "2400-02-29",
    "9999-12-31",
  ];
  for (const d of samples) {
    const idx = dayToIndex(d);
    assert.equal(indexToDay(idx), d);
    assert.equal(idx, daysBetween("1970-01-01", d));
    assert.equal(weekdayFromIndex(idx), weekday(d));
  }
  assert.equal(daysInMonth(2024, 2), 29);
  assert.equal(daysInMonth(2025, 2), 28);
  assert.equal(daysInMonth(1900, 2), 28);
  assert.equal(daysInMonth(2000, 2), 29);
});

test("Moments require an explicit UTC offset and reject floating timestamps or bare days", () => {
  const voteEnd = parseMoment("2027-01-09T18:00:00+08:00");
  assert.equal(voteEnd, parseMoment("2027-01-09T10:00:00Z"));
  assert.equal(formatMoment(voteEnd), "2027-01-09T10:00:00Z");
  assert.equal(formatMoment(parseMoment("2027-01-09T10:00:00.05Z")), "2027-01-09T10:00:00.050Z");
  assert.equal(isMoment(voteEnd), true);
  assert.equal(isMoment(NaN), false);
  assert.equal(isMoment(1.5), false);
  assert.equal(isMoment("2027-01-09T10:00:00Z"), false);

  for (const bad of [
    "2027-01-09",
    "2027-01-09T18:00:00",
    "2027-02-29T10:00:00Z",
    "2027-01-09T24:00:00Z",
    "2027-01-09T10:60:00Z",
    "2027-01-09T10:00:00+25:00",
    "2027-01-09T10:00:00+08:60",
  ]) {
    assert.throws(() => parseMoment(bad), RangeError);
  }
});

test("A due day follows the traveler's current time zone while a moment deadline does not", () => {
  const now = parseMoment("2027-01-09T18:00:00Z");
  const due = "2027-01-09";
  assert.equal(dayAt(now, "Asia/Shanghai"), "2027-01-10");
  assert.equal(dayAt(now, "America/Los_Angeles"), "2027-01-09");
  assert.equal(isDayOverdue(due, now, "Asia/Shanghai"), true);
  assert.equal(isDayOverdue(due, now, "America/Los_Angeles"), false);

  const laOverdueAt = startOfDay(addDays(due, 1), "America/Los_Angeles");
  assert.equal(isDayOverdue(due, laOverdueAt - 1, "America/Los_Angeles"), false);
  assert.equal(isDayOverdue(due, laOverdueAt, "America/Los_Angeles"), true);

  const voteEnd = parseMoment("2027-01-09T18:00:00+08:00");
  assert.equal(now >= voteEnd, true);
  assert.equal(dayAt(voteEnd, "America/Los_Angeles"), "2027-01-09");
  assert.equal(dayAt(voteEnd, "Pacific/Kiritimati"), "2027-01-10");
});

test("Local moments resolve DST spring-forward gaps and fall-back overlaps deterministically", () => {
  const nyGap = localMoment("2026-03-08", 2, 30, "America/New_York");
  assert.equal(formatMoment(nyGap), "2026-03-08T07:00:00Z");
  assert.equal(localPartsAt(nyGap, "America/New_York").hour, 3);
  assert.equal(localPartsAt(nyGap - 1, "America/New_York").hour, 1);

  const nyOverlap = localMoment("2026-11-01", 1, 30, "America/New_York");
  assert.equal(formatMoment(nyOverlap), "2026-11-01T05:30:00Z");
  assert.equal(localPartsAt(nyOverlap, "America/New_York").hour, 1);
  assert.equal(localPartsAt(nyOverlap, "America/New_York").minute, 30);

  const havanaStart = startOfDay("2026-03-08", "America/Havana");
  assert.equal(dayAt(havanaStart - 1, "America/Havana"), "2026-03-07");
  assert.equal(dayAt(havanaStart, "America/Havana"), "2026-03-08");
  assert.equal(localPartsAt(havanaStart, "America/Havana").hour, 1);

  const havanaFallBackStart = startOfDay("2026-11-01", "America/Havana");
  assert.equal(dayAt(havanaFallBackStart - 1, "America/Havana"), "2026-10-31");
  assert.equal(dayAt(havanaFallBackStart, "America/Havana"), "2026-11-01");

  const kathmandu = localMoment("2026-06-15", 9, 0, "Asia/Kathmandu");
  assert.equal(formatMoment(kathmandu), "2026-06-15T03:15:00Z");
});

test("Year-segment timezone cache matches raw Intl across extreme DST and skipped-day zones", () => {
  const zones = [
    { tz: "Africa/Casablanca", year: 2026 },
    { tz: "Australia/Lord_Howe", year: 2026 },
    { tz: "America/Asuncion", year: 2024 },
    { tz: "America/Havana", year: 2026 },
  ];
  for (const { tz, year } of zones) {
    const fmt = new Intl.DateTimeFormat("en-CA", {
      timeZone: tz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
    const start = parseMoment(year + "-01-01T00:00:00Z");
    const end = parseMoment(year + "-12-31T23:00:00Z");
    for (let t = start; t <= end; t += 6 * 3_600_000) {
      const p = localPartsAt(t, tz);
      const parts = Object.fromEntries(fmt.formatToParts(new Date(t)).map((x) => [x.type, x.value]));
      const expectedHour = parts.hour === "24" ? 0 : Number(parts.hour);
      assert.equal(p.date, parts.year + "-" + parts.month + "-" + parts.day, tz + " at " + t);
      assert.equal(p.hour, expectedHour, tz + " hour at " + t);
      assert.equal(p.minute, Number(parts.minute), tz + " minute at " + t);
    }
  }

  const samoaSkipped = localMoment("2011-12-30", 12, 0, "Pacific/Apia");
  assert.equal(dayAt(samoaSkipped, "Pacific/Apia"), "2011-12-31");
  assert.equal(dayAt(samoaSkipped - 1, "Pacific/Apia"), "2011-12-29");
});

test("Time zone validation rejects unknown IANA zones", () => {
  assert.equal(isTimeZone("Asia/Shanghai"), true);
  assert.equal(isTimeZone("UTC"), true);
  assert.equal(isTimeZone("Mars/Olympus"), false);
  assert.equal(isTimeZone(""), false);
  assert.throws(() => dayAt(0, "Mars/Olympus"), RangeError);
});
