import { createElement } from "preact";
import type { Example } from "../../../../src/ui/component.ts";
import { Metric } from "../../../../src/ui/parts/metric/metric.ts";

export const examples: readonly Example[] = [
  { name: ["一周里完成的任务", "Tasks done in a week"], shows: ["rest"], draw: () => createElement(Metric, { label: ["按时完成", "Done on time"], value: ["18", "18"], unit: ["项", "tasks"], change: ["比上周少 4 项", "4 fewer than last week"], how: ["这一周里完成、而且没有超过截止日期的任务。没有截止日期的不算在内。", "Tasks finished in this week by their due date. Tasks without a due date are not counted."] }) },
  { name: ["第三章写到哪里了", "How far chapter 3 is"], shows: ["share"], draw: () => createElement(Metric, { label: ["第三章的物种页", "Species pages of chapter 3"], value: ["12 / 28", "12 / 28"], unit: ["页", "pages"], share: 12 / 28, how: ["状态是“已完成”的物种页，除以这一章的全部物种页。", "Species pages with the status Done, out of all in this chapter."] }) },
  { name: ["点开查看逾期任务", "Open the overdue tasks behind the number"], shows: ["open"], draw: () => createElement(Metric, { label: ["已逾期", "Overdue"], value: ["3", "3"], unit: ["项", "tasks"], tone: "crit", change: ["比昨天多 1 项", "1 more than yesterday"], how: ["截止日期早于今天、且尚未完成的任务。", "Open tasks whose due date is before today."], onPress: () => {} }) },
  { name: ["新建的空间里", "In a new workspace"], shows: ["none"], draw: () => createElement(Metric, { label: ["平均多久得到回复", "Average time to a reply"], how: ["从提到一个人到他第一次回复，工作日的小时数，取中位数。", "From a mention to the first reply, in working hours, the median."] }) },
];
