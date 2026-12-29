import type { ChartPart } from "../../../contracts/component.ts";
import { asWritten, BarChart, h, Heatmap, TrendChart, type Child } from "../../../ui/index.ts";

export function drawChart(part: ChartPart, title: string): Child {
  const { across, series } = part;
  const common = {
    title: asWritten(title || series.map(one => one.name).join(", ")),
    ...(part.unit ? { unit: asWritten(part.unit) } : {}),
  };
  const columns = across.map((label, index) => ({ id: String(index), label: asWritten(label || "—") }));
  if (part.as === "heatmap") {
    return h(Heatmap, {
      ...common, mode: "matrix", columns,
      rows: series.map((one, index) => ({ id: String(index), label: asWritten(one.name) })),
      cells: series.flatMap((one, row) => one.values.map((value, col) => ({ row, col, value }))),
    });
  }
  if (part.as === "bars") {
    const bars = columns.flatMap(({ id, label }, at) => series.flatMap((one, index) => {
      const value = one.values[at];
      if (value == null) return [];
      return [{ id: `${id}:${index}`, label: series.length === 1 ? label : asWritten(`${label[0]} · ${one.name}`), value }];
    }));
    return h(BarChart, { ...common, bars, orientation: "vertical" });
  }
  return h(TrendChart, {
    ...common,
    points: columns.map(({ id, label }) => ({ key: id, label })),
    series: series.map((one, index) => ({ id: String(index), name: asWritten(one.name), values: one.values })),
  });
}
