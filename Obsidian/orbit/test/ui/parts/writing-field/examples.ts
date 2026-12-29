import { createElement } from "preact";
import { state, type Example } from "../../../../src/ui/component.ts";
import { WritingField } from "../../../../src/ui/parts/writing-field/writing-field.ts";

const why = state("第二批纸张晚到两天，先印 **封面**，内文周四再上机。\n\n- 封面 300 张\n- 内文 1200 张"), question = state("这份样张的颜色能不能定下来？"), missing = state(""), locked = state("已经按原计划送印。");

export const examples: readonly Example[] = [
  { name: ["几句话", "A few sentences"], shows: ["some"], draw: () => createElement(WritingField, { label: ["说明", "Description"], value: why }) },
  { name: ["一行问题", "One question"], shows: ["one"], draw: () => createElement(WritingField, { label: ["问题", "Question"], value: question, lines: "one" }) },
  { name: ["缺少内容", "Missing"], shows: ["wrong"], draw: () => createElement(WritingField, { label: ["原因", "Reason"], value: missing, placeholder: ["写下退回的原因", "Say why it goes back"], problem: ["请写下原因", "Write a reason"] }) },
  { name: ["只读", "Read-only"], shows: ["locked"], draw: () => createElement(WritingField, { label: ["说明", "Description"], value: locked, locked: ["审阅已经结束。", "The review has ended."] }) },
];
