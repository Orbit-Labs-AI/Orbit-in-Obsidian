import { createElement } from "preact";
import { state, type Example } from "../../../../src/ui/parts/../../../src/ui/component.ts";
import { BarChart } from "../../../../src/ui/parts/bar-chart/bar-chart.ts";
import { Heatmap } from "../../../../src/ui/parts/heatmap/heatmap.ts";
import { Metric } from "../../../../src/ui/parts/metric/metric.ts";
import { TrendChart } from "../../../../src/ui/parts/trend-chart/trend-chart.ts";
import { ChartGrid, type ChartTile } from "../../../../src/ui/parts/chart-grid/chart-grid.ts";

const teamPeriod = state("30d");
const personalPeriod = state("30d");
const customPeriod = state("7d");

const days = [
  { key: "d1", label: ["12月23日", "Dec 23"] as const, short: ["23日", "12/23"] as const },
  { key: "d2", label: ["12月25日", "Dec 25"] as const, short: ["25日", "12/25"] as const },
  { key: "d3", label: ["12月27日", "Dec 27"] as const, short: ["27日", "12/27"] as const },
  { key: "d4", label: ["12月29日", "Dec 29"] as const, short: ["29日", "12/29"] as const },
];

const teamTiles: readonly ChartTile[] = [
  {
    id: "done",
    title: ["完成任务", "Completed tasks"],
    draw: period => createElement(Metric, {
      label: ["按时完成", "Done on time"],
      value: period === "7d" ? ["18", "18"] : ["74", "74"],
      unit: ["项", "tasks"],
      change: period === "7d" ? ["比上一周期多 3 项", "3 more than prior period"] : ["比上月多 12 项", "12 more than last month"],
      how: ["所选周期内按截止日期完成的任务数。", "Tasks completed by their due date in the selected period."],
      onPress: () => {},
    }),
  },
  {
    id: "trend",
    title: ["编辑趋势", "Editing trend"],
    span: 2,
    draw: period => createElement(TrendChart, {
      title: ["本周协作编辑稳定增长", "Collaborative edits grew steadily"],
      unit: ["次", "edits"],
      points: days,
      series: [{ id: "e", name: ["修改", "Edits"], values: period === "7d" ? [12, 16, 19, 24] : [40, 52, 61, 74], tone: "here" }],
    }),
  },
  {
    id: "folders",
    title: ["活跃目录", "Active folders"],
    draw: () => createElement(BarChart, {
      title: ["手册目录更新最多", "Handbook updated most"],
      unit: ["篇", "notes"],
      bars: [
        { id: "h", label: ["手册", "Handbook"], value: 28 },
        { id: "p", label: ["产品", "Product"], value: 19 },
        { id: "d", label: ["决策", "Decisions"], value: 9 },
      ],
    }),
  },
  {
    id: "members",
    title: ["成员协作矩阵", "Member collaboration"],
    teamOnly: true,
    span: 2,
    draw: () => createElement(Heatmap, {
      title: ["核心成员集中在工作日协作", "Core members collaborate on weekdays"],
      unit: ["篇", "notes"],
      mode: "matrix",
      rows: [{ id: "sy", label: ["沈以宁", "Yining"] }, { id: "lw", label: ["林未", "Wei"] }],
      columns: [{ id: "a", label: ["手册", "Handbook"] }, { id: "b", label: ["产品", "Product"] }],
      cells: [{ row: 0, col: 0, value: 14 }, { row: 0, col: 1, value: 8 }, { row: 1, col: 0, value: 6 }, { row: 1, col: 1, value: 11 }],
    }),
  },
];

export const examples: readonly Example[] = [
  {
    name: ["团队统计总览（共享时间段与复制 CSV）", "Team statistics overview with shared period and CSV copy"],
    shows: ["rest"],
    draw: () => createElement(ChartGrid, {
      title: ["团队工作统计", "Team statistics"],
      period: teamPeriod,
      workspace: "team",
      tiles: teamTiles,
      csvRows: period => [["period", "metric", "value"], [period, "Done on time", period === "7d" ? 18 : 74]],
    }),
  },
  {
    name: ["个人空间自动隐藏团队小组件", "Personal workspace omits team widgets and notes coverage"],
    shows: ["personal"],
    draw: () => createElement(ChartGrid, {
      title: ["个人写作统计", "Personal writing statistics"],
      period: personalPeriod,
      workspace: "personal",
      coverage: ["仅统计本机自 2026-11-01 起的修改记录（未启用 Git 历史）。", "Covers local edits since 2026-11-01 only (Git history is off)."],
      tiles: [teamTiles[0]!, teamTiles[2]!, teamTiles[3]!],
    }),
  },
  {
    name: ["自定义排序、列宽与隐藏", "Customize mode: reorder, toggle span, hide and reset"],
    shows: ["customize"],
    draw: () => createElement(ChartGrid, {
      title: ["调整统计卡片顺序", "Arrange statistics widgets"],
      period: customPeriod,
      workspace: "personal",
      initialCustomize: true,
      tiles: [teamTiles[0]!, teamTiles[2]!],
    }),
  },
  {
    name: ["新空间尚无统计数据", "Empty statistics in a brand-new workspace"],
    shows: ["empty"],
    draw: () => createElement(ChartGrid, {
      title: ["工作统计", "Statistics"],
      tiles: [],
    }),
  },
];
