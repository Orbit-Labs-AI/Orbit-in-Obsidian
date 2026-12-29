import { createElement } from "preact";
import type { Example } from "../../../../src/ui/component.ts";
import { LoadingState } from "../../../../src/ui/parts/loading-state/loading-state.ts";

const nothing = () => {};

export const examples: readonly Example[] = [
  {
    name: ["300 毫秒内的静默窗口（不闪烁）", "Invisible grace window under 300 ms"],
    shows: ["grace"],
    draw: () => createElement(LoadingState, {
      delay: 60_000,
      deadline: 0,
      label: ["正在读取任务…", "Reading tasks…"],
    }),
  },
  {
    name: ["任务列表骨架，保留引导点与行高", "Task list skeleton matching row height"],
    shows: ["rows"],
    draw: () => createElement(LoadingState, {
      kind: "skeleton",
      shape: "rows",
      count: 4,
      delay: 0,
      slowAfter: 60_000,
      deadline: 0,
      label: ["正在读取任务…", "Reading tasks…"],
    }),
  },
  {
    name: ["详情页骨架", "Detail view skeleton"],
    shows: ["detail"],
    draw: () => createElement(LoadingState, {
      kind: "skeleton",
      shape: "detail",
      delay: 0,
      slowAfter: 60_000,
      deadline: 0,
    }),
  },
  {
    name: ["后台索引进度线，不遮挡下方内容", "Hairline progress keeping visible content readable"],
    shows: ["line"],
    draw: () => createElement(LoadingState, {
      kind: "line",
      done: 120,
      total: 480,
      delay: 0,
      slowAfter: 0,
      deadline: 0,
      status: ["正在建立笔记索引…", "Indexing notes…"],
      onCancel: nothing,
    }, createElement("p", { class: "orbit" }, "交付候鸟手册第一版给印厂 · 定稿第三章：鸻鹬类 28 个物种页")),
  },
  {
    name: ["超过 3 秒，给出说明和取消出口", "Slow operation revealing plain status and Cancel"],
    shows: ["slow"],
    draw: () => createElement(LoadingState, {
      kind: "skeleton",
      shape: "rows",
      count: 3,
      delay: 0,
      slowAfter: 0,
      deadline: 0,
      status: ["正在等待 GitHub 响应…", "Waiting for GitHub…"],
      onCancel: nothing,
    }),
  },
  {
    name: ["超过时限后转为失败状态", "Timed out into Failed state with Retry"],
    shows: ["timed-out"],
    draw: () => createElement(LoadingState, {
      delay: 1,
      deadline: 1,
      onRetry: nothing,
      onCancel: nothing,
    }),
  },
];
