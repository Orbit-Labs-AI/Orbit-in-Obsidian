import type { MetricId } from "../../../contracts/metrics.ts";
import { asWritten, BarChart, fill, h, PropertyList, type BarPart, type ChartTone, type Property, type Words } from "../../../ui/index.ts";
import { nowOf, type Seen, type Widget } from "../widget.ts";
import { amountOf, lineOf, numberOf } from "../words.ts";

const tones: Readonly<Record<string, ChartTone>> = { "in-progress": "here", "in-review": "ai", done: "good" };
const lines = [["metrics.vault-notes", ["笔记", "Notes"]], ["metrics.vault-words", ["字数", "Words"]], ["review.waiting", ["待审阅", "Waiting for review"]], ["decision.open", ["待决定", "To be decided"]]] as const satisfies readonly (readonly [MetricId, Words])[];

/** What stands there now, whatever period is chosen: null for what is still being counted. */
const standing = ({ period, define }: Seen, metric: MetricId, name: Words) => define(metric) ? [{ metric, name, n: nowOf(period, metric)?.n ?? null }] : [];
const tasks = ({ period }: Seen) => {
  const open = nowOf(period, "task.open"), late = nowOf(period, "task.overdue")?.n ?? 0, parts = open?.parts.filter(one => one.n > 0) ?? [];
  return { parts, all: parts.reduce((sum, one) => sum + one.n, 0), said: open && lineOf([fill(["{n} 项未完成", "{n} open"], { n: numberOf(open.n) }), ...late ? [fill(["{n} 项逾期", "{n} overdue"], { n: numberOf(late) })] : []]) };
};

export function standingLine(seen: Seen): Words {
  const { said } = tasks(seen), waiting = nowOf(seen.period, "review.waiting")?.n ?? 0;
  const detail = lineOf([
    ...said ? [said] : [],
    ...waiting ? [fill(["{n} 篇待审阅", "{n} awaiting review"], { n: numberOf(waiting) })] : [],
  ]);
  return said || waiting
    ? fill(["现在：{detail}。查看每日明细", "Now: {detail}. See daily details"], { detail })
    : ["现在的情况和每日明细", "How things stand and daily details"];
}

export const overview = (version: string | null): Widget => ({
  id: "overview", title: ["现在的情况", "How things stand"], wide: 2,
  about: ["仓库和工作现在的样子，与选了哪段时间无关。", "The vault and the work as they are now, whatever period is chosen."],
  needs: { also: ["now"], metrics: [...lines.map(([metric]) => metric), "task.open", "task.overdue"] },
  draw(seen) {
    const { parts, all, said } = tasks(seen), missing: Words = ["还在统计", "Still being counted"];
    const properties: readonly Property[] = [
      ...lines.flatMap(([metric, name]) => standing(seen, metric, name)).map(({ metric, name, n }) => ({ id: metric, name, draw: n === null ? missing : amountOf(n, seen.define(metric)!.unit) })),
      ...version ? [{ id: "version", name: ["Orbit 版本", "Orbit version"] as Words, draw: asWritten(version) }] : [],
    ];
    return [
      h(PropertyList, { label: ["现在的情况", "How things stand"], properties }),
      said && h(BarChart, { title: all ? said : ["还没有任务", "No tasks yet"], unit: ["项", "tasks"], bars: all ? [{ id: "tasks", label: ["任务", "Tasks"], value: all, parts: parts.map(({ id, name, n }): BarPart => ({ id, name: [name.zh, name.en], value: n, tone: tones[id] ?? "soft" })) }] : [] }),
    ];
  },
  rows(seen) {
    const { parts } = tasks(seen);
    return [[["项目", "What"], ["数量", "Number"]], ...lines.flatMap(([metric, name]) => standing(seen, metric, name)).map(({ name, n }) => [name, n]), ...parts.map(({ name, n }) => [fill(["任务：{name}", "Tasks: {name}"], { name: [name.zh, name.en] }), n])];
  },
});
