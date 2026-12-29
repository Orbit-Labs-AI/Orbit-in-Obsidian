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

export const examples: readonly Example[] = [
  { name: ["一项任务下面的一切，都收着", "Everything below a task, folded"], shows: ["folded"], draw: () => createElement(Disclosure, { label, folds, place: "example:folded", open: folded }) },
  { name: ["有子任务没完成，所以开着", "Open, because subtasks are left to do"], shows: ["open"], draw: () => createElement(Disclosure, { label, folds, place: "example:open" }) },
];
