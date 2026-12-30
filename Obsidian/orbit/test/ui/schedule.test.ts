import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import { createElement } from "preact";
import {
  addDays,
  buildMonthWeeks,
  buildTimelineRows,
  buildWeekDays,
  formatRangeTitle,
  formatShortDay,
  indexSchedule,
  layoutWeekSpans,
  planMove,
  resolveTimelineLeft,
  stepAnchor,
  timelineConnectors,
  weekdayOrder,
  type ScheduleGroup,
  type ScheduleItem,
} from "../../src/ui/parts/schedule/model.ts";
import { Schedule } from "../../src/ui/parts/schedule/schedule.ts";
import { mount } from "../../src/ui/mount.ts";
import { domHost } from "./dom-host.ts";

test("month and week grids respect Monday, Sunday and arbitrary weekStart across turn of year, leap year and DST", () => {
  assert.deepEqual(weekdayOrder(1), [1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(weekdayOrder(7), [7, 1, 2, 3, 4, 5, 6]);
  assert.deepEqual(weekdayOrder(3), [3, 4, 5, 6, 7, 1, 2]);

  const decMon = buildMonthWeeks("2026-12-29", 1);
  assert.equal(decMon.length, 5);
  assert.equal(decMon[0]![0], "2026-11-30");
  assert.equal(decMon.at(-1)!.at(-1), "2027-01-03");

  const decSun = buildMonthWeeks("2026-12-29", 7);
  assert.equal(decSun[0]![0], "2026-11-29");
  assert.equal(decSun.at(-1)!.at(-1), "2027-01-02");

  const leapFeb = buildMonthWeeks("2028-02-15", 1);
  const leapFlat = leapFeb.flat();
  assert.ok(leapFlat.includes("2028-02-29"));
  assert.equal(leapFlat.includes("2028-02-30"), false);

  const dstWeek = buildWeekDays("2026-03-08", 7);
  assert.deepEqual(dstWeek, [
    "2026-03-08", "2026-03-09", "2026-03-10", "2026-03-11", "2026-03-12", "2026-03-13", "2026-03-14",
  ]);
  const fallWeek = buildWeekDays("2026-11-01", 1);
  assert.equal(fallWeek[0], "2026-10-26");
  assert.equal(fallWeek[6], "2026-11-01");
  assert.equal(new Set(fallWeek).size, 7);
});

test("period stepping and bilingual range titles handle month, week and timeline across year boundaries", () => {
  assert.equal(stepAnchor("2026-12-31", "month", 1), "2027-01-31");
  assert.equal(stepAnchor("2027-01-31", "month", 1), "2027-02-28");
  assert.equal(stepAnchor("2026-12-29", "week", 1), "2027-01-05");
  assert.equal(stepAnchor("2026-12-29", "timeline", 1), "2027-01-12");
  assert.equal(stepAnchor("2000-01-01", "month", -1), "2000-01-01");
  assert.equal(stepAnchor("2100-12-31", "month", 1), "2100-12-31");

  const weekCrossYear = buildWeekDays("2026-12-31", 1);
  assert.equal(formatRangeTitle("week", weekCrossYear[0]!, weekCrossYear[6]!, "zh"), "2026年12月28日 – 2027年1月3日");
  assert.equal(formatRangeTitle("week", weekCrossYear[0]!, weekCrossYear[6]!, "en"), "28 Dec 2026 – 3 Jan 2027");
  assert.equal(formatShortDay("2027-01-01", "zh"), "1月1日");
  assert.equal(formatShortDay("2027-01-01", "en"), "1 Jan");
  assert.equal(formatRangeTitle("week", "2026-12-28", "2027-01-03", "en", "2026-12-29", true), "28 Dec – 3 Jan");
  assert.equal(formatRangeTitle("week", "2026-12-07", "2026-12-13", "en", "2026-12-29"), "7–13 Dec");
  assert.equal(formatRangeTitle("week", "2026-12-07", "2026-12-13", "zh", "2026-12-29"), "12月7日 – 13日");
  assert.equal(formatRangeTitle("month", "2026-12-01", "2026-12-31", "zh", "2025-10-18"), "2026年12月");
  assert.equal(formatRangeTitle("month", "2026-12-01", "2026-12-31", "en", "2025-10-18"), "December 2026");
});

test("indexing puts overdue open items first, separates undated items, clamps 3-month spans and detects prerequisite conflicts", () => {
  const items: readonly ScheduleItem[] = [
    { id: "done-old", title: "Finished early", due: "2026-12-20", state: "done" },
    { id: "late-2", title: "Late newer", due: "2026-12-28", state: "in-progress" },
    { id: "late-1", title: "Late oldest", due: "2026-12-25", state: "todo" },
    { id: "span-3m", title: "Three-month field study", start: "2026-11-15", due: "2027-02-20", state: "in-progress" },
    { id: "prereq", title: "Prerequisite survey", due: "2027-01-10", state: "in-progress" },
    { id: "blocked", title: "Depends on survey", start: "2027-01-05", due: "2027-01-12", dependsOn: ["prereq"], state: "todo" },
    { id: "rem", title: "Reminder call", kind: "reminder", at: "2026-12-29", time: "14:30" },
    { id: "same-day-done", title: "Done today", due: "2026-12-28", done: true, state: "done" },
    { id: "undated-1", title: "Someday idea", state: "backlog" },
    { id: "reversed", title: "Start after due", start: "2027-01-08", due: "2027-01-03", state: "todo" },
  ];

  const indexed = indexSchedule(items, "2026-12-29", "2026-12-01", "2027-01-03");
  assert.deepEqual(indexed.overdue.map(e => e.item.id), ["late-1", "late-2"]);
  assert.deepEqual(indexed.undated.map(e => e.item.id), ["undated-1"]);

  const dec28 = indexed.byDay.get("2026-12-28") ?? [];
  assert.equal(dec28[0]?.item.id, "late-2");
  assert.equal(dec28.at(-1)?.item.id, "same-day-done");

  const spanEntry = indexed.byId.get("span-3m")!;
  assert.equal(spanEntry.start, "2026-11-15");
  assert.equal(spanEntry.end, "2027-02-20");
  assert.ok(indexed.byDay.get("2026-12-01")?.some(e => e.item.id === "span-3m"));
  assert.ok(indexed.byDay.get("2027-01-03")?.some(e => e.item.id === "span-3m"));

  const blockedEntry = indexed.byId.get("blocked")!;
  assert.ok(blockedEntry.conflict);
  assert.match(blockedEntry.conflict[0], /前置/);
  assert.match(blockedEntry.conflict[1], /Prerequisite/i);

  const reversedEntry = indexed.byId.get("reversed")!;
  assert.equal(reversedEntry.start, "2027-01-03");
  assert.equal(reversedEntry.end, "2027-01-08");
  assert.ok(reversedEntry.conflict);

  const afterMidnight = indexSchedule(items, "2026-12-30", "2026-12-01", "2027-01-03");
  assert.deepEqual(afterMidnight.overdue.map(e => e.item.id), ["late-1", "late-2", "rem"]);
});

test("31 days with 40 entries each indexes quickly without losing any entry", () => {
  const items: ScheduleItem[] = [];
  for (let d = 0; d < 31; d += 1) {
    const day = addDays("2027-01-01", d);
    for (let i = 0; i < 40; i += 1) {
      items.push({ id: `d${d}-${i}`, title: `Task ${d}-${i}`, due: day, state: i % 5 === 0 ? "done" : "todo" });
    }
  }
  const t0 = performance.now();
  const indexed = indexSchedule(items, "2027-01-15", "2026-12-28", "2027-02-07");
  const elapsed = performance.now() - t0;
  assert.equal(indexed.byDay.get("2027-01-01")?.length, 40);
  assert.equal(indexed.byDay.get("2027-01-31")?.length, 40);
  assert.equal(indexed.overdue.length, 14 * 32);
  assert.ok(elapsed < 100, `indexing 1240 items took ${elapsed.toFixed(1)} ms`);
});

test("planMove preserves span length, clamps resize handles, schedules undated items and respects locks and caller verdicts", () => {
  const span: ScheduleItem = { id: "s1", title: "Span", start: "2026-12-29", due: "2027-01-02" };
  const moved = planMove(span, { kind: "move", deltaDays: 5 });
  assert.ok("change" in moved);
  assert.deepEqual(moved.change, { kind: "move", to: "2027-01-07", start: "2027-01-03", due: "2027-01-07", deltaDays: 5 });

  const resizedStart = planMove(span, { kind: "resize-start", deltaDays: 10 });
  assert.ok("change" in resizedStart);
  assert.equal(resizedStart.change.start, "2027-01-02");
  assert.equal(resizedStart.change.due, "2027-01-02");

  const resizedEnd = planMove(span, { kind: "resize-end", deltaDays: -10 });
  assert.ok("change" in resizedEnd);
  assert.equal(resizedEnd.change.start, "2026-12-29");
  assert.equal(resizedEnd.change.due, "2026-12-29");

  const undated: ScheduleItem = { id: "u1", title: "No date yet" };
  const scheduled = planMove(undated, { kind: "schedule", targetDay: "2027-01-10" });
  assert.ok("change" in scheduled);
  assert.equal(scheduled.change.due, "2027-01-10");

  const reminder: ScheduleItem = { id: "r1", title: "Ping", kind: "reminder" };
  const schedRem = planMove(reminder, { kind: "schedule", targetDay: "2027-01-10" });
  assert.ok("change" in schedRem);
  assert.equal(schedRem.change.at, "2027-01-10");

  const locked: ScheduleItem = { id: "l1", title: "Frozen", due: "2026-12-29", locked: ["没有权限修改日期", "No permission to change date"] };
  const refusedLock = planMove(locked, { kind: "move", deltaDays: 1 });
  assert.ok("refused" in refusedLock);
  assert.deepEqual(refusedLock.refused, locked.locked);

  const singleDay: ScheduleItem = { id: "d1", title: "Vote closes", day: "2027-01-04", time: "18:00" };
  const movedDay = planMove(singleDay, { kind: "move", deltaDays: 2 }, () => true);
  assert.ok("change" in movedDay);
  assert.equal(movedDay.change.to, "2027-01-06");
  const refusedCaller = planMove(span, { kind: "move", deltaDays: 1 }, () => ["休假日不可排期", "Cannot schedule on holiday"]);
  assert.ok("refused" in refusedCaller);
  assert.deepEqual(refusedCaller.refused, ["休假日不可排期", "Cannot schedule on holiday"]);

  const outOfRange = planMove({ id: "edge", title: "Edge", due: "2100-12-31" }, { kind: "move", deltaDays: 1 });
  assert.ok("refused" in outOfRange);
});

test("timeline rows nest groups and parents, fold cleanly and compute prerequisite connectors with conflicts", () => {
  const groups: readonly ScheduleGroup[] = [{ id: "g1", name: ["候鸟手册", "Guide"] }];
  const items: readonly ScheduleItem[] = [
    { id: "p1", title: "Chapter 3", group: "g1", start: "2026-12-28", due: "2027-01-10" },
    { id: "c1", title: "Draft species", group: "g1", parent: "p1", start: "2026-12-29", due: "2027-01-05" },
    { id: "c2", title: "Proofread", group: "g1", parent: "p1", start: "2027-01-03", due: "2027-01-08", dependsOn: ["c1"] },
    { id: "x1", title: "Ungrouped", due: "2027-01-04" },
  ];
  const indexed = indexSchedule(items, "2026-12-29", "2026-12-28", "2027-01-10");
  const rows = buildTimelineRows(indexed, groups, new Set());
  assert.deepEqual(rows.map(r => r.kind === "group" ? `G:${r.id}` : `I:${r.entry.item.id}@${r.depth}`), ["G:g1", "I:p1@0", "I:c1@1", "I:c2@1", "G:", "I:x1@0"]);

  const connectors = timelineConnectors(rows, "2026-12-28", 14);
  assert.equal(connectors.length, 1);
  assert.equal(connectors[0]!.fromId, "c1");
  assert.equal(connectors[0]!.toId, "c2");
  assert.equal(connectors[0]!.conflict, true);

  const folded = buildTimelineRows(indexed, groups, new Set(["item:p1"]));
  assert.deepEqual(folded.map(r => r.kind === "group" ? `G:${r.id}` : `I:${r.entry.item.id}`), ["G:g1", "I:p1", "G:", "I:x1"]);

  const cyclic = indexSchedule([
    { id: "a", title: "Alpha", parent: "b", due: "2027-01-02" },
    { id: "b", title: "Beta", parent: "a", due: "2027-01-03" },
  ], "2026-12-29", "2026-12-28", "2027-01-10");
  const cycleRows = buildTimelineRows(cyclic, undefined, new Set());
  assert.equal(cycleRows.length, 2);
});

test("ugly.json 200 tasks index cleanly without errors", () => {
  const raw = JSON.parse(readFileSync(resolve(import.meta.dirname, "gallery/ugly.json"), "utf8")) as {
    today: string;
    tasks: readonly { id: string; title: string; status: ScheduleItem["state"]; due?: string; parent?: string; project?: string; blockedBy?: readonly string[] }[];
  };
  const items: ScheduleItem[] = raw.tasks.map(t => ({
    id: t.id, title: t.title, state: t.status, due: t.due, parent: t.parent, group: t.project, dependsOn: t.blockedBy,
  }));
  const indexed = indexSchedule(items, raw.today, "2026-12-01", "2027-02-28");
  assert.equal(indexed.byId.size, raw.tasks.length);
  assert.ok(indexed.overdue.length > 0);
  assert.ok(indexed.undated.length > 0);
});

test("multi-week tasks produce one spanning bar per week even when overlapping across a month border", () => {
  const weeks = buildMonthWeeks("2026-12-29", 1);
  const flat = weeks.flat();
  const items: readonly ScheduleItem[] = [
    { id: "span-a", title: "Three-week survey across New Year", start: "2026-12-16", due: "2027-01-02", state: "in-progress" },
    { id: "span-b", title: "Overlapping two-week review", start: "2026-12-22", due: "2027-01-03", state: "todo" },
    { id: "day-1", title: "Single day task", due: "2026-12-29", state: "todo" },
  ];
  const indexed = indexSchedule(items, "2026-12-29", flat[0]!, flat.at(-1)!);
  const perWeek = weeks.map(week => layoutWeekSpans(week, indexed, 3));

  const aBars = perWeek.flatMap((w, wi) => w.bars.filter(b => b.entry.item.id === "span-a").map(b => ({ wi, ...b })));
  const bBars = perWeek.flatMap((w, wi) => w.bars.filter(b => b.entry.item.id === "span-b").map(b => ({ wi, ...b })));

  assert.equal(aBars.length, 3);
  assert.equal(new Set(aBars.map(b => b.wi)).size, 3);
  assert.deepEqual(aBars.map(b => [b.startCol, b.endCol, b.continuesBefore, b.continuesAfter]), [
    [2, 6, false, true],
    [0, 6, true, true],
    [0, 5, true, false],
  ]);

  assert.equal(bBars.length, 2);
  assert.equal(new Set(bBars.map(b => b.wi)).size, 2);
  for (const wi of [3, 4]) {
    const a = perWeek[wi]!.bars.find(b => b.entry.item.id === "span-a")!;
    const b = perWeek[wi]!.bars.find(b => b.entry.item.id === "span-b")!;
    assert.notEqual(a.lane, b.lane);
  }
  for (const w of perWeek) {
    assert.equal(w.bars.some(b => b.entry.item.id === "day-1"), false);
  }
});

test("timeline name column uses shared width sharing and clamps manual resize within room", () => {
  const wide = resolveTimelineLeft(1100, 16, null, 14);
  assert.equal(wide.minPx, 160);
  assert.ok(wide.widthPx >= 160 && wide.widthPx <= 224);
  assert.ok(wide.maxPx >= 500);

  const tight = resolveTimelineLeft(520, 16, null, 14);
  assert.ok(tight.widthPx > 160 && tight.widthPx < wide.widthPx);
  assert.ok(tight.maxPx <= 520 - 8 - 256);

  const floor = resolveTimelineLeft(400, 16, null, 14);
  assert.equal(floor.widthPx, 160);

  const dragged = resolveTimelineLeft(1100, 16, 440, 14);
  assert.equal(dragged.widthPx, 440);

  const clamped = resolveTimelineLeft(1100, 16, 9999, 14);
  assert.equal(clamped.widthPx, clamped.maxPx);
});

test("the toolbar holds one chip for the overdue entries, and a press shows them", async t => {
  const env = domHost();
  t.after(env.dispose);
  (env.host.language as { value: "zh" | "en" }).value = "zh";
  const root = env.win.document.createElement("div");
  env.win.document.body.append(root);
  const items: readonly ScheduleItem[] = [
    { id: "late-1", title: "逾期环志核对", due: "2026-12-26", state: "in-progress" },
    { id: "late-2", title: "逾期照片授权", due: "2026-12-27", state: "todo" },
    { id: "soon", title: "明天交付", due: "2026-12-30", state: "todo" },
  ];
  const settle = async () => { await new Promise(resolve => setTimeout(resolve, 0)); env.flushFrames(); };
  const draw = async (list: readonly ScheduleItem[]) => {
    root.replaceChildren();
    const mounted = mount(env.host, root, () => createElement(Schedule, { label: ["日程", "Schedule"], place: "schedule-chip", items: list, today: "2026-12-29" }));
    await settle();
    return mounted;
  };
  const chip = () => root.querySelector<HTMLElement>(".orbit-schedule-toolbar .orbit-filter-chip");
  const shown = () => [...root.querySelectorAll(".orbit-schedule-overdue [data-schedule-item]")].map(row => row.getAttribute("data-schedule-item"));

  const mounted = await draw(items);
  assert.deepEqual([chip()?.querySelector(".orbit-filter-chip-words")?.textContent, chip()?.querySelector(".orbit-filter-chip-count")?.textContent, root.querySelectorAll(".orbit-schedule-toolbar .orbit-disclosure-word").length, shown()], ["逾期", "2", 0, []]);
  chip()!.click();
  await settle();
  assert.deepEqual([chip()?.getAttribute("aria-pressed"), shown()], ["true", ["late-1", "late-2"]]);
  mounted.end();

  const again = await draw(items);
  assert.deepEqual([chip()?.getAttribute("aria-pressed"), shown()], ["true", ["late-1", "late-2"]], "what was opened stays open for the next time");
  chip()!.click();
  await settle();
  assert.deepEqual([chip()?.getAttribute("aria-pressed"), shown()], ["false", []]);
  again.end();

  const none = await draw(items.filter(item => item.id === "soon"));
  assert.equal(chip(), null, "without overdue entries there is no chip");
  none.end();
});
