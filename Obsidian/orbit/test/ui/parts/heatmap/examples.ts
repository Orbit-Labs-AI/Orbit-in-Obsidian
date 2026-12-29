import { createElement } from "preact";
import type { Example } from "../../../../src/ui/parts/../../../src/ui/component.ts";
import { Heatmap, type HeatAxis, type HeatCell, type HeatDay } from "../../../../src/ui/parts/heatmap/heatmap.ts";

const yearDays: readonly HeatDay[] = Array.from({ length: 168 }, (_, i) => {
  const dt = new Date(Date.UTC(2026, 6, 15 + i));
  const dow = dt.getUTCDay();
  const val = dow === 0 ? (i % 5 === 0 ? 2 : 0) : ((i * 7 + dow * 3) % 11);
  return { date: dt.toISOString().slice(0, 10), value: val };
});

const emptyDays: readonly HeatDay[] = Array.from({ length: 84 }, (_, i) => ({
  date: new Date(Date.UTC(2026, 9, 6 + i)).toISOString().slice(0, 10),
  value: 0,
}));

const weekdayRows: readonly HeatAxis[] = [
  { id: "mon", label: ["周一", "Mon"], short: ["一", "M"] },
  { id: "tue", label: ["周二", "Tue"], short: ["二", "T"] },
  { id: "wed", label: ["周三", "Wed"], short: ["三", "W"] },
  { id: "thu", label: ["周四", "Thu"], short: ["四", "T"] },
  { id: "fri", label: ["周五", "Fri"], short: ["五", "F"] },
  { id: "sat", label: ["周六", "Sat"], short: ["六", "S"] },
  { id: "sun", label: ["周日", "Sun"], short: ["日", "S"] },
];

const hourCols: readonly HeatAxis[] = Array.from({ length: 24 }, (_, h) => ({
  id: `h${h}`,
  label: [`${h}时`, `${h}:00`],
  short: [`${h}`, `${h}`],
}));

const punchCells: readonly HeatCell[] = Array.from({ length: 7 * 24 }, (_, idx) => {
  const row = Math.floor(idx / 24), col = idx % 24;
  const work = row < 5 && col >= 9 && col <= 18 ? ((row * 3 + col) % 8) + 2 : (col >= 20 && col <= 22 ? (row + col) % 3 : 0);
  return { row, col, value: work };
});

const members: readonly HeatAxis[] = [
  { id: "sy", label: ["沈以宁", "Yining"], short: ["沈", "YN"] },
  { id: "lw", label: ["林未", "Wei"], short: ["林", "WL"] },
  { id: "cj", label: ["陈简", "Jian"], short: ["陈", "JC"] },
  { id: "al", label: ["AlphainO", "AlphainO"], short: ["AI", "AI"] },
];

const pairCells: readonly HeatCell[] = [
  { row: 0, col: 1, value: 14 }, { row: 0, col: 2, value: 6 }, { row: 0, col: 3, value: 19 },
  { row: 1, col: 0, value: 14 }, { row: 1, col: 2, value: 9 }, { row: 1, col: 3, value: 11 },
  { row: 2, col: 0, value: 6 }, { row: 2, col: 1, value: 9 }, { row: 2, col: 3, value: 7 },
  { row: 3, col: 0, value: 19 }, { row: 3, col: 1, value: 11 }, { row: 3, col: 2, value: 7 },
];

export const examples: readonly Example[] = [
  {
    name: ["近半年每日编辑活跃度", "Daily edit activity over 24 weeks"],
    shows: ["calendar"],
    draw: () => createElement(Heatmap, {
      title: ["工作日持续有稳定编辑，周日基本休整", "Steady weekday editing with quiet Sundays"],
      unit: ["次修改", "edits"],
      days: yearDays,
    }),
  },
  {
    name: ["星期与时段的打卡分布", "Weekday by hour activity punch card"],
    shows: ["matrix"],
    draw: () => createElement(Heatmap, {
      title: ["编辑主要集中在工作日上午 9 点至下午 6 点", "Most edits happen on weekdays between 9:00 and 18:00"],
      unit: ["次", "edits"],
      mode: "matrix",
      rows: weekdayRows,
      columns: hourCols,
      cells: punchCells,
    }),
  },
  {
    name: ["成员与 Agent 的共同编辑矩阵", "Shared-note collaboration matrix"],
    shows: ["pairs"],
    draw: () => createElement(Heatmap, {
      title: ["沈以宁与 AlphainO 共同编辑了 19 篇笔记", "Yining and AlphainO co-edited 19 notes"],
      unit: ["篇", "notes"],
      mode: "matrix",
      rows: members,
      columns: members,
      cells: pairCells,
      tone: "ink",
    }),
  },
  {
    name: ["全零与加载状态", "Zero-activity and loading states"],
    shows: ["empty", "loading"],
    draw: () => createElement("div", { class: "orbit" },
      createElement(Heatmap, { title: ["新建空间尚无活动记录", "No activity yet in this new workspace"], unit: ["次", "edits"], days: emptyDays }),
      createElement(Heatmap, { title: ["正在汇总历史活跃度", "Loading activity history"], unit: ["次", "edits"], days: [], loading: true })),
  },
  {
    name: ["用于导出的静态热力图", "Frozen heatmap for export"],
    shows: ["frozen"],
    draw: () => createElement(Heatmap, {
      title: ["近半年协作活跃度快照", "Snapshot of six-month activity"],
      unit: ["次", "edits"],
      days: yearDays,
      frozen: true,
    }),
  },
];
