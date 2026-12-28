import type { Words } from "../../words.ts";

const DAY_MS = 86_400_000;
const LOCALES = ["zh-CN", "en-GB"] as const;
const both = (date: Date, options: Intl.DateTimeFormatOptions) => LOCALES.map(locale => new Intl.DateTimeFormat(locale, options).format(date)) as unknown as Words;
/** A bare day belongs to no zone: it is the same day everywhere. */
export const isDay = (at: string) => /^\d{4}-\d{2}-\d{2}$/.test(at);
const dateOf = (at: string) => isDay(at) ? new Date(`${at}T00:00:00`) : new Date(at);
const midnight = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate());
/** Whole days from now, by the calendar of this place, also where a clock is set forward in between. */
const daysTo = (date: Date, now: Date) => Math.round((midnight(date).getTime() - midnight(now).getTime()) / DAY_MS);

const day = (date: Date, now: Date): Words => both(date, { month: "short", day: "numeric", ...date.getFullYear() === now.getFullYear() || Math.abs(daysTo(date, now)) < 120 ? {} : { year: "numeric" } });
const clock = (date: Date): Words => both(date, { hour: "2-digit", minute: "2-digit", hour12: false });
const join = (a: Words, b: Words): Words => [`${a[0]} ${b[0]}`, `${a[1]} ${b[1]}`];

export type Said = { readonly text: Words; readonly tone: "ink" | "near" | "crit" };

/** When something was: the last hour in minutes, today by the clock, before that by the day. */
export function ago(at: string, nowMs: number): Said {
  const date = dateOf(at), now = new Date(nowMs), minutes = Math.floor((nowMs - date.getTime()) / 60_000), days = daysTo(date, now);
  const text: Words = minutes < 1 && minutes > -1 ? ["刚刚", "just now"] : minutes >= 1 && minutes < 60 ? [`${minutes} 分钟前`, `${minutes} min ago`]
    : days === 0 ? clock(date) : days === -1 ? join(["昨天", "yesterday"], clock(date)) : day(date, now);
  return { text, tone: "ink" };
}

/** When something is due, and how far that is as long as it still matters. */
export function due(at: string, nowMs: number, closed: boolean): Said {
  const date = dateOf(at), now = new Date(nowMs), days = daysTo(date, now), text = day(date, now);
  if (closed || days > 7) return { text, tone: "ink" };
  if (days < 0) return { text: [`${text[0]}，逾期 ${-days} 天`, `${text[1]}, ${-days} ${days === -1 ? "day" : "days"} overdue`], tone: "crit" };
  if (days < 2) return { text: join([["今天", "today"], ["明天", "tomorrow"]][days] as unknown as Words, text), tone: "near" };
  return { text: [`${text[0]}，还有 ${days} 天`, `${text[1]}, in ${days} days`], tone: "ink" };
}

/** Everything about it, for whoever looks closer. */
export const whole = (at: string): Words => both(dateOf(at), { dateStyle: "full", ...isDay(at) ? {} : { timeStyle: "long" } });
