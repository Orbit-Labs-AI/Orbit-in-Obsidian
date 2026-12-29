import { createElement } from "preact";
import { state, type Example } from "../../../../src/ui/component.ts";
import { TextField } from "../../../../src/ui/parts/text-field/text-field.ts";

const title = state("把旧的任务页迁移到新的存储格式"), hours = state("三天");

export const examples: readonly Example[] = [
  { name: ["一行文字", "One line"], shows: ["rest"], draw: () => createElement(TextField, { label: ["标题", "Title"], value: title }) },
  { name: ["给新的一项起名", "A name for a new thing"], shows: ["title"], draw: () => createElement(TextField, { label: ["标题", "Title"], value: title, size: "title" }) },
  { name: ["内容有误", "Wrong"], shows: ["wrong"], draw: () => createElement(TextField, { label: ["估时（小时）", "Estimate (hours)"], value: hours, problem: ["请写一个数字，例如 24", "Write a number, such as 24"] }) },
];
