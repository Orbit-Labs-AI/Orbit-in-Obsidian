import type { Day } from "../../../kernel/index.ts";
import { fill, h, TrendChart, type State, type TrendSeries, type Words } from "../../../ui/index.ts";
import type { Seen } from "../widget.ts";
import { dayOf } from "../words.ts";

export const dateColumn: Words = ["日期", "Date"];
/** What the page adds to a drawing that stands alone: the sign for its table is outside, and its title begins with what has changed. */
export interface Led { readonly table?: State<boolean>; readonly change?: Words | undefined; readonly coverage?: Words | undefined }
export const led = (change: Words | undefined, title: Words): Words => change ? [`${change[0]}。${title[0]}`, `${change[1]}. ${title[1]}`] : title;
export const points: Words = ["分", "points"];

export function dayChart({ period, today, day, choose }: Seen, title: Words, unit: Words, series: TrendSeries[], short?: (key: Day) => Words, table?: State<boolean>) {
  return h(TrendChart, {
    title, unit, series, ...table && { table },
    points: (period.days ?? []).map(key => key === today
      ? { key, running: true, label: fill(["{day}（统计中）", "{day} (so far)"], { day: dayOf(key) }), short: ["今天（统计中）", "Today so far"] as Words }
      : { key, label: dayOf(key), ...short && { short: short(key) } }),
    onPick: (_, point) => choose(point.key as Day),
    ...day && { selected: day },
  });
}
