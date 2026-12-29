import { createElement } from "preact";
import type { Example } from "../../../../src/ui/component.ts";
import { worksOn } from "../../../../src/ui/frame.ts";
import { EmptyState } from "../../../../src/ui/parts/empty-state/empty-state.ts";

const nothing = () => {};

export const examples: readonly Example[] = [
  {
    name: ["新仓库还没有任务", "New vault without tasks yet"],
    shows: ["empty"],
    draw: () => createElement(EmptyState, {
      icon: "file-text",
      reason: ["候鸟手册里还没有任务。", "No tasks in the Field Guide yet."],
      primary: { label: ["新建任务", "New task"], icon: "plus", onPress: nothing },
      exits: [{ label: ["从笔记中识别待办", "Scan notes for tasks"], onPress: nothing }],
    }),
  },
  {
    name: ["筛选条件没有匹配项", "No tasks match active filters"],
    shows: ["filtered"],
    draw: () => createElement(EmptyState, {
      kind: "filtered",
      announce: true,
      reason: ["当前 2 个筛选条件（标签「bug」、负责人沈以宁）下没有匹配的任务。", "No tasks match the 2 active filters (label “bug”, assignee Yining Shen)."],
      primary: { label: ["清除筛选", "Clear filters"], onPress: nothing },
      exits: [{ label: ["包含已完成任务", "Include done tasks"], onPress: nothing }],
    }),
  },
  {
    name: ["模块已停用，保留已有数据", "Module switched off while keeping records"],
    shows: ["off"],
    draw: () => createElement(EmptyState, {
      kind: "off",
      reason: ["评论模块已停用。", "Comments is switched off."],
      detail: ["已有评论和原文锚点都完好留在记录里，随时可以重新启用。", "Existing comments and passage anchors stay intact in your records."],
      primary: { label: ["启用评论模块", "Enable Comments"], onPress: nothing },
    }),
  },
  {
    name: ["维护者锁定了模块", "Locked off by workspace maintainer"],
    shows: ["locked"],
    draw: () => createElement(EmptyState, {
      kind: "locked",
      reason: ["外部网页卡片已由团队规则停用。", "Web link cards are turned off by workspace policy."],
      detail: ["林澈在团队设置中关闭了外部抓取，以免在离线环境中产生失败记录。", "Lin Che disabled external link fetching in team settings to avoid offline failures."],
      primary: { label: ["启用网页卡片", "Enable link cards"], blocked: ["由维护者林澈锁定", "Locked by maintainer Lin Che"], onPress: nothing },
      exits: [{ label: ["查看团队设置", "Open team settings"], onPress: nothing }],
    }),
  },
  {
    name: ["这台设备用不了的功能", "Function that works on another device"],
    shows: ["elsewhere"],
    draw: () => createElement(EmptyState, {
      kind: "elsewhere",
      reason: worksOn({ name: ["命令行", "The command line"], on: "computer" }),
      detail: ["Obsidian 命令行需要电脑，请在这里直接使用 Orbit 的对应功能。", "Use Orbit’s actions here; the Obsidian command line needs a computer."],
    }),
  },
  {
    name: ["看板空列内的紧凑空状态", "Compact empty state inside a narrow lane"],
    shows: ["inline"],
    draw: () => createElement("div", { class: "orbit", style: { maxWidth: "260px" } },
      createElement(EmptyState, {
        density: "inline",
        reason: ["待验收列暂时没有任务。", "No tasks awaiting acceptance."],
        exits: [{ label: ["新建任务", "New task"], icon: "plus", onPress: nothing }],
      })),
  },
  {
    name: ["点击退路正在启用模块", "Running an exit action without flashing"],
    shows: ["busy"],
    press: true,
    draw: () => createElement(EmptyState, {
      kind: "off",
      reason: ["同步模块已停用。", "Sync is switched off."],
      primary: { label: ["启用同步", "Enable Sync"], onPress: () => new Promise(() => {}) },
    }),
  },
];
