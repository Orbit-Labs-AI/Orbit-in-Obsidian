import { createElement } from "preact";
import { state, type Example } from "../../../../src/ui/component.ts";
import { ItemLink } from "../../../../src/ui/parts/item-link/item-link.ts";
import { Disclosure, type Fold, type Opened } from "../../../../src/ui/parts/disclosure/disclosure.ts";

const link = (title: string) => createElement(ItemLink, { key: title, to: "task", title, onOpen: () => {} }), label = ["其余内容", "Everything else"] as const, folded = state<Opened>(null);
const folds: readonly Fold[] = [
  { id: "subtasks", says: ["3 个子任务，完成 1 个", "3 subtasks, 1 done"], waits: true, draw: () => [link("写环志站的排班表"), link("整理春季照片"), link("给志愿者手册配图")] },
  { id: "waiting", says: ["1 项在等它", "1 waits for it"], draw: () => link("核对 2025 年计数") },
  { id: "facts", says: ["另 2 项信息", "2 more facts"], draw: () => link("候鸟观察笔记") },
];

const tabFolds: readonly Fold[] = [
  { id: "subtasks", name: ["子任务", "Subtasks"], count: "1/3", says: ["3 个子任务，完成 1 个", "3 subtasks, 1 done"], waits: true, draw: () => [link("写环志站的排班表"), link("整理春季照片"), link("给志愿者手册配图")] },
  { id: "comments", name: ["评论", "Comments"], count: 2, says: ["2 条评论", "2 comments"], draw: () => link("讨论拍照比例尺") },
  { id: "relations", name: ["关联", "Relations"], count: 3, says: ["3 项关联", "3 related items"], draw: () => link("核对 2025 年计数") },
  { id: "history", name: ["历史", "History"], says: ["历史", "History"], draw: () => link("昨天改成进行中") },
  { id: "facts", name: ["信息", "Facts"], count: 2, says: ["另 2 项信息", "2 more facts"], draw: () => link("候鸟观察笔记") },
];

export const examples: readonly Example[] = [
  { name: ["一项任务下面的一切，都收着", "Everything below a task, folded"], shows: ["folded"], draw: () => createElement(Disclosure, { label, folds, place: "example:folded", open: folded }) },
  { name: ["有子任务没完成，所以开着", "Open, because subtasks are left to do"], shows: ["open"], draw: () => createElement(Disclosure, { label, folds, place: "example:open" }) },
  { name: ["标签行，放不下的收进“…”", "Tabs with overflow behind “…”"], shows: ["tabs"], draw: () => createElement(Disclosure, { label, folds: tabFolds, as: "tabs", place: "example:tabs" }) },
];
