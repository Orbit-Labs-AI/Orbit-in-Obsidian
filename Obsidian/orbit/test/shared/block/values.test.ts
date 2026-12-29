import assert from "node:assert/strict";
import { test } from "node:test";
import type { ValueType } from "../../../src/contracts/component.ts";
import { column, numberIn, rowsIn, timeColumn } from "../../../src/shared/block/columns.ts";
import { period, readPeriod, saysPeriod, saysSpan, span } from "../../../src/shared/block/days.ts";
import { figures } from "../../../src/shared/block/sources.ts";
import { amount, number } from "../../../src/shared/block/values.ts";
import { dayText, dayWords, joined, numberWords } from "../../../src/shared/block/say.ts";
import { acts, COUNTS, here, kinds, table } from "./bench.ts";
import { inputLines } from "../../../src/shared/block/bind.ts";

test("every way to write a value that is taught is read back as it stands, in both languages", { tags: ["component.kinds", "component.check"] }, () => {
  const all: readonly ValueType<unknown>[] = [...kinds.map(one => one.lines), ...Object.values(acts).map(inputLines)].flatMap(lines => Object.values(lines).map(one => one.takes));
  let count = 0;
  for (const { says, read, write } of [...all, amount(), number(0, 3)]) for (const text of [says.en, says.zh]) for (const [, way = ""] of text.matchAll(/`([^`]+)`/g)) {
    const taught = way.replace("…", "todo"), got = read(taught);
    assert.ok("value" in got && !got.loose, `${taught}: ${JSON.stringify(got)}`);
    assert.equal(write(got.value), taught);
    count++;
  }
  assert.ok(count > 150, `only ${count}`);
});

test("spans of time are counted from today, and said in both languages, on paper with their days", { tags: ["component.check", "component.frozen"] }, () => {
  const today = "2026-12-29", of = (text: string) => { const value = readPeriod(text)?.value; return value ? span(value, today) : value; };
  assert.deepEqual(["this week", "next 7 days", "last month", "last 3 months", "过去两周", "overdue", "今天及之前", "until this week", "2027 年 1 月 9 日之前", "2027-01-01 到 2027-01-09", "3 天内", "none"].map(of), [
    { from: "2026-12-28", to: "2027-01-03" }, { from: "2026-12-29", to: "2027-01-04" }, { from: "2026-11-01", to: "2026-11-30" }, { from: "2026-09-30", to: "2026-12-29" }, { from: "2026-12-16", to: "2026-12-29" },
    { to: "2026-12-28" }, { to: "2026-12-29" }, { to: "2027-01-03" }, { to: "2027-01-08" }, { from: "2027-01-01", to: "2027-01-09" }, { from: "2026-12-29", to: "2026-12-31" }, null,
  ]);
  for (const no of ["", "soon", "2027-13-01", "next 0 days", "2027-01-09 to 2027-01-01", "week", "本 3 周"]) assert.equal(readPeriod(no), null, no);
  const says = (text: string) => { const { value } = period().read(text) as { value: ReturnType<typeof of> & {} }; return [saysPeriod(value, "zh"), saysPeriod(value, "en"), saysSpan(value, today, "zh", day => day)]; };
  assert.deepEqual(says("next 2 weeks"), ["未来 2 周", "next 2 weeks", "2026-12-29到2027-01-11"]);
  assert.deepEqual(says("until today"), ["今天及之前", "until today", "2026-12-29及之前"]);
});

test("a period counts the rows of the one column that says when, or is refused", { tags: ["component.check"] }, () => {
  const costs = table(["Date", "Amount"], ["2026-11", "100"], ["2026-12-05", "7"]), twice = table(["From", "To"], ["2026-11-01", "2026-12-01"]);
  assert.deepEqual([rowsIn(costs, { from: "2026-12-01", to: "2026-12-31" }), rowsIn(costs, { from: "2026-11-01", to: "2026-11-30" })], [[["2026-12-05", "7"]], [["2026-11", "100"]]]);
  assert.match((timeColumn(twice) as { says: { zh: string } }).says.zh, /有 2 列日期：From、To/);
  assert.match((timeColumn(COUNTS, "数目") as { says: { zh: string } }).says.zh, /“数目”里不是/);
  assert.deepEqual([column(COUNTS, "数量"), column(COUNTS, "数")], [1, -1]);
  assert.deepEqual(["1,400", "¥ 12.5", "约 20 只", "−3", "**7**", "三", "12-06"].map(numberIn), [1400, 12.5, 20, -3, 7, null, null]);
});

test("one number of a table is written in words or as a formula", { tags: ["component.check"] }, () => {
  const read = (text: string) => { const got = figures().read(text); return "value" in got ? got.value : got.propose; };
  assert.deepEqual(read("rows, max(数量), 数量的"), "sum of 数量的");
  assert.deepEqual(read("rows, avg(数量), 合计数量, latest 日期, task.done, 距离 2027-01-29 还有几天"), [
    { rows: true }, { verb: "average", column: "数量" }, { verb: "sum", column: "数量" }, { verb: "latest", column: "日期" }, { metric: "task.done" }, { days: "2027-01-29" },
  ]);
});

test("days and numbers are said as people say them", { tags: ["component.frozen"] }, () => {
  const zh = here(), en = here({ language: "en" });
  assert.deepEqual(["2026-12-29", "2026-12-30", "2027-01-09", "2025-01-09"].map(day => [dayWords(day, zh), dayWords(day, en)]), [["今天", "today"], ["明天", "tomorrow"], ["1 月 9 日", "Jan 9"], ["2025 年 1 月 9 日", "Jan 9, 2025"]]);
  assert.deepEqual([dayText("2026-12-27", zh, true), dayText("2026-12-28", en, true), dayText("2026-12-27", zh, false)], ["逾期 2 天", "1 day late", "12 月 27 日"]);
  assert.deepEqual([joined("截止", "1 月"), joined("截止", "今天"), numberWords(1400, "zh"), numberWords(14_000.126, "en")], ["截止 1 月", "截止今天", "1400", "14,000.13"]);
});
