import { createElement } from "preact";
import type { Example } from "../../../../src/ui/component.ts";
import { asWritten } from "../../../../src/ui/words.ts";
import { ItemLink } from "../../../../src/ui/parts/item-link/item-link.ts";
import { sentence } from "../../../../src/ui/parts/sentence-pattern/sentence-pattern.ts";
import { InteractiveBlock } from "../../../../src/ui/parts/interactive-block/interactive-block.ts";

const nothing = () => {};

export const examples: readonly Example[] = [
  {
    name: ["Agent 修改批准块，附目标笔记与明确批准/拒绝底栏", "Agent approval block with target link and Apply/Reject footer"],
    shows: ["approval"],
    draw: () => createElement(InteractiveBlock, {
      kind: "approval",
      title: ["更新大滨鹬体重统计", "Update great knot weight stats"],
      state: "waiting",
      by: { name: "AlphainO", kind: "agent", model: "Opus" },
      actions: [
        { id: "open", icon: "external-link", label: ["在弹窗打开", "Open in dialog"], onPress: nothing },
        { id: "src", icon: "pencil", label: ["编辑源码", "Edit source"], onPress: nothing },
      ],
      primary: { label: ["批准并应用", "Apply changes"], icon: "check", onPress: nothing },
      secondary: [{ label: ["拒绝", "Reject"], onPress: nothing }],
    },
    createElement(ItemLink, { title: "手册/第三章 鸻鹬类.md", to: "note", onOpen: nothing }),
    createElement("p", { class: "orbit" }, "补回 40 条环号后，大滨鹬秋季成鸟平均体重由 148.0 g 修正为 146.7 g（样本 41 → 63）。")),
  },
  {
    name: ["决策投票块：仅限人投票，Agent 只整理背景", "Decision block with human-only vote buttons"],
    shows: ["decision"],
    draw: () => createElement(InteractiveBlock, {
      kind: "decision",
      title: ["选定封面：涨潮时的黑腹滨鹬群，还是退潮后的脚印", "Choose cover: dunlin flock at high tide, or footprints at low tide"],
      state: "live",
      primary: { label: ["投给黑腹滨鹬群", "Vote for dunlin flock"], onPress: nothing },
      secondary: [{ label: ["投给退潮脚印", "Vote for footprints"], onPress: nothing }],
    }, sentence(["当前 {votes}，1月3日截止。", "{votes} cast; closes 3 Jan."], { votes: asWritten("2 / 4 票") }, "side")),
  },
  {
    name: ["流式生成预览，可一键停止", "Streaming live preview with Stop"],
    shows: ["streaming"],
    draw: () => createElement(InteractiveBlock, {
      kind: "view",
      title: ["正在汇总 28 个物种页的计量口径", "Summarizing measurement units across 28 species pages"],
      state: "streaming",
      by: { name: "AlphainO", kind: "agent", model: "Opus" },
      onStop: nothing,
    }, createElement("p", { class: "orbit" }, "已完成 12 / 28 页：翅长统一为 mm，体重保留一位小数…")),
  },
  {
    name: ["已应用状态与一键撤销", "Applied state with one-click Undo"],
    shows: ["applied"],
    draw: () => createElement(InteractiveBlock, {
      kind: "approval",
      title: ["已统一物种页翅长单位", "Unified wing length units in species pages"],
      state: "applied",
      by: { name: "AlphainO", kind: "agent", model: "Opus" },
      onUndo: nothing,
    }, createElement("p", { class: "orbit" }, "已作为单次可撤销修改写入《手册/第三章 鸻鹬类.md》。")),
  },
  {
    name: ["离线缓存的链接卡片与重试", "Offline cached link card with Retry"],
    shows: ["offline"],
    draw: () => createElement(InteractiveBlock, {
      kind: "link",
      title: ["长江口水鸟环志数据库说明", "Yangtze Estuary Shorebird Banding Reference"],
      state: "offline",
      onRetry: nothing,
    }, createElement("p", { class: "orbit" }, "上次缓存于 2026-12-28：提供秋季迁徙期鸻鹬类体尺测量规范。")),
  },
  {
    name: ["配置有误时在块内显示失败状态", "Schema invalid inline FailedState inside block"],
    shows: ["error"],
    draw: () => createElement(InteractiveBlock, {
      kind: "form",
      title: ["自定义任务表单", "Custom task form"],
      state: "error",
      onEditSource: nothing,
      onRetry: nothing,
      error: {
        cause: ["第 4 行声明的操作「task.unknown」不存在，无法显示表单。", "Line 4 references undeclared operation “task.unknown”."],
        details: { code: "ORBIT_OP_MISSING", module: "genui", raw: "operation: task.unknown" },
      },
    }),
  },
  {
    name: ["空查询视图的块内空状态", "Empty query rendering inline EmptyState"],
    shows: ["empty"],
    draw: () => createElement(InteractiveBlock, {
      kind: "view",
      title: ["本周逾期任务", "Overdue tasks this week"],
      state: "empty",
      empty: {
        reason: ["本周没有逾期任务。", "No overdue tasks this week."],
        primary: { label: ["查看全部任务", "Show all tasks"], onPress: nothing },
      },
    }),
  },
  {
    name: ["导出 PDF 或 GitHub 时的冻结静态快照", "Frozen static fallback for PDF, Word, and GitHub"],
    shows: ["frozen"],
    draw: () => createElement(InteractiveBlock, {
      kind: "decision",
      title: ["封面选择结果：涨潮时的黑腹滨鹬群（3 / 4 票）", "Cover decision outcome: Dunlin flock at high tide (3 of 4 votes)"],
      state: "frozen",
      by: { name: "林澈", kind: "me" },
      frozenNote: ["导出快照 · 2026-12-29", "Frozen snapshot · 2026-12-29"],
    }, createElement("p", { class: "orbit" }, "由团队投票通过，印刷采用 140 g 哑粉纸。")),
  },
];
