import { createElement } from "preact";
import { component } from "../../component.ts";
import { s } from "../../schema.ts";

const bars = [[1.5, 8.5, 3.5], [5.75, 5.5, 6.5], [10, 2.5, 9.5]] as const;
const levels = { low: 1, medium: 2, high: 3 };
export const priorities = ["none", "low", "medium", "high", "urgent"] as const;
export const priorityOf = (value: unknown) => priorities.find(level => level === value) ?? "none";

export const PriorityMark = component({
  id: "priority-mark",
  name: ["优先级标记", "Priority mark"],
  purpose: ["用一至三根竖线区分低、中、高，紧急用感叹号。未设优先级时不显示标记。", "One, two or three bars indicate low, medium or high priority. An exclamation mark means urgent. Unset priorities have no mark."],
  props: { priority: s.choice(...priorities), label: s.optional(s.words()), words: s.preset(s.choice("shown", "hidden", "none"), "shown") },
  words: { low: ["低", "Low"], medium: ["中", "Medium"], high: ["高", "High"], urgent: ["紧急", "Urgent"] },
  role: "img",
  keys: [],
  states: { levels: ["低、中、高和紧急", "Low, medium, high and urgent"], none: ["未设优先级", "No priority"] },
}, ui => ({ priority, label, words }) => priority === "none" ? null : createElement("span", { ...ui.at(undefined, { priority }), "aria-hidden": words === "none" || undefined },
  createElement("svg", { ...ui.at("shape"), viewBox: "0 0 14 14", "aria-hidden": "true" },
    priority === "urgent" ? [
      createElement("rect", { x: 1, y: 1, width: 12, height: 12, rx: 3 }),
      createElement("path", { ...ui.at("cut"), d: "M7 3.9v3.6" }),
      createElement("circle", { ...ui.at("dot"), cx: 7, cy: 10.1, r: 0.95 }),
    ] : bars.slice(0, levels[priority]).map(([x, y, height]) => createElement("rect", { key: x, x, y, width: 2.5, height, rx: 0.75 }))),
  words !== "none" && createElement("span", { ...ui.at("words"), "data-unseen": words === "hidden" ? "" : undefined }, ui.say(label ?? priority))));
