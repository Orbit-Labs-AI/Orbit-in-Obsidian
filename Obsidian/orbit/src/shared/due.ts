import type { Stage } from "../contracts/calendar.ts";
import { addDays, type Day } from "./day.ts";

/** So many days before its day a thing begins to remind. */
export const SOON = 3;

/** How near a day has come; null while it is further away than the days in which it reminds. */
export const stageOf = (day: Day, today: Day): Stage | null =>
  day < today ? "overdue" : day === today ? "today" : day <= addDays(today, SOON) ? "soon" : null;

/** The day on which that changes by itself; null once it is overdue, because then only a person changes it. */
export function nextStage(day: Day, today: Day): Day | null {
  if (day < today) return null;
  if (day === today) return addDays(day, 1);
  const soon = addDays(day, -SOON);
  return today < soon ? soon : day;
}

/** The moment at which a day begins on this device. */
export const beginningOf = (day: Day): string => new Date(day + "T00:00:00").toISOString();
