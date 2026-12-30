import type { Day } from "../../../kernel/index.ts";
import { h, TrendChart, type State, type TrendSeries, type Words } from "../../../ui/index.ts";
import type { Seen } from "../widget.ts";
import { dayOf } from "../words.ts";

export const dateColumn: Words = ["日期", "Date"];
/** What the page adds to a drawing that stands alone: the sign for its table is outside, and its title begins with what has changed. */
export interface Led { readonly table?: State<boolean>; readonly change?: Words | undefined }
export const led = (change: Words | undefined, title: Words): Words => change ? [`${change[0]}。${title[0]}`, `${change[1]}. ${title[1]}`] : title;
export const points: Words = ["分", "points"];

export function dayChart({ period, day, choose }: Seen, title: Words, unit: Words, series: TrendSeries[], short?: (key: Day) => Words, table?: State<boolean>) {
  return h(TrendChart, {
    title, unit, series, ...table && { table },
    points: (period.days ?? []).map(key => ({ key, label: dayOf(key), ...short && { short: short(key) } })),
    onPick: (_, point) => choose(point.key as Day),
    ...day && { selected: day },
  });
}
