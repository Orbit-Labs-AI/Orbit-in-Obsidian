import { createElement } from "preact";
import { state, type Example } from "../../../../src/ui/component.ts";
import { BarChart, type BarItem } from "../../../../src/ui/parts/bar-chart/bar-chart.ts";

const folders: readonly BarItem[] = [
  { id: "handbook", label: ["手册", "Handbook"], value: 42, share: 0.28 },
  { id: "product", label: ["产品与研发", "Product & Engineering"], value: 36, share: 0.24 },
  { id: "meetings", label: ["会议纪要", "Meeting notes"], value: 24, share: 0.16 },
  { id: "decisions", label: ["决策档案", "Decisions"], value: 15, share: 0.1 },
  { id: "species", label: ["物种志 / 第三章", "Field guide / Chapter 3"], value: 12, share: 0.08 },
  { id: "releases", label: ["发布说明", "Release notes"], value: 8, share: 0.05 },
  { id: "design", label: ["设计草图", "Design sketches"], value: 6, share: 0.04 },
  { id: "templates", label: ["模板", "Templates"], value: 4, share: 0.03 },
  { id: "archive", label: ["历史归档", "Archive"], value: 3, share: 0.02 },
];

const weeks: readonly BarItem[] = [
  { id: "w1", label: ["第 47 周", "Week 47"], short: ["47周", "W47"], value: 14 },
  { id: "w2", label: ["第 48 周", "Week 48"], short: ["48周", "W48"], value: 19 },
  { id: "w3", label: ["第 49 周", "Week 49"], short: ["49周", "W49"], value: 0 },
  { id: "w4", label: ["第 50 周", "Week 50"], short: ["50周", "W50"], value: 23 },
  { id: "w5", label: ["第 51 周", "Week 51"], short: ["51周", "W51"], value: 28 },
  { id: "w6", label: ["第 52 周", "Week 52"], short: ["52周", "W52"], value: 34 },
];

const bySource: readonly BarItem[] = [
  {
    id: "w49", label: ["第 49 周", "Week 49"], short: ["49周", "W49"], value: 2100,
    parts: [
      { id: "human", name: ["成员手写", "Written by members"], value: 1400, tone: "ink" },
      { id: "agent", name: ["Agent 起草", "Drafted by agents"], value: 700, tone: "ai" },
    ],
  },
  {
    id: "w50", label: ["第 50 周", "Week 50"], short: ["50周", "W50"], value: 2950,
    parts: [
      { id: "human", name: ["成员手写", "Written by members"], value: 1750, tone: "ink" },
      { id: "agent", name: ["Agent 起草", "Drafted by agents"], value: 1200, tone: "ai" },
    ],
  },
  {
    id: "w51", label: ["第 51 周", "Week 51"], short: ["51周", "W51"], value: 3400,
    parts: [
      { id: "human", name: ["成员手写", "Written by members"], value: 1900, tone: "ink" },
      { id: "agent", name: ["Agent 起草", "Drafted by agents"], value: 1500, tone: "ai" },
    ],
  },
  {
    id: "w52", label: ["第 52 周", "Week 52"], short: ["52周", "W52"], value: 3850,
    parts: [
      { id: "human", name: ["成员手写", "Written by members"], value: 2250, tone: "ink" },
      { id: "agent", name: ["Agent 起草", "Drafted by agents"], value: 1600, tone: "ai" },
    ],
  },
];

const pickedFolder = state<string | undefined>("handbook");
const pickedWeek = state<string | undefined>("w6");

export const examples: readonly Example[] = [
  {
    name: ["按文件夹排行的笔记更新", "Ranked note updates by folder"],
    shows: ["horizontal"],
    draw: () => createElement(BarChart, {
      title: ["手册与产品目录占了半数以上的更新", "Handbook and Product account for over half of updates"],
      unit: ["篇笔记", "notes"],
      bars: folders,
      selected: pickedFolder.value,
      onPick: item => { pickedFolder.value = pickedFolder.peek() === item.id ? undefined : item.id; },
    }),
  },
  {
    name: ["每周完成任务的竖向柱形", "Weekly completed tasks as vertical columns"],
    shows: ["vertical"],
    draw: () => createElement(BarChart, {
      title: ["第 52 周完成 34 项，为近六周最高", "Week 52 finished 34 tasks, highest in six weeks"],
      unit: ["项", "tasks"],
      orientation: "vertical",
      bars: weeks,
      selected: pickedWeek.value,
      onPick: item => { pickedWeek.value = item.id; },
    }),
  },
  {
    name: ["按来源堆叠的每周字数", "Weekly words stacked by source"],
    shows: ["stacked"],
    draw: () => createElement(BarChart, {
      title: ["近四周成员手写与 Agent 起草同步增长", "Member writing and agent drafts grew together over four weeks"],
      unit: ["字", "words"],
      orientation: "vertical",
      bars: bySource,
    }),
  },
  {
    name: ["零值与极大值对比", "Zero baseline with a very large value"],
    shows: ["single"],
    draw: () => createElement(BarChart, {
      title: ["历史语料导入比常规周高出两个数量级", "Archive import is two orders of magnitude above a normal week"],
      unit: ["字", "words"],
      bars: [
        { id: "import", label: ["语料导入", "Archive import"], value: 1_480_000, tone: "warn" },
        { id: "drafts", label: ["常规草稿", "Regular drafts"], value: 12_400 },
        { id: "empty-dir", label: ["空白目录", "Unused folder"], value: 0 },
      ],
    }),
  },
  {
    name: ["无数据与加载状态", "Empty and loading states"],
    shows: ["empty", "loading"],
    draw: () => createElement("div", { class: "orbit" },
      createElement(BarChart, { title: ["按标签统计的投票", "Votes by tag"], unit: ["票", "votes"], bars: [] }),
      createElement(BarChart, { title: ["正在汇总成员动态", "Summarizing member activity"], unit: ["次", "events"], bars: [], loading: true })),
  },
  {
    name: ["用于导出的静态柱形图", "Frozen bar chart for export"],
    shows: ["frozen"],
    draw: () => createElement(BarChart, {
      title: ["近六周任务完成量", "Tasks completed over six weeks"],
      unit: ["项", "tasks"],
      orientation: "vertical",
      bars: weeks,
      frozen: true,
    }),
  },
];
