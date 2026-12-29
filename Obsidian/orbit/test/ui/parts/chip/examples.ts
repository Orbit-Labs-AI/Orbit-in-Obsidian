import { createElement } from "preact";
import type { Child, Example } from "../../../../src/ui/component.ts";
import { asWritten } from "../../../../src/ui/words.ts";
import { Chip } from "../../../../src/ui/parts/chip/chip.ts";

const line = (...kids: Child[]) => createElement("div", { class: "orbit", style: { display: "flex", flexWrap: "wrap", gap: "4px 16px" } }, kids);

export const examples: readonly Example[] = [
  { name: ["标签和范围", "Tags and a scope"], shows: ["rest"], draw: () => line(createElement(Chip, { label: asWritten("#正文") }), createElement(Chip, { label: asWritten("#field-guide") }), createElement(Chip, { label: ["整个团队", "The whole team"], icon: "users" })) },
  { name: ["标题后面的数量", "Counts after a title"], shows: ["count"], draw: () => line(createElement(Chip, { label: ["评论", "Comments"], icon: "message-square", words: "hidden", count: 5 }), createElement(Chip, { label: ["子任务", "Subtasks"], icon: "list-checks", words: "hidden", count: 0, of: 28 }), createElement(Chip, { label: ["动态", "Activity"], count: 1240 })) },
];
