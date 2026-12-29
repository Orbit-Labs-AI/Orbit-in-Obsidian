import { dateColumn, dayChart, led, type Led } from "./days.ts";
import { pair, fill, h, sentence, type Words } from "../../../ui/index.ts";
import { eachDay, type Seen, type Widget } from "../widget.ts";
import { amountOf, dayOf, numberOf, spanOf } from "../words.ts";

const choice = ["metrics.words", "metrics.agent-words", "metrics.outside-words", "metrics.notes", "metrics.changes", "task.done", "comment.written"] as const;
const short = (day: string): Words => { const [, month, date] = day.split("-").map(Number); return [`${month}/${date}`, `${month}/${date}`]; };

function finding({ period, metric }: Seen): Words {
  const values = eachDay(period, metric.id), measured = values.filter(value => value !== null), most = Math.max(0, ...measured);
  if (!measured.length) return ["这段时间没有统计到", "Nothing was measured in this time"];
  if (most === 0) return ["这段时间没有", "None in this time"];
  const days = values.length, average = measured.reduce((sum, one) => sum + one, 0) / measured.length;
  return fill(["{span}平均每天 {average}，{day}最多：{most}", "{average} a day over {span}, most on {day}: {most}"], { span: days === 365 ? ["一年", "a year"] : days === 1 ? ["1 天", "1 day"] : spanOf(days), average: numberOf(average < 10 ? Math.round(average * 10) / 10 : Math.round(average)), day: dayOf(period.days![values.indexOf(most)]!), most: amountOf(most, metric.unit) });
}

export function drawTrend(seen: Seen, { table, change }: Led = {}) {
  const { period, metric } = seen;
  return dayChart(seen, led(change, finding(seen)), pair(metric.unit), [
    { id: metric.id, name: pair(metric.name), values: eachDay(period, metric.id), tone: "here" },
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
