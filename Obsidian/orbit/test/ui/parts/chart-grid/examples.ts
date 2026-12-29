import { createElement } from "preact";
import { state, type Example } from "../../../../src/ui/component.ts";
import { BarChart } from "../../../../src/ui/parts/bar-chart/bar-chart.ts";
import { ChartGrid, type ChartTile } from "../../../../src/ui/parts/chart-grid/chart-grid.ts";
import { Heatmap } from "../../../../src/ui/parts/heatmap/heatmap.ts";
import { Metric } from "../../../../src/ui/parts/metric/metric.ts";
import { TrendChart } from "../../../../src/ui/parts/trend-chart/trend-chart.ts";
import type { Words } from "../../../../src/ui/words.ts";

const days = [
  { key: "2026-12-23", label: ["12月23日", "Dec 23"] as const, short: ["23日", "12/23"] as const },
  { key: "2026-12-25", label: ["12月25日", "Dec 25"] as const, short: ["25日", "12/25"] as const },
  { key: "2026-12-27", label: ["12月27日", "Dec 27"] as const, short: ["27日", "12/27"] as const },
  { key: "2026-12-29", label: ["12月29日", "Dec 29"] as const, short: ["29日", "12/29"] as const },
];
const words = [1_240, 2_105, 860, 3_410], advanced: Words = ["高级", "Advanced"];
const number = (id: string, label: Words, value: Words, unit: Words, change: Words, how: Words, more: Partial<ChartTile> = {}): ChartTile =>
  ({ id, title: label, about: how, heading: false, wide: 1, draw: () => createElement(Metric, { label, value, unit, change, how }), ...more });

const tiles: readonly ChartTile[] = [
  number("words", ["我写的字数", "My words"], ["7,615", "7,615"], ["字", "words"], ["比之前多 12%", "12% more than before"], ["在 Obsidian 里输入或粘贴的字。", "Words typed or pasted in Obsidian."]),
  number("notes", ["修改的笔记", "Notes edited"], ["38", "38"], ["篇", "notes"], ["比之前少 4 篇", "4 fewer than before"], ["正文有修改的笔记，每篇只算一次。", "Notes whose text was changed, each once."]),
  number("done", ["完成的任务", "Tasks done"], ["11", "11"], ["项", "tasks"], ["与之前相同", "As many as before"], ["现在已完成的任务，算在完成的那一天。", "Tasks that are done now, on the day they were finished."]),
  number("bulk", ["批量写入的字数", "Words in bulk"], ["52,040", "52,040"], ["字", "words"], ["之前没有", "None before"], ["一次在一篇笔记里增加超过 200 字的修改，例如导入的文件。", "Changes that add more than 200 words of a note at once, such as imports."], { starts: "hidden", group: advanced }),
  {
    id: "trend", title: ["每天的字数", "Words day by day"], about: ["每天写了多少。\n中文按字计，其他文字按词计。", "How much was written on each day.\nChinese counts by character, other scripts by word."], wide: 4,
    rows: () => [["日期", "字数"], ...days.map(({ key }, at) => [key, words[at]!])],
    draw: () => createElement(TrendChart, { title: ["12月29日写得最多：3,410 字", "Most on Dec 29: 3,410"], unit: ["字", "words"], points: days, series: [{ id: "w", name: ["字数", "Words"], values: words, tone: "here" }] }),
  },
  {
    id: "folders", title: ["常用文件夹", "Active folders"], about: ["改动最多的文件夹。", "The folders with most changes."],
    draw: () => createElement(BarChart, { title: ["手册改得最多", "Handbook changed most"], unit: ["篇", "notes"], bars: [{ id: "h", label: ["手册", "Handbook"], value: 28 }, { id: "p", label: ["产品", "Product"], value: 19 }, { id: "d", label: ["决策", "Decisions"], value: 9 }] }),
  },
  {
    id: "hours", title: ["活跃时段", "Active hours"], about: ["笔记在一周里什么时候被修改。只含这台设备。", "When in the week notes are changed. Only on this device."], wide: 4, starts: "hidden", group: advanced,
    draw: () => createElement(Heatmap, { title: ["多在上午", "Mostly in the morning"], unit: ["次", "times"], mode: "matrix", rows: [{ id: "mon", label: ["一", "Mon"] }, { id: "tue", label: ["二", "Tue"] }], columns: [{ id: "9", label: ["9 时", "9"] }, { id: "10", label: ["10 时", "10"] }], cells: [{ row: 0, col: 0, value: 6 }, { row: 0, col: 1, value: 3 }, { row: 1, col: 0, value: 5 }, { row: 1, col: 1, value: 1 }] }),
  },
];
const label: Words = ["统计", "Statistics"], resting = state(false), arranging = state(true), empty = state(false);

export const examples: readonly Example[] = [
  { name: ["一个人的统计", "One person’s statistics"], shows: ["rest"], draw: () => createElement(ChartGrid, { label, place: "gallery.rest", arranging: resting, tiles }) },
  { name: ["布置时，下面这些可以添加", "While arranging, with what can be added"], shows: ["arranging"], draw: () => createElement(ChartGrid, { label, place: "gallery.arranging", arranging, tiles }) },
  { name: ["全部隐藏了", "Everything is hidden"], shows: ["empty"], draw: () => createElement(ChartGrid, { label, place: "gallery.empty", arranging: empty, tiles: tiles.filter(tile => tile.starts) }) },
];
