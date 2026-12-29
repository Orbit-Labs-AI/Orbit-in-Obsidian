import type { Day } from "../../../kernel/index.ts";
import { fill, h, sentence, TrendChart, type Words } from "../../../ui/index.ts";
import { eachDay, type Seen, type Widget } from "../widget.ts";
import { amountOf, dayOf, numberOf } from "../words.ts";

const choice = ["metrics.words", "metrics.agent-words", "metrics.outside-words", "metrics.notes", "metrics.changes", "task.done", "comment.written"] as const;
const short = (day: string): Words => { const [, month, date] = day.split("-").map(Number); return [`${month}/${date}`, `${month}/${date}`]; };

function finding({ period, metric }: Seen): Words {
  const values = eachDay(period, metric.id), measured = values.filter(value => value !== null), most = Math.max(0, ...measured);
  if (!measured.length) return ["这段时间没有统计到", "Nothing was measured in this time"];
  if (most === 0) return ["这段时间没有", "None in this time"];
  const average = measured.reduce((sum, one) => sum + one, 0) / measured.length;
  return fill(["平均每天 {average}，{day}最多：{most}", "{average} a day on average, most on {day}: {most}"], { average: numberOf(average < 10 ? Math.round(average * 10) / 10 : Math.round(average)), day: dayOf(period.days![values.indexOf(most)]!), most: amountOf(most, metric.unit) });
}

export const trend: Widget = {
  id: "trend", title: ["每天的变化", "Trend"], wide: 4, choice,
  about: ["一个指标在这段时间里每天的数字。没有统计到的日子断开，不当作 0。点按一天，整页都只说那一天。", "One metric on each day of the period. Where nothing was measured the line breaks off; it isn’t drawn as 0. Press a day and the whole page speaks of it."],
  needs: { also: ["days"], metrics: choice },
  heading: ({ choice }) => sentence(["每天的{metric}", "{metric} on each day"], { metric: choice }),
  draw(seen) {
    const { period, metric, day, choose } = seen, name: Words = [metric.name.zh, metric.name.en];
    return h(TrendChart, {
      title: finding(seen), unit: [metric.unit.zh, metric.unit.en], points: period.days!.map(one => ({ key: one, label: dayOf(one), short: short(one) })), series: [{ id: metric.id, name, values: eachDay(period, metric.id), tone: "here" }],
      onPick: (_, { key }) => choose(key as Day), ...day && { selected: day },
    });
  },
  rows: ({ period, metric }) => { const values = eachDay(period, metric.id); return [[["日期", "Date"], [metric.name.zh, metric.name.en]], ...period.days!.map((day, at) => [day, values[at] ?? null])]; },
};
