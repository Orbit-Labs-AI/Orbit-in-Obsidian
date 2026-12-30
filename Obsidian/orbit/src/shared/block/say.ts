import type { Here, Language, Said } from "../../contracts/component.ts";
import { addDays, dateText, daysBetween } from "../day.ts";

type Speaks = Pick<Here, "language">;
export const say = (here: Speaks, en: string, zh: string): string => here.language === "zh" ? zh : en;
/** Chinese takes a blank before a digit or a Latin letter, and none before Chinese. */
export const joined = (before: string, after: string): string => /^[\dA-Za-z]/.test(after) ? `${before} ${after}` : before + after;
export const sentence = (parts: readonly string[], here: Speaks): string => {
  const [between, end] = here.language === "zh" ? ["。", "。"] : [". ", "."];
  return parts.map(one => one.replace(/[。.]$/u, "")).join(between) + end;
};

export const now = (said: Said): string => typeof said === "string" ? said : said.now;
export const paper = (said: Said): string => typeof said === "string" ? said : said.paper;
export const both = (now: string, paper: string): Said => now === paper ? now : { now, paper };


export function dayWords(day: string, here: Here, relative = true): string {
  if (relative && day === here.today) return say(here, "today", "今天");
  if (relative && day === addDays(here.today, 1)) return say(here, "tomorrow", "明天");
  if (relative && day === addDays(here.today, -1)) return say(here, "yesterday", "昨天");
  return dateText(day, here.language, { base: here.today });
}
export const dayOnPaper = (day: string, here: Speaks): string => dateText(day, here.language, { year: true });
/** A day beside an item: how late it is counts more than the date. */
export function dayText(day: string, here: Here, open: boolean): string {
  const late = daysBetween(day, here.today);
  return open && late > 0 ? say(here, late === 1 ? "1 day late" : `${late} days late`, `逾期 ${late} 天`) : dayWords(day, here);
}

export const numberWords = (value: number, language: Language): string =>
  new Intl.NumberFormat(language === "zh" ? "zh-CN" : "en", { maximumFractionDigits: 2, useGrouping: Math.abs(value) >= 10_000 }).format(value);
