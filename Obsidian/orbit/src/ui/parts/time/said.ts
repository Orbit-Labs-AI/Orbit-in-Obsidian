import { daysBetween, isDay, localDay, saysYear } from "../../../shared/day.ts";
import { asWritten, type Words } from "../../words.ts";
import { dayWords } from "../date-field/calendar.ts";

const LOCALES = ["zh-CN", "en-GB"] as const;
const both = (date: Date, options: Intl.DateTimeFormatOptions) => LOCALES.map(locale => new Intl.DateTimeFormat(locale, options).format(date)) as unknown as Words;

function dateOf(at: string): Date | null {
  if (!isDay(at.slice(0, 10))) return null;
  const date = new Date(at.length === 10 ? `${at}T00:00:00` : at);
  return Number.isFinite(date.getTime()) ? date : null;
}

const daysTo = (date: Date, nowMs: number) => daysBetween(localDay(nowMs), localDay(date.getTime()));
const day = (date: Date, nowMs: number): Words => both(date, { month: "short", day: "numeric", ...saysYear(localDay(date.getTime()), localDay(nowMs)) && { year: "numeric" } });
const clock = (date: Date): Words => both(date, { hour: "2-digit", minute: "2-digit", hour12: false });
const join = (a: Words, b: Words): Words => [`${a[0]} ${b[0]}`, `${a[1]} ${b[1]}`];

type Said = { readonly text: Words; readonly tone: "ink" | "near" | "crit" };

/** When something was: the last hour in minutes, today by the clock, before that by the day. */
export function ago(at: string, nowMs: number): Said {
  const date = dateOf(at);
  if (!date) return { text: asWritten(at), tone: "ink" };
  const minutes = Math.floor((nowMs - date.getTime()) / 60_000), days = daysTo(date, nowMs);
  const text: Words = minutes < 1 && minutes > -1 ? ["刚刚", "just now"] : minutes >= 1 && minutes < 60 ? [`${minutes} 分钟前`, `${minutes} min ago`]
    : days === 0 ? clock(date) : days === -1 ? join(["昨天", "yesterday"], clock(date)) : day(date, nowMs);
  return { text, tone: "ink" };
}

const overdue = (days: number): Said => ({ text: [`逾期 ${days} 天`, `${days} ${days === 1 ? "day" : "days"} overdue`], tone: "crit" });

export function listDay(at: string, today: string, closed = false): Said {
  if (!isDay(at)) return { text: asWritten(at), tone: "ink" };
  return !closed && at < today ? overdue(daysBetween(at, today)) : { text: dayWords(at, today), tone: "ink" };
}

/** When something is due, and how far that is as long as it still matters. */
export function due(at: string, nowMs: number, closed: boolean): Said {
  const date = dateOf(at);
  if (!date) return { text: asWritten(at), tone: "ink" };
  const days = daysTo(date, nowMs), text = day(date, nowMs);
  if (closed || days > 7) return { text, tone: "ink" };
  if (days < 0) return { text: [`${text[0]}，逾期 ${-days} 天`, `${text[1]}, ${-days} ${days === -1 ? "day" : "days"} overdue`], tone: "crit" };
  if (days < 2) return { text: join([["今天", "today"], ["明天", "tomorrow"]][days] as unknown as Words, text), tone: "near" };
  return { text: [`${text[0]}，还有 ${days} 天`, `${text[1]}, in ${days} days`], tone: "ink" };
}

/** How long is left, without the day itself as long as today counts: for a row in which the day would crowd out what it is about. */
export function left(at: string, nowMs: number): Said {
  const date = dateOf(at);
  if (!date) return { text: asWritten(at), tone: "ink" };
  const days = daysTo(date, nowMs), text = day(date, nowMs);
  if (days < 0) return overdue(-days);
  if (days < 2) return { text: ([["今天截止", "due today"], ["明天截止", "due tomorrow"]] as const)[days]!, tone: "near" };
  return { text: [`${text[0]}截止`, `due ${text[1]}`], tone: "ink" };
}

export function atClock(at: string, nowMs: number): Words | null {
  const date = dateOf(at);
  if (!date) return null;
  const days = daysTo(date, nowMs);
  return days === 0 ? clock(date) : join(day(date, nowMs), clock(date));
}

/** Everything about it, for whoever looks closer. */
export function whole(at: string): Words {
  const date = dateOf(at);
  return date ? both(date, { dateStyle: "full", ...at.length === 10 ? {} : { timeStyle: "long" } }) : asWritten(at);
}
