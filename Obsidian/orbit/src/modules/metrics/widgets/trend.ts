import { dateWords } from "../../../shared/day.ts";
import { dateColumn, dayChart, led, type Led } from "./days.ts";
import { pair, fill, sentence, type Words } from "../../../ui/index.ts";
import { eachDay, type Seen, type Widget } from "../widget.ts";
import { amountOf, dayOf, spanOf } from "../words.ts";

const choice = ["metrics.words", "metrics.agent-words", "metrics.outside-words", "metrics.notes", "metrics.changes", "task.done", "comment.written"] as const;
const short = (day: string): Words => dateWords(day, { year: false });

function finding({ period, metric, today }: Seen, values: readonly (number | null)[]): Words {
  const running = today !== undefined && period.days?.at(-1) === today;
  const measured = (running ? values.slice(0, -1) : values).filter(value => value !== null);
  const count = measured.length, days = values.length;
  if (!count) {
    const latest = running ? values.at(-1) : null;
    return latest == null ? ["这段时间没有统计到", "Nothing was measured in this time"]
      : fill(["今天截至目前：{amount}", "Today so far: {amount}"], { amount: amountOf(latest, metric.unit) });
  }

  const most = Math.max(...measured), peak = { day: dayOf(period.days![values.indexOf(most)]!), amount: amountOf(most, metric.unit) };
  if (count === 1 && running) return fill(["仅 1 天有完整记录：{day}，{amount}", "One full day recorded: {day}, {amount}"], peak);
  if (count === 1) return fill(days === 1
    ? ["{day}：{amount}", "{day}: {amount}"]
    : ["{days} 天中仅 1 天有记录：{day}，{amount}", "Data for 1 of {days} days: {day}, {amount}"], { days, ...peak });

  const mean = measured.reduce((sum, one) => sum + one, 0) / count;
  const average = amountOf(mean < 10 ? Math.round(mean * 10) / 10 : Math.round(mean), metric.unit);
  const summary = running
    ? fill(["已统计 {count} 个完整日，日均 {average}", "Daily average over {count} completed days: {average}"], { average, count })
    : count === days
      ? fill(["{span}内日均 {average}", "Daily average over {span}: {average}"], { average, span: days === 365 ? ["一年", "a year"] : spanOf(days) })
      : fill(["{days} 天中 {count} 天有记录，日均 {average}", "Daily average ({count} of {days} days recorded): {average}"], { average, count, days });
  return most === 0 ? summary : fill(["{summary}，{day}最多：{amount}", "{summary}. Peak on {day}: {amount}"], { summary, ...peak });
}

export function drawTrend(seen: Seen, { table, change, coverage }: Led = {}) {
  const { period, metric } = seen, values = eachDay(period, metric.id);
  const result = led(change, finding(seen, values));
  const title = coverage ? fill(["{coverage}{result}", "{coverage} {result}"], { coverage, result }) : result;
  return dayChart(seen, title, pair(metric.unit), [
    { id: metric.id, name: pair(metric.name), values, tone: "here" },
  ], short, table);
}

export const trend: Widget = {
  id: "trend", title: ["每天的变化", "Trend"], wide: 4, choice,
  about: ["一个指标在这段时间里每天的数字。没有统计到的日子断开，不当作 0。点按一天，整页都只说那一天。", "One metric on each day of the period. Where nothing was measured the line breaks off; it isn’t drawn as 0. Press a day and the whole page speaks of it."],
  needs: { also: ["days"], metrics: choice },
  heading: ({ choice }) => sentence(["每天的{metric}", "{metric} on each day"], { metric: choice }),
  draw: seen => drawTrend(seen),
  rows: ({ period, metric }) => { const values = eachDay(period, metric.id); return [[dateColumn, pair(metric.name)], ...period.days!.map((day, at) => [day, values[at] ?? null])]; },
};
