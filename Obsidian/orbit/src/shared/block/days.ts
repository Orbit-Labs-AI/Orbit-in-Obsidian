import type { Language, Taken, ValueType } from "../../contracts/component.ts";
import { addDays, isDay } from "../day.ts";
import { resolveFilter, type DayFilter } from "../filter.ts";
import { bare, isNone, unquote } from "./values.ts";
import { words } from "./words.ts";

export interface Days { readonly from?: string; readonly to?: string }
/** What a line about days means, in the words of the board's filter. Which days these are is settled where somebody looks. */
export type Period = null | DayFilter | Days | { readonly until: DayFilter };

export function span(period: Exclude<Period, null>, today: string): Days {
  if ("until" in period) return { to: span(period.until, today).to! };
  if (!("ref" in period)) return period;
  const got = resolveFilter(period, { today });
  if ("kind" in got) throw new Error(`No span for ${JSON.stringify(period)} on ${today}`);
  return Array.isArray(got) ? { from: got[0] as string, to: got[0] as string } : got as Days;
}

/** Whether a day, a month or a year lies wholly inside; null for a cell that names none. */
export function within(cell: string, { from, to }: Days): boolean | null {
  const text = cell.normalize("NFKC").trim();
  const hit = /^(\d{4})(?:\s*[-/.年]\s*(\d{1,2})(?:\s*[-/.月]\s*(\d{1,2})\s*日?|\s*月)?|\s*年)?$/u.exec(text);
  if (!hit) return null;
  const [, year = "", month, date] = hit, two = (part: string): string => part.padStart(2, "0");
  const first = `${year}-${two(month ?? "1")}-${two(date ?? "1")}`;
  const last = date ? first : month ? new Date(Date.UTC(Number(year), Number(month), 0)).toISOString().slice(0, 10) : `${year}-12-31`;
  if (!isDay(first) || !isDay(last)) return null;
  return (from === undefined || first >= from) && (to === undefined || last <= to);
}

type Unit = "day" | "week" | "month" | "year";
type Which = "this" | "last" | "next";
const byWord = <T extends string>(all: Readonly<Record<T, string>>): ReadonlyMap<string, T> =>
  new Map(Object.entries<string>(all).flatMap(([id, names]) => names.split(" ").map((name): [string, T] => [name, id as T])));
const UNITS = byWord<Unit>({ day: "day days 天 日", week: "week weeks 周 星期 礼拜", month: "month months 月", year: "year years 年" });
const WHICH = byWord<Which>({ this: "this 本 这个 这 今", last: "last past previous 上个 上 过去 最近 去", next: "next 下个 下 未来 接下来 明" });
const NAMED = byWord({ today: "today 今天 今日", yesterday: "yesterday 昨天", tomorrow: "tomorrow 明天", "before-today": "overdue late 逾期 过期 已逾期" });
const COUNT = new Map([..."一二三四五六七八九十"].map((one, i) => [one, i + 1])).set("两", 2);
const HOW_MANY = "(\\d{1,3}|[一两二三四五六七八九十])";
const MOVE = new RegExp(`^(${[...WHICH.keys()].join("|")})\\s*${HOW_MANY}?\\s*个?\\s*(${[...UNITS.keys()].join("|")})内?$`, "u");
const INSIDE = new RegExp(`^${HOW_MANY}\\s*个?\\s*(天|周|星期|月)内$`, "u");
const UNTIL = /^(?:(?:until|till|by|up to|<=|到|截至)\s*(.+?)|(.+?)\s*(?:及|和|以及)?\s*(?:之前|以前|为止))$/u;
const DATE = "(\\d{4})\\s*[-/.年]\\s*(\\d{1,2})\\s*[-/.月]\\s*(\\d{1,2})\\s*日?";
const ONE = new RegExp(`^${DATE}$`), SPAN = new RegExp(`^(?:from |从)?\\s*${DATE}\\s*(?:to|\\.\\.|~|–|—|-|至|到)\\s*${DATE}$`);
const BEFORE = "until|till|by|before|from|since|after|<=|>=|<|>|≤|≥|截至|早于|不晚于|从|晚于", BEHIND = "前|之前|后|之后|以前|以后";
const SIDE = new RegExp(`^(${BEFORE})\\s*${DATE}\\s*(?:${BEHIND}|起)?$`), TAIL = new RegExp(`^${DATE}\\s*(${BEHIND}|起)$`);

const day = ([year = "", month = "", date = ""]: readonly string[]): string => `${year}-${month.padStart(2, "0")}-${date.padStart(2, "0")}`;
const howMany = (raw: string): number => COUNT.get(raw) ?? Number(raw);
function moved(which: Which, unit: Unit, count?: number): DayFilter | null {
  if (count === undefined) return { ref: unit === "day" ? ({ this: "today", last: "yesterday", next: "tomorrow" } as const)[which] : `${which}-${unit}` };
  if (count === 0 || which === "this") return null;
  if (unit === "day") return { ref: `${which}-days`, days: count };
  if (unit === "week") return { ref: `${which}-weeks`, weeks: count };
  return { ref: `${which}-months`, months: unit === "year" ? count * 12 : count };
}
/** From a day on or up to it, with the day itself or without. */
function side(way: string, date: string): Days {
  if (/^(?:before|<|早于|前|之前|以前)$/u.test(way)) return { to: addDays(date, -1) };
  if (/^(?:until|till|by|<=|≤|截至|不晚于)$/u.test(way)) return { to: date };
  return { from: /^(?:after|>|晚于|后|之后|以后)$/u.test(way) ? addDays(date, 1) : date };
}
function meant(text: string): Period | undefined {
  if (isNone(text)) return null;
  const until = UNTIL.exec(text), end = until ? meant((until[1] ?? until[2])!) : null;
  if (end && "ref" in end && end.ref !== "before-today") return { until: end };
  const known = NAMED.get(text), move = MOVE.exec(text), inside = INSIDE.exec(text);
  if (known) return { ref: known };
  if (move) return moved(WHICH.get(move[1]!)!, UNITS.get(move[3]!)!, move[2] === undefined ? undefined : howMany(move[2])) ?? undefined;
  if (inside) return moved("next", UNITS.get(inside[2]!)!, howMany(inside[1]!)) ?? undefined;
  const [, ...two] = SPAN.exec(text) ?? [], from = day(two), to = day(two.slice(3));
  if (two.length) return isDay(from) && isDay(to) && from <= to ? { from, to } : undefined;
  const [, ...alone] = ONE.exec(text) ?? [], one = day(alone);
  if (alone.length) return isDay(one) ? { from: one, to: one } : undefined;
  const [, before, ...first] = SIDE.exec(text) ?? [], tail = before ? null : TAIL.exec(text);
  const date = day(before ? first : tail?.slice(1) ?? []), way = before ?? tail?.[4];
  return way && isDay(date) ? side(way, date) : undefined;
}
const LONGEST = 80;
export function readPeriod(raw: string): { readonly value: Period; readonly loose?: true } | null {
  if (raw.length > LONGEST) return null;
  const plain = unquote(bare(raw)), value = meant(plain.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim());
  return value === undefined ? null : write(value) === plain ? { value } : { value, loose: true };
}

function counted(value: DayFilter): readonly [which: string, count: number, unit: "day" | "week" | "month"] | null {
  const which = value.ref.slice(0, 4);
  return "days" in value ? [which, value.days, "day"] : "weeks" in value ? [which, value.weeks, "week"] : "months" in value ? [which, value.months, "month"] : null;
}
function write(value: Period): string {
  if (value === null) return "none";
  if ("until" in value) return `until ${write(value.until)}`;
  if ("ref" in value) {
    const [which, count, unit] = counted(value) ?? [];
    return which ? `${which} ${count} ${unit}${count === 1 ? "" : "s"}` : value.ref === "before-today" ? "overdue" : value.ref.replace("-", " ");
  }
  if (value.from === value.to) return value.from!;
  return value.to === undefined ? `from ${value.from}` : value.from === undefined ? `until ${value.to}` : `${value.from} to ${value.to}`;
}

const ZH: Readonly<Record<string, string>> = {
  today: "今天", yesterday: "昨天", tomorrow: "明天", "before-today": "已逾期", "this-week": "本周", "last-week": "上周", "next-week": "下周",
  "this-month": "本月", "last-month": "上月", "next-month": "下月", "this-year": "今年", "last-year": "去年", "next-year": "明年",
};
export function saysPeriod(value: Period, language: Language, dayWords: (day: string) => string = day => day): string {
  const en = language === "en";
  if (value === null) return en ? "without a day" : "没有日期";
  if ("until" in value) return en ? `until ${saysPeriod(value.until, language)}` : `${saysPeriod(value.until, language)}及之前`;
  if ("ref" in value) {
    const [which, count, unit] = counted(value) ?? [];
    if (en) return write(value);
    return unit ? `${which === "next" ? "未来" : "过去"} ${count} ${{ day: "天", week: "周", month: "个月" }[unit]}` : ZH[value.ref]!;
  }
  const from = value.from && dayWords(value.from), to = value.to && dayWords(value.to);
  if (value.from === value.to) return from!;
  if (en) return !to ? `from ${from}` : !from ? `until ${to}` : `${from} to ${to}`;
  return !to ? `${from}起` : !from ? `${to}及之前` : `${from}到${to}`;
}
/** On paper stand the days themselves: "this week" says nothing in ten years. */
export const saysSpan = (value: Period, today: string, language: Language, dayWords: (day: string) => string): string =>
  saysPeriod(value === null ? null : span(value, today), language, dayWords);

export const period = (): ValueType<Period> => ({
  name: "period",
  says: words(
    "a day or a span: `today`, `this week`, `last month`, `next 7 days`, `overdue`, `until today`, `2027-01-09`, `until 2027-01-09`, `from 2027-01-01`, `2027-01-01 to 2027-01-09`, `none`",
    "一天或一段时间：`today`、`this week`、`last month`、`next 7 days`、`overdue`（逾期）、`until today`（今天和以前的）、`2027-01-09`、`until 2027-01-09`、`from 2027-01-01`、`2027-01-01 to 2027-01-09`、`none`（没有）",
  ),
  schema: { type: "string", examples: ["this week", "next 7 days", "until 2027-01-09"] },
  read(raw): Taken<Period> {
    const short = raw.trim().slice(0, 40);
    return readPeriod(raw) ?? { wrong: words(`“${short}” is not a valid date or date range. Write for example today, this week, next 7 days or until 2027-01-09.`, `“${short}” 不是有效的日期或日期范围。可以写 today、this week、next 7 days 或 until 2027-01-09。`) };
  },
  write,
});

/** The day that is meant, or null for whatever names none or several. */
export function dayIn(raw: string, today: string): string | null {
  const value = readPeriod(raw)?.value;
  if (!value || "until" in value) return null;
  const { from, to } = span(value, today);
  return from !== undefined && from === to ? from : null;
}
export const oneDay = (): ValueType<Period> => ({
  name: "day", says: words("one day: `today`, `tomorrow`, `2027-01-09`", "某一天：`today`（今天）、`tomorrow`（明天）、`2027-01-09`"), schema: { type: "string", format: "date" },
  read(raw): Taken<Period> {
    const got = readPeriod(raw), value = got?.value;
    const isOne = value && ("ref" in value ? ["today", "tomorrow", "yesterday"].includes(value.ref) : !("until" in value) && value.from === value.to);
    return isOne ? got! : { wrong: words("One day belongs here, such as today, tomorrow or 2027-01-09.", "这里写某一天，例如 today、tomorrow 或 2027-01-09。") };
  },
  write,
});
