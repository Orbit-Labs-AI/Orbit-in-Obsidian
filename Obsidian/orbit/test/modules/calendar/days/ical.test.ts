import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
  escapeICalText,
  foldLine,
  stableUid,
  toICalendar,
  unescapeICalText,
  unfoldLines,
} from "../../../../src/modules/calendar/days/ical.ts";
import type { CalendarEntry } from "../../../../src/modules/calendar/days/ical.ts";
import { parseMoment } from "../../../../src/shared/days/time.ts";

const utf8 = new TextEncoder();

function assertValidRfc5545(ics: string): string[] {
  assert.ok(ics.endsWith("\r\n"), "iCalendar output must end with CRLF");
  assert.equal(/(?<!\r)\n/.test(ics), false, "No bare LF allowed");
  assert.equal(/\r(?!\n)/.test(ics), false, "No bare CR allowed");

  const physicalLines = ics.slice(0, -2).split("\r\n");
  for (let i = 0; i < physicalLines.length; i++) {
    const line = physicalLines[i]!;
    const byteLen = utf8.encode(line).length;
    assert.ok(byteLen <= 75, "Line " + i + " exceeded 75 octets: " + byteLen + " (" + line + ")");
    assert.equal(line.includes("\uFFFD"), false, "Fold must never corrupt UTF-8 characters");
    assert.equal(/[\uD800-\uDFFF]/.test(line.replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g, "")), false, "Fold must never split a surrogate pair");
  }

  const logical = unfoldLines(ics);
  assert.equal(logical[0], "BEGIN:VCALENDAR");
  assert.equal(logical[logical.length - 1], "END:VCALENDAR");

  const stack: string[] = [];
  const uids = new Set<string>();
  let eventProps = new Set<string>();

  for (const line of logical) {
    if (line.startsWith("BEGIN:")) {
      const comp = line.slice(6);
      stack.push(comp);
      if (comp === "VEVENT") eventProps = new Set<string>();
    } else if (line.startsWith("END:")) {
      const comp = line.slice(4);
      assert.equal(stack.pop(), comp, "Mismatched BEGIN/END for " + comp);
      if (comp === "VEVENT") {
        assert.ok(eventProps.has("UID"), "VEVENT requires UID");
        assert.ok(eventProps.has("DTSTAMP"), "VEVENT requires DTSTAMP");
        assert.ok(eventProps.has("DTSTART"), "VEVENT requires DTSTART");
      }
    } else {
      const colon = line.indexOf(":");
      assert.ok(colon > 0, "Content line missing colon: " + line);
      const propName = line.slice(0, colon).split(";")[0]!;
      assert.ok(/^[A-Z0-9-]+$/.test(propName), "Invalid property name: " + propName);
      if (stack[stack.length - 1] === "VEVENT") {
        eventProps.add(propName);
        if (propName === "UID") {
          const uid = line.slice(colon + 1);
          assert.equal(uids.has(uid), false, "Duplicate UID: " + uid);
          uids.add(uid);
        }
      }
    }
  }
  assert.equal(stack.length, 0, "Unclosed iCalendar components");
  return logical;
}

test("Line folding obeys the 75-octet UTF-8 limit without splitting Chinese characters or 4-byte emoji", () => {
  const mixed = "SUMMARY:完成季度架构评审与关键路径排期方案，补充中文长标题、标点符号与表情🚀📅，确保超过七十五字节后正确折行且无乱码";
  const folded = foldLine(mixed);
  const lines = folded.split("\r\n");
  assert.ok(lines.length >= 3);
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!;
    assert.ok(utf8.encode(l).length <= 75);
    if (i > 0) assert.equal(l[0], " ");
  }
  assert.deepEqual(unfoldLines(folded + "\r\n"), [mixed]);

  const exact75 = "A".repeat(75);
  assert.equal(foldLine(exact75), exact75);
  const over76 = "A".repeat(76);
  assert.equal(foldLine(over76), "A".repeat(75) + "\r\n A");
});

test("Text escaping protects delimiters, backslashes, newlines, and prevents CRLF property injection", () => {
  const raw = "Review: A, B; C \\ path\r\nSTATUS:CANCELLED\nNext line";
  const escaped = escapeICalText(raw);
  assert.equal(escaped, "Review: A\\, B\\; C \\\\ path\\nSTATUS:CANCELLED\\nNext line");
  assert.equal(escaped.includes("\r"), false);
  assert.equal(escaped.includes("\n"), false);
  assert.equal(unescapeICalText(escaped), "Review: A, B; C \\ path\nSTATUS:CANCELLED\nNext line");
});

test("Stable UID is deterministic, ASCII-safe, and injective across special characters and Unicode", () => {
  const u1 = stableUid("task:季度评审-01");
  const u2 = stableUid("task:季度评审-01");
  const u3 = stableUid("task_3A季度评审-01");
  assert.equal(u1, u2);
  assert.notEqual(u1, u3);
  assert.ok(/^[A-Za-z0-9._-]+@[A-Za-z0-9.-]+$/.test(u1));
});

test("Exports tasks with due days, vote ends, revisit days, updates, and cancellations as valid RFC 5545", () => {
  const generatedAt = parseMoment("2026-12-29T02:00:00Z");
  const entries: CalendarEntry[] = [
    {
      id: "task:design-review",
      kind: "task",
      allDay: true,
      day: "2027-01-09",
      title: "提交 Orbit 日历模块评审，涵盖中国法定节假日、调休与重复规则；附带测试报告",
      description: "检查要点：\n1. 2025-2027 国务院通知\n2. RFC 5545 折行",
      sequence: 2,
      updatedAt: parseMoment("2026-12-29T01:30:00Z"),
      recurrence: { frequency: "monthly", monthWeekday: { nth: -1, weekday: 5 }, end: { until: "2027-12-31" } },
      alarms: [{ triggerBeforeMinutes: 1440, description: "提前一天提醒" }],
    },
    {
      id: "decision:ts-19",
      kind: "vote",
      allDay: false,
      at: parseMoment("2027-01-09T18:00:00+08:00"),
      title: "投票截止：节假日更新通道方案",
      sequence: 1,
      recurrence: { frequency: "yearly", month: 11, monthDay: 15, end: { until: "2029-12-31" } },
      alarms: [{ triggerBeforeMinutes: 60 }],
    },
    {
      id: "revisit:old-choice",
      kind: "revisit",
      allDay: true,
      day: "2027-02-01",
      title: "回看：旧版同步方案评估",
      sequence: 3,
      status: "cancelled",
      alarms: [{ triggerBeforeMinutes: 60 }],
    },
  ];

  const ics = toICalendar(entries, {
    generatedAt,
    calendarName: "Orbit 工作日程",
  });
  const lines = assertValidRfc5545(ics);

  assert.ok(lines.includes("X-WR-CALNAME:Orbit 工作日程"));
  assert.ok(lines.includes("DTSTART;VALUE=DATE:20270109"));
  assert.ok(!lines.some(line => line.startsWith("DTEND")));
  assert.ok(lines.includes("DTSTART:20270109T100000Z"));
  assert.ok(!lines.includes("DTEND:20270109T100000Z"));
  assert.ok(lines.includes("RRULE:FREQ=MONTHLY;BYDAY=-1FR;UNTIL=20271231"));
  assert.ok(lines.includes("RRULE:FREQ=YEARLY;BYMONTH=11;BYMONTHDAY=15;UNTIL=20291231T235959Z"));
  assert.ok(lines.includes("SEQUENCE:2"));
  assert.ok(lines.includes("SEQUENCE:3"));
  assert.ok(lines.includes("STATUS:CANCELLED"));
  assert.ok(lines.includes("TRIGGER:-P1D"));
  assert.ok(lines.includes("TRIGGER:-PT1H"));

  const reversed = toICalendar([...entries].reverse(), { generatedAt, calendarName: "Orbit 工作日程" });
  assert.equal(ics, reversed);

  const alarmCount = lines.filter((l) => l === "BEGIN:VALARM").length;
  assert.equal(alarmCount, 2);
});

test("iCalendar export rejects duplicate ids and invalid spans", () => {
  const generatedAt = parseMoment("2026-12-29T02:00:00Z");
  assert.throws(
    () =>
      toICalendar(
        [
          { id: "dup", kind: "task", allDay: true, day: "2027-01-01", title: "A" },
          { id: "dup", kind: "task", allDay: true, day: "2027-01-02", title: "B" },
        ],
        { generatedAt },
      ),
    RangeError,
  );
  assert.throws(
    () =>
      toICalendar(
        [{ id: "bad-span", kind: "task", allDay: true, day: "2027-01-10", endDay: "2027-01-09", title: "Bad" }],
        { generatedAt },
      ),
    RangeError,
  );
});

test("only an explicit span adds an end; a deadline is not an empty interval", { tags: ["calendar.file"] }, () => {
  const at = parseMoment("2027-01-10T02:30:00Z");
  const lines = assertValidRfc5545(toICalendar([
    { id: "one", kind: "task", title: "A", allDay: true, day: "2027-01-09", endDay: "2027-01-11" },
    { id: "two", kind: "vote", title: "B", allDay: false, at, endAt: at + 60_000 },
    { id: "three", kind: "vote", title: "C", allDay: false, at, endAt: at },
  ], { generatedAt: at }));
  assert.deepEqual(lines.filter(line => line.startsWith("DTEND")).sort(), ["DTEND:20270110T023100Z", "DTEND;VALUE=DATE:20270112"]);
});

test("the dates themselves carry short months, working days and completion-based forecasts", { tags: ["calendar.file"] }, () => {
  const times = (day: string, recurrence: NonNullable<CalendarEntry["recurrence"]>) => {
    const lines = assertValidRfc5545(toICalendar([
      { id: "task", kind: "task", title: "Next", allDay: true, day, recurrence },
    ], { generatedAt: parseMoment("2026-12-24T00:00:00Z") }));
    assert.ok(!lines.some(line => line.startsWith("RRULE")));
    return lines.filter(line => /^(DTSTART|RDATE);VALUE=DATE:/.test(line)).flatMap(line => line.split(":")[1]!.split(","));
  };
  assert.deepEqual(times("2027-01-31", { frequency: "monthly", end: { count: 3 } }), ["20270131", "20270228", "20270331"]);
  assert.deepEqual(times("2026-12-25", { frequency: "daily", onNonWorking: "skip", end: { count: 3 } }), ["20261225", "20261228", "20261229"]);
  assert.deepEqual(times("2027-01-09", { frequency: "daily", interval: 3, from: "completion", end: { count: 3 } }), ["20270109", "20270112", "20270115"]);
});

interface ParsedProp {
  readonly name: string;
  readonly params: Readonly<Record<string, string>>;
  readonly value: string;
}

interface ParsedEvent {
  readonly props: readonly ParsedProp[];
  first(name: string): ParsedProp | undefined;
  all(name: string): readonly ParsedProp[];
}

function readICalendarIndependently(raw: string | Uint8Array): {
  readonly calendarProps: readonly ParsedProp[];
  readonly events: readonly ParsedEvent[];
} {
  const bytes = typeof raw === "string" ? utf8.encode(raw) : raw;
  const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  assert.ok(text.endsWith("\r\n"), "RFC 5545 files end with CRLF");
  const physical = text.slice(0, -2).split("\r\n");
  for (const line of physical) {
    assert.ok(utf8.encode(line).length <= 75, "Physical line exceeds 75 octets: " + line);
  }
  const logical: string[] = [];
  for (const line of physical) {
    if ((line.startsWith(" ") || line.startsWith("\t")) && logical.length > 0) {
      logical[logical.length - 1] += line.slice(1);
    } else {
      logical.push(line);
    }
  }
  const unescapeText = (input: string) =>
    input.replace(/\\([nN\\;,])/g, (_, ch: string) => (ch === "n" || ch === "N" ? "\n" : ch));
  const parseProp = (line: string): ParsedProp => {
    const colon = line.indexOf(":");
    assert.ok(colon > 0, "Missing colon in content line: " + line);
    const head = line.slice(0, colon);
    const value = line.slice(colon + 1);
    const [name, ...paramParts] = head.split(";");
    const params: Record<string, string> = {};
    for (const part of paramParts) {
      const eq = part.indexOf("=");
      assert.ok(eq > 0, "Bad parameter: " + part);
      params[part.slice(0, eq)] = part.slice(eq + 1);
    }
    const textProp = name === "SUMMARY" || name === "DESCRIPTION" || name === "LOCATION" || name === "X-WR-CALNAME";
    return { name: name!, params, value: textProp ? unescapeText(value) : value };
  };

  assert.equal(logical[0], "BEGIN:VCALENDAR");
  assert.equal(logical[logical.length - 1], "END:VCALENDAR");
  const calendarProps: ParsedProp[] = [];
  const events: ParsedEvent[] = [];
  let current: ParsedProp[] | null = null;
  let inAlarm = false;
  for (let i = 1; i < logical.length - 1; i++) {
    const line = logical[i]!;
    if (line === "BEGIN:VEVENT") {
      current = [];
    } else if (line === "END:VEVENT") {
      assert.ok(current);
      const list = current;
      events.push({
        props: list,
        first: name => list.find(prop => prop.name === name),
        all: name => list.filter(prop => prop.name === name),
      });
      current = null;
    } else if (line === "BEGIN:VALARM") {
      inAlarm = true;
    } else if (line === "END:VALARM") {
      inAlarm = false;
    } else if (!inAlarm) {
      const parsed = parseProp(line);
      if (current) current.push(parsed);
      else calendarProps.push(parsed);
    }
  }
  assert.equal(current, null);
  return { calendarProps, events };
}

test("an independent reader reads back Chinese folded lines, month-end, leap-day, Chinese workdays and expired rules", { tags: ["calendar.file"] }, () => {
  const generatedAt = parseMoment("2026-12-29T00:00:00Z");
  const longChinese = "季度架构评审与关键路径排期方案，包含长中文标题、逗号，分号；与反斜杠\\测试折行边界保持完整字符";
  const ics = toICalendar([
    { id: "cn-fold", kind: "task", title: longChinese, allDay: true, day: "2027-01-15" },
    { id: "month-last", kind: "task", title: "月底结账", allDay: true, day: "2027-01-31", recurrence: { frequency: "monthly", monthDay: -1, end: { count: 4 } } },
    { id: "leap-yearly", kind: "task", title: "闰日复盘", allDay: true, day: "2028-02-29", recurrence: { frequency: "yearly", month: 2, monthDay: 29, end: { count: 5 } } },
    { id: "cn-spring", kind: "task", title: "节后第一个工作日", allDay: true, day: "2027-02-06", recurrence: { frequency: "monthly", monthDay: 6, onNonWorking: "next-working-day", end: { count: 2 } } },
    { id: "expired", kind: "task", title: "已过截止的重复", allDay: true, day: "2027-03-10", recurrence: { frequency: "daily", onNonWorking: "skip", end: { until: "2027-03-01" } } },
  ], { generatedAt, calendarName: "Orbit 测试日程" });

  const parsed = readICalendarIndependently(ics);
  assert.equal(parsed.calendarProps.find(prop => prop.name === "X-WR-CALNAME")?.value, "Orbit 测试日程");
  const byTitle = new Map(parsed.events.map(event => [event.first("SUMMARY")?.value, event]));

  const folded = byTitle.get(longChinese)!;
  assert.ok(folded);
  assert.equal(folded.first("DTEND"), undefined);

  const datesOf = (event: ParsedEvent) => {
    const start = event.first("DTSTART");
    assert.ok(start);
    assert.equal(start.params["VALUE"], "DATE");
    assert.equal(event.first("RRULE"), undefined);
    const rdate = event.first("RDATE");
    return [start.value, ...(rdate ? rdate.value.split(",") : [])];
  };

  assert.deepEqual(datesOf(byTitle.get("月底结账")!), ["20270131", "20270228", "20270331", "20270430"]);
  assert.deepEqual(datesOf(byTitle.get("闰日复盘")!), ["20280229", "20290228", "20300228", "20310228", "20320229"]);
  const springDates = datesOf(byTitle.get("节后第一个工作日")!);
  assert.equal(springDates.length, 2);
  assert.equal(springDates[0], "20270214");

  const expired = byTitle.get("已过截止的重复")!;
  assert.equal(expired.first("DTSTART")?.value, "20270310");
  assert.equal(expired.first("RRULE"), undefined);
  assert.equal(expired.first("RDATE"), undefined);

  assert.throws(
    () => toICalendar([{ id: "bad-day", kind: "task", title: "Bad", allDay: true, day: "not-a-day" as any, recurrence: { frequency: "daily" } }], { generatedAt }),
    /Invalid all-day date/,
  );
  assert.throws(
    () => toICalendar([{ id: "bad-at", kind: "vote", title: "Bad", allDay: false, at: Number.NaN, recurrence: { frequency: "daily" } }], { generatedAt }),
    /Invalid event moment/,
  );
});
