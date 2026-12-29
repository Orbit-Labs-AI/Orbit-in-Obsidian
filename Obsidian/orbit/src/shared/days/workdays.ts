import { isDay } from "../day.ts";
import type { Day, Weekday } from "../day.ts";
import { CN_HOLIDAY_TABLES } from "./holidays-cn.ts";
import type { HolidayEntry, HolidayYearTable } from "./holidays-cn.ts";
import { dayToIndex, indexToDay, parseDayParts, weekdayFromIndex } from "./time.ts";

export interface WorkCalendarOverrides {
  readonly off?: readonly Day[];
  readonly work?: readonly Day[];
}

export interface WorkCalendarOptions {
  readonly region?: string;
  readonly weekend?: readonly Weekday[];
  readonly overrides?: WorkCalendarOverrides;
  readonly tables?: Readonly<Record<number, HolidayYearTable>>;
  readonly expectsHolidayTable?: boolean;
}

export type DayWorkReason =
  | "workspace-work"
  | "workspace-off"
  | "holiday"
  | "adjusted-workday"
  | "weekday"
  | "weekend";

export interface HolidayLabel {
  readonly nameZh: string;
  readonly nameEn: string;
}

export interface WorkDayStatus {
  readonly day: Day;
  readonly working: boolean;
  readonly reason: DayWorkReason;
  readonly holiday?: HolidayLabel;
  readonly holidayTableMissing: boolean;
  readonly missingYears: readonly number[];
}

export interface WorkingDayResult {
  readonly day: Day;
  readonly missingYears: readonly number[];
}

export interface WorkingDayCount {
  readonly count: number;
  readonly missingYears: readonly number[];
}

export interface WorkCalendar {
  readonly region: string;
  readonly weekend: readonly Weekday[];
  readonly publishedYears: readonly number[];
  readonly lastExceptionYear: number;
  readonly expectsHolidayTable: boolean;
  readonly hasHolidayTable: (year: number) => boolean;
  readonly tableForYear: (year: number) => HolidayYearTable | undefined;
  readonly isWorkingIndex: (index: number) => boolean;
  readonly missingYearsInSpan: (fromYear: number, toYear: number) => readonly number[];
  readonly missingYearsForSpan: (fromIdx: number, toIdx: number) => readonly number[];
  readonly statusOfDay: (day: Day) => WorkDayStatus;
}

const FRI_SAT_REGIONS = new Set(["BH", "DZ", "EG", "IL", "IQ", "JO", "KW", "LY", "OM", "QA", "SA", "SD", "SY", "YE"]);
const FRI_ONLY_REGIONS = new Set(["AF", "IR"]);

function defaultWeekendForRegion(region: string): readonly Weekday[] {
  if (FRI_SAT_REGIONS.has(region)) return [5, 6];
  if (FRI_ONLY_REGIONS.has(region)) return [5];
  return [6, 7];
}

function normalizeWeekend(days: readonly Weekday[]): readonly Weekday[] {
  const unique = new Set<Weekday>();
  for (const wd of days) {
    if (!Number.isSafeInteger(wd) || wd < 1 || wd > 7) throw new RangeError("Invalid weekday in weekend rule: " + String(wd));
    unique.add(wd);
  }
  if (unique.size >= 7) throw new RangeError("Weekend rule must leave at least one working weekday");
  return [...unique].sort((a, b) => a - b);
}

function assertValidTable(year: number, table: HolidayYearTable): void {
  if (!Number.isSafeInteger(year) || year < 1 || year > 9999 || table.year !== year) {
    throw new RangeError("Holiday table year mismatch: " + String(year));
  }
  const seenHoliday = new Set<Day>();
  for (const entry of table.holidays) {
    if (!isDay(entry.day)) throw new RangeError("Invalid holiday day: " + String(entry.day));
    seenHoliday.add(entry.day);
  }
  for (const entry of table.workdays) {
    if (!isDay(entry.day)) throw new RangeError("Invalid adjusted workday: " + String(entry.day));
    if (seenHoliday.has(entry.day)) throw new RangeError("Day cannot be both holiday and adjusted workday: " + entry.day);
  }
}

export function createWorkCalendar(options: WorkCalendarOptions = {}): WorkCalendar {
  const region = (options.region ?? "CN").trim().toUpperCase();
  if (region.length === 0) throw new RangeError("Region must not be empty");
  const weekend = normalizeWeekend(options.weekend ?? defaultWeekendForRegion(region));
  const weekendMask = new Uint8Array(8);
  for (const wd of weekend) weekendMask[wd] = 1;

  const tables = new Map<number, HolidayYearTable>();
  const holidaysByIdx = new Map<number, HolidayEntry>();
  const workdaysByIdx = new Map<number, HolidayEntry>();

  const loadTable = (year: number, table: HolidayYearTable) => {
    assertValidTable(year, table);
    const prev = tables.get(year);
    if (prev) {
      for (const e of prev.holidays) holidaysByIdx.delete(dayToIndex(e.day));
      for (const e of prev.workdays) workdaysByIdx.delete(dayToIndex(e.day));
    }
    tables.set(year, table);
    for (const e of table.holidays) holidaysByIdx.set(dayToIndex(e.day), e);
    for (const e of table.workdays) workdaysByIdx.set(dayToIndex(e.day), e);
  };

  if (region === "CN") {
    for (const [key, tbl] of Object.entries(CN_HOLIDAY_TABLES)) if (tbl) loadTable(Number(key), tbl);
  }
  if (options.tables) {
    for (const [key, tbl] of Object.entries(options.tables)) if (tbl) loadTable(Number(key), tbl);
  }

  const publishedYears = [...tables.keys()].sort((a, b) => a - b);
  let lastExceptionYear = publishedYears.at(-1) ?? 0;
  const overrideOff = new Set<number>();
  const overrideWork = new Set<number>();
  for (const d of options.overrides?.off ?? []) {
    if (!isDay(d)) throw new RangeError("Invalid override off day: " + String(d));
    lastExceptionYear = Math.max(lastExceptionYear, parseDayParts(d).year);
    overrideOff.add(dayToIndex(d));
  }
  for (const d of options.overrides?.work ?? []) {
    if (!isDay(d)) throw new RangeError("Invalid override work day: " + String(d));
    const idx = dayToIndex(d);
    if (overrideOff.has(idx)) throw new RangeError("Workspace override conflict on day: " + d);
    lastExceptionYear = Math.max(lastExceptionYear, parseDayParts(d).year);
    overrideWork.add(idx);
  }

  const expectsHolidayTable = options.expectsHolidayTable ?? region === "CN";

  const isWorkingIndex = (index: number): boolean => {
    if (overrideWork.has(index)) return true;
    if (overrideOff.has(index)) return false;
    if (holidaysByIdx.has(index)) return false;
    if (workdaysByIdx.has(index)) return true;
    return weekendMask[weekdayFromIndex(index)] === 0;
  };

  const missingYearsInSpan = (fromYear: number, toYear: number): readonly number[] => {
    if (!expectsHolidayTable) return [];
    const lo = Math.min(fromYear, toYear), hi = Math.max(fromYear, toYear);
    const missing: number[] = [];
    for (let y = lo; y <= hi; y++) if (!tables.has(y)) missing.push(y);
    return missing;
  };

  const missingYearsForSpan = (fromIdx: number, toIdx: number): readonly number[] => {
    if (!expectsHolidayTable) return [];
    const lo = Math.min(fromIdx, toIdx), hi = Math.max(fromIdx, toIdx);
    const loYear = parseDayParts(indexToDay(lo)).year;
    const hiParts = parseDayParts(indexToDay(hi));
    const missing: number[] = [];
    for (let y = loYear; y <= hiParts.year; y++) if (!tables.has(y)) missing.push(y);
    if (hiParts.month === 12 && hiParts.day >= 29 && hiParts.year < 9999 && !tables.has(hiParts.year + 1)) {
      missing.push(hiParts.year + 1);
    }
    return missing;
  };

  const statusOfDay = (day: Day): WorkDayStatus => {
    const idx = dayToIndex(day);
    const missingYears = missingYearsForSpan(idx, idx);
    const holidayTableMissing = missingYears.length > 0;
    if (overrideWork.has(idx)) return { day, working: true, reason: "workspace-work", holidayTableMissing, missingYears };
    if (overrideOff.has(idx)) return { day, working: false, reason: "workspace-off", holidayTableMissing, missingYears };
    const hol = holidaysByIdx.get(idx);
    if (hol) {
      return { day, working: false, reason: "holiday", holiday: { nameZh: hol.nameZh, nameEn: hol.nameEn }, holidayTableMissing, missingYears };
    }
    const adj = workdaysByIdx.get(idx);
    if (adj) {
      return { day, working: true, reason: "adjusted-workday", holiday: { nameZh: adj.nameZh, nameEn: adj.nameEn }, holidayTableMissing, missingYears };
    }
    const isWknd = weekendMask[weekdayFromIndex(idx)] === 1;
    return { day, working: !isWknd, reason: isWknd ? "weekend" : "weekday", holidayTableMissing, missingYears };
  };

  return {
    region,
    weekend,
    publishedYears,
    lastExceptionYear,
    expectsHolidayTable,
    hasHolidayTable: (year: number) => tables.has(year),
    tableForYear: (year: number) => tables.get(year),
    isWorkingIndex,
    missingYearsInSpan,
    missingYearsForSpan,
    statusOfDay,
  };
}

export const CN_WORK_CALENDAR: WorkCalendar = createWorkCalendar({ region: "CN" });

export function workDayStatus(day: Day, calendar: WorkCalendar = CN_WORK_CALENDAR): WorkDayStatus {
  return calendar.statusOfDay(day);
}

export function nextWorkingDay(
  day: Day,
  calendar: WorkCalendar = CN_WORK_CALENDAR,
  options?: { readonly inclusive?: boolean },
): WorkingDayResult {
  const first = dayToIndex(day) + (options?.inclusive ? 0 : 1);
  let cur = first;
  while (!calendar.isWorkingIndex(cur)) cur++;
  return { day: indexToDay(cur), missingYears: calendar.missingYearsForSpan(first, cur) };
}

export function previousWorkingDay(
  day: Day,
  calendar: WorkCalendar = CN_WORK_CALENDAR,
  options?: { readonly inclusive?: boolean },
): WorkingDayResult {
  const first = dayToIndex(day) - (options?.inclusive ? 0 : 1);
  let cur = first;
  while (!calendar.isWorkingIndex(cur)) cur--;
  return { day: indexToDay(cur), missingYears: calendar.missingYearsForSpan(cur, first) };
}

export function addWorkingDays(
  day: Day,
  count: number,
  calendar: WorkCalendar = CN_WORK_CALENDAR,
): WorkingDayResult {
  if (!Number.isSafeInteger(count)) throw new RangeError("Expected a whole number of working days");
  const startIdx = dayToIndex(day);
  if (count === 0) return { day, missingYears: calendar.missingYearsForSpan(startIdx, startIdx) };
  const step = count > 0 ? 1 : -1;
  let remaining = Math.abs(count);
  let cur = startIdx;
  while (remaining > 0) {
    cur += step;
    if (calendar.isWorkingIndex(cur)) remaining--;
  }
  return { day: indexToDay(cur), missingYears: calendar.missingYearsForSpan(startIdx + step, cur) };
}

export function countWorkingDays(
  from: Day,
  to: Day,
  calendar: WorkCalendar = CN_WORK_CALENDAR,
  options?: { readonly inclusive?: boolean },
): WorkingDayCount {
  const fromIdx = dayToIndex(from), toIdx = dayToIndex(to);
  if (options?.inclusive ?? true) {
    if (fromIdx > toIdx) return { count: 0, missingYears: [] };
    let count = 0;
    for (let idx = fromIdx; idx <= toIdx; idx++) if (calendar.isWorkingIndex(idx)) count++;
    return { count, missingYears: calendar.missingYearsForSpan(fromIdx, toIdx) };
  }
  if (fromIdx === toIdx) return { count: 0, missingYears: [] };
  const sign = toIdx > fromIdx ? 1 : -1;
  const lo = Math.min(fromIdx, toIdx), hi = Math.max(fromIdx, toIdx);
  let count = 0;
  for (let idx = lo + 1; idx <= hi; idx++) if (calendar.isWorkingIndex(idx)) count++;
  return { count: sign * count, missingYears: calendar.missingYearsForSpan(lo + 1, hi) };
}

export function workingDayStepper(calendar: WorkCalendar = CN_WORK_CALENDAR): (day: Day, offset: number) => WorkingDayResult {
  return (day: Day, offset: number): WorkingDayResult => {
    const base = nextWorkingDay(day, calendar, { inclusive: true });
    if (offset === 0) return base;
    const moved = addWorkingDays(base.day, offset, calendar);
    if (base.missingYears.length === 0) return moved;
    if (moved.missingYears.length === 0) return { day: moved.day, missingYears: base.missingYears };
    return { day: moved.day, missingYears: [...new Set([...base.missingYears, ...moved.missingYears])].sort((a, b) => a - b) };
  };
}
