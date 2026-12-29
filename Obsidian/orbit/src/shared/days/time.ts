import { compare, isDay } from "../day.ts";
import type { Day, Weekday } from "../day.ts";

export type Moment = number;

export interface LocalTime {
  readonly hour: number;
  readonly minute: number;
}

export interface DayParts {
  readonly year: number;
  readonly month: number;
  readonly day: number;
}

export interface LocalParts extends DayParts {
  readonly date: Day;
  readonly hour: number;
  readonly minute: number;
  readonly second: number;
}

interface OffsetSegment {
  readonly startUtc: number;
  readonly endUtc: number;
  readonly offsetMs: number;
}

const DAY_MS = 86_400_000;
const EPOCH_0001_MS = Date.parse("0001-01-01T00:00:00.000Z");
const EPOCH_9999_MS = Date.parse("9999-12-31T23:59:59.999Z");
const MOMENT_RE = /^(\d{4})-(\d{2})-(\d{2})[Tt](\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?([Zz]|([+-])(\d{2}):(\d{2}))$/;
const formatterCache = new Map<string, Intl.DateTimeFormat>();
const yearSegmentCache = new Map<string, readonly OffsetSegment[]>();
const MAX_YEAR_CACHE = 512;

function getFormatter(timeZone: string): Intl.DateTimeFormat {
  let fmt = formatterCache.get(timeZone);
  if (fmt) return fmt;
  if (typeof timeZone !== "string" || timeZone.length === 0) throw new RangeError("Invalid time zone");
  try {
    fmt = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    });
  } catch {
    throw new RangeError("Invalid time zone: " + timeZone);
  }
  formatterCache.set(timeZone, fmt);
  return fmt;
}

const pad = (n: number, len = 2): string => String(n).padStart(len, "0");

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function daysInMonth(year: number, month: number): number {
  if (!Number.isSafeInteger(year) || year < 1 || year > 9999) throw new RangeError("Year out of range");
  if (!Number.isSafeInteger(month) || month < 1 || month > 12) throw new RangeError("Month out of range");
  if (month === 2) return isLeapYear(year) ? 29 : 28;
  return month === 4 || month === 6 || month === 9 || month === 11 ? 30 : 31;
}

function digit(text: string, index: number): number {
  const code = text.charCodeAt(index) - 48;
  return code >= 0 && code <= 9 ? code : -1;
}

export function parseDayParts(day: Day): DayParts {
  if (typeof day !== "string" || day.length !== 10 || day.charCodeAt(4) !== 45 || day.charCodeAt(7) !== 45) {
    throw new RangeError("Invalid calendar day: " + String(day));
  }
  const y0 = digit(day, 0), y1 = digit(day, 1), y2 = digit(day, 2), y3 = digit(day, 3);
  const m0 = digit(day, 5), m1 = digit(day, 6), d0 = digit(day, 8), d1 = digit(day, 9);
  if ((y0 | y1 | y2 | y3 | m0 | m1 | d0 | d1) < 0) throw new RangeError("Invalid calendar day: " + day);
  const year = y0 * 1000 + y1 * 100 + y2 * 10 + y3;
  const month = m0 * 10 + m1;
  const d = d0 * 10 + d1;
  if (year < 1 || month < 1 || month > 12 || d < 1 || d > daysInMonth(year, month)) {
    throw new RangeError("Invalid calendar day: " + day);
  }
  return { year, month, day: d };
}

export function formatDayParts(year: number, month: number, day: number): Day {
  if (
    !Number.isSafeInteger(year) || year < 1 || year > 9999 ||
    !Number.isSafeInteger(month) || month < 1 || month > 12 ||
    !Number.isSafeInteger(day) || day < 1 || day > daysInMonth(year, month)
  ) {
    throw new RangeError("Invalid calendar day parts");
  }
  return pad(year, 4) + "-" + pad(month) + "-" + pad(day);
}

function civilToIndex(year: number, month: number, day: number): number {
  const y = year - (month <= 2 ? 1 : 0);
  const era = Math.floor(y / 400);
  const yoe = y - era * 400;
  const doy = Math.floor((153 * (month + (month > 2 ? -3 : 9)) + 2) / 5) + day - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}

export function dayToIndex(day: Day): number {
  const p = parseDayParts(day);
  return civilToIndex(p.year, p.month, p.day);
}

export function indexToDay(index: number): Day {
  if (!Number.isSafeInteger(index)) throw new RangeError("Invalid day index");
  const z = index + 719468;
  const era = Math.floor(z / 146097);
  const doe = z - era * 146097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const d = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const m = mp + (mp < 10 ? 3 : -9);
  return formatDayParts(yoe + era * 400 + (m <= 2 ? 1 : 0), m, d);
}

export function weekdayFromIndex(index: number): Weekday {
  return ((((index + 3) % 7) + 7) % 7 + 1) as Weekday;
}

export function isMoment(value: unknown): value is Moment {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= EPOCH_0001_MS && value <= EPOCH_9999_MS;
}

function assertMoment(moment: Moment): void {
  if (!isMoment(moment)) throw new RangeError("Invalid moment: " + String(moment));
}

export function parseMoment(text: string): Moment {
  if (typeof text !== "string") throw new RangeError("Moment must be a string");
  const match = MOMENT_RE.exec(text);
  if (!match) throw new RangeError("Invalid RFC 3339 moment: " + text);
  const year = Number(match[1]), month = Number(match[2]), day = Number(match[3]);
  const hour = Number(match[4]), minute = Number(match[5]), second = Number(match[6]);
  if (year < 1 || month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month) || hour > 23 || minute > 59 || second > 59) {
    throw new RangeError("Invalid calendar time in moment: " + text);
  }
  const fracRaw = match[7] ?? "";
  const ms = fracRaw.length === 0 ? 0 : Number(fracRaw.slice(0, 3).padEnd(3, "0"));
  let offsetMs = 0;
  if (match[8] !== "Z" && match[8] !== "z") {
    const offH = Number(match[10]), offM = Number(match[11]);
    if (offH > 23 || offM > 59) throw new RangeError("Invalid timezone offset in moment: " + text);
    offsetMs = (match[9] === "-" ? -1 : 1) * (offH * 60 + offM) * 60_000;
  }
  const utcMs = civilToIndex(year, month, day) * DAY_MS + ((hour * 60 + minute) * 60 + second) * 1000 + ms - offsetMs;
  assertMoment(utcMs);
  return utcMs;
}

export function formatMoment(moment: Moment): string {
  assertMoment(moment);
  const totalDays = Math.floor(moment / DAY_MS);
  const msInDay = moment - totalDays * DAY_MS;
  const ms = msInDay % 1000;
  const totalSec = (msInDay - ms) / 1000;
  const second = totalSec % 60;
  const totalMin = (totalSec - second) / 60;
  const minute = totalMin % 60;
  const hour = (totalMin - minute) / 60;
  const base = indexToDay(totalDays) + "T" + pad(hour) + ":" + pad(minute) + ":" + pad(second);
  return ms === 0 ? base + "Z" : base + "." + pad(ms, 3) + "Z";
}

export function isTimeZone(value: unknown): value is string {
  if (typeof value !== "string" || value.length === 0) return false;
  try {
    getFormatter(value);
    return true;
  } catch {
    return false;
  }
}

function intlLocalParts(moment: Moment, timeZone: string): LocalParts {
  let year = 0, month = 0, day = 0, hour = 0, minute = 0, second = 0;
  for (const p of getFormatter(timeZone).formatToParts(new Date(moment))) {
    if (p.type === "year") year = Number(p.value);
    else if (p.type === "month") month = Number(p.value);
    else if (p.type === "day") day = Number(p.value);
    else if (p.type === "hour") hour = Number(p.value);
    else if (p.type === "minute") minute = Number(p.value);
    else if (p.type === "second") second = Number(p.value);
  }
  if (hour === 24) hour = 0;
  return { date: formatDayParts(year, month, day), year, month, day, hour, minute, second };
}

function intlOffsetMs(utcMs: number, timeZone: string): number {
  const secUtc = Math.floor(utcMs / 1000) * 1000;
  const p = intlLocalParts(secUtc, timeZone);
  return civilToIndex(p.year, p.month, p.day) * DAY_MS + ((p.hour * 60 + p.minute) * 60 + p.second) * 1000 - secUtc;
}

function findTransition(lo: number, hi: number, loOff: number, timeZone: string): number {
  while (lo + 1000 < hi) {
    const mid = Math.floor((lo + hi) / 2000) * 1000;
    if (intlOffsetMs(mid, timeZone) === loOff) lo = mid;
    else hi = mid;
  }
  return hi;
}

function getYearSegments(timeZone: string, year: number): readonly OffsetSegment[] {
  const key = timeZone + "|" + year;
  const cached = yearSegmentCache.get(key);
  if (cached) return cached;

  const startUtc = Math.max(EPOCH_0001_MS, (civilToIndex(year, 1, 1) - 2) * DAY_MS);
  const endUtc = Math.min(Math.floor(EPOCH_9999_MS / 1000) * 1000, (civilToIndex(year, 12, 31) + 3) * DAY_MS);
  const segments: OffsetSegment[] = [];
  let segStart = startUtc, prevTime = startUtc, prevOff = intlOffsetMs(startUtc, timeZone);

  for (let t = startUtc + 10 * DAY_MS; ; t += 10 * DAY_MS) {
    const probe = t >= endUtc ? endUtc : t;
    const off = intlOffsetMs(probe, timeZone);
    if (off !== prevOff) {
      const transition = findTransition(prevTime, probe, prevOff, timeZone);
      segments.push({ startUtc: segStart, endUtc: transition, offsetMs: prevOff });
      segStart = transition;
      prevOff = intlOffsetMs(transition, timeZone);
    }
    prevTime = probe;
    if (probe === endUtc) break;
  }
  segments.push({ startUtc: segStart, endUtc: endUtc + 1000, offsetMs: prevOff });

  if (yearSegmentCache.size >= MAX_YEAR_CACHE) yearSegmentCache.clear();
  yearSegmentCache.set(key, segments);
  return segments;
}

export function localPartsAt(moment: Moment, timeZone: string): LocalParts {
  assertMoment(moment);
  getFormatter(timeZone);
  const approxYear = Number(indexToDay(Math.floor(moment / DAY_MS)).slice(0, 4));
  const seg = getYearSegments(timeZone, approxYear).find((s) => moment >= s.startUtc && moment < s.endUtc);
  if (!seg) return intlLocalParts(moment, timeZone);
  const wallMs = moment + seg.offsetMs;
  const totalDays = Math.floor(wallMs / DAY_MS);
  const date = indexToDay(totalDays);
  const parts = parseDayParts(date);
  const totalSec = Math.floor((wallMs - totalDays * DAY_MS) / 1000);
  const second = totalSec % 60;
  const totalMin = (totalSec - second) / 60;
  return {
    date,
    year: parts.year,
    month: parts.month,
    day: parts.day,
    hour: (totalMin - (totalMin % 60)) / 60,
    minute: totalMin % 60,
    second,
  };
}

export function dayAt(moment: Moment, timeZone: string): Day {
  return localPartsAt(moment, timeZone).date;
}

export function localMoment(day: Day, hour: number, minute: number, timeZone: string): Moment {
  const parts = parseDayParts(day);
  if (!Number.isSafeInteger(hour) || hour < 0 || hour > 23) throw new RangeError("Hour out of range");
  if (!Number.isSafeInteger(minute) || minute < 0 || minute > 59) throw new RangeError("Minute out of range");
  getFormatter(timeZone);
  const targetWallMs = civilToIndex(parts.year, parts.month, parts.day) * DAY_MS + (hour * 60 + minute) * 60_000;
  if (timeZone === "UTC" || timeZone === "Etc/UTC" || timeZone === "GMT") {
    assertMoment(targetWallMs);
    return targetWallMs;
  }

  let earliestExact = Infinity;
  let gapNextUtc = Infinity;
  for (const s of getYearSegments(timeZone, parts.year)) {
    const cand = targetWallMs - s.offsetMs;
    if (cand >= s.startUtc && cand < s.endUtc) {
      if (cand < earliestExact) earliestExact = cand;
    } else if (s.startUtc + s.offsetMs >= targetWallMs && s.startUtc < gapNextUtc) {
      gapNextUtc = s.startUtc;
    }
  }

  const chosen = Number.isFinite(earliestExact) ? earliestExact : gapNextUtc;
  if (!Number.isFinite(chosen)) throw new RangeError("Unable to resolve local moment");
  assertMoment(chosen);
  return chosen;
}

export function startOfDay(day: Day, timeZone: string): Moment {
  return localMoment(day, 0, 0, timeZone);
}

export function isDayOverdue(due: Day, now: Moment, timeZone: string): boolean {
  if (!isDay(due)) throw new RangeError("Invalid due day: " + String(due));
  return compare(dayAt(now, timeZone), due) > 0;
}
