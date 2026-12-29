import { createElement } from "preact";
import type { Example } from "../../../../src/ui/parts/../../../src/ui/component.ts";
import { Metric } from "../../../../src/ui/parts/metric/metric.ts";
import { TrendChart, type TrendPoint } from "../../../../src/ui/parts/trend-chart/trend-chart.ts";

const week: readonly TrendPoint[] = [
  { key: "2026-12-23", label: ["12月23日", "Dec 23"], short: ["23日", "12/23"] },
  { key: "2026-12-24", label: ["12月24日", "Dec 24"], short: ["24日", "12/24"] },
  { key: "2026-12-25", label: ["12月25日", "Dec 25"], short: ["25日", "12/25"] },
  { key: "2026-12-26", label: ["12月26日", "Dec 26"], short: ["26日", "12/26"] },
  { key: "2026-12-27", label: ["12月27日", "Dec 27"], short: ["27日", "12/27"] },
  { key: "2026-12-28", label: ["12月28日", "Dec 28"], short: ["28日", "12/28"] },
  { key: "2026-12-29", label: ["12月29日", "Dec 29"], short: ["29日", "12/29"] },
];

export const examples: readonly Example[] = [
  {
    name: ["本周每日完成任务", "Tasks completed each day this week"],
    shows: ["rest"],
    draw: () => createElement(TrendChart, {
      title: ["本周完成的任务比上周增加 18%", "Tasks completed rose 18% this week"],
      unit: ["项 / 天", "tasks / day"],
      points: week,
      series: [{ id: "done", name: ["已完成", "Done"], values: [6, 9, 7, 11, 14, 12, 16], tone: "here" }],
    }),
  },
  {
    name: ["成员与 Agent 的编辑量对比", "Edits by members and agents"],
    shows: ["multi"],
    draw: () => createElement(TrendChart, {
      title: ["Agent 辅助整理在周四超过人工编辑", "Agent edits passed member edits on Thursday"],
      unit: ["次修改", "edits"],
      points: week,
      series: [
        { id: "people", name: ["成员", "Members"], values: [24, 28, 22, 31, 29, 25, 34], tone: "ink" },
        { id: "agents", name: ["Agent", "Agents"], values: [12, 16, 19, 35, 38, 30, 42], tone: "ai" },
        { id: "review", name: ["审阅通过", "Reviewed"], values: [8, 11, 10, 14, 16, 15, 19], tone: "good" },
      ],
    }),
  },
  {
    name: ["指标旁的行内迷你趋势线", "Inline sparkline beside a metric"],
    shows: ["sparkline"],
    draw: () => createElement("div", { class: "orbit" },
      createElement(Metric, {
        label: ["本周完成", "Completed this week"],
        value: ["75", "75"],
        unit: ["项", "tasks"],
        change: ["比上周多 11 项", "11 more than last week"],
        how: ["最近七天标记为已完成的任务总数。", "Total tasks marked Done over the last seven days."],
      }),
      createElement(TrendChart, {
        title: ["近七日完成走势", "Seven-day completion trend"],
        unit: ["项", "tasks"],
        variant: "sparkline",
        points: week,
        series: [{ id: "done", name: ["已完成", "Done"], values: [6, 9, 7, 11, 14, 12, 16], tone: "here" }],
      })),
  },
  {
    name: ["只有一个数据点", "Only one data point"],
    shows: ["single"],
    draw: () => createElement(TrendChart, {
      title: ["第一天记录了 14 篇更新", "14 notes updated on the first day"],
      unit: ["篇", "notes"],
      points: [week[6]!],
      series: [{ id: "notes", name: ["笔记更新", "Notes updated"], values: [14], tone: "ink" }],
    }),
  },
  {
    name: ["极大数值与缺失数据点", "Very large value with a gap"],
    shows: ["extreme"],
    draw: () => createElement(TrendChart, {
      title: ["导入历史文档使单日字数达到 124 万", "Importing archive notes peaked at 1.24M words"],
      unit: ["字", "words"],
      points: week,
      series: [{ id: "words", name: ["新增字数", "Words added"], values: [18_400, 24_200, null, 1_240_000, 31_500, 19_800, 42_100], tone: "warn" }],
    }),
  },
  {
    name: ["无数据与加载状态", "Empty and loading states"],
    shows: ["empty", "loading"],
    draw: () => createElement("div", { class: "orbit" },
      createElement(TrendChart, { title: ["近七日会议记录", "Meeting notes this week"], unit: ["篇", "notes"], points: [], series: [] }),
      createElement(TrendChart, { title: ["近七日审阅耗时", "Review turnaround this week"], unit: ["小时", "hours"], points: [], series: [], loading: true })),
  },
  {
    name: ["用于导出的静态趋势图", "Frozen trend chart for export"],
    shows: ["frozen"],
    draw: () => createElement(TrendChart, {
      title: ["本周未逾期任务稳步上升", "On-time tasks climbed steadily this week"],
      unit: ["项", "tasks"],
      points: week,
      series: [{ id: "ontime", name: ["按时完成", "On time"], values: [5, 7, 8, 9, 12, 13, 15], tone: "ink" }],
      frozen: true,
    }),
  },
];
