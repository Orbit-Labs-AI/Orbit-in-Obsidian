import { createElement } from "preact";
import { state, type Example } from "../../../../src/ui/component.ts";
import { asWritten, counted } from "../../../../src/ui/words.ts";
import { EditableWord } from "../../../../src/ui/parts/editable-word/editable-word.ts";
import type { Option } from "../../../../src/ui/parts/segmented/segmented.ts";
import { sentence } from "../../../../src/ui/parts/sentence-pattern/sentence-pattern.ts";

const groups: readonly Option[] = [{ id: "project", label: ["项目", "project"] }, { id: "person", label: ["负责人", "assignee"] }, { id: "status", label: ["状态", "status"] }];
const orders: readonly Option[] = [{ id: "due", label: ["截止早的", "the earliest due date"] }, { id: "changed", label: ["刚改过的", "the latest change"] }];
const group = state("project"), order = state("due");

export const examples: readonly Example[] = [
  { name: ["看板上方的一句话：显示什么，怎样排", "The line above the board: what is shown, and in which order"], shows: ["rest"], draw: () => sentence(["所有人的任务，按{group}分组，{order}在前。", "Everybody’s tasks, grouped by {group}, {order} first."], { group: createElement(EditableWord, { name: ["分组", "Group"], change: { options: groups, value: group } }), order: createElement(EditableWord, { name: ["排序", "Sort order"], change: { options: orders, value: order } }) }) },
  { name: ["标题下面的一句说明", "A line below a heading"], shows: ["side"], draw: () => sentence(["{all}，其中 {done} 项已完成。", "{all}, {done} of them done."], { all: counted(13, "项任务", "task", "tasks"), done: asWritten("1") }, "side") },
];
