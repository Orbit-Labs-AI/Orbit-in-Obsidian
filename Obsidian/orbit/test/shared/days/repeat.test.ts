import assert from "node:assert/strict";
import { test } from "node:test";
import type { Repeat } from "../../../src/contracts/repeat.ts";
import { previewRepeat, repeatWords } from "../../../src/shared/days/repeat.ts";

test("Monday to Friday and Chinese working days have different names and different dates", () => {
  const weekdays = { from: "due", rule: { frequency: "weekly", weekdays: [1, 2, 3, 4, 5] } } as const;
  const working = { from: "due", rule: { frequency: "daily", onNonWorking: "skip" } } as const;
  const due = "2027-02-04";
  assert.deepEqual(previewRepeat(weekdays, due, due).days, ["2027-02-05", "2027-02-08", "2027-02-09"]);
  assert.deepEqual(previewRepeat(working, due, due).days, ["2027-02-14", "2027-02-15", "2027-02-16"]);
  assert.equal(repeatWords(weekdays, "en"), "Every weekday (Mon–Fri)");
  assert.equal(repeatWords(working, "en"), "Every working day");
  assert.equal(repeatWords(weekdays, "zh"), "每周一至周五");
  assert.equal(repeatWords(working, "zh"), "每个工作日");
});

test("Preview keeps the unshifted day across a holiday, clips February without drifting and stops at the last allowed date", () => {
  const preview = (due: string, rule: Repeat["rule"]) => previewRepeat({ from: "due", rule }, due, due).days;
  assert.deepEqual(preview("2027-01-31", { frequency: "monthly" }), ["2027-02-28", "2027-03-31", "2027-04-30"]);
  assert.deepEqual(preview("2028-02-29", { frequency: "yearly", end: { count: 3 } }), ["2029-02-28", "2030-02-28"]);
  assert.deepEqual(preview("2027-01-31", { frequency: "monthly", monthDay: -1, onNonWorking: "next-working-day" }), ["2027-03-01", "2027-03-31", "2027-04-30"]);
  assert.deepEqual(preview("2027-01-31", { frequency: "monthly", monthDay: -1, onNonWorking: "previous-working-day", end: { until: "2027-03-31" } }), ["2027-02-26", "2027-03-31"]);
  assert.deepEqual(preview("2027-03-01", { frequency: "weekly", interval: 2, weekdays: [1, 3] }), ["2027-03-03", "2027-03-15", "2027-03-17"]);
  assert.deepEqual(preview("2027-03-05", { frequency: "daily", onNonWorking: "previous-working-day" }), ["2027-03-08", "2027-03-09", "2027-03-10"]);
  assert.deepEqual(preview("2027-03-06", { frequency: "daily", onNonWorking: "next-working-day" }), ["2027-03-08", "2027-03-09", "2027-03-10"]);
});

test("Only rules using working days warn about unpublished years and fall back to weekdays", () => {
  const due = "2028-01-07";
  const working = previewRepeat({ from: "due", rule: { frequency: "daily", onNonWorking: "skip" } }, due, due);
  assert.deepEqual(working.days, ["2028-01-10", "2028-01-11", "2028-01-12"]);
  assert.deepEqual(working.missingYears, [2028]);
  assert.deepEqual(previewRepeat({ from: "due", rule: { frequency: "daily" } }, due, due).missingYears, []);
});
