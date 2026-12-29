import type { Day } from "../../../kernel/index.ts";
import { h, TrendChart, type TrendSeries, type Words } from "../../../ui/index.ts";
import type { Seen } from "../widget.ts";
import { dayOf } from "../words.ts";

export const dateColumn: Words = ["日期", "Date"];
export const points: Words = ["分", "points"];

export function dayChart({ period, day, choose }: Seen, title: Words, unit: Words, series: TrendSeries[], short?: (key: Day) => Words) {
  return h(TrendChart, {
    title, unit, series,
    points: (period.days ?? []).map(key => ({ key, label: dayOf(key), ...short && { short: short(key) } })),
    onPick: (_, point) => choose(point.key as Day),
    ...day && { selected: day },
  });
}
