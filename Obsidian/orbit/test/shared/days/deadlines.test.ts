import { strict as assert } from "node:assert";
import { test } from "node:test";
import { addDays } from "../../../src/shared/day.ts";
import {
  CN_WORK_CALENDAR,
  evaluateDeadlines,
  localMoment,
  parseMoment,
  startOfDay,
  type Deadline,
} from "../../../src/shared/days/index.ts";

function noticeSignature(deadlines: readonly Deadline[], now: number, timeZone: string) {
  const report = evaluateDeadlines(deadlines, { now, timeZone, calendar: CN_WORK_CALENDAR });
  return {
    keys: report.notices.map((n) => n.key + ":" + n.phase),
    nextCheckAt: report.nextCheckAt,
  };
}

test("nextCheckAt is exact: unchanged at nextCheckAt - 1, changed at nextCheckAt, null once quiescent", () => {
  const deadlines: Deadline[] = [
    { id: "task-1", kind: "day", due: "2027-01-09", warnDays: [3, 1, 0], warnAt: { hour: 9, minute: 0 } },
    {
      id: "vote-1",
      kind: "moment",
      at: parseMoment("2027-01-09T18:00:00+08:00"),
      warnBeforeMs: [86_400_000, 3_600_000],
    },
  ];
  const tz = "Asia/Shanghai";
  let cur = parseMoment("2027-01-05T00:00:00+08:00");
  const visited: string[] = [];

  for (let step = 0; step < 20; step++) {
    const before = noticeSignature(deadlines, cur, tz);
    if (before.nextCheckAt === null) break;
    assert.ok(before.nextCheckAt > cur);
    const justBefore = noticeSignature(deadlines, before.nextCheckAt - 1, tz);
    assert.deepEqual(justBefore.keys, before.keys);
    const atChange = noticeSignature(deadlines, before.nextCheckAt, tz);
    assert.notDeepEqual(atChange.keys, before.keys);
    visited.push(atChange.keys.join(","));
    cur = before.nextCheckAt;
  }

  assert.equal(visited.length, 7);
  const finalReport = evaluateDeadlines(deadlines, { now: cur, timeZone: tz });
  assert.equal(finalReport.nextCheckAt, null);
  assert.deepEqual(
    finalReport.notices.map((n) => n.key),
    ["task-1|2027-01-09|overdue", "vote-1|2027-01-09T10:00:00Z|overdue"],
  );
  const muchLater = evaluateDeadlines(deadlines, { now: cur + 365 * 86_400_000, timeZone: tz });
  assert.deepEqual(muchLater.notices, finalReport.notices);
  assert.equal(muchLater.nextCheckAt, null);
});

test("Notice keys hold the due day or moment: moving reminds again, moving back does not", () => {
  const tz = "Asia/Shanghai";
  const task = (due: string): Deadline => ({ id: "t1", kind: "day", due, warnDays: [1, 0], warnAt: { hour: 9, minute: 0 } });
  const seen = new Set<string>();

  for (const day of ["2027-03-09", "2027-03-10", "2027-03-11"]) {
    const r = evaluateDeadlines([task("2027-03-10")], { now: localMoment(day, 10, 0, tz), timeZone: tz, seen });
    assert.equal(r.unseen.length, 1);
    for (const n of r.unseen) seen.add(n.key);
  }
  assert.deepEqual([...seen], ["t1|2027-03-10|warn|1d", "t1|2027-03-10|due", "t1|2027-03-10|overdue"]);

  for (const [day, expectedKey] of [
    ["2027-03-16", "t1|2027-03-17|warn|1d"],
    ["2027-03-17", "t1|2027-03-17|due"],
    ["2027-03-18", "t1|2027-03-17|overdue"],
  ] as const) {
    const r = evaluateDeadlines([task("2027-03-17")], { now: localMoment(day, 10, 0, tz), timeZone: tz, seen });
    assert.equal(r.unseen.length, 1, day);
    assert.equal(r.unseen[0]?.key, expectedKey);
  }

  const movedBack = evaluateDeadlines([task("2027-03-10")], { now: localMoment("2027-03-18", 10, 0, tz), timeZone: tz, seen });
  assert.equal(movedBack.unseen.length, 0);

  const voteAt10 = localMoment("2027-03-10", 18, 0, tz);
  const voteAt11 = localMoment("2027-03-11", 18, 0, tz);
  const vote = (at: number): Deadline => ({ id: "v1", kind: "moment", at, warnBeforeMs: [3_600_000] });
  const voteSeen = new Set<string>();

  const v1 = evaluateDeadlines([vote(voteAt10)], { now: localMoment("2027-03-10", 17, 1, tz), timeZone: tz, seen: voteSeen });
  assert.equal(v1.unseen.length, 1);
  voteSeen.add(v1.unseen[0]!.key);

  const vExtended = evaluateDeadlines([vote(voteAt11)], { now: localMoment("2027-03-11", 17, 1, tz), timeZone: tz, seen: voteSeen });
  assert.equal(vExtended.unseen.length, 1);
  assert.notEqual(vExtended.unseen[0]!.key, v1.unseen[0]!.key);

  const vMovedBack = evaluateDeadlines([vote(voteAt10)], { now: localMoment("2027-03-10", 17, 30, tz), timeZone: tz, seen: voteSeen });
  assert.equal(vMovedBack.unseen.length, 0);
});

test("Three-day sleep produces one current notice per deadline with no flood and no gap", () => {
  const deadlines: Deadline[] = [
    { id: "task-1", kind: "day", due: "2027-01-09", warnDays: [3, 1, 0] },
    { id: "vote-1", kind: "moment", at: parseMoment("2027-01-08T18:00:00+08:00"), warnBeforeMs: [86_400_000, 3_600_000] },
  ];
  const afterSleep = evaluateDeadlines(deadlines, {
    now: parseMoment("2027-01-11T10:00:00+08:00"),
    timeZone: "Asia/Shanghai",
  });
  assert.equal(afterSleep.notices.length, 2);
  assert.deepEqual(
    afterSleep.notices.map((n) => ({ id: n.id, phase: n.phase })),
    [
      { id: "task-1", phase: "overdue" },
      { id: "vote-1", phase: "overdue" },
    ],
  );
  assert.equal(afterSleep.nextCheckAt, null);
});

test("Backward clock move and DST fall-back never duplicate seen alerts and keep nextCheckAt valid", () => {
  const deadlines: Deadline[] = [
    { id: "dst-task", kind: "day", due: "2026-11-01", warnDays: [0], warnAt: { hour: 1, minute: 30 } },
    { id: "clock-vote", kind: "moment", at: parseMoment("2026-11-01T12:00:00Z"), warnBeforeMs: [7_200_000] },
  ];
  const first130 = localMoment("2026-11-01", 1, 30, "America/New_York");
  const seen = new Set<string>();

  const r1 = evaluateDeadlines(deadlines, { now: first130, timeZone: "America/New_York", seen });
  assert.deepEqual(r1.unseen.map((n) => n.key), ["dst-task|2026-11-01|due"]);
  for (const n of r1.unseen) seen.add(n.key);

  const second130 = first130 + 3_600_000;
  const r2 = evaluateDeadlines(deadlines, { now: second130, timeZone: "America/New_York", seen });
  assert.deepEqual(r2.unseen, []);
  assert.equal(r2.nextCheckAt, parseMoment("2026-11-01T10:00:00Z"));

  const movedBack = evaluateDeadlines(deadlines, { now: first130 - 1_800_000, timeZone: "America/New_York", seen });
  assert.deepEqual(movedBack.unseen, []);
  assert.equal(movedBack.nextCheckAt, first130);
});

test("Traveling across time zones and spring-forward DST shifts day boundaries without gaps", () => {
  const deadlines: Deadline[] = [
    { id: "travel-task", kind: "day", due: "2027-01-09", warnDays: [0] },
  ];
  const instant = parseMoment("2027-01-09T18:00:00Z");

  const inShanghai = evaluateDeadlines(deadlines, { now: instant, timeZone: "Asia/Shanghai" });
  assert.equal(inShanghai.notices[0]?.phase, "overdue");
  assert.equal(inShanghai.nextCheckAt, null);

  const inLA = evaluateDeadlines(deadlines, { now: instant, timeZone: "America/Los_Angeles" });
  assert.equal(inLA.notices[0]?.phase, "due");
  assert.equal(inLA.nextCheckAt, startOfDay("2027-01-10", "America/Los_Angeles"));

  const havanaDeadlines: Deadline[] = [
    { id: "havana", kind: "day", due: "2026-03-07", warnDays: [0] },
  ];
  const beforeJump = parseMoment("2026-03-08T04:59:59Z");
  const rBefore = evaluateDeadlines(havanaDeadlines, { now: beforeJump, timeZone: "America/Havana" });
  assert.equal(rBefore.notices[0]?.phase, "due");
  assert.equal(rBefore.nextCheckAt, parseMoment("2026-03-08T05:00:00Z"));
  const rAt = evaluateDeadlines(havanaDeadlines, { now: rBefore.nextCheckAt!, timeZone: "America/Havana" });
  assert.equal(rAt.notices[0]?.phase, "overdue");
});

test("Working-day warnings respect China holidays and adjusted workdays", () => {
  const deadlines: Deadline[] = [
    { id: "cny-task", kind: "day", due: "2026-02-24", warnDays: [2, 0], workingDays: true },
  ];
  const rBefore = evaluateDeadlines(deadlines, {
    now: parseMoment("2026-02-12T23:59:59+08:00"),
    timeZone: "Asia/Shanghai",
    calendar: CN_WORK_CALENDAR,
  });
  assert.equal(rBefore.notices.length, 0);
  assert.equal(rBefore.nextCheckAt, startOfDay("2026-02-13", "Asia/Shanghai"));

  const rOnWarn = evaluateDeadlines(deadlines, {
    now: startOfDay("2026-02-13", "Asia/Shanghai"),
    timeZone: "Asia/Shanghai",
    calendar: CN_WORK_CALENDAR,
  });
  assert.equal(rOnWarn.notices[0]?.key, "cny-task|2026-02-24|warn|2d");
  assert.equal(rOnWarn.nextCheckAt, startOfDay("2026-02-24", "Asia/Shanghai"));
});

test("Max civil day 9999-12-31 deadline evaluates cleanly without overflowing into year 10000", () => {
  const report = evaluateDeadlines(
    [{ id: "far", kind: "day", due: "9999-12-31", warnDays: [0] }],
    { now: parseMoment("2026-12-29T00:00:00Z"), timeZone: "UTC" },
  );
  assert.equal(report.notices.length, 0);
  assert.equal(report.nextCheckAt, parseMoment("9999-12-31T00:00:00Z"));
});

test("Evaluating 5,000 mixed deadlines yields exact notice counts and nextCheckAt without wall-time flake", () => {
  const now = parseMoment("2026-06-15T10:00:00+08:00");
  const deadlines: Deadline[] = [];
  for (let i = 0; i < 4000; i++) {
    const offset = (i % 400) - 20;
    deadlines.push({
      id: "d-" + i,
      kind: "day",
      due: addDays("2026-06-15", offset),
      warnDays: [3, 1, 0],
    });
  }
  for (let i = 0; i < 1000; i++) {
    deadlines.push({
      id: "m-" + i,
      kind: "moment",
      at: now + (i - 100) * 1_800_000,
      warnBeforeMs: [86_400_000, 3_600_000],
    });
  }

  const report = evaluateDeadlines(deadlines, { now, timeZone: "Asia/Shanghai" });
  assert.equal(report.notices.length, 240 + 149);
  assert.equal(report.unseen.length, report.notices.length);
  assert.ok(report.nextCheckAt !== null && report.nextCheckAt > now);
});
