import { createElement } from "preact";
import type { Example } from "../../../../src/ui/component.ts";
import { Diff } from "../../../../src/ui/parts/diff/diff.ts";

const before = "---\nstatus: draft\n---\n# 东滩观测\n潮水退到第二道沙洲时，记录到 12 只勺嘴鹬。\n\n| 时间 | 潮位 |\n| --- | --- |\n| 07:30 | 低潮 |";
const after = before.replace("draft", "approved").replace("12 只", "18 只").replace("低潮", "涨潮");

export const examples: readonly Example[] = [
  { name: ["对比审核稿和当前笔记", "Compare the approved and current notes"], shows: ["review"], draw: () =>
    createElement(Diff, { before, after, names: { before: ["审核稿", "Approved"], after: ["当前笔记", "Current"] } }) },
  { name: ["选择要保留的版本", "Choose the version to keep"], shows: ["choose"], draw: () =>
    createElement(Diff, { before, after, decide: async () => {} }) },
  { name: ["两个同等的版本，各自显示", "Two equal versions, each by itself"], shows: ["alone"], draw: () =>
    [createElement(Diff, { key: "before", before, after, alone: "before" }), createElement(Diff, { key: "after", before, after, alone: "after" })] },
  { name: ["内容相同", "Identical notes"], shows: ["same"], draw: () => createElement(Diff, { before, after: before }) },
  { name: ["评论时和现在的一句话", "A sentence then and now"], shows: ["brief"], draw: () =>
    createElement(Diff, { before: "船只冬季不需缴纳 40 克朗。", after: "船只冬季需缴纳 40 克朗。", brief: true, names: { before: ["评论时", "When it was commented on"], after: ["现在", "Now"] } }) },
];
