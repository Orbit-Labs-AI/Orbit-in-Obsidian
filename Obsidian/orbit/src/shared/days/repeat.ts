import type { Repeat, StoredRepeat } from "../../contracts/repeat.ts";
import type { Weekday } from "../day.ts";
import { advanceRecurrence, describeRecurrence, normalizeRule, type RecurrenceRule } from "./recurrence.ts";
import { parseDayParts } from "./time.ts";

type Day = NonNullable<StoredRepeat["position"]>["due"];

function recurrence({ rule, from }: Repeat): RecurrenceRule {
  const { weekdays, ...rest } = rule;
  return { ...rest, from: from === "due" ? "calendar" : "completion", ...(weekdays && { weekdays: weekdays as readonly Weekday[] }) };
}

export const repeatKey = (repeat: Repeat) => JSON.stringify(normalizeRule(recurrence(repeat)));

export function repeatWords(repeat: StoredRepeat, language: "zh" | "en", due?: string | null): string {
  const start = due && repeat.from === "due" ? (repeat.position?.due === due ? repeat.position.start : due) : null;
  return describeRecurrence(recurrence(repeat), language, start ? { start } : undefined);
}

export function nextRepeat(repeat: StoredRepeat, due: string | null, today: string) {
  const { rule, from, position } = repeat;
  const completion = from === "done" || !due;
  const current = !completion && due === position?.due ? position : undefined;
  const anchor = completion ? today : due;
  const start = current?.start ?? anchor;
  const scheduled = current?.scheduled ?? anchor;
  const number = position?.number ?? 1;
  const first = parseDayParts(start);
  const { next, missingYears } = advanceRecurrence({
    ...recurrence(repeat),
    from: completion ? "completion" : "calendar",
    ...(!completion && (rule.frequency === "monthly" || rule.frequency === "yearly") && { monthDay: rule.monthDay ?? first.day }),
    ...(!completion && rule.frequency === "yearly" && { month: first.month }),
  }, { start: scheduled, scheduled, effective: anchor, asOf: anchor, completedOn: today, completedCount: number });
  const following: StoredRepeat | null = next && {
    rule, from, position: { start: start as Day, scheduled: next.scheduled as Day, due: next.effective as Day, number: number + 1 },
  };
  return { following, missingYears };
}

export function holidayWarning(years: readonly number[]) {
  if (!years.length) return null;
  const dates = years.length > 3 ? `${years[0]}–${years.at(-1)}` : years.join(", ");
  return {
    zh: `${dates} 年的节假日安排尚未公布，暂按周一至周五计算。`,
    en: `Holiday dates are unavailable for ${dates}. Using Monday to Friday.`,
  };
}

export function previewRepeat(repeat: StoredRepeat, due: string | null, today: string) {
  const days: Day[] = [], missing = new Set<number>();
  let current = repeat;
  while (days.length < 3) {
    const { following, missingYears } = nextRepeat(current, due, today);
    for (const year of missingYears) missing.add(year);
    if (!following?.position) break;
    current = following;
    due = today = following.position.due;
    days.push(following.position.due);
  }
  return { days, missingYears: [...missing] };
}
