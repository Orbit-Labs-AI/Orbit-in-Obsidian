import { createElement } from "preact";
import { state, type Example } from "../../../../src/ui/component.ts";
import { ItemLink } from "../../../../src/ui/parts/item-link/item-link.ts";
import { Disclosure } from "../../../../src/ui/parts/disclosure/disclosure.ts";

const failed = state(true), link = (title: string) => createElement(ItemLink, { key: title, to: "task", title, onOpen: () => {} });

export const examples: readonly Example[] = [
  { name: ["完成的任务收在一起", "Finished tasks, folded"], shows: ["folded"], draw: () =>
    createElement(Disclosure, { title: ["已完成", "Done"], summary: ["12 项，最近一项在昨天", "12, the latest yesterday"], place: "example:done" }, link("写环志站的排班表"), link("整理春季照片")) },
  { name: ["有一项检查没通过，所以开着", "Open, because a check has failed"], shows: ["open"], draw: () =>
    createElement(Disclosure, { title: ["检查", "Checks"], summary: ["3 项通过，1 项没有通过", "3 passed, 1 failed"], open: failed }, link("核对 2025 年计数"), link("给志愿者手册配图")) },
];
