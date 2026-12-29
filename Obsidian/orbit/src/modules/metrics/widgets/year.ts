import { units } from "../../../contracts/metrics.ts";
import type { Day } from "../../../kernel/index.ts";
import { pair, fill, h, Heatmap, LoadingState, sentence, type HeatDay, type Words } from "../../../ui/index.ts";
import { eachDay, valueOf, type Seen, type Widget } from "../widget.ts";
import { dateColumn, led, type Led } from "./days.ts";
import { amountOf, dayOf, spanOf } from "../words.ts";

const active = "metrics.active-days", notes = "metrics.notes", choice = ["metrics.words", notes, "metrics.changes", "task.done", "comment.written"] as const;

/** Days in a row on which something was done, the last of them today. A day that isn't over yet doesn't end a run. */
export function runsOf(days: readonly boolean[]): { readonly longest: number; readonly current: number } {
  let longest = 0, run = 0, before = 0;
  for (const did of days) { before = run; run = did ? run + 1 : 0; longest = Math.max(longest, run); }
  return { longest, current: days.at(-1) ? run : before };
}
/** A day without words is told by its notes, where an older Orbit only knew those. */
function heatOf({ year, metric }: Seen): readonly HeatDay[] {
  const values = eachDay(year!, metric.id), edited = eachDay(year!, notes);
  return year!.days!.map((date, at) => {
    const value = values[at] ?? null, known = edited[at] ?? null;
    return value === null && known !== null && metric.unit.en === units.words.en ? { date, value, instead: { value: known, unit: pair(units.notes) } } : { date, value };
  });
}

export function drawYear(seen: Seen, { table, change }: Led = {}) {
  const { year, period, metric, day, choose } = seen;
  if (!year) return h(LoadingState, { kind: "inline" });
  const days = heatOf(seen), { longest, current } = runsOf(eachDay(year, active).map(value => (value ?? 0) > 0)), on = valueOf(period, active);
  const best = days.reduce<HeatDay | null>((top, one) => (one.value ?? 0) > (top?.value ?? 0) ? one : top, null);
  const runs: Words = fill(["一年里最长连续 {longest} 天，目前连续 {current} 天。", "The longest run of the year lasted {longest}, the present one {current}."], { longest: [String(longest), amountOf(longest, units.days)[1]], current: [String(current), amountOf(current, units.days)[1]] });
  const often: Words = on === null ? ["", ""] : fill(["最近 {days}里有 {on} 天在写或处理事情。", "Active on {on} of the last {days}. "], { days: period.days!.length === 365 ? ["365 天", "365 days"] : spanOf(period.days!.length), on });
  return [
    sentence([often[0] + runs[0], often[1] + runs[1]], {}, "side"),
    h(Heatmap, {
      title: led(change, best ? fill(["{day}最多：{amount}", "Most on {day}: {amount}"], { day: dayOf(best.date), amount: amountOf(best.value!, metric.unit) }) : ["这一年还没有数字", "No numbers in this year yet"]),
      unit: pair(metric.unit), days, onPick: ({ key }) => choose(key as Day), ...day && { selected: day }, ...table && { table },
    }),
  ];
}

export const year: Widget = {
  id: "year", title: ["全年活跃情况", "The year"], wide: 4, choice,
  about: ["过去一年里每天做了多少，颜色越深越多。点按一天，整页都只说那一天。", "How much was done on each day of the past year; the darker, the more. Press a day and the whole page speaks of it."],
  needs: { also: ["days"], metrics: [...choice, active], year: true },
  heading: ({ choice }) => sentence(["一年来的{metric}", "{metric} over a year"], { metric: choice }),
  draw: seen => drawYear(seen),
  rows(seen) {
    const days = heatOf(seen), instead = days.some(one => one.instead);
    return [[dateColumn, pair(seen.metric.name), ...instead ? [["修改的笔记", "Notes edited"] as Words] : []], ...days.map(({ date, value, instead: known }) => [date, value, ...instead ? [known?.value ?? null] : []])];
  },
};
