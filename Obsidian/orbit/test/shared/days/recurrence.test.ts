import { strict as assert } from "node:assert";
import { test } from "node:test";
import { addDays, daysBetween, weekday } from "../../../src/shared/day.ts";
import type { Day, Weekday } from "../../../src/shared/day.ts";
import {
  CN_WORK_CALENDAR,
  advanceRecurrence,
  createWorkCalendar,
  describeRecurrence,
  expandRecurrence,
  nextOccurrence,
  nextWorkingDay,
  previousWorkingDay,
  workDayStatus,
  type RecurrenceRule,
  type WorkCalendar,
} from "../../../src/shared/days/index.ts";

function slowDayByDayOracle(
  start: Day,
  rule: RecurrenceRule,
  to: Day,
  calendar: WorkCalendar = CN_WORK_CALENDAR,
): Day[] {
  const interval = rule.interval ?? 1;
  const weekStart = rule.weekStart ?? 1;
  const adjust = rule.onNonWorking ?? "none";
  const [sy, sm, sd] = start.split("-").map(Number) as [number, number, number];
  const startWd = weekday(start);
  const weekStartOffset = (startWd - weekStart + 7) % 7;
  const anchorWeekStart = addDays(start, -weekStartOffset);
  const weekdaysSet = new Set<Weekday>(rule.weekdays ?? [startWd]);

  const until = rule.end && "until" in rule.end ? rule.end.until : undefined;
  const count = rule.end && "count" in rule.end ? rule.end.count : undefined;
  const scanEnd = adjust === "previous-working-day" ? addDays(to, 20) : to;

  const out: Day[] = [];
  let emitted = 0;
  let lastEff: Day | null = null;

  for (let cur = start; cur <= scanEnd; cur = addDays(cur, 1)) {
    const [y, m, d] = cur.split("-").map(Number) as [number, number, number];
    const dim = new Date(Date.UTC(y, m, 0)).getUTCDate();
    let matches = false;

    if (rule.frequency === "daily") {
      matches = daysBetween(start, cur) % interval === 0;
    } else if (rule.frequency === "weekly") {
      const wd = weekday(cur);
      const curWeekStart = addDays(cur, -((wd - weekStart + 7) % 7));
      const weeksDiff = Math.round(daysBetween(anchorWeekStart, curWeekStart) / 7);
      matches = weeksDiff >= 0 && weeksDiff % interval === 0 && weekdaysSet.has(wd);
    } else if (rule.frequency === "monthly") {
      const monthsDiff = (y - sy) * 12 + (m - sm);
      if (monthsDiff >= 0 && monthsDiff % interval === 0) {
        if (rule.monthWeekday) {
          const wd = weekday(cur);
          if (wd === rule.monthWeekday.weekday) {
            matches =
              rule.monthWeekday.nth > 0
                ? Math.floor((d - 1) / 7) + 1 === rule.monthWeekday.nth
                : Math.floor((dim - d) / 7) + 1 === -rule.monthWeekday.nth;
          }
        } else {
          const target = rule.monthDay ?? sd;
          const wanted = target > 0 ? Math.min(target, dim) : Math.max(1, dim + 1 + target);
          matches = d === wanted;
        }
      }
    } else {
      const yearsDiff = y - sy;
      const targetMonth = rule.month ?? sm;
      if (yearsDiff >= 0 && yearsDiff % interval === 0 && m === targetMonth) {
        if (rule.monthWeekday) {
          const wd = weekday(cur);
          if (wd === rule.monthWeekday.weekday) {
            matches =
              rule.monthWeekday.nth > 0
                ? Math.floor((d - 1) / 7) + 1 === rule.monthWeekday.nth
                : Math.floor((dim - d) / 7) + 1 === -rule.monthWeekday.nth;
          }
        } else {
          const target = rule.monthDay ?? sd;
          const wanted = target > 0 ? Math.min(target, dim) : Math.max(1, dim + 1 + target);
          matches = d === wanted;
        }
      }
    }

    if (!matches) continue;
    let eff: Day | null = cur;
    if (adjust !== "none" && !workDayStatus(cur, calendar).working) {
      if (adjust === "skip") eff = null;
      else if (adjust === "next-working-day") eff = nextWorkingDay(cur, calendar).day;
      else eff = previousWorkingDay(cur, calendar).day;
    }
    if (eff === null) continue;
    if (adjust !== "none" && eff === lastEff) continue;
    if (until !== undefined && eff > until) break;
    if (eff > to) break;
    lastEff = eff;
    emitted++;
    out.push(eff);
    if (count !== undefined && emitted >= count) break;
  }
  return out;
}

test("Awkward dates: 31st clamps without drift, Feb 29 clamps on non-leap years, 5th Friday skips short months", () => {
  const m31 = expandRecurrence("2026-01-31", { frequency: "monthly" }, { to: "2028-04-30" });
  assert.deepEqual(
    m31.occurrences.slice(0, 6).map((o) => o.effective),
    ["2026-01-31", "2026-02-28", "2026-03-31", "2026-04-30", "2026-05-31", "2026-06-30"],
  );
  assert.equal(m31.occurrences.some((o) => o.effective === "2028-02-29"), true);
  assert.equal(m31.occurrences.some((o) => o.effective === "2028-03-31"), true);

  const feb29 = expandRecurrence("2024-02-29", { frequency: "yearly" }, { to: "2029-12-31" });
  assert.deepEqual(
    feb29.occurrences.map((o) => o.effective),
    ["2024-02-29", "2025-02-28", "2026-02-28", "2027-02-28", "2028-02-29", "2029-02-28"],
  );

  const lastFri = expandRecurrence(
    "2026-01-01",
    { frequency: "monthly", monthWeekday: { nth: -1, weekday: 5 } },
    { to: "2026-06-30" },
  );
  assert.deepEqual(
    lastFri.occurrences.map((o) => o.effective),
    ["2026-01-30", "2026-02-27", "2026-03-27", "2026-04-24", "2026-05-29", "2026-06-26"],
  );

  const fifthFri = expandRecurrence(
    "2026-01-01",
    { frequency: "monthly", monthWeekday: { nth: 5, weekday: 5 } },
    { to: "2026-12-31" },
  );
  assert.deepEqual(
    fifthFri.occurrences.map((o) => o.effective),
    ["2026-01-30", "2026-05-29", "2026-07-31", "2026-10-30"],
  );
});

test("Holiday policies adjust or skip non-working days and track only relevant missing holiday years", () => {
  const nextShift = expandRecurrence(
    "2026-01-01",
    { frequency: "monthly", monthDay: 1, onNonWorking: "next-working-day", end: { count: 3 } },
    { to: "2026-12-31", calendar: CN_WORK_CALENDAR },
  );
  assert.deepEqual(nextShift.occurrences, [
    { scheduled: "2026-01-01", effective: "2026-01-04", shifted: true },
    { scheduled: "2026-02-01", effective: "2026-02-02", shifted: true },
    { scheduled: "2026-03-01", effective: "2026-03-02", shifted: true },
  ]);
  assert.deepEqual(nextShift.missingYears, []);

  const prevShift = expandRecurrence(
    "2025-12-01",
    { frequency: "monthly", monthDay: 1, onNonWorking: "previous-working-day" },
    { from: "2025-12-01", to: "2025-12-31", calendar: CN_WORK_CALENDAR },
  );
  assert.deepEqual(
    prevShift.occurrences.map((o) => o.effective),
    ["2025-12-01", "2025-12-31"],
  );

  const dailySkip = expandRecurrence(
    "2026-01-01",
    { frequency: "daily", onNonWorking: "skip", end: { count: 3 } },
    { to: "2026-01-31", calendar: CN_WORK_CALENDAR },
  );
  assert.deepEqual(
    dailySkip.occurrences.map((o) => o.effective),
    ["2026-01-04", "2026-01-05", "2026-01-06"],
  );

  const dailyDedupe = expandRecurrence(
    "2026-01-01",
    { frequency: "daily", onNonWorking: "next-working-day" },
    { to: "2026-01-06", calendar: CN_WORK_CALENDAR },
  );
  assert.deepEqual(
    dailyDedupe.occurrences.map((o) => o.effective),
    ["2026-01-04", "2026-01-05", "2026-01-06"],
  );

  const oldSeriesAdvance = advanceRecurrence(
    { frequency: "daily", onNonWorking: "skip" },
    { start: "2023-06-01", scheduled: "2026-12-28", asOf: "2026-12-28", calendar: CN_WORK_CALENDAR },
  );
  assert.equal(oldSeriesAdvance.next?.effective, "2026-12-29");
  assert.deepEqual(oldSeriesAdvance.missingYears, []);

  const oldSeriesWindow = expandRecurrence(
    "2023-06-01",
    { frequency: "daily", onNonWorking: "skip" },
    { from: "2026-12-25", to: "2026-12-28", calendar: CN_WORK_CALENDAR },
  );
  assert.deepEqual(oldSeriesWindow.missingYears, []);

  const after2027 = nextOccurrence("2027-12-01", { frequency: "daily", onNonWorking: "skip" }, "2027-12-31", CN_WORK_CALENDAR);
  assert.equal(after2027.occurrence?.effective, "2028-01-03");
  assert.deepEqual(after2027.missingYears, [2028]);
});

test("Advancing when occurrences were missed handles skip-to-next, catch-up, due-today, scheduled day, and completion mode", () => {
  const weeklySkip: RecurrenceRule = { frequency: "weekly", weekdays: [4], onMissed: "skip-to-next" };
  const skipped = advanceRecurrence(weeklySkip, {
    start: "2026-01-01",
    scheduled: "2026-01-01",
    asOf: "2026-01-25",
  });
  assert.equal(skipped.skippedCount, 3);
  assert.deepEqual(
    skipped.missed.map((m) => m.effective),
    ["2026-01-08", "2026-01-15", "2026-01-22"],
  );
  assert.equal(skipped.next?.effective, "2026-01-29");
  assert.equal(skipped.ended, false);

  const catchUp = advanceRecurrence(
    { frequency: "weekly", weekdays: [4], onMissed: "catch-up" },
    { start: "2026-01-01", scheduled: "2026-01-01", asOf: "2026-01-25" },
  );
  assert.equal(catchUp.skippedCount, 0);
  assert.equal(catchUp.missed.length, 3);
  assert.equal(catchUp.next?.effective, "2026-01-08");

  const endedByCount = advanceRecurrence(
    { frequency: "weekly", weekdays: [4], end: { count: 4 }, onMissed: "skip-to-next" },
    { start: "2026-01-01", scheduled: "2026-01-01", asOf: "2026-01-25" },
  );
  assert.equal(endedByCount.skippedCount, 3);
  assert.equal(endedByCount.next, null);
  assert.equal(endedByCount.ended, true);
  assert.equal(endedByCount.reason, "ended");

  const afterCompletion = advanceRecurrence(
    { frequency: "daily", interval: 5, from: "completion", onNonWorking: "next-working-day" },
    {
      start: "2026-01-01",
      scheduled: "2026-01-01",
      asOf: "2026-01-25",
      completedOn: "2026-01-27",
      calendar: CN_WORK_CALENDAR,
    },
  );
  assert.equal(afterCompletion.missed.length, 0);
  assert.equal(afterCompletion.next?.scheduled, "2026-02-01");
  assert.equal(afterCompletion.next?.effective, "2026-02-02");

  assert.equal(nextOccurrence("2026-01-01", { frequency: "monthly", monthDay: 31 }, "2026-01-31").occurrence?.effective, "2026-02-28");
});

test("An occurrence due on asOf itself is never treated as missed, and advancing by scheduled day never repeats a shifted occurrence", () => {
  const dailyToday = advanceRecurrence(
    { frequency: "daily" },
    { start: "2027-03-01", scheduled: "2027-03-09", asOf: "2027-03-10" },
  );
  assert.equal(dailyToday.next?.effective, "2027-03-10");
  assert.equal(dailyToday.skippedCount, 0);
  assert.deepEqual(dailyToday.missed, []);

  const weeklyTodaySkip = advanceRecurrence(
    { frequency: "weekly", weekdays: [1], onMissed: "skip-to-next" },
    { start: "2027-03-01", scheduled: "2027-03-08", asOf: "2027-03-15" },
  );
  assert.equal(weeklyTodaySkip.next?.effective, "2027-03-15");
  assert.equal(weeklyTodaySkip.skippedCount, 0);
  assert.equal(weeklyTodaySkip.ended, false);

  const weeklyTodayCatchUp = advanceRecurrence(
    { frequency: "weekly", weekdays: [1], onMissed: "catch-up" },
    { start: "2027-03-01", scheduled: "2027-03-08", asOf: "2027-03-15" },
  );
  assert.equal(weeklyTodayCatchUp.next?.effective, "2027-03-15");
  assert.deepEqual(weeklyTodayCatchUp.missed, []);

  const lastOfCountToday = advanceRecurrence(
    { frequency: "weekly", weekdays: [1], end: { count: 3 } },
    { start: "2027-03-01", scheduled: "2027-03-08", asOf: "2027-03-15" },
  );
  assert.equal(lastOfCountToday.next?.effective, "2027-03-15");
  assert.equal(lastOfCountToday.ended, false);

  const untilToday = advanceRecurrence(
    { frequency: "monthly", monthDay: 31, end: { until: "2027-03-31" } },
    { start: "2027-01-31", scheduled: "2027-02-28", asOf: "2027-03-31" },
  );
  assert.equal(untilToday.next?.effective, "2027-03-31");
  assert.equal(untilToday.ended, false);

  const shifted = advanceRecurrence(
    { frequency: "monthly", monthDay: 1, onNonWorking: "next-working-day" },
    { start: "2027-05-01", scheduled: "2027-05-01", asOf: "2027-05-01", calendar: CN_WORK_CALENDAR },
  );
  assert.deepEqual(shifted.next, { scheduled: "2027-06-01", effective: "2027-06-01", shifted: false });
});

test("A completed task advances past a holiday moved onto today and visits both days of a fortnight", () => {
  const calendar = createWorkCalendar({ region: "US" });
  const after = (day: Day, rule: RecurrenceRule) => advanceRecurrence({ ...rule, from: "completion" },
    { start: day, scheduled: day, asOf: day, calendar }).next?.effective;
  assert.equal(after("2027-03-05", { frequency: "daily", onNonWorking: "previous-working-day" }), "2027-03-08");
  const fortnight = { frequency: "weekly", interval: 2, weekdays: [1, 3] } as const;
  assert.equal(after("2027-03-01", fortnight), "2027-03-03");
  assert.equal(after("2027-03-03", fortnight), "2027-03-15");
});

test("Both anchors check sparse dates, even after several rejected anniversaries", () => {
  const calendar = createWorkCalendar({ region: "US" });
  for (const from of ["calendar", "completion"] as const) {
    for (const [frequency, interval, start, expected] of [
      ["monthly", 60, "2027-03-03", "2032-03-03"],
      ["yearly", 10, "2027-03-03", "2037-03-03"],
      ["yearly", 5, "2027-01-04", "2047-01-04"],
    ] as const) {
      const rule = { frequency, interval, from, onNonWorking: "skip" } as const;
      const result = advanceRecurrence(rule, { start, scheduled: start, asOf: start, calendar });
      assert.equal(result.next?.effective, expected, JSON.stringify(rule));
    }
    const start = "2028-01-02";
    const next = advanceRecurrence({ frequency: "weekly", weekdays: [7], from, onNonWorking: "skip" }, {
      start, scheduled: start, asOf: start, calendar: createWorkCalendar({ overrides: { work: ["2033-01-02"] } }),
    });
    assert.equal(next.next?.effective, "2033-01-02");
  }
});

test("Unreachable rules and huge intervals stop cleanly with no-day-found instead of walking to year 9999 or throwing", () => {
  const sundaysSkip = advanceRecurrence(
    { frequency: "weekly", weekdays: [7], onNonWorking: "skip" },
    { start: "2027-01-03", scheduled: "2027-09-26", asOf: "2027-09-26", calendar: CN_WORK_CALENDAR },
  );
  assert.equal(sundaysSkip.next, null);
  assert.equal(sundaysSkip.ended, false);
  assert.equal(sundaysSkip.reason, "no-day-found");
  assert.deepEqual(sundaysSkip.missingYears, [2028]);

  const completionSkip = advanceRecurrence(
    { frequency: "weekly", weekdays: [7], onNonWorking: "skip", from: "completion" },
    { start: "2027-01-03", scheduled: "2027-10-09", asOf: "2027-10-10", calendar: CN_WORK_CALENDAR },
  );
  assert.equal(completionSkip.next, null);
  assert.equal(completionSkip.ended, false);
  assert.equal(completionSkip.reason, "no-day-found");
  assert.deepEqual(completionSkip.missingYears, [2028]);

  for (const rule of [
    { frequency: "yearly", interval: 9000, from: "completion" } as RecurrenceRule,
    { frequency: "daily", interval: 9_000_000_000, from: "completion" } as RecurrenceRule,
    { frequency: "daily", interval: 9_000_000_000 } as RecurrenceRule,
  ]) {
    const res = advanceRecurrence(rule, { start: "2027-01-03", scheduled: "2027-10-09", asOf: "2027-10-10" });
    assert.equal(res.next, null);
    assert.equal(res.ended, false);
    assert.equal(res.reason, "no-day-found");
  }

  const fifthFebFri = nextOccurrence("2027-01-03", { frequency: "yearly", month: 2, monthWeekday: { nth: 5, weekday: 5 } }, "2027-01-03");
  assert.equal(fifthFebFri.occurrence?.effective, "2036-02-29");
});

test("Recurrence rules format naturally in Chinese and English", () => {
  const cases: Array<{ rule: RecurrenceRule; zh: string; en: string }> = [
    {
      rule: { frequency: "daily", interval: 3 },
      zh: "每 3 天",
      en: "Every 3 days",
    },
    {
      rule: { frequency: "weekly", weekdays: [1, 3, 5] },
      zh: "每周一、三、五",
      en: "Every week on Mon, Wed, Fri",
    },
    {
      rule: { frequency: "monthly", monthWeekday: { nth: -1, weekday: 5 }, end: { until: "2027-12-31" } },
      zh: "每月最后一个周五，截至 2027-12-31",
      en: "Every month on the last Friday, until 2027-12-31",
    },
    {
      rule: { frequency: "yearly", month: 11, monthWeekday: { nth: 4, weekday: 4 }, end: { count: 5 } },
      zh: "每年 11 月第 4 个周四，共 5 次",
      en: "Every year on the 4th Thursday of Nov, 5 times",
    },
    {
      rule: { frequency: "monthly", monthDay: 31 },
      zh: "每月 31 日",
      en: "Every month on day 31",
    },
    {
      rule: { frequency: "monthly", monthDay: 30 },
      zh: "每月 30 日",
      en: "Every month on day 30",
    },
    {
      rule: { frequency: "yearly", month: 2, monthDay: 29 },
      zh: "每年 2 月 29 日",
      en: "Every year on Feb 29",
    },
  ];

  for (const c of cases) {
    assert.equal(describeRecurrence(c.rule, "zh"), c.zh);
    assert.equal(describeRecurrence(c.rule, "en"), c.en);
  }

  assert.equal(describeRecurrence({ frequency: "daily", onNonWorking: "skip" }, "zh"), "每个工作日");
  assert.equal(describeRecurrence({ frequency: "daily", onNonWorking: "skip" }, "en"), "Every working day");
  assert.equal(describeRecurrence({ frequency: "monthly" }, "zh", { start: "2027-03-15" }), "每月 15 日");
  assert.equal(describeRecurrence({ frequency: "monthly" }, "en", { start: "2027-03-15" }), "Every month on day 15");
  assert.equal(describeRecurrence({ frequency: "weekly" }, "zh", { start: "2027-03-15" }), "每周一");
  assert.equal(describeRecurrence({ frequency: "weekly" }, "en", { start: "2027-03-15" }), "Every week on Mon");
  assert.equal(describeRecurrence({ frequency: "yearly" }, "zh", { start: "2027-03-15" }), "每年 3 月 15 日");
  assert.equal(describeRecurrence({ frequency: "yearly" }, "en", { start: "2027-03-15" }), "Every year on Mar 15");
  assert.equal(
    describeRecurrence({ frequency: "monthly", monthDay: -1, from: "completion", onNonWorking: "next-working-day" }, "zh"),
    "每月最后一天，完成后计算（非工作日顺延）",
  );
  assert.equal(
    describeRecurrence({ frequency: "monthly", monthDay: -1, from: "completion", onNonWorking: "next-working-day" }, "en"),
    "Every month on the last day, after completion (next working day)",
  );
});

test("Every recurrence rule matches the independent slow day-by-day oracle over ten full years", () => {
  const us = createWorkCalendar({ region: "US" });
  const cases: Array<{ start: Day; rule: RecurrenceRule; cal?: WorkCalendar }> = [
    { start: "2025-01-01", rule: { frequency: "daily", interval: 1 } },
    { start: "2025-01-03", rule: { frequency: "daily", interval: 11 } },
    { start: "2025-01-07", rule: { frequency: "weekly", interval: 2, weekdays: [1, 3, 5] } },
    { start: "2025-01-05", rule: { frequency: "weekly", interval: 2, weekdays: [1, 7], weekStart: 7 } },
    { start: "2025-01-31", rule: { frequency: "monthly", interval: 1 } },
    { start: "2025-01-31", rule: { frequency: "monthly", interval: 3, monthDay: 31 } },
    { start: "2025-01-01", rule: { frequency: "monthly", interval: 1, monthDay: -1 } },
    { start: "2025-01-01", rule: { frequency: "monthly", interval: 1, monthWeekday: { nth: -1, weekday: 5 } } },
    { start: "2025-01-01", rule: { frequency: "monthly", interval: 2, monthWeekday: { nth: 5, weekday: 1 } } },
    { start: "2024-02-29", rule: { frequency: "yearly", interval: 1 } },
    { start: "2025-01-01", rule: { frequency: "yearly", interval: 1, month: 11, monthWeekday: { nth: 4, weekday: 4 } } },
    { start: "2025-01-01", rule: { frequency: "monthly", monthDay: 1, onNonWorking: "next-working-day" }, cal: CN_WORK_CALENDAR },
    { start: "2025-01-01", rule: { frequency: "monthly", monthDay: 1, onNonWorking: "previous-working-day" }, cal: CN_WORK_CALENDAR },
    { start: "2025-01-01", rule: { frequency: "weekly", weekdays: [1, 5], onNonWorking: "skip", end: { count: 120 } }, cal: us },
    { start: "2025-01-15", rule: { frequency: "daily", interval: 7, end: { until: "2032-06-30" } } },
  ];

  for (const c of cases) {
    const cal = c.cal ?? CN_WORK_CALENDAR;
    const fast = expandRecurrence(c.start, c.rule, { to: "2035-01-01", calendar: cal }).occurrences.map((o) => o.effective);
    const slow = slowDayByDayOracle(c.start, c.rule, "2035-01-01", cal);
    assert.deepEqual(fast, slow, JSON.stringify(c));
  }
});

test("Expanding ten years of daily recurrence produces all 3,653 calendar days without wall-time flake", () => {
  const res = expandRecurrence("2025-01-01", { frequency: "daily" }, { to: "2035-01-01" });
  assert.equal(res.occurrences.length, 3653);
  assert.equal(res.occurrences[0]?.effective, "2025-01-01");
  assert.equal(res.occurrences[res.occurrences.length - 1]?.effective, "2035-01-01");
});
