import type { Language, Words } from "../../words.ts";

export type Day = string;
export type DayMarkKind = "holiday" | "workday";
export type DayMark = { readonly kind: DayMarkKind; readonly name?: Words | undefined };
export type DateCue = { readonly day: Day; readonly label: Words; readonly kind?: "prerequisite" | "parent" | undefined };

export type RepeatSpec =
  | { readonly kind: "daily" | "weekdays" | "weekly" | "biweekly" | "monthly" }
  | { readonly kind: "every"; readonly n: number; readonly unit: "days" | "weeks" | "months" };

export const MIN_DAY: Day = "2000-01-01";
export const MAX_DAY: Day = "2100-12-31";
const DAY_MS = 86_400_000;

export function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

export function formatIso(year: number, month: number, day: number): Day {
  return `${String(year).padStart(4, "0")}-${pad2(month)}-${pad2(day)}`;
}

export function parseIsoParts(value: string): { readonly year: number; readonly month: number; readonly day: number } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return null;
  const year = Number(m[1]), month = Number(m[2]), day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const check = new Date(Date.UTC(year, month - 1, day));
  if (check.getUTCFullYear() !== year || check.getUTCMonth() + 1 !== month || check.getUTCDate() !== day) return null;
  return { year, month, day };
}

export function isDay(value: string): boolean {
  return parseIsoParts(value) !== null;
}

export function inRange(day: Day): boolean {
  return day >= MIN_DAY && day <= MAX_DAY;
}

export function todayDay(nowMs: number = Date.now()): Day {
  const d = new Date(nowMs);
  return formatIso(d.getFullYear(), d.getMonth() + 1, d.getDate());
}

function utcMs(day: Day): number {
  const p = parseIsoParts(day);
  if (!p) return NaN;
  return Date.UTC(p.year, p.month - 1, p.day);
}

export function addDays(day: Day, count: number): Day {
  const ms = utcMs(day);
  const d = new Date(ms + count * DAY_MS);
  return formatIso(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function addMonths(day: Day, count: number): Day {
  const p = parseIsoParts(day)!;
  const total = p.year * 12 + (p.month - 1) + count;
  const y = Math.floor(total / 12);
  const m = ((total % 12) + 12) % 12 + 1;
  const d = Math.min(p.day, daysInMonth(y, m));
  return formatIso(y, m, d);
}

export function monthStart(day: Day, offsetMonths = 0): Day {
  const p = parseIsoParts(day)!;
  const total = p.year * 12 + (p.month - 1) + offsetMonths;
  const y = Math.floor(total / 12);
  const m = ((total % 12) + 12) % 12 + 1;
  return formatIso(y, m, 1);
}

export function daysBetween(from: Day, to: Day): number {
  return Math.round((utcMs(to) - utcMs(from)) / DAY_MS);
}

/** 0 = Monday .. 6 = Sunday */
export function mondayIndex(day: Day): number {
  const p = parseIsoParts(day)!;
  const wd = new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay();
  return (wd + 6) % 7;
}

const NUMERALS: Readonly<Record<string, number>> = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
const EN_DAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];
const RELATIVE_WORDS: Readonly<Record<string, number>> = {
  今天: 0, 今日: 0, today: 0,
  明天: 1, 明日: 1, tomorrow: 1, tmr: 1,
  后天: 2, 大后天: 3,
  昨天: -1, 昨日: -1, yesterday: -1, 前天: -2,
};

function parseAmount(text: string): number {
  if (/^\d{1,3}$/.test(text)) return Number(text);
  const m = /^([一二两三四五六七八九])?(十)?([一二三四五六七八九])?$/.exec(text);
  if (!text || !m || (!m[2] && m[3])) return NaN;
  return m[2] ? (m[1] ? NUMERALS[m[1]]! : 1) * 10 + (m[3] ? NUMERALS[m[3]]! : 0) : NUMERALS[m[1]!]!;
}

function weekdayIndex(word: string): number {
  if (word.length === 1) {
    const i = "一二三四五六日天".indexOf(word);
    return i === 7 ? 6 : i;
  }
  return word.length >= 3 ? EN_DAYS.findIndex(name => name.startsWith(word)) : -1;
}

function exactDay(year: number, month: number, day: number): Day | null {
  const iso = formatIso(year, month, day);
  return parseIsoParts(iso) ? iso : null;
}

export type ParsedDate = { readonly value: Day; readonly complete: boolean } | { readonly error: "range" | "unrecognized" };

export function parseNaturalDate(input: string, base: Day = todayDay()): ParsedDate | null {
  const text = String(input ?? "").normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ");
  if (!text) return null;
  const done = (d: Day | null, complete = false): ParsedDate =>
    d ? (inRange(d) ? { value: d, complete } : { error: "range" }) : { error: "unrecognized" };

  let m = /^(\d{4}) ?[-/.年] ?(\d{1,2}) ?[-/.月] ?(\d{1,2}) ?[日号]?$/.exec(text);
  if (m) return done(exactDay(Number(m[1]), Number(m[2]), Number(m[3])), true);

  const bp = parseIsoParts(base)!;
  if ((m = /^(\d{1,2}) ?[-/.月] ?(\d{1,2}) ?[日号]?$/.exec(text))) {
    for (let y = bp.year; y <= bp.year + 8; y += 1) {
      const d = exactDay(y, Number(m[1]), Number(m[2]));
      if (d && d >= base) return done(d);
    }
    return done(null);
  }
  if ((m = /^(\d{1,2}) ?[日号]$/.exec(text))) {
    for (let o = 0; o < 3; o += 1) {
      const mo = parseIsoParts(monthStart(base, o))!;
      const d = exactDay(mo.year, mo.month, Number(m[1]));
      if (d && d >= base) return done(d);
    }
    return done(null);
  }
  if (Object.hasOwn(RELATIVE_WORDS, text)) return done(addDays(base, RELATIVE_WORDS[text]!));

  m = /^(本|这|下)?个?(?:周|星期|礼拜)([一二三四五六日天])$/.exec(text) || /^(this |next )?([a-z]{3,9})$/.exec(text);
  const wd = m ? weekdayIndex(m[2]!) : -1;
  if (wd >= 0) {
    const which = (m![1] ?? "").trim();
    const mon = addDays(base, -mondayIndex(base));
    if (which === "下" || which === "next") return done(addDays(mon, 7 + wd));
    return done(which ? addDays(mon, wd) : addDays(base, (wd - mondayIndex(base) + 7) % 7));
  }
  if (/^下个?(?:周|星期|礼拜)$|^next week$/.test(text)) return done(addDays(base, 7 - mondayIndex(base)));
  if (/^(?:本|这个?)?周末$|^(?:this )?weekend$/.test(text)) {
    const idx = mondayIndex(base);
    return done(idx === 6 ? base : addDays(base, 5 - idx));
  }
  if ((m = /^(\d{1,3}|[一二两三四五六七八九十]{1,3}) ?个?(天|日|周|星期|礼拜|月)(后|以后|之后)?$/.exec(text)) && (m[3] || !/^[日月]$/.test(m[2]!))) {
    const n = parseAmount(m[1]!);
    if (Number.isFinite(n)) return done(m[2] === "月" ? addMonths(base, n) : addDays(base, /天|日/.test(m[2]!) ? n : n * 7));
  }
  if ((m = /^(?:in |\+)?(\d{1,3}) ?(d|days?|w|wks?|weeks?|mos?|months?)$/.exec(text) || /^\+(\d{1,3})()$/.exec(text))) {
    const n = Number(m[1]), u = m[2]![0] || "d";
    return done(u === "m" ? addMonths(base, n) : addDays(base, u === "w" ? n * 7 : n));
  }
  if (/^下个?月$|^next month$/.test(text)) return done(addMonths(base, 1));
  if ((m = /^(本|这个?|下个?)?月(?:底|末)$/.exec(text) || /^end of (?:the |this |(next) )?month$/.exec(text))) {
    const mo = parseIsoParts(monthStart(base, /^下|^next/.test(m[1] ?? "") ? 1 : 0))!;
    return done(formatIso(mo.year, mo.month, daysInMonth(mo.year, mo.month)));
  }
  return { error: "unrecognized" };
}

const ZH_WEEKDAYS = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"];
const EN_WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const EN_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const EN_MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export function formatDay(day: Day, lang: Language, { relative = true, base = todayDay() } = {}): string {
  const p = parseIsoParts(day);
  if (!p) return day;
  const diff = daysBetween(base, day);
  if (relative && Math.abs(diff) <= 1) {
    const labels: readonly Words[] = [["昨天", "Yesterday"], ["今天", "Today"], ["明天", "Tomorrow"]];
    return labels[diff + 1]![lang === "zh" ? 0 : 1];
  }
  const bp = parseIsoParts(base)!;
  const wd = mondayIndex(day);
  if (lang === "zh") {
    return `${p.year !== bp.year ? `${p.year}年` : ""}${p.month}月${p.day}日 ${ZH_WEEKDAYS[wd]}`;
  }
  return `${EN_WEEKDAYS[wd]}, ${EN_MONTHS[p.month - 1]} ${p.day}${p.year !== bp.year ? `, ${p.year}` : ""}`;
}

export function formatSpokenDay(day: Day, lang: Language): string {
  const p = parseIsoParts(day);
  if (!p) return day;
  const wd = mondayIndex(day);
  return lang === "zh"
    ? `${p.year}年${p.month}月${p.day}日 ${ZH_WEEKDAYS[wd]}`
    : `${EN_WEEKDAYS[wd]}, ${EN_MONTHS_LONG[p.month - 1]} ${p.day}, ${p.year}`;
}

export function formatMonthTitle(monthDay: Day, lang: Language): string {
  const p = parseIsoParts(monthDay)!;
  return lang === "zh" ? `${p.year}年${p.month}月` : `${EN_MONTHS_LONG[p.month - 1]} ${p.year}`;
}

export function formatRelativeOffset(day: Day, base: Day, lang: Language): string {
  const diff = daysBetween(base, day);
  if (diff === 0) return lang === "zh" ? "今天" : "Today";
  if (diff === 1) return lang === "zh" ? "明天" : "Tomorrow";
  if (diff === -1) return lang === "zh" ? "昨天" : "Yesterday";
  return diff > 0
    ? (lang === "zh" ? `${diff} 天后` : `in ${diff} days`)
    : (lang === "zh" ? `${-diff} 天前` : `${-diff} days ago`);
}

export const CN_HOLIDAYS: Readonly<Record<Day, DayMark>> = {
  "2025-01-01": { kind: "holiday", name: ["元旦", "New Year"] },
  "2025-01-26": { kind: "workday", name: ["调休上班", "Adjusted workday"] },
  "2025-01-28": { kind: "holiday", name: ["春节", "Spring Festival"] },
  "2025-01-29": { kind: "holiday", name: ["春节", "Spring Festival"] },
  "2025-01-30": { kind: "holiday", name: ["春节", "Spring Festival"] },
  "2025-01-31": { kind: "holiday", name: ["春节", "Spring Festival"] },
  "2025-02-01": { kind: "holiday", name: ["春节", "Spring Festival"] },
  "2025-02-02": { kind: "holiday", name: ["春节", "Spring Festival"] },
  "2025-02-03": { kind: "holiday", name: ["春节", "Spring Festival"] },
  "2025-02-04": { kind: "holiday", name: ["春节", "Spring Festival"] },
  "2025-02-08": { kind: "workday", name: ["调休上班", "Adjusted workday"] },
  "2025-04-04": { kind: "holiday", name: ["清明", "Qingming"] },
  "2025-04-05": { kind: "holiday", name: ["清明", "Qingming"] },
  "2025-04-06": { kind: "holiday", name: ["清明", "Qingming"] },
  "2025-04-27": { kind: "workday", name: ["调休上班", "Adjusted workday"] },
  "2025-05-01": { kind: "holiday", name: ["劳动节", "Labor Day"] },
  "2025-05-02": { kind: "holiday", name: ["劳动节", "Labor Day"] },
  "2025-05-03": { kind: "holiday", name: ["劳动节", "Labor Day"] },
  "2025-05-04": { kind: "holiday", name: ["劳动节", "Labor Day"] },
  "2025-05-05": { kind: "holiday", name: ["劳动节", "Labor Day"] },
  "2025-05-31": { kind: "holiday", name: ["端午", "Dragon Boat"] },
  "2025-06-01": { kind: "holiday", name: ["端午", "Dragon Boat"] },
  "2025-06-02": { kind: "holiday", name: ["端午", "Dragon Boat"] },
  "2025-09-28": { kind: "workday", name: ["调休上班", "Adjusted workday"] },
  "2025-10-01": { kind: "holiday", name: ["国庆", "National Day"] },
  "2025-10-02": { kind: "holiday", name: ["国庆", "National Day"] },
  "2025-10-03": { kind: "holiday", name: ["国庆", "National Day"] },
  "2025-10-04": { kind: "holiday", name: ["国庆", "National Day"] },
  "2025-10-05": { kind: "holiday", name: ["国庆", "National Day"] },
  "2025-10-06": { kind: "holiday", name: ["中秋", "Mid-Autumn"] },
  "2025-10-07": { kind: "holiday", name: ["国庆", "National Day"] },
  "2025-10-08": { kind: "holiday", name: ["国庆", "National Day"] },
  "2025-10-11": { kind: "workday", name: ["调休上班", "Adjusted workday"] },
  "2026-01-01": { kind: "holiday", name: ["元旦", "New Year"] },
  "2026-01-02": { kind: "holiday", name: ["元旦", "New Year"] },
  "2026-01-03": { kind: "holiday", name: ["元旦", "New Year"] },
  "2026-01-04": { kind: "workday", name: ["调休上班", "Adjusted workday"] },
  "2026-02-14": { kind: "workday", name: ["调休上班", "Adjusted workday"] },
  "2026-02-15": { kind: "holiday", name: ["春节", "Spring Festival"] },
  "2026-02-16": { kind: "holiday", name: ["春节", "Spring Festival"] },
  "2026-02-17": { kind: "holiday", name: ["春节", "Spring Festival"] },
  "2026-02-18": { kind: "holiday", name: ["春节", "Spring Festival"] },
  "2026-02-19": { kind: "holiday", name: ["春节", "Spring Festival"] },
  "2026-02-20": { kind: "holiday", name: ["春节", "Spring Festival"] },
  "2026-02-21": { kind: "holiday", name: ["春节", "Spring Festival"] },
  "2026-02-22": { kind: "holiday", name: ["春节", "Spring Festival"] },
  "2026-02-23": { kind: "holiday", name: ["春节", "Spring Festival"] },
  "2026-02-28": { kind: "workday", name: ["调休上班", "Adjusted workday"] },
  "2026-04-04": { kind: "holiday", name: ["清明", "Qingming"] },
  "2026-04-05": { kind: "holiday", name: ["清明", "Qingming"] },
  "2026-04-06": { kind: "holiday", name: ["清明", "Qingming"] },
  "2026-05-01": { kind: "holiday", name: ["劳动节", "Labor Day"] },
  "2026-05-02": { kind: "holiday", name: ["劳动节", "Labor Day"] },
  "2026-05-03": { kind: "holiday", name: ["劳动节", "Labor Day"] },
  "2026-05-04": { kind: "holiday", name: ["劳动节", "Labor Day"] },
  "2026-05-05": { kind: "holiday", name: ["劳动节", "Labor Day"] },
  "2026-05-09": { kind: "workday", name: ["调休上班", "Adjusted workday"] },
  "2026-06-19": { kind: "holiday", name: ["端午", "Dragon Boat"] },
  "2026-06-20": { kind: "holiday", name: ["端午", "Dragon Boat"] },
  "2026-06-21": { kind: "holiday", name: ["端午", "Dragon Boat"] },
  "2026-09-20": { kind: "workday", name: ["调休上班", "Adjusted workday"] },
  "2026-09-25": { kind: "holiday", name: ["中秋", "Mid-Autumn"] },
  "2026-09-26": { kind: "holiday", name: ["中秋", "Mid-Autumn"] },
  "2026-09-27": { kind: "holiday", name: ["中秋", "Mid-Autumn"] },
  "2026-10-01": { kind: "holiday", name: ["国庆", "National Day"] },
  "2026-10-02": { kind: "holiday", name: ["国庆", "National Day"] },
  "2026-10-03": { kind: "holiday", name: ["国庆", "National Day"] },
  "2026-10-04": { kind: "holiday", name: ["国庆", "National Day"] },
  "2026-10-05": { kind: "holiday", name: ["国庆", "National Day"] },
  "2026-10-06": { kind: "holiday", name: ["国庆", "National Day"] },
  "2026-10-07": { kind: "holiday", name: ["国庆", "National Day"] },
  "2026-10-10": { kind: "workday", name: ["调休上班", "Adjusted workday"] },
  "2027-01-01": { kind: "holiday", name: ["元旦", "New Year"] },
  "2027-01-02": { kind: "holiday", name: ["元旦", "New Year"] },
  "2027-01-03": { kind: "holiday", name: ["元旦", "New Year"] },
  "2027-02-06": { kind: "holiday", name: ["春节", "Spring Festival"] },
  "2027-02-07": { kind: "holiday", name: ["春节", "Spring Festival"] },
  "2027-02-08": { kind: "holiday", name: ["春节", "Spring Festival"] },
  "2027-02-09": { kind: "holiday", name: ["春节", "Spring Festival"] },
  "2027-02-10": { kind: "holiday", name: ["春节", "Spring Festival"] },
  "2027-02-11": { kind: "holiday", name: ["春节", "Spring Festival"] },
  "2027-02-12": { kind: "holiday", name: ["春节", "Spring Festival"] },
};

export function parseRepeat(raw: string): RepeatSpec | null {
  const s = raw.trim().toLowerCase();
  if (!s) return null;
  if (s === "daily" || s === "weekdays" || s === "weekly" || s === "biweekly" || s === "monthly") return { kind: s };
  const m = /^every (\d{1,3}) (day|week|month)s?$/.exec(s);
  if (m && Number(m[1]) >= 1) {
    const n = Math.max(1, Math.min(365, Number(m[1])));
    return { kind: "every", n, unit: `${m[2]}s` as "days" | "weeks" | "months" };
  }
  return null;
}

export function formatRepeatValue(spec: RepeatSpec): string {
  if (spec.kind !== "every") return spec.kind;
  const n = Math.max(1, Math.min(365, Math.round(spec.n) || 1));
  return `every ${n} ${n === 1 ? spec.unit.slice(0, -1) : spec.unit}`;
}

export function formatRepeat(raw: string, lang: Language): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  const spec = parseRepeat(trimmed);
  if (!spec) return trimmed;
  const table: Readonly<Record<string, Words>> = {
    daily: ["每天", "Daily"],
    weekdays: ["每个工作日", "Weekdays"],
    weekly: ["每周", "Weekly"],
    biweekly: ["每两周", "Every 2 weeks"],
    monthly: ["每月", "Monthly"],
  };
  if (spec.kind !== "every") return table[spec.kind]![lang === "zh" ? 0 : 1];
  const unitZh = { days: "天", weeks: "周", months: "个月" }[spec.unit];
  const unitEn = { days: spec.n === 1 ? "day" : "days", weeks: spec.n === 1 ? "week" : "weeks", months: spec.n === 1 ? "month" : "months" }[spec.unit];
  return lang === "zh" ? `每 ${spec.n} ${unitZh}` : `Every ${spec.n} ${unitEn}`;
}

export function quickDateChoices(base: Day): readonly { readonly id: string; readonly label: Words; readonly day: Day }[] {
  const wd = mondayIndex(base);
  const raw: readonly { readonly id: string; readonly label: Words; readonly day: Day }[] = [
    { id: "today", label: ["今天", "Today"], day: base },
    { id: "tomorrow", label: ["明天", "Tomorrow"], day: addDays(base, 1) },
    wd > 4
      ? { id: "next-fri", label: ["下周五", "Next Fri"], day: addDays(base, 11 - wd) }
      : { id: "this-fri", label: ["本周五", "This Fri"], day: addDays(base, 4 - wd) },
    { id: "next-mon", label: ["下周一", "Next Mon"], day: addDays(base, 7 - wd) },
    { id: "next-week", label: ["一周后", "Next week"], day: addDays(base, 7) },
  ];
  const seen = new Set<Day>();
  return raw.filter(item => {
    if (seen.has(item.day)) return false;
    seen.add(item.day);
    return true;
  });
}
