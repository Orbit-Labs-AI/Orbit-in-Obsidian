import { PRODUCT_NAME } from "../../../kernel/brand.ts";
import { addDays, daysBetween, isDay } from "../../../shared/day.ts";
import type { Day } from "../../../shared/day.ts";
import { expandRecurrence, normalizeRule, type RecurrenceRule } from "../../../shared/days/recurrence.ts";
import { indexToDay, isMoment, parseDayParts } from "../../../shared/days/time.ts";
import type { Moment } from "../../../shared/days/time.ts";

export type CalendarEntryKind = "task" | "vote" | "revisit";
export type CalendarEntryStatus = "confirmed" | "tentative" | "cancelled";

export interface CalendarAlarm {
  readonly triggerBeforeMinutes: number;
  readonly description?: string;
}

interface CalendarEntryBase {
  readonly id: string;
  readonly kind: CalendarEntryKind;
  readonly title: string;
  readonly description?: string;
  readonly location?: string;
  readonly url?: string;
  readonly categories?: readonly string[];
  readonly sequence?: number;
  readonly status?: CalendarEntryStatus;
  readonly updatedAt?: Moment;
  readonly recurrence?: RecurrenceRule;
  readonly alarms?: readonly CalendarAlarm[];
  readonly busy?: boolean;
}

export interface WholeDayCalendarEntry extends CalendarEntryBase {
  readonly allDay: true;
  readonly day: Day;
  readonly endDay?: Day;
}

export interface TimedCalendarEntry extends CalendarEntryBase {
  readonly allDay: false;
  readonly at: Moment;
  readonly endAt?: Moment;
}

export type CalendarEntry = WholeDayCalendarEntry | TimedCalendarEntry;

export interface ICalendarOptions {
  readonly generatedAt: Moment;
  readonly uidDomain?: string;
  readonly prodId?: string;
  readonly calendarName?: string;
  readonly method?: "PUBLISH" | "CANCEL";
}

const DEFAULT_PROD_ID = `-//Orbit Labs//${PRODUCT_NAME}//EN`;
const DEFAULT_DOMAIN = "orbit.local";
const KIND_CATEGORY: Readonly<Record<CalendarEntryKind, string>> = {
  task: "Task",
  vote: "Vote",
  revisit: "Revisit",
};
const encoder = new TextEncoder();

function pad2(n: number): string {
  return n < 10 ? "0" + n : String(n);
}

function formatBasicDay(day: Day): string {
  if (!isDay(day)) throw new RangeError("Invalid calendar day: " + String(day));
  return day.slice(0, 4) + day.slice(5, 7) + day.slice(8, 10);
}

function formatUtcDateTime(moment: Moment): string {
  if (!isMoment(moment)) throw new RangeError("Invalid moment: " + String(moment));
  const totalDays = Math.floor(moment / 86_400_000);
  const msInDay = moment - totalDays * 86_400_000;
  const day = indexToDay(totalDays);
  const totalSec = Math.floor(msInDay / 1000);
  const second = totalSec % 60;
  const totalMin = (totalSec - second) / 60;
  const minute = totalMin % 60;
  const hour = (totalMin - minute) / 60;
  return formatBasicDay(day) + "T" + pad2(hour) + pad2(minute) + pad2(second) + "Z";
}

function stripControls(text: string): string {
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code === 0x09 || code === 0x0a || code === 0x0d || (code >= 0x20 && code !== 0x7f)) {
      out += text[i]!;
    }
  }
  return out;
}

function assertHeaderToken(value: string, label: string): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new RangeError(label + " must be a non-empty string");
  }
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) {
      throw new RangeError(label + " contains disallowed control characters");
    }
  }
  return value;
}

export function stableUid(id: string, domain: string = DEFAULT_DOMAIN): string {
  if (typeof id !== "string" || id.length === 0) {
    throw new RangeError("Calendar entry id must be a non-empty string");
  }
  const cleanDomain = assertHeaderToken(domain, "uidDomain");
  if (/[\s@]/.test(cleanDomain)) {
    throw new RangeError("uidDomain must not contain whitespace or '@'");
  }
  const bytes = encoder.encode(id);
  let local = "";
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i]!;
    const isSafe =
      (b >= 0x30 && b <= 0x39) ||
      (b >= 0x41 && b <= 0x5a) ||
      (b >= 0x61 && b <= 0x7a) ||
      b === 0x2d ||
      b === 0x2e;
    if (isSafe) {
      local += String.fromCharCode(b);
    } else {
      local += "_" + b.toString(16).toUpperCase().padStart(2, "0");
    }
  }
  return local + "@" + cleanDomain;
}

export function escapeICalText(text: string): string {
  const cleaned = stripControls(text).replace(/\r\n?/g, "\n");
  let out = "";
  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i]!;
    if (ch === "\\") out += "\\\\";
    else if (ch === ";") out += "\\;";
    else if (ch === ",") out += "\\,";
    else if (ch === "\n") out += "\\n";
    else out += ch;
  }
  return out;
}

export function unescapeICalText(text: string): string {
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (ch === "\\" && i + 1 < text.length) {
      const next = text[i + 1]!;
      if (next === "n" || next === "N") {
        out += "\n";
        i++;
        continue;
      }
      if (next === "\\" || next === ";" || next === ",") {
        out += next;
        i++;
        continue;
      }
    }
    out += ch;
  }
  return out;
}

function utf8ByteLength(codePoint: number): number {
  if (codePoint <= 0x7f) return 1;
  if (codePoint <= 0x7ff) return 2;
  if (codePoint <= 0xffff) return 3;
  return 4;
}

export function foldLine(line: string, maxOctets: number = 75): string {
  if (!Number.isSafeInteger(maxOctets) || maxOctets < 5) {
    throw new RangeError("maxOctets must be an integer >= 5");
  }
  let out = "";
  let currentBytes = 0;
  for (const ch of line) {
    const bytes = utf8ByteLength(ch.codePointAt(0)!);
    if (currentBytes > 0 && currentBytes + bytes > maxOctets) {
      out += "\r\n " + ch;
      currentBytes = 1 + bytes;
    } else {
      out += ch;
      currentBytes += bytes;
    }
  }
  return out;
}

export function unfoldLines(ics: string): string[] {
  const unfolded = ics.replace(/\r\n[ \t]/g, "");
  const raw = unfolded.split("\r\n");
  if (raw.length > 0 && raw[raw.length - 1] === "") raw.pop();
  return raw;
}

function formatTriggerDuration(minutes: number): string {
  if (!Number.isSafeInteger(minutes) || minutes < 0) {
    throw new RangeError("Alarm triggerBeforeMinutes must be a non-negative integer");
  }
  if (minutes === 0) return "PT0M";
  const days = Math.floor(minutes / 1440);
  const remAfterDays = minutes % 1440;
  const hours = Math.floor(remAfterDays / 60);
  const mins = remAfterDays % 60;
  let out = "-P";
  if (days > 0) out += days + "D";
  if (hours > 0 || mins > 0) {
    out += "T";
    if (hours > 0) out += hours + "H";
    if (mins > 0) out += mins + "M";
  }
  return out;
}

const weekdays = ["", "MO", "TU", "WE", "TH", "FR", "SA", "SU"];

function datesOf(entry: CalendarEntry): { start: Day; more?: string } {
  const start = entry.allDay ? entry.day : indexToDay(Math.floor(entry.at / 86_400_000));
  if (!entry.recurrence) return { start };
  const rule = normalizeRule(entry.recurrence), { day, month } = parseDayParts(start);
  const monthDay = rule.monthDay ?? day;
  const byDate = !rule.monthWeekday && (rule.frequency === "monthly" || rule.frequency === "yearly");
  if (rule.from === "completion" || rule.onNonWorking !== "none" || rule.onMissed !== "skip-to-next"
      || byDate && (monthDay < 0 || monthDay > 28)) {
    const until = rule.frequency === "yearly" ? addDays(start, 365 * 4 + 2) : addDays(start, 370);
    const { occurrences } = expandRecurrence(start, entry.recurrence, { to: until, maxCount: 400 });
    const [first, ...rest] = occurrences;
    if (!first) return { start };
    const time = entry.allDay ? "" : formatUtcDateTime(entry.at).slice(8);
    const more = rest.map(one => formatBasicDay(one.effective) + time).join(",");
    return { start: first.effective, ...(more && { more: (entry.allDay ? "RDATE;VALUE=DATE:" : "RDATE:") + more }) };
  }

  const parts = ["FREQ=" + rule.frequency.toUpperCase()];
  if (rule.interval !== 1) parts.push("INTERVAL=" + rule.interval);
  if (rule.frequency === "yearly") parts.push("BYMONTH=" + (rule.month ?? month));
  if (rule.weekdays) parts.push("BYDAY=" + rule.weekdays.map(d => weekdays[d]).join(","));
  if (rule.monthWeekday) parts.push("BYDAY=" + rule.monthWeekday.nth + weekdays[rule.monthWeekday.weekday]);
  if (byDate) parts.push("BYMONTHDAY=" + monthDay);
  if (rule.count !== undefined) parts.push("COUNT=" + rule.count);
  if (rule.until) parts.push("UNTIL=" + formatBasicDay(rule.until) + (entry.allDay ? "" : "T235959Z"));
  if (rule.weekStart !== 1) parts.push("WKST=" + weekdays[rule.weekStart]);
  return { start, more: "RRULE:" + parts.join(";") };
}

export function toICalendar(entries: readonly CalendarEntry[], options: ICalendarOptions): string {
  if (!isMoment(options.generatedAt)) {
    throw new RangeError("generatedAt must be a valid moment");
  }
  const prodId = assertHeaderToken(options.prodId ?? DEFAULT_PROD_ID, "prodId");
  const domain = assertHeaderToken(options.uidDomain ?? DEFAULT_DOMAIN, "uidDomain");
  const method = options.method ?? "PUBLISH";
  if (method !== "PUBLISH" && method !== "CANCEL") {
    throw new RangeError("Unsupported iCalendar method: " + String(method));
  }
  const dtStamp = formatUtcDateTime(options.generatedAt);

  const seenIds = new Set<string>();
  const keyed = entries.map((entry) => {
    if (seenIds.has(entry.id)) {
      throw new RangeError("Duplicate calendar entry id: " + entry.id);
    }
    seenIds.add(entry.id);
    return { uid: stableUid(entry.id, domain), entry };
  });
  keyed.sort((a, b) => (a.uid < b.uid ? -1 : a.uid > b.uid ? 1 : 0));

  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:" + prodId,
    "CALSCALE:GREGORIAN",
    "METHOD:" + method,
  ];
  if (options.calendarName !== undefined && options.calendarName.length > 0) {
    lines.push("X-WR-CALNAME:" + escapeICalText(options.calendarName));
  }

  for (let i = 0; i < keyed.length; i++) {
    const { uid, entry } = keyed[i]!;
    const seq = entry.sequence ?? 0;
    if (!Number.isSafeInteger(seq) || seq < 0) {
      throw new RangeError("SEQUENCE must be a non-negative integer for " + entry.id);
    }
    const status = (entry.status ?? "confirmed").toUpperCase();
    if (status !== "CONFIRMED" && status !== "TENTATIVE" && status !== "CANCELLED") {
      throw new RangeError("Invalid entry status for " + entry.id);
    }

    lines.push("BEGIN:VEVENT");
    lines.push("UID:" + uid);
    lines.push("DTSTAMP:" + dtStamp);
    lines.push("SEQUENCE:" + seq);
    lines.push("STATUS:" + status);

    let more: string | undefined;
    if (entry.allDay) {
      const endDay = entry.endDay ?? entry.day;
      if (!isDay(entry.day) || !isDay(endDay)) {
        throw new RangeError("Invalid all-day date for " + entry.id);
      }
      if (endDay < entry.day) {
        throw new RangeError("endDay cannot precede day for " + entry.id);
      }
      const dates = datesOf(entry);
      more = dates.more;
      lines.push("DTSTART;VALUE=DATE:" + formatBasicDay(dates.start));
      if (entry.endDay) lines.push("DTEND;VALUE=DATE:" + formatBasicDay(addDays(dates.start, daysBetween(entry.day, endDay) + 1)));
    } else {
      const endAt = entry.endAt ?? entry.at;
      if (!isMoment(entry.at) || !isMoment(endAt)) {
        throw new RangeError("Invalid event moment for " + entry.id);
      }
      if (endAt < entry.at) {
        throw new RangeError("endAt cannot precede at for " + entry.id);
      }
      const dates = datesOf(entry);
      more = dates.more;
      const offset = daysBetween(indexToDay(Math.floor(entry.at / 86_400_000)), dates.start) * 86_400_000;
      const begin = formatUtcDateTime(entry.at + offset), end = formatUtcDateTime(endAt + offset);
      lines.push("DTSTART:" + begin);
      if (end !== begin) lines.push("DTEND:" + end);
    }

    lines.push("SUMMARY:" + escapeICalText(entry.title));
    if (entry.description !== undefined && entry.description.length > 0) {
      lines.push("DESCRIPTION:" + escapeICalText(entry.description));
    }
    if (entry.location !== undefined && entry.location.length > 0) {
      lines.push("LOCATION:" + escapeICalText(entry.location));
    }
    if (entry.url !== undefined && entry.url.length > 0) {
      const cleanUrl = assertHeaderToken(entry.url, "url");
      if (/\s/.test(cleanUrl)) throw new RangeError("URL must not contain whitespace: " + entry.id);
      lines.push("URL:" + cleanUrl);
    }

    const categories = entry.categories && entry.categories.length > 0 ? entry.categories : [KIND_CATEGORY[entry.kind]];
    lines.push("CATEGORIES:" + categories.map(escapeICalText).join(","));
    lines.push("TRANSP:" + (entry.busy ? "OPAQUE" : "TRANSPARENT"));

    if (entry.updatedAt !== undefined) {
      lines.push("LAST-MODIFIED:" + formatUtcDateTime(entry.updatedAt));
    }
    if (more) lines.push(more);

    if (entry.alarms && entry.alarms.length > 0 && status !== "CANCELLED") {
      for (let j = 0; j < entry.alarms.length; j++) {
        const alarm = entry.alarms[j]!;
        lines.push("BEGIN:VALARM");
        lines.push("ACTION:DISPLAY");
        lines.push("TRIGGER:" + formatTriggerDuration(alarm.triggerBeforeMinutes));
        lines.push("DESCRIPTION:" + escapeICalText(alarm.description ?? entry.title));
        lines.push("END:VALARM");
      }
    }

    lines.push("END:VEVENT");
  }

  lines.push("END:VCALENDAR");
  return lines.map((line) => foldLine(line)).join("\r\n") + "\r\n";
}
