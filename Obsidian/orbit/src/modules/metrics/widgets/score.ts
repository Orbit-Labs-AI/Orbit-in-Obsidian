import { scores, type MetricId, type ScorePart } from "../../../contracts/metrics.ts";
import type { Day } from "../../../kernel/index.ts";
import { asWritten, h, Metric, sentence, table, TrendChart, type Fact, type Words } from "../../../ui/index.ts";
import type { Seen, Widget } from "../widget.ts";
import { changeOf, dayOf, numberOf } from "../words.ts";

const warning: Words = ["活跃度反映参与多少，不代表工作质量。", "The score reflects participation, not the quality of the work."];
const how: Words = ["先按天限制各项数量，再折算成一周。每项得分是权重乘以周数量与满分标准之比的平方根，最高不超过权重。单日强度不含节奏，其余权重按比例分配，满分标准取一周的五分之一。", "Daily limits apply before converting to a weekly rate. Each part earns its weight times the square root of the weekly rate divided by its target, capped at its weight. Daily intensity leaves out rhythm, redistributes its weight and uses a fifth of each weekly target."];
const columns: Words[] = [["项目", "Part"], ["计算内容", "What counts"], ["数量", "Amount"], ["每日上限", "Daily limit"], ["计入", "Counted"], ["每周", "Per week"], ["满分标准", "Target"], ["权重", "Weight"], ["得分", "Points"]];
const nameOf = ({ zh, en }: ScorePart["name"]): Words => [zh, en];
const round = (n: number) => Math.round(n * 100) / 100;
function formula(one: ScorePart, { define }: Seen): Words {
  const terms = Object.entries(one.of).flatMap(([id, weight]) => {
    const metric = define(id as MetricId);
    if (!metric) return [];
    const suffix = weight === 1 ? "" : ` (${weight})`;
    return [[metric.name.zh + suffix, metric.name.en + suffix] as Words];
  });
  return [terms.map(one => one[0]).join("，"), terms.map(one => one[1]).join(", ")];
}

function detail(seen: Seen, definitions: readonly ScorePart[]) {
  return (seen.shown.score?.parts ?? []).flatMap(part => {
    const one = definitions.find(one => one.id === part.id);
    if (!one) return [];
    return [{ id: part.id, name: nameOf(one.name), cells: [
      formula(one, seen), part.amount, one.daily ?? null, part.counted, round(part.week), one.full, one.weight, round(part.points),
    ] }];
  });
}

type Row = ReturnType<typeof detail>[number];
const facts = columns.slice(1).map((name, i): Fact<Row> => ({
  id: String(i), name, width: i ? 100 : 270, end: !!i, named: true,
  draw: row => { const n = row.cells[i]; return n == null ? asWritten("—") : typeof n === "number" ? numberOf(n) : n; },
}));

export function score(team: boolean): Widget {
  const tableOf = team ? scores.team : scores.solo;
  return {
    id: "score", wide: 6, advanced: true, title: ["活跃度", "Activity score"], about: how,
    needs: { metrics: [...new Set(tableOf.flatMap(one => Object.keys(one.of) as MetricId[]))], also: ["score", "days"] },
    draw(seen) {
      const { period, shown, day, choose } = seen, result = shown.score;
      if (!result || !period.score) return null;
      const rows = detail(seen, tableOf);
      return [
        sentence(warning, {}, "side"),
        h(Metric, { label: ["活跃度", "Activity score"], value: numberOf(result.total), unit: ["分", "points"], how,
          ...result.before !== null && { change: changeOf(result.total, result.before, shown) } }),
        h(TrendChart, {
          title: ["单日强度与截至当天的七天活跃度", "Daily intensity and the seven days up to each day"], unit: ["分", "points"],
          points: (period.days ?? []).map(day => ({ key: day, label: dayOf(day) })),
          series: [{ id: "daily", name: ["单日", "Daily"], values: period.score.days }, { id: "rolling", name: ["七天", "Seven days"], values: period.score.rolling }],
          onPick: (_, point) => choose(point.key as Day), ...day && { selected: day },
        }),
        table<Row>({ place: "metrics.formula", label: ["活跃度算法", "Score calculation"], titleName: columns[0]!, dense: true,
          rows, id: one => one.id, name: one => one.id, title: one => one.name, facts, empty: ["没有统计到", "No measurements"] }),
      ];
    },
    rows: seen => [columns, ...detail(seen, tableOf).map(one => [one.name, ...one.cells])],
  };
}
