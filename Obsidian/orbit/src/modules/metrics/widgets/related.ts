import { asWritten, BarChart, fill, h, Heatmap, type Words } from "../../../ui/index.ts";
import type { Answer } from "../../../contracts/metrics.ts";
import type { Widget } from "../widget.ts";

type Pair = NonNullable<Answer["pairs"]>[number];

export function connections(pairs: readonly Pair[], title: Words, unit: Words, pick: (name: string, pair: Pair) => void, label: (id: string) => Words = asWritten) {
  const top = pairs.slice(0, 12);
  const names = [...new Set(top.flatMap(pair => [pair.a, pair.b]))];
  const labels = names.map((name, i) => ({ id: String(i), label: label(name) }));
  const by = new Map<string, Map<string, Pair>>();
  for (const pair of pairs) {
    for (const [a, b] of [[pair.a, pair.b], [pair.b, pair.a]] as const) {
      const links = by.get(a) ?? new Map<string, Pair>();
      links.set(b, pair);
      by.set(a, links);
    }
  }
  const cells = names.flatMap((name, row) => names.map((other, col) => ({ row, col, value: by.get(name)?.get(other)?.weight ?? null })));
  return [
    h(Heatmap, { mode: "matrix", title, rows: labels, columns: labels, cells, unit, onPick: ({ row, col }) => {
      const name = names[row]!, pair = by.get(name)?.get(names[col]!);
      if (pair) pick(name, pair);
    } }),
    !!top.length && h(BarChart, {
      title: ["联系最密切的组合", "Strongest pairs"], unit, limit: 5,
      bars: top.map(({ a, b, weight }, i) => ({ id: String(i), label: fill(["{a} / {b}", "{a} / {b}"], { a: label(a), b: label(b) }), value: weight })),
      onPick: (_, i) => pick(top[i]!.a, top[i]!),
    }),
  ];
}

export const related: Widget = {
  id: "related", title: ["关联文件夹", "Related folders"], wide: 4, advanced: true,
  about: ["两个顶层文件夹在同一天都改过笔记，就记一天。点按格子打开所在行的文件夹，点按条形打开第一个文件夹。", "Each day when both top-level folders have changed notes counts once. Press a cell for the folder in its row or a bar for the first folder."],
  needs: { metrics: [], also: ["pairs"] },
  draw: ({ shown, openFolder }) => connections(shown.pairs ?? [], ["同一天改过的文件夹", "Folders edited on the same days"], ["天", "days"], openFolder),
  rows: ({ shown }) => [[["文件夹", "Folder"], ["关联文件夹", "Related folder"], ["天数", "Days"]], ...(shown.pairs ?? []).map(one => [one.a, one.b, one.weight])],
};
