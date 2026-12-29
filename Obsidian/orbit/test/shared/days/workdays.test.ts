import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
  CN_HOLIDAY_2025,
  CN_HOLIDAY_2026,
  CN_HOLIDAY_2027,
  CN_HOLIDAY_TABLES,
  CN_WORK_CALENDAR,
  addWorkingDays,
  countWorkingDays,
  createWorkCalendar,
  nextWorkingDay,
  previousWorkingDay,
  workDayStatus,
  workingDayStepper,
} from "../../../src/shared/days/index.ts";

test("CN holiday tables record 2025, 2026, and 2027 State Council notices with exact counts and metadata", () => {
  assert.deepEqual(Object.keys(CN_HOLIDAY_TABLES).map(Number), [2025, 2026, 2027]);
  assert.equal(CN_HOLIDAY_2025.notice, "国办发明电〔2024〕12号");
  assert.equal(CN_HOLIDAY_2025.publishedAt, "2024-11-12");
  assert.equal(CN_HOLIDAY_2025.holidays.length, 28);
  assert.equal(CN_HOLIDAY_2025.workdays.length, 5);

  assert.equal(CN_HOLIDAY_2026.notice, "国办发明电〔2025〕7号");
  assert.equal(CN_HOLIDAY_2026.publishedAt, "2025-11-04");
  assert.equal(CN_HOLIDAY_2026.holidays.length, 33);
  assert.equal(CN_HOLIDAY_2026.workdays.length, 6);

  assert.equal(CN_HOLIDAY_2027.notice, "国办发明电〔2026〕10号");
  assert.equal(CN_HOLIDAY_2027.publishedAt, "2026-11-05");
  assert.equal(CN_HOLIDAY_2027.holidays.length, 29);
  assert.equal(CN_HOLIDAY_2027.workdays.length, 5);
});

test("CN calendar honors holidays and adjusted working weekends across 2025, 2026, and 2027", () => {
  const working = (d: string) => workDayStatus(d).working;
  assert.equal(working("2025-01-01"), false);
  assert.equal(working("2025-01-26"), true);
  assert.equal(workDayStatus("2025-01-26").reason, "adjusted-workday");
  assert.equal(working("2025-01-28"), false);
  assert.equal(working("2025-02-04"), false);
  assert.equal(working("2025-02-08"), true);
  assert.equal(working("2025-10-08"), false);
  assert.equal(working("2025-10-11"), true);

  assert.equal(working("2026-01-01"), false);
  assert.equal(working("2026-01-04"), true);
  assert.equal(working("2026-02-14"), true);
  assert.equal(working("2026-02-15"), false);
  assert.equal(working("2026-02-23"), false);
  assert.equal(working("2026-02-28"), true);
  assert.equal(working("2026-05-09"), true);
  assert.equal(working("2026-09-20"), true);
  assert.equal(working("2026-10-10"), true);

  assert.equal(working("2027-01-31"), true);
  assert.equal(working("2027-02-05"), false);
  assert.equal(working("2027-02-13"), false);
  assert.equal(working("2027-02-14"), true);
  assert.equal(working("2027-06-09"), false);
  assert.equal(working("2027-09-15"), false);
  assert.equal(working("2027-09-26"), true);
  assert.equal(working("2027-10-09"), true);
});

test("Unpublished years are never guessed silently and are reported in missingYears", () => {
  const status2028 = workDayStatus("2028-05-01", CN_WORK_CALENDAR);
  assert.equal(status2028.working, true);
  assert.equal(status2028.reason, "weekday");
  assert.equal(status2028.holidayTableMissing, true);
  assert.deepEqual(status2028.missingYears, [2028]);

  const span = addWorkingDays("2027-12-30", 3, CN_WORK_CALENDAR);
  assert.equal(span.day, "2028-01-04");
  assert.deepEqual(span.missingYears, [2028]);

  const count = countWorkingDays("2024-12-30", "2025-01-03", CN_WORK_CALENDAR);
  assert.equal(count.count, 4);
  assert.deepEqual(count.missingYears, [2024]);

  const next = nextWorkingDay("2027-12-31", CN_WORK_CALENDAR);
  assert.equal(next.day, "2028-01-03");
  assert.deepEqual(next.missingYears, [2028]);

  const stepper = workingDayStepper(CN_WORK_CALENDAR);
  assert.deepEqual(stepper("2027-12-30", 3), { day: "2028-01-04", missingYears: [2028] });
});

test("Late December days depend on the next year's notice until that table is published", () => {
  for (const day of ["2027-12-29", "2027-12-30", "2027-12-31"]) {
    const status = workDayStatus(day, CN_WORK_CALENDAR);
    assert.equal(status.holidayTableMissing, true, day);
    assert.deepEqual(status.missingYears, [2028], day);
  }
  const dec28 = workDayStatus("2027-12-28", CN_WORK_CALENDAR);
  assert.equal(dec28.holidayTableMissing, false);
  assert.deepEqual(dec28.missingYears, []);

  const dec31PublishedNext = workDayStatus("2026-12-31", CN_WORK_CALENDAR);
  assert.equal(dec31PublishedNext.holidayTableMissing, false);
  assert.deepEqual(dec31PublishedNext.missingYears, []);

  assert.deepEqual(countWorkingDays("2027-12-20", "2027-12-31", CN_WORK_CALENDAR).missingYears, [2028]);
  assert.deepEqual(countWorkingDays("2027-12-20", "2027-12-28", CN_WORK_CALENDAR).missingYears, []);
  assert.deepEqual(addWorkingDays("2027-12-28", 1, CN_WORK_CALENDAR), { day: "2027-12-29", missingYears: [2028] });
  assert.deepEqual(addWorkingDays("2027-12-29", -1, CN_WORK_CALENDAR), { day: "2027-12-28", missingYears: [] });
});

test("Other countries follow weekend rules only and report no missing holiday table", () => {
  const us = createWorkCalendar({ region: "US" });
  assert.equal(workDayStatus("2026-01-01", us).working, true);
  assert.equal(workDayStatus("2026-01-03", us).working, false);
  assert.equal(workDayStatus("2026-01-04", us).working, false);
  assert.equal(workDayStatus("2028-05-01", us).holidayTableMissing, false);
  assert.deepEqual(addWorkingDays("2027-12-30", 3, us).missingYears, []);

  const sa = createWorkCalendar({ region: "SA" });
  assert.equal(workDayStatus("2026-01-02", sa).working, false);
  assert.equal(workDayStatus("2026-01-03", sa).working, false);
  assert.equal(workDayStatus("2026-01-04", sa).working, true);
});

test("Workspace overrides apply on top of presets and reject contradictory rules (TS-19 B)", () => {
  const cal = createWorkCalendar({
    region: "CN",
    overrides: {
      off: ["2026-01-04", "2026-03-10"],
      work: ["2026-01-01", "2026-03-14"],
    },
  });
  assert.equal(workDayStatus("2026-01-04", cal).working, false);
  assert.equal(workDayStatus("2026-01-04", cal).reason, "workspace-off");
  assert.equal(workDayStatus("2026-03-10", cal).working, false);
  assert.equal(workDayStatus("2026-01-01", cal).working, true);
  assert.equal(workDayStatus("2026-01-01", cal).reason, "workspace-work");
  assert.equal(workDayStatus("2026-03-14", cal).working, true);

  assert.throws(
    () =>
      createWorkCalendar({
        region: "CN",
        overrides: { off: ["2026-06-01"], work: ["2026-06-01"] },
      }),
    RangeError,
  );
  assert.throws(
    () => createWorkCalendar({ region: "US", weekend: [1, 2, 3, 4, 5, 6, 7] }),
    RangeError,
  );
});

test("Adding, counting, stepping, and moving across holidays are mutually consistent", () => {
  assert.equal(nextWorkingDay("2026-02-14", CN_WORK_CALENDAR, { inclusive: true }).day, "2026-02-14");
  assert.equal(nextWorkingDay("2026-02-14", CN_WORK_CALENDAR).day, "2026-02-24");
  assert.equal(previousWorkingDay("2026-02-23", CN_WORK_CALENDAR).day, "2026-02-14");

  const fwd = addWorkingDays("2026-02-13", 3, CN_WORK_CALENDAR);
  assert.equal(fwd.day, "2026-02-25");
  assert.deepEqual(fwd.missingYears, []);

  const back = addWorkingDays("2026-02-25", -3, CN_WORK_CALENDAR);
  assert.equal(back.day, "2026-02-13");

  assert.equal(countWorkingDays("2026-02-13", "2026-02-25", CN_WORK_CALENDAR).count, 4);
  assert.equal(countWorkingDays("2026-02-13", "2026-02-25", CN_WORK_CALENDAR, { inclusive: false }).count, 3);
  assert.equal(countWorkingDays("2026-02-25", "2026-02-13", CN_WORK_CALENDAR, { inclusive: false }).count, -3);
  assert.equal(countWorkingDays("2026-02-25", "2026-02-13", CN_WORK_CALENDAR).count, 0);

  const stepper = workingDayStepper(CN_WORK_CALENDAR);
  assert.deepEqual(stepper("2026-02-15", 0), { day: "2026-02-24", missingYears: [] });
  assert.deepEqual(stepper("2026-02-15", 1), { day: "2026-02-25", missingYears: [] });
  assert.deepEqual(stepper("2026-02-15", -1), { day: "2026-02-14", missingYears: [] });
  assert.deepEqual(stepper("2026-02-14", 0), { day: "2026-02-14", missingYears: [] });
});
