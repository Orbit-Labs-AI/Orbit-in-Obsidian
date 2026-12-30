export type Day = string
export type Weekday = 1 | 2 | 3 | 4 | 5 | 6 | 7

const dayLength = 86_400_000

function midnight(value: unknown): number {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000")) return NaN
  const time = Date.parse(value + "T00:00:00Z")
  return Number.isFinite(time) && new Date(time).toISOString().startsWith(value) ? time : NaN
}

export function isDay(value: unknown): value is Day {
  return Number.isFinite(midnight(value))
}

function timeOf(day: Day): number {
  const time = midnight(day)
  if (!Number.isFinite(time)) throw new RangeError("Invalid calendar day")
  return time
}

export function compare(a: Day, b: Day): -1 | 0 | 1 {
  const delta = timeOf(a) - timeOf(b)
  return delta === 0 ? 0 : delta < 0 ? -1 : 1
}

export function addDays(day: Day, count: number): Day {
  if (!Number.isSafeInteger(count)) throw new RangeError("Expected a whole number of days")
  return asDay(new Date(timeOf(day) + count * dayLength))
}

export function addMonths(day: Day, count: number): Day {
  if (!Number.isSafeInteger(count)) throw new RangeError("Expected a whole number of months")
  const date = new Date(timeOf(day))
  const original = date.getUTCDate()
  date.setUTCMonth(date.getUTCMonth() + count + 1, 0)
  date.setUTCDate(Math.min(original, date.getUTCDate()))
  return asDay(date)
}

function asDay(date: Date): Day {
  const next = date.toISOString().slice(0, 10)
  if (!isDay(next)) throw new RangeError("Day out of range")
  return next
}

export function localDay(at: number | string): Day {
  const date = new Date(at)
  return asDay(new Date(date.getTime() - date.getTimezoneOffset() * 60_000))
}

export function endOfDay(day: Day): string {
  timeOf(day)
  return new Date(day + "T23:59:59.999").toISOString()
}

export function daysBetween(from: Day, to: Day): number {
  return (timeOf(to) - timeOf(from)) / dayLength
}

/** A day of another year is said with its year, unless it is less than half a year away. */
export const saysYear = (day: Day, today: Day): boolean => day.slice(0, 4) !== today.slice(0, 4) && Math.abs(daysBetween(today, day)) > 182

export function weekday(day: Day): Weekday {
  return (new Date(timeOf(day)).getUTCDay() || 7) as Weekday
}

type Language = "zh" | "en"
const months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]
const weekdays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]

export function weekdayText(day: Weekday, lang: Language): string {
  return lang === "zh" ? "一二三四五六日"[day - 1]! : weekdays[day - 1]!
}

export function monthText(month: number, lang: Language, long = false): string {
  if (lang === "zh") return `${month}月`
  const name = months[month - 1]!
  return long ? name : name.slice(0, 3)
}

interface DateStyle {
  readonly base?: Day
  readonly year?: boolean
  readonly withWeekday?: boolean
  readonly long?: boolean
}

export function dateText(day: Day, lang: Language, { base, year = saysYear(day, base ?? localDay(Date.now())), withWeekday, long }: DateStyle = {}): string {
  const y = day.slice(0, 4), m = monthText(Number(day.slice(5, 7)), lang, long), d = Number(day.slice(8))
  const wd = withWeekday ? weekdayText(weekday(day), lang) : ""
  return lang === "zh" ? `${year ? y + "年" : ""}${m}${d}日${wd ? "周" + wd : ""}`
    : `${wd ? wd + " " : ""}${d} ${m}${year ? " " + y : ""}`
}

export function dateWords(day: Day, style?: DateStyle): readonly [string, string] {
  return [dateText(day, "zh", style), dateText(day, "en", style)]
}

export function clockText(at: string | Date): string {
  const date = typeof at === "string" ? new Date(at) : at
  return date.toTimeString().slice(0, 5)
}

export function stampText(at: string | number, lang: Language, base = localDay(Date.now())): string {
  const date = new Date(at)
  return Number.isFinite(date.getTime()) ? `${dateText(localDay(date.getTime()), lang, { base })} ${clockText(date)}` : String(at)
}

export function stampWords(at: string | number, base = localDay(Date.now())): readonly [string, string] {
  return [stampText(at, "zh", base), stampText(at, "en", base)]
}
