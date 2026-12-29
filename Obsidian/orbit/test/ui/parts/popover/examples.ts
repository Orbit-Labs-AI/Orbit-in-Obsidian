import { createElement } from "preact";
import { state, type Example } from "../../../../src/ui/component.ts";
import { asWritten } from "../../../../src/ui/words.ts";
import { Button } from "../../../../src/ui/parts/button/button.ts";
import { Segmented } from "../../../../src/ui/parts/segmented/segmented.ts";
import { sentence } from "../../../../src/ui/parts/sentence-pattern/sentence-pattern.ts";
import { TextField } from "../../../../src/ui/parts/text-field/text-field.ts";
import { UnfoldingAction } from "../../../../src/ui/parts/unfolding-action/unfolding-action.ts";
import { popover } from "../../../../src/ui/parts/popover/popover.ts";

const order = state("due"), title = state("");
const calls = [
  ["定稿第三章：鸻鹬类 28 个物种页", "sync/pages.ts"], ["重画崇明东滩的潮沟地图", "maps/creeks.ts"], ["核对 2025 年计数", "counts/check.ts"], ["给志愿者手册配图", "handbook/pictures.ts"], ["写环志站的排班表", "rings/roster.ts"], ["整理春季照片", "photos/spring.ts"],
] as const;

export const examples: readonly Example[] = [
  { name: ["怎样排列任务", "How the tasks are arranged"], shows: ["rest"], press: true, draw: () =>
    createElement(Button, { icon: "list-filter", label: ["排列和查找", "Arrange and find"], onPress: popover({ title: ["排列和查找", "Arrange and find"], draw: () => [
      createElement(TextField, { label: ["标题里有", "Title contains"], value: title }),
      createElement(Segmented, { label: ["排列", "Order"], along: "column", value: order, options: [
        { id: "due", label: ["按截止日期", "By due date"], note: ["早的在前", "The earliest first"] },
        { id: "project", label: ["按项目", "By project"], note: ["同一个项目的在一起", "Those of one project together"] },
      ] }),
    ] }) }) },
  { name: ["一段说明，按钮已经说了它是什么", "An explanation whose button says what it is"], shows: ["heard"], press: true, draw: () =>
    createElement(UnfoldingAction, { icon: "info", label: ["怎样算的", "How it is counted"], onPress: popover({ title: ["怎样算的", "How it is counted"], head: "heard", draw: () =>
      sentence(["截止日期早于今天、还没有完成的任务，不算已归档的项目。", "Tasks due before today that are not done. Archived projects do not count."], {}) }) }) },
  { name: ["同步跳过的文件，很多", "Many files that the sync has skipped"], shows: ["long"], press: true, draw: () =>
    createElement(Button, { label: ["跳过了 36 个文件", "36 files skipped"], onPress: popover({ title: ["同步跳过的文件", "Files that the sync has skipped"], draw: () =>
      Array.from({ length: 36 }, (_, index) => { const [name, path] = calls[index % calls.length]!; return createElement("div", { key: index, class: "orbit" }, sentence(asWritten(`${name}（${path}）`), {})); }) }) }) },
  { name: ["导览中的一处", "A stop of the tour"], shows: ["stays"], press: true, draw: () =>
    createElement(Button, { icon: "square-kanban", label: ["看板", "The board"], onPress: popover({ title: ["看板", "The board"], stays: true, draw: close => [
      sentence(["任务都在这里。把任务拖到另一列，就改变了它的状态。", "All your tasks are here. Drag one into another column to change its status."], {}),
      createElement(Button, { label: ["完成", "Done"], tone: "main", onPress: close }),
    ] }) }) },
];
