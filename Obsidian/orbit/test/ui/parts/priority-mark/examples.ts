import { createElement } from "preact";
import type { Example } from "../../../../src/ui/component.ts";
import { PriorityMark, priorities } from "../../../../src/ui/parts/priority-mark/priority-mark.ts";

export const examples: readonly Example[] = [
  { name: ["任务优先级", "Task priorities"], shows: ["levels", "none"], draw: () =>
    createElement("div", { class: "orbit", style: { display: "flex", flexWrap: "wrap", gap: "6px 22px" } },
      priorities.map(priority => createElement(PriorityMark, { key: priority, priority }))) },
];
