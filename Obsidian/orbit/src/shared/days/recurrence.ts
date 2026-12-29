import { isDay, weekday } from "../day.ts";
import type { Day, Weekday } from "../day.ts";
import { dayAt, dayToIndex, daysInMonth, formatDayParts, indexToDay, isTimeZone, parseDayParts, parseMoment, weekdayFromIndex } from "./time.ts";
import { CN_WORK_CALENDAR, nextWorkingDay, previousWorkingDay } from "./workdays.ts";
import type { WorkCalendar } from "./workdays.ts";

export type Frequency = "daily" | "weekly" | "monthly" | "yearly";
export type AnchorMode = "calendar" | "completion";
export type HolidayAdjust = "none" | "next-working-day" | "previous-working-day" | "skip";
export type MissedPolicy = "skip-to-next" | "catch-up";
export type Ordinal = 1 | 2 | 3 | 4 | 5 | -1 | -2 | -3 | -4 | -5;
export type AdvanceStopReason = "ended" | "no-day-found";

export interface MonthWeekday {
  readonly nth: Ordinal;
  readonly weekday: Weekday;
}

export type RecurrenceEnd = { readonly until: Day } | { readonly count: number };

export interface RecurrenceRule {
  readonly frequency: Frequency;
  readonly interval?: number;
  readonly weekdays?: readonly Weekday[];
  readonly monthDay?: number;
  readonly monthWeekday?: MonthWeekday;
  readonly month?: number;
  readonly weekStart?: Weekday;
  readonly from?: AnchorMode;
  readonly end?: RecurrenceEnd;
  readonly onNonWorking?: HolidayAdjust;
  readonly onMissed?: MissedPolicy;
}

export interface Occurrence {
  readonly scheduled: Day;
  readonly effective: Day;
  readonly shifted: boolean;
}

export interface ExpandOptions {
  readonly from?: Day;
  readonly to: Day;
  readonly calendar?: WorkCalendar;
  readonly maxCount?: number;
}

export interface ExpandResult {
  readonly occurrences: readonly Occurrence[];
  readonly missingYears: readonly number[];
}

export interface AdvanceOptions {
  readonly start: Day;
  readonly scheduled: Day;
  readonly asOf: Day;
  readonly completedOn?: Day;
  readonly completedCount?: number;
  readonly calendar?: WorkCalendar;
}

export interface AdvanceResult {
  readonly next: Occurrence | null;
  readonly missed: readonly Occurrence[];
  readonly skippedCount: number;
  readonly ended: boolean;
  readonly reason?: AdvanceStopReason;
  readonly missingYears: readonly number[];
}

export interface NextOccurrenceResult {
  readonly occurrence: Occurrence | null;
  readonly missingYears: readonly number[];
  readonly reason?: AdvanceStopReason;
}

export interface ToRRuleOptions {
  readonly start?: Day;
}

export interface ParseRRuleOptions {
  readonly timeZone?: string;
}

export interface DescribeOptions {
  readonly start?: Day;
}

interface NormalizedRule {
  readonly frequency: Frequency;
  readonly interval: number;
  readonly weekdays?: readonly Weekday[];
  readonly monthDay?: number;
  readonly monthWeekday?: MonthWeekday;
  readonly month?: number;
  readonly weekStart: Weekday;
  readonly from: AnchorMode;
  readonly until?: Day;
  readonly count?: number;
  readonly onNonWorking: HolidayAdjust;
  readonly onMissed: MissedPolicy;
}

const MAX_DAY_INDEX = 2_932_896;
const VALID_ORDINALS = new Set([-5, -4, -3, -2, -1, 1, 2, 3, 4, 5]);
const ICAL_WEEKDAYS: readonly string[] = ["", "MO", "TU", "WE", "TH", "FR", "SA", "SU"];
const ICAL_WEEKDAY_MAP: Readonly<Record<string, Weekday>> = { MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6, SU: 7 };
const ZH_WEEKDAYS: readonly string[] = ["", "一", "二", "三", "四", "五", "六", "日"];
const EN_WEEKDAYS_SHORT: readonly string[] = ["", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const EN_WEEKDAYS_FULL: readonly string[] = ["", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const EN_MONTHS: readonly string[] = ["", "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const ALLOWED_RRULE_KEYS = new Set(["FREQ", "INTERVAL", "BYDAY", "BYMONTHDAY", "BYMONTH", "BYSETPOS", "COUNT", "UNTIL", "WKST"]);
const SHORT_MONTHS = new Set([4, 6, 9, 11]);

function assertWeekday(wd: number): Weekday {
  if (!Number.isSafeInteger(wd) || wd < 1 || wd > 7) throw new RangeError("Invalid weekday: " + String(wd));
  return wd as Weekday;
}

function normalizeRule(rule: RecurrenceRule): NormalizedRule {
  if (rule.frequency !== "daily" && rule.frequency !== "weekly" && rule.frequency !== "monthly" && rule.frequency !== "yearly") {
    throw new RangeError("Invalid frequency: " + String(rule.frequency));
  }
  const interval = rule.interval ?? 1;
  if (!Number.isSafeInteger(interval) || interval < 1) throw new RangeError("Recurrence interval must be a positive integer");
  const weekStart = rule.weekStart === undefined ? 1 : assertWeekday(rule.weekStart);
  const from: AnchorMode = rule.from ?? "calendar";
  if (from !== "calendar" && from !== "completion") throw new RangeError("Invalid anchor mode: " + String(from));
  const onNonWorking: HolidayAdjust = rule.onNonWorking ?? "none";
  if (onNonWorking !== "none" && onNonWorking !== "next-working-day" && onNonWorking !== "previous-working-day" && onNonWorking !== "skip") {
    throw new RangeError("Invalid non-working policy: " + String(onNonWorking));
  }
  const onMissed: MissedPolicy = rule.onMissed ?? "skip-to-next";
  if (onMissed !== "skip-to-next" && onMissed !== "catch-up") throw new RangeError("Invalid missed policy: " + String(onMissed));

  let weekdays: readonly Weekday[] | undefined;
  if (rule.weekdays !== undefined) {
    if (rule.frequency !== "weekly") throw new RangeError("weekdays is only supported for weekly recurrence");
    if (rule.weekdays.length === 0) throw new RangeError("weekdays must not be empty");
    weekdays = [...new Set(rule.weekdays.map(assertWeekday))].sort((a, b) => a - b);
  }

  let monthDay: number | undefined;
  if (rule.monthDay !== undefined) {
    if (rule.frequency !== "monthly" && rule.frequency !== "yearly") {
      throw new RangeError("monthDay is only supported for monthly or yearly recurrence");
    }
    if (!Number.isSafeInteger(rule.monthDay) || rule.monthDay === 0 || rule.monthDay < -31 || rule.monthDay > 31) {
      throw new RangeError("monthDay must be in -31..-1 or 1..31");
    }
    monthDay = rule.monthDay;
  }

  let monthWeekday: MonthWeekday | undefined;
  if (rule.monthWeekday !== undefined) {
    if (rule.frequency !== "monthly" && rule.frequency !== "yearly") {
      throw new RangeError("monthWeekday is only supported for monthly or yearly recurrence");
    }
    if (monthDay !== undefined) throw new RangeError("monthDay and monthWeekday cannot both be set");
    if (!VALID_ORDINALS.has(rule.monthWeekday.nth)) throw new RangeError("Invalid weekday ordinal: " + String(rule.monthWeekday.nth));
    monthWeekday = { nth: rule.monthWeekday.nth, weekday: assertWeekday(rule.monthWeekday.weekday) };
  }

  let month: number | undefined;
  if (rule.month !== undefined) {
    if (rule.frequency !== "yearly") throw new RangeError("month is only supported for yearly recurrence");
    if (!Number.isSafeInteger(rule.month) || rule.month < 1 || rule.month > 12) throw new RangeError("month must be in 1..12");
    month = rule.month;
  }

  let until: Day | undefined;
  let count: number | undefined;
  if (rule.end !== undefined) {
    const hasUntil = "until" in rule.end && rule.end.until !== undefined;
    const hasCount = "count" in rule.end && rule.end.count !== undefined;
    if (hasUntil && hasCount) throw new RangeError("Recurrence end cannot set both until and count");
    if (hasUntil) {
      const u = (rule.end as { readonly until: Day }).until;
      if (!isDay(u)) throw new RangeError("Invalid until day: " + String(u));
      until = u;
    } else if (hasCount) {
      const c = (rule.end as { readonly count: number }).count;
      if (!Number.isSafeInteger(c) || c < 1) throw new RangeError("Recurrence count must be a positive integer");
      count = c;
    }
  }

  return {
    frequency: rule.frequency,
    interval,
    ...(weekdays !== undefined ? { weekdays } : {}),
    ...(monthDay !== undefined ? { monthDay } : {}),
    ...(monthWeekday !== undefined ? { monthWeekday } : {}),
    ...(month !== undefined ? { month } : {}),
    weekStart,
    from,
    ...(until !== undefined ? { until } : {}),
    ...(count !== undefined ? { count } : {}),
    onNonWorking,
    onMissed,
  };
}

function resolveMonthDay(year: number, month: number, targetDay: number): Day {
  const dim = daysInMonth(year, month);
  const clamped = targetDay > 0 ? Math.min(targetDay, dim) : Math.max(1, dim + 1 + targetDay);
  return formatDayParts(year, month, clamped);
}

function resolveMonthWeekday(year: number, month: number, spec: MonthWeekday): Day | null {
  const dim = daysInMonth(year, month);
  if (spec.nth > 0) {
    const firstWd = weekdayFromIndex(dayToIndex(formatDayParts(year, month, 1)));
    const dayOfMonth = 1 + ((spec.weekday - firstWd + 7) % 7) + (spec.nth - 1) * 7;
    return dayOfMonth <= dim ? formatDayParts(year, month, dayOfMonth) : null;
  }
  const lastWd = weekdayFromIndex(dayToIndex(formatDayParts(year, month, dim)));
  const dayOfMonth = dim - ((lastWd - spec.weekday + 7) % 7) + (spec.nth + 1) * 7;
  return dayOfMonth >= 1 ? formatDayParts(year, month, dayOfMonth) : null;
}

function applyHolidayAdjust(
  scheduled: Day,
  policy: HolidayAdjust,
  calendar: WorkCalendar,
): { readonly occ: Occurrence | null; readonly missing: readonly number[] } {
  if (policy === "none") return { occ: { scheduled, effective: scheduled, shifted: false }, missing: [] };
  const idx = dayToIndex(scheduled);
  const selfMissing = calendar.missingYearsForSpan(idx, idx);
  if (calendar.isWorkingIndex(idx)) return { occ: { scheduled, effective: scheduled, shifted: false }, missing: selfMissing };
  if (policy === "skip") return { occ: null, missing: selfMissing };
  const moved =
    policy === "next-working-day"
      ? nextWorkingDay(scheduled, calendar, { inclusive: false })
      : previousWorkingDay(scheduled, calendar, { inclusive: false });
  const missing =
    selfMissing.length === 0
      ? moved.missingYears
      : moved.missingYears.length === 0
        ? selfMissing
        : [...new Set([...selfMissing, ...moved.missingYears])];
  return { occ: { scheduled, effective: moved.day, shifted: true }, missing };
}

function addMissing(target: Set<number>, years: readonly number[]): void {
  for (const y of years) target.add(y);
}

function weekStartIndex(index: number, weekStart: Weekday): number {
  return index - ((weekdayFromIndex(index) - weekStart + 7) % 7);
}

function orderedWeekdaysForWeek(weekdays: readonly Weekday[], weekStart: Weekday): readonly number[] {
  return weekdays.map((w) => (w - weekStart + 7) % 7).sort((a, b) => a - b);
}

function* nominalCandidates(start: Day, norm: NormalizedRule): Generator<Day, void, void> {
  const startIdx = dayToIndex(start);
  const startParts = parseDayParts(start);

  if (norm.frequency === "daily") {
    for (let idx = startIdx; idx <= MAX_DAY_INDEX; idx += norm.interval) yield indexToDay(idx);
    return;
  }

  if (norm.frequency === "weekly") {
    const offsets = orderedWeekdaysForWeek(norm.weekdays ?? [weekdayFromIndex(startIdx)], norm.weekStart);
    const stepDays = norm.interval * 7;
    for (let wStart = weekStartIndex(startIdx, norm.weekStart); wStart <= MAX_DAY_INDEX; wStart += stepDays) {
      for (const off of offsets) {
        const idx = wStart + off;
        if (idx < startIdx) continue;
        if (idx > MAX_DAY_INDEX) return;
        yield indexToDay(idx);
      }
    }
    return;
  }

  if (norm.frequency === "monthly") {
    const startTotalMonths = (startParts.year - 1) * 12 + (startParts.month - 1);
    const targetDay = norm.monthDay ?? startParts.day;
    for (let step = 0; ; step++) {
      const totalMonths = startTotalMonths + step * norm.interval;
      const year = Math.floor(totalMonths / 12) + 1;
      if (year > 9999) return;
      const month = (totalMonths % 12) + 1;
      const cand = norm.monthWeekday ? resolveMonthWeekday(year, month, norm.monthWeekday) : resolveMonthDay(year, month, targetDay);
      if (cand !== null && cand >= start) yield cand;
    }
  }

  const targetMonth = norm.month ?? startParts.month;
  const targetDay = norm.monthDay ?? startParts.day;
  for (let year = startParts.year; year <= 9999; year += norm.interval) {
    const cand = norm.monthWeekday ? resolveMonthWeekday(year, targetMonth, norm.monthWeekday) : resolveMonthDay(year, targetMonth, targetDay);
    if (cand !== null && cand >= start) yield cand;
  }
}

export function expandRecurrence(start: Day, rule: RecurrenceRule, options: ExpandOptions): ExpandResult {
  if (!isDay(start)) throw new RangeError("Invalid start day: " + String(start));
  if (!isDay(options.to)) throw new RangeError("Invalid end day: " + String(options.to));
  if (options.from !== undefined && !isDay(options.from)) throw new RangeError("Invalid window start day: " + String(options.from));
  if (options.maxCount !== undefined && (!Number.isSafeInteger(options.maxCount) || options.maxCount < 0)) {
    throw new RangeError("Invalid maxCount");
  }
  const norm = normalizeRule(rule);
  const calendar = options.calendar ?? CN_WORK_CALENDAR;
  const { from: windowFrom, to: windowTo } = options;
  if ((windowFrom !== undefined && windowFrom > windowTo) || options.maxCount === 0) {
    return { occurrences: [], missingYears: [] };
  }

  const hardStop = norm.until !== undefined && norm.until < windowTo ? norm.until : windowTo;
  const missingSet = new Set<number>();
  const out: Occurrence[] = [];
  let emittedSeriesCount = 0;
  let lastEffective: Day | null = null;

  for (const scheduled of nominalCandidates(start, norm)) {
    if (norm.until !== undefined && scheduled > norm.until && norm.onNonWorking !== "previous-working-day") break;
    const { occ, missing } = applyHolidayAdjust(scheduled, norm.onNonWorking, calendar);
    if (occ === null) {
      if (scheduled > hardStop) break;
      if (windowFrom === undefined || scheduled >= windowFrom) addMissing(missingSet, missing);
      continue;
    }
    if (norm.onNonWorking !== "none" && lastEffective !== null && occ.effective === lastEffective) {
      if (occ.effective > hardStop) break;
      continue;
    }
    if (norm.until !== undefined && occ.effective > norm.until) break;
    if (occ.effective > windowTo) break;
    lastEffective = occ.effective;
    emittedSeriesCount++;
    if (windowFrom === undefined || occ.effective >= windowFrom) {
      addMissing(missingSet, missing);
      out.push(occ);
      if (options.maxCount !== undefined && out.length >= options.maxCount) break;
    }
    if (norm.count !== undefined && emittedSeriesCount >= norm.count) break;
  }

  return { occurrences: out, missingYears: [...missingSet].sort((a, b) => a - b) };
}

function nextAfterCompletion(anchor: Day, norm: NormalizedRule): Day | null {
  const idx = dayToIndex(anchor);
  const parts = parseDayParts(anchor);

  if (norm.frequency === "daily") {
    const next = idx + norm.interval;
    return next <= MAX_DAY_INDEX ? indexToDay(next) : null;
  }

  if (norm.frequency === "weekly") {
    if (!norm.weekdays) {
      const next = idx + norm.interval * 7;
      return next <= MAX_DAY_INDEX ? indexToDay(next) : null;
    }
    const offsets = orderedWeekdaysForWeek(norm.weekdays, norm.weekStart);
    if (norm.interval === 1) {
      const curWeekStart = weekStartIndex(idx, norm.weekStart);
      for (let w = 0; w <= 1; w++) {
        for (const off of offsets) {
          const candIdx = curWeekStart + w * 7 + off;
          if (candIdx > idx) return candIdx <= MAX_DAY_INDEX ? indexToDay(candIdx) : null;
        }
      }
    }
    const target = weekStartIndex(idx, norm.weekStart) + norm.interval * 7 + offsets[0]!;
    return target <= MAX_DAY_INDEX ? indexToDay(target) : null;
  }

  if (norm.frequency === "monthly") {
    const baseTotalMonths = (parts.year - 1) * 12 + (parts.month - 1);
    const targetDay = norm.monthDay ?? parts.day;
    for (let step = 1; ; step++) {
      const totalMonths = baseTotalMonths + step * norm.interval;
      const year = Math.floor(totalMonths / 12) + 1;
      if (year > 9999) return null;
      const month = (totalMonths % 12) + 1;
      const cand = norm.monthWeekday ? resolveMonthWeekday(year, month, norm.monthWeekday) : resolveMonthDay(year, month, targetDay);
      if (cand !== null) return cand;
    }
  }

  const targetMonth = norm.month ?? parts.month;
  const targetDay = norm.monthDay ?? parts.day;
  for (let year = parts.year + norm.interval; year <= 9999; year += norm.interval) {
    const cand = norm.monthWeekday ? resolveMonthWeekday(year, targetMonth, norm.monthWeekday) : resolveMonthDay(year, targetMonth, targetDay);
    if (cand !== null) return cand;
  }
  return null;
}

function skipSearchStopYear(anchorDay: Day, asOf: Day, norm: NormalizedRule, calendar: WorkCalendar): number {
  const maxPublished = calendar.publishedYears.length > 0 ? calendar.publishedYears[calendar.publishedYears.length - 1]! : 0;
  const baseYear = Math.max(parseDayParts(anchorDay).year, parseDayParts(asOf).year, maxPublished);
  return Math.min(9999, baseYear + (norm.frequency === "yearly" ? 8 : 4));
}

export function advanceRecurrence(rule: RecurrenceRule, options: AdvanceOptions): AdvanceResult {
  if (!isDay(options.start)) throw new RangeError("Invalid start day: " + String(options.start));
  if (!isDay(options.scheduled)) throw new RangeError("Invalid scheduled day: " + String(options.scheduled));
  if (!isDay(options.asOf)) throw new RangeError("Invalid asOf day: " + String(options.asOf));
  if (options.completedOn !== undefined && !isDay(options.completedOn)) {
    throw new RangeError("Invalid completedOn day: " + String(options.completedOn));
  }
  const norm = normalizeRule(rule);
  const calendar = options.calendar ?? CN_WORK_CALENDAR;
  const missingSet = new Set<number>();

  if (norm.from === "completion") {
    const completedCount = options.completedCount ?? 1;
    if (norm.count !== undefined && completedCount >= norm.count) {
      return { next: null, missed: [], skippedCount: 0, ended: true, reason: "ended", missingYears: [] };
    }
    let anchor = options.completedOn ?? options.asOf;
    const stopYear = skipSearchStopYear(anchor, options.asOf, norm, calendar);
    let occ: Occurrence | null = null;
    let endedByUntil = false;

    for (let guard = 0; guard < 10_000; guard++) {
      const scheduled = nextAfterCompletion(anchor, norm);
      if (scheduled === null) break;
      if (norm.until !== undefined && scheduled > norm.until && norm.onNonWorking !== "previous-working-day") {
        endedByUntil = true;
        break;
      }
      if (norm.onNonWorking === "skip" && parseDayParts(scheduled).year > stopYear) break;
      const adjusted = applyHolidayAdjust(scheduled, norm.onNonWorking, calendar);
      addMissing(missingSet, adjusted.missing);
      if (adjusted.occ !== null) {
        occ = adjusted.occ;
        break;
      }
      anchor = scheduled;
    }

    const missingYears = [...missingSet].sort((a, b) => a - b);
    if (occ === null) {
      return endedByUntil
        ? { next: null, missed: [], skippedCount: 0, ended: true, reason: "ended", missingYears }
        : { next: null, missed: [], skippedCount: 0, ended: false, reason: "no-day-found", missingYears };
    }
    if (norm.until !== undefined && occ.effective > norm.until) {
      return { next: null, missed: [], skippedCount: 0, ended: true, reason: "ended", missingYears };
    }
    return { next: occ, missed: [], skippedCount: 0, ended: false, missingYears };
  }

  const stopYear = skipSearchStopYear(options.scheduled, options.asOf, norm, calendar);
  const missed: Occurrence[] = [];
  let firstFuture: Occurrence | null = null;
  let seriesCount = 0;
  let lastEffective: Day | null = null;
  let endedByRule = false;

  for (const scheduled of nominalCandidates(options.start, norm)) {
    if (norm.until !== undefined && scheduled > norm.until && norm.onNonWorking !== "previous-working-day") {
      endedByRule = true;
      break;
    }
    const pastCurrent = scheduled > options.scheduled;
    if (pastCurrent && norm.onNonWorking === "skip" && parseDayParts(scheduled).year > stopYear) break;
    const { occ, missing } = applyHolidayAdjust(scheduled, norm.onNonWorking, calendar);
    if (occ === null) {
      if (norm.until !== undefined && scheduled > norm.until) {
        endedByRule = true;
        break;
      }
      if (pastCurrent) addMissing(missingSet, missing);
      continue;
    }
    if (norm.onNonWorking !== "none" && lastEffective !== null && occ.effective === lastEffective) continue;
    if (norm.until !== undefined && occ.effective > norm.until) {
      endedByRule = true;
      break;
    }
    lastEffective = occ.effective;
    seriesCount++;

    if (pastCurrent) {
      addMissing(missingSet, missing);
      if (occ.effective < options.asOf) {
        missed.push(occ);
      } else {
        firstFuture = occ;
        break;
      }
    }
    if (norm.count !== undefined && seriesCount >= norm.count) {
      endedByRule = true;
      break;
    }
  }

  const missingYears = [...missingSet].sort((a, b) => a - b);
  const next = norm.onMissed === "catch-up" ? (missed[0] ?? firstFuture) : firstFuture;
  const skippedCount = norm.onMissed === "catch-up" ? 0 : missed.length;
  if (next !== null) return { next, missed, skippedCount, ended: false, missingYears };
  return endedByRule
    ? { next: null, missed, skippedCount, ended: true, reason: "ended", missingYears }
    : { next: null, missed, skippedCount, ended: false, reason: "no-day-found", missingYears };
}

export function nextOccurrence(
  start: Day,
  rule: RecurrenceRule,
  after: Day,
  calendar?: WorkCalendar,
): NextOccurrenceResult {
  const res = advanceRecurrence(rule, {
    start,
    scheduled: after,
    asOf: after,
    ...(calendar !== undefined ? { calendar } : {}),
  });
  return {
    occurrence: res.next,
    missingYears: res.missingYears,
    ...(res.reason !== undefined ? { reason: res.reason } : {}),
  };
}

function appendClampedMonthDay(parts: string[], day: number): void {
  if (day === 29) parts.push("BYMONTHDAY=28,29", "BYSETPOS=-1");
  else if (day === 30) parts.push("BYMONTHDAY=28,29,30", "BYSETPOS=-1");
  else if (day === 31) parts.push("BYMONTHDAY=28,29,30,31", "BYSETPOS=-1");
  else parts.push("BYMONTHDAY=" + day);
}

export function toRRule(rule: RecurrenceRule, options?: ToRRuleOptions): string {
  if (options?.start !== undefined && !isDay(options.start)) {
    throw new RangeError("Invalid start day: " + String(options.start));
  }
  const norm = normalizeRule(rule);
  if (norm.from !== "calendar") {
    throw new RangeError("Completion-based recurrence cannot be represented as an RRULE");
  }
  if (norm.onNonWorking !== "none") {
    throw new RangeError("Recurrence with working-day or holiday adjustment cannot be represented as an RRULE");
  }
  if (norm.onMissed !== "skip-to-next") {
    throw new RangeError("Recurrence with catch-up missed policy cannot be represented faithfully as an RRULE");
  }
  if (norm.monthDay !== undefined && norm.monthDay < -28) {
    throw new RangeError("Negative monthDay below -28 is read differently by RFC 5545 calendars");
  }

  const startParts = options?.start ? parseDayParts(options.start) : undefined;
  const parts: string[] = ["FREQ=" + norm.frequency.toUpperCase()];
  if (norm.interval !== 1) parts.push("INTERVAL=" + norm.interval);

  if (norm.frequency === "weekly" && norm.weekdays !== undefined) {
    parts.push("BYDAY=" + norm.weekdays.map((w) => ICAL_WEEKDAYS[w]!).join(","));
  } else if (norm.frequency === "monthly") {
    if (norm.monthWeekday !== undefined) {
      parts.push("BYDAY=" + norm.monthWeekday.nth + ICAL_WEEKDAYS[norm.monthWeekday.weekday]!);
    } else {
      const day = norm.monthDay ?? startParts?.day;
      if (day === undefined) {
        throw new RangeError("Monthly RRULE without monthDay or monthWeekday requires start day to preserve short-month clamping");
      }
      appendClampedMonthDay(parts, day);
    }
  } else if (norm.frequency === "yearly") {
    const month = norm.month ?? startParts?.month;
    if (month === undefined) {
      throw new RangeError("Yearly RRULE requires an explicit month or start day");
    }
    parts.push("BYMONTH=" + month);
    if (norm.monthWeekday !== undefined) {
      parts.push("BYDAY=" + norm.monthWeekday.nth + ICAL_WEEKDAYS[norm.monthWeekday.weekday]!);
    } else {
      const day = norm.monthDay ?? startParts?.day;
      if (day === undefined) {
        throw new RangeError("Yearly RRULE without monthDay or monthWeekday requires start day");
      }
      if (month === 2 && day >= 29) parts.push("BYMONTHDAY=28,29", "BYSETPOS=-1");
      else if (SHORT_MONTHS.has(month) && day === 31) parts.push("BYMONTHDAY=30");
      else parts.push("BYMONTHDAY=" + day);
    }
  }

  if (norm.count !== undefined) parts.push("COUNT=" + norm.count);
  if (norm.until !== undefined) parts.push("UNTIL=" + norm.until.replace(/-/g, ""));
  if (norm.weekStart !== 1) parts.push("WKST=" + ICAL_WEEKDAYS[norm.weekStart]!);
  return parts.join(";");
}

function parseUntilToken(value: string, timeZone?: string): Day {
  const dateOnly = /^(\d{4})(\d{2})(\d{2})$/.exec(value);
  if (dateOnly) {
    const day = dateOnly[1]! + "-" + dateOnly[2]! + "-" + dateOnly[3]!;
    if (!isDay(day)) throw new RangeError("Invalid RRULE UNTIL calendar day: " + value);
    return day;
  }
  const timed = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z)?$/.exec(value);
  if (!timed) throw new RangeError("Invalid RRULE UNTIL value: " + value);
  const iso = timed[1]! + "-" + timed[2]! + "-" + timed[3]! + "T" + timed[4]! + ":" + timed[5]! + ":" + timed[6]! + "Z";
  const utc = parseMoment(iso);
  if (timed[7] === "Z") {
    if (timeZone === undefined) {
      throw new RangeError("RRULE UNTIL with a UTC time requires timeZone to convert to a local day");
    }
    if (!isTimeZone(timeZone)) throw new RangeError("Invalid timeZone for RRULE UNTIL: " + String(timeZone));
    return dayAt(utc, timeZone);
  }
  return timed[1]! + "-" + timed[2]! + "-" + timed[3]!;
}

function parseClampedMonthDayList(raw: string, frequency: Frequency, month: number | undefined): number | null {
  const nums = raw.split(",").map((s) => (/^-?\d+$/.test(s) ? Number(s) : NaN));
  if (nums.some((n) => !Number.isSafeInteger(n))) return null;
  const sorted = [...new Set(nums)].sort((a, b) => a - b).join(",");
  if (frequency === "monthly") {
    if (sorted === "28,29") return 29;
    if (sorted === "28,29,30") return 30;
    if (sorted === "28,29,30,31") return 31;
  } else if (frequency === "yearly" && month === 2 && sorted === "28,29") {
    return 29;
  }
  return null;
}

export function parseRRule(input: string, options?: ParseRRuleOptions): RecurrenceRule {
  if (typeof input !== "string") throw new RangeError("RRULE must be a string");
  const trimmed = input.trim().replace(/^RRULE:/i, "");
  if (trimmed.length === 0) throw new RangeError("Empty RRULE");

  const tokens = new Map<string, string>();
  for (const rawSeg of trimmed.split(";")) {
    const seg = rawSeg.trim();
    if (seg.length === 0) continue;
    const eq = seg.indexOf("=");
    if (eq <= 0 || eq === seg.length - 1) throw new RangeError("Malformed RRULE token: " + seg);
    const key = seg.slice(0, eq).trim().toUpperCase();
    const val = seg.slice(eq + 1).trim().toUpperCase();
    if (!ALLOWED_RRULE_KEYS.has(key)) throw new RangeError("Unsupported RRULE parameter: " + key);
    if (tokens.has(key)) throw new RangeError("Duplicate RRULE parameter: " + key);
    tokens.set(key, val);
  }

  const freqMap: Readonly<Record<string, Frequency>> = { DAILY: "daily", WEEKLY: "weekly", MONTHLY: "monthly", YEARLY: "yearly" };
  const frequency = freqMap[tokens.get("FREQ") ?? ""];
  if (!frequency) throw new RangeError("Unsupported or missing RRULE FREQ: " + String(tokens.get("FREQ")));

  let interval: number | undefined;
  const intRaw = tokens.get("INTERVAL");
  if (intRaw !== undefined) {
    if (!/^\d+$/.test(intRaw)) throw new RangeError("Invalid RRULE INTERVAL: " + intRaw);
    interval = Number(intRaw);
  }

  let weekStart: Weekday | undefined;
  const wkstRaw = tokens.get("WKST");
  if (wkstRaw !== undefined) {
    const mapped = ICAL_WEEKDAY_MAP[wkstRaw];
    if (!mapped) throw new RangeError("Invalid RRULE WKST: " + wkstRaw);
    weekStart = mapped;
  }

  let month: number | undefined;
  const monthRaw = tokens.get("BYMONTH");
  if (monthRaw !== undefined) {
    if (!/^\d+$/.test(monthRaw)) throw new RangeError("Invalid RRULE BYMONTH: " + monthRaw);
    month = Number(monthRaw);
  }

  let setPos: Ordinal | undefined;
  const posRaw = tokens.get("BYSETPOS");
  if (posRaw !== undefined) {
    if (!/^-?\d+$/.test(posRaw) || !VALID_ORDINALS.has(Number(posRaw))) {
      throw new RangeError("Unsupported RRULE BYSETPOS: " + posRaw);
    }
    setPos = Number(posRaw) as Ordinal;
  }

  let monthDay: number | undefined;
  let consumedSetPos = false;
  const mdRaw = tokens.get("BYMONTHDAY");
  if (mdRaw !== undefined) {
    if (/^-?\d+$/.test(mdRaw)) {
      const n = Number(mdRaw);
      if (n < -28) throw new RangeError("RFC 5545 BYMONTHDAY below -28 skips short months and differs from clamping: " + mdRaw);
      if (frequency === "monthly" && n >= 29) {
        throw new RangeError("RFC 5545 monthly BYMONTHDAY=" + n + " skips short months and differs from clamping");
      }
      if (frequency === "yearly" && month === 2 && n >= 29) {
        throw new RangeError("RFC 5545 yearly Feb BYMONTHDAY=" + n + " skips non-leap years and differs from clamping");
      }
      if (frequency === "yearly" && month !== undefined && SHORT_MONTHS.has(month) && n === 31) {
        throw new RangeError("RFC 5545 BYMONTHDAY=31 in a 30-day month never matches");
      }
      monthDay = n;
    } else if (setPos === -1 && !tokens.has("BYDAY")) {
      const clamped = parseClampedMonthDayList(mdRaw, frequency, month);
      if (clamped === null) throw new RangeError("Unsupported RRULE BYMONTHDAY list: " + mdRaw);
      monthDay = clamped;
      consumedSetPos = true;
    } else {
      throw new RangeError("Invalid or unsupported RRULE BYMONTHDAY: " + mdRaw);
    }
  }

  let weekdays: Weekday[] | undefined;
  let monthWeekday: MonthWeekday | undefined;
  const byDayRaw = tokens.get("BYDAY");
  if (byDayRaw !== undefined) {
    const items = byDayRaw.split(",");
    if (frequency === "weekly") {
      if (setPos !== undefined) throw new RangeError("BYSETPOS is not supported with weekly BYDAY");
      const wdSet = new Set<Weekday>();
      for (const item of items) {
        const mapped = ICAL_WEEKDAY_MAP[item];
        if (!mapped) throw new RangeError("Invalid weekly BYDAY value: " + item);
        wdSet.add(mapped);
      }
      weekdays = [...wdSet].sort((a, b) => a - b);
    } else if (frequency === "monthly" || frequency === "yearly") {
      if (items.length !== 1) throw new RangeError("Multiple BYDAY entries on monthly/yearly rule are not supported");
      const m = /^([+-]?\d+)?(MO|TU|WE|TH|FR|SA|SU)$/.exec(items[0]!);
      if (!m) throw new RangeError("Invalid BYDAY value: " + items[0]!);
      if (m[1] !== undefined && setPos !== undefined) throw new RangeError("RRULE cannot combine an ordinal BYDAY with BYSETPOS");
      const ordNum = m[1] !== undefined ? Number(m[1]) : setPos;
      if (ordNum === undefined || !VALID_ORDINALS.has(ordNum)) {
        throw new RangeError("Monthly/yearly BYDAY requires an ordinal or BYSETPOS");
      }
      monthWeekday = { nth: ordNum as Ordinal, weekday: ICAL_WEEKDAY_MAP[m[2]!]! };
      consumedSetPos = setPos !== undefined;
    } else {
      throw new RangeError("BYDAY is not supported for daily recurrence");
    }
  } else if (setPos !== undefined && !consumedSetPos) {
    throw new RangeError("BYSETPOS requires BYDAY or a clamped BYMONTHDAY set");
  }

  if (frequency === "yearly" && month === undefined && (monthDay !== undefined || monthWeekday !== undefined)) {
    throw new RangeError("Yearly RRULE with BYDAY or BYMONTHDAY requires BYMONTH");
  }

  const countRaw = tokens.get("COUNT");
  const untilRaw = tokens.get("UNTIL");
  if (countRaw !== undefined && untilRaw !== undefined) throw new RangeError("RRULE cannot specify both COUNT and UNTIL");
  let end: RecurrenceEnd | undefined;
  if (countRaw !== undefined) {
    if (!/^\d+$/.test(countRaw)) throw new RangeError("Invalid RRULE COUNT: " + countRaw);
    end = { count: Number(countRaw) };
  } else if (untilRaw !== undefined) {
    end = { until: parseUntilToken(untilRaw, options?.timeZone) };
  }

  const rule: RecurrenceRule = {
    frequency,
    ...(interval !== undefined ? { interval } : {}),
    ...(weekdays !== undefined ? { weekdays } : {}),
    ...(monthDay !== undefined ? { monthDay } : {}),
    ...(monthWeekday !== undefined ? { monthWeekday } : {}),
    ...(month !== undefined ? { month } : {}),
    ...(weekStart !== undefined ? { weekStart } : {}),
    ...(end !== undefined ? { end } : {}),
  };
  normalizeRule(rule);
  return rule;
}

function enOrdinal(n: number): string {
  if (n === -1) return "last";
  if (n < 0) return enOrdinal(-n) + "-to-last";
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return n + "th";
  const suffix = n % 10 === 1 ? "st" : n % 10 === 2 ? "nd" : n % 10 === 3 ? "rd" : "th";
  return n + suffix;
}

function zhOrdinal(n: number): string {
  return n === -1 ? "最后一个" : n < 0 ? "倒数第 " + -n + " 个" : "第 " + n + " 个";
}

function zhDayPart(d: number): string {
  return d === -1 ? "最后一天" : d < 0 ? "倒数第 " + -d + " 天" : " " + d + " 日";
}

export function describeRecurrence(rule: RecurrenceRule, locale: "zh" | "en", options?: DescribeOptions): string {
  if (options?.start !== undefined && !isDay(options.start)) {
    throw new RangeError("Invalid start day: " + String(options.start));
  }
  const norm = normalizeRule(rule);
  const startParts = options?.start ? parseDayParts(options.start) : undefined;
  const startWd = options?.start ? weekday(options.start) : undefined;
  const isEveryWorkingDay = norm.frequency === "daily" && norm.interval === 1 && norm.onNonWorking === "skip";

  const effWeekdays = norm.weekdays ?? (norm.frequency === "weekly" && startWd !== undefined ? [startWd] : undefined);
  const effMonth = norm.month ?? (norm.frequency === "yearly" ? startParts?.month : undefined);
  const effDay = norm.monthDay ?? (!norm.monthWeekday && (norm.frequency === "monthly" || norm.frequency === "yearly") ? startParts?.day : undefined);

  let text = "";
  if (locale === "zh") {
    if (isEveryWorkingDay) {
      text = "每个工作日";
    } else if (norm.frequency === "daily") {
      text = norm.interval === 1 ? "每天" : "每 " + norm.interval + " 天";
    } else if (norm.frequency === "weekly") {
      const base = norm.interval === 1 ? "每周" : norm.interval === 2 ? "每两周" : "每 " + norm.interval + " 周";
      if (effWeekdays && effWeekdays.length > 0) {
        const list = effWeekdays.map((w) => ZH_WEEKDAYS[w]!).join("、");
        text = norm.interval === 1 ? "每周" + list : base + "的周" + list;
      } else {
        text = base;
      }
    } else if (norm.frequency === "monthly") {
      const base = norm.interval === 1 ? "每月" : "每 " + norm.interval + " 个月";
      text = norm.monthWeekday
        ? base + zhOrdinal(norm.monthWeekday.nth) + "周" + ZH_WEEKDAYS[norm.monthWeekday.weekday]!
        : effDay !== undefined
          ? base + zhDayPart(effDay)
          : base;
    } else {
      const base = norm.interval === 1 ? "每年" : "每 " + norm.interval + " 年";
      const monthPart = effMonth !== undefined ? " " + effMonth + " 月" : "";
      text = norm.monthWeekday
        ? base + monthPart + zhOrdinal(norm.monthWeekday.nth) + "周" + ZH_WEEKDAYS[norm.monthWeekday.weekday]!
        : effDay !== undefined
          ? base + monthPart + zhDayPart(effDay)
          : base + monthPart;
    }

    if (norm.from === "completion") text += "，完成后计算";
    if (!isEveryWorkingDay) {
      if (norm.onNonWorking === "next-working-day") text += "（非工作日顺延）";
      else if (norm.onNonWorking === "previous-working-day") text += "（非工作日提前）";
      else if (norm.onNonWorking === "skip") text += "（跳过非工作日）";
    }
    if (norm.until !== undefined) text += "，截至 " + norm.until;
    else if (norm.count !== undefined) text += "，共 " + norm.count + " 次";
    return text;
  }

  if (isEveryWorkingDay) {
    text = "Every working day";
  } else if (norm.frequency === "daily") {
    text = norm.interval === 1 ? "Every day" : "Every " + norm.interval + " days";
  } else if (norm.frequency === "weekly") {
    const base = norm.interval === 1 ? "Every week" : "Every " + norm.interval + " weeks";
    text = effWeekdays && effWeekdays.length > 0 ? base + " on " + effWeekdays.map((w) => EN_WEEKDAYS_SHORT[w]!).join(", ") : base;
  } else if (norm.frequency === "monthly") {
    const base = norm.interval === 1 ? "Every month" : "Every " + norm.interval + " months";
    if (norm.monthWeekday) {
      text = base + " on the " + enOrdinal(norm.monthWeekday.nth) + " " + EN_WEEKDAYS_FULL[norm.monthWeekday.weekday]!;
    } else if (effDay !== undefined) {
      text = effDay === -1 ? base + " on the last day" : effDay < 0 ? base + " on the " + enOrdinal(effDay) + " day" : base + " on day " + effDay;
    } else {
      text = base;
    }
  } else {
    const base = norm.interval === 1 ? "Every year" : "Every " + norm.interval + " years";
    const monthName = effMonth !== undefined ? EN_MONTHS[effMonth]! : undefined;
    if (norm.monthWeekday) {
      text =
        base +
        " on the " +
        enOrdinal(norm.monthWeekday.nth) +
        " " +
        EN_WEEKDAYS_FULL[norm.monthWeekday.weekday]! +
        (monthName ? " of " + monthName : "");
    } else if (effDay !== undefined) {
      const dayText =
        effDay === -1
          ? "the last day"
          : effDay < 0
            ? "the " + enOrdinal(effDay) + " day"
            : monthName
              ? monthName + " " + effDay
              : "day " + effDay;
      text = monthName && effDay < 0 ? base + " on " + dayText + " of " + monthName : base + " on " + dayText;
    } else {
      text = monthName ? base + " in " + monthName : base;
    }
  }

  if (norm.from === "completion") text += ", after completion";
  if (!isEveryWorkingDay) {
    if (norm.onNonWorking === "next-working-day") text += " (next working day)";
    else if (norm.onNonWorking === "previous-working-day") text += " (previous working day)";
    else if (norm.onNonWorking === "skip") text += " (skip non-working days)";
  }
  if (norm.until !== undefined) text += ", until " + norm.until;
  else if (norm.count !== undefined) text += ", " + norm.count + (norm.count === 1 ? " time" : " times");
  return text;
}
