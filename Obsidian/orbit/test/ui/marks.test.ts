import assert from "node:assert/strict";
import { test } from "node:test";
import { signal } from "@preact/signals";
import type { Host } from "../../src/ui/host.ts";
import { Life } from "../../src/ui/life.ts";
import { minute } from "../../src/ui/minute.ts";
import { keysOn } from "../../src/ui/parts/key-hint/key-hint.ts";
import { stampText } from "../../src/shared/day.ts";
import { ago, due, listDay, whole } from "../../src/ui/parts/time/said.ts";
import { fitting } from "../../src/ui/parts/toolbar/toolbar.ts";
import { counted } from "../../src/ui/words.ts";
import { fakeClock } from "./fakes.ts";

const now = new Date(2026, 11, 29, 14, 30).getTime(), at = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute).toISOString();

test("what has been is told the finer the nearer it is", () => {
  const said = (moment: string) => ago(moment, now).text;
  assert.deepEqual(said(at(29, 14, 30)), ["刚刚", "just now"]);
  assert.deepEqual(said(at(29, 14, 23)), ["7 分钟前", "7 min ago"]);
  assert.deepEqual(said(at(29, 9, 5)), ["09:05", "09:05"]);
  assert.deepEqual(said(at(28, 23, 59)), ["昨天 23:59", "yesterday 23:59"]);
  assert.deepEqual(said(at(24, 9)), ["12月24日", "24 Dec"]);
  assert.deepEqual(said(new Date(2025, 2, 3).toISOString()), ["2025年3月3日", "3 Mar 2025"]);
});

test("a list gives a day without a repeated due label and counts overdue days only while open", () => {
  const today = "2026-12-29";
  assert.deepEqual(listDay("2026-12-27", today), { text: ["逾期 2 天", "2 days overdue"], tone: "crit" });
  assert.deepEqual(listDay("2026-12-28", today), { text: ["逾期 1 天", "1 day overdue"], tone: "crit" });
  assert.deepEqual(listDay("2026-12-28", today, true), { text: ["昨天", "Yesterday"], tone: "ink" });
  assert.deepEqual(listDay(today, today), { text: ["今天", "Today"], tone: "ink" });
  assert.deepEqual(listDay("2026-12-30", today), { text: ["明天", "Tomorrow"], tone: "ink" });
});

test("a local timestamp uses the same day as a time mark and keeps the hour in both languages", () => {
  const instant = new Date(2024, 8, 8, 6, 5).toISOString();
  assert.deepEqual((["zh", "en"] as const).map(lang => stampText(instant, lang, "2026-12-29")), ["2024年9月8日 06:05", "8 Sep 2024 06:05"]);
  assert.equal(stampText("unknown", "en"), "unknown");
});

test("a due date tells its distance while it matters, and is overdue only from the next day on and only while open", () => {
  const said = (day: string, closed = false) => { const { text, tone } = due(day, now, closed); return [...text, tone]; };
  assert.deepEqual(said("2026-12-27"), ["12月27日，逾期 2 天", "27 Dec, 2 days overdue", "crit"]);
  assert.deepEqual(said("2026-12-28"), ["12月28日，逾期 1 天", "28 Dec, 1 day overdue", "crit"]);
  assert.deepEqual(said("2026-12-29"), ["今天 12月29日", "today 29 Dec", "near"]);
  assert.deepEqual(said("2026-12-30"), ["明天 12月30日", "tomorrow 30 Dec", "near"]);
  assert.deepEqual(said("2027-01-03"), ["1月3日，还有 5 天", "3 Jan, in 5 days", "ink"]);
  assert.deepEqual(said("2027-01-29"), ["1月29日", "29 Jan", "ink"]);
  assert.deepEqual(said("2026-12-27", true), ["12月27日", "27 Dec", "ink"]);
});

test("a due date rolls over at new year, a month end and a leap day in both languages", () => {
  const local = (y: number, m: number, d: number, h: number, minute = 0) => new Date(y, m - 1, d, h, minute).getTime();
  const said = (day: string, now: number) => { const { text, tone } = due(day, now, false); return [...text, tone]; };
  assert.deepEqual(
    [local(2026, 12, 31, 23, 59), local(2027, 1, 1, 0), local(2027, 1, 2, 0)].map(now => said("2027-01-01", now)),
    [["明天 1月1日", "tomorrow 1 Jan", "near"], ["今天 1月1日", "today 1 Jan", "near"], ["1月1日，逾期 1 天", "1 Jan, 1 day overdue", "crit"]],
  );
  assert.deepEqual(
    [local(2026, 1, 31, 23, 59), local(2026, 2, 1, 0), local(2026, 2, 2, 0)].map(now => said("2026-02-01", now)),
    [["明天 2月1日", "tomorrow 1 Feb", "near"], ["今天 2月1日", "today 1 Feb", "near"], ["2月1日，逾期 1 天", "1 Feb, 1 day overdue", "crit"]],
  );
  assert.deepEqual(
    [said("2024-02-29", local(2024, 2, 29, 0)), said("2024-02-29", local(2024, 3, 1, 0)), said("2024-03-01", local(2024, 2, 28, 23, 59))],
    [["今天 2月29日", "today 29 Feb", "near"], ["2月29日，逾期 1 天", "29 Feb, 1 day overdue", "crit"], ["3月1日，还有 2 天", "1 Mar, in 2 days", "ink"]],
  );
});

test("an impossible day stays as written instead of rolling into March or becoming overdue", () => {
  for (const at of ["2026-02-30", "2026-02-29T12:00:00+08:00"]) {
    const text = [at, at];
    assert.deepEqual(due(at, now, false), { text, tone: "ink" });
    assert.deepEqual(ago(at, now), { text, tone: "ink" });
    assert.deepEqual(whole(at), text);
  }
  assert.deepEqual(due("2024-02-29", new Date(2024, 1, 28, 23).getTime(), false).text, ["明天 2月29日", "tomorrow 29 Feb"]);
});

test("a due date keeps its distance across the night in which clocks change", () => {
  const before = process.env.TZ;
  process.env.TZ = "Europe/Berlin";
  try { assert.deepEqual(due("2026-03-30", new Date(2026, 2, 28, 23, 30).getTime(), false).text, ["3月30日，还有 2 天", "30 Mar, in 2 days"]); }
  finally { if (before === undefined) delete process.env.TZ; else process.env.TZ = before; }
});

test("all times share one tick a minute, and nobody ticks when none is shown", () => {
  const clock = fakeClock(), host = { clock } as unknown as Host, life = () => new Life({ win: signal(null as never), clock, report: error => { throw error; } });
  const one = life(), two = life(), first = minute(host, one);
  clock.pass(30_000);
  const second = minute(host, two);
  assert.equal(clock.waiting(), 1);
  clock.pass(30_000);
  assert.deepEqual([first.value, second.value, clock.waiting()], [60_000, 60_000, 1]);
  one.end();
  assert.equal(clock.waiting(), 1);
  two.end();
  assert.equal(clock.waiting(), 0);
});

test("a row keeps the place for the longest words, and folds from the end when there is none", () => {
  const icons = [32, 32, 32, 32, 32, 32], words = [60, 74, 74, 46, 102, 46];
  assert.equal(fitting(icons, words, 32, 46, 294), 6);
  assert.equal(fitting(icons, words, 32, 46, 293), 4);
  assert.equal(fitting(icons, words, 32, 46, 202), 3);
  assert.equal(fitting(icons, words, 32, 46, 100), 0);
  assert.equal(fitting([32], [96], 32, 46, 32), 1, "one action alone keeps its own sign instead of a More that holds nothing else");
  assert.equal(fitting([84, 96, 96], [0, 0, 0], 70, 0, 276), 3, "for a finger the words are part of the width");
  assert.equal(fitting([84, 96, 96], [0, 0, 0], 70, 0, 275), 2);
});

test("keys are written as the member's keyboard shows them, and numbers go with their noun", () => {
  assert.deepEqual([keysOn(true, "Mod+Shift+k"), keysOn(false, "Mod+Shift+k"), keysOn(true, "Mod+Enter")], ["⌘⇧K", "Ctrl+Shift+K", "⌘↵"]);
  assert.deepEqual([counted(1, "项任务", "task", "tasks"), counted(0, "项任务", "task", "tasks")], [["1 项任务", "1 task"], ["0 项任务", "0 tasks"]]);
});
