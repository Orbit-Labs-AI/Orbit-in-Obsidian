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
